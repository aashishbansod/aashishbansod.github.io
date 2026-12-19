import "server-only";

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import {
  authenticateStudentAdmin,
  serializeStudentAdminSession,
  createStudentAdminAuthErrorResponse,
  hasAuthenticatedStudentAdminPermission,
  StudentAdminAuthError,
  type AuthenticatedStudentAdmin,
} from "@/lib/student-admin-auth";

import {
  getStudentAdminModel,
  isStudentAdminSessionValid,
  hasStudentAdminMainApproval,
  hasStudentAdminPermission,
  type StudentAdminPermission,
} from "@/models/StudentAdmin";
import { STUDENT_ADMIN_AUTH_COOKIE_NAME, STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken, getVerifiedStudentCertificateFromToken } from "@/lib/auth";
import { STUDENT_INTERNSHIP_PLANS, STUDENT_FLOW_LIMITS } from "@/models/Student";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const SESSION_TYPE = "student-admin" as const;

const ADMIN_ROLE = "Student Operations Admin" as const;

const ALLOWED_METHODS = "GET, HEAD, OPTIONS";

const SECURITY_HEADERS = Object.freeze({
  "Cache-Control":
    "private, no-store, no-cache, max-age=0, must-revalidate",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  "Surrogate-Control": "no-store",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie, Origin, Sec-Fetch-Site",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Content-Security-Policy":
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
});

const PERMISSION_KEYS = [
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
] as const satisfies readonly StudentAdminPermission[];

const INTERNSHIP_PLANS = Object.freeze(Object.values(STUDENT_INTERNSHIP_PLANS).map(plan => Object.freeze({
  code: plan.code,
  planCode: plan.code,
  name: `${plan.name} Internship`,
  durationMonths: plan.months,
  durationDays: plan.days,
  amount: plan.amount,
  price: plan.amount,
  amountInPaise: plan.amountInPaise,
  priceInPaise: plan.amountInPaise,
  currency: "INR",
})));

const FLOW_LIMITS = Object.freeze({
  planSelectionHours: STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS / 3600000,
  planSelectionSeconds: STUDENT_FLOW_LIMITS.PLAN_SELECTION_MS / 1000,
  checkoutMinutes: STUDENT_FLOW_LIMITS.PAYMENT_CHECKOUT_MS / 60000,
  checkoutSeconds: STUDENT_FLOW_LIMITS.PAYMENT_CHECKOUT_MS / 1000,
  initialCredentialsDays: STUDENT_FLOW_LIMITS.INITIAL_CREDENTIALS_MS / 86400000,
  initialCredentialsHours: STUDENT_FLOW_LIMITS.INITIAL_CREDENTIALS_MS / 3600000,
  initialCredentialsSeconds: STUDENT_FLOW_LIMITS.INITIAL_CREDENTIALS_MS / 1000,
});

const SESSION_POLICY = Object.freeze({
  recommendedRefreshSeconds: 60,
  minimumRefreshSeconds: 15,
  retryAfterSeconds: 5,
  automaticSessionExtension: false,
  serverSideAuthorization: true,
  mainAdminPermissionEnforcement: true,
  temporaryFailureRequiresLogin: false,
});

