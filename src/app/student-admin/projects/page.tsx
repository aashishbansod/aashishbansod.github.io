"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock3,
  CloudUpload,
  Download,
  Eye,
  FileArchive,
  FileCheck2,
  FolderKanban,
  GraduationCap,
  LayoutGrid,
  LockKeyhole,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";

const API_URL = "/api/student-admin/projects";
const PAGE_SIZE = 20;
const REFRESH_INTERVAL = 30000;
const REQUEST_TIMEOUT = 25000;
const UPLOAD_TIMEOUT = 120000;
const MAX_FILE_SIZE = 100 * 1024 * 1024;

const PLANS = [
  {
    code: "ONE_MONTH",
    name: "1 Month",
    durationDays: 30,
    durationMonths: 1,
    amount: 499,
  },
  {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationDays: 90,
    durationMonths: 3,
    amount: 999,
  },
  {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationDays: 180,
    durationMonths: 6,
    amount: 1699,
  },
] as const;

type PlanCode = (typeof PLANS)[number]["code"];

type ProjectTab =
  | "overview"
  | "library"
  | "assignments"
  | "submissions"
  | "certificate";

type ProjectKind = "Major" | "Minor";

type JsonRecord = Record<string, unknown>;

type Permissions = {
  internships: boolean;
  manageInternshipProjects: boolean;
  reviewCertificates: boolean;
  reports: boolean;
  viewAuditHistory: boolean;
};

type Capabilities = {
  projectCreation: boolean;
  secureFileStorage: boolean;
  projectAssignment: boolean;
  submissionReview: boolean;
  certificateVerification: boolean;
  studentDashboardSynchronization: boolean;
  secureDownload: boolean;
};

type Domain = {
  name: string;
  planCodes: PlanCode[];
};

type ProjectRecord = {
  id: string;
  title: string;
  kind: ProjectKind | null;
  domain: string;
  planCodes: PlanCode[];
  description: string;
  instructions: string;
  status: string;
  fileName: string;
  fileSize: number | null;
  resourceAvailable: boolean;
  studentId: string;
  internId: string;
  studentName: string;
  email: string;
  assignmentId: string;
  progress: number | null;
  marks: number | null;
  maximumMarks: number | null;
  assignedCount: number | null;
  submittedCount: number | null;
  approvedCount: number | null;
  assignedAt: string | null;
  dueAt: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  internshipStartedAt: string | null;
  internshipEndsAt: string | null;
  internshipCompleted: boolean;
  verifiedPayment: boolean;
  operationsApproved: boolean;
  dashboardActive: boolean;
  requiredProjectsApproved: boolean;
  certificateEligible: boolean;
  repositoryUrl: string;
  deploymentUrl: string;
  feedback: string;
  reviewAllowed: boolean;
};

type Statistics = {
  totalProjects: number | null;
  assignedProjects: number | null;
  pendingReviews: number | null;
  approvedProjects: number | null;
  certificateProjects: number | null;
};

type Directory = {
  records: ProjectRecord[];
  statistics: Statistics;
  permissions: Permissions;
  capabilities: Capabilities;
  domains: Domain[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  generatedAt: string | null;
};

type ProjectForm = {
  title: string;
  kind: ProjectKind;
  domain: string;
  planCodes: PlanCode[];
  description: string;
  instructions: string;
  maximumMarks: string;
  availableFromDay: string;
  dueDay: string;
};

const EMPTY_PERMISSIONS: Permissions = {
  internships: false,
  manageInternshipProjects: false,
  reviewCertificates: false,
  reports: false,
  viewAuditHistory: false,
};

const EMPTY_CAPABILITIES: Capabilities = {
  projectCreation: false,
  secureFileStorage: false,
  projectAssignment: false,
  submissionReview: false,
  certificateVerification: false,
  studentDashboardSynchronization: false,
  secureDownload: false,
};

const EMPTY_STATISTICS: Statistics = {
  totalProjects: null,
  assignedProjects: null,
  pendingReviews: null,
  approvedProjects: null,
  certificateProjects: null,
};

const TABS = [
  {
    id: "overview",
    label: "Overview",
    icon: LayoutGrid,
  },
  {
    id: "library",
    label: "Project Library",
    icon: FolderKanban,
  },
  {
    id: "assignments",
    label: "Assignments",
    icon: Users,
  },
  {
    id: "submissions",
    label: "Submissions",
    icon: FileCheck2,
  },
  {
    id: "certificate",
    label: "Certificate Projects",
    icon: Award,
  },
] as const;

const LIFECYCLE = [
  {
    title: "Create project resources",
    description:
      "Prepare domain-specific Major and Minor project packages with instructions and evaluation requirements.",
    icon: CloudUpload,
  },
  {
    title: "Validate student eligibility",
    description:
      "The server must verify payment, operations approval, internship plan, domain and dashboard access.",
    icon: ShieldCheck,
  },
  {
    title: "Assign project",
    description:
      "Assign eligible project resources within the student's verified internship period.",
    icon: Users,
  },
  {
    title: "Review submissions",
    description:
      "Review source code, documentation, demonstration links and completion evidence.",
    icon: FileCheck2,
  },
  {
    title: "Certificate verification",
    description:
      "Verify internship completion and all required project approvals before certificate processing.",
    icon: Award,
  },
] as const;

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700",
  published: "bg-blue-50 text-blue-700",
  active: "bg-blue-50 text-blue-700",
  assigned: "bg-indigo-50 text-indigo-700",
  not_started: "bg-slate-100 text-slate-600",
  in_progress: "bg-blue-50 text-blue-700",
  submitted: "bg-violet-50 text-violet-700",
  under_review: "bg-amber-50 text-amber-700",
  approved: "bg-emerald-50 text-emerald-700",
  revision_required: "bg-orange-50 text-orange-700",
  rejected: "bg-rose-50 text-rose-700",
  completed: "bg-emerald-50 text-emerald-700",
  overdue: "bg-rose-50 text-rose-700",
  archived: "bg-slate-100 text-slate-600",
  unknown: "bg-slate-100 text-slate-600",
};

const PANEL =
  "rounded-2xl border border-slate-200 bg-white shadow-sm";

const INPUT =
  "min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-50 disabled:cursor-not-allowed disabled:bg-slate-100";

const PRIMARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-45";

const SECONDARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-45";

