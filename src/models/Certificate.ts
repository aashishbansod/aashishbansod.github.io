import "server-only";

import {
  Schema,
  type Connection,
  type InferSchemaType,
  type Model,
} from "mongoose";

import { connectStudentDB } from "@/lib/db";
import { getWeeklyAssessmentEnrollmentWindow } from "@/models/WeeklyAssessment";

export const CERTIFICATE_STATUSES = [
  "issued",
  "pending",
  "revoked",
  "expired",
] as const;

export const CERTIFICATE_WORKFLOW_STATUSES = [
  "eligibility-review",
  "eligibility-approved",
  "eligibility-rejected",
  "form-submitted",
  "form-under-review",
  "correction-required",
  "form-verified",
  "awaiting-pdf",
  "pdf-verified",
  "issued",
  "revoked",
  "expired",
] as const;

export const CERTIFICATE_APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
] as const;

export const CERTIFICATE_FORM_STATUSES = [
  "locked",
  "available",
  "submitted",
  "under-review",
  "correction-required",
  "verified",
] as const;

export const CERTIFICATE_PDF_STATUSES = [
  "not-uploaded",
  "uploaded",
  "verified",
  "rejected",
] as const;

export const CERTIFICATE_EMAIL_STATUSES = [
  "not-sent",
  "queued",
  "sending",
  "sent",
  "failed",
  "cancelled",
] as const;

export const CERTIFICATE_AUDIT_ACTIONS = [
  "created",
  "issued",
  "updated",
  "revoked",
  "reissued",
  "pdf-generated",
  "verification-viewed",
  "eligibility-verified",
  "eligibility-approved",
  "eligibility-rejected",
  "dashboard-unlocked",
  "dashboard-locked",
  "form-submitted",
  "form-resubmitted",
  "form-reviewed",
  "form-verified",
  "correction-requested",
  "pdf-uploaded",
  "pdf-verified",
  "pdf-rejected",
  "email-queued",
  "email-sending",
  "email-sent",
  "email-failed",
  "email-retried",
  "email-cancelled",
  "dashboard-synchronized",
  "main-admin-synchronized",
  "synchronization-failed",
] as const;

export const CERTIFICATE_PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;

export type CertificateStatus =
  (typeof CERTIFICATE_STATUSES)[number];

export type CertificateWorkflowStatus =
  (typeof CERTIFICATE_WORKFLOW_STATUSES)[number];

export type CertificateApprovalStatus =
  (typeof CERTIFICATE_APPROVAL_STATUSES)[number];

export type CertificateFormStatus =
  (typeof CERTIFICATE_FORM_STATUSES)[number];

export type CertificatePdfStatus =
  (typeof CERTIFICATE_PDF_STATUSES)[number];

export type CertificateEmailStatus =
  (typeof CERTIFICATE_EMAIL_STATUSES)[number];

export type CertificateAuditAction =
  (typeof CERTIFICATE_AUDIT_ACTIONS)[number];

export type CertificatePlanCode =
  (typeof CERTIFICATE_PLAN_CODES)[number];

export const CERTIFICATE_PLAN_CONFIG = Object.freeze({
  ONE_MONTH: Object.freeze({
    code: "ONE_MONTH",
    name: "1 Month",
    durationMonths: 1,
    durationDays: 30,
    maximumWeekNumber: 4,
    amount: 499,
    amountInPaise: 49900,
    currency: "INR",
  }),
  THREE_MONTHS: Object.freeze({
    code: "THREE_MONTHS",
    name: "3 Months",
    durationMonths: 3,
    durationDays: 90,
    maximumWeekNumber: 12,
    amount: 999,
    amountInPaise: 99900,
    currency: "INR",
  }),
  SIX_MONTHS: Object.freeze({
    code: "SIX_MONTHS",
    name: "6 Months",
    durationMonths: 6,
    durationDays: 180,
    maximumWeekNumber: 25,
    amount: 1699,
    amountInPaise: 169900,
    currency: "INR",
  }),
});

export type CertificatePlan =
  (typeof CERTIFICATE_PLAN_CONFIG)[CertificatePlanCode];

export const CERTIFICATE_LIMITS = Object.freeze({
  MAX_NAME_LENGTH: 150,
  MAX_EMAIL_LENGTH: 254,
  MAX_TEXT_LENGTH: 500,
  MAX_REASON_LENGTH: 1000,
  MAX_URL_LENGTH: 2048,
  MAX_AUDIT_ENTRIES: 100,
  MAX_METADATA_BYTES: 16384,
  MAX_METADATA_DEPTH: 6,
  MAX_PDF_BYTES: 10 * 1024 * 1024,
  MAX_EMAIL_ATTEMPTS: 10,
  MAX_EMAIL_HISTORY: 30,
  MAX_FORM_REVISIONS: 20,
  MAX_SYNC_ATTEMPTS: 100,
  EMAIL_RETRY_BASE_MS: 60000,
  EMAIL_RETRY_MAX_MS: 3600000,
  DAY_MS: 86400000,
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]+$/;

const ADMIN_ROLES = [
  "Super Admin",
  "Main Admin",
  "Student Operations Admin",
] as const;

const PRIVATE_FIELDS = [
  "verificationToken",
  "pdfStorageKey",
  "pdfSha256",
  "pdfGenerationKey",
  "pdfUrl",
  "metadata",
  "auditTrail",
  "eligibilityEvidence",
  "paymentRecordId",
  "paymentOrderId",
  "paymentTransactionId",
  "studentForm",
  "emailDeliveryHistory",
  "emailProviderMessageId",
  "emailDeliveryKey",
  "emailLastError",
  "emailLeaseId",
  "emailLeaseExpiresAt",
  "syncErrorCode",
  "formReviewNotes",
  "eligibilityReviewNotes",
] as const;

export function normalizeCertificatePlanCode(
  value: unknown,
): CertificatePlanCode | "" {
  if (typeof value !== "string") {
    return "";
  }

  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  switch (normalized) {
    case "ONE_MONTH":
    case "ONE_MONTHS":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
      return "ONE_MONTH";

    case "THREE_MONTH":
    case "THREE_MONTHS":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
      return "THREE_MONTHS";

    case "SIX_MONTH":
    case "SIX_MONTHS":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
      return "SIX_MONTHS";

    default:
      return "";
  }
}

export function getCertificatePlan(
  value: unknown,
): CertificatePlan | null {
  const code = normalizeCertificatePlanCode(value);

  return code ? CERTIFICATE_PLAN_CONFIG[code] : null;
}

export function getCertificatePlans(): CertificatePlan[] {
  return Object.values(CERTIFICATE_PLAN_CONFIG);
}

export function getCertificateExpectedWeeklyAssessments(planCode: unknown, startedAt: Date, endsAt: Date, curriculum?: "five-day" | null): number {
  const plan = getCertificatePlan(planCode);
  if (!plan || !isValidDate(startedAt) || !isValidDate(endsAt)) return 0;
  if (endsAt.getTime() - startedAt.getTime() !== plan.durationDays * CERTIFICATE_LIMITS.DAY_MS) return 0;
  if (curriculum === "five-day") return plan.durationDays / 5;
  for (let week = 1; week <= plan.maximumWeekNumber; week++) {
    if (!getWeeklyAssessmentEnrollmentWindow(startedAt, endsAt, week)) return 0;
  }
  return plan.maximumWeekNumber;
}

function isValidDate(value: unknown): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

function isPastDate(
  value: unknown,
  now = new Date(),
): value is Date {
  return (
    isValidDate(value) &&
    isValidDate(now) &&
    value.getTime() <= now.getTime()
  );
}

function isSafeText(value: unknown): boolean {
  return (
    typeof value === "string" &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function isNonEmptyText(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    isSafeText(value)
  );
}

function isValidIdentifier(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    IDENTIFIER_PATTERN.test(value)
  );
}

function isOptionalIdentifier(value: unknown): boolean {
  return (
    value == null ||
    value === "" ||
    isValidIdentifier(value)
  );
}

function isPercentage(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
  );
}

