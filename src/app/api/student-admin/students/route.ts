import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Types, type PipelineStage } from "mongoose";

import {
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
  getVerifiedStudentOperationsAdminFromToken,
} from "@/lib/auth";

import {
  requireStudentAdminSessionPermission,
  type StudentAdminSessionContext,
} from "@/models/StudentAdmin";

import {
  approveStudentOperations,
  generateDashboardCredentials,
  reconcileStudentEnrollment,
  type StudentActor,
} from "@/services/student.service";

import { generateStudentDashboardCredentials, StudentOperationsServiceError } from "@/services/student-operations.service";

import Application from "@/models/Application";
import { getStudentOperationsModel, canStudentOperationsApprove } from "@/models/StudentOperations";
import Payment, { hasVerifiedPaymentEvidence, hasPaymentSelectionIdentity } from "@/models/Payment";
import StudentModel from "@/models/Student";
import { getAssessmentAttemptModel, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import connectDB from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type JsonObject = Record<string, unknown>;

const MAX_BODY_BYTES = 20_000;
const MAX_SEARCH_LENGTH = 120;
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE = 10_000;
const MAX_TOKEN_LENGTH = 8192;
const MAX_REASON_LENGTH = 1000;
const MAX_DOMAIN_LENGTH = 150;
const MAX_DOMAIN_SUMMARIES = 200;
const QUERY_TIMEOUT = 15_000;
const DAY_MS = 86_400_000;
const PLAN_SELECTION_WINDOW_HOURS = 72;
const CHECKOUT_WINDOW_MINUTES = 10;
const ASSESSMENT_CREDENTIAL_VALIDITY_DAYS = 3;

const INTERNSHIP_PLANS = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    name: "1 Month",
    durationMonths: 1,
    durationDays: 30,
    amount: 499,
    amountInPaise: 49900,
    currency: "INR",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationMonths: 3,
    durationDays: 90,
    amount: 999,
    amountInPaise: 99900,
    currency: "INR",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationMonths: 6,
    durationDays: 180,
    amount: 1699,
    amountInPaise: 169900,
    currency: "INR",
  },
} as const;

type PlanCode = keyof typeof INTERNSHIP_PLANS;

const PLAN_CODES = Object.keys(
  INTERNSHIP_PLANS,
) as PlanCode[];

const SUPPORTED_ACTIONS = [
  "approve",
  "reject",
  "generate-credentials",
  "resend-credentials",
  "regenerate-credentials",
  "sync-enrollment",
] as const;

type PostAction = (typeof SUPPORTED_ACTIONS)[number];

const PERMISSION_KEYS = [
  "dashboard",
  "students",
  "applications",
  "internships",
  "payments",
  "certificates",
  "reports",
  "settings",
  "reviewVerifiedPayments",
  "approveInternships",
  "rejectInternships",
  "generateDashboardCredentials",
  "activateStudentDashboard",
  "suspendStudentDashboard",
  "manageInternshipTasks",
  "manageInternshipCoding",
  "manageInternshipAssessments",
  "manageInternshipProjects",
  "reviewCertificates",
  "viewAuditHistory",
] as const;

type Permission = (typeof PERMISSION_KEYS)[number];

type Permissions = Record<Permission, boolean>;

type AuthenticatedAdmin = {
  id: string;
  adminId: string;
  role: "Student Operations Admin";
  sessionType: "student-admin";
  session: StudentAdminSessionContext;
};

type PostBody = {
  action: PostAction;
  studentId: string;
  reason?: string;
  sendCredentials?: boolean;
};

type ServiceResult = {
  success: boolean;
  message: string;
  code?: string;
  data?: unknown;
};

type Lifecycle =
  | "active"
  | "upcoming"
  | "completed"
  | "expired"
  | "suspended"
  | "pending"
  | "rejected"
  | "unconfirmed";

const STATUS_FIELDS = [
  "applicationStatus",
  "adminApprovalStatus",
  "assessmentStatus",
  "resultStatus",
  "internshipStatus",
  "paymentStatus",
  "studentOpsApprovalStatus",
  "studentOpsStatus",
  "dashboardStatus",
  "learningStatus",
  "weeklyAssessmentStatus",
  "saturdayAssessmentStatus",
  "projectStatus",
  "certificateStatus",
] as const;

const TEXT_FIELDS = [
  "studentId",
  "dashboardStudentId",
  "applicationId",
  "internshipId",
  "fullName",
  "email",
  "phone",
  "domain",
  "internshipDomain",
  "selectedInternshipDomain",
  "internshipTrack",
  "internshipPlan",
  "internshipPlanCode",
  "applicationStatus",
  "adminApprovalStatus",
  "adminApprovedBy",
  "assessmentStatus",
  "resultStatus",
  "internshipStatus",
  "paymentStatus",
  "paymentCurrency",
  "paymentAttemptGroupId",
  "razorpayOrderId",
  "razorpayPaymentId",
  "paymentVerificationSource",
  "paymentGatewayOrderStatus",
  "paymentGatewayPaymentStatus",
  "paymentReconciliationReason",
  "studentOpsApprovalStatus",
  "studentOpsStatus",
  "studentOpsApprovedBy",
  "studentOpsRejectedBy",
  "studentOpsRejectionReason",
  "operationsSyncStatus",
  "dashboardCredentialDispatch",
  "dashboardStatus",
  "learningStatus",
  "weeklyAssessmentStatus",
  "saturdayAssessmentStatus",
  "projectStatus",
  "projectReviewedBy",
  "projectReviewNotes",
  "certificateStatus",
  "certificateId",
  "offerLetterStatus",
] as const;

const DATE_FIELDS = [
  "dateOfBirth",
  "lockedUntil",
  "adminApprovedAt",
  "assessmentCompletedAt",
  "internshipStartedAt",
  "internshipEndsAt",
  "internshipCompletedAt",
  "internshipExpiredAt",
  "internshipCompletionDate",
  "internshipSelectionAt",
  "internshipSelectionDeadlineAt",
  "razorpayCheckoutExpiresAt",
  "paymentExpiredAt",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "paymentRefundedAt",
  "studentOpsApprovedAt",
  "studentOpsRejectedAt",
  "operationsLastSyncedAt",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsExpiresAt",
  "dashboardCredentialsRegeneratedAt",
  "dashboardCredentialsEmailSentAt",
  "dashboardLoginEnabledAt",
  "dashboardActivatedAt",
  "dashboardLastLoginAt",
  "dashboardDeactivatedAt",
  "dashboardLockedUntil",
  "dashboardPasswordChangedAt",
  "lastTaskAssignedAt",
  "lastTaskSubmittedAt",
  "weeklyAssessmentSubmittedAt",
  "saturdayAssessmentSubmittedAt",
  "projectSubmittedAt",
  "projectReviewedAt",
  "projectCompletedAt",
  "certificateGeneratedAt",
  "certificateVerifiedAt",
  "createdAt",
  "updatedAt",
] as const;

const INTEGER_FIELDS = [
  "internshipDurationMonths",
  "internshipDurationDays",
  "currentLearningDay",
  "completedLearningDays",
  "totalTasksAssigned",
  "totalTasksSubmitted",
  "totalTasksApproved",
  "attendanceDaysPresent",
  "attendanceDaysAbsent",
] as const;

const NUMBER_FIELDS = [
  "paymentAmount",
  "paymentRefundAmount",
  "totalRefundedAmount",
] as const;

const PERCENTAGE_FIELDS = [
  "assessmentScore",
  "assessmentPassingScore",
  "learningProgressPercentage",
  "taskCompletionPercentage",
  "attendancePercentage",
  "weeklyAssessmentScore",
  "saturdayAssessmentScore",
  "finalAssessmentScore",
  "projectCompletionPercentage",
] as const;

const BOOLEAN_FIELDS = [
  "emailVerified",
  "isEmailVerified",
  "internshipApplicationAllowed",
  "paymentReconciliationRequired",
  "reconciliationRequired",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsEmailSent",
  "dashboardAccountLocked",
  "dashboardMustChangePassword",
  "receiptEmailSent",
] as const;

const STUDENT_FIELDS = Array.from(
  new Set([
    ...TEXT_FIELDS,
    ...DATE_FIELDS,
    ...INTEGER_FIELDS,
    ...NUMBER_FIELDS,
    ...PERCENTAGE_FIELDS,
    ...BOOLEAN_FIELDS,
    "isActive",
    "accountLocked",
    "flowVersion",
    "applicantId",
    "applicationDomain",
    "selectionAssessmentDomain",
    "selectionAssessmentId",
    "selectionAttemptId",
    "resultDeclaredAt",
    "dashboardSessionVersion",
    "dashboardCredentialsRegenerationCount",
  ]),
);

const STUDENT_PROJECTION = Object.fromEntries(
  STUDENT_FIELDS.map((field) => [field, 1]),
);

const BLOCKED_INTERNSHIP_STATUSES = [
  "rejected",
  "cancelled",
  "canceled",
  "suspended",
  "terminated",
  "withdrawn",
  "completed",
  "expired",
] as const;

const PAYMENT_REVERSAL_STATUSES = [
  "refunded",
  "partially_refunded",
  "disputed",
  "chargeback",
  "reversed",
] as const;

const PAYMENT_VERIFICATION_SOURCES = new Set([
  "razorpay_checkout",
  "razorpay_webhook",
  "admin_reconciliation",
  "checkout",
  "webhook",
  "reconciliation",
]);

const SECURITY_HEADERS = {
  "Cache-Control":
    "private, no-store, no-cache, must-revalidate, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  Vary: "Cookie, Origin",
} as const;

class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    status: number,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function isObject(value: unknown): value is JsonObject {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function asRecord(value: unknown): JsonObject {
  return isObject(value) ? value : {};
}

function cleanString(
  value: unknown,
  maximum = 2000,
): string {
  return typeof value === "string"
    ? value
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
        .trim()
        .slice(0, maximum)
    : "";
}

function lowerString(value: unknown): string {
  return cleanString(value).toLowerCase();
}

function normalizeStatus(value: unknown): string {
  return lowerString(value).replace(/[\s-]+/g, "_");
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const result = cleanString(value);

    if (result) {
      return result;
    }
  }

  return "";
}

function numberOrNull(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    return null;
  }

  return value;
}

function integerOrNull(value: unknown): number | null {
  const result = numberOrNull(value);

  return result !== null && Number.isSafeInteger(result)
    ? result
    : null;
}

