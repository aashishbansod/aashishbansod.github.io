"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BriefcaseBusiness,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clock3,
  CreditCard,
  Download,
  Eye,
  LockKeyhole,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from "lucide-react";

type UnknownRecord = Record<string, unknown>;

type PlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";

type Tone =
  | "success"
  | "warning"
  | "danger"
  | "neutral"
  | "blue";

const TEXT_FIELDS = [
  "studentId",
  "dashboardStudentId",
  "applicationId",
  "applicantId",
  "applicationDomain",
  "selectionAssessmentDomain",
  "selectionAssessmentId",
  "selectionAttemptId",
  "fullName",
  "dateOfBirth",
  "email",
  "phone",
  "applicationStatus",
  "adminApprovalStatus",
  "adminApprovedBy",
  "adminApprovedAt",
  "assessmentStatus",
  "resultStatus",
  "assessmentCompletedAt",
  "resultDeclaredAt",
  "internshipStatus",
  "internshipPlan",
  "internshipPlanCode",
  "internshipTrack",
  "internshipSelectionAt",
  "internshipSelectionWindowStartedAt",
  "internshipSelectionDeadlineAt",
  "internshipPlanSelectedAt",
  "internshipPlanSelectionExpiresAt",
  "internshipStartedAt",
  "internshipEndsAt",
  "internshipCompletedAt",
  "internshipExpiredAt",
  "credentialsExpiresAt",
  "initialCredentialsExpiresAt",
  "paymentStatus",
  "paymentCurrency",
  "paymentAttemptGroupId",
  "razorpayOrderId",
  "razorpayPaymentId",
  "razorpayCheckoutCreatedAt",
  "razorpayCheckoutExpiresAt",
  "paymentExpiredAt",
  "paymentVerificationSource",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "paymentGatewayOrderStatus",
  "paymentGatewayPaymentStatus",
  "paymentReconciliationReason",
  "paymentRefundedAt",
  "receiptEmailSentAt",
  "studentOpsApprovalStatus",
  "studentOpsStatus",
  "studentOpsApprovedBy",
  "studentOpsApprovedAt",
  "studentOpsReviewedAt",
  "studentOpsRejectionReason",
  "operationsSyncStatus",
  "operationsLastSyncedAt",
  "dashboardStatus",
  "dashboardLoginEnabledAt",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsRegeneratedAt",
  "dashboardCredentialsExpiresAt",
  "dashboardCredentialsEmailSentAt",
  "dashboardPasswordChangedAt",
  "dashboardActivatedAt",
  "dashboardDeactivatedAt",
  "dashboardDeactivationReason",
  "dashboardLastLoginAt",
  "dashboardLockedUntil",
  "learningStatus",
  "weeklyAssessmentStatus",
  "saturdayAssessmentStatus",
  "projectStatus",
  "certificateStatus",
  "certificateId",
  "certificateGeneratedAt",
  "createdAt",
  "updatedAt",
] as const;

const NUMBER_FIELDS = [
  "flowVersion",
  "expectedReviewHours",
  "assessmentScore",
  "assessmentPassingScore",
  "internshipDurationMonths",
  "internshipDurationDays",
  "paymentAmount",
  "paymentRefundAmount",
  "totalRefundedAmount",
  "dashboardLoginAttempts",
  "currentLearningDay",
  "completedLearningDays",
  "totalTasksAssigned",
  "totalTasksSubmitted",
  "totalTasksApproved",
  "taskCompletionPercentage",
  "learningProgressPercentage",
  "attendancePercentage",
  "weeklyAssessmentScore",
  "saturdayAssessmentScore",
  "projectCompletionPercentage",
] as const;

const BOOLEAN_FIELDS = [
  "assessmentPassed",
  "paymentVerified",
  "readyForOperations",
  "dateOfBirthRecorded",
  "reviewReady",
  "emailVerified",
  "isEmailVerified",
  "internshipApplicationAllowed",
  "internshipSelectionWindowExpired",
  "paymentReconciliationRequired",
  "reconciliationRequired",
  "receiptEmailSent",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsEmailSent",
  "dashboardMustChangePassword",
  "dashboardAccountLocked",
  "mustChangePassword",
  "canSyncEnrollment",
  "enrollmentSyncRequired",
  "canResendCredentials",
] as const;

type TextField = (typeof TEXT_FIELDS)[number];

type NumberField = (typeof NUMBER_FIELDS)[number];

type BooleanField = (typeof BOOLEAN_FIELDS)[number];

type Student = {
  id: string;
} & Partial<Record<TextField, string>>
  & Partial<Record<NumberField, number>>
  & Partial<Record<BooleanField, boolean>>;

type Statistics = {
  totalStudents?: number;
  dashboardLoginEnabled?: number;
  dashboardLoginDisabled?: number;
  activeDashboardLogins?: number;
  inactiveDashboardLogins?: number;
  paidStudents?: number;
  pendingPayments?: number;
  expiredPayments?: number;
  planCounts?: Partial<Record<PlanCode, number>>;
};

type StudentData = {
  students: Student[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  statistics: Statistics;
  permissions: Record<string, boolean>;
  generatedAt?: string;
};

type Snapshot = {
  query: string;
  data: StudentData;
  receivedAt: number;
};

type RequestFailure = {
  query: string;
  message: string;
};

type FilterKey =
  | "studentOpsStatus"
  | "studentOpsApprovalStatus"
  | "applicationStatus"
  | "assessmentStatus"
  | "internshipStatus"
  | "paymentStatus"
  | "dashboardStatus"
  | "dashboardLoginEnabled";

type Filters = Record<FilterKey, string>;

type WorkflowState =
  | "complete"
  | "pending"
  | "blocked"
  | "unconfirmed";

type WorkflowStage = {
  title: string;
  description: string;
  state: WorkflowState;
};

type PaymentState =
  | "reported-paid"
  | "evidence-reported"
  | "reconciliation"
  | "refunded"
  | "pending"
  | "unpaid"
  | "failed"
  | "expired"
  | "unknown";

type AccessState =
  | "reported-active"
  | "restricted"
  | "disabled"
  | "expired"
  | "review-required"
  | "unknown";

const API_URL = "/api/student-admin/students";

const LOGIN_URL =
  "/login?next=%2Fstudent-admin%2Fstudents";

const PAGE_SIZE = 25;

const MAX_PAGE = 10000;

const SEARCH_LIMIT = 120;

const REFRESH_INTERVAL = 30000;

const REQUEST_TIMEOUT = 25000;

const DAY_MS = 86400000;

const FLOW_LIMITS = Object.freeze({
  selectionHours: 72,
  checkoutMinutes: 10,
});

const PLAN_DETAILS = Object.freeze({
  ONE_MONTH: Object.freeze({
    label: "1 Month",
    months: 1,
    days: 30,
    amount: 499,
    currency: "INR",
  }),
  THREE_MONTHS: Object.freeze({
    label: "3 Months",
    months: 3,
    days: 90,
    amount: 999,
    currency: "INR",
  }),
  SIX_MONTHS: Object.freeze({
    label: "6 Months",
    months: 6,
    days: 180,
    amount: 1699,
    currency: "INR",
  }),
});

const PLAN_CODES: PlanCode[] = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
];

const EMPTY_FILTERS: Filters = {
  studentOpsStatus: "",
  studentOpsApprovalStatus: "",
  applicationStatus: "",
  assessmentStatus: "",
  internshipStatus: "",
  paymentStatus: "",
  dashboardStatus: "",
  dashboardLoginEnabled: "",
};

const FILTERS: {
  key: FilterKey;
  label: string;
  options: string[];
}[] = [
  {
    key: "studentOpsStatus",
    label: "Operations status",
    options: [
      "active",
      "pending",
      "pending-review",
      "rejected",
      "suspended",
      "completed",
    ],
  },
  {
    key: "studentOpsApprovalStatus",
    label: "Operations approval",
    options: ["approved"],
  },
  {
    key: "applicationStatus",
    label: "Main application",
    options: ["approved"],
  },
  {
    key: "assessmentStatus",
    label: "Assessment",
    options: [
      "not-started",
      "in-progress",
      "passed",
      "failed",
      "evaluated",
    ],
  },
  {
    key: "internshipStatus",
    label: "Internship status",
    options: [
      "not-started",
      "pending",
      "approved",
      "active",
      "completed",
      "rejected",
    ],
  },
  {
    key: "paymentStatus",
    label: "Payment status",
    options: [
      "unpaid",
      "pending",
      "paid",
      "failed",
      "refunded",
    ],
  },
  {
    key: "dashboardStatus",
    label: "Dashboard status",
    options: [
      "locked",
      "pending",
      "active",
      "completed",
      "disabled",
    ],
  },
  {
    key: "dashboardLoginEnabled",
    label: "Dashboard login",
    options: [
      "true",
      "false",
    ],
  },
];

const TONES: Record<Tone, string> = {
  success:
    "border-emerald-200 bg-emerald-50 text-emerald-700",
  warning:
    "border-amber-200 bg-amber-50 text-amber-800",
  danger:
    "border-rose-200 bg-rose-50 text-rose-700",
  neutral:
    "border-slate-200 bg-slate-100 text-slate-600",
  blue:
    "border-blue-200 bg-blue-50 text-blue-700",
};

const PANEL =
  "rounded-2xl border border-slate-200 bg-white shadow-sm";

const BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-slate-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40";

const PRIMARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40";

const INPUT =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const NUMBER_FORMAT = new Intl.NumberFormat("en-IN");

const DATE_FORMAT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

const DATETIME_FORMAT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});

function isRecord(value: unknown): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function asRecord(value: unknown): UnknownRecord {
  return isRecord(value) ? value : {};
}

function safeText(
  value: unknown,
  fallback = "—",
  maxLength = 1000,
): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLength);

  return normalized || fallback;
}

function normalize(value: unknown): string {
  return safeText(value, "", 100)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function count(value: unknown): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return undefined;
  }

  return value;
}

function numberValue(
  value: unknown,
): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    return undefined;
  }

  return value;
}

function percentageValue(
  value: unknown,
): number | undefined {
  const numeric = numberValue(value);

  return numeric !== undefined && numeric <= 100
    ? numeric
    : undefined;
}

function timestamp(
  value: unknown,
): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const parsed = Date.parse(value);

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

function dateValue(
  value: unknown,
): string | undefined {
  const parsed = timestamp(value);

  return parsed === null
    ? undefined
    : new Date(parsed).toISOString();
}

function formatCount(
  value: number | undefined,
): string {
  return value === undefined
    ? "—"
    : NUMBER_FORMAT.format(value);
}

function titleCase(value: unknown): string {
  return safeText(value, "Not available", 150)
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) =>
      letter.toUpperCase(),
    );
}

function dateTime(value: unknown): string {
  const parsed = timestamp(value);

  return parsed === null
    ? "—"
    : `${DATETIME_FORMAT.format(new Date(parsed))} IST`;
}

function dateOnly(value: unknown): string {
  const parsed = timestamp(value);

  return parsed === null
    ? "—"
    : DATE_FORMAT.format(new Date(parsed));
}

