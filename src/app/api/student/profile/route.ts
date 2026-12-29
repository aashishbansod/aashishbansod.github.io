import "server-only";
import { getStudentOperationsModel, isStudentOperationsSessionValid } from "@/models/StudentOperations";
import { getVerifiedStudentProgress, type VerifiedStudentProgress } from "@/services/student-progress.service";
import getCertificateModel, { CERTIFICATE_VALIDATION_SELECT, canAccessCertificateWithLiveProgress, serializeStudentCertificate } from "@/models/Certificate";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import { normalizeStudentTaskDomain } from "@/models/StudentTask";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isValidObjectId } from "mongoose";
import { randomUUID } from "node:crypto";
import connectDB from "@/lib/db";
import StudentModel, { canStudentAccessInitialPortal, canStudentAccessDashboard, canStudentSelectInternshipPlan, canStudentStartCheckout, canStudentReplaceInternshipPlan, canStudentUseCheckout, getStudentSelectionDeadline, isStudentEnrollmentExpired, hasStudentMainAdminApproval, hasStudentPassedAssessment, hasStudentVerifiedPayment } from "@/models/Student";
import Application, { INTERNSHIP_PLAN_PRICES, INTERNSHIP_PLAN_PRICES_IN_PAISE } from "@/models/Application";
import getAssessmentAttemptModel, { hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import Payment, {
  hasVerifiedPaymentEvidence,
  hasPaymentSelectionIdentity,
} from "@/models/Payment";
import {
  STUDENT_AUTH_COOKIE_NAME,
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  verifyAccessToken,
  getVerifiedApplicantFromToken,
  getVerifiedApplicantStatusFromToken,
  getVerifiedStudentDashboardFromToken,
} from "@/lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
type SafeRecord = Record<string, unknown>;
type PlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";
const DAY_MS = 86_400_000;
const MAX_BODY_BYTES = 16 * 1024;
const TIME_ZONE = "Asia/Kolkata";
const PLAN_CONFIG = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    name: "1 Month",
    durationDays: 30,
    durationMonths: 1,
    amount: INTERNSHIP_PLAN_PRICES.ONE_MONTH,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.ONE_MONTH,
    currency: "INR",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationDays: 90,
    durationMonths: 3,
    amount: INTERNSHIP_PLAN_PRICES.THREE_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.THREE_MONTHS,
    currency: "INR",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationDays: 180,
    durationMonths: 6,
    amount: INTERNSHIP_PLAN_PRICES.SIX_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.SIX_MONTHS,
    currency: "INR",
  },
} as const;
const UPDATE_LIMITS: Record<string, number> = {
  phone: 20,
  collegeName: 200,
  university: 200,
  course: 120,
  branchStream: 120,
  year: 50,
  semester: 50,
  cgpa: 20,
  linkedinUrl: 500,
  githubUrl: 500,
  portfolioUrl: 500,
  address: 500,
  city: 100,
  state: 100,
  pincode: 10,
};
const STRING_FIELDS = [
  "studentId",
  "applicantId",
  "applicationDomain",
  "selectionAssessmentDomain",
  "applicationId",
  "fullName",
  "email",
  "phone",
  "collegeName",
  "university",
  "course",
  "branchStream",
  "year",
  "semester",
  "cgpa",
  "address",
  "city",
  "state",
  "pincode",
  "linkedinUrl",
  "githubUrl",
  "portfolioUrl",
  "internshipId",
  "internshipTrack",
  "selectedInternshipDomain",
  "internshipDomain",
  "assessmentDomain",
  "selectedDomain",
  "domain",
  "internshipPlan",
  "internshipPlanCode",
  "selectedDuration",
  "startPreference",
  "dashboardStudentId",
  "internId",
  "permanentInternId",
  "certificateId",
  "paymentId",
  "paymentAttemptGroupId",
  "razorpayOrderId",
  "razorpayPaymentId",
  "paymentCurrency",
  "paymentVerificationSource",
  "paymentGatewayOrderStatus",
  "paymentGatewayPaymentStatus",
  "checkoutLifecycleStatus",
  "checkoutCloseReason",
  "lastAttendanceDate",
  "todayAttendanceStatus",
] as const;
const DATE_FIELDS = [
  "dateOfBirth",
  "checkoutClosedAt",
  "checkoutGatewayCheckedAt",
  "checkoutRetryAuthorizedAt",
  "internshipPlanChangedAt",
  "initialCredentialsRevokedAt",
  "razorpayCheckoutCreatedAt",
  "razorpayCheckoutExpiresAt",
  "paymentRefundedAt",
  "credentialsExpiresAt",
  "submittedAt",
  "approvedAt",
  "adminApprovedAt",
  "assessmentStartedAt",
  "assessmentSubmittedAt",
  "assessmentEvaluatedAt",
  "resultDeclaredAt",
  "resultVisibleAt",
  "internshipSelectionAt",
  "internshipSelectionWindowStartedAt",
  "internshipSelectionDeadlineAt",
  "internshipSelectionExpiredAt",
  "internshipStartedAt",
  "internshipEndsAt",
  "internshipCompletedAt",
  "internshipExpiredAt",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "studentOpsApprovedAt",
  "dashboardActivatedAt",
  "dashboardCredentialsExpiresAt",
  "credentialsGeneratedAt",
  "lastLoginAt",
  "dashboardLastLoginAt",
  "lastAttendanceMarkedAt",
  "journeyStartedAt",
  "journeyExpiresAt",
  "certificateGeneratedAt",
  "createdAt",
  "updatedAt",
] as const;
const NUMBER_FIELDS = [
  "flowVersion",
  "assessmentScore",
  "checkoutRevision",
  "internshipPlanRevision",
  "checkoutRetryAuthorizedRevision",
  "assessmentPassingScore",
  "internshipDurationDays",
  "internshipDurationMonths",
  "paymentAmount",
  "paymentRefundAmount",
  "totalRefundedAmount",
  "currentLearningDay",
  "completedLearningDays",
  "totalTasksAssigned",
  "totalTasksSubmitted",
  "totalTasksApproved",
  "attendanceDaysPresent",
  "attendanceDaysAbsent",
  "totalCodingProblemsApproved",
  "totalCodingProblemsAssigned",
  "totalRequiredWeeklyAssessments",
  "totalPassedWeeklyAssessments",
] as const;
const PERCENTAGE_FIELDS = [
  "learningProgressPercentage",
  "overallProgressPercentage",
  "taskCompletionPercentage",
  "attendancePercentage",
  "projectCompletionPercentage",
] as const;
const STATUS_FIELDS = [
  "applicationStatus",
  "adminApprovalStatus",
  "assessmentStatus",
  "resultStatus",
  "internshipStatus",
  "studentOpsApprovalStatus",
  "studentOpsStatus",
  "dashboardStatus",
  "learningStatus",
  "projectStatus",
  "certificateStatus",
  "weeklyAssessmentStatus",
  "paymentStatus",
] as const;
const BOOLEAN_FIELDS = [
  "emailVerified",
  "internshipEligible",
  "internshipApplicationAllowed",
  "internshipSelectionWindowExpired",
  "dashboardLoginEnabled",
  "dashboardAccountLocked",
  "dashboardMustChangePassword",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsEmailSent",
  "dashboardCertificateUnlocked",
  "credentialsGenerated",
  "loginEnabled",
  "accountLocked",
  "journeyExpired",
  "paymentReconciliationRequired",
] as const;
const PROFILE_PROJECTION = [
  "_id",
  ...STRING_FIELDS,
  ...DATE_FIELDS,
  ...NUMBER_FIELDS,
  ...PERCENTAGE_FIELDS,
  ...STATUS_FIELDS,
  ...BOOLEAN_FIELDS,
  "emailVerifiedAt",
  "studentOpsApprovedBy",
  "adminApprovedBy",
  "dashboardDeactivatedAt",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsEmailSentAt",
  "dashboardPasswordChangedAt",
  "operationsSyncStatus",
  "selectionAssessmentId",
  "selectionAttemptId",
  "applicantSessionVersion",
  "enrollmentId",
  "enrolledDomain",
  "dashboardSessionVersion",
  "lockedUntil",
  "dashboardLockedUntil",
  "isActive",
  "sessionVersion",
  "tokenVersion",
  "passwordChangedAt",
  "attendance",
  "todayAttendance",
  "progress",
  "coding",
  "weeklyAssessments",
  "project",
  "certificate",
  "todayTasks",
  "permissions",
  "capabilities",
].join(" ");
class ProfileError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(
    status: number,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "ProfileError";
    this.status = status;
    this.code = code;
  }
}
function asRecord(value: unknown): SafeRecord {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? (value as SafeRecord)
    : {};
}
function stringValue(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}
function firstString(...values: unknown[]): string {
  for (const value of values) {
    const result = stringValue(value);
    if (result) {
      return result;
    }
  }
  return "";
}
function resolveVerifiedSelectionDomain(student: SafeRecord): string {
  const applicationDomain = stringValue(student.applicationDomain);
  const assessmentDomain = stringValue(student.selectionAssessmentDomain);
  const domain = normalizeAssessmentDomain(applicationDomain || assessmentDomain);
  if (!domain) return "";
  if (student.flowVersion === 2) {
    const beforeAttempt = student.assessmentStatus === "not-started" && student.resultStatus === "pending" &&
      !student.selectionAttemptId && !student.selectionAssessmentId && student.paymentStatus === "unpaid" &&
      !student.internshipSelectionAt && normalizeAssessmentDomain(stringValue(student.internshipTrack)) === domain;
    if (!assessmentDomain && !beforeAttempt) return "";
    for (const value of [applicationDomain, assessmentDomain, stringValue(student.internshipTrack)]) {
      if (value && normalizeAssessmentDomain(value) !== domain) return "";
    }
  }
  return domain;
}
function statusValue(value: unknown): string {
  return stringValue(value)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}
