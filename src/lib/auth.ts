import "server-only";
import connectDB from "@/lib/db";
import AdminModel, { type AdminPermissionKey } from "@/models/Admin";
import {
  getStudentAdminModel,
  canStudentAdminAccessPortal,
  getStudentAdminEffectivePermissions,
  hasStudentAdminMainApproval,
  isStudentAdminSessionValid,
  type StudentAdminPermission,
  STUDENT_ADMIN_PERMISSIONS,
} from "@/models/StudentAdmin";
import {
  createHmac,
  randomBytes,
  scrypt as nodeScrypt,
  timingSafeEqual,
} from "node:crypto";
export const runtime = "nodejs";
export type AuthRole = "student" | "admin";
export type AdminRole =
  | "Super Admin"
  | "Admin"
  | "HR"
  | "Assessment Manager"
  | "Support"
  | "Student Operations Admin";
export type AuthSessionType =
  | "legacy"
  | "admin"
  | "student-admin"
  | "student"
  | "student-dashboard";
export interface AuthPayload {
  sub: string;
  userId: string;
  role: AuthRole;
  identifier: string;
  adminRole?: AdminRole;
  sessionType: AuthSessionType;
  iat: number;
  exp: number;
  jti: string;
  sessionVersion?: number;
  permissionsVersion?: number;
}
export interface AuthUser {
  id: string;
  identifier: string;
  role: AuthRole;
  adminRole?: AdminRole;
  sessionType?: AuthSessionType;
  sessionId?: string;
  issuedAt?: number;
  sessionVersion?: number;
  permissionsVersion?: number;
}
type CookieOptions = {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  maxAge: number;
};
const TOKEN_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 7;
export const APPLICANT_AUTH_MAX_AGE_SECONDS = 72 * 60 * 60;
const PASSWORD_KEY_LENGTH = 64;
const SCRYPT_N = 32_768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;
const MAX_TOKEN_LENGTH = 8192;
const CLOCK_SKEW_SECONDS = 0;
const MAX_IDENTIFIER_LENGTH = 254;
const MAX_ID_LENGTH = 128;
const MAX_SCRYPT_N = 1_048_576;
const MAX_SCRYPT_R = 32;
const MAX_SCRYPT_P = 16;
const AUTH_SECRET =
  process.env.AUTH_SECRET?.trim() ||
  process.env.JWT_SECRET?.trim() ||
  "";