function money(
  amount: unknown,
  currency: unknown = "INR",
): string {
  const value = numberValue(amount);

  const code = safeText(currency, "", 3)
    .toUpperCase();

  if (
    value === undefined ||
    !/^[A-Z]{3}$/.test(code)
  ) {
    return "—";
  }

  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${code} ${NUMBER_FORMAT.format(value)}`;
  }
}

function initials(value: unknown): string {
  return (
    safeText(value, "Student", 150)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) =>
        part.charAt(0).toUpperCase(),
      )
      .join("") || "ST"
  );
}

function normalizePlanCode(
  value: unknown,
): PlanCode | null {
  const code = safeText(value, "", 100)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  switch (code) {
    case "ONE_MONTH":
    case "ONE_MONTH_PLAN":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
    case "MONTHLY":
    case "1":
      return "ONE_MONTH";

    case "THREE_MONTHS":
    case "THREE_MONTH":
    case "THREE_MONTH_PLAN":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
    case "QUARTERLY":
    case "3":
      return "THREE_MONTHS";

    case "SIX_MONTHS":
    case "SIX_MONTH":
    case "SIX_MONTH_PLAN":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
    case "HALF_YEARLY":
    case "6":
      return "SIX_MONTHS";

    default:
      return null;
  }
}

function resolvePlanCode(
  student: Student,
): PlanCode | null {
  const explicitCode = safeText(
    student.internshipPlanCode,
    "",
  );

  if (explicitCode) {
    return normalizePlanCode(explicitCode);
  }

  return normalizePlanCode(
    student.internshipPlan,
  );
}

function resolvePlan(student: Student) {
  const code = resolvePlanCode(student);

  return code ? PLAN_DETAILS[code] : null;
}

function normalizeStudent(
  value: unknown,
): Student {
  if (!isRecord(value)) {
    throw new Error(
      "Invalid student record received.",
    );
  }

  const id = safeText(
    value.id,
    safeText(
      value._id,
      safeText(value.studentId, "", 150),
      150,
    ),
    150,
  );

  if (
    !id ||
    typeof value.fullName !== "string" ||
    typeof value.email !== "string"
  ) {
    throw new Error(
      "A student record contains invalid identity data.",
    );
  }

  const student: Student = { id };

  for (const field of TEXT_FIELDS) {
    const raw = value[field];

    if (typeof raw !== "string") {
      continue;
    }

    if (
      field.endsWith("At") ||
      field.endsWith("Until")
    ) {
      const parsed = dateValue(raw);

      if (parsed) {
        student[field] = parsed;
      }

      continue;
    }

    student[field] = safeText(
      raw,
      "",
      field.endsWith("Reason") ? 1000 : 300,
    );
  }

  for (const field of NUMBER_FIELDS) {
    const raw = numberValue(value[field]);

    if (raw !== undefined) {
      student[field] = raw;
    }
  }

  for (const field of BOOLEAN_FIELDS) {
    const eligibility = asRecord(value.eligibility);
    const nested = ["canSyncEnrollment", "enrollmentSyncRequired", "canResendCredentials", "assessmentPassed", "readyForOperations", "reviewReady"].includes(field);
    const raw = nested ? (typeof eligibility[field] === "boolean" ? eligibility[field] : ["assessmentPassed", "readyForOperations", "reviewReady"].includes(field) ? value[field] : undefined) : value[field];

    if (typeof raw === "boolean") {
      student[field] = raw;
    }
  }

  if (student.dateOfBirthRecorded !== true || !student.dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(student.dateOfBirth)) {
    delete student.dateOfBirth;
  }

  student.fullName = safeText(
    student.fullName,
    "Unnamed student",
    150,
  );

  student.email = safeText(
    student.email,
    "",
    254,
  );

  student.studentId = safeText(
    student.studentId,
    "",
    150,
  ).toUpperCase();

  student.dashboardStudentId = safeText(
    student.dashboardStudentId,
    safeText(value.permanentInternId, safeText(value.internId, "", 150), 150),
    150,
  ).toUpperCase();

  student.applicationId = safeText(
    student.applicationId,
    "",
    150,
  ).toUpperCase();

  student.internshipSelectionAt =
    student.internshipSelectionAt ||
    student.internshipPlanSelectedAt;

  student.internshipSelectionDeadlineAt =
    student.internshipSelectionDeadlineAt ||
    student.internshipPlanSelectionExpiresAt;

  student.initialCredentialsExpiresAt =
    student.initialCredentialsExpiresAt ||
    student.credentialsExpiresAt;

  student.studentOpsApprovalStatus =
    student.studentOpsApprovalStatus ||
    safeText(
      value.operationsApprovalStatus,
      "",
      80,
    );

  student.studentOpsStatus =
    student.studentOpsStatus ||
    safeText(
      value.operationsStatus,
      "",
      80,
    );

  student.studentOpsApprovedBy =
    student.studentOpsApprovedBy ||
    safeText(
      value.operationsApprovedBy,
      "",
      150,
    );

  student.studentOpsApprovedAt =
    student.studentOpsApprovedAt ||
    dateValue(value.operationsApprovedAt);

  student.operationsSyncStatus =
    student.operationsSyncStatus ||
    safeText(value.syncStatus, "", 80);

  student.operationsLastSyncedAt =
    student.operationsLastSyncedAt ||
    dateValue(value.lastSyncedAt);

  return student;
}

function normalizeStatistics(
  value: unknown,
): Statistics {
  const source = asRecord(value);

  const rawPlans = asRecord(source.planCounts);

  const planCounts: Partial<
    Record<PlanCode, number>
  > = {};

  for (const code of PLAN_CODES) {
    const value = count(rawPlans[code]);

    if (value !== undefined) {
      planCounts[code] = value;
    }
  }

  return {
    totalStudents: count(source.totalStudents),
    dashboardLoginEnabled: count(
      source.dashboardLoginEnabled,
    ),
    dashboardLoginDisabled: count(
      source.dashboardLoginDisabled,
    ),
    activeDashboardLogins: count(
      source.activeDashboardLogins,
    ),
    inactiveDashboardLogins: count(
      source.inactiveDashboardLogins,
    ),
    paidStudents: count(source.paidStudents),
    pendingPayments: count(source.pendingPayments),
    expiredPayments: count(source.expiredPayments),
    planCounts,
  };
}

function normalizePermissions(
  value: unknown,
): Record<string, boolean> {
  const source = asRecord(value);

  const result: Record<string, boolean> = {};

  const allowed = [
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
  ];

  for (const key of allowed) {
    const raw = source[key];

    if (typeof raw === "boolean") {
      result[key] = raw;
    }
  }

  return result;
}

function parseResponse(
  payload: unknown,
  requestedPage: number,
): StudentData {
  if (
    !isRecord(payload) ||
    payload.success !== true ||
    !isRecord(payload.data)
  ) {
    throw new Error(
      "The server returned an invalid student directory response.",
    );
  }

  const source = payload.data;

  if (!Array.isArray(source.students)) {
    throw new Error(
      "Student records are unavailable.",
    );
  }

  const total = count(source.total);

  const page = count(source.page);

  const limit = count(source.limit);

  const totalPages = count(source.totalPages);

  if (
    total === undefined ||
    page === undefined ||
    page < 1 ||
    limit === undefined ||
    limit < 1 ||
    limit > 100 ||
    totalPages === undefined ||
    source.students.length > limit ||
    total < source.students.length
  ) {
    throw new Error(
      "The student directory returned invalid pagination information.",
    );
  }

  if (
    total > 0 &&
    totalPages !== Math.ceil(total / limit)
  ) {
    throw new Error(
      "Pagination totals require synchronization.",
    );
  }

  if (
    total === 0 &&
    totalPages > 1
  ) {
    throw new Error(
      "Empty directory pagination is invalid.",
    );
  }

  if (
    page !== requestedPage &&
    page !== Math.max(
      1,
      Math.min(requestedPage, totalPages),
    )
  ) {
    throw new Error(
      "The server returned an unexpected page.",
    );
  }

  const students = source.students.map(
    normalizeStudent,
  );

  const seen = new Set<string>();

  for (const student of students) {
    if (seen.has(student.id)) {
      throw new Error(
        "Duplicate student records were received.",
      );
    }

    if (!isOperationsApproved(student)) {
      throw new Error("The approved interns directory returned an unapproved enrollment.");
    }
    seen.add(student.id);
  }

  const viewer = asRecord(source.viewer);
  if (asRecord(source.permissions).students !== true || asRecord(viewer.permissions).students !== true) throw new Error("Student directory permission is not confirmed.");
  if (!dateValue(source.generatedAt)) throw new Error("Missing directory generation timestamp.");
  return {
    students,
    total,
    page,
    limit,
    totalPages,
    statistics: normalizeStatistics(
      source.statistics,
    ),
    permissions: normalizePermissions(
      source.permissions ??
        asRecord(source.reviewer).permissions ??
        asRecord(source.administrator).permissions,
    ),
    generatedAt: dateValue(
      source.generatedAt,
    ),
  };
}

function isMainAdminApproved(
  student: Student,
): boolean {
  return (
    ["approved", "selected", "accepted"].includes(normalize(student.applicationStatus)) &&
    normalize(student.adminApprovalStatus) === "approved" &&
    /^[a-f0-9]{24}$/i.test(student.adminApprovedBy ?? "") &&
    timestamp(student.adminApprovedAt) !== null &&
    (timestamp(student.adminApprovedAt) ?? Infinity) <= Date.now()
  );
}

function domainKey(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 150) : "";
}

function isAssessmentPassed(student: Student): boolean {
  const score = student.assessmentScore;
  const threshold = student.assessmentPassingScore;
  if (student.assessmentPassed !== true || !["completed", "passed", "evaluated"].includes(normalize(student.assessmentStatus)) || !["passed", "qualified", "selected"].includes(normalize(student.resultStatus)) || typeof score !== "number" || !Number.isInteger(score) || score < 0 || typeof threshold !== "number" || !Number.isInteger(threshold) || threshold < 1 || score < threshold) return false;
  if (student.flowVersion === 2) {
    const domain = domainKey(student.applicationDomain) || domainKey(student.selectionAssessmentDomain);
    return Boolean(student.applicantId && student.applicationId && /^[a-f0-9]{24}$/i.test(student.selectionAssessmentId ?? "") && /^[a-f0-9]{24}$/i.test(student.selectionAttemptId ?? "") && domain && domain === domainKey(student.selectionAssessmentDomain) && domain === domainKey(student.internshipTrack));
  }
  return true;
}

function selectionScoreLabel(student: Student): string {
  const score = student.assessmentScore;
  return typeof score === "number" && Number.isInteger(score) && score >= 0 ? String(score) : "—";
}

function hasValidPlan(
  student: Student,
): boolean {
  const plan = resolvePlan(student);

  if (!plan) {
    return false;
  }

  const legacyCode = normalizePlanCode(
    student.internshipPlan,
  );

  if (
    legacyCode &&
    legacyCode !== resolvePlanCode(student)
  ) {
    return false;
  }

  if (
    !safeText(student.internshipTrack, "") ||
    student.internshipDurationDays !== plan.days
  ) {
    return false;
  }

  if (
    student.internshipDurationMonths !== undefined &&
    student.internshipDurationMonths !== plan.months
  ) {
    return false;
  }

  return true;
}

function hasRefund(
  student: Student,
): boolean {
  return (
    normalize(student.paymentStatus) === "refunded" ||
    (student.paymentRefundAmount ?? 0) > 0 ||
    (student.totalRefundedAmount ?? 0) > 0 ||
    Boolean(student.paymentRefundedAt)
  );
}

function requiresReconciliation(
  student: Student,
): boolean {
  return (
    student.paymentReconciliationRequired === true ||
    student.reconciliationRequired === true
  );
}

function getPaymentState(
  student: Student,
  now: number,
): PaymentState {
  if (hasRefund(student)) {
    return "refunded";
  }

  if (requiresReconciliation(student)) {
    return "reconciliation";
  }

  const status = normalize(
    student.paymentStatus,
  );

  if (status !== "paid") {
    if (
      status === "unpaid" ||
      status === "pending" ||
      status === "failed" ||
      status === "expired"
    ) {
      return status;
    }

    return "unknown";
  }

  const plan = resolvePlan(student);

  if (
    plan &&
    student.paymentAmount !== undefined &&
    student.paymentAmount !== plan.amount
  ) {
    return "reconciliation";
  }

  if (
    student.paymentCurrency &&
    student.paymentCurrency.toUpperCase() !== "INR"
  ) {
    return "reconciliation";
  }

  const completedAt = timestamp(
    student.paymentCompletedAt,
  );

  const verifiedAt = timestamp(
    student.paymentVerifiedAt,
  );

  if (
    verifiedAt !== null &&
    (
      verifiedAt > now ||
      (
        completedAt !== null &&
        verifiedAt < completedAt
      )
    )
  ) {
    return "reconciliation";
  }

  if (
    student.paymentGatewayOrderStatus &&
    normalize(
      student.paymentGatewayOrderStatus,
    ) !== "paid"
  ) {
    return "reconciliation";
  }

  if (
    student.paymentGatewayPaymentStatus &&
    normalize(
      student.paymentGatewayPaymentStatus,
    ) !== "captured"
  ) {
    return "reconciliation";
  }

  const source = normalize(
    student.paymentVerificationSource,
  );

  const hasEvidence =
    plan !== null &&
    student.paymentAmount === plan.amount &&
    student.paymentCurrency?.toUpperCase() === "INR" &&
    verifiedAt !== null &&
    completedAt !== null &&
    completedAt <= verifiedAt &&
    verifiedAt <= now &&
    /^order_[A-Za-z0-9]+$/.test(
      student.razorpayOrderId ?? "",
    ) &&
    /^pay_[A-Za-z0-9]+$/.test(
      student.razorpayPaymentId ?? "",
    ) &&
    [
      "razorpay-checkout",
      "razorpay-webhook",
      "admin-reconciliation",
    ].includes(source);

  const gatewayEvidence = student.flowVersion !== 2 || (normalize(student.paymentGatewayOrderStatus) === "paid" && normalize(student.paymentGatewayPaymentStatus) === "captured" && isAssessmentPassed(student) && hasValidPlan(student));

  return hasEvidence && gatewayEvidence && student.paymentVerified === true
    ? "evidence-reported"
    : "reported-paid";
}

function hasIndependentInternId(student: Student): boolean {
  const internId = (student.dashboardStudentId ?? "").trim().toUpperCase();
  if (!internId) return false;
  if (student.flowVersion !== 2) return true;
  const applicantId = (student.applicantId ?? "").trim().toUpperCase();
  return Boolean(applicantId) && internId !== applicantId && internId !== (student.studentId ?? "").trim().toUpperCase() && /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(internId);
}

function isOperationsApproved(
  student: Student,
): boolean {
  return (
    normalize(
      student.studentOpsApprovalStatus,
    ) === "approved"
  );
}

function isAccountLocked(
  student: Student,
  now: number,
): boolean {
  if (
    student.dashboardAccountLocked !== true
  ) {
    return false;
  }

  const lockedUntil = timestamp(
    student.dashboardLockedUntil,
  );

  return (
    lockedUntil === null ||
    lockedUntil > now
  );
}

function getInternshipPeriod(
  student: Student,
  now: number,
) {
  const start = timestamp(
    student.internshipStartedAt,
  );

  const end = timestamp(
    student.internshipEndsAt,
  );

  const plan = resolvePlan(student);

  if (
    start === null ||
    end === null ||
    end <= start
  ) {
    return {
      valid: false,
      status: "Not available",
      remainingDays: undefined,
      elapsedDays: undefined,
      currentDay: undefined,
      progress: undefined,
    };
  }

  const durationDays =
    (end - start) / DAY_MS;

  if (
    !plan ||
    durationDays !== plan.days
  ) {
    return {
      valid: false,
      status: "Duration review required",
      remainingDays: undefined,
      elapsedDays: undefined,
      currentDay: undefined,
      progress: undefined,
    };
  }

  const elapsedDays = Math.max(
    0,
    Math.min(
      plan.days,
      Math.floor((now - start) / DAY_MS),
    ),
  );

  const remainingDays = Math.max(
    0,
    Math.min(
      plan.days,
      Math.ceil((end - now) / DAY_MS),
    ),
  );

  const progress = Math.max(
    0,
    Math.min(
      100,
      ((now - start) / (end - start)) * 100,
    ),
  );

  const completed =
    normalize(student.internshipStatus) === "completed" ||
    normalize(student.studentOpsStatus) === "completed";

  return {
    valid: true,
    status: completed
      ? "Completed"
      : now >= end
        ? "Expired"
        : now < start
          ? "Upcoming"
          : "In progress",
    remainingDays,
    elapsedDays,
    currentDay:
      now < start
        ? 0
        : Math.min(plan.days, elapsedDays + 1),
    progress,
  };
}

function getAccessState(
  student: Student,
  now: number,
): AccessState {
  const dashboardStatus = normalize(
    student.dashboardStatus,
  );

  const operationsStatus = normalize(
    student.studentOpsStatus,
  );

  const internshipStatus = normalize(
    student.internshipStatus,
  );

  const internshipEnd = timestamp(
    student.internshipEndsAt,
  );

  if (
    (internshipEnd !== null && internshipEnd <= now) ||
    operationsStatus === "expired" ||
    internshipStatus === "expired"
  ) {
    return "expired";
  }

  if (
    isAccountLocked(student, now) ||
    Boolean(student.dashboardDeactivatedAt) ||
    hasRefund(student) ||
    requiresReconciliation(student) ||
    [
      "suspended",
      "completed",
      "rejected",
      "blocked",
      "revoked",
    ].includes(operationsStatus) ||
    [
      "suspended",
      "completed",
      "blocked",
      "revoked",
    ].includes(dashboardStatus)
  ) {
    return student.dashboardLoginEnabled === true
      ? "review-required"
      : "restricted";
  }

  if (
    student.dashboardLoginEnabled === false
  ) {
    return "disabled";
  }

  if (
    student.dashboardLoginEnabled !== true
  ) {
    return "unknown";
  }

  const payment = getPaymentState(
    student,
    now,
  );

  if (
    dashboardStatus !== "active" ||
    !hasIndependentInternId(student) ||
    operationsStatus !== "active" ||
    !isMainAdminApproved(student) ||
    !isAssessmentPassed(student) ||
    !isOperationsApproved(student) ||
    !hasValidPlan(student) ||
    payment !== "evidence-reported" ||
    student.dashboardCredentialsGenerated !== true
  ) {
    return "review-required";
  }

  const period = getInternshipPeriod(
    student,
    now,
  );

  if (!period.valid || period.status === "Upcoming") {
    return "review-required";
  }

  const expiry = timestamp(student.dashboardCredentialsExpiresAt);
  const end = timestamp(student.internshipEndsAt);

  if (expiry === null || end === null || expiry !== end || end <= now) {
    return "review-required";
  }

  if (
    [
      "failed",
      "pending",
    ].includes(
      normalize(student.operationsSyncStatus),
    )
  ) {
    return "review-required";
  }

  return "reported-active";
}

function getEnrollmentIssues(
  student: Student,
  now: number,
): string[] {
  const issues: string[] = [];

  const payment = getPaymentState(
    student,
    now,
  );

  const access = getAccessState(
    student,
    now,
  );

  if (student.flowVersion === 2 && student.studentOpsApprovalStatus === "pending" && student.dateOfBirthRecorded !== true) {
    issues.push("Date of birth verification is incomplete.");
  }

  if (!student.applicationId) {
    issues.push(
      "Application reference is not available.",
    );
  }

  if (!isMainAdminApproved(student)) {
    issues.push(
      "Main Admin approval has not been confirmed.",
    );
  }

  if (
    student.emailVerified === false ||
    student.isEmailVerified === false
  ) {
    issues.push(
      "Student email verification is incomplete.",
    );
  }

  if (!isAssessmentPassed(student)) {
    issues.push(
      "Assessment qualification is incomplete or requires review.",
    );
  }

  if (!hasValidPlan(student)) {
    issues.push(
      "Internship track, plan or duration requires confirmation.",
    );
  }

  if (payment === "reported-paid") {
    issues.push(
      "Payment is reported as paid, but the directory does not expose complete verification evidence.",
    );
  } else if (payment === "reconciliation") {
    issues.push(
      "Payment reconciliation is required before granting access.",
    );
  } else if (payment === "refunded") {
    issues.push(
      "A refund has been reported. Review internship entitlement.",
    );
  } else if (payment !== "evidence-reported") {
    issues.push(
      "Completed payment has not been confirmed.",
    );
  }

  if (!isOperationsApproved(student)) {
    issues.push(
      "Student Operations approval is incomplete.",
    );
  }

  if (
    isOperationsApproved(student) &&
    !hasIndependentInternId(student)
  ) {
    issues.push(
      "Permanent Intern ID is missing or requires identity reconciliation.",
    );
  }

  if (
    isOperationsApproved(student) &&
    student.dashboardCredentialsGenerated !== true
  ) {
    issues.push(
      "Dashboard credential generation is not confirmed.",
    );
  }

  if (
    student.dashboardCredentialsGenerated === true &&
    student.dashboardCredentialsEmailSent === false
  ) {
    issues.push(
      "Dashboard credential email delivery is incomplete.",
    );
  }

  if (
    isOperationsApproved(student) &&
    (
      !student.internshipStartedAt ||
      !student.internshipEndsAt
    )
  ) {
    issues.push(
      "Internship start and end dates are not available in the directory.",
    );
  }

  if (
    access === "review-required"
  ) {
    issues.push(
      "Dashboard login flags conflict with the reported enrollment state.",
    );
  }

  if (
    access === "expired"
  ) {
    issues.push(
      "The recorded internship period has expired.",
    );
  }

  if (
    normalize(student.operationsSyncStatus) === "failed"
  ) {
    issues.push(
      "Student Operations synchronization failed.",
    );
  }

  return issues;
}

function workflowState(
  complete: boolean,
  blocked = false,
): WorkflowState {
  if (blocked) {
    return "blocked";
  }

  return complete
    ? "complete"
    : "pending";
}

function getWorkflow(
  student: Student,
  now: number,
): WorkflowStage[] {
  const payment = getPaymentState(
    student,
    now,
  );

  const access = getAccessState(
    student,
    now,
  );

  const plan = resolvePlan(student);

  return [
    {
      title: "Student application",
      description: safeText(
        student.applicationId,
        "Application ID unavailable",
      ),
      state: workflowState(
        Boolean(student.applicationId),
      ),
    },
    {
      title: "Main Admin approval",
      description: titleCase(
        student.adminApprovalStatus,
      ),
      state: workflowState(
        isMainAdminApproved(student),
        normalize(
          student.adminApprovalStatus,
        ) === "rejected",
      ),
    },
    {
      title: "Assessment qualification",
      description: titleCase(
        student.resultStatus ||
          student.assessmentStatus,
      ),
      state: workflowState(
        isAssessmentPassed(student),
        normalize(
          student.resultStatus,
        ) === "failed" ||
          normalize(
            student.assessmentStatus,
          ) === "failed",
      ),
    },
    {
      title: "Internship plan selection",
      description: plan
        ? `${plan.label} · ${plan.days} days`
        : "Plan not confirmed",
      state: workflowState(
        hasValidPlan(student),
        student.internshipSelectionWindowExpired ===
          true &&
          payment !== "reported-paid" &&
          payment !== "evidence-reported",
      ),
    },
    {
      title: "Payment review",
      description:
        payment === "evidence-reported"
          ? "Verification metadata reported"
          : titleCase(payment),
      state:
        payment === "evidence-reported" ||
        payment === "reported-paid"
          ? "unconfirmed"
          : [
                "failed",
                "expired",
                "refunded",
                "reconciliation",
              ].includes(payment)
            ? "blocked"
            : "pending",
    },
    {
      title: "Student Operations approval",
      description: titleCase(
        student.studentOpsApprovalStatus,
      ),
      state: workflowState(
        isOperationsApproved(student),
        normalize(
          student.studentOpsApprovalStatus,
        ) === "rejected",
      ),
    },
    {
      title: "Permanent Intern ID",
      description: safeText(
        student.dashboardStudentId,
        "Not assigned",
      ),
      state: workflowState(
        hasIndependentInternId(student) &&
          isOperationsApproved(student),
      ),
    },
    {
      title: "Dashboard credentials",
      description:
        student.dashboardCredentialsGenerated === true
          ? student.dashboardCredentialsEmailSent === true
            ? "Generated and email delivery reported"
            : "Generated"
          : "Generation not confirmed",
      state: workflowState(
        student.dashboardCredentialsGenerated === true &&
          student.dashboardCredentialsEmailSent === true,
      ),
    },
    {
      title: "Dashboard activation",
      description: titleCase(access),
      state:
        access === "reported-active"
          ? "unconfirmed"
          : [
                "review-required",
                "restricted",
                "expired",
              ].includes(access)
            ? "blocked"
            : "pending",
    },
  ];
}

function statusTone(
  value: unknown,
): Tone {
  const normalized = normalize(value);

  if (
    [
      "approved",
      "active",
      "passed",
      "completed",
      "complete",
      "connected",
      "generated",
      "synced",
    ].includes(normalized)
  ) {
    return "success";
  }

  if (
    [
      "failed",
      "rejected",
      "refunded",
      "suspended",
      "expired",
      "locked",
      "blocked",
      "review-required",
      "reconciliation",
      "restricted",
      "access-denied",
    ].includes(normalized)
  ) {
    return "danger";
  }

  if (
    [
      "pending",
      "pending-review",
      "unconfirmed",
      "unpaid",
      "in-progress",
      "reported-paid",
      "synchronizing",
      "evidence-reported",
    ].includes(normalized)
  ) {
    return "warning";
  }

  if (normalized === "reported-active") {
    return "blue";
  }

  return "neutral";
}

function paymentLabel(
  state: PaymentState,
): string {
  switch (state) {
    case "evidence-reported":
      return "Recorded payment evidence";

    case "reported-paid":
      return "Reported paid";

    case "reconciliation":
      return "Reconciliation required";

    case "refunded":
      return "Refund review";

    default:
      return titleCase(state);
  }
}

function accessLabel(
  state: AccessState,
): string {
  switch (state) {
    case "reported-active":
      return "Reported active";

    case "review-required":
      return "Review required";

    case "expired":
      return "Internship expired";

    case "unknown":
      return "Not confirmed";

    default:
      return titleCase(state);
  }
}

function Status({
  value,
  tone,
}: {
  value: unknown;
  tone?: Tone;
}) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
        TONES[tone ?? statusTone(value)]
      }`}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full bg-current"
      />

      <span className="break-words">
        {titleCase(value)}
      </span>
    </span>
  );
}