function percentageOrNull(value: unknown): number | null {
  const result = numberOrNull(value);

  return result !== null && result <= 100
    ? result
    : null;
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function toDate(value: unknown): Date | null {
  if (
    !(value instanceof Date) &&
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }

  if (typeof value === "string" && !value.trim()) {
    return null;
  }

  const result =
    value instanceof Date ? value : new Date(value);

  return Number.isFinite(result.getTime())
    ? result
    : null;
}

function iso(value: unknown): string | null {
  return toDate(value)?.toISOString() ?? null;
}

function remainingSeconds(
  value: unknown,
  now: Date,
): number | null {
  const date = toDate(value);

  if (!date) {
    return null;
  }

  return Math.max(
    0,
    Math.ceil((date.getTime() - now.getTime()) / 1000),
  );
}

function isExpired(value: unknown, now: Date): boolean {
  const date = toDate(value);

  return date !== null && date.getTime() <= now.getTime();
}

function normalizePlanCode(value: unknown): PlanCode | "" {
  const code = cleanString(value)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  switch (code) {
    case "ONE_MONTH":
    case "ONE_MONTHS":
    case "ONE_MONTH_PLAN":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
      return "ONE_MONTH";

    case "THREE_MONTHS":
    case "THREE_MONTH":
    case "THREE_MONTH_PLAN":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
      return "THREE_MONTHS";

    case "SIX_MONTHS":
    case "SIX_MONTH":
    case "SIX_MONTH_PLAN":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
      return "SIX_MONTHS";

    default:
      return "";
  }
}

function getPlan(record: JsonObject) {
  const code = normalizePlanCode(
    record.internshipPlanCode || record.internshipPlan,
  );

  return code ? INTERNSHIP_PLANS[code] : null;
}

function hasValidPlan(record: JsonObject): boolean {
  const plan = getPlan(record);

  if (!plan) {
    return false;
  }

  const legacyCode = normalizePlanCode(
    record.internshipPlan,
  );

  if (legacyCode && legacyCode !== plan.code) {
    return false;
  }

  return (
    /^[a-f0-9]{24}$/.test(String(record.internshipId ?? "")) &&
    integerOrNull(record.internshipDurationMonths) ===
      plan.durationMonths &&
    integerOrNull(record.internshipDurationDays) ===
      plan.durationDays
  );
}

function getDomain(record: JsonObject): string {
  return (
    firstString(
      record.flowVersion === 2 ? record.applicationDomain : undefined,
      record.flowVersion === 2 ? record.selectionAssessmentDomain : undefined,
      record.selectedInternshipDomain,
      record.internshipDomain,
      record.domain,
      record.internshipTrack,
    ) || "Unassigned"
  )
    .replace(/\s+/g, " ")
    .slice(0, MAX_DOMAIN_LENGTH);
}

function hasPaymentReversal(record: JsonObject): boolean {
  return (
    PAYMENT_REVERSAL_STATUSES.some(
      (status) =>
        status === normalizeStatus(record.paymentStatus),
    ) ||
    (numberOrNull(record.paymentRefundAmount) ?? 0) > 0 ||
    (numberOrNull(record.totalRefundedAmount) ?? 0) > 0 ||
    Boolean(toDate(record.paymentRefundedAt))
  );
}

function requiresPaymentReconciliation(
  record: JsonObject,
): boolean {
  return (
    record.paymentReconciliationRequired === true ||
    record.reconciliationRequired === true
  );
}

function hasMainAdminApproval(record: JsonObject): boolean {
  return (
    normalizeStatus(record.adminApprovalStatus) ===
      "approved" &&
    ["approved", "selected", "accepted"].includes(
      normalizeStatus(record.applicationStatus),
    ) && /^[a-f0-9]{24}$/i.test(cleanString(record.adminApprovedBy)) && Boolean(toDate(record.adminApprovedAt)) && toDate(record.adminApprovedAt)!.getTime() <= Date.now()
  );
}

function hasPassedAssessment(record: JsonObject): boolean {
  const assessmentStatus = normalizeStatus(
    record.assessmentStatus,
  );

  const resultStatus = normalizeStatus(record.resultStatus);

  if (
    !["completed", "passed", "evaluated"].includes(
      assessmentStatus,
    ) ||
    !["passed", "qualified", "selected"].includes(
      resultStatus,
    )
  ) {
    return false;
  }

  const score = integerOrNull(record.assessmentScore);
  const passingScore = integerOrNull(record.assessmentPassingScore);
  const threshold = record.flowVersion === 2 ? passingScore : 36;
  if (threshold === null || threshold < 1 || passingScore !== threshold || score === null || score < threshold || (record.flowVersion !== 2 && score > 90)) return false;
  if (record.flowVersion !== 2) return true;
  const domain = normalizeAssessmentDomain(cleanString(record.applicationDomain) || cleanString(record.selectionAssessmentDomain));
  return Boolean(domain && cleanString(record.applicantId) && cleanString(record.applicationId) && record.selectionAssessmentId && record.selectionAttemptId && normalizeAssessmentDomain(cleanString(record.selectionAssessmentDomain)) === domain && normalizeAssessmentDomain(cleanString(record.internshipTrack)) === domain);
}

function hasInternshipApproval(record: JsonObject): boolean {
  return [
    "approved",
    "selected",
    "active",
    "ongoing",
    "in_progress",
    "completed",
  ].includes(normalizeStatus(record.internshipStatus));
}

function hasOperationsApproval(record: JsonObject): boolean {
  return (
    normalizeStatus(record.studentOpsApprovalStatus) ===
    "approved" && /^[a-f0-9]{24}$/i.test(cleanString(record.studentOpsApprovedBy)) && Boolean(toDate(record.studentOpsApprovedAt)) && toDate(record.studentOpsApprovedAt)!.getTime() <= Date.now()
  );
}

function getEffectivePaymentStatus(
  record: JsonObject,
  now: Date,
): string {
  const status = normalizeStatus(record.paymentStatus);

  if (
    [
      "paid",
      "refunded",
      "partially_refunded",
      "failed",
      "cancelled",
      "canceled",
      "expired",
      "disputed",
      "chargeback",
      "reversed",
    ].includes(status)
  ) {
    return status;
  }

  if (
    ["pending", "created", "initiated", "processing"].includes(
      status,
    ) &&
    isExpired(record.razorpayCheckoutExpiresAt, now)
  ) {
    return "expired";
  }

  if (
    !toDate(record.internshipSelectionAt) &&
    isExpired(record.internshipSelectionDeadlineAt, now)
  ) {
    return "expired";
  }

  return status || "pending";
}

function hasPaymentVerificationEvidence(
  record: JsonObject,
  now: Date,
): boolean {
  const plan = getPlan(record);

  const verifiedAt = toDate(record.paymentVerifiedAt);

  const completedAt = toDate(record.paymentCompletedAt);

  if (
    !plan ||
    !hasValidPlan(record) ||
    hasPaymentReversal(record) ||
    requiresPaymentReconciliation(record) ||
    normalizeStatus(record.paymentStatus) !== "paid" ||
    numberOrNull(record.paymentAmount) !== plan.amount ||
    cleanString(record.paymentCurrency).toUpperCase() !==
      plan.currency ||
    !verifiedAt ||
    !completedAt ||
    verifiedAt.getTime() > now.getTime() ||
    completedAt.getTime() > verifiedAt.getTime() ||
    !/^order_[A-Za-z0-9]+$/.test(
      cleanString(record.razorpayOrderId),
    ) ||
    !/^pay_[A-Za-z0-9]+$/.test(
      cleanString(record.razorpayPaymentId),
    ) ||
    !PAYMENT_VERIFICATION_SOURCES.has(
      normalizeStatus(record.paymentVerificationSource),
    )
  ) {
    return false;
  }

  const gatewayOrderStatus = normalizeStatus(
    record.paymentGatewayOrderStatus,
  );

  const gatewayPaymentStatus = normalizeStatus(
    record.paymentGatewayPaymentStatus,
  );

  if (
    (gatewayOrderStatus && gatewayOrderStatus !== "paid") ||
    (gatewayPaymentStatus &&
      gatewayPaymentStatus !== "captured")
  ) {
    return false;
  }

  return true;
}

function getInternshipPeriod(
  record: JsonObject,
  now: Date,
) {
  const plan = getPlan(record);

  const startedAt = toDate(record.internshipStartedAt);

  const endsAt = toDate(record.internshipEndsAt);

  const unavailable = {
    valid: false,
    durationDays: plan?.durationDays ?? null,
    currentDay: null,
    elapsedDays: null,
    remainingDays: null,
    calendarProgressPercentage: null,
    startedAt: startedAt?.toISOString() ?? null,
    endsAt: endsAt?.toISOString() ?? null,
    hasStarted: false,
    hasEnded: false,
  };

  if (
    !plan ||
    !hasValidPlan(record) ||
    !startedAt ||
    !endsAt ||
    endsAt.getTime() <= startedAt.getTime() ||
    endsAt.getTime() - startedAt.getTime() !==
      plan.durationDays * DAY_MS
  ) {
    return unavailable;
  }

  const start = startedAt.getTime();

  const end = endsAt.getTime();

  const current = now.getTime();

  const elapsedDays = Math.max(
    0,
    Math.min(
      plan.durationDays,
      Math.floor((current - start) / DAY_MS),
    ),
  );

  const remainingDays = Math.max(
    0,
    Math.min(
      plan.durationDays,
      Math.ceil((end - current) / DAY_MS),
    ),
  );

  const calendarProgressPercentage = Math.max(
    0,
    Math.min(
      100,
      Number((((current - start) / (end - start)) * 100).toFixed(2)),
    ),
  );

  return {
    valid: true,
    durationDays: plan.durationDays,
    currentDay:
      current < start
        ? 0
        : Math.min(plan.durationDays, elapsedDays + 1),
    elapsedDays,
    remainingDays,
    calendarProgressPercentage,
    startedAt: startedAt.toISOString(),
    endsAt: endsAt.toISOString(),
    hasStarted: current >= start,
    hasEnded: current >= end,
  };
}

function getLifecycle(
  record: JsonObject,
  now: Date,
): Lifecycle {
  const internship = normalizeStatus(
    record.internshipStatus,
  );

  const operations = normalizeStatus(
    record.studentOpsStatus,
  );

  const dashboard = normalizeStatus(record.dashboardStatus);

  const approval = normalizeStatus(
    record.studentOpsApprovalStatus,
  );

  const start = toDate(record.internshipStartedAt);

  const end = toDate(record.internshipEndsAt);

  if (
    internship === "completed" ||
    operations === "completed"
  ) {
    return "completed";
  }

  if (
    [
      "rejected",
      "cancelled",
      "canceled",
      "terminated",
      "withdrawn",
    ].includes(internship) ||
    approval === "rejected" ||
    normalizeStatus(record.adminApprovalStatus) ===
      "rejected"
  ) {
    return "rejected";
  }

  if (
    internship === "suspended" ||
    operations === "suspended" ||
    dashboard === "suspended"
  ) {
    return "suspended";
  }

  if (
    internship === "expired" ||
    operations === "expired" ||
    (start &&
      end &&
      end.getTime() > start.getTime() &&
      end.getTime() <= now.getTime())
  ) {
    return "expired";
  }

  if (
    ["active", "ongoing", "in_progress"].includes(internship) ||
    operations === "active"
  ) {
    return start && start.getTime() > now.getTime()
      ? "upcoming"
      : "active";
  }

  if (
    approval === "approved" ||
    internship === "upcoming"
  ) {
    return "upcoming";
  }

  if (
    [
      "pending",
      "pending_review",
      "payment_pending",
      "approved",
      "selected",
      "locked",
    ].includes(internship) ||
    approval === "pending" ||
    operations === "pending"
  ) {
    return "pending";
  }

  return "unconfirmed";
}

function isDashboardLocked(
  record: JsonObject,
  now: Date,
): boolean {
  const lockedUntil = toDate(record.dashboardLockedUntil);

  if (
    lockedUntil &&
    lockedUntil.getTime() > now.getTime()
  ) {
    return true;
  }

  return (
    record.dashboardAccountLocked === true &&
    !lockedUntil
  );
}

function isCredentialExpired(
  record: JsonObject,
  now: Date,
): boolean {
  return record.dashboardCredentialsGenerated === true && isExpired(record.internshipEndsAt, now);
}

function hasIndependentInternIdentity(record: JsonObject): boolean {
  const id = cleanString(record.dashboardStudentId).toUpperCase();
  if (record.flowVersion !== 2) return Boolean(id);
  const applicantId = cleanString(record.applicantId).toUpperCase();
  const studentId = cleanString(record.studentId).toUpperCase();
  return Boolean(applicantId && studentId && /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(id) && id !== applicantId && id !== studentId);
}

function isDashboardLoginActive(
  record: JsonObject,
  now: Date,
): boolean {
  const period = getInternshipPeriod(record, now);

  return (
    getLifecycle(record, now) === "active" &&
    hasMainAdminApproval(record) &&
    hasPassedAssessment(record) &&
    hasInternshipApproval(record) &&
    hasOperationsApproval(record) &&
    hasValidPlan(record) &&
    hasPaymentVerificationEvidence(record, now) &&
    period.valid &&
    period.hasStarted &&
    !period.hasEnded &&
    hasIndependentInternIdentity(record) &&
    record.dashboardLoginEnabled === true &&
    record.dashboardCredentialsGenerated === true &&
    normalizeStatus(record.dashboardStatus) === "active" &&
    !isDashboardLocked(record, now) &&
    !isCredentialExpired(record, now) &&
    record.operationsSyncStatus === "synced" &&
    record.dashboardCredentialsEmailSent === true &&
    Boolean(toDate(record.dashboardCredentialsGeneratedAt)) &&
    record.emailVerified === true &&
    toDate(record.dashboardCredentialsExpiresAt)?.getTime() === toDate(record.internshipEndsAt)?.getTime()
  );
}

function hasValidDateOfBirth(record: JsonObject, now: Date): boolean {
  const birth = toDate(record.dateOfBirth);
  if (!birth || birth.getTime() > now.getTime()) return false;
  const age = now.getUTCFullYear() - birth.getUTCFullYear() - (now.getUTCMonth() < birth.getUTCMonth() || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate()) ? 1 : 0);
  return age >= 13 && age <= 100;
}

function getEligibility(
  record: JsonObject,
  now: Date,
  permissions?: Permissions,
) {
  const mainAdminApproved = hasMainAdminApproval(record);

  const assessmentPassed = hasPassedAssessment(record);

  const internshipApproved = hasInternshipApproval(record);

  const validPlan = hasValidPlan(record);

  const paymentVerified = hasPaymentVerificationEvidence(
    record,
    now,
  );

  const operationsApproved = hasOperationsApproval(record);

  const lifecycle = getLifecycle(record, now);

  const blocked =
    BLOCKED_INTERNSHIP_STATUSES.some(
      (status) =>
        status === normalizeStatus(record.internshipStatus),
    ) ||
    ["completed", "expired", "suspended", "rejected"].includes(
      lifecycle,
    ) ||
    ["suspended", "disabled", "terminated"].includes(
      normalizeStatus(record.dashboardStatus),
    ) ||
    hasPaymentReversal(record) ||
    requiresPaymentReconciliation(record);

  const locked = isDashboardLocked(record, now);

  const pendingV2 = record.flowVersion === 2 && normalizeStatus(record.studentOpsApprovalStatus) === "pending";
  const dateOfBirthRecorded = hasValidDateOfBirth(record, now);
  const accountRestricted = record.flowVersion !== 2 && (record.isActive === false || record.accountLocked === true || (toDate(record.lockedUntil)?.getTime() ?? 0) > now.getTime());
  const reviewReady = !pendingV2 || (dateOfBirthRecorded && record.operationsSyncStatus === "synced" && record.dashboardStatus === "locked" && record.dashboardLoginEnabled !== true && record.dashboardCredentialsGenerated !== true && !cleanString(record.dashboardStudentId));
  const readyForOperations =
    reviewReady && !accountRestricted &&
    record.emailVerified === true &&
    mainAdminApproved &&
    assessmentPassed &&
    internshipApproved &&
    validPlan &&
    paymentVerified &&
    !blocked;

  const actionAllowed = (...required: Permission[]) =>
    permissions !== undefined &&
    required.every(
      (permission) => permissions[permission] === true,
    );

  const reasons: string[] = [];
  if (pendingV2 && !dateOfBirthRecorded) reasons.push("DATE_OF_BIRTH_REQUIRED");
  if (!reviewReady) reasons.push("ENROLLMENT_REVIEW_NOT_READY");
  if (accountRestricted) reasons.push("STUDENT_ACCOUNT_RESTRICTED");

  if (!mainAdminApproved) {
    reasons.push("MAIN_ADMIN_APPROVAL_REQUIRED");
  }

  if (!assessmentPassed) {
    reasons.push("ASSESSMENT_NOT_PASSED");
  }

  if (!internshipApproved) {
    reasons.push("INTERNSHIP_NOT_APPROVED");
  }

  if (!validPlan) {
    reasons.push("INVALID_INTERNSHIP_PLAN");
  }

  if (!paymentVerified) {
    reasons.push("PAYMENT_NOT_VERIFIED");
  }

  if (!operationsApproved) {
    reasons.push("STUDENT_OPS_NOT_APPROVED");
  }

  if (blocked) {
    reasons.push("INTERNSHIP_ACCESS_BLOCKED");
  }

  if (locked) {
    reasons.push("DASHBOARD_ACCOUNT_LOCKED");
  }

  if (requiresPaymentReconciliation(record)) {
    reasons.push("PAYMENT_RECONCILIATION_REQUIRED");
  }

  return {
    mainAdminApproved,
    assessmentPassed,
    internshipApproved,
    validPlan,
    paymentVerified,
    paymentVerificationScope: "student_record_evidence",
    authoritativePaymentCheckRequired: true,
    dateOfBirthRecorded,
    reviewReady: readyForOperations && pendingV2,
    operationsApproved,
    readyForOperations,
    canApprove:
      readyForOperations &&
      !operationsApproved &&
      normalizeStatus(record.studentOpsApprovalStatus) ===
        "pending" &&
      actionAllowed(
        "applications",
        "reviewVerifiedPayments",
        "approveInternships",
        "generateDashboardCredentials",
        "activateStudentDashboard",
      ),
    canReject:
      normalizeStatus(record.studentOpsApprovalStatus) ===
        "pending" &&
      record.dashboardLoginEnabled !== true &&
      actionAllowed(
        "applications",
        "reviewVerifiedPayments",
        "rejectInternships",
      ),
    canGenerateCredentials:
      readyForOperations &&
      operationsApproved &&
      !locked &&
      record.dashboardCredentialsGenerated !== true &&
      actionAllowed(
        "reviewVerifiedPayments",
        "generateDashboardCredentials",
        "activateStudentDashboard",
      ),
    canSyncEnrollment:
      readyForOperations && operationsApproved && !locked && hasIndependentInternIdentity(record) &&
      record.emailVerified === true && record.dashboardCredentialsGenerated === true &&
      record.dashboardLoginEnabled === true && record.dashboardStatus === "active" &&
      getInternshipPeriod(record, now).valid && getInternshipPeriod(record, now).hasStarted &&
      !getInternshipPeriod(record, now).hasEnded &&
      actionAllowed("reviewVerifiedPayments", "approveInternships", "activateStudentDashboard"),
    enrollmentSyncRequired: record.dashboardCredentialsGenerated === true &&
      (record.operationsSyncStatus !== "synced" || toDate(record.dashboardCredentialsExpiresAt)?.getTime() !== toDate(record.internshipEndsAt)?.getTime()),
    canResendCredentials:
      readyForOperations &&
      operationsApproved &&
      !locked &&
      record.dashboardCredentialsGenerated === true &&
      hasIndependentInternIdentity(record) &&
      record.operationsSyncStatus === "synced" &&
      record.emailVerified === true &&
      toDate(record.dashboardCredentialsExpiresAt)?.getTime() === toDate(record.internshipEndsAt)?.getTime() &&
      getInternshipPeriod(record, now).valid &&
      getInternshipPeriod(record, now).hasStarted &&
      !getInternshipPeriod(record, now).hasEnded &&
      actionAllowed(
        "reviewVerifiedPayments",
        "generateDashboardCredentials",
        "activateStudentDashboard",
      ),
    dashboardLoginActive: isDashboardLoginActive(record, now),
    reasons,
  };
}

