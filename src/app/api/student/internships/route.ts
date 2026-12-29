import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

import Internship, { catalogDurationDays, isInternshipAvailableForSelection } from "@/models/Internship";
import connectDB from "@/lib/db";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import StudentModel, { hasStudentVerifiedPayment, isStudentEnrollmentExpired } from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence, hasPaymentSelectionIdentity } from "@/models/Payment";
import { ASSESSMENT_CONSTANTS, getAssessmentAttemptModel, getVerifiedAssessmentPlanEligibility } from "@/models/AssessmentAttempt";
import Application, { INTERNSHIP_PLAN_PRICES } from "@/models/Application";

import {
  STUDENT_AUTH_COOKIE_NAME,
  getVerifiedApplicantStatusFromToken,
} from "@/lib/auth";

import {
  getInternshipSummary,
  getPublicInternshipPlans,
  getInternshipPlan,
  normalizeInternshipPlanCode,
  getInternshipSelectionWindow,
  getInternshipCheckoutWindow,
  getInternshipPaymentReadiness,
  INTERNSHIP_FLOW_LIMITS,
} from "@/services/internship.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const MAX_TOKEN_LENGTH = 8192;
const MAX_STUDENT_ID_LENGTH = 100;
const DEFAULT_PASSING_SCORE = ASSESSMENT_CONSTANTS.PASSING_MARKS;
const ALLOWED_METHODS = "GET, HEAD, OPTIONS";

const RESPONSE_HEADERS: Record<string, string> = {
  "Cache-Control":
    "private, no-store, no-cache, max-age=0, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie, Origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
};

const STUDENT_PROJECTION = [
  "_id",
  "flowVersion",
  "applicantId",
  "applicationDomain",
  "selectionAssessmentDomain",
  "selectionAssessmentId",
  "selectionAttemptId",
  "enrollmentId",
  "enrolledDomain",
  "paymentRecordId",
  "studentId",
  "applicationId",
  "fullName",
  "dateOfBirth",
  "email",
  "emailVerified",
  "isEmailVerified",
  "emailVerifiedAt",
  "loginEnabled",
  "isActive",
  "credentialsGenerated",
  "credentialsGeneratedAt",
  "credentialsExpiresAt",
  "journeyExpiresAt",
  "accountLocked",
  "lockedUntil",
  "journeyExpired",
  "initialCredentialsRevokedAt",
  "checkoutRevision",
  "internshipPlanRevision",
  "checkoutGatewayCheckedAt",
  "applicantSessionVersion",
  "checkoutLifecycleStatus",
  "checkoutClosedAt",
  "paymentAttemptGroupId",
  "assessmentDomain",
  "selectedInternshipDomain",
  "internshipDomain",
  "selectedDomain",
  "internshipSelectionWindowOpen",
  "applicationStatus",
  "adminApprovalStatus",
  "adminApprovedAt",
  "adminApprovedBy",
  "adminReviewedAt",
  "assessmentStatus",
  "assessmentScore",
  "assessmentPassingScore",
  "assessmentCompletedAt",
  "assessmentPassedAt",
  "resultStatus",
  "resultDeclaredAt",
  "internshipApplicationAllowed",
  "internshipStatus",
  "internshipId",
  "internshipTrack",
  "internshipPlan",
  "internshipPlanCode",
  "internshipDurationMonths",
  "internshipDurationDays",
  "internshipSelectionAt",
  "internshipSelectionWindowStartedAt",
  "internshipSelectionDeadlineAt",
  "internshipSelectionExpiredAt",
  "internshipSelectionWindowExpired",
  "internshipStartedAt",
  "internshipEndsAt",
  "internshipCompletedAt",
  "internshipExpiredAt",
  "paymentStatus",
  "paymentAmount",
  "paymentCurrency",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "paymentFailedAt",
  "paymentExpiredAt",
  "paymentRefundedAt",
  "paymentRefundAmount",
  "paymentVerificationSource",
  "paymentReconciliationRequired",
  "paymentReconciledAt",
  "paymentReconciledBy",
  "paymentGatewayOrderStatus",
  "paymentGatewayPaymentStatus",
  "razorpayOrderId",
  "razorpayPaymentId",
  "razorpayCheckoutCreatedAt",
  "razorpayCheckoutExpiresAt",
  "receiptEmailSent",
  "receiptEmailSentAt",
  "studentOpsApprovalStatus",
  "studentOpsApprovedAt",
  "studentOpsApprovedBy",
  "studentOpsReviewedAt",
  "studentOpsStatus",
  "operationsSyncStatus",
  "operationsLastSyncedAt",
  "dashboardStudentId",
  "dashboardStatus",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsExpiresAt",
  "dashboardCredentialsEmailSent",
  "dashboardPasswordChangedAt",
  "dashboardMustChangePassword",
  "dashboardActivatedAt",
  "dashboardActivatedBy",
  "dashboardAccountLocked",
  "dashboardLockedUntil",
  "dashboardDeactivatedAt",
  "updatedAt",
  "__v",
].join(" ");

const BLOCKED_APPLICATION_STATES = new Set([
  "rejected",
  "cancelled",
  "canceled",
  "withdrawn",
  "suspended",
  "revoked",
]);

const TERMINAL_INTERNSHIP_STATES = new Set([
  "completed",
  "expired",
  "rejected",
  "cancelled",
  "canceled",
  "suspended",
]);

const BLOCKED_SELECTION_STATES = new Set([
  ...TERMINAL_INTERNSHIP_STATES,
  "payment-completed",
  "pending-review",
  "under-review",
  "approved",
  "active",
]);

const BLOCKED_OPERATIONS_STATES = new Set([
  "rejected",
  "suspended",
  "expired",
  "cancelled",
  "canceled",
  "completed",
]);

const VERIFIED_PAYMENT_SOURCES = new Set([
  "razorpay-checkout",
  "razorpay-webhook",
  "admin-reconciliation",
]);

type PlainRecord = Record<string, unknown>;

type AuthenticatedStudent = {
  applicantStatusOnly: boolean;
  userId: string;
};

type StudentRecord = PlainRecord & {
  _id: unknown;
  studentId: string;
};

type WorkflowStep =
  | "EMAIL_VERIFICATION"
  | "MAIN_ADMIN_APPROVAL"
  | "APPLICATION_REVIEW"
  | "ASSESSMENT"
  | "ASSESSMENT_RESULT"
  | "ASSESSMENT_REVIEW"
  | "SELECT_INTERNSHIP"
  | "PAYMENT"
  | "RESUME_PAYMENT"
  | "PAYMENT_REVIEW"
  | "PAYMENT_RECONCILIATION"
  | "OPERATIONS_APPROVAL"
  | "OPERATIONS_REVIEW"
  | "DASHBOARD_CREDENTIALS"
  | "DASHBOARD_ACTIVATION"
  | "DASHBOARD_PASSWORD_CHANGE"
  | "DASHBOARD"
  | "INTERNSHIP_COMPLETED"
  | "INTERNSHIP_EXPIRED"
  | "CONTACT_SUPPORT";

class InternshipStatusApiError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
  ) {
    super(message);

    this.name = "InternshipStatusApiError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function isRecord(value: unknown): value is PlainRecord {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function asRecord(value: unknown): PlainRecord {
  return isRecord(value) ? value : {};
}

function cleanString(
  value: unknown,
  maxLength = 200,
): string {
  if (
    typeof value !== "string" ||
    value.length > maxLength * 4 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    return "";
  }

  const normalized = value.normalize("NFKC").trim();

  return normalized.length <= maxLength
    ? normalized
    : "";
}

function normalizeStatus(value: unknown): string {
  return cleanString(value, 80)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function normalizeStudentId(value: unknown): string {
  const studentId = cleanString(
    value,
    MAX_STUDENT_ID_LENGTH,
  ).toUpperCase();

  return /^[A-Z0-9][A-Z0-9_-]*$/.test(studentId)
    ? studentId
    : "";
}

function isObjectId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[a-f0-9]{24}$/i.test(value)
  );
}

function validAdminReference(value: unknown): boolean {
  if (typeof value === "string") return isObjectId(value);
  if (!value || typeof value !== "object") return false;
  return isObjectId(String(value));
}

function safeDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime())
      ? new Date(value.getTime())
      : null;
  }

  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }

  if (typeof value === "string" && !value.trim()) {
    return null;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date
    : null;
}

function isoDate(value: unknown): string | null {
  return safeDate(value)?.toISOString() ?? null;
}

function historicalDate(
  value: unknown,
  now: Date,
): Date | null {
  const date = safeDate(value);

  return date && date.getTime() <= now.getTime()
    ? date
    : null;
}

