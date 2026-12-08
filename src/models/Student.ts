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
    amount: 499,
    amountInPaise: 49900,
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    legacyName: "3 months",
    name: "3 Months",
    months: 3,
    days: 90,
    amount: 999,
    amountInPaise: 99900,
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    legacyName: "6 months",
    name: "6 Months",
    months: 6,
    days: 180,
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
        /^[^\s@]+@[^\s@]+.[^\s@]+$/,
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
      enum: [36],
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
      index: true,
    },
    checkoutLifecycleStatus: {
      type: String,
      enum: ["none", "created", "pending", "cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"],
      default: "none",
    },
    checkoutRevision: integerField(),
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
export function hasStudentMainAdminApproval(
  student: StudentFlowRecord,
): boolean {
  return (
    student.isActive === true &&
    Boolean(student.applicationId) &&
    student.applicationStatus === "approved" &&
    student.adminApprovalStatus === "approved" &&
    Boolean(student.adminApprovedBy) &&
    validDate(student.adminApprovedAt) &&
    student.adminApprovedAt.getTime() <= Date.now()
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
    student.assessmentScore >= 36 &&
    (student.assessmentPassingScore == null || student.assessmentPassingScore === 36) &&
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
      student.internshipSelectionDeadlineAt.getTime() !== deadline) return null;
  return new Date(deadline);
}
export function isStudentEnrollmentExpired(student: StudentFlowRecord, now = new Date()): boolean {
  if (hasStudentVerifiedPayment(student)) return false;
  if (student.journeyExpired || student.initialCredentialsRevokedAt || student.internshipSelectionWindowExpired) return true;
  if (hasStudentPassedAssessment(student)) {
    const deadline = getStudentSelectionDeadline(student);
    return !deadline || deadline.getTime() <= now.getTime();
  }
  return !isFutureDate(student.credentialsExpiresAt, now) ||
    Boolean(student.journeyExpiresAt && !isFutureDate(student.journeyExpiresAt, now));
}
export function canStudentReplaceInternshipPlan(student: StudentFlowRecord, now = new Date()): boolean {
  return canStudentSelectInternshipPlan(student, now) &&
    !student.razorpayOrderId && !student.razorpayPaymentId && !student.paymentAttemptGroupId &&
    !student.paymentCompletedAt && !student.paymentVerifiedAt && !student.paymentRefundedAt &&
    !student.paymentReconciliationRequired &&
    !["created", "pending", "verified", "reconciliation-required"].includes(student.checkoutLifecycleStatus ?? "none");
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
    student.internshipSelectionDeadlineAt.getTime() === student.resultDeclaredAt.getTime() + STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS &&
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
    Boolean(student.razorpayOrderId) &&
    Boolean(student.paymentAttemptGroupId) &&
    !["cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"].includes(student.checkoutLifecycleStatus ?? "none") &&
    validDate(student.razorpayCheckoutCreatedAt) &&
    validDate(student.razorpayCheckoutExpiresAt) &&
    student.razorpayCheckoutCreatedAt.getTime() <= now.getTime() &&
    student.razorpayCheckoutExpiresAt.getTime() > student.razorpayCheckoutCreatedAt.getTime() &&
    student.razorpayCheckoutExpiresAt.getTime() <= student.razorpayCheckoutCreatedAt.getTime() + STUDENT_FLOW_LIMITS.PAYMENT_CHECKOUT_MS &&
    validDate(student.internshipSelectionDeadlineAt) &&
    student.razorpayCheckoutExpiresAt.getTime() <= student.internshipSelectionDeadlineAt.getTime() &&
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
    student.accountLocked !== true &&
    student.studentOpsApprovalStatus === "pending" &&
    student.studentOpsStatus === "pending-review"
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
    Boolean(student.studentOpsApprovedBy) &&
    validDate(student.studentOpsApprovedAt) &&
    student.studentOpsApprovedAt.getTime() <= Date.now() &&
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
    /^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(student.dashboardStudentId ?? "") &&
    student.studentOpsStatus === "active" &&
    student.internshipStatus === "active" &&
    validDate(student.internshipStartedAt) &&
    student.internshipStartedAt.getTime() <= now.getTime() &&
    validDate(student.internshipEndsAt) &&
    student.internshipEndsAt.getTime() - student.internshipStartedAt.getTime() === (getStudentInternshipPlan(student.internshipPlanCode || student.internshipPlan)?.days ?? 0) * STUDENT_FLOW_LIMITS.DAY_MS &&
    isFutureDate(student.internshipEndsAt, now) &&
    validDate(student.dashboardCredentialsGeneratedAt) &&
    student.dashboardCredentialsGeneratedAt.getTime() <= now.getTime() &&
    !student.dashboardDeactivatedAt &&
    !isFutureDate(student.dashboardLockedUntil, now)
  );
}
export function canStudentAccessInitialPortal(
  student: StudentFlowRecord,
  now = new Date(),
): boolean {
  return (
    hasStudentMainAdminApproval(student) &&
    student.loginEnabled === true &&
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
StudentSchema.pre(
  "validate",
  function validateStudentFlow(
    this: mongoose.HydratedDocument<StudentDocument>,
  ) {
  const now = new Date();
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
      this.internshipSelectionDeadlineAt.getTime() !== this.resultDeclaredAt.getTime() + STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS)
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
    this.razorpayCheckoutExpiresAt = new Date(
      this.razorpayCheckoutCreatedAt.getTime() +
        STUDENT_FLOW_LIMITS.PAYMENT_CHECKOUT_MS,
    );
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
  if (
    this.paymentStatus === "paid" &&
    (paymentChanged || planChanged)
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
StudentSchema.pre(
  ["updateOne", "updateMany", "findOneAndUpdate"],
  function validateStudentUpdate() {
    this.setOptions({
      runValidators: true,
      context: "query",
    });
    const update = this.getUpdate();
    if (Array.isArray(update)) {
      throw new Error(
        "Aggregation pipeline updates are not permitted for student records.",
      );
    }
  },
);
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
