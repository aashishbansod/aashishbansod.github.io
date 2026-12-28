import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  login,
  loginStudentDashboard,
  type AuthUser,
  type LoginInput,
  type LoginResult,
} from "@/services/auth.service";
import {
  ADMIN_AUTH_COOKIE_NAME,
  ADMIN_AUTH_COOKIE_OPTIONS,
  AUTH_COOKIE_NAME,
  AUTH_COOKIE_OPTIONS,
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
  STUDENT_ADMIN_AUTH_COOKIE_OPTIONS,
  STUDENT_AUTH_COOKIE_NAME,
  STUDENT_AUTH_COOKIE_OPTIONS,
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  STUDENT_DASHBOARD_AUTH_COOKIE_OPTIONS,
  verifyAccessToken,
  getVerifiedStudentCertificateFromToken,
  getVerifiedApplicantFromToken,
  getVerifiedApplicantStatusFromToken,
  getVerifiedStudentDashboardFromToken,
  getVerifiedStudentOperationsAdminFromToken,
  getVerifiedAdminFromToken,
  type AuthSessionType,
} from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const MAX_BODY_BYTES = 10_000;
const MAX_IDENTIFIER_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const APPLICANT_ID = /^CN-APP-[A-F0-9]{24}$/i;
const INTERN_ID = /^CNT-(?!APP-|APPLICANT-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/i;

const SECURITY_HEADERS = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
} as const;

const LOGIN_MODES = [
  "auto",
  "admin",
  "student",
  "student-admin",
  "student-dashboard",
] as const;

type LoginMode = (typeof LOGIN_MODES)[number];
type Portal = Exclude<LoginMode, "auto">;
type JsonRecord = Record<string, unknown>;
type CookieOptions =
  | typeof AUTH_COOKIE_OPTIONS
  | typeof ADMIN_AUTH_COOKIE_OPTIONS
  | typeof STUDENT_ADMIN_AUTH_COOKIE_OPTIONS
  | typeof STUDENT_AUTH_COOKIE_OPTIONS
  | typeof STUDENT_DASHBOARD_AUTH_COOKIE_OPTIONS;

function createRequestId(_request: NextRequest): string {
  void _request;
  return randomUUID();
}

function jsonResponse(
  body: JsonRecord,
  status: number,
  requestId: string,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "X-Request-ID": requestId,
      Vary: "Cookie, Origin, Sec-Fetch-Site",
    },
  });
}

function getErrorDetails(error: unknown): {
  name: string;
  code?: string;
  message: string;
} {
  const details =
    error !== null && typeof error === "object"
      ? (error as { name?: unknown; code?: unknown; message?: unknown })
      : {};

  return {
    name: typeof details.name === "string" ? details.name.slice(0, 80) : "UnknownError",
    ...(typeof details.code === "string" || typeof details.code === "number"
      ? { code: String(details.code).slice(0, 40) }
      : {}),
    message: typeof details.message === "string" ? details.message.slice(0, 500) : "",
  };
}

function isDatabaseConnectionError(error: unknown): boolean {
  const details = getErrorDetails(error);
  const text = `${details.name} ${details.code ?? ""} ${details.message}`.toLowerCase();

  return (
    details.name === "MongooseServerSelectionError" ||
    details.name === "MongoServerSelectionError" ||
    details.name === "MongoNetworkError" ||
    details.name === "MongoNetworkTimeoutError" ||
    details.name === "MongoWaitQueueTimeoutError" ||
    details.name === "MongoPoolClearedError" ||
    text.includes("server selection") ||
    text.includes("connection timed out") ||
    text.includes("failed to connect to")
  );
}

function logLoginApiFailure(requestId: string, error: unknown): void {
  const details = getErrorDetails(error);

  console.error("[CyberNet Careers] Login API failed.", {
    requestId,
    errorName: details.name,
    ...(details.code ? { errorCode: details.code } : {}),
  });
}

function getLoginMode(value: unknown): LoginMode | null {
  if (value === undefined || value === null || value === "") return "auto";
  if (typeof value !== "string") return null;

  const normalized = value.trim().toLowerCase();

  return (LOGIN_MODES as readonly string[]).includes(normalized)
    ? (normalized as LoginMode)
    : null;
}

function normalize(value: unknown): string {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/[\s_]+/g, "-")
    : "";
}

function getPortalFromSessionType(
  sessionType: AuthSessionType,
): Portal | null {
  switch (sessionType) {
    case "admin":
      return "admin";
    case "student-admin":
      return "student-admin";
    case "student":
      return "student";
    case "student-dashboard":
      return "student-dashboard";
    case "legacy":
    default:
      return null;
  }
}