function isNonNegativeInteger(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function isAuthorizedAdminRole(value: unknown): boolean {
  return (
    typeof value === "string" &&
    ADMIN_ROLES.some((role) => role === value)
  );
}

function isOptionalUrl(value: unknown): boolean {
  if (value == null || value === "") {
    return true;
  }

  if (
    typeof value !== "string" ||
    value.length > CERTIFICATE_LIMITS.MAX_URL_LENGTH ||
    !isSafeText(value)
  ) {
    return false;
  }

  try {
    const parsed = new URL(value);

    if (parsed.username || parsed.password) {
      return false;
    }

    if (parsed.protocol === "https:") {
      return true;
    }

    return (
      process.env.NODE_ENV !== "production" &&
      parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(
        parsed.hostname,
      )
    );
  } catch {
    return false;
  }
}

function isOptionalSha256(value: unknown): boolean {
  return (
    value == null ||
    value === "" ||
    (
      typeof value === "string" &&
      SHA256_PATTERN.test(value)
    )
  );
}

function isSafeStorageKey(value: unknown): boolean {
  if (value == null || value === "") {
    return true;
  }

  if (
    typeof value !== "string" ||
    value.length > CERTIFICATE_LIMITS.MAX_URL_LENGTH ||
    !isSafeText(value) ||
    value.startsWith("/") ||
    /[\\%:?#]/.test(value)
  ) {
    return false;
  }

  return value.split("/").every(
    (part) =>
      part.length > 0 &&
      part !== "." &&
      part !== ".." &&
      /^[A-Za-z0-9_.-]+$/.test(part),
  );
}

function isSafePdfName(value: unknown): boolean {
  if (value == null || value === "") {
    return true;
  }

  return (
    typeof value === "string" &&
    value.length <= 200 &&
    /^[A-Za-z0-9][A-Za-z0-9 _.-]*\.pdf$/i.test(value) &&
    !value.includes("..")
  );
}

function isSafeMetadata(
  value: unknown,
  depth = 0,
  visited = new WeakSet<object>(),
): boolean {
  if (depth > CERTIFICATE_LIMITS.MAX_METADATA_DEPTH) {
    return false;
  }

  if (value == null) {
    return true;
  }

  if (typeof value === "string") {
    return value.length <= 4000;
  }

  if (typeof value === "boolean") {
    return true;
  }

  if (typeof value === "number") {
    return Number.isFinite(value);
  }

  if (value instanceof Date) {
    return isValidDate(value);
  }

  if (typeof value !== "object") {
    return false;
  }

  if (visited.has(value)) {
    return false;
  }

  visited.add(value);

  if (Array.isArray(value)) {
    return (
      value.length <= 100 &&
      value.every((item) =>
        isSafeMetadata(item, depth + 1, visited),
      )
    );
  }

  const prototype = Object.getPrototypeOf(value);

  if (
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    return false;
  }

  const entries = Object.entries(value);

  if (entries.length > 100) {
    return false;
  }

  return entries.every(([key, item]) => {
    if (
      !key ||
      key.length > 100 ||
      key.startsWith("$") ||
      key.includes(".") ||
      key.includes("\u0000") ||
      ["__proto__", "constructor", "prototype"].includes(
        key,
      )
    ) {
      return false;
    }

    return isSafeMetadata(
      item,
      depth + 1,
      visited,
    );
  });
}

function validateMetadata(value: unknown): boolean {
  if (value == null) {
    return true;
  }

  try {
    return (
      isSafeMetadata(value) &&
      Buffer.byteLength(
        JSON.stringify(value),
        "utf8",
      ) <= CERTIFICATE_LIMITS.MAX_METADATA_BYTES
    );
  } catch {
    return false;
  }
}

function removePrivateFields(
  value: Record<string, unknown>,
): Record<string, unknown> {
  for (const field of PRIVATE_FIELDS) {
    delete value[field];
  }

  delete value.__v;

  return value;
}

function optionalText(maxlength = 150) {
  return {
    type: String,
    trim: true,
    maxlength,
    default: "",
    validate: {
      validator: isSafeText,
      message: "Invalid text value.",
    },
  };
}

function optionalDate() {
  return {
    type: Date,
    default: null,
  };
}

function optionalPastDate() {
  return {
    type: Date,
    default: null,
    validate: {
      validator: (value: Date | null) =>
        value == null || isPastDate(value),
      message: "Invalid or future timestamp.",
    },
  };
}

function integerField(max = Number.MAX_SAFE_INTEGER) {
  return {
    type: Number,
    min: 0,
    max,
    default: 0,
    validate: {
      validator: isNonNegativeInteger,
      message: "A non-negative integer is required.",
    },
  };
}

function percentageField() {
  return {
    type: Number,
    min: 0,
    max: 100,
    default: 0,
    validate: {
      validator: isPercentage,
      message: "Invalid percentage.",
    },
  };
}

const certificateAuditSchema = new Schema(
  {
    action: {
      type: String,
      enum: CERTIFICATE_AUDIT_ACTIONS,
      required: true,
    },

    actorId: {
      type: String,
      trim: true,
      required: true,
      maxlength: 150,
      validate: isNonEmptyText,
    },

    actorName: optionalText(150),

    actorRole: {
      type: String,
      trim: true,
      required: true,
      maxlength: 100,
      validate: isNonEmptyText,
    },

    reason: optionalText(1000),

    metadata: {
      select: false,
      type: Schema.Types.Mixed,
      default: undefined,
      validate: validateMetadata,
    },

    occurredAt: {
      type: Date,
      required: true,
      default: Date.now,
      validate: {
        validator: (value: Date) =>
          isPastDate(value),
        message: "Invalid audit timestamp.",
      },
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
    strictQuery: "throw",
    minimize: true,
  },
);

const certificateEligibilitySchema = new Schema(
  {
    mainAdminApproved: {
      type: Boolean,
      default: false,
    },

    mainAdminApprovedBy: optionalText(),

    mainAdminApprovedAt: optionalPastDate(),

    assessmentPassed: {
      type: Boolean,
      default: false,
    },

    paymentVerified: {
      type: Boolean,
      default: false,
    },

    paymentVerifiedAt: optionalPastDate(),

    paymentReconciliationRequired: {
      type: Boolean,
      default: false,
    },

    paymentRefundAmount: {
      type: Number,
      min: 0,
      default: 0,
    },

    studentOperationsApproved: {
      type: Boolean,
      default: false,
    },

    studentOperationsApprovedBy: optionalText(),

    studentOperationsApprovedAt: optionalPastDate(),

    internshipCompleted: {
      type: Boolean,
      default: false,
    },

    internshipCompletedAt: optionalPastDate(),

    overallProgressPercentage: percentageField(),

    learningCompleted: {
      type: Boolean,
      default: false,
    },

    learningProgressPercentage: percentageField(),

    attendanceEligible: {
      type: Boolean,
      default: false,
    },

    attendancePercentage: percentageField(),

    tasksCompleted: {
      type: Boolean,
      default: false,
    },

    taskCompletionPercentage: percentageField(),

    totalRequiredTasks: integerField(),

    totalApprovedTasks: integerField(),

    weeklyAssessmentsCompleted: {
      type: Boolean,
      default: false,
    },

    totalRequiredWeeklyAssessments: integerField(),

    totalPassedWeeklyAssessments: integerField(),
    assessmentCurriculum: { type: String, enum: ["five-day"], default: undefined },
  totalCompletedWeeklyAssessments: integerField(36),
    weeklyAssessmentCompletionPercentage: percentageField(),
    weeklyAssessmentResultMode: { type: String, enum: ["score-only"], default: undefined },

    codingCompleted: { type: Boolean, default: false },
    totalRequiredCodingQuestions: integerField(),
    totalAcceptedCodingQuestions: integerField(),
    projectRequired: {
      type: Boolean,
      default: true,
    },

    projectApproved: {
      type: Boolean,
      default: false,
    },

    projectAssignmentId: optionalText(100),

    projectReviewedBy: optionalText(),

    projectReviewedAt: optionalPastDate(),

    finalAssessmentRequired: {
      type: Boolean,
      default: false,
    },

    finalAssessmentPassed: {
      type: Boolean,
      default: false,
    },

    certificateEligible: {
      type: Boolean,
      default: false,
    },

    eligibilityVerifiedBy: optionalText(),

    eligibilityVerifiedAt: optionalPastDate(),

    evidenceVersion: {
      type: Number,
      enum: [1, 2, 3, 4],
      default: 1,
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
    strictQuery: "throw",
    minimize: true,
  },
);

export interface CertificateEligibilityEvidence {
  mainAdminApproved?: boolean;
  mainAdminApprovedBy?: string;
  mainAdminApprovedAt?: Date | null;
  assessmentPassed?: boolean;
  paymentVerified?: boolean;
  paymentVerifiedAt?: Date | null;
  paymentReconciliationRequired?: boolean;
  paymentRefundAmount?: number;
  studentOperationsApproved?: boolean;
  studentOperationsApprovedBy?: string;
  studentOperationsApprovedAt?: Date | null;
  internshipCompleted?: boolean;
  internshipCompletedAt?: Date | null;
  overallProgressPercentage?: number;
  learningCompleted?: boolean;
  learningProgressPercentage?: number;
  attendanceEligible?: boolean;
  attendancePercentage?: number;
  tasksCompleted?: boolean;
  taskCompletionPercentage?: number;
  totalRequiredTasks?: number;
  totalApprovedTasks?: number;
  weeklyAssessmentsCompleted?: boolean;
  totalRequiredWeeklyAssessments?: number;
  totalPassedWeeklyAssessments?: number;
  assessmentCurriculum?: "five-day" | null;
  totalCompletedWeeklyAssessments?: number;
  weeklyAssessmentCompletionPercentage?: number;
  weeklyAssessmentResultMode?: "score-only" | null;
  codingCompleted?: boolean;
  totalRequiredCodingQuestions?: number;
  totalAcceptedCodingQuestions?: number;
  projectRequired?: boolean;
  projectApproved?: boolean;
  projectAssignmentId?: string;
  projectReviewedBy?: string;
  projectReviewedAt?: Date | null;
  finalAssessmentRequired?: boolean;
  finalAssessmentPassed?: boolean;
  certificateEligible?: boolean;
  eligibilityVerifiedBy?: string;
  eligibilityVerifiedAt?: Date | null;
  evidenceVersion?: number;
}

export interface CertificateEligibilityResult {
  eligible: boolean;
  reasons: string[];
}

export function evaluateCertificateEligibility(
  evidence: CertificateEligibilityEvidence | null | undefined,
  now = new Date(),
): CertificateEligibilityResult {
  const reasons: string[] = [];

  if (!isValidDate(now)) {
    return {
      eligible: false,
      reasons: ["INVALID_EVALUATION_DATE"],
    };
  }

  if (!evidence) {
    return {
      eligible: false,
      reasons: ["ELIGIBILITY_EVIDENCE_REQUIRED"],
    };
  }

  const validPastDate = (value: unknown) =>
    isPastDate(value, now);

  if (
    evidence.mainAdminApproved !== true ||
    !isNonEmptyText(evidence.mainAdminApprovedBy) ||
    !validPastDate(evidence.mainAdminApprovedAt)
  ) {
    reasons.push("MAIN_ADMIN_APPROVAL_REQUIRED");
  }

  if (evidence.assessmentPassed !== true) {
    reasons.push("SELECTION_ASSESSMENT_NOT_PASSED");
  }

  if (
    evidence.paymentVerified !== true ||
    !validPastDate(evidence.paymentVerifiedAt) ||
    evidence.paymentReconciliationRequired !== false ||
    evidence.paymentRefundAmount !== 0
  ) {
    reasons.push("VERIFIED_PAYMENT_REQUIRED");
  }

  if (
    evidence.studentOperationsApproved !== true ||
    !isNonEmptyText(
      evidence.studentOperationsApprovedBy,
    ) ||
    !validPastDate(
      evidence.studentOperationsApprovedAt,
    )
  ) {
    reasons.push("OPERATIONS_APPROVAL_REQUIRED");
  }

  if (
    evidence.internshipCompleted !== true ||
    !validPastDate(evidence.internshipCompletedAt)
  ) {
    reasons.push("INTERNSHIP_NOT_COMPLETED");
  }

  if (
    evidence.learningCompleted !== true ||
    evidence.learningProgressPercentage !== 100
  ) {
    reasons.push("LEARNING_NOT_COMPLETED");
  }

  if (
    evidence.attendanceEligible !== true ||
    evidence.attendancePercentage !== 100
  ) {
    reasons.push("ATTENDANCE_REQUIREMENT_NOT_MET");
  }

  if (
    evidence.tasksCompleted !== true ||
    evidence.taskCompletionPercentage !== 100
  ) {
    reasons.push("TASKS_NOT_COMPLETED");
  }

  if (
    evidence.weeklyAssessmentsCompleted !== true
  ) {
    reasons.push("WEEKLY_ASSESSMENTS_INCOMPLETE");
  }

  if (evidence.codingCompleted !== true || !isNonNegativeInteger(evidence.totalRequiredCodingQuestions) || Number(evidence.totalRequiredCodingQuestions) <= 0 || evidence.totalRequiredCodingQuestions !== evidence.totalAcceptedCodingQuestions) {
    reasons.push("CODING_COMPLETION_EVIDENCE_REQUIRED");
  }

  if (
    (evidence.projectRequired !== true ||
    (
      evidence.projectApproved !== true ||
      !isNonEmptyText(evidence.projectAssignmentId) ||
      !isNonEmptyText(evidence.projectReviewedBy) ||
      !validPastDate(evidence.projectReviewedAt)
    ))
  ) {
    reasons.push("PROJECT_APPROVAL_REQUIRED");
  }

  if (
    evidence.finalAssessmentRequired !== false
  ) {
    reasons.push("INVALID_FINAL_ASSESSMENT_POLICY");
  }

  if (
    evidence.certificateEligible !== true ||
    !isNonEmptyText(evidence.eligibilityVerifiedBy) ||
    !validPastDate(evidence.eligibilityVerifiedAt)
  ) {
    reasons.push(
      "CERTIFICATE_ELIGIBILITY_NOT_VERIFIED",
    );
  }

  {
    if (evidence.evidenceVersion !== 4) {
      reasons.push("CURRENT_EVIDENCE_VERSION_REQUIRED");
    }
    if (evidence.overallProgressPercentage !== 100) {
      reasons.push("OVERALL_PROGRESS_NOT_COMPLETED");
    }

    if (
      !isNonNegativeInteger(
        evidence.totalRequiredTasks,
      ) ||
      !isNonNegativeInteger(
        evidence.totalApprovedTasks,
      ) ||
      Number(evidence.totalRequiredTasks) <= 0 ||
      evidence.totalRequiredTasks !==
        evidence.totalApprovedTasks
    ) {
      reasons.push("TASK_APPROVAL_EVIDENCE_INCOMPLETE");
    }

    if (
      !isNonNegativeInteger(
        evidence.totalRequiredWeeklyAssessments,
      ) ||
      !isNonNegativeInteger(
        evidence.totalCompletedWeeklyAssessments,
      ) ||
      Number(
        evidence.totalRequiredWeeklyAssessments,
      ) <= 0 ||
      (evidence.assessmentCurriculum === "five-day" ? ![6,18,36].includes(Number(evidence.totalRequiredWeeklyAssessments)) : Number(evidence.totalRequiredWeeklyAssessments) > 25) ||
      evidence.weeklyAssessmentResultMode !== "score-only" ||
      evidence.weeklyAssessmentCompletionPercentage !== 100 ||
      evidence.totalRequiredWeeklyAssessments !==
        evidence.totalCompletedWeeklyAssessments
    ) {
      reasons.push(
        "WEEKLY_ASSESSMENT_EVIDENCE_INCOMPLETE",
      );
    }
  }

  if (
    isValidDate(evidence.mainAdminApprovedAt) &&
    isValidDate(evidence.paymentVerifiedAt) &&
    evidence.mainAdminApprovedAt.getTime() >
      evidence.paymentVerifiedAt.getTime()
  ) {
    reasons.push("INVALID_MAIN_ADMIN_APPROVAL_SEQUENCE");
  }

  if (
    isValidDate(evidence.paymentVerifiedAt) &&
    isValidDate(
      evidence.studentOperationsApprovedAt,
    ) &&
    evidence.studentOperationsApprovedAt.getTime() <
      evidence.paymentVerifiedAt.getTime()
  ) {
    reasons.push("INVALID_OPERATIONS_APPROVAL_SEQUENCE");
  }

  if (
    isValidDate(evidence.internshipCompletedAt) &&
    isValidDate(evidence.eligibilityVerifiedAt) &&
    evidence.eligibilityVerifiedAt.getTime() <
      evidence.internshipCompletedAt.getTime()
  ) {
    reasons.push("INVALID_ELIGIBILITY_VERIFICATION_SEQUENCE");
  }

  return {
    eligible: reasons.length === 0,
    reasons: [...new Set(reasons)],
  };
}

const certificateStudentFormSchema = new Schema(
  {
    internId: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
      maxlength: 80,
      validate: isValidIdentifier,
    },

    fullName: {
      type: String,
      trim: true,
      required: true,
      minlength: 2,
      maxlength: 150,
      validate: isSafeText,
    },

    certificateName: {
      type: String,
      trim: true,
      required: true,
      minlength: 2,
      maxlength: 150,
      validate: isSafeText,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
      required: true,
      maxlength: 254,
      match: EMAIL_PATTERN,
    },

    internshipDomain: {
      type: String,
      trim: true,
      required: true,
      maxlength: 500,
      validate: isNonEmptyText,
    },

    planCode: {
      type: String,
      enum: CERTIFICATE_PLAN_CODES,
      required: true,
    },

    durationDays: {
      type: Number,
      enum: [30, 90, 180],
      required: true,
    },

    institutionName: optionalText(200),

    qualification: optionalText(150),

    studentNote: optionalText(500),

    declarationAccepted: {
      type: Boolean,
      required: true,
      validate: {
        validator: (value: boolean) => value === true,
        message: "Student declaration must be accepted.",
      },
    },

    declarationVersion: {
      type: Number,
      min: 1,
      max: 100,
      default: 1,
      validate: isNonNegativeInteger,
    },

    submittedByStudentId: {
      type: String,
      trim: true,
      required: true,
      maxlength: 100,
      validate: isNonEmptyText,
    },

    submittedAt: {
      type: Date,
      required: true,
      validate: {
        validator: (value: Date) =>
          isPastDate(value),
        message: "Invalid form submission timestamp.",
      },
    },

    revision: {
      type: Number,
      min: 1,
      max: CERTIFICATE_LIMITS.MAX_FORM_REVISIONS,
      default: 1,
      validate: isNonNegativeInteger,
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
    strictQuery: "throw",
    minimize: true,
  },
);

const certificateEmailHistorySchema = new Schema(
  {
    attempt: {
      type: Number,
      min: 1,
      max: CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS,
      required: true,
      validate: isNonNegativeInteger,
    },

    status: {
      type: String,
      enum: [
        "queued",
        "sending",
        "sent",
        "failed",
        "cancelled",
      ],
      required: true,
    },

    deliveryKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
      validate: isNonEmptyText,
    },

    providerMessageId: optionalText(250),

    errorCode: optionalText(100),

    occurredAt: {
      type: Date,
      default: Date.now,
      required: true,
      validate: {
        validator: (value: Date) =>
          isPastDate(value),
        message: "Invalid email event timestamp.",
      },
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
    strictQuery: "throw",
    minimize: true,
  },
);

const certificateSchema = new Schema(
  {
    certificateId: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
      immutable: true,
      maxlength: 100,
      validate: isValidIdentifier,
    },

    mainStudentId: {
      type: String,
      trim: true,
      required: true,
      immutable: true,
      maxlength: 100,
      validate: isNonEmptyText,
    },

    operationsStudentId: optionalText(100),

    applicationId: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
      maxlength: 80,
      validate: isOptionalIdentifier,
    },

    studentId: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
      maxlength: 80,
      validate: isValidIdentifier,
    },

    dashboardStudentId: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
      maxlength: 80,
      validate: isOptionalIdentifier,
    },

    studentName: {
      type: String,
      trim: true,
      required: true,
      minlength: 2,
      maxlength: 150,
      validate: isSafeText,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
      required: true,
      maxlength: 254,
      match: EMAIL_PATTERN,
    },

    internship: {
      type: String,
      trim: true,
      required: true,
      maxlength: 500,
      validate: isNonEmptyText,
    },

    course: optionalText(500),

    internshipPlan: optionalText(50),

    internshipPlanCode: {
      type: String,
      enum: ["", ...CERTIFICATE_PLAN_CODES],
      default: "",
      index: true,
    },

    internshipDurationDays: integerField(3650),

    internshipDurationMonths: {
      type: Number,
      enum: [0, 1, 3, 6],
      default: 0,
    },

    internshipStartedAt: optionalDate(),

    internshipEndsAt: optionalDate(),

    internshipCompletedAt: optionalPastDate(),

    paymentRecordId: {
      ...optionalText(100),
      select: false,
    },

    paymentOrderId: {
      ...optionalText(150),
      select: false,
      validate: {
        validator: (value: string) =>
          !value || /^order_[A-Za-z0-9]+$/.test(value),
        message: "Invalid payment order identifier.",
      },
    },

    paymentTransactionId: {
      ...optionalText(150),
      select: false,
      validate: {
        validator: (value: string) =>
          !value || /^pay_[A-Za-z0-9]+$/.test(value),
        message: "Invalid payment transaction identifier.",
      },
    },

    paymentAmount: {
      type: Number,
      min: 0,
      max: 10000000,
      default: 0,
    },

    paymentAmountInPaise: integerField(1000000000),

    paymentCurrency: {
      type: String,
      enum: ["INR"],
      default: "INR",
    },

    eligibilityEvidence: {
      type: certificateEligibilitySchema,
      default: undefined,
      select: false,
    },

    eligibilityPolicyVersion: {
      type: Number,
      enum: [1, 2, 3],
      default: 3,
    },

    overallProgressPercentage: percentageField(),

    workflowStatus: {
      type: String,
      enum: CERTIFICATE_WORKFLOW_STATUSES,
      default: "eligibility-review",
      required: true,
      index: true,
    },

    eligibilityApprovalStatus: {
      type: String,
      enum: CERTIFICATE_APPROVAL_STATUSES,
      default: "pending",
      required: true,
    },

    eligibilityApprovedBy: optionalText(),

    eligibilityApprovedByName: optionalText(),

    eligibilityApprovedByRole: optionalText(100),

    eligibilityApprovedAt: optionalPastDate(),

    eligibilityRejectedBy: optionalText(),

    eligibilityRejectedAt: optionalPastDate(),

    eligibilityReviewNotes: {
      ...optionalText(1000),
      select: false,
    },

    dashboardCertificateUnlocked: {
      type: Boolean,
      default: false,
    },

    dashboardCertificateUnlockedAt: optionalPastDate(),

    dashboardCertificateUnlockedBy: optionalText(),

    dashboardCertificateLockedAt: optionalPastDate(),

    dashboardCertificateLockedBy: optionalText(),

    dashboardCertificateLockReason: optionalText(1000),

    formStatus: {
      type: String,
      enum: CERTIFICATE_FORM_STATUSES,
      default: "locked",
      required: true,
      index: true,
    },

    studentForm: {
      type: certificateStudentFormSchema,
      default: undefined,
      select: false,
    },

    formSubmittedAt: optionalPastDate(),

    formRevision: integerField(
      CERTIFICATE_LIMITS.MAX_FORM_REVISIONS,
    ),

    formReviewedAt: optionalPastDate(),

    formReviewedBy: optionalText(),

    formReviewedByName: optionalText(),

    formReviewedByRole: optionalText(100),

    formVerifiedAt: optionalPastDate(),

    formVerifiedBy: optionalText(),

    formReviewNotes: {
      ...optionalText(1000),
      select: false,
    },

    correctionReason: optionalText(1000),

    correctionRequestedAt: optionalPastDate(),

    correctionRequestedBy: optionalText(),

    issueDate: optionalPastDate(),

    expiryDate: optionalDate(),

    status: {
      type: String,
      enum: CERTIFICATE_STATUSES,
      default: "pending",
      required: true,
      index: true,
    },

    verificationToken: {
      type: String,
      trim: true,
      select: false,
      maxlength: 128,
      default: "",
      validate: {
        validator: (value: string) =>
          !value || /^[A-Za-z0-9_-]+$/.test(value),
        message: "Invalid certificate verification token.",
      },
    },

    verificationUrl: {
      ...optionalText(2048),
      validate: isOptionalUrl,
    },

    pdfUrl: {
      ...optionalText(2048),
      select: false,
      validate: isOptionalUrl,
    },

    pdfStorageKey: {
      ...optionalText(2048),
      select: false,
      validate: isSafeStorageKey,
    },

    pdfSha256: {
      type: String,
      trim: true,
      lowercase: true,
      select: false,
      maxlength: 64,
      default: "",
      validate: isOptionalSha256,
    },

    pdfStatus: {
      type: String,
      enum: CERTIFICATE_PDF_STATUSES,
      default: "not-uploaded",
      required: true,
    },

    pdfFileName: {
      ...optionalText(200),
      validate: isSafePdfName,
    },

    pdfFileSize: integerField(
      CERTIFICATE_LIMITS.MAX_PDF_BYTES,
    ),

    pdfContentType: {
      type: String,
      enum: ["", "application/pdf"],
      default: "",
    },

    pdfVersion: integerField(100),

    pdfGeneratedAt: optionalPastDate(),

    pdfTemplateVersion: integerField(1000),

    pdfFormRevision: integerField(1000),

    pdfGenerationKey: {
      type: String,
      trim: true,
      lowercase: true,
      select: false,
      default: "",
      maxlength: 64,
      validate: isOptionalSha256,
    },

    pdfUploadedAt: optionalPastDate(),

    pdfUploadedBy: optionalText(),

    pdfUploadedByName: optionalText(),

    pdfUploadedByRole: optionalText(100),

    pdfVerifiedAt: optionalPastDate(),

    pdfVerifiedBy: optionalText(),

    pdfVerificationReason: optionalText(1000),

    pdfMalwareScanStatus: {
      type: String,
      enum: [
        "not-scanned",
        "pending",
        "clean",
        "rejected",
        "failed",
      ],
      default: "not-scanned",
    },

    pdfMalwareScannedAt: optionalPastDate(),

    studentDownloadEnabled: {
      type: Boolean,
      default: false,
    },

    studentDownloadEnabledAt: optionalPastDate(),

    studentDownloadCount: integerField(),

    studentLastDownloadedAt: optionalPastDate(),

    issuedById: optionalText(),

    issuedByName: optionalText(),

    issuedByRole: optionalText(100),

    revokedAt: optionalPastDate(),

    revokedById: optionalText(),

    revokedByName: optionalText(),

    revocationReason: optionalText(1000),

    reissuedFromCertificateId: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 100,
      default: "",
      validate: isOptionalIdentifier,
    },

    emailStatus: {
      type: String,
      enum: CERTIFICATE_EMAIL_STATUSES,
      default: "not-sent",
      required: true,
      index: true,
    },

    emailRecipient: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      default: "",
      validate: {
        validator: (value: string) =>
          !value || EMAIL_PATTERN.test(value),
        message: "Invalid certificate email recipient.",
      },
    },

    emailQueuedAt: optionalPastDate(),

    emailSentAt: optionalPastDate(),

    emailLastAttemptAt: optionalPastDate(),

    emailNextRetryAt: optionalDate(),

    emailAttempts: integerField(
      CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS,
    ),

    emailProviderMessageId: {
      ...optionalText(250),
      select: false,
    },

    emailDeliveryKey: {
      ...optionalText(200),
      select: false,
    },

    emailLastError: {
      ...optionalText(500),
      select: false,
    },

    emailLeaseId: {
      ...optionalText(150),
      select: false,
    },

    emailLeaseExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },

    emailDeliveryHistory: {
      type: [certificateEmailHistorySchema],
      default: [],
      select: false,
      validate: {
        validator: (value: unknown[]) =>
          Array.isArray(value) &&
          value.length <=
            CERTIFICATE_LIMITS.MAX_EMAIL_HISTORY,
        message: "Email history limit exceeded.",
      },
    },

    source: {
      type: String,
      enum: [
        "student-operations",
        "migration",
        "admin-import",
      ],
      default: "student-operations",
      required: true,
    },

    syncStatus: {
      type: String,
      enum: ["pending", "synced", "failed"],
      default: "pending",
      required: true,
      index: true,
    },

    mainAdminSyncedAt: optionalPastDate(),

    dashboardSyncStatus: {
      type: String,
      enum: ["pending", "synced", "failed"],
      default: "pending",
    },

    dashboardSyncedAt: optionalPastDate(),

    syncAttempts: integerField(
      CERTIFICATE_LIMITS.MAX_SYNC_ATTEMPTS,
    ),

    lastSyncAttemptAt: optionalPastDate(),

    syncErrorCode: {
      ...optionalText(100),
      select: false,
    },

    auditTrail: {
      select: false,
      type: [certificateAuditSchema],
      default: [],
      validate: {
        validator: (value: unknown[]) =>
          Array.isArray(value) &&
          value.length <=
            CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES,
        message: "Certificate audit trail limit exceeded.",
      },
    },

    metadata: {
      select: false,
      type: Schema.Types.Mixed,
      default: undefined,
      validate: validateMetadata,
    },
  },
  {
    timestamps: true,
    collection: "certificates",
    strict: "throw",
    strictQuery: "throw",
    minimize: true,
    versionKey: "__v",
    optimisticConcurrency: true,
    writeConcern: { w: "majority" },
    autoIndex: process.env.NODE_ENV !== "production",

    toJSON: {
      transform: (_document, result) =>
        removePrivateFields(
          result as Record<string, unknown>,
        ),
    },
  },
);