function numberValue(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }
  if (
    typeof value === "string" &&
    value.trim() === ""
  ) {
    return null;
  }
  const result = Number(value);
  return Number.isFinite(result) && result >= 0
    ? result
    : null;
}
function integerValue(value: unknown): number | null {
  const result = numberValue(value);
  return result !== null &&
    Number.isSafeInteger(result)
    ? result
    : null;
}
function percentageValue(value: unknown): number | null {
  const result = numberValue(value);
  return result !== null && result <= 100
    ? result
    : null;
}
function dateValue(value: unknown): string | null {
  if (
    !(value instanceof Date) &&
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }
  if (value === "") {
    return null;
  }
  const result =
    value instanceof Date
      ? value
      : new Date(value);
  return Number.isFinite(result.getTime())
    ? result.toISOString()
    : null;
}
function timestamp(value: unknown): number | null {
  const date = dateValue(value);
  return date === null
    ? null
    : Date.parse(date);
}
function istDate(value: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const year = parts.find(
    (part) => part.type === "year",
  )?.value;
  const month = parts.find(
    (part) => part.type === "month",
  )?.value;
  const day = parts.find(
    (part) => part.type === "day",
  )?.value;
  return `${year}-${month}-${day}`;
}
function normalizePlanCode(
  value: unknown,
): PlanCode | null {
  const normalized = stringValue(value)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  const aliases: Record<string, PlanCode> = {
    ONE_MONTH: "ONE_MONTH",
    "1_MONTH": "ONE_MONTH",
    "1_MONTHS": "ONE_MONTH",
    "30_DAYS": "ONE_MONTH",
    THREE_MONTHS: "THREE_MONTHS",
    THREE_MONTH: "THREE_MONTHS",
    "3_MONTH": "THREE_MONTHS",
    "3_MONTHS": "THREE_MONTHS",
    "90_DAYS": "THREE_MONTHS",
    SIX_MONTHS: "SIX_MONTHS",
    SIX_MONTH: "SIX_MONTHS",
    "6_MONTH": "SIX_MONTHS",
    "6_MONTHS": "SIX_MONTHS",
    "180_DAYS": "SIX_MONTHS",
  };
  return Object.prototype.hasOwnProperty.call(
    aliases,
    normalized,
  )
    ? aliases[normalized]
    : null;
}
function resolvePlan(student: SafeRecord) {
  const values = [
    student.internshipPlanCode,
    student.internshipPlan,
    student.selectedDuration,
  ].filter((value) => stringValue(value));
  const codes = values
    .map(normalizePlanCode)
    .filter(
      (value): value is PlanCode =>
        value !== null,
    );
  const unique = [...new Set(codes)];
  if (
    unique.length !== 1 || codes.length !== values.length ||
    (
      stringValue(student.internshipPlanCode) &&
      !normalizePlanCode(student.internshipPlanCode)
    )
  ) {
    return null;
  }
  return PLAN_CONFIG[unique[0]];
}
function normalizeAssessmentStatus(
  value: unknown,
): string {
  const status = statusValue(value);
  if (status === "active") {
    return "in-progress";
  }
  return [
    "not-started",
    "scheduled",
    "in-progress",
    "submitted",
    "evaluated",
    "passed",
    "failed",
  ].includes(status)
    ? status
    : "not-started";
}
function normalizeInternshipStatus(
  value: unknown,
): string {
  const status = statusValue(value);
  return [
    "locked",
    "available",
    "selected",
    "payment-pending",
    "payment-completed",
    "approved",
    "active",
    "completed",
    "expired",
    "suspended",
    "cancelled",
    "terminated",
    "rejected",
    "upcoming",
  ].includes(status)
    ? status
    : "locked";
}
function normalizePaymentStatus(
  value: unknown,
): string {
  const status = statusValue(value);
  if (status === "success") {
    return "paid";
  }
  return [
    "paid",
    "pending",
    "failed",
    "refunded",
    "expired",
    "unpaid",
  ].includes(status)
    ? status
    : "pending";
}
function isLocked(
  locked: unknown,
  until: unknown,
  now: number,
): boolean {
  const expiry = timestamp(until);
  return locked === true || (until != null && (expiry === null || expiry > now));
}
function response(
  payload: SafeRecord,
  status = 200,
  requestId: string = randomUUID(),
  extraHeaders: Record<string, string> = {},
) {
  return NextResponse.json(
    {
      ...payload,
      requestId,
    },
    {
      status,
      headers: {
        "Cache-Control":
          "private, no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
        Expires: "0",
        Vary: "Cookie, Origin, Sec-Fetch-Site",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Request-Id": requestId,
        ...extraHeaders,
      },
    },
  );
}
function errorResponse(
  error: unknown,
  requestId: string,
) {
  if (error instanceof ProfileError) {
    return response(
      {
        success: false,
        code: error.code,
        message: error.message,
        requiresLogin: error.status === 401,
      },
      error.status,
      requestId,
    );
  }
  const source = asRecord(error);
  if (
    source.name === "ValidationError" ||
    source.name === "CastError"
  ) {
    return response(
      {
        success: false,
        code: "VALIDATION_ERROR",
        message: "One or more profile fields are invalid.",
      },
      400,
      requestId,
    );
  }
  if (source.code === 11000) {
    return response(
      {
        success: false,
        code: "PROFILE_CONFLICT",
        message: "The submitted information conflicts with an existing record.",
      },
      409,
      requestId,
    );
  }
  console.error("[Student Profile]", {
    requestId,
    errorName:
      error instanceof Error
        ? error.name
        : "UnknownError",
  });
  return response(
    {
      success: false,
      code: "PROFILE_SERVICE_UNAVAILABLE",
      message: "Your student workspace could not be synchronized. Please try again.",
      retryable: true,
    },
    503,
    requestId,
    {
      "Retry-After": "5",
    },
  );
}
function assertRequestOrigin(
  request: Request,
  mutation: boolean,
): void {
  const fetchSite = request.headers.get(
    "sec-fetch-site",
  );
  if (
    fetchSite === "cross-site" ||
    fetchSite === "same-site"
  ) {
    throw new ProfileError(
      403,
      "INVALID_ORIGIN",
      "Request origin could not be verified.",
    );
  }
  const origin = request.headers.get("origin");
  if (!origin) {
    if (mutation) {
      throw new ProfileError(
        403,
        "INVALID_ORIGIN",
        "A verified request origin is required.",
      );
    }
    return;
  }
  const allowedOrigins = new Set<string>(["https://cncareers.me", "https://www.cncareers.me"]);
  for (const value of [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ]) {
    if (!value) {
      continue;
    }
    try {
      const url = new URL(value);
      if (
        url.protocol === "https:" ||
        (
          process.env.NODE_ENV !== "production" &&
          url.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(
            url.hostname,
          )
        )
      ) {
        allowedOrigins.add(url.origin);
      }
    } catch {
      continue;
    }
  }
  if (process.env.NODE_ENV !== "production") {
    const url = new URL(request.url);
    if (
      ["localhost", "127.0.0.1"].includes(
        url.hostname,
      )
    ) {
      allowedOrigins.add(url.origin);
    }
  }
  if (!allowedOrigins.has(origin)) {
    throw new ProfileError(
      403,
      "INVALID_ORIGIN",
      "Request origin could not be verified.",
    );
  }
}
async function authenticateStudent(readOnly = false) {
  const cookieStore = await cookies();
  const dashboardToken = cookieStore.get(STUDENT_DASHBOARD_AUTH_COOKIE_NAME)?.value;
  const initialToken = cookieStore.get(STUDENT_AUTH_COOKIE_NAME)?.value;
  if (cookieStore.getAll(STUDENT_AUTH_COOKIE_NAME).length > 1 || cookieStore.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME).length > 1 || (dashboardToken && initialToken)) throw new ProfileError(401, "AMBIGUOUS_SESSION", "Please sign out and sign in to the correct portal.");
  const token = dashboardToken || initialToken;
  if (!token) {
    throw new ProfileError(
      401,
      "UNAUTHORIZED",
      "Please sign in to your student account.",
    );
  }
  let payload: ReturnType<typeof verifyAccessToken>;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw new ProfileError(
      401,
      "INVALID_SESSION",
      "Your session is no longer valid.",
    );
  }
  if (
    !payload ||
    payload.role !== "student" ||
    !payload.userId ||
    !isValidObjectId(payload.userId) ||
    !/^[a-f0-9]{24}$/i.test(payload.userId) ||
    payload.sessionType !== (dashboardToken ? "student-dashboard" : "student")
  ) {
    throw new ProfileError(
      401,
      "INVALID_SESSION",
      "Your student session is no longer valid.",
    );
  }
  const verified = dashboardToken ? await getVerifiedStudentDashboardFromToken(token) : await (readOnly ? getVerifiedApplicantStatusFromToken(token) : getVerifiedApplicantFromToken(token));
  if (!verified || verified.id !== payload.userId) throw new ProfileError(401, "INVALID_SESSION", "Please sign in again.");
  return {
    userId: payload.userId,
    claims: asRecord(payload),
    dashboard: payload.sessionType === "student-dashboard",
    readOnly,
  };
}
type StudentAuthentication = Awaited<
  ReturnType<typeof authenticateStudent>
 >;
