import "server-only";
import { isKnownStudentAdminPermission, STUDENT_ADMIN_OPERATION_PERMISSIONS } from "@/lib/permissions";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  ADMIN_AUTH_COOKIE_NAME,
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
  verifyAccessToken,
  type AuthPayload,
} from "@/lib/auth";
import {
  getStudentAdminModel,
  canStudentAdminAccessPortal,
  hasStudentAdminMainApproval,
  getStudentAdminEffectivePermissions,
  hasStudentAdminPermission,
  isStudentAdminAccountActive,
  isStudentAdminAccountLocked,
  isStudentAdminSessionValid,
  type StudentAdminPermission,
  type StudentAdminSessionContext,
} from "@/models/StudentAdmin";
export const STUDENT_ADMIN_AUTH_LIMITS = Object.freeze({
  MAX_TOKEN_LENGTH: 16384,
  MAX_IDENTIFIER_LENGTH: 254,
  MAX_ADMIN_ID_LENGTH: 100,
  MAX_SESSION_AGE_SECONDS: 604800,
  MAX_SESSION_ID_LENGTH: 256,
  DATABASE_QUERY_TIMEOUT_MS: 10000,
  RETRY_AFTER_SECONDS: 5,
});
export type StudentAdminAuthErrorCode =
  | "AUTHENTICATION_REQUIRED"
  | "INVALID_SESSION"
  | "SESSION_EXPIRED"
  | "SESSION_REVOKED"
  | "SESSION_VERSION_MISMATCH"
  | "PERMISSIONS_VERSION_MISMATCH"
  | "ADMIN_ACCOUNT_NOT_FOUND"
  | "ADMIN_ACCOUNT_RESTRICTED"
  | "ADMIN_ACCOUNT_LOCKED"
  | "PASSWORD_CHANGE_REQUIRED"
  | "MAIN_ADMIN_APPROVAL_REQUIRED"
  | "PERMISSION_DENIED"
  | "INVALID_PERMISSION"
  | "INVALID_REQUEST_ORIGIN"
  | "AUTHENTICATION_UNAVAILABLE"
  | "INTERNAL_SERVER_ERROR";
export class StudentAdminAuthError extends Error {
  public readonly code: StudentAdminAuthErrorCode;
  public readonly statusCode: number;
  constructor(
    code: StudentAdminAuthErrorCode,
    message: string,
    statusCode = 401,
  ) {
    super(message);
    this.name = "StudentAdminAuthError";
    this.code = code;
    this.statusCode = statusCode;
    Object.setPrototypeOf(
      this,
      new.target.prototype,
    );
  }
}
export interface StudentAdminAuthOptions {
  permission?: StudentAdminPermission;
  permissions?: readonly StudentAdminPermission[];
  requireMainAdminApproval?: boolean;
  requireAllPermissions?: boolean;
}
export interface AuthenticatedStudentAdmin {
  id: string;
  userId: string;
  adminId: string;
  identifier: string;
  fullName: string;
  email: string;
  username: string;
  role: "admin";
  adminRole: "Student Operations Admin";
  sessionType: "student-admin";
  sessionId: string;
  issuedAt: Date;
  expiresAt: Date;
  sessionVersion: number;
  permissionsVersion: number;
  mainAdminApproved: boolean;
  mainAdminApprovalStatus: string;
  permissions: Record<StudentAdminPermission, boolean>;
  effectivePermissions: Record<
    StudentAdminPermission,
    boolean
  >;
  session: StudentAdminSessionContext;
}
export interface StudentAdminAuthSuccess {
  success: true;
  administrator: AuthenticatedStudentAdmin;
}
export interface StudentAdminAuthFailure {
  success: false;
  code: StudentAdminAuthErrorCode;
  message: string;
  statusCode: number;
  requiresLogin: boolean;
}
export type StudentAdminAuthResult =
  | StudentAdminAuthSuccess
  | StudentAdminAuthFailure;
const ADMIN_PROJECTION = [
  "_id",
  "adminId",
  "fullName",
  "email",
  "username",
  "role",
  "registrationStatus",
  "isActive",
  "isEmailVerified",
  "emailVerifiedAt",
  "mainAdminApprovalStatus",
  "mainAdminApprovedAt",
  "mainAdminApprovedBy",
  "permissions",
  "permissionsVersion",
  "permissionsUpdatedAt",
  "security.accountLocked",
  "security.lockedUntil",
  "security.requiresPasswordChange",
  "security.sessionVersion",
  "security.sessionsRevokedAt",
  "security.passwordChangedAt",
  "security.lastPasswordResetAt",
].join(" ");
const SAFE_HTTP_METHODS = new Set([
  "GET",
  "HEAD",
  "OPTIONS",
]);
const REAUTHENTICATION_CODES =
  new Set<StudentAdminAuthErrorCode>([
    "AUTHENTICATION_REQUIRED",
    "INVALID_SESSION",
    "SESSION_EXPIRED",
    "SESSION_REVOKED",
    "SESSION_VERSION_MISMATCH",
    "PERMISSIONS_VERSION_MISMATCH",
    "ADMIN_ACCOUNT_NOT_FOUND",
  ]);
