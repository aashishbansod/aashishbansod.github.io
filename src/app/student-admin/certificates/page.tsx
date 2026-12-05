"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Award,
  BadgeCheck,
  CheckCircle2,
  Clock3,
  FileCheck2,
  FileText,
  GraduationCap,
  LockKeyhole,
  Mail,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  Users,
  X,
  CircleAlert,
  ArrowLeft,
  ArrowRight,
  Download,
  Eye,
  Send,
  Ban,
} from "lucide-react";

type JsonRecord = Record<string, unknown>;

type Stage =
  | "eligible"
  | "form_unlocked"
  | "form_submitted"
  | "form_verified"
  | "issued"
  | "revoked"
  | "expired"
  | "pending"
  | "unknown";

type Action =
  | "approve-eligibility"
  | "verify-form"
  | "return-form"
  | "upload-certificate"
  | "send-email"
  | "revoke";

type CertificateRecord = {
  id: string;
  certificateId: string;
  studentId: string;
  operationsStudentId: string;
  studentName: string;
  email: string;
  domain: string;
  planCode: string;
  durationDays: number | null;
  progress: number | null;
  eligibilityVerified: boolean;
  paymentVerified: boolean;
  internshipCompleted: boolean;
  operationsApproved: boolean;
  stage: Stage;
  status: string;
  formUnlocked: boolean;
  formVerified: boolean;
  form: {
    fullName: string;
    internId: string;
    email: string;
    institution: string;
    qualification: string;
    remarks: string;
    submittedAt: string;
  } | null;
  startedAt: string;
  completedAt: string;
  issueDate: string;
  updatedAt: string;
  emailStatus: string;
  emailSentAt: string;
  pdfUrl: string;
  verificationUrl: string;
  reviewNotes: string;
  blockers: string[];
  allowedActions: string[];
};

type Directory = {
  records: CertificateRecord[];
  stats: JsonRecord;
  permissions: JsonRecord;
  capabilities: JsonRecord;
  total: number;
  totalPages: number;
  generatedAt: string;
};

const API_URL = "/api/student-admin/certificates";
const PAGE_SIZE = 20;
const MAX_FILE_SIZE = 10 * 1024 * 1024;

const PLANS = [
  {
    code: "ONE_MONTH",
    name: "1 Month Internship",
    days: 30,
    amount: 499,
  },
  {
    code: "THREE_MONTHS",
    name: "3 Months Internship",
    days: 90,
    amount: 999,
  },
  {
    code: "SIX_MONTHS",
    name: "6 Months Internship",
    days: 180,
    amount: 1699,
  },
] as const;

const STAGES: Record<Stage, string> = {
  eligible: "Eligibility approval",
  form_unlocked: "Awaiting student form",
  form_submitted: "Form verification",
  form_verified: "Ready for PDF upload",
  issued: "Certificate issued",
  revoked: "Revoked",
  expired: "Expired",
  pending: "Pending",
  unknown: "Status unavailable",
};

const TABS = [
  { id: "all", label: "All records" },
  { id: "eligible", label: "Completed students" },
  { id: "form_unlocked", label: "Awaiting forms" },
  { id: "form_submitted", label: "Form verification" },
  { id: "form_verified", label: "Upload certificates" },
  { id: "issued", label: "Issued certificates" },
  { id: "revoked", label: "Revoked" },
] as const;

const EMPTY_DIRECTORY: Directory = {
  records: [],
  stats: {},
  permissions: {},
  capabilities: {},
  total: 0,
  totalPages: 0,
  generatedAt: "",
};

const BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40";

const PRIMARY =
  `${BUTTON} bg-blue-600 text-white hover:bg-blue-700`;

