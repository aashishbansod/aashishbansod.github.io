"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Award, ShieldCheck, RefreshCw, Search, LockKeyhole, ArrowLeft, ArrowRight, CheckCircle2, CircleAlert } from "lucide-react";

type RecordValue = Record<string, unknown>;
type Action = "request-review" | "approve-eligibility" | "verify-form" | "request-correction" | "generate-draft" | "verify-pdf" | "approve-and-send" | "send-email";
const API = "/api/student-admin/certificates";
const LIMIT = 20;
const MAX_AGE = 120000;
const DAY = 86400000;
function enrollmentMatches(row: RecordValue | undefined): boolean {
  if (!row) return false;
  const plan = plans.find(p => p.code === row.internshipPlanCode);
  const start = Date.parse(str(row.internshipStartedAt)), end = Date.parse(str(row.internshipEndsAt));
  return !!plan && row.internshipDurationDays === plan.days && Number.isFinite(start) && Number.isFinite(end) && end - start === plan.days * DAY && end <= Date.now();
}
const plans = [{ code: "ONE_MONTH", name: "1 Month", days: 30, months: 1, amount: 499, weeks: 4 }, { code: "THREE_MONTHS", name: "3 Months", days: 90, months: 3, amount: 999, weeks: 12 }, { code: "SIX_MONTHS", name: "6 Months", days: 180, months: 6, amount: 1699, weeks: 25 }] as const;
const statuses = ["all", "pending", "issued", "revoked", "expired"] as const;
const button = "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed";
const primary = `${button} bg-blue-700 text-white hover:bg-blue-800`;
const secondary = `${button} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";
function object(value: unknown): RecordValue { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {}; }
function str(value: unknown): string { return typeof value === "string" ? value : ""; }
function count(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid server count."); return value; }
function id(value: string): boolean { return /^[a-f0-9]{24}$/i.test(value); }
function date(value: unknown): string { const d = new Date(str(value)); return Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "Unavailable"; }
function label(value: unknown): string { return str(value).replace(/[-_]/g, " ") || "Unavailable"; }
class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function request(url: string, options: RequestInit): Promise<RecordValue> {
  const response = await fetch(url, { ...options, credentials: "same-origin", cache: "no-store", redirect: "error", headers: { Accept: "application/json", ...(options.method === "POST" ? { "Content-Type": "application/json" } : {}) } });
  if (response.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new ApiError("Invalid server response.", response.status);
  const payload = object(await response.json().catch(() => null));
  if (!response.ok || payload.success !== true) throw new ApiError(str(payload.message) || `Request failed (${response.status}).`, response.status);
  return payload;
}
function parse(payload: RecordValue, expectedPage: number) {
  const data = object(payload.data), pagination = object(data.pagination), capabilities = object(data.capabilities);
  const meta = object(payload.meta);
  const generatedAt = str(meta.generatedAt), timestamp = Date.parse(generatedAt);
  if (!Number.isFinite(timestamp) || timestamp > Date.now() + 30000 || Date.now() - timestamp > MAX_AGE || meta.evidenceVersion !== 4 || meta.eligibilityPolicyVersion !== 3 || meta.requiredProgressPercentage !== 100 || meta.mandatoryProjectRequired !== true || meta.verifiedPaymentRequired !== true || meta.mainAdminApprovalRequired !== true || meta.automaticCertificateIssuance !== false || meta.automaticPdfGenerationAfterVerification !== true || meta.pdfTemplateVersion !== 4 || meta.automaticEmailDeliveryAfterIssuance !== true || meta.uncertainEmailDeliveryAutomaticRetry !== false || meta.weeklyAssessmentScheduleMode !== "enrollment" || !plans.every(p => object(meta.weeklyAssessmentCounts)[p.code] === p.weeks) || meta.weeklyAssessmentPassingRequired !== false || meta.weeklyAssessmentResultMode !== "score-only") throw new Error("Certificate policy or snapshot is invalid. Refresh to retry.");
  const configured = Array.isArray(data.plans) ? data.plans.map(object) : [];
  if (configured.length !== plans.length || !plans.every(p => configured.filter(x => x.code === p.code && x.durationDays === p.days && x.durationMonths === p.months && x.amount === p.amount && x.amountInPaise === p.amount * 100 && x.currency === "INR" && x.maximumWeekNumber === p.weeks).length === 1)) throw new Error("Internship plan configuration mismatch.");
  if (pagination.page !== expectedPage || pagination.limit !== LIMIT || typeof capabilities.requestReview !== "boolean" || typeof capabilities.approveEligibility !== "boolean" || ["verifyForm", "requestCorrection", "generateDraft", "preview", "verifyPdf", "issue", "sendEmail"].some(key => typeof capabilities[key] !== "boolean")) throw new Error("Invalid server capabilities or pagination.");
  if (!Array.isArray(data.records)) throw new Error("Certificate records unavailable.");
  const rows = data.records.map(object), ids = new Set<string>();
  for (const row of rows) { const key = str(row.id); if (!id(key) || !id(str(row.mainStudentId)) || ids.has(key)) throw new Error("Invalid certificate identity."); ids.add(key); }
  const total = count(pagination.total), totalPages = count(pagination.totalPages);
  if (rows.length > LIMIT || rows.length > total || totalPages !== Math.ceil(total / LIMIT)) throw new Error("Invalid server pagination.");
  return { rows, total, totalPages, stats: object(data.stats), capabilities, generatedAt, receivedAt: Date.now() };
}
type Directory = ReturnType<typeof parse>;
function Detail({ name, value }: { name: string; value: string }) { return <div className="min-w-0 rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{name}</p><p className="mt-1 break-words text-sm font-semibold">{value || "Unavailable"}</p></div>; }
export default function StudentAdminCertificatesPage() {
  const [online, setOnline] = useState(true);
  const [clock, setClock] = useState(0);
  const [previewOpened, setPreviewOpened] = useState(false);
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [page, setPage] = useState(1), [status, setStatus] = useState("all"), [plan, setPlan] = useState("all");
  const [query, setQuery] = useState(""), [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [blocked, setBlocked] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const [studentId, setStudentId] = useState(""), [selected, setSelected] = useState(""), [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [previewReviewed, setPreviewReviewed] = useState(false);
  const sequence = useRef(0), controller = useRef<AbortController | null>(null), mutation = useRef<AbortController | null>(null), busyRef = useRef(false);
  const load = useCallback(async () => {
    if (!navigator.onLine) { setDirectory(null); setLoading(false); return; }
    controller.current?.abort(); const c = new AbortController(); controller.current = c; const token = ++sequence.current;
    let timedOut = false;
    const timer = window.setTimeout(() => { timedOut = true; c.abort(); }, 25000);
    setLoading(true); setError(""); setDirectory(null); setConfirmed(false); setPreviewReviewed(false); setPreviewOpened(false); setReason("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(LIMIT), status, planCode: plan, search });
      const next = parse(await request(`${API}?${params}`, { signal: c.signal }), page);
      if (token !== sequence.current || c.signal.aborted) return;
      setBlocked(false); setClock(Date.now()); setDirectory(next); setLoadedKey(params.toString()); setUncertain(false);
      if (page > Math.max(1, next.totalPages)) setPage(Math.max(1, next.totalPages));
    } catch (cause) {
      if (token !== sequence.current || (c.signal.aborted && !timedOut)) return;
      if (cause instanceof ApiError && [401, 403].includes(cause.status)) { setBlocked(true); setSelected(""); setStudentId(""); }
      setError(timedOut ? "Request timed out. Refresh to retry." : cause instanceof Error ? cause.message : "Unable to load certificates.");
    } finally { window.clearTimeout(timer); if (token === sequence.current) setLoading(false); }
  }, [page, status, plan, search]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => { window.clearTimeout(timer); controller.current?.abort(); };
  }, [load]);
  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const network = () => { setOnline(navigator.onLine); setConfirmed(false); setPreviewReviewed(false); setPreviewOpened(false); if (!navigator.onLine) { controller.current?.abort(); mutation.current?.abort(); setDirectory(null); setLoading(false); } else if (!busyRef.current) void load(); };
    const initialize = window.setTimeout(() => { setOnline(navigator.onLine); tick(); }, 0);
    const timer = window.setInterval(tick, 5000);
    window.addEventListener("online", network); window.addEventListener("offline", network);
    return () => { window.clearTimeout(initialize); window.clearInterval(timer); window.removeEventListener("online", network); window.removeEventListener("offline", network); };
  }, [load]);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (busyRef.current || reason.trim() || studentId.trim()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [reason, studentId]);
  const fresh = !!directory && online && clock >= directory.receivedAt && clock - directory.receivedAt <= MAX_AGE && clock - Date.parse(directory.generatedAt) <= MAX_AGE;
  const currentKey = new URLSearchParams({ page: String(page), limit: String(LIMIT), status, planCode: plan, search }).toString();
  const visibleDirectory = fresh && loadedKey === currentKey && !loading && !blocked && !uncertain ? directory : null;
  const row = visibleDirectory?.rows.find(item => str(item.id) === selected);
  const canRequest = visibleDirectory?.capabilities.requestReview === true;
  const canApprove = directory?.capabilities.approveEligibility === true && row?.status === "pending" && row?.eligibilityPolicyVersion === 3 && row?.workflowStatus === "eligibility-review" && row?.eligibilityApprovalStatus === "pending" && row?.overallProgressPercentage === 100 && enrollmentMatches(row) && id(str(row?.mainStudentId));
  const revision = row?.formRevision;
  const form = object(row?.studentForm);
  const validRevision = typeof revision === "number" && Number.isSafeInteger(revision) && revision > 0 && revision <= 20;
  const pending = row?.eligibilityPolicyVersion === 3 && row?.status === "pending" && row?.eligibilityApprovalStatus === "approved" && row?.overallProgressPercentage === 100 && enrollmentMatches(row);
  const submitted = pending && validRevision && form.revision === revision && form.declarationAccepted === true && ["submitted", "under-review"].includes(str(row?.formStatus)) && ["form-submitted", "form-under-review"].includes(str(row?.workflowStatus)) && row?.pdfStatus === "not-uploaded";
  const verified = pending && validRevision && row?.formStatus === "verified" && form.revision === revision && form.declarationAccepted === true && !!str(form.certificateName).trim();
  const mainAdmin = directory?.capabilities.approveEligibility === true;
  const allowed: Record<Action, boolean> = {
    "request-review": canRequest,
    "approve-eligibility": canApprove,
    "verify-form": !!submitted && directory?.capabilities.verifyForm === true,
    "request-correction": !!submitted && directory?.capabilities.requestCorrection === true,
    "generate-draft": !!verified && directory?.capabilities.generateDraft === true && ((row?.workflowStatus === "form-verified" && row?.pdfStatus === "not-uploaded") || (mainAdmin && ((row?.workflowStatus === "awaiting-pdf" && row?.pdfStatus === "uploaded") || (row?.workflowStatus === "pdf-verified" && row?.pdfStatus === "verified")))),
    "verify-pdf": !!verified && mainAdmin && row?.workflowStatus === "awaiting-pdf" && row?.pdfStatus === "uploaded" && directory?.capabilities.verifyPdf === true,
    "approve-and-send": !!verified && mainAdmin && row?.workflowStatus === "pdf-verified" && row?.pdfStatus === "verified" && row?.pdfMalwareScanStatus === "clean" && row?.pdfFormRevision === revision && row?.pdfTemplateVersion === 4 && directory?.capabilities.issue === true && directory?.capabilities.sendEmail === true,
    "send-email": mainAdmin && validRevision && row?.status === "issued" && enrollmentMatches(row) && row?.workflowStatus === "issued" && row?.pdfStatus === "verified" && row?.pdfMalwareScanStatus === "clean" && row?.pdfFormRevision === revision && row?.pdfTemplateVersion === 4 && ["not-sent", "failed", "queued"].includes(str(row?.emailStatus)) && directory?.capabilities.sendEmail === true,
  };
  const canPreview = !!visibleDirectory && !!verified && directory?.capabilities.preview === true && id(str(row?.mainStudentId));
  async function execute(event: FormEvent<HTMLFormElement>, action: Action) {
    event.preventDefault();
    const target = action === "request-review" ? studentId.trim() : str(row?.mainStudentId);
    if (busyRef.current || !navigator.onLine || !directory || clock - directory.receivedAt > MAX_AGE || clock - Date.parse(directory.generatedAt) > MAX_AGE || disabled || !confirmed || !id(target) || !allowed[action] || (action === "approve-and-send" && !previewReviewed) || (action === "request-correction" && (reason.trim().length < 10 || reason.trim().length > 1000 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(reason)))) return;
    if (!window.confirm(`Confirm ${action.replace(/-/g, " ")} for the selected student?`)) return;
    busyRef.current = true; setBusy(true); setError(""); setMessage("");
    const c = new AbortController(); mutation.current = c; const timer = window.setTimeout(() => c.abort(), 90000);
    try {
      const result = await request(API, { method: "POST", signal: c.signal, body: JSON.stringify({ action, mainStudentId: target, ...(!["request-review", "approve-eligibility"].includes(action) ? { revision } : {}), ...(action === "request-correction" ? { reason: reason.trim() } : {}) }) });
      const outcome = object(result.data);
      if (c.signal.aborted) throw new Error("Action outcome unknown. Refresh before retrying.");
      setMessage(outcome.emailRetryRequired === true ? "Certificate issued; email queueing requires attention." : outcome.pdfGenerationRequired === true ? "Form verified. Automatic PDF generation requires an authorized retry." : outcome.pdfRetryRequired === true ? "Form verified; PDF generation requires retry." : outcome.emailQueued === true ? "Certificate email queued. Delivery is not yet confirmed." : str(result.message) || "Server accepted the action. Refreshing records."); setStudentId(""); setSelected(""); setConfirmed(false); setPreviewReviewed(false); await load();
    } catch (cause) {
      setConfirmed(false); setPreviewReviewed(false);
      setUncertain(true); setDirectory(null);
      if (cause instanceof ApiError && [401, 403].includes(cause.status)) { setDirectory(null); setBlocked(true); setSelected(""); setStudentId(""); }
      setError(c.signal.aborted ? "Outcome unknown. Refresh before retrying." : cause instanceof Error ? cause.message : "Request failed.");
    } finally { window.clearTimeout(timer); busyRef.current = false; setBusy(false); }
  }
  const disabled = !fresh || loading || busy || blocked || uncertain || !directory || loadedKey !== currentKey;
  return <main className="min-h-screen bg-slate-100 p-4 text-slate-900 sm:p-8"><div className="mx-auto max-w-7xl space-y-6">
    <header className="rounded-3xl border border-blue-100 bg-gradient-to-br from-white via-blue-50 to-white p-7 text-slate-950 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-4"><div><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-blue-700"><Award size={18}/> Student Operations</p><h1 className="mt-3 text-3xl font-bold">Certificate Management</h1><p className="mt-2 text-sm text-slate-600">Verified completion, Main Admin review and secure certificate lifecycle.</p></div><button type="button" className={secondary} disabled={loading || busy || !online} onClick={() => void load()}><RefreshCw size={16} className={loading ? "animate-spin" : ""}/> Refresh</button></div><p className="mt-5 flex items-center gap-2 text-sm"><ShieldCheck size={17}/> {loading ? "Synchronizing" : fresh ? "Authorized API connection" : "Connection unavailable"}</p></header>
    {!online && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Offline. Reconnect to verify access.</p>}{directory && !fresh && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Snapshot expired. Refresh to continue.</p>}{error && <div role="alert" className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><CircleAlert size={18}/>{error}</div>}
    {uncertain && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Refresh the directory before attempting another action. A failed response does not prove that the server made no changes.</div>}
    {message && <div role="status" className="flex gap-2 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800"><CheckCircle2 size={18}/>{message}</div>}
    {!blocked && <><section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">{["total", "pending", "issued", "revoked", "expired", "emailFailed"].map(key => <article key={key} className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold capitalize text-slate-500">{key === "emailFailed" ? "Email failures" : key}</p><p className="mt-2 text-3xl font-bold">{typeof visibleDirectory?.stats[key] === "number" ? String(visibleDirectory?.stats[key]) : "—"}</p><p className="mt-1 text-xs text-slate-500">All server records</p></article>)}</section>
    <section className="grid gap-3 sm:grid-cols-3">{plans.map(p => <button key={p.code} type="button" disabled={disabled} aria-pressed={plan === p.code} onClick={() => { setPlan(plan === p.code ? "all" : p.code); setPage(1); setSelected(""); }} className={`rounded-2xl border p-5 text-left ${plan === p.code ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white"}`}><p className="font-bold">{p.name} internship</p><p className="mt-2 text-sm text-slate-600">{p.days} days · ₹{p.amount.toLocaleString("en-IN")} · {p.weeks} weekly assessments</p></button>)}</section>
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="flex items-center gap-2 font-bold"><LockKeyhole size={18}/> Certificate eligibility policy</h2><p className="mt-2 text-sm leading-6 text-slate-600">100% live verified progress, completed internship duration, verified payment, mandatory approved project and Main Admin approval are mandatory. Weekly assessments are enrollment-based assessments with 30 questions, 15 minutes and one attempt. Completion is required; there is no weekly passing score. Stored progress is not proof of current eligibility. The server verifies all 4, 12 or 25 required assessments for each enrollment. Form verification triggers automatic PDF draft generation; failed generation requires an authorized retry. Authorized Student Admins can review forms and preview drafts. Final PDF verification, issuance and email authorization remain with Main Admin. Revocation and authoritative email queue reconciliation are available only in the Main Admin workspace.</p></section>
    {canRequest && <form onSubmit={e => void execute(e, "request-review")} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-bold">Request eligibility review</h2><p className="text-sm text-slate-600">Enter the main student database ID from the authorized student record, not the permanent Intern ID. The server checks permissions and live completion.</p><label className="block text-sm font-medium">Main student ID<input className={`${input} mt-1`} value={studentId} maxLength={24} required pattern="[a-fA-F0-9]{24}" disabled={disabled} onChange={e => { setStudentId(e.target.value); setConfirmed(false); setPreviewReviewed(false); setSelected(""); }}/></label><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed && !selected} disabled={disabled} onChange={e => { setSelected(""); setConfirmed(e.target.checked); }}/> I confirm the student identity and request server verification.</label><button className={primary} disabled={disabled || !id(studentId.trim()) || !confirmed || !!selected}>Request Main Admin review</button></form>}
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="text-lg font-bold">Certificate directory</h2><form className="mt-4 flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); if (disabled || busyRef.current) return; const normalized = query.normalize("NFKC").trim(); if (normalized.length > 120 || /[\u0000-\u001f\u007f-\u009f]/u.test(normalized)) { setError("Invalid search text."); return; } setSearch(normalized); setPage(1); setSelected(""); }}><input className={`${input} flex-1 min-w-40`} aria-label="Search certificates" placeholder="Name, email, certificate or Intern ID" value={query} maxLength={120} disabled={disabled} onChange={e => setQuery(e.target.value)}/><button className={primary} disabled={disabled}><Search size={16}/> Search</button></form><div className="mt-3 flex flex-wrap gap-2"><select className={`${input} max-w-xs`} aria-label="Certificate status" value={status} disabled={disabled} onChange={e => { setStatus(e.target.value); setPage(1); setSelected(""); }}>{statuses.map(s => <option key={s} value={s}>{s === "all" ? "All statuses" : s}</option>)}</select><button type="button" className={secondary} disabled={disabled} onClick={() => { setStatus("all"); setPlan("all"); setQuery(""); setSearch(""); setPage(1); setSelected(""); }}>Clear filters</button></div>
    {loading ? <p role="status" className="py-12 text-center text-slate-500">Loading records…</p> : visibleDirectory && visibleDirectory.rows.length === 0 ? <p className="py-12 text-center text-slate-500">No matching certificate records.</p> : <div className="mt-5 grid gap-3 md:grid-cols-2">{visibleDirectory?.rows.map(item => { const progress = item.overallProgressPercentage; return <article key={str(item.id)} className="rounded-2xl border border-slate-200 p-4"><div className="flex justify-between gap-3"><div className="min-w-0"><h3 className="break-words font-bold">{str(item.studentName) || "Student"}</h3><p className="break-all text-xs text-slate-500">{str(item.email)}</p></div><span className="h-fit rounded-lg bg-slate-100 px-2 py-1 text-xs capitalize">{label(item.status)}</span></div><div className="mt-4 grid grid-cols-2 gap-2"><Detail name="Intern ID" value={str(item.dashboardStudentId)}/><Detail name="Plan" value={str(item.internshipPlan)}/><Detail name="Domain" value={str(item.internship)}/><Detail name="Workflow" value={label(item.workflowStatus)}/></div><p className="mt-3 text-xs text-slate-600">Recorded progress: {typeof progress === "number" && progress >= 0 && progress <= 100 ? `${progress}%` : "Unavailable"}</p><button type="button" className={`${secondary} mt-3`} disabled={disabled} onClick={() => { setSelected(str(item.id)); setConfirmed(false); setPreviewReviewed(false); setPreviewOpened(false); setReason(""); }}>Review details</button></article>; })}</div>}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4"><p className="text-xs text-slate-500">{visibleDirectory?.total ?? "—"} matching records · Page {page} of {Math.max(1, visibleDirectory?.totalPages ?? 1)}</p><div className="flex gap-2"><button type="button" className={secondary} disabled={disabled || page <= 1} onClick={() => { setPage(p => p - 1); setSelected(""); }}><ArrowLeft size={15}/> Previous</button><button type="button" className={secondary} disabled={disabled || page >= (visibleDirectory?.totalPages ?? 0)} onClick={() => { setPage(p => p + 1); setSelected(""); }}>Next <ArrowRight size={15}/></button></div></div></section>
    {row && <section className="space-y-4 rounded-2xl border border-blue-200 bg-white p-5" aria-label="Selected certificate details"><div className="flex justify-between gap-2"><h2 className="font-bold">Review: {str(row.studentName)}</h2><button type="button" className={secondary} disabled={busy} onClick={() => { setSelected(""); setConfirmed(false); setPreviewReviewed(false); }}>Close</button></div><div className="grid gap-2 sm:grid-cols-3">{[["Certificate ID", str(row.certificateId)], ["Intern ID", str(row.dashboardStudentId)], ["Plan", str(row.internshipPlan)], ["Duration", typeof row.internshipDurationDays === "number" ? `${row.internshipDurationDays} days` : "Unavailable"], ["Policy version", typeof row.eligibilityPolicyVersion === "number" ? String(row.eligibilityPolicyVersion) : "Unavailable"], ["Approval", label(row.eligibilityApprovalStatus)], ["Form", label(row.formStatus)], ["PDF", label(row.pdfStatus)], ["Email registry status", row.emailStatus === "sent" ? "Accepted by provider" : label(row.emailStatus)], ["Email sent at", date(row.emailSentAt)], ["PDF template version", typeof row.pdfTemplateVersion === "number" ? String(row.pdfTemplateVersion) : "Unavailable"], ["Revocation reason", str(row.revocationReason)], ["Start", date(row.internshipStartedAt)], ["End", date(row.internshipEndsAt)], ["Issued", date(row.issueDate)]].map(([name,value]) => <Detail key={name} name={name} value={value}/>)}</div><div className="rounded-2xl border border-slate-200 p-4"><h3 className="font-bold">Student certificate form</h3><div className="mt-3 grid gap-2 sm:grid-cols-2">{[["Certificate name",str(form.certificateName)],["Institution",str(form.institutionName)],["Qualification",str(form.qualification)],["Student note",str(form.studentNote)],["Declaration",form.declarationAccepted === true ? "Accepted" : "Not confirmed"],["Form revision",validRevision ? String(revision) : "Unavailable"],["Correction reason",str(row.correctionReason)],["PDF security scan",label(row.pdfMalwareScanStatus)],["Download access",row.studentDownloadEnabled === true ? "Enabled" : "Not enabled"]].map(([name,value]) => <Detail key={name} name={name} value={value}/>)}</div></div>
    {canPreview && <a onClick={e => { if (disabled) { e.preventDefault(); return; } setPreviewOpened(true); setPreviewReviewed(false); setConfirmed(false); }} className={secondary} target="_blank" rel="noopener noreferrer" href={`${mainAdmin ? "/api/admin/certificates/preview" : `${API}/preview`}?${new URLSearchParams({mainStudentId:str(row.mainStudentId),revision:String(revision)})}`}>Open watermarked PDF preview</a>}
    {mainAdmin && row.status === "issued" && <a className={secondary} href="/admin/certificates">Main Admin email queue & revocation</a>}
    {canPreview && mainAdmin && <label className="flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm"><input type="checkbox" checked={previewReviewed} disabled={disabled || !previewOpened} onChange={e => { setPreviewReviewed(e.target.checked); setConfirmed(false); }}/> I opened and reviewed the current PDF preview, including student name, plan and dates.</label>}
    {row.status === "issued" && /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(str(row.certificateId)) && <a className={secondary} target="_blank" rel="noopener noreferrer" href={`/certificate?${new URLSearchParams({certificateId:str(row.certificateId)})}`}>Public verification</a>}
    <div className="space-y-3 rounded-2xl border border-blue-100 bg-blue-50/40 p-4"><h3 className="font-bold">Authorized workflow actions</h3>
    {allowed["request-correction"] && <label className="block text-sm font-medium">Correction reason<textarea className={`${input} mt-1`} value={reason} maxLength={1000} disabled={disabled} onChange={e => {setReason(e.target.value);setConfirmed(false); setPreviewReviewed(false);}} placeholder="Describe the required correction (at least 10 characters)"/></label>}
    {Object.entries(allowed).some(([key,value]) => key !== "request-review" && value) ? <><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={disabled} onChange={e => setConfirmed(e.target.checked)}/> I have reviewed the current record and confirm the requested action. Final issuance requires reviewing the PDF preview first. Email queueing does not confirm delivery. Uncertain deliveries require Main Admin reconciliation.</label><div className="flex flex-wrap gap-2">{([ ["approve-eligibility","Approve eligibility & unlock form"],["verify-form","Verify form"],["request-correction","Request correction"],["generate-draft","Generate / refresh PDF"],["verify-pdf","Verify PDF security"],["approve-and-send","Approve & Send"],["send-email","Ensure email queued"]] as [Action,string][]).filter(([action]) => allowed[action]).map(([action,title]) => <form key={action} onSubmit={e => void execute(e,action)}><button className={action === "request-correction" ? secondary : primary} disabled={disabled || !confirmed || (action === "approve-and-send" && !previewReviewed) || (action === "request-correction" && reason.trim().length < 10)}>{busy ? "Processing…" : title}</button></form>)}</div></> : <p className="text-sm text-slate-600">No authorized transition is currently available. Refresh after the next workflow step.</p>}
    </div></section>}
    <p className="text-xs text-slate-500">Last synchronized: {date(visibleDirectory?.generatedAt)}</p></>}
  </div></main>;
}
