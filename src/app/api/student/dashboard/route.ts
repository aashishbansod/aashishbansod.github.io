import { isPlacementModuleEnabled } from "@/lib/placement-access.server";
import "server-only";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isValidObjectId } from "mongoose";
import { randomUUID } from "node:crypto";
import connectDB, { connectStudentDB } from "@/lib/db";
import { listWeeklyAssessments } from "@/services/weekly-assessment.service";
import { getVerifiedStudentProgress, type VerifiedStudentProgress } from "@/services/student-progress.service";
import { getCertificateModel, CERTIFICATE_VALIDATION_SELECT, canAccessCertificateWithLiveProgress, serializeStudentCertificate } from "@/models/Certificate";
import { normalizeStudentTaskDomain, listAvailableStudentTasks, type StudentTaskEnrollment } from "@/models/StudentTask";
import StudentModel from "@/models/Student";
import Application from "@/models/Application";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import { getAssessmentAttemptModel, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import { getStudentOperationsModel, isStudentOperationsSessionValid } from "@/models/StudentOperations";
import Payment, {
  hasVerifiedPaymentEvidence,
  hasPaymentSelectionIdentity,
  PAYMENT_PLAN_CONFIG,
} from "@/models/Payment";
import {
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  verifyAccessToken,
  getVerifiedStudentDashboardFromToken,
  isStudentDashboardSession,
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
const TIME_ZONE = "Asia/Kolkata";
const PLAN_CONFIG = {
  ONE_MONTH: { ...PAYMENT_PLAN_CONFIG.ONE_MONTH, durationMonths: 1, currency: "INR" },
  THREE_MONTHS: { ...PAYMENT_PLAN_CONFIG.THREE_MONTHS, durationMonths: 3, currency: "INR" },
  SIX_MONTHS: { ...PAYMENT_PLAN_CONFIG.SIX_MONTHS, durationMonths: 6, currency: "INR" },
} as const;
const NO_STORE_HEADERS = {
  "Cache-Control":
    "private, no-store, no-cache, max-age=0, must-revalidate",
  "CDN-Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Resource-Policy": "same-origin",
  Vary: "Cookie, Origin, Sec-Fetch-Site",
};
const STUDENT_PROJECTION = [
  "_id",
  "flowVersion",
  "applicantId",
  "selectionAssessmentId",
  "selectionAttemptId",
  "selectionAssessmentDomain",
  "assessmentPassingScore",
  "resultDeclaredAt",
  "paymentCompletedAt",
  "initialCredentialsRevokedAt",
  "studentId",
  "applicationId",
  "internshipId",
  "emailVerified",
  "adminApprovedBy",
  "adminApprovedAt",
  "accountLocked",
  "lockedUntil",
  "dashboardStudentId",
  "internId",
  "permanentInternId",
  "fullName",
  "email",
  "phone",
  "profileImage",
  "collegeName",
  "university",
  "course",
  "branchStream",
  "year",
  "semester",
  "applicationStatus",
  "adminApprovalStatus",
  "assessmentStatus",
  "assessmentScore",
  "resultStatus",
  "paymentStatus",
  "paymentAmount",
  "paymentCurrency",
  "paymentVerifiedAt",
  "paymentVerificationSource",
  "paymentReconciliationRequired",
  "paymentRefundAmount",
  "paymentRefundedAt",
  "totalRefundedAmount",
  "razorpayOrderId",
  "razorpayPaymentId",
  "paymentId",
  "studentOpsApprovalStatus",
  "studentOpsStatus",
  "studentOpsApprovedAt",
  "dashboardStatus",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsExpiresAt",
  "dashboardCredentialsEmailSent",
  "dashboardCredentialsEmailSentAt",
  "operationsSyncStatus",
  "studentOpsApprovedBy",
  "dashboardMustChangePassword",
  "dashboardPasswordChangedAt",
  "dashboardAccountLocked",
  "dashboardLockedUntil",
  "dashboardDeactivatedAt",
  "dashboardLastLoginAt",
  "dashboardActivatedAt",
  "internshipTrack",
  "selectedInternshipDomain",
  "internshipDomain",
  "internshipPlan",
  "internshipPlanCode",
  "internshipDurationDays",
  "internshipDurationMonths",
  "internshipStartedAt",
  "internshipEndsAt",
  "internshipCompletedAt",
  "internshipStatus",
  "taskCompletionPercentage",
  "learningProgressPercentage",
  "projectCompletionPercentage",
  "overallProgressPercentage",
  "completedLearningDays",
  "currentLearningDay",
  "totalTasksAssigned",
  "totalTasksSubmitted",
  "totalTasksApproved",
  "attendancePercentage",
  "attendancePresentDays",
  "attendanceAbsentDays",
  "attendanceTotalDays",
  "attendanceDaysPresent",
  "attendanceDaysAbsent",
  "lastAttendanceAt",
  "lastAttendanceMarkedAt",
  "lastAttendanceDate",
  "todayAttendanceStatus",
  "totalCodingProblemsAssigned",
  "totalCodingProblemsApproved",
  "assessmentCurriculum",
  "totalRequiredWeeklyAssessments",
  "weeklyAssessmentStatus",
  "projectStatus",
  "certificateStatus",
  "certificateId",
  "certificateGeneratedAt",
  "dashboardCertificateUnlocked",
  "learningStatus",
  "permissions",
  "capabilities",
  "todayTasks",
  "isActive",
  "loginEnabled",
  "sessionVersion",
  "dashboardSessionVersion",
  "tokenVersion",
  "passwordChangedAt",
  "updatedAt",
].join(" ");
class DashboardError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(
    status: number,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "DashboardError";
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
function safeString(
  value: unknown,
  max = 250,
): string {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, max);
}
function firstString(
  ...values: unknown[]
): string {
  for (const value of values) {
    const result = safeString(value);
    if (result) {
      return result;
    }
  }
  return "";
}
function statusValue(value: unknown): string {
  return safeString(value, 60)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}
function numberValue(
  value: unknown,
): number | null {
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
  return Number.isFinite(result) &&
    result >= 0
    ? result
    : null;
}
function integerValue(
  value: unknown,
): number | null {
  const result = numberValue(value);
  return result !== null &&
    Number.isSafeInteger(result)
    ? result
    : null;
}
function percentage(
  value: unknown,
): number | null {
  const result = numberValue(value);
  return result !== null &&
    result <= 100
    ? result
    : null;
}
function dateValue(
  value: unknown,
): Date | null {
  if (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  ) {
    return value;
  }
  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }
  if (value === "") {
    return null;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date
    : null;
}
function iso(value: unknown): string | null {
  return dateValue(value)?.toISOString() ?? null;
}
function timestamp(
  value: unknown,
): number | null {
  return dateValue(value)?.getTime() ?? null;
}
function istDate(date: Date): string {
  const parts = new Intl.DateTimeFormat(
    "en-GB",
    {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    },
  ).formatToParts(date);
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
  const normalized = safeString(value)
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
  const explicitCode = safeString(
    student.internshipPlanCode,
  );
  const primary = normalizePlanCode(
    explicitCode,
  );
  const legacy = normalizePlanCode(
    student.internshipPlan,
  );
  if (
    explicitCode &&
    primary === null
  ) {
    throw new DashboardError(
      409,
      "INVALID_PLAN_CODE",
      "Your internship plan requires verification.",
    );
  }
  if (
    primary &&
    legacy &&
    primary !== legacy
  ) {
    throw new DashboardError(
      409,
      "PLAN_CONFIGURATION_CONFLICT",
      "Your internship plan configuration is inconsistent.",
    );
  }
  const code = primary ?? legacy;
  if (!code) {
    throw new DashboardError(
      409,
      "PLAN_NOT_CONFIGURED",
      "Your internship plan is not configured.",
    );
  }
  const plan = PLAN_CONFIG[code];
  if (
    integerValue(
      student.internshipDurationDays,
    ) !== plan.durationDays
  ) {
    throw new DashboardError(
      409,
      "PLAN_DURATION_MISMATCH",
      "Your internship duration requires verification.",
    );
  }
  const months = integerValue(
    student.internshipDurationMonths,
  );
  if (
    months !== plan.durationMonths
  ) {
    throw new DashboardError(
      409,
      "PLAN_MONTHS_MISMATCH",
      "Your internship plan requires verification.",
    );
  }
  return plan;
}
function json(
  body: SafeRecord,
  status = 200,
  requestId: string = randomUUID(),
  extraHeaders: Record<string, string> = {},
): NextResponse {
  return NextResponse.json(
    {
      ...body,
      requestId,
    },
    {
      status,
      headers: {
        ...NO_STORE_HEADERS,
        "X-Request-Id": requestId,
        ...extraHeaders,
      },
    },
  );
}
function errorResponse(
  error: unknown,
  requestId: string,
): NextResponse {
  if (error instanceof DashboardError) {
    return json(
      {
        success: false,
        code: error.code,
        message: error.message,
        requiresLogin: error.status === 401,
        retryable: error.status >= 500 || error.code === "ENROLLMENT_CHANGED",
        enrollmentSyncRequired: error.code === "ENROLLMENT_SYNC_REQUIRED",
      },
      error.status,
      requestId,
      error.status >= 500
        ? {
            "Retry-After": "5",
          }
        : {},
    );
  }
  const source = asRecord(error);
  console.error("[Student Dashboard]", {
    requestId,
    name:
      error instanceof Error
        ? error.name
        : "UnknownError",
    code:
      typeof source.code === "string" ||
      typeof source.code === "number"
        ? String(source.code)
        : undefined,
  });
  return json(
    {
      success: false,
      code: "DASHBOARD_SERVICE_UNAVAILABLE",
      message:
        "Your internship workspace is temporarily unavailable. Please try again.",
      retryable: true,
    },
    503,
    requestId,
    {
      "Retry-After": "5",
    },
  );
}
function assertOrigin(
  request: Request,
  mutation = false,
): void {
  const fetchSite = request.headers.get(
    "sec-fetch-site",
  );
  if (
    fetchSite === "cross-site" ||
    fetchSite === "same-site"
  ) {
    throw new DashboardError(
      403,
      "INVALID_REQUEST_ORIGIN",
      "Request origin could not be verified.",
    );
  }
  const origin = request.headers.get(
    "origin",
  );
  if (!origin) {
    if (mutation) {
      throw new DashboardError(
        403,
        "REQUEST_ORIGIN_REQUIRED",
        "A verified request origin is required.",
      );
    }
    return;
  }
  const allowed = new Set<string>(["https://cncareers.me", "https://www.cncareers.me"]);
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
        allowed.add(url.origin);
      }
    } catch {
      continue;
    }
  }
  if (
    process.env.NODE_ENV !== "production"
  ) {
    const url = new URL(request.url);
    if (
      ["localhost", "127.0.0.1"].includes(
        url.hostname,
      )
    ) {
      allowed.add(url.origin);
    }
  }
  if (!allowed.has(origin) || origin !== new URL(request.url).origin) {
    throw new DashboardError(
      403,
      "INVALID_REQUEST_ORIGIN",
      "Request origin could not be verified.",
    );
  }
}
async function authenticateDashboardStudent() {
  const cookieStore = await cookies();
  const token = cookieStore.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME).length === 1 ? cookieStore.get(STUDENT_DASHBOARD_AUTH_COOKIE_NAME)?.value : undefined;
  if (!token || token.length > 8192) {
    throw new DashboardError(
      401,
      "DASHBOARD_AUTH_REQUIRED",
      "Please sign in to your student dashboard.",
    );
  }
  let payload: ReturnType<
    typeof verifyAccessToken
  >;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw new DashboardError(
      401,
      "INVALID_DASHBOARD_SESSION",
      "Your dashboard session is invalid or expired.",
    );
  }
  if (
    !payload ||
    !isStudentDashboardSession({
      id: payload.sub,
      identifier: payload.identifier,
      role: payload.role,
      adminRole: payload.adminRole,
      sessionType: payload.sessionType,
      sessionId: payload.jti,
      sessionVersion: payload.sessionVersion,
    })
  ) {
    throw new DashboardError(
      401,
      "INVALID_DASHBOARD_SESSION",
      "Your dashboard session is invalid or expired.",
    );
  }
  if (
    !payload.sub ||
    !isValidObjectId(payload.sub) || !/^[a-f0-9]{24}$/.test(payload.sub)
  ) {
    throw new DashboardError(
      401,
      "INVALID_DASHBOARD_IDENTITY",
      "Your dashboard identity is invalid.",
    );
  }
  const verifiedSession = await getVerifiedStudentDashboardFromToken(token);
  if (!verifiedSession || verifiedSession.id !== payload.sub) {
    throw new DashboardError(401, "INVALID_DASHBOARD_SESSION", "Please sign in again using your current Intern ID.");
  }
  await connectDB();
  const student = await StudentModel.findById(
    payload.sub,
  )
    .select(STUDENT_PROJECTION)
    .lean()
    .maxTimeMS(8000)
    .exec();
  if (!student) {
    throw new DashboardError(
      401,
      "STUDENT_ACCOUNT_NOT_FOUND",
      "Your student account was not found.",
    );
  }
  const record = asRecord(student);
  const claims = asRecord(payload);
  const now = Date.now();
  if (
    String(record._id ?? "") !== payload.sub
  ) {
    throw new DashboardError(
      403,
      "STUDENT_IDENTITY_MISMATCH",
      "Your student identity could not be verified.",
    );
  }
  if (
    record.isActive !== true ||
    record.emailVerified !== true ||
    (integerValue(record.flowVersion) !== 2 && (
      record.loginEnabled === false ||
      (record.accountLocked === true && (timestamp(record.lockedUntil) ?? Infinity) > now) ||
      (timestamp(record.lockedUntil) ?? 0) > now
    ))
  ) {
    throw new DashboardError(
      403,
      "STUDENT_ACCOUNT_DISABLED",
      "Your student account is inactive.",
    );
  }
  for (const field of [
    ...(integerValue(record.flowVersion) === 2 ? [] : ["tokenVersion"]),
  ]) {
    const stored = integerValue(
      record[field],
    );
    const provided = integerValue(
      claims[field],
    );
    if (
      stored !== null &&
      (
        (
          provided !== null &&
          provided !== stored
        ) ||
        (
          stored > 0 &&
          provided === null
        )
      )
    ) {
      throw new DashboardError(
        401,
        "DASHBOARD_SESSION_REVOKED",
        "Please sign in again to renew your session.",
      );
    }
  }
  const issuedAt = integerValue(
    claims.iat,
  );
  const expiresAt = integerValue(
    claims.exp,
  );
  if (
    issuedAt === null ||
    expiresAt === null ||
    issuedAt * 1000 > now ||
    expiresAt <= issuedAt ||
    expiresAt * 1000 <= now
  ) {
    throw new DashboardError(
      401,
      "DASHBOARD_SESSION_EXPIRED",
      "Your dashboard session has expired.",
    );
  }
  const passwordChangedAt = timestamp(
    integerValue(record.flowVersion) === 2 ? record.dashboardPasswordChangedAt : record.passwordChangedAt,
  );
  if (
    passwordChangedAt !== null &&
    issuedAt * 1000 + 999 <
      passwordChangedAt
  ) {
    throw new DashboardError(
      401,
      "DASHBOARD_SESSION_REVOKED",
      "Please sign in again after your password change.",
    );
  }
  const lockedUntil = timestamp(
    record.dashboardLockedUntil,
  );
  if (
    (record.dashboardAccountLocked === true && lockedUntil === null) ||
    (lockedUntil !== null && lockedUntil > now)
  ) {
    throw new DashboardError(
      423,
      "DASHBOARD_ACCOUNT_LOCKED",
      "Your dashboard account is temporarily locked.",
    );
  }
  if (
    record.dashboardDeactivatedAt
  ) {
    throw new DashboardError(
      403,
      "DASHBOARD_DEACTIVATED",
      "Your internship workspace has been deactivated.",
    );
  }
  if (
    record.dashboardLoginEnabled !== true ||
    record.dashboardCredentialsGenerated !== true
  ) {
    throw new DashboardError(
      403,
      "DASHBOARD_NOT_ACTIVATED",
      "Your internship workspace is not activated.",
    );
  }
  const generatedAt = timestamp(record.dashboardCredentialsGeneratedAt);
  const internshipStart = timestamp(record.internshipStartedAt);
  const internshipEnd = timestamp(record.internshipEndsAt);
  if (internshipStart === null || internshipEnd === null || internshipEnd - internshipStart !== resolvePlan(record).durationDays * DAY_MS) {
    throw new DashboardError(409, "INVALID_INTERNSHIP_PERIOD", "Your internship period requires verification.");
  }
  if (now < internshipStart || now >= internshipEnd) {
    throw new DashboardError(403, "INTERNSHIP_NOT_ACTIVE", "Your internship access period is not active.");
  }
  if (generatedAt === null || generatedAt > now || generatedAt >= internshipEnd || timestamp(record.dashboardCredentialsExpiresAt) !== internshipEnd) {
    throw new DashboardError(409, "ENROLLMENT_SYNC_REQUIRED", "Your dashboard credential generation requires verification.");
  }
  if (record.dashboardMustChangePassword === true) {
    throw new DashboardError(403, "PASSWORD_CHANGE_REQUIRED", "Change your initial password before accessing training.");
  }
  if (record.dashboardMustChangePassword !== false) {
    throw new DashboardError(409, "ENROLLMENT_SYNC_REQUIRED", "Your dashboard password status requires verification.");
  }
  if (expiresAt * 1000 > internshipEnd) {
    throw new DashboardError(401, "DASHBOARD_SESSION_REVOKED", "Please sign in again to renew your session.");
  }
  const changedAt = timestamp(record.dashboardPasswordChangedAt);
  if (generatedAt === null || generatedAt > now || changedAt === null ||
      changedAt < generatedAt || changedAt > now || changedAt > issuedAt * 1000 + 999) {
    throw new DashboardError(401, "DASHBOARD_SESSION_REVOKED", "Your dashboard credentials require verification. Please sign in again or contact Student Operations.");
  }
  if (record.operationsSyncStatus !== "synced") {
    throw new DashboardError(409, "ENROLLMENT_SYNC_REQUIRED", "Your enrollment requires secure synchronization by Student Operations.");
  }
  const deliveredAt = timestamp(record.dashboardCredentialsEmailSentAt);
  if (record.dashboardCredentialsEmailSent !== true || deliveredAt === null || deliveredAt < generatedAt || deliveredAt > now) {
    throw new DashboardError(409, "ENROLLMENT_SYNC_REQUIRED", "Credential delivery requires verification by Student Operations.");
  }
  const model = await getStudentOperationsModel();
  const operationsRecords = await model.find({ mainStudentId: payload.sub })
    .limit(2).maxTimeMS(8000).lean().exec();
  const operations = operationsRecords[0];
  const version = integerValue(claims.sessionVersion);
  if (version === null || integerValue(record.dashboardSessionVersion) !== version || (operations && integerValue(operations.dashboardSessionVersion) !== version)) {
    throw new DashboardError(401, "DASHBOARD_SESSION_REVOKED", "Please sign in again using your current dashboard credentials.");
  }
  if (
    operationsRecords.length !== 1 ||
    !operations ||
    version === null ||
    !isStudentOperationsSessionValid(operations, version, new Date(issuedAt * 1000), new Date()) ||
    operations.dashboardMustChangePassword !== false ||
    String(operations.adminApprovedBy ?? "") !== String(record.adminApprovedBy ?? "") ||
    timestamp(operations.adminApprovedAt) !== timestamp(record.adminApprovedAt) ||
    integerValue(operations.assessmentScore) !== integerValue(record.assessmentScore) ||
    operations.internshipDurationMonths !== record.internshipDurationMonths ||
    operations.dashboardCredentialsEmailSent !== true ||
    timestamp(operations.dashboardCredentialsEmailSentAt) !== deliveredAt ||
    !/^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(safeString(record.dashboardStudentId)) ||
    timestamp(operations.dashboardCredentialsGeneratedAt) !== generatedAt ||
    timestamp(operations.dashboardCredentialsExpiresAt) !== internshipEnd ||
    String(operations.studentOpsApprovedBy ?? "") !== String(record.studentOpsApprovedBy ?? "") ||
    timestamp(operations.studentOpsApprovedAt) !== timestamp(record.studentOpsApprovedAt) ||
    timestamp(operations.dashboardPasswordChangedAt) !== changedAt ||
    timestamp(operations.dashboardPasswordChangedAt) === null ||
    (timestamp(operations.dashboardPasswordChangedAt) ?? Infinity) > issuedAt * 1000 + 999 ||
    !safeString(record.dashboardStudentId) ||
    operations.dashboardStudentId !== record.dashboardStudentId ||
    String(operations.applicationId ?? "") !== String(record.applicationId ?? "") ||
    (integerValue(record.flowVersion) === 2 && (
      !safeString(record.applicantId) ||
      safeString(operations.applicantId) !== safeString(record.applicantId) ||
      safeString(record.dashboardStudentId).toUpperCase() === safeString(record.applicantId).toUpperCase() ||
      safeString(record.dashboardStudentId).toUpperCase() === safeString(record.studentId).toUpperCase()
    )) ||
    String(operations.internshipId ?? "") !== String(record.internshipId ?? "") ||
    operations.studentId !== record.studentId ||
    operations.internshipDurationDays !== record.internshipDurationDays ||
    payload.identifier !== record.dashboardStudentId ||
    safeString(operations.email, 254).toLowerCase() !== safeString(record.email, 254).toLowerCase() ||
    operations.internshipPlanCode !== resolvePlan(record).code ||
    operations.razorpayOrderId !== record.razorpayOrderId ||
    operations.razorpayPaymentId !== record.razorpayPaymentId ||
    timestamp(operations.internshipStartedAt) !== timestamp(record.internshipStartedAt) ||
    timestamp(operations.internshipEndsAt) !== timestamp(record.internshipEndsAt) ||
    normalizeStudentTaskDomain(operations.internshipTrack) !== normalizeStudentTaskDomain(firstString(record.internshipTrack, record.selectedInternshipDomain, record.internshipDomain)) ||
    integerValue(record.dashboardSessionVersion) !== version
  ) {
    throw new DashboardError(409, "ENROLLMENT_SYNC_REQUIRED", "Your internship authorization requires secure synchronization by Student Operations.");
  }
  const source = asRecord(operations);
  record.operationsRevisionAt = timestamp(source.updatedAt);
  if (record.operationsRevisionAt === null || timestamp(record.updatedAt) === null) {
    throw new DashboardError(409, "ENROLLMENT_SYNC_REQUIRED", "Your enrollment revision requires verification.");
  }
  for (const field of [
    "attendanceDaysPresent", "attendanceDaysAbsent", "attendancePercentage",
    "lastAttendanceAt", "lastAttendanceDate", "attendanceLoginDates",
    "learningStatus", "learningProgressPercentage", "taskCompletionPercentage",
    "currentLearningDay", "completedLearningDays", "totalTasksAssigned",
    "totalTasksSubmitted", "totalTasksApproved", "weeklyAssessmentStatus",
    "projectStatus", "certificateStatus", "certificateId", "certificateGeneratedAt"
  ]) {
    record[field] = source[field];
  }
  return {
    student: record,
    operationsUpdatedAt: timestamp(source.updatedAt),
    userId: payload.sub,
    sessionExpiresAt: new Date(
      expiresAt * 1000,
    ).toISOString(),
  };
}
async function verifyPaymentLedger(
  student: SafeRecord,
  plan: ReturnType<typeof resolvePlan>,
) {
  const orderId = safeString(
    student.razorpayOrderId,
  );
  const paymentId = firstString(
    student.razorpayPaymentId,
    student.paymentId,
  );
  const email = safeString(
    student.email,
    254,
  ).toLowerCase();
  const studentId = safeString(
    student.studentId,
  );
  const applicationId = safeString(
    student.applicationId,
  );
  if (
    !/^order_[A-Za-z0-9]+$/.test(orderId) ||
    !/^pay_[A-Za-z0-9]+$/.test(paymentId) ||
    !email
  ) {
    throw new DashboardError(
      403,
      "PAYMENT_EVIDENCE_REQUIRED",
      "Your enrollment verification is incomplete.",
    );
  }
  const records = await Payment.find({
    $or: [{ orderId }, { paymentId }],
  })
    .limit(2)
    .maxTimeMS(8000)
    .exec();
  if (records.length !== 1) {
    throw new DashboardError(
      403,
      "PAYMENT_RECONCILIATION_REQUIRED",
      "Your enrollment requires verification by Student Operations.",
    );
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
      safeString(record.applicationId) ===
        applicationId
    );
  const emailMatches =
    safeString(record.email, 254)
      .toLowerCase() === email;
  const planMatches =
    normalizePlanCode(record.planCode) ===
      plan.code &&
    integerValue(record.planDurationDays) ===
      plan.durationDays &&
    numberValue(record.amount) ===
      plan.amount &&
    safeString(record.currency)
      .toUpperCase() === "INR";
  const reconciliationRequired =
    record.reconciliationRequired !== false ||
    student.paymentReconciliationRequired !== false ||
    [
      "pending",
      "processing",
      "failed",
    ].includes(
      statusValue(
        record.reconciliationStatus,
      ),
    );
  const invalidRefundEvidence = [record.totalRefundedAmount, record.totalRefundedAmountInPaise, student.paymentRefundAmount, student.totalRefundedAmount].some(value => value != null && numberValue(value) === null);
  const refunded = invalidRefundEvidence ||
    statusValue(record.status) ===
      "refunded" ||
    (numberValue(
      record.totalRefundedAmount,
    ) ?? 0) !== 0 ||
    (numberValue(
      record.totalRefundedAmountInPaise,
    ) ?? 0) !== 0 ||
    (numberValue(
      student.paymentRefundAmount,
    ) ?? 0) !== 0 ||
    (numberValue(
      student.totalRefundedAmount,
    ) ?? 0) !== 0;
  if (
    timestamp(record.updatedAt) === null ||
    record.orderId !== orderId ||
    record.verificationSource !== student.paymentVerificationSource ||
    numberValue(student.paymentAmount) !== plan.amount ||
    student.paymentCurrency !== "INR" ||
    timestamp(student.paymentVerifiedAt) === null ||
    (timestamp(student.paymentVerifiedAt) ?? Infinity) > Date.now() ||
    !!student.paymentRefundedAt ||
    record.paymentId !== paymentId ||
    !/^[a-f0-9]{24}$/.test(safeString(student.internshipId)) ||
    safeString(record.internshipId) !== safeString(student.internshipId) ||
    !ownerMatches ||
    !applicationMatches ||
    !emailMatches ||
    !planMatches ||
    normalizeStudentTaskDomain(safeString(record.internship)) !== normalizeStudentTaskDomain(firstString(student.internshipTrack, student.selectedInternshipDomain, student.internshipDomain)) ||
    reconciliationRequired ||
    refunded ||
    record.archivedAt ||
    statusValue(record.status) !==
      "success" ||
    statusValue(
      record.adminReviewStatus,
    ) === "rejected" ||
    (student.flowVersion === 2 && (!hasPaymentSelectionIdentity(payment) || record.applicantId !== student.applicantId || String(record.selectionAssessmentId) !== String(student.selectionAssessmentId) || String(record.selectionAttemptId) !== String(student.selectionAttemptId) || record.selectionScore !== student.assessmentScore || record.selectionPassingMarks !== student.assessmentPassingScore || timestamp(record.selectionResultDeclaredAt) !== timestamp(student.resultDeclaredAt))) ||
    !hasVerifiedPaymentEvidence(payment)
  ) {
    throw new DashboardError(
      403,
      "ENROLLMENT_VERIFICATION_REQUIRED",
      "Your internship enrollment requires verification.",
    );
  }
  return {
    verified: true,
    revision: timestamp(record.updatedAt),
    verifiedAt: iso(record.verifiedAt),
    verificationSource: safeString(
      record.verificationSource,
    ),
  };
}
async function verifyOfficialEnrollment(student: SafeRecord, plan: ReturnType<typeof resolvePlan>) {
  if (student.flowVersion !== 2) return;
  const domain = normalizeAssessmentDomain(firstString(student.selectionAssessmentDomain));
  const attemptId = String(student.selectionAttemptId ?? "");
  const assessmentId = String(student.selectionAssessmentId ?? "");
  if (!domain || domain !== normalizeAssessmentDomain(firstString(student.internshipTrack, student.selectedInternshipDomain, student.internshipDomain)) || !/^[a-f0-9]{24}$/i.test(attemptId) || !/^[a-f0-9]{24}$/i.test(assessmentId) || !safeString(student.applicantId) || !safeString(student.applicationId)) {
    throw new DashboardError(409, "ENROLLMENT_SYNC_REQUIRED", "Official enrollment identity requires verification.");
  }
  const Attempt = await getAssessmentAttemptModel();
  const [attempt, applications] = await Promise.all([
    Attempt.findOne({ _id: attemptId, studentId: String(student._id), flowVersion: 2 }).select("+answerKey").maxTimeMS(8000).exec(),
    Application.find({ applicationId: safeString(student.applicationId), flowVersion: 2 }).limit(2).maxTimeMS(8000).lean().exec(),
  ]);
  const app = asRecord(applications[0]);
  if (!attempt || !hasOfficialAssessmentEvidence(attempt) || attempt.status !== "passed" || attempt.applicationId !== student.applicationId || attempt.applicantId !== student.applicantId || String(attempt.assessmentRef) !== assessmentId || attempt.domainKey !== domain || attempt.totalScore !== student.assessmentScore || attempt.passingMarks !== 36 || student.assessmentPassingScore !== 36 || timestamp(attempt.resultDeclaredAt) !== timestamp(student.resultDeclaredAt) || timestamp(attempt.resultSynchronizedAt) !== timestamp(attempt.resultDeclaredAt) || applications.length !== 1 || app.status !== "approved" || app.emailVerified !== true || app.applicantId !== student.applicantId || app.studentId !== student.studentId || safeString(app.email, 254).toLowerCase() !== safeString(student.email, 254).toLowerCase() || String(app.approvedBy) !== String(student.adminApprovedBy) || timestamp(app.approvedAt) !== timestamp(student.adminApprovedAt) || app.assessmentStatus !== "passed" || String(app.selectionAttemptId) !== attemptId || String(app.selectionAssessmentId) !== assessmentId || app.selectionAssessmentMarks !== student.assessmentScore || app.selectionPassingMarks !== 36 || timestamp(app.selectionCompletedAt) !== timestamp(student.resultDeclaredAt) || normalizeAssessmentDomain(firstString(app.internshipDomain, app.internshipTrack)) !== domain || app.planCode !== plan.code || String(app.internshipId) !== String(student.internshipId) || app.paymentStatus !== "paid" || app.paymentId !== student.razorpayPaymentId || timestamp(app.paymentPaidAt) === null || timestamp(app.paymentPaidAt) !== timestamp(student.paymentCompletedAt)) {
    throw new DashboardError(409, "ENROLLMENT_SYNC_REQUIRED", "Official application, assessment or payment records require synchronization.");
  }
}
async function authorizeWorkspace(
  student: SafeRecord,
  now: Date,
) {
  const plan = resolvePlan(student);
  const applicationApproved =
    statusValue(
      student.applicationStatus,
    ) === "approved";
  const explicitAdminStatus = statusValue(
    student.adminApprovalStatus,
  );
  if (
    !applicationApproved ||
    !/^[a-f0-9]{24}$/i.test(String(student.adminApprovedBy ?? "")) ||
    timestamp(student.adminApprovedAt) === null ||
    (timestamp(student.adminApprovedAt) ?? Infinity) > now.getTime() ||
    (
      explicitAdminStatus !== "approved"
    )
  ) {
    throw new DashboardError(
      403,
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Your application requires Main Admin approval.",
    );
  }
  if (
    !["passed", "evaluated"].includes(
      statusValue(student.assessmentStatus),
    ) ||
    statusValue(student.resultStatus) !==
      "passed" ||
    typeof student.assessmentScore !== "number" ||
    !Number.isSafeInteger(student.assessmentScore) ||
    student.assessmentScore < 36 || student.assessmentScore > 90
  ) {
    throw new DashboardError(
      403,
      "ASSESSMENT_NOT_PASSED",
      "Your qualifying assessment is incomplete.",
    );
  }
  if (
    statusValue(
      student.studentOpsApprovalStatus,
    ) !== "approved" ||
    !/^[a-f0-9]{24}$/i.test(String(student.studentOpsApprovedBy ?? "")) ||
    timestamp(student.studentOpsApprovedAt) === null ||
    (timestamp(student.studentOpsApprovedAt) ?? Infinity) > now.getTime()
  ) {
    throw new DashboardError(
      403,
      "OPERATIONS_APPROVAL_REQUIRED",
      "Your internship requires Student Operations approval.",
    );
  }
  const internshipStatus = statusValue(
    student.internshipStatus,
  );
  const dashboardStatus = statusValue(
    student.dashboardStatus,
  );
  const operationsStatus = statusValue(
    student.studentOpsStatus,
  );
  if (
    !["active", "completed"].includes(
      internshipStatus,
    ) ||
    !["active", "completed"].includes(
      dashboardStatus,
    ) ||
    !["active", "completed"].includes(
      operationsStatus,
    )
  ) {
    throw new DashboardError(
      403,
      "WORKSPACE_NOT_ACTIVE",
      "Your internship workspace is not currently active.",
    );
  }
  const domain = firstString(
    student.internshipTrack,
    student.selectedInternshipDomain,
    student.internshipDomain,
  );
  const internId = firstString(
    student.dashboardStudentId,
    student.internId,
    student.permanentInternId,
  );
  if (!domain || !/^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(internId)) {
    throw new DashboardError(
      409,
      "WORKSPACE_CONFIGURATION_REQUIRED",
      "Your internship domain or Intern ID requires configuration.",
    );
  }
  const start = dateValue(
    student.internshipStartedAt,
  );
  const end = dateValue(
    student.internshipEndsAt,
  );
  if (
    !start ||
    !end ||
    end.getTime() - start.getTime() !==
      plan.durationDays * DAY_MS
  ) {
    throw new DashboardError(
      409,
      "INVALID_INTERNSHIP_PERIOD",
      "Your internship period requires verification.",
    );
  }
  if (
    now.getTime() < start.getTime()
  ) {
    throw new DashboardError(
      403,
      "INTERNSHIP_NOT_STARTED",
      "Your internship has not started yet.",
    );
  }
  const completed =
    internshipStatus === "completed" &&
    operationsStatus === "completed";
  if (
    !completed &&
    now.getTime() >= end.getTime()
  ) {
    throw new DashboardError(
      403,
      "INTERNSHIP_EXPIRED",
      "Your internship access period has ended.",
    );
  }
  if (completed && (now.getTime() < end.getTime() || timestamp(student.internshipCompletedAt) === null || (timestamp(student.internshipCompletedAt) ?? Infinity) > now.getTime() || (timestamp(student.internshipCompletedAt) ?? 0) < end.getTime())) {
    throw new DashboardError(409, "WORKSPACE_STATUS_CONFLICT", "Your internship completion requires verification.");
  }
  const active =
    !completed &&
    internshipStatus === "active" &&
    dashboardStatus === "active" &&
    operationsStatus === "active" &&
    now.getTime() < end.getTime();
  if (!active && !completed) {
    throw new DashboardError(
      409,
      "WORKSPACE_STATUS_CONFLICT",
      "Your internship status requires synchronization.",
    );
  }
  if (statusValue(student.paymentStatus) !== "paid") throw new DashboardError(403, "PAYMENT_NOT_VERIFIED", "Your enrollment payment requires verification.");
  const [payment] = await Promise.all([verifyPaymentLedger(student, plan), verifyOfficialEnrollment(student, plan)]);
  const currentDay = Math.min(
    plan.durationDays,
    Math.max(
      1,
      Math.floor(
        (
          now.getTime() -
          start.getTime()
        ) / DAY_MS,
      ) + 1,
    ),
  );
  return {
    plan,
    domain,
    internId,
    start,
    end,
    active,
    completed,
    currentDay,
    payment,
    internshipStatus,
    dashboardStatus,
    operationsStatus,
    daysRemaining: completed
      ? 0
      : Math.max(
          0,
          Math.ceil(
            (
              end.getTime() -
              now.getTime()
            ) / DAY_MS,
          ),
        ),
  };
}
type Workspace = Awaited<
  ReturnType<typeof authorizeWorkspace>