function assertStudentAccess(
  student: SafeRecord,
  auth: StudentAuthentication,
  now: number,
): void {
  if (String(student._id ?? "") !== auth.userId) {
    throw new ProfileError(
      403,
      "IDENTITY_MISMATCH",
      "Student identity could not be verified.",
    );
  }
  if (
    (!auth.dashboard && student.loginEnabled !== true) ||
    student.isActive !== true
  ) {
    throw new ProfileError(
      403,
      "LOGIN_DISABLED",
      auth.dashboard ? "Your internship account is currently disabled." : "Your applicant account is currently disabled. Contact Main Admin.",
    );
  }
  if (
    (auth.dashboard
      ? isLocked(student.dashboardAccountLocked, student.dashboardLockedUntil, now)
      : isLocked(student.accountLocked, student.lockedUntil, now))
  ) {
    throw new ProfileError(
      423,
      "ACCOUNT_LOCKED",
      "Your student account is currently locked.",
    );
  }
  for (const field of [
    ...(auth.dashboard || student.flowVersion === 2 ? [] : ["sessionVersion"]),
    "tokenVersion",
  ]) {
    const stored = integerValue(student[field]);
    const provided = integerValue(
      auth.claims[field],
    );
    if (
      stored !== null &&
      provided !== null &&
      stored !== provided
    ) {
      throw new ProfileError(
        401,
        "SESSION_REVOKED",
        "Please sign in again.",
      );
    }
    if (
      stored !== null &&
      stored > 0 &&
      provided === null
    ) {
      throw new ProfileError(
        401,
        "SESSION_VERSION_REQUIRED",
        "Please sign in again to renew your session.",
      );
    }
  }
  if (!auth.dashboard && student.flowVersion === 2 && (integerValue(student.applicantSessionVersion) ?? 0) !== (integerValue(auth.claims.sessionVersion) ?? 0)) throw new ProfileError(401, "SESSION_REVOKED", "Please sign in again.");
  const statusOnly = !auth.dashboard && auth.readOnly && (["paid", "refunded"].includes(normalizePaymentStatus(student.paymentStatus)) || student.paymentReconciliationRequired === true);
  if (student.emailVerified !== true || !hasStudentMainAdminApproval(student as Parameters<typeof hasStudentMainAdminApproval>[0]) || (!auth.dashboard && (student.credentialsGenerated !== true || student.initialCredentialsRevokedAt != null))) throw new ProfileError(403, "APPROVAL_REQUIRED", "Your account requires administrative verification.");
  if (auth.dashboard) {
    if (integerValue(student.dashboardSessionVersion) === null || integerValue(student.dashboardSessionVersion) !== integerValue(auth.claims.sessionVersion) || !canStudentAccessDashboard(student as Parameters<typeof canStudentAccessDashboard>[0], new Date(now))) {
      throw new ProfileError(403, "DASHBOARD_ACCESS_DENIED", "Your dashboard access is unavailable.");
    }
  } else if (student.flowVersion === 2 && !statusOnly && (timestamp(student.credentialsExpiresAt) ?? 0) <= now) {
    throw new ProfileError(403, "APPLICANT_CREDENTIALS_EXPIRED", "Your applicant credentials have expired. Contact Main Admin.");
  } else if (student.flowVersion === 2 && (timestamp(student.credentialsGeneratedAt) === null || timestamp(student.credentialsExpiresAt) !== (timestamp(student.credentialsGeneratedAt) ?? 0) + 3 * DAY_MS || (timestamp(student.credentialsGeneratedAt) ?? Infinity) > now)) {
    throw new ProfileError(409, "APPLICANT_CREDENTIAL_SYNC_REQUIRED", "Your applicant credential validity requires administrative synchronization.");
  } else if (!statusOnly && !canStudentAccessInitialPortal(student as Parameters<typeof canStudentAccessInitialPortal>[0], new Date(now))) {
    throw new ProfileError(403, "PORTAL_ACCESS_DENIED", "Your student portal access is unavailable.");
  }
  if (!auth.dashboard && !auth.readOnly && (["paid", "refunded"].includes(normalizePaymentStatus(student.paymentStatus)) || student.paymentReconciliationRequired === true || firstString(student.razorpayPaymentId, student.paymentId))) {
    throw new ProfileError(403, "APPLICANT_STATUS_ONLY", "Your application is read-only while payment or admission is being reviewed.");
  }
  const passwordChangedAt = timestamp(
    auth.dashboard ? student.dashboardPasswordChangedAt : student.passwordChangedAt,
  );
  const issuedAt = integerValue(
    auth.claims.iat,
  );
  if (
    passwordChangedAt !== null &&
    (
      issuedAt === null ||
      issuedAt * 1000 + 999 < passwordChangedAt
    )
  ) {
    throw new ProfileError(
      401,
      "SESSION_REVOKED",
      "Please sign in again after your password change.",
    );
  }
}
async function verifyDashboardEnrollment(student: SafeRecord, auth: StudentAuthentication): Promise<void> {
  if (!auth.dashboard) return;
  const now = Date.now();
  const version = integerValue(auth.claims.sessionVersion);
  const issued = integerValue(auth.claims.iat);
  const expires = integerValue(auth.claims.exp);
  const end = timestamp(student.internshipEndsAt);
  const generated = timestamp(student.dashboardCredentialsGeneratedAt);
  const delivered = timestamp(student.dashboardCredentialsEmailSentAt);
  const changed = timestamp(student.dashboardPasswordChangedAt);
  const plan = resolvePlan(student);
  const internId = stringValue(student.dashboardStudentId);
  const fail = () => new ProfileError(409, "ENROLLMENT_SYNC_REQUIRED", "Your enrollment requires secure synchronization by Student Operations.");
  if (version === null || issued === null || expires === null || end === null || expires * 1000 > end || expires * 1000 <= now) throw new ProfileError(401, "SESSION_REVOKED", "Please sign in again.");
  if (!plan || student.emailVerified !== true || student.operationsSyncStatus !== "synced" || !/^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(internId) || auth.claims.identifier !== internId || generated === null || generated > now || timestamp(student.dashboardCredentialsExpiresAt) !== end || student.dashboardCredentialsEmailSent !== true || delivered === null || delivered < generated || delivered > now) throw fail();
  if (student.dashboardMustChangePassword !== true && (student.dashboardMustChangePassword !== false || changed === null || changed < generated || changed > now || changed > issued * 1000 + 999)) throw fail();
  const model = await getStudentOperationsModel();
  const records = await model.find({ mainStudentId: auth.userId }).limit(2).maxTimeMS(8000).lean().exec();
  const operations = records[0];
  if (records.length !== 1 || !operations || !isStudentOperationsSessionValid(operations, version, new Date(issued * 1000), new Date(now))) throw fail();
  const mirror = asRecord(operations);
  for (const field of ["dashboardStudentId", "studentId", "applicationId", "internshipId", "internshipPlanCode", "internshipDurationDays", "razorpayOrderId", "razorpayPaymentId", "studentOpsApprovedBy", "dashboardMustChangePassword", "dashboardSessionVersion"]) {
    if (String(mirror[field] ?? "") !== String(student[field] ?? "")) throw fail();
  }
  for (const field of ["internshipStartedAt", "internshipEndsAt", "dashboardCredentialsGeneratedAt", "dashboardCredentialsExpiresAt", "dashboardCredentialsEmailSentAt", "dashboardPasswordChangedAt", "studentOpsApprovedAt"]) {
    if (timestamp(mirror[field]) !== timestamp(student[field])) throw fail();
  }
  if (mirror.dashboardCredentialsEmailSent !== true || stringValue(mirror.email).toLowerCase() !== stringValue(student.email).toLowerCase() || normalizeStudentTaskDomain(mirror.internshipTrack as string) !== normalizeStudentTaskDomain(firstString(student.internshipTrack, student.selectedInternshipDomain, student.internshipDomain))) throw fail();
}
async function loadStudent(
  auth: StudentAuthentication,
): Promise<SafeRecord> {
  const student = await StudentModel.findById(
    auth.userId,
  )
    .select(PROFILE_PROJECTION)
    .lean()
    .maxTimeMS(8000)
    .exec();
  if (!student) {
    throw new ProfileError(
      404,
      "STUDENT_NOT_FOUND",
      "Your student account could not be found.",
    );
  }
  const record = asRecord(student);
  assertStudentAccess(
    record,
    auth,
    Date.now(),
  );
  await verifyDashboardEnrollment(record, auth);
  return record;
}
async function verifyPaymentLedger(
  student: SafeRecord,
) {
  const plan = resolvePlan(student);
  const orderId = stringValue(
    student.razorpayOrderId,
  );
  const paymentId = firstString(
    student.razorpayPaymentId,
    student.paymentId,
  );
  const studentId = stringValue(
    student.studentId,
  );
  const applicationId = stringValue(
    student.applicationId,
  );
  const email = stringValue(
    student.email,
  ).toLowerCase();
  const unresolved = await Payment.exists({ $or: [{ studentId: { $in: [String(student._id ?? ""), studentId].filter(Boolean) } }, ...(applicationId ? [{ applicationId }] : [])], reconciliationRequired: true }).maxTimeMS(8000).exec();
  const result = {
    verified: false,
    paymentRecordId: "",
    receiptEmailSent: false,
    reconciliationRequired: Boolean(unresolved) || student.paymentReconciliationRequired === true || normalizePaymentStatus(student.paymentStatus) === "paid",
    verifiedAt: null as string | null,
    verificationSource: "",
    amount: null as number | null,
    currency: "",
  };
  if (
    !plan ||
    !orderId ||
    !paymentId ||
    !email
  ) {
    return result;
  }
  const records = await Payment.find({
    orderId,
    paymentId,
  })
    .limit(2)
    .maxTimeMS(8000)
    .exec();
  if (records.length !== 1) {
    return {
      ...result,
      reconciliationRequired:
        result.reconciliationRequired || records.length > 1 ||
        normalizePaymentStatus(
          student.paymentStatus,
        ) === "paid",
    };
  }
  const payment = records[0];
  const record = asRecord(
    payment.toObject(),
  );
  const owner = String(
    record.studentId ?? "",
  );
  const ownerMatches =
    owner === String(student._id ?? "") ||
    (
      studentId !== "" &&
      owner === studentId
    );
  const applicationMatches =
    (
      applicationId !== "" &&
      stringValue(record.applicationId) ===
        applicationId
    );
  const emailMatches =
    stringValue(record.email).toLowerCase() ===
    email;
  const planMatches =
    /^[a-f0-9]{24}$/.test(stringValue(student.internshipId)) &&
    String(record.internshipId ?? "") === String(student.internshipId ?? "") &&
    normalizePlanCode(record.planCode) ===
      plan.code &&
    numberValue(record.planDurationDays) ===
      plan.durationDays &&
    numberValue(record.amount) ===
      plan.amount &&
    stringValue(record.currency).toUpperCase() ===
      "INR";
  const reconciliationStatus = statusValue(
    record.reconciliationStatus,
  );
  const reconciliationRequired =
    Boolean(unresolved) || record.reconciliationRequired === true ||
    student.paymentReconciliationRequired === true ||
    [
      "pending",
      "processing",
      "failed",
    ].includes(reconciliationStatus);
  const refunded =
    statusValue(record.status) === "refunded" ||
    (numberValue(record.totalRefundedAmount) ?? 0) > 0 ||
    (numberValue(record.totalRefundedAmountInPaise) ?? 0) > 0 ||
    (numberValue(student.paymentRefundAmount) ?? 0) > 0 ||
    (numberValue(student.totalRefundedAmount) ?? 0) > 0;
  const verified =
    hasStudentVerifiedPayment((student.flowVersion === 2 && !stringValue(student.applicationDomain) && resolveVerifiedSelectionDomain(student) ? { ...student, applicationDomain: resolveVerifiedSelectionDomain(student) } : student) as Parameters<typeof hasStudentVerifiedPayment>[0]) &&
    ownerMatches &&
    applicationMatches &&
    emailMatches &&
    planMatches &&
    (student.flowVersion !== 2 || hasPaymentSelectionIdentity(payment) && normalizeAssessmentDomain(firstString(record.internship, record.track, record.internshipTrack, record.domain)) === resolveVerifiedSelectionDomain(student) && record.applicantId === student.applicantId && String(record.selectionAssessmentId) === String(student.selectionAssessmentId) && String(record.selectionAttemptId) === String(student.selectionAttemptId) && record.selectionScore === student.assessmentScore && record.selectionPassingMarks === student.assessmentPassingScore && timestamp(record.selectionResultDeclaredAt) === timestamp(student.resultDeclaredAt)) &&
    (student.flowVersion === 2 || record.flowVersion !== 2) &&
    !reconciliationRequired &&
    !refunded &&
    !record.archivedAt &&
    statusValue(record.status) === "success" &&
    hasVerifiedPaymentEvidence(payment) &&
    timestamp(record.verifiedAt) !== null &&
    (timestamp(record.verifiedAt) ?? Infinity) <= Date.now();
  return {
    verified,
    paymentRecordId: verified ? String(record._id ?? "") : "",
    receiptEmailSent: verified && record.receiptEmailStatus === "sent" && timestamp(record.receiptEmailSentAt) !== null && (timestamp(record.receiptEmailSentAt) ?? Infinity) <= Date.now(),
    reconciliationRequired:
      reconciliationRequired ||
      (
        statusValue(record.status) === "success" &&
        !verified
      ),
    verifiedAt: verified
      ? dateValue(record.verifiedAt)
      : null,
    verificationSource: verified
      ? stringValue(record.verificationSource)
      : "",
    amount: verified
      ? plan.amount
      : null,
    currency: verified
      ? "INR"
      : "",
  };
}
type PaymentEvidence = Awaited<
  ReturnType<typeof verifyPaymentLedger>
 >;
