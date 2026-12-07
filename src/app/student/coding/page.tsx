"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Row = Record<string, unknown>;
type View = "questions" | "submissions";
type Workspace = { domain: string; plan: string; days: number; currentDay: number; ends: string; rows: Row[]; total: number; pages: number; submission: boolean; execution: boolean };
const panel = "rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6";
const control = "rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-slate-200 focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-40";
const plans: Record<string, number> = { ONE_MONTH: 30, THREE_MONTHS: 90, SIX_MONTHS: 180 };
function obj(value: unknown): Row { if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid server response."); return value as Row; }
function str(value: unknown): string { return typeof value === "string" ? value : ""; }
function int(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid server data."); return value; }
function date(value: string): string { const d = new Date(value); return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(d) + " IST" : "Unavailable"; }
function id(value: unknown): string { const s = str(value); return /^[a-f0-9]{24}$/i.test(s) ? s : ""; }
function label(value: unknown): string { return str(value).replace(/-/g, " ") || "Unknown"; }
export default function StudentCodingPage() {
  const [view, setView] = useState<View>("questions");
  const [page, setPage] = useState(1);
  const [day, setDay] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    async function load() {
      try {
        const params = new URLSearchParams({ view, page: String(page), limit: "20" });
        if (view === "questions" && day) params.set("dayNumber", day);
        const response = await fetch(`/api/student/coding?${params}`, { credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } });
        const body = obj(await response.json());
        if (!response.ok || body.success !== true) { if (active) setUnauthorized(response.status === 401); throw new Error(str(body.message) || "Unable to load coding workspace."); }
        const data = obj(body.data), plan = obj(data.plan), pagination = obj(data.pagination), capabilities = obj(data.capabilities);
        const days = int(data.durationDays), currentDay = int(data.currentDay), ends = str(data.internshipEndsAt), domain = str(data.domain);
        if (!Object.prototype.hasOwnProperty.call(plans, str(plan.code)) || plans[str(plan.code)] !== days || currentDay < 1 || currentDay > days || !domain || !Number.isFinite(Date.parse(ends)) || Date.parse(ends) <= Date.now()) throw new Error("Internship access requires verification.");
        const raw = data[view];
        if (!Array.isArray(raw)) throw new Error("Invalid coding records.");
        const rows = raw.map(obj);
        if (rows.some(row => !id(row._id) || (view === "questions" && (int(row.dayNumber) < 1 || int(row.dayNumber) > currentDay || row.planCode !== plan.code || row.durationDays !== days)))) throw new Error("Coding records require verification.");
        const pages = int(pagination.totalPages), total = int(pagination.total);
        if (int(pagination.page) !== page) throw new Error("Invalid pagination.");
        if (!active) return;
        if (page > Math.max(1, pages)) { setPage(Math.max(1, pages)); return; }
        setWorkspace({ domain, plan: str(plan.name), days, currentDay, ends, rows, total, pages, submission: capabilities.submission === true, execution: capabilities.immediateExecution === true });
      } catch (cause) { if (active) setError(controller.signal.aborted ? "Request timed out. Please retry." : cause instanceof Error ? cause.message : "Unable to load coding workspace."); }
      finally { window.clearTimeout(timeout); if (active) setLoading(false); }
    }
    queueMicrotask(() => { if (active) { setLoading(true); setWorkspace(null); setError(""); setUnauthorized(false); void load(); } });
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [view, page, day, revision]);
  const visible = workspace?.rows.filter(row => (view !== "questions" || !difficulty || row.difficulty === difficulty) && [row.title, row.questionTitle, row.questionCode, row.topic, row.language].some(value => str(value).toLowerCase().includes(search.trim().toLowerCase()))) ?? [];
  function changeView(next: View) { setView(next); setPage(1); setDay(""); setDifficulty(""); setSearch(""); }
  return <main className="min-h-screen bg-slate-950 text-white"><div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
    <header className="rounded-3xl border border-blue-900 bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 p-6 sm:p-9"><div className="flex flex-wrap justify-between gap-3"><Link href="/student/dashboard" className="text-sm text-blue-200">← Dashboard</Link><button className={control} disabled={loading} onClick={() => setRevision(v => v + 1)}>Refresh</button></div><p className="mt-8 text-xs uppercase tracking-widest text-blue-300">CyberNet Careers · Student Portal</p><h1 className="mt-2 text-3xl font-bold sm:text-4xl">Coding workspace</h1><p className="mt-3 text-slate-300">Practice published challenges for your verified internship plan.</p>{workspace && <p className="mt-5 text-sm text-blue-200">{workspace.domain} · {workspace.plan} · Verified enrollment</p>}</header>
    {loading && <section role="status" className={panel}>Loading your verified coding workspace…</section>}
    {error && <section role="alert" className={panel}><h2 className="font-bold">Coding access unavailable</h2><p className="mt-2 break-words text-slate-300">{error}</p><div className="mt-4 flex gap-3"><button className={control} onClick={() => { setDay(""); setPage(1); setRevision(v => v + 1); }}>Retry</button><Link className={control} href={unauthorized ? "/student/login" : "/student/dashboard"}>{unauthorized ? "Sign in" : "Dashboard"}</Link></div></section>}
    {workspace && !loading && !error && <><section className="grid gap-4 sm:grid-cols-3">{[["Training day", `${workspace.currentDay} / ${workspace.days}`], [view === "questions" ? "Published challenges in selection" : "Recorded submissions", String(workspace.total)], ["Internship ends", date(workspace.ends)]].map(([name, value]) => <div key={name} className={panel}><p className="text-sm text-slate-400">{name}</p><p className="mt-2 text-xl font-bold">{value}</p></div>)}</section>
    <section className={panel}><h2 className="font-semibold">Training calendar</h2><p className="mt-2 text-sm text-slate-400">Unlocked days do not indicate completed challenges.</p><div className="mt-4 grid grid-cols-6 gap-2 sm:grid-cols-12 lg:grid-cols-20">{Array.from({length: workspace.days}, (_, i) => i + 1).map(n => <button key={n} disabled={n > workspace.currentDay} aria-label={`Day ${n}${n > workspace.currentDay ? ", locked" : ", unlocked"}`} aria-pressed={view === "questions" && day === String(n)} onClick={() => { setView("questions"); setDay(String(n)); setPage(1); }} className={`rounded-lg border py-2 text-xs disabled:opacity-30 ${view === "questions" && day === String(n) ? "border-blue-400 bg-blue-600" : "border-slate-700 bg-slate-950"}`}>{n}</button>)}</div></section>
    {!workspace.execution && <section className={panel}><p className="text-sm text-amber-200">{workspace.submission ? "Submissions are saved for trusted evaluation. Immediate code execution is not available." : "Coding submissions are currently unavailable."} Scores are displayed only from recorded evaluations.</p></section>}
    <section className={panel}><div className="flex flex-wrap gap-2"><button className={control} aria-pressed={view === "questions"} onClick={() => changeView("questions")}>Challenges</button><button className={control} aria-pressed={view === "submissions"} onClick={() => changeView("submissions")}>Submission history</button></div><div className="mt-5 flex flex-wrap gap-3"><input aria-label="Search current page" placeholder="Search current page" maxLength={120} value={search} onChange={e => setSearch(e.target.value)} className={control}/>{view === "questions" && <><select aria-label="Training day" className={control} value={day} onChange={e => { setDay(e.target.value); setPage(1); }}><option value="">All unlocked days</option>{Array.from({length: workspace.currentDay}, (_, i) => <option key={i+1} value={i+1}>Day {i+1}</option>)}</select><select aria-label="Difficulty on current page" className={control} value={difficulty} onChange={e => setDifficulty(e.target.value)}><option value="">All difficulties</option>{["easy","medium","hard"].map(d => <option key={d} value={d}>{d}</option>)}</select></>}</div><p className="mt-3 text-xs text-slate-400">Search and difficulty filters apply to the current page.</p></section>
    {visible.length === 0 ? <section className={panel}><h2 className="font-semibold">No matching records</h2><p className="mt-2 text-sm text-slate-400">Try another unlocked day, clear filters or check again after publication.</p></section> : <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{visible.map(row => { const questionId = id(view === "questions" ? row._id : row.questionId); return <article key={str(row._id)} className={`${panel} flex flex-col gap-3`}><p className="text-xs font-semibold text-blue-300">Day {str(String(row.dayNumber ?? ""))} · {str(row.questionCode)}</p><h3 className="break-words text-lg font-bold">{str(row.title ?? row.questionTitle)}</h3><p className="text-sm capitalize text-slate-300">{str(row.language)} · {view === "questions" ? label(row.difficulty) : label(row.status)}</p>{view === "questions" ? <><p className="break-words text-sm text-slate-400">{str(row.topic)}</p><p className="text-sm">{String(row.points ?? "—")} points · {String(row.estimatedMinutes ?? "—")} min</p></> : <><p className="text-sm">Attempt {String(row.attemptNumber ?? "—")} · {label(row.evaluationStatus)}</p><p className="text-sm">{row.evaluationStatus === "completed" ? `Score: ${String(row.score ?? "—")} / ${String(row.maxScore ?? "—")}` : "Evaluation not completed"}</p><p className="text-xs text-slate-400">{date(str(row.submittedAt))}</p></>}{questionId && <Link href={`/student/coding/${questionId}`} className="mt-auto rounded-xl bg-blue-600 px-4 py-3 text-center text-sm font-semibold hover:bg-blue-500">{view === "questions" ? "Open challenge" : "View challenge and attempts"} →</Link>}</article>; })}</section>}
    <nav aria-label="Coding pages" className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-400"><span>Page {workspace.pages ? page : 0} of {workspace.pages}</span><div className="flex gap-2"><button className={control} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button><button className={control} disabled={page >= workspace.pages} onClick={() => setPage(p => p + 1)}>Next</button></div></nav></>}
    <footer className="border-t border-slate-800 py-5 text-xs text-slate-500">CyberNet Careers · Student Operations · IST</footer>
  </div></main>;
}
