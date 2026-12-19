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
  BookOpen,
  BriefcaseBusiness,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Eye,
  GraduationCap,
  Loader2,
  LockKeyhole,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Users,
  X,
} from "lucide-react";

const API = "/api/student-admin/placement";
const CATALOG_API = "/api/student-admin/internships";

const PLANS = [
  {
    code: "ONE_MONTH",
    name: "1 Month",
    days: 30,
    amount: 499,
  },
  {
    code: "THREE_MONTHS",
    name: "3 Months",
    days: 90,
    amount: 999,
  },
  {
    code: "SIX_MONTHS",
    name: "6 Months",
    days: 180,
    amount: 1699,
  },
] as const;

const CATEGORIES = [
  "PERSONAL",
  "HR",
  "TECHNICAL",
  "BEHAVIORAL",
  "SITUATIONAL",
  "PROJECT_BASED",
  "MANAGERIAL",
] as const;

const DIFFICULTIES = [
  "BEGINNER",
  "INTERMEDIATE",
  "ADVANCED",
] as const;

const STATUSES = [
  "draft",
  "published",
  "archived",
] as const;

const CATEGORY_LABELS: Record<Category, string> = {
  PERSONAL: "Personal Interview",
  HR: "HR Interview",
  TECHNICAL: "Technical Interview",
  BEHAVIORAL: "Behavioral Interview",
  SITUATIONAL: "Situational Interview",
  PROJECT_BASED: "Project Interview",
  MANAGERIAL: "Managerial Interview",
};

type PlanCode = (typeof PLANS)[number]["code"];
type Category = (typeof CATEGORIES)[number];
type Difficulty = (typeof DIFFICULTIES)[number];
type QuestionStatus = (typeof STATUSES)[number];
type JsonRecord = Record<string, unknown>;

type Tab =
  | "overview"
  | "questions"
  | "preview"
  | "opportunities"
  | "applications";

interface Domain {
  name: string;
  plans: PlanCode[];
}

interface Question {
  id: string;
  question: string;
  answer: string;
  answeringTips: string;
  exampleAnswer: string;
  commonMistakes: string;
  domain: string;
  topic: string;
  category: Category;
  difficulty: Difficulty;
  eligiblePlanCodes: PlanCode[];
  status: QuestionStatus;
  createdAt: string;
  updatedAt: string;
}

interface QuestionForm {
  question: string;
  answer: string;
  answeringTips: string;
  exampleAnswer: string;
  commonMistakes: string;
  domain: string;
  topic: string;
  category: Category;
  difficulty: Difficulty;
  eligiblePlanCodes: PlanCode[];
}

interface Permissions {
  students: boolean;
  manageInternshipPlacement: boolean;
  internships: boolean;
  manageInternshipTasks: boolean;
  settings: boolean;
}

interface Capabilities {
  createQuestion: boolean;
  updateQuestion: boolean;
  publishQuestion: boolean;
  archiveQuestion: boolean;
  studentDashboard: boolean;
}

interface Statistics {
  total: number | null;
  published: number | null;
  draft: number | null;
  archived: number | null;
}

interface Directory {
  questions: Question[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  statistics: Statistics;
  permissions: Permissions;
  capabilities: Capabilities;
}

const EMPTY_PERMISSIONS: Permissions = {
  students: false,
  manageInternshipPlacement: false,
  internships: false,
  manageInternshipTasks: false,
  settings: false,
};

const EMPTY_CAPABILITIES: Capabilities = {
  createQuestion: false,
  updateQuestion: false,
  publishQuestion: false,
  archiveQuestion: false,
  studentDashboard: false,
};

const EMPTY_STATISTICS: Statistics = {
  total: null,
  published: null,
  draft: null,
  archived: null,
};

const EMPTY_DIRECTORY: Directory = {
  questions: [],
  total: 0,
  page: 1,
  limit: 12,
  totalPages: 0,
  statistics: EMPTY_STATISTICS,
  permissions: EMPTY_PERMISSIONS,
  capabilities: EMPTY_CAPABILITIES,
};

const FIELD_CLASS =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-100";

const PRIMARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-xs font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50";

const SECONDARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50";

class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function asRecord(value: unknown): JsonRecord {
  return value &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function text(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function integer(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
    ? value
    : null;
}

function isPlanCode(value: unknown): value is PlanCode {
  return PLANS.some((plan) => plan.code === value);
}

function isCategory(value: unknown): value is Category {
  return CATEGORIES.some((category) => category === value);
}

function isDifficulty(value: unknown): value is Difficulty {
  return DIFFICULTIES.some((difficulty) => difficulty === value);
}

function isStatus(value: unknown): value is QuestionStatus {
  return STATUSES.some((status) => status === value);
}

function validPlacementId(value: string, prefix: "CN-PLC" | "CN-PA"): boolean {
  return new RegExp(`^${prefix}-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$`).test(value);
}

function validId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,150}$/.test(value);
}

function domainKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizePlans(value: unknown): PlanCode[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return [...new Set(value.filter(isPlanCode))];
}

function formatDate(value: string): string {
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Not available";
  }

  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function formatNumber(value: number | null): string {
  return value === null
    ? "—"
    : value.toLocaleString("en-IN");
}

function createEmptyForm(): QuestionForm {
  return {
    question: "",
    answer: "",
    answeringTips: "",
    exampleAnswer: "",
    commonMistakes: "",
    domain: "",
    topic: "",
    category: "TECHNICAL",
    difficulty: "BEGINNER",
    eligiblePlanCodes: [],
  };
}

function normalizeQuestion(value: unknown): Question {
  const row = asRecord(value);

  const id = text(row.id ?? row._id);
  const question = text(row.question);
  const answer = text(row.answer);
  const domain = text(row.domain);
  const category = row.category;
  const difficulty = row.difficulty;
  const status = row.status;
  const eligiblePlanCodes = normalizePlans(
    row.eligiblePlanCodes,
  );

  if (
    !validId(id) ||
    !Number.isFinite(Date.parse(text(row.updatedAt))) ||
    !question ||
    !answer ||
    !domain ||
    !isCategory(category) ||
    !isDifficulty(difficulty) ||
    !isStatus(status) ||
    eligiblePlanCodes.length === 0
  ) {
    throw new ApiError(
      "The placement API returned an invalid question record.",
      502,
    );
  }

  return {
    id,
    question,
    answer,
    domain,
    category,
    difficulty,
    status,
    eligiblePlanCodes,
    topic: text(row.topic),
    answeringTips: text(row.answeringTips),
    exampleAnswer: text(row.exampleAnswer),
    commonMistakes: text(row.commonMistakes),
    createdAt: text(row.createdAt),
    updatedAt: text(row.updatedAt),
  };
}

function parseDirectory(payload: JsonRecord): Directory {
  const data = asRecord(payload.data);
  const pagination = asRecord(data.pagination);
  const statistics = asRecord(
    data.statistics ?? data.stats,
  );

  const viewer = asRecord(data.viewer);

  const permissions = asRecord(
    data.permissions ?? viewer.effectivePermissions,
  );

  const capabilities = asRecord(data.capabilities);

  if (!Array.isArray(data.questions)) {
    throw new ApiError(
      "The placement API response is incompatible.",
      502,
    );
  }

  const questions = data.questions.map(normalizeQuestion);

  const total = integer(
    pagination.total ?? data.total,
  );

  const page = integer(pagination.page);
  const limit = integer(pagination.limit);
  const totalPages = integer(pagination.totalPages);

  if (
    total === null ||
    page === null ||
    page < 1 ||
    limit === null ||
    limit < 1 ||
    limit > 100 ||
    totalPages === null ||
    questions.length > limit ||
    questions.length > total ||
    new Set(questions.map((item) => item.id)).size !==
      questions.length
  ) {
    throw new ApiError(
      "The placement API returned invalid pagination.",
      502,
    );
  }

  return {
    questions,
    total,
    page,
    limit,
    totalPages,
    statistics: {
      total: integer(statistics.total),
      published: integer(statistics.published),
      draft: integer(statistics.draft),
      archived: integer(statistics.archived),
    },
    permissions: {
      students: permissions.students === true,
      manageInternshipPlacement: permissions.manageInternshipPlacement === true,
      internships: permissions.internships === true,
      manageInternshipTasks:
        permissions.manageInternshipTasks === true,
      settings: permissions.settings === true,
    },
    capabilities: {
      createQuestion:
        capabilities.createQuestion === true,
      updateQuestion:
        capabilities.updateQuestion === true,
      publishQuestion:
        capabilities.publishQuestion === true,
      archiveQuestion:
        capabilities.archiveQuestion === true,
      studentDashboard:
        capabilities.studentDashboard === true,
    },
  };
}

async function requestJson(
  url: string,
  options: RequestInit = {},
): Promise<JsonRecord> {
  const response = await fetch(url, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(options.body
        ? { "Content-Type": "application/json" }
        : {}),
    },
  });

  if (response.status === 401) {
    throw new ApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  if (response.status === 403) {
    throw new ApiError(
      "Main Admin permission is required for this operation.",
      403,
    );
  }

  if (response.status === 404) {
    throw new ApiError(
      "The placement backend is not available.",
      404,
    );
  }

  if (response.status === 429) {
    throw new ApiError(
      "Too many requests. Please try again later.",
      429,
    );
  }

  if (
    !response.headers
      .get("content-type")
      ?.includes("application/json")
  ) {
    throw new ApiError(
      "The server returned an unsupported response.",
      502,
    );
  }

  const payload = asRecord(await response.json());

  if (!response.ok || payload.success !== true) {
    throw new ApiError(
      text(payload.message).slice(0, 500) ||
        "The requested operation could not be completed.",
      response.status,
    );
  }

  return payload;
}