const PERMISSION_GROUPS = {
  dashboard: [
    "dashboard",
  ],
  applications: [
    "applications",
    "students",
    "payments",
    "reviewVerifiedPayments",
  ],
  internshipApproval: [
    "applications",
    "students",
    "internships",
    "payments",
    "reviewVerifiedPayments",
    "approveInternships",
  ],
  internshipRejection: [
    "applications",
    "students",
    "internships",
    "payments",
    "reviewVerifiedPayments",
    "rejectInternships",
  ],
  credentialGeneration: [
    "applications",
    "students",
    "internships",
    "payments",
    "reviewVerifiedPayments",
    "approveInternships",
    "generateDashboardCredentials",
  ],
  dashboardActivation: [
    "applications",
    "dashboard",
    "students",
    "internships",
    "payments",
    "reviewVerifiedPayments",
    "approveInternships",
    "generateDashboardCredentials",
    "activateStudentDashboard",
  ],
} as const satisfies Record<
  string,
  readonly StudentAdminPermission[]
>;
function normalizeString(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}
function normalizeIdentifier(
  value: unknown,
): string {
  return normalizeString(value).toLowerCase();
}
function normalizeRole(value: unknown): string {
  return normalizeString(value)
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}
function isValidIdentifier(
  value: string,
): boolean {
  return (
    value.length > 0 &&
    value.length <=
      STUDENT_ADMIN_AUTH_LIMITS.MAX_IDENTIFIER_LENGTH &&
    !/[\u0000-\u001F\u007F]/.test(value)
  );
}
function isValidAdminIdentity(
  value: string,
): boolean {
  return (
    value.length > 0 &&
    value.length <=
      STUDENT_ADMIN_AUTH_LIMITS.MAX_ADMIN_ID_LENGTH &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}
function isValidSessionId(
  value: string,
): boolean {
  return (
    value.length > 0 &&
    value.length <=
      STUDENT_ADMIN_AUTH_LIMITS.MAX_SESSION_ID_LENGTH &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}
function isObjectId(value: string): boolean {
  return /^[a-fA-F0-9]{24}$/.test(value);
}
function isValidVersion(
  value: unknown,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}
function parseDate(
  value: unknown,
): Date | null {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime())
      ? new Date(value.getTime())
      : null;
  }
  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date
    : null;
}
function getVersion(
  value: unknown,
  fallback: number,
): number {
  if (
    value === undefined ||
    value === null
  ) {
    return fallback;
  }
  if (!isValidVersion(value)) {
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_RESTRICTED",
      "Administrator security configuration is invalid.",
      403,
    );
  }
  return value;
}
function invalidSession(
  message = "Your authentication session is invalid. Please sign in again.",
): StudentAdminAuthError {
  return new StudentAdminAuthError(
    "INVALID_SESSION",
    message,
    401,
  );
}
function authenticationUnavailable():
  StudentAdminAuthError {
  return new StudentAdminAuthError(
    "AUTHENTICATION_UNAVAILABLE",
    "Authentication is temporarily unavailable. Please try again.",
    503,
  );
}
function validateTokenFormat(
  token: unknown,
): asserts token is string {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length >
      STUDENT_ADMIN_AUTH_LIMITS.MAX_TOKEN_LENGTH ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(
      token,
    )
  ) {
    throw invalidSession();
  }
}
export function getStudentAdminAuthToken(
  request: NextRequest,
): string {
  if (request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME).length > 0) {
    throw new StudentAdminAuthError("PERMISSION_DENIED", "Use the appropriate administrator portal.", 403);
  }
  const cookies = request.cookies.getAll(STUDENT_ADMIN_AUTH_COOKIE_NAME);
  if (cookies.length > 1) throw invalidSession();
  const token = cookies[0]?.value ?? "";
  if (!token) {
    throw new StudentAdminAuthError(
      "AUTHENTICATION_REQUIRED",
      "Student Operations authentication is required.",
      401,
    );
  }
  validateTokenFormat(token);
  return token;
}
export function verifyStudentAdminToken(
  token: string,
): AuthPayload {
  validateTokenFormat(token);
  let payload: AuthPayload | null | undefined;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw authenticationUnavailable();
  }
  if (!payload) {
    throw invalidSession(
      "Your session is invalid or expired. Please sign in again.",
    );
  }
  if (
    payload.role !== "admin" ||
    normalizeRole(payload.adminRole) !==
      "student operations admin" ||
    payload.sessionType !== "student-admin"
  ) {
    throw invalidSession(
      "A valid Student Operations Admin session is required.",
    );
  }
  const subject = normalizeString(payload.sub);
  const userId = normalizeString(
    payload.userId,
  );
  const identifier = normalizeString(
    payload.identifier,
  );
  const sessionId = normalizeString(
    payload.jti,
  );
  if (
    !isObjectId(subject) ||
    !isValidAdminIdentity(userId) ||
    subject !== userId ||
    !isValidIdentifier(identifier) ||
    !isValidSessionId(sessionId)
  ) {
    throw invalidSession(
      "Administrator session identity is invalid.",
    );
  }
  if (
    !Number.isSafeInteger(payload.iat) ||
    !Number.isSafeInteger(payload.exp) ||
    payload.iat <= 0 ||
    payload.exp <= payload.iat
  ) {
    throw invalidSession(
      "Session timestamps are invalid.",
    );
  }
  const now = Math.floor(
    Date.now() / 1000,
  );
  if (payload.iat > now) {
    throw invalidSession(
      "Session issuance time is invalid.",
    );
  }
  if (
    payload.exp <= now ||
    now - payload.iat >=
      STUDENT_ADMIN_AUTH_LIMITS.MAX_SESSION_AGE_SECONDS
  ) {
    throw new StudentAdminAuthError(
      "SESSION_EXPIRED",
      "Your session has expired. Please sign in again.",
      401,
    );
  }
  if (
    payload.exp - payload.iat >
    STUDENT_ADMIN_AUTH_LIMITS.MAX_SESSION_AGE_SECONDS
  ) {
    throw invalidSession(
      "Session duration is invalid.",
    );
  }
  if (
    !isValidVersion(payload.sessionVersion)
  ) {
    throw invalidSession(
      "Session version is invalid.",
    );
  }
  if (
    (
      !isValidVersion(
        payload.permissionsVersion,
      ) ||
      payload.permissionsVersion < 1
    )
  ) {
    throw invalidSession(
      "Session permissions version is invalid.",
    );
  }
  return payload;
}
function assertSessionBoundary(
  issuedAt: Date,
  boundary: unknown,
  versionVerified: boolean,
  now: Date,
): void {
  if (
    boundary === undefined ||
    boundary === null
  ) {
    return;
  }
  const date = parseDate(boundary);
  if (
    !date ||
    date.getTime() > now.getTime()
  ) {
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_RESTRICTED",
      "Administrator session security configuration is invalid.",
      403,
    );
  }
  const issuedAtMs = issuedAt.getTime();
  const boundaryMs = date.getTime();
  const issuedAtSeconds = Math.floor(
    issuedAtMs / 1000,
  );
  const boundarySeconds = Math.floor(
    boundaryMs / 1000,
  );
  const revoked = versionVerified
    ? issuedAtSeconds < boundarySeconds
    : issuedAtMs <= boundaryMs;
  if (revoked) {
    throw new StudentAdminAuthError(
      "SESSION_REVOKED",
      "Your session is no longer available. Please sign in again.",
      401,
    );
  }
}
function validatePermission(
  permission: StudentAdminPermission,
  permissions: Record<
    StudentAdminPermission,
    boolean
  >,
): void {
  if (
    !isKnownStudentAdminPermission(permission) ||
    !Object.prototype.hasOwnProperty.call(
      permissions,
      permission,
    ) ||
    typeof permissions[permission] !==
      "boolean"
  ) {
    throw new StudentAdminAuthError(
      "INVALID_PERMISSION",
      "The requested permission is invalid.",
      500,
    );
  }
}
function getRequestedPermissions(
  options: StudentAdminAuthOptions,
): StudentAdminPermission[] {
  return Array.from(
    new Set<StudentAdminPermission>([
      ...(options.permission
        ? [options.permission]
        : []),
      ...(options.permissions ?? []),
    ]),
  );
}
function requiresMainAdminApproval(
  options: StudentAdminAuthOptions,
  permissions: readonly StudentAdminPermission[],
): boolean {
  return (
    options.requireMainAdminApproval === true ||
    permissions.length === 0 ||
    permissions.some(
      (permission) =>
        permission !== "dashboard",
    )
  );
}
function assertTokenNotExpired(
  payload: AuthPayload,
): void {
  const now = Math.floor(
    Date.now() / 1000,
  );
  if (
    payload.exp <= now ||
    now - payload.iat >=
      STUDENT_ADMIN_AUTH_LIMITS.MAX_SESSION_AGE_SECONDS
  ) {
    throw new StudentAdminAuthError(
      "SESSION_EXPIRED",
      "Your session has expired. Please sign in again.",
      401,
    );
  }
}
async function findAdministrator(
  identity: string,
) {
  try {
    const model =
      await getStudentAdminModel();
    return await model
      .find({ _id: identity })
      .select(ADMIN_PROJECTION)
      .limit(2)
      .maxTimeMS(
        STUDENT_ADMIN_AUTH_LIMITS.DATABASE_QUERY_TIMEOUT_MS,
      )
      .read("primary")
    .lean()
      .exec();
  } catch (error: unknown) {
    console.error(
      "[StudentAdminAuth]",
      {
        code: "AUTHENTICATION_DATABASE_UNAVAILABLE",
        errorName:
          error instanceof Error
            ? error.name
            : "UnknownError",
      },
    );
    throw authenticationUnavailable();
  }
}
export async function authenticateStudentAdminToken(
  token: string,
  options: StudentAdminAuthOptions = {},
): Promise<AuthenticatedStudentAdmin> {
  const payload =
    verifyStudentAdminToken(token);
  const identity = normalizeString(
    payload.sub,
  );
  const administrators =
    await findAdministrator(identity);
  if (administrators.length > 1) {
    console.error(
      "[StudentAdminAuth]",
      {
        code: "DUPLICATE_ADMIN_IDENTITY",
      },
    );
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_RESTRICTED",
      "Administrator identity configuration requires review.",
      403,
    );
  }
  const administrator =
    administrators[0];
  if (!administrator) {
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_NOT_FOUND",
      "The administrator session could not be verified.",
      401,
    );
  }
  const adminId = normalizeString(
    administrator.adminId,
  );
  const databaseId = String(
    administrator._id,
  );
  const email = normalizeIdentifier(
    administrator.email,
  );
  const username = normalizeIdentifier(
    administrator.username,
  );
  const identifier = normalizeIdentifier(
    payload.identifier,
  );
  if (
    !isValidAdminIdentity(adminId) ||
    !isObjectId(databaseId) ||
    !isValidIdentifier(email) ||
    !isValidIdentifier(username)
  ) {
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_RESTRICTED",
      "Administrator account identity requires review.",
      403,
    );
  }
  const identityMatches =
    identity.toLowerCase() === databaseId.toLowerCase();
  const identifierMatches = [
    adminId.toLowerCase(),
    email,
    username,
  ].includes(identifier);
  if (
    !identityMatches ||
    !identifierMatches
  ) {
    throw invalidSession(
      "Administrator identity verification failed.",
    );
  }
  if (
    normalizeRole(administrator.role) !==
    "student operations admin"
  ) {
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_RESTRICTED",
      "This account is not authorized for Student Operations.",
      403,
    );
  }
  const now = new Date();
  if (
    isStudentAdminAccountLocked(
      administrator,
      now,
    )
  ) {
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_LOCKED",
      "Your administrator account is temporarily locked.",
      403,
    );
  }
  if (
    !isStudentAdminAccountActive(
      administrator,
    )
  ) {
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_RESTRICTED",
      "Your administrator account is inactive, unverified or restricted.",
      403,
    );
  }
  if (
    administrator.security
      ?.requiresPasswordChange === true
  ) {
    throw new StudentAdminAuthError(
      "PASSWORD_CHANGE_REQUIRED",
      "Change your password before accessing Student Operations.",
      403,
    );
  }
  if (
    !canStudentAdminAccessPortal(
      administrator,
    )
  ) {
    throw new StudentAdminAuthError(
      "PERMISSION_DENIED",
      "Student Operations dashboard access is restricted.",
      403,
    );
  }
  const sessionVersion = getVersion(
    administrator.security?.sessionVersion,
    0,
  );
  const permissionsVersion = getVersion(
    administrator.permissionsVersion,
    0,
  );
  if (permissionsVersion < 1) {
    throw new StudentAdminAuthError(
      "ADMIN_ACCOUNT_RESTRICTED",
      "Administrator permission configuration is invalid.",
      403,
    );
  }
  const tokenSessionVersion =
    payload.sessionVersion;
  const tokenPermissionsVersion =
    payload.permissionsVersion;
  if (
    tokenSessionVersion === undefined
  ) {
    throw new StudentAdminAuthError(
      "SESSION_VERSION_MISMATCH",
      "Your session requires renewal. Please sign in again.",
      401,
    );
  }
  if (
    tokenSessionVersion !== undefined &&
    tokenSessionVersion !== sessionVersion
  ) {
    throw new StudentAdminAuthError(
      "SESSION_VERSION_MISMATCH",
      "Your session has been revoked. Please sign in again.",
      401,
    );
  }
  if (
    tokenPermissionsVersion === undefined
  ) {
    throw new StudentAdminAuthError(
      "PERMISSIONS_VERSION_MISMATCH",
      "Your session permissions require renewal. Please sign in again.",
      401,
    );
  }
  if (
    tokenPermissionsVersion !== undefined &&
    tokenPermissionsVersion !==
      permissionsVersion
  ) {
    throw new StudentAdminAuthError(
      "PERMISSIONS_VERSION_MISMATCH",
      "Your permissions have changed. Please sign in again.",
      401,
    );
  }
  const sessionVersionVerified =
    tokenSessionVersion !== undefined &&
    tokenSessionVersion === sessionVersion;
  const permissionsVersionVerified =
    tokenPermissionsVersion !== undefined &&
    tokenPermissionsVersion ===
      permissionsVersion;
  const issuedAt = new Date(
    payload.iat * 1000,
  );
  const expiresAt = new Date(
    payload.exp * 1000,
  );
  assertSessionBoundary(
    issuedAt,
    administrator.security?.sessionsRevokedAt,
    false,
    now,
  );
  assertSessionBoundary(
    issuedAt,
    administrator.security?.passwordChangedAt,
    sessionVersionVerified,
    now,
  );
  assertSessionBoundary(
    issuedAt,
    administrator.security?.lastPasswordResetAt,
    sessionVersionVerified,
    now,
  );
  assertSessionBoundary(
    issuedAt,
    administrator.permissionsUpdatedAt,
    permissionsVersionVerified,
    now,
  );
  if (!isStudentAdminSessionValid(administrator, sessionVersion, issuedAt)) {
    throw invalidSession("Administrator session is no longer valid.");
  }
  const mainAdminApproved =
    hasStudentAdminMainApproval(
      administrator,
    );
  const effectivePermissions =
    getStudentAdminEffectivePermissions(
      administrator,
    );
  const requestedPermissions =
    getRequestedPermissions(options);
  for (
    const permission of requestedPermissions
  ) {
    validatePermission(
      permission,
      effectivePermissions,
    );
  }
  if (
    requiresMainAdminApproval(
      options,
      requestedPermissions,
    ) &&
    !mainAdminApproved
  ) {
    throw new StudentAdminAuthError(
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Main Admin approval is required for this operation.",
      403,
    );
  }
  if (requestedPermissions.length > 0) {
    const permissionChecks =
      requestedPermissions.map(
        (permission) =>
          effectivePermissions[
            permission
          ] === true &&
          hasStudentAdminPermission(
            administrator,
            permission,
          ),
      );
    const allowed =
      options.requireAllPermissions === false
        ? permissionChecks.some(Boolean)
        : permissionChecks.every(Boolean);
    if (!allowed) {
      throw new StudentAdminAuthError(
        "PERMISSION_DENIED",
        "Main Admin has not granted the required permissions.",
        403,
      );
    }
  }
  assertTokenNotExpired(payload);
  const session: StudentAdminSessionContext = {
    sessionVersion,
    permissionsVersion,
    issuedAt: new Date(
      issuedAt.getTime(),
    ),
  };
  return {
    id: databaseId,
    userId: databaseId,
    adminId,
    identifier,
    fullName: normalizeString(
      administrator.fullName,
    ),
    email,
    username,
    role: "admin",
    adminRole: "Student Operations Admin",
    sessionType: "student-admin",
    sessionId: payload.jti,
    issuedAt,
    expiresAt,
    sessionVersion,
    permissionsVersion,
    mainAdminApproved,
    mainAdminApprovalStatus:
      normalizeString(
        administrator.mainAdminApprovalStatus,
      ) || "pending",
    permissions: {
      ...effectivePermissions,
    },
    effectivePermissions: {
      ...effectivePermissions,
    },
    session,
  };
}
export async function authenticateStudentAdmin(
  request: NextRequest,
  options: StudentAdminAuthOptions = {},
): Promise<AuthenticatedStudentAdmin> {
  assertStudentAdminRequestOrigin(
    request,
  );
  if (request.signal.aborted) throw authenticationUnavailable();
  const token =
    getStudentAdminAuthToken(request);
  const administrator = await authenticateStudentAdminToken(
    token,
    SAFE_HTTP_METHODS.has(request.method.toUpperCase()) ? options : { ...options, requireMainAdminApproval: true },
  );
  if (request.signal.aborted) throw authenticationUnavailable();
  return administrator;
}
export async function requireStudentAdminAuth(
  request: NextRequest,
  options: StudentAdminAuthOptions = {},
): Promise<AuthenticatedStudentAdmin> {
  return authenticateStudentAdmin(
    request,
    options,
  );
}
export async function requireStudentAdminPermission(
  request: NextRequest,
  permission: StudentAdminPermission,
): Promise<AuthenticatedStudentAdmin> {
  return authenticateStudentAdmin(
    request,
    {
      permission,
      requireMainAdminApproval:
        permission !== "dashboard",
    },
  );
}
export async function requireStudentAdminPermissions(
  request: NextRequest,
  permissions: readonly StudentAdminPermission[],
): Promise<AuthenticatedStudentAdmin> {
  return authenticateStudentAdmin(
    request,
    {
      permissions,
      requireAllPermissions: true,
      requireMainAdminApproval:
        permissions.some(
          (permission) =>
            permission !== "dashboard",
        ),
    },
  );
}
export async function requireStudentAdminMainApproval(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return authenticateStudentAdmin(
    request,
    {
      requireMainAdminApproval: true,
    },
  );
}
export async function requireStudentAdminDashboardAccess(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    PERMISSION_GROUPS.dashboard,
  );
}
export async function requireStudentAdminApplicationsAccess(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    PERMISSION_GROUPS.applications,
  );
}
export async function requireStudentAdminInternshipApproval(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    PERMISSION_GROUPS.internshipApproval,
  );
}
export async function requireStudentAdminInternshipRejection(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    PERMISSION_GROUPS.internshipRejection,
  );
}
export async function requireStudentAdminCredentialGeneration(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    PERMISSION_GROUPS.credentialGeneration,
  );
}
export async function requireStudentAdminDashboardActivation(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    PERMISSION_GROUPS.dashboardActivation,
  );
}
export async function requireStudentAdminDashboardSuspension(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    ["students", "suspendStudentDashboard"],
  );
}
export async function requireStudentAdminTaskManagement(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    ["internships", "manageInternshipTasks"],
  );
}
export async function requireStudentAdminProjectManagement(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    ["internships", "manageInternshipProjects"],
  );
}
export async function requireStudentAdminCertificateReview(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    ["certificates", "reviewCertificates"],
  );
}
export const STUDENT_ADMIN_CERTIFICATE_PERMISSIONS = Object.freeze({
  view: Object.freeze(["certificates"] as const),
  requestUnlock: Object.freeze(["certificates", "reviewCertificates"] as const),
  reviewForm: Object.freeze(["certificates", "reviewCertificates"] as const),
  preview: Object.freeze(["certificates", "reviewCertificates"] as const),
  generateDraft: Object.freeze(["certificates", "reviewCertificates"] as const),
  issue: Object.freeze(["certificates", "reviewCertificates", "issueInternshipCertificates"] as const),
} satisfies Record<string, readonly StudentAdminPermission[]>);
export type StudentAdminCertificateAction = keyof typeof STUDENT_ADMIN_CERTIFICATE_PERMISSIONS;
export async function requireStudentAdminCertificateAction(
  request: NextRequest,
  action: StudentAdminCertificateAction,
): Promise<AuthenticatedStudentAdmin> {
  if (!Object.prototype.hasOwnProperty.call(STUDENT_ADMIN_CERTIFICATE_PERMISSIONS, action)) {
    throw new StudentAdminAuthError("INVALID_PERMISSION", "Invalid certificate operation.", 403);
  }
  if (action === "issue") {
    throw new StudentAdminAuthError("PERMISSION_DENIED", "Certificate issuance requires Main Admin authorization.", 403);
  }
  const method = request.method.toUpperCase();
  const readAction = action === "view" || action === "preview";
  if (readAction ? !["GET", "HEAD"].includes(method) : !["POST", "PUT", "PATCH"].includes(method)) {
    throw new StudentAdminAuthError("PERMISSION_DENIED", "Request method is not allowed for this certificate operation.", 405);
  }
  return authenticateStudentAdmin(request, {
    permissions: STUDENT_ADMIN_CERTIFICATE_PERMISSIONS[action],
    requireAllPermissions: true,
    requireMainAdminApproval: true,
  });
}
export function getStudentAdminCertificateCapabilities(administrator: AuthenticatedStudentAdmin) {
  const allowed = (action: StudentAdminCertificateAction) =>
    administrator.mainAdminApproved === true &&
    STUDENT_ADMIN_CERTIFICATE_PERMISSIONS[action].every(permission =>
      hasAuthenticatedStudentAdminPermission(administrator, permission),
    );
  return Object.freeze({
    canView: allowed("view"),
    canRequestUnlock: allowed("requestUnlock"),
    canReviewForm: allowed("reviewForm"),
    canRequestCorrection: allowed("reviewForm"),
    canPreview: allowed("preview"),
    canGenerateDraft: allowed("generateDraft"),
    hasDelegatedIssuePermission: allowed("issue"),
    canApproveEligibility: false,
    canIssue: false,
    canSendEmail: false,
    canRevoke: false,
  });
}
export function hasAuthenticatedStudentAdminPermission(
  administrator: AuthenticatedStudentAdmin,
  permission: StudentAdminPermission,
): boolean {
  if (
    !administrator ||
    administrator.role !== "admin" ||
    administrator.adminRole !==
      "Student Operations Admin" ||
    administrator.sessionType !==
      "student-admin"
  ) {
    return false;
  }
  if (!isKnownStudentAdminPermission(permission)) return false;
  if (
    permission !== "dashboard" &&
    administrator.mainAdminApproved !== true
  ) {
    return false;
  }
  if (
    !(administrator.expiresAt instanceof Date) ||
    !(administrator.issuedAt instanceof Date) ||
    !Number.isFinite(
      administrator.expiresAt.getTime(),
    ) ||
    !Number.isFinite(
      administrator.issuedAt.getTime(),
    )
  ) {
    return false;
  }
  const now = Date.now();
  if (
    administrator.expiresAt.getTime() <= now ||
    administrator.issuedAt.getTime() > now ||
    now - administrator.issuedAt.getTime() >=
      STUDENT_ADMIN_AUTH_LIMITS.MAX_SESSION_AGE_SECONDS *
        1000
  ) {
    return false;
  }
  if (
    !administrator.effectivePermissions ||
    !Object.prototype.hasOwnProperty.call(
      administrator.effectivePermissions,
      permission,
    )
  ) {
    return false;
  }
  return (
    administrator.effectivePermissions[
      permission
    ] === true
  );
}
export function createStudentOperationsActor(
  administrator: AuthenticatedStudentAdmin,
): {
  authenticatedAdminId: string;
  session: StudentAdminSessionContext;
} {
  if (
    !administrator ||
    administrator.role !== "admin" ||
    administrator.adminRole !==
      "Student Operations Admin" ||
    administrator.sessionType !==
      "student-admin" ||
    !isObjectId(administrator.id) ||
    administrator.id !== administrator.userId ||
    !isValidSessionId(administrator.sessionId) ||
    !isValidAdminIdentity(
      administrator.adminId,
    ) ||
    !isValidVersion(
      administrator.sessionVersion,
    ) ||
    !isValidVersion(
      administrator.permissionsVersion,
    ) ||
    administrator.permissionsVersion < 1 ||
    !(administrator.issuedAt instanceof Date) ||
    !(administrator.expiresAt instanceof Date) ||
    !Number.isFinite(
      administrator.issuedAt.getTime(),
    ) ||
    !Number.isFinite(
      administrator.expiresAt.getTime(),
    )
  ) {
    throw invalidSession(
      "Administrator actor identity is invalid.",
    );
  }
  const now = Date.now();
  if (
    administrator.expiresAt.getTime() <= now ||
    administrator.issuedAt.getTime() > now ||
    now - administrator.issuedAt.getTime() >=
      STUDENT_ADMIN_AUTH_LIMITS.MAX_SESSION_AGE_SECONDS *
        1000
  ) {
    throw new StudentAdminAuthError(
      "SESSION_EXPIRED",
      "Your session has expired. Please sign in again.",
      401,
    );
  }
  if (
    administrator.mainAdminApproved !== true
  ) {
    throw new StudentAdminAuthError(
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Main Admin approval is required for this operation.",
      403,
    );
  }
  return {
    authenticatedAdminId:
      administrator.adminId,
    session: {
      sessionVersion:
        administrator.sessionVersion,
      permissionsVersion:
        administrator.permissionsVersion,
      issuedAt: new Date(
        administrator.issuedAt.getTime(),
      ),
    },
  };
}
function parseTrustedOrigin(
  value: string,
): string | null {
  if (
    !value ||
    value === "null" ||
    value.length > 2048 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    return null;
  }
  try {
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    ) {
      return null;
    }
    if (url.protocol === "https:") {
      return url.origin;
    }
    if (
      process.env.NODE_ENV !== "production" &&
      url.protocol === "http:" &&
      [
        "localhost",
        "127.0.0.1",
        "[::1]",
      ].includes(url.hostname)
    ) {
      return url.origin;
    }
    return null;
  } catch {
    return null;
  }
}
function getTrustedRequestOrigins(
  request: NextRequest,
): Set<string> {
  const trustedOrigins =
    new Set<string>(["https://cncareers.me", "https://www.cncareers.me"]);
  for (
    const value of [
      process.env.APP_URL,
      process.env.NEXT_PUBLIC_APP_URL,
    ]
  ) {
    if (!value) {
      continue;
    }
    const origin = parseTrustedOrigin(
      value.trim(),
    );
    if (origin) {
      trustedOrigins.add(origin);
    }
  }
  if (
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)
  ) {
    const requestOrigin =
      parseTrustedOrigin(
        request.nextUrl.origin,
      );
    if (requestOrigin) {
      trustedOrigins.add(
        requestOrigin,
      );
    }
  }
  return trustedOrigins;
}
export function assertStudentAdminRequestOrigin(
  request: NextRequest,
): void {
  const method =
    request.method.toUpperCase();
  const fetchSite = normalizeString(
    request.headers.get(
      "sec-fetch-site",
    ),
  ).toLowerCase();
  if (fetchSite === "cross-site" || fetchSite === "same-site") {
    throw new StudentAdminAuthError(
      "INVALID_REQUEST_ORIGIN",
      "Cross-site requests are not permitted.",
      403,
    );
  }
  const trustedOrigins = getTrustedRequestOrigins(request);
  if (!trustedOrigins.has(request.nextUrl.origin)) {
    throw new StudentAdminAuthError("INVALID_REQUEST_ORIGIN", "Request host is not authorized.", 403);
  }
  if (SAFE_HTTP_METHODS.has(method) && !request.headers.has("origin")) return;
  const rawOrigin = normalizeString(
    request.headers.get("origin"),
  );
  const origin = parseTrustedOrigin(
    rawOrigin,
  );
  if (
    !origin ||
    rawOrigin !== origin
  ) {
    throw new StudentAdminAuthError(
      "INVALID_REQUEST_ORIGIN",
      "A valid request origin is required.",
      403,
    );
  }
  if (
    trustedOrigins.size === 0 ||
    !trustedOrigins.has(origin) || origin !== request.nextUrl.origin
  ) {
    throw new StudentAdminAuthError(
      "INVALID_REQUEST_ORIGIN",
      "Request origin is not authorized.",
      403,
    );
  }
}
export async function authenticateStudentAdminMutation(
  request: NextRequest,
  options: StudentAdminAuthOptions = {},
): Promise<AuthenticatedStudentAdmin> {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method.toUpperCase())) {
    throw new StudentAdminAuthError("PERMISSION_DENIED", "A mutation request is required.", 405);
  }
  return authenticateStudentAdmin(
    request,
    {
      ...options,
      requireMainAdminApproval: true,
    },
  );
}
export function isStudentAdminAuthError(
  error: unknown,
): error is StudentAdminAuthError {
  return (
    error instanceof StudentAdminAuthError
  );
}
export function shouldStudentAdminReauthenticate(
  error: unknown,
): boolean {
  return (
    isStudentAdminAuthError(error) &&
    error.statusCode === 401 &&
    REAUTHENTICATION_CODES.has(
      error.code,
    )
  );
}
export function normalizeStudentAdminAuthError(
  error: unknown,
): StudentAdminAuthFailure {
  if (isStudentAdminAuthError(error)) {
    return {
      success: false,
      code: error.code,
      message: error.message,
      statusCode: error.statusCode,
      requiresLogin:
        shouldStudentAdminReauthenticate(
          error,
        ),
    };
  }
  return {
    success: false,
    code: "AUTHENTICATION_UNAVAILABLE",
    message:
      "Authentication is temporarily unavailable. Please try again.",
    statusCode: 503,
    requiresLogin: false,
  };
}
export async function getStudentAdminAuthResult(
  request: NextRequest,
  options: StudentAdminAuthOptions = {},
): Promise<StudentAdminAuthResult> {
  try {
    const administrator =
      await authenticateStudentAdmin(
        request,
        options,
      );
    return {
      success: true,
      administrator,
    };
  } catch (error: unknown) {
    return normalizeStudentAdminAuthError(
      error,
    );
  }
}
export function createStudentAdminAuthErrorResponse(
  error: unknown,
  requestId?: string,
): NextResponse {
  const failure =
    normalizeStudentAdminAuthError(
      error,
    );
  const validRequestId =
    typeof requestId === "string" &&
    requestId.length > 0 &&
    requestId.length <= 150 &&
    /^[A-Za-z0-9._:-]+$/.test(
      requestId,
    )
      ? requestId
      : undefined;
  const retryable =
    failure.statusCode === 429 ||
    failure.statusCode >= 500;
  const headers = new Headers({
    "Cache-Control":
      "private, no-store, no-cache, max-age=0, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag":
      "noindex, nofollow, noarchive",
    "Cross-Origin-Resource-Policy":
      "same-origin",
    "Content-Security-Policy":
      "default-src 'none'; frame-ancestors 'none'",
  });
  if (validRequestId) {
    headers.set(
      "X-Request-ID",
      validRequestId,
    );
  }
  if (retryable) {
    headers.set(
      "Retry-After",
      String(
        STUDENT_ADMIN_AUTH_LIMITS.RETRY_AFTER_SECONDS,
      ),
    );
  }
  return NextResponse.json(
    {
      success: false,
      code: failure.code,
      message: failure.message,
      requiresLogin:
        failure.requiresLogin,
      retryable,
      ...(validRequestId
        ? {
            requestId: validRequestId,
          }
        : {}),
    },
    {
      status: failure.statusCode,
      headers,
    },
  );
}
export function serializeStudentAdminSession(
  administrator: AuthenticatedStudentAdmin,
) {
  return {
    id: administrator.id,
    adminId: administrator.adminId,
    fullName: administrator.fullName,
    email: administrator.email,
    username: administrator.username,
    role: administrator.adminRole,
    sessionType:
      administrator.sessionType,
    mainAdminApproved:
      administrator.mainAdminApproved,
    mainAdminApprovalStatus:
      administrator.mainAdminApprovalStatus,
    permissions: {
      ...administrator.effectivePermissions,
    },
    effectivePermissions: {
      ...administrator.effectivePermissions,
    },
    certificateCapabilities: getStudentAdminCertificateCapabilities(administrator),
    permissionsVersion:
      administrator.permissionsVersion,
    issuedAt:
      administrator.issuedAt.toISOString(),
    expiresAt:
      administrator.expiresAt.toISOString(),
  };
}
export async function requireStudentAdminPlanReview(request: NextRequest): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(request, STUDENT_ADMIN_OPERATION_PERMISSIONS.planReview);
}
export async function requireStudentAdminPaymentReview(request: NextRequest): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(request, STUDENT_ADMIN_OPERATION_PERMISSIONS.paymentReview);
}
export const studentAdminAuth = Object.freeze({
  requireStudentAdminPlanReview,
  requireStudentAdminPaymentReview,
  getStudentAdminAuthToken,
  verifyStudentAdminToken,
  authenticateStudentAdminToken,
  authenticateStudentAdmin,
  requireStudentAdminAuth,
  requireStudentAdminPermission,
  requireStudentAdminPermissions,
  requireStudentAdminMainApproval,
  requireStudentAdminDashboardAccess,
  requireStudentAdminApplicationsAccess,
  requireStudentAdminInternshipApproval,
  requireStudentAdminInternshipRejection,
  requireStudentAdminCredentialGeneration,
  requireStudentAdminDashboardActivation,
  requireStudentAdminDashboardSuspension,
  requireStudentAdminTaskManagement,
  requireStudentAdminProjectManagement,
  requireStudentAdminCertificateReview,
  requireStudentAdminCertificateAction,
  getStudentAdminCertificateCapabilities,
  hasAuthenticatedStudentAdminPermission,
  createStudentOperationsActor,
  assertStudentAdminRequestOrigin,
  authenticateStudentAdminMutation,
  isStudentAdminAuthError,
  shouldStudentAdminReauthenticate,
  normalizeStudentAdminAuthError,
  getStudentAdminAuthResult,
  createStudentAdminAuthErrorResponse,
  serializeStudentAdminSession,
});
export default studentAdminAuth;
