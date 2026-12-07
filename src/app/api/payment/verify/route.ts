import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

import connectDB from "@/lib/db";
import Student, { canStudentAccessDashboard, hasStudentVerifiedPayment } from "@/models/Student";
import Payment, { PAYMENT_PLAN_CONFIG, hasVerifiedPaymentEvidence, type IPayment } from "@/models/Payment";

import {
  AUTH_COOKIE_NAME,
  STUDENT_AUTH_COOKIE_NAME,
  verifyAccessToken,
} from "@/lib/auth";

import { verifyPayment } from "@/services/payment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const fetchCache = "force-no-store";
const MAX_BODY_BYTES = 16_384;
type PlanCode = keyof typeof PAYMENT_PLAN_CONFIG;

type UnknownRecord = Record<string, unknown>;

type VerificationInput = {
  internshipId: string;
  planCode: PlanCode;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
};

type AuthenticatedStudent = {
  userId: string;
};

class PaymentVerificationError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
  ) {
    super(message);
    this.name = "PaymentVerificationError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function asRecord(value: unknown): UnknownRecord | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  return value as UnknownRecord;
}

function text(
  value: unknown,
  maxLength = 250,
): string {
  if (typeof value !== "string") {
    return "";
  }

  const result = value.trim();

  if (
    result.length > maxLength ||
    result.includes("\u0000")
  ) {
    return "";
  }

  return result;
}

function statusOf(value: unknown): string {
  return text(value)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function validDate(value: unknown): Date | null {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const result =
    value instanceof Date
      ? new Date(value.getTime())
      : new Date(String(value));

  return Number.isFinite(result.getTime())
    ? result
    : null;
}

function objectId(value: unknown): string {
  const result = text(value, 24);

  return /^[a-f0-9]{24}$/i.test(result)
    ? result.toLowerCase()
    : "";
}

function normalizePlan(
  value: unknown,
): PlanCode | null {
  const normalized = text(value, 40)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  switch (normalized) {
    case "ONE_MONTH":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
      return "ONE_MONTH";

    case "THREE_MONTHS":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
      return "THREE_MONTHS";

    case "SIX_MONTHS":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
      return "SIX_MONTHS";

    default:
      return null;
  }
}

function ensure(
  condition: unknown,
  code: string,
  message: string,
  statusCode = 400,
): asserts condition {
  if (!condition) {
    throw new PaymentVerificationError(
      code,
      message,
      statusCode,
    );
  }
}

function responseHeaders(
  requestId: string,
): Headers {
  return new Headers({
    "Cache-Control":
      "private, no-store, no-cache, max-age=0, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    "X-Request-Id": requestId,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=()",
    Allow: "POST, OPTIONS",
    Vary: "Cookie, Origin",
  });
}

function json(
  requestId: string,
  body: UnknownRecord,
  status = 200,
): NextResponse {
  return NextResponse.json(
    {
      ...body,
      requestId,
    },
    {
      status,
      headers: responseHeaders(requestId),
    },
  );
}

function fail(
  requestId: string,
  code: string,
  message: string,
  status = 400,
): NextResponse {
  return json(
    requestId,
    {
      success: false,
      verified: false,
      canCreateAnotherOrder: false,
      code,
      message,
      reconciliationRequired: /RECONCILIATION|REVIEW_REQUIRED|CONFIRMATION_PENDING|MISMATCH/.test(code),
    },
    status,
  );
}

function handleError(
  error: unknown,
  requestId: string,
): NextResponse {
  if (
    error instanceof PaymentVerificationError
  ) {
    return fail(
      requestId,
      error.code,
      error.message,
      error.statusCode,
    );
  }

  console.error(
    "[PAYMENT_VERIFY]",
    {
      requestId,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
    },
  );

  return fail(
    requestId,
    "PAYMENT_VERIFICATION_INTERNAL_ERROR",
    "Payment verification is temporarily unavailable. If your account was debited, do not pay again. Refresh payment status or contact support.",
    500,
  );
}

function trustedOrigin(request: NextRequest): boolean {
  const origin = text(request.headers.get("origin"));
  const site = text(request.headers.get("sec-fetch-site")).toLowerCase();
  if (!origin || (site && site !== "same-origin")) {
    return false;
  }
  const trusted = new Set(["https://www.cncareers.me", "https://cncareers.me"]);
  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL, process.env.NEXT_PUBLIC_SITE_URL]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password) trusted.add(url.origin);
    } catch { continue; }
  }
  const local = new URL(request.url);
  if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(local.hostname)) trusted.add(local.origin);
  if (!trusted.has(origin) || (!site && origin !== local.origin)) {
    return false;
  }
  return true;
}

