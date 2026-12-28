import "server-only";
import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_AUTH_COOKIE_NAME,
  getVerifiedAdminFromToken,
} from "@/lib/auth";
import { getCertificateModel, CERTIFICATE_VALIDATION_SELECT, CERTIFICATE_LIMITS, getCertificatePlan, getEffectiveCertificateStatus, evaluateCertificateEligibility, type CertificateEligibilityEvidence } from "@/models/Certificate";
import { approveCertificateEligibility, reviewCertificateForm, generateCertificateDraft, verifyCertificatePdf, approveAndSendCertificate, CertificateServiceError } from "@/services/certificate.service";
import { getCertificateEmailStatus, CertificateEmailError } from "@/services/certificate-email.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const CERT_ID = /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/;
const MAX_SEARCH_LENGTH = 120;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE_NUMBER = 10_000;
const QUERY_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 4096;
const POLICY_VERSION = 3;
const EVIDENCE_VERSION = 4;
import { CERTIFICATE_TEMPLATE_VERSION as PDF_TEMPLATE_VERSION } from "@/services/certificate-pdf.service";
type CertificateStatus = "issued" | "pending" | "revoked" | "expired" | "unknown" | "all";
type AdminAuth = {
  userId: string;
  role: string;
  email?: string;
};
type JsonRecord = Record<string, unknown>;
class RouteError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "RouteError";
    this.status = status;
    this.code = code;
  }
}
function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
      "CDN-Cache-Control": "no-store",
      "Vercel-CDN-Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      Pragma: "no-cache",
      Expires: "0",
      Vary: "Cookie, Origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      ...(status === 405 ? { Allow: "GET, HEAD, POST, OPTIONS" } : {}),
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });
}
function cleanString(value: unknown, maxLength = 200): string {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").trim().slice(0, maxLength);
}
function toRecord(value: unknown): JsonRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as JsonRecord;
}
function isValidObjectId(value: string): boolean {
  return /^[a-f0-9]{24}$/i.test(value);
}
function getCookieToken(request: NextRequest): string {
  const cookieHeader = request.headers.get("cookie") || "";
  const prefix = `${ADMIN_AUTH_COOKIE_NAME}=`;
  const matches = cookieHeader.split(";").map(part => part.trim()).filter(part => part.startsWith(prefix));
  if (matches.length !== 1) return "";
  try { return decodeURIComponent(matches[0].slice(prefix.length)).trim(); } catch { return ""; }
}
async function requireAdmin(request: NextRequest): Promise<AdminAuth> {
  const token = getCookieToken(request);
  if (!token) throw new RouteError("Authentication required.", 401, "AUTH_REQUIRED");
  const user = await getVerifiedAdminFromToken(token);
  if (!user) throw new RouteError("Invalid admin session.", 401, "AUTH_INVALID");
  if (user.adminRole !== "Super Admin" && user.permissions.certificates !== true) throw new RouteError("Certificate permission required.", 403, "ROLE_FORBIDDEN");
  return { userId: user.id, role: user.adminRole };
}
function checkOrigin(request: NextRequest, mutation = false) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const allowed = new Set(["https://cncareers.me", "https://www.cncareers.me"]);
  for (const configured of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!configured) continue;
    try {
      const url = new URL(configured);
      if (!url.username && !url.password && (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) allowed.add(url.origin);
    } catch { throw new RouteError("Invalid application origin configuration.", 503, "ORIGIN_CONFIG_INVALID"); }
  }
  if (process.env.NODE_ENV !== "production") {
    const url = new URL(request.url);
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) allowed.add(url.origin);
  }
  if ((site === "cross-site" || site === "same-site") || (origin && !allowed.has(origin)) || (mutation && !origin)) throw new RouteError("Invalid request origin.", 403, "ORIGIN_FORBIDDEN");
}
function integer(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > max) throw new RouteError("Invalid pagination.", 400, "INVALID_PAGINATION");
  return Number(value);
}
function iso(value: unknown) {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
}
function handleError(error: unknown) {
  if (error instanceof RouteError) return json({ success: false, message: error.message, code: error.code }, error.status);
  if (error instanceof CertificateEmailError) return json({ success: false, message: "Certificate email request failed.", code: error.code }, error.statusCode);
  if (error instanceof CertificateServiceError) return json({ success: false, message: error.message, code: error.code }, error.statusCode);
  const name = error instanceof Error ? error.name : "Error";
  if (name === "VersionError" || toRecord(error)?.code === 11000) return json({ success: false, code: "VERSION_CONFLICT", message: "Record changed. Refresh and retry." }, 409);
  if (name === "ValidationError") return json({ success: false, code: "CERTIFICATE_VALIDATION_FAILED", message: "Certificate validation failed." }, 422);
  console.error("[ADMIN CERTIFICATES]", name);
  return json({ success: false, message: "Certificate request failed. Please retry.", code: "CERTIFICATE_REQUEST_FAILED" }, /connection|serverselection|timeout/i.test(name) ? 503 : 500);
}
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    checkOrigin(request);
    const actor = await requireAdmin(request);
    const params = new URL(request.url).searchParams;
    if (params.get("view") === "emailStatus") {
      if (actor.role !== "Super Admin") throw new RouteError("Main Admin approval required.", 403, "MAIN_ADMIN_REQUIRED");
      for (const key of params.keys()) if (!["view", "certificateId", "studentId"].includes(key) || params.getAll(key).length !== 1) throw new RouteError("Invalid query.", 400, "INVALID_QUERY");
      const certificateId = params.get("certificateId") || "", studentId = params.get("studentId") || "";
      if (!CERT_ID.test(certificateId) || !isValidObjectId(studentId)) throw new RouteError("Invalid certificate identity.", 400, "INVALID_CERTIFICATE_ID");
      return json({ success: true, data: await getCertificateEmailStatus(request, certificateId, studentId.toLowerCase()) });
    }
    for (const key of params.keys()) if (!["page", "limit", "search", "status", "planCode"].includes(key) || params.getAll(key).length !== 1) throw new RouteError("Invalid query parameter.", 400, "INVALID_QUERY");
    const page = integer(params.get("page"), 1, MAX_PAGE_NUMBER);
    const limit = integer(params.get("limit"), 50, MAX_PAGE_SIZE);
    const search = (params.get("search") ?? "").normalize("NFKC").trim();
    const status = (params.get("status") || "all") as CertificateStatus;
    if (search.length > MAX_SEARCH_LENGTH || /[\u0000-\u001f\u007f]/.test(search) || !["all", "issued", "pending", "revoked", "expired", "unknown"].includes(status)) throw new RouteError("Invalid certificate filter.", 400, "INVALID_FILTER");
    const planCode = params.get("planCode");
    if (planCode !== null && planCode !== "all" && !["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"].includes(planCode)) throw new RouteError("Invalid plan.", 400, "INVALID_PLAN");
    const model = await getCertificateModel();
    const now = new Date();
    const revoked = { $or: [{ $eq: ["$status", "revoked"] }, { $ne: [{ $ifNull: ["$revokedAt", null] }, null] }] };
    const validIssue = { $and: [{ $eq: ["$status", "issued"] }, { $eq: ["$workflowStatus", "issued"] }, { $eq: ["$pdfStatus", "verified"] }, { $eq: ["$eligibilityPolicyVersion", POLICY_VERSION] }, { $eq: [{ $type: "$issueDate" }, "date"] }, { $lte: ["$issueDate", now] }] };
    const effective = { $switch: { branches: [{ case: revoked, then: "revoked" }, { case: { $eq: ["$status", "expired"] }, then: "expired" }, { case: validIssue, then: { $switch: { branches: [{ case: { $eq: [{ $ifNull: ["$expiryDate", null] }, null] }, then: "issued" }, { case: { $eq: [{ $type: "$expiryDate" }, "date"] }, then: { $cond: [{ $lte: ["$expiryDate", now] }, "expired", "issued"] } }], default: "pending" } } }], default: "pending" } };
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const filter = { ...(planCode && planCode !== "all" ? { internshipPlanCode: planCode } : {}), ...(status !== "all" ? { effectiveStatus: status } : {}), ...(search ? { $or: ["certificateId", "studentName", "studentId", "dashboardStudentId", "email", "internship", "applicationId", "mainStudentId"].map(key => ({ [key]: regex })) } : {}) };
    const [result] = await model.aggregate([
      { $project: { certificateId: 1, mainStudentId: 1, studentName: 1, studentId: 1, dashboardStudentId: 1, email: 1, internship: 1, applicationId: 1, internshipPlan: 1, internshipPlanCode: 1, internshipDurationDays: 1, internshipDurationMonths: 1, internshipStartedAt: 1, internshipEndsAt: 1, paymentAmountInPaise: 1, paymentCurrency: 1, status: 1, workflowStatus: 1, pdfStatus: 1, pdfMalwareScanStatus: 1, overallProgressPercentage: 1, emailSentAt: 1, eligibilityPolicyVersion: 1, eligibilityApprovalStatus: 1, eligibilityApprovedBy: 1, eligibilityApprovedAt: 1, formStatus: 1, formRevision: 1, pdfTemplateVersion: 1, pdfFormRevision: 1, pdfGeneratedAt: 1, emailStatus: 1, studentDownloadEnabled: 1, "studentForm.certificateName": 1, "studentForm.institutionName": 1, "studentForm.qualification": 1, "studentForm.studentNote": 1, "studentForm.declarationAccepted": 1, issueDate: 1, expiryDate: 1, revokedAt: 1, revokedById: 1, revocationReason: 1, issuedById: 1, issuedByName: 1, createdAt: 1, updatedAt: 1, eligibilityEvidence: 1 } },
      { $addFields: { effectiveStatus: effective } },
      { $facet: { rows: [{ $match: filter }, { $sort: { updatedAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }], count: [{ $match: filter }, { $count: "total" }], stats: [{ $group: { _id: "$effectiveStatus", count: { $sum: 1 } } }], review: [{ $match: { workflowStatus: "eligibility-review" } }, { $count: "total" }], eligible: [{ $match: { eligibilityApprovalStatus: "approved", effectiveStatus: "pending" } }, { $count: "total" }] } }
    ]).option({ maxTimeMS: QUERY_TIMEOUT_MS }).exec();
    const data = (result?.rows ?? []).map((row: JsonRecord) => {
      const plan = getCertificatePlan(row.internshipPlanCode);
      const planConsistent = !!plan && row.internshipDurationDays === plan.durationDays && row.internshipDurationMonths === plan.durationMonths && row.internshipPlanCode === plan.code && row.internshipStartedAt instanceof Date && row.internshipEndsAt instanceof Date && row.internshipEndsAt.getTime() - row.internshipStartedAt.getTime() === plan.durationDays * 86400000 && row.paymentAmountInPaise === plan.amountInPaise && row.paymentCurrency === plan.currency;
      const evidence = row.eligibilityEvidence as CertificateEligibilityEvidence | undefined;
      const evidenceConsistent = !!evidence && evidence.evidenceVersion === EVIDENCE_VERSION && evaluateCertificateEligibility(evidence, now).eligible;
      const effectiveStatus = getEffectiveCertificateStatus(row as Parameters<typeof getEffectiveCertificateStatus>[0], now);
      const pending = row.status === "pending" && effectiveStatus === "pending";
      const ready = actor.role === "Super Admin" && pending && planConsistent && evidenceConsistent && row.eligibilityApprovalStatus === "approved";
      return { id: String(row._id), mainStudentId: cleanString(row.mainStudentId), certificateId: cleanString(row.certificateId, 128), studentName: cleanString(row.studentName, 150), studentId: cleanString(row.dashboardStudentId) || cleanString(row.studentId), email: cleanString(row.email, 254), internship: cleanString(row.internship), course: "", issueDate: iso(row.issueDate), expiryDate: iso(row.expiryDate), status: effectiveStatus, workflowStatus: row.workflowStatus, formStatus: row.formStatus, formRevision: row.formRevision ?? 0, studentForm: row.studentForm ?? null, pdfTemplateVersion: row.pdfTemplateVersion ?? null, pdfFormRevision: row.pdfFormRevision ?? null, emailStatus: row.emailStatus ?? "not-sent", studentDownloadEnabled: row.studentDownloadEnabled === true && effectiveStatus === "issued", canReviewForm: ready && ["form-submitted", "form-under-review"].includes(String(row.workflowStatus)), canGenerateDraft: ready && row.formStatus === "verified" && ["form-verified", "awaiting-pdf", "pdf-verified"].includes(String(row.workflowStatus)), canPreview: ready && row.formStatus === "verified", canVerifyPdf: ready && row.workflowStatus === "awaiting-pdf" && row.pdfStatus === "uploaded" && row.pdfTemplateVersion === PDF_TEMPLATE_VERSION && row.pdfFormRevision === row.formRevision, canApproveAndSend: actor.role === "Super Admin" && planConsistent && evidenceConsistent && ((ready && row.workflowStatus === "pdf-verified" && row.pdfStatus === "verified" && row.pdfMalwareScanStatus === "clean" && row.pdfTemplateVersion === PDF_TEMPLATE_VERSION && row.pdfFormRevision === row.formRevision) || effectiveStatus === "issued"), pdfStatus: row.pdfStatus, pdfMalwareScanStatus: row.pdfMalwareScanStatus, overallProgressPercentage: row.overallProgressPercentage, emailSentAt: iso(row.emailSentAt), issuedBy: cleanString(row.issuedByName) || cleanString(row.issuedById), planCode: plan?.code ?? null, internshipPlan: plan?.name ?? cleanString(row.internshipPlan), internshipDurationDays: row.internshipDurationDays ?? null, planConsistent, evidenceConsistent, weeklyAssessmentPassingRequired: false, pdfTemplateVersionRequired: PDF_TEMPLATE_VERSION, evidenceVersion: evidence?.evidenceVersion ?? null, totalRequiredWeeklyAssessments: evidence?.totalRequiredWeeklyAssessments ?? null, totalCompletedWeeklyAssessments: evidence?.totalCompletedWeeklyAssessments ?? null, weeklyAssessmentCompletionPercentage: evidence?.weeklyAssessmentCompletionPercentage ?? null, requiresReview: !planConsistent || !evidenceConsistent, eligibilityApprovalStatus: row.eligibilityApprovalStatus, eligibilityApprovedAt: iso(row.eligibilityApprovedAt), eligibilityApprovedBy: cleanString(row.eligibilityApprovedBy), certificateRevokedAt: iso(row.revokedAt), certificateRevokedBy: cleanString(row.revokedById), revocationReason: cleanString(row.revocationReason, 1000), createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt), source: "Certificate", canRevoke: actor.role === "Super Admin" && row.status === "issued", canApproveEligibility: actor.role === "Super Admin" && pending && row.workflowStatus === "eligibility-review" && planConsistent && isValidObjectId(cleanString(row.mainStudentId)) };
    });
    const stats = { total: 0, issued: 0, pending: 0, revoked: 0, expired: 0, eligible: 0, unknown: 0 };
    for (const item of result?.stats ?? []) { if (["issued", "pending", "revoked", "expired", "unknown"].includes(item._id)) stats[item._id as "issued" | "pending" | "revoked" | "expired" | "unknown"] = item.count; stats.total += item.count; }
    stats.eligible = result?.eligible?.[0]?.total ?? 0;
    const total = result?.count?.[0]?.total ?? 0;
    const pages = Math.ceil(total / limit);
    const latest = await requireAdmin(request);
    if (latest.userId !== actor.userId || latest.role !== actor.role) throw new RouteError("Session changed.", 401, "SESSION_CHANGED");
    return json({ success: true, data, total, page, limit, pages, pagination: { page, limit, total, totalPages: pages, hasNextPage: page < pages, hasPreviousPage: page > 1 }, stats, meta: { generatedAt: now.toISOString(), authenticated: true, source: "certificate", database: "student_operations", readOnly: actor.role !== "Super Admin", canApproveEligibility: actor.role === "Super Admin", pendingEligibilityReviews: result?.review?.[0]?.total ?? 0, weeklyAssessmentPassingRequired: false, weeklyAssessmentResultMode: "score-only", automaticPdfGenerationAfterVerification: true, automaticCertificateIssuance: false, automaticEmailDeliveryAfterIssuance: true, emailDeliveryConfirmedByQueue: false, uncertainEmailDeliveryAutomaticRetry: false, evidenceVersion: EVIDENCE_VERSION, eligibilityPolicyVersion: POLICY_VERSION, pdfTemplateVersion: PDF_TEMPLATE_VERSION, legacyOperationsRecordsIncluded: false } });
  } catch (error) { return handleError(error); }
}
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    checkOrigin(request, true);
    const actor = await requireAdmin(request);
    if (actor.role !== "Super Admin") throw new RouteError("Main Admin approval required.", 403, "MAIN_ADMIN_REQUIRED");
    if (new URL(request.url).search || request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new RouteError("Invalid request format.", 400, "INVALID_REQUEST");
    const encoding = request.headers.get("content-encoding");
    if (encoding && encoding.toLowerCase() !== "identity") throw new RouteError("Unsupported content encoding.", 415, "INVALID_ENCODING");
    const length = request.headers.get("content-length");
    if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) throw new RouteError("Invalid content length.", 400, "INVALID_LENGTH");
    if (length !== null && Number(length) > MAX_BODY_BYTES) throw new RouteError("Request too large.", 413, "BODY_TOO_LARGE");
    const reader = request.body?.getReader();
    if (!reader) throw new RouteError("Request body required.", 400, "INVALID_BODY");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let body = "", size = 0;
    try {
      while (true) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.byteLength; if (size > MAX_BODY_BYTES) { await reader.cancel().catch(() => undefined); throw new RouteError("Request too large.", 413, "BODY_TOO_LARGE"); } body += decoder.decode(chunk.value, { stream: true }); }
      body += decoder.decode();
    } catch (error) {
      if (error instanceof RouteError) throw error;
      throw new RouteError("Invalid request body.", 400, "INVALID_BODY");
    } finally { reader.releaseLock(); }
    if (length !== null && Number(length) !== size) throw new RouteError("Invalid body length.", 400, "INVALID_LENGTH");
    let input: JsonRecord | null;
    try { input = toRecord(JSON.parse(body)); } catch { throw new RouteError("Invalid JSON.", 400, "INVALID_BODY"); }
    if (!input || typeof input.studentId !== "string" || !isValidObjectId(input.studentId) || typeof input.action !== "string") throw new RouteError("Invalid certificate request.", 400, "INVALID_ACTION");
    const action = input.action;
    const allowed: Record<string, string[]> = { approveEligibility: [], reviewForm: ["revision", "decision", "reason"], generateDraft: ["revision"], verifyPdf: ["revision"], approveAndSend: ["revision"], emailStatus: ["certificateId"], revoke: ["certificateId", "reason"] };
    if (!Object.prototype.hasOwnProperty.call(allowed, action) || Object.keys(input).some(key => !["action", "studentId", ...allowed[action]].includes(key))) throw new RouteError("Invalid action fields.", 400, "INVALID_ACTION");
    const studentId = input.studentId.toLowerCase();
    const revision = input.revision;
    if (!["approveEligibility", "emailStatus", "revoke"].includes(action) && (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 || revision > CERTIFICATE_LIMITS.MAX_FORM_REVISIONS)) throw new RouteError("Current form revision required.", 400, "INVALID_REVISION");
    const latest = await requireAdmin(request);
    if (latest.userId !== actor.userId || latest.role !== "Super Admin") throw new RouteError("Session changed.", 401, "SESSION_CHANGED");
    switch (action) {
      case "approveEligibility":
        return json({ success: true, data: await approveCertificateEligibility(request, studentId) });
      case "reviewForm": {
        if (input.decision === "request-correction" && (typeof input.reason !== "string" || input.reason.trim().length < 10)) throw new RouteError("Correction reason required.", 422, "INVALID_REVIEW");
        if ((input.decision !== "verify" && input.decision !== "request-correction") || (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.length > 1000 || /[\u0000-\u001f\u007f<>]/u.test(input.reason)))) throw new RouteError("Invalid review decision.", 400, "INVALID_REVIEW");
        const reviewed = await reviewCertificateForm(request, studentId, { revision: revision as number, decision: input.decision, reason: input.reason as string | undefined });
        return json({ success: true, data: reviewed });
      }
      case "generateDraft":
        return json({ success: true, data: await generateCertificateDraft(request, studentId, revision as number) });
      case "verifyPdf":
        return json({ success: true, data: await verifyCertificatePdf(request, studentId, revision as number) });
      case "approveAndSend": {
        const data = await approveAndSendCertificate(request, studentId, revision as number);
        return json({ success: true, data, message: data.emailQueued ? "Certificate issued and email queued." : "Certificate issued. Email queue requires retry." });
      }
      case "revoke": {
        if (typeof input.certificateId !== "string" || !CERT_ID.test(input.certificateId) || typeof input.reason !== "string") throw new RouteError("Certificate identifier and reason required.", 400, "INVALID_REVOCATION");
        const reason = input.reason.normalize("NFKC").trim();
        if (reason.length < 10 || reason.length > 1000 || /[\u0000-\u001f\u007f<>]/.test(reason)) throw new RouteError("Invalid revocation reason.", 400, "INVALID_REVOCATION");
        const model = await getCertificateModel();
        const records = await model.find({ mainStudentId: studentId, certificateId: input.certificateId }).select(CERTIFICATE_VALIDATION_SELECT).limit(2).maxTimeMS(QUERY_TIMEOUT_MS).exec();
        if (records.length !== 1) throw new RouteError("Unique certificate required.", 409, "CERTIFICATE_RECONCILIATION_REQUIRED");
        const certificate = records[0];
        if (certificate.status === "revoked") return json({ success: true, data: { certificateId: certificate.certificateId, status: "revoked", emailRecallGuaranteed: false } });
        if (certificate.status !== "issued") throw new RouteError("Issued certificate required.", 409, "INVALID_WORKFLOW");
        const current = await requireAdmin(request);
        if (current.userId !== actor.userId || current.role !== "Super Admin") throw new RouteError("Session changed.", 401, "SESSION_CHANGED");
        const now = new Date();
        certificate.set({ status: "revoked", workflowStatus: "revoked", revokedAt: now, revokedById: actor.userId, revocationReason: reason, dashboardCertificateUnlocked: false, studentDownloadEnabled: false });
        if (typeof certificate.emailStatus === "string" && ["queued", "sending", "failed"].includes(certificate.emailStatus)) certificate.set({ emailStatus: "cancelled", emailLeaseId: "", emailLeaseExpiresAt: null, emailNextRetryAt: null });
        certificate.auditTrail.push({ action: "revoked", actorId: actor.userId, actorRole: "Super Admin", occurredAt: now });
        if (certificate.auditTrail.length > CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES) certificate.auditTrail.splice(0, certificate.auditTrail.length - CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES);
        try { await certificate.save(); } catch (error) { if (error instanceof Error && error.name === "VersionError") throw new RouteError("Certificate changed. Refresh and retry.", 409, "CONCURRENT_UPDATE"); throw error; }
        return json({ success: true, data: { certificateId: certificate.certificateId, status: "revoked", emailRecallGuaranteed: false } });
      }
      case "emailStatus": {
        if (typeof input.certificateId !== "string" || !CERT_ID.test(input.certificateId)) throw new RouteError("Certificate identifier required.", 400, "INVALID_CERTIFICATE_ID");
        const statusHeaders = new Headers(request.headers);
        statusHeaders.delete("content-length");
        statusHeaders.delete("content-type");
        const statusRequest = new NextRequest(request.url, { method: "GET", headers: statusHeaders });
        const data = await getCertificateEmailStatus(statusRequest, input.certificateId, studentId);
        return json({ success: true, data });
      }
      default: throw new RouteError("Unsupported action.", 400, "INVALID_ACTION");
    }
  } catch (error) { return handleError(error); }
}
export async function HEAD(request: NextRequest): Promise<NextResponse> {
  try { checkOrigin(request); await requireAdmin(request); await getCertificateModel(); return new NextResponse(null, { status: 204, headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { return new NextResponse(null, { status: handleError(error).status, headers: { "Cache-Control": "private, no-store" } }); }
}
export async function OPTIONS() { return new NextResponse(null, { status: 204, headers: { Allow: "GET, HEAD, POST, OPTIONS", "Cache-Control": "no-store" } }); }
function methodNotAllowed() { return json({ success: false, message: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }, 405); }
export async function PUT() { return methodNotAllowed(); }
export async function PATCH() { return methodNotAllowed(); }
export async function DELETE() { return methodNotAllowed(); }
