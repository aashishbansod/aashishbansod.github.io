"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type RecordValue = Record<string, unknown>;
type View = "library" | "applications";
type Result = { rows: RecordValue[]; total: number; page: number; totalPages: number };
const endpoint = "/api/student/placement";
const panel = "rounded-2xl border border-slate-700 bg-slate-900 p-5";
const button = "rounded-xl border border-slate-600 px-4 py-2 text-sm font-medium hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-40";
const plans: Record<string, string> = { ONE_MONTH: "1 Month · 30 days", THREE_MONTHS: "3 Months · 90 days", SIX_MONTHS: "6 Months · 180 days" };
function object(value: unknown): RecordValue | null { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null; }
function text(value: unknown, fallback = "—"): string { return typeof value === "string" && value.trim() ? value : fallback; }
function number(value: unknown): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0; }
function date(value: unknown): string { if (typeof value !== "string") return "—"; const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(parsed) + " IST" : "—"; }
function label(value: unknown): string { return text(value).replace(/[-_]/g, " "); }
function validId(value: unknown, prefix: string): value is string { return typeof value === "string" && new RegExp(`^${prefix}-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$`).test(value); }
async function load(view: View, page: number, signal: AbortSignal): Promise<Result> {
  const query = new URLSearchParams({ view, page: String(page), limit: "20" });
  const response = await fetch(`${endpoint}?${query}`, { credentials: "same-origin", cache: "no-store", signal, headers: { Accept: "application/json" } });
  const body = object(await response.json().catch(() => null));
  if (!response.ok || body?.success !== true) throw new Error(text(body?.message, response.status === 401 ? "Your session has expired. Please sign in again." : "Placement information is temporarily unavailable."));
  const data = object(body.data);
  const rows = data?.[view === "library" ? "placements" : "applications"];
  if (!data || !Array.isArray(rows) || !rows.every(row => object(row) !== null) || !Number.isSafeInteger(data.total) || !Number.isSafeInteger(data.totalPages) || data.page !== page) throw new Error("Invalid placement response. Please refresh.");
  return { rows: rows as RecordValue[], total: number(data.total), page, totalPages: number(data.totalPages) };
}
export default function StudentPlacementPage() {
  const [view, setView] = useState<View>("library");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [state, setState] = useState<{ key: string; result?: Result; error?: string } | null>(null);
  const key = `${view}:${page}:${revision}`;
  useEffect(() => {
    const controller = new AbortController();
    load(view, page, controller.signal).then(result => { if (!controller.signal.aborted) setState({ key, result }); }).catch((error: unknown) => { if (!controller.signal.aborted) setState({ key, error: error instanceof Error ? error.message : "Unable to load placements." }); });
    return () => controller.abort();
  }, [view, page, key]);
  const current = state?.key === key ? state : null;
  const result = current?.result;
  const rows = useMemo(() => (result?.rows ?? []).filter(row => {
    const query = search.trim().toLowerCase();
    const matches = [row.company, row.title, row.location, ...(Array.isArray(row.skills) ? row.skills : [])].some(value => typeof value === "string" && value.toLowerCase().includes(query));
    return (!query || matches) && (status === "all" || (view === "library" ? (object(row.access)?.canApply === true ? "open" : "restricted") : row.status) === status);
  }), [result, search, status, view]);
  function switchView(next: View) { setView(next); setPage(1); setSearch(""); setStatus("all"); }
  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-100 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-cyan-400">Career development</p><h1 className="mt-2 text-3xl font-bold">Placement centre</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">Explore approved opportunities matched to your verified internship enrollment and track your applications.</p></div>
        <button type="button" className={button} onClick={() => setRevision(value => value + 1)}>Refresh</button>
      </header>
      <section className={panel}><h2 className="font-semibold">Your internship pathway</h2><div className="mt-3 grid gap-3 sm:grid-cols-3">{Object.entries(plans).map(([code, name]) => <div key={code} className="rounded-xl bg-slate-800 p-3 text-sm">{name}</div>)}</div><p className="mt-3 text-sm text-slate-400">Eligibility is determined by the server using your enrolled plan, domain, internship progress and approval status. Placement is not guaranteed.</p></section>
      <nav aria-label="Placement views" className="flex flex-wrap gap-2">{([['library', 'Opportunities'], ['applications', 'My applications']] as const).map(([value, name]) => <button key={value} type="button" aria-pressed={view === value} className={`${button} ${view === value ? "border-cyan-400 bg-cyan-950 text-cyan-200" : ""}`} onClick={() => switchView(value)}>{name}</button>)}</nav>
      <section className={`${panel} flex flex-wrap items-end gap-4`}><label className="min-w-0 flex-1 text-sm">Search current page<input value={search} maxLength={120} onChange={event => setSearch(event.target.value)} placeholder="Company, role or skill" className="mt-2 block w-full rounded-xl border border-slate-600 bg-slate-950 p-3" /></label><label className="text-sm">Status<select value={status} onChange={event => setStatus(event.target.value)} className="mt-2 block rounded-xl border border-slate-600 bg-slate-950 p-3"><option value="all">All statuses</option>{(view === "library" ? ["open", "restricted"] : ["applied", "shortlisted", "interview", "selected", "rejected", "withdrawn"]).map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label></section>
      {!current && <p role="status" className={panel}>Loading verified placement information…</p>}
      {current?.error && <section role="alert" className={panel}><p className="text-rose-300">{current.error}</p><button className={`${button} mt-4`} onClick={() => setRevision(value => value + 1)}>Try again</button></section>}
      {result && <><p aria-live="polite" className="text-sm text-slate-400">{rows.length} shown on this page · {result.total} total records</p>{rows.length === 0 && <section className={panel}><h2 className="font-semibold">No matching {view === "library" ? "opportunities" : "applications"}</h2><p className="mt-2 text-sm text-slate-400">{search || status !== "all" ? "Change your current-page filters." : "Check back when new records become available."}</p></section>}<div className="grid gap-4 lg:grid-cols-2">{rows.map((row, index) => {
        const access = object(row.access);
        const canApply = access?.canApply === true;
        const id = row.placementId;
        const plan = plans[text(row.planCode, "")] ?? "Verified plan";
        return <article key={text(view === "library" ? id : row.applicationId, String(index))} className={`${panel} flex min-w-0 flex-col gap-4`}><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0 break-words"><p className="text-sm text-cyan-300">{text(row.company)}</p><h2 className="text-xl font-semibold">{text(row.title)}</h2></div><span className={`rounded-full px-3 py-1 text-xs capitalize ${view === "library" && canApply ? "bg-emerald-950 text-emerald-300" : "bg-slate-800 text-slate-300"}`}>{view === "library" ? canApply ? "Applications open" : "Not currently eligible" : label(row.status)}</span></div><p className="text-sm text-slate-300">{plan}</p>{view === "library" ? <><p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-slate-300">{text(row.description)}</p><dl className="grid grid-cols-2 gap-3 text-sm">{[["Location", text(row.location)], ["Work mode", label(row.workMode)], ["Employment", label(row.employmentType)], ["Advertised openings", String(number(row.openings))], ["Opens", date(row.opensAt)], ["Deadline", date(row.closesAt)]].map(([name, value]) => <div key={name}><dt className="text-slate-400">{name}</dt><dd className="break-words">{value}</dd></div>)}</dl><div className="flex flex-wrap gap-2">{(Array.isArray(row.skills) ? row.skills : []).filter((skill): skill is string => typeof skill === "string").slice(0, 20).map((skill, i) => <span key={`${skill}-${i}`} className="rounded-lg bg-slate-800 px-2 py-1 text-xs">{skill}</span>)}</div>{!canApply && <p className="text-sm text-amber-300">{access?.completionRequired === true ? "Internship completion is required. " : ""}{number(access?.minimumDay) > 0 ? `Minimum internship day: ${number(access?.minimumDay)}. ` : ""}Application availability is checked again by the server.</p>}</> : <><dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-slate-400">Applied</dt><dd>{date(row.appliedAt)}</dd></div><div><dt className="text-slate-400">Interview</dt><dd>{date(row.interviewAt)}</dd></div></dl>{typeof row.interviewDetails === "string" && <p className="whitespace-pre-wrap break-words text-sm">{row.interviewDetails}</p>}{typeof row.feedback === "string" && <div className="rounded-xl bg-slate-800 p-3 text-sm"><h3 className="font-semibold">Feedback</h3><p className="whitespace-pre-wrap break-words">{row.feedback}</p></div>}</>}{validId(id, "CN-PLC") && <Link className={`${button} mt-auto text-center`} href={`/student/placement/${encodeURIComponent(id)}`}>{view === "library" ? "View opportunity" : "View opportunity details"}</Link>}</article>;
      })}</div><nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3"><button className={button} disabled={page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</button><span className="text-sm">Page {page} of {Math.max(1, result.totalPages)}</span><button className={button} disabled={page >= result.totalPages || page >= 10000} onClick={() => setPage(value => value + 1)}>Next</button></nav></>}
      <p className="text-xs text-slate-400">Interview preparation and final selection are not enabled in this release. All deadlines are displayed in IST.</p>
    </main>
  );
}
