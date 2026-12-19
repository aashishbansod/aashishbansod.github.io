import mongoose, {
  Schema,
  type InferSchemaType,
  type Model,
} from "mongoose";

export const ADMIN_ROLES = [
  "Super Admin",
  "Admin",
  "Student Operations Admin",
  "HR",
  "Assessment Manager",
  "Support",
] as const;

export type AdminRoleName = (typeof ADMIN_ROLES)[number];

export const ADMIN_PERMISSION_KEYS = [
  "dashboard",
  "students",
  "applications",
  "assessment",
  "certificates",
  "payments",
  "internships",
  "email",
  "whatsapp",
  "reports",
  "settings",
  "admins",
] as const;

export type AdminPermissionKey = (typeof ADMIN_PERMISSION_KEYS)[number];

export const DEFAULT_ADMIN_PERMISSIONS: Record<AdminPermissionKey, boolean> = {
  dashboard: true,
  students: true,
  applications: true,
  assessment: true,
  certificates: true,
  payments: true,
  internships: true,
  email: true,
  whatsapp: true,
  reports: true,
  settings: false,
  admins: false,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ADMIN_ID_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,49}$/;
const PHONE_PATTERN = /^[+0-9().\-\s]{7,20}$/;
const MAX_LOGIN_COUNT = 10_000_000;
const MAX_LOGIN_ATTEMPTS = 1000;
const MAX_REFRESH_TOKEN_LENGTH = 4000;
const MAX_PROFILE_PHOTO_LENGTH = 2048;
const PASSWORD_HASH_PATTERN = /^scrypt\$[^\s]{16,240}$/;

const permissionSchema = new Schema(
  {
    dashboard: { type: Boolean, default: true },
    students: { type: Boolean, default: true },
    applications: { type: Boolean, default: true },
    assessment: { type: Boolean, default: true },
    certificates: { type: Boolean, default: true },
    payments: { type: Boolean, default: true },
    internships: { type: Boolean, default: true },
    email: { type: Boolean, default: true },
    whatsapp: { type: Boolean, default: true },
    reports: { type: Boolean, default: true },
    settings: { type: Boolean, default: false },
    admins: { type: Boolean, default: false },
  },
  { _id: false, strict: "throw", minimize: false },
);

const securitySchema = new Schema(
  {
    twoFactorEnabled: { type: Boolean, default: false, required: true },
    loginAttempts: {
      type: Number,
      default: 0,
      min: [0, "Login attempts cannot be negative."],
      max: [MAX_LOGIN_ATTEMPTS, "Login attempts exceed the supported limit."],
      validate: {
        validator: Number.isSafeInteger,
        message: "Login attempts must be a whole number.",
      },
    },
    accountLocked: { type: Boolean, default: false, required: true },
    lockedUntil: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: Date.now },
  },
  { _id: false, strict: "throw", minimize: false },
);

const notificationSchema = new Schema(
  {
    email: { type: Boolean, default: true },
    whatsapp: { type: Boolean, default: true },
    browser: { type: Boolean, default: true },
  },
  { _id: false, strict: "throw", minimize: false },
);

