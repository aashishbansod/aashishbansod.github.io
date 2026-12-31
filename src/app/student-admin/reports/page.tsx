"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  ArrowDownToLine,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Code2,
  CreditCard,
  FileBarChart2,
  FileCheck2,
  FolderKanban,
  GraduationCap,
  Layers3,
  LockKeyhole,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  Wallet,
  XCircle,
} from "lucide-react";

type UnknownRecord = Record<string, unknown>;

function aggregateCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

type PlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";

type SourceKey =
  | "dashboard"
  | "students"
  | "applications"
  | "payments"
  | "tasks"
  | "coding"
  | "assessments"
  | "projects"
  | "certificates";

type SourceStatus =
  | "loading"
  | "ready"
  | "forbidden"
  | "error"
  | "rate-limited";

type ReportTab =
  | "overview"
  | "admissions"
  | "finance"
  | "learning"
  | "certificates"
  | "integrity";

type SourceResult = {
  status: SourceStatus;
  data: UnknownRecord;
  message: string;
  receivedAt: string | null;
  retryAt: number;
};

type ReportData = Record<SourceKey, SourceResult>;

type SourceConfiguration = {
  label: string;
  description: string;
  endpoint: string;
  href: string;
  permissions: readonly string[];
};

type MetricDefinition = {
  id: string;
  label: string;
  source: SourceKey;
  paths: readonly string[];
  type?: "number" | "money" | "percentage";
};

type ReportMetric = MetricDefinition & {
  value: number | null;
};

type PlanDefinition = {
  code: PlanCode;
  name: string;
  months: number;
  days: number;
  price: number;
  description: string;
  color: string;
  background: string;
  border: string;
};

type PlanReport = {
  plan: PlanDefinition;
  students: number | null;
  active: number | null;
  completed: number | null;
  expired: number | null;
  verifiedPayments: number | null;
  verifiedRevenue: number | null;
  issuedCertificates: number | null;
};

const PLANS: readonly PlanDefinition[] = [
  {
    code: "ONE_MONTH",
    name: "1 Month",
    months: 1,
    days: 30,
    price: 499,
    description: "Foundation internship",
    color: "text-blue-700",
    background: "bg-blue-50",
    border: "border-blue-200",
  },
  {
    code: "THREE_MONTHS",
    name: "3 Months",
    months: 3,
    days: 90,
    price: 999,
    description: "Professional internship",
    color: "text-violet-700",
    background: "bg-violet-50",
    border: "border-violet-200",
  },
  {
    code: "SIX_MONTHS",
    name: "6 Months",
    months: 6,
    days: 180,
    price: 1699,
    description: "Advanced internship",
    color: "text-emerald-700",
    background: "bg-emerald-50",
    border: "border-emerald-200",
  },
];

const SOURCES: Record<SourceKey, SourceConfiguration> = {
  dashboard: {
    label: "Dashboard",
    description: "Operational statistics and access context",
    endpoint: "/api/student-admin/dashboard?page=1&limit=1",
    href: "/student-admin/dashboard",
    permissions: ["dashboard"],
  },
  students: {
    label: "Students",
    description: "Student enrollment and internship lifecycle",
    endpoint: "/api/student-admin/students?page=1&limit=1",
    href: "/student-admin/students",
    permissions: ["students"],
  },
  applications: {
    label: "Applications",
    description: "Application review and approval pipeline",
    endpoint: "/api/student-admin/applications?page=1&limit=1",
    href: "/student-admin/applications",
    permissions: ["applications", "reviewVerifiedPayments"],
  },
  payments: {
    label: "Payments",
    description: "Payment records and financial reporting",
    endpoint: "/api/student-admin/payments?page=1&limit=1",
    href: "/student-admin/payments",
    permissions: ["payments"],
  },
  tasks: {
    label: "Learning Tasks",
    description: "Published tasks and submission reviews",
    endpoint: "/api/student-admin/tasks?page=1&limit=1",
    href: "/student-admin/tasks",
    permissions: ["internships", "manageInternshipTasks"],
  },
  coding: {
    label: "Coding",
    description: "Coding question bank and student submissions",
    endpoint: "/api/student-admin/coding?page=1&limit=1",
    href: "/student-admin/coding",
    permissions: ["internships", "manageInternshipCoding"],
  },
  assessments: {
    label: "Assessments",
    description: "Assessment configuration and reported results",
    endpoint: "/api/student-admin/assessments?page=1&limit=1",
    href: "/student-admin/assessments",
    permissions: ["internships", "manageInternshipAssessments"],
  },
  projects: {
    label: "Projects",
    description: "Project library, assignments and reviews",
    endpoint:
      "/api/student-admin/projects?view=overview&page=1&limit=1",
    href: "/student-admin/projects",
    permissions: ["internships", "manageInternshipProjects"],
  },
  certificates: {
    label: "Certificates",
    description: "Certificate eligibility and issuance workflow",
    endpoint: "/api/student-admin/certificates?page=1&limit=1",
    href: "/student-admin/certificates",
    permissions: ["certificates"],
  },
};

const SOURCE_KEYS = Object.keys(SOURCES) as SourceKey[];

const TABS: readonly {
  id: ReportTab;
  label: string;
}[] = [
  { id: "overview", label: "Overview" },
  { id: "admissions", label: "Admissions" },
  { id: "finance", label: "Finance" },
  { id: "learning", label: "Learning & Projects" },
  { id: "certificates", label: "Certificates" },
  { id: "integrity", label: "Data Integrity" },
];

const REFRESH_INTERVAL = 60_000;
const REQUEST_TIMEOUT = 25_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const REQUEST_CONCURRENCY = 3;

