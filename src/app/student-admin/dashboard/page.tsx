"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Award,
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  CreditCard,
  FileText,
  GraduationCap,
  Layers3,
  LockKeyhole,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
type RecordData = Record<string, unknown>;
type PlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";
type Plan = {
  code: PlanCode;
  name: string;
  months: number;
  days: number;
  amount: number;
  icon: LucideIcon;
};
type Student = {
  id: string;
  studentId: string;
  applicantId: string;
  applicationId: string;
  dashboardStudentId: string;
  fullName: string;
  email: string;
  domain: string;
  applicationStatus: string;
  adminApprovalStatus: string;
  assessmentStatus: string;
  resultStatus: string;
  paymentStatus: string;
  operationsStatus: string;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
  planCode: PlanCode | null;
  durationDays: number | null;
  amount: number | null;
  currency: string;
  paymentVerifiedAt: string | null;
  paymentVerificationSource: string;
  reconciliationRequired: boolean;
  refundAmount: number;
  refundRecorded: boolean;
  paymentConsistent: boolean;
  accessConsistent: boolean;
  workflowStage: string;
  endsAt: string | null;
  remainingDays: number | null;
  deadlines: RecordData;
  progress: number | null;
  attendance: number | null;
  certificateStatus: string;
  createdAt: string | null;
};
type Statistics = {
  completedStudents: number | null;
  expiredStudents: number | null;
  totalStudents: number | null;
  activeStudents: number | null;
  pendingApplications: number | null;
  pendingOperationsApprovals: number | null;
  failedStudents: number | null;
  paidEnrollments: number | null;
  pendingPayments: number | null;
};
type DashboardData = {
  stats: Statistics;
  planCounts: RecordData;
  moduleCounts: RecordData;
  moduleRestricted: string[];
  moduleUnavailable: string[];
  mainAdminApproved: boolean;
  permissionsVersion: number;
  expiresAt: string;
  viewerId: string;
  statisticsComplete: boolean;
  students: Student[];
  total: number;
  totalPages: number;
  generatedAt: string | null;
  permissions: RecordData;
  policyConflict: boolean;
  liveProgressAvailable: boolean;
  certificatePolicy: RecordData;
  catalogStatus: "verified" | "unavailable" | "mismatch";
};
type Snapshot = {
  key: string;
  data: DashboardData;
  receivedAt: string;
};
type Failure = {
  key: string;
  message: string;
};
type Module = {
  title: string;
  description: string;
  href: string;
  permission: string;
  icon: LucideIcon;
  color: string;
};
const API_URL = "/api/student-admin/dashboard";
const LOGIN_URL =
  "/login?next=%2Fstudent-admin%2Fdashboard";
const PAGE_SIZE = 10;
const REFRESH_INTERVAL = 30_000;
const REQUEST_TIMEOUT = 25_000;
const MAX_SNAPSHOT_AGE = 90_000;
const SEARCH_LIMIT = 120;
const PANEL =
  "rounded-2xl border border-slate-200 bg-white shadow-sm";
const BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40";
const PRIMARY =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40";
const PLANS: readonly Plan[] = [
  {
    code: "ONE_MONTH",
    name: "1 Month Internship",
    months: 1,
    days: 30,
    amount: 499,
    icon: BookOpen,
  },
  {
    code: "THREE_MONTHS",
    name: "3 Months Internship",
    months: 3,
    days: 90,
    amount: 999,
    icon: Layers3,
  },
  {
    code: "SIX_MONTHS",
    name: "6 Months Internship",
    months: 6,
    days: 180,
    amount: 1699,
    icon: GraduationCap,
  },
];
const FLOW_LIMITS = {
  selectionHours: 72,
  checkoutMinutes: 10,
  credentialsDays: 3,
} as const;
const EMPTY_STATS: Statistics = {
  completedStudents: null,
  expiredStudents: null,
  totalStudents: null,
  activeStudents: null,
  pendingApplications: null,
  pendingOperationsApprovals: null,
  failedStudents: null,
  paidEnrollments: null,
  pendingPayments: null,
};
const MODULES: Module[] = [
  {
    title: "Student directory",
    description: "Student profiles, enrollment records and access.",
    href: "/student-admin/students",
    permission: "students",
    icon: Users,
    color: "bg-blue-50 text-blue-700",
  },
  {
    title: "Internship applications",
    description: "Verified payment review and student onboarding.",
    href: "/student-admin/applications",
    permission: "applications",
    icon: UserCheck,
    color: "bg-amber-50 text-amber-700",
  },
  {
    title: "Internship programs",
    description: "Internship plans and enrollment lifecycle.",
    href: "/student-admin/internships",
    permission: "internships",
    icon: GraduationCap,
    color: "bg-indigo-50 text-indigo-700",
  },
  {
    title: "Payment records",
    description: "Transactions, receipts and payment reconciliation.",
    href: "/student-admin/payments",
    permission: "payments",
    icon: CreditCard,
    color: "bg-emerald-50 text-emerald-700",
  },
  {
    title: "Daily tasks",
    description: "Assignments, submissions and learning progress.",
    href: "/student-admin/tasks",
    permission: "manageInternshipTasks",
    icon: ClipboardList,
    color: "bg-violet-50 text-violet-700",
  },
  {
    title: "Assessments",
    description: "Shared domain-wise Saturday MCQ bank, publication and results.",
    href: "/student-admin/assessments",
    permission: "manageInternshipAssessments",
    icon: ClipboardCheck,
    color: "bg-orange-50 text-orange-700",
  },
  { title: "Coding practice", description: "Manage coding questions and evaluation queues.", href: "/student-admin/coding", permission: "manageInternshipCoding", icon: Layers3, color: "bg-indigo-50 text-indigo-700" },
  { title: "Placement", description: "Opportunities and student applications.", href: "/student-admin/placement", permission: "manageInternshipPlacement", icon: BriefcaseBusiness, color: "bg-cyan-50 text-cyan-700" },
  {
    title: "Project reviews",
    description: "Internship project submissions and reviews.",
    href: "/student-admin/projects",
    permission: "manageInternshipProjects",
    icon: BriefcaseBusiness,
    color: "bg-cyan-50 text-cyan-700",
  },
  {
    title: "Certificates",
    description: "Eligibility review, certificate forms, PDF verification and email delivery.",
    href: "/student-admin/certificates",
    permission: "certificates",
    icon: Award,
    color: "bg-rose-50 text-rose-700",
  },
  {
    title: "Reports",
    description: "Enrollment and operational performance.",
    href: "/student-admin/reports",
    permission: "reports",
    icon: Activity,
    color: "bg-sky-50 text-sky-700",
  },
];
const WORKFLOW = [
  {
    title: "Main Admin approval",
    description: "Technical eligibility approval and separate applicant credentials email",
    icon: ShieldCheck,
  },
  {
    title: "Selection assessment qualification",
    description: "Applicant login valid for 72 hours from original issuance; assessment must be passed",
    icon: ClipboardCheck,
  },
  {
    title: "Plan selection",
    description: "72-hour selection window",
    icon: CalendarDays,
  },
  {
    title: "Verified payment",
    description: "Server-verified payment triggers handover to Student Admin",
    icon: CreditCard,
  },
  {
    title: "Student Admin admission",
    description: "Review paid enrollment independently of expired applicant access",
    icon: UserCheck,
  },
  {
    title: "Dashboard activation",
    description: "Separate domain-wise Intern ID and welcome email; common login until internship end",
    icon: LockKeyhole,
  },
  {
    title: "Internship learning",
    description: "Daily tasks, attendance, coding, Saturday score-only assessments and mandatory projects",
    icon: BookOpen,
  },
  {
    title: "Certification",
    description: "Verified completion, authorized form unlock, PDF review and Main Admin issuance",
    icon: Award,
  },
];
const NUMBER_FORMAT = new Intl.NumberFormat("en-IN");
const DATE_FORMAT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
const TIME_FORMAT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});
function isRecord(value: unknown): value is RecordData {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}
function record(value: unknown): RecordData {
  return isRecord(value) ? value : {};
}
function text(
  value: unknown,
  fallback = "",
  maxLength = 300,
): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.trim();
  return normalized
    ? normalized.slice(0, maxLength)
    : fallback;
}
function number(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }
  if (
    typeof value === "string" &&
    !/^\d+(?:\.\d+)?$/.test(value.trim())
  ) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) &&
    parsed >= 0 &&
    parsed <= Number.MAX_SAFE_INTEGER
    ? parsed
    : null;
}
function boundedPercentage(value: unknown): number | null {
  const parsed = number(value);
  return parsed !== null && parsed <= 100 ? parsed : null;
}
function integer(value: unknown): number | null {
  const parsed = number(value);
  return parsed !== null &&
    Number.isSafeInteger(parsed)
    ? parsed
    : null;
}
function date(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    !Number.isFinite(Date.parse(value))
  ) {
    return null;
  }
  return new Date(value).toISOString();
}
function status(value: unknown): string {
  return text(value, "unknown", 80)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}
