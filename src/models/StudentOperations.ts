import "server-only";

import {
  Schema,
  type Connection,
  type Model,
  type InferSchemaType,
  type HydratedDocument,
} from "mongoose";

import { connectStudentDB } from "@/lib/student-db";
import { INTERNSHIP_PLAN_PRICES } from "./Application";
import { normalizeAssessmentDomain } from "./Assessment";
import { ASSESSMENT_CONSTANTS } from "./AssessmentAttempt";
import { getWeeklyAssessmentEnrollmentWindow } from "./WeeklyAssessment";

const COLLECTION_NAME = "student_operations";
const MODEL_NAME = "StudentOperations";
const DAY_MS = 86400000;
const MINUTE_MS = 60000;

export const STUDENT_OPERATIONS_FLOW_LIMITS = Object.freeze({
  PLAN_SELECTION_HOURS: ASSESSMENT_CONSTANTS.PLAN_SELECTION_WINDOW_HOURS,
  CHECKOUT_EXPIRY_MINUTES: 10,
  INITIAL_CREDENTIALS_EXPIRY_DAYS: 3,
  DASHBOARD_CREDENTIALS_FOLLOW_INTERNSHIP: true,
  MAX_LOGIN_ATTEMPTS: 5,
  ACCOUNT_LOCK_MINUTES: 30,
  MAX_AUDIT_ENTRIES: 200,
  WEEKLY_ASSESSMENT_QUESTION_COUNT: 30,
  WEEKLY_ASSESSMENT_DURATION_MINUTES: 15,
  WEEKLY_ASSESSMENT_ATTEMPT_LIMIT: 1,
  WEEKLY_ASSESSMENT_TIMEZONE: "Asia/Kolkata",
  WEEKLY_ASSESSMENT_DAY: "enrollment-relative",
  WEEKLY_ASSESSMENT_PASSING_REQUIRED: false,
});

export const STUDENT_OPERATIONS_INTERNSHIP_PLANS = {
  ONE_MONTH: {
    durationMonths: 1,
    durationDays: 30,
    maximumWeekNumber: 4,
    amount: INTERNSHIP_PLAN_PRICES.ONE_MONTH,
    currency: "INR",
    legacyLabel: "1 month",
  },
  THREE_MONTHS: {
    durationMonths: 3,
    durationDays: 90,
    maximumWeekNumber: 12,
    amount: INTERNSHIP_PLAN_PRICES.THREE_MONTHS,
    currency: "INR",
    legacyLabel: "3 months",
  },
  SIX_MONTHS: {
    durationMonths: 6,
    durationDays: 180,
    maximumWeekNumber: 25,
    amount: INTERNSHIP_PLAN_PRICES.SIX_MONTHS,
    currency: "INR",
    legacyLabel: "6 months",
  },
} as const;

export type InternshipPlanCode =
  keyof typeof STUDENT_OPERATIONS_INTERNSHIP_PLANS;

export type StudentOperationsApprovalStatus =
  | "pending"
  | "approved"
  | "rejected";

export type StudentOperationsStatus =
  | "not-ready"
  | "payment-pending"
  | "pending-review"
  | "approved"
  | "active"
  | "suspended"
  | "completed"
  | "expired";

export type StudentOperationsDashboardStatus =
  | "locked"
  | "pending"
  | "active"
  | "suspended"
  | "completed";

const internshipPlanAliases: Readonly<
  Record<string, InternshipPlanCode>
> = Object.freeze({
  ONE_MONTH: "ONE_MONTH",
  "1_MONTH": "ONE_MONTH",
  "1_MONTHS": "ONE_MONTH",
  "1M": "ONE_MONTH",
  THREE_MONTHS: "THREE_MONTHS",
  "3_MONTH": "THREE_MONTHS",
  "3_MONTHS": "THREE_MONTHS",
  "3M": "THREE_MONTHS",
  SIX_MONTHS: "SIX_MONTHS",
  "6_MONTH": "SIX_MONTHS",
  "6_MONTHS": "SIX_MONTHS",
  "6M": "SIX_MONTHS",
});

export function normalizeStudentOperationsInternshipPlanCode(
  value: unknown,
): InternshipPlanCode | "" {
  if (typeof value !== "string") {
    return "";
  }

  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  return Object.prototype.hasOwnProperty.call(
    internshipPlanAliases,
    normalized,
  )
    ? internshipPlanAliases[normalized]
    : "";
}

export function getStudentOperationsInternshipPlan(
  value: unknown,
) {
  const code =
    normalizeStudentOperationsInternshipPlanCode(value);

  return code
    ? STUDENT_OPERATIONS_INTERNSHIP_PLANS[code]
    : null;
}

const approvalStatuses = [
  "pending",
  "approved",
  "rejected",
] as const;

const operationsStatuses = [
  "not-ready",
  "payment-pending",
  "pending-review",
  "approved",
  "active",
  "suspended",
  "completed",
  "expired",
] as const;

const dashboardStatuses = [
  "locked",
  "pending",
  "active",
  "suspended",
  "completed",
] as const;

const paymentStatuses = [
  "unpaid",
  "pending",
  "paid",
  "failed",
  "expired",
  "refunded",
] as const;

const paymentVerificationSources = [
  "",
  "razorpay_checkout",
  "razorpay_webhook",
  "admin_reconciliation",
  "legacy",
] as const;

const assessmentStatuses = [
  "locked",
  "available",
  "in-progress",
  "submitted",
  "completed",
  "missed",
  "passed",
  "failed",
] as const;

const closedCheckoutStatuses = new Set<string>(["cancelled", "expired", "failed", "superseded", "reconciliation-required"]);
const permanentInternIdPattern = /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/;

function hasIndependentInternIdentity(record: StudentOperationsAccessRecord): boolean {
  const id = record.dashboardStudentId;
  return hasText(id) && permanentInternIdPattern.test(id) &&
    (!hasText(record.applicantId) || id !== record.applicantId.trim().toUpperCase()) &&
    (record.flowVersion !== 2 || (hasText(record.applicantId) && (!hasText(record.studentId) || id !== record.studentId.trim().toUpperCase()))) &&
    (record.flowVersion !== 2 || record.dashboardStudentIdNormalized === id);
}

const verifiedPaymentSources = new Set<string>([
  "razorpay_checkout",
  "razorpay_webhook",
  "admin_reconciliation",
]);

function isValidDate(
  value: unknown,
): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

function hasText(
  value: unknown,
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0
  );
}

function isHistoricalDate(
  value: unknown,
  now: Date,
): value is Date {
  return (
    isValidDate(value) &&
    value.getTime() <= now.getTime()
  );
}

function isSupportedPasswordHash(
  value: unknown,
): boolean {
  if (typeof value !== "string") {
    return false;
  }

  if (
    value.length < 20 ||
    value.length > 255 ||
    /[\r\n\u0000]/.test(value)
  ) {
    return false;
  }

  return (
    value.startsWith("scrypt$") ||
    /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(value) ||
    value.startsWith("$argon2id$")
  );
}

function isStudentOperationsCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return isValidDate(date) && date.toISOString().slice(0, 10) === value;
}

const nullableDate = {
  type: Date,
  default: null,
} as const;

const boundedPercentage = {
  type: Number,
  min: [0, "Percentage cannot be less than zero."],
  max: [100, "Percentage cannot exceed 100."],
  default: 0,
  validate: {
    validator: Number.isFinite,
    message: "Percentage must be a finite number.",
  },
} as const;

const nonNegativeNumber = {
  type: Number,
  min: [0, "Value cannot be negative."],
  default: 0,
  validate: {
    validator: Number.isSafeInteger,
    message: "Value must be a valid whole number.",
  },
} as const;

function optionalText(maxlength = 100) {
  return {
    type: String,
    trim: true,
    maxlength,
    default: "",
  };
}

function normalizedId(maxlength = 100) {
  return {
    type: String,
    trim: true,
    uppercase: true,
    maxlength,
    default: "",
  };
}

function indexedStatus(
  defaultValue: string,
  maxlength = 50,
) {
  return {
    type: String,
    trim: true,
    maxlength,
    default: defaultValue,
    index: true,
  };
}

const StudentOperationsAuditSchema = new Schema(
  {
    action: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    performedBy: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },

    performedByRole: optionalText(100),

    reason: optionalText(1000),

    previousStatus: optionalText(100),

    newStatus: optionalText(100),

    referenceId: optionalText(150),

    createdAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    _id: false,
    strict: true,
  },
);