function detectPortal(user: AuthUser, payload: ReturnType<typeof verifyAccessToken>): Portal | null {

  if (
    !payload ||
    payload.sub !== user.id ||
    payload.identifier !== user.identifier
  ) {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(payload.iat) || payload.iat > now ||
      !Number.isSafeInteger(payload.exp) || payload.exp <= now || payload.exp <= payload.iat ||
      !/^[a-f0-9]{24}$/i.test(user.id)) return null;

  const portal = getPortalFromSessionType(payload.sessionType);
  if (!portal) return null;

  const record = user as unknown as JsonRecord;
  const userType = normalize(record.userType ?? record.type);
  const authenticationMode = normalize(record.authenticationMode);
  const userRole = normalize(record.role);

  if (portal === "admin") {
    if (
      record.isEmailVerified !== true ||
      payload.role !== "admin" ||
      payload.adminRole === "Student Operations Admin" ||
      userType !== "admin" ||
      !payload.adminRole ||
      userRole !== normalize(payload.adminRole)
    ) {
      return null;
    }
  } else if (portal === "student-admin") {
    if (
      payload.role !== "admin" ||
      payload.adminRole !== "Student Operations Admin" ||
      userType !== "admin" ||
      userRole !== "student-operations-admin"
    ) {
      return null;
    }
  } else if (payload.role !== "student" || userType !== "student") {
    return null;
  }

  if (authenticationMode !== portal) return null;

  if (portal === "student-admin") {
    if (normalize(record.mainAdminApprovalStatus) !== "approved" || normalize(record.registrationStatus) !== "active" || record.isEmailVerified !== true) return null;
    if (
      typeof payload.sessionVersion !== "number" ||
      !Number.isSafeInteger(payload.sessionVersion) ||
      payload.sessionVersion < 0 ||
      typeof payload.permissionsVersion !== "number" ||
      !Number.isSafeInteger(payload.permissionsVersion) ||
      payload.permissionsVersion < 1 ||
      payload.sessionVersion !== record.sessionVersion ||
      payload.permissionsVersion !== record.permissionsVersion
    ) return null;
  }

  if (portal === "student-dashboard" && (
    typeof payload.sessionVersion !== "number" ||
    !Number.isSafeInteger(payload.sessionVersion) ||
    payload.sessionVersion < 0 ||
    payload.sessionVersion !== record.sessionVersion
  )) return null;

  if (portal === "student" && (normalize(record.applicationStatus) !== "approved" || normalize(record.adminApprovalStatus) !== "approved" || record.loginEnabled !== true || record.credentialsGenerated !== true)) return null;

  if (record.certificateOnly === true && portal !== "student-dashboard") return null;
  if (portal === "student-dashboard") {
    const certificateOnly = record.certificateOnly === true;
    const plans: Record<string, { months: number; days: number; amount: number }> = {
      "one-month": { months: 1, days: 30, amount: 499 },
      "three-months": { months: 3, days: 90, amount: 999 },
      "six-months": { months: 6, days: 180, amount: 1699 },
    };
    const planKey = normalize(record.internshipPlanCode);
    const plan = Object.prototype.hasOwnProperty.call(plans, planKey) ? plans[planKey] : undefined;
    if (!plan || !/^[a-f0-9]{24}$/.test(String(record.internshipId ?? "")) ||
        record.internshipDurationMonths !== plan.months || record.internshipDurationDays !== plan.days ||
        record.paymentAmount !== plan.amount || record.paymentCurrency !== "INR" ||
        normalize(record.applicationStatus) !== "approved" || normalize(record.adminApprovalStatus) !== "approved" ||
        !["passed", "evaluated"].includes(normalize(record.assessmentStatus)) ||
        record.isEmailVerified !== true || !(certificateOnly ? ["completed"] : ["approved", "active"]).includes(normalize(record.internshipStatus)) ||
        normalize(record.resultStatus) !== "passed" || normalize(record.paymentStatus) !== "paid" ||
        record.paymentReconciliationRequired !== false || normalize(record.studentOpsApprovalStatus) !== "approved" ||
        normalize(record.studentOpsStatus) !== (certificateOnly ? "completed" : "active") ||
        (certificateOnly ? record.requiresPasswordChange !== false : normalize(record.dashboardStatus) !== "active" || record.dashboardLoginEnabled !== true) ||
        record.dashboardCredentialsGenerated !== true ||
        typeof record.dashboardStudentId !== "string" || !INTERN_ID.test(record.dashboardStudentId) ||
        record.dashboardStudentId !== payload.identifier ||
        (typeof record.applicantId === "string" && record.dashboardStudentId.toLowerCase() === record.applicantId.toLowerCase()) ||
        typeof record.requiresPasswordChange !== "boolean") return null;
  }
  return portal;
}

function isModeAllowed(portal: Portal, mode: LoginMode): boolean {
  return mode === "auto" || portal === mode;
}

function getCookieConfig(portal: Portal): {
  name: string;
  options: CookieOptions;
} {
  switch (portal) {
    case "admin":
      return {
        name: ADMIN_AUTH_COOKIE_NAME,
        options: ADMIN_AUTH_COOKIE_OPTIONS,
      };
    case "student-admin":
      return {
        name: STUDENT_ADMIN_AUTH_COOKIE_NAME,
        options: STUDENT_ADMIN_AUTH_COOKIE_OPTIONS,
      };
    case "student-dashboard":
      return {
        name: STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
        options: STUDENT_DASHBOARD_AUTH_COOKIE_OPTIONS,
      };
    case "student":
    default:
      return {
        name: STUDENT_AUTH_COOKIE_NAME,
        options: STUDENT_AUTH_COOKIE_OPTIONS,
      };
  }
}

