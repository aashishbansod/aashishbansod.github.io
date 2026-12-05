"use client";

import {
  Activity,
  AlertCircle,
  ArrowDownToLine,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  GraduationCap,
  LockKeyhole,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Unlock,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

const API_URL = "/api/student-admin/assessments";
const DOMAIN_API_URL = "/api/student-admin/internships";
const QUESTION_COUNT = 30;
const DURATION_MINUTES = 15;
const DURATION_SECONDS = 900;
const PAGE_SIZE = 12;
const REFRESH_INTERVAL = 30000;
const REQUEST_TIMEOUT = 25000;

const PLANS = [
  {
    code: "ONE_MONTH",
    label: "1 Month",
    days: 30,
    months: 1,
    price: 499,
    maximumWeeks: 5,
  },
  {
    code: "THREE_MONTHS",
    label: "3 Months",
    days: 90,
    months: 3,
    price: 999,
    maximumWeeks: 13,
  },
  {
    code: "SIX_MONTHS",
    label: "6 Months",
    days: 180,
    months: 6,
    price: 1699,
    maximumWeeks: 26,
  },
] as const;

type PlanCode = (typeof PLANS)[number]["code"];

type AssessmentStatus =
  | "draft"
  | "locked"
  | "published"
  | "archived"
  | "unknown";

type AssessmentKind = "weekly" | "final";

type JsonRecord = Record<string, unknown>;

type Question = {
  question: string;
  options: [string, string, string, string];
  correctOptionIndex: number;
  topic: string;
};

type Assessment = {
  id: string;
  title: string;
  domain: string;
  module: string;
  week: number;
  type: string;
  kind: AssessmentKind;
  planCodes: PlanCode[];
  topics: string[];
  questions: Question[];
  questionCount: number | null;
  durationMinutes: number | null;
  totalMarks: number | null;
  passingMarks: number | null;
  startAt: string;
  deadline: string;
  status: AssessmentStatus;
  assignedCount: number | null;
  submittedCount: number | null;
  reviewedCount: number | null;
  passedCount: number | null;
  failedCount: number | null;
  violationCount: number | null;
  activeAttemptCount: number | null;
  createdAt: string;
  updatedAt: string;
  dashboardPublished: boolean | null;
};

type AssessmentForm = {
  title: string;
  domain: string;
  module: string;
  kind: AssessmentKind;
  week: string;
  planCodes: PlanCode[];
  topicsText: string;
  questions: Question[];
  passingMarks: string;
  startAt: string;
  deadline: string;
  status: "draft" | "locked" | "published";
};

type Permissions = {
  internships: boolean;
  manageInternshipTasks: boolean;
  reports: boolean;
};

type Capabilities = {
  mcq: boolean;
  serverTimer: boolean;
  automaticSubmission: boolean;
  studentDashboard: boolean;
  fullscreen: boolean;
  randomizedQuestions: boolean;
  randomizedOptions: boolean;
  secureScoring: boolean;
  singleAttempt: boolean;
};

type Notice = {
  type: "success" | "error" | "info";
  message: string;
};

type Directory = {
  assessments: Assessment[];
  total: number;
  totalPages: number;
  permissions: Permissions;
  capabilities: Capabilities;
  generatedAt: string;
};

const EMPTY_PERMISSIONS: Permissions = {
  internships: false,
  manageInternshipTasks: false,
  reports: false,
};

const EMPTY_CAPABILITIES: Capabilities = {
  mcq: false,
  serverTimer: false,
  automaticSubmission: false,
  studentDashboard: false,
  fullscreen: false,
  randomizedQuestions: false,
  randomizedOptions: false,
  secureScoring: false,
  singleAttempt: false,
};

const STATUS_STYLES: Record<AssessmentStatus, string> = {
  draft: "bg-slate-100 text-slate-700",
  locked: "bg-amber-50 text-amber-700",
  published: "bg-emerald-50 text-emerald-700",
  archived: "bg-violet-50 text-violet-700",
  unknown: "bg-rose-50 text-rose-700",
};

const inputClass =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:opacity-60";

const textareaClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 disabled:bg-slate-100";

const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40";

const secondaryButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";

class ApiError extends Error {
  status: number;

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

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const result = text(value);

    if (result) return result;
  }

  return "";
}

function integer(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (typeof value === "string" && !value.trim()) {
    return null;
  }

  const result = Number(value);

  return Number.isSafeInteger(result) && result >= 0
    ? result
    : null;
}

function booleanValue(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function validDate(value: unknown): string {
  const raw = text(value);

  if (!raw) return "";

  const date = new Date(raw);

  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : "";
}

function normalizeStatus(value: unknown): AssessmentStatus {
  const status = text(value).toLowerCase();

  if (
    status === "draft" ||
    status === "locked" ||
    status === "published" ||
    status === "archived"
  ) {
    return status;
  }

  return "unknown";
}

function normalizePlan(value: unknown): PlanCode | null {
  const code = text(value)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if (code === "ONE_MONTH") return "ONE_MONTH";
  if (code === "THREE_MONTHS") return "THREE_MONTHS";
  if (code === "SIX_MONTHS") return "SIX_MONTHS";

  return null;
}

function normalizePlans(value: unknown): PlanCode[] {
  const values = Array.isArray(value) ? value : [value];

  return Array.from(
    new Set(
      values
        .map(normalizePlan)
        .filter((plan): plan is PlanCode => plan !== null),
    ),
  );
}

function normalizeStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(value.map(text).filter(Boolean)),
  );
}

function createQuestion(): Question {
  return {
    question: "",
    options: ["", "", "", ""],
    correctOptionIndex: -1,
    topic: "",
  };
}

function createForm(domain = ""): AssessmentForm {
  return {
    title: "",
    domain,
    module: "",
    kind: "weekly",
    week: "1",
    planCodes: PLANS.map((plan) => plan.code),
    topicsText: "",
    questions: Array.from(
      { length: QUESTION_COUNT },
      createQuestion,
    ),
    passingMarks: "12",
    startAt: "",
    deadline: "",
    status: "draft",
  };
}

function normalizeQuestion(value: unknown): Question | null {
  const row = asRecord(value);

  if (
    !Array.isArray(row.options) ||
    row.options.length !== 4
  ) {
    return null;
  }

  const options = row.options.map((option) =>
    typeof option === "string"
      ? text(option)
      : text(asRecord(option).text),
  );

  const correctOptionIndex = integer(
    row.correctOptionIndex ?? row.correctAnswerIndex,
  );

  return {
    question: firstText(row.question, row.questionText),
    options: [
      options[0],
      options[1],
      options[2],
      options[3],
    ],
    correctOptionIndex:
      correctOptionIndex !== null &&
      correctOptionIndex <= 3
        ? correctOptionIndex
        : -1,
    topic: text(row.topic),
  };
}

function normalizeAssessment(
  value: unknown,
): Assessment | null {
  const row = asRecord(value);

  const id = firstText(
    row.id,
    row._id,
    row.assessmentId,
  );

  if (!id) return null;

  const questions = Array.isArray(row.questions)
    ? row.questions
        .map(normalizeQuestion)
        .filter(
          (question): question is Question =>
            question !== null,
        )
    : [];

  const type = firstText(
    row.type,
    row.assessmentType,
    "unknown",
  ).toLowerCase();

  return {
    id,
    title: firstText(row.title, "Untitled assessment"),
    domain: firstText(row.domain, "Unassigned domain"),
    module: text(row.module),
    week: integer(row.week) ?? 1,
    type,
    kind: row.kind === "final" ? "final" : "weekly",
    planCodes: normalizePlans(
      row.planCodes ??
        row.eligiblePlanCodes ??
        row.planCode,
    ),
    topics: normalizeStrings(row.topics),
    questions,
    questionCount:
      integer(row.questionCount) ??
      (questions.length ? questions.length : null),
    durationMinutes: integer(row.durationMinutes),
    totalMarks: integer(row.totalMarks),
    passingMarks: integer(row.passingMarks),
    startAt: validDate(row.startAt),
    deadline: validDate(row.deadline),
    status: normalizeStatus(row.status),
    assignedCount: integer(row.assignedCount),
    submittedCount: integer(row.submittedCount),
    reviewedCount: integer(row.reviewedCount),
    passedCount: integer(row.passedCount),
    failedCount: integer(row.failedCount),
    violationCount: integer(row.violationCount),
    activeAttemptCount: integer(row.activeAttemptCount),
    createdAt: validDate(row.createdAt),
    updatedAt: validDate(row.updatedAt),
    dashboardPublished: booleanValue(
      row.dashboardPublished,
    ),
  };
}

function normalizePermissions(
  value: unknown,
): Permissions {
  const row = asRecord(value);

  return {
    internships: row.internships === true,
    manageInternshipTasks:
      row.manageInternshipTasks === true,
    reports: row.reports === true,
  };
}

function normalizeCapabilities(
  value: unknown,
): Capabilities {
  const row = asRecord(value);

  return {
    mcq: row.mcq === true,
    serverTimer: row.serverTimer === true,
    automaticSubmission:
      row.automaticSubmission === true,
    studentDashboard: row.studentDashboard === true,
    fullscreen: row.fullscreen === true,
    randomizedQuestions:
      row.randomizedQuestions === true,
    randomizedOptions:
      row.randomizedOptions === true,
    secureScoring: row.secureScoring === true,
    singleAttempt: row.singleAttempt === true,
  };
}

function publicationSupported(
  capabilities: Capabilities,
): boolean {
  return Object.values(capabilities).every(
    (value) => value === true,
  );
}

function rowsFromPayload(
  payload: JsonRecord,
  keys: string[],
): unknown[] {
  if (Array.isArray(payload.data)) {
    return payload.data;
  }

  const data = asRecord(payload.data);

  for (const key of keys) {
    if (Array.isArray(data[key])) {
      return data[key] as unknown[];
    }

    if (Array.isArray(payload[key])) {
      return payload[key] as unknown[];
    }
  }

  throw new Error("Invalid API directory response.");
}

