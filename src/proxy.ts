import { canAccessStudentDashboard } from "@/services/auth.service";
import { getStudentAdminModel, isStudentAdminSessionValid } from "@/models/StudentAdmin";
import { getStudentOperationsModel, isStudentOperationsSessionValid } from "@/models/StudentOperations";
import connectDB from "@/lib/db";
import StudentModel, { canStudentAccessInitialPortal, hasStudentVerifiedPayment, hasStudentPassedAssessment } from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_AUTH_COOKIE_NAME,
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
  STUDENT_AUTH_COOKIE_NAME,
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  verifyAccessToken,
  getVerifiedAdminFromToken,
  getVerifiedApplicantFromToken,
  getVerifiedStudentCertificateFromToken,
  getVerifiedStudentOperationsAdminFromToken,
  type AuthPayload,
} from "@/lib/auth";
type Portal =
  | "admin"
  | "student-admin"
  | "student"
  | "student-dashboard";
type Policy = readonly Portal[];
type SessionResult =
  | {
      status: "authenticated";
      portal: Portal;
      payload: AuthPayload;
    }
  | {
      status: "unauthenticated";
    };
const COOKIE_NAMES: Readonly<Record<Portal, string>> =
  Object.freeze({
    admin: ADMIN_AUTH_COOKIE_NAME,
    "student-admin": STUDENT_ADMIN_AUTH_COOKIE_NAME,
    student: STUDENT_AUTH_COOKIE_NAME,
    "student-dashboard": STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  });
const RECOVERY_API_PATHS = new Set([
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
]);
const PUBLIC_PAGE_PATHS = new Set([
  "/reset-password",
  "/admin/login",
  "/login",
]);
const PUBLIC_REGISTRATION_API_PATHS = new Set([
  "/api/student-admin/register",
  "/api/student-admin/verify-otp",
  "/api/student-admin/resend-otp",
]);
const PUBLIC_AUTH_API_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/logout",
]);
const SESSION_API_PATH = "/api/auth/me";
const INVITATION_API_PATH =
  "/api/student-admin/invitations";
