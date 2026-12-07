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
  AlertCircle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Code2,
  CreditCard,
  Eye,
  GraduationCap,
  Layers3,
  LockKeyhole,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";

type UnknownRecord = Record<string, unknown>;

type PlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";

type Lifecycle =
  | "active"
  | "upcoming"
  | "completed"
  | "expired"
  | "suspended"
  | "pending"
  | "unconfirmed";

type LifecycleFilter = Lifecycle | "all" | "review";

type Tone =
  | "blue"
  | "success"
  | "warning"
  | "danger"
  | "neutral";

type Permissions = Record<string, boolean>;

type Student = {
  id: string;
  studentId: string;
  internId: string;
  applicationId: string;
  fullName: string;
  email: string;
  domain: string;
  planCode: PlanCode | null;
  planName: string;
  durationDays: number | null;
  durationMonths: number | null;
  internshipStatus: string;
  applicationStatus: string;
  adminApprovalStatus: string;
  assessmentStatus: string;
  resultStatus: string;
  operationsApproval: string;
  operationsStatus: string;
  operationsApprovedBy: string;
  operationsApprovedAt: string | null;
  syncStatus: string;
  paymentStatus: string;
  paymentAmount: number | null;
  paymentCurrency: string;
  paymentVerifiedAt: string | null;
  paymentCompletedAt: string | null;
  paymentVerificationSource: string;
  paymentOrderId: string;
  paymentId: string;
  reconciliationRequired: boolean | null;
  refundAmount: number | null;
  startedAt: string | null;
  endsAt: string | null;
  completedAt: string | null;
  expiredAt: string | null;
  selectedAt: string | null;
  dashboardStatus: string;
  dashboardEnabled: boolean | null;
  dashboardLocked: boolean | null;
  dashboardLockedUntil: string | null;
  credentialsGenerated: boolean | null;
  credentialsEmailSent: boolean | null;
  credentialsExpiresAt: string | null;
  mustChangePassword: boolean | null;
  dashboardActivatedAt: string | null;
  dashboardLastLoginAt: string | null;
  learningStatus: string;
  learningProgress: number | null;
  taskProgress: number | null;
  attendance: number | null;
  learningDay: number | null;
  completedLearningDays: number | null;
  assignedTasks: number | null;
  submittedTasks: number | null;
  approvedTasks: number | null;
  attendancePresent: number | null;
  attendanceAbsent: number | null;
  assessmentScore: number | null;
  weeklyAssessmentStatus: string;
  weeklyAssessmentScore: number | null;
  saturdayAssessmentStatus: string;
  saturdayAssessmentScore: number | null;
  finalAssessmentScore: number | null;
  projectStatus: string;
  projectProgress: number | null;
  projectSubmittedAt: string | null;
  projectReviewedAt: string | null;
  projectReviewedBy: string;
  projectReviewNotes: string;
  certificateStatus: string;
  certificateId: string;
  certificateGeneratedAt: string | null;
  offerLetterStatus: string;
  createdAt: string | null;
  updatedAt: string | null;
};

type Directory = {
  students: Student[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  permissions: Permissions;
  generatedAt: string | null;
};

type Snapshot = {
  query: string;
  data: Directory;
  receivedAt: number;
};

type Failure = {
  query: string;
  message: string;
};

type Period = {
  valid: boolean;
  duration: number | null;
  elapsed: number | null;
  remaining: number | null;
  currentDay: number | null;
  progress: number | null;
};

type DomainSummary = {
  key: string;
  name: string;
  students: Student[];
  active: number;
  completed: number;
  upcoming: number;
  expired: number;
  expiringSoon: number;
  review: number;
  learning: number | null;
  attendance: number | null;
};

type CompletionCheck = {
  title: string;
  description: string;
  complete: boolean | null;
};

const API_URL = "/api/student-admin/students";

const LOGIN_URL =
  "/login?mode=student-admin&next=%2Fstudent-admin%2Finternships";

const PAGE_SIZE = 25;

const MAX_PAGE = 10000;

const REFRESH_INTERVAL = 30000;

const REQUEST_TIMEOUT = 25000;

const DAY_MS = 86400000;

const PLAN_DETAILS = {
  ONE_MONTH: {
    name: "1 Month",
    days: 30,
    months: 1,
    amount: 499,
  },
  THREE_MONTHS: {
    name: "3 Months",
    days: 90,
    months: 3,
    amount: 999,
  },
  SIX_MONTHS: {
    name: "6 Months",
    days: 180,
    months: 6,
    amount: 1699,
  },
} as const;

const PLAN_CODES: PlanCode[] = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
];

const TABS: {
  value: LifecycleFilter;
  label: string;
}[] = [
  { value: "all", label: "All records" },
  { value: "active", label: "Active" },
  { value: "upcoming", label: "Upcoming" },
  { value: "completed", label: "Completed" },
  { value: "expired", label: "Expired" },
  { value: "suspended", label: "Suspended" },
  { value: "pending", label: "Pending" },
  { value: "review", label: "Needs review" },
];

const TONES: Record<Tone, string> = {
  blue: "border-blue-200 bg-blue-50 text-blue-700",
  success:
    "border-emerald-200 bg-emerald-50 text-emerald-700",
  warning:
    "border-amber-200 bg-amber-50 text-amber-800",
  danger:
    "border-rose-200 bg-rose-50 text-rose-700",
  neutral:
    "border-slate-200 bg-slate-100 text-slate-600",
};

const PANEL =
  "rounded-2xl border border-slate-200 bg-white shadow-sm";

const BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40";

const PRIMARY =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40";

const INPUT =
  "min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const DATE_FORMAT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

const DATE_TIME_FORMAT = new Intl.DateTimeFormat(
  "en-IN",
  {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  },
);

const NUMBER_FORMAT = new Intl.NumberFormat("en-IN");

function isRecord(
  value: unknown,
): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function record(value: unknown): UnknownRecord {
  return isRecord(value) ? value : {};
}

function text(
  value: unknown,
  fallback = "",
  maximum = 300,
): string {
  if (typeof value !== "string") {
    return fallback;
  }

  return (
    value
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, maximum) || fallback
  );
}

function firstText(
  ...values: unknown[]
): string {
  for (const value of values) {
    const result = text(value);

    if (result) {
      return result;
    }
  }

  return "";
}

function status(value: unknown): string {
  return text(value, "", 100)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function number(
  value: unknown,
): number | null {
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

function integer(
  value: unknown,
): number | null {
  const result = number(value);

  return result !== null &&
    Number.isSafeInteger(result)
    ? result
    : null;
}

function percent(
  value: unknown,
): number | null {
  const result = number(value);

  return result !== null && result <= 100
    ? result
    : null;
}

function boolean(
  value: unknown,
): boolean | null {
  return typeof value === "boolean"
    ? value
    : null;
}

function timestamp(
  value: unknown,
): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const result = Date.parse(value);

  return Number.isFinite(result)
    ? result
    : null;
}

function date(
  ...values: unknown[]
): string | null {
  for (const value of values) {
    const result = timestamp(value);

    if (result !== null) {
      return new Date(result).toISOString();
    }
  }

  return null;
}

function dateLabel(
  value: unknown,
): string {
  const result = timestamp(value);

  return result === null
    ? "—"
    : DATE_FORMAT.format(result);
}

function dateTimeLabel(
  value: unknown,
): string {
  const result = timestamp(value);

  return result === null
    ? "—"
    : `${DATE_TIME_FORMAT.format(result)} IST`;
}

function displayNumber(
  value: number | null | undefined,
): string {
  return value === null ||
    value === undefined
    ? "—"
    : NUMBER_FORMAT.format(value);
}

function displayPercent(
  value: number | null,
): string {
  return value === null
    ? "Not available"
    : `${Math.round(value)}%`;
}

function displayBoolean(
  value: boolean | null,
): string {
  return value === null
    ? "Not available"
    : value
      ? "Yes"
      : "No";
}

function label(
  value: unknown,
): string {
  return text(value, "Not available")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (character) =>
      character.toUpperCase(),
    );
}

function money(
  amount: number | null,
  currency = "INR",
): string {
  if (
    amount === null ||
    !/^[A-Z]{3}$/.test(currency)
  ) {
    return "—";
  }

  try {
    return new Intl.NumberFormat(
      "en-IN",
      {
        style: "currency",
        currency,
        maximumFractionDigits: 2,
      },
    ).format(amount);
  } catch {
    return `${currency} ${displayNumber(amount)}`;
  }
}

function initials(
  name: string,
): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) =>
        part.charAt(0).toUpperCase(),
      )
      .join("") || "ST"
  );
}

function domainKey(
  domain: string,
): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function planCode(
  value: unknown,
): PlanCode | null {
  const code = text(value)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  switch (code) {
    case "ONE_MONTH":
    case "ONE_MONTH_PLAN":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
      return "ONE_MONTH";

    case "THREE_MONTHS":
    case "THREE_MONTH":
    case "THREE_MONTH_PLAN":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
      return "THREE_MONTHS";

    case "SIX_MONTHS":
    case "SIX_MONTH":
    case "SIX_MONTH_PLAN":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
      return "SIX_MONTHS";

    default:
      return null;
  }
}

function normalizeStudent(
  value: unknown,
): Student {
  if (!isRecord(value)) {
    throw new Error(
      "An invalid internship record was received.",
    );
  }

  const id = firstText(
    value.id,
    value._id,
    value.studentId,
  );

  if (!id) {
    throw new Error(
      "An internship record has no valid identity.",
    );
  }

  const payment = record(value.payment);

  const code = planCode(
    firstText(
      value.internshipPlanCode,
      value.internshipPlan,
    ),
  );

  return {
    id,
    studentId: text(value.studentId),
    internId: firstText(
      value.dashboardStudentId,
      value.internId,
    ),
    applicationId: text(
      value.applicationId,
    ),
    fullName:
      firstText(
        value.fullName,
        value.name,
        [
          text(value.firstName),
          text(value.lastName),
        ]
          .filter(Boolean)
          .join(" "),
      ) || "Unnamed student",
    email: text(value.email),
    domain:
      firstText(
        value.selectedInternshipDomain,
        value.internshipDomain,
        value.domain,
        value.internshipTrack,
      ) || "Unassigned",
    planCode: code,
    planName: code
      ? PLAN_DETAILS[code].name
      : text(value.internshipPlan),
    durationDays: integer(
      value.internshipDurationDays,
    ),
    durationMonths: integer(
      value.internshipDurationMonths,
    ),
    internshipStatus: status(
      value.internshipStatus,
    ),
    applicationStatus: status(
      value.applicationStatus,
    ),
    adminApprovalStatus: status(
      value.adminApprovalStatus,
    ),
    assessmentStatus: status(
      value.assessmentStatus,
    ),
    resultStatus: status(
      value.resultStatus,
    ),
    operationsApproval: status(
      value.studentOpsApprovalStatus ??
        value.operationsApprovalStatus,
    ),
    operationsStatus: status(
      value.studentOpsStatus ??
        value.operationsStatus,
    ),
    operationsApprovedBy: firstText(
      value.studentOpsApprovedBy,
      value.operationsApprovedBy,
    ),
    operationsApprovedAt: date(
      value.studentOpsApprovedAt,
      value.operationsApprovedAt,
    ),
    syncStatus: status(
      value.operationsSyncStatus ??
        value.syncStatus,
    ),
    paymentStatus: status(
      value.paymentStatus ??
        payment.status,
    ),
    paymentAmount: number(
      value.paymentAmount ??
        payment.amount,
    ),
    paymentCurrency: firstText(
      value.paymentCurrency,
      payment.currency,
    ).toUpperCase(),
    paymentVerifiedAt: date(
      value.paymentVerifiedAt,
      payment.verifiedAt,
    ),
    paymentCompletedAt: date(
      value.paymentCompletedAt,
      payment.completedAt,
    ),
    paymentVerificationSource: firstText(
      value.paymentVerificationSource,
      payment.verificationSource,
    ),
    paymentOrderId: firstText(
      value.razorpayOrderId,
      payment.orderId,
    ),
    paymentId: firstText(
      value.razorpayPaymentId,
      payment.paymentId,
    ),
    reconciliationRequired: boolean(
      value.paymentReconciliationRequired ??
        value.reconciliationRequired,
    ),
    refundAmount: number(
      value.totalRefundedAmount ??
        value.paymentRefundAmount,
    ),
    startedAt: date(
      value.internshipStartedAt,
      value.internshipStartDate,
    ),
    endsAt: date(
      value.internshipEndsAt,
      value.internshipEndDate,
    ),
    completedAt: date(
      value.internshipCompletedAt,
      value.internshipCompletionDate,
    ),
    expiredAt: date(
      value.internshipExpiredAt,
    ),
    selectedAt: date(
      value.internshipPlanSelectedAt,
      value.internshipSelectionAt,
    ),
    dashboardStatus: status(
      value.dashboardStatus,
    ),
    dashboardEnabled: boolean(
      value.dashboardLoginEnabled,
    ),
    dashboardLocked: boolean(
      value.dashboardAccountLocked,
    ),
    dashboardLockedUntil: date(
      value.dashboardLockedUntil,
    ),
    credentialsGenerated: boolean(
      value.dashboardCredentialsGenerated,
    ),
    credentialsEmailSent: boolean(
      value.dashboardCredentialsEmailSent,
    ),
    credentialsExpiresAt: date(
      value.dashboardCredentialsExpiresAt,
    ),
    mustChangePassword: boolean(
      value.dashboardMustChangePassword,
    ),
    dashboardActivatedAt: date(
      value.dashboardActivatedAt,
    ),
    dashboardLastLoginAt: date(
      value.dashboardLastLoginAt,
    ),
    learningStatus: status(
      value.learningStatus,
    ),
    learningProgress: percent(
      value.learningProgressPercentage,
    ),
    taskProgress: percent(
      value.taskCompletionPercentage,
    ),
    attendance: percent(
      value.attendancePercentage,
    ),
    learningDay: integer(
      value.currentLearningDay,
    ),
    completedLearningDays: integer(
      value.completedLearningDays,
    ),
    assignedTasks: integer(
      value.totalTasksAssigned,
    ),
    submittedTasks: integer(
      value.totalTasksSubmitted,
    ),
    approvedTasks: integer(
      value.totalTasksApproved,
    ),
    attendancePresent: integer(
      value.attendanceDaysPresent,
    ),
    attendanceAbsent: integer(
      value.attendanceDaysAbsent,
    ),
    assessmentScore: percent(
      value.assessmentScore,
    ),
    weeklyAssessmentStatus: status(
      value.weeklyAssessmentStatus,
    ),
    weeklyAssessmentScore: percent(
      value.weeklyAssessmentScore,
    ),
    saturdayAssessmentStatus: status(
      value.saturdayAssessmentStatus,
    ),
    saturdayAssessmentScore: percent(
      value.saturdayAssessmentScore,
    ),
    finalAssessmentScore: percent(
      value.finalAssessmentScore,
    ),
    projectStatus: status(
      value.projectStatus,
    ),
    projectProgress: percent(
      value.projectCompletionPercentage,
    ),
    projectSubmittedAt: date(
      value.projectSubmittedAt,
    ),
    projectReviewedAt: date(
      value.projectReviewedAt,
    ),
    projectReviewedBy: text(
      value.projectReviewedBy,
    ),
    projectReviewNotes: text(
      value.projectReviewNotes,
      "",
      1500,
    ),
    certificateStatus: status(
      value.certificateStatus,
    ),
    certificateId: text(
      value.certificateId,
    ),
    certificateGeneratedAt: date(
      value.certificateGeneratedAt,
    ),
    offerLetterStatus: status(
      value.offerLetterStatus,
    ),
    createdAt: date(value.createdAt),
    updatedAt: date(value.updatedAt),
  };
}