const StudentOperationsSchema = new Schema(
  {
    mainStudentId: {
      type: String,
      required: [
        true,
        "Main database student ID is required.",
      ],
      trim: true,
      minlength: 24,
      maxlength: 24,
      match: /^[a-f0-9]{24}$/i,
      immutable: true,
    },

    flowVersion: { type: Number, enum: [1, 2], default: undefined },
    applicantId: normalizedId(100),
    applicationDomain: optionalText(150),
    selectionAssessmentDomain: optionalText(150),
    selectionAssessmentId: { type: String, default: "", match: /^(?:[a-f0-9]{24})?$/i },
    selectionAttemptId: { type: String, default: "", match: /^(?:[a-f0-9]{24})?$/i },
    enrollmentId: optionalText(100),
    enrolledDomain: optionalText(150),
    applicationId: {
      ...normalizedId(50),
      index: true,
    },

    studentId: {
      ...normalizedId(50),
      index: true,
    },

    dashboardStudentId: normalizedId(60),

    fullName: {
      type: String,
      required: [
        true,
        "Student full name is required.",
      ],
      trim: true,
      minlength: 2,
      maxlength: 120,
      set: (value: string) =>
        typeof value === "string"
          ? value.trim().replace(/\s+/g, " ")
          : value,
    },

    phone: optionalText(30),

    email: {
      type: String,
      required: [
        true,
        "Student email is required.",
      ],
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },

    isEmailVerified: {
      type: Boolean,
      default: false,
    },

    emailVerifiedAt: nullableDate,

    applicationStatus: indexedStatus("pending", 40),

    adminApprovalStatus: indexedStatus("pending", 40),

    adminApprovedBy: optionalText(120),

    adminApprovedAt: nullableDate,

    adminReviewedAt: nullableDate,

    adminRejectionReason: optionalText(1000),

    assessmentStatus: indexedStatus(
      "not-started",
      40,
    ),

    assessmentScore: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
      validate: {
        validator: (value: number | null) =>
          value === null ||
          Number.isFinite(value),
        message: "Invalid assessment score.",
      },
    },

    assessmentPassingScore: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },

    assessmentCompletedAt: nullableDate,

    assessmentPassedAt: nullableDate,

    resultStatus: indexedStatus(
      "not-declared",
      40,
    ),

    resultDeclaredAt: nullableDate,

    internshipApplicationAllowed: {
      type: Boolean,
      default: false,
    },

    internshipStatus: indexedStatus(
      "not-started",
      50,
    ),

    internshipTrack: optionalText(150),

    internshipId: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
      match: /^(?:[a-f0-9]{24})?$/,
    },

    checkoutRevision: nonNegativeNumber,

    checkoutLifecycleStatus: {
      type: String,
      enum: ["none", "created", "pending", "cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"],
      default: "none",
    },

    checkoutClosedAt: nullableDate,
    checkoutCloseReason: optionalText(120),

    internshipPlan: {
      type: String,
      enum: [
        "",
        "1 month",
        "3 months",
        "6 months",
        "1 Month",
        "3 Months",
        "6 Months",
        "ONE_MONTH",
        "THREE_MONTHS",
        "SIX_MONTHS",
      ],
      default: "",
    },

    internshipPlanCode: {
      type: String,
      enum: [
        "",
        "ONE_MONTH",
        "THREE_MONTHS",
        "SIX_MONTHS",
      ],
      default: "",
      index: true,
    },

    internshipDurationMonths: {
      type: Number,
      min: 0,
      max: 36,
      default: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Invalid internship duration.",
      },
    },

    internshipDurationDays: {
      type: Number,
      min: 0,
      max: 3650,
      default: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Invalid internship duration.",
      },
    },

    internshipSelectionAt: nullableDate,

    internshipSelectionWindowStartedAt: nullableDate,

    internshipSelectionDeadlineAt: nullableDate,

    internshipSelectionExpiredAt: nullableDate,

    internshipSelectionWindowExpired: {
      type: Boolean,
      default: false,
      index: true,
    },

    internshipStartedAt: nullableDate,

    internshipEndsAt: nullableDate,

    internshipCompletedAt: nullableDate,

    internshipExpiredAt: nullableDate,

    paymentStatus: {
      type: String,
      enum: paymentStatuses,
      default: "unpaid",
      index: true,
    },

    paymentAmount: {
      type: Number,
      min: 0,
      default: 0,
      validate: {
        validator: Number.isFinite,
        message: "Invalid payment amount.",
      },
    },

    paymentCurrency: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 3,
      default: "INR",
    },

    paymentRecordId: optionalText(120),

    razorpayOrderId: {
      ...optionalText(100),
      index: true,
    },

    razorpayPaymentId: {
      ...optionalText(100),
      index: true,
    },

    paymentAttemptGroupId: {
      ...optionalText(100),
      index: true,
    },

    razorpayCheckoutCreatedAt: nullableDate,

    razorpayCheckoutExpiresAt: nullableDate,

    paymentCompletedAt: nullableDate,

    paymentVerifiedAt: nullableDate,

    paymentFailedAt: nullableDate,

    paymentExpiredAt: nullableDate,

    paymentRefundedAt: nullableDate,

    paymentVerificationSource: {
      type: String,
      enum: paymentVerificationSources,
      default: "",
    },

    paymentGatewayOrderStatus: optionalText(40),

    paymentGatewayPaymentStatus: optionalText(40),

    paymentReconciliationRequired: {
      type: Boolean,
      default: false,
      index: true,
    },

    paymentReconciliationReason: optionalText(1000),

    paymentReconciledAt: nullableDate,

    paymentReconciledBy: optionalText(120),

    paymentRefundAmount: {
      type: Number,
      min: 0,
      default: 0,
      validate: {
        validator: Number.isFinite,
        message: "Invalid refund amount.",
      },
    },

    paymentRefundId: optionalText(100),

    receiptEmailSent: {
      type: Boolean,
      default: false,
    },

    receiptEmailSentAt: nullableDate,

    studentOpsApprovalStatus: {
      type: String,
      enum: approvalStatuses,
      default: "pending",
      index: true,
    },

    studentOpsApprovedBy: optionalText(120),

    studentOpsApprovedAt: nullableDate,

    studentOpsReviewedAt: nullableDate,

    studentOpsRejectionReason: optionalText(1000),

    studentOpsStatus: {
      type: String,
      enum: operationsStatuses,
      default: "not-ready",
      index: true,
    },

    operationsApprovalStatus: {
      type: String,
      enum: approvalStatuses,
      default: "pending",
      index: true,
    },

    operationsApprovedBy: optionalText(100),

    operationsApprovedAt: nullableDate,

    operationsReviewedAt: nullableDate,

    operationsReviewedBy: optionalText(120),

    operationsRejectionReason: optionalText(1000),

    operationsRejectedAt: nullableDate,

    operationsRejectedBy: optionalText(120),

    operationsStatus: {
      type: String,
      enum: operationsStatuses,
      default: "not-ready",
      index: true,
    },

    operationsSuspendedAt: nullableDate,

    operationsSuspendedBy: optionalText(120),

    operationsSuspensionReason: optionalText(1000),

    dashboardStatus: {
      type: String,
      enum: dashboardStatuses,
      default: "locked",
      index: true,
    },

    dashboardLoginEnabled: {
      type: Boolean,
      default: false,
      index: true,
    },

    dashboardLoginEnabledAt: nullableDate,

    dashboardStudentIdNormalized: normalizedId(60),

    dashboardPasswordHash: {
      type: String,
      default: "",
      select: false,
      maxlength: 255,
      validate: {
        validator: (value: string) =>
          value === "" ||
          isSupportedPasswordHash(value),
        message:
          "Dashboard password must be stored as a supported password hash.",
      },
    },

    dashboardCredentialsGenerated: {
      type: Boolean,
      default: false,
    },

    dashboardCredentialsGeneratedAt: nullableDate,

    dashboardCredentialsGeneratedBy: optionalText(120),

    dashboardCredentialsExpiresAt: nullableDate,
    dashboardCredentialsRegeneratedAt: nullableDate,
    dashboardCredentialsRegeneratedBy: optionalText(120),
    dashboardCredentialsRegenerationReason: optionalText(500),
    dashboardCredentialsRegenerationCount: nonNegativeNumber,

    dashboardCredentialsEmailSent: {
      type: Boolean,
      default: false,
    },

    dashboardCredentialsEmailSentAt: nullableDate,

    dashboardPasswordChangedAt: nullableDate,

    dashboardMustChangePassword: {
      type: Boolean,
      default: true,
    },

    dashboardActivatedAt: nullableDate,

    dashboardActivatedBy: optionalText(120),

    dashboardLastLoginAt: nullableDate,

    dashboardLoginAttempts: {
      ...nonNegativeNumber,
      max: 100,
    },

    dashboardAccountLocked: {
      type: Boolean,
      default: false,
      index: true,
    },

    dashboardLockedUntil: nullableDate,

    dashboardDeactivatedAt: nullableDate,

    dashboardDeactivationReason: optionalText(1000),

    dashboardSessionVersion: nonNegativeNumber,

    dashboardSessionsRevokedAt: nullableDate,

    sourceVersion: {
      type: Number,
      min: 1,
      default: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "Invalid source version.",
      },
    },

    sourceUpdatedAt: nullableDate,

    lastSyncedAt: nullableDate,

    syncStatus: {
      type: String,
      enum: [
        "pending",
        "synced",
        "failed",
      ],
      default: "pending",
      index: true,
    },

    syncError: optionalText(500),

    syncAttempts: nonNegativeNumber,

    syncLastAttemptAt: nullableDate,

    codingProblemsAssigned: nonNegativeNumber,
    codingProblemsSolved: nonNegativeNumber,
    codingScorePercentage: boundedPercentage,
    trainingAssessmentsAssigned: nonNegativeNumber,
    trainingAssessmentsCompleted: nonNegativeNumber,
    trainingAssessmentsPassed: nonNegativeNumber,
    trainingAssessmentsMissed: nonNegativeNumber,
    placementStatus: {
      type: String,
      enum: ["not-eligible", "eligible", "in-progress", "placed", "closed"],
      default: "not-eligible",
      index: true,
    },
    placementReviewedAt: nullableDate,
    placementReviewedBy: optionalText(120),

    learningStatus: {
      type: String,
      enum: [
        "not-started",
        "active",
        "paused",
        "completed",
      ],
      default: "not-started",
    },

    currentLearningDay: nonNegativeNumber,

    completedLearningDays: nonNegativeNumber,

    taskCompletionPercentage: boundedPercentage,

    learningProgressPercentage: boundedPercentage,

    attendancePercentage: boundedPercentage,

    currentTaskId: optionalText(100),

    lastTaskAssignedAt: nullableDate,

    lastTaskSubmittedAt: nullableDate,

    totalTasksAssigned: nonNegativeNumber,

    totalTasksSubmitted: nonNegativeNumber,

    totalTasksApproved: nonNegativeNumber,

    weeklyAssessmentStatus: {
      type: String,
      enum: assessmentStatuses,
      default: "locked",
    },

    weeklyAssessmentScore: {
      type: Number,
      default: null,
      min: 0,
      max: 100,
    },

    weeklyAssessmentSubmittedAt: nullableDate,

    saturdayAssessmentStatus: {
      type: String,
      enum: assessmentStatuses,
      default: "locked",
    },

    saturdayAssessmentScore: {
      type: Number,
      default: null,
      min: 0,
      max: 100,
    },

    saturdayAssessmentSubmittedAt: nullableDate,

    attendanceDaysPresent: nonNegativeNumber,

    attendanceDaysAbsent: nonNegativeNumber,

    lastAttendanceAt: nullableDate,

    attendanceLoginDates: {
      type: [String],
      default: () => [],
      validate: {
        validator: (values: string[]) =>
          Array.isArray(values) &&
          values.length <= 181 &&
          new Set(values).size === values.length &&
          values.every(isStudentOperationsCalendarDate),
        message: "Invalid daily attendance records.",
      },
    },

    lastAttendanceDate: optionalText(10),


    projectStatus: {
      type: String,
      enum: [
        "not-started",
        "in-progress",
        "submitted",
        "under-review",
        "approved",
        "completed",
        "rework",
        "rejected",
      ],
      default: "not-started",
      index: true,
    },

    projectFolderReference: optionalText(500),

    projectSubmittedAt: nullableDate,

    projectReviewedAt: nullableDate,

    projectReviewedBy: optionalText(120),

    projectReviewNotes: optionalText(2000),

    projectCompletedAt: nullableDate,

    certificateStatus: {
      type: String,
      enum: [
        "not-eligible",
        "eligible",
        "generated",
        "verified",
        "revoked",
      ],
      default: "not-eligible",
      index: true,
    },

    certificateId: normalizedId(100),

    certificateGeneratedAt: nullableDate,

    certificateGeneratedBy: optionalText(120),

    certificateVerifiedAt: nullableDate,

    certificateVerifiedBy: optionalText(120),

    certificateRevokedAt: nullableDate,

    certificateRevokedBy: optionalText(120),

    certificateRevocationReason: optionalText(1000),

    progressVerifiedAt: nullableDate,
    progressEvidenceDigest: { type: String, default: "", match: /^(?:[a-f0-9]{64})?$/ },
    completionApprovalStatus: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    completionApprovedBy: { type: String, default: "", match: /^(?:[a-f0-9]{24})?$/i },
    completionApprovedAt: nullableDate,
    completionReviewReason: optionalText(1000),
    notes: optionalText(3000),

    auditHistory: {
      type: [StudentOperationsAuditSchema],
      default: () => [],
      select: false,
      validate: {
        validator: (value: unknown[]) =>
          Array.isArray(value) &&
          value.length <=
            STUDENT_OPERATIONS_FLOW_LIMITS.MAX_AUDIT_ENTRIES,
        message: "Operations audit history limit exceeded.",
      },
    },
  },
  {
    timestamps: true,
    collection: COLLECTION_NAME,
    strict: true,
    versionKey: false,
    minimize: true,
    autoIndex: process.env.NODE_ENV !== "production",

    toJSON: {
      virtuals: false,
      transform: (_document, result) => {
        const sanitized =
          result as Record<string, unknown>;

        delete sanitized.dashboardPasswordHash;
        delete sanitized.dashboardLoginAttempts;
        delete sanitized.dashboardSessionVersion;

        return result;
      },
    },

    toObject: {
      virtuals: false,
      transform: (_document, result) => {
        const sanitized =
          result as Record<string, unknown>;

        delete sanitized.dashboardPasswordHash;

        return result;
      },
    },
  },
);

export type StudentOperationsDocument =
  InferSchemaType<typeof StudentOperationsSchema>;

export type StudentOperationsHydratedDocument =
  HydratedDocument<StudentOperationsDocument>;

export type StudentOperationsAccessRecord =
  Partial<StudentOperationsDocument>;

export function hasStudentOperationsMainAdminApproval(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    record.adminApprovalStatus === "approved" &&
    hasText(record.adminApprovedBy) &&
    /^[a-f0-9]{24}$/i.test(record.adminApprovedBy) &&
    isHistoricalDate(record.adminApprovedAt, now) &&
    record.applicationStatus === "approved"
  );
}

export function hasStudentOperationsSelectionIdentity(record: StudentOperationsAccessRecord): boolean {
  if (record.flowVersion == null || record.flowVersion === 1) return true;
  if (record.flowVersion !== 2) return false;
  const domain = normalizeAssessmentDomain(
    typeof record.applicationDomain === "string" ? record.applicationDomain : "",
  );
  return Boolean(domain && hasText(record.applicantId) && hasText(record.applicationId) &&
    typeof record.selectionAssessmentId === "string" && /^[a-f0-9]{24}$/i.test(record.selectionAssessmentId) &&
    typeof record.selectionAttemptId === "string" && /^[a-f0-9]{24}$/i.test(record.selectionAttemptId) &&
    normalizeAssessmentDomain(
      typeof record.selectionAssessmentDomain === "string" ? record.selectionAssessmentDomain : "",
    ) === domain &&
    normalizeAssessmentDomain(
      typeof record.internshipTrack === "string" ? record.internshipTrack : "",
    ) === domain);
}

export function hasStudentOperationsPassedAssessment(record: StudentOperationsAccessRecord): boolean {
  const threshold = record.flowVersion === 2 ? record.assessmentPassingScore : ASSESSMENT_CONSTANTS.PASSING_MARKS;
  return hasStudentOperationsSelectionIdentity(record) &&
    typeof threshold === "number" && Number.isSafeInteger(threshold) && threshold === ASSESSMENT_CONSTANTS.PASSING_MARKS &&
    (record.flowVersion === 2 || record.assessmentPassingScore == null || record.assessmentPassingScore === threshold) &&
    record.resultStatus === "passed" && (record.assessmentStatus === "passed" || record.assessmentStatus === "evaluated") &&
    typeof record.assessmentScore === "number" && Number.isSafeInteger(record.assessmentScore) &&
    record.assessmentScore >= threshold && record.assessmentScore <= ASSESSMENT_CONSTANTS.TOTAL_MARKS;
}

