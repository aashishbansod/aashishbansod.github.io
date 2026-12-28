import "server-only";
import type { NextRequest } from "next/server";
import { ADMIN_AUTH_COOKIE_NAME, getVerifiedAdminFromToken } from "@/lib/auth";
import { assertStudentAdminRequestOrigin } from "@/lib/student-admin-auth";
import { isValidStudentAdminPermissionPayload, normalizeStudentAdminPermissions } from "@/lib/permissions";
import { getStudentAdminModel, getStudentAdminPermissionDependencyErrors, getStudentAdminEffectivePermissions, STUDENT_ADMIN_MAIN_ADMIN_ONLY_PERMISSIONS, STUDENT_ADMIN_PERMISSIONS, StudentAdminAuthorizationError, type StudentAdminAccessRecord, type StudentAdminPermission } from "@/models/StudentAdmin";

const actions = ["approve", "reject", "revoke", "suspend", "restore", "update-permissions", "revoke-sessions"] as const;
export type StudentAdminManagementAction = typeof actions[number];
export interface StudentAdminManagementInput {
  adminId: string;
  action: StudentAdminManagementAction;
  reason: string;
  expectedPermissionsVersion: number;
  expectedSessionVersion: number;
  permissions?: unknown;
}
const fail = (code: string, message: string, status = 400): never => { throw new StudentAdminAuthorizationError(code, message, status); };
async function mainAdmin(request: NextRequest) {
  assertStudentAdminRequestOrigin(request);
  const prefix = `${ADMIN_AUTH_COOKIE_NAME}=`;
  const cookies = (request.headers.get("cookie") ?? "").split(";").map(v => v.trim()).filter(v => v.startsWith(prefix));
  if (cookies.length !== 1) return fail("AUTH_REQUIRED", "Main Admin authentication required.", 401);
  let token: string;
  try { token = decodeURIComponent(cookies[0].slice(prefix.length)); } catch { return fail("AUTH_INVALID", "Invalid session.", 401); }
  const actor = await getVerifiedAdminFromToken(token);
  if (!actor || actor.adminRole !== "Super Admin") return fail("MAIN_ADMIN_REQUIRED", "Main Admin authorization required.", 403);
  return actor;
}
function permissionMap(value: unknown): Record<StudentAdminPermission, boolean> {
  if (!isValidStudentAdminPermissionPayload(value)) return fail("INVALID_PERMISSIONS", "Invalid permission payload.");
  const source = value as Record<string, unknown>;
  for (const key of STUDENT_ADMIN_MAIN_ADMIN_ONLY_PERMISSIONS) if (source[key] === true) return fail("RESERVED_PERMISSION", "Certificate issuance and revocation are reserved for Main Admin.", 403);
  const result = { ...normalizeStudentAdminPermissions(value) };
  if (!result.dashboard) return fail("DASHBOARD_REQUIRED", "Dashboard access is required for delegated permissions.");
  if (getStudentAdminPermissionDependencyErrors(result).length) return fail("PERMISSION_DEPENDENCY", "Required permission dependencies are missing.");
  return result;
}
const denied = () => Object.fromEntries(STUDENT_ADMIN_PERMISSIONS.map(key => [key, false])) as Record<StudentAdminPermission, boolean>;
function validateInput(input: StudentAdminManagementInput) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(k => !["adminId", "action", "reason", "expectedPermissionsVersion", "expectedSessionVersion", "permissions"].includes(k))) return fail("INVALID_INPUT", "Invalid management request.");
  if (typeof input.adminId !== "string" || !/^[A-Z0-9][A-Z0-9_-]{3,39}$/.test(input.adminId) || !actions.includes(input.action)) return fail("INVALID_ACTION", "Invalid administrator or action.");
  if (typeof input.reason !== "string") return fail("INVALID_REASON", "A review reason is required.");
  const reason = input.reason.normalize("NFKC").trim();
  if (reason.length < 10 || reason.length > 500 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(reason)) return fail("INVALID_REASON", "Provide a reason of 10 to 500 characters.");
  if (!Number.isSafeInteger(input.expectedPermissionsVersion) || input.expectedPermissionsVersion < 1 || input.expectedPermissionsVersion >= Number.MAX_SAFE_INTEGER || !Number.isSafeInteger(input.expectedSessionVersion) || input.expectedSessionVersion < 0 || input.expectedSessionVersion >= Number.MAX_SAFE_INTEGER) return fail("INVALID_VERSION", "Valid current versions are required.");
  const requiresPermissions = input.action === "approve" || input.action === "update-permissions";
  if (requiresPermissions !== (input.permissions !== undefined)) return fail("INVALID_PERMISSIONS", "Permission payload does not match the action.");
  return { reason, permissions: requiresPermissions ? permissionMap(input.permissions) : null };
}
const projection = "adminId username fullName email role registrationStatus isActive isEmailVerified emailVerifiedAt registrationCompletedAt mainAdminApprovalStatus mainAdminApprovedAt mainAdminApprovedBy permissions permissionsVersion security.sessionVersion security.sessionsRevokedAt security.accountLocked security.lockedUntil security.requiresPasswordChange updatedAt";
export async function getStudentAdminManagementRecord(request: NextRequest, adminId: string) {
  const actor = await mainAdmin(request);
  if (typeof adminId !== "string" || !/^[A-Z0-9][A-Z0-9_-]{3,39}$/.test(adminId)) return fail("INVALID_ADMIN_ID", "Invalid administrator identifier.");
  const model = await getStudentAdminModel();
  const row = await model.findOne({ adminId }).select(projection).read("primary").maxTimeMS(8000).lean().exec();
  if (!row) return fail("ADMIN_NOT_FOUND", "Administrator not found.", 404);
  if ((await mainAdmin(request)).id !== actor.id) return fail("SESSION_CHANGED", "Session changed.", 401);
  return { ...row, effectivePermissions: getStudentAdminEffectivePermissions(row as unknown as StudentAdminAccessRecord) };
}
export async function manageStudentAdmin(request: NextRequest, input: StudentAdminManagementInput) {
  if (!["POST", "PATCH", "PUT"].includes(request.method)) return fail("METHOD_NOT_ALLOWED", "Mutation method required.", 405);
  const actor = await mainAdmin(request);
  const { reason, permissions } = validateInput(input);
  const model = await getStudentAdminModel();
  const row = await model.findOne({ adminId: input.adminId }).select(projection).read("primary").maxTimeMS(8000).lean().exec();
  if (!row) return fail("ADMIN_NOT_FOUND", "Administrator not found.", 404);
  if (String(row._id) === actor.id || row.adminId.toUpperCase() === actor.id.toUpperCase()) return fail("SELF_REVIEW", "Independent administrator review required.", 403);
  if (row.permissionsVersion !== input.expectedPermissionsVersion || row.security?.sessionVersion !== input.expectedSessionVersion || !(row.updatedAt instanceof Date)) return fail("VERSION_CONFLICT", "Administrator changed. Refresh and retry.", 409);
  const now = new Date();
  const verified = row.isEmailVerified === true && row.emailVerifiedAt instanceof Date && row.emailVerifiedAt <= now && row.registrationCompletedAt instanceof Date && row.registrationCompletedAt <= now;
  const active = verified && row.registrationStatus === "active" && row.isActive === true;
  const approved = row.mainAdminApprovalStatus === "approved";
  const set: Record<string, unknown> = { updatedBy: actor.id, "security.sessionsRevokedAt": now };
  const inc: Record<string, number> = { "security.sessionVersion": 1 };
  const assign = (map: Record<StudentAdminPermission, boolean>) => { Object.assign(set, { permissions: map, permissionsUpdatedAt: now, permissionsUpdatedBy: actor.id, permissionsUpdateReason: reason }); inc.permissionsVersion = 1; };
  switch (input.action) {
    case "approve":
      if (!active || !["pending", "rejected", "revoked"].includes(row.mainAdminApprovalStatus)) return fail("INVALID_STATE", "Only verified active accounts awaiting approval can be approved.", 409);
      Object.assign(set, { mainAdminApprovalStatus: "approved", mainAdminApprovedAt: now, mainAdminApprovedBy: actor.id, mainAdminReviewedAt: now, mainAdminReviewedBy: actor.id, mainAdminApprovalReason: reason });
      assign(permissions!); break;
    case "reject":
      if (row.mainAdminApprovalStatus !== "pending") return fail("INVALID_STATE", "Only pending approvals can be rejected.", 409);
      Object.assign(set, { mainAdminApprovalStatus: "rejected", mainAdminRejectedAt: now, mainAdminRejectedBy: actor.id, mainAdminReviewedAt: now, mainAdminReviewedBy: actor.id, mainAdminApprovalReason: reason }); assign(denied()); break;
    case "revoke":
      if (!approved) return fail("INVALID_STATE", "Only approved accounts can be revoked.", 409);
      Object.assign(set, { mainAdminApprovalStatus: "revoked", mainAdminRevokedAt: now, mainAdminRevokedBy: actor.id, mainAdminRevocationReason: reason, mainAdminReviewedAt: now, mainAdminReviewedBy: actor.id }); assign(denied()); break;
    case "suspend":
      if (!active) return fail("INVALID_STATE", "Only active accounts can be suspended.", 409);
      Object.assign(set, { registrationStatus: "suspended", isActive: false, suspendedAt: now, suspendedBy: actor.id, suspensionReason: reason }); assign(denied()); break;
    case "restore":
      if (!verified || row.registrationStatus !== "suspended") return fail("INVALID_STATE", "Only verified suspended accounts can be restored.", 409);
      Object.assign(set, { registrationStatus: "active", isActive: true, mainAdminApprovalStatus: "pending", mainAdminApprovedAt: null, mainAdminApprovedBy: "", mainAdminReviewedAt: now, mainAdminReviewedBy: actor.id, mainAdminApprovalReason: reason }); assign(denied()); break;
    case "update-permissions":
      if (!active || !approved) return fail("INVALID_STATE", "Active Main Admin-approved account required.", 409);
      assign(permissions!); break;
    case "revoke-sessions": break;
  }
  if ((await mainAdmin(request)).id !== actor.id) return fail("SESSION_CHANGED", "Session changed.", 401);
  const result = await model.updateOne({ _id: row._id, updatedAt: row.updatedAt, permissionsVersion: input.expectedPermissionsVersion, "security.sessionVersion": input.expectedSessionVersion }, { $set: set, $inc: inc, $push: { auditHistory: { $each: [{ action: input.action, performedBy: actor.id, performedByRole: "Super Admin", reason, createdAt: now }], $slice: -200 } } }, { runValidators: true, writeConcern: { w: "majority", j: true } }).exec();
  if (result.modifiedCount !== 1) return fail("VERSION_CONFLICT", "Administrator changed. Refresh before retrying.", 409);
  return { success: true, adminId: row.adminId, action: input.action, permissionsVersion: input.expectedPermissionsVersion + (inc.permissionsVersion ?? 0), sessionVersion: input.expectedSessionVersion + 1, sessionsRevoked: true, updatedAt: now.toISOString() };
}