function serializePublicUser(user: AuthUser): JsonRecord {
  const source = user as unknown as JsonRecord;
  const allowedKeys = [
    "id",
    "userId",
    "identifier",
    "studentId",
    "dashboardStudentId",
    "adminId",
    "email",
    "phone",
    "fullName",
    "name",
    "role",
    "adminRole",
    "userType",
    "type",
    "sessionType",
    "authenticationMode",
    "emailVerified",
    "isEmailVerified",
    "isActive",
    "loginEnabled",
    "applicationId",
    "flowVersion",
    "applicantId",
    "applicationDomain",
    "selectionAssessmentDomain",
    "assessmentPassingScore",
    "enrollmentReviewStatus",
    "applicationStatus",
    "assessmentStatus",
    "assessmentScore",
    "resultStatus",
    "internshipStatus",
    "internshipPlan",
    "internshipPlanCode",
    "internshipPlanDurationDays",
    "internshipDurationDays",
    "internshipTrack",
    "paymentStatus",
    "paymentAmount",
    "paymentCurrency",
    "paymentCompletedAt",
    "adminApprovalStatus",
    "studentOpsApprovalStatus",
    "studentOpsStatus",
    "dashboardStatus",
    "dashboardLoginEnabled",
    "dashboardCredentialsGenerated",
    "credentialsGenerated",
    "credentialsExpiresAt",
    "credentialsGeneratedAt",
    "operationsSyncStatus",
    "registrationStatus",
    "permissions",
    "username",
    "mainAdminApprovalStatus",
    "sessionVersion",
    "permissionsVersion",
    "requiresPasswordChange",
    "certificateOnly",
    "internshipDurationMonths",
    "internshipId",
    "checkoutLifecycleStatus",
    "internshipSelectionDeadlineAt",
    "paymentReconciliationRequired",
    "applicantJourneyStage",
    "applicantNextPath",
  ] as const;

  const output: JsonRecord = {};

  for (const key of allowedKeys) {
    const value = source[key];

    if (
      value !== undefined &&
      value !== null &&
      typeof value !== "function"
    ) {
      output[key] = value;
    }
  }

  return output;
}

function getApplicantDomain(record: JsonRecord): string | null {
  const track = typeof record.internshipTrack === "string" ? record.internshipTrack.trim() : "";
  const domain = typeof record.applicationDomain === "string" ? record.applicationDomain.trim() : "";
  const assessmentDomain = typeof record.selectionAssessmentDomain === "string" ? record.selectionAssessmentDomain.trim() : "";
  const selected = domain || assessmentDomain || track;
  if (!selected || selected.length > 150 || /[\u0000-\u001f\u007f]/.test(selected)) return null;
  if ([domain, track, assessmentDomain].some(value => value && normalize(value) !== normalize(selected))) return null;
  if (record.flowVersion === 2 && (!(domain || assessmentDomain) || typeof record.applicantId !== "string" || !APPLICANT_ID.test(record.applicantId))) return null;
  return selected;
}

const APPLICANT_PLANS = {
  "one-month": { code: "ONE_MONTH", months: 1, days: 30, amount: 499 },
  "three-months": { code: "THREE_MONTHS", months: 3, days: 90, amount: 999 },
  "six-months": { code: "SIX_MONTHS", months: 6, days: 180, amount: 1699 },
} as const;

function getSavedSelection(record: JsonRecord) {
  const key = normalize(record.internshipPlanCode);
  if (!Object.prototype.hasOwnProperty.call(APPLICANT_PLANS, key)) return null;
  const plan = APPLICANT_PLANS[key as keyof typeof APPLICANT_PLANS];
  const internshipId = record.internshipId;
  if (typeof internshipId !== "string" || !/^[a-f0-9]{24}$/i.test(internshipId) ||
      !["selected", "payment-pending"].includes(normalize(record.internshipStatus)) ||
      !["unpaid", "pending", "failed"].includes(normalize(record.paymentStatus)) ||
      record.internshipDurationMonths !== plan.months || record.internshipDurationDays !== plan.days ||
      record.paymentAmount !== plan.amount || record.paymentCurrency !== "INR") return null;
  return { internshipId: internshipId.toLowerCase(), planCode: plan.code };
}

function getNextStep(user: AuthUser, portal: Portal): string {
  if (portal === "admin") return "admin-dashboard";
  if (portal === "student-admin") return "student-admin-dashboard";
  if (portal === "student-dashboard") return user.certificateOnly === true ? "certificate-only" : "student-dashboard";
  const journey = getApplicantJourney(user as unknown as JsonRecord);
  return journey?.nextStep ?? "assessment";
}