class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function asRecord(value: unknown): JsonRecord {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function text(value: unknown, maximum = 10000): string {
  return typeof value === "string"
    ? value.trim().slice(0, maximum)
    : "";
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0
    ? value
    : null;
}

function integerValue(value: unknown): number | null {
  const parsed = numberValue(value);

  return parsed !== null && Number.isSafeInteger(parsed)
    ? parsed
    : null;
}

function percentage(value: unknown): number | null {
  const parsed = numberValue(value);

  return parsed !== null && parsed <= 100
    ? parsed
    : null;
}

function dateValue(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const parsed = new Date(value);

  return Number.isFinite(parsed.getTime())
    ? parsed.toISOString()
    : null;
}

function formatDate(value: string | null): string {
  if (!value) {
    return "—";
  }

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function formatNumber(value: number | null): string {
  return value === null
    ? "—"
    : new Intl.NumberFormat("en-IN").format(value);
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatBytes(value: number | null): string {
  if (value === null) {
    return "—";
  }

  if (value < 1024) {
    return `${value} B`;
  }

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }

  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeKey(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizePlan(value: unknown): PlanCode | null {
  const normalized = text(value, 40)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  switch (normalized) {
    case "ONE_MONTH":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
      return "ONE_MONTH";

    case "THREE_MONTHS":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
      return "THREE_MONTHS";

    case "SIX_MONTHS":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
      return "SIX_MONTHS";

    default:
      return null;
  }
}

function normalizePlans(value: unknown): PlanCode[] {
  const values = Array.isArray(value)
    ? value
    : value
      ? [value]
      : [];

  const plans = new Set<PlanCode>();

  for (const item of values) {
    const row = asRecord(item);

    const code = normalizePlan(
      typeof item === "string"
        ? item
        : row.code ?? row.planCode,
    );

    if (code) {
      plans.add(code);
    }
  }

  return PLANS.filter((plan) =>
    plans.has(plan.code),
  ).map((plan) => plan.code);
}

function normalizeKind(value: unknown): ProjectKind | null {
  const normalized = text(value, 30).toLowerCase();

  if (
    normalized === "major" ||
    normalized === "major_project" ||
    normalized === "final"
  ) {
    return "Major";
  }

  if (
    normalized === "minor" ||
    normalized === "minor_project" ||
    normalized === "mini"
  ) {
    return "Minor";
  }

  return null;
}

function normalizeStatus(value: unknown): string {
  const normalized = text(value, 60)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  return Object.prototype.hasOwnProperty.call(
    STATUS_STYLES,
    normalized,
  )
    ? normalized
    : "unknown";
}

function statusLabel(value: string): string {
  return value
    .split("_")
    .map(
      (part) =>
        part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join(" ");
}

function safeExternalUrl(value: unknown): string {
  const raw = text(value, 2048);

  if (!raw) {
    return "";
  }

  try {
    const url = new URL(raw);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) {
      return "";
    }

    return url.href;
  } catch {
    return "";
  }
}

function validIdentifier(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,150}$/.test(value);
}

function normalizePermissions(value: unknown): Permissions {
  const row = asRecord(value);

  return {
    internships: row.internships === true,
    manageInternshipProjects:
      row.manageInternshipProjects === true,
    reviewCertificates: row.reviewCertificates === true,
    reports: row.reports === true,
    viewAuditHistory: row.viewAuditHistory === true,
  };
}
function normalizeCapabilities(value: unknown): Capabilities {
  const row = asRecord(value);

  return {
    projectCreation:
      row.projectCreation === true ||
      row.createProject === true,

    secureFileStorage:
      row.secureFileStorage === true ||
      (
        row.privateStorageConfigured === true &&
        row.archiveUpload === true
      ),

    projectAssignment:
      row.projectAssignment === true ||
      row.projectAssignments === true,

    submissionReview:
      row.submissionReview === true,

    certificateVerification:
      row.certificateVerification === true,

    studentDashboardSynchronization:
      row.studentDashboardSynchronization === true ||
      row.automaticOperationsSynchronization === true,

    secureDownload:
      row.secureDownload === true ||
      (
        row.privateStorageConfigured === true &&
        row.archiveDownload === true
      ),
  };
}

function normalizeStatistics(value: unknown): Statistics {
  const row = asRecord(value);

  return {
    totalProjects: integerValue(
      row.totalProjects ?? row.projectTemplates,
    ),
    assignedProjects: integerValue(
      row.assignedProjects ?? row.totalAssignments,
    ),
    pendingReviews: integerValue(
      row.pendingReviews ?? row.pendingSubmissions,
    ),
    approvedProjects: integerValue(row.approvedProjects),
    certificateProjects: integerValue(
      row.certificateProjects,
    ),
  };
}

function normalizeDomains(value: unknown): Domain[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const domains = new Map<string, Domain>();

  for (const item of value) {
    const row = asRecord(item);

    if (
      row.isActive === false ||
      row.enabled === false ||
      row.status === "inactive" ||
      row.status === "closed"
    ) {
      continue;
    }

    const name = text(
      row.domain ?? row.name ?? row.domainName,
      180,
    );

    const planCodes = normalizePlans(
      row.eligiblePlanCodes ??
        row.availablePlans ??
        row.planCodes ??
        row.planCode,
    );

    if (!name || !planCodes.length) {
      continue;
    }

    const key = normalizeKey(name);
    const previous = domains.get(key);

    domains.set(key, {
      name: previous?.name ?? name,
      planCodes: Array.from(
        new Set([
          ...(previous?.planCodes ?? []),
          ...planCodes,
        ]),
      ),
    });
  }

  return Array.from(domains.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

function normalizeProject(value: unknown): ProjectRecord {
  const row = asRecord(value);
  const student = asRecord(row.student);
  const project = asRecord(row.project);
  const resource = asRecord(row.resource);
  const eligibility = asRecord(row.eligibility);
  const review = asRecord(row.review);

  return {
    id: text(row.id ?? row._id, 150),

    title:
      text(
        row.title ??
          row.projectName ??
          project.title,
        180,
      ) || "Untitled project",

    kind: normalizeKind(
      row.kind ??
        row.projectKind ??
        row.projectType ??
        project.kind,
    ),

    domain: text(
      row.domain ??
        row.track ??
        project.domain,
      180,
    ),

    planCodes: normalizePlans(
      row.planCodes ??
        row.eligiblePlanCodes ??
        row.planCode ??
        project.planCodes,
    ),

    description: text(
      row.description ?? project.description,
      5000,
    ),

    instructions: text(
      row.instructions ?? project.instructions,
      20000,
    ),

    status: normalizeStatus(row.status),

    fileName: text(
      row.fileName ?? resource.fileName,
      255,
    ),

    fileSize: integerValue(
      row.fileSize ?? resource.fileSize,
    ),

    resourceAvailable:
      row.resourceAvailable === true ||
      resource.available === true,

    studentId: text(
      row.studentId ?? student.studentId,
      150,
    ),

    internId: text(
      row.internId ??
        row.dashboardStudentId ??
        student.internId,
      150,
    ),

    studentName: text(
      row.studentName ??
        row.fullName ??
        student.fullName,
      180,
    ),

    email: text(row.email ?? student.email, 254),

    assignmentId: text(row.assignmentId, 150),

    progress: percentage(
      row.progress ?? row.progressPercentage,
    ),

    marks: numberValue(
      row.marks ?? review.marks,
    ),

    maximumMarks: numberValue(
      row.maximumMarks ??
        row.totalMarks ??
        project.maximumMarks,
    ),

    assignedCount: integerValue(row.assignedCount),

    submittedCount: integerValue(row.submittedCount),

    approvedCount: integerValue(row.approvedCount),

    assignedAt: dateValue(row.assignedAt),

    dueAt: dateValue(row.dueAt ?? row.deadline),

    submittedAt: dateValue(row.submittedAt),

    reviewedAt: dateValue(
      row.reviewedAt ?? review.reviewedAt,
    ),

    createdAt: dateValue(row.createdAt),

    updatedAt: dateValue(row.updatedAt),

    internshipStartedAt: dateValue(
      row.internshipStartedAt ??
        student.internshipStartedAt,
    ),

    internshipEndsAt: dateValue(
      row.internshipEndsAt ??
        student.internshipEndsAt,
    ),

    internshipCompleted:
      eligibility.internshipCompleted === true,

    verifiedPayment:
      eligibility.verifiedPayment === true,

    operationsApproved:
      eligibility.operationsApproved === true,

    dashboardActive:
      eligibility.dashboardActive === true,

    requiredProjectsApproved:
      eligibility.requiredProjectsApproved === true,

    certificateEligible:
      eligibility.certificateEligible === true,

    repositoryUrl: safeExternalUrl(
      row.repositoryUrl ?? row.githubUrl,
    ),

    deploymentUrl: safeExternalUrl(
      row.deploymentUrl ?? row.liveUrl,
    ),

    feedback: text(
      row.feedback ?? review.feedback,
      5000,
    ),

    reviewAllowed: row.reviewAllowed === true,
  };
}

function parseDirectory(
  payload: JsonRecord,
  tab: ProjectTab,
): Directory {
  if (payload.success !== true) {
    throw new ApiError(
      "The project API returned an unsuccessful response.",
      502,
    );
  }

  const data = asRecord(payload.data);
  const viewer = asRecord(data.viewer);
  const pagination = asRecord(data.pagination);

  const rawRecords =
  data.records ??
  (tab === "overview"
    ? data.recentProjects ?? data.projects
    : tab === "library"
      ? data.projects
      : tab === "assignments"
        ? data.assignments
        : tab === "submissions"
          ? data.submissions
          : data.certificateProjects);

  if (!Array.isArray(rawRecords)) {
    throw new ApiError(
      "The project API response does not contain the requested records.",
      502,
    );
  }

  const records = rawRecords.map(normalizeProject);
  const identifiers = new Set<string>();

  for (const record of records) {
    if (
      !validIdentifier(record.id) ||
      identifiers.has(record.id)
    ) {
      throw new ApiError(
        "The project API returned invalid or duplicate record identifiers.",
        502,
      );
    }

    identifiers.add(record.id);
  }

 const total = integerValue(
  pagination.total ??
    data.total ??
    (tab === "overview"
      ? records.length
      : undefined),
);

  const page = integerValue(
    pagination.page ?? data.page,
  );

  const limit = integerValue(
    pagination.limit ?? data.limit,
  );

  if (
    total === null ||
    page === null ||
    limit === null ||
    page < 1 ||
    limit < 1 ||
    limit > 100 ||
    records.length > limit ||
    records.length > total
  ) {
    throw new ApiError(
      "The project API returned invalid pagination metadata.",
      502,
    );
  }

  const permissions = normalizePermissions(
    data.effectivePermissions ??
      viewer.effectivePermissions ??
      data.permissions ??
      viewer.permissions,
  );

  if (
    viewer.mainAdminApproved !== true ||
    !permissions.internships ||
    !permissions.manageInternshipProjects
  ) {
    throw new ApiError(
      "Main Admin approval and project management permissions are required.",
      403,
    );
  }

  return {
    records,
    statistics: normalizeStatistics(
      data.statistics ?? data.stats,
    ),
    permissions,
    capabilities: normalizeCapabilities(
      data.capabilities ?? payload.capabilities,
    ),
    domains: normalizeDomains(data.domains),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    generatedAt: dateValue(data.generatedAt),
  };
}

async function requestJson(
  url: string,
  options: RequestInit = {},
  timeout = REQUEST_TIMEOUT,
): Promise<JsonRecord> {
  const controller = new AbortController();
  const externalSignal = options.signal;

  const abort = () => controller.abort();

  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener("abort", abort, {
      once: true,
    });
  }

  const timer = window.setTimeout(
    () => controller.abort(),
    timeout,
  );

  try {
    const response = await fetch(url, {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...options.headers,
      },
    });

    if (
      response.status === 401 ||
      response.status === 403
    ) {
      throw new ApiError(
        response.status === 401
          ? "Your session has expired. Please sign in again."
          : "Your Main Admin permissions do not allow this operation.",
        response.status,
      );
    }

    if (response.status === 404) {
      throw new ApiError(
        "The Projects API is not available.",
        404,
      );
    }

    if (response.status === 429) {
      throw new ApiError(
        "Too many requests. Please wait before retrying.",
        429,
      );
    }

    const contentType =
      response.headers.get("content-type") ?? "";

    if (!contentType.includes("application/json")) {
      throw new ApiError(
        "The Projects API returned an unsupported response.",
        response.status || 502,
      );
    }

    const payload = asRecord(await response.json());

    if (!response.ok || payload.success !== true) {
      throw new ApiError(
        text(payload.message, 500) ||
          "The requested project operation failed.",
        response.status || 502,
      );
    }

    return payload;
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "AbortError" &&
      !externalSignal?.aborted
    ) {
      throw new ApiError(
        "The request timed out. Refresh the records before retrying any operation.",
        408,
      );
    }

    throw error;
  } finally {
    window.clearTimeout(timer);

    externalSignal?.removeEventListener(
      "abort",
      abort,
    );
  }
}

function createForm(
  domains: Domain[],
): ProjectForm {
  const domain = domains[0];

  return {
    title: "",
    kind: "Minor",
    domain: domain?.name ?? "",
    planCodes: domain?.planCodes.slice(0, 1) ?? [],
    description: "",
    instructions: "",
    maximumMarks: "100",
    availableFromDay: "1",
    dueDay: "30",
  };
}

function parseInteger(
  value: string,
  minimum: number,
  maximum: number,
): number | null {
  if (!/^\d+$/.test(value.trim())) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) &&
    parsed >= minimum &&
    parsed <= maximum
    ? parsed
    : null;
}

function validateText(
  value: string,
  label: string,
  minimum: number,
  maximum: number,
): void {
  if (
    value.trim().length < minimum ||
    value.trim().length > maximum
  ) {
    throw new Error(
      `${label} must contain ${minimum} to ${maximum} characters.`,
    );
  }

  if (
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
      value,
    )
  ) {
    throw new Error(
      `${label} contains unsupported characters.`,
    );
  }
}

async function validateZip(file: File): Promise<void> {
  if (!file.name.toLowerCase().endsWith(".zip")) {
    throw new Error("Select a valid ZIP archive.");
  }

  if (
    file.name.length > 255 ||
    /[\\/\u0000-\u001f\u007f]/.test(file.name)
  ) {
    throw new Error("The ZIP filename is invalid.");
  }

  if (file.size < 22 || file.size > MAX_FILE_SIZE) {
    throw new Error(
      "The ZIP archive must be non-empty and no larger than 100 MB.",
    );
  }

  const permittedTypes = [
    "",
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
  ];

  if (!permittedTypes.includes(file.type)) {
    throw new Error(
      "The selected file has an unsupported content type.",
    );
  }

  const bytes = new Uint8Array(
    await file.slice(0, 4).arrayBuffer(),
  );

  const validSignature =
    bytes.length === 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  if (!validSignature) {
    throw new Error(
      "The selected file is not a supported non-empty ZIP archive.",
    );
  }
}