const METRICS: readonly MetricDefinition[] = [
  {
    id: "students",
    label: "Total Students",
    source: "students",
    paths: [
      "statistics.totalStudents",
      "stats.totalStudents",
      "statistics.total",
      "pagination.total",
      "total",
    ],
  },
  {
    id: "active",
    label: "Active Internships",
    source: "students",
    paths: [
      "statistics.activeInternships",
      "statistics.activeStudents",
      "stats.activeInternships",
      "stats.activeStudents",
    ],
  },
  {
    id: "completed",
    label: "Completed Internships",
    source: "students",
    paths: [
      "statistics.completedInternships",
      "statistics.completedStudents",
      "stats.completedInternships",
      "stats.completedStudents",
    ],
  },
  {
    id: "expired",
    label: "Expired Internships",
    source: "students",
    paths: [
      "statistics.expiredInternships",
      "stats.expiredInternships",
    ],
  },
  {
    id: "applications",
    label: "Applications in Student Admin",
    source: "applications",
    paths: [
      "statistics.totalApplications",
      "stats.totalApplications",
      "pagination.total",
      "total",
      "stats.total",
    ],
  },
  {
    id: "pendingApplications",
    label: "Applications Pending",
    source: "applications",
    paths: [
      "statistics.pendingApplications",
      "stats.pendingApplications",
      "stats.pendingReview",
      "stats.pending",
    ],
  },
  {
    id: "approvedApplications",
    label: "Approved Applications",
    source: "applications",
    paths: [
      "statistics.approvedApplications",
      "stats.approvedApplications",
      "stats.approved",
    ],
  },
  {
    id: "rejectedApplications",
    label: "Rejected Applications",
    source: "applications",
    paths: [
      "statistics.rejectedApplications",
      "stats.rejectedApplications",
      "stats.rejected",
    ],
  },
  {
    id: "assessmentPassed",
    label: "Entrance Assessments Passed",
    source: "students",
    paths: [
      "statistics.assessmentPassed",
      "statistics.assessmentPassedStudents",
      "stats.assessmentPassed",
    ],
  },
  {
    id: "operationsApproved",
    label: "Operations Approved",
    source: "students",
    paths: [
      "statistics.operationsApproved",
      "statistics.studentOpsApproved",
      "stats.operationsApproved",
    ],
  },
  {
    id: "dashboardActive",
    label: "Activated Dashboards",
    source: "students",
    paths: [
      "statistics.activeDashboards",
      "statistics.dashboardActivated",
      "stats.activeDashboards",
    ],
  },
  {
    id: "payments",
    label: "Payment Transactions",
    source: "payments",
    paths: [
      "statistics.totalPayments",
      "stats.totalPayments",
      "statistics.total",
      "stats.total",
      "pagination.total",
      "total",
    ],
  },
  {
    id: "successfulPayments",
    label: "Reported Successful Payments",
    source: "payments",
    paths: [
      "statistics.successfulPayments",
      "stats.successfulPayments",
      "stats.successful",
      "stats.success",
      "stats.paid",
    ],
  },
  {
    id: "verifiedPayments",
    label: "Verified Payments",
    source: "payments",
    paths: [
      "statistics.verifiedPayments",
      "statistics.verifiedSuccessfulPayments",
      "stats.verifiedPayments",
      "stats.verifiedSuccessfulPayments",
    ],
  },
  {
    id: "pendingPayments",
    label: "Pending Payments",
    source: "payments",
    paths: [
      "statistics.pendingPayments",
      "stats.pendingPayments",
      "stats.pending",
    ],
  },
  {
    id: "failedPayments",
    label: "Failed Payments",
    source: "payments",
    paths: [
      "statistics.failedPayments",
      "stats.failedPayments",
      "stats.failed",
    ],
  },
  {
    id: "refundedPayments",
    label: "Refunded Transactions",
    source: "payments",
    paths: [
      "statistics.refundedPayments",
      "stats.refundedPayments",
      "stats.refunded",
    ],
  },
  {
    id: "reconciliation",
    label: "Reconciliation Required",
    source: "payments",
    paths: [
      "statistics.reconciliationRequired",
      "stats.reconciliationRequired",
      "statistics.reconciliationRequiredPayments",
      "stats.reconciliationRequiredPayments",
    ],
  },
  {
    id: "reportedRevenue",
    label: "Reported Revenue",
    source: "payments",
    type: "money",
    paths: [
      "statistics.totalRevenue",
      "statistics.revenue",
      "stats.totalRevenue",
      "stats.revenue",
      "stats.successfulRevenue",
    ],
  },
  {
    id: "verifiedRevenue",
    label: "Verified Revenue",
    source: "payments",
    type: "money",
    paths: [
      "statistics.verifiedRevenue",
      "statistics.totalVerifiedRevenue",
      "stats.verifiedRevenue",
      "stats.totalVerifiedRevenue",
    ],
  },
  {
    id: "refundAmount",
    label: "Reported Refund Amount",
    source: "payments",
    type: "money",
    paths: [
      "statistics.totalRefundedAmount",
      "statistics.refundedAmount",
      "stats.totalRefundedAmount",
      "stats.refundedAmount",
    ],
  },
  {
    id: "netRevenue",
    label: "Verified Net Revenue",
    source: "payments",
    type: "money",
    paths: [
      "statistics.verifiedNetRevenue",
      "stats.verifiedNetRevenue",
    ],
  },
  {
    id: "tasks",
    label: "Learning Tasks",
    source: "tasks",
    paths: [
      "statistics.totalTasks",
      "stats.totalTasks",
      "stats.total",
    ],
  },
  {
    id: "publishedTasks",
    label: "Published Tasks",
    source: "tasks",
    paths: [
      "statistics.publishedTasks",
      "stats.publishedTasks",
      "stats.published",
    ],
  },
  {
    id: "taskReviews",
    label: "Task Reviews Pending",
    source: "tasks",
    paths: [
      "statistics.pendingReviews",
      "stats.pendingReviews",
      "stats.pendingSubmissions",
    ],
  },
  {
    id: "approvedTasks",
    label: "Approved Task Submissions",
    source: "tasks",
    paths: [
      "statistics.approvedSubmissions",
      "stats.approvedSubmissions",
    ],
  },
  {
    id: "codingQuestions",
    label: "Coding Questions",
    source: "coding",
    paths: [
      "statistics.totalQuestions",
      "stats.totalQuestions",
      "stats.total",
      "pagination.total",
    ],
  },
  {
    id: "codingSubmissions",
    label: "Coding Submissions",
    source: "coding",
    paths: [
      "statistics.totalSubmissions",
      "stats.totalSubmissions",
      "stats.submissions",
    ],
  },
  {
    id: "codingReviews",
    label: "Coding Reviews Pending",
    source: "coding",
    paths: [
      "statistics.pendingSubmissions",
      "stats.pendingSubmissions",
    ],
  },
  {
    id: "weeklyAssessments",
    label: "Weekly Assessments",
    source: "assessments",
    paths: [
      "statistics.totalAssessments",
      "stats.totalAssessments",
      "statistics.totalWeeklyAssessments",
      "stats.totalWeeklyAssessments",
    ],
  },
  {
    id: "assessmentSubmissions",
    label: "Assessment Submissions",
    source: "assessments",
    paths: [
      "statistics.totalSubmissions",
      "stats.totalSubmissions",
    ],
  },
  {
    id: "weeklyPassed",
    label: "Published Weekly Assessments",
    source: "assessments",
    paths: [
      "statistics.publishedAssessments",
      "stats.publishedAssessments",
    ],
  },
  {
    id: "attendance",
    label: "Average Attendance",
    source: "students",
    type: "percentage",
    paths: [
      "statistics.averageAttendancePercentage",
      "stats.averageAttendancePercentage",
    ],
  },
  {
    id: "learningProgress",
    label: "Average Learning Progress",
    source: "students",
    type: "percentage",
    paths: [
      "statistics.averageLearningProgress",
      "statistics.averageLearningProgressPercentage",
      "stats.averageLearningProgressPercentage",
    ],
  },
  {
    id: "projects",
    label: "Project Templates",
    source: "projects",
    paths: [
      "projectStatistics.total",
      "statistics.totalProjects",
      "stats.totalProjects",
      "total",
    ],
  },
  {
    id: "projectAssignments",
    label: "Project Submission Records",
    source: "projects",
    paths: [
      "assignmentStatistics.total",
      "statistics.totalAssignments",
      "stats.totalAssignments",
    ],
  },
  {
    id: "projectReviews",
    label: "Project Reviews Pending",
    source: "projects",
    paths: [
      "assignmentStatistics.submitted",
      "statistics.pendingReviews",
      "stats.pendingReviews",
    ],
  },
  {
    id: "approvedProjects",
    label: "Approved Projects",
    source: "projects",
    paths: [
      "assignmentStatistics.approved",
      "statistics.approvedAssignments",
      "stats.approvedAssignments",
    ],
  },
  {
    id: "certificateTotal",
    label: "Certificate Records",
    source: "certificates",
    paths: [
      "statistics.total",
      "stats.total",
      "pagination.total",
      "total",
    ],
  },
  {
    id: "certificateEligible",
    label: "Certificate Eligible",
    source: "certificates",
    paths: [
      "statistics.eligible",
      "stats.eligible",
    ],
  },
  {
    id: "certificateUnlocked",
    label: "Certificate Forms Unlocked",
    source: "certificates",
    paths: [
      "statistics.formUnlocked",
      "stats.formUnlocked",
    ],
  },
  {
    id: "certificateSubmitted",
    label: "Certificate Forms Submitted",
    source: "certificates",
    paths: [
      "statistics.formSubmitted",
      "stats.formSubmitted",
    ],
  },
  {
    id: "certificateVerified",
    label: "Certificate Forms Verified",
    source: "certificates",
    paths: [
      "statistics.formVerified",
      "stats.formVerified",
    ],
  },
  {
    id: "certificateIssued",
    label: "Certificates Issued",
    source: "certificates",
    paths: [
      "statistics.issued",
      "stats.issued",
    ],
  },
  {
    id: "certificatePending",
    label: "Certificates Pending",
    source: "certificates",
    paths: [
      "statistics.pending",
      "stats.pending",
    ],
  },
  {
    id: "certificateRevoked",
    label: "Certificates Revoked",
    source: "certificates",
    paths: [
      "statistics.revoked",
      "stats.revoked",
    ],
  },
  {
    id: "certificateEmailSent",
    label: "Certificate Emails Sent",
    source: "certificates",
    paths: [
      "statistics.emailSent",
      "stats.emailSent",
    ],
  },
  {
    id: "certificateEmailFailed",
    label: "Certificate Delivery Failures",
    source: "certificates",
    paths: [
      "statistics.emailFailed",
      "stats.emailFailed",
    ],
  },
];

const NUMBER_FORMAT = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});

const MONEY_FORMAT = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const DATE_FORMAT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const PERCENTAGE_FORMAT = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 1,
});

function asRecord(value: unknown): UnknownRecord {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return {};
  }

  return value as UnknownRecord;
}

function readPath(
  value: unknown,
  path: string,
): unknown {
  let current = value;

  for (const key of path.split(".")) {
    const record = asRecord(current);

    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      return undefined;
    }

    current = record[key];
  }

  return current;
}

function parseNumber(
  value: unknown,
  type: MetricDefinition["type"] = "number",
): number | null {
  let parsed: number;

  if (typeof value === "number") {
    parsed = value;
  } else if (
    typeof value === "string" &&
    /^\d+(?:\.\d+)?$/.test(value.trim())
  ) {
    parsed = Number(value.trim());
  } else {
    return null;
  }

  if (
    !Number.isFinite(parsed) ||
    parsed < 0 ||
    parsed > Number.MAX_SAFE_INTEGER
  ) {
    return null;
  }

  if (type === "number" && !Number.isSafeInteger(parsed)) {
    return null;
  }

  if (type === "percentage" && parsed > 100) {
    return null;
  }

  return parsed;
}

function readNumber(
  value: unknown,
  paths: readonly string[],
  type: MetricDefinition["type"] = "number",
): number | null {
  for (const path of paths) {
    const result = parseNumber(readPath(value, path), type);

    if (result !== null) {
      return result;
    }
  }

  return null;
}

function readMetric(
  source: SourceResult,
  definition: MetricDefinition,
): number | null {
  if (source.status !== "ready") {
    return null;
  }

  return readNumber(
    source.data,
    definition.paths,
    definition.type,
  );
}

function formatMetric(
  value: number | null,
  type: MetricDefinition["type"] = "number",
): string {
  if (value === null) {
    return "—";
  }

  if (type === "money") {
    return MONEY_FORMAT.format(value);
  }

  if (type === "percentage") {
    return `${PERCENTAGE_FORMAT.format(value)}%`;
  }

  return NUMBER_FORMAT.format(value);
}

function formatDate(value: string | null): string {
  if (!value) {
    return "Not synchronized";
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? `${DATE_FORMAT.format(date)} IST`
    : "Unavailable";
}

function normalizePlanCode(value: unknown): PlanCode | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if (
    normalized === "ONE_MONTH" ||
    normalized === "1_MONTH" ||
    normalized === "30_DAYS"
  ) {
    return "ONE_MONTH";
  }

  if (
    normalized === "THREE_MONTHS" ||
    normalized === "3_MONTHS" ||
    normalized === "90_DAYS"
  ) {
    return "THREE_MONTHS";
  }

  if (
    normalized === "SIX_MONTHS" ||
    normalized === "6_MONTHS" ||
    normalized === "180_DAYS"
  ) {
    return "SIX_MONTHS";
  }

  return null;
}

function createSource(
  status: SourceStatus = "loading",
  message = "",
  retryAt = 0,
): SourceResult {
  return {
    status,
    data: {},
    message,
    receivedAt: null,
    retryAt,
  };
}

function createReport(
  status: SourceStatus = "loading",
  message = "",
): ReportData {
  return Object.fromEntries(
    SOURCE_KEYS.map((key) => [
      key,
      createSource(status, message),
    ]),
  ) as ReportData;
}

function extractPermissions(
  data: UnknownRecord,
): Record<string, boolean> {
  const candidates = [
    readPath(data, "viewer.effectivePermissions"),
    data.effectivePermissions,
    data.permissions,
  ];

  const result: Record<string, boolean> = {};

  for (const candidate of candidates) {
    const record = asRecord(candidate);

    for (const [key, value] of Object.entries(record)) {
      if (
        /^[a-zA-Z][a-zA-Z0-9]{0,100}$/.test(key) &&
        typeof value === "boolean"
      ) {
        if (result[key] !== false) {
          result[key] = value;
        }
      }
    }
  }

  return result;
}