const LEARNING_PATHS = [
  "/student/dashboard",
  "/student/tasks",
  "/student/progress",
  "/student/assessment/result",
  "/api/student/dashboard",
  "/api/student/tasks",
  "/api/student/progress",
] as const;
const SHARED_STUDENT_PATHS = [
  "/student/profile",
  "/api/student/profile",
] as const;
const PAYMENT_PATHS = new Set([
  "/api/payment/create-order",
  "/api/payment/verify",
  "/api/payment/cancel",
]);
const MAX_TOKEN_LENGTH = 8192;
const MAX_REDIRECT_LENGTH = 2048;
const MAX_UNSUBSCRIBE_TOKEN_LENGTH = 129;
const UNSUBSCRIBE_TOKEN_PATTERN = /^[a-f0-9]{64}\.[a-f0-9]{64}$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const SECURITY_HEADERS = Object.freeze({
  "Cache-Control":
    "private, no-store, no-cache, max-age=0, must-revalidate",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  "Surrogate-Control": "no-store",
  Pragma: "no-cache",
  Expires: "0",
  "Permissions-Policy": "camera=(), microphone=(), display-capture=()",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
});
const UNTRUSTED_IDENTITY_HEADERS = [
  "x-user-id",
  "x-user-role",
  "x-admin-id",
  "x-admin-role",
  "x-student-id",
  "x-intern-id",
  "x-session-id",
  "x-session-type",
  "x-session-version",
  "x-permissions-version",
  "x-user-permissions",
  "x-authenticated-user",
  "x-authenticated-role",
  "x-authenticated",
  "x-main-admin-approved",
  "x-student-admin-id",
  "x-payment-verified",
  "x-internship-approved",
] as const;
function within(
  pathname: string,
  root: string,
): boolean {
  return (
    pathname === root ||
    pathname.startsWith(`${root}/`)
  );
}
function normalizePathname(
  pathname: string,
): string {
  return pathname.replace(/\/+$/, "") || "/";
}
function isApiPath(
  pathname: string,
): boolean {
  return within(pathname, "/api");
}
function isReadMethod(
  method: string,
): boolean {
  return (
    method === "GET" ||
    method === "HEAD"
  );
}
function isValidVersion(
  value: unknown,
  minimum = 0,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum
  );
}
function isValidPathname(
  pathname: string,
): boolean {
  if (
    !pathname.startsWith("/") ||
    pathname.startsWith("//") ||
    /[\\\u0000-\u001f\u007f]/.test(pathname) ||
    /%(?:2f|5c|00|0a|0d|25)/i.test(pathname)
  ) {
    return false;
  }
  try {
    const decoded = decodeURIComponent(pathname);
    if (
      decoded.startsWith("//") ||
      /[\\\u0000-\u001f\u007f]/.test(decoded)
    ) {
      return false;
    }
    return !decoded
      .split("/")
      .some(
        (segment) =>
          segment === "." ||
          segment === "..",
      );
  } catch {
    return false;
  }
}
function isPublicPage(
  pathname: string,
  method: string,
): boolean {
  return (
    isReadMethod(method) &&
    PUBLIC_PAGE_PATHS.has(pathname)
  );
}
function isPublicRegistrationApi(
  pathname: string,
  method: string,
): boolean {
  return (
    method === "POST" &&
    PUBLIC_REGISTRATION_API_PATHS.has(pathname)
  );
}
function isPublicAuthApi(
  pathname: string,
  method: string,
): boolean {
  return (
    method === "POST" &&
    PUBLIC_AUTH_API_PATHS.has(pathname)
  );
}
function isSessionApi(
  pathname: string,
): boolean {
  return pathname === SESSION_API_PATH;
}
function isUnsubscribeAction(
  request: NextRequest,
  pathname: string,
): boolean {
  if (
    pathname !== INVITATION_API_PATH ||
    (
      request.method !== "GET" &&
      request.method !== "POST"
    )
  ) {
    return false;
  }
  const actions =
    request.nextUrl.searchParams.getAll("action");
  return (
    actions.length === 1 &&
    actions[0] === "unsubscribe"
  );
}
function hasValidUnsubscribeTokenFormat(
  request: NextRequest,
): boolean {
  const tokens =
    request.nextUrl.searchParams.getAll("token");
  if (tokens.length !== 1) {
    return false;
  }
  const token = tokens[0];
  return (
    token.length === MAX_UNSUBSCRIBE_TOKEN_LENGTH &&
    UNSUBSCRIBE_TOKEN_PATTERN.test(token)
  );
}
function getPolicy(
  pathname: string,
  scope?: string | null,
): Policy | null {
  if (within(pathname, "/assessment") || within(pathname, "/api/assessment")) return ["student"];
  if (within(pathname, "/student/assessments") || within(pathname, "/api/student/assessments")) return ["student-dashboard"];
  if (within(pathname, "/student/certificates") || within(pathname, "/api/student/certificates")) return ["student-dashboard"];
  if (pathname === "/api/student/assessment/answer" || pathname === "/api/student/assessment/result") return ["student-dashboard"];
  if (pathname === "/api/student/assessment" || pathname === "/api/student/assessment/attempt" || pathname === "/student/assessment") {
    if (scope === "weekly") return ["student-dashboard"];
    if (scope === "selection" || scope === "entry") return ["student"];
    return ["student-dashboard"];
  }
  if (
    within(pathname, "/student-admin") ||
    within(pathname, "/api/student-admin")
  ) {
    return ["student-admin"];
  }
  if (
    within(pathname, "/admin") ||
    within(pathname, "/api/admin")
  ) {
    return ["admin"];
  }
  if (
    LEARNING_PATHS.some(
      (root) => within(pathname, root),
    )
  ) {
    return ["student-dashboard"];
  }
  if (
    SHARED_STUDENT_PATHS.some(
      (root) => within(pathname, root),
    )
  ) {
    return [
      "student-dashboard",
      "student",
    ];
  }
  if (
    within(pathname, "/student") ||
    within(pathname, "/api/student")
  ) {
    return ["student"];
  }
  if (
      within(pathname, "/api/assessment")) {
    return ["student"];
  }
  if (PAYMENT_PATHS.has(pathname)) {
    return ["student"];
  }
  return null;
}
function readToken(
  request: NextRequest,
  cookieName: string,
): AuthPayload | null {
  const cookies =
    request.cookies.getAll(cookieName);
  if (cookies.length !== 1) {
    return null;
  }
  const token = cookies[0].value;
  if (
    !token ||
    token.length > MAX_TOKEN_LENGTH ||
    !JWT_PATTERN.test(token)
  ) {
    return null;
  }
  try {
    const payload =
      verifyAccessToken(token);
    if (
      !payload ||
      typeof payload !== "object"
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
function matchesPortal(
  payload: AuthPayload,
  portal: Portal,
): boolean {
  switch (portal) {
    case "admin":
      return (
        payload.role === "admin" &&
        payload.adminRole !==
          "Student Operations Admin" &&
        (
          payload.sessionType === "admin"
        )
      );
    case "student-admin":
      return (
        payload.role === "admin" &&
        payload.adminRole ===
          "Student Operations Admin" &&
        payload.sessionType === "student-admin" &&
        isValidVersion(
          payload.sessionVersion,
        ) &&
        isValidVersion(
          payload.permissionsVersion,
          1,
        )
      );
    case "student":
      return (
        payload.role === "student" &&
        payload.sessionType === "student"
      );
    case "student-dashboard":
      return (
        payload.role === "student" &&
        payload.sessionType === "student-dashboard" &&
          isValidVersion(payload.sessionVersion)
      );
    default:
      return false;
  }
}
function getSession(
  request: NextRequest,
  policy: Policy,
): SessionResult {
  const tokenCache =
    new Map<string, AuthPayload | null>();
  const readCachedToken = (
    cookieName: string,
  ): AuthPayload | null => {
    if (tokenCache.has(cookieName)) {
      return tokenCache.get(cookieName) ?? null;
    }
    const payload = readToken(
      request,
      cookieName,
    );
    tokenCache.set(
      cookieName,
      payload,
    );
    return payload;
  };
  for (const portal of policy) {
    const cookieName =
      COOKIE_NAMES[portal];
    if (request.cookies.has(cookieName)) {
      const payload =
        readCachedToken(cookieName);
      if (
        payload &&
        matchesPortal(payload, portal)
      ) {
        return {
          status: "authenticated",
          portal,
          payload,
        };
      }
      continue;
    }
  }
  return {
    status: "unauthenticated",
  };
}
function appendVary(
  headers: Headers,
  values: readonly string[],
): void {
  const existing =
    headers.get("Vary") ?? "";
  if (existing.trim() === "*") {
    return;
  }
  const entries =
    new Map<string, string>();
  for (const value of existing.split(",")) {
    const normalized = value.trim();
    if (normalized) {
      entries.set(
        normalized.toLowerCase(),
        normalized,
      );
    }
  }
  for (const value of values) {
    entries.set(
      value.toLowerCase(),
      value,
    );
  }
  headers.set(
    "Vary",
    Array.from(entries.values()).join(", "),
  );
}
function secureResponse(
  response: NextResponse,
  requestId: string,
  unsubscribe = false,
): NextResponse {
  for (
    const [name, value] of
    Object.entries(SECURITY_HEADERS)
  ) {
    response.headers.set(
      name,
      value,
    );
  }
  appendVary(
    response.headers,
    [
      "Cookie",
      "Origin",
      "Sec-Fetch-Site",
    ],
  );
  response.headers.set(
    "X-Request-ID",
    requestId,
  );
  if (unsubscribe) {
    response.headers.set(
      "Referrer-Policy",
      "no-referrer",
    );
  }
  return response;
}
function getForwardHeaders(
  request: NextRequest,
  requestId: string,
): Headers {
  const headers =
    new Headers(request.headers);
  for (
    const header of
    UNTRUSTED_IDENTITY_HEADERS
  ) {
    headers.delete(header);
  }
  headers.set(
    "x-request-id",
    requestId,
  );
  return headers;
}
function forward(
  request: NextRequest,
  requestId: string,
  secure = true,
  unsubscribe = false,
): NextResponse {
  const response = NextResponse.next({
    request: {
      headers: getForwardHeaders(
        request,
        requestId,
      ),
    },
  });
  if (!secure) {
    response.headers.set(
      "X-Request-ID",
      requestId,
    );
    return response;
  }
  return secureResponse(
    response,
    requestId,
    unsubscribe,
  );
}
function createErrorResponse(
  request: NextRequest,
  requestId: string,
  status: number,
  code: string,
  message: string,
  additionalData: Record<string, unknown> = {},
  unsubscribe = false,
): NextResponse {
  const body = {
    success: false,
    code,
    message,
    ...additionalData,
    requestId,
  };
  const response =
    request.method === "HEAD"
      ? new NextResponse(null, {
          status,
        })
      : NextResponse.json(body, {
          status,
        });
  return secureResponse(
    response,
    requestId,
    unsubscribe,
  );
}
function invalidUnsubscribeResponse(
  request: NextRequest,
  requestId: string,
): NextResponse {
  return createErrorResponse(
    request,
    requestId,
    400,
    "INVALID_UNSUBSCRIBE_TOKEN",
    "The internship invitation unsubscribe link is invalid.",
    {
      requiresLogin: false,
      retryable: false,
    },
    true,
  );
}
function invalidPathResponse(
  request: NextRequest,
  requestId: string,
): NextResponse {
  return createErrorResponse(
    request,
    requestId,
    400,
    "INVALID_REQUEST_PATH",
    "The requested path is invalid.",
    {
      requiresLogin: false,
      retryable: false,
    },
  );
}
function isTrustedOrigin(request: NextRequest, origin: string): boolean {
  const development = process.env.NODE_ENV !== "production";
  const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const allowed = new Set(["https://cncareers.me", "https://www.cncareers.me"]);
  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value?.trim()) continue;
    try {
      const url = new URL(value.trim());
      if (url.username || url.password) continue;
      if (url.protocol === "https:" || (development && url.protocol === "http:" && localHosts.has(url.hostname))) allowed.add(url.origin);
    } catch {
      continue;
    }
  }
  if (development && localHosts.has(request.nextUrl.hostname)) allowed.add(request.nextUrl.origin);
  if (!allowed.has(origin)) return false;
  const site = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  return origin === request.nextUrl.origin || site === "same-origin";
}
function isCrossOriginMutation(request: NextRequest): boolean {
  const method = request.method.toUpperCase();
  if (isReadMethod(method) || method === "OPTIONS") return false;
  const site = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (site === "cross-site" || site === "same-site") return true;
  const origin = request.headers.get("origin");
  if (origin !== null) return !isTrustedOrigin(request, origin);
  const referer = request.headers.get("referer");
  if (referer) {
    try { return !isTrustedOrigin(request, new URL(referer).origin); } catch { return true; }
  }
  return false;
}
function invalidOriginResponse(
  request: NextRequest,
  requestId: string,
): NextResponse {
  return createErrorResponse(
    request,
    requestId,
    403,
    "INVALID_REQUEST_ORIGIN",
    "Cross-origin requests are not permitted for this operation.",
    {
      requiresLogin: false,
      retryable: false,
    },
  );
}
function isSafeRedirectPath(
  value: string,
  portal: Portal,
): boolean {
  if (
    !value ||
    value.length > MAX_REDIRECT_LENGTH ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u001f\u007f]/.test(value)
  ) {
    return false;
  }
  try {
    const base =
      "https://internal.invalid";
    const parsed = new URL(
      value,
      base,
    );
    if (
      parsed.origin !== base ||
      parsed.username ||
      parsed.password ||
      parsed.hash
    ) {
      return false;
    }
    if (
      !isValidPathname(
        parsed.pathname,
      )
    ) {
      return false;
    }
    const decodedPath =
      decodeURIComponent(
        parsed.pathname,
      );
    if (
      within(decodedPath, "/api") ||
      within(decodedPath, "/login") ||
      PUBLIC_PAGE_PATHS.has(decodedPath)
    ) {
      return false;
    }
    const policy = getPolicy(
      normalizePathname(decodedPath),
    );
    return Boolean(
      policy?.includes(portal),
    );
  } catch {
    return false;
  }
}
function authenticationRequired(
  request: NextRequest,
  requestId: string,
  portal: Portal,
): NextResponse {
  if (
    isApiPath(request.nextUrl.pathname) ||
    !isReadMethod(
      request.method.toUpperCase(),
    )
  ) {
    return createErrorResponse(
      request,
      requestId,
      401,
      "AUTHENTICATION_REQUIRED",
      "A valid session for this portal is required. Please sign in again.",
      {
        authenticated: false,
        requiresLogin: true,
        retryable: false,
        sessionType: portal,
      },
    );
  }
  const loginUrl =
    request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  loginUrl.hash = "";
  loginUrl.searchParams.set(
    "mode",
    portal,
  );
  const nextPath =
    `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (
    isSafeRedirectPath(
      nextPath,
      portal,
    )
  ) {
    loginUrl.searchParams.set(
      "next",
      nextPath,
    );
  }
  return secureResponse(
    NextResponse.redirect(
      loginUrl,
      303,
    ),
    requestId,
  );
}
function isValidSessionSelection(request: NextRequest): boolean {
  const params = request.nextUrl.searchParams;
  const modes = params.getAll("mode");
  const types = params.getAll("sessionType");
  const allowed = ["auto", "admin", "student-admin", "student", "student-dashboard"];
  return modes.length <= 1 && types.length <= 1 &&
    [...modes, ...types].every(value => allowed.includes(value.trim().toLowerCase())) &&
    (!modes.length || !types.length || modes[0].trim().toLowerCase() === types[0].trim().toLowerCase());
}
function handleSessionApi(
  request: NextRequest,
  requestId: string,
): NextResponse {
  const method =
    request.method.toUpperCase();
  if (
    isReadMethod(method) &&
    !isValidSessionSelection(request)
  ) {
    return createErrorResponse(
      request,
      requestId,
      400,
      "INVALID_SESSION",
      "Invalid portal session selection.",
      {
        requiresLogin: false,
        retryable: false,
      },
    );
  }
  return forward(
    request,
    requestId,
    true,
  );
}
export async function proxy(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId =
    crypto.randomUUID();
  const rawPathname =
    request.nextUrl.pathname;
  if (
    !isValidPathname(rawPathname)
  ) {
    return invalidPathResponse(
      request,
      requestId,
    );
  }
  const pathname =
    normalizePathname(decodeURIComponent(rawPathname));
  const method =
    request.method.toUpperCase();
  if (pathname === "/reset-password" || RECOVERY_API_PATHS.has(pathname)) {
    const page = pathname === "/reset-password";
    const deny = (status: number, code: string, message: string) => createErrorResponse(request, requestId, status, code, message, {}, true);
    if (page ? !isReadMethod(method) : method !== "POST") {
      const response = deny(405, "METHOD_NOT_ALLOWED", "Request method not allowed.");
      response.headers.set("Allow", page ? "GET, HEAD" : "POST");
      return response;
    }
    if (!page) {
      const origin = request.headers.get("origin");
      if (!origin || !isTrustedOrigin(request, origin) || isCrossOriginMutation(request)) return deny(403, "INVALID_REQUEST_ORIGIN", "Request denied.");
      if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return deny(415, "INVALID_CONTENT_TYPE", "JSON is required.");
      if (process.env.PASSWORD_RECOVERY_ENABLED !== "true") return deny(503, "RECOVERY_UNAVAILABLE", "Password recovery is temporarily unavailable.");
    }
    return forward(request, requestId, true, true);
  }
  if (within(pathname, "/api/proctoring") || within(pathname, "/api/admin/proctoring") || within(pathname, "/admin/proctoring")) {
    return createErrorResponse(request, requestId, 410, "FEATURE_REMOVED", "This feature is no longer available.");
  }
  if (
    isUnsubscribeAction(
      request,
      pathname,
    )
  ) {
    if (
      !hasValidUnsubscribeTokenFormat(
        request,
      )
    ) {
      return invalidUnsubscribeResponse(
        request,
        requestId,
      );
    }
    return forward(
      request,
      requestId,
      true,
      true,
    );
  }
  if (
    isSessionApi(pathname)
  ) {
    if (isCrossOriginMutation(request)) return invalidOriginResponse(request, requestId);
    return handleSessionApi(
      request,
      requestId,
    );
  }
  if (
    isPublicPage(
      pathname,
      method,
    )
  ) {
    return forward(
      request,
      requestId,
      true,
    );
  }
  if (
    isCrossOriginMutation(request)
  ) {
    return invalidOriginResponse(
      request,
      requestId,
    );
  }
  if (
    isPublicRegistrationApi(
      pathname,
      method,
    ) ||
    isPublicAuthApi(
      pathname,
      method,
    )
  ) {
    return forward(
      request,
      requestId,
      true,
    );
  }
  const scopes = request.nextUrl.searchParams.getAll("scope");
  let scope: string | null = scopes[0] ?? null;
  if (pathname === "/api/student/assessment") {
    if (scopes.length > 1 || (scope !== null && scope !== "selection" && scope !== "weekly") || (scope === "selection" && method !== "POST")) {
      return createErrorResponse(request, requestId, 400, "INVALID_ASSESSMENT_SCOPE", "Invalid assessment scope for this operation.");
    }
    if (scope === null && method === "POST" && request.cookies.has(STUDENT_AUTH_COOKIE_NAME) && !request.cookies.has(STUDENT_DASHBOARD_AUTH_COOKIE_NAME)) {
      scope = "selection";
    }
  }
  const policy = getPolicy(pathname, scope);
  if (!policy) {
    return forward(
      request,
      requestId,
      false,
    );
  }
  const session =
    getSession(
      request,
      policy,
    );
  if (
    session.status !== "authenticated"
  ) {
    return authenticationRequired(
      request,
      requestId,
      policy[0],
    );
  }
  const certificatePath = within(pathname, "/student/certificates") || within(pathname, "/api/student/certificates");
  if (certificatePath) {
    const token = request.cookies.get(STUDENT_DASHBOARD_AUTH_COOKIE_NAME)?.value;
    if (session.portal !== "student-dashboard" || !token || !isValidVersion(session.payload.iat) || session.payload.iat > Math.floor(Date.now() / 1000) || session.payload.exp - session.payload.iat > 900 || !await getVerifiedStudentCertificateFromToken(token)) {
      return authenticationRequired(request, requestId, "student-dashboard");
    }
    if (session.payload.exp <= Math.floor(Date.now() / 1000)) return authenticationRequired(request, requestId, "student-dashboard");
    return forward(request, requestId, true);
  }
  if (session.portal === "admin") {
    const token = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value;
    if (!token || !await getVerifiedAdminFromToken(token)) return authenticationRequired(request, requestId, "admin");
  }
  if (session.portal === "student-admin" || session.portal === "student-dashboard") {
    try {
      const { payload, portal } = session;
      if (!/^[a-f0-9]{24}$/i.test(payload.sub) || !isValidVersion(payload.sessionVersion) ||
          !isValidVersion(payload.iat) || payload.iat > Math.floor(Date.now() / 1000)) {
        return authenticationRequired(request, requestId, portal);
      }
      const issuedAt = new Date(payload.iat * 1000);
      await connectDB();
      if (portal === "student-admin") {
        const token = request.cookies.get(STUDENT_ADMIN_AUTH_COOKIE_NAME)?.value;
        if (!token || !await getVerifiedStudentOperationsAdminFromToken(token)) return authenticationRequired(request, requestId, portal);
        const model = await getStudentAdminModel();
        const admin = await model.findById(payload.sub).maxTimeMS(8000).lean().exec();
        if (!admin || admin.permissionsVersion !== payload.permissionsVersion ||
            !isStudentAdminSessionValid(admin, payload.sessionVersion, issuedAt)) {
          return authenticationRequired(request, requestId, portal);
        }
      } else {
        const student = await StudentModel.findById(payload.sub).maxTimeMS(8000).lean().exec();
        if (!student || !student.studentId || student.isActive === false ||
            (student.dashboardStudentId || student.email || "").trim().toLowerCase() !== payload.identifier.trim().toLowerCase() ||
            student.dashboardSessionVersion !== payload.sessionVersion) {
          return authenticationRequired(request, requestId, portal);
        }
        const access = await canAccessStudentDashboard(student.studentId);
        if (!access.allowed) {
          if (["DATABASE_UNAVAILABLE", "INTERNAL_SERVER_ERROR"].includes(access.code)) {
            return createErrorResponse(request, requestId, 503, "AUTHORIZATION_UNAVAILABLE", "Unable to verify dashboard access.", { retryable: true });
          }
          const token = request.cookies.get(STUDENT_DASHBOARD_AUTH_COOKIE_NAME)?.value;
          if (token && payload.exp - payload.iat <= 900 && await getVerifiedStudentCertificateFromToken(token)) {
            if (isApiPath(pathname) || !isReadMethod(method)) return createErrorResponse(request, requestId, 403, "CERTIFICATE_ONLY_ACCESS", "This session permits certificate access only.");
            const target = request.nextUrl.clone();
            target.pathname = "/student/certificates";
            target.search = "";
            return secureResponse(NextResponse.redirect(target, 303), requestId);
          }
          return authenticationRequired(request, requestId, portal);
        }
        const model = await getStudentOperationsModel();
        const records = await model.find({ mainStudentId: payload.sub }).limit(2).maxTimeMS(8000).lean().exec();
        if (records.length !== 1 || !isStudentOperationsSessionValid(records[0], payload.sessionVersion, issuedAt)) {
          return authenticationRequired(request, requestId, portal);
        }
      }
    } catch {
      return createErrorResponse(request, requestId, 503, "AUTHORIZATION_UNAVAILABLE", "Unable to verify portal access. Please try again shortly.", { retryable: true });
    }
  }
  if (session.portal === "student") {
    try {
      const payload = session.payload;
      if (!/^[a-f0-9]{24}$/i.test(payload.sub)) {
        return authenticationRequired(request, requestId, "student");
      }
      await connectDB();
      const student = await StudentModel.findById(payload.sub).maxTimeMS(8000).lean().exec();
      if (!student || student.isActive !== true || student.emailVerified !== true ||
          !canStudentAccessInitialPortal(student) ||
          !([student.studentId, student.applicantId, student.email].some(value => typeof value === "string" && value.trim().toLowerCase() === payload.identifier.trim().toLowerCase()))) {
        return authenticationRequired(request, requestId, "student");
      }
      if (!isValidVersion(session.payload.sessionVersion ?? 0) || (session.payload.sessionVersion ?? 0) !== (student.applicantSessionVersion ?? 0)) return authenticationRequired(request, requestId, "student");
      {
        const token = request.cookies.get(STUDENT_AUTH_COOKIE_NAME)?.value;
        if (!token || !await getVerifiedApplicantFromToken(token)) return authenticationRequired(request, requestId, "student");
        const enrollmentPath = within(pathname, "/student/internships") || within(pathname, "/student/payment") || within(pathname, "/api/student/internships") || within(pathname, "/api/student/payment") || PAYMENT_PATHS.has(pathname);
        if (enrollmentPath && !hasStudentPassedAssessment(student)) {
          if (isApiPath(pathname) || !isReadMethod(method)) return createErrorResponse(request, requestId, 403, "ASSESSMENT_REQUIRED", "Pass your domain selection assessment first.");
          const target = request.nextUrl.clone();
          target.pathname = "/assessment";
          target.search = "";
          return secureResponse(NextResponse.redirect(target, 303), requestId);
        }
      }
      if (student.paymentStatus === "paid") {
        const payments = await Payment.find({ orderId: student.razorpayOrderId, paymentId: student.razorpayPaymentId }).limit(2).maxTimeMS(8000).exec();
        const payment = payments[0];
        if (!hasStudentVerifiedPayment(student) || payments.length !== 1 || !payment ||
            ![String(student._id), student.studentId].includes(String(payment.studentId)) ||
            !student.applicationId || payment.applicationId !== student.applicationId ||
            !student.internshipId || String(payment.internshipId) !== String(student.internshipId) ||
            student.paymentReconciliationRequired || !hasVerifiedPaymentEvidence(payment)) {
          return createErrorResponse(request, requestId, 403, "PAYMENT_RECONCILIATION_REQUIRED", "Payment verification requires review.");
        }
      }
    } catch {
      return createErrorResponse(request, requestId, 503, "AUTHORIZATION_UNAVAILABLE", "Unable to verify student access. Please try again shortly.", { retryable: true });
    }
  }
  if (session.payload.exp <= Math.floor(Date.now() / 1000)) return authenticationRequired(request, requestId, session.portal);
  return forward(request, requestId, true);
}
export const config = {
  matcher: [
    "/login",
    "/assessment/:path*",
    "/admin/:path*",
    "/student-admin/:path*",
    "/student/:path*",
    "/api/admin/:path*",
    "/api/student-admin/:path*",
    "/api/student/:path*",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/me",
    "/reset-password",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/payment/create-order",
    "/api/payment/verify",
    "/api/payment/cancel",
    "/api/proctoring/:path*",
    "/api/assessment/:path*",
  ],
};
