import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import Application from "@/models/Application";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import Student from "@/models/Student";
import connectDB from "@/lib/db";
import { ADMIN_AUTH_COOKIE_NAME, getVerifiedAdminFromToken } from "@/lib/auth";
import { approveApplication, rejectApplication, resendCredentials } from "@/services/application.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const MAX_BODY = 16384;
const ROLES = new Set(["Super Admin", "Admin", "HR"]);
const FINAL_PAYMENT_STATES = new Set(["paid", "captured", "success", "succeeded", "verified", "completed", "refunded", "partially_refunded", "refund_pending", "reconciliation-required", "reconciliation_required"]);
const STATUSES = new Set(["pending", "under_review", "approved", "rejected"]);
const PUBLIC_FIELDS = "flowVersion applicantId applicantAccessStatus approvedBy approvedAt selectionAssessmentId selectionAttemptId selectionAssessmentDomain selectionAssessmentMarks selectionPassingMarks selectionCompletedAt enrollmentReviewStatus enrollmentId finalStudentId finalAccountStatus _id applicationId fullName email phone collegeUniversity course branchStream graduationYear internshipTrack skills internshipId internshipTitle internshipDomain planCode selectedDuration durationMonths price priceInPaise currency consentTerms consentPrivacy consentDeclaration emailVerified emailVerifiedAt status studentId assessmentStatus assessmentScore assessmentStartedAt assessmentDeadline internshipEligible paymentStatus paymentId paymentPaidAt createdAt updatedAt";
class RouteError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) {
    super(message);
  }
}
function headers(): Headers {
  return new Headers({
    "X-Request-Id": randomUUID(),
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    Vary: "Cookie, Authorization, Origin, Sec-Fetch-Site",
    "CDN-Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    Allow: "GET, HEAD, POST, PATCH, OPTIONS",
  });
}
function respond(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: headers() });
}
function fail(code: string, message: string, status = 400): never {
  throw new RouteError(code, message, status);
}
function handle(error: unknown): NextResponse {
  if (error instanceof RouteError) return respond({ success: false, code: error.code, message: error.message }, error.status);
  console.error("[ADMIN_APPROVAL]", error instanceof Error ? error.name : "UnknownError");
  return respond({ success: false, code: "INTERNAL_SERVER_ERROR", message: "Unable to process the request." }, 500);
}
async function requireAdmin(request: NextRequest) {
  const cookies = request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME);
  const token = cookies.length === 1 ? cookies[0].value : undefined;
  if (!token || token.length > 8192) return fail("UNAUTHORIZED", "Admin authentication required.", 401);
  const admin = await getVerifiedAdminFromToken(token);
  if (!admin) return fail("UNAUTHORIZED", "A valid admin session is required.", 401);
  if (admin.sessionType !== "admin" || !admin.adminRole || !ROLES.has(admin.adminRole) || admin.permissions?.applications !== true) {
    return fail("FORBIDDEN", "Main Admin application permission is required.", 403);
  }
  return { id: admin.id, role: admin.adminRole };
}
function checkOrigin(request: NextRequest): void {
  const origin = request.headers.get("origin");
  const allowed = new Set(["https://cncareers.me", "https://www.cncareers.me"]);
  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value) continue;
    try { const url = new URL(value); if (url.protocol === "https:" && !url.username && !url.password) allowed.add(url.origin); } catch { continue; }
  }
  if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) allowed.add(request.nextUrl.origin);
  if (!origin || ![null, "same-origin"].includes(request.headers.get("sec-fetch-site")) || origin !== request.nextUrl.origin || !allowed.has(origin) || request.nextUrl.search) {
    fail("INVALID_ORIGIN", "Request origin is not allowed.", 403);
  }
}
async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return fail("UNSUPPORTED_MEDIA_TYPE", "JSON content is required.", 415);
  }
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) return fail("INVALID_BODY", "Invalid content length.");
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") return fail("UNSUPPORTED_MEDIA_TYPE", "Encoded bodies are not supported.", 415);
  if (Number(length) > MAX_BODY) return fail("BODY_TOO_LARGE", "Request body is too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) return fail("INVALID_BODY", "Request body is required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        void reader.cancel().catch(() => undefined);
        return fail("BODY_TOO_LARGE", "Request body is too large.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (length !== null && Number(length) !== size) return fail("INVALID_BODY", "Content length does not match the request body.");
  let body: unknown;
  try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); } catch { return fail("INVALID_BODY", "Invalid JSON body."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("INVALID_BODY", "JSON object required.");
  const record = body as Record<string, unknown>;
  const allowed = new Set(request.method === "PATCH" ? ["applicationId", "status", "reason"] : ["applicationId", "action", "reason"]);
  if (Object.keys(record).some(key => !allowed.has(key))) return fail("INVALID_BODY", "Unsupported request fields.");
  if (Object.values(record).some(value => typeof value !== "string")) return fail("INVALID_BODY", "Request fields must be strings.");
  return record;
}
function applicationId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Z0-9_-]{1,50}$/i.test(value.trim())) return fail("APPLICATION_ID_INVALID", "A valid application ID is required.");
  return value.trim().toUpperCase();
}
function reasonOf(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > 1000 || /\u0000/.test(value)) return fail("INVALID_REASON", "Invalid rejection reason.");
  return value.trim();
}
function pageNumber(value: string | null, fallback: number, max: number): number {
  if (value === null) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1 || number > max) return fail("INVALID_PAGINATION", "Invalid pagination parameters.");
  return number;
}
function serviceResponse(result: { success: boolean; message: string; code?: string; data?: unknown }, status = 200): NextResponse {
  if (result.success) {
    const data = result.data && typeof result.data === "object" ? result.data as Record<string, unknown> : undefined;
    if (result.code === "CREDENTIAL_EMAIL_FAILED" || data?.credentialsSent === false) {
      console.warn("[ADMIN_APPROVAL] Credential email not confirmed", { code: result.code ?? "CREDENTIAL_EMAIL_FAILED" });
      return respond({ ...result, code: "CREDENTIAL_EMAIL_FAILED", warning: true, emailStatus: "unconfirmed", message: "Account changes were saved, but credential email acceptance could not be confirmed. Check email provider logs before regenerating credentials again." }, status);
    }
    if (data?.credentialsSent === true) return respond({ ...result, emailStatus: "accepted" }, status);
    return respond(result, status);
  }
  const code = result.code ?? "ACTION_FAILED";
  if (code === "INVALID_STUDENT_DATA") {
    const response = respond({ success: false, code, message: "Student account validation failed. Contact Main Admin support with the request ID before retrying." }, 400);
    console.warn("[ADMIN_APPROVAL_SERVICE_VALIDATION]", { requestId: response.headers.get("X-Request-Id"), code, service: "application.service" });
    return response;
  }
  const http = /NOT_FOUND/.test(code) ? 404 : /UNAUTHORIZED/.test(code) ? 401 : /FORBIDDEN|NOT_VERIFIED|CONSENT_REQUIRED/.test(code) ? 403 : /ALREADY|CONFLICT|NOT_APPROVED|REJECTED|INVALID_APPLICATION_STATE/.test(code) ? 409 : /EMAIL_FAILED|EMAIL_UNAVAILABLE/.test(code) ? 502 : /DATABASE|TRANSACTION/.test(code) ? 503 : /INVALID|REQUIRED|INCOMPLETE/.test(code) ? 400 : 500;
  return respond({ success: false, code, message: http >= 500 ? "Application service temporarily unavailable." : result.message }, http);
}
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") return fail("INVALID_ORIGIN", "Cross-site reads are not allowed.", 403);
    await requireAdmin(request);
    await connectDB();
    const params = request.nextUrl.searchParams;
    for (const key of params.keys()) {
      if (!["status", "page", "limit", "search"].includes(key) || params.getAll(key).length !== 1) return fail("INVALID_QUERY", "Unsupported or duplicate query parameter.");
    }
    const status = (params.get("status") ?? "").trim().toLowerCase();
    if (status && status !== "all" && !STATUSES.has(status)) return fail("INVALID_STATUS", "Unsupported application status.");
    const page = pageNumber(params.get("page"), 1, 10000);
    const limit = pageNumber(params.get("limit"), 50, 100);
    const filter: Record<string, unknown> = {};
    if (status && status !== "all") filter.status = status;
    const search = (params.get("search") ?? "").trim();
    if (search.length > 120) return fail("INVALID_SEARCH", "Search is too long.");
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = ["applicationId", "fullName", "email", "studentId", "applicantId", "internshipTrack", "internshipDomain"].map(key => ({ [key]: regex }));
    }
    const [data, total] = await Promise.all([
      Application.find(filter).select(PUBLIC_FIELDS).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(8000).lean().exec(),
      Application.countDocuments(filter).maxTimeMS(8000).exec(),
    ]);
    return respond({ success: true, message: "Applications fetched successfully.", data, total, pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNextPage: page * limit < total, hasPreviousPage: page > 1 } });
  } catch (error) { return handle(error); }
}
async function assertRecruitmentRejectionAllowed(id: string): Promise<void> {
  await connectDB();
  const records = await Application.find({ applicationId: id })
    .select("status paymentStatus finalStudentId finalAccountStatus enrollmentReviewStatus")
    .limit(2).maxTimeMS(8000).lean().exec();
  if (records.length > 1) fail("APPLICATION_IDENTITY_CONFLICT", "Duplicate application records require reconciliation.", 409);
  const record = records[0];
  if (!record) fail("APPLICATION_NOT_FOUND", "Application not found.", 404);
  if (FINAL_PAYMENT_STATES.has(String(record.paymentStatus ?? "").toLowerCase()) ||
      record.finalStudentId ||
      ["active", "approved"].includes(String(record.finalAccountStatus ?? "").toLowerCase()) ||
      ["approved", "completed"].includes(String(record.enrollmentReviewStatus ?? "").toLowerCase())) {
    fail("APPLICATION_STATUS_CONFLICT", "Paid or finalized admissions require the Student Admin review workflow.", 409);
  }
}
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    checkOrigin(request);
    const actor = await requireAdmin(request);
    const body = await readBody(request);
    const id = applicationId(body.applicationId);
    const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
    const reason = reasonOf(body.reason);
    if (!["approve", "reject", "resend_credentials"].includes(action)) return fail("INVALID_ACTION", "Unsupported application action.");
    if (action === "reject") {
      if (reason.length < 3) return fail("REJECTION_REASON_REQUIRED", "A rejection reason is required.");
      await assertRecruitmentRejectionAllowed(id);
      return serviceResponse(await rejectApplication({ applicationId: id, actor, reason }));
    }
    await connectDB();
    const applications = await Application.find({ applicationId: id }).select("applicationId status studentId email emailVerified emailVerifiedAt consentTerms consentPrivacy consentDeclaration flowVersion applicantId applicantAccessStatus internshipDomain internshipTrack enrollmentReviewStatus paymentStatus finalStudentId finalAccountStatus approvedAt applicantCredentialsIssuedAt applicantCredentialsExpiresAt").limit(2).maxTimeMS(8000).lean().exec();
    if (applications.length > 1) return fail("APPLICATION_IDENTITY_CONFLICT", "Duplicate application records require reconciliation.", 409);
    const application = applications[0];
    if (!application) return fail("APPLICATION_NOT_FOUND", "Application not found.", 404);
    if (FINAL_PAYMENT_STATES.has(String(application.paymentStatus ?? "").toLowerCase()) ||
        application.finalStudentId ||
        ["active", "approved"].includes(String(application.finalAccountStatus ?? "").toLowerCase()) ||
        ["approved", "completed"].includes(String(application.enrollmentReviewStatus ?? "").toLowerCase())) {
      return fail("APPLICATION_STATUS_CONFLICT", "This application has moved beyond recruitment.", 409);
    }
    if (action === "approve") {
      if (application.status === "approved") return fail("APPLICATION_ALREADY_APPROVED", "Application is already approved. Review applicant access before reissuing credentials.", 409);
      if (!["pending", "under_review", "rejected"].includes(String(application.status))) return fail("INVALID_APPLICATION_STATE", "Application state requires reconciliation.", 409);
    if (application.status === "rejected") return fail("APPLICATION_REJECTED", "Rejected applications cannot be approved through this action.", 409);
      const domain = normalizeAssessmentDomain(application.internshipDomain || application.internshipTrack || "");
      if (!domain || (application.internshipDomain && application.internshipTrack && normalizeAssessmentDomain(application.internshipTrack) !== domain)) return fail("INVALID_APPLICATION_DOMAIN", "Review the application domain before approval.", 409);
      if (application.emailVerified !== true) return fail("EMAIL_NOT_VERIFIED", "Applicant email verification is required.", 403);
      if (!application.emailVerifiedAt || !Number.isFinite(new Date(application.emailVerifiedAt).getTime()) || new Date(application.emailVerifiedAt).getTime() > Date.now()) return fail("EMAIL_VERIFICATION_EVIDENCE_REQUIRED", "Email verification evidence requires reconciliation.", 409);
      if (application.consentTerms !== true || application.consentPrivacy !== true || application.consentDeclaration !== true) return fail("CONSENT_REQUIRED", "Applicant consent is required.", 403);
      return serviceResponse(await approveApplication({ applicationId: id, actor, sendCredentials: true }), 201);
    }
    if (application.status !== "approved") return fail("APPLICATION_NOT_APPROVED", "Application must be approved.", 409);
    if (application.flowVersion !== 2 || application.applicantAccessStatus !== "active" || !application.applicantId) {
      return fail("APPLICATION_STATUS_CONFLICT", "Only active applicant credentials can be reissued through recruitment.", 409);
    }
    const issuedAt = application.applicantCredentialsIssuedAt ? new Date(application.applicantCredentialsIssuedAt).getTime() : NaN;
    const expiresAt = application.applicantCredentialsExpiresAt ? new Date(application.applicantCredentialsExpiresAt).getTime() : NaN;
    if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || issuedAt > Date.now() || expiresAt - issuedAt !== 72 * 60 * 60 * 1000 || Date.now() >= expiresAt) {
      return fail("APPLICATION_STATUS_CONFLICT", "Applicant access has expired. Authorized applicant reactivation is required.", 409);
    }
    const students = await Student.find({ applicationId: id }).select("studentId email loginEnabled accountLocked applicationStatus flowVersion applicantId applicationDomain initialCredentialsRevokedAt studentOpsApprovalStatus dashboardLoginEnabled").limit(2).maxTimeMS(8000).lean().exec();
    if (students.length > 1) return fail("STUDENT_IDENTITY_CONFLICT", "Duplicate student records require reconciliation.", 409);
    const student = students[0];
    if (!student) return fail("STUDENT_NOT_FOUND", "Linked student account not found.", 404);
    if (application.emailVerified !== true || !application.email || !student.email || application.email.trim().toLowerCase() !== student.email.trim().toLowerCase() || !student.studentId || student.studentId !== application.studentId || student.loginEnabled !== true || student.accountLocked === true || student.applicationStatus !== "approved") return fail("STUDENT_STATUS_CONFLICT", "Review the linked student account before resending credentials.", 409);
    if (application.flowVersion === 2 || student.flowVersion === 2) {
      if (application.flowVersion !== 2 || student.dashboardLoginEnabled === true || application.applicantAccessStatus !== "active" || student.flowVersion !== 2 || !application.applicantId || student.applicantId !== application.applicantId || normalizeAssessmentDomain(student.applicationDomain || "") !== normalizeAssessmentDomain(application.internshipDomain || application.internshipTrack || "") || student.initialCredentialsRevokedAt || student.studentOpsApprovalStatus === "approved") return fail("STUDENT_STATUS_CONFLICT", "Applicant credentials are no longer eligible for resend.", 409);
    }
    return serviceResponse(await resendCredentials({ studentId: student.studentId, actor }));
  } catch (error) { return handle(error); }
}
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    checkOrigin(request);
    const actor = await requireAdmin(request);
    const body = await readBody(request);
    const id = applicationId(body.applicationId);
    const status = typeof body.status === "string" ? body.status.trim().toLowerCase() : "";
    const reason = reasonOf(body.reason);
    if (status === "rejected") {
      if (reason.length < 3) return fail("REJECTION_REASON_REQUIRED", "A rejection reason is required.");
      await assertRecruitmentRejectionAllowed(id);
      return serviceResponse(await rejectApplication({ applicationId: id, actor, reason }));
    }
    if (status !== "pending" && status !== "under_review") return fail("INVALID_STATUS", "Use pending, under_review or rejected. Approval requires POST.");
    await connectDB();
    await assertRecruitmentRejectionAllowed(id);
    const application = await Application.findOneAndUpdate(
      {
        applicationId: id,
        status: { $in: ["pending", "under_review"] },
        applicantId: { $in: [null, ""] },
        studentId: { $in: [null, ""] },
        enrollmentId: null,
        paymentId: { $in: [null, ""] },
        paymentPaidAt: null,
        paymentStatus: { $in: [null, "not_required", "pending", "failed"] },
        finalStudentId: { $in: [null, ""] },
        finalAccountStatus: { $in: [null, "not_created", "activation_pending"] },
        enrollmentReviewStatus: { $in: [null, "not_ready", "pending", "on_hold", "rejected"] },
      },
      { $set: { status } },
      { returnDocument: "after", runValidators: true },
    ).select("applicationId status").lean().exec();
    if (!application) {
      if (!(await Application.exists({ applicationId: id }))) return fail("APPLICATION_NOT_FOUND", "Application not found.", 404);
      return fail("APPLICATION_STATUS_CONFLICT", "Finalized applications cannot be reopened through this action.", 409);
    }
    return respond({ success: true, message: "Application status updated successfully.", data: { applicationId: application.applicationId, status: application.status, rejectionReason: null, updatedBy: actor.id } });
  } catch (error) { return handle(error); }
}
export async function HEAD(request: NextRequest): Promise<NextResponse> {
  const response = await GET(request);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}
export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers() });
}