export function hasStudentOperationsValidPlan(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  const code =
    normalizeStudentOperationsInternshipPlanCode(
      record.internshipPlanCode,
    );

  if (!code) {
    return false;
  }

  const plan =
    STUDENT_OPERATIONS_INTERNSHIP_PLANS[code];

  return (
    isValidDate(now) &&
    hasStudentOperationsSelectionIdentity(record) &&
    hasText(record.internshipTrack) &&
    typeof record.internshipId === "string" && /^[a-f0-9]{24}$/.test(record.internshipId) &&
    isHistoricalDate(record.resultDeclaredAt, now) &&
    normalizeStudentOperationsInternshipPlanCode(record.internshipPlan) === code &&
    isHistoricalDate(record.internshipSelectionAt, now) &&
    isHistoricalDate(record.internshipSelectionWindowStartedAt, now) &&
    isValidDate(record.internshipSelectionDeadlineAt) &&
    record.internshipSelectionWindowStartedAt.getTime() === record.resultDeclaredAt.getTime() &&
    record.internshipSelectionWindowStartedAt.getTime() <= record.internshipSelectionAt.getTime() &&
    record.internshipSelectionAt.getTime() < record.internshipSelectionDeadlineAt.getTime() &&
    record.internshipSelectionDeadlineAt.getTime() - record.internshipSelectionWindowStartedAt.getTime() <= STUDENT_OPERATIONS_FLOW_LIMITS.PLAN_SELECTION_HOURS * 60 * MINUTE_MS &&
    record.internshipDurationMonths ===
      plan.durationMonths &&
    record.internshipDurationDays ===
      plan.durationDays &&
    record.paymentCurrency === plan.currency
  );
}

export function hasStudentOperationsVerifiedPayment(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  const plan =
    getStudentOperationsInternshipPlan(
      record.internshipPlanCode,
    );

  if (
    !plan ||
    !hasStudentOperationsValidPlan(record, now) ||
    record.paymentStatus !== "paid" ||
    record.paymentAmount !== plan.amount ||
    record.paymentCurrency !== plan.currency ||
    !hasText(record.razorpayOrderId) ||
    !hasText(record.razorpayPaymentId) ||
    !/^order_[A-Za-z0-9]+$/.test(
      record.razorpayOrderId,
    ) ||
    !/^pay_[A-Za-z0-9]+$/.test(
      record.razorpayPaymentId,
    ) ||
    !isHistoricalDate(
      record.paymentVerifiedAt,
      now,
    ) ||
    !isHistoricalDate(
      record.paymentCompletedAt,
      now,
    ) ||
    !verifiedPaymentSources.has(
      typeof record.paymentVerificationSource === "string"
        ? record.paymentVerificationSource
        : "",
    ) ||
    record.paymentReconciliationRequired === true ||
    (record.checkoutLifecycleStatus != null &&
      (typeof record.checkoutLifecycleStatus !== "string" ||
        !["none", "created", "pending", "verified", "cancelled", "expired", "failed", "superseded", "reconciliation-required"].includes(record.checkoutLifecycleStatus))) ||
    closedCheckoutStatuses.has(
      typeof record.checkoutLifecycleStatus === "string"
        ? record.checkoutLifecycleStatus
        : "none",
    ) ||
    (record.paymentRefundAmount != null &&
      (typeof record.paymentRefundAmount !== "number" ||
        !Number.isFinite(record.paymentRefundAmount) ||
        record.paymentRefundAmount !== 0)) ||
    record.paymentRefundedAt != null ||
    hasText(record.paymentRefundId)
  ) {
    return false;
  }

  if (
    record.paymentVerifiedAt.getTime() <
    record.paymentCompletedAt.getTime() ||
    !isValidDate(record.internshipSelectionAt) ||
    record.paymentCompletedAt.getTime() < record.internshipSelectionAt.getTime()
  ) {
    return false;
  }

  if (record.flowVersion === 2) {
    if (record.isEmailVerified !== true || !isHistoricalDate(record.resultDeclaredAt, now) || !isHistoricalDate(record.adminApprovedAt, now) || record.adminApprovedAt.getTime() > record.resultDeclaredAt.getTime()) return false;
    if (!hasText(record.paymentRecordId) || !/^[a-f0-9]{24}$/i.test(record.paymentRecordId) || record.checkoutLifecycleStatus !== "verified" || !hasStudentOperationsMainAdminApproval(record, now) || !hasStudentOperationsPassedAssessment(record)) return false;
    if (record.paymentVerificationSource !== "admin_reconciliation") {
      const created = record.razorpayCheckoutCreatedAt;
      const expires = record.razorpayCheckoutExpiresAt;
      const deadline = record.internshipSelectionDeadlineAt;
      if (!isHistoricalDate(created, now) || !isValidDate(expires) || !isValidDate(deadline) ||
          created.getTime() < record.internshipSelectionAt.getTime() || expires.getTime() <= created.getTime() ||
          expires.getTime() - created.getTime() > STUDENT_OPERATIONS_FLOW_LIMITS.CHECKOUT_EXPIRY_MINUTES * MINUTE_MS ||
          expires.getTime() > deadline.getTime() || record.paymentCompletedAt.getTime() < created.getTime() ||
          record.paymentCompletedAt.getTime() >= expires.getTime() || record.paymentCompletedAt.getTime() >= deadline.getTime()) return false;
    }
  }

  if (record.paymentGatewayOrderStatus !== "paid" || record.paymentGatewayPaymentStatus !== "captured") return false;

  if (
    record.paymentVerificationSource ===
    "admin_reconciliation"
  ) {
    return (
      hasText(record.paymentReconciledBy) &&
      isHistoricalDate(
        record.paymentReconciledAt,
        now,
      )
    );
  }

  return true;
}

export function isStudentOperationsSelectionWindowExpired(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  if (
    !isValidDate(now) ||
    !isHistoricalDate(record.internshipSelectionWindowStartedAt, now) ||
    !isValidDate(record.internshipSelectionDeadlineAt) ||
    record.internshipSelectionDeadlineAt.getTime() <= record.internshipSelectionWindowStartedAt.getTime() ||
    record.internshipSelectionDeadlineAt.getTime() - record.internshipSelectionWindowStartedAt.getTime() > STUDENT_OPERATIONS_FLOW_LIMITS.PLAN_SELECTION_HOURS * 60 * MINUTE_MS ||
    record.internshipSelectionWindowExpired === true
  ) {
    return true;
  }

  if (
    !isValidDate(
      record.internshipSelectionDeadlineAt,
    )
  ) {
    return true;
  }

  return (
    now.getTime() >=
    record.internshipSelectionDeadlineAt.getTime()
  );
}

export function getStudentOperationsSelectionRemainingSeconds(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): number {
  if (
    isStudentOperationsSelectionWindowExpired(
      record,
      now,
    ) ||
    !isValidDate(
      record.internshipSelectionDeadlineAt,
    )
  ) {
    return 0;
  }

  return Math.max(
    0,
    Math.ceil(
      (
        record.internshipSelectionDeadlineAt.getTime() -
        now.getTime()
      ) / 1000,
    ),
  );
}

export function canStudentOperationsSelectPlan(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    hasStudentOperationsMainAdminApproval(
      record,
      now,
    ) &&
    hasStudentOperationsPassedAssessment(record) &&
    record.internshipApplicationAllowed === true &&
    !isStudentOperationsSelectionWindowExpired(
      record,
      now,
    ) &&
    record.paymentStatus !== "paid" &&
    record.paymentStatus !== "refunded" &&
    !hasText(record.paymentAttemptGroupId) &&
    !isValidDate(record.paymentCompletedAt) &&
    !isValidDate(record.paymentVerifiedAt) &&
    !["created", "pending", "verified", "reconciliation-required"].includes(
      typeof record.checkoutLifecycleStatus === "string"
        ? record.checkoutLifecycleStatus
        : "none",
    ) &&
    record.paymentReconciliationRequired !== true &&
    !hasText(record.razorpayPaymentId) &&
    !hasText(record.razorpayOrderId) &&
    (record.paymentRefundAmount ?? 0) === 0
  );
}

export function isStudentOperationsCheckoutExpired(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  if (
    !isValidDate(now) ||
    record.paymentStatus === "expired" ||
    !isHistoricalDate(record.razorpayCheckoutCreatedAt, now) ||
    !isValidDate(record.razorpayCheckoutExpiresAt) ||
    !isValidDate(record.internshipSelectionDeadlineAt) ||
    record.razorpayCheckoutExpiresAt.getTime() <= record.razorpayCheckoutCreatedAt.getTime() ||
    record.razorpayCheckoutExpiresAt.getTime() - record.razorpayCheckoutCreatedAt.getTime() > STUDENT_OPERATIONS_FLOW_LIMITS.CHECKOUT_EXPIRY_MINUTES * MINUTE_MS ||
    record.razorpayCheckoutExpiresAt.getTime() > record.internshipSelectionDeadlineAt.getTime()
  ) {
    return true;
  }

  return (
    now.getTime() >=
    record.razorpayCheckoutExpiresAt.getTime()
  );
}

export function getStudentOperationsCheckoutRemainingSeconds(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): number {
  if (
    record.paymentStatus !== "pending" ||
    isStudentOperationsCheckoutExpired(
      record,
      now,
    ) ||
    !isValidDate(
      record.razorpayCheckoutExpiresAt,
    )
  ) {
    return 0;
  }

  return Math.max(
    0,
    Math.ceil(
      (
        record.razorpayCheckoutExpiresAt.getTime() -
        now.getTime()
      ) / 1000,
    ),
  );
}

export function canStudentOperationsUseCheckout(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    hasStudentOperationsMainAdminApproval(
      record,
      now,
    ) &&
    hasStudentOperationsPassedAssessment(record) &&
    hasStudentOperationsValidPlan(record, now) &&
    record.paymentStatus === "pending" &&
    (typeof record.checkoutLifecycleStatus !== "string" || !["cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"].includes(record.checkoutLifecycleStatus)) &&
    !hasText(record.razorpayPaymentId) &&
    record.paymentReconciliationRequired !== true &&
    typeof record.razorpayOrderId === "string" &&
    /^order_[A-Za-z0-9]+$/.test(record.razorpayOrderId) &&
    record.paymentAmount === getStudentOperationsInternshipPlan(record.internshipPlanCode)?.amount &&
    !isStudentOperationsCheckoutExpired(
      record,
      now,
    ) &&
    !isStudentOperationsSelectionWindowExpired(
      record,
      now,
    )
  );
}

export function canStudentOperationsApprove(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    hasText(record.mainStudentId) &&
    /^[a-f0-9]{24}$/i.test(record.mainStudentId) &&
    record.isEmailVerified === true &&
    hasText(record.applicationId) &&
    hasText(record.studentId) &&
    hasStudentOperationsMainAdminApproval(
      record,
      now,
    ) &&
    hasStudentOperationsPassedAssessment(record) &&
    hasStudentOperationsValidPlan(record, now) &&
    hasStudentOperationsVerifiedPayment(
      record,
      now,
    ) &&
    record.studentOpsApprovalStatus === "pending" &&
    record.operationsApprovalStatus === "pending" &&
    record.operationsStatus === "pending-review" &&
    record.studentOpsStatus === "pending-review" &&
    (record.flowVersion !== 2 || (record.dashboardLoginEnabled !== true && record.dashboardCredentialsGenerated !== true && record.dashboardStatus === "locked" && !hasText(record.dashboardStudentId) && !hasText(record.dashboardStudentIdNormalized) && isHistoricalDate(record.sourceUpdatedAt, now) && isHistoricalDate(record.lastSyncedAt, now) && record.sourceUpdatedAt.getTime() <= record.lastSyncedAt.getTime())) &&
    record.syncStatus === "synced" &&
    isHistoricalDate(record.lastSyncedAt, now)
  );
}

export function hasStudentOperationsApproval(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    record.studentOpsApprovalStatus === "approved" &&
    record.operationsApprovalStatus === "approved" &&
    hasText(record.operationsApprovedBy) &&
    (!hasText(record.studentOpsApprovedBy) || record.studentOpsApprovedBy === record.operationsApprovedBy) &&
    isHistoricalDate(
      record.operationsApprovedAt,
      now,
    ) &&
    (record.flowVersion !== 2 || (isHistoricalDate(record.paymentVerifiedAt, now) &&
      record.operationsApprovedAt.getTime() >= record.paymentVerifiedAt.getTime() &&
      (!isValidDate(record.studentOpsApprovedAt) || record.studentOpsApprovedAt.getTime() === record.operationsApprovedAt.getTime())))
  );
}

export function canStudentOperationsGenerateCredentials(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    hasStudentOperationsMainAdminApproval(
      record,
      now,
    ) &&
    hasStudentOperationsPassedAssessment(record) &&
    hasStudentOperationsValidPlan(record, now) &&
    hasStudentOperationsVerifiedPayment(
      record,
      now,
    ) &&
    hasStudentOperationsApproval(record, now) &&
    record.operationsStatus === "approved" &&
    record.studentOpsStatus === "approved" &&
    record.dashboardCredentialsGenerated !== true &&
    (record.flowVersion !== 2 || (!hasText(record.dashboardStudentId) && !hasText(record.dashboardStudentIdNormalized) && record.dashboardLoginEnabled !== true)) &&
    !record.dashboardDeactivatedAt &&
    record.syncStatus === "synced" &&
    isHistoricalDate(record.lastSyncedAt, now)
  );
}

export function calculateStudentOperationsInternshipEnd(
  start: Date,
  planInput: unknown,
): Date {
  if (!isValidDate(start)) {
    throw new Error(
      "A valid internship start date is required.",
    );
  }

  const plan =
    getStudentOperationsInternshipPlan(planInput);

  if (!plan) {
    throw new Error(
      "A supported internship plan is required.",
    );
  }

  const end = new Date(
    start.getTime() +
      plan.durationDays * DAY_MS,
  );

  if (!isValidDate(end)) {
    throw new Error(
      "Unable to calculate internship end date.",
    );
  }

  return end;
}