certificateSchema.index(
  { certificateId: 1 },
  {
    name: "uniq_certificate_id",
    unique: true,
  },
);

certificateSchema.index(
  { mainStudentId: 1 },
  {
    name: "uniq_certificate_main_student",
    unique: true,
  },
);

certificateSchema.index(
  { verificationToken: 1 },
  {
    name: "uniq_certificate_verification_token_nonempty",
    unique: true,
    partialFilterExpression: {
      verificationToken: {
        $type: "string",
        $gt: "",
      },
    },
  },
);

certificateSchema.index(
  { status: 1, issueDate: -1 },
  {
    name: "certificates_status_issue_date",
  },
);

certificateSchema.index(
  { email: 1, createdAt: -1 },
  {
    name: "certificates_email_created_at",
  },
);

certificateSchema.index(
  { studentId: 1, createdAt: -1 },
  {
    name: "certificates_student_created_at",
  },
);

certificateSchema.index(
  { syncStatus: 1, updatedAt: 1 },
  {
    name: "certificates_sync_status_updated_at",
  },
);

certificateSchema.index(
  {
    internshipPlanCode: 1,
    status: 1,
    issueDate: -1,
  },
  {
    name: "certificates_plan_status_issue_date",
  },
);

certificateSchema.index(
  {
    dashboardStudentId: 1,
    status: 1,
  },
  {
    name: "certificates_dashboard_student_status",
  },
);