async function loadDomains(
  signal: AbortSignal,
): Promise<Domain[]> {
  const domains = new Map<string, Domain>();
  const identifiers = new Set<string>();

  for (let page = 1; page <= 100; page += 1) {
    const params = new URLSearchParams({
      page: String(page),
      limit: "100",
      status: "active",
    });

    const payload = await requestJson(
      `${CATALOG_API}?${params.toString()}`,
      { signal },
    );

    const data = asRecord(payload.data);
    const pagination = asRecord(data.pagination);

    if (
      !Array.isArray(data.internships) ||
      data.internships.length > 100
    ) {
      throw new ApiError(
        "The internship catalog response is invalid.",
        502,
      );
    }

    for (const item of data.internships) {
      const row = asRecord(item);
      const id = text(row.id ?? row._id);

      if (!validId(id) || identifiers.has(id)) {
        throw new ApiError(
          "Duplicate or invalid internship catalog record.",
          502,
        );
      }

      identifiers.add(id);

      const plan = PLANS.find(
        (item) => item.code === row.planCode,
      );

      const name = text(row.domain);

      if (
        !plan ||
        !name ||
        name.length > 150 ||
        row.status !== "active" ||
        row.planConfigurationValid !== true ||
        row.durationDays !== plan.days ||
        row.price !== plan.amount ||
        row.priceInPaise !== plan.amount * 100 ||
        row.currency !== "INR"
      ) {
        continue;
      }

      const key = domainKey(name);

      const existing = domains.get(key) ?? {
        name,
        plans: [],
      };

      if (!existing.plans.includes(plan.code)) {
        existing.plans.push(plan.code);
      }

      domains.set(key, existing);
    }

    const totalPages = integer(
      pagination.totalPages ?? data.totalPages,
    );

    if (
      pagination.hasMore === false ||
      (totalPages !== null && page >= totalPages) ||
      data.internships.length < 100
    ) {
      return [...domains.values()].sort((a, b) =>
        a.name.localeCompare(b.name),
      );
    }
  }

  throw new ApiError(
    "The complete internship catalog could not be loaded.",
    503,
  );
}

function validateForm(
  form: QuestionForm,
  domains: Domain[],
): string[] {
  const errors: string[] = [];

  const domain = domains.find(
    (item) =>
      domainKey(item.name) === domainKey(form.domain),
  );

  if (!domain) {
    errors.push("Select a valid active internship domain.");
  }

  if (
    form.question.trim().length < 10 ||
    form.question.trim().length > 1000
  ) {
    errors.push(
      "Question must contain between 10 and 1,000 characters.",
    );
  }

  if (
    form.answer.trim().length < 20 ||
    form.answer.trim().length > 12000
  ) {
    errors.push(
      "Answer must contain between 20 and 12,000 characters.",
    );
  }

  if (
    form.topic.trim().length < 2 ||
    form.topic.trim().length > 150
  ) {
    errors.push(
      "Topic must contain between 2 and 150 characters.",
    );
  }

  if (!isCategory(form.category)) {
    errors.push("Select a valid interview category.");
  }

  if (!isDifficulty(form.difficulty)) {
    errors.push("Select a valid difficulty level.");
  }

  if (
    form.eligiblePlanCodes.length === 0 ||
    new Set(form.eligiblePlanCodes).size !== form.eligiblePlanCodes.length ||
    form.eligiblePlanCodes.some(
      (code) => !domain?.plans.includes(code),
    )
  ) {
    errors.push(
      "Select at least one active plan for the chosen domain.",
    );
  }

  if (
    form.answeringTips.length > 5000 ||
    form.exampleAnswer.length > 8000 ||
    form.commonMistakes.length > 5000
  ) {
    errors.push("One or more guidance fields are too long.");
  }

  return errors;
}

