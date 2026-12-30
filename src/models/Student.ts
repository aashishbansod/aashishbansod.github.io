import mongoose, {
  Schema,
  type InferSchemaType,
  type Model,
} from "mongoose";
export type StudentInternshipPlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";
export const STUDENT_INTERNSHIP_PLANS = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    legacyName: "1 month",
    name: "1 Month",
    months: 1,
    days: 30,
    maximumWeekNumber: 4,
    amount: 499,
    amountInPaise: 49900,
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    legacyName: "3 months",
    name: "3 Months",
    months: 3,
    days: 90,
    maximumWeekNumber: 12,
    amount: 999,
    amountInPaise: 99900,
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    legacyName: "6 months",
    name: "6 Months",
    months: 6,
    days: 180,
    maximumWeekNumber: 25,
    amount: 1699,
    amountInPaise: 169900,
  },
} as const;
export const STUDENT_FLOW_LIMITS = Object.freeze({
  ASSESSMENT_CREDENTIALS_MS: 72 * 60 * 60 * 1000,
  INITIAL_CREDENTIALS_MS: 72 * 60 * 60 * 1000,
  PLAN_SELECTION_MS: 72 * 60 * 60 * 1000,
  PAYMENT_CHECKOUT_MS: 10 * 60 * 1000,
  DAY_MS: 24 * 60 * 60 * 1000,
  MAX_LOGIN_ATTEMPTS: 5,
  LOGIN_LOCK_MS: 30 * 60 * 1000,
});
export function normalizeStudentInternshipPlan(
  value: unknown,
): StudentInternshipPlanCode | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  switch (normalized) {
    case "ONE_MONTH":
    case "1_MONTH":
    case "1_MONTHS":
      return "ONE_MONTH";
    case "THREE_MONTHS":
    case "3_MONTH":
    case "3_MONTHS":
      return "THREE_MONTHS";
    case "SIX_MONTHS":
    case "6_MONTH":
    case "6_MONTHS":
      return "SIX_MONTHS";
    default:
      return null;
  }
}
export function getStudentInternshipPlan(value: unknown) {
  const code = normalizeStudentInternshipPlan(value);
  return code ? STUDENT_INTERNSHIP_PLANS[code] : null;
}
const nullableDate = {
  type: Date,
  default: null,
} as const;
const booleanField = {
  type: Boolean,
  default: false,
} as const;
const indexedBoolean = {
  type: Boolean,
  default: false,
  index: true,
} as const;
const trueBoolean = {
  type: Boolean,
  default: true,
} as const;
const percentageField = {
  type: Number,
  default: 0,
  min: 0,
  max: 100,
  validate: {
    validator: Number.isFinite,
    message: "Percentage must be a finite number.",
  },
} as const;
const nullableScore = {
  type: Number,
  default: null,
  min: 0,
  max: 100,
} as const;
function textField(maxlength = 200) {
  return {
    type: String,
    trim: true,
    default: "",
    maxlength,
  } as const;
}
function requiredText(maxlength: number, minlength = 1) {
  return {
    type: String,
    required: true,
    trim: true,
    minlength,
    maxlength,
  } as const;
}
function integerField(
  defaultValue = 0,
  maximum = Number.MAX_SAFE_INTEGER,
) {
  return {
    type: Number,
    default: defaultValue,
    min: 0,
    max: maximum,
    validate: {
      validator: Number.isSafeInteger,
      message: "Value must be a non-negative whole number.",
    },
  } as const;
}
function optionalIdentifier(maxlength = 60) {
  return {
    type: String,
    trim: true,
    uppercase: true,
    maxlength,
    set: (value: unknown) => {
      if (typeof value !== "string") return value;
      return value.trim().toUpperCase() || undefined;
    },
  } as const;
}
function adminReference() {
  return {
    type: Schema.Types.ObjectId,
    ref: "Admin",
    default: null,
  } as const;
}
function secureHashField() {
  return {
    type: String,
    default: "",
    select: false,
    maxlength: 255,
  } as const;
}
function isValidWebUrl(value: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
function urlField(maxlength = 1000) {
  return {
    type: String,
    trim: true,
    default: "",
    maxlength,
    validate: {
      validator: isValidWebUrl,
      message: "Enter a valid HTTP or HTTPS URL.",
    },
  } as const;
}
function removePrivateFields(
  _document: unknown,
  result: object,
) {
  Reflect.deleteProperty(result, "loginPasswordHash");
  Reflect.deleteProperty(result, "dashboardPasswordHash");
  Reflect.deleteProperty(result, "razorpaySignature");
  return result;
}
const StudentSchema = new Schema(
  {
    flowVersion: { type: Number, enum: [1, 2], default: undefined, immutable: true },
    applicantId: optionalIdentifier(60),
    applicationDomain: textField(150),
    selectionAssessmentDomain: textField(150),
    selectionAssessmentId: { type: Schema.Types.ObjectId, ref: "Assessment", default: null },
    selectionAttemptId: { type: Schema.Types.ObjectId, default: null },
    enrollmentId: { type: Schema.Types.ObjectId, default: null },
    assessmentCurriculum: { type: String, enum: ["five-day"], default: undefined },
    projectCurriculum: { type: String, enum: ["single-final-v1", "domain-curriculum-v2"], default: undefined },
    enrolledDomain: textField(150),
    applicantSessionVersion: integerField(),
    applicationId: optionalIdentifier(50),
    fullName: {
      ...requiredText(120, 2),
      set: (value: unknown) =>
        typeof value === "string"
          ? value.trim().replace(/\s+/g, " ")
          : value,
    },
    email: {
      type: String,
      required: [true, "Email is required."],
      trim: true,
      lowercase: true,
      maxlength: 254,
      unique: true,
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        "Enter a valid email address.",
      ],
    },
    emailVerified: indexedBoolean,
    emailVerifiedAt: nullableDate,
    phone: {
      type: String,
      required: [true, "Phone number is required."],
      trim: true,
      maxlength: 20,
      set: (value: unknown) =>
        typeof value === "string"
          ? value.trim().replace(/[\s()-]/g, "")
          : value,
      match: [
        /^\+?[0-9]{7,15}$/,
        "Enter a valid phone number.",
      ],
    },
    dateOfBirth: {
      ...nullableDate,
      validate: {
        validator: (value: Date | null) =>
          value === null ||
          (Number.isFinite(value.getTime()) &&
            value.getTime() <= Date.now()),
        message: "Date of birth cannot be in the future.",
      },
    },
    gender: {
      type: String,
      enum: [
        "male",
        "female",
        "other",
        "prefer-not-to-say",
      ],
      default: "prefer-not-to-say",
    },
    fatherName: textField(120),
    motherName: textField(120),
    parentGuardianName: textField(120),
    parentGuardianPhone: textField(20),
    emergencyContact: textField(30),
    address: textField(500),
    city: textField(100),
    state: textField(100),
    pincode: textField(10),
    collegeName: requiredText(200),
    university: requiredText(200),
    course: requiredText(120),
    branchStream: requiredText(120),
    year: textField(50),
    semester: textField(50),
    cgpa: textField(20),
    backlogStatus: {
      type: String,
      enum: [
        "none",
        "active",
        "cleared",
        "not-disclosed",
      ],
      default: "not-disclosed",
    },
    linkedinUrl: urlField(500),
    githubUrl: urlField(500),
    portfolioUrl: urlField(500),
    resumeUrl: urlField(),
    collegeIdUrl: urlField(),
    photoUrl: urlField(),
    isActive: trueBoolean,
    studentId: optionalIdentifier(50),
    loginPasswordHash: secureHashField(),
    credentialsGenerated: indexedBoolean,
    credentialsGeneratedAt: nullableDate,
    credentialsExpiresAt: nullableDate,
    loginEnabled: indexedBoolean,
    loginEnabledAt: nullableDate,
    lastLoginAt: nullableDate,
    loginAttempts: integerField(),
    accountLocked: indexedBoolean,
    lockedUntil: nullableDate,
    passwordChangedAt: nullableDate,
    mustChangePassword: trueBoolean,
    journeyStartedAt: nullableDate,
    journeyExpiresAt: nullableDate,
    journeyExpired: indexedBoolean,
    applicationStatus: {
      type: String,
      enum: [
        "draft",
        "submitted",
        "pending",
        "approved",
        "rejected",
        "expired",
      ],
      default: "draft",
      index: true,
    },
    submittedAt: nullableDate,
    batchName: textField(120),
    batchDate: nullableDate,
    adminApprovalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    adminApprovedBy: adminReference(),
    adminApprovedAt: nullableDate,
    adminReviewedAt: nullableDate,
    adminRejectionReason: textField(1000),
    applicationApprovalEmailSent: booleanField,
    applicationApprovalEmailSentAt: nullableDate,
    assessmentStatus: {
      type: String,
      enum: [
        "not-started",
        "scheduled",
        "in-progress",
        "submitted",
        "evaluated",
        "passed",
        "failed",
      ],
      default: "not-started",
      index: true,
    },
    assessmentScore: {
      ...nullableScore,
      max: 90,
      validate: { validator: (value: number | null) => value === null || Number.isSafeInteger(value), message: "Assessment score must be a whole number out of 90." },
    },
    assessmentPassingScore: {
      type: Number,
      default: 36,
      min: 1,
      max: 90,
      validate: { validator: Number.isSafeInteger, message: "Invalid passing marks." },
    },
    assessmentAttemptCount: integerField(),
    assessmentStartedAt: nullableDate,
    assessmentSubmittedAt: nullableDate,
    assessmentEvaluatedAt: nullableDate,
    resultDeclaredAt: nullableDate,
    resultVisibleAt: nullableDate,
    resultStatus: {
      type: String,
      enum: ["pending", "passed", "failed"],
      default: "pending",
      index: true,
    },
    internshipApplicationAllowed: indexedBoolean,
    internshipTrack: textField(150),
    internshipId: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
      maxlength: 24,
      validate: {
        validator: (value: string) => value === "" || /^[a-f0-9]{24}$/.test(value),
        message: "Invalid internship reference.",
      },
    },
    skills: {
      type: [String],
      default: [],
      set: (value: unknown) => {
        if (!Array.isArray(value)) return value;
        return [
          ...new Set(
            value
              .filter(
                (skill): skill is string =>
                  typeof skill === "string",
              )
              .map((skill) => skill.trim().slice(0, 100))
              .filter(Boolean),
          ),
        ].slice(0, 100);
      },
      validate: {
        validator: (value: string[]) => value.length <= 100,
        message: "A maximum of 100 skills is allowed.",
      },
    },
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
      ],
      default: "",
      trim: true,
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
    internshipDurationMonths: integerField(0, 120),
    internshipDurationDays: integerField(0, 366),
    internshipSelectionAt: nullableDate,
    internshipSelectionWindowStartedAt: nullableDate,
    internshipSelectionDeadlineAt: nullableDate,
    internshipSelectionExpiredAt: nullableDate,
    internshipSelectionWindowExpired: indexedBoolean,
    internshipStatus: {
      type: String,
      enum: [
        "locked",
        "available",
        "selected",
        "payment-pending",
        "payment-completed",
        "approved",
        "rejected",
        "active",
        "completed",
        "expired",
      ],
      default: "locked",
      index: true,
    },
    startPreference: textField(100),
    internshipStartedAt: nullableDate,
    internshipEndsAt: nullableDate,
    internshipActivatedAt: nullableDate,
    internshipApprovedBy: adminReference(),
    internshipCompletedAt: nullableDate,
    paymentStatus: {
      type: String,
      enum: [
        "unpaid",
        "pending",
        "paid",
        "failed",
        "refunded",
      ],
      default: "unpaid",
      index: true,
    },
    paymentAmount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: (value: number) =>
          Number.isFinite(value) &&
          Number.isSafeInteger(value * 100),
        message: "Invalid payment amount.",
      },
    },
    paymentCurrency: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 3,
      default: "INR",
      match: /^[A-Z]{3}$/,
    },
    razorpayOrderId: textField(120),
    razorpayPaymentId: textField(120),
    paymentAttemptGroupId: {
      ...textField(120),
    },
    checkoutLifecycleStatus: {
      type: String,
      enum: ["none", "created", "pending", "cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"],
      default: "none",
    },
    checkoutRevision: integerField(),
    internshipPlanRevision: integerField(),
    internshipPlanChangedAt: nullableDate,
    checkoutGatewayCheckedAt: nullableDate,
    checkoutRetryAuthorizedAt: nullableDate,
    checkoutRetryAuthorizedRevision: {
      ...integerField(),
      default: null,
      validate: {
        validator: (value: number | null) => value === null || Number.isSafeInteger(value),
        message: "Value must be a non-negative whole number.",
      },
    },
    paymentReviewQueuedAt: nullableDate,
    paymentReconciliationReason: textField(500),
    checkoutClosedAt: nullableDate,
    checkoutCloseReason: textField(120),
    paymentReconciliationRequired: booleanField,
    paymentRefundAmount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: (value: number) => Number.isFinite(value) && Number.isSafeInteger(Math.round(value * 100)) && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001,
        message: "Invalid refund amount.",
      },
    },
    paymentGatewayOrderStatus: textField(40),
    paymentGatewayPaymentStatus: textField(40),
    initialCredentialsRevokedAt: nullableDate,
    razorpayCheckoutCreatedAt: nullableDate,
    razorpayCheckoutExpiresAt: nullableDate,
    paymentExpiredAt: nullableDate,
    paymentVerificationSource: {
      type: String,
      enum: [
        "",
        "razorpay_checkout",
        "razorpay_webhook",
        "admin_reconciliation",
        "legacy",
      ],
      default: "",
    },
    razorpaySignature: {
      type: String,
      trim: true,
      default: "",
      select: false,
      maxlength: 512,
    },
    paymentCompletedAt: nullableDate,
    paymentVerifiedAt: nullableDate,
    paymentFailedAt: nullableDate,
    paymentRefundedAt: nullableDate,
    receiptEmailSent: booleanField,
    receiptEmailSentAt: nullableDate,
    studentOpsApprovalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    studentOpsApprovedBy: adminReference(),
    studentOpsApprovedAt: nullableDate,
    studentOpsRejectionReason: textField(1000),
    studentOpsReviewedAt: nullableDate,
    studentOpsStatus: {
      type: String,
      enum: [
        "not-ready",
        "payment-pending",
        "pending-review",
        "approved",
        "active",
        "suspended",
        "completed",
        "expired",
      ],
      default: "not-ready",
      index: true,
    },
    studentOpsActivatedAt: nullableDate,
    studentOpsSuspendedAt: nullableDate,
    studentOpsSuspensionReason: textField(1000),
    studentOpsCompletedAt: nullableDate,
    dashboardSessionVersion: {
      ...integerField(),
      default: undefined,
    },
    dashboardStudentId: optionalIdentifier(60),
    dashboardPasswordHash: secureHashField(),
    dashboardCredentialsGenerated: indexedBoolean,
    dashboardCredentialsGeneratedAt: nullableDate,
    dashboardCredentialsExpiresAt: nullableDate,
    dashboardCredentialsRegeneratedAt: nullableDate,
    dashboardCredentialsRegeneratedBy: adminReference(),
    dashboardCredentialsRegenerationReason: textField(500),
    dashboardCredentialsRegenerationCount: integerField(),
    dashboardLoginEnabled: indexedBoolean,
    dashboardLoginEnabledAt: nullableDate,
    dashboardLastLoginAt: nullableDate,
    dashboardPasswordChangedAt: nullableDate,
    dashboardMustChangePassword: trueBoolean,
    dashboardLoginAttempts: integerField(),
    dashboardAccountLocked: indexedBoolean,
    dashboardLockedUntil: nullableDate,
    dashboardStatus: {
      type: String,
      enum: [
        "locked",
        "pending",
        "active",
        "suspended",
        "completed",
      ],
      default: "locked",
      index: true,
    },
    dashboardActivatedAt: nullableDate,
    dashboardDeactivatedAt: nullableDate,
    dashboardDeactivationReason: textField(1000),
    dashboardCredentialDispatch: { type: String, enum: ["pending", "accepted", "failed", "uncertain"] },
    dashboardCredentialsEmailSent: booleanField,
    dashboardCredentialsEmailSentAt: nullableDate,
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
    currentLearningDay: integerField(),
    totalLearningDays: integerField(),
    dailyCodingProblemsCompleted: integerField(),
    dailyTasksCompleted: integerField(),
    completedLearningDays: integerField(),
    taskCompletionPercentage: percentageField,
    currentTaskId: textField(100),
    lastTaskAssignedAt: nullableDate,
    lastTaskSubmittedAt: nullableDate,
    totalTasksAssigned: integerField(),
    totalTasksSubmitted: integerField(),
    totalTasksApproved: integerField(),
    attendanceDaysPresent: integerField(),
    attendanceDaysAbsent: integerField(),
    lastAttendanceAt: nullableDate,
    projectFolderReference: textField(500),
    currentProjectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      default: null,
    },
    currentProjectName: textField(200),
    projectStartedAt: nullableDate,
    projectCompletedAt: nullableDate,
    projectSubmittedAt: nullableDate,
    projectReviewedAt: nullableDate,
    projectReviewNotes: textField(2000),
    weeklyAssessmentSubmittedAt: nullableDate,
    saturdayAssessmentSubmittedAt: nullableDate,
    lastWeeklyAssessmentAt: nullableDate,
    lastSaturdayAssessmentAt: nullableDate,
    weeklyAssessmentCount: integerField(),
    projectStatus: {
      type: String,
      enum: [
        "not-started",
        "in-progress",
        "submitted",
        "under-review",
        "completed",
        "rejected",
      ],
      default: "not-started",
      index: true,
    },
    projectCompletionPercentage: percentageField,
    learningProgressPercentage: percentageField,
    attendancePercentage: percentageField,
    weeklyAssessmentStatus: {
      type: String,
      enum: [
        "locked",
        "available",
        "in-progress",
        "submitted",
        "completed",
        "missed",
        "passed",
        "failed",
      ],
      default: "locked",
    },
    saturdayAssessmentStatus: {
      type: String,
      enum: [
        "locked",
        "available",
        "in-progress",
        "submitted",
        "completed",
        "missed",
        "passed",
        "failed",
      ],
      default: "locked",
    },
    weeklyAssessmentScore: nullableScore,
    saturdayAssessmentScore: nullableScore,
    certificateStatus: {
      type: String,
      enum: [
        "not-eligible",
        "eligible",
        "generated",
        "verified",
      ],
      default: "not-eligible",
      index: true,
    },
    certificateId: textField(100),
    certificateGeneratedAt: nullableDate,
    whatsappJoined: booleanField,
    lastNotificationAt: nullableDate,
    consentTerms: booleanField,
    consentPrivacy: booleanField,
    consentDeclaration: booleanField,
    consentUpdates: booleanField,
    consentAcceptedAt: nullableDate,
    notes: textField(3000),
    approvedAt: nullableDate,
    operationsSyncStatus: {
      type: String,
      enum: [
        "not-required",
        "pending",
        "synced",
        "failed",
      ],
      default: "not-required",
      index: true,
    },
    operationsStudentRef: textField(100),
    operationsLastSyncedAt: nullableDate,
    operationsSyncError: textField(500),
  },
  {
    timestamps: true,
    collection: "students",
    strict: true,
    strictQuery: true,
    versionKey: false,
    minimize: true,
    autoIndex: process.env.NODE_ENV !== "production",
    toJSON: {
      transform: removePrivateFields,
    },
    toObject: {
      transform: removePrivateFields,
    },
  },
);
StudentSchema.index(
  { applicationId: 1 },
  { unique: true, sparse: true },
);
StudentSchema.index(
  { studentId: 1 },
  { unique: true, sparse: true },
);
StudentSchema.index(
  { dashboardStudentId: 1 },
  { unique: true, sparse: true },
);
StudentSchema.index(
  { razorpayOrderId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      razorpayOrderId: { $gt: "" },
    },
  },
);
StudentSchema.index(
  { razorpayPaymentId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      razorpayPaymentId: { $gt: "" },
    },
  },
);
StudentSchema.index(
  { certificateId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      certificateId: { $gt: "" },
    },
  },
);
StudentSchema.index({
  applicationStatus: 1,
  createdAt: -1,
});
StudentSchema.index({
  adminApprovalStatus: 1,
  createdAt: -1,
});
StudentSchema.index({
  adminApprovalStatus: 1,
  assessmentStatus: 1,
});
StudentSchema.index({
  assessmentStatus: 1,
  resultStatus: 1,
});
StudentSchema.index({
  accountLocked: 1,
  lockedUntil: 1,
});
StudentSchema.index({
  credentialsExpiresAt: 1,
  loginEnabled: 1,
});
StudentSchema.index({
  internshipStatus: 1,
  internshipPlan: 1,
});
StudentSchema.index({
  internshipPlanCode: 1,
  paymentStatus: 1,
  updatedAt: -1,
});
StudentSchema.index({
  paymentAttemptGroupId: 1,
  updatedAt: -1,
});
StudentSchema.index({
  paymentStatus: 1,
  razorpayCheckoutExpiresAt: 1,
});
StudentSchema.index({ checkoutLifecycleStatus: 1, razorpayCheckoutExpiresAt: 1 });
StudentSchema.index({
  paymentStatus: 1,
  paymentCompletedAt: -1,
});
StudentSchema.index({
  paymentStatus: 1,
  adminApprovalStatus: 1,
  studentOpsApprovalStatus: 1,
});
StudentSchema.index({
  studentOpsApprovalStatus: 1,
  paymentStatus: 1,
  createdAt: -1,
});
StudentSchema.index({
  studentOpsStatus: 1,
  createdAt: -1,
});
StudentSchema.index({
  dashboardStatus: 1,
  dashboardLoginEnabled: 1,
});
StudentSchema.index({
  dashboardLoginEnabled: 1,
  internshipEndsAt: 1,
});
StudentSchema.index({
  internshipStatus: 1,
  internshipEndsAt: 1,
});
StudentSchema.index({
  dashboardAccountLocked: 1,
  dashboardLockedUntil: 1,
});
StudentSchema.index({
  learningStatus: 1,
  internshipStatus: 1,
});
StudentSchema.index({
  projectStatus: 1,
  projectCompletionPercentage: -1,
});
StudentSchema.index({
  weeklyAssessmentStatus: 1,
});
StudentSchema.index({
  saturdayAssessmentStatus: 1,
});
StudentSchema.index({
  journeyExpiresAt: 1,
  journeyExpired: 1,
});
StudentSchema.index({
  internshipSelectionWindowExpired: 1,
  paymentStatus: 1,
  internshipSelectionDeadlineAt: 1,
});
StudentSchema.index({
  certificateStatus: 1,
  internshipStatus: 1,
});
StudentSchema.index({
  operationsSyncStatus: 1,
  updatedAt: 1,
});
StudentSchema.index({
  credentialsGenerated: 1,
  credentialsExpiresAt: 1,
});
StudentSchema.index({
  assessmentStatus: 1,
  internshipApplicationAllowed: 1,
});
StudentSchema.index({
  internshipStatus: 1,
  paymentStatus: 1,
  updatedAt: -1,
});
StudentSchema.index({
  adminApprovalStatus: 1,
  assessmentStatus: 1,
  internshipApplicationAllowed: 1,
  internshipSelectionDeadlineAt: 1,
});
StudentSchema.index({
  dashboardStatus: 1,
  studentOpsStatus: 1,
  updatedAt: -1,
});
export type StudentDocument = InferSchemaType<
  typeof StudentSchema