const JWT_HEADER = {
  alg: "HS256",
  typ: "JWT",
} as const;
const ADMIN_PERMISSION_KEYS: readonly AdminPermissionKey[] = [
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
];
const VALID_ADMIN_ROLES: readonly AdminRole[] = [
  "Super Admin",
  "Admin",
  "HR",
  "Assessment Manager",
  "Support",
  "Student Operations Admin",
];
const VALID_SESSION_TYPES: readonly AuthSessionType[] = [
  "legacy",
  "admin",
  "student-admin",
  "student",
  "student-dashboard",
];
const VALID_TOKEN_PAYLOAD_KEYS: readonly string[] = [
  "sub",
  "userId",
  "role",
  "identifier",
  "adminRole",
  "sessionType",
  "iat",
  "exp",
  "jti",
  "sessionVersion",
  "permissionsVersion",
];
function getAuthSecret(): string {
  if (!AUTH_SECRET) {
    throw new Error("AUTH_SECRET is missing. Add AUTH_SECRET to .env.local.");
  }
  if (Buffer.byteLength(AUTH_SECRET, "utf8") < 32) {
    throw new Error("AUTH_SECRET must contain at least 32 characters.");
  }
  return AUTH_SECRET;
}
function scryptAsync(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    nodeScrypt(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(derivedKey as Buffer);
    });
  });
}
function base64UrlEncode(value: string | Buffer): string {
  return (typeof value === "string" ? Buffer.from(value, "utf8") : value).toString("base64url");
}
function isBase64Url(value: string): boolean {
  return value.length > 0 && /^[A-Za-z0-9_-]+$/.test(value);
}
function base64UrlDecode(value: string): Buffer {
  if (!isBase64Url(value)) {
    throw new Error("Invalid base64url value.");
  }
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const remainder = normalized.length % 4;
  if (remainder === 1) {
    throw new Error("Invalid base64url length.");
  }
  const padding = remainder === 0 ? "" : "=".repeat(4 - remainder);
  const decoded = Buffer.from(normalized + padding, "base64");
  if (base64UrlEncode(decoded) !== value) {
    throw new Error("Invalid base64url encoding.");
  }
  return decoded;
}
function signValue(value: string): Buffer {
  return createHmac("sha256", getAuthSecret()).update(value, "utf8").digest();
}
function createTokenId(): string {
  return randomBytes(24).toString("hex");
}
function validatePasswordInput(password: string): void {
  if (typeof password !== "string" || password.length === 0 || password.includes("\u0000")) {
    throw new Error("Password is required.");
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`);
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    throw new Error(`Password cannot exceed ${PASSWORD_MAX_LENGTH} characters.`);
  }
}
function isValidAdminRole(value: unknown): value is AdminRole {
  return (
    typeof value === "string" &&
    VALID_ADMIN_ROLES.includes(value as AdminRole)
  );
}
function isValidSessionType(value: unknown): value is AuthSessionType {
  return (
    typeof value === "string" &&
    VALID_SESSION_TYPES.includes(value as AuthSessionType)
  );
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}
export async function hashPassword(password: string): Promise<string> {
  validatePasswordInput(password);
  const salt = randomBytes(32);
  const derivedKey = await scryptAsync(password, salt, PASSWORD_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return [
    "scrypt",
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    base64UrlEncode(salt),
    base64UrlEncode(derivedKey),
  ].join("$");
}
export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  if (
    typeof password !== "string" ||
    password.length === 0 ||
    password.length > PASSWORD_MAX_LENGTH ||
    password.includes("\u0000") ||
    typeof storedHash !== "string" ||
    storedHash.length > 4096
  ) {
    return false;
  }
  try {
    const parts = storedHash.split("$");
    if (parts.length !== 6) return false;
    const [algorithm, nString, rString, pString, saltEncoded, hashEncoded] =
      parts;
    if (algorithm !== "scrypt") return false;
    if (![nString, rString, pString].every((value) => /^[1-9][0-9]{0,7}$/.test(value))) return false;
    const N = Number(nString);
    const r = Number(rString);
    const p = Number(pString);
    if (
      !Number.isSafeInteger(N) ||
      !Number.isSafeInteger(r) ||
      !Number.isSafeInteger(p) ||
      N < 2 ||
      (N & (N - 1)) !== 0 ||
      N > MAX_SCRYPT_N ||
      r < 1 ||
      r > MAX_SCRYPT_R ||
      p < 1 ||
      p > MAX_SCRYPT_P
    ) {
      return false;
    }
    const salt = base64UrlDecode(saltEncoded);
    const storedKey = base64UrlDecode(hashEncoded);
    if (salt.length !== 32) return false;
    if (storedKey.length !== PASSWORD_KEY_LENGTH) return false;
    const estimatedMemory = 128 * N * r + 256 * r * p;
    if (
      !Number.isSafeInteger(estimatedMemory) ||
      estimatedMemory >= SCRYPT_MAXMEM || N * r * p > 1_048_576
    ) {
      return false;
    }
    const derivedKey = await scryptAsync(password, salt, storedKey.length, {
      N,
      r,
      p,
      maxmem: SCRYPT_MAXMEM,
    });
    return (
      derivedKey.length === storedKey.length &&
      timingSafeEqual(derivedKey, storedKey)
    );
  } catch {
    return false;
  }
}
export function createAccessToken(input: {
  id: string;
  identifier: string;
  role: AuthRole;
  adminRole?: AdminRole;
  sessionType?: AuthSessionType;
  sessionVersion?: number;
  permissionsVersion?: number;
  expiresIn?: number;
}): string {
  if (!input || typeof input !== "object") {
    throw new Error("Authentication input is required.");
  }
  const id = typeof input.id === "string" ? input.id.trim() : "";
  const identifier =
    typeof input.identifier === "string" ? input.identifier.trim() : "";
  if (!id || id.length > MAX_ID_LENGTH || /[\u0000-\u001f\u007f]/.test(id)) {
    throw new Error("A valid authentication user ID is required.");
  }
  if (
    !identifier ||
    identifier.length > MAX_IDENTIFIER_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(identifier)
  ) {
    throw new Error("A valid authentication identifier is required.");
  }
  if (input.role !== "student" && input.role !== "admin") {
    throw new Error("Invalid authentication role.");
  }
  if (input.role === "admin") {
    if (!isValidAdminRole(input.adminRole)) {
      throw new Error("A valid admin role is required for admin sessions.");
    }
  } else if (input.adminRole !== undefined) {
    throw new Error("Student tokens cannot contain an admin role.");
  }
  const sessionType =
    input.sessionType ?? (input.role === "admin" ? "admin" : "student");
  if (!isValidSessionType(sessionType)) {
    throw new Error("Invalid authentication session type.");
  }
  if (
    input.role === "admin" &&
    sessionType !== "admin" &&
    sessionType !== "student-admin" &&
    sessionType !== "legacy"
  ) {
    throw new Error("Admin authentication must use an admin session.");
  }
  if (
    input.role === "student" &&
    (sessionType === "admin" ||
      sessionType === "student-admin" ||
      sessionType === "legacy")
  ) {
    throw new Error("Student authentication cannot use an admin session.");
  }
  if (
    sessionType === "student-admin" &&
    input.adminRole !== "Student Operations Admin"
  ) {
    throw new Error("Student Admin sessions require the Student Operations Admin role.");
  }
  if (
    input.adminRole === "Student Operations Admin" &&
    sessionType !== "student-admin"
  ) {
    throw new Error("Student Operations Admin must use a dedicated session.");
  }
  for (const version of [input.sessionVersion, input.permissionsVersion]) {
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 0)) {
      throw new Error("Invalid session version.");
    }
  }
  if ((sessionType === "student-admin" || sessionType === "student-dashboard") && input.sessionVersion === undefined) {
    throw new Error("A session version is required.");
  }
  if (sessionType === "student-admin" && (input.permissionsVersion === undefined || input.permissionsVersion < 1)) {
    throw new Error("A permissions version is required.");
  }
  if (sessionType === "student-dashboard" && !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(identifier)) {
    throw new Error("A permanent Intern ID is required for dashboard sessions.");
  }
  const requestedLifetime = input.expiresIn ?? TOKEN_EXPIRES_IN_SECONDS;
  if (!Number.isSafeInteger(requestedLifetime) || requestedLifetime < 1 || requestedLifetime > TOKEN_EXPIRES_IN_SECONDS) {
    throw new Error("Invalid authentication session lifetime.");
  }
  const lifetime = sessionType === "student" ? Math.min(requestedLifetime, APPLICANT_AUTH_MAX_AGE_SECONDS) : requestedLifetime;
  if (sessionType === "legacy") throw new Error("Legacy session issuance is disabled.");
  const now = Math.floor(Date.now() / 1000);
  const payload: AuthPayload = {
    sub: id,
    userId: id,
    role: input.role,
    identifier,
    ...(input.role === "admin" ? { adminRole: input.adminRole } : {}),
    sessionType,
    iat: now,
    exp: now + lifetime,
    jti: createTokenId(),
    ...(input.sessionVersion !== undefined ? { sessionVersion: input.sessionVersion } : {}),
    ...(input.permissionsVersion !== undefined ? { permissionsVersion: input.permissionsVersion } : {}),
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(JWT_HEADER));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const unsignedToken = `${encodedHeader}.${encodedPayload}`;
  const signature = base64UrlEncode(signValue(unsignedToken));
  return `${unsignedToken}.${signature}`;
}
export function verifyAccessToken(token: string): AuthPayload | null {
  try {
    if (
      typeof token !== "string" ||
      token.length === 0 ||
      token.length > MAX_TOKEN_LENGTH
    ) {
      return null;
    }
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [encodedHeader, encodedPayload, providedSignature] = parts;
    if (
      !isBase64Url(encodedHeader) ||
      !isBase64Url(encodedPayload) ||
      !isBase64Url(providedSignature)
    ) {
      return null;
    }
    const unsignedToken = `${encodedHeader}.${encodedPayload}`;
    const expectedSignature = signValue(unsignedToken);
    const actualSignature = base64UrlDecode(providedSignature);
    if (
      actualSignature.length !== expectedSignature.length ||
      !timingSafeEqual(expectedSignature, actualSignature)
    ) {
      return null;
    }
    const headerValue: unknown = JSON.parse(
      base64UrlDecode(encodedHeader).toString("utf8"),
    );
    if (!isPlainObject(headerValue)) return null;
    if (Object.keys(headerValue).length !== 2) return null;
    if (headerValue.alg !== "HS256" || headerValue.typ !== "JWT") return null;
    const payloadValue: unknown = JSON.parse(
      base64UrlDecode(encodedPayload).toString("utf8"),
    );
    if (!isPlainObject(payloadValue)) return null;
    if (
      Object.keys(payloadValue).some(
        (key) => !VALID_TOKEN_PAYLOAD_KEYS.includes(key),
      )
    ) {
      return null;
    }
    const payload = payloadValue;
    const sub = payload.sub;
    const userId = payload.userId;
    const identifier = payload.identifier;
    const role = payload.role;
    const adminRole = payload.adminRole;
    const sessionTypeValue = payload.sessionType;
    const iat = payload.iat;
    const exp = payload.exp;
    const jti = payload.jti;
    const sessionVersion = payload.sessionVersion;
    const permissionsVersion = payload.permissionsVersion;
    if (sessionVersion !== undefined && (typeof sessionVersion !== "number" || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0)) return null;
    if (permissionsVersion !== undefined && (typeof permissionsVersion !== "number" || !Number.isSafeInteger(permissionsVersion) || permissionsVersion < 0)) return null;
    if (
      typeof sub !== "string" ||
      !sub ||
      sub.length > MAX_ID_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(sub) ||
      typeof userId !== "string" ||
      userId !== sub ||
      typeof identifier !== "string" ||
      !identifier ||
      identifier.length > MAX_IDENTIFIER_LENGTH
    ) {
      return null;
    }
    if (role !== "student" && role !== "admin") return null;
    if (
      typeof iat !== "number" ||
      !Number.isSafeInteger(iat) ||
      typeof exp !== "number" ||
      !Number.isSafeInteger(exp) ||
      typeof jti !== "string" ||
      !/^[a-f0-9]{48}$/.test(jti)
    ) {
      return null;
    }
    if (role === "admin") {
      if (!isValidAdminRole(adminRole)) return null;
    } else if (adminRole !== undefined) {
      return null;
    }
    if (!isValidSessionType(sessionTypeValue)) return null;
    const sessionType: AuthSessionType = sessionTypeValue;
    if (sessionType === "student-dashboard" && !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(identifier)) return null;
    if ((sessionType === "student-admin" || sessionType === "student-dashboard") && sessionVersion === undefined) return null;
    if (sessionType === "student-admin" && (permissionsVersion === undefined || permissionsVersion < 1)) return null;
    if (
      role === "admin" &&
      sessionType !== "admin" &&
      sessionType !== "student-admin" &&
      sessionType !== "legacy"
    ) {
      return null;
    }
    if (
      role === "student" &&
      (sessionType === "admin" ||
        sessionType === "student-admin" ||
        sessionType === "legacy")
    ) {
      return null;
    }
    if (
      sessionType === "student-admin" &&
      (role !== "admin" || adminRole !== "Student Operations Admin")
    ) {
      return null;
    }
    if (
      role === "admin" &&
      adminRole === "Student Operations Admin" &&
      sessionType !== "student-admin"
    ) {
      return null;
    }
    if (
      typeof sub !== "string" ||
      /[\u0000-\u001f\u007f]/.test(sub) ||
      typeof identifier !== "string" ||
      /[\u0000-\u001f\u007f]/.test(identifier)
    ) {
      return null;
    }
    if (sessionType === "legacy") return null;
    const now = Math.floor(Date.now() / 1000);
    if (
      exp <= now ||
      iat > now + CLOCK_SKEW_SECONDS ||
      iat <= 0 ||
      exp <= iat ||
      exp - iat > (sessionType === "student" ? APPLICANT_AUTH_MAX_AGE_SECONDS : TOKEN_EXPIRES_IN_SECONDS)
    ) {
      return null;
    }
    return {
      sub,
      userId,
      role,
      identifier,
      ...(role === "admin" ? { adminRole: adminRole as AdminRole } : {}),
      sessionType,
      iat,
      exp,
      jti,
      ...(sessionVersion !== undefined ? { sessionVersion } : {}),
      ...(permissionsVersion !== undefined ? { permissionsVersion } : {}),
    };
  } catch {
    return null;
  }
}
export async function verifyAuthToken(token: string): Promise<AuthUser | null> {
  const payload = verifyAccessToken(token);
  if (!payload) return null;
  switch (payload.sessionType) {
    case "student": return getVerifiedApplicantFromToken(token);
    case "student-dashboard": return getVerifiedStudentDashboardFromToken(token);
    case "admin": return getVerifiedAdminFromToken(token);
    case "student-admin": return getVerifiedStudentOperationsAdminFromToken(token);
    default: return null;
  }
}
export function isApplicantSession(user: AuthUser | null): boolean {
  return isStudentSession(user);
}
async function verifyApplicantSession(token: string, allowStatusOnly: boolean): Promise<(AuthUser & { applicantStatusOnly: boolean }) | null> {
  const payload = verifyAccessToken(token);
  if (!payload || payload.role !== "student" || payload.sessionType !== "student" || !/^[a-f0-9]{24}$/i.test(payload.sub)) return null;
  try {
    await connectDB();
    const { default: StudentModel, canStudentAccessInitialPortal, hasStudentMainAdminApproval, getStudentSelectionDeadline } = await import("@/models/Student");
    const student = await StudentModel.findById(payload.sub).maxTimeMS(8000).lean().exec();
    if (!student || student.emailVerified !== true || !hasStudentMainAdminApproval(student) || student.isActive !== true || student.loginEnabled !== true || student.credentialsGenerated !== true || student.initialCredentialsRevokedAt != null || student.accountLocked === true) return null;
    if (student.lockedUntil != null) {
      const lock = new Date(student.lockedUntil).getTime();
      if (!Number.isFinite(lock) || lock > Date.now()) return null;
    }
    const statusOnly = student.paymentStatus === "paid" ||
      student.paymentStatus === "refunded" ||
      student.paymentReconciliationRequired === true;
    if (statusOnly) {
      if (!allowStatusOnly || payload.exp - payload.iat > 900) return null;
    } else {
      if (!canStudentAccessInitialPortal(student)) return null;
      if (student.resultStatus === "passed") {
        const deadline = getStudentSelectionDeadline(student);
        if (!deadline || deadline.getTime() <= Date.now() || payload.exp * 1000 > deadline.getTime()) return null;
      }
    }
    const identifier = payload.identifier.toLowerCase();
    if (![student.studentId, student.applicantId, student.email].some(value => typeof value === "string" && value.toLowerCase() === identifier)) return null;
    const version = student.applicantSessionVersion ?? 0;
    if (!Number.isSafeInteger(version) || version < 0 || (payload.sessionVersion ?? 0) !== version) return null;
    if (student.flowVersion === 2) {
      const key = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : "";
      const applicationDomain = key(student.applicationDomain) || key(student.selectionAssessmentDomain);
      if (!student.applicantId || !applicationDomain || applicationDomain !== key(student.internshipTrack)) return null;
      const issued = student.credentialsGeneratedAt;
      const expires = student.credentialsExpiresAt;
      if (!issued || !expires) return null;
      const issuedMs = new Date(issued).getTime();
      const expiresMs = new Date(expires).getTime();
      const now = Date.now();
      if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || issuedMs > now || expiresMs !== issuedMs + APPLICANT_AUTH_MAX_AGE_SECONDS * 1000) return null;
      if (!statusOnly && (now >= expiresMs || payload.exp * 1000 > expiresMs)) return null;
      if (student.initialCredentialsRevokedAt != null || student.loginEnabled !== true) return null;
      if (student.dashboardStudentId && key(student.dashboardStudentId) === identifier) return null;
      if (payload.sessionVersion === undefined) return null;
    }
    if (!statusOnly && student.journeyExpiresAt != null) {
      const journeyEnd = new Date(student.journeyExpiresAt).getTime();
      if (!Number.isFinite(journeyEnd) || journeyEnd <= Date.now() || payload.exp * 1000 > journeyEnd) return null;
    }
    for (const boundary of [student.passwordChangedAt, student.credentialsGeneratedAt]) {
      if (boundary == null) continue;
      const timestamp = new Date(boundary).getTime();
      if (!Number.isFinite(timestamp) || payload.iat < Math.floor(timestamp / 1000)) return null;
    }
    if (payload.exp * 1000 <= Date.now()) return null;
    const user = getAuthUserFromToken(token);
    return user ? { ...user, applicantStatusOnly: statusOnly } : null;
  } catch {
    return null;
  }
}
export async function getVerifiedApplicantFromToken(token: string): Promise<AuthUser | null> {
  return verifyApplicantSession(token, false);
}
export async function getVerifiedApplicantStatusFromToken(token: string): Promise<(AuthUser & { applicantStatusOnly: boolean }) | null> {
  return verifyApplicantSession(token, true);
}
export const getVerifiedStudentFromToken = getVerifiedApplicantFromToken;
export function getAuthUserFromToken(token: string): AuthUser | null {
  const payload = verifyAccessToken(token);
  if (!payload) return null;
  return {
    id: payload.sub,
    identifier: payload.identifier,
    role: payload.role,
    ...(payload.adminRole ? { adminRole: payload.adminRole } : {}),
    sessionType: payload.sessionType,
    sessionId: payload.jti,
    issuedAt: payload.iat,
    ...(payload.sessionVersion !== undefined ? { sessionVersion: payload.sessionVersion } : {}),
    ...(payload.permissionsVersion !== undefined ? { permissionsVersion: payload.permissionsVersion } : {}),
  };
}
export async function getVerifiedStudentDashboardFromToken(token: string): Promise<AuthUser | null> {
  const payload = verifyAccessToken(token);
  if (!payload || payload.sessionType !== "student-dashboard" || payload.role !== "student" || payload.sessionVersion === undefined || !/^[a-f0-9]{24}$/i.test(payload.sub)) return null;
  try {
    const { getStudentOperationsModel, isStudentOperationsSessionValid } = await import("@/models/StudentOperations");
    const model = await getStudentOperationsModel();
    const records = await model.find({ mainStudentId: payload.sub }).limit(2).maxTimeMS(8000).lean().exec();
    const record = records[0];
    const now = new Date();
    if (records.length !== 1 || !record || record.dashboardStudentId !== payload.identifier || !isStudentOperationsSessionValid(record, payload.sessionVersion, new Date(payload.iat * 1000), now)) return null;
    const end = record.internshipEndsAt;
    if (!(end instanceof Date) || !Number.isFinite(end.getTime()) || payload.exp * 1000 > end.getTime() || payload.exp * 1000 <= now.getTime()) return null;
    await connectDB();
    const { default: StudentModel, canStudentAccessDashboard } = await import("@/models/Student");
    const student = await StudentModel.findById(payload.sub).maxTimeMS(8000).lean().exec();
    if (!student || student.dashboardStudentId !== payload.identifier || student.isActive !== true || student.accountLocked === true || student.dashboardAccountLocked === true) return null;
    for (const boundary of [student.lockedUntil, student.dashboardLockedUntil]) {
      if (boundary == null) continue;
      const until = new Date(boundary).getTime();
      if (!Number.isFinite(until) || until > Date.now()) return null;
    }
    if (student.flowVersion === 2) {
      if (!canStudentAccessDashboard(student, now) || student.emailVerified !== true || record.flowVersion !== 2) return null;
      if (!student.applicantId || student.applicantId.toLowerCase() === payload.identifier.toLowerCase() || student.studentId?.toLowerCase() === payload.identifier.toLowerCase()) return null;
      if (student.loginEnabled !== false || student.initialCredentialsRevokedAt == null) return null;
      if (record.dashboardSessionVersion !== payload.sessionVersion) return null;
    }
    if (payload.exp * 1000 <= Date.now()) return null;
    return getAuthUserFromToken(token);
  } catch {
    return null;
  }
}
export async function getVerifiedStudentCertificateFromToken(token: string): Promise<AuthUser | null> {
  const payload = verifyAccessToken(token);
  if (!payload || payload.role !== "student" || payload.sessionType !== "student-dashboard" || payload.sessionVersion === undefined || !/^[a-f0-9]{24}$/i.test(payload.sub)) return null;
  try {
    const { getStudentOperationsModel, getStudentOperationsDashboardAccessBlockers } = await import("@/models/StudentOperations");
    const model = await getStudentOperationsModel();
    const records = await model.find({ mainStudentId: payload.sub }).limit(2).maxTimeMS(8000).lean().exec();
    const record = records[0];
    const now = new Date();
    const historical = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime()) && value.getTime() <= now.getTime();
    const unlocked = (value: unknown) => value == null || historical(value);
    if (records.length !== 1 || !record || record.dashboardStudentId !== payload.identifier || record.dashboardSessionVersion !== payload.sessionVersion || record.dashboardMustChangePassword !== false || record.dashboardAccountLocked === true || !unlocked(record.dashboardLockedUntil) || record.dashboardDeactivatedAt != null) return null;
    if (record.operationsStatus !== "completed" || record.studentOpsStatus !== "completed" || record.dashboardStatus !== "completed" || record.learningStatus !== "completed" || !historical(record.internshipEndsAt) || !historical(record.internshipCompletedAt) || record.internshipCompletedAt.getTime() < record.internshipEndsAt.getTime()) return null;
    const lifecycleBlockers = new Set(["INITIAL_CREDENTIALS_EXPIRED", "INTERNSHIP_PERIOD_INVALID", "LOGIN_DISABLED", "DASHBOARD_NOT_ACTIVE", "OPERATIONS_NOT_ACTIVE"]);
    if (getStudentOperationsDashboardAccessBlockers(record, now).some(blocker => !lifecycleBlockers.has(blocker))) return null;
    if (!historical(record.internshipStartedAt) || !historical(record.dashboardCredentialsGeneratedAt) || !historical(record.dashboardPasswordChangedAt) || record.dashboardPasswordChangedAt.getTime() < record.dashboardCredentialsGeneratedAt.getTime()) return null;
    const { getStudentOperationsInternshipPlan } = await import("@/models/StudentOperations");
    const plan = getStudentOperationsInternshipPlan(record.internshipPlanCode);
    if (!plan || record.internshipEndsAt.getTime() - record.internshipStartedAt.getTime() !== plan.durationDays * 86400000) return null;
    for (const boundary of [record.dashboardSessionsRevokedAt, record.dashboardPasswordChangedAt]) {
      if (boundary != null && (!historical(boundary) || payload.iat * 1000 <= boundary.getTime())) return null;
    }
    await connectDB();
    const { default: StudentModel, hasStudentMainAdminApproval, hasStudentPassedAssessment, hasStudentVerifiedPayment } = await import("@/models/Student");
    const student = await StudentModel.findById(payload.sub).maxTimeMS(8000).lean().exec();
    if (!student || student.isActive !== true || student.emailVerified !== true || student.accountLocked === true || !unlocked(student.lockedUntil) || student.dashboardAccountLocked === true || !unlocked(student.dashboardLockedUntil) || student.dashboardDeactivatedAt != null || student.dashboardStudentId !== payload.identifier || student.dashboardMustChangePassword !== false) return null;
    if (!hasStudentMainAdminApproval(student) || !hasStudentPassedAssessment(student) || !hasStudentVerifiedPayment(student) || student.studentOpsApprovalStatus !== "approved" || student.studentOpsStatus !== "completed" || student.internshipStatus !== "completed" || student.operationsSyncStatus !== "synced") return null;
    if (typeof record.email !== "string" || student.applicationId !== record.applicationId || student.studentId !== record.studentId || student.internshipPlanCode !== record.internshipPlanCode || student.email.toLowerCase() !== record.email.toLowerCase() || !historical(student.internshipEndsAt) || student.internshipEndsAt.getTime() !== record.internshipEndsAt.getTime()) return null;
    if (student.flowVersion === 2 && (record.flowVersion !== 2 || student.loginEnabled !== false || !historical(student.initialCredentialsRevokedAt))) return null;
    if (student.passwordChangedAt != null && (!historical(student.passwordChangedAt) || payload.iat * 1000 <= student.passwordChangedAt.getTime())) return null;
    if (payload.exp * 1000 <= Date.now()) return null;
    return getAuthUserFromToken(token);
  } catch {
    return null;
  }
}
export function getTokenExpiryDate(token: string): Date | null {
  const payload = verifyAccessToken(token);
  return payload ? new Date(payload.exp * 1000) : null;
}
export const AUTH_COOKIE_NAME = "cybernet_auth_token";
export const ADMIN_AUTH_COOKIE_NAME = "cybernet_admin_auth_token";
export const STUDENT_ADMIN_AUTH_COOKIE_NAME =
  "cybernet_student_admin_auth_token";
export const STUDENT_AUTH_COOKIE_NAME = "cybernet_student_auth_token";
export const STUDENT_DASHBOARD_AUTH_COOKIE_NAME =
  "cybernet_student_dashboard_token";
export function getAuthCookieName(sessionType: AuthSessionType): string {
  switch (sessionType) {
    case "admin":
      return ADMIN_AUTH_COOKIE_NAME;
    case "student-admin":
      return STUDENT_ADMIN_AUTH_COOKIE_NAME;
    case "student":
      return STUDENT_AUTH_COOKIE_NAME;
    case "student-dashboard":
      return STUDENT_DASHBOARD_AUTH_COOKIE_NAME;
    case "legacy":
    default:
      return AUTH_COOKIE_NAME;
  }
}
export function getSessionTypeFromCookieName(
  cookieName: string,
): AuthSessionType | null {
  switch (cookieName) {
    case ADMIN_AUTH_COOKIE_NAME:
      return "admin";
    case STUDENT_ADMIN_AUTH_COOKIE_NAME:
      return "student-admin";
    case STUDENT_AUTH_COOKIE_NAME:
      return "student";
    case STUDENT_DASHBOARD_AUTH_COOKIE_NAME:
      return "student-dashboard";
    case AUTH_COOKIE_NAME:
      return "legacy";
    default:
      return null;
  }
}
function buildCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: TOKEN_EXPIRES_IN_SECONDS,
  };
}
export const AUTH_COOKIE_OPTIONS = buildCookieOptions();
export const ADMIN_AUTH_COOKIE_OPTIONS = buildCookieOptions();
export const STUDENT_ADMIN_AUTH_COOKIE_OPTIONS = buildCookieOptions();
export const STUDENT_AUTH_COOKIE_OPTIONS = { ...buildCookieOptions(), maxAge: APPLICANT_AUTH_MAX_AGE_SECONDS };
export const STUDENT_DASHBOARD_AUTH_COOKIE_OPTIONS = buildCookieOptions();
export function getAuthCookieOptions(
  sessionType: AuthSessionType,
): CookieOptions {
  switch (sessionType) {
    case "admin":
      return ADMIN_AUTH_COOKIE_OPTIONS;
    case "student-admin":
      return STUDENT_ADMIN_AUTH_COOKIE_OPTIONS;
    case "student":
      return STUDENT_AUTH_COOKIE_OPTIONS;
    case "student-dashboard":
      return STUDENT_DASHBOARD_AUTH_COOKIE_OPTIONS;
    case "legacy":
    default:
      return AUTH_COOKIE_OPTIONS;
  }
}
export const AUTH_TOKEN_EXPIRES_IN_SECONDS = TOKEN_EXPIRES_IN_SECONDS;
export function isStudent(user: AuthUser | null): boolean {
  return user?.role === "student";
}
export function isAdmin(user: AuthUser | null): boolean {
  return user?.role === "admin";
}
export function isStudentSession(user: AuthUser | null): boolean {
  return user?.role === "student" && user.sessionType === "student";
}
export function isStudentDashboardSession(user: AuthUser | null): boolean {
  return (
    user?.role === "student" &&
    user.sessionType === "student-dashboard" &&
    typeof user.sessionVersion === "number" &&
    Number.isSafeInteger(user.sessionVersion) &&
    user.sessionVersion >= 0 &&
    /^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(user.identifier)
  );
}
export function isAdminSession(user: AuthUser | null): boolean {
  return (
    user?.role === "admin" &&
    user.sessionType === "admin" &&
    isValidAdminRole(user.adminRole) &&
    user.adminRole !== "Student Operations Admin"
  );
}
export function isStudentAdminSession(user: AuthUser | null): boolean {
  return (
    user?.role === "admin" &&
    user.adminRole === "Student Operations Admin" &&
    user.sessionType === "student-admin" &&
    typeof user.sessionVersion === "number" &&
    Number.isSafeInteger(user.sessionVersion) &&
    user.sessionVersion >= 0 &&
    typeof user.permissionsVersion === "number" &&
    Number.isSafeInteger(user.permissionsVersion) &&
    user.permissionsVersion >= 1
  );
}
export function hasSessionType(
  user: AuthUser | null,
  sessionType: AuthSessionType,
): boolean {
  return user !== null && user.sessionType === sessionType;
}
export function isCompatibleLegacySession(user: AuthUser | null): boolean {
  return user !== null && user.sessionType === "legacy";
}
export function hasAdminRole(
  user: AuthUser | null,
  roles: AdminRole[],
): boolean {
  return (
    user !== null &&
    user.role === "admin" &&
    user.adminRole !== undefined &&
    roles.includes(user.adminRole)
  );
}
export function isSuperAdmin(user: AuthUser | null): boolean {
  return user?.role === "admin" && user.sessionType === "admin" && user.adminRole === "Super Admin";
}
export function shouldRefreshToken(token: string): boolean {
  const payload = verifyAccessToken(token);
  if (!payload) return false;
  const now = Math.floor(Date.now() / 1000);
  return payload.sessionType === "admin" && payload.exp - now <= 60 * 60 * 24;
}
export function getAuthErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    if (
      message === "AUTH_SECRET is missing. Add AUTH_SECRET to .env.local." ||
      message === "AUTH_SECRET must contain at least 32 characters."
    ) {
      return "Authentication configuration is unavailable.";
    }
  }
  return "Authentication failed.";
}
export interface AuthenticatedStudentOperationsAdmin extends AuthUser {
  role: "admin";
  adminRole: "Student Operations Admin";
  sessionType: "student-admin";
  adminId: string;
  mainAdminApproved: boolean;
  effectivePermissions: Record<StudentAdminPermission, boolean>;
}
export async function getVerifiedStudentOperationsAdminFromToken(
  token: string,
): Promise<AuthenticatedStudentOperationsAdmin | null> {
  const payload = verifyAccessToken(token);
  if (!payload || payload.role !== "admin" || payload.adminRole !== "Student Operations Admin" || payload.sessionType !== "student-admin") return null;
  try {
  const model = await getStudentAdminModel();
  const records = await model.find({
    $or: [
      { adminId: payload.sub.toUpperCase() },
      ...(/^[a-fA-F0-9]{24}$/.test(payload.sub) ? [{ _id: payload.sub }] : []),
    ],
  }).select("adminId email username role registrationStatus isActive isEmailVerified emailVerifiedAt mainAdminApprovalStatus mainAdminApprovedBy mainAdminApprovedAt permissions permissionsVersion permissionsUpdatedAt security").limit(2).maxTimeMS(8000).lean().exec();
  const admin = records[0];
  if (records.length !== 1 || !admin || !canStudentAdminAccessPortal(admin) || !hasStudentAdminMainApproval(admin)) return null;
    if (payload.sessionVersion === undefined || !isStudentAdminSessionValid(admin, payload.sessionVersion, new Date(payload.iat * 1000))) return null;
  const identifier = payload.identifier.toLowerCase();
  if (![admin.adminId, admin.email, admin.username].some(value => typeof value === "string" && value.toLowerCase() === identifier)) return null;
  const issuedAt = payload.iat * 1000;
  if (payload.exp * 1000 <= Date.now()) return null;
  if (issuedAt > Date.now()) return null;
  if (payload.sessionVersion !== undefined && payload.sessionVersion !== (admin.security?.sessionVersion ?? 0)) return null;
  if (payload.permissionsVersion !== undefined && payload.permissionsVersion !== (admin.permissionsVersion ?? 1)) return null;
  for (const boundary of [admin.security?.sessionsRevokedAt, admin.security?.passwordChangedAt, admin.security?.lastPasswordResetAt, admin.permissionsUpdatedAt]) {
    if (boundary == null) continue;
    const timestamp = new Date(boundary).getTime();
    if (!Number.isFinite(timestamp) || issuedAt <= timestamp) return null;
  }
  return {
    id: String(admin._id),
    adminId: admin.adminId,
    identifier: payload.identifier,
    role: "admin",
    adminRole: "Student Operations Admin",
    sessionType: "student-admin",
    sessionId: payload.jti,
    issuedAt: payload.iat,
    ...(payload.sessionVersion !== undefined ? { sessionVersion: payload.sessionVersion } : {}),
    ...(payload.permissionsVersion !== undefined ? { permissionsVersion: payload.permissionsVersion } : {}),
    mainAdminApproved: hasStudentAdminMainApproval(admin),
    effectivePermissions: getStudentAdminEffectivePermissions(admin),
  };
  } catch {
    return null;
  }
}
export async function hasVerifiedStudentOperationsPermission(
  token: string,
  permission: StudentAdminPermission,
): Promise<boolean> {
  if (!STUDENT_ADMIN_PERMISSIONS.includes(permission)) return false;
  const admin = await getVerifiedStudentOperationsAdminFromToken(token);
  return admin !== null && admin.mainAdminApproved && Object.prototype.hasOwnProperty.call(admin.effectivePermissions, permission) && admin.effectivePermissions[permission] === true;
}
export interface AuthenticatedAdmin extends AuthUser {
  role: "admin";
  adminRole: AdminRole;
  permissions: Record<AdminPermissionKey, boolean>;
  isActive: true;
  isEmailVerified: true;
}
export async function getVerifiedAdminFromToken(
  token: string,
): Promise<AuthenticatedAdmin | null> {
  const payload = verifyAccessToken(token);
  if (
    !payload ||
    payload.role !== "admin" ||
    !payload.adminRole ||
    payload.adminRole === "Student Operations Admin" ||
    payload.sessionType !== "admin" ||
    !/^[a-f0-9]{24}$/i.test(payload.sub)
  ) {
    return null;
  }
  try {
    await connectDB();
    const admin = await AdminModel.findById(payload.sub)
      .select("adminId email role isActive isEmailVerified permissions security")
      .maxTimeMS(8000)
      .lean()
      .exec();
    if (!admin || payload.exp * 1000 <= Date.now()) return null;
    const storedRole = admin.role as AdminRole;
    const identifier = payload.identifier.toLowerCase();
    if (![admin.adminId, admin.email].some(value => typeof value === "string" && value.toLowerCase() === identifier)) return null;
    if (
      admin.isActive !== true ||
      admin.isEmailVerified !== true ||
      storedRole !== payload.adminRole ||
      !VALID_ADMIN_ROLES.includes(storedRole)
    ) {
      return null;
    }
    const security = admin.security as
      | { accountLocked?: boolean; lockedUntil?: Date | string | null; sessionsRevokedAt?: Date | string | null; passwordChangedAt?: Date | string | null; lastPasswordResetAt?: Date | string | null; sessionVersion?: number }
      | undefined;
    if (security?.accountLocked === true) {
      return null;
    }
    if (security?.lockedUntil) {
      const lockedUntil = new Date(security.lockedUntil);
      if (
        !Number.isFinite(lockedUntil.getTime()) ||
        lockedUntil.getTime() > Date.now()
      ) {
        return null;
      }
    }
    const currentSessionVersion = security?.sessionVersion ?? 0;
    if (!Number.isSafeInteger(currentSessionVersion) || currentSessionVersion < 0 || (payload.sessionVersion ?? 0) !== currentSessionVersion) return null;
    for (const boundary of [security?.sessionsRevokedAt, security?.passwordChangedAt, security?.lastPasswordResetAt]) {
      if (boundary == null) continue;
      const timestamp = new Date(boundary).getTime();
      if (!Number.isFinite(timestamp) || payload.iat * 1000 <= timestamp) return null;
    }
    const rawPermissions = admin.permissions as
      | Partial<Record<AdminPermissionKey, boolean>>
      | undefined;
    const permissions = Object.fromEntries(
      ADMIN_PERMISSION_KEYS.map((key) => [
        key,
        rawPermissions != null && Object.prototype.hasOwnProperty.call(rawPermissions, key) && rawPermissions[key] === true,
      ]),
    ) as Record<AdminPermissionKey, boolean>;
    if (storedRole === "Super Admin") {
      for (const key of ADMIN_PERMISSION_KEYS) {
        permissions[key] = true;
      }
    }
    return {
      id: String(admin._id),
      identifier: String(admin.email || payload.identifier),
      role: "admin",
      adminRole: storedRole,
      sessionType: payload.sessionType,
      sessionId: payload.jti,
      issuedAt: payload.iat,
      ...(payload.sessionVersion !== undefined ? { sessionVersion: payload.sessionVersion } : {}),
      permissions,
      isActive: true,
      isEmailVerified: true,
    };
  } catch {
    return null;
  }
}
export async function hasVerifiedAdminPermission(
  token: string,
  permission: AdminPermissionKey,
): Promise<boolean> {
  if (!ADMIN_PERMISSION_KEYS.includes(permission)) return false;
  const admin = await getVerifiedAdminFromToken(token);
  if (!admin) return false;
  return admin.adminRole === "Super Admin" || admin.permissions[permission] === true;
}
export async function isVerifiedSuperAdmin(token: string): Promise<boolean> {
  const admin = await getVerifiedAdminFromToken(token);
  return admin?.adminRole === "Super Admin";
}
export const ADMIN_AUTH_SESSION_TYPES: readonly AuthSessionType[] = Object.freeze([
  "admin",
  "student-admin",
] as const);

export async function getVerifiedMainAdminFromToken(token: string): Promise<AuthenticatedAdmin | null> {
  const admin = await getVerifiedAdminFromToken(token);
  return admin?.adminRole === "Super Admin" && admin.sessionType === "admin" ? admin : null;
}

export function getAuthCookieOptionsForToken(token: string, sessionType: AuthSessionType): CookieOptions | null {
  const payload = verifyAccessToken(token);
  if (!payload || payload.sessionType !== sessionType) return null;
  const maxAge = payload.exp - Math.floor(Date.now() / 1000);
  if (maxAge <= 0) return null;
  return { ...getAuthCookieOptions(sessionType), maxAge };
}