function parseDirectory(
  payload: JsonRecord,
): Directory {
  const data = asRecord(payload.data);

  const pagination = asRecord(
    data.pagination ?? payload.pagination,
  );

  const rows = rowsFromPayload(payload, [
    "assessments",
    "items",
    "records",
    "results",
  ]);

  const assessments = rows.map(normalizeAssessment);

  if (assessments.some((item) => item === null)) {
    throw new Error(
      "The assessment API returned an invalid record.",
    );
  }

  const records = assessments as Assessment[];

  if (
    new Set(records.map((item) => item.id)).size !==
    records.length
  ) {
    throw new Error(
      "Duplicate assessment records were returned.",
    );
  }

  const total =
    integer(
      pagination.total ??
        data.total ??
        payload.total,
    ) ?? records.length;

  if (total < records.length) {
    throw new Error("Invalid assessment pagination.");
  }

  const totalPages =
    integer(
      pagination.totalPages ??
        data.totalPages ??
        payload.totalPages,
    ) ?? Math.ceil(total / PAGE_SIZE);

  return {
    assessments: records,
    total,
    totalPages: Math.max(1, totalPages),
    permissions: normalizePermissions(
      data.permissions ??
        asRecord(data.viewer).permissions ??
        payload.permissions,
    ),
    capabilities: normalizeCapabilities(
      data.capabilities ?? payload.capabilities,
    ),
    generatedAt: validDate(
      data.generatedAt ?? payload.generatedAt,
    ),
  };
}

async function requestJson(
  url: string,
  init: RequestInit = {},
  externalSignal?: AbortSignal,
): Promise<JsonRecord> {
  const controller = new AbortController();

  const abort = () => controller.abort();

  if (externalSignal?.aborted) {
    controller.abort();
  }

  externalSignal?.addEventListener(
    "abort",
    abort,
    { once: true },
  );

  const timer = window.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT,
  );

  try {
    const response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init.body
          ? { "Content-Type": "application/json" }
          : {}),
        ...init.headers,
      },
    });

    const payload = asRecord(
      await response.json().catch(() => null),
    );

    if (!response.ok || payload.success !== true) {
      throw new ApiError(
        firstText(
          payload.message,
          `Request failed (${response.status}).`,
        ),
        response.status,
      );
    }

    return payload;
  } finally {
    window.clearTimeout(timer);

    externalSignal?.removeEventListener(
      "abort",
      abort,
    );
  }
}

function formatDate(value: string): string {
  if (!value) return "Not scheduled";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Invalid date";
  }

  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function toIndiaInput(value: string): string {
  if (!value) return "";

  const timestamp = new Date(value).getTime();

  if (!Number.isFinite(timestamp)) return "";

  return new Date(timestamp + 330 * 60000)
    .toISOString()
    .slice(0, 16);
}

function fromIndiaInput(value: string): Date | null {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
  ) {
    return null;
  }

  const date = new Date(`${value}:00+05:30`);

  if (!Number.isFinite(date.getTime())) {
    return null;
  }

  return toIndiaInput(date.toISOString()) === value
    ? date
    : null;
}

function indiaWeekday(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function normalizeComparison(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function questionComplete(question: Question): boolean {
  const options = question.options.map(
    normalizeComparison,
  );

  return (
    Boolean(question.question.trim()) &&
    Boolean(question.topic.trim()) &&
    options.every(Boolean) &&
    new Set(options).size === 4 &&
    Number.isInteger(question.correctOptionIndex) &&
    question.correctOptionIndex >= 0 &&
    question.correctOptionIndex <= 3
  );
}

function getTopics(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

function validateForm(
  form: AssessmentForm,
  domains: string[],
  capabilities: Capabilities,
): string | null {
  if (!capabilities.mcq) {
    return "The assessment API has not enabled MCQ creation.";
  }

  if (!domains.includes(form.domain)) {
    return "Select a valid Main Admin internship domain.";
  }

  if (
    form.title.trim().length < 5 ||
    form.title.trim().length > 160
  ) {
    return "Assessment title must contain 5–160 characters.";
  }

  if (
    !form.module.trim() ||
    form.module.trim().length > 120
  ) {
    return "Enter a valid learning module.";
  }

  if (!form.planCodes.length) {
    return "Select at least one internship plan.";
  }

  const selectedPlans = PLANS.filter((plan) =>
    form.planCodes.includes(plan.code),
  );

  if (
    selectedPlans.length !== form.planCodes.length
  ) {
    return "Invalid internship plan selection.";
  }

  const maximumWeek = Math.min(
    ...selectedPlans.map(
      (plan) => plan.maximumWeeks,
    ),
  );

  const week = Number(form.week);

  if (
    form.kind === "weekly" &&
    (!Number.isInteger(week) ||
      week < 1 ||
      week > maximumWeek)
  ) {
    return `Week must be between 1 and ${maximumWeek} for the selected plans.`;
  }

  const topics = getTopics(form.topicsText);

  if (
    !topics.length ||
    topics.length > 30 ||
    topics.some((topic) => topic.length > 160)
  ) {
    return "Enter 1–30 valid covered topics.";
  }

  if (form.questions.length !== QUESTION_COUNT) {
    return "Exactly 30 MCQ questions are required.";
  }

  const questionSet = new Set<string>();

  for (
    let index = 0;
    index < form.questions.length;
    index += 1
  ) {
    const question = form.questions[index];

    if (!questionComplete(question)) {
      return `Question ${index + 1} requires a topic, four unique options and one correct answer.`;
    }

    if (
      question.question.trim().length > 2000 ||
      question.options.some(
        (option) => option.trim().length > 500,
      )
    ) {
      return `Question ${index + 1} exceeds the allowed text length.`;
    }

    if (
      !topics.some(
        (topic) =>
          normalizeComparison(topic) ===
          normalizeComparison(question.topic),
      )
    ) {
      return `Question ${index + 1} must use a covered topic.`;
    }

    const key = normalizeComparison(
      question.question,
    );

    if (questionSet.has(key)) {
      return `Duplicate question detected at question ${index + 1}.`;
    }

    questionSet.add(key);
  }

  const passingMarks = Number(form.passingMarks);

  if (
    !Number.isInteger(passingMarks) ||
    passingMarks < 1 ||
    passingMarks > QUESTION_COUNT
  ) {
    return "Passing marks must be between 1 and 30.";
  }

  const start = fromIndiaInput(form.startAt);
  const deadline = fromIndiaInput(form.deadline);

  if (
    (form.startAt && !start) ||
    (form.deadline && !deadline)
  ) {
    return "Enter valid assessment dates.";
  }

  if (Boolean(start) !== Boolean(deadline)) {
    return "Both start time and deadline are required.";
  }

  if (start && deadline) {
    if (
      deadline.getTime() - start.getTime() <
      DURATION_SECONDS * 1000
    ) {
      return "The assessment window must allow at least 15 minutes.";
    }

    if (
      form.kind === "weekly" &&
      indiaWeekday(start) !== "Saturday"
    ) {
      return "Weekly assessments must start on Saturday (IST).";
    }
  }

  if (form.status === "published") {
    if (!publicationSupported(capabilities)) {
      return "Secure student dashboard assessment publication is not enabled by the backend.";
    }

    if (!start || !deadline) {
      return "Set an assessment schedule before publishing.";
    }

    if (
      deadline.getTime() - Date.now() <
      DURATION_SECONDS * 1000
    ) {
      return "The deadline must allow a complete 15-minute attempt.";
    }
  }

  return null;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "AbortError") {
      return "Request cancelled or timed out. Refresh before retrying.";
    }

    return error.message;
  }

  return "An unexpected error occurred.";
}

function formatCount(value: number | null): string {
  return value === null
    ? "—"
    : value.toLocaleString("en-IN");
}

function csvCell(value: unknown): string {
  const raw = String(value ?? "");

  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(raw)
    ? `'${raw}`
    : raw;

  return `"${safe.replace(/"/g, '""')}"`;
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-2 block text-xs font-bold text-slate-700">
        {label}
      </span>

      {children}

      {hint && (
        <span className="mt-1.5 block text-xs leading-5 text-slate-500">
          {hint}
        </span>
      )}
    </label>
  );
}

function StatCard({
  label,
  value,
  description,
  icon,
}: {
  label: string;
  value: string | number;
  description: string;
  icon: ReactNode;
}) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-500">
            {label}
          </p>

          <p className="mt-3 text-3xl font-black tracking-tight text-slate-950">
            {value}
          </p>
        </div>

        <div className="rounded-xl bg-blue-50 p-3 text-blue-700">
          {icon}
        </div>
      </div>

      <p className="mt-3 text-xs leading-5 text-slate-500">
        {description}
      </p>
    </article>
  );
}