function Avatar({
  name,
  large = false,
}: {
  name: unknown;
  large?: boolean;
}) {
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-blue-100 to-indigo-50 font-bold text-blue-700 ${
        large
          ? "h-16 w-16 text-xl"
          : "h-11 w-11 text-sm"
      }`}
    >
      {initials(name)}
    </span>
  );
}

function Metric({
  label,
  value,
  icon,
  note,
  tone = "blue",
}: {
  label: string;
  value: number | undefined;
  icon: ReactNode;
  note: string;
  tone?: Tone;
}) {
  return (
    <article className={`${PANEL} min-w-0 p-5`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500">
            {label}
          </p>

          <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950 tabular-nums">
            {formatCount(value)}
          </p>
        </div>

        <span
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border ${TONES[tone]}`}
        >
          {icon}
        </span>
      </div>

      <p className="mt-4 text-[11px] leading-5 text-slate-500">
        {note}
      </p>
    </article>
  );
}

function Detail({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3.5">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </dt>

      <dd className="mt-2 break-words text-xs font-semibold text-slate-800">
        {children}
      </dd>
    </div>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`${PANEL} p-4 sm:p-5`}>
      <div className="mb-4 flex items-center gap-2">
        <span className="text-blue-600">
          {icon}
        </span>

        <h3 className="text-sm font-bold text-slate-950">
          {title}
        </h3>
      </div>

      {children}
    </section>
  );
}