function deriveWorkspace(
  student: SafeRecord,
  payment: PaymentEvidence,
  now: number,
  officialAssessment: boolean,
) {
  const plan = resolvePlan(student);
  const start = timestamp(
    student.internshipStartedAt,
  );
  const end = timestamp(
    student.internshipEndsAt,
  );
  const internshipStatus =
    normalizeInternshipStatus(
      student.internshipStatus,
    );
  const dashboardStatus = statusValue(
    student.dashboardStatus,
  );
  const mainAdminApproved = hasStudentMainAdminApproval(student as Parameters<typeof hasStudentMainAdminApproval>[0]);
  const assessmentPassed = officialAssessment;
  const operationsApproved =
    statusValue(
      student.studentOpsApprovalStatus,
    ) === "approved";
  const internId = firstString(
    student.dashboardStudentId,
    student.internId,
    student.permanentInternId,
  );
  const domain = firstString(
    student.applicationDomain,
    student.selectionAssessmentDomain,
    student.selectedInternshipDomain,
    student.internshipDomain,
    student.internshipTrack,
    student.domain,
  );
  const durationValid =
    plan !== null &&
    integerValue(
      student.internshipDurationDays,
    ) === plan.durationDays;
  const datesValid =
    plan !== null &&
    start !== null &&
    end !== null &&
    end > start &&
    end - start ===
      plan.durationDays * DAY_MS;
  const locked =
    isLocked(
      student.accountLocked,
      student.lockedUntil,
      now,
    ) ||
    isLocked(
      student.dashboardAccountLocked,
      student.dashboardLockedUntil,
      now,
    );
  const restricted =
    locked ||
    (student.loginEnabled !== true && student.dashboardLoginEnabled !== true) ||
    student.isActive !== true ||
    student.dashboardMustChangePassword === true ||
    [
      "locked",
      "suspended",
      "disabled",
      "revoked",
    ].includes(dashboardStatus) ||
    [
      "rejected",
      "cancelled",
      "terminated",
      "suspended",
    ].includes(internshipStatus);
  const authorizedEnrollment =
    !restricted &&
    student.dashboardCredentialsGenerated === true &&
    Boolean(student.studentOpsApprovedBy) &&
    timestamp(student.studentOpsApprovedAt) !== null &&
    !student.dashboardDeactivatedAt &&
    mainAdminApproved &&
    assessmentPassed &&
    payment.verified &&
    operationsApproved &&
    durationValid &&
    datesValid &&
    Boolean(internId) &&
    Boolean(domain) &&
    student.dashboardLoginEnabled === true &&
    dashboardStatus === "active";
  const active =
    authorizedEnrollment &&
    canStudentAccessDashboard(student as Parameters<typeof canStudentAccessDashboard>[0], new Date(now)) &&
    internshipStatus === "active" &&
    start !== null &&
    end !== null &&
    now >= start &&
    now < end;
  const completed =
    authorizedEnrollment &&
    internshipStatus === "completed";
  const expired =
    end !== null &&
    now >= end &&
    !completed;
  const currentDay =
    plan &&
    start !== null &&
    now >= start
      ? Math.min(
          plan.durationDays,
          Math.floor(
            (now - start) / DAY_MS,
          ) + 1,
        )
      : null;
  const blockers: string[] = [];
  if (!mainAdminApproved) {
    blockers.push("MAIN_ADMIN_APPROVAL_REQUIRED");
  }
  if (!assessmentPassed) {
    blockers.push("ASSESSMENT_REQUIRED");
  }
  if (!payment.verified) {
    blockers.push("PAYMENT_VERIFICATION_REQUIRED");
  }
  if (!operationsApproved) {
    blockers.push("OPERATIONS_APPROVAL_REQUIRED");
  }
  if (!internId) {
    blockers.push("INTERN_ID_REQUIRED");
  }
  if (!durationValid || !datesValid) {
    blockers.push("PLAN_CONFIGURATION_INVALID");
  }
  if (!domain) {
    blockers.push("INTERNSHIP_DOMAIN_REQUIRED");
  }
  if (restricted) {
    blockers.push("WORKSPACE_RESTRICTED");
  }
  if (expired) {
    blockers.push("INTERNSHIP_EXPIRED");
  }
  return {
    plan,
    domain,
    internId,
    active,
    completed,
    expired,
    restricted,
    currentDay,
    durationValid,
    datesValid,
    mainAdminApproved,
    assessmentPassed,
    operationsApproved,
    internshipStatus,
    dashboardStatus,
    blockers,
  };
}
type Workspace = ReturnType<
  typeof deriveWorkspace
 >;
