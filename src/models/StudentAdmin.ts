import "server-only";
import {
  Schema,
  type Connection,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from "mongoose";
import { canStudentOperationsApprove, canStudentOperationsGenerateCredentials } from "./StudentOperations";
import { getStudentConnection } from "@/lib/student-db";
const COLLECTION_NAME = "studentadmins";
const MODEL_NAME = "StudentAdmin";
const STUDENT_ADMIN_ROLE = "Student Operations Admin" as const;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])$/;
const ADMIN_ID_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,49}$/;
const PHONE_PATTERN = /^\+?[1-9]\d{6,14}$/;
const OTP_HASH_PATTERN = /^[a-f0-9]{64}$/i;
export const STUDENT_ADMIN_SECURITY_LIMITS = Object.freeze({
  OTP_LENGTH: 6,
  OTP_EXPIRY_MINUTES: 10,
  OTP_MAX_ATTEMPTS: 5,
  OTP_MAX_RESENDS: 5,
  OTP_RESEND_COOLDOWN_SECONDS: 60,
  MAX_LOGIN_ATTEMPTS: 5,
  ACCOUNT_LOCK_MINUTES: 30,
  MIN_PASSWORD_LENGTH: 10,
  MAX_PASSWORD_LENGTH: 128,
});
export const STUDENT_ADMIN_PERMISSIONS = [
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
  "manageInternshipProjects",
  "reviewCertificates",
  "viewAuditHistory",
  "manageInternshipAssessments",
  "evaluateInternshipAssessments",
  "manageInternshipCoding",
  "evaluateInternshipCoding",
  "evaluateInternshipTasks",
  "evaluateInternshipProjects",
  "manageMentorConnect",
  "manageInternshipPlacement",
  "issueInternshipCertificates",
  "revokeInternshipCertificates",
  "manageEmailCenter",
  "sendInternshipInvitations",
] as const;
export type StudentAdminPermission =
  (typeof STUDENT_ADMIN_PERMISSIONS)[number];
export type StudentAdminRegistrationStatus =
  | "pending-verification"
  | "active"
  | "suspended";
export type StudentAdminApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "revoked";
export type StudentAdminRole = typeof STUDENT_ADMIN_ROLE;
export type StudentAdminPermissionMap = Partial<
  Record<StudentAdminPermission, boolean>
>;
export const STUDENT_ADMIN_DEFAULT_PERMISSIONS = Object.freeze({
  dashboard: true,
  students: true,
  applications: true,
  internships: true,
  payments: true,
  certificates: true,
  reports: true,
  settings: false,
  reviewVerifiedPayments: false,
  approveInternships: false,
  rejectInternships: false,
  generateDashboardCredentials: false,
  activateStudentDashboard: false,
  suspendStudentDashboard: false,
  manageInternshipTasks: false,
  manageInternshipProjects: false,
  reviewCertificates: false,
  viewAuditHistory: false,
  manageInternshipAssessments: false,
  evaluateInternshipAssessments: false,
  manageInternshipCoding: false,
  evaluateInternshipCoding: false,
  evaluateInternshipTasks: false,
  evaluateInternshipProjects: false,
  manageMentorConnect: false,
  manageInternshipPlacement: false,
  issueInternshipCertificates: false,
  revokeInternshipCertificates: false,
  manageEmailCenter: false,
  sendInternshipInvitations: false,
} satisfies Record<StudentAdminPermission, boolean>);
export const STUDENT_ADMIN_MAIN_ADMIN_ONLY_PERMISSIONS = Object.freeze([
  "issueInternshipCertificates",
  "revokeInternshipCertificates",
] as const);

function isMainAdminOnlyPermission(permission: StudentAdminPermission): boolean {
  return (STUDENT_ADMIN_MAIN_ADMIN_ONLY_PERMISSIONS as readonly StudentAdminPermission[]).includes(permission);
}

const SENSITIVE_PERMISSIONS = new Set<StudentAdminPermission>([
  "settings",
  "reviewVerifiedPayments",
  "approveInternships",
  "rejectInternships",
  "generateDashboardCredentials",
  "activateStudentDashboard",
  "suspendStudentDashboard",
  "manageInternshipTasks",
  "manageInternshipProjects",
  "reviewCertificates",
  "viewAuditHistory",
  "manageInternshipAssessments",
  "evaluateInternshipAssessments",
  "manageInternshipCoding",
  "evaluateInternshipCoding",
  "evaluateInternshipTasks",
  "evaluateInternshipProjects",
  "manageMentorConnect",
  "manageInternshipPlacement",
  "issueInternshipCertificates",
  "revokeInternshipCertificates",
  "manageEmailCenter",
  "sendInternshipInvitations",
]);
export const PERMISSION_DEPENDENCIES: Partial<
  Record<StudentAdminPermission, readonly StudentAdminPermission[]>