>;
type StudentFlowRecord = Partial<StudentDocument>;
function validDate(value: unknown): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}
function isFutureDate(
  value: unknown,
  now: Date,
): boolean {
  return (
    validDate(value) &&
    value.getTime() > now.getTime()
  );
}
function domainKey(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 150) : "";
}
function validReference(value: unknown): boolean {
  return (typeof value === "string" || value instanceof mongoose.Types.ObjectId) && /^[a-f0-9]{24}$/i.test(String(value));
}
export function hasMatchingSelectionDomain(student: StudentFlowRecord): boolean {
  const domain = domainKey(student.applicationDomain) || domainKey(student.selectionAssessmentDomain);
  return Boolean(domain && domain === domainKey(student.internshipTrack) &&
    domain === domainKey(student.selectionAssessmentDomain) &&
    validReference(student.selectionAssessmentId) && validReference(student.selectionAttemptId) &&
    Number.isSafeInteger(student.assessmentPassingScore) &&
    (student.assessmentPassingScore ?? 0) >= 1 && (student.assessmentPassingScore ?? 91) <= 90);
}
export function hasMatchingEnrollmentDomain(student: StudentFlowRecord): boolean {
  return hasMatchingSelectionDomain(student) && validReference(student.enrollmentId) &&
    domainKey(student.enrolledDomain) === (domainKey(student.applicationDomain) || domainKey(student.selectionAssessmentDomain));
}
export function canStudentAccessSelectionAssessment(student: StudentFlowRecord, now = new Date()): boolean {
  return canStudentAccessInitialPortal(student, now) &&
    ["not-started", "scheduled", "in-progress"].includes(student.assessmentStatus ?? "") &&
    student.resultStatus === "pending" &&
    (student.assessmentStatus === "in-progress" ? student.assessmentAttemptCount === 1 && validDate(student.assessmentStartedAt) && student.assessmentStartedAt.getTime() <= now.getTime() && (student.flowVersion !== 2 || hasMatchingSelectionDomain(student)) : (student.assessmentAttemptCount ?? 0) === 0) &&
    (student.flowVersion !== 2 || Boolean(domainKey(student.applicationDomain) &&
      domainKey(student.applicationDomain) === domainKey(student.internshipTrack)));
}
export function hasStudentMainAdminApproval(
  student: StudentFlowRecord,
): boolean {
  return (
    student.isActive === true &&
    Boolean(student.applicationId) &&
    student.applicationStatus === "approved" &&
    student.adminApprovalStatus === "approved" &&
    validReference(student.adminApprovedBy) &&
    validDate(student.adminApprovedAt) &&
    student.adminApprovedAt.getTime() <= Date.now() &&
    (student.flowVersion !== 2 || (student.emailVerified === true && validDate(student.emailVerifiedAt) && student.emailVerifiedAt.getTime() <= student.adminApprovedAt.getTime() && /^CN-APP-[A-F0-9]{24}$/.test(student.applicantId ?? "")))
  );
}
export function hasStudentPassedAssessment(
  student: StudentFlowRecord,
): boolean {
  return (
    (student.assessmentStatus === "passed" || student.assessmentStatus === "evaluated") &&
    student.resultStatus === "passed" &&
    typeof student.assessmentScore === "number" &&
    Number.isSafeInteger(student.assessmentScore) &&
    student.assessmentScore >= (student.flowVersion === 2 ? (student.assessmentPassingScore ?? 91) : 36) &&
    (student.flowVersion === 2 ? hasMatchingSelectionDomain(student) : (student.assessmentPassingScore == null || student.assessmentPassingScore === 36)) &&
    student.assessmentScore <= 90 &&
    validDate(student.resultDeclaredAt) &&
    student.resultDeclaredAt.getTime() <= Date.now()
  );
}
export function hasStudentVerifiedPayment(
  student: StudentFlowRecord,
): boolean {
  const plan = getStudentInternshipPlan(
    student.internshipPlanCode ||
      student.internshipPlan,
  );
  return Boolean(
    plan &&
      student.paymentStatus === "paid" &&
      (student.flowVersion !== 2 || (student.checkoutLifecycleStatus === "verified" && student.paymentGatewayOrderStatus === "paid" && student.paymentGatewayPaymentStatus === "captured" && hasMatchingSelectionDomain(student))) &&
      !student.paymentRefundedAt &&
      student.paymentReconciliationRequired !== true &&
      (student.paymentRefundAmount ?? 0) === 0 &&
      (!student.paymentGatewayOrderStatus || student.paymentGatewayOrderStatus === "paid") &&
      (!student.paymentGatewayPaymentStatus || student.paymentGatewayPaymentStatus === "captured") &&
      student.paymentCurrency === "INR" &&
      student.paymentAmount === plan.amount &&
      (!student.internshipPlan || normalizeStudentInternshipPlan(student.internshipPlan) === plan.code) &&
      student.internshipDurationMonths === plan.months &&
      student.internshipDurationDays === plan.days &&
      /^order_[A-Za-z0-9]+$/.test(student.razorpayOrderId ?? "") &&
      /^pay_[A-Za-z0-9]+$/.test(student.razorpayPaymentId ?? "") &&
      validDate(student.paymentCompletedAt) &&
      validDate(student.paymentVerifiedAt) &&
      student.paymentVerifiedAt.getTime() >=
        student.paymentCompletedAt.getTime() &&
      student.paymentVerifiedAt.getTime() <= Date.now() &&
      [
        "razorpay_checkout",
        "razorpay_webhook",
        "admin_reconciliation",
      ].includes(student.paymentVerificationSource ?? ""),
  );
}
export function getStudentSelectionDeadline(student: StudentFlowRecord): Date | null {
  if (!hasStudentPassedAssessment(student) || !validDate(student.resultDeclaredAt)) return null;
  const deadline = student.resultDeclaredAt.getTime() + STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS;
  if (!validDate(student.internshipSelectionWindowStartedAt) ||
      student.internshipSelectionWindowStartedAt.getTime() !== student.resultDeclaredAt.getTime() ||
      !validDate(student.internshipSelectionDeadlineAt) ||
      student.internshipSelectionDeadlineAt.getTime() > deadline ||
      student.internshipSelectionDeadlineAt.getTime() <= student.resultDeclaredAt.getTime()) return null;
  const applicantDeadline = student.flowVersion === 2 ? getStudentApplicantDeadline(student) : null;
  if (student.flowVersion === 2 && !applicantDeadline) return null;
  return new Date(Math.min(student.internshipSelectionDeadlineAt.getTime(), applicantDeadline?.getTime() ?? deadline));
}
export function hasStudentValidApplicantCredentials(student: StudentFlowRecord, now = new Date()): boolean {
  if (!validDate(now) || !isFutureDate(student.credentialsExpiresAt, now)) return false;
  if (student.flowVersion !== 2) return true;
  return validDate(student.credentialsGeneratedAt) &&
    student.credentialsGeneratedAt.getTime() <= now.getTime() &&
    student.credentialsExpiresAt!.getTime() === student.credentialsGeneratedAt.getTime() + STUDENT_FLOW_LIMITS.INITIAL_CREDENTIALS_MS;
}
export function hasStudentIndependentInternIdentity(student: StudentFlowRecord): boolean {
  const internId = student.dashboardStudentId?.trim().toUpperCase() ?? "";
  const applicantId = student.applicantId?.trim().toUpperCase() ?? "";
  const initialId = student.studentId?.trim().toUpperCase() ?? "";
  return Boolean(applicantId && internId !== applicantId && internId !== initialId &&
    /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(internId));
}
export function isStudentEnrollmentExpired(student: StudentFlowRecord, now = new Date()): boolean {
  if (hasStudentVerifiedPayment(student)) return false;
  if (student.flowVersion === 2 && !hasStudentValidApplicantCredentials(student, now)) return true;
  if (student.journeyExpired || student.initialCredentialsRevokedAt || student.internshipSelectionWindowExpired) return true;
  if (hasStudentPassedAssessment(student)) {
    const deadline = getStudentSelectionDeadline(student);
    return !deadline || deadline.getTime() <= now.getTime();
  }
  return !isFutureDate(student.credentialsExpiresAt, now) ||
    Boolean(student.journeyExpiresAt && !isFutureDate(student.journeyExpiresAt, now));
}
export function getStudentApplicantDeadline(student: StudentFlowRecord): Date | null {
  if (!validDate(student.credentialsGeneratedAt) || !validDate(student.credentialsExpiresAt)) return null;
  const deadline = student.credentialsGeneratedAt.getTime() + STUDENT_FLOW_LIMITS.INITIAL_CREDENTIALS_MS;
  if (student.credentialsExpiresAt.getTime() !== deadline) return null;
  return new Date(deadline);
}
export function canStudentRetryPayment(student: StudentFlowRecord, now = new Date()): boolean {
  if (!canStudentSelectInternshipPlan(student, now)) return false;
  if (!student.razorpayOrderId && !student.paymentAttemptGroupId) {
    // Plan selection sets pending before the first gateway order exists.
    if (student.flowVersion === 2 && student.paymentStatus === "pending") {
      return student.internshipStatus === "payment-pending" && student.checkoutLifecycleStatus === "none" &&
        !student.razorpayCheckoutCreatedAt && !student.razorpayCheckoutExpiresAt && !student.checkoutClosedAt &&
        !student.paymentGatewayOrderStatus && !student.paymentGatewayPaymentStatus && canStudentStartCheckout(student, now);
    }
    return ["unpaid", "failed"].includes(student.paymentStatus ?? "") && ["none", "cancelled", "failed", "expired", "superseded"].includes(student.checkoutLifecycleStatus ?? "none");
  }
  return ["cancelled", "failed", "expired", "superseded"].includes(student.checkoutLifecycleStatus ?? "") &&
    student.paymentGatewayOrderStatus === "created" &&
    ["", "failed"].includes(student.paymentGatewayPaymentStatus ?? "") &&
    validDate(student.checkoutGatewayCheckedAt) && validDate(student.checkoutRetryAuthorizedAt) &&
    student.checkoutRetryAuthorizedRevision === student.checkoutRevision &&
    student.checkoutRetryAuthorizedAt.getTime() >= student.checkoutGatewayCheckedAt.getTime() &&
    (!validDate(student.checkoutClosedAt) || student.checkoutGatewayCheckedAt.getTime() >= student.checkoutClosedAt.getTime()) &&
    student.checkoutRetryAuthorizedAt.getTime() <= now.getTime() &&
    now.getTime() - student.checkoutGatewayCheckedAt.getTime() <= 60_000;
}
export function canStudentReplaceInternshipPlan(student: StudentFlowRecord, now = new Date()): boolean {
  return canStudentRetryPayment(student, now);
}
export function canStudentSelectInternshipPlan(
  student: StudentFlowRecord,
  now = new Date(),
): boolean {
  return (
    hasStudentMainAdminApproval(student) &&
    hasStudentPassedAssessment(student) &&
    student.internshipApplicationAllowed === true &&
    canStudentAccessInitialPortal(student, now) &&
    !student.paymentReconciliationRequired &&
    (student.paymentRefundAmount ?? 0) === 0 &&
    !["authorized", "captured", "refunded"].includes(student.paymentGatewayPaymentStatus ?? "") &&
    !student.razorpayPaymentId &&
    !student.paymentCompletedAt &&
    !student.paymentVerifiedAt &&
    !student.paymentRefundedAt &&
    student.internshipSelectionWindowExpired !== true &&
    student.paymentStatus !== "paid" &&
    student.paymentStatus !== "refunded" &&
    validDate(student.internshipSelectionWindowStartedAt) &&
    student.internshipSelectionWindowStartedAt.getTime() <=
      now.getTime() &&
    validDate(student.resultDeclaredAt) &&
    student.internshipSelectionWindowStartedAt.getTime() === student.resultDeclaredAt.getTime() &&
    validDate(student.internshipSelectionDeadlineAt) &&
    student.internshipSelectionDeadlineAt.getTime() <= student.resultDeclaredAt.getTime() + STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS &&
    isFutureDate(getStudentSelectionDeadline(student), now) &&
    isFutureDate(
      student.internshipSelectionDeadlineAt,
      now,
    ) &&
    student.internshipStatus !== "active" &&
    student.internshipStatus !== "completed" &&
    student.internshipStatus !== "rejected" &&
    student.internshipStatus !== "expired"
  );
}
export function canStudentStartCheckout(
  student: StudentFlowRecord,
  now = new Date(),
): boolean {
  const plan = getStudentInternshipPlan(
    student.internshipPlanCode ||
      student.internshipPlan,
  );
  return Boolean(
    plan &&
      canStudentSelectInternshipPlan(student, now) &&
      student.internshipTrack &&
      typeof student.internshipId === "string" &&
      /^[a-f0-9]{24}$/.test(student.internshipId) &&
      validDate(student.internshipSelectionAt) &&
      student.internshipSelectionAt.getTime() <= now.getTime() &&
      validDate(student.resultDeclaredAt) &&
      student.internshipSelectionAt.getTime() >= student.resultDeclaredAt.getTime() &&
      (!student.internshipPlan || normalizeStudentInternshipPlan(student.internshipPlan) === plan.code) &&
      student.internshipDurationMonths === plan.months &&
      student.internshipDurationDays === plan.days &&
      student.paymentAmount === plan.amount &&
      student.paymentCurrency === "INR",
  );
}
export function canStudentUseCheckout(
  student: StudentFlowRecord,
  now = new Date(),
): boolean {
  return (
    canStudentStartCheckout(student, now) &&
    student.paymentStatus === "pending" &&
    /^order_[A-Za-z0-9]+$/.test(student.razorpayOrderId ?? "") &&
    Boolean(student.paymentAttemptGroupId) &&
    (student.flowVersion === 2 ? ["created", "pending"].includes(student.checkoutLifecycleStatus ?? "") : !["cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"].includes(student.checkoutLifecycleStatus ?? "none")) &&
    validDate(student.razorpayCheckoutCreatedAt) &&
    validDate(student.razorpayCheckoutExpiresAt) &&
    student.razorpayCheckoutCreatedAt.getTime() <= now.getTime() &&
    student.razorpayCheckoutExpiresAt.getTime() > student.razorpayCheckoutCreatedAt.getTime() &&
    student.razorpayCheckoutExpiresAt.getTime() <= student.razorpayCheckoutCreatedAt.getTime() + STUDENT_FLOW_LIMITS.PAYMENT_CHECKOUT_MS &&
    validDate(student.internshipSelectionDeadlineAt) &&
    student.razorpayCheckoutExpiresAt.getTime() <= student.internshipSelectionDeadlineAt.getTime() &&
    (student.flowVersion !== 2 || (validDate(student.credentialsExpiresAt) && student.razorpayCheckoutExpiresAt.getTime() <= student.credentialsExpiresAt.getTime())) &&
    isFutureDate(
      student.razorpayCheckoutExpiresAt,
      now,
    )
  );
}
export function canStudentOperationsApprove(
  student: StudentFlowRecord,
): boolean {
  return (
    hasStudentMainAdminApproval(student) &&
    hasStudentPassedAssessment(student) &&
    hasStudentVerifiedPayment(student) &&
    (student.flowVersion === 2 || student.accountLocked !== true) &&
    student.studentOpsApprovalStatus === "pending" &&
    student.studentOpsStatus === "pending-review" &&
    (student.flowVersion !== 2 || (student.operationsSyncStatus === "synced" && student.dashboardStatus === "locked" && student.dashboardLoginEnabled !== true && student.dashboardCredentialsGenerated !== true && !student.dashboardStudentId))
  );
}
export function canStudentActivateDashboard(
  student: StudentFlowRecord,
): boolean {
  return (
    hasStudentMainAdminApproval(student) &&
    hasStudentPassedAssessment(student) &&
    hasStudentVerifiedPayment(student) &&
    student.studentOpsApprovalStatus === "approved" &&
    (student.flowVersion !== 2 || (hasMatchingEnrollmentDomain(student) && Boolean(student.initialCredentialsRevokedAt) && student.loginEnabled === false)) &&
    validReference(student.studentOpsApprovedBy) &&
    validDate(student.studentOpsApprovedAt) &&
    student.studentOpsApprovedAt.getTime() <= Date.now() &&
    (student.flowVersion !== 2 || (validDate(student.paymentVerifiedAt) && student.studentOpsApprovedAt.getTime() >= student.paymentVerifiedAt.getTime())) &&
    student.studentOpsStatus !== "suspended" &&
    student.studentOpsStatus !== "completed" &&
    student.studentOpsStatus !== "expired" &&
    student.internshipStatus !== "completed" &&
    student.internshipStatus !== "expired" &&
    student.internshipStatus !== "rejected" &&
    (student.dashboardAccountLocked !== true ||
      (validDate(student.dashboardLockedUntil) && student.dashboardLockedUntil.getTime() <= Date.now()))
  );
}
export function canStudentAccessDashboard(
  student: StudentFlowRecord,
  now = new Date(),
): boolean {
  return (
    canStudentActivateDashboard(student) &&
    student.dashboardStatus === "active" &&
    student.dashboardLoginEnabled === true &&
    student.dashboardCredentialsGenerated === true &&
    (student.flowVersion === 2 ? hasStudentIndependentInternIdentity(student) : /^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(student.dashboardStudentId ?? "")) &&
    student.studentOpsStatus === "active" &&
    student.internshipStatus === "active" &&
    validDate(student.internshipStartedAt) &&
    student.internshipStartedAt.getTime() <= now.getTime() &&
    validDate(student.internshipEndsAt) &&
    student.internshipEndsAt.getTime() - student.internshipStartedAt.getTime() === (getStudentInternshipPlan(student.internshipPlanCode || student.internshipPlan)?.days ?? 0) * STUDENT_FLOW_LIMITS.DAY_MS &&
    isFutureDate(student.internshipEndsAt, now) &&
    (student.flowVersion !== 2 || (validDate(student.dashboardCredentialsExpiresAt) &&
      student.dashboardCredentialsExpiresAt.getTime() === student.internshipEndsAt.getTime())) &&
    validDate(student.dashboardCredentialsGeneratedAt) &&
    student.dashboardCredentialsGeneratedAt.getTime() <= now.getTime() &&
    !student.dashboardDeactivatedAt &&
    !isFutureDate(student.dashboardLockedUntil, now)
  );
}
export type StudentWeeklyAssessmentStatus = "locked" | "available" | "in-progress" | "submitted" | "completed" | "missed";
export function normalizeStudentWeeklyAssessmentStatus(value: unknown): StudentWeeklyAssessmentStatus | null {
  switch (value) {
    case "passed":
    case "failed":
    case "completed":
      return "completed";
    case "locked":
    case "available":
    case "in-progress":
    case "submitted":
    case "missed":
      return value;
    default:
      return null;
  }
}
export function canStudentAccessWeeklyAssessments(student: StudentFlowRecord, now = new Date()): boolean {
  return Number.isFinite(now.getTime()) &&
    canStudentAccessDashboard(student, now) &&
    student.operationsSyncStatus === "synced" &&
    student.dashboardMustChangePassword === false &&
    student.dashboardAccountLocked !== true &&
    typeof student.internshipTrack === "string" &&
    student.internshipTrack.trim().length > 0 &&
    validDate(student.dashboardCredentialsExpiresAt) &&
    student.dashboardCredentialsExpiresAt.getTime() > now.getTime();
}
export function getStudentWeeklyAssessmentPlan(student: StudentFlowRecord) {
  const plan = getStudentInternshipPlan(student.internshipPlanCode || student.internshipPlan);
  if (!plan || !hasStudentVerifiedPayment(student) ||
      !validDate(student.internshipStartedAt) || !validDate(student.internshipEndsAt) ||
      student.internshipEndsAt.getTime() - student.internshipStartedAt.getTime() !== plan.days * STUDENT_FLOW_LIMITS.DAY_MS) return null;
  return {
    planCode: plan.code,
    durationDays: plan.days,
    maximumWeekNumber: plan.maximumWeekNumber,
    scheduleMode: "enrollment" as const,
    assessmentDay: "Saturday" as const,
    timezone: "Asia/Kolkata" as const,
    questionCount: 30,
    durationMinutes: 15,
    maxAttempts: 1,
    passingRequired: false,
    resultMode: "score-only" as const,
  };
}
export function canStudentAccessInitialPortal(
  student: StudentFlowRecord,
  now = new Date(),
): boolean {
  return (
    hasStudentMainAdminApproval(student) &&
    student.loginEnabled === true &&
    (student.flowVersion !== 2 || (Boolean(student.applicantId) && student.emailVerified === true && student.studentOpsApprovalStatus === "pending" && hasStudentValidApplicantCredentials(student, now))) &&
    student.credentialsGenerated === true &&
    Boolean(student.studentId) &&
    (student.accountLocked !== true ||
      (validDate(student.lockedUntil) && student.lockedUntil.getTime() <= now.getTime())) &&
    student.journeyExpired !== true &&
    !isFutureDate(student.lockedUntil, now) &&
    !student.initialCredentialsRevokedAt &&
    !isStudentEnrollmentExpired(student, now)
  );
}
export function getStudentApplicantStage(student: StudentFlowRecord, now = new Date()) {
  if (!hasStudentMainAdminApproval(student)) return "blocked" as const;
  if (hasStudentVerifiedPayment(student)) return student.studentOpsApprovalStatus === "approved" ? "approved" as const : student.studentOpsApprovalStatus === "rejected" ? "blocked" as const : "review" as const;
  if (student.paymentReconciliationRequired || student.paymentStatus === "paid" || student.razorpayPaymentId || student.paymentGatewayPaymentStatus === "authorized" || student.paymentGatewayPaymentStatus === "captured") return "verification" as const;
  if (!canStudentAccessInitialPortal(student, now)) return "expired-or-blocked" as const;
  if (student.resultStatus === "failed") return "assessment-failed" as const;
  if (!hasStudentPassedAssessment(student)) return "assessment" as const;
  return getStudentInternshipPlan(student.internshipPlanCode || student.internshipPlan) ? "payment" as const : "plan" as const;
}
StudentSchema.pre(
  "validate",
  function validateStudentFlow(
    this: mongoose.HydratedDocument<StudentDocument>,
  ) {
  const now = new Date();
  if (this.flowVersion === 2) {
    if (this.isNew && this.adminApprovalStatus === "approved" && (!this.credentialsGenerated || !this.loginEnabled || !this.loginPasswordHash)) this.invalidate("credentialsGenerated", "Approved applicant creation requires initial credentials.");
    if (this.isNew && (this.paymentStatus !== "unpaid" || this.studentOpsApprovalStatus !== "pending" || this.dashboardCredentialsGenerated || this.dashboardLoginEnabled || this.dashboardStudentId || this.enrollmentId)) this.invalidate("paymentStatus", "New applicants cannot contain final enrollment evidence.");
    if (this.resultStatus === "passed" && this.isModified("internshipSelectionWindowStartedAt") && validDate(this.internshipSelectionWindowStartedAt) && !this.internshipSelectionDeadlineAt) {
      this.internshipSelectionDeadlineAt = new Date(this.internshipSelectionWindowStartedAt.getTime() + STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS);
    }
    const domain = domainKey(this.applicationDomain) || domainKey(this.selectionAssessmentDomain);
    if (!domain || domain !== domainKey(this.internshipTrack)) this.invalidate("applicationDomain", "Application domain must match internship track.");
    if (this.adminApprovalStatus === "approved" && !hasStudentMainAdminApproval(this)) this.invalidate("applicantId", "Verified applicant identity is required.");
    if (["in-progress", "submitted", "evaluated", "passed", "failed"].includes(this.assessmentStatus) && !hasMatchingSelectionDomain(this)) this.invalidate("selectionAssessmentId", "Matching selection assessment and attempt are required.");
    const selectionChanged = this.isNew || ["assessmentStatus", "assessmentAttemptCount", "assessmentStartedAt", "assessmentSubmittedAt", "assessmentEvaluatedAt", "resultStatus", "resultDeclaredAt", "resultVisibleAt", "assessmentScore", "assessmentPassingScore", "selectionAssessmentId", "selectionAttemptId", "selectionAssessmentDomain", "internshipApplicationAllowed"].some(path => this.isModified(path));
    if (selectionChanged && ["in-progress", "submitted", "evaluated", "passed", "failed"].includes(this.assessmentStatus)) {
      if (!hasStudentMainAdminApproval(this) || this.emailVerified !== true) this.invalidate("assessmentStatus", "Verified Main Admin approval is required.");
      if (this.assessmentAttemptCount !== 1) this.invalidate("assessmentAttemptCount", "Selection permits exactly one attempt.");
      if (!validDate(this.assessmentStartedAt) || this.assessmentStartedAt.getTime() > now.getTime()) this.invalidate("assessmentStartedAt", "Valid assessment start is required.");
      if (this.assessmentStatus === "in-progress" && (this.resultStatus !== "pending" || this.assessmentScore != null || this.resultDeclaredAt || this.internshipApplicationAllowed)) this.invalidate("resultStatus", "Active assessment cannot contain a final result.");
      if (["passed", "failed"].includes(this.resultStatus)) {
        const dates = [this.assessmentStartedAt, this.assessmentSubmittedAt, this.assessmentEvaluatedAt, this.resultDeclaredAt, this.resultVisibleAt];
        if (!dates.every(validDate) || dates.some((date, index) => validDate(date) && (date.getTime() > now.getTime() || (index > 0 && validDate(dates[index - 1]) && date.getTime() < (dates[index - 1] as Date).getTime())))) this.invalidate("resultDeclaredAt", "Official result timestamps must be complete and chronological.");
        if (this.assessmentStatus !== this.resultStatus && this.assessmentStatus !== "evaluated") this.invalidate("assessmentStatus", "Assessment and result status must agree.");
        if (this.resultStatus === "failed" && (this.internshipApplicationAllowed || this.internshipStatus !== "locked")) this.invalidate("internshipApplicationAllowed", "Failed selection cannot unlock internship plans.");
        if (this.resultStatus === "passed" && !getStudentSelectionDeadline(this)) this.invalidate("internshipSelectionDeadlineAt", "Official result requires a valid selection window of at most 72 hours.");
      }
    }
    if (this.resultStatus === "passed" && !hasStudentPassedAssessment(this)) this.invalidate("resultStatus", "Invalid selection result.");
    if (this.resultStatus === "failed" && (this.assessmentScore == null || this.assessmentScore >= this.assessmentPassingScore || !validDate(this.resultDeclaredAt))) this.invalidate("resultStatus", "Invalid failed selection result.");
    if (this.internshipPlanCode && !hasStudentPassedAssessment(this)) this.invalidate("internshipPlanCode", "Selection assessment must be passed first.");

    if (this.studentOpsApprovalStatus === "approved" && (!hasMatchingEnrollmentDomain(this) || !this.initialCredentialsRevokedAt || this.loginEnabled)) this.invalidate("enrollmentId", "Final approval requires matching enrollment and revoked applicant access.");
    if (this.dashboardLoginEnabled && !canStudentActivateDashboard(this)) this.invalidate("dashboardLoginEnabled", "Verified final enrollment is required.");
    if (this.dashboardStudentId && !hasStudentIndependentInternIdentity(this)) this.invalidate("dashboardStudentId", "Permanent intern identity must differ from applicant credentials.");
    if (this.credentialsGenerated && (this.isNew || this.isModified("credentialsGeneratedAt") || this.isModified("credentialsExpiresAt") || this.isModified("credentialsGenerated"))) {
      if (!validDate(this.credentialsGeneratedAt) || this.credentialsGeneratedAt.getTime() > now.getTime()) {
        this.invalidate("credentialsGeneratedAt", "Original credential issuance timestamp is required.");
      } else {
        const expiry = this.credentialsGeneratedAt.getTime() + STUDENT_FLOW_LIMITS.INITIAL_CREDENTIALS_MS;
        if (!this.credentialsExpiresAt) this.credentialsExpiresAt = new Date(expiry);
        if (!validDate(this.credentialsExpiresAt) || this.credentialsExpiresAt.getTime() !== expiry) this.invalidate("credentialsExpiresAt", "Applicant credentials must expire exactly 72 hours after issuance.");
      }
    }
  }
  const planCode = normalizeStudentInternshipPlan(
    this.internshipPlanCode,
  );
  const legacyPlanCode = normalizeStudentInternshipPlan(
    this.internshipPlan,
  );
  const selectedPlanCode = planCode ?? legacyPlanCode;
  const plan = selectedPlanCode
    ? STUDENT_INTERNSHIP_PLANS[selectedPlanCode]
    : null;
  const planChanged =
    this.isNew ||
    this.isModified("internshipPlanCode") ||
    this.isModified("internshipPlan") ||
    this.isModified("internshipDurationMonths") ||
    this.isModified("internshipDurationDays");
  const paymentChanged =
    this.isNew ||
    this.isModified("checkoutLifecycleStatus") ||
    this.isModified("paymentReconciliationRequired") ||
    this.isModified("paymentRefundAmount") ||
    this.isModified("paymentStatus") ||
    this.isModified("paymentAmount") ||
    this.isModified("paymentCurrency") ||
    this.isModified("razorpayOrderId") ||
    this.isModified("razorpayPaymentId") ||
    this.isModified("paymentVerifiedAt") ||
    this.isModified("paymentCompletedAt") ||
    this.isModified("paymentVerificationSource") ||
    this.isModified("paymentGatewayOrderStatus") ||
    this.isModified("paymentGatewayPaymentStatus") ||
    this.isModified("paymentAttemptGroupId") ||
    this.isModified("razorpayCheckoutCreatedAt") ||
    this.isModified("razorpayCheckoutExpiresAt");
  if (this.internshipPlanCode && !planCode) {
    this.invalidate(
      "internshipPlanCode",
      "Invalid internship plan code.",
    );
  }
  if (this.internshipPlan && !legacyPlanCode) {
    this.invalidate(
      "internshipPlan",
      "Invalid internship plan.",
    );
  }
  if (
    planCode &&
    legacyPlanCode &&
    planCode !== legacyPlanCode
  ) {
    this.invalidate(
      "internshipPlanCode",
      "Internship plan and plan code do not match.",
    );
  }
  if (planChanged && !this.isNew && (this.paymentStatus === "paid" || this.paymentStatus === "refunded" || this.paymentVerifiedAt || this.paymentCompletedAt || this.razorpayPaymentId || this.paymentReconciliationRequired)) {
    this.invalidate("internshipPlanCode", "Payment evidence locks the internship plan.");
  }
  if (plan && planChanged) {
    this.internshipPlanCode = plan.code;
    this.internshipPlan = plan.legacyName;
    this.internshipDurationMonths = plan.months;
    this.internshipDurationDays = plan.days;
  }
  if (
    !plan &&
    (this.internshipDurationMonths > 0 ||
      this.internshipDurationDays > 0) &&
    planChanged
  ) {
    this.invalidate(
      "internshipPlanCode",
      "Internship duration requires a valid plan.",
    );
  }
  if (plan && (planChanged || paymentChanged)) {
    if (
      this.paymentAmount > 0 &&
      this.paymentAmount !== plan.amount
    ) {
      this.invalidate(
        "paymentAmount",
        "Payment amount does not match the selected plan.",
      );
    }
    if (this.paymentCurrency !== "INR") {
      this.invalidate(
        "paymentCurrency",
        "Internship payments must use INR.",
      );
    }
  }
  if (
    this.isModified("adminApprovalStatus") &&
    this.adminApprovalStatus === "approved"
  ) {
    if (!this.applicationId) {
      this.invalidate(
        "applicationId",
        "Main Admin approval requires an application ID.",
      );
    }
    if (!this.adminApprovedBy) {
      this.invalidate(
        "adminApprovedBy",
        "Approving administrator is required.",
      );
    }
    if (!validDate(this.adminApprovedAt)) {
      this.invalidate(
        "adminApprovedAt",
        "Main Admin approval timestamp is required.",
      );
    }
    if (this.applicationStatus !== "approved") {
      this.invalidate(
        "applicationStatus",
        "Application status must match Main Admin approval.",
      );
    }
  }
  if (
    this.isModified("resultStatus") &&
    this.resultStatus === "passed" &&
    !hasStudentPassedAssessment(this)
  ) {
    this.invalidate(
      "resultStatus",
      "A passing result requires a valid passed assessment.",
    );
  }
  if (
    this.isModified("internshipApplicationAllowed") &&
    this.internshipApplicationAllowed &&
    (!hasStudentMainAdminApproval(this) ||
      !hasStudentPassedAssessment(this))
  ) {
    this.invalidate(
      "internshipApplicationAllowed",
      "Main Admin approval and a passed assessment are required.",
    );
  }
  if (
    this.isModified("internshipSelectionWindowStartedAt") &&
    validDate(this.internshipSelectionWindowStartedAt)
  ) {
    if (!this.internshipSelectionDeadlineAt) {
      this.internshipSelectionDeadlineAt = new Date(
        this.internshipSelectionWindowStartedAt.getTime() +
          STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS,
      );
    }
  }
  if (
    validDate(this.internshipSelectionWindowStartedAt) &&
    validDate(this.internshipSelectionDeadlineAt)
  ) {
    const duration =
      this.internshipSelectionDeadlineAt.getTime() -
      this.internshipSelectionWindowStartedAt.getTime();
    if (
      duration <= 0 ||
      duration > STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS
    ) {
      this.invalidate(
        "internshipSelectionDeadlineAt",
        "Plan selection window cannot exceed 72 hours.",
      );
    }
  }
  if (
    (this.isModified("internshipSelectionWindowStartedAt") || this.isModified("internshipSelectionDeadlineAt")) &&
    this.resultStatus === "passed" &&
    (!validDate(this.resultDeclaredAt) || !validDate(this.internshipSelectionWindowStartedAt) ||
      !validDate(this.internshipSelectionDeadlineAt) ||
      this.internshipSelectionWindowStartedAt.getTime() !== this.resultDeclaredAt.getTime() ||
      this.internshipSelectionDeadlineAt.getTime() > this.resultDeclaredAt.getTime() + STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS ||
      this.internshipSelectionDeadlineAt.getTime() <= this.resultDeclaredAt.getTime())
  ) {
    this.invalidate("internshipSelectionDeadlineAt", "Selection window must match the official result declaration.");
  }
  if (
    (this.isModified("internshipSelectionAt") || this.isModified("internshipId")) &&
    validDate(this.internshipSelectionAt)
  ) {
    if (
      !plan ||
      !/^[a-f0-9]{24}$/.test(this.internshipId ?? "") ||
      !hasStudentMainAdminApproval(this) ||
      !hasStudentPassedAssessment(this)
    ) {
      this.invalidate(
        "internshipSelectionAt",
        "Student is not eligible to select an internship plan.",
      );
    }
    if (
      !validDate(this.internshipSelectionWindowStartedAt) ||
      !validDate(this.internshipSelectionDeadlineAt) ||
      this.internshipSelectionAt.getTime() <
        this.internshipSelectionWindowStartedAt.getTime() ||
      this.internshipSelectionAt.getTime() >=
        this.internshipSelectionDeadlineAt.getTime() ||
      this.internshipSelectionAt.getTime() > now.getTime()
    ) {
      this.invalidate(
        "internshipSelectionAt",
        "Plan selection is outside the permitted window.",
      );
    }
  }
  if (
    this.internshipSelectionWindowExpired &&
    !this.internshipSelectionExpiredAt
  ) {
    this.internshipSelectionExpiredAt = now;
  }
  if (
    this.isModified("razorpayCheckoutCreatedAt") &&
    validDate(this.razorpayCheckoutCreatedAt) &&
    !this.razorpayCheckoutExpiresAt
  ) {
    this.razorpayCheckoutExpiresAt = new Date(Math.min(
      this.razorpayCheckoutCreatedAt.getTime() + STUDENT_FLOW_LIMITS.PAYMENT_CHECKOUT_MS,
      getStudentSelectionDeadline(this)?.getTime() ?? Number.POSITIVE_INFINITY,
      this.flowVersion === 2 ? (getStudentApplicantDeadline(this)?.getTime() ?? 0) : Number.POSITIVE_INFINITY,
    ));
  }
  if (
    validDate(this.razorpayCheckoutCreatedAt) &&
    validDate(this.razorpayCheckoutExpiresAt)
  ) {
    const checkoutDuration =
      this.razorpayCheckoutExpiresAt.getTime() -
      this.razorpayCheckoutCreatedAt.getTime();
    if (
      checkoutDuration <= 0 ||
      checkoutDuration >
        STUDENT_FLOW_LIMITS.PAYMENT_CHECKOUT_MS
    ) {
      this.invalidate(
        "razorpayCheckoutExpiresAt",
        "Checkout window cannot exceed 10 minutes.",
      );
    }
  }
  if (
    paymentChanged &&
    this.paymentStatus === "pending"
  ) {
    if (!plan) {
      this.invalidate(
        "internshipPlanCode",
        "Pending payment requires a selected plan.",
      );
    }
    if (!plan || this.paymentAmount !== plan.amount) {
      this.invalidate(
        "paymentAmount",
        "Pending payment requires the exact plan amount.",
      );
    }
    if (!this.razorpayOrderId && (this.paymentAttemptGroupId || this.razorpayCheckoutCreatedAt || this.razorpayCheckoutExpiresAt)) {
      this.invalidate(
        "razorpayOrderId",
        "Pending payment requires a Razorpay order ID.",
      );
    }
    if (this.razorpayOrderId && !this.paymentAttemptGroupId) {
      this.invalidate(
        "paymentAttemptGroupId",
        "Payment attempt group is required.",
      );
    }
    if (this.razorpayOrderId && (!validDate(this.razorpayCheckoutCreatedAt) || !validDate(this.razorpayCheckoutExpiresAt))) {
      this.invalidate(
        "razorpayCheckoutExpiresAt",
        "Checkout expiry timestamp is required.",
      );
    }
    if (
      this.isModified("paymentStatus") &&
      !canStudentStartCheckout(this, now)
    ) {
      this.invalidate(
        "paymentStatus",
        "Student is not eligible to start checkout.",
      );
    }
  }
  if (this.flowVersion === 2 && this.isModified("paymentStatus") && this.paymentStatus === "paid" && hasStudentVerifiedPayment(this) && this.studentOpsApprovalStatus === "pending") {
    this.studentOpsStatus = "pending-review";
    this.internshipStatus = "payment-completed";
    if (!this.paymentReviewQueuedAt) this.paymentReviewQueuedAt = now;
    if (this.operationsSyncStatus !== "synced") this.operationsSyncStatus = "pending";
  }
  if (
    this.paymentStatus === "paid" &&
    (paymentChanged || planChanged) &&
    !this.paymentReconciliationRequired && !this.paymentRefundedAt && this.paymentRefundAmount === 0
  ) {
    if (!hasStudentVerifiedPayment(this)) {
      this.invalidate(
        "paymentStatus",
        "Paid status requires complete verified payment evidence.",
      );
    }
    if (
      !hasStudentMainAdminApproval(this) ||
      !hasStudentPassedAssessment(this)
    ) {
      this.invalidate(
        "paymentStatus",
        "Payment enrollment requires approval and assessment eligibility.",
      );
    }
  }
  if (
    this.isModified("studentOpsApprovalStatus") &&
    this.studentOpsApprovalStatus === "approved"
  ) {
    if (
      !hasStudentMainAdminApproval(this) ||
      !hasStudentPassedAssessment(this) ||
      !hasStudentVerifiedPayment(this)
    ) {
      this.invalidate(
        "studentOpsApprovalStatus",
        "Student Operations approval requires verified enrollment.",
      );
    }
    if (!this.studentOpsApprovedBy) {
      this.invalidate(
        "studentOpsApprovedBy",
        "Approving administrator is required.",
      );
    }
    if (!validDate(this.studentOpsApprovedAt)) {
      this.invalidate(
        "studentOpsApprovedAt",
        "Student Operations approval timestamp is required.",
      );
    }
  }
  if (
    this.isModified("credentialsGeneratedAt") &&
    validDate(this.credentialsGeneratedAt) &&
    !this.credentialsExpiresAt
  ) {
    this.credentialsExpiresAt = new Date(
      this.credentialsGeneratedAt.getTime() +
        STUDENT_FLOW_LIMITS.ASSESSMENT_CREDENTIALS_MS,
    );
  }
  if (
    this.isModified("loginEnabled") &&
    this.loginEnabled
  ) {
    if (
      !hasStudentMainAdminApproval(this) ||
      !this.studentId ||
      !this.credentialsGenerated ||
      (this.flowVersion === 2 && !hasStudentValidApplicantCredentials(this, now)) ||
      isStudentEnrollmentExpired(this, now)
    ) {
      this.invalidate(
        "loginEnabled",
        "Initial portal login requires valid approved credentials.",
      );
    }
  }
  if (
    this.isModified("internshipStartedAt") &&
    validDate(this.internshipStartedAt) &&
    plan &&
    !this.internshipEndsAt
  ) {
    this.internshipEndsAt = new Date(
      this.internshipStartedAt.getTime() +
        plan.days * STUDENT_FLOW_LIMITS.DAY_MS,
    );
  }
  if (
    validDate(this.internshipStartedAt) &&
    validDate(this.internshipEndsAt) &&
    this.internshipEndsAt.getTime() <=
      this.internshipStartedAt.getTime()
  ) {
    this.invalidate(
      "internshipEndsAt",
      "Internship end date must be after its start date.",
    );
  }
  if (
    plan &&
    validDate(this.internshipStartedAt) &&
    validDate(this.internshipEndsAt) &&
    (planChanged ||
      this.isModified("internshipStartedAt") ||
      this.isModified("internshipEndsAt"))
  ) {
    const expectedDuration =
      plan.days * STUDENT_FLOW_LIMITS.DAY_MS;
    const actualDuration =
      this.internshipEndsAt.getTime() -
      this.internshipStartedAt.getTime();
    if (actualDuration !== expectedDuration) {
      this.invalidate(
        "internshipEndsAt",
        "Internship duration must match the selected plan.",
      );
    }
  }
  const activatingInternship =
    this.isModified("internshipStatus") &&
    this.internshipStatus === "active";
  const activatingOperations =
    this.isModified("studentOpsStatus") &&
    this.studentOpsStatus === "active";
  const activatingDashboard =
    (this.isModified("dashboardStatus") &&
      this.dashboardStatus === "active") ||
    (this.isModified("dashboardLoginEnabled") &&
      this.dashboardLoginEnabled);
  if (
    activatingInternship ||
    activatingOperations ||
    activatingDashboard
  ) {
    if (!canStudentActivateDashboard(this)) {
      this.invalidate(
        "internshipStatus",
        "Activation requires approved and verified enrollment.",
      );
    }
    if (
      !validDate(this.internshipStartedAt) ||
      !isFutureDate(this.internshipEndsAt, now)
    ) {
      this.invalidate(
        "internshipEndsAt",
        "Activation requires a valid internship period.",
      );
    }
  }
  if (this.isModified("dashboardCredentialsGeneratedAt") && this.dashboardCredentialsGenerated) {
    if (!validDate(this.dashboardCredentialsGeneratedAt) || this.dashboardCredentialsGeneratedAt.getTime() > now.getTime()) {
      this.invalidate("dashboardCredentialsGeneratedAt", "Valid dashboard credential generation timestamp is required.");
    }
    if (!validDate(this.internshipEndsAt) || !isFutureDate(this.internshipEndsAt, now)) {
      this.invalidate("internshipEndsAt", "Dashboard credentials require an unexpired internship.");
    } else {
      this.dashboardCredentialsExpiresAt = this.internshipEndsAt;
    }
  }
  if (this.isModified("dashboardCredentialsRegenerationCount") && this.dashboardCredentialsRegenerationCount > 0) {
    if (!this.dashboardCredentialsRegeneratedBy || !validDate(this.dashboardCredentialsRegeneratedAt) || this.dashboardCredentialsRegeneratedAt.getTime() > now.getTime() || this.dashboardCredentialsRegenerationReason.trim().length < 10) {
      this.invalidate("dashboardCredentialsRegenerationReason", "Credential regeneration requires administrator audit evidence.");
    }
  }
  if (activatingDashboard) {
    if (
      !this.dashboardStudentId ||
      !this.dashboardCredentialsGenerated ||
      !validDate(this.dashboardCredentialsGeneratedAt) ||
      this.dashboardCredentialsGeneratedAt.getTime() > now.getTime() ||
      this.studentOpsStatus !== "active" ||
      this.internshipStatus !== "active" ||
      this.dashboardDeactivatedAt
    ) {
      this.invalidate(
        "dashboardLoginEnabled",
        "Dashboard activation requires valid credentials and active enrollment.",
      );
    }
  }
  if (
    (this.isModified("loginPasswordHash") || this.isModified("credentialsGenerated") || this.isModified("loginEnabled")) &&
    this.isSelected("loginPasswordHash") &&
    this.credentialsGenerated &&
    !this.loginPasswordHash
  ) {
    this.invalidate(
      "loginPasswordHash",
      "Generated credentials require a password hash.",
    );
  }
  if (
    (this.isModified("dashboardPasswordHash") || this.isModified("dashboardCredentialsGenerated") || this.isModified("dashboardLoginEnabled")) &&
    this.isSelected("dashboardPasswordHash") &&
    this.dashboardCredentialsGenerated &&
    !this.dashboardPasswordHash
  ) {
    this.invalidate(
      "dashboardPasswordHash",
      "Dashboard credentials require a password hash.",
    );
  }
  if (this.isActive === false || this.adminApprovalStatus === "rejected" || this.applicationStatus === "rejected" || this.applicationStatus === "expired") {
    this.loginEnabled = false;
    this.dashboardLoginEnabled = false;
    if (this.dashboardStatus === "active") this.dashboardStatus = "suspended";
  }
  if (
    this.paymentStatus === "refunded" ||
    this.paymentReconciliationRequired === true ||
    this.paymentRefundAmount > 0 ||
    Boolean(this.paymentRefundedAt) ||
    this.adminApprovalStatus === "rejected" ||
    this.studentOpsApprovalStatus === "rejected" ||
    this.studentOpsStatus === "suspended" ||
    this.studentOpsStatus === "expired" ||
    this.internshipStatus === "expired" ||
    this.internshipStatus === "rejected"
  ) {
    this.dashboardLoginEnabled = false;
    if (this.dashboardStatus === "active") {
      this.dashboardStatus = "suspended";
    }
  }
  if (
    this.isModified("certificateStatus") &&
    ["generated", "verified"].includes(
      this.certificateStatus,
    )
  ) {
    if (!this.certificateId) {
      this.invalidate(
        "certificateId",
        "Certificate ID is required.",
      );
    }
    if (!validDate(this.certificateGeneratedAt)) {
      this.invalidate(
        "certificateGeneratedAt",
        "Certificate generation timestamp is required.",
      );
    }
  }
  },
);
// The first assignment must win even when two approvals read the same empty ID.
StudentSchema.pre("save", function (this: mongoose.HydratedDocument<StudentDocument>) {
  if (this.isNew || !this.isModified("dashboardStudentId")) return;
  if (!this.dashboardStudentId || this.studentOpsApprovalStatus !== "approved") {
    throw new Error("Permanent Intern ID cannot be removed or assigned before approval.");
  }
  this.$where = { ...this.$where, dashboardStudentId: { $in: [null, "", this.dashboardStudentId] } };
});

