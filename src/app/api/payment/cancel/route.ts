import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import Student from "@/models/Student";
import Payment, { hasClosedUnpaidCheckoutEvidence } from "@/models/Payment";
import { reconcileUnpaidCheckout } from "@/services/payment.service";
import { abandonInternshipSelection } from "@/services/student.service";
import { AUTH_COOKIE_NAME, STUDENT_AUTH_COOKIE_NAME, verifyAccessToken } from "@/lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const MAX_BODY_BYTES = 16384;
type PlainRecord = Record<string, unknown>;
type StudentRecord = PlainRecord & { _id: mongoose.Types.ObjectId };
type AuthenticatedStudent = { userId: string };
type SelectionWindow = { startedAt: Date; deadlineAt: Date };
type CreateOrderInput = { orderId: string; checkoutRevision: number };
class PaymentOrderError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details: PlainRecord;
  constructor(
    code: string,
    message: string,
    statusCode = 400,
    details: PlainRecord = {},
  ) {
    super(message);
    this.name = "PaymentOrderError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}
function fail(
  code: string,
  message: string,
  statusCode = 400,
  details: PlainRecord = {},
): never {
  throw new PaymentOrderError(
    code,
    message,
    statusCode,
    details,
  );
}
function cleanString(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}
function normalizeStatus(value: unknown): string {
  return cleanString(value)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}
function normalizeEmail(value: unknown): string {
  return cleanString(value).toLowerCase();
}
function asRecord(value: unknown): PlainRecord | null {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }
  return value as PlainRecord;
}
function toNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (
    typeof value === "string" &&
    value.trim() !== ""
  ) {
    const parsed = Number(value);
    return Number.isFinite(parsed)
      ? parsed
      : null;
  }
  return null;
}
function toDate(value: unknown): Date | null {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }
  if (
    !(value instanceof Date) &&
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }
  const date =
    value instanceof Date
      ? new Date(value.getTime())
      : new Date(value);
  return Number.isFinite(date.getTime())
    ? date
    : null;
}
function isHistoricalDate(
  value: unknown,
  now = Date.now(),
): boolean {
  const date = toDate(value);
  return Boolean(
    date &&
      date.getTime() > 0 &&
      date.getTime() <= now,
  );
}
function isObjectId(value: string): boolean {
  return /^[a-f\d]{24}$/i.test(value);
}
function isOrderId(value: string): boolean {
  return /^order_[A-Za-z0-9]{1,100}$/.test(value);
}
function isEmail(value: string): boolean {
  return (
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}
function getStudentModel(): mongoose.Model<StudentRecord> {
  return Student as unknown as mongoose.Model<StudentRecord>;
}
function responseHeaders(
  requestId: string,
): Record<string, string> {
  return {
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=()",
    "X-Request-Id": requestId,
    Vary: "Cookie, Origin",
  };
}
function jsonResponse(
  body: PlainRecord,
  status: number,
  requestId: string,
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
function errorResponse(
  error: unknown,
  requestId: string,
): NextResponse {
  if (error instanceof PaymentOrderError) {
    return jsonResponse(
      {
        success: false,
        code: error.code,
        message: error.message,
        ...error.details,
      },
      error.statusCode,
      requestId,
    );
  }
  console.error("[PAYMENT_CANCEL]", {
    requestId,
    errorName:
      error instanceof Error
        ? error.name
        : "UnknownError",
  });
  return jsonResponse(
    {
      success: false,
      code: "PAYMENT_CANCEL_INTERNAL_ERROR",
      message:
        "Unable to cancel checkout safely. Refresh payment status or contact support.",
    },
    500,
    requestId,
  );
}
function assertTrustedOrigin(request: NextRequest): void {
  const origin = cleanString(request.headers.get("origin"));
  const site = cleanString(request.headers.get("sec-fetch-site")).toLowerCase();
  if (!origin || (site && site !== "same-origin")) {
    fail("UNTRUSTED_ORIGIN", "A same-origin payment request is required.", 403);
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
    fail("UNTRUSTED_ORIGIN", "Request origin could not be verified.", 403);
  }
}
async function authenticateStudent(
  request: NextRequest,
): Promise<AuthenticatedStudent> {
  if (request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME).length > 1 || request.cookies.getAll(AUTH_COOKIE_NAME).length > 1) {
    fail("INVALID_SESSION", "Conflicting session cookies. Please log in again.", 401);
  }
  const studentToken = cleanString(
    request.cookies.get(
      STUDENT_AUTH_COOKIE_NAME,
    )?.value,
  );
  const fallbackToken = cleanString(
    request.cookies.get(
      AUTH_COOKIE_NAME,
    )?.value,
  );
  const token = studentToken || fallbackToken;
  if (!token || token.length > 8192) {
    fail(
      "UNAUTHORIZED",
      "Please log in to continue.",
      401,
    );
  }
  try {
    const payload = await verifyAccessToken(token);
    if (!payload) {
      fail(
        "INVALID_SESSION",
        "Your session is invalid or expired.",
        401,
      );
    }
    const userId = cleanString(payload.userId);
    const role = normalizeStatus(payload.role);
    const sessionType = normalizeStatus(
      payload.sessionType,
    );
    if (
      !isObjectId(userId) ||
      role !== "student" ||
      (
        sessionType !== "student"
      )
    ) {
      fail(
        "INVALID_STUDENT_SESSION",
        "A valid student portal session is required.",
        401,
      );
    }
    return { userId };
  } catch (error) {
    if (error instanceof PaymentOrderError) {
      throw error;
    }
    fail(
      "INVALID_SESSION",
      "Your session is invalid or expired.",
      401,
    );
  }
}
async function readRequestBody(
  request: NextRequest,
): Promise<CreateOrderInput> {
  const contentType = cleanString(
    request.headers.get("content-type"),
  )
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    fail(
      "UNSUPPORTED_CONTENT_TYPE",
      "Send payment requests as application/json.",
      415,
    );
  }
  const contentEncoding = cleanString(
    request.headers.get("content-encoding"),
  ).toLowerCase();
  if (
    contentEncoding &&
    contentEncoding !== "identity"
  ) {
    fail(
      "UNSUPPORTED_CONTENT_ENCODING",
      "Compressed request bodies are not supported.",
      415,
    );
  }
  const declaredLength = request.headers.get(
    "content-length",
  );
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) fail("INVALID_CONTENT_LENGTH", "Invalid request content length.", 400);
    const length = Number(declaredLength);
    if (
      !Number.isSafeInteger(length) ||
      length < 0
    ) {
      fail(
        "INVALID_CONTENT_LENGTH",
        "Invalid request content length.",
        400,
      );
    }
    if (length > MAX_BODY_BYTES) {
      fail(
        "REQUEST_TOO_LARGE",
        "Request body is too large.",
        413,
      );
    }
  }
  if (!request.body) {
    fail(
      "INVALID_REQUEST_BODY",
      "A JSON request body is required.",
      400,
    );
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });
  let totalBytes = 0;
  let bodyText = "";
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) {
        break;
      }
      if (!result.value) {
        continue;
      }
      totalBytes += result.value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        fail(
          "REQUEST_TOO_LARGE",
          "Request body is too large.",
          413,
        );
      }
      bodyText += decoder.decode(result.value, {
        stream: true,
      });
    }
    bodyText += decoder.decode();
  } catch (error) {
    if (error instanceof PaymentOrderError) {
      throw error;
    }
    fail(
      "INVALID_REQUEST_BODY",
      "Unable to read the request body.",
      400,
    );
  } finally {
    reader.releaseLock();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    fail(
      "INVALID_JSON",
      "Invalid JSON request body.",
      400,
    );
  }
  const record = asRecord(parsed);
  if (!record) {
    fail(
      "INVALID_REQUEST_BODY",
      "Request body must be a JSON object.",
      400,
    );
  }
  if (Object.keys(record).some(key => !["orderId", "checkoutRevision"].includes(key))) fail("UNSUPPORTED_REQUEST_FIELDS", "Unsupported cancellation fields.", 400);
  const orderId = cleanString(record.orderId);
  const checkoutRevision = record.checkoutRevision;
  if (!isOrderId(orderId) || typeof checkoutRevision !== "number" || !Number.isSafeInteger(checkoutRevision) || checkoutRevision < 0) fail("INVALID_CHECKOUT", "A valid order ID and checkout revision are required.", 400);
  return { orderId, checkoutRevision };
}
function assertStudentAccount(
  student: StudentRecord,
  now = Date.now(),
): void {
  if (student.loginEnabled !== true || student.isActive === false || student.credentialsGenerated !== true || student.journeyExpired === true || Boolean(student.initialCredentialsRevokedAt)) {
    fail(
      "STUDENT_ACCOUNT_DISABLED",
      "Your student account is disabled.",
      403,
    );
  }
  if (student.accountLocked === true) {
    const lockedUntil = toDate(
      student.lockedUntil,
    );
    if (
      !lockedUntil ||
      lockedUntil.getTime() > now
    ) {
      fail(
        "STUDENT_ACCOUNT_LOCKED",
        "Your student account is locked.",
        423,
      );
    }
  }
  if (student.emailVerified !== true) {
    fail(
      "EMAIL_NOT_VERIFIED",
      "Verify your email before payment.",
      403,
    );
  }
  if (!isEmail(normalizeEmail(student.email))) {
    fail(
      "INVALID_STUDENT_EMAIL",
      "Your student email requires correction.",
      409,
    );
  }
  if (
    !cleanString(student.studentId) ||
    !cleanString(student.applicationId) ||
    !cleanString(student.fullName)
  ) {
    fail(
      "INCOMPLETE_STUDENT_PROFILE",
      "Your student profile is incomplete.",
      409,
    );
  }
}
function assertMainAdminApproval(
  student: StudentRecord,
  now = Date.now(),
): void {
  const approval = normalizeStatus(
    student.adminApprovalStatus,
  );
  const applicationStatus = normalizeStatus(
    student.applicationStatus,
  );
  if (
    approval !== "approved" ||
    applicationStatus !== "approved" ||
    !isObjectId(String(student.adminApprovedBy ?? "")) ||
    !isHistoricalDate(
      student.adminApprovedAt,
      now,
    ) ||
    [
      "rejected",
      "cancelled",
      "canceled",
      "withdrawn",
      "suspended",
      "revoked",
      "pending",
    ].includes(applicationStatus)
  ) {
    fail(
      "APPLICATION_NOT_APPROVED",
      "Your application requires valid Main Admin approval.",
      403,
    );
  }
}
function assertAssessmentPassed(
  student: StudentRecord,
): void {
  const assessmentStatus = normalizeStatus(
    student.assessmentStatus,
  );
  const resultStatus = normalizeStatus(
    student.resultStatus,
  );
  if (
    assessmentStatus !== "passed" ||
    resultStatus !== "passed"
  ) {
    fail(
      "ASSESSMENT_NOT_PASSED",
      "Your assessment result must be confirmed as passed.",
      403,
    );
  }
  const score = toNumber(student.assessmentScore);
  const passingScore =
    toNumber(student.assessmentPassingScore) ?? 36;
  if (
    score === null ||
    score < 0 ||
    score > 90 ||
    !Number.isInteger(score) ||
    passingScore !== 36 ||
    score < passingScore
  ) {
    fail(
      "ASSESSMENT_SCORE_NOT_ELIGIBLE",
      "Your assessment score does not satisfy the passing requirement.",
      403,
    );
  }
  if (
    student.internshipApplicationAllowed !== true
  ) {
    fail(
      "INTERNSHIP_SELECTION_NOT_ALLOWED",
      "Internship selection is not enabled for your account.",
      403,
    );
  }
}
function assertPaymentEligibility(
  student: StudentRecord,
): void {
  const paymentStatus = normalizeStatus(
    student.paymentStatus,
  );
  if (
    [
      "paid",
      "success",
      "captured",
      "completed",
    ].includes(paymentStatus)
  ) {
    fail(
      "PAYMENT_ALREADY_COMPLETED",
      "Your internship payment is already completed.",
      409,
    );
  }
  if (paymentStatus === "refunded") {
    fail(
      "PAYMENT_REFUNDED",
      "The previous payment was refunded. Contact support.",
      409,
    );
  }
  if (
    student.paymentReconciliationRequired === true ||
    student.reconciliationRequired === true ||
    cleanString(student.razorpayPaymentId) ||
      cleanString(student.paymentId) ||
      toDate(student.paymentRefundedAt) ||
      normalizeStatus(student.checkoutLifecycleStatus) === "reconciliation-required" ||
    toDate(student.paymentVerifiedAt) ||
    toDate(student.paymentCompletedAt) ||
    (toNumber(student.paymentRefundAmount) ?? 0) > 0
  ) {
    fail(
      "PAYMENT_RECONCILIATION_REQUIRED",
      "Existing payment evidence requires reconciliation.",
      409,
      {
        reconciliationRequired: true,
      },
    );
  }
  if (
    ![
      "unpaid",
      "pending",
      "failed",
      "expired",
    ].includes(paymentStatus)
  ) {
    fail(
      "INVALID_PAYMENT_STATE",
      "Your payment state is not eligible for checkout.",
      409,
    );
  }
  if (
    !["selected", "payment-pending"].includes(normalizeStatus(student.internshipStatus))
  ) {
    fail(
      "PAYMENT_NOT_READY",
      "Your internship selection is not ready for payment.",
      409,
    );
  }
  const operationsApproval = normalizeStatus(
    student.studentOpsApprovalStatus,
  );
  const operationsStatus = normalizeStatus(
    student.studentOpsStatus,
  );
  const dashboardStatus = normalizeStatus(
    student.dashboardStatus,
  );
  if (
    ["approved", "rejected"].includes(
      operationsApproval,
    ) ||
    [
      "approved",
      "active",
      "suspended",
      "completed",
      "expired",
    ].includes(operationsStatus) ||
    [
      "active",
      "suspended",
      "completed",
    ].includes(dashboardStatus) ||
    student.dashboardLoginEnabled === true ||
    student.dashboardCredentialsGenerated === true
  ) {
    fail(
      "INVALID_INTERNSHIP_LIFECYCLE_STATE",
      "Your internship account requires administrative review.",
      409,
    );
  }
}
function getSelectionWindow(
  student: StudentRecord,
  now = Date.now(),
): SelectionWindow {
  const startedAt = toDate(
    student.internshipSelectionWindowStartedAt,
  );
  const deadlineAt = toDate(
    student.internshipSelectionDeadlineAt,
  );
  if (
    !startedAt ||
    !deadlineAt ||
    startedAt.getTime() > now ||
    deadlineAt.getTime() <= startedAt.getTime() ||
    deadlineAt.getTime() - startedAt.getTime() !==
      259200000 ||
    toDate(student.resultDeclaredAt)?.getTime() !== startedAt.getTime()
  ) {
    fail(
      "SELECTION_SESSION_NOT_INITIALIZED",
      "Your internship selection window is invalid. Contact support.",
      409,
    );
  }
  if (
    student.internshipSelectionWindowOpen === false ||
      student.internshipSelectionWindowExpired === true ||
    toDate(student.internshipSelectionExpiredAt) ||
    deadlineAt.getTime() <= now
  ) {
    fail(
      "INTERNSHIP_SELECTION_WINDOW_EXPIRED",
      "Your 72-hour internship selection window has expired.",
      409,
      {
        selectionWindowExpired: true,
        selectionWindowExpiresAt:
          deadlineAt.toISOString(),
      },
    );
  }
  return {
    startedAt,
    deadlineAt,
  };
}
async function loadStudent(
  userId: string,
): Promise<StudentRecord> {
  const student = await getStudentModel()
    .findById(userId)
    .maxTimeMS(8000)
    .lean()
    .exec();
  if (!student) {
    fail(
      "STUDENT_NOT_FOUND",
      "Student account was not found.",
      404,
    );
  }
  return student as unknown as StudentRecord;
}
export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertTrustedOrigin(request);
    const auth = await authenticateStudent(request);
    const input = await readRequestBody(request);
    await connectDB();
    const student = await loadStudent(auth.userId);
    assertStudentAccount(student);
    assertMainAdminApproval(student);
    assertAssessmentPassed(student);
    assertPaymentEligibility(student);
    const selection = getSelectionWindow(student);
    const studentId = cleanString(student.studentId);
    const locks = getStudentModel().db.collection<{ _id: string; token: string; createdAt: Date }>("payment_order_reservations");
    const token = randomUUID();
    try {
      await locks.insertOne({ _id: studentId, token, createdAt: new Date() });
    } catch (error) {
      if (asRecord(error)?.code === 11000) fail("PAYMENT_ORDER_CREATION_IN_PROGRESS", "Checkout is being processed. Refresh before retrying.", 409);
      throw error;
    }
    try {
      const current = await loadStudent(auth.userId);
      assertStudentAccount(current);
      assertMainAdminApproval(current);
      assertAssessmentPassed(current);
      assertPaymentEligibility(current);
      getSelectionWindow(current);
      if (cleanString(current.razorpayOrderId) !== input.orderId || (current.checkoutRevision ?? 0) !== input.checkoutRevision) fail("STALE_CHECKOUT", "Checkout changed. Refresh payment status.", 409);
      const reconciled = await reconcileUnpaidCheckout({ studentId, orderId: input.orderId, checkoutRevision: input.checkoutRevision, reservationToken: token });
      if (!reconciled.success) fail(reconciled.code, reconciled.message, reconciled.status, { canSelectAnotherPlan: false, gatewayOrderCancelled: false });
      const records = await Payment.find({ orderId: input.orderId }).limit(2).maxTimeMS(8000).lean().exec();
      const ledger = records[0];
      if (records.length !== 1 || !ledger || ledger.studentId !== studentId || ledger.applicationId !== cleanString(current.applicationId) || ledger.internshipId !== cleanString(current.internshipId) || !hasClosedUnpaidCheckoutEvidence(ledger)) fail("CHECKOUT_CLOSURE_UNCONFIRMED", "Checkout closure could not be verified.", 409, { canSelectAnotherPlan: false, gatewayOrderCancelled: false });
      const result = await abandonInternshipSelection({ studentId });
      if (!result.success) fail(result.code || "SELECTION_RELEASE_FAILED", "Selection could not be safely released. Refresh payment status.", 409);
      return jsonResponse({ success: true, code: "INTERNSHIP_SELECTION_RELEASED", message: "Select a plan within your original deadline.", data: { orderId: input.orderId, selectionReleased: true, gatewayOrderCancelled: false, paymentVerified: false, selectionDeadlineAt: selection.deadlineAt.toISOString(), selectionRemainingSeconds: Math.max(0, Math.ceil((selection.deadlineAt.getTime() - Date.now()) / 1000)), canSelectAnotherPlan: selection.deadlineAt.getTime() > Date.now() } }, 200, requestId);
    } finally {
      await locks.deleteOne({ _id: studentId, token }).catch(() => { console.error("[PAYMENT_CANCEL] Reservation cleanup requires review.", { requestId }); });
    }
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
function methodNotAllowed(): NextResponse {
  const requestId = randomUUID();
  const response = jsonResponse(
    {
      success: false,
      code: "METHOD_NOT_ALLOWED",
      message: "Only POST is supported.",
    },
    405,
    requestId,
  );
  response.headers.set(
    "Allow",
    "POST, OPTIONS",
  );
  return response;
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
    headers: {
      ...responseHeaders(randomUUID()),
      Allow: "POST, OPTIONS",
    },
  });
}
export async function OPTIONS(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    if (request.headers.has("origin")) assertTrustedOrigin(request);
    return new NextResponse(null, {
      status: 204,
      headers: {
        ...responseHeaders(requestId),
        Allow: "POST, OPTIONS",
      },
    });
  } catch (error) {
    return errorResponse(
      error,
      requestId,
    );
  }
}
