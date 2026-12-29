import "server-only";

import { NextRequest, NextResponse } from "next/server";

import { randomUUID } from "node:crypto";
import { confirmationCookie, confirmationLifetime, issueConfirmation } from "@/lib/payment-confirmation";

import mongoose from "mongoose";

import connectDB from "@/lib/db";

import Student from "@/models/Student";

import Application from "@/models/Application";

import { normalizeAssessmentDomain } from "@/models/Assessment";

import Internship from "@/models/Internship";

import Payment, { hasClosedUnpaidCheckoutEvidence, hasPaymentSelectionIdentity } from "@/models/Payment";

import { getAssessmentAttemptModel, getVerifiedAssessmentPlanEligibility } from "@/models/AssessmentAttempt";

import { createPaymentOrder, PAYMENT_PLANS } from "@/services/payment.service";

import {

  STUDENT_AUTH_COOKIE_NAME,

  getVerifiedApplicantFromToken,
  getVerifiedApplicantStatusFromToken,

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

  retryDeadlineAt: Date;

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

  return normalizeAssessmentDomain(cleanString(value));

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

        checkoutAllowed: false,
        retryable: false,
        ...(error.details.reconciliationRequired === true || error.code === "PAYMENT_RECONCILIATION_REQUIRED" ? { reconciliationRequired: true, refreshStatusRequired: true } : {}),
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
      checkoutAllowed: false, retryable: false, refreshStatusRequired: true,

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

  if (!trusted.has(origin) || origin !== local.origin) {

    fail("UNTRUSTED_ORIGIN", "Request origin could not be verified.", 403);

  }

}

