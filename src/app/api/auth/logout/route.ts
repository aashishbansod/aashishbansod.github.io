import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  verifyAccessToken,
  AUTH_COOKIE_NAME,
  AUTH_COOKIE_OPTIONS,
  ADMIN_AUTH_COOKIE_NAME,
  ADMIN_AUTH_COOKIE_OPTIONS,
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
  STUDENT_ADMIN_AUTH_COOKIE_OPTIONS,
  STUDENT_AUTH_COOKIE_NAME,
  STUDENT_AUTH_COOKIE_OPTIONS,
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  STUDENT_DASHBOARD_AUTH_COOKIE_OPTIONS,
} from "@/lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const MAX_BODY_BYTES = 2048;
const ALLOWED_METHODS = "POST, OPTIONS";
const LOGOUT_SCOPES = [
  "admin",
  "student-admin",
  "student",
  "student-dashboard",
  "all",
] as const;
type LogoutScope = (typeof LOGOUT_SCOPES)[number];
type CookieOptions =
  | typeof AUTH_COOKIE_OPTIONS
  | typeof ADMIN_AUTH_COOKIE_OPTIONS
  | typeof STUDENT_ADMIN_AUTH_COOKIE_OPTIONS
  | typeof STUDENT_AUTH_COOKIE_OPTIONS
  | typeof STUDENT_DASHBOARD_AUTH_COOKIE_OPTIONS;
