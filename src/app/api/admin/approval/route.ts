import "server-only";
import { NextRequest, NextResponse } from "next/server";
import Application from "@/models/Application";
import Student from "@/models/Student";
import connectDB from "@/lib/db";
import { ADMIN_AUTH_COOKIE_NAME, AUTH_COOKIE_NAME, getVerifiedAdminFromToken } from "@/lib/auth";
import { approveApplication, rejectApplication, resendCredentials } from "@/services/application.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MAX_BODY = 16384;
const ROLES = new Set(["Super Admin", "Admin", "HR"]);
const STATUSES = new Set(["pending", "under_review", "approved", "rejected"]);
const PUBLIC_FIELDS = "_id applicationId fullName email phone collegeUniversity course branchStream graduationYear internshipTrack skills internshipId internshipTitle internshipDomain planCode selectedDuration durationMonths price priceInPaise currency consentTerms consentPrivacy consentDeclaration emailVerified emailVerifiedAt status studentId assessmentStatus assessmentScore assessmentStartedAt assessmentDeadline internshipEligible paymentStatus paymentId paymentPaidAt createdAt updatedAt";
class RouteError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) {
    super(message);
  }
}
function headers(): Headers {
  return new Headers({
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    Vary: "Cookie",
    Allow: "GET, POST, PATCH, OPTIONS",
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
  const token = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value || request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!token) return fail("UNAUTHORIZED", "Admin authentication required.", 401);
  const admin = await getVerifiedAdminFromToken(token);
  if (!admin) return fail("UNAUTHORIZED", "A valid admin session is required.", 401);
  if (admin.sessionType !== "admin" || !admin.adminRole || !ROLES.has(admin.adminRole) || admin.permissions?.applications !== true) {
    return fail("FORBIDDEN", "Main Admin application permission is required.", 403);
  }
  return { id: admin.id, role: admin.adminRole };
}
function checkOrigin(request: NextRequest): void {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" || origin !== request.nextUrl.origin) {
    fail("INVALID_ORIGIN", "Request origin is not allowed.", 403);
  }
}
async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return fail("UNSUPPORTED_MEDIA_TYPE", "JSON content is required.", 415);
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY) return fail("BODY_TOO_LARGE", "Request body is too large.", 413);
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
        await reader.cancel();
        return fail("BODY_TOO_LARGE", "Request body is too large.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return fail("INVALID_BODY", "Invalid JSON body."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("INVALID_BODY", "JSON object required.");
  return body as Record<string, unknown>;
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
  if (result.success) return respond(result, status);
  const code = result.code ?? "ACTION_FAILED";
  const http = /NOT_FOUND/.test(code) ? 404 : /UNAUTHORIZED/.test(code) ? 401 : /FORBIDDEN|NOT_VERIFIED|CONSENT_REQUIRED/.test(code) ? 403 : /ALREADY|CONFLICT|NOT_APPROVED|REJECTED|INVALID_APPLICATION_STATE/.test(code) ? 409 : /EMAIL_FAILED/.test(code) ? 502 : /DATABASE|TRANSACTION/.test(code) ? 503 : /INVALID|REQUIRED|INCOMPLETE/.test(code) ? 400 : 500;
  return respond(result, http);
}
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin(request);
    await connectDB();
    const params = request.nextUrl.searchParams;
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
      filter.$or = ["applicationId", "fullName", "email", "studentId", "internshipTrack"].map(key => ({ [key]: regex }));
    }
    const [data, total] = await Promise.all([
      Application.find(filter).select(PUBLIC_FIELDS).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(8000).lean().exec(),
      Application.countDocuments(filter).maxTimeMS(8000).exec(),
    ]);
    return respond({ success: true, message: "Applications fetched successfully.", data, total, pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNextPage: page * limit < total, hasPreviousPage: page > 1 } });
  } catch (error) { return handle(error); }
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
      return serviceResponse(await rejectApplication({ applicationId: id, actor, reason }));
    }
    await connectDB();
    const application = await Application.findOne({ applicationId: id }).select("applicationId status studentId emailVerified consentTerms consentPrivacy consentDeclaration").lean().exec();
    if (!application) return fail("APPLICATION_NOT_FOUND", "Application not found.", 404);
    if (action === "approve") {
      if (application.emailVerified !== true) return fail("EMAIL_NOT_VERIFIED", "Applicant email verification is required.", 403);
      if (application.consentTerms !== true || application.consentPrivacy !== true || application.consentDeclaration !== true) return fail("CONSENT_REQUIRED", "Applicant consent is required.", 403);
      return serviceResponse(await approveApplication({ applicationId: id, actor, sendCredentials: true }), 201);
    }
    if (application.status !== "approved") return fail("APPLICATION_NOT_APPROVED", "Application must be approved.", 409);
    const student = await Student.findOne({ applicationId: id }).select("studentId loginEnabled accountLocked applicationStatus").lean().exec();
    if (!student) return fail("STUDENT_NOT_FOUND", "Linked student account not found.", 404);
    if (!student.studentId || student.studentId !== application.studentId || student.loginEnabled !== true || student.accountLocked === true || student.applicationStatus !== "approved") return fail("STUDENT_STATUS_CONFLICT", "Review the linked student account before resending credentials.", 409);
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
      return serviceResponse(await rejectApplication({ applicationId: id, actor, reason }));
    }
    if (status !== "pending" && status !== "under_review") return fail("INVALID_STATUS", "Use pending, under_review or rejected. Approval requires POST.");
    await connectDB();
    const application = await Application.findOneAndUpdate({ applicationId: id, status: { $in: ["pending", "under_review"] } }, { $set: { status } }, { new: true, runValidators: true }).select("applicationId status").lean().exec();
    if (!application) {
      if (!(await Application.exists({ applicationId: id }))) return fail("APPLICATION_NOT_FOUND", "Application not found.", 404);
      return fail("APPLICATION_STATUS_CONFLICT", "Finalized applications cannot be reopened through this action.", 409);
    }
    return respond({ success: true, message: "Application status updated successfully.", data: { applicationId: application.applicationId, status: application.status, rejectionReason: null, updatedBy: actor.id } });
  } catch (error) { return handle(error); }
}
export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers() });
}
