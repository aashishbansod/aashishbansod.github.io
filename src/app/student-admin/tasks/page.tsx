"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock3,
  Code2,
  Eye,
  FileCode2,
  Filter,
  Layers3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  X,
} from "lucide-react";

type Difficulty = "Easy" | "Medium" | "Hard";
type TaskStatus = "Draft" | "Published" | "Archived";
type Tab = "overview" | "library" | "create" | "submissions";
type Language = "HTML" | "CSS" | "JavaScript";

type InternshipPlan = {
  code: string;
  label: string;
  durationDays: number;
  price: number;
};

type Task = {
  id: string;
  title: string;
  domain: string;
  topic: string;
  dayNumber: number;
  durationDays: number;
  difficulty: Difficulty;
  estimatedMinutes: number;
  points: number;
  status: TaskStatus;
  assignedStudents: number;
  submissions: number;
  approved: number;
  problemStatement: string;
  instructions: string;
  requirements: string[];
  starterHtml: string;
  starterCss: string;
  starterJs: string;
  expectedOutput: string;
  createdAt: string | null;
  updatedAt?: string | null;
  publishedAt?: string | null;
};

type Submission = {
  id: string;
  studentName: string;
  studentId: string;
  email: string;
  taskTitle: string;
  domain: string;
  status: string;
  submittedAt: string | null;
};

type Stats = {
  totalTasks: number;
  publishedTasks: number;
  draftTasks: number;
  assignedStudents: number;
  pendingReviews: number | null;
  approvedSubmissions: number | null;
};

type FormState = {
  title: string;
  domain: string;
  topic: string;
  dayNumber: string;
  durationDays: string;
  difficulty: Difficulty;
  estimatedMinutes: string;
  points: string;
  problemStatement: string;
  instructions: string;
  requirements: string;
  starterHtml: string;
  starterCss: string;
  starterJs: string;
  expectedOutput: string;
};

type ApiResponse = {
  success?: boolean;
  message?: string;
  code?: string;
  requestId?: string;
  data?: {
    tasks?: Task[];
    records?: Task[];
    submissions?: Submission[];
    stats?: Partial<Stats>;
    pagination?: {
      page?: number;
      limit?: number;
      total?: number;
      totalPages?: number;
    };
    capabilities?: {
      submissionReview?: boolean;
      submissionTrackingAvailable?: boolean;
      submissionMessage?: string;
    };
  };
};

const API_URL = "/api/student-admin/tasks";
const PAGE_SIZE = 12;
const MAX_SEARCH = 120;
const MAX_REQUIREMENTS = 40;
const MAX_STARTER_TOTAL = 90000;

const DOMAINS = [
  "MERN Stack Developer",
  "Java Full Stack Developer",
  "Frontend Developer",
  "Backend Developer",
  "Python Developer",
  "Data Analyst",
  "Software Developer",
] as const;

const PLANS: InternshipPlan[] = [
  {
    code: "ONE_MONTH",
    label: "1 Month",
    durationDays: 30,
    price: 499,
  },
  {
    code: "THREE_MONTHS",
    label: "3 Months",
    durationDays: 90,
    price: 999,
  },
  {
    code: "SIX_MONTHS",
    label: "6 Months",
    durationDays: 180,
    price: 1699,
  },
];

const STARTER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>My Task</title>
</head>
<body>
  <main class="container">
    <h1>Hello, CyberNet!</h1>
    <p>Start building your solution here.</p>
    <button id="actionButton">Click me</button>
  </main>
</body>
</html>`;

const STARTER_CSS = `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  font-family: Arial, sans-serif;
  background: #f1f5f9;
  color: #0f172a;
}

.container {
  max-width: 640px;
  margin: 60px auto;
  padding: 32px;
  background: white;
  border-radius: 18px;
  text-align: center;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
}

button {
  border: 0;
  border-radius: 10px;
  padding: 12px 18px;
  background: #2563eb;
  color: white;
  cursor: pointer;
}`;

const STARTER_JS = `document.getElementById("actionButton")?.addEventListener("click", () => {
  alert("Your JavaScript is working!");
});`;

const EMPTY_FORM: FormState = {
  title: "",
  domain: DOMAINS[0],
  topic: "",
  dayNumber: "1",
  durationDays: "30",
  difficulty: "Easy",
  estimatedMinutes: "60",
  points: "10",
  problemStatement: "",
  instructions: "",
  requirements: "",
  starterHtml: STARTER_HTML,
  starterCss: STARTER_CSS,
  starterJs: STARTER_JS,
  expectedOutput: "",
};

const EMPTY_STATS: Stats = {
  totalTasks: 0,
  publishedTasks: 0,
  draftTasks: 0,
  assignedStudents: 0,
  pendingReviews: null,
  approvedSubmissions: null,
};

const inputClass =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 disabled:cursor-not-allowed disabled:bg-slate-100";

const textareaClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm leading-6 text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10";

function safeText(value: unknown, fallback = "—", max = 500): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
  return cleaned || fallback;
}

function safeNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function safeDate(value: unknown): string | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeTask(task: Task): Task {
  return {
    ...task,
    id: safeText(task.id, "", 64),
    title: safeText(task.title, "Untitled task", 180),
    domain: safeText(task.domain, "—", 120),
    topic: safeText(task.topic, "—", 120),
    dayNumber: safeNumber(task.dayNumber),
    durationDays: safeNumber(task.durationDays),
    difficulty:
      task.difficulty === "Medium" || task.difficulty === "Hard"
        ? task.difficulty
        : "Easy",
    estimatedMinutes: safeNumber(task.estimatedMinutes),
    points: safeNumber(task.points),
    status:
      task.status === "Published" || task.status === "Archived"
        ? task.status
        : "Draft",
    assignedStudents: safeNumber(task.assignedStudents),
    submissions: safeNumber(task.submissions),
    approved: safeNumber(task.approved),
    problemStatement: safeText(task.problemStatement, "", 5000),
    instructions: safeText(task.instructions, "", 8000),
    requirements: Array.isArray(task.requirements)
      ? task.requirements
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim().slice(0, 500))
          .filter(Boolean)
          .slice(0, MAX_REQUIREMENTS)
      : [],
    starterHtml: safeText(task.starterHtml, "", 50000),
    starterCss: safeText(task.starterCss, "", 30000),
    starterJs: safeText(task.starterJs, "", 30000),
    expectedOutput: safeText(task.expectedOutput, "", 4000),
    createdAt: safeDate(task.createdAt),
    updatedAt: safeDate(task.updatedAt),
    publishedAt: safeDate(task.publishedAt),
  };
}

function normalizeStats(stats?: Partial<Stats>): Stats {
  return {
    totalTasks: safeNumber(stats?.totalTasks),
    publishedTasks: safeNumber(stats?.publishedTasks),
    draftTasks: safeNumber(stats?.draftTasks),
    assignedStudents: safeNumber(stats?.assignedStudents),
    pendingReviews:
      typeof stats?.pendingReviews === "number"
        ? safeNumber(stats.pendingReviews)
        : null,
    approvedSubmissions:
      typeof stats?.approvedSubmissions === "number"
        ? safeNumber(stats.approvedSubmissions)
        : null,
  };
}

function formatDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatMoney(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

function buildPreview(html: string, css: string, js: string): string {
  const safeHtml = html.replace(/<base\b[^>]*>/gi, "");
  const safeCss = css.replace(/<\/style/gi, "<\\/style");
  const safeJs = js.replace(/<\/script/gi, "<\\/script");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:;">
<style>${safeCss}</style>
</head>
<body>
${safeHtml}
<script>
"use strict";
try {
${safeJs}
} catch (error) {
  const output = document.createElement("pre");
  output.textContent = String(error && error.message ? error.message : error);
  output.style.cssText = "padding:12px;background:#fee2e2;color:#991b1b;white-space:pre-wrap";
  document.body.appendChild(output);
}
</script>
</body>
</html>`;
}