function getApplicantJourney(record: JsonRecord): { stage: string; path: string; nextStep: string } | null {
  const stage = record.applicantJourneyStage;
  const path = record.applicantNextPath;
  switch (stage) {
    case "assessment":
    case "assessment-result":
      return path === "/assessment" ? { stage, path, nextStep: "assessment" } : null;
    case "internship-selection":
      return path === "/student/internships"
        ? { stage, path, nextStep: "assessment" }
        : null;
    case "payment":
      return path === "/student/payment" ? { stage, path, nextStep: "payment" } : null;
    case "payment-review":
      return path === "/student/payment" ? { stage, path, nextStep: "payment" } : null;
    case "admission-review":
      return path === "/student/payment" ? { stage, path, nextStep: "student-admin-review" } : null;
    default:
      return null;
  }
}

function getRedirectPath(step: string, record: JsonRecord): string {
  switch (step) {
    case "admin-dashboard": return "/admin/dashboard";
    case "student-admin-dashboard": return "/student-admin/dashboard";
    case "student-dashboard": return "/student/dashboard";
    case "certificate-only": return "/student/certificates";
    default: {
      const journey = getApplicantJourney(record);
      if (!journey) return "/assessment";
      if (journey.stage === "payment") {
        const selection = getSavedSelection(record);
        if (selection) return `${journey.path}?${new URLSearchParams(selection).toString()}`;
      }
      return journey.path;
    }
  }
}

function clearAuthenticationCookies(response: NextResponse, portal: Portal): void {
  const activeName = getCookieConfig(portal).name;
  const names = [ADMIN_AUTH_COOKIE_NAME, STUDENT_ADMIN_AUTH_COOKIE_NAME, STUDENT_AUTH_COOKIE_NAME, STUDENT_DASHBOARD_AUTH_COOKIE_NAME, AUTH_COOKIE_NAME].filter(name => name !== activeName);

  for (const name of new Set(names)) {
    response.cookies.set(name, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      expires: new Date(0),
    });
  }
}

function setSessionCookie(
  response: NextResponse,
  name: string,
  options: CookieOptions,
  token: string,
  maxAge: number,
): void {
  response.cookies.set(name, token, {
    ...options,
    maxAge: Math.min(options.maxAge, maxAge),
    expires: new Date(Date.now() + Math.min(options.maxAge, maxAge) * 1000),
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}

function isSameOriginRequest(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return false;

  const allowed = new Set<string>([
    "https://cncareers.me",
    "https://www.cncareers.me",
  ]);

  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value?.trim()) continue;
    try {
      const url = new URL(value.trim());
      if (url.username || url.password) continue;
      if (url.protocol === "https:" || (
        process.env.NODE_ENV !== "production" &&
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )) allowed.add(url.origin);
    } catch {
      continue;
    }
  }

  const target = request.nextUrl.origin;
  if (process.env.NODE_ENV !== "production" &&
      request.nextUrl.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) {
    allowed.add(target);
  }

  if (!allowed.has(target)) return false;

  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  if (origin !== null && origin !== target) return false;
  if (referer !== null) {
    try {
      if (new URL(referer).origin !== target) return false;
    } catch {
      return false;
    }
  }
  return origin === target || referer !== null;
}

async function readRequestBody(
  request: NextRequest,
): Promise<{ body: string } | { tooLarge: true } | { invalidEncoding: true }> {
  const declaredLengthHeader = request.headers.get("content-length");
  if (declaredLengthHeader !== null && !/^\d+$/.test(declaredLengthHeader)) {
    return { invalidEncoding: true };
  }
  const declaredLength =
    declaredLengthHeader && /^\d+$/.test(declaredLengthHeader)
      ? Number(declaredLengthHeader)
      : 0;

  if (
    !Number.isSafeInteger(declaredLength) || declaredLength > MAX_BODY_BYTES
  ) {
    return { tooLarge: true };
  }

  if (!request.body) return declaredLength > 0 ? { invalidEncoding: true } : { body: "" };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return { tooLarge: true };
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (declaredLengthHeader !== null && declaredLength !== totalBytes) return { invalidEncoding: true };

  const combined = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return {
      body: new TextDecoder("utf-8", { fatal: true }).decode(combined),
    };
  } catch {
    return { invalidEncoding: true };
  }
}

