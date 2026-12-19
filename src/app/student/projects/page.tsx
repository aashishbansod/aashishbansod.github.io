"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Row = Record<string, unknown>;
type Project = { id: string; title: string; description: string; domain: string; difficulty: string; unlockDay: number; dueDay: number; points: number; technologies: string[]; dueAt: string; canSubmit: boolean; overdue: boolean; required: boolean };
type Submission = { id: string; projectId: string; status: string; attempts: number; maximumAttempts: number; feedback: string; score: number | null; points: number };
type Library = { projects: Project[]; total: number; totalPages: number; currentDay: number; duration: number; plan: string };
type History = { submissions: Submission[]; total: number; totalPages: number };
const plans: Record<string, { name: string; days: number; amount: number; months: number }> = { ONE_MONTH: { name: "1 Month", days: 30, amount: 499, months: 1 }, THREE_MONTHS: { name: "3 Months", days: 90, amount: 999, months: 3 }, SIX_MONTHS: { name: "6 Months", days: 180, amount: 1699, months: 6 } };
const labels: Record<string, string> = { pending: "Pending review", "under-review": "Under review", approved: "Approved", rejected: "Rejected", "revision-required": "Revision required" };
const panel = "rounded-2xl border border-blue-100 bg-white shadow-sm p-5 sm:p-6";
const button = "rounded-xl border border-blue-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-40";
function object(v: unknown): Row { if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Invalid server response."); return v as Row; }
function text(v: unknown): string { return typeof v === "string" ? v : ""; }
function integer(v: unknown, min = 0): number { if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) throw new Error("Invalid server data."); return v; }
function rows(v: unknown): Row[] { if (!Array.isArray(v)) throw new Error("Invalid server records."); return v.map(object); }
function projectId(v: unknown): string { const id = text(v); if (!/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(id)) throw new Error("Invalid project identifier."); return id; }
function date(v: string): string { const d = new Date(v); return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(d) + " IST" : "Unavailable"; }
class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function request(query: string, signal: AbortSignal): Promise<Row> { const response = await fetch(`/api/student/projects?${query}`, { credentials: "same-origin", cache: "no-store", redirect: "error", headers: { Accept: "application/json" }, signal }); const raw: unknown = await response.json().catch(() => null); const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Row : {}; if (!response.ok || body.success !== true) throw new ApiError(text(body.message) || "Unable to load projects.", response.status); const data = object(body.data); const capabilities = object(data.capabilities); if (capabilities.fileSubmission !== false || capabilities.automaticCertificateApproval !== false || capabilities.automaticProgressSynchronization !== false) throw new Error("Project capabilities require verification."); return data; }
function requiredText(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error("Invalid project text.");
  return value;
}
function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Invalid project access state.");
  return value;
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error("Invalid project date.");
  return value;
}
function verifyPlan(code: unknown, duration: unknown) {
  if (typeof code !== "string" || !Object.prototype.hasOwnProperty.call(plans, code) || plans[code].days !== duration) throw new Error("Internship plan mismatch.");
  return plans[code];
}
function pagination(data: Row, count: number) {
  const total = integer(data.total), totalPages = integer(data.totalPages), page = integer(data.page, 1), limit = integer(data.limit, 1);
  if (limit !== 20 || count > limit || count > total || totalPages !== Math.ceil(total / limit) || (page > totalPages && count !== 0)) throw new Error("Invalid pagination response.");
  return { total, totalPages };
}
function library(data: Row): Library {
  const plan = text(data.planCode), duration = integer(data.durationDays, 1), currentDay = integer(data.currentDay, 1);
  const expected = verifyPlan(plan, duration), serverPlan = object(data.plan);
  if (currentDay > duration || serverPlan.code !== plan || serverPlan.durationDays !== duration || serverPlan.durationMonths !== expected.months || serverPlan.amount !== expected.amount || serverPlan.amountInPaise !== expected.amount * 100 || serverPlan.currency !== "INR") throw new Error("Internship plan verification failed.");
  const projects = rows(data.projects).map((p): Project => {
    const a = object(p.access), unlockDay = integer(p.unlockDay, 1), dueDay = integer(p.dueDay, 1);
    const dueAt = timestamp(a.dueAt), unlockAt = timestamp(a.unlockAt), canSubmit = boolean(a.canSubmit), overdue = boolean(a.overdue);
    if (p.planCode !== plan || p.durationDays !== duration || unlockDay > currentDay || dueDay < unlockDay || dueDay > duration || a.allowed !== true || a.currentDay !== currentDay || (canSubmit && (overdue || Date.parse(unlockAt) >= Date.parse(dueAt)))) throw new Error("Project access mismatch.");
    const difficulty = requiredText(p.difficulty, 20), points = integer(p.maximumPoints, 1);
    if (!["beginner", "intermediate", "advanced"].includes(difficulty) || points > 1000 || !Array.isArray(p.technologies) || p.technologies.length > 20) throw new Error("Invalid project configuration.");
    return { id: projectId(p.projectId), title: requiredText(p.title, 180), description: requiredText(p.description, 12000), domain: requiredText(p.domain, 180), difficulty, unlockDay, dueDay, points, technologies: p.technologies.map(t => requiredText(t, 500)), dueAt, canSubmit, overdue, required: boolean(p.requiredForCompletion) };
  });
  if (new Set(projects.map(p => p.id)).size !== projects.length) throw new Error("Duplicate project records.");
  return { projects, ...pagination(data, projects.length), currentDay, duration, plan };
}
function submission(p: Row): Submission {
  verifyPlan(p.planCode, p.durationDays);
  const attempts = rows(p.attempts), last = attempts[attempts.length - 1], status = text(p.status);
  const count = integer(p.attemptCount, 1), maximumAttempts = integer(p.maximumAttempts, 1), points = integer(p.maximumPoints, 1), id = text(p.submissionId);
  if (!/^CN-PS-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(id) || !Object.prototype.hasOwnProperty.call(labels, status) || count !== attempts.length || count > maximumAttempts || maximumAttempts > 10 || points > 1000 || last?.status !== status) throw new Error("Invalid submission evidence.");
  attempts.forEach((a, i) => { if (a.attemptNumber !== i + 1 || !Object.prototype.hasOwnProperty.call(labels, text(a.status))) throw new Error("Invalid attempt history."); timestamp(a.submittedAt); });
  const score = last.score == null ? null : integer(last.score);
  if (score !== null && score > points) throw new Error("Invalid project score.");
  return { id, projectId: projectId(p.projectId), status, attempts: count, maximumAttempts, feedback: text(last.feedback), score, points };
}
function historyData(data: Row): History {
  const submissions = rows(data.submissions).map(submission);
  if (new Set(submissions.map(s => s.id)).size !== submissions.length) throw new Error("Duplicate submission records.");
  return { submissions, ...pagination(data, submissions.length) };
}
export default function StudentProjectsPage() {
  const [view, setView] = useState<"library" | "submissions">("library");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; library?: Library; history?: History; error?: string; status?: number } | null>(null);
  const [search, setSearch] = useState("");
  const [difficulty, setDifficulty] = useState("all");
  const [windowFilter, setWindowFilter] = useState("all");
  useEffect(() => {
    const revalidate = () => { if (document.visibilityState === "visible") setRefresh(n => n + 1); };
    const interval = window.setInterval(revalidate, 60000);
    document.addEventListener("visibilitychange", revalidate);
    window.addEventListener("focus", revalidate);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", revalidate); window.removeEventListener("focus", revalidate); };
  }, []);
  const key = `${view}:${page}:${refresh}`;
  useEffect(() => { const controller = new AbortController(); let active = true; const timer = window.setTimeout(() => controller.abort(), 30000); async function load() { try { const data = await request(`view=${view}&page=${page}&limit=20`, controller.signal); if (data.page !== page) throw new Error("Page response mismatch."); const value = view === "library" ? { library: library(data) } : { history: historyData(data) }; if (active) setResult({ key, ...value }); } catch (error) { if (active) setResult({ key, error: controller.signal.aborted ? "Request timed out. Please retry." : error instanceof Error ? error.message : "Unable to load projects.", status: error instanceof ApiError ? error.status : undefined }); } finally { window.clearTimeout(timer); } } void load(); return () => { active = false; controller.abort(); window.clearTimeout(timer); }; }, [view, page, key]);
  const current = result?.key === key ? result : null;
  const data = current?.library;
  const history = current?.history;
  const totalPages = data?.totalPages ?? history?.totalPages ?? 0;
  const query = search.trim().toLowerCase();
  const projects = data?.projects.filter(p => `${p.title} ${p.domain} ${p.description} ${p.technologies.join(" ")}`.toLowerCase().includes(query) && (difficulty === "all" || p.difficulty === difficulty) && (windowFilter === "all" || (windowFilter === "open" ? p.canSubmit : windowFilter === "closed" ? p.overdue : !p.canSubmit && !p.overdue))) ?? [];
  return <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 sm:p-6 lg:p-8">
    <header className="flex flex-wrap items-start justify-between gap-4 rounded-3xl border border-blue-100 bg-gradient-to-br from-white to-blue-50 p-6 sm:p-8"><div><Link href="/student/dashboard" className="text-sm text-blue-700 hover:underline">← Dashboard</Link><h1 className="mt-3 text-3xl font-bold tracking-tight">Internship projects</h1><p className="mt-2 max-w-2xl text-sm text-slate-500">Build practical projects in your enrolled domain, submit your work and receive evaluation feedback.</p></div><button className={button} onClick={() => setRefresh(n => n + 1)}>Refresh</button></header>
    <div className="flex flex-wrap gap-2" aria-label="Project views">{(["library", "submissions"] as const).map(v => <button key={v} aria-pressed={view === v} className={`${button} ${view === v ? "border-blue-500 bg-blue-50 text-blue-700" : ""}`} onClick={() => { setView(v); setPage(1); setSearch(""); setDifficulty("all"); setWindowFilter("all"); }}>{v === "library" ? "Project library" : "My submissions"}</button>)}</div>
    {!current && <div className={panel} role="status">Loading your verified project workspace…</div>}
    {current?.error && <section className={panel} role="alert"><h2 className="font-semibold text-rose-700">{current.status === 401 ? "Session required" : current.status === 403 ? "Project access unavailable" : "Unable to load workspace"}</h2><p className="mt-2 text-sm text-slate-700">{current.error}</p><div className="mt-4 flex flex-wrap gap-3"><button className={button} onClick={() => setRefresh(n => n + 1)}>Retry</button><Link className={button} href="/student/dashboard">Dashboard</Link></div></section>}
    {data && <><section className="grid gap-4 sm:grid-cols-3">{[["Enrolled plan", `${plans[data.plan].name} · ₹${plans[data.plan].amount.toLocaleString("en-IN")}`], ["Internship day", `${data.currentDay} / ${data.duration}`], ["Available projects", String(data.total)]].map(([label, value]) => <div className={panel} key={label}><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold">{value}</p></div>)}</section><div className={panel}><p className="text-sm text-slate-700">Projects are assigned automatically by your verified internship plan and domain. Only authorized, published projects that are unlocked for your enrollment are shown. Submission deadlines and review eligibility are enforced by the server.</p><label className="mt-4 block text-sm font-medium" htmlFor="project-search">Search this page</label><input id="project-search" value={search} onChange={e => setSearch(e.target.value)} maxLength={150} placeholder="Title, domain or technology" className="mt-2 w-full rounded-xl border border-blue-200 bg-white p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400" /><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Difficulty<select value={difficulty} onChange={e => setDifficulty(e.target.value)} className="mt-2 block w-full rounded-xl border border-blue-200 bg-white p-3"><option value="all">All levels</option><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select></label><label className="text-sm font-medium">Submission window<select value={windowFilter} onChange={e => setWindowFilter(e.target.value)} className="mt-2 block w-full rounded-xl border border-blue-200 bg-white p-3"><option value="all">All windows</option><option value="open">Open</option><option value="closed">Deadline passed</option><option value="readonly">Read only</option></select></label></div><p className="mt-3 text-xs text-slate-500">Showing {projects.length} of {data.projects.length} projects on this page.</p></div><div className="grid gap-4 lg:grid-cols-2">{projects.map(p => <article key={p.id} className={panel}><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-semibold uppercase tracking-wide text-blue-700">{p.domain}</span><span className={`rounded-full px-3 py-1 text-xs font-medium ${p.overdue ? "bg-amber-50 text-amber-800" : p.canSubmit ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{p.overdue ? "Deadline passed" : p.canSubmit ? "Submission window open" : "Read only"}</span></div><h2 className="mt-3 text-xl font-semibold break-words">{p.title}</h2><p className="mt-2 line-clamp-3 break-words text-sm text-slate-500">{p.description}</p><div className="mt-4 flex flex-wrap gap-2 text-xs text-slate-700">{[p.difficulty, `${p.points} points`, `Days ${p.unlockDay}–${p.dueDay}`, p.required ? "Required" : "Optional", ...p.technologies.slice(0, 6)].map((t,i) => <span key={`${i}-${t}`} className="rounded-lg bg-slate-100 px-2 py-1">{t}</span>)}</div><p className="mt-4 text-sm text-slate-500">Due: {date(p.dueAt)}</p><Link href={`/student/projects/${encodeURIComponent(p.id)}`} className="mt-5 inline-flex rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 focus-visible:ring-2 focus-visible:ring-blue-300">View project details →</Link></article>)}</div>{projects.length === 0 && <div className={panel}>{(query || difficulty !== "all" || windowFilter !== "all") ? "No matching projects on this page." : "No unlocked projects on this page yet."}</div>}</>}
    {history && <section className="space-y-4"><h2 className="text-xl font-semibold">Submission history ({history.total})</h2>{history.submissions.length === 0 && <div className={panel}>No submissions on this page.</div>}{history.submissions.map(s => <article key={s.id} className={panel}><div className="flex flex-wrap justify-between gap-2"><h3 className="break-all font-semibold">{s.projectId}</h3><span className="rounded-full bg-slate-100 px-3 py-1 text-sm">{labels[s.status]}</span></div><p className="mt-3 text-sm text-slate-500">Attempts: {s.attempts} / {s.maximumAttempts}{s.score !== null ? ` · Score: ${s.score} / ${s.points}` : ""}</p>{s.feedback && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-slate-700">{s.feedback}</p>}<Link href={`/student/projects/${encodeURIComponent(s.projectId)}`} className="mt-4 inline-block text-sm font-medium text-blue-700 hover:underline">View project and review →</Link></article>)}</section>}
    {(data || history) && (totalPages > 1 || page > 1) && <nav aria-label="Pagination" className="flex items-center justify-between gap-3"><button className={button} disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Previous</button><span className="text-sm text-slate-500">Page {page} of {Math.max(1, totalPages)}</span><button className={button} disabled={page >= totalPages || page >= 10000} onClick={() => setPage(p => p + 1)}>Next</button></nav>}
  </main>;
}
