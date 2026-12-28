import "server-only";

import {
  STUDENT_ADMIN_PERMISSIONS,
  type StudentAdminPermission,
} from "@/models/StudentAdmin";

export const STUDENT_ADMIN_PERMISSION_KEYS: readonly StudentAdminPermission[] =
  Object.freeze([...new Set(STUDENT_ADMIN_PERMISSIONS)]);

const permissionKeys: ReadonlySet<string> = new Set(
  STUDENT_ADMIN_PERMISSION_KEYS,
);

export function isKnownStudentAdminPermission(
  value: unknown,
): value is StudentAdminPermission {
  return typeof value === "string" && permissionKeys.has(value);
}

export const STUDENT_ADMIN_OPERATION_PERMISSIONS = Object.freeze({
  dashboard: Object.freeze(["dashboard"] as const),
  applications: Object.freeze(["applications", "students", "payments", "reviewVerifiedPayments"] as const),
  internshipApproval: Object.freeze(["applications", "students", "internships", "payments", "reviewVerifiedPayments", "approveInternships"] as const),
  internshipRejection: Object.freeze(["applications", "students", "internships", "payments", "reviewVerifiedPayments", "rejectInternships"] as const),
  credentialGeneration: Object.freeze(["applications", "students", "internships", "payments", "reviewVerifiedPayments", "approveInternships", "generateDashboardCredentials"] as const),
  dashboardActivation: Object.freeze(["applications", "dashboard", "students", "internships", "payments", "reviewVerifiedPayments", "approveInternships", "generateDashboardCredentials", "activateStudentDashboard"] as const),
  dashboardSuspension: Object.freeze(["students", "suspendStudentDashboard"] as const),
  taskManagement: Object.freeze(["internships", "manageInternshipTasks"] as const),
  taskEvaluation: Object.freeze(["internships", "manageInternshipTasks", "evaluateInternshipTasks"] as const),
  assessmentManagement: Object.freeze(["internships", "manageInternshipAssessments"] as const),
  projectManagement: Object.freeze(["internships", "manageInternshipProjects"] as const),
  certificateView: Object.freeze(["certificates"] as const),
  certificateReview: Object.freeze(["certificates", "reviewCertificates"] as const),
  certificatePreview: Object.freeze(["certificates", "reviewCertificates"] as const),
  certificateDraft: Object.freeze(["certificates", "reviewCertificates"] as const),
  emailCenter: Object.freeze(["manageEmailCenter"] as const),

  internshipInvitation: Object.freeze([
    "sendInternshipInvitations",
  ] as const),

  planReview: Object.freeze([
    "applications",
    "students",
    "internships",
  ] as const),

  paymentReview: Object.freeze([
    "students",
    "payments",
    "reviewVerifiedPayments",
  ] as const),
} satisfies Record<string, readonly StudentAdminPermission[]>);

export type StudentAdminOperation = keyof typeof STUDENT_ADMIN_OPERATION_PERMISSIONS;

export type StudentAdminPermissionSnapshot = Readonly<
  Record<StudentAdminPermission, boolean>
>;

export const STUDENT_ADMIN_SUPPORTED_PLAN_CODES = Object.freeze([
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const);

export type StudentAdminSupportedPlanCode =
  (typeof STUDENT_ADMIN_SUPPORTED_PLAN_CODES)[number];

const supportedPlanCodes: ReadonlySet<string> = new Set(
  STUDENT_ADMIN_SUPPORTED_PLAN_CODES,
);

export function isSupportedStudentAdminPlanCode(
  value: unknown,
): value is StudentAdminSupportedPlanCode {
  return typeof value === "string" && supportedPlanCodes.has(value);
}

export function isKnownStudentAdminOperation(
  value: unknown,
): value is StudentAdminOperation {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(
      STUDENT_ADMIN_OPERATION_PERMISSIONS,
      value,
    )
  );
}

function isPermissionRecord(
  value: unknown,
): value is Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }

  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

function readOwnPermission(
  permissions: Record<string, unknown>,
  permission: StudentAdminPermission,
): boolean {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(permissions, permission);
  } catch {
    return false;
  }

  return (
    descriptor !== undefined &&
    Object.prototype.hasOwnProperty.call(descriptor, "value") &&
    descriptor.value === true
  );
}

export function createDeniedStudentAdminPermissions():
  StudentAdminPermissionSnapshot {
  const permissions = Object.create(null) as Record<
    StudentAdminPermission,
    boolean
  >;

  for (const permission of STUDENT_ADMIN_PERMISSION_KEYS) {
    permissions[permission] = false;
  }

  return Object.freeze(permissions);
}

export function normalizeStudentAdminPermissions(
  value: unknown,
): StudentAdminPermissionSnapshot {
  if (!isPermissionRecord(value)) {
    return createDeniedStudentAdminPermissions();
  }

  const permissions = Object.create(null) as Record<
    StudentAdminPermission,
    boolean
  >;

  for (const permission of STUDENT_ADMIN_PERMISSION_KEYS) {
    permissions[permission] = readOwnPermission(value, permission);
  }

  return Object.freeze(permissions);
}

export function isValidStudentAdminPermissionPayload(
  value: unknown,
): boolean {
  if (!isPermissionRecord(value)) {
    return false;
  }

  try {
  const keys = Reflect.ownKeys(value);

  if (
    keys.length === 0 ||
    keys.length > STUDENT_ADMIN_PERMISSION_KEYS.length
  ) {
    return false;
  }

  return keys.every((key) => {
    if (!isKnownStudentAdminPermission(key)) {
      return false;
    }

    const descriptor = Object.getOwnPropertyDescriptor(value, key);

    return (
      descriptor !== undefined &&
      Object.prototype.hasOwnProperty.call(descriptor, "value") &&
      typeof descriptor.value === "boolean"
    );
  });
  } catch {
    return false;
  }
}