function validateRequest(
  request: NextRequest,
): void {
  ensure(
    trustedOrigin(request),
    "UNTRUSTED_ORIGIN",
    "Cross-origin payment verification is not allowed.",
    403,
  );

  const contentType = (
    request.headers.get("content-type") || ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();

  ensure(
    contentType === "application/json",
    "INVALID_CONTENT_TYPE",
    "Content-Type must be application/json.",
    415,
  );

  const encoding = (request.headers.get("content-encoding") || "identity").trim().toLowerCase();
  ensure(encoding === "identity", "UNSUPPORTED_CONTENT_ENCODING", "Compressed request bodies are not supported.", 415);

  const contentLength = request.headers.get(
    "content-length",
  );

  if (contentLength !== null) {
    ensure(
      /^\d+$/.test(contentLength),
      "INVALID_CONTENT_LENGTH",
      "Invalid request content length.",
    );

    ensure(
      Number(contentLength) <= MAX_BODY_BYTES,
      "REQUEST_TOO_LARGE",
      "Request body is too large.",
      413,
    );
  }
}

async function authenticate(
  request: NextRequest,
): Promise<AuthenticatedStudent> {
  ensure(request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME).length <= 1 && request.cookies.getAll(AUTH_COOKIE_NAME).length <= 1, "INVALID_SESSION", "Conflicting session cookies. Please log in again.", 401);
  const studentToken = request.cookies.get(
    STUDENT_AUTH_COOKIE_NAME,
  )?.value;

  const legacyToken = request.cookies.get(
    AUTH_COOKIE_NAME,
  )?.value;

  const token = studentToken || legacyToken;

  ensure(
    token && token.length <= 8192,
    "UNAUTHORIZED",
    "Please log in with your main student account.",
    401,
  );

  let claims: UnknownRecord | null = null;

  try {
    claims = asRecord(
      await verifyAccessToken(token),
    );
  } catch {
    throw new PaymentVerificationError(
      "INVALID_SESSION",
      "Your session is invalid or expired.",
      401,
    );
  }

  ensure(
    claims,
    "INVALID_SESSION",
    "Your session is invalid or expired.",
    401,
  );

  const userId = objectId(
    claims.userId,
  );

  const role = statusOf(claims.role);
  const sessionType = statusOf(
    claims.sessionType,
  );

  ensure(
    userId && role === "student",
    "INVALID_STUDENT_SESSION",
    "A valid student session is required.",
    401,
  );

  ensure(
    sessionType === "student",
    "INVALID_SESSION_TYPE",
    "Payment verification requires your main student account.",
    403,
  );

  return { userId };
}

async function parseRequest(
  request: NextRequest,
): Promise<VerificationInput> {
  ensure(
    request.body,
    "INVALID_BODY",
    "Payment verification data is required.",
  );

  const reader = request.body.getReader();

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) {
        break;
      }

      if (!result.value) {
        continue;
      }

      total += result.value.byteLength;

      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(
          () => undefined,
        );

        throw new PaymentVerificationError(
          "REQUEST_TOO_LARGE",
          "Request body is too large.",
          413,
        );
      }

      chunks.push(result.value);
    }
  } catch (error) {
    if (error instanceof PaymentVerificationError) throw error;
    throw new PaymentVerificationError("INVALID_BODY", "Unable to read payment verification data.", 400);
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);

  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let body: UnknownRecord | null = null;

  try {
    const decoder = new TextDecoder(
      "utf-8",
      {
        fatal: true,
      },
    );

    body = asRecord(
      JSON.parse(decoder.decode(bytes)),
    );
  } catch {
    throw new PaymentVerificationError(
      "INVALID_JSON",
      "Invalid JSON request body.",
    );
  }

  ensure(
    body,
    "INVALID_BODY",
    "Request body must be a valid JSON object.",
  );

  const allowedFields = new Set([
    "internshipId",
    "planCode",
    "razorpayOrderId",
    "razorpayPaymentId",
    "razorpaySignature",
  ]);

  ensure(
    Object.keys(body).every((key) =>
      allowedFields.has(key),
    ),
    "UNSUPPORTED_FIELDS",
    "Request contains unsupported fields.",
  );

  const internshipId = objectId(
    body.internshipId,
  );

  const planCode = normalizePlan(
    body.planCode,
  );

  const razorpayOrderId = text(
    body.razorpayOrderId,
    100,
  );

  const razorpayPaymentId = text(
    body.razorpayPaymentId,
    100,
  );

  const razorpaySignature = text(
    body.razorpaySignature,
    64,
  ).toLowerCase();

  ensure(
    internshipId,
    "INVALID_INTERNSHIP_ID",
    "A valid internship ID is required.",
  );

  ensure(
    planCode,
    "INVALID_PLAN",
    "A valid internship plan is required.",
  );

  ensure(
    /^order_[A-Za-z0-9]+$/.test(
      razorpayOrderId,
    ),
    "INVALID_ORDER_ID",
    "A valid Razorpay order ID is required.",
  );

  ensure(
    /^pay_[A-Za-z0-9]+$/.test(
      razorpayPaymentId,
    ),
    "INVALID_PAYMENT_ID",
    "A valid Razorpay payment ID is required.",
  );

  ensure(
    /^[a-f0-9]{64}$/.test(
      razorpaySignature,
    ),
    "INVALID_SIGNATURE_FORMAT",
    "A valid Razorpay signature is required.",
  );

  return {
    internshipId,
    planCode,
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
  };
}