function finiteNumber(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (
    typeof value === "string" &&
    !/^\d+(?:\.\d+)?$/.test(value.trim())
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

function remainingSeconds(
  value: unknown,
  now: Date,
): number {
  const date = safeDate(value);

  if (!date) {
    return 0;
  }

  return Math.max(
    0,
    Math.ceil((date.getTime() - now.getTime()) / 1000),
  );
}

function hasValue(value: unknown): boolean {
  return (
    value !== undefined &&
    value !== null &&
    value !== ""
  );
}

function getRequestId(): string {
  return randomUUID();
}

function json(
  body: PlainRecord,
  statusCode = 200,
  requestId = getRequestId(),
  extraHeaders: Record<string, string> = {},
): NextResponse {
  return NextResponse.json(
    {
      ...body,
      requestId,
    },
    {
      status: statusCode,
      headers: {
        ...RESPONSE_HEADERS,
        ...extraHeaders,
        "X-Request-Id": requestId,
      },
    },
  );
}

function failure(
  code: string,
  message: string,
  statusCode: number,
  requestId: string,
): NextResponse {
  return json(
    {
      success: false,
      code,
      message,
    },
    statusCode,
    requestId,
  );
}

function getTrustedOrigins(
  request: NextRequest,
): Set<string> {
  const origins = new Set<string>();

  origins.add(new URL(request.url).origin);

  const configuredOrigins = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
  ];

  for (const configured of configuredOrigins) {
    if (!configured) {
      continue;
    }

    try {
      const url = new URL(configured);

      if (
        url.protocol === "https:" ||
        (
          process.env.NODE_ENV !== "production" &&
          url.protocol === "http:"
        )
      ) {
        origins.add(url.origin);
      }
    } catch {
      continue;
    }
  }

  return origins;
}

function assertTrustedReadOrigin(
  request: NextRequest,
): void {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");

  if (
    fetchSite === "cross-site" ||
    origin === "null"
  ) {
    throw new InternshipStatusApiError(
      "UNTRUSTED_ORIGIN",
      "Request origin could not be verified.",
      403,
    );
  }

  if (!origin) {
    return;
  }

  try {
    if (
      getTrustedOrigins(request).has(
        new URL(origin).origin,
      )
    ) {
      return;
    }
  } catch {
    throw new InternshipStatusApiError(
      "UNTRUSTED_ORIGIN",
      "Request origin could not be verified.",
      403,
    );
  }

  throw new InternshipStatusApiError(
    "UNTRUSTED_ORIGIN",
    "Request origin could not be verified.",
    403,
  );
}

async function authenticateStudent(
  request: NextRequest,
): Promise<AuthenticatedStudent> {
  const cookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  const token = cookies[0]?.value;
  if (cookies.length !== 1 || !token || token.length > MAX_TOKEN_LENGTH) {
    throw new InternshipStatusApiError("STUDENT_AUTH_REQUIRED", "Please log in using your applicant credentials.", 401);
  }
  const user = await getVerifiedApplicantStatusFromToken(token);
  if (!user || !isObjectId(user.id) || user.role !== "student" || user.sessionType !== "student") {
    throw new InternshipStatusApiError("INVALID_STUDENT_SESSION", "Your session is invalid or expired. Please log in again.", 401);
  }
  return { userId: user.id, applicantStatusOnly: user.applicantStatusOnly };
}

async function resolveStudent(
  userId: string,
): Promise<StudentRecord> {
  if (!isObjectId(userId)) throw new InternshipStatusApiError("INVALID_STUDENT_IDENTITY", "Invalid applicant identity.", 401);
  const records = await StudentModel.find({ _id: userId })
    .select(STUDENT_PROJECTION)
    .limit(2)
    .maxTimeMS(8000)
    .lean()
    .exec();

  if (records.length > 1) {
    throw new InternshipStatusApiError(
      "STUDENT_IDENTITY_CONFLICT",
      "Your student identity could not be uniquely resolved.",
      409,
    );
  }

  const student = asRecord(records[0]);

  const resolvedStudentId = normalizeStudentId(
    student.studentId,
  );

  if (!student._id || !resolvedStudentId) {
    throw new InternshipStatusApiError(
      "STUDENT_NOT_FOUND",
      "Your student account could not be found.",
      404,
    );
  }

  return {
    ...student,
    _id: student._id,
    studentId: resolvedStudentId,
  };
}

function assertStudentAccountAvailable(
  student: StudentRecord,
  now: Date,
  statusOnly = false,
): void {
  const lockedUntil = safeDate(student.lockedUntil);

  if (
    student.accountLocked === true || (hasValue(student.lockedUntil) && !lockedUntil) ||
    (
      lockedUntil &&
      lockedUntil.getTime() > now.getTime()
    )
  ) {
    throw new InternshipStatusApiError(
      "ACCOUNT_LOCKED",
      "Your account is locked. Please contact support.",
      403,
    );
  }

  if (student.loginEnabled !== true || student.isActive !== true || student.credentialsGenerated !== true || Boolean(student.initialCredentialsRevokedAt) || (!statusOnly && student.journeyExpired === true)) {
    throw new InternshipStatusApiError(
      "STUDENT_LOGIN_DISABLED",
      "Your student login is currently disabled.",
      403,
    );
  }

  if (student.flowVersion === 2) {
    const issuedAt = safeDate(student.credentialsGeneratedAt);
    const expiresAt = safeDate(student.credentialsExpiresAt);
    if (!issuedAt || !expiresAt || issuedAt.getTime() > now.getTime() ||
        expiresAt.getTime() - issuedAt.getTime() !== 72 * 60 * 60 * 1000) {
      throw new InternshipStatusApiError(
        "APPLICANT_CREDENTIAL_STATE_CONFLICT",
        "Your applicant credential timestamps require verification.",
        409,
      );
    }
    if (!statusOnly && expiresAt.getTime() <= now.getTime()) {
      throw new InternshipStatusApiError(
        "APPLICANT_CREDENTIALS_EXPIRED",
        "Your original 72-hour applicant credential window has expired.",
        403,
      );
    }
  }

  if (!statusOnly && isStudentEnrollmentExpired(student as Parameters<typeof isStudentEnrollmentExpired>[0], now)) {
    throw new InternshipStatusApiError(
      "APPLICANT_ENROLLMENT_WINDOW_UNAVAILABLE",
      "Your enrollment window has expired or requires verification.",
      403,
    );
  }
}

function hasVerifiedEmail(
  student: StudentRecord,
): boolean {
  return (
    student.emailVerified === true ||
    student.isEmailVerified === true
  );
}

function hasMainAdminApproval(
  student: StudentRecord,
  now: Date,
): boolean {
  const applicationStatus = normalizeStatus(
    student.applicationStatus,
  );

  const approvalStatus = normalizeStatus(
    student.adminApprovalStatus,
  );

  return (
    applicationStatus === "approved" &&
    approvalStatus === "approved" &&
    !BLOCKED_APPLICATION_STATES.has(applicationStatus) &&
    Boolean(validAdminReference(student.adminApprovedBy)) &&
    Boolean(historicalDate(student.adminApprovedAt, now))
  );
}

function getAssessmentState(
  student: StudentRecord,
) {
  const assessmentStatus = normalizeStatus(
    student.assessmentStatus,
  );

  const resultStatus = normalizeStatus(
    student.resultStatus,
  );

  const score = finiteNumber(student.assessmentScore);

  const configuredPassingScore = finiteNumber(
    student.assessmentPassingScore,
  );

  const passingScore = hasValue(
    student.assessmentPassingScore,
  )
    ? configuredPassingScore
    : student.flowVersion === 2 ? null : DEFAULT_PASSING_SCORE;

  const validScore =
    score !== null &&
    Number.isSafeInteger(score) &&
    score >= 0 &&
    score <= ASSESSMENT_CONSTANTS.TOTAL_MARKS;

  const validPassingScore =
    passingScore !== null &&
    Number.isSafeInteger(passingScore) && passingScore >= 1 &&
    passingScore <= ASSESSMENT_CONSTANTS.TOTAL_MARKS &&
    passingScore === DEFAULT_PASSING_SCORE;

  const passed =
    ["passed", "evaluated"].includes(assessmentStatus) &&
    resultStatus === "passed" &&
    validScore &&
    validPassingScore &&
    score !== null &&
    passingScore !== null &&
    score >= passingScore;

  return {
    assessmentStatus,
    resultStatus,
    score: validScore ? score : null,
    passingScore: validPassingScore
      ? passingScore
      : null,
    passed,
    resultDeclared:
      resultStatus === "passed" ||
      resultStatus === "failed",
    requiresReview:
      resultStatus === "passed" && !passed,
  };
}

function getSelectedPlan(
  student: StudentRecord,
) {
  const canonical = normalizeInternshipPlanCode(
    student.internshipPlanCode,
  );

  const legacy = normalizeInternshipPlanCode(
    student.internshipPlan,
  );

  const conflict = Boolean(
    canonical &&
    legacy &&
    canonical !== legacy,
  );

  const invalidCode =
    (
      hasValue(student.internshipPlanCode) &&
      !canonical
    ) ||
    (
      hasValue(student.internshipPlan) &&
      !legacy
    );

  const planCode = canonical || legacy;

  const plan =
    !conflict && !invalidCode && planCode
      ? getInternshipPlan(planCode)
      : null;

  const track = cleanString(
    student.internshipTrack,
    150,
  );

  const amount = finiteNumber(student.paymentAmount);

  const durationMonths = finiteNumber(
    student.internshipDurationMonths,
  );

  const durationDays = finiteNumber(
    student.internshipDurationDays,
  );

  const currency = cleanString(
    student.paymentCurrency,
    3,
  ).toUpperCase();

  const valid = Boolean(
    plan &&
    isObjectId(String(student.internshipId ?? "")) &&
    [INTERNSHIP_PLAN_PRICES.ONE_MONTH, INTERNSHIP_PLAN_PRICES.THREE_MONTHS, INTERNSHIP_PLAN_PRICES.SIX_MONTHS].some(amount => amount === plan.amount) &&
    track &&
    amount === plan.amount &&
    currency === plan.currency &&
    durationMonths === plan.durationMonths &&
    durationDays === plan.durationDays,
  );

  return {
    selected: Boolean(
      hasValue(student.internshipPlanCode) ||
      hasValue(student.internshipPlan),
    ),
    conflict,
    invalidCode,
    valid,
    track,
    planCode: plan?.planCode ?? null,
    plan: plan
      ? {
          code: plan.planCode,
          planCode: plan.planCode,
          legacyCode: plan.code,
          name: plan.name,
          durationMonths: plan.durationMonths,
          durationDays: plan.durationDays,
          amount: plan.amount,
          amountInPaise: plan.amountInPaise,
          currency: plan.currency,
        }
      : null,
  };
}

function getPaymentState(
  student: StudentRecord,
  now: Date,
  planState: ReturnType<typeof getSelectedPlan>,
) {
  const status = normalizeStatus(student.paymentStatus);

  const source = normalizeStatus(
    student.paymentVerificationSource,
  );

  const orderId = cleanString(
    student.razorpayOrderId,
    200,
  );

  const paymentId = cleanString(
    student.razorpayPaymentId,
    200,
  );

  const validOrderId = /^order_[a-zA-Z0-9]+$/.test(
    orderId,
  );

  const validPaymentId = /^pay_[a-zA-Z0-9]+$/.test(
    paymentId,
  );

  const completedAt = historicalDate(
    student.paymentCompletedAt,
    now,
  );

  const verifiedAt = historicalDate(
    student.paymentVerifiedAt,
    now,
  );

  const refundAmount = finiteNumber(
    student.paymentRefundAmount,
  );

  const invalidRefundAmount =
    hasValue(student.paymentRefundAmount) &&
    (
      refundAmount === null ||
      refundAmount < 0
    );

  const refunded =
    status === "refunded" ||
    status === "partially-refunded" ||
    hasValue(student.paymentRefundedAt) ||
    (refundAmount !== null && refundAmount > 0);

  const gatewayOrderStatus = normalizeStatus(
    student.paymentGatewayOrderStatus,
  );

  const gatewayPaymentStatus = normalizeStatus(
    student.paymentGatewayPaymentStatus,
  );

  const gatewayConflict =
    (
      Boolean(gatewayOrderStatus) &&
      gatewayOrderStatus !== "paid"
    ) ||
    (
      Boolean(gatewayPaymentStatus) &&
      gatewayPaymentStatus !== "captured"
    );

  const adminReconciliationValid =
    source !== "admin-reconciliation" ||
    (
      Boolean(
        historicalDate(student.paymentReconciledAt, now),
      ) &&
      Boolean(
        validAdminReference(student.paymentReconciledBy),
      )
    );

  const verificationEvidenceValid =
    planState.valid &&
    validOrderId &&
    validPaymentId &&
    Boolean(completedAt) &&
    Boolean(verifiedAt) &&
    completedAt !== null &&
    verifiedAt !== null &&
    verifiedAt.getTime() >= completedAt.getTime() &&
    VERIFIED_PAYMENT_SOURCES.has(source) &&
    adminReconciliationValid &&
    !gatewayConflict &&
    !invalidRefundAmount;

  const hasPaymentEvidence =
    Boolean(paymentId) ||
    hasValue(student.paymentCompletedAt) ||
    hasValue(student.paymentVerifiedAt);

  const reconciliationRequired =
    student.paymentReconciliationRequired === true ||
    invalidRefundAmount ||
    (
      status === "paid" &&
      !verificationEvidenceValid
    ) ||
    (
      hasPaymentEvidence &&
      status !== "paid" &&
      !refunded
    ) ||
    (
      Boolean(orderId) &&
      !validOrderId
    );

  const verified =
    status === "paid" &&
    verificationEvidenceValid &&
    !refunded &&
    !reconciliationRequired;

  return {
    status: status || "unpaid",
    verified,
    refunded,
    reconciliationRequired,
    hasPaymentEvidence,
    hasExistingOrder: Boolean(orderId),
    validOrderId,
    orderId,
    amount: planState.plan?.amount ?? null,
    amountInPaise:
      planState.plan?.amountInPaise ?? null,
    currency: planState.plan?.currency ?? "INR",
    completedAt: completedAt?.toISOString() ?? null,
    verifiedAt: verifiedAt?.toISOString() ?? null,
    receiptEmailSent:
      verified &&
      student.receiptEmailSent === true &&
      Boolean(
        historicalDate(student.receiptEmailSentAt, now),
      ),
  };
}

async function verifyLedger(student: StudentRecord, planState: ReturnType<typeof getSelectedPlan>): Promise<boolean> {
  if (!planState.valid || !planState.plan || !hasStudentVerifiedPayment(student as Parameters<typeof hasStudentVerifiedPayment>[0])) return false;
  const records = await Payment.find()
    .where("orderId", student.razorpayOrderId)
    .where("paymentId", student.razorpayPaymentId)
    .limit(2)
    .maxTimeMS(8000)
    .exec();
  if (records.length !== 1) return false;
  const payment = records[0];
  const record = asRecord(payment.toObject());
  const owner = String(record.studentId ?? "");
  const email = cleanString(student.email, 254).toLowerCase();
  const verifiedAt = historicalDate(record.verifiedAt, new Date());
  if (student.flowVersion === 2) {
    if (!hasPaymentSelectionIdentity(payment) || record.applicantId !== student.applicantId ||
      String(record.selectionAssessmentId ?? "") !== String(student.selectionAssessmentId ?? "") ||
      String(record.selectionAttemptId ?? "") !== String(student.selectionAttemptId ?? "") ||
      normalizeAssessmentDomain(cleanString(record.applicationDomain, 180)) !== normalizeAssessmentDomain(cleanString(student.applicationDomain || student.selectionAssessmentDomain, 180)) ||
      record.selectionScore !== student.assessmentScore || record.selectionPassingMarks !== student.assessmentPassingScore ||
      isoDate(record.selectionResultDeclaredAt) !== isoDate(student.resultDeclaredAt)) return false;
  } else if (record.flowVersion === 2) return false;
  return (owner === String(student._id) || owner === student.studentId) &&
    Boolean(student.applicationId) && String(record.applicationId ?? "") === String(student.applicationId) && String(record.internshipId ?? "") === String(student.internshipId ?? "") &&
    Boolean(email) && cleanString(record.email, 254).toLowerCase() === email &&
    normalizeInternshipPlanCode(record.planCode) === planState.planCode &&
    finiteNumber(record.planDurationDays) === planState.plan.durationDays &&
    finiteNumber(record.amount) === planState.plan.amount &&
    record.currency === "INR" && normalizeStatus(record.status) === "success" &&
    record.reconciliationRequired !== true && !["pending", "processing", "failed"].includes(normalizeStatus(record.reconciliationStatus)) &&
    !record.archivedAt && (finiteNumber(record.totalRefundedAmount) ?? 0) === 0 &&
    (finiteNumber(record.totalRefundedAmountInPaise) ?? 0) === 0 && Boolean(verifiedAt) && hasVerifiedPaymentEvidence(payment);
}

function getOperationsState(
  student: StudentRecord,
  now: Date,
  paymentState: ReturnType<typeof getPaymentState>,
  applicationApproved: boolean,
  assessmentPassed: boolean,
) {
  const approvalStatus = normalizeStatus(
    student.studentOpsApprovalStatus,
  );

  const status = normalizeStatus(
    student.studentOpsStatus,
  );

  const approvedAt = historicalDate(
    student.studentOpsApprovedAt,
    now,
  );

  const approvalEvidenceValid =
    approvalStatus === "approved" &&
    Boolean(approvedAt) &&
    Boolean(
      validAdminReference(student.studentOpsApprovedBy),
    );

  const syncStatus = normalizeStatus(
    student.operationsSyncStatus,
  );

  const synchronized =
    syncStatus === "synced" &&
    Boolean(
      historicalDate(student.operationsLastSyncedAt, now),
    );

  const approved =
    approvalEvidenceValid &&
    applicationApproved &&
    assessmentPassed &&
    paymentState.verified &&
    !BLOCKED_OPERATIONS_STATES.has(status);

  return {
    approvalStatus: approvalStatus || "pending",
    status: status || "not-ready",
    approved,
    approvalEvidenceValid,
    approvedAt: approvedAt?.toISOString() ?? null,
    synchronized,
    syncStatus: syncStatus || "pending",
    rejected: approvalStatus === "rejected",
    suspended: status === "suspended",
    pendingReview:
      applicationApproved &&
      assessmentPassed &&
      paymentState.verified &&
      approvalStatus === "pending" &&
      !BLOCKED_OPERATIONS_STATES.has(status),
    requiresReview:
      (
        approvalStatus === "approved" &&
        !approvalEvidenceValid
      ) ||
      (
        paymentState.verified &&
        syncStatus === "failed"
      ),
  };
}

function getInternshipPeriod(
  student: StudentRecord,
  now: Date,
  planState: ReturnType<typeof getSelectedPlan>,
) {
  const startedAt = safeDate(student.internshipStartedAt);

  const endsAt = safeDate(student.internshipEndsAt);

  const status = normalizeStatus(student.internshipStatus);

  const expectedDurationMs =
    (planState.plan?.durationDays ?? 0) *
    24 *
    60 *
    60 *
    1000;

  const valid =
    Boolean(startedAt) &&
    Boolean(endsAt) &&
    startedAt !== null &&
    endsAt !== null &&
    expectedDurationMs > 0 &&
    endsAt.getTime() - startedAt.getTime() ===
      expectedDurationMs;

  const completed = status === "completed";

  const expired =
    !completed &&
    (
      status === "expired" ||
      hasValue(student.internshipExpiredAt) ||
      (
        endsAt !== null &&
        endsAt.getTime() <= now.getTime()
      )
    );

  const active =
    valid &&
    !completed &&
    !expired &&
    startedAt !== null &&
    endsAt !== null &&
    startedAt.getTime() <= now.getTime() &&
    endsAt.getTime() > now.getTime();

  const seconds = valid && !completed && !expired
    ? remainingSeconds(endsAt, now)
    : 0;

  return {
    valid,
    active,
    completed,
    expired,
    startedAt: startedAt?.toISOString() ?? null,
    endsAt: endsAt?.toISOString() ?? null,
    completedAt: isoDate(student.internshipCompletedAt),
    durationDays: planState.plan?.durationDays ?? 0,
    remainingSeconds: seconds,
    remainingDays: Math.ceil(seconds / 86400),
  };
}

function getDashboardState(
  student: StudentRecord,
  now: Date,
  paymentState: ReturnType<typeof getPaymentState>,
  operationsState: ReturnType<typeof getOperationsState>,
  internshipPeriod: ReturnType<typeof getInternshipPeriod>,
  applicationApproved: boolean,
  assessmentPassed: boolean,
  emailVerified: boolean,
) {
  const status = normalizeStatus(student.dashboardStatus);

  const internshipStatus = normalizeStatus(
    student.internshipStatus,
  );

  const dashboardStudentId = cleanString(
    student.dashboardStudentId,
    100,
  );

  const generatedAt = historicalDate(
    student.dashboardCredentialsGeneratedAt,
    now,
  );

  const credentialsExpiresAt = safeDate(
    student.dashboardCredentialsExpiresAt,
  );

  const passwordChangedAt = historicalDate(
    student.dashboardPasswordChangedAt,
    now,
  );

  const credentialsGenerated =
    student.dashboardCredentialsGenerated === true &&
    Boolean(dashboardStudentId) &&
    Boolean(generatedAt);

  const passwordChanged =
    student.dashboardMustChangePassword === false &&
    passwordChangedAt !== null &&
    generatedAt !== null &&
    passwordChangedAt.getTime() >= generatedAt.getTime();

  const mustChangePassword =
    credentialsGenerated && !passwordChanged;

  const maximumCredentialDuration =
    student.flowVersion === 2 && internshipPeriod.endsAt && generatedAt
      ? Math.max(0, new Date(internshipPeriod.endsAt).getTime() - generatedAt.getTime())
      : INTERNSHIP_FLOW_LIMITS.INITIAL_CREDENTIALS_DAYS * 86400000;

  const credentialsWindowValid =
    generatedAt !== null &&
    credentialsExpiresAt !== null &&
    credentialsExpiresAt.getTime() >
      generatedAt.getTime() &&
    credentialsExpiresAt.getTime() -
      generatedAt.getTime() <=
      maximumCredentialDuration;

  const initialCredentialsExpired =
    credentialsGenerated &&
    !passwordChanged &&
    (
      !credentialsWindowValid ||
      credentialsExpiresAt === null ||
      credentialsExpiresAt.getTime() <= now.getTime()
    );

  const lockedUntil = safeDate(
    student.dashboardLockedUntil,
  );

  const accountLocked =
    student.dashboardAccountLocked === true ||
    (
      lockedUntil !== null &&
      lockedUntil.getTime() > now.getTime()
    );

  const deactivated = hasValue(
    student.dashboardDeactivatedAt,
  );

  const activatedAt = historicalDate(
    student.dashboardActivatedAt,
    now,
  );

  const activationEvidenceValid =
    Boolean(activatedAt) &&
    Boolean(
      validAdminReference(student.dashboardActivatedBy),
    );

  const prerequisitesMet =
    emailVerified &&
    applicationApproved &&
    assessmentPassed &&
    paymentState.verified &&
    operationsState.approved &&
    operationsState.synchronized &&
    credentialsGenerated &&
    !initialCredentialsExpired &&
    !accountLocked &&
    !deactivated &&
    internshipPeriod.active &&
    !TERMINAL_INTERNSHIP_STATES.has(internshipStatus);

  const active =
    prerequisitesMet &&
    activationEvidenceValid &&
    status === "active" &&
    student.dashboardLoginEnabled === true &&
    operationsState.status === "active" &&
    internshipStatus === "active";

  const activationEligible =
    prerequisitesMet &&
    operationsState.status === "approved" &&
    (
      status === "locked" ||
      status === "pending"
    ) &&
    student.dashboardLoginEnabled !== true;

  const effectiveStatus =
    active
      ? "active"
      : internshipPeriod.completed
        ? "completed"
        : (
          status === "suspended" ||
          operationsState.suspended
        )
          ? "suspended"
          : (
            status === "pending" &&
            paymentState.verified &&
            operationsState.approved
          )
            ? "pending"
            : "locked";

  return {
    status: effectiveStatus,
    active,
    accessAllowed: active,
    learningAccessAllowed:
      active && !mustChangePassword,
    activationEligible,
    loginEnabled: active,
    credentialsGenerated,
    credentialsEmailSent:
      credentialsGenerated &&
      student.dashboardCredentialsEmailSent === true,
    credentialsGeneratedAt:
      generatedAt?.toISOString() ?? null,
    credentialsExpiresAt:
      credentialsExpiresAt?.toISOString() ?? null,
    credentialsRemainingSeconds:
      credentialsGenerated &&
      !passwordChanged &&
      !initialCredentialsExpired
        ? remainingSeconds(credentialsExpiresAt, now)
        : 0,
    initialCredentialsExpired,
    mustChangePassword,
    passwordChanged,
    accountLocked,
    deactivated,
    activatedAt: activatedAt?.toISOString() ?? null,
    dashboardStudentId:
      active ? dashboardStudentId : null,
  };
}

function getWorkflowStep(input: {
  student: StudentRecord;
  emailVerified: boolean;
  applicationApproved: boolean;
  assessment: ReturnType<typeof getAssessmentState>;
  planState: ReturnType<typeof getSelectedPlan>;
  payment: ReturnType<typeof getPaymentState>;
  operations: ReturnType<typeof getOperationsState>;
  period: ReturnType<typeof getInternshipPeriod>;
  dashboard: ReturnType<typeof getDashboardState>;
  selectionExpired: boolean;
  selectionValid: boolean;
  canSelectInternship: boolean;
  paymentReady: boolean;
  canResumeCheckout: boolean;
  reconciliationRequired: boolean;
}): WorkflowStep {
  const {
    student,
    emailVerified,
    applicationApproved,
    assessment,
    planState,
    payment,
    operations,
    period,
    dashboard,
    selectionExpired,
    selectionValid,
    canSelectInternship,
    paymentReady,
    canResumeCheckout,
    reconciliationRequired,
  } = input;

  if (!emailVerified) {
    return "EMAIL_VERIFICATION";
  }

  if (
    reconciliationRequired ||
    payment.refunded
  ) {
    return "PAYMENT_RECONCILIATION";
  }

  if (!applicationApproved) {
    const applicationStatus = normalizeStatus(
      student.applicationStatus,
    );

    const approvalStatus = normalizeStatus(
      student.adminApprovalStatus,
    );

    return (
      BLOCKED_APPLICATION_STATES.has(applicationStatus) ||
      BLOCKED_APPLICATION_STATES.has(approvalStatus) ||
      approvalStatus === "approved"
    )
      ? "APPLICATION_REVIEW"
      : "MAIN_ADMIN_APPROVAL";
  }

  if (assessment.requiresReview) {
    return "ASSESSMENT_REVIEW";
  }

  if (!assessment.passed) {
    if (
      assessment.resultStatus === "failed" ||
      assessment.assessmentStatus === "failed"
    ) {
      return "ASSESSMENT_REVIEW";
    }

    return (
      assessment.assessmentStatus === "submitted" ||
      assessment.assessmentStatus === "completed" ||
      assessment.assessmentStatus === "evaluated" ||
      assessment.assessmentStatus === "passed"
    )
      ? "ASSESSMENT_RESULT"
      : "ASSESSMENT";
  }

  if (period.completed) {
    return "INTERNSHIP_COMPLETED";
  }

  if (period.expired) {
    return "INTERNSHIP_EXPIRED";
  }

  if (
    operations.rejected ||
    operations.suspended ||
    operations.requiresReview
  ) {
    return "OPERATIONS_REVIEW";
  }

  if (
    planState.conflict ||
    planState.invalidCode ||
    (planState.selected && !planState.valid)
  ) {
    return "CONTACT_SUPPORT";
  }

  if (!payment.verified) {
    if (selectionExpired) {
      return "INTERNSHIP_EXPIRED";
    }

    if (!selectionValid) {
      return "CONTACT_SUPPORT";
    }

    if (canResumeCheckout) {
      return "RESUME_PAYMENT";
    }

    if (paymentReady) {
      return "PAYMENT";
    }

    if (payment.hasExistingOrder) {
      return "PAYMENT_REVIEW";
    }

    if (canSelectInternship) {
      return "SELECT_INTERNSHIP";
    }

    return "CONTACT_SUPPORT";
  }

  if (!operations.approved) {
    return operations.pendingReview
      ? "OPERATIONS_APPROVAL"
      : "OPERATIONS_REVIEW";
  }

  if (!operations.synchronized) {
    return "OPERATIONS_REVIEW";
  }

  if (
    dashboard.deactivated ||
    dashboard.accountLocked ||
    dashboard.initialCredentialsExpired
  ) {
    return "CONTACT_SUPPORT";
  }

  if (!dashboard.credentialsGenerated) {
    return "DASHBOARD_CREDENTIALS";
  }

  if (!dashboard.active) {
    return "DASHBOARD_ACTIVATION";
  }

  if (dashboard.mustChangePassword) {
    return "DASHBOARD_PASSWORD_CHANGE";
  }

  return "DASHBOARD";
}

function getServiceFailureStatus(
  code: string,
): number {
  const normalized = code.toUpperCase();

  if (
    normalized.includes("INTERNAL_SERVER") ||
    normalized.includes("CONFIGURATION_MISSING")
  ) {
    return 500;
  }

  if (
    normalized.includes("TEMPORARILY_UNAVAILABLE") ||
    normalized.includes("DATABASE_UNAVAILABLE")
  ) {
    return 503;
  }

  if (normalized.includes("NOT_FOUND")) {
    return 404;
  }

  if (
    normalized.includes("AUTH_REQUIRED") ||
    normalized.includes("INVALID_SESSION") ||
    normalized.includes("INVALID_STUDENT_SESSION")
  ) {
    return 401;
  }

  if (
    normalized.includes("WINDOW_EXPIRED") ||
    normalized.includes("SESSION_EXPIRED")
  ) {
    return 410;
  }

  if (
    normalized.includes("CONFLICT") ||
    normalized.includes("RECONCILIATION") ||
    normalized.includes("ALREADY") ||
    normalized.includes("STATE")
  ) {
    return 409;
  }

  if (
    normalized.includes("NOT_ELIGIBLE") ||
    normalized.includes("NOT_ALLOWED") ||
    normalized.includes("NOT_APPROVED") ||
    normalized.includes("LOCKED") ||
    normalized.includes("LOGIN_DISABLED") ||
    normalized.includes("CREDENTIALS_EXPIRED") ||
    normalized.includes("ACCESS_DENIED")
  ) {
    return 403;
  }

  if (normalized.includes("INVALID")) {
    return 400;
  }

  return 422;
}

function getPublicServiceMessage(
  statusCode: number,
): string {
  switch (statusCode) {
    case 401:
      return "Please log in again.";

    case 403:
      return "Your account is not eligible for this internship action.";

    case 404:
      return "Your internship record could not be found.";

    case 409:
      return "Your internship record requires verification. Refresh and try again.";

    case 410:
      return "Your internship selection session has expired.";

    case 503:
      return "The internship service is temporarily unavailable.";

    default:
      return "Unable to load internship details. Please try again.";
  }
}

function getPublicEligibility(
  value: unknown,
): PlainRecord {
  const eligibility = asRecord(value);

  return {
    eligible: eligibility.eligible === true,
    applicationApproved:
      eligibility.applicationApproved === true,
    assessmentPassed:
      eligibility.assessmentPassed === true,
    reason: cleanString(eligibility.reason, 500),
    reasonCode: cleanString(
      eligibility.reasonCode,
      100,
    ),
  };
}

function getPublicInternshipStatus(
  value: unknown,
): PlainRecord {
  const status = asRecord(value);

  const allowedFields = [
    "studentId",
    "applicationId",
    "fullName",
    "email",
    "applicationStatus",
    "adminApprovalStatus",
    "assessmentStatus",
    "assessmentScore",
    "assessmentPassingScore",
    "resultStatus",
    "internshipApplicationAllowed",
    "internshipStatus",
    "internshipTrack",
    "internshipPlan",
    "internshipPlanCode",
    "internshipDurationMonths",
    "internshipDurationDays",
    "internshipSelectionAt",
    "internshipSelectionWindowStartedAt",
    "internshipSelectionDeadlineAt",
    "internshipSelectionExpiredAt",
    "internshipSelectionWindowExpired",
    "internshipStartedAt",
    "internshipEndsAt",
    "internshipCompletedAt",
    "internshipExpiredAt",
    "startPreference",
    "paymentStatus",
    "paymentAmount",
    "paymentCurrency",
    "paymentCompletedAt",
    "paymentVerifiedAt",
    "paymentFailedAt",
    "paymentExpiredAt",
    "paymentRefundedAt",
    "receiptEmailSent",
    "receiptEmailSentAt",
    "razorpayCheckoutCreatedAt",
    "razorpayCheckoutExpiresAt",
    "studentOpsApprovalStatus",
    "studentOpsStatus",
    "studentOpsApprovedAt",
    "dashboardStatus",
    "dashboardLoginEnabled",
    "dashboardCredentialsGenerated",
    "dashboardCredentialsGeneratedAt",
    "dashboardCredentialsExpiresAt",
    "dashboardCredentialsEmailSent",
    "dashboardMustChangePassword",
    "dashboardActivatedAt",
    "dashboardStudentId",
    "selectionRemainingSeconds",
    "checkoutRemainingSeconds",
    "remainingDays",
  ];

  const output: PlainRecord = {};

  for (const key of allowedFields) {
    const field = status[key];

    if (field instanceof Date) {
      output[key] = isoDate(field);
      continue;
    }

    if (
      field === null ||
      typeof field === "boolean" ||
      (
        typeof field === "number" &&
        Number.isFinite(field)
      )
    ) {
      output[key] = field;
      continue;
    }

    if (typeof field === "string") {
      output[key] = cleanString(field, 500);
    }
  }

  return output;
}

function handleApiError(
  error: unknown,
  requestId: string,
): NextResponse {
  if (error instanceof InternshipStatusApiError) {
    return failure(
      error.code,
      error.message,
      error.statusCode,
      requestId,
    );
  }

  if (
    error instanceof Error &&
    (
      error.name === "MongoServerSelectionError" ||
      error.name === "MongooseServerSelectionError" ||
      error.name === "MongoNetworkError" ||
      error.name === "MongoNetworkTimeoutError"
    )
  ) {
    return failure(
      "SERVICE_TEMPORARILY_UNAVAILABLE",
      "The internship service is temporarily unavailable. Please try again.",
      503,
      requestId,
    );
  }

  console.error("[STUDENT_INTERNSHIPS_API]", {
    requestId,
    errorName:
      error instanceof Error
        ? error.name
        : "UnknownError",
  });

  return failure(
    "INTERNAL_SERVER_ERROR",
    "Unable to load internship details right now.",
    500,
    requestId,
  );
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = getRequestId();

  try {
    assertTrustedReadOrigin(request);
    if (!["", "?include=plans"].includes(new URL(request.url).search)) throw new InternshipStatusApiError("INVALID_QUERY", "Query parameters are not supported.", 400);

    await connectDB();

    const authenticated = await authenticateStudent(
      request,
    );

    const initialStudent = await resolveStudent(
      authenticated.userId,
    );

    assertStudentAccountAvailable(
      initialStudent,
      new Date(),
      authenticated.applicantStatusOnly,
    );

    const statusOnly = authenticated.applicantStatusOnly;
    const [result, readinessResult] = await Promise.all([
      statusOnly
        ? Promise.resolve({ success: true as const, code: "STATUS_ONLY", data: { status: { studentId: initialStudent.studentId, applicationId: initialStudent.applicationId }, eligibility: { eligible: false, reason: "Applicant status access only." } } })
        : getInternshipSummary(initialStudent.studentId),
      statusOnly
        ? Promise.resolve({ success: false as const, data: null })
        : getInternshipPaymentReadiness(initialStudent.studentId),
    ]);

    if (!result.success || !result.data) {
      const code =
        cleanString(result.code, 100) ||
        "INTERNSHIP_DATA_UNAVAILABLE";

      const statusCode = getServiceFailureStatus(code);

      return failure(
        code,
        getPublicServiceMessage(statusCode),
        statusCode,
        requestId,
      );
    }

    const student = await resolveStudent(
      authenticated.userId,
    );

    const now = new Date();

    assertStudentAccountAvailable(student, now, statusOnly);

    if (
      String(student._id) !==
        String(initialStudent._id) ||
      student.studentId !== initialStudent.studentId
    ) {
      throw new InternshipStatusApiError(
        "STUDENT_IDENTITY_CONFLICT",
        "Your student identity changed. Please log in again.",
        409,
      );
    }

    const initialUpdatedAt = isoDate(
      initialStudent.updatedAt,
    );

    const currentUpdatedAt = isoDate(
      student.updatedAt,
    );

    let snapshotChanged =
      !initialUpdatedAt ||
      !currentUpdatedAt ||
      initialUpdatedAt !== currentUpdatedAt ||
      initialStudent.__v !== student.__v;

    const summaryStatus = asRecord(result.data.status);

    if (
      normalizeStudentId(summaryStatus.studentId) !==
      student.studentId
    ) {
      throw new InternshipStatusApiError(
        "INTERNSHIP_IDENTITY_CONFLICT",
        "Your internship record could not be verified.",
        409,
      );
    }

    const summaryApplicationId = cleanString(
      summaryStatus.applicationId,
      100,
    );

    const applicationId = cleanString(
      student.applicationId,
      100,
    );

    if (
      summaryApplicationId &&
      applicationId &&
      summaryApplicationId !== applicationId
    ) {
      throw new InternshipStatusApiError(
        "APPLICATION_IDENTITY_CONFLICT",
        "Your internship application requires synchronization.",
        409,
      );
    }

    const emailVerified = hasVerifiedEmail(student);

    let applicationApproved = hasMainAdminApproval(
      student,
      now,
    );

    const assessment = getAssessmentState(student);
    const Attempt = await getAssessmentAttemptModel();
    const v2 = student.flowVersion === 2;
    const attemptId = String(student.selectionAttemptId ?? "");
    const attempt = v2 && !isObjectId(attemptId) ? null : await Attempt.findOne({ studentId: String(student._id), ...(v2 ? { _id: attemptId } : {}) }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
    const officialEligibility = attempt ? getVerifiedAssessmentPlanEligibility(attempt, now) : null;
    const normalizeDomain = (value: unknown) => normalizeAssessmentDomain(cleanString(value, 180));
    const assignedDomainName = cleanString(student.applicationDomain || student.selectionAssessmentDomain || student.assessmentDomain || student.selectedInternshipDomain || student.internshipDomain || student.selectedDomain || student.internshipTrack, 180);
    const assignedDomain = normalizeDomain(assignedDomainName);
    const domainMatches = Boolean(assignedDomain) && [student.applicationDomain, student.selectionAssessmentDomain, student.assessmentDomain, student.internshipTrack, student.selectedInternshipDomain, student.internshipDomain, student.selectedDomain].filter(hasValue).every(value => normalizeDomain(value) === assignedDomain);
    const identityMatches = !v2 || Boolean(attempt && attempt.flowVersion === 2 && attempt.assessmentKind === "selection" && student.applicantId && assignedDomain && student.selectionAssessmentDomain && attempt.applicantId === student.applicantId && String(attempt.applicationId ?? "") === String(student.applicationId ?? "") && isObjectId(String(student.selectionAssessmentId ?? "")) && String(attempt.assessmentRef) === String(student.selectionAssessmentId));
    let applicationPlanConsistent = true;
    let applicationPaymentOpen = true;
    if (v2) {
      const applications = await Application.find({ applicationId, flowVersion: 2 })
        .select("applicationId applicantId studentId email emailVerified status applicantAccessStatus approvedBy approvedAt internshipDomain internshipTrack selectionAssessmentId selectionAttemptId selectionAssessmentDomain selectionAssessmentMarks selectionPassingMarks selectionCompletedAt assessmentStatus internshipId planCode durationMonths price priceInPaise currency paymentStatus paymentId paymentPaidAt enrollmentReviewStatus")
        .limit(2).maxTimeMS(8000).lean().exec();
      const application = asRecord(applications[0]);
      applicationApproved = applicationApproved && applications.length === 1 &&
        application.status === "approved" && (statusOnly || application.applicantAccessStatus === "active") &&
        application.emailVerified === true && application.applicantId === student.applicantId &&
        application.studentId === student.studentId &&
        cleanString(application.email, 254).toLowerCase() === cleanString(student.email, 254).toLowerCase() &&
        String(application.approvedBy ?? "") === String(student.adminApprovedBy ?? "") &&
        Boolean(historicalDate(application.approvedAt, now)) &&
        isoDate(application.approvedAt) === isoDate(student.adminApprovedAt) &&
        normalizeDomain(application.internshipDomain || application.internshipTrack) === assignedDomain;
      const savedPlan = getSelectedPlan(student);
      applicationPlanConsistent = savedPlan.selected
        ? Boolean(savedPlan.valid && savedPlan.plan && String(application.internshipId ?? "") === String(student.internshipId ?? "") && normalizeInternshipPlanCode(application.planCode) === savedPlan.planCode && application.durationMonths === savedPlan.plan.durationMonths && application.price === savedPlan.plan.amount && application.priceInPaise === savedPlan.plan.amountInPaise && application.currency === savedPlan.plan.currency)
        : !hasValue(application.planCode) && !hasValue(application.internshipId);
      const applicationPaymentStatus = normalizeStatus(application.paymentStatus);
      const applicationReviewStatus = normalizeStatus(application.enrollmentReviewStatus);
      const applicationPaymentNotStarted =
        !savedPlan.selected &&
        applicationPaymentStatus === "not-required";
      applicationPaymentOpen =
        (applicationPaymentNotStarted || ["unpaid", "pending", "failed", "expired"].includes(applicationPaymentStatus)) &&
        !hasValue(application.paymentId) &&
        !hasValue(application.paymentPaidAt) &&
        (!hasValue(application.enrollmentReviewStatus) || applicationReviewStatus === "not-ready");
      if (assessment.passed && (application.assessmentStatus !== "passed" ||
        String(application.selectionAssessmentId ?? "") !== String(student.selectionAssessmentId ?? "") ||
        String(application.selectionAttemptId ?? "") !== attemptId ||
        normalizeDomain(application.selectionAssessmentDomain) !== assignedDomain ||
        application.selectionAssessmentMarks !== assessment.score || application.selectionPassingMarks !== assessment.passingScore ||
        isoDate(application.selectionCompletedAt) !== isoDate(student.resultDeclaredAt))) {
        assessment.passed = false;
        assessment.requiresReview = true;
      }
    }
    const officialPass = Boolean(attempt && officialEligibility?.selectionDeadline && attempt.status === "passed" && attempt.totalScore === assessment.score && attempt.passingMarks === assessment.passingScore && domainMatches && identityMatches && normalizeDomain(attempt.domain) === assignedDomain && (!v2 || attempt.domainKey === assignedDomain) && isoDate(attempt.resultDeclaredAt) === isoDate(student.resultDeclaredAt));
    assessment.passed = assessment.passed && officialPass;
    assessment.requiresReview = assessment.requiresReview || (assessment.resultStatus === "passed" && !assessment.passed);

    const planState = getSelectedPlan(student);

    const payment = getPaymentState(
      student,
      now,
      planState,
    );

    if (payment.verified && !(await verifyLedger(student, planState))) {
      payment.verified = false;
      payment.reconciliationRequired = true;
    }

    const operations = getOperationsState(
      student,
      now,
      payment,
      applicationApproved,
      assessment.passed,
    );

    const period = getInternshipPeriod(
      student,
      now,
      planState,
    );

    const dashboard = getDashboardState(
      student,
      now,
      payment,
      operations,
      period,
      applicationApproved,
      assessment.passed,
      emailVerified,
    );

    const selectionWindow =
      getInternshipSelectionWindow(student, now);

    const checkoutWindow =
      getInternshipCheckoutWindow(student, now);

    const selectionStartedAt = safeDate(
      selectionWindow.startedAt,
    );

    const storedDeadline = safeDate(selectionWindow.deadlineAt);
    const officialDeadline = officialEligibility?.selectionDeadline ?? null;
    const credentialsDeadline = safeDate(student.credentialsExpiresAt);
    const journeyDeadline = safeDate(student.journeyExpiresAt);
    const selectionDeadlineAt = storedDeadline && officialDeadline && (!v2 || credentialsDeadline)
      ? new Date(Math.min(storedDeadline.getTime(), officialDeadline.getTime(), (v2 ? credentialsDeadline?.getTime() : undefined) ?? Infinity, (v2 ? journeyDeadline?.getTime() : undefined) ?? Infinity)) : null;

    const maximumSelectionDuration =
      INTERNSHIP_FLOW_LIMITS.PLAN_SELECTION_HOURS *
      60 *
      60 *
      1000;

    const selectionValid =
      selectionWindow.valid &&
      selectionStartedAt !== null &&
      selectionDeadlineAt !== null &&
      selectionStartedAt.getTime() <= now.getTime() &&
      selectionDeadlineAt.getTime() >
        selectionStartedAt.getTime() &&
      selectionStartedAt.getTime() === safeDate(attempt?.resultDeclaredAt)?.getTime() &&
      officialDeadline !== null &&
      officialDeadline.getTime() - selectionStartedAt.getTime() === maximumSelectionDuration &&
      (storedDeadline?.getTime() === officialDeadline.getTime() ||
        (v2 && safeDate(student.credentialsExpiresAt) !== null &&
          storedDeadline?.getTime() === Math.min(
            officialDeadline.getTime(),
            safeDate(student.credentialsExpiresAt)!.getTime(),
          )));

    const retryDeadline = selectionDeadlineAt && (!v2 || credentialsDeadline) && (!hasValue(student.journeyExpiresAt) || journeyDeadline) && (!hasValue(student.credentialsExpiresAt) || credentialsDeadline)
      ? new Date(Math.min(selectionDeadlineAt.getTime(), credentialsDeadline?.getTime() ?? Infinity, journeyDeadline?.getTime() ?? Infinity))
      : null;
    const retryExpired = !retryDeadline || retryDeadline.getTime() <= now.getTime();
    const dob = safeDate(student.dateOfBirth);
    const dateOfBirthRecorded = Boolean(dob && dob.getTime() < now.getTime() && dob.getUTCFullYear() >= 1900);

    const selectionExpired =
      student.journeyExpired === true ||
      student.internshipSelectionWindowOpen === false ||
      student.internshipSelectionWindowExpired === true ||
      hasValue(student.internshipSelectionExpiredAt) ||
      (
        selectionDeadlineAt !== null &&
        selectionDeadlineAt.getTime() <= now.getTime()
      ) ||
      (
        selectionValid &&
        selectionWindow.expired
      );

    const checkoutCreatedAt = safeDate(
      checkoutWindow.createdAt,
    );

    const checkoutExpiresAt = safeDate(
      checkoutWindow.expiresAt,
    );

    const maximumCheckoutDuration =
      INTERNSHIP_FLOW_LIMITS.CHECKOUT_MINUTES *
      60 *
      1000;

    const checkoutValid =
      checkoutWindow.valid &&
      checkoutCreatedAt !== null &&
      checkoutExpiresAt !== null &&
      checkoutCreatedAt.getTime() <= now.getTime() &&
      checkoutExpiresAt.getTime() >
        checkoutCreatedAt.getTime() &&
      checkoutExpiresAt.getTime() -
        checkoutCreatedAt.getTime() <=
        maximumCheckoutDuration &&
      selectionDeadlineAt !== null &&
      checkoutExpiresAt.getTime() <=
        selectionDeadlineAt.getTime();

    const checkoutExpired =
      payment.hasExistingOrder &&
      (
        !checkoutValid ||
        checkoutWindow.expired ||
        checkoutExpiresAt === null ||
        checkoutExpiresAt.getTime() <= now.getTime()
      );

    const selectionRemainingSeconds =
      selectionValid && !selectionExpired && !retryExpired
        ? remainingSeconds(retryDeadline, now)
        : 0;

    const checkoutRemainingSeconds =
      checkoutValid &&
      !checkoutExpired &&
      !selectionExpired &&
      payment.hasExistingOrder &&
      payment.status === "pending"
        ? Math.min(
            remainingSeconds(checkoutExpiresAt, now),
            selectionRemainingSeconds,
          )
        : 0;

    const internshipStatus = normalizeStatus(
      student.internshipStatus,
    );

    const serviceEligibility = getPublicEligibility(
      result.data.eligibility,
    );

    const readiness =
      readinessResult.success && readinessResult.data
        ? asRecord(readinessResult.data)
        : {};

    const latestStudent = await resolveStudent(authenticated.userId);
    assertStudentAccountAvailable(latestStudent, new Date(), statusOnly);
    snapshotChanged = snapshotChanged || String(latestStudent._id) !== String(student._id) || isoDate(latestStudent.updatedAt) !== currentUpdatedAt || latestStudent.__v !== student.__v;
    const readinessAvailable =
      readinessResult.success === true &&
      Boolean(readinessResult.data) &&
      !snapshotChanged;

    const checkoutRevision = finiteNumber(student.checkoutRevision) ?? 0;
    const checkoutLifecycle = normalizeStatus(student.checkoutLifecycleStatus);
    const checkoutClosed = ["cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"].includes(checkoutLifecycle) || hasValue(student.checkoutClosedAt);
    const checkoutLedger = payment.hasExistingOrder && payment.validOrderId
      ? await Payment.find({ orderId: payment.orderId }).limit(2).maxTimeMS(8000).lean().exec()
      : [];
    const ledger = asRecord(checkoutLedger[0]);
    let closureCandidate = !statusOnly && !snapshotChanged && applicationApproved && assessment.passed && selectionValid && !selectionExpired && !payment.verified && !payment.refunded && !payment.hasPaymentEvidence && !payment.reconciliationRequired && payment.hasExistingOrder && planState.valid && Number.isSafeInteger(checkoutRevision) && checkoutRevision >= 0 && checkoutLedger.length === 1 && (String(ledger.studentId ?? "") === student.studentId || String(ledger.studentId ?? "") === String(student._id)) && ledger.applicationId === student.applicationId && String(ledger.internshipId ?? "") === String(student.internshipId ?? "") && Boolean(student.paymentAttemptGroupId) && ledger.attemptGroupId === student.paymentAttemptGroupId && !ledger.paymentId && !ledger.verifiedAt && !ledger.refundedAt && (finiteNumber(ledger.totalRefundedAmount) ?? 0) === 0 && (!Array.isArray(ledger.paymentAttempts) || ledger.paymentAttempts.every(value => !["authorized", "captured", "refunded"].includes(normalizeStatus(asRecord(value).status)))) && !ledger.archivedAt && ledger.reconciliationRequired !== true && ledger.requiresPaymentReconciliation !== true && !["pending", "processing", "failed"].includes(normalizeStatus(ledger.reconciliationStatus)) && ["pending", "failed", "expired"].includes(normalizeStatus(ledger.status)) && ["pending", "failed", "expired"].includes(payment.status) && !["authorized", "captured"].includes(normalizeStatus(ledger.gatewayPaymentStatus));
    const finalStudent = await resolveStudent(authenticated.userId);
    assertStudentAccountAvailable(finalStudent, new Date(), statusOnly);
    snapshotChanged = snapshotChanged || finalStudent.studentId !== student.studentId || isoDate(finalStudent.updatedAt) !== currentUpdatedAt || finalStudent.__v !== student.__v || Boolean(retryDeadline && retryDeadline.getTime() <= Date.now() && !retryExpired);
    closureCandidate = closureCandidate && !snapshotChanged && !retryExpired && applicationPlanConsistent && applicationPaymentOpen;
    const reconciliationRequired = payment.reconciliationRequired || (!payment.verified && readiness.reconciliationRequired === true && !closureCandidate) || (payment.hasExistingOrder && !payment.verified && !payment.refunded && !closureCandidate && (checkoutExpired || selectionExpired || !planState.valid || payment.status !== "pending"));

    const lifecycleAllowsSelection =
      !BLOCKED_SELECTION_STATES.has(internshipStatus) &&
      !BLOCKED_OPERATIONS_STATES.has(operations.status) &&
      operations.approvalStatus === "pending" &&
      !operations.approvalEvidenceValid &&
      !dashboard.credentialsGenerated &&
      student.dashboardCredentialsGenerated !== true &&
      student.dashboardLoginEnabled !== true &&
      !dashboard.deactivated &&
      !period.completed &&
      !period.expired;

    const paymentAllowsSelection =
      !payment.verified &&
      !payment.refunded &&
      !payment.hasPaymentEvidence &&
      !payment.hasExistingOrder &&
      !student.paymentAttemptGroupId &&
      !reconciliationRequired &&
      payment.status !== "paid" &&
      payment.status !== "refunded";

    const baseSelectionEligible =
      !statusOnly &&
      emailVerified &&
      applicationApproved &&
      assessment.passed &&
      student.internshipApplicationAllowed === true &&
      selectionValid &&
      !selectionExpired &&
      !retryExpired &&
      lifecycleAllowsSelection &&
      applicationPlanConsistent &&
      applicationPaymentOpen &&
      !snapshotChanged;

    const canSelectInternship =
      baseSelectionEligible &&
      paymentAllowsSelection &&
      serviceEligibility.eligible === true &&
      !planState.conflict &&
      !planState.invalidCode &&
      (!planState.selected || planState.valid);

    const eligibilityBlocker = canSelectInternship ? null
      : snapshotChanged ? "SNAPSHOT_CHANGED"
      : !emailVerified ? "EMAIL_NOT_VERIFIED"
      : !applicationApproved ? "MAIN_ADMIN_APPROVAL_UNVERIFIED"
      : !assessment.passed ? "ASSESSMENT_EVIDENCE_MISMATCH"
      : student.internshipApplicationAllowed !== true ? "SELECTION_NOT_AUTHORIZED"
      : !selectionValid ? "SELECTION_WINDOW_INVALID"
      : selectionExpired || retryExpired ? "SELECTION_WINDOW_EXPIRED"
      : !lifecycleAllowsSelection ? "ENROLLMENT_LIFECYCLE_CONFLICT"
      : !applicationPlanConsistent ? "APPLICATION_PLAN_MISMATCH"
      : !applicationPaymentOpen ? "APPLICATION_PAYMENT_NOT_OPEN"
      : !paymentAllowsSelection ? "PAYMENT_STATE_BLOCKS_SELECTION"
      : serviceEligibility.eligible !== true ? "INTERNSHIP_SERVICE_INELIGIBLE"
      : "PLAN_STATE_CONFLICT";

    const paymentReady =
      baseSelectionEligible &&
      (!v2 || dateOfBirthRecorded) &&
      planState.valid &&
      paymentAllowsSelection &&
      readinessAvailable &&
      readiness.ready === true;

    const canResumeCheckout =
      !checkoutClosed &&
      closureCandidate &&
      !ledger.checkoutClosure && !ledger.checkoutClosedAt &&
      baseSelectionEligible &&
      (!v2 || dateOfBirthRecorded) &&
      planState.valid &&
      readinessAvailable &&
      readiness.canResumeCheckout === true &&
      payment.hasExistingOrder &&
      payment.validOrderId &&
      payment.status === "pending" &&
      checkoutValid &&
      !checkoutExpired &&
      !payment.hasPaymentEvidence &&
      !payment.refunded &&
      !reconciliationRequired &&
      checkoutRemainingSeconds > 0;

    const effectiveDashboardActive: boolean = false;

    const effectivePaymentVerified =
      payment.verified &&
      !reconciliationRequired &&
      !snapshotChanged && applicationPlanConsistent && applicationApproved && assessment.passed && emailVerified;

    const effectiveOperationsApproved =
      operations.approved &&
      effectivePaymentVerified;

    const effectiveDashboard = {
      ...dashboard,
      status: effectiveDashboardActive
        ? "active"
        : dashboard.status === "active"
          ? "locked"
          : dashboard.status,
      active: effectiveDashboardActive,
      loginEnabled: effectiveDashboardActive,
      accessAllowed: effectiveDashboardActive,
      learningAccessAllowed:
        effectiveDashboardActive &&
        dashboard.learningAccessAllowed,
      activationEligible:
        false,
      dashboardStudentId:
        effectiveDashboardActive
          ? dashboard.dashboardStudentId
          : null,
    };

    const nextStep = statusOnly && (!effectivePaymentVerified || payment.refunded) ? "PAYMENT_RECONCILIATION" : snapshotChanged
      ? "CONTACT_SUPPORT"
      : effectivePaymentVerified && applicationApproved && assessment.passed
        ? (operations.rejected || operations.suspended || operations.requiresReview || operations.approved ? "OPERATIONS_REVIEW" : "OPERATIONS_APPROVAL")
        : getWorkflowStep({
          student,
          emailVerified,
          applicationApproved,
          assessment,
          planState,
          payment: {
            ...payment,
            verified: effectivePaymentVerified,
          },
          operations: {
            ...operations,
            approved: effectiveOperationsApproved,
          },
          period,
          dashboard: effectiveDashboard,
          selectionExpired: selectionExpired || retryExpired,
          selectionValid,
          canSelectInternship,
          paymentReady,
          canResumeCheckout,
          reconciliationRequired,
        });

    const publicPricing = getPublicInternshipPlans();
    const finalAuth = await authenticateStudent(request);
    if (finalAuth.userId !== authenticated.userId || finalAuth.applicantStatusOnly !== statusOnly || snapshotChanged || (retryDeadline && !retryExpired && retryDeadline.getTime() <= Date.now())) {
      throw new InternshipStatusApiError("SNAPSHOT_CHANGED", "Your account state changed. Refresh or log in again.", 409);
    }

    // Only the selection page needs catalog rows. Never use public display defaults for checkout.
    const requestedPlans = request.nextUrl.searchParams.get("include") === "plans";
    const availablePlans: { internshipId: string; planCode: string; days: number; price: number }[] = [];
    if (requestedPlans && canSelectInternship && !reconciliationRequired && !snapshotChanged) {
      const rows = await Internship.find({
        status: "active", isPublic: true, isSelectable: true, assessmentRequired: true, applicationRequired: true,
      }).select("domain assessmentDomain status isPublic isSelectable assessmentRequired applicationRequired isActive paymentRequired planCode duration durationMonths durationDays price priceInPaise currency startDate endDate maxStudents enrolledStudents")
        .sort({ sortOrder: 1, _id: 1 }).maxTimeMS(5000).lean().exec();
      for (const row of rows) {
        if (normalizeDomain(row.domain) !== assignedDomain || ("isActive" in row && row.isActive === false) || ("paymentRequired" in row && row.paymentRequired === false)) continue;
        const days = catalogDurationDays(row);
        if (typeof days !== "number" || !isInternshipAvailableForSelection({ ...row, durationDays: days }, now)) continue;
        availablePlans.push({ internshipId: String(row._id), planCode: row.planCode, days, price: row.price });
      }
    }
    const publicStatus = snapshotChanged ? {} : getPublicInternshipStatus(result.data.status);

    return json(
      {
        success: true,
        code: "INTERNSHIP_SUMMARY_LOADED",
        message: "Internship details loaded successfully.",
        data: {
          student: {
            studentId: student.studentId,
            applicationId,
            fullName: cleanString(student.fullName, 150),
            email: cleanString(student.email, 254),
            emailVerified,
            dateOfBirthRecorded,
          },
          internship: {
            ...publicStatus,
            studentId: student.studentId,
            applicationId,
            fullName: cleanString(student.fullName, 150),
            email: cleanString(student.email, 254),
            applicationStatus:
              normalizeStatus(student.applicationStatus),
            adminApprovalStatus:
              normalizeStatus(student.adminApprovalStatus),
            mainAdminApproved: applicationApproved,
            applicationDomain: assignedDomainName,
            selectionAssessmentDomain: cleanString(student.selectionAssessmentDomain || attempt?.domain, 180),
            applicantId: cleanString(student.applicantId, 100),
            flowVersion: v2 ? 2 : 1,
            assessmentStatus:
              assessment.assessmentStatus,
            assessmentScore: assessment.score,
            assessmentPassingScore:
              assessment.passingScore,
            assessmentPassed: assessment.passed,
            resultStatus: assessment.resultStatus,
            internshipApplicationAllowed:
              student.internshipApplicationAllowed === true,
            internshipStatus:
              internshipStatus || "not-started",
            internshipId: isObjectId(String(student.internshipId ?? "")) ? String(student.internshipId) : null,
            checkoutRevision,
            checkoutLifecycleStatus: checkoutLifecycle,
            internshipPlanRevision: finiteNumber(student.internshipPlanRevision) ?? 0,
            internshipTrack: assignedDomainName,
            internshipPlan:
              planState.plan?.name ?? "",
            internshipPlanCode:
              planState.planCode ?? "",
            internshipDurationMonths:
              planState.plan?.durationMonths ?? 0,
            internshipDurationDays:
              planState.plan?.durationDays ?? 0,
            internshipSelectionAt:
              isoDate(student.internshipSelectionAt),
            internshipSelectionWindowStartedAt:
              selectionStartedAt?.toISOString() ?? null,
            internshipSelectionDeadlineAt:
              retryDeadline?.toISOString() ?? null,
            internshipSelectionWindowExpired:
              selectionExpired,
            selectionRemainingSeconds,
            selectionDeadlineAt: selectionDeadlineAt?.toISOString() ?? null,
            paymentRetryDeadlineAt: retryDeadline?.toISOString() ?? null,
            paymentRetryRemainingSeconds: selectionRemainingSeconds,
            dateOfBirthRecorded,
            internshipStartedAt: period.startedAt,
            internshipEndsAt: period.endsAt,
            internshipCompletedAt: period.completedAt,
            remainingDays: period.remainingDays,
            paymentStatus: payment.status,
            paymentAmount:
              planState.plan?.amount ?? 0,
            paymentCurrency:
              planState.plan?.currency ?? "INR",
            paymentVerified: effectivePaymentVerified,
            paymentCompletedAt: payment.completedAt,
            paymentVerifiedAt: payment.verifiedAt,
            paymentReconciliationRequired:
              reconciliationRequired,
            receiptEmailSent:
              effectivePaymentVerified &&
              payment.receiptEmailSent,
            razorpayCheckoutCreatedAt:
              checkoutCreatedAt?.toISOString() ?? null,
            razorpayCheckoutExpiresAt:
              checkoutExpiresAt?.toISOString() ?? null,
            checkoutRemainingSeconds,
            checkoutExpired,
            studentOpsApprovalStatus:
              operations.approvalStatus,
            studentOpsStatus: operations.status,
            studentOpsApprovedAt:
              operations.approvedAt,
            studentOperationsApproved:
              effectiveOperationsApproved,
            dashboardStatus: effectiveDashboard.status,
            dashboardLoginEnabled:
              effectiveDashboard.loginEnabled,
            dashboardCredentialsGenerated:
              effectiveDashboard.credentialsGenerated,
            dashboardCredentialsGeneratedAt:
              effectiveDashboard.credentialsGeneratedAt,
            dashboardCredentialsExpiresAt:
              effectiveDashboard.credentialsExpiresAt,
            dashboardCredentialsEmailSent:
              effectiveDashboard.credentialsEmailSent,
            dashboardMustChangePassword:
              effectiveDashboard.mustChangePassword,
            dashboardActivatedAt:
              effectiveDashboard.activatedAt,
            dashboardStudentId:
              effectiveDashboard.dashboardStudentId,
          },
          eligibility: {
            ...serviceEligibility,
            applicationDomain: assignedDomainName,
            domainVerified: domainMatches && identityMatches && assessment.passed,
            emailVerified,
            applicationApproved,
            mainAdminApproved: applicationApproved,
            assessmentPassed: assessment.passed,
            assessmentScore: assessment.score,
            passingScore: assessment.passingScore,
            internshipApplicationAllowed:
              student.internshipApplicationAllowed === true,
            reason: canSelectInternship ? "Student is eligible to select an internship." : closureCandidate ? "Close or resume your existing checkout before selecting another plan." : reconciliationRequired ? "Payment requires reconciliation." : payment.verified ? "Payment is already verified." : eligibilityBlocker === "SNAPSHOT_CHANGED" ? "Your account changed. Refresh to continue." : eligibilityBlocker === "EMAIL_NOT_VERIFIED" ? "Your email verification is incomplete." : eligibilityBlocker === "MAIN_ADMIN_APPROVAL_UNVERIFIED" ? "Your Main Admin approval requires verification." : eligibilityBlocker === "ASSESSMENT_EVIDENCE_MISMATCH" ? "Your official assessment result requires synchronization." : eligibilityBlocker === "SELECTION_NOT_AUTHORIZED" ? "Internship selection has not been authorized." : eligibilityBlocker === "SELECTION_WINDOW_INVALID" ? "Your internship selection dates require verification." : eligibilityBlocker === "SELECTION_WINDOW_EXPIRED" ? "Your selection window has expired." : eligibilityBlocker === "APPLICATION_PLAN_MISMATCH" ? "Your saved plan requires synchronization." : eligibilityBlocker === "APPLICATION_PAYMENT_NOT_OPEN" ? "Your application payment state requires verification before selection or checkout." : eligibilityBlocker === "INTERNSHIP_SERVICE_INELIGIBLE" ? serviceEligibility.reason : "Internship selection is not currently available.",
            eligibilityBlocker,
            eligible: canSelectInternship,
            canCancelCheckout: closureCandidate,
            checkoutClosureRequired: closureCandidate && !canResumeCheckout,
            canSelectInternship,
            canChangePlan: canSelectInternship,
            canContinuePayment: paymentReady || canResumeCheckout,
            selectionWindowValid: selectionValid,
            selectionWindowExpired: selectionExpired || retryExpired,
            dateOfBirthRequired: v2 && !dateOfBirthRecorded,
            selectionDeadlineAt: selectionDeadlineAt?.toISOString() ?? null,
            paymentRetryDeadlineAt: retryDeadline?.toISOString() ?? null,
            paymentReady,
            canResumeCheckout,
            reconciliationRequired,
            requiresRefresh: snapshotChanged,
          },
          ...(requestedPlans ? { availablePlans } : {}),
          plans: publicPricing,
          pricing: publicPricing,
          selectedPlan: planState.plan,
          planSelection: {
            selected: planState.selected,
            valid: planState.valid,
            planCode: planState.planCode,
            track: planState.track,
            windowHours:
              INTERNSHIP_FLOW_LIMITS.PLAN_SELECTION_HOURS,
            startedAt:
              selectionStartedAt?.toISOString() ?? null,
            deadlineAt:
              retryDeadline?.toISOString() ?? null,
            remainingSeconds: selectionRemainingSeconds,
            expired: selectionExpired || retryExpired,
            selectionDeadlineAt: selectionDeadlineAt?.toISOString() ?? null,
            paymentRetryDeadlineAt: retryDeadline?.toISOString() ?? null,
            validWindow: selectionValid,
            canSelect: canSelectInternship,
            canChangePlan: canSelectInternship,
            canContinuePayment: paymentReady || canResumeCheckout,
            canChangeAfterCheckoutClosure: closureCandidate,
            selectionPreserved: planState.selected && planState.valid && applicationPlanConsistent,
            pricingAuthoritative: true,
          },
          assessment: {
            status: assessment.assessmentStatus,
            resultStatus: assessment.resultStatus,
            score: assessment.score,
            passingScore: assessment.passingScore,
            passed: assessment.passed,
            resultDeclared: assessment.resultDeclared,
            requiresReview: assessment.requiresReview,
          },
          payment: {
            status: payment.status,
            verified: effectivePaymentVerified,
            refunded: payment.refunded,
            amount: payment.amount,
            amountInPaise: payment.amountInPaise,
            currency: payment.currency,
            ready: paymentReady,
            readinessAvailable,
            canCreateOrder: paymentReady,
            canRetryPayment: paymentReady || canResumeCheckout,
            canRetryAfterCheckoutClosure: closureCandidate,
            gatewayStatusLiveChecked: false,
            gatewayOrderCancelled: false,
            checkoutLifecycleStatus: checkoutLifecycle,
            retryDeadlineAt: retryDeadline?.toISOString() ?? null,
            retryRemainingSeconds: selectionRemainingSeconds,
            dateOfBirthRequired: v2 && !dateOfBirthRecorded,
            canResumeCheckout,
            hasExistingOrder: payment.hasExistingOrder,
            existingOrderId:
              (canResumeCheckout || closureCandidate) ? payment.orderId : null,
            checkoutRevision,
            canCancelCheckout: closureCandidate,
            checkoutClosureRequired: closureCandidate && !canResumeCheckout,
            reconciliationRequired,
            completedAt: payment.completedAt,
            verifiedAt: payment.verifiedAt,
            receiptEmailSent:
              effectivePaymentVerified &&
              payment.receiptEmailSent,
            reasonCode: cleanString(
              readiness.reasonCode,
              100,
            ),
            checkout: {
              durationMinutes:
                INTERNSHIP_FLOW_LIMITS.CHECKOUT_MINUTES,
              createdAt:
                checkoutCreatedAt?.toISOString() ?? null,
              expiresAt:
                checkoutExpiresAt?.toISOString() ?? null,
              remainingSeconds: checkoutRemainingSeconds,
              expired: checkoutExpired,
              valid: checkoutValid,
              canResume: canResumeCheckout,
            },
          },
          operations: {
            approvalRequired: true,
            expectedReviewHours: null,
            dateOfBirthRecorded,
            enrollmentReviewStatus: effectivePaymentVerified ? (operations.rejected ? "rejected" : operations.approved ? "approved" : operations.synchronized ? "pending" : "awaiting-sync") : "not-ready",
            approvalStatus: operations.approvalStatus,
            status: operations.status,
            approved: effectiveOperationsApproved,
            approvedAt: operations.approvedAt,
            pendingReview:
              operations.pendingReview &&
              operations.synchronized &&
              effectivePaymentVerified,
            synchronized: operations.synchronized,
            syncStatus: operations.syncStatus,
            rejected: operations.rejected,
            suspended: operations.suspended,
            requiresReview: operations.requiresReview,
          },
          dashboard: {
            ...effectiveDashboard,
            initialCredentialsExpiryDays:
              INTERNSHIP_FLOW_LIMITS.INITIAL_CREDENTIALS_DAYS,
            operationsApprovalRequired: true,
            verifiedPaymentRequired: true,
          },
          internshipPeriod: period,
          workflow: {
            applicantStatusOnly: statusOnly,
            emailVerified,
            applicationApproved,
            mainAdminApproved: applicationApproved,
            assessmentPassed: assessment.passed,
            canSelectInternship,
            eligibilityBlocker,
            planSelected: planState.selected,
            planValid: planState.valid,
            paymentReady,
            canCreatePaymentOrder: paymentReady,
            canResumeCheckout,
            paymentVerified: effectivePaymentVerified,
            paymentRefunded: payment.refunded,
            reconciliationRequired,
            studentOperationsApproved:
              effectiveOperationsApproved,
            operationsApprovalRequired: true,
            operationsSynchronized:
              operations.synchronized,
            dashboardCredentialsGenerated:
              effectiveDashboard.credentialsGenerated,
            dashboardActivationAllowed:
              effectiveDashboard.activationEligible,
            dashboardActive: effectiveDashboardActive,
            dashboardAccessAllowed:
              effectiveDashboard.accessAllowed,
            learningAccessAllowed:
              effectiveDashboard.learningAccessAllowed,
            mustChangeDashboardPassword:
              effectiveDashboard.mustChangePassword,
            initialCredentialsExpired:
              effectiveDashboard.initialCredentialsExpired,
            internshipCompleted: period.completed,
            internshipExpired: period.expired,
            requiresRefresh: snapshotChanged,
            nextStep,
          },
          flowLimits: {
            applicantCredentialValidityHours: 72,
            deadlineStartsAt: "applicant-credentials-issued",
            retryResetsDeadline: false,
            planSelectionHours:
              INTERNSHIP_FLOW_LIMITS.PLAN_SELECTION_HOURS,
            checkoutMinutes:
              INTERNSHIP_FLOW_LIMITS.CHECKOUT_MINUTES,
            initialCredentialsExpiryDays:
              INTERNSHIP_FLOW_LIMITS.INITIAL_CREDENTIALS_DAYS,
          },
          serverTime: now.toISOString(),
          generatedAt: now.toISOString(),
          requiresRefresh: snapshotChanged,
        },
      },
      200,
      requestId,
    );
  } catch (error) {
    return handleApiError(error, requestId);
  }
}

function methodNotAllowed(): NextResponse {
  return json(
    {
      success: false,
      code: "METHOD_NOT_ALLOWED",
      message:
        "Use GET to load internship details or the dedicated internship selection endpoint to select a plan.",
    },
    405,
    getRequestId(),
    {
      Allow: ALLOWED_METHODS,
    },
  );
}

export async function POST(): Promise<NextResponse> {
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

export async function HEAD(
  request: NextRequest,
): Promise<NextResponse> {
  const response = await GET(request);

  const headers = new Headers(response.headers);

  headers.delete("Content-Length");
  headers.set("Allow", ALLOWED_METHODS);

  return new NextResponse(null, {
    status: response.status,
    headers,
  });
}

export async function OPTIONS(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = getRequestId();

  try {
    assertTrustedReadOrigin(request);

    const origin = request.headers.get("origin");

    const headers: Record<string, string> = {
      ...RESPONSE_HEADERS,
      Allow: ALLOWED_METHODS,
      "X-Request-Id": requestId,
    };

    if (
      origin &&
      getTrustedOrigins(request).has(origin)
    ) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Credentials"] = "true";
      headers["Access-Control-Allow-Methods"] =
        ALLOWED_METHODS;
      headers["Access-Control-Allow-Headers"] =
        "Content-Type";
      headers["Access-Control-Max-Age"] = "600";
    }

    return new NextResponse(null, {
      status: 204,
      headers,
    });
  } catch (error) {
    return handleApiError(error, requestId);
  }
}