StudentSchema.pre("save", async function (this: mongoose.HydratedDocument<StudentDocument>) {
  if (this.isNew || this.flowVersion !== 2 || !["credentialsGeneratedAt", "credentialsExpiresAt", "applicantId", "applicationId"].some(path => this.isModified(path))) return;
  const previous = await StudentModel.findById(this._id).select("credentialsGeneratedAt credentialsExpiresAt applicantId applicationId").session(this.$session() ?? null).lean().exec();
  if (!previous) throw new Error("Original applicant identity could not be verified.");
  const original: StudentFlowRecord = previous;
  for (const path of ["credentialsGeneratedAt", "credentialsExpiresAt"] as const) {
    if (validDate(original[path]) && (!validDate(this[path]) || original[path].getTime() !== this[path].getTime())) throw new Error("Original applicant credential timestamps cannot be changed.");
  }
  for (const path of ["applicantId", "applicationId"] as const) {
    if (original[path] && original[path] !== this[path]) throw new Error("Original applicant identity cannot be changed.");
  }
});

StudentSchema.pre(
  ["updateOne", "updateMany", "findOneAndUpdate"],
  function validateStudentUpdate() {
    this.setOptions({
      runValidators: true,
      context: "query",
    });
    const update = this.getUpdate();
    for (const [op, changes] of Object.entries(update ?? {})) {
      const paths = op.startsWith("$") ? Object.keys(changes ?? {}) : [op];
      if (op === "$rename") paths.push(...Object.values(changes ?? {}).map(String));
      if (paths.some(path => path.split(".")[0] === "dashboardStudentId")) {
        throw new Error("Permanent Intern ID can only be issued during enrollment.");
      }
    }
    if (Array.isArray(update)) {
      throw new Error(
        "Aggregation pipeline updates are not permitted for student records.",
      );
    }
  },
);
StudentSchema.pre(["replaceOne", "findOneAndReplace"], function () {
  throw new Error("Student record replacement is not permitted.");
});
StudentSchema.index({ selectionAttemptId: 1 }, { unique: true, partialFilterExpression: { flowVersion: 2, selectionAttemptId: { $type: "objectId" } } });
StudentSchema.index({ applicantId: 1 }, { unique: true, sparse: true });
StudentSchema.index({ applicationDomain: 1, adminApprovalStatus: 1, assessmentStatus: 1 });
StudentSchema.index({ applicationDomain: 1, studentOpsStatus: 1, paymentStatus: 1, createdAt: -1 });
StudentSchema.index({ enrolledDomain: 1, dashboardStatus: 1 });
export { StudentSchema };
const existingStudentModel = mongoose.models.Student as
  | Model<StudentDocument>
  | undefined;
const StudentModel: Model<StudentDocument> =
  existingStudentModel ??
  mongoose.model<StudentDocument>(
    "Student",
    StudentSchema,
  );
export default StudentModel;