certificateSchema.index(
  {
    applicationId: 1,
    status: 1,
  },
  {
    name: "certificates_application_status",
  },
);

certificateSchema.index(
  {
    status: 1,
    expiryDate: 1,
  },
  {
    name: "certificates_status_expiry_date",
  },
);

certificateSchema.index(
  {
    operationsStudentId: 1,
    createdAt: -1,
  },
  {
    name: "certificates_operations_student_created_at",
  },
);

certificateSchema.index(
  {
    workflowStatus: 1,
    updatedAt: -1,
    _id: -1,
  },
  {
    name: "certificates_workflow_updated_at",
  },
);

certificateSchema.index(
  {
    eligibilityApprovalStatus: 1,
    overallProgressPercentage: -1,
    updatedAt: -1,
  },
  {
    name: "certificates_eligibility_review",
  },
);

certificateSchema.index(
  {
    formStatus: 1,
    formSubmittedAt: -1,
  },
  {
    name: "certificates_form_review",
  },
);

certificateSchema.index(
  {
    emailStatus: 1,
    emailNextRetryAt: 1,
    emailAttempts: 1,
  },
  {
    name: "certificates_email_delivery_queue",
  },
);

certificateSchema.index(
  {
    emailStatus: 1,
    emailLeaseExpiresAt: 1,
  },
  {
    name: "certificates_email_delivery_lease",
  },
);

certificateSchema.index(
  {
    dashboardSyncStatus: 1,
    updatedAt: 1,
  },
  {
    name: "certificates_dashboard_sync",
  },
);

certificateSchema.index(
  {
    pdfStatus: 1,
    workflowStatus: 1,
    updatedAt: -1,
  },
  {
    name: "certificates_pdf_review",
  },
);

const WORKFLOW_TRANSITIONS: Readonly<
  Record<
    CertificateWorkflowStatus,
    readonly CertificateWorkflowStatus[]
  >
> = Object.freeze({
  "eligibility-review": [
    "eligibility-approved",
    "eligibility-rejected",
  ],

  "eligibility-approved": [
    "form-submitted",
    "eligibility-rejected",
  ],

  "eligibility-rejected": [
    "eligibility-review",
  ],

  "form-submitted": [
    "form-under-review",
    "correction-required",
    "form-verified",
    "eligibility-rejected",
  ],

  "form-under-review": [
    "correction-required",
    "form-verified",
    "eligibility-rejected",
  ],

  "correction-required": [
    "form-submitted",
    "eligibility-rejected",
  ],

  "form-verified": [
    "awaiting-pdf",
    "pdf-verified",
    "correction-required",
    "eligibility-rejected",
  ],

  "awaiting-pdf": [
    "pdf-verified",
    "correction-required",
    "eligibility-rejected",
  ],

  "pdf-verified": [
    "issued",
    "awaiting-pdf",
    "correction-required",
    "eligibility-rejected",
  ],

  issued: [
    "revoked",
    "expired",
  ],

  revoked: [],

  expired: [
    "revoked",
  ],
});

export function canTransitionCertificateWorkflow(
  current: CertificateWorkflowStatus,
  next: CertificateWorkflowStatus,
): boolean {
  if (
    !CERTIFICATE_WORKFLOW_STATUSES.includes(current) ||
    !CERTIFICATE_WORKFLOW_STATUSES.includes(next)
  ) {
    return false;
  }

  return (
    current === next ||
    WORKFLOW_TRANSITIONS[current].includes(next)
  );
}