function getFlowStage(
  record: JsonObject,
  now: Date,
): string {
  const lifecycle = getLifecycle(record, now);

  const eligibility = getEligibility(record, now);

  const paymentStatus = getEffectivePaymentStatus(record, now);

  if (lifecycle === "completed") {
    return "INTERNSHIP_COMPLETED";
  }

  if (lifecycle === "expired") {
    return "INTERNSHIP_EXPIRED";
  }

  if (lifecycle === "rejected") {
    return "REJECTED";
  }

  if (lifecycle === "suspended") {
    return "SUSPENDED";
  }

  if (hasPaymentReversal(record)) {
    return "PAYMENT_REVERSED";
  }

  if (requiresPaymentReconciliation(record)) {
    return "PAYMENT_RECONCILIATION_REQUIRED";
  }

  if (record.flowVersion === 2 && record.studentOpsApprovalStatus === "pending" && !hasValidDateOfBirth(record, now)) {
    return "DATE_OF_BIRTH_REQUIRED";
  }
  if (!eligibility.mainAdminApproved) {
    return "MAIN_ADMIN_APPROVAL_PENDING";
  }

  if (!eligibility.assessmentPassed) {
    return "ASSESSMENT_PENDING";
  }

  if (!eligibility.internshipApproved) {
    return "INTERNSHIP_APPROVAL_PENDING";
  }

  if (!eligibility.validPlan) {
    return isExpired(record.internshipSelectionDeadlineAt, now)
      ? "PLAN_SELECTION_EXPIRED"
      : "PLAN_SELECTION_PENDING";
  }

  if (!eligibility.paymentVerified) {
    if (paymentStatus === "expired") {
      return "PAYMENT_EXPIRED";
    }

    if (paymentStatus === "paid") {
      return "PAYMENT_VERIFICATION_PENDING";
    }

    if (paymentStatus === "failed") {
      return "PAYMENT_FAILED";
    }

    return "PAYMENT_PENDING";
  }

  if (!eligibility.operationsApproved) {
    return "STUDENT_OPERATIONS_APPROVAL_PENDING";
  }

  if (isDashboardLocked(record, now)) {
    return "DASHBOARD_LOCKED";
  }

  if (isCredentialExpired(record, now)) {
    return "DASHBOARD_CREDENTIALS_EXPIRED";
  }

  if (record.dashboardCredentialsGenerated !== true) {
    return "CREDENTIALS_GENERATION_PENDING";
  }

  if (eligibility.dashboardLoginActive) {
    return "DASHBOARD_ACTIVE";
  }

  return "DASHBOARD_ACTIVATION_PENDING";
}

function getLearningMetrics(record: JsonObject) {
  const assigned = integerOrNull(record.totalTasksAssigned);

  const submitted = integerOrNull(record.totalTasksSubmitted);

  const approved = integerOrNull(record.totalTasksApproved);

  const attendancePresent = integerOrNull(
    record.attendanceDaysPresent,
  );

  const attendanceAbsent = integerOrNull(
    record.attendanceDaysAbsent,
  );

  const taskCountsValid =
    assigned !== null &&
    approved !== null &&
    approved <= assigned &&
    (submitted === null ||
      (submitted <= assigned && approved <= submitted));

  const derivedTaskProgress =
    taskCountsValid && assigned > 0
      ? Number(((approved / assigned) * 100).toFixed(2))
      : null;

  const attendanceTotal =
    attendancePresent !== null &&
    attendanceAbsent !== null
      ? attendancePresent + attendanceAbsent
      : null;

  const derivedAttendance =
    attendanceTotal !== null &&
    attendanceTotal > 0 &&
    attendancePresent !== null
      ? Number(
          ((attendancePresent / attendanceTotal) * 100).toFixed(2),
        )
      : null;

  return {
    currentLearningDay: integerOrNull(record.currentLearningDay),
    completedLearningDays: integerOrNull(
      record.completedLearningDays,
    ),
    totalTasksAssigned: assigned,
    totalTasksSubmitted: submitted,
    totalTasksApproved: approved,
    outstandingTasks: taskCountsValid ? assigned - approved : null,
    taskCompletionPercentage:
      percentageOrNull(record.taskCompletionPercentage) ??
      derivedTaskProgress,
    learningProgressPercentage: percentageOrNull(
      record.learningProgressPercentage,
    ),
    attendancePercentage:
      percentageOrNull(record.attendancePercentage) ??
      derivedAttendance,
    attendanceDaysPresent: attendancePresent,
    attendanceDaysAbsent: attendanceAbsent,
    weeklyAssessmentStatus: cleanString(
      record.weeklyAssessmentStatus,
    ),
    weeklyAssessmentScore: percentageOrNull(
      record.weeklyAssessmentScore,
    ),
    saturdayAssessmentStatus: cleanString(
      record.saturdayAssessmentStatus,
    ),
    saturdayAssessmentScore: percentageOrNull(
      record.saturdayAssessmentScore,
    ),
    finalAssessmentScore: null,
    weeklyAssessmentResultMode: "score-only",
    projectStatus: cleanString(record.projectStatus),
    projectCompletionPercentage: percentageOrNull(
      record.projectCompletionPercentage,
    ),
    taskCountsValid,
  };
}

function getCompletionRecord(
  record: JsonObject,
  now: Date,
) {
  const lifecycle = getLifecycle(record, now);

  const completedAt = toDate(
    record.internshipCompletedAt ??
      record.internshipCompletionDate,
  );

  const learning = getLearningMetrics(record);

  const certificateStatus = normalizeStatus(
    record.certificateStatus,
  );

  const recordedCompletion =
    lifecycle === "completed" &&
    getInternshipPeriod(record, now).valid &&
    getInternshipPeriod(record, now).hasEnded &&
    completedAt !== null &&
    completedAt.getTime() >= (toDate(record.internshipEndsAt)?.getTime() ?? Infinity) &&
    completedAt.getTime() <= now.getTime();

  return {
    status: lifecycle,
    completionReported: lifecycle === "completed",
    completionDateConfirmed: recordedCompletion,
    completedAt: completedAt?.toISOString() ?? null,
    permanentInternId: cleanString(record.dashboardStudentId),
    domain: getDomain(record),
    planCode: getPlan(record)?.code ?? null,
    learningStatus: cleanString(record.learningStatus),
    learningProgressPercentage:
      learning.learningProgressPercentage,
    taskCompletionPercentage:
      learning.taskCompletionPercentage,
    attendancePercentage: learning.attendancePercentage,
    finalAssessmentRequired: false,
    finalAssessmentScore: null,
    projectStatus: learning.projectStatus,
    certificateStatus,
    certificateId: cleanString(record.certificateId),
    certificateGeneratedAt: iso(record.certificateGeneratedAt),
    certificateEligibilityReported: [
      "eligible",
      "generated",
      "verified",
      "issued",
    ].includes(certificateStatus),
    authoritativeCertificateApprovalRequired: true,
    dashboardAccessReviewRequired:
      ["completed", "expired", "suspended", "rejected"].includes(
        lifecycle,
      ) && record.dashboardLoginEnabled === true,
  };
}

function getReviewIndicators(
  record: JsonObject,
  now: Date,
): string[] {
  const indicators: string[] = [];

  const lifecycle = getLifecycle(record, now);

  const period = getInternshipPeriod(record, now);

  const learning = getLearningMetrics(record);

  if (requiresPaymentReconciliation(record)) {
    indicators.push("PAYMENT_RECONCILIATION_REQUIRED");
  }

  if (hasPaymentReversal(record)) {
    indicators.push("PAYMENT_REVERSAL_REVIEW_REQUIRED");
  }

  if (
    normalizeStatus(record.operationsSyncStatus) === "failed"
  ) {
    indicators.push("OPERATIONS_SYNC_FAILED");
  }

  if (
    ["completed", "expired", "suspended", "rejected"].includes(
      lifecycle,
    ) &&
    record.dashboardLoginEnabled === true
  ) {
    indicators.push("DASHBOARD_ACCESS_REVIEW_REQUIRED");
  }

  if (
    lifecycle === "completed" &&
    !getCompletionRecord(record, now).completionDateConfirmed
  ) {
    indicators.push("COMPLETION_DATE_UNCONFIRMED");
  }

  if (lifecycle !== "active" && lifecycle !== "upcoming") {
    return indicators;
  }

  if (!hasMainAdminApproval(record)) {
    indicators.push("MAIN_ADMIN_APPROVAL_UNCONFIRMED");
  }

  if (!hasPassedAssessment(record)) {
    indicators.push("ASSESSMENT_QUALIFICATION_UNCONFIRMED");
  }

  if (!hasValidPlan(record)) {
    indicators.push("INVALID_INTERNSHIP_PLAN");
  }

  if (!hasPaymentVerificationEvidence(record, now)) {
    indicators.push("PAYMENT_EVIDENCE_INCOMPLETE");
  }

  if (!hasOperationsApproval(record)) {
    indicators.push("OPERATIONS_APPROVAL_UNCONFIRMED");
  }

  if (lifecycle === "active") {
    if (!period.valid) {
      indicators.push("INVALID_INTERNSHIP_PERIOD");
    }

    if (!cleanString(record.dashboardStudentId)) {
      indicators.push("PERMANENT_INTERN_ID_MISSING");
    }

    if (!isDashboardLoginActive(record, now)) {
      indicators.push("DASHBOARD_ACCESS_UNCONFIRMED");
    }
  }

  if (
    learning.attendancePercentage !== null &&
    learning.attendancePercentage < 75
  ) {
    indicators.push("LOW_ATTENDANCE");
  }

  if (
    learning.learningProgressPercentage !== null &&
    period.calendarProgressPercentage !== null &&
    period.calendarProgressPercentage -
      learning.learningProgressPercentage >=
      20
  ) {
    indicators.push("LEARNING_PROGRESS_BEHIND");
  }



  if (
    lifecycle === "active" &&
    period.remainingDays !== null &&
    period.remainingDays > 0 &&
    period.remainingDays <= 7
  ) {
    indicators.push("INTERNSHIP_EXPIRING_SOON");

    if (
      learning.outstandingTasks !== null &&
      learning.outstandingTasks > 0
    ) {
      indicators.push("OUTSTANDING_TASKS");
    }

    if (
      !["approved", "completed"].includes(
        normalizeStatus(record.projectStatus),
      )
    ) {
      indicators.push("FINAL_PROJECT_INCOMPLETE");
    }
  }

  return Array.from(new Set(indicators));
}

function normalizeStudentRecord(
  record: JsonObject,
  now: Date,
  permissions?: Permissions,
): JsonObject {
  const output: JsonObject = {};

  for (const field of TEXT_FIELDS) {
    output[field] = cleanString(
      record[field],
      field.endsWith("Notes") || field.endsWith("Reason")
        ? 1500
        : 300,
    );
  }

  for (const field of DATE_FIELDS) {
    output[field] = iso(record[field]);
  }

  for (const field of INTEGER_FIELDS) {
    output[field] = integerOrNull(record[field]);
  }

  for (const field of NUMBER_FIELDS) {
    output[field] = numberOrNull(record[field]);
  }

  for (const field of PERCENTAGE_FIELDS) {
    output[field] = percentageOrNull(record[field]);
  }

  for (const field of BOOLEAN_FIELDS) {
    output[field] = booleanOrNull(record[field]);
  }

  const plan = getPlan(record);

  const period = getInternshipPeriod(record, now);

  const lifecycle = getLifecycle(record, now);

  const learning = getLearningMetrics(record);

  const eligibility = getEligibility(record, now, permissions);

  const completion = getCompletionRecord(record, now);

  const reviewIndicators = getReviewIndicators(record, now);

  const id =
    record._id === null || record._id === undefined
      ? ""
      : String(record._id);

  return {
    ...output,
    ...learning,
    id,
    applicantId: cleanString(record.applicantId),
    email: lowerString(record.email),
    domain: getDomain(record),
    internshipDomain: getDomain(record),
    internshipTrack:
      cleanString(record.internshipTrack) || getDomain(record),
    dateOfBirth: hasValidDateOfBirth(record, now) ? iso(record.dateOfBirth)?.slice(0, 10) ?? null : null,
    dateOfBirthRecorded: hasValidDateOfBirth(record, now),
    expectedReviewHours: null,
    permanentInternId: cleanString(record.dashboardStudentId),
    internId: cleanString(record.dashboardStudentId),
    internshipPlan:
      plan?.name || cleanString(record.internshipPlan),
    internshipPlanCode: plan?.code ?? "",
    internshipDurationMonths: integerOrNull(
      record.internshipDurationMonths,
    ),
    internshipDurationDays: integerOrNull(
      record.internshipDurationDays,
    ),
    planAmount: plan?.amount ?? null,
    planAmountInPaise: plan?.amountInPaise ?? null,
    planCurrency: plan?.currency ?? null,
    planValid: hasValidPlan(record),
    planSelectedAt: iso(record.internshipSelectionAt),
    internshipSelectionAt: iso(record.internshipSelectionAt),
    internshipPlanSelectedAt: iso(record.internshipSelectionAt),
    internshipSelectionDeadlineAt: iso(
      record.internshipSelectionDeadlineAt,
    ),
    planSelectionExpiresAt: iso(
      record.internshipSelectionDeadlineAt,
    ),
    planSelectionRemainingSeconds: eligibility.paymentVerified ? null : remainingSeconds(record.internshipSelectionDeadlineAt, now),
    planSelectionExpired:
      !eligibility.paymentVerified && isExpired(record.internshipSelectionDeadlineAt, now),
    storedPaymentStatus: cleanString(record.paymentStatus),
    paymentStatus: getEffectivePaymentStatus(record, now),
    paymentVerified: eligibility.paymentVerified,
    paymentVerificationScope: "student_record_evidence",
    checkoutRemainingSeconds:
      getEffectivePaymentStatus(record, now) === "paid"
        ? null
        : remainingSeconds(record.razorpayCheckoutExpiresAt, now),
    checkoutExpired:
      getEffectivePaymentStatus(record, now) === "expired" &&
      isExpired(record.razorpayCheckoutExpiresAt, now),
    dashboardLoginActive: eligibility.dashboardLoginActive,
    dashboardCredentialsExpired: isCredentialExpired(record, now),
    dashboardAccountCurrentlyLocked: isDashboardLocked(record, now),
    internshipLifecycle: lifecycle,
    internshipCompletedAt: completion.completedAt,
    internshipPeriod: period,
    internshipCurrentDay: period.currentDay,
    internshipElapsedDays: period.elapsedDays,
    internshipRemainingDays: period.remainingDays,
    internshipCalendarProgressPercentage:
      period.calendarProgressPercentage,
    expiringSoon:
      lifecycle === "active" &&
      period.remainingDays !== null &&
      period.remainingDays > 0 &&
      period.remainingDays <= 7,
    completionRecord: completion,
    reviewRequired: reviewIndicators.length > 0,
    reviewIndicators,
    flowStage: getFlowStage(record, now),
    eligibility,
  };
}