export function isStudentOperationsInternshipExpired(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    !isValidDate(now) ||
    record.operationsStatus === "expired" ||
    record.studentOpsStatus === "expired" ||
    (
      isValidDate(record.internshipEndsAt) &&
      now.getTime() >=
        record.internshipEndsAt.getTime()
    )
  );
}

export function getStudentOperationsRemainingDays(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): number {
  if (
    !isValidDate(record.internshipEndsAt) ||
    record.operationsStatus === "completed"
  ) {
    return 0;
  }

  return Math.max(
    0,
    Math.ceil(
      (
        record.internshipEndsAt.getTime() -
        now.getTime()
      ) / DAY_MS,
    ),
  );
}

export function isStudentOperationsAccountLocked(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  if (!isValidDate(now)) return true;
  if (record.dashboardLockedUntil != null && !isValidDate(record.dashboardLockedUntil)) return true;
  if (isValidDate(record.dashboardLockedUntil) && record.dashboardLockedUntil.getTime() > now.getTime()) return true;
  if (record.dashboardAccountLocked !== true) {
    return false;
  }

  if (
    !isValidDate(record.dashboardLockedUntil)
  ) {
    return true;
  }

  return (
    record.dashboardLockedUntil.getTime() >
    now.getTime()
  );
}

export function isStudentOperationsInitialCredentialsExpired(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  if (!isValidDate(now) || record.dashboardCredentialsGenerated !== true ||
      !isHistoricalDate(record.dashboardCredentialsGeneratedAt, now) ||
      !isValidDate(record.internshipEndsAt) ||
      !isValidDate(record.dashboardCredentialsExpiresAt) ||
      record.dashboardCredentialsExpiresAt.getTime() !== record.internshipEndsAt.getTime() ||
      record.dashboardCredentialsGeneratedAt.getTime() >= record.internshipEndsAt.getTime() ||
      (record.flowVersion === 2 && (!isHistoricalDate(record.operationsApprovedAt, now) || record.dashboardCredentialsGeneratedAt.getTime() < record.operationsApprovedAt.getTime())) ||
      now.getTime() >= record.internshipEndsAt.getTime()) return true;
  if (record.dashboardMustChangePassword === true) return false;
  return record.dashboardMustChangePassword !== false ||
    !isHistoricalDate(record.dashboardPasswordChangedAt, now) ||
    record.dashboardPasswordChangedAt.getTime() < record.dashboardCredentialsGeneratedAt.getTime();
}

export function hasStudentOperationsCredentialDelivery(record: StudentOperationsAccessRecord, now = new Date()): boolean {
  return record.dashboardCredentialsEmailSent === true &&
    isHistoricalDate(record.dashboardCredentialsGeneratedAt, now) &&
    isHistoricalDate(record.dashboardCredentialsEmailSentAt, now) &&
    record.dashboardCredentialsEmailSentAt.getTime() >= record.dashboardCredentialsGeneratedAt.getTime();
}

export function canStudentOperationsRegenerateCredentials(record: StudentOperationsAccessRecord, now = new Date()): boolean {
  const plan = getStudentOperationsInternshipPlan(record.internshipPlanCode);
  return Boolean(plan && isValidDate(now) && record.isEmailVerified === true &&
    hasText(record.mainStudentId) && /^[a-f0-9]{24}$/i.test(record.mainStudentId) &&
    hasStudentOperationsMainAdminApproval(record, now) && hasStudentOperationsPassedAssessment(record) &&
    hasStudentOperationsVerifiedPayment(record, now) && hasStudentOperationsApproval(record, now) &&
    record.syncStatus === "synced" && isHistoricalDate(record.lastSyncedAt, now) &&
    record.dashboardCredentialsGenerated === true && hasIndependentInternIdentity(record) &&
    record.operationsStatus === "active" && record.studentOpsStatus === "active" &&
    record.dashboardDeactivatedAt == null && !isStudentOperationsAccountLocked(record, now) &&
    isHistoricalDate(record.internshipStartedAt, now) && isValidDate(record.internshipEndsAt) &&
    record.internshipEndsAt.getTime() > now.getTime() &&
    record.internshipEndsAt.getTime() - record.internshipStartedAt.getTime() === plan.durationDays * DAY_MS &&
    typeof record.dashboardSessionVersion === "number" && Number.isSafeInteger(record.dashboardSessionVersion) && record.dashboardSessionVersion >= 0);
}

export function isStudentOperationsDashboardEligible(
  record: StudentOperationsAccessRecord,
  now: Date = new Date(),
): boolean {
  if (!isValidDate(now) || record.isEmailVerified !== true || !hasText(record.mainStudentId) || !/^[a-f0-9]{24}$/i.test(record.mainStudentId) || !hasText(record.studentId) || !hasText(record.applicationId)) return false;

  const start = record.internshipStartedAt;
  const end = record.internshipEndsAt;

  const plan =
    getStudentOperationsInternshipPlan(
      record.internshipPlanCode,
    );

  if (
    !plan ||
    !hasStudentOperationsMainAdminApproval(
      record,
      now,
    ) ||
    !hasStudentOperationsPassedAssessment(record) ||
    !hasStudentOperationsValidPlan(record, now) ||
    !hasStudentOperationsVerifiedPayment(
      record,
      now,
    ) ||
    !hasStudentOperationsApproval(record, now) ||
    record.dashboardCredentialsGenerated !== true ||
    !hasStudentOperationsCredentialDelivery(record, now) ||
    !hasIndependentInternIdentity(record) ||
    (hasText(record.dashboardStudentIdNormalized) && record.dashboardStudentIdNormalized !== record.dashboardStudentId) ||
    !isHistoricalDate(
      record.dashboardCredentialsGeneratedAt,
      now,
    ) ||
    isStudentOperationsAccountLocked(
      record,
      now,
    ) ||
    record.dashboardDeactivatedAt ||
    record.operationsStatus === "suspended" ||
    record.operationsStatus === "completed" ||
    record.operationsStatus === "expired" ||
    record.studentOpsStatus === "suspended" ||
    record.studentOpsStatus === "completed" ||
    record.studentOpsStatus === "expired" ||
    record.dashboardStatus === "suspended" ||
    record.dashboardStatus === "completed" ||
    record.syncStatus !== "synced" ||
    !isHistoricalDate(record.lastSyncedAt, now) ||
    !isValidDate(start) ||
    !isValidDate(end)
  ) {
    return false;
  }

  if (
    end.getTime() - start.getTime() !==
    plan.durationDays * DAY_MS
  ) {
    return false;
  }

  return (
    start.getTime() <= now.getTime() &&
    now.getTime() < end.getTime() &&
    !isStudentOperationsInitialCredentialsExpired(
      record,
      now,
    )
  );
}

export function canStudentOperationsActivateDashboard(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    isStudentOperationsDashboardEligible(
      record,
      now,
    ) &&
    record.operationsStatus === "approved" &&
    record.studentOpsStatus === "approved" &&
    record.dashboardLoginEnabled !== true &&
    (
      record.dashboardStatus === "locked" ||
      record.dashboardStatus === "pending"
    )
  );
}

export function getStudentOperationsDashboardAccessBlockers(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): string[] {
  const blockers: string[] = [];
  const plan = getStudentOperationsInternshipPlan(record.internshipPlanCode);
  const start = record.internshipStartedAt;
  const end = record.internshipEndsAt;

  if (!isValidDate(now)) return ["INVALID_EVALUATION_DATE"];
  if (!hasText(record.mainStudentId) || !/^[a-f0-9]{24}$/i.test(record.mainStudentId) || !hasText(record.studentId) || !hasText(record.applicationId)) blockers.push("ENROLLMENT_IDENTITY_INVALID");
  if (record.isEmailVerified !== true) blockers.push("EMAIL_NOT_VERIFIED");
  if (!hasStudentOperationsMainAdminApproval(record, now)) blockers.push("MAIN_ADMIN_APPROVAL_REQUIRED");
  if (!hasStudentOperationsPassedAssessment(record)) blockers.push("ASSESSMENT_NOT_VERIFIED");
  if (!hasStudentOperationsValidPlan(record, now)) blockers.push("INVALID_INTERNSHIP_PLAN");
  if (!hasStudentOperationsVerifiedPayment(record, now)) blockers.push("PAYMENT_EVIDENCE_INVALID");
  if (!hasStudentOperationsApproval(record, now)) blockers.push("OPERATIONS_APPROVAL_REQUIRED");
  if (record.dashboardCredentialsGenerated !== true || !hasIndependentInternIdentity(record) ||
      (hasText(record.dashboardStudentIdNormalized) && record.dashboardStudentIdNormalized !== record.dashboardStudentId) ||
      !isHistoricalDate(record.dashboardCredentialsGeneratedAt, now)) blockers.push("CREDENTIALS_NOT_READY");
  if (!hasStudentOperationsCredentialDelivery(record, now)) blockers.push("CREDENTIAL_DELIVERY_REQUIRED");
  if (isStudentOperationsInitialCredentialsExpired(record, now)) blockers.push("INITIAL_CREDENTIALS_EXPIRED");
  if (isStudentOperationsAccountLocked(record, now)) blockers.push("ACCOUNT_LOCKED");
  if (record.dashboardDeactivatedAt) blockers.push("DASHBOARD_DEACTIVATED");
  if (record.syncStatus !== "synced" || !isHistoricalDate(record.lastSyncedAt, now)) blockers.push("OPERATIONS_NOT_SYNCED");
  if (!plan || !isValidDate(start) || !isValidDate(end) ||
      end.getTime() - start.getTime() !== plan.durationDays * DAY_MS ||
      start.getTime() > now.getTime() || end.getTime() <= now.getTime()) {
    blockers.push("INTERNSHIP_PERIOD_INVALID");
  }
  if (record.dashboardMustChangePassword !== true && record.dashboardMustChangePassword !== false) blockers.push("PASSWORD_STATE_INVALID");
  if (record.dashboardMustChangePassword === false && !isHistoricalDate(record.dashboardPasswordChangedAt, now)) blockers.push("PASSWORD_STATE_INVALID");
  if (record.dashboardLoginEnabled !== true) blockers.push("LOGIN_DISABLED");
  if (!isHistoricalDate(record.dashboardLoginEnabledAt, now)) blockers.push("DASHBOARD_ACTIVATION_TIMESTAMP_INVALID");
  if (typeof record.dashboardSessionVersion !== "number" || !Number.isSafeInteger(record.dashboardSessionVersion) || record.dashboardSessionVersion < 0) blockers.push("SESSION_VERSION_INVALID");
  if (record.dashboardStatus !== "active") blockers.push("DASHBOARD_NOT_ACTIVE");
  if (record.operationsStatus !== "active" || record.studentOpsStatus !== "active") {
    blockers.push("OPERATIONS_NOT_ACTIVE");
  }
  return blockers;
}

export function canStudentOperationsAccessDashboard(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    getStudentOperationsDashboardAccessBlockers(record, now).length === 0
  );
}

export function canStudentOperationsAccessLearning(
  record: StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return (
    canStudentOperationsAccessDashboard(
      record,
      now,
    ) &&
    record.dashboardMustChangePassword === false &&
    isHistoricalDate(
      record.dashboardPasswordChangedAt,
      now,
    ) &&
    record.learningStatus !== "paused" &&
    record.learningStatus !== "completed"
  );
}

export function getStudentOperationsWeeklyAssessmentSchedule(
  record: StudentOperationsAccessRecord,
  now = new Date(),
) {
  const plan = getStudentOperationsInternshipPlan(record.internshipPlanCode);
  const start = record.internshipStartedAt;
  const end = record.internshipEndsAt;
  if (!plan || !canStudentOperationsAccessLearning(record, now) ||
      !isValidDate(start) || !isValidDate(end) ||
      end.getTime() - start.getTime() !== plan.durationDays * DAY_MS) return [];
  return Array.from({ length: plan.maximumWeekNumber }, (_, index) => {
    const weekNumber = index + 1;
    const window = getWeeklyAssessmentEnrollmentWindow(start, end, weekNumber);
    return window ? { weekNumber, ...window } : null;
  }).filter((window): window is { weekNumber: number; startAt: Date; dueAt: Date } => window !== null);
}

export function isStudentOperationsSessionValid(
  record: StudentOperationsAccessRecord,
  sessionVersion: number,
  issuedAt: Date,
  now = new Date(),
): boolean {
  if (
    !canStudentOperationsAccessDashboard(
      record,
      now,
    ) ||
    !Number.isSafeInteger(sessionVersion) ||
    sessionVersion < 0 ||
    !Number.isSafeInteger(record.dashboardSessionVersion) ||
    !isHistoricalDate(issuedAt, now) ||
    sessionVersion !==
      (record.dashboardSessionVersion ?? 0)
  ) {
    return false;
  }

  if (record.dashboardSessionsRevokedAt != null && !isHistoricalDate(record.dashboardSessionsRevokedAt, now)) return false;

  if (
    isValidDate(
      record.dashboardSessionsRevokedAt,
    ) &&
    issuedAt.getTime() <=
      record.dashboardSessionsRevokedAt.getTime()
  ) {
    return false;
  }

  return true;
}

