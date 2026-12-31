import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import mongoose, { Schema, type Document, type Model } from "mongoose";
import { connectDB } from "@/lib/db";
import { ADMIN_AUTH_COOKIE_NAME, AUTH_COOKIE_NAME, getVerifiedAdminFromToken, verifyAccessToken } from "@/lib/auth";
import { INTERNSHIP_PLAN_CONFIGURATION, INTERNSHIP_FLOW_LIMITS } from "@/services/internship.service";
import { ASSESSMENT_CONSTANTS } from "@/models/AssessmentAttempt";
import AdminModel from "@/models/Admin";
import { getStudentAdminModel, getStudentAdminEffectivePermissions, STUDENT_ADMIN_PERMISSIONS, isStudentAdminAccountLocked, type StudentAdminAccessRecord } from "@/models/StudentAdmin";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
type SettingsDocument = Document & {
  key: string;
  companyName: string;
  supportEmail: string;
  supportPhone: string;
  officeLocation: string;
  emailNotifications: boolean;
  applicationAlerts: boolean;
  paymentAlerts: boolean;
  certificateAlerts: boolean;
  maintenanceMode: boolean;
  placementModuleEnabled: boolean;
  updatedBy?: string;
  createdAt: Date;
  updatedAt: Date;
};
type AdminAuth = {
  userId: string;
  role: string;
  email: string;
};
type SettingsUpdate = Partial<
  Pick<
    SettingsDocument,
    | "companyName"
    | "supportEmail"
    | "supportPhone"
    | "officeLocation"
    | "emailNotifications"
    | "applicationAlerts"
    | "paymentAlerts"
    | "certificateAlerts"
    | "maintenanceMode"
    | "placementModuleEnabled"
  >
>;
const SETTINGS_KEY = "admin";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_PAGE_SIZE = 100;
const MAX_AUDIT_ENTRIES = 200;
const DEFAULT_SETTINGS = {
  key: SETTINGS_KEY,
  companyName: "CyberNet Technology Systems",
  supportEmail: "contact@cybernetsystems.tech",
  supportPhone: "",
  officeLocation: "Amravati, Maharashtra, India",
  emailNotifications: true,
  applicationAlerts: true,
  paymentAlerts: true,
  certificateAlerts: true,
  maintenanceMode: false,
  placementModuleEnabled: false,
} as const;
const INTERNSHIP_PLANS = Object.freeze(Object.entries(INTERNSHIP_PLAN_CONFIGURATION).map(([code, plan]) => Object.freeze({ code, name: plan.name, durationMonths: plan.durationMonths, durationDays: plan.durationDays, amount: plan.amount, amountInPaise: plan.amountInPaise, currency: plan.currency })));
const FLOW_LIMITS = Object.freeze({
  planSelectionHours: INTERNSHIP_FLOW_LIMITS.PLAN_SELECTION_HOURS,
  checkoutMinutes: INTERNSHIP_FLOW_LIMITS.CHECKOUT_MINUTES,
  initialCredentialsDays: INTERNSHIP_FLOW_LIMITS.INITIAL_CREDENTIALS_DAYS,
});
const ASSESSMENT_POLICY = Object.freeze({ totalQuestions: ASSESSMENT_CONSTANTS.MCQ_COUNT, passingMarks: ASSESSMENT_CONSTANTS.PASSING_MARKS, totalMarks: ASSESSMENT_CONSTANTS.TOTAL_MARKS, durationMinutes: ASSESSMENT_CONSTANTS.TOTAL_DURATION_MINUTES, codingEnabled: false });
const PERMISSION_KEYS = STUDENT_ADMIN_PERMISSIONS;
type PermissionKey = (typeof PERMISSION_KEYS)[number];
type PermissionMap = Record<PermissionKey, boolean>;
const SENSITIVE_PERMISSIONS = [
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
] as const;

const PERMISSION_DEPENDENCIES: Partial<
  Record<PermissionKey, readonly PermissionKey[]>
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

};

type OperationsAdminRecord = {
  _id: unknown;
  adminId?: string;
  fullName?: string;
  username?: string;
  email?: string;
  role?: string;
  designation?: string;
  department?: string;
  registrationStatus?: string;
  isActive?: boolean;
  isEmailVerified?: boolean;
  emailVerifiedAt?: Date | null;
  mainAdminApprovalStatus?: string;
  mainAdminApprovedAt?: Date | null;
  mainAdminApprovedBy?: string;
  mainAdminReviewedAt?: Date | null;
  mainAdminReviewedBy?: string;
  mainAdminApprovalReason?: string;
  mainAdminRejectedAt?: Date | null;
  mainAdminRejectedBy?: string;
  mainAdminRevokedAt?: Date | null;
  mainAdminRevokedBy?: string;
  mainAdminRevocationReason?: string;
  permissions?: Partial<PermissionMap>;
  permissionsVersion?: number;
  permissionsUpdatedAt?: Date | null;
  permissionsUpdatedBy?: string;
  permissionsUpdateReason?: string;
  security?: {
    accountLocked?: boolean;
    lockedUntil?: Date | null;
    requiresPasswordChange?: boolean;
    sessionVersion?: number;
    sessionsRevokedAt?: Date | null;
  };
  createdAt?: Date;
  updatedAt?: Date;
};
type OperationsAction =
  | "approve"
  | "reject"
  | "revoke"
  | "update-permissions"
  | "revoke-sessions";