function Progress({
  label,
  value,
}: {
  label: string;
  value: unknown;
}) {
  const percentage = percentageValue(value);

  return (
    <div>
      <div className="mb-2 flex justify-between gap-3 text-xs">
        <span className="font-medium text-slate-600">
          {label}
        </span>

        <span className="font-semibold text-slate-950">
          {percentage === undefined
            ? "Not available"
            : `${Math.round(percentage)}%`}
        </span>
      </div>

      <div
        role={
          percentage === undefined
            ? undefined
            : "progressbar"
        }
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentage}
        className="h-2 overflow-hidden rounded-full bg-slate-100"
      >
        <div
          className="h-full rounded-full bg-blue-600 transition-[width] duration-300"
          style={{
            width: `${percentage ?? 0}%`,
          }}
        />
      </div>
    </div>
  );
}

function Deadline({
  title,
  description,
  value,
  now,
  completed = false,
}: {
  title: string;
  description: string;
  value?: string;
  now: number;
  completed?: boolean;
}) {
  const deadline = timestamp(value);

  const remaining =
    deadline === null
      ? null
      : Math.max(0, deadline - now);

  const expired =
    deadline !== null &&
    deadline <= now;

  const hours =
    remaining === null
      ? 0
      : Math.floor(remaining / 3600000);

  const minutes =
    remaining === null
      ? 0
      : Math.floor(
          (remaining % 3600000) / 60000,
        );

  const label = completed
    ? "Completed"
    : deadline === null
      ? "Not available"
      : expired
        ? "Expired"
        : remaining !== null &&
            remaining < 60000
          ? "Under 1 minute"
          : `${hours}h ${minutes}m remaining`;

  return (
    <article className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-xs font-bold text-slate-900">
          {title}
        </p>

        <Status
          value={label}
          tone={
            completed
              ? "success"
              : deadline === null
                ? "neutral"
                : expired
                  ? "danger"
                  : "warning"
          }
        />
      </div>

      <p className="mt-2 text-xs leading-5 text-slate-500">
        {description}
      </p>

      <p className="mt-3 text-xs font-semibold text-slate-800">
        {dateTime(value)}
      </p>
    </article>
  );
}

function PermissionLink({
  href,
  permission,
  permissions,
  children,
  primary = false,
}: {
  href: string;
  permission: string;
  permissions: Record<string, boolean>;
  children: ReactNode;
  primary?: boolean;
}) {
  if (permissions[permission] !== true) {
    return (
      <span
        className={`${BUTTON} cursor-not-allowed opacity-60`}
        title="Main Admin permission required"
      >
        <LockKeyhole size={14} />
        {children}
      </span>
    );
  }

  return (
    <Link
      href={href}
      className={
        primary
          ? PRIMARY_BUTTON
          : BUTTON
      }
    >
      {children}
      <ArrowUpRight size={14} />
    </Link>
  );
}

function csvCell(
  value: unknown,
): string {
  let content = String(value ?? "");

  if (
    /^[\s\u0000-\u001f\u007f\u200b-\u200f\ufeff]*[=+\-@]/.test(
      content,
    )
  ) {
    content = `'${content}`;
  }

  return `"${content.replace(/"/g, '""')}"`;
}

function exportStudents(
  students: Student[],
  page: number,
  now: number,
): void {
  if (students.length === 0) {
    return;
  }

  const headers = [
    "Applicant ID",
    "Permanent Intern ID",
    "Application ID",
    "Student name",
    "Email",
    "Main Admin approval",
    "Main Admin approved at",
    "Assessment status",
    "Assessment result",
    "Assessment score",
    "Internship track",
    "Internship plan",
    "Duration days",
    "Internship start",
    "Internship end",
    "Remaining days",
    "Payment amount",
    "Payment currency",
    "Payment status",
    "Reported verification status",
    "Payment verified at",
    "Operations approval",
    "Operations status",
    "Dashboard status",
    "Reported access status",
    "Credentials generated",
    "Task completion",
    "Learning progress",
    "Attendance",
    "Project status",
    "Certificate status",
    "Certificate ID",
  ];

  const rows = students.map((student) => {
    const period = getInternshipPeriod(
      student,
      now,
    );

    return [
      student.applicantId || student.studentId,
      student.dashboardStudentId,
      student.applicationId,
      student.fullName,
      student.email,
      student.adminApprovalStatus,
      student.adminApprovedAt,
      student.assessmentStatus,
      student.resultStatus,
      student.assessmentScore,
      student.internshipTrack,
      resolvePlanCode(student),
      student.internshipDurationDays,
      student.internshipStartedAt,
      student.internshipEndsAt,
      period.remainingDays,
      student.paymentAmount,
      student.paymentCurrency,
      student.paymentStatus,
      paymentLabel(
        getPaymentState(student, now),
      ),
      student.paymentVerifiedAt,
      student.studentOpsApprovalStatus,
      student.studentOpsStatus,
      student.dashboardStatus,
      accessLabel(
        getAccessState(student, now),
      ),
      student.dashboardCredentialsGenerated === true
        ? "Yes"
        : student.dashboardCredentialsGenerated === false
          ? "No"
          : "Not available",
      student.taskCompletionPercentage,
      student.learningProgressPercentage,
      student.attendancePercentage,
      student.projectStatus,
      student.certificateStatus,
      student.certificateId,
    ];
  });

  const csv = [headers, ...rows]
    .map((row) =>
      row.map(csvCell).join(","),
    )
    .join("\r\n");

  const blob = new Blob(
    ["\uFEFF", csv],
    {
      type: "text/csv;charset=utf-8;",
    },
  );

  const url = URL.createObjectURL(blob);

  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download =
    `cybernet-student-directory-page-${page}.csv`;

  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();

    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }
}

function StudentIdentity({
  student,
}: {
  student: Student;
}) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <Avatar name={student.fullName} />

      <div className="min-w-0">
        <p className="break-words text-sm font-bold text-slate-950">
          {safeText(
            student.fullName,
            "Student",
          )}
        </p>

        <p className="mt-1 break-all text-xs text-slate-500">
          {safeText(student.email)}
        </p>

        <p className="mt-2 break-all text-[11px] font-medium text-slate-500">
          Applicant: {safeText(student.applicantId, safeText(student.studentId))}
        </p>

        <p className="mt-1 break-all text-[11px] font-semibold text-blue-700">
          Intern:{" "}
          {safeText(
            student.dashboardStudentId,
            "Not assigned",
          )}
        </p>
      </div>
    </div>
  );
}

function PaymentBadge({
  student,
  now,
}: {
  student: Student;
  now: number;
}) {
  const state = getPaymentState(
    student,
    now,
  );

  return (
    <Status
      value={paymentLabel(state)}
      tone={statusTone(state)}
    />
  );
}

function AccessBadge({
  student,
  now,
}: {
  student: Student;
  now: number;
}) {
  const state = getAccessState(
    student,
    now,
  );

  return (
    <Status
      value={accessLabel(state)}
      tone={statusTone(state)}
    />
  );
}