async function loadStudent(userId: string): Promise<UnknownRecord> {
  const student = asRecord(await Student.findById(userId).maxTimeMS(8000).lean().exec());
  ensure(student, "STUDENT_NOT_FOUND", "Student account was not found.", 404);
  return student;
}

function assertAccount(student: UnknownRecord): void {
  ensure(student.isActive !== false && student.loginEnabled === true && student.emailVerified === true && student.credentialsGenerated === true, "STUDENT_ACCOUNT_DISABLED", "A valid student account is required.", 403);
  ensure(statusOf(student.adminApprovalStatus) === "approved" && statusOf(student.applicationStatus) === "approved" && /^[a-f0-9]{24}$/i.test(String(student.adminApprovedBy ?? "")) && (validDate(student.adminApprovedAt)?.getTime() ?? Infinity) <= Date.now(), "APPLICATION_NOT_APPROVED", "Payment requires valid Main Admin approval.", 403);
  ensure(student.accountLocked !== true || (validDate(student.lockedUntil)?.getTime() ?? Infinity) <= Date.now(), "STUDENT_ACCOUNT_LOCKED", "Your student account is locked.", 423);
}

async function loadLedger(orderId: string): Promise<UnknownRecord> {
  const records = await Payment.find({ orderId }).limit(2).maxTimeMS(8000).lean().exec();
  const ledger = records.length === 1 ? asRecord(records[0]) : null;
  ensure(ledger, "PAYMENT_ORDER_NOT_FOUND", "Payment order requires reconciliation. Do not pay again.", 409);
  return ledger;
}