function normalizePermissions(
  value: unknown,
): Permissions {
  const source = record(value);

  const result: Permissions = {};

  const keys = [
    "dashboard",
    "students",
    "applications",
    "internships",
    "payments",
    "certificates",
    "approveInternships",
    "rejectInternships",
    "reviewVerifiedPayments",
    "activateStudentDashboard",
    "suspendStudentDashboard",
    "manageInternshipTasks",
    "manageInternshipProjects",
    "reviewCertificates",
    "viewAuditHistory",
  ];

  for (const key of keys) {
    const permission = source[key];

    if (typeof permission === "boolean") {
      result[key] = permission;
    }
  }

  return result;
}

function parseDirectory(
  payload: unknown,
  requestedPage: number,
): Directory {
  if (
    !isRecord(payload) ||
    payload.success !== true
  ) {
    throw new Error(
      "The internship service returned an invalid response.",
    );
  }

  const data = record(payload.data);

  const pagination = record(
    data.pagination ??
      payload.pagination,
  );

  const rawStudents =
    data.students ??
    payload.students ??
    (
      Array.isArray(payload.data)
        ? payload.data
        : undefined
    );

  if (!Array.isArray(rawStudents)) {
    throw new Error(
      "The internship directory is unavailable.",
    );
  }

  const total = integer(
    data.total ??
      pagination.total ??
      payload.total,
  );

  const page =
    integer(
      data.page ?? pagination.page,
    ) ?? requestedPage;

  const limit =
    integer(
      data.limit ?? pagination.limit,
    ) ?? PAGE_SIZE;

  if (
    total === null ||
    page < 1 ||
    limit < 1 ||
    limit > 100 ||
    rawStudents.length > limit ||
    rawStudents.length > total
  ) {
    throw new Error(
      "Invalid internship pagination.",
    );
  }

  const totalPages = Math.ceil(
    total / limit,
  );

  const students =
    rawStudents.map(normalizeStudent);

  const identities = new Set<string>();

  for (const student of students) {
    if (identities.has(student.id)) {
      throw new Error(
        "Duplicate student records were returned.",
      );
    }

    identities.add(student.id);
  }

  return {
    students,
    total,
    page,
    limit,
    totalPages,
    permissions: normalizePermissions(
      data.permissions ??
        record(data.reviewer).permissions ??
        payload.permissions,
    ),
    generatedAt: date(
      data.generatedAt,
      payload.generatedAt,
    ),
  };
}

function isPlanConsistent(
  student: Student,
): boolean {
  if (!student.planCode) {
    return false;
  }

  const plan =
    PLAN_DETAILS[student.planCode];

  return (
    (
      student.durationDays === null ||
      student.durationDays === plan.days
    ) &&
    (
      student.durationMonths === null ||
      student.durationMonths ===
        plan.months
    )
  );
}

function getPeriod(
  student: Student,
  now: number,
): Period {
  const start = timestamp(
    student.startedAt,
  );

  const end = timestamp(
    student.endsAt,
  );

  const duration = student.planCode
    ? PLAN_DETAILS[student.planCode].days
    : student.durationDays;

  const unavailable: Period = {
    valid: false,
    duration,
    elapsed: null,
    remaining: null,
    currentDay: null,
    progress: null,
  };

  if (
    !isPlanConsistent(student) ||
    duration === null ||
    start === null ||
    end === null ||
    end <= start ||
    end - start !== duration * DAY_MS
  ) {
    return unavailable;
  }

  const elapsed = Math.max(
    0,
    Math.min(
      duration,
      Math.floor(
        (now - start) / DAY_MS,
      ),
    ),
  );

  return {
    valid: true,
    duration,
    elapsed,
    remaining: Math.max(
      0,
      Math.min(
        duration,
        Math.ceil(
          (end - now) / DAY_MS,
        ),
      ),
    ),
    currentDay:
      now < start
        ? 0
        : Math.min(
            duration,
            elapsed + 1,
          ),
    progress: Math.max(
      0,
      Math.min(
        100,
        ((now - start) /
          (end - start)) *
          100,
      ),
    ),
  };
}

function getLifecycle(
  student: Student,
  now: number,
): Lifecycle {
  const internship =
    student.internshipStatus;

  const operations =
    student.operationsStatus;

  if (
    internship === "completed" ||
    operations === "completed"
  ) {
    return "completed";
  }

  if (
    internship === "suspended" ||
    operations === "suspended" ||
    student.dashboardStatus === "suspended"
  ) {
    return "suspended";
  }

  const period = getPeriod(
    student,
    now,
  );

  const endsAt = timestamp(
    student.endsAt,
  );

  if (
    internship === "expired" ||
    operations === "expired" ||
    (
      period.valid &&
      endsAt !== null &&
      endsAt <= now
    )
  ) {
    return "expired";
  }

  const startsAt = timestamp(
    student.startedAt,
  );

  if (
    internship === "active" ||
    internship === "in-progress" ||
    operations === "active"
  ) {
    if (
      startsAt !== null &&
      startsAt > now
    ) {
      return "upcoming";
    }

    return "active";
  }

  if (
    student.operationsApproval ===
      "approved" ||
    internship === "upcoming"
  ) {
    return "upcoming";
  }

  if (
    [
      "pending",
      "locked",
      "approved",
      "payment-pending",
      "pending-review",
    ].includes(internship) ||
    student.operationsApproval ===
      "pending"
  ) {
    return "pending";
  }

  return "unconfirmed";
}

function getPaymentReview(
  student: Student,
  now: number,
): {
  label: string;
  tone: Tone;
} {
  if (
    student.reconciliationRequired ===
      true
  ) {
    return {
      label: "Reconciliation required",
      tone: "danger",
    };
  }

  if (
    student.paymentStatus ===
      "refunded" ||
    (student.refundAmount ?? 0) > 0
  ) {
    return {
      label: "Refund review required",
      tone: "danger",
    };
  }

  if (
    ![
      "paid",
      "verified",
      "success",
    ].includes(student.paymentStatus)
  ) {
    return {
      label: label(
        student.paymentStatus,
      ),
      tone: [
        "failed",
        "expired",
      ].includes(student.paymentStatus)
        ? "danger"
        : "neutral",
    };
  }

  const expected = student.planCode
    ? PLAN_DETAILS[student.planCode]
        .amount
    : null;

  if (
    (
      expected !== null &&
      student.paymentAmount !== null &&
      student.paymentAmount !== expected
    ) ||
    (
      student.paymentCurrency &&
      student.paymentCurrency !== "INR"
    )
  ) {
    return {
      label: "Payment mismatch",
      tone: "danger",
    };
  }

  const verifiedAt = timestamp(
    student.paymentVerifiedAt,
  );

  const completedAt = timestamp(
    student.paymentCompletedAt,
  );

  if (
    verifiedAt !== null &&
    (
      verifiedAt > now ||
      (
        completedAt !== null &&
        completedAt > verifiedAt
      )
    )
  ) {
    return {
      label: "Payment date mismatch",
      tone: "danger",
    };
  }

  const evidence =
    expected !== null &&
    student.paymentAmount === expected &&
    student.paymentCurrency === "INR" &&
    verifiedAt !== null &&
    verifiedAt <= now &&
    /^order_[A-Za-z0-9]+$/.test(
      student.paymentOrderId,
    ) &&
    /^pay_[A-Za-z0-9]+$/.test(
      student.paymentId,
    ) &&
    Boolean(
      student.paymentVerificationSource,
    );

  return {
    label: evidence
      ? "Verification evidence reported"
      : "Reported paid",
    tone: "warning",
  };
}

function getDashboardAccess(
  student: Student,
  now: number,
): string {
  const lifecycle = getLifecycle(
    student,
    now,
  );

  const lockedUntil = timestamp(
    student.dashboardLockedUntil,
  );

  if (
    student.dashboardLocked === true &&
    (
      lockedUntil === null ||
      lockedUntil > now
    )
  ) {
    return "Account locked";
  }

  if (
    [
      "completed",
      "expired",
      "suspended",
    ].includes(lifecycle)
  ) {
    return student.dashboardEnabled ===
      true
      ? "Access requires review"
      : "Restricted";
  }

  if (
    student.dashboardEnabled === false
  ) {
    return "Disabled";
  }

  if (
    student.dashboardEnabled === null
  ) {
    return "Not confirmed";
  }

  const credentialsExpiry =
    timestamp(
      student.credentialsExpiresAt,
    );

  if (
    student.mustChangePassword === true &&
    credentialsExpiry !== null &&
    credentialsExpiry <= now
  ) {
    return "Credentials expired";
  }

  if (
    lifecycle !== "active" ||
    student.operationsApproval !==
      "approved" ||
    student.dashboardStatus !==
      "active" ||
    !student.internId ||
    getPaymentReview(student, now)
      .tone === "danger"
  ) {
    return "Access requires review";
  }

  return "Reported active";
}

function outstandingTasks(
  student: Student,
): number | null {
  if (
    student.assignedTasks === null ||
    student.approvedTasks === null ||
    student.approvedTasks >
      student.assignedTasks
  ) {
    return null;
  }

  return (
    student.assignedTasks -
    student.approvedTasks
  );
}

function isExpiringSoon(
  student: Student,
  now: number,
): boolean {
  const period = getPeriod(
    student,
    now,
  );

  return (
    getLifecycle(student, now) ===
      "active" &&
    period.remaining !== null &&
    period.remaining > 0 &&
    period.remaining <= 7
  );
}

function getReviewIndicators(
  student: Student,
  now: number,
): string[] {
  const indicators: string[] = [];

  const lifecycle = getLifecycle(
    student,
    now,
  );

  const period = getPeriod(
    student,
    now,
  );

  const payment = getPaymentReview(
    student,
    now,
  );

  if (payment.tone === "danger") {
    indicators.push(payment.label);
  }

  if (
    student.syncStatus === "failed"
  ) {
    indicators.push(
      "Operations synchronization failed.",
    );
  }

  if (
    getDashboardAccess(
      student,
      now,
    ) === "Access requires review"
  ) {
    indicators.push(
      "Dashboard access flags require review.",
    );
  }

  if (
    lifecycle === "completed"
  ) {
    const completedAt = timestamp(
      student.completedAt,
    );

    if (
      completedAt === null ||
      completedAt > now
    ) {
      indicators.push(
        "Completion date is not confirmed.",
      );
    }
  }

  if (
    lifecycle !== "active" &&
    lifecycle !== "upcoming"
  ) {
    return indicators;
  }

  if (!isPlanConsistent(student)) {
    indicators.push(
      "Selected plan or duration requires review.",
    );
  }

  if (
    student.adminApprovalStatus !==
      "approved" ||
    student.applicationStatus !==
      "approved"
  ) {
    indicators.push(
      "Main Admin approval is not fully confirmed.",
    );
  }

  if (
    student.resultStatus !== "passed"
  ) {
    indicators.push(
      "Assessment qualification is not confirmed.",
    );
  }

  if (
    student.operationsApproval !==
      "approved"
  ) {
    indicators.push(
      "Student Operations approval is not confirmed.",
    );
  }

  if (lifecycle === "active") {
    if (!period.valid) {
      indicators.push(
        "Internship dates are missing or inconsistent.",
      );
    }

    if (!student.internId) {
      indicators.push(
        "Permanent Intern ID is unavailable.",
      );
    }

    if (
      ![
        "paid",
        "verified",
        "success",
      ].includes(
        student.paymentStatus,
      )
    ) {
      indicators.push(
        "Enrollment payment is not confirmed.",
      );
    }
  }

  if (
    student.attendance !== null &&
    student.attendance < 75
  ) {
    indicators.push(
      "Attendance is below the 75% monitoring threshold.",
    );
  }

  if (
    student.learningProgress !== null &&
    period.progress !== null &&
    period.progress -
      student.learningProgress >=
      20
  ) {
    indicators.push(
      "Learning progress is behind elapsed duration.",
    );
  }

  if (
    student.weeklyAssessmentStatus ===
      "failed" ||
    student.saturdayAssessmentStatus ===
      "failed"
  ) {
    indicators.push(
      "An assessment requires follow-up.",
    );
  }

  if (
    isExpiringSoon(student, now)
  ) {
    indicators.push(
      "Internship ends within seven days.",
    );

    const outstanding =
      outstandingTasks(student);

    if (
      outstanding !== null &&
      outstanding > 0
    ) {
      indicators.push(
        `${outstanding} assigned tasks are not yet approved.`,
      );
    }

    if (
      ![
        "approved",
        "completed",
      ].includes(
        student.projectStatus,
      )
    ) {
      indicators.push(
        "Final project completion is not confirmed.",
      );
    }
  }

  return indicators;
}