export function hasStudentAdminPermission(
  permissions: unknown,
  permission: unknown,
): boolean {
  if (
    !isKnownStudentAdminPermission(permission) ||
    !isPermissionRecord(permissions)
  ) {
    return false;
  }

  return readOwnPermission(permissions, permission);
}

export function hasAllStudentAdminPermissions(
  permissions: unknown,
  requiredPermissions: readonly StudentAdminPermission[],
): boolean {
  if (
    !isPermissionRecord(permissions) ||
    !Array.isArray(requiredPermissions) ||
    requiredPermissions.length === 0 ||
    requiredPermissions.length > STUDENT_ADMIN_PERMISSION_KEYS.length
  ) {
    return false;
  }

  for (const permission of requiredPermissions) {
    if (
      !isKnownStudentAdminPermission(permission) ||
      !readOwnPermission(permissions, permission)
    ) {
      return false;
    }
  }

  return true;
}

export function hasAnyStudentAdminPermission(
  permissions: unknown,
  requiredPermissions: readonly StudentAdminPermission[],
): boolean {
  if (
    !isPermissionRecord(permissions) ||
    !Array.isArray(requiredPermissions) ||
    requiredPermissions.length === 0 ||
    requiredPermissions.length > STUDENT_ADMIN_PERMISSION_KEYS.length
  ) {
    return false;
  }

  for (const permission of requiredPermissions) {
    if (!isKnownStudentAdminPermission(permission)) {
      return false;
    }
  }

  return requiredPermissions.some((permission) =>
    readOwnPermission(permissions, permission),
  );
}

export function getStudentAdminOperationPermissions(
  operation: unknown,
): readonly StudentAdminPermission[] {
  if (!isKnownStudentAdminOperation(operation)) {
    return Object.freeze([]);
  }

  return STUDENT_ADMIN_OPERATION_PERMISSIONS[operation];
}

export function canPerformStudentAdminOperation(
  permissions: unknown,
  operation: unknown,
): boolean {
  if (!isKnownStudentAdminOperation(operation)) {
    return false;
  }

  return hasAllStudentAdminPermissions(
    permissions,
    STUDENT_ADMIN_OPERATION_PERMISSIONS[operation],
  );
}

export function canReviewStudentAdminPlan(
  permissions: unknown,
  planCode: unknown,
): boolean {
  return (
    isSupportedStudentAdminPlanCode(planCode) &&
    canPerformStudentAdminOperation(permissions, "planReview")
  );
}

export function canReviewStudentAdminPayment(
  permissions: unknown,
  planCode: unknown,
): boolean {
  return (
    isSupportedStudentAdminPlanCode(planCode) &&
    canPerformStudentAdminOperation(permissions, "paymentReview")
  );
}

export function intersectStudentAdminPermissions(
  assignedPermissions: unknown,
  authorizedPermissions: unknown,
): StudentAdminPermissionSnapshot {
  const assigned = normalizeStudentAdminPermissions(
    assignedPermissions,
  );

  const authorized = normalizeStudentAdminPermissions(
    authorizedPermissions,
  );

  const effective = Object.create(null) as Record<
    StudentAdminPermission,
    boolean
  >;

  for (const permission of STUDENT_ADMIN_PERMISSION_KEYS) {
    effective[permission] =
      assigned[permission] === true &&
      authorized[permission] === true;
  }

  return Object.freeze(effective);
}

export function getGrantedStudentAdminPermissions(
  permissions: unknown,
): readonly StudentAdminPermission[] {
  const normalized = normalizeStudentAdminPermissions(permissions);

  return Object.freeze(
    STUDENT_ADMIN_PERMISSION_KEYS.filter(
      (permission) => normalized[permission] === true,
    ),
  );
}

export function areStudentAdminPermissionsEqual(
  first: unknown,
  second: unknown,
): boolean {
  if (!isPermissionRecord(first) || !isPermissionRecord(second)) {
    return false;
  }

  return STUDENT_ADMIN_PERMISSION_KEYS.every(
    (permission) =>
      readOwnPermission(first, permission) ===
      readOwnPermission(second, permission),
  );
}
export function canPerformApprovedStudentAdminOperation(
  effectivePermissions: unknown,
  mainAdminApproved: unknown,
  operation: unknown,
): boolean {
  if (!isKnownStudentAdminOperation(operation)) return false;
  if (operation !== "dashboard" && mainAdminApproved !== true) return false;
  return canPerformStudentAdminOperation(effectivePermissions, operation);
}

export function getStudentAdminOperationCapabilities(
  effectivePermissions: unknown,
  mainAdminApproved: unknown,
): Readonly<Record<StudentAdminOperation, boolean>> {
  const capabilities = Object.create(null) as Record<StudentAdminOperation, boolean>;
  for (const operation of Object.keys(STUDENT_ADMIN_OPERATION_PERMISSIONS)) {
    if (isKnownStudentAdminOperation(operation)) {
      capabilities[operation] = canPerformApprovedStudentAdminOperation(
        effectivePermissions, mainAdminApproved, operation,
      );
    }
  }
  return Object.freeze(capabilities);
}