function mergePermissions(
  report: ReportData,
): Record<string, boolean> {
  const result: Record<string, boolean> = {};

  for (const key of SOURCE_KEYS) {
    const source = report[key];

    if (source.status !== "ready") {
      continue;
    }

    const permissions = extractPermissions(source.data);

    for (const [permission, value] of Object.entries(
      permissions,
    )) {
      if (result[permission] !== false) {
        result[permission] = value;
      }
    }
  }

  return result;
}

function isSourceDenied(
  key: SourceKey,
  permissions: Record<string, boolean>,
): boolean {
  return SOURCES[key].permissions.some(
    (permission) => permissions[permission] === false,
  );
}

function getRetryAt(response: Response): number {
  const header = response.headers.get("Retry-After");

  if (!header) {
    return Date.now() + REFRESH_INTERVAL;
  }

  if (/^\d+$/.test(header)) {
    const seconds = Number(header);

    return Date.now() + Math.min(
      Math.max(seconds, 1),
      3600,
    ) * 1000;
  }

  const timestamp = Date.parse(header);

  if (Number.isFinite(timestamp)) {
    return Math.min(
      Math.max(timestamp, Date.now() + 1000),
      Date.now() + 3_600_000,
    );
  }

  return Date.now() + REFRESH_INTERVAL;
}

async function readResponse(
  response: Response,
): Promise<UnknownRecord> {
  const contentType =
    response.headers.get("Content-Type") ?? "";

  if (!contentType.toLowerCase().includes("application/json")) {
    throw new Error("Invalid API response format.");
  }

  const contentLength = Number(
    response.headers.get("Content-Length") ?? "0",
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_RESPONSE_BYTES
  ) {
    throw new Error("Report response exceeds the allowed size.");
  }

  if (!response.body) {
    throw new Error("Empty API response.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });

  let size = 0;
  let body = "";

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) {
        break;
      }

      size += result.value.byteLength;

      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();

        throw new Error(
          "Report response exceeds the allowed size.",
        );
      }

      body += decoder.decode(result.value, {
        stream: true,
      });
    }

    body += decoder.decode();

    const parsed: unknown = JSON.parse(body);

    return asRecord(parsed);
  } finally {
    reader.releaseLock();
  }
}

function retainReportData(
  data: UnknownRecord,
): UnknownRecord {
  const allowed = [
    "statistics",
    "stats",
    "pagination",
    "total",
    "permissions",
    "effectivePermissions",
    "planStatistics",
    "internshipPlans",
    "domainStatistics",
    "projectStatistics",
    "assignmentStatistics",
    "categoryStatistics",
    "capabilities",
    "generatedAt",
  ];

  const result: UnknownRecord = {};

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      result[key] = data[key];
    }
  }

  result.viewer = {
    effectivePermissions: readPath(
      data,
      "viewer.effectivePermissions",
    ),
  };

  return result;
}

