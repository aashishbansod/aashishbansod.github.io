import "server-only";

import {
  createHash,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import {
  CertificateEmailError,
  processCertificateEmailQueue,
} from "@/services/certificate-email.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const maxDuration = 120;

const ALLOW = "GET, OPTIONS";

const MIN_SECRET_LENGTH = 32;
const MAX_SECRET_LENGTH = 2048;
const MAX_AUTHORIZATION_LENGTH = MAX_SECRET_LENGTH + 7;

const QUEUE_STATUSES = [
  "idle",
  "sent",
  "retry",
  "cancelled",
  "uncertain",
] as const;

type QueueStatus = (typeof QUEUE_STATUSES)[number];

type QueueResult = {
  processed: number;
  recovered: number;
  status: QueueStatus;
};

type ResponseBody = Record<string, unknown>;

const DELIVERY_POLICY = Object.freeze({
  eligibilityPolicyVersion: 3,
  evidenceVersion: 4,
  requiredProgressPercentage: 100,
  verifiedPaymentRequired: true,
  completedInternshipDurationRequired: true,
  mandatoryProjectRequired: true,
  weeklyAssessmentCompletionRequired: true,
  weeklyAssessmentPassingRequired: false,
  weeklyAssessmentResultMode: "score-only",
  mainAdminApprovalRequired: true,
  verifiedStudentFormRequired: true,
  issuedCertificateRequired: true,
  verifiedRecipientRequired: true,
  verifiedPdfRequired: true,
  cleanPdfSecurityScanRequired: true,
  currentPdfRevisionRequired: true,
  automaticCertificateIssuance: false,
  automaticPdfGeneration: false,
  automaticPdfGenerationAfterFormVerification: true,
  cronGeneratesPdf: false,
  certificateTemplateVersions: [3, 4],
  mainAdminCompletionApprovalRequired: true,
  automaticEmailDelivery: true,
  automaticUncertainDeliveryRetry: false,
  maximumJobsPerInvocation: 1,
  currency: "INR",
  supportedPlans: [
    {
      code: "ONE_MONTH",
      durationMonths: 1,
      durationDays: 30,
      requiredWeeklyAssessments: 4,
      amountRupees: 499,
      amountPaise: 49900,
    },
    {
      code: "THREE_MONTHS",
      durationMonths: 3,
      durationDays: 90,
      requiredWeeklyAssessments: 12,
      amountRupees: 999,
      amountPaise: 99900,
    },
    {
      code: "SIX_MONTHS",
      durationMonths: 6,
      durationDays: 180,
      requiredWeeklyAssessments: 25,
      amountRupees: 1699,
      amountPaise: 169900,
    },
  ],
});

function headers(
  requestId: string,
  status = 200,
): Headers {
  const result = new Headers({
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "Surrogate-Control": "no-store",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Authorization, Origin, Sec-Fetch-Site",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy":
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=()",
    "X-Request-Id": requestId,
    Allow: ALLOW,
  });

  if (status === 401) {
    result.set(
      "WWW-Authenticate",
      'Bearer realm="certificate-email-cron"',
    );
  }

  if (status === 503 || status === 429) {
    result.set("Retry-After", "60");
  }

  return result;
}

function response(
  requestId: string,
  body: ResponseBody,
  status = 200,
): NextResponse {
  return NextResponse.json(
    {
      ...body,
      requestId,
      generatedAt: new Date().toISOString(),
    },
    {
      status,
      headers: headers(requestId, status),
    },
  );
}

function failure(
  requestId: string,
  code: string,
  message: string,
  status: number,
  extra: ResponseBody = {},
): NextResponse {
  return response(
    requestId,
    {
      ...extra,
      success: false,
      code,
      message,
      retryable: status === 429 || status === 503,
    },
    status,
  );
}

function getCronSecret(): string | null {
  const secret = process.env.CRON_SECRET;

  if (
    typeof secret !== "string" ||
    secret.length < MIN_SECRET_LENGTH ||
    secret.length > MAX_SECRET_LENGTH ||
    !/^[\x21-\x7e]+$/.test(secret) ||
    secret.includes(",")
  ) {
    return null;
  }

  return secret;
}

function authorized(
  request: NextRequest,
  secret: string,
): boolean {
  const supplied = request.headers.get("authorization");

  if (
    typeof supplied !== "string" ||
    supplied.length < MIN_SECRET_LENGTH + 7 ||
    supplied.length > MAX_AUTHORIZATION_LENGTH ||
    !/^Bearer [\x21-\x7e]+$/.test(supplied) ||
    supplied.includes(",")
  ) {
    return false;
  }

  const expectedDigest = createHash("sha256")
    .update(`Bearer ${secret}`, "utf8")
    .digest();

  const suppliedDigest = createHash("sha256")
    .update(supplied, "utf8")
    .digest();

  return (
    expectedDigest.length === suppliedDigest.length &&
    timingSafeEqual(expectedDigest, suppliedDigest)
  );
}

function isServerRequest(request: NextRequest): boolean {
  if (
    request.headers.has("origin") ||
    request.headers.has("access-control-request-method") ||
    request.headers.has("access-control-request-headers") ||
    request.headers.has("sec-fetch-user")
  ) {
    return false;
  }

  const fetchSite = request.headers.get("sec-fetch-site");

  if (
    fetchSite !== null &&
    fetchSite !== "none"
  ) {
    return false;
  }

  return true;
}

function validRequest(request: NextRequest): boolean {
  if (request.method.toUpperCase() !== "GET") {
    return false;
  }

  if (
    request.nextUrl.search ||
    !isServerRequest(request) ||
    request.headers.has("cookie") ||
    request.headers.has("range") ||
    request.headers.has("transfer-encoding") ||
    request.body !== null
  ) {
    return false;
  }

  const contentLength = request.headers.get("content-length");

  if (
    contentLength !== null &&
    contentLength !== "0"
  ) {
    return false;
  }

  const contentEncoding = request.headers.get("content-encoding");

  if (
    contentEncoding !== null &&
    contentEncoding.toLowerCase() !== "identity"
  ) {
    return false;
  }

  return !request.signal.aborted;
}

function isQueueStatus(
  value: unknown,
): value is QueueStatus {
  return (
    typeof value === "string" &&
    (QUEUE_STATUSES as readonly string[]).includes(value)
  );
}

function isNonNegativeInteger(
  value: unknown,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function validateQueueResult(value: unknown): QueueResult {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error("InvalidQueueResult");
  }

  const result = value as Record<string, unknown>;

  const { status, processed, recovered } = result;

  if (
    !isQueueStatus(status) ||
    !isNonNegativeInteger(processed) ||
    !isNonNegativeInteger(recovered)
  ) {
    throw new Error("InvalidQueueResult");
  }

  if (
    processed > 1 ||
    (status === "idle" && processed !== 0) ||
    (status !== "idle" && processed !== 1)
  ) {
    throw new Error("InvalidQueueProcessingState");
  }

  return {
    status,
    processed,
    recovered,
  };
}

function processingTime(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

function logFailure(
  requestId: string,
  code: string,
  error?: unknown,
): void {
  console.error("[CERTIFICATE_EMAIL_CRON]", {
    requestId,
    code,
    ...(error instanceof Error
      ? { name: error.name }
      : {}),
  });
}

function logReviewRequired(
  requestId: string,
  result: QueueResult,
): void {
  console.warn("[CERTIFICATE_EMAIL_CRON]", {
    requestId,
    code: "DELIVERY_REVIEW_REQUIRED",
    status: result.status,
    processed: result.processed,
    recovered: result.recovered,
  });
}

function handleError(
  error: unknown,
  requestId: string,
  startedAt: number,
): NextResponse {
  const elapsed = processingTime(startedAt);

  if (error instanceof CertificateEmailError) {
    if (error.statusCode === 401) {
      return failure(
        requestId,
        "UNAUTHORIZED",
        "Unauthorized request.",
        401,
      );
    }

    if (error.statusCode === 403) {
      return failure(
        requestId,
        "FORBIDDEN",
        "Certificate delivery request is not authorized.",
        403,
      );
    }

    if (error.statusCode === 405) {
      return failure(
        requestId,
        "METHOD_NOT_ALLOWED",
        "Method not allowed.",
        405,
      );
    }

    if (error.statusCode === 429) {
      return failure(
        requestId,
        "QUEUE_RATE_LIMITED",
        "Certificate delivery service is temporarily rate limited.",
        429,
        {
          processingTimeMs: elapsed,
        },
      );
    }
  }

  logFailure(
    requestId,
    "QUEUE_PROCESSING_FAILED",
    error,
  );

  return failure(
    requestId,
    "QUEUE_PROCESSING_FAILED",
    "Certificate delivery queue could not be processed.",
    503,
    {
      processingTimeMs: elapsed,
      processingOutcomeKnown: false,
      manualReviewRequired: true,
      automaticUncertainDeliveryRetry: false,
    },
  );
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  const startedAt = performance.now();

  const secret = getCronSecret();

  if (!secret) {
    logFailure(
      requestId,
      "CRON_CONFIGURATION_INVALID",
    );

    return failure(
      requestId,
      "SERVICE_UNAVAILABLE",
      "Certificate delivery service is unavailable.",
      503,
    );
  }

  if (!authorized(request, secret)) {
    return failure(
      requestId,
      "UNAUTHORIZED",
      "Unauthorized request.",
      401,
    );
  }

  if (!validRequest(request)) {
    return failure(
      requestId,
      "INVALID_REQUEST",
      "Invalid cron request.",
      400,
    );
  }

  try {
    if (request.signal.aborted) {
      return failure(requestId, "REQUEST_ABORTED", "Cron request was aborted before processing.", 400);
    }

    const rawResult = await processCertificateEmailQueue(
      request,
    );

    const result = validateQueueResult(rawResult);

    const deliveryAccepted = result.status === "sent";
    const retryRequested = result.status === "retry";
    const deliveryCancelled = result.status === "cancelled";
    const deliveryUncertain = result.status === "uncertain";
    const queueIdle = result.status === "idle";

    const manualReviewRequired =
      deliveryUncertain ||
      deliveryCancelled ||
      result.recovered > 0;

    if (manualReviewRequired) {
      logReviewRequired(requestId, result);
    }

    return response(requestId, {
      success: true,
      processed: result.processed,
      recovered: result.recovered,
      status: result.status,
      deliveryAccepted,
      deliveryConfirmed: false,
      retryRequested,
      retryScheduled: null,
      retryScheduleVerified: false,
      retryRequiresQueueEligibility: true,
      recoveredDeliveriesRequireReconciliation: result.recovered > 0,
      deliveryCancelled,
      deliveryUncertain,
      manualReviewRequired,
      queueIdle,
      processingOutcomeKnown: !deliveryUncertain && result.recovered === 0,
      providerAcceptanceConfirmed: deliveryAccepted,
      deliveryVerificationRequired: deliveryAccepted || deliveryUncertain || result.recovered > 0,
      processingTimeMs: processingTime(startedAt),
      policy: DELIVERY_POLICY,
    });
  } catch (error: unknown) {
    return handleError(
      error,
      requestId,
      startedAt,
    );
  }
}

export function OPTIONS(
  request: NextRequest,
): NextResponse {
  const requestId = randomUUID();

  if (
    request.method.toUpperCase() !== "OPTIONS" ||
    !isServerRequest(request) ||
    request.nextUrl.search ||
    request.body !== null ||
    request.headers.has("cookie") ||
    request.headers.has("range") ||
    request.headers.has("transfer-encoding") ||
    ![null, "0"].includes(request.headers.get("content-length")) ||
    ![null, "identity"].includes(request.headers.get("content-encoding")?.toLowerCase() ?? null) ||
    request.signal.aborted
  ) {
    return failure(
      requestId,
      "INVALID_REQUEST",
      "Invalid cron request.",
      400,
    );
  }

  return new NextResponse(null, {
    status: 204,
    headers: headers(requestId, 204),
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

export function HEAD(): NextResponse {
  return new NextResponse(null, {
    status: 405,
    headers: headers(randomUUID(), 405),
  });
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;