function secureResponse(
  response: NextResponse,
  requestId: string,
): NextResponse {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(name, value);
  }

  response.headers.set("X-Request-ID", requestId);

  return response;
}

function successResponse(
  requestId: string,
  message: string,
  data: unknown,
  code = "SUCCESS",
  status = 200,
): NextResponse {
  return secureResponse(
    NextResponse.json(
      {
        success: true,
        message,
        code,
        requestId,
        data,
      },
      { status },
    ),
    requestId,
  );
}

function errorResponse(
  requestId: string,
  message: string,
  code: string,
  status: number,
): NextResponse {
  return secureResponse(
    NextResponse.json(
      {
        success: false,
        message,
        code,
        requestId,
      },
      { status },
    ),
    requestId,
  );
}

function handleError(
  error: unknown,
  requestId: string,
  method: string,
): NextResponse {
  if (error instanceof StudentOperationsServiceError) {
    return errorResponse(requestId, error.message, error.code, error.statusCode);
  }
  if (error instanceof ApiError) {
    return errorResponse(
      requestId,
      error.message,
      error.code,
      error.status,
    );
  }

  const details = asRecord(error);

  console.error("[StudentAdminStudents]", {
    requestId,
    method,
    errorName:
      error instanceof Error ? error.name : "UnknownError",
    errorCode:
      typeof details.code === "string" ||
      typeof details.code === "number"
        ? details.code
        : undefined,
  });

  if (details.code === 11000) {
    return errorResponse(
      requestId,
      "The operation conflicts with an existing record.",
      "DUPLICATE_RECORD",
      409,
    );
  }

  if (
    details.code === 50 ||
    details.code === 262 ||
    details.name === "MongoNetworkError" ||
    details.name === "MongoServerSelectionError"
  ) {
    return errorResponse(
      requestId,
      "The student directory is temporarily unavailable.",
      "DATABASE_UNAVAILABLE",
      503,
    );
  }

  return errorResponse(
    requestId,
    "Unable to complete the requested operation.",
    "INTERNAL_SERVER_ERROR",
    500,
  );
}

function getExpectedOrigin(request: NextRequest): string {
  const configured = firstString(
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.INVITATION_PUBLIC_ORIGIN,
  );

  if (
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1"].includes(
      request.nextUrl.hostname,
    )
  ) {
    return request.nextUrl.origin;
  }

  if (!configured) {
    throw new ApiError(
      503,
      "APP_ORIGIN_REQUIRED",
      "Application origin configuration is required.",
    );
  }

  try {
    const url = new URL(configured);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) {
      throw new Error("Invalid origin");
    }

    return url.origin;
  } catch {
    throw new ApiError(
      503,
      "INVALID_APP_CONFIGURATION",
      "Application origin is not configured correctly.",
    );
  }
}

function validateOrigin(request: NextRequest): void {
  const origin = request.headers.get("origin");

  const fetchSite = request.headers.get("sec-fetch-site");

  if (
    !origin ||
    origin === "null" ||
    fetchSite === "cross-site"
  ) {
    throw new ApiError(
      403,
      "INVALID_ORIGIN",
      "A valid same-origin request is required.",
    );
  }

  if (origin !== getExpectedOrigin(request)) {
    throw new ApiError(
      403,
      "CROSS_ORIGIN_FORBIDDEN",
      "Cross-origin requests are not permitted.",
    );
  }
}

function validateContentType(request: NextRequest): void {
  const contentType = (
    request.headers.get("content-type") ?? ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();

  const encoding = request.headers.get("content-encoding");
  if (encoding !== null && encoding.trim().toLowerCase() !== "identity") throw new ApiError(415, "INVALID_CONTENT_TYPE", "Unsupported request encoding.");
  if (contentType !== "application/json") {
    throw new ApiError(
      415,
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
    );
  }
}

async function readBoundedBody(
  request: NextRequest,
): Promise<string> {
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new ApiError(
        400,
        "INVALID_CONTENT_LENGTH",
        "Invalid request content length.",
      );
    }

    const length = Number(contentLength);

    if (
      !Number.isSafeInteger(length) ||
      length > MAX_BODY_BYTES
    ) {
      throw new ApiError(
        413,
        "PAYLOAD_TOO_LARGE",
        "Request payload is too large.",
      );
    }
  }

  if (!request.body) {
    throw new ApiError(
      400,
      "BODY_REQUIRED",
      "Request body is required.",
    );
  }

  const reader = request.body.getReader();

  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });

  let bytes = 0;

  let result = "";

  try {
    while (true) {
      const chunk = await reader.read();

      if (chunk.done) {
        break;
      }

      bytes += chunk.value.byteLength;

      if (bytes > MAX_BODY_BYTES) {
        throw new ApiError(
          413,
          "PAYLOAD_TOO_LARGE",
          "Request payload is too large.",
        );
      }

      result += decoder.decode(chunk.value, {
        stream: true,
      });
    }

    result += decoder.decode();
    if (contentLength !== null && bytes !== Number(contentLength)) {
      throw new ApiError(400, "INVALID_CONTENT_LENGTH", "Request content length does not match the body.");
    }

    return result;
  } catch (error) {
    await reader.cancel().catch(() => undefined);

    if (error instanceof ApiError) {
      throw error;
    }

    throw new ApiError(
      400,
      "INVALID_REQUEST_BODY",
      "Unable to read the request body.",
    );
  } finally {
    reader.releaseLock();
  }
}

async function authenticateAdmin(
  request: NextRequest,
): Promise<AuthenticatedAdmin> {
  const cookies = request.cookies.getAll(
    STUDENT_ADMIN_AUTH_COOKIE_NAME,
  );

  if (
    cookies.length !== 1 ||
    !cookies[0].value ||
    cookies[0].value.length > MAX_TOKEN_LENGTH
  ) {
    throw new ApiError(
      401,
      "AUTHENTICATION_REQUIRED",
      "An authorized Student Operations Admin session is required.",
    );
  }

  const verified = await getVerifiedStudentOperationsAdminFromToken(cookies[0].value);
  if (
    !verified ||
    !verified.mainAdminApproved ||
    verified.sessionVersion === undefined ||
    verified.permissionsVersion === undefined ||
    verified.issuedAt === undefined
  ) {
    throw new ApiError(401, "INVALID_SESSION", "An active Main Admin approved session is required.");
  }
  return {
    id: verified.id,
    adminId: verified.adminId,
    role: "Student Operations Admin",
    sessionType: "student-admin",
    session: {
      sessionVersion: verified.sessionVersion,
      permissionsVersion: verified.permissionsVersion,
      issuedAt: new Date(verified.issuedAt * 1000),
    },
  };
}

async function requirePermission(
  administrator: AuthenticatedAdmin,
  permission: Permission,
): Promise<void> {
  try {
    await requireStudentAdminSessionPermission(
      administrator.adminId,
      permission,
      administrator.session,
    );
  } catch (error: unknown) {
    const details = asRecord(error);

    const status = details.statusCode ?? details.status;

    if (status === 401) {
      throw new ApiError(
        401,
        "INVALID_SESSION",
        "Your administrator session must be renewed.",
      );
    }

    if (
      details.code === 50 ||
      details.name === "MongoNetworkError" ||
      details.name === "MongoServerSelectionError" ||
      status === 500 ||
      status === 503
    ) {
      throw new ApiError(
        503,
        "AUTHORIZATION_UNAVAILABLE",
        "Administrator authorization is temporarily unavailable.",
      );
    }

    throw new ApiError(
      403,
      "MAIN_ADMIN_PERMISSION_REQUIRED",
      `Main Admin approval and ${permission} permission are required.`,
    );
  }
}

async function requirePermissions(
  administrator: AuthenticatedAdmin,
  permissions: readonly Permission[],
): Promise<void> {
  for (const permission of permissions) {
    await requirePermission(administrator, permission);
  }
}

async function loadPermissions(
  administrator: AuthenticatedAdmin,
): Promise<Permissions> {
  const entries = await Promise.all(
    PERMISSION_KEYS.map(async (permission) => {
      try {
        await requirePermission(administrator, permission);

        return [permission, true] as const;
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.status === 403
        ) {
          return [permission, false] as const;
        }

        throw error;
      }
    }),
  );

  return Object.fromEntries(entries) as Permissions;
}

function createActor(
  administrator: AuthenticatedAdmin,
): StudentActor {
  return {
    id: administrator.id,
    role: administrator.role,
  };
}

function queryString(
  request: NextRequest,
  key: string,
): string {
  const values = request.nextUrl.searchParams.getAll(key);

  if (values.length > 1) {
    throw new ApiError(
      400,
      "DUPLICATE_QUERY_PARAMETER",
      `Duplicate ${key} query parameter.`,
    );
  }

  return (values[0] ?? "").trim();
}

function positiveInteger(
  value: string,
  fallback: number,
  maximum: number,
): number {
  if (!value) {
    return fallback;
  }

  if (!/^\d+$/.test(value)) {
    throw new ApiError(
      400,
      "INVALID_PAGINATION",
      "Pagination values must be positive integers.",
    );
  }

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number < 1 ||
    number > maximum
  ) {
    throw new ApiError(
      400,
      "INVALID_PAGINATION",
      "Pagination value is outside the allowed range.",
    );
  }

  return number;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mongoString(field: string): JsonObject {
  return {
    $convert: {
      input: `$${field}`,
      to: "string",
      onError: "",
      onNull: "",
    },
  };
}

function mongoStatus(field: string): JsonObject {
  return {
    $replaceAll: {
      input: {
        $replaceAll: {
          input: {
            $toLower: {
              $trim: {
                input: mongoString(field),
              },
            },
          },
          find: "-",
          replacement: "_",
        },
      },
      find: " ",
      replacement: "_",
    },
  };
}

function mongoDate(field: string): JsonObject {
  return {
    $convert: {
      input: `$${field}`,
      to: "date",
      onError: null,
      onNull: null,
    },
  };
}

function mongoNumber(field: string): JsonObject {
  return {
    $cond: [
      { $isNumber: `$${field}` },
      `$${field}`,
      null,
    ],
  };
}

function mongoPercentage(field: string): JsonObject {
  const value = mongoNumber(field);

  return {
    $cond: [
      {
        $and: [
          { $ne: [value, null] },
          { $gte: [value, 0] },
          { $lte: [value, 100] },
        ],
      },
      value,
      null,
    ],
  };
}

function mongoDomain(): JsonObject {
  return {
    $let: {
      vars: {
        domains: {
          $filter: {
            input: [
              {
                $trim: {
                  input: mongoString("selectedInternshipDomain"),
                },
              },
              {
                $trim: {
                  input: mongoString("internshipDomain"),
                },
              },
              {
                $trim: {
                  input: mongoString("domain"),
                },
              },
              {
                $trim: {
                  input: mongoString("internshipTrack"),
                },
              },
            ],
            as: "domain",
            cond: {
              $ne: ["$$domain", ""],
            },
          },
        },
      },
      in: {
        $ifNull: [
          {
            $arrayElemAt: ["$$domains", 0],
          },
          "Unassigned",
        ],
      },
    },
  };
}

function buildLifecycleExpression(now: Date): JsonObject {
  const internship = mongoStatus("internshipStatus");

  const operations = mongoStatus("studentOpsStatus");

  const approval = mongoStatus("studentOpsApprovalStatus");

  const dashboard = mongoStatus("dashboardStatus");

  const start = mongoDate("internshipStartedAt");

  const end = mongoDate("internshipEndsAt");

  return {
    $switch: {
      branches: [
        {
          case: {
            $or: [
              { $eq: [internship, "completed"] },
              { $eq: [operations, "completed"] },
            ],
          },
          then: "completed",
        },
        {
          case: {
            $or: [
              {
                $in: [
                  internship,
                  [
                    "rejected",
                    "cancelled",
                    "canceled",
                    "terminated",
                    "withdrawn",
                  ],
                ],
              },
              { $eq: [approval, "rejected"] },
              {
                $eq: [
                  mongoStatus("adminApprovalStatus"),
                  "rejected",
                ],
              },
            ],
          },
          then: "rejected",
        },
        {
          case: {
            $or: [
              { $eq: [internship, "suspended"] },
              { $eq: [operations, "suspended"] },
              { $eq: [dashboard, "suspended"] },
            ],
          },
          then: "suspended",
        },
        {
          case: {
            $or: [
              { $eq: [internship, "expired"] },
              { $eq: [operations, "expired"] },
              {
                $and: [
                  { $ne: [start, null] },
                  { $ne: [end, null] },
                  { $gt: [end, start] },
                  { $lte: [end, now] },
                ],
              },
            ],
          },
          then: "expired",
        },
        {
          case: {
            $or: [
              {
                $in: [
                  internship,
                  ["active", "ongoing", "in_progress"],
                ],
              },
              { $eq: [operations, "active"] },
            ],
          },
          then: {
            $cond: [
              {
                $and: [
                  { $ne: [start, null] },
                  { $gt: [start, now] },
                ],
              },
              "upcoming",
              "active",
            ],
          },
        },
        {
          case: {
            $or: [
              { $eq: [approval, "approved"] },
              { $eq: [internship, "upcoming"] },
            ],
          },
          then: "upcoming",
        },
        {
          case: {
            $or: [
              {
                $in: [
                  internship,
                  [
                    "pending",
                    "pending_review",
                    "payment_pending",
                    "approved",
                    "selected",
                    "locked",
                  ],
                ],
              },
              { $eq: [approval, "pending"] },
              { $eq: [operations, "pending"] },
            ],
          },
          then: "pending",
        },
      ],
      default: "unconfirmed",
    },
  };
}

function buildComputedFields(
  now: Date,
): PipelineStage.AddFields {
  return {
    $addFields: {
      _monitoringDomain: mongoDomain(),
      _monitoringLifecycle: buildLifecycleExpression(now),
    },
  };
}

function buildPlanFilter(code: PlanCode): JsonObject {
  const aliases: Record<PlanCode, string[]> = {
    ONE_MONTH: [
      "one_month",
      "one_months",
      "one_month_plan",
      "1_month",
      "1_months",
      "1m",
    ],
    THREE_MONTHS: [
      "three_months",
      "three_month",
      "three_month_plan",
      "3_month",
      "3_months",
      "3m",
    ],
    SIX_MONTHS: [
      "six_months",
      "six_month",
      "six_month_plan",
      "6_month",
      "6_months",
      "6m",
    ],
  };

  return {
    $expr: {
      $in: [
        {
          $cond: [
            {
              $ne: [
                mongoStatus("internshipPlanCode"),
                "",
              ],
            },
            mongoStatus("internshipPlanCode"),
            mongoStatus("internshipPlan"),
          ],
        },
        aliases[code],
      ],
    },
  };
}