> = {
  reviewVerifiedPayments: ["payments"],
  approveInternships: [
    "students",
    "internships",
    "payments",
    "reviewVerifiedPayments",
  ],
  rejectInternships: ["students", "internships"],
  generateDashboardCredentials: [
    "students",
    "internships",
    "approveInternships",
  ],
  activateStudentDashboard: [
    "dashboard",
    "generateDashboardCredentials",
  ],
  suspendStudentDashboard: ["students"],
  manageInternshipTasks: ["internships"],
  manageInternshipProjects: ["internships"],
  reviewCertificates: ["certificates"],
  manageInternshipAssessments: ["internships"],
  evaluateInternshipAssessments: ["manageInternshipAssessments"],
  manageInternshipCoding: ["internships"],
  evaluateInternshipCoding: ["manageInternshipCoding"],
  evaluateInternshipTasks: ["manageInternshipTasks"],
  evaluateInternshipProjects: ["manageInternshipProjects"],
  manageMentorConnect: ["students", "internships"], manageInternshipPlacement: ["students", "internships"],
  issueInternshipCertificates: ["reviewCertificates"],
  revokeInternshipCertificates: ["reviewCertificates"],
  manageEmailCenter: ["applications", "internships"],
  sendInternshipInvitations: ["manageEmailCenter"],
};
function isValidDate(value: unknown): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}
function isHistoricalDate(
  value: unknown,
  now = Date.now(),
): value is Date {
  return isValidDate(value) && value.getTime() <= now;
}
function normalizeText(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFKC").replace(/\u0000/g, "").trim()
    : "";
}
function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
function nullableDate() {
  return {
    type: Date,
    default: null,
    validate: {
      validator: (value: unknown) =>
        value == null || isValidDate(value),
      message: "Invalid date value.",
    },
  };
}
function optionalText(maxlength = 120) {
  return {
    type: String,
    trim: true,
    default: "",
    maxlength,
  };
}
function nonNegativeInteger(max = Number.MAX_SAFE_INTEGER) {
  return {
    type: Number,
    default: 0,
    min: 0,
    max,
    validate: {
      validator: Number.isSafeInteger,
      message: "Value must be a valid whole number.",
    },
  };
}
function isValidPasswordHash(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.length >= 20 &&
    value.length <= 4096 &&
    value.startsWith("scrypt$") &&
    !/[\r\n\u0000]/.test(value)
  );
}
function sanitizeAdminResult(
  _document: unknown,
  result: Record<string, unknown>,
) {
  delete result.password;
  delete result.emailOtpHash;
  delete result.emailOtpExpiresAt;
  delete result.emailOtpAttempts;
  delete result.emailOtpResendCount;
  delete result.emailOtpSentAt;
  delete result.auditHistory;
  return result;
}
const PermissionSchema = new Schema(
  {
    manageInternshipAssessments: { type: Boolean, default: false },
    evaluateInternshipAssessments: { type: Boolean, default: false },
    manageInternshipCoding: { type: Boolean, default: false },
    evaluateInternshipCoding: { type: Boolean, default: false },
    evaluateInternshipTasks: { type: Boolean, default: false },
    evaluateInternshipProjects: { type: Boolean, default: false },
    manageMentorConnect: { type: Boolean, default: false },
    manageInternshipPlacement: { type: Boolean, default: false },
    issueInternshipCertificates: { type: Boolean, default: false },
    revokeInternshipCertificates: { type: Boolean, default: false },
    manageEmailCenter: { type: Boolean, default: false },
    sendInternshipInvitations: { type: Boolean, default: false },
    dashboard: { type: Boolean, default: true },
    students: { type: Boolean, default: true },
    applications: { type: Boolean, default: true },
    internships: { type: Boolean, default: true },
    payments: { type: Boolean, default: true },
    certificates: { type: Boolean, default: true },
    reports: { type: Boolean, default: true },
    settings: { type: Boolean, default: false },
    reviewVerifiedPayments: { type: Boolean, default: false },
    approveInternships: { type: Boolean, default: false },
    rejectInternships: { type: Boolean, default: false },
    generateDashboardCredentials: {
      type: Boolean,
      default: false,
    },
    activateStudentDashboard: {
      type: Boolean,
      default: false,
    },
    suspendStudentDashboard: {
      type: Boolean,
      default: false,
    },
    manageInternshipTasks: {
      type: Boolean,
      default: false,
    },
    manageInternshipProjects: {
      type: Boolean,
      default: false,
    },
    reviewCertificates: {
      type: Boolean,
      default: false,
    },
    viewAuditHistory: {
      type: Boolean,
      default: false,
    },
  },
  {
    _id: false,
    strict: "throw",
    minimize: false,
  },
);
const SecuritySchema = new Schema(
  {
    loginAttempts: nonNegativeInteger(100),
    accountLocked: { type: Boolean, default: false },
    lockedUntil: nullableDate(),
    passwordChangedAt: nullableDate(),
    lastPasswordResetAt: nullableDate(),
    lastFailedLoginAt: nullableDate(),
    lastSuccessfulLoginAt: nullableDate(),
    sessionVersion: nonNegativeInteger(),
    sessionsRevokedAt: nullableDate(),
    lastSecurityReviewAt: nullableDate(),
    lastSecurityReviewBy: optionalText(120),
    requiresPasswordChange: {
      type: Boolean,
      default: false,
    },
  },
  {
    _id: false,
    strict: "throw",
    minimize: false,
  },
);
const AuditEntrySchema = new Schema(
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
    reason: optionalText(500),
    targetStudentId: optionalText(120),
    targetApplicationId: optionalText(120),
    referenceId: optionalText(120),
    createdAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    _id: false,
    strict: "throw",
    minimize: false,
  },
);
const StudentAdminSchema = new Schema(
  {
    adminId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
      minlength: 4,
      maxlength: 40,
      match: ADMIN_ID_PATTERN,
      immutable: true,
    },
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 30,
      match: USERNAME_PATTERN,
      immutable: true,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
      set: normalizeText,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: EMAIL_PATTERN,
      immutable: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
      minlength: 20,
      maxlength: 4096,
      validate: {
        validator: isValidPasswordHash,
        message: "Unsupported password hash.",
      },
    },
    role: {
      type: String,
      required: true,
      enum: [STUDENT_ADMIN_ROLE],
      default: STUDENT_ADMIN_ROLE,
      immutable: true,
    },
    designation: {
      type: String,
      trim: true,
      maxlength: 120,
      default: "Student Operations Administrator",
    },
    department: {
      type: String,
      trim: true,
      maxlength: 120,
      default: "Student Operations",
    },
    phone: {
      type: String,
      trim: true,
      maxlength: 20,
      default: "",
      set: (value: unknown) =>
        normalizeText(value).replace(/[\s()-]/g, ""),
      validate: {
        validator: (value: string) =>
          value === "" || PHONE_PATTERN.test(value),
        message: "Invalid phone number.",
      },
    },
    registrationSource: {
      type: String,
      enum: ["private-self-registration"],
      default: "private-self-registration",
      immutable: true,
    },
    registrationStatus: {
      type: String,
      enum: ["pending-verification", "active", "suspended"],
      default: "pending-verification",
      index: true,
    },
    isActive: {
      type: Boolean,
      default: false,
      index: true,
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
      index: true,
    },
    emailVerifiedAt: nullableDate(),
    registrationCompletedAt: nullableDate(),
    emailOtpHash: {
      type: String,
      default: null,
      select: false,
      maxlength: 256,
      validate: {
        validator: (value: string | null) =>
          value === null ||
          value === "" ||
          OTP_HASH_PATTERN.test(value),
        message: "Invalid OTP hash.",
      },
    },
    emailOtpExpiresAt: {
      ...nullableDate(),
      index: true,
    },
    emailOtpAttempts: nonNegativeInteger(10),
    emailOtpSentAt: nullableDate(),
    emailOtpResendCount: nonNegativeInteger(20),
    mainAdminApprovalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected", "revoked"],
      default: "pending",
      index: true,
    },
    mainAdminApprovedAt: nullableDate(),
    mainAdminApprovedBy: optionalText(120),
    mainAdminReviewedAt: nullableDate(),
    mainAdminReviewedBy: optionalText(120),
    mainAdminApprovalReason: optionalText(1000),
    mainAdminRejectedAt: nullableDate(),
    mainAdminRejectedBy: optionalText(120),
    mainAdminRevokedAt: nullableDate(),
    mainAdminRevokedBy: optionalText(120),
    mainAdminRevocationReason: optionalText(1000),
    permissions: {
      type: PermissionSchema,
      default: () => ({
        ...STUDENT_ADMIN_DEFAULT_PERMISSIONS,
      }),
    },
    permissionsVersion: {
      ...nonNegativeInteger(),
      min: 1,
      default: 1,
    },
    permissionsUpdatedAt: nullableDate(),
    permissionsUpdatedBy: optionalText(120),
    permissionsUpdateReason: optionalText(500),
    security: {
      type: SecuritySchema,
      default: () => ({}),
    },
    suspendedAt: nullableDate(),
    suspendedBy: optionalText(120),
    suspensionReason: optionalText(1000),
    lastLogin: nullableDate(),
    loginCount: nonNegativeInteger(),
    lastActivityAt: nullableDate(),
    createdBy: {
      type: String,
      trim: true,
      maxlength: 100,
      default: "private-self-registration",
      immutable: true,
    },
    updatedBy: {
      type: String,
      trim: true,
      maxlength: 100,
      default: "private-self-registration",
    },
    auditHistory: {
      type: [AuditEntrySchema],
      default: () => [],
      select: false,
      validate: {
        validator: (value: unknown[]) =>
          Array.isArray(value) && value.length <= 200,
        message: "Administrator audit history limit exceeded.",
      },
    },
  },
  {
    timestamps: true,
    collection: COLLECTION_NAME,
    strict: "throw",
    versionKey: false,
    minimize: false,
    autoIndex: process.env.NODE_ENV !== "production",
    toJSON: {
      virtuals: false,
      transform: sanitizeAdminResult,
    },
    toObject: {
      virtuals: false,
      transform: sanitizeAdminResult,
    },
  },
);
StudentAdminSchema.pre("validate", function (
  this: HydratedDocument<InferSchemaType<typeof StudentAdminSchema>>,
) {
  const now = Date.now();
  const registrationChanged = this.isNew || ["registrationStatus", "isActive", "isEmailVerified", "emailVerifiedAt", "registrationCompletedAt"].some((field) => this.isModified(field));
  const otpChanged = this.isNew || ["emailOtpHash", "emailOtpSentAt", "emailOtpExpiresAt"].some((field) => this.isModified(field));
  if (
    this.isModified("password") &&
    !isValidPasswordHash(this.password)
  ) {
    this.invalidate("password", "Unsupported password hash.");
  }
  if (this.role !== STUDENT_ADMIN_ROLE) {
    this.invalidate("role", "Invalid administrator role.");
  }
  if (
    this.registrationStatus === "active" &&
    (!this.isActive ||
      !this.isEmailVerified ||
      !isHistoricalDate(this.emailVerifiedAt, now) ||
      (registrationChanged && !isHistoricalDate(this.registrationCompletedAt, now)) ||
      (this.registrationCompletedAt != null && !isHistoricalDate(this.registrationCompletedAt, now)))
  ) {
    this.invalidate(
      "registrationStatus",
      "Active accounts require completed email verification.",
    );
  }
  if (
    this.registrationStatus === "pending-verification" &&
    (this.isActive || this.isEmailVerified)
  ) {
    this.invalidate(
      "registrationStatus",
      "Pending registrations cannot be active or verified.",
    );
  }
  if (this.isActive && !this.isEmailVerified) {
    this.invalidate(
      "isActive",
      "Email verification is required.",
    );
  }
  if (
    this.isEmailVerified &&
    !isHistoricalDate(this.emailVerifiedAt, now)
  ) {
    this.invalidate(
      "emailVerifiedAt",
      "A valid verification timestamp is required.",
    );
  }
  if (
    this.registrationStatus === "suspended" &&
    this.isActive
  ) {
    this.invalidate(
      "isActive",
      "Suspended accounts cannot remain active.",
    );
  }
  if (
    this.registrationStatus === "suspended" &&
    this.isModified("registrationStatus") &&
    (!hasText(this.suspendedBy) ||
      !hasText(this.suspensionReason) ||
      !isHistoricalDate(this.suspendedAt, now))
  ) {
    this.invalidate(
      "suspensionReason",
      "Suspension requires administrator details and a reason.",
    );
  }
  if (
    this.isModified("emailOtpHash") &&
    this.emailOtpHash
  ) {
    if (
      !OTP_HASH_PATTERN.test(this.emailOtpHash) ||
      !isValidDate(this.emailOtpExpiresAt) ||
      !isHistoricalDate(this.emailOtpSentAt, now) ||
      this.registrationStatus !== "pending-verification"
    ) {
      this.invalidate(
        "emailOtpHash",
        "Invalid registration OTP state.",
      );
    }
  }
  if (
    otpChanged &&
    isValidDate(this.emailOtpSentAt) &&
    isValidDate(this.emailOtpExpiresAt)
  ) {
    const duration =
      this.emailOtpExpiresAt.getTime() -
      this.emailOtpSentAt.getTime();
    if (
      duration <= 0 ||
      duration >
        STUDENT_ADMIN_SECURITY_LIMITS.OTP_EXPIRY_MINUTES *
          60 *
          1000
    ) {
      this.invalidate(
        "emailOtpExpiresAt",
        "OTP validity cannot exceed ten minutes.",
      );
    }
  }
  if (this.mainAdminApprovalStatus === "approved") {
    if (
      !this.isEmailVerified ||
      !hasText(this.mainAdminApprovedBy) ||
      !isHistoricalDate(this.mainAdminApprovedAt, now) ||
      normalizeText(this.mainAdminApprovedBy).toUpperCase() === this.adminId
    ) {
      this.invalidate(
        "mainAdminApprovalStatus",
        "Valid independent Main Admin approval is required.",
      );
    }
  }
  if (
    this.mainAdminApprovalStatus === "rejected" &&
    (!hasText(this.mainAdminRejectedBy) ||
      !hasText(this.mainAdminApprovalReason) ||
      !isHistoricalDate(this.mainAdminRejectedAt, now))
  ) {
    this.invalidate(
      "mainAdminApprovalStatus",
      "Rejection requires reviewer details and a reason.",
    );
  }
  if (
    this.mainAdminApprovalStatus === "revoked" &&
    (!hasText(this.mainAdminRevokedBy) ||
      !hasText(this.mainAdminRevocationReason) ||
      !isHistoricalDate(this.mainAdminRevokedAt, now))
  ) {
    this.invalidate(
      "mainAdminApprovalStatus",
      "Revocation requires reviewer details and a reason.",
    );
  }
  if (this.permissions) {
    for (const permission of STUDENT_ADMIN_MAIN_ADMIN_ONLY_PERMISSIONS) {
      if (this.permissions[permission] === true && (this.isNew || this.isModified("permissions"))) {
        this.invalidate(`permissions.${permission}`, "This operation is reserved for Main Admin.");
      }
    }
    for (const permission of SENSITIVE_PERMISSIONS) {
      if (
        this.permissions[permission] === true &&
        this.mainAdminApprovalStatus !== "approved"
      ) {
        this.invalidate(
          `permissions.${permission}`,
          "Main Admin approval is required.",
        );
      }
    }
    for (const permission of STUDENT_ADMIN_PERMISSIONS) {
      if (this.permissions[permission] !== true) {
        continue;
      }
      const dependencies =
        PERMISSION_DEPENDENCIES[permission] ?? [];
      for (const dependency of dependencies) {
        if (this.permissions[dependency] !== true) {
          this.invalidate(
            `permissions.${permission}`,
            `Required permission missing: ${dependency}.`,
          );
        }
      }
    }
  }
  if (
    !this.isNew &&
    this.isModified("permissions") &&
    (!hasText(this.permissionsUpdatedBy) ||
      normalizeText(this.permissionsUpdatedBy).toUpperCase() === this.adminId ||
      !hasText(this.permissionsUpdateReason) ||
      !isHistoricalDate(this.permissionsUpdatedAt, now))
  ) {
    this.invalidate(
      "permissionsUpdatedBy",
      "Permission changes require administrator details and a reason.",
    );
  }
  if (!this.isNew && this.isModified("permissions") && !this.isModified("permissionsVersion")) {
    this.invalidate("permissionsVersion", "Permission changes require a new permission version.");
  }
  if (!this.isNew && ["password", "mainAdminApprovalStatus", "registrationStatus", "isActive", "security.requiresPasswordChange"].some((field) => this.isModified(field)) && !this.isModified("security.sessionVersion")) {
    this.invalidate("security.sessionVersion", "Security changes require a new session version.");
  }
  if (
    this.security?.accountLocked === true &&
    !isValidDate(this.security.lockedUntil)
  ) {
    this.invalidate(
      "security.lockedUntil",
      "Locked accounts require a lock expiration timestamp.",
    );
  }
  const historicalDates = [
    ["emailVerifiedAt", this.emailVerifiedAt],
    ["registrationCompletedAt", this.registrationCompletedAt],
    ["mainAdminApprovedAt", this.mainAdminApprovedAt],
    ["mainAdminReviewedAt", this.mainAdminReviewedAt],
    ["mainAdminRejectedAt", this.mainAdminRejectedAt],
    ["mainAdminRevokedAt", this.mainAdminRevokedAt],
    ["permissionsUpdatedAt", this.permissionsUpdatedAt],
    ["suspendedAt", this.suspendedAt],
    ["lastLogin", this.lastLogin],
    ["lastActivityAt", this.lastActivityAt],
  ] as const;
  for (const [field, value] of historicalDates) {
    if (isValidDate(value) && value.getTime() > now) {
      this.invalidate(
        field,
        "Historical timestamps cannot be in the future.",
      );
    }
  }
});
function assertSafeAdministratorUpdate(update: unknown): void {
  if (!update || typeof update !== "object" || Array.isArray(update)) throw new Error("Invalid administrator update.");
  const record = update as Record<string, unknown>;
  const set = (record.$set ?? {}) as Record<string, unknown>;
  const inc = (record.$inc ?? {}) as Record<string, unknown>;
  const paths = [...Object.keys(record).filter((key) => !key.startsWith("$")), ...Object.keys(set)];
  const permissionChange = paths.some((key) => key === "permissions" || key.startsWith("permissions."));
  const securityChange = paths.some((key) => ["password", "mainAdminApprovalStatus", "registrationStatus", "isActive", "security", "security.requiresPasswordChange"].includes(key));
  for (const [operator, value] of Object.entries(record)) {
    if (!operator.startsWith("$") || operator === "$set" || operator === "$inc") continue;
    if (value && typeof value === "object" && Object.keys(value).some((key) => /^(permissions(?:\.|$)|permissionsVersion$|mainAdmin|security(?:\.|$)|password$|registrationStatus$|isActive$)/.test(key))) throw new Error("Unsupported security update operator.");
  }
  if (permissionChange) {
    if (inc.permissionsVersion !== 1) throw new Error("Permission updates require an atomic version increment.");
    const permissions = set.permissions ?? record.permissions;
    for (const permission of STUDENT_ADMIN_MAIN_ADMIN_ONLY_PERMISSIONS) {
      if (set[`permissions.${permission}`] === true || record[`permissions.${permission}`] === true || (permissions && typeof permissions === "object" && (permissions as Record<string, unknown>)[permission] === true)) throw new Error("This operation is reserved for Main Admin.");
    }
  }
  if (securityChange && inc["security.sessionVersion"] !== 1) throw new Error("Security updates require an atomic session version increment.");
}

