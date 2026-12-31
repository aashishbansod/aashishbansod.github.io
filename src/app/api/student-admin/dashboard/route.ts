import "server-only";
import { enrollmentOverview } from "@/services/admissions.service";
import { getWeeklyAssessmentModel, getWeeklyAssessmentPlanConfig } from "@/models/WeeklyAssessment";
import { getVerifiedStudentProgress, StudentProgressServiceError } from "@/services/student-progress.service";

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { connectStudentDB } from "@/lib/db";
import { getStudentSubmissionModel } from "@/models/StudentSubmission";
import { getCodingSubmissionModel } from "@/models/CodingSubmission";
import { getProjectSubmissionModel } from "@/models/ProjectSubmission";
import { getPlacementApplicationModel } from "@/models/PlacementApplication";
import { getCertificateModel, getEffectiveCertificateStatus, getCertificateEmailDeliveryKey } from "@/models/Certificate";
import { getCertificateEmailJobModel } from "@/models/CertificateEmailJob";
import { isPlacementModuleEnabled } from "@/lib/placement-access.server";
import { STUDENT_ADMIN_PERMISSION_KEYS } from "@/lib/permissions";
import {
  requireStudentAdminPermissions,
  getStudentAdminCertificateCapabilities,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
  type AuthenticatedStudentAdmin,
} from "@/lib/student-admin-auth";
import {
  getStudentOperationsDashboardRecord,
  listStudentOperationsDashboardRecords,
  type StudentOperationsDashboardQuery,
  type StudentOperationsDashboardStudent,
} from "@/services/student.service";

import {
  getStudentOperationsModel,
  STUDENT_OPERATIONS_INTERNSHIP_PLANS,
  STUDENT_OPERATIONS_FLOW_LIMITS,
  hasStudentOperationsMainAdminApproval,
  hasStudentOperationsPassedAssessment,
  hasStudentOperationsValidPlan,
  hasStudentOperationsVerifiedPayment,
  hasStudentOperationsApproval,
  canStudentOperationsAccessDashboard,
  type StudentOperationsAccessRecord,
} from "@/models/StudentOperations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE = 10000;
const MAX_SEARCH_LENGTH = 120;
const MAX_ID_LENGTH = 150;
const MAX_FILTER_LENGTH = 80;

const DAY_MS = 86400000;
const PLAN_SELECTION_WINDOW_SECONDS = STUDENT_OPERATIONS_FLOW_LIMITS.PLAN_SELECTION_HOURS * 3600;
const CHECKOUT_SESSION_SECONDS = STUDENT_OPERATIONS_FLOW_LIMITS.CHECKOUT_EXPIRY_MINUTES * 60;
const ASSESSMENT_CREDENTIAL_VALIDITY_SECONDS = 72 * 3600;

type JsonObject = Record<string, unknown>;

type InternshipPlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";

type InternshipPlan = {
  code: InternshipPlanCode;
  planCode: InternshipPlanCode;
  name: string;
  durationDays: number;
  durationMonths: number;
  amountRupees: number;
  amountPaise: number;
  price: number;
  priceInPaise: number;
  currency: "INR";
};

type DashboardQuery = StudentOperationsDashboardQuery & {
  internshipPlanCode?: InternshipPlanCode;
  page: number;
  limit: number;
};

const INTERNSHIP_PLANS: Readonly<
  Record<InternshipPlanCode, InternshipPlan>
> = Object.freeze({
  ONE_MONTH: Object.freeze({
    code: "ONE_MONTH",
    planCode: "ONE_MONTH",
    name: "1 Month",
    durationDays: 30,
    durationMonths: 1,
    amountRupees: STUDENT_OPERATIONS_INTERNSHIP_PLANS.ONE_MONTH.amount,
    amountPaise: STUDENT_OPERATIONS_INTERNSHIP_PLANS.ONE_MONTH.amount * 100,
    price: STUDENT_OPERATIONS_INTERNSHIP_PLANS.ONE_MONTH.amount,
    priceInPaise: STUDENT_OPERATIONS_INTERNSHIP_PLANS.ONE_MONTH.amount * 100,
    currency: "INR",
  }),
  THREE_MONTHS: Object.freeze({
    code: "THREE_MONTHS",
    planCode: "THREE_MONTHS",
    name: "3 Months",
    durationDays: 90,
    durationMonths: 3,
    amountRupees: STUDENT_OPERATIONS_INTERNSHIP_PLANS.THREE_MONTHS.amount,
    amountPaise: STUDENT_OPERATIONS_INTERNSHIP_PLANS.THREE_MONTHS.amount * 100,
    price: STUDENT_OPERATIONS_INTERNSHIP_PLANS.THREE_MONTHS.amount,
    priceInPaise: STUDENT_OPERATIONS_INTERNSHIP_PLANS.THREE_MONTHS.amount * 100,
    currency: "INR",
  }),
  SIX_MONTHS: Object.freeze({
    code: "SIX_MONTHS",
    planCode: "SIX_MONTHS",
    name: "6 Months",
    durationDays: 180,
    durationMonths: 6,
    amountRupees: STUDENT_OPERATIONS_INTERNSHIP_PLANS.SIX_MONTHS.amount,
    amountPaise: STUDENT_OPERATIONS_INTERNSHIP_PLANS.SIX_MONTHS.amount * 100,
    price: STUDENT_OPERATIONS_INTERNSHIP_PLANS.SIX_MONTHS.amount,
    priceInPaise: STUDENT_OPERATIONS_INTERNSHIP_PLANS.SIX_MONTHS.amount * 100,
    currency: "INR",
  }),
});

const PLAN_ALIASES = new Map<string, InternshipPlanCode>([
  ["ONE_MONTH", "ONE_MONTH"],
  ["ONE_MONTH_PLAN", "ONE_MONTH"],
  ["1_MONTH", "ONE_MONTH"],
  ["1_MONTHS", "ONE_MONTH"],
  ["1M", "ONE_MONTH"],
  ["MONTHLY", "ONE_MONTH"],
  ["THREE_MONTHS", "THREE_MONTHS"],
  ["THREE_MONTH", "THREE_MONTHS"],
  ["THREE_MONTH_PLAN", "THREE_MONTHS"],
  ["THREE_MONTHS_PLAN", "THREE_MONTHS"],
  ["3_MONTH", "THREE_MONTHS"],
  ["3_MONTHS", "THREE_MONTHS"],
  ["3M", "THREE_MONTHS"],
  ["QUARTERLY", "THREE_MONTHS"],
  ["SIX_MONTHS", "SIX_MONTHS"],
  ["SIX_MONTH", "SIX_MONTHS"],
  ["SIX_MONTH_PLAN", "SIX_MONTHS"],
  ["SIX_MONTHS_PLAN", "SIX_MONTHS"],
  ["6_MONTH", "SIX_MONTHS"],
  ["6_MONTHS", "SIX_MONTHS"],
  ["6M", "SIX_MONTHS"],
  ["HALF_YEARLY", "SIX_MONTHS"],
]);

const RESTRICTED_STATUSES = new Set([
  "blocked",
  "disabled",
  "suspended",
  "rejected",
  "cancelled",
  "canceled",
  "terminated",
]);

const PAYMENT_VERIFICATION_SOURCES = new Set([
  "razorpay_checkout",
  "razorpay_webhook",
  "admin_reconciliation",
]);

const FILTER_KEYS = [
  "applicationStatus",
  "assessmentStatus",
  "internshipStatus",
  "paymentStatus",
  "studentOpsApprovalStatus",
  "studentOpsStatus",
  "dashboardStatus",
] as const;

const ALLOWED_QUERY_KEYS = new Set<string>([
  "id",
  "search",
  "page",
  "limit",
  "internshipPlanCode",
  ...FILTER_KEYS,
]);

class DashboardError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DashboardError";
  }
}