export interface StudentOperationsLiveProgressEvidence {
  studentId: string;
  internId: string;
  planCode: InternshipPlanCode;
  durationDays: number;
  overallProgressPercentage: number;
  progressVerified: boolean;
  completionEligible: boolean;
  certificateEligible: boolean;
  durationCompleted: boolean;
  blockers: readonly string[];
}

export function hasStudentOperationsCompletionApproval(record: StudentOperationsAccessRecord, now = new Date()): boolean {
  return record.completionApprovalStatus === "approved" &&
    typeof record.completionApprovedBy === "string" && /^[a-f0-9]{24}$/i.test(record.completionApprovedBy) &&
    typeof record.progressEvidenceDigest === "string" && /^[a-f0-9]{64}$/.test(record.progressEvidenceDigest) &&
    isHistoricalDate(record.progressVerifiedAt, now) && isHistoricalDate(record.completionApprovedAt, now) &&
    isHistoricalDate(record.internshipEndsAt, now) &&
    record.progressVerifiedAt.getTime() >= record.internshipEndsAt.getTime() &&
    record.completionApprovedAt.getTime() >= record.progressVerifiedAt.getTime();
}

export function hasStudentOperationsVerifiedCompletion(
  record: StudentOperationsAccessRecord,
  progress: StudentOperationsLiveProgressEvidence | null | undefined,
  now = new Date(),
): boolean {
  const plan = getStudentOperationsInternshipPlan(record.internshipPlanCode);
  const start = record.internshipStartedAt;
  const end = record.internshipEndsAt;
  const completed = record.internshipCompletedAt;
  return Boolean(
    plan && progress &&
    hasText(record.mainStudentId) && hasText(record.dashboardStudentId) &&
    progress.studentId === record.mainStudentId &&
    progress.internId === record.dashboardStudentId &&
    progress.planCode === record.internshipPlanCode &&
    progress.durationDays === plan.durationDays &&
    progress.overallProgressPercentage === 100 &&
    progress.progressVerified === true && progress.completionEligible === true &&
    progress.durationCompleted === true &&
    Array.isArray(progress.blockers) && progress.blockers.length === 0 &&
    hasStudentOperationsMainAdminApproval(record, now) &&
    hasStudentOperationsPassedAssessment(record) &&
    hasStudentOperationsVerifiedPayment(record, now) &&
    hasStudentOperationsApproval(record, now) &&
    record.syncStatus === "synced" &&
    isHistoricalDate(record.lastSyncedAt, now) &&
    isHistoricalDate(start, now) && isHistoricalDate(end, now) &&
    end.getTime() - start.getTime() === plan.durationDays * DAY_MS &&
    isHistoricalDate(completed, now) && completed.getTime() >= end.getTime() &&
    record.operationsStatus === "completed" && record.studentOpsStatus === "completed" &&
    record.learningStatus === "completed" &&
    (record.flowVersion !== 2 || hasStudentOperationsCompletionApproval(record, now))
  );
}

export function canStudentOperationsGenerateCertificate(
  record: StudentOperationsAccessRecord,
  now = new Date(),
  progress?: StudentOperationsLiveProgressEvidence | null,
): boolean {
  return (
    hasStudentOperationsVerifiedCompletion(record, progress, now) &&
    progress?.certificateEligible === true &&
    hasStudentOperationsMainAdminApproval(
      record,
      now,
    ) &&
    hasStudentOperationsPassedAssessment(record) &&
    hasStudentOperationsValidPlan(record, now) &&
    hasStudentOperationsVerifiedPayment(
      record,
      now,
    ) &&
    hasStudentOperationsApproval(record, now) &&
    record.operationsStatus === "completed" &&
    record.studentOpsStatus === "completed" &&
    record.learningStatus === "completed" &&
    isHistoricalDate(record.internshipEndsAt, now) &&
    record.certificateStatus === "eligible" &&
    (
      record.projectStatus === "approved" ||
      record.projectStatus === "completed"
    ) &&
    isHistoricalDate(
      record.internshipCompletedAt,
      now,
    ) &&
    !hasText(record.certificateId)
  );
}