function getCompletionChecks(
  student: Student,
  now: number,
): CompletionCheck[] {
  const assigned =
    student.assignedTasks;

  const approved =
    student.approvedTasks;

  const completedAt = timestamp(
    student.completedAt,
  );

  return [
    {
      title: "Main Admin approval",
      description: label(
        student.adminApprovalStatus,
      ),
      complete:
        student.adminApprovalStatus
          ? student.adminApprovalStatus ===
              "approved" &&
            student.applicationStatus ===
              "approved"
          : null,
    },
    {
      title: "Operations approval",
      description: label(
        student.operationsApproval,
      ),
      complete:
        student.operationsApproval
          ? student.operationsApproval ===
            "approved"
          : null,
    },
    {
      title: "Payment verification",
      description:
        getPaymentReview(
          student,
          now,
        ).label,
      complete: null,
    },
    {
      title: "Learning completion",
      description: label(
        student.learningStatus,
      ),
      complete:
        student.learningStatus
          ? student.learningStatus ===
            "completed"
          : null,
    },
    {
      title: "Assigned task approvals",
      description:
        assigned === null ||
        approved === null
          ? "Task records unavailable"
          : `${approved} of ${assigned} approved`,
      complete:
        assigned === null ||
        approved === null
          ? null
          : assigned > 0 &&
            approved === assigned,
    },
    {
      title: "Final project",
      description: label(
        student.projectStatus,
      ),
      complete: student.projectStatus
        ? [
            "approved",
            "completed",
          ].includes(
            student.projectStatus,
          )
        : null,
    },
    {
      title: "Internship completion record",
      description: dateTimeLabel(
        student.completedAt,
      ),
      complete:
        completedAt === null
          ? null
          : completedAt <= now &&
            getLifecycle(
              student,
              now,
            ) === "completed",
    },
    {
      title: "Certificate eligibility",
      description: label(
        student.certificateStatus,
      ),
      complete:
        student.certificateStatus
          ? [
              "eligible",
              "generated",
              "verified",
            ].includes(
              student.certificateStatus,
            )
          : null,
    },
  ];
}

function average(
  values: (number | null)[],
): number | null {
  const available = values.filter(
    (
      value,
    ): value is number =>
      value !== null,
  );

  return available.length
    ? Math.round(
        available.reduce(
          (sum, value) =>
            sum + value,
          0,
        ) / available.length,
      )
    : null;
}

function summarizeDomains(
  students: Student[],
  now: number,
): DomainSummary[] {
  const groups = new Map<
    string,
    Student[]
  >();

  for (const student of students) {
    const key = domainKey(
      student.domain,
    );

    const existing =
      groups.get(key) ?? [];

    existing.push(student);

    groups.set(key, existing);
  }

  return Array.from(
    groups.entries(),
  )
    .map(([key, records]) => {
      const active = records.filter(
        (student) =>
          getLifecycle(
            student,
            now,
          ) === "active",
      );

      return {
        key,
        name:
          records[0]?.domain ??
          "Unassigned",
        students: records,
        active: active.length,
        completed: records.filter(
          (student) =>
            getLifecycle(
              student,
              now,
            ) === "completed",
        ).length,
        upcoming: records.filter(
          (student) =>
            getLifecycle(
              student,
              now,
            ) === "upcoming",
        ).length,
        expired: records.filter(
          (student) =>
            getLifecycle(
              student,
              now,
            ) === "expired",
        ).length,
        expiringSoon:
          records.filter(
            (student) =>
              isExpiringSoon(
                student,
                now,
              ),
          ).length,
        review: records.filter(
          (student) =>
            getReviewIndicators(
              student,
              now,
            ).length > 0,
        ).length,
        learning: average(
          records.map(
            (student) =>
              student.learningProgress,
          ),
        ),
        attendance: average(
          records.map(
            (student) =>
              student.attendance,
          ),
        ),
      };
    })
    .sort(
      (first, second) =>
        second.active -
          first.active ||
        second.students.length -
          first.students.length ||
        first.name.localeCompare(
          second.name,
        ),
    );
}

function getTone(
  value: unknown,
): Tone {
  const normalized = status(value);

  if (
    [
      "approved",
      "completed",
      "passed",
      "eligible",
      "verified",
      "generated",
    ].includes(normalized)
  ) {
    return "success";
  }

  if (
    [
      "active",
      "upcoming",
      "reported-active",
    ].includes(normalized)
  ) {
    return "blue";
  }

  if (
    [
      "pending",
      "under-review",
      "in-progress",
      "reported-paid",
      "review",
    ].includes(normalized)
  ) {
    return "warning";
  }

  if (
    [
      "failed",
      "rejected",
      "expired",
      "suspended",
      "revoked",
      "refunded",
      "restricted",
      "access-requires-review",
      "credentials-expired",
    ].includes(normalized)
  ) {
    return "danger";
  }

  return "neutral";
}

function csvCell(
  value: unknown,
): string {
  let content = String(
    value ?? "",
  );

  if (
    /^[\s\u0000-\u001f\u007f\u200b-\u200f\ufeff]*[=+\-@]/.test(
      content,
    )
  ) {
    content = `'${content}`;
  }

  return `"${content.replace(
    /"/g,
    '""',
  )}"`;
}

function exportRecords(
  students: Student[],
  now: number,
  page: number,
) {
  const headers = [
    "Student ID",
    "Permanent Intern ID",
    "Application ID",
    "Student Name",
    "Email",
    "Domain",
    "Plan",
    "Duration Days",
    "Reported Internship Status",
    "Monitoring Lifecycle",
    "Start Date",
    "End Date",
    "Completion Date",
    "Remaining Days",
    "Calendar Progress %",
    "Learning Progress %",
    "Task Completion %",
    "Assigned Tasks",
    "Submitted Tasks",
    "Approved Tasks",
    "Outstanding Tasks",
    "Attendance %",
    "Weekly Assessment Score",
    "Saturday Assessment Score",
    "Final Assessment Score",
    "Project Status",
    "Project Progress %",
    "Payment Status",
    "Payment Amount",
    "Payment Currency",
    "Operations Approval",
    "Dashboard Access",
    "Certificate Status",
    "Certificate ID",
    "Review Indicators",
  ];

  const rows = students.map(
    (student) => {
      const period = getPeriod(
        student,
        now,
      );

      return [
        student.studentId,
        student.internId,
        student.applicationId,
        student.fullName,
        student.email,
        student.domain,
        student.planCode,
        period.duration,
        student.internshipStatus,
        getLifecycle(student, now),
        student.startedAt,
        student.endsAt,
        student.completedAt,
        period.remaining,
        period.progress === null
          ? ""
          : Math.round(
              period.progress,
            ),
        student.learningProgress,
        student.taskProgress,
        student.assignedTasks,
        student.submittedTasks,
        student.approvedTasks,
        outstandingTasks(student),
        student.attendance,
        student.weeklyAssessmentScore,
        student.saturdayAssessmentScore,
        student.finalAssessmentScore,
        student.projectStatus,
        student.projectProgress,
        student.paymentStatus,
        student.paymentAmount,
        student.paymentCurrency,
        student.operationsApproval,
        getDashboardAccess(
          student,
          now,
        ),
        student.certificateStatus,
        student.certificateId,
        getReviewIndicators(
          student,
          now,
        ).join("; "),
      ];
    },
  );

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

  const url =
    URL.createObjectURL(blob);

  const anchor =
    document.createElement("a");

  anchor.href = url;

  anchor.download =
    `cybernet-internships-page-${page}-${new Date().toISOString().slice(0, 10)}.csv`;

  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();

    window.setTimeout(
      () =>
        URL.revokeObjectURL(url),
      1000,
    );
  }
}

function Badge({
  value,
  tone,
}: {
  value: unknown;
  tone?: Tone;
}) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${TONES[tone ?? getTone(value)]}`}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full bg-current"
      />

      <span className="break-words">
        {label(value)}
      </span>
    </span>
  );
}

function Metric({
  title,
  value,
  icon,
  tone = "blue",
  description,
}: {
  title: string;
  value: number | null;
  icon: ReactNode;
  tone?: Tone;
  description: string;
}) {
  return (
    <article
      className={`${PANEL} min-w-0 p-5`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-500">
            {title}
          </p>

          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-950 tabular-nums">
            {displayNumber(value)}
          </p>
        </div>

        <span
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border ${TONES[tone]}`}
        >
          {icon}
        </span>
      </div>

      <p className="mt-4 text-[11px] leading-5 text-slate-500">
        {description}
      </p>
    </article>
  );
}

function Progress({
  title,
  value,
}: {
  title: string;
  value: number | null;
}) {
  const normalized = percent(value);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3 text-xs">
        <span className="font-medium text-slate-600">
          {title}
        </span>

        <span className="font-semibold text-slate-900">
          {displayPercent(normalized)}
        </span>
      </div>

      {normalized === null ? (
        <div className="h-2 rounded-full border border-dashed border-slate-200 bg-slate-50" />
      ) : (
        <div
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={normalized}
          className="h-2 overflow-hidden rounded-full bg-slate-100"
        >
          <div
            className="h-full rounded-full bg-blue-600 transition-[width]"
            style={{
              width: `${normalized}%`,
            }}
          />
        </div>
      )}
    </div>
  );
}

function Detail({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3.5">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {title}
      </dt>

      <dd className="mt-2 break-words text-xs font-semibold leading-5 text-slate-800">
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
    <section
      className={`${PANEL} p-4 sm:p-5`}
    >
      <div className="mb-5 flex items-center gap-2">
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

function PermissionLink({
  href,
  permission,
  permissions,
  children,
}: {
  href: string;
  permission: string;
  permissions: Permissions;
  children: ReactNode;
}) {
  if (
    permissions[permission] !== true
  ) {
    return (
      <span
        aria-disabled="true"
        title="Main Admin permission required"
        className={`${BUTTON} cursor-not-allowed opacity-50`}
      >
        <LockKeyhole size={14} />

        {children}
      </span>
    );
  }

  return (
    <Link
      href={href}
      className={BUTTON}
    >
      {children}

      <ArrowRight size={14} />
    </Link>
  );
}

function StudentIdentity({
  student,
}: {
  student: Student;
}) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-sm font-bold text-blue-700">
        {initials(student.fullName)}
      </span>

      <div className="min-w-0">
        <p className="break-words text-sm font-bold text-slate-950">
          {student.fullName}
        </p>

        <p className="mt-1 break-all text-xs text-slate-500">
          {student.email ||
            "Email unavailable"}
        </p>

        <p className="mt-2 break-all text-[11px] text-slate-500">
          Student:{" "}
          {student.studentId || "—"}
        </p>

        <p className="mt-1 break-all text-[11px] font-semibold text-blue-700">
          Intern:{" "}
          {student.internId ||
            "Not assigned"}
        </p>
      </div>
    </div>
  );
}

