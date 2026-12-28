import "server-only";
import StudentModel, { hasStudentVerifiedPayment, hasStudentPassedAssessment } from "@/models/Student";
import { getAssessmentAttemptModel, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import AdminModel from "@/models/Admin";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import {
  getStudentOperationsModel,
  getStudentOperationsDashboardAccessBlockers,
  isStudentOperationsSessionValid,
  recordStudentOperationsLoginAttendance,
} from "@/models/StudentOperations";
import {
  getStudentAdminModel,
  getStudentAdminEffectivePermissions,
  canStudentAdminAccessPortal,
  isStudentAdminSessionValid,
  STUDENT_ADMIN_SECURITY_LIMITS,
  type StudentAdminAccessRecord,
} from "@/models/StudentAdmin";
import connectDB from "@/lib/db";
import {
  createAccessToken,
  getVerifiedStudentCertificateFromToken,
  getVerifiedApplicantStatusFromToken,
  getVerifiedApplicantFromToken,
  verifyAccessToken,
  verifyPassword,
  hashPassword,
  AUTH_TOKEN_EXPIRES_IN_SECONDS,
  type AuthUser as CoreAuthUser,
  type AdminRole,
  type AuthSessionType,
} from "@/lib/auth";
export interface LoginInput {
  identifier: string;
  password: string;
  mode?: AuthenticationMode | "auto";
}
export type AuthenticationMode =
  | "admin"
  | "student-admin"
  | "student"
  | "student-dashboard";
export type ApplicantJourneyStage =
  | "assessment"
  | "assessment-result"
  | "internship-selection"
  | "payment"
  | "payment-review"
  | "admission-review";
export interface AuthUser {
  applicantJourneyStage?: ApplicantJourneyStage;
  applicantNextPath?: "/assessment" | "/student/internships" | "/student/payment";
  id: string;
  userType: "student" | "admin";
  identifier: string;
  fullName: string;
  email: string;
  username?: string;
  role?: string;
  studentId?: string;
  dashboardStudentId?: string;
  adminId?: string;
  phone?: string;
  isEmailVerified?: boolean;
  registrationStatus?: string;
  authenticationMode?: AuthenticationMode;
  applicationStatus?: string;
  applicationId?: string;
  flowVersion?: number;
  applicantId?: string;
  applicationDomain?: string;
  selectionAssessmentDomain?: string;
  internshipTrack?: string;
  assessmentScore?: number;
  assessmentPassingScore?: number;
  enrollmentReviewStatus?: string;
  assessmentStatus?: string;
  resultStatus?: string;
  internshipStatus?: string;
  paymentStatus?: string;
  internshipId?: string;
  checkoutLifecycleStatus?: string;
  credentialsGeneratedAt?: string;
  credentialsExpiresAt?: string;
  internshipSelectionDeadlineAt?: string;
  paymentReconciliationRequired?: boolean;
  internshipPlan?: string;
  internshipPlanCode?: string;
  internshipDurationMonths?: number;
  internshipDurationDays?: number;
  paymentAmount?: number;
  paymentCurrency?: string;
  adminApprovalStatus?: string;
  studentOpsApprovalStatus?: string;
  studentOpsStatus?: string;
  dashboardStatus?: string;
  loginEnabled?: boolean;
  credentialsGenerated?: boolean;
  dashboardLoginEnabled?: boolean;
  dashboardCredentialsGenerated?: boolean;
  permissions?: Record<string, boolean>;
  sessionVersion?: number;
  permissionsVersion?: number;
  mainAdminApprovalStatus?: string;
  requiresPasswordChange?: boolean;
  certificateOnly?: boolean;
}
export interface LoginSuccess {
  success: true;
  message: string;
  user: AuthUser;
  token: string;
  expiresIn: number;
}
export interface LoginFailure {
  success: false;
  message: string;
  code: string;
  retryAfter?: number;
}
export type LoginResult = LoginSuccess | LoginFailure;
export const AUTH_SESSION_MAX_AGE = AUTH_TOKEN_EXPIRES_IN_SECONDS;
const INTERN_ID = /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/i;
const MAX_LOGIN_ATTEMPTS = 5;
const LOCK_TIME_MS = 15 * 60 * 1000;
const MAX_IDENTIFIER_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const MAX_NAME_LENGTH = 120;
const REQUIRE_EMAIL_VERIFICATION =
  process.env.REQUIRE_EMAIL_VERIFICATION === "true";
const INTERNSHIP_PLANS = {
  ONE_MONTH: { name: "1 Month", legacyName: "1 month", months: 1, days: 30, amount: 499 },
  THREE_MONTHS: { name: "3 Months", legacyName: "3 months", months: 3, days: 90, amount: 999 },
  SIX_MONTHS: { name: "6 Months", legacyName: "6 months", months: 6, days: 180, amount: 1699 },
} as const;
type InternshipPlanCode = keyof typeof INTERNSHIP_PLANS;
function resolveInternshipPlan(student: DatabaseRecord): InternshipPlanCode | null {
  const code = stringValue(student.internshipPlanCode || student.planCode)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  const legacy = stringValue(student.internshipPlan || student.planName)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (code) {
    const resolved = ["ONE_MONTH", "1_MONTH", "1_MONTHS", "1M"].includes(code) ? "ONE_MONTH" : ["THREE_MONTHS", "3_MONTH", "3_MONTHS", "3M"].includes(code) ? "THREE_MONTHS" : ["SIX_MONTHS", "6_MONTH", "6_MONTHS", "6M"].includes(code) ? "SIX_MONTHS" : null;
    return resolved && (!legacy || legacy === INTERNSHIP_PLANS[resolved].legacyName) ? resolved : null;
  }
  if (legacy === "1 month") return "ONE_MONTH";
  if (legacy === "3 months") return "THREE_MONTHS";
  if (legacy === "6 months") return "SIX_MONTHS";
  return null;
}
function validatePaidPlan(student: DatabaseRecord): LoginFailure | null {
  const planCode = resolveInternshipPlan(student);
  if (!planCode) {
    return failure("A valid internship plan is not linked to this payment.", "INTERNSHIP_PLAN_INVALID");
  }
  const plan = INTERNSHIP_PLANS[planCode];
  const amount = numberValue(student.paymentAmount, -1);
  const currency = stringValue(student.paymentCurrency).toUpperCase();
  const months = numberValue(student.internshipDurationMonths, -1);
  const days = numberValue(student.internshipDurationDays, -1);
  if (amount !== plan.amount || currency !== "INR") {
    return failure("Verified payment amount or currency does not match the selected internship plan.", "PAYMENT_PLAN_MISMATCH");
  }
  if (months !== plan.months || days !== plan.days) {
    return failure("Internship duration does not match the selected plan.", "INTERNSHIP_DURATION_MISMATCH");
  }
  if (!/^order_[A-Za-z0-9]+$/.test(stringValue(student.razorpayOrderId)) || !/^pay_[A-Za-z0-9]+$/.test(stringValue(student.razorpayPaymentId)) || !dateValue(student.paymentVerifiedAt) || dateValue(student.paymentVerifiedAt)!.getTime() > Date.now() || !["razorpay_checkout", "razorpay_webhook", "admin_reconciliation"].includes(stringValue(student.paymentVerificationSource)) || student.paymentReconciliationRequired === true || !!student.paymentRefundedAt || numberValue(student.paymentRefundAmount) !== 0) {
    return failure("Payment transaction details are incomplete. Contact Main Admin for reconciliation.", "PAYMENT_RECONCILIATION_REQUIRED");
  }
  return null;
}
function isDatabaseUnavailable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
  };
  const name = typeof candidate.name === "string" ? candidate.name : "";
  const code = typeof candidate.code === "string" ? candidate.code : "";
  if (code === "STUDENT_DATABASE_NOT_READY") return true;
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return (
    /MongoServerSelectionError|MongooseServerSelectionError|MongoNetworkError|MongoNetworkTimeoutError|MongoNotConnectedError|MongoTopologyClosedError|MongoWaitQueueTimeoutError|MongoPoolClearedError/i.test(name) ||
    /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EHOSTUNREACH/i.test(code) ||
    /server selection timed out|failed to connect|not connected to MongoDB|connection refused/i.test(message)
  );
}
function databaseUnavailableFailure(): LoginFailure {
  return failure(
    "Authentication is temporarily unavailable. Please try again later.",
    "DATABASE_UNAVAILABLE",
  );
}
function logAuthenticationFailure(context: string, error: unknown): void {
  const candidate =
    error !== null && typeof error === "object"
      ? (error as { name?: unknown; code?: unknown })
      : {};
  const errorName =
    typeof candidate.name === "string" ? candidate.name.slice(0, 80) : "UnknownError";
  const errorCode =
    typeof candidate.code === "string" || typeof candidate.code === "number"
      ? String(candidate.code).slice(0, 40)
      : undefined;
  console.error(`[CyberNet Auth] ${context}.`, {
    errorName,
    ...(errorCode ? { errorCode } : {}),
  });
}
type DatabaseRecord = Record<string, unknown>;
type StudentAdminModel = Awaited<ReturnType<typeof getStudentAdminModel>>;
const VALID_ADMIN_ROLES: readonly AdminRole[] = [
  "Super Admin",
  "Admin",
  "HR",
  "Assessment Manager",
  "Support",
  "Student Operations Admin",
];
function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function safeString(value: unknown, fallback = ""): string {
  return stringValue(value) || fallback;
}
function idString(value: unknown): string {
  if (value === null || value === undefined) return "";
  try {
    return String(value);
  } catch {
    return "";
  }
}
function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}
function normalizeAdminId(value: string): string {
  return value.trim().toUpperCase();
}
function normalizeStudentId(value: string): string {
  return value.trim().toUpperCase();
}
function asRecord(value: unknown): DatabaseRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as DatabaseRecord)
    : {};
}
function dateValue(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
function numberValue(value: unknown, fallback = 0): number {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : fallback;
}
function normalizedStatus(value: unknown): string {
  return stringValue(value).toLowerCase().replace(/[\s-]+/g, "_");
}
function isStatus(value: unknown, ...allowed: string[]): boolean {
  const status = normalizedStatus(value);
  return allowed.some((candidate) => normalizedStatus(candidate) === status);
}
function normalizeAdminRole(value: unknown): AdminRole {
  const role = stringValue(value);
  return VALID_ADMIN_ROLES.includes(role as AdminRole)
    ? (role as AdminRole)
    : "Admin";
}
function isStudentOperationsAdmin(value: unknown): boolean {
  return value === "Student Operations Admin";
}
export async function hashUserPassword(password: string): Promise<string> {
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new Error(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }
  return hashPassword(password);
}
export async function verifyUserPassword(
  password: string,
  storedPassword: string,
): Promise<boolean> {
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH ||
    typeof storedPassword !== "string" ||
    !storedPassword
  ) {
    return false;
  }
  try {
    return await verifyPassword(password, storedPassword);
  } catch {
    return false;
  }
}
function getAdminSecurity(admin: DatabaseRecord): DatabaseRecord {
  return asRecord(admin.security);
}
function isLocked(lockedFlag: unknown, lockedUntilValue: unknown): boolean {
  const lockedUntil = dateValue(lockedUntilValue);
  return lockedUntil ? lockedUntil.getTime() > Date.now() : lockedFlag === true;
}
function lockRemaining(lockedUntilValue: unknown): number {
  const lockedUntil = dateValue(lockedUntilValue);
  if (!lockedUntil) return Math.ceil(LOCK_TIME_MS / 1000);
  return Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 1000));
}
function getAdminSessionVersion(admin: DatabaseRecord): number {
  const version = getAdminSecurity(admin).sessionVersion ?? 0;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) {
    throw new Error("Invalid admin session version.");
  }
  return version;
}