const OPERATIONS_PROJECTION = [
  "_id",
  "adminId",
  "fullName",
  "username",
  "email",
  "role",
  "designation",
  "department",
  "registrationStatus",
  "isActive",
  "isEmailVerified",
  "emailVerifiedAt",
  "mainAdminApprovalStatus",
  "mainAdminApprovedAt",
  "mainAdminApprovedBy",
  "mainAdminReviewedAt",
  "mainAdminReviewedBy",
  "mainAdminApprovalReason",
  "mainAdminRejectedAt",
  "mainAdminRejectedBy",
  "mainAdminRevokedAt",
  "mainAdminRevokedBy",
  "mainAdminRevocationReason",
  "permissions",
  "permissionsVersion",
  "permissionsUpdatedAt",
  "permissionsUpdatedBy",
  "permissionsUpdateReason",
  "security.accountLocked",
  "security.lockedUntil",
  "security.requiresPasswordChange",
  "security.sessionVersion",
  "security.sessionsRevokedAt",
  "createdAt",
  "updatedAt",
].join(" ");
const settingsSchema = new Schema<SettingsDocument>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      trim: true,
      default: SETTINGS_KEY,
    },
    companyName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    supportEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    supportPhone: {
      type: String,
      default: "",
      trim: true,
      maxlength: 40,
    },
    officeLocation: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180,
    },
    emailNotifications: {
      type: Boolean,
      default: true,
    },
    applicationAlerts: {
      type: Boolean,
      default: true,
    },
    paymentAlerts: {
      type: Boolean,
      default: true,
    },
    certificateAlerts: {
      type: Boolean,
      default: true,
    },
    maintenanceMode: {
      type: Boolean,
      default: false,
    },
    placementModuleEnabled: {
      type: Boolean,
      default: false,
    },
    updatedBy: {
      type: String,
      trim: true,
      maxlength: 100,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: "admin_settings",
    strict: "throw",
    autoIndex: process.env.NODE_ENV !== "production",
  }
);
const AdminSettings: Model<SettingsDocument> =
  (mongoose.models.AdminSettings as
    | Model<SettingsDocument>
    | undefined) ??
  mongoose.model<SettingsDocument>(
    "AdminSettings",
    settingsSchema
  );