function statusForError(code: string): number {
  if (code === "INVALID_CONTENT_TYPE") return 415;
  if (code === "REQUEST_TOO_LARGE") return 413;

  if (
    [
      "INVALID_INPUT",
      "INVALID_REQUEST",
      "INVALID_JSON",
      "INVALID_CONTENT_TYPE",
      "REQUEST_TOO_LARGE",
      "IDENTIFIER_REQUIRED",
      "PASSWORD_REQUIRED",
      "INVALID_IDENTIFIER",
      "INVALID_PASSWORD",
      "INVALID_AUTH_MODE",
    ].includes(code)
  ) {
    return 400;
  }

  if (code === "INVALID_ORIGIN") return 403;
  if (["DATABASE_UNAVAILABLE", "ATTENDANCE_RECORDING_FAILED"].includes(code)) return 503;
  if (["SESSION_CHANGED", "ENROLLMENT_SYNC_REQUIRED", "DASHBOARD_CREDENTIALS_EXPIRED"].includes(code)) return 409;

  if (
    [
      "AUTH_MODE_MISMATCH",
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "INTERNSHIP_PLAN_INVALID",
      "PAYMENT_PLAN_MISMATCH",
      "INTERNSHIP_DURATION_MISMATCH",
      "PAYMENT_RECONCILIATION_REQUIRED",
      "PORTAL_ACCESS_DENIED",
      "ACCOUNT_ROLE_NOT_CONFIGURED",
      "REGISTRATION_NOT_ACTIVE",
      "ACCOUNT_NOT_ACTIVE",
      "ACCOUNT_DISABLED",
      "EMAIL_NOT_VERIFIED",
      "APPLICATION_PENDING",
      "APPLICATION_REJECTED",
      "APPLICATION_NOT_APPROVED",
      "CREDENTIALS_NOT_GENERATED",
      "CREDENTIALS_EXPIRED",
      "LOGIN_DISABLED",
      "ASSESSMENT_NOT_PASSED",
      "ASSESSMENT_RESULT_INVALID",
      "INTERNSHIP_NOT_APPROVED",
      "PAYMENT_NOT_VERIFIED",
      "STUDENT_OPS_NOT_APPROVED",
      "STUDENT_OPS_NOT_ACTIVE",
      "DASHBOARD_NOT_ACTIVE",
      "DASHBOARD_CREDENTIALS_NOT_GENERATED",
      "DASHBOARD_LOGIN_NOT_ENABLED",
    ].includes(code)
  ) {
    return 403;
  }

  if (
    [
      "ACCOUNT_TEMPORARILY_LOCKED",
      "DASHBOARD_ACCOUNT_TEMPORARILY_LOCKED",
      "RATE_LIMITED",
    ].includes(code)
  ) {
    return 429;
  }

  if (
    [
      "AUTHENTICATION_ERROR",
      "INTERNAL_SERVER_ERROR",
      "AUTH_SECRET_NOT_CONFIGURED",
      "ADMIN_PASSWORD_NOT_CONFIGURED",
    ].includes(code)
  ) {
    return 500;
  }

  return 401;
}

function failureResponse(
  result: Extract<LoginResult, { success: false }>,
  requestId: string,
): NextResponse {
  const code = result.code === "DASHBOARD_CREDENTIALS_EXPIRED" ? "ENROLLMENT_SYNC_REQUIRED" : result.code;
  const status = statusForError(code);
  const response = jsonResponse(
    {
      success: false,
      message: code === "ENROLLMENT_SYNC_REQUIRED"
        ? "Enrollment requires secure synchronization by Student Operations. Your existing Intern ID and internship dates remain unchanged."
        : result.message || "Unable to sign in.",
      ...(code === "ENROLLMENT_SYNC_REQUIRED" ? { enrollmentSyncRequired: true } : {}),
      code,
      ...(typeof result.retryAfter === "number" && Number.isSafeInteger(result.retryAfter) && result.retryAfter > 0
        ? { retryAfter: result.retryAfter }
        : {}),
      requestId,
    },
    status,
    requestId,
  );

  if (typeof result.retryAfter === "number" && Number.isSafeInteger(result.retryAfter) && result.retryAfter > 0) {
    response.headers.set("Retry-After", String(result.retryAfter));
  } else if (status === 503) {
    response.headers.set("Retry-After", "5");
  }

  return response;
}

