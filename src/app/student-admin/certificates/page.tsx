"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Award, ShieldCheck, RefreshCw, Search, LockKeyhole, ArrowLeft, ArrowRight, CheckCircle2, CircleAlert } from "lucide-react";

type RecordValue = Record<string, unknown>;
type Action = "request-review" | "approve-eligibility";
const API = "/api/student-admin/certificates";
const LIMIT = 20;
const plans = [{ code: "ONE_MONTH", name: "1 Month", days: 30 }, { code: "THREE_MONTHS", name: "3 Months", days: 90 }, { code: "SIX_MONTHS", name: "6 Months", days: 180 }] as const;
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
  const payload = object(await response.json().catch(() => null));
  if (!response.ok || payload.success !== true) throw new ApiError(str(payload.message) || `Request failed (${response.status}).`, response.status);
  return payload;
}
function parse(payload: RecordValue) {
  const data = object(payload.data), pagination = object(data.pagination), capabilities = object(data.capabilities);
  if (!Array.isArray(data.records)) throw new Error("Certificate records unavailable.");
  const rows = data.records.map(object), ids = new Set<string>();
  for (const row of rows) { const key = str(row.id); if (!id(key) || ids.has(key)) throw new Error("Invalid certificate identity."); ids.add(key); }
  const total = count(pagination.total), totalPages = count(pagination.totalPages);
  if (rows.length > LIMIT || rows.length > total || totalPages !== Math.ceil(total / LIMIT)) throw new Error("Invalid server pagination.");
  return { rows, total, totalPages, stats: object(data.stats), capabilities, generatedAt: str(object(payload.meta).generatedAt) };
}
type Directory = ReturnType<typeof parse>;
function Detail({ name, value }: { name: string; value: string }) { return <div className="min-w-0 rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{name}</p><p className="mt-1 break-words text-sm font-semibold">{value || "Unavailable"}</p></div>; }
export default function StudentAdminCertificatesPage() {
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [page, setPage] = useState(1), [status, setStatus] = useState("all"), [plan, setPlan] = useState("all");
  const [query, setQuery] = useState(""), [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [blocked, setBlocked] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const [studentId, setStudentId] = useState(""), [selected, setSelected] = useState(""), [confirmed, setConfirmed] = useState(false);
  const sequence = useRef(0), controller = useRef<AbortController | null>(null), mutation = useRef<AbortController | null>(null), busyRef = useRef(false);
  const load = useCallback(async () => {
    controller.current?.abort(); const c = new AbortController(); controller.current = c; const token = ++sequence.current;
    let timedOut = false;
    const timer = window.setTimeout(() => { timedOut = true; c.abort(); }, 25000);
    setLoading(true); setError(""); setDirectory(null); setConfirmed(false);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(LIMIT), status, planCode: plan, search });
      const next = parse(await request(`${API}?${params}`, { signal: c.signal }));
      if (token !== sequence.current || c.signal.aborted) return;
      setBlocked(false); setDirectory(next);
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
  const row = directory?.rows.find(item => str(item.id) === selected);
  const canRequest = directory?.capabilities.requestReview === true;
  const canApprove = directory?.capabilities.approveEligibility === true && row?.workflowStatus === "eligibility-review" && row?.eligibilityApprovalStatus === "pending" && row?.overallProgressPercentage === 100 && plans.some(p => p.code === row?.internshipPlanCode && p.days === row?.internshipDurationDays) && id(str(row?.mainStudentId));
  async function execute(event: FormEvent<HTMLFormElement>, action: Action) {
    event.preventDefault();
    const target = action === "request-review" ? studentId.trim() : str(row?.mainStudentId);
    if (busyRef.current || loading || blocked || !confirmed || !id(target) || !(action === "request-review" ? canRequest : canApprove)) return;
    busyRef.current = true; setBusy(true); setError(""); setMessage("");
    const c = new AbortController(); mutation.current = c; const timer = window.setTimeout(() => c.abort(), 60000);
    try {
      const result = await request(API, { method: "POST", signal: c.signal, body: JSON.stringify({ action, mainStudentId: target }) });
      setMessage(`Server accepted request: ${label(object(result.data).workflowStatus)}. Refreshing records.`); setStudentId(""); setSelected(""); setConfirmed(false); await load();
    } catch (cause) {
      setConfirmed(false);
      if (cause instanceof ApiError && [401, 403].includes(cause.status)) { setDirectory(null); setBlocked(true); setSelected(""); setStudentId(""); }
      setError(c.signal.aborted ? "Outcome unknown. Refresh before retrying." : cause instanceof Error ? cause.message : "Request failed.");
    } finally { window.clearTimeout(timer); busyRef.current = false; setBusy(false); }
  }
  const disabled = loading || busy || blocked;
  return <main className="min-h-screen bg-slate-100 p-4 text-slate-900 sm:p-8"><div className="mx-auto max-w-7xl space-y-6">
    <header className="rounded-3xl bg-gradient-to-br from-slate-950 to-blue-800 p-7 text-white"><div className="flex flex-wrap items-center justify-between gap-4"><div><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-blue-200"><Award size={18}/> Student Operations</p><h1 className="mt-3 text-3xl font-bold">Certificate Management</h1><p className="mt-2 text-sm text-blue-100">Verified completion, Main Admin review and secure certificate lifecycle.</p></div><button type="button" className={`${button} bg-white/15`} disabled={loading || busy} onClick={() => void load()}><RefreshCw size={16} className={loading ? "animate-spin" : ""}/> Refresh</button></div><p className="mt-5 flex items-center gap-2 text-sm"><ShieldCheck size={17}/> {loading ? "Synchronizing" : directory ? "Authorized API connection" : "Connection unavailable"}</p></header>
    {error && <div role="alert" className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><CircleAlert size={18}/>{error}</div>}
    {message && <div role="status" className="flex gap-2 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800"><CheckCircle2 size={18}/>{message}</div>}
    {!blocked && <><section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">{["total", "pending", "issued", "revoked", "expired", "emailFailed"].map(key => <article key={key} className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold capitalize text-slate-500">{key === "emailFailed" ? "Email failures" : key}</p><p className="mt-2 text-3xl font-bold">{typeof directory?.stats[key] === "number" ? String(directory.stats[key]) : "—"}</p><p className="mt-1 text-xs text-slate-500">All server records</p></article>)}</section>
    <section className="grid gap-3 sm:grid-cols-3">{plans.map(p => <button key={p.code} type="button" disabled={disabled} aria-pressed={plan === p.code} onClick={() => { setPlan(plan === p.code ? "all" : p.code); setPage(1); setSelected(""); }} className={`rounded-2xl border p-5 text-left ${plan === p.code ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white"}`}><p className="font-bold">{p.name} internship</p><p className="mt-2 text-sm text-slate-600">{p.days} days · Verified completion required</p></button>)}</section>
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="flex items-center gap-2 font-bold"><LockKeyhole size={18}/> Certificate eligibility policy</h2><p className="mt-2 text-sm leading-6 text-slate-600">100% live verified progress and Main Admin approval are mandatory. Stored progress is not proof of current eligibility. Form verification, PDF issuance, revocation and email delivery are not available through the current API.</p></section>
    {canRequest && <form onSubmit={e => void execute(e, "request-review")} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-bold">Request eligibility review</h2><p className="text-sm text-slate-600">Enter the main student database ID from the authorized student record, not the permanent Intern ID. The server checks permissions and live completion.</p><label className="block text-sm font-medium">Main student ID<input className={`${input} mt-1`} value={studentId} maxLength={24} required pattern="[a-fA-F0-9]{24}" disabled={disabled} onChange={e => { setStudentId(e.target.value); setConfirmed(false); setSelected(""); }}/></label><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed && !selected} disabled={disabled} onChange={e => { setSelected(""); setConfirmed(e.target.checked); }}/> I confirm the student identity and request server verification.</label><button className={primary} disabled={disabled || !id(studentId.trim()) || !confirmed || !!selected}>Request Main Admin review</button></form>}
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="text-lg font-bold">Certificate directory</h2><form className="mt-4 flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); setSearch(query.normalize("NFKC").trim()); setPage(1); setSelected(""); }}><input className={`${input} flex-1 min-w-40`} aria-label="Search certificates" placeholder="Name, email, certificate or Intern ID" value={query} maxLength={120} disabled={disabled} onChange={e => setQuery(e.target.value)}/><button className={primary} disabled={disabled}><Search size={16}/> Search</button></form><div className="mt-3 flex flex-wrap gap-2"><select className={`${input} max-w-xs`} aria-label="Certificate status" value={status} disabled={disabled} onChange={e => { setStatus(e.target.value); setPage(1); setSelected(""); }}>{statuses.map(s => <option key={s} value={s}>{s === "all" ? "All statuses" : s}</option>)}</select><button type="button" className={secondary} disabled={disabled} onClick={() => { setStatus("all"); setPlan("all"); setQuery(""); setSearch(""); setPage(1); setSelected(""); }}>Clear filters</button></div>
    {loading ? <p role="status" className="py-12 text-center text-slate-500">Loading records…</p> : directory && directory.rows.length === 0 ? <p className="py-12 text-center text-slate-500">No matching certificate records.</p> : <div className="mt-5 grid gap-3 md:grid-cols-2">{directory?.rows.map(item => { const progress = item.overallProgressPercentage; return <article key={str(item.id)} className="rounded-2xl border border-slate-200 p-4"><div className="flex justify-between gap-3"><div className="min-w-0"><h3 className="break-words font-bold">{str(item.studentName) || "Student"}</h3><p className="break-all text-xs text-slate-500">{str(item.email)}</p></div><span className="h-fit rounded-lg bg-slate-100 px-2 py-1 text-xs capitalize">{label(item.status)}</span></div><div className="mt-4 grid grid-cols-2 gap-2"><Detail name="Intern ID" value={str(item.dashboardStudentId)}/><Detail name="Plan" value={str(item.internshipPlan)}/><Detail name="Domain" value={str(item.internship)}/><Detail name="Workflow" value={label(item.workflowStatus)}/></div><p className="mt-3 text-xs text-slate-600">Recorded progress: {typeof progress === "number" && progress >= 0 && progress <= 100 ? `${progress}%` : "Unavailable"}</p><button type="button" className={`${secondary} mt-3`} disabled={disabled} onClick={() => { setSelected(str(item.id)); setConfirmed(false); }}>Review details</button></article>; })}</div>}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4"><p className="text-xs text-slate-500">{directory?.total ?? "—"} matching records · Page {page} of {Math.max(1, directory?.totalPages ?? 1)}</p><div className="flex gap-2"><button type="button" className={secondary} disabled={disabled || page <= 1} onClick={() => { setPage(p => p - 1); setSelected(""); }}><ArrowLeft size={15}/> Previous</button><button type="button" className={secondary} disabled={disabled || page >= (directory?.totalPages ?? 0)} onClick={() => { setPage(p => p + 1); setSelected(""); }}>Next <ArrowRight size={15}/></button></div></div></section>
    {row && <section className="space-y-4 rounded-2xl border border-blue-200 bg-white p-5" aria-label="Selected certificate details"><div className="flex justify-between gap-2"><h2 className="font-bold">Review: {str(row.studentName)}</h2><button type="button" className={secondary} disabled={busy} onClick={() => { setSelected(""); setConfirmed(false); }}>Close</button></div><div className="grid gap-2 sm:grid-cols-3">{[["Certificate ID", str(row.certificateId)], ["Intern ID", str(row.dashboardStudentId)], ["Approval", label(row.eligibilityApprovalStatus)], ["Form", label(row.formStatus)], ["PDF", label(row.pdfStatus)], ["Email", label(row.emailStatus)], ["Start", date(row.internshipStartedAt)], ["End", date(row.internshipEndsAt)], ["Issued", date(row.issueDate)]].map(([name,value]) => <Detail key={name} name={name} value={value}/>)}</div>{canApprove ? <form className="space-y-3" onSubmit={e => void execute(e, "approve-eligibility")}><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={disabled} onChange={e => setConfirmed(e.target.checked)}/> Confirm identity and request live eligibility verification.</label><button className={primary} disabled={disabled || !confirmed}>Approve eligibility as Main Admin</button></form> : <p className="text-sm text-slate-600">No authorized approval action is available for this record. Student form contents and live evidence are not included in the directory response.</p>}</section>}
    <p className="text-xs text-slate-500">Last synchronized: {date(directory?.generatedAt)}</p></>}
  </div></main>;
}