function adminSessionBoundaryValid(admin: DatabaseRecord): boolean {
  const security = getAdminSecurity(admin);
  const issuedAt = Math.floor(Date.now() / 1000) * 1000;
  return [security.sessionsRevokedAt, security.passwordChangedAt, security.lastPasswordResetAt].every(value => {
    if (value === null || value === undefined) return true;
    const date = dateValue(value);
    return date !== null && date.getTime() < issuedAt;
  });
}

function adminIsLocked(admin: DatabaseRecord): boolean {
  const security = getAdminSecurity(admin);
  return isLocked(security.accountLocked, security.lockedUntil);
}
function studentAdminIsLocked(admin: DatabaseRecord): boolean {
  const security = getAdminSecurity(admin);
  return isLocked(security.accountLocked, security.lockedUntil);
}
function studentMainIsLocked(student: DatabaseRecord): boolean {
  return isLocked(student.accountLocked, student.lockedUntil);
}
function dashboardIsLocked(student: DatabaseRecord): boolean {
  return isLocked(student.dashboardAccountLocked, student.dashboardLockedUntil);
}
async function clearExpiredAdminLock(admin: DatabaseRecord): Promise<void> {
  const security = getAdminSecurity(admin);
  if (security.accountLocked !== true) return;
  const until = dateValue(security.lockedUntil);
  if (!until || until.getTime() > Date.now()) return;
  await AdminModel.updateOne(
    { _id: admin._id, "security.accountLocked": true, "security.lockedUntil": { $lte: new Date() } },
    {
      $set: {
        "security.accountLocked": false,
        "security.lockedUntil": null,
        "security.loginAttempts": 0,
      },
    },
    { runValidators: true },
  ).exec();
}
async function clearExpiredStudentAdminLock(
  admin: DatabaseRecord,
  model: StudentAdminModel,
): Promise<void> {
  const security = getAdminSecurity(admin);
  if (security.accountLocked !== true) return;
  const until = dateValue(security.lockedUntil);
  if (!until || until.getTime() > Date.now()) return;
  await model.updateOne(
    { _id: admin._id, "security.accountLocked": true, "security.lockedUntil": { $lte: new Date() } },
    {
      $set: {
        "security.accountLocked": false,
        "security.lockedUntil": null,
        "security.loginAttempts": 0,
      },
    },
    { runValidators: true },
  ).exec();
}
async function clearExpiredStudentMainLock(
  student: DatabaseRecord,
): Promise<void> {
  if (student.accountLocked !== true) return;
  const until = dateValue(student.lockedUntil);
  if (!until || until.getTime() > Date.now()) return;
  await StudentModel.updateOne(
    { _id: student._id, accountLocked: true, lockedUntil: { $lte: new Date() } },
    { $set: { accountLocked: false, lockedUntil: null, loginAttempts: 0 } },
    { runValidators: true },
  ).exec();
}
async function clearExpiredDashboardLock(
  student: DatabaseRecord,
): Promise<void> {
  if (student.dashboardAccountLocked !== true) return;
  const until = dateValue(student.dashboardLockedUntil);
  if (!until || until.getTime() > Date.now()) return;
  await StudentModel.updateOne(
    { _id: student._id, dashboardAccountLocked: true, dashboardLockedUntil: { $lte: new Date() } },
    {
      $set: {
        dashboardAccountLocked: false,
        dashboardLockedUntil: null,
        dashboardLoginAttempts: 0,
      },
    },
    { runValidators: true },
  ).exec();
}
function sanitizeAdmin(admin: DatabaseRecord): AuthUser {
  const adminId = normalizeAdminId(stringValue(admin.adminId));
  const email = normalizeEmail(stringValue(admin.email));
  return {
    id: idString(admin._id),
    userType: "admin",
    identifier: adminId || email,
    fullName: safeString(admin.fullName || admin.name, "CyberNet Admin").slice(
      0,
      MAX_NAME_LENGTH,
    ),
    email,
    ...(adminId ? { adminId } : {}),
    role: normalizeAdminRole(admin.role),
    ...(stringValue(admin.phone) ? { phone: stringValue(admin.phone) } : {}),
    isEmailVerified: admin.isEmailVerified === true,
    authenticationMode: "admin",
    sessionVersion: getAdminSessionVersion(admin),
  };
}
function sanitizeStudentAdmin(admin: DatabaseRecord): AuthUser {
  const adminId = normalizeAdminId(stringValue(admin.adminId));
  const email = normalizeEmail(stringValue(admin.email));
  const access = admin as StudentAdminAccessRecord;
  const permissions = getStudentAdminEffectivePermissions(access);
  const security = getAdminSecurity(admin);
  const sessionVersion = security.sessionVersion ?? 0;
  const permissionsVersion = admin.permissionsVersion ?? 1;
  if (typeof sessionVersion !== "number" || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0 || typeof permissionsVersion !== "number" || !Number.isSafeInteger(permissionsVersion) || permissionsVersion < 1) {
    throw new Error("Invalid Student Operations session metadata.");
  }
  return {
    id: idString(admin._id),
    userType: "admin",
    identifier:
      adminId ||
      stringValue(admin.username).toLowerCase() ||
      email,
    fullName: safeString(admin.fullName, "Student Operations Admin").slice(
      0,
      MAX_NAME_LENGTH,
    ),
    email,
    ...(stringValue(admin.username)
      ? { username: stringValue(admin.username).toLowerCase() }
      : {}),
    adminId,
    role: "Student Operations Admin",
    ...(stringValue(admin.phone) ? { phone: stringValue(admin.phone) } : {}),
    isEmailVerified: admin.isEmailVerified === true,
    registrationStatus: stringValue(admin.registrationStatus),
    authenticationMode: "student-admin",
    permissions,
    sessionVersion,
    permissionsVersion,
    mainAdminApprovalStatus: stringValue(admin.mainAdminApprovalStatus),
  };
}
function sanitizeStudent(
  student: DatabaseRecord,
  mode: "student" | "student-dashboard",
): AuthUser {
  const studentId = normalizeStudentId(stringValue(student.studentId));
  const dashboardStudentId = normalizeStudentId(
    stringValue(student.dashboardStudentId),
  );
  const email = normalizeEmail(stringValue(student.email));
  return {
    id: idString(student._id),
    userType: "student",
    identifier:
      mode === "student-dashboard"
        ? dashboardStudentId || email
        : studentId || email,
    fullName: safeString(student.fullName || student.name, "Student").slice(
      0,
      MAX_NAME_LENGTH,
    ),
    email,
    ...(studentId ? { studentId } : {}),
    ...(dashboardStudentId ? { dashboardStudentId } : {}),
    ...(stringValue(student.phone) ? { phone: stringValue(student.phone) } : {}),
    isEmailVerified: student.emailVerified === true,
    authenticationMode: mode,
    applicationId: idString(student.applicationId),
    flowVersion: numberValue(student.flowVersion, 1),
    applicantId: stringValue(student.applicantId),
    applicationDomain: stringValue(student.applicationDomain),
    selectionAssessmentDomain: stringValue(student.selectionAssessmentDomain),
    internshipTrack: stringValue(student.internshipTrack),
    assessmentScore: numberValue(student.assessmentScore, -1),
    assessmentPassingScore: numberValue(student.assessmentPassingScore, -1),
    enrollmentReviewStatus: stringValue(student.studentOpsApprovalStatus),
    applicationStatus: stringValue(student.applicationStatus),
    assessmentStatus: stringValue(student.assessmentStatus),
    resultStatus: stringValue(student.resultStatus),
    internshipStatus: stringValue(student.internshipStatus),
    paymentStatus: stringValue(student.paymentStatus),
    internshipId: idString(student.internshipId),
    checkoutLifecycleStatus: stringValue(student.checkoutLifecycleStatus),
    credentialsGeneratedAt: dateValue(student.credentialsGeneratedAt)?.toISOString(),
    credentialsExpiresAt: dateValue(student.credentialsExpiresAt)?.toISOString(),
    internshipSelectionDeadlineAt: dateValue(student.internshipSelectionDeadlineAt)?.toISOString(),
    paymentReconciliationRequired: student.paymentReconciliationRequired === true,
    internshipPlan: stringValue(student.internshipPlan),
    internshipPlanCode: resolveInternshipPlan(student) ?? "",
    internshipDurationMonths: numberValue(student.internshipDurationMonths),
    internshipDurationDays: numberValue(student.internshipDurationDays),
    paymentAmount: numberValue(student.paymentAmount),
    paymentCurrency: stringValue(student.paymentCurrency).toUpperCase(),
    adminApprovalStatus: stringValue(student.adminApprovalStatus),
    studentOpsApprovalStatus: stringValue(student.studentOpsApprovalStatus),
    studentOpsStatus: stringValue(student.studentOpsStatus),
    dashboardStatus: stringValue(student.dashboardStatus),
    loginEnabled: student.loginEnabled === true,
    credentialsGenerated: student.credentialsGenerated === true,
    dashboardLoginEnabled: student.dashboardLoginEnabled === true,
    dashboardCredentialsGenerated: student.dashboardCredentialsGenerated === true,
    ...(mode === "student-dashboard" ? { requiresPasswordChange: student.dashboardMustChangePassword !== false } : { sessionVersion: numberValue(student.applicantSessionVersion, 0) }),
  };
}
async function findAdmin(identifier: string): Promise<DatabaseRecord | null> {
  const email = normalizeEmail(identifier);
  const adminId = normalizeAdminId(identifier);
  const matches = await AdminModel.find({ $or: [{ adminId }, { email }] }).limit(2).maxTimeMS(8000)
    .select("+password")
    .lean()
    .exec();
  if (matches.length > 1) throw new Error("Ambiguous Main Admin identifier.");
  return matches.length === 1 ? asRecord(matches[0]) : null;
}
async function findStudentAdmin(
  identifier: string,
): Promise<{ admin: DatabaseRecord | null; model: StudentAdminModel }> {
  const model = await getStudentAdminModel();
  const email = normalizeEmail(identifier);
  const adminId = normalizeAdminId(identifier);
  const username = identifier.normalize("NFKC").trim().toLowerCase();
  const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = await model
    .find({ $or: [{ adminId }, { email }, { username }, { username: { $regex: `^${escaped}$`, $options: "i" } }] })
    .select("+password")
    .limit(2)
    .maxTimeMS(10000)
    .lean()
    .exec();
  if (matches.length > 1) throw new Error("Ambiguous Student Operations account identifier.");
  return { admin: matches.length === 1 ? asRecord(matches[0]) : null, model };
}
async function findStudentForMainLogin(
  identifier: string,
): Promise<DatabaseRecord | null> {
  const email = normalizeEmail(identifier);
  const studentId = normalizeStudentId(identifier);
  if (INTERN_ID.test(studentId)) return null;
  const matches = await StudentModel.find({ $or: [{ studentId }, { applicantId: studentId }, { email }] }).limit(2).maxTimeMS(8000)
    .select("+loginPasswordHash")
    .lean()
    .exec();
  if (matches.length > 1) throw new Error("Ambiguous student identifier.");
  return matches.length === 1 ? asRecord(matches[0]) : null;
}
async function findStudentForDashboardLogin(
  identifier: string,
): Promise<DatabaseRecord | null> {
  const dashboardStudentId = normalizeStudentId(identifier);
  if (!INTERN_ID.test(dashboardStudentId)) return null;
  const matches = await StudentModel.find({ dashboardStudentId })
    .limit(2).maxTimeMS(8000)
    .select("+dashboardPasswordHash")
    .lean()
    .exec();
  if (matches.length > 1) throw new Error("Ambiguous dashboard identifier.");
  return matches.length === 1 ? asRecord(matches[0]) : null;
}
function getAdminPasswordHash(admin: DatabaseRecord): string {
  return stringValue(admin.password);
}
function getStudentMainPasswordHash(student: DatabaseRecord): string {
  return stringValue(student.loginPasswordHash);
}
function getStudentDashboardPasswordHash(student: DatabaseRecord): string {
  return stringValue(student.dashboardPasswordHash);
}
async function updateAdminLogin(admin: DatabaseRecord): Promise<boolean> {
  const result = await AdminModel.updateOne(
    ({
      _id: admin._id,
      isActive: true,
      password: stringValue(admin.password),
      isEmailVerified: true,
      role: stringValue(admin.role),
      "security.sessionVersion": getAdminSecurity(admin).sessionVersion ?? { $exists: false },
      $or: [
        { "security.accountLocked": { $ne: true }, $or: [{ "security.lockedUntil": null }, { "security.lockedUntil": { $lte: new Date() } }] },
        { "security.lockedUntil": { $lte: new Date() } },
      ],
    } as never),
    {
      $set: {
        lastLogin: new Date(),
        "security.loginAttempts": 0,
        "security.accountLocked": false,
        "security.lockedUntil": null,
      },
      $inc: { loginCount: 1 },
    },
    { runValidators: true },
  ).exec();
  return result.matchedCount === 1;
}
async function updateStudentAdminLogin(
  admin: DatabaseRecord,
  model: StudentAdminModel,
): Promise<boolean> {
  const result = await model.updateOne(
    ({
      _id: admin._id,
      isActive: true,
      isEmailVerified: true,
      registrationStatus: "active",
      role: "Student Operations Admin",
      password: admin.password,
      mainAdminApprovalStatus: admin.mainAdminApprovalStatus,
      permissionsVersion: admin.permissionsVersion ?? { $exists: false },
      "security.sessionVersion": getAdminSecurity(admin).sessionVersion ?? { $exists: false },
      $or: [{ "security.accountLocked": { $ne: true }, $or: [{ "security.lockedUntil": null }, { "security.lockedUntil": { $lte: new Date() } }] }, { "security.lockedUntil": { $lte: new Date() } }],
    } as never),
    {
      $set: {
        lastLogin: new Date(),
        "security.loginAttempts": 0,
        "security.accountLocked": false,
        "security.lockedUntil": null,
      },
      $inc: { loginCount: 1 },
    },
    { runValidators: true },
  ).exec();
  return result.matchedCount === 1;
}
async function updateStudentMainLogin(student: DatabaseRecord): Promise<boolean> {
  const result = await StudentModel.updateOne(
    ({
      _id: student._id,
      isActive: true,
      loginEnabled: true,
      credentialsGenerated: true,
      loginPasswordHash: stringValue(student.loginPasswordHash),
      applicantSessionVersion: student.applicantSessionVersion ?? { $exists: false },
      applicationStatus: stringValue(student.applicationStatus),
      adminApprovalStatus: stringValue(student.adminApprovalStatus),
      $or: [{ accountLocked: { $ne: true }, $or: [{ "lockedUntil": null }, { "lockedUntil": { $lte: new Date() } }] }, { lockedUntil: { $lte: new Date() } }],
    } as never),
    {
      $set: {
        lastLoginAt: new Date(),
        loginAttempts: 0,
        accountLocked: false,
        lockedUntil: null,
      },
    },
    { runValidators: true },
  ).exec();
  return result.matchedCount === 1;
}
async function updateStudentDashboardLogin(
  student: DatabaseRecord,
): Promise<boolean> {
  const result = await StudentModel.updateOne(
    ({
      _id: student._id,
      isActive: true,
      dashboardLoginEnabled: true,
      emailVerified: true,
      applicationStatus: "approved",
      adminApprovalStatus: "approved",
      studentOpsStatus: "active",
      dashboardCredentialsGenerated: true,
      dashboardPasswordHash: stringValue(student.dashboardPasswordHash),
      paymentStatus: "paid",
      studentOpsApprovalStatus: "approved",
      dashboardStatus: "active",
      dashboardSessionVersion: student.dashboardSessionVersion,
      dashboardCredentialsGeneratedAt: student.dashboardCredentialsGeneratedAt,
      dashboardCredentialsExpiresAt: student.dashboardCredentialsExpiresAt,
      dashboardMustChangePassword: student.dashboardMustChangePassword,
      dashboardCredentialsEmailSent: true,
      operationsSyncStatus: "synced",
      paymentReconciliationRequired: { $ne: true },
      internshipEndsAt: { $eq: student.internshipEndsAt, $gt: new Date() },
      internshipStartedAt: student.internshipStartedAt,
      dashboardStudentId: student.dashboardStudentId,
      dashboardDeactivatedAt: null,
      $or: [{ dashboardAccountLocked: { $ne: true }, $or: [{ "dashboardLockedUntil": null }, { "dashboardLockedUntil": { $lte: new Date() } }] }, { dashboardLockedUntil: { $lte: new Date() } }],
    } as never),
    {
      $set: {
        dashboardLastLoginAt: new Date(),
        dashboardLoginAttempts: 0,
        dashboardAccountLocked: false,
        dashboardLockedUntil: null,
      },
    },
    { runValidators: true },
  ).exec();
  return result.matchedCount === 1;
}
async function registerFailedLogin(
  kind: "admin" | "student" | "dashboard",
  record: DatabaseRecord,
): Promise<{ locked: boolean; retryAfter: number }> {
  const attemptsField =
    kind === "admin"
      ? "security.loginAttempts"
      : kind === "dashboard"
        ? "dashboardLoginAttempts"
        : "loginAttempts";
  const lockField =
    kind === "admin"
      ? "security.accountLocked"
      : kind === "dashboard"
        ? "dashboardAccountLocked"
        : "accountLocked";
  const untilField =
    kind === "admin"
      ? "security.lockedUntil"
      : kind === "dashboard"
        ? "dashboardLockedUntil"
        : "lockedUntil";
  const passwordField = kind === "admin" ? "password" : kind === "dashboard" ? "dashboardPasswordHash" : "loginPasswordHash";
  const filter = { _id: record._id, [passwordField]: stringValue(record[passwordField]), ...(kind === "dashboard" ? { dashboardSessionVersion: record.dashboardSessionVersion } : {}) };
  const attemptFilter = { ...filter, [lockField]: { $ne: true } };
  const update = { $inc: { [attemptsField]: 1 } };
  if (kind === "admin") {
    await AdminModel.updateOne(attemptFilter, update).exec();
  } else {
    await StudentModel.updateOne(attemptFilter as never, update).exec();
  }
  const updatedRecord =
    kind === "admin"
      ? asRecord(
          await AdminModel.findById(record._id)
            .select("security.loginAttempts")
            .lean()
            .exec(),
        )
      : asRecord(
          await StudentModel.findById(record._id)
            .select("loginAttempts dashboardLoginAttempts")
            .lean()
            .exec(),
        );
  const updatedSecurity = getAdminSecurity(updatedRecord);
  const attempts = Math.max(
    0,
    Math.floor(
      numberValue(
        kind === "admin"
          ? updatedSecurity.loginAttempts
          : updatedRecord[attemptsField],
      ),
    ),
  );
  const locked = attempts >= MAX_LOGIN_ATTEMPTS;
  if (locked) {
    const lockUpdate = {
      $set: {
        [lockField]: true,
        [untilField]: new Date(Date.now() + LOCK_TIME_MS),
      },
    };
    const lockFilter = { ...attemptFilter, [attemptsField]: { $gte: MAX_LOGIN_ATTEMPTS } };
    if (kind === "admin") {
      await AdminModel.updateOne(lockFilter, lockUpdate).exec();
    } else {
      await StudentModel.updateOne(lockFilter as never, lockUpdate).exec();
    }
  }
  return {
    locked,
    retryAfter: locked ? Math.ceil(LOCK_TIME_MS / 1000) : 0,
  };
}
async function registerFailedStudentAdminLogin(
  admin: DatabaseRecord,
  model: StudentAdminModel,
): Promise<{ locked: boolean; retryAfter: number }> {
  const now = new Date();
  const filter = { _id: admin._id, password: stringValue(admin.password), isActive: true, "security.accountLocked": { $ne: true } };
  const limit = STUDENT_ADMIN_SECURITY_LIMITS.MAX_LOGIN_ATTEMPTS;
  const lockMs = STUDENT_ADMIN_SECURITY_LIMITS.ACCOUNT_LOCK_MINUTES * 60000;
  const locked = await model.updateOne(
    { ...filter, "security.loginAttempts": { $gte: limit - 1 } },
    { $set: { "security.loginAttempts": limit, "security.accountLocked": true, "security.lockedUntil": new Date(now.getTime() + lockMs), "security.lastFailedLoginAt": now } },
    { runValidators: true },
  ).exec();
  if (locked.matchedCount === 1) return { locked: true, retryAfter: Math.ceil(lockMs / 1000) };
  const incremented = await model.updateOne(
    { ...filter, $or: [{ "security.loginAttempts": { $lt: limit - 1 } }, { "security.loginAttempts": { $exists: false } }] },
    { $inc: { "security.loginAttempts": 1 }, $set: { "security.lastFailedLoginAt": now } },
    { runValidators: true },
  ).exec();
  if (incremented.matchedCount === 1) return { locked: false, retryAfter: 0 };
  const retry = await model.updateOne(
    { ...filter, "security.loginAttempts": { $gte: limit - 1 } },
    { $set: { "security.loginAttempts": limit, "security.accountLocked": true, "security.lockedUntil": new Date(now.getTime() + lockMs), "security.lastFailedLoginAt": now } },
    { runValidators: true },
  ).exec();
  if (retry.matchedCount === 1) return { locked: true, retryAfter: Math.ceil(lockMs / 1000) };
  const current = asRecord(await model.findById(admin._id).select("security").lean().exec());
  const security = getAdminSecurity(current);
  return { locked: studentAdminIsLocked(current), retryAfter: studentAdminIsLocked(current) ? lockRemaining(security.lockedUntil) : 0 };
}
function invalidCredentials(): LoginFailure {
  return {
    success: false,
    message: "Invalid credentials.",
    code: "INVALID_CREDENTIALS",
  };
}
function validateLoginInput(
  input: LoginInput,
):
  | { valid: true; identifier: string; password: string }
  | { valid: false; result: LoginFailure } {
  const identifier =
    typeof input?.identifier === "string" ? input.identifier.normalize("NFKC").trim() : "";
  const password = typeof input?.password === "string" ? input.password : "";
  if (!identifier || !password) {
    return {
      valid: false,
      result: {
        success: false,
        message: "Login identifier and password are required.",
        code: "INVALID_INPUT",
      },
    };
  }
  if (
    identifier.length > MAX_IDENTIFIER_LENGTH ||
    !identifier.trim() ||
    /[\u0000-\u001f\u007f]/.test(identifier)
  ) {
    return {
      valid: false,
      result: {
        success: false,
        message: "Invalid login identifier.",
        code: "INVALID_IDENTIFIER",
      },
    };
  }
  if (
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH ||
    password.includes("\u0000")
  ) {
    return {
      valid: false,
      result: {
        success: false,
        message: "Invalid password.",
        code: "INVALID_PASSWORD",
      },
    };
  }
  return { valid: true, identifier, password };
}
function failure(message: string, code: string): LoginFailure {
  return { success: false, message, code };
}
function getSessionTypeForUser(user: AuthUser): AuthSessionType {
  if (user.authenticationMode === "student-admin") return "student-admin";
  if (user.userType === "admin") return "admin";
  return user.authenticationMode === "student-dashboard"
    ? "student-dashboard"
    : "student";
}
function createUserToken(user: AuthUser, expiresIn = AUTH_SESSION_MAX_AGE): string {
  if (!Number.isSafeInteger(expiresIn) || expiresIn < 1 || expiresIn > AUTH_SESSION_MAX_AGE) throw new Error("Invalid session lifetime.");
  if (!user.id || !user.identifier) {
    throw new Error("Cannot create a session without a user ID and identifier.");
  }
  const sessionType = getSessionTypeForUser(user);
  const role = user.userType;
  const coreUser: CoreAuthUser = {
    id: user.id,
    identifier: user.identifier,
    role,
    ...(role === "admin" ? { adminRole: normalizeAdminRole(user.role) } : {}),
    sessionType,
    ...(user.sessionVersion !== undefined ? { sessionVersion: user.sessionVersion } : {}),
    ...(user.permissionsVersion !== undefined ? { permissionsVersion: user.permissionsVersion } : {}),
  };
  if ((sessionType === "student-dashboard" || sessionType === "student") && (typeof user.sessionVersion !== "number" || !Number.isSafeInteger(user.sessionVersion) || user.sessionVersion < 0)) throw new Error("Student sessions require a current session version.");
  if (sessionType === "student-admin" && (user.sessionVersion === undefined || user.permissionsVersion === undefined)) {
    throw new Error("Student Operations sessions require current authorization versions.");
  }
  return createAccessToken({ ...coreUser, expiresIn });
}
async function authenticateAdmin(
  admin: DatabaseRecord,
  password: string,
): Promise<LoginResult> {
  await clearExpiredAdminLock(admin);
  const refreshed = await AdminModel.findById(admin._id).select("+password").maxTimeMS(8000).lean().exec();
  if (!refreshed) return invalidCredentials();
  admin = asRecord(refreshed);
  if (!VALID_ADMIN_ROLES.includes(stringValue(admin.role) as AdminRole) || isStudentOperationsAdmin(admin.role)) {
    return failure("Admin account role is not configured correctly.", "AUTHENTICATION_ERROR");
  }
  if (admin.isActive !== true) {
    return failure("This admin account is inactive.", "ACCOUNT_DISABLED");
  }
  if (admin.isEmailVerified !== true) {
    return failure("Please verify the Main Admin email before signing in.", "EMAIL_NOT_VERIFIED");
  }
  if (adminIsLocked(admin)) {
    const security = getAdminSecurity(admin);
    return {
      success: false,
      message: "Admin account is temporarily locked.",
      code: "ACCOUNT_TEMPORARILY_LOCKED",
      retryAfter: lockRemaining(security.lockedUntil),
    };
  }
  const storedPassword = getAdminPasswordHash(admin);
  if (!storedPassword) {
    return failure(
      "Admin account credentials are not configured correctly.",
      "AUTHENTICATION_ERROR",
    );
  }
  if (!(await verifyUserPassword(password, storedPassword))) {
    const failed = await registerFailedLogin("admin", admin);
    if (failed.locked) {
      return {
        success: false,
        message: "Admin account locked after multiple failed attempts.",
        code: "ACCOUNT_TEMPORARILY_LOCKED",
        retryAfter: failed.retryAfter,
      };
    }
    return invalidCredentials();
  }
  const user = sanitizeAdmin(admin);
  if (!user.id || !user.identifier || !user.email) {
    return failure("Admin account is not configured correctly.", "AUTHENTICATION_ERROR");
  }
  const accountStillActive = await updateAdminLogin(admin);
  if (!accountStillActive) {
    return failure(
      "This admin account is no longer active. Please contact the administrator.",
      "ACCOUNT_DISABLED",
    );
  }
  const current = asRecord(await AdminModel.findById(admin._id).select("+password").maxTimeMS(8000).lean().exec());
  if (current.isActive !== true || current.isEmailVerified !== true || current.role !== admin.role ||
      getAdminPasswordHash(current) !== storedPassword || adminIsLocked(current) ||
      getAdminSessionVersion(current) !== user.sessionVersion || !adminSessionBoundaryValid(current)) {
    return failure("Account authorization changed. Please sign in again.", "SESSION_CHANGED");
  }
  const currentUser = sanitizeAdmin(current);
  return {
    success: true,
    message: "Admin login successful.",
    user: currentUser,
    token: createUserToken(currentUser),
    expiresIn: AUTH_SESSION_MAX_AGE,
  };
}
async function authenticateStudentAdmin(
  admin: DatabaseRecord,
  password: string,
  model: StudentAdminModel,
): Promise<LoginResult> {
  await clearExpiredStudentAdminLock(admin, model);
  const refreshed = await model.findById(admin._id).select("+password").maxTimeMS(8000).lean().exec();
  if (!refreshed) return invalidCredentials();
  admin = asRecord(refreshed);
  if (admin.role !== "Student Operations Admin") {
    return failure("Student Admin role is not configured correctly.", "AUTHENTICATION_ERROR");
  }
  if (admin.isEmailVerified !== true) {
    return failure("Please verify your Student Operations Admin email before signing in.", "EMAIL_NOT_VERIFIED");
  }
  if (admin.registrationStatus !== "active") {
    return failure("Student Operations Admin registration is not active yet.", "REGISTRATION_NOT_ACTIVE");
  }
  if (admin.isActive !== true) {
    return failure("This Student Operations Admin account is inactive.", "ACCOUNT_DISABLED");
  }
  if (studentAdminIsLocked(admin)) {
    const security = getAdminSecurity(admin);
    return {
      success: false,
      message: "Student Operations Admin account is temporarily locked.",
      code: "ACCOUNT_TEMPORARILY_LOCKED",
      retryAfter: lockRemaining(security.lockedUntil),
    };
  }
  const storedPassword = stringValue(admin.password);
  if (!storedPassword) {
    return failure(
      "Student Admin credentials are not configured correctly.",
      "AUTHENTICATION_ERROR",
    );
  }
  if (!(await verifyUserPassword(password, storedPassword))) {
    const failed = await registerFailedStudentAdminLogin(admin, model);
    if (failed.locked) {
      return {
        success: false,
        message: "Student Operations Admin account locked after multiple failed attempts.",
        code: "ACCOUNT_TEMPORARILY_LOCKED",
        retryAfter: failed.retryAfter,
      };
    }
    return invalidCredentials();
  }
  if (admin.mainAdminApprovalStatus !== "approved" || !canStudentAdminAccessPortal(admin as StudentAdminAccessRecord)) {
    return failure("Student Operations portal access is not enabled. Contact Main Admin.", "PORTAL_ACCESS_DENIED");
  }
  const accountStillActive = await updateStudentAdminLogin(admin, model);
  if (!accountStillActive) {
    return failure("Account authorization changed. Please sign in again.", "SESSION_CHANGED");
  }
  const current = await model.findById(admin._id).select("+password").maxTimeMS(8000).lean().exec();
  const currentRecord = asRecord(current);
  if (!current || currentRecord.mainAdminApprovalStatus !== "approved" || currentRecord.password !== storedPassword || !canStudentAdminAccessPortal(currentRecord as StudentAdminAccessRecord)) {
    return failure("Account authorization changed. Please sign in again.", "SESSION_CHANGED");
  }
  const user = sanitizeStudentAdmin(currentRecord);
  if (!user.id || !user.adminId || !user.email) {
    return failure("Student Admin account is not configured correctly.", "AUTHENTICATION_ERROR");
  }
  if (!isStudentAdminSessionValid(currentRecord as StudentAdminAccessRecord, user.sessionVersion!, new Date(Math.floor(Date.now() / 1000) * 1000))) return failure("Account authorization changed. Please sign in again.", "SESSION_CHANGED");
  const revokedAt = dateValue(getAdminSecurity(currentRecord).sessionsRevokedAt);
  if (revokedAt && Math.floor(Date.now() / 1000) * 1000 <= revokedAt.getTime()) {
    return failure("Account sessions were recently revoked. Please sign in again.", "SESSION_CHANGED");
  }
  return {
    success: true,
    message: "Student Operations Admin login successful.",
    user,
    token: createUserToken(user),
    expiresIn: AUTH_SESSION_MAX_AGE,
  };
}
function normalizeAssessmentDomain(value: unknown): string {
  return stringValue(value).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
}
async function validateOfficialResult(student: DatabaseRecord): Promise<LoginFailure | null> {
  const model = await getAssessmentAttemptModel();
  const v2 = student.flowVersion === 2;
  const attemptFilter = v2 ? { _id: idString(student.selectionAttemptId), studentId: idString(student._id) } : { studentId: idString(student._id) };
  if (v2 && !/^[a-f0-9]{24}$/i.test(idString(student.selectionAttemptId))) return failure("Selection attempt is missing.", "ASSESSMENT_RESULT_INVALID");
  const attempt = await model.findOne(attemptFilter).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
  const domain = normalizeAssessmentDomain(student.selectionAssessmentDomain || student.assessmentDomain || student.selectedInternshipDomain || student.internshipDomain || student.selectedDomain || student.internshipTrack);
  if (!attempt || !hasOfficialAssessmentEvidence(attempt) || attempt.status !== "passed" || !domain || domain !== normalizeAssessmentDomain(attempt.domain) || attempt.totalScore !== student.assessmentScore || !dateValue(attempt.resultDeclaredAt) || !dateValue(student.resultDeclaredAt) || dateValue(attempt.resultDeclaredAt)!.getTime() > Date.now() || dateValue(attempt.resultDeclaredAt)?.getTime() !== dateValue(student.resultDeclaredAt)?.getTime()) {
    return failure("Official assessment result requires verification.", "ASSESSMENT_RESULT_INVALID");
  }
  if (v2 && (attempt.flowVersion !== 2 || attempt.assessmentKind !== "selection" || attempt.applicationId !== student.applicationId || attempt.applicantId !== student.applicantId || idString(attempt.assessmentRef) !== idString(student.selectionAssessmentId) || attempt.passingMarks !== student.assessmentPassingScore || domain !== normalizeAssessmentDomain(student.applicationDomain || student.selectionAssessmentDomain))) {
    return failure("Selection assessment identity requires verification.", "ASSESSMENT_RESULT_INVALID");
  }
  return null;
}
function validateDomainIdentity(student: DatabaseRecord, dashboard: boolean): LoginFailure | null {
  if (student.flowVersion !== 2) return null;
  const key = (value: unknown) => stringValue(value).toLowerCase().replace(/\s+/g, " ");
  const domain = key(student.applicationDomain || student.selectionAssessmentDomain);
  const assessmentDomain = key(student.selectionAssessmentDomain);
  const track = key(student.internshipTrack);
  if (!domain || (assessmentDomain && assessmentDomain !== domain) || (track && track !== domain) || !stringValue(student.applicantId) || student.emailVerified !== true) return failure("Approved application identity requires verification.", "MAIN_ADMIN_APPROVAL_REQUIRED");
  if (dashboard && (!INTERN_ID.test(stringValue(student.dashboardStudentId)) || normalizeStudentId(stringValue(student.dashboardStudentId)) === normalizeStudentId(stringValue(student.applicantId)) || normalizeStudentId(stringValue(student.dashboardStudentId)) === normalizeStudentId(stringValue(student.studentId)) || key(student.enrolledDomain) !== domain || !student.enrollmentId || !student.initialCredentialsRevokedAt || student.loginEnabled !== false)) return failure("Enrollment identity requires verification.", "ENROLLMENT_SYNC_REQUIRED");
  if (!dashboard && isStatus(student.studentOpsApprovalStatus, "approved")) return failure("Use your final internship dashboard credentials.", "LOGIN_DISABLED");
  return null;
}
async function validateMainStudentWorkflow(student: DatabaseRecord): Promise<LoginFailure | null> {
  const version = student.applicantSessionVersion ?? 0;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) return failure("Account session requires verification.", "SESSION_CHANGED");
  const identityError = validateDomainIdentity(student, false);
  if (identityError) return identityError;
  if (!isStatus(student.applicationStatus, "approved")) {
    if (isStatus(student.applicationStatus, "pending", "submitted", "under review")) {
      return failure(
        "Your application is still awaiting Main Admin approval.",
        "APPLICATION_PENDING",
      );
    }
    if (isStatus(student.applicationStatus, "rejected")) {
      return failure("Your application has been rejected.", "APPLICATION_REJECTED");
    }
    return failure("Your application is not approved yet.", "APPLICATION_NOT_APPROVED");
  }
  if (!isStatus(student.adminApprovalStatus, "approved")) {
    return failure(
      "Main Admin approval is required before student login.",
      "MAIN_ADMIN_APPROVAL_REQUIRED",
    );
  }
  if (REQUIRE_EMAIL_VERIFICATION && student.emailVerified !== true) {
    return failure("Please verify your email before signing in.", "EMAIL_NOT_VERIFIED");
  }
  if (student.credentialsGenerated !== true) {
    return failure("Student credentials have not been generated yet.", "CREDENTIALS_NOT_GENERATED");
  }
  if (student.loginEnabled !== true) {
    return failure("Student login is currently disabled.", "LOGIN_DISABLED");
  }
  if (!stringValue(student.applicationId) || student.initialCredentialsRevokedAt || student.isActive !== true || studentMainIsLocked(student)) {
    return failure("Initial portal access is no longer available.", "LOGIN_DISABLED");
  }
  const statusOnly = isStatus(student.paymentStatus, "paid") || student.paymentReconciliationRequired === true;
  if (student.journeyExpired === true && !statusOnly) {
    console.warn("[CyberNet Auth] Applicant access denied", { blocker: "JOURNEY_EXPIRED_FLAG" });
    return failure("Initial portal access requires Main Admin verification.", "CREDENTIALS_EXPIRED");
  }
  if (!/^[a-f0-9]{24}$/i.test(idString(student.adminApprovedBy)) || !dateValue(student.adminApprovedAt) || dateValue(student.adminApprovedAt)!.getTime() > Date.now()) return failure("Main Admin approval evidence is missing.", "MAIN_ADMIN_APPROVAL_REQUIRED");
  const now = Date.now();
  if (student.flowVersion === 2) {
    const issued = dateValue(student.credentialsGeneratedAt)?.getTime();
    const expiry = dateValue(student.credentialsExpiresAt)?.getTime();
    if (issued === undefined || expiry === undefined || issued > now || expiry !== issued + 72 * 3600000) {
      console.warn("[CyberNet Auth] Applicant access denied", { blocker: "INVALID_ORIGINAL_CREDENTIAL_WINDOW" });
      return failure("Applicant credential dates require Main Admin verification.", "CREDENTIALS_EXPIRED");
    }
    if (expiry <= now && !statusOnly) return failure("Your original applicant credentials have expired.", "CREDENTIALS_EXPIRED");
    const journey = dateValue(student.journeyExpiresAt)?.getTime();
    if (!statusOnly && student.journeyExpiresAt != null && (journey === undefined || journey <= now)) {
      console.warn("[CyberNet Auth] Applicant access denied", { blocker: "JOURNEY_DEADLINE_CONFLICT" });
      return failure("Applicant access dates require Main Admin verification.", "CREDENTIALS_EXPIRED");
    }
  }
  if (statusOnly) {
    const issued = dateValue(student.credentialsGeneratedAt)?.getTime();
    const expiry = dateValue(student.credentialsExpiresAt)?.getTime();
    if (issued === undefined || expiry === undefined || issued > now || expiry <= issued || expiry > issued + 72 * 3600000) return failure("Applicant credential dates require Main Admin verification.", "CREDENTIALS_EXPIRED");
    return null;
  }
  const passed = hasStudentPassedAssessment(student as Parameters<typeof hasStudentPassedAssessment>[0]);
  if (passed || isStatus(student.resultStatus, "passed")) {
    if (!passed) return failure("Official assessment is not passed.", "ASSESSMENT_RESULT_INVALID");
    const resultError = await validateOfficialResult(student);
    if (resultError) return resultError;
    const declared = dateValue(student.resultDeclaredAt)?.getTime();
    const start = dateValue(student.internshipSelectionWindowStartedAt)?.getTime();
    const deadline = dateValue(student.internshipSelectionDeadlineAt)?.getTime();
    const originalExpiry = dateValue(student.credentialsExpiresAt)?.getTime();
    const validDeadline = declared !== undefined && deadline !== undefined && (
      (student.flowVersion !== 2 && deadline === declared + 72 * 3600000) ||
      (student.flowVersion === 2 && originalExpiry !== undefined && deadline > declared && deadline <= Math.min(originalExpiry, declared + 72 * 3600000))
    );
    if (declared === undefined || declared > now || start !== declared || !validDeadline || deadline === undefined || deadline <= now || student.internshipSelectionWindowExpired === true) {
      return failure("Your original 72-hour internship payment window has expired or is invalid.", "CREDENTIALS_EXPIRED");
    }
    const credentialDeadline = dateValue(student.credentialsExpiresAt);
    const journeyDeadline = dateValue(student.journeyExpiresAt);
    if (student.flowVersion === 2 && (!credentialDeadline || credentialDeadline.getTime() <= now || (student.journeyExpiresAt != null && (!journeyDeadline || journeyDeadline.getTime() <= now)))) return failure("Your original applicant access window has expired.", "CREDENTIALS_EXPIRED");
    return null;
  }
  const expiresAt = dateValue(student.credentialsExpiresAt);
  const journeyExpiresAt = dateValue(student.journeyExpiresAt);
  const issuedAt = dateValue(student.credentialsGeneratedAt);
  if (!issuedAt || issuedAt.getTime() > now || !expiresAt || expiresAt.getTime() <= now || expiresAt.getTime() <= issuedAt.getTime() || expiresAt.getTime() - issuedAt.getTime() > 72 * 3600000 || (journeyExpiresAt && journeyExpiresAt.getTime() <= now)) {
    return failure("Your student credentials have expired. Please contact the administration.", "CREDENTIALS_EXPIRED");
  }
  return null;
}
async function resolveAuthenticatedApplicantJourney(student: DatabaseRecord): Promise<Pick<AuthUser, "applicantJourneyStage" | "applicantNextPath">> {
  if (isStatus(student.paymentStatus, "paid")) {
    const review = { applicantJourneyStage: "payment-review", applicantNextPath: "/student/payment" } as const;
    if (student.paymentReconciliationRequired === true || !hasStudentPassedAssessment(student as Parameters<typeof hasStudentPassedAssessment>[0]) || !hasStudentVerifiedPayment(student as Parameters<typeof hasStudentVerifiedPayment>[0]) || validatePaidPlan(student)) return review;
    try {
      if (await validateOfficialResult(student) || await validateDashboardLedger(student)) return review;
    } catch {
      return review;
    }
    return { applicantJourneyStage: "admission-review", applicantNextPath: "/student/payment" };
  }
  if (student.paymentReconciliationRequired === true) {
    return { applicantJourneyStage: "payment-review", applicantNextPath: "/student/payment" };
  }
  if (hasStudentPassedAssessment(student as Parameters<typeof hasStudentPassedAssessment>[0])) {
    const planCode = resolveInternshipPlan(student);
    const plan = planCode ? INTERNSHIP_PLANS[planCode] : null;
    const selected = plan !== null &&
      /^[a-f0-9]{24}$/i.test(idString(student.internshipId)) &&
      numberValue(student.internshipDurationMonths, -1) === plan.months &&
      numberValue(student.internshipDurationDays, -1) === plan.days &&
      numberValue(student.paymentAmount, -1) === plan.amount &&
      stringValue(student.paymentCurrency).toUpperCase() === "INR";
    return selected
      ? { applicantJourneyStage: "payment", applicantNextPath: "/student/payment" }
      : { applicantJourneyStage: "internship-selection", applicantNextPath: "/student/internships" };
  }
  if (isStatus(student.resultStatus, "failed") || isStatus(student.assessmentStatus, "failed", "evaluated")) {
    return { applicantJourneyStage: "assessment-result", applicantNextPath: "/assessment" };
  }
  return { applicantJourneyStage: "assessment", applicantNextPath: "/assessment" };
}
async function authenticateStudentMain(
  student: DatabaseRecord,
  password: string,
): Promise<LoginResult> {
  await clearExpiredStudentMainLock(student);
  const refreshed = await StudentModel.findById(student._id).select("+loginPasswordHash").maxTimeMS(8000).lean().exec();
  if (!refreshed) return invalidCredentials();
  student = asRecord(refreshed);
  if (student.isActive !== true) {
    return failure("This student account is inactive.", "ACCOUNT_DISABLED");
  }
  if (studentMainIsLocked(student)) {
    return {
      success: false,
      message: "Student account is temporarily locked.",
      code: "ACCOUNT_TEMPORARILY_LOCKED",
      retryAfter: lockRemaining(student.lockedUntil),
    };
  }
  const storedPassword = getStudentMainPasswordHash(student);
  if (!storedPassword) {
    return failure("Student account credentials are not configured correctly.", "AUTHENTICATION_ERROR");
  }
  if (!(await verifyUserPassword(password, storedPassword))) {
    const failed = await registerFailedLogin("student", student);
    if (failed.locked) {
      return {
        success: false,
        message: "Student account locked after multiple failed attempts.",
        code: "ACCOUNT_TEMPORARILY_LOCKED",
        retryAfter: failed.retryAfter,
      };
    }
    return invalidCredentials();
  }
  const workflowError = await validateMainStudentWorkflow(student);
  if (workflowError) return workflowError;
  const user = sanitizeStudent(student, "student");
  if (!user.id || !user.identifier) {
    return failure("Student account is not configured correctly.", "AUTHENTICATION_ERROR");
  }
  const accountStillEligible = await updateStudentMainLogin(student);
  if (!accountStillEligible) {
    return failure(
      "Student login is no longer enabled for this account.",
      "LOGIN_DISABLED",
    );
  }
  const current = await StudentModel.findById(student._id).select("+loginPasswordHash").maxTimeMS(8000).lean().exec();
  const currentStudent = asRecord(current);
  if (!current || getStudentMainPasswordHash(currentStudent) !== storedPassword || (currentStudent.applicantSessionVersion ?? 0) !== (student.applicantSessionVersion ?? 0)) return failure("Account authorization changed. Please sign in again.", "SESSION_CHANGED");
  const currentError = await validateMainStudentWorkflow(currentStudent);
  if (currentError) return currentError;
  const currentUser: AuthUser = { ...sanitizeStudent(currentStudent, "student"), ...await resolveAuthenticatedApplicantJourney(currentStudent) };
  const statusOnly = currentUser.applicantJourneyStage === "payment-review" || currentUser.applicantJourneyStage === "admission-review";
  const deadline = dateValue(isStatus(currentStudent.resultStatus, "passed") ? currentStudent.internshipSelectionDeadlineAt : currentStudent.credentialsExpiresAt);
  const deadlines = [deadline, dateValue(currentStudent.credentialsExpiresAt), dateValue(currentStudent.journeyExpiresAt)].filter((value): value is Date => value !== null);
  const expiresIn = statusOnly ? Math.min(AUTH_SESSION_MAX_AGE, 900) : deadlines.length ? Math.min(AUTH_SESSION_MAX_AGE, Math.floor((Math.min(...deadlines.map(value => value.getTime())) - Date.now()) / 1000)) : 0;
  if (expiresIn < 1) return failure("Student credentials have expired.", "CREDENTIALS_EXPIRED");
  const token = createUserToken(currentUser, expiresIn);
  const authorized = statusOnly ? await getVerifiedApplicantStatusFromToken(token) : await getVerifiedApplicantFromToken(token);
  if (!authorized) return failure("Applicant authorization changed. Please contact Main Admin or sign in again.", "SESSION_CHANGED");
  return {
    success: true,
    message: "Student login successful.",
    user: currentUser,
    token,
    expiresIn,
  };
}
async function validateDashboardLedger(student: DatabaseRecord): Promise<LoginFailure | null> {
  const planCode = resolveInternshipPlan(student);
  if (!planCode) return failure("Invalid internship plan.", "INTERNSHIP_PLAN_INVALID");
  const plan = INTERNSHIP_PLANS[planCode];
  const records = await Payment.find({
     $or: [{ orderId: stringValue(student.razorpayOrderId) }, { paymentId: stringValue(student.razorpayPaymentId) }],
  }).limit(2).maxTimeMS(8000).exec();
  const payment = records[0];
  const owner = payment ? idString(payment.studentId) : "";
  const blockers: string[] = [];
  if (records.length !== 1 || !payment) {
    blockers.push("PAYMENT_LEDGER_MISSING_OR_DUPLICATE");
  } else {
    if (![idString(student._id), stringValue(student.studentId)].filter(Boolean).includes(owner)) blockers.push("PAYMENT_OWNER_MISMATCH");
    if (!stringValue(student.email) || normalizeEmail(stringValue(payment.email)) !== normalizeEmail(stringValue(student.email))) blockers.push("PAYMENT_EMAIL_MISMATCH");
    if (payment.orderId !== student.razorpayOrderId || payment.paymentId !== student.razorpayPaymentId) blockers.push("PAYMENT_REFERENCE_MISMATCH");
    if (payment.verificationSource !== student.paymentVerificationSource) blockers.push("PAYMENT_SOURCE_MISMATCH");
    if (payment.planCode !== planCode || payment.planDurationDays !== plan.days || payment.amount !== plan.amount || payment.currency !== "INR") blockers.push("PAYMENT_PLAN_MISMATCH");
    if (payment.status !== "success" || payment.archivedAt) blockers.push("PAYMENT_NOT_ACTIVE_SUCCESS");
    if (payment.reconciliationRequired === true || asRecord(payment).requiresPaymentReconciliation === true || student.paymentReconciliationRequired === true || ["pending", "processing", "failed"].includes(stringValue(payment.reconciliationStatus))) blockers.push("PAYMENT_RECONCILIATION_PENDING");
    if (numberValue(payment.totalRefundedAmount) !== 0 || numberValue(payment.totalRefundedAmountInPaise) !== 0) blockers.push("PAYMENT_REFUND_PRESENT");
    const captures = Array.isArray(payment.paymentAttempts) ? payment.paymentAttempts.filter(attempt => attempt.status === "captured") : [];
    if (captures.length !== 1 || captures[0]?.paymentId !== payment.paymentId || captures[0]?.amount !== plan.amount || captures[0]?.amountInPaise !== plan.amount * 100 || captures[0]?.currency !== "INR") blockers.push("PAYMENT_CAPTURE_MISMATCH");
    if (!hasVerifiedPaymentEvidence(payment)) blockers.push("PAYMENT_OFFICIAL_EVIDENCE_INVALID");
    const domain = normalizeAssessmentDomain(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain);
    if (!domain || domain !== normalizeAssessmentDomain(payment.internship)) blockers.push("PAYMENT_DOMAIN_MISMATCH");
    if (!stringValue(student.applicationId) || stringValue(payment.applicationId) !== stringValue(student.applicationId) || !/^[a-f0-9]{24}$/.test(idString(student.internshipId)) || idString(payment.internshipId) !== idString(student.internshipId)) blockers.push("PAYMENT_ENROLLMENT_MISMATCH");
  }
  if (blockers.length) {
    console.warn("[CyberNet Auth] Payment ledger authorization denied", { blockers });
    return failure("Payment requires verification by Main Admin.", "PAYMENT_RECONCILIATION_REQUIRED");
  }
  return null;
}
async function loadAuthorizedOperations(student: DatabaseRecord) {
  const model = await getStudentOperationsModel();
  const records = await model.find({ mainStudentId: idString(student._id) })
    .limit(2).maxTimeMS(8000).lean().exec();
  const record = records[0];
  if (records.length !== 1 || !record) return null;
  const blockers = getStudentOperationsDashboardAccessBlockers(record);
  if (blockers.length) {
    console.warn("[CyberNet Auth] Enrollment model blockers", { blockers });
    return null;
  }
  if (
    !INTERN_ID.test(stringValue(student.dashboardStudentId)) ||
    record.dashboardStudentId !== student.dashboardStudentId ||
    normalizeEmail(stringValue(record.email)) !== normalizeEmail(stringValue(student.email)) ||
    record.applicationId !== student.applicationId ||
    idString(record.internshipId) !== idString(student.internshipId) ||
    record.studentId !== student.studentId ||
    record.internshipDurationDays !== student.internshipDurationDays ||
    record.internshipDurationMonths !== student.internshipDurationMonths ||
    record.paymentAmount !== student.paymentAmount ||
    idString(record.adminApprovedBy) !== idString(student.adminApprovedBy) ||
    dateValue(record.adminApprovedAt)?.getTime() !== dateValue(student.adminApprovedAt)?.getTime() ||
    idString(record.operationsApprovedBy) !== idString(student.studentOpsApprovedBy) ||
    dateValue(record.operationsApprovedAt)?.getTime() !== dateValue(student.studentOpsApprovedAt)?.getTime() ||
    record.internshipPlanCode !== resolveInternshipPlan(student) ||
    record.razorpayOrderId !== student.razorpayOrderId ||
    record.razorpayPaymentId !== student.razorpayPaymentId ||
    dateValue(record.internshipStartedAt)?.getTime() !== dateValue(student.internshipStartedAt)?.getTime() ||
    dateValue(record.internshipEndsAt)?.getTime() !== dateValue(student.internshipEndsAt)?.getTime() ||
    record.dashboardCredentialsEmailSent !== true ||
    student.dashboardCredentialsEmailSent !== true ||
    dateValue(record.dashboardCredentialsEmailSentAt)?.getTime() !== dateValue(student.dashboardCredentialsEmailSentAt)?.getTime() ||
    record.dashboardMustChangePassword !== student.dashboardMustChangePassword ||
    dateValue(record.dashboardCredentialsGeneratedAt)?.getTime() !== dateValue(student.dashboardCredentialsGeneratedAt)?.getTime() ||
    dateValue(record.dashboardCredentialsExpiresAt)?.getTime() !== dateValue(student.dashboardCredentialsExpiresAt)?.getTime() ||
    dateValue(record.dashboardPasswordChangedAt)?.getTime() !== dateValue(student.dashboardPasswordChangedAt)?.getTime() ||
    typeof record.dashboardSessionVersion !== "number" ||
    !Number.isSafeInteger(record.dashboardSessionVersion) ||
    record.dashboardSessionVersion < 0 ||
    student.dashboardSessionVersion !== record.dashboardSessionVersion
  ) {
    const mismatches = [
      ["INTERN_ID", record.dashboardStudentId, student.dashboardStudentId],
      ["STUDENT_ID", record.studentId, student.studentId],
      ["APPLICATION_ID", record.applicationId, student.applicationId],
      ["PLAN", record.internshipPlanCode, resolveInternshipPlan(student)],
      ["SESSION_VERSION", record.dashboardSessionVersion, student.dashboardSessionVersion],
      ["PASSWORD_STATE", record.dashboardMustChangePassword, student.dashboardMustChangePassword],
      ["CREDENTIAL_GENERATION", dateValue(record.dashboardCredentialsGeneratedAt)?.getTime(), dateValue(student.dashboardCredentialsGeneratedAt)?.getTime()],
      ["CREDENTIAL_EXPIRY", dateValue(record.dashboardCredentialsExpiresAt)?.getTime(), dateValue(student.dashboardCredentialsExpiresAt)?.getTime()],
      ["EMAIL_DELIVERY_DATE", dateValue(record.dashboardCredentialsEmailSentAt)?.getTime(), dateValue(student.dashboardCredentialsEmailSentAt)?.getTime()],
    ].filter(([, left, right]) => left !== right).map(([name]) => name);
    console.warn("[CyberNet Auth] Enrollment identity mismatch", { blockers: mismatches.length ? mismatches : ["ENROLLMENT_EVIDENCE_MISMATCH"] });
    return null;
  }
  return record;
}
async function validateDashboardWorkflow(
  student: DatabaseRecord,
): Promise<LoginFailure | null> {
  const identityError = validateDomainIdentity(student, true);
  if (identityError) return identityError;
  if (!hasStudentPassedAssessment(student as Parameters<typeof hasStudentPassedAssessment>[0])) return failure("Official assessment is not passed.", "ASSESSMENT_RESULT_INVALID");
  if (student.emailVerified !== true) {
    return failure("Please verify your email before accessing the dashboard.", "EMAIL_NOT_VERIFIED");
  }
  if (student.isActive !== true || (student.flowVersion !== 2 && studentMainIsLocked(student))) return failure("Student account is restricted.", "ACCOUNT_DISABLED");
  if (!/^[a-f0-9]{24}$/i.test(idString(student.adminApprovedBy)) || !dateValue(student.adminApprovedAt) || dateValue(student.adminApprovedAt)!.getTime() > Date.now()) return failure("Main Admin approval evidence is missing.", "MAIN_ADMIN_APPROVAL_REQUIRED");
  if (!isStatus(student.applicationStatus, "approved")) {
    return failure("Your application is not approved.", "APPLICATION_NOT_APPROVED");
  }
  if (!isStatus(student.adminApprovalStatus, "approved")) {
    return failure("Main Admin approval is required for dashboard access.", "MAIN_ADMIN_APPROVAL_REQUIRED");
  }
  if (
    !isStatus(student.assessmentStatus, "passed", "evaluated") ||
    !isStatus(student.resultStatus, "passed")
  ) {
    return failure(
      "You must pass the required assessment before accessing the internship dashboard.",
      "ASSESSMENT_NOT_PASSED",
    );
  }
  if (!isStatus(student.internshipStatus, "approved", "active")) {
    return failure("Your internship has not been approved for dashboard access.", "INTERNSHIP_NOT_APPROVED");
  }
  if (!isStatus(student.paymentStatus, "paid")) {
    return failure("Internship payment has not been verified.", "PAYMENT_NOT_VERIFIED");
  }
  if (!hasStudentVerifiedPayment(student as Parameters<typeof hasStudentVerifiedPayment>[0])) return failure("Payment requires verification.", "PAYMENT_RECONCILIATION_REQUIRED");
  const paymentPlanError = validatePaidPlan(student);
  if (paymentPlanError) return paymentPlanError;
  if (!isStatus(student.studentOpsApprovalStatus, "approved")) {
    return failure("Student Operations approval is still pending.", "STUDENT_OPS_NOT_APPROVED");
  }
  if (!/^[a-f0-9]{24}$/i.test(idString(student.studentOpsApprovedBy)) || !dateValue(student.studentOpsApprovedAt) || dateValue(student.studentOpsApprovedAt)!.getTime() > Date.now()) {
    return failure("Student Operations approval evidence requires verification.", "ENROLLMENT_SYNC_REQUIRED");
  }
  if (!isStatus(student.studentOpsStatus, "active")) {
    return failure("Student Operations account is not active.", "STUDENT_OPS_NOT_ACTIVE");
  }
  if (!isStatus(student.dashboardStatus, "active")) {
    return failure("Student dashboard is not active.", "DASHBOARD_NOT_ACTIVE");
  }
  if (student.dashboardLoginEnabled !== true) {
    return failure("Dashboard login is disabled.", "DASHBOARD_LOGIN_NOT_ENABLED");
  }
  if (student.dashboardCredentialsGenerated !== true) {
    return failure("Dashboard credentials have not been generated yet.", "DASHBOARD_CREDENTIALS_NOT_GENERATED");
  }
  const start = dateValue(student.internshipStartedAt);
  const end = dateValue(student.internshipEndsAt);
  const plan = resolveInternshipPlan(student);
  if (!start || !end || !plan || start.getTime() > Date.now() || end.getTime() <= Date.now() || end.getTime() - start.getTime() !== INTERNSHIP_PLANS[plan].days * 86400000 || student.dashboardDeactivatedAt || dashboardIsLocked(student)) {
    return failure("Internship dashboard access is not currently available.", "DASHBOARD_NOT_ACTIVE");
  }
  if (student.operationsSyncStatus !== "synced") return failure("Enrollment synchronization requires verification.", "ENROLLMENT_SYNC_REQUIRED");
  const deliveredAt = dateValue(student.dashboardCredentialsEmailSentAt);
  const generationAt = dateValue(student.dashboardCredentialsGeneratedAt);
  if (student.dashboardCredentialsEmailSent !== true || !deliveredAt || !generationAt || deliveredAt.getTime() < generationAt.getTime() || deliveredAt.getTime() > Date.now()) {
    return failure("Dashboard credential delivery or synchronization is pending. Contact Student Operations.", "STUDENT_OPS_NOT_ACTIVE");
  }
  const expiresAt = dateValue(student.dashboardCredentialsExpiresAt);
  const generatedAt = dateValue(student.dashboardCredentialsGeneratedAt);
  const changedAt = dateValue(student.dashboardPasswordChangedAt);
  const now = Date.now();
  const generated = generatedAt?.getTime() ?? NaN;
  const expiry = expiresAt?.getTime() ?? NaN;
  const changed = changedAt?.getTime() ?? NaN;
  const validGeneration = Number.isFinite(generated) && generated <= now;
  const validCredentials = validGeneration && Number.isFinite(expiry) &&
    expiry === end.getTime() && expiry > now && expiry > generated &&
    (student.dashboardMustChangePassword === true ||
      (student.dashboardMustChangePassword === false && Number.isFinite(changed) && changed >= generated && changed <= now));
  if (!validCredentials) {
    return failure(
      "Dashboard credential authorization requires synchronization by Student Operations. Your existing Intern ID and internship dates remain unchanged.",
      "ENROLLMENT_SYNC_REQUIRED",
    );
  }
  const officialError = await validateOfficialResult(student);
  if (officialError) return officialError;
  const ledgerError = await validateDashboardLedger(student);
  if (ledgerError) return ledgerError;
  if (!(await loadAuthorizedOperations(student))) {
    const model = await getStudentOperationsModel();
    const records = await model.find({ mainStudentId: idString(student._id) }).limit(2).maxTimeMS(8000).lean().exec();
    const blockers = records.length === 1 ? getStudentOperationsDashboardAccessBlockers(records[0]) : ["OPERATIONS_RECORD_MISSING_OR_DUPLICATE"];
    console.warn("[CyberNet Auth] Operations authorization denied", { blockers: blockers.length ? blockers : ["OPERATIONS_IDENTITY_OR_SESSION_MISMATCH"] });
    return failure("Enrollment authorization requires secure synchronization by Student Operations.", "ENROLLMENT_SYNC_REQUIRED");
  }
  return null;
}
export async function loginStudentDashboard(
  input: LoginInput,
): Promise<LoginResult> {
  try {
    const validation = validateLoginInput(input);
    if (!validation.valid) return validation.result;
    if (input.mode && input.mode !== "auto" && input.mode !== "student-dashboard") return failure("Invalid authentication mode.", "INVALID_AUTH_MODE");
    await connectDB();
    let student = await findStudentForDashboardLogin(validation.identifier);
    if (!student) return invalidCredentials();
    await clearExpiredDashboardLock(student);
    const refreshed = await StudentModel.findById(student._id).select("+dashboardPasswordHash").maxTimeMS(8000).lean().exec();
    if (!refreshed) return invalidCredentials();
    student = asRecord(refreshed);
    if (student.isActive !== true) {
      return failure("This student account is inactive.", "ACCOUNT_DISABLED");
    }
    if (dashboardIsLocked(student)) {
      return {
        success: false,
        message: "Dashboard account is temporarily locked.",
        code: "DASHBOARD_ACCOUNT_TEMPORARILY_LOCKED",
        retryAfter: lockRemaining(student.dashboardLockedUntil),
      };
    }
    const storedPassword = getStudentDashboardPasswordHash(student);
    if (!storedPassword) return invalidCredentials();
    if (!(await verifyUserPassword(validation.password, storedPassword))) {
      const failed = await registerFailedLogin("dashboard", student);
      if (failed.locked) {
        return {
          success: false,
          message: "Dashboard account locked after multiple failed attempts.",
          code: "DASHBOARD_ACCOUNT_TEMPORARILY_LOCKED",
          retryAfter: failed.retryAfter,
        };
      }
      return invalidCredentials();
    }
    if (student.internshipStatus === "completed" && student.studentOpsStatus === "completed") {
      const version = student.dashboardSessionVersion;
      if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0 || student.dashboardMustChangePassword !== false) return failure("Certificate authorization requires verification.", "ENROLLMENT_SYNC_REQUIRED");
      const officialError = await validateOfficialResult(student);
      if (officialError) return officialError;
      const planError = validatePaidPlan(student);
      if (planError) return planError;
      const ledgerError = await validateDashboardLedger(student);
      if (ledgerError) return ledgerError;
      const current = asRecord(await StudentModel.findById(student._id).select("+dashboardPasswordHash").maxTimeMS(8000).lean().exec());
      if (getStudentDashboardPasswordHash(current) !== storedPassword || current.dashboardSessionVersion !== version || current.dashboardStudentId !== student.dashboardStudentId) return failure("Account authorization changed. Please sign in again.", "SESSION_CHANGED");
      const user = sanitizeStudent(current, "student-dashboard");
      user.sessionVersion = version;
      user.certificateOnly = true;
      const expiresIn = Math.min(AUTH_SESSION_MAX_AGE, 900);
      const token = createUserToken(user, expiresIn);
      if (!(await getVerifiedStudentCertificateFromToken(token))) return failure("Certificate authorization requires verification by Student Operations.", "ENROLLMENT_SYNC_REQUIRED");
      return { success: true, message: "Certificate access granted.", user, token, expiresIn };
    }
    const workflowError = await validateDashboardWorkflow(student);
    if (workflowError) {
      console.warn("[CyberNet Auth] Dashboard workflow denied", { code: workflowError.code });
      return workflowError;
    }
    const user = sanitizeStudent(student, "student-dashboard");
    if (!user.id || !user.identifier) {
      return failure("Student dashboard account is not configured correctly.", "AUTHENTICATION_ERROR");
    }
    const accountStillEligible = await updateStudentDashboardLogin(student);
    if (!accountStillEligible) {
      return failure(
        "Student dashboard access is no longer enabled for this account.",
        "DASHBOARD_LOGIN_NOT_ENABLED",
      );
    }
    const current = await StudentModel.findById(student._id).select("+dashboardPasswordHash").maxTimeMS(8000).lean().exec();
    if (!current) return invalidCredentials();
    const currentStudent = asRecord(current);
    if (getStudentDashboardPasswordHash(currentStudent) !== storedPassword || currentStudent.isActive !== true || currentStudent.dashboardSessionVersion !== student.dashboardSessionVersion) {
      return failure("Account authorization changed. Please sign in again.", "SESSION_CHANGED");
    }
    const currentError = await validateDashboardWorkflow(currentStudent);
    if (currentError) {
      console.warn("[CyberNet Auth] Dashboard recheck denied", { code: currentError.code });
      return currentError;
    }
    const operations = await loadAuthorizedOperations(currentStudent);
    if (!operations || typeof operations.dashboardSessionVersion !== "number") {
      return failure("Student Operations authorization changed.", "SESSION_CHANGED");
    }
    const version = operations.dashboardSessionVersion;
    const issuedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    if (!isStudentOperationsSessionValid(operations, version, issuedAt)) {
      return failure("Account session changed. Please sign in again.", "SESSION_CHANGED");
    }
    const currentUser = sanitizeStudent(currentStudent, "student-dashboard");
    currentUser.sessionVersion = version;
    const end = dateValue(currentStudent.internshipEndsAt);
    const expiresIn = Math.min(AUTH_SESSION_MAX_AGE, Math.floor(((end?.getTime() ?? 0) - Date.now()) / 1000));
    if (expiresIn < 1) return failure("Dashboard access has expired.", "DASHBOARD_NOT_ACTIVE");
    if (currentStudent.dashboardMustChangePassword === false) {
      try {
        const attendance = await recordStudentOperationsLoginAttendance(idString(currentStudent._id), version);
        if (attendance.persisted !== true || attendance.status !== "present") {
          return failure("Attendance could not be recorded safely.", "ATTENDANCE_RECORDING_FAILED");
        }
      } catch (error) {
        logAuthenticationFailure("Login attendance could not be recorded", error);
        return failure("Attendance could not be recorded safely. Please retry or contact Student Operations.", "ATTENDANCE_RECORDING_FAILED");
      }
    }
    const finalOperations = await loadAuthorizedOperations(currentStudent);
    const finalIssuedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    if (!finalOperations || !isStudentOperationsSessionValid(finalOperations, version, finalIssuedAt)) {
      return failure("Account session changed. Please sign in again.", "SESSION_CHANGED");
    }
    const finalExpiresIn = Math.min(expiresIn, Math.floor(((end?.getTime() ?? 0) - Date.now()) / 1000));
    if (finalExpiresIn < 1) return failure("Dashboard access has expired.", "DASHBOARD_NOT_ACTIVE");
    const token = createUserToken(currentUser, finalExpiresIn);
    return {
      success: true,
      message: "Student dashboard login successful.",
      user: currentUser,
      token,
      expiresIn: finalExpiresIn,
    };
  } catch (error) {
    logAuthenticationFailure("Dashboard login failed", error);
    return isDatabaseUnavailable(error)
      ? databaseUnavailableFailure()
      : failure("Unable to complete dashboard login.", "INTERNAL_SERVER_ERROR");
  }
}
export async function login(input: LoginInput): Promise<LoginResult> {
  try {
    const validation = validateLoginInput(input);
    if (!validation.valid) return validation.result;
    const identifier = validation.identifier;
    const requestedMode = input.mode ?? "auto";
    const mode = requestedMode === "auto" && INTERN_ID.test(identifier) ? "student-dashboard" : requestedMode;
    if (
      mode !== "auto" &&
      mode !== "admin" &&
      mode !== "student-admin" &&
      mode !== "student" &&
      mode !== "student-dashboard"
    ) {
      return failure("Invalid authentication mode.", "INVALID_AUTH_MODE");
    }
    if (mode === "student-dashboard") {
      return loginStudentDashboard(validation);
    }
    if (mode !== "student-admin") await connectDB();
    if (mode === "student") {
      const student = await findStudentForMainLogin(identifier);
      return student ? await authenticateStudentMain(student, validation.password) : invalidCredentials();
    }
    if (mode === "admin") {
      const admin = await findAdmin(identifier);
      return admin && !isStudentOperationsAdmin(admin.role) ? await authenticateAdmin(admin, validation.password) : invalidCredentials();
    }
    if (mode === "student-admin") {
      const match = await findStudentAdmin(identifier);
      return match.admin ? await authenticateStudentAdmin(match.admin, validation.password, match.model) : invalidCredentials();
    }
    const [student, admin, match] = await Promise.all([
      findStudentForMainLogin(identifier),
      findAdmin(identifier),
      findStudentAdmin(identifier),
    ]);
    const candidates: { hash: string; authenticate: () => Promise<LoginResult> }[] = [];
    if (student) candidates.push({ hash: getStudentMainPasswordHash(student), authenticate: () => authenticateStudentMain(student, validation.password) });
    if (admin && !isStudentOperationsAdmin(admin.role)) candidates.push({ hash: getAdminPasswordHash(admin), authenticate: () => authenticateAdmin(admin, validation.password) });
    const operationsAdmin = match.admin;
    if (operationsAdmin) candidates.push({ hash: getAdminPasswordHash(operationsAdmin), authenticate: () => authenticateStudentAdmin(operationsAdmin, validation.password, match.model) });
    const verified = await Promise.all(candidates.map(candidate => verifyUserPassword(validation.password, candidate.hash)));
    const matches = candidates.filter((_, index) => verified[index]);
    if (matches.length === 1) return await matches[0].authenticate();
    if (matches.length > 1) return invalidCredentials();
    if (candidates.length === 1) return await candidates[0].authenticate();
    return invalidCredentials();
  } catch (error) {
    logAuthenticationFailure("Login failed", error);
    return isDatabaseUnavailable(error)
      ? databaseUnavailableFailure()
      : failure("Unable to complete login.", "INTERNAL_SERVER_ERROR");
  }
}
export async function canAccessStudentDashboard(
  studentId: string,
): Promise<{ allowed: boolean; code: string; message: string }> {
  try {
    const normalizedId = normalizeStudentId(studentId);
    if (!normalizedId || normalizedId.length > MAX_IDENTIFIER_LENGTH || /[\u0000-\u001f\u007f]/.test(normalizedId)) {
      return {
        allowed: false,
        code: "INVALID_STUDENT_ID",
        message: "Student ID is required.",
      };
    }
    await connectDB();
    const matches = await StudentModel.find({ $or: [{ studentId: normalizedId }, { dashboardStudentId: normalizedId }] })
      .limit(2).maxTimeMS(8000).lean().exec();
    const student = matches.length === 1 ? matches[0] : null;
    if (!student) {
      return {
        allowed: false,
        code: "STUDENT_NOT_FOUND",
        message: "Student account was not found.",
      };
    }
    const record = asRecord(student);
    if (record.isActive === false) {
      return {
        allowed: false,
        code: "ACCOUNT_DISABLED",
        message: "This student account is inactive.",
      };
    }
    const workflowError = await validateDashboardWorkflow(record);
    if (workflowError) {
      return {
        allowed: false,
        code: workflowError.code,
        message: workflowError.message,
      };
    }
    return {
      allowed: true,
      code: "DASHBOARD_ACCESS_GRANTED",
      message: "Student dashboard access granted.",
    };
  } catch (error) {
    logAuthenticationFailure("Dashboard access check failed", error);
    return {
      allowed: false,
      code: isDatabaseUnavailable(error) ? "DATABASE_UNAVAILABLE" : "INTERNAL_SERVER_ERROR",
      message: isDatabaseUnavailable(error)
        ? "Authentication database is temporarily unavailable."
        : "Unable to verify dashboard access.",
    };
  }
}
export { verifyAccessToken as verifySessionToken };
export function createSessionToken(user: AuthUser, expiresIn = AUTH_SESSION_MAX_AGE): string {
  if (user.certificateOnly) throw new Error("Certificate sessions require dedicated authorization.");
  return createUserToken(user, expiresIn);
}
export function createUserSession(user: AuthUser, expiresIn = AUTH_SESSION_MAX_AGE): {
  token: string;
  expiresIn: number;
} {
  if (user.certificateOnly) throw new Error("Certificate sessions require dedicated authorization.");
  return {
    token: createUserToken(user, expiresIn),
    expiresIn,
  };
}
const authService = {
  login,
  loginStudentDashboard,
  canAccessStudentDashboard,
  createSessionToken,
  createUserSession,
  hashUserPassword,
  verifyUserPassword,
  verifySessionToken: verifyAccessToken,
};
export default authService;
