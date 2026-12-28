import "server-only";
import { CERTIFICATE_TEMPLATE_VERSION } from "@/services/certificate-pdf.service";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ADMIN_AUTH_COOKIE_NAME, getVerifiedMainAdminFromToken } from "@/lib/auth";
import { requireStudentAdminPermissions, getStudentAdminCertificateCapabilities, StudentAdminAuthError } from "@/lib/student-admin-auth";
import { getCertificateModel, getCertificatePlans, getEffectiveCertificateStatus, type CertificateVerificationRecord } from "@/models/Certificate";
import { getStudentOperationsModel } from "@/models/StudentOperations";
import { requestCertificateReview, approveCertificateEligibility, reviewCertificateForm, generateCertificateDraft, verifyCertificatePdf, approveAndSendCertificate, CertificateServiceError } from "@/services/certificate.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const timeout = 8000;
const MAX_BODY_BYTES = 12288;
const POLICY_VERSION = 3;
const EVIDENCE_VERSION = 4;
const PDF_TEMPLATE_VERSION = CERTIFICATE_TEMPLATE_VERSION;
const headers = { "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0", "CDN-Cache-Control": "no-store", "Vercel-CDN-Cache-Control": "no-store", Pragma: "no-cache", Expires: "0", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'", Vary: "Cookie, Origin", "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Permissions-Policy": "camera=(), microphone=(), geolocation=()", "X-Robots-Tag": "noindex, nofollow" };
class RouteError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode = 400) { super(message); }
}
function fail(code: string, message: string, status = 400): never { throw new RouteError(code, message, status); }
function json(value: unknown, status = 200) { return NextResponse.json(value, { status, headers: { ...headers, "X-Request-Id": randomUUID(), ...(status === 405 ? { Allow: "GET, HEAD, POST, PATCH, OPTIONS" } : {}) } }); }
function errorResponse(error: unknown) {
  if (error instanceof RouteError || error instanceof CertificateServiceError || error instanceof StudentAdminAuthError) return json({ success: false, code: error.code, message: error.statusCode >= 500 ? "Certificate service temporarily unavailable." : error.message }, error.statusCode);
  if (error instanceof Error && /serverselection|connection|timeout/i.test(error.name)) return json({ success: false, code: "DATABASE_UNAVAILABLE", message: "Database temporarily unavailable." }, 503);
  if (error instanceof Error && error.name === "VersionError") return json({ success: false, code: "VERSION_CONFLICT", message: "Record changed. Refresh and retry." }, 409);
  if ((error as { code?: number } | null)?.code === 11000) return json({ success: false, code: "CERTIFICATE_DUPLICATE", message: "Certificate already exists. Refresh and retry." }, 409);
  console.error("[CERTIFICATES]", error instanceof Error ? error.name : "UnknownError");
  return json({ success: false, code: "CERTIFICATE_REQUEST_FAILED", message: "Unable to process certificate request." }, 500);
}
async function authorize(request: NextRequest, review = false, mainOnly = false) {
  const cookies = request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME);
  if (cookies.length) {
    if (cookies.length !== 1 || !cookies[0].value || cookies[0].value.length > 8192) fail("INVALID_SESSION", "Invalid administrator session.", 401);
    const user = await getVerifiedMainAdminFromToken(cookies[0].value);
    if (!user) fail("MAIN_ADMIN_REQUIRED", "Active Super Admin authorization required.", 403);
    return { id: user.id, mainAdmin: true, reviewAllowed: true, requestAllowed: false, generateAllowed: true, previewAllowed: true };
  }
  if (mainOnly) fail("MAIN_ADMIN_REQUIRED", "Super Admin authorization required.", 403);
  const admin = await requireStudentAdminPermissions(request, review ? ["certificates", "reviewCertificates"] : ["certificates"]);
  const caps = getStudentAdminCertificateCapabilities(admin);
  if (admin.mainAdminApproved !== true || !caps.canView) fail("PERMISSION_DENIED", "Certificate access required.", 403);
  return { id: admin.id, mainAdmin: false, reviewAllowed: caps.canReviewForm, requestAllowed: caps.canRequestUnlock, generateAllowed: caps.canGenerateDraft, previewAllowed: caps.canPreview };
}
function origin(request: NextRequest, mutation = true) {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") fail("INVALID_ORIGIN", "Cross-origin requests are not allowed.", 403);
  const supplied = request.headers.get("origin");
  if (!supplied && !mutation) return;
  const configured = process.env.APP_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured && process.env.NODE_ENV === "production") fail("ORIGIN_CONFIG_REQUIRED", "Application origin is not configured.", 503);
  let expected: string;
  try {
    const url = new URL(configured || request.nextUrl.origin);
    if (url.username || url.password || !["https:", "http:"].includes(url.protocol) || (process.env.NODE_ENV === "production" && url.protocol !== "https:")) throw new Error("Invalid origin");
    expected = url.origin;
  } catch { fail("ORIGIN_CONFIG_INVALID", "Application origin is invalid.", 503); }
  if (supplied !== expected) fail("INVALID_ORIGIN", "Cross-origin requests are not allowed.", 403);
}
async function body(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") fail("INVALID_CONTENT_TYPE", "JSON required.", 415);
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") fail("INVALID_ENCODING", "Unsupported encoding.", 415);
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) === 0)) fail("INVALID_CONTENT_LENGTH", "Invalid content length.");
  if (Number(length) > MAX_BODY_BYTES) fail("PAYLOAD_TOO_LARGE", "Request too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) fail("INVALID_BODY", "Request body required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try { while (true) { const part = await reader.read(); if (part.done) break; if (request.signal.aborted) fail("REQUEST_ABORTED", "Request cancelled."); size += part.value.byteLength; if (size > MAX_BODY_BYTES) { await reader.cancel().catch(() => undefined); fail("PAYLOAD_TOO_LARGE", "Request too large.", 413); } chunks.push(part.value); } } finally { reader.releaseLock(); }
  if (!size || (length !== null && Number(length) !== size)) fail("INVALID_BODY", "Invalid body length.");
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); } catch { fail("INVALID_JSON", "Invalid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("INVALID_BODY", "JSON object required.");
  return value as Record<string, unknown>;
}
function integer(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > max) fail("INVALID_PAGINATION", "Invalid pagination.");
  return Number(value);
}
const projection = "certificateId mainStudentId operationsStudentId applicationId studentId dashboardStudentId studentName email internship course internshipPlan internshipPlanCode internshipDurationDays internshipStartedAt internshipEndsAt overallProgressPercentage eligibilityApprovalStatus workflowStatus formStatus pdfStatus status eligibilityPolicyVersion issueDate expiryDate revokedAt revocationReason issuedByName issuedByRole emailStatus emailSentAt formRevision pdfFormRevision pdfTemplateVersion pdfMalwareScanStatus studentDownloadEnabled studentForm.certificateName studentForm.institutionName studentForm.qualification studentForm.studentNote studentForm.declarationAccepted studentForm.revision formSubmittedAt correctionReason createdAt updatedAt __v";
export async function GET(request: NextRequest) {
  try {
    origin(request, false);
    const actor = await authorize(request);
    const params = request.nextUrl.searchParams;
    for (const key of params.keys()) if (!["page", "limit", "search", "status", "planCode"].includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", "Invalid query parameter.");
    const page = integer(params.get("page"), 1, 10000), limit = integer(params.get("limit"), 20, 100);
    const search = (params.get("search") ?? "").normalize("NFKC").trim();
    if (search.length > 120 || /[\u0000-\u001f\u007f]/.test(search)) fail("INVALID_SEARCH", "Invalid search.");
    const status = params.get("status") || "all";
    if (!["all", "pending", "issued", "revoked", "expired"].includes(status)) fail("INVALID_STATUS", "Invalid status.");
    const plan = params.get("planCode") || "all";
    if (!["all", "ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"].includes(plan)) fail("INVALID_PLAN", "Invalid plan.");
    const now = new Date();
    const effective = { $switch: { branches: [{ case: { $or: [{ $eq: ["$status", "revoked"] }, { $ne: [{ $ifNull: ["$revokedAt", null] }, null] }] }, then: "revoked" }, { case: { $eq: ["$status", "expired"] }, then: "expired" }, { case: { $and: [{ $eq: ["$status", "issued"] }, { $eq: ["$eligibilityPolicyVersion", POLICY_VERSION] }, { $eq: ["$workflowStatus", "issued"] }, { $eq: ["$pdfStatus", "verified"] }, { $eq: [{ $type: "$issueDate" }, "date"] }, { $lte: ["$issueDate", now] }] }, then: { $switch: { branches: [{ case: { $eq: [{ $ifNull: ["$expiryDate", null] }, null] }, then: "issued" }, { case: { $eq: [{ $type: "$expiryDate" }, "date"] }, then: { $cond: [{ $lte: ["$expiryDate", now] }, "expired", "issued"] } }], default: "pending" } } }], default: "pending" } };
    const conditions: Record<string, unknown>[] = [];
    if (status !== "all") conditions.push({ $expr: { $eq: [effective, status] } });
    if (plan !== "all") conditions.push({ internshipPlanCode: plan });
    if (search) { const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); conditions.push({ $or: ["certificateId", "studentName", "email", "dashboardStudentId", "applicationId", "mainStudentId", "studentId"].map(field => ({ [field]: regex })) }); }
    const filter = conditions.length ? { $and: conditions } : {};
    const model = await getCertificateModel();
    const [rows, total, counts] = await Promise.all([
      model.find(filter).select(projection).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(timeout).lean().exec(),
      model.countDocuments(filter).maxTimeMS(timeout).exec(),
      model.aggregate<{ _id: string; count: number; emailSent: number; emailFailed: number }>([{ $group: { _id: effective, count: { $sum: 1 }, emailSent: { $sum: { $cond: [{ $eq: ["$emailStatus", "sent"] }, 1, 0] } }, emailFailed: { $sum: { $cond: [{ $eq: ["$emailStatus", "failed"] }, 1, 0] } } } }]).option({ maxTimeMS: timeout }).exec()
    ]);
    const stats = { total: 0, issued: 0, pending: 0, revoked: 0, expired: 0, emailSent: 0, emailFailed: 0 };
    for (const count of counts) { stats.total += count.count; stats.emailSent += count.emailSent; stats.emailFailed += count.emailFailed; if (count._id === "issued" || count._id === "pending" || count._id === "revoked" || count._id === "expired") stats[count._id] += count.count; }
    const certificates = rows.map(row => ({ ...row, id: String(row._id), status: getEffectiveCertificateStatus(row as unknown as CertificateVerificationRecord, now), version: row.__v, pdfUrl: "", verificationUrl: "" }));
    const latest = await authorize(request);
    if (latest.id !== actor.id || latest.mainAdmin !== actor.mainAdmin || latest.reviewAllowed !== actor.reviewAllowed || latest.requestAllowed !== actor.requestAllowed || latest.generateAllowed !== actor.generateAllowed || latest.previewAllowed !== actor.previewAllowed) fail("SESSION_CHANGED", "Session changed.", 403);
    return json({ success: true, data: { certificates, records: certificates, stats, pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNextPage: page * limit < total, hasPreviousPage: page > 1 }, plans: getCertificatePlans(), capabilities: { requestReview: !actor.mainAdmin && actor.requestAllowed, approveEligibility: actor.mainAdmin, issue: actor.mainAdmin, revoke: false, sendEmail: actor.mainAdmin, verifyPdf: actor.mainAdmin, verifyForm: actor.reviewAllowed, requestCorrection: actor.reviewAllowed, generateDraft: actor.generateAllowed, preview: actor.previewAllowed } }, meta: { source: "certificates", evidenceVersion: EVIDENCE_VERSION, eligibilityPolicyVersion: POLICY_VERSION, pdfTemplateVersion: PDF_TEMPLATE_VERSION, requiredProgressPercentage: 100, mandatoryProjectRequired: true, verifiedPaymentRequired: true, mainAdminApprovalRequired: true, automaticCertificateIssuance: false, automaticPdfGenerationAfterVerification: true, automaticEmailDeliveryAfterIssuance: true, uncertainEmailDeliveryAutomaticRetry: false, weeklyAssessmentPassingRequired: false, weeklyAssessmentResultMode: "score-only", weeklyAssessmentScheduleMode: "enrollment", weeklyAssessmentCounts: { ONE_MONTH: 4, THREE_MONTHS: 12, SIX_MONTHS: 25 }, legacyOperationsRecordsIncluded: false, generatedAt: now.toISOString() } });
  } catch (error) { return errorResponse(error); }
}
export async function POST(request: NextRequest) {
  try {
    origin(request);
    if (request.nextUrl.search || request.signal.aborted) fail("INVALID_REQUEST", "Invalid request.");
    const initial = await authorize(request, false);
    const input = await body(request);
    const action = input.action;
    const fields: Record<string, string[]> = {
      "request-review": [], "approve-eligibility": [], "verify-form": ["revision", "reason"],
      "request-correction": ["revision", "reason"], "generate-draft": ["revision"],
      "verify-pdf": ["revision"], "issue": ["revision"], "approve-and-send": ["revision"], "send-email": ["revision"]
    };
    if (typeof action !== "string" || !Object.prototype.hasOwnProperty.call(fields, action)) fail("INVALID_ACTION", "Unsupported certificate action.");
    if (request.nextUrl.search || Object.keys(input).some(key => !["action", "mainStudentId", "recordId", ...fields[action]].includes(key))) fail("INVALID_REQUEST", "Unexpected request fields.");
    const mainOnly = ["approve-eligibility", "verify-pdf", "issue", "approve-and-send", "send-email"].includes(action);
    const actor = await authorize(request, false, mainOnly);
    if (actor.id !== initial.id || actor.mainAdmin !== initial.mainAdmin) fail("SESSION_CHANGED", "Session changed.", 401);
    if (action === "request-review" && actor.mainAdmin) fail("STUDENT_ADMIN_REQUIRED", "Student Operations Admin must request review.", 403);
    if (!actor.mainAdmin && ((action === "request-review" && !actor.requestAllowed) || (["verify-form", "request-correction"].includes(action) && !actor.reviewAllowed) || (action === "generate-draft" && !actor.generateAllowed))) fail("PERMISSION_DENIED", "Certificate action permission required.", 403);
    let studentId = input.mainStudentId;
    if (studentId !== undefined && input.recordId !== undefined) fail("INVALID_STUDENT_REFERENCE", "Provide only one student reference.");
    if (studentId === undefined && typeof input.recordId === "string" && /^[a-f0-9]{24}$/i.test(input.recordId)) {
      const operations = await getStudentOperationsModel();
      const row = await operations.findById(input.recordId).select("mainStudentId").maxTimeMS(timeout).lean().exec();
      studentId = row?.mainStudentId;
    }
    if (typeof studentId !== "string" || !/^[a-f0-9]{24}$/i.test(studentId)) fail("INVALID_STUDENT_REFERENCE", "Valid main student identity required.");
    studentId = studentId.toLowerCase();
    const revision = input.revision;
    if (fields[action].includes("revision") && (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 || revision > 20)) fail("INVALID_REVISION", "Current form revision required.");
    if (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.length > 1000 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(input.reason))) fail("INVALID_REASON", "Invalid review reason.");
    if (action === "request-correction" && (typeof input.reason !== "string" || input.reason.trim().length < 10)) fail("INVALID_REASON", "Correction reason must contain at least 10 characters.", 422);
    const latest = await authorize(request, false, mainOnly);
    if (latest.id !== actor.id || latest.mainAdmin !== actor.mainAdmin || latest.reviewAllowed !== actor.reviewAllowed || latest.requestAllowed !== actor.requestAllowed || latest.generateAllowed !== actor.generateAllowed) fail("SESSION_CHANGED", "Session changed.", 401);
    if (request.signal.aborted) fail("REQUEST_ABORTED", "Request cancelled.");
    const id = studentId as string;
    const rev = revision as number;
    switch (action) {
      case "request-review": return json({ success: true, data: await requestCertificateReview(request, id) });
      case "approve-eligibility": return json({ success: true, data: await approveCertificateEligibility(request, id) });
      case "verify-form": {
        const reviewed = await reviewCertificateForm(request, id, { revision: rev, decision: "verify", reason: input.reason as string | undefined });
        return json({ success: true, data: reviewed, message: reviewed.pdfGenerationRequired ? "Form verified. PDF generation requires an authorized retry." : "Form verified and PDF draft generated." });
      }
      case "request-correction": return json({ success: true, data: await reviewCertificateForm(request, id, { revision: rev, decision: "request-correction", reason: input.reason as string | undefined }) });
      case "generate-draft": return json({ success: true, data: await generateCertificateDraft(request, id, rev) });
      case "verify-pdf": return json({ success: true, data: await verifyCertificatePdf(request, id, rev) });
      case "send-email": {
        const model = await getCertificateModel();
        const row = await model.findOne({ mainStudentId: id, status: "issued", formRevision: rev }).select("certificateId").maxTimeMS(timeout).lean().exec();
        if (!row) fail("ISSUED_CERTIFICATE_REQUIRED", "Issued certificate required.", 409);
        return json({ success: true, data: await approveAndSendCertificate(request, id, rev) });
      }
      case "issue":
      case "approve-and-send": return json({ success: true, data: await approveAndSendCertificate(request, id, rev) });
      default: return fail("INVALID_ACTION", "Unsupported certificate action.");
    }
  } catch (error) { return errorResponse(error); }
}
export async function PATCH(request: NextRequest) { return POST(request); }
export async function PUT() { return json({ success: false, code: "METHOD_NOT_ALLOWED", message: "Method not allowed." }, 405); }
export async function DELETE() { return json({ success: false, code: "METHOD_NOT_ALLOWED", message: "Certificate deletion is prohibited." }, 405); }
export async function HEAD(request: NextRequest) { try { origin(request, false); await authorize(request); return new NextResponse(null, { status: 204, headers }); } catch (error) { return new NextResponse(null, { status: errorResponse(error).status, headers }); } }
export async function OPTIONS() { return new NextResponse(null, { status: 204, headers: { ...headers, Allow: "GET, HEAD, POST, PATCH, OPTIONS" } }); }
