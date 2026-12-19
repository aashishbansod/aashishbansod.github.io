"use client";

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
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Code2,
  Download,
  Layers3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Target,
  Users,
  X,
} from "lucide-react";

const API_URL = "/api/student-admin/coding";
const PAGE_SIZE = 10;
const REQUEST_TIMEOUT = 25000;
const REFRESH_INTERVAL = 30000;

const PLANS = [
  {
    code: "ONE_MONTH",
    label: "1 Month",
    days: 30,
    price: 499,
  },
  {
    code: "THREE_MONTHS",
    label: "3 Months",
    days: 90,
    price: 999,
  },
  {
    code: "SIX_MONTHS",
    label: "6 Months",
    days: 180,
    price: 1699,
  },
] as const;

type PlanCode = (typeof PLANS)[number]["code"];
type Difficulty = "easy" | "medium" | "hard";
type Tab = "overview" | "questions" | "schedule" | "analytics";
type UnknownRecord = Record<string, unknown>;

const LANGUAGES = [
  "JavaScript",
  "TypeScript",
  "Java",
  "Python",
  "C",
  "C++",
  "SQL",
] as const;

const TABS = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "questions", label: "Question Bank", icon: BookOpen },
  { id: "schedule", label: "Daily Schedule", icon: CalendarDays },
  { id: "analytics", label: "Student Analytics", icon: BarChart3 },
] as const;

const STAT_KEYS = [
  "totalQuestions",
  "publishedQuestions",
  "draftQuestions",
  "totalStudents",
  "activeStudents",
  "submissionsToday",
  "completedToday",
  "attendanceToday",
  "averageProgress",
  "totalSubmissions",
  "passedSubmissions",
  "pendingSubmissions",
] as const;

type StatKey = (typeof STAT_KEYS)[number];
type CodingStats = Record<StatKey, number | null>;

type Domain = {
  name: string;
  plans: PlanCode[];
};

type Permissions = {
  internships: boolean;
  manageInternshipCoding: boolean;
  reports: boolean;
  publish: boolean;
  archive: boolean;
};

type CodingQuestion = {
  version: number | null;
  starterCode: string;
  allowResubmission: boolean;
  maxAttempts: number;
  estimatedMinutes: number;
  id: string;
  title: string;
  topic: string;
  track: string;
  difficulty: string;
  dayNumber: number | null;
  durationDays: number | null;
  planCode: PlanCode | null;
  planMismatch: boolean;
  points: number | null;
  status: string;
  language: string;
  createdAt: string | null;
  updatedAt: string | null;
  problemStatement: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
  sampleInput: string;
  sampleOutput: string;
  explanation: string;
};

type CodingStudent = {
  id: string;
  studentName: string;
  studentId: string;
  track: string;
  durationDays: number | null;
  planCode: PlanCode | null;
  completedDays: number | null;
  progress: number | null;
  attendance: number | null;
  streak: number | null;
  lastSubmissionAt: string | null;
  status: string;
};

type QuestionForm = {
  title: string;
  track: string;
  topic: string;
  difficulty: Difficulty;
  language: string;
  planCode: PlanCode;
  dayNumber: string;
  points: string;
  problemStatement: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
  sampleInput: string;
  sampleOutput: string;
  explanation: string;
};

type Directory = {
  domains: Domain[];
  questions: CodingQuestion[];
  students: CodingStudent[];
  stats: CodingStats;
  permissions: Permissions;
  permissionsAvailable: boolean;
  total: number;
  totalPages: number;
  page: number;
  generatedAt: string | null;
};

const EMPTY_PERMISSIONS: Permissions = {
  internships: false,
  manageInternshipCoding: false,
  reports: false,
  publish: false,
  archive: false,
};

const EMPTY_STATS = Object.fromEntries(
  STAT_KEYS.map((key) => [key, null]),
) as CodingStats;

const EMPTY_FORM: QuestionForm = {
  title: "",
  track: "",
  topic: "",
  difficulty: "easy",
  language: "JavaScript",
  planCode: "ONE_MONTH",
  dayNumber: "1",
  points: "10",
  problemStatement: "",
  inputFormat: "",
  outputFormat: "",
  constraints: "",
  sampleInput: "",
  sampleOutput: "",
  explanation: "",
};

const INPUT =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:opacity-60";

const TEXTAREA =
  "w-full resize-y rounded-xl border border-slate-200 bg-white p-3 text-sm leading-6 text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:opacity-60";

const BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";

const PRIMARY =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40";

const PANEL =
  "rounded-2xl border border-slate-200 bg-white shadow-sm";

class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function record(value: unknown): UnknownRecord {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function text(
  value: unknown,
  fallback = "",
  maxLength = 12000,
): string {
  if (typeof value !== "string") return fallback;

  const cleaned = value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLength);

  return cleaned || fallback;
}

function numberValue(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (typeof value === "string" && !value.trim()) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : null;
}