StudentOperationsSchema.pre(
  "validate",
  function normalizeStudentOperations(
    this: StudentOperationsHydratedDocument,
  ) {
    const now = new Date();

    const suppliedPlanCode =
      normalizeStudentOperationsInternshipPlanCode(
        this.internshipPlanCode,
      );

    const legacyPlanCode =
      normalizeStudentOperationsInternshipPlanCode(
        this.internshipPlan,
      );

    if (
      this.internshipPlanCode &&
      !suppliedPlanCode
    ) {
      this.invalidate(
        "internshipPlanCode",
        "Unsupported internship plan code.",
      );
    }

    if (
      this.internshipPlan &&
      !legacyPlanCode
    ) {
      this.invalidate(
        "internshipPlan",
        "Unsupported internship plan.",
      );
    }

    if (
      suppliedPlanCode &&
      legacyPlanCode &&
      suppliedPlanCode !== legacyPlanCode
    ) {
      this.invalidate(
        "internshipPlanCode",
        "Internship plan code and label must match.",
      );
    }

    const normalizedPlanCode =
      suppliedPlanCode || legacyPlanCode;

    if (normalizedPlanCode) {
      const plan =
        STUDENT_OPERATIONS_INTERNSHIP_PLANS[
          normalizedPlanCode
        ];

      if (
        this.paymentCurrency !== plan.currency
      ) {
        this.invalidate(
          "paymentCurrency",
          "Selected internship plan requires INR.",
        );
      }

      if (
        typeof this.paymentAmount === "number" &&
        this.paymentAmount > 0 &&
        this.paymentAmount !== plan.amount
      ) {
        this.invalidate(
          "paymentAmount",
          "Payment amount does not match the selected plan.",
        );
      }

      if (
        (
          this.paymentStatus === "paid" ||
          this.paymentStatus === "pending" ||
          this.paymentStatus === "refunded"
        ) &&
        this.paymentAmount !== plan.amount
      ) {
        this.invalidate(
          "paymentAmount",
          "Payment amount must equal the selected plan price.",
        );
      }

      this.internshipPlanCode =
        normalizedPlanCode;

      this.internshipPlan =
        plan.legacyLabel;

      this.internshipDurationMonths =
        plan.durationMonths;

      this.internshipDurationDays =
        plan.durationDays;
    } else {
      if (
        this.paymentStatus === "paid" ||
        this.paymentStatus === "pending"
      ) {
        this.invalidate(
          "internshipPlanCode",
          "Payment requires a valid internship plan.",
        );
      }

      if (
        this.internshipDurationMonths !== 0 ||
        this.internshipDurationDays !== 0
      ) {
        this.invalidate(
          "internshipDurationDays",
          "Internship duration requires a selected plan.",
        );
      }
    }

    if (
      typeof this.dashboardStudentId === "string" &&
      this.dashboardStudentId.trim()
    ) {
      this.dashboardStudentIdNormalized =
        this.dashboardStudentId
          .trim()
          .toUpperCase();
    } else {
      this.dashboardStudentIdNormalized = "";
    }

    if (
      this.adminApprovalStatus === "approved" &&
      (
        this.isNew ||
        this.isModified("adminApprovalStatus") ||
        this.isModified("adminApprovedBy") ||
        this.isModified("adminApprovedAt")
      ) &&
      !hasStudentOperationsMainAdminApproval(
        this,
        now,
      )
    ) {
      this.invalidate(
        "adminApprovalStatus",
        "Main Admin approval requires verified approval details.",
      );
    }

    if (
      typeof this.assessmentScore === "number" &&
      typeof this.assessmentPassingScore === "number" &&
      this.resultStatus === "passed" &&
      this.assessmentScore <
        this.assessmentPassingScore
    ) {
      this.invalidate(
        "resultStatus",
        "Assessment score is below the passing score.",
      );
    }

    if (
      isValidDate(
        this.internshipSelectionWindowStartedAt,
      ) &&
      isValidDate(
        this.internshipSelectionDeadlineAt,
      )
    ) {
      const duration =
        this.internshipSelectionDeadlineAt.getTime() -
        this.internshipSelectionWindowStartedAt.getTime();

      const maximum =
        STUDENT_OPERATIONS_FLOW_LIMITS
          .PLAN_SELECTION_HOURS *
        60 *
        MINUTE_MS;

      if (
        duration <= 0 ||
        duration > maximum
      ) {
        this.invalidate(
          "internshipSelectionDeadlineAt",
          "Internship selection window cannot exceed 72 hours.",
        );
      }
    }

    if (
      isValidDate(this.internshipSelectionAt) &&
      isValidDate(
        this.internshipSelectionWindowStartedAt,
      ) &&
      this.internshipSelectionAt.getTime() <
        this.internshipSelectionWindowStartedAt.getTime()
    ) {
      this.invalidate(
        "internshipSelectionAt",
        "Internship selection cannot precede the selection window.",
      );
    }

    if (
      isValidDate(this.internshipSelectionAt) &&
      isValidDate(
        this.internshipSelectionDeadlineAt,
      ) &&
      this.internshipSelectionAt.getTime() >=
        this.internshipSelectionDeadlineAt.getTime()
    ) {
      this.invalidate(
        "internshipSelectionAt",
        "Internship plan was selected after the selection deadline.",
      );
    }

    if (
      this.paymentStatus === "pending" &&
      (hasText(this.razorpayOrderId) || hasText(this.paymentAttemptGroupId) || isValidDate(this.razorpayCheckoutCreatedAt) || isValidDate(this.razorpayCheckoutExpiresAt))
    ) {
      if (
        !hasText(this.razorpayOrderId) ||
        !/^order_[A-Za-z0-9]+$/.test(
          this.razorpayOrderId,
        )
      ) {
        this.invalidate(
          "razorpayOrderId",
          "Pending payments require a valid Razorpay order ID.",
        );
      }

      if (
        !isValidDate(
          this.razorpayCheckoutCreatedAt,
        ) ||
        !isValidDate(
          this.razorpayCheckoutExpiresAt,
        )
      ) {
        this.invalidate(
          "razorpayCheckoutExpiresAt",
          "Pending payments require checkout creation and expiry timestamps.",
        );
      }
    }

    if (
      isValidDate(
        this.razorpayCheckoutCreatedAt,
      ) &&
      isValidDate(
        this.razorpayCheckoutExpiresAt,
      )
    ) {
      const duration =
        this.razorpayCheckoutExpiresAt.getTime() -
        this.razorpayCheckoutCreatedAt.getTime();

      if (
        duration <= 0 ||
        duration >
          STUDENT_OPERATIONS_FLOW_LIMITS
            .CHECKOUT_EXPIRY_MINUTES *
            MINUTE_MS
      ) {
        this.invalidate(
          "razorpayCheckoutExpiresAt",
          "Razorpay checkout cannot exceed ten minutes.",
        );
      }
    }

    if (
      isValidDate(
        this.razorpayCheckoutExpiresAt,
      ) &&
      isValidDate(
        this.internshipSelectionDeadlineAt,
      ) &&
      this.razorpayCheckoutExpiresAt.getTime() >
        this.internshipSelectionDeadlineAt.getTime()
    ) {
      this.invalidate(
        "razorpayCheckoutExpiresAt",
        "Checkout cannot extend beyond the internship selection deadline.",
      );
    }

    if (
      this.paymentStatus === "paid" &&
      this.paymentReconciliationRequired !== true &&
      (this.paymentRefundAmount ?? 0) === 0 &&
      !hasStudentOperationsVerifiedPayment(
        this,
        now,
      )
    ) {
      this.invalidate(
        "paymentStatus",
        "Paid status requires valid payment verification evidence.",
      );
    }

    if (
      this.paymentStatus === "paid" &&
      isValidDate(this.paymentExpiredAt)
    ) {
      this.paymentExpiredAt = null;
    }

    if (
      this.paymentStatus === "expired" &&
      !isValidDate(this.paymentExpiredAt)
    ) {
      this.invalidate(
        "paymentExpiredAt",
        "Expired payments require an expiration timestamp.",
      );
    }

    if (
      typeof this.paymentRefundAmount === "number" &&
      typeof this.paymentAmount === "number" &&
      this.paymentRefundAmount >
      this.paymentAmount
    ) {
      this.invalidate(
        "paymentRefundAmount",
        "Refund amount cannot exceed the original payment amount.",
      );
    }

    if (
      this.paymentStatus === "refunded" &&
      (
        !isHistoricalDate(
          this.paymentRefundedAt,
          now,
        ) ||
        !hasText(this.paymentRefundId) ||
        this.paymentRefundAmount !==
          this.paymentAmount
      )
    ) {
      this.invalidate(
        "paymentStatus",
        "Refunded status requires full refund evidence.",
      );
    }

    if (
      this.paymentReconciliationRequired === true &&
      !hasText(this.paymentReconciliationReason)
    ) {
      this.invalidate(
        "paymentReconciliationReason",
        "Payment reconciliation requires a reason.",
      );
    }

    if (
      this.receiptEmailSent === true &&
      !isHistoricalDate(
        this.receiptEmailSentAt,
        now,
      )
    ) {
      this.invalidate(
        "receiptEmailSentAt",
        "Sent payment receipts require a delivery timestamp.",
      );
    }

    if (
      this.isModified(
        "studentOpsApprovalStatus",
      ) &&
      !this.isModified(
        "operationsApprovalStatus",
      )
    ) {
      this.operationsApprovalStatus =
        this.studentOpsApprovalStatus;
    }

    if (
      this.isModified(
        "operationsApprovalStatus",
      ) &&
      !this.isModified(
        "studentOpsApprovalStatus",
      )
    ) {
      this.studentOpsApprovalStatus =
        this.operationsApprovalStatus;
    }

    if (
      this.studentOpsApprovalStatus !==
      this.operationsApprovalStatus
    ) {
      this.invalidate(
        "operationsApprovalStatus",
        "Student Operations approval statuses must match.",
      );
    }

    if (
      this.isModified("studentOpsStatus") &&
      !this.isModified("operationsStatus")
    ) {
      this.operationsStatus =
        this.studentOpsStatus;
    }

    if (
      this.isModified("operationsStatus") &&
      !this.isModified("studentOpsStatus")
    ) {
      this.studentOpsStatus =
        this.operationsStatus;
    }

    if (
      this.studentOpsStatus !==
      this.operationsStatus
    ) {
      this.invalidate(
        "operationsStatus",
        "Student Operations lifecycle statuses must match.",
      );
    }

    if (
      !this.operationsApprovedBy &&
      this.studentOpsApprovedBy
    ) {
      this.operationsApprovedBy =
        this.studentOpsApprovedBy;
    }

    if (
      !this.studentOpsApprovedBy &&
      this.operationsApprovedBy
    ) {
      this.studentOpsApprovedBy =
        this.operationsApprovedBy;
    }

    if (
      !this.operationsApprovedAt &&
      this.studentOpsApprovedAt
    ) {
      this.operationsApprovedAt =
        this.studentOpsApprovedAt;
    }

    if (
      !this.studentOpsApprovedAt &&
      this.operationsApprovedAt
    ) {
      this.studentOpsApprovedAt =
        this.operationsApprovedAt;
    }

    if (
      !this.operationsReviewedAt &&
      this.studentOpsReviewedAt
    ) {
      this.operationsReviewedAt =
        this.studentOpsReviewedAt;
    }

    if (
      !this.studentOpsReviewedAt &&
      this.operationsReviewedAt
    ) {
      this.studentOpsReviewedAt =
        this.operationsReviewedAt;
    }

    if (
      !this.operationsRejectionReason &&
      this.studentOpsRejectionReason
    ) {
      this.operationsRejectionReason =
        this.studentOpsRejectionReason;
    }

    if (
      !this.studentOpsRejectionReason &&
      this.operationsRejectionReason
    ) {
      this.studentOpsRejectionReason =
        this.operationsRejectionReason;
    }

    if (
      this.operationsApprovalStatus === "approved" &&
      (
        this.isNew ||
        this.isModified(
          "operationsApprovalStatus",
        ) ||
        this.isModified(
          "studentOpsApprovalStatus",
        )
      )
    ) {
      if (
        !hasStudentOperationsMainAdminApproval(
          this,
          now,
        ) ||
        !hasStudentOperationsPassedAssessment(this) ||
        !hasStudentOperationsValidPlan(this) ||
        !hasStudentOperationsVerifiedPayment(
          this,
          now,
        ) ||
        !hasStudentOperationsApproval(
          this,
          now,
        )
      ) {
        this.invalidate(
          "operationsApprovalStatus",
          "Operations approval requires Main Admin approval, a passed assessment, a valid plan, verified payment and authorized reviewer details.",
        );
      }
    }

    if (
      this.operationsApprovalStatus === "rejected" &&
      (
        !hasText(
          this.operationsRejectionReason,
        ) ||
        !isHistoricalDate(
          this.operationsReviewedAt,
          now,
        ) ||
        !hasText(
          this.operationsReviewedBy ||
          this.operationsRejectedBy,
        )
      )
    ) {
      this.invalidate(
        "operationsRejectionReason",
        "Rejected applications require reviewer details and a reason.",
      );
    }

    if (
      isValidDate(this.internshipStartedAt) &&
      isValidDate(this.internshipEndsAt)
    ) {
      const duration =
        this.internshipEndsAt.getTime() -
        this.internshipStartedAt.getTime();

      if (
        duration <= 0
      ) {
        this.invalidate(
          "internshipEndsAt",
          "Internship end date must follow the start date.",
        );
      }

      if (
        normalizedPlanCode &&
        duration !==
          STUDENT_OPERATIONS_INTERNSHIP_PLANS[
            normalizedPlanCode
          ].durationDays * DAY_MS
      ) {
        this.invalidate(
          "internshipEndsAt",
          "Internship dates must match the selected plan duration.",
        );
      }
    }

    if (
      this.dashboardCredentialsGenerated === true &&
      (
        this.isNew ||
        this.isModified(
          "dashboardCredentialsGenerated",
        ) ||
        this.isModified(
          "dashboardPasswordHash",
        )
      )
    ) {
      if (
        !hasStudentOperationsMainAdminApproval(
          this,
          now,
        ) ||
        !hasStudentOperationsPassedAssessment(this) ||
        !hasStudentOperationsVerifiedPayment(
          this,
          now,
        ) ||
        !hasStudentOperationsApproval(
          this,
          now,
        ) ||
        !hasIndependentInternIdentity(this) ||
        !isHistoricalDate(
          this.dashboardCredentialsGeneratedAt,
          now,
        )
      ) {
        this.invalidate(
          "dashboardCredentialsGenerated",
          "Dashboard credentials require completed internship approval.",
        );
      }

      if (
        this.isModified("dashboardPasswordHash") &&
        !isSupportedPasswordHash(this.dashboardPasswordHash)
      ) {
        this.invalidate(
          "dashboardPasswordHash",
          "A supported dashboard password hash is required.",
        );
      }

      if (
        this.dashboardMustChangePassword === true &&
        !isValidDate(
          this.dashboardCredentialsExpiresAt,
        )
      ) {
        this.invalidate(
          "dashboardCredentialsExpiresAt",
          "Initial credentials require an expiration timestamp.",
        );
      }
    }

    if (this.dashboardCredentialsGenerated === true &&
        (this.isNew || this.isModified("dashboardCredentialsGeneratedAt") || this.isModified("dashboardCredentialsExpiresAt"))) {
      if (!isHistoricalDate(this.dashboardCredentialsGeneratedAt, now) ||
          !isValidDate(this.internshipEndsAt) || !isValidDate(this.dashboardCredentialsExpiresAt) ||
          this.dashboardCredentialsExpiresAt.getTime() !== this.internshipEndsAt.getTime() ||
          this.dashboardCredentialsGeneratedAt.getTime() >= this.internshipEndsAt.getTime() ||
          (this.flowVersion === 2 && (!isHistoricalDate(this.operationsApprovedAt, now) || this.dashboardCredentialsGeneratedAt.getTime() < this.operationsApprovedAt.getTime()))) {
        this.invalidate("dashboardCredentialsExpiresAt", "Dashboard credentials must expire at the internship end date.");
      }
    }
    const regenerationReason = this.dashboardCredentialsRegenerationReason;
    if (Number(this.dashboardCredentialsRegenerationCount) > 0 &&
        (!hasText(this.dashboardCredentialsRegeneratedBy) ||
         !isHistoricalDate(this.dashboardCredentialsRegeneratedAt, now) ||
       typeof regenerationReason !== "string" ||
       !hasText(regenerationReason) ||
       regenerationReason.trim().length < 10)) {
      this.invalidate("dashboardCredentialsRegenerationReason", "Credential regeneration requires administrator audit evidence.");
    }

    if (
      this.dashboardCredentialsEmailSent === true &&
      !hasStudentOperationsCredentialDelivery(this, now)
    ) {
      this.invalidate(
        "dashboardCredentialsEmailSentAt",
        "Credential delivery requires a delivery timestamp.",
      );
    }

    if (
      this.dashboardMustChangePassword === false &&
      this.dashboardCredentialsGenerated === true &&
      !isHistoricalDate(
        this.dashboardPasswordChangedAt,
        now,
      )
    ) {
      this.invalidate(
        "dashboardPasswordChangedAt",
        "Password change requires a valid timestamp.",
      );
    }

    if ((this.resultStatus === "passed" || this.assessmentStatus === "passed") && !hasStudentOperationsPassedAssessment(this)) {
      this.invalidate("assessmentScore", "A passed assessment requires matching selection identity and a valid score meeting the configured passing marks.");
    }

    if (this.flowVersion === 2 && (this.operationsStatus === "pending-review" || this.studentOpsStatus === "pending-review") &&
        (this.dashboardLoginEnabled || this.dashboardCredentialsGenerated || this.dashboardStatus !== "locked" || hasText(this.dashboardStudentId) || this.operationsApprovalStatus !== "pending" || this.studentOpsApprovalStatus !== "pending")) {
      this.invalidate("operationsStatus", "Pending enrollment review requires a locked dashboard and pending approval.");
    }

    if (this.flowVersion === 2 && (this.operationsStatus === "pending-review" || this.studentOpsStatus === "pending-review") && this.isEmailVerified !== true) {
      this.invalidate("isEmailVerified", "Enrollment review requires verified email.");
    }

    if ((this.operationsStatus === "pending-review" || this.studentOpsStatus === "pending-review") &&
        (!hasStudentOperationsMainAdminApproval(this, now) || !hasStudentOperationsPassedAssessment(this) || !hasStudentOperationsVerifiedPayment(this, now))) {
      this.invalidate("operationsStatus", "Operations review requires verified enrollment evidence.");
    }

    if (Number(this.attendanceDaysPresent ?? 0) + Number(this.attendanceDaysAbsent ?? 0) > Number(this.internshipDurationDays ?? 0)) {
      this.invalidate("attendanceDaysPresent", "Attendance cannot exceed the internship duration.");
    }

    const accessRevoked =
      this.paymentStatus === "refunded" ||
      (this.dashboardLoginEnabled === true && (!hasStudentOperationsMainAdminApproval(this, now) || !hasStudentOperationsPassedAssessment(this) || !hasStudentOperationsVerifiedPayment(this, now) || !hasStudentOperationsApproval(this, now))) ||
      (typeof this.paymentRefundAmount === "number" &&
        this.paymentRefundAmount > 0) ||
      this.paymentReconciliationRequired === true ||
      this.adminApprovalStatus === "rejected" ||
      this.operationsApprovalStatus === "rejected" ||
      this.studentOpsApprovalStatus === "rejected" ||
      this.operationsStatus === "suspended" ||
      this.studentOpsStatus === "suspended" ||
      Boolean(this.dashboardDeactivatedAt);

    if (accessRevoked) {
      const previouslyEnabled =
        this.dashboardLoginEnabled === true ||
        this.dashboardStatus === "active";

      this.dashboardLoginEnabled = false;

      if (
        this.operationsStatus !== "completed" &&
        this.operationsStatus !== "expired"
      ) {
        this.dashboardStatus = "suspended";

        if (
          this.operationsApprovalStatus === "approved"
        ) {
          this.operationsStatus = "suspended";
          this.studentOpsStatus = "suspended";
        }
      }

      if (previouslyEnabled) {
        this.dashboardSessionVersion =
          Number(this.dashboardSessionVersion ?? 0) + 1;
        this.dashboardSessionsRevokedAt = now;
      }

      if (this.learningStatus === "active") {
        this.learningStatus = "paused";
      }
    }

    if (this.operationsStatus === "active" && isValidDate(this.internshipEndsAt) && this.internshipEndsAt.getTime() <= now.getTime()) {
      this.operationsStatus = "expired";
      this.studentOpsStatus = "expired";
      this.internshipExpiredAt = now;
      if (this.learningStatus === "active") this.learningStatus = "paused";
    }

    if (
      this.operationsStatus === "completed" ||
      this.operationsStatus === "expired"
    ) {
      const previouslyEnabled =
        this.dashboardLoginEnabled === true;

      this.dashboardLoginEnabled = false;

      this.dashboardStatus =
        this.operationsStatus === "completed"
          ? "completed"
          : "locked";

      if (previouslyEnabled) {
        this.dashboardSessionVersion =
          Number(this.dashboardSessionVersion ?? 0) + 1;
        this.dashboardSessionsRevokedAt = now;
      }
    }

    if (
      this.dashboardLoginEnabled === true
    ) {
      if (
        !isStudentOperationsDashboardEligible(
          {
            ...this.toObject({ transform: false }),
            dashboardAccountLocked: false,
            dashboardLockedUntil: null,
          },
          now,
        ) ||
        this.dashboardStatus !== "active" ||
        this.operationsStatus !== "active" ||
        this.studentOpsStatus !== "active"
      ) {
        this.invalidate(
          "dashboardLoginEnabled",
          "Dashboard login requires verified payment, approved internship, valid credentials and an active internship.",
        );
      }

      if (
        !isHistoricalDate(
          this.dashboardLoginEnabledAt,
          now,
        )
      ) {
        this.invalidate(
          "dashboardLoginEnabledAt",
          "Dashboard activation requires a valid activation timestamp.",
        );
      }
    }

    if (
      this.dashboardStatus === "active" &&
      this.dashboardLoginEnabled !== true
    ) {
      this.invalidate(
        "dashboardStatus",
        "Active dashboard status requires enabled login.",
      );
    }

    if (
      this.dashboardAccountLocked === true &&
      !isValidDate(
        this.dashboardLockedUntil,
      )
    ) {
      this.invalidate(
        "dashboardLockedUntil",
        "Locked dashboard accounts require a lock expiration timestamp.",
      );
    }

    if (
      this.syncStatus === "synced" &&
      !isHistoricalDate(
        this.lastSyncedAt,
        now,
      )
    ) {
      this.invalidate(
        "lastSyncedAt",
        "Successful synchronization requires a timestamp.",
      );
    }

    if (
      this.syncStatus === "failed" &&
      !hasText(this.syncError)
    ) {
      this.invalidate(
        "syncError",
        "Failed synchronization requires an error description.",
      );
    }

    if (
      typeof this.totalTasksSubmitted === "number" &&
      typeof this.totalTasksAssigned === "number" &&
      this.totalTasksSubmitted >
      this.totalTasksAssigned
    ) {
      this.invalidate(
        "totalTasksSubmitted",
        "Submitted tasks cannot exceed assigned tasks.",
      );
    }

    if (
      typeof this.totalTasksApproved === "number" &&
      typeof this.totalTasksSubmitted === "number" &&
      this.totalTasksApproved >
      this.totalTasksSubmitted
    ) {
      this.invalidate(
        "totalTasksApproved",
        "Approved tasks cannot exceed submitted tasks.",
      );
    }

    if (
      typeof this.internshipDurationDays === "number" &&
      this.internshipDurationDays > 0
    ) {
      if (
        typeof this.currentLearningDay === "number" &&
        this.currentLearningDay >
        this.internshipDurationDays
      ) {
        this.invalidate(
          "currentLearningDay",
          "Learning day cannot exceed the internship duration.",
        );
      }

      if (
        typeof this.completedLearningDays === "number" &&
        this.completedLearningDays >
        this.internshipDurationDays
      ) {
        this.invalidate(
          "completedLearningDays",
          "Completed learning days cannot exceed the internship duration.",
        );
      }
    }

    if (
      this.certificateStatus === "generated" ||
      this.certificateStatus === "verified" ||
      this.certificateStatus === "revoked"
    ) {
      if (
        !hasText(this.certificateId)
      ) {
        this.invalidate(
          "certificateId",
          "Certificate records require a certificate ID.",
        );
      }

      if (
        !isHistoricalDate(
          this.certificateGeneratedAt,
          now,
        )
      ) {
        this.invalidate(
          "certificateGeneratedAt",
          "Certificate records require a valid generation timestamp.",
        );
      }
    }

    if (
      this.certificateStatus === "not-eligible" ||
      this.certificateStatus === "eligible"
    ) {
      if (
        hasText(this.certificateId)
      ) {
        this.invalidate(
          "certificateId",
          "Certificate ID cannot be assigned before certificate generation.",
        );
      }
    }

    if (
      this.certificateStatus === "verified" &&
      (
        !isHistoricalDate(
          this.certificateVerifiedAt,
          now,
        ) ||
        !hasText(
          this.certificateVerifiedBy,
        )
      )
    ) {
      this.invalidate(
        "certificateVerifiedAt",
        "Certificate verification requires reviewer details.",
      );
    }

    if (
      this.certificateStatus === "revoked" &&
      (
        !isHistoricalDate(
          this.certificateRevokedAt,
          now,
        ) ||
        !hasText(this.certificateRevokedBy) ||
        !hasText(
          this.certificateRevocationReason,
        )
      )
    ) {
      this.invalidate(
        "certificateRevocationReason",
        "Certificate revocation requires administrator details and a reason.",
      );
    }

    if (
      typeof this.codingProblemsSolved === "number" &&
      typeof this.codingProblemsAssigned === "number" &&
      this.codingProblemsSolved > this.codingProblemsAssigned
    ) {
      this.invalidate("codingProblemsSolved", "Solved problems cannot exceed assigned problems.");
    }
    if (
      (typeof this.trainingAssessmentsCompleted === "number" &&
        typeof this.trainingAssessmentsAssigned === "number" &&
        this.trainingAssessmentsCompleted > this.trainingAssessmentsAssigned) ||
      (typeof this.trainingAssessmentsPassed === "number" &&
        typeof this.trainingAssessmentsCompleted === "number" &&
        this.trainingAssessmentsPassed > this.trainingAssessmentsCompleted)
    ) {
      this.invalidate("trainingAssessmentsCompleted", "Training assessment totals are inconsistent.");
    }
    if (this.isNew || this.isModified("trainingAssessmentsMissed") || this.isModified("trainingAssessmentsCompleted") || this.isModified("trainingAssessmentsAssigned")) {
      if (Number(this.trainingAssessmentsCompleted ?? 0) + Number(this.trainingAssessmentsMissed ?? 0) > Number(this.trainingAssessmentsAssigned ?? 0)) {
        this.invalidate("trainingAssessmentsMissed", "Completed and missed assessment totals cannot exceed assigned assessments.");
      }
    }
    if (this.placementStatus !== "not-eligible" && (!hasText(this.placementReviewedBy) || !isHistoricalDate(this.placementReviewedAt, now))) {
      this.invalidate("placementStatus", "Placement status requires reviewer evidence.");
    }

    if (this.flowVersion === 2 && (this.isNew || this.isModified("completionApprovalStatus") || this.isModified("operationsStatus") || this.isModified("studentOpsStatus") || this.isModified("certificateStatus"))) {
      const completed = this.operationsStatus === "completed" || this.studentOpsStatus === "completed";
      const certificateReady = typeof this.certificateStatus === "string" && ["eligible", "generated", "verified"].includes(this.certificateStatus);
      if ((completed || certificateReady || this.completionApprovalStatus === "approved") &&
          (!hasStudentOperationsCompletionApproval(this, now) || !hasStudentOperationsMainAdminApproval(this, now) || !hasStudentOperationsVerifiedPayment(this, now) || !hasStudentOperationsApproval(this, now))) {
        this.invalidate("completionApprovalStatus", "Completion requires verified progress and Main Admin approval evidence.");
      }
      if (certificateReady && (!completed || this.learningStatus !== "completed" || this.learningProgressPercentage !== 100)) {
        this.invalidate("certificateStatus", "Certificate eligibility requires completed internship and verified progress.");
      }
    }

    const historicalDates = [
      ["emailVerifiedAt", this.emailVerifiedAt],
      ["adminApprovedAt", this.adminApprovedAt],
      ["adminReviewedAt", this.adminReviewedAt],
      [
        "assessmentCompletedAt",
        this.assessmentCompletedAt,
      ],
      [
        "assessmentPassedAt",
        this.assessmentPassedAt,
      ],
      [
        "resultDeclaredAt",
        this.resultDeclaredAt,
      ],
      [
        "internshipSelectionAt",
        this.internshipSelectionAt,
      ],
      [
        "paymentCompletedAt",
        this.paymentCompletedAt,
      ],
      [
        "paymentVerifiedAt",
        this.paymentVerifiedAt,
      ],
      [
        "paymentRefundedAt",
        this.paymentRefundedAt,
      ],
      [
        "operationsApprovedAt",
        this.operationsApprovedAt,
      ],
      [
        "operationsReviewedAt",
        this.operationsReviewedAt,
      ],
      [
        "dashboardCredentialsGeneratedAt",
        this.dashboardCredentialsGeneratedAt,
      ],
      [
        "dashboardPasswordChangedAt",
        this.dashboardPasswordChangedAt,
      ],
      [
        "dashboardActivatedAt",
        this.dashboardActivatedAt,
      ],
      [
        "dashboardLastLoginAt",
        this.dashboardLastLoginAt,
      ],
      [
        "dashboardDeactivatedAt",
        this.dashboardDeactivatedAt,
      ],
      [
        "internshipCompletedAt",
        this.internshipCompletedAt,
      ],
      [
        "certificateGeneratedAt",
        this.certificateGeneratedAt,
      ],
      [
        "certificateVerifiedAt",
        this.certificateVerifiedAt,
      ],
      [
        "certificateRevokedAt",
        this.certificateRevokedAt,
      ],
    ] as const;

    for (const [field, value] of historicalDates) {
      if (
        isValidDate(value) &&
        value.getTime() > now.getTime()
      ) {
        this.invalidate(
          field,
          "Historical timestamps cannot be in the future.",
        );
      }
    }
  },
);