function buildPaymentReversalFilter(): JsonObject {
  return {
    $or: [
      {
        paymentStatus: {
          $in: [...PAYMENT_REVERSAL_STATUSES],
        },
      },
      {
        paymentRefundAmount: { $gt: 0 },
      },
      {
        totalRefundedAmount: { $gt: 0 },
      },
      {
        paymentRefundedAt: { $type: "date" },
      },
    ],
  };
}

function buildVerifiedPaymentFilter(now: Date): JsonObject {
  return {
    $and: [
      {
        paymentStatus: "paid",
        paymentCurrency: "INR",
        paymentVerifiedAt: {
          $type: "date",
          $lte: now,
        },
        paymentCompletedAt: {
          $type: "date",
          $lte: now,
        },
        razorpayOrderId: /^order_[A-Za-z0-9]+$/,
        razorpayPaymentId: /^pay_[A-Za-z0-9]+$/,
        paymentReconciliationRequired: {
          $ne: true,
        },
        reconciliationRequired: {
          $ne: true,
        },
      },
      {
        $nor: [buildPaymentReversalFilter()],
      },
      {
        $expr: {
          $and: [
            {
              $lte: [
                "$paymentCompletedAt",
                "$paymentVerifiedAt",
              ],
            },
            {
              $in: [
                mongoStatus("paymentVerificationSource"),
                Array.from(PAYMENT_VERIFICATION_SOURCES),
              ],
            },
            {
              $in: [
                mongoStatus("paymentGatewayOrderStatus"),
                ["", "paid"],
              ],
            },
            {
              $in: [
                mongoStatus("paymentGatewayPaymentStatus"),
                ["", "captured"],
              ],
            },
          ],
        },
      },
      {
        $or: Object.values(INTERNSHIP_PLANS).map(
          (plan) => ({
            $and: [
              buildPlanFilter(plan.code),
              {
                paymentAmount: plan.amount,
                internshipDurationMonths: plan.durationMonths,
                internshipDurationDays: plan.durationDays,
              },
            ],
          }),
        ),
      },
    ],
  };
}

function buildMainAdminApprovalFilter(): JsonObject {
  return {
    adminApprovalStatus: "approved",
    adminApprovedBy: /^[a-f0-9]{24}$/i,
    adminApprovedAt: { $type: "date", $lte: new Date() },
    assessmentScore: { $gte: 1 },
    $or: [
      { flowVersion: { $ne: 2 }, assessmentPassingScore: 36, assessmentScore: { $gte: 36, $lte: 90 } },
      { flowVersion: 2, assessmentPassingScore: { $gte: 1 }, applicantId: { $type: "string", $ne: "" }, selectionAssessmentId: { $type: "objectId" }, selectionAttemptId: { $type: "objectId" }, $expr: { $gte: ["$assessmentScore", "$assessmentPassingScore"] } },
    ],
    applicationStatus: {
      $in: ["approved", "selected", "accepted"],
    },
    assessmentStatus: {
      $in: ["completed", "passed", "evaluated"],
    },
    resultStatus: {
      $in: ["passed", "qualified", "selected"],
    },
    internshipStatus: {
      $in: [
        "approved",
        "selected",
        "active",
        "ongoing",
        "in_progress",
        "completed",
      ],
    },
  };
}

function buildActiveLoginFilter(now: Date): JsonObject {
  return {
    $and: [
      buildMainAdminApprovalFilter(),
      buildVerifiedPaymentFilter(now),
      {
        _monitoringLifecycle: "active",
        studentOpsApprovalStatus: "approved",
        dashboardStatus: "active",
        dashboardLoginEnabled: true,
        dashboardCredentialsGenerated: true,
        dashboardCredentialsEmailSent: true,
        emailVerified: true,
        operationsSyncStatus: "synced",
        dashboardCredentialsGeneratedAt: { $type: "date", $lte: now },
        dashboardStudentId: {
          $type: "string",
          $regex: /\S/,
        },
        internshipStartedAt: {
          $type: "date",
          $lte: now,
        },
        internshipEndsAt: {
          $type: "date",
          $gt: now,
        },
      },
      {
        $or: [
          {
            dashboardLockedUntil: {
              $type: "date",
              $lte: now,
            },
          },
          {
            dashboardAccountLocked: {
              $ne: true,
            },
            dashboardLockedUntil: null,
          },
        ],
      },
      {
        $expr: {
          $and: [{ $or: [{ $ne: ["$flowVersion", 2] }, { $and: [{ $regexMatch: { input: { $convert: { input: "$dashboardStudentId", to: "string", onError: "", onNull: "" } }, regex: /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/i } }, { $ne: [{ $toUpper: "$dashboardStudentId" }, { $toUpper: "$applicantId" }] }, { $ne: [{ $toUpper: "$dashboardStudentId" }, { $toUpper: "$studentId" }] }] }] }, { $eq: ["$dashboardCredentialsExpiresAt", "$internshipEndsAt"] }, { $eq: [
            {
              $subtract: [
                "$internshipEndsAt",
                "$internshipStartedAt",
              ],
            },
            {
              $multiply: [
                "$internshipDurationDays",
                DAY_MS,
              ],
            },
          ] }],
        },
      },
    ],
  };
}

function buildExpiredPaymentFilter(now: Date): JsonObject {
  return {
    $or: [
      {
        paymentStatus: "expired",
      },
      {
        paymentStatus: {
          $in: [
            "pending",
            "created",
            "initiated",
            "processing",
          ],
        },
        razorpayCheckoutExpiresAt: {
          $type: "date",
          $lte: now,
        },
      },
      {
        paymentStatus: {
          $nin: [
            "paid",
            "refunded",
            "partially_refunded",
            "failed",
            "cancelled",
            "canceled",
            "disputed",
            "chargeback",
            "reversed",
          ],
        },
        internshipSelectionAt: null,
        internshipSelectionDeadlineAt: {
          $type: "date",
          $lte: now,
        },
      },
    ],
  };
}

function buildPendingPaymentFilter(now: Date): JsonObject {
  return {
    $and: [
      {
        $or: [
          {
            paymentStatus: {
              $in: [
                "pending",
                "created",
                "initiated",
                "processing",
                "",
              ],
            },
          },
          {
            paymentStatus: null,
          },
        ],
      },
      {
        $nor: [buildExpiredPaymentFilter(now)],
      },
    ],
  };
}

function buildPendingOperationsFilter(
  now: Date,
): JsonObject {
  return {
    $and: [
      buildMainAdminApprovalFilter(),
      buildVerifiedPaymentFilter(now),
      {
        studentOpsApprovalStatus: "pending",
        _monitoringLifecycle: {
          $nin: [
            "completed",
            "expired",
            "suspended",
            "rejected",
          ],
        },
      },
    ],
  };
}

function buildExpiringSoonFilter(now: Date): JsonObject {
  return {
    _monitoringLifecycle: "active",
    internshipEndsAt: {
      $type: "date",
      $gt: now,
      $lte: new Date(now.getTime() + 7 * DAY_MS),
    },
  };
}

function buildReviewFilter(now: Date): JsonObject {
  return {
    $or: [
      {
        paymentReconciliationRequired: true,
      },
      {
        reconciliationRequired: true,
      },
      buildPaymentReversalFilter(),
      {
        operationsSyncStatus: "failed",
      },
      {
        _monitoringLifecycle: {
          $in: [
            "completed",
            "expired",
            "suspended",
            "rejected",
          ],
        },
        dashboardLoginEnabled: true,
      },
      {
        _monitoringLifecycle: "completed",
        $or: [
          {
            internshipCompletedAt: null,
          },
          {
            internshipCompletedAt: {
              $gt: now,
            },
          },
        ],
      },
      {
        _monitoringLifecycle: {
          $in: ["active", "upcoming"],
        },
        attendancePercentage: {
          $type: "number",
          $gte: 0,
          $lt: 100,
        },
      },
      {
        _monitoringLifecycle: {
          $in: ["active", "upcoming"],
        },
        $or: [
          {
            weeklyAssessmentStatus: "failed",
          },
          {
            saturdayAssessmentStatus: "failed",
          },
        ],
      },
      {
        $and: [
          {
            _monitoringLifecycle: "active",
          },
          {
            $nor: [buildActiveLoginFilter(now)],
          },
        ],
      },
      buildExpiringSoonFilter(now),
    ],
  };
}

function parseBooleanFilter(
  value: string,
  field: string,
): boolean | null {
  const normalized = value.toLowerCase();

  if (!normalized || normalized === "all") {
    return null;
  }

  if (
    ["true", "1", "yes", "enabled", "active"].includes(
      normalized,
    )
  ) {
    return true;
  }

  if (
    ["false", "0", "no", "disabled", "inactive", "off"].includes(
      normalized,
    )
  ) {
    return false;
  }

  throw new ApiError(
    400,
    "INVALID_BOOLEAN_FILTER",
    `Invalid ${field} filter.`,
  );
}

function buildMongoStudentFilter(
  request: NextRequest,
  now: Date,
): JsonObject {
  const clauses: JsonObject[] = [];

  for (const field of STATUS_FIELDS) {
    const value = queryString(request, field);

    if (!value || value.toLowerCase() === "all") {
      continue;
    }

    if (!/^[A-Za-z0-9 _-]{1,80}$/.test(value)) {
      throw new ApiError(
        400,
        "INVALID_STATUS_FILTER",
        `Invalid ${field} filter.`,
      );
    }

    const normalized = normalizeStatus(value);

    if (field === "paymentStatus") {
      if (normalized === "expired") {
        clauses.push(buildExpiredPaymentFilter(now));
        continue;
      }

      if (normalized === "pending") {
        clauses.push(buildPendingPaymentFilter(now));
        continue;
      }

      if (normalized === "verified") {
        clauses.push(buildVerifiedPaymentFilter(now));
        continue;
      }

      if (normalized === "refunded") {
        clauses.push({
          paymentStatus: {
            $in: ["refunded", "partially_refunded"],
          },
        });
        continue;
      }
    }

    if (
      field === "internshipStatus" &&
      [
        "active",
        "upcoming",
        "completed",
        "expired",
        "suspended",
      ].includes(normalized)
    ) {
      clauses.push({
        _monitoringLifecycle: normalized,
      });

      continue;
    }

    clauses.push({
      $expr: {
        $eq: [
          mongoStatus(field),
          normalized,
        ],
      },
    });
  }

  const requestedPlan = firstString(
    queryString(request, "internshipPlanCode"),
    queryString(request, "planCode"),
    queryString(request, "plan"),
  );

  if (
    requestedPlan &&
    requestedPlan.toLowerCase() !== "all"
  ) {
    const code = normalizePlanCode(requestedPlan);

    if (!code) {
      throw new ApiError(
        400,
        "INVALID_PLAN_FILTER",
        "Invalid internship plan.",
      );
    }

    clauses.push(buildPlanFilter(code));
  }

  const domain = queryString(request, "domain");

  if (domain && domain.toLowerCase() !== "all") {
    if (
      domain.length > MAX_DOMAIN_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(domain)
    ) {
      throw new ApiError(
        400,
        "INVALID_DOMAIN_FILTER",
        "Invalid internship domain.",
      );
    }

    clauses.push({
      _monitoringDomain: new RegExp(
        `^${escapeRegex(domain)}$`,
        "i",
      ),
    });
  }

  const lifecycle = normalizeStatus(
    queryString(request, "lifecycle"),
  );

  if (lifecycle && lifecycle !== "all") {
    if (["review", "review_required"].includes(lifecycle)) {
      clauses.push(buildReviewFilter(now));
    } else {
      if (
        ![
          "active",
          "upcoming",
          "completed",
          "expired",
          "suspended",
          "pending",
          "rejected",
          "unconfirmed",
        ].includes(lifecycle)
      ) {
        throw new ApiError(
          400,
          "INVALID_LIFECYCLE_FILTER",
          "Invalid internship lifecycle.",
        );
      }

      clauses.push({
        _monitoringLifecycle: lifecycle,
      });
    }
  }

  const login = parseBooleanFilter(
    queryString(request, "dashboardLogin"),
    "dashboardLogin",
  );

  if (login === true) {
    clauses.push(buildActiveLoginFilter(now));
  } else if (login === false) {
    clauses.push({
      $nor: [buildActiveLoginFilter(now)],
    });
  }

  const dashboardLoginEnabled = parseBooleanFilter(
    queryString(request, "dashboardLoginEnabled"),
    "dashboardLoginEnabled",
  );

  if (dashboardLoginEnabled !== null) {
    clauses.push(
      dashboardLoginEnabled
        ? { dashboardLoginEnabled: true }
        : { dashboardLoginEnabled: { $ne: true } },
    );
  }

  const expiringSoon = parseBooleanFilter(
    queryString(request, "expiringSoon"),
    "expiringSoon",
  );

  if (expiringSoon === true) {
    clauses.push(buildExpiringSoonFilter(now));
  } else if (expiringSoon === false) {
    clauses.push({
      $nor: [buildExpiringSoonFilter(now)],
    });
  }

  const reviewRequired = parseBooleanFilter(
    queryString(request, "reviewRequired"),
    "reviewRequired",
  );

  if (reviewRequired === true) {
    clauses.push(buildReviewFilter(now));
  } else if (reviewRequired === false) {
    clauses.push({
      $nor: [buildReviewFilter(now)],
    });
  }

  const search = queryString(request, "search");

  if (
    search.length > MAX_SEARCH_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(search)
  ) {
    throw new ApiError(
      400,
      "INVALID_SEARCH",
      "The search query is invalid or too long.",
    );
  }

  if (search) {
    const regex = new RegExp(
      escapeRegex(search),
      "i",
    );

    clauses.push({
      $or: [
        { applicantId: regex },
        { studentId: regex },
        { dashboardStudentId: regex },
        { applicationId: regex },
        { fullName: regex },
        { email: regex },
        { phone: regex },
        { internshipTrack: regex },
        { _monitoringDomain: regex },
      ],
    });
  }

  return clauses.length
    ? { $and: clauses }
    : {};
}

// Keep expired and completed interns in the directory. An approval without
// an independent issued identity stays in Applications for recovery.
const enrolledIntern = {
  studentOpsApprovalStatus: "approved",
  paymentStatus: { $nin: ["unpaid", "pending", "failed"] },
  dashboardStudentId: /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/,
  $expr: { $and: [{ $ne: ["$dashboardStudentId", "$applicantId"] }, { $ne: ["$dashboardStudentId", "$studentId"] }] },
};

function countPipeline(
  filter: JsonObject = {},
): PipelineStage.FacetPipelineStage[] {
  return [
    {
      $match: filter,
    },
    {
      $count: "count",
    },
  ];
}

