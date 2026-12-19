"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type RecordValue = Record<string, unknown>;
type View = "library" | "applications";
type Result = { rows: RecordValue[]; total: number; page: number; totalPages: number; generatedAt: number };
const endpoint = "/api/student/placement";
const panel = "rounded-2xl border border-slate-200 bg-white p-5";
const button = "rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40";
const plans: Record<string, string> = { ONE_MONTH: "30 Days · ₹499", THREE_MONTHS: "90 Days · ₹999", SIX_MONTHS: "180 Days · ₹1,699" };
function object(value: unknown): RecordValue | null { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null; }
function text(value: unknown, fallback = "—"): string { return typeof value === "string" && value.trim() ? value : fallback; }
function number(value: unknown): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0; }
function date(value: unknown): string { if (typeof value !== "string") return "—"; const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(parsed) + " IST" : "—"; }
function label(value: unknown): string { return text(value).replace(/[-_]/g, " "); }
function validId(value: unknown, prefix: string): value is string { return typeof value === "string" && new RegExp(`^${prefix}-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$`).test(value); }
async function load(view: View, page: number, signal: AbortSignal): Promise<Result> {
  const query = new URLSearchParams({ view, page: String(page), limit: "20" });
  const response = await fetch(`${endpoint}?${query}`, { credentials: "same-origin", redirect: "error", cache: "no-store", signal, headers: { Accept: "application/json" } });
  const body = object(await response.json().catch(() => null));
  if (!response.ok || body?.success !== true) throw new Error(text(body?.message, response.status === 401 ? "Your session has expired. Please sign in again." : "Placement information is temporarily unavailable."));
  const data = object(body.data);
  const generatedAt = typeof body.generatedAt === "string" ? Date.parse(body.generatedAt) : NaN;
  if (!Number.isFinite(generatedAt)) throw new Error("Invalid server timestamp. Please refresh.");
  const rows = data?.[view === "library" ? "placements" : "applications"];
  if (!data || !Array.isArray(rows) || rows.length > 20 || !rows.every(value => {
    const row = object(value);
    if (!row || !validId(row.placementId, "CN-PLC") || typeof row.planCode !== "string" || !Object.prototype.hasOwnProperty.call(plans, row.planCode) || typeof row.company !== "string" || typeof row.title !== "string") return false;
    if (view === "applications") return validId(row.applicationId, "CN-PA") && ["applied", "shortlisted", "interview", "selected", "rejected", "withdrawn"].includes(String(row.status));
    const access = object(row.access);
    return access?.visible === true && typeof access.canApply === "boolean" && typeof access.eligible === "boolean" && typeof row.opensAt === "string" && typeof row.closesAt === "string" && Number.isFinite(Date.parse(row.opensAt)) && Date.parse(row.closesAt) > Date.parse(row.opensAt);
  }) || !Number.isSafeInteger(data.total) || !Number.isSafeInteger(data.totalPages) || data.page !== page || data.limit !== 20 || number(data.total) !== data.total || number(data.totalPages) !== data.totalPages || data.totalPages !== Math.ceil(number(data.total) / 20) || rows.length > number(data.total)) throw new Error("Invalid placement response. Please refresh.");
  return { rows: rows as RecordValue[], total: number(data.total), page, totalPages: number(data.totalPages), generatedAt };
}
export default function StudentPlacementPage() {
  const [view, setView] = useState<View>("library");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [state, setState] = useState<{ key: string; result?: Result; error?: string } | null>(null);
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    const reconnect = () => { setOnline(true); refresh(); };
    const disconnect = () => { setOnline(false); refresh(); };
    const visible = () => { if (document.visibilityState === "visible") refresh(); };
    const initialOnline = window.setTimeout(() => setOnline(navigator.onLine), 0);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", disconnect);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", visible);
    const timer = window.setInterval(visible, 60000);
    return () => { window.clearTimeout(initialOnline); window.removeEventListener("online", reconnect); window.removeEventListener("offline", disconnect); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", visible); window.clearInterval(timer); };
  }, []);
  const key = `${view}:${page}:${revision}`;
  useEffect(() => {
    const controller = new AbortController();
    if (!online) return () => controller.abort();
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); setState({ key, error: "Request timed out. Please retry." }); }, 20000);
    load(view, page, controller.signal).then(result => { if (!controller.signal.aborted) setState({ key, result }); }).catch((error: unknown) => { if (!controller.signal.aborted && !timedOut) setState({ key, error: error instanceof Error ? error.message : "Unable to load placements." }); }).finally(() => window.clearTimeout(timeout));
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [view, page, key, online]);
  const current = online && state?.key === key ? state : null;
  const result = current?.result;
  const activePlan = result?.rows[0]?.planCode;
  const verifiedPlan = typeof activePlan === "string" && result?.rows.every(row => row.planCode === activePlan) ? plans[activePlan] : undefined;
  const rows = useMemo(() => (result?.rows ?? []).filter(row => {
    const query = search.trim().toLowerCase();
    const matches = [row.company, row.title, row.location, ...(Array.isArray(row.skills) ? row.skills : [])].some(value => typeof value === "string" && value.toLowerCase().includes(query));
    return (!query || matches) && (status === "all" || (view === "library" ? (object(row.access)?.canApply === true ? "open" : "restricted") : row.status) === status);
  }), [result, search, status, view]);
  function switchView(next: View) { setView(next); setPage(1); setSearch(""); setStatus("all"); }
  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-blue-700">Career development</p><h1 className="mt-2 text-3xl font-bold">Placement centre</h1><p className="mt-2 max-w-2xl text-sm text-slate-500">Explore approved opportunities matched to your verified internship enrollment and track your applications.</p></div>
        <button type="button" className={button} onClick={() => setRevision(value => value + 1)}>Refresh</button>
      </header>
      <section className={panel}><h2 className="font-semibold">Internship plan eligibility</h2><div className="mt-3 grid gap-3 sm:grid-cols-3">{Object.entries(plans).map(([code, name]) => <div key={code} className={`rounded-xl border p-3 text-sm ${verifiedPlan === name ? "border-blue-500 bg-blue-50 font-semibold text-blue-800" : "border-slate-200 bg-slate-50"}`}>{name}{verifiedPlan === name && <span className="mt-1 block text-xs">Verified enrollment</span>}</div>)}</div><p className="mt-3 text-sm text-slate-500">These are the available plan tiers, not guaranteed placement benefits. Eligibility is determined by the server using your enrolled plan, domain, internship progress and approval status. Placement is not guaranteed.</p></section>
      <nav aria-label="Placement views" className="flex flex-wrap gap-2">{([['library', 'Opportunities'], ['applications', 'My applications']] as const).map(([value, name]) => <button key={value} type="button" aria-pressed={view === value} className={`${button} ${view === value ? "border-blue-600 bg-blue-50 text-blue-800" : ""}`} onClick={() => switchView(value)}>{name}</button>)}</nav>
      <section className={`${panel} flex flex-wrap items-end gap-4`}><label className="min-w-0 flex-1 text-sm">Search current page<input value={search} maxLength={120} onChange={event => setSearch(event.target.value)} placeholder="Company, role or skill" className="mt-2 block w-full rounded-xl border border-slate-300 bg-white p-3" /></label><label className="text-sm">Status<select value={status} onChange={event => setStatus(event.target.value)} className="mt-2 block rounded-xl border border-slate-300 bg-white p-3"><option value="all">All statuses</option>{(view === "library" ? ["open", "restricted"] : ["applied", "shortlisted", "interview", "selected", "rejected", "withdrawn"]).map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label></section>
      {!online && <p role="alert" className={panel}>You are offline. Reconnect to verify placement access.</p>}{online && !current && <p role="status" className={panel}>Loading verified placement information…</p>}
      {current?.error && <section role="alert" className={panel}><p className="text-rose-700">{current.error}</p><button className={`${button} mt-4`} onClick={() => setRevision(value => value + 1)}>Try again</button><Link href="/login?mode=student-dashboard" prefetch={false} className={`${button} ml-2 inline-block`}>Sign in again</Link></section>}
      {result && <><p aria-live="polite" className="text-sm text-slate-500">{rows.length} shown on this page · {result.total} total records · Verified {date(new Date(result.generatedAt).toISOString())}</p>{rows.length === 0 && <section className={panel}><h2 className="font-semibold">No matching {view === "library" ? "opportunities" : "applications"}</h2><p className="mt-2 text-sm text-slate-500">{search || status !== "all" ? "Change your current-page filters." : "Check back when new records become available."}</p></section>}<div className="grid gap-4 lg:grid-cols-2">{rows.map((row, index) => {
        const access = object(row.access);
        const canApply = access?.canApply === true;
        const id = row.placementId;
        const plan = plans[text(row.planCode, "")] ?? "Verified plan";
        return <article key={text(view === "library" ? id : row.applicationId, String(index))} className={`${panel} flex min-w-0 flex-col gap-4`}><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0 break-words"><p className="text-sm text-blue-700">{text(row.company)}</p><h2 className="text-xl font-semibold">{text(row.title)}</h2></div><span className={`rounded-full px-3 py-1 text-xs capitalize ${view === "library" && canApply ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>{view === "library" ? canApply ? "Applications open" : "Not currently eligible" : label(row.status)}</span></div><p className="text-sm text-slate-700">{plan}</p>{view === "library" ? <><p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-slate-700">{text(row.description)}</p><dl className="grid grid-cols-2 gap-3 text-sm">{[["Location", text(row.location)], ["Work mode", label(row.workMode)], ["Employment", label(row.employmentType)], ["Advertised openings", String(number(row.openings))], ["Opens", date(row.opensAt)], ["Deadline", date(row.closesAt)]].map(([name, value]) => <div key={name}><dt className="text-slate-500">{name}</dt><dd className="break-words">{value}</dd></div>)}</dl><div className="flex flex-wrap gap-2">{(Array.isArray(row.skills) ? row.skills : []).filter((skill): skill is string => typeof skill === "string").slice(0, 20).map((skill, i) => <span key={`${skill}-${i}`} className="rounded-lg bg-slate-100 px-2 py-1 text-xs">{skill}</span>)}</div>{!canApply && <p className="text-sm text-amber-800">{access?.completionRequired === true ? "Internship completion is required. " : ""}{number(access?.minimumDay) > 0 ? `Minimum internship day: ${number(access?.minimumDay)}. ` : ""}Application availability is checked again by the server.</p>}</> : <><dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">Applied</dt><dd>{date(row.appliedAt)}</dd></div><div><dt className="text-slate-500">Interview</dt><dd>{date(row.interviewAt)}</dd></div></dl>{typeof row.interviewDetails === "string" && <p className="whitespace-pre-wrap break-words text-sm">{row.interviewDetails}</p>}{typeof row.feedback === "string" && <div className="rounded-xl bg-slate-100 p-3 text-sm"><h3 className="font-semibold">Feedback</h3><p className="whitespace-pre-wrap break-words">{row.feedback}</p></div>}</>}{validId(id, "CN-PLC") && <Link className={`${button} mt-auto text-center`} prefetch={false} href={`/student/placement/${encodeURIComponent(id)}`}>{view === "library" ? "View opportunity" : "View opportunity details"}</Link>}</article>;
      })}</div><nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3"><button className={button} disabled={page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</button><span className="text-sm">Page {page} of {Math.max(1, result.totalPages)}</span><button className={button} disabled={page >= result.totalPages || page >= 10000} onClick={() => setPage(value => value + 1)}>Next</button></nav></>}
      <p className="text-xs text-slate-500">Interview preparation and final selection are not enabled in this release. Applications and eligibility are rechecked by the server before any action. All deadlines are displayed in IST.</p>
    </main>
  );
}