function invalidRequest(
  message: string,
  code: string,
  status: number,
  requestId: string,
): NextResponse {
  return jsonResponse(
    {
      success: false,
      message,
      code,
      requestId,
    },
    status,
    requestId,
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = createRequestId(request);

  try {
    if (request.nextUrl.search) {
      return invalidRequest("Login does not accept query parameters.", "INVALID_REQUEST", 400, requestId);
    }
    if (!isSameOriginRequest(request)) {
      return invalidRequest(
        "Cross-origin login requests are not allowed.",
        "INVALID_ORIGIN",
        403,
        requestId,
      );
    }

    const contentType = (request.headers.get("content-type") ?? "")
      .split(";", 1)[0]
      .trim()
      .toLowerCase();

    if (contentType !== "application/json") {
      return invalidRequest(
        "Request must use application/json.",
        "INVALID_CONTENT_TYPE",
        415,
        requestId,
      );
    }

    const encoding = request.headers.get("content-encoding");
    if (encoding !== null && encoding.trim().toLowerCase() !== "identity") {
      return invalidRequest("Unsupported request encoding.", "INVALID_CONTENT_TYPE", 415, requestId);
    }
    const bodyResult = await readRequestBody(request);

    if ("tooLarge" in bodyResult) {
      return invalidRequest(
        "Request body is too large.",
        "REQUEST_TOO_LARGE",
        413,
        requestId,
      );
    }

    if ("invalidEncoding" in bodyResult || !bodyResult.body.trim()) {
      return invalidRequest(
        "Invalid JSON request body.",
        "INVALID_JSON",
        400,
        requestId,
      );
    }

    let body: unknown;

    try {
      body = JSON.parse(bodyResult.body);
    } catch {
      return invalidRequest(
        "Invalid JSON request body.",
        "INVALID_JSON",
        400,
        requestId,
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return invalidRequest(
        "Invalid login request.",
        "INVALID_REQUEST",
        400,
        requestId,
      );
    }

    const data = body as JsonRecord;
    const allowedBodyKeys = new Set(["identifier", "password", "mode"]);

    if (Object.keys(data).some((key) => !allowedBodyKeys.has(key))) {
      return invalidRequest(
        "Login request contains unsupported fields.",
        "INVALID_REQUEST",
        400,
        requestId,
      );
    }

    const identifier =
      typeof data.identifier === "string" ? data.identifier.normalize("NFKC").trim() : "";
    const password = typeof data.password === "string" ? data.password : "";
    const mode = getLoginMode(data.mode);

    if (!identifier) {
      return invalidRequest(
        "Email, Student ID, Intern ID, or Admin ID is required.",
        "IDENTIFIER_REQUIRED",
        400,
        requestId,
      );
    }

    if (
      identifier.length > MAX_IDENTIFIER_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(identifier)
    ) {
      return invalidRequest(
        "Invalid login identifier.",
        "INVALID_IDENTIFIER",
        400,
        requestId,
      );
    }

    if (!password) {
      return invalidRequest(
        "Password is required.",
        "PASSWORD_REQUIRED",
        400,
        requestId,
      );
    }

    if (
      password.length < MIN_PASSWORD_LENGTH ||
      password.length > MAX_PASSWORD_LENGTH ||
      password.includes("\u0000")
    ) {
      return invalidRequest(
        "Invalid password length.",
        "INVALID_PASSWORD",
        400,
        requestId,
      );
    }

    if (!mode) {
      return invalidRequest(
        "Invalid authentication mode.",
        "INVALID_AUTH_MODE",
        400,
        requestId,
      );
    }

    const permanentIdentifier = INTERN_ID.test(identifier);
    if (permanentIdentifier && mode !== "auto" && mode !== "student-dashboard") {
      return invalidRequest("Use the student dashboard portal for your permanent Intern ID.", "AUTH_MODE_MISMATCH", 403, requestId);
    }
    if (mode === "student-dashboard" && !permanentIdentifier) {
      return invalidRequest("Enter your permanent Intern ID to access the student dashboard.", "INVALID_IDENTIFIER", 400, requestId);
    }
    const applicantIdentifier = APPLICANT_ID.test(identifier);
    if (applicantIdentifier && mode !== "auto" && mode !== "student") {
      return invalidRequest("Applicant credentials cannot access this portal.", "AUTH_MODE_MISMATCH", 403, requestId);
    }
    const effectiveMode: LoginMode = mode === "auto"
      ? permanentIdentifier ? "student-dashboard" : applicantIdentifier ? "student" : "auto"
      : mode;
    const input: LoginInput = { identifier: permanentIdentifier && effectiveMode === "student-dashboard" ? identifier.toUpperCase() : identifier, password, mode: effectiveMode };
    const result: LoginResult =
      effectiveMode === "student-dashboard"
        ? await loginStudentDashboard(input)
        : await login(input);

    if (!result.success) {
      console.warn("[CyberNet Careers] Login denied", { requestId, mode: effectiveMode, code: result.code });
      return failureResponse(result, requestId);
    }

    const payload = verifyAccessToken(result.token);
    const portal = detectPortal(result.user, payload);

    if (!portal) {
      console.warn("[CyberNet Careers] Login session contract rejected.", { requestId, mode: effectiveMode });
      return invalidRequest(
        "Account role or session is not configured correctly. Please contact the administrator.",
        "ACCOUNT_ROLE_NOT_CONFIGURED",
        403,
        requestId,
      );
    }

    if (!isModeAllowed(portal, effectiveMode)) {
      return invalidRequest(
        "This account cannot sign in through the selected portal.",
        "AUTH_MODE_MISMATCH",
        403,
        requestId,
      );
    }

    const accountRecord = result.user as unknown as JsonRecord;
    if (
      (permanentIdentifier && (portal !== "student-dashboard" || result.user.identifier.toUpperCase() !== identifier.toUpperCase())) ||
      (applicantIdentifier && (portal !== "student" || typeof accountRecord.applicantId !== "string" ||
        accountRecord.applicantId.toUpperCase() !== identifier.toUpperCase()))
    ) {
      return invalidRequest("Credentials do not match the authorized account.", "AUTH_MODE_MISMATCH", 403, requestId);
    }
    const applicantJourney = portal === "student" ? getApplicantJourney(accountRecord) : null;
    const applicantStatusOnly = applicantJourney?.stage === "payment-review" || applicantJourney?.stage === "admission-review";
    if (portal === "student" && (!applicantJourney ||
      (applicantJourney.stage === "admission-review" && normalize(accountRecord.paymentStatus) !== "paid") ||
      (!applicantStatusOnly && (normalize(accountRecord.paymentStatus) === "paid" || accountRecord.paymentReconciliationRequired === true)))) {
      return invalidRequest("Applicant journey requires verification. Please contact Main Admin.", "SESSION_CHANGED", 409, requestId);
    }
    if (applicantJourney?.stage === "payment" && !getSavedSelection(accountRecord)) {
      return invalidRequest("Your saved internship plan requires verification. Contact Student Operations before paying.", "SESSION_CHANGED", 409, requestId);
    }
    if (portal === "student" && applicantJourney && ["payment", "internship-selection"].includes(applicantJourney.stage) && normalize(accountRecord.resultStatus) !== "passed") {
      return invalidRequest("Your official assessment result must be passed.", "ASSESSMENT_RESULT_INVALID", 403, requestId);
    }
    const applicantDomain = portal === "student" ? getApplicantDomain(accountRecord) : null;
    if (portal === "student" && !applicantDomain) {
      return invalidRequest("Your approved application domain requires verification by Main Admin.", "ACCOUNT_ROLE_NOT_CONFIGURED", 403, requestId);
    }
    if (portal === "student" && !applicantStatusOnly && accountRecord.flowVersion === 2 && normalize(accountRecord.resultStatus) === "passed") {
      const score = accountRecord.assessmentScore;
      const threshold = accountRecord.assessmentPassingScore;
      if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 90 || typeof threshold !== "number" || !Number.isInteger(threshold) || threshold < 1 || score < threshold || normalize(accountRecord.selectionAssessmentDomain) !== normalize(applicantDomain)) {
        return invalidRequest("Your domain assessment result requires verification by Main Admin.", "ASSESSMENT_RESULT_INVALID", 403, requestId);
      }
    }
    const certificateOnly = portal === "student-dashboard" && result.user.certificateOnly === true;
    if (certificateOnly && (!payload || payload.exp - payload.iat > 900 || !(await getVerifiedStudentCertificateFromToken(result.token)))) {
      return invalidRequest("Certificate authorization requires verification by Student Operations.", "ENROLLMENT_SYNC_REQUIRED", 409, requestId);
    }
    if (portal === "student" && (!payload || !Number.isSafeInteger(payload.sessionVersion) || payload.sessionVersion !== accountRecord.sessionVersion)) {
      return invalidRequest("Account authorization changed. Please sign in again.", "SESSION_CHANGED", 409, requestId);
    }
    const verified = portal === "admin"
      ? await getVerifiedAdminFromToken(result.token)
      : portal === "student-admin"
        ? await getVerifiedStudentOperationsAdminFromToken(result.token)
        : portal === "student"
          ? applicantStatusOnly
            ? await getVerifiedApplicantStatusFromToken(result.token)
            : await getVerifiedApplicantFromToken(result.token)
          : certificateOnly
            ? true
            : await getVerifiedStudentDashboardFromToken(result.token);
    if (!verified) {
      return invalidRequest("Account authorization could not be verified. Please sign in again or contact the administrator.", "SESSION_CHANGED", 409, requestId);
    }
    const nextStep = getNextStep(result.user, portal);

    const remainingSeconds = payload ? Math.floor((payload.exp * 1000 - Date.now()) / 1000) : 0;
    const cookie = getCookieConfig(portal);
    if (!Number.isSafeInteger(result.expiresIn) || result.expiresIn <= 0 || !Number.isSafeInteger(cookie.options.maxAge) || cookie.options.maxAge <= 0) {
      return invalidRequest("Unable to establish a valid session.", "AUTHENTICATION_ERROR", 500, requestId);
    }
    const expiresInLimit = Math.min(result.expiresIn, remainingSeconds, cookie.options.maxAge);
    let expiresIn = certificateOnly ? Math.min(expiresInLimit, 900) : expiresInLimit;
    if (!payload || payload.exp - payload.iat > result.expiresIn || (portal === "student-dashboard" && !permanentIdentifier)) {
      return invalidRequest("Unable to establish a valid session.", "AUTHENTICATION_ERROR", 500, requestId);
    }
    if (portal === "student" && accountRecord.flowVersion === 2) {
      const issued = Date.parse(result.user.credentialsGeneratedAt ?? "");
      const expiry = Date.parse(result.user.credentialsExpiresAt ?? "");
      if (!Number.isFinite(issued) || !Number.isFinite(expiry) || issued > Date.now() || expiry - issued !== 72 * 60 * 60 * 1000) {
        console.warn("[CyberNet Careers] Applicant credential timestamp conflict", { requestId });
        return invalidRequest("Applicant credential timestamps require verification by Main Admin.", "SESSION_CHANGED", 409, requestId);
      }
      const remaining = Math.floor((expiry - Date.now()) / 1000);
      if (!applicantStatusOnly && (!Number.isSafeInteger(remaining) || remaining <= 0)) {
        return invalidRequest("Your original 72-hour applicant credentials have expired.", "CREDENTIALS_EXPIRED", 403, requestId);
      }
      expiresIn = applicantStatusOnly ? Math.min(expiresIn, 900) : Math.min(expiresIn, remaining, 72 * 60 * 60);
    }
    if (portal === "student" && !applicantStatusOnly && normalize(result.user.resultStatus) === "passed" && normalize(result.user.paymentStatus) !== "paid") {
      const deadline = Date.parse(result.user.internshipSelectionDeadlineAt ?? "");
      const originalExpiry = Date.parse(result.user.credentialsExpiresAt ?? "");
      if (accountRecord.flowVersion === 2 && (!Number.isFinite(originalExpiry) || !Number.isFinite(deadline) || deadline > originalExpiry)) {
        return invalidRequest("Your internship selection window requires verification by Main Admin.", "SESSION_CHANGED", 409, requestId);
      }
      const windowRemaining = Math.floor((deadline - Date.now()) / 1000);
      if (!Number.isSafeInteger(windowRemaining) || windowRemaining <= 0) {
        return invalidRequest("Your original 72-hour internship payment window has expired or is invalid.", "CREDENTIALS_EXPIRED", 403, requestId);
      }
      expiresIn = Math.min(expiresIn, windowRemaining);
    }
    if (!Number.isSafeInteger(expiresIn) || expiresIn <= 0) {
      return invalidRequest("Unable to establish a valid session.", "AUTHENTICATION_ERROR", 500, requestId);
    }

    const response = jsonResponse(
      {
        success: true,
        message: applicantJourney?.stage === "payment-review"
          ? "Your payment requires verification. Do not make another payment."
          : applicantJourney?.stage === "admission-review"
            ? "Your payment is verified. Check your admission status."
            : result.message || "Login successful.",
        user: {
          ...serializePublicUser(result.user),
          ...(applicantJourney ? {
            applicantJourneyStage: applicantJourney.stage,
            applicantNextPath: applicantJourney.path,
          } : {}),
        },
        portal,
        sessionType: portal,
        nextStep,
        redirectTo: getRedirectPath(nextStep, accountRecord),
        ...(applicantJourney ? { applicantJourneyStage: applicantJourney.stage, applicantNextPath: applicantJourney.path } : {}),
        ...(applicantJourney?.stage === "payment" ? { selectedPlan: getSavedSelection(accountRecord) } : {}),
        ...(portal === "student" ? { applicantStatusOnly, checkoutAllowed: applicantJourney?.stage === "payment" && !!getSavedSelection(accountRecord), credentialCountdownRequired: !applicantStatusOnly, credentialValidity: applicantStatusOnly ? "status-session" : "original-applicant-window" } : {}),
        ...(applicantDomain ? { applicantDomain } : {}),
        expiresIn,
        ...(portal === "student-dashboard" ? { credentialValidity: certificateOnly ? "certificate-session" : "internship-end", credentialCountdownRequired: false, sessionExpiresIn: expiresIn, certificateOnly } : {}),
        requiresPasswordChange: result.user.requiresPasswordChange === true,
        requestId,
      },
      200,
      requestId,
    );

    clearAuthenticationCookies(response, portal);
    setSessionCookie(response, cookie.name, cookie.options, result.token, expiresIn);

    if (!certificateOnly && portal !== "student-admin" && cookie.name !== AUTH_COOKIE_NAME) {
      setSessionCookie(
        response,
        AUTH_COOKIE_NAME,
        AUTH_COOKIE_OPTIONS,
        result.token,
        expiresIn,
      );
    }

    response.headers.set("Vary", "Cookie, Origin, Sec-Fetch-Site");
    return response;
  } catch (error) {
    logLoginApiFailure(requestId, error);

    if (isDatabaseConnectionError(error)) {
      const response = jsonResponse(
        {
          success: false,
          message: "The authentication database is temporarily unavailable. Please try again shortly.",
          code: "DATABASE_UNAVAILABLE",
          requestId,
        },
        503,
        requestId,
      );
      response.headers.set("Retry-After", "5");
      return response;
    }

    return jsonResponse(
      {
        success: false,
        message: "Unable to process login right now. Please try again later.",
        code: "INTERNAL_SERVER_ERROR",
        requestId,
      },
      500,
      requestId,
    );
  }
}

function methodNotAllowed(request: NextRequest): NextResponse {
  const requestId = createRequestId(request);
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

  response.headers.set("Allow", "POST, OPTIONS");
  return response;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return methodNotAllowed(request);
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

export async function HEAD(request: NextRequest): Promise<NextResponse> {
  return methodNotAllowed(request);
}

export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  const requestId = createRequestId(request);

  return new NextResponse(null, {
    status: 204,
    headers: {
      ...SECURITY_HEADERS,
      "X-Request-ID": requestId,
      Allow: "POST, OPTIONS",
    },
  });
}