StudentOperationsSchema.pre(
  "updateOne",
  function () {
    if (Array.isArray(this.getUpdate())) throw new Error("Pipeline updates are not supported for Student Operations records.");
    const update = this.getUpdate();
    if (update && Object.prototype.hasOwnProperty.call(update, "$rename")) throw new Error("Field renaming is not supported for Student Operations records.");
    this.setOptions({
      runValidators: true,
    });
  },
);

StudentOperationsSchema.pre(
  "updateMany",
  function () {
    throw new Error("Bulk updates are not supported for Student Operations records.");
  },
);

StudentOperationsSchema.pre(
  "findOneAndUpdate",
  function () {
    if (Array.isArray(this.getUpdate())) throw new Error("Pipeline updates are not supported for Student Operations records.");
    const update = this.getUpdate();
    if (update && Object.prototype.hasOwnProperty.call(update, "$rename")) throw new Error("Field renaming is not supported for Student Operations records.");
    this.setOptions({
      runValidators: true,
    });
  },
);

StudentOperationsSchema.pre(
  "replaceOne",
  function () {
    throw new Error("Student Operations replacement writes are not supported.");
  },
);

StudentOperationsSchema.pre(
  "findOneAndReplace",
  function () {
    throw new Error("Student Operations replacement writes are not supported.");
  },
);

StudentOperationsSchema.index(
  {
    mainStudentId: 1,
  },
  {
    name: "uniq_student_operations_main_student",
    unique: true,
    partialFilterExpression: {
      mainStudentId: {
        $type: "string",
        $gt: "",
      },
    },
  },
);

StudentOperationsSchema.index(
  {
    dashboardStudentIdNormalized: 1,
  },
  {
    name: "uniq_student_operations_dashboard_normalized",
    unique: true,
    partialFilterExpression: {
      dashboardStudentIdNormalized: {
        $type: "string",
        $gt: "",
      },
    },
  },
);

StudentOperationsSchema.index(
  {
    operationsApprovalStatus: 1,
    createdAt: -1,
  },
  {
    name: "student_operations_approval_created",
  },
);

StudentOperationsSchema.index(
  {
    operationsStatus: 1,
    createdAt: -1,
  },
  {
    name: "student_operations_status_created",
  },
);

StudentOperationsSchema.index(
  {
    dashboardStatus: 1,
    dashboardLoginEnabled: 1,
  },
  {
    name: "student_operations_dashboard_access",
  },
);

StudentOperationsSchema.index(
  {
    syncStatus: 1,
    updatedAt: 1,
  },
  {
    name: "student_operations_sync_updated",
  },
);

StudentOperationsSchema.index(
  {
    internshipEndsAt: 1,
    operationsStatus: 1,
  },
  {
    name: "student_operations_internship_completion",
  },
);

StudentOperationsSchema.index(
  {
    certificateStatus: 1,
    updatedAt: -1,
  },
  {
    name: "student_operations_certificate_updated",
  },
);

StudentOperationsSchema.index(
  {
    email: 1,
    createdAt: -1,
  },
  {
    name: "student_operations_email_created",
  },
);

StudentOperationsSchema.index(
  {
    studentId: 1,
    createdAt: -1,
  },
  {
    name: "student_operations_student_id_created",
  },
);

StudentOperationsSchema.index(
  {
    dashboardStudentId: 1,
    createdAt: -1,
  },
  {
    name: "student_operations_dashboard_id_created",
  },
);

StudentOperationsSchema.index(
  {
    paymentStatus: 1,
    operationsApprovalStatus: 1,
    createdAt: -1,
  },
  {
    name: "student_operations_payment_approval_created",
  },
);

StudentOperationsSchema.index(
  {
    internshipPlanCode: 1,
    paymentStatus: 1,
    createdAt: -1,
  },
  {
    name: "student_operations_plan_payment_created",
  },
);

StudentOperationsSchema.index(
  {
    paymentAttemptGroupId: 1,
    updatedAt: -1,
  },
  {
    name: "student_operations_payment_attempt_updated",
  },
);

StudentOperationsSchema.index(
  {
    razorpayOrderId: 1,
    paymentStatus: 1,
  },
  {
    name: "student_operations_razorpay_order_status",
  },
);

StudentOperationsSchema.index(
  {
    razorpayPaymentId: 1,
    paymentStatus: 1,
  },
  {
    name: "student_operations_razorpay_payment_status",
  },
);

StudentOperationsSchema.index(
  {
    razorpayCheckoutExpiresAt: 1,
    paymentStatus: 1,
  },
  {
    name: "student_operations_checkout_expiry_status",
  },
);