function countFacet(
  source: JsonObject,
  key: string,
): number {
  const entries = source[key];

  if (!Array.isArray(entries) || entries.length === 0) {
    return 0;
  }

  return integerOrNull(asRecord(entries[0]).count) ?? 0;
}

async function loadStatistics(
  now: Date,
): Promise<JsonObject> {
  const facets = {
    totalStudents: [
      { $count: "count" },
    ],
    enabledFlag: countPipeline({ dashboardLoginEnabled: true }),
    activeLogin: countPipeline(
      buildActiveLoginFilter(now),
    ),
    paidStudents: countPipeline({
      paymentStatus: "paid",
    }),
    verifiedPayments: countPipeline(
      buildVerifiedPaymentFilter(now),
    ),
    pendingPayments: countPipeline(
      buildPendingPaymentFilter(now),
    ),
    expiredPayments: countPipeline(
      buildExpiredPaymentFilter(now),
    ),
    refundedPayments: countPipeline({
      paymentStatus: {
        $in: ["refunded", "partially_refunded"],
      },
    }),
    pendingOperations: countPipeline(
      buildPendingOperationsFilter(now),
    ),
    activeOperations: countPipeline({
      studentOpsStatus: "active",
    }),
    mainAdminApproved: countPipeline({
      adminApprovalStatus: "approved",
    }),
    pendingDispatch: countPipeline({ dashboardCredentialsEmailSent: { $ne: true } }),
    activeInternships: countPipeline({
      _monitoringLifecycle: "active",
    }),
    upcomingInternships: countPipeline({
      _monitoringLifecycle: "upcoming",
    }),
    completedInternships: countPipeline({
      _monitoringLifecycle: "completed",
    }),
    expiredInternships: countPipeline({
      _monitoringLifecycle: "expired",
    }),
    suspendedInternships: countPipeline({
      _monitoringLifecycle: "suspended",
    }),
    pendingInternships: countPipeline({
      _monitoringLifecycle: "pending",
    }),
    rejectedInternships: countPipeline({
      _monitoringLifecycle: "rejected",
    }),
    expiringSoon: countPipeline(
      buildExpiringSoonFilter(now),
    ),
    reviewRequired: countPipeline(
      buildReviewFilter(now),
    ),
    oneMonth: countPipeline(
      buildPlanFilter("ONE_MONTH"),
    ),
    threeMonths: countPipeline(
      buildPlanFilter("THREE_MONTHS"),
    ),
    sixMonths: countPipeline(
      buildPlanFilter("SIX_MONTHS"),
    ),
    expiredPlanSelections: countPipeline({
      internshipSelectionAt: null,
      internshipSelectionDeadlineAt: {
        $type: "date",
        $lte: now,
      },
      paymentStatus: {
        $nin: [
          "paid",
          "refunded",
          "partially_refunded",
          "disputed",
          "chargeback",
        ],
      },
    }),
    generatedCertificates: countPipeline({
      certificateStatus: {
        $in: ["generated", "issued", "verified"],
      },
      certificateId: {
        $type: "string",
        $regex: /\S/,
      },
    }),
    activeDomains: [
      {
        $match: {
          _monitoringLifecycle: "active",
          _monitoringDomain: {
            $ne: "Unassigned",
          },
        },
      },
      {
        $group: {
          _id: {
            $toLower: "$_monitoringDomain",
          },
        },
      },
      {
        $count: "count",
      },
    ],
  };

  const result = await StudentModel.aggregate([
    { $match: enrolledIntern },
    {
      $project: STUDENT_PROJECTION,
    },
    buildComputedFields(now),
    {
      $facet: facets as never,
    },
  ] as PipelineStage[])
    .option({
      maxTimeMS: QUERY_TIMEOUT,
      allowDiskUse: true,
    })
    .exec();

  const data = asRecord(result[0]);

  const count = (key: string) => countFacet(data, key);

  const totalStudents = count("totalStudents");

  const dashboardLoginEnabled = count("activeLogin");

  const paidStudents = count("paidStudents");

  const verifiedPayments = count("verifiedPayments");

  return {
    enabledFlag: count("enabledFlag"),
    scope: "approved_interns",
    paymentVerificationScope: "student_record_evidence",
    totalStudents,
    dashboardLoginEnabled,
    dashboardLoginDisabled: Math.max(
      0,
      totalStudents - dashboardLoginEnabled,
    ),
    activeStudents: count("activeOperations"),
    paidStudents,
    verifiedPayments,
    unverifiedPaidStudents: Math.max(
      0,
      paidStudents - verifiedPayments,
    ),
    pendingPayments: count("pendingPayments"),
    expiredPayments: count("expiredPayments"),
    refundedPayments: count("refundedPayments"),
    pendingOperationsApprovals: count("pendingOperations"),
    mainAdminApproved: count("mainAdminApproved"),
    pendingDispatch: count("pendingDispatch"),
    activeInternships: count("activeInternships"),
    upcomingInternships: count("upcomingInternships"),
    completedInternships: count("completedInternships"),
    expiredInternships: count("expiredInternships"),
    suspendedInternships: count("suspendedInternships"),
    pendingInternships: count("pendingInternships"),
    rejectedInternships: count("rejectedInternships"),
    activeDomains: count("activeDomains"),
    expiringSoon: count("expiringSoon"),
    reviewRequired: count("reviewRequired"),
    studentsRequiringReview: count("reviewRequired"),
    generatedCertificates: count("generatedCertificates"),
    expiredPlanSelections: count("expiredPlanSelections"),
    internshipPlans: {
      ONE_MONTH: count("oneMonth"),
      THREE_MONTHS: count("threeMonths"),
      SIX_MONTHS: count("sixMonths"),
    },
    generatedAt: now.toISOString(),
  };
}

function sumLifecycle(
  lifecycle: Lifecycle,
): JsonObject {
  return {
    $sum: {
      $cond: [
        {
          $eq: [
            "$_monitoringLifecycle",
            lifecycle,
          ],
        },
        1,
        0,
      ],
    },
  };
}