function DomainCard({
  domain,
  selected,
  onSelect,
}: {
  domain: DomainSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`min-w-0 rounded-2xl border bg-white p-5 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        selected
          ? "border-blue-500 ring-1 ring-blue-500"
          : "border-slate-200 hover:border-blue-300 hover:shadow-md"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-700">
          <Code2 size={24} />
        </span>

        <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[10px] font-semibold text-slate-600">
          {domain.students.length} records
        </span>
      </div>

      <h3 className="mt-4 break-words text-base font-bold text-slate-950">
        {domain.name}
      </h3>

      <div className="mt-4 grid grid-cols-3 gap-2">
        {[
          {
            title: "Active",
            value: domain.active,
            color:
              "bg-emerald-50 text-emerald-700",
          },
          {
            title: "Upcoming",
            value: domain.upcoming,
            color:
              "bg-blue-50 text-blue-700",
          },
          {
            title: "Completed",
            value: domain.completed,
            color:
              "bg-violet-50 text-violet-700",
          },
        ].map((item) => (
          <div
            key={item.title}
            className={`rounded-xl p-3 ${item.color}`}
          >
            <p className="text-xl font-bold">
              {item.value}
            </p>

            <p className="mt-1 text-[10px]">
              {item.title}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-5 space-y-4">
        <Progress
          title="Average learning"
          value={domain.learning}
        />

        <Progress
          title="Average attendance"
          value={domain.attendance}
        />
      </div>

      <div className="mt-5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4">
        {PLAN_CODES.map((code) => (
          <div
            key={code}
            className="rounded-lg bg-slate-50 p-3 text-center"
          >
            <p className="text-sm font-bold text-slate-900">
              {
                domain.students.filter(
                  (student) =>
                    student.planCode ===
                    code,
                ).length
              }
            </p>

            <p className="mt-1 text-[10px] text-slate-500">
              {PLAN_DETAILS[code].days} days
            </p>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {domain.expiringSoon > 0 && (
          <Badge
            value={`${domain.expiringSoon} expiring soon`}
            tone="warning"
          />
        )}

        {domain.expired > 0 && (
          <Badge
            value={`${domain.expired} expired`}
            tone="danger"
          />
        )}

        {domain.review > 0 && (
          <Badge
            value={`${domain.review} need review`}
            tone="warning"
          />
        )}
      </div>

      <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 text-xs font-semibold text-blue-700">
        {selected
          ? "Domain selected"
          : "View domain students"}

        <ArrowRight size={15} />
      </div>
    </button>
  );
}

function InternshipProfile({
  student,
  now,
  permissions,
  stale,
  onClose,
}: {
  student: Student;
  now: number;
  permissions: Permissions;
  stale: boolean;
  onClose: () => void;
}) {
  const dialogRef =
    useRef<HTMLDialogElement>(null);

  const period = getPeriod(
    student,
    now,
  );

  const lifecycle = getLifecycle(
    student,
    now,
  );

  const payment = getPaymentReview(
    student,
    now,
  );

  const indicators =
    getReviewIndicators(
      student,
      now,
    );

  const checks =
    getCompletionChecks(
      student,
      now,
    );

  const plan = student.planCode
    ? PLAN_DETAILS[student.planCode]
    : null;

  useEffect(() => {
    const dialog =
      dialogRef.current;

    if (!dialog) {
      return;
    }

    const previousFocus =
      document.activeElement;

    if (!dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog.open) {
        dialog.close();
      }

      if (
        previousFocus instanceof
          HTMLElement &&
        previousFocus.isConnected
      ) {
        previousFocus.focus();
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="internship-profile-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (
          event.target ===
          event.currentTarget
        ) {
          onClose();
        }
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-4xl overflow-hidden border-0 bg-slate-50 p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/60"
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white p-5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-blue-600">
              CyberNet Internship Operations
            </p>

            <h2
              id="internship-profile-title"
              className="mt-1 text-lg font-bold text-slate-950"
            >
              Student internship record
            </h2>
          </div>

          <button
            type="button"
            aria-label="Close record"
            onClick={onClose}
            className={BUTTON}
          >
            <X size={18} />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          {stale && (
            <div
              role="alert"
              className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800"
            >
              This record may be outdated.
              Refresh before reviewing
              operational decisions.
            </div>
          )}

          <section
            className={`${PANEL} p-5`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <StudentIdentity
                student={student}
              />

              <Badge
                value={lifecycle}
              />
            </div>

            <dl className="mt-5 grid gap-3 sm:grid-cols-3">
              <Detail title="Domain">
                {student.domain}
              </Detail>

              <Detail title="Permanent Intern ID">
                {student.internId ||
                  "Not assigned"}
              </Detail>

              <Detail title="Application ID">
                {student.applicationId ||
                  "Not available"}
              </Detail>
            </dl>
          </section>

          <section className="rounded-2xl bg-slate-950 p-6 text-white">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-blue-300">
                  Internship enrollment
                </p>

                <h3 className="mt-3 text-2xl font-bold">
                  {student.domain}
                </h3>

                <p className="mt-2 text-sm text-slate-300">
                  {plan?.name ||
                    "Plan not confirmed"}
                </p>
              </div>

              <GraduationCap
                size={32}
                className="shrink-0 text-blue-300"
              />
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                {
                  title: "Duration",
                  value:
                    period.duration ===
                    null
                      ? "—"
                      : `${period.duration} days`,
                },
                {
                  title: "Current day",
                  value:
                    period.currentDay ===
                    null
                      ? "—"
                      : period.currentDay ===
                          0
                        ? "Upcoming"
                        : `Day ${period.currentDay}`,
                },
                {
                  title: "Remaining",
                  value:
                    period.remaining ===
                    null
                      ? "—"
                      : `${period.remaining} days`,
                },
                {
                  title: "Plan price",
                  value: plan
                    ? money(plan.amount)
                    : "—",
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="rounded-xl border border-white/10 bg-white/5 p-3"
                >
                  <p className="text-[11px] text-slate-400">
                    {item.title}
                  </p>

                  <p className="mt-2 text-lg font-bold">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-6">
              <div className="flex justify-between gap-3 text-xs">
                <span className="text-slate-300">
                  Calendar duration elapsed
                </span>

                <span className="font-semibold">
                  {displayPercent(
                    period.progress,
                  )}
                </span>
              </div>

              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-blue-400"
                  style={{
                    width: `${period.progress ?? 0}%`,
                  }}
                />
              </div>
            </div>
          </section>

          {indicators.length > 0 && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <div className="flex items-center gap-2 text-amber-900">
                <AlertCircle size={18} />

                <h3 className="text-sm font-bold">
                  Operational review
                </h3>
              </div>

              <ul className="mt-4 space-y-2">
                {indicators.map(
                  (indicator) => (
                    <li
                      key={indicator}
                      className="flex items-start gap-2 text-xs leading-6 text-amber-800"
                    >
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />

                      {indicator}
                    </li>
                  ),
                )}
              </ul>

              <p className="mt-4 text-[11px] leading-5 text-amber-700">
                These are monitoring
                indicators, not automatic
                eligibility decisions.
              </p>
            </section>
          )}

          <Section
            title="Internship timeline"
            icon={<CalendarDays size={18} />}
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail title="Start date">
                {dateTimeLabel(
                  student.startedAt,
                )}
              </Detail>

              <Detail title="End date">
                {dateTimeLabel(
                  student.endsAt,
                )}
              </Detail>

              <Detail title="Completed at">
                {dateTimeLabel(
                  student.completedAt,
                )}
              </Detail>

              <Detail title="Expired at">
                {dateTimeLabel(
                  student.expiredAt,
                )}
              </Detail>

              <Detail title="Plan selected at">
                {dateTimeLabel(
                  student.selectedAt,
                )}
              </Detail>

              <Detail title="Reported internship status">
                <Badge
                  value={
                    student.internshipStatus
                  }
                />
              </Detail>

              <Detail title="Calendar days elapsed">
                {displayNumber(
                  period.elapsed,
                )}
              </Detail>

              <Detail title="Remaining calendar days">
                {displayNumber(
                  period.remaining,
                )}
              </Detail>
            </dl>

            {!period.valid && (
              <p className="mt-4 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-800">
                Duration calculations require
                valid start and end dates
                matching the selected plan.
              </p>
            )}
          </Section>

          <Section
            title="Learning performance"
            icon={<BookOpen size={18} />}
          >
            <div className="space-y-5">
              <Progress
                title="Actual learning progress"
                value={
                  student.learningProgress
                }
              />

              <Progress
                title="Task completion"
                value={
                  student.taskProgress
                }
              />

              <Progress
                title="Attendance"
                value={
                  student.attendance
                }
              />

              <Progress
                title="Final project progress"
                value={
                  student.projectProgress
                }
              />
            </div>

            <dl className="mt-5 grid gap-3 sm:grid-cols-3">
              <Detail title="Learning status">
                <Badge
                  value={
                    student.learningStatus
                  }
                />
              </Detail>

              <Detail title="Current learning day">
                {displayNumber(
                  student.learningDay,
                )}
              </Detail>

              <Detail title="Completed learning days">
                {displayNumber(
                  student.completedLearningDays,
                )}
              </Detail>
            </dl>

            <p className="mt-4 text-xs leading-5 text-slate-500">
              Learning progress and elapsed
              calendar duration are separate
              measurements.
            </p>
          </Section>

          <Section
            title="Daily assignment records"
            icon={
              <ClipboardList size={18} />
            }
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                {
                  title: "Assigned",
                  value:
                    student.assignedTasks,
                },
                {
                  title: "Submitted",
                  value:
                    student.submittedTasks,
                },
                {
                  title: "Approved",
                  value:
                    student.approvedTasks,
                },
                {
                  title: "Outstanding",
                  value:
                    outstandingTasks(
                      student,
                    ),
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <p className="text-2xl font-bold text-slate-950">
                    {displayNumber(
                      item.value,
                    )}
                  </p>

                  <p className="mt-2 text-[11px] text-slate-500">
                    {item.title}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-5">
              <PermissionLink
                href="/student-admin/tasks"
                permission="manageInternshipTasks"
                permissions={permissions}
              >
                Manage daily tasks
              </PermissionLink>
            </div>
          </Section>

          <Section
            title="Attendance and weekly assessments"
            icon={
              <ClipboardCheck size={18} />
            }
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail title="Attendance">
                {displayPercent(
                  student.attendance,
                )}
              </Detail>

              <Detail title="Days present">
                {displayNumber(
                  student.attendancePresent,
                )}
              </Detail>

              <Detail title="Days absent">
                {displayNumber(
                  student.attendanceAbsent,
                )}
              </Detail>

              <Detail title="Initial assessment">
                {displayPercent(
                  student.assessmentScore,
                )}
              </Detail>

              <Detail title="Weekly assessment status">
                <Badge
                  value={
                    student.weeklyAssessmentStatus
                  }
                />
              </Detail>

              <Detail title="Weekly assessment score">
                {displayPercent(
                  student.weeklyAssessmentScore,
                )}
              </Detail>

              <Detail title="Saturday assessment status">
                <Badge
                  value={
                    student.saturdayAssessmentStatus
                  }
                />
              </Detail>

              <Detail title="Saturday assessment score">
                {displayPercent(
                  student.saturdayAssessmentScore,
                )}
              </Detail>

              <Detail title="Final assessment score">
                {displayPercent(
                  student.finalAssessmentScore,
                )}
              </Detail>
            </dl>

            <div className="mt-5">
              <PermissionLink
                href="/student-admin/assessments"
                permission="internships"
                permissions={permissions}
              >
                Review assessments
              </PermissionLink>
            </div>
          </Section>

          <Section
            title="Final project"
            icon={
              <BriefcaseBusiness size={18} />
            }
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail title="Project status">
                <Badge
                  value={
                    student.projectStatus
                  }
                />
              </Detail>

              <Detail title="Project completion">
                {displayPercent(
                  student.projectProgress,
                )}
              </Detail>

              <Detail title="Submitted at">
                {dateTimeLabel(
                  student.projectSubmittedAt,
                )}
              </Detail>

              <Detail title="Reviewed at">
                {dateTimeLabel(
                  student.projectReviewedAt,
                )}
              </Detail>

              <Detail title="Reviewed by">
                {student.projectReviewedBy ||
                  "Not available"}
              </Detail>
            </dl>

            <div className="mt-4 rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-bold text-slate-800">
                Project review notes
              </p>

              <p className="mt-2 break-words text-xs leading-6 text-slate-600">
                {student.projectReviewNotes ||
                  "No project review notes available."}
              </p>
            </div>

            <div className="mt-5">
              <PermissionLink
                href="/student-admin/projects"
                permission="manageInternshipProjects"
                permissions={permissions}
              >
                Review final project
              </PermissionLink>
            </div>
          </Section>

          <Section
            title="Main Admin and payment verification"
            icon={<ShieldCheck size={18} />}
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail title="Application">
                <Badge
                  value={
                    student.applicationStatus
                  }
                />
              </Detail>

              <Detail title="Main Admin approval">
                <Badge
                  value={
                    student.adminApprovalStatus
                  }
                />
              </Detail>

              <Detail title="Assessment qualification">
                <Badge
                  value={
                    student.resultStatus
                  }
                />
              </Detail>

              <Detail title="Payment status">
                <Badge
                  value={
                    student.paymentStatus
                  }
                />
              </Detail>

              <Detail title="Recorded payment">
                {money(
                  student.paymentAmount,
                  student.paymentCurrency,
                )}
              </Detail>

              <Detail title="Payment evidence">
                <Badge
                  value={payment.label}
                  tone={payment.tone}
                />
              </Detail>

              <Detail title="Payment verified at">
                {dateTimeLabel(
                  student.paymentVerifiedAt,
                )}
              </Detail>

              <Detail title="Operations approval">
                <Badge
                  value={
                    student.operationsApproval
                  }
                />
              </Detail>

              <Detail title="Operations reviewer">
                {student.operationsApprovedBy ||
                  "Not available"}
              </Detail>

              <Detail title="Operations approved at">
                {dateTimeLabel(
                  student.operationsApprovedAt,
                )}
              </Detail>

              <Detail title="Synchronization">
                <Badge
                  value={
                    student.syncStatus
                  }
                />
              </Detail>
            </dl>

            <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500">
              Payment metadata is displayed
              for monitoring only. The
              authoritative payment ledger
              must validate enrollment
              and payment decisions.
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              <PermissionLink
                href="/student-admin/applications"
                permission="applications"
                permissions={permissions}
              >
                Review applications
              </PermissionLink>

              <PermissionLink
                href="/student-admin/payments"
                permission="payments"
                permissions={permissions}
              >
                Review payments
              </PermissionLink>
            </div>
          </Section>

          <Section
            title="Student dashboard access"
            icon={
              <LockKeyhole size={18} />
            }
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail title="Dashboard status">
                <Badge
                  value={
                    student.dashboardStatus
                  }
                />
              </Detail>

              <Detail title="Access review">
                <Badge
                  value={
                    getDashboardAccess(
                      student,
                      now,
                    )
                  }
                />
              </Detail>

              <Detail title="Dashboard login enabled">
                {displayBoolean(
                  student.dashboardEnabled,
                )}
              </Detail>

              <Detail title="Credentials generated">
                {displayBoolean(
                  student.credentialsGenerated,
                )}
              </Detail>

              <Detail title="Credentials email sent">
                {displayBoolean(
                  student.credentialsEmailSent,
                )}
              </Detail>

              <Detail title="Initial credentials expiry">
                {dateTimeLabel(
                  student.credentialsExpiresAt,
                )}
              </Detail>

              <Detail title="Activated at">
                {dateTimeLabel(
                  student.dashboardActivatedAt,
                )}
              </Detail>

              <Detail title="Last dashboard login">
                {dateTimeLabel(
                  student.dashboardLastLoginAt,
                )}
              </Detail>
            </dl>

            <div className="mt-5">
              <PermissionLink
                href={`/student-admin/students?id=${encodeURIComponent(student.id)}`}
                permission="students"
                permissions={permissions}
              >
                Open student record
              </PermissionLink>
            </div>
          </Section>

          <Section
            title="Internship completion checklist"
            icon={
              <CheckCircle2 size={18} />
            }
          >
            <div className="space-y-3">
              {checks.map((check) => (
                <div
                  key={check.title}
                  className="flex items-start gap-3 rounded-xl border border-slate-200 p-3"
                >
                  <span
                    className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${
                      TONES[
                        check.complete ===
                        true
                          ? "success"
                          : check.complete ===
                              false
                            ? "warning"
                            : "neutral"
                      ]
                    }`}
                  >
                    {check.complete ===
                    true ? (
                      <CheckCircle2
                        size={17}
                      />
                    ) : check.complete ===
                      false ? (
                      <Clock3 size={17} />
                    ) : (
                      <AlertCircle
                        size={17}
                      />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-slate-900">
                      {check.title}
                    </p>

                    <p className="mt-1 break-words text-xs leading-5 text-slate-500">
                      {check.description}
                    </p>
                  </div>

                  <Badge
                    value={
                      check.complete ===
                      true
                        ? "Reported complete"
                        : check.complete ===
                            false
                          ? "Pending"
                          : "Review"
                    }
                    tone={
                      check.complete ===
                      true
                        ? "success"
                        : "warning"
                    }
                  />
                </div>
              ))}
            </div>

            <p className="mt-4 text-xs leading-5 text-slate-500">
              This checklist is informational.
              Internship completion and
              certificate issuance require
              server-side approval.
            </p>
          </Section>

          <Section
            title="Completion and certificate history"
            icon={<Award size={18} />}
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail title="Completion status">
                <Badge
                  value={
                    student.internshipStatus
                  }
                />
              </Detail>

              <Detail title="Completion date">
                {dateTimeLabel(
                  student.completedAt,
                )}
              </Detail>

              <Detail title="Certificate status">
                <Badge
                  value={
                    student.certificateStatus
                  }
                />
              </Detail>

              <Detail title="Certificate ID">
                {student.certificateId ||
                  "Not assigned"}
              </Detail>

              <Detail title="Certificate generated">
                {dateTimeLabel(
                  student.certificateGeneratedAt,
                )}
              </Detail>

              <Detail title="Offer letter">
                <Badge
                  value={
                    student.offerLetterStatus
                  }
                />
              </Detail>

              <Detail title="Record last updated">
                {dateTimeLabel(
                  student.updatedAt,
                )}
              </Detail>
            </dl>

            <div className="mt-5">
              <PermissionLink
                href="/student-admin/certificates"
                permission="certificates"
                permissions={permissions}
              >
                Manage certificates
              </PermissionLink>
            </div>
          </Section>
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-white p-4">
          <span className="inline-flex items-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck
              size={16}
              className="text-blue-600"
            />

            Server-managed records
          </span>

          <button
            type="button"
            onClick={onClose}
            className={BUTTON}
          >
            Close record
          </button>
        </footer>
      </div>
    </dialog>
  );
}

