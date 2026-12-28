import "server-only";
import {
  createHash,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_AUTH_COOKIE_NAME,
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
} from "@/lib/auth";
import {
  assertStudentAdminRequestOrigin,
  requireStudentAdminCertificateAction,
  StudentAdminAuthError,
} from "@/lib/student-admin-auth";
import { CERTIFICATE_LIMITS } from "@/models/Certificate";
import {
  previewCertificate,
  CertificateServiceError,
} from "@/services/certificate.service";
import {
  CertificatePdfError,
  CERTIFICATE_TEMPLATE_VERSION,
} from "@/services/certificate-pdf.service";
import {
  StudentProgressServiceError,
} from "@/services/student-progress.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const ALLOW = "GET, HEAD, OPTIONS";
const MAX_QUERY_LENGTH = 512;
const MAX_TOKEN_LENGTH = 16384;
const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;
const TOKEN_PATTERN =
  /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const FILE_PATTERN =
  /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}-PREVIEW\.pdf$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const QUERY_KEYS = new Set([
  "mainStudentId",
  "studentId",
  "revision",
]);
const ALLOWED_ERROR_STATUSES = new Set([
  400,
  401,
  403,
  404,
  405,
  409,
  410,
  422,
  423,
  429,
  503,
]);
type PreviewQuery = {
  studentId: string;
  revision: number;
};
type PreviewPdf = Awaited<
  ReturnType<typeof previewCertificate>
>;
type PreviewActor = Awaited<
  ReturnType<typeof requireStudentAdminCertificateAction>