const WORKFLOW_STAGES = Object.freeze([
  Object.freeze({
    code: "STUDENT_REGISTRATION",
    name: "Student registration",
    required: true,
    sequence: 1,
  }),
  Object.freeze({
    code: "MAIN_ADMIN_APPROVAL",
    name: "Main Admin approval",
    required: true,
    sequence: 2,
  }),
  Object.freeze({
    code: "ASSESSMENT_QUALIFICATION",
    name: "Assessment qualification",
    required: true,
    sequence: 3,
  }),
  Object.freeze({
    code: "INTERNSHIP_PLAN_SELECTION",
    name: "Internship plan selection",
    required: true,
    sequence: 4,
  }),
  Object.freeze({
    code: "VERIFIED_PAYMENT",
    name: "Verified internship payment",
    required: true,
    sequence: 5,
  }),
  Object.freeze({
    code: "OPERATIONS_APPROVAL",
    name: "Student Operations approval",
    required: true,
    sequence: 6,
  }),
  Object.freeze({
    code: "DASHBOARD_CREDENTIALS",
    name: "Student dashboard credentials",
    required: true,
    sequence: 7,
  }),
  Object.freeze({
    code: "DASHBOARD_ACTIVATION",
    name: "Student dashboard activation",
    required: true,
    sequence: 8,
  }),
  Object.freeze({
    code: "INTERNSHIP_LEARNING",
    name: "Internship learning and training",
    required: true,
    sequence: 9,
  }),
  Object.freeze({
    code: "INTERNSHIP_COMPLETION",
    name: "Internship completion",
    required: true,
    sequence: 10,
  }),
  Object.freeze({
    code: "CERTIFICATE_ELIGIBILITY_REVIEW",
    name: "Certificate eligibility review",
    required: true,
    sequence: 11,
  }),
  Object.freeze({
    code: "CERTIFICATE_FORM_SUBMISSION",
    name: "Certificate form submission",
    required: true,
    sequence: 12,
  }),
  Object.freeze({
    code: "CERTIFICATE_FORM_VERIFICATION",
    name: "Certificate form verification",
    required: true,
    sequence: 13,
  }),
  Object.freeze({
    code: "CERTIFICATE_ISSUANCE",
    name: "Certificate issuance",
    required: true,
    sequence: 14,
  }),
] as const);

type PermissionMap = Record<
  StudentAdminPermission,
  boolean
>;

function getResponseHeaders(
  requestId: string,
): Headers {
  const headers = new Headers(
    SECURITY_HEADERS,
  );

  headers.set(
    "X-Request-ID",
    requestId,
  );

  return headers;
}

function applyResponseHeaders(
  response: NextResponse,
  requestId: string,
): NextResponse {
  const headers =
    getResponseHeaders(requestId);

  headers.forEach(
    (value, name) => {
      response.headers.set(
        name,
        value,
      );
    },
  );

  return response;
}

function createJsonResponse(
  body: Record<string, unknown>,
  requestId: string,
  status = 200,
): NextResponse {
  return NextResponse.json(
    body,
    {
      status,
      headers:
        getResponseHeaders(requestId),
    },
  );
}

function normalizeString(
  value: unknown,
  maxLength = 254,
): string {
  if (typeof value !== "string") {
    return "";
  }

  const normalized = value.trim();

  if (
    normalized.length > maxLength ||
    /[\u0000-\u001F\u007F]/.test(
      normalized,
    )
  ) {
    return "";
  }

  return normalized;
}