function QuestionCard({
  item,
  preview = false,
  canEdit = false,
  canPublish = false,
  canArchive = false,
  busy = false,
  onEdit,
  onPublish,
  onArchive,
}: {
  item: Question;
  preview?: boolean;
  canEdit?: boolean;
  canPublish?: boolean;
  canArchive?: boolean;
  busy?: boolean;
  onEdit?: () => void;
  onPublish?: () => void;
  onArchive?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const Icon =
    item.category === "TECHNICAL"
      ? Code2
      : item.category === "PROJECT_BASED"
        ? BriefcaseBusiness
        : MessageCircle;

  const difficultyStyle =
    item.difficulty === "BEGINNER"
      ? "bg-emerald-50 text-emerald-700"
      : item.difficulty === "INTERMEDIATE"
        ? "bg-amber-50 text-amber-700"
        : "bg-rose-50 text-rose-700";

  return (
    <article className="placement-card group flex min-w-0 flex-col rounded-3xl border border-slate-200 bg-white p-5 shadow-sm transition duration-300 hover:border-blue-300 hover:shadow-lg motion-safe:hover:-translate-y-1">
      <div className="flex items-start justify-between gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
          <Icon size={23} />
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <span
            className={`rounded-full px-3 py-1 text-[10px] font-bold ${difficultyStyle}`}
          >
            {item.difficulty}
          </span>

          {!preview && (
            <span
              className={`rounded-full px-3 py-1 text-[10px] font-bold ${
                item.status === "published"
                  ? "bg-emerald-50 text-emerald-700"
                  : item.status === "archived"
                    ? "bg-slate-100 text-slate-600"
                    : "bg-amber-50 text-amber-700"
              }`}
            >
              {item.status}
            </span>
          )}
        </div>
      </div>

      <div className="mt-5">
        <p className="text-[10px] font-bold uppercase tracking-widest text-blue-600">
          {CATEGORY_LABELS[item.category]}
        </p>

        <h3 className="mt-2 break-words text-base font-bold leading-7 text-slate-900">
          {item.question}
        </h3>

        <p className="mt-2 break-words text-xs text-slate-500">
          {item.domain} · {item.topic}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {PLANS.filter((plan) =>
          item.eligiblePlanCodes.includes(plan.code),
        ).map((plan) => (
          <span
            key={plan.code}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold text-slate-600"
          >
            {plan.days} Days
          </span>
        ))}
      </div>

      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="mt-5 flex w-full items-center justify-between rounded-xl bg-blue-50 px-4 py-3 text-xs font-bold text-blue-700 transition hover:bg-blue-100"
      >
        <span className="flex items-center gap-2">
          <BookOpen size={15} />
          {expanded ? "Hide answer" : "Learn how to answer"}
        </span>

        <ChevronDown
          size={16}
          className={`transition-transform duration-300 ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>

      {expanded && (
        <div className="placement-answer mt-4 space-y-3">
          {[
            {
              title: "Model answer",
              content: item.answer,
              style: "bg-blue-50 text-blue-900",
            },
            {
              title: "How to answer",
              content: item.answeringTips,
              style: "bg-emerald-50 text-emerald-900",
            },
            {
              title: "Example response",
              content: item.exampleAnswer,
              style: "bg-violet-50 text-violet-900",
            },
            {
              title: "Common mistakes",
              content: item.commonMistakes,
              style: "bg-amber-50 text-amber-900",
            },
          ]
            .filter((section) => section.content)
            .map((section) => (
              <div
                key={section.title}
                className={`rounded-2xl p-4 ${section.style}`}
              >
                <h4 className="text-xs font-bold">
                  {section.title}
                </h4>

                <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-6">
                  {section.content}
                </p>
              </div>
            ))}
        </div>
      )}

      {!preview && (
        <div className="mt-auto pt-5">
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={
                !canEdit ||
                busy ||
                item.status === "archived"
              }
              onClick={onEdit}
              className={SECONDARY_BUTTON}
            >
              <Pencil size={13} />
              Edit
            </button>

            {item.status === "draft" && (
              <button
                type="button"
                disabled={!canPublish || busy}
                onClick={onPublish}
                className={PRIMARY_BUTTON}
              >
                Publish
              </button>
            )}

            {item.status !== "archived" && (
              <button
                type="button"
                disabled={!canArchive || busy}
                onClick={onArchive}
                className="rounded-xl border border-rose-100 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-40"
              >
                Archive
              </button>
            )}
          </div>

          <p className="mt-3 text-[10px] text-slate-400">
            Updated {formatDate(item.updatedAt)}
          </p>
        </div>
      )}
    </article>
  );
}

function PlacementWorkspace({ view, domains, onDenied }: { view: "opportunities" | "applications"; domains: Domain[]; onDenied: (message: string) => void }) {
  const [rows, setRows] = useState<JsonRecord[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState("");
  const [domain, setDomain] = useState("");
  const [plan, setPlan] = useState("");
  const [placementId, setPlacementId] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<JsonRecord | null>(null);
  const [decision, setDecision] = useState<{ row: JsonRecord; action: string } | null>(null);
  const [reason, setReason] = useState("");
  const [interviewAt, setInterviewAt] = useState("");
  const [interviewMode, setInterviewMode] = useState("online");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const verifiedAt = useRef(0);
  const mutation = useRef<AbortController | null>(null);
  const alive = useRef(false);
  const opportunity = view === "opportunities";
  const statuses = opportunity ? ["draft", "pending-approval", "published", "closed", "archived"] : ["applied", "shortlisted", "interview", "selected", "rejected", "withdrawn"];
  useEffect(() => { alive.current = true; return () => { alive.current = false; mutation.current?.abort(); }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    const reset = window.setTimeout(() => {
      if (active) { setLoading(true); setReady(false); setRows([]); setError(""); }
    }, 0);
    const params = new URLSearchParams({ view, page: String(page), limit: "12" });
    if (status) params.set("status", status);
    if (opportunity && domain) params.set("domain", domain);
    if (opportunity && plan) params.set("planCode", plan);
    if (!opportunity && placementId) params.set("placementId", placementId);
    void (async () => {
      try {
        const data = asRecord((await requestJson(`${API}?${params}`, { signal: controller.signal })).data);
        const list = opportunity ? data.placements : data.applications;
        const count = integer(data.total), last = integer(data.totalPages);
        if (!Array.isArray(list) || count === null || last === null || list.length > 12 || list.length > count || list.some(value => { const row = asRecord(value); return !validPlacementId(text(opportunity ? row.placementId : row.applicationId), opportunity ? "CN-PLC" : "CN-PA") || integer(opportunity ? row.__v : row.version) === null; })) throw new Error("Invalid placement directory response.");
        if (!active || controller.signal.aborted) return;
        verifiedAt.current = Date.now(); setRows(list.map(asRecord)); setTotal(count); setPages(last); setReady(true);
        if (page > Math.max(1, last)) setPage(Math.max(1, last));
      } catch (e) { if (active && e instanceof ApiError && [401,403].includes(e.status)) onDenied(e.message); if (active) setError(controller.signal.aborted ? "Request timed out." : e instanceof Error ? e.message : "Unable to load records."); }
      finally { window.clearTimeout(timeout); window.clearTimeout(reset); if (active) setLoading(false); }
    })();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); window.clearTimeout(reset); };
  }, [view, opportunity, page, status, domain, plan, placementId, revision, onDenied]);
  useEffect(() => {
    const check = () => {
      if (!lock.current && verifiedAt.current && Date.now() - verifiedAt.current > 90000) {
        verifiedAt.current = 0; setReady(false); setRows([]); setEditor(null); setDecision(null); setRevision(v => v + 1);
      }
    };
    const timer = window.setInterval(check, 15000);
    window.addEventListener("focus", check);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", check); };
  }, []);
  function change(key: string, value: unknown) { setEditor(previous => previous ? { ...previous, [key]: value } : previous); }
  function create() { setError(""); setEditor({ company: "", title: "", description: "", location: "", workMode: "remote", employmentType: "full-time", domains: [], eligibility: [], skills: "", openings: "1", opensAt: "", closesAt: "", applicationUrl: "" }); }
  function edit(row: JsonRecord) { setError(""); setEditor({ ...row, skills: Array.isArray(row.skills) ? row.skills.join(", ") : "", opensAt: localDate(row.opensAt), closesAt: localDate(row.closesAt) }); }
  function localDate(value: unknown) { const date = new Date(text(value)); return Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ""; }
  function iso(value: unknown) { const date = new Date(text(value)); if (!Number.isFinite(date.getTime())) throw new Error("Enter a valid date and time."); return date.toISOString(); }
  async function mutate(method: string, body: JsonRecord) {
    if (!ready || lock.current) return;
    if (Date.now() - verifiedAt.current > 90000) { setReady(false); setError("Access verification expired. Refresh before continuing."); return; }
    lock.current = true; setBusy(true); setError(""); setNotice("");
    const controller = new AbortController(); mutation.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 30000);
    try { await requestJson(`${API}?view=${view}`, { method, body: JSON.stringify(body), signal: controller.signal }); if (alive.current) { setEditor(null); setDecision(null); setNotice("Changes saved successfully."); setRevision(v => v + 1); } }
    catch (e) { if (alive.current) { if (e instanceof ApiError && [401,403].includes(e.status)) onDenied(e.message); setError(controller.signal.aborted ? "Request timed out. Refresh before retrying." : e instanceof Error ? e.message : "Operation failed."); if (controller.signal.aborted || e instanceof ApiError && [401,403,409].includes(e.status)) { setReady(false); setRows([]); setEditor(null); setDecision(null); } } }
    finally { window.clearTimeout(timeout); lock.current = false; mutation.current = null; if (alive.current) setBusy(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!editor || busy) return;
    try {
      const selected = Array.isArray(editor.domains) ? editor.domains.filter((v): v is string => typeof v === "string") : [];
      const rules = Array.isArray(editor.eligibility) ? editor.eligibility.map(asRecord) : [];
      if (!selected.length || selected.length > 50 || new Set(selected.map(domainKey)).size !== selected.length || !rules.length || rules.length > 3 || new Set(rules.map(r => r.planCode)).size !== rules.length || rules.some(rule => !isPlanCode(rule.planCode) || !Number.isSafeInteger(rule.minimumDay) || Number(rule.minimumDay) < 1 || Number(rule.minimumDay) > (PLANS.find(p => p.code === rule.planCode)?.days ?? 0) || selected.some(name => !domains.find(d => d.name === name)?.plans.includes(rule.planCode as PlanCode)))) throw new Error("Choose active domains and compatible plan eligibility rules.");
      const opensAt = iso(editor.opensAt), closesAt = iso(editor.closesAt);
      if (closesAt <= opensAt || new Date(closesAt).getTime() <= Date.now()) throw new Error("Closing time must follow opening time and be in the future.");
      const openings = Number(editor.openings); if (!Number.isSafeInteger(openings) || openings < 1 || openings > 100000) throw new Error("Invalid vacancy count.");
      const placement: JsonRecord = { company: text(editor.company), title: text(editor.title), description: text(editor.description), location: text(editor.location), workMode: editor.workMode, employmentType: editor.employmentType, domains: selected, eligibility: rules.map(r => ({ planCode: r.planCode, minimumDay: r.minimumDay, completionRequired: r.completionRequired === true })), skills: text(editor.skills).split(",").map(v => v.trim()).filter(Boolean), openings, opensAt, closesAt };
      for (const [key, max] of Object.entries({company:180,title:180,description:12000,location:250})) { const value = text(placement[key]); if (!value || value.length > max) throw new Error(`Invalid ${key}.`); }
      const skills = placement.skills as string[]; if (skills.length > 50 || skills.some(v => v.length > 100) || new Set(skills.map(v => v.toLowerCase())).size !== skills.length) throw new Error("Enter up to 50 unique skills, each at most 100 characters.");
      const url = text(editor.applicationUrl); if (url) { const parsed = new URL(url); if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("Use a valid HTTPS application URL."); placement.applicationUrl = url; }
      if (editor.placementId && !url && rows.some(r => r.placementId === editor.placementId && text(r.applicationUrl))) throw new Error("The current API cannot remove an existing application URL. Enter a replacement HTTPS URL.");
      if (editor.placementId) await mutate("PATCH", { action: "update-placement", placementId: editor.placementId, expectedVersion: editor.__v, placement }); else await mutate("POST", { action: "create-placement", placement });
    } catch (e) { setError(e instanceof Error ? e.message : "Invalid placement details."); }
  }
  function choose(row: JsonRecord, action: string) { setReason(""); setInterviewAt(""); setInterviewMode("online"); setDecision({ row, action }); }
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!decision) return;
    const { row, action } = decision;
    if (reason.trim() && (reason.trim().length < 5 || reason.trim().length > 2000)) { setError("Enter 5–2,000 characters."); return; }
    try {
      if (opportunity) await mutate("PATCH", { action, placementId: row.placementId, expectedVersion: row.__v, ...(action === "close" ? { reason: reason.trim() } : {}) });
      else { const body: JsonRecord = { action: "review-application", applicationId: row.applicationId, expectedVersion: row.version, status: action }; if (action === "interview") { const at = iso(interviewAt); if (new Date(at).getTime() <= Date.now()) throw new Error("Interview must be in the future."); Object.assign(body, { interviewAt: at, interviewMode, interviewDetails: reason.trim() }); } else if (reason.trim()) body.feedback = reason.trim(); await mutate("PATCH", body); }
    } catch (e) { setError(e instanceof Error ? e.message : "Invalid review."); }
  }
  const selectedDomains = Array.isArray(editor?.domains) ? editor.domains : [];
  const rules = Array.isArray(editor?.eligibility) ? editor.eligibility.map(asRecord) : [];
  return <section className="mt-6 space-y-4">
    <div className="rounded-3xl border border-slate-200 bg-white p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold">{opportunity ? "Placement opportunities" : "Student applications"}</h2><p className="mt-2 text-sm text-slate-500">{opportunity ? "Create drafts and request Main Admin publication approval." : "Review applications, shortlist candidates and schedule interviews. Final selection is disabled until atomic vacancy accounting is available."}</p></div><div className="flex gap-2"><button className={SECONDARY_BUTTON} disabled={busy || loading} onClick={() => setRevision(v => v + 1)}>Refresh</button>{opportunity && <button className={PRIMARY_BUTTON} disabled={!ready || busy || !domains.length} onClick={create}>New opportunity</button>}</div></div>
    <div className="mt-4 grid gap-3 md:grid-cols-3"><select aria-label="Status" className={FIELD_CLASS} disabled={busy} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{statuses.map(s => <option key={s}>{s}</option>)}</select>{opportunity ? <><select aria-label="Domain" className={FIELD_CLASS} disabled={busy} value={domain} onChange={e => { setDomain(e.target.value); setPage(1); }}><option value="">All domains</option>{domains.map(d => <option key={d.name}>{d.name}</option>)}</select><select aria-label="Plan" className={FIELD_CLASS} disabled={busy} value={plan} onChange={e => { setPlan(e.target.value); setPage(1); }}><option value="">All plans</option>{PLANS.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}</select></> : <form className="flex gap-2" onSubmit={e => { e.preventDefault(); const value = new FormData(e.currentTarget).get("placementId"); const id = text(value); if (id && !validPlacementId(id,"CN-PLC")) { setError("Invalid placement ID."); return; } setPlacementId(id); setPage(1); }}><input name="placementId" aria-label="Placement ID" placeholder="Placement ID" maxLength={64} className={FIELD_CLASS}/><button disabled={busy} className={SECONDARY_BUTTON}>Filter</button></form>}</div></div>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}{notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
    {loading ? <p role="status">Loading records…</p> : ready && <><p className="text-sm text-slate-500">{total} matching records</p><div className="grid gap-4 lg:grid-cols-2">{rows.map(row => { const s = text(row.status); const id = text(opportunity ? row.placementId : row.applicationId); return <article key={id} className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex justify-between gap-3"><h3 className="font-bold break-words">{text(row.title)} · {text(row.company)}</h3><span className="text-xs font-bold text-blue-700">{s}</span></div><p className="mt-2 break-all text-xs text-slate-500">{id}</p>{opportunity ? <><p className="mt-3 text-sm whitespace-pre-wrap break-words">{text(row.description)}</p><p className="mt-3 text-xs">{text(row.location)} · {text(row.workMode)} · {String(row.openings)} openings</p><p className="mt-2 text-xs">Closes {formatDate(text(row.closesAt))}</p><p className="mt-2 text-xs">{Array.isArray(row.domains) ? row.domains.join(", ") : ""}</p><p className="mt-2 text-xs">{Array.isArray(row.eligibility) ? row.eligibility.map(v => { const r = asRecord(v); return `${text(r.planCode)}: day ${String(r.minimumDay)}${r.completionRequired ? ", completion required" : ""}`; }).join(" · ") : ""}</p><div className="mt-4 flex flex-wrap gap-2">{s === "draft" && <><button className={SECONDARY_BUTTON} disabled={busy || !domains.length} onClick={() => edit(row)}>Edit</button><button className={PRIMARY_BUTTON} disabled={busy} onClick={() => choose(row,"request-approval")}>Request approval</button></>}{s === "pending-approval" && <p className="text-xs text-amber-700">Awaiting Main Admin approval</p>}{s === "published" && <button className={SECONDARY_BUTTON} disabled={busy} onClick={() => choose(row,"close")}>Close</button>}{["draft","closed"].includes(s) && <button className={SECONDARY_BUTTON} disabled={busy} onClick={() => choose(row,"archive")}>Archive</button>}</div></> : <><p className="mt-3 text-sm">Student: {text(row.internId)} · {text(row.planCode)}</p><p className="mt-2 text-xs">{text(row.domainKey)} · Applied {formatDate(text(row.appliedAt))}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{text(row.coverLetter)}</p>{["resumeUrl","portfolioUrl"].map(key => { const value = text(row[key]); return value.startsWith("https://") ? <p key={key} className="mt-2 break-all text-xs">{key}: {value}</p> : null; })}{text(row.interviewAt) && <p className="mt-2 text-sm">Interview: {formatDate(text(row.interviewAt))} · {text(row.interviewMode)} · {text(row.interviewDetails)}</p>}{text(row.feedback) && <p className="mt-2 text-sm">Feedback: {text(row.feedback)}</p>}<div className="mt-4 flex flex-wrap gap-2">{(s === "applied" ? ["shortlisted","rejected"] : ["shortlisted","interview"].includes(s) ? ["interview","rejected"] : []).map(action => <button key={action} className={SECONDARY_BUTTON} disabled={busy} onClick={() => choose(row,action)}>{action === "interview" ? "Schedule interview" : action === "shortlisted" ? "Shortlist" : "Reject"}</button>)}</div></>}</article>; })}</div>{!rows.length && <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-500">No matching records.</p>}<div className="flex items-center justify-between"><button className={SECONDARY_BUTTON} disabled={busy || page <= 1} onClick={() => setPage(p => p-1)}>Previous</button><span className="text-xs">Page {page} of {Math.max(1,pages)}</span><button className={SECONDARY_BUTTON} disabled={busy || page >= pages} onClick={() => setPage(p => p+1)}>Next</button></div></>}
    {editor && ready && <form onSubmit={save} className="rounded-3xl border border-blue-200 bg-white p-6 space-y-4"><h3 className="font-bold">{editor.placementId ? "Edit draft" : "Create opportunity"}</h3><fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">{([['company',180],['title',180],['location',250],['applicationUrl',2048],['skills',5000]] as const).map(([key,max]) => <label key={key} className="text-xs font-bold">{key}<input className={FIELD_CLASS} required={!["applicationUrl","skills"].includes(key)} maxLength={max} value={text(editor[key])} onChange={e => change(key,e.target.value)}/></label>)}<label className="text-xs font-bold">Openings<input className={FIELD_CLASS} type="number" min={1} max={100000} required value={String(editor.openings)} onChange={e => change("openings",e.target.value)}/></label>{([['workMode',['remote','hybrid','onsite']],['employmentType',['full-time','part-time','internship','contract']]] as const).map(([key,options]) => <label key={key} className="text-xs font-bold">{key}<select className={FIELD_CLASS} value={text(editor[key])} onChange={e => change(key,e.target.value)}>{options.map(v => <option key={v}>{v}</option>)}</select></label>)}{["opensAt","closesAt"].map(key => <label key={key} className="text-xs font-bold">{key} (local time)<input type="datetime-local" required className={FIELD_CLASS} value={text(editor[key])} onChange={e => change(key,e.target.value)}/></label>)}<label className="md:col-span-2 text-xs font-bold">Description<textarea required maxLength={12000} rows={5} className={FIELD_CLASS} value={text(editor.description)} onChange={e => change("description",e.target.value)}/></label><div className="md:col-span-2"><p className="text-sm font-bold">Eligible domains</p>{domains.map(d => <label key={d.name} className="mr-4 inline-flex gap-2 py-2 text-sm"><input type="checkbox" checked={selectedDomains.includes(d.name)} onChange={e => change("domains",e.target.checked ? [...selectedDomains,d.name] : selectedDomains.filter(v => v !== d.name))}/>{d.name}</label>)}</div><div className="md:col-span-2 space-y-3"><p className="text-sm font-bold">Plan eligibility</p>{PLANS.map(p => { const rule = rules.find(r => r.planCode === p.code); const replace = (value: JsonRecord) => change("eligibility",rules.map(r => r.planCode === p.code ? value : r)); return <div key={p.code} className="rounded-xl border p-3"><label className="flex gap-2 text-sm"><input type="checkbox" checked={!!rule} onChange={e => change("eligibility",e.target.checked ? [...rules,{planCode:p.code,minimumDay:1,completionRequired:false}] : rules.filter(r => r.planCode !== p.code))}/>{p.name} · {p.days} days</label>{rule && <div className="mt-2 flex flex-wrap items-center gap-3"><label className="text-xs">Minimum day<input type="number" min={1} max={p.days} required className={FIELD_CLASS} value={String(rule.minimumDay)} onChange={e => replace({...rule,minimumDay:Number(e.target.value)})}/></label><label className="flex gap-2 text-xs"><input type="checkbox" checked={rule.completionRequired === true} onChange={e => replace({...rule,completionRequired:e.target.checked})}/>Completion required</label></div>}</div>; })}</div></fieldset><div className="flex gap-2"><button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => setEditor(null)}>Cancel</button><button className={PRIMARY_BUTTON} disabled={busy}>Save draft</button></div></form>}
    {decision && ready && <form onSubmit={confirm} className="rounded-2xl border border-blue-200 bg-white p-5 space-y-3"><h3 className="font-bold">Confirm {decision.action}</h3><p className="text-sm">{text(decision.row.title)}</p>{decision.action === "interview" && <><input aria-label="Interview date and time" type="datetime-local" required className={FIELD_CLASS} value={interviewAt} onChange={e => setInterviewAt(e.target.value)}/><select aria-label="Interview mode" className={FIELD_CLASS} value={interviewMode} onChange={e => setInterviewMode(e.target.value)}><option>online</option><option>onsite</option></select></>}{(!opportunity || decision.action === "close") && <textarea aria-label="Reason or interview details" placeholder={decision.action === "interview" ? "Interview details" : "Feedback or reason"} required={decision.action !== "shortlisted"} minLength={5} maxLength={2000} className={FIELD_CLASS} value={reason} onChange={e => setReason(e.target.value)}/>}<div className="flex gap-2"><button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => setDecision(null)}>Cancel</button><button className={PRIMARY_BUTTON} disabled={busy}>Confirm</button></div></form>}
  </section>;
}

export default function StudentAdminPlacementPage() {
  const [tab, setTab] = useState<Tab>("overview");

  const [directory, setDirectory] =
    useState<Directory>(EMPTY_DIRECTORY);

  const [domains, setDomains] = useState<Domain[]>([]);

  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [blocked, setBlocked] = useState(false);

  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [notice, setNotice] = useState("");

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [planFilter, setPlanFilter] = useState("");
  const [page, setPage] = useState(1);

  const [refreshKey, setRefreshKey] = useState(0);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Question | null>(null);

  const [form, setForm] =
    useState<QuestionForm>(createEmptyForm);

  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");

  const [previewDomain, setPreviewDomain] = useState("");
  const [previewPlan, setPreviewPlan] = useState<PlanCode>(
    "ONE_MONTH",
  );

  const [confirmation, setConfirmation] = useState<{
    item: Question;
    action: "publish-question" | "archive-question";
  } | null>(null);

  const mutationRef = useRef(false);
  const mountedRef = useRef(false);
  const blockedRef = useRef(false);
  const requestSequence = useRef(0);
  const questionVerifiedAt = useRef(0);
  const mutationController = useRef<AbortController | null>(
    null,
  );

  const permissions = directory.permissions;
  const capabilities = directory.capabilities;

  const authorized =
    connected &&
    !blocked &&
    permissions.internships &&
    permissions.manageInternshipTasks && permissions.students && permissions.manageInternshipPlacement;

  const canCreate =
    authorized &&
    capabilities.createQuestion &&
    !catalogLoading &&
    !catalogError &&
    domains.length > 0;

  const canEdit =
    authorized &&
    capabilities.updateQuestion &&
    !catalogLoading &&
    !catalogError;

  const canPublish =
    authorized &&
    permissions.settings &&
    capabilities.publishQuestion;

  const canArchive =
    authorized &&
    permissions.settings &&
    capabilities.archiveQuestion;

  const selectedDomain = useMemo(
    () =>
      domains.find(
        (item) =>
          domainKey(item.name) === domainKey(form.domain),
      ),
    [domains, form.domain],
  );

  const clearAccess = useCallback((message: string) => {
    blockedRef.current = true;
    mutationController.current?.abort();
    setBlocked(true);
    setConnected(false);
    setDirectory(EMPTY_DIRECTORY);
    setDomains([]);
    setFormOpen(false);
    setConfirmation(null);
    setEditing(null);
    setForm(createEmptyForm());
    setNotice("");
    setError(message);
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      mutationController.current?.abort();
    };
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search.trim().slice(0, 120));
      setPage(1);
    }, 350);

    return () => window.clearTimeout(timeout);
  }, [search]);

  useEffect(() => {
    if (blockedRef.current) {
      return;
    }

    const controller = new AbortController();
    let active = true;
    let timedOut = false;

    setCatalogLoading(true);
    setCatalogError("");

    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 30000);

    async function run() {
      try {
        const next = await loadDomains(controller.signal);

        if (
          active &&
          !controller.signal.aborted &&
          !blockedRef.current
        ) {
          setDomains(next);
        }
      } catch (caught) {
        if (!active || blockedRef.current) {
          return;
        }

        if (
          caught instanceof ApiError &&
          [401, 403].includes(caught.status)
        ) {
          clearAccess(caught.message);
          return;
        }

        if (!controller.signal.aborted || timedOut) {
          setDomains([]);

          setCatalogError(
            timedOut
              ? "Internship catalog request timed out."
              : caught instanceof Error
                ? caught.message
                : "Unable to load active internship domains.",
          );
        }
      } finally {
        window.clearTimeout(timeout);

        if (active) {
          setCatalogLoading(false);
        }
      }
    }

    void run();

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [refreshKey, clearAccess]);

  useEffect(() => {
    if (blockedRef.current) {
      return;
    }

    const controller = new AbortController();
    const sequence = ++requestSequence.current;

    let active = true;
    let timedOut = false;

    setLoading(true);
    setError("");
    setConnected(false);

    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 25000);

    async function run() {
      const params = new URLSearchParams({
        page: String(page),
        limit: "12",
      });

      if (debouncedSearch) {
        params.set("search", debouncedSearch);
      }

      if (domainFilter) {
        params.set("domain", domainFilter);
      }

      if (categoryFilter) {
        params.set("category", categoryFilter);
      }

      if (difficultyFilter) {
        params.set("difficulty", difficultyFilter);
      }

      if (statusFilter) {
        params.set("status", statusFilter);
      }

      if (planFilter) {
        params.set("planCode", planFilter);
      }

      try {
        const payload = await requestJson(
          `${API}?${params.toString()}`,
          { signal: controller.signal },
        );

        const next = parseDirectory(payload);

        if (
          !active ||
          controller.signal.aborted ||
          blockedRef.current ||
          sequence !== requestSequence.current
        ) {
          return;
        }

        if (
          !next.permissions.internships ||
          !next.permissions.manageInternshipTasks || !next.permissions.students || !next.permissions.manageInternshipPlacement
        ) {
          clearAccess(
            "Interview preparation access has not been granted by Main Admin.",
          );
          return;
        }

        questionVerifiedAt.current = Date.now();
        setDirectory(next);
        setConnected(true);

        if (next.totalPages > 0 && page > next.totalPages) {
          setPage(next.totalPages);
        }
      } catch (caught) {
        if (
          !active ||
          blockedRef.current ||
          sequence !== requestSequence.current
        ) {
          return;
        }

        if (
          caught instanceof ApiError &&
          [401, 403].includes(caught.status)
        ) {
          clearAccess(caught.message);
          return;
        }

        if (!controller.signal.aborted || timedOut) {
          setDirectory(EMPTY_DIRECTORY);
          setConnected(false);

          setError(
            timedOut
              ? "Placement API request timed out."
              : caught instanceof Error
                ? caught.message
                : "Unable to load interview questions.",
          );
        }
      } finally {
        window.clearTimeout(timeout);

        if (
          active &&
          sequence === requestSequence.current
        ) {
          setLoading(false);
        }
      }
    }

    void run();

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [
    page,
    debouncedSearch,
    domainFilter,
    categoryFilter,
    difficultyFilter,
    statusFilter,
    planFilter,
    refreshKey,
    clearAccess,
  ]);

  const previewQuestions = useMemo(
    () =>
      directory.questions.filter(
        (item) =>
          item.status === "published" &&
          domainKey(item.domain) === domainKey(previewDomain) &&
          item.eligiblePlanCodes.includes(previewPlan),
      ),
    [directory.questions, previewDomain, previewPlan],
  );

  useEffect(() => {
    const check = () => {
      if (!blockedRef.current && !mutationRef.current && questionVerifiedAt.current && Date.now() - questionVerifiedAt.current > 90000) {
        questionVerifiedAt.current = 0; setConnected(false); setDirectory(EMPTY_DIRECTORY); setRefreshKey(v => v + 1);
      }
    };
    const timer = window.setInterval(check, 15000);
    window.addEventListener("focus", check);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", check); };
  }, []);

  function refresh() {
    if (blockedRef.current || mutationRef.current) {
      return;
    }

    setNotice("");
    setRefreshKey((value) => value + 1);
  }

  function updateField<K extends keyof QuestionForm>(
    key: K,
    value: QuestionForm[K],
  ) {
    setForm((previous) => ({
      ...previous,
      [key]: value,
    }));

    setFormErrors([]);
  }

  function openCreate() {
    if (!canCreate || mutationRef.current) {
      return;
    }

    setEditing(null);
    setForm(createEmptyForm());
    setFormErrors([]);
    setNotice("");
    setFormOpen(true);
  }

  function openEdit(item: Question) {
    if (
      !canEdit ||
      mutationRef.current ||
      item.status === "archived"
    ) {
      return;
    }

    setEditing(item);

    setForm({
      question: item.question,
      answer: item.answer,
      answeringTips: item.answeringTips,
      exampleAnswer: item.exampleAnswer,
      commonMistakes: item.commonMistakes,
      domain: item.domain,
      topic: item.topic,
      category: item.category,
      difficulty: item.difficulty,
      eligiblePlanCodes: [...item.eligiblePlanCodes],
    });

    setFormErrors([]);
    setNotice("");
    setFormOpen(true);
  }

  function closeForm() {
    if (mutationRef.current) {
      return;
    }

    setFormOpen(false);
    setEditing(null);
    setForm(createEmptyForm());
    setFormErrors([]);
  }

  function togglePlan(code: PlanCode) {
    if (!selectedDomain?.plans.includes(code)) {
      return;
    }

    setForm((previous) => ({
      ...previous,
      eligiblePlanCodes:
        previous.eligiblePlanCodes.includes(code)
          ? previous.eligiblePlanCodes.filter(
              (item) => item !== code,
            )
          : [...previous.eligiblePlanCodes, code],
    }));

    setFormErrors([]);
  }

  async function saveQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      mutationRef.current ||
      Date.now() - questionVerifiedAt.current > 90000 ||
      blockedRef.current ||
      (editing ? !canEdit : !canCreate)
    ) {
      return;
    }

    const errors = validateForm(form, domains);

    if (errors.length > 0) {
      setFormErrors(errors);
      return;
    }

    mutationRef.current = true;
    setSaving(true);
    setFormErrors([]);
    setNotice("");

    const controller = new AbortController();
    mutationController.current = controller;

    const timeout = window.setTimeout(
      () => controller.abort(),
      30000,
    );

    const question = {
      question: form.question.trim(),
      answer: form.answer.trim(),
      answeringTips: form.answeringTips.trim(),
      exampleAnswer: form.exampleAnswer.trim(),
      commonMistakes: form.commonMistakes.trim(),
      domain: selectedDomain?.name ?? form.domain,
      topic: form.topic.trim(),
      category: form.category,
      difficulty: form.difficulty,
      eligiblePlanCodes: form.eligiblePlanCodes,
    };

    try {
      await requestJson(API, {
        method: editing ? "PATCH" : "POST",
        signal: controller.signal,
        body: JSON.stringify(
          editing
            ? {
                action: "update-question",
                questionId: editing.id,
                expectedUpdatedAt: editing.updatedAt,
                question,
              }
            : {
                action: "create-question",
                question,
              },
        ),
      });

      if (!mountedRef.current || blockedRef.current) {
        return;
      }

      setNotice(
        editing
          ? "Question updated successfully."
          : "Interview question saved as a draft.",
      );

      setFormOpen(false);
      setEditing(null);
      setForm(createEmptyForm());
      setTab("questions");
      setPage(1);
      setRefreshKey((value) => value + 1);
    } catch (caught) {
      if (!mountedRef.current) {
        return;
      }

      if (
        caught instanceof ApiError &&
        [401, 403].includes(caught.status)
      ) {
        clearAccess(caught.message);
        return;
      }

      if (controller.signal.aborted || caught instanceof ApiError && caught.status === 409) { setConnected(false); setRefreshKey(v => v + 1); setFormOpen(false); }
      setFormErrors([
        controller.signal.aborted
          ? "The request timed out. Refresh the directory before retrying."
          : caught instanceof Error
            ? caught.message
            : "Question could not be saved.",
      ]);
    } finally {
      window.clearTimeout(timeout);
      mutationRef.current = false;
      mutationController.current = null;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  async function confirmAction() {
    if (
      !confirmation ||
      Date.now() - questionVerifiedAt.current > 90000 ||
      mutationRef.current ||
      blockedRef.current
    ) {
      return;
    }

    const { item, action } = confirmation;

    if (
      (action === "publish-question" &&
        (!canPublish || item.status !== "draft")) ||
      (action === "archive-question" &&
        (!canArchive || item.status === "archived"))
    ) {
      return;
    }

    mutationRef.current = true;
    setBusyId(item.id);
    setError("");
    setNotice("");

    const controller = new AbortController();
    mutationController.current = controller;

    const timeout = window.setTimeout(
      () => controller.abort(),
      30000,
    );

    try {
      await requestJson(API, {
        method: "PATCH",
        signal: controller.signal,
        body: JSON.stringify({
          action,
          questionId: item.id,
          expectedUpdatedAt: item.updatedAt,
        }),
      });

      if (!mountedRef.current || blockedRef.current) {
        return;
      }

      setConfirmation(null);

      setNotice(
        action === "publish-question"
          ? "Interview question published successfully."
          : "Interview question archived successfully.",
      );

      setRefreshKey((value) => value + 1);
    } catch (caught) {
      if (!mountedRef.current) {
        return;
      }

      if (
        caught instanceof ApiError &&
        [401, 403].includes(caught.status)
      ) {
        clearAccess(caught.message);
        return;
      }

      setConfirmation(null);
      if (controller.signal.aborted || caught instanceof ApiError && caught.status === 409) { setConnected(false); setRefreshKey(v => v + 1); }

      setError(
        controller.signal.aborted
          ? "Request timed out. Refresh before retrying."
          : caught instanceof Error
            ? caught.message
            : "The operation failed.",
      );
    } finally {
      window.clearTimeout(timeout);
      mutationRef.current = false;
      mutationController.current = null;

      if (mountedRef.current) {
        setBusyId("");
      }
    }
  }

  function resetFilters() {
    setSearch("");
    setDebouncedSearch("");
    setDomainFilter("");
    setCategoryFilter("");
    setDifficultyFilter("");
    setStatusFilter("");
    setPlanFilter("");
    setPage(1);
  }

  useEffect(() => {
    if (!formOpen && !confirmation) {
      return;
    }

    function handleEscape(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !mutationRef.current
      ) {
        setFormOpen(false);
        setConfirmation(null);
      }
    }

    document.addEventListener("keydown", handleEscape);

    return () =>
      document.removeEventListener(
        "keydown",
        handleEscape,
      );
  }, [formOpen, confirmation]);

  const stats = [
    {
      label: "Total questions",
      value: directory.statistics.total,
      icon: BookOpen,
      color: "bg-blue-50 text-blue-700",
    },
    {
      label: "Published questions",
      value: directory.statistics.published,
      icon: CheckCircle2,
      color: "bg-emerald-50 text-emerald-700",
    },
    {
      label: "Draft questions",
      value: directory.statistics.draft,
      icon: Pencil,
      color: "bg-amber-50 text-amber-700",
    },
    {
      label: "Active domains",
      value:
        catalogLoading || catalogError || blocked
          ? null
          : domains.length,
      icon: Code2,
      color: "bg-violet-50 text-violet-700",
    },
  ];

  return (
    <main className="min-h-screen bg-[#f5f7fb] text-slate-900">
      <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">
        <header className="relative overflow-hidden rounded-[30px] bg-gradient-to-br from-[#102a56] via-[#17458a] to-[#2468c8] p-6 text-white shadow-xl sm:p-8">
          <div className="pointer-events-none absolute -right-20 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl" />

          <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest">
                <GraduationCap size={15} />
                Student Operations
              </div>

              <h1 className="mt-4 text-2xl font-bold tracking-tight sm:text-4xl">
                Placement & Interview Preparation
              </h1>

              <p className="mt-3 max-w-2xl text-sm leading-7 text-blue-100">
                Manage domain-specific interview questions,
                professional answers and preparation resources
                for eligible internship students.
              </p>

              <div className="mt-5 flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-[11px]">
                  <ShieldCheck size={14} />
                  Main Admin controlled access
                </span>

                <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-[11px]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      connected
                        ? "bg-emerald-300"
                        : loading
                          ? "bg-amber-300"
                          : "bg-rose-300"
                    }`}
                  />

                  {connected
                    ? "API connected"
                    : loading
                      ? "Connecting"
                      : "API unavailable"}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={loading || blocked || saving}
                onClick={refresh}
                className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-xs font-bold transition hover:bg-white/20 disabled:opacity-50"
              >
                <RefreshCw
                  size={16}
                  className={loading ? "animate-spin" : ""}
                />
                Refresh
              </button>

              <button
                type="button"
                disabled={!canCreate || saving}
                onClick={openCreate}
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-xs font-bold text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus size={17} />
                Add interview question
              </button>
            </div>
          </div>
        </header>

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800"
          >
            <AlertCircle
              size={20}
              className="mt-0.5 shrink-0"
            />

            <div className="flex-1">
              <p className="text-sm font-bold">
                Placement workspace unavailable
              </p>

              <p className="mt-1 text-xs leading-6">
                {error}
              </p>
            </div>

            {!blocked && (
              <button
                type="button"
                onClick={refresh}
                className="text-xs font-bold underline"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {catalogError && !blocked && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900">
            {catalogError} Question creation and editing
            remain disabled until the catalog is available.
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="mt-5 flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800"
          >
            <CheckCircle2 size={19} />

            <p className="flex-1 text-sm font-medium">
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

        <section className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((item) => {
            const Icon = item.icon;

            return (
              <article
                key={item.label}
                className="placement-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex items-start justify-between">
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

                <p className="mt-3 text-[10px] text-slate-400">
                  {connected
                    ? "Server-reported information"
                    : "Awaiting verified API response"}
                </p>
              </article>
            );
          })}
        </section>

        <section className="mt-6 grid gap-4 md:grid-cols-3">
          {PLANS.map((plan) => (
            <article
              key={plan.code}
              className="placement-card rounded-2xl border border-blue-100 bg-gradient-to-br from-white to-blue-50 p-5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-blue-700">
                  {plan.name} Internship
                </span>

                <GraduationCap
                  size={20}
                  className="text-blue-500"
                />
              </div>

              <div className="mt-3 flex items-end justify-between">
                <p className="text-2xl font-bold">
                  ₹{plan.amount.toLocaleString("en-IN")}
                </p>

                <span className="rounded-full bg-blue-100 px-3 py-1 text-[10px] font-bold text-blue-700">
                  {plan.days} Days
                </span>
              </div>

              <p className="mt-3 text-xs text-slate-500">
                Eligible domains:{" "}
                <strong>
                  {catalogLoading || catalogError || blocked
                    ? "—"
                    : domains.filter((domain) =>
                        domain.plans.includes(plan.code),
                      ).length}
                </strong>
              </p>
            </article>
          ))}
        </section>

        <nav
          aria-label="Placement workspace"
          className="mt-7 flex flex-wrap gap-2"
        >
          {[
            {
              id: "overview" as const,
              label: "Overview",
              icon: Activity,
            },
            {
              id: "questions" as const,
              label: "Interview Question Bank",
              icon: BookOpen,
            },
            {
              id: "opportunities" as const,
              label: "Job Opportunities",
              icon: BriefcaseBusiness,
            },
            {
              id: "applications" as const,
              label: "Student Applications",
              icon: Users,
            },
            {
              id: "preview" as const,
              label: "Student Dashboard Preview (Current Page)",
              icon: Eye,
            },
          ].map((item) => {
            const Icon = item.icon;

            return (
              <button
                key={item.id}
                type="button"
                disabled={saving || Boolean(busyId)}
                aria-pressed={tab === item.id}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-3 text-xs font-bold transition ${
                  tab === item.id
                    ? "bg-blue-600 text-white shadow-md"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-blue-50"
                }`}
              >
                <Icon size={16} />
                {item.label}
              </button>
            );
          })}
        </nav>

        {(tab === "opportunities" || tab === "applications") && authorized && <PlacementWorkspace key={tab} view={tab} domains={catalogLoading || catalogError ? [] : domains} onDenied={clearAccess} />}

        {tab === "overview" && (
          <section className="mt-6 space-y-6">
            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-blue-50 p-3 text-blue-700">
                  <Target size={23} />
                </div>

                <div>
                  <h2 className="text-lg font-bold">
                    Interview preparation workflow
                  </h2>

                  <p className="mt-1 text-xs text-slate-500">
                    Domain-based preparation and controlled
                    publication.
                  </p>
                </div>
              </div>

              <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  {
                    title: "Select domain",
                    description:
                      "Choose an active internship domain and eligible plans.",
                    icon: Code2,
                  },
                  {
                    title: "Prepare questions",
                    description:
                      "Add interview questions, answers and practical guidance.",
                    icon: BookOpen,
                  },
                  {
                    title: "Review and publish",
                    description:
                      "Publish content using authorized server permissions.",
                    icon: ShieldCheck,
                  },
                  {
                    title: "Student preparation",
                    description:
                      "Deliver published resources through the student API.",
                    icon: Users,
                  },
                ].map((item, index) => {
                  const Icon = item.icon;

                  return (
                    <article
                      key={item.title}
                      className="rounded-2xl border border-slate-100 bg-slate-50 p-5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold tracking-widest text-blue-600">
                          STEP 0{index + 1}
                        </span>

                        <Icon
                          size={20}
                          className="text-slate-400"
                        />
                      </div>

                      <h3 className="mt-4 text-sm font-bold">
                        {item.title}
                      </h3>

                      <p className="mt-2 text-xs leading-6 text-slate-500">
                        {item.description}
                      </p>
                    </article>
                  );
                })}
              </div>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-bold">
                Interview categories
              </h2>

              <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {CATEGORIES.map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => {
                      resetFilters();
                      setCategoryFilter(category);
                      setTab("questions");
                    }}
                    className="group rounded-2xl border border-slate-200 bg-white p-5 text-left transition hover:border-blue-300 hover:bg-blue-50 hover:shadow-md motion-safe:hover:-translate-y-1"
                  >
                    {category === "TECHNICAL" ? (
                      <Code2
                        size={25}
                        className="text-blue-600"
                      />
                    ) : (
                      <MessageCircle
                        size={25}
                        className="text-violet-600"
                      />
                    )}

                    <h3 className="mt-4 text-sm font-bold">
                      {CATEGORY_LABELS[category]}
                    </h3>

                    <p className="mt-2 text-xs text-slate-500">
                      Manage preparation questions
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-blue-100 bg-blue-50 p-5">
              <div className="flex items-center gap-2 text-blue-800">
                <ShieldCheck size={20} />

                <h3 className="text-sm font-bold">
                  Student Dashboard integration
                </h3>
              </div>

              <p className="mt-3 text-xs leading-6 text-blue-900">
                {capabilities.studentDashboard
                  ? "The backend advertises student dashboard support. Published resources must still be filtered by the authenticated student's enrollment and plan on the server."
                  : "Student dashboard delivery has not been enabled by the backend. The preview is an administrator-only representation of the intended card layout."}
              </p>
            </div>
          </section>
        )}

        {tab === "questions" && (
          <section className="mt-6">
            <div className="rounded-3xl border border-slate-200 bg-white p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-bold">
                    Interview Question Bank
                  </h2>

                  <p className="mt-1 text-xs text-slate-500">
                    Search and manage domain-wise interview
                    preparation content.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={!canCreate || saving}
                  onClick={openCreate}
                  className={PRIMARY_BUTTON}
                >
                  <Plus size={16} />
                  Add question
                </button>
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <div className="relative">
                  <Search
                    size={17}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />

                  <input
                    value={search}
                    maxLength={120}
                    onChange={(event) =>
                      setSearch(event.target.value)
                    }
                    placeholder="Search questions or topics..."
                    aria-label="Search interview questions"
                    className={`${FIELD_CLASS} pl-10`}
                  />
                </div>

                <select
                  value={domainFilter}
                  aria-label="Filter by domain"
                  onChange={(event) => {
                    setDomainFilter(event.target.value);
                    setPage(1);
                  }}
                  className={FIELD_CLASS}
                >
                  <option value="">All domains</option>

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
                  value={categoryFilter}
                  aria-label="Filter by interview category"
                  onChange={(event) => {
                    setCategoryFilter(event.target.value);
                    setPage(1);
                  }}
                  className={FIELD_CLASS}
                >
                  <option value="">All categories</option>

                  {CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </select>

                <select
                  value={difficultyFilter}
                  aria-label="Filter by difficulty"
                  onChange={(event) => {
                    setDifficultyFilter(event.target.value);
                    setPage(1);
                  }}
                  className={FIELD_CLASS}
                >
                  <option value="">All difficulties</option>

                  {DIFFICULTIES.map((difficulty) => (
                    <option
                      key={difficulty}
                      value={difficulty}
                    >
                      {difficulty}
                    </option>
                  ))}
                </select>

                <select
                  value={planFilter}
                  aria-label="Filter by internship plan"
                  onChange={(event) => {
                    setPlanFilter(event.target.value);
                    setPage(1);
                  }}
                  className={FIELD_CLASS}
                >
                  <option value="">All plans</option>

                  {PLANS.map((plan) => (
                    <option key={plan.code} value={plan.code}>
                      {plan.name} · {plan.days} Days
                    </option>
                  ))}
                </select>

                <select
                  value={statusFilter}
                  aria-label="Filter by publication status"
                  onChange={(event) => {
                    setStatusFilter(event.target.value);
                    setPage(1);
                  }}
                  className={FIELD_CLASS}
                >
                  <option value="">All statuses</option>

                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mt-4 flex items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  {connected
                    ? `${directory.total} matching questions`
                    : "Question directory unavailable"}
                </p>

                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-xs font-bold text-blue-600 hover:underline"
                >
                  Reset filters
                </button>
              </div>
            </div>

            {loading ? (
              <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {Array.from({ length: 6 }, (_, index) => (
                  <div
                    key={index}
                    className="h-64 animate-pulse rounded-3xl border border-slate-200 bg-white p-5 motion-reduce:animate-none"
                  >
                    <div className="h-12 w-12 rounded-xl bg-slate-100" />
                    <div className="mt-6 h-4 w-3/4 rounded bg-slate-100" />
                    <div className="mt-3 h-4 w-full rounded bg-slate-100" />
                    <div className="mt-3 h-4 w-1/2 rounded bg-slate-100" />
                  </div>
                ))}
              </div>
            ) : !authorized ? (
              <div className="mt-5 rounded-3xl border border-slate-200 bg-white p-12 text-center">
                <LockKeyhole
                  size={36}
                  className="mx-auto text-slate-400"
                />

                <h3 className="mt-4 font-bold">
                  Question bank unavailable
                </h3>

                <p className="mt-2 text-sm text-slate-500">
                  A verified session and authorized placement
                  API are required.
                </p>
              </div>
            ) : directory.questions.length === 0 ? (
              <div className="mt-5 rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center">
                <BookOpen
                  size={38}
                  className="mx-auto text-blue-400"
                />

                <h3 className="mt-4 font-bold">
                  No interview questions found
                </h3>

                <p className="mt-2 text-sm text-slate-500">
                  Create a question or change the selected
                  filters.
                </p>

                <button
                  type="button"
                  disabled={!canCreate}
                  onClick={openCreate}
                  className={`${PRIMARY_BUTTON} mt-5`}
                >
                  <Plus size={16} />
                  Create question
                </button>
              </div>
            ) : (
              <>
                <div className="mt-5 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                  {directory.questions.map((item) => (
                    <QuestionCard
                      key={`${item.id}:${item.updatedAt}`}
                      item={item}
                      canEdit={canEdit}
                      canPublish={canPublish}
                      canArchive={canArchive}
                      busy={saving || Boolean(busyId)}
                      onEdit={() => openEdit(item)}
                      onPublish={() =>
                        setConfirmation({
                          item,
                          action: "publish-question",
                        })
                      }
                      onArchive={() =>
                        setConfirmation({
                          item,
                          action: "archive-question",
                        })
                      }
                    />
                  ))}
                </div>

                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">
                    Page {directory.page} of{" "}
                    {Math.max(1, directory.totalPages)}
                  </p>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={page <= 1 || loading}
                      onClick={() =>
                        setPage((value) =>
                          Math.max(1, value - 1),
                        )
                      }
                      className={SECONDARY_BUTTON}
                    >
                      <ChevronLeft size={16} />
                      Previous
                    </button>

                    <button
                      type="button"
                      disabled={
                        page >= directory.totalPages ||
                        loading
                      }
                      onClick={() =>
                        setPage((value) => value + 1)
                      }
                      className={SECONDARY_BUTTON}
                    >
                      Next
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {tab === "preview" && (
          <section className="mt-6">
            <div className="rounded-3xl border border-violet-100 bg-gradient-to-br from-violet-50 to-white p-6">
              <div className="flex items-center gap-3">
                <span className="rounded-2xl bg-violet-100 p-3 text-violet-700">
                  <Sparkles size={25} />
                </span>

                <div>
                  <h2 className="text-xl font-bold">
                    Student Interview Preparation
                  </h2>

                  <p className="mt-1 text-xs text-slate-500">
                    Administrator preview of animated student
                    question cards.
                  </p>
                </div>
              </div>

              <div className="mt-5 grid gap-3 md:grid-cols-2">
                <select
                  value={previewDomain}
                  aria-label="Preview student domain"
                  onChange={(event) =>
                    setPreviewDomain(event.target.value)
                  }
                  className={FIELD_CLASS}
                >
                  <option value="">Select student domain</option>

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
                  value={previewPlan}
                  aria-label="Preview student plan"
                  onChange={(event) => {
                    if (isPlanCode(event.target.value)) {
                      setPreviewPlan(event.target.value);
                    }
                  }}
                  className={FIELD_CLASS}
                >
                  {PLANS.map((plan) => (
                    <option key={plan.code} value={plan.code}>
                      {plan.name} · {plan.days} Days
                    </option>
                  ))}
                </select>
              </div>

              <p className="mt-4 text-xs leading-6 text-violet-800">
                This preview uses published questions from the
                currently loaded admin directory page. It does
                not impersonate a student or verify individual
                enrollment eligibility.
              </p>
            </div>

            {authorized &&
            previewDomain &&
            previewQuestions.length > 0 ? (
              <div className="mt-5 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                {previewQuestions.map((item) => (
                  <QuestionCard
                    key={`preview:${item.id}:${item.updatedAt}`}
                    item={item}
                    preview
                  />
                ))}
              </div>
            ) : (
              <div className="mt-5 rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center">
                <Eye
                  size={36}
                  className="mx-auto text-slate-400"
                />

                <h3 className="mt-4 font-bold">
                  No matching preview cards
                </h3>

                <p className="mt-2 text-sm text-slate-500">
                  Select a domain and plan with published
                  questions in the loaded directory.
                </p>
              </div>
            )}
          </section>
        )}

        <footer className="mt-8 flex flex-wrap justify-between gap-3 border-t border-slate-200 py-5 text-[10px] text-slate-400">
          <span>
            CyberNet Careers · Placement & Interview Preparation
          </span>

          <span>
            Domain-based learning · Main Admin controlled access
          </span>
        </footer>
      </div>

      {formOpen && authorized && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:p-6">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="question-form-title"
            className="placement-dialog flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
          >
            <header className="flex items-center justify-between gap-4 border-b border-slate-200 p-5 sm:p-6">
              <div>
                <h2
                  id="question-form-title"
                  className="text-xl font-bold"
                >
                  {editing
                    ? "Edit interview question"
                    : "Create interview question"}
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  Prepare structured answers and domain-specific
                  interview guidance.
                </p>
              </div>

              <button
                type="button"
                aria-label="Close question editor"
                disabled={saving}
                onClick={closeForm}
                className="rounded-xl bg-slate-100 p-2 text-slate-600 hover:bg-slate-200 disabled:opacity-50"
              >
                <X size={20} />
              </button>
            </header>

            <form
              onSubmit={saveQuestion}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="space-y-5 overflow-y-auto p-5 sm:p-6">
                {formErrors.length > 0 && (
                  <div
                    role="alert"
                    className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs leading-6 text-rose-800"
                  >
                    {formErrors.map((message) => (
                      <p key={message}>{message}</p>
                    ))}
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-2 block text-xs font-bold text-slate-700">
                      Internship domain
                    </span>

                    <select
                      required
                      disabled={saving}
                      value={form.domain}
                      onChange={(event) => {
                        setForm((previous) => ({
                          ...previous,
                          domain: event.target.value,
                          eligiblePlanCodes: [],
                        }));

                        setFormErrors([]);
                      }}
                      className={FIELD_CLASS}
                    >
                      <option value="">Select active domain</option>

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

                  <label className="block">
                    <span className="mb-2 block text-xs font-bold text-slate-700">
                      Interview topic
                    </span>

                    <input
                      required
                      minLength={2}
                      maxLength={150}
                      disabled={saving}
                      value={form.topic}
                      onChange={(event) =>
                        updateField("topic", event.target.value)
                      }
                      placeholder="React, JavaScript, Communication..."
                      className={FIELD_CLASS}
                    />
                  </label>

                  <label className="block">
                    <span className="mb-2 block text-xs font-bold text-slate-700">
                      Interview category
                    </span>

                    <select
                      value={form.category}
                      disabled={saving}
                      onChange={(event) => {
                        if (isCategory(event.target.value)) {
                          updateField(
                            "category",
                            event.target.value,
                          );
                        }
                      }}
                      className={FIELD_CLASS}
                    >
                      {CATEGORIES.map((category) => (
                        <option key={category} value={category}>
                          {CATEGORY_LABELS[category]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-2 block text-xs font-bold text-slate-700">
                      Difficulty level
                    </span>

                    <select
                      value={form.difficulty}
                      disabled={saving}
                      onChange={(event) => {
                        if (isDifficulty(event.target.value)) {
                          updateField(
                            "difficulty",
                            event.target.value,
                          );
                        }
                      }}
                      className={FIELD_CLASS}
                    >
                      {DIFFICULTIES.map((difficulty) => (
                        <option
                          key={difficulty}
                          value={difficulty}
                        >
                          {difficulty}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <fieldset disabled={saving}>
                  <legend className="mb-3 text-xs font-bold text-slate-700">
                    Eligible internship plans
                  </legend>

                  <div className="grid gap-3 sm:grid-cols-3">
                    {PLANS.map((plan) => {
                      const available =
                        selectedDomain?.plans.includes(
                          plan.code,
                        ) === true;

                      const selected =
                        form.eligiblePlanCodes.includes(
                          plan.code,
                        );

                      return (
                        <button
                          key={plan.code}
                          type="button"
                          disabled={!available || saving}
                          aria-pressed={selected}
                          onClick={() => togglePlan(plan.code)}
                          className={`rounded-2xl border p-4 text-left transition ${
                            selected
                              ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100"
                              : "border-slate-200 bg-white"
                          } disabled:cursor-not-allowed disabled:opacity-40`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold">
                              {plan.name}
                            </span>

                            {selected && (
                              <CheckCircle2
                                size={17}
                                className="text-blue-600"
                              />
                            )}
                          </div>

                          <p className="mt-2 text-xl font-bold">
                            ₹{plan.amount.toLocaleString("en-IN")}
                          </p>

                          <p className="mt-1 text-[11px] text-slate-500">
                            {plan.days} Days
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                {(
                  [
                    {
                      key: "question",
                      label: "Interview question",
                      placeholder:
                        "Enter the question students should prepare...",
                      rows: 3,
                      maxLength: 1000,
                      minLength: 10,
                      required: true,
                    },
                    {
                      key: "answer",
                      label: "Model answer",
                      placeholder:
                        "Explain the correct concepts and recommended response...",
                      rows: 7,
                      maxLength: 12000,
                      minLength: 20,
                      required: true,
                    },
                    {
                      key: "answeringTips",
                      label: "How to answer professionally",
                      placeholder:
                        "Explain the response structure, communication approach and key points...",
                      rows: 5,
                      maxLength: 5000,
                      minLength: 0,
                      required: false,
                    },
                    {
                      key: "exampleAnswer",
                      label: "Example interview response",
                      placeholder:
                        "Provide a sample response students can personalize...",
                      rows: 5,
                      maxLength: 8000,
                      minLength: 0,
                      required: false,
                    },
                    {
                      key: "commonMistakes",
                      label: "Common mistakes to avoid",
                      placeholder:
                        "Describe incorrect concepts and weak interview responses...",
                      rows: 4,
                      maxLength: 5000,
                      minLength: 0,
                      required: false,
                    },
                  ] as const
                ).map((field) => (
                  <label key={field.key} className="block">
                    <span className="mb-2 flex justify-between gap-3 text-xs font-bold text-slate-700">
                      {field.label}

                      <span className="font-normal text-slate-400">
                        {form[field.key].length}/
                        {field.maxLength}
                      </span>
                    </span>

                    <textarea
                      required={field.required}
                      minLength={field.minLength}
                      maxLength={field.maxLength}
                      rows={field.rows}
                      disabled={saving}
                      value={form[field.key]}
                      placeholder={field.placeholder}
                      onChange={(event) =>
                        updateField(
                          field.key,
                          event.target.value,
                        )
                      }
                      className={`${FIELD_CLASS} resize-y leading-7`}
                    />
                  </label>
                ))}

                <div className="flex items-start gap-3 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-blue-800">
                  <ShieldCheck
                    size={20}
                    className="mt-0.5 shrink-0"
                  />

                  <p className="text-xs leading-6">
                    New questions are submitted for draft
                    creation. Publication requires a separate
                    authorized action. Student eligibility must
                    be verified by the backend before delivery.
                  </p>
                </div>
              </div>

              <footer className="flex flex-wrap justify-end gap-3 border-t border-slate-200 bg-white p-5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeForm}
                  className={SECONDARY_BUTTON}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={
                    saving ||
                    (editing ? !canEdit : !canCreate)
                  }
                  className={PRIMARY_BUTTON}
                >
                  {saving ? (
                    <Loader2
                      size={16}
                      className="animate-spin"
                    />
                  ) : (
                    <CheckCircle2 size={16} />
                  )}

                  {saving
                    ? "Saving..."
                    : editing
                      ? "Save changes"
                      : "Save draft question"}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {confirmation && authorized && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirmation-title"
            className="placement-dialog w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
              <ShieldCheck size={25} />
            </div>

            <h2
              id="confirmation-title"
              className="mt-4 text-xl font-bold"
            >
              {confirmation.action === "publish-question"
                ? "Publish interview question?"
                : "Archive interview question?"}
            </h2>

            <p className="mt-3 break-words rounded-xl bg-slate-50 p-4 text-sm font-semibold leading-6">
              {confirmation.item.question}
            </p>

            <p className="mt-4 text-xs leading-6 text-slate-500">
              {confirmation.action === "publish-question"
                ? "Publication makes this question available for eligible student delivery when the student-facing integration is enabled."
                : "Archiving requests removal from active student preparation content while preserving the administrative record."}
            </p>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => setConfirmation(null)}
                className={SECONDARY_BUTTON}
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={
                  Boolean(busyId) ||
                  (confirmation.action === "publish-question"
                    ? !canPublish
                    : !canArchive)
                }
                onClick={() => void confirmAction()}
                className={PRIMARY_BUTTON}
              >
                {busyId && (
                  <Loader2
                    size={15}
                    className="animate-spin"
                  />
                )}

                Confirm
              </button>
            </div>
          </section>
        </div>
      )}

      <style jsx global>{`
        @keyframes placement-card-enter {
          from {
            opacity: 0;
            transform: translateY(12px);
          }

          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        @keyframes placement-answer-enter {
          from {
            opacity: 0;
            transform: translateY(-6px);
          }

          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        @keyframes placement-dialog-enter {
          from {
            opacity: 0;
            transform: scale(0.97);
          }

          to {
            opacity: 1;
            transform: scale(1);
          }
        }

        .placement-card {
          animation: placement-card-enter 0.4s ease-out both;
        }

        .placement-answer {
          animation: placement-answer-enter 0.25s ease-out both;
        }

        .placement-dialog {
          animation: placement-dialog-enter 0.2s ease-out both;
        }

        @media (prefers-reduced-motion: reduce) {
          .placement-card,
          .placement-answer,
          .placement-dialog {
            animation: none !important;
            transition: none !important;
            transform: none !important;
          }
        }
      `}</style>
    </main>
  );
}