async function fetchSource(
  key: SourceKey,
  parentSignal: AbortSignal,
): Promise<{
  source: SourceResult;
  unauthorized: boolean;
}> {
  const controller = new AbortController();

  let timedOut = false;

  const abort = () => controller.abort();

  if (parentSignal.aborted) {
    controller.abort();
  } else {
    parentSignal.addEventListener("abort", abort, {
      once: true,
    });
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT);

  try {
    const response = await fetch(SOURCES[key].endpoint, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: {
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (response.status === 401) {
      return {
        source: createSource(
          "forbidden",
          "Your session has expired.",
        ),
        unauthorized: true,
      };
    }

    if (response.status === 403) {
      return {
        source: createSource(
          "forbidden",
          "Access is restricted by administrator permissions.",
        ),
        unauthorized: false,
      };
    }

    if (response.status === 429) {
      return {
        source: createSource(
          "rate-limited",
          "Request limit reached. Please wait before retrying.",
          getRetryAt(response),
        ),
        unauthorized: false,
      };
    }

    if (!response.ok) {
      return {
        source: createSource(
          "error",
          `Report source returned HTTP ${response.status}.`,
        ),
        unauthorized: false,
      };
    }

    const payload = await readResponse(response);

    if (payload.success !== true) {
      return {
        source: createSource(
          "error",
          "The API did not confirm a successful report response.",
        ),
        unauthorized: false,
      };
    }

    const data = asRecord(payload.data);

    if (Object.keys(data).length === 0) {
      return {
        source: createSource(
          "error",
          "The API returned an unsupported report structure.",
        ),
        unauthorized: false,
      };
    }

    const retained = retainReportData(data);
    const count = async (endpoint: string): Promise<number | null> => {
      try {
        const result = await fetch(endpoint, {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (!result.ok) return null;
        const body = await readResponse(result);
        if (body.success !== true) return null;
        const record = asRecord(body.data);
        return readNumber(record, ["total", "pagination.total"]);
      } catch {
        return null;
      }
    };
    if (key === "projects" && readPath(data, "permissions.evaluate") === true) {
      const base = "/api/student-admin/projects?view=submissions&page=1&limit=1";
      const total = await count(base);
      const submitted = await count(`${base}&status=submitted`);
      const approved = await count(`${base}&status=approved`);
      retained.assignmentStatistics = { total, submitted, approved };
    }

    return {
      source: {
        status: "ready",
        data: retained,
        message: "",
        receivedAt: new Date().toISOString(),
        retryAt: 0,
      },
      unauthorized: false,
    };
  } catch {
    return {
      source: createSource(
        "error",
        timedOut
          ? "The report request timed out."
          : parentSignal.aborted
            ? "The request was cancelled."
            : "Unable to connect to the report source.",
      ),
      unauthorized: false,
    };
  } finally {
    window.clearTimeout(timer);

    parentSignal.removeEventListener("abort", abort);
  }
}

function getPlanStatistics(
  source: SourceResult,
  planCode: PlanCode,
): UnknownRecord {
  if (source.status !== "ready") {
    return {};
  }

  const containers = [
    source.data.planStatistics,
    readPath(source.data, "statistics.planStatistics"),
    readPath(source.data, "stats.planStatistics"),
    readPath(source.data, "statistics.byPlan"),
    readPath(source.data, "stats.byPlan"),
  ];

  for (const container of containers) {
    if (Array.isArray(container)) {
      const matches = container.filter((item) => {
        const row = asRecord(item);

        return normalizePlanCode(
          row.planCode ?? row.code ?? row._id,
        ) === planCode;
      });

      if (matches.length === 1) {
        return asRecord(matches[0]);
      }

      if (matches.length > 1) {
        return {};
      }
    } else {
      const record = asRecord(container);
      const direct = asRecord(record[planCode]);

      if (Object.keys(direct).length > 0) {
        return direct;
      }
    }
  }

  return {};
}

function createPlanReports(
  report: ReportData,
): PlanReport[] {
  return PLANS.map((plan) => {
    const students = getPlanStatistics(
      report.students,
      plan.code,
    );

    const payments = getPlanStatistics(
      report.payments,
      plan.code,
    );

    const certificates = getPlanStatistics(
      report.certificates,
      plan.code,
    );

    return {
      plan,
      students: readNumber(students, [
        "totalStudents",
        "students",
        "total",
        "count",
      ]),
      active: readNumber(students, [
        "activeInternships",
        "activeStudents",
        "active",
      ]),
      completed: readNumber(students, [
        "completedInternships",
        "completedStudents",
        "completed",
      ]),
      expired: readNumber(students, [
        "expiredInternships",
        "expired",
      ]),
      verifiedPayments: readNumber(payments, [
        "verifiedPayments",
        "verifiedSuccessfulPayments",
      ]),
      verifiedRevenue: readNumber(
        payments,
        ["verifiedRevenue", "totalVerifiedRevenue"],
        "money",
      ),
      issuedCertificates: readNumber(certificates, [
        "issuedCertificates",
        "issued",
      ]),
    };
  });
}

function safeRatio(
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

  return (numerator / denominator) * 100;
}

function escapeCsvCell(
  value: string | number | null,
): string {
  let text = value === null
    ? "Unavailable"
    : String(value);

  if (
    /^[\s\uFEFF]*[=+\-@]/.test(text) ||
    /^[\t\r\n]/.test(text)
  ) {
    text = `'${text}`;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv(
  rows: ReadonlyArray<
    ReadonlyArray<string | number | null>
  >,
): void {
  const csv = rows
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\r\n");

  const blob = new Blob(["\uFEFF", csv], {
    type: "text/csv;charset=utf-8;",
  });

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  try {
    anchor.href = url;
    anchor.download =
      `cybernet-operations-report-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`;

    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();

    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }
}

function StatusBadge({
  status,
}: {
  status: SourceStatus;
}) {
  const configurations = {
    ready: {
      label: "Connected",
      classes:
        "border-emerald-200 bg-emerald-50 text-emerald-700",
      icon: CheckCircle2,
    },
    loading: {
      label: "Checking",
      classes:
        "border-slate-200 bg-slate-50 text-slate-600",
      icon: Activity,
    },
    forbidden: {
      label: "Restricted",
      classes:
        "border-amber-200 bg-amber-50 text-amber-700",
      icon: LockKeyhole,
    },
    error: {
      label: "Unavailable",
      classes:
        "border-rose-200 bg-rose-50 text-rose-700",
      icon: XCircle,
    },
    "rate-limited": {
      label: "Rate limited",
      classes:
        "border-orange-200 bg-orange-50 text-orange-700",
      icon: Clock3,
    },
  };

  const configuration = configurations[status];
  const Icon = configuration.icon;

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold ${configuration.classes}`}
    >
      <Icon
        size={12}
        className={
          status === "loading"
            ? "motion-safe:animate-pulse"
            : ""
        }
      />
      {configuration.label}
    </span>
  );
}

function MetricCard({
  label,
  value,
  description,
  icon: Icon,
  tone = "blue",
  type = "number",
  loading = false,
}: {
  label: string;
  value: number | null;
  description: string;
  icon: typeof Users;
  tone?: "blue" | "emerald" | "violet" | "amber";
  type?: MetricDefinition["type"];
  loading?: boolean;
}) {
  const tones = {
    blue: "bg-blue-50 text-blue-700",
    emerald: "bg-emerald-50 text-emerald-700",
    violet: "bg-violet-50 text-violet-700",
    amber: "bg-amber-50 text-amber-700",
  };

  return (
    <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition motion-safe:hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-500">
            {label}
          </p>

          <p className="mt-3 break-words text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">
            {loading ? "…" : formatMetric(value, type)}
          </p>

          <p className="mt-2 text-xs leading-5 text-slate-500">
            {description}
          </p>
        </div>

        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tones[tone]}`}
        >
          <Icon size={21} />
        </div>
      </div>
    </article>
  );
}

function SectionHeader({
  eyebrow,
  title,
  description,
  icon: Icon,
}: {
  eyebrow: string;
  title: string;
  description: string;
  icon: typeof Users;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-blue-700">
          {eyebrow}
        </p>

        <h2 className="mt-1 text-lg font-black tracking-tight text-slate-950 sm:text-xl">
          {title}
        </h2>

        <p className="mt-1 text-xs leading-5 text-slate-500">
          {description}
        </p>
      </div>

      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
        <Icon size={20} />
      </span>
    </div>
  );
}

function MiniMetric({
  label,
  value,
  type = "number",
}: {
  label: string;
  value: number | null;
  type?: MetricDefinition["type"];
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-100 bg-slate-50 p-3">
      <p className="text-[11px] font-semibold leading-4 text-slate-500">
        {label}
      </p>

      <p className="mt-2 break-words text-lg font-black text-slate-900">
        {formatMetric(value, type)}
      </p>
    </div>
  );
}

function ProgressBar({
  label,
  value,
  total,
  color = "bg-blue-600",
}: {
  label: string;
  value: number | null;
  total: number | null;
  color?: string;
}) {
  const percentage = safeRatio(value, total);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-semibold text-slate-600">
          {label}
        </span>

        <span className="font-bold text-slate-900">
          {formatMetric(value)}
          {percentage !== null
            ? ` · ${formatMetric(percentage, "percentage")}`
            : ""}
        </span>
      </div>

      <div
        className="h-2.5 overflow-hidden rounded-full bg-slate-100"
        role={percentage !== null ? "progressbar" : undefined}
        aria-label={label}
        aria-valuemin={percentage !== null ? 0 : undefined}
        aria-valuemax={percentage !== null ? 100 : undefined}
        aria-valuenow={percentage ?? undefined}
      >
        {percentage !== null ? (
          <div
            className={`h-full rounded-full transition-all duration-700 motion-reduce:transition-none ${color}`}
            style={{
              width: `${percentage}%`,
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function PlanCard({
  report,
  selected,
  onSelect,
}: {
  report: PlanReport;
  selected: boolean;
  onSelect: () => void;
}) {
  const { plan } = report;

  return (
    <article
      className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition ${
        selected
          ? `${plan.border} ring-2 ring-blue-100`
          : "border-slate-200"
      }`}
    >
      <div
        className={`border-b p-5 ${plan.background} ${plan.border}`}
      >
        <div className="flex items-center justify-between gap-3">
          <span
            className={`rounded-lg bg-white/80 px-2.5 py-1 text-[10px] font-extrabold ${plan.color}`}
          >
            {plan.days} DAYS
          </span>

          <GraduationCap
            size={21}
            className={plan.color}
          />
        </div>

        <h3 className="mt-4 text-xl font-black text-slate-950">
          {plan.name}
        </h3>

        <p className="mt-1 text-xs text-slate-600">
          {plan.description}
        </p>

        <p
          className={`mt-4 text-3xl font-black tracking-tight ${plan.color}`}
        >
          {MONEY_FORMAT.format(plan.price)}
        </p>

        <p className="mt-1 text-[11px] text-slate-500">
          Standard plan price
        </p>
      </div>

      <div className="space-y-4 p-5">
        <div className="grid grid-cols-2 gap-3">
          <MiniMetric
            label="Students"
            value={report.students}
          />

          <MiniMetric
            label="Active"
            value={report.active}
          />

          <MiniMetric
            label="Completed"
            value={report.completed}
          />

          <MiniMetric
            label="Expired"
            value={report.expired}
          />
        </div>

        <ProgressBar
          label="Completion"
          value={report.completed}
          total={report.students}
          color="bg-emerald-600"
        />

        <div className="space-y-3 border-t border-slate-100 pt-4 text-xs">
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">
              Verified payments
            </span>

            <strong className="text-slate-900">
              {formatMetric(report.verifiedPayments)}
            </strong>
          </div>

          <div className="flex justify-between gap-3">
            <span className="text-slate-500">
              Verified revenue
            </span>

            <strong className="text-emerald-700">
              {formatMetric(
                report.verifiedRevenue,
                "money",
              )}
            </strong>
          </div>

          <div className="flex justify-between gap-3">
            <span className="text-slate-500">
              Certificates issued
            </span>

            <strong className="text-slate-900">
              {formatMetric(report.issuedCertificates)}
            </strong>
          </div>
        </div>

        <button
          type="button"
          aria-pressed={selected}
          onClick={onSelect}
          className={`flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold transition ${
            selected
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          {selected ? "Selected plan" : "Select plan"}
          {selected ? (
            <CheckCircle2 size={14} />
          ) : (
            <ArrowUpRight size={14} />
          )}
        </button>
      </div>
    </article>
  );
}

function ReportPanel({
  title,
  eyebrow,
  description,
  icon,
  metrics,
  source,
  sourceKey,
}: {
  title: string;
  eyebrow: string;
  description: string;
  icon: typeof Users;
  metrics: ReportMetric[];
  source: SourceResult;
  sourceKey: SourceKey;
}) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <SectionHeader
        title={title}
        eyebrow={eyebrow}
        description={description}
        icon={icon}
      />

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {metrics.map((metric) => (
          <MiniMetric
            key={metric.id}
            label={metric.label}
            value={metric.value}
            type={metric.type}
          />
        ))}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
        <StatusBadge status={source.status} />

        {source.status === "ready" ? (
          <Link
            href={SOURCES[sourceKey].href}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 hover:text-blue-900"
          >
            Open section
            <ArrowUpRight size={14} />
          </Link>
        ) : null}
      </div>

      {source.message ? (
        <p className="mt-3 text-xs leading-5 text-slate-500">
          {source.message}
        </p>
      ) : null}
    </article>
  );
}

function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
      <FileBarChart2
        size={30}
        className="mx-auto text-slate-400"
      />

      <h3 className="mt-4 text-sm font-bold text-slate-800">
        {title}
      </h3>

      <p className="mx-auto mt-2 max-w-md text-xs leading-6 text-slate-500">
        {description}
      </p>
    </div>
  );
}

export default function StudentAdminReportsPage() {
  const [report, setReport] = useState<ReportData>(
    () => createReport(),
  );

  const [tab, setTab] = useState<ReportTab>("overview");

  const [selectedPlan, setSelectedPlan] = useState<
    PlanCode | "ALL"
  >("ALL");

  const [search, setSearch] = useState("");
  const [reportRange, setReportRange] = useState("30");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [aggregateReport, setAggregateReport] = useState<UnknownRecord | null>(null);
  const [aggregateError, setAggregateError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [pageError, setPageError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<string | null>(
    null,
  );

  const [autoRefresh, setAutoRefresh] = useState(true);

  const mountedRef = useRef(false);
  const runningRef = useRef(false);
  const blockedRef = useRef(false);
  const sequenceRef = useRef(0);

  const requestRef = useRef<AbortController | null>(
    null,
  );

  const reportRef = useRef<ReportData>(createReport());

  const loadReports = useCallback(
    async (silent = false) => {
      if (
        runningRef.current ||
        blockedRef.current ||
        !mountedRef.current
      ) {
        return;
      }

      runningRef.current = true;

      const sequence = ++sequenceRef.current;
      const controller = new AbortController();

      requestRef.current?.abort();
      requestRef.current = controller;

      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setPageError("");

      const isCurrent = () =>
        mountedRef.current &&
        sequenceRef.current === sequence &&
        !controller.signal.aborted;

      const clearAccess = (
        message: string,
        redirectToLogin = false,
      ) => {
        if (!isCurrent()) {
          return;
        }

        blockedRef.current = true;

        const empty = createReport(
          "forbidden",
          message,
        );

        reportRef.current = empty;

        setReport(empty);
        setLastUpdated(null);
        setAccessDenied(true);
        setPageError(message);
        setLoading(false);
        setRefreshing(false);

        controller.abort();

        if (redirectToLogin) {
          window.location.replace(
            "/login?mode=student-admin&next=%2Fstudent-admin%2Freports",
          );
        }
      };

      try {
        const previous = reportRef.current;

        if (
          previous.dashboard.status === "rate-limited" &&
          previous.dashboard.retryAt > Date.now()
        ) {
          setPageError(
            "The access verification service is rate limited. Please wait before refreshing.",
          );

          return;
        }

        const dashboard = await fetchSource(
          "dashboard",
          controller.signal,
        );

        if (!isCurrent()) {
          return;
        }

        if (dashboard.unauthorized) {
          clearAccess(
            "Your session has expired. Please sign in again.",
            true,
          );

          return;
        }

        if (dashboard.source.status === "forbidden") {
          clearAccess(
            "Your Student Operations access is restricted.",
          );

          return;
        }

        const next = createReport();

        next.dashboard = dashboard.source;

        if (dashboard.source.status !== "ready") {
          for (const key of SOURCE_KEYS) {
            if (key !== "dashboard") {
              next[key] = createSource(
                "error",
                "Waiting for access verification.",
              );
            }
          }

          reportRef.current = next;
          setReport(next);
          setLastUpdated(null);

          setPageError(
            "Unable to verify the reporting access context.",
          );

          return;
        }

        const permissions = extractPermissions(
          dashboard.source.data,
        );

        if (permissions.reports !== true) {
          clearAccess(
            "Reports access has been disabled by the Main Admin.",
          );

          return;
        }

        const aggregateParams = new URLSearchParams();
        if (reportRange === "custom") {
          if (!customFrom || !customTo) {
            setAggregateReport(null);
            setAggregateError("Choose both dates and apply a valid custom range.");
          } else {
            aggregateParams.set("from", customFrom);
            aggregateParams.set("to", customTo);
          }
        } else {
          aggregateParams.set("range", reportRange);
        }
        if (reportRange !== "custom" || (customFrom && customTo)) {
          try {
            const aggregateResponse = await fetch(`/api/student-admin/reports?${aggregateParams}`, {
              credentials: "same-origin",
              cache: "no-store",
              redirect: "error",
              headers: { Accept: "application/json" },
              signal: controller.signal,
            });
            const aggregatePayload = await readResponse(aggregateResponse);
            if (aggregateResponse.status === 401) {
              clearAccess("Your session has expired. Please sign in again.", true);
              return;
            }
            if (aggregateResponse.status === 403) {
              setAggregateReport(null);
              setAggregateError("Aggregate report access is restricted by your current permissions.");
            } else if (!aggregateResponse.ok || aggregatePayload.success !== true) {
              throw new Error(typeof aggregatePayload.message === "string" ? aggregatePayload.message : "Aggregate reports are unavailable.");
            } else {
              const data = asRecord(aggregatePayload.data);
              if (Object.keys(data).length === 0) throw new Error("Aggregate report response is incomplete.");
              setAggregateReport(data);
              setAggregateError("");
            }
          } catch (cause) {
            if (isCurrent()) {
              setAggregateReport(null);
              setAggregateError(cause instanceof Error ? cause.message : "Aggregate reports are unavailable.");
            }
          }
        }

        const remaining = SOURCE_KEYS.filter(
          (key) => key !== "dashboard",
        );

        let index = 0;

        const worker = async () => {
          while (
            index < remaining.length &&
            isCurrent()
          ) {
            const key = remaining[index++];

            if (isSourceDenied(key, permissions)) {
              next[key] = createSource(
                "forbidden",
                "The required section permissions are disabled.",
              );

              continue;
            }

            if (
              previous[key].status === "rate-limited" &&
              previous[key].retryAt > Date.now()
            ) {
              next[key] = previous[key];
              continue;
            }

            const result = await fetchSource(
              key,
              controller.signal,
            );

            if (!isCurrent()) {
              return;
            }

            if (result.unauthorized) {
              clearAccess(
                "Your session has expired. Please sign in again.",
                true,
              );

              return;
            }

            next[key] = result.source;
          }
        };

        await Promise.all(
          Array.from(
            {
              length: Math.min(
                REQUEST_CONCURRENCY,
                remaining.length,
              ),
            },
            () => worker(),
          ),
        );

        if (!isCurrent()) {
          return;
        }

        const effectivePermissions =
          mergePermissions(next);

        if (effectivePermissions.reports !== true) {
          clearAccess(
            "Reports access has been disabled by the Main Admin.",
          );

          return;
        }

        for (const key of SOURCE_KEYS) {
          if (isSourceDenied(key, effectivePermissions)) {
            next[key] = createSource(
              "forbidden",
              "Access is restricted by current permissions.",
            );
          }
        }

        reportRef.current = next;

        setReport(next);
        setAccessDenied(false);
        setLastUpdated(new Date().toISOString());

        const availableSources = SOURCE_KEYS.filter(
          (key) =>
            key !== "dashboard" &&
            next[key].status === "ready",
        );

        if (availableSources.length === 0) {
          setPageError(
            "No operational report sources are currently available.",
          );
        }
      } catch {
        if (isCurrent()) {
          const empty = createReport(
            "error",
            "Report synchronization failed.",
          );

          reportRef.current = empty;

          setReport(empty);
          setLastUpdated(null);
          setPageError(
            "Unable to synchronize reports. Please try again.",
          );
        }
      } finally {
        if (sequenceRef.current === sequence) {
          runningRef.current = false;

          if (mountedRef.current) {
            setLoading(false);
            setRefreshing(false);
          }
        }
      }
    },
    [reportRange, customFrom, customTo],
  );

  useEffect(() => {
    mountedRef.current = true;
    blockedRef.current = false;

    const initialLoad = window.setTimeout(() => {
      void loadReports();
    }, 0);

    return () => {
      window.clearTimeout(initialLoad);
      mountedRef.current = false;
      runningRef.current = false;
      sequenceRef.current += 1;

      requestRef.current?.abort();
    };
  }, [loadReports]);

  useEffect(() => {
    if (!autoRefresh || accessDenied) {
      return;
    }

    const refresh = () => {
      if (document.visibilityState === "visible") {
        void loadReports(true);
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

    return () => {
      window.clearInterval(timer);

      document.removeEventListener(
        "visibilitychange",
        refresh,
      );
    };
  }, [autoRefresh, accessDenied, loadReports]);

  const permissions = useMemo(
    () => mergePermissions(report),
    [report],
  );

  const metrics = useMemo<ReportMetric[]>(
    () =>
      METRICS.map((definition) => ({
        ...definition,
        value: readMetric(
          report[definition.source],
          definition,
        ),
      })),
    [report],
  );

  const metricMap = useMemo(
    () =>
      Object.fromEntries(
        metrics.map((metric) => [
          metric.id,
          metric,
        ]),
      ) as Record<string, ReportMetric>,
    [metrics],
  );

  const getValue = (id: string): number | null =>
    metricMap[id]?.value ?? null;

  const getMetrics = (
    ids: readonly string[],
  ): ReportMetric[] =>
    ids.flatMap((id) =>
      metricMap[id] ? [metricMap[id]] : [],
    );

  const planReports = useMemo(
    () => createPlanReports(report),
    [report],
  );

  const visiblePlans = useMemo(
    () =>
      selectedPlan === "ALL"
        ? planReports
        : planReports.filter(
            (item) => item.plan.code === selectedPlan,
          ),
    [planReports, selectedPlan],
  );

  const readyCount = SOURCE_KEYS.filter(
    (key) => report[key].status === "ready",
  ).length;

  const restrictedCount = SOURCE_KEYS.filter(
    (key) => report[key].status === "forbidden",
  ).length;

  const unavailableCount = SOURCE_KEYS.filter(
    (key) =>
      report[key].status === "error" ||
      report[key].status === "rate-limited",
  ).length;

  const canExport =
    !loading &&
    !refreshing &&
    !accessDenied &&
    permissions.reports === true &&
    report.dashboard.status === "ready" &&
    metrics.some((metric) => metric.value !== null);

  const aggregateOverview = asRecord(aggregateReport?.overview);
  const aggregatePayments = asRecord(aggregateReport?.payments);
  const aggregateTasks = asRecord(aggregateReport?.tasks);
  const aggregateCoding = asRecord(aggregateReport?.coding);
  const aggregateProjects = asRecord(aggregateReport?.projects);
  const aggregateAssessments = asRecord(aggregateReport?.weeklyAssessments);
  const dailyRevenue = Array.isArray(aggregatePayments.dailyRevenue)
    ? aggregatePayments.dailyRevenue.map(asRecord).filter((item) => typeof item.period === "string" && typeof item.revenue === "number" && Number.isFinite(item.revenue) && item.revenue >= 0)
    : [];
  const maxDailyRevenue = Math.max(0, ...dailyRevenue.map((item) => Number(item.revenue)));

  const filteredMetrics = useMemo(() => {
    const query = search.trim().toLowerCase();

    const allowedSources: Record<
      ReportTab,
      readonly SourceKey[]
    > = {
      overview: SOURCE_KEYS,
      admissions: ["students", "applications"],
      finance: ["payments"],
      learning: [
        "students",
        "tasks",
        "coding",
        "assessments",
        "projects",
      ],
      certificates: ["certificates"],
      integrity: SOURCE_KEYS,
    };

    return metrics.filter((metric) => {
      if (
        !allowedSources[tab].includes(metric.source)
      ) {
        return false;
      }

      if (!query) {
        return true;
      }

      return (
        metric.label.toLowerCase().includes(query) ||
        SOURCES[metric.source].label
          .toLowerCase()
          .includes(query)
      );
    });
  }, [metrics, search, tab]);

  const handleExport = () => {
    if (
      !canExport ||
      blockedRef.current ||
      runningRef.current
    ) {
      return;
    }

    const rows: Array<
      Array<string | number | null>
    > = [
      [
        "Section",
        "Metric",
        "Value",
        "Unit",
        "Scope",
        "Source status",
      ],
      ...filteredMetrics.map((metric) => [
        SOURCES[metric.source].label,
        metric.label,
        metric.value,
        metric.type === "money"
          ? "INR"
          : metric.type === "percentage"
            ? "Percent"
            : "Count",
        "API-reported aggregate",
        report[metric.source].status,
      ]),
    ];

    for (const item of visiblePlans) {
      const plan = item.plan;

      rows.push(
        [
          "Plan",
          `${plan.name} standard price`,
          plan.price,
          "INR",
          plan.code,
          "Reference configuration",
        ],
        [
          "Plan",
          `${plan.name} duration`,
          plan.days,
          "Days",
          plan.code,
          "Reference configuration",
        ],
        [
          "Plan",
          `${plan.name} students`,
          item.students,
          "Count",
          plan.code,
          report.students.status,
        ],
        [
          "Plan",
          `${plan.name} active internships`,
          item.active,
          "Count",
          plan.code,
          report.students.status,
        ],
        [
          "Plan",
          `${plan.name} completed internships`,
          item.completed,
          "Count",
          plan.code,
          report.students.status,
        ],
        [
          "Plan",
          `${plan.name} expired internships`,
          item.expired,
          "Count",
          plan.code,
          report.students.status,
        ],
        [
          "Plan",
          `${plan.name} verified payments`,
          item.verifiedPayments,
          "Count",
          plan.code,
          report.payments.status,
        ],
        [
          "Plan",
          `${plan.name} verified revenue`,
          item.verifiedRevenue,
          "INR",
          plan.code,
          report.payments.status,
        ],
        [
          "Plan",
          `${plan.name} issued certificates`,
          item.issuedCertificates,
          "Count",
          plan.code,
          report.certificates.status,
        ],
      );
    }

    if (aggregateReport) {
      const aggregateFinance = asRecord(aggregateReport.payments);
      rows.push(
        ["Training", "Total task submissions", aggregateCount(asRecord(aggregateReport.tasks).totalSubmissions), "Count", "Selected date range", "Aggregate API"],
        ["Training", "Pending task reviews", aggregateCount(asRecord(aggregateReport.tasks).pendingReviews), "Count", "Selected date range", "Aggregate API"],
        ["Training", "Coding submissions", aggregateCount(asRecord(asRecord(aggregateReport.coding).submissions).total), "Count", "Selected date range", "Aggregate API"],
        ["Training", "Completed weekly assessments", aggregateCount(asRecord(aggregateReport.weeklyAssessments).completed), "Count", "Selected date range", "Aggregate API"],
        ["Projects", "Submitted projects", aggregateCount(asRecord(aggregateReport.projects).submissions), "Count", "Selected date range", "Aggregate API"],
        ["Certificates", "Issued certificates", aggregateCount(asRecord(aggregateReport.certificates).issued), "Count", "All current records", "Aggregate API"],
        ["Finance", "Verified captured revenue", aggregateFinance.available === true && typeof aggregateFinance.revenue === "number" ? aggregateFinance.revenue : null, "INR", "Verified captured orders", aggregateFinance.available === true ? "Aggregate API" : "Restricted"],
      );
    }

    rows.push(
      [
        "Metadata",
        "Report synchronized at",
        lastUpdated,
        "UTC",
        "Snapshot",
        "Client synchronization",
      ],
      [
        "Metadata",
        "Connected sources",
        readyCount,
        "Count",
        "Snapshot",
        "Client synchronization",
      ],
      [
        "Metadata",
        "Report period",
        reportRange === "custom" ? `${customFrom} to ${customTo} Asia/Kolkata` : `Last ${reportRange} days`,
        "",
        "Selected reporting window",
        "",
      ],
    );

    for (const key of SOURCE_KEYS) {
      rows.push([
        "Source health",
        SOURCES[key].label,
        report[key].receivedAt,
        "UTC",
        "Source synchronization",
        report[key].status,
      ]);
    }

    downloadCsv(rows);
  };

  const renderPanel = (
    sourceKey: SourceKey,
    title: string,
    eyebrow: string,
    description: string,
    icon: typeof Users,
    ids: readonly string[],
  ) => (
    <ReportPanel
      key={sourceKey}
      title={title}
      eyebrow={eyebrow}
      description={description}
      icon={icon}
      metrics={getMetrics(ids)}
      source={report[sourceKey]}
      sourceKey={sourceKey}
    />
  );

  if (accessDenied) {
    return (
      <main className="flex min-h-[75vh] items-center justify-center bg-slate-50 p-5">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
            <LockKeyhole size={30} />
          </div>

          <h1 className="mt-5 text-2xl font-black text-slate-950">
            Reports Access Restricted
          </h1>

          <p
            role="alert"
            className="mt-3 text-sm leading-6 text-slate-500"
          >
            {pageError ||
              "Contact the Main Admin to review your reporting permissions."}
          </p>

          <div className="mt-6 flex flex-col gap-3">
            <Link
              href="/student-admin/dashboard"
              className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700"
            >
              Return to Dashboard
            </Link>

            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              Recheck Access
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f4f7fc] px-4 py-6 text-slate-900 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1600px] space-y-6">
        <header className="overflow-hidden rounded-3xl border border-blue-100 bg-gradient-to-br from-white via-blue-50 to-white text-slate-950 shadow-sm">
          <div className="relative overflow-hidden p-6 sm:p-8">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-24 -top-32 h-96 w-96 rounded-full bg-blue-500/10 blur-3xl"
            />

            <div className="relative flex flex-col justify-between gap-6 xl:flex-row xl:items-center">
              <div className="flex items-start gap-4">
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-blue-700 text-white shadow-lg">
                  <FileBarChart2 size={27} />
                </span>

                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-blue-700">
                    CyberNet Careers
                  </p>

                  <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">
                    Reports & Analytics
                  </h1>

                  <p className="mt-2 max-w-2xl text-xs leading-6 text-slate-600 sm:text-sm">
                    Centralized Student Operations reporting
                    across admissions, verified payments,
                    internship plans, learning performance,
                    projects and certificates.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={loading || refreshing}
                  onClick={() => void loadReports(true)}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-blue-200 bg-white px-4 text-xs font-bold text-blue-800 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw
                    size={15}
                    className={
                      loading || refreshing
                        ? "motion-safe:animate-spin"
                        : ""
                    }
                  />

                  {loading || refreshing
                    ? "Synchronizing"
                    : "Refresh Reports"}
                </button>

                <button
                  type="button"
                  disabled={!canExport}
                  onClick={handleExport}
                  title={
                    canExport
                      ? "Export aggregate report"
                      : "Explicit reports permission and available metrics are required."
                  }
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ArrowDownToLine size={15} />
                  Export CSV
                </button>
                <button
                  type="button"
                  disabled={!canExport}
                  onClick={() => window.print()}
                  title="Open the secure browser print dialog and choose Save as PDF"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-blue-200 bg-white px-4 text-xs font-bold text-blue-800 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Save PDF
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-xs sm:px-8">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-600">
              <ShieldCheck
                size={16}
                className="text-emerald-600"
              />

              {permissions.reports === true
                ? "Reports permission confirmed"
                : "Section-level API access"}
            </span>

            <span className="inline-flex items-center gap-2 text-slate-500">
              <CalendarClock size={15} />

              {formatDate(lastUpdated)}
            </span>

            <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-600">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(event) =>
                  setAutoRefresh(event.target.checked)
                }
                className="h-4 w-4 rounded accent-blue-600"
              />

              Auto refresh
            </label>
          </div>
        </header>

        <section aria-label="Report scope and live aggregates" className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-44 flex-1 text-xs font-bold text-slate-700">Reporting period
              <select aria-label="Reporting period" value={reportRange} onChange={(event) => setReportRange(event.target.value)} className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium">
                <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="180">Last 180 days</option><option value="365">Last 365 days</option><option value="custom">Custom IST range</option>
              </select>
            </label>
            {reportRange === "custom" && <>
              <label className="text-xs font-bold text-slate-700">From (IST)<input aria-label="Report start date" type="date" value={customFrom} max={customTo || undefined} onChange={(event) => setCustomFrom(event.target.value)} className="mt-1 block rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>
              <label className="text-xs font-bold text-slate-700">To (IST)<input aria-label="Report end date" type="date" value={customTo} min={customFrom || undefined} max={new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })} onChange={(event) => setCustomTo(event.target.value)} className="mt-1 block rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>
            </>}
            <p className="ml-auto text-xs text-slate-500">Times and date buckets use Asia/Kolkata. Placement is excluded while locked.</p>
          </div>
          {aggregateError && <p role="status" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{aggregateError}</p>}
          {aggregateReport && <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Enrolled students" value={aggregateCount(aggregateOverview.totalStudents)} description="Live Student Operations records" icon={Users} tone="blue" />
            <MetricCard label="Active internships" value={aggregateCount(aggregateOverview.activeStudents)} description="Authorized dashboard enrollments" icon={Activity} tone="emerald" />
            <MetricCard label="Task submissions" value={aggregateCount(aggregateTasks.totalSubmissions)} description={`${aggregateCount(aggregateTasks.pendingReviews)} awaiting review`} icon={BookOpenCheck} tone="violet" />
            <MetricCard label="Project submissions" value={aggregateCount(aggregateProjects.submissions)} description={`${aggregateCount(aggregateProjects.pendingReviews)} awaiting review`} icon={FolderKanban} tone="amber" />
          </div>}
          {aggregateReport && <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-4"><p className="text-xs font-bold text-slate-600">Verified captured revenue</p><p className="mt-2 text-xl font-black text-slate-950">{aggregatePayments.available === true && typeof aggregatePayments.revenue === "number" ? MONEY_FORMAT.format(aggregatePayments.revenue) : "Restricted"}</p><p className="mt-1 text-xs text-slate-500">Deduplicated by gateway order; only captured, verified and unreconciled payments.</p></div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-4"><p className="text-xs font-bold text-slate-600">Payment queue</p><p className="mt-2 text-sm font-semibold">Pending {aggregatePayments.available === true ? aggregateCount(aggregatePayments.pending) : "Restricted"} · Failed {aggregatePayments.available === true ? aggregateCount(aggregatePayments.failed) : "Restricted"}</p><p className="mt-1 text-xs text-slate-500">Refunded {aggregatePayments.available === true ? aggregateCount(aggregatePayments.refunded) : "Restricted"} · Reconciliation {aggregatePayments.available === true ? aggregateCount(aggregatePayments.reconciled) : "Restricted"}</p></div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-4"><p className="text-xs font-bold text-slate-600">Training activity</p><p className="mt-2 text-sm font-semibold">Coding {aggregateCount(asRecord(aggregateCoding.submissions).total)} · Weekly assessments {aggregateCount(aggregateAssessments.completed)}</p><p className="mt-1 text-xs text-slate-500">Manual review and submitted assessment counts.</p></div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-4"><p className="text-xs font-bold text-slate-600">Daily verified revenue</p>{dailyRevenue.length ? <div className="mt-3 flex h-12 items-end gap-1" aria-label="Daily revenue chart">{dailyRevenue.slice(-30).map((item) => <span key={String(item.period)} title={`${item.period}: ${MONEY_FORMAT.format(Number(item.revenue))}`} className="min-w-1 flex-1 rounded-t bg-blue-600" style={{ height: `${Math.max(4, maxDailyRevenue ? Number(item.revenue) / maxDailyRevenue * 100 : 0)}%` }} />)}</div> : <p className="mt-2 text-sm text-slate-500">No verified revenue in this range.</p>}</div>
          </div>}
        </section>

        {pageError ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4"
          >
            <AlertCircle
              size={20}
              className="mt-0.5 shrink-0 text-rose-600"
            />

            <div>
              <p className="text-sm font-bold text-rose-900">
                Report synchronization notice
              </p>

              <p className="mt-1 text-xs leading-6 text-rose-800">
                {pageError}
              </p>
            </div>
          </div>
        ) : null}

        {!loading &&
        (unavailableCount > 0 ||
          restrictedCount > 0) ? (
          <div
            role="status"
            className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4"
          >
            <AlertCircle
              size={19}
              className="mt-0.5 shrink-0 text-amber-700"
            />

            <div>
              <p className="text-sm font-bold text-amber-900">
                Partial reporting availability
              </p>

              <p className="mt-1 text-xs leading-6 text-amber-800">
                {unavailableCount} unavailable and{" "}
                {restrictedCount} restricted sources.
                Missing statistics are displayed as a dash,
                never as an assumed zero.
              </p>
            </div>
          </div>
        ) : null}

        <section
          aria-label="Report summary"
          aria-busy={loading || refreshing}
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          <MetricCard
            label="Total Students"
            value={getValue("students")}
            description="Student directory aggregate"
            icon={Users}
            tone="blue"
            loading={loading}
          />

          <MetricCard
            label="Active Internships"
            value={getValue("active")}
            description="Reported active enrollment records"
            icon={GraduationCap}
            tone="violet"
            loading={loading}
          />

          <MetricCard
            label="Verified Revenue"
            value={getValue("verifiedRevenue")}
            description="Explicitly verified payment aggregate"
            icon={Wallet}
            tone="emerald"
            type="money"
            loading={loading}
          />

          <MetricCard
            label="Certificates Issued"
            value={getValue("certificateIssued")}
            description="Reported certificate issuance records"
            icon={BadgeCheck}
            tone="amber"
            loading={loading}
          />
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
          <nav
            aria-label="Report categories"
            className="flex gap-2 overflow-x-auto"
          >
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={tab === item.id}
                onClick={() => {
                  setTab(item.id);
                  setSearch("");
                }}
                className={`shrink-0 rounded-xl px-4 py-3 text-xs font-bold transition ${
                  tab === item.id
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </section>

        {tab === "overview" ? (
          <>
            <section className="space-y-4">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-blue-700">
                    Internship plans
                  </p>

                  <h2 className="mt-1 text-xl font-black text-slate-950">
                    Plan-wise Performance
                  </h2>

                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Standard plan configuration and
                    server-reported plan statistics.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedPlan("ALL")}
                  className={`rounded-xl border px-4 py-2.5 text-xs font-bold ${
                    selectedPlan === "ALL"
                      ? "border-blue-200 bg-blue-50 text-blue-700"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  All Plans
                </button>
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                {planReports.map((item) => (
                  <PlanCard
                    key={item.plan.code}
                    report={item}
                    selected={
                      selectedPlan === item.plan.code
                    }
                    onSelect={() =>
                      setSelectedPlan(
                        selectedPlan === item.plan.code
                          ? "ALL"
                          : item.plan.code,
                      )
                    }
                  />
                ))}
              </div>
            </section>

            <section className="grid gap-4 xl:grid-cols-2">
              <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <SectionHeader
                  eyebrow="Admissions"
                  title="Application Pipeline"
                  description="Application counts and review progress."
                  icon={GraduationCap}
                />

                <div className="mt-5 grid grid-cols-2 gap-3">
                  <MiniMetric
                    label="Applications"
                    value={getValue("applications")}
                  />

                  <MiniMetric
                    label="Approved"
                    value={getValue(
                      "approvedApplications",
                    )}
                  />
                </div>

                <div className="mt-6 space-y-5">
                  <ProgressBar
                    label="Approved applications"
                    value={getValue(
                      "approvedApplications",
                    )}
                    total={getValue("applications")}
                    color="bg-emerald-600"
                  />

                  <ProgressBar
                    label="Pending applications"
                    value={getValue(
                      "pendingApplications",
                    )}
                    total={getValue("applications")}
                    color="bg-amber-500"
                  />

                  <ProgressBar
                    label="Rejected applications"
                    value={getValue(
                      "rejectedApplications",
                    )}
                    total={getValue("applications")}
                    color="bg-rose-500"
                  />
                </div>
              </article>

              <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <SectionHeader
                  eyebrow="Internship lifecycle"
                  title="Enrollment Performance"
                  description="Reported enrollment status distribution."
                  icon={BarChart3}
                />

                <div className="mt-5 grid grid-cols-2 gap-3">
                  <MiniMetric
                    label="Active"
                    value={getValue("active")}
                  />

                  <MiniMetric
                    label="Completed"
                    value={getValue("completed")}
                  />
                </div>

                <div className="mt-6 space-y-5">
                  <ProgressBar
                    label="Active students"
                    value={getValue("active")}
                    total={getValue("students")}
                  />

                  <ProgressBar
                    label="Completed students"
                    value={getValue("completed")}
                    total={getValue("students")}
                    color="bg-emerald-600"
                  />

                  <ProgressBar
                    label="Expired internships"
                    value={getValue("expired")}
                    total={getValue("students")}
                    color="bg-amber-500"
                  />
                </div>
              </article>
            </section>

            <section className="grid gap-4 xl:grid-cols-2">
              {renderPanel(
                "payments",
                "Financial Performance",
                "Finance",
                "Payment statistics reported by the financial API.",
                CreditCard,
                [
                  "payments",
                  "verifiedPayments",
                  "verifiedRevenue",
                  "reportedRevenue",
                  "refundAmount",
                  "reconciliation",
                ],
              )}

              {renderPanel(
                "certificates",
                "Certificate Performance",
                "Recognition",
                "Eligibility, issuance and delivery statistics.",
                FileCheck2,
                [
                  "certificateEligible",
                  "certificatePending",
                  "certificateIssued",
                  "certificateRevoked",
                  "certificateEmailSent",
                  "certificateEmailFailed",
                ],
              )}
            </section>
          </>
        ) : null}

        {tab === "admissions" ? (
          <section className="grid gap-4 xl:grid-cols-2">
            {renderPanel(
              "applications",
              "Application Management",
              "Admissions",
              "Application review and selection statistics.",
              GraduationCap,
              [
                "applications",
                "pendingApplications",
                "approvedApplications",
                "rejectedApplications",
              ],
            )}

            {renderPanel(
              "students",
              "Student Enrollment",
              "Student operations",
              "Assessment, enrollment and dashboard activation.",
              Users,
              [
                "students",
                "assessmentPassed",
                "operationsApproved",
                "dashboardActive",
                "active",
                "completed",
                "expired",
              ],
            )}
          </section>
        ) : null}

        {tab === "finance" ? (
          <>
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard
                label="Reported Revenue"
                value={getValue("reportedRevenue")}
                description="Revenue reported by the payment API"
                icon={Wallet}
                type="money"
              />

              <MetricCard
                label="Verified Revenue"
                value={getValue("verifiedRevenue")}
                description="Explicit verified revenue aggregate"
                icon={ShieldCheck}
                type="money"
                tone="emerald"
              />

              <MetricCard
                label="Refund Amount"
                value={getValue("refundAmount")}
                description="Reported refunded amount"
                icon={CreditCard}
                type="money"
                tone="amber"
              />

              <MetricCard
                label="Verified Net Revenue"
                value={getValue("netRevenue")}
                description="Server-reported verified net revenue"
                icon={BarChart3}
                type="money"
                tone="violet"
              />
            </section>

            {renderPanel(
              "payments",
              "Payment Ledger Summary",
              "Transaction integrity",
              "Payment success is kept separate from explicit verification evidence.",
              CreditCard,
              [
                "payments",
                "successfulPayments",
                "verifiedPayments",
                "pendingPayments",
                "failedPayments",
                "refundedPayments",
                "reconciliation",
              ],
            )}

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <SectionHeader
                eyebrow="Financial controls"
                title="Revenue Reporting Policy"
                description="Financial values are not estimated from enrollment counts."
                icon={ShieldCheck}
              />

              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {[
                  "Plan prices are reference configuration, not recorded revenue.",
                  "Successful transactions are not automatically classified as verified.",
                  "Refund and reconciliation values require explicit API statistics.",
                  "Net revenue is displayed only when supplied by the financial API.",
                ].map((message) => (
                  <div
                    key={message}
                    className="flex items-start gap-3 rounded-xl border border-slate-100 bg-slate-50 p-4"
                  >
                    <CheckCircle2
                      size={16}
                      className="mt-0.5 shrink-0 text-blue-600"
                    />

                    <p className="text-xs leading-5 text-slate-600">
                      {message}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </>
        ) : null}

        {tab === "learning" ? (
          <section className="grid gap-4 xl:grid-cols-2">
            {renderPanel(
              "students",
              "Learning & Attendance",
              "Student performance",
              "Server-reported learning and attendance averages.",
              Activity,
              [
                "learningProgress",
                "attendance",
                "active",
                "completed",
              ],
            )}

            {renderPanel(
              "tasks",
              "Learning Task Operations",
              "Daily learning",
              "Task publication and review workload.",
              BookOpenCheck,
              [
                "tasks",
                "publishedTasks",
                "taskReviews",
                "approvedTasks",
              ],
            )}

            {renderPanel(
              "coding",
              "Coding Practice & Review",
              "Technical learning",
              "Coding question bank and submission statistics.",
              Code2,
              [
                "codingQuestions",
                "codingSubmissions",
                "codingReviews",
              ],
            )}

            {renderPanel(
              "assessments",
              "Weekly Assessment Reports",
              "Weekly learning",
              "Available assessment and attempt statistics.",
              FileCheck2,
              [
                "weeklyAssessments",
                "assessmentSubmissions",
                "weeklyPassed",
              ],
            )}

            {renderPanel(
              "projects",
              "Project Submission Review",
              "Practical learning",
              "Project library and manual ZIP submission reviews.",
              FolderKanban,
              [
                "projects",
                "projectAssignments",
                "projectReviews",
                "approvedProjects",
              ],
            )}

          </section>
        ) : null}

        {tab === "certificates" ? (
          <>
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <SectionHeader
                eyebrow="Certificate lifecycle"
                title="Certificate Workflow"
                description="Workflow stages are displayed only when reported by the certificate API."
                icon={BadgeCheck}
              />

              <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                {[
                  {
                    label: "Eligibility",
                    metric: "certificateEligible",
                  },
                  {
                    label: "Form Unlocked",
                    metric: "certificateUnlocked",
                  },
                  {
                    label: "Form Submitted",
                    metric: "certificateSubmitted",
                  },
                  {
                    label: "Form Verified",
                    metric: "certificateVerified",
                  },
                  {
                    label: "Certificate Issued",
                    metric: "certificateIssued",
                  },
                ].map((step, index) => (
                  <div
                    key={step.metric}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-xs font-black text-blue-700">
                      {String(index + 1).padStart(2, "0")}
                    </span>

                    <p className="mt-3 text-xs font-semibold text-slate-600">
                      {step.label}
                    </p>

                    <p className="mt-2 text-2xl font-black text-slate-950">
                      {formatMetric(
                        getValue(step.metric),
                      )}
                    </p>
                  </div>
                ))}
              </div>

              <p className="mt-4 text-xs leading-5 text-slate-500">
                These are reported workflow counts, not
                independent certificate eligibility decisions.
              </p>
            </section>

            {renderPanel(
              "certificates",
              "Certificate Delivery & Records",
              "Credentials",
              "Certificate records, issuance and email delivery.",
              FileCheck2,
              [
                "certificateTotal",
                "certificatePending",
                "certificateIssued",
                "certificateRevoked",
                "certificateEmailSent",
                "certificateEmailFailed",
              ],
            )}
          </>
        ) : null}

        {tab === "integrity" ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <SectionHeader
              eyebrow="Main Admin controls"
              title="Reporting Access & Integrity"
              description="Current reporting access and API response availability."
              icon={ShieldCheck}
            />

            <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <MiniMetric
                label="Connected Sources"
                value={readyCount}
              />

              <MiniMetric
                label="Restricted Sources"
                value={restrictedCount}
              />

              <MiniMetric
                label="Unavailable Sources"
                value={unavailableCount}
              />

              <MiniMetric
                label="Total Sources"
                value={SOURCE_KEYS.length}
              />
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {[
                {
                  label: "Reports Permission",
                  value: permissions.reports,
                },
                {
                  label: "Student Directory",
                  value: permissions.students,
                },
                {
                  label: "Financial Reports",
                  value: permissions.payments,
                },
                {
                  label: "Application Review",
                  value: permissions.applications,
                },
                {
                  label: "Learning Management",
                  value: permissions.manageInternshipTasks,
                },
                {
                  label: "Project Management",
                  value: permissions.manageInternshipProjects,
                },
                {
                  label: "Certificate Management",
                  value: permissions.certificates,
                },
                {
                  label: "Certificate Review",
                  value: permissions.reviewCertificates,
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
                >
                  <span className="text-xs font-semibold text-slate-700">
                    {item.label}
                  </span>

                  <span
                    className={`rounded-full px-3 py-1 text-[10px] font-bold ${
                      item.value === true
                        ? "bg-emerald-50 text-emerald-700"
                        : item.value === false
                          ? "bg-rose-50 text-rose-700"
                          : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {item.value === true
                      ? "Granted"
                      : item.value === false
                        ? "Restricted"
                        : "Not advertised"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 p-5 sm:p-6">
            <SectionHeader
              eyebrow="Detailed reporting"
              title="Plan Report Summary"
              description="Plan selection applies to this table and the plan portion of the CSV export."
              icon={Layers3}
            />

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedPlan("ALL")}
                aria-pressed={selectedPlan === "ALL"}
                className={`rounded-lg px-3 py-2 text-xs font-bold ${
                  selectedPlan === "ALL"
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                All Plans
              </button>

              {PLANS.map((plan) => (
                <button
                  key={plan.code}
                  type="button"
                  aria-pressed={
                    selectedPlan === plan.code
                  }
                  onClick={() =>
                    setSelectedPlan(plan.code)
                  }
                  className={`rounded-lg px-3 py-2 text-xs font-bold ${
                    selectedPlan === plan.code
                      ? "bg-blue-600 text-white"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {plan.name}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  {[
                    "Plan",
                    "Duration",
                    "Price",
                    "Students",
                    "Active",
                    "Completed",
                    "Expired",
                    "Verified Payments",
                    "Verified Revenue",
                    "Certificates",
                  ].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      className="whitespace-nowrap px-5 py-4 font-bold"
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {visiblePlans.map((item) => (
                  <tr
                    key={item.plan.code}
                    className="transition hover:bg-slate-50"
                  >
                    <th
                      scope="row"
                      className="whitespace-nowrap px-5 py-4 font-bold text-slate-900"
                    >
                      {item.plan.name}
                    </th>

                    <td className="px-5 py-4 text-slate-600">
                      {item.plan.days} days
                    </td>

                    <td className="px-5 py-4 font-bold text-slate-900">
                      {MONEY_FORMAT.format(
                        item.plan.price,
                      )}
                    </td>

                    <td className="px-5 py-4">
                      {formatMetric(item.students)}
                    </td>

                    <td className="px-5 py-4 text-blue-700">
                      {formatMetric(item.active)}
                    </td>

                    <td className="px-5 py-4 text-emerald-700">
                      {formatMetric(item.completed)}
                    </td>

                    <td className="px-5 py-4 text-amber-700">
                      {formatMetric(item.expired)}
                    </td>

                    <td className="px-5 py-4">
                      {formatMetric(
                        item.verifiedPayments,
                      )}
                    </td>

                    <td className="whitespace-nowrap px-5 py-4 font-bold text-emerald-700">
                      {formatMetric(
                        item.verifiedRevenue,
                        "money",
                      )}
                    </td>

                    <td className="px-5 py-4">
                      {formatMetric(
                        item.issuedCertificates,
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="border-t border-slate-100 px-5 py-4 text-xs leading-5 text-slate-500">
            Plan statistics are read from API aggregates.
            Missing plan statistics are not calculated
            from paginated student records.
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col justify-between gap-4 border-b border-slate-100 p-5 sm:p-6 lg:flex-row lg:items-center">
            <SectionHeader
              eyebrow="Operational data"
              title="Detailed Metrics"
              description="Search aggregate metrics within the selected report category."
              icon={FileBarChart2}
            />

            <div className="relative w-full lg:max-w-xs">
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />

              <input
                type="search"
                value={search}
                maxLength={120}
                onChange={(event) =>
                  setSearch(event.target.value)
                }
                placeholder="Search report metrics..."
                aria-label="Search report metrics"
                className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 text-xs outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
              />
            </div>
          </div>

          {filteredMetrics.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[650px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th
                      scope="col"
                      className="px-5 py-4 font-bold"
                    >
                      Metric
                    </th>

                    <th
                      scope="col"
                      className="px-5 py-4 font-bold"
                    >
                      Source
                    </th>

                    <th
                      scope="col"
                      className="px-5 py-4 font-bold"
                    >
                      Value
                    </th>

                    <th
                      scope="col"
                      className="px-5 py-4 font-bold"
                    >
                      Status
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filteredMetrics.map((metric) => (
                    <tr
                      key={metric.id}
                      className="hover:bg-slate-50"
                    >
                      <th
                        scope="row"
                        className="px-5 py-4 font-semibold text-slate-800"
                      >
                        {metric.label}
                      </th>

                      <td className="px-5 py-4 text-slate-500">
                        {SOURCES[metric.source].label}
                      </td>

                      <td className="whitespace-nowrap px-5 py-4 font-black text-slate-900">
                        {formatMetric(
                          metric.value,
                          metric.type,
                        )}
                      </td>

                      <td className="px-5 py-4">
                        {report[metric.source].status ===
                          "ready" &&
                        metric.value === null ? (
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-500">
                            Not reported
                          </span>
                        ) : (
                          <StatusBadge
                            status={
                              report[metric.source].status
                            }
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-5">
              <EmptyState
                title="No matching report metrics"
                description="Try a different search term or select another report category."
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-4 text-xs text-slate-500">
            <span>
              {filteredMetrics.length} report metrics
            </span>

            <span>
              API default reporting period
            </span>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <SectionHeader
            eyebrow="System connectivity"
            title="Report Source Health"
            description="Latest API connectivity and permission status for each reporting section."
            icon={Activity}
          />

          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {SOURCE_KEYS.map((key) => {
              const source = report[key];
              const configuration = SOURCES[key];

              return (
                <article
                  key={key}
                  className="rounded-xl border border-slate-200 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-bold text-slate-900">
                      {configuration.label}
                    </p>

                    <StatusBadge status={source.status} />
                  </div>

                  <p className="mt-2 text-[11px] leading-5 text-slate-500">
                    {configuration.description}
                  </p>

                  {source.message ? (
                    <p className="mt-2 text-[11px] leading-5 text-slate-500">
                      {source.message}
                    </p>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <span className="text-[10px] text-slate-400">
                      {formatDate(source.receivedAt)}
                    </span>

                    {source.status === "ready" ? (
                      <Link
                        href={configuration.href}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900"
                      >
                        Open
                        <ArrowUpRight size={12} />
                      </Link>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-500">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck
                size={15}
                className="text-emerald-600"
              />

              Read-only aggregate reporting
            </span>

            <span className="inline-flex items-center gap-2">
              <Clock3 size={15} />

              {autoRefresh
                ? "Refresh every 60 seconds"
                : "Automatic refresh disabled"}
            </span>

            <span className="font-semibold">
              {readyCount}/{SOURCE_KEYS.length} sources connected
            </span>
          </div>
        </section>

        <footer className="flex flex-col justify-between gap-2 px-1 pb-4 text-[11px] leading-5 text-slate-400 sm:flex-row">
          <span>
            CyberNet Careers · Student Operations Reports
          </span>

          <span>
            All financial and operational metrics depend
            on authorized API responses.
          </span>
        </footer>
      </div>
    </main>
  );
}