function StudentProfile({ student, permissions, receivedAt, stale, onClose, onRefresh }: {
  student: Student;
  permissions: Record<string, boolean>;
  receivedAt: number;
  stale: boolean;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [attempted, setAttempted] = useState(false);
  const pendingRef = useRef(false);
  const [action, setAction] = useState<"sync-enrollment" | "regenerate-credentials">("regenerate-credentials");
  const canSync = hasIndependentInternId(student) && !stale && isMainAdminApproved(student) && isOperationsApproved(student) && student.readyForOperations === true && isAssessmentPassed(student) && student.paymentVerified === true && student.canSyncEnrollment === true && ["students", "reviewVerifiedPayments", "approveInternships", "activateStudentDashboard"].every(key => permissions[key] === true);
  const canRegenerate = hasIndependentInternId(student) && !stale && isMainAdminApproved(student) && isAssessmentPassed(student) && student.paymentVerified === true && isOperationsApproved(student) && student.canResendCredentials === true && student.enrollmentSyncRequired === false && ["students", "reviewVerifiedPayments", "generateDashboardCredentials", "activateStudentDashboard"].every(key => permissions[key] === true);
  const allowed = hasIndependentInternId(student) && getInternshipPeriod(student, now).status === "In progress" && getPaymentState(student, now) === "evidence-reported" && hasValidPlan(student) && (action === "sync-enrollment" ? canSync : canRegenerate);
  async function regenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!navigator.onLine || Date.now() - receivedAt > 90000 || !allowed || pendingRef.current || attempted || !confirmed || reason.trim().length < 10 || reason.trim().length > 500) return;
    pendingRef.current = true;
    setBusy(true);
    setAttempted(true);
    setNotice("");
    try {
      const response = await fetch(API_URL, { method: "POST", credentials: "same-origin", redirect: "error", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, studentId: student.id, reason: reason.trim() }), signal: AbortSignal.timeout(30000) });
      if (response.status === 401 || response.status === 403) { setNotice("Authorization changed. Refreshing access permissions."); return; }
      if (!(response.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) throw new Error("Invalid response format.");
      const payload = asRecord(await response.json());
      const result = asRecord(payload.data);
      if (action === "sync-enrollment" && response.status === 200 && payload.success === true && payload.code === "ENROLLMENT_SYNCED" && result.synchronized === true && asRecord(result.student).dashboardStudentId === student.dashboardStudentId) {
        setNotice("Enrollment synchronized. Intern ID and internship dates preserved. Reopen the refreshed record before further actions.");
        setReason("");
        setConfirmed(false);
      } else if (action === "regenerate-credentials" && response.status === 200 && payload.success === true && payload.code === "CREDENTIALS_REGENERATED" && result.credentialsSent === true && asRecord(result.student).dashboardStudentId === student.dashboardStudentId) {
        setNotice("New credentials sent. Previous credentials and sessions have been revoked.");
        setReason("");
        setConfirmed(false);
      } else {
        setNotice(response.status === 202 ? "Delivery or synchronization requires verification. Review the refreshed record before retrying." : safeText(payload.message, "The requested action was not confirmed. Review the refreshed record."));
      }
    } catch {
      setNotice("The result could not be confirmed. Refresh and verify delivery before retrying.");
    } finally {
      pendingRef.current = false;
      setBusy(false);
      onRefresh();
    }
  }
  const plan = resolvePlan(student);
  const payment = getPaymentState(student, now);
  const issues = getEnrollmentIssues(student, now);
  const period = getInternshipPeriod(student, now);
  const workflow = getWorkflow(student, now);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    if (!dialog.open) dialog.showModal();
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => {
      window.clearInterval(timer);
      if (dialog.open) dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return (
    <dialog ref={dialogRef} aria-labelledby="student-profile-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} onClick={(event) => { if (!busy && event.target === event.currentTarget) onClose(); }} className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-[760px] overflow-hidden border-0 bg-slate-50 p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/50">
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white p-5">
          <div><p className="text-xs font-semibold text-blue-600">Student Operations</p><h2 id="student-profile-title" className="text-xl font-bold">Intern enrollment details</h2></div>
          <button type="button" autoFocus disabled={busy} onClick={onClose} aria-label="Close profile" className={BUTTON}><X size={18} /></button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {stale && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Record may be outdated. Refresh before reviewing.</p>}
          <section className={`${PANEL} p-5`}>
            <div className="flex items-center gap-4"><Avatar name={student.fullName} large /><div className="min-w-0"><h3 className="break-words text-lg font-bold">{safeText(student.fullName)}</h3><p className="break-all text-sm text-slate-500">{safeText(student.email)}</p><p className="mt-1 text-xs text-slate-600">{safeText(student.phone)}</p></div></div>
            <dl className="mt-4 grid gap-3 sm:grid-cols-3"><Detail label="Applicant ID">{safeText(student.applicantId, safeText(student.studentId))}</Detail><Detail label="Application ID">{safeText(student.applicationId)}</Detail><Detail label="Intern ID">{safeText(student.dashboardStudentId, "Not assigned")}</Detail><Detail label="Date of birth">{student.dateOfBirthRecorded === true ? safeText(student.dateOfBirth, "Not available") : "Not verified"}</Detail></dl>
          </section>
          <Section title="Eligibility verification" icon={<ShieldCheck size={18} />}>
            {student.flowVersion === 2 && student.studentOpsApprovalStatus === "pending" && <div role="status" className={`mb-4 rounded-xl border p-3 text-sm ${!stale && student.reviewReady === true && student.paymentVerified === true ? "border-blue-200 bg-blue-50 text-blue-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>{!stale && student.reviewReady === true && student.paymentVerified === true ? "Enrollment ready for review. Final dashboard access remains subject to approval." : "Enrollment readiness is not confirmed. Verify the authoritative record before approval."}</div>}
            <dl className="grid grid-cols-2 gap-3">
              <Detail label="Main Admin approval"><Status value={isMainAdminApproved(student) ? "Approved" : "Not confirmed"} /></Detail>
              <Detail label="Email verification"><Status value={student.emailVerified === false || student.isEmailVerified === false ? "Not verified" : student.emailVerified === true || student.isEmailVerified === true ? "Reported verified" : "Not confirmed"} /></Detail>
              <Detail label="Assessment"><Status value={isAssessmentPassed(student) ? "Passed" : "Not confirmed"} /></Detail>
              <Detail label="Enrollment review"><Status value={student.studentOpsApprovalStatus} /></Detail><Detail label="Assessment score">{selectionScoreLabel(student)}</Detail><Detail label="Passing marks">{student.assessmentPassingScore === undefined ? "—" : String(student.assessmentPassingScore)}</Detail><Detail label="Assessment domain">{safeText(student.selectionAssessmentDomain, safeText(student.internshipTrack))}</Detail>
            </dl>
          </Section>
          <Section title="Internship plan" icon={<CalendarDays size={18} />}>
            <dl className="grid grid-cols-2 gap-3">
              <Detail label="Application domain">{safeText(student.applicationDomain, safeText(student.selectionAssessmentDomain, safeText(student.internshipTrack)))}</Detail><Detail label="Applicant ID">{safeText(student.applicantId, safeText(student.studentId))}</Detail><Detail label="Track">{safeText(student.internshipTrack)}</Detail><Detail label="Selected plan">{plan ? `${plan.label} · ${plan.days} days` : "Not confirmed"}</Detail>
              <Detail label="Expected fee">{plan ? money(plan.amount) : "—"}</Detail><Detail label="Plan validation"><Status value={hasValidPlan(student) ? "Complete" : "Review required"} /></Detail>
              <Detail label="Start date">{dateOnly(student.internshipStartedAt)}</Detail><Detail label="End date">{dateOnly(student.internshipEndsAt)}</Detail>
              <Detail label="Remaining days">{formatCount(period.remainingDays)}</Detail><Detail label="Internship status"><Status value={student.internshipStatus} /></Detail>
            </dl>
            {!hasValidPlan(student) && <div className="mt-3"><Deadline title="Plan selection deadline" description={`${FLOW_LIMITS.selectionHours}-hour selection window`} value={student.internshipSelectionDeadlineAt} now={now} /></div>}
          </Section>
          <Section title="Payment verification" icon={<CreditCard size={18} />}>
            <dl className="grid grid-cols-2 gap-3"><Detail label="Recorded amount">{money(student.paymentAmount, student.paymentCurrency)}</Detail><Detail label="Payment review"><PaymentBadge student={student} now={now} /></Detail><Detail label="Payment reference">{safeText(student.razorpayPaymentId)}</Detail><Detail label="Verified at">{dateTime(student.paymentVerifiedAt)}</Detail></dl>
            {payment === "reconciliation" && <p className="mt-3 text-xs text-rose-700">{safeText(student.paymentReconciliationReason, "Payment requires reconciliation.")}</p>}
            {payment === "pending" && <div className="mt-3"><Deadline title="Checkout expiry" description={`${FLOW_LIMITS.checkoutMinutes}-minute checkout window`} value={student.razorpayCheckoutExpiresAt} now={now} /></div>}
            <p className="mt-3 text-xs text-slate-500">Payment metadata is not independent gateway verification.</p>
          </Section>
          <Section title="Enrollment and dashboard" icon={<BadgeCheck size={18} />}>
            <dl className="grid grid-cols-2 gap-3"><Detail label="Operations approval"><Status value={student.studentOpsApprovalStatus} /></Detail><Detail label="Dashboard access"><AccessBadge student={student} now={now} /></Detail><Detail label="Credentials">{student.dashboardCredentialsGenerated === true ? "Generated" : student.dashboardCredentialsGenerated === false ? "Pending" : "Not confirmed"}</Detail><Detail label="Credential email">{student.dashboardCredentialsEmailSent === true ? "Sent" : student.dashboardCredentialsEmailSent === false ? "Not sent" : "Not confirmed"}</Detail></dl>
            <dl className="mt-4 grid grid-cols-2 gap-3"><Detail label="Dashboard access until">{dateTime(student.internshipEndsAt)}</Detail><Detail label="Last credential generation">{dateTime(student.dashboardCredentialsGeneratedAt)}</Detail><Detail label="Last regeneration">{dateTime(student.dashboardCredentialsRegeneratedAt)}</Detail><Detail label="Enrollment synchronization"><Status value={student.operationsSyncStatus} /></Detail></dl>
            <p className="mt-3 text-xs leading-5 text-slate-600">Internship login is subject to account status and the recorded internship end date. The separate Main Admin assessment credentials have a 72-hour validity period. Regeneration preserves the Intern ID and internship dates.</p>
            {student.studentOpsRejectionReason && <p className="mt-3 text-xs text-rose-700">{student.studentOpsRejectionReason}</p>}
          </Section>
          <Section title="Credential recovery" icon={<LockKeyhole size={18} />}>
            <form onSubmit={regenerate} className="space-y-3">
              <div className="flex flex-wrap gap-2"><button type="button" className={BUTTON} disabled={!canSync || busy || attempted} onClick={() => { setAction("sync-enrollment"); setConfirmed(false); setReason(""); }}>Synchronize enrollment</button><button type="button" className={BUTTON} disabled={!canRegenerate || busy || attempted} onClick={() => { setAction("regenerate-credentials"); setConfirmed(false); setReason(""); }}>Credential regeneration</button></div>
              {student.enrollmentSyncRequired === true && <p className="text-sm text-amber-800">Enrollment synchronization is required before credential regeneration.</p>}
              <p className="text-sm text-slate-600">{action === "sync-enrollment" ? "Synchronize existing enrollment without replacing credentials or changing internship dates." : "Regeneration replaces the password and revokes existing dashboard sessions."}</p>
              {!allowed && <p className="text-xs text-amber-800">Active, verified and synchronized enrollment with credential management permissions is required. Review enrollment for unresolved issues.</p>}
              <label className="block text-sm font-medium">{action === "sync-enrollment" ? "Synchronization reason" : "Regeneration reason"}<textarea value={reason} onChange={event => setReason(event.target.value)} minLength={10} maxLength={500} required disabled={!allowed || busy || attempted} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 p-3" /></label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={!allowed || busy || attempted} className="mt-1" />{action === "sync-enrollment" ? "I confirm synchronization of the existing enrollment." : "I confirm the existing password and sessions will be invalidated."}</label>
              <button type="submit" disabled={!allowed || busy || attempted || !confirmed || reason.trim().length < 10 || reason.trim().length > 500} className={`${BUTTON} disabled:opacity-50`}>{busy ? "Processing…" : action === "sync-enrollment" ? "Confirm synchronization" : "Regenerate credentials"}</button>
              {notice && <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm">{notice}</p>}
            </form>
          </Section>
          <Section title="Recorded training and certificate status" icon={<Activity size={18} />}>
            <dl className="grid grid-cols-2 gap-3">
              <Detail label="Learning progress">{percentageValue(student.learningProgressPercentage) === undefined ? "Not recorded" : `${student.learningProgressPercentage}%`}</Detail>
              <Detail label="Attendance">{percentageValue(student.attendancePercentage) === undefined ? "Not recorded" : `${student.attendancePercentage}%`}</Detail>
              <Detail label="Task completion">{percentageValue(student.taskCompletionPercentage) === undefined ? "Not recorded" : `${student.taskCompletionPercentage}%`}</Detail>
              <Detail label="Weekly assessment score">{percentageValue(student.weeklyAssessmentScore) === undefined ? "Not recorded" : `${student.weeklyAssessmentScore}%`}</Detail>
              <Detail label="Project status"><Status value={student.projectStatus} /></Detail>
              <Detail label="Certificate status"><Status value={student.certificateStatus} /></Detail>
            </dl>
            <p className="mt-3 text-xs leading-5 text-slate-600">Recorded directory metrics are not live completion evidence. Weekly assessments are score-only. Certificate eligibility requires verified completion, approved project and Main Admin authorization. Coding and weekly completion totals are not supplied by this directory endpoint.</p>
          </Section>
          <Section title="Verification checklist" icon={<Activity size={18} />}>
            <Progress label="Reported completed stages" value={workflow.filter((stage) => stage.state === "complete").length / workflow.length * 100} />
            {issues.length ? <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-5 text-amber-800">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul> : <p className="mt-3 text-xs text-slate-600">No directory inconsistencies detected. Server authorization remains required.</p>}
          </Section>
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white p-4">
          {!stale && <><PermissionLink href="/student-admin/payments" permission="payments" permissions={permissions}>Payment records</PermissionLink><PermissionLink href="/student-admin/applications" permission="applications" permissions={permissions} primary>Review enrollment</PermissionLink></>}
          <button type="button" disabled={busy} onClick={onClose} className={BUTTON}>Close</button>
        </footer>
      </div>
    </dialog>
  );
}

function StudentTable({
  students,
  now,
  onView,
}: {
  students: Student[];
  now: number;
  onView: (studentId: string) => void;
}) {
  return (
    <>
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[1250px] border-collapse text-left">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              {[
                "Student identity",
                "Internship",
                "Main Admin",
                "Assessment",
                "Payment",
                "Operations",
                "Dashboard",
                "Profile",
              ].map((heading) => (
                <th
                  key={heading}
                  scope="col"
                  className={`px-4 py-4 text-[10px] font-bold uppercase tracking-wide text-slate-500 ${
                    heading === "Profile"
                      ? "text-right"
                      : ""
                  }`}
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {students.map((student) => {
              const plan = resolvePlan(
                student,
              );

              const period =
                getInternshipPeriod(
                  student,
                  now,
                );

              return (
                <tr
                  key={student.id}
                  className="transition hover:bg-slate-50"
                >
                  <td className="max-w-[260px] px-4 py-4 align-top">
                    <StudentIdentity
                      student={student}
                    />
                  </td>

                  <td className="max-w-[230px] px-4 py-4 align-top">
                    <p className="break-words text-xs font-bold text-slate-900">
                      {safeText(
                        student.internshipTrack,
                        "Unassigned",
                      )}
                    </p>

                    <p className="mt-1 text-xs font-semibold text-blue-700">
                      {plan?.label ??
                        safeText(
                          student.internshipPlan,
                          "Not selected",
                        )}
                    </p>

                    <p className="mt-1 text-[11px] text-slate-500">
                      {student.internshipDurationDays ===
                      undefined
                        ? "Duration unavailable"
                        : `${student.internshipDurationDays} days`}
                    </p>

                    <p className="mt-1 text-[11px] text-slate-500">
                      Ends:{" "}
                      {dateOnly(
                        student.internshipEndsAt,
                      )}
                    </p>

                    {period.remainingDays !==
                      undefined && (
                      <p className="mt-1 text-[11px] font-semibold text-slate-700">
                        {period.remainingDays}{" "}
                        days remaining
                      </p>
                    )}
                  </td>

                  <td className="px-4 py-4 align-top">
                    <Status
                      value={
                        student.adminApprovalStatus
                      }
                    />

                    <p className="mt-2 text-[11px] text-slate-500">
                      {dateOnly(
                        student.adminApprovedAt,
                      )}
                    </p>
                  </td>

                  <td className="px-4 py-4 align-top">
                    <Status
                      value={
                        student.resultStatus ||
                        student.assessmentStatus
                      }
                    />

                    {percentageValue(
                      student.assessmentScore,
                    ) !== undefined && (
                      <p className="mt-2 text-xs font-semibold text-slate-700">
                        {selectionScoreLabel(student)}
                      </p>
                    )}
                  </td>

                  <td className="max-w-[210px] px-4 py-4 align-top">
                    <PaymentBadge
                      student={student}
                      now={now}
                    />

                    <p className="mt-2 text-xs font-bold text-slate-800">
                      {money(
                        student.paymentAmount,
                        student.paymentCurrency,
                      )}
                    </p>
                  </td>

                  <td className="px-4 py-4 align-top">
                    <Status
                      value={
                        student.studentOpsApprovalStatus
                      }
                    />

                    <p className="mt-2 text-[11px] text-slate-500">
                      {titleCase(
                        student.studentOpsStatus,
                      )}
                    </p>
                  </td>

                  <td className="px-4 py-4 align-top">
                    <AccessBadge
                      student={student}
                      now={now}
                    />

                    <p className="mt-2 text-[11px] text-slate-500">
                      {student.dashboardCredentialsGenerated ===
                      true
                        ? "Credentials generated"
                        : student.dashboardCredentialsGenerated ===
                            false
                          ? "Credentials pending"
                          : "Credentials unconfirmed"}
                    </p>
                  </td>

                  <td className="px-4 py-4 text-right align-top">
                    <button
                      type="button"
                      onClick={() =>
                        onView(student.id)
                      }
                      aria-label={`View ${safeText(student.fullName)}`}
                      className={BUTTON}
                    >
                      <Eye size={15} />
                      View
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-3 p-4 sm:grid-cols-2 lg:hidden">
        {students.map((student) => {
          const plan = resolvePlan(student);

          const period =
            getInternshipPeriod(
              student,
              now,
            );

          return (
            <article
              key={student.id}
              className="min-w-0 rounded-2xl border border-slate-200 p-4"
            >
              <StudentIdentity
                student={student}
              />

              <dl className="mt-4 grid grid-cols-2 gap-3">
                <Detail label="Internship plan">
                  {plan?.label ??
                    safeText(
                      student.internshipPlan,
                    )}
                </Detail>

                <Detail label="Payment amount">
                  {money(
                    student.paymentAmount,
                    student.paymentCurrency,
                  )}
                </Detail>

                <Detail label="Main Admin">
                  <Status
                    value={
                      student.adminApprovalStatus
                    }
                  />
                </Detail>

                <Detail label="Assessment">
                  <Status
                    value={
                      student.resultStatus ||
                      student.assessmentStatus
                    }
                  />
                </Detail>

                <Detail label="Operations">
                  <Status
                    value={
                      student.studentOpsApprovalStatus
                    }
                  />
                </Detail>

                <Detail label="Remaining days">
                  {formatCount(
                    period.remainingDays,
                  )}
                </Detail>

                <Detail label="Internship start">
                  {dateOnly(
                    student.internshipStartedAt,
                  )}
                </Detail>

                <Detail label="Internship end">
                  {dateOnly(
                    student.internshipEndsAt,
                  )}
                </Detail>
              </dl>

              <div className="mt-4 flex flex-wrap gap-2">
                <PaymentBadge
                  student={student}
                  now={now}
                />

                <AccessBadge
                  student={student}
                  now={now}
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  onView(student.id)
                }
                className={`${BUTTON} mt-4 w-full`}
              >
                <Eye size={15} />

                View enrollment profile
              </button>
            </article>
          );
        })}
      </div>
    </>
  );
}

export default function StudentAdminStudentsPage() {
  const [freshnessClock, setFreshnessClock] = useState(0);
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => { setFreshnessClock(Date.now()); setOnline(navigator.onLine); };
    update();
    const timer = window.setInterval(update, 5000);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.clearInterval(timer); window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  const [snapshot, setSnapshot] =
    useState<Snapshot | null>(null);

  const [failure, setFailure] =
    useState<RequestFailure | null>(null);

  const [filters, setFilters] =
    useState<Filters>(EMPTY_FILTERS);

  const [searchInput, setSearchInput] =
    useState("");

  const [search, setSearch] =
    useState("");

  const [page, setPage] =
    useState(1);

  const [refreshing, setRefreshing] =
    useState(false);

  const [forbidden, setForbidden] =
    useState(false);

  const [filtersOpen, setFiltersOpen] =
    useState(false);

  const [selectedId, setSelectedId] =
    useState<string | null>(null);

  const [exportError, setExportError] =
    useState("");

  const controllerRef =
    useRef<AbortController | null>(
      null,
    );

  const requestSequenceRef =
    useRef(0);

  const authorizationBlockedRef =
    useRef(false);

  const retryAfterRef =
    useRef(0);

  const query = useMemo(() => {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_SIZE),
    });

    if (search) {
      params.set("search", search);
    }

    for (const filter of FILTERS) {
      const value = filters[filter.key];

      if (
        value &&
        filter.options.includes(value)
      ) {
        params.set(
          filter.key,
          value,
        );
      }
    }

    return params.toString();
  }, [page, search, filters]);

  const activeFilterCount = useMemo(
    () =>
      Object.values(filters)
        .filter(Boolean)
        .length,
    [filters],
  );

  const loadStudents = useCallback(
    async (force = false) => {
      if (
        authorizationBlockedRef.current
      ) {
        return;
      }

      if (
        Date.now() <
        retryAfterRef.current
      ) {
        setFailure({
          query,
          message:
            "The request limit has been reached. Refresh will resume when the server permits it.",
        });

        return;
      }

      if (
        controllerRef.current &&
        !force
      ) {
        return;
      }

      controllerRef.current?.abort();

      const controller =
        new AbortController();

      controllerRef.current =
        controller;

      const sequence =
        ++requestSequenceRef.current;

      let timedOut = false;

      const isCurrent = () =>
        sequence ===
        requestSequenceRef.current;

      const timeout =
        window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, REQUEST_TIMEOUT);

      setRefreshing(true);
      setFailure(null);
      setExportError("");

      try {
        const response = await fetch(
          `${API_URL}?${query}`,
          {
            method: "GET",
            credentials: "same-origin",
            redirect: "error",
            cache: "no-store",
            signal: controller.signal,
            headers: {
              Accept: "application/json",
            },
          },
        );

        if (!isCurrent()) {
          return;
        }

        if (controller.signal.aborted) {
          throw new Error(
            "Request cancelled.",
          );
        }

        if (
          response.status === 401 ||
          response.status === 403
        ) {
          authorizationBlockedRef.current =
            true;

          setSnapshot(null);
          setSelectedId(null);
          setForbidden(true);

          setFailure({
            query,
            message:
              response.status === 401
                ? "Your session has expired. Please sign in again."
                : "Main Admin authorization is required to access student records.",
          });

          if (response.status === 401) {
            window.location.replace(
              LOGIN_URL,
            );
          }

          return;
        }

        if (response.status === 429) {
          const retryHeader =
            response.headers.get(
              "Retry-After",
            );

          const seconds =
            retryHeader !== null
              ? Number(retryHeader)
              : NaN;

          const retryDate =
            retryHeader !== null
              ? Date.parse(retryHeader)
              : NaN;

          const delay =
            Number.isFinite(seconds) &&
            seconds >= 0
              ? seconds * 1000
              : Number.isFinite(retryDate)
                ? Math.max(
                    1000,
                    retryDate - Date.now(),
                  )
                : 60000;

          retryAfterRef.current =
            Date.now() +
            Math.max(1000, delay);

          throw new Error(
            "Too many requests. Please retry after the server cooldown.",
          );
        }

        if (!response.ok) {
          throw new Error(
            "Student records could not be synchronized.",
          );
        }

        const contentType =
          response.headers.get(
            "content-type",
          ) ?? "";

        if (
          !contentType
            .toLowerCase()
            .includes(
              "application/json",
            )
        ) {
          throw new Error(
            "Unexpected server response format.",
          );
        }

        const payload: unknown =
          await response.json();

        if (!isCurrent()) {
          return;
        }

        if (controller.signal.aborted) {
          throw new Error(
            "Request cancelled.",
          );
        }

        const nextData = parseResponse(
          payload,
          page,
        );

        const lastPage = Math.max(
          1,
          nextData.totalPages,
        );

        if (
          page > lastPage ||
          nextData.page !== page
        ) {
          setPage(
            Math.min(
              nextData.page,
              lastPage,
              MAX_PAGE,
            ),
          );

          return;
        }

        const receivedAt =
          Date.now();

        setSnapshot({
          query,
          data: nextData,
          receivedAt,
        });

        setForbidden(false);

        setSelectedId((current) => {
          if (!current) {
            return null;
          }

          return nextData.students.some(
            (student) =>
              student.id === current,
          )
            ? current
            : null;
        });
      } catch (cause: unknown) {
        if (!isCurrent()) {
          return;
        }

        if (
          controller.signal.aborted &&
          !timedOut
        ) {
          return;
        }

        setFailure({
          query,
          message: timedOut
            ? "The server took too long to respond. Please retry."
            : cause instanceof Error &&
                cause.name !== "SyntaxError" &&
                cause.name !== "TypeError"
              ? safeText(
                  cause.message,
                  "Synchronization failed.",
                  250,
                )
              : "Unable to connect to the student directory.",
        });
      } finally {
        window.clearTimeout(timeout);

        if (isCurrent()) {
          controllerRef.current = null;
          setRefreshing(false);
        }
      }
    },
    [query, page],
  );

  useEffect(() => {
    const timer =
      window.setTimeout(() => {
        void loadStudents(true);
      }, 0);

    return () => {
      window.clearTimeout(timer);

      requestSequenceRef.current += 1;

      controllerRef.current?.abort();

      controllerRef.current =
        null;
    };
  }, [loadStudents]);

  useEffect(() => {
    if (forbidden) {
      return;
    }

    const refresh = () => {
      if (
        document.visibilityState ===
          "visible" &&
        navigator.onLine
      ) {
        void loadStudents();
      }
    };

    const timer = window.setInterval(
      refresh,
      REFRESH_INTERVAL,
    );

    window.addEventListener(
      "online",
      refresh,
    );

    document.addEventListener(
      "visibilitychange",
      refresh,
    );

    return () => {
      window.clearInterval(timer);

      window.removeEventListener(
        "online",
        refresh,
      );

      document.removeEventListener(
        "visibilitychange",
        refresh,
      );
    };
  }, [loadStudents, forbidden]);

  const currentSnapshot =
    snapshot?.query === query &&
    !forbidden
      ? snapshot
      : null;

  const data =
    currentSnapshot?.data ?? null;

  const error =
    failure?.query === query
      ? failure.message
      : "";

  const loading =
    !data &&
    !error &&
    !forbidden;

  const busy =
    loading || refreshing;

  const stale = Boolean(
    error || !data || !online || freshnessClock - (currentSnapshot?.receivedAt ?? 0) > 90000,
  );

  const students = useMemo(
    () => data?.students ?? [],
    [data],
  );

  const statistics =
    data?.statistics;

  const permissions =
    data?.permissions ?? {};

  const total =
    data?.total;

  const totalPages = Math.min(
    data?.totalPages ?? 0,
    MAX_PAGE,
  );

  const receivedAt =
    currentSnapshot?.receivedAt ?? 0;

  const lastUpdated =
    currentSnapshot
      ? data?.generatedAt ??
        new Date(
          currentSnapshot.receivedAt,
        ).toISOString()
      : undefined;

  const selectedStudent = useMemo(
    () =>
      students.find(
        (student) =>
          student.id === selectedId,
      ) ?? null,
    [students, selectedId],
  );

  const pageMetrics = useMemo(() => {
    const metrics = {
      paid: 0,
      active: 0,
      disabled: 0,
      review: 0,
      expired: 0,
      reconciliation: 0,
      unconfirmed: 0,
    };

    for (const student of students) {
      const payment =
        getPaymentState(
          student,
          receivedAt,
        );

      const access =
        getAccessState(
          student,
          receivedAt,
        );

      if (
        normalize(
          student.paymentStatus,
        ) === "paid"
      ) {
        metrics.paid += 1;
      }

      if (
        access === "reported-active"
      ) {
        metrics.active += 1;
      }

      if (
        [
          "disabled",
          "restricted",
          "expired",
        ].includes(access)
      ) {
        metrics.disabled += 1;
      }

      if (
        [
          "reported-paid",
          "evidence-reported",
        ].includes(payment) &&
        normalize(
          student.studentOpsApprovalStatus,
        ) === "pending"
      ) {
        metrics.review += 1;
      }

      if (access === "expired") {
        metrics.expired += 1;
      }

      if (
        payment === "reconciliation" ||
        payment === "refunded" ||
        access === "review-required"
      ) {
        metrics.reconciliation += 1;
      }

      if (
        access === "unknown" ||
        payment === "reported-paid"
      ) {
        metrics.unconfirmed += 1;
      }
    }

    return metrics;
  }, [students, receivedAt]);

  const globalActive = count(
    statistics?.dashboardLoginEnabled ??
      statistics?.activeDashboardLogins,
  );

  const globalDisabled = count(
    statistics?.dashboardLoginDisabled ??
      statistics?.inactiveDashboardLogins,
  );

  const globalPaid = count(
    statistics?.paidStudents,
  );

  function submitSearch(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const normalized = safeText(
      searchInput,
      "",
      SEARCH_LIMIT,
    ).replace(/\s+/g, " ");

    setSelectedId(null);
    setExportError("");

    if (
      normalized === search &&
      page === 1
    ) {
      void loadStudents(true);
      return;
    }

    setPage(1);
    setSearch(normalized);
  }

  function updateFilter(
    key: FilterKey,
    value: string,
  ) {
    const filter = FILTERS.find(
      (item) => item.key === key,
    );

    if (
      !filter ||
      (
        value &&
        !filter.options.includes(
          value,
        )
      )
    ) {
      return;
    }

    setSelectedId(null);
    setExportError("");
    setPage(1);

    setFilters((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS);
    setSearch("");
    setSearchInput("");
    setPage(1);
    setSelectedId(null);
    setExportError("");
  }

  function changePage(
    nextPage: number,
  ) {
    if (
      busy ||
      forbidden ||
      !Number.isSafeInteger(
        nextPage,
      ) ||
      nextPage < 1 ||
      nextPage > totalPages
    ) {
      return;
    }

    setSelectedId(null);
    setExportError("");
    setPage(nextPage);
  }

  function downloadCurrentPage() {
    if (
      stale ||
      busy ||
      forbidden ||
      !students.length || permissions.reports !== true
    ) {
      return;
    }

    try {
      exportStudents(
        students,
        page,
        receivedAt,
      );
    } catch {
      setExportError(
        "The current page could not be exported.",
      );
    }
  }

  if (forbidden) {
    return (
      <main className="mx-auto flex min-h-[65vh] max-w-lg items-center justify-center p-5">
        <section className={`${PANEL} w-full p-8 text-center`}>
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-rose-50 text-rose-600">
            <LockKeyhole size={28} />
          </span>

          <h1 className="mt-5 text-xl font-bold text-slate-950">
            Access restricted
          </h1>

          <p
            role="alert"
            className="mt-3 text-sm leading-6 text-slate-500"
          >
            {error ||
              "An authorized Student Operations administrator session is required."}
          </p>

          <Link
            href={LOGIN_URL}
            replace
            className={`${PRIMARY_BUTTON} mt-6 w-full`}
          >
            Return to login

            <ArrowRight size={16} />
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main
      aria-busy={loading}
      className="mx-auto w-full max-w-[1800px] space-y-6 pb-8 text-slate-800"
    >
      <header className="flex flex-col justify-between gap-4 xl:flex-row xl:items-center">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-blue-600">
            <ShieldCheck size={15} />

            CyberNet Technology / Student Operations
          </div>

          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Students Management
          </h1>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            Manage enrollment visibility,
            permanent Intern IDs, internship
            periods and student learning access.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Status
            value={
              error
                ? "Sync failed"
                : busy
                  ? "Synchronizing"
                  : data
                    ? "Connected"
                    : "Disconnected"
            }
            tone={
              error
                ? "warning"
                : busy
                  ? "blue"
                  : data
                    ? "success"
                    : "neutral"
            }
          />

          <button
            type="button"
            onClick={() =>
              void loadStudents(true)
            }
            disabled={refreshing}
            className={BUTTON}
          >
            <RefreshCw
              size={15}
              className={
                refreshing
                  ? "animate-spin"
                  : ""
              }
            />

            Refresh
          </button>

          <button
            type="button"
            onClick={
              downloadCurrentPage
            }
            disabled={
              busy ||
              stale ||
              !students.length || permissions.reports !== true
            }
            className={PRIMARY_BUTTON}
          >
            <Download size={15} />

            Export page
          </button>
        </div>
      </header>

      {(error || exportError) && (
        <section
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4"
        >
          <div className="flex items-start gap-3">
            <CircleAlert
              size={20}
              className="shrink-0 text-amber-700"
            />

            <div>
              <p className="text-sm font-bold text-amber-950">
                {error
                  ? "Synchronization unavailable"
                  : "Export failed"}
              </p>

              <p className="mt-1 text-xs leading-5 text-amber-800">
                {error || exportError}
              </p>

              {error && data && (
                <p className="mt-1 text-xs text-amber-700">
                  Previously synchronized
                  records may be outdated.
                  Export is disabled until
                  synchronization succeeds.
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() =>
              void loadStudents(true)
            }
            className={BUTTON}
          >
            Retry
          </button>
        </section>
      )}

      <section className="relative overflow-hidden rounded-2xl bg-slate-950 p-6 text-white shadow-sm sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-28 -top-32 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl"
        />

        <div className="relative grid gap-6 xl:grid-cols-[1fr_340px] xl:items-center">
          <div>
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-blue-200">
              <Users size={15} />

              Student lifecycle workspace
            </span>

            <h2 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">
              Student Enrollment & Access
            </h2>

            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-400">
              Review student identities,
              Main Admin decisions,
              assessment qualification,
              payment records and internship
              progress. Enrollment authorization
              remains controlled by the
              server and authorized
              administrators.
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              {permissions.applications ===
                true && (
                <Link
                  href="/student-admin/applications"
                  className={PRIMARY_BUTTON}
                >
                  <BadgeCheck size={16} />

                  Review applications

                  <ArrowRight size={15} />
                </Link>
              )}

              {permissions.internships ===
                true && (
                <Link
                  href="/student-admin/internships"
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10"
                >
                  <BriefcaseBusiness
                    size={16}
                  />

                  Manage internships
                </Link>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                Current page review
              </p>

              <Clock3
                size={18}
                className="text-blue-300"
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <p className="text-xs text-slate-400">
                  Awaiting review
                </p>

                <p className="mt-2 text-3xl font-bold tabular-nums">
                  {data
                    ? pageMetrics.review
                    : "—"}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <p className="text-xs text-slate-400">
                  Review issues
                </p>

                <p className="mt-2 text-3xl font-bold tabular-nums">
                  {data
                    ? pageMetrics.reconciliation
                    : "—"}
                </p>
              </div>
            </div>

            <div className="mt-4 border-t border-white/10 pt-4">
              <p className="text-[11px] text-slate-400">
                Last synchronized
              </p>

              <p className="mt-1 text-xs font-medium text-slate-200">
                {dateTime(lastUpdated)}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section
        aria-label="Enrollment statistics"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Metric
          label="Matching students"
          value={total}
          icon={<Users size={21} />}
          note="Current server search and filters"
        />

        <Metric
          label={
            globalActive !== undefined
              ? "Dashboard login enabled"
              : "Reported active access"
          }
          value={
            globalActive ??
            (
              data
                ? pageMetrics.active
                : undefined
            )
          }
          icon={
            <CheckCircle2 size={21} />
          }
          tone="success"
          note={
            globalActive !== undefined
              ? "Server-reported aggregate"
              : "Current page only"
          }
        />

        <Metric
          label={
            globalDisabled !== undefined
              ? "Dashboard login disabled"
              : "Restricted or expired access"
          }
          value={
            globalDisabled ??
            (
              data
                ? pageMetrics.disabled
                : undefined
            )
          }
          icon={<LockKeyhole size={21} />}
          tone="neutral"
          note={
            globalDisabled !== undefined
              ? "Server-reported aggregate"
              : "Current page only"
          }
        />

        <Metric
          label="Reported paid students"
          value={
            globalPaid ??
            (
              data
                ? pageMetrics.paid
                : undefined
            )
          }
          icon={<CreditCard size={21} />}
          tone="blue"
          note={
            globalPaid !== undefined
              ? "Server-reported paid count"
              : "Current page only"
          }
        />
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-950">
              Internship plan distribution
            </h2>

            <p className="mt-1 text-xs text-slate-500">
              Expected plan pricing and
              recorded student enrollment.
            </p>
          </div>

          <PermissionLink
            href="/student-admin/internships"
            permission="internships"
            permissions={permissions}
          >
            Internship programs
          </PermissionLink>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {PLAN_CODES.map((code) => {
            const plan =
              PLAN_DETAILS[code];

            const aggregate = count(
              statistics?.planCounts?.[
                code
              ],
            );

            const value =
              aggregate ??
              (
                data
                  ? students.filter(
                      (student) =>
                        resolvePlanCode(
                          student,
                        ) === code,
                    ).length
                  : undefined
              );

            return (
              <article
                key={code}
                className={`${PANEL} p-5`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-indigo-50 text-indigo-700">
                    <CalendarDays
                      size={21}
                    />
                  </span>

                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-600">
                    {aggregate !==
                    undefined
                      ? "Server aggregate"
                      : "Current page"}
                  </span>
                </div>

                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-slate-950">
                      {plan.label} Internship
                    </p>

                    <p className="mt-2 text-xl font-bold text-blue-700">
                      {money(plan.amount)}
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      {plan.days} calendar days
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="text-3xl font-bold tabular-nums text-slate-950">
                      {formatCount(value)}
                    </p>

                    <p className="mt-1 text-[11px] text-slate-500">
                      Students
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-3">
        <article className={`${PANEL} p-4`}>
          <p className="text-xs font-medium text-slate-500">
            Expired internships on page
          </p>

          <p className="mt-2 text-2xl font-bold text-slate-950">
            {data
              ? pageMetrics.expired
              : "—"}
          </p>
        </article>

        <article className={`${PANEL} p-4`}>
          <p className="text-xs font-medium text-slate-500">
            Reconciliation or access review
          </p>

          <p className="mt-2 text-2xl font-bold text-slate-950">
            {data
              ? pageMetrics.reconciliation
              : "—"}
          </p>
        </article>

        <article className={`${PANEL} p-4`}>
          <p className="text-xs font-medium text-slate-500">
            Incomplete directory evidence
          </p>

          <p className="mt-2 text-2xl font-bold text-slate-950">
            {data
              ? pageMetrics.unconfirmed
              : "—"}
          </p>
        </article>
      </section>

      <section className={`${PANEL} overflow-hidden`}>
        <div className="border-b border-slate-200 p-4 sm:p-5">
          <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold tracking-tight text-slate-950">
                  Student directory
                </h2>

                <span className="rounded-full bg-blue-50 px-3 py-1 text-[11px] font-bold text-blue-700">
                  {formatCount(total)}
                </span>
              </div>

              <p
                aria-live="polite"
                className="mt-1 text-xs text-slate-500"
              >
                {loading
                  ? "Synchronizing student records..."
                  : "Search and inspect student enrollment records."}
              </p>
            </div>

            <form
              role="search"
              onSubmit={submitSearch}
              className="flex w-full gap-2 xl:max-w-lg"
            >
              <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
                <Search
                  size={17}
                  className="shrink-0 text-slate-400"
                />

                <input
                  type="search"
                  aria-label="Search student records"
                  value={searchInput}
                  onChange={(event) =>
                    setSearchInput(
                      event.target.value.slice(
                        0,
                        SEARCH_LIMIT,
                      ),
                    )
                  }
                  maxLength={SEARCH_LIMIT}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Name, email, phone or student ID"
                  className="w-full min-w-0 bg-transparent py-2 text-sm text-slate-800 outline-none placeholder:text-slate-400"
                />

                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput("");
                      setSearch("");
                      setPage(1);
                      setSelectedId(null);
                    }}
                    aria-label="Clear student search"
                    className="rounded p-1 text-slate-400 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={refreshing}
                className={PRIMARY_BUTTON}
              >
                Search
              </button>
            </form>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={filtersOpen}
                aria-controls="student-filters"
                onClick={() =>
                  setFiltersOpen(
                    (current) => !current,
                  )
                }
                className={BUTTON}
              >
                <SlidersHorizontal
                  size={15}
                />

                Filters

                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] text-white">
                    {activeFilterCount}
                  </span>
                )}
              </button>

              {(activeFilterCount > 0 ||
                search) && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className={BUTTON}
                >
                  <X size={14} />

                  Clear all
                </button>
              )}
            </div>

            <span className="inline-flex items-center gap-2 text-[11px] text-slate-500">
              <RefreshCw size={13} />

              Auto refresh · 30 seconds
            </span>
          </div>

          {filtersOpen && (
            <div
              id="student-filters"
              className="mt-4 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 xl:grid-cols-4"
            >
              {FILTERS.map((filter) => (
                <label
                  key={filter.key}
                  className="block"
                >
                  <span className="mb-2 block text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    {filter.label}
                  </span>

                  <select
                    value={
                      filters[filter.key]
                    }
                    onChange={(event) =>
                      updateFilter(
                        filter.key,
                        event.target.value,
                      )
                    }
                    className={INPUT}
                  >
                    <option value="">
                      All
                    </option>

                    {filter.options.map(
                      (option) => (
                        <option
                          key={option}
                          value={option}
                        >
                          {option === "true"
                            ? "Enabled"
                            : option === "false"
                              ? "Disabled"
                              : titleCase(
                                  option,
                                )}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              ))}
            </div>
          )}

          {(search ||
            activeFilterCount > 0) && (
            <div className="mt-4 flex flex-wrap gap-2">
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setSearchInput("");
                    setPage(1);
                    setSelectedId(null);
                  }}
                  className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700"
                >
                  Search: {search}

                  <X size={13} />
                </button>
              )}

              {FILTERS.filter(
                (filter) =>
                  Boolean(
                    filters[filter.key],
                  ),
              ).map((filter) => (
                <button
                  type="button"
                  key={filter.key}
                  onClick={() =>
                    updateFilter(
                      filter.key,
                      "",
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700"
                >
                  {filter.label}:{" "}

                  {filters[filter.key] ===
                  "true"
                    ? "Enabled"
                    : filters[filter.key] ===
                        "false"
                      ? "Disabled"
                      : titleCase(
                          filters[
                            filter.key
                          ],
                        )}

                  <X size={13} />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="border-b border-slate-100 bg-slate-50 px-5 py-3 text-[11px] leading-5 text-slate-500">
          Statuses reflect records returned by
          the student directory. Payment
          authenticity, internship eligibility
          and dashboard authorization must be
          independently enforced on the server.
        </div>

        {data &&
          pageMetrics.reconciliation > 0 && (
            <div
              role="status"
              className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs leading-5 text-amber-800"
            >
              <CircleAlert
                size={17}
                className="shrink-0"
              />

              {pageMetrics.reconciliation}{" "}
              record(s) on this page
              require payment or access
              status review.
            </div>
          )}

        {loading ? (
          <div
            role="status"
            aria-label="Loading student records"
            className="space-y-3 p-5"
          >
            {Array.from(
              { length: 6 },
              (_, index) => (
                <div
                  key={index}
                  className="flex animate-pulse items-center gap-4 rounded-xl border border-slate-100 p-4"
                >
                  <div className="h-11 w-11 shrink-0 rounded-xl bg-slate-100" />

                  <div className="flex-1 space-y-3">
                    <div className="h-3 w-1/3 rounded bg-slate-100" />

                    <div className="h-3 w-1/2 rounded bg-slate-100" />
                  </div>
                </div>
              ),
            )}
          </div>
        ) : students.length > 0 ? (
          <StudentTable
            students={students}
            now={receivedAt}
            onView={setSelectedId}
          />
        ) : (
          <div className="px-5 py-16 text-center">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-slate-100 text-slate-400">
              <Users size={27} />
            </span>

            <h3 className="mt-4 text-sm font-bold text-slate-950">
              {!data
                ? "Student records unavailable"
                : search ||
                    activeFilterCount > 0
                  ? "No matching students"
                  : data.total > 0 ? "No verified records on this page" : "No student records"}
            </h3>

            <p className="mx-auto mt-2 max-w-sm text-xs leading-6 text-slate-500">
              {!data
                ? "Retry synchronization to retrieve the latest records."
                : search ||
                    activeFilterCount > 0
                  ? "Try another search or remove the active filters."
                  : data.total > 0 ? "Records without authoritative enrollment evidence are excluded. Check another page or review reconciliation in Student Admin." : "Students will appear here after verified payment and enrollment synchronization."}
            </p>

            {!data ? (
              <button
                type="button"
                disabled={refreshing}
                onClick={() =>
                  void loadStudents(true)
                }
                className={`${BUTTON} mt-5`}
              >
                <RefreshCw size={15} />

                Retry
              </button>
            ) : search ||
              activeFilterCount > 0 ? (
              <button
                type="button"
                onClick={clearFilters}
                className={`${BUTTON} mt-5`}
              >
                Clear filters
              </button>
            ) : (
              <div className="mt-5 flex justify-center">
                <PermissionLink
                  href="/student-admin/applications"
                  permission="applications"
                  permissions={permissions}
                >
                  View applications
                </PermissionLink>
              </div>
            )}
          </div>
        )}

        <footer className="flex flex-col justify-between gap-3 border-t border-slate-200 p-4 sm:flex-row sm:items-center">
          <p
            aria-live="polite"
            className="text-xs text-slate-500"
          >
            {loading
              ? "Loading records..."
              : !data
                ? "Records unavailable"
                : `${NUMBER_FORMAT.format(students.length)} verified records on this page · ${NUMBER_FORMAT.format(data.total)} candidate records before evidence checks`}
          </p>

          <nav
            aria-label="Student directory pagination"
            className="flex items-center justify-between gap-2 sm:justify-end"
          >
            <button
              type="button"
              disabled={
                busy ||
                !data ||
                page <= 1
              }
              onClick={() =>
                changePage(page - 1)
              }
              className={BUTTON}
            >
              <ArrowLeft size={15} />

              Previous
            </button>

            <span className="min-w-16 text-center text-xs font-semibold text-slate-600 tabular-nums">
              {totalPages > 0
                ? `${page} / ${totalPages}`
                : "0 / 0"}
            </span>

            <button
              type="button"
              disabled={
                busy ||
                !data ||
                totalPages === 0 ||
                page >= totalPages
              }
              onClick={() =>
                changePage(page + 1)
              }
              className={BUTTON}
            >
              Next

              <ArrowRight size={15} />
            </button>
          </nav>
        </footer>
      </section>

      <section className={`${PANEL} p-5`}>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
              <ShieldCheck size={21} />
            </span>

            <div>
              <h3 className="text-sm font-bold text-slate-950">
                Authorized student operations
              </h3>

              <p className="mt-1 max-w-xl text-xs leading-6 text-slate-500">
                Main Admin controls administrative
                permissions. Internship approval,
                credential issuance, payments and
                learning activities are managed
                through their respective authorized
                sections.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <PermissionLink
              href="/student-admin/applications"
              permission="applications"
              permissions={permissions}
            >
              Applications
            </PermissionLink>

            <PermissionLink
              href="/student-admin/tasks"
              permission="manageInternshipTasks"
              permissions={permissions}
            >
              Learning tasks
            </PermissionLink>
          </div>
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-5 text-xs text-slate-500">
        <span>
          CyberNet Technology · Student Operations
        </span>

        <span className="inline-flex items-center gap-2">
          <ShieldCheck
            size={15}
            className="text-blue-600"
          />

          Server-authorized workspace
        </span>
      </footer>

      {selectedStudent && !forbidden && (
        <StudentProfile
          key={`${selectedStudent.id}:${receivedAt}`}
          student={selectedStudent}
          permissions={permissions}
          receivedAt={receivedAt}
          stale={stale}
          onRefresh={() => { void loadStudents(true); }}
          onClose={() =>
            setSelectedId(null)
          }
        />
      )}
    </main>
  );
}