function isObject(value: unknown): value is JsonObject {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function cleanString(
  value: unknown,
  maxLength = 500,
): string {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function normalizeStatus(value: unknown): string {
  return cleanString(value, MAX_FILTER_LENGTH)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function normalizePlanCode(
  value: unknown,
): InternshipPlanCode | null {
  const normalized = cleanString(value, 80)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  return PLAN_ALIASES.get(normalized) ?? null;
}

function safeNumber(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    return null;
  }

  return value;
}

function safeInteger(value: unknown): number | null {
  const number = safeNumber(value);

  return number !== null &&
    Number.isSafeInteger(number)
    ? number
    : null;
}

function safePercentage(value: unknown): number | null {
  const number = safeNumber(value);

  return number !== null && number <= 100
    ? number
    : null;
}

function safeDate(value: unknown): string | null {
  if (
    !(value instanceof Date) &&
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }

  const date =
    value instanceof Date ? value : new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : null;
}

function safeCurrency(value: unknown): string {
  const currency = cleanString(value, 12).toUpperCase();

  return /^[A-Z]{3}$/.test(currency)
    ? currency
    : "";
}

function rupeesToPaise(value: unknown): number | null {
  const amount = safeNumber(value);

  if (amount === null) {
    return null;
  }

  const paise = Math.round(amount * 100);

  if (
    !Number.isSafeInteger(paise) ||
    Math.abs(amount * 100 - paise) > 0.000001
  ) {
    return null;
  }

  return paise;
}

function validIdentifier(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_ID_LENGTH &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}

function isPastDate(
  value: string | null,
  now: number,
): boolean {
  return value !== null && Date.parse(value) <= now;
}

function secureResponse(
  response: NextResponse,
  requestId: string,
): NextResponse {
  response.headers.set(
    "Cache-Control",
    "private, no-store, no-cache, max-age=0, must-revalidate",
  );

  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  response.headers.set("Vary", "Cookie, Origin");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set(
    "X-Robots-Tag",
    "noindex, nofollow, noarchive",
  );
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'",
  );
  response.headers.set(
    "Cross-Origin-Resource-Policy",
    "same-origin",
  );
  response.headers.set("X-Request-Id", requestId);

  return response;
}

function reply(
  requestId: string,
  status: number,
  body: JsonObject,
): NextResponse {
  return secureResponse(
    NextResponse.json(
      {
        ...body,
        requestId,
      },
      { status },
    ),
    requestId,
  );
}

function fail(
  requestId: string,
  status: number,
  code: string,
  message: string,
): NextResponse {
  const response = reply(requestId, status, {
    success: false,
    code,
    message,
    requiresLogin: status === 401,
    retryable: status === 429 || status >= 500,
  });

  if (status === 405) {
    response.headers.set(
      "Allow",
      "GET, HEAD, OPTIONS",
    );
  }

  if (status === 503) {
    response.headers.set("Retry-After", "10");
  }

  return response;
}

function validateOrigin(request: NextRequest): void {
  const fetchSite = request.headers
    .get("sec-fetch-site")
    ?.toLowerCase();

  if (fetchSite === "cross-site" || fetchSite === "same-site") {
    throw new DashboardError(
      403,
      "INVALID_ORIGIN",
      "Cross-origin dashboard requests are not allowed.",
    );
  }

  const origin = request.headers.get("origin");

  if (!origin) {
    return;
  }

  const trustedOrigins = new Set<string>([
    "https://cncareers.me",
    "https://www.cncareers.me",
  ]);

  if (process.env.NODE_ENV !== "production") {
    if (["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) trustedOrigins.add(request.nextUrl.origin);
  }

  for (const configuredUrl of [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ]) {
    if (!configuredUrl) {
      continue;
    }

    try {
      const parsed = new URL(configuredUrl);

      if (
        parsed.protocol === "https:" ||
        (
          process.env.NODE_ENV !== "production" &&
          parsed.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(
            parsed.hostname,
          )
        )
      ) {
        trustedOrigins.add(parsed.origin);
      }
    } catch {
      continue;
    }
  }

  if (!trustedOrigins.has(origin)) {
    throw new DashboardError(
      403,
      "INVALID_ORIGIN",
      "Cross-origin dashboard requests are not allowed.",
    );
  }
}

async function authenticateStudentAdmin(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(request, [
    "dashboard",
    "students",
    "payments",
    "reviewVerifiedPayments",
  ]).then((admin) => {
    if (!admin.mainAdminApproved) throw new DashboardError(403, "MAIN_ADMIN_APPROVAL_REQUIRED", "Main Admin approval is required.");
    return admin;
  });
}

function validateQueryParameters(
  request: NextRequest,
): void {
  const params = request.nextUrl.searchParams;

  for (const key of params.keys()) {
    if (!ALLOWED_QUERY_KEYS.has(key)) {
      throw new DashboardError(
        400,
        "INVALID_QUERY_PARAMETER",
        "An unsupported query parameter was supplied.",
      );
    }

    if (params.getAll(key).length !== 1) {
      throw new DashboardError(
        400,
        "DUPLICATE_QUERY_PARAMETER",
        "Duplicate query parameters are not allowed.",
      );
    }
  }
}

function queryValue(
  request: NextRequest,
  key: string,
  maxLength = MAX_FILTER_LENGTH,
): string {
  const value = request.nextUrl.searchParams.get(key);

  if (value === null) {
    return "";
  }

  if (
    value.length > maxLength ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    throw new DashboardError(
      400,
      "INVALID_QUERY_VALUE",
      `Invalid ${key} parameter.`,
    );
  }

  return value.trim();
}

function positiveInteger(
  value: string,
  fallback: number,
  maximum: number,
  field: string,
): number {
  if (!value) {
    return fallback;
  }

  if (!/^[1-9]\d*$/.test(value)) {
    throw new DashboardError(
      400,
      "INVALID_PAGINATION",
      `Invalid ${field} parameter.`,
    );
  }

  const parsed = Number(value);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > maximum
  ) {
    throw new DashboardError(
      400,
      "INVALID_PAGINATION",
      `${field} must be between 1 and ${maximum}.`,
    );
  }

  return parsed;
}

function parseStatusFilter(
  request: NextRequest,
  key: (typeof FILTER_KEYS)[number],
): string | undefined {
  const value = queryValue(request, key);

  if (!value || value.toLowerCase() === "all") {
    return undefined;
  }

  const normalized = normalizeStatus(value);

  if (!/^[a-z][a-z0-9_]{0,79}$/.test(normalized)) {
    throw new DashboardError(
      400,
      "INVALID_STATUS_FILTER",
      `Invalid ${key} filter.`,
    );
  }

  return normalized.replace(/_/g, "-");
}

function parseQuery(
  request: NextRequest,
): DashboardQuery {
  const rawPlanCode = queryValue(
    request,
    "internshipPlanCode",
  );

  const planCode = normalizePlanCode(rawPlanCode);

  if (
    rawPlanCode &&
    rawPlanCode.toLowerCase() !== "all" &&
    !planCode
  ) {
    throw new DashboardError(
      400,
      "INVALID_INTERNSHIP_PLAN",
      "The selected internship plan is invalid.",
    );
  }

  const search = queryValue(
    request,
    "search",
    MAX_SEARCH_LENGTH,
  ).replace(/\s+/g, " ");

  return {
    search: search || undefined,
    applicationStatus: parseStatusFilter(
      request,
      "applicationStatus",
    ),
    assessmentStatus: parseStatusFilter(
      request,
      "assessmentStatus",
    ),
    internshipStatus: parseStatusFilter(
      request,
      "internshipStatus",
    ),
    paymentStatus: parseStatusFilter(
      request,
      "paymentStatus",
    ),
    studentOpsApprovalStatus: parseStatusFilter(
      request,
      "studentOpsApprovalStatus",
    ),
    studentOpsStatus: parseStatusFilter(
      request,
      "studentOpsStatus",
    ),
    dashboardStatus: parseStatusFilter(
      request,
      "dashboardStatus",
    ),
    internshipPlanCode: planCode ?? undefined,
    page: positiveInteger(
      queryValue(request, "page", 16),
      1,
      MAX_PAGE,
      "page",
    ),
    limit: positiveInteger(
      queryValue(request, "limit", 16),
      DEFAULT_PAGE_SIZE,
      MAX_PAGE_SIZE,
      "limit",
    ),
  };
}

function resolvePlan(record: JsonObject): {
  code: InternshipPlanCode | null;
  plan: InternshipPlan | null;
  consistent: boolean;
  issues: string[];
} {
  const explicitCode =
    cleanString(record.internshipPlanCode, 80) ||
    cleanString(record.planCode, 80);

  const code = explicitCode
    ? normalizePlanCode(explicitCode)
    : normalizePlanCode(record.internshipPlanName) ??
      normalizePlanCode(record.internshipPlan);

  if (!code) {
    return {
      code: null,
      plan: null,
      consistent: false,
      issues: ["INTERNSHIP_PLAN_REQUIRED"],
    };
  }

  const plan = INTERNSHIP_PLANS[code];
  const issues: string[] = [];

  for (const value of [
    record.internshipPlanCode,
    record.planCode,
  ]) {
    if (
      value !== undefined &&
      value !== null &&
      value !== "" &&
      normalizePlanCode(value) !== code
    ) {
      issues.push("INTERNSHIP_PLAN_CODE_MISMATCH");
    }
  }

  for (const value of [
    record.internshipPlan,
    record.internshipPlanName,
  ]) {
    const normalized = normalizePlanCode(value);

    if (normalized && normalized !== code) {
      issues.push("INTERNSHIP_PLAN_NAME_MISMATCH");
    }
  }

  const expectedValues: Array<{
    value: unknown;
    expected: number;
    issue: string;
  }> = [
    {
      value: record.internshipDurationDays,
      expected: plan.durationDays,
      issue: "INTERNSHIP_DURATION_MISMATCH",
    },
    {
      value: record.internshipDurationMonths,
      expected: plan.durationMonths,
      issue: "INTERNSHIP_MONTHS_MISMATCH",
    },
    {
      value: record.internshipPlanAmountPaise,
      expected: plan.amountPaise,
      issue: "INTERNSHIP_PLAN_AMOUNT_MISMATCH",
    },
  ];

  for (const item of expectedValues) {
    if (
      item.value !== undefined &&
      item.value !== null &&
      safeInteger(item.value) !== item.expected
    ) {
      issues.push(item.issue);
    }
  }

  if (
    record.internshipPlanAmount !== undefined &&
    record.internshipPlanAmount !== null &&
    rupeesToPaise(record.internshipPlanAmount) !==
      plan.amountPaise
  ) {
    issues.push("INTERNSHIP_PLAN_AMOUNT_MISMATCH");
  }

  return {
    code,
    plan,
    consistent: issues.length === 0,
    issues: [...new Set(issues)],
  };
}

function deadlineState(
  value: string | null,
  now: number,
  completed = false,
): {
  expiresAt: string | null;
  remainingSeconds: number | null;
  status: string;
} {
  if (completed) {
    return {
      expiresAt: value,
      remainingSeconds: null,
      status: "completed",
    };
  }

  if (!value) {
    return {
      expiresAt: null,
      remainingSeconds: null,
      status: "unavailable",
    };
  }

  const remainingSeconds = Math.max(
    0,
    Math.ceil((Date.parse(value) - now) / 1000),
  );

  return {
    expiresAt: value,
    remainingSeconds,
    status:
      remainingSeconds > 0
        ? "active"
        : "expired",
  };
}

const EVIDENCE_PROJECTION = [
  "flowVersion", "applicantId", "applicationId", "applicationDomain", "selectionAssessmentDomain", "selectionAssessmentId", "selectionAttemptId", "enrollmentId", "enrolledDomain", "paymentRecordId", "razorpayCheckoutCreatedAt", "paymentRefundId", "dashboardStudentIdNormalized", "mainStudentId", "studentId", "isEmailVerified", "dashboardSessionVersion", "dashboardCredentialsEmailSentAt", "dashboardSessionRevokedAt", "overallProgressPercentage", "lastSyncedAt", "internshipStatus", "learningStatus", "currentLearningDay", "completedLearningDays", "totalTasksAssigned", "totalTasksSubmitted", "totalTasksApproved", "attendanceDaysPresent", "attendanceDaysAbsent", "weeklyAssessmentScore", "saturdayAssessmentScore", "projectCompletionPercentage", "projectSubmittedAt", "projectReviewedAt", "certificateGeneratedAt",
  "_id", "updatedAt", "applicationStatus", "adminApprovalStatus", "adminApprovedBy", "adminApprovedAt",
  "assessmentStatus", "assessmentScore", "assessmentPassingScore", "resultStatus", "resultDeclaredAt",
  "internshipId", "internshipTrack", "internshipPlan", "internshipPlanCode", "internshipDurationDays", "internshipDurationMonths",
  "internshipSelectionAt", "internshipSelectionWindowStartedAt", "internshipSelectionDeadlineAt", "internshipStartedAt", "internshipEndsAt", "internshipCompletedAt",
  "paymentStatus", "paymentAmount", "paymentCurrency", "paymentVerifiedAt", "paymentCompletedAt", "paymentVerificationSource",
  "razorpayOrderId", "razorpayPaymentId", "razorpayCheckoutExpiresAt", "paymentGatewayOrderStatus", "paymentGatewayPaymentStatus",
  "paymentReconciliationRequired", "reconciliationRequired", "reconciliationStatus", "totalRefundedAmount", "totalRefundedAmountInPaise", "paymentExpiredAt", "paymentReconciledBy", "paymentReconciledAt", "paymentRefundAmount", "paymentRefundedAt", "checkoutLifecycleStatus",
  "studentOpsApprovalStatus", "operationsApprovalStatus", "studentOpsApprovedBy", "operationsApprovedBy", "operationsApprovedAt", "studentOpsApprovedAt",
  "studentOpsStatus", "operationsStatus", "syncStatus", "dashboardStatus", "dashboardStudentId", "dashboardLoginEnabled", "dashboardLoginEnabledAt",
  "dashboardCredentialsGenerated", "dashboardCredentialsGeneratedAt", "dashboardCredentialsExpiresAt", "dashboardCredentialsEmailSent",
  "dashboardMustChangePassword", "dashboardPasswordChangedAt", "dashboardAccountLocked", "dashboardLockedUntil", "dashboardDeactivatedAt", "dashboardActivatedAt", "dashboardLastLoginAt",
].join(" ");

async function loadEvidence(students: StudentOperationsDashboardStudent[]): Promise<Map<string, StudentOperationsAccessRecord>> {
  if (!students.length) return new Map();
  const ids = students.map((student) => student.id);
  if (ids.some((id) => !/^[a-f0-9]{24}$/i.test(id))) {
    throw new DashboardError(500, "INVALID_STUDENT_RECORD", "A synchronized student record is invalid.");
  }
  const model = await getStudentOperationsModel();
  const records = await model.find({ _id: { $in: ids } }).select(EVIDENCE_PROJECTION).maxTimeMS(10000).lean().exec();
  const evidence = new Map<string, StudentOperationsAccessRecord>();
  for (const record of records) evidence.set(String(record._id), record);
  for (const student of students) {
    const record = evidence.get(student.id);
    if (!record || !safeDate(record.updatedAt) || safeDate(record.updatedAt) !== safeDate(student.updatedAt)) {
      throw new DashboardError(503, "RECORD_REFRESH_REQUIRED", "Student records changed while loading. Please refresh.");
    }
  }
  return evidence;
}

function normalizeStudent(
  student: StudentOperationsDashboardStudent,
  now: number,
  evidence: StudentOperationsAccessRecord,
  canViewCertificates: boolean,
  canViewTraining: boolean,
): JsonObject {
  const record: JsonObject = { ...student, ...evidence };
  const currentTime = new Date(now);

  const id = cleanString(student.id, MAX_ID_LENGTH);

  if (!validIdentifier(id)) {
    throw new DashboardError(
      500,
      "INVALID_STUDENT_RECORD",
      "A synchronized student record is invalid.",
    );
  }

  const {
    code,
    plan,
    consistent,
    issues: planIssues,
  } = resolvePlan(record);

  const applicationStatus =
    normalizeStatus(student.applicationStatus) ||
    "unknown";

  const adminApprovalStatus =
    normalizeStatus(record.adminApprovalStatus) ||
    "unknown";

  const assessmentStatus =
    normalizeStatus(student.assessmentStatus) ||
    "unknown";

  const resultStatus =
    normalizeStatus(record.resultStatus) ||
    "unknown";

  const internshipStatus =
    normalizeStatus(student.internshipStatus) ||
    "unknown";

  const paymentStatus =
    normalizeStatus(student.paymentStatus) ||
    "unknown";

  const studentOpsApprovalStatus =
    normalizeStatus(student.studentOpsApprovalStatus) ||
    "unknown";

  const studentOpsStatus =
    normalizeStatus(student.studentOpsStatus) ||
    "unknown";

  const dashboardStatus =
    normalizeStatus(student.dashboardStatus) ||
    "unknown";

  const dashboardStudentId = cleanString(
    evidence.dashboardStudentId,
    MAX_ID_LENGTH,
  );
  const applicantId = cleanString(record.applicantId, MAX_ID_LENGTH);
  const independentInternId = /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(dashboardStudentId) && dashboardStudentId.toUpperCase() !== applicantId.toUpperCase();

  const paymentAmount = safeNumber(
    record.paymentAmount,
  );

  const paymentAmountPaise =
    rupeesToPaise(paymentAmount);

  const paymentCurrency = safeCurrency(
    record.paymentCurrency,
  );

  const paymentVerifiedAt = safeDate(
    record.paymentVerifiedAt,
  );

  const paymentCompletedAt = safeDate(
    record.paymentCompletedAt,
  );

  const paymentVerificationSource = normalizeStatus(
    record.paymentVerificationSource,
  );

  const internshipStartedAt = safeDate(
    record.internshipStartedAt ??
      record.internshipStartDate,
  );

  const internshipEndsAt = safeDate(
    record.internshipEndsAt ??
      record.internshipEndDate,
  );

  const internshipCompletedAt = safeDate(
    record.internshipCompletedAt ??
      record.internshipCompletionDate,
  );

  const planSelectedAt = safeDate(
    record.internshipPlanSelectedAt ??
      record.internshipSelectionAt ??
      record.planSelectedAt,
  );

  const planSelectionExpiresAt = safeDate(
    record.internshipSelectionDeadlineAt ??
      record.planSelectionExpiresAt,
  );

  const checkoutExpiresAt = safeDate(
    record.razorpayCheckoutExpiresAt ??
      record.checkoutExpiresAt,
  );

  const initialCredentialsExpiresAt = safeDate(
    record.dashboardCredentialsExpiresAt,
  );

  const dashboardPasswordChangedAt = safeDate(
    record.dashboardPasswordChangedAt,
  );

  const dashboardLockedUntil = safeDate(
    record.dashboardLockedUntil,
  );

  const applicationApproved =
    applicationStatus === "approved";

  const mainAdminApprovalRecorded =
    applicationApproved && hasStudentOperationsMainAdminApproval(evidence, currentTime);

  const assessmentPassed =
    hasStudentOperationsPassedAssessment(evidence);

  const operationsApproved =
    hasStudentOperationsApproval(evidence, currentTime);

  const paymentReportedSuccessful =
    paymentStatus === "paid" ||
    paymentStatus === "success";

  const paymentAmountMatchesPlan =
    plan !== null &&
    paymentAmountPaise === plan.amountPaise &&
    paymentCurrency === plan.currency;

  const refundFields = [
    record.paymentRefundAmount,
    record.totalRefundedAmount,
    record.totalRefundedAmountInPaise,
  ];

  const refundRecorded =
    paymentStatus === "refunded" || Boolean(record.paymentRefundedAt) || Boolean(record.paymentRefundId) ||
    refundFields.some(
      (value) =>
        value !== undefined &&
        value !== null &&
        value !== 0,
    );

  const reconciliationRequired =
    record.paymentReconciliationRequired === true ||
    record.reconciliationRequired === true ||
    ["pending", "processing", "failed"].includes(
      normalizeStatus(record.reconciliationStatus),
    );

  const paymentVerificationRecorded =
    paymentReportedSuccessful &&
    isPastDate(paymentVerifiedAt, now) &&
    isPastDate(paymentCompletedAt, now) &&
    paymentCompletedAt !== null && paymentVerifiedAt !== null &&
    Date.parse(paymentCompletedAt) <= Date.parse(paymentVerifiedAt) &&
    PAYMENT_VERIFICATION_SOURCES.has(
      paymentVerificationSource,
    ) &&
    !refundRecorded &&
    !reconciliationRequired && hasStudentOperationsVerifiedPayment(evidence, currentTime);

  const paymentRecordConsistent =
    paymentVerificationRecorded &&
    paymentAmountMatchesPlan &&
    consistent && hasStudentOperationsValidPlan(evidence, currentTime);

  const restricted = [
    applicationStatus,
    adminApprovalStatus,
    studentOpsApprovalStatus,
    studentOpsStatus,
    dashboardStatus,
    internshipStatus,
  ].some((status) =>
    RESTRICTED_STATUSES.has(status),
  );

  const dashboardLocked =
    record.dashboardAccountLocked === true ||
    (
      dashboardLockedUntil !== null &&
      Date.parse(dashboardLockedUntil) > now
    );

  const recordedLoginEnabled =
    student.dashboardLoginEnabled === true;

  const credentialsGenerated =
    student.dashboardCredentialsGenerated === true;

  const passwordChanged =
    record.dashboardMustChangePassword === false &&
    isPastDate(dashboardPasswordChangedAt, now);

  const generatedAt = safeDate(record.dashboardCredentialsGeneratedAt);
  const credentialsValid = credentialsGenerated && generatedAt !== null &&
    Date.parse(generatedAt) <= now && internshipEndsAt !== null &&
    initialCredentialsExpiresAt === internshipEndsAt &&
    Date.parse(internshipEndsAt) > now && Date.parse(generatedAt) < Date.parse(internshipEndsAt) &&
    (record.dashboardMustChangePassword === true || (passwordChanged && dashboardPasswordChangedAt !== null && Date.parse(dashboardPasswordChangedAt) >= Date.parse(generatedAt)));

  const startMs = internshipStartedAt
    ? Date.parse(internshipStartedAt)
    : null;

  const endMs = internshipEndsAt
    ? Date.parse(internshipEndsAt)
    : null;

  const internshipPeriodConsistent =
    plan !== null &&
    startMs !== null &&
    endMs !== null &&
    endMs > startMs &&
    endMs - startMs === plan.durationDays * DAY_MS;

  const internshipPeriodActive =
    internshipPeriodConsistent &&
    startMs !== null &&
    endMs !== null &&
    startMs <= now &&
    now < endMs;

  const internshipPeriodEnded =
    internshipPeriodConsistent &&
    endMs !== null &&
    endMs <= now;

  const internshipCompleted =
    internshipStatus === "completed" &&
    internshipPeriodEnded &&
    internshipCompletedAt !== null &&
    endMs !== null &&
    Date.parse(internshipCompletedAt) >= endMs &&
    Date.parse(internshipCompletedAt) <= now;

  const activationPrerequisitesRecorded =
    mainAdminApprovalRecorded &&
    assessmentPassed &&
    operationsApproved &&
    paymentRecordConsistent &&
    credentialsGenerated &&
    independentInternId &&
    !dashboardLocked &&
    !record.dashboardDeactivatedAt &&
    !restricted;

  const dashboardAccessConsistent =
    recordedLoginEnabled &&
    activationPrerequisitesRecorded &&
    dashboardStatus === "active" &&
    studentOpsStatus === "active" &&
    internshipStatus === "active" &&
    internshipPeriodActive &&
    credentialsValid && canStudentOperationsAccessDashboard(evidence, currentTime);

  const accessIssues = [...planIssues];

  if (!mainAdminApprovalRecorded) {
    accessIssues.push("MAIN_ADMIN_APPROVAL_REQUIRED");
  }

  if (!assessmentPassed) {
    accessIssues.push("ASSESSMENT_PASS_REQUIRED");
  }

  if (!paymentReportedSuccessful) {
    accessIssues.push("PAYMENT_REQUIRED");
  } else {
    if (!paymentVerificationRecorded) {
      accessIssues.push(
        "PAYMENT_VERIFICATION_RECORD_REQUIRED",
      );
    }

    if (!paymentAmountMatchesPlan) {
      accessIssues.push("PAYMENT_AMOUNT_MISMATCH");
    }
  }

  if (refundRecorded) {
    accessIssues.push("PAYMENT_REFUND_RECORDED");
  }

  if (reconciliationRequired) {
    accessIssues.push(
      "PAYMENT_RECONCILIATION_REQUIRED",
    );
  }

  if (!operationsApproved) {
    accessIssues.push("OPERATIONS_APPROVAL_REQUIRED");
  }

  if (restricted) {
    accessIssues.push("ACCOUNT_RESTRICTED");
  }

  if (dashboardLocked) {
    accessIssues.push("DASHBOARD_ACCOUNT_LOCKED");
  }

  if (
    (startMs !== null || endMs !== null) &&
    !internshipPeriodConsistent
  ) {
    accessIssues.push("INTERNSHIP_PERIOD_MISMATCH");
  }

  if (
    operationsApproved &&
    !independentInternId
  ) {
    accessIssues.push("PERMANENT_INTERN_ID_REQUIRED");
  }

  if (
    recordedLoginEnabled &&
    !credentialsValid &&
    !internshipCompleted
  ) {
    accessIssues.push("CREDENTIAL_REVIEW_REQUIRED");
  }

  if (
    recordedLoginEnabled &&
    !dashboardAccessConsistent &&
    !internshipCompleted
  ) {
    accessIssues.push("DASHBOARD_ACCESS_MISMATCH");
  }

  const planSelectionCompleted =
    planSelectedAt !== null &&
    Date.parse(planSelectedAt) <= now &&
    code !== null &&
    consistent;

  const planSelection = deadlineState(
    planSelectionExpiresAt,
    now,
    paymentRecordConsistent,
  );

  const checkout = deadlineState(
    checkoutExpiresAt,
    now,
    paymentVerificationRecorded,
  );

  const initialCredentials = {
    expiresAt: internshipEndsAt,
    remainingSeconds: null,
    status: internshipPeriodEnded ? "expired" : credentialsValid ? "active" : "unavailable",
    countdownRequired: false,
  };

  let workflowStage = "application_pending";

  if (
    applicationStatus === "rejected" ||
    adminApprovalStatus === "rejected" ||
    studentOpsApprovalStatus === "rejected"
  ) {
    workflowStage = "rejected";
  } else if (restricted || dashboardLocked) {
    workflowStage = "restricted";
  } else if (!mainAdminApprovalRecorded) {
    workflowStage = "application_pending";
  } else if (!assessmentPassed) {
    workflowStage = "assessment_review";
  } else if (!code || !consistent) {
    workflowStage =
      planSelection.status === "expired"
        ? "plan_selection_expired"
        : "plan_selection";
  } else if (!paymentRecordConsistent) {
    workflowStage = reconciliationRequired || refundRecorded || paymentReportedSuccessful
      ? "payment_verification_review"
      : planSelection.status === "expired"
        ? "plan_selection_expired"
        : checkout.status === "expired"
          ? "checkout_expired"
          : "payment_pending";
  } else if (!operationsApproved) {
    workflowStage = studentOpsApprovalStatus === "pending" ? "operations_review" : "activation_pending";
  } else if (internshipCompleted) {
    workflowStage = "completed";
  } else if (
    internshipStatus === "expired" ||
    studentOpsStatus === "expired"
  ) {
    workflowStage = "expired";
  } else if (internshipPeriodEnded) {
    workflowStage = "completion_review";
  } else if (
    internshipPeriodConsistent &&
    startMs !== null &&
    startMs > now
  ) {
    workflowStage = "scheduled";
  } else if (!dashboardAccessConsistent) {
    workflowStage = "activation_pending";
  } else {
    workflowStage = "active";
  }

  const fullName =
    cleanString(student.fullName, 200) ||
    "Unnamed student";

  const domain =
    cleanString(student.internshipTrack, 150) ||
    "Unassigned";

  const completedLearningDays = safeInteger(
    record.completedLearningDays,
  );

  const currentLearningDay = safeInteger(
    record.currentLearningDay,
  );

  const elapsedDays =
    internshipPeriodConsistent &&
    startMs !== null &&
    plan !== null
      ? Math.min(
          plan.durationDays,
          Math.max(
            0,
            Math.floor((now - startMs) / DAY_MS),
          ),
        )
      : null;

  const remainingDays =
    internshipPeriodConsistent &&
    endMs !== null &&
    plan !== null
      ? Math.min(
          plan.durationDays,
          Math.max(
            0,
            Math.ceil((endMs - now) / DAY_MS),
          ),
        )
      : null;

  return {
    id,
    mainStudentId: cleanString(
      student.mainStudentId,
      MAX_ID_LENGTH,
    ),
    applicantId,
    studentId:
      (operationsApproved && independentInternId ? dashboardStudentId : applicantId) ||
      cleanString(student.studentId, MAX_ID_LENGTH) || "—",
    dashboardStudentId,
    internId: operationsApproved && independentInternId ? dashboardStudentId : "",
    applicationId: cleanString(
      student.applicationId,
      MAX_ID_LENGTH,
    ),
    fullName,
    name: fullName,
    email: cleanString(student.email, 254),
    domain,
    internshipTrack: domain,
    applicationStatus,
    adminApprovalStatus,
    assessmentStatus,
    resultStatus,
    internshipStatus,
    internshipPlanCode: code,
    internshipPlan:
      plan?.name ??
      cleanString(student.internshipPlan, 150),
    internshipPlanName:
      plan?.name ??
      cleanString(record.internshipPlanName, 150),
    internshipDurationDays:
      safeInteger(record.internshipDurationDays) ??
      plan?.durationDays ??
      null,
    internshipDurationMonths:
      safeInteger(record.internshipDurationMonths) ??
      plan?.durationMonths ??
      null,
    internshipPlanAmount:
      safeNumber(record.internshipPlanAmount) ??
      plan?.amountRupees ??
      null,
    internshipPlanAmountPaise:
      safeInteger(record.internshipPlanAmountPaise) ??
      rupeesToPaise(record.internshipPlanAmount) ??
      plan?.amountPaise ??
      null,
    internshipPlanConsistent: consistent,
    planConfigurationValid: consistent,
    internshipStartedAt,
    internshipEndsAt,
    internshipCompletedAt,
    internshipPeriodConsistent,
    internshipPeriodActive,
    internshipCompleted,
    elapsedDays,
    remainingDays,
    planSelectionCompleted,
    planSelectedAt,
    internshipPlanSelectedAt: planSelectedAt,
    paymentStatus,
    paymentAmount,
    paymentAmountPaise,
    paymentCurrency,
    paymentVerifiedAt,
    paymentCompletedAt,
    paymentVerificationSource,
    paymentReportedSuccessful,
    paymentVerificationRecorded,
    paymentAmountMatchesPlan,
    paymentRecordConsistent,
    paymentReconciliationRequired:
      reconciliationRequired,
    paymentRefundRecorded: refundRecorded,
    authoritativePaymentVerified: null,
    authoritativeDashboardAccessVerified: null,
    paymentEvidenceSource:
      "synchronized_student_record",
    authoritativePaymentValidationRequired: true,
    paymentExpiredAt: safeDate(
      record.paymentExpiredAt,
    ),
    razorpayCheckoutExpiresAt: checkoutExpiresAt,
    studentOpsApprovalStatus,
    studentOpsStatus,
    status: studentOpsStatus,
    studentOpsApprovedAt: safeDate(
      record.studentOpsApprovedAt ??
        record.operationsApprovedAt,
    ),
    dashboardStatus,
    dashboardLoginEnabled: recordedLoginEnabled,
    dashboardAccessConsistent,
    independentInternId,
    dashboardAccountLocked: dashboardLocked,
    dashboardLockedUntil,
    authoritativeAccessValidationRequired: true,
    dashboardCredentialsGenerated:
      credentialsGenerated,
    dashboardCredentialsEmailSent:
      record.dashboardCredentialsEmailSent === true,
    dashboardCredentialsExpiresAt:
      initialCredentialsExpiresAt,
    dashboardCredentialValidity: "internship-end",
    dashboardCredentialCountdownRequired: false,
    progressSource: "synchronized_student_operations_records",
    liveProgressVerified: false,
    recordedProgressOnly: true,
    weeklyAssessmentResultMode: "score-only",
    weeklyAssessmentPassingRequired: false,
    finalAssessmentRequired: false,
    projectRequired: true,
    dashboardMustChangePassword:
      typeof record.dashboardMustChangePassword ===
      "boolean"
        ? record.dashboardMustChangePassword
        : null,
    dashboardActivatedAt: safeDate(
      record.dashboardActivatedAt,
    ),
    dashboardLastLoginAt: safeDate(
      record.dashboardLastLoginAt,
    ),
    activationPrerequisitesRecorded,
    accessReviewRequired:
      recordedLoginEnabled &&
      !dashboardAccessConsistent &&
      !internshipCompleted,
    accessIssues: [...new Set(accessIssues)],
    workflowStage,
    deadlines: {
      planSelection,
      checkout,
      initialCredentials,
    },
    ...(canViewTraining ? {
    learningStatus: normalizeStatus(
      student.learningStatus,
    ),
    taskCompletionPercentage: safePercentage(
      student.taskCompletionPercentage,
    ),
    learningProgressPercentage: safePercentage(
      student.learningProgressPercentage,
    ),
    attendancePercentage: safePercentage(
      student.attendancePercentage,
    ),
    overallProgressPercentage: safePercentage(
      record.overallProgressPercentage,
    ),
    currentLearningDay,
    completedLearningDays,
    totalTasksAssigned: safeInteger(
      record.totalTasksAssigned,
    ),
    totalTasksSubmitted: safeInteger(
      record.totalTasksSubmitted,
    ),
    totalTasksApproved: safeInteger(
      record.totalTasksApproved,
    ),
    attendanceDaysPresent: safeInteger(
      record.attendanceDaysPresent,
    ),
    attendanceDaysAbsent: safeInteger(
      record.attendanceDaysAbsent,
    ),
    weeklyAssessmentStatus: normalizeStatus(
      student.weeklyAssessmentStatus,
    ),
    weeklyAssessmentScore: safeNumber(
      record.weeklyAssessmentScore,
    ),
    saturdayAssessmentStatus: normalizeStatus(
      student.saturdayAssessmentStatus,
    ),
    saturdayAssessmentScore: safeNumber(
      record.saturdayAssessmentScore,
    ),
    projectStatus: normalizeStatus(
      student.projectStatus,
    ),
    projectCompletionPercentage: safePercentage(
      record.projectCompletionPercentage,
    ),
    projectSubmittedAt: safeDate(
      record.projectSubmittedAt,
    ),
    projectReviewedAt: safeDate(
      record.projectReviewedAt,
    ),
    } : {
      learningStatus: null,
      taskCompletionPercentage: null,
      learningProgressPercentage: null,
      attendancePercentage: null,
      overallProgressPercentage: null,
      currentLearningDay: null,
      completedLearningDays: null,
      totalTasksAssigned: null,
      totalTasksSubmitted: null,
      totalTasksApproved: null,
      attendanceDaysPresent: null,
      attendanceDaysAbsent: null,
      weeklyAssessmentStatus: null,
      weeklyAssessmentScore: null,
      saturdayAssessmentStatus: null,
      saturdayAssessmentScore: null,
      projectStatus: null,
      projectCompletionPercentage: null,
      projectSubmittedAt: null,
      projectReviewedAt: null,
    }),
    certificateStatus: canViewCertificates ? normalizeStatus(student.certificateStatus) : null,
    certificateId: canViewCertificates ? cleanString(student.certificateId, MAX_ID_LENGTH) : null,
    certificateGeneratedAt: canViewCertificates ? safeDate(record.certificateGeneratedAt) : null,
    createdAt: safeDate(student.createdAt),
    updatedAt: safeDate(student.updatedAt),
  };
}

function extractTotal(result: unknown): number {
  if (
    !isObject(result) ||
    result.success !== true ||
    !isObject(result.data)
  ) {
    throw new DashboardError(
      503,
      "STATISTICS_UNAVAILABLE",
      "Dashboard statistics are temporarily unavailable.",
    );
  }

  const total = safeInteger(result.data.total);

  if (total === null) {
    throw new DashboardError(
      500,
      "INVALID_STATISTICS",
      "The dashboard returned invalid statistics.",
    );
  }

  return total;
}

async function countStudents(
  filters: Partial<DashboardQuery> = {},
): Promise<number> {
  const result =
    await listStudentOperationsDashboardRecords({
      ...filters,
      page: 1,
      limit: 1,
    });

  return extractTotal(result);
}

const STATISTIC_FILTERS = {
  totalStudents: { applicationStatus: "approved", paymentStatus: "paid", studentOpsApprovalStatus: "approved" },
  activeStudents: {
    applicationStatus: "approved",
    paymentStatus: "paid",
    studentOpsApprovalStatus: "approved",
    studentOpsStatus: "active",
    dashboardStatus: "active",
  },
  pendingApplications: {
    applicationStatus: "approved",
    paymentStatus: "paid",
    studentOpsApprovalStatus: "pending",
  },
  pendingOperationsApprovals: {
    applicationStatus: "approved",
    paymentStatus: "paid",
    studentOpsApprovalStatus: "pending",
  },
  failedStudents: {
    applicationStatus: "rejected",
  },
  paidEnrollments: {
    paymentStatus: "paid",
  },
  pendingPayments: {
    applicationStatus: "approved",
    paymentStatus: "pending",
  },
  failedPayments: {
    paymentStatus: "failed",
  },
  expiredPayments: {
    paymentStatus: "expired",
  },
  refundedPayments: {
    paymentStatus: "refunded",
  },
  completedStudents: {
    applicationStatus: "approved",
    paymentStatus: "paid",
    studentOpsApprovalStatus: "approved",
    internshipStatus: "completed",
  },
  expiredStudents: {
    applicationStatus: "approved",
    paymentStatus: "paid",
    studentOpsApprovalStatus: "approved",
    internshipStatus: "expired",
  },
} satisfies Record<string, Partial<DashboardQuery>>;

type StatisticKey = keyof typeof STATISTIC_FILTERS;

type DashboardStatistics = Record<
  StatisticKey,
  number | null
>;

async function loadStats(): Promise<{
  stats: DashboardStatistics;
  unavailable: StatisticKey[];
  complete: boolean;
}> {
  const keys = Object.keys(
    STATISTIC_FILTERS,
  ) as StatisticKey[];

  const stats = Object.fromEntries(
    keys.map((key) => [key, null]),
  ) as DashboardStatistics;

  const unavailable: StatisticKey[] = [];

  const concurrency = 4;

  for (
    let offset = 0;
    offset < keys.length;
    offset += concurrency
  ) {
    const batch = keys.slice(
      offset,
      offset + concurrency,
    );

    const results = await Promise.allSettled(
      batch.map((key) =>
        countStudents(STATISTIC_FILTERS[key]),
      ),
    );

    results.forEach((result, index) => {
      const key = batch[index];

      if (result.status === "fulfilled") {
        stats[key] = result.value;
      } else {
        unavailable.push(key);
      }
    });
  }

  return {
    stats,
    unavailable,
    complete: unavailable.length === 0,
  };
}

async function revalidateViewer(request: NextRequest, original: AuthenticatedStudentAdmin): Promise<void> {
  const current = await authenticateStudentAdmin(request);
  if (current.expiresAt.getTime() <= Date.now() || current.id !== original.id || current.permissionsVersion !== original.permissionsVersion || STUDENT_ADMIN_PERMISSION_KEYS.some(key => current.effectivePermissions[key] !== original.effectivePermissions[key])) {
    throw new DashboardError(403, "PERMISSIONS_CHANGED", "Your permissions changed. Please refresh the dashboard.");
  }
}

async function loadModuleStatistics(admin: AuthenticatedStudentAdmin) {
  const permissions = admin.effectivePermissions;
  const placementModuleEnabled = await isPlacementModuleEnabled();
  const jobs = [
    { key: "weeklyAssessmentsDraft", allowed: permissions.internships && permissions.manageInternshipAssessments, run: async () => (await getWeeklyAssessmentModel()).countDocuments({ assessmentType: "mcq", scheduleMode: "enrollment", status: "draft" }).maxTimeMS(8000).exec() },
    { key: "weeklyAssessmentsPublished", allowed: permissions.internships && permissions.manageInternshipAssessments, run: async () => (await getWeeklyAssessmentModel()).countDocuments({ assessmentType: "mcq", scheduleMode: "enrollment", status: "published", isLocked: false }).maxTimeMS(8000).exec() },
    { key: "tasksPendingReview", allowed: permissions.internships && permissions.manageInternshipTasks && permissions.evaluateInternshipTasks, run: async () => getStudentSubmissionModel(await connectStudentDB()).countDocuments({ status: { $in: ["submitted", "under-review"] } }).maxTimeMS(8000).exec() },
    { key: "codingPendingEvaluation", allowed: permissions.internships && permissions.manageInternshipCoding && permissions.evaluateInternshipCoding, run: async () => (await getCodingSubmissionModel()).countDocuments({ evaluationStatus: { $in: ["pending", "running"] } }).maxTimeMS(8000).exec() },
    { key: "projectsPendingReview", allowed: permissions.internships && permissions.manageInternshipProjects && permissions.evaluateInternshipProjects, run: async () => (await getProjectSubmissionModel()).countDocuments({ status: { $in: ["pending", "under-review"] } }).maxTimeMS(8000).exec() },
    { key: "placementApplicationsPending", allowed: placementModuleEnabled && permissions.internships && permissions.manageInternshipPlacement, run: async () => (await getPlacementApplicationModel()).countDocuments({ status: "applied" }).maxTimeMS(8000).exec() },
    { key: "certificateRequestsPending", allowed: permissions.certificates && permissions.reviewCertificates, run: async () => (await getCertificateModel()).countDocuments({ status: "pending", workflowStatus: { $in: ["eligibility-review", "form-submitted", "form-under-review", "form-verified", "awaiting-pdf", "pdf-verified"] } }).maxTimeMS(8000).exec() },
  ];
  const values: Record<string, number | null> = {};
  const unavailable: string[] = [];
  const restricted: string[] = [];
  for (let offset = 0; offset < jobs.length; offset += 3) {
    await Promise.all(jobs.slice(offset, offset + 3).map(async job => {
      values[job.key] = null;
      if (!job.allowed) { restricted.push(job.key); return; }
      try {
        const count = safeInteger(await job.run());
        if (count === null) throw new Error("Invalid count");
        values[job.key] = count;
      } catch { unavailable.push(job.key); }
    }));
  }
  return { values, unavailable, restricted, scope: "global", source: "module_database_records", complete: unavailable.length === 0 };
}

async function loadCertificateSummary(admin: AuthenticatedStudentAdmin, student: StudentOperationsDashboardStudent, evidence: StudentOperationsAccessRecord, liveVerified: boolean, eligible: boolean) {
  const capabilities = getStudentAdminCertificateCapabilities(admin);
  if (!capabilities.canView) return { status: "restricted", data: null };
  const mainStudentId = cleanString(student.mainStudentId, MAX_ID_LENGTH);
  if (!/^[a-f0-9]{24}$/.test(mainStudentId) || String(evidence.mainStudentId) !== mainStudentId) return { status: "verification-required", data: null };
  try {
    const model = await getCertificateModel();
    const rows = await model.find({ mainStudentId }).select("certificateId mainStudentId dashboardStudentId internshipPlanCode internshipDurationDays status workflowStatus eligibilityPolicyVersion eligibilityApprovalStatus dashboardCertificateUnlocked formStatus formRevision pdfStatus pdfVersion +pdfSha256 issueDate expiryDate revokedAt issuedByRole").limit(2).maxTimeMS(8000).lean().exec();
    if (rows.length > 1) return { status: "verification-required", data: null };
    const certificate = rows[0];
    if (!certificate) return { status: "not-created", data: { eligible: liveVerified && eligible, canRequestUnlock: capabilities.canRequestUnlock && liveVerified && eligible, portalUrl: "/student-admin/certificates" } };
    if (certificate.dashboardStudentId !== evidence.dashboardStudentId || certificate.internshipPlanCode !== evidence.internshipPlanCode || certificate.internshipDurationDays !== evidence.internshipDurationDays) return { status: "verification-required", data: null };
    const safeCertificate = {
      ...certificate,
      certificateId: typeof certificate.certificateId === "string" ? certificate.certificateId : String(certificate.certificateId ?? ""),
      status: typeof certificate.status === "string" ? certificate.status : undefined,
      workflowStatus: typeof certificate.workflowStatus === "string" ? certificate.workflowStatus : undefined,
      eligibilityPolicyVersion: typeof certificate.eligibilityPolicyVersion === "number" ? certificate.eligibilityPolicyVersion : undefined,
      pdfStatus: typeof certificate.pdfStatus === "string" ? certificate.pdfStatus : undefined,
      issueDate: certificate.issueDate instanceof Date ? certificate.issueDate : undefined,
      expiryDate: certificate.expiryDate instanceof Date ? certificate.expiryDate : undefined,
      revokedAt: certificate.revokedAt instanceof Date ? certificate.revokedAt : undefined,
    };
    const status = getEffectiveCertificateStatus(safeCertificate);
    let emailStatus: string | null = null;
    if (status === "issued" && typeof certificate.pdfVersion === "number" && certificate.pdfVersion > 0) {
      try {
        const jobs = await getCertificateEmailJobModel();
        const pdfSha256 = typeof certificate.pdfSha256 === "string" ? certificate.pdfSha256 : null;
        if (pdfSha256 !== null) {
          const job = await jobs.findOne({ _id: getCertificateEmailDeliveryKey(cleanString(certificate.certificateId), certificate.pdfVersion), mainStudentId, pdfSha256 }).select("status").maxTimeMS(8000).lean().exec();
          emailStatus = job?.status ?? "not-queued";
        }
      } catch { emailStatus = null; }
    }
    return { status: "available", data: { certificateId: certificate.certificateId, status, workflowStatus: certificate.workflowStatus, eligibilityApprovalStatus: certificate.eligibilityApprovalStatus, unlocked: certificate.dashboardCertificateUnlocked === true, formStatus: certificate.formStatus, formRevision: certificate.formRevision, pdfStatus: certificate.pdfStatus, issueDate: safeDate(certificate.issueDate), emailStatus, emailStatusSource: "delivery-job", portalUrl: "/student-admin/certificates", eligible: liveVerified && eligible, canRequestUnlock: false } };
  } catch { return { status: "unavailable", data: null }; }
}

function getCertificatePolicy(admin: AuthenticatedStudentAdmin) {
  return { ...getStudentAdminCertificateCapabilities(admin), portalUrl: "/student-admin/certificates", requiredProgressPercentage: 100, requiresVerifiedProgress: true, requiresCompletedDuration: true, requiresMainAdminApproval: true, finalAssessmentRequired: false, projectRequired: true, automaticDraftGeneration: false, finalIssueAuthority: "MAIN_ADMIN", emailAuthority: "MAIN_ADMIN", weeklyAssessmentPassingRequired: false, readOnlyDashboard: true };
}

async function loadGlobalPlanStatistics() {
  const results = await Promise.allSettled(Object.values(INTERNSHIP_PLANS).map(async plan => ({
    ...plan,
    totalStudents: await (await getStudentOperationsModel()).countDocuments({ internshipPlanCode: plan.code, applicationStatus: "approved", paymentStatus: "paid", studentOpsApprovalStatus: "approved" }).maxTimeMS(8000).exec(),
    scope: "global",
  })));
  return results.map((result, index) => result.status === "fulfilled" ? result.value : { ...Object.values(INTERNSHIP_PLANS)[index], totalStudents: null, scope: "global" });
}

function canReadLiveProgress(admin: AuthenticatedStudentAdmin): boolean {
  const p = admin.effectivePermissions;
  return admin.mainAdminApproved === true && p.students === true && p.internships === true &&
    p.manageInternshipTasks === true && p.manageInternshipAssessments === true &&
    p.manageInternshipCoding === true && p.manageInternshipProjects === true;
}

async function loadLiveProgress(admin: AuthenticatedStudentAdmin, student: StudentOperationsDashboardStudent, evidence: StudentOperationsAccessRecord) {
  if (!canReadLiveProgress(admin)) return { status: "restricted", data: null };
  const mainId = cleanString(student.mainStudentId, MAX_ID_LENGTH);
  if (!/^[a-f0-9]{24}$/i.test(mainId) || String(evidence.mainStudentId) !== mainId) return { status: "verification-required", data: null };
  try {
    const progress = await getVerifiedStudentProgress(mainId);
    if (progress.studentId !== mainId || progress.internId !== evidence.dashboardStudentId || progress.planCode !== evidence.internshipPlanCode || progress.durationDays !== evidence.internshipDurationDays || safeDate(progress.internshipStartedAt) !== safeDate(evidence.internshipStartedAt) || safeDate(progress.internshipEndsAt) !== safeDate(evidence.internshipEndsAt)) return { status: "verification-required", data: null };
    return { status: progress.progressVerified ? "verified" : "verification-required", data: {
      overallProgressPercentage: progress.overallProgressPercentage,
      taskCompletionPercentage: progress.taskCompletionPercentage,
      progressVerified: progress.progressVerified,
      completionEligible: progress.completionEligible,
      certificateEligible: progress.certificateEligible,
      durationCompleted: progress.durationCompleted,
      blockers: progress.blockers,
      attendance: progress.attendance,
      coding: progress.coding,
      projects: progress.projects,
      weeklyAssessmentCompletionPercentage: progress.weeklyAssessmentCompletionPercentage,
      weeklyAssessmentPercentage: progress.weeklyAssessmentPercentage,
      weeklyAssessments: { ...progress.weeklyAssessments, passingRequired: false, resultMode: "score-only" },
      source: "live_verified_training_records",
      generatedAt: new Date().toISOString(),
    } };
  } catch (error) {
    return { status: error instanceof StudentProgressServiceError && error.statusCode < 500 ? "verification-required" : "unavailable", data: null };
  }
}

function getWeeklyPolicy() {
  return {
    scheduleMode: "enrollment",
    sharedDomainWeekBank: true,
    automaticPlanEligibility: true,
    timezone: "Asia/Kolkata",
    assessmentDay: "Saturday",
    opensAt: "00:00",
    closesAt: "00:00",
    closesOn: "Sunday",
    endExclusive: true,
    questionCount: 30,
    marksPerQuestion: 1,
    totalMarks: 30,
    durationMinutes: 15,
    maximumAttempts: 1,
    negativeMarking: false,
    passingRequired: false,
    resultMode: "score-only",
    plans: Object.values(INTERNSHIP_PLANS).map(plan => ({ planCode: plan.code, durationDays: plan.durationDays, maximumWeekNumber: getWeeklyAssessmentPlanConfig(plan.code)?.maximumWeekNumber ?? null })),
  };
}

function getWorkflow() {
  return {
    source: "STUDENT_OPERATIONS_DATABASE",
    mainAdminApprovalAuthority: "MAIN_ADMIN",
    operationsApprovalAuthority:
      "STUDENT_OPERATIONS_ADMIN",
    dashboardAccessRequiresMainAdminApproval: true,
    dashboardAccessRequiresAssessmentPass: true,
    selectionAssessmentRequiresPass: true,
    weeklyAssessmentRequiresPass: false,
    finalAssessmentRequired: false,
    projectRequired: true,
    weeklyAssessmentPolicy: getWeeklyPolicy(),
    dashboardAccessRequiresVerifiedPayment: true,
    dashboardAccessRequiresOperationsApproval: true,
    dashboardAccessRequiresPermanentInternId: true,
    dashboardAccessRequiresValidCredentials: true,
    planSelectionWindowSeconds:
      PLAN_SELECTION_WINDOW_SECONDS,
    checkoutSessionSeconds:
      CHECKOUT_SESSION_SECONDS,
    initialCredentialValiditySeconds: null,
    assessmentCredentialValiditySeconds: ASSESSMENT_CREDENTIAL_VALIDITY_SECONDS,
    applicantExpiryBlocksPaidAdmission: false,
    separateApplicantAndInternCredentials: true,
    loginUrl: "/login",
    dashboardCredentialValidity: "internship-end",
    dashboardCredentialCountdownRequired: false,
    supportedPlanCodes: Object.keys(
      INTERNSHIP_PLANS,
    ),
    currency: "INR",
    authoritativePaymentValidationRequired: true,
    authoritativeAccessValidationRequired: true,
    certificateRequiresVerifiedProgressPercentage: 100,
    certificateRequiresMainAdminApproval: true,
    readOnly: true,
  };
}

function getViewer(admin: AuthenticatedStudentAdmin) {
  const effectivePermissions = Object.fromEntries(
    STUDENT_ADMIN_PERMISSION_KEYS.map((permission) => [
      permission,
      admin.effectivePermissions[permission] === true,
    ]),
  );
  const canManageEmailCenter =
    admin.mainAdminApproved === true &&
    effectivePermissions.manageEmailCenter === true;
  const canSendInternshipInvitations =
    canManageEmailCenter &&
    effectivePermissions.sendInternshipInvitations === true;

  return {
    id: admin.id,
    adminId: admin.adminId,
    identifier: admin.identifier,
    fullName: admin.fullName,
    role: "Student Operations Admin",
    adminRole: admin.adminRole,
    sessionType: admin.sessionType,
    mainAdminApproved: admin.mainAdminApproved,
    mainAdminApprovalStatus: admin.mainAdminApprovalStatus,
    permissionsVersion: admin.permissionsVersion,
    expiresAt: admin.expiresAt.toISOString(),
    permissions: effectivePermissions,
    effectivePermissions,
    permissionSummary: {
      total: STUDENT_ADMIN_PERMISSION_KEYS.length,
      granted: Object.values(effectivePermissions).filter(Boolean).length,
    },
    emailCenter: {
      canAccess: canManageEmailCenter,
      canSendInvitations: canSendInternshipInvitations,
      requiresMainAdminApproval: true,
    },
  };
}

function serviceFailure(
  code: unknown,
): DashboardError {
  const normalized = cleanString(
    code,
    100,
  ).toUpperCase();

  if (normalized === "STUDENT_NOT_FOUND") {
    return new DashboardError(
      404,
      "STUDENT_NOT_FOUND",
      "The student record was not found.",
    );
  }

  if (
    normalized === "INVALID_ID" ||
    normalized === "INVALID_STUDENT_ID" ||
    normalized === "VALIDATION_ERROR"
  ) {
    return new DashboardError(
      400,
      "INVALID_REQUEST",
      "The supplied request is invalid.",
    );
  }

  if (normalized === "FORBIDDEN") {
    return new DashboardError(
      403,
      "STUDENT_ACCESS_RESTRICTED",
      "Access to this student record is restricted.",
    );
  }

  if (
    normalized === "UNAUTHORIZED" ||
    normalized === "INVALID_SESSION" ||
    normalized === "SESSION_EXPIRED"
  ) {
    return new DashboardError(
      503,
      "STUDENT_SERVICE_AUTHORIZATION_UNAVAILABLE",
      "Student Operations service authorization is temporarily unavailable.",
    );
  }

  return new DashboardError(
    503,
    "STUDENT_SERVICE_UNAVAILABLE",
    "Student Operations records are temporarily unavailable.",
  );
}

function validateStudentId(id: string): void {
  if (!validIdentifier(id)) {
    throw new DashboardError(
      400,
      "INVALID_STUDENT_ID",
      "The supplied student ID is invalid.",
    );
  }
}

function handleError(
  error: unknown,
  requestId: string,
): NextResponse {
  if (isStudentAdminAuthError(error)) {
    return secureResponse(
      createStudentAdminAuthErrorResponse(
        error,
        requestId,
      ),
      requestId,
    );
  }

  if (error instanceof DashboardError) {
    if (error.status >= 500) {
      console.error(
        "[StudentOperationsDashboard]",
        {
          requestId,
          code: error.code,
          status: error.status,
        },
      );
    }

    return fail(
      requestId,
      error.status,
      error.code,
      error.message,
    );
  }

  const errorName =
    error instanceof Error
      ? error.name
      : "UnknownError";

  console.error(
    "[StudentOperationsDashboard]",
    {
      requestId,
      errorName,
    },
  );

  if (
    [
      "MongoNetworkError",
      "MongoNetworkTimeoutError",
      "MongoServerSelectionError",
      "MongooseServerSelectionError",
      "MongoTimeoutError",
      "MongoNotConnectedError",
      "MongoPoolClearedError",
      "MongoOperationTimeoutError",
      "TimeoutError",
    ].includes(errorName)
  ) {
    return fail(
      requestId,
      503,
      "DATABASE_UNAVAILABLE",
      "The dashboard database is temporarily unavailable.",
    );
  }

  return fail(
    requestId,
    500,
    "INTERNAL_SERVER_ERROR",
    "Unable to load the Student Operations dashboard.",
  );
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    validateOrigin(request);

    const admin =
      await authenticateStudentAdmin(request);

    if (request.nextUrl.search === "?view=viewer") {
      return reply(requestId, 200, { success: true, data: { viewer: getViewer(admin) } });
    }
    if (request.nextUrl.search === "?view=enrollment") {
      const [overview, moduleStatistics] = await Promise.all([enrollmentOverview(), loadModuleStatistics(admin)]);
      await revalidateViewer(request, admin);
      return reply(requestId, 200, { success: true, data: { ...overview, moduleStatistics, viewer: getViewer(admin) } });
    }
    validateQueryParameters(request);

    const viewer = getViewer(admin);

    const id = queryValue(
      request,
      "id",
      MAX_ID_LENGTH,
    );

    if (request.nextUrl.searchParams.has("id")) {
      validateStudentId(id);

      if (
        Array.from(
          request.nextUrl.searchParams.keys(),
        ).some((key) => key !== "id")
      ) {
        throw new DashboardError(
          400,
          "INVALID_DETAIL_QUERY",
          "Student detail requests cannot include list filters.",
        );
      }

      const result =
        await getStudentOperationsDashboardRecord(id);

      if (!result.success || !result.data) {
        throw serviceFailure(result.code);
      }

      const evidence = await loadEvidence([result.data]);
      const liveProgress = await loadLiveProgress(admin, result.data, evidence.get(result.data.id)!);
      const certificateSummary = await loadCertificateSummary(admin, result.data, evidence.get(result.data.id)!, liveProgress.status === "verified", liveProgress.data?.certificateEligible === true);
      await loadEvidence([result.data]);
      await revalidateViewer(request, admin);
      return reply(requestId, 200, {
        success: true,
        message: "Student record loaded successfully.",
        data: {
          student: normalizeStudent(
            result.data,
            Date.now(),
            evidence.get(result.data.id)!,
            getStudentAdminCertificateCapabilities(admin).canView,
            canReadLiveProgress(admin),
          ),
          liveProgress,
          authoritativeVerification: {
            status: liveProgress.status,
            verifiedTrainingProgress: liveProgress.status === "verified",
            paymentLedgerCheckedByProgressService: liveProgress.data !== null,
            dashboardSessionVerified: false,
          },
          certificateSummary,
          certificatePolicy: getCertificatePolicy(admin),
          weeklyAssessmentPolicy: getWeeklyPolicy(),
          progressMetadata: { source: "live_verified_training_records", liveVerified: liveProgress.status === "verified", requiredProgressPercentage: 100 },
          internshipPlans: Object.values(
            INTERNSHIP_PLANS,
          ),
          workflow: getWorkflow(),
          permissions: viewer.effectivePermissions,
          effectivePermissions:
            viewer.effectivePermissions,
          viewer,
          emailCenter: viewer.emailCenter,
          generatedAt: new Date().toISOString(),
        },
      });
    }

    const query = parseQuery(request);

    const [studentsResult, statisticsResult, moduleStatistics, globalPlanStatistics] =
      await Promise.all([
        listStudentOperationsDashboardRecords(query),
        loadStats(),
        loadModuleStatistics(admin),
        loadGlobalPlanStatistics(),
      ]);

    if (
      !studentsResult.success ||
      !studentsResult.data
    ) {
      throw serviceFailure(studentsResult.code);
    }

    const result = studentsResult.data;

    const total = safeInteger(result.total);
    const page = safeInteger(result.page);
    const limit = safeInteger(result.limit);
    const totalPages = safeInteger(result.totalPages);

    if (
      !Array.isArray(result.students) ||
      total === null ||
      page === null ||
      page < 1 ||
      page > MAX_PAGE ||
      limit === null ||
      limit < 1 ||
      limit > MAX_PAGE_SIZE ||
      totalPages === null ||
      result.students.length > limit ||
      result.students.length > total ||
      limit !== query.limit ||
      page !== query.page
    ) {
      throw new DashboardError(
        500,
        "INVALID_DASHBOARD_RESPONSE",
        "Student Operations returned an invalid dashboard response.",
      );
    }

    const evidence = await loadEvidence(result.students);
    const now = Date.now();
    const students = result.students.map((student) =>
      normalizeStudent(student, now, evidence.get(student.id)!, getStudentAdminCertificateCapabilities(admin).canView, canReadLiveProgress(admin)),
    );

    const uniqueIds = new Set(
      students.map((student) => student.id),
    );

    if (uniqueIds.size !== students.length) {
      throw new DashboardError(
        500,
        "DUPLICATE_STUDENT_RECORDS",
        "Duplicate synchronized student records were detected.",
      );
    }

    if (
      query.internshipPlanCode &&
      students.some(
        (student) =>
          student.internshipPlanCode !==
          query.internshipPlanCode,
      )
    ) {
      throw new DashboardError(
        503,
        "PLAN_FILTER_UNAVAILABLE",
        "The Student Operations service did not apply the requested internship plan filter.",
      );
    }

    const expectedTotalPages = Math.ceil(
      total / limit,
    );

    if (
      totalPages !== expectedTotalPages && !(total === 0 && totalPages === 1)
    ) {
      throw new DashboardError(
        503,
        "PAGINATION_REFRESH_REQUIRED",
        "Student records changed while loading. Please refresh the dashboard.",
      );
    }

    const {
      stats,
      unavailable,
      complete,
    } = statisticsResult;

    const currentPageStatistics = {
      totalStudents: students.filter(student => student.applicationStatus === "approved" && student.studentOpsApprovalStatus === "approved" && student.paymentRecordConsistent === true).length,
      activeStudents: students.filter(
        (student) =>
          student.workflowStage === "active",
      ).length,
      completedStudents: students.filter(
        (student) =>
          student.workflowStage === "completed",
      ).length,
      paymentReviewStudents: students.filter(
        (student) =>
          student.workflowStage ===
          "payment_verification_review",
      ).length,
      pendingOperationsApprovals: students.filter(
        (student) =>
          student.workflowStage ===
          "operations_review",
      ).length,
      accessReviewRequired: students.filter(
        (student) =>
          student.accessReviewRequired === true,
      ).length,
    };

    const currentPagePlanStatistics = Object.values(
      INTERNSHIP_PLANS,
    ).map((plan) => {
      const matching = students.filter(
        (student) =>
          student.internshipPlanCode === plan.code &&
          student.studentOpsApprovalStatus === "approved" &&
          student.paymentRecordConsistent === true,
      );

      return {
        ...plan,
        totalStudents: matching.length,
        activeStudents: matching.filter(
          (student) =>
            student.workflowStage === "active",
        ).length,
        completedStudents: matching.filter(
          (student) =>
            student.workflowStage === "completed",
        ).length,
        reportedPaidStudents: matching.filter(
          (student) =>
            student.paymentReportedSuccessful === true,
        ).length,
        scope: "current_page",
      };
    });

    if (!complete) {
      console.warn(
        "[StudentOperationsDashboard]",
        {
          requestId,
          code: "PARTIAL_STATISTICS",
          unavailable,
        },
      );
    }

    await loadEvidence(result.students);
    await revalidateViewer(request, admin);
    return reply(requestId, 200, {
      success: true,
      message: complete
        ? "Student Operations dashboard loaded successfully."
        : "Dashboard records loaded with partial statistics.",
      data: {
        stats,
        statistics: {
          ...stats,
          activeOperationsStudents:
            stats.activeStudents,
          pendingReviewStudents:
            stats.pendingOperationsApprovals,
          paidStudents:
            stats.paidEnrollments,
          rejectedStudents:
            stats.failedStudents,
        },
        statisticsMetadata: {
          complete,
          unavailable,
          scope: "global",
          source:
            "synchronized_student_operations_records",
          paymentCountsAuthoritative: false,
          activeCountsAuthoritative: false,
          completionCountsAuthoritative: false,
          snapshotConsistent: false,
          generatedAt: new Date().toISOString(),
        },
        currentPageStatistics,
        currentPagePlanStatistics,
        globalPlanStatistics,
        moduleStatistics,
        certificatePolicy: getCertificatePolicy(admin),
        weeklyAssessmentPolicy: getWeeklyPolicy(),
        progressMetadata: { source: "synchronized_student_operations_records", liveVerified: false, liveDetailAvailable: canReadLiveProgress(admin), certificateUnlockRequiresLiveProgress: true, requiredProgressPercentage: 100 },
        internshipPlans: Object.values(
          INTERNSHIP_PLANS,
        ),
        workflow: getWorkflow(),
        recentStudents: students,
        students,
        total,
        page,
        limit,
        totalPages: expectedTotalPages,
        pagination: {
          page,
          limit,
          total,
          totalPages: expectedTotalPages,
          hasPreviousPage: page > 1,
          hasNextPage: page < expectedTotalPages,
          hasMore: page < expectedTotalPages,
        },
        filters: query,
        permissions: viewer.effectivePermissions,
        effectivePermissions:
          viewer.effectivePermissions,
        viewer,
        emailCenter: viewer.emailCenter,
        capabilities: {
          readOnly: true,
          studentDetails: true,
          pagination: true,
          search: true,
          statusFilters: true,
          canonicalInternshipPlans: true,
          workflowMonitoring: true,
          paymentRecordMonitoring: true,
          authoritativePaymentVerification: false,
          dashboardAccessMutation: false,
          certificateApproval: false,
          certificateWorkspace: getStudentAdminCertificateCapabilities(admin).canView,
          certificateDetailSummary: getStudentAdminCertificateCapabilities(admin).canView,
          globalPlanStatistics: true,
          moduleStatistics: true,
          liveProgressVerification: canReadLiveProgress(admin),
          liveProgressScope: "student_detail",
          weeklyAssessmentBank: admin.effectivePermissions.manageInternshipAssessments === true,
          weeklyAssessmentScoreOnly: true,
          enrollmentBasedSaturdaySchedule: true,
          currentPagePlanStatistics: true,
          emailCenter: viewer.emailCenter.canAccess,
          sendInternshipInvitations: viewer.emailCenter.canSendInvitations,
        },
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (error: unknown) {
    return handleError(error, requestId);
  }
}

export async function HEAD(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    validateOrigin(request);

    await authenticateStudentAdmin(request);

    validateQueryParameters(request);
    if (request.nextUrl.searchParams.has("id")) {
      validateStudentId(queryValue(request, "id", MAX_ID_LENGTH));
      if (Array.from(request.nextUrl.searchParams.keys()).some(key => key !== "id")) {
        throw new DashboardError(400, "INVALID_DETAIL_QUERY", "Student detail requests cannot include list filters.");
      }
    } else {
      parseQuery(request);
    }

    return secureResponse(
      new NextResponse(null, {
        status: 200,
      }),
      requestId,
    );
  } catch (error: unknown) {
    const response = handleError(
      error,
      requestId,
    );

    return new NextResponse(null, {
      status: response.status,
      headers: response.headers,
    });
  }
}

export async function OPTIONS(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    validateOrigin(request);

    return secureResponse(
      new NextResponse(null, {
        status: 204,
        headers: {
          Allow: "GET, HEAD, OPTIONS",
        },
      }),
      requestId,
    );
  } catch (error: unknown) {
    return handleError(error, requestId);
  }
}

function methodNotAllowed(): NextResponse {
  return fail(
    randomUUID(),
    405,
    "METHOD_NOT_ALLOWED",
    "The dashboard endpoint is read-only.",
  );
}

export async function POST(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PUT(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PATCH(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed();
}
