import "server-only";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  downloadStudentCertificate,
  CertificateServiceError,
} from "@/services/certificate.service";
import {
  CertificateStorageError,
} from "@/services/certificate-storage.service";
import {
  StudentAdminAuthError,
  assertStudentAdminRequestOrigin,
} from "@/lib/student-admin-auth";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken, getVerifiedStudentCertificateFromToken } from "@/lib/auth";
import { CERTIFICATE_LIMITS } from "@/models/Certificate";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const ALLOW = "GET, HEAD, OPTIONS";
const ID_PATTERN =
  /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const CLIENT_ERROR_STATUSES = new Set([
  400, 401, 403, 404, 405, 409, 410, 422, 423, 429,
]);
class DownloadError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "DownloadError";
  }
}
function fail(
  code: string,
  message: string,
  statusCode: number,
): never {
  throw new DownloadError(code, message, statusCode);
}
function headers(requestId: string): Headers {
  return new Headers({
    "Cache-Control":
      "private, no-store, no-cache, max-age=0, must-revalidate",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "Surrogate-Control": "no-store",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy":
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; sandbox",
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
    "X-Request-Id": requestId,
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=()",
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
  if (status === 503) {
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
      return "Invalid certificate download request.";
    case 401:
      return "Please sign in to download your certificate.";
    case 403:
      return "Certificate download is not authorized.";
    case 404:
      return "Certificate is not available.";
    case 405:
      return "Method not allowed.";
    case 409:
      return "Certificate verification is incomplete or requires review.";
    case 410:
      return "This certificate is no longer valid.";
    case 422:
      return "Certificate validation failed.";
    case 423:
      return "Certificate access is currently locked.";
    case 429:
      return "Too many requests. Please retry later.";
    default:
      return "Certificate download is currently unavailable.";
  }
}
function handleError(
  error: unknown,
  requestId: string,
  head: boolean,
): NextResponse {
  if (
    error instanceof DownloadError ||
    error instanceof CertificateServiceError ||
    error instanceof CertificateStorageError ||
    error instanceof StudentAdminAuthError
  ) {
    const status = error.statusCode;
    if (CLIENT_ERROR_STATUSES.has(status)) {
      return failure(
        requestId,
        error.code,
        publicErrorMessage(status),
        status,
        head,
      );
    }
    if (status === 503) {
      return failure(
        requestId,
        "DOWNLOAD_UNAVAILABLE",
        "Certificate service is temporarily unavailable.",
        503,
        head,
      );
    }
  }
  const name =
    error instanceof Error ? error.name : "UnknownError";
  const databaseCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error
      ? error.code
      : null;
  if (name === "VersionError") {
    return failure(
      requestId,
      "CERTIFICATE_CHANGED",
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
    /serverselection|network|connection|timeout/i.test(name) ||
    databaseCode === 50 ||
    databaseCode === 91 ||
    databaseCode === 11600 ||
    databaseCode === 11602;
  console.error("[STUDENT_CERTIFICATE_DOWNLOAD]", {
    requestId,
    name,
    unavailable,
  });
  return failure(
    requestId,
    unavailable ? "DOWNLOAD_UNAVAILABLE" : "DOWNLOAD_FAILED",
    unavailable
      ? "Certificate service is temporarily unavailable."
      : "Unable to download certificate. Please retry.",
    unavailable ? 503 : 500,
    head,
  );
}
function validateRequest(request: NextRequest): void {
  if (!["GET", "HEAD"].includes(request.method.toUpperCase())) {
    fail("METHOD_NOT_ALLOWED", "Method not allowed.", 405);
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site" || fetchSite === "same-site") {
    fail(
      "INVALID_ORIGIN",
      "Cross-origin certificate downloads are prohibited.",
      403,
    );
  }
  assertStudentAdminRequestOrigin(request);
  if (request.nextUrl.search) {
    fail(
      "INVALID_QUERY",
      "Query parameters are not supported.",
      400,
    );
  }
  if (request.headers.has("range") || request.headers.has("if-range")) {
    fail("UNSUPPORTED_RANGE", "Partial downloads are not supported.", 400);
  }
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") {
    fail("INVALID_ENCODING", "Unsupported request encoding.", 400);
  }
  const contentLength = request.headers.get("content-length");
  if (
    request.body !== null ||
    (contentLength !== null && contentLength !== "0") ||
    request.headers.has("transfer-encoding")
  ) {
    fail(
      "UNEXPECTED_REQUEST_BODY",
      "Download requests must not contain a request body.",
      400,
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
  if (!user || user.id !== payload.sub || user.role !== "student" || user.sessionType !== "student-dashboard" || payload.exp * 1000 <= Date.now()) {
    fail("INVALID_SESSION", "Your certificate session is no longer valid.", 401);
  }
  return user.id;
}
type DownloadedCertificate = Awaited<
  ReturnType<typeof downloadStudentCertificate>
>;
function validatePdf(pdf: DownloadedCertificate): Buffer {
  if (!pdf || typeof pdf !== "object") {
    fail(
      "INVALID_CERTIFICATE_RESPONSE",
      "Certificate information is unavailable.",
      503,
    );
  }
  const {
    certificateId,
    pdfFileName,
    pdfContentType,
    pdfFileSize,
    pdfSha256,
    bytes,
  } = pdf;
  if (
    typeof certificateId !== "string" ||
    !ID_PATTERN.test(certificateId) ||
    typeof pdfFileName !== "string" ||
    pdfFileName !== `${certificateId}.pdf` ||
    pdfContentType !== "application/pdf" ||
    !Number.isSafeInteger(pdfFileSize) ||
    pdfFileSize < 16 ||
    pdfFileSize > CERTIFICATE_LIMITS.MAX_PDF_BYTES ||
    !Buffer.isBuffer(bytes) ||
    bytes.length !== pdfFileSize ||
    typeof pdfSha256 !== "string" ||
    !HASH_PATTERN.test(pdfSha256)
  ) {
    fail(
      "PDF_INTEGRITY_FAILED",
      "Certificate integrity verification failed.",
      409,
    );
  }
  if (
    !/^%PDF-(?:1\.[0-7]|2\.0)(?:\r\n|\r|\n)/.test(
      bytes.subarray(0, 16).toString("ascii"),
    ) ||
    !/%%EOF[\x00\x09\x0a\x0c\x0d\x20]*$/.test(
      bytes.subarray(-1024).toString("latin1"),
    )
  ) {
    fail(
      "INVALID_PDF_FORMAT",
      "Certificate PDF format is invalid.",
      409,
    );
  }
  const expectedHash = Buffer.from(pdfSha256, "hex");
  const actualHash = createHash("sha256").update(bytes).digest();
  if (
    expectedHash.length !== actualHash.length ||
    !timingSafeEqual(actualHash, expectedHash)
  ) {
    fail(
      "PDF_HASH_MISMATCH",
      "Certificate integrity verification failed.",
      409,
    );
  }
  return Buffer.from(bytes);
}
async function serve(
  request: NextRequest,
  head: boolean,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateRequest(request);
    if (request.signal.aborted) {
      fail(
        "REQUEST_ABORTED",
        "Certificate request was interrupted.",
        400,
      );
    }
    const owner = await assertCertificateSession(request);
    const pdf = await downloadStudentCertificate(request);
    const bytes = validatePdf(pdf);
    if (pdf.mainStudentId !== owner || await assertCertificateSession(request) !== owner) {
      fail("DOWNLOAD_LOCKED", "Certificate ownership could not be verified.", 403);
    }
    if (request.signal.aborted) {
      fail(
        "REQUEST_ABORTED",
        "Certificate request was interrupted.",
        400,
      );
    }
    const responseHeaders = headers(requestId);
    responseHeaders.set("Content-Type", "application/pdf");
    responseHeaders.set(
      "Content-Disposition",
      `attachment; filename="${pdf.pdfFileName}"`,
    );
    responseHeaders.set(
      "Content-Length",
      String(bytes.byteLength),
    );
    responseHeaders.set("Accept-Ranges", "none");
    return new NextResponse(
      head ? null : new Uint8Array(bytes),
      {
        status: 200,
        headers: responseHeaders,
      },
    );
  } catch (error) {
    return handleError(error, requestId, head);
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
    const fetchSite = request.headers.get("sec-fetch-site");
    if (
      fetchSite === "cross-site" ||
      fetchSite === "same-site"
    ) {
      fail(
        "INVALID_ORIGIN",
        "Cross-origin requests are prohibited.",
        403,
      );
    }
    assertStudentAdminRequestOrigin(request);
    if (request.nextUrl.search) {
      fail(
        "INVALID_QUERY",
        "Query parameters are not supported.",
        400,
      );
    }
    return new NextResponse(null, {
      status: 204,
      headers: headers(requestId),
    });
  } catch (error) {
    return handleError(error, requestId, false);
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