function currency(value: unknown): string {
  const normalized = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(normalized)
    ? normalized
    : "";
}
function planCode(value: unknown): PlanCode | null {
  const normalized = text(value, "", 80)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  switch (normalized) {
    case "ONE_MONTH":
    case "ONE_MONTH_PLAN":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
    case "MONTHLY":
      return "ONE_MONTH";
    case "THREE_MONTHS":
    case "THREE_MONTH_PLAN":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
    case "QUARTERLY":
      return "THREE_MONTHS";
    case "SIX_MONTHS":
    case "SIX_MONTH_PLAN":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
    case "HALF_YEARLY":
      return "SIX_MONTHS";
    default:
      return null;
  }
}
function getPlan(code: PlanCode | null): Plan | null {
  return PLANS.find((plan) => plan.code === code) ?? null;
}
function formatNumber(value: number | null): string {
  return value === null
    ? "—"
    : NUMBER_FORMAT.format(value);
}
function formatMoney(
  amount: number | null,
  code = "INR",
): string {
  if (amount === null || !code) {
    return "—";
  }
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${code} ${formatNumber(amount)}`;
  }
}
function formatDate(value: string | null): string {
  return value
    ? DATE_FORMAT.format(new Date(value))
    : "—";
}
function formatTime(value: string | null): string {
  return value
    ? `${TIME_FORMAT.format(new Date(value))} IST`
    : "Not synchronized";
}
function initials(value: string): string {
  return (
    value
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "ST"
  );
}
function normalizeStudents(value: unknown): Student[] {
  if (!Array.isArray(value)) {
    throw new Error("Student records are unavailable.");
  }
  const students = new Map<string, Student>();
  for (const item of value) {
    if (!isRecord(item)) {
      throw new Error("Invalid student record received.");
    }
    const id = text(
      item.id,
      text(item._id, text(item.studentId)),
      150,
    );
    if (!id || students.has(id)) {
      throw new Error(
        "Invalid or duplicate student identity received.",
      );
    }
    students.set(id, {
      id,
      studentId: text(item.studentId, "—", 150),
      applicantId: text(item.applicantId, /^CN-APP-/i.test(text(item.studentId)) ? text(item.studentId) : "—", 150),
      applicationId: text(item.applicationId, "—", 150),
      dashboardStudentId: text(
        item.dashboardStudentId,
        text(item.permanentInternId, text(item.internId, "—", 150), 150),
        150,
      ),
      fullName: text(
        item.fullName,
        "Unnamed student",
        150,
      ),
      email: text(item.email, "—", 254),
      domain: text(
        item.internshipTrack,
        text(item.domain, "Not assigned"),
        150,
      ),
      applicationStatus: status(item.applicationStatus),
      adminApprovalStatus: status(
        item.adminApprovalStatus,
      ),
      assessmentStatus: status(item.assessmentStatus),
      resultStatus: status(item.resultStatus),
      paymentStatus: status(item.paymentStatus),
      operationsStatus: status(
        item.studentOpsApprovalStatus ??
          item.operationsApprovalStatus,
      ),
      dashboardStatus: status(item.dashboardStatus),
      dashboardLoginEnabled:
        item.dashboardLoginEnabled === true,
      planCode: planCode(
        item.internshipPlanCode ?? item.internshipPlan,
      ),
      durationDays: integer(item.internshipDurationDays),
      amount: number(item.paymentAmount),
      currency: currency(item.paymentCurrency),
      paymentVerifiedAt: date(item.paymentVerifiedAt),
      paymentVerificationSource: status(
        item.paymentVerificationSource,
      ),
      reconciliationRequired:
        item.paymentReconciliationRequired === true ||
        item.reconciliationRequired === true,
      refundAmount:
        number(item.paymentRefundAmount) ??
        number(item.totalRefundedAmount) ??
        0,
      refundRecorded: item.paymentRefundRecorded === true,
      paymentConsistent: item.paymentRecordConsistent === true,
      accessConsistent: item.dashboardAccessConsistent === true,
      workflowStage: status(item.workflowStage),
      endsAt: date(item.internshipEndsAt),
      remainingDays: integer(item.remainingDays),
      deadlines: record(item.deadlines),
      progress: boundedPercentage(item.overallProgressPercentage),
      attendance: boundedPercentage(item.attendancePercentage),
      certificateStatus: status(item.certificateStatus),
      createdAt: date(item.createdAt),
    });
  }
  return Array.from(students.values());
}
function validateCatalog(
  value: unknown,
): DashboardData["catalogStatus"] {
  if (!Array.isArray(value) || value.length === 0) {
    return "unavailable";
  }
  if (value.length !== PLANS.length) {
    return "mismatch";
  }
  const seen = new Set<PlanCode>();
  for (const item of value) {
    if (!isRecord(item)) {
      return "mismatch";
    }
    const code = planCode(item.code ?? item.planCode);
    const plan = getPlan(code);
    if (!code || !plan || seen.has(code)) {
      return "mismatch";
    }
    seen.add(code);
    const paise = integer(
      item.amountPaise ?? item.amountInPaise,
    );
    const rupees = number(
      item.amountRupees ?? item.amount,
    );
    if (paise === null && rupees === null) {
      return "mismatch";
    }
    if (
      (paise !== null && paise !== plan.amount * 100) ||
      (rupees !== null && rupees !== plan.amount) ||
      integer(item.durationDays) !== plan.days ||
      currency(item.currency) !== "INR"
    ) {
      return "mismatch";
    }
    const months = integer(item.durationMonths);
    if (months !== null && months !== plan.months) {
      return "mismatch";
    }
  }
  return seen.size === PLANS.length
    ? "verified"
    : "mismatch";
}
function normalizeDashboard(value: unknown): DashboardData {
  if (!isRecord(value)) {
    throw new Error("Invalid dashboard response.");
  }
  const stats = record(value.stats);
  const legacy = record(value.statistics);
  const pagination = record(value.pagination);
  const workflow = record(value.workflow);
  const limits = record(value.flowLimits);
  const students = normalizeStudents(
    value.recentStudents ?? value.students,
  );
  const total =
    integer(pagination.total) ??
    integer(value.total) ??
    students.length;
  const totalPages =
    integer(pagination.totalPages) ??
    integer(value.totalPages) ??
    Math.ceil(total / PAGE_SIZE);
  if (
    total < students.length ||
    (total > 0 && totalPages === 0) ||
    (total === 0 && totalPages > 1)
  ) {
    throw new Error("Invalid pagination data received.");
  }
  const selectionHours = integer(
    limits.planSelectionHours,
  );
  const checkoutMinutes = integer(
    limits.checkoutMinutes,
  );
  const credentialsDays = integer(
    limits.assessmentCredentialsDays,
  );
  const weekly = record(value.weeklyAssessmentPolicy);
  const certificate = record(value.certificatePolicy);
  const policyConflict =
    weekly.scheduleMode !== "enrollment" || weekly.timezone !== "Asia/Kolkata" || weekly.assessmentDay !== "Saturday" || weekly.questionCount !== 30 || weekly.durationMinutes !== 15 || weekly.maximumAttempts !== 1 || weekly.passingRequired !== false || weekly.resultMode !== "score-only" || weekly.negativeMarking !== false || workflow.projectRequired !== true || workflow.finalAssessmentRequired !== false || certificate.projectRequired !== true || certificate.finalAssessmentRequired !== false || certificate.requiredProgressPercentage !== 100 || certificate.requiresMainAdminApproval !== true || certificate.requiresCompletedDuration !== true ||
    workflow.dashboardAccessRequiresMainAdminApproval !== true ||
    workflow.dashboardAccessRequiresAssessmentPass !== true ||
    workflow.planSelectionWindowSeconds !== 259200 ||
    workflow.checkoutSessionSeconds !== 600 ||
    workflow.assessmentCredentialValiditySeconds !== 259200 ||
    workflow.dashboardCredentialValidity !== "internship-end" ||
    workflow.dashboardCredentialCountdownRequired !== false ||
    workflow.certificateRequiresVerifiedProgressPercentage !== 100 ||
    workflow.certificateRequiresMainAdminApproval !== true ||
    workflow.dashboardAccessRequiresVerifiedPayment !==
      true ||
    workflow.dashboardAccessRequiresOperationsApproval !==
      true ||
    (selectionHours !== null &&
      selectionHours !== FLOW_LIMITS.selectionHours) ||
    (checkoutMinutes !== null &&
      checkoutMinutes !== FLOW_LIMITS.checkoutMinutes) ||
    (credentialsDays !== null &&
      credentialsDays !== FLOW_LIMITS.credentialsDays);
  const viewer = record(value.viewer);
  if (viewer.mainAdminApproved !== true) throw new Error("Main Admin approval is required.");
  const expiresAt = date(viewer.expiresAt);
  const permissionsVersion = integer(viewer.permissionsVersion);
  const viewerId = text(viewer.id);
  const generatedAt = date(value.generatedAt);
  if (!expiresAt || Date.parse(expiresAt) <= Date.now() || permissionsVersion === null || !viewerId || !generatedAt || Math.abs(Date.now() - Date.parse(generatedAt)) > MAX_SNAPSHOT_AGE) throw new Error("Session or dashboard snapshot is no longer current.");
  const moduleStats = record(value.moduleStatistics);
  const planCounts: RecordData = {};
  if (Array.isArray(value.globalPlanStatistics)) {
    for (const item of value.globalPlanStatistics) {
      const row = record(item);
      const code = planCode(row.code);
      if (code && row.scope === "global") planCounts[code] = integer(row.totalStudents);
    }
  }
  return {
    planCounts,
    moduleCounts: moduleStats.scope === "global" ? record(moduleStats.values) : {},
    moduleRestricted: Array.isArray(moduleStats.restricted) ? moduleStats.restricted.filter((v): v is string => typeof v === "string") : [],
    moduleUnavailable: Array.isArray(moduleStats.unavailable) ? moduleStats.unavailable.filter((v): v is string => typeof v === "string") : [],
    mainAdminApproved: true,
    permissionsVersion, expiresAt, viewerId,
    statisticsComplete: record(value.statisticsMetadata).complete === true,
    stats: {
      completedStudents: integer(stats.completedStudents),
      expiredStudents: integer(stats.expiredStudents),
      totalStudents:
        integer(stats.totalStudents) ??
        integer(legacy.totalStudents),
      activeStudents:
        integer(stats.activeStudents) ??
        integer(legacy.activeOperationsStudents),
      pendingApplications:
        integer(stats.pendingApplications) ??
        integer(legacy.pendingApplications),
      pendingOperationsApprovals:
        integer(stats.pendingOperationsApprovals) ??
        integer(legacy.pendingReviewStudents),
      failedStudents:
        integer(stats.failedStudents) ??
        integer(legacy.rejectedStudents),
      paidEnrollments:
        integer(stats.paidEnrollments) ??
        integer(legacy.paidStudents),
      pendingPayments:
        integer(stats.pendingPayments) ??
        integer(legacy.pendingPayments),
    },
    students,
    total,
    totalPages,
    generatedAt,
    permissions: record(
      value.permissions ??
        record(value.reviewer).permissions ??
        record(value.administrator).permissions,
    ),
    policyConflict,
    certificatePolicy: record(value.certificatePolicy),
    liveProgressAvailable: record(value.capabilities).liveProgressVerification === true && record(value.capabilities).liveProgressScope === "student_detail",
    catalogStatus: validateCatalog(
      value.internshipPlans ?? value.plans,
    ),
  };
}
function statusColor(value: string): string {
  if (
    [
      "active",
      "approved",
      "paid",
      "verified",
      "passed",
      "completed",
      "enabled",
      "captured",
    ].includes(value)
  ) {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }
  if (
    [
      "pending",
      "pending_review",
      "processing",
      "authorized",
      "in_progress",
      "reported",
    ].includes(value)
  ) {
    return "border-amber-200 bg-amber-50 text-amber-700";
  }
  if (
    [
      "failed",
      "rejected",
      "expired",
      "refunded",
      "suspended",
      "revoked",
      "blocked",
      "cancelled",
    ].includes(value)
  ) {
    return "border-rose-200 bg-rose-50 text-rose-700";
  }
  return "border-slate-200 bg-slate-100 text-slate-600";
}
function StatusBadge({ value }: { value: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold capitalize ${statusColor(value)}`}
    >
      {value.replace(/[_-]+/g, " ")}
    </span>
  );
}
function getPaymentLabel(student: Student): string {
  if (student.reconciliationRequired) return "reconciliation required";
  if (student.refundRecorded || student.refundAmount > 0 || student.paymentStatus === "refunded") return "refund review";
  const plan = getPlan(student.planCode);
  if (["paid", "verified", "captured"].includes(student.paymentStatus) && student.paymentConsistent && plan && student.durationDays === plan.days && student.amount === plan.amount && student.currency === "INR" && student.paymentVerifiedAt && Date.parse(student.paymentVerifiedAt) <= Date.now()) return "record verified";
  if (["paid", "verified", "captured"].includes(student.paymentStatus)) return "verification review";
  return student.paymentStatus;
}
function hasIndependentInternId(student: Student): boolean {
  const id = student.dashboardStudentId.trim().toUpperCase();
  return /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(id) &&
    id !== student.applicantId.trim().toUpperCase();
}