certificateSchema.pre("validate", function () {
  const now = new Date();

  const planCode = normalizeCertificatePlanCode(
    this.internshipPlanCode,
  );

  const legacyPlanCode = normalizeCertificatePlanCode(
    this.internshipPlan,
  );

  if (
    planCode &&
    legacyPlanCode &&
    planCode !== legacyPlanCode
  ) {
    this.invalidate(
      "internshipPlanCode",
      "Certificate internship plan mismatch.",
    );
  }

  const plan = getCertificatePlan(
    planCode || legacyPlanCode,
  );

  if (plan) {
    this.internshipPlanCode = plan.code;

    if (!this.internshipPlan) {
      this.internshipPlan = plan.name;
    }

    if (
      this.internshipDurationDays !== 0 &&
      this.internshipDurationDays !== plan.durationDays
    ) {
      this.invalidate(
        "internshipDurationDays",
        "Internship duration does not match the selected plan.",
      );
    } else {
      this.internshipDurationDays = plan.durationDays;
    }

    if (
      this.internshipDurationMonths !== 0 &&
      this.internshipDurationMonths !== plan.durationMonths
    ) {
      this.invalidate(
        "internshipDurationMonths",
        "Internship months do not match the selected plan.",
      );
    } else {
      this.internshipDurationMonths = plan.durationMonths;
    }
  }

  if (
    !Number.isFinite(this.paymentAmount) ||
    this.paymentAmount < 0
  ) {
    this.invalidate(
      "paymentAmount",
      "Invalid certificate payment amount.",
    );
  }

  if (
    this.paymentAmountInPaise !==
    Math.round(this.paymentAmount * 100)
  ) {
    this.invalidate(
      "paymentAmountInPaise",
      "Certificate payment amounts are inconsistent.",
    );
  }

  if (
    isValidDate(this.internshipStartedAt) &&
    isValidDate(this.internshipEndsAt)
  ) {
    const duration =
      this.internshipEndsAt.getTime() -
      this.internshipStartedAt.getTime();

    if (duration <= 0) {
      this.invalidate(
        "internshipEndsAt",
        "Internship end date must follow its start date.",
      );
    }

    if (
      plan &&
      duration !==
        plan.durationDays * CERTIFICATE_LIMITS.DAY_MS
    ) {
      this.invalidate(
        "internshipEndsAt",
        "Internship period does not match the selected plan.",
      );
    }
  }

  if (
    isValidDate(this.internshipCompletedAt) &&
    isValidDate(this.internshipStartedAt) &&
    this.internshipCompletedAt.getTime() <
      this.internshipStartedAt.getTime()
  ) {
    this.invalidate(
      "internshipCompletedAt",
      "Internship completion cannot precede its start.",
    );
  }

  if (
    isValidDate(this.issueDate) &&
    isValidDate(this.internshipCompletedAt) &&
    this.issueDate.getTime() <
      this.internshipCompletedAt.getTime()
  ) {
    this.invalidate(
      "issueDate",
      "Certificate cannot be issued before internship completion.",
    );
  }

  if (
    isValidDate(this.issueDate) &&
    isValidDate(this.expiryDate) &&
    this.expiryDate.getTime() <=
      this.issueDate.getTime()
  ) {
    this.invalidate(
      "expiryDate",
      "Expiry date must follow the issue date.",
    );
  }

  if (
    this.reissuedFromCertificateId &&
    this.reissuedFromCertificateId ===
      this.certificateId
  ) {
    this.invalidate(
      "reissuedFromCertificateId",
      "A certificate cannot reference itself.",
    );
  }

  if (this.status === "issued") {
    if (!isPastDate(this.issueDate, now)) {
      this.invalidate(
        "issueDate",
        "Issued certificates require a valid issue date.",
      );
    }

    if (
      (
        this.isNew ||
        this.isModified("status") ||
        this.isModified("verificationToken") ||
        this.isSelected("verificationToken")
      ) &&
      !this.verificationToken
    ) {
      this.invalidate(
        "verificationToken",
        "Issued certificates require a verification token.",
      );
    }

    if (
      isValidDate(this.expiryDate) &&
      this.expiryDate.getTime() <= now.getTime() &&
      (
        this.isNew ||
        this.isModified("status") ||
        this.isModified("expiryDate")
      )
    ) {
      this.invalidate(
        "expiryDate",
        "An expired certificate cannot be issued.",
      );
    }
  }

  if (this.status === "revoked") {
    if (!isPastDate(this.revokedAt, now)) {
      this.invalidate(
        "revokedAt",
        "Revoked certificates require a revocation date.",
      );
    }

    if (
      isValidDate(this.revokedAt) &&
      isValidDate(this.issueDate) &&
      this.revokedAt.getTime() <
        this.issueDate.getTime()
    ) {
      this.invalidate(
        "revokedAt",
        "Revocation cannot precede issuance.",
      );
    }

    if (
      this.eligibilityPolicyVersion >= 2 &&
      (
        !this.revokedById ||
        this.revocationReason.trim().length < 10
      )
    ) {
      this.invalidate(
        "revocationReason",
        "Revocation requires an authorized actor and reason.",
      );
    }
  }

  if (
    this.status !== "revoked" &&
    this.revokedAt
  ) {
    this.invalidate(
      "revokedAt",
      "Only revoked certificates can have a revocation date.",
    );
  }

  if (
    this.status === "expired" &&
    (
      !isValidDate(this.expiryDate) ||
      this.expiryDate.getTime() > now.getTime()
    )
  ) {
    this.invalidate(
      "expiryDate",
      "Expired certificates require an elapsed expiry date.",
    );
  }

  if (
    this.eligibilityPolicyVersion >= 2 &&
    this.syncStatus === "synced" &&
    !isPastDate(this.mainAdminSyncedAt, now)
  ) {
    this.invalidate(
      "mainAdminSyncedAt",
      "Main Admin synchronization requires a timestamp.",
    );
  }

  if (
    this.dashboardSyncStatus === "synced" &&
    !isPastDate(this.dashboardSyncedAt, now)
  ) {
    this.invalidate(
      "dashboardSyncedAt",
      "Dashboard synchronization requires a timestamp.",
    );
  }

  const requiresEligibilityEvidence =
    this.status === "issued" ||
    (this.eligibilityApprovalStatus === "approved" && !["revoked", "expired"].includes(this.status)) ||
    this.dashboardCertificateUnlocked ||
    this.studentDownloadEnabled;

  if (requiresEligibilityEvidence) {
    if (this.overallProgressPercentage !== 100 || this.eligibilityEvidence?.overallProgressPercentage !== 100) {
      this.invalidate("overallProgressPercentage", "Verified 100% progress is mandatory.");
    }
    if (!plan) {
      this.invalidate(
        "internshipPlanCode",
        "A valid internship plan is required.",
      );
    }

    if (
      !this.operationsStudentId ||
      !this.applicationId ||
      !this.dashboardStudentId
    ) {
      this.invalidate(
        "operationsStudentId",
        "Verified enrollment references are required.",
      );
    }

    if (
      !isValidDate(this.internshipStartedAt) ||
      !isValidDate(this.internshipEndsAt) ||
      !isPastDate(this.internshipCompletedAt, now)
    ) {
      this.invalidate(
        "internshipCompletedAt",
        "A completed internship period is required.",
      );
    } else if (
      this.internshipEndsAt.getTime() > now.getTime() ||
      this.internshipCompletedAt.getTime() <
        this.internshipEndsAt.getTime()
    ) {
      this.invalidate(
        "internshipCompletedAt",
        "The complete internship period must be fulfilled.",
      );
    }

    if (
      !plan ||
      this.paymentAmount !== plan.amount ||
      this.paymentAmountInPaise !== plan.amountInPaise ||
      this.paymentCurrency !== plan.currency
    ) {
      this.invalidate(
        "paymentAmount",
        "Verified payment must match the selected plan.",
      );
    }

    if (
      !this.paymentRecordId ||
      !this.paymentOrderId ||
      !this.paymentTransactionId
    ) {
      this.invalidate(
        "paymentRecordId",
        "Verified payment references are required.",
      );
    }

    const evidence = this.eligibilityEvidence;

    if (plan && evidence && isValidDate(this.internshipStartedAt) && isValidDate(this.internshipEndsAt)) {
      const expected = getCertificateExpectedWeeklyAssessments(plan.code, this.internshipStartedAt, this.internshipEndsAt, evidence.assessmentCurriculum);
      if (expected === 0 || evidence.totalRequiredWeeklyAssessments !== expected || evidence.totalCompletedWeeklyAssessments !== expected) {
        this.invalidate("eligibilityEvidence", "All enrollment-specific required weekly assessments must be completed.");
      }
    }

    if (!isPastDate(this.internshipEndsAt, now) || !isPastDate(this.internshipCompletedAt, now) || (isValidDate(this.internshipEndsAt) && isValidDate(this.internshipCompletedAt) && this.internshipCompletedAt.getTime() < this.internshipEndsAt.getTime())) {
      this.invalidate("internshipCompletedAt", "Certificate eligibility requires completion of the entire enrollment duration.");
    }

    const result = evaluateCertificateEligibility(
      evidence,
      now,
    );

    if (!result.eligible) {
      this.invalidate(
        "eligibilityEvidence",
        `Certificate eligibility requirements not met: ${result.reasons.join(", ")}.`,
      );
    }

    if (
      evidence &&
      isValidDate(evidence.paymentVerifiedAt) &&
      isValidDate(this.internshipStartedAt) &&
      evidence.paymentVerifiedAt.getTime() >
        this.internshipStartedAt.getTime()
    ) {
      this.invalidate(
        "eligibilityEvidence",
        "Payment must be verified before internship commencement.",
      );
    }

    if (
      evidence &&
      isValidDate(evidence.internshipCompletedAt) &&
      isValidDate(this.internshipCompletedAt) &&
      evidence.internshipCompletedAt.getTime() !==
        this.internshipCompletedAt.getTime()
    ) {
      this.invalidate(
        "eligibilityEvidence",
        "Internship completion evidence is inconsistent.",
      );
    }

    if (
      evidence &&
      isValidDate(evidence.eligibilityVerifiedAt) &&
      isValidDate(this.issueDate) &&
      evidence.eligibilityVerifiedAt.getTime() >
        this.issueDate.getTime()
    ) {
      this.invalidate(
        "issueDate",
        "Certificate issuance must follow eligibility verification.",
      );
    }

    if (
      this.status === "issued" &&
      (
        !this.issuedById ||
        !["Main Admin", "Super Admin"].includes(this.issuedByRole ?? "")
      )
    ) {
      this.invalidate(
        "issuedById",
        "An authorized certificate issuer is required.",
      );
    }

    if (
      this.status === "issued" &&
      (
        !this.verificationToken ||
        this.verificationToken.length < 32 ||
        !this.verificationUrl
      )
    ) {
      this.invalidate(
        "verificationToken",
        "Secure certificate verification is required.",
      );
    }
  }

  if (this.eligibilityPolicyVersion !== 3) {
    if (requiresEligibilityEvidence || this.formStatus !== "locked") {
      this.invalidate("eligibilityPolicyVersion", "Legacy certificates require verified migration before access.");
    }
    return;
  }

  if (!plan) {
    this.invalidate(
      "internshipPlanCode",
      "A canonical internship plan is required.",
    );
  }

  if (
    !this.dashboardStudentId ||
    this.studentId !== this.dashboardStudentId
  ) {
    this.invalidate(
      "dashboardStudentId",
      "The permanent Intern ID must match the dashboard student ID.",
    );
  }

  if (
    this.eligibilityApprovalStatus === "approved" && !["revoked", "expired"].includes(this.status)
  ) {
    if (
      this.overallProgressPercentage !== 100 ||
      this.eligibilityEvidence?.overallProgressPercentage !== 100 ||
      this.eligibilityEvidence?.evidenceVersion !== 4
    ) {
      this.invalidate(
        "overallProgressPercentage",
        "Verified 100% internship progress is required.",
      );
    }

    if (
      !this.eligibilityApprovedBy ||
      !["Main Admin", "Super Admin"].includes(this.eligibilityApprovedByRole) ||
      !isPastDate(this.eligibilityApprovedAt, now)
    ) {
      this.invalidate(
        "eligibilityApprovedBy",
        "Authorized eligibility approval is required.",
      );
    }

    if (
      isValidDate(this.eligibilityApprovedAt) &&
      isValidDate(
        this.eligibilityEvidence?.eligibilityVerifiedAt,
      ) &&
      this.eligibilityApprovedAt.getTime() <
        this.eligibilityEvidence.eligibilityVerifiedAt.getTime()
    ) {
      this.invalidate(
        "eligibilityApprovedAt",
        "Approval must follow eligibility verification.",
      );
    }
  }

  if (
    this.eligibilityApprovalStatus === "rejected" &&
    (
      !this.eligibilityRejectedBy ||
      !isPastDate(this.eligibilityRejectedAt, now) ||
      this.eligibilityReviewNotes.trim().length < 10
    )
  ) {
    this.invalidate(
      "eligibilityReviewNotes",
      "Eligibility rejection requires an actor and reason.",
    );
  }

  const approvedWorkflowStatuses: CertificateWorkflowStatus[] =
    [
      "eligibility-approved",
      "form-submitted",
      "form-under-review",
      "correction-required",
      "form-verified",
      "awaiting-pdf",
      "pdf-verified",
      "issued",
    ];

  if (
    approvedWorkflowStatuses.includes(
      this.workflowStatus,
    ) &&
    this.eligibilityApprovalStatus !== "approved"
  ) {
    this.invalidate(
      "workflowStatus",
      "The certificate workflow requires eligibility approval.",
    );
  }

  if (
    this.workflowStatus === "eligibility-review" &&
    this.eligibilityApprovalStatus !== "pending"
  ) {
    this.invalidate(
      "eligibilityApprovalStatus",
      "Eligibility review requires pending approval.",
    );
  }

  if (
    this.workflowStatus === "eligibility-rejected" &&
    this.eligibilityApprovalStatus !== "rejected"
  ) {
    this.invalidate(
      "eligibilityApprovalStatus",
      "Rejected workflow requires rejected approval.",
    );
  }

  if (
    this.dashboardCertificateUnlocked
  ) {
    if (
      this.eligibilityApprovalStatus !== "approved" ||
      this.overallProgressPercentage !== 100 ||
      !this.dashboardCertificateUnlockedBy ||
      !isPastDate(
        this.dashboardCertificateUnlockedAt,
        now,
      ) ||
      this.status === "revoked" ||
      this.status === "expired"
    ) {
      this.invalidate(
        "dashboardCertificateUnlocked",
        "Certificate dashboard access requires verified eligibility approval.",
      );
    }

    if (
      isValidDate(this.eligibilityApprovedAt) &&
      isValidDate(
        this.dashboardCertificateUnlockedAt,
      ) &&
      this.dashboardCertificateUnlockedAt.getTime() <
        this.eligibilityApprovedAt.getTime()
    ) {
      this.invalidate(
        "dashboardCertificateUnlockedAt",
        "Dashboard unlock must follow approval.",
      );
    }
  }

  if (
    this.formStatus === "available" ||
    this.formStatus === "correction-required"
  ) {
    if (
      !this.dashboardCertificateUnlocked ||
      this.eligibilityApprovalStatus !== "approved"
    ) {
      this.invalidate(
        "formStatus",
        "The student certificate form is locked.",
      );
    }
  }

  const requiresForm = [
    "submitted",
    "under-review",
    "correction-required",
    "verified",
  ].includes(this.formStatus);

  if (requiresForm) {
    const form = this.studentForm;

    if (!form) {
      this.invalidate(
        "studentForm",
        "Student certificate application is required.",
      );
    } else {
      if (
        form.internId !== this.dashboardStudentId ||
        form.submittedByStudentId !== this.mainStudentId ||
        form.fullName !== this.studentName ||
        form.email !== this.email ||
        form.internshipDomain !== this.internship ||
        form.planCode !== this.internshipPlanCode ||
        form.durationDays !== this.internshipDurationDays
      ) {
        this.invalidate(
          "studentForm",
          "Certificate form does not match the verified student enrollment.",
        );
      }

      if (
        form.declarationAccepted !== true ||
        !isPastDate(form.submittedAt, now)
      ) {
        this.invalidate(
          "studentForm",
          "A valid student declaration and submission are required.",
        );
      }

      if (
        !isValidDate(this.formSubmittedAt) ||
        !isValidDate(form.submittedAt) ||
        this.formSubmittedAt.getTime() !==
          form.submittedAt.getTime()
      ) {
        this.invalidate(
          "formSubmittedAt",
          "Certificate form submission timestamps are inconsistent.",
        );
      }

      if (
        this.formRevision !== form.revision ||
        this.formRevision < 1
      ) {
        this.invalidate(
          "formRevision",
          "Certificate form revision is inconsistent.",
        );
      }

      if (
        isValidDate(form.submittedAt) &&
        isValidDate(
          this.dashboardCertificateUnlockedAt,
        ) &&
        form.submittedAt.getTime() <
          this.dashboardCertificateUnlockedAt.getTime()
      ) {
        this.invalidate(
          "studentForm",
          "The certificate form cannot be submitted before dashboard unlock.",
        );
      }
    }
  }

  if (this.formStatus === "correction-required") {
    if (
      this.correctionReason.trim().length < 10 ||
      !this.correctionRequestedBy ||
      !isPastDate(
        this.correctionRequestedAt,
        now,
      )
    ) {
      this.invalidate(
        "correctionReason",
        "Correction requests require an authorized reviewer and reason.",
      );
    }
  }

  if (this.formStatus === "verified") {
    if (
      !this.formVerifiedBy ||
      !this.formReviewedBy ||
      !isAuthorizedAdminRole(this.formReviewedByRole) ||
      !isPastDate(this.formReviewedAt, now) ||
      !isPastDate(this.formVerifiedAt, now) ||
      !isValidDate(this.formSubmittedAt)
    ) {
      this.invalidate(
        "formVerifiedAt",
        "Authorized form verification is required.",
      );
    }

    if (
      isValidDate(this.formVerifiedAt) &&
      isValidDate(this.formSubmittedAt) &&
      this.formVerifiedAt.getTime() <
        this.formSubmittedAt.getTime()
    ) {
      this.invalidate(
        "formVerifiedAt",
        "Form verification must follow submission.",
      );
    }

    if (
      isValidDate(this.formReviewedAt) &&
      isValidDate(this.formSubmittedAt) &&
      this.formReviewedAt.getTime() <
        this.formSubmittedAt.getTime()
    ) {
      this.invalidate(
        "formReviewedAt",
        "Form review must follow submission.",
      );
    }

    if (
      isValidDate(this.formReviewedAt) &&
      isValidDate(this.formVerifiedAt) &&
      this.formVerifiedAt.getTime() <
        this.formReviewedAt.getTime()
    ) {
      this.invalidate(
        "formVerifiedAt",
        "Form verification must follow review.",
      );
    }
  }

  const formWorkflowMap: Partial<
    Record<
      CertificateWorkflowStatus,
      CertificateFormStatus
    >
  > = {
    "eligibility-approved": "available",
    "form-submitted": "submitted",
    "form-under-review": "under-review",
    "correction-required": "correction-required",
    "form-verified": "verified",
    "awaiting-pdf": "verified",
    "pdf-verified": "verified",
    issued: "verified",
  };

  const expectedFormStatus =
    formWorkflowMap[this.workflowStatus];

  if (
    expectedFormStatus &&
    this.formStatus !== expectedFormStatus
  ) {
    this.invalidate(
      "formStatus",
      "Certificate form status does not match the workflow.",
    );
  }

  if (
    this.pdfStatus === "uploaded" ||
    this.pdfStatus === "verified"
  ) {
    if (
      this.formStatus !== "verified" ||
      !this.pdfStorageKey ||
      !SHA256_PATTERN.test(this.pdfSha256) ||
      !this.pdfFileName ||
      !isSafePdfName(this.pdfFileName) ||
      this.pdfContentType !== "application/pdf" ||
      !Number.isSafeInteger(this.pdfFileSize) ||
      this.pdfFileSize <= 0 ||
      this.pdfFileSize >
        CERTIFICATE_LIMITS.MAX_PDF_BYTES ||
      this.pdfVersion < 1 ||
      !this.pdfUploadedBy ||
      !isAuthorizedAdminRole(this.pdfUploadedByRole) ||
      !isPastDate(this.pdfUploadedAt, now)
    ) {
      this.invalidate(
        "pdfStorageKey",
        "A valid private certificate PDF and authorized upload are required.",
      );
    }

    if (
      isValidDate(this.pdfUploadedAt) &&
      isValidDate(this.formVerifiedAt) &&
      this.pdfUploadedAt.getTime() <
        this.formVerifiedAt.getTime()
    ) {
      this.invalidate(
        "pdfUploadedAt",
        "Certificate upload must follow form verification.",
      );
    }
  }

  if (this.status === "issued" || this.pdfGeneratedAt || this.pdfTemplateVersion || this.pdfFormRevision || this.pdfGenerationKey) {
    if (
      !isPastDate(this.pdfGeneratedAt, now) ||
      !isValidDate(this.formVerifiedAt) ||
      !isValidDate(this.pdfGeneratedAt) ||
      this.pdfGeneratedAt.getTime() < this.formVerifiedAt.getTime() ||
      !Number.isSafeInteger(this.pdfTemplateVersion) ||
      this.pdfTemplateVersion < 1 ||
      this.pdfFormRevision !== this.formRevision ||
      this.pdfFormRevision < 1 ||
      !SHA256_PATTERN.test(this.pdfGenerationKey || "") ||
      this.formStatus !== "verified" ||
      !["uploaded", "verified", "rejected"].includes(this.pdfStatus) ||
      (isValidDate(this.pdfUploadedAt) && this.pdfGeneratedAt.getTime() > this.pdfUploadedAt.getTime())
    ) {
      this.invalidate("pdfGeneratedAt", "Generated PDF evidence must match the verified form revision and template.");
    }
  }

  if (this.pdfStatus === "verified") {
    if (
      !this.pdfVerifiedBy ||
      !isPastDate(this.pdfVerifiedAt, now) ||
      this.pdfMalwareScanStatus !== "clean" ||
      !isPastDate(this.pdfMalwareScannedAt, now)
    ) {
      this.invalidate(
        "pdfVerifiedAt",
        "Verified PDF integrity and a clean malware scan are required.",
      );
    }

    if (
      isValidDate(this.pdfVerifiedAt) &&
      isValidDate(this.pdfUploadedAt) &&
      this.pdfVerifiedAt.getTime() <
        this.pdfUploadedAt.getTime()
    ) {
      this.invalidate(
        "pdfVerifiedAt",
        "PDF verification must follow upload.",
      );
    }

    if (
      isValidDate(this.pdfMalwareScannedAt) &&
      isValidDate(this.pdfUploadedAt) &&
      this.pdfMalwareScannedAt.getTime() <
        this.pdfUploadedAt.getTime()
    ) {
      this.invalidate(
        "pdfMalwareScannedAt",
        "The uploaded PDF must be scanned after upload.",
      );
    }

    if (
      isValidDate(this.pdfMalwareScannedAt) &&
      isValidDate(this.pdfVerifiedAt) &&
      this.pdfVerifiedAt.getTime() <
        this.pdfMalwareScannedAt.getTime()
    ) {
      this.invalidate(
        "pdfVerifiedAt",
        "PDF verification must follow the security scan.",
      );
    }
  }

  if (
    this.workflowStatus === "pdf-verified" &&
    this.pdfStatus !== "verified"
  ) {
    this.invalidate(
      "pdfStatus",
      "A verified PDF is required.",
    );
  }

  if (
    this.pdfStatus === "rejected" &&
    this.pdfVerificationReason.trim().length < 10
  ) {
    this.invalidate(
      "pdfVerificationReason",
      "PDF rejection requires a reason.",
    );
  }

  if (this.status === "issued") {
    if (
      this.workflowStatus !== "issued" ||
      this.eligibilityApprovalStatus !== "approved" ||
      this.formStatus !== "verified" ||
      this.pdfStatus !== "verified" ||
      this.overallProgressPercentage !== 100 ||
      !this.dashboardCertificateUnlocked
    ) {
      this.invalidate(
        "status",
        "Certificate issuance requires complete eligibility, verified form and verified PDF.",
      );
    }

    if (
      !isValidDate(this.issueDate) ||
      !isValidDate(this.pdfVerifiedAt) ||
      this.issueDate.getTime() <
        this.pdfVerifiedAt.getTime()
    ) {
      this.invalidate(
        "issueDate",
        "Certificate issuance must follow PDF verification.",
      );
    }

    if (
      isValidDate(this.pdfGeneratedAt) &&
      isValidDate(this.issueDate) &&
      this.pdfGeneratedAt.getTime() > this.issueDate.getTime()
    ) {
      this.invalidate("issueDate", "Certificate issuance cannot precede PDF generation.");
    }

    if (!Number.isSafeInteger(this.pdfVersion) || this.pdfVersion < 1) {
      this.invalidate("pdfVersion", "Issued certificates require a versioned PDF.");
    }

    if (this.pdfUrl) {
      this.invalidate(
        "pdfUrl",
        "New certificates must use private storage instead of permanent public PDF URLs.",
      );
    }
  }

  if (
    this.workflowStatus === "issued" &&
    this.status !== "issued"
  ) {
    this.invalidate(
      "workflowStatus",
      "Issued workflow requires issued certificate status.",
    );
  }

  if (
    this.workflowStatus === "revoked" &&
    this.status !== "revoked"
  ) {
    this.invalidate(
      "workflowStatus",
      "Revoked workflow requires revoked certificate status.",
    );
  }

  if (
    this.workflowStatus === "expired" &&
    this.status !== "expired"
  ) {
    this.invalidate(
      "workflowStatus",
      "Expired workflow requires expired certificate status.",
    );
  }

  if (this.studentDownloadEnabled) {
    if (
      this.status !== "issued" ||
      this.workflowStatus !== "issued" ||
      this.pdfStatus !== "verified" ||
      !this.dashboardCertificateUnlocked ||
      !isPastDate(
        this.studentDownloadEnabledAt,
        now,
      ) ||
      (
        isValidDate(this.expiryDate) &&
        this.expiryDate.getTime() <= now.getTime()
      )
    ) {
      this.invalidate(
        "studentDownloadEnabled",
        "Only a valid issued certificate can be downloaded.",
      );
    }
  }

  if (
    this.status === "revoked" ||
    this.status === "expired"
  ) {
    if (
      this.workflowStatus !== this.status ||
      this.dashboardCertificateUnlocked ||
      this.studentDownloadEnabled
    ) {
      this.invalidate(
        "workflowStatus",
        "Revoked or expired certificates must disable student access.",
      );
    }

    if (
      ["queued", "sending", "failed"].includes(
        this.emailStatus,
      )
    ) {
      this.invalidate(
        "emailStatus",
        "Pending delivery must be cancelled for invalid certificates.",
      );
    }
  }

  if (
    ["queued", "sending", "failed"].includes(
      this.emailStatus,
    )
  ) {
    if (
      this.status !== "issued" ||
      this.pdfStatus !== "verified" ||
      this.formStatus !== "verified" ||
      this.emailDeliveryKey !== `certificate:${this.certificateId}:pdf:${this.pdfVersion}` ||
      this.emailRecipient !== this.email ||
      !isPastDate(this.emailQueuedAt, now) ||
      (
        isValidDate(this.expiryDate) &&
        this.expiryDate.getTime() <= now.getTime()
      )
    ) {
      this.invalidate(
        "emailStatus",
        "Certificate delivery requires a valid issued certificate and verified recipient.",
      );
    }
  }

  if (this.emailStatus === "sending") {
    if (
      !this.emailLeaseId ||
      !isValidDate(this.emailLeaseExpiresAt) ||
      !isPastDate(this.emailLastAttemptAt, now) ||
      this.emailAttempts < 1
    ) {
      this.invalidate(
        "emailLeaseId",
        "Email delivery requires an active delivery claim.",
      );
    }
  }

  if (this.emailStatus === "sent") {
    if (
      !isPastDate(this.emailSentAt, now) ||
      !this.emailProviderMessageId ||
      this.emailDeliveryKey !== `certificate:${this.certificateId}:pdf:${this.pdfVersion}` ||
      this.emailRecipient !== this.email ||
      this.emailAttempts < 1
    ) {
      this.invalidate(
        "emailSentAt",
        "Successful email delivery requires provider acceptance evidence.",
      );
    }

    if (
      isValidDate(this.emailSentAt) &&
      isValidDate(this.issueDate) &&
      this.emailSentAt.getTime() <
        this.issueDate.getTime()
    ) {
      this.invalidate(
        "emailSentAt",
        "Certificate delivery cannot precede issuance.",
      );
    }
  }

  if (
    this.emailStatus !== "sending" &&
    (
      this.emailLeaseId ||
      this.emailLeaseExpiresAt
    )
  ) {
    this.invalidate(
      "emailLeaseId",
      "Only an active email delivery may hold a delivery lease.",
    );
  }

  if (
    this.emailStatus === "failed" &&
    (
      !this.emailLastError ||
      this.emailAttempts < 1
    )
  ) {
    this.invalidate(
      "emailLastError",
      "Failed email delivery requires failure evidence.",
    );
  }

  if (
    this.emailAttempts >=
      CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS &&
    this.emailNextRetryAt
  ) {
    this.invalidate(
      "emailNextRetryAt",
      "Certificate email retry limit reached.",
    );
  }
});