>;
function buildAttendance(student: SafeRecord, workspace: Workspace, now: Date) {
  const date = istDate(now);
  const lastMarkedAt = dateValue(student.lastAttendanceAt);
  const dates = Array.isArray(student.attendanceLoginDates)
    ? student.attendanceLoginDates : [];
  const presentDays = integerValue(student.attendanceDaysPresent);
  const absentDays = integerValue(student.attendanceDaysAbsent);
  const totalDays = presentDays !== null && absentDays !== null
    ? presentDays + absentDays : null;
  const validCounts = totalDays !== null && totalDays <= workspace.plan.durationDays &&
    presentDays !== null && dates.length === presentDays &&
    new Set(dates).size === dates.length &&
    dates.every((value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= istDate(workspace.start) && value <= date && value <= istDate(new Date(workspace.end.getTime() - 1)));
  const markedToday = validCounts && dates.includes(date) &&
    student.lastAttendanceDate === date && lastMarkedAt !== null &&
    lastMarkedAt.getTime() <= now.getTime() && istDate(lastMarkedAt) === date;
  const conflicting = dates.includes(date) || student.lastAttendanceDate === date ||
    (lastMarkedAt !== null && istDate(lastMarkedAt) === date);
  return {
    percentage: validCounts && totalDays && presentDays !== null
      ? Math.round(presentDays / totalDays * 10000) / 100 : null,
    presentDays: validCounts ? presentDays : null,
    absentDays: validCounts ? absentDays : null,
    totalDays: validCounts ? totalDays : null,
    lastMarkedAt: iso(lastMarkedAt),
    reconciliationRequired: !validCounts || (conflicting && !markedToday),
    today: {
      date,
      status: markedToday ? "present" : !validCounts || conflicting ? "unavailable" : "not-marked",
      persisted: markedToday,
      saved: markedToday,
      markedAt: markedToday ? iso(lastMarkedAt) : null,
      canMark: false,
    },
    timeZone: TIME_ZONE,
    source: "student-operations",
  };
}
function buildPermissions(
  student: SafeRecord,
  workspace: Workspace,
  placementModuleEnabled: boolean,
) {
  const stored = asRecord(
    student.permissions,
  );
  const capabilities = asRecord(
    student.capabilities,
  );
  const readable =
    workspace.active ||
    workspace.completed;
  const certificateUnlocked: boolean = false;
  return {
    dashboard: readable,
    profile: readable,
    progress: readable,
    tasks:
      workspace.active &&
      stored.tasks !== false,
    attendance:
      workspace.active &&
      stored.attendance !== false,
    coding:
      workspace.active &&
      stored.coding !== false &&
      capabilities.codingWorkspace !== false,
    assessments:
      workspace.active &&
      stored.assessments !== false &&
      capabilities.weeklyAssessmentWorkspace !== false,
    projects:
      workspace.active &&
      stored.projects !== false &&
      capabilities.projectWorkspace !== false,
    placement:
      placementModuleEnabled && workspace.active &&
      stored.placement !== false &&
      capabilities.placementWorkspace !== false,
    certificates:
      certificateUnlocked &&
      stored.certificates !== false,
  };
}
function sanitizeTasks(
  value: unknown,
  workspace: Workspace,
): SafeRecord[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const tasks: SafeRecord[] = [];
  const seen = new Set<string>();
  for (const item of value.slice(0, 100)) {
    const source = asRecord(item);
    const id = firstString(
      source.id,
      source.taskId,
      source._id,
    );
    const title = safeString(
      source.title,
      250,
    );
    const domain = firstString(
      source.domain,
      source.track,
      source.internshipDomain,
    );
    const planCode = normalizePlanCode(
      source.planCode,
    );
    const dayNumber = integerValue(
      source.dayNumber,
    );
    if (
      !id ||
      !title ||
      seen.has(id) ||
      !domain ||
      normalizeStudentTaskDomain(domain) !== normalizeStudentTaskDomain(workspace.domain) ||
      planCode !== workspace.plan.code ||
      dayNumber === null ||
      dayNumber < 1 ||
      dayNumber > workspace.currentDay
    ) {
      continue;
    }
    if (
      ![
        "assigned",
        "available",
        "pending",
        "in-progress",
        "submitted",
        "approved",
        "revision-required",
        "completed",
      ].includes(
        statusValue(source.status),
      )
    ) {
      continue;
    }
    seen.add(id);
    tasks.push({
      id,
      title,
      description: safeString(
        source.description,
        3000,
      ),
      domain,
      planCode,
      dayNumber,
      status: statusValue(
        source.status,
      ),
      difficulty: safeString(
        source.difficulty,
        40,
      ),
      estimatedMinutes: integerValue(
        source.estimatedMinutes,
      ),
      dueAt: iso(source.dueAt),
    });
  }
  return tasks;
}
function buildProfile(
  student: SafeRecord,
  workspace: Workspace,
  now: Date,
  sessionExpiresAt: string,
  placementModuleEnabled: boolean,
) {
  const permissions = buildPermissions(
    student,
    workspace,
    placementModuleEnabled,
  );
  const attendance = buildAttendance(
    student,
    workspace,
    now,
  );
  const overallProgress = percentage(
    student.overallProgressPercentage,
  );
  const taskProgress = percentage(
    student.taskCompletionPercentage,
  );
  const learningProgress = percentage(
    student.learningProgressPercentage,
  );
  const projectProgress = percentage(
    student.projectCompletionPercentage,
  );
  const totalTasksAssigned = integerValue(
    student.totalTasksAssigned,
  );
  const totalTasksSubmitted = integerValue(
    student.totalTasksSubmitted,
  );
  const totalTasksApproved = integerValue(
    student.totalTasksApproved,
  );
  const completedLearningDays = integerValue(
    student.completedLearningDays,
  );
  const storedLearningDay = integerValue(
    student.currentLearningDay,
  );
  const currentLearningDay =
    storedLearningDay !== null &&
    storedLearningDay >= 1 &&
    storedLearningDay <=
      workspace.plan.durationDays
      ? storedLearningDay
      : null;
  const tasks = permissions.tasks
    ? sanitizeTasks(
        student.todayTasks,
        workspace,
      )
    : null;
  const todayTasks = tasks?.filter(
    (task) =>
      task.dayNumber ===
      workspace.currentDay,
  ) ?? null;
  const codingAssigned = integerValue(
    student.totalCodingProblemsAssigned,
  );
  const codingApproved = integerValue(
    student.totalCodingProblemsApproved,
  );
  const certificateStatus =
    statusValue(student.certificateStatus) ||
    "not-eligible";
  return {
    id: String(student._id ?? ""),
    studentId: safeString(
      student.studentId,
      100,
    ),
    dashboardStudentId:
      workspace.internId,
    internId:
      workspace.internId,
    permanentInternId:
      workspace.internId,
    fullName:
      safeString(student.fullName, 150) ||
      "Student",
    email: safeString(
      student.email,
      254,
    ).toLowerCase(),
    phone: safeString(
      student.phone,
      25,
    ),
    profileImage: safeString(
      student.profileImage,
      2048,
    ),
    internshipDomain:
      workspace.domain,
    selectedInternshipDomain:
      workspace.domain,
    internshipTrack:
      workspace.domain,
    internshipPlan:
      workspace.plan.name,
    internshipPlanCode:
      workspace.plan.code,
    plan: { ...workspace.plan, amountInPaise: workspace.plan.amount * 100 },
    internshipDurationDays:
      workspace.plan.durationDays,
    internshipDurationMonths:
      workspace.plan.durationMonths,
    internshipStartedAt:
      workspace.start.toISOString(),
    internshipEndsAt:
      workspace.end.toISOString(),
    internshipStatus:
      workspace.internshipStatus,
    dashboardStatus:
      workspace.dashboardStatus,
    studentOpsStatus:
      workspace.operationsStatus,
    studentOpsApprovalStatus:
      "approved",
    workspaceActive:
      workspace.active,
    workspaceCompleted:
      workspace.completed,
    dashboardLoginEnabled:
      true,
    dashboardAccountLocked:
      false,
    dashboardMustChangePassword:
      false,
    mainAdminApproved:
      true,
    assessmentPassed:
      true,
    studentOperationsApproved:
      true,
    paymentVerified:
      true,
    paymentStatus:
      "paid",
    paymentVerifiedAt:
      workspace.payment.verifiedAt,
    paymentReconciliationRequired:
      false,
    calendarDay:
      workspace.currentDay,
    currentLearningDay,
    completedLearningDays,
    learningProgressPercentage:
      learningProgress,
    overallProgressPercentage:
      overallProgress,
    taskCompletionPercentage:
      taskProgress,
    projectCompletionPercentage:
      projectProgress,
    attendancePercentage:
      attendance.percentage,
    attendanceDaysPresent:
      attendance.presentDays,
    attendanceDaysAbsent:
      attendance.absentDays,
    totalTasksAssigned,
    totalTasksSubmitted,
    totalTasksApproved,
    totalCodingProblemsAssigned:
      codingAssigned,
    totalCodingProblemsApproved:
      codingApproved,
    totalRequiredWeeklyAssessments: null,
    totalCompletedWeeklyAssessments: null,
    projectStatus:
      statusValue(student.projectStatus),
    certificateStatus,
    dashboardCertificateUnlocked:
      permissions.certificates,
    education: {
      collegeName: safeString(
        student.collegeName,
        200,
      ),
      university: safeString(
        student.university,
        200,
      ),
      course: safeString(
        student.course,
        160,
      ),
      branchStream: safeString(
        student.branchStream,
        160,
      ),
      year: safeString(
        student.year,
        40,
      ),
      semester: safeString(
        student.semester,
        40,
      ),
    },
    internship: {
      track:
        workspace.domain,
      domain:
        workspace.domain,
      plan:
        workspace.plan.name,
      planCode:
        workspace.plan.code,
      durationDays:
        workspace.plan.durationDays,
      durationMonths:
        workspace.plan.durationMonths,
      startedAt:
        workspace.start.toISOString(),
      endsAt:
        workspace.end.toISOString(),
      status:
        workspace.internshipStatus,
      daysRemaining:
        workspace.daysRemaining,
      currentDay:
        workspace.currentDay,
      totalDays:
        workspace.plan.durationDays,
      active:
        workspace.active,
      completed:
        workspace.completed,
    },
    workflow: {
      applicationStatus:
        statusValue(
          student.applicationStatus,
        ),
      assessmentStatus:
        statusValue(
          student.assessmentStatus,
        ),
      resultStatus:
        statusValue(
          student.resultStatus,
        ),
      paymentStatus:
        "paid",
      studentOpsApprovalStatus:
        "approved",
      studentOpsStatus:
        workspace.operationsStatus,
      dashboardStatus:
        workspace.dashboardStatus,
      mustChangePassword:
        false,
    },
    progress: {
      overall:
        overallProgress,
      tasks:
        taskProgress,
      learning:
        learningProgress,
      projects:
        projectProgress,
      overallProgressPercentage:
        overallProgress,
      learningProgressPercentage:
        learningProgress,
      taskCompletionPercentage:
        taskProgress,
      projectCompletionPercentage:
        projectProgress,
      completedLearningDays,
      currentLearningDay,
      totalLearningDays:
        workspace.plan.durationDays,
      totalTasksAssigned,
      totalTasksSubmitted,
      totalTasksApproved,
      learningStatus:
        statusValue(
          student.learningStatus,
        ),
    },
    attendance,
    todayAttendance:
      attendance.today,
    lastAttendanceDate:
      attendance.today.persisted
        ? attendance.today.date
        : null,
    todayAttendanceStatus:
      attendance.today.status,
    lastAttendanceMarkedAt:
      attendance.lastMarkedAt,
    tasks: {
      available:
        permissions.tasks,
      assigned:
        totalTasksAssigned,
      submitted:
        totalTasksSubmitted,
      approved:
        totalTasksApproved,
      today:
        todayTasks,
      records:
        tasks,
      feedAvailable:
        tasks !== null,
    },
    todayTasks,
    coding: {
      available:
        permissions.coding,
      assigned:
        codingAssigned,
      approved:
        codingApproved,
      executionAvailable:
        false,
    },
    weeklyAssessments: {
      available: permissions.assessments,
      assessmentDay: null,
      unlockIntervalDays: 7,
      timeZone: TIME_ZONE,
      scheduleMode: "enrollment",
      questionCount: 30,
      durationMinutes: 15,
      maximumAttempts: 1,
      passingRequired: false,
      negativeMarking: false,
      resultMode: "admin-approved-answer-key",
      sharedDomainWeekBank: true,
    },
    project: {
      available:
        permissions.projects,
      status:
        statusValue(
          student.projectStatus,
        ),
      progressPercentage:
        projectProgress,
    },
    placement: {
      available:
        permissions.placement,
    },
    certificate: {
      status:
        certificateStatus,
      unlocked:
        permissions.certificates,
      certificateId:
        safeString(
          student.certificateId,
          100,
        ) || null,
      generatedAt:
        iso(
          student.certificateGeneratedAt,
        ),
    },
    account: {
      lastLoginAt:
        iso(
          student.dashboardLastLoginAt,
        ),
      credentialsExpiresAt: workspace.end.toISOString(),
      credentialsValidUntil: workspace.end.toISOString(),
      credentialValidityPolicy: "internship-period",
      initialCredentialsRequired:
        false,
      internshipEndsAt:
        workspace.end.toISOString(),
      sessionExpiresAt,
    },
    permissions,
    capabilities: {
      liveProgress:
        false,
      attendanceRead:
        true,
      automaticAttendance:
        permissions.attendance,
      attendanceEndpoint: null,
      attendanceMethod: null,
      attendanceAction: null,
      dailyTaskWorkspace:
        permissions.tasks,
      codingWorkspace:
        permissions.coding,
      codeExecution:
        false,
      weeklyAssessmentWorkspace:
        permissions.assessments,
      weeklyAssessmentAttempts:
        false,
      projectWorkspace:
        permissions.projects,
      placementWorkspace:
        permissions.placement,
      certificateWorkspace:
        permissions.certificates,
      taskFeedAvailable:
        tasks !== null,
    },
    flow: {
      dashboardAccessAllowed: workspace.active || workspace.completed,
      reconciliationRequired: false,
    },
    authorization: {
      mainAdminApproved:
        true,
      assessmentPassed:
        true,
      paymentVerified:
        true,
      studentOperationsApproved:
        true,
      active:
        workspace.active,
      completed:
        workspace.completed,
      restricted:
        false,
      blockers:
        [],
    },
    serverTime:
      now.toISOString(),
    generatedAt:
      now.toISOString(),
    timeZone:
      TIME_ZONE,
  };
}
async function loadTodayTaskFeed(student: SafeRecord, workspace: Workspace, now: Date) {
  const enrollment: StudentTaskEnrollment = {
    studentId: String(student._id), internId: workspace.internId, domain: workspace.domain,
    planCode: workspace.plan.code, durationDays: workspace.plan.durationDays,
    internshipStartedAt: workspace.start, internshipEndsAt: workspace.end,
    internshipStatus: workspace.internshipStatus, dashboardStatus: workspace.dashboardStatus,
    dashboardLoginEnabled: true, dashboardAccountLocked: false, mainAdminApproved: true,
    assessmentPassed: true, paymentVerified: true, paymentReconciliationRequired: false,
    paymentRefundAmount: 0, studentOperationsApproved: true,
  };
  const connection = await connectStudentDB();
  if (!connection || connection.readyState !== 1) throw new Error("Student database unavailable");
  const result = await listAvailableStudentTasks(connection, enrollment, { page: 1, limit: 20, dayNumber: workspace.currentDay }, now);
  return {
    total: result.total,
    records: sanitizeTasks(result.tasks.filter(task => task.access.unlocked).map(task => ({
      id: task.id, title: task.title, description: task.description, domain: task.domain,
      planCode: task.planCode, dayNumber: task.dayNumber, status: task.status,
      difficulty: task.difficulty, estimatedMinutes: task.estimatedMinutes, dueAt: task.access.dueAt,
    })), workspace) ?? [],
  };
}
async function buildVerifiedProfile(student: SafeRecord, workspace: Workspace, now: Date, sessionExpiresAt: string) {
  const placementModuleEnabled = await isPlacementModuleEnabled();
  const profile = buildProfile(student, workspace, now, sessionExpiresAt, placementModuleEnabled);
  const feedPromise = profile.permissions.tasks && workspace.active
    ? loadTodayTaskFeed(student, workspace, now).catch(() => null)
    : Promise.resolve(null);
  const weeklyPromise = student.assessmentCurriculum !== "five-day" && profile.permissions.assessments && workspace.active
    ? listWeeklyAssessments(String(student._id), 1, 25).catch(() => null)
    : Promise.resolve(null);
  let live: VerifiedStudentProgress | null = null;
  try {
    const result = await getVerifiedStudentProgress(String(student._id));
    if (result.studentId !== String(student._id) || result.internId !== workspace.internId || result.planCode !== workspace.plan.code || result.durationDays !== workspace.plan.durationDays || normalizeStudentTaskDomain(result.domain) !== normalizeStudentTaskDomain(workspace.domain) || timestamp(result.internshipStartedAt) !== workspace.start.getTime() || timestamp(result.internshipEndsAt) !== workspace.end.getTime()) {
      throw new DashboardError(409, "ENROLLMENT_CHANGED", "Your enrollment changed. Refresh your dashboard.");
    }
    live = result;
  } catch (error) {
    if (error instanceof DashboardError) throw error;
    const failure = asRecord(error);
    if (failure.statusCode === 401 || failure.statusCode === 403 || failure.statusCode === 409) {
      throw new DashboardError(Number(failure.statusCode), "PROGRESS_ENROLLMENT_VERIFICATION_REQUIRED", "Your enrollment requires verification by Student Operations.");
    }
  }
  const feed = await feedPromise;
  const verified = live?.progressVerified === true;
  const overall = verified ? percentage(live?.overallProgressPercentage) : null;
  const certificateEligible = Boolean(live && verified && overall === 100 && live.certificateEligible && live.completionEligible && live.durationCompleted && live.blockers.length === 0);
  const certificatePortalAvailable = asRecord(student.permissions).certificates !== false;
  let certificate: ReturnType<typeof serializeStudentCertificate> | null = null;
  let certificateLookupAvailable = false;
  if (certificateEligible && live && certificatePortalAvailable) {
    try {
      const model = await getCertificateModel();
      const records = await model.find({ mainStudentId: String(student._id) }).select(CERTIFICATE_VALIDATION_SELECT).limit(2).maxTimeMS(8000).exec();
      certificateLookupAvailable = records.length <= 1;
      if (records.length === 1 && canAccessCertificateWithLiveProgress(records[0] as unknown as Parameters<typeof canAccessCertificateWithLiveProgress>[0], String(student._id), live)) {
        certificate = serializeStudentCertificate(records[0] as unknown as Parameters<typeof serializeStudentCertificate>[0], String(student._id));
      }
    } catch {
      certificateLookupAvailable = false;
    }
  }
  const unlocked = certificate?.dashboardCertificateUnlocked === true;
  const issued = unlocked && certificate?.status === "issued" && certificate.workflowStatus === "issued";
  const canSubmitForm = unlocked && certificate?.eligibilityApprovalStatus === "approved" && certificate.canSubmitForm === true && !issued;
  const canDownload = issued && certificate?.canDownloadCertificate === true;
  const certificateStatus = certificate?.status ?? (certificateEligible ? "pending" : "not-eligible");
  const certificateSummary = {
    status: certificateStatus,
    unlocked,
    eligible: certificateEligible,
    eligibilityVerified: verified,
    lookupAvailable: certificateLookupAvailable,
    eligibilityApprovalStatus: certificate?.eligibilityApprovalStatus ?? "pending",
    workflowStatus: certificate?.workflowStatus ?? "eligibility-review",
    formStatus: certificate?.formStatus ?? "locked",
    canSubmitForm,
    canDownloadCertificate: canDownload,
    downloadEnabled: canDownload,
    downloadUrl: canDownload ? "/api/student/certificates/download" : null,
    certificateId: issued ? certificate?.certificateId || null : null,
    generatedAt: issued ? certificate?.issueDate ?? null : null,
    issueDate: issued ? certificate?.issueDate ?? null : null,
    emailStatus: issued ? certificate?.emailStatus ?? "not-sent" : "not-sent",
    requiredProgressPercentage: 100,
    mainAdminApprovalRequired: true,
    portalAvailable: certificatePortalAvailable,
    portalUrl: certificatePortalAvailable ? "/student/certificates" : null,
    portalSessionRequired: true,
    credentialValidityPolicy: "separate-student-portal-session",
    planCode: workspace.plan.code,
    durationDays: workspace.plan.durationDays,
  };
  const taskProgress = live?.tasks.progressVerified ? percentage(live.tasks.taskCompletionPercentage) : null;
  const projectProgress = live && !live.projects.blockers.length ? percentage(live.projects.percentage) : null;
  const weekly = await weeklyPromise;
  const coding = live && !live.coding.blockers.length ? live.coding : null;
  const tasks = live?.tasks.progressVerified ? live.tasks : null;
  const weeklyRecords = weekly?.assessments.map(item => ({
    assessmentId: item.id || null,
    weekNumber: item.weekNumber,
    title: item.title,
    startAt: iso(item.startAt),
    dueAt: iso(item.dueAt),
    status: item.calendarStatus === "locked" ? "upcoming" : item.calendarStatus,
    calendarStatus: item.calendarStatus,
    attemptId: item.attemptId,
    answerKeyAvailable: item.answerKeyAvailable,
    canStart: item.canStart,
  })) ?? null;
  const upcoming = weeklyRecords?.filter(item => ["upcoming", "available", "in-progress", "awaiting-publication"].includes(item.status)).sort((a, b) => (timestamp(a.startAt) ?? Infinity) - (timestamp(b.startAt) ?? Infinity))[0];
  const attemptAvailable = workspace.active && profile.permissions.assessments && !!weeklyRecords?.some(item => item.status === "in-progress" || item.canStart);
  const latest = await authenticateDashboardStudent();
  const latestWorkspace = await authorizeWorkspace(latest.student, new Date());
  if (latest.userId !== String(student._id) || latestWorkspace.internId !== workspace.internId || latestWorkspace.plan.code !== workspace.plan.code || latestWorkspace.start.getTime() !== workspace.start.getTime() || latestWorkspace.end.getTime() !== workspace.end.getTime() || latestWorkspace.active !== workspace.active || latestWorkspace.completed !== workspace.completed || latestWorkspace.currentDay !== workspace.currentDay || latestWorkspace.payment.revision !== workspace.payment.revision || latest.sessionExpiresAt !== sessionExpiresAt || timestamp(student.updatedAt) === null || student.operationsRevisionAt === null || timestamp(latest.student.updatedAt) !== timestamp(student.updatedAt) || latest.student.operationsRevisionAt !== student.operationsRevisionAt) throw new DashboardError(409, "ENROLLMENT_CHANGED", "Your enrollment changed. Refresh your dashboard.");
  return {
    ...profile,
    currentLearningDay: workspace.currentDay,
    completedLearningDays: tasks?.totalCompletedTaskDays ?? null,
    overallProgressPercentage: overall,
    learningProgressPercentage: overall,
    taskCompletionPercentage: taskProgress,
    projectCompletionPercentage: projectProgress,
    totalTasksAssigned: tasks?.totalTasksAssigned ?? null,
    totalTasksSubmitted: tasks?.totalTasksSubmitted ?? null,
    totalTasksApproved: tasks?.totalTasksApproved ?? null,
    totalCodingProblemsAssigned: coding?.required ?? null,
    totalCodingProblemsApproved: coding?.solved ?? null,
    totalRequiredWeeklyAssessments: live?.weeklyAssessments.expectedAssessments ?? weekly?.progress.scheduledAssessments ?? null,
    totalCompletedWeeklyAssessments: live?.weeklyAssessments.completedAssessments ?? weekly?.progress.completedAssessments ?? null,
    progress: { ...profile.progress, currentLearningDay: workspace.currentDay, completedLearningDays: tasks?.totalCompletedTaskDays ?? null, weeklyAssessmentCompletionPercentage: live?.weeklyAssessments.completionPercentage ?? weekly?.progress.completionPercentage ?? null, overall, learning: overall, learningProgressPercentage: overall, overallProgressPercentage: overall, tasks: taskProgress, taskCompletionPercentage: taskProgress, projects: projectProgress, projectCompletionPercentage: projectProgress, totalTasksAssigned: tasks?.totalTasksAssigned ?? null, totalTasksSubmitted: tasks?.totalTasksSubmitted ?? null, totalTasksApproved: tasks?.totalTasksApproved ?? null, verified, source: verified ? "verified-module-records" : "unavailable", blockers: live?.blockers ?? ["PROGRESS_UNAVAILABLE"], completionEligible: live?.completionEligible === true, certificateEligible: live?.certificateEligible === true },
    tasks: { ...profile.tasks, assigned: tasks?.totalTasksAssigned ?? null, submitted: tasks?.totalTasksSubmitted ?? null, approved: tasks?.totalTasksApproved ?? null, pendingReview: tasks?.totalTasksPendingReview ?? null, today: feed?.records ?? null, records: feed?.records ?? null, feedAvailable: feed !== null, todayTotal: feed?.total ?? null, feedTruncated: feed !== null && feed.total > feed.records.length },
    todayTasks: feed?.records ?? null,
    coding: { ...profile.coding, assigned: coding?.required ?? null, approved: coding?.solved ?? null },
    weeklyAssessments: {
      ...profile.weeklyAssessments,
      assigned: live?.weeklyAssessments.expectedAssessments ?? weekly?.progress.scheduledAssessments ?? null,
      expectedAssessments: live?.weeklyAssessments.expectedAssessments ?? weekly?.progress.scheduledAssessments ?? null,
      scheduledAssessments: live?.weeklyAssessments.expectedAssessments ?? weekly?.progress.scheduledAssessments ?? null,
      publishedAssessments: weekly?.progress.publishedAssessments ?? null,
      completedAssessments: live?.weeklyAssessments.completedAssessments ?? weekly?.progress.completedAssessments ?? null,
      missedAssessments: weekly?.progress.missedAssessments ?? null,
      unpublishedAssessments: weeklyRecords?.filter(item => item.calendarStatus === "awaiting-publication").length ?? null,
      completionPercentage: live?.weeklyAssessments.completionPercentage ?? weekly?.progress.completionPercentage ?? null,
      pendingReview: weekly?.progress.pendingReview ?? null,
      releasedAnswerKeys: weekly?.progress.releasedAnswerKeys ?? null,
      nextAssessmentDate: upcoming && dateValue(upcoming.startAt) ? istDate(dateValue(upcoming.startAt)!) : null,
      schedule: upcoming && dateValue(upcoming.startAt) ? { date: istDate(dateValue(upcoming.startAt)!), startsAt: iso(upcoming.startAt), endsAt: iso(upcoming.dueAt), timeZone: TIME_ZONE } : null,
      records: weeklyRecords,
      attemptAvailable,
      progressVerified: weekly !== null,
    },
    project: { ...profile.project, progressPercentage: projectProgress, required: live?.projects.required ?? null, approved: live?.projects.approved ?? null },
    certificateStatus,
    certificateId: certificateSummary.certificateId,
    certificateGeneratedAt: certificateSummary.generatedAt,
    dashboardCertificateUnlocked: unlocked,
    certificate: certificateSummary,
    permissions: { ...profile.permissions, certificates: unlocked },
    capabilities: { ...profile.capabilities, liveProgress: verified, weeklyAssessmentAttempts: attemptAvailable, certificateWorkspace: unlocked, certificatePortal: certificatePortalAvailable, certificateFormSubmission: canSubmitForm, certificateDownload: canDownload, taskFeedAvailable: feed !== null },
    training: { source: "student-admin-published-records", tasks: { available: profile.permissions.tasks, endpoint: "/api/student/tasks", feedAvailable: feed !== null }, assessments: { available: profile.permissions.assessments, scheduleVerified: weekly !== null }, coding: { available: profile.permissions.coding, executionAvailable: false }, projects: { available: profile.permissions.projects }, placement: { available: profile.permissions.placement }, certificates: { available: unlocked, portalAvailable: certificatePortalAvailable, portalUrl: certificateSummary.portalUrl, formSubmission: canSubmitForm, download: canDownload } },
  };
}
async function readAction(
  request: Request,
): Promise<string> {
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") throw new DashboardError(415, "UNSUPPORTED_CONTENT_ENCODING", "Compressed request bodies are not supported.");
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (
    contentType !== "application/json"
  ) {
    throw new DashboardError(
      415,
      "UNSUPPORTED_CONTENT_TYPE",
      "Content-Type must be application/json.",
    );
  }
  const maxBytes = 1024;
  const contentLength =
    request.headers.get("content-length");
  if (
    contentLength !== null &&
    (
      !/^\d+$/.test(contentLength) ||
      Number(contentLength) > maxBytes
    )
  ) {
    throw new DashboardError(
      413,
      "REQUEST_TOO_LARGE",
      "Request body is too large.",
    );
  }
  if (!request.body) {
    throw new DashboardError(
      400,
      "REQUEST_BODY_REQUIRED",
      "Request body is required.",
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
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new DashboardError(
          413,
          "REQUEST_TOO_LARGE",
          "Request body is too large.",
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (contentLength !== null && Number(contentLength) !== total) {
    throw new DashboardError(400, "INVALID_REQUEST_LENGTH", "Request body length is invalid.");
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(
      new TextDecoder("utf-8", {
        fatal: true,
      }).decode(bytes),
    );
  } catch {
    throw new DashboardError(
      400,
      "INVALID_JSON",
      "Request body must contain valid JSON.",
    );
  }
  const source = asRecord(payload);
  if (
    Object.keys(source).length !== 1 ||
    source.action !== "mark-attendance"
  ) {
    throw new DashboardError(
      400,
      "INVALID_DASHBOARD_ACTION",
      "The requested dashboard action is not supported.",
    );
  }
  return "mark-attendance";
}
export async function GET(
  request: Request,
) {
  const requestId = randomUUID();
  try {
    assertOrigin(request);
    if (new URL(request.url).search) throw new DashboardError(400, "INVALID_QUERY", "Dashboard query parameters are not supported.");
    const auth =
      await authenticateDashboardStudent();
    const now = new Date();
    const workspace =
      await authorizeWorkspace(
        auth.student,
        now,
      );
    const profile = await buildVerifiedProfile(
      auth.student,
      workspace,
      now,
      auth.sessionExpiresAt,
    );
    return json(
      {
        success: true,
        message:
          "Student dashboard loaded successfully.",
        data:
          profile,
        meta: {
          serverTime:
            now.toISOString(),
          timezone:
            TIME_ZONE,
          timeZone:
            TIME_ZONE,
          accessExpiresAt:
            auth.sessionExpiresAt,
          internshipEndsAt:
            workspace.end.toISOString(),
          planCode:
            workspace.plan.code,
          durationDays:
            workspace.plan.durationDays,
          attendanceMutationRequired:
            profile.attendance.today.canMark,
          attendanceEndpoint: null,
          attendanceMethod: null,
          attendanceAction: null,
          recommendedRefreshSeconds:
            60,
        },
      },
      200,
      requestId,
    );
  } catch (error) {
    return errorResponse(
      error,
      requestId,
    );
  }
}
export async function POST(
  request: Request,
) {
  const requestId = randomUUID();
  try {
    assertOrigin(request, true);
    if (new URL(request.url).search) throw new DashboardError(400, "INVALID_QUERY", "Dashboard query parameters are not supported.");
    await readAction(request);
    const auth =
      await authenticateDashboardStudent();
    const workspace =
      await authorizeWorkspace(
        auth.student,
        new Date(),
      );
    const now = new Date();
    const attendance = buildAttendance(auth.student, workspace, now);
    if (!attendance.today.persisted) {
      throw new DashboardError(409, "LOGIN_ATTENDANCE_NOT_RECORDED", "Sign in again to record today's attendance or contact Student Operations.");
    }
    return json({
      success: true,
      code: "ATTENDANCE_ALREADY_MARKED",
      message: "Today's login attendance is already recorded.",
      alreadyMarked: true,
      attendance,
      data: await buildVerifiedProfile(auth.student, workspace, now, auth.sessionExpiresAt),
    }, 200, requestId);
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
  await result.body?.cancel().catch(() => undefined);
  return new NextResponse(null, {
    status: result.status,
    headers: result.headers,
  });
}
export async function OPTIONS(request: Request) {
  try { assertOrigin(request); } catch (error) { return errorResponse(error, randomUUID()); }
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...NO_STORE_HEADERS,
      Allow: "GET, HEAD, POST, OPTIONS",
    },
  });
}
function methodNotAllowed() {
  return json(
    {
      success: false,
      code:
        "METHOD_NOT_ALLOWED",
      message:
        "Use GET to load your dashboard or POST to confirm existing login attendance.",
    },
    405,
    randomUUID(),
    {
      Allow: "GET, HEAD, POST, OPTIONS",
    },
  );
}
export async function PUT() {
  return methodNotAllowed();
}
export async function PATCH() {
  return methodNotAllowed();
}
export async function DELETE() {
  return methodNotAllowed();
}