function parseOrigin(
  value: unknown,
): string | null {
  const normalized =
    normalizeString(value, 2048);

  if (
    !normalized ||
    normalized === "null"
  ) {
    return null;
  }

  try {
    const url = new URL(normalized);

    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    ) {
      return null;
    }

    if (
      url.protocol === "https:"
    ) {
      return url.origin;
    }

    if (
      process.env.NODE_ENV !==
        "production" &&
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

function getTrustedOrigins(
  request: NextRequest,
): Set<string> {
  const origins =
    new Set<string>(["https://cncareers.me", "https://www.cncareers.me"]);

  const configuredOrigins = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ];

  for (
    const configuredOrigin of
    configuredOrigins
  ) {
    const origin =
      parseOrigin(configuredOrigin);

    if (origin) {
      origins.add(origin);
    }
  }

  if (
    process.env.NODE_ENV !==
    "production"
  ) {
    const developmentOrigin =
      parseOrigin(
        request.nextUrl.origin,
      );

    if (developmentOrigin) {
      origins.add(
        developmentOrigin,
      );
    }
  }

  return origins;
}

function assertRequestOrigin(
  request: NextRequest,
): void {
  const fetchSite =
    normalizeString(
      request.headers.get(
        "sec-fetch-site",
      ),
      50,
    ).toLowerCase();

  if (
    fetchSite === "cross-site" ||
    fetchSite === "same-site"
  ) {
    throw new StudentAdminAuthError(
      "INVALID_REQUEST_ORIGIN",
      "Cross-origin session requests are not permitted.",
      403,
    );
  }

  const originHeader =
    request.headers.get("origin");

  if (originHeader === null) {
    return;
  }

  const origin =
    parseOrigin(originHeader);

  if (
    !origin ||
    originHeader !== origin
  ) {
    throw new StudentAdminAuthError(
      "INVALID_REQUEST_ORIGIN",
      "Request origin is invalid.",
      403,
    );
  }

  const trustedOrigins =
    getTrustedOrigins(request);

  if (
    !trustedOrigins.has(origin)
  ) {
    throw new StudentAdminAuthError(
      "INVALID_REQUEST_ORIGIN",
      "Request origin is not authorized.",
      403,
    );
  }
}

function assertSupportedSession(
  request: NextRequest,
): void {
  const params =
    request.nextUrl.searchParams;

  const sessionTypes =
    params.getAll("sessionType");

  const modes =
    params.getAll("mode");

  if (
    sessionTypes.length > 1 ||
    modes.length > 1
  ) {
    throw new StudentAdminAuthError(
      "INVALID_SESSION",
      "Duplicate session selection parameters are not permitted.",
      400,
    );
  }

  const sessionType =
    sessionTypes.length === 1
      ? normalizeString(
          sessionTypes[0],
          50,
        ).toLowerCase()
      : null;

  const mode =
    modes.length === 1
      ? normalizeString(
          modes[0],
          50,
        ).toLowerCase()
      : null;

  if (
    (
      sessionType !== null &&
      sessionType !== SESSION_TYPE
    ) ||
    (
      mode !== null &&
      mode !== SESSION_TYPE
    )
  ) {
    throw new StudentAdminAuthError(
      "INVALID_SESSION",
      "This endpoint requires a Student Operations Admin session.",
      400,
    );
  }
}

function isCertificateSessionRequest(request: NextRequest): boolean {
  const types = request.nextUrl.searchParams.getAll("sessionType");
  const modes = request.nextUrl.searchParams.getAll("mode");
  const values = [...types, ...modes];
  return types.length <= 1 && modes.length <= 1 && values.length > 0 &&
    values.every(value => value.trim().toLowerCase() === "student-dashboard");
}

async function createCertificateSessionResponse(request: NextRequest, requestId: string): Promise<NextResponse> {
  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  const token = cookies.length === 1 ? cookies[0].value : "";
  const payload = token && token.length <= 8192 ? verifyAccessToken(token) : null;
  if (!payload || payload.role !== "student" || payload.sessionType !== "student-dashboard" ||
      !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) ||
      payload.exp <= payload.iat || payload.exp - payload.iat > 900 || payload.exp * 1000 <= Date.now()) {
    return createJsonResponse({ success: false, authenticated: false, requiresLogin: true, code: "INVALID_SESSION", requestId }, requestId, 401);
  }
  const verified = await getVerifiedStudentCertificateFromToken(token);
  const now = Date.now();
  if (!verified || payload.exp * 1000 <= now) {
    return createJsonResponse({ success: false, authenticated: false, requiresLogin: true, code: "INVALID_SESSION", requestId }, requestId, 401);
  }
  const user = { id: payload.sub, identifier: payload.identifier, role: "student", sessionType: "student-dashboard", certificateOnly: true, requiresPasswordChange: false };
  const session = { authenticated: true, valid: true, sessionType: "student-dashboard", certificateOnly: true, issuedAt: new Date(payload.iat * 1000).toISOString(), expiresAt: new Date(payload.exp * 1000).toISOString(), remainingSeconds: Math.floor((payload.exp * 1000 - now) / 1000), automaticExtension: false };
  const authorization = { authenticated: true, authorized: true, certificateOnly: true, dashboardAccess: false, operationalAccess: false, capabilities: { accessCertificates: true, accessDashboard: false } };
  const data = { user, session, authorization, certificateOnly: true, redirectTo: "/student/certificates", expiresAt: session.expiresAt };
  return createJsonResponse({ success: true, code: "SESSION_VERIFIED", authenticated: true, requiresLogin: false, sessionType: "student-dashboard", ...data, data, requestId, serverTime: new Date(now).toISOString() }, requestId);
}