const SECONDARY =
  `${BUTTON} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;

const DANGER =
  `${BUTTON} border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100`;

const INPUT =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-50";

class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function record(value: unknown): JsonRecord {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function text(value: unknown, max = 500): string {
  return typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .trim()
        .slice(0, max)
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

function validId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{1,150}$/.test(value);
}

function dateLabel(value: string): string {
  if (!value) return "—";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "—";

  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function normalizePlan(value: unknown): string {
  const code = text(value, 50)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if (["ONE_MONTH", "1_MONTH", "1_MONTHS", "1M"].includes(code)) {
    return "ONE_MONTH";
  }

  if (["THREE_MONTHS", "3_MONTH", "3_MONTHS", "3M"].includes(code)) {
    return "THREE_MONTHS";
  }

  if (["SIX_MONTHS", "6_MONTH", "6_MONTHS", "6M"].includes(code)) {
    return "SIX_MONTHS";
  }

  return "";
}

function safePath(value: unknown): string {
  const path = text(value, 2000);

  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    /%0[ad]|%5c/i.test(path)
  ) {
    return "";
  }

  return path;
}

function normalizeStage(value: unknown): Stage {
  const stage = text(value, 50)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  return Object.prototype.hasOwnProperty.call(STAGES, stage)
    ? (stage as Stage)
    : "unknown";
}

function normalizeCertificate(value: unknown): CertificateRecord {
  const row = record(value);
  const eligibility = record(row.eligibility);
  const form = record(row.form ?? row.certificateForm);
  const progress = numberValue(
    row.learningProgressPercentage ?? row.progressPercentage,
  );

  return {
    id: text(row.id ?? row._id, 150),
    certificateId: text(row.certificateId, 150),
    studentId: text(
      row.dashboardStudentId ?? row.internId ?? row.studentId,
      150,
    ),
    operationsStudentId: text(
      row.operationsStudentId ?? row.studentOperationsId,
      150,
    ),
    studentName: text(row.studentName ?? row.fullName, 200),
    email: text(row.email, 254),
    domain: text(
      row.domain ?? row.internshipTrack ?? row.internship,
      200,
    ),
    planCode: normalizePlan(
      row.planCode ?? row.internshipPlanCode ?? row.internshipPlan,
    ),
    durationDays: integerValue(
      row.durationDays ?? row.internshipDurationDays,
    ),
    progress: progress !== null && progress <= 100 ? progress : null,
    eligibilityVerified:
      eligibility.verified === true || row.eligibilityVerified === true,
    paymentVerified:
      eligibility.paymentVerified === true || row.paymentVerified === true,
    internshipCompleted:
      eligibility.internshipCompleted === true ||
      row.internshipCompleted === true,
    operationsApproved:
      eligibility.operationsApproved === true ||
      row.operationsApproved === true,
    stage: normalizeStage(row.workflowStage ?? row.stage ?? row.status),
    status: text(row.status, 50).toLowerCase(),
    formUnlocked: row.formUnlocked === true,
    formVerified: row.formVerified === true,
    form: Object.keys(form).length
      ? {
          fullName: text(form.fullName, 200),
          internId: text(form.internId ?? form.studentId, 150),
          email: text(form.email, 254),
          institution: text(form.institution ?? form.collegeName, 250),
          qualification: text(form.qualification, 200),
          remarks: text(form.remarks, 1000),
          submittedAt: text(form.submittedAt, 100),
        }
      : null,
    startedAt: text(
      row.internshipStartedAt ?? row.internshipStartDate,
      100,
    ),
    completedAt: text(
      row.internshipCompletedAt ?? row.internshipCompletionDate,
      100,
    ),
    issueDate: text(row.issueDate, 100),
    updatedAt: text(row.updatedAt, 100),
    emailStatus: text(row.emailStatus, 50) || "unavailable",
    emailSentAt: text(row.emailSentAt, 100),
    pdfUrl: safePath(row.pdfUrl),
    verificationUrl: safePath(row.verificationUrl),
    reviewNotes: text(row.reviewNotes, 1000),
    blockers: Array.isArray(eligibility.blockers ?? row.blockers)
      ? ((eligibility.blockers ?? row.blockers) as unknown[])
          .map((item) => text(item, 300))
          .filter(Boolean)
          .slice(0, 30)
      : [],
    allowedActions: Array.isArray(row.allowedActions)
      ? row.allowedActions
          .map((item) => text(item, 100))
          .filter(Boolean)
      : [],
  };
}

function parseDirectory(payload: unknown): Directory {
  const root = record(payload);
  const data = record(root.data);
  const pagination = record(data.pagination);
  const viewer = record(data.viewer);

  if (root.success !== true) {
    throw new Error("Invalid certificate API response.");
  }

  const source = data.certificates ?? data.records;

  if (!Array.isArray(source)) {
    throw new Error("Certificate records are missing.");
  }

  const records = source.map(normalizeCertificate);
  const ids = new Set<string>();

  for (const row of records) {
    if (!validId(row.id) || ids.has(row.id)) {
      throw new Error("Invalid or duplicate certificate record.");
    }

    ids.add(row.id);
  }

  const total = integerValue(pagination.total ?? data.total);
  const totalPages = integerValue(
    pagination.totalPages ?? data.totalPages,
  );

  if (
    total === null ||
    totalPages === null ||
    records.length > PAGE_SIZE ||
    records.length > total
  ) {
    throw new Error("Invalid certificate pagination.");
  }

  return {
    records,
    stats: record(data.statistics ?? data.stats),
    permissions: record(
      data.effectivePermissions ??
        viewer.effectivePermissions ??
        data.permissions,
    ),
    capabilities: record(data.capabilities),
    total,
    totalPages,
    generatedAt: text(data.generatedAt, 100),
  };
}

async function requestJson(
  url: string,
  options: RequestInit = {},
): Promise<JsonRecord> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");

  const response = await fetch(url, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers,
  });

  const payload = record(
    await response.json().catch(() => null),
  );

  if (!response.ok || payload.success !== true) {
    throw new ApiError(
      text(payload.message, 500) ||
        `Request failed (${response.status}).`,
      response.status,
    );
  }

  return payload;
}

function planValid(row: CertificateRecord): boolean {
  const plan = PLANS.find(
    (item) => item.code === row.planCode,
  );

  return Boolean(plan && plan.days === row.durationDays);
}

function eligible(row: CertificateRecord): boolean {
  return (
    row.progress === 100 &&
    row.eligibilityVerified &&
    row.paymentVerified &&
    row.internshipCompleted &&
    row.operationsApproved &&
    planValid(row) &&
    validId(row.studentId) &&
    validId(row.operationsStudentId) &&
    row.blockers.length === 0
  );
}

function matchingForm(row: CertificateRecord): boolean {
  return Boolean(
    row.form &&
      row.form.fullName &&
      row.form.internId === row.studentId &&
      row.form.email.toLowerCase() === row.email.toLowerCase() &&
      row.form.submittedAt,
  );
}

function canPerform(
  directory: Directory,
  row: CertificateRecord,
  action: Action,
): boolean {
  if (
    directory.permissions.certificates !== true ||
    directory.permissions.reviewCertificates !== true ||
    !row.allowedActions.includes(action)
  ) {
    return false;
  }

  switch (action) {
    case "approve-eligibility":
      return (
        directory.capabilities.eligibilityApproval === true &&
        directory.capabilities.studentFormUnlock === true &&
        row.stage === "eligible" &&
        eligible(row) &&
        !row.formUnlocked
      );

    case "verify-form":
      return (
        directory.capabilities.formVerification === true &&
        row.stage === "form_submitted" &&
        eligible(row) &&
        row.formUnlocked &&
        matchingForm(row)
      );

    case "return-form":
      return (
        directory.capabilities.formVerification === true &&
        row.stage === "form_submitted"
      );

    case "upload-certificate":
      return (
        directory.capabilities.manualPdfUpload === true &&
        directory.capabilities.privateStorageConfigured === true &&
        directory.capabilities.automaticDelivery === true &&
        row.stage === "form_verified" &&
        eligible(row) &&
        row.formUnlocked &&
        row.formVerified &&
        matchingForm(row)
      );

    case "send-email":
      return (
        directory.capabilities.emailDelivery === true &&
        row.stage === "issued" &&
        Boolean(row.certificateId)
      );

    case "revoke":
      return (
        directory.capabilities.revocation === true &&
        row.stage === "issued" &&
        Boolean(row.certificateId)
      );

    default:
      return false;
  }
}

function StatusBadge({ stage }: { stage: Stage }) {
  const color =
    stage === "issued"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : stage === "revoked"
        ? "bg-rose-50 text-rose-700 border-rose-200"
        : stage === "form_verified"
          ? "bg-violet-50 text-violet-700 border-violet-200"
          : "bg-blue-50 text-blue-700 border-blue-200";

  return (
    <span
      className={`inline-flex rounded-full border px-3 py-1 text-[10px] font-bold ${color}`}
    >
      {STAGES[stage]}
    </span>
  );
}

function Detail({
  label,
  value,
}: {
  label: string;
  value: string | number | null;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-100 bg-slate-50 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-1 break-words text-xs font-bold text-slate-900">
        {value === null || value === "" ? "—" : value}
      </p>
    </div>
  );
}

function Progress({
  value,
}: {
  value: number | null;
}) {
  return (
    <div className="space-y-2">
      <div className="flex justify-between text-xs font-semibold">
        <span className="text-slate-500">Learning progress</span>
        <span className="text-slate-900">
          {value === null ? "Unavailable" : `${value}%`}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Learning progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? undefined}
        className="h-2 overflow-hidden rounded-full bg-slate-100"
      >
        <div
          className={`h-full rounded-full transition-all duration-700 motion-reduce:transition-none ${
            value === 100 ? "bg-emerald-500" : "bg-blue-600"
          }`}
          style={{ width: `${value ?? 0}%` }}
        />
      </div>
    </div>
  );
}

function Evidence({
  label,
  passed,
}: {
  label: string;
  passed: boolean;
}) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-slate-100 p-3 text-xs font-semibold text-slate-700">
      {passed ? (
        <CheckCircle2 size={17} className="shrink-0 text-emerald-600" />
      ) : (
        <Clock3 size={17} className="shrink-0 text-amber-500" />
      )}
      {label}
    </div>
  );
}

export default function StudentAdminCertificatesPage() {
  const [directory, setDirectory] =
    useState<Directory>(EMPTY_DIRECTORY);

  const [tab, setTab] = useState("all");
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [planFilter, setPlanFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const controllerRef = useRef<AbortController | null>(null);
  const mutationRef = useRef<AbortController | null>(null);
  const sequenceRef = useRef(0);
  const blockedRef = useRef(false);
  const busyRef = useRef(false);

  const selected =
    directory.records.find((row) => row.id === selectedId) ?? null;

  const workflowAvailable =
    directory.capabilities.eligibilityApproval === true &&
    directory.capabilities.studentFormUnlock === true;

  const handleAccessError = useCallback((cause: unknown) => {
    if (
      cause instanceof ApiError &&
      (cause.status === 401 || cause.status === 403)
    ) {
      blockedRef.current = true;
      controllerRef.current?.abort();
      mutationRef.current?.abort();
      setBlocked(true);
      setDirectory(EMPTY_DIRECTORY);
      setSelectedId("");
      setAction(null);
      setFile(null);
      setNotes("");
      setConfirmed(false);
      setMessage("");
      setError(
        cause.status === 401
          ? "Your session has expired. Please sign in again."
          : "Main Admin permission is required to access certificates.",
      );

      if (cause.status === 401) {
        window.location.replace(
          "/login?mode=student-admin&next=%2Fstudent-admin%2Fcertificates",
        );
      }

      return true;
    }

    return false;
  }, []);

  const loadDirectory = useCallback(async () => {
    if (blockedRef.current) return;

    controllerRef.current?.abort();

    const controller = new AbortController();
    controllerRef.current = controller;

    const sequence = ++sequenceRef.current;
    const timeout = window.setTimeout(
      () => controller.abort(),
      25000,
    );

    setLoading(true);
    setError("");

    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(PAGE_SIZE),
      });

      if (search) params.set("search", search);

      if (tab === "issued" || tab === "revoked") {
        params.set("status", tab);
      }

      const payload = await requestJson(
        `${API_URL}?${params.toString()}`,
        { signal: controller.signal },
      );

      const initial = parseDirectory(payload);

      let next = initial;

      if (
        initial.capabilities.workflowFilters === true &&
        (
          !["all", "issued", "revoked"].includes(tab) ||
          planFilter
        )
      ) {
        if (!["all", "issued", "revoked"].includes(tab)) {
          params.set("stage", tab);
        }

        if (planFilter) {
          params.set("planCode", planFilter);
        }

        next = parseDirectory(
          await requestJson(
            `${API_URL}?${params.toString()}`,
            { signal: controller.signal },
          ),
        );
      }

      if (
        controller.signal.aborted ||
        sequence !== sequenceRef.current ||
        blockedRef.current
      ) {
        return;
      }

      setDirectory(next);

      if (next.totalPages > 0 && page > next.totalPages) {
        setPage(next.totalPages);
      }
    } catch (cause) {
      if (
        sequence !== sequenceRef.current ||
        blockedRef.current
      ) {
        return;
      }

      if (handleAccessError(cause)) return;

      setDirectory(EMPTY_DIRECTORY);
      setSelectedId("");
      setAction(null);

      setError(
        controller.signal.aborted
          ? "The request was interrupted or timed out. Refresh to retry."
          : cause instanceof Error
            ? cause.message
            : "Unable to load certificate records.",
      );
    } finally {
      window.clearTimeout(timeout);

      if (sequence === sequenceRef.current) {
        setLoading(false);
      }
    }
  }, [page, search, tab, planFilter, handleAccessError]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadDirectory();
    }, 0);

    return () => {
      window.clearTimeout(timeout);
      sequenceRef.current += 1;
      controllerRef.current?.abort();
    };
  }, [loadDirectory]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (
        !document.hidden &&
        !busyRef.current &&
        !selectedId &&
        !blockedRef.current
      ) {
        void loadDirectory();
      }
    }, 30000);

    return () => window.clearInterval(interval);
  }, [loadDirectory, selectedId]);

  useEffect(() => {
    return () => {
      mutationRef.current?.abort();
    };
  }, []);

  function changeTab(value: string) {
    if (busyRef.current) return;

    setTab(value);
    setPage(1);
    setSelectedId("");
    setAction(null);
    setMessage("");
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim().slice(0, 120));
  }

  function closeDetails() {
    if (busyRef.current) return;

    setSelectedId("");
    setAction(null);
    setNotes("");
    setFile(null);
    setConfirmed(false);
  }

  function prepareAction(next: Action) {
    if (
      !selected ||
      !canPerform(directory, selected, next) ||
      busyRef.current ||
      loading ||
      blocked
    ) {
      return;
    }

    setAction(next);
    setNotes("");
    setFile(null);
    setConfirmed(false);
    setError("");
    setMessage("");
  }

  async function executeAction(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (
      !selected ||
      !action ||
      !confirmed ||
      busyRef.current ||
      blockedRef.current ||
      loading ||
      !canPerform(directory, selected, action)
    ) {
      return;
    }

    const reason = notes.trim();

    if (
      ["return-form", "revoke"].includes(action) &&
      reason.length < 10
    ) {
      setError("Please enter a reason of at least 10 characters.");
      return;
    }

    if (action === "upload-certificate" && !file) {
      setError("Select the student's certificate PDF.");
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setError("");
    setMessage("");

    const controller = new AbortController();
    mutationRef.current = controller;

    const timeout = window.setTimeout(
      () => controller.abort(),
      60000,
    );

    try {
      let body: BodyInit;
      const headers = new Headers();

      if (action === "upload-certificate") {
        if (
          !file ||
          file.size < 8 ||
          file.size > MAX_FILE_SIZE ||
          !file.name.toLowerCase().endsWith(".pdf") ||
          (file.type !== "" && file.type !== "application/pdf")
        ) {
          throw new Error("Select a valid PDF file up to 10 MB.");
        }

        const signature = await file.slice(0, 5).text();

        if (signature !== "%PDF-") {
          throw new Error("The selected file is not a valid PDF.");
        }

        const formData = new FormData();

        formData.set("action", action);
        formData.set("recordId", selected.id);
        formData.set("operationsStudentId", selected.operationsStudentId);
        formData.set("expectedUpdatedAt", selected.updatedAt);
        formData.set("notes", reason);
        formData.set("file", file);

        body = formData;
      } else {
        headers.set("Content-Type", "application/json");

        body = JSON.stringify({
          action,
          recordId: selected.id,
          certificateId: selected.certificateId,
          operationsStudentId: selected.operationsStudentId,
          expectedUpdatedAt: selected.updatedAt,
          reason,
          notes: reason,
        });
      }

      const result = await requestJson(API_URL, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });

      if (blockedRef.current) return;

      setMessage(
        text(result.message, 500) ||
          "Request accepted. Refreshing the server record.",
      );

      setAction(null);
      setSelectedId("");
      setFile(null);
      setNotes("");
      setConfirmed(false);

      await loadDirectory();
    } catch (cause) {
      if (handleAccessError(cause)) return;

      setError(
        controller.signal.aborted
          ? "The request timed out. Refresh and verify its status before retrying."
          : cause instanceof Error
            ? cause.message
            : "Certificate action failed.",
      );
    } finally {
      window.clearTimeout(timeout);
      busyRef.current = false;
      setBusy(false);
    }
  }

  function exportRecords() {
    if (
      directory.permissions.reports !== true ||
      blocked ||
      loading
    ) {
      return;
    }

    const rows = [
      [
        "Intern ID",
        "Student name",
        "Domain",
        "Plan",
        "Duration",
        "Progress",
        "Workflow stage",
        "Certificate ID",
        "Email status",
      ],
      ...visibleRecords.map((row) => [
        row.studentId,
        row.studentName,
        row.domain,
        row.planCode,
        String(row.durationDays ?? ""),
        String(row.progress ?? ""),
        STAGES[row.stage],
        row.certificateId,
        row.emailStatus,
      ]),
    ];

    const escape = (value: string) => {
      const safe = /^[\s]*[=+\-@]/.test(value)
        ? `'${value}`
        : value;

      return `"${safe.replace(/"/g, '""')}"`;
    };

    const csv = rows
      .map((row) => row.map(escape).join(","))
      .join("\r\n");

    const url = URL.createObjectURL(
      new Blob(["\uFEFF", csv], {
        type: "text/csv;charset=utf-8",
      }),
    );

    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `cybernet-certificates-${page}.csv`;

    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const visibleRecords = directory.records.filter((row) => {
    if (tab !== "all" && row.stage !== tab) return false;
    if (planFilter && row.planCode !== planFilter) return false;
    return true;
  });

  const summary = [
    {
      label: "Completed students",
      key: "eligible",
      icon: GraduationCap,
      color: "bg-blue-50 text-blue-600",
    },
    {
      label: "Awaiting student forms",
      key: "formUnlocked",
      icon: Users,
      color: "bg-amber-50 text-amber-600",
    },
    {
      label: "Pending verification",
      key: "formSubmitted",
      icon: FileCheck2,
      color: "bg-violet-50 text-violet-600",
    },
    {
      label: "Ready for PDF upload",
      key: "formVerified",
      icon: Upload,
      color: "bg-cyan-50 text-cyan-600",
    },
    {
      label: "Issued certificates",
      key: "issued",
      icon: BadgeCheck,
      color: "bg-emerald-50 text-emerald-600",
    },
    {
      label: "Email delivery failures",
      key: "emailFailed",
      icon: Mail,
      color: "bg-rose-50 text-rose-600",
    },
  ];

  return (
    <main className="min-h-screen bg-[#f3f6fb] text-slate-800">
      <div className="mx-auto max-w-[1600px] space-y-6 p-4 sm:p-6 lg:p-8">
        <section className="relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#10284d] via-[#164784] to-[#2869c7] p-6 text-white shadow-xl sm:p-8">
          <div className="pointer-events-none absolute -right-20 -top-20 h-80 w-80 rounded-full bg-white/10 blur-3xl" />

          <div className="relative flex flex-col justify-between gap-6 xl:flex-row xl:items-center">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest">
                <Award size={14} />
                Student Operations
              </div>

              <h1 className="mt-4 text-3xl font-black tracking-tight sm:text-4xl">
                Certificate Management
              </h1>

              <p className="mt-3 max-w-2xl text-sm leading-6 text-blue-100">
                Review completed internships, unlock student certificate
                applications, verify submitted details and securely
                deliver manually uploaded certificates.
              </p>

              <div className="mt-5 flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-[10px] font-bold">
                  <ShieldCheck size={14} />
                  Main Admin controlled access
                </span>

                <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-[10px] font-bold">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      loading
                        ? "bg-amber-300"
                        : error || blocked
                          ? "bg-rose-400"
                          : "bg-emerald-400"
                    }`}
                  />
                  {loading
                    ? "Synchronizing"
                    : error || blocked
                      ? "Connection unavailable"
                      : "API connected"}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadDirectory()}
                disabled={loading || busy || blocked}
                className={`${BUTTON} bg-white/15 text-white hover:bg-white/25`}
              >
                <RefreshCw
                  size={16}
                  className={loading ? "animate-spin" : ""}
                />
                Refresh
              </button>

              <button
                type="button"
                onClick={exportRecords}
                disabled={
                  loading ||
                  busy ||
                  blocked ||
                  directory.permissions.reports !== true ||
                  visibleRecords.length === 0
                }
                className={`${BUTTON} bg-white text-blue-700 hover:bg-blue-50`}
              >
                <Download size={16} />
                Export current page
              </button>
            </div>
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <CircleAlert size={19} className="shrink-0" />
            <p className="flex-1">{error}</p>
            {!blocked && (
              <button
                type="button"
                onClick={() => setError("")}
                aria-label="Dismiss error"
              >
                <X size={17} />
              </button>
            )}
          </div>
        )}

        {message && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
          >
            <CheckCircle2 size={19} className="shrink-0" />
            <p className="flex-1">{message}</p>
            <button
              type="button"
              onClick={() => setMessage("")}
              aria-label="Dismiss message"
            >
              <X size={17} />
            </button>
          </div>
        )}

        {!blocked && (
          <>
            {!loading && !workflowAvailable && (
              <section className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <LockKeyhole
                  size={20}
                  className="shrink-0 text-amber-600"
                />
                <div>
                  <h2 className="text-sm font-bold text-amber-900">
                    Certificate workflow integration required
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-amber-800">
                    The current API has not enabled eligibility approval
                    and student form unlocking. Existing certificate
                    records remain available. New workflow actions are
                    disabled until the backend confirms support.
                  </p>
                </div>
              </section>
            )}

            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {summary.map((item) => {
                const Icon = item.icon;
                const value = integerValue(directory.stats[item.key]);

                return (
                  <article
                    key={item.key}
                    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md motion-reduce:transform-none"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-500">
                          {item.label}
                        </p>
                        <p className="mt-3 text-3xl font-black text-slate-950">
                          {loading || value === null
                            ? "—"
                            : value.toLocaleString("en-IN")}
                        </p>
                      </div>
                      <div className={`rounded-xl p-3 ${item.color}`}>
                        <Icon size={21} />
                      </div>
                    </div>
                    <p className="mt-3 text-[10px] text-slate-400">
                      Server-reported information
                    </p>
                  </article>
                );
              })}
            </section>

            <section className="grid gap-3 md:grid-cols-3">
              {PLANS.map((plan) => (
                <button
                  type="button"
                  key={plan.code}
                  disabled={busy || loading}
                  onClick={() => {
                    setPlanFilter(
                      planFilter === plan.code ? "" : plan.code,
                    );
                    setPage(1);
                    setSelectedId("");
                  }}
                  className={`rounded-2xl border p-5 text-left transition ${
                    planFilter === plan.code
                      ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100"
                      : "border-blue-100 bg-gradient-to-br from-white to-blue-50"
                  }`}
                >
                  <div className="flex justify-between gap-3">
                    <p className="text-xs font-bold text-blue-700">
                      {plan.name}
                    </p>
                    <GraduationCap
                      size={19}
                      className="text-blue-600"
                    />
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <p className="text-2xl font-black text-slate-950">
                      ₹{plan.amount.toLocaleString("en-IN")}
                    </p>
                    <span className="rounded-full bg-blue-100 px-3 py-1 text-[10px] font-bold text-blue-700">
                      {plan.days} Days
                    </span>
                  </div>

                  <p className="mt-3 text-[11px] text-slate-500">
                    Completion-based certificate eligibility
                  </p>
                </button>
              ))}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-black text-slate-900">
                Certificate approval workflow
              </h2>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
                {[
                  "100% completion",
                  "Admin approval",
                  "Student form unlock",
                  "Form verification",
                  "Manual PDF upload",
                  "Dashboard & email delivery",
                ].map((step, index) => (
                  <div
                    key={step}
                    className="flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50/50 p-3"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-black text-white">
                      {index + 1}
                    </span>
                    <span className="text-[11px] font-bold text-slate-700">
                      {step}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <nav
              aria-label="Certificate workflow filters"
              className="flex flex-wrap gap-2"
            >
              {TABS.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  disabled={busy || loading}
                  aria-pressed={tab === item.id}
                  onClick={() => changeTab(item.id)}
                  className={`${BUTTON} ${
                    tab === item.id
                      ? "bg-blue-600 text-white shadow-md"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-blue-50"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <section className="overflow-hidden rounded-[24px] border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 p-5">
                <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-center">
                  <div>
                    <h2 className="text-lg font-black text-slate-950">
                      {TABS.find((item) => item.id === tab)?.label}
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      Review internship completion and certificate requests.
                    </p>
                  </div>

                  <form
                    onSubmit={handleSearch}
                    className="flex w-full gap-2 xl:max-w-md"
                  >
                    <div className="relative min-w-0 flex-1">
                      <Search
                        size={16}
                        className="absolute left-3 top-3.5 text-slate-400"
                      />
                      <input
                        type="search"
                        aria-label="Search certificate records"
                        value={searchInput}
                        maxLength={120}
                        onChange={(event) =>
                          setSearchInput(event.target.value)
                        }
                        placeholder="Student, Intern ID, email..."
                        className={`${INPUT} pl-10`}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading || busy}
                      className={PRIMARY}
                    >
                      Search
                    </button>
                  </form>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <select
                    aria-label="Internship plan"
                    value={planFilter}
                    disabled={busy || loading}
                    onChange={(event) => {
                      setPlanFilter(event.target.value);
                      setPage(1);
                      setSelectedId("");
                    }}
                    className={`${INPUT} max-w-xs`}
                  >
                    <option value="">All internship plans</option>
                    {PLANS.map((plan) => (
                      <option key={plan.code} value={plan.code}>
                        {plan.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={busy || loading}
                    onClick={() => {
                      setSearch("");
                      setSearchInput("");
                      setPlanFilter("");
                      setTab("all");
                      setPage(1);
                      setSelectedId("");
                    }}
                    className={SECONDARY}
                  >
                    Clear filters
                  </button>
                </div>

                {!directory.capabilities.workflowFilters &&
                  (planFilter ||
                    !["all", "issued", "revoked"].includes(tab)) && (
                    <p className="mt-3 text-xs text-amber-700">
                      Workflow and plan filters currently apply only to
                      records on the loaded page.
                    </p>
                  )}
              </div>

              {loading ? (
                <div
                  role="status"
                  className="space-y-4 p-5"
                >
                  <span className="sr-only">Loading records</span>
                  {Array.from({ length: 5 }, (_, index) => (
                    <div
                      key={index}
                      className="h-28 animate-pulse rounded-2xl bg-slate-100"
                    />
                  ))}
                </div>
              ) : visibleRecords.length === 0 ? (
                <div className="flex flex-col items-center px-6 py-16 text-center">
                  <div className="rounded-2xl bg-blue-50 p-5 text-blue-600">
                    <FileCheck2 size={32} />
                  </div>
                  <h3 className="mt-4 text-base font-black text-slate-900">
                    No matching certificate records
                  </h3>
                  <p className="mt-2 max-w-md text-xs leading-6 text-slate-500">
                    {error
                      ? "Refresh the workspace to restore the connection."
                      : "Records will appear when the server returns students or certificates matching this workflow stage."}
                  </p>
                </div>
              ) : (
                <div className="grid gap-4 p-4 md:grid-cols-2 2xl:grid-cols-3">
                  {visibleRecords.map((row) => (
                    <article
                      key={row.id}
                      className="rounded-2xl border border-slate-200 p-5 transition hover:border-blue-200 hover:shadow-md"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="break-words text-sm font-black text-slate-950">
                            {row.studentName || "Student"}
                          </h3>
                          <p className="mt-1 break-all text-[11px] text-slate-500">
                            {row.email || "—"}
                          </p>
                        </div>
                        <span className="rounded-xl bg-blue-50 p-3 text-blue-600">
                          <GraduationCap size={21} />
                        </span>
                      </div>

                      <div className="mt-4">
                        <StatusBadge stage={row.stage} />
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-2">
                        <Detail
                          label="Intern ID"
                          value={row.studentId}
                        />
                        <Detail
                          label="Duration"
                          value={
                            row.durationDays
                              ? `${row.durationDays} days`
                              : null
                          }
                        />
                        <Detail
                          label="Domain"
                          value={row.domain}
                        />
                        <Detail
                          label="Certificate ID"
                          value={row.certificateId}
                        />
                      </div>

                      <div className="mt-4">
                        <Progress value={row.progress} />
                      </div>

                      <div className="mt-5 flex items-center justify-between gap-3">
                        <span className="text-[10px] font-semibold text-slate-500">
                          {row.eligibilityVerified
                            ? "Eligibility verified by server"
                            : "Eligibility not confirmed"}
                        </span>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(row.id);
                            setAction(null);
                            setNotes("");
                            setFile(null);
                            setConfirmed(false);
                          }}
                          className={PRIMARY}
                        >
                          <Eye size={14} />
                          Review
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 p-5">
                <p className="text-xs text-slate-500">
                  {visibleRecords.length} visible records ·{" "}
                  {directory.total.toLocaleString("en-IN")} server records
                </p>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1 || loading || busy}
                    onClick={() =>
                      setPage((value) => Math.max(1, value - 1))
                    }
                    className={SECONDARY}
                  >
                    <ArrowLeft size={14} />
                    Previous
                  </button>

                  <span className="text-xs font-bold text-slate-600">
                    {page} / {Math.max(1, directory.totalPages)}
                  </span>

                  <button
                    type="button"
                    disabled={
                      page >= directory.totalPages ||
                      loading ||
                      busy
                    }
                    onClick={() => setPage((value) => value + 1)}
                    className={SECONDARY}
                  >
                    Next
                    <ArrowRight size={14} />
                  </button>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-blue-100 bg-blue-50 p-5">
              <div className="flex items-start gap-3">
                <ShieldCheck
                  size={22}
                  className="shrink-0 text-blue-700"
                />
                <div>
                  <h3 className="text-sm font-black text-blue-950">
                    Certificate security
                  </h3>
                  <p className="mt-2 text-xs leading-6 text-blue-800">
                    Eligibility, internship completion, payment evidence,
                    student identity, form ownership, permissions and
                    certificate delivery must be verified by the server.
                    A displayed progress value alone cannot authorize
                    certificate issuance.
                  </p>
                  <p className="mt-2 text-[10px] text-blue-700">
                    Last synchronized:{" "}
                    {dateLabel(directory.generatedAt)}
                  </p>
                </div>
              </div>
            </section>
          </>
        )}
      </div>

      {selected && !blocked && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-sm sm:items-center sm:p-5">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="certificate-review-title"
            className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-t-[26px] bg-white shadow-2xl sm:rounded-[26px]"
          >
            <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-100 bg-white p-5">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-blue-600">
                  Certificate review
                </p>
                <h2
                  id="certificate-review-title"
                  className="mt-1 text-xl font-black text-slate-950"
                >
                  {selected.studentName || "Student"}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {selected.studentId}
                </p>
              </div>

              <button
                type="button"
                onClick={closeDetails}
                disabled={busy}
                aria-label="Close certificate review"
                className="rounded-xl border border-slate-200 p-2.5 text-slate-500 disabled:opacity-40"
              >
                <X size={19} />
              </button>
            </header>

            <div className="space-y-6 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <StatusBadge stage={selected.stage} />
                <span className="text-xs text-slate-500">
                  Updated {dateLabel(selected.updatedAt)}
                </span>
              </div>

              <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Detail
                  label="Student name"
                  value={selected.studentName}
                />
                <Detail
                  label="Permanent Intern ID"
                  value={selected.studentId}
                />
                <Detail
                  label="Registered email"
                  value={selected.email}
                />
                <Detail
                  label="Internship domain"
                  value={selected.domain}
                />
                <Detail
                  label="Internship plan"
                  value={
                    PLANS.find(
                      (plan) => plan.code === selected.planCode,
                    )?.name ?? "Unverified plan"
                  }
                />
                <Detail
                  label="Duration"
                  value={
                    selected.durationDays
                      ? `${selected.durationDays} days`
                      : null
                  }
                />
                <Detail
                  label="Joining date"
                  value={dateLabel(selected.startedAt)}
                />
                <Detail
                  label="Completion date"
                  value={dateLabel(selected.completedAt)}
                />
                <Detail
                  label="Certificate ID"
                  value={selected.certificateId}
                />
              </section>

              <section className="rounded-2xl border border-slate-200 p-4">
                <h3 className="mb-4 text-sm font-black text-slate-900">
                  Eligibility verification
                </h3>

                <Progress value={selected.progress} />

                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  <Evidence
                    label="100% learning completion"
                    passed={selected.progress === 100}
                  />
                  <Evidence
                    label="Verified payment"
                    passed={selected.paymentVerified}
                  />
                  <Evidence
                    label="Internship completed"
                    passed={selected.internshipCompleted}
                  />
                  <Evidence
                    label="Operations approval"
                    passed={selected.operationsApproved}
                  />
                  <Evidence
                    label="Valid internship plan"
                    passed={planValid(selected)}
                  />
                  <Evidence
                    label="Server eligibility approval"
                    passed={selected.eligibilityVerified}
                  />
                </div>

                {selected.blockers.length > 0 && (
                  <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                    <p className="text-xs font-bold text-amber-900">
                      Eligibility blockers
                    </p>
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-800">
                      {selected.blockers.map((blocker, index) => (
                        <li key={`${index}-${blocker}`}>
                          {blocker}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-black text-slate-900">
                    Student certificate application
                  </h3>

                  <span
                    className={`rounded-full px-3 py-1 text-[10px] font-bold ${
                      selected.formUnlocked
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {selected.formUnlocked ? "Unlocked" : "Locked"}
                  </span>
                </div>

                {selected.form ? (
                  <>
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <Detail
                        label="Certificate name"
                        value={selected.form.fullName}
                      />
                      <Detail
                        label="Auto-selected Intern ID"
                        value={selected.form.internId}
                      />
                      <Detail
                        label="Registered email"
                        value={selected.form.email}
                      />
                      <Detail
                        label="College / Institution"
                        value={selected.form.institution}
                      />
                      <Detail
                        label="Qualification"
                        value={selected.form.qualification}
                      />
                      <Detail
                        label="Submitted on"
                        value={dateLabel(selected.form.submittedAt)}
                      />
                    </div>

                    {selected.form.remarks && (
                      <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-600">
                        {selected.form.remarks}
                      </div>
                    )}

                    {!matchingForm(selected) && (
                      <p
                        role="alert"
                        className="mt-3 rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700"
                      >
                        Submitted identity does not match the registered
                        internship record. Verification is blocked.
                      </p>
                    )}
                  </>
                ) : (
                  <div className="mt-4 flex items-center gap-3 rounded-xl bg-slate-50 p-4">
                    <LockKeyhole
                      size={20}
                      className="shrink-0 text-slate-400"
                    />
                    <p className="text-xs leading-5 text-slate-500">
                      {selected.formUnlocked
                        ? "Waiting for the student to submit the certificate application."
                        : "The certificate application becomes available after authorized eligibility approval."}
                    </p>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 p-4">
                <h3 className="text-sm font-black text-slate-900">
                  Certificate delivery
                </h3>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Detail
                    label="Issue date"
                    value={dateLabel(selected.issueDate)}
                  />
                  <Detail
                    label="Email delivery status"
                    value={selected.emailStatus}
                  />
                  <Detail
                    label="Email sent on"
                    value={dateLabel(selected.emailSentAt)}
                  />
                  <Detail
                    label="Form verification"
                    value={
                      selected.formVerified
                        ? "Verified"
                        : "Not confirmed"
                    }
                  />
                </div>

                {selected.reviewNotes && (
                  <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-600">
                    {selected.reviewNotes}
                  </div>
                )}

                {selected.stage === "issued" && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {selected.pdfUrl && (
                      <a
                        href={selected.pdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={SECONDARY}
                      >
                        <FileText size={15} />
                        Open certificate PDF
                      </a>
                    )}

                    {selected.verificationUrl && (
                      <a
                        href={selected.verificationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={SECONDARY}
                      >
                        <ShieldCheck size={15} />
                        Verify certificate
                      </a>
                    )}
                  </div>
                )}
              </section>

              {!action && (
                <section className="flex flex-wrap gap-2">
                  {canPerform(
                    directory,
                    selected,
                    "approve-eligibility",
                  ) && (
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() =>
                        prepareAction("approve-eligibility")
                      }
                      className={PRIMARY}
                    >
                      <BadgeCheck size={16} />
                      Approve & unlock student form
                    </button>
                  )}

                  {canPerform(
                    directory,
                    selected,
                    "verify-form",
                  ) && (
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() => prepareAction("verify-form")}
                      className={PRIMARY}
                    >
                      <CheckCircle2 size={16} />
                      Verify student application
                    </button>
                  )}

                  {canPerform(
                    directory,
                    selected,
                    "return-form",
                  ) && (
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() => prepareAction("return-form")}
                      className={SECONDARY}
                    >
                      Return for correction
                    </button>
                  )}

                  {canPerform(
                    directory,
                    selected,
                    "upload-certificate",
                  ) && (
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() =>
                        prepareAction("upload-certificate")
                      }
                      className={PRIMARY}
                    >
                      <Upload size={16} />
                      Upload certificate PDF
                    </button>
                  )}

                  {canPerform(
                    directory,
                    selected,
                    "send-email",
                  ) && (
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() => prepareAction("send-email")}
                      className={SECONDARY}
                    >
                      <Send size={16} />
                      Retry certificate email
                    </button>
                  )}

                  {canPerform(
                    directory,
                    selected,
                    "revoke",
                  ) && (
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() => prepareAction("revoke")}
                      className={DANGER}
                    >
                      <Ban size={16} />
                      Revoke certificate
                    </button>
                  )}

                  {!(
                    [
                      "approve-eligibility",
                      "verify-form",
                      "return-form",
                      "upload-certificate",
                      "send-email",
                      "revoke",
                    ] as Action[]
                  ).some((item) =>
                    canPerform(directory, selected, item),
                  ) && (
                    <div className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                      <LockKeyhole
                        size={18}
                        className="shrink-0"
                      />
                      No authorized actions are currently available
                      for this record.
                    </div>
                  )}
                </section>
              )}

              {action && (
                <form
                  onSubmit={executeAction}
                  className="space-y-4 rounded-2xl border border-blue-200 bg-blue-50/40 p-5"
                >
                  <h3 className="text-sm font-black capitalize text-slate-950">
                    {action.replace(/-/g, " ")}
                  </h3>

                  {action === "approve-eligibility" && (
                    <p className="text-xs leading-6 text-slate-600">
                      Approving this completed internship requests the
                      server to unlock the certificate application in
                      the student&apos;s dashboard.
                    </p>
                  )}

                  {action === "verify-form" && (
                    <p className="text-xs leading-6 text-slate-600">
                      Confirm that the certificate name, permanent Intern
                      ID and registered email have been reviewed.
                    </p>
                  )}

                  {action === "upload-certificate" && (
                    <>
                      <div className="rounded-xl border border-blue-100 bg-white p-4">
                        <p className="text-xs font-bold text-blue-900">
                          Certificate recipient
                        </p>
                        <p className="mt-2 text-sm font-black text-slate-900">
                          {selected.form?.fullName}
                        </p>
                        <p className="mt-1 break-all text-xs text-slate-500">
                          {selected.studentId} · {selected.email}
                        </p>
                      </div>

                      <label className="block rounded-2xl border-2 border-dashed border-blue-200 bg-white p-5">
                        <Upload
                          size={27}
                          className="mx-auto text-blue-600"
                        />

                        <span className="mt-3 block text-center text-sm font-bold text-slate-800">
                          Select certificate PDF
                        </span>

                        <span className="mt-1 block text-center text-xs text-slate-500">
                          PDF only · Maximum 10 MB
                        </span>

                        <input
                          type="file"
                          accept=".pdf,application/pdf"
                          required
                          disabled={busy}
                          onChange={(event) => {
                            const next =
                              event.target.files?.[0] ?? null;

                            setConfirmed(false);
                            setFile(null);

                            if (!next) return;

                            if (
                              next.size > MAX_FILE_SIZE ||
                              !next.name.toLowerCase().endsWith(".pdf") ||
                              (
                                next.type !== "" &&
                                next.type !== "application/pdf"
                              )
                            ) {
                              event.target.value = "";
                              setError(
                                "Select a PDF file no larger than 10 MB.",
                              );
                              return;
                            }

                            setError("");
                            setFile(next);
                          }}
                          className="mt-4 block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-600 file:px-4 file:py-2.5 file:font-bold file:text-white"
                        />
                      </label>

                      {file && (
                        <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                          <FileCheck2
                            size={20}
                            className="shrink-0 text-emerald-600"
                          />
                          <div className="min-w-0">
                            <p className="break-all text-xs font-bold text-emerald-900">
                              {file.name}
                            </p>
                            <p className="mt-1 text-[10px] text-emerald-700">
                              {(file.size / 1024 / 1024).toFixed(2)} MB
                            </p>
                          </div>
                        </div>
                      )}

                      <p className="text-xs leading-6 text-slate-600">
                        After server validation and secure storage, the
                        certificate delivery workflow will make the PDF
                        available to the verified student and request
                        automatic email delivery.
                      </p>
                    </>
                  )}

                  <label className="block">
                    <span className="mb-2 block text-xs font-bold text-slate-700">
                      {["revoke", "return-form"].includes(action)
                        ? "Required reason"
                        : "Administrative notes (optional)"}
                    </span>

                    <textarea
                      value={notes}
                      onChange={(event) =>
                        setNotes(event.target.value)
                      }
                      required={["revoke", "return-form"].includes(
                        action,
                      )}
                      minLength={
                        ["revoke", "return-form"].includes(action)
                          ? 10
                          : undefined
                      }
                      maxLength={500}
                      rows={3}
                      disabled={busy}
                      className={INPUT}
                      placeholder="Enter review notes..."
                    />
                  </label>

                  <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3">
                    <input
                      type="checkbox"
                      required
                      checked={confirmed}
                      disabled={busy}
                      onChange={(event) =>
                        setConfirmed(event.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 accent-blue-600"
                    />

                    <span className="text-xs leading-5 text-slate-700">
                      I have reviewed the student identity, internship
                      information and requested administrative action.
                    </span>
                  </label>

                  {error && (
                    <p
                      role="alert"
                      className="rounded-xl bg-rose-50 p-3 text-xs text-rose-800"
                    >
                      {error}
                    </p>
                  )}

                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setAction(null);
                        setFile(null);
                        setNotes("");
                        setConfirmed(false);
                      }}
                      className={SECONDARY}
                    >
                      Cancel
                    </button>

                    <button
                      type="submit"
                      disabled={
                        busy ||
                        loading ||
                        !confirmed ||
                        !canPerform(directory, selected, action) ||
                        (
                          action === "upload-certificate" &&
                          !file
                        )
                      }
                      className={
                        action === "revoke" ? DANGER : PRIMARY
                      }
                    >
                      {busy ? (
                        <RefreshCw
                          size={16}
                          className="animate-spin"
                        />
                      ) : (
                        <CheckCircle2 size={16} />
                      )}

                      {busy
                        ? "Processing..."
                        : action === "upload-certificate"
                          ? "Upload & deliver certificate"
                          : "Confirm action"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}