function integer(value: unknown): number | null {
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

function validDate(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : null;
}

function dateLabel(value: string | null): string {
  if (!value) return "Not available";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Not available";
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

function normalizeKey(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizePlanCode(value: unknown): PlanCode | null {
  const normalized = text(value)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if (
    normalized === "ONE_MONTH" ||
    normalized === "1_MONTH" ||
    normalized === "1_MONTHS" ||
    normalized === "1M"
  ) {
    return "ONE_MONTH";
  }

  if (
    normalized === "THREE_MONTHS" ||
    normalized === "3_MONTH" ||
    normalized === "3_MONTHS" ||
    normalized === "3M"
  ) {
    return "THREE_MONTHS";
  }

  if (
    normalized === "SIX_MONTHS" ||
    normalized === "6_MONTH" ||
    normalized === "6_MONTHS" ||
    normalized === "6M"
  ) {
    return "SIX_MONTHS";
  }

  return null;
}

function getPlan(code: PlanCode | null) {
  return PLANS.find((plan) => plan.code === code) ?? null;
}

function getPlanByDays(days: number | null) {
  return PLANS.find((plan) => plan.days === days) ?? null;
}

function resolvePlan(
  value: unknown,
  days: number | null,
): PlanCode | null {
  const explicit = text(value);

  if (explicit) {
    return normalizePlanCode(explicit);
  }

  return getPlanByDays(days)?.code ?? null;
}

function formatNumber(value: number | null): string {
  return value === null
    ? "—"
    : value.toLocaleString("en-IN", {
        maximumFractionDigits: 2,
      });
}

function formatPercent(value: number | null): string {
  return value === null ? "—" : `${formatNumber(value)}%`;
}

function normalizeQuestion(value: unknown): CodingQuestion {
  const row = record(value);

  const durationDays = integer(
    row.durationDays ?? row.internshipDurationDays,
  );

  const planCode = resolvePlan(
    row.planCode ?? row.internshipPlanCode,
    durationDays,
  );

  const plan = getPlan(planCode);
  const dayNumber = integer(row.dayNumber);

  return {
    version: integer(row.version),
    allowResubmission: row.allowResubmission === true,
    maxAttempts: integer(row.maxAttempts) ?? 1,
    estimatedMinutes: integer(row.estimatedMinutes) ?? 30,
    starterCode: typeof row.starterCode === "string" ? row.starterCode : "",
    id: text(row.id ?? row._id, "", 128),
    title: text(row.title, "Untitled question", 180),
    topic: text(row.topic, "Unspecified", 100),
    track: text(row.track ?? row.domain, "Unspecified", 180),
    difficulty: text(row.difficulty, "unknown", 30).toLowerCase(),
    dayNumber,
    durationDays,
    planCode,
    planMismatch:
      !plan ||
      durationDays !== plan.days ||
      dayNumber === null ||
      dayNumber < 1 ||
      dayNumber > plan.days,
    points: integer(row.points),
    status: text(row.status, "unknown", 40).toLowerCase(),
    language: text(row.language, "Unspecified", 50),
    createdAt: validDate(row.createdAt),
    updatedAt: validDate(row.updatedAt),
    problemStatement: text(row.problemStatement),
    inputFormat: text(row.inputFormat, "", 3000),
    outputFormat: text(row.outputFormat, "", 3000),
    constraints: text(row.constraints, "", 3000),
    sampleInput: typeof row.sampleInput === "string" ? row.sampleInput : "",
    sampleOutput: typeof row.sampleOutput === "string" ? row.sampleOutput : "",
    explanation: text(row.explanation, "", 5000),
  };
}

function normalizeStudent(value: unknown): CodingStudent {
  const row = record(value);

  const durationDays = integer(
    row.durationDays ?? row.internshipDurationDays,
  );

  const planCode = resolvePlan(
    row.planCode ?? row.internshipPlanCode,
    durationDays,
  );

  return {
    id: text(row.id ?? row._id ?? row.studentId, "", 128),
    studentName: text(
      row.studentName ?? row.fullName,
      "Student",
      180,
    ),
    studentId: text(
      row.internId ?? row.studentId,
      "Not available",
      128,
    ),
    track: text(row.track ?? row.domain, "Unspecified", 180),
    durationDays,
    planCode,
    completedDays: integer(row.completedDays),
    progress: percentage(row.progress),
    attendance: percentage(row.attendance),
    streak: integer(row.streak),
    lastSubmissionAt: validDate(row.lastSubmissionAt),
    status: text(row.status, "unknown", 50).toLowerCase(),
  };
}

function normalizeStats(value: unknown): CodingStats {
  const row = record(value);

  return Object.fromEntries(
    STAT_KEYS.map((key) => [
      key,
      key === "averageProgress" || key === "attendanceToday"
        ? percentage(row[key])
        : integer(row[key]),
    ]),
  ) as CodingStats;
}

function normalizePermissions(value: unknown): Permissions {
  const row = record(value);

  return {
    internships: row.internships === true,
    manageInternshipCoding: row.manageInternshipCoding === true,
    reports: row.reports === true,
    publish: false,
    archive: false,
  };
}

function parseDomains(value: unknown): Domain[] {
  if (!Array.isArray(value)) throw new Error("Invalid coding catalog response.");
  return value.flatMap((item): Domain[] => {
    const row = record(item);
    const name = text(row.name, "", 150);
    const plans = Array.isArray(row.eligiblePlanCodes) ? PLANS.filter(plan => (row.eligiblePlanCodes as unknown[]).includes(plan.code)).map(plan => plan.code) : [];
    return name && plans.length ? [{ name, plans }] : [];
  });
}

function parseDirectory(
  payload: UnknownRecord,
  requestedPage: number,
): Directory {
  const data = record(payload.data);
  const capabilities = record(data.capabilities);
  const catalog = data.plans;
  if (!Array.isArray(catalog) || catalog.length !== PLANS.length || !PLANS.every(plan => catalog.filter(item => { const row = record(item); return row.code === plan.code && row.durationDays === plan.days && row.amount === plan.price && row.currency === "INR"; }).length === 1)) throw new Error("Internship plan configuration mismatch.");
  if (capabilities.mainAdminPermissionValidation !== true || capabilities.canonicalPlanValidation !== true || capabilities.questionManagement !== true) throw new Error("Coding authorization policy is unavailable.");

  const source = Array.isArray(data.questions)
    ? data.questions
    : Array.isArray(data.records)
      ? data.records
      : null;

  if (!source) {
    throw new Error("Invalid coding question response.");
  }

  const questions = source.map(normalizeQuestion);

  if (
    questions.some((question) => !question.id) ||
    new Set(questions.map((question) => question.id)).size !==
      questions.length
  ) {
    throw new Error("Invalid or duplicate question identifiers.");
  }

  const studentSource = Array.isArray(data.students)
    ? data.students
    : [];

  const studentMap = new Map<string, CodingStudent>();

  for (const item of studentSource) {
    const student = normalizeStudent(item);

    if (student.id) {
      studentMap.set(student.id, student);
    }
  }

  const pagination = record(data.pagination);
  const total = integer(pagination.total ?? data.total);
  const page = integer(pagination.page) ?? requestedPage;
  const limit = integer(pagination.limit) ?? PAGE_SIZE;

  if (
    total === null ||
    page !== requestedPage ||
    page < 1 ||
    limit < 1 ||
    limit > 100 ||
    questions.length > limit ||
    questions.length > total
  ) {
    throw new Error("Invalid coding pagination response.");
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  const viewer = record(data.viewer ?? payload.viewer);

  const permissionSource =
    viewer.effectivePermissions ??
    data.effectivePermissions ??
    data.permissions ??
    viewer.permissions ??
    payload.permissions;

  return {
    questions,
    students: Array.from(studentMap.values()),
    stats: normalizeStats(data.stats ?? data.statistics),
    domains: parseDomains(data.domains),
    permissions: viewer.mainAdminApproved === true ? { ...normalizePermissions(permissionSource), publish: capabilities.questionPublication === true, archive: capabilities.questionArchiving === true } : EMPTY_PERMISSIONS,
    permissionsAvailable:
      Object.keys(record(permissionSource)).length > 0,
    total,
    totalPages,
    page,
    generatedAt: validDate(data.generatedAt),
  };
}

async function requestJson(
  url: string,
  options: RequestInit = {},
  externalSignal?: AbortSignal,
): Promise<UnknownRecord> {
  const controller = new AbortController();

  let timedOut = false;

  const abort = () => controller.abort();

  if (externalSignal?.aborted) {
    controller.abort();
  }

  externalSignal?.addEventListener("abort", abort, {
    once: true,
  });

  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT);

  try {
    const headers = new Headers(options.headers);

    headers.set("Accept", "application/json");

    const response = await fetch(url, {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers,
      signal: controller.signal,
    });

    const payload = record(
      await response.json().catch(() => null),
    );

    if (!response.ok || payload.success !== true) {
      const defaultMessage =
        response.status === 401
          ? "Your session has expired."
          : response.status === 403
            ? "Main Admin authorization is required."
            : response.status === 409
              ? "A conflicting record already exists."
              : response.status === 429
                ? "Too many requests. Please try again later."
                : `Request failed (${response.status}).`;

      throw new ApiError(
        text(payload.message, defaultMessage, 500),
        response.status,
      );
    }

    return payload;
  } catch (error) {
    if (timedOut) {
      throw new ApiError(
        "The request timed out. Refresh before retrying a write operation.",
        408,
      );
    }

    throw error;
  } finally {
    window.clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", abort);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "An unexpected error occurred.";
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function isAuthorizationError(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    (error.status === 401 || error.status === 403)
  );
}

function csvCell(value: unknown): string {
  let content = String(value ?? "");

  if (/^[\s\uFEFF]*[=+\-@]/.test(content)) {
    content = `'${content}`;
  }

  return `"${content.replace(/"/g, '""')}"`;
}

function downloadCsv(
  filename: string,
  headers: string[],
  rows: unknown[][],
) {
  const content = [
    headers.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
  ].join("\r\n");

  const blob = new Blob(["\uFEFF", content], {
    type: "text/csv;charset=utf-8;",
  });

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = filename;

  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function statusClass(status: string): string {
  if (
    status === "published" ||
    status === "active" ||
    status === "completed" ||
    status === "passed"
  ) {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }

  if (
    status === "failed" ||
    status === "suspended" ||
    status === "rejected"
  ) {
    return "border-rose-200 bg-rose-50 text-rose-700";
  }

  if (
    status === "draft" ||
    status === "pending" ||
    status === "medium"
  ) {
    return "border-amber-200 bg-amber-50 text-amber-700";
  }

  if (status === "easy") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }

  if (status === "hard") {
    return "border-rose-200 bg-rose-50 text-rose-700";
  }

  return "border-slate-200 bg-slate-100 text-slate-600";
}

function Status({ value }: { value: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold capitalize ${statusClass(value)}`}
    >
      {value.replace(/_/g, " ")}
    </span>
  );
}

function Field({
  label,
  required = false,
  children,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-2 block text-xs font-bold text-slate-700">
        {label}
        {required ? (
          <span className="ml-1 text-rose-600">*</span>
        ) : null}
      </span>
      {children}
    </label>
  );
}

function Metric({
  label,
  value,
  detail,
  icon,
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: ReactNode;
}) {
  return (
    <div className={`${PANEL} p-5`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-500">
            {label}
          </p>
          <p className="mt-3 text-3xl font-extrabold tracking-tight text-slate-950">
            {value}
          </p>
          <p className="mt-2 text-[11px] leading-5 text-slate-500">
            {detail}
          </p>
        </div>
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
          {icon}
        </div>
      </div>
    </div>
  );
}

function Progress({
  value,
}: {
  value: number | null;
}) {
  if (value === null) {
    return (
      <span className="text-xs text-slate-400">
        Not available
      </span>
    );
  }

  return (
    <div className="flex min-w-[110px] items-center gap-2">
      <div
        role="progressbar"
        aria-label="Student progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"
      >
        <div
          className="h-full rounded-full bg-blue-600 transition-all"
          style={{ width: `${value}%` }}
        />
      </div>
      <span className="text-xs font-bold text-slate-600">
        {formatPercent(value)}
      </span>
    </div>
  );
}

function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
        <Code2 size={26} />
      </div>
      <h3 className="mt-4 text-sm font-extrabold text-slate-900">
        {title}
      </h3>
      <p className="mt-2 max-w-md text-xs leading-6 text-slate-500">
        {description}
      </p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      role={error ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-xl border p-4 text-xs leading-6 ${
        error
          ? "border-rose-200 bg-rose-50 text-rose-800"
          : "border-amber-200 bg-amber-50 text-amber-900"
      }`}
    >
      <AlertCircle size={17} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Modal({
  title,
  subtitle,
  children,
  onClose,
  busy = false,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  const busyRef = useRef(busy);

  useEffect(() => {
    closeRef.current = onClose;
    busyRef.current = busy;
  }, [onClose, busy]);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) return;

    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;

    document.body.style.overflow = "hidden";

    if (!dialog.open) {
      dialog.showModal();
    }

    const handleCancel = (event: Event) => {
      event.preventDefault();

      if (!busyRef.current) {
        closeRef.current();
      }
    };

    dialog.addEventListener("cancel", handleCancel);

    return () => {
      dialog.removeEventListener("cancel", handleCancel);

      if (dialog.open) {
        dialog.close();
      }

      document.body.style.overflow = previousOverflow;

      if (previousFocus instanceof HTMLElement) {
        previousFocus.focus();
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label={title}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-24px)] max-w-5xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-slate-100 bg-white p-5">
        <div>
          <p className="mb-1 text-[10px] font-extrabold uppercase tracking-widest text-blue-600">
            CyberNet Coding Workspace
          </p>
          <h2 className="text-lg font-extrabold">{title}</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            {subtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Close dialog"
          className={BUTTON}
        >
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

function StudentTable({
  students,
}: {
  students: CodingStudent[];
}) {
  if (!students.length) {
    return (
      <EmptyState
        title="No student records available"
        description="Student progress appears when the coding API returns authorized student records."
      />
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-left text-xs">
        <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
          <tr>
            {[
              "Student",
              "Domain",
              "Plan",
              "Completed days",
              "Progress",
              "Attendance",
              "Streak",
              "Last submission",
              "Status",
            ].map((label) => (
              <th key={label} className="px-4 py-4 font-bold">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {students.map((student) => {
            const plan = getPlan(student.planCode);

            return (
              <tr
                key={student.id}
                className="border-t border-slate-100 hover:bg-slate-50"
              >
                <td className="px-4 py-4">
                  <p className="font-bold text-slate-900">
                    {student.studentName}
                  </p>
                  <p className="mt-1 text-[10px] text-slate-500">
                    {student.studentId}
                  </p>
                </td>
                <td className="px-4 py-4 text-slate-600">
                  {student.track}
                </td>
                <td className="px-4 py-4">
                  <p className="font-bold">
                    {plan?.label ?? "Legacy / unverified"}
                  </p>
                  <p className="mt-1 text-slate-500">
                    {formatNumber(student.durationDays)} days
                  </p>
                </td>
                <td className="px-4 py-4 font-semibold">
                  {formatNumber(student.completedDays)} /{" "}
                  {formatNumber(student.durationDays)}
                </td>
                <td className="px-4 py-4">
                  <Progress value={student.progress} />
                </td>
                <td className="px-4 py-4 font-semibold">
                  {formatPercent(student.attendance)}
                </td>
                <td className="px-4 py-4">
                  {formatNumber(student.streak)} days
                </td>
                <td className="px-4 py-4 text-slate-500">
                  {dateLabel(student.lastSubmissionAt)}
                </td>
                <td className="px-4 py-4">
                  <Status value={student.status} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function StudentAdminCodingPage() {
  const directoryAbort = useRef<AbortController | null>(null);
  const catalogAbort = useRef<AbortController | null>(null);
  const mutationAbort = useRef<AbortController | null>(null);
  const requestSequence = useRef(0);
  const catalogSequence = useRef(0);
  const savingRef = useRef(false);
  const blockedRef = useRef(false);
  const mountedRef = useRef(false);
  const cooldownRef = useRef(0);

  const [tab, setTab] = useState<Tab>("overview");
  const [questions, setQuestions] = useState<CodingQuestion[]>([]);
  const [students, setStudents] = useState<CodingStudent[]>([]);
  const [stats, setStats] = useState<CodingStats>(EMPTY_STATS);
  const [domains, setDomains] = useState<Domain[]>([]);

  const [permissions, setPermissions] =
    useState<Permissions>(EMPTY_PERMISSIONS);

  const [permissionsAvailable, setPermissionsAvailable] =
    useState(false);

  const [connected, setConnected] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");
  const [lastUpdated, setLastUpdated] = useState<string | null>(
    null,
  );

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [track, setTrack] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [status, setStatus] = useState("");
  const [planFilter, setPlanFilter] = useState("");
  const [studentSearch, setStudentSearch] = useState("");

  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [reloadVersion, setReloadVersion] = useState(0);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<CodingQuestion | null>(null);
  const [starterCode, setStarterCode] = useState("");
  const [allowResubmission, setAllowResubmission] = useState(true);
  const [maxAttempts, setMaxAttempts] = useState("10");
  const [estimatedMinutes, setEstimatedMinutes] = useState("30");
  const [tests, setTests] = useState("");
  const [replaceTests, setReplaceTests] = useState(false);
  const [selectedQuestion, setSelectedQuestion] =
    useState<CodingQuestion | null>(null);

  const [form, setForm] = useState<QuestionForm>({
    ...EMPTY_FORM,
  });

  const [schedulePlan, setSchedulePlan] =
    useState<PlanCode>("ONE_MONTH");

  const [scheduleDomain, setScheduleDomain] = useState("");

  const canManage =
    connected &&
    !blocked &&
    permissions.internships &&
    permissions.manageInternshipCoding;

  const canCreate =
    canManage &&
    !loading &&
    !catalogLoading &&
    !catalogError &&
    domains.length > 0;

  const canExport =
    connected &&
    !blocked &&
    permissions.reports;

  const selectedPlan = getPlan(form.planCode);

  const formDomain = domains.find(
    (domain) => normalizeKey(domain.name) === normalizeKey(form.track),
  );

  const eligibleFormPlans = PLANS.filter((plan) =>
    formDomain?.plans.includes(plan.code),
  );

  const handleAuthorizationError = useCallback(
    (requestError: ApiError) => {
      blockedRef.current = true;

      requestSequence.current += 1;
      catalogSequence.current += 1;

      directoryAbort.current?.abort();
      catalogAbort.current?.abort();
      mutationAbort.current?.abort();

      setBlocked(true);
      setConnected(false);
      setLoading(false);
      setRefreshing(false);
      setCatalogLoading(false);
      setPermissions(EMPTY_PERMISSIONS);
      setPermissionsAvailable(false);
      setQuestions([]);
      setStudents([]);
      setDomains([]);
      setStats(EMPTY_STATS);
      setTotal(0);
      setTotalPages(1);
      setLastUpdated(null);
      setShowForm(false);
      setSelectedQuestion(null);
      setForm({ ...EMPTY_FORM });
      setSuccess("");
      setError(requestError.message);

      if (requestError.status === 401) {
        window.location.replace(
          "/login?mode=student-admin&next=%2Fstudent-admin%2Fcoding",
        );
      }
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    const catalogController = catalogAbort.current;

    return () => {
      mountedRef.current = false;
      requestSequence.current += 1;
      catalogSequence.current += 1;
      directoryAbort.current?.abort();
      catalogController?.abort();
      mutationAbort.current?.abort();
    };
  }, []);

  const loadCodingData = useCallback(
    async (initial = false) => {
      if (
        blockedRef.current ||
        Date.now() < cooldownRef.current
      ) {
        return;
      }

      directoryAbort.current?.abort();

      const controller = new AbortController();
      directoryAbort.current = controller;

      const sequence = ++requestSequence.current;

      if (initial) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }

      setError("");

      const params = new URLSearchParams({
        page: String(page),
        limit: String(PAGE_SIZE),
      });

      if (search) params.set("search", search);
      if (track) params.set("track", track);
      if (difficulty) params.set("difficulty", difficulty);
      if (status) params.set("status", status);
      if (planFilter) params.set("planCode", planFilter);

      try {
        const payload = await requestJson(
          `${API_URL}?${params.toString()}`,
          {},
          controller.signal,
        );

        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          sequence !== requestSequence.current ||
          blockedRef.current
        ) {
          return;
        }

        const directory = parseDirectory(payload, page);

        setQuestions(directory.questions);
        setDomains(directory.domains);
        setCatalogLoading(false);
        setCatalogError("");
        setStudents(directory.students);
        setStats(directory.stats);
        setPermissions(directory.permissions);
        setPermissionsAvailable(
          directory.permissionsAvailable,
        );

        setTotal(directory.total);
        setTotalPages(directory.totalPages);
        setLastUpdated(
          directory.generatedAt ?? new Date().toISOString(),
        );

        setConnected(true);

        if (page > directory.totalPages) {
          setPage(directory.totalPages);
        }

        if (
          !directory.permissions.internships ||
          !directory.permissions.manageInternshipCoding
        ) {
          setShowForm(false);
        }
      } catch (requestError) {
        if (
          !mountedRef.current ||
          sequence !== requestSequence.current ||
          isAbortError(requestError)
        ) {
          return;
        }

        if (isAuthorizationError(requestError)) {
          handleAuthorizationError(requestError);
          return;
        }

        if (
          requestError instanceof ApiError &&
          requestError.status === 429
        ) {
          cooldownRef.current = Date.now() + 60000;
        }

        setConnected(false);
        setCatalogLoading(false);
        setPermissions(EMPTY_PERMISSIONS);
        setError(errorMessage(requestError));
      } finally {
        if (
          mountedRef.current &&
          sequence === requestSequence.current
        ) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      page,
      search,
      track,
      difficulty,
      status,
      planFilter,
      handleAuthorizationError,
    ],
  );

  const loadDomains = useCallback(async () => {
    await loadCodingData(false);
  }, [loadCodingData]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCodingData(true);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      directoryAbort.current?.abort();
    };
  }, [loadCodingData, reloadVersion]);

  useEffect(() => {
    if (blocked) return;

    const timer = window.setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        !savingRef.current &&
        !showForm
      ) {
        void loadCodingData(false);
      }
    }, REFRESH_INTERVAL);

    return () => window.clearInterval(timer);
  }, [loadCodingData, blocked, showForm]);

  const availableTracks = useMemo(() => {
    return Array.from(
      new Set([
        ...domains.map((domain) => domain.name),
        ...questions.map((question) => question.track),
        ...students.map((student) => student.track),
      ]),
    ).sort((a, b) => a.localeCompare(b));
  }, [domains, questions, students]);

  const visibleQuestions = useMemo(() => {
    return questions.filter(
      (question) =>
        !planFilter || question.planCode === planFilter,
    );
  }, [questions, planFilter]);

  const visibleStudents = useMemo(() => {
    const query = normalizeKey(studentSearch);

    return students.filter((student) => {
      if (planFilter && student.planCode !== planFilter) {
        return false;
      }

      if (!query) return true;

      return normalizeKey(
        `${student.studentName} ${student.studentId} ${student.track}`,
      ).includes(query);
    });
  }, [students, studentSearch, planFilter]);

  const completionRate = useMemo(() => {
    const passed = stats.passedSubmissions;
    const submissions = stats.totalSubmissions;

    if (
      passed === null ||
      submissions === null ||
      submissions === 0 ||
      passed > submissions
    ) {
      return null;
    }

    return Math.round((passed / submissions) * 100);
  }, [stats]);

  const scheduleQuestions = useMemo(() => {
    return questions.filter(
      (question) =>
        question.planCode === schedulePlan &&
        (!scheduleDomain ||
          normalizeKey(question.track) ===
            normalizeKey(scheduleDomain)),
    );
  }, [questions, schedulePlan, scheduleDomain]);

  const scheduleDays = useMemo(() => {
    const plan = getPlan(schedulePlan);

    if (!plan) return [];

    const grouped = new Map<number, CodingQuestion[]>();

    for (const question of scheduleQuestions) {
      if (
        question.dayNumber === null ||
        question.dayNumber < 1 ||
        question.dayNumber > plan.days
      ) {
        continue;
      }

      const items = grouped.get(question.dayNumber) ?? [];
      items.push(question);
      grouped.set(question.dayNumber, items);
    }

    return Array.from({ length: plan.days }, (_, index) => ({
      day: index + 1,
      questions: grouped.get(index + 1) ?? [],
    }));
  }, [schedulePlan, scheduleQuestions]);

  function updateForm<K extends keyof QuestionForm>(
    key: K,
    value: QuestionForm[K],
  ) {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));

    setFormError("");
  }

  function changeFormDomain(name: string) {
    const domain = domains.find(
      (item) => item.name === name,
    );

    const nextPlan =
      domain?.plans.includes(form.planCode)
        ? form.planCode
        : PLANS.find((plan) =>
            domain?.plans.includes(plan.code),
          )?.code ?? "ONE_MONTH";

    setForm((current) => ({
      ...current,
      track: name,
      planCode: nextPlan,
      dayNumber: "1",
    }));

    setFormError("");
  }

  function openCreateForm(
    preferredPlan?: PlanCode,
    preferredDomain?: string,
    preferredDay?: number,
  ) {
    if (!canCreate || savingRef.current) return;

    const domain =
      domains.find(
        (item) =>
          item.name === preferredDomain &&
          (!preferredPlan ||
            item.plans.includes(preferredPlan)),
      ) ??
      domains.find(
        (item) =>
          !preferredPlan ||
          item.plans.includes(preferredPlan),
      );

    if (!domain) return;

    const code =
      preferredPlan && domain.plans.includes(preferredPlan)
        ? preferredPlan
        : PLANS.find((plan) =>
            domain.plans.includes(plan.code),
          )?.code;

    if (!code) return;

    const plan = getPlan(code);

    setEditing(null);
    setAllowResubmission(true); setMaxAttempts("10"); setEstimatedMinutes("30");
    setTests("");
    setStarterCode("");
    setReplaceTests(true);
    setForm({
      ...EMPTY_FORM,
      track: domain.name,
      planCode: code,
      dayNumber: String(
        Math.min(
          plan?.days ?? 30,
          Math.max(1, preferredDay ?? 1),
        ),
      ),
    });

    setFormError("");
    setSuccess("");
    setShowForm(true);
  }

  function closeForm() {
    if (savingRef.current) return;

    setShowForm(false);
    setTests(""); setStarterCode(""); setEditing(null);
    setFormError("");
    setForm({ ...EMPTY_FORM });
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setPage(1);
    setSearch(searchInput.trim().slice(0, 120));
  }

  function clearFilters() {
    setPage(1);
    setSearch("");
    setSearchInput("");
    setTrack("");
    setDifficulty("");
    setStatus("");
    setPlanFilter("");
  }

  function validateForm(): string {
    if (!canCreate || blockedRef.current) {
      return "Main Admin authorization and an active internship catalog are required.";
    }

    if (editing && (editing.track !== form.track || editing.planCode !== form.planCode || editing.dayNumber !== integer(form.dayNumber))) return "An existing draft schedule cannot be changed.";
    const attempts = integer(maxAttempts);
    const minutes = integer(estimatedMinutes);
    if (attempts === null || attempts < 1 || attempts > 100 || (!allowResubmission && attempts !== 1) || minutes === null || minutes < 1 || minutes > 1440) return "Invalid attempt or time policy.";
    if (starterCode.length > 20000) return "Starter code exceeds 20000 characters.";
    const title = form.title.trim();
    const topic = form.topic.trim();

    if (title.length < 5 || title.length > 180) {
      return "Question title must contain 5 to 180 characters.";
    }

    if (topic.length < 2 || topic.length > 100) {
      return "Topic must contain 2 to 100 characters.";
    }

    const domain = domains.find(
      (item) => item.name === form.track,
    );

    const plan = getPlan(form.planCode);

    if (!domain || !plan || !domain.plans.includes(plan.code)) {
      return "Select an active domain and an eligible internship plan.";
    }

    if (
      !["easy", "medium", "hard"].includes(form.difficulty)
    ) {
      return "Select a valid difficulty.";
    }

    if (
      !LANGUAGES.some(
        (language) => language === form.language,
      )
    ) {
      return "Select a supported programming language.";
    }

    const day = integer(form.dayNumber);
    const points = integer(form.points);

    if (day === null || day < 1 || day > plan.days) {
      return `Question day must be between 1 and ${plan.days}.`;
    }

    if (points === null || points < 1 || points > 1000) {
      return "Points must be an integer between 1 and 1000.";
    }

    if (
      form.problemStatement.trim().length < 20 ||
      form.problemStatement.length > 12000
    ) {
      return "Problem statement must contain 20 to 12000 characters.";
    }

    if (
      form.inputFormat.length > 3000 ||
      form.outputFormat.length > 3000 ||
      form.constraints.length > 3000
    ) {
      return "Input format, output format and constraints must not exceed 3000 characters each.";
    }

    if (
      !form.sampleInput.trim() ||
      !form.sampleOutput.trim()
    ) {
      return "Sample input and expected output are required.";
    }

    if (
      form.sampleInput.length > 5000 ||
      form.sampleOutput.length > 5000 ||
      form.explanation.length > 5000
    ) {
      return "Sample values and explanation must not exceed 5000 characters each.";
    }

    const invalidControlCharacters = Object.values(form).some(
      (value) =>
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
          value,
        ),
    );

    if (invalidControlCharacters) {
      return "Remove unsupported control characters from the form.";
    }

    const duplicate = questions.some(
      (question) =>
        normalizeKey(question.track) ===
          normalizeKey(form.track) &&
        question.durationDays === plan.days &&
        question.dayNumber === day &&
        question.status !== "archived" && question.id !== editing?.id,
    );

    if (duplicate) {
      return "A non-archived question already exists for this domain, plan and day in the loaded records.";
    }

    return "";
  }

  async function createQuestion(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (savingRef.current) return;

    const validationError = validateForm();

    if (validationError) {
      setFormError(validationError);
      return;
    }

    const plan = getPlan(form.planCode);
    if (!plan) return;
    let testCases: unknown[] | undefined;
    try {
      if (replaceTests) {
        const parsed: unknown = JSON.parse(tests || "[]");
        if (!Array.isArray(parsed) || parsed.length > 200) throw new Error("Provide a JSON array of at most 200 tests.");
        const seen = new Set<string>();
        let sum = 0;
        for (const item of parsed) {
          const row = record(item);
          if (typeof row.input !== "string" || !row.input.trim() || row.input.length > 20000 || typeof row.expectedOutput !== "string" || !row.expectedOutput.trim() || row.expectedOutput.length > 20000 || typeof row.isHidden !== "boolean" || typeof row.points !== "number" || !Number.isInteger(row.points) || row.points < 1 || seen.has(row.input) || Object.keys(row).some(key => !["input", "expectedOutput", "isHidden", "points", "explanation"].includes(key))) throw new Error("Invalid or duplicate test case.");
          if (row.explanation !== undefined && (typeof row.explanation !== "string" || row.explanation.length > 2000)) throw new Error("Invalid test explanation.");
          seen.add(row.input); sum += row.points;
        }
        if (sum > Number(form.points)) throw new Error("Test points exceed question points.");
        testCases = parsed;
      }
    } catch (err) { setFormError(errorMessage(err)); return; }


    savingRef.current = true;
    setSaving(true);
    setFormError("");
    setSuccess("");

    const controller = new AbortController();
    mutationAbort.current = controller;

    try {
      const payload = await requestJson(
        API_URL,
        {
          method: editing ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: editing ? "update-question" : "create-question",
            ...(editing ? { id: editing.id, expectedVersion: editing.version } : {}),
            question: {
              title: form.title.trim(),
              track: form.track,
              topic: form.topic.trim(),
              difficulty: form.difficulty,
              language: form.language,
              durationDays: plan.days,
              planCode: plan.code,
              starterCode,
              allowResubmission,
              maxAttempts: Number(maxAttempts),
              estimatedMinutes: Number(estimatedMinutes),
              ...(replaceTests ? { testCases } : {}),
              dayNumber: Number(form.dayNumber),
              points: Number(form.points),
              problemStatement: form.problemStatement.trim(),
              inputFormat: form.inputFormat.trim(),
              outputFormat: form.outputFormat.trim(),
              constraints: form.constraints.trim(),
              sampleInput: form.sampleInput,
              sampleOutput: form.sampleOutput,
              explanation: form.explanation.trim(),
            },
          }),
        },
        controller.signal,
      );

      if (
        !mountedRef.current ||
        blockedRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      setSuccess(
        text(
          payload.message,
          "Coding question created successfully.",
          500,
        ),
      );

      setShowForm(false);
      setTests(""); setStarterCode(""); setEditing(null);
      setForm({ ...EMPTY_FORM });
      setTab("questions");

      clearFilters();

      setReloadVersion((current) => current + 1);
    } catch (requestError) {
      if (!mountedRef.current || isAbortError(requestError)) {
        return;
      }

      if (isAuthorizationError(requestError)) {
        handleAuthorizationError(requestError);
        return;
      }

      setFormError(errorMessage(requestError));
    } finally {
      savingRef.current = false;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  function editDraft(question: CodingQuestion) {
    if (!canCreate || question.status !== "draft" || !question.version || !question.planCode || question.planMismatch || !["easy", "medium", "hard"].includes(question.difficulty)) return;
    setEditing(question);
    setAllowResubmission(question.allowResubmission); setMaxAttempts(String(question.maxAttempts)); setEstimatedMinutes(String(question.estimatedMinutes));
    setForm({ title: question.title, track: question.track, topic: question.topic, difficulty: question.difficulty as Difficulty, language: question.language, planCode: question.planCode, dayNumber: String(question.dayNumber), points: String(question.points), problemStatement: question.problemStatement, inputFormat: question.inputFormat, outputFormat: question.outputFormat, constraints: question.constraints, sampleInput: question.sampleInput, sampleOutput: question.sampleOutput, explanation: question.explanation });
    setStarterCode(question.starterCode); setTests(""); setReplaceTests(false); setFormError(""); setSelectedQuestion(null); setShowForm(true);
  }

  async function changeDraft(question: CodingQuestion, action: "publish-question" | "archive-question") {
    if (!canManage || savingRef.current || question.status !== "draft" || !question.version) return;
    if (action === "publish-question" ? !permissions.publish : !permissions.archive) return;
    if (!window.confirm(action === "publish-question" ? "Publish this draft? Published questions cannot be edited here." : "Archive this draft?")) return;
    savingRef.current = true; setSaving(true); setFormError(""); setError(""); setSuccess("");
    const controller = new AbortController(); mutationAbort.current = controller;
    try {
      const payload = await requestJson(API_URL, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, id: question.id, expectedVersion: question.version }) }, controller.signal);
      if (!mountedRef.current || blockedRef.current || controller.signal.aborted) return;
      setSelectedQuestion(null); setSuccess(text(payload.message, "Question updated successfully.", 500)); setReloadVersion(value => value + 1);
    } catch (err) {
      if (!mountedRef.current || isAbortError(err)) return;
      if (isAuthorizationError(err)) { handleAuthorizationError(err); return; }
      setFormError(errorMessage(err));
    } finally { savingRef.current = false; if (mountedRef.current) setSaving(false); }
  }

  function exportQuestions() {
    if (!canExport || !visibleQuestions.length) return;

    downloadCsv(
      `cybernet-coding-questions-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`,
      [
        "Title",
        "Domain",
        "Plan",
        "Topic",
        "Difficulty",
        "Language",
        "Day",
        "Duration days",
        "Points",
        "Status",
        "Created at",
      ],
      visibleQuestions.map((question) => [
        question.title,
        question.track,
        question.planCode ?? "LEGACY",
        question.topic,
        question.difficulty,
        question.language,
        question.dayNumber,
        question.durationDays,
        question.points,
        question.status,
        question.createdAt,
      ]),
    );
  }

  function exportStudents() {
    if (!canExport || !visibleStudents.length) return;

    downloadCsv(
      `cybernet-coding-progress-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`,
      [
        "Student ID",
        "Student",
        "Domain",
        "Plan",
        "Duration days",
        "Completed days",
        "Progress percentage",
        "Attendance percentage",
        "Streak",
        "Last submission",
        "Status",
      ],
      visibleStudents.map((student) => [
        student.studentId,
        student.studentName,
        student.track,
        student.planCode ?? "LEGACY",
        student.durationDays,
        student.completedDays,
        student.progress,
        student.attendance,
        student.streak,
        student.lastSubmissionAt,
        student.status,
      ]),
    );
  }

  function refreshWorkspace() {
    if (blockedRef.current || savingRef.current) return;

    void loadCodingData(false);
    void loadDomains();
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-blue-50 via-white to-slate-50 text-slate-900">
      <div className="mx-auto max-w-[1600px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <header className="overflow-hidden rounded-3xl bg-slate-950 p-6 text-white shadow-sm sm:p-8">
          <div className="flex flex-col justify-between gap-6 xl:flex-row xl:items-center">
            <div>
              <div className="mb-3 flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.2em] text-blue-300">
                <Code2 size={16} />
                Student Operations / Learning Management
              </div>

              <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
                Coding Management
              </h1>

              <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-400">
                Manage domain-specific coding challenges,
                internship learning schedules, student progress
                and recorded submission performance.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={refreshWorkspace}
                disabled={
                  blocked ||
                  loading ||
                  refreshing ||
                  saving
                }
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <RefreshCw
                  size={16}
                  className={refreshing ? "animate-spin" : ""}
                />
                Refresh
              </button>

              <button
                type="button"
                onClick={() => openCreateForm()}
                disabled={!canCreate || saving}
                className={PRIMARY}
              >
                <Plus size={17} />
                Create Question
              </button>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-3 border-t border-slate-800 pt-5 text-[11px] font-semibold">
            <span
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 ${
                connected
                  ? "bg-emerald-500/10 text-emerald-300"
                  : "bg-amber-500/10 text-amber-300"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  connected ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              {blocked
                ? "Access restricted"
                : connected
                  ? "API connected"
                  : "Connection unconfirmed"}
            </span>

            <span className="rounded-full bg-slate-800 px-3 py-1.5 text-slate-300">
              {domains.length} active domains
            </span>

            <span className="rounded-full bg-slate-800 px-3 py-1.5 text-slate-300">
              3 internship plans
            </span>

            <span className="rounded-full bg-slate-800 px-3 py-1.5 text-slate-300">
              Asia/Kolkata
            </span>
          </div>
        </header>

        <section className={`${PANEL} p-4`}>
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <ShieldCheck size={21} />
              </div>

              <div>
                <p className="text-xs font-extrabold">
                  Main Admin-controlled workspace
                </p>

                <p className="mt-1 text-[11px] text-slate-500">
                  {canManage
                    ? "Question management permissions reported by the API"
                    : "Question management authorization not confirmed"}
                </p>
              </div>
            </div>

            <p className="text-[11px] text-slate-500">
              Last updated: {dateLabel(lastUpdated)}
            </p>
          </div>
        </section>

        {error ? (
          <Notice error>
            <p className="font-bold">
              Coding workspace could not be refreshed
            </p>
            <p>{error}</p>
            {!blocked ? (
              <button
                type="button"
                onClick={() => void loadCodingData(true)}
                disabled={loading}
                className={`${BUTTON} mt-3`}
              >
                Retry
              </button>
            ) : null}
          </Notice>
        ) : null}

        {catalogError && !blocked ? (
          <Notice>
            <p className="font-bold">
              Internship catalog unavailable
            </p>
            <p>{catalogError}</p>
            <button
              type="button"
              onClick={() => void loadDomains()}
              disabled={catalogLoading}
              className={`${BUTTON} mt-3`}
            >
              Reload catalog
            </button>
          </Notice>
        ) : null}

        {connected && !permissionsAvailable ? (
          <Notice>
            The coding API has not returned effective Main Admin
            permissions. Question creation and exports remain
            disabled until authorization is confirmed by the
            server.
          </Notice>
        ) : null}

        {connected &&
        permissionsAvailable &&
        !canManage ? (
          <Notice>
            Your current permissions do not allow coding question
            management. Contact the Main Admin to request the
            required internship and coding management permissions.
          </Notice>
        ) : null}

        {!catalogLoading &&
        !catalogError &&
        !blocked &&
        domains.length === 0 ? (
          <Notice>
            No active internship domains with a valid canonical
            plan were returned by the catalog. New question
            creation is unavailable.
          </Notice>
        ) : null}

        {success ? (
          <div
            role="status"
            className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-semibold text-emerald-800"
          >
            <CheckCircle2 size={18} />
            <span className="flex-1">{success}</span>
            <button
              type="button"
              onClick={() => setSuccess("")}
              aria-label="Dismiss success notification"
            >
              <X size={16} />
            </button>
          </div>
        ) : null}

        {!blocked ? (
          <>
            <section className="grid gap-4 md:grid-cols-3">
              {PLANS.map((plan) => {
                const eligibleDomains = domains.filter((domain) =>
                  domain.plans.includes(plan.code),
                ).length;

                const loadedQuestions = questions.filter(
                  (question) =>
                    question.planCode === plan.code &&
                    !question.planMismatch,
                ).length;

                return (
                  <div
                    key={plan.code}
                    className={`${PANEL} overflow-hidden`}
                  >
                    <div className="h-1 bg-blue-600" />

                    <div className="p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[10px] font-extrabold uppercase tracking-widest text-blue-600">
                            {plan.code.replace(/_/g, " ")}
                          </p>
                          <h2 className="mt-2 text-xl font-extrabold">
                            {plan.label}
                          </h2>
                        </div>

                        <span className="rounded-xl bg-blue-50 px-3 py-2 text-sm font-extrabold text-blue-700">
                          ₹{plan.price.toLocaleString("en-IN")}
                        </span>
                      </div>

                      <div className="mt-5 grid grid-cols-2 gap-3">
                        <div className="rounded-xl bg-slate-50 p-3">
                          <p className="text-xl font-extrabold">
                            {plan.days}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-500">
                            Internship days
                          </p>
                        </div>

                        <div className="rounded-xl bg-slate-50 p-3">
                          <p className="text-xl font-extrabold">
                            {eligibleDomains}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-500">
                            Active domains
                          </p>
                        </div>
                      </div>

                      <p className="mt-4 text-xs text-slate-500">
                        {loadedQuestions} matching questions in
                        loaded records
                      </p>

                      <button
                        type="button"
                        onClick={() => {
                          setSchedulePlan(plan.code);
                          setScheduleDomain("");
                          setTab("schedule");
                        }}
                        className={`${BUTTON} mt-4 w-full`}
                      >
                        <CalendarDays size={15} />
                        View learning schedule
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>

            <nav
              aria-label="Coding management sections"
              className={`${PANEL} flex gap-1 overflow-x-auto p-2`}
            >
              {TABS.map((item) => {
                const Icon = item.icon;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    aria-current={
                      tab === item.id ? "page" : undefined
                    }
                    className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-3 text-xs font-bold transition ${
                      tab === item.id
                        ? "bg-blue-600 text-white shadow-sm"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <Icon size={16} />
                    {item.label}
                  </button>
                );
              })}
            </nav>

            {loading ? (
              <div className={`${PANEL} flex min-h-[320px] items-center justify-center`}>
                <div className="flex flex-col items-center gap-3">
                  <Loader2
                    size={30}
                    className="animate-spin text-blue-600"
                  />
                  <p className="text-xs font-semibold text-slate-500">
                    Loading coding workspace...
                  </p>
                </div>
              </div>
            ) : null}

            {!loading && tab === "overview" ? (
              <section className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <Metric
                    label="Total Questions"
                    value={formatNumber(stats.totalQuestions)}
                    detail={`${formatNumber(stats.publishedQuestions)} published · ${formatNumber(stats.draftQuestions)} drafts`}
                    icon={<BookOpen size={20} />}
                  />

                  <Metric
                    label="Active Students"
                    value={formatNumber(stats.activeStudents)}
                    detail={`${formatNumber(stats.totalStudents)} reported students`}
                    icon={<Users size={20} />}
                  />

                  <Metric
                    label="Today's Submissions"
                    value={formatNumber(stats.submissionsToday)}
                    detail={`${formatNumber(stats.completedToday)} reported completions`}
                    icon={<Code2 size={20} />}
                  />

                  <Metric
                    label="Attendance Today"
                    value={formatPercent(stats.attendanceToday)}
                    detail="Server-reported attendance"
                    icon={<CalendarDays size={20} />}
                  />
                </div>

                <div className="grid gap-5 xl:grid-cols-3">
                  <section className={`${PANEL} p-5 xl:col-span-2`}>
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-sm font-extrabold">
                          Coding Performance
                        </h2>
                        <p className="mt-1 text-xs text-slate-500">
                          Statistics returned by the coding API
                        </p>
                      </div>
                      <BarChart3
                        size={21}
                        className="text-blue-600"
                      />
                    </div>

                    <div className="mt-5 grid gap-4 sm:grid-cols-2">
                      <div className="rounded-2xl bg-slate-50 p-5">
                        <p className="text-xs font-semibold text-slate-500">
                          Average student progress
                        </p>

                        <p className="my-4 text-3xl font-extrabold">
                          {formatPercent(stats.averageProgress)}
                        </p>

                        <Progress value={stats.averageProgress} />
                      </div>

                      <div className="rounded-2xl bg-slate-50 p-5">
                        <p className="text-xs font-semibold text-slate-500">
                          Successful submission rate
                        </p>

                        <p className="my-4 text-3xl font-extrabold">
                          {formatPercent(completionRate)}
                        </p>

                        <Progress value={completionRate} />
                      </div>
                    </div>

                    <div className="mt-5 grid grid-cols-3 gap-3">
                      {[
                        {
                          label: "Total submissions",
                          value: stats.totalSubmissions,
                        },
                        {
                          label: "Passed",
                          value: stats.passedSubmissions,
                        },
                        {
                          label: "Pending",
                          value: stats.pendingSubmissions,
                        },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="rounded-xl border border-slate-100 p-3"
                        >
                          <p className="text-[10px] text-slate-500">
                            {item.label}
                          </p>

                          <p className="mt-2 text-xl font-extrabold">
                            {formatNumber(item.value)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className={`${PANEL} p-5`}>
                    <h2 className="text-sm font-extrabold">
                      Quick Actions
                    </h2>

                    <div className="mt-5 space-y-3">
                      <button
                        type="button"
                        onClick={() => openCreateForm()}
                        disabled={!canCreate}
                        className={`${BUTTON} w-full justify-start`}
                      >
                        <Plus size={17} />
                        Create coding question
                        <ArrowRight size={14} className="ml-auto" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setTab("questions")}
                        className={`${BUTTON} w-full justify-start`}
                      >
                        <BookOpen size={17} />
                        Open question bank
                        <ArrowRight size={14} className="ml-auto" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setTab("schedule")}
                        className={`${BUTTON} w-full justify-start`}
                      >
                        <CalendarDays size={17} />
                        Daily learning schedule
                        <ArrowRight size={14} className="ml-auto" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setTab("analytics")}
                        className={`${BUTTON} w-full justify-start`}
                      >
                        <BarChart3 size={17} />
                        Student analytics
                        <ArrowRight size={14} className="ml-auto" />
                      </button>
                    </div>
                  </section>
                </div>

                <section className={PANEL}>
                  <div className="flex items-center justify-between gap-3 p-5">
                    <div>
                      <h2 className="text-sm font-extrabold">
                        Student Progress Snapshot
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Latest available student records
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setTab("analytics")}
                      className={BUTTON}
                    >
                      View analytics
                    </button>
                  </div>

                  <StudentTable students={students.slice(0, 5)} />
                </section>
              </section>
            ) : null}

            {!loading && tab === "questions" ? (
              <section className={`${PANEL} overflow-hidden`}>
                <div className="space-y-5 border-b border-slate-100 p-5">
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                    <div>
                      <h2 className="text-lg font-extrabold">
                        Coding Question Bank
                      </h2>

                      <p className="mt-1 text-xs text-slate-500">
                        Domain-specific daily coding assignments
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={exportQuestions}
                        disabled={
                          !canExport ||
                          visibleQuestions.length === 0
                        }
                        className={BUTTON}
                      >
                        <Download size={15} />
                        Export visible rows
                      </button>

                      <button
                        type="button"
                        onClick={() => openCreateForm()}
                        disabled={!canCreate}
                        className={PRIMARY}
                      >
                        <Plus size={15} />
                        Add Question
                      </button>
                    </div>
                  </div>

                  <form
                    onSubmit={handleSearch}
                    className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"
                  >
                    <Field label="Search questions">
                      <div className="relative">
                        <Search
                          size={16}
                          className="absolute left-3 top-3.5 text-slate-400"
                        />

                        <input
                          value={searchInput}
                          onChange={(event) =>
                            setSearchInput(event.target.value)
                          }
                          maxLength={120}
                          placeholder="Title, topic or domain"
                          className={`${INPUT} pl-9`}
                        />
                      </div>
                    </Field>

                    <Field label="Internship domain">
                      <select
                        value={track}
                        onChange={(event) => {
                          setTrack(event.target.value);
                          setPage(1);
                        }}
                        className={INPUT}
                      >
                        <option value="">All domains</option>
                        {availableTracks.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Internship plan">
                      <select
                        value={planFilter}
                        onChange={(event) => { setPage(1); setPlanFilter(event.target.value); }}
                        className={INPUT}
                      >
                        <option value="">All plans</option>

                        {PLANS.map((plan) => (
                          <option
                            key={plan.code}
                            value={plan.code}
                          >
                            {plan.label}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Difficulty">
                      <select
                        value={difficulty}
                        onChange={(event) => {
                          setDifficulty(event.target.value);
                          setPage(1);
                        }}
                        className={INPUT}
                      >
                        <option value="">All levels</option>
                        <option value="easy">Beginner</option>
                        <option value="medium">Intermediate</option>
                        <option value="hard">Advanced</option>
                      </select>
                    </Field>

                    <Field label="Status">
                      <select
                        value={status}
                        onChange={(event) => {
                          setStatus(event.target.value);
                          setPage(1);
                        }}
                        className={INPUT}
                      >
                        <option value="">All statuses</option>
                        <option value="draft">Draft</option>
                        <option value="published">Published</option>
                        <option value="archived">Archived</option>
                      </select>
                    </Field>

                    <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-5">
                      <button type="submit" className={PRIMARY}>
                        <Search size={15} />
                        Apply Search
                      </button>

                      <button
                        type="button"
                        onClick={clearFilters}
                        className={BUTTON}
                      >
                        Clear Filters
                      </button>
                    </div>
                  </form>

                  {planFilter ? (
                    <p className="text-[11px] text-slate-500">
                      Plan filtering applies to the currently
                      loaded page. Server pagination totals remain
                      unchanged.
                    </p>
                  ) : null}
                </div>

                {visibleQuestions.length === 0 ? (
                  <EmptyState
                    title="No matching coding questions"
                    description="Change the filters, check another page or create a question for an eligible internship plan."
                    action={
                      <button
                        type="button"
                        onClick={() => openCreateForm()}
                        disabled={!canCreate}
                        className={PRIMARY}
                      >
                        <Plus size={15} />
                        Create Question
                      </button>
                    }
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[1150px] text-left text-xs">
                      <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                        <tr>
                          {[
                            "Question",
                            "Domain",
                            "Plan",
                            "Difficulty",
                            "Schedule",
                            "Points",
                            "Status",
                            "Action",
                          ].map((label) => (
                            <th
                              key={label}
                              className="px-4 py-4 font-bold"
                            >
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>

                      <tbody>
                        {visibleQuestions.map((question) => (
                          <tr
                            key={question.id}
                            className="border-t border-slate-100 hover:bg-slate-50"
                          >
                            <td className="max-w-[300px] px-4 py-4">
                              <div className="flex items-start gap-3">
                                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                                  <Code2 size={17} />
                                </div>

                                <div className="min-w-0">
                                  <p className="break-words font-bold text-slate-900">
                                    {question.title}
                                  </p>

                                  <p className="mt-1 text-[10px] text-slate-500">
                                    {question.topic} ·{" "}
                                    {question.language}
                                  </p>
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-4 text-slate-600">
                              {question.track}
                            </td>

                            <td className="px-4 py-4">
                              <p className="font-bold">
                                {getPlan(question.planCode)?.label ??
                                  "Legacy / unverified"}
                              </p>

                              {question.planMismatch ? (
                                <p className="mt-1 text-[10px] font-semibold text-amber-700">
                                  Review required
                                </p>
                              ) : null}
                            </td>

                            <td className="px-4 py-4">
                              <Status value={question.difficulty} />
                            </td>

                            <td className="px-4 py-4">
                              <p className="font-bold">
                                Day {formatNumber(question.dayNumber)}
                              </p>
                              <p className="mt-1 text-slate-500">
                                {formatNumber(question.durationDays)}{" "}
                                days
                              </p>
                            </td>

                            <td className="px-4 py-4 font-bold">
                              {formatNumber(question.points)}
                            </td>

                            <td className="px-4 py-4">
                              <Status value={question.status} />
                            </td>

                            <td className="px-4 py-4">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedQuestion(question)
                                }
                                className={BUTTON}
                              >
                                View
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex flex-col justify-between gap-3 border-t border-slate-100 p-5 sm:flex-row sm:items-center">
                  <p className="text-xs text-slate-500">
                    {visibleQuestions.length} visible ·{" "}
                    {formatNumber(total)} server-reported records
                  </p>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setPage((current) =>
                          Math.max(1, current - 1),
                        )
                      }
                      disabled={
                        page <= 1 ||
                        loading ||
                        refreshing
                      }
                      className={BUTTON}
                    >
                      <ArrowLeft size={15} />
                      Previous
                    </button>

                    <span className="min-w-[65px] text-center text-xs font-bold text-slate-600">
                      {page} / {totalPages}
                    </span>

                    <button
                      type="button"
                      onClick={() =>
                        setPage((current) =>
                          Math.min(totalPages, current + 1),
                        )
                      }
                      disabled={
                        page >= totalPages ||
                        loading ||
                        refreshing
                      }
                      className={BUTTON}
                    >
                      Next
                      <ArrowRight size={15} />
                    </button>
                  </div>
                </div>
              </section>
            ) : null}

            {!loading && tab === "schedule" ? (
              <section className="space-y-5">
                <div className={`${PANEL} p-5`}>
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                    <div>
                      <h2 className="text-lg font-extrabold">
                        Daily Coding Schedule
                      </h2>

                      <p className="mt-2 max-w-2xl text-xs leading-6 text-slate-500">
                        Review the planned coding curriculum for
                        each internship day. This view displays
                        questions from the loaded API page, not
                        complete server-side schedule coverage.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openCreateForm(
                          schedulePlan,
                          scheduleDomain,
                        )
                      }
                      disabled={!canCreate}
                      className={PRIMARY}
                    >
                      <Plus size={16} />
                      Add Scheduled Question
                    </button>
                  </div>

                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <Field label="Internship plan">
                      <select
                        value={schedulePlan}
                        onChange={(event) => {
                          const code = normalizePlanCode(
                            event.target.value,
                          );

                          if (code) {
                            setSchedulePlan(code);
                          }
                        }}
                        className={INPUT}
                      >
                        {PLANS.map((plan) => (
                          <option
                            key={plan.code}
                            value={plan.code}
                          >
                            {plan.label} · {plan.days} days
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Internship domain">
                      <select
                        value={scheduleDomain}
                        onChange={(event) =>
                          setScheduleDomain(event.target.value)
                        }
                        className={INPUT}
                      >
                        <option value="">All domains</option>

                        {availableTracks.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>

                  <div className="mt-5 flex flex-wrap gap-4 text-[11px] font-semibold text-slate-600">
                    <span className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded bg-emerald-500" />
                      Published record
                    </span>

                    <span className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded bg-amber-400" />
                      Other loaded record
                    </span>

                    <span className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded bg-slate-200" />
                      Not in loaded records
                    </span>
                  </div>

                  <div className="mt-5 grid grid-cols-5 gap-2 sm:grid-cols-10 xl:grid-cols-15">
                    {scheduleDays.map((item) => {
                      const published = item.questions.some(
                        (question) =>
                          question.status === "published" &&
                          !question.planMismatch,
                      );

                      const hasQuestions =
                        item.questions.length > 0;

                      return (
                        <button
                          key={item.day}
                          type="button"
                          disabled={
                            !hasQuestions &&
                            !canCreate
                          }
                          onClick={() => {
                            if (hasQuestions) {
                              setSelectedQuestion(
                                item.questions[0],
                              );
                            } else {
                              openCreateForm(
                                schedulePlan,
                                scheduleDomain,
                                item.day,
                              );
                            }
                          }}
                          aria-label={`Day ${item.day}, ${
                            published
                              ? "published record"
                              : hasQuestions
                                ? "question record"
                                : "not in loaded records"
                          }`}
                          className={`flex min-h-16 flex-col items-center justify-center rounded-xl border p-2 text-xs font-bold transition hover:ring-2 hover:ring-blue-300 disabled:cursor-default ${
                            published
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : hasQuestions
                                ? "border-amber-200 bg-amber-50 text-amber-700"
                                : "border-slate-200 bg-slate-50 text-slate-500"
                          }`}
                        >
                          <span className="text-[9px] font-medium">
                            DAY
                          </span>

                          <span className="mt-1 text-base">
                            {item.day}
                          </span>

                          {item.questions.length > 1 ? (
                            <span className="text-[9px]">
                              {item.questions.length} records
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className={`${PANEL} p-5`}>
                  <h2 className="text-sm font-extrabold">
                    Learning Lifecycle Requirements
                  </h2>

                  <div className="mt-5 grid gap-4 md:grid-cols-2">
                    {[
                      {
                        title: "Verified enrollment",
                        description:
                          "Student eligibility must be checked against verified payment, Operations Admin approval and active dashboard access.",
                        icon: ShieldCheck,
                      },
                      {
                        title: "Plan-specific assignment",
                        description:
                          "Questions must match the student's approved internship domain and 30, 90 or 180-day plan.",
                        icon: Target,
                      },
                      {
                        title: "Submission review",
                        description:
                          "The backend must validate submitted solutions and persist the review or execution result.",
                        icon: CheckCircle2,
                      },
                      {
                        title: "Duration-aware unlocking",
                        description:
                          "Daily access must respect internship dates, previous completion and server-controlled eligibility.",
                        icon: Clock3,
                      },
                    ].map((item) => {
                      const Icon = item.icon;

                      return (
                        <div
                          key={item.title}
                          className="flex gap-3 rounded-xl border border-slate-200 p-4"
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                            <Icon size={18} />
                          </div>

                          <div>
                            <h3 className="text-xs font-extrabold">
                              {item.title}
                            </h3>

                            <p className="mt-2 text-xs leading-6 text-slate-500">
                              {item.description}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-5">
                    <Notice>
                      Student assignment, code execution, hidden
                      test cases, submission approval and
                      next-day unlocking require server-side
                      enforcement. This management page does not
                      execute submitted code or modify student
                      eligibility.
                    </Notice>
                  </div>
                </div>
              </section>
            ) : null}

            {!loading && tab === "analytics" ? (
              <section className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <Metric
                    label="Total Students"
                    value={formatNumber(stats.totalStudents)}
                    detail="Server-reported student count"
                    icon={<Users size={20} />}
                  />

                  <Metric
                    label="Average Progress"
                    value={formatPercent(stats.averageProgress)}
                    detail="Server-reported progress"
                    icon={<Activity size={20} />}
                  />

                  <Metric
                    label="Passed Submissions"
                    value={formatNumber(stats.passedSubmissions)}
                    detail="Recorded successful submissions"
                    icon={<CheckCircle2 size={20} />}
                  />

                  <Metric
                    label="Pending Submissions"
                    value={formatNumber(stats.pendingSubmissions)}
                    detail="Reported pending records"
                    icon={<Clock3 size={20} />}
                  />
                </div>

                <section className={`${PANEL} overflow-hidden`}>
                  <div className="space-y-4 border-b border-slate-100 p-5">
                    <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
                      <div>
                        <h2 className="text-lg font-extrabold">
                          Student Coding Analytics
                        </h2>

                        <p className="mt-1 text-xs text-slate-500">
                          Progress, attendance and latest
                          submission activity from loaded
                          student records
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={exportStudents}
                        disabled={
                          !canExport ||
                          visibleStudents.length === 0
                        }
                        className={BUTTON}
                      >
                        <Download size={15} />
                        Export visible students
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Search loaded students">
                        <input
                          value={studentSearch}
                          onChange={(event) =>
                            setStudentSearch(event.target.value)
                          }
                          maxLength={120}
                          placeholder="Name, student ID or domain"
                          className={INPUT}
                        />
                      </Field>

                      <Field label="Internship plan">
                        <select
                          value={planFilter}
                          onChange={(event) =>
                            setPlanFilter(event.target.value)
                          }
                          className={INPUT}
                        >
                          <option value="">All plans</option>

                          {PLANS.map((plan) => (
                            <option
                              key={plan.code}
                              value={plan.code}
                            >
                              {plan.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  </div>

                  <StudentTable students={visibleStudents} />

                  <div className="border-t border-slate-100 p-4 text-xs text-slate-500">
                    {visibleStudents.length} matching student
                    records from {students.length} loaded records.
                  </div>
                </section>
              </section>
            ) : null}
          </>
        ) : (
          <section className={PANEL}>
            <EmptyState
              title="Workspace access restricted"
              description="Your session or permissions could not be authorized. Sign in again or contact the Main Admin."
              action={
                <a
                  href="/login?mode=student-admin&next=%2Fstudent-admin%2Fcoding"
                  className={PRIMARY}
                >
                  Return to Sign In
                </a>
              }
            />
          </section>
        )}

        <footer className="flex flex-col justify-between gap-3 border-t border-slate-200 py-5 text-[11px] text-slate-500 sm:flex-row">
          <span>
            CyberNet Careers · Student Operations
          </span>

          <span className="flex items-center gap-2">
            <ShieldCheck size={14} />
            Authorized coding management workspace
          </span>
        </footer>
      </div>

      {showForm && !blocked ? (
        <Modal
          title={editing ? "Edit Draft Question" : "Create Coding Question"}
          subtitle="Configure a domain-specific daily coding assignment"
          onClose={closeForm}
          busy={saving}
        >
          <form onSubmit={createQuestion}>
            <fieldset disabled={saving} className="space-y-6 p-5 sm:p-6">
              {formError ? (
                <Notice error>{formError}</Notice>
              ) : null}

              <section className="space-y-4">
                <div className="flex items-center gap-2">
                  <BookOpen size={18} className="text-blue-600" />
                  <h3 className="text-sm font-extrabold">
                    Question Information
                  </h3>
                </div>

                <Field label="Question title" required>
                  <input
                    required
                    minLength={5}
                    maxLength={180}
                    value={form.title}
                    onChange={(event) =>
                      updateForm("title", event.target.value)
                    }
                    placeholder="Build a function to reverse a string"
                    className={INPUT}
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Internship domain" required>
                    <select
                      required
                      disabled={!!editing}
                      value={form.track}
                      onChange={(event) =>
                        changeFormDomain(event.target.value)
                      }
                      className={INPUT}
                    >
                      <option value="">Select domain</option>

                      {domains.map((domain) => (
                        <option
                          key={domain.name}
                          value={domain.name}
                        >
                          {domain.name}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label="Topic" required>
                    <input
                      required
                      minLength={2}
                      maxLength={100}
                      value={form.topic}
                      onChange={(event) =>
                        updateForm("topic", event.target.value)
                      }
                      placeholder="Arrays, Functions, SQL..."
                      className={INPUT}
                    />
                  </Field>

                  <Field label="Difficulty" required>
                    <select
                      value={form.difficulty}
                      onChange={(event) =>
                        updateForm(
                          "difficulty",
                          event.target.value as Difficulty,
                        )
                      }
                      className={INPUT}
                    >
                      <option value="easy">Beginner</option>
                      <option value="medium">Intermediate</option>
                      <option value="hard">Advanced</option>
                    </select>
                  </Field>

                  <Field label="Programming language" required>
                    <select
                      value={form.language}
                      onChange={(event) =>
                        updateForm("language", event.target.value)
                      }
                      className={INPUT}
                    >
                      {LANGUAGES.map((language) => (
                        <option
                          key={language}
                          value={language}
                        >
                          {language}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </section>

              <section className="space-y-4 border-t border-slate-100 pt-6">
                <div className="flex items-center gap-2">
                  <CalendarDays
                    size={18}
                    className="text-blue-600"
                  />
                  <h3 className="text-sm font-extrabold">
                    Internship Plan and Schedule
                  </h3>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  {PLANS.map((plan) => {
                    const eligible = eligibleFormPlans.some(
                      (item) => item.code === plan.code,
                    );

                    const selected =
                      form.planCode === plan.code;

                    return (
                      <button
                        key={plan.code}
                        type="button"
                        disabled={!eligible || saving || !!editing}
                        aria-pressed={selected}
                        onClick={() => {
                          setForm((current) => ({
                            ...current,
                            planCode: plan.code,
                            dayNumber: String(
                              Math.min(
                                plan.days,
                                Math.max(
                                  1,
                                  integer(current.dayNumber) ?? 1,
                                ),
                              ),
                            ),
                          }));

                          setFormError("");
                        }}
                        className={`rounded-2xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${
                          selected
                            ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500"
                            : "border-slate-200 bg-white hover:border-blue-300"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-extrabold">
                            {plan.label}
                          </span>

                          {selected ? (
                            <CheckCircle2
                              size={18}
                              className="text-blue-600"
                            />
                          ) : null}
                        </div>

                        <p className="mt-3 text-xl font-extrabold">
                          ₹{plan.price.toLocaleString("en-IN")}
                        </p>

                        <p className="mt-1 text-xs text-slate-500">
                          {plan.days} internship days
                        </p>

                        <p className="mt-2 text-[10px] font-semibold">
                          {eligible
                            ? "Available for domain"
                            : "Unavailable for domain"}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Question day" required>
                    <input
                      type="number"
                      required
                      min={1}
                      max={selectedPlan?.days ?? 30}
                      step={1}
                      disabled={!!editing}
                      value={form.dayNumber}
                      onChange={(event) =>
                        updateForm("dayNumber", event.target.value)
                      }
                      className={INPUT}
                    />
                  </Field>

                  <Field label="Maximum points" required>
                    <input
                      type="number"
                      required
                      min={1}
                      max={1000}
                      step={1}
                      value={form.points}
                      onChange={(event) =>
                        updateForm("points", event.target.value)
                      }
                      className={INPUT}
                    />
                  </Field>
                </div>

                <p className="text-xs leading-6 text-slate-500">
                  Selected plan: {selectedPlan?.label ?? "None"}.
                  Valid question days: 1–
                  {selectedPlan?.days ?? 30}. The server must
                  enforce uniqueness across all stored questions.
                </p>
              </section>

              <section className="space-y-4 border-t border-slate-100 pt-6">
                <div className="flex items-center gap-2">
                  <Code2 size={18} className="text-blue-600" />
                  <h3 className="text-sm font-extrabold">
                    Problem Definition
                  </h3>
                </div>

                <Field label="Problem statement" required>
                  <textarea
                    required
                    minLength={20}
                    maxLength={12000}
                    rows={6}
                    value={form.problemStatement}
                    onChange={(event) =>
                      updateForm(
                        "problemStatement",
                        event.target.value,
                      )
                    }
                    placeholder="Describe the coding problem and expected behavior..."
                    className={TEXTAREA}
                  />
                </Field>

                <div className="text-right text-[10px] text-slate-500">
                  {form.problemStatement.length} / 12000
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Input format">
                    <textarea
                      rows={4}
                      maxLength={3000}
                      value={form.inputFormat}
                      onChange={(event) =>
                        updateForm("inputFormat", event.target.value)
                      }
                      placeholder="Describe the expected input"
                      className={TEXTAREA}
                    />
                  </Field>

                  <Field label="Output format">
                    <textarea
                      rows={4}
                      maxLength={3000}
                      value={form.outputFormat}
                      onChange={(event) =>
                        updateForm("outputFormat", event.target.value)
                      }
                      placeholder="Describe the expected output"
                      className={TEXTAREA}
                    />
                  </Field>
                </div>

                <Field label="Constraints">
                  <textarea
                    rows={3}
                    maxLength={3000}
                    value={form.constraints}
                    onChange={(event) =>
                      updateForm("constraints", event.target.value)
                    }
                    placeholder="Input limits, memory requirements and edge cases"
                    className={TEXTAREA}
                  />
                </Field>
              </section>

              <section className="space-y-4 border-t border-slate-100 pt-6">
                <div className="flex items-center gap-2">
                  <Layers3 size={18} className="text-blue-600" />
                  <h3 className="text-sm font-extrabold">
                    Sample Test Case
                  </h3>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Sample input" required>
                    <textarea
                      required
                      rows={6}
                      maxLength={5000}
                      spellCheck={false}
                      value={form.sampleInput}
                      onChange={(event) =>
                        updateForm("sampleInput", event.target.value)
                      }
                      placeholder="Enter sample input"
                      className="w-full resize-y rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-sm leading-6 text-emerald-300 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </Field>

                  <Field label="Expected output" required>
                    <textarea
                      required
                      rows={6}
                      maxLength={5000}
                      spellCheck={false}
                      value={form.sampleOutput}
                      onChange={(event) =>
                        updateForm("sampleOutput", event.target.value)
                      }
                      placeholder="Enter expected output"
                      className="w-full resize-y rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-sm leading-6 text-emerald-300 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </Field>
                </div>

                <p className="text-xs leading-6 text-slate-500">
                  Sample input and output are stored using the
                  existing coding question contract. Whitespace
                  is preserved for sample values.
                </p>

                <Field label="Explanation / learning hint">
                  <textarea
                    rows={4}
                    maxLength={5000}
                    value={form.explanation}
                    onChange={(event) =>
                      updateForm("explanation", event.target.value)
                    }
                    placeholder="Optional explanation or learning guidance"
                    className={TEXTAREA}
                  />
                </Field>
              </section>

              <section className="space-y-4 border-t border-slate-200 pt-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Maximum attempts"><input type="number" min={1} max={100} className={INPUT} value={maxAttempts} disabled={saving || !allowResubmission} onChange={event => setMaxAttempts(event.target.value)} /></Field>
                  <Field label="Estimated minutes"><input type="number" min={1} max={1440} className={INPUT} value={estimatedMinutes} disabled={saving} onChange={event => setEstimatedMinutes(event.target.value)} /></Field>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowResubmission} disabled={saving} onChange={event => { setAllowResubmission(event.target.checked); if (!event.target.checked) setMaxAttempts("1"); }} /> Allow resubmission</label>
                </div>
                <Field label="Starter code"><textarea className={TEXTAREA} rows={5} maxLength={20000} value={starterCode} onChange={event => setStarterCode(event.target.value)} /></Field>
                {editing && <label className="flex gap-2 text-sm"><input type="checkbox" checked={replaceTests} onChange={event => setReplaceTests(event.target.checked)} /> Replace all stored test cases</label>}
                {replaceTests && <Field label="Test cases (JSON array)"><textarea className={TEXTAREA} rows={8} maxLength={200000} value={tests} onChange={event => setTests(event.target.value)} placeholder={'[{"input":"1","expectedOutput":"1","isHidden":true,"points":100}]'} /><p className="text-xs text-slate-500">Publication requires at least one hidden test and total test points equal to question points. Existing hidden tests are never returned by the API.</p></Field>}
              </section>
              <section className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
                <div className="flex items-start gap-3">
                  <ShieldCheck
                    size={20}
                    className="mt-0.5 shrink-0 text-blue-600"
                  />

                  <div>
                    <h3 className="text-xs font-extrabold text-blue-900">
                      Question Creation Summary
                    </h3>

                    <div className="mt-3 grid gap-3 text-xs text-blue-800 sm:grid-cols-2">
                      <p>Domain: {form.track || "Not selected"}</p>
                      <p>Plan: {selectedPlan?.label ?? "—"}</p>
                      <p>Day: {form.dayNumber || "—"}</p>
                      <p>Language: {form.language}</p>
                      <p>Difficulty: {form.difficulty}</p>
                      <p>Points: {form.points || "—"}</p>
                    </div>

                    <p className="mt-4 text-[11px] leading-5 text-blue-700">
                      Question creation is processed by the
                      authenticated coding API. Publication and
                      student assignment status are determined by
                      the server.
                    </p>
                  </div>
                </div>
              </section>
            </fieldset>

            <footer className="sticky bottom-0 flex flex-col-reverse justify-between gap-3 border-t border-slate-200 bg-white p-5 sm:flex-row sm:items-center">
              <p className="text-[11px] text-slate-500">
                Main Admin authorization is required for creation.
              </p>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={closeForm}
                  disabled={saving}
                  className={BUTTON}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={
                    saving ||
                    !canCreate ||
                    !selectedPlan ||
                    !formDomain?.plans.includes(form.planCode)
                  }
                  className={PRIMARY}
                >
                  {saving ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <CheckCircle2 size={16} />
                  )}

                  {saving ? "Saving..." : "Save Question"}
                </button>
              </div>
            </footer>
          </form>
        </Modal>
      ) : null}

      {selectedQuestion && !blocked ? (
        <Modal
          title={selectedQuestion.title}
          subtitle="Coding question record"
          onClose={() => { if (!savingRef.current) { setSelectedQuestion(null); setFormError(""); } }}
          busy={saving}
        >
          <div className="space-y-5 p-5 sm:p-6">
            {selectedQuestion.planMismatch ? (
              <Notice>
                This question has a legacy or inconsistent plan
                configuration. Review its stored plan, duration
                and day before using it for new student
                assignments.
              </Notice>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  label: "Domain",
                  value: selectedQuestion.track,
                },
                {
                  label: "Topic",
                  value: selectedQuestion.topic,
                },
                {
                  label: "Plan",
                  value:
                    getPlan(selectedQuestion.planCode)?.label ??
                    "Legacy / unverified",
                },
                {
                  label: "Duration",
                  value: `${formatNumber(selectedQuestion.durationDays)} days`,
                },
                {
                  label: "Question day",
                  value: formatNumber(selectedQuestion.dayNumber),
                },
                {
                  label: "Language",
                  value: selectedQuestion.language,
                },
                {
                  label: "Difficulty",
                  value: selectedQuestion.difficulty,
                },
                {
                  label: "Points",
                  value: formatNumber(selectedQuestion.points),
                },
                {
                  label: "Status",
                  value: selectedQuestion.status,
                },
                {
                  label: "Created",
                  value: dateLabel(selectedQuestion.createdAt),
                },
                {
                  label: "Updated",
                  value: dateLabel(selectedQuestion.updatedAt),
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {item.label}
                  </p>

                  <p className="mt-2 break-words text-xs font-bold text-slate-900">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>

            {[
              {
                label: "Problem Statement",
                value: selectedQuestion.problemStatement,
                code: false,
              },
              {
                label: "Input Format",
                value: selectedQuestion.inputFormat,
                code: false,
              },
              {
                label: "Output Format",
                value: selectedQuestion.outputFormat,
                code: false,
              },
              {
                label: "Constraints",
                value: selectedQuestion.constraints,
                code: false,
              },
              {
                label: "Sample Input",
                value: selectedQuestion.sampleInput,
                code: true,
              },
              {
                label: "Expected Output",
                value: selectedQuestion.sampleOutput,
                code: true,
              },
              {
                label: "Explanation",
                value: selectedQuestion.explanation,
                code: false,
              },
            ].map((item) => (
              <section
                key={item.label}
                className="rounded-xl border border-slate-200 p-4"
              >
                <h3 className="text-xs font-extrabold">
                  {item.label}
                </h3>

                {item.value ? (
                  <pre
                    className={`mt-3 overflow-x-auto whitespace-pre-wrap break-words rounded-xl p-4 text-xs leading-6 ${
                      item.code
                        ? "bg-slate-950 font-mono text-emerald-300"
                        : "bg-slate-50 font-sans text-slate-700"
                    }`}
                  >
                    {item.value}
                  </pre>
                ) : (
                  <p className="mt-3 text-xs text-slate-400">
                    Not included in the loaded API record.
                  </p>
                )}
              </section>
            ))}
          </div>

          <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-5">
            {formError && <div className="w-full"><Notice error>{formError}</Notice></div>}
            {canManage && selectedQuestion.status === "draft" && !!selectedQuestion.version && <>
              <button type="button" className={BUTTON} disabled={saving || !canCreate || selectedQuestion.planMismatch} onClick={() => editDraft(selectedQuestion)}>Edit draft</button>
              <button type="button" className={BUTTON} disabled={saving || !permissions.publish || selectedQuestion.planMismatch} onClick={() => void changeDraft(selectedQuestion, "publish-question")}>Publish</button>
              <button type="button" className={BUTTON} disabled={saving || !permissions.archive} onClick={() => void changeDraft(selectedQuestion, "archive-question")}>Archive</button>
            </>}
            <button
              type="button"
              disabled={saving}
              onClick={() => { setSelectedQuestion(null); setFormError(""); }}
              className={PRIMARY}
            >
              Close
            </button>
          </footer>
        </Modal>
      ) : null}
    </main>
  );
}