certificateSchema.pre("save", async function () {
  if (!this.$isValid("eligibilityEvidence")) throw new Error("Invalid certificate evidence.");
  await this.validate();
  if (this.isNew) {
    if (this.eligibilityPolicyVersion !== 3) {
      throw new Error(
        "New Student Operations certificates require policy version 3.",
      );
    }

    if (
      this.eligibilityPolicyVersion === 3 &&
      (
        this.status !== "pending" ||
        this.workflowStatus !== "eligibility-review" ||
        this.eligibilityApprovalStatus !== "pending" ||
        this.formStatus !== "locked" ||
        this.dashboardCertificateUnlocked ||
        this.studentDownloadEnabled ||
        this.pdfStatus !== "not-uploaded" ||
        this.emailStatus !== "not-sent"
      )
    ) {
      throw new Error(
        "New certificate records must begin with pending eligibility review.",
      );
    }

    return;
  }

  const Certificate = this.constructor as Model<
    CertificateDocument
  >;

  const previous = await Certificate.findById(
    this._id,
  )
    .select(
      "workflowStatus status eligibilityPolicyVersion mainStudentId studentId dashboardStudentId applicationId operationsStudentId internshipPlanCode internshipDurationDays internshipDurationMonths internshipStartedAt internshipEndsAt email internship pdfVersion formRevision emailAttempts",
    )
    .session(this.$session() ?? null)
    .lean()
    .exec();

  if (!previous) {
    throw new Error(
      "The existing certificate record is unavailable.",
    );
  }

  const previousPolicy =
    Number(previous.eligibilityPolicyVersion ?? 1);

  if (
    this.eligibilityPolicyVersion < previousPolicy
  ) {
    throw new Error(
      "Certificate policy version cannot be downgraded.",
    );
  }

  if (
    previousPolicy < 3 &&
    this.eligibilityPolicyVersion === 3
  ) {
    throw new Error(
      "Legacy certificates require a dedicated migration workflow.",
    );
  }

  if (previousPolicy === 3) {
    if (
      !canTransitionCertificateWorkflow(
        previous.workflowStatus as CertificateWorkflowStatus,
        this.workflowStatus,
      )
    ) {
      throw new Error(
        `Invalid certificate workflow transition: ${previous.workflowStatus} to ${this.workflowStatus}.`,
      );
    }

    const immutableEnrollmentFields = [
      "mainStudentId",
      "studentId",
      "dashboardStudentId",
      "applicationId",
      "operationsStudentId",
      "internshipPlanCode",
      "internshipDurationDays",
      "internshipDurationMonths",
      "internshipStartedAt",
      "internshipEndsAt",
      "internship",
      "email",
    ] as const;

    for (const field of immutableEnrollmentFields) {
      if (this.isModified(field)) {
        throw new Error(
          `Verified certificate enrollment field cannot be changed: ${field}.`,
        );
      }
    }

    if (
      this.formRevision <
      Number(previous.formRevision ?? 0)
    ) {
      throw new Error(
        "Certificate form revision cannot decrease.",
      );
    }

    if (
      this.pdfVersion <
      Number(previous.pdfVersion ?? 0)
    ) {
      throw new Error(
        "Certificate PDF version cannot decrease.",
      );
    }

    if (
      this.emailAttempts <
      Number(previous.emailAttempts ?? 0)
    ) {
      throw new Error(
        "Certificate email attempt count cannot decrease.",
      );
    }

    if (
      previous.status === "issued" ||
      previous.status === "revoked" ||
      previous.status === "expired"
    ) {
      const protectedIssuedFields = [
        "studentName",
        "studentForm",
        "formRevision",
        "formVerifiedAt",
        "formVerifiedBy",
        "eligibilityEvidence",
        "eligibilityApprovalStatus",
        "eligibilityApprovedAt",
        "eligibilityApprovedBy",
        "paymentRecordId",
        "paymentOrderId",
        "paymentTransactionId",
        "paymentAmount",
        "paymentAmountInPaise",
        "paymentCurrency",
        "overallProgressPercentage",
        "internshipCompletedAt",
        "issueDate",
        "expiryDate",
        "verificationToken",
        "verificationUrl",
        "pdfStorageKey",
        "pdfSha256",
        "pdfFileName",
        "pdfFileSize",
        "pdfContentType",
        "pdfVersion",
        "pdfGeneratedAt",
        "pdfTemplateVersion",
        "pdfFormRevision",
        "pdfGenerationKey",
        "pdfStatus",
        "pdfUploadedAt",
        "pdfVerifiedAt",
        "pdfMalwareScanStatus",
        "pdfMalwareScannedAt",
        "issuedById",
        "issuedByName",
        "issuedByRole",
      ] as const;

      for (const field of protectedIssuedFields) {
        if (this.isModified(field)) {
          throw new Error(
            `Issued certificate evidence cannot be modified: ${field}.`,
          );
        }
      }
    }
  }

  if (
    previous.status === "revoked" &&
    this.status !== "revoked"
  ) {
    throw new Error(
      "A revoked certificate cannot be restored directly.",
    );
  }

  if (
    previous.status === "expired" &&
    !["expired", "revoked"].includes(this.status)
  ) {
    throw new Error(
      "An expired certificate cannot be restored directly.",
    );
  }

  if (
    previous.status === "issued" &&
    this.status === "pending"
  ) {
    throw new Error(
      "An issued certificate cannot return to pending status.",
    );
  }
});