StudentAdminSchema.pre("updateOne", function () {
  this.setOptions({
    runValidators: true,
    strict: "throw",
  });
  if (Array.isArray(this.getUpdate()) || this.getOptions().upsert) {
    throw new Error("Update pipelines and administrator upserts are not permitted.");
  }
  assertSafeAdministratorUpdate(this.getUpdate());
});
StudentAdminSchema.pre("updateMany", function () {
  this.setOptions({
    runValidators: true,
    strict: "throw",
  });
  if (Array.isArray(this.getUpdate()) || this.getOptions().upsert) {
    throw new Error("Update pipelines and administrator upserts are not permitted.");
  }
  assertSafeAdministratorUpdate(this.getUpdate());
});
StudentAdminSchema.pre("findOneAndUpdate", function () {
  this.setOptions({
    runValidators: true,
    strict: "throw",
  });
  if (Array.isArray(this.getUpdate()) || this.getOptions().upsert) {
    throw new Error("Update pipelines and administrator upserts are not permitted.");
  }
  assertSafeAdministratorUpdate(this.getUpdate());
});
StudentAdminSchema.pre("replaceOne", function () {
  throw new Error("Administrator document replacement is not permitted.");
});
StudentAdminSchema.pre("findOneAndReplace", function () {
  throw new Error("Administrator document replacement is not permitted.");
});
StudentAdminSchema.index(
  {
    role: 1,
    isActive: 1,
    registrationStatus: 1,
  },
  {
    name: "student_admin_role_status",
  },
);
StudentAdminSchema.index(
  {
    "security.accountLocked": 1,
    "security.lockedUntil": 1,
  },
  {
    name: "student_admin_lock_lookup",
  },
);
StudentAdminSchema.index(
  {
    emailOtpExpiresAt: 1,
    registrationStatus: 1,
  },
  {
    name: "student_admin_otp_expiry_status",
  },
);
StudentAdminSchema.index(
  { createdAt: -1 },
  { name: "student_admin_created_at" },
);
StudentAdminSchema.index(
  {
    mainAdminApprovalStatus: 1,
    registrationStatus: 1,
    createdAt: -1,
  },
  {
    name: "student_admin_main_approval_queue",
  },
);
StudentAdminSchema.index(
  {
    mainAdminApprovedBy: 1,
    mainAdminApprovedAt: -1,
  },
  {
    name: "student_admin_approved_by",
  },
);
StudentAdminSchema.index(
  {
    isActive: 1,
    isEmailVerified: 1,
    mainAdminApprovalStatus: 1,
  },
  {
    name: "student_admin_authorization_lookup",
  },
);
StudentAdminSchema.index(
  { lastActivityAt: -1 },
  { name: "student_admin_last_activity" },
);
export type StudentAdminDocument = InferSchemaType<
  typeof StudentAdminSchema