async function authenticateStudent(request: NextRequest): Promise<AuthenticatedStudent> {

  const cookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);

  const token = cookies[0]?.value;

  if (cookies.length !== 1 || !token || token.length > 8192) {

    fail("INVALID_SESSION", "Please log in to the applicant portal again.", 401);

  }

  const user = await getVerifiedApplicantFromToken(token);

  if (!user || !isObjectId(user.id)) {
    const statusUser = await getVerifiedApplicantStatusFromToken(token);
    if (statusUser && isObjectId(statusUser.id)) {
      fail("CHECKOUT_STATUS_ONLY", "Your account is restricted to payment or admission status. Refresh your status before taking further action.", 409, {
        statusOnly: true,
        checkoutAllowed: false,
        retryable: false,
        refreshStatusRequired: true,
      });
    }
    fail("INVALID_SESSION", "Your applicant session is invalid or expired.", 401);
  }

  return { userId: user.id };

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

  if (declaredLength !== null && Number(declaredLength) !== totalBytes) {

    fail("INVALID_CONTENT_LENGTH", "Request content length does not match the body.", 400);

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

  if (student.accountLocked === true || (toDate(student.lockedUntil)?.getTime() ?? 0) > now) {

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

  if (student.flowVersion === 2 && (!cleanString(student.applicantId) || student.dashboardStatus !== "locked" || student.dashboardStudentId || student.enrollmentId)) {

    fail("INVALID_INTERNSHIP_LIFECYCLE_STATE", "Your account requires administrative review.", 409);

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

async function assertAssessmentPassed(

  student: StudentRecord,

): Promise<void> {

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

    student.flowVersion === 2 ? (toNumber(student.assessmentPassingScore) ?? 0) : 36;

  if (

    score === null ||

    score < 0 ||

    (student.flowVersion !== 2 && score > 90) ||

    !Number.isInteger(score) ||

    !Number.isInteger(passingScore) || passingScore < 1 || (student.flowVersion !== 2 && passingScore > 90) ||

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

  const v2 = student.flowVersion === 2;

  const domain = normalizeDomain(student.applicationDomain || student.selectionAssessmentDomain || student.internshipTrack);

  const attemptId = String(student.selectionAttemptId ?? "");

  if (!domain || normalizeDomain(student.internshipTrack) !== domain ||

      (v2 && (!cleanString(student.applicantId) ||

        normalizeDomain(student.selectionAssessmentDomain) !== domain || !isObjectId(attemptId) ||

        !isObjectId(String(student.selectionAssessmentId ?? ""))))) {

    fail("ASSESSMENT_RECORD_CONFLICT", "Applicant assessment identity requires review.", 409);

  }

  const Attempt = await getAssessmentAttemptModel();

  const attempt = await Attempt.findOne({ studentId: student._id, ...(v2 ? { _id: attemptId } : {}) })

    .sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();

  const official = attempt ? getVerifiedAssessmentPlanEligibility(attempt, new Date()) : null;

  if (!attempt || !official?.eligible || !official.selectionDeadline || attempt.status !== "passed" ||

      attempt.totalScore !== score || attempt.passingMarks !== passingScore || normalizeDomain(attempt.domain) !== domain ||

      toDate(attempt.resultDeclaredAt)?.getTime() !== toDate(student.resultDeclaredAt)?.getTime() ||

      !toDate(student.internshipSelectionDeadlineAt) ||

      (toDate(student.internshipSelectionDeadlineAt)?.getTime() !== official.selectionDeadline.getTime() &&

       toDate(student.internshipSelectionDeadlineAt)?.getTime() !== Math.min(

         official.selectionDeadline.getTime(),

         toDate(student.credentialsExpiresAt)?.getTime() ?? Infinity,

         toDate(student.journeyExpiresAt)?.getTime() ?? Infinity

       )) ||

      (v2 && (attempt.flowVersion !== 2 || attempt.assessmentKind !== "selection" || attempt.domainKey !== domain ||

        attempt.applicantId !== student.applicantId || attempt.applicationId !== student.applicationId ||

        String(attempt.assessmentRef) !== String(student.selectionAssessmentId)))) {

    fail("ASSESSMENT_RECORD_CONFLICT", "Verified domain-specific assessment evidence is required.", 409);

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

      "Your internship payment is already recorded. Refresh your payment and admission status.",

      409,
      { checkoutAllowed: false, retryable: false, refreshStatusRequired: true },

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
        checkoutAllowed: false,
        retryable: false,
        refreshStatusRequired: true,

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

    deadlineAt.getTime() - startedAt.getTime() >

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

  const credentials = toDate(student.credentialsExpiresAt);

  const issuedAt = toDate(student.credentialsGeneratedAt);

  if (student.flowVersion === 2 && (!issuedAt || !credentials ||

      issuedAt.getTime() <= 0 || issuedAt.getTime() > now ||

      credentials.getTime() - issuedAt.getTime() !== SELECTION_DURATION_MS)) {

    fail("INVALID_CREDENTIAL_EXPIRY", "Original applicant credential validity requires review.", 409);

  }

  const journey = toDate(student.journeyExpiresAt);

  if (!credentials || (student.journeyExpiresAt && !journey)) {

    fail("INVALID_CREDENTIAL_EXPIRY", "Applicant credential expiry requires review.", 409);

  }

  const retryDeadlineAt = new Date(Math.min(deadlineAt.getTime(), credentials.getTime(), journey?.getTime() ?? Infinity));

  if (retryDeadlineAt.getTime() <= now) {

    fail("PAYMENT_RETRY_WINDOW_EXPIRED", "Your payment eligibility has expired.", 403, { paymentRetryDeadlineAt: retryDeadlineAt.toISOString(), retryable: false });

  }

  return { startedAt, deadlineAt, retryDeadlineAt };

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

    internship.isSelectable !== true ||

      internship.assessmentRequired !== true || internship.applicationRequired !== true

  ) {

    fail(

      "INTERNSHIP_UNAVAILABLE",

      "This internship is not currently available.",

      409,

    );

  }

  if (internship.startDate != null && (!toDate(internship.startDate) || toDate(internship.startDate)!.getTime() > now)) {

    fail("INTERNSHIP_NOT_STARTED", "This internship is not yet available.", 409);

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

  const studentDomain = normalizeDomain(student.applicationDomain || student.selectionAssessmentDomain || student.internshipTrack);

  const internshipDomain = normalizeDomain(

    internship.domain || internship.assessmentDomain,

  );

  if (

    !studentDomain ||

    !internshipDomain ||

    studentDomain !== internshipDomain ||

    [student.selectionAssessmentDomain, student.assessmentDomain, student.selectedInternshipDomain, student.internshipDomain, student.selectedDomain].some(value => value != null && value !== "" && normalizeDomain(value) !== studentDomain) ||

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

      startDate: 1,

      assessmentRequired: 1,

      applicationRequired: 1,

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

async function assertApplicationCheckout(student: StudentRecord, plan: PlanConfig): Promise<void> {

  if (student.flowVersion !== 2) return;

  const applicationId = cleanString(student.applicationId);

  const records = await Application.find({ applicationId, flowVersion: 2 })

    .limit(2).maxTimeMS(8000).lean().exec();

  const application = records[0];

  if (records.length !== 1 || !application || application.status !== "approved" ||

      application.emailVerified !== true || application.applicantAccessStatus !== "active" ||

      application.studentId !== student.studentId || application.applicantId !== student.applicantId ||

      normalizeEmail(application.email) !== normalizeEmail(student.email) ||

      String(application.approvedBy ?? "") !== String(student.adminApprovedBy ?? "") ||

      !isHistoricalDate(application.approvedAt) ||

        toDate(application.approvedAt)?.getTime() !== toDate(student.adminApprovedAt)?.getTime() ||

      normalizeDomain(application.internshipDomain) !== normalizeDomain(student.applicationDomain || student.selectionAssessmentDomain || student.internshipTrack) ||

      application.assessmentStatus !== "passed" ||

      String(application.selectionAssessmentId ?? "") !== String(student.selectionAssessmentId ?? "") ||

      String(application.selectionAttemptId ?? "") !== String(student.selectionAttemptId ?? "") ||

      application.selectionAssessmentMarks !== toNumber(student.assessmentScore) ||

      application.selectionPassingMarks !== toNumber(student.assessmentPassingScore) ||

      toDate(application.selectionCompletedAt)?.getTime() !== toDate(student.resultDeclaredAt)?.getTime() ||

      String(application.internshipId ?? "") !== String(student.internshipId ?? "") ||

      application.planCode !== plan.code || toNumber(application.price) !== plan.price ||

      toNumber(application.priceInPaise) !== plan.priceInPaise ||

      !["pending", "unpaid", "failed"].includes(normalizeStatus(application.paymentStatus)) ||

      normalizeStatus(application.enrollmentReviewStatus) !== "not-ready" || application.paymentId || application.paymentPaidAt) {

    fail("APPLICATION_PAYMENT_EVIDENCE_MISMATCH", "Main Admin application and payment evidence requires review.", 409, { reconciliationRequired: true });

  }

}

async function assertPaymentLedger(student: StudentRecord): Promise<void> {

  const studentId = cleanString(student.studentId);

  const identities: Array<{ studentId?: string; applicationId?: string; applicantId?: string; orderId?: string }> = [{ studentId: String(student._id) }, { studentId }, { applicationId: cleanString(student.applicationId) }];
  if (cleanString(student.applicantId)) identities.push({ applicantId: cleanString(student.applicantId) });
  if (cleanString(student.razorpayOrderId)) identities.push({ orderId: cleanString(student.razorpayOrderId) });
  const records = Payment.find({ $or: identities })

    .maxTimeMS(8000).lean().cursor({ batchSize: 100 });

  const order = cleanString(student.razorpayOrderId);

  let matches = 0;

  try {
  for await (const record of records) {

    if (String(record.studentId) !== String(student.studentId) || record.applicationId !== student.applicationId || normalizeEmail(record.email) !== normalizeEmail(student.email) || record.reconciliationRequired === true) {

      fail("PAYMENT_RECONCILIATION_REQUIRED", "Payment ownership requires review.", 409);

    }

    if (student.flowVersion === 2 && (!hasPaymentSelectionIdentity(record) ||

        record.applicantId !== student.applicantId ||

        String(record.selectionAssessmentId ?? "") !== String(student.selectionAssessmentId ?? "") ||

        String(record.selectionAttemptId ?? "") !== String(student.selectionAttemptId ?? "") ||

        normalizeDomain(record.applicationDomain) !== normalizeDomain(student.applicationDomain || student.selectionAssessmentDomain || student.internshipTrack) ||

        record.selectionScore !== student.assessmentScore || record.selectionPassingMarks !== student.assessmentPassingScore ||

        toDate(record.selectionResultDeclaredAt)?.getTime() !== toDate(student.resultDeclaredAt)?.getTime())) {

      fail("PAYMENT_RECONCILIATION_REQUIRED", "Payment selection identity requires review.", 409, { reconciliationRequired: true });

    }

    if (student.flowVersion !== 2 && record.flowVersion === 2) fail("PAYMENT_RECONCILIATION_REQUIRED", "Payment flow identity requires review.", 409);

    if (record.orderId !== order && hasClosedUnpaidCheckoutEvidence(record)) continue;

    if (order && record.orderId === order && record.status === "pending" && !record.checkoutClosure && !record.checkoutClosedAt && !record.refundedAt && !record.gatewayPaymentCapturedAt && normalizeStatus(record.gatewayOrderStatus) !== "paid" && !["authorized", "captured", "refunded"].includes(normalizeStatus(record.gatewayPaymentStatus)) && !(record.paymentAttempts ?? []).some(attempt => ["authorized", "captured", "refunded"].includes(normalizeStatus(attempt.status))) && (toNumber(record.totalRefundedAmountInPaise) ?? 0) === 0 && (toNumber(record.totalRefundedAmount) ?? 0) === 0 && parsePlanCode(record.planCode) === parsePlanCode(student.internshipPlanCode) && toNumber(record.amount) === toNumber(student.paymentAmount) && record.currency === "INR" && !record.archivedAt && !record.paymentId && !record.verifiedAt && String(record.internshipId) === String(student.internshipId) && record.attemptGroupId === student.paymentAttemptGroupId && !["authorized", "captured"].includes(normalizeStatus(record.gatewayPaymentStatus)) && !["pending", "processing", "failed"].includes(normalizeStatus(record.reconciliationStatus))) {

      matches++;

      continue;

    }

    fail("PAYMENT_RECONCILIATION_REQUIRED", "Existing payment activity requires review.", 409);

  }

  } finally {
    await records.close().catch(() => undefined);
  }

  if (matches !== (order ? 1 : 0) || Boolean(order) !== Boolean(student.paymentAttemptGroupId)) {

    fail("PAYMENT_RECONCILIATION_REQUIRED", "Checkout identity requires review.", 409);

  }

}

async function buildOrderContext(

  userId: string,

  input: CreateOrderInput,

): Promise<OrderContext> {

  const student = await loadStudent(userId);

  const plan = PLAN_CONFIG[input.planCode];

  assertPaymentEligibility(student);

  assertStudentAccount(student);

  assertMainAdminApproval(student);

  const selection = getSelectionWindow(student);

  assertSelectedPlan(student, plan);

  if (String(student.internshipId ?? "") !== input.internshipId) fail("INTERNSHIP_SELECTION_MISMATCH", "Refresh your saved plan before payment.", 409);

  const [, , , internship] = await Promise.all([assertAssessmentPassed(student), assertPaymentLedger(student), assertApplicationCheckout(student, plan), loadInternship(input.internshipId)]);

  const selectedAt = toDate(student.internshipSelectionAt);

  if (!selectedAt || selectedAt.getTime() < selection.startedAt.getTime() || selectedAt.getTime() >= selection.retryDeadlineAt.getTime() || selectedAt.getTime() > Date.now()) {

    fail("INVALID_SELECTION_TIMESTAMP", "Your stored internship selection requires reconciliation.", 409);

  }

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

    const currentWindow = getSelectionWindow(context.student);
    if (currentWindow.retryDeadlineAt.getTime() <= Date.now()) {
      fail("PAYMENT_RETRY_WINDOW_EXPIRED", "Your payment eligibility has expired.", 403, { retryable: false });
    }

    const result = await createPaymentOrder({

      studentId: context.studentId,

      internshipId: context.internshipId,

      plan: input.planCode,

      track: cleanString(context.student.internshipTrack),

    });

    if (!result.success) {

      const status = Number.isInteger(result.status) && result.status >= 400 && result.status <= 599 ? result.status : 503;

      return jsonResponse({ success: false, checkoutAllowed: false, code: result.code, message: result.message, reconciliationRequired: /RECONCILIATION|CONFLICT|REFUND|MISMATCH|CHECKOUT_EXPIRED|SAVE_FAILED|EXISTING_ORDER|PAYMENT_IN_PROGRESS|HISTORY_UNCONFIRMED/.test(result.code), retryable: result.code === "PAYMENT_ORDER_CREATION_IN_PROGRESS", refreshStatusRequired: /RECONCILIATION|CONFLICT|REFUND|MISMATCH|CHECKOUT_EXPIRED|SAVE_FAILED|EXISTING_ORDER|PAYMENT_IN_PROGRESS|HISTORY_UNCONFIRMED|RESERVATION/.test(result.code) }, status, requestId);

    }

    const data = result.data;

    const confirmedAuth = await authenticateStudent(request);
    if (confirmedAuth.userId !== auth.userId) fail("PAYMENT_STATE_CHANGED", "Applicant session changed during checkout.", 409, { reconciliationRequired: true });
    const current = await loadStudent(auth.userId);

    if (current.flowVersion !== context.student.flowVersion || current.applicantId !== context.student.applicantId ||
        normalizeEmail(current.email) !== context.email ||
        (toNumber(current.internshipPlanRevision) ?? 0) !== (toNumber(context.student.internshipPlanRevision) ?? 0) ||

        String(current.selectionAttemptId ?? "") !== String(context.student.selectionAttemptId ?? "") ||

        String(current.selectionAssessmentId ?? "") !== String(context.student.selectionAssessmentId ?? "") ||

        normalizeDomain(current.applicationDomain || current.selectionAssessmentDomain || current.internshipTrack) !== normalizeDomain(context.student.applicationDomain || context.student.selectionAssessmentDomain || context.student.internshipTrack)) {

      fail("PAYMENT_STATE_CHANGED", "Applicant identity changed during checkout.", 409, { reconciliationRequired: true });

    }

    assertStudentAccount(current);

    assertMainAdminApproval(current);

    assertPaymentEligibility(current);

    assertSelectedPlan(current, context.plan);

    const [, , , currentInternship] = await Promise.all([assertAssessmentPassed(current), assertPaymentLedger(current), assertApplicationCheckout(current, context.plan), loadInternship(input.internshipId)]);

    const selection = getSelectionWindow(current);

    const started = toDate(current.razorpayCheckoutCreatedAt);

    const expires = toDate(data.checkoutExpiresAt);

    const storedExpiry = toDate(current.razorpayCheckoutExpiresAt);

    const now = Date.now();

    if (data.internshipId !== context.internshipId || String(current.internshipId ?? "") !== context.internshipId || data.razorpayOrderId !== data.orderId || cleanString(current.studentId) !== context.studentId || cleanString(current.applicationId) !== context.applicationId || !started || !expires || !storedExpiry || started.getTime() > now || expires.getTime() <= now || expires.getTime() !== storedExpiry.getTime() || toDate(data.selectionDeadlineAt)?.getTime() !== selection.deadlineAt.getTime() || selection.deadlineAt.getTime() !== context.selection.deadlineAt.getTime() || ["cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"].includes(normalizeStatus(current.checkoutLifecycleStatus)) || expires.getTime() <= started.getTime() || expires.getTime() > selection.retryDeadlineAt.getTime() || expires.getTime() - started.getTime() > CHECKOUT_DURATION_MS || !isOrderId(data.orderId) || data.orderId !== cleanString(current.razorpayOrderId) || data.studentId !== context.studentId || data.plan.code !== context.plan.code || data.plan.amountInPaise !== context.plan.priceInPaise || data.plan.currency !== "INR" || !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(data.keyId)) {

      fail("PAYMENT_STATE_CHANGED", "Checkout could not be confirmed. Refresh payment status or contact support.", 409, { reconciliationRequired: true });

    }

    assertInternshipConfiguration(current, currentInternship, context.plan);

    const responseTime = Date.now();

    getSelectionWindow(current, responseTime);

    const remainingSeconds = Math.max(0, Math.ceil((expires.getTime() - responseTime) / 1000));

    if (expires.getTime() <= responseTime || !remainingSeconds) fail("CHECKOUT_EXPIRED", "Checkout has expired.", 409, { reconciliationRequired: true });

    const checkoutRevision = toNumber(current.checkoutRevision) ?? 0;

    if (!Number.isSafeInteger(checkoutRevision) || checkoutRevision < 0) fail("PAYMENT_STATE_CHANGED", "Checkout revision requires review.", 409, { reconciliationRequired: true });

    const durationSeconds = Math.ceil((expires.getTime() - started.getTime()) / 1000);

    const title = getInternshipTitle(context.internship);

    const response = jsonResponse({ success: true, code: result.code, message: result.message, data: {

      ...data, flowVersion: current.flowVersion === 2 ? 2 : 1, applicationDomain: cleanString(current.applicationDomain || current.selectionAssessmentDomain || current.internshipTrack), checkoutExpiresInSeconds: remainingSeconds, amount: context.plan.price, amountInPaise: context.plan.priceInPaise, currency: context.plan.currency,

      internshipId: context.internshipId, planCode: context.plan.code, title, internshipTitle: title,

      duration: context.plan.duration, durationMonths: context.plan.durationMonths, durationDays: context.plan.durationDays,

      studentPlan: context.plan.studentPlan, applicationId: context.applicationId, receiptEmail: context.email,

      paymentVerified: false, ledgerRecorded: true, checkoutRevision, selectionPreserved: true, reusingExistingOrder: result.code === "PAYMENT_ORDER_REUSED",

      reconciliationRequired: false, checkoutExpired: false,

      checkoutSession: { mode: "website-session", durationSeconds, remainingSeconds, startedAt: started.toISOString(), expiresAt: expires.toISOString(), gatewayOrderExpires: false, renewable: false, retryRequiresSafeClosure: true },

      checkoutSessionDurationSeconds: durationSeconds, checkoutSessionRemainingSeconds: remainingSeconds,

      checkoutSessionStartedAt: started.toISOString(), checkoutSessionExpiresAt: expires.toISOString(), gatewayOrderExpires: false,

      selectionWindowExpired: false, selectionWindowExpiresAt: selection.deadlineAt.toISOString(),

      paymentRetryDeadlineAt: selection.retryDeadlineAt.toISOString(),

      paymentRetryRemainingSeconds: Math.max(0, Math.ceil((selection.retryDeadlineAt.getTime() - responseTime) / 1000)),

      checkoutAllowed: true, resumeCheckoutAllowed: true, retryPaymentAllowed: false,

      retryRequiresSafeClosure: true,

      selectionWindowRemainingSeconds: Math.max(0, Math.ceil((selection.deadlineAt.getTime() - Date.now()) / 1000)),

      internshipStatus: "payment-pending", studentOpsApprovalStatus: normalizeStatus(current.studentOpsApprovalStatus) || "pending", studentOpsStatus: "not-ready",

      dashboardStatus: "locked", dashboardLoginEnabled: false, dashboardAccessAllowed: false, serverTime: new Date().toISOString(),

    } }, 200, requestId);
    if (current.flowVersion === 2) {
      response.cookies.set(confirmationCookie, issueConfirmation(String(current._id), data.orderId), {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict",
        path: "/payment-confirmation", maxAge: confirmationLifetime,
      });
    }
    return response;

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