const AdminSchema = new Schema(
  {
    adminId: {
      type: String,
      required: [true, "Admin ID is required."],
      unique: true,
      trim: true,
      uppercase: true,
      minlength: [3, "Admin ID must contain at least 3 characters."],
      maxlength: [50, "Admin ID cannot exceed 50 characters."],
      immutable: true,
      validate: {
        validator: (value: string) => ADMIN_ID_PATTERN.test(value),
        message: "Admin ID contains unsupported characters.",
      },
    },
    fullName: {
      type: String,
      required: [true, "Full name is required."],
      trim: true,
      minlength: [2, "Full name must contain at least 2 characters."],
      maxlength: [120, "Full name cannot exceed 120 characters."],
    },
    email: {
      type: String,
      required: [true, "Email is required."],
      unique: true,
      trim: true,
      lowercase: true,
      maxlength: [254, "Email cannot exceed 254 characters."],
      validate: {
        validator: (value: string) => EMAIL_PATTERN.test(value),
        message: "Enter a valid email address.",
      },
    },
    password: {
      type: String,
      required: [true, "Password hash is required."],
      minlength: [20, "Password hash is too short."],
      maxlength: [255, "Password hash cannot exceed 255 characters."],
      select: false,
      validate: {
        validator: (value: string) => PASSWORD_HASH_PATTERN.test(value),
        message: "Password must be stored as a supported scrypt password hash.",
      },
    },
    role: {
      type: String,
      enum: {
        values: [...ADMIN_ROLES],
        message: "Unsupported admin role: {VALUE}.",
      },
      required: [true, "Admin role is required."],
      default: "Admin",
      index: true,
    },
    designation: {
      type: String,
      trim: true,
      maxlength: [120, "Designation cannot exceed 120 characters."],
      default: "",
    },
    department: {
      type: String,
      trim: true,
      maxlength: [120, "Department cannot exceed 120 characters."],
      default: "",
    },
    employeeCode: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: [50, "Employee code cannot exceed 50 characters."],
      default: "",
    },
    phone: {
      type: String,
      trim: true,
      maxlength: [20, "Phone cannot exceed 20 characters."],
      default: "",
      validate: {
        validator: (value: string) => value === "" || PHONE_PATTERN.test(value),
        message: "Phone number format is invalid.",
      },
    },
    profilePhoto: {
      type: String,
      trim: true,
      maxlength: [MAX_PROFILE_PHOTO_LENGTH, "Profile photo reference is too long."],
      default: "",
      validate: {
        validator: (value: string) =>
          value === "" ||
          (/^https:\/\/\S+$/i.test(value) && !/[\r\n]/.test(value)),
        message: "Profile photo must be an HTTPS URL.",
      },
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
      required: true,
      index: true,
    },
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
      index: true,
    },
    lastLogin: {
      type: Date,
      default: null,
    },
    loginCount: {
      type: Number,
      default: 0,
      min: [0, "Login count cannot be negative."],
      max: [MAX_LOGIN_COUNT, "Login count exceeds the supported limit."],
      validate: {
        validator: Number.isSafeInteger,
        message: "Login count must be a whole number.",
      },
    },
    refreshToken: {
      type: String,
      default: "",
      select: false,
      maxlength: [
        MAX_REFRESH_TOKEN_LENGTH,
        "Refresh token value cannot exceed the supported limit.",
      ],
    },
    permissions: {
      type: permissionSchema,
      default: () => ({ ...DEFAULT_ADMIN_PERMISSIONS }),
    },
    security: {
      type: securitySchema,
      default: () => ({}),
    },
    notifications: {
      type: notificationSchema,
      default: () => ({}),
    },
  },
  {
    timestamps: true,
    collection: "admins",
    strict: "throw",
    versionKey: false,
    minimize: false,
    autoIndex: process.env.NODE_ENV !== "production",
  },
);

AdminSchema.index(
  { role: 1, isActive: 1 },
  { name: "admins_role_active" },
);
AdminSchema.index(
  { "security.accountLocked": 1, "security.lockedUntil": 1 },
  { name: "admins_account_lock_state" },
);
AdminSchema.index(
  { createdAt: -1 },
  { name: "admins_created_at" },
);
AdminSchema.index(
  {
    role: 1,
    "permissions.dashboard": 1,
    "permissions.students": 1,
    isActive: 1,
  },
  { name: "admins_role_permission_lookup" },
);

AdminSchema.pre("validate", function validateAdminSecurity() {
  if (typeof this.adminId === "string") {
    this.adminId = this.adminId.trim().toUpperCase();
  }

  if (typeof this.email === "string") {
    this.email = this.email.trim().toLowerCase();
  }

  if (typeof this.fullName === "string") {
    this.fullName = this.fullName.trim().replace(/\s+/g, " ");
  }

  if (typeof this.employeeCode === "string") {
    this.employeeCode = this.employeeCode.trim().toUpperCase();
  }

  if (typeof this.password === "string" && this.isModified("password")) {
    if (!PASSWORD_HASH_PATTERN.test(this.password)) {
      this.invalidate(
        "password",
        "Password must be stored as a supported scrypt password hash.",
      );
    }
  }

  if (this.isEmailVerified && !this.emailVerifiedAt) {
    this.emailVerifiedAt = new Date();
  }

  if (!this.isEmailVerified) {
    this.emailVerifiedAt = null;
  }

  if (this.security?.accountLocked === false) {
    this.security.lockedUntil = null;
  }

  if (
    this.security?.lockedUntil instanceof Date &&
    Number.isNaN(this.security.lockedUntil.getTime())
  ) {
    this.invalidate("security.lockedUntil", "Account lock expiry date is invalid.");
  }

  if (
    this.security?.passwordChangedAt instanceof Date &&
    Number.isNaN(this.security.passwordChangedAt.getTime())
  ) {
    this.invalidate("security.passwordChangedAt", "Password change date is invalid.");
  }

  if (this.role !== "Super Admin" && this.permissions?.admins === true) {
    this.invalidate(
      "permissions.admins",
      "Only a Super Admin can be granted admin-management permission.",
    );
  }
});

AdminSchema.set("toJSON", {
  transform: (_document, result: Record<string, unknown>) => {
    delete result.password;
    delete result.refreshToken;
    delete result.__v;
    return result;
  },
});

AdminSchema.set("toObject", {
  transform: (_document, result: Record<string, unknown>) => {
    delete result.password;
    delete result.refreshToken;
    delete result.__v;
    return result;
  },
});

export type AdminDocument = InferSchemaType<typeof AdminSchema>;

const existingAdminModel = mongoose.models.Admin as
  | Model<AdminDocument>
  | undefined;

const AdminModel: Model<AdminDocument> =
  existingAdminModel ??
  mongoose.model<AdminDocument>("Admin", AdminSchema);

export default AdminModel;