function validateProjectForm(
  form: ProjectForm,
  domains: Domain[],
  file: File | null,
) {
  validateText(form.title, "Project title", 5, 180);
  validateText(
    form.description,
    "Project description",
    20,
    5000,
  );
  validateText(
    form.instructions,
    "Project instructions",
    20,
    20000,
  );

  if (form.kind !== "Major" && form.kind !== "Minor") {
    throw new Error("Select a valid project category.");
  }

  const domain = domains.find(
    (item) =>
      normalizeKey(item.name) === normalizeKey(form.domain),
  );

  if (!domain) {
    throw new Error(
      "Select an active Main Admin internship domain.",
    );
  }

  const planCodes = Array.from(new Set(form.planCodes));

  if (
    !planCodes.length ||
    planCodes.some(
      (code) => !domain.planCodes.includes(code),
    )
  ) {
    throw new Error(
      "Select internship plans supported by the chosen domain.",
    );
  }

  const selectedPlans = PLANS.filter((plan) =>
    planCodes.includes(plan.code),
  );

  const maximumDay = Math.min(
    ...selectedPlans.map((plan) => plan.durationDays),
  );

  const availableFromDay = parseInteger(
    form.availableFromDay,
    1,
    maximumDay,
  );

  const dueDay = parseInteger(
    form.dueDay,
    1,
    maximumDay,
  );

  const maximumMarks = parseInteger(
    form.maximumMarks,
    1,
    1000,
  );

  if (
    availableFromDay === null ||
    dueDay === null ||
    dueDay < availableFromDay
  ) {
    throw new Error(
      `Project availability and deadline must fall within days 1–${maximumDay}.`,
    );
  }

  if (maximumMarks === null) {
    throw new Error(
      "Maximum marks must be an integer between 1 and 1000.",
    );
  }

  if (!file) {
    throw new Error("A project ZIP archive is required.");
  }

  return {
    title: form.title.trim(),
    kind: form.kind,
    domain: domain.name,
    planCodes,
    description: form.description.trim(),
    instructions: form.instructions.trim(),
    maximumMarks,
    availableFromDay,
    dueDay,
    timezone: "Asia/Kolkata",
    status: "draft",
  };
}

function csvCell(value: unknown): string {
  let result = String(value ?? "");

  if (
    /^[\s\uFEFF]*[=+\-@]/.test(result) ||
    /^[\t\r\n]/.test(result)
  ) {
    result = `'${result}`;
  }

  return `"${result.replace(/"/g, '""')}"`;
}