function assertAuthenticatedAdministrator(
  administrator: AuthenticatedStudentAdmin,
  now: number,
): void {
  if (
    !administrator ||
    administrator.role !== "admin" ||
    administrator.adminRole !==
      ADMIN_ROLE ||
    administrator.sessionType !==
      SESSION_TYPE
  ) {
    throw new StudentAdminAuthError(
      "INVALID_SESSION",
      "A valid Student Operations Admin session is required.",
      401,
    );
  }

  const id = normalizeString(
    administrator.id,
    150,
  );

  const adminId = normalizeString(
    administrator.adminId,
    150,
  );

  const identifier =
    normalizeString(
      administrator.identifier,
    );

  if (
    !id ||
    !adminId ||
    !identifier
  ) {
    throw new StudentAdminAuthError(
      "INVALID_SESSION",
      "Administrator session identity is invalid.",
      401,
    );
  }

  if (
    !(administrator.issuedAt instanceof Date) ||
    !(administrator.expiresAt instanceof Date)
  ) {
    throw new StudentAdminAuthError(
      "INVALID_SESSION",
      "Session timestamps are invalid.",
      401,
    );
  }

  const issuedAt =
    administrator.issuedAt.getTime();

  const expiresAt =
    administrator.expiresAt.getTime();

  if (
    !Number.isFinite(issuedAt) ||
    !Number.isFinite(expiresAt) ||
    issuedAt <= 0 ||
    issuedAt > now ||
    expiresAt <= issuedAt
  ) {
    throw new StudentAdminAuthError(
      "INVALID_SESSION",
      "Session timestamps are invalid.",
      401,
    );
  }

  if (expiresAt <= now) {
    throw new StudentAdminAuthError(
      "SESSION_EXPIRED",
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  if (
    !Number.isSafeInteger(
      administrator.sessionVersion,
    ) ||
    administrator.sessionVersion < 0 ||
    !Number.isSafeInteger(
      administrator.permissionsVersion,
    ) ||
    administrator.permissionsVersion < 1
  ) {
    throw new StudentAdminAuthError(
      "INVALID_SESSION",
      "Session security versions are invalid.",
      401,
    );
  }
}

async function verifyCurrentAdministrator(request: NextRequest, administrator: AuthenticatedStudentAdmin) {
  const cookies = request.cookies.getAll(STUDENT_ADMIN_AUTH_COOKIE_NAME);
  const token = cookies.length === 1 ? cookies[0].value : "";
  const payload = token && token.length <= 8192 ? verifyAccessToken(token) : null;
  if (!payload || payload.role !== "admin" || payload.adminRole !== ADMIN_ROLE ||
      payload.sessionType !== SESSION_TYPE || payload.sub !== administrator.id ||
      !/^[a-f0-9]{24}$/i.test(payload.sub) || payload.sessionVersion !== administrator.sessionVersion ||
      payload.permissionsVersion !== administrator.permissionsVersion ||
      !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) ||
      payload.exp * 1000 <= Date.now()) {
    throw new StudentAdminAuthError("INVALID_SESSION", "A valid dedicated portal session is required.", 401);
  }
  const model = await getStudentAdminModel();
  const record = await model.findById(payload.sub).maxTimeMS(8000).lean().exec();
  if (!record || record.permissionsVersion !== administrator.permissionsVersion ||
      !isStudentAdminSessionValid(record, administrator.sessionVersion, new Date(payload.iat * 1000)) ||
      record.adminId !== administrator.adminId ||
      payload.identifier.trim().toLowerCase() !== administrator.identifier.trim().toLowerCase()) {
    throw new StudentAdminAuthError("INVALID_SESSION", "Your session is no longer valid.", 401);
  }
  const mainAdminApproved = hasStudentAdminMainApproval(record);
  if (mainAdminApproved !== administrator.mainAdminApproved || record.mainAdminApprovalStatus !== administrator.mainAdminApprovalStatus) {
    throw new StudentAdminAuthError("INVALID_SESSION", "Your authorization has changed. Please sign in again.", 401);
  }
  const permissions = Object.fromEntries(PERMISSION_KEYS.map(permission => [permission,
    hasStudentAdminPermission(record, permission) && hasAuthenticatedStudentAdminPermission(administrator, permission),
  ])) as PermissionMap;
  return permissions;
}

function hasPermissions(
  permissions: PermissionMap,
  requiredPermissions:
    readonly StudentAdminPermission[],
): boolean {
  return requiredPermissions.every(
    (permission) =>
      permissions[permission] === true,
  );
}

function getCapabilities(
  permissions: PermissionMap,
  mainAdminApproved: boolean,
) {
  const dashboardAllowed =
    permissions.dashboard === true;

  const operationalAccess =
    mainAdminApproved &&
    dashboardAllowed;

  const can = (
    ...requiredPermissions:
      StudentAdminPermission[]
  ): boolean =>
    operationalAccess &&
    hasPermissions(
      permissions,
      requiredPermissions,
    );

  const canReviewVerifiedPayments =
    can(
      "applications",
      "students",
      "payments",
      "reviewVerifiedPayments",
    );

  const canApproveInternships =
    canReviewVerifiedPayments &&
    can(
      "internships",
      "approveInternships",
    );

  const canRejectInternships =
    canReviewVerifiedPayments &&
    can(
      "internships",
      "rejectInternships",
    );

  const canGenerateDashboardCredentials =
    canApproveInternships &&
    can(
      "generateDashboardCredentials",
    );

  const canActivateStudentDashboard =
    canGenerateDashboardCredentials &&
    can(
      "activateStudentDashboard",
    );

  const canManageInternshipTasks =
    can(
      "internships",
      "manageInternshipTasks",
    );

  const canManageInternshipProjects =
    can(
      "internships",
      "manageInternshipProjects",
    );

  const canReviewCertificates =
    can(
      "certificates",
      "reviewCertificates",
    );

  return {
    accessDashboard:
      dashboardAllowed,

    accessStudents:
      can("students"),

    accessApplications:
      canReviewVerifiedPayments,

    accessRegistration:
      can("students"),

    accessInternships:
      can("internships"),

    accessPayments:
      can("payments"),

    accessAssessments:
      canManageInternshipTasks,

    accessTasks:
      canManageInternshipTasks,

    accessCoding:
      canManageInternshipTasks,

    accessProjects:
      canManageInternshipProjects,

    accessPlacement:
      canManageInternshipTasks,

    accessCertificates:
      canReviewCertificates,

    accessReports:
      can("reports"),

    accessSettings:
      can("settings"),

    reviewVerifiedPayments:
      canReviewVerifiedPayments,

    approveInternships:
      canApproveInternships,

    rejectInternships:
      canRejectInternships,

    generateDashboardCredentials:
      canGenerateDashboardCredentials,

    activateStudentDashboard:
      canActivateStudentDashboard,

    suspendStudentDashboard:
      can(
        "students",
        "suspendStudentDashboard",
      ),

    manageInternshipTasks:
      canManageInternshipTasks,

    manageInternshipProjects:
      canManageInternshipProjects,

    reviewCertificates:
      canReviewCertificates,

    viewAuditHistory:
      can("viewAuditHistory"),

    exportReports:
      can("reports"),
  };
}

type SessionCapabilities =
  ReturnType<typeof getCapabilities>;

function getPermissionSummary(
  permissions: PermissionMap,
) {
  const grantedPermissions =
    PERMISSION_KEYS.filter(
      (permission) =>
        permissions[permission] === true,
    );

  const restrictedPermissions =
    PERMISSION_KEYS.filter(
      (permission) =>
        permissions[permission] !== true,
    );

  return {
    total: PERMISSION_KEYS.length,
    granted: grantedPermissions.length,
    restricted:
      restrictedPermissions.length,
    grantedPermissions,
    restrictedPermissions,
  };
}

function getNavigation(
  capabilities: SessionCapabilities,
) {
  return [
    {
      key: "dashboard",
      label: "Dashboard",
      href: "/student-admin/dashboard",
      allowed:
        capabilities.accessDashboard,
    },
    {
      key: "students",
      label: "Students",
      href: "/student-admin/students",
      allowed:
        capabilities.accessStudents,
    },
    {
      key: "applications",
      label: "Applications",
      href: "/student-admin/applications",
      allowed:
        capabilities.accessApplications,
    },
    {
      key: "registration",
      label: "Registration",
      href: "/student-admin/register",
      allowed:
        capabilities.accessRegistration,
    },
    {
      key: "internships",
      label: "Internships",
      href: "/student-admin/internships",
      allowed:
        capabilities.accessInternships,
    },
    {
      key: "payments",
      label: "Payments",
      href: "/student-admin/payments",
      allowed:
        capabilities.accessPayments,
    },
    {
      key: "assessments",
      label: "Assessments",
      href: "/student-admin/assessments",
      allowed:
        capabilities.accessAssessments,
    },
    {
      key: "tasks",
      label: "Tasks",
      href: "/student-admin/tasks",
      allowed:
        capabilities.accessTasks,
    },
    {
      key: "coding",
      label: "Coding",
      href: "/student-admin/coding",
      allowed:
        capabilities.accessCoding,
    },
    {
      key: "projects",
      label: "Projects",
      href: "/student-admin/projects",
      allowed:
        capabilities.accessProjects,
    },
    {
      key: "placement",
      label: "Placement",
      href: "/student-admin/placement",
      allowed:
        capabilities.accessPlacement,
    },
    {
      key: "certificates",
      label: "Certificates",
      href: "/student-admin/certificates",
      allowed:
        capabilities.accessCertificates,
    },
    {
      key: "reports",
      label: "Reports",
      href: "/student-admin/reports",
      allowed:
        capabilities.accessReports,
    },
    {
      key: "settings",
      label: "Settings",
      href: "/student-admin/settings",
      allowed:
        capabilities.accessSettings,
    },
  ];
}

function getWorkflow(
  capabilities: SessionCapabilities,
  mainAdminApproved: boolean,
) {
  return {
    version: 2,

    mainAdminApprovalRequired:
      !mainAdminApproved,

    studentMainAdminApprovalRequired:
      true,

    assessmentQualificationRequired:
      true,

    verifiedPaymentRequired:
      true,

    studentOperationsApprovalRequired:
      true,

    permanentInternIdRequired:
      true,

    dashboardActivationRequired:
      true,

    canReviewVerifiedPayments:
      capabilities.reviewVerifiedPayments,

    canApproveInternships:
      capabilities.approveInternships,

    canRejectInternships:
      capabilities.rejectInternships,

    canGenerateDashboardCredentials:
      capabilities.generateDashboardCredentials,

    canActivateStudentDashboard:
      capabilities.activateStudentDashboard,

    canSuspendStudentDashboard:
      capabilities.suspendStudentDashboard,

    canManageInternshipTasks:
      capabilities.manageInternshipTasks,

    canManageInternshipProjects:
      capabilities.manageInternshipProjects,

    canReviewCertificates:
      capabilities.reviewCertificates,

    paymentPolicy: {
      provider: "razorpay",
      currency: "INR",
      serverVerificationRequired: true,
      authoritativePaymentLedgerRequired: true,
      clientPaymentConfirmationSufficient: false,
      reconciliationRequiredBeforeApproval: true,
      manualPaymentBypassAllowed: false,
    },

    credentialPolicy: {
      permanentInternId: true,
      initialValidityDays:
        FLOW_LIMITS.initialCredentialsDays,
      initialValidityHours:
        FLOW_LIMITS.initialCredentialsHours,
      verifiedPaymentRequired: true,
      operationsApprovalRequired: true,
      serverGeneratedCredentials: true,
    },

    trainingPolicy: {
      planBasedDuration: true,
      domainBasedLearning: true,
      dailyLearningTasks: true,
      attendanceTracking: true,
      weeklyAssessmentDay: "SATURDAY",
      codingPractice: true,
      projectReview: true,
      timeZone: "Asia/Kolkata",
    },

    certificatePolicy: {
      internshipCompletionRequired: true,
      requiredProgressPercentage: 100,
      verifiedPaymentRequired: true,
      operationsApprovalRequired: true,
      eligibilityReviewRequired: true,
      studentFormVerificationRequired: true,
      serverSideEligibilityValidation: true,
    },

    metadataOnly: true,

    stages: WORKFLOW_STAGES,

    plans: INTERNSHIP_PLANS,

    flowLimits: FLOW_LIMITS,
  };
}

function getSessionInformation(
  administrator: AuthenticatedStudentAdmin,
  now: number,
) {
  const issuedAt =
    administrator.issuedAt.getTime();

  const expiresAt =
    administrator.expiresAt.getTime();

  const remainingMilliseconds =
    Math.max(
      0,
      expiresAt - now,
    );

  const remainingSeconds =
    Math.floor(
      remainingMilliseconds / 1000,
    );

  const sessionAgeSeconds =
    Math.max(
      0,
      Math.floor(
        (now - issuedAt) / 1000,
      ),
    );

  return {
    authenticated: true,
    valid: true,

    sessionType: SESSION_TYPE,

    issuedAt:
      administrator.issuedAt.toISOString(),

    expiresAt:
      administrator.expiresAt.toISOString(),

    verifiedAt:
      new Date(now).toISOString(),

    remainingSeconds,

    sessionAgeSeconds,

    expiringSoon:
      remainingMilliseconds <= 300000,

    sessionVersion:
      administrator.sessionVersion,

    permissionsVersion:
      administrator.permissionsVersion,

    requiresLogin: false,

    refreshRequired: false,

    automaticExtension: false,

    recommendedRefreshSeconds:
      SESSION_POLICY.recommendedRefreshSeconds,
  };
}

function createSessionPayload(
  administrator: AuthenticatedStudentAdmin,
  requestId: string,
  permissions: PermissionMap,
) {
  const now = Date.now();

  assertAuthenticatedAdministrator(
    administrator,
    now,
  );

  const mainAdminApproved =
    administrator.mainAdminApproved === true;


  const dashboardAllowed =
    permissions.dashboard === true;

  if (!dashboardAllowed) {
    throw new StudentAdminAuthError(
      "PERMISSION_DENIED",
      "Main Admin has restricted dashboard access.",
      403,
    );
  }

  const operationalAccess =
    mainAdminApproved &&
    dashboardAllowed;

  const capabilities =
    getCapabilities(
      permissions,
      mainAdminApproved,
    );

  const permissionSummary =
    getPermissionSummary(
      permissions,
    );

  const sessionInformation =
    getSessionInformation(
      administrator,
      now,
    );

  const serializedAdministrator =
    serializeStudentAdminSession(
      administrator,
    );

  const user = {
    ...serializedAdministrator,

    id: administrator.id,

    userId: administrator.id,

    adminId: administrator.adminId,

    identifier:
      administrator.identifier,

    userType: "admin" as const,

    role: ADMIN_ROLE,

    authRole: "admin" as const,

    adminRole: ADMIN_ROLE,

    authenticationMode:
      SESSION_TYPE,

    sessionType:
      SESSION_TYPE,

    isActive: true,

    isEmailVerified: true,

    registrationStatus:
      "active" as const,

    mainAdminApproved,

    mainAdminApprovalStatus:
      administrator.mainAdminApprovalStatus,

    permissionsVersion:
      administrator.permissionsVersion,

    permissions,

    effectivePermissions:
      permissions,

    permissionSummary,

    capabilities,

    issuedAt:
      sessionInformation.issuedAt,

    expiresAt:
      sessionInformation.expiresAt,
  };

  const authorization = {
    authenticated: true,

    authorized:
      dashboardAllowed,

    dashboardAccess:
      dashboardAllowed,

    mainAdminApproved,

    approvalStatus:
      administrator.mainAdminApprovalStatus,

    operationalAccess,

    restricted:
      !operationalAccess,

    permissionsVersion:
      administrator.permissionsVersion,

    permissions,

    effectivePermissions:
      permissions,

    permissionSummary,

    capabilities,
  };

  const workflow =
    getWorkflow(
      capabilities,
      mainAdminApproved,
    );

  const navigation =
    getNavigation(
      capabilities,
    );

  const serverTime =
    new Date(now).toISOString();

  const message =
    operationalAccess
      ? "Student Operations session verified successfully."
      : "Session verified. Main Admin approval is required for operational access.";

  return {
    success: true,

    code: "SESSION_VERIFIED",

    message,

    authenticated: true,

    requiresLogin: false,

    retryable: false,

    sessionType:
      SESSION_TYPE,

    mainAdminApproved,

    mainAdminApprovalStatus:
      administrator.mainAdminApprovalStatus,

    user,

    administrator: user,

    viewer: user,

    session:
      sessionInformation,

    authorization,

    permissions,

    effectivePermissions:
      permissions,

    permissionSummary,

    capabilities,

    permissionsVersion:
      administrator.permissionsVersion,

    expiresAt:
      sessionInformation.expiresAt,

    serverTime,

    requestId,

    data: {
      user,

      administrator: user,

      viewer: user,

      session:
        sessionInformation,

      authorization,

      permissions,

      effectivePermissions:
        permissions,

      permissionSummary,

      capabilities,

      mainAdminApproved,

      mainAdminApprovalStatus:
        administrator.mainAdminApprovalStatus,

      permissionsVersion:
        administrator.permissionsVersion,

      issuedAt:
        sessionInformation.issuedAt,

      expiresAt:
        sessionInformation.expiresAt,

      navigation,

      workflow,

      internshipPlans:
        INTERNSHIP_PLANS,

      flowLimits:
        FLOW_LIMITS,

      sessionPolicy:
        SESSION_POLICY,

      generatedAt:
        serverTime,

      serverTime,
    },
  };
}

function createMethodNotAllowedResponse():
  NextResponse {
  const requestId =
    randomUUID();

  const headers =
    getResponseHeaders(
      requestId,
    );

  headers.set(
    "Allow",
    ALLOWED_METHODS,
  );

  return NextResponse.json(
    {
      success: false,

      code:
        "METHOD_NOT_ALLOWED",

      message:
        "This endpoint is read-only.",

      requiresLogin: false,

      retryable: false,

      requestId,

      serverTime:
        new Date().toISOString(),
    },
    {
      status: 405,
      headers,
    },
  );
}

function createSessionErrorResponse(
  error: unknown,
  requestId: string,
): NextResponse {
  const response =
    createStudentAdminAuthErrorResponse(
      error,
      requestId,
    );

  if (
    response.status >= 500 &&
    !response.headers.has(
      "Retry-After",
    )
  ) {
    response.headers.set(
      "Retry-After",
      String(
        SESSION_POLICY.retryAfterSeconds,
      ),
    );
  }

  return applyResponseHeaders(
    response,
    requestId,
  );
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId =
    randomUUID();

  try {
    assertRequestOrigin(
      request,
    );

    if (isCertificateSessionRequest(request)) return await createCertificateSessionResponse(request, requestId);

    assertSupportedSession(
      request,
    );

    const administrator =
      await authenticateStudentAdmin(
        request,
        {
          permission: "dashboard",
          requireAllPermissions: true,
          requireMainAdminApproval: false,
        },
      );

    const permissions = await verifyCurrentAdministrator(request, administrator);
    const payload =
      createSessionPayload(
        administrator,
        requestId,
        permissions,
      );

    if (
      administrator.expiresAt.getTime() <=
      Date.now()
    ) {
      throw new StudentAdminAuthError(
        "SESSION_EXPIRED",
        "Your session has expired. Please sign in again.",
        401,
      );
    }

    return createJsonResponse(
      payload,
      requestId,
      200,
    );
  } catch (error: unknown) {
    return createSessionErrorResponse(
      error,
      requestId,
    );
  }
}

export async function HEAD(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId =
    randomUUID();

  try {
    assertRequestOrigin(
      request,
    );

    if (isCertificateSessionRequest(request)) {
      const response = await createCertificateSessionResponse(request, requestId);
      return new NextResponse(null, { status: response.status, headers: response.headers });
    }

    assertSupportedSession(
      request,
    );

    const administrator =
      await authenticateStudentAdmin(
        request,
        {
          permission: "dashboard",
          requireAllPermissions: true,
          requireMainAdminApproval: false,
        },
      );

    assertAuthenticatedAdministrator(
      administrator,
      Date.now(),
    );

    const permissions = await verifyCurrentAdministrator(request, administrator);
    if (administrator.expiresAt.getTime() <= Date.now()) {
      throw new StudentAdminAuthError("SESSION_EXPIRED", "Your session has expired. Please sign in again.", 401);
    }
    if (!permissions.dashboard) {
      throw new StudentAdminAuthError(
        "PERMISSION_DENIED",
        "Main Admin has restricted dashboard access.",
        403,
      );
    }

    return new NextResponse(
      null,
      {
        status: 200,
        headers:
          getResponseHeaders(
            requestId,
          ),
      },
    );
  } catch (error: unknown) {
    const response =
      createSessionErrorResponse(
        error,
        requestId,
      );

    return new NextResponse(
      null,
      {
        status: response.status,
        headers: response.headers,
      },
    );
  }
}

export async function OPTIONS():
  Promise<NextResponse> {
  const requestId =
    randomUUID();

  const headers =
    getResponseHeaders(
      requestId,
    );

  headers.set(
    "Allow",
    ALLOWED_METHODS,
  );

  return new NextResponse(
    null,
    {
      status: 204,
      headers,
    },
  );
}

export async function POST():
  Promise<NextResponse> {
  return createMethodNotAllowedResponse();
}

export async function PUT():
  Promise<NextResponse> {
  return createMethodNotAllowedResponse();
}

export async function PATCH():
  Promise<NextResponse> {
  return createMethodNotAllowedResponse();
}

export async function DELETE():
  Promise<NextResponse> {
  return createMethodNotAllowedResponse();
}