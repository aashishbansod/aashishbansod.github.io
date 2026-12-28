"use client";
import Link from "next/link";
import {
  AlertCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  Clock3,
  FileQuestion,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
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
const API = "/api/admin/assessments";
const FORMAT = {
  durationMinutes: 90,
  mcqCount: 90,
  mcqMarks: 1,
  totalMarks: 90,
  passingScore: 40,
  passingMarks: 36,
  sectionCount: 3,
  questionsPerSection: 30,
  minutesPerSection: 30,
} as const;
type AssessmentStatus = "draft" | "published" | "archived";
type Assessment = {
  _id: string;
  id?: string;
  assessmentId?: string;
  title: string;
  domain: string;
  domainKey?: string;
  description?: string;
  status: AssessmentStatus;
  isActive?: boolean;
  isSelectable?: boolean;
  totalDurationMinutes?: number;
  durationMinutes?: number;
  totalQuestions?: number;
  passingScore?: number;
  createdAt?: string;
  updatedAt?: string;
  publishedAt?: string;
  questionStats?: { total?: number; activeTotal?: number; activeEasy?: number; activeMedium?: number; activeHard?: number; activeComplete: boolean };
};
type ApiPayload = {
  success?: boolean;
  message?: string;
  error?: string | { message?: string; code?: string };
  code?: string;
  data?: unknown;
  items?: unknown;
  assessments?: unknown;
  stats?: Record<string, unknown>;
  requiresConfirmation?: boolean;
  pagination?: { totalPages?: number };
  configuration?: { planFlow?: { selectionWindowHours?: number; requiresPassedAssessment?: boolean; requiresDeclaredResult?: boolean; requiresVerifiedPayment?: boolean; requiresStudentOperationsApproval?: boolean; plans?: { code: string; durationMonths: number; amount: number; currency: string }[] } };
  meta?: { authenticated?: boolean; adminId?: string };
};
type AssessmentForm = { title: string; domain: string; description: string };
type Notice = { kind: "success" | "error" | "info"; message: string };
const EMPTY_FORM: AssessmentForm = { title: "", domain: "", description: "" };
function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}
function getApiMessage(payload: ApiPayload | null, fallback: string): string {
  if (typeof payload?.message === "string" && payload.message.trim()) return payload.message;
  if (typeof payload?.error === "string" && payload.error.trim()) return payload.error;
  if (payload?.error && typeof payload.error === "object" && payload.error.message) {
    return payload.error.message;
  }
  return fallback;
}
function normalizeStatus(value: unknown): AssessmentStatus {
  return value === "published" || value === "archived" ? value : "draft";
}
function normalizeAssessment(value: unknown): Assessment | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const id = asText(row._id) || asText(row.id);
  if (!/^[a-f0-9]{24}$/i.test(id) || !["draft", "published", "archived"].includes(asText(row.status))) return null;
  const questionStats = row.questionStats && typeof row.questionStats === "object"
    ? row.questionStats as Record<string, unknown>
    : {};
  return {
    _id: id,
    id,
    assessmentId: asText(row.assessmentId) || undefined,
    title: asText(row.title) || "Untitled assessment",
    domain: asText(row.domain) || asText(row.domainKey) || "General",
    domainKey: asText(row.domainKey) || undefined,
    description: asText(row.description),
    status: normalizeStatus(row.status),
    isActive: row.isActive === true,
    isSelectable: row.isSelectable === true,
    totalDurationMinutes: numberOrUndefined(row.totalDurationMinutes ?? row.durationMinutes),
    durationMinutes: numberOrUndefined(row.durationMinutes ?? row.totalDurationMinutes),
    totalQuestions: numberOrUndefined(row.totalQuestions),
    passingScore: numberOrUndefined(row.passingScore),
    createdAt: asText(row.createdAt) || undefined,
    updatedAt: asText(row.updatedAt) || undefined,
    publishedAt: asText(row.publishedAt) || undefined,
    questionStats: {
      total: numberOrUndefined(questionStats.total),
      activeTotal: numberOrUndefined(questionStats.activeTotal),
      activeEasy: numberOrUndefined(questionStats.activeEasy),
      activeMedium: numberOrUndefined(questionStats.activeMedium),
      activeHard: numberOrUndefined(questionStats.activeHard),
      activeComplete: questionStats.activeComplete === true,
    },
  };
}
function numberOrUndefined(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}
function extractAssessments(payload: ApiPayload | null): Assessment[] {
  if (!payload) return [];
  const candidates: unknown[] = [payload.data, payload.assessments, payload.items];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.map(normalizeAssessment).filter((x): x is Assessment => x !== null);
    if (candidate && typeof candidate === "object") {
      const record = candidate as Record<string, unknown>;
      for (const key of ["items", "assessments", "data", "results"]) {
        if (Array.isArray(record[key])) {
          return (record[key] as unknown[]).map(normalizeAssessment).filter((x): x is Assessment => x !== null);
        }
      }
    }
  }
  return [];
}
function formatDate(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}
function statusClasses(status: AssessmentStatus): string {
  if (status === "published") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "archived") return "border-slate-200 bg-slate-100 text-slate-600";
  return "border-amber-200 bg-amber-50 text-amber-800";
}
export default function AdminAssessmentsPage() {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | AssessmentStatus>("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const mutationRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [authorized, setAuthorized] = useState(false);
  const [role, setRole] = useState("");
  const [query, setQuery] = useState("");
  const canManage = authorized && ["superadmin", "admin", "assessmentmanager"].includes(role) && !loading && !refreshing && search.normalize("NFKC").trim() === query;
  const canUnpublish = canManage && role === "superadmin";
  const [editId, setEditId] = useState("");
  const [policy, setPolicy] = useState<{ hours: number; plans: { durationMonths: number; amount: number }[] } | null>(null);
  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null);
  const [form, setForm] = useState<AssessmentForm>(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pageError, setPageError] = useState("");
  const requestCounter = useRef(0);
  const selected = useMemo(
    () => assessments.find((item) => item._id === selectedId) ?? null,
    [assessments, selectedId],
  );
  const filtered = assessments;
  const loadAssessments = useCallback(async (quiet = false, preferredId?: string) => {
    const requestId = ++requestCounter.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setPageError("");
    setAuthorized(false);
    setRole("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: "50" });
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (query) params.set("search", query);
      const response = await fetch(`${API}?${params.toString()}`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null) as ApiPayload | null;
      if (requestId !== requestCounter.current) return;
      if (response.status === 401) { window.location.replace("/admin/login"); throw new Error("Admin session expired."); }
      if (!response.ok || payload?.success !== true || payload.meta?.authenticated !== true || !Array.isArray(payload.data)) throw new Error(getApiMessage(payload, `Unable to load assessments (HTTP ${response.status}).`));
      const flow = payload.configuration?.planFlow;
      if (flow?.selectionWindowHours !== 72 || !Array.isArray(flow.plans) || flow.plans.length !== 3 || ![1,3,6].every(month => flow.plans!.some(plan => plan.durationMonths === month && plan.currency === "INR" && Number.isSafeInteger(plan.amount) && plan.amount === ({ 1: 499, 3: 999, 6: 1699 } as Record<number, number>)[month]))) throw new Error("Invalid internship policy response.");
      if (flow.requiresPassedAssessment !== true || flow.requiresDeclaredResult !== true || flow.requiresVerifiedPayment !== true || flow.requiresStudentOperationsApproval !== true || !["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"].every((code, index) => flow.plans!.some(plan => plan.code === code && plan.durationMonths === [1, 3, 6][index]))) throw new Error("Internship policy is incomplete.");
      const session = await fetch("/api/admin/dashboard", { credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } });
      const identity = await session.json().catch(() => null) as { success?: boolean; admin?: { id?: string; role?: string }; meta?: { authenticated?: boolean } } | null;
      if (requestId !== requestCounter.current) return;
      if (session.status === 401) { window.location.replace("/admin/login"); throw new Error("Admin session expired."); }
      const verifiedRole = session.ok && identity?.success === true && identity.meta?.authenticated === true && Boolean(payload.meta?.adminId) && identity.admin?.id === payload.meta?.adminId ? asText(identity.admin?.role).toLowerCase().replace(/[^a-z]/g, "") : "";
      if (!verifiedRole) throw new Error("Unable to verify Main Admin identity. Refresh or sign in again.");
      setRole(verifiedRole);
      setPolicy({ hours: flow.selectionWindowHours, plans: flow.plans });
      setTotalPages(Math.min(10000, Math.max(0, Number.isSafeInteger(payload.pagination?.totalPages) ? payload.pagination!.totalPages! : 0)));
      setAuthorized(true);
      const rows = extractAssessments(payload);
      if (requestId !== requestCounter.current) return;
      if (rows.length !== payload.data.length || new Set(rows.map(row => row._id)).size !== rows.length) throw new Error("Invalid or duplicate assessment records returned by server.");
      setAssessments(rows);
      setSelectedId((current) => {
        const wanted = preferredId || current;
        const match = rows.find((item) => item._id === wanted);
        return match?._id ?? rows[0]?._id ?? "";
      });
    } catch (error) {
      if (requestId === requestCounter.current) {
        setAuthorized(false);
        setAssessments([]);
        setSelectedId("");
        setPolicy(null);
        setModalMode(null);
        setPageError(error instanceof Error ? error.message : "Unable to load assessments.");
      }
    } finally {
      window.clearTimeout(timeout);
      if (requestId === requestCounter.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [query, statusFilter, page]);
  useEffect(() => {
    const requestCounterRef = requestCounter;
    const timer = window.setTimeout(() => { void loadAssessments(); }, 0);
    return () => {
      window.clearTimeout(timer);
      ++requestCounterRef.current;
      abortRef.current?.abort();
    };
  }, [loadAssessments]);
  useEffect(() => { const timer = window.setTimeout(() => { setPage(1); setQuery(search.normalize("NFKC").trim()); }, 350); return () => window.clearTimeout(timer); }, [search]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  function openCreate() {
    if (!canManage || mutationRef.current) return;
    setForm(EMPTY_FORM);
    setFormError("");
    setModalMode("create");
  }
  function openEdit(item: Assessment) {
    if (!canManage || mutationRef.current || item.status !== "draft") return;
    setEditId(item._id);
    setForm({ title: item.title, domain: item.domain, description: item.description ?? "" });
    setFormError("");
    setModalMode("edit");
  }
  async function saveAssessment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || mutationRef.current || !modalMode) return;
    const title = form.title.normalize("NFKC").trim();
    const domain = form.domain.normalize("NFKC").trim();
    const description = form.description.normalize("NFKC").trim();
    if (title.length < 3 || title.length > 160 || /[<>\x00-\x1f\x7f]/.test(title)) {
      setFormError("Title must contain between 3 and 160 characters.");
      return;
    }
    if (domain.length < 2 || domain.length > 120 || /[<>\x00-\x1f\x7f]/.test(domain)) {
      setFormError("Domain must contain between 2 and 120 characters.");
      return;
    }
    if (description.length > 2000) {
      setFormError("Description cannot exceed 2,000 characters.");
      return;
    }
    if (modalMode === "edit" && (selected?.status !== "draft" || selected._id !== editId)) {
      setFormError("Only draft assessments can be edited.");
      return;
    }
    mutationRef.current = true;
    setSaving(true);
    setFormError("");
    try {
      const isEdit = modalMode === "edit" && selected !== null;
      const body = isEdit
        ? { id: selected._id, title, domain, description }
        : { title, domain, description };
      const response = await fetch(API, {
        method: isEdit ? "PUT" : "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => null) as ApiPayload | null;
      if (response.status === 401 || response.status === 403) { setAuthorized(false); setRole(""); if (response.status === 401) window.location.replace("/admin/login"); }
      if (!response.ok || payload?.success !== true) throw new Error(getApiMessage(payload, `Unable to ${isEdit ? "update" : "create"} assessment.`));
      const record = normalizeAssessment(payload?.data);
      setModalMode(null);
      setNotice({ kind: "success", message: getApiMessage(payload, isEdit ? "Assessment updated." : "Draft assessment created. Add questions from the Questions section.") });
      await loadAssessments(true, record?._id ?? (isEdit ? selected?._id : undefined));
    } catch (error) {
      setFormError((error instanceof Error ? error.message : "Unable to save assessment.") + " Refresh the directory before retrying if the request outcome is uncertain.");
    } finally {
      mutationRef.current = false;
      setSaving(false);
    }
  }
  function readyToPublish(item: Assessment): boolean {
    const stats = item.questionStats;
    return stats?.activeComplete === true && [stats.activeEasy, stats.activeMedium, stats.activeHard].every(count => Number.isSafeInteger(count) && Number(count) >= FORMAT.questionsPerSection) && Number(stats.activeTotal) >= FORMAT.mcqCount;
  }
  async function changeLifecycle(action: "publish" | "archive" | "return_to_draft") {
    if (!canManage || !selected || mutationRef.current) return;
    if (action === "publish" && !readyToPublish(selected)) return;
    if (action === "return_to_draft" && (!canUnpublish || selected.status !== "published")) return;
    if (action === "archive" && selected.status !== "published") return;
    if (action === "publish" && selected.status !== "draft") return;
    const label = action === "publish" ? "publish" : action === "archive" ? "archive" : "unpublish and return to draft";
    const warning = action === "publish"
      ? `Publish “${selected.title}”? The API will validate the required published question bank first.`
      : action === "archive"
        ? `Archive “${selected.title}”? Students will no longer be able to select it.`
        : `Unpublish “${selected.title}”? This removes it from student selection and unlocks its question bank. Only Super Admin is allowed to do this.`;
    if (!window.confirm(warning)) return;
    mutationRef.current = true;
    setLifecycleBusy(true);
    try {
      const response = await fetch(API, {
        method: "PUT",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          id: selected._id,
          action,
          ...(action === "return_to_draft" ? { confirmUnpublish: true } : {}),
        }),
      });
      const payload = await response.json().catch(() => null) as ApiPayload | null;
      if (response.status === 401 || response.status === 403) { setAuthorized(false); setRole(""); if (response.status === 401) window.location.replace("/admin/login"); }
      if (!response.ok || payload?.success !== true) throw new Error(getApiMessage(payload, `Unable to ${label}.`));
      setNotice({ kind: "success", message: getApiMessage(payload, `Assessment ${label} successful.`) });
      await loadAssessments(true, selected._id);
    } catch (error) {
      await loadAssessments(true, selected._id);
      setNotice({ kind: "error", message: error instanceof Error ? error.message : `Unable to ${label}.` });
    } finally {
      mutationRef.current = false;
      setLifecycleBusy(false);
    }
  }
  const totalDraft = assessments.filter((item) => item.status === "draft").length;
  const totalPublished = assessments.filter((item) => item.status === "published").length;
  const totalArchived = assessments.filter((item) => item.status === "archived").length;
  const stats = selected?.questionStats;
  return (
    <main className="min-h-screen bg-slate-50 px-3 py-5 text-slate-900 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1480px] space-y-5">
        <header className="flex flex-col justify-between gap-4 rounded-3xl border border-slate-200 bg-white text-slate-950 p-5 shadow-sm sm:p-7 lg:flex-row lg:items-center">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-blue-700">
              <ShieldCheck size={14} /> CyberNet Careers · Admin
            </div>
            <h1 className="mt-3 text-2xl font-black tracking-tight sm:text-3xl">Assessment Management</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Manage assessment eligibility, question readiness and the internship admission lifecycle.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void loadAssessments(true)} disabled={refreshing || loading || saving || lifecycleBusy || Boolean(modalMode)} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60">
              <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} /> Refresh
            </button>
            <button type="button" onClick={openCreate} disabled={!canManage || saving || lifecycleBusy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-blue-700">
              <Plus size={16} /> Create assessment
            </button>
          </div>
        </header>
        {authorized && !canManage && !loading && !refreshing && <NoticeBanner kind="info" message="Read-only access. Assessment changes require a verified management role." onClose={() => {}} />}
        {pageError && <NoticeBanner kind="error" message={pageError} onClose={() => setPageError("")} />}
        {notice && <NoticeBanner kind={notice.kind} message={notice.message} onClose={() => setNotice(null)} />}
        {policy && authorized && <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="text-lg font-black">Internship admission policy</h2><p className="mt-2 text-sm text-slate-600">90 MCQs · 90 minutes · 36/90 to pass · Coding disabled</p><p className="mt-2 text-sm text-slate-600">Main Admin approval → declared assessment pass → plan selection and payment within the original {policy.hours}-hour applicant validity window → verified payment → Student Admin review → dashboard activation. Checkout retries do not extend the original deadline.</p><div className="mt-4 grid gap-3 sm:grid-cols-3">{[...policy.plans].sort((a,b) => a.durationMonths-b.durationMonths).map(plan => <InfoTile key={plan.durationMonths} label={`${plan.durationMonths} month plan`} value={new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR",maximumFractionDigits:0}).format(plan.amount)} detail="Server-provided price" />)}</div></section>}
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Total records loaded" value={assessments.length} detail="Live API results" icon={<BookOpen size={18} />} />
          <Metric label="Draft" value={totalDraft} detail="Drafts on this page" icon={<Pencil size={18} />} />
          <Metric label="Published" value={totalPublished} detail="Published records in current result set" icon={<CheckCircle2 size={18} />} />
          <Metric label="Archived" value={totalArchived} detail="Archived records on this page" icon={<Archive size={18} />} />
        </section>
        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-lg font-black">Assessments</h2>
              <p className="mt-1 text-xs text-slate-500">Search and filter live records. Only draft assessments can be edited; permanent deletion is disabled.</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-[minmax(220px,1fr)_170px]">
              <label className="relative block">
                <span className="sr-only">Search assessments</span>
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={search} disabled={saving || lifecycleBusy || Boolean(modalMode)} onChange={(event) => setSearch(event.target.value)} maxLength={120} placeholder="Search title, domain or ID" className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
              </label>
              <select aria-label="Filter assessment status" value={statusFilter} disabled={saving || lifecycleBusy || Boolean(modalMode)} onChange={(event) => { setPage(1); setStatusFilter(event.target.value as "all" | AssessmentStatus); }} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100">
                <option value="all">All statuses</option>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>
          {loading ? (
            <div className="flex items-center justify-center gap-3 px-6 py-16 text-sm font-semibold text-slate-500"><Loader2 size={20} className="animate-spin" /> Loading assessments…</div>
          ) : filtered.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <FileQuestion size={34} className="mx-auto text-slate-300" />
              <h3 className="mt-3 font-bold text-slate-800">No assessments found</h3>
              <p className="mt-1 text-sm text-slate-500">Try another filter or create a new assessment draft.</p>
              {page > 1 && <button type="button" onClick={() => setPage(1)} className="mt-3 rounded-lg border px-3 py-2 text-sm">Return to first page</button>}
              <button type="button" onClick={openCreate} disabled={!canManage || saving || lifecycleBusy} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700"><Plus size={15} /> Create assessment</button>
            </div>
          ) : (
            <div className="grid min-w-0 lg:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)]">
              <div className="max-h-[760px] overflow-y-auto border-b border-slate-200 p-3 sm:p-4 lg:border-b-0 lg:border-r">
                <div className="space-y-2">
                  {filtered.map((item) => {
                    const active = item._id === selectedId;
                    return (
                      <button key={item._id} type="button" disabled={saving || lifecycleBusy || Boolean(modalMode)} onClick={() => setSelectedId(item._id)} className={`w-full rounded-2xl border p-4 text-left transition ${active ? "border-blue-300 bg-blue-50/70 ring-1 ring-blue-100" : "border-slate-200 bg-white hover:border-blue-200 hover:bg-slate-50"}`}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="break-words text-sm font-extrabold text-slate-900">{item.title}</p>
                            <p className="mt-1 truncate text-xs font-semibold text-blue-700">{item.domain}</p>
                            <p className="mt-1 truncate text-[11px] text-slate-400">{item.assessmentId || item._id}</p>
                          </div>
                          <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-extrabold capitalize ${statusClasses(item.status)}`}>{item.status}</span>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-slate-500">
                          <span>{FORMAT.mcqCount} MCQs</span><span>{FORMAT.durationMinutes} minutes</span><span>{FORMAT.totalMarks} marks</span><span>Created {formatDate(item.createdAt)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <p className="px-1 pt-3 text-[11px] text-slate-400">Page {page} of {Math.max(1, totalPages)} · Up to 50 records per page.</p>
                <div className="mt-3 flex gap-2"><button type="button" disabled={page <= 1 || loading || refreshing || saving || lifecycleBusy || Boolean(modalMode)} onClick={() => setPage(p => p - 1)} className="rounded-lg border px-3 py-2 text-xs disabled:opacity-40">Previous</button><button type="button" disabled={page >= totalPages || loading || refreshing || saving || lifecycleBusy || Boolean(modalMode)} onClick={() => setPage(p => p + 1)} className="rounded-lg border px-3 py-2 text-xs disabled:opacity-40">Next</button></div>
              </div>
              <div className="min-w-0 p-4 sm:p-6">
                {!selected ? (
                  <div className="flex min-h-80 flex-col items-center justify-center text-center">
                    <FileQuestion size={32} className="text-slate-300" />
                    <p className="mt-3 font-bold">Select an assessment</p>
                    <p className="mt-1 max-w-xs text-sm text-slate-500">Choose a record from the list to view details and available actions.</p>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2.5 py-1 text-[10px] font-extrabold capitalize ${statusClasses(selected.status)}`}>{selected.status}</span>
                      {selected.isSelectable && <span className="rounded-full border border-blue-100 bg-blue-50 px-2.5 py-1 text-[10px] font-extrabold text-blue-700">Student selectable</span>}
                    </div>
                    <h2 className="mt-3 break-words text-2xl font-black tracking-tight">{selected.title}</h2>
                    <p className="mt-1 text-sm font-bold text-blue-700">{selected.domain}</p>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-600">{selected.description || "No description provided."}</p>
                    <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <InfoTile label="MCQ questions" value={`${stats?.activeTotal ?? "—"} / ${FORMAT.mcqCount}`} detail="1 mark per question" />
                      <InfoTile label="Total duration" value={`${selected.totalDurationMinutes ?? FORMAT.durationMinutes} min`} detail="Required: 90 minutes" />
                      <InfoTile label="Passing score" value={`${selected.passingScore ?? FORMAT.passingScore}%`} detail={`${FORMAT.passingMarks} of 90 marks`} />
                      <InfoTile label="Difficulty levels" value={`${FORMAT.sectionCount} levels`} detail="Easy · Medium · Hard" />
                    </div>
                    <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <div className="flex items-center gap-2 text-sm font-extrabold"><Clock3 size={16} className="text-blue-600" /> Assessment format</div>
                      <p className="mt-2 text-xs leading-5 text-slate-600">90 MCQs × 1 mark = 90 marks in 90 minutes. The assessment is divided into three timed difficulty levels: Easy (30 questions / 30 minutes), Medium (30 questions / 30 minutes) and Hard (30 questions / 30 minutes). Questions and options are randomized per the assessment configuration. The server validates the complete question bank before publishing.</p>
                    </div>
                    <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-3">
                        <p className="text-xs font-extrabold text-emerald-800">Easy level</p>
                        <p className="mt-1 text-lg font-black text-slate-900">30 MCQs</p>
                        <p className="text-[11px] font-medium text-slate-500">30 minutes · 30 marks</p>
                      </div>
                      <div className="rounded-xl border border-amber-100 bg-amber-50/70 p-3">
                        <p className="text-xs font-extrabold text-amber-800">Medium level</p>
                        <p className="mt-1 text-lg font-black text-slate-900">30 MCQs</p>
                        <p className="text-[11px] font-medium text-slate-500">30 minutes · 30 marks</p>
                      </div>
                      <div className="rounded-xl border border-rose-100 bg-rose-50/70 p-3">
                        <p className="text-xs font-extrabold text-rose-800">Hard level</p>
                        <p className="mt-1 text-lg font-black text-slate-900">30 MCQs</p>
                        <p className="text-[11px] font-medium text-slate-500">30 minutes · 30 marks</p>
                      </div>
                    </div>
                    <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
                      <p className="font-bold">{readyToPublish(selected) ? "Question bank ready" : "Question bank requires review"}</p>
                      <p className="mt-1 text-xs">Active questions: Easy {stats?.activeEasy ?? "—"} · Medium {stats?.activeMedium ?? "—"} · Hard {stats?.activeHard ?? "—"}. At least 30 per level and server readiness confirmation are required.</p>
                      <p className="mt-2 text-xs">Student availability: {selected.status === "published" && selected.isActive && selected.isSelectable ? "Enabled by API" : "Not confirmed as available"}.</p>
                    </div>
                    <div className="mt-5 flex flex-wrap gap-2">
                      <Link href={`/admin/questions?assessmentId=${encodeURIComponent(selected._id)}`} className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-sm font-bold text-blue-700 hover:bg-blue-100"><FileQuestion size={15} /> Manage questions</Link>
                      {selected.status === "draft" && <button type="button" onClick={() => openEdit(selected)} disabled={!canManage || saving || lifecycleBusy} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"><Pencil size={15} /> Edit draft</button>}
                      {selected.status === "draft" && <button type="button" onClick={() => void changeLifecycle("publish")} disabled={!canManage || saving || lifecycleBusy || !readyToPublish(selected)} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60">{lifecycleBusy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Publish</button>}
                      {selected.status === "published" && <button type="button" onClick={() => void changeLifecycle("archive")} disabled={!canManage || saving || lifecycleBusy} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60">{lifecycleBusy ? <Loader2 size={15} className="animate-spin" /> : <Archive size={15} />} Archive</button>}
                      {selected.status === "published" && canUnpublish && <button type="button" onClick={() => void changeLifecycle("return_to_draft")} disabled={!canManage || saving || lifecycleBusy} className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-60">Unpublish to draft</button>}
                    </div>
                    <p className="mt-4 text-[11px] leading-5 text-slate-400">Created {formatDate(selected.createdAt)} · Updated {formatDate(selected.updatedAt)} · Published {formatDate(selected.publishedAt)}</p>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setModalMode(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="assessment-form-title" className="my-auto w-full max-w-xl rounded-3xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 p-5 sm:p-6">
              <div><h2 id="assessment-form-title" className="text-xl font-black">{modalMode === "create" ? "Create assessment draft" : "Edit assessment draft"}</h2><p className="mt-1 text-sm text-slate-500">Questions are managed in the separate Questions page.</p></div>
              <button type="button" onClick={() => setModalMode(null)} disabled={saving} aria-label="Close dialog" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X size={18} /></button>
            </div>
            <form onSubmit={saveAssessment} className="space-y-4 p-5 sm:p-6">
              <label className="block"><span className="mb-1.5 block text-sm font-bold text-slate-700">Assessment title <span className="text-red-600">*</span></span><input autoFocus required minLength={3} maxLength={160} value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} placeholder="e.g. Java Full Stack Eligibility Assessment" className="w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /></label>
              <label className="block"><span className="mb-1.5 block text-sm font-bold text-slate-700">Domain <span className="text-red-600">*</span></span><input required minLength={2} maxLength={120} value={form.domain} onChange={(event) => setForm((current) => ({ ...current, domain: event.target.value }))} placeholder="e.g. Java Full Stack" className="w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /><span className="mt-1 block text-xs text-slate-400">Use the same domain as the internship/student eligibility flow.</span></label>
              <label className="block"><span className="mb-1.5 block text-sm font-bold text-slate-700">Description</span><textarea rows={4} maxLength={2000} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="Describe the skills assessed and instructions for students…" className="w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /><span className="mt-1 block text-right text-xs text-slate-400">{form.description.length}/2000</span></label>
              <div className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs leading-5 text-blue-800">The API creates new assessments as drafts. The fixed assessment format is 90 MCQs in 90 minutes, split equally across Easy, Medium and Hard levels. Publishing is enabled only after the server validates the complete 90-question bank (30 questions per level).</div>
              {formError && <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertCircle size={17} className="mt-0.5 shrink-0" /><span>{formError}</span></div>}
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => setModalMode(null)} disabled={saving} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={saving || !canManage} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60">{saving && <Loader2 size={15} className="animate-spin" />}{saving ? "Saving…" : modalMode === "create" ? "Create draft" : "Save changes"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
function Metric({ label, value, detail, icon }: { label: string; value: string | number; detail: string; icon: ReactNode }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between gap-3"><span className="text-xs font-bold text-slate-500">{label}</span><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-700">{icon}</span></div><p className="mt-3 text-2xl font-black tabular-nums text-slate-950">{value}</p><p className="mt-1 text-[11px] text-slate-400">{detail}</p></div>;
}
function InfoTile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 break-words text-sm font-black text-slate-900">{value}</p><p className="mt-1 text-[10px] leading-4 text-slate-500">{detail}</p></div>;
}
function NoticeBanner({ kind, message, onClose }: { kind: Notice["kind"]; message: string; onClose: () => void }) {
  const styles = kind === "success"
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : kind === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : "border-blue-200 bg-blue-50 text-blue-800";
  return <div role={kind === "error" ? "alert" : "status"} className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${styles}`}><div className="flex min-w-0 items-start gap-2"><AlertCircle size={17} className="mt-0.5 shrink-0" /><p className="break-words">{message}</p></div><button type="button" onClick={onClose} aria-label="Dismiss message" className="shrink-0 rounded-md p-1 hover:bg-black/5"><X size={15} /></button></div>;
}