function downloadCsv(records: ProjectRecord[]): void {
  const rows = [
    [
      "Project ID",
      "Title",
      "Category",
      "Domain",
      "Plans",
      "Student ID",
      "Intern ID",
      "Status",
      "Progress",
      "Marks",
      "Maximum Marks",
      "Deadline",
      "Submitted At",
      "Reviewed At",
    ],
    ...records.map((record) => [
      record.id,
      record.title,
      record.kind ?? "",
      record.domain,
      record.planCodes.join(" | "),
      record.studentId,
      record.internId,
      record.status,
      record.progress ?? "",
      record.marks ?? "",
      record.maximumMarks ?? "",
      record.dueAt ?? "",
      record.submittedAt ?? "",
      record.reviewedAt ?? "",
    ]),
  ];

  const csv = rows
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");

  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8",
    }),
  );

  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = `cybernet-projects-${new Date()
    .toISOString()
    .slice(0, 10)}.csv`;

  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  window.setTimeout(
    () => URL.revokeObjectURL(url),
    1000,
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${
        STATUS_STYLES[status] ?? STATUS_STYLES.unknown
      }`}
    >
      {statusLabel(status)}
    </span>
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
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
        <FolderKanban size={28} />
      </span>

      <h3 className="mt-4 text-sm font-bold text-slate-900">
        {title}
      </h3>

      <p className="mt-2 max-w-md text-xs leading-6 text-slate-500">
        {description}
      </p>
    </div>
  );
}

function EligibilityRow({
  label,
  verified,
}: {
  label: string;
  verified: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 p-3">
      <span className="text-xs text-slate-600">
        {label}
      </span>

      <span
        className={`inline-flex items-center gap-1.5 text-[10px] font-bold ${
          verified
            ? "text-emerald-700"
            : "text-amber-700"
        }`}
      >
        {verified ? (
          <CheckCircle2 size={13} />
        ) : (
          <Clock3 size={13} />
        )}

        {verified ? "Verified" : "Not verified"}
      </span>
    </div>
  );
}

export default function StudentAdminProjectsPage() {
  const [activeTab, setActiveTab] =
    useState<ProjectTab>("overview");

  const [directory, setDirectory] =
    useState<Directory | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [sessionExpired, setSessionExpired] =
    useState(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] =
    useState("");

  const [kindFilter, setKindFilter] = useState("");
  const [planFilter, setPlanFilter] = useState("");
  const [domainFilter, setDomainFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  const [showUpload, setShowUpload] = useState(false);

  const [form, setForm] = useState<ProjectForm>(
    () => createForm([]),
  );

  const [selectedFile, setSelectedFile] =
    useState<File | null>(null);

  const [fileChecking, setFileChecking] =
    useState(false);

  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const [selectedProject, setSelectedProject] =
    useState<ProjectRecord | null>(null);

  const [reviewDecision, setReviewDecision] =
    useState("approved");

  const [reviewMarks, setReviewMarks] = useState("");
  const [reviewFeedback, setReviewFeedback] =
    useState("");

  const [reviewError, setReviewError] = useState("");
  const [reviewSaving, setReviewSaving] =
    useState(false);

  const requestRef = useRef<AbortController | null>(
    null,
  );

  const mutationRef = useRef<AbortController | null>(
    null,
  );

  const requestSequence = useRef(0);
  const fileSequence = useRef(0);
  const mutationLock = useRef(false);
  const blockedRef = useRef(false);

  const uploadDialogRef =
    useRef<HTMLDialogElement | null>(null);

  const detailDialogRef =
    useRef<HTMLDialogElement | null>(null);

  const permissions =
    directory?.permissions ?? EMPTY_PERMISSIONS;

  const capabilities =
    directory?.capabilities ?? EMPTY_CAPABILITIES;

  const statistics =
    directory?.statistics ?? EMPTY_STATISTICS;

  const domains = useMemo(() => directory?.domains ?? [], [directory?.domains]);
  const records = directory?.records ?? [];

  const connected =
    directory !== null &&
    !blocked &&
    !error;

  const canManage =
    connected &&
    permissions.internships &&
    permissions.manageInternshipProjects;

  const canCreate =
    canManage &&
    capabilities.projectCreation &&
    capabilities.secureFileStorage &&
    domains.length > 0;

  const canReview =
    canManage && capabilities.submissionReview;

  const canExport =
    connected &&
    permissions.reports &&
    records.length > 0;

  const selectedDomain = useMemo(
    () =>
      domains.find(
        (item) =>
          normalizeKey(item.name) ===
          normalizeKey(form.domain),
      ),
    [domains, form.domain],
  );

  const maximumProjectDay = useMemo(() => {
    const plans = PLANS.filter((plan) =>
      form.planCodes.includes(plan.code),
    );

    return plans.length
      ? Math.min(
          ...plans.map((plan) => plan.durationDays),
        )
      : 30;
  }, [form.planCodes]);

  const clearProtectedState = useCallback(
    (status: number) => {
      blockedRef.current = true;

      requestSequence.current += 1;
      fileSequence.current += 1;

      requestRef.current?.abort();
      mutationRef.current?.abort();

      setDirectory(null);
      setSelectedProject(null);
      setSelectedFile(null);
      setShowUpload(false);
      setBlocked(true);
      setSessionExpired(status === 401);
      setNotice("");
      setFormError("");
      setReviewError("");
      setReviewFeedback("");
      setReviewMarks("");
      setForm(createForm([]));
      setLoading(false);
      setRefreshing(false);
    },
    [],
  );

  const loadDirectory = useCallback(
    async (silent = false) => {
      if (blockedRef.current) {
        return;
      }

      requestRef.current?.abort();

      const controller = new AbortController();

      requestRef.current = controller;

      const sequence = ++requestSequence.current;

      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setDirectory(null);
      }

      setError("");

      const params = new URLSearchParams({
        section: activeTab,
        page: String(page),
        limit: String(PAGE_SIZE),
      });

      if (debouncedSearch.trim()) {
        params.set(
          "search",
          debouncedSearch.trim().slice(0, 120),
        );
      }

      if (kindFilter) {
        params.set("kind", kindFilter);
      }

      if (planFilter) {
        params.set("planCode", planFilter);
      }

      if (domainFilter) {
        params.set("domain", domainFilter);
      }

      if (statusFilter) {
        params.set("status", statusFilter);
      }

      try {
        const payload = await requestJson(
          `${API_URL}?${params.toString()}`,
          {
            signal: controller.signal,
          },
        );

        if (
          controller.signal.aborted ||
          sequence !== requestSequence.current
        ) {
          return;
        }

        const next = parseDirectory(payload, activeTab);

        if (
          activeTab === "certificate" &&
          !next.permissions.reviewCertificates
        ) {
          throw new ApiError(
            "Certificate review permission is required.",
            403,
          );
        }

        if (page > next.totalPages) {
          setPage(next.totalPages);
          return;
        }

        setDirectory(next);

        if (
          !next.permissions.manageInternshipProjects ||
          !next.capabilities.projectCreation ||
          !next.capabilities.secureFileStorage
        ) {
          setShowUpload(false);
          setSelectedFile(null);
        }

        setSelectedProject((previous) => {
          if (!previous) {
            return null;
          }

          return (
            next.records.find(
              (record) => record.id === previous.id,
            ) ?? null
          );
        });
      } catch (caught) {
        if (
          controller.signal.aborted ||
          sequence !== requestSequence.current
        ) {
          return;
        }

        if (
          caught instanceof ApiError &&
          [401, 403].includes(caught.status)
        ) {
          clearProtectedState(caught.status);
        } else {
          setDirectory(null);
          setSelectedProject(null);
          setShowUpload(false);
          setSelectedFile(null);
        }

        setError(
          caught instanceof Error
            ? caught.message
            : "Unable to load the project workspace.",
        );
      } finally {
        if (sequence === requestSequence.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      activeTab,
      page,
      debouncedSearch,
      kindFilter,
      planFilter,
      domainFilter,
      statusFilter,
      clearProtectedState,
    ],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setDebouncedSearch(search.trim());
    }, 350);

    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDirectory();
    }, 0);

    return () => {
      window.clearTimeout(timer);
      requestRef.current?.abort();
    };
  }, [loadDirectory]);

  useEffect(() => {
    if (blocked || error) {
      return;
    }

    const timer = window.setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        !mutationLock.current
      ) {
        void loadDirectory(true);
      }
    }, REFRESH_INTERVAL);

    return () => window.clearInterval(timer);
  }, [blocked, error, loadDirectory]);

  useEffect(() => {
    return () => {
      requestRef.current?.abort();
      mutationRef.current?.abort();
      fileSequence.current += 1;
    };
  }, []);

  useEffect(() => {
    const dialog = uploadDialogRef.current;

    if (showUpload && dialog && !dialog.open) {
      dialog.showModal();
    }

    if (!showUpload && dialog?.open) {
      dialog.close();
    }
  }, [showUpload]);

  useEffect(() => {
    const dialog = detailDialogRef.current;

    if (selectedProject && dialog && !dialog.open) {
      dialog.showModal();
    }

    if (!selectedProject && dialog?.open) {
      dialog.close();
    }
  }, [selectedProject]);

  function changeTab(tab: ProjectTab) {
    if (mutationLock.current) {
      return;
    }

    if (
      tab === "certificate" &&
      !permissions.reviewCertificates
    ) {
      return;
    }

    setActiveTab(tab);
    setPage(1);
    setSearch("");
    setDebouncedSearch("");
    setKindFilter("");
    setPlanFilter("");
    setDomainFilter("");
    setStatusFilter("");
    setSelectedProject(null);
    setNotice("");
  }

  function resetFilters() {
    setSearch("");
    setDebouncedSearch("");
    setKindFilter("");
    setPlanFilter("");
    setDomainFilter("");
    setStatusFilter("");
    setPage(1);
  }

  function openUpload() {
    if (!canCreate || mutationLock.current) {
      return;
    }

    setForm(createForm(domains));
    setSelectedFile(null);
    setFormError("");
    setNotice("");
    setShowUpload(true);
  }

  function closeUpload() {
    if (mutationLock.current) {
      return;
    }

    fileSequence.current += 1;

    setShowUpload(false);
    setSelectedFile(null);
    setFileChecking(false);
    setFormError("");
    setForm(createForm([]));
  }

  function updateForm<K extends keyof ProjectForm>(
    key: K,
    value: ProjectForm[K],
  ) {
    setForm((previous) => ({
      ...previous,
      [key]: value,
    }));

    setFormError("");
  }

  function changeDomain(value: string) {
    const domain = domains.find(
      (item) => item.name === value,
    );

    const planCodes = domain?.planCodes.slice(0, 1) ?? [];

    const plan = PLANS.find(
      (item) => item.code === planCodes[0],
    );

    setForm((previous) => ({
      ...previous,
      domain: value,
      planCodes,
      availableFromDay: "1",
      dueDay: String(plan?.durationDays ?? 30),
    }));

    setFormError("");
  }

  function togglePlan(code: PlanCode) {
    if (!selectedDomain?.planCodes.includes(code)) {
      return;
    }

    setForm((previous) => {
      const planCodes = previous.planCodes.includes(code)
        ? previous.planCodes.filter(
            (item) => item !== code,
          )
        : [...previous.planCodes, code];

      const selected = PLANS.filter((plan) =>
        planCodes.includes(plan.code),
      );

      const maximum = selected.length
        ? Math.min(
            ...selected.map(
              (plan) => plan.durationDays,
            ),
          )
        : 30;

      return {
        ...previous,
        planCodes,
        availableFromDay: String(
          Math.min(
            Number(previous.availableFromDay) || 1,
            maximum,
          ),
        ),
        dueDay: String(
          Math.min(
            Number(previous.dueDay) || maximum,
            maximum,
          ),
        ),
      };
    });

    setFormError("");
  }

  async function handleFileChange(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    const sequence = ++fileSequence.current;

    setSelectedFile(null);
    setFormError("");

    if (!file) {
      setFileChecking(false);
      return;
    }

    setFileChecking(true);

    try {
      await validateZip(file);

      if (sequence !== fileSequence.current) {
        return;
      }

      setSelectedFile(file);
    } catch (caught) {
      if (sequence !== fileSequence.current) {
        return;
      }

      input.value = "";

      setFormError(
        caught instanceof Error
          ? caught.message
          : "The ZIP archive could not be validated.",
      );
    } finally {
      if (sequence === fileSequence.current) {
        setFileChecking(false);
      }
    }
  }

  async function handleUpload(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (
      !canCreate ||
      mutationLock.current ||
      fileChecking
    ) {
      return;
    }

    setFormError("");

    let metadata: ReturnType<
      typeof validateProjectForm
    >;

    try {
      metadata = validateProjectForm(
        form,
        domains,
        selectedFile,
      );
    } catch (caught) {
      setFormError(
        caught instanceof Error
          ? caught.message
          : "Invalid project details.",
      );

      return;
    }

    const file = selectedFile;

    if (!file) {
      return;
    }

    mutationLock.current = true;
    setSaving(true);

    const controller = new AbortController();

    mutationRef.current = controller;

    try {
      await validateZip(file);

      if (
        blockedRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      const body = new FormData();

      body.set("action", "create-project");
      body.set("project", JSON.stringify(metadata));
      body.set("file", file, file.name);

      const payload = await requestJson(
        API_URL,
        {
          method: "POST",
          body,
          signal: controller.signal,
        },
        UPLOAD_TIMEOUT,
      );

      if (
        controller.signal.aborted ||
        blockedRef.current
      ) {
        return;
      }

      const data = asRecord(payload.data);

      const project = normalizeProject(data.project);

      if (
        !validIdentifier(project.id) ||
        project.status !== "draft" ||
        project.kind !== metadata.kind ||
        normalizeKey(project.domain) !==
          normalizeKey(metadata.domain) ||
        metadata.planCodes.some(
          (code) => !project.planCodes.includes(code),
        ) ||
        project.planCodes.length !==
          metadata.planCodes.length
      ) {
        throw new Error(
          "The server response could not confirm the saved draft. Refresh the project library before retrying.",
        );
      }

      setNotice("Project draft saved successfully.");
      setShowUpload(false);
      setSelectedFile(null);
      setForm(createForm([]));

      if (activeTab !== "library") {
        setActiveTab("library");
        resetFilters();
      } else if (page !== 1) {
        setPage(1);
      } else {
        await loadDirectory(true);
      }
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        [401, 403].includes(caught.status)
      ) {
        clearProtectedState(caught.status);
        setError(caught.message);
      } else if (!controller.signal.aborted) {
        setFormError(
          caught instanceof Error
            ? caught.message
            : "Project creation failed.",
        );
      }
    } finally {
      mutationLock.current = false;
      setSaving(false);

      if (mutationRef.current === controller) {
        mutationRef.current = null;
      }
    }
  }

  function openProject(record: ProjectRecord) {
    if (!connected) {
      return;
    }

    setSelectedProject(record);
    setReviewDecision("approved");
    setReviewMarks("");
    setReviewFeedback("");
    setReviewError("");
  }

  function closeProject() {
    if (mutationLock.current) {
      return;
    }

    setSelectedProject(null);
    setReviewError("");
    setReviewFeedback("");
    setReviewMarks("");
  }

  async function handleReview(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const project = selectedProject;

    if (
      !project ||
      !canReview ||
      activeTab !== "submissions" ||
      !project.reviewAllowed ||
      !project.updatedAt ||
      mutationLock.current ||
      !["submitted", "under_review"].includes(
        project.status,
      )
    ) {
      return;
    }

    setReviewError("");

    if (
      ![
        "approved",
        "revision_required",
        "rejected",
      ].includes(reviewDecision)
    ) {
      setReviewError("Select a valid review decision.");
      return;
    }

    const feedback = reviewFeedback.trim();

    try {
      validateText(feedback, "Review feedback", 10, 5000);
    } catch (caught) {
      setReviewError(
        caught instanceof Error
          ? caught.message
          : "Invalid review feedback.",
      );

      return;
    }

    if (
      project.maximumMarks === null ||
      !Number.isSafeInteger(project.maximumMarks) ||
      project.maximumMarks < 1
    ) {
      setReviewError(
        "The server has not supplied a valid evaluation scale.",
      );

      return;
    }

    const marks = parseInteger(
      reviewMarks,
      0,
      project.maximumMarks,
    );

    if (marks === null) {
      setReviewError(
        `Marks must be between 0 and ${project.maximumMarks}.`,
      );

      return;
    }

    if (
      !window.confirm(
        `Confirm ${statusLabel(reviewDecision)} for this submission?`,
      )
    ) {
      return;
    }

    mutationLock.current = true;
    setReviewSaving(true);

    const controller = new AbortController();

    mutationRef.current = controller;

    try {
      const payload = await requestJson(API_URL, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          action: "review-submission",
          submissionId: project.id,
          expectedUpdatedAt: project.updatedAt,
          decision: reviewDecision,
          marks,
          feedback,
        }),
      });

      if (
        controller.signal.aborted ||
        blockedRef.current
      ) {
        return;
      }

      const data = asRecord(payload.data);

      const reviewed = normalizeProject(
        data.submission,
      );

      if (
        reviewed.id !== project.id ||
        reviewed.status !== reviewDecision ||
        reviewed.marks !== marks ||
        !reviewed.reviewedAt
      ) {
        throw new Error(
          "The server did not confirm the requested review. Refresh before retrying.",
        );
      }

      setSelectedProject(null);
      setReviewFeedback("");
      setReviewMarks("");
      setNotice("Submission review saved successfully.");

      await loadDirectory(true);
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        [401, 403].includes(caught.status)
      ) {
        clearProtectedState(caught.status);
        setError(caught.message);
      } else if (!controller.signal.aborted) {
        setReviewError(
          caught instanceof Error
            ? caught.message
            : "Unable to save the submission review.",
        );
      }
    } finally {
      mutationLock.current = false;
      setReviewSaving(false);

      if (mutationRef.current === controller) {
        mutationRef.current = null;
      }
    }
  }

  const statCards = [
    {
      label: "Project templates",
      value: statistics.totalProjects,
      icon: FolderKanban,
      color: "bg-blue-50 text-blue-700",
    },
    {
      label: "Assigned projects",
      value: statistics.assignedProjects,
      icon: Users,
      color: "bg-indigo-50 text-indigo-700",
    },
    {
      label: "Pending reviews",
      value: statistics.pendingReviews,
      icon: Clock3,
      color: "bg-amber-50 text-amber-700",
    },
    {
      label: "Approved projects",
      value: statistics.approvedProjects,
      icon: Award,
      color: "bg-emerald-50 text-emerald-700",
    },
  ];

  const activeTabLabel =
    TABS.find((tab) => tab.id === activeTab)?.label ??
    "Overview";

  return (
    <main className="min-h-screen bg-[#f5f7fb] text-slate-900">
      <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">
        <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-blue-950 to-blue-700 p-6 text-white shadow-xl sm:p-8">
          <div className="pointer-events-none absolute -right-20 -top-24 h-96 w-96 rounded-full border border-white/10" />

          <div className="relative flex flex-col gap-6 xl:flex-row xl:items-center xl:justify-between">
            <div className="max-w-3xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-blue-100">
                <GraduationCap size={14} />
                CyberNet Student Operations
              </span>

              <h1 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
                Project Management
              </h1>

              <p className="mt-3 max-w-2xl text-sm leading-7 text-blue-100">
                Manage internship project resources,
                student assignments, practical submissions,
                evaluation and certificate-stage verification.
              </p>

              <div className="mt-5 flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-[10px] font-semibold">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      connected
                        ? "bg-emerald-400"
                        : "bg-amber-400"
                    }`}
                  />

                  {connected
                    ? "API connected"
                    : loading
                      ? "Connecting"
                      : "API unavailable"}
                </span>

                <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-[10px] font-semibold">
                  <ShieldCheck size={13} />
                  Main Admin controlled
                </span>

                <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-[10px] font-semibold">
                  <CalendarClock size={13} />
                  Asia/Kolkata
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={
                  loading ||
                  refreshing ||
                  blocked ||
                  saving ||
                  reviewSaving
                }
                onClick={() => void loadDirectory(true)}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-xs font-bold text-white transition hover:bg-white/20 disabled:opacity-40"
              >
                <RefreshCw
                  size={16}
                  className={
                    loading || refreshing
                      ? "animate-spin"
                      : ""
                  }
                />
                Refresh
              </button>

              <button
                type="button"
                onClick={openUpload}
                disabled={!canCreate || saving}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-xs font-bold text-blue-800 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus size={17} />
                Create project
              </button>
            </div>
          </div>
        </header>

        {error && (
          <section
            role="alert"
            className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 p-4"
          >
            <div className="flex items-start gap-3">
              <AlertCircle
                size={20}
                className="mt-0.5 shrink-0 text-rose-700"
              />

              <div className="flex-1">
                <h2 className="text-sm font-bold text-rose-900">
                  {blocked
                    ? "Access restricted"
                    : "Project workspace unavailable"}
                </h2>

                <p className="mt-1 text-xs leading-6 text-rose-800">
                  {error}
                </p>

                {sessionExpired ? (
                  <Link
                    href="/login?mode=student-admin"
                    className="mt-3 inline-flex items-center gap-2 text-xs font-bold text-rose-900 underline"
                  >
                    Sign in again
                    <ArrowRight size={14} />
                  </Link>
                ) : !blocked ? (
                  <button
                    type="button"
                    onClick={() =>
                      void loadDirectory()
                    }
                    className={`${SECONDARY_BUTTON} mt-3`}
                  >
                    Retry connection
                  </button>
                ) : (
                  <p className="mt-2 text-xs text-rose-800">
                    Contact Main Admin to verify your
                    account approval and permissions.
                  </p>
                )}
              </div>
            </div>
          </section>
        )}

        {notice && (
          <div
            role="status"
            className="mt-5 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800"
          >
            <CheckCircle2
              size={19}
              className="shrink-0"
            />

            <p className="flex-1 text-xs font-semibold leading-5">
              {notice}
            </p>

            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setNotice("")}
            >
              <X size={16} />
            </button>
          </div>
        )}

        {!blocked && (
          <>
            <section className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {statCards.map((item) => {
                const Icon = item.icon;

                return (
                  <article
                    key={item.label}
                    className={`${PANEL} p-5`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-500">
                          {item.label}
                        </p>

                        <p className="mt-3 text-3xl font-bold tracking-tight">
                          {formatNumber(item.value)}
                        </p>
                      </div>

                      <span
                        className={`flex h-11 w-11 items-center justify-center rounded-xl ${item.color}`}
                      >
                        <Icon size={21} />
                      </span>
                    </div>

                    <p className="mt-4 text-[10px] text-slate-400">
                      {item.value === null
                        ? "Server statistics unavailable"
                        : "Server-reported statistics"}
                    </p>
                  </article>
                );
              })}
            </section>

            <section className="mt-6">
              <div className="mb-3">
                <h2 className="text-lg font-bold">
                  Internship project plans
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  Project availability and deadlines must
                  match the student&apos;s selected internship
                  plan.
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                {PLANS.map((plan) => {
                  const domainCount = domains.filter(
                    (domain) =>
                      domain.planCodes.includes(
                        plan.code,
                      ),
                  ).length;

                  return (
                    <article
                      key={plan.code}
                      className={`${PANEL} overflow-hidden`}
                    >
                      <div className="h-1 bg-blue-600" />

                      <div className="p-5">
                        <div className="flex items-center justify-between gap-3">
                          <span className="rounded-lg bg-blue-50 px-2.5 py-1.5 text-[10px] font-bold text-blue-700">
                            {plan.name}
                          </span>

                          <span className="text-sm font-bold">
                            {formatCurrency(
                              plan.amount,
                            )}
                          </span>
                        </div>

                        <div className="mt-4 flex items-baseline gap-2">
                          <span className="text-3xl font-bold">
                            {plan.durationDays}
                          </span>

                          <span className="text-xs text-slate-500">
                            internship days
                          </span>
                        </div>

                        <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
                          <div className="flex items-center justify-between">
                            <span>Project categories</span>
                            <strong>Major / Minor</strong>
                          </div>

                          <div className="flex items-center justify-between">
                            <span>Eligible domains</span>
                            <strong>
                              {connected
                                ? domainCount
                                : "—"}
                            </strong>
                          </div>

                          <div className="flex items-center justify-between">
                            <span>Maximum deadline</span>
                            <strong>
                              Day {plan.durationDays}
                            </strong>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={!connected}
                          onClick={() => {
                            changeTab("library");
                            setPlanFilter(plan.code);
                          }}
                          className={`${SECONDARY_BUTTON} mt-5 w-full`}
                        >
                          View plan projects
                          <ArrowRight size={14} />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            <nav
              aria-label="Project management sections"
              className="mt-7 flex gap-2 overflow-x-auto pb-2"
            >
              {TABS.map((tab) => {
                const Icon = tab.icon;

                const disabled =
                  saving ||
                  reviewSaving ||
                  (tab.id === "certificate" &&
                    !permissions.reviewCertificates);

                return (
                  <button
                    key={tab.id}
                    type="button"
                    disabled={disabled}
                    aria-pressed={activeTab === tab.id}
                    onClick={() => changeTab(tab.id)}
                    className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-3 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                      activeTab === tab.id
                        ? "bg-blue-600 text-white shadow-md"
                        : "border border-slate-200 bg-white text-slate-600 hover:bg-blue-50"
                    }`}
                  >
                    <Icon size={16} />
                    {tab.label}
                  </button>
                );
              })}
            </nav>

            <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,1fr)_310px]">
              <div className="min-w-0 space-y-5">
                {activeTab === "overview" ? (
                  <>
                    <section className={`${PANEL} p-5 sm:p-6`}>
                      <div className="flex items-center gap-3">
                        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                          <Activity size={22} />
                        </span>

                        <div>
                          <h2 className="text-base font-bold">
                            Project lifecycle
                          </h2>

                          <p className="mt-1 text-xs text-slate-500">
                            Controlled internship project
                            workflow
                          </p>
                        </div>
                      </div>

                      <div className="mt-6 space-y-3">
                        {LIFECYCLE.map((step, index) => {
                          const Icon = step.icon;

                          return (
                            <article
                              key={step.title}
                              className="flex items-start gap-4 rounded-xl border border-slate-100 bg-slate-50 p-4"
                            >
                              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-blue-700 shadow-sm">
                                <Icon size={19} />
                              </span>

                              <div>
                                <p className="text-[9px] font-bold uppercase tracking-widest text-blue-600">
                                  Step {index + 1}
                                </p>

                                <h3 className="mt-1 text-sm font-bold">
                                  {step.title}
                                </h3>

                                <p className="mt-1 text-xs leading-6 text-slate-500">
                                  {step.description}
                                </p>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </section>

                    <section className={`${PANEL} p-5`}>
                      <h2 className="flex items-center gap-2 text-base font-bold">
                        <BookOpen
                          size={19}
                          className="text-blue-600"
                        />
                        Project categories
                      </h2>

                      <div className="mt-4 grid gap-4 sm:grid-cols-2">
                        {(
                          ["Major", "Minor"] as const
                        ).map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            onClick={() => {
                              changeTab("library");
                              setKindFilter(kind);
                            }}
                            className="rounded-2xl border border-blue-100 bg-blue-50/60 p-5 text-left transition hover:border-blue-300"
                          >
                            <span className="flex items-center justify-between text-xs font-bold text-blue-700">
                              {kind} Project
                              <ArrowRight size={16} />
                            </span>

                            <p className="mt-3 text-sm font-bold">
                              {kind === "Major"
                                ? "Complete practical implementation"
                                : "Focused technical implementation"}
                            </p>

                            <p className="mt-2 text-xs leading-6 text-slate-600">
                              {kind === "Major"
                                ? "End-to-end implementation with source code, documentation, testing and final demonstration."
                                : "A smaller project designed to demonstrate specific technical skills and learning outcomes."}
                            </p>
                          </button>
                        ))}
                      </div>
                    </section>
                  </>
                ) : (
                  <section className={PANEL}>
                    <div className="flex flex-col gap-4 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h2 className="text-base font-bold">
                          {activeTabLabel}
                        </h2>

                        <p className="mt-1 text-xs text-slate-500">
                          {directory
                            ? `${formatNumber(
                                directory.total,
                              )} matching records`
                            : "Verified records will appear after API connection."}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={!canExport}
                          onClick={() =>
                            downloadCsv(records)
                          }
                          className={SECONDARY_BUTTON}
                        >
                          <Download size={15} />
                          Export page
                        </button>

                        {activeTab === "library" && (
                          <button
                            type="button"
                            disabled={!canCreate}
                            onClick={openUpload}
                            className={PRIMARY_BUTTON}
                          >
                            <Plus size={15} />
                            Add project
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-2 lg:grid-cols-3">
                      <div className="relative sm:col-span-2 lg:col-span-1">
                        <Search
                          size={16}
                          className="pointer-events-none absolute left-3 top-3.5 text-slate-400"
                        />

                        <input
                          value={search}
                          maxLength={120}
                          aria-label="Search projects"
                          placeholder="Search projects..."
                          onChange={(event) =>
                            setSearch(
                              event.target.value,
                            )
                          }
                          className={`${INPUT} pl-9`}
                        />
                      </div>

                      <select
                        aria-label="Filter project category"
                        value={kindFilter}
                        onChange={(event) => {
                          setKindFilter(
                            event.target.value,
                          );
                          setPage(1);
                        }}
                        className={INPUT}
                      >
                        <option value="">
                          All categories
                        </option>

                        <option value="Major">
                          Major projects
                        </option>

                        <option value="Minor">
                          Minor projects
                        </option>
                      </select>

                      <select
                        aria-label="Filter internship plan"
                        value={planFilter}
                        onChange={(event) => {
                          setPlanFilter(
                            event.target.value,
                          );
                          setPage(1);
                        }}
                        className={INPUT}
                      >
                        <option value="">
                          All internship plans
                        </option>

                        {PLANS.map((plan) => (
                          <option
                            key={plan.code}
                            value={plan.code}
                          >
                            {plan.name} ·{" "}
                            {plan.durationDays} days
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Filter internship domain"
                        value={domainFilter}
                        onChange={(event) => {
                          setDomainFilter(
                            event.target.value,
                          );
                          setPage(1);
                        }}
                        className={INPUT}
                      >
                        <option value="">
                          All domains
                        </option>

                        {domains.map((domain) => (
                          <option
                            key={domain.name}
                            value={domain.name}
                          >
                            {domain.name}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Filter project status"
                        value={statusFilter}
                        onChange={(event) => {
                          setStatusFilter(
                            event.target.value,
                          );
                          setPage(1);
                        }}
                        className={INPUT}
                      >
                        <option value="">
                          All statuses
                        </option>

                        {Object.keys(STATUS_STYLES)
                          .filter(
                            (status) =>
                              status !== "unknown",
                          )
                          .map((status) => (
                            <option
                              key={status}
                              value={status}
                            >
                              {statusLabel(status)}
                            </option>
                          ))}
                      </select>

                      <button
                        type="button"
                        onClick={resetFilters}
                        className={SECONDARY_BUTTON}
                      >
                        Reset filters
                      </button>
                    </div>

                    {activeTab === "certificate" && (
                      <div className="m-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                        <h3 className="flex items-center gap-2 text-xs font-bold text-amber-900">
                          <ShieldCheck size={16} />
                          Certificate eligibility
                        </h3>

                        <p className="mt-2 text-xs leading-6 text-amber-800">
                          Internship completion, required
                          project approvals and final
                          certificate eligibility must
                          be verified by the server.
                          Project approval alone does
                          not issue a certificate.
                        </p>
                      </div>
                    )}

                    {loading ? (
                      <div
                        role="status"
                        className="flex items-center justify-center gap-3 py-16 text-sm text-slate-500"
                      >
                        <RefreshCw
                          size={20}
                          className="animate-spin"
                        />
                        Loading project records...
                      </div>
                    ) : !connected ? (
                      <EmptyState
                        title="Records unavailable"
                        description="The project service must return an authorized and compatible response before records can be displayed."
                      />
                    ) : records.length === 0 ? (
                      <EmptyState
                        title="No matching records"
                        description="No project records match the current filters. Change the filters or create an eligible project draft."
                      />
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[850px] text-left">
                          <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            <tr>
                              <th
                                scope="col"
                                className="px-5 py-4"
                              >
                                Project
                              </th>

                              <th
                                scope="col"
                                className="px-4 py-4"
                              >
                                Domain / Plan
                              </th>

                              {activeTab !== "library" && (
                                <th
                                  scope="col"
                                  className="px-4 py-4"
                                >
                                  Student
                                </th>
                              )}

                              <th
                                scope="col"
                                className="px-4 py-4"
                              >
                                Status
                              </th>

                              <th
                                scope="col"
                                className="px-4 py-4"
                              >
                                {activeTab === "library"
                                  ? "Assignments"
                                  : "Progress"}
                              </th>

                              <th
                                scope="col"
                                className="px-4 py-4"
                              >
                                {activeTab === "library"
                                  ? "Created"
                                  : "Deadline"}
                              </th>

                              <th
                                scope="col"
                                className="px-5 py-4 text-right"
                              >
                                Action
                              </th>
                            </tr>
                          </thead>

                          <tbody className="divide-y divide-slate-100">
                            {records.map((record) => (
                              <tr
                                key={record.id}
                                className="transition hover:bg-slate-50/70"
                              >
                                <td className="px-5 py-4">
                                  <div className="flex items-center gap-3">
                                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                                      <FolderKanban
                                        size={19}
                                      />
                                    </span>

                                    <div className="min-w-0">
                                      <p className="max-w-[230px] break-words text-xs font-bold text-slate-900">
                                        {record.title}
                                      </p>

                                      <p className="mt-1 text-[10px] text-slate-500">
                                        {record.kind
                                          ? `${record.kind} Project`
                                          : "Category unavailable"}
                                      </p>
                                    </div>
                                  </div>
                                </td>

                                <td className="px-4 py-4">
                                  <p className="text-xs font-semibold text-slate-700">
                                    {record.domain ||
                                      "—"}
                                  </p>

                                  <div className="mt-2 flex flex-wrap gap-1">
                                    {record.planCodes.map(
                                      (code) => (
                                        <span
                                          key={code}
                                          className="rounded-md bg-slate-100 px-2 py-1 text-[9px] font-semibold text-slate-600"
                                        >
                                          {
                                            PLANS.find(
                                              (plan) =>
                                                plan.code ===
                                                code,
                                            )?.name
                                          }
                                        </span>
                                      ),
                                    )}

                                    {!record.planCodes.length && (
                                      <span className="text-[10px] text-amber-700">
                                        Plan not verified
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {activeTab !== "library" && (
                                  <td className="px-4 py-4">
                                    <p className="text-xs font-semibold">
                                      {record.studentName ||
                                        "—"}
                                    </p>

                                    <p className="mt-1 text-[10px] text-slate-500">
                                      {record.internId ||
                                        record.studentId ||
                                        "—"}
                                    </p>
                                  </td>
                                )}

                                <td className="px-4 py-4">
                                  <StatusBadge
                                    status={
                                      record.status
                                    }
                                  />
                                </td>

                                <td className="px-4 py-4">
                                  {activeTab ===
                                  "library" ? (
                                    <span className="text-sm font-bold">
                                      {formatNumber(
                                        record.assignedCount,
                                      )}
                                    </span>
                                  ) : record.progress ===
                                    null ? (
                                    <span className="text-xs text-slate-400">
                                      —
                                    </span>
                                  ) : (
                                    <div className="w-24">
                                      <p className="mb-1.5 text-xs font-bold">
                                        {
                                          record.progress
                                        }
                                        %
                                      </p>

                                      <div
                                        role="progressbar"
                                        aria-label="Project progress"
                                        aria-valuemin={0}
                                        aria-valuemax={100}
                                        aria-valuenow={
                                          record.progress
                                        }
                                        className="h-1.5 overflow-hidden rounded-full bg-slate-100"
                                      >
                                        <div
                                          className="h-full rounded-full bg-blue-600"
                                          style={{
                                            width: `${record.progress}%`,
                                          }}
                                        />
                                      </div>
                                    </div>
                                  )}
                                </td>

                                <td className="whitespace-nowrap px-4 py-4 text-[10px] text-slate-500">
                                  {formatDate(
                                    activeTab ===
                                      "library"
                                      ? record.createdAt
                                      : record.dueAt,
                                  )}
                                </td>

                                <td className="px-5 py-4 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openProject(
                                        record,
                                      )
                                    }
                                    className={SECONDARY_BUTTON}
                                  >
                                    <Eye size={14} />
                                    View
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {connected && directory && (
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 p-4">
                        <p className="text-xs text-slate-500">
                          Page {directory.page} of{" "}
                          {directory.totalPages} ·{" "}
                          {directory.total} records
                        </p>

                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={
                              page <= 1 ||
                              loading ||
                              refreshing
                            }
                            onClick={() =>
                              setPage((previous) =>
                                Math.max(
                                  1,
                                  previous - 1,
                                ),
                              )
                            }
                            className={SECONDARY_BUTTON}
                          >
                            <ArrowLeft size={14} />
                            Previous
                          </button>

                          <button
                            type="button"
                            disabled={
                              page >=
                                directory.totalPages ||
                              loading ||
                              refreshing
                            }
                            onClick={() =>
                              setPage(
                                (previous) =>
                                  previous + 1,
                              )
                            }
                            className={SECONDARY_BUTTON}
                          >
                            Next
                            <ArrowRight size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}
              </div>

              <aside className="space-y-4">
                <section className={`${PANEL} p-5`}>
                  <h2 className="flex items-center gap-2 text-sm font-bold">
                    <ShieldCheck
                      size={19}
                      className="text-emerald-600"
                    />
                    Workspace security
                  </h2>

                  <div className="mt-4 space-y-2">
                    <EligibilityRow
                      label="Authorized API session"
                      verified={connected}
                    />

                    <EligibilityRow
                      label="Internship permission"
                      verified={
                        permissions.internships
                      }
                    />

                    <EligibilityRow
                      label="Project management"
                      verified={
                        permissions.manageInternshipProjects
                      }
                    />

                    <EligibilityRow
                      label="Certificate review"
                      verified={
                        permissions.reviewCertificates
                      }
                    />

                    <EligibilityRow
                      label="Report export"
                      verified={permissions.reports}
                    />
                  </div>
                </section>

                <section className={`${PANEL} p-5`}>
                  <h2 className="flex items-center gap-2 text-sm font-bold">
                    <Activity
                      size={18}
                      className="text-blue-600"
                    />
                    Backend capabilities
                  </h2>

                  <div className="mt-4 space-y-2">
                    <EligibilityRow
                      label="Project creation"
                      verified={
                        capabilities.projectCreation
                      }
                    />

                    <EligibilityRow
                      label="Secure ZIP storage"
                      verified={
                        capabilities.secureFileStorage
                      }
                    />

                    <EligibilityRow
                      label="Student assignments"
                      verified={
                        capabilities.projectAssignment
                      }
                    />

                    <EligibilityRow
                      label="Submission review"
                      verified={
                        capabilities.submissionReview
                      }
                    />

                    <EligibilityRow
                      label="Certificate verification"
                      verified={
                        capabilities.certificateVerification
                      }
                    />

                    <EligibilityRow
                      label="Student dashboard sync"
                      verified={
                        capabilities.studentDashboardSynchronization
                      }
                    />
                  </div>
                </section>

                <section className="rounded-2xl border border-blue-100 bg-blue-50/60 p-5">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-blue-900">
                    <FileArchive size={18} />
                    Project package
                  </h2>

                  <div className="mt-4 space-y-3">
                    {[
                      "Source code ZIP archive",
                      "README and setup instructions",
                      "Project requirements",
                      "Expected output and screenshots",
                      "Evaluation and completion criteria",
                    ].map((item) => (
                      <div
                        key={item}
                        className="flex items-start gap-2 text-xs leading-5 text-slate-600"
                      >
                        <CheckCircle2
                          size={14}
                          className="mt-0.5 shrink-0 text-emerald-600"
                        />

                        {item}
                      </div>
                    ))}
                  </div>
                </section>

                <section className={`${PANEL} p-5`}>
                  <h2 className="flex items-center gap-2 text-sm font-bold">
                    <LockKeyhole
                      size={17}
                      className="text-slate-500"
                    />
                    Eligibility policy
                  </h2>

                  <p className="mt-3 text-xs leading-6 text-slate-500">
                    Project assignments require server-side
                    verification of internship domain,
                    canonical plan, payment evidence,
                    Student Operations approval and the
                    permitted internship period.
                  </p>

                  <p className="mt-3 text-xs leading-6 text-slate-500">
                    ZIP validation in this browser does not
                    replace server-side archive inspection,
                    malware scanning or private storage
                    authorization.
                  </p>
                </section>

                <section className={`${PANEL} p-5`}>
                  <h2 className="text-sm font-bold">
                    Related workspaces
                  </h2>

                  <div className="mt-3 space-y-2">
                    {[
                      {
                        href: "/student-admin/internships",
                        label: "Internships",
                      },
                      {
                        href: "/student-admin/students",
                        label: "Student directory",
                      },
                      {
                        href: "/student-admin/tasks",
                        label: "Internship tasks",
                      },
                    ].map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-3 text-xs font-semibold text-slate-600 transition hover:bg-blue-50 hover:text-blue-700"
                      >
                        {item.label}
                        <ArrowRight size={14} />
                      </Link>
                    ))}

                    {permissions.reviewCertificates && (
                      <Link
                        href="/student-admin/certificates"
                        className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-3 text-xs font-semibold text-slate-600 hover:bg-blue-50"
                      >
                        Certificates
                        <ArrowRight size={14} />
                      </Link>
                    )}
                  </div>
                </section>
              </aside>
            </div>
          </>
        )}

        <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-5 text-[10px] text-slate-400">
          <span>
            CyberNet Careers · Student Operations · Projects
          </span>

          <span>
            Last synchronized:{" "}
            {formatDate(
              directory?.generatedAt ?? null,
            )}
          </span>
        </footer>
      </div>

      <dialog
        ref={uploadDialogRef}
        aria-labelledby="project-upload-title"
        onCancel={(event) => {
          event.preventDefault();
          closeUpload();
        }}
        className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-24px)] max-w-3xl overflow-y-auto rounded-3xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 backdrop:backdrop-blur-sm"
      >
        {showUpload && (
          <>
            <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-100 bg-white p-5 sm:p-6">
              <div>
                <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-blue-600">
                  <CloudUpload size={15} />
                  Project library
                </p>

                <h2
                  id="project-upload-title"
                  className="mt-2 text-xl font-bold"
                >
                  Create project draft
                </h2>

                <p className="mt-1 text-xs leading-6 text-slate-500">
                  Configure project resources, eligible
                  internship plans and learning deadlines.
                </p>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={closeUpload}
                aria-label="Close project creation"
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 disabled:opacity-40"
              >
                <X size={21} />
              </button>
            </header>

            <form
              onSubmit={handleUpload}
              className="space-y-5 p-5 sm:p-6"
            >
              <fieldset
                disabled={saving}
                className="space-y-5"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-2 block text-xs font-semibold">
                      Project title *
                    </span>

                    <input
                      required
                      minLength={5}
                      maxLength={180}
                      value={form.title}
                      onChange={(event) =>
                        updateForm(
                          "title",
                          event.target.value,
                        )
                      }
                      placeholder="Employee Management System"
                      className={INPUT}
                    />
                  </label>

                  <label className="block">
                    <span className="mb-2 block text-xs font-semibold">
                      Project category *
                    </span>

                    <select
                      value={form.kind}
                      onChange={(event) =>
                        updateForm(
                          "kind",
                          event.target.value as ProjectKind,
                        )
                      }
                      className={INPUT}
                    >
                      <option value="Minor">
                        Minor Project
                      </option>

                      <option value="Major">
                        Major Project
                      </option>
                    </select>
                  </label>

                  <label className="block sm:col-span-2">
                    <span className="mb-2 block text-xs font-semibold">
                      Internship domain *
                    </span>

                    <select
                      required
                      value={form.domain}
                      onChange={(event) =>
                        changeDomain(
                          event.target.value,
                        )
                      }
                      className={INPUT}
                    >
                      <option value="">
                        Select active domain
                      </option>

                      {domains.map((domain) => (
                        <option
                          key={domain.name}
                          value={domain.name}
                        >
                          {domain.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <section>
                  <h3 className="text-xs font-bold">
                    Eligible internship plans *
                  </h3>

                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    {PLANS.map((plan) => {
                      const eligible =
                        selectedDomain?.planCodes.includes(
                          plan.code,
                        ) === true;

                      const checked =
                        form.planCodes.includes(
                          plan.code,
                        );

                      return (
                        <label
                          key={plan.code}
                          className={`rounded-xl border p-4 transition ${
                            checked
                              ? "border-blue-400 bg-blue-50"
                              : "border-slate-200"
                          } ${
                            eligible
                              ? "cursor-pointer"
                              : "cursor-not-allowed opacity-40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold">
                              {plan.name}
                            </span>

                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!eligible}
                              onChange={() =>
                                togglePlan(
                                  plan.code,
                                )
                              }
                              className="h-4 w-4 accent-blue-600"
                            />
                          </div>

                          <p className="mt-2 text-lg font-bold">
                            {formatCurrency(
                              plan.amount,
                            )}
                          </p>

                          <p className="mt-1 text-[10px] text-slate-500">
                            {plan.durationDays} days
                          </p>
                        </label>
                      );
                    })}
                  </div>
                </section>

                <div className="grid gap-4 sm:grid-cols-3">
                  <label>
                    <span className="mb-2 block text-xs font-semibold">
                      Available from day
                    </span>

                    <input
                      type="number"
                      required
                      min={1}
                      max={maximumProjectDay}
                      step={1}
                      value={form.availableFromDay}
                      onChange={(event) =>
                        updateForm(
                          "availableFromDay",
                          event.target.value,
                        )
                      }
                      className={INPUT}
                    />
                  </label>

                  <label>
                    <span className="mb-2 block text-xs font-semibold">
                      Submission due day
                    </span>

                    <input
                      type="number"
                      required
                      min={1}
                      max={maximumProjectDay}
                      step={1}
                      value={form.dueDay}
                      onChange={(event) =>
                        updateForm(
                          "dueDay",
                          event.target.value,
                        )
                      }
                      className={INPUT}
                    />
                  </label>

                  <label>
                    <span className="mb-2 block text-xs font-semibold">
                      Maximum marks
                    </span>

                    <input
                      type="number"
                      required
                      min={1}
                      max={1000}
                      step={1}
                      value={form.maximumMarks}
                      onChange={(event) =>
                        updateForm(
                          "maximumMarks",
                          event.target.value,
                        )
                      }
                      className={INPUT}
                    />
                  </label>
                </div>

                <div className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs leading-6 text-blue-800">
                  Selected plans support a maximum
                  project deadline of day{" "}
                  <strong>{maximumProjectDay}</strong>.
                  Actual student deadlines must be
                  calculated by the server from the
                  verified internship start date.
                </div>

                <label className="block">
                  <span className="mb-2 block text-xs font-semibold">
                    Project description *
                  </span>

                  <textarea
                    required
                    minLength={20}
                    maxLength={5000}
                    rows={4}
                    value={form.description}
                    onChange={(event) =>
                      updateForm(
                        "description",
                        event.target.value,
                      )
                    }
                    placeholder="Describe the project objective, expected outcome and practical skills..."
                    className={`${INPUT} resize-y`}
                  />

                  <span className="mt-1 block text-right text-[10px] text-slate-400">
                    {form.description.length}/5000
                  </span>
                </label>

                <label className="block">
                  <span className="mb-2 block text-xs font-semibold">
                    Student instructions and requirements *
                  </span>

                  <textarea
                    required
                    minLength={20}
                    maxLength={20000}
                    rows={6}
                    value={form.instructions}
                    onChange={(event) =>
                      updateForm(
                        "instructions",
                        event.target.value,
                      )
                    }
                    placeholder="Setup steps, required features, technical requirements, testing instructions and submission checklist..."
                    className={`${INPUT} resize-y`}
                  />

                  <span className="mt-1 block text-right text-[10px] text-slate-400">
                    {form.instructions.length}/20000
                  </span>
                </label>

                <label className="block cursor-pointer rounded-2xl border-2 border-dashed border-blue-200 bg-blue-50/60 p-6 text-center transition hover:bg-blue-50">
                  <input
                    type="file"
                    accept=".zip,application/zip,application/x-zip-compressed"
                    onChange={(event) =>
                      void handleFileChange(event)
                    }
                    className="mx-auto block max-w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-600 file:px-3 file:py-2 file:text-xs file:font-bold file:text-white"
                  />

                  <span className="mx-auto mt-4 flex h-12 w-12 items-center justify-center rounded-xl bg-white text-blue-700 shadow-sm">
                    <FileArchive size={23} />
                  </span>

                  <span className="mt-3 block break-all text-sm font-bold">
                    {fileChecking
                      ? "Validating ZIP archive..."
                      : selectedFile?.name ??
                        "Choose project ZIP archive"}
                  </span>

                  <span className="mt-2 block text-xs text-slate-500">
                    {selectedFile
                      ? formatBytes(
                          selectedFile.size,
                        )
                      : "ZIP archive · Maximum 100 MB"}
                  </span>
                </label>
              </fieldset>

              <div className="flex items-start gap-3 rounded-xl border border-amber-100 bg-amber-50 p-4">
                <LockKeyhole
                  size={18}
                  className="mt-0.5 shrink-0 text-amber-700"
                />

                <p className="text-xs leading-6 text-amber-800">
                  Projects are created as drafts. Saving
                  a project does not automatically publish
                  resources, assign students or grant
                  dashboard access.
                </p>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs leading-6 text-rose-800"
                >
                  {formError}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeUpload}
                  className={SECONDARY_BUTTON}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={
                    !canCreate ||
                    saving ||
                    fileChecking ||
                    !selectedFile ||
                    !form.planCodes.length
                  }
                  className={PRIMARY_BUTTON}
                >
                  {saving ? (
                    <RefreshCw
                      size={16}
                      className="animate-spin"
                    />
                  ) : (
                    <CloudUpload size={16} />
                  )}

                  {saving
                    ? "Saving project..."
                    : "Save project draft"}
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>

      <dialog
        ref={detailDialogRef}
        aria-labelledby="project-detail-title"
        onCancel={(event) => {
          event.preventDefault();
          closeProject();
        }}
        className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-24px)] max-w-4xl overflow-y-auto rounded-3xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 backdrop:backdrop-blur-sm"
      >
        {selectedProject && (
          <>
            <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-100 bg-white p-5 sm:p-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    status={selectedProject.status}
                  />

                  <span className="text-[10px] font-semibold text-blue-600">
                    {selectedProject.kind
                      ? `${selectedProject.kind} Project`
                      : "Project details"}
                  </span>
                </div>

                <h2
                  id="project-detail-title"
                  className="mt-3 break-words text-xl font-bold"
                >
                  {selectedProject.title}
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  {selectedProject.domain || "—"}
                </p>
              </div>

              <button
                type="button"
                disabled={reviewSaving}
                onClick={closeProject}
                aria-label="Close project details"
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100"
              >
                <X size={21} />
              </button>
            </header>

            <div className="space-y-5 p-5 sm:p-6">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  {
                    label: "Project identifier",
                    value: selectedProject.id,
                  },
                  {
                    label: "Category",
                    value:
                      selectedProject.kind ?? "—",
                  },
                  {
                    label: "Internship plans",
                    value:
                      selectedProject.planCodes
                        .map(
                          (code) =>
                            PLANS.find(
                              (plan) =>
                                plan.code === code,
                            )?.name ?? code,
                        )
                        .join(", ") || "—",
                  },
                  {
                    label: "Maximum marks",
                    value: formatNumber(
                      selectedProject.maximumMarks,
                    ),
                  },
                  {
                    label: "Marks awarded",
                    value: formatNumber(
                      selectedProject.marks,
                    ),
                  },
                  {
                    label: "Progress",
                    value:
                      selectedProject.progress ===
                      null
                        ? "—"
                        : `${selectedProject.progress}%`,
                  },
                  {
                    label: "Created",
                    value: formatDate(
                      selectedProject.createdAt,
                    ),
                  },
                  {
                    label: "Assigned",
                    value: formatDate(
                      selectedProject.assignedAt,
                    ),
                  },
                  {
                    label: "Submission deadline",
                    value: formatDate(
                      selectedProject.dueAt,
                    ),
                  },
                  {
                    label: "Submitted",
                    value: formatDate(
                      selectedProject.submittedAt,
                    ),
                  },
                  {
                    label: "Reviewed",
                    value: formatDate(
                      selectedProject.reviewedAt,
                    ),
                  },
                  {
                    label: "Last updated",
                    value: formatDate(
                      selectedProject.updatedAt,
                    ),
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl border border-slate-100 bg-slate-50 p-4"
                  >
                    <p className="text-[10px] font-semibold text-slate-500">
                      {item.label}
                    </p>

                    <p className="mt-2 break-all text-xs font-bold text-slate-800">
                      {item.value}
                    </p>
                  </div>
                ))}
              </div>

              <section className={`${PANEL} p-4`}>
                <h3 className="text-sm font-bold">
                  Project description
                </h3>

                <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-7 text-slate-600">
                  {selectedProject.description ||
                    "Description unavailable."}
                </p>
              </section>

              <section className={`${PANEL} p-4`}>
                <h3 className="text-sm font-bold">
                  Instructions and requirements
                </h3>

                <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-7 text-slate-600">
                  {selectedProject.instructions ||
                    "Instructions unavailable."}
                </p>
              </section>

              <section className={`${PANEL} p-4`}>
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                    <FileArchive size={21} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-bold">
                      Project resource
                    </h3>

                    <p className="mt-1 break-all text-xs text-slate-500">
                      {selectedProject.fileName ||
                        "Resource unavailable"}
                    </p>

                    <p className="mt-1 text-[10px] text-slate-400">
                      {formatBytes(
                        selectedProject.fileSize,
                      )}
                    </p>
                  </div>

                  <span
                    className={`text-[10px] font-bold ${
                      selectedProject.resourceAvailable
                        ? "text-emerald-700"
                        : "text-amber-700"
                    }`}
                  >
                    {selectedProject.resourceAvailable
                      ? "Stored"
                      : "Not verified"}
                  </span>
                </div>

                <p className="mt-3 text-xs leading-6 text-slate-500">
                  Resource downloads require a verified,
                  authorized backend download endpoint.
                  Private storage URLs are not exposed
                  by this workspace.
                </p>
              </section>

              {activeTab !== "library" && (
                <>
                  <section className={`${PANEL} p-4`}>
                    <h3 className="flex items-center gap-2 text-sm font-bold">
                      <Users
                        size={18}
                        className="text-blue-600"
                      />
                      Student information
                    </h3>

                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      {[
                        [
                          "Student name",
                          selectedProject.studentName,
                        ],
                        [
                          "Student ID",
                          selectedProject.studentId,
                        ],
                        [
                          "Permanent Intern ID",
                          selectedProject.internId,
                        ],
                        [
                          "Email",
                          selectedProject.email,
                        ],
                        [
                          "Internship start",
                          formatDate(
                            selectedProject.internshipStartedAt,
                          ),
                        ],
                        [
                          "Internship end",
                          formatDate(
                            selectedProject.internshipEndsAt,
                          ),
                        ],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <p className="text-[10px] text-slate-500">
                            {label}
                          </p>

                          <p className="mt-1 break-all text-xs font-semibold">
                            {value || "—"}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className={`${PANEL} p-4`}>
                    <h3 className="flex items-center gap-2 text-sm font-bold">
                      <ShieldCheck
                        size={18}
                        className="text-emerald-600"
                      />
                      Server-reported eligibility
                    </h3>

                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                      <EligibilityRow
                        label="Verified payment"
                        verified={
                          selectedProject.verifiedPayment
                        }
                      />

                      <EligibilityRow
                        label="Operations approval"
                        verified={
                          selectedProject.operationsApproved
                        }
                      />

                      <EligibilityRow
                        label="Dashboard access"
                        verified={
                          selectedProject.dashboardActive
                        }
                      />

                      <EligibilityRow
                        label="Internship completed"
                        verified={
                          selectedProject.internshipCompleted
                        }
                      />

                      <EligibilityRow
                        label="Required projects approved"
                        verified={
                          selectedProject.requiredProjectsApproved
                        }
                      />

                      <EligibilityRow
                        label="Certificate eligibility"
                        verified={
                          selectedProject.certificateEligible
                        }
                      />
                    </div>
                  </section>

                  <section className={`${PANEL} p-4`}>
                    <h3 className="text-sm font-bold">
                      Submission evidence
                    </h3>

                    <div className="mt-3 space-y-3">
                      {selectedProject.repositoryUrl ? (
                        <a
                          href={
                            selectedProject.repositoryUrl
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          <span className="break-all">
                            Source code repository
                          </span>

                          <ArrowRight
                            size={15}
                            className="shrink-0"
                          />
                        </a>
                      ) : (
                        <p className="text-xs text-slate-500">
                          Repository link unavailable.
                        </p>
                      )}

                      {selectedProject.deploymentUrl ? (
                        <a
                          href={
                            selectedProject.deploymentUrl
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          Live deployment
                          <ArrowRight size={15} />
                        </a>
                      ) : (
                        <p className="text-xs text-slate-500">
                          Deployment link unavailable.
                        </p>
                      )}
                    </div>

                    <p className="mt-3 text-[10px] leading-5 text-slate-400">
                      External links are student-provided
                      evidence and have not been verified
                      for safety or correctness.
                    </p>
                  </section>

                  {selectedProject.feedback && (
                    <section className={`${PANEL} p-4`}>
                      <h3 className="text-sm font-bold">
                        Previous review feedback
                      </h3>

                      <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-6 text-slate-600">
                        {selectedProject.feedback}
                      </p>
                    </section>
                  )}
                </>
              )}

              {activeTab === "submissions" &&
                canReview &&
                selectedProject.reviewAllowed &&
                selectedProject.updatedAt &&
                ["submitted", "under_review"].includes(
                  selectedProject.status,
                ) && (
                  <form
                    onSubmit={handleReview}
                    className="space-y-4 rounded-2xl border border-blue-200 bg-blue-50/40 p-5"
                  >
                    <h3 className="flex items-center gap-2 text-sm font-bold">
                      <FileCheck2
                        size={19}
                        className="text-blue-700"
                      />
                      Submission evaluation
                    </h3>

                    <fieldset
                      disabled={reviewSaving}
                      className="space-y-4"
                    >
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label>
                          <span className="mb-2 block text-xs font-semibold">
                            Review decision
                          </span>

                          <select
                            value={reviewDecision}
                            onChange={(event) =>
                              setReviewDecision(
                                event.target.value,
                              )
                            }
                            className={INPUT}
                          >
                            <option value="approved">
                              Approve submission
                            </option>

                            <option value="revision_required">
                              Request revision
                            </option>

                            <option value="rejected">
                              Reject submission
                            </option>
                          </select>
                        </label>

                        <label>
                          <span className="mb-2 block text-xs font-semibold">
                            Marks awarded
                          </span>

                          <input
                            type="number"
                            required
                            min={0}
                            max={
                              selectedProject.maximumMarks ??
                              0
                            }
                            step={1}
                            value={reviewMarks}
                            onChange={(event) =>
                              setReviewMarks(
                                event.target.value,
                              )
                            }
                            className={INPUT}
                          />
                        </label>
                      </div>

                      <label className="block">
                        <span className="mb-2 block text-xs font-semibold">
                          Evaluation feedback *
                        </span>

                        <textarea
                          required
                          minLength={10}
                          maxLength={5000}
                          rows={5}
                          value={reviewFeedback}
                          onChange={(event) =>
                            setReviewFeedback(
                              event.target.value,
                            )
                          }
                          placeholder="Document the evaluation, strengths, issues and required improvements..."
                          className={`${INPUT} resize-y`}
                        />
                      </label>
                    </fieldset>

                    {reviewError && (
                      <p
                        role="alert"
                        className="rounded-xl bg-rose-50 p-3 text-xs leading-6 text-rose-800"
                      >
                        {reviewError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={
                        reviewSaving ||
                        !canReview ||
                        selectedProject.maximumMarks ===
                          null
                      }
                      className={PRIMARY_BUTTON}
                    >
                      {reviewSaving ? (
                        <RefreshCw
                          size={16}
                          className="animate-spin"
                        />
                      ) : (
                        <CheckCircle2 size={16} />
                      )}

                      {reviewSaving
                        ? "Saving review..."
                        : "Confirm evaluation"}
                    </button>
                  </form>
                )}

              <div className="flex justify-end border-t border-slate-100 pt-4">
                <button
                  type="button"
                  disabled={reviewSaving}
                  onClick={closeProject}
                  className={SECONDARY_BUTTON}
                >
                  Close details
                </button>
              </div>
            </div>
          </>
        )}
      </dialog>
    </main>
  );
}