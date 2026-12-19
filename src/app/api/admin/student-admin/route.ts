import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { ADMIN_AUTH_COOKIE_NAME, AUTH_COOKIE_NAME, getVerifiedAdminFromToken } from "@/lib/auth";
import getStudentAdminModel, { hasStudentAdminMainApproval, getStudentAdminPermissionDependencyErrors, STUDENT_ADMIN_PERMISSIONS, type StudentAdminPermission } from "@/models/StudentAdmin";
import { isKnownStudentAdminPermission } from "@/lib/permissions";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MAX_BODY = 16384;
class RouteError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400, public readonly details?: unknown) {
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
    Allow: "GET, PATCH, OPTIONS",
  });
}
function respond(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: headers() });
}
function fail(code: string, message: string, status = 400): never {
  throw new RouteError(code, message, status);
}
function handle(error: unknown): NextResponse {
  if (error instanceof RouteError) return respond({ success: false, code: error.code, message: error.message, details: error.details }, error.status);
  if (error instanceof Error && error.name === "ValidationError") {
    const errors = (error as Error & { errors?: Record<string, { path?: string }> }).errors ?? {};
    const fields = Object.keys(errors).filter(key => /^[a-zA-Z0-9_.]+$/.test(key));
    return respond({ success: false, code: "PERMISSION_VALIDATION_FAILED", message: `Account validation failed: ${fields.join(", ") || "unknown field"}.`, details: { fields } }, 409);
  }
  console.error("[ADMIN_STUDENT_ADMIN]", error instanceof Error ? error.name : "UnknownError");
  return respond({ success: false, code: "INTERNAL_SERVER_ERROR", message: "Unable to process the request." }, 500);
}
async function requireAdmin(request: NextRequest) {
  const token = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value || request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!token) return fail("UNAUTHORIZED", "Admin authentication required.", 401);
  const admin = await getVerifiedAdminFromToken(token);
  if (!admin) return fail("UNAUTHORIZED", "A valid admin session is required.", 401);
  if (admin.sessionType !== "admin" || admin.adminRole !== "Super Admin") {
    return fail("FORBIDDEN", "Super Admin authorization is required.", 403);
  }
  return { id: admin.id, role: admin.adminRole };
}
function allowedOrigin(request: NextRequest): string {
  const configured = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    try { const url = new URL(configured); if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Invalid origin"); return url.origin; } catch { return fail("INVALID_CONFIGURATION", "Application origin is not configured correctly.", 503); }
  }
  if (process.env.NODE_ENV === "production") return fail("INVALID_CONFIGURATION", "Application origin must be configured.", 503);
  return request.nextUrl.origin;
}
function checkOrigin(request: NextRequest): void {
  const origin = request.headers.get("origin");
  if (["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "") || !origin || origin !== allowedOrigin(request)) {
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
const FIELDS = "adminId fullName email role registrationStatus isActive isEmailVerified mainAdminApprovalStatus permissions permissionsVersion permissionsUpdatedAt permissionsUpdatedBy";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin(request);
    const model = await getStudentAdminModel();
    const raw = request.nextUrl.searchParams.get("page") ?? "1";
    const page = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(page) || page < 1 || page > 10000) return fail("INVALID_PAGE", "Invalid page.");
    const [data, total] = await Promise.all([
      model.find({}).select(FIELDS).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 50).limit(50).maxTimeMS(8000).lean().exec(),
      model.countDocuments({}).maxTimeMS(8000).exec(),
    ]);
    await requireAdmin(request);
    return respond({ success: true, data, total, pagination: { page, limit: 50, totalPages: Math.ceil(total / 50) }, permissionKeys: STUDENT_ADMIN_PERMISSIONS });
  } catch (error) { return handle(error); }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    checkOrigin(request);
    const actor = await requireAdmin(request);
    const body = await readBody(request);
    if (Object.keys(body).some(key => !["adminId", "permissions", "permissionsVersion", "reason"].includes(key))) return fail("INVALID_BODY", "Unsupported field.");
    const id = typeof body.adminId === "string" ? body.adminId.trim().toUpperCase() : "";
    if (!/^[A-Z0-9][A-Z0-9_-]{3,39}$/.test(id)) return fail("INVALID_ADMIN_ID", "Invalid administrator ID.");
    if (typeof actor.id !== "string" || !actor.id.trim() || actor.id.length > 100 || actor.id.toUpperCase() === id) return fail("FORBIDDEN", "Independent administrator authorization required.", 403);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 3 || reason.length > 500 || /[\u0000-\u001f]/.test(reason)) return fail("INVALID_REASON", "A valid change reason is required.");
    const version = body.permissionsVersion;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || version >= Number.MAX_SAFE_INTEGER) return fail("INVALID_VERSION", "A valid permission version is required.");
    if (!body.permissions || typeof body.permissions !== "object" || Array.isArray(body.permissions)) return fail("INVALID_PERMISSIONS", "Permission changes are required.");
    const changes = Object.entries(body.permissions);
    if (!changes.length || changes.some(([key, value]) => !isKnownStudentAdminPermission(key) || !STUDENT_ADMIN_PERMISSIONS.includes(key as StudentAdminPermission) || typeof value !== "boolean")) return fail("INVALID_PERMISSIONS", "Unknown permission or invalid value.");
    const model = await getStudentAdminModel();
    const target = await model.findOne({ adminId: id }).maxTimeMS(8000).exec();
    if (!target) return fail("ADMIN_NOT_FOUND", "Student Admin not found.", 404);
    if (!hasStudentAdminMainApproval(target)) return fail("APPROVAL_REQUIRED", "An active approved Student Admin is required.", 409);
    if (target.permissionsVersion !== version) return fail("VERSION_CONFLICT", "Refresh permissions and try again.", 409);
    const next = Object.fromEntries(STUDENT_ADMIN_PERMISSIONS.map(key => [key, target.permissions?.[key] === true])) as Record<StudentAdminPermission, boolean>;
    for (const [key, value] of changes) {
      if (!isKnownStudentAdminPermission(key)) return fail("INVALID_PERMISSIONS", "Unknown permission.");
      next[key] = value === true;
    }
    const dependencies = getStudentAdminPermissionDependencyErrors(next);
    if (dependencies.length) {
      throw new RouteError("PERMISSION_DEPENDENCY_REQUIRED", dependencies.map(({ permission, dependency }) => `${permission} requires ${dependency}`).join("; "), 409, dependencies);
    }
    const changed = STUDENT_ADMIN_PERMISSIONS.filter(key => next[key] !== (target.permissions?.[key] === true));
    if (!changed.length) return respond({ success: true, message: "No changes required.", data: { adminId: id, permissions: next, permissionsVersion: version } });
    const now = new Date();
    const previousUpdatedAt = target.updatedAt;
    if (!(previousUpdatedAt instanceof Date) || !Number.isFinite(previousUpdatedAt.getTime())) return fail("ACCOUNT_REPAIR_REQUIRED", "Account timestamp requires administrator review.", 409);
    const fields = { permissions: next, permissionsVersion: version + 1, permissionsUpdatedAt: now, permissionsUpdatedBy: actor.id, permissionsUpdateReason: reason, updatedBy: actor.id };
    const currentActor = await requireAdmin(request);
    if (currentActor.id !== actor.id) return fail("FORBIDDEN", "Administrator session changed.", 403);
    const updated = await model.findOneAndUpdate(
      { _id: target._id, permissionsVersion: version, updatedAt: previousUpdatedAt, mainAdminApprovalStatus: "approved", isActive: true, isEmailVerified: true, registrationStatus: "active", mainAdminApprovedBy: target.mainAdminApprovedBy, mainAdminApprovedAt: target.mainAdminApprovedAt },
      { $set: fields, $push: { auditHistory: { $each: [{ action: "permissions_updated", performedBy: actor.id, performedByRole: actor.role, reason, referenceId: String(version + 1), createdAt: now }], $slice: -200 } } },
      { new: true, runValidators: true, strict: "throw", maxTimeMS: 8000 }
    ).select(FIELDS).lean().exec();
    if (!updated) return fail("VERSION_CONFLICT", "Account changed. Refresh and try again.", 409);
    return respond({ success: true, message: "Permissions updated. Student Admin must sign in again.", data: updated, changed });
  } catch (error) { return handle(error); }
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers() });
}

function methodNotAllowed(): NextResponse {
  return respond({ success: false, code: "METHOD_NOT_ALLOWED", message: "Method not allowed." }, 405);
}
export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const DELETE = methodNotAllowed;
