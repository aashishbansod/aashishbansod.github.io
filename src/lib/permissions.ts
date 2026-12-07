import "server-only";
import { STUDENT_ADMIN_PERMISSIONS, type StudentAdminPermission } from "@/models/StudentAdmin";

export const STUDENT_ADMIN_PERMISSION_KEYS = Object.freeze([...STUDENT_ADMIN_PERMISSIONS]);

const permissionKeys: ReadonlySet<string> = new Set(STUDENT_ADMIN_PERMISSION_KEYS);

export function isKnownStudentAdminPermission(value: unknown): value is StudentAdminPermission {
  return typeof value === "string" && permissionKeys.has(value);
}

export const STUDENT_ADMIN_OPERATION_PERMISSIONS = Object.freeze({
  emailCenter: Object.freeze(["manageEmailCenter"] as const),
  internshipInvitation: Object.freeze(["sendInternshipInvitations"] as const),
  planReview: Object.freeze(["applications", "students", "internships"] as const),
  paymentReview: Object.freeze(["students", "payments", "reviewVerifiedPayments"] as const),
} satisfies Record<string, readonly StudentAdminPermission[]>);