>;
export interface StudentAdminAccessRecord {
  adminId?: string;
  role?: string;
  registrationStatus?: string;
  isActive?: boolean;
  isEmailVerified?: boolean;
  emailVerifiedAt?: Date | null;
  mainAdminApprovalStatus?: string;
  mainAdminApprovedBy?: string;
  mainAdminApprovedAt?: Date | null;
  permissions?: StudentAdminPermissionMap | null;
  permissionsVersion?: number;
  security?: {
    accountLocked?: boolean;
    lockedUntil?: Date | null;
    requiresPasswordChange?: boolean;
    sessionVersion?: number;
    sessionsRevokedAt?: Date | null;
  } | null;
}
export interface StudentAdminSessionContext {
  sessionVersion: number;
  issuedAt: Date;
  permissionsVersion?: number;
}
export function isStudentAdminAccountLocked(
  admin: StudentAdminAccessRecord,
  now = new Date(),
): boolean {
  if (!isValidDate(now)) return true;
  if (admin.security?.accountLocked !== true) {
    const until = admin.security?.lockedUntil;
    return until != null && (!isValidDate(until) || until.getTime() > now.getTime());
  }
  const lockedUntil = admin.security.lockedUntil;
  return (
    !isValidDate(now) ||
    !isValidDate(lockedUntil) ||
    lockedUntil.getTime() > now.getTime()
  );
}
export function isStudentAdminAccountActive(
  admin: StudentAdminAccessRecord,
): boolean {
  return (
    admin.role === STUDENT_ADMIN_ROLE &&
    admin.registrationStatus === "active" &&
    admin.isActive === true &&
    admin.isEmailVerified === true &&
    isHistoricalDate(admin.emailVerifiedAt) &&
    (admin.mainAdminApprovalStatus === "pending" ||
      admin.mainAdminApprovalStatus === "approved") &&
    !isStudentAdminAccountLocked(admin)
  );
}
export function hasStudentAdminMainApproval(
  admin: StudentAdminAccessRecord,
): boolean {
  return (
    isStudentAdminAccountActive(admin) &&
    admin.mainAdminApprovalStatus === "approved" &&
    hasText(admin.mainAdminApprovedBy) &&
    hasText(admin.adminId) &&
    normalizeText(admin.mainAdminApprovedBy).toUpperCase() !==
      normalizeText(admin.adminId).toUpperCase() &&
    isHistoricalDate(admin.mainAdminApprovedAt)
  );
}
export function canStudentAdminAccessPortal(
  admin: StudentAdminAccessRecord,
): boolean {
  return (
    isStudentAdminAccountActive(admin) &&
    admin.security?.requiresPasswordChange !== true &&
    admin.permissions?.dashboard === true
  );
}
export function hasStudentAdminPermission(
  admin: StudentAdminAccessRecord,
  permission: StudentAdminPermission,
): boolean {
  if (
    !canStudentAdminAccessPortal(admin) ||
    !STUDENT_ADMIN_PERMISSIONS.includes(permission) ||
    isMainAdminOnlyPermission(permission) ||
    admin.permissions?.[permission] !== true
  ) {
    return false;
  }
  if (
    permission !== "dashboard" &&
    !hasStudentAdminMainApproval(admin)
  ) {
    return false;
  }
  const dependencies =
    PERMISSION_DEPENDENCIES[permission] ?? [];
  return dependencies.every((dependency) =>
    hasStudentAdminPermission(admin, dependency),
  );
}
export function getStudentAdminPermissionDependencyErrors(
  permissions: StudentAdminPermissionMap,
): Array<{ permission: StudentAdminPermission; dependency: StudentAdminPermission }> {
  const errors: Array<{ permission: StudentAdminPermission; dependency: StudentAdminPermission }> = [];
  for (const permission of STUDENT_ADMIN_PERMISSIONS) {
    if (permissions[permission] !== true) continue;
    for (const dependency of PERMISSION_DEPENDENCIES[permission] ?? []) {
      if (permissions[dependency] !== true) errors.push({ permission, dependency });
    }
  }
  return errors;
}
export function canStudentAdminReviewPayments(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "reviewVerifiedPayments",
  );
}
export function canStudentAdminApproveInternships(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "approveInternships",
  );
}
export function canStudentAdminRejectInternships(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "rejectInternships",
  );
}
export function canStudentAdminGenerateCredentials(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "generateDashboardCredentials",
  );
}
export function canStudentAdminActivateDashboard(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "activateStudentDashboard",
  );
}
export function canStudentAdminSuspendDashboard(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "suspendStudentDashboard",
  );
}
export function canStudentAdminManageTasks(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "manageInternshipTasks",
  );
}
export function canStudentAdminManageProjects(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "manageInternshipProjects",
  );
}
export function canStudentAdminReviewCertificates(
  admin: StudentAdminAccessRecord,
): boolean {
  return hasStudentAdminPermission(
    admin,
    "reviewCertificates",
  );
}
export function getStudentAdminEffectivePermissions(
  admin: StudentAdminAccessRecord,
): Record<StudentAdminPermission, boolean> {
  const permissions = {} as Record<
    StudentAdminPermission,
    boolean
  >;
  for (const permission of STUDENT_ADMIN_PERMISSIONS) {
    permissions[permission] = hasStudentAdminPermission(
      admin,
      permission,
    );
  }
  return permissions;
}
export function isStudentAdminSessionValid(
  admin: StudentAdminAccessRecord,
  sessionVersion: number,
  issuedAt: Date,
): boolean {
  if (
    !canStudentAdminAccessPortal(admin) ||
    !Number.isSafeInteger(sessionVersion) ||
    sessionVersion < 0 ||
    !isHistoricalDate(issuedAt)
  ) {
    return false;
  }
  const currentVersion = admin.security?.sessionVersion;
  if (!Number.isSafeInteger(admin.permissionsVersion) || (admin.permissionsVersion ?? 0) < 1) return false;
  if (typeof currentVersion !== "number" || !Number.isSafeInteger(currentVersion) || currentVersion < 0) return false;
  if (Date.now() - issuedAt.getTime() >= 604800000) return false;
  if (sessionVersion !== currentVersion) {
    return false;
  }
  const revokedAt = admin.security?.sessionsRevokedAt;
  if (revokedAt != null) {
    if (
      !isValidDate(revokedAt) ||
      issuedAt.getTime() <= revokedAt.getTime()
    ) {
      return false;
    }
  }
  return true;
}
export class StudentAdminAuthorizationError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(
    code: string,
    message: string,
    statusCode = 403,
  ) {
    super(message);
    this.name = "StudentAdminAuthorizationError";
    this.code = code;
    this.statusCode = statusCode;
  }
}
function assertStudentOperationsConnection(
  connection: Connection,
): void {
  if (connection.readyState !== 1 || connection.db == null) {
    throw new Error(
      "Student Operations database connection is not ready.",
    );
  }
}
export async function getStudentAdminModel(
  connection?: Connection,
): Promise<Model<StudentAdminDocument>> {
  const studentConnection =
    connection ?? (await getStudentConnection());
  assertStudentOperationsConnection(studentConnection);
  const existing = studentConnection.models[MODEL_NAME] as
    | Model<StudentAdminDocument>
    | undefined;
  if (existing) {
    return existing;
  }
  return studentConnection.model<StudentAdminDocument>(
    MODEL_NAME,
    StudentAdminSchema,
    COLLECTION_NAME,
  );
}
export async function requireAuthorizedStudentAdmin(
  authenticatedAdminId: string,
  permission: StudentAdminPermission,
  session?: StudentAdminSessionContext,
): Promise<StudentAdminAccessRecord> {
  const adminId = normalizeText(
    authenticatedAdminId,
  ).toUpperCase();
  if (
    adminId.length < 4 ||
    adminId.length > 40 ||
    !ADMIN_ID_PATTERN.test(adminId)
  ) {
    throw new StudentAdminAuthorizationError(
      "INVALID_ADMIN_ID",
      "A valid authenticated administrator is required.",
      401,
    );
  }
  if (!STUDENT_ADMIN_PERMISSIONS.includes(permission)) {
    throw new StudentAdminAuthorizationError(
      "INVALID_PERMISSION",
      "Invalid administrator permission.",
    );
  }
  const StudentAdmin = await getStudentAdminModel();
  const admin = await StudentAdmin.findOne({
    adminId,
    role: STUDENT_ADMIN_ROLE,
    registrationStatus: "active",
    isActive: true,
    isEmailVerified: true,
  })
    .select(
      [
        "adminId",
        "role",
        "registrationStatus",
        "isActive",
        "isEmailVerified",
        "emailVerifiedAt",
        "mainAdminApprovalStatus",
        "mainAdminApprovedBy",
        "mainAdminApprovedAt",
        "permissions",
        "permissionsVersion",
        "security",
      ].join(" "),
    )
    .read("primary")
    .maxTimeMS(8000)
    .lean()
    .exec();
  if (!admin) {
    throw new StudentAdminAuthorizationError(
      "ADMIN_ACCOUNT_UNAVAILABLE",
      "The administrator account is unavailable.",
    );
  }
  const accessRecord =
    admin as unknown as StudentAdminAccessRecord;
  if (!hasStudentAdminPermission(accessRecord, permission)) {
    throw new StudentAdminAuthorizationError(
      "ADMIN_PERMISSION_DENIED",
      "You do not have permission to perform this operation.",
    );
  }
  if (!session) {
    throw new StudentAdminAuthorizationError("ADMIN_SESSION_REQUIRED", "A current administrator session is required.", 401);
  }
  if (session) {
    if (!Number.isSafeInteger(session.permissionsVersion) || (session.permissionsVersion ?? 0) < 1) {
      throw new StudentAdminAuthorizationError("ADMIN_SESSION_REQUIRED", "A current administrator session is required.", 401);
    }
    if (
      !isStudentAdminSessionValid(
        accessRecord,
        session.sessionVersion,
        session.issuedAt,
      )
    ) {
      throw new StudentAdminAuthorizationError(
        "ADMIN_SESSION_INVALID",
        "Your session is no longer valid. Sign in again.",
        401,
      );
    }
    if (
      session.permissionsVersion !== undefined &&
      session.permissionsVersion !==
        accessRecord.permissionsVersion
    ) {
      throw new StudentAdminAuthorizationError(
        "ADMIN_PERMISSIONS_CHANGED",
        "Your permissions have changed. Sign in again.",
        401,
      );
    }
  }
  return accessRecord;
}
export async function requireStudentAdminSessionPermission(
  authenticatedAdminId: string,
  permission: StudentAdminPermission,
  session: StudentAdminSessionContext,
): Promise<StudentAdminAccessRecord> {
  if (
    !session ||
    !Number.isSafeInteger(session.sessionVersion) ||
    !isValidDate(session.issuedAt)
  ) {
    throw new StudentAdminAuthorizationError(
      "ADMIN_SESSION_REQUIRED",
      "A valid administrator session is required.",
      401,
    );
  }
  return requireAuthorizedStudentAdmin(
    authenticatedAdminId,
    permission,
    session,
  );
}
export const STUDENT_ADMIN_TRAINING_PERMISSIONS = Object.freeze({
  assessments: Object.freeze({ manage: "manageInternshipAssessments", evaluate: "evaluateInternshipAssessments" }),
  tasks: Object.freeze({ manage: "manageInternshipTasks", evaluate: "evaluateInternshipTasks" }),
  coding: Object.freeze({ manage: "manageInternshipCoding", evaluate: "evaluateInternshipCoding" }),
  projects: Object.freeze({ manage: "manageInternshipProjects", evaluate: "evaluateInternshipProjects" }),
  placement: Object.freeze({ manage: "manageInternshipPlacement" }),
  certificates: Object.freeze({ manage: "reviewCertificates", issue: "issueInternshipCertificates", revoke: "revokeInternshipCertificates" }),
} as const);
export type StudentAdminTrainingModule = keyof typeof STUDENT_ADMIN_TRAINING_PERMISSIONS;
export type StudentAdminTrainingAction = "manage" | "evaluate" | "issue" | "revoke";
function resolveStudentAdminTrainingPermission(
  module: StudentAdminTrainingModule,
  action: StudentAdminTrainingAction,
): StudentAdminPermission | undefined {
  if (!Object.prototype.hasOwnProperty.call(STUDENT_ADMIN_TRAINING_PERMISSIONS, module)) return undefined;
  const permissions: Partial<Record<StudentAdminTrainingAction, StudentAdminPermission>> = STUDENT_ADMIN_TRAINING_PERMISSIONS[module];
  return Object.prototype.hasOwnProperty.call(permissions, action) ? permissions[action] : undefined;
}
export function canStudentAdminAccessTrainingModule(
  admin: StudentAdminAccessRecord,
  module: StudentAdminTrainingModule,
  action: StudentAdminTrainingAction = "manage",
): boolean {
  const permission = resolveStudentAdminTrainingPermission(module, action);
  return permission !== undefined && hasStudentAdminMainApproval(admin) && hasStudentAdminPermission(admin, permission);
}
export async function requireStudentAdminTrainingPermission(
  authenticatedAdminId: string,
  module: StudentAdminTrainingModule,
  action: StudentAdminTrainingAction,
  session: StudentAdminSessionContext,
): Promise<StudentAdminAccessRecord> {
  const permission = resolveStudentAdminTrainingPermission(module, action);
  if (!permission) {
    throw new StudentAdminAuthorizationError("INVALID_TRAINING_PERMISSION", "Invalid training module or action.");
  }
  if (!session || !Number.isSafeInteger(session.permissionsVersion) || (session.permissionsVersion ?? 0) < 1) {
    throw new StudentAdminAuthorizationError("ADMIN_SESSION_REQUIRED", "A current administrator session is required.", 401);
  }
  return requireStudentAdminSessionPermission(authenticatedAdminId, permission, session);
}
export function canStudentAdminReviewVerifiedEnrollment(
  admin: StudentAdminAccessRecord,
  record: import("./StudentOperations").StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return canStudentAdminApproveInternships(admin) && canStudentOperationsApprove(record, now);
}
export function canStudentAdminIssueEnrollmentCredentials(
  admin: StudentAdminAccessRecord,
  record: import("./StudentOperations").StudentOperationsAccessRecord,
  now = new Date(),
): boolean {
  return canStudentAdminGenerateCredentials(admin) && canStudentOperationsGenerateCredentials(record, now);
}
export function canStudentAdminManageEmailCenter(admin: StudentAdminAccessRecord): boolean {
  return hasStudentAdminPermission(admin, "manageEmailCenter");
}
export function canStudentAdminSendInternshipInvitations(admin: StudentAdminAccessRecord): boolean {
  return hasStudentAdminPermission(admin, "sendInternshipInvitations");
}
export async function ensureStudentAdminIndexes(): Promise<void> {
  const model = await getStudentAdminModel();
  await model.createIndexes();
}
export {
  StudentAdminSchema,
  PermissionSchema,
  SecuritySchema,
  AuditEntrySchema,
};
export default getStudentAdminModel;