function statusClass(value: string): string {
  if (value === "Published" || value === "Approved") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }
  if (value === "Archived" || value === "Rejected") {
    return "border-slate-200 bg-slate-100 text-slate-600";
  }
  return "border-amber-200 bg-amber-50 text-amber-700";
}

function difficultyClass(value: Difficulty): string {
  if (value === "Hard") {
    return "border-rose-200 bg-rose-50 text-rose-700";
  }
  if (value === "Medium") {
    return "border-amber-200 bg-amber-50 text-amber-700";
  }
  return "border-emerald-200 bg-emerald-50 text-emerald-700";
}

function StatCard({
  title,
  value,
  note,
  icon: Icon,
  tone,
}: {
  title: string;
  value: number | null;
  note: string;
  icon: typeof Activity;
  tone: string;
}) {
  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-500">{title}</p>
          <p className="mt-2 text-3xl font-black tracking-tight text-slate-950">
            {value === null ? "—" : value.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">{note}</p>
        </div>
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tone}`}
        >
          <Icon size={19} />
        </span>
      </div>
    </article>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  min,
  max,
  maxLength,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  min?: string;
  max?: string;
  maxLength?: number;
  required?: boolean;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-2 block text-xs font-bold text-slate-700">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        min={min}
        max={max}
        maxLength={maxLength}
        required={required}
        className={inputClass}
      />
    </label>
  );
}

function Notice({
  message,
  onClose,
}: {
  message: string;
  onClose: () => void;
}) {
  if (!message) return null;

  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800"
    >
      <CheckCircle2 size={17} className="shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Dismiss notification"
        className="rounded-lg p-1 hover:bg-emerald-100"
      >
        <X size={15} />
      </button>
    </div>
  );
}

export default function StudentAdminTasksPage() {
  const [tab, setTab] = useState<Tab>("overview");
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [submissionTrackingAvailable, setSubmissionTrackingAvailable] =
    useState(false);
  const [submissionMessage, setSubmissionMessage] = useState("");

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [totalRecords, setTotalRecords] = useState(0);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");

  const [editorTab, setEditorTab] = useState<Language>("HTML");
  const [showPreview, setShowPreview] = useState(true);
  const [previewVersion, setPreviewVersion] = useState(0);

  const requestSequence = useRef(0);
  const mounted = useRef(false);

  const updateForm = useCallback(
    <K extends keyof FormState>(key: K, value: FormState[K]) => {
      setForm((current) => ({ ...current, [key]: value }));
    },
    [],
  );

  const selectedPlan = useMemo(
    () =>
      PLANS.find(
        (plan) => String(plan.durationDays) === form.durationDays,
      ) ?? null,
    [form.durationDays],
  );

  const preview = useMemo(
    () =>
      buildPreview(
        form.starterHtml,
        form.starterCss,
        form.starterJs,
      ),
    [
      form.starterHtml,
      form.starterCss,
      form.starterJs,
    ],
  );

  const redirectToLogin = useCallback(() => {
    window.location.replace(
      "/login?mode=student-admin&next=%2Fstudent-admin%2Ftasks",
    );
  }, []);

  const loadData = useCallback(
    async (initial = false) => {
      const requestId = ++requestSequence.current;

      if (initial) setLoading(true);
      else setRefreshing(true);

      setError("");

      const params = new URLSearchParams({
        view:
          tab === "library"
            ? "library"
            : tab === "submissions"
              ? "submissions"
              : "overview",
        page: String(page),
        limit: String(PAGE_SIZE),
      });

      if (search) params.set("search", search);
      if (domainFilter) params.set("domain", domainFilter);
      if (statusFilter) params.set("status", statusFilter);

      try {
        const response = await fetch(`${API_URL}?${params.toString()}`, {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          headers: {
            Accept: "application/json",
          },
        });

        const result = (await response
          .json()
          .catch(() => null)) as ApiResponse | null;

        if (requestId !== requestSequence.current) return;

        if (response.status === 401 || response.status === 403) {
          redirectToLogin();
          return;
        }

        if (!response.ok || result?.success !== true || !result.data) {
          throw new Error(
            result?.message ||
              `Unable to load task data (${response.status}).`,
          );
        }

        const data = result.data;
        const records = Array.isArray(data.tasks)
          ? data.tasks
          : Array.isArray(data.records)
            ? data.records
            : [];

        setTasks(records.map(normalizeTask));
        setSubmissions(
          Array.isArray(data.submissions) ? data.submissions : [],
        );
        setStats(normalizeStats(data.stats));
        setTotalPages(safeNumber(data.pagination?.totalPages));
        setTotalRecords(safeNumber(data.pagination?.total));
        setSubmissionTrackingAvailable(
          data.capabilities?.submissionTrackingAvailable === true ||
            data.capabilities?.submissionReview === true,
        );
        setSubmissionMessage(
          safeText(
            data.capabilities?.submissionMessage,
            "Submission tracking is not available through the current API.",
            500,
          ),
        );
      } catch (requestError) {
        if (requestId !== requestSequence.current) return;

        setError(
          requestError instanceof Error
            ? requestError.message
            : "Unable to load task management data.",
        );
      } finally {
        if (requestId === requestSequence.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      tab,
      page,
      search,
      domainFilter,
      statusFilter,
      redirectToLogin,
    ],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestSequence.current += 1;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(true);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadData]);

  const validate = useCallback((): string => {
    const title = form.title.trim();
    const topic = form.topic.trim();
    const problemStatement = form.problemStatement.trim();
    const instructions = form.instructions.trim();
    const requirements = form.requirements
      .split("\n")
      .map((item) => item.trim())
      .filter(Boolean);

    const day = Number(form.dayNumber);
    const duration = Number(form.durationDays);
    const minutes = Number(form.estimatedMinutes);
    const points = Number(form.points);

    if (title.length < 5 || title.length > 180) {
      return "Task title must contain between 5 and 180 characters.";
    }

    if (!(DOMAINS as readonly string[]).includes(form.domain)) {
      return "Select a supported internship domain.";
    }

    if (topic.length < 2 || topic.length > 120) {
      return "Topic must contain between 2 and 120 characters.";
    }

    if (
      !Number.isInteger(day) ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > 365 ||
      day < 1 ||
      day > duration
    ) {
      return "Training day must be within the selected program duration.";
    }

    if (![30, 90, 180].includes(duration)) {
      return "Choose a supported internship plan duration.";
    }

    if (!["Easy", "Medium", "Hard"].includes(form.difficulty)) {
      return "Select a valid difficulty.";
    }

    if (
      !Number.isInteger(minutes) ||
      minutes < 5 ||
      minutes > 1440
    ) {
      return "Estimated time must be between 5 and 1440 minutes.";
    }

    if (
      !Number.isInteger(points) ||
      points < 1 ||
      points > 1000
    ) {
      return "Points must be between 1 and 1000.";
    }

    if (
      problemStatement.length < 20 ||
      problemStatement.length > 5000
    ) {
      return "Problem statement must contain between 20 and 5000 characters.";
    }

    if (instructions.length < 10 || instructions.length > 8000) {
      return "Instructions must contain between 10 and 8000 characters.";
    }

    if (
      requirements.length === 0 ||
      requirements.length > MAX_REQUIREMENTS
    ) {
      return "Add between 1 and 40 task requirements.";
    }

    if (requirements.some((item) => item.length > 500)) {
      return "Each requirement must be 500 characters or fewer.";
    }

    if (form.starterHtml.length > 50000) {
      return "Starter HTML exceeds the 50000 character limit.";
    }

    if (form.starterCss.length > 30000) {
      return "Starter CSS exceeds the 30000 character limit.";
    }

    if (form.starterJs.length > 30000) {
      return "Starter JavaScript exceeds the 30000 character limit.";
    }

    if (
      form.starterHtml.length +
        form.starterCss.length +
        form.starterJs.length >
      MAX_STARTER_TOTAL
    ) {
      return "Combined starter code is too large.";
    }

    if (form.expectedOutput.length > 4000) {
      return "Expected output must be 4000 characters or fewer.";
    }

    return "";
  }, [form]);

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const validationMessage = validate();

    if (validationMessage) {
      setFormError(validationMessage);
      return;
    }

    setSaving(true);
    setFormError("");
    setError("");
    setNotice("");

    try {
      const response = await fetch(API_URL, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          action: "create-task",
          task: {
            title: form.title.trim(),
            domain: form.domain,
            topic: form.topic.trim(),
            dayNumber: Number(form.dayNumber),
            durationDays: Number(form.durationDays),
            difficulty: form.difficulty,
            estimatedMinutes: Number(form.estimatedMinutes),
            points: Number(form.points),
            problemStatement: form.problemStatement.trim(),
            instructions: form.instructions.trim(),
            requirements: form.requirements
              .split("\n")
              .map((item) => item.trim())
              .filter(Boolean),
            starterHtml: form.starterHtml,
            starterCss: form.starterCss,
            starterJs: form.starterJs,
            expectedOutput: form.expectedOutput.trim(),
          },
        }),
      });

      const result = (await response
        .json()
        .catch(() => null)) as ApiResponse | null;

      if (response.status === 401 || response.status === 403) {
        redirectToLogin();
        return;
      }

      if (!response.ok || result?.success !== true) {
        throw new Error(
          result?.message ||
            `Task could not be saved (${response.status}).`,
        );
      }

      setNotice(result.message || "Task draft saved successfully.");
      setForm(EMPTY_FORM);
      setTab("library");
      setPage(1);
      setSearch("");
      setSearchInput("");
      setDomainFilter("");
      setStatusFilter("");
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to create task.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(
    taskId: string,
    action: "publish-task" | "archive-task",
  ) {
    if (!/^[a-f\d]{24}$/i.test(taskId)) {
      setError("Invalid task identifier.");
      return;
    }

    const task = tasks.find((item) => item.id === taskId);

    if (!task) {
      setError("Task not found in the current list. Refresh and try again.");
      return;
    }

    if (action === "publish-task" && task.status !== "Draft") {
      setError("Only draft tasks can be published.");
      return;
    }

    if (action === "archive-task" && task.status !== "Published") {
      setError("Only published tasks can be archived.");
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(API_URL, {
        method: "PATCH",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          action,
          taskId,
        }),
      });

      const result = (await response
        .json()
        .catch(() => null)) as ApiResponse | null;

      if (response.status === 401 || response.status === 403) {
        redirectToLogin();
        return;
      }

      if (!response.ok || result?.success !== true) {
        throw new Error(
          result?.message ||
            `Task status could not be updated (${response.status}).`,
        );
      }

      setNotice(result.message || "Task status updated successfully.");
      await loadData(false);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to update task.",
      );
    } finally {
      setSaving(false);
    }
  }

  function changeTab(nextTab: Tab) {
    setTab(nextTab);
    setPage(1);
    setError("");
    setFormError("");
  }

  function clearFilters() {
    setSearch("");
    setSearchInput("");
    setDomainFilter("");
    setStatusFilter("");
    setPage(1);
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearch(searchInput.trim().slice(0, MAX_SEARCH));
    setPage(1);
  }

  const editorValue =
    editorTab === "HTML"
      ? form.starterHtml
      : editorTab === "CSS"
        ? form.starterCss
        : form.starterJs;

  function updateEditor(value: string) {
    if (editorTab === "HTML") updateForm("starterHtml", value);
    else if (editorTab === "CSS") updateForm("starterCss", value);
    else updateForm("starterJs", value);
  }

  const tabs: {
    id: Tab;
    label: string;
    icon: typeof Activity;
  }[] = [
    { id: "overview", label: "Overview", icon: Activity },
    { id: "library", label: "Task library", icon: BookOpen },
    { id: "create", label: "Create task", icon: Plus },
    { id: "submissions", label: "Submissions", icon: Users },
  ];

  const publishedPercentage = stats.totalTasks
    ? Math.round((stats.publishedTasks / stats.totalTasks) * 100)
    : 0;

  return (
    <main className="min-h-screen bg-[#f4f7fc] text-slate-900">
      <div className="mx-auto w-full max-w-[1680px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <header className="relative overflow-hidden rounded-3xl bg-[#07152f] p-6 text-white shadow-xl shadow-blue-950/10 sm:p-8">
          <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-blue-500/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-28 right-1/3 h-64 w-64 rounded-full bg-cyan-400/10 blur-3xl" />

          <div className="relative flex flex-col justify-between gap-6 xl:flex-row xl:items-center">
            <div className="max-w-3xl">
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.18em] text-cyan-200">
                <ShieldCheck size={14} />
                CyberNet Careers / Student Operations
              </div>
              <h1 className="text-3xl font-black tracking-tight sm:text-4xl">
                Daily Tasks Management
              </h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-blue-100/75">
                Manage practical training tasks, organize domain-specific
                learning paths and publish work for enrolled internship
                students.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-10 items-center gap-2 rounded-xl border border-emerald-300/20 bg-emerald-400/10 px-3 text-xs font-bold text-emerald-200">
                <ShieldCheck size={15} />
                Authorized workspace
              </span>
              <button
                type="button"
                onClick={() => void loadData(false)}
                disabled={refreshing || loading}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-bold text-white transition hover:bg-white/15 disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={refreshing ? "animate-spin" : ""}
                />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => changeTab("create")}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-500 px-4 text-xs font-bold text-white shadow-lg shadow-blue-950/20 transition hover:bg-blue-400"
              >
                <Plus size={15} />
                Create task
              </button>
            </div>
          </div>

          <div className="relative mt-7 grid grid-cols-1 gap-3 border-t border-white/10 pt-5 sm:grid-cols-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-blue-200/60">
                Task records
              </p>
              <p className="mt-1 text-2xl font-black">
                {stats.totalTasks.toLocaleString("en-IN")}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-blue-200/60">
                Published tasks
              </p>
              <p className="mt-1 text-2xl font-black">
                {stats.publishedTasks.toLocaleString("en-IN")}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-blue-200/60">
                Eligible student records
              </p>
              <p className="mt-1 text-2xl font-black">
                {stats.assignedStudents.toLocaleString("en-IN")}
              </p>
            </div>
          </div>
        </header>

        <section className="flex flex-col justify-between gap-3 rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 via-white to-cyan-50 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700">
              <Sparkles size={18} />
            </span>
            <div>
              <p className="text-sm font-extrabold text-blue-950">
                Internship plan-aware task scheduling
              </p>
              <p className="mt-1 text-xs leading-5 text-blue-800/75">
                Task duration determines which enrolled plan durations are
                eligible. A task is saved with its program duration and
                training day.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {PLANS.map((plan) => (
              <span
                key={plan.code}
                className="rounded-lg border border-blue-100 bg-white px-3 py-2 text-[10px] font-bold text-blue-800"
              >
                {plan.label} · {plan.durationDays} days
              </span>
            ))}
          </div>
        </section>

        <nav
          aria-label="Task management sections"
          className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm"
        >
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => changeTab(item.id)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-w-fit items-center gap-2 rounded-xl px-4 py-3 text-xs font-bold transition ${
                  active
                    ? "bg-blue-600 text-white shadow-md shadow-blue-600/15"
                    : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <Icon size={15} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <Notice message={notice} onClose={() => setNotice("")} />

        {error && (
          <section
            role="alert"
            className="flex flex-col justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <AlertCircle
                size={18}
                className="mt-0.5 shrink-0 text-rose-600"
              />
              <div>
                <p className="text-sm font-extrabold text-rose-900">
                  Task workspace issue
                </p>
                <p className="mt-1 break-words text-xs leading-5 text-rose-800">
                  {error}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadData(true)}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white px-3 text-xs font-bold text-rose-700 hover:bg-rose-100"
            >
              <RefreshCw size={13} />
              Retry
            </button>
          </section>
        )}

        {loading ? (
          <div className="flex min-h-[360px] flex-col items-center justify-center rounded-3xl border border-slate-200 bg-white">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <Loader2 size={26} className="animate-spin" />
            </span>
            <p className="mt-4 text-sm font-bold text-slate-800">
              Loading task workspace
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Synchronizing records from Student Operations
            </p>
          </div>
        ) : (
          <>
            {tab === "overview" && (
              <section className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <StatCard
                    title="Total tasks"
                    value={stats.totalTasks}
                    note="All task records"
                    icon={BookOpen}
                    tone="bg-blue-50 text-blue-700"
                  />
                  <StatCard
                    title="Published tasks"
                    value={stats.publishedTasks}
                    note="Available in the task library"
                    icon={CheckCircle2}
                    tone="bg-emerald-50 text-emerald-700"
                  />
                  <StatCard
                    title="Draft tasks"
                    value={stats.draftTasks}
                    note="Not yet published"
                    icon={FileCode2}
                    tone="bg-violet-50 text-violet-700"
                  />
                  <StatCard
                    title="Eligible student records"
                    value={stats.assignedStudents}
                    note="Approved students with dashboard access"
                    icon={Users}
                    tone="bg-cyan-50 text-cyan-700"
                  />
                </div>

                <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm xl:col-span-2">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-extrabold text-slate-900">
                          Internship domains
                        </h2>
                        <p className="mt-1 text-xs text-slate-500">
                          Create practical assignments for each training
                          specialization.
                        </p>
                      </div>
                      <Layers3 size={20} className="text-blue-600" />
                    </div>

                    <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {DOMAINS.map((domain) => (
                        <button
                          key={domain}
                          type="button"
                          onClick={() => {
                            setForm((current) => ({
                              ...current,
                              domain,
                            }));
                            changeTab("create");
                          }}
                          className="group flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 text-left transition hover:border-blue-300 hover:bg-blue-50/50"
                        >
                          <span className="min-w-0">
                            <span className="block text-xs font-bold text-slate-800">
                              {domain}
                            </span>
                            <span className="mt-1 block text-[10px] text-slate-500">
                              Create a domain-specific task
                            </span>
                          </span>
                          <ArrowRight
                            size={16}
                            className="shrink-0 text-slate-400 transition group-hover:translate-x-1 group-hover:text-blue-600"
                          />
                        </button>
                      ))}
                    </div>
                  </section>

                  <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                        <Activity size={19} />
                      </span>
                      <div>
                        <h2 className="text-sm font-extrabold text-slate-900">
                          Publishing activity
                        </h2>
                        <p className="text-[10px] text-slate-500">
                          Current task library
                        </p>
                      </div>
                    </div>

                    <div className="mt-6">
                      <div className="flex items-end justify-between">
                        <span className="text-xs font-semibold text-slate-600">
                          Published share
                        </span>
                        <span className="text-xl font-black text-slate-950">
                          {publishedPercentage}%
                        </span>
                      </div>
                      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-500 transition-all"
                          style={{ width: `${publishedPercentage}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-6 space-y-3">
                      <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3">
                        <span className="text-xs font-semibold text-slate-600">
                          Published
                        </span>
                        <span className="text-sm font-extrabold text-emerald-700">
                          {stats.publishedTasks}
                        </span>
                      </div>
                      <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3">
                        <span className="text-xs font-semibold text-slate-600">
                          Drafts
                        </span>
                        <span className="text-sm font-extrabold text-amber-700">
                          {stats.draftTasks}
                        </span>
                      </div>
                    </div>

                    <p className="mt-5 rounded-xl border border-amber-100 bg-amber-50 p-3 text-[10px] leading-5 text-amber-800">
                      Student submission approval and next-task unlocking
                      require their own verified backend workflow.
                    </p>
                  </aside>
                </div>

                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div>
                      <h2 className="text-sm font-extrabold text-slate-900">
                        Internship plan structure
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        The available task durations follow the current
                        internship plan options.
                      </p>
                    </div>
                    <ShieldCheck size={20} className="text-blue-600" />
                  </div>

                  <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
                    {PLANS.map((plan) => (
                      <article
                        key={plan.code}
                        className="rounded-xl border border-slate-200 p-4 transition hover:border-blue-200 hover:shadow-sm"
                      >
                        <p className="text-xs font-bold text-slate-500">
                          {plan.label} plan
                        </p>
                        <p className="mt-2 text-2xl font-black text-slate-950">
                          {formatMoney(plan.price)}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {plan.durationDays} training days
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setForm((current) => ({
                              ...current,
                              durationDays: String(plan.durationDays),
                              dayNumber: "1",
                            }));
                            changeTab("create");
                          }}
                          className="mt-4 inline-flex items-center gap-2 text-xs font-bold text-blue-700 hover:text-blue-900"
                        >
                          Create plan task
                          <ArrowRight size={14} />
                        </button>
                      </article>
                    ))}
                  </div>
                </section>
              </section>
            )}

            {tab === "library" && (
              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 p-5">
                  <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
                    <div>
                      <h2 className="text-sm font-extrabold text-slate-900">
                        Task library
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Search, filter, publish and archive your training
                        tasks.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => changeTab("create")}
                      className="inline-flex h-10 items-center justify-center gap-2 self-start rounded-xl bg-blue-600 px-4 text-xs font-bold text-white transition hover:bg-blue-700"
                    >
                      <Plus size={14} />
                      New task
                    </button>
                  </div>

                  <div className="mt-5 grid grid-cols-1 gap-2 md:grid-cols-[minmax(220px,1fr)_220px_160px_auto]">
                    <form
                      onSubmit={applySearch}
                      className="relative"
                    >
                      <Search
                        size={15}
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                      />
                      <input
                        value={searchInput}
                        onChange={(event) =>
                          setSearchInput(
                            event.target.value.slice(0, MAX_SEARCH),
                          )
                        }
                        placeholder="Search title, topic or domain..."
                        aria-label="Search tasks"
                        className={`${inputClass} pl-9`}
                      />
                    </form>

                    <select
                      value={domainFilter}
                      onChange={(event) => {
                        setDomainFilter(event.target.value);
                        setPage(1);
                      }}
                      aria-label="Filter by domain"
                      className={inputClass}
                    >
                      <option value="">All domains</option>
                      {DOMAINS.map((domain) => (
                        <option key={domain} value={domain}>
                          {domain}
                        </option>
                      ))}
                    </select>

                    <select
                      value={statusFilter}
                      onChange={(event) => {
                        setStatusFilter(event.target.value);
                        setPage(1);
                      }}
                      aria-label="Filter by task status"
                      className={inputClass}
                    >
                      <option value="">All statuses</option>
                      <option value="Draft">Draft</option>
                      <option value="Published">Published</option>
                      <option value="Archived">Archived</option>
                    </select>

                    <button
                      type="button"
                      onClick={clearFilters}
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 transition hover:bg-slate-50"
                    >
                      <Filter size={14} />
                      Clear
                    </button>
                  </div>
                </div>

                {tasks.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[950px] text-left">
                      <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-5 py-4">Task</th>
                          <th className="px-4 py-4">Domain</th>
                          <th className="px-4 py-4">Training day</th>
                          <th className="px-4 py-4">Plan duration</th>
                          <th className="px-4 py-4">Difficulty</th>
                          <th className="px-4 py-4">Eligible students</th>
                          <th className="px-4 py-4">Status</th>
                          <th className="px-5 py-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {tasks.map((task) => {
                          const plan = PLANS.find(
                            (item) =>
                              item.durationDays === task.durationDays,
                          );

                          return (
                            <tr
                              key={task.id}
                              className="transition hover:bg-slate-50/80"
                            >
                              <td className="px-5 py-4">
                                <p className="max-w-[240px] truncate text-xs font-bold text-slate-900">
                                  {task.title}
                                </p>
                                <p className="mt-1 text-[10px] text-slate-500">
                                  {task.topic} · {task.points} points
                                </p>
                              </td>
                              <td className="px-4 py-4 text-xs text-slate-600">
                                {task.domain}
                              </td>
                              <td className="px-4 py-4 text-xs font-semibold text-slate-700">
                                Day {task.dayNumber}
                              </td>
                              <td className="px-4 py-4">
                                <span className="text-xs font-bold text-slate-700">
                                  {plan?.label ??
                                    `${task.durationDays} days`}
                                </span>
                                <span className="mt-1 block text-[10px] text-slate-400">
                                  {task.durationDays} days
                                </span>
                              </td>
                              <td className="px-4 py-4">
                                <span
                                  className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${difficultyClass(task.difficulty)}`}
                                >
                                  {task.difficulty}
                                </span>
                              </td>
                              <td className="px-4 py-4 text-xs font-semibold text-slate-700">
                                {task.assignedStudents.toLocaleString("en-IN")}
                              </td>
                              <td className="px-4 py-4">
                                <span
                                  className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusClass(task.status)}`}
                                >
                                  {task.status}
                                </span>
                              </td>
                              <td className="px-5 py-4 text-right">
                                {task.status === "Draft" ? (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() =>
                                      void updateStatus(
                                        task.id,
                                        "publish-task",
                                      )
                                    }
                                    className="rounded-lg bg-blue-600 px-3 py-2 text-[10px] font-bold text-white transition hover:bg-blue-700 disabled:opacity-50"
                                  >
                                    Publish
                                  </button>
                                ) : task.status === "Published" ? (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() =>
                                      void updateStatus(
                                        task.id,
                                        "archive-task",
                                      )
                                    }
                                    className="rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-bold text-slate-600 transition hover:bg-slate-100 disabled:opacity-50"
                                  >
                                    Archive
                                  </button>
                                ) : (
                                  <span className="text-[10px] text-slate-400">
                                    Archived
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="px-5 py-16 text-center">
                    <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                      <BookOpen size={24} />
                    </span>
                    <h3 className="mt-4 text-sm font-extrabold text-slate-800">
                      {search || domainFilter || statusFilter
                        ? "No matching tasks"
                        : "Your task library is empty"}
                    </h3>
                    <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-slate-500">
                      {search || domainFilter || statusFilter
                        ? "Try changing your search or filters."
                        : "Create your first practical task to start building the training library."}
                    </p>
                    {search || domainFilter || statusFilter ? (
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="mt-4 text-xs font-bold text-blue-700"
                      >
                        Clear filters
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => changeTab("create")}
                        className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white"
                      >
                        <Plus size={14} />
                        Create first task
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-col justify-between gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center">
                  <span className="text-[10px] text-slate-500">
                    {totalRecords
                      ? `Showing ${Math.min((page - 1) * PAGE_SIZE + 1, totalRecords)}–${Math.min(page * PAGE_SIZE, totalRecords)} of ${totalRecords} tasks`
                      : "No task records"}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1 || refreshing}
                      onClick={() =>
                        setPage((current) => Math.max(1, current - 1))
                      }
                      className="h-9 rounded-lg border border-slate-200 px-3 text-[10px] font-bold text-slate-600 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <span className="min-w-[70px] text-center text-[10px] font-bold text-slate-600">
                      {totalPages ? `${page} / ${totalPages}` : "0 / 0"}
                    </span>
                    <button
                      type="button"
                      disabled={
                        !totalPages || page >= totalPages || refreshing
                      }
                      onClick={() =>
                        setPage((current) =>
                          Math.min(totalPages, current + 1),
                        )
                      }
                      className="h-9 rounded-lg border border-slate-200 px-3 text-[10px] font-bold text-slate-600 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </section>
            )}

            {tab === "create" && (
              <form onSubmit={createTask} className="space-y-5">
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                  <div className="mb-6 flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-extrabold text-slate-900">
                        Create a training task
                      </h2>
                      <p className="mt-1 text-xs leading-5 text-slate-500">
                        Configure the internship domain, plan duration,
                        training day and task requirements.
                      </p>
                    </div>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                      <FileCode2 size={20} />
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    <Field
                      label="Task title *"
                      value={form.title}
                      onChange={(value) => updateForm("title", value)}
                      placeholder="Build a responsive login page"
                      maxLength={180}
                      required
                    />

                    <label className="block min-w-0">
                      <span className="mb-2 block text-xs font-bold text-slate-700">
                        Internship domain *
                      </span>
                      <select
                        value={form.domain}
                        onChange={(event) =>
                          updateForm("domain", event.target.value)
                        }
                        className={inputClass}
                        required
                      >
                        {DOMAINS.map((domain) => (
                          <option key={domain} value={domain}>
                            {domain}
                          </option>
                        ))}
                      </select>
                    </label>

                    <Field
                      label="Topic / technology *"
                      value={form.topic}
                      onChange={(value) => updateForm("topic", value)}
                      placeholder="React Hooks, REST API"
                      maxLength={120}
                      required
                    />

                    <label className="block min-w-0">
                      <span className="mb-2 block text-xs font-bold text-slate-700">
                        Internship plan *
                      </span>
                      <select
                        value={form.durationDays}
                        onChange={(event) => {
                          const duration = event.target.value;
                          updateForm("durationDays", duration);
                          updateForm("dayNumber", "1");
                        }}
                        className={inputClass}
                        required
                      >
                        {PLANS.map((plan) => (
                          <option
                            key={plan.code}
                            value={String(plan.durationDays)}
                          >
                            {plan.label} · {plan.durationDays} days ·{" "}
                            {formatMoney(plan.price)}
                          </option>
                        ))}
                      </select>
                    </label>

                    <Field
                      label="Training day *"
                      type="number"
                      min="1"
                      max={form.durationDays}
                      value={form.dayNumber}
                      onChange={(value) => updateForm("dayNumber", value)}
                      required
                    />

                    <label className="block min-w-0">
                      <span className="mb-2 block text-xs font-bold text-slate-700">
                        Difficulty *
                      </span>
                      <select
                        value={form.difficulty}
                        onChange={(event) =>
                          updateForm(
                            "difficulty",
                            event.target.value as Difficulty,
                          )
                        }
                        className={inputClass}
                      >
                        <option value="Easy">Easy</option>
                        <option value="Medium">Medium</option>
                        <option value="Hard">Hard</option>
                      </select>
                    </label>

                    <Field
                      label="Estimated time (minutes) *"
                      type="number"
                      min="5"
                      max="1440"
                      value={form.estimatedMinutes}
                      onChange={(value) =>
                        updateForm("estimatedMinutes", value)
                      }
                      required
                    />

                    <Field
                      label="Points *"
                      type="number"
                      min="1"
                      max="1000"
                      value={form.points}
                      onChange={(value) => updateForm("points", value)}
                      required
                    />
                  </div>

                  {selectedPlan && (
                    <div className="mt-5 rounded-xl border border-blue-100 bg-blue-50/70 p-4">
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                        <div>
                          <p className="text-xs font-extrabold text-blue-950">
                            {selectedPlan.label} internship plan
                          </p>
                          <p className="mt-1 text-[11px] text-blue-800/75">
                            This task is stored with a {selectedPlan.durationDays}
                            -day program duration.
                          </p>
                        </div>
                        <div className="sm:text-right">
                          <p className="text-lg font-black text-blue-950">
                            {formatMoney(selectedPlan.price)}
                          </p>
                          <p className="text-[10px] text-blue-700">
                            Plan reference price
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <label className="block min-w-0">
                      <span className="mb-2 block text-xs font-bold text-slate-700">
                        Problem statement *
                      </span>
                      <textarea
                        value={form.problemStatement}
                        onChange={(event) =>
                          updateForm("problemStatement", event.target.value)
                        }
                        rows={6}
                        maxLength={5000}
                        required
                        placeholder="Explain the real-world problem the student must solve..."
                        className={textareaClass}
                      />
                      <span className="mt-1 block text-right text-[10px] text-slate-400">
                        {form.problemStatement.length}/5000
                      </span>
                    </label>

                    <label className="block min-w-0">
                      <span className="mb-2 block text-xs font-bold text-slate-700">
                        Student instructions *
                      </span>
                      <textarea
                        value={form.instructions}
                        onChange={(event) =>
                          updateForm("instructions", event.target.value)
                        }
                        rows={6}
                        maxLength={8000}
                        required
                        placeholder="Step-by-step instructions and submission guidance..."
                        className={textareaClass}
                      />
                      <span className="mt-1 block text-right text-[10px] text-slate-400">
                        {form.instructions.length}/8000
                      </span>
                    </label>
                  </div>

                  <label className="mt-5 block">
                    <span className="mb-2 block text-xs font-bold text-slate-700">
                      Requirements / acceptance criteria *
                    </span>
                    <textarea
                      value={form.requirements}
                      onChange={(event) =>
                        updateForm("requirements", event.target.value)
                      }
                      rows={5}
                      maxLength={20000}
                      required
                      placeholder={
                        "Responsive on mobile and desktop\nValidate email and password\nShow clear error messages"
                      }
                      className={textareaClass}
                    />
                    <span className="mt-1 block text-[10px] text-slate-400">
                      Add one requirement per line. Maximum 40 requirements.
                    </span>
                  </label>
                </section>

                <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex flex-col justify-between gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-center">
                    <div>
                      <div className="flex items-center gap-2">
                        <Code2 size={18} className="text-blue-600" />
                        <h2 className="text-sm font-extrabold text-slate-900">
                          Starter code and live preview
                        </h2>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Provide HTML, CSS and JavaScript starter code.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setShowPreview((current) => !current)
                        }
                        className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
                      >
                        <Eye size={14} />
                        {showPreview ? "Hide preview" : "Show preview"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewVersion((current) => current + 1)
                        }
                        className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
                      >
                        <RefreshCw size={13} />
                        Refresh preview
                      </button>
                    </div>
                  </div>

                  <div
                    className={`grid ${
                      showPreview
                        ? "grid-cols-1 xl:grid-cols-2"
                        : "grid-cols-1"
                    }`}
                  >
                    <div className="min-w-0 border-b border-slate-200 xl:border-b-0 xl:border-r">
                      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(
                            ["HTML", "CSS", "JavaScript"] as Language[]
                          ).map((language) => (
                            <button
                              key={language}
                              type="button"
                              onClick={() => setEditorTab(language)}
                              className={`rounded-lg px-3 py-2 text-[10px] font-extrabold transition ${
                                editorTab === language
                                  ? "bg-slate-900 text-white"
                                  : "text-slate-500 hover:bg-slate-200"
                              }`}
                            >
                              {language}
                            </button>
                          ))}
                        </div>
                        <span className="text-[10px] font-semibold text-slate-400">
                          Starter editor
                        </span>
                      </div>

                      <textarea
                        spellCheck={false}
                        value={editorValue}
                        onChange={(event) =>
                          updateEditor(event.target.value)
                        }
                        aria-label={`${editorTab} starter code`}
                        className="min-h-[440px] w-full resize-y bg-[#0b1220] p-5 font-mono text-xs leading-6 text-slate-100 outline-none selection:bg-blue-500/40"
                      />

                      <div className="flex items-center justify-between border-t border-slate-800 bg-[#111b2d] px-4 py-3">
                        <span className="inline-flex items-center gap-2 text-[10px] text-slate-400">
                          <Terminal size={13} />
                          Isolated browser preview
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {editorValue.length.toLocaleString("en-IN")} chars
                        </span>
                      </div>
                    </div>

                    {showPreview && (
                      <div className="min-w-0 bg-slate-100">
                        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
                          <div>
                            <p className="text-xs font-extrabold text-slate-800">
                              Live preview
                            </p>
                            <p className="mt-1 text-[10px] text-slate-500">
                              Browser-rendered starter output
                            </p>
                          </div>
                          <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700">
                            Sandbox enabled
                          </span>
                        </div>

                        <iframe
                          key={previewVersion}
                          title="Task starter code preview"
                          sandbox="allow-scripts"
                          referrerPolicy="no-referrer"
                          srcDoc={preview}
                          className="h-[440px] w-full bg-white"
                        />

                        <div className="border-t border-slate-200 bg-white px-4 py-3 text-[10px] leading-5 text-slate-500">
                          Preview runs in an isolated iframe without
                          same-origin access. It is not a server-side code
                          grader.
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <label className="block">
                    <span className="mb-2 block text-xs font-bold text-slate-700">
                      Expected output / reference notes
                    </span>
                    <textarea
                      value={form.expectedOutput}
                      onChange={(event) =>
                        updateForm("expectedOutput", event.target.value)
                      }
                      rows={4}
                      maxLength={4000}
                      placeholder="Describe the expected result..."
                      className={textareaClass}
                    />
                  </label>

                  {formError && (
                    <div
                      role="alert"
                      className="mt-5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-700"
                    >
                      <AlertCircle size={16} className="mt-0.5 shrink-0" />
                      {formError}
                    </div>
                  )}

                  <div className="mt-6 flex flex-col justify-between gap-4 border-t border-slate-100 pt-5 sm:flex-row sm:items-center">
                    <p className="max-w-xl text-[11px] leading-5 text-slate-500">
                      Saving creates a draft. Review the task before
                      publishing it to eligible internship students.
                    </p>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setForm(EMPTY_FORM);
                          setFormError("");
                        }}
                        className="h-11 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                      >
                        Reset form
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-xs font-extrabold text-white shadow-lg shadow-blue-600/15 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {saving ? (
                          <Loader2 size={15} className="animate-spin" />
                        ) : (
                          <Plus size={15} />
                        )}
                        {saving ? "Saving task..." : "Save task draft"}
                      </button>
                    </div>
                  </div>
                </section>
              </form>
            )}

            {tab === "submissions" && (
              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                      <Users size={19} />
                    </span>
                    <div>
                      <h2 className="text-sm font-extrabold text-slate-900">
                        Student task submissions
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Submission data is displayed only when the backend
                        provides verified submission records.
                      </p>
                    </div>
                  </div>
                </div>

                {submissionTrackingAvailable && submissions.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[850px] text-left">
                      <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-5 py-4">Student</th>
                          <th className="px-4 py-4">Task</th>
                          <th className="px-4 py-4">Domain</th>
                          <th className="px-4 py-4">Submitted</th>
                          <th className="px-5 py-4">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {submissions.map((item) => (
                          <tr key={item.id}>
                            <td className="px-5 py-4">
                              <p className="text-xs font-bold text-slate-800">
                                {safeText(item.studentName)}
                              </p>
                              <p className="mt-1 text-[10px] text-slate-500">
                                {safeText(item.studentId)} ·{" "}
                                {safeText(item.email)}
                              </p>
                            </td>
                            <td className="px-4 py-4 text-xs font-semibold text-slate-700">
                              {safeText(item.taskTitle)}
                            </td>
                            <td className="px-4 py-4 text-xs text-slate-600">
                              {safeText(item.domain)}
                            </td>
                            <td className="px-4 py-4 text-[10px] text-slate-500">
                              {formatDate(item.submittedAt)}
                            </td>
                            <td className="px-5 py-4">
                              <span
                                className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusClass(item.status)}`}
                              >
                                {safeText(item.status)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="px-5 py-16 text-center">
                    <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                      <Clock3 size={23} />
                    </span>
                    <h3 className="mt-4 text-sm font-extrabold text-slate-800">
                      Submission review is not connected
                    </h3>
                    <p className="mx-auto mt-2 max-w-xl text-xs leading-6 text-slate-500">
                      {submissionMessage ||
                        "The current tasks API does not return submission records. No sample or fabricated submissions are shown."}
                    </p>
                    <p className="mx-auto mt-3 max-w-xl text-[10px] leading-5 text-amber-700">
                      Submission approval, feedback and next-task unlocking
                      cannot be enabled from this page until the submission
                      model and review API are implemented.
                    </p>
                  </div>
                )}
              </section>
            )}
          </>
        )}

        <footer className="flex flex-col justify-between gap-2 border-t border-slate-200 py-5 text-[10px] text-slate-400 sm:flex-row sm:items-center">
          <span>
            © {new Date().getFullYear()} CyberNet Careers · Student Operations
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck size={13} />
            Protected admin workspace
          </span>
        </footer>
      </div>
    </main>
  );
}