class RouteError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(
    message: string,
    status: number,
    code: string
  ) {
    super(message);
    this.name = "RouteError";
    this.status = status;
    this.code = code;
  }
}
function securityHeaders(requestId: string): HeadersInit {
  return {
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Authorization, Origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "X-Request-ID": requestId,
  };
}
function json(
  data: Record<string, unknown>,
  requestId: string,
  status = 200
): NextResponse {
  return NextResponse.json(
    {
      ...data,
      requestId,
    },
    {
      status,
      headers: securityHeaders(requestId),
    }
  );
}
function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function normalizeRole(value: unknown): string {
  return cleanString(value)
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");
}
function isPlainRecord(
  value: unknown
): value is Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return (
    prototype === Object.prototype ||
    prototype === null
  );
}
function isValidEmail(value: string): boolean {
  return (
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function toIsoDate(value: unknown): string | null {
  if (!(value instanceof Date) && typeof value !== "string") {
    return null;
  }
  const date = value instanceof Date
    ? value
    : new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : null;
}
function isHistoricalDate(value: unknown): boolean {
  const date = toIsoDate(value);
  return date !== null && Date.parse(date) <= Date.now();
}
function validateText(
  value: unknown,
  field: string,
  min: number,
  max: number
): string {
  if (typeof value !== "string") {
    throw new RouteError(
      `${field} must be text.`,
      400,
      "INVALID_TEXT_FIELD"
    );
  }
  if (value.length > max * 4) {
    throw new RouteError(
      `${field} is too long.`,
      400,
      "INVALID_TEXT_LENGTH"
    );
  }
  const normalized = value.normalize("NFKC").trim();
  if (
    normalized.length < min ||
    normalized.length > max ||
    /[\u0000-\u001f\u007f]/.test(normalized)
  ) {
    throw new RouteError(
      `${field} must contain between ${min} and ${max} valid characters.`,
      400,
      "INVALID_TEXT_FIELD"
    );
  }
  return normalized;
}
function assertAllowedFields(
  body: Record<string, unknown>,
  fields: readonly string[]
): void {
  const allowed = new Set(fields);
  if (
    Object.keys(body).some((field) => !allowed.has(field))
  ) {
    throw new RouteError(
      "The request contains unsupported fields.",
      400,
      "UNKNOWN_REQUEST_FIELD"
    );
  }
}
function validateSameOrigin(
  request: NextRequest,
  requireOrigin = false
): void {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site" || fetchSite === "same-site") {
    throw new RouteError(
      "Cross-site requests are not allowed.",
      403,
      "CROSS_SITE_REQUEST"
    );
  }
  if (!origin) {
    if (requireOrigin) {
      throw new RouteError(
        "A valid request origin is required.",
        403,
        "ORIGIN_REQUIRED"
      );
    }
    return;
  }
  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(request.url);
    if (originUrl.origin !== requestUrl.origin) {
      throw new RouteError(
        "Request origin is not allowed.",
        403,
        "INVALID_ORIGIN"
      );
    }
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }
    throw new RouteError(
      "Request origin is invalid.",
      403,
      "INVALID_ORIGIN"
    );
  }
}
function getTokenFromRequest(
  request: NextRequest
): string {
  const cookie = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value ?? request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (cookie) {
    return cookie;
  }
  const authorization =
    request.headers.get("authorization") ?? "";
  return authorization.toLowerCase().startsWith("bearer ")
    ? authorization.slice(7).trim()
    : "";
}
async function requireAdmin(request: NextRequest): Promise<AdminAuth> {
  const token = getTokenFromRequest(request);
  if (!token || token.length > 8192) {
    throw new RouteError("Authentication required.", 401, "AUTH_REQUIRED");
  }
  const payload = await verifyAccessToken(token);
  if (!payload) {
    throw new RouteError("Invalid or expired authentication token.", 401, "AUTH_INVALID");
  }
  if (payload.role !== "admin" || payload.sessionType !== "admin" || !payload.adminRole || payload.adminRole === "Student Operations Admin") {
    throw new RouteError("Main Admin access is required.", 403, "ADMIN_REQUIRED");
  }
  const verified = await getVerifiedAdminFromToken(token);
  if (!verified || verified.adminRole !== payload.adminRole) {
    throw new RouteError("Administrator authorization could not be confirmed. Sign in again.", 403, "ADMIN_ROLE_FORBIDDEN");
  }
  const role = normalizeRole(verified.adminRole);
  if (!["super admin", "admin", "hr"].includes(role)) {
    throw new RouteError("Main Admin access is required.", 403, "ADMIN_REQUIRED");
  }
  if (role !== "super admin" && verified.permissions.settings !== true) {
    throw new RouteError("Settings permission is required.", 403, "SETTINGS_PERMISSION_REQUIRED");
  }
  await connectDB();
  const record = await AdminModel.findById(verified.id)
    .select("adminId email role isActive isEmailVerified security.passwordChangedAt")
    .lean();
  if (!record || record.isActive !== true || record.isEmailVerified !== true || record.role !== verified.adminRole) {
    throw new RouteError("Administrator authorization changed. Sign in again.", 403, "ADMIN_ROLE_FORBIDDEN");
  }
  const changedAt = record.security?.passwordChangedAt;
  if (changedAt instanceof Date && Math.floor(changedAt.getTime() / 1000) > payload.iat) {
    throw new RouteError("Your session has expired. Sign in again.", 401, "AUTH_INVALID");
  }
  return { userId: cleanString(record.adminId) || verified.id, role: verified.adminRole, email: cleanString(record.email).toLowerCase() };
}
function isSuperAdmin(admin: AdminAuth): boolean {
  return normalizeRole(admin.role) === "super admin";
}
function requireSuperAdmin(admin: AdminAuth): void {
  if (!isSuperAdmin(admin)) {
    throw new RouteError(
      "Only an authorized Super Admin can manage Student Operations administrators.",
      403,
      "SUPER_ADMIN_REQUIRED"
    );
  }
}
function requireSettingsWrite(admin: AdminAuth): void {
  if (
    !["super admin", "admin"].includes(
      normalizeRole(admin.role)
    )
  ) {
    throw new RouteError(
      "You do not have permission to update settings.",
      403,
      "SETTINGS_WRITE_FORBIDDEN"
    );
  }
}
async function readJsonBody(
  request: NextRequest
): Promise<Record<string, unknown>> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    throw new RouteError(
      "Content-Type must be application/json.",
      415,
      "UNSUPPORTED_MEDIA_TYPE"
    );
  }
  const lengthHeader =
    request.headers.get("content-length");
  if (lengthHeader !== null) {
    const length = Number(lengthHeader);
    if (
      !Number.isSafeInteger(length) ||
      length < 0
    ) {
      throw new RouteError(
        "Invalid request length.",
        400,
        "INVALID_CONTENT_LENGTH"
      );
    }
    if (length > MAX_BODY_BYTES) {
      throw new RouteError(
        "Request body is too large.",
        413,
        "PAYLOAD_TOO_LARGE"
      );
    }
  }
  if (!request.body) {
    throw new RouteError(
      "A request body is required.",
      400,
      "EMPTY_REQUEST_BODY"
    );
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });
  let bytes = 0;
  let raw = "";
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) {
        break;
      }
      bytes += result.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new RouteError(
          "Request body is too large.",
          413,
          "PAYLOAD_TOO_LARGE"
        );
      }
      raw += decoder.decode(result.value, {
        stream: true,
      });
    }
    raw += decoder.decode();
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }
    throw new RouteError(
      "Unable to read request body.",
      400,
      "INVALID_REQUEST_BODY"
    );
  } finally {
    reader.releaseLock();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new RouteError(
      "Invalid JSON request body.",
      400,
      "INVALID_REQUEST_BODY"
    );
  }
  if (!isPlainRecord(parsed)) {
    throw new RouteError(
      "Request body must be a JSON object.",
      400,
      "INVALID_REQUEST_BODY"
    );
  }
  return parsed;
}
function serializeSettings(
  settings: SettingsDocument
) {
  return {
    key: settings.key,
    companyName: settings.companyName,
    supportEmail: settings.supportEmail,
    supportPhone: settings.supportPhone,
    officeLocation: settings.officeLocation,
    emailNotifications: settings.emailNotifications,
    applicationAlerts: settings.applicationAlerts,
    paymentAlerts: settings.paymentAlerts,
    certificateAlerts: settings.certificateAlerts,
    maintenanceMode: settings.maintenanceMode,
    placementModuleEnabled: settings.placementModuleEnabled === true,
    createdAt: toIsoDate(settings.createdAt),
    updatedAt: toIsoDate(settings.updatedAt),
    updatedBy: settings.updatedBy,
  };
}
async function getOrCreateSettings(): Promise<SettingsDocument> {
  const existing = await AdminSettings.find({ key: SETTINGS_KEY }).limit(2).exec();
  if (existing.length > 1) throw new RouteError("Duplicate settings records require reconciliation.", 409, "SETTINGS_DUPLICATE");
  if (existing.length === 1) return existing[0];
  try {
    return await AdminSettings.create(DEFAULT_SETTINGS);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      const concurrent = await AdminSettings.findOne({
        key: SETTINGS_KEY,
      });
      if (concurrent) {
        return concurrent;
      }
    }
    throw error;
  }
}
function validateSettingsBody(
  body: Record<string, unknown>
): SettingsUpdate {
  assertAllowedFields(body, [
    "companyName",
    "supportEmail",
    "supportPhone",
    "officeLocation",
    "emailNotifications",
    "applicationAlerts",
    "paymentAlerts",
    "certificateAlerts",
    "maintenanceMode",
    "placementModuleEnabled",
  ]);
  const updates: SettingsUpdate = {};
  if ("companyName" in body) {
    updates.companyName = validateText(
      body.companyName,
      "Company name",
      2,
      120
    );
  }
  if ("supportEmail" in body) {
    const email = validateText(
      body.supportEmail,
      "Support email",
      3,
      254
    ).toLowerCase();
    if (!isValidEmail(email)) {
      throw new RouteError(
        "Please provide a valid support email.",
        400,
        "INVALID_SUPPORT_EMAIL"
      );
    }
    updates.supportEmail = email;
  }
  if ("supportPhone" in body) {
    const phone = validateText(
      body.supportPhone,
      "Support phone",
      0,
      40
    );
    if (phone && !/^[+\d\s().-]+$/.test(phone)) {
      throw new RouteError(
        "Please provide a valid support phone.",
        400,
        "INVALID_SUPPORT_PHONE"
      );
    }
    updates.supportPhone = phone;
  }
  if ("officeLocation" in body) {
    updates.officeLocation = validateText(
      body.officeLocation,
      "Office location",
      2,
      180
    );
  }
  const booleanFields = [
    "emailNotifications",
    "applicationAlerts",
    "paymentAlerts",
    "certificateAlerts",
    "maintenanceMode",
    "placementModuleEnabled",
  ] as const;
  for (const field of booleanFields) {
    if (field in body) {
      const value = body[field];
      if (typeof value !== "boolean") {
        throw new RouteError(
          `${field} must be a boolean.`,
          400,
          "INVALID_BOOLEAN_SETTING"
        );
      }
      updates[field] = value;
    }
  }
  if (Object.keys(updates).length === 0) {
    throw new RouteError(
      "No valid settings fields were provided.",
      400,
      "EMPTY_SETTINGS_UPDATE"
    );
  }
  return updates;
}
function normalizePermissions(
  value: unknown
): PermissionMap {
  const source = isPlainRecord(value) ? value : {};
  return Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      source[key] === true,
    ])
  ) as PermissionMap;
}
function validatePermissionPatch(
  value: unknown
): Partial<PermissionMap> {
  if (!isPlainRecord(value)) {
    throw new RouteError(
      "Permissions must be a JSON object.",
      400,
      "INVALID_PERMISSIONS"
    );
  }
  assertAllowedFields(value, PERMISSION_KEYS);
  const permissions: Partial<PermissionMap> = {};
  for (const key of PERMISSION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      if (typeof value[key] !== "boolean") {
        throw new RouteError(
          `${key} must be a boolean.`,
          400,
          "INVALID_PERMISSION_VALUE"
        );
      }
      permissions[key] = value[key];
    }
  }
  if (Object.keys(permissions).length === 0) {
    throw new RouteError(
      "At least one permission must be provided.",
      400,
      "EMPTY_PERMISSION_UPDATE"
    );
  }
  return permissions;
}
function validatePermissionDependencies(
  permissions: PermissionMap
): void {
  for (const key of PERMISSION_KEYS) {
    if (!permissions[key]) {
      continue;
    }
    const dependencies =
      PERMISSION_DEPENDENCIES[key] ?? [];
    for (const dependency of dependencies) {
      if (!permissions[dependency]) {
        throw new RouteError(
          `${key} requires ${dependency} permission.`,
          400,
          "PERMISSION_DEPENDENCY_REQUIRED"
        );
      }
    }
  }
}
function hasMainAdminApproval(
  record: OperationsAdminRecord
): boolean {
  return (
    record.mainAdminApprovalStatus === "approved" &&
    Boolean(cleanString(record.mainAdminApprovedBy)) &&
    cleanString(record.mainAdminApprovedBy).toUpperCase() !== cleanString(record.adminId).toUpperCase() &&
    isHistoricalDate(record.mainAdminApprovedAt)
  );
}
function isOperationsAccountVerified(
  record: OperationsAdminRecord
): boolean {
  return (
    normalizeRole(record.role) ===
      "student operations admin" &&
    record.registrationStatus === "active" &&
    record.isActive === true &&
    record.isEmailVerified === true &&
    isHistoricalDate(record.emailVerifiedAt) &&
    !isStudentAdminAccountLocked(record as StudentAdminAccessRecord)
  );
}
function effectivePermissions(record: OperationsAdminRecord): PermissionMap {
  return normalizePermissions(getStudentAdminEffectivePermissions(record as StudentAdminAccessRecord));
}
function serializeOperationsAdmin(
  record: OperationsAdminRecord
) {
  return {
    id: String(record._id),
    adminId: cleanString(record.adminId),
    fullName: cleanString(record.fullName),
    username: cleanString(record.username),
    email: cleanString(record.email),
    role: cleanString(record.role),
    designation: cleanString(record.designation),
    department: cleanString(record.department),
    registrationStatus:
      record.registrationStatus ?? "pending-verification",
    isActive: record.isActive === true,
    isEmailVerified: record.isEmailVerified === true,
    emailVerifiedAt: toIsoDate(record.emailVerifiedAt),
    mainAdminApprovalStatus:
      record.mainAdminApprovalStatus ?? "pending",
    mainAdminApprovedAt: toIsoDate(
      record.mainAdminApprovedAt
    ),
    mainAdminApprovedBy: cleanString(
      record.mainAdminApprovedBy
    ),
    mainAdminReviewedAt: toIsoDate(
      record.mainAdminReviewedAt
    ),
    mainAdminReviewedBy: cleanString(
      record.mainAdminReviewedBy
    ),
    mainAdminApprovalReason: cleanString(
      record.mainAdminApprovalReason
    ),
    mainAdminRejectedAt: toIsoDate(
      record.mainAdminRejectedAt
    ),
    mainAdminRejectedBy: cleanString(
      record.mainAdminRejectedBy
    ),
    mainAdminRevokedAt: toIsoDate(
      record.mainAdminRevokedAt
    ),
    mainAdminRevokedBy: cleanString(
      record.mainAdminRevokedBy
    ),
    mainAdminRevocationReason: cleanString(
      record.mainAdminRevocationReason
    ),
    permissions: normalizePermissions(record.permissions),
    effectivePermissions: effectivePermissions(record),
    permissionsVersion: record.permissionsVersion ?? 1,
    permissionsUpdatedAt: toIsoDate(
      record.permissionsUpdatedAt
    ),
    permissionsUpdatedBy: cleanString(
      record.permissionsUpdatedBy
    ),
    permissionsUpdateReason: cleanString(
      record.permissionsUpdateReason
    ),
    sessionsRevokedAt: toIsoDate(
      record.security?.sessionsRevokedAt
    ),
    authorizationVerified: hasMainAdminApproval(record),
    accountVerified: isOperationsAccountVerified(record),
    createdAt: toIsoDate(record.createdAt),
    updatedAt: toIsoDate(record.updatedAt),
  };
}
function parsePositiveInteger(
  value: string | null,
  fallback: number,
  maximum: number
): number {
  if (value === null) {
    return fallback;
  }
  if (!/^\d+$/.test(value)) {
    throw new RouteError(
      "Invalid pagination parameter.",
      400,
      "INVALID_PAGINATION"
    );
  }
  const parsed = Number(value);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > maximum
  ) {
    throw new RouteError(
      "Pagination parameter is out of range.",
      400,
      "INVALID_PAGINATION"
    );
  }
  return parsed;
}
async function listOperationsAdmins(
  request: NextRequest,
  admin: AdminAuth,
  requestId: string
): Promise<NextResponse> {
  requireSuperAdmin(admin);
  const params = request.nextUrl.searchParams;
  const page = parsePositiveInteger(
    params.get("page"),
    1,
    10000
  );
  const limit = parsePositiveInteger(
    params.get("limit"),
    25,
    MAX_PAGE_SIZE
  );
  const search = validateText(
    params.get("search") ?? "",
    "Search",
    0,
    120
  );
  const status = cleanString(
    params.get("status") ?? "all"
  ).toLowerCase();
  if (
    ![
      "all",
      "pending",
      "approved",
      "rejected",
      "revoked",
    ].includes(status)
  ) {
    throw new RouteError(
      "Invalid approval status.",
      400,
      "INVALID_APPROVAL_STATUS"
    );
  }
  const filter: Record<string, unknown> = {
    role: "Student Operations Admin",
  };
  const conditions: Record<string, unknown>[] = [];
  if (status === "pending") {
    conditions.push({
      $or: [
        { mainAdminApprovalStatus: "pending" },
        {
          mainAdminApprovalStatus: {
            $exists: false,
          },
        },
      ],
    });
  } else if (status !== "all") {
    filter.mainAdminApprovalStatus = status;
  }
  if (search) {
    const expression = new RegExp(
      escapeRegex(search),
      "i"
    );
    conditions.push({
      $or: [
        { adminId: expression },
        { fullName: expression },
        { username: expression },
        { email: expression },
      ],
    });
  }
  if (conditions.length > 0) {
    filter.$and = conditions;
  }
  const StudentAdmin = await getStudentAdminModel();
  const [records, total] = await Promise.all([
    StudentAdmin.find(filter)
      .select(OPERATIONS_PROJECTION)
      .sort({
        createdAt: -1,
        _id: -1,
      })
      .skip((page - 1) * limit)
      .limit(limit)
      .maxTimeMS(10000)
      .lean(),
    StudentAdmin.countDocuments(filter).maxTimeMS(10000),
  ]);
  const administrators = records.map((record) =>
    serializeOperationsAdmin(
      record as unknown as OperationsAdminRecord
    )
  );
  return json(
    {
      success: true,
      message:
        "Student Operations administrators loaded successfully.",
      data: {
        administrators,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        permissionKeys: PERMISSION_KEYS,
        permissionDependencies: PERMISSION_DEPENDENCIES,
        sensitivePermissions: SENSITIVE_PERMISSIONS,
      },
      meta: {
        adminId: admin.userId,
        role: admin.role,
        generatedAt: new Date().toISOString(),
      },
    },
    requestId
  );
}
function parseOperationsAction(
  value: unknown
): OperationsAction {
  if (
    value === "approve" ||
    value === "reject" ||
    value === "revoke" ||
    value === "update-permissions" ||
    value === "revoke-sessions"
  ) {
    return value;
  }
  throw new RouteError(
    "Unsupported administrator management action.",
    400,
    "INVALID_OPERATIONS_ACTION"
  );
}
function getVersion(
  value: unknown,
  fallback: number
): number {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value >= Number.MAX_SAFE_INTEGER - 1
  ) {
    throw new RouteError(
      "Invalid administrator version.",
      409,
      "INVALID_ADMIN_VERSION"
    );
  }
  return value;
}
async function manageOperationsAdmin(
  request: NextRequest,
  admin: AdminAuth,
  requestId: string
): Promise<NextResponse> {
  requireSuperAdmin(admin);
  validateSameOrigin(request, true);
  const body = await readJsonBody(request);
  assertAllowedFields(body, [
    "action",
    "adminId",
    "permissions",
    "reason",
    "expectedPermissionsVersion",
  ]);
  const action = parseOperationsAction(body.action);
  const targetAdminId = validateText(
    body.adminId,
    "Student Operations Admin ID",
    3,
    100
  );
  const reason = validateText(
    body.reason,
    "Authorization reason",
    10,
    500
  );
  if (
    !/^[a-zA-Z0-9_-]+$/.test(targetAdminId)
  ) {
    throw new RouteError(
      "Invalid Student Operations Admin ID.",
      400,
      "INVALID_OPERATIONS_ADMIN_ID"
    );
  }
  if (
    typeof body.expectedPermissionsVersion !== "number" ||
    !Number.isSafeInteger(
      body.expectedPermissionsVersion
    ) ||
    body.expectedPermissionsVersion < 1 || body.expectedPermissionsVersion >= Number.MAX_SAFE_INTEGER
  ) {
    throw new RouteError(
      "A valid expected permissions version is required.",
      400,
      "PERMISSIONS_VERSION_REQUIRED"
    );
  }
  const StudentAdmin = await getStudentAdminModel();
  const target = await StudentAdmin.findOne({
    adminId: targetAdminId,
    role: "Student Operations Admin",
  })
    .select(OPERATIONS_PROJECTION)
    .lean();
  if (!target) {
    throw new RouteError(
      "Student Operations Admin account was not found.",
      404,
      "OPERATIONS_ADMIN_NOT_FOUND"
    );
  }
  const record =
    target as unknown as OperationsAdminRecord;
  const currentVersion = getVersion(
    record.permissionsVersion,
    1
  );
  if (
    body.expectedPermissionsVersion !== currentVersion
  ) {
    throw new RouteError(
      "Administrator permissions have changed. Refresh the account before continuing.",
      409,
      "PERMISSIONS_VERSION_CONFLICT"
    );
  }
  if (
    cleanString(record.adminId).toUpperCase() === admin.userId.toUpperCase() ||
    cleanString(record.email).toLowerCase() === admin.email ||
    String(record._id) === admin.userId
  ) {
    throw new RouteError(
      "Self-authorization is not allowed.",
      403,
      "SELF_AUTHORIZATION_FORBIDDEN"
    );
  }
  const currentStatus =
    record.mainAdminApprovalStatus ?? "pending";
  if (
    ![
      "pending",
      "approved",
      "rejected",
      "revoked",
    ].includes(currentStatus)
  ) {
    throw new RouteError(
      "Administrator approval state is invalid.",
      409,
      "INVALID_ADMIN_APPROVAL_STATE"
    );
  }
  const currentPermissions = normalizePermissions(
    record.permissions
  );
  let nextPermissions = {
    ...currentPermissions,
  };
  let nextStatus = currentStatus;
  const now = new Date();
  const sessionVersion = getVersion(
    record.security?.sessionVersion,
    0
  );
  const setFields: Record<string, unknown> = {
    mainAdminApprovalStatus: currentStatus,
    updatedBy: admin.userId,
    permissionsVersion: currentVersion + 1,
    permissionsUpdatedAt: now,
    permissionsUpdatedBy: admin.userId,
    permissionsUpdateReason: reason,
    "security.sessionVersion": sessionVersion + 1,
    "security.sessionsRevokedAt": now,
  };
  if (action === "approve") {
    if (!isOperationsAccountVerified(record)) {
      throw new RouteError(
        "The administrator must complete email verification and account registration before approval.",
        409,
        "OPERATIONS_ACCOUNT_NOT_VERIFIED"
      );
    }
    if (
      currentStatus !== "pending" &&
      currentStatus !== "rejected" &&
      currentStatus !== "revoked"
    ) {
      throw new RouteError(
        "This administrator is already approved. Use the permission update action.",
        409,
        "OPERATIONS_ADMIN_ALREADY_APPROVED"
      );
    }
    const requestedPermissions =
      validatePermissionPatch(body.permissions);
    for (const key of SENSITIVE_PERMISSIONS) {
      nextPermissions[key] = false;
    }
    nextPermissions = {
      ...nextPermissions,
      ...requestedPermissions,
    };
    validatePermissionDependencies(nextPermissions);
    nextStatus = "approved";
    Object.assign(setFields, {
      mainAdminApprovalStatus: "approved",
      mainAdminApprovedAt: now,
      mainAdminApprovedBy: admin.userId,
      mainAdminReviewedAt: now,
      mainAdminReviewedBy: admin.userId,
      mainAdminApprovalReason: reason,
      mainAdminRejectedAt: null,
      mainAdminRejectedBy: "",
      mainAdminRevokedAt: null,
      mainAdminRevokedBy: "",
      mainAdminRevocationReason: "",
    });
  }
  if (action === "update-permissions") {
    if (
      !isOperationsAccountVerified(record) ||
      !hasMainAdminApproval(record)
    ) {
      throw new RouteError(
        "Main Admin approval is required before operational permissions can be updated.",
        409,
        "MAIN_ADMIN_APPROVAL_REQUIRED"
      );
    }
    nextPermissions = {
      ...currentPermissions,
      ...validatePermissionPatch(body.permissions),
    };
    validatePermissionDependencies(nextPermissions);
  }
  if (action === "reject") {
    if (body.permissions !== undefined) {
      throw new RouteError(
        "Permissions cannot be supplied for rejection.",
        400,
        "UNEXPECTED_PERMISSIONS"
      );
    }
    if (currentStatus !== "pending") {
      throw new RouteError(
        "Only pending administrator applications can be rejected.",
        409,
        "ADMIN_REJECTION_NOT_ALLOWED"
      );
    }
    nextStatus = "rejected";
    for (const key of PERMISSION_KEYS) {
      nextPermissions[key] = false;
    }
    Object.assign(setFields, {
      mainAdminApprovalStatus: "rejected",
      mainAdminReviewedAt: now,
      mainAdminReviewedBy: admin.userId,
      mainAdminRejectedAt: now,
      mainAdminRejectedBy: admin.userId,
      mainAdminApprovalReason: reason,
    });
  }
  if (action === "revoke") {
    if (body.permissions !== undefined) {
      throw new RouteError(
        "Permissions cannot be supplied for revocation.",
        400,
        "UNEXPECTED_PERMISSIONS"
      );
    }
    if (currentStatus !== "approved") {
      throw new RouteError(
        "Only approved administrator access can be revoked.",
        409,
        "ADMIN_REVOCATION_NOT_ALLOWED"
      );
    }
    nextStatus = "revoked";
    for (const key of PERMISSION_KEYS) {
      nextPermissions[key] = false;
    }
    Object.assign(setFields, {
      mainAdminApprovalStatus: "revoked",
      mainAdminReviewedAt: now,
      mainAdminReviewedBy: admin.userId,
      mainAdminRevokedAt: now,
      mainAdminRevokedBy: admin.userId,
      mainAdminRevocationReason: reason,
    });
  }
  if (action === "revoke-sessions") {
    if (body.permissions !== undefined) {
      throw new RouteError(
        "Permissions cannot be supplied for session revocation.",
        400,
        "UNEXPECTED_PERMISSIONS"
      );
    }
  }
  if (action !== "revoke-sessions") {
    for (const key of PERMISSION_KEYS) {
      setFields[`permissions.${key}`] =
        nextPermissions[key];
    }
  }
  const auditActions: Record<
    OperationsAction,
    string
  > = {
    approve: "MAIN_ADMIN_APPROVED",
    reject: "MAIN_ADMIN_REJECTED",
    revoke: "MAIN_ADMIN_ACCESS_REVOKED",
    "update-permissions": "PERMISSIONS_UPDATED",
    "revoke-sessions": "SESSIONS_REVOKED",
  };
  const auditEntry = {
    action: auditActions[action],
    performedBy: admin.userId,
    performedByRole: admin.role,
    reason,
    createdAt: now,
    referenceId: requestId,
  };
  const filter: Record<string, unknown> = {
    _id: record._id,
    role: "Student Operations Admin",
    adminId: targetAdminId,
  };
  const concurrencyConditions: Record<string, unknown>[] = [];
  if (record.permissionsVersion === undefined) {
    concurrencyConditions.push({
      permissionsVersion: {
        $exists: false,
      },
    });
  } else {
    concurrencyConditions.push({
      permissionsVersion: currentVersion,
    });
  }
  if (record.mainAdminApprovalStatus === undefined) {
    concurrencyConditions.push({
      mainAdminApprovalStatus: {
        $exists: false,
      },
    });
  } else {
    concurrencyConditions.push({
      mainAdminApprovalStatus: currentStatus,
    });
  }
  if (record.security?.sessionVersion === undefined) {
    concurrencyConditions.push({
      "security.sessionVersion": {
        $exists: false,
      },
    });
  } else {
    concurrencyConditions.push({
      "security.sessionVersion": sessionVersion,
    });
  }
  if (record.updatedAt instanceof Date) {
    concurrencyConditions.push({
      updatedAt: record.updatedAt,
    });
  }
  if (
    action === "approve" ||
    action === "update-permissions"
  ) {
    filter.registrationStatus = "active";
    filter.isActive = true;
    filter.isEmailVerified = true;
    filter.emailVerifiedAt = {
      $ne: null,
      $lte: now,
    };
  }
  filter.$and = concurrencyConditions;
  const currentActor = await requireAdmin(request);
  requireSuperAdmin(currentActor);
  if (currentActor.userId !== admin.userId) throw new RouteError("Administrator identity changed.", 403, "ADMIN_ROLE_FORBIDDEN");
  const updated = await StudentAdmin.findOneAndUpdate(
    filter,
    {
      $set: setFields,
      $push: {
        auditHistory: {
          $each: [auditEntry],
          $slice: -MAX_AUDIT_ENTRIES,
        },
      },
    },
    {
      returnDocument: "after",
      upsert: false,
      runValidators: true,
      strict: "throw",
    }
  )
    .select(OPERATIONS_PROJECTION)
    .lean();
  if (!updated) {
    throw new RouteError(
      "Administrator state changed during the request. Refresh and review the latest account.",
      409,
      "OPERATIONS_ADMIN_UPDATE_CONFLICT"
    );
  }
  const updatedRecord =
    updated as unknown as OperationsAdminRecord;
  if (
    (updatedRecord.mainAdminApprovalStatus ?? "pending") !== nextStatus ||
    updatedRecord.permissionsVersion !== currentVersion + 1 ||
    updatedRecord.security?.sessionVersion !== sessionVersion + 1
  ) {
    throw new RouteError(
      "The updated authorization state could not be confirmed. Refresh the administrator record.",
      409,
      "AUTHORIZATION_CONFIRMATION_REQUIRED"
    );
  }
  const messages: Record<OperationsAction, string> = {
    approve:
      "Student Operations Admin approved successfully. A fresh login is required.",
    reject:
      "Student Operations Admin application rejected successfully.",
    revoke:
      "Student Operations Admin authorization revoked successfully.",
    "update-permissions":
      "Administrator permissions updated successfully. A fresh login is required.",
    "revoke-sessions":
      "Administrator session revocation recorded successfully.",
  };
  return json(
    {
      success: true,
      code: "OPERATIONS_ADMIN_UPDATED",
      message: messages[action],
      data: {
        administrator:
          serializeOperationsAdmin(updatedRecord),
        action,
        previousApprovalStatus: currentStatus,
        approvalStatus: nextStatus,
        requiresFreshLogin: true,
      },
      meta: {
        performedBy: admin.userId,
        performedByRole: admin.role,
        generatedAt: now.toISOString(),
      },
    },
    requestId
  );
}
function handleError(
  error: unknown,
  operation: string,
  requestId: string
): NextResponse {
  if (error instanceof RouteError) {
    return json(
      {
        success: false,
        message: error.message,
        code: error.code,
      },
      requestId,
      error.status
    );
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  ) {
    return json(
      {
        success: false,
        message:
          "A conflicting record already exists. Refresh and retry.",
        code: "DUPLICATE_RECORD",
      },
      requestId,
      409
    );
  }
  if (error instanceof mongoose.Error.ValidationError) {
    return json(
      {
        success: false,
        message:
          "The requested update does not satisfy database validation requirements.",
        code: "DATABASE_VALIDATION_FAILED",
      },
      requestId,
      400
    );
  }
  console.error("[ADMIN_SETTINGS]", {
    requestId,
    operation,
    errorName:
      error instanceof Error
        ? error.name
        : "UnknownError",
  });
  return json(
    {
      success: false,
      message:
        "The server could not complete the requested operation.",
      code: "ADMIN_SETTINGS_OPERATION_FAILED",
    },
    requestId,
    500
  );
}
export async function GET(
  request: NextRequest
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateSameOrigin(request);
    const admin = await requireAdmin(request);
    const resource =
      request.nextUrl.searchParams.get("resource") ??
      "settings";
    if (resource === "student-admins") {
      return await listOperationsAdmins(
        request,
        admin,
        requestId
      );
    }
    if (resource === "internship-plans") {
      return json(
        {
          success: true,
          message:
            "Internship plan configuration loaded successfully.",
          data: {
            plans: INTERNSHIP_PLANS,
            flowLimits: FLOW_LIMITS,
            assessmentPolicy: ASSESSMENT_POLICY,
            currency: "INR",
            editable: false,
          },
        },
        requestId
      );
    }
    if (resource !== "settings") {
      throw new RouteError(
        "Unsupported settings resource.",
        400,
        "INVALID_SETTINGS_RESOURCE"
      );
    }
    const settings = await getOrCreateSettings();
    return json(
      {
        success: true,
        message: "Admin settings loaded successfully.",
        data: serializeSettings(settings),
        internshipPlans: INTERNSHIP_PLANS,
        flowLimits: FLOW_LIMITS,
            assessmentPolicy: ASSESSMENT_POLICY,
        capabilities: {
          manageSettings: [
            "super admin",
            "admin",
          ].includes(normalizeRole(admin.role)),
          manageMaintenanceMode: isSuperAdmin(admin),
          managePlacementModule: isSuperAdmin(admin),
          manageStudentOperationsAdmins: isSuperAdmin(admin),
          manageStudentOperationsPermissions: isSuperAdmin(admin),
        },
        meta: {
          authenticated: true,
          adminId: admin.userId,
          role: admin.role,
          generatedAt: new Date().toISOString(),
        },
      },
      requestId
    );
  } catch (error) {
    return handleError(error, "GET", requestId);
  }
}
export async function PUT(
  request: NextRequest
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateSameOrigin(request, true);
    const admin = await requireAdmin(request);
    requireSettingsWrite(admin);
    const resource =
      request.nextUrl.searchParams.get("resource") ??
      "settings";
    if (resource !== "settings") {
      throw new RouteError(
        "This resource cannot be updated using PUT.",
        405,
        "METHOD_NOT_ALLOWED"
      );
    }
    const body = await readJsonBody(request);
    const updates = validateSettingsBody(body);
    if (
      updates.maintenanceMode !== undefined &&
      !isSuperAdmin(admin)
    ) {
      throw new RouteError(
        "Only Super Admin can change maintenance mode.",
        403,
        "SUPER_ADMIN_REQUIRED"
      );
    }
    if (
      updates.placementModuleEnabled !== undefined &&
      !isSuperAdmin(admin)
    ) {
      throw new RouteError(
        "Only Super Admin can change Placement availability.",
        403,
        "SUPER_ADMIN_REQUIRED"
      );
    }
    const current = await getOrCreateSettings();
    await requireAdmin(request);
    const settings = await AdminSettings.findOneAndUpdate(
      {
        key: SETTINGS_KEY,
        _id: current._id,
        updatedAt: current.updatedAt,
      },
      {
        $set: {
          ...updates,
          updatedBy: admin.userId,
        },
      },
      {
        returnDocument: "after",
        upsert: false,
        runValidators: true,
        strict: "throw",
      }
    );
    if (!settings) {
      throw new RouteError(
        "Settings could not be updated.",
        409,
        "SETTINGS_UPDATE_FAILED"
      );
    }
    return json(
      {
        success: true,
        message: "Admin settings updated successfully.",
        data: serializeSettings(settings),
        internshipPlans: INTERNSHIP_PLANS,
        flowLimits: FLOW_LIMITS,
            assessmentPolicy: ASSESSMENT_POLICY,
        meta: {
          updated: true,
          updatedBy: admin.userId,
          role: admin.role,
          generatedAt: new Date().toISOString(),
        },
      },
      requestId
    );
  } catch (error) {
    return handleError(error, "PUT", requestId);
  }
}
export async function POST(
  request: NextRequest
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateSameOrigin(request, true);
    const admin = await requireAdmin(request);
    requireSuperAdmin(admin);
    const resource =
      request.nextUrl.searchParams.get("resource");
    if (resource !== "student-admins") {
      throw new RouteError(
        "Unsupported administrator management resource.",
        400,
        "INVALID_SETTINGS_RESOURCE"
      );
    }
    return await manageOperationsAdmin(
      request,
      admin,
      requestId
    );
  } catch (error) {
    return handleError(error, "POST", requestId);
  }
}
export async function PATCH(
  request: NextRequest
): Promise<NextResponse> {
  const resource =
    request.nextUrl.searchParams.get("resource");
  if (resource === "student-admins") {
    return POST(request);
  }
  return PUT(request);
}
export async function OPTIONS(): Promise<NextResponse> {
  const requestId = randomUUID();
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...securityHeaders(requestId),
      Allow: "GET, PUT, POST, PATCH, OPTIONS, HEAD",
    },
  });
}
export async function HEAD(
  request: NextRequest
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateSameOrigin(request);
    const admin = await requireAdmin(request);
    const resource =
      request.nextUrl.searchParams.get("resource") ??
      "settings";
    if (resource === "student-admins") {
      requireSuperAdmin(admin);
    } else if (
      resource !== "settings" &&
      resource !== "internship-plans"
    ) {
      throw new RouteError(
        "Unsupported settings resource.",
        400,
        "INVALID_SETTINGS_RESOURCE"
      );
    }
    return new NextResponse(null, {
      status: 204,
      headers: securityHeaders(requestId),
    });
  } catch (error) {
    return new NextResponse(null, {
      status:
        error instanceof RouteError
          ? error.status
          : 500,
      headers: securityHeaders(requestId),
    });
  }
}