function buildAttendance(
  student: SafeRecord,
  now: number,
) {
  const attendance = asRecord(
    student.attendance,
  );
  const today = asRecord(
    attendance.today ??
      student.todayAttendance,
  );
  const date = firstString(
    today.date,
    student.lastAttendanceDate,
  );
  const status = statusValue(
    today.status ??
      student.todayAttendanceStatus,
  );
  const markedAt = dateValue(
    today.markedAt ??
      student.lastAttendanceMarkedAt,
  );
  const recordedAt = timestamp(markedAt);
  const persisted =
    (
      today.persisted === true ||
      today.saved === true
    ) &&
    date === istDate(now) &&
    recordedAt !== null &&
    recordedAt <= now &&
    [
      "present",
      "absent",
      "late",
      "excused",
    ].includes(status);
  return {
    percentage: percentageValue(
      student.attendancePercentage ??
        attendance.percentage,
    ),
    presentDays: integerValue(
      student.attendanceDaysPresent ??
        attendance.presentDays,
    ),
    absentDays: integerValue(
      student.attendanceDaysAbsent ??
        attendance.absentDays,
    ),
    today: {
      date: istDate(now),
      status: persisted
        ? status
        : "unconfirmed",
      persisted,
      saved: persisted,
      markedAt: persisted
        ? markedAt
        : null,
    },
  };
}
function sanitizeTasks(
  value: unknown,
): SafeRecord[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const seen = new Set<string>();
  const tasks: SafeRecord[] = [];
  for (const item of value.slice(0, 50)) {
    const source = asRecord(item);
    const id = firstString(
      source.id,
      source.taskId,
      source._id,
    );
    const title = firstString(
      source.title,
      source.taskTitle,
    );
    if (
      !id ||
      !title ||
      seen.has(id)
    ) {
      continue;
    }
    seen.add(id);
    tasks.push({
      id,
      title: title.slice(0, 250),
      description: firstString(
        source.description,
        source.summary,
      ).slice(0, 2000),
      status: statusValue(source.status),
      difficulty: statusValue(
        source.difficulty,
      ),
      estimatedMinutes: integerValue(
        source.estimatedMinutes,
      ),
      dueAt: dateValue(source.dueAt),
    });
  }
  return tasks;
}
function buildPermissions(
  student: SafeRecord,
  workspace: Workspace,
) {
  const stored = asRecord(
    student.permissions,
  );
  const capabilities = asRecord(
    student.capabilities,
  );
  const certificateUnlocked = false;
  return {
    dashboard: workspace.active || workspace.completed,
    profile: student.isActive === true && (student.loginEnabled === true || student.dashboardLoginEnabled === true),
    progress:
      (workspace.active || workspace.completed) &&
      stored.progress !== false,
    tasks:
      (
        workspace.active ||
        workspace.completed
      ) &&
      stored.tasks !== false,
    attendance:
      workspace.active &&
      stored.attendance !== false,
    coding:
      workspace.active &&
      stored.coding === true &&
      capabilities.codingWorkspace === true,
    assessments:
      workspace.active &&
      stored.assessments === true &&
      capabilities.weeklyAssessmentWorkspace ===
        true,
    projects:
      workspace.active &&
      stored.projects === true &&
      capabilities.projectWorkspace === true,
    placement:
      workspace.active &&
      stored.placement === true &&
      capabilities.placementWorkspace === true,
    certificates:
      certificateUnlocked &&
      stored.certificates !== false,
  };
}
function buildStudentProfile(
  student: SafeRecord,
  payment: PaymentEvidence,
  now: number,
  officialAssessment: boolean,
): SafeRecord {
  const workspace = deriveWorkspace(
    student,
    payment,
    now,
    officialAssessment,
  );
  const attendance = buildAttendance(
    student,
    now,
  );
  const permissions = buildPermissions(
    student,
    workspace,
  );
  const progress = asRecord(
    student.progress,
  );
  const coding = asRecord(
    student.coding,
  );
  const assessments = asRecord(
    student.weeklyAssessments,
  );
  const project = asRecord(
    student.project,
  );
  const profile: SafeRecord = {
    id: String(student._id ?? ""),
  };
  for (const field of STRING_FIELDS) {
    profile[field] = stringValue(
      student[field],
    );
  }
  for (const field of DATE_FIELDS) {
    profile[field] = dateValue(
      student[field],
    );
  }
  for (const field of NUMBER_FIELDS) {
    profile[field] = numberValue(
      student[field],
    );
  }
  for (const field of PERCENTAGE_FIELDS) {
    profile[field] = percentageValue(
      student[field] ??
        progress[field],
    );
  }
  for (const field of STATUS_FIELDS) {
    profile[field] = statusValue(
      student[field],
    );
  }
  for (const field of BOOLEAN_FIELDS) {
    profile[field] = student[field] === true;
  }
  const flowStudent = student as Parameters<typeof canStudentSelectInternshipPlan>[0];
  const clock = new Date(now);
  const journeyExpired = !payment.verified && isStudentEnrollmentExpired(flowStudent, clock);
  const modelSelectionDeadline = getStudentSelectionDeadline(flowStudent)?.getTime() ?? null;
  const credentialDeadline = timestamp(student.credentialsExpiresAt);
  const journeyDeadline = timestamp(student.journeyExpiresAt);
  const selectionDeadline = modelSelectionDeadline === null || credentialDeadline === null ? null : Math.min(modelSelectionDeadline, credentialDeadline, journeyDeadline ?? Infinity);
  const retryDeadline = selectionDeadline;
  const dob = timestamp(student.dateOfBirth);
  const birth = dob === null ? null : new Date(dob);
  const today = new Date(now);
  const age = birth === null ? -1 : today.getUTCFullYear() - birth.getUTCFullYear() - (today.getUTCMonth() < birth.getUTCMonth() || (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate()) ? 1 : 0);
  const dateOfBirthRecorded = age >= 13 && age <= 100;
  const retryWindowOpen = retryDeadline !== null && retryDeadline > now && !journeyExpired && (student.journeyExpiresAt == null || journeyDeadline !== null);
  const selectionWindowOpen = selectionDeadline !== null && selectionDeadline > now && !journeyExpired;
  const selectionAllowed = selectionWindowOpen && officialAssessment && !stringValue(student.razorpayOrderId) && !stringValue(student.paymentAttemptGroupId) && !payment.verified && !payment.reconciliationRequired && (canStudentSelectInternshipPlan(flowStudent, clock) || canStudentReplaceInternshipPlan(flowStudent, clock));
  const canResumeCheckout = (student.flowVersion !== 2 || dateOfBirthRecorded) && retryWindowOpen && officialAssessment && !payment.verified && !payment.reconciliationRequired && canStudentUseCheckout(flowStudent, clock);
  const checkoutAllowed = (student.flowVersion !== 2 || dateOfBirthRecorded) && retryWindowOpen && officialAssessment && !payment.verified && !payment.reconciliationRequired && canStudentStartCheckout(flowStudent, clock) && (!stringValue(student.razorpayOrderId) || canResumeCheckout);
  const checkoutExpiry = timestamp(student.razorpayCheckoutExpiresAt);
  const hasExistingOrder = Boolean(stringValue(student.razorpayOrderId));
  const checkoutExpired = hasExistingOrder && (checkoutExpiry === null || checkoutExpiry <= now);
  const selectionExpired = !payment.verified && (student.internshipSelectionWindowExpired === true || (selectionDeadline !== null && selectionDeadline <= now));
  const taskFeed = permissions.tasks
    ? sanitizeTasks(student.todayTasks)
    : null;
  const currentLearningDay = integerValue(
    student.currentLearningDay ??
      progress.currentLearningDay,
  );
  const totalTasksAssigned = integerValue(
    student.totalTasksAssigned ??
      progress.totalTasksAssigned,
  );
  const totalTasksSubmitted = integerValue(
    student.totalTasksSubmitted ??
      progress.totalTasksSubmitted,
  );
  const totalTasksApproved = integerValue(
    student.totalTasksApproved ??
      progress.totalTasksApproved,
  );
  const codingCompleted = integerValue(
    student.totalCodingProblemsApproved ??
      coding.approved ??
      coding.completed,
  );
  const codingAssigned = integerValue(
    student.totalCodingProblemsAssigned ??
      coding.assigned,
  );
  const weeklyPassed = integerValue(
    student.totalPassedWeeklyAssessments ??
      assessments.passed,
  );
  const weeklyRequired = integerValue(
    student.totalRequiredWeeklyAssessments ??
      assessments.assigned,
  );
  return {
    ...profile,
    fullName:
      stringValue(student.fullName) ||
      "Student",
    email: stringValue(
      student.email,
    ).toLowerCase(),
    studentId:
      stringValue(student.studentId) ||
      String(student._id ?? ""),
    dashboardStudentId:
      workspace.internId,
    internId:
      workspace.internId,
    permanentInternId:
      workspace.internId,
    collegeUniversity: firstString(
      student.collegeName,
      student.university,
    ),
    graduationYear: stringValue(
      student.year,
    ),
    applicationStatus:
      statusValue(student.applicationStatus) ||
      "pending",
    adminApprovalStatus:
      statusValue(student.adminApprovalStatus) ||
      "pending",
    mainAdminApproved:
      workspace.mainAdminApproved,
    assessmentStatus:
      normalizeAssessmentStatus(
        student.assessmentStatus,
      ),
    assessmentPercentage:
      (integerValue(student.assessmentScore) !== null && Number(student.assessmentScore) <= 90 ? Math.round(Number(student.assessmentScore) / 90 * 10000) / 100 : null),
    assessmentPassed:
      workspace.assessmentPassed,
    resultStatus:
      statusValue(student.resultStatus) ||
      "pending",
    internshipEligible:
      workspace.mainAdminApproved &&
      workspace.assessmentPassed,
    internshipApplicationAllowed:
      selectionAllowed,
    selectedInternshipDomain:
      workspace.domain,
    internshipDomain:
      workspace.domain,
    internshipId: /^[a-f0-9]{24}$/i.test(String(student.internshipId ?? "")) ? String(student.internshipId) : "",
    internshipPlanCode:
      workspace.plan?.code ?? "",
    internshipPlan:
      workspace.plan?.name ??
      stringValue(student.internshipPlan),
    selectedDuration:
      workspace.plan?.name ?? "",
    internshipDurationDays:
      workspace.plan?.durationDays ??
      integerValue(
        student.internshipDurationDays,
      ),
    internshipDurationMonths:
      workspace.plan?.durationMonths ??
      integerValue(
        student.internshipDurationMonths,
      ),
    planConfigurationValid:
      workspace.durationValid &&
      workspace.datesValid,
    selectedPlan:
      workspace.plan,
    internshipStatus:
      workspace.expired
        ? "expired"
        : workspace.internshipStatus,
    internshipSelectionWindowExpired:
      !payment.verified &&
      (
        student.internshipSelectionWindowExpired ===
          true ||
        (
          selectionDeadline !== null &&
          selectionDeadline <= now
        )
      ),
    studentOpsApprovalStatus:
      statusValue(
        student.studentOpsApprovalStatus,
      ) || "pending",
    studentOperationsApproved:
      workspace.operationsApproved,
    paymentStatus:
      payment.verified ? "paid" : payment.reconciliationRequired ? "reconciliation-required" : normalizePaymentStatus(student.paymentStatus),
    paymentVerified:
      payment.verified,
    paymentVerifiedAt:
      payment.verifiedAt,
    paymentVerificationSource:
      payment.verificationSource,
    paymentReconciliationRequired:
      payment.reconciliationRequired,
    paymentAmount:
      payment.amount ??
      numberValue(student.paymentAmount),
    paymentCurrency:
      payment.currency ||
      stringValue(
        student.paymentCurrency,
      ).toUpperCase() ||
      "INR",
    paymentId:
      firstString(
        student.razorpayPaymentId,
        student.paymentId,
      ) || null,
    dashboardStatus:
      workspace.active || workspace.completed ? workspace.dashboardStatus : "locked",
    dashboardLoginEnabled:
      workspace.active || workspace.completed,
    dashboardAccountLocked:
      isLocked(
        student.dashboardAccountLocked,
        student.dashboardLockedUntil,
        now,
      ),
    loginEnabled:
      student.loginEnabled === true,
    journeyExpired,
    workspaceActive:
      workspace.active,
    workspaceCompleted:
      workspace.completed,
    workspaceRestricted:
      workspace.restricted,
    workspaceExpired:
      workspace.expired,
    currentLearningDay:
      currentLearningDay !== null &&
      currentLearningDay > 0 &&
      workspace.plan !== null &&
      currentLearningDay <=
        workspace.plan.durationDays
        ? currentLearningDay
        : workspace.currentDay,
    calendarDay:
      workspace.currentDay,
    totalTasksAssigned,
    totalTasksSubmitted,
    totalTasksApproved,
    attendancePercentage:
      attendance.percentage,
    attendanceDaysPresent:
      attendance.presentDays,
    attendanceDaysAbsent:
      attendance.absentDays,
    lastAttendanceDate:
      attendance.today.persisted
        ? attendance.today.date
        : "",
    todayAttendanceStatus:
      attendance.today.status,
    lastAttendanceMarkedAt:
      attendance.today.markedAt,
    attendance,
    todayAttendance:
      attendance.today,
    totalCodingProblemsApproved:
      codingCompleted,
    totalCodingProblemsAssigned:
      codingAssigned,
    totalPassedWeeklyAssessments:
      weeklyPassed,
    totalRequiredWeeklyAssessments:
      weeklyRequired,
    projectStatus:
      statusValue(
        student.projectStatus ??
          project.status,
      ),
    projectCompletionPercentage:
      percentageValue(
        student.projectCompletionPercentage ??
          project.progressPercentage,
      ),
    certificateStatus:
      statusValue(
        student.certificateStatus,
      ) || "not-eligible",
    dashboardCertificateUnlocked:
      permissions.certificates,
    progress: {
      learningProgressPercentage:
        profile.learningProgressPercentage,
      overallProgressPercentage:
        profile.overallProgressPercentage,
      taskCompletionPercentage:
        profile.taskCompletionPercentage,
      totalTasksAssigned,
      totalTasksSubmitted,
      totalTasksApproved,
      currentLearningDay:
        currentLearningDay ??
        workspace.currentDay,
    },
    coding: {
      approved: codingCompleted,
      assigned: codingAssigned,
    },
    weeklyAssessments: {
      passed: weeklyPassed,
      assigned: weeklyRequired,
      assessmentDay: "Saturday",
      timeZone: TIME_ZONE,
    },
    project: {
      status: statusValue(
        student.projectStatus ??
          project.status,
      ),
      progressPercentage:
        percentageValue(
          student.projectCompletionPercentage ??
            project.progressPercentage,
        ),
    },
    certificate: {
      status:
        statusValue(
          student.certificateStatus,
        ) || "not-eligible",
      unlocked:
        permissions.certificates,
      certificateId:
        stringValue(
          student.certificateId,
        ) || null,
    },
    todayTasks: taskFeed,
    permissions,
    capabilities: {
      profileUpdates: true,
      liveProgress: false,
      attendanceRead: true,
      automaticAttendance: false,
      dailyTaskWorkspace:
        permissions.tasks,
      codingWorkspace:
        permissions.coding,
      weeklyAssessmentWorkspace:
        permissions.assessments,
      projectWorkspace:
        permissions.projects,
      placementWorkspace:
        permissions.placement,
      certificateWorkspace:
        permissions.certificates,
    },
    authorization: {
      mainAdminApproved:
        workspace.mainAdminApproved,
      assessmentPassed:
        workspace.assessmentPassed,
      paymentVerified:
        payment.verified,
      studentOperationsApproved:
        workspace.operationsApproved,
      active:
        workspace.active,
      completed:
        workspace.completed,
      restricted:
        workspace.restricted,
      blockers:
        workspace.blockers,
    },
    dateOfBirthRecorded,
    flow: {
      dateOfBirthRecorded,
      dateOfBirthRequired: student.flowVersion === 2 && !dateOfBirthRecorded,
      selectionAllowed,
      selectionDeadlineAt: selectionDeadline === null ? null : new Date(selectionDeadline).toISOString(),
      selectionRemainingSeconds: selectionDeadline === null ? 0 : Math.max(0, Math.ceil((selectionDeadline - now) / 1000)),
      checkoutAllowed,
      paymentRetryDeadlineAt: retryDeadline === null ? null : new Date(retryDeadline).toISOString(),
      paymentRetryRemainingSeconds: retryDeadline === null ? 0 : Math.max(0, Math.ceil((retryDeadline - now) / 1000)),
      retryPaymentAllowed: checkoutAllowed && retryWindowOpen && officialAssessment && !payment.verified && !payment.reconciliationRequired && canStudentStartCheckout(flowStudent, clock) && !hasExistingOrder,
      resumeCheckoutAllowed: canResumeCheckout,
      canChangePlan: selectionAllowed,
      canResumeCheckout,
      hasExistingOrder,
      checkoutExpired,
      checkoutRemainingSeconds: checkoutExpiry === null ? 0 : Math.max(0, Math.ceil((checkoutExpiry - now) / 1000)),
      checkoutLifecycleStatus: stringValue(student.checkoutLifecycleStatus) || "none",
      reconciliationRequired: payment.reconciliationRequired,
      checkoutClosureRequired: hasExistingOrder && !canResumeCheckout && !payment.verified && !payment.reconciliationRequired,
      applicantCredentialDeadlineAt: dateValue(student.credentialsExpiresAt),
      applicantCredentialRemainingSeconds: credentialDeadline === null ? 0 : Math.max(0, Math.ceil((credentialDeadline - now) / 1000)),
      gatewayStatusLiveChecked: false,
      selectionWindowExpired: selectionExpired,
      selectionDeadline: selectionDeadline === null ? null : new Date(selectionDeadline).toISOString(),
      remainingSeconds: selectionDeadline === null ? 0 : Math.max(0, Math.ceil((selectionDeadline - now) / 1000)),
      paymentVerified: payment.verified,
      operationsApprovalStatus: payment.verified ? statusValue(student.studentOpsApprovalStatus) || "pending" : "not-eligible",
      dashboardAccessAllowed: workspace.active || workspace.completed,
    },
    adminReview: payment.verified ? {
      status: statusValue(student.studentOpsApprovalStatus) || "pending",
      approved: workspace.operationsApproved,
      approvedAt: dateValue(student.studentOpsApprovedAt),
      dashboardActivated: workspace.active,
    } : null,
    policy: {
      selectionWindowHours: 72,
      deadlineStartsAt: "applicant-credentials-issued",
      retryResetsDeadline: false,
      checkoutWindowMinutes: 10,
      credentialValidityDays: 3,
      assessmentCredentialValidityHours: 72,
      dashboardCredentialValidity: "internship-end",
      dashboardCredentialCountdownRequired: false,
      assessmentDay: "Saturday",
      certificateCompletionPercentage: 100,
      timeZone: TIME_ZONE,
    },
    serverTime:
      new Date(now).toISOString(),
    generatedAt:
      new Date(now).toISOString(),
  };
}
async function readBoundedJson(
  request: Request,
): Promise<unknown> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    throw new ProfileError(
      415,
      "UNSUPPORTED_CONTENT_TYPE",
      "Content-Type must be application/json.",
    );
  }
  const contentLength =
    request.headers.get("content-length");
  if (
    contentLength !== null &&
    (
      !/^\d+$/.test(contentLength) ||
      Number(contentLength) > MAX_BODY_BYTES
    )
  ) {
    throw new ProfileError(
      413,
      "BODY_TOO_LARGE",
      "Profile update request is too large.",
    );
  }
  if (!request.body) {
    throw new ProfileError(
      400,
      "EMPTY_BODY",
      "A request body is required.",
    );
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } =
        await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new ProfileError(
          413,
          "BODY_TOO_LARGE",
          "Profile update request is too large.",
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) {
    throw new ProfileError(
      400,
      "EMPTY_BODY",
      "A request body is required.",
    );
  }
  if (contentLength !== null && Number(contentLength) !== total) throw new ProfileError(400, "INVALID_CONTENT_LENGTH", "Request body length does not match.");
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", {
        fatal: true,
      }).decode(bytes),
    );
  } catch {
    throw new ProfileError(
      400,
      "INVALID_JSON",
      "Request body must contain valid JSON.",
    );
  }
}
function validateUrl(
  value: string,
  field: string,
): string {
  if (!value) {
    return "";
  }
  try {
    const url = new URL(value);
    if (
      !["https:"].includes(
        url.protocol,
      ) ||
      url.username ||
      url.password ||
      !url.hostname ||
      url.toString().length >
        UPDATE_LIMITS[field]
    ) {
      throw new Error("INVALID_URL");
    }
    if (
      field === "linkedinUrl" &&
      !(
        url.hostname === "linkedin.com" ||
        url.hostname.endsWith(".linkedin.com")
      )
    ) {
      throw new Error("INVALID_LINKEDIN_URL");
    }
    if (
      field === "githubUrl" &&
      !(
        url.hostname === "github.com" ||
        url.hostname === "www.github.com"
      )
    ) {
      throw new Error("INVALID_GITHUB_URL");
    }
    return url.toString();
  } catch {
    throw new ProfileError(
      400,
      "INVALID_URL",
      `${field} must contain a valid profile URL.`,
    );
  }
}
function validateProfileUpdate(
  payload: unknown,
): Record<string, string> {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw new ProfileError(
      400,
      "INVALID_PAYLOAD",
      "Request body must be a JSON object.",
    );
  }
  const source = asRecord(payload);
  const entries = Object.entries(source);
  if (
    entries.length === 0 ||
    entries.length >
      Object.keys(UPDATE_LIMITS).length
  ) {
    throw new ProfileError(
      400,
      "INVALID_UPDATE_FIELDS",
      "Provide at least one valid profile field.",
    );
  }
  const updates: Record<string, string> = {};
  for (const [field, value] of entries) {
    if (
      !Object.prototype.hasOwnProperty.call(
        UPDATE_LIMITS,
        field,
      )
    ) {
      throw new ProfileError(
        400,
        "FIELD_NOT_EDITABLE",
        `The field "${field}" cannot be updated.`,
      );
    }
    if (typeof value !== "string") {
      throw new ProfileError(
        400,
        "INVALID_FIELD_TYPE",
        `${field} must be a string.`,
      );
    }
    const clean = value.normalize("NFKC").trim();
    if (
      clean.length > UPDATE_LIMITS[field] ||
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(
        clean,
      )
    ) {
      throw new ProfileError(
        400,
        "INVALID_FIELD_VALUE",
        `${field} contains an invalid value.`,
      );
    }
    updates[field] = clean;
  }
  if (updates.phone) {
    const phone = updates.phone.replace(
      /[\s()-]/g,
      "",
    );
    if (!/^\+?[1-9]\d{6,14}$/.test(phone)) {
      throw new ProfileError(
        400,
        "INVALID_PHONE",
        "Please provide a valid phone number.",
      );
    }
    updates.phone = phone;
  }
  if (updates.year) {
    const year = Number(updates.year);
    if (
      !/^\d{4}$/.test(updates.year) ||
      !Number.isInteger(year) ||
      year < 2020 ||
      year > 2050
    ) {
      throw new ProfileError(
        400,
        "INVALID_YEAR",
        "Graduation year must be between 2020 and 2050.",
      );
    }
  }
  if (updates.cgpa) {
    const cgpa = Number(updates.cgpa);
    if (
      !/^\d{1,2}(?:\.\d{1,2})?$/.test(
        updates.cgpa,
      ) ||
      !Number.isFinite(cgpa) ||
      cgpa < 0 ||
      cgpa > 10
    ) {
      throw new ProfileError(
        400,
        "INVALID_CGPA",
        "CGPA must be between 0 and 10.",
      );
    }
  }
  if (
    updates.pincode &&
    !/^\d{4,10}$/.test(updates.pincode)
  ) {
    throw new ProfileError(
      400,
      "INVALID_PINCODE",
      "Please provide a valid postal code.",
    );
  }
  for (const field of [
    "linkedinUrl",
    "githubUrl",
    "portfolioUrl",
  ]) {
    if (
      Object.prototype.hasOwnProperty.call(
        updates,
        field,
      )
    ) {
      updates[field] = validateUrl(
        updates[field],
        field,
      );
    }
  }
  return updates;
}
function buildUpdateFilter(
  student: SafeRecord,
  auth: StudentAuthentication,
  now: number,
): SafeRecord {
  const filter: SafeRecord = {
    _id: auth.userId,
    [auth.dashboard ? "dashboardLoginEnabled" : "loginEnabled"]: true,
    isActive: true,
    emailVerified: true,
    $and: [
      {
        $or: [
          {
            accountLocked: {
              $ne: true,
            },
          },
          {
            lockedUntil: {
              $type: "date",
              $lte: new Date(now),
            },
          },
        ],
      },
      {
        $or: [
          {
            dashboardAccountLocked: {
              $ne: true,
            },
          },
          {
            dashboardLockedUntil: {
              $type: "date",
              $lte: new Date(now),
            },
          },
        ],
      },
    ],
  };
  if (!auth.dashboard) {
    filter.paymentStatus = { $nin: ["paid", "success", "refunded"] };
    filter.paymentReconciliationRequired = { $ne: true };
    filter.initialCredentialsRevokedAt = null;
    filter.credentialsExpiresAt = { $gt: new Date(now) };
    filter.razorpayPaymentId = student.razorpayPaymentId ?? null;
  }
  const updatedAt = timestamp(
    student.updatedAt,
  );
  if (updatedAt === null) throw new ProfileError(409, "PROFILE_CHANGED", "Refresh your profile before updating.");
  if (updatedAt !== null) {
    filter.updatedAt = new Date(updatedAt);
  }
  for (const field of [
    "sessionVersion",
    "dashboardSessionVersion",
    "applicantSessionVersion",
    "tokenVersion",
  ]) {
    const version = integerValue(
      student[field],
    );
    if (version !== null) {
      filter[field] = version;
    }
  }
  return filter;
}
async function verifyOfficialAssessment(student: SafeRecord): Promise<boolean> {
  const verifiedDomain = resolveVerifiedSelectionDomain(student);
  const assessmentStudent = student.flowVersion === 2 && verifiedDomain && !stringValue(student.applicationDomain) ? { ...student, applicationDomain: verifiedDomain } : student;
  if (!hasStudentPassedAssessment(assessmentStudent as Parameters<typeof hasStudentPassedAssessment>[0])) return false;
  const Attempt = await getAssessmentAttemptModel();
  const v2 = student.flowVersion === 2;
  const attemptId = String(student.selectionAttemptId ?? "");
  if (v2 && !/^[a-f0-9]{24}$/i.test(attemptId)) return false;
  const attempt = await Attempt.findOne({ studentId: student._id as import("mongoose").Types.ObjectId, ...(v2 ? { _id: attemptId, flowVersion: 2 } : {}) }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
  if (!attempt || !hasOfficialAssessmentEvidence(attempt) || attempt.status !== "passed") return false;
  const threshold = integerValue(student.assessmentPassingScore);
  if (threshold === null || threshold !== 36 || attempt.passingMarks !== threshold) return false;
  const domain = v2 ? resolveVerifiedSelectionDomain(student) : normalizeAssessmentDomain(firstString(student.applicationDomain, student.selectionAssessmentDomain, student.assessmentDomain, student.selectedInternshipDomain, student.internshipDomain, student.selectedDomain, student.internshipTrack));
  if (!domain || domain !== normalizeAssessmentDomain(attempt.domain) || attempt.totalScore !== integerValue(student.assessmentScore) || timestamp(attempt.resultDeclaredAt) !== timestamp(student.resultDeclaredAt)) return false;
  if (v2) {
    if (timestamp(attempt.resultSynchronizedAt) !== timestamp(attempt.resultDeclaredAt) || timestamp(attempt.submittedAt) !== timestamp(student.assessmentSubmittedAt) || timestamp(attempt.evaluatedAt) !== timestamp(student.assessmentEvaluatedAt)) return false;
    if (!stringValue(student.applicantId) || attempt.applicantId !== student.applicantId || String(attempt.applicationId) !== String(student.applicationId) || String(attempt.assessmentRef ?? "") !== String(student.selectionAssessmentId ?? "") || !attempt.assessmentRef || attempt.assessmentKind !== "selection" || attempt.domainKey !== domain) return false;
  }
  return true;
}
async function createProfileResponse(
  student: SafeRecord,
  requestId: string,
  message: string,
  auth: StudentAuthentication,
) {
  const [ledger, attemptVerified, application] = await Promise.all([
    verifyPaymentLedger(student),
    verifyOfficialAssessment(student),
    student.flowVersion === 2 ? Application.find({ applicationId: stringValue(student.applicationId), flowVersion: 2 }).limit(2).maxTimeMS(8000).lean().exec() : Promise.resolve([]),
  ]);
  const app = asRecord(application.length === 1 ? application[0] : null);
  const domain = resolveVerifiedSelectionDomain(student);
  const applicationApproved = student.flowVersion !== 2 || (app.status === "approved" && app.emailVerified === true && app.applicantId === student.applicantId && app.studentId === student.studentId && stringValue(app.email).toLowerCase() === stringValue(student.email).toLowerCase() && domain !== "" && normalizeAssessmentDomain(firstString(app.internshipDomain, app.internshipTrack)) === domain && String(app.approvedBy ?? "") === String(student.adminApprovedBy ?? "") && timestamp(app.approvedAt) !== null && (timestamp(app.approvedAt) ?? Infinity) <= Date.now());
  if (!applicationApproved) throw new ProfileError(409, "APPLICATION_SYNC_REQUIRED", "Your approved application requires administrative synchronization.");
  const officialAssessment = attemptVerified && (student.flowVersion !== 2 || (app.assessmentStatus === "passed" && String(app.selectionAttemptId) === String(student.selectionAttemptId) && String(app.selectionAssessmentId) === String(student.selectionAssessmentId) && normalizeAssessmentDomain(stringValue(app.selectionAssessmentDomain)) === domain && app.selectionAssessmentMarks === student.assessmentScore && app.selectionPassingMarks === student.assessmentPassingScore && timestamp(app.selectionCompletedAt) === timestamp(student.resultDeclaredAt)));
  if (student.flowVersion === 2 && officialAssessment && !stringValue(student.applicationDomain)) {
    student = { ...student, applicationDomain: domain };
  }
  const plan = resolvePlan(student);
  const applicationPlanMatches = student.flowVersion !== 2 || (plan !== null && app.planCode === plan.code && String(app.internshipId) === String(student.internshipId));
  const applicationPaymentMatches = student.flowVersion !== 2 || (applicationPlanMatches && app.paymentStatus === "paid" && app.paymentId === student.razorpayPaymentId && timestamp(app.paymentPaidAt) !== null && timestamp(app.paymentPaidAt) === timestamp(student.paymentCompletedAt));

  const payment = ledger.verified && (!officialAssessment || !applicationPaymentMatches) ? { ...ledger, verified: false, reconciliationRequired: true } : ledger;
  assertStudentAccess(student, auth, Date.now());
  if (auth.dashboard && !officialAssessment) throw new ProfileError(403, "ASSESSMENT_VERIFICATION_REQUIRED", "Your assessment requires verification.");
  if (auth.dashboard && !payment.verified) throw new ProfileError(403, "PAYMENT_VERIFICATION_REQUIRED", "Your payment requires verification.");
  const profile = buildStudentProfile(
    student,
    payment,
    Date.now(),
    officialAssessment,
  );
  const workspace = deriveWorkspace(student, payment, Date.now(), officialAssessment);
  if (!auth.dashboard || student.dashboardMustChangePassword === true) {
    const permissions = asRecord(profile.permissions);
    for (const key of Object.keys(permissions)) if (key !== "profile") permissions[key] = false;
    profile.flow = { ...asRecord(profile.flow), dashboardAccessAllowed: false };
    profile.capabilities = { ...asRecord(profile.capabilities), dailyTaskWorkspace: false, codingWorkspace: false, weeklyAssessmentWorkspace: false, projectWorkspace: false, placementWorkspace: false, certificateWorkspace: false };
  }
  if (!auth.dashboard) {
    let mirrorMatches = false;
    const approvalStatus = statusValue(student.studentOpsApprovalStatus);
    if (payment.verified && applicationPaymentMatches && student.operationsSyncStatus === "synced") {
      try {
        const model = await getStudentOperationsModel();
        const records = await model.find({ mainStudentId: auth.userId }).limit(2).maxTimeMS(8000).lean().exec();
        const mirror = asRecord(records[0]);
        mirrorMatches = records.length === 1 && ["studentId", "applicationId", "internshipId", "internshipPlanCode", "razorpayOrderId", "razorpayPaymentId"].every(field => String(student[field] ?? "") !== "" && String(mirror[field] ?? "") === String(student[field] ?? "")) && stringValue(mirror.email).toLowerCase() === stringValue(student.email).toLowerCase() && statusValue(mirror.studentOpsApprovalStatus) === approvalStatus && normalizePaymentStatus(mirror.paymentStatus) === "paid";
        if (student.flowVersion === 2) mirrorMatches = mirrorMatches && mirror.flowVersion === 2 && mirror.applicantId === student.applicantId && String(mirror.paymentRecordId ?? "") === payment.paymentRecordId && String(mirror.selectionAssessmentId ?? "") === String(student.selectionAssessmentId ?? "") && String(mirror.selectionAttemptId ?? "") === String(student.selectionAttemptId ?? "") && mirror.assessmentScore === student.assessmentScore && mirror.assessmentPassingScore === student.assessmentPassingScore && normalizeAssessmentDomain(stringValue(mirror.applicationDomain)) === domain;
      } catch {
        mirrorMatches = false;
      }
    }
    const reviewReady = payment.verified && applicationPaymentMatches && mirrorMatches && ["pending", "on-hold", "approved", "rejected"].includes(approvalStatus) && (student.flowVersion !== 2 || statusValue(app.enrollmentReviewStatus) === approvalStatus);
    profile.receiptEmailSent = payment.receiptEmailSent;
    profile.expectedReviewHours = reviewReady && approvalStatus === "pending" ? 48 : null;
    const reviewStatus = payment.verified ? (reviewReady ? statusValue(student.studentOpsApprovalStatus) || "pending" : "sync-pending") : "not-eligible";
    profile.enrollmentReviewStatus = reviewStatus;
    profile.studentOpsApprovalStatus = reviewReady ? approvalStatus : "pending";
    profile.operationsSyncStatus = stringValue(student.operationsSyncStatus);
    const flow = asRecord(profile.flow);
    const recoveryRequired = payment.reconciliationRequired || (payment.verified && !reviewReady) || (!payment.verified && app.paymentStatus === "paid");
    const planMismatch = plan !== null && !applicationPlanMatches;
    const statusOnly = recoveryRequired || payment.verified || ["paid", "refunded"].includes(normalizePaymentStatus(student.paymentStatus)) || Boolean(firstString(student.razorpayPaymentId, student.paymentId));
    const blocked = statusOnly || planMismatch;
    profile.applicantStatusOnly = statusOnly;
    profile.capabilities = { ...asRecord(profile.capabilities), profileUpdates: !blocked };
    profile.flow = { ...flow, enrollmentReviewStatus: reviewStatus, reviewReady, expectedReviewHours: profile.expectedReviewHours, paymentRecoveryRequired: recoveryRequired, checkoutAllowed: !blocked && flow.checkoutAllowed === true, canResumeCheckout: !blocked && flow.canResumeCheckout === true, resumeCheckoutAllowed: !blocked && flow.resumeCheckoutAllowed === true, retryPaymentAllowed: !blocked && flow.retryPaymentAllowed === true, selectionAllowed: !blocked && flow.selectionAllowed === true, canChangePlan: !blocked && flow.canChangePlan === true, dashboardAccessAllowed: false, nextStep: recoveryRequired || planMismatch ? "PAYMENT_RECONCILIATION" : payment.verified ? "STUDENT_ADMIN_REVIEW" : officialAssessment ? (Number(flow.selectionRemainingSeconds) <= 0 ? "PLAN_SELECTION_EXPIRED" : plan ? "/student/payment" : "/student/internships") : "/assessment" };
    const finalFlow = asRecord(profile.flow);
    const eligibilityBlocker = recoveryRequired ? "PAYMENT_RECONCILIATION_REQUIRED" : planMismatch ? "PLAN_SYNC_REQUIRED" : payment.verified ? "PAYMENT_ALREADY_VERIFIED" : !officialAssessment ? "OFFICIAL_ASSESSMENT_REQUIRED" : Number(finalFlow.selectionRemainingSeconds) <= 0 ? "SELECTION_WINDOW_EXPIRED" : finalFlow.selectionAllowed !== true && finalFlow.checkoutAllowed !== true && finalFlow.canResumeCheckout !== true ? "SELECTION_NOT_AVAILABLE" : null;
    const paymentContinuation = plan !== null && !blocked && (finalFlow.checkoutClosureRequired === true || finalFlow.checkoutAllowed === true || finalFlow.canResumeCheckout === true || (officialAssessment && Number(finalFlow.selectionRemainingSeconds) > 0 && finalFlow.dateOfBirthRequired === true));
    const selectionAvailable = finalFlow.selectionAllowed === true;
    const applicantJourneyStage = recoveryRequired ? "payment-reconciliation" : planMismatch ? "administrative-review" : payment.verified ? "payment-verified" : !officialAssessment ? (statusValue(student.assessmentStatus) === "failed" ? "assessment-failed" : "assessment") : paymentContinuation ? "payment-required" : selectionAvailable ? "internship-selection" : "administrative-review";
    const applicantNextPath = statusOnly || paymentContinuation ? "/student/payment" : selectionAvailable ? "/student/internships" : "/assessment";
    profile.applicantJourneyStage = applicantJourneyStage;
    profile.applicantNextPath = applicantNextPath;
    profile.flow = { ...finalFlow, applicantStatusOnly: statusOnly, eligibilityBlocker, applicantJourneyStage, applicantNextPath, nextStep: recoveryRequired || planMismatch ? "PAYMENT_RECONCILIATION" : payment.verified ? "STUDENT_ADMIN_REVIEW" : officialAssessment && Number(finalFlow.selectionRemainingSeconds) <= 0 ? "PLAN_SELECTION_EXPIRED" : applicantNextPath };
    profile.internshipApplicationAllowed = asRecord(profile.flow).selectionAllowed === true;
    profile.adminReview = payment.verified ? { ...asRecord(profile.adminReview), status: reviewStatus, reviewReady, expectedReviewHours: profile.expectedReviewHours } : null;
    profile.sessionType = "student";
    profile.dashboardLoginEnabled = false;
    profile.dashboardStatus = "locked";
    profile.workspaceActive = false;
    profile.workspaceCompleted = false;
    profile.authorization = { ...asRecord(profile.authorization), active: false, completed: false };
    for (const key of ["dashboardStudentId", "internId", "permanentInternId"]) profile[key] = "";
  }
  if (auth.dashboard) profile.sessionType = "student-dashboard";
  let live: VerifiedStudentProgress | null = null;
  if (auth.dashboard && (workspace.active || workspace.completed)) {
    try {
      live = await getVerifiedStudentProgress(auth.userId);
    } catch {
      live = null;
    }
    if (live && (live.studentId !== auth.userId || live.internId !== workspace.internId || live.planCode !== workspace.plan?.code || live.durationDays !== workspace.plan?.durationDays || normalizeStudentTaskDomain(live.domain) !== normalizeStudentTaskDomain(workspace.domain) || timestamp(live.internshipStartedAt) !== timestamp(student.internshipStartedAt) || timestamp(live.internshipEndsAt) !== timestamp(student.internshipEndsAt))) {
      throw new ProfileError(409, "ENROLLMENT_CHANGED", "Refresh your profile to synchronize your enrollment.");
    }
  }
  const verified = live?.progressVerified === true;
  const overall = verified ? percentageValue(live?.overallProgressPercentage) : null;
  let certificate: ReturnType<typeof serializeStudentCertificate> | null = null;
  if (live && verified && overall === 100 && workspace.completed && live.certificateEligible && live.completionEligible && live.durationCompleted && live.blockers.length === 0 && asRecord(student.permissions).certificates !== false) {
    const model = await getCertificateModel();
    const records = await model.find({ mainStudentId: auth.userId }).select(CERTIFICATE_VALIDATION_SELECT).limit(2).maxTimeMS(8000).exec();
    if (records.length === 1 && canAccessCertificateWithLiveProgress(records[0] as unknown as Parameters<typeof canAccessCertificateWithLiveProgress>[0], auth.userId, live)) certificate = serializeStudentCertificate(records[0] as unknown as Parameters<typeof serializeStudentCertificate>[0], auth.userId);
  }
  const unlocked = certificate !== null;
  const tasks = live?.tasks.progressVerified ? live.tasks : null;
  const weekly = live?.weeklyAssessments.progressVerified ? live.weeklyAssessments : null;
  const coding = live && !live.coding.blockers.length ? live.coding : null;
  const projects = live && !live.projects.blockers.length ? live.projects : null;
  Object.assign(profile, {
    overallProgressPercentage: overall,
    taskCompletionPercentage: tasks?.taskCompletionPercentage ?? null,
    projectCompletionPercentage: projects?.percentage ?? null,
    totalTasksAssigned: tasks?.totalTasksAssigned ?? null,
    totalTasksSubmitted: tasks?.totalTasksSubmitted ?? null,
    totalTasksApproved: tasks?.totalTasksApproved ?? null,
    totalCodingProblemsAssigned: coding?.required ?? null,
    totalCodingProblemsApproved: coding?.solved ?? null,
    totalRequiredWeeklyAssessments: weekly?.scheduledAssessments ?? null,
    totalPassedWeeklyAssessments: weekly?.completedAssessments ?? null,
    remainingDays: live?.remainingDays ?? (workspace.plan && timestamp(student.internshipEndsAt) !== null ? Math.max(0, Math.ceil(((timestamp(student.internshipEndsAt) ?? 0) - Date.now()) / DAY_MS)) : null),
    progress: { ...asRecord(profile.progress), overallProgressPercentage: overall, taskCompletionPercentage: tasks?.taskCompletionPercentage ?? null, totalTasksAssigned: tasks?.totalTasksAssigned ?? null, totalTasksSubmitted: tasks?.totalTasksSubmitted ?? null, totalTasksApproved: tasks?.totalTasksApproved ?? null, verified, source: verified ? "verified-module-records" : "unavailable", blockers: live?.blockers ?? ["PROGRESS_UNAVAILABLE"], completionEligible: live?.completionEligible === true },
    coding: { assigned: coding?.required ?? null, approved: coding?.solved ?? null },
    weeklyAssessments: { assigned: weekly?.scheduledAssessments ?? null, passed: weekly?.completedAssessments ?? null, assessmentDay: "Saturday", timeZone: TIME_ZONE },
    project: { ...asRecord(profile.project), progressPercentage: projects?.percentage ?? null },
    certificateId: certificate?.certificateId ?? null,
    certificateStatus: certificate?.status ?? "not-eligible",
    dashboardCertificateUnlocked: unlocked,
    certificate: { status: certificate?.status ?? "not-eligible", unlocked, certificateId: certificate?.certificateId ?? null },
    permissions: { ...asRecord(profile.permissions), certificates: unlocked },
    capabilities: { ...asRecord(profile.capabilities), liveProgress: verified, certificateWorkspace: unlocked, taskFeedAvailable: false },
    todayTasks: null,
  });
  const latest = await loadStudent(auth);
  if (timestamp(latest.updatedAt) !== timestamp(student.updatedAt)) throw new ProfileError(409, "PROFILE_CHANGED", "Refresh your profile to synchronize your account.");
  return response(
    {
      success: true,
      message,
      student: profile,
      profile,
      data: profile,
      ...(auth.dashboard ? {} : { applicantJourneyStage: profile.applicantJourneyStage, applicantNextPath: profile.applicantNextPath }),
    },
    200,
    requestId,
  );
}
export async function GET(
  request: Request,
) {
  const requestId = randomUUID();
  try {
    assertRequestOrigin(
      request,
      false,
    );
    if (new URL(request.url).search) throw new ProfileError(400, "INVALID_QUERY", "Profile requests do not accept query parameters.");
    const auth =
      await authenticateStudent(true);
    await connectDB();
    const student =
      await loadStudent(auth);
    return await createProfileResponse(
      student,
      requestId,
      "Student profile loaded successfully.",
      auth,
    );
  } catch (error) {
    return errorResponse(
      error,
      requestId,
    );
  }
}
export async function PUT(
  request: Request,
) {
  const requestId = randomUUID();
  try {
    assertRequestOrigin(
      request,
      true,
    );
    if (new URL(request.url).search) throw new ProfileError(400, "INVALID_QUERY", "Profile requests do not accept query parameters.");
    const auth =
      await authenticateStudent();
    const payload =
      await readBoundedJson(request);
    const updates =
      validateProfileUpdate(payload);
    await connectDB();
    const existing =
      await loadStudent(auth);
    if (auth.dashboard) {
      if (existing.dashboardMustChangePassword !== false) throw new ProfileError(403, "PASSWORD_CHANGE_REQUIRED", "Change your initial dashboard password first.");
      const [payment, assessment] = await Promise.all([verifyPaymentLedger(existing), verifyOfficialAssessment(existing)]);
      if (!payment.verified || !assessment) throw new ProfileError(403, "WORKSPACE_VERIFICATION_REQUIRED", "Your workspace requires verification.");
    }
    const now = Date.now();
    const filter = buildUpdateFilter(
      existing,
      auth,
      now,
    );
    const updatedStudent =
      await StudentModel.findOneAndUpdate(
        filter,
        {
          $set: updates,
        },
        {
          returnDocument: "after",
          runValidators: true,
          upsert: false,
          strict: true,
        },
      )
        .select(PROFILE_PROJECTION)
        .lean()
        .maxTimeMS(8000)
        .exec();
    if (!updatedStudent) {
      throw new ProfileError(
        409,
        "PROFILE_UPDATE_CONFLICT",
        "Your account information has changed. Refresh your profile and try again.",
      );
    }
    const student = asRecord(
      updatedStudent,
    );
    assertStudentAccess(
      student,
      auth,
      Date.now(),
    );
    return await createProfileResponse(
      student,
      requestId,
      "Student profile updated successfully.",
      auth,
    );
  } catch (error) {
    return errorResponse(
      error,
      requestId,
    );
  }
}
export async function HEAD(
  request: Request,
) {
  const result = await GET(request);
  return new NextResponse(null, {
    status: result.status,
    headers: result.headers,
  });
}
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "GET, HEAD, PUT, OPTIONS",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
function methodNotAllowed() {
  return response(
    {
      success: false,
      code: "METHOD_NOT_ALLOWED",
      message:
        "Use GET to read the student profile or PUT to update permitted profile fields.",
    },
    405,
    randomUUID(),
    {
      Allow: "GET, HEAD, PUT, OPTIONS",
    },
  );
}
export async function POST() {
  return methodNotAllowed();
}
export async function PATCH() {
  return methodNotAllowed();
}
export async function DELETE() {
  return methodNotAllowed();
}