function InternshipTable({
  students,
  now,
  onView,
}: {
  students: Student[];
  now: number;
  onView: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1260px] border-collapse text-left">
        <thead className="border-b border-slate-200 bg-slate-50">
          <tr>
            {[
              "Student",
              "Domain & plan",
              "Timeline",
              "Internship status",
              "Learning progress",
              "Attendance",
              "Final project",
              "Certificate",
              "Details",
            ].map((heading) => (
              <th
                key={heading}
                scope="col"
                className="px-4 py-4 text-[10px] font-bold uppercase tracking-wider text-slate-500"
              >
                {heading}
              </th>
            ))}
          </tr>
        </thead>

        <tbody className="divide-y divide-slate-100">
          {students.map((student) => {
            const period = getPeriod(
              student,
              now,
            );

            const lifecycle =
              getLifecycle(
                student,
                now,
              );

            const indicators =
              getReviewIndicators(
                student,
                now,
              );

            return (
              <tr
                key={student.id}
                className="transition hover:bg-slate-50"
              >
                <td className="max-w-[250px] px-4 py-5 align-top">
                  <StudentIdentity
                    student={student}
                  />
                </td>

                <td className="max-w-[210px] px-4 py-5 align-top">
                  <p className="break-words text-xs font-bold text-slate-900">
                    {student.domain}
                  </p>

                  <p className="mt-2 text-xs font-semibold text-blue-700">
                    {student.planName ||
                      "Not selected"}
                  </p>

                  <p className="mt-1 text-[11px] text-slate-500">
                    {period.duration ===
                    null
                      ? "Duration unavailable"
                      : `${period.duration} days`}
                  </p>

                  <p className="mt-2 text-[11px] text-slate-500">
                    {money(
                      student.paymentAmount,
                      student.paymentCurrency,
                    )}
                  </p>
                </td>

                <td className="px-4 py-5 align-top">
                  <p className="text-[11px] text-slate-500">
                    Start:{" "}
                    {dateLabel(
                      student.startedAt,
                    )}
                  </p>

                  <p className="mt-1 text-[11px] text-slate-500">
                    End:{" "}
                    {dateLabel(
                      student.endsAt,
                    )}
                  </p>

                  <p className="mt-2 text-xs font-semibold text-slate-800">
                    {lifecycle ===
                    "completed"
                      ? `Completed ${dateLabel(student.completedAt)}`
                      : period.remaining ===
                          null
                        ? "Duration unconfirmed"
                        : `${period.remaining} days remaining`}
                  </p>

                  {isExpiringSoon(
                    student,
                    now,
                  ) && (
                    <div className="mt-2">
                      <Badge
                        value="Expiring soon"
                        tone="warning"
                      />
                    </div>
                  )}
                </td>

                <td className="max-w-[180px] px-4 py-5 align-top">
                  <Badge
                    value={lifecycle}
                  />

                  <p className="mt-2 text-[11px] text-slate-500">
                    {getDashboardAccess(
                      student,
                      now,
                    )}
                  </p>

                  {indicators.length >
                    0 && (
                    <p className="mt-2 text-[11px] font-semibold text-amber-700">
                      {
                        indicators.length
                      }{" "}
                      review indicators
                    </p>
                  )}
                </td>

                <td className="w-44 px-4 py-5 align-top">
                  <Progress
                    title="Learning"
                    value={
                      student.learningProgress
                    }
                  />

                  <div className="mt-4">
                    <Progress
                      title="Tasks"
                      value={
                        student.taskProgress
                      }
                    />
                  </div>

                  <p className="mt-3 text-[11px] text-slate-500">
                    Approved:{" "}
                    {displayNumber(
                      student.approvedTasks,
                    )}
                    {" / "}
                    {displayNumber(
                      student.assignedTasks,
                    )}
                  </p>
                </td>

                <td className="px-4 py-5 align-top">
                  <p className="text-sm font-bold text-slate-900">
                    {displayPercent(
                      student.attendance,
                    )}
                  </p>

                  <p className="mt-2 text-[11px] text-slate-500">
                    Saturday assessment:{" "}
                    {displayPercent(
                      student.saturdayAssessmentScore,
                    )}
                  </p>
                </td>

                <td className="px-4 py-5 align-top">
                  <Badge
                    value={
                      student.projectStatus
                    }
                  />

                  <p className="mt-2 text-[11px] text-slate-500">
                    {displayPercent(
                      student.projectProgress,
                    )}
                  </p>
                </td>

                <td className="max-w-[160px] px-4 py-5 align-top">
                  <Badge
                    value={
                      student.certificateStatus
                    }
                  />

                  {student.certificateId && (
                    <p className="mt-2 break-all text-[11px] font-semibold text-blue-700">
                      {
                        student.certificateId
                      }
                    </p>
                  )}
                </td>

                <td className="px-4 py-5 align-top">
                  <button
                    type="button"
                    onClick={() =>
                      onView(student.id)
                    }
                    aria-label={`View internship record for ${student.fullName}`}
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
  );
}

function MobileStudentCard({
  student,
  now,
  onView,
}: {
  student: Student;
  now: number;
  onView: () => void;
}) {
  const period = getPeriod(
    student,
    now,
  );

  const lifecycle = getLifecycle(
    student,
    now,
  );

  return (
    <article className="min-w-0 rounded-2xl border border-slate-200 p-4">
      <StudentIdentity
        student={student}
      />

      <div className="mt-4 flex flex-wrap gap-2">
        <Badge value={lifecycle} />

        <Badge
          value={
            getDashboardAccess(
              student,
              now,
            )
          }
        />
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3">
        <Detail title="Domain">
          {student.domain}
        </Detail>

        <Detail title="Plan">
          {student.planName ||
            "Not selected"}
        </Detail>

        <Detail title="Start date">
          {dateLabel(student.startedAt)}
        </Detail>

        <Detail title="End date">
          {dateLabel(student.endsAt)}
        </Detail>

        <Detail
          title={
            lifecycle === "completed"
              ? "Completed at"
              : "Remaining days"
          }
        >
          {lifecycle === "completed"
            ? dateLabel(
                student.completedAt,
              )
            : displayNumber(
                period.remaining,
              )}
        </Detail>

        <Detail title="Attendance">
          {displayPercent(
            student.attendance,
          )}
        </Detail>

        <Detail title="Project">
          <Badge
            value={
              student.projectStatus
            }
          />
        </Detail>

        <Detail title="Certificate">
          <Badge
            value={
              student.certificateStatus
            }
          />
        </Detail>
      </dl>

      <div className="mt-5 space-y-4">
        <Progress
          title="Learning progress"
          value={
            student.learningProgress
          }
        />

        <Progress
          title="Task completion"
          value={student.taskProgress}
        />
      </div>

      <button
        type="button"
        onClick={onView}
        className={`${BUTTON} mt-5 w-full`}
      >
        <Eye size={15} />

        View internship record
      </button>
    </article>
  );
}

function InternshipCatalog() {
  const [rows, setRows] = useState<UnknownRecord[]>([]);
  const [caps, setCaps] = useState<UnknownRecord>({});
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState("all");
  const [plan, setPlan] = useState("all");
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<UnknownRecord | null>(null);
  const [title, setTitle] = useState("");
  const [domain, setDomain] = useState("");
  const [description, setDescription] = useState("");
  const [capacity, setCapacity] = useState("0");
  const [createPlan, setCreatePlan] = useState("all");
  const mutation = useRef(false);
  const endpoint = "/api/student-admin/internships";
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    let current = true;
    const params = new URLSearchParams({page: String(page), limit: "10", status: filter, planCode: plan});
    void (async () => {
      await Promise.resolve();
      if (!current) return;
      setBusy(true);
      setCaps({});
      setRows([]);
      setError("");
      try {
        const response = await fetch(`${endpoint}?${params}`, {credentials: "same-origin", cache: "no-store", signal: controller.signal});
        const payload = record(await response.json());
        if (!response.ok || payload.success !== true) throw new Error(text(payload.message) || "Catalog unavailable.");
        const data = record(payload.data);
        if (!Array.isArray(data.internships)) throw new Error("Invalid catalog response.");
        if (!current) return;
        setRows(data.internships.filter(isRecord));
        setCaps(record(data.capabilities));
        setTotal(integer(record(data.pagination).total) ?? 0);
      } catch (e) {
        if (current) setError(e instanceof Error ? e.message : "Catalog unavailable.");
      } finally {
        if (current) setBusy(false);
        window.clearTimeout(timeout);
      }
    })();
    return () => { current = false; controller.abort(); window.clearTimeout(timeout); };
  }, [page, filter, plan, revision]);
  const reset = () => { setEditing(null); setTitle(""); setDomain(""); setDescription(""); setCapacity("0"); setCreatePlan("all"); };
  const mutate = async (body: UnknownRecord, method: "POST" | "PATCH") => {
    if (mutation.current || busy) return;
    mutation.current = true;
    setSaving(true);
    setError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const response = await fetch(endpoint, {method, credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
      const payload = record(await response.json());
      if (!response.ok || payload.success !== true) throw new Error(text(payload.message) || "Catalog update failed.");
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update could not be confirmed. Refresh before retrying.");
      setCaps({});
      return;
    } finally {
      window.clearTimeout(timeout);
      mutation.current = false;
      setSaving(false);
    }
    setRevision(v => v + 1);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (caps[editing ? "canUpdateInternships" : "canCreateInternships"] !== true) return;
    const n = Number(capacity);
    if (title.trim().length < 3 || !domain.trim() || !/^\d+$/.test(capacity) || !Number.isSafeInteger(n) || n > 100000000) { setError("Enter a valid title, domain and capacity."); return; }
    const fields = {title: title.trim(), description: description.trim(), maxStudents: n};
    if (editing) {
      if (!text(editing.updatedAt)) return;
      void mutate({...fields, id: text(editing.id), updatedAt: text(editing.updatedAt)}, "PATCH");
    } else void mutate({...fields, domain: domain.trim(), status: "draft", ...(createPlan === "all" ? {createAllPlans: true} : {planCode: createPlan})}, "POST");
  };
  return <section className={`${PANEL} space-y-5 p-5`}>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold">Internship plan catalog</h2><p className="text-sm text-slate-500">Catalog publication does not approve or activate student enrollment.</p></div><button className={BUTTON} disabled={busy || saving} onClick={() => setRevision(v => v + 1)}>Refresh catalog</button></div>
    <div className="grid gap-3 sm:grid-cols-3">{PLAN_CODES.map(code => <div key={code} className="rounded-xl border border-slate-200 p-4"><strong>{PLAN_DETAILS[code].name}</strong><p className="text-sm text-slate-600">{PLAN_DETAILS[code].days} days · ₹{PLAN_DETAILS[code].amount}</p></div>)}</div>
    {(caps.canCreateInternships === true || (editing && caps.canUpdateInternships === true)) && <form onSubmit={submit} className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2"><h3 className="font-semibold sm:col-span-2">{editing ? "Edit internship" : "Create draft internship"}</h3><label>Title<input className={INPUT} required minLength={3} maxLength={200} value={title} onChange={e => setTitle(e.target.value)} /></label><label>Domain<input className={INPUT} required maxLength={150} disabled={!!editing} value={domain} onChange={e => setDomain(e.target.value)} /></label><label>Plan<select className={INPUT} disabled={!!editing} value={createPlan} onChange={e => setCreatePlan(e.target.value)}><option value="all">All three plans</option>{PLAN_CODES.map(code => <option key={code} value={code}>{PLAN_DETAILS[code].name}</option>)}</select></label><label>Capacity (0 = unlimited)<input className={INPUT} type="number" min={0} max={100000000} step={1} required value={capacity} onChange={e => setCapacity(e.target.value)} /></label><label className="sm:col-span-2">Description<textarea className={INPUT} maxLength={5000} value={description} onChange={e => setDescription(e.target.value)} /></label><div className="flex gap-2"><button className={PRIMARY} disabled={busy || saving} type="submit">{saving ? "Saving…" : editing ? "Save changes" : "Create draft"}</button><button type="button" className={BUTTON} onClick={reset} disabled={saving}>Reset</button></div></form>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-2"><label>Status<select className={INPUT} value={filter} disabled={saving} onChange={e => {setFilter(e.target.value); setPage(1);}}>{["all","draft","active","inactive","closed"].map(s => <option key={s}>{s}</option>)}</select></label><label>Plan filter<select className={INPUT} value={plan} disabled={saving} onChange={e => {setPlan(e.target.value); setPage(1);}}><option value="all">All plans</option>{PLAN_CODES.map(code => <option key={code} value={code}>{PLAN_DETAILS[code].name}</option>)}</select></label></div>
    {busy ? <p role="status">Loading catalog…</p> : <div className="space-y-3">{rows.map(row => <article key={text(row.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"><div><h3 className="font-semibold">{text(row.title)}</h3><p className="text-sm text-slate-600">{text(row.domain)} · {text(row.duration)} · {text(row.status)} · {integer(row.enrolledStudents) ?? "—"} enrolled</p><p className="text-xs text-slate-500">{row.applicationOpen === true ? "Applications open" : "Applications unavailable"}{row.reviewRequired === true ? " · Review required" : ""}</p></div><div className="flex flex-wrap gap-2">{caps.canUpdateInternships === true && !!text(row.updatedAt) && text(row.status) !== "closed" && <button className={BUTTON} disabled={saving} onClick={() => {setEditing(row); setTitle(text(row.title)); setDomain(text(row.domain)); setDescription(text(row.description)); setCapacity(String(integer(row.maxStudents) ?? 0)); setCreatePlan(text(row.planCode));}}>Edit</button>}{(["activate", "deactivate", "close"] as const).filter(action => !!text(row.updatedAt) && text(row.status) !== "closed" && (action === "activate" ? caps.canActivateInternships === true && row.planConfigurationValid === true && text(row.status) !== "active" : action === "deactivate" ? caps.canUpdateInternships === true && text(row.status) === "active" : caps.canCloseInternships === true)).map(action => <button key={action} className={BUTTON} disabled={saving} onClick={() => {if (window.confirm(`${action} this catalog record? Existing student enrollment is not changed.`)) void mutate({id: text(row.id), updatedAt: text(row.updatedAt), action, ...(action === "activate" ? {isPublic: true, isSelectable: true} : {})}, "PATCH");}}>{label(action)}</button>)}</div></article>)}{!rows.length && !error && <p>No catalog records found.</p>}</div>}
    <div className="flex items-center justify-between"><button className={BUTTON} disabled={busy || saving || page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button><span className="text-sm">Page {page} · {total} records</span><button className={BUTTON} disabled={busy || saving || page * 10 >= total} onClick={() => setPage(p => p + 1)}>Next</button></div>
  </section>;
}

export default function StudentAdminInternshipsPage() {
  const [snapshot, setSnapshot] =
    useState<Snapshot | null>(null);

  const [failure, setFailure] =
    useState<Failure | null>(null);

  const [searchInput, setSearchInput] =
    useState("");

  const [search, setSearch] =
    useState("");

  const [page, setPage] =
    useState(1);

  const [lifecycle, setLifecycle] =
    useState<LifecycleFilter>("all");

  const [domain, setDomain] =
    useState("all");

  const [planFilter, setPlanFilter] =
    useState<PlanCode | "all">(
      "all",
    );

  const [paymentFilter, setPaymentFilter] =
    useState("all");

  const [expiringOnly, setExpiringOnly] =
    useState(false);

  const [reviewOnly, setReviewOnly] =
    useState(false);

  const [groupByDomain, setGroupByDomain] =
    useState(true);

  const [refreshing, setRefreshing] =
    useState(false);

  const [forbidden, setForbidden] =
    useState(false);

  const [selectedId, setSelectedId] =
    useState<string | null>(null);

  const [exportError, setExportError] =
    useState("");

  const controllerRef =
    useRef<AbortController | null>(
      null,
    );

  const sequenceRef =
    useRef(0);

  const blockedRef =
    useRef(false);

  const cooldownRef =
    useRef(0);

  const serverStatus =
    lifecycle === "active" ||
    lifecycle === "completed"
      ? lifecycle
      : "";

  const query = useMemo(() => {
    const params =
      new URLSearchParams({
        page: String(page),
        limit: String(PAGE_SIZE),
        view: "internships",
      });

    if (search) {
      params.set("search", search);
    }

    if (serverStatus) {
      params.set(
        "internshipStatus",
        serverStatus,
      );
    }

    if (paymentFilter !== "all") {
      params.set(
        "paymentStatus",
        paymentFilter,
      );
    }

    return params.toString();
  }, [
    page,
    search,
    serverStatus,
    paymentFilter,
  ]);

  const load = useCallback(
    async (force = false) => {
      if (blockedRef.current) {
        return;
      }

      if (
        Date.now() <
        cooldownRef.current
      ) {
        setFailure({
          query,
          message:
            "The server request limit has been reached. Retry after the cooldown.",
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
        ++sequenceRef.current;

      const isCurrent = () =>
        sequence ===
        sequenceRef.current;

      let timedOut = false;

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
            credentials:
              "same-origin",
            cache: "no-store",
            signal: controller.signal,
            headers: {
              Accept:
                "application/json",
            },
          },
        );

        if (!isCurrent()) {
          return;
        }

        if (
          response.status === 401 ||
          response.status === 403
        ) {
          blockedRef.current = true;

          setSnapshot(null);
          setSelectedId(null);
          setForbidden(true);

          setFailure({
            query,
            message:
              response.status === 401
                ? "Your administrator session has expired."
                : "Main Admin authorization is required.",
          });

          if (
            response.status === 401
          ) {
            window.location.replace(
              LOGIN_URL,
            );
          }

          return;
        }

        if (
          response.status === 429
        ) {
          const header =
            response.headers.get(
              "Retry-After",
            );

          const seconds =
            header === null
              ? NaN
              : Number(header);

          const retryDate =
            header === null
              ? NaN
              : Date.parse(header);

          const delay =
            Number.isFinite(
              seconds,
            ) &&
            seconds >= 0
              ? seconds * 1000
              : Number.isFinite(
                    retryDate,
                  )
                ? Math.max(
                    1000,
                    retryDate -
                      Date.now(),
                  )
                : 60000;

          cooldownRef.current =
            Date.now() +
            Math.max(1000, delay);

          throw new Error(
            "Too many requests. Retry after the server cooldown.",
          );
        }

        if (!response.ok) {
          throw new Error(
            `Unable to synchronize internship records (${response.status}).`,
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
            "Unexpected internship response format.",
          );
        }

        const payload: unknown =
          await response.json();

        if (!isCurrent()) {
          return;
        }

        if (
          controller.signal.aborted
        ) {
          throw new Error(
            "The request was cancelled.",
          );
        }

        const directory =
          parseDirectory(
            payload,
            page,
          );

        if (
          directory.permissions
            .internships !== true
        ) {
          blockedRef.current = true;

          setSnapshot(null);
          setSelectedId(null);
          setForbidden(true);

          setFailure({
            query,
            message:
              "Your internship management permission has been disabled by Main Admin.",
          });

          return;
        }

        const lastPage = Math.max(
          1,
          Math.min(
            directory.totalPages,
            MAX_PAGE,
          ),
        );

        if (page > lastPage) {
          setPage(lastPage);
          return;
        }

        if (
          directory.page !== page
        ) {
          throw new Error(
            "The server returned an unexpected page.",
          );
        }

        setSnapshot({
          query,
          data: directory,
          receivedAt: Date.now(),
        });

        setSelectedId(
          (current) =>
            current &&
            directory.students.some(
              (student) =>
                student.id === current,
            )
              ? current
              : null,
        );
      } catch (caught: unknown) {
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
            ? "The internship service took too long to respond."
            : caught instanceof Error &&
                caught.name !==
                  "TypeError" &&
                caught.name !==
                  "SyntaxError"
              ? text(
                  caught.message,
                  "Synchronization failed.",
                )
              : "Unable to connect to the internship service.",
        });
      } finally {
        window.clearTimeout(timeout);

        if (isCurrent()) {
          controllerRef.current =
            null;

          setRefreshing(false);
        }
      }
    },
    [query, page],
  );

  useEffect(() => {
    const timer =
      window.setTimeout(() => {
        void load(true);
      }, 0);

    return () => {
      window.clearTimeout(timer);

      sequenceRef.current += 1;

      controllerRef.current?.abort();

      controllerRef.current =
        null;
    };
  }, [load]);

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
        void load();
      }
    };

    const timer =
      window.setInterval(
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
  }, [load, forbidden]);

  const currentSnapshot =
    snapshot?.query === query &&
    !forbidden
      ? snapshot
      : null;

  const data =
    currentSnapshot?.data ?? null;

  const now =
    currentSnapshot?.receivedAt ??
    0;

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

  const stale =
    Boolean(error || !data);

  const permissions =
    data?.permissions ?? {};

  const students = useMemo(
    () => data?.students ?? [],
    [data],
  );

  const totalPages = Math.min(
    data?.totalPages ?? 0,
    MAX_PAGE,
  );

  const domains = useMemo(
    () =>
      summarizeDomains(
        students,
        now,
      ),
    [students, now],
  );

  const metrics = useMemo(() => {
    const active = students.filter(
      (student) =>
        getLifecycle(
          student,
          now,
        ) === "active",
    );

    return {
      active: active.length,
      upcoming: students.filter(
        (student) =>
          getLifecycle(
            student,
            now,
          ) === "upcoming",
      ).length,
      completed: students.filter(
        (student) =>
          getLifecycle(
            student,
            now,
          ) === "completed",
      ).length,
      expired: students.filter(
        (student) =>
          getLifecycle(
            student,
            now,
          ) === "expired",
      ).length,
      activeDomains: new Set(
        active
          .filter(
            (student) =>
              domainKey(
                student.domain,
              ) !== "unassigned",
          )
          .map(
            (student) =>
              domainKey(
                student.domain,
              ),
          ),
      ).size,
      expiringSoon: active.filter(
        (student) =>
          isExpiringSoon(
            student,
            now,
          ),
      ).length,
      review: students.filter(
        (student) =>
          getReviewIndicators(
            student,
            now,
          ).length > 0,
      ).length,
    };
  }, [students, now]);

  const filteredStudents =
    useMemo(() => {
      return students
        .filter((student) => {
          if (
            domain !== "all" &&
            domainKey(
              student.domain,
            ) !== domain
          ) {
            return false;
          }

          if (
            planFilter !== "all" &&
            student.planCode !==
              planFilter
          ) {
            return false;
          }

          const currentLifecycle =
            getLifecycle(
              student,
              now,
            );

          if (
            lifecycle !== "all" &&
            lifecycle !== "review" &&
            currentLifecycle !==
              lifecycle
          ) {
            return false;
          }

          if (
            (
              reviewOnly ||
              lifecycle === "review"
            ) &&
            getReviewIndicators(
              student,
              now,
            ).length === 0
          ) {
            return false;
          }

          if (
            expiringOnly &&
            !isExpiringSoon(
              student,
              now,
            )
          ) {
            return false;
          }

          return true;
        })
        .sort((first, second) => {
          if (
            lifecycle ===
            "completed"
          ) {
            return (
              (
                timestamp(
                  second.completedAt,
                ) ?? 0
              ) -
              (
                timestamp(
                  first.completedAt,
                ) ?? 0
              )
            );
          }

          return (
            (
              timestamp(
                first.endsAt,
              ) ??
              Number.MAX_SAFE_INTEGER
            ) -
            (
              timestamp(
                second.endsAt,
              ) ??
              Number.MAX_SAFE_INTEGER
            ) ||
            first.fullName.localeCompare(
              second.fullName,
            )
          );
        });
    }, [
      students,
      domain,
      planFilter,
      lifecycle,
      reviewOnly,
      expiringOnly,
      now,
    ]);

  const visibleDomains = useMemo(
    () =>
      summarizeDomains(
        filteredStudents,
        now,
      ),
    [filteredStudents, now],
  );

  const selectedStudent =
    students.find(
      (student) =>
        student.id === selectedId,
    ) ?? null;

  const lastUpdated =
    data?.generatedAt ??
    (
      currentSnapshot
        ? new Date(
            currentSnapshot.receivedAt,
          ).toISOString()
        : null
    );

  const hasFilters =
    Boolean(search) ||
    lifecycle !== "all" ||
    domain !== "all" ||
    planFilter !== "all" ||
    paymentFilter !== "all" ||
    expiringOnly ||
    reviewOnly;

  function submitSearch(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const nextSearch = text(
      searchInput,
      "",
      120,
    ).replace(/\s+/g, " ");

    setDomain("all");
    setSelectedId(null);
    setExportError("");

    if (
      nextSearch === search &&
      page === 1
    ) {
      void load(true);
      return;
    }

    setSearch(nextSearch);
    setPage(1);
  }

  function selectLifecycle(
    next: LifecycleFilter,
  ) {
    setLifecycle(next);
    setDomain("all");
    setExpiringOnly(false);
    setReviewOnly(false);
    setSelectedId(null);
    setPage(1);
  }

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setLifecycle("all");
    setDomain("all");
    setPlanFilter("all");
    setPaymentFilter("all");
    setExpiringOnly(false);
    setReviewOnly(false);
    setSelectedId(null);
    setExportError("");
    setPage(1);
  }

  function changePage(
    nextPage: number,
  ) {
    if (
      busy ||
      !Number.isSafeInteger(
        nextPage,
      ) ||
      nextPage < 1 ||
      nextPage > totalPages
    ) {
      return;
    }

    setSelectedId(null);
    setDomain("all");
    setPage(nextPage);
  }

  function downloadRecords() {
    if (
      busy ||
      stale ||
      forbidden ||
      !filteredStudents.length
    ) {
      return;
    }

    try {
      exportRecords(
        filteredStudents,
        now,
        page,
      );

      setExportError("");
    } catch {
      setExportError(
        "The internship export could not be generated.",
      );
    }
  }

  if (forbidden) {
    return (
      <main className="mx-auto flex min-h-[65vh] max-w-lg items-center justify-center p-5">
        <section
          className={`${PANEL} w-full p-8 text-center`}
        >
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-rose-50 text-rose-600">
            <LockKeyhole size={28} />
          </span>

          <h1 className="mt-5 text-xl font-bold text-slate-950">
            Internship access restricted
          </h1>

          <p className="mt-3 text-sm leading-6 text-slate-500">
            {failure?.message ||
              "Main Admin authorization is required."}
          </p>

          <Link
            href="/student-admin/dashboard"
            className={`${PRIMARY} mt-6 w-full`}
          >
            Return to dashboard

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
      <InternshipCatalog />
      <header className="flex flex-col justify-between gap-4 xl:flex-row xl:items-center">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-blue-600">
            <ShieldCheck size={15} />

            CyberNet Technology /
            Student Operations
          </div>

          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Internship Management
          </h1>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            Domain-wise internship
            management, student performance
            and completion history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge
            value={
              error
                ? "Sync unavailable"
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
            disabled={refreshing}
            onClick={() =>
              void load(true)
            }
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
            disabled={
              busy ||
              stale ||
              !filteredStudents.length
            }
            onClick={downloadRecords}
            className={PRIMARY}
          >
            <ArrowDownToLine size={16} />

            Export visible records
          </button>
        </div>
      </header>

      {(error || exportError) && (
        <section
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              size={20}
              className="shrink-0 text-amber-700"
            />

            <div>
              <p className="text-sm font-bold text-amber-950">
                {error
                  ? "Synchronization unavailable"
                  : "Export unavailable"}
              </p>

              <p className="mt-1 text-xs leading-5 text-amber-800">
                {error || exportError}
              </p>

              {error && data && (
                <p className="mt-2 text-xs text-amber-700">
                  Previously loaded records
                  may be outdated. Export
                  is temporarily disabled.
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() =>
              void load(true)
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
          className="pointer-events-none absolute -right-24 -top-32 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl"
        />

        <div className="relative grid items-center gap-6 xl:grid-cols-[1fr_360px]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-blue-200">
              <BriefcaseBusiness
                size={16}
              />

              Internship Operations Center
            </span>

            <h2 className="mt-5 text-2xl font-bold tracking-tight sm:text-3xl">
              Manage. Monitor. Develop.
            </h2>

            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-400">
              Monitor active internship
              domains, individual student
              learning performance, daily
              assignments, attendance,
              weekly assessments and final
              project completion.
            </p>

            <div className="mt-6 flex flex-wrap gap-2">
              {permissions.manageInternshipTasks ===
                true && (
                <Link
                  href="/student-admin/tasks"
                  className={PRIMARY}
                >
                  <ClipboardList
                    size={16}
                  />

                  Manage daily tasks

                  <ArrowRight size={14} />
                </Link>
              )}

              {permissions.manageInternshipProjects ===
                true && (
                <Link
                  href="/student-admin/projects"
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10"
                >
                  <BriefcaseBusiness
                    size={16}
                  />

                  Project reviews
                </Link>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                Directory synchronization
              </p>

              <Activity
                size={18}
                className="text-blue-300"
              />
            </div>

            <p className="mt-4 text-4xl font-bold tracking-tight">
              {displayNumber(
                data?.total ?? null,
              )}
            </p>

            <p className="mt-2 text-xs text-slate-400">
              Records matching server filters
            </p>

            <div className="mt-5 space-y-3 border-t border-white/10 pt-4 text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">
                  Current page
                </span>

                <span className="font-semibold">
                  {page} /{" "}
                  {Math.max(
                    1,
                    totalPages,
                  )}
                </span>
              </div>

              <div className="flex justify-between gap-3">
                <span className="text-slate-400">
                  Records loaded
                </span>

                <span className="font-semibold">
                  {data
                    ? students.length
                    : "—"}
                </span>
              </div>

              <div className="flex justify-between gap-3">
                <span className="text-slate-400">
                  Auto refresh
                </span>

                <span className="font-semibold">
                  30 seconds
                </span>
              </div>
            </div>

            <p className="mt-4 text-[11px] leading-5 text-slate-400">
              Last synchronized:{" "}
              {dateTimeLabel(
                lastUpdated,
              )}
            </p>
          </div>
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-950">
              Internship overview
            </h2>

            <p className="mt-1 text-xs text-slate-500">
              Operational indicators for
              records loaded on this page.
            </p>
          </div>

          <span className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-500">
            Current page statistics
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric
            title="Active internships"
            value={
              data
                ? metrics.active
                : null
            }
            icon={
              <Activity size={22} />
            }
            tone="success"
            description="Currently reported active enrollments."
          />

          <Metric
            title="Upcoming internships"
            value={
              data
                ? metrics.upcoming
                : null
            }
            icon={
              <CalendarDays size={22} />
            }
            description="Approved or scheduled internship records."
          />

          <Metric
            title="Completed internships"
            value={
              data
                ? metrics.completed
                : null
            }
            icon={
              <GraduationCap size={22} />
            }
            tone="success"
            description="Server-reported internship completions."
          />

          <Metric
            title="Expired internships"
            value={
              data
                ? metrics.expired
                : null
            }
            icon={
              <Clock3 size={22} />
            }
            tone="danger"
            description="Reported expired or elapsed valid internship periods."
          />

          <Metric
            title="Active domains"
            value={
              data
                ? metrics.activeDomains
                : null
            }
            icon={
              <Layers3 size={22} />
            }
            description="Assigned domains with active students."
          />

          <Metric
            title="Expiring within 7 days"
            value={
              data
                ? metrics.expiringSoon
                : null
            }
            icon={
              <CalendarDays size={22} />
            }
            tone="warning"
            description="Active students approaching their recorded end date."
          />

          <Metric
            title="Requires review"
            value={
              data
                ? metrics.review
                : null
            }
            icon={
              <AlertCircle size={22} />
            }
            tone="warning"
            description="Records with advisory review indicators."
          />

          <Metric
            title="Matching records"
            value={
              data?.total ?? null
            }
            icon={<Users size={22} />}
            description="Total matching the current server-side filters."
          />
        </div>
      </section>

      <section
        className={`${PANEL} p-5 sm:p-6`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-950">
              Internship plans
            </h2>

            <p className="mt-1 text-xs text-slate-500">
              Read-only reference catalog.
              Program ownership remains with
              Main Admin.
            </p>
          </div>

          <span className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700">
            <ShieldCheck size={16} />

            Main Admin controlled
          </span>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-3">
          {PLAN_CODES.map((code) => {
            const plan =
              PLAN_DETAILS[code];

            const matching =
              students.filter(
                (student) =>
                  student.planCode ===
                  code,
              );

            return (
              <button
                key={code}
                type="button"
                aria-pressed={
                  planFilter === code
                }
                onClick={() =>
                  setPlanFilter(
                    planFilter ===
                    code
                      ? "all"
                      : code,
                  )
                }
                className={`rounded-2xl border p-5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  planFilter === code
                    ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500"
                    : "border-slate-200 bg-white hover:border-blue-300"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-100 text-blue-700">
                    <GraduationCap
                      size={23}
                    />
                  </span>

                  <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[10px] font-bold text-slate-600">
                    {plan.days} Days
                  </span>
                </div>

                <h3 className="mt-4 text-lg font-bold text-slate-950">
                  {plan.name}
                </h3>

                <p className="mt-2 text-3xl font-bold tracking-tight text-blue-700">
                  {money(plan.amount)}
                </p>

                <div className="mt-5 flex items-center justify-between border-t border-slate-200 pt-4">
                  <span className="text-xs text-slate-500">
                    Enrollments on page
                  </span>

                  <span className="text-sm font-bold text-slate-900">
                    {data
                      ? matching.length
                      : "—"}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-950">
              Domain-wise internships
            </h2>

            <p className="mt-1 text-xs leading-5 text-slate-500">
              Domains and performance derived
              from the currently loaded
              enrollment records.
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              setDomain("all")
            }
            disabled={
              domain === "all"
            }
            className={BUTTON}
          >
            All domains

            <Layers3 size={15} />
          </button>
        </div>

        {loading ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({
              length: 3,
            }).map((_, index) => (
              <div
                key={index}
                className={`${PANEL} h-72 animate-pulse bg-slate-100`}
              />
            ))}
          </div>
        ) : domains.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {domains.map((item) => (
              <DomainCard
                key={item.key}
                domain={item}
                selected={
                  domain === item.key
                }
                onSelect={() =>
                  setDomain(
                    domain ===
                    item.key
                      ? "all"
                      : item.key,
                  )
                }
              />
            ))}
          </div>
        ) : (
          <div
            className={`${PANEL} p-8 text-center`}
          >
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-500">
              <Layers3 size={25} />
            </span>

            <p className="mt-4 text-sm font-semibold text-slate-800">
              {error
                ? "Domain information unavailable"
                : "No internship domains on this page"}
            </p>

            <p className="mt-2 text-xs text-slate-500">
              Domain records will appear
              when matching student
              enrollment data is available.
            </p>
          </div>
        )}
      </section>

      <section
        className={`${PANEL} overflow-hidden`}
      >
        <header className="border-b border-slate-200 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold tracking-tight text-slate-950">
                  Internship student records
                </h2>

                <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-bold text-blue-700">
                  {filteredStudents.length} visible
                </span>
              </div>

              <p className="mt-2 text-xs leading-5 text-slate-500">
                Review active enrollments,
                progress, completed internships
                and historical records.
              </p>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-600">
              <input
                type="checkbox"
                checked={
                  groupByDomain
                }
                onChange={(event) =>
                  setGroupByDomain(
                    event.target
                      .checked,
                  )
                }
                className="h-4 w-4 accent-blue-600"
              />

              Group by domain
            </label>
          </div>

          <form
            onSubmit={submitSearch}
            className="mt-5 flex flex-col gap-2 sm:flex-row"
          >
            <div className="relative min-w-0 flex-1">
              <Search
                size={17}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />

              <input
                value={searchInput}
                onChange={(event) =>
                  setSearchInput(
                    event.target
                      .value,
                  )
                }
                maxLength={120}
                aria-label="Search internship students"
                placeholder="Search student name, email or student ID..."
                className={`${INPUT} pl-10 pr-10`}
              />

              {searchInput && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchInput("");
                    setSearch("");
                    setDomain("all");
                    setPage(1);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-800"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <button
              type="submit"
              className={PRIMARY}
            >
              <Search size={15} />

              Search records
            </button>
          </form>

          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <label className="space-y-2">
              <span className="block text-xs font-semibold text-slate-600">
                Internship domain
              </span>

              <select
                value={
                  domain === "all" ||
                  domains.some(
                    (item) =>
                      item.key ===
                      domain,
                  )
                    ? domain
                    : "all"
                }
                onChange={(event) =>
                  setDomain(
                    event.target
                      .value,
                  )
                }
                className={INPUT}
              >
                <option value="all">
                  All loaded domains
                </option>

                {domains.map(
                  (item) => (
                    <option
                      key={item.key}
                      value={item.key}
                    >
                      {item.name}
                    </option>
                  ),
                )}
              </select>
            </label>

            <label className="space-y-2">
              <span className="block text-xs font-semibold text-slate-600">
                Internship plan
              </span>

              <select
                value={planFilter}
                onChange={(event) => {
                  const value =
                    event.target.value;

                  if (value === "all") {
                    setPlanFilter(
                      "all",
                    );
                    return;
                  }

                  const code =
                    planCode(value);

                  if (code) {
                    setPlanFilter(
                      code,
                    );
                  }
                }}
                className={INPUT}
              >
                <option value="all">
                  All plans
                </option>

                {PLAN_CODES.map(
                  (code) => (
                    <option
                      key={code}
                      value={code}
                    >
                      {PLAN_DETAILS[code].name}
                      {" — "}
                      {PLAN_DETAILS[code].days}
                      {" days"}
                    </option>
                  ),
                )}
              </select>
            </label>

            <label className="space-y-2">
              <span className="block text-xs font-semibold text-slate-600">
                Payment status
              </span>

              <select
                value={
                  paymentFilter
                }
                onChange={(event) => {
                  const value =
                    event.target.value;

                  if (
                    ![
                      "all",
                      "paid",
                      "pending",
                      "failed",
                      "refunded",
                    ].includes(value)
                  ) {
                    return;
                  }

                  setPaymentFilter(
                    value,
                  );

                  setDomain("all");
                  setSelectedId(null);
                  setPage(1);
                }}
                className={INPUT}
              >
                <option value="all">
                  All payments
                </option>

                <option value="paid">
                  Paid
                </option>

                <option value="pending">
                  Pending
                </option>

                <option value="failed">
                  Failed
                </option>

                <option value="refunded">
                  Refunded
                </option>
              </select>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600">
              <input
                type="checkbox"
                checked={
                  expiringOnly
                }
                onChange={(event) =>
                  setExpiringOnly(
                    event.target
                      .checked,
                  )
                }
                className="h-4 w-4 accent-blue-600"
              />

              Expiring within 7 days
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600">
              <input
                type="checkbox"
                checked={reviewOnly}
                onChange={(event) =>
                  setReviewOnly(
                    event.target
                      .checked,
                  )
                }
                className="h-4 w-4 accent-blue-600"
              />

              Requires review
            </label>

            {hasFilters && (
              <button
                type="button"
                onClick={
                  clearFilters
                }
                className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700 hover:text-blue-900"
              >
                <X size={14} />

                Clear filters
              </button>
            )}
          </div>
        </header>

        <div
          aria-label="Internship lifecycle filters"
          className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-5 py-4"
        >
          {TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              aria-pressed={
                lifecycle ===
                tab.value
              }
              onClick={() =>
                selectLifecycle(
                  tab.value,
                )
              }
              className={`rounded-xl px-3 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                lifecycle ===
                tab.value
                  ? "bg-blue-600 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
          <p className="text-[11px] leading-5 text-slate-500">
            Search, payment, and the
            reported Active and Completed
            status filters query the server.
            Domain, plan, monitoring lifecycle
            and review filters apply to the
            records loaded on the current
            page.
          </p>
        </div>

        {loading ? (
          <div className="space-y-3 p-5">
            {Array.from({
              length: 5,
            }).map((_, index) => (
              <div
                key={index}
                className="h-20 animate-pulse rounded-xl bg-slate-100"
              />
            ))}
          </div>
        ) : filteredStudents.length ? (
          groupByDomain ? (
            <div className="divide-y divide-slate-200">
              {visibleDomains.map(
                (item) => (
                  <section
                    key={item.key}
                  >
                    <header className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-5 py-4">
                      <div className="flex items-center gap-3">
                        <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-100 text-blue-700">
                          <Code2
                            size={20}
                          />
                        </span>

                        <div>
                          <h3 className="text-sm font-bold text-slate-950">
                            {
                              item.name
                            }
                          </h3>

                          <p className="mt-1 text-[11px] text-slate-500">
                            {
                              item.students
                                .length
                            }{" "}
                            visible students
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Badge
                          value={`${item.active} active`}
                          tone="blue"
                        />

                        <Badge
                          value={`${item.completed} completed`}
                          tone="success"
                        />

                        {item.expired >
                          0 && (
                          <Badge
                            value={`${item.expired} expired`}
                            tone="danger"
                          />
                        )}
                      </div>
                    </header>

                    <div className="hidden lg:block">
                      <InternshipTable
                        students={
                          item.students
                        }
                        now={now}
                        onView={
                          setSelectedId
                        }
                      />
                    </div>

                    <div className="grid gap-3 p-4 sm:grid-cols-2 lg:hidden">
                      {item.students.map(
                        (student) => (
                          <MobileStudentCard
                            key={
                              student.id
                            }
                            student={
                              student
                            }
                            now={now}
                            onView={() =>
                              setSelectedId(
                                student.id,
                              )
                            }
                          />
                        ),
                      )}
                    </div>
                  </section>
                ),
              )}
            </div>
          ) : (
            <>
              <div className="hidden lg:block">
                <InternshipTable
                  students={
                    filteredStudents
                  }
                  now={now}
                  onView={
                    setSelectedId
                  }
                />
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-2 lg:hidden">
                {filteredStudents.map(
                  (student) => (
                    <MobileStudentCard
                      key={student.id}
                      student={student}
                      now={now}
                      onView={() =>
                        setSelectedId(
                          student.id,
                        )
                      }
                    />
                  ),
                )}
              </div>
            </>
          )
        ) : (
          <div className="px-6 py-16 text-center">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-slate-100 text-slate-500">
              <GraduationCap size={30} />
            </span>

            <h3 className="mt-5 text-base font-bold text-slate-950">
              {error
                ? "Internship records unavailable"
                : "No matching internship records"}
            </h3>

            <p className="mx-auto mt-2 max-w-md text-xs leading-6 text-slate-500">
              {error
                ? "Refresh the directory to retrieve authorized student records."
                : "No records on the current page match your selected filters. Try another page or clear the filters."}
            </p>

            <button
              type="button"
              onClick={
                error
                  ? () =>
                      void load(true)
                  : clearFilters
              }
              className={`${PRIMARY} mt-5`}
            >
              {error
                ? "Retry synchronization"
                : "Clear filters"}
            </button>
          </div>
        )}

        <footer className="flex flex-col gap-3 border-t border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-medium text-slate-700">
              {filteredStudents.length} visible
              of {students.length} loaded
              records
            </p>

            <p className="mt-1 text-[11px] text-slate-500">
              Server matching records:{" "}
              {displayNumber(
                data?.total ?? null,
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={
                busy || page <= 1
              }
              onClick={() =>
                changePage(page - 1)
              }
              className={BUTTON}
            >
              <ArrowLeft size={14} />

              Previous
            </button>

            <span className="min-w-24 text-center text-xs font-semibold text-slate-600">
              Page {page} of{" "}
              {Math.max(
                1,
                totalPages,
              )}
            </span>

            <button
              type="button"
              disabled={
                busy ||
                page >= totalPages
              }
              onClick={() =>
                changePage(page + 1)
              }
              className={BUTTON}
            >
              Next

              <ArrowRight size={14} />
            </button>
          </div>
        </footer>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <article
          className={`${PANEL} p-5 sm:p-6`}
        >
          <div className="flex items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
              <Award size={24} />
            </span>

            <div>
              <h2 className="text-base font-bold text-slate-950">
                Completed internship records
              </h2>

              <p className="mt-2 text-xs leading-6 text-slate-500">
                Review reported completed
                internships, final projects,
                performance history and
                certificate eligibility.
              </p>
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-3xl font-bold text-emerald-700">
              {displayNumber(
                data
                  ? metrics.completed
                  : null,
              )}
            </p>

            <p className="mt-2 text-xs text-slate-500">
              Completed records on this page
            </p>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                selectLifecycle(
                  "completed",
                )
              }
              className={PRIMARY}
            >
              View completed internships

              <ArrowRight size={15} />
            </button>

            <PermissionLink
              href="/student-admin/certificates"
              permission="certificates"
              permissions={permissions}
            >
              Certificates
            </PermissionLink>
          </div>
        </article>

        <article
          className={`${PANEL} p-5 sm:p-6`}
        >
          <div className="flex items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-700">
              <Clock3 size={24} />
            </span>

            <div>
              <h2 className="text-base font-bold text-slate-950">
                Internship expiry monitoring
              </h2>

              <p className="mt-2 text-xs leading-6 text-slate-500">
                Identify students approaching
                their internship end date
                and review incomplete
                operational requirements.
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-amber-50 p-4">
              <p className="text-2xl font-bold text-amber-800">
                {displayNumber(
                  data
                    ? metrics.expiringSoon
                    : null,
                )}
              </p>

              <p className="mt-2 text-xs text-amber-700">
                Expiring soon
              </p>
            </div>

            <div className="rounded-xl bg-rose-50 p-4">
              <p className="text-2xl font-bold text-rose-700">
                {displayNumber(
                  data
                    ? metrics.expired
                    : null,
                )}
              </p>

              <p className="mt-2 text-xs text-rose-700">
                Expired
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setLifecycle("all");
                setDomain("all");
                setReviewOnly(false);
                setExpiringOnly(true);
                setPage(1);
              }}
              className={BUTTON}
            >
              View expiring students
            </button>

            <button
              type="button"
              onClick={() =>
                selectLifecycle(
                  "expired",
                )
              }
              className={BUTTON}
            >
              Expired records

              <ArrowRight size={14} />
            </button>
          </div>
        </article>
      </section>

      <section
        className={`${PANEL} p-5 sm:p-6`}
      >
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-600">
            <ShieldCheck size={23} />
          </span>

          <div>
            <h2 className="text-base font-bold text-slate-950">
              Internship delivery workflow
            </h2>

            <p className="mt-1 text-xs text-slate-500">
              Authorized server-managed
              enrollment and learning stages.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              title: "Verified enrollment",
              icon: CreditCard,
              description:
                "Main Admin approval, assessment qualification and verified plan payment.",
            },
            {
              title: "Dashboard activation",
              icon: LockKeyhole,
              description:
                "Operations approval, permanent Intern ID and authorized dashboard access.",
            },
            {
              title: "Internship delivery",
              icon: BookOpen,
              description:
                "Daily learning, assignments, attendance, weekly assessments and final projects.",
            },
            {
              title: "Successful completion",
              icon: GraduationCap,
              description:
                "Server-approved completion, certificate eligibility and retained enrollment records.",
            },
          ].map((step, index) => {
            const Icon = step.icon;

            return (
              <article
                key={step.title}
                className="rounded-xl border border-slate-200 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-600">
                    <Icon size={20} />
                  </span>

                  <span className="text-[10px] font-bold tracking-widest text-slate-400">
                    STEP{" "}
                    {String(
                      index + 1,
                    ).padStart(2, "0")}
                  </span>
                </div>

                <h3 className="mt-4 text-sm font-bold text-slate-950">
                  {step.title}
                </h3>

                <p className="mt-2 text-xs leading-6 text-slate-500">
                  {step.description}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      <section
        className={`${PANEL} p-5`}
      >
        <h2 className="text-sm font-bold text-slate-950">
          Operations shortcuts
        </h2>

        <div className="mt-4 flex flex-wrap gap-2">
          <PermissionLink
            href="/student-admin/students"
            permission="students"
            permissions={permissions}
          >
            Student records
          </PermissionLink>

          <PermissionLink
            href="/student-admin/applications"
            permission="applications"
            permissions={permissions}
          >
            Applications
          </PermissionLink>

          <PermissionLink
            href="/student-admin/payments"
            permission="payments"
            permissions={permissions}
          >
            Payments
          </PermissionLink>

          <PermissionLink
            href="/student-admin/tasks"
            permission="manageInternshipTasks"
            permissions={permissions}
          >
            Daily tasks
          </PermissionLink>

          <PermissionLink
            href="/student-admin/assessments"
            permission="internships"
            permissions={permissions}
          >
            Assessments
          </PermissionLink>

          <PermissionLink
            href="/student-admin/projects"
            permission="manageInternshipProjects"
            permissions={permissions}
          >
            Projects
          </PermissionLink>

          <PermissionLink
            href="/student-admin/certificates"
            permission="certificates"
            permissions={permissions}
          >
            Certificates
          </PermissionLink>
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-5 text-xs text-slate-500">
        <span>
          CyberNet Technology · Internship
          Operations Center
        </span>

        <span className="inline-flex items-center gap-2">
          <ShieldCheck
            size={15}
            className="text-blue-600"
          />

          Main Admin controlled ·
          Server-managed records
        </span>
      </footer>

      {selectedStudent && (
        <InternshipProfile
          key={selectedStudent.id}
          student={selectedStudent}
          now={now}
          permissions={permissions}
          stale={stale}
          onClose={() =>
            setSelectedId(null)
          }
        />
      )}
    </main>
  );
}