certificateSchema.pre("findOneAndUpdate", function () {
  throw new Error(
    "Certificate state changes require a fully selected document and validated save.",
  );
});

certificateSchema.pre("updateOne", function () {
  throw new Error(
    "Direct certificate updates are disabled. Use validated document save.",
  );
});

certificateSchema.pre("updateOne", { document: true, query: false }, function () {
  throw new Error("Direct certificate document updates are disabled.");
});

certificateSchema.pre("updateMany", function () {
  throw new Error(
    "Bulk certificate updates are disabled.",
  );
});

certificateSchema.pre("replaceOne", function () {
  throw new Error(
    "Direct certificate replacement is disabled.",
  );
});

certificateSchema.pre("findOneAndReplace", function () {
  throw new Error(
    "Direct certificate replacement is disabled.",
  );
});

certificateSchema.pre("insertMany", function () {
  throw new Error(
    "Bulk certificate creation is disabled. Use validated document creation.",
  );
});

certificateSchema.pre("deleteOne", function () {
  throw new Error(
    "Certificate records cannot be permanently deleted.",
  );
});

certificateSchema.pre(
  "deleteOne",
  {
    document: true,
    query: false,
  },
  function () {
    throw new Error(
      "Certificate records cannot be permanently deleted.",
    );
  },
);

certificateSchema.pre("deleteMany", function () {
  throw new Error(
    "Certificate records cannot be permanently deleted.",
  );
});

certificateSchema.pre("findOneAndDelete", function () {
  throw new Error(
    "Certificate records cannot be permanently deleted.",
  );
});

certificateSchema.pre("bulkWrite", function () {
  throw new Error("Bulk certificate mutations are disabled.");
});

export type CertificateDocument =
  InferSchemaType<typeof certificateSchema>;

export interface CertificateVerificationRecord {
  certificateId?: string;
  status?: CertificateStatus | string;
  workflowStatus?: CertificateWorkflowStatus | string;
  eligibilityPolicyVersion?: number;
  pdfStatus?: CertificatePdfStatus | string;
  issueDate?: Date | null;
  expiryDate?: Date | null;
  revokedAt?: Date | null;
}

export function getEffectiveCertificateStatus(
  certificate: CertificateVerificationRecord,
  now = new Date(),
): CertificateStatus {
  if (
    certificate.status === "revoked" ||
    certificate.revokedAt != null
  ) {
    return "revoked";
  }

  if (certificate.status === "expired") {
    return "expired";
  }

  if (
    certificate.status !== "issued" ||
    !isValidDate(now) ||
    !isPastDate(certificate.issueDate, now)
  ) {
    return "pending";
  }

  if (
    (certificate.eligibilityPolicyVersion !== 3 ||
    (
      certificate.workflowStatus !== "issued" ||
      certificate.pdfStatus !== "verified"
    ))
  ) {
    return "pending";
  }

  if (certificate.expiryDate != null) {
    if (!isValidDate(certificate.expiryDate)) {
      return "pending";
    }

    if (
      certificate.expiryDate.getTime() <=
      now.getTime()
    ) {
      return "expired";
    }
  }

  return "issued";
}

export function isCertificateValid(
  certificate: CertificateVerificationRecord,
  now = new Date(),
): boolean {
  return (
    isValidIdentifier(certificate.certificateId) &&
    getEffectiveCertificateStatus(
      certificate,
      now,
    ) === "issued"
  );
}

export interface CertificateDashboardAccessRecord
  extends CertificateVerificationRecord {
  mainStudentId?: string;
  dashboardStudentId?: string;
  eligibilityEvidence?: CertificateEligibilityEvidence | null;
  eligibilityApprovedByRole?: string;
  eligibilityApprovedBy?: string;
  eligibilityApprovedAt?: Date | null;
  eligibilityApprovalStatus?: string;
  overallProgressPercentage?: number;
  dashboardCertificateUnlocked?: boolean;
  dashboardCertificateUnlockedAt?: Date | null;
  formStatus?: string;
  studentDownloadEnabled?: boolean;
  pdfStorageKey?: string;
  pdfSha256?: string;
}

export function canAccessCertificateDashboard(
  certificate: CertificateDashboardAccessRecord,
  authenticatedMainStudentId: string,
  now = new Date(),
): boolean {
  return (
    certificate.eligibilityPolicyVersion === 3 &&
    isNonEmptyText(authenticatedMainStudentId) &&
    certificate.mainStudentId ===
      authenticatedMainStudentId &&
    isValidIdentifier(certificate.dashboardStudentId) &&
    certificate.eligibilityApprovalStatus ===
      "approved" &&
    certificate.overallProgressPercentage === 100 &&
    evaluateCertificateEligibility(certificate.eligibilityEvidence, now).eligible &&
    ["Main Admin", "Super Admin"].includes(certificate.eligibilityApprovedByRole ?? "") &&
    isNonEmptyText(certificate.eligibilityApprovedBy) &&
    isPastDate(certificate.eligibilityApprovedAt, now) &&
    isValidDate(certificate.dashboardCertificateUnlockedAt) &&
    certificate.dashboardCertificateUnlockedAt >= certificate.eligibilityApprovedAt &&
    certificate.dashboardCertificateUnlocked === true &&
    isPastDate(
      certificate.dashboardCertificateUnlockedAt,
      now,
    ) &&
    ["eligibility-approved", "form-submitted", "form-under-review", "correction-required", "form-verified", "awaiting-pdf", "pdf-verified", "issued"].includes(certificate.workflowStatus ?? "") &&
    !["revoked", "expired"].includes(
      getEffectiveCertificateStatus(certificate, now),
    )
  );
}

export interface CertificateLiveProgress {
  studentId: string;
  internId: string;
  planCode: CertificatePlanCode;
  durationDays: number;
  overallProgressPercentage: number;
  progressVerified: boolean;
  completionEligible: boolean;
  certificateEligible: boolean;
  durationCompleted: boolean;
  blockers: readonly string[];
}

export function canAccessCertificateWithLiveProgress(
  certificate: CertificateDashboardAccessRecord & { internshipPlanCode?: string; internshipDurationDays?: number },
  authenticatedMainStudentId: string,
  progress: CertificateLiveProgress | null | undefined,
  now = new Date(),
): boolean {
  const plan = getCertificatePlan(certificate.internshipPlanCode);
  return Boolean(
    plan && progress &&
    progress.studentId === authenticatedMainStudentId &&
    progress.internId === certificate.dashboardStudentId &&
    progress.planCode === plan.code &&
    progress.durationDays === plan.durationDays &&
    certificate.internshipDurationDays === plan.durationDays &&
    progress.overallProgressPercentage === 100 &&
    progress.progressVerified === true &&
    progress.completionEligible === true &&
    progress.certificateEligible === true &&
    progress.durationCompleted === true &&
    Array.isArray(progress.blockers) && progress.blockers.length === 0 &&
    canAccessCertificateDashboard(certificate, authenticatedMainStudentId, now)
  );
}

export function canSubmitCertificateForm(
  certificate: CertificateDashboardAccessRecord,
  authenticatedMainStudentId: string,
  now = new Date(),
): boolean {
  return (
    canAccessCertificateDashboard(
      certificate,
      authenticatedMainStudentId,
      now,
    ) &&
    certificate.status === "pending" &&
    (
      (
        certificate.workflowStatus ===
          "eligibility-approved" &&
        certificate.formStatus === "available"
      ) ||
      (
        certificate.workflowStatus ===
          "correction-required" &&
        certificate.formStatus ===
          "correction-required"
      )
    )
  );
}

export function canDownloadCertificate(
  certificate: CertificateDashboardAccessRecord,
  authenticatedMainStudentId: string,
  now = new Date(),
): boolean {
  return (
    canAccessCertificateDashboard(
      certificate,
      authenticatedMainStudentId,
      now,
    ) &&
    isCertificateValid(certificate, now) &&
    certificate.formStatus === "verified" &&
    certificate.pdfStatus === "verified" &&
    certificate.studentDownloadEnabled === true &&
    typeof certificate.pdfStorageKey === "string" &&
    certificate.pdfStorageKey.length > 0 &&
    isSafeStorageKey(certificate.pdfStorageKey) &&
    typeof certificate.pdfSha256 === "string" &&
    SHA256_PATTERN.test(certificate.pdfSha256)
  );
}

export interface CertificateEmailDeliveryRecord
  extends CertificateDashboardAccessRecord {
  email?: string;
  emailRecipient?: string;
  emailStatus?: string;
  emailAttempts?: number;
  emailNextRetryAt?: Date | null;
  emailDeliveryKey?: string;
  pdfVersion?: number;
  emailLeaseExpiresAt?: Date | null;
  formStatus?: string;
  pdfStorageKey?: string;
  pdfSha256?: string;
}