function assertBinding(student: UnknownRecord, ledger: UnknownRecord, input: VerificationInput): void {
  const plan = PAYMENT_PLAN_CONFIG[input.planCode];
  ensure(text(student.studentId) && text(student.applicationId) && text(student.email) && text(ledger.studentId) === text(student.studentId) && text(ledger.applicationId) === text(student.applicationId) && text(ledger.email).toLowerCase() === text(student.email).toLowerCase(), "ORDER_OWNERSHIP_MISMATCH", "Payment order does not belong to this student.", 403);
  ensure(!ledger.checkoutClosure && !ledger.checkoutClosedAt, "CLOSED_CHECKOUT_RECONCILIATION_REQUIRED", "This checkout was closed. If debited, do not pay again. Contact support.", 409);
  ensure(text(student.razorpayOrderId) === input.razorpayOrderId && text(ledger.orderId) === input.razorpayOrderId, "ORDER_MISMATCH", "Payment order requires reconciliation. Do not pay again.", 409);
  ensure(normalizePlan(student.internshipPlanCode) === input.planCode && normalizePlan(ledger.planCode) === input.planCode && ledger.amount === plan.amount && ledger.planDurationDays === plan.durationDays && ledger.currency === "INR" && student.paymentAmount === plan.amount && student.paymentCurrency === "INR", "PLAN_MISMATCH", "Payment plan requires reconciliation. Do not pay again.", 409);
  ensure(!ledger.archivedAt && statusOf(ledger.status) !== "refunded" && statusOf(student.paymentStatus) !== "refunded", "PAYMENT_REVIEW_REQUIRED", "Payment requires administrative review.", 409);
  ensure(!text(ledger.paymentId) || text(ledger.paymentId) === input.razorpayPaymentId, "PAYMENT_ID_MISMATCH", "Payment requires administrative reconciliation. Do not pay again.", 409);
  const ledgerId = objectId(ledger.internshipId);
  const selectedId = objectId(student.internshipId);
  ensure(ledgerId === input.internshipId && selectedId === input.internshipId, "INTERNSHIP_MISMATCH", "Internship reference does not match the payment.", 409);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateRequest(request);
    const auth = await authenticate(request);
    const input = await parseRequest(request);
    await connectDB();
    const student = await loadStudent(auth.userId);
    const ledger = await loadLedger(input.razorpayOrderId);
    assertAccount(student);
    assertBinding(student, ledger, input);
    const result = await verifyPayment({ internshipId: input.internshipId, studentId: text(student.studentId), razorpayOrderId: input.razorpayOrderId, razorpayPaymentId: input.razorpayPaymentId, razorpaySignature: input.razorpaySignature });
    if (!result.success) {
      const processing = ["PAYMENT_NOT_CAPTURED", "RAZORPAY_ORDER_SETTLEMENT_PENDING"].includes(result.code);
      const reconciliationRequired = !processing && /RECONCILIATION|COMMIT_CONFIRMATION|REFUND|MISMATCH|CONFLICT|REVIEW_REQUIRED/.test(result.code);
      const status = processing ? 202 : Number.isInteger(result.status) && result.status >= 400 && result.status <= 599 ? result.status : 503;
      return json(requestId, { success: false, verified: false, code: result.code, message: result.message, processing, reconciliationRequired, retryable: processing || (status >= 500 && !reconciliationRequired), canCreateAnotherOrder: false }, status);
    }
    const [current, confirmed] = await Promise.all([loadStudent(auth.userId), loadLedger(input.razorpayOrderId)]);
    assertBinding(current, confirmed, input);
    ensure(current.paymentReconciliationRequired !== true && confirmed.reconciliationRequired !== true, "PAYMENT_CONFIRMATION_PENDING", "Payment requires reconciliation. Do not pay again.", 409);
    ensure(result.data.internshipId === input.internshipId && result.data.studentId === text(current.studentId) && result.data.razorpayOrderId === input.razorpayOrderId && result.data.razorpayPaymentId === input.razorpayPaymentId && result.data.amount === PAYMENT_PLAN_CONFIG[input.planCode].amount && result.data.currency === "INR" && result.data.reconciliationRequired === false, "PAYMENT_CONFIRMATION_PENDING", "Payment requires administrative reconciliation. Do not pay again.", 409);
    ensure(hasVerifiedPaymentEvidence(confirmed as unknown as IPayment) && hasStudentVerifiedPayment(current as Parameters<typeof hasStudentVerifiedPayment>[0]) && statusOf(current.paymentStatus) === "paid" && current.razorpayPaymentId === input.razorpayPaymentId && confirmed.paymentId === input.razorpayPaymentId && validDate(current.paymentVerifiedAt), "PAYMENT_CONFIRMATION_PENDING", "Payment requires administrative reconciliation. Do not pay again.", 409);
    const approval = statusOf(current.studentOpsApprovalStatus) || "pending";
    const dashboardActive = canStudentAccessDashboard(current as Parameters<typeof canStudentAccessDashboard>[0]);
    const plan = PAYMENT_PLAN_CONFIG[input.planCode];
    return json(requestId, { success: true, verified: true, reconciliationRequired: false, code: result.code, message: result.message, data: { ...result.data, verified: true, studentId: text(current.studentId), applicationId: text(current.applicationId), internshipId: objectId(current.internshipId), planCode: input.planCode, title: text(confirmed.internship), duration: plan.name, durationDays: plan.durationDays, durationMonths: plan.durationDays / 30, amount: plan.amount, amountInPaise: plan.amountInPaise, currency: "INR", studentOpsApprovalStatus: approval, dashboardStatus: dashboardActive ? "active" : "locked", dashboardLoginEnabled: dashboardActive, dashboardCredentialsGenerated: dashboardActive, checkoutLifecycleStatus: "verified", canCreateAnotherOrder: false, receiptEmailPending: !result.data.receiptEmailSent, manualReconciliationRequired: false, nextStep: dashboardActive ? "DASHBOARD" : "OPERATIONS_REVIEW" } });
  } catch (error) {
    return handleError(error, requestId);
  }
}

function methodNotAllowed(): NextResponse {
  return fail(
    randomUUID(),
    "METHOD_NOT_ALLOWED",
    "This HTTP method is not supported.",
    405,
  );
}

export async function GET(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PUT(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PATCH(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function HEAD(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 405,
    headers: responseHeaders(
      randomUUID(),
    ),
  });
}

export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  if (request.headers.has("origin") && !trustedOrigin(request)) return fail(randomUUID(), "UNTRUSTED_ORIGIN", "Cross-origin payment verification is not allowed.", 403);
  return new NextResponse(null, {
    status: 204,
    headers: responseHeaders(
      randomUUID(),
    ),
  });
}