import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import Student from "@/models/Student";
import Internship from "@/models/Internship";
import { createPaymentOrder, PAYMENT_PLANS } from "@/services/payment.service";
import {
  AUTH_COOKIE_NAME,
  STUDENT_AUTH_COOKIE_NAME,
  verifyAccessToken,
} from "@/lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const MAX_BODY_BYTES = 16_384;
const CHECKOUT_DURATION_MS = 600_000;
const SELECTION_DURATION_MS = 259_200_000;
const PLAN_CONFIG = {
  ONE_MONTH: { ...PAYMENT_PLANS.ONE_MONTH, duration: "1 Month", price: PAYMENT_PLANS.ONE_MONTH.amount, priceInPaise: PAYMENT_PLANS.ONE_MONTH.amountInPaise, studentPlan: "1 month" },
  THREE_MONTHS: { ...PAYMENT_PLANS.THREE_MONTHS, duration: "3 Months", price: PAYMENT_PLANS.THREE_MONTHS.amount, priceInPaise: PAYMENT_PLANS.THREE_MONTHS.amountInPaise, studentPlan: "3 months" },
  SIX_MONTHS: { ...PAYMENT_PLANS.SIX_MONTHS, duration: "6 Months", price: PAYMENT_PLANS.SIX_MONTHS.amount, priceInPaise: PAYMENT_PLANS.SIX_MONTHS.amountInPaise, studentPlan: "6 months" },
} as const;
type PlanCode = keyof typeof PLAN_CONFIG;
type PlanConfig = (typeof PLAN_CONFIG)[PlanCode];
type PlainRecord = Record<string, unknown>;
type StudentRecord = PlainRecord & {
  _id: mongoose.Types.ObjectId;
};
type InternshipRecord = PlainRecord & {
  _id: mongoose.Types.ObjectId;
};
type CreateOrderInput = {
  internshipId: string;
  planCode: PlanCode;
};
type AuthenticatedStudent = {
  userId: string;
};
type SelectionWindow = {
  startedAt: Date;
  deadlineAt: Date;
};
type OrderContext = {
  student: StudentRecord;
  internship: InternshipRecord;
  plan: PlanConfig;
  studentObjectId: string;
  studentId: string;
  applicationId: string;
  internshipId: string;
  email: string;
  selection: SelectionWindow;
};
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
function normalizeDomain(value: unknown): string {
  return cleanString(value).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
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
function parsePlanCode(value: unknown): PlanCode | null {
  const normalized = cleanString(value)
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
function getInternshipTitle(
  internship: InternshipRecord,
): string {
  return (
    cleanString(internship.title) ||
    cleanString(internship.name) ||
    "Internship Program"
  );
}
function getStudentModel(): mongoose.Model<StudentRecord> {
  return Student as unknown as mongoose.Model<StudentRecord>;
}
function getInternshipModel(): mongoose.Model<InternshipRecord> {
  return Internship as unknown as mongoose.Model<InternshipRecord>;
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
  console.error("[PAYMENT_CREATE_ORDER]", {
    requestId,
    errorName:
      error instanceof Error
        ? error.name
        : "UnknownError",
  });
  return jsonResponse(
    {
      success: false,
      code: "PAYMENT_ORDER_INTERNAL_ERROR",
      message:
        "Unable to prepare payment safely. Refresh payment status or contact support.",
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
  const allowedFields = new Set([
    "internshipId",
    "planCode",
  ]);
  if (
    Object.keys(record).some(
      (key) => !allowedFields.has(key),
    )
  ) {
    fail(
      "UNSUPPORTED_REQUEST_FIELDS",
      "Request contains unsupported fields.",
      400,
    );
  }
  const internshipId = cleanString(
    record.internshipId,
  ).toLowerCase();
  const planCode = parsePlanCode(record.planCode);
  if (!isObjectId(internshipId)) {
    fail(
      "INVALID_INTERNSHIP_ID",
      "A valid internship ID is required.",
      400,
    );
  }
  if (!planCode) {
    fail(
      "INVALID_PLAN",
      "Choose a valid internship plan.",
      400,
    );
  }
  return {
    internshipId,
    planCode,
  };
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
      SELECTION_DURATION_MS ||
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
function assertSelectedPlan(
  student: StudentRecord,
  plan: PlanConfig,
): void {
  const canonicalPlan = parsePlanCode(
    student.internshipPlanCode,
  );
  const legacyPlan = parsePlanCode(
    student.internshipPlan,
  );
  if (
    canonicalPlan !== plan.code ||
    legacyPlan !== plan.code
  ) {
    fail(
      "STUDENT_PLAN_MISMATCH",
      "Payment plan does not match your selected internship plan.",
      409,
    );
  }
  if (
    toNumber(student.internshipDurationMonths) !==
      plan.durationMonths ||
    toNumber(student.internshipDurationDays) !==
      plan.durationDays
  ) {
    fail(
      "STUDENT_PLAN_DURATION_MISMATCH",
      "Your selected internship duration requires reconciliation.",
      409,
    );
  }
  if (
    toNumber(student.paymentAmount) !== plan.price ||
    cleanString(student.paymentCurrency).toUpperCase() !==
      plan.currency
  ) {
    fail(
      "STUDENT_PAYMENT_AMOUNT_MISMATCH",
      "Stored payment pricing does not match the official plan.",
      409,
      {
        reconciliationRequired: true,
      },
    );
  }
}
function assertInternshipConfiguration(
  student: StudentRecord,
  internship: InternshipRecord,
  plan: PlanConfig,
  now = Date.now(),
): void {
  if (
    normalizeStatus(internship.status) !== "active" ||
    internship.isPublic !== true ||
    internship.isSelectable !== true
  ) {
    fail(
      "INTERNSHIP_UNAVAILABLE",
      "This internship is not currently available.",
      409,
    );
  }
  if (internship.endDate) {
    const endDate = toDate(internship.endDate);
    if (!endDate) {
      fail(
        "INVALID_INTERNSHIP_END_DATE",
        "Internship availability is not configured correctly.",
        503,
      );
    }
    if (endDate.getTime() <= now) {
      fail(
        "INTERNSHIP_ENDED",
        "This internship program has ended.",
        409,
      );
    }
  }
  if (
    parsePlanCode(internship.planCode) !== plan.code
  ) {
    fail(
      "PLAN_MISMATCH",
      "The internship record does not match your selected plan.",
      409,
    );
  }
  if (
    parsePlanCode(internship.duration) !== plan.code ||
    toNumber(internship.durationMonths) !==
      plan.durationMonths
  ) {
    fail(
      "INVALID_PLAN_DURATION",
      "Internship duration is not configured correctly.",
      503,
    );
  }
  const configuredDays = toNumber(
    internship.durationDays,
  );
  if (
    configuredDays !== null &&
    configuredDays !== plan.durationDays
  ) {
    fail(
      "INVALID_PLAN_DURATION",
      "Internship duration does not match the official plan.",
      503,
    );
  }
  const studentDomain = normalizeDomain(student.assessmentDomain || student.selectedInternshipDomain || student.internshipDomain || student.selectedDomain || student.internshipTrack);
  const internshipDomain = normalizeDomain(
    internship.domain || internship.assessmentDomain,
  );
  if (
    !studentDomain ||
    !internshipDomain ||
    studentDomain !== internshipDomain ||
      normalizeDomain(student.internshipTrack) !== studentDomain ||
      (internship.assessmentDomain && normalizeDomain(internship.assessmentDomain) !== studentDomain)
  ) {
    fail(
      "DOMAIN_MISMATCH",
      "This internship does not match your assigned domain.",
      403,
    );
  }
  const storedInternshipId = cleanString(
    student.internshipId
      ? String(student.internshipId)
      : "",
  );
  if (
    !storedInternshipId ||
    storedInternshipId !== String(internship._id)
  ) {
    fail(
      "INTERNSHIP_SELECTION_MISMATCH",
      "This internship does not match your stored selection.",
      409,
    );
  }
  if (
    toNumber(internship.price) !== plan.price ||
    toNumber(internship.priceInPaise) !==
      plan.priceInPaise
  ) {
    fail(
      "INVALID_PLAN_PRICING",
      "Internship pricing does not match the official plan.",
      503,
    );
  }
  if (
    cleanString(internship.currency).toUpperCase() !==
    "INR"
  ) {
    fail(
      "UNSUPPORTED_CURRENCY",
      "Only INR payments are supported.",
      503,
    );
  }
  const maximum = toNumber(
    internship.maxStudents,
  ) ?? 0;
  const enrolled = toNumber(
    internship.enrolledStudents,
  ) ?? 0;
  if (
    !Number.isSafeInteger(maximum) ||
    !Number.isSafeInteger(enrolled) ||
    maximum < 0 ||
    enrolled < 0
  ) {
    fail(
      "INVALID_INTERNSHIP_CAPACITY",
      "Internship capacity is not configured correctly.",
      503,
    );
  }
  if (
    !cleanString(student.razorpayOrderId) &&
    maximum > 0 &&
    enrolled >= maximum
  ) {
    fail(
      "INTERNSHIP_CAPACITY_FULL",
      "This internship has reached its capacity.",
      409,
    );
  }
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
async function loadInternship(
  internshipId: string,
): Promise<InternshipRecord> {
  const internship = await getInternshipModel()
    .findById(internshipId)
    .maxTimeMS(8000)
    .select({
      _id: 1,
      title: 1,
      name: 1,
      domain: 1,
      assessmentDomain: 1,
      planCode: 1,
      duration: 1,
      durationMonths: 1,
      durationDays: 1,
      price: 1,
      priceInPaise: 1,
      currency: 1,
      status: 1,
      isPublic: 1,
      isSelectable: 1,
      endDate: 1,
      maxStudents: 1,
      enrolledStudents: 1,
    })
    .lean()
    .exec();
  if (!internship) {
    fail(
      "INTERNSHIP_NOT_FOUND",
      "Selected internship was not found.",
      404,
    );
  }
  return internship as unknown as InternshipRecord;
}
async function buildOrderContext(
  userId: string,
  input: CreateOrderInput,
): Promise<OrderContext> {
  const student = await loadStudent(userId);
  const plan = PLAN_CONFIG[input.planCode];
  assertStudentAccount(student);
  assertMainAdminApproval(student);
  assertAssessmentPassed(student);
  assertPaymentEligibility(student);
  assertSelectedPlan(student, plan);
  const selection = getSelectionWindow(student);
  const selectedAt = toDate(student.internshipSelectionAt);
  if (!selectedAt || selectedAt.getTime() < selection.startedAt.getTime() || selectedAt.getTime() >= selection.deadlineAt.getTime() || selectedAt.getTime() > Date.now()) {
    fail("INVALID_SELECTION_TIMESTAMP", "Your stored internship selection requires reconciliation.", 409);
  }
  const internship = await loadInternship(
    input.internshipId,
  );
  assertInternshipConfiguration(
    student,
    internship,
    plan,
  );
  return {
    student,
    internship,
    plan,
    studentObjectId: String(student._id),
    studentId: cleanString(student.studentId),
    applicationId: cleanString(
      student.applicationId,
    ),
    internshipId: String(internship._id),
    email: normalizeEmail(student.email),
    selection,
  };
}
export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertTrustedOrigin(request);
    const auth = await authenticateStudent(
      request,
    );
    const input = await readRequestBody(
      request,
    );
    await connectDB();
    const context = await buildOrderContext(auth.userId, input);
    const result = await createPaymentOrder({
      studentId: context.studentId,
      internshipId: context.internshipId,
      plan: input.planCode,
      track: cleanString(context.student.internshipTrack),
    });
    if (!result.success) {
      const status = Number.isInteger(result.status) && result.status >= 400 && result.status <= 599 ? result.status : 503;
      return jsonResponse({ success: false, code: result.code, message: result.message, reconciliationRequired: /RECONCILIATION|CONFLICT|REFUND|MISMATCH|CHECKOUT_EXPIRED|SAVE_FAILED|EXISTING_ORDER/.test(result.code), retryable: result.code === "PAYMENT_ORDER_CREATION_IN_PROGRESS" }, status, requestId);
    }
    const data = result.data;
    const current = await loadStudent(auth.userId);
    assertStudentAccount(current);
    assertMainAdminApproval(current);
    assertAssessmentPassed(current);
    assertPaymentEligibility(current);
    assertSelectedPlan(current, context.plan);
    const selection = getSelectionWindow(current);
    const started = toDate(current.razorpayCheckoutCreatedAt);
    const expires = toDate(data.checkoutExpiresAt);
    const storedExpiry = toDate(current.razorpayCheckoutExpiresAt);
    const now = Date.now();
    if (data.internshipId !== context.internshipId || cleanString(current.internshipId) !== context.internshipId || data.razorpayOrderId !== data.orderId || cleanString(current.studentId) !== context.studentId || cleanString(current.applicationId) !== context.applicationId || !started || !expires || !storedExpiry || started.getTime() > now || expires.getTime() <= now || expires.getTime() > storedExpiry.getTime() || toDate(data.selectionDeadlineAt)?.getTime() !== selection.deadlineAt.getTime() || selection.deadlineAt.getTime() !== context.selection.deadlineAt.getTime() || ["cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"].includes(normalizeStatus(current.checkoutLifecycleStatus)) || expires.getTime() <= started.getTime() || expires.getTime() > selection.deadlineAt.getTime() || expires.getTime() - started.getTime() > CHECKOUT_DURATION_MS || !isOrderId(data.orderId) || data.orderId !== cleanString(current.razorpayOrderId) || data.studentId !== context.studentId || data.plan.code !== context.plan.code || data.plan.amountInPaise !== context.plan.priceInPaise || data.plan.currency !== "INR" || !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(data.keyId)) {
      fail("PAYMENT_STATE_CHANGED", "Checkout could not be confirmed. Refresh payment status or contact support.", 409, { reconciliationRequired: true });
    }
    assertInternshipConfiguration(current, await loadInternship(input.internshipId), context.plan);
    const remainingSeconds = Math.max(0, Math.ceil((expires.getTime() - Date.now()) / 1000));
    if (!remainingSeconds) fail("CHECKOUT_EXPIRED", "Checkout has expired.", 409, { reconciliationRequired: true });
    const durationSeconds = Math.ceil((expires.getTime() - started.getTime()) / 1000);
    const title = getInternshipTitle(context.internship);
    return jsonResponse({ success: true, code: result.code, message: result.message, data: {
      ...data, checkoutExpiresInSeconds: remainingSeconds, amount: context.plan.price, amountInPaise: context.plan.priceInPaise, currency: context.plan.currency,
      internshipId: context.internshipId, planCode: context.plan.code, title, internshipTitle: title,
      duration: context.plan.duration, durationMonths: context.plan.durationMonths, durationDays: context.plan.durationDays,
      studentPlan: context.plan.studentPlan, applicationId: context.applicationId, receiptEmail: context.email,
      paymentVerified: false, ledgerRecorded: true, reusingExistingOrder: result.code === "PAYMENT_ORDER_REUSED",
      reconciliationRequired: false, checkoutExpired: false,
      checkoutSession: { mode: "website-session", durationSeconds, remainingSeconds, startedAt: started.toISOString(), expiresAt: expires.toISOString(), gatewayOrderExpires: false, renewable: false, retryRequiresSafeClosure: true },
      checkoutSessionDurationSeconds: durationSeconds, checkoutSessionRemainingSeconds: remainingSeconds,
      checkoutSessionStartedAt: started.toISOString(), checkoutSessionExpiresAt: expires.toISOString(), gatewayOrderExpires: false,
      selectionWindowExpired: false, selectionWindowExpiresAt: selection.deadlineAt.toISOString(),
      selectionWindowRemainingSeconds: Math.max(0, Math.ceil((selection.deadlineAt.getTime() - Date.now()) / 1000)),
      internshipStatus: "payment-pending", studentOpsApprovalStatus: normalizeStatus(current.studentOpsApprovalStatus) || "pending", studentOpsStatus: "not-ready",
      dashboardStatus: "locked", dashboardLoginEnabled: false, dashboardAccessAllowed: false, serverTime: new Date().toISOString(),
    } }, 200, requestId);
  } catch (error) {
    return errorResponse(
      error,
      requestId,
    );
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