export function canSendCertificateEmail(
  certificate: CertificateEmailDeliveryRecord,
  now = new Date(),
): boolean {
  if (
    !isCertificateValid(certificate, now) ||
    !canAccessCertificateDashboard(certificate, certificate.mainStudentId ?? "", now) ||
    certificate.eligibilityPolicyVersion !== 3 ||
    certificate.formStatus !== "verified" ||
    certificate.pdfStatus !== "verified" ||
    !certificate.email ||
    !EMAIL_PATTERN.test(certificate.email) ||
    certificate.emailRecipient !== certificate.email ||
    !isNonEmptyText(certificate.emailDeliveryKey) ||
    !Number.isSafeInteger(certificate.pdfVersion) ||
    Number(certificate.pdfVersion) < 1 ||
    Number(certificate.pdfVersion) > 100 ||
    certificate.emailDeliveryKey !== `certificate:${certificate.certificateId}:pdf:${certificate.pdfVersion}` ||
    !certificate.pdfStorageKey ||
    !isSafeStorageKey(certificate.pdfStorageKey) ||
    !certificate.pdfSha256 ||
    !SHA256_PATTERN.test(certificate.pdfSha256) ||
    !isNonNegativeInteger(certificate.emailAttempts) ||
    Number(certificate.emailAttempts) >=
      CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS
  ) {
    return false;
  }

  if (
    !["queued", "failed"].includes(
      certificate.emailStatus ?? "",
    )
  ) {
    return false;
  }

  if (
    certificate.emailLeaseExpiresAt != null &&
    (
      !isValidDate(certificate.emailLeaseExpiresAt) ||
      certificate.emailLeaseExpiresAt.getTime() >
        now.getTime()
    )
  ) {
    return false;
  }

  if (certificate.emailStatus === "failed" &&
      (Number(certificate.emailAttempts) < 1 || certificate.emailNextRetryAt == null)) {
    return false;
  }

  if (certificate.emailNextRetryAt != null) {
    if (
      !isValidDate(certificate.emailNextRetryAt) ||
      certificate.emailNextRetryAt.getTime() >
        now.getTime()
    ) {
      return false;
    }
  }

  return true;
}

export function getCertificateEmailRetryDate(
  attempts: number,
  now = new Date(),
): Date | null {
  if (
    !isValidDate(now) ||
    !Number.isSafeInteger(attempts) ||
    attempts < 1 ||
    attempts >=
      CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS
  ) {
    return null;
  }

  const delay = Math.min(
    CERTIFICATE_LIMITS.EMAIL_RETRY_BASE_MS *
      Math.pow(2, attempts - 1),
    CERTIFICATE_LIMITS.EMAIL_RETRY_MAX_MS,
  );

  const retryAt = new Date(now.getTime() + delay);
  return isValidDate(retryAt) ? retryAt : null;
}

export function getCertificateEmailDeliveryKey(
  certificateId: string,
  pdfVersion: number,
): string {
  if (
    !isValidIdentifier(certificateId) ||
    certificateId.length > 100 ||
    !Number.isSafeInteger(pdfVersion) ||
    pdfVersion < 1 ||
    pdfVersion > 100
  ) {
    throw new Error(
      "Invalid certificate email delivery identity.",
    );
  }

  return `certificate:${certificateId}:pdf:${pdfVersion}`;
}

export interface CertificateAuditInput {
  action: CertificateAuditAction;
  actorId: string;
  actorName?: string;
  actorRole: string;
  reason?: string;
  metadata?: unknown;
  occurredAt?: Date;
}

export function appendCertificateAudit(
  history: readonly CertificateAuditInput[],
  event: CertificateAuditInput,
): CertificateAuditInput[] {
  if (
    !CERTIFICATE_AUDIT_ACTIONS.includes(event.action) ||
    !isNonEmptyText(event.actorId) ||
    !isNonEmptyText(event.actorRole) ||
    event.actorId.length > 150 ||
    event.actorRole.length > 100 ||
    (
      event.actorName !== undefined &&
      (
        !isSafeText(event.actorName) ||
        event.actorName.length > 150
      )
    ) ||
    (
      event.reason !== undefined &&
      (
        !isSafeText(event.reason) ||
        event.reason.length > 1000
      )
    ) ||
    !validateMetadata(event.metadata)
  ) {
    throw new Error(
      "Invalid certificate audit event.",
    );
  }

  const occurredAt =
    event.occurredAt ?? new Date();

  if (!isPastDate(occurredAt)) {
    throw new Error(
      "Invalid certificate audit timestamp.",
    );
  }

  return [
    ...history,
    {
      ...event,
      occurredAt,
    },
  ].slice(
    -CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES,
  );
}

export interface PublicCertificateRecord
  extends CertificateVerificationRecord {
  studentName?: string;
  internship?: string;
  course?: string;
  internshipPlan?: string;
  internshipPlanCode?: string;
  internshipDurationDays?: number;
}

export function serializePublicCertificate(
  certificate: PublicCertificateRecord,
  now = new Date(),
) {
  const status = getEffectiveCertificateStatus(
    certificate,
    now,
  );

  const valid = isCertificateValid(
    certificate,
    now,
  );

  return {
    certificateId:
      certificate.certificateId ?? "",

    studentName:
      valid ? certificate.studentName ?? "" : "",

    internship:
      valid ? certificate.internship ?? "" : "",

    course:
      valid ? certificate.course ?? "" : "",

    internshipPlan:
      valid ? certificate.internshipPlan ?? "" : "",

    internshipPlanCode:
      valid
        ? normalizeCertificatePlanCode(
            certificate.internshipPlanCode ||
              certificate.internshipPlan,
          )
        : "",

    internshipDurationDays:
      valid
        ? certificate.internshipDurationDays ?? 0
        : 0,

    issueDate:
      valid && isValidDate(certificate.issueDate)
        ? certificate.issueDate.toISOString()
        : null,

    expiryDate:
      valid && isValidDate(certificate.expiryDate)
        ? certificate.expiryDate.toISOString()
        : null,

    status,

    valid,
  };
}

export interface StudentCertificateViewRecord
  extends CertificateDashboardAccessRecord {
  studentName?: string;
  email?: string;
  internship?: string;
  internshipPlan?: string;
  internshipPlanCode?: string;
  internshipDurationDays?: number;
  internshipStartedAt?: Date | null;
  internshipEndsAt?: Date | null;
  eligibilityApprovedAt?: Date | null;
  formSubmittedAt?: Date | null;
  formVerifiedAt?: Date | null;
  correctionReason?: string;
  emailStatus?: string;
  emailSentAt?: Date | null;
  verificationUrl?: string;
  studentForm?: {
    certificateName?: string;
    institutionName?: string;
    qualification?: string;
    studentNote?: string;
    revision?: number;
  } | null;
}

function toIso(value: unknown): string | null {
  return isValidDate(value)
    ? value.toISOString()
    : null;
}

export function serializeStudentCertificate(
  certificate: StudentCertificateViewRecord,
  authenticatedMainStudentId: string,
  now = new Date(),
) {
  if (
    !authenticatedMainStudentId ||
    certificate.mainStudentId !==
      authenticatedMainStudentId
  ) {
    throw new Error(
      "Certificate access is not authorized.",
    );
  }

  const unlocked = canAccessCertificateDashboard(
    certificate,
    authenticatedMainStudentId,
    now,
  );

  const canSubmit = canSubmitCertificateForm(
    certificate,
    authenticatedMainStudentId,
    now,
  );

  const canDownload = canDownloadCertificate(
    certificate,
    authenticatedMainStudentId,
    now,
  );

  const status = getEffectiveCertificateStatus(
    certificate,
    now,
  );

  return {
    certificateId:
      status === "issued"
        ? certificate.certificateId ?? ""
        : "",

    internId:
      certificate.dashboardStudentId ?? "",

    studentName:
      certificate.studentName ?? "",

    email:
      certificate.email ?? "",

    internship:
      certificate.internship ?? "",

    internshipPlan:
      certificate.internshipPlan ?? "",

    internshipPlanCode:
      normalizeCertificatePlanCode(
        certificate.internshipPlanCode ||
          certificate.internshipPlan,
      ),

    internshipDurationDays:
      certificate.internshipDurationDays ?? 0,

    internshipStartedAt:
      toIso(certificate.internshipStartedAt),

    internshipEndsAt:
      toIso(certificate.internshipEndsAt),

    overallProgressPercentage:
      certificate.overallProgressPercentage ?? 0,

    eligibilityApprovalStatus:
      certificate.eligibilityApprovalStatus ??
      "pending",

    eligibilityApprovedAt:
      toIso(certificate.eligibilityApprovedAt),

    workflowStatus:
      certificate.workflowStatus ??
      "eligibility-review",

    status,

    dashboardCertificateUnlocked:
      unlocked,

    dashboardCertificateUnlockedAt:
      unlocked
        ? toIso(
            certificate.dashboardCertificateUnlockedAt,
          )
        : null,

    formStatus:
      unlocked
        ? certificate.formStatus ?? "locked"
        : "locked",

    formSubmittedAt:
      unlocked
        ? toIso(certificate.formSubmittedAt)
        : null,

    formVerifiedAt:
      unlocked
        ? toIso(certificate.formVerifiedAt)
        : null,

    correctionReason:
      unlocked &&
      certificate.formStatus === "correction-required"
        ? certificate.correctionReason ?? ""
        : "",

    form:
      unlocked && certificate.studentForm
        ? {
            certificateName:
              certificate.studentForm.certificateName ??
              "",

            institutionName:
              certificate.studentForm.institutionName ??
              "",

            qualification:
              certificate.studentForm.qualification ??
              "",

            studentNote:
              certificate.studentForm.studentNote ??
              "",

            revision:
              certificate.studentForm.revision ?? 0,
          }
        : null,

    issueDate:
      status === "issued"
        ? toIso(certificate.issueDate)
        : null,

    expiryDate:
      status === "issued"
        ? toIso(certificate.expiryDate)
        : null,

    verificationUrl:
      status === "issued" && unlocked
        ? certificate.verificationUrl ?? ""
        : "",

    emailStatus:
      unlocked
        ? certificate.emailStatus ?? "not-sent"
        : "not-sent",

    emailSentAt:
      unlocked
        ? toIso(certificate.emailSentAt)
        : null,

    canSubmitForm:
      canSubmit,

    canDownloadCertificate:
      canDownload,
  };
}

export const CERTIFICATE_VALIDATION_SELECT = [
  "+verificationToken",
  "+pdfUrl",
  "+auditTrail",
  "+metadata",
  "+pdfStorageKey",
  "+pdfSha256",
  "+pdfGenerationKey",
  "+eligibilityEvidence",
  "+paymentRecordId",
  "+paymentOrderId",
  "+paymentTransactionId",
  "+studentForm",
  "+eligibilityReviewNotes",
  "+formReviewNotes",
  "+emailDeliveryHistory",
  "+emailProviderMessageId",
  "+emailDeliveryKey",
  "+emailLastError",
  "+emailLeaseId",
  "+emailLeaseExpiresAt",
  "+syncErrorCode",
].join(" ");

const modelRegistry = new WeakMap<
  Connection,
  Model<CertificateDocument>
>();

export async function getCertificateModel(): Promise<
  Model<CertificateDocument>
> {
  const connection = await connectStudentDB();

  if (
    connection.readyState !== 1 ||
    !connection.db
  ) {
    throw new Error(
      "Student Operations database is unavailable.",
    );
  }

  const cached = modelRegistry.get(connection);

  if (cached) {
    return cached;
  }

  const existing =
    connection.models.Certificate as
      | Model<CertificateDocument>
      | undefined;

  if (existing) {
    if (
      !existing.schema.path("workflowStatus") ||
      !existing.schema.path("studentForm") ||
      !existing.schema.path("emailDeliveryKey") ||
      !existing.schema.path("pdfGenerationKey") ||
      !existing.schema.path("eligibilityEvidence.weeklyAssessmentResultMode") ||
      !existing.schema.path("eligibilityEvidence.totalCompletedWeeklyAssessments")
    ) {
      throw new Error(
        "Certificate model schema is outdated. Restart the application before continuing.",
      );
    }

    modelRegistry.set(
      connection,
      existing,
    );

    return existing;
  }

  const model =
    connection.model<CertificateDocument>(
      "Certificate",
      certificateSchema,
      "certificates",
    );

  modelRegistry.set(
    connection,
    model,
  );

  return model;
}

export default getCertificateModel;