>;
type AuthorizedPreview = {
  actor: PreviewActor;
  tokenDigest: Buffer;
};
class PreviewError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "PreviewError";
  }
}
function fail(
  code: string,
  message: string,
  statusCode = 400,
): never {
  throw new PreviewError(
    code,
    message,
    statusCode,
  );
}
function headers(requestId: string): Headers {
  return new Headers({
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "Surrogate-Control": "no-store",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Content-Security-Policy":
      "frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag":
      "noindex, nofollow, noarchive, nosnippet",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=()",
    "X-Request-Id": requestId,
    Allow: ALLOW,
  });
}
function failure(
  requestId: string,
  code: string,
  message: string,
  status: number,
  head = false,
): NextResponse {
  const responseHeaders = headers(requestId);
  if (status === 503 || status === 429) {
    responseHeaders.set("Retry-After", "5");
  }
  if (head) {
    return new NextResponse(null, {
      status,
      headers: responseHeaders,
    });
  }
  return NextResponse.json(
    {
      success: false,
      code,
      message,
      requestId,
      requiresLogin: status === 401,
      retryable: status === 429 || status === 503,
    },
    {
      status,
      headers: responseHeaders,
    },
  );
}
function publicErrorMessage(status: number): string {
  switch (status) {
    case 400:
      return "Invalid certificate preview request.";
    case 401:
      return "Sign in again to preview the certificate.";
    case 403:
      return "Certificate preview permission is required.";
    case 404:
      return "Certificate record is not available.";
    case 405:
      return "Method not allowed.";
    case 409:
      return "Certificate information changed or requires verification.";
    case 410:
      return "Certificate is no longer available.";
    case 422:
      return "Certificate validation failed.";
    case 423:
      return "Certificate access is currently restricted.";
    case 429:
      return "Too many requests. Please retry later.";
    case 503:
      return "Certificate preview is temporarily unavailable.";
    default:
      return "Certificate preview cannot be completed in its current state.";
  }
}
function handleError(
  error: unknown,
  requestId: string,
  head: boolean,
): NextResponse {
  if (
    error instanceof PreviewError ||
    error instanceof StudentAdminAuthError ||
    error instanceof CertificateServiceError ||
    error instanceof StudentProgressServiceError
  ) {
    const status = error.statusCode;
    if (ALLOWED_ERROR_STATUSES.has(status)) {
      return failure(
        requestId,
        error.code,
        error instanceof PreviewError
          ? error.message
          : publicErrorMessage(status),
        status,
        head,
      );
    }
  }
  if (error instanceof CertificatePdfError) {
    console.error(
      "[STUDENT_ADMIN_CERTIFICATE_PREVIEW]",
      {
        requestId,
        code: error.code,
      },
    );
    return failure(
      requestId,
      "PDF_PREVIEW_UNAVAILABLE",
      "Unable to render certificate preview.",
      503,
      head,
    );
  }
  const name =
    error instanceof Error
      ? error.name
      : "UnknownError";
  const databaseCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error
      ? error.code
      : null;
  if (name === "VersionError") {
    return failure(
      requestId,
      "CERTIFICATE_VERSION_CONFLICT",
      "Certificate information changed. Refresh and retry.",
      409,
      head,
    );
  }
  if (name === "ValidationError") {
    return failure(
      requestId,
      "CERTIFICATE_VALIDATION_FAILED",
      "Certificate validation failed.",
      422,
      head,
    );
  }
  const unavailable =
    /serverselection|network|connection|timeout/i.test(
      name,
    ) ||
    databaseCode === 50 ||
    databaseCode === 91 ||
    databaseCode === 11600 ||
    databaseCode === 11602;
  console.error(
    "[STUDENT_ADMIN_CERTIFICATE_PREVIEW]",
    {
      requestId,
      name,
      unavailable,
    },
  );
  return failure(
    requestId,
    unavailable
      ? "PREVIEW_UNAVAILABLE"
      : "PREVIEW_FAILED",
    unavailable
      ? "Certificate preview is temporarily unavailable."
      : "Unable to preview certificate. Please retry.",
    unavailable ? 503 : 500,
    head,
  );
}
function validateOrigin(
  request: NextRequest,
): void {
  const fetchSite = request.headers.get(
    "sec-fetch-site",
  );
  if (
    fetchSite === "cross-site" ||
    fetchSite === "same-site" ||
    (fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none")
  ) {
    fail(
      "INVALID_ORIGIN",
      "Cross-origin certificate preview is prohibited.",
      403,
    );
  }
  assertStudentAdminRequestOrigin(request);
}
function validateBodylessRequest(
  request: NextRequest,
): void {
  const contentLength = request.headers.get(
    "content-length",
  );
  if (
    request.body !== null ||
    request.headers.has("transfer-encoding") ||
    (
      contentLength !== null &&
      contentLength !== "0"
    )
  ) {
    fail(
      "UNEXPECTED_REQUEST_BODY",
      "Certificate preview requests must not contain a request body.",
    );
  }
  const contentEncoding = request.headers.get(
    "content-encoding",
  );
  if (
    contentEncoding !== null &&
    contentEncoding.toLowerCase() !== "identity"
  ) {
    fail(
      "UNSUPPORTED_CONTENT_ENCODING",
      "Unsupported request encoding.",
    );
  }
}
function assertRequestActive(
  request: NextRequest,
): void {
  if (request.signal.aborted) {
    fail(
      "REQUEST_ABORTED",
      "Certificate preview request was interrupted.",
    );
  }
}
function validateQueryLength(
  request: NextRequest,
): void {
  if (
    request.nextUrl.search.length >
    MAX_QUERY_LENGTH
  ) {
    fail(
      "QUERY_TOO_LARGE",
      "Certificate preview query is invalid.",
    );
  }
}
function validateRequest(
  request: NextRequest,
): void {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    fail(
      "METHOD_NOT_ALLOWED",
      "Method not allowed.",
      405,
    );
  }
  validateOrigin(request);
  validateQueryLength(request);
  validateBodylessRequest(request);
  if (request.headers.has("range") || request.headers.has("if-range")) {
    fail("PARTIAL_PREVIEW_UNSUPPORTED", "Partial preview requests are not supported.", 400);
  }
  assertRequestActive(request);
}
function parseQuery(
  request: NextRequest,
): PreviewQuery {
  validateQueryLength(request);
  const params = request.nextUrl.searchParams;
  for (const key of params.keys()) {
    if (
      !QUERY_KEYS.has(key) ||
      params.getAll(key).length !== 1
    ) {
      fail(
        "INVALID_QUERY",
        "Unsupported or duplicate query parameter.",
      );
    }
  }
  const hasMainStudentId =
    params.has("mainStudentId");
  const hasStudentId =
    params.has("studentId");
  if (hasMainStudentId === hasStudentId) {
    fail(
      "INVALID_STUDENT_REFERENCE",
      "Provide exactly one main student identity.",
    );
  }
  const studentId =
    params.get("mainStudentId") ??
    params.get("studentId") ??
    "";
  if (!OBJECT_ID_PATTERN.test(studentId)) {
    fail(
      "INVALID_STUDENT_REFERENCE",
      "Valid main student identity required.",
    );
  }
  const rawRevision =
    params.get("revision") ?? "";
  if (
    !/^[1-9]\d*$/.test(rawRevision) ||
    rawRevision.length >
      String(
        CERTIFICATE_LIMITS.MAX_FORM_REVISIONS,
      ).length
  ) {
    fail(
      "INVALID_REVISION",
      "Valid certificate form revision required.",
    );
  }
  const revision = Number(rawRevision);
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    revision >
      CERTIFICATE_LIMITS.MAX_FORM_REVISIONS
  ) {
    fail(
      "INVALID_REVISION",
      "Valid certificate form revision required.",
    );
  }
  return {
    studentId: studentId.toLowerCase(),
    revision,
  };
}
function getStudentAdminToken(
  request: NextRequest,
): string {
  const mainAdminCookies =
    request.cookies.getAll(
      ADMIN_AUTH_COOKIE_NAME,
    );
  if (mainAdminCookies.length !== 0) {
    fail(
      "ADMIN_PORTAL_REQUIRED",
      "Use the Main Admin certificate preview endpoint for Main Admin sessions.",
      403,
    );
  }
  const cookies = request.cookies.getAll(
    STUDENT_ADMIN_AUTH_COOKIE_NAME,
  );
  if (cookies.length !== 1) {
    fail(
      "AUTH_REQUIRED",
      "Student Admin authentication required.",
      401,
    );
  }
  const token = cookies[0].value;
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > MAX_TOKEN_LENGTH ||
    !TOKEN_PATTERN.test(token)
  ) {
    fail(
      "INVALID_SESSION",
      "Valid Student Admin session required.",
      401,
    );
  }
  return token;
}
async function authorize(
  request: NextRequest,
): Promise<AuthorizedPreview> {
  validateOrigin(request);
  assertRequestActive(request);
  const token = getStudentAdminToken(request);
  const actor =
    await requireStudentAdminCertificateAction(
      request,
      "preview",
    );
  if (
    !actor ||
    typeof actor.id !== "string" ||
    !OBJECT_ID_PATTERN.test(actor.id) ||
    typeof actor.sessionId !== "string" ||
    actor.sessionId.length === 0 ||
    actor.sessionId.length > 512 ||
    !Number.isSafeInteger(actor.sessionVersion) ||
    actor.sessionVersion < 0 ||
    !Number.isSafeInteger(actor.permissionsVersion) ||
    actor.permissionsVersion < 0
  ) {
    fail(
      "INVALID_ADMIN_SESSION",
      "Valid Student Admin authorization required.",
      401,
    );
  }
  return {
    actor,
    tokenDigest: createHash("sha256")
      .update(token, "utf8")
      .digest(),
  };
}
function assertSameAuthorization(
  initial: AuthorizedPreview,
  latest: AuthorizedPreview,
): void {
  if (
    initial.actor.id !== latest.actor.id ||
    initial.actor.sessionId !==
      latest.actor.sessionId ||
    initial.actor.sessionVersion !==
      latest.actor.sessionVersion
  ) {
    fail(
      "SESSION_CHANGED",
      "Administrator session changed. Sign in again.",
      401,
    );
  }
  if (
    initial.actor.permissionsVersion !==
    latest.actor.permissionsVersion
  ) {
    fail(
      "PERMISSIONS_CHANGED",
      "Administrator permissions changed. Refresh and retry.",
      403,
    );
  }
  if (
    initial.tokenDigest.length !==
      latest.tokenDigest.length ||
    !timingSafeEqual(
      initial.tokenDigest,
      latest.tokenDigest,
    )
  ) {
    fail(
      "SESSION_CHANGED",
      "Administrator session changed. Sign in again.",
      401,
    );
  }
}
function validatePdf(
  pdf: PreviewPdf,
  revision: number,
): Buffer {
  if (!pdf || typeof pdf !== "object") {
    fail(
      "INVALID_PREVIEW_RESPONSE",
      "Certificate preview is unavailable.",
      503,
    );
  }
  const {
    mode,
    pdfTemplateVersion,
    pdfGenerationKey,
    pdfGeneratedAt,
    issueDate,
    pdfFormRevision,
    contentType,
    fileName,
    fileSize,
    sha256,
    bytes,
  } = pdf;
  if (
    mode !== "preview" ||
    pdfTemplateVersion !== CERTIFICATE_TEMPLATE_VERSION ||
    typeof pdfGenerationKey !== "string" || !HASH_PATTERN.test(pdfGenerationKey) ||
    !(pdfGeneratedAt instanceof Date) || !Number.isFinite(pdfGeneratedAt.getTime()) ||
    !(issueDate instanceof Date) || !Number.isFinite(issueDate.getTime()) ||
    issueDate.getTime() > pdfGeneratedAt.getTime() || pdfGeneratedAt.getTime() > Date.now() ||
    pdfFormRevision !== revision ||
    contentType !== "application/pdf" ||
    typeof fileName !== "string" ||
    !FILE_PATTERN.test(fileName) ||
    !Number.isSafeInteger(fileSize) ||
    fileSize < 16 ||
    fileSize >
      Math.min(CERTIFICATE_LIMITS.MAX_PDF_BYTES, 8 * 1024 * 1024) ||
    !Buffer.isBuffer(bytes) ||
    bytes.length !== fileSize ||
    typeof sha256 !== "string" ||
    !HASH_PATTERN.test(sha256)
  ) {
    fail(
      "PREVIEW_INTEGRITY_FAILED",
      "Certificate preview integrity verification failed.",
      409,
    );
  }
  const pdfHeader = bytes
    .subarray(0, 16)
    .toString("ascii");
  const pdfTrailer = bytes
    .subarray(-1024)
    .toString("latin1");
  if (
    !/^%PDF-(?:1\.[0-7]|2\.0)(?:\r\n|\r|\n)/.test(
      pdfHeader,
    ) ||
    !/%%EOF[\x09\x0a\x0c\x0d\x20]*$/.test(
      pdfTrailer,
    )
  ) {
    fail(
      "INVALID_PDF_FORMAT",
      "Certificate preview PDF format is invalid.",
      409,
    );
  }
  const expectedDigest = Buffer.from(
    sha256,
    "hex",
  );
  const actualDigest = createHash("sha256")
    .update(bytes)
    .digest();
  if (
    expectedDigest.length !==
      actualDigest.length ||
    !timingSafeEqual(
      expectedDigest,
      actualDigest,
    )
  ) {
    fail(
      "PREVIEW_HASH_MISMATCH",
      "Certificate preview integrity verification failed.",
      409,
    );
  }
  return bytes;
}
async function serve(
  request: NextRequest,
  head: boolean,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateRequest(request);
    const query = parseQuery(request);
    const initialAuthorization =
      await authorize(request);
    assertRequestActive(request);
    const pdf = await previewCertificate(
      request,
      query.studentId,
      query.revision,
    );
    const bytes = validatePdf(
      pdf,
      query.revision,
    );
    assertRequestActive(request);
    const latestAuthorization =
      await authorize(request);
    assertSameAuthorization(
      initialAuthorization,
      latestAuthorization,
    );
    assertRequestActive(request);
    const responseHeaders = headers(requestId);
    responseHeaders.set(
      "Content-Type",
      "application/pdf",
    );
    responseHeaders.set(
      "Content-Disposition",
      `inline; filename="${pdf.fileName}"`,
    );
    responseHeaders.set(
      "Content-Length",
      String(bytes.byteLength),
    );
    responseHeaders.set(
      "Accept-Ranges",
      "none",
    );
    return new NextResponse(
      head ? null : new Uint8Array(bytes),
      {
        status: 200,
        headers: responseHeaders,
      },
    );
  } catch (error: unknown) {
    return handleError(
      error,
      requestId,
      head,
    );
  }
}
export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  return serve(request, false);
}
export async function HEAD(
  request: NextRequest,
): Promise<NextResponse> {
  return serve(request, true);
}
export function OPTIONS(
  request: NextRequest,
): NextResponse {
  const requestId = randomUUID();
  try {
    validateOrigin(request);
    validateQueryLength(request);
    validateBodylessRequest(request);
    assertRequestActive(request);
    if (request.nextUrl.search) {
      parseQuery(request);
    }
    return new NextResponse(null, {
      status: 204,
      headers: headers(requestId),
    });
  } catch (error: unknown) {
    return handleError(
      error,
      requestId,
      false,
    );
  }
}
function methodNotAllowed(): NextResponse {
  return failure(
    randomUUID(),
    "METHOD_NOT_ALLOWED",
    "Method not allowed.",
    405,
  );
}
export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