function StatusBadge({
  status,
}: {
  status: AssessmentStatus;
}) {
  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-xs font-bold capitalize ${STATUS_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

export default function StudentAdminAssessmentsPage() {
  const [directory, setDirectory] =
    useState<Directory | null>(null);

  const [domains, setDomains] =
    useState<string[]>([]);

  const [permissions, setPermissions] =
    useState<Permissions>(EMPTY_PERMISSIONS);

  const [capabilities, setCapabilities] =
    useState<Capabilities>(EMPTY_CAPABILITIES);

  const [loading, setLoading] = useState(true);
  const [domainsLoading, setDomainsLoading] =
    useState(true);

  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [connected, setConnected] = useState(false);
  const [domainError, setDomainError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(
    null,
  );

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] =
    useState("");

  const [domainFilter, setDomainFilter] =
    useState("all");

  const [statusFilter, setStatusFilter] =
    useState("all");

  const [planFilter, setPlanFilter] =
    useState("all");

  const [page, setPage] = useState(1);
  const [editorOpen, setEditorOpen] =
    useState(false);

  const [editingId, setEditingId] =
    useState<string | null>(null);

  const [editingVersion, setEditingVersion] =
    useState("");

  const [form, setForm] = useState<AssessmentForm>(
    () => createForm(),
  );

  const [questionIndex, setQuestionIndex] =
    useState(0);

  const [selected, setSelected] =
    useState<Assessment | null>(null);

  const [previewOpen, setPreviewOpen] =
    useState(false);

  const [previewIndex, setPreviewIndex] =
    useState(0);

  const [previewAnswers, setPreviewAnswers] =
    useState<Record<number, number>>({});

  const [previewDeadline, setPreviewDeadline] =
    useState<number | null>(null);

  const [previewRemaining, setPreviewRemaining] =
    useState(DURATION_SECONDS);

  const [previewFinished, setPreviewFinished] =
    useState(false);

  const requestRef =
    useRef<AbortController | null>(null);

  const domainRequestRef =
    useRef<AbortController | null>(null);

  const mutationRef =
    useRef<AbortController | null>(null);

  const mutationLock = useRef(false);
  const requestSequence = useRef(0);
  const domainSequence = useRef(0);
  const blockedRef = useRef(false);
  const previewRef = useRef<HTMLDivElement>(null);

  const assessments = useMemo(
    () => directory?.assessments ?? [],
    [directory],
  );

  const canManage =
    connected &&
    !blocked &&
    permissions.internships &&
    permissions.manageInternshipTasks;

  const canCreate =
    canManage &&
    capabilities.mcq &&
    !domainsLoading &&
    domains.length > 0 &&
    !domainError;

  const canPublish =
    canManage &&
    publicationSupported(capabilities);

  const completedQuestions = useMemo(
    () => form.questions.filter(questionComplete).length,
    [form.questions],
  );

  const topics = useMemo(
    () => getTopics(form.topicsText),
    [form.topicsText],
  );

  const maximumWeek = useMemo(() => {
    const plans = PLANS.filter((plan) =>
      form.planCodes.includes(plan.code),
    );

    return plans.length
      ? Math.min(
          ...plans.map((plan) => plan.maximumWeeks),
        )
      : 1;
  }, [form.planCodes]);

  const currentQuestion =
    form.questions[questionIndex];

  const statistics = useMemo(() => {
    return {
      published: assessments.filter(
        (item) => item.status === "published",
      ).length,
      drafts: assessments.filter(
        (item) => item.status === "draft",
      ).length,
      locked: assessments.filter(
        (item) => item.status === "locked",
      ).length,
      submissions: assessments.every(
        (item) => item.submittedCount !== null,
      )
        ? assessments.reduce(
            (sum, item) =>
              sum + (item.submittedCount ?? 0),
            0,
          )
        : null,
    };
  }, [assessments]);

  const notify = useCallback(
    (type: Notice["type"], message: string) => {
      setNotice({ type, message });
    },
    [],
  );

  const clearProtectedData = useCallback(
    (message: string) => {
      blockedRef.current = true;

      requestRef.current?.abort();
      domainRequestRef.current?.abort();
      mutationRef.current?.abort();

      setBlocked(true);
      setConnected(false);
      setDirectory(null);
      setDomains([]);
      setPermissions(EMPTY_PERMISSIONS);
      setCapabilities(EMPTY_CAPABILITIES);
      setEditorOpen(false);
      setPreviewOpen(false);
      setSelected(null);
      setForm(createForm());
      setLoading(false);
      setDomainsLoading(false);

      notify("error", message);
    },
    [notify],
  );

  const handleRequestError = useCallback(
    (error: unknown) => {
      if (
        error instanceof ApiError &&
        (error.status === 401 ||
          error.status === 403)
      ) {
        clearProtectedData(
          error.status === 401
            ? "Your session has expired. Sign in again."
            : "Main Admin approval or required permissions are unavailable.",
        );

        return;
      }

      notify("error", getErrorMessage(error));
    },
    [clearProtectedData, notify],
  );

  const loadDomains = useCallback(async () => {
    if (blockedRef.current) return;

    domainRequestRef.current?.abort();

    const controller = new AbortController();
    domainRequestRef.current = controller;

    const sequence = ++domainSequence.current;

    setDomainsLoading(true);
    setDomainError("");

    try {
      const domainMap = new Map<string, string>();

      let currentPage = 1;
      let totalPages = 1;

      do {
        const payload = await requestJson(
          `${DOMAIN_API_URL}?page=${currentPage}&limit=100`,
          {},
          controller.signal,
        );

        const data = asRecord(payload.data);

        const pagination = asRecord(
          data.pagination ?? payload.pagination,
        );

        const rows = rowsFromPayload(payload, [
          "internships",
          "domains",
          "items",
          "records",
        ]);

        for (const item of rows) {
          const row = asRecord(item);

          const domain =
            typeof item === "string"
              ? text(item)
              : firstText(
                  row.domain,
                  row.domainName,
                  asRecord(row.internship).domain,
                );

          const status = text(row.status).toLowerCase();

          if (
            !domain ||
            status === "closed" ||
            status === "inactive" ||
            status === "archived" ||
            status === "draft"
          ) {
            continue;
          }

          domainMap.set(
            normalizeComparison(domain),
            domain,
          );
        }

        totalPages =
          integer(
            pagination.totalPages ??
              data.totalPages ??
              payload.totalPages,
          ) ?? 1;

        if (totalPages > 100) {
          throw new Error(
            "Domain directory exceeds the supported pagination limit.",
          );
        }

        currentPage += 1;
      } while (currentPage <= totalPages);

      if (
        controller.signal.aborted ||
        sequence !== domainSequence.current ||
        blockedRef.current
      ) {
        return;
      }

      const values = Array.from(
        domainMap.values(),
      ).sort((a, b) => a.localeCompare(b));

      setDomains(values);

      if (!values.length) {
        setDomainError(
          "No active Main Admin internship domains were returned.",
        );
      }
    } catch (error) {
      if (
        controller.signal.aborted ||
        sequence !== domainSequence.current
      ) {
        return;
      }

      setDomains([]);
      setDomainError(getErrorMessage(error));

      if (
        error instanceof ApiError &&
        (error.status === 401 ||
          error.status === 403)
      ) {
        handleRequestError(error);
      }
    } finally {
      if (sequence === domainSequence.current) {
        setDomainsLoading(false);
      }
    }
  }, [handleRequestError]);

  const loadAssessments = useCallback(
    async (silent = false) => {
      if (blockedRef.current) return;

      requestRef.current?.abort();

      const controller = new AbortController();
      requestRef.current = controller;

      const sequence = ++requestSequence.current;

      if (!silent) setLoading(true);

      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(PAGE_SIZE),
        });

        if (debouncedSearch.trim()) {
          params.set(
            "search",
            debouncedSearch.trim(),
          );
        }

        if (domainFilter !== "all") {
          params.set("domain", domainFilter);
        }

        if (statusFilter !== "all") {
          params.set("status", statusFilter);
        }

        if (planFilter !== "all") {
          params.set("planCode", planFilter);
        }

        const payload = await requestJson(
          `${API_URL}?${params.toString()}`,
          {},
          controller.signal,
        );

        const result = parseDirectory(payload);

        if (
          controller.signal.aborted ||
          sequence !== requestSequence.current ||
          blockedRef.current
        ) {
          return;
        }

        setDirectory(result);
        setPermissions(result.permissions);
        setCapabilities(result.capabilities);
        setConnected(true);

        if (
          !result.permissions.internships ||
          !result.permissions.manageInternshipTasks
        ) {
          setEditorOpen(false);
          setPreviewOpen(false);
          setForm(createForm());
        }

        if (page > result.totalPages) {
          setPage(result.totalPages);
        }
      } catch (error) {
        if (
          controller.signal.aborted ||
          sequence !== requestSequence.current
        ) {
          return;
        }

        setConnected(false);
        setDirectory(null);
        setPermissions(EMPTY_PERMISSIONS);
        setCapabilities(EMPTY_CAPABILITIES);

        handleRequestError(error);
      } finally {
        if (sequence === requestSequence.current) {
          setLoading(false);
        }
      }
    },
    [
      page,
      debouncedSearch,
      domainFilter,
      statusFilter,
      planFilter,
      handleRequestError,
    ],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDomains();
    }, 0);

    return () => {
      window.clearTimeout(timer);
      domainSequence.current += 1;
      domainRequestRef.current?.abort();
    };
  }, [loadDomains]);

  useEffect(() => {
    const initialLoadTimer = window.setTimeout(() => {
      void loadAssessments();
    }, 0);

    const timer = window.setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        !mutationLock.current &&
        !blockedRef.current
      ) {
        void loadAssessments(true);
      }
    }, REFRESH_INTERVAL);

    return () => {
      window.clearTimeout(initialLoadTimer);
      window.clearInterval(timer);
      requestSequence.current += 1;
      requestRef.current?.abort();
    };
  }, [loadAssessments]);

  useEffect(() => {
    return () => {
      mutationRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!previewOpen || previewDeadline === null) {
      return;
    }

    const update = () => {
      const remaining = Math.max(
        0,
        Math.ceil(
          (previewDeadline - Date.now()) / 1000,
        ),
      );

      setPreviewRemaining(remaining);

      if (remaining === 0) {
        setPreviewFinished(true);
      }
    };

    update();

    const timer = window.setInterval(update, 250);

    return () => window.clearInterval(timer);
  }, [previewOpen, previewDeadline]);

  useEffect(() => {
    if (
      !editorOpen &&
      !selected &&
      !previewOpen
    ) {
      return;
    }

    const previousOverflow =
      document.body.style.overflow;

    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow =
        previousOverflow;
    };
  }, [editorOpen, selected, previewOpen]);

  function updateForm<K extends keyof AssessmentForm>(
    key: K,
    value: AssessmentForm[K],
  ) {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function updateQuestion(
    index: number,
    update: Partial<Question>,
  ) {
    setForm((current) => ({
      ...current,
      questions: current.questions.map(
        (question, questionPosition) =>
          questionPosition === index
            ? { ...question, ...update }
            : question,
      ),
    }));
  }

  function updateOption(
    index: number,
    optionIndex: number,
    value: string,
  ) {
    setForm((current) => ({
      ...current,
      questions: current.questions.map(
        (question, questionPosition) => {
          if (questionPosition !== index) {
            return question;
          }

          const options = [
            ...question.options,
          ] as Question["options"];

          options[optionIndex] = value;

          return { ...question, options };
        },
      ),
    }));
  }

  function togglePlan(code: PlanCode) {
    setForm((current) => ({
      ...current,
      planCodes: current.planCodes.includes(code)
        ? current.planCodes.filter(
            (plan) => plan !== code,
          )
        : [...current.planCodes, code],
    }));
  }

  function openCreate() {
    if (!canCreate) {
      notify(
        "error",
        "MCQ creation requires Main Admin permissions, active domains and backend MCQ support.",
      );

      return;
    }

    setEditingId(null);
    setEditingVersion("");
    setForm(createForm(domains[0] ?? ""));
    setQuestionIndex(0);
    setSelected(null);
    setEditorOpen(true);
  }

  function openEdit(item: Assessment) {
    if (!canManage || !capabilities.mcq) return;

    if (
      item.type !== "mcq" ||
      item.status !== "draft"
    ) {
      notify(
        "error",
        "Only draft MCQ assessments can be edited.",
      );

      return;
    }

    if (!domains.includes(item.domain)) {
      notify(
        "error",
        "This domain is not available in the active Main Admin configuration.",
      );

      return;
    }

    if (
      item.questions.length !== QUESTION_COUNT ||
      item.questions.some(
        (question) =>
          question.correctOptionIndex < 0,
      )
    ) {
      notify(
        "error",
        "The API has not returned the complete authorized question bank.",
      );

      return;
    }

    if (
      item.submittedCount !== 0 ||
      item.activeAttemptCount !== 0
    ) {
      notify(
        "error",
        "Editing requires confirmation that no student attempts exist.",
      );

      return;
    }

    if (!item.updatedAt) {
      notify(
        "error",
        "The assessment version is unavailable. Refresh the record.",
      );

      return;
    }

    setEditingId(item.id);
    setEditingVersion(item.updatedAt);

    setForm({
      title: item.title,
      domain: item.domain,
      module: item.module,
      kind: item.kind,
      week: String(item.week),
      planCodes: [...item.planCodes],
      topicsText: item.topics.join("\n"),
      questions: item.questions.map((question) => ({
        ...question,
        options: [...question.options] as Question["options"],
      })),
      passingMarks: String(
        item.passingMarks ?? 12,
      ),
      startAt: toIndiaInput(item.startAt),
      deadline: toIndiaInput(item.deadline),
      status: "draft",
    });

    setQuestionIndex(0);
    setSelected(null);
    setEditorOpen(true);
  }

  function closeEditor() {
    if (saving) return;

    if (
      !window.confirm(
        "Close the editor? Unsaved changes will be discarded.",
      )
    ) {
      return;
    }

    setEditorOpen(false);
    setEditingId(null);
    setEditingVersion("");
    setForm(createForm());
  }

  async function saveAssessment(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (
      mutationLock.current ||
      !canCreate ||
      blockedRef.current
    ) {
      return;
    }

    const validation = validateForm(
      form,
      domains,
      capabilities,
    );

    if (validation) {
      notify("error", validation);

      const invalidQuestion =
        form.questions.findIndex(
          (question) =>
            !questionComplete(question),
        );

      if (invalidQuestion >= 0) {
        setQuestionIndex(invalidQuestion);
      }

      return;
    }

    if (
      form.status === "published" &&
      !window.confirm(
        "Publish this assessment for eligible students? Published questions cannot be edited.",
      )
    ) {
      return;
    }

    mutationLock.current = true;
    setSaving(true);

    const controller = new AbortController();
    mutationRef.current = controller;

    const payload = {
      title: form.title.trim(),
      domain: form.domain,
      module: form.module.trim(),
      type: "mcq",
      kind: form.kind,
      week:
        form.kind === "weekly"
          ? Number(form.week)
          : null,
      planCodes: form.planCodes,
      topics: getTopics(form.topicsText),
      questionCount: QUESTION_COUNT,
      durationMinutes: DURATION_MINUTES,
      durationSeconds: DURATION_SECONDS,
      totalMarks: QUESTION_COUNT,
      passingMarks: Number(form.passingMarks),
      marksPerQuestion: 1,
      negativeMarking: false,
      maximumAttempts: 1,
      questions: form.questions.map(
        (question, index) => ({
          position: index + 1,
          question: question.question.trim(),
          topic: question.topic.trim(),
          options: question.options.map(
            (option) => option.trim(),
          ),
          correctOptionIndex:
            question.correctOptionIndex,
          marks: 1,
        }),
      ),
      startAt:
        fromIndiaInput(form.startAt)?.toISOString() ??
        null,
      deadline:
        fromIndiaInput(form.deadline)?.toISOString() ??
        null,
      timezone: "Asia/Kolkata",
      status: form.status,
      visibility: "eligible_students",
      autoSubmit: true,
      serverControlledTimer: true,
      shuffleQuestions: true,
      shuffleOptions: true,
      fullscreenRequired: true,
      trackFullscreenExit: true,
      trackTabSwitch: true,
      trackWindowBlur: true,
      restrictClipboard: true,
      restrictContextMenu: true,
      allowResume: true,
      revealAnswersBeforeSubmission: false,
      requireActiveInternship: true,
      requireVerifiedPayment: true,
      requireOperationsApproval: true,
      requireActiveDashboard: true,
      scheduleMode:
        form.kind === "weekly"
          ? "saturday"
          : "final",
      ...(editingId
        ? { expectedUpdatedAt: editingVersion }
        : {}),
    };

    try {
      const result = await requestJson(
        editingId
          ? `${API_URL}/${encodeURIComponent(editingId)}`
          : API_URL,
        {
          method: editingId ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        },
        controller.signal,
      );

      const data = asRecord(result.data);

      const saved = normalizeAssessment(
        data.assessment ??
          result.assessment ??
          data,
      );

      if (
        !saved ||
        saved.type !== "mcq" ||
        saved.questionCount !== QUESTION_COUNT ||
        saved.durationMinutes !== DURATION_MINUTES ||
        saved.status !== form.status
      ) {
        throw new Error(
          "The API did not confirm the requested MCQ configuration. Refresh the directory before retrying.",
        );
      }

      if (
        saved.status === "published" &&
        saved.dashboardPublished !== true
      ) {
        notify(
          "info",
          "Assessment saved, but student dashboard publication has not been confirmed.",
        );
      } else {
        notify(
          "success",
          editingId
            ? "MCQ assessment updated successfully."
            : "MCQ assessment created successfully.",
        );
      }

      setEditorOpen(false);
      setEditingId(null);
      setEditingVersion("");
      setForm(createForm());

      await loadAssessments(true);
    } catch (error) {
      handleRequestError(error);
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  }

  async function changeStatus(
    item: Assessment,
    status: "published" | "locked" | "archived",
  ) {
    if (
      !canManage ||
      mutationLock.current ||
      blockedRef.current
    ) {
      return;
    }

    if (item.type !== "mcq") {
      notify(
        "error",
        "Legacy practical assessments require their existing management workflow.",
      );

      return;
    }

    if (
      item.status === "archived" ||
      item.status === "unknown"
    ) {
      return;
    }

    if (!item.updatedAt) {
      notify(
        "error",
        "Assessment version unavailable. Refresh first.",
      );

      return;
    }

    if (
      status === "published" &&
      (!canPublish ||
        item.questionCount !== QUESTION_COUNT ||
        item.durationMinutes !== DURATION_MINUTES ||
        !item.planCodes.length ||
        !domains.includes(item.domain) ||
        !item.startAt ||
        !item.deadline ||
        new Date(item.deadline).getTime() -
          Date.now() <
          DURATION_SECONDS * 1000)
    ) {
      notify(
        "error",
        "Assessment configuration or secure publication requirements are incomplete.",
      );

      return;
    }

    if (
      status === "archived" &&
      item.activeAttemptCount !== 0
    ) {
      notify(
        "error",
        "Archiving requires confirmation that no active attempts exist.",
      );

      return;
    }

    const message =
      status === "published"
        ? "Publish this assessment to eligible student dashboards?"
        : status === "locked"
          ? "Lock new student access? Existing attempts must follow the backend attempt policy."
          : "Archive this assessment while preserving its results and audit history?";

    if (!window.confirm(message)) return;

    mutationLock.current = true;
    setSaving(true);

    const controller = new AbortController();
    mutationRef.current = controller;

    try {
      const result = await requestJson(
        `${API_URL}/${encodeURIComponent(item.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status,
            expectedUpdatedAt: item.updatedAt,
          }),
        },
        controller.signal,
      );

      const data = asRecord(result.data);

      const updated = normalizeAssessment(
        data.assessment ??
          result.assessment ??
          data,
      );

      if (!updated || updated.status !== status) {
        throw new Error(
          "The API did not confirm the status change. Refresh before retrying.",
        );
      }

      notify(
        status === "published" &&
          updated.dashboardPublished !== true
          ? "info"
          : "success",
        status === "published" &&
          updated.dashboardPublished !== true
          ? "Published status saved. Student dashboard delivery remains unconfirmed."
          : `Assessment ${status} successfully.`,
      );

      setSelected(null);

      await loadAssessments(true);
    } catch (error) {
      handleRequestError(error);
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  }

  async function openPreview() {
    if (!canManage) return;

    if (
      form.questions.length !== QUESTION_COUNT ||
      form.questions.some(
        (question) => !questionComplete(question),
      )
    ) {
      notify(
        "error",
        "Complete all 30 questions before opening the student preview.",
      );

      return;
    }

    setPreviewIndex(0);
    setPreviewAnswers({});
    setPreviewRemaining(DURATION_SECONDS);
    setPreviewFinished(false);

    setPreviewDeadline(
      Date.now() + DURATION_SECONDS * 1000,
    );

    setPreviewOpen(true);
  }

  async function enterPreviewFullscreen() {
    try {
      if (
        previewRef.current &&
        !document.fullscreenElement
      ) {
        await previewRef.current.requestFullscreen();
      }
    } catch {
      notify(
        "info",
        "Fullscreen is unavailable in this browser.",
      );
    }
  }

  async function closePreview() {
    if (
      document.fullscreenElement ===
      previewRef.current
    ) {
      await document.exitFullscreen().catch(
        () => undefined,
      );
    }

    setPreviewOpen(false);
    setPreviewDeadline(null);
    setPreviewAnswers({});
    setPreviewFinished(false);
  }

  function exportCsv() {
    if (
      !connected ||
      blocked ||
      !permissions.reports ||
      !assessments.length
    ) {
      return;
    }

    const headers = [
      "Assessment ID",
      "Title",
      "Domain",
      "Module",
      "Type",
      "Week",
      "Plans",
      "Questions",
      "Duration Minutes",
      "Passing Marks",
      "Status",
      "Start UTC",
      "Deadline UTC",
      "Assigned",
      "Submitted",
      "Passed",
      "Failed",
      "Violations",
      "Dashboard Published",
    ];

    const rows = assessments.map((item) => [
      item.id,
      item.title,
      item.domain,
      item.module,
      item.type,
      item.week,
      item.planCodes.join("; "),
      item.questionCount,
      item.durationMinutes,
      item.passingMarks,
      item.status,
      item.startAt,
      item.deadline,
      item.assignedCount,
      item.submittedCount,
      item.passedCount,
      item.failedCount,
      item.violationCount,
      item.dashboardPublished,
    ]);

    const csv = [headers, ...rows]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n");

    const blob = new Blob(
      ["\uFEFF", csv],
      { type: "text/csv;charset=utf-8" },
    );

    const url = URL.createObjectURL(blob);

    const anchor = document.createElement("a");

    anchor.href = url;
    anchor.download =
      `cybernet-assessments-page-${page}.csv`;

    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    window.setTimeout(
      () => URL.revokeObjectURL(url),
      1000,
    );
  }

  if (blocked) {
    return (
      <main className="min-h-screen bg-slate-50 p-6">
        <section className="mx-auto mt-20 max-w-lg rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <LockKeyhole size={28} />
          </div>

          <h1 className="mt-5 text-2xl font-black text-slate-950">
            Assessment access restricted
          </h1>

          <p className="mt-3 text-sm leading-6 text-slate-600">
            {notice?.message ??
              "Main Admin authorization is required."}
          </p>

          <button
            type="button"
            onClick={() => window.location.reload()}
            className={`${primaryButton} mt-6`}
          >
            <RefreshCw size={16} />
            Retry access
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f3f6fc] px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1600px] space-y-6">
        <section className="relative overflow-hidden rounded-[28px] border border-blue-100 bg-white p-6 shadow-sm sm:p-8">
          <div className="pointer-events-none absolute -right-20 -top-28 h-80 w-80 rounded-full bg-blue-100 blur-3xl" />

          <div className="relative flex flex-col gap-6 xl:flex-row xl:items-end xl:justify-between">
            <div className="max-w-3xl">
              <div className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-blue-700">
                <GraduationCap size={15} />
                CyberNet Student Operations
              </div>

              <h1 className="mt-4 text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
                Assessment Management
              </h1>

              <p className="mt-3 text-sm leading-6 text-slate-600">
                Create domain-specific MCQ assessments,
                manage internship plan eligibility and
                publish scheduled assessments to eligible
                student dashboards.
              </p>

              <div className="mt-5 flex flex-wrap gap-2">
                <span
                  className={`inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs font-bold ${
                    connected
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-amber-50 text-amber-700"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      connected
                        ? "bg-emerald-500"
                        : "bg-amber-500"
                    }`}
                  />

                  {connected
                    ? "Assessment API connected"
                    : loading
                      ? "Connecting"
                      : "API unavailable"}
                </span>

                <span className="rounded-full bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">
                  {domainsLoading
                    ? "Loading domains"
                    : `${domains.length} configured domains`}
                </span>

                <span className="rounded-full bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">
                  IST · Asia/Kolkata
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={loading || saving}
                onClick={() => {
                  void loadDomains();
                  void loadAssessments();
                }}
                className={secondaryButton}
              >
                <RefreshCw
                  size={16}
                  className={
                    loading ? "animate-spin" : ""
                  }
                />
                Refresh
              </button>

              <button
                type="button"
                disabled={
                  !connected ||
                  !permissions.reports ||
                  !assessments.length
                }
                onClick={exportCsv}
                className={secondaryButton}
              >
                <ArrowDownToLine size={16} />
                Export page
              </button>

              <button
                type="button"
                onClick={openCreate}
                disabled={!canCreate || saving}
                className={primaryButton}
              >
                <Plus size={18} />
                Create assessment
              </button>
            </div>
          </div>
        </section>

        {notice && (
          <section
            role="status"
            className={`flex items-start gap-3 rounded-2xl border p-4 text-sm ${
              notice.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : notice.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-blue-200 bg-blue-50 text-blue-800"
            }`}
          >
            {notice.type === "success" ? (
              <CheckCircle2
                size={19}
                className="shrink-0"
              />
            ) : (
              <AlertCircle
                size={19}
                className="shrink-0"
              />
            )}

            <p className="flex-1">{notice.message}</p>

            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setNotice(null)}
            >
              <X size={17} />
            </button>
          </section>
        )}

        {domainError && (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-bold">
              Main Admin domain configuration unavailable
            </p>

            <p className="mt-1 leading-6">
              {domainError}
            </p>

            <button
              type="button"
              onClick={() => void loadDomains()}
              className={`${secondaryButton} mt-3`}
            >
              Retry domains
            </button>
          </section>
        )}

        {connected && !canManage && (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Assessment management is disabled until the
            backend confirms the required Main Admin
            permissions.
          </section>
        )}

        {connected && !capabilities.mcq && (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            The current assessment API has not advertised
            MCQ support. Creation is disabled to prevent
            incompatible assessment records.
          </section>
        )}

        {connected &&
          capabilities.mcq &&
          !publicationSupported(capabilities) && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              MCQ drafts can be prepared, but secure
              student dashboard publication remains
              disabled until all required backend
              capabilities are enabled.
            </section>
          )}

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Matching assessments"
            value={
              loading
                ? "—"
                : directory?.total ?? "—"
            }
            description="Total returned by the assessment API"
            icon={<ClipboardCheck size={21} />}
          />

          <StatCard
            label="Published"
            value={
              loading || !directory
                ? "—"
                : statistics.published
            }
            description="Published records on this page"
            icon={<Unlock size={21} />}
          />

          <StatCard
            label="Drafts and locked"
            value={
              loading || !directory
                ? "—"
                : statistics.drafts +
                  statistics.locked
            }
            description="Restricted records on this page"
            icon={<LockKeyhole size={21} />}
          />

          <StatCard
            label="Submissions"
            value={
              loading || !directory
                ? "—"
                : formatCount(
                    statistics.submissions,
                  )
            }
            description="Recorded submissions on this page"
            icon={<Activity size={21} />}
          />
        </section>

        <section className="grid gap-4 lg:grid-cols-3">
          {PLANS.map((plan) => (
            <article
              key={plan.code}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-blue-700">
                  {plan.label} internship
                </span>

                <GraduationCap
                  size={21}
                  className="text-blue-600"
                />
              </div>

              <p className="mt-4 text-3xl font-black text-slate-950">
                ₹{plan.price.toLocaleString("en-IN")}
              </p>

              <p className="mt-2 text-sm font-semibold text-slate-600">
                {plan.days} days
              </p>

              <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
                <p>Weekly Saturday assessments</p>
                <p>30 MCQs per assessment</p>
                <p>15-minute attempt duration</p>
                <p>
                  Final assessment eligibility determined
                  by the backend
                </p>
              </div>
            </article>
          ))}
        </section>

        <section className="rounded-[26px] border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
            <div>
              <div className="flex items-center gap-2 text-blue-700">
                <BookOpen size={18} />

                <span className="text-[10px] font-black uppercase tracking-widest">
                  Assessment library
                </span>
              </div>

              <h2 className="mt-2 text-xl font-black text-slate-950">
                Domain-wise assessments
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                Manage weekly and final assessment records.
              </p>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <div className="relative">
                <Search
                  size={16}
                  className="absolute left-3 top-3.5 text-slate-400"
                />

                <input
                  aria-label="Search assessments"
                  value={search}
                  maxLength={120}
                  onChange={(event) =>
                    setSearch(event.target.value)
                  }
                  placeholder="Search assessments"
                  className={`${inputClass} pl-10`}
                />
              </div>

              <select
                aria-label="Filter by domain"
                value={domainFilter}
                onChange={(event) => {
                  setDomainFilter(event.target.value);
                  setPage(1);
                }}
                className={inputClass}
              >
                <option value="all">
                  All domains
                </option>

                {domains.map((domain) => (
                  <option
                    key={domain}
                    value={domain}
                  >
                    {domain}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by plan"
                value={planFilter}
                onChange={(event) => {
                  setPlanFilter(event.target.value);
                  setPage(1);
                }}
                className={inputClass}
              >
                <option value="all">All plans</option>

                {PLANS.map((plan) => (
                  <option
                    key={plan.code}
                    value={plan.code}
                  >
                    {plan.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value);
                  setPage(1);
                }}
                className={inputClass}
              >
                <option value="all">
                  All statuses
                </option>
                <option value="draft">Draft</option>
                <option value="locked">Locked</option>
                <option value="published">
                  Published
                </option>
                <option value="archived">
                  Archived
                </option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="mt-6 grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {[1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="h-72 animate-pulse rounded-2xl bg-slate-100"
                />
              ))}
            </div>
          ) : assessments.length ? (
            <div className="mt-6 grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {assessments.map((item) => (
                <article
                  key={item.id}
                  className="rounded-2xl border border-slate-200 p-5 transition hover:border-blue-200 hover:shadow-md"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700">
                      {item.domain}
                    </span>

                    <StatusBadge
                      status={item.status}
                    />
                  </div>

                  <h3 className="mt-4 text-lg font-black text-slate-950">
                    {item.title}
                  </h3>

                  <p className="mt-1 text-xs text-slate-500">
                    {item.module} ·{" "}
                    {item.kind === "final"
                      ? "Final assessment"
                      : `Week ${item.week}`}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-semibold uppercase text-slate-600">
                      {item.type}
                    </span>

                    {item.planCodes.map((code) => (
                      <span
                        key={code}
                        className="rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700"
                      >
                        {
                          PLANS.find(
                            (plan) =>
                              plan.code === code,
                          )?.label
                        }
                      </span>
                    ))}
                  </div>

                  <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3">
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        Questions
                      </p>

                      <p className="mt-1 font-black text-slate-900">
                        {formatCount(
                          item.questionCount,
                        )}
                      </p>
                    </div>

                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        Minutes
                      </p>

                      <p className="mt-1 font-black text-slate-900">
                        {formatCount(
                          item.durationMinutes,
                        )}
                      </p>
                    </div>

                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        Submitted
                      </p>

                      <p className="mt-1 font-black text-slate-900">
                        {formatCount(
                          item.submittedCount,
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 text-xs text-slate-600">
                    <div className="flex items-center gap-2">
                      <CalendarClock
                        size={15}
                        className="shrink-0"
                      />
                      Starts: {formatDate(item.startAt)}
                    </div>

                    <div className="flex items-center gap-2">
                      <Clock3
                        size={15}
                        className="shrink-0"
                      />
                      Ends: {formatDate(item.deadline)}
                    </div>

                    <div className="flex items-center gap-2">
                      <Monitor
                        size={15}
                        className="shrink-0"
                      />

                      {item.dashboardPublished === true
                        ? "Dashboard publication confirmed"
                        : item.dashboardPublished === false
                          ? "Not published to dashboard"
                          : "Dashboard publication unconfirmed"}
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                    <button
                      type="button"
                      onClick={() =>
                        setSelected(item)
                      }
                      className={secondaryButton}
                    >
                      Details
                    </button>

                    {item.type === "mcq" &&
                      item.status === "draft" && (
                        <button
                          type="button"
                          disabled={
                            !canManage || saving
                          }
                          onClick={() =>
                            openEdit(item)
                          }
                          className={secondaryButton}
                        >
                          <Pencil size={14} />
                          Edit
                        </button>
                      )}

                    {item.type === "mcq" &&
                      (item.status === "draft" ||
                        item.status === "locked") && (
                        <button
                          type="button"
                          disabled={
                            !canPublish || saving
                          }
                          onClick={() =>
                            void changeStatus(
                              item,
                              "published",
                            )
                          }
                          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-50 px-3 text-xs font-bold text-emerald-700 disabled:opacity-40"
                        >
                          <Unlock size={15} />
                          Publish
                        </button>
                      )}

                    {item.type === "mcq" &&
                      item.status === "published" && (
                        <button
                          type="button"
                          disabled={
                            !canManage || saving
                          }
                          onClick={() =>
                            void changeStatus(
                              item,
                              "locked",
                            )
                          }
                          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-amber-50 px-3 text-xs font-bold text-amber-700 disabled:opacity-40"
                        >
                          <LockKeyhole size={15} />
                          Lock
                        </button>
                      )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="py-16 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                <ClipboardCheck size={28} />
              </div>

              <h3 className="mt-4 text-lg font-black text-slate-950">
                {connected
                  ? "No assessments found"
                  : "Assessment directory unavailable"}
              </h3>

              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">
                {connected
                  ? "Create a domain-specific assessment or adjust the current filters."
                  : "Refresh the directory after checking the protected assessment API."}
              </p>

              <button
                type="button"
                disabled={!canCreate}
                onClick={openCreate}
                className={`${primaryButton} mt-5`}
              >
                <Plus size={16} />
                Create assessment
              </button>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <p className="text-xs text-slate-500">
              {assessments.length} records on this page
              {" · "}
              {directory?.total ?? "—"} matching records
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() =>
                  setPage((current) =>
                    Math.max(1, current - 1),
                  )
                }
                className={secondaryButton}
              >
                <ChevronLeft size={16} />
                Previous
              </button>

              <span className="text-xs font-bold text-slate-600">
                {page} / {directory?.totalPages ?? 1}
              </span>

              <button
                type="button"
                disabled={
                  loading ||
                  !directory ||
                  page >= directory.totalPages
                }
                onClick={() =>
                  setPage((current) => current + 1)
                }
                className={secondaryButton}
              >
                Next
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <ShieldCheck
              size={21}
              className="text-blue-600"
            />

            <h2 className="font-black text-slate-950">
              Secure assessment integration
            </h2>
          </div>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            Capability status is reported by the backend.
            Browser monitoring reduces cheating opportunities
            but cannot guarantee complete prevention.
          </p>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {(
              [
                ["MCQ engine", capabilities.mcq],
                [
                  "Server-controlled timer",
                  capabilities.serverTimer,
                ],
                [
                  "Automatic submission",
                  capabilities.automaticSubmission,
                ],
                [
                  "Student dashboard integration",
                  capabilities.studentDashboard,
                ],
                [
                  "Fullscreen monitoring",
                  capabilities.fullscreen,
                ],
                [
                  "Question randomization",
                  capabilities.randomizedQuestions,
                ],
                [
                  "Answer randomization",
                  capabilities.randomizedOptions,
                ],
                [
                  "Server-side scoring",
                  capabilities.secureScoring,
                ],
                [
                  "Single-attempt enforcement",
                  capabilities.singleAttempt,
                ],
              ] as const
            ).map(([label, enabled]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3"
              >
                <span className="text-xs font-semibold text-slate-700">
                  {label}
                </span>

                <span
                  className={`text-xs font-bold ${
                    enabled
                      ? "text-emerald-700"
                      : "text-amber-700"
                  }`}
                >
                  {enabled
                    ? "Enabled"
                    : "Unconfirmed"}
                </span>
              </div>
            ))}
          </div>

          <p className="mt-4 text-xs text-slate-500">
            Last server update:{" "}
            {formatDate(directory?.generatedAt ?? "")}
          </p>
        </section>
      </div>

      {editorOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 p-3 backdrop-blur-sm sm:p-6">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="assessment-editor-title"
            className="mx-auto my-3 max-w-6xl overflow-hidden rounded-3xl bg-white shadow-2xl"
          >
            <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 sm:px-7">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-blue-700">
                  MCQ assessment builder
                </p>

                <h2
                  id="assessment-editor-title"
                  className="mt-1 text-xl font-black text-slate-950"
                >
                  {editingId
                    ? "Edit assessment"
                    : "Create assessment"}
                </h2>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={closeEditor}
                aria-label="Close editor"
                className={secondaryButton}
              >
                <X size={19} />
              </button>
            </header>

            <form
              onSubmit={saveAssessment}
              className="space-y-7 p-5 sm:p-7"
            >
              <fieldset
                disabled={saving || !canManage}
                className="space-y-7"
              >
                <section>
                  <h3 className="mb-4 text-sm font-black text-slate-950">
                    Assessment information
                  </h3>

                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Assessment title">
                      <input
                        value={form.title}
                        onChange={(event) =>
                          updateForm(
                            "title",
                            event.target.value,
                          )
                        }
                        required
                        minLength={5}
                        maxLength={160}
                        className={inputClass}
                        placeholder="Week 01 – Full Stack Development"
                      />
                    </Field>

                    <Field label="Main Admin internship domain">
                      <select
                        value={form.domain}
                        onChange={(event) =>
                          updateForm(
                            "domain",
                            event.target.value,
                          )
                        }
                        required
                        className={inputClass}
                      >
                        <option value="">
                          Select domain
                        </option>

                        {domains.map((domain) => (
                          <option
                            key={domain}
                            value={domain}
                          >
                            {domain}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Learning module">
                      <input
                        value={form.module}
                        onChange={(event) =>
                          updateForm(
                            "module",
                            event.target.value,
                          )
                        }
                        required
                        maxLength={120}
                        className={inputClass}
                        placeholder="JavaScript Fundamentals"
                      />
                    </Field>

                    <Field label="Assessment category">
                      <select
                        value={form.kind}
                        onChange={(event) =>
                          updateForm(
                            "kind",
                            event.target.value as AssessmentKind,
                          )
                        }
                        className={inputClass}
                      >
                        <option value="weekly">
                          Weekly Saturday assessment
                        </option>

                        <option value="final">
                          Final internship assessment
                        </option>
                      </select>
                    </Field>

                    {form.kind === "weekly" && (
                      <Field
                        label="Internship assessment week"
                        hint={`Selected plans support week numbers up to ${maximumWeek}. Actual student eligibility is checked by the backend.`}
                      >
                        <input
                          type="number"
                          min={1}
                          max={maximumWeek}
                          step={1}
                          required
                          value={form.week}
                          onChange={(event) =>
                            updateForm(
                              "week",
                              event.target.value,
                            )
                          }
                          className={inputClass}
                        />
                      </Field>
                    )}
                  </div>
                </section>

                <section>
                  <h3 className="mb-4 text-sm font-black text-slate-950">
                    Eligible internship plans
                  </h3>

                  <div className="grid gap-3 md:grid-cols-3">
                    {PLANS.map((plan) => {
                      const checked =
                        form.planCodes.includes(
                          plan.code,
                        );

                      return (
                        <label
                          key={plan.code}
                          className={`cursor-pointer rounded-2xl border p-4 transition ${
                            checked
                              ? "border-blue-500 bg-blue-50"
                              : "border-slate-200 bg-white"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-black text-slate-900">
                              {plan.label}
                            </span>

                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                togglePlan(plan.code)
                              }
                              className="h-4 w-4 accent-blue-600"
                            />
                          </div>

                          <p className="mt-2 text-lg font-black text-blue-700">
                            ₹
                            {plan.price.toLocaleString(
                              "en-IN",
                            )}
                          </p>

                          <p className="mt-1 text-xs text-slate-600">
                            {plan.days} internship days
                          </p>
                        </label>
                      );
                    })}
                  </div>
                </section>

                <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl bg-blue-50 p-4">
                    <ClipboardCheck
                      size={20}
                      className="text-blue-700"
                    />

                    <p className="mt-2 text-xl font-black text-slate-950">
                      30 MCQs
                    </p>

                    <p className="text-xs text-slate-600">
                      Fixed question count
                    </p>
                  </div>

                  <div className="rounded-xl bg-blue-50 p-4">
                    <Clock3
                      size={20}
                      className="text-blue-700"
                    />

                    <p className="mt-2 text-xl font-black text-slate-950">
                      15 minutes
                    </p>

                    <p className="text-xs text-slate-600">
                      Required server deadline
                    </p>
                  </div>

                  <div className="rounded-xl bg-blue-50 p-4">
                    <Monitor
                      size={20}
                      className="text-blue-700"
                    />

                    <p className="mt-2 text-xl font-black text-slate-950">
                      Fullscreen
                    </p>

                    <p className="text-xs text-slate-600">
                      Student exam requirement
                    </p>
                  </div>

                  <div className="rounded-xl bg-blue-50 p-4">
                    <ShieldCheck
                      size={20}
                      className="text-blue-700"
                    />

                    <p className="mt-2 text-xl font-black text-slate-950">
                      1 attempt
                    </p>

                    <p className="text-xs text-slate-600">
                      Server-enforced attempt policy
                    </p>
                  </div>
                </section>

                <section>
                  <Field
                    label="Covered learning topics"
                    hint="Enter one taught topic per line. Each MCQ must belong to one of these topics."
                  >
                    <textarea
                      value={form.topicsText}
                      onChange={(event) =>
                        updateForm(
                          "topicsText",
                          event.target.value,
                        )
                      }
                      rows={4}
                      required
                      maxLength={5000}
                      className={textareaClass}
                      placeholder={
                        "HTML Fundamentals\nCSS Layout\nJavaScript Variables\nFunctions"
                      }
                    />
                  </Field>
                </section>

                <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-black text-slate-950">
                        Question bank
                      </h3>

                      <p className="mt-1 text-xs text-slate-500">
                        {completedQuestions} of 30
                        questions complete
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={
                        completedQuestions !==
                        QUESTION_COUNT
                      }
                      onClick={() =>
                        void openPreview()
                      }
                      className={secondaryButton}
                    >
                      <Monitor size={16} />
                      Student preview
                    </button>
                  </div>

                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all"
                      style={{
                        width: `${
                          (completedQuestions /
                            QUESTION_COUNT) *
                          100
                        }%`,
                      }}
                    />
                  </div>

                  <div className="mt-5 grid grid-cols-5 gap-2 sm:grid-cols-10">
                    {form.questions.map(
                      (question, index) => (
                        <button
                          key={index}
                          type="button"
                          aria-label={`Question ${index + 1}`}
                          aria-pressed={
                            index === questionIndex
                          }
                          onClick={() =>
                            setQuestionIndex(index)
                          }
                          className={`h-10 rounded-lg text-xs font-black transition ${
                            index === questionIndex
                              ? "bg-blue-600 text-white"
                              : questionComplete(
                                    question,
                                  )
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {index + 1}
                        </button>
                      ),
                    )}
                  </div>

                  {currentQuestion && (
                    <div className="mt-6 space-y-5 rounded-2xl border border-blue-100 bg-blue-50/30 p-4 sm:p-5">
                      <div className="flex items-center justify-between">
                        <h4 className="font-black text-slate-950">
                          Question {questionIndex + 1}{" "}
                          / 30
                        </h4>

                        <span className="text-xs font-bold text-blue-700">
                          1 mark
                        </span>
                      </div>

                      <Field label="Covered topic">
                        <select
                          value={
                            currentQuestion.topic
                          }
                          onChange={(event) =>
                            updateQuestion(
                              questionIndex,
                              {
                                topic:
                                  event.target.value,
                              },
                            )
                          }
                          className={inputClass}
                        >
                          <option value="">
                            Select topic
                          </option>

                          {topics.map((topic) => (
                            <option
                              key={topic}
                              value={topic}
                            >
                              {topic}
                            </option>
                          ))}
                        </select>
                      </Field>

                      <Field label="Question text">
                        <textarea
                          value={
                            currentQuestion.question
                          }
                          onChange={(event) =>
                            updateQuestion(
                              questionIndex,
                              {
                                question:
                                  event.target.value,
                              },
                            )
                          }
                          rows={4}
                          maxLength={2000}
                          className={textareaClass}
                          placeholder="Enter the MCQ question..."
                        />
                      </Field>

                      <div className="space-y-3">
                        <p className="text-xs font-black text-slate-700">
                          Answer options
                        </p>

                        {currentQuestion.options.map(
                          (option, optionIndex) => {
                            const correct =
                              currentQuestion.correctOptionIndex ===
                              optionIndex;

                            return (
                              <div
                                key={optionIndex}
                                className={`flex items-center gap-3 rounded-xl border p-3 ${
                                  correct
                                    ? "border-emerald-300 bg-emerald-50"
                                    : "border-slate-200 bg-white"
                                }`}
                              >
                                <input
                                  type="radio"
                                  name={`correct-answer-${questionIndex}`}
                                  aria-label={`Mark option ${String.fromCharCode(65 + optionIndex)} as correct`}
                                  checked={correct}
                                  onChange={() =>
                                    updateQuestion(
                                      questionIndex,
                                      {
                                        correctOptionIndex:
                                          optionIndex,
                                      },
                                    )
                                  }
                                  className="h-4 w-4 shrink-0 accent-emerald-600"
                                />

                                <span className="text-sm font-black text-slate-700">
                                  {String.fromCharCode(
                                    65 + optionIndex,
                                  )}
                                </span>

                                <input
                                  aria-label={`Option ${String.fromCharCode(65 + optionIndex)}`}
                                  value={option}
                                  onChange={(event) =>
                                    updateOption(
                                      questionIndex,
                                      optionIndex,
                                      event.target
                                        .value,
                                    )
                                  }
                                  maxLength={500}
                                  className={
                                    inputClass
                                  }
                                  placeholder={`Enter option ${String.fromCharCode(65 + optionIndex)}`}
                                />
                              </div>
                            );
                          },
                        )}
                      </div>

                      <p className="text-xs leading-5 text-slate-500">
                        Select exactly one correct answer.
                        Correct answers must remain
                        restricted to authorized admin
                        APIs and server-side scoring.
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          disabled={
                            questionIndex === 0
                          }
                          onClick={() =>
                            setQuestionIndex(
                              (current) =>
                                Math.max(
                                  0,
                                  current - 1,
                                ),
                            )
                          }
                          className={secondaryButton}
                        >
                          <ChevronLeft size={16} />
                          Previous
                        </button>

                        <button
                          type="button"
                          disabled={
                            questionIndex ===
                            QUESTION_COUNT - 1
                          }
                          onClick={() =>
                            setQuestionIndex(
                              (current) =>
                                Math.min(
                                  QUESTION_COUNT - 1,
                                  current + 1,
                                ),
                            )
                          }
                          className={primaryButton}
                        >
                          Next question
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                <section>
                  <h3 className="mb-4 text-sm font-black text-slate-950">
                    Schedule and result configuration
                  </h3>

                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Assessment starts (IST)">
                      <input
                        type="datetime-local"
                        value={form.startAt}
                        onChange={(event) =>
                          updateForm(
                            "startAt",
                            event.target.value,
                          )
                        }
                        className={inputClass}
                      />
                    </Field>

                    <Field label="Assessment closes (IST)">
                      <input
                        type="datetime-local"
                        value={form.deadline}
                        onChange={(event) =>
                          updateForm(
                            "deadline",
                            event.target.value,
                          )
                        }
                        className={inputClass}
                      />
                    </Field>

                    <Field label="Total marks">
                      <input
                        value={QUESTION_COUNT}
                        readOnly
                        className={`${inputClass} bg-slate-50`}
                      />
                    </Field>

                    <Field label="Passing marks">
                      <input
                        type="number"
                        min={1}
                        max={QUESTION_COUNT}
                        step={1}
                        required
                        value={form.passingMarks}
                        onChange={(event) =>
                          updateForm(
                            "passingMarks",
                            event.target.value,
                          )
                        }
                        className={inputClass}
                      />
                    </Field>

                    <Field label="Assessment duration">
                      <input
                        value="15 minutes / 900 seconds"
                        readOnly
                        className={`${inputClass} bg-slate-50`}
                      />
                    </Field>

                    <Field label="Initial publication status">
                      <select
                        value={form.status}
                        onChange={(event) =>
                          updateForm(
                            "status",
                            event.target.value as AssessmentForm["status"],
                          )
                        }
                        className={inputClass}
                      >
                        <option value="draft">
                          Draft — hidden from students
                        </option>

                        <option value="locked">
                          Locked — access disabled
                        </option>

                        <option
                          value="published"
                          disabled={!canPublish}
                        >
                          Published — eligible students
                        </option>
                      </select>
                    </Field>
                  </div>

                  <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm leading-6 text-blue-900">
                    Weekly assessments start on Saturday.
                    Every student attempt requires a
                    server-issued deadline of at most
                    15 minutes, subject to the assessment
                    closing time.
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 p-5">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      size={20}
                      className="text-blue-600"
                    />

                    <h3 className="text-sm font-black text-slate-950">
                      Required student examination policy
                    </h3>
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {[
                      "Server-controlled attempt deadline",
                      "Automatic submission on timeout",
                      "Fullscreen exit monitoring",
                      "Tab switching and focus monitoring",
                      "Question and option randomization",
                      "Single authorized attempt",
                      "Resume without resetting deadline",
                      "Clipboard restriction",
                      "Context menu restriction",
                      "Server-side answer validation",
                      "Verified internship eligibility",
                      "Main Admin controlled permissions",
                    ].map((label) => (
                      <div
                        key={label}
                        className="flex items-center gap-2 rounded-lg bg-slate-50 p-3"
                      >
                        <CheckCircle2
                          size={16}
                          className="shrink-0 text-blue-600"
                        />

                        <span className="text-xs font-semibold text-slate-700">
                          {label}
                        </span>
                      </div>
                    ))}
                  </div>

                  <p className="mt-4 text-xs leading-5 text-slate-500">
                    These settings define the requested
                    examination policy. Enforcement must
                    occur in the student application and
                    protected backend.
                  </p>
                </section>
              </fieldset>

              {notice?.type === "error" && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
                >
                  {notice.message}
                </div>
              )}

              <footer className="flex flex-col-reverse gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs font-semibold text-slate-500">
                  {completedQuestions}/30 questions
                  complete
                </p>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={closeEditor}
                    className={secondaryButton}
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={
                      saving ||
                      !canCreate ||
                      completedQuestions !==
                        QUESTION_COUNT
                    }
                    className={primaryButton}
                  >
                    {saving ? (
                      <RefreshCw
                        size={16}
                        className="animate-spin"
                      />
                    ) : (
                      <CheckCircle2 size={16} />
                    )}

                    {saving
                      ? "Saving assessment..."
                      : editingId
                        ? "Save assessment"
                        : form.status === "published"
                          ? "Create and publish"
                          : "Create assessment"}
                  </button>
                </div>
              </footer>
            </form>
          </section>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="assessment-details-title"
            className="mx-auto my-6 max-w-3xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
          >
            <header className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-blue-700">
                  Assessment details
                </p>

                <h2
                  id="assessment-details-title"
                  className="mt-2 text-2xl font-black text-slate-950"
                >
                  {selected.title}
                </h2>

                <p className="mt-1 text-sm text-slate-500">
                  {selected.domain} · {selected.module}
                </p>
              </div>

              <button
                type="button"
                aria-label="Close details"
                onClick={() => setSelected(null)}
                className={secondaryButton}
              >
                <X size={18} />
              </button>
            </header>

            <div className="mt-5 flex flex-wrap gap-2">
              <StatusBadge status={selected.status} />

              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold uppercase text-slate-600">
                {selected.type}
              </span>

              <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">
                {selected.kind === "final"
                  ? "Final assessment"
                  : `Week ${selected.week}`}
              </span>
            </div>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              {[
                [
                  "Questions",
                  formatCount(
                    selected.questionCount,
                  ),
                ],
                [
                  "Duration",
                  selected.durationMinutes === null
                    ? "—"
                    : `${selected.durationMinutes} min`,
                ],
                [
                  "Passing marks",
                  formatCount(selected.passingMarks),
                ],
                [
                  "Assigned",
                  formatCount(selected.assignedCount),
                ],
                [
                  "Submitted",
                  formatCount(selected.submittedCount),
                ],
                [
                  "Active attempts",
                  formatCount(
                    selected.activeAttemptCount,
                  ),
                ],
                [
                  "Passed",
                  formatCount(selected.passedCount),
                ],
                [
                  "Failed",
                  formatCount(selected.failedCount),
                ],
                [
                  "Recorded violations",
                  formatCount(
                    selected.violationCount,
                  ),
                ],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="rounded-xl bg-slate-50 p-4"
                >
                  <p className="text-xs font-semibold text-slate-500">
                    {label}
                  </p>

                  <p className="mt-2 text-xl font-black text-slate-950">
                    {value}
                  </p>
                </div>
              ))}
            </div>

            <section className="mt-6">
              <h3 className="text-sm font-black text-slate-950">
                Eligible plans
              </h3>

              <div className="mt-3 flex flex-wrap gap-2">
                {selected.planCodes.length ? (
                  selected.planCodes.map((code) => (
                    <span
                      key={code}
                      className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700"
                    >
                      {
                        PLANS.find(
                          (plan) => plan.code === code,
                        )?.label
                      }
                    </span>
                  ))
                ) : (
                  <p className="text-sm text-slate-500">
                    Plan eligibility not reported.
                  </p>
                )}
              </div>
            </section>

            <section className="mt-6">
              <h3 className="text-sm font-black text-slate-950">
                Covered topics
              </h3>

              <div className="mt-3 flex flex-wrap gap-2">
                {selected.topics.map((topic) => (
                  <span
                    key={topic}
                    className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700"
                  >
                    {topic}
                  </span>
                ))}
              </div>
            </section>

            <section className="mt-6 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-bold text-slate-500">
                  Starts (IST)
                </p>

                <p className="mt-2 text-sm font-semibold text-slate-900">
                  {formatDate(selected.startAt)}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-bold text-slate-500">
                  Closes (IST)
                </p>

                <p className="mt-2 text-sm font-semibold text-slate-900">
                  {formatDate(selected.deadline)}
                </p>
              </div>
            </section>

            <div className="mt-6 rounded-xl bg-blue-50 p-4 text-sm text-blue-900">
              Student dashboard:{" "}
              {selected.dashboardPublished === true
                ? "Publication confirmed by API"
                : selected.dashboardPublished === false
                  ? "Not published"
                  : "Publication not confirmed"}
            </div>

            <footer className="mt-6 flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-5">
              {selected.type === "mcq" &&
                selected.status !== "archived" &&
                selected.status !== "unknown" && (
                  <button
                    type="button"
                    disabled={
                      saving ||
                      !canManage ||
                      selected.activeAttemptCount !== 0
                    }
                    onClick={() =>
                      void changeStatus(
                        selected,
                        "archived",
                      )
                    }
                    className="inline-flex min-h-10 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-4 text-sm font-bold text-rose-700 disabled:opacity-40"
                  >
                    Archive assessment
                  </button>
                )}

              <button
                type="button"
                onClick={() => setSelected(null)}
                className={primaryButton}
              >
                Close
              </button>
            </footer>
          </section>
        </div>
      )}

      {previewOpen && (
        <div
          ref={previewRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="preview-title"
          className="fixed inset-0 z-[70] overflow-y-auto bg-slate-50"
        >
          <header className="sticky top-0 z-10 border-b border-slate-200 bg-white px-4 py-4 shadow-sm sm:px-8">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-blue-700">
                  CyberNet · Admin preview
                </p>

                <h2
                  id="preview-title"
                  className="mt-1 text-lg font-black text-slate-950"
                >
                  {form.title || "MCQ assessment"}
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  Preview only — no student attempt or
                  result is created.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  className={`flex items-center gap-2 rounded-xl px-4 py-3 font-black tabular-nums ${
                    previewRemaining <= 60
                      ? "bg-rose-50 text-rose-700"
                      : "bg-blue-50 text-blue-700"
                  }`}
                >
                  <Clock3 size={18} />

                  {String(
                    Math.floor(
                      previewRemaining / 60,
                    ),
                  ).padStart(2, "0")}
                  :
                  {String(
                    previewRemaining % 60,
                  ).padStart(2, "0")}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void enterPreviewFullscreen()
                  }
                  className={secondaryButton}
                >
                  <Monitor size={16} />
                  Fullscreen
                </button>

                <button
                  type="button"
                  onClick={() => void closePreview()}
                  className={secondaryButton}
                >
                  <X size={16} />
                  Exit preview
                </button>
              </div>
            </div>
          </header>

          {previewFinished ? (
            <div className="mx-auto mt-16 max-w-lg rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <CheckCircle2
                size={48}
                className="mx-auto text-emerald-600"
              />

              <h3 className="mt-5 text-2xl font-black text-slate-950">
                Preview completed
              </h3>

              <p className="mt-3 text-sm text-slate-600">
                Answered{" "}
                {Object.keys(previewAnswers).length} of
                30 questions.
              </p>

              <p className="mt-2 text-xs leading-6 text-slate-500">
                This is a local demonstration. No
                assessment submission, score or student
                record has been stored.
              </p>

              <button
                type="button"
                onClick={() => void closePreview()}
                className={`${primaryButton} mt-6`}
              >
                Return to assessment builder
              </button>
            </div>
          ) : (
            <div className="mx-auto grid max-w-7xl gap-6 p-4 sm:p-8 lg:grid-cols-[minmax(0,1fr)_300px]">
              <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-widest text-blue-700">
                    Question {previewIndex + 1} of 30
                  </span>

                  <span className="text-xs font-bold text-slate-500">
                    1 mark
                  </span>
                </div>

                <h3 className="mt-6 whitespace-pre-wrap break-words text-xl font-bold leading-8 text-slate-950">
                  {
                    form.questions[previewIndex]
                      ?.question
                  }
                </h3>

                <div className="mt-7 space-y-3">
                  {form.questions[
                    previewIndex
                  ]?.options.map((option, index) => (
                    <button
                      key={index}
                      type="button"
                      aria-pressed={
                        previewAnswers[previewIndex] ===
                        index
                      }
                      disabled={previewRemaining === 0}
                      onClick={() =>
                        setPreviewAnswers(
                          (current) => ({
                            ...current,
                            [previewIndex]: index,
                          }),
                        )
                      }
                      className={`flex w-full items-center gap-4 rounded-2xl border p-4 text-left transition ${
                        previewAnswers[previewIndex] ===
                        index
                          ? "border-blue-500 bg-blue-50"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-black ${
                          previewAnswers[previewIndex] ===
                          index
                            ? "bg-blue-600 text-white"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {String.fromCharCode(
                          65 + index,
                        )}
                      </span>

                      <span className="whitespace-pre-wrap break-words text-sm font-medium text-slate-800">
                        {option}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="mt-7 flex flex-wrap justify-between gap-3 border-t border-slate-200 pt-5">
                  <button
                    type="button"
                    disabled={previewIndex === 0}
                    onClick={() =>
                      setPreviewIndex(
                        (current) =>
                          Math.max(0, current - 1),
                      )
                    }
                    className={secondaryButton}
                  >
                    <ChevronLeft size={16} />
                    Previous
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setPreviewAnswers(
                        (current) => {
                          const next = { ...current };

                          delete next[previewIndex];

                          return next;
                        },
                      )
                    }
                    className={secondaryButton}
                  >
                    Clear answer
                  </button>

                  <button
                    type="button"
                    disabled={
                      previewIndex ===
                      QUESTION_COUNT - 1
                    }
                    onClick={() =>
                      setPreviewIndex(
                        (current) =>
                          Math.min(
                            QUESTION_COUNT - 1,
                            current + 1,
                          ),
                      )
                    }
                    className={primaryButton}
                  >
                    Next
                    <ChevronRight size={16} />
                  </button>
                </div>
              </section>

              <aside className="h-fit rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="font-black text-slate-950">
                  Question navigator
                </h3>

                <p className="mt-2 text-xs text-slate-500">
                  {Object.keys(previewAnswers).length}
                  /30 answered
                </p>

                <div className="mt-5 grid grid-cols-5 gap-2">
                  {form.questions.map((_, index) => (
                    <button
                      key={index}
                      type="button"
                      onClick={() =>
                        setPreviewIndex(index)
                      }
                      className={`h-10 rounded-lg text-xs font-black ${
                        previewIndex === index
                          ? "bg-blue-600 text-white"
                          : previewAnswers[index] !==
                              undefined
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {index + 1}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        "Finish this local assessment preview?",
                      )
                    ) {
                      setPreviewFinished(true);
                    }
                  }}
                  className={`${primaryButton} mt-6 w-full`}
                >
                  <CheckCircle2 size={17} />
                  Finish preview
                </button>
              </aside>
            </div>
          )}
        </div>
      )}
    </main>
  );
}