StudentOperationsSchema.index(
  {
    projectStatus: 1,
    certificateStatus: 1,
    internshipEndsAt: 1,
  },
  {
    name: "student_operations_project_certificate_eligibility",
  },
);

StudentOperationsSchema.index(
  {
    adminApprovalStatus: 1,
    resultStatus: 1,
    paymentStatus: 1,
    operationsApprovalStatus: 1,
    createdAt: -1,
  },
  {
    name: "student_operations_verified_approval_queue",
  },
);

StudentOperationsSchema.index(
  {
    internshipSelectionDeadlineAt: 1,
    internshipSelectionWindowExpired: 1,
    paymentStatus: 1,
  },
  {
    name: "student_operations_selection_expiry",
  },
);

StudentOperationsSchema.index(
  {
    dashboardCredentialsExpiresAt: 1,
    dashboardMustChangePassword: 1,
    dashboardLoginEnabled: 1,
  },
  {
    name: "student_operations_credentials_expiry",
  },
);

StudentOperationsSchema.index(
  {
    paymentReconciliationRequired: 1,
    updatedAt: -1,
  },
  {
    name: "student_operations_reconciliation_queue",
  },
);

StudentOperationsSchema.index(
  {
    operationsApprovedBy: 1,
    operationsApprovedAt: -1,
  },
  {
    name: "student_operations_approved_by",
  },
);

StudentOperationsSchema.index(
  {
    dashboardAccountLocked: 1,
    dashboardLockedUntil: 1,
  },
  {
    name: "student_operations_dashboard_lock_expiry",
  },
);

StudentOperationsSchema.index(
  {
    certificateId: 1,
  },
  {
    name: "uniq_student_operations_certificate",
    unique: true,
    partialFilterExpression: {
      certificateId: {
        $type: "string",
        $gt: "",
      },
    },
  },
);

StudentOperationsSchema.index(
  { razorpayPaymentId: 1 },
  { name: "uniq_student_operations_payment_id", unique: true, partialFilterExpression: { razorpayPaymentId: { $type: "string", $gt: "" } } },
);

export class StudentOperationsModelError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
  ) {
    super(message);

    this.name =
      "StudentOperationsModelError";

    this.code = code;
    this.statusCode = statusCode;
  }
}

const modelRegistry = new WeakMap<
  Connection,
  Model<StudentOperationsDocument>
>();

export async function getStudentOperationsModel(): Promise<
  Model<StudentOperationsDocument>
> {
  const connection =
    await connectStudentDB();

  if (
    connection.readyState !== 1 ||
    !connection.db
  ) {
    throw new StudentOperationsModelError(
      "OPERATIONS_DATABASE_UNAVAILABLE",
      "Student Operations database connection is not ready.",
      503,
    );
  }

  const cached =
    modelRegistry.get(connection);

  if (cached) {
    return cached;
  }

  const existing =
    connection.models[MODEL_NAME] as
      | Model<StudentOperationsDocument>
      | undefined;

  if (existing) {
    modelRegistry.set(
      connection,
      existing,
    );

    return existing;
  }

  const model =
    connection.model<StudentOperationsDocument>(
      MODEL_NAME,
      StudentOperationsSchema,
      COLLECTION_NAME,
    );

  modelRegistry.set(
    connection,
    model,
  );

  return model;
}

export async function ensureStudentOperationsIndexes(): Promise<void> {
  const model =
    await getStudentOperationsModel();

  await model.createIndexes();
}

export const getStudentOperations =
  getStudentOperationsModel;

export {
  StudentOperationsSchema,
  StudentOperationsAuditSchema,
};


export function getStudentOperationsAttendanceDate(
  now = new Date(),
): string {
  if (!isValidDate(now) || !isValidDate(new Date(now.getTime() + 330 * MINUTE_MS))) {
    throw new StudentOperationsModelError(
      "INVALID_ATTENDANCE_DATE",
      "Invalid attendance date.",
    );
  }

  return new Date(now.getTime() + 330 * MINUTE_MS)
    .toISOString()
    .slice(0, 10);
}

export type StudentOperationsAttendanceResult = {
  date: string;
  status: "present";
  persisted: true;
  newlyRecorded: boolean;
  markedAt: Date;
};

export async function recordStudentOperationsLoginAttendance(
  mainStudentId: string,
  sessionVersion: number,
): Promise<StudentOperationsAttendanceResult> {
  if (
    !hasText(mainStudentId) ||
    !/^[a-f0-9]{24}$/i.test(mainStudentId) ||
    !Number.isSafeInteger(sessionVersion) ||
    sessionVersion < 0
  ) {
    throw new StudentOperationsModelError(
      "INVALID_ATTENDANCE_IDENTITY",
      "Invalid attendance identity.",
    );
  }

  const model = await getStudentOperationsModel();

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const records = await model.find({ mainStudentId }).limit(2).maxTimeMS(8000).lean().exec();
    const record = records.length === 1 ? records[0] : null;
    const now = new Date();

    if (
      !record ||
      !canStudentOperationsAccessDashboard(record, now) ||
      record.dashboardSessionVersion !== sessionVersion ||
      record.dashboardMustChangePassword !== false ||
      !isHistoricalDate(record.dashboardPasswordChangedAt, now)
    ) {
      throw new StudentOperationsModelError(
        "ATTENDANCE_ACCESS_DENIED",
        "Active authorized internship access is required.",
        403,
      );
    }

    const date = getStudentOperationsAttendanceDate(now);
    const dates = record.attendanceLoginDates ?? [];
    if (!Array.isArray(dates)) {
      throw new StudentOperationsModelError("ATTENDANCE_RECONCILIATION_REQUIRED", "Invalid attendance history.", 409);
    }
    const start = record.internshipStartedAt;
    const end = record.internshipEndsAt;
    if (!isValidDate(start) || !isValidDate(end) ||
        dates.length !== record.attendanceDaysPresent ||
        typeof record.internshipDurationDays !== "number" ||
        dates.length > record.internshipDurationDays ||
        (dates.length > 0 && (!isHistoricalDate(record.lastAttendanceAt, now) ||
          record.lastAttendanceAt.getTime() < start.getTime() ||
          record.lastAttendanceAt.getTime() >= end.getTime() ||
          record.lastAttendanceDate !== getStudentOperationsAttendanceDate(record.lastAttendanceAt) ||
          record.lastAttendanceDate !== [...dates].sort()[dates.length - 1])) ||
        new Set(dates).size !== dates.length ||
        dates.some((entry) => !isStudentOperationsCalendarDate(entry) ||
          entry < getStudentOperationsAttendanceDate(start) ||
          entry > getStudentOperationsAttendanceDate(new Date(end.getTime() - 1)) || entry > date)) {
      throw new StudentOperationsModelError("ATTENDANCE_RECONCILIATION_REQUIRED", "Attendance evidence requires reconciliation.", 409);
    }

    if (
      dates.includes(date) && record.lastAttendanceDate === date
    ) {
      if (!isHistoricalDate(record.lastAttendanceAt, now) ||
          getStudentOperationsAttendanceDate(record.lastAttendanceAt) !== date) {
        throw new StudentOperationsModelError(
          "ATTENDANCE_RECONCILIATION_REQUIRED",
          "Daily attendance requires reconciliation.",
          409,
        );
      }

      return {
        date,
        status: "present",
        persisted: true,
        newlyRecorded: false,
        markedAt: record.lastAttendanceAt,
      };
    }

    if (
      dates.includes(date) ||
      record.lastAttendanceDate === date ||
      (isValidDate(record.lastAttendanceAt) &&
        getStudentOperationsAttendanceDate(record.lastAttendanceAt) === date)
    ) {
      throw new StudentOperationsModelError(
        "ATTENDANCE_RECONCILIATION_REQUIRED",
        "Existing daily attendance requires reconciliation.",
        409,
      );
    }

    const present = record.attendanceDaysPresent ?? 0;
    const absent = record.attendanceDaysAbsent ?? 0;
    const duration = record.internshipDurationDays ?? 0;

    if (
      typeof present !== "number" ||
      typeof absent !== "number" ||
      typeof duration !== "number" ||
      !Number.isSafeInteger(present) ||
      !Number.isSafeInteger(absent) ||
      present < 0 ||
      absent < 0 ||
      present + absent >= duration ||
      dates.length >= duration
    ) {
      throw new StudentOperationsModelError(
        "ATTENDANCE_RECONCILIATION_REQUIRED",
        "Attendance totals require reconciliation.",
        409,
      );
    }

    const nextPresent = present + 1;
    const percentage = Math.round(
      (nextPresent / (nextPresent + absent)) * 10000,
    ) / 100;

    const result = await model.updateOne(
      {
        _id: record._id,
        updatedAt: record.updatedAt,
        attendanceDaysPresent: present,
        attendanceDaysAbsent: absent,
        internshipPlanCode: record.internshipPlanCode,
        internshipDurationDays: duration,
        isEmailVerified: true,
        dashboardSessionVersion: sessionVersion,
        dashboardLoginEnabled: true,
        dashboardStatus: "active",
        operationsStatus: "active",
        studentOpsStatus: "active",
        adminApprovalStatus: "approved",
        applicationStatus: "approved",
        assessmentStatus: { $in: ["passed", "evaluated"] },
        resultStatus: "passed",
        assessmentScore: record.assessmentScore,
        assessmentPassingScore: record.assessmentPassingScore ?? null,
        flowVersion: record.flowVersion ?? null,
        syncStatus: "synced",
        operationsApprovalStatus: "approved",
        studentOpsApprovalStatus: "approved",
        paymentStatus: "paid",
        paymentReconciliationRequired: { $ne: true },
        paymentRefundAmount: { $in: [0, null] },
        dashboardMustChangePassword: false,
        dashboardDeactivatedAt: null,
        $or: [{ dashboardAccountLocked: { $ne: true }, dashboardLockedUntil: null }, { dashboardLockedUntil: { $lte: now } }],
        paymentRefundedAt: null,
        paymentRefundId: { $in: ["", null] },
        internshipStartedAt: { $lte: now },
        internshipEndsAt: { $gt: now },
        attendanceLoginDates: { $ne: date },
        lastAttendanceDate: { $ne: date },
      },
      {
        $set: {
          attendanceDaysPresent: nextPresent,
          attendancePercentage: percentage,
          lastAttendanceAt: now,
          lastAttendanceDate: date,
        },
        $addToSet: { attendanceLoginDates: date },
      },
      { runValidators: true, maxTimeMS: 8000 },
    ).exec();

    if (result.modifiedCount === 1) {
      return {
        date,
        status: "present",
        persisted: true,
        newlyRecorded: true,
        markedAt: now,
      };
    }
  }

  throw new StudentOperationsModelError(
    "ATTENDANCE_CONCURRENT_UPDATE",
    "Attendance could not be recorded safely. Please retry.",
    409,
  );
}

export const STUDENT_OPERATIONS_TRAINING_MODULES = Object.freeze(["mentor", "assessments", "tasks", "coding", "projects", "placement", "certificates"] as const);
export type StudentOperationsTrainingModule = (typeof STUDENT_OPERATIONS_TRAINING_MODULES)[number];

export function canStudentOperationsAccessTrainingModule(
  record: StudentOperationsAccessRecord,
  module: StudentOperationsTrainingModule,
  now = new Date(),
): boolean {
  if (!STUDENT_OPERATIONS_TRAINING_MODULES.includes(module)) return false;
  if (module === "certificates") return canStudentOperationsAccessDashboard(record, now) && record.dashboardMustChangePassword === false && isHistoricalDate(record.dashboardPasswordChangedAt, now);
  if (!canStudentOperationsAccessLearning(record, now)) return false;
  return module !== "placement" || record.placementStatus === "eligible" || record.placementStatus === "in-progress" || record.placementStatus === "placed";
}

StudentOperationsSchema.index(
  { internshipId: 1, operationsStatus: 1, createdAt: -1 },
  { name: "student_operations_program_status" },
);

StudentOperationsSchema.index(
  { applicantId: 1 },
  { name: "uniq_operations_applicant", unique: true, partialFilterExpression: { applicantId: { $type: "string", $gt: "" } } },
);
StudentOperationsSchema.index(
  { selectionAttemptId: 1 },
  { name: "uniq_operations_selection_attempt", unique: true, partialFilterExpression: { selectionAttemptId: { $type: "string", $gt: "" } } },
);
StudentOperationsSchema.index(
  { applicationDomain: 1, operationsApprovalStatus: 1, createdAt: -1 },
  { name: "operations_domain_review" },
);

StudentOperationsSchema.index(
  { paymentRecordId: 1 },
  { name: "uniq_operations_payment_record", unique: true, partialFilterExpression: { flowVersion: 2, paymentRecordId: { $type: "string", $gt: "" } } },
);

StudentOperationsSchema.index(
  { flowVersion: 1, operationsStatus: 1, syncStatus: 1, applicationDomain: 1, createdAt: -1 },
  { name: "operations_enrollment_review_queue" },
);

StudentOperationsSchema.index(
  { completionApprovalStatus: 1, internshipEndsAt: 1, operationsStatus: 1 },
  { name: "operations_completion_approval_queue" },
);

export default getStudentOperationsModel;