const SECURITY_HEADERS = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  Vary: "Cookie",
} as const;
function getRequestId(request: NextRequest): string {
  const supplied = request.headers.get("x-request-id")?.trim();
  return supplied && /^[a-zA-Z0-9._:-]{8,128}$/.test(supplied)
    ? supplied
    : randomUUID();
}
function applySecurityHeaders(
  response: NextResponse,
  requestId: string,
): NextResponse {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(name, value);
  }
  response.headers.set("X-Request-ID", requestId);
  if (process.env.NODE_ENV === "production") {
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return response;
}
function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  requestId: string,
): NextResponse {
  return applySecurityHeaders(
    NextResponse.json(body, { status }),
    requestId,
  );
}
function emptyResponse(status: number, requestId: string): NextResponse {
  return applySecurityHeaders(new NextResponse(null, { status }), requestId);
}
function isSameOriginRequest(request: NextRequest): boolean {
  if (request.headers.get("sec-fetch-site")?.toLowerCase() === "cross-site") return false;
  const origin = request.headers.get("origin")?.trim();
  if (origin) {
    try {
      return new URL(origin).origin === request.nextUrl.origin;
    } catch {
      return false;
    }
  }
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin === request.nextUrl.origin;
    } catch {
      return false;
    }
  }
  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  return fetchSite === "same-origin";
}
async function readBody(request: NextRequest): Promise<string | null> {
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader !== null && !/^\d+$/.test(lengthHeader)) throw new Error("INVALID_LENGTH");
  const declaredLength = lengthHeader === null ? null : Number(lengthHeader);
  if (declaredLength !== null && (!Number.isSafeInteger(declaredLength) || declaredLength > MAX_BODY_BYTES)) throw new Error("REQUEST_TOO_LARGE");
  if (!request.body) {
    if (declaredLength !== null && declaredLength !== 0) throw new Error("INVALID_LENGTH");
    return null;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("REQUEST_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (declaredLength !== null && declaredLength !== total) throw new Error("INVALID_LENGTH");
  if (total === 0) return null;
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("INVALID_ENCODING");
  }
}
function normalizeScope(value: unknown): LogoutScope | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  return (LOGOUT_SCOPES as readonly string[]).includes(normalized)
    ? (normalized as LogoutScope)
    : null;
}
function expireCookie(
  response: NextResponse,
  name: string,
  options: CookieOptions,
): void {
  response.cookies.set(name, "", {
    ...options,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: options.path || "/",
    maxAge: 0,
    expires: new Date(0),
  });
}
const PORTAL_COOKIES = {
  admin: [ADMIN_AUTH_COOKIE_NAME, ADMIN_AUTH_COOKIE_OPTIONS],
  "student-admin": [STUDENT_ADMIN_AUTH_COOKIE_NAME, STUDENT_ADMIN_AUTH_COOKIE_OPTIONS],
  student: [STUDENT_AUTH_COOKIE_NAME, STUDENT_AUTH_COOKIE_OPTIONS],
  "student-dashboard": [STUDENT_DASHBOARD_AUTH_COOKIE_NAME, STUDENT_DASHBOARD_AUTH_COOKIE_OPTIONS],
} as const;
type PortalScope = Exclude<LogoutScope, "all">;
function inferScope(request: NextRequest): PortalScope | null {
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const url = new URL(referer);
      if (url.origin === request.nextUrl.origin) {
        const path = url.pathname;
        if (/^\/student-admin(?:\/|$)/.test(path)) return "student-admin";
        if (/^\/admin(?:\/|$)/.test(path)) return "admin";
        if (/^\/student\/dashboard(?:\/|$)/.test(path)) return "student-dashboard";
        if (/^\/student(?:\/|$)/.test(path)) {
          const dashboard = request.cookies.has(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
          const student = request.cookies.has(STUDENT_AUTH_COOKIE_NAME);
          if (dashboard && student) return null;
          return dashboard ? "student-dashboard" : "student";
        }
      }
    } catch {
      return null;
    }
  }
  const scopes = (Object.keys(PORTAL_COOKIES) as PortalScope[]).filter(
    (scope) => request.cookies.has(PORTAL_COOKIES[scope][0]),
  );
  if (scopes.includes("student-admin") && scopes.includes("admin")) {
    const ops = request.cookies.get(STUDENT_ADMIN_AUTH_COOKIE_NAME)?.value;
    const admin = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value;
    if (ops && ops === admin) scopes.splice(scopes.indexOf("admin"), 1);
  }
  if (scopes.length === 1) return scopes[0];
  if (scopes.length !== 0) return null;
  const legacy = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!legacy) return null;
  const sessionType = verifyAccessToken(legacy)?.sessionType;
  const scope = normalizeScope(sessionType);
  return scope && scope !== "all" ? scope : null;
}
function applyLogoutScope(
  request: NextRequest,
  response: NextResponse,
  scope: LogoutScope,
): void {
  if (scope === "all") {
    for (const [name, options] of Object.values(PORTAL_COOKIES)) {
      expireCookie(response, name, options);
    }
    expireCookie(response, AUTH_COOKIE_NAME, AUTH_COOKIE_OPTIONS);
    return;
  }
  const [name, options] = PORTAL_COOKIES[scope];
  const token = request.cookies.get(name)?.value;
  expireCookie(response, name, options);
  const legacy = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (legacy) {
    const payload = verifyAccessToken(legacy);
    if ((token && token === legacy) || payload?.sessionType === scope) {
      expireCookie(response, AUTH_COOKIE_NAME, AUTH_COOKIE_OPTIONS);
    }
  }
  if (scope === "student-admin") {
    const alias = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value;
    if (alias && ((token && alias === token) || verifyAccessToken(alias)?.sessionType === "student-admin")) {
      expireCookie(response, ADMIN_AUTH_COOKIE_NAME, ADMIN_AUTH_COOKIE_OPTIONS);
    }
  }
}
function methodNotAllowed(request: NextRequest): NextResponse {
  const requestId = getRequestId(request);
  const response = jsonResponse(
    {
      success: false,
      message: "Method not allowed.",
      code: "METHOD_NOT_ALLOWED",
      requestId,
    },
    405,
    requestId,
  );
  response.headers.set("Allow", ALLOWED_METHODS);
  return response;
}
export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  if (!isSameOriginRequest(request)) {
    return jsonResponse(
      {
        success: false,
        message: "Cross-origin logout requests are not allowed.",
        code: "INVALID_ORIGIN",
        requestId,
      },
      403,
      requestId,
    );
  }
  const contentType = (request.headers.get("content-type") ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (contentType && contentType !== "application/json") {
    return jsonResponse(
      {
        success: false,
        message: "Unsupported logout request content type.",
        code: "INVALID_CONTENT_TYPE",
        requestId,
      },
      415,
      requestId,
    );
  }
  try {
    let scope: LogoutScope | null = null;
    const rawBody = await readBody(request);
    if (rawBody && contentType !== "application/json") {
      return jsonResponse({ success: false, code: "INVALID_CONTENT_TYPE", message: "JSON content type required.", requestId }, 415, requestId);
    }
    if (contentType === "application/json") {
      if (rawBody) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          return jsonResponse(
            {
              success: false,
              message: "Invalid JSON request body.",
              code: "INVALID_JSON",
              requestId,
            },
            400,
            requestId,
          );
        }
        if (
          !parsed ||
          typeof parsed !== "object" ||
          Array.isArray(parsed)
        ) {
          return jsonResponse(
            {
              success: false,
              message: "Invalid logout request.",
              code: "INVALID_REQUEST",
              requestId,
            },
            400,
            requestId,
          );
        }
        const data = parsed as Record<string, unknown>;
        const unknownKeys = Object.keys(data).filter((key) => key !== "scope");
        if (unknownKeys.length > 0) {
          return jsonResponse(
            {
              success: false,
              message: "Logout request contains unsupported fields.",
              code: "INVALID_REQUEST_FIELDS",
              requestId,
            },
            400,
            requestId,
          );
        }
        const normalizedScope = normalizeScope(data.scope);
        if (!normalizedScope && Object.prototype.hasOwnProperty.call(data, "scope")) {
          return jsonResponse(
            {
              success: false,
              message: "Invalid logout scope.",
              code: "INVALID_LOGOUT_SCOPE",
              requestId,
            },
            400,
            requestId,
          );
        }
        scope = normalizedScope;
      }
    }
    scope = scope ?? inferScope(request);
    if (!scope) {
      return jsonResponse({ success: false, code: "LOGOUT_SCOPE_REQUIRED", message: "Specify the portal logout scope explicitly.", requestId }, 400, requestId);
    }
    const response = jsonResponse(
      {
        success: true,
        message: "You have been logged out successfully.",
        code: "LOGOUT_SUCCESS",
        scope,
        redirectTo: "/login",
        requestId,
      },
      200,
      requestId,
    );
    applyLogoutScope(request, response, scope);
    return response;
  } catch (error) {
    const code = error instanceof Error ? error.message : "LOGOUT_ERROR";
    if (code === "REQUEST_TOO_LARGE") {
      return jsonResponse(
        {
          success: false,
          message: "Logout request body is too large.",
          code,
          requestId,
        },
        413,
        requestId,
      );
    }
    if (code === "INVALID_ENCODING" || code === "INVALID_LENGTH") {
      return jsonResponse(
        {
          success: false,
          message: "Invalid request encoding or length.",
          code,
          requestId,
        },
        400,
        requestId,
      );
    }
    console.error("[CyberNet Careers] Logout API failed.", {
      requestId,
      errorName:
        error instanceof Error ? error.name.slice(0, 80) : "UnknownError",
    });
    return jsonResponse(
      {
        success: false,
        message: "Unable to complete logout. Please try again.",
        code: "LOGOUT_ERROR",
        requestId,
      },
      500,
      requestId,
    );
  }
}
export async function GET(request: NextRequest): Promise<NextResponse> {
  return methodNotAllowed(request);
}
export async function HEAD(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const response = emptyResponse(405, requestId);
  response.headers.set("Allow", ALLOWED_METHODS);
  return response;
}
export async function PUT(request: NextRequest): Promise<NextResponse> {
  return methodNotAllowed(request);
}
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  return methodNotAllowed(request);
}
export async function DELETE(request: NextRequest): Promise<NextResponse> {
  return methodNotAllowed(request);
}
export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  const requestId = getRequestId(request);
  const response = emptyResponse(204, requestId);
  response.headers.set("Allow", ALLOWED_METHODS);
  return response;
}
