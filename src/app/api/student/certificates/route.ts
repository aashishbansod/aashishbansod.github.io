import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken, getVerifiedStudentCertificateFromToken } from "@/lib/auth";
import {
  getStudentCertificate,
  submitCertificateForm,
  CertificateServiceError,
} from "@/services/certificate.service";
import {
  StudentProgressServiceError,
} from "@/services/student-progress.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const MAX_BODY_BYTES = 8192;
const ALLOW = "GET, POST, HEAD, OPTIONS";
const CERTIFICATE_POLICY = Object.freeze({
  eligibilityPolicyVersion: 3,
  evidenceVersion: 4,
  mainAdminApprovalRequired: true,
  verifiedPaymentRequired: true,
  verifiedEnrollmentRequired: true,
  verifiedProgressRequired: true,
  internshipDurationCompletionRequired: true,
  requiredProgressPercentage: 100,
  weeklyAssessmentCompletionRequired: true,
  attendanceCompletionRequired: true,
  dailyTaskCompletionRequired: true,
  codingCompletionRequired: true,
  projectRequired: true,
  projectApprovalRequired: true,
  finalAssessmentRequired: false,
  automaticCertificateIssuance: false,
  automaticPdfGeneration: true,
  automaticEmailDeliveryAfterIssuance: true,
  uncertainEmailDeliveryAutomaticRetry: false,
  weeklyAssessmentPassingRequired: false,
  weeklyAssessmentResultMode: "score-only",
  weeklyAssessmentScheduleMode: "enrollment",

  weeklyAssessmentTimezone: "Asia/Kolkata",
  weeklyAssessmentQuestionCount: 30,
  weeklyAssessmentDurationMinutes: 15,
  weeklyAssessmentMaximumAttempts: 1,
  supportedPlans: [
    {
      code: "ONE_MONTH",
      durationDays: 30,
      amount: 499,
      amountInPaise: 49900,
      currency: "INR",
      maximumWeekNumber: 4,
    },
    {
      code: "THREE_MONTHS",
      durationDays: 90,
      amount: 999,
      amountInPaise: 99900,
      currency: "INR",
      maximumWeekNumber: 12,
    },
    {
      code: "SIX_MONTHS",
      durationDays: 180,
      amount: 1699,
      amountInPaise: 169900,
      currency: "INR",
      maximumWeekNumber: 25,
    },
  ],
});
const FORM_FIELDS = new Set([
  "action",
  "certificateName",
  "institutionName",
  "qualification",
  "studentNote",
  "declarationAccepted",
]);
const SERVICE_ERROR_STATUSES = new Set([
  400,
  401,
  403,
  404,
  409,
  410,
  413,
  415,
  422,
  423,
  429,
  503,
]);
type JsonRecord = Record<string, unknown>;
class RouteError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "RouteError";
  }
}
function fail(
  code: string,
  message: string,
  status = 400,
): never {
  throw new RouteError(code, message, status);
}
function headers(requestId: string): Record<string, string> {
  return {
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Request-Id": requestId,
    "X-Robots-Tag": "noindex, nofollow",
    Allow: ALLOW,
  };
}
function json(
  requestId: string,
  data: unknown,
  status = 200,
): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: headers(requestId),
  });
}
function success(
  requestId: string,
  data: unknown,
): NextResponse {
  return json(requestId, {
    success: true,
    data,
    requestId,
    generatedAt: new Date().toISOString(),
  });
}
function failure(
  requestId: string,
  code: string,
  message: string,
  status: number,
): NextResponse {
  return json(
    requestId,
    {
      success: false,
      code,
      message,
      requestId,
      generatedAt: new Date().toISOString(),
    },
    status,
  );
}
function toRecord(value: unknown): JsonRecord | null {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    return null;
  }
  return value as JsonRecord;
}
function errorResponse(
  requestId: string,
  error: unknown,
): NextResponse {
  if (
    error instanceof RouteError ||
    error instanceof CertificateServiceError ||
    error instanceof StudentProgressServiceError
  ) {
    const status = error.statusCode;
    if (SERVICE_ERROR_STATUSES.has(status)) {
      return failure(
        requestId,
        error.code,
        status === 503
          ? "Certificate service is temporarily unavailable. Please retry."
          : error.message,
        status,
      );
    }
  }
  if (error instanceof Error) {
    if (error.name === "VersionError") {
      return failure(
        requestId,
        "VERSION_CONFLICT",
        "The certificate record has changed. Refresh and retry.",
        409,
      );
    }
    if (error.name === "ValidationError") {
      return failure(
        requestId,
        "CERTIFICATE_VALIDATION_FAILED",
        "Certificate validation failed.",
        422,
      );
    }
    if (
      /serverselection|networkerror|connectionerror|timeout/i.test(
        error.name,
      )
    ) {
      return failure(
        requestId,
        "CERTIFICATE_SERVICE_UNAVAILABLE",
        "Certificate service is temporarily unavailable.",
        503,
      );
    }
  }
  const record = toRecord(error);
  if (record?.code === 11000) {
    return failure(
      requestId,
      "DUPLICATE_CERTIFICATE_RECORD",
      "A certificate record already exists. Refresh and retry.",
      409,
    );
  }
  if (record?.code === 50) {
    return failure(
      requestId,
      "DATABASE_QUERY_TIMEOUT",
      "The certificate request timed out. Please retry.",
      503,
    );
  }
  console.error("[STUDENT_CERTIFICATES]", {
    requestId,
    name: error instanceof Error ? error.name : "UnknownError",
  });
  return failure(
    requestId,
    "CERTIFICATE_REQUEST_FAILED",
    "Unable to process the certificate request.",
    500,
  );
}
function getExpectedOrigin(request: NextRequest): string {
  const configured =
    process.env.APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured && process.env.NODE_ENV === "production") {
    fail(
      "ORIGIN_NOT_CONFIGURED",
      "Application origin is not configured.",
      503,
    );
  }
  try {
    const url = new URL(configured || request.url);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      fail(
        "INVALID_ORIGIN_CONFIGURATION",
        "Application origin is invalid.",
        503,
      );
    }
    if (
      process.env.NODE_ENV === "production" &&
      url.protocol !== "https:"
    ) {
      fail(
        "INSECURE_ORIGIN_CONFIGURATION",
        "Secure application origin is required.",
        503,
      );
    }
    return url.origin;
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }
    return fail(
      "INVALID_ORIGIN_CONFIGURATION",
      "Application origin is invalid.",
      503,
    );
  }
}
function assertOrigin(
  request: NextRequest,
  mutation = false,
): void {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    fail(
      "INVALID_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
  }
  if (!origin && !mutation) {
    return;
  }
  const expected = getExpectedOrigin(request);
  if (!origin || origin !== expected) {
    fail(
      "INVALID_ORIGIN",
      "Cross-origin requests are not allowed.",
      403,
    );
  }
}
async function assertCertificateSession(request: NextRequest): Promise<string> {
  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  const token = cookies.length === 1 ? cookies[0].value : "";
  const payload = token && token.length <= 8192 ? verifyAccessToken(token) : null;
  const now = Math.floor(Date.now() / 1000);
  if (!payload || payload.role !== "student" || payload.sessionType !== "student-dashboard" || !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) || payload.iat > now || payload.exp <= now || payload.exp <= payload.iat || payload.exp - payload.iat > 900) {
    fail("INVALID_SESSION", "A valid certificate session is required.", 401);
  }
  const user = await getVerifiedStudentCertificateFromToken(token);
  if (!user || user.id !== payload.sub || payload.exp * 1000 <= Date.now()) {
    fail("INVALID_SESSION", "Your certificate session is no longer valid.", 401);
  }
  return user.id;
}
function assertQuery(request: NextRequest): void {
  if (request.nextUrl.searchParams.toString()) {
    fail(
      "INVALID_QUERY",
      "Query parameters are not supported.",
    );
  }
}
async function readBody(
  request: NextRequest,
): Promise<JsonRecord> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    fail(
      "INVALID_CONTENT_TYPE",
      "JSON request body required.",
      415,
    );
  }
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") {
    fail(
      "UNSUPPORTED_CONTENT_ENCODING",
      "Unsupported request encoding.",
      415,
    );
  }
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (
      !/^\d+$/.test(length) ||
      !Number.isSafeInteger(Number(length))
    ) {
      fail(
        "INVALID_CONTENT_LENGTH",
        "Invalid request content length.",
      );
    }
    if (Number(length) > MAX_BODY_BYTES) {
      fail(
        "PAYLOAD_TOO_LARGE",
        "Request body is too large.",
        413,
      );
    }
    if (Number(length) === 0) {
      fail(
        "INVALID_BODY",
        "Request body required.",
      );
    }
  }
  const reader = request.body?.getReader();
  if (!reader) {
    fail(
      "INVALID_BODY",
      "Request body required.",
    );
  }
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });
  let size = 0;
  let content = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (request.signal.aborted) fail("REQUEST_ABORTED", "Request cancelled.", 400);
    if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        fail(
          "PAYLOAD_TOO_LARGE",
          "Request body is too large.",
          413,
        );
      }
      content += decoder.decode(value, {
        stream: true,
      });
    }
    content += decoder.decode();
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }
    fail(
      "INVALID_BODY_ENCODING",
      "Invalid request body encoding.",
    );
  } finally {
    reader.releaseLock();
  }
  if (request.signal.aborted) fail("REQUEST_ABORTED", "Request cancelled.", 400);
  if (!size || !content.trim()) {
    fail(
      "INVALID_BODY",
      "Request body required.",
    );
  }
  if (length !== null && Number(length) !== size) {
    fail(
      "CONTENT_LENGTH_MISMATCH",
      "Invalid request body length.",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    fail(
      "INVALID_JSON",
      "Invalid JSON request body.",
    );
  }
  const body = toRecord(parsed);
  if (!body) {
    fail(
      "INVALID_BODY",
      "JSON object required.",
    );
  }
  if (
    Object.keys(body).some(
      (key) => !FORM_FIELDS.has(key),
    )
  ) {
    fail(
      "UNKNOWN_FIELD",
      "Unsupported certificate form field.",
    );
  }
  return body;
}
function field(
  value: unknown,
  fieldName: string,
  maxLength: number,
  minLength = 0,
): string {
  if (value === undefined && minLength === 0) {
    return "";
  }
  if (typeof value !== "string") {
    fail(
      "INVALID_FORM_FIELD",
      `${fieldName} must be a valid string.`,
      422,
    );
  }
  if (
    value.length > maxLength * 4 ||
    /[\u0000-\u001f\u007f-\u009f]/u.test(value)
  ) {
    fail(
      "INVALID_FORM_FIELD",
      `${fieldName} contains invalid content.`,
      422,
    );
  }
  const normalized = value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ");
  if (
    normalized.length < minLength ||
    normalized.length > maxLength ||
    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(
      normalized,
    ) ||
    /[<>]/u.test(normalized)
  ) {
    fail(
      "INVALID_FORM_FIELD",
      `${fieldName} has an invalid length or content.`,
      422,
    );
  }
  return normalized;
}
function validateCertificateForm(body: JsonRecord) {
  if (body.action !== "submit-form") {
    fail(
      "INVALID_ACTION",
      "Only certificate form submission is supported.",
    );
  }
  if (body.declarationAccepted !== true) {
    fail(
      "DECLARATION_REQUIRED",
      "Accept the declaration before submitting the certificate form.",
      422,
    );
  }
  const certificateName = field(
    body.certificateName,
    "Certificate name",
    150,
    2,
  );
  if (!/\p{L}/u.test(certificateName)) {
    fail(
      "INVALID_CERTIFICATE_NAME",
      "Enter a valid certificate name.",
      422,
    );
  }
  return {
    certificateName,
    institutionName: field(
      body.institutionName,
      "Institution name",
      200,
    ),
    qualification: field(
      body.qualification,
      "Qualification",
      150,
    ),
    studentNote: field(
      body.studentNote,
      "Student note",
      500,
    ),
    declarationAccepted: true as const,
  };
}
function getCapabilities(result: unknown) {
  const data = toRecord(result);
  const certificate = toRecord(data?.certificate);
  const plan = CERTIFICATE_POLICY.supportedPlans.find(item => item.code === certificate?.internshipPlanCode);
  const unlocked = data?.unlocked === true && certificate?.dashboardCertificateUnlocked === true && !!plan && certificate.internshipDurationDays === plan.durationDays && certificate.overallProgressPercentage === 100 && certificate.eligibilityApprovalStatus === "approved";
  const approvalVerified = certificate?.eligibilityApprovalStatus === "approved";
  const issued = certificate?.status === "issued" && certificate?.workflowStatus === "issued";
  const restricted = !certificate || !["pending", "issued"].includes(String(certificate.status)) || Boolean(certificate.revokedAt) || (certificate.expiryDate != null && (typeof certificate.expiryDate !== "string" || !Number.isFinite(Date.parse(certificate.expiryDate)) || Date.parse(certificate.expiryDate) <= Date.now()));
  const download = unlocked && approvalVerified && issued && !restricted && certificate?.canDownloadCertificate === true;
  const formSubmission = unlocked && approvalVerified && !issued && !restricted && certificate?.canSubmitForm === true && (certificate?.formStatus === "available" || certificate?.formStatus === "correction-required");
  return {
    formSubmission,
    download,
    downloadUrl: download ? "/api/student/certificates/download" : null,
    pdfDelivery: download,
    emailDelivery: unlocked && approvalVerified && issued && !restricted,
    emailStatus: unlocked ? certificate?.emailStatus ?? "unknown" : "not-sent",
    mainAdminApprovalRequired: true,
    mainAdminApprovalVerified: approvalVerified,
    requiredProgressPercentage: 100,
    internshipDurationCompletionRequired: true,
    weeklyAssessmentPassingRequired: false,
    weeklyAssessmentResultMode: "score-only",
    automaticCertificateIssuance: false,
  automaticPdfGeneration: true,
  automaticEmailDeliveryAfterIssuance: true,
  uncertainEmailDeliveryAutomaticRetry: false,
    automaticPdfGenerationAfterVerification: true,
    automaticEmailAfterApproval: unlocked && approvalVerified && issued && !restricted,
    studentCanIssue: false,
  };
}
function buildResponseData(result: unknown) {
  const data = toRecord(result);
  if (!data || typeof data.unlocked !== "boolean" || (data.unlocked && !toRecord(data.certificate))) {
    fail(
      "INVALID_CERTIFICATE_RESPONSE",
      "Certificate information is temporarily unavailable.",
      503,
    );
  }
  const certificate = toRecord(data.certificate);
  const plan = CERTIFICATE_POLICY.supportedPlans.find(item => item.code === certificate?.internshipPlanCode);
  const unlocked = data.unlocked === true && certificate?.dashboardCertificateUnlocked === true && certificate.eligibilityApprovalStatus === "approved" && certificate.overallProgressPercentage === 100 && !!plan && certificate.internshipDurationDays === plan.durationDays;
  return {
    unlocked,
    certificate: unlocked ? data.certificate : null,
    reason: data.reason ?? null,
    capabilities: getCapabilities({ ...data, unlocked }),
    policy: CERTIFICATE_POLICY,
  };
}
export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertOrigin(request);
    assertQuery(request);
    const studentId = await assertCertificateSession(request);
    const result = await getStudentCertificate(request);
    if (await assertCertificateSession(request) !== studentId) fail("SESSION_CHANGED", "Student session changed.", 401);
    return success(
      requestId,
      buildResponseData(result),
    );
  } catch (error) {
    return errorResponse(requestId, error);
  }
}
export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertOrigin(request, true);
    assertQuery(request);
    const studentId = await assertCertificateSession(request);
    const body = await readBody(request);
    const input = validateCertificateForm(body);
    if (await assertCertificateSession(request) !== studentId) fail("SESSION_CHANGED", "Student session changed.", 401);
    const submitted = await submitCertificateForm(
      request,
      input,
    );
    if (await assertCertificateSession(request) !== studentId) fail("SESSION_CHANGED", "Student session changed. Sign in and check the form status before retrying.", 401);
    const updatedData = {
      unlocked: true,
      certificate: submitted,
      reason: null,
    };
    return success(
      requestId,
      {
        ...buildResponseData(updatedData),
        submissionAccepted: true,
        message:
          "Certificate form submitted successfully for verification.",
      },
    );
  } catch (error) {
    return errorResponse(requestId, error);
  }
}
export async function HEAD(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertOrigin(request);
    assertQuery(request);
    await assertCertificateSession(request);
    buildResponseData(await getStudentCertificate(request));
    return new NextResponse(null, {
      status: 200,
      headers: headers(requestId),
    });
  } catch (error) {
    const response = errorResponse(requestId, error);
    return new NextResponse(null, {
      status: response.status,
      headers: response.headers,
    });
  }
}
export function OPTIONS(): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: headers(randomUUID()),
  });
}
function methodNotAllowed(): NextResponse {
  return failure(
    randomUUID(),
    "METHOD_NOT_ALLOWED",
    "Method not allowed.",
    405,
  );
}
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
