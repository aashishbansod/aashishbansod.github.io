import { NextRequest, NextResponse } from "next/server";
import { ADMIN_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { requireStudentAdminPermissions, StudentAdminAuthError } from "@/lib/student-admin-auth";
import connectDB from "@/lib/db";
import Admin from "@/models/Admin";
import { getCertificateModel, getCertificatePlans, getEffectiveCertificateStatus, type CertificateVerificationRecord } from "@/models/Certificate";
import { getStudentOperationsModel } from "@/models/StudentOperations";
import { requestCertificateReview, approveCertificateEligibility, CertificateServiceError } from "@/services/certificate.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const timeout = 8000;
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
class RouteError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode = 400) { super(message); }
}
function fail(code: string, message: string, status = 400): never { throw new RouteError(code, message, status); }
function json(value: unknown, status = 200) { return NextResponse.json(value, { status, headers }); }
function errorResponse(error: unknown) {
  if (error instanceof RouteError || error instanceof CertificateServiceError || error instanceof StudentAdminAuthError) return json({ success: false, code: error.code, message: error.message }, error.statusCode);
  if (error instanceof Error && error.name === "VersionError") return json({ success: false, code: "VERSION_CONFLICT", message: "Record changed. Refresh and retry." }, 409);
  if ((error as { code?: number } | null)?.code === 11000) return json({ success: false, code: "CERTIFICATE_DUPLICATE", message: "Certificate already exists. Refresh and retry." }, 409);
  console.error("[CERTIFICATES]", error instanceof Error ? error.name : "UnknownError");
  return json({ success: false, code: "CERTIFICATE_REQUEST_FAILED", message: "Unable to process certificate request." }, 500);
}
async function authorize(request: NextRequest, review = false, mainOnly = false) {
  const cookies = request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME);
  if (cookies.length) {
    if (cookies.length !== 1 || !cookies[0].value) fail("INVALID_SESSION", "Invalid administrator session.", 401);
    const user = await verifyAuthToken(cookies[0].value);
    if (!user || user.role !== "admin" || user.sessionType !== "admin" || typeof user.id !== "string" || !/^[a-f0-9]{24}$/i.test(user.id)) fail("INVALID_SESSION", "Invalid administrator session.", 401);
    await connectDB();
    const row = await Admin.findById(user.id).select("role isActive isEmailVerified security").lean().maxTimeMS(timeout).exec() as unknown as { role?: string; isActive?: boolean; isEmailVerified?: boolean; security?: { accountLocked?: boolean; lockedUntil?: Date } } | null;
    if (!row || row.isActive !== true || row.isEmailVerified !== true || String(row.role).toLowerCase().replace(/[^a-z]/g, "") !== "superadmin" || row.security?.accountLocked === true || (row.security?.lockedUntil && new Date(row.security.lockedUntil).getTime() > Date.now())) fail("MAIN_ADMIN_REQUIRED", "Active Super Admin authorization required.", 403);
    return { id: user.id, mainAdmin: true };
  }
  if (mainOnly) fail("MAIN_ADMIN_REQUIRED", "Super Admin authorization required.", 403);
  const admin = await requireStudentAdminPermissions(request, review ? ["certificates", "reviewCertificates"] : ["certificates"]);
  return { id: admin.id, mainAdmin: false };
}
function origin(request: NextRequest) {
  const configured = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!configured) fail("ORIGIN_CONFIG_REQUIRED", "Application origin is not configured.", 503);
  let expected: string;
  try { expected = new URL(configured).origin; } catch { fail("ORIGIN_CONFIG_INVALID", "Application origin is invalid.", 503); }
  if (request.headers.get("origin") !== expected || request.headers.get("sec-fetch-site") === "cross-site") fail("INVALID_ORIGIN", "Cross-origin requests are not allowed.", 403);
}
async function body(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") fail("INVALID_CONTENT_TYPE", "JSON required.", 415);
  if (Number(request.headers.get("content-length")) > 12288) fail("PAYLOAD_TOO_LARGE", "Request too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) fail("INVALID_BODY", "Request body required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try { while (true) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 12288) { await reader.cancel(); fail("PAYLOAD_TOO_LARGE", "Request too large.", 413); } chunks.push(part.value); } } finally { reader.releaseLock(); }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { fail("INVALID_JSON", "Invalid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("INVALID_BODY", "JSON object required.");
  return value as Record<string, unknown>;
}
function integer(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > max) fail("INVALID_PAGINATION", "Invalid pagination.");
  return Number(value);
}
const projection = "certificateId mainStudentId operationsStudentId applicationId studentId dashboardStudentId studentName email internship course internshipPlan internshipPlanCode internshipDurationDays internshipStartedAt internshipEndsAt overallProgressPercentage eligibilityApprovalStatus workflowStatus formStatus pdfStatus status eligibilityPolicyVersion issueDate expiryDate revokedAt revocationReason issuedByName issuedByRole emailStatus emailSentAt createdAt updatedAt __v";
export async function GET(request: NextRequest) {
  try {
    const actor = await authorize(request);
    const params = request.nextUrl.searchParams;
    const page = integer(params.get("page"), 1, 10000), limit = integer(params.get("limit"), 20, 100);
    const search = (params.get("search") ?? "").normalize("NFKC").trim();
    if (search.length > 120 || /[\u0000-\u001f\u007f]/.test(search)) fail("INVALID_SEARCH", "Invalid search.");
    const status = params.get("status") || "all";
    if (!["all", "pending", "issued", "revoked", "expired"].includes(status)) fail("INVALID_STATUS", "Invalid status.");
    const plan = params.get("planCode") || "all";
    if (!["all", "ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"].includes(plan)) fail("INVALID_PLAN", "Invalid plan.");
    const now = new Date();
    const effective = { $switch: { branches: [{ case: { $or: [{ $eq: ["$status", "revoked"] }, { $ne: [{ $ifNull: ["$revokedAt", null] }, null] }] }, then: "revoked" }, { case: { $eq: ["$status", "expired"] }, then: "expired" }, { case: { $and: [{ $eq: ["$status", "issued"] }, { $eq: ["$eligibilityPolicyVersion", 3] }, { $eq: ["$workflowStatus", "issued"] }, { $eq: ["$pdfStatus", "verified"] }, { $eq: [{ $type: "$issueDate" }, "date"] }, { $lte: ["$issueDate", now] }] }, then: { $cond: [{ $and: [{ $eq: [{ $type: "$expiryDate" }, "date"] }, { $lte: ["$expiryDate", now] }] }, "expired", "issued"] } }], default: "pending" } };
    const conditions: Record<string, unknown>[] = [];
    if (status !== "all") conditions.push({ $expr: { $eq: [effective, status] } });
    if (plan !== "all") conditions.push({ internshipPlanCode: plan });
    if (search) { const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); conditions.push({ $or: ["certificateId", "studentName", "email", "dashboardStudentId", "applicationId"].map(field => ({ [field]: regex })) }); }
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
    if (latest.id !== actor.id || latest.mainAdmin !== actor.mainAdmin) fail("SESSION_CHANGED", "Session changed.", 403);
    return json({ success: true, data: { certificates, records: certificates, stats, pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNextPage: page * limit < total, hasPreviousPage: page > 1 }, plans: getCertificatePlans(), capabilities: { requestReview: !actor.mainAdmin, approveEligibility: actor.mainAdmin, issue: false, revoke: false, sendEmail: false, verifyPdf: false, verifyForm: false } }, meta: { source: "certificates", generatedAt: now.toISOString() } });
  } catch (error) { return errorResponse(error); }
}
export async function POST(request: NextRequest) {
  try {
    origin(request);
    await authorize(request, true);
    const input = await body(request);
    const action = input.action;
    if (action !== "request-review" && action !== "approve-eligibility") {
      if (["issue", "revoke", "send-email", "verify-form", "verify-pdf", "reject-eligibility", "request-correction"].includes(String(action))) fail("WORKFLOW_NOT_AVAILABLE", "This workflow requires the corresponding verified certificate service operation.", 503);
      fail("INVALID_ACTION", "Unsupported certificate action.");
    }
    const actor = await authorize(request, true, action === "approve-eligibility");
    if (action === "request-review" && actor.mainAdmin) fail("STUDENT_ADMIN_REQUIRED", "Student Operations Admin must request review.", 403);
    let studentId = input.mainStudentId;
    if (studentId === undefined && typeof input.recordId === "string" && /^[a-f0-9]{24}$/i.test(input.recordId)) {
      const operations = await getStudentOperationsModel();
      const row = await operations.findById(input.recordId).select("mainStudentId").maxTimeMS(timeout).lean().exec();
      studentId = row?.mainStudentId;
    }
    if (typeof studentId !== "string" || !/^[a-f0-9]{24}$/i.test(studentId)) fail("INVALID_STUDENT_REFERENCE", "Valid main student identity required.");
    const data = action === "request-review" ? await requestCertificateReview(request, studentId) : await approveCertificateEligibility(request, studentId);
    return json({ success: true, data });
  } catch (error) { return errorResponse(error); }
}
export async function PATCH(request: NextRequest) { return POST(request); }
export async function DELETE() { return json({ success: false, code: "METHOD_NOT_ALLOWED", message: "Certificate deletion is prohibited." }, 405); }
export async function HEAD(request: NextRequest) { try { await authorize(request); return new NextResponse(null, { status: 204, headers }); } catch (error) { return new NextResponse(null, { status: errorResponse(error).status, headers }); } }
export async function OPTIONS() { return new NextResponse(null, { status: 204, headers: { ...headers, Allow: "GET, HEAD, POST, PATCH, OPTIONS" } }); }