function getAccessLabel(student: Student): string {
  if (student.dashboardLoginEnabled && (!hasIndependentInternId(student) || student.operationsStatus !== "approved" || student.adminApprovalStatus !== "approved" || student.resultStatus !== "passed")) return "review required";
  if (!student.dashboardLoginEnabled) return "disabled";
  if (getPaymentLabel(student) !== "record verified" || !student.accessConsistent) return "review required";
  if (student.workflowStage === "completed") return "completed";
  if (["expired", "completion_review"].includes(student.workflowStage)) return "expired";
  if (!student.endsAt || Date.parse(student.endsAt) <= Date.now() || !student.accessConsistent || getPaymentLabel(student) !== "record verified" || student.refundRecorded || student.reconciliationRequired || student.refundAmount > 0 || student.workflowStage !== "active") return "review required";
  return "reported active";
}
function EnrollmentTiming({ student }: { student: Student }) {
  return <div className="mt-2 space-y-1 text-xs text-slate-500">
    <p className="font-semibold capitalize">{student.workflowStage.replace(/_/g, " ")}</p>
    <p>Synced progress: {student.progress === null ? "Unavailable" : `${student.progress}%`}</p>
    <p>Synced attendance: {student.attendance === null ? "Unavailable" : `${student.attendance}%`}</p>
    <p>Certificate: {student.certificateStatus.replace(/_/g, " ")}</p>
    {student.endsAt && <p>Ends {formatDate(student.endsAt)} · {formatNumber(student.remainingDays)} days remaining at sync</p>}
    {[["Plan selection", "planSelection"], ["Checkout", "checkout"], ["Credential deadline (server record)", "initialCredentials"]].map(([label, key]) => {
      const deadline = record(student.deadlines[key]);
      const expires = date(deadline.expiresAt);
      return expires ? <p key={key}>{label}: {status(deadline.status).replace(/_/g, " ")} · {formatTime(expires)}</p> : null;
    })}
  </div>;
}
function percentage(
  numerator: number | null,
  denominator: number | null,
): number | null {
  if (
    numerator === null ||
    denominator === null ||
    denominator <= 0 ||
    numerator > denominator
  ) {
    return null;
  }
  return Math.round((numerator / denominator) * 100);
}
function permissionDenied(
  permissions: RecordData,
  permission: string,
): boolean {
  return permissions[permission] !== true || (/^(manage|evaluate)Internship/.test(permission) && permissions.internships !== true);
}
function MetricCard({
  title,
  value,
  icon: Icon,
  color,
  href,
  loading,
  disabled,
}: {
  title: string;
  value: number | null;
  icon: LucideIcon;
  color: string;
  href: string;
  loading: boolean;
  disabled: boolean;
}) {
  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span
          className={`flex h-11 w-11 items-center justify-center rounded-xl ${color}`}
        >
          <Icon size={21} aria-hidden="true" />
        </span>
        {disabled ? (
          <LockKeyhole
            size={16}
            className="text-slate-400"
          />
        ) : (
          <ArrowUpRight
            size={17}
            className="text-slate-400"
          />
        )}
      </div>
      <p className="mt-5 text-sm font-medium text-slate-500">
        {title}
      </p>
      {loading ? (
        <div className="mt-2 h-9 w-20 animate-pulse rounded-lg bg-slate-100" />
      ) : (
        <p className="mt-1 text-3xl font-bold tracking-tight text-slate-950 tabular-nums">
          {formatNumber(disabled ? null : value)}
        </p>
      )}
    </>
  );
  if (disabled) {
    return (
      <article className={`${PANEL} p-5 opacity-70`}>
        {content}
      </article>
    );
  }
  return (
    <Link
      prefetch={false} href={href}
      className={`${PANEL} p-5 transition hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
    >
      {content}
    </Link>
  );
}
function ProgressCard({
  title,
  numerator,
  denominator,
}: {
  title: string;
  numerator: number | null;
  denominator: number | null;
}) {
  const value = percentage(numerator, denominator);
  return (
    <article className={`${PANEL} p-5`}>
      <h3 className="text-sm font-semibold text-slate-700">
        {title}
      </h3>
      <div className="mt-4 flex items-end justify-between gap-3">
        <p className="text-3xl font-bold text-slate-950">
          {value === null ? "—" : `${value}%`}
        </p>
        <p className="text-xs text-slate-500">
          {formatNumber(numerator)} /{" "}
          {formatNumber(denominator)}
        </p>
      </div>
      <div
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? undefined}
        className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"
      >
        <div
          className="h-full rounded-full bg-blue-600 transition-[width]"
          style={{ width: `${value ?? 0}%` }}
        />
      </div>
    </article>
  );
}
function StudentIdentity({
  student,
}: {
  student: Student;
}) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-sm font-bold text-blue-700">
        {initials(student.fullName)}
      </span>
      <div className="min-w-0">
        <p className="break-words text-sm font-semibold text-slate-900">
          {student.fullName}
        </p>
        <p className="mt-1 break-all text-xs text-slate-500">
          {student.email}
        </p>
        <p className="mt-1 break-all text-[11px] text-slate-500">
          Applicant ID: {student.applicantId}
        </p>
        {hasIndependentInternId(student) && student.operationsStatus === "approved" && (
          <p className="mt-1 break-all text-[11px] font-semibold text-blue-700">
            Intern ID: {student.dashboardStudentId}
          </p>
        )}
      </div>
    </div>
  );
}
function StudentTable({
  students, onDetail,
}: {
  students: Student[];
  onDetail?: (student: Student) => void;
}) {
  return (
    <>
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[1100px] text-left">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              {[
                "Student",
                "Internship",
                "Main Admin",
                "Selection assessment",
                "Payment",
                "Operations",
                "Dashboard",
              ].map((heading) => (
                <th
                  key={heading}
                  scope="col"
                  className="px-5 py-4 text-xs font-semibold uppercase tracking-wide text-slate-500"
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {students.map((student) => {
              const plan = getPlan(student.planCode);
              return (
                <tr
                  key={student.id}
                  className="hover:bg-slate-50"
                >
                  <td className="max-w-[260px] px-5 py-4">
                    <StudentIdentity student={student} />
                    {onDetail && <button type="button" className="mt-3 text-xs font-semibold text-blue-700 hover:underline" onClick={() => onDetail(student)}>View training details</button>}
                  </td>
                  <td className="max-w-[200px] px-5 py-4">
                    <p className="text-sm font-semibold text-slate-800">
                      {plan?.name ?? "Not selected"}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {student.domain}
                    </p>
                    <EnrollmentTiming student={student} />
                    <p className="mt-1 text-xs text-slate-500">
                      {student.durationDays === null
                        ? "Duration unavailable"
                        : `${student.durationDays} days`}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Joined {formatDate(student.createdAt)}
                    </p>
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge
                      value={
                        student.adminApprovalStatus ===
                        "unknown"
                          ? student.applicationStatus
                          : student.adminApprovalStatus
                      }
                    />
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge
                      value={student.resultStatus}
                    />
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge
                      value={getPaymentLabel(student)}
                    />
                    <p className="mt-2 text-xs font-semibold text-slate-700">
                      {formatMoney(
                        student.amount,
                        student.currency,
                      )}
                    </p>
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge
                      value={student.operationsStatus}
                    />
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge
                      value={getAccessLabel(student)}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 p-4 sm:grid-cols-2 lg:hidden">
        {students.map((student) => (
          <article
            key={student.id}
            className="rounded-xl border border-slate-200 p-4"
          >
            <StudentIdentity student={student} />
                    {onDetail && <button type="button" className="mt-3 text-xs font-semibold text-blue-700 hover:underline" onClick={() => onDetail(student)}>View training details</button>}
            <div className="mt-4 rounded-xl bg-slate-50 p-3">
              <p className="text-sm font-semibold text-slate-900">
                {getPlan(student.planCode)?.name ??
                  "Not selected"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {student.domain}
              </p>
              <p className="mt-2 text-sm font-bold text-slate-800">
                {formatMoney(
                  student.amount,
                  student.currency,
                )}
              </p>
            </div>
            <EnrollmentTiming student={student} />
              <dl className="mt-4 grid grid-cols-2 gap-4">
              {[
                [
                  "Main Admin",
                  student.adminApprovalStatus ===
                  "unknown"
                    ? student.applicationStatus
                    : student.adminApprovalStatus,
                ],
                ["Selection assessment", student.resultStatus],
                ["Payment", getPaymentLabel(student)],
                ["Operations", student.operationsStatus],
                ["Dashboard", getAccessLabel(student)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="mb-1.5 text-xs text-slate-500">
                    {label}
                  </dt>
                  <dd>
                    <StatusBadge value={value} />
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
    </>
  );
}
function CertificateSummary({ summary, policy, verified }: { summary: RecordData | null; policy: RecordData; verified: boolean }) {
  if (policy.canView !== true) return null;
  const state = text(summary?.status, "unavailable");
  const details = record(summary?.data);
  const available = state === "available";
  const eligible = verified && details.eligible === true;
  const email = details.emailStatusSource === "delivery-job" ? status(details.emailStatus) : "unknown";
  return <section className={`${PANEL} p-4`}>
    <div className="flex items-center justify-between gap-3"><h3 className="font-bold">Certificate lifecycle</h3><StatusBadge value={status(state)}/></div>
    <p className="mt-2 text-sm text-slate-600">{eligible ? "Live eligibility confirmed" : "Current eligibility not confirmed"}. Final issuance and email authorization remain with Main Admin.</p>
    {available && <dl className="mt-4 grid gap-3 sm:grid-cols-2">{[
      ["Certificate ID", text(details.certificateId, "Unavailable", 100)],
      ["Certificate status", status(details.status)],
      ["Workflow", status(details.workflowStatus)],
      ["Eligibility approval", status(details.eligibilityApprovalStatus)],
      ["Form access", details.unlocked === true ? "Unlocked" : "Locked"],
      ["Form status", status(details.formStatus)],
      ["Form revision", formatNumber(integer(details.formRevision))],
      ["PDF status", status(details.pdfStatus)],
      ["Issue date", formatDate(date(details.issueDate))],
      ["Email delivery job", email === "sent" ? "Accepted by provider" : email === "unknown" ? "Unavailable / not applicable" : email],
    ].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 break-all text-sm font-semibold capitalize">{value.replace(/_/g, " ")}</dd></div>)}</dl>}
    {state === "not-created" && <p className="mt-3 text-sm text-slate-600">{eligible && details.canRequestUnlock === true && policy.canRequestUnlock === true ? "An eligibility review may be requested in the certificate workspace." : "No certificate record exists. Await authorized review."}</p>}
    {!available && state !== "not-created" && <p className="mt-3 text-sm text-amber-700">Certificate records could not be verified. No status is inferred.</p>}
    <Link prefetch={false} href="/student-admin/certificates" className={`${BUTTON} mt-4`}>Open certificate workspace <ArrowRight size={15}/></Link>
  </section>;
}

function TrainingDetail({ student, onClose, viewerId, permissionsVersion }: { student: Student; onClose: () => void; viewerId: string; permissionsVersion: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<RecordData | null>(null);
  const [certificate, setCertificate] = useState<RecordData | null>(null);
  const [certificatePolicy, setCertificatePolicy] = useState<RecordData>({});
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    async function load() {
      try {
        const response = await fetch(`${API_URL}?${new URLSearchParams({ id: student.id })}`, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: { Accept: "application/json" } });
        if (response.status === 401) { window.location.replace(LOGIN_URL); return; }
        if (!response.ok) throw new Error("Training verification is unavailable or access has changed.");
        if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Invalid response format.");
        const body = record(await response.json());
        const data = record(body.data);
        const live = record(data.liveProgress);
        if (body.success !== true || record(data.viewer).mainAdminApproved !== true || text(record(data.viewer).id) !== viewerId || integer(record(data.viewer).permissionsVersion) !== permissionsVersion || Date.parse(date(record(data.viewer).expiresAt) ?? "") <= Date.now() || !date(record(data.viewer).expiresAt) || text(record(data.student).id) !== student.id || !["verified", "verification-required", "restricted", "unavailable"].includes(text(live.status))) throw new Error("Invalid training verification response.");
        if (active) {
          setResult(live);
          setCertificate(record(data.certificateSummary));
          setCertificatePolicy(record(data.certificatePolicy));
        }
      } catch {
        if (active) setError("Unable to verify training records. Refresh or contact Main Admin.");
      } finally { window.clearTimeout(timer); }
    }
    void load();
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [student.id, attempt, viewerId, permissionsVersion]);
  useEffect(() => {
    const timer = window.setInterval(() => { setResult(null); setCertificate(null); setCertificatePolicy({}); setError(""); setAttempt(v => v + 1); }, REFRESH_INTERVAL);
    return () => window.clearInterval(timer);
  }, []);
  const live = record(result?.data);
  const verified = result?.status === "verified" && live.progressVerified === true;
  const weekly = record(live.weeklyAssessments);
  const weeklyVerified = weekly.resultMode === "score-only" && weekly.passingRequired === false && weekly.progressVerified === true && result?.status !== "restricted" && result?.status !== "unavailable";
  const modules = [["Overall progress", live.overallProgressPercentage], ["Daily tasks", live.taskCompletionPercentage], ["Attendance", record(live.attendance).percentage], ["Weekly assessment completion", weekly.completionPercentage], ["Coding", record(live.coding).percentage], ["Projects", record(live.projects).percentage]] as const;
  return <dialog ref={dialog} onCancel={onClose} className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-[680px] overflow-hidden bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50">
    <div className="flex h-full flex-col"><header className="flex items-center justify-between gap-4 border-b border-slate-200 p-5"><div><h2 className="text-lg font-bold">Training &amp; Evaluation</h2><p className="text-sm text-slate-500">{student.fullName}</p></div><button type="button" aria-label="Close training details" className={BUTTON} onClick={onClose}><X size={20}/></button></header>
    <div className="flex-1 space-y-5 overflow-y-auto p-5"><StudentIdentity student={student}/><EnrollmentTiming student={student}/>
    {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : !result ? <p role="status">Verifying training records…</p> : <><div className="rounded-xl border border-slate-200 p-4"><StatusBadge value={verified ? "verified" : status(result.status)}/><p className="mt-2 text-xs text-slate-500">{verified ? `Verified ${formatTime(date(live.generatedAt))}` : "Live verification is incomplete. No completion or certificate eligibility is inferred."}</p></div><div className="grid gap-3 sm:grid-cols-2">{modules.map(([label, raw]) => { const value = verified ? boundedPercentage(raw) : null; return <article key={label} className={`${PANEL} p-4`}><p className="text-sm text-slate-600">{label}</p><p className="mt-2 text-2xl font-bold">{value === null ? "—" : `${value}%`}</p></article>; })}</div><section className={`${PANEL} p-4`}><div className="flex items-center justify-between gap-2"><h3 className="font-bold">Weekly assessment performance</h3><StatusBadge value={weeklyVerified ? "verified" : "unavailable"}/></div><p className="mt-2 text-xs leading-5 text-slate-500">Saturday IST · 30 MCQs · 15 minutes · one attempt. Completion is independent of score; no weekly passing threshold.</p><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">{[["Expected", weekly.expectedAssessments], ["Completed", weekly.completedAssessments], ["Missed", weekly.missedAssessments], ["Not published", weekly.unpublishedAssessments], ["Correct", weekly.correctAnswers], ["Incorrect", weekly.incorrectAnswers], ["Unanswered", weekly.unansweredQuestions], ["Marks earned", weekly.obtainedMarks], ["Total marks", weekly.totalMarks]].map(([label, raw]) => <div key={String(label)} className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{String(label)}</p><p className="mt-1 text-xl font-bold">{formatNumber(weeklyVerified ? integer(raw) : null)}</p></div>)}</div><div className="mt-3 grid grid-cols-2 gap-3">{[["Score", weekly.percentage], ["Accuracy", weekly.accuracy], ["Completion", weekly.completionPercentage]].map(([label, raw]) => { const value = weeklyVerified ? boundedPercentage(raw) : null; return <div key={String(label)} className="rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">{String(label)}</p><p className="mt-1 text-xl font-bold">{value === null ? "—" : `${value}%`}</p></div>; })}</div>{weeklyVerified && Array.isArray(weekly.records) && <div className="mt-4 space-y-2"><h4 className="text-sm font-semibold">Enrollment assessment calendar</h4>{weekly.records.slice(0, 26).map((raw, index) => { const row = record(raw); return <div key={index} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 p-3 text-xs"><span>Week {formatNumber(integer(row.weekNumber))} · {formatDate(date(row.startAt ?? row.opensAt))}</span><StatusBadge value={status(row.status)}/></div>; })}</div>}</section><div className={`${PANEL} p-4`}><h3 className="font-bold">Completion &amp; certification</h3><p className="mt-2 text-sm">Completion: {verified && live.completionEligible === true ? "Eligible for review" : "Not confirmed"}</p><p className="mt-2 text-sm">Certificate: {verified && live.certificateEligible === true && live.durationCompleted === true && boundedPercentage(live.overallProgressPercentage) === 100 && Array.isArray(live.blockers) && live.blockers.length === 0 ? "Eligibility verified" : "Locked or unverified"}</p><p className="mt-2 text-xs text-slate-500">Issuance requires 100% verified progress and Main Admin approval.</p>{Array.isArray(live.blockers) && live.blockers.length > 0 && <ul className="mt-3 space-y-1 text-xs text-amber-800">{live.blockers.filter((v): v is string => typeof v === "string").slice(0, 30).map((v, i) => <li key={`${i}-${v}`}>{v.replace(/_/g, " ")}</li>)}</ul>}</div><CertificateSummary summary={certificate} policy={certificatePolicy} verified={verified && live.certificateEligible === true && live.durationCompleted === true && boundedPercentage(live.overallProgressPercentage) === 100 && Array.isArray(live.blockers) && live.blockers.length === 0}/></>}
    </div><footer className="border-t border-slate-200 p-4"><button type="button" className={BUTTON} disabled={!result && !error} onClick={() => { setResult(null); setCertificate(null); setCertificatePolicy({}); setError(""); setAttempt(v => v + 1); }}><RefreshCw size={16}/> Recheck training</button></footer></div></dialog>;
}

export default function StudentAdminDashboardPage() {
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [snapshot, setSnapshot] =
    useState<Snapshot | null>(null);
  const [failure, setFailure] =
    useState<Failure | null>(null);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [planFilter, setPlanFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [clock, setClock] = useState(0);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const connectivity = () => { setOffline(!navigator.onLine); tick(); };
    connectivity();
    const timer = window.setInterval(tick, 5000);
    window.addEventListener("offline", connectivity);
    window.addEventListener("online", connectivity);
    return () => { window.clearInterval(timer); window.removeEventListener("offline", connectivity); window.removeEventListener("online", connectivity); };
  }, []);
  const controllerRef =
    useRef<AbortController | null>(null);
  const sequenceRef = useRef(0);
  const blockedRef = useRef(false);
  const retryAfterRef = useRef(0);
  const queryKey = JSON.stringify([page, search, planFilter, paymentFilter]);
  const loadDashboard = useCallback(
    async (force = false) => {
      if (
        blockedRef.current
      ) {
        return;
      }
      if (Date.now() < retryAfterRef.current) {
        setFailure({ key: queryKey, message: "Request limit reached. Please wait before refreshing." });
        return;
      }
      if (controllerRef.current && !force) {
        return;
      }
      controllerRef.current?.abort();
      const controller = new AbortController();
      const sequence = ++sequenceRef.current;
      controllerRef.current = controller;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT);
      const isCurrent = () =>
        sequence === sequenceRef.current;
      setRefreshing(true);
      setFailure(null);
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(PAGE_SIZE),
        });
        if (planFilter) params.set("internshipPlanCode", planFilter);
        if (paymentFilter) params.set("paymentStatus", paymentFilter);
        if (search) {
          params.set("search", search);
        }
        const response = await fetch(
          `${API_URL}?${params.toString()}`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error",
            signal: controller.signal,
            headers: {
              Accept: "application/json",
            },
          },
        );
        if (!isCurrent() || controller.signal.aborted) {
          return;
        }
        if (
          response.status === 401 ||
          response.status === 403
        ) {
          blockedRef.current = true;
          setSnapshot(null);
          setSelectedStudent(null);
          setAccessDenied(true);
          if (response.status === 401) {
            window.location.replace(LOGIN_URL);
          }
          return;
        }
        if (response.status === 429) {
          const retryAfter = Number(
            response.headers.get("Retry-After"),
          );
          const seconds =
            Number.isFinite(retryAfter) &&
            retryAfter > 0
              ? Math.min(retryAfter, 3600)
              : 60;
          retryAfterRef.current =
            Date.now() + seconds * 1000;
          throw new Error(
            "Request limit reached. Please wait before refreshing.",
          );
        }
        if (!response.ok) {
          throw new Error(
            "Unable to synchronize dashboard records.",
          );
        }
        if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Invalid response format.");
        const result: unknown = await response.json();
        if (!isCurrent() || controller.signal.aborted) {
          return;
        }
        if (
          !isRecord(result) ||
          result.success !== true ||
          !isRecord(result.data)
        ) {
          throw new Error(
            "The dashboard returned an invalid response.",
          );
        }
        const data = normalizeDashboard(result.data);
        if (
          data.totalPages > 0 &&
          page > data.totalPages
        ) {
          setPage(data.totalPages);
          return;
        }
        if (data.total === 0 && page > 1) {
          setPage(1);
          return;
        }
        setSnapshot({
          key: queryKey,
          data,
          receivedAt: new Date().toISOString(),
        });
      } catch (error: unknown) {
        if (!isCurrent()) {
          return;
        }
        if (controller.signal.aborted && !timedOut) {
          return;
        }
        setSnapshot(null);
        setSelectedStudent(null);
        setFailure({
          key: queryKey,
          message: timedOut
            ? "The dashboard request timed out."
            : error instanceof Error &&
                error.name !== "TypeError" &&
                error.name !== "SyntaxError"
              ? text(
                  error.message,
                  "Synchronization failed.",
                  200,
                )
              : "Unable to connect to the dashboard service.",
        });
      } finally {
        window.clearTimeout(timeout);
        if (isCurrent()) {
          controllerRef.current = null;
          setRefreshing(false);
        }
      }
    },
    [page, search, queryKey, planFilter, paymentFilter],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDashboard(true);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      sequenceRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [loadDashboard]);
  useEffect(() => {
    const refresh = () => {
      if (
        document.visibilityState === "visible" &&
        navigator.onLine
      ) {
        void loadDashboard();
      }
    };
    const timer = window.setInterval(
      refresh,
      REFRESH_INTERVAL,
    );
    document.addEventListener(
      "visibilitychange",
      refresh,
    );
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener(
        "visibilitychange",
        refresh,
      );
      window.removeEventListener("online", refresh);
    };
  }, [loadDashboard]);
  const data =
    snapshot?.key === queryKey && !offline && clock > 0 && clock < Date.parse(snapshot.data.expiresAt) && clock - Date.parse(snapshot.receivedAt) < MAX_SNAPSHOT_AGE && clock - Date.parse(snapshot.data.generatedAt ?? snapshot.receivedAt) < MAX_SNAPSHOT_AGE ? snapshot.data : null;
  const error =
    offline ? "Offline. Reconnect to synchronize records." : failure?.key === queryKey ? failure.message : snapshot?.key === queryKey && !data ? "Session or records expired. Refresh to verify access." : "";
  const loading = !data && !error && !accessDenied;
  const stats = data && !error && !data.policyConflict && data.catalogStatus === "verified" ? { ...data.stats, totalStudents: data.permissions.students === true ? data.stats.totalStudents : null, failedStudents: data.permissions.students === true ? data.stats.failedStudents : null, activeStudents: data.permissions.internships === true ? data.stats.activeStudents : null, completedStudents: data.permissions.internships === true ? data.stats.completedStudents : null, expiredStudents: data.permissions.internships === true ? data.stats.expiredStudents : null, pendingApplications: data.permissions.applications === true ? data.stats.pendingApplications : null, pendingOperationsApprovals: data.permissions.applications === true ? data.stats.pendingOperationsApprovals : null, paidEnrollments: data.permissions.payments === true ? data.stats.paidEnrollments : null, pendingPayments: data.permissions.payments === true ? data.stats.pendingPayments : null } : EMPTY_STATS;
  const students = !error && data?.permissions.students === true && !data.policyConflict && data.catalogStatus === "verified" ? data.students : [];
  const permissions = error || !data || !data.mainAdminApproved || data.policyConflict || data.catalogStatus !== "verified" ? {} : data.permissions;
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const lastUpdated =
    snapshot?.key === queryKey
      ? data?.generatedAt ?? snapshot.receivedAt
      : null;
  const paymentTotal =
    stats.paidEnrollments !== null &&
    stats.pendingPayments !== null
      ? stats.paidEnrollments + stats.pendingPayments
      : null;
  const inconsistentRecords = students.filter(
    (student) =>
      getAccessLabel(student) === "review required",
  ).length;
  const metrics = [
    { title: "Reported completed internships", value: stats.completedStudents, icon: Award, color: "bg-emerald-50 text-emerald-700", href: "/student-admin/internships", permission: "internships" },
    { title: "Reported expired internships", value: stats.expiredStudents, icon: CalendarDays, color: "bg-slate-100 text-slate-700", href: "/student-admin/internships", permission: "internships" },
    {
      title: "Reported approved students",
      value: stats.totalStudents,
      icon: Users,
      color: "bg-blue-50 text-blue-700",
      href: "/student-admin/students",
      permission: "students",
    },
    {
      title: "Reported active internships",
      value: stats.activeStudents,
      icon: GraduationCap,
      color: "bg-emerald-50 text-emerald-700",
      href: "/student-admin/internships",
      permission: "internships",
    },
    {
      title: "Paid admission review queue",
      value: stats.pendingOperationsApprovals,
      icon: Clock3,
      color: "bg-amber-50 text-amber-700",
      href: "/student-admin/applications",
      permission: "applications",
    },
    {
      title: "Reported paid enrollments",
      value: stats.paidEnrollments,
      icon: CreditCard,
      color: "bg-indigo-50 text-indigo-700",
      href: "/student-admin/payments",
      permission: "payments",
    },
    {
      title: "Reported pending admission applications",
      value: stats.pendingApplications,
      icon: FileText,
      color: "bg-violet-50 text-violet-700",
      href: "/student-admin/applications",
      permission: "applications",
    },
    {
      title: "Pending payments",
      value: stats.pendingPayments,
      icon: Wallet,
      color: "bg-orange-50 text-orange-700",
      href: "/student-admin/payments",
      permission: "payments",
    },
    {
      title: "Reported rejected records",
      value: stats.failedStudents,
      icon: AlertCircle,
      color: "bg-rose-50 text-rose-700",
      href: "/student-admin/students",
      permission: "students",
    },
  ];
  function submitSearch(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    const normalized = searchInput
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, SEARCH_LIMIT);
    if (normalized === search && page === 1) {
      void loadDashboard(true);
      return;
    }
    setPage(1);
    setSearch(normalized);
  }
  function clearSearch() {
    setSearchInput("");
    setSearch("");
    setPage(1);
  }
  if (accessDenied) {
    return (
      <main className="mx-auto flex min-h-[65vh] max-w-lg items-center justify-center p-6">
        <section className={`${PANEL} w-full p-8 text-center`}>
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <LockKeyhole size={28} />
          </span>
          <h1 className="mt-5 text-xl font-bold text-slate-950">
            Access restricted
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-500">
            An authorized Student Operations session and
            appropriate Main Admin permissions are required.
          </p>
          <Link
            prefetch={false} href={LOGIN_URL}
            replace
            className={`${PRIMARY} mt-6 w-full`}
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
      className="mx-auto w-full max-w-[1800px] space-y-6 pb-8 text-slate-900 sm:space-y-8"
    >
      <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <ShieldCheck
              size={16}
              className="text-blue-600"
            />
            CyberNet Technology / Student Operations
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Student Admin Dashboard
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            Enrollment, internship delivery and student
            lifecycle management.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span
            role="status"
            className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-xs font-semibold ${
              error
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : refreshing || loading
                  ? "border-blue-200 bg-blue-50 text-blue-700"
                  : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-current" />
            {error
              ? "Synchronization unavailable"
              : refreshing || loading
                ? "Synchronizing"
                : "Connected"}
          </span>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadDashboard(true)}
            className={BUTTON}
          >
            <RefreshCw
              size={16}
              className={refreshing ? "animate-spin" : ""}
            />
            Refresh
          </button>
        </div>
      </header>
      {error && (
        <section
          role="alert"
          className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              size={20}
              className="shrink-0 text-amber-700"
            />
            <div>
              <p className="text-sm font-bold text-amber-950">
                Dashboard synchronization failed
              </p>
              <p className="mt-1 text-sm text-amber-800">
                {error}
              </p>
              {data && (
                <p className="mt-1 text-xs text-amber-700">
                  Student records and metrics are hidden until synchronization succeeds.
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadDashboard(true)}
            className={BUTTON}
          >
            Retry
          </button>
        </section>
      )}
      {data?.policyConflict && (
        <section
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800"
        >
          <AlertCircle size={20} className="shrink-0" />
          <div>
            <p className="text-sm font-bold">
              Internship policy mismatch
            </p>
            <p className="mt-1 text-sm leading-6">
              The server configuration differs from the
              required enrollment policy. Review the
              server-side configuration before processing
              affected enrollments.
            </p>
          </div>
        </section>
      )}
      <section className="relative overflow-hidden rounded-2xl bg-blue-950 p-6 text-white sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-32 h-96 w-96 rounded-full bg-blue-600/20 blur-[100px]"
        />
        <div className="relative grid gap-7 xl:grid-cols-[1fr_340px] xl:items-center">
          <div>
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-blue-200">
              <Activity size={15} />
              Student Operations Workspace
            </span>
            <h2 className="mt-5 text-2xl font-bold tracking-tight sm:text-3xl">
              Manage the complete internship lifecycle
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-400">
              Review qualified students, manage verified
              enrollments, coordinate internship learning
              and monitor completion from one workspace.
              Main Admin retains control over initial
              application approval and administrator
              permissions.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {!permissionDenied(
                permissions,
                "applications",
              ) && (
                <Link
                  prefetch={false} href="/student-admin/applications"
                  className={PRIMARY}
                >
                  <UserCheck size={17} />
                  Review paid admissions
                  <ArrowRight size={15} />
                </Link>
              )}
              {!permissionDenied(
                permissions,
                "manageInternshipTasks",
              ) && (
                <Link
                  prefetch={false} href="/student-admin/tasks"
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  <ClipboardList size={17} />
                  Manage tasks
                </Link>
              )}
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Enrollment review queue
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <p className="text-xs text-slate-400">
                  Approvals
                </p>
                <p className="mt-2 text-3xl font-bold tabular-nums">
                  {formatNumber(
                    stats.pendingOperationsApprovals,
                  )}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <p className="text-xs text-slate-400">
                  Payments
                </p>
                <p className="mt-2 text-3xl font-bold tabular-nums">
                  {formatNumber(stats.pendingPayments)}
                </p>
              </div>
            </div>
            <div className="mt-4 border-t border-white/10 pt-4">
              <p className="text-xs text-slate-400">
                Last synchronized
              </p>
              <p className="mt-1 text-sm font-medium text-slate-200">
                {formatTime(lastUpdated)}
              </p>
            </div>
          </div>
        </div>
      </section>
      <section className="space-y-4">
        <h2 className="text-lg font-bold tracking-tight text-slate-950">
          Enrollment overview
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map((metric) => (
            <MetricCard
              key={metric.title}
              title={metric.title}
              value={metric.value}
              icon={metric.icon}
              color={metric.color}
              href={metric.href}
              loading={loading}
              disabled={permissionDenied(
                permissions,
                metric.permission,
              )}
            />
          ))}
        </div>
      </section>
      {data && <section className={`${PANEL} p-5 sm:p-6`}>
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Main Admin governance</h2><span className="text-sm font-semibold text-emerald-700">Approval confirmed at synchronization</span></div>
        <p className="mt-2 text-sm text-slate-500">Permission version: {formatNumber(data.permissionsVersion)} · {Object.values(data.permissions).filter(v => v === true).length} of {Object.keys(data.permissions).length} permissions granted.</p>
        {!data.statisticsComplete && <p role="status" className="mt-3 text-sm text-amber-700">Some enrollment statistics are unavailable.</p>}
        <p className="mt-3 text-xs text-slate-500">Enrollment counts are synchronized records. Live training verification is available per student with authorized permissions. Global verified training totals and authoritative revenue are not provided. Paid admission counts are synchronized records, not live ledger confirmation. Applicant expiry does not itself invalidate a verified paid admission.</p>
      </section>}
      <section className={`${PANEL} p-5 sm:p-6`}><div className="flex flex-wrap items-center justify-between gap-4"><div><h2 className="text-lg font-bold">Weekly assessment workspace</h2><p className="mt-1 text-sm text-slate-500">One reusable assessment per domain and learning week across compatible plans.</p></div>{!permissionDenied(permissions, "manageInternshipAssessments") && <div className="flex flex-wrap gap-2"><Link prefetch={false} href="/student-admin/assessments" className={BUTTON}>Assessment bank</Link><Link prefetch={false} href="/student-admin/assessments/create" className={PRIMARY}>Create assessment</Link></div>}</div><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[["Schedule", "Saturday · IST"], ["Questions", "30 MCQs"], ["Duration", "15 minutes"], ["Evaluation", "Score only · no passing marks"]].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-semibold">{value}</p></div>)}</div><p className="mt-3 text-xs text-slate-500">Expected weekly policy. Actual eligibility, publication and results are enforced by the server. Student-specific verified results are available in training details.</p></section>
      {data?.certificatePolicy.canView === true && !permissionDenied(permissions, "certificates") && <section className={`${PANEL} p-5 sm:p-6`}>
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Certificate review workspace</h2><p className="mt-1 text-sm text-slate-500">Read-only oversight across all internship plans.</p></div><Link prefetch={false} href="/student-admin/certificates" className={PRIMARY}><Award size={17}/> Certificate workspace</Link></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[["Eligibility", "100% verified progress, mandatory project and completed duration"], ["Student form", "Authorized unlock and form review"], ["PDF", "Draft generation, preview and verification"], ["Final delivery", "Main Admin approval and email queue"]].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-sm font-semibold">{value}</p></div>)}</div>
        <p className="mt-3 text-xs text-slate-500">Individual certificate and delivery-job statuses are available in student training details. No issuance or email action is performed from this dashboard.</p>
      </section>}
      <section className="space-y-4">
        <div><h2 className="text-lg font-bold">Operational review queues</h2><p className="mt-1 text-sm text-slate-500">Global module record counts, independent of enrollment filters.</p></div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[
            { key: "tasksPendingReview", title: "Tasks pending review", permission: "evaluateInternshipTasks", href: "/student-admin/tasks" },
            { key: "codingPendingEvaluation", title: "Coding pending evaluation", permission: "evaluateInternshipCoding", href: "/student-admin/coding" },
            { key: "projectsPendingReview", title: "Projects pending review", permission: "evaluateInternshipProjects", href: "/student-admin/projects" },
            { key: "placementApplicationsPending", title: "Placement applications pending", permission: "manageInternshipPlacement", href: "/student-admin/placement" },
            { key: "certificateRequestsPending", title: "Certificate requests pending", permission: "reviewCertificates", href: "/student-admin/certificates" },
          ].map(item => {
            const denied = permissionDenied(permissions, item.permission) || data?.moduleRestricted.includes(item.key) === true;
            const count = denied || data?.moduleUnavailable.includes(item.key) ? null : integer(data?.moduleCounts[item.key]);
            return <article key={item.key} className={`${PANEL} p-5`}><p className="text-sm font-semibold text-slate-700">{item.title}</p><p className="mt-2 text-3xl font-bold tabular-nums">{formatNumber(count)}</p><p className="mt-2 text-xs text-slate-500">{loading ? "Synchronizing" : denied ? "Permission required" : count === null || data?.moduleUnavailable.includes(item.key) ? "Unavailable" : "Database record count"}</p>{!denied && <Link prefetch={false} href={item.href} className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-blue-700">Open module <ArrowRight size={15} /></Link>}</article>;
          })}
        </div>
      </section>
      <section className="grid gap-4 md:grid-cols-2">
        <ProgressCard
          title="Reported active enrollment ratio"
          numerator={stats.activeStudents}
          denominator={stats.totalStudents}
        />
        <ProgressCard
          title="Reported paid versus pending enrollments"
          numerator={stats.paidEnrollments}
          denominator={paymentTotal}
        />
      </section>
      <section className={`${PANEL} p-5 sm:p-6`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-950">
              Internship enrollment workflow
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Required approval and onboarding sequence.
            </p>
          </div>
          <ShieldCheck
            size={24}
            className="text-blue-600"
          />
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {WORKFLOW.map((step, index) => {
            const Icon = step.icon;
            return (
              <article
                key={step.title}
                className="rounded-xl border border-slate-200 p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                    <Icon size={19} />
                  </span>
                  <span className="text-xs font-semibold text-slate-400">
                    STEP {String(index + 1).padStart(2, "0")}
                  </span>
                </div>
                <h3 className="mt-4 text-sm font-bold text-slate-900">
                  {step.title}
                </h3>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  {step.description}
                </p>
              </article>
            );
          })}
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {[
            {
              label: "Plan selection",
              value: `${FLOW_LIMITS.selectionHours} hours`,
            },
            {
              label: "Payment checkout",
              value: `${FLOW_LIMITS.checkoutMinutes} minutes`,
            },
            {
              label: "Assessment credential validity",
              value: `${FLOW_LIMITS.credentialsDays} days`,
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl bg-slate-50 p-4"
            >
              <p className="text-xs font-medium text-slate-500">
                {item.label}
              </p>
              <p className="mt-1 text-xl font-bold text-slate-950">
                {item.value}
              </p>
            </div>
          ))}
        </div>
      </section>
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-950">
              Internship plans
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Read-only enrollment pricing policy.
            </p>
          </div>
          {data?.catalogStatus === "verified" && (
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700">
              <CheckCircle2 size={16} />
              Server catalog matches
            </span>
          )}
        </div>
        {data?.catalogStatus === "mismatch" && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            Server plan pricing or duration does not match
            the required internship policy. The cards below
            show the expected policy, not confirmed server
            prices.
          </div>
        )}
        {data?.catalogStatus === "unavailable" && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            The server catalog is unavailable. Showing
            expected policy values for reference only.
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-3">
          {PLANS.map((plan) => {
            const Icon = plan.icon;
            return (
              <article
                key={plan.code}
                className={`${PANEL} p-5 sm:p-6`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                    <Icon size={23} />
                  </span>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-600">
                    {plan.code}
                  </span>
                </div>
                <h3 className="mt-5 text-lg font-bold text-slate-950">
                  {plan.name}
                </h3>
                <p className="mt-3 text-3xl font-bold tracking-tight text-slate-950">
                  {formatMoney(plan.amount)}
                </p>
                <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-4 text-sm text-slate-600">
                  <CalendarDays size={17} />
                  {plan.days} calendar days · up to {Math.ceil(plan.days / 7)} Saturdays
                </div>
                <div className="mt-4 rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Global synchronized enrollments</p><p className="mt-1 text-xl font-bold">{formatNumber(permissionDenied(permissions, "internships") ? null : integer(data?.planCounts[plan.code]))}</p></div>
                <p className="mt-3 text-xs leading-5 text-slate-500">
                  Learning access begins after verified
                  enrollment and authorized dashboard
                  activation.
                </p>
              </article>
            );
          })}
        </div>
      </section>
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-950">
            Operations management
          </h2>
          {!permissionDenied(
            permissions,
            "settings",
          ) && (
            <Link
              prefetch={false} href="/student-admin/settings"
              className="text-sm font-semibold text-blue-600 hover:text-blue-800"
            >
              Workspace settings
            </Link>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {MODULES.map((module) => {
            const Icon = module.icon;
            const denied = permissionDenied(
              permissions,
              module.permission,
            );
            const content = (
              <>
                <span
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${module.color}`}
                >
                  <Icon size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-slate-900">
                    {module.title}
                  </h3>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    {module.description}
                  </p>
                  {denied && (
                    <p className="mt-2 text-xs font-semibold text-amber-700">
                      Main Admin permission required
                    </p>
                  )}
                </div>
                {denied ? (
                  <LockKeyhole
                    size={16}
                    className="shrink-0 text-slate-400"
                  />
                ) : (
                  <ChevronRight
                    size={17}
                    className="shrink-0 text-slate-400"
                  />
                )}
              </>
            );
            return denied ? (
              <article
                key={module.href}
                className={`${PANEL} flex items-start gap-3 p-4 opacity-70`}
              >
                {content}
              </article>
            ) : (
              <Link
                key={module.href}
                prefetch={false} href={module.href}
                className={`${PANEL} flex items-start gap-3 p-4 transition hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
              >
                {content}
              </Link>
            );
          })}
        </div>
      </section>
      <section className={`${PANEL} overflow-hidden`}>
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 p-5 sm:p-6 xl:flex-row xl:items-center">
          <div>
            <h2 className="text-lg font-bold text-slate-950">
              Student enrollment records
            </h2>
            <p
              aria-live="polite"
              className="mt-1 text-sm text-slate-500"
            >
              {loading
                ? "Synchronizing records..."
                : data
                  ? `${formatNumber(total)} ${
                      search || planFilter || paymentFilter ? "matching" : "available"
                    } records`
                  : "Records unavailable"}
            </p>
          </div>
          <form
            role="search"
            onSubmit={submitSearch}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 focus-within:border-blue-500 sm:min-w-[260px]">
              <Search
                size={17}
                className="shrink-0 text-slate-400"
              />
              <input
                type="search"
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
                placeholder="Name, email, Applicant ID or Intern ID"
                aria-label="Search students"
                className="w-full min-w-0 bg-transparent py-2 text-sm outline-none"
              />
              {(searchInput || search) && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear search"
                  className="rounded p-1 text-slate-500 hover:text-slate-900"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={loading}
              className={PRIMARY}
            >
              Search
            </button>
          </form>
        </div>
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <select aria-label="Internship plan filter" className={BUTTON} value={planFilter} onChange={(event) => { setPage(1); setPlanFilter(event.target.value); }}>
            <option value="">All plans</option>
            {PLANS.map((plan) => <option key={plan.code} value={plan.code}>{plan.name}</option>)}
          </select>
          <select aria-label="Payment status filter" className={BUTTON} value={paymentFilter} onChange={(event) => { setPage(1); setPaymentFilter(event.target.value); }}>
            <option value="">All payment statuses</option>
            {["paid", "pending", "failed", "expired", "refunded"].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>
        {search && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-5 py-3">
            <p className="break-all text-xs text-slate-600">
              Search results for{" "}
              <strong>{search}</strong>
            </p>
            <button
              type="button"
              onClick={clearSearch}
              className="text-xs font-semibold text-blue-600"
            >
              Clear search
            </button>
          </div>
        )}
        {inconsistentRecords > 0 && (
          <div
            role="status"
            className="flex items-start gap-2 border-b border-amber-100 bg-amber-50 px-5 py-3 text-xs leading-5 text-amber-800"
          >
            <AlertCircle
              size={16}
              className="shrink-0"
            />
            {formatNumber(inconsistentRecords)} student
            records on this page require an access-status
            review.
          </div>
        )}
        <div className="border-b border-slate-100 px-5 py-3 text-xs leading-5 text-slate-500">
          Payment and dashboard statuses shown here are
          reported enrollment data. Authoritative payment
          verification and access decisions are performed
          by the server.
        </div>
        {loading ? (
          <div
            role="status"
            aria-label="Loading student records"
            className="space-y-3 p-5"
          >
            {Array.from({ length: 5 }, (_, index) => (
              <div
                key={index}
                className="flex animate-pulse items-center gap-4 rounded-xl border border-slate-100 p-4"
              >
                <div className="h-11 w-11 rounded-xl bg-slate-100" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 rounded bg-slate-100" />
                  <div className="h-3 w-1/2 rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        ) : students.length > 0 ? (
          <StudentTable students={students} onDetail={data?.liveProgressAvailable && !permissionDenied(permissions, "students") ? setSelectedStudent : undefined} />
        ) : (
          <div className="flex flex-col items-center px-5 py-12 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
              <Users size={26} />
            </span>
            <h3 className="mt-4 text-sm font-bold text-slate-900">
              {!data
                ? "Student records unavailable"
                : search
                  ? "No matching students"
                  : "No enrollment records"}
            </h3>
            <p className="mt-2 max-w-sm text-sm leading-6 text-slate-500">
              {!data
                ? "Refresh the dashboard to retrieve records."
                : search
                  ? "Try another student name, email or ID."
                  : "Synchronized student records will appear here when available."}
            </p>
            {!data ? (
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void loadDashboard(true)}
                className={`${BUTTON} mt-5`}
              >
                Retry
              </button>
            ) : search ? (
              <button
                type="button"
                onClick={clearSearch}
                className={`${BUTTON} mt-5`}
              >
                Clear search
              </button>
            ) : !permissionDenied(
                permissions,
                "applications",
              ) ? (
              <Link
                prefetch={false} href="/student-admin/applications"
                className={`${BUTTON} mt-5`}
              >
                View applications
                <ArrowRight size={15} />
              </Link>
            ) : null}
          </div>
        )}
        {data && (
          <div className="flex flex-col justify-between gap-4 border-t border-slate-200 px-5 py-4 sm:flex-row sm:items-center">
            <p className="text-xs text-slate-500">
              {total === 0
                ? "No records available"
                : `Page ${page} of ${Math.max(
                    totalPages,
                    1,
                  )} · ${formatNumber(total)} records`}
            </p>
            <nav
              aria-label="Student record pagination"
              className="flex items-center justify-between gap-2"
            >
              <button
                type="button"
                disabled={refreshing || page <= 1}
                onClick={() =>
                  setPage((current) =>
                    Math.max(1, current - 1),
                  )
                }
                className={BUTTON}
              >
                <ChevronLeft size={16} />
                Previous
              </button>
              <span className="min-w-14 text-center text-xs font-semibold text-slate-600">
                {totalPages > 0
                  ? `${page} / ${totalPages}`
                  : "0 / 0"}
              </span>
              <button
                type="button"
                disabled={
                  refreshing ||
                  totalPages === 0 ||
                  page >= totalPages
                }
                onClick={() =>
                  setPage((current) =>
                    Math.min(totalPages, current + 1),
                  )
                }
                className={BUTTON}
              >
                Next
                <ChevronRight size={16} />
              </button>
            </nav>
          </div>
        )}
      </section>
      {selectedStudent && data?.liveProgressAvailable && students.some(student => student.id === selectedStudent.id) && !permissionDenied(permissions, "students") && <TrainingDetail key={`${selectedStudent.id}:${data.viewerId}:${data.permissionsVersion}:${data.certificatePolicy.canView === true}`} viewerId={data.viewerId} permissionsVersion={data.permissionsVersion} student={students.find(student => student.id === selectedStudent.id) ?? selectedStudent} onClose={() => setSelectedStudent(null)} />}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-5 text-xs text-slate-500">
        <span>CyberNet Technology — Student Operations</span>
        <span className="inline-flex items-center gap-2">
          <ShieldCheck size={15} />
          Server-authorized workspace
        </span>
      </footer>
    </main>
  );
}
