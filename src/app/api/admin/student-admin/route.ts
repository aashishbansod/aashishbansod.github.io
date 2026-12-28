import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { ADMIN_AUTH_COOKIE_NAME, getVerifiedAdminFromToken } from "@/lib/auth";
import getStudentAdminModel, { getStudentAdminEffectivePermissions, STUDENT_ADMIN_MAIN_ADMIN_ONLY_PERMISSIONS, StudentAdminAuthorizationError, type StudentAdminAccessRecord, STUDENT_ADMIN_PERMISSIONS } from "@/models/StudentAdmin";
import { isKnownStudentAdminPermission } from "@/lib/permissions";
import { manageStudentAdmin, getStudentAdminManagementRecord, type StudentAdminManagementAction } from "@/services/student-admin.service";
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
  if (error instanceof StudentAdminAuthorizationError) return respond({ success: false, code: error.code, message: error.message }, error.statusCode);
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
  if (request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME).length !== 1) return fail("UNAUTHORIZED", "Admin authentication required.", 401);
  const token = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value;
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
  try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); } catch { return fail("INVALID_BODY", "Invalid JSON body."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("INVALID_BODY", "JSON object required.");
  return body as Record<string, unknown>;
}
const FIELDS = "adminId fullName email role registrationStatus isActive isEmailVerified mainAdminApprovalStatus permissions permissionsVersion permissionsUpdatedAt permissionsUpdatedBy security.sessionVersion security.accountLocked security.lockedUntil security.requiresPasswordChange emailVerifiedAt mainAdminApprovedAt mainAdminApprovedBy updatedAt";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const actor = await requireAdmin(request);
    const model = await getStudentAdminModel();
    const params = request.nextUrl.searchParams;
    if ([...params.keys()].some(k => !["page", "adminId"].includes(k) || params.getAll(k).length !== 1)) return fail("INVALID_QUERY", "Invalid query parameters.");
    if (params.has("adminId")) {
      if (params.has("page")) return fail("INVALID_QUERY", "Choose detail or list view.");
      const data = await getStudentAdminManagementRecord(request, params.get("adminId") ?? "");
      return respond({ success: true, data });
    }
    const raw = request.nextUrl.searchParams.get("page") ?? "1";
    const page = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(page) || page < 1 || page > 10000) return fail("INVALID_PAGE", "Invalid page.");
    const [data, total] = await Promise.all([
      model.find({}).select(FIELDS).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 50).limit(50).read("primary").maxTimeMS(8000).lean().exec(),
      model.countDocuments({}).read("primary").maxTimeMS(8000).exec(),
    ]);
    if ((await requireAdmin(request)).id !== actor.id) return fail("SESSION_CHANGED", "Session changed.", 401);
    return respond({ success: true, data: data.map(row => ({ ...row, sessionVersion: row.security?.sessionVersion, effectivePermissions: getStudentAdminEffectivePermissions(row as unknown as StudentAdminAccessRecord) })), total, pagination: { page, limit: 50, totalPages: Math.ceil(total / 50) }, permissionKeys: STUDENT_ADMIN_PERMISSIONS, reservedPermissions: [...STUDENT_ADMIN_MAIN_ADMIN_ONLY_PERMISSIONS] });
  } catch (error) { return handle(error); }
}

const actions = ["approve", "reject", "revoke", "suspend", "restore", "update-permissions", "revoke-sessions"] as const;

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    checkOrigin(request);
    await requireAdmin(request);
    if (request.nextUrl.search) return fail("INVALID_QUERY", "Query parameters are not allowed.");
    const body = await readBody(request);
    if (Object.keys(body).some(key => !["adminId", "action", "permissions", "permissionsVersion", "expectedPermissionsVersion", "expectedSessionVersion", "reason"].includes(key))) return fail("INVALID_BODY", "Unsupported field.");
    const action = body.action ?? "update-permissions";
    if (typeof action !== "string" || !actions.includes(action as StudentAdminManagementAction)) return fail("INVALID_ACTION", "Unsupported action.");
    const id = typeof body.adminId === "string" ? body.adminId.trim().toUpperCase() : "";
    if (!/^[A-Z0-9][A-Z0-9_-]{3,39}$/.test(id)) return fail("INVALID_ADMIN_ID", "Invalid administrator ID.");
    if (body.permissionsVersion !== undefined && body.expectedPermissionsVersion !== undefined && body.permissionsVersion !== body.expectedPermissionsVersion) return fail("INVALID_VERSION", "Conflicting versions.");
    const version = body.expectedPermissionsVersion ?? body.permissionsVersion;
    const sessionVersion = body.expectedSessionVersion;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || typeof sessionVersion !== "number" || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0) return fail("INVALID_VERSION", "Current permission and session versions are required.");
    if (typeof body.reason !== "string") return fail("INVALID_REASON", "A review reason is required.");
    let permissions = body.permissions;
    if (action === "update-permissions") {
      if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) return fail("INVALID_PERMISSIONS", "Permission changes required.");
      const entries = Object.entries(permissions);
      if (!entries.length || entries.some(([key, value]) => !isKnownStudentAdminPermission(key) || typeof value !== "boolean")) return fail("INVALID_PERMISSIONS", "Invalid permission changes.");
      const row = await getStudentAdminManagementRecord(request, id);
      if (row.permissionsVersion !== version || row.security?.sessionVersion !== sessionVersion) return fail("VERSION_CONFLICT", "Refresh the account before retrying.", 409);
      permissions = { ...Object.fromEntries(STUDENT_ADMIN_PERMISSIONS.map(key => [key, row.permissions?.[key] === true])), ...Object.fromEntries(entries) };
    }
    const result = await manageStudentAdmin(request, { adminId: id, action: action as StudentAdminManagementAction, reason: body.reason, expectedPermissionsVersion: version, expectedSessionVersion: sessionVersion, ...(permissions === undefined ? {} : { permissions }) });
    return respond({ success: true, message: "Account updated. Existing sessions revoked. Refresh account details.", data: result, refreshRequired: true });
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