async function loadDomainStatistics(now: Date) {
  const learningProgress = mongoPercentage(
    "learningProgressPercentage",
  );

  const attendance = mongoPercentage(
    "attendancePercentage",
  );

  const taskProgress = mongoPercentage(
    "taskCompletionPercentage",
  );

  const activeLearning = {
    $cond: [
      {
        $eq: [
          "$_monitoringLifecycle",
          "active",
        ],
      },
      learningProgress,
      null,
    ],
  };

  const result = await StudentModel.aggregate([
    { $match: enrolledIntern },
    {
      $project: STUDENT_PROJECTION,
    },
    buildComputedFields(now),
    {
      $addFields: {
        _domainKey: {
          $toLower: "$_monitoringDomain",
        },
        _planKey: {
          $cond: [
            {
              $ne: [
                mongoStatus("internshipPlanCode"),
                "",
              ],
            },
            mongoStatus("internshipPlanCode"),
            mongoStatus("internshipPlan"),
          ],
        },
      },
    },
    {
      $group: {
        _id: "$_domainKey",
        name: {
          $first: "$_monitoringDomain",
        },
        totalStudents: {
          $sum: 1,
        },
        active: sumLifecycle("active"),
        upcoming: sumLifecycle("upcoming"),
        completed: sumLifecycle("completed"),
        expired: sumLifecycle("expired"),
        suspended: sumLifecycle("suspended"),
        pending: sumLifecycle("pending"),
        rejected: sumLifecycle("rejected"),
        averageLearningProgress: {
          $avg: activeLearning,
        },
        averageAttendance: {
          $avg: {
            $cond: [
              {
                $eq: [
                  "$_monitoringLifecycle",
                  "active",
                ],
              },
              attendance,
              null,
            ],
          },
        },
        averageTaskCompletion: {
          $avg: {
            $cond: [
              {
                $eq: [
                  "$_monitoringLifecycle",
                  "active",
                ],
              },
              taskProgress,
              null,
            ],
          },
        },
        learningRecordsAvailable: {
          $sum: {
            $cond: [
              {
                $ne: [
                  activeLearning,
                  null,
                ],
              },
              1,
              0,
            ],
          },
        },
        expiringSoon: {
          $sum: {
            $cond: [
              {
                $and: [
                  {
                    $eq: [
                      "$_monitoringLifecycle",
                      "active",
                    ],
                  },
                  {
                    $gt: [
                      mongoDate("internshipEndsAt"),
                      now,
                    ],
                  },
                  {
                    $lte: [
                      mongoDate("internshipEndsAt"),
                      new Date(
                        now.getTime() + 7 * DAY_MS,
                      ),
                    ],
                  },
                ],
              },
              1,
              0,
            ],
          },
        },
        oneMonth: {
          $sum: {
            $cond: [
              {
                $in: [
                  "$_planKey",
                  [
                    "one_month",
                    "one_months",
                    "one_month_plan",
                    "1_month",
                    "1_months",
                    "1m",
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
        threeMonths: {
          $sum: {
            $cond: [
              {
                $in: [
                  "$_planKey",
                  [
                    "three_months",
                    "three_month",
                    "three_month_plan",
                    "3_month",
                    "3_months",
                    "3m",
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
        sixMonths: {
          $sum: {
            $cond: [
              {
                $in: [
                  "$_planKey",
                  [
                    "six_months",
                    "six_month",
                    "six_month_plan",
                    "6_month",
                    "6_months",
                    "6m",
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
    {
      $sort: {
        active: -1,
        totalStudents: -1,
        _id: 1,
      },
    },
    {
      $limit: MAX_DOMAIN_SUMMARIES + 1,
    },
  ] as PipelineStage[])
    .option({
      maxTimeMS: QUERY_TIMEOUT,
      allowDiskUse: true,
    })
    .exec();

  const roundedPercentage = (value: unknown) => {
    const number = percentageOrNull(value);

    return number === null
      ? null
      : Number(number.toFixed(2));
  };

  const domains = result
    .slice(0, MAX_DOMAIN_SUMMARIES)
    .map((item: unknown) => {
      const record = asRecord(item);

      const total = integerOrNull(record.totalStudents) ?? 0;

      const active = integerOrNull(record.active) ?? 0;

      const completed = integerOrNull(record.completed) ?? 0;

      const upcoming = integerOrNull(record.upcoming) ?? 0;

      const expired = integerOrNull(record.expired) ?? 0;

      const averageLearning = roundedPercentage(
        record.averageLearningProgress,
      );

      return {
        key: cleanString(record._id),
        name: cleanString(record.name) || "Unassigned",
        domain: cleanString(record.name) || "Unassigned",
        total,
        totalStudents: total,
        active,
        activeStudents: active,
        upcoming,
        upcomingStudents: upcoming,
        completed,
        completedStudents: completed,
        expired,
        expiredStudents: expired,
        suspended: integerOrNull(record.suspended) ?? 0,
        pending: integerOrNull(record.pending) ?? 0,
        rejected: integerOrNull(record.rejected) ?? 0,
        expiringSoon: integerOrNull(record.expiringSoon) ?? 0,
        averageLearning,
        averageLearningProgress: averageLearning,
        averageAttendance: roundedPercentage(
          record.averageAttendance,
        ),
        averageTaskCompletion: roundedPercentage(
          record.averageTaskCompletion,
        ),
        learningRecordsAvailable:
          integerOrNull(record.learningRecordsAvailable) ?? 0,
        plans: {
          ONE_MONTH: integerOrNull(record.oneMonth) ?? 0,
          THREE_MONTHS: integerOrNull(record.threeMonths) ?? 0,
          SIX_MONTHS: integerOrNull(record.sixMonths) ?? 0,
        },
        averageScope: "active_students_with_available_metrics",
      };
    });

  return {
    scope: "approved_interns",
    domains,
    truncated: result.length > MAX_DOMAIN_SUMMARIES,
    returnedDomains: domains.length,
    maximumDomains: MAX_DOMAIN_SUMMARIES,
  };
}

async function loadStudentPage(
  filter: JsonObject,
  page: number,
  limit: number,
  now: Date,
) {
  const skip = (page - 1) * limit;

  const pipeline: PipelineStage[] = [
    { $match: enrolledIntern },
    {
      $project: STUDENT_PROJECTION,
    },
    buildComputedFields(now),
    {
      $match: filter,
    },
    {
      $facet: {
        records: [
          {
            $sort: {
              createdAt: -1,
              _id: -1,
            },
          },
          {
            $skip: skip,
          },
          {
            $limit: limit,
          },
          {
            $project: {
              _monitoringDomain: 0,
              _monitoringLifecycle: 0,
            },
          },
        ],
        pagination: [
          {
            $count: "total",
          },
        ],
      },
    },
  ];

  const results = await StudentModel.aggregate(pipeline)
    .option({
      maxTimeMS: QUERY_TIMEOUT,
      allowDiskUse: true,
    })
    .exec();

  const result = asRecord(results[0]);

  const records = Array.isArray(result.records)
    ? result.records.map(asRecord)
    : [];

  const pagination = Array.isArray(result.pagination)
    ? asRecord(result.pagination[0])
    : {};

  const total = integerOrNull(pagination.total) ?? 0;

  return {
    records,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

async function findStudent(
  studentId: string,
): Promise<JsonObject> {
  const clauses: JsonObject[] = [
    { applicantId: studentId },
    {
      studentId,
    },
    {
      dashboardStudentId: studentId,
    },
    {
      applicationId: studentId,
    },
  ];

  if (/^[a-fA-F0-9]{24}$/.test(studentId)) {
    clauses.push({
      _id: new Types.ObjectId(studentId),
    });
  }

  const records = await StudentModel.find({
    $or: clauses,
  })
    .select(STUDENT_FIELDS.join(" "))
    .limit(2)
    .maxTimeMS(QUERY_TIMEOUT)
    .lean()
    .exec();

  if (records.length === 0) {
    throw new ApiError(
      404,
      "STUDENT_NOT_FOUND",
      "The student record was not found.",
    );
  }

  if (records.length > 1) {
    throw new ApiError(
      409,
      "AMBIGUOUS_STUDENT_ID",
      "The identifier matches multiple student records.",
    );
  }

  return asRecord(records[0]);
}

async function assertOfficialSelection(student: JsonObject, now: Date): Promise<void> {
  if (!hasMainAdminApproval(student) || !hasPassedAssessment(student)) throw new ApiError(409, "ASSESSMENT_EVIDENCE_INVALID", "Main Admin approval and a passed selection assessment are required.");
  const studentId = student._id instanceof Types.ObjectId
    ? student._id
    : /^[a-fA-F0-9]{24}$/.test(cleanString(student._id))
      ? new Types.ObjectId(cleanString(student._id))
      : null;
  if (!studentId) throw new ApiError(409, "ASSESSMENT_EVIDENCE_INVALID", "The student identity could not be reconciled with the assessment attempt.");
  const attemptFilter: { studentId: Types.ObjectId; _id?: Types.ObjectId } = { studentId };
  if (student.flowVersion === 2) {
    const selectionAttemptId = student.selectionAttemptId instanceof Types.ObjectId
      ? student.selectionAttemptId
      : /^[a-fA-F0-9]{24}$/.test(cleanString(student.selectionAttemptId))
        ? new Types.ObjectId(cleanString(student.selectionAttemptId))
        : null;
    if (!selectionAttemptId) throw new ApiError(409, "ASSESSMENT_EVIDENCE_INVALID", "The selection assessment attempt identity could not be reconciled.");
    attemptFilter._id = selectionAttemptId;
  }
  const Attempt = await getAssessmentAttemptModel();
  const attempt = await Attempt.findOne(attemptFilter).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(QUERY_TIMEOUT).exec();
  const domain = normalizeAssessmentDomain(getDomain(student));
  if (!attempt || !hasOfficialAssessmentEvidence(attempt, now) || attempt.status !== "passed" || attempt.passed !== true || attempt.totalScore !== student.assessmentScore || attempt.passingMarks !== student.assessmentPassingScore || normalizeAssessmentDomain(attempt.domain) !== domain || toDate(student.resultDeclaredAt)?.getTime() !== attempt.resultDeclaredAt?.getTime()) throw new ApiError(409, "ASSESSMENT_EVIDENCE_INVALID", "Official assessment evidence requires reconciliation.");
  if (student.flowVersion === 2 && (attempt.flowVersion !== 2 || attempt.assessmentKind !== "selection" || attempt.applicationId !== student.applicationId || attempt.applicantId !== student.applicantId || String(attempt.assessmentRef) !== String(student.selectionAssessmentId) || attempt.domainKey !== domain)) throw new ApiError(409, "ASSESSMENT_IDENTITY_MISMATCH", "The selection assessment does not belong to this applicant and domain.");
}

async function validateApplication(student: JsonObject): Promise<void> {
  const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain) || cleanString(student.selectionAssessmentDomain));
  const rows = await Application.find({ applicationId: cleanString(student.applicationId) }).limit(2).maxTimeMS(8000).lean().exec();
  const application = rows[0];
  if (rows.length !== 1 || !application || application.flowVersion !== 2 || application.status !== "approved" || application.emailVerified !== true || application.applicantId !== student.applicantId || application.studentId !== student.studentId || !String(application.approvedBy ?? "").trim() || String(application.approvedBy ?? "") !== String(student.adminApprovedBy ?? "") || !toDate(application.approvedAt) || toDate(application.approvedAt)!.getTime() > Date.now() || toDate(application.approvedAt)?.getTime() !== toDate(student.adminApprovedAt)?.getTime() || !toDate(application.selectionCompletedAt) || toDate(application.selectionCompletedAt)?.getTime() !== toDate(student.resultDeclaredAt)?.getTime() || !toDate(application.paymentPaidAt) || toDate(application.paymentPaidAt)?.getTime() !== toDate(student.paymentCompletedAt)?.getTime() || cleanString(application.email).toLowerCase() !== cleanString(student.email).toLowerCase() || !domain || normalizeAssessmentDomain(application.internshipDomain || application.internshipTrack || "") !== domain || normalizeAssessmentDomain(application.selectionAssessmentDomain || "") !== domain || String(application.selectionAttemptId) !== String(student.selectionAttemptId) || String(application.selectionAssessmentId) !== String(student.selectionAssessmentId) || application.selectionAssessmentMarks !== student.assessmentScore || application.selectionPassingMarks !== student.assessmentPassingScore || application.assessmentStatus !== "passed" || application.paymentStatus !== "paid" || application.paymentId !== student.razorpayPaymentId || String(application.internshipId) !== String(student.internshipId) || application.planCode !== normalizePlanCode(student.internshipPlanCode || student.internshipPlan) || application.enrollmentReviewStatus !== student.studentOpsApprovalStatus) {
    throw new ApiError(409, "APPLICATION_ENROLLMENT_MISMATCH", "The approved application and enrollment require reconciliation.");
  }
}

async function assertAuthoritativePayment(
  student: JsonObject,
  now: Date,
): Promise<void> {
  await assertOfficialSelection(student, now);
  if (!hasPaymentVerificationEvidence(student, now)) {
    throw new ApiError(
      422,
      "PAYMENT_NOT_VERIFIED",
      "Valid student payment verification evidence is required.",
    );
  }

  const plan = getPlan(student);

  if (!plan) {
    throw new ApiError(
      422,
      "INVALID_INTERNSHIP_PLAN",
      "The selected internship plan is invalid.",
    );
  }

  const records = await Payment.find({
    $or: [
      { orderId: cleanString(student.razorpayOrderId) },
      { paymentId: cleanString(student.razorpayPaymentId) },
      { applicationId: cleanString(student.applicationId), status: "success" },
    ],
  }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  const payment = records[0];
  if (
    records.length !== 1 || !payment || !hasVerifiedPaymentEvidence(payment) ||
    String(payment.studentId) !== String(student.studentId) ||
    !cleanString(student.applicationId) || payment.applicationId !== student.applicationId ||
    !/^[a-f0-9]{24}$/.test(String(student.internshipId ?? "")) || String(payment.internshipId) !== String(student.internshipId) ||
    lowerString(payment.email) !== lowerString(student.email) ||
    normalizeAssessmentDomain(payment.internship) !== normalizeAssessmentDomain(getDomain(student)) ||
    !toDate(student.internshipSelectionDeadlineAt) ||
    toDate(payment.selectionWindowExpiresAt)?.getTime() !== toDate(student.internshipSelectionDeadlineAt)?.getTime() ||
    payment.orderId !== student.razorpayOrderId || payment.paymentId !== student.razorpayPaymentId ||
    payment.planCode !== plan.code || payment.planDurationDays !== plan.durationDays ||
    payment.amount !== plan.amount ||
    (payment as typeof payment & { amountInPaise?: number }).amountInPaise !== plan.amountInPaise ||
    payment.currency !== plan.currency ||
    normalizeStatus(payment.verificationSource) !== normalizeStatus(student.paymentVerificationSource)
  ) {
    throw new ApiError(409, "PAYMENT_LEDGER_VERIFICATION_FAILED", "The authoritative payment record requires reconciliation before this operation.");
  }
  if (student.flowVersion === 2) {
    await validateApplication(student);
    if (!toDate(payment.gatewayPaymentCapturedAt) || toDate(payment.gatewayPaymentCapturedAt)?.getTime() !== toDate(student.paymentCompletedAt)?.getTime()) {
      throw new ApiError(409, "PAYMENT_CAPTURE_TIMESTAMP_MISMATCH", "The captured payment timestamp requires reconciliation.");
    }
    const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain) || cleanString(student.selectionAssessmentDomain));
    if (!hasPaymentSelectionIdentity(payment) || payment.applicantId !== student.applicantId || String(payment.selectionAssessmentId) !== String(student.selectionAssessmentId) || String(payment.selectionAttemptId) !== String(student.selectionAttemptId) || normalizeAssessmentDomain(cleanString(payment.applicationDomain) || cleanString(payment.selectionAssessmentDomain)) !== domain || normalizeAssessmentDomain(cleanString(payment.selectionAssessmentDomain)) !== domain || payment.selectionScore !== student.assessmentScore || payment.selectionPassingMarks !== student.assessmentPassingScore || toDate(payment.selectionResultDeclaredAt)?.getTime() !== toDate(student.resultDeclaredAt)?.getTime()) {
      throw new ApiError(409, "PAYMENT_SELECTION_IDENTITY_MISMATCH", "Payment selection identity requires reconciliation.");
    }
    if (student.studentOpsApprovalStatus === "pending") {
      const Model = await getStudentOperationsModel();
      const mirrors = await Model.find({ mainStudentId: String(student._id) }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();
      const mirror = mirrors[0];
      if (mirrors.length !== 1 || !mirror || !canStudentOperationsApprove(mirror) || mirror.flowVersion !== 2 || mirror.applicantId !== student.applicantId || mirror.applicationId !== student.applicationId || mirror.studentId !== student.studentId || String(mirror.paymentRecordId) !== String(payment._id) || mirror.razorpayOrderId !== payment.orderId || mirror.razorpayPaymentId !== payment.paymentId || String(mirror.selectionAttemptId) !== String(student.selectionAttemptId) || String(mirror.selectionAssessmentId) !== String(student.selectionAssessmentId) || normalizeAssessmentDomain(cleanString(mirror.applicationDomain) || cleanString(mirror.selectionAssessmentDomain)) !== domain || String(mirror.internshipId) !== String(student.internshipId) || mirror.internshipPlanCode !== plan.code || mirror.assessmentScore !== student.assessmentScore || mirror.assessmentPassingScore !== student.assessmentPassingScore || lowerString(mirror.email) !== lowerString(student.email)) {
        throw new ApiError(409, "ENROLLMENT_SYNC_REQUIRED", "The verified enrollment has not synchronized to Student Operations.");
      }
    }
  } else if (payment.flowVersion === 2) {
    throw new ApiError(409, "PAYMENT_SELECTION_IDENTITY_MISMATCH", "Payment flow identity requires reconciliation.");
  }
}

function assertOperationsEligibility(
  student: JsonObject,
  now: Date,
): void {
  const eligibility = getEligibility(student, now);

  if (!eligibility.mainAdminApproved) {
    throw new ApiError(
      422,
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Main Admin approval is required.",
    );
  }

  if (!eligibility.assessmentPassed) {
    throw new ApiError(
      422,
      "ASSESSMENT_NOT_PASSED",
      "The student must pass the required assessment.",
    );
  }

  if (!eligibility.internshipApproved) {
    throw new ApiError(
      422,
      "INTERNSHIP_NOT_APPROVED",
      "Internship approval is required.",
    );
  }

  if (!eligibility.validPlan) {
    throw new ApiError(
      422,
      "INVALID_INTERNSHIP_PLAN",
      "The selected internship plan is invalid or incomplete.",
    );
  }

  if (!eligibility.paymentVerified) {
    throw new ApiError(
      422,
      "PAYMENT_NOT_VERIFIED",
      "A valid verified payment is required.",
    );
  }

  if (!eligibility.readyForOperations) {
    throw new ApiError(
      409,
      "INVALID_TRANSITION",
      "The student is not eligible for this operation.",
    );
  }
}

function assertCredentialsEligibility(
  student: JsonObject,
  now: Date,
  action: PostAction,
): void {
  assertOperationsEligibility(student, now);

  if (!hasOperationsApproval(student)) {
    throw new ApiError(
      422,
      "STUDENT_OPS_NOT_APPROVED",
      "Student Operations approval is required.",
    );
  }

  if (student.dashboardCredentialsGenerated === true && !hasIndependentInternIdentity(student)) {
    throw new ApiError(409, "INTERN_IDENTITY_MISMATCH", "Permanent internship identity requires reconciliation.");
  }

  if (isDashboardLocked(student, now)) {
    throw new ApiError(
      409,
      "DASHBOARD_ACCOUNT_LOCKED",
      "The student dashboard account is locked.",
    );
  }

  if (
    action === "generate-credentials" &&
    student.dashboardCredentialsGenerated === true
  ) {
    throw new ApiError(
      409,
      "CREDENTIALS_ALREADY_GENERATED",
      "Dashboard credentials already exist.",
    );
  }

  if (
    (action === "resend-credentials" || action === "regenerate-credentials") &&
    student.dashboardCredentialsGenerated !== true
  ) {
    throw new ApiError(
      409,
      "CREDENTIALS_NOT_GENERATED",
      "Dashboard credentials must be generated first.",
    );
  }

  if (
    isExpired(student.internshipEndsAt, now)
  ) {
    throw new ApiError(
      409,
      "INTERNSHIP_EXPIRED",
      "Credentials cannot be issued for an expired internship.",
    );
  }
}

async function parsePostBody(
  request: NextRequest,
): Promise<PostBody> {
  const raw = await readBoundedBody(request);

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError(
      400,
      "INVALID_JSON",
      "Request body must contain valid JSON.",
    );
  }

  if (!isObject(parsed)) {
    throw new ApiError(
      400,
      "INVALID_BODY",
      "Invalid request body.",
    );
  }

  const allowedKeys = new Set([
    "action",
    "studentId",
    "reason",
    "sendCredentials",
  ]);

  if (
    Object.keys(parsed).some(
      (key) => !allowedKeys.has(key),
    )
  ) {
    throw new ApiError(
      400,
      "UNKNOWN_FIELDS",
      "Request contains unsupported fields.",
    );
  }

  const action = lowerString(parsed.action);

  if (
    !SUPPORTED_ACTIONS.includes(
      action as PostAction,
    )
  ) {
    throw new ApiError(
      400,
      "INVALID_ACTION",
      "Invalid Student Operations action.",
    );
  }

  const studentId =
    typeof parsed.studentId === "string"
      ? parsed.studentId.trim()
      : "";

  if (
    !/^[A-Za-z0-9_-]{1,100}$/.test(studentId)
  ) {
    throw new ApiError(
      400,
      "INVALID_STUDENT_ID",
      "A valid student identifier is required.",
    );
  }

  if (
    parsed.reason !== undefined &&
    typeof parsed.reason !== "string"
  ) {
    throw new ApiError(
      400,
      "INVALID_REASON",
      "The reason must be a string.",
    );
  }

  const rawReason =
    typeof parsed.reason === "string"
      ? parsed.reason.trim()
      : "";

  if (rawReason.length > MAX_REASON_LENGTH) {
    throw new ApiError(
      400,
      "REASON_TOO_LONG",
      "The reason exceeds the allowed length.",
    );
  }

  const reason = cleanString(
    rawReason,
    MAX_REASON_LENGTH,
  );

  if ((action === "resend-credentials" || action === "regenerate-credentials") && (reason.length < 10 || rawReason.length > 500)) {
    throw new ApiError(400, "INVALID_REGENERATION_REASON", "Provide a regeneration reason of 10 to 500 characters.");
  }

  if (action === "sync-enrollment" && (reason.length < 10 || rawReason.length > 500)) throw new ApiError(400, "INVALID_SYNC_REASON", "Provide a synchronization reason of 10 to 500 characters.");

  if (action === "reject" && !reason) {
    throw new ApiError(
      400,
      "REASON_REQUIRED",
      "A rejection reason is required.",
    );
  }

  if (
    parsed.sendCredentials !== undefined &&
    typeof parsed.sendCredentials !== "boolean"
  ) {
    throw new ApiError(
      400,
      "INVALID_CREDENTIALS_OPTION",
      "sendCredentials must be a boolean.",
    );
  }

  return {
    action: action as PostAction,
    studentId,
    ...(reason ? { reason } : {}),
    ...(typeof parsed.sendCredentials === "boolean"
      ? {
          sendCredentials: parsed.sendCredentials,
        }
      : {}),
  };
}

function getActionPermissions(
  action: PostAction,
): readonly Permission[] {
  switch (action) {
    case "approve":
      return [
        "students",
        "applications",
        "reviewVerifiedPayments",
        "approveInternships",
        "generateDashboardCredentials",
        "activateStudentDashboard",
      ];

    case "reject":
      return [
        "students",
        "applications",
        "reviewVerifiedPayments",
        "rejectInternships",
      ];

    case "sync-enrollment":
      return ["students", "reviewVerifiedPayments", "approveInternships", "activateStudentDashboard"];
    case "generate-credentials":
    case "regenerate-credentials":
    case "resend-credentials":
      return [
        "students",
        "reviewVerifiedPayments",
        "generateDashboardCredentials",
        "activateStudentDashboard",
      ];
  }
}

function getServiceStatus(code: string): number {
  switch (normalizeStatus(code)) {
    case "unauthorized":
    case "invalid_session":
    case "authentication_required":
      return 401;

    case "forbidden":
    case "access_denied":
    case "permission_denied":
    case "main_admin_permission_required":
      return 403;

    case "student_not_found":
    case "not_found":
      return 404;

    case "already_exists":
    case "already_approved":
    case "duplicate":
    case "duplicate_record":
    case "invalid_transition":
    case "credentials_already_generated":
    case "dashboard_account_locked":
    case "operation_in_progress":
    case "payment_reconciliation_required":
    case "internship_expired":
    case "enrollment_sync_required":
    case "enrollment_sync_conflict":
    case "enrollment_review_required":
    case "credential_evidence_invalid":
    case "invalid_session_version":
      return 409;

    case "payment_not_verified":
    case "payment_amount_mismatch":
    case "payment_expired":
    case "internship_not_approved":
    case "student_ops_not_approved":
    case "main_admin_approval_required":
    case "assessment_not_passed":
    case "invalid_internship_plan":
    case "invalid_status":
      return 422;

    case "rate_limit_exceeded":
    case "too_many_requests":
      return 429;

    case "service_unavailable":
    case "email_service_unavailable":
      return 503;

    case "internal_server_error":
    case "database_error":
      return 500;

    default:
      return 400;
  }
}

function assertServiceSuccess(
  result: ServiceResult,
): void {
  if (result.success === true) {
    return;
  }

  const code =
    cleanString(result.code, 100) ||
    "STUDENT_OPERATION_FAILED";

  const status = getServiceStatus(code);

  throw new ApiError(
    status,
    code,
    status >= 500
      ? "Unable to complete the requested student operation."
      : cleanString(result.message, 300) ||
          "The student operation failed.",
  );
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      throw new ApiError(403, "CROSS_ORIGIN_FORBIDDEN", "Cross-origin requests are not permitted.");
    }

    const administrator = await authenticateAdmin(
      request,
    );

    await requirePermission(
      administrator,
      "students",
    );

    const page = positiveInteger(
      queryString(request, "page"),
      1,
      MAX_PAGE,
    );

    const limit = positiveInteger(
      queryString(request, "limit"),
      DEFAULT_PAGE_SIZE,
      MAX_PAGE_SIZE,
    );

    const view = lowerString(
      queryString(request, "view"),
    );

    if (
      view &&
      !["students", "internships"].includes(view)
    ) {
      throw new ApiError(
        400,
        "INVALID_DIRECTORY_VIEW",
        "Invalid student directory view.",
      );
    }

    if (view === "internships") {
      await requirePermission(
        administrator,
        "internships",
      );
    }

    let permissions = await loadPermissions(
      administrator,
    );

    if (!permissions.students) {
      throw new ApiError(
        403,
        "MAIN_ADMIN_PERMISSION_REQUIRED",
        "Student management permission is required.",
      );
    }

    const now = new Date();

    const filter = buildMongoStudentFilter(request, now);

    await connectDB();

    const includeDomains =
      permissions.internships === true;

    const [
      directory,
      statistics,
      domainStatistics,
    ] = await Promise.all([
      loadStudentPage(
        filter,
        page,
        limit,
        now,
      ),
      loadStatistics(now),
      includeDomains
        ? loadDomainStatistics(now)
        : Promise.resolve(null),
    ]);

    await requirePermission(
      administrator,
      "students",
    );

    if (view === "internships") {
      await requirePermission(
        administrator,
        "internships",
      );
    }

    permissions = await loadPermissions(administrator);

    if (!permissions.students || (view === "internships" && !permissions.internships)) {
      throw new ApiError(403, "MAIN_ADMIN_PERMISSION_REQUIRED", "Student directory permission is required.");
    }

    const students = directory.records.map((record) =>
      normalizeStudentRecord(record, now, permissions),
    );

    const pagination = {
      page: directory.page,
      limit: directory.limit,
      total: directory.total,
      totalPages: directory.totalPages,
      hasNextPage:
        directory.page < directory.totalPages,
      hasPreviousPage:
        directory.page > 1,
    };

    return successResponse(
      requestId,
      "Student records and internship statistics loaded successfully.",
      {
        students,
        total: directory.total,
        page: directory.page,
        limit: directory.limit,
        totalPages: directory.totalPages,
        pagination,
        statistics,
        domains:
          permissions.internships ? domainStatistics?.domains ?? [] : [],
        domainStatistics: permissions.internships ? domainStatistics : null,
        internshipStatistics: {
          scope: "approved_interns",
          active:
            statistics.activeInternships,
          upcoming:
            statistics.upcomingInternships,
          completed:
            statistics.completedInternships,
          expired:
            statistics.expiredInternships,
          suspended:
            statistics.suspendedInternships,
          pending:
            statistics.pendingInternships,
          rejected:
            statistics.rejectedInternships,
          activeDomains:
            statistics.activeDomains,
          expiringSoon:
            statistics.expiringSoon,
          reviewRequired:
            statistics.reviewRequired,
          plans:
            statistics.internshipPlans,
        },
        plans: PLAN_CODES.map(
          (code) => INTERNSHIP_PLANS[code],
        ),
        permissions,
        configuration: {
          currency: "INR",
          planSelectionWindowHours:
            PLAN_SELECTION_WINDOW_HOURS,
          checkoutWindowMinutes:
            CHECKOUT_WINDOW_MINUTES,
          assessmentCredentialValidityDays:
            ASSESSMENT_CREDENTIAL_VALIDITY_DAYS,
          dashboardCredentialValidity: "internship_end",
          maxPageSize: MAX_PAGE_SIZE,
          internshipPlanOwnership:
            "main_admin",
          timezone:
            "Asia/Kolkata",
        },
        capabilities: {
          serverPagination: true,
          serverSearch: true,
          serverDomainFiltering: true,
          serverPlanFiltering: true,
          serverLifecycleFiltering: true,
          serverPaymentFiltering: true,
          serverExpiringSoonFiltering: true,
          serverReviewFiltering: true,
          globalStatistics: true,
          globalDomainStatistics: includeDomains && permissions.internships,
          recordedCompletionHistory: true,
          automaticCompletion: false,
          automaticCertificateIssuance: false,
          authoritativePaymentCheckOnMutations: true,
          directoryScope: "approved_interns",
          directoryPaymentEvidenceScope: "student_record_evidence",
          missingProgressValue: null,
        },
        generatedAt: now.toISOString(),
        viewer: {
          id: administrator.id,
          adminId: administrator.adminId,
          role: administrator.role,
          sessionType:
            administrator.sessionType,
          permissions,
        },
      },
      "STUDENTS_LOADED",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "GET",
    );
  }
}

export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    validateOrigin(request);

    validateContentType(request);

    const administrator =
      await authenticateAdmin(request);

    await requirePermission(
      administrator,
      "students",
    );

    const body = await parsePostBody(
      request,
    );

    const requiredPermissions =
      getActionPermissions(body.action);

    await requirePermissions(
      administrator,
      requiredPermissions,
    );

    await connectDB();

    const student = await findStudent(
      body.studentId,
    );

    const canonicalStudentId =
      cleanString(student.studentId);

    if (!canonicalStudentId) {
      throw new ApiError(
        409,
        "INVALID_STUDENT_RECORD",
        "The student record has no valid student identifier.",
      );
    }

    const now = new Date();

    const lifecycle = getLifecycle(
      student,
      now,
    );

    const currentApproval = normalizeStatus(
      student.studentOpsApprovalStatus,
    );

    const actor = createActor(
      administrator,
    );

    if (body.action !== "approve" && body.action !== "reject" && currentApproval !== "approved") {
      throw new ApiError(409, "STUDENT_OPS_NOT_APPROVED", "Internship admission approval is required.");
    }
    await assertAuthoritativePayment(student, now);

    let result: ServiceResult;

    switch (body.action) {
      case "approve": {
        if (currentApproval === "approved") {
          const permissions =
            await loadPermissions(
              administrator,
            );

          return successResponse(
            requestId,
            "Student Operations approval already exists.",
            normalizeStudentRecord(
              student,
              now,
              permissions,
            ),
            "ALREADY_APPROVED",
          );
        }

        if (
          currentApproval !== "pending" ||
          student.dashboardLoginEnabled === true
        ) {
          throw new ApiError(
            409,
            "INVALID_TRANSITION",
            "Only eligible pending Student Operations approvals can be approved.",
          );
        }

        assertOperationsEligibility(
          student,
          now,
        );

        await assertAuthoritativePayment(
          student,
          now,
        );

        await requirePermissions(
          administrator,
          requiredPermissions,
        );

        result = await approveStudentOperations({
          studentId: canonicalStudentId,
          actor,
          approved: true,
        });

        break;
      }

      case "reject": {
        if (currentApproval === "rejected") {
          const permissions =
            await loadPermissions(
              administrator,
            );

          return successResponse(
            requestId,
            "Student Operations rejection already exists.",
            normalizeStudentRecord(
              student,
              now,
              permissions,
            ),
            "ALREADY_REJECTED",
          );
        }

        if (
          currentApproval !== "pending" ||
          student.dashboardLoginEnabled === true ||
          [
            "active",
            "completed",
            "expired",
            "suspended",
          ].includes(lifecycle)
        ) {
          throw new ApiError(
            409,
            "INVALID_TRANSITION",
            "Only pending students without active internship access can be rejected.",
          );
        }

        if (!body.reason) {
          throw new ApiError(
            400,
            "REASON_REQUIRED",
            "A rejection reason is required.",
          );
        }

        await requirePermissions(
          administrator,
          requiredPermissions,
        );

        result = await approveStudentOperations({
          studentId: canonicalStudentId,
          actor,
          approved: false,
          reason: body.reason,
        });

        break;
      }

      case "generate-credentials": {
        assertCredentialsEligibility(
          student,
          now,
          body.action,
        );

        await assertAuthoritativePayment(
          student,
          now,
        );

        await requirePermissions(
          administrator,
          requiredPermissions,
        );

        result = await generateDashboardCredentials({
          studentId: canonicalStudentId,
          actor,
          sendCredentials:
            body.sendCredentials !== false,
        });

        break;
      }

      case "sync-enrollment": {
        assertCredentialsEligibility(student, now, body.action);
        await assertAuthoritativePayment(student, now);
        await requirePermissions(administrator, requiredPermissions);
        result = await reconcileStudentEnrollment({ studentId: canonicalStudentId, actor });
        assertServiceSuccess(result);
        const after = await findStudent(canonicalStudentId);
        const confirmed = after.operationsSyncStatus === "synced" && after.dashboardStudentId === student.dashboardStudentId && after.dashboardSessionVersion === student.dashboardSessionVersion && toDate(after.internshipStartedAt)?.getTime() === toDate(student.internshipStartedAt)?.getTime() && toDate(after.internshipEndsAt)?.getTime() === toDate(student.internshipEndsAt)?.getTime() && toDate(after.dashboardCredentialsExpiresAt)?.getTime() === toDate(after.internshipEndsAt)?.getTime();
        return successResponse(requestId, confirmed ? "Enrollment synchronized." : "Enrollment synchronization requires verification.", { student: normalizeStudentRecord(after, new Date(), await loadPermissions(administrator)), synchronized: confirmed }, confirmed ? "ENROLLMENT_SYNCED" : "ENROLLMENT_SYNC_PENDING", confirmed ? 200 : 202);
      }
      case "regenerate-credentials":
      case "resend-credentials": {
        assertCredentialsEligibility(
          student,
          now,
          body.action,
        );

        await assertAuthoritativePayment(
          student,
          now,
        );

        await requirePermissions(
          administrator,
          requiredPermissions,
        );

        if (student.operationsSyncStatus !== "synced" || toDate(student.dashboardCredentialsExpiresAt)?.getTime() !== toDate(student.internshipEndsAt)?.getTime()) throw new ApiError(409, "ENROLLMENT_SYNC_REQUIRED", "Synchronize the enrollment before regenerating credentials.");
        result = await generateStudentDashboardCredentials({ authenticatedAdminId: administrator.adminId, session: administrator.session }, String(student._id), body.reason);
        assertServiceSuccess(result);
        const after = await findStudent(canonicalStudentId);
        const confirmed = after.dashboardStudentId === student.dashboardStudentId && after.dashboardCredentialsEmailSent === true && after.dashboardLoginEnabled === true && after.operationsSyncStatus === "synced" && typeof student.dashboardSessionVersion === "number" && after.dashboardSessionVersion === student.dashboardSessionVersion + 1 && after.dashboardCredentialsRegenerationCount === (Number(student.dashboardCredentialsRegenerationCount ?? 0) + 1) && toDate(after.internshipStartedAt)?.getTime() === toDate(student.internshipStartedAt)?.getTime() && toDate(after.internshipEndsAt)?.getTime() === toDate(student.internshipEndsAt)?.getTime() && toDate(after.dashboardCredentialsExpiresAt)?.getTime() === toDate(after.internshipEndsAt)?.getTime() && after.dashboardMustChangePassword === true;
        return successResponse(requestId, confirmed ? "Dashboard credentials regenerated and sent." : "Credential recovery requires verification. Refresh before retrying.", { student: normalizeStudentRecord(after, new Date(), await loadPermissions(administrator)), credentialsSent: confirmed }, confirmed ? "CREDENTIALS_REGENERATED" : "CREDENTIAL_RECOVERY_PENDING", confirmed ? 200 : 202);
      }

      default: {
        throw new ApiError(
          400,
          "INVALID_ACTION",
          "Unsupported Student Operations action.",
        );
      }
    }

    assertServiceSuccess(result);

    let updatedStudent: JsonObject | null = null;

    try {
      await requirePermission(
        administrator,
        "students",
      );

      const permissions =
        await loadPermissions(
          administrator,
        );

      const updated = await findStudent(
        canonicalStudentId,
      );

      updatedStudent = normalizeStudentRecord(
        updated,
        new Date(),
        permissions,
      );
    } catch (error) {
      console.error(
        "[StudentAdminStudents] Post-operation refresh unavailable",
        {
          requestId,
          action: body.action,
          errorName:
            error instanceof Error
              ? error.name
              : "UnknownError",
        },
      );
    }

    return successResponse(
      requestId,
      "Student operation completed successfully.",
      updatedStudent ?? {
        studentId: canonicalStudentId,
        refreshRequired: true,
      },
      cleanString(result.code, 100) ||
        "STUDENT_OPERATION_COMPLETED",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "POST",
    );
  }
}

export async function OPTIONS(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    validateOrigin(request);

    return secureResponse(
      new NextResponse(null, {
        status: 204,
        headers: {
          Allow: "GET, POST, OPTIONS",
        },
      }),
      requestId,
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "OPTIONS",
    );
  }
}