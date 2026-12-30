"use client";

import Link from "next/link";
import { supportsBrowserCoding } from "@/lib/coding-runtime";
import { useEffect, useState } from "react";

type Row = Record<string, unknown>;
type View = "questions" | "submissions";
type Workspace = { key: string; verifiedAt: number; serverTime: number; started: string; price: number; domain: string; plan: string; days: number; currentDay: number; ends: string; rows: Row[]; total: number; pages: number; submission: boolean; execution: boolean };
const panel = "rounded-2xl border border-slate-200 bg-white shadow-sm p-5 sm:p-6";
const control = "rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-700 focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-40";
const plans: Record<string, { days: number; price: number; months: number }> = { ONE_MONTH: { days: 30, price: 499, months: 1 }, THREE_MONTHS: { days: 90, price: 999, months: 3 }, SIX_MONTHS: { days: 180, price: 1699, months: 6 } };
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
  const [language, setLanguage] = useState("");
  const [revision, setRevision] = useState(0);
  const [snapshot, setWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);
  const [now, setNow] = useState(0);
  const key = JSON.stringify([view, page, day]);
  const workspace = snapshot && snapshot.key === key && now >= snapshot.verifiedAt && snapshot.serverTime + now - snapshot.verifiedAt < Date.parse(snapshot.ends) && now - snapshot.verifiedAt < 90000 ? snapshot : null;
  useEffect(() => {
    const tick = () => setNow(performance.now());
    const refresh = () => { tick(); setLoading(true); setRevision(v => v + 1); };
    const onVisibility = () => { if (document.visibilityState === "visible") refresh(); };
    tick();
    const clock = window.setInterval(tick, 1000);
    const interval = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => { window.clearInterval(clock); window.clearInterval(interval); document.removeEventListener("visibilitychange", onVisibility); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    async function load() {
      try {
        const params = new URLSearchParams({ view, page: String(page), limit: "20" });
        if (view === "questions" && day) params.set("dayNumber", day);
        const response = await fetch(`/api/student/coding?${params}`, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: { Accept: "application/json" } });
        if (active) setUnauthorized(response.status === 401);
        if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Invalid server response.");
        const body = obj(await response.json());
        if (!response.ok || body.success !== true) { if (active) setUnauthorized(response.status === 401); throw new Error(str(body.message) || "Unable to load coding workspace."); }
        const data = obj(body.data), plan = obj(data.plan), pagination = obj(data.pagination), capabilities = obj(data.capabilities);
        const days = int(data.durationDays), currentDay = int(data.currentDay), ends = str(data.internshipEndsAt), domain = str(data.domain);
        if (!Object.prototype.hasOwnProperty.call(plans, str(plan.code)) || plans[str(plan.code)].days !== days || plan.durationDays !== days || plan.amount !== plans[str(plan.code)].price || plan.durationMonths !== plans[str(plan.code)].months || plan.currency !== "INR" || currentDay < 1 || currentDay > days || !domain || !Number.isFinite(Date.parse(ends)) || Date.parse(ends) <= Date.parse(str(data.serverTime))) throw new Error("Internship access requires verification.");
        const started = str(data.internshipStartedAt);
        const startTime = Date.parse(started), endTime = Date.parse(ends), checkedAt = Date.parse(str(data.serverTime));
        if (!Number.isFinite(checkedAt) || checkedAt >= endTime || currentDay !== Math.min(days, Math.floor((checkedAt - startTime) / 86400000) + 1)) throw new Error("Invalid server training clock.");
        if (!Number.isFinite(startTime) || endTime - startTime !== days * 86400000 || startTime > checkedAt || typeof capabilities.submission !== "boolean" || typeof capabilities.browserExecution !== "boolean" || capabilities.manualReview !== true || capabilities.sharedCurriculum !== true || capabilities.unlimitedResubmissions !== true || capabilities.automaticEvaluation !== false || capabilities.immediateExecution !== false || capabilities.automaticProgressSynchronization !== false) throw new Error("Enrollment details require verification.");
        const raw = data[view];
        if (!Array.isArray(raw)) throw new Error("Invalid coding records.");
        const rows = raw.map(obj);
        if (view === "questions" && new Set(rows.map(row => row.dayNumber)).size !== rows.length) throw new Error("Duplicate daily challenges require reconciliation.");
        if (rows.length > 20 || new Set(rows.map(row => row._id)).size !== rows.length || rows.some(row => !id(row._id) || int(row.dayNumber) < 1 || int(row.dayNumber) > currentDay || !str(row.language) || (view === "questions" ? row.scheduleScope !== "shared" || row.points !== 0 || row.allowResubmission !== true || row.maxAttempts !== 0 || str(row.track).normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase() !== domain.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase() || (day !== "" && int(row.dayNumber) !== Number(day)) || !str(row.title) || !["easy", "medium", "hard"].includes(str(row.difficulty)) || !Number.isFinite(Date.parse(str(row.publishedAt))) || Date.parse(str(row.publishedAt)) >= endTime || Date.parse(str(row.publishedAt)) > checkedAt : !id(row.questionId) || typeof row.isLatestAttempt !== "boolean" || row.totalTestCases !== 0 || row.maxScore !== 0 || !str(row.questionTitle) || int(row.attemptNumber) < 1 || !["not-reviewed", "approved", "rework", "rejected"].includes(str(row.reviewStatus)) || !Number.isFinite(Date.parse(str(row.submittedAt))) || Date.parse(str(row.submittedAt)) < startTime || Date.parse(str(row.submittedAt)) >= endTime))) throw new Error("Coding records require verification.");
        const pages = int(pagination.totalPages), total = int(pagination.total);
        if (pages > 1000 || (view === "questions" && total > currentDay)) throw new Error("Coding pagination requires verification.");
        if (int(pagination.page) !== page || pagination.limit !== 20 || pages !== Math.ceil(total / 20) || rows.length > total) throw new Error("Invalid pagination.");
        if (!active) return;
        if (page > Math.max(1, pages)) { setPage(Math.max(1, pages)); return; }
        const receivedAt = performance.now();
        setNow(receivedAt);
        setWorkspace({ key, verifiedAt: receivedAt, serverTime: checkedAt, started, price: plans[str(plan.code)].price, domain, plan: str(plan.name), days, currentDay, ends, rows, total, pages, submission: capabilities.submission === true, execution: capabilities.browserExecution === true });
      } catch (cause) { if (active) { setWorkspace(null); setError(controller.signal.aborted ? "Request timed out. Please retry." : cause instanceof Error ? cause.message : "Unable to load coding workspace."); } }
      finally { window.clearTimeout(timeout); if (active) setLoading(false); }
    }
    queueMicrotask(() => { if (active) { setLoading(true); setError(""); setUnauthorized(false); void load(); } });
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [view, page, day, revision, key]);
  const visible = workspace?.rows.filter(row => (view !== "questions" || !difficulty || row.difficulty === difficulty) && (!language || row.language === language) && [row.title, row.questionTitle, row.questionCode, row.topic, row.language].some(value => str(value).normalize("NFKC").toLowerCase().includes(search.normalize("NFKC").trim().toLowerCase()))) ?? [];
  function changeView(next: View) { setView(next); setPage(1); setDay(""); setDifficulty(""); setLanguage(""); setSearch(""); }

  const languages = Array.from(new Set(workspace?.rows.map(row => str(row.language)).filter(Boolean) ?? [])).sort();
  const reviewLabel = (row: Row) => row.reviewStatus === "approved" ? "Approved" : row.reviewStatus === "rework" || row.reviewStatus === "rejected" ? "Changes requested" : "Pending review";
  return <main className="min-h-screen bg-slate-50 text-slate-900">
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      <header className="overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-blue-950 to-blue-800 p-6 text-white sm:p-9">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/student/dashboard" className="text-sm text-blue-200 hover:text-white">← Student dashboard</Link>
          <button className="rounded-xl border border-white/30 px-4 py-2 text-sm disabled:opacity-40" disabled={loading} onClick={() => { setLoading(true); setRevision(v => v + 1); }}>Refresh workspace</button>
        </div>
        <p className="mt-8 text-xs font-semibold uppercase tracking-widest text-blue-200">CyberNet Technology / Training &amp; Evaluation</p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Daily coding workspace</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-blue-100">Build programming skills through daily challenges, structured problem solving and instructor-reviewed solutions.</p>
        {workspace && <div className="mt-6 flex flex-wrap gap-2">{[workspace.domain, workspace.plan, "Verified enrollment", "Shared daily curriculum", `₹${workspace.price.toLocaleString("en-IN")}`].map(item => <span key={item} className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium">{item}</span>)}</div>}
      </header>
      {loading && <section role="status" className={panel}>Verifying your coding workspace…</section>}
      {error && <section role="alert" className={panel}><h2 className="font-bold">Coding access unavailable</h2><p className="mt-2 break-words text-sm text-slate-600">{error}</p><div className="mt-4 flex flex-wrap gap-3"><button className={control} onClick={() => { setDay(""); setPage(1); setRevision(v => v + 1); }}>Retry</button><Link className={control} href={unauthorized ? "/login?mode=student-dashboard" : "/student/dashboard"}>{unauthorized ? "Sign in" : "Dashboard"}</Link></div></section>}
      {!workspace && !loading && !error && <section role="alert" className={panel}><h2 className="font-semibold">Access verification required</h2><button className={`${control} mt-4`} onClick={() => { setLoading(true); setRevision(v => v + 1); }}>Verify access</button></section>}
      {workspace && !error && <>
        <section className="grid gap-4 sm:grid-cols-3">
          {[["Current training day", `${workspace.currentDay} / ${workspace.days}`], [view === "questions" ? "Published challenges in selection" : "Recorded submissions", String(workspace.total)], ["Internship ends", date(workspace.ends)]].map(([name,value]) => <div key={name} className={panel}><p className="text-xs font-medium uppercase tracking-wide text-slate-500">{name}</p><p className="mt-3 text-xl font-bold">{value}</p></div>)}
        </section>
        <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
          <aside className={panel}>
            <h2 className="font-bold">Training calendar</h2>
            <p className="mt-2 text-xs leading-5 text-slate-500">Days unlock from your official internship start. Unlocked does not mean completed.</p>
            <div className="mt-4 grid grid-cols-6 gap-2">{Array.from({length:workspace.days},(_,i)=>i+1).map(n=><button key={n} disabled={loading||n>workspace.currentDay} aria-label={`Day ${n}${n>workspace.currentDay?", locked":", unlocked"}`} aria-pressed={view==="questions"&&day===String(n)} onClick={()=>{setView("questions");setDay(String(n));setPage(1);setLanguage("");}} className={`rounded-lg border py-2 text-xs font-medium disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${view==="questions"&&day===String(n)?"border-blue-600 bg-blue-600 text-white":"border-slate-200 bg-white hover:border-blue-400"}`}>{n}</button>)}</div>
            <button className={`${control} mt-4 w-full`} onClick={()=>{changeView("questions");}}>All unlocked days</button>
            <div className="mt-5 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">Final completion requires Student Admin approval. Rejected solutions can be resubmitted without an attempt limit while enrollment remains active. Browser runs are practice only; approval requires manual review.</div>
          </aside>
          <section className="min-w-0 space-y-4">
            <div className={panel}>
              <div className="flex flex-wrap gap-2">{(["questions","submissions"] as const).map(v=><button key={v} aria-pressed={view===v} disabled={loading} onClick={()=>changeView(v)} className={`rounded-xl px-4 py-2.5 text-sm font-semibold ${view===v?"bg-blue-600 text-white":"bg-slate-100 text-slate-600"}`}>{v==="questions"?"Challenges":"Submission history"}</button>)}</div>
              <div className="mt-5 flex flex-wrap gap-2">
                <input className={`${control} min-w-0 flex-1`} aria-label="Search current page" placeholder="Search challenges…" maxLength={120} value={search} onChange={e=>setSearch(e.target.value)}/>
                <select className={control} aria-label="Language on current page" value={language} onChange={e=>setLanguage(e.target.value)}><option value="">All languages</option>{languages.map(l=><option key={l}>{l}</option>)}</select>
                {view==="questions"&&<select className={control} aria-label="Difficulty on current page" value={difficulty} onChange={e=>setDifficulty(e.target.value)}><option value="">All difficulties</option>{["easy","medium","hard"].map(d=><option key={d} value={d}>{d}</option>)}</select>}
              </div>
              <p className="mt-3 text-xs text-slate-500">Search, language and difficulty filters apply to the current page.</p>
            </div>
            {(!workspace.execution || !workspace.submission) && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{workspace.submission?"Code submission is available. Browser execution is currently unavailable.":"Coding submissions are currently unavailable."}</div>}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between gap-3 border-b border-slate-100 p-5"><h2 className="font-bold">{view==="questions"?(day?`Day ${day} challenges`:"Available challenges"):"Your submissions"}</h2><span className="text-xs text-slate-500">{visible.length} shown</span></div>
              {visible.length===0?<div className="p-8 text-center"><h3 className="font-semibold">{view==="questions"&&day&&workspace.total===0?"Awaiting challenge publication":"No matching records"}</h3><p className="mt-2 text-sm text-slate-500">{view==="questions"&&day&&workspace.total===0?"No published challenge is currently available for this day.":"Choose another day or clear your filters."}</p><button className={`${control} mt-4`} onClick={()=>{setSearch("");setLanguage("");setDifficulty("");}}>Clear filters</button></div>:<div className="divide-y divide-slate-100">{visible.map(row=>{
                const questionId=id(view==="questions"?row._id:row.questionId);
                const difficultyLabel=label(row.difficulty);
                const status=reviewLabel(row);
                return <article key={str(row._id)} className="flex flex-col gap-4 p-5 hover:bg-slate-50 sm:flex-row sm:items-center">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-sm font-bold text-blue-700">{String(row.dayNumber).padStart(2,"0")}</div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-slate-500">Day {String(row.dayNumber)} · {str(row.questionCode)}</p>
                    <h3 className="mt-1 break-words font-semibold">{str(row.title??row.questionTitle)}</h3>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span className="rounded-md bg-slate-100 px-2 py-1 font-medium">{str(row.language)}</span>{view==="questions"&&<span className="rounded-md bg-slate-100 px-2 py-1 text-slate-600">{row.remoteExecution===true ? "Isolated practice available" : workspace.execution && supportsBrowserCoding(str(row.language)) ? "Browser practice available" : "Manual submission only"}</span>}{view==="questions"?<span className={`rounded-md px-2 py-1 capitalize ${difficultyLabel==="easy"?"bg-emerald-50 text-emerald-700":difficultyLabel==="medium"?"bg-amber-50 text-amber-800":"bg-rose-50 text-rose-700"}`}>{difficultyLabel}</span>:<span className={`rounded-md px-2 py-1 ${status==="Approved"?"bg-emerald-50 text-emerald-700":status==="Changes requested"?"bg-rose-50 text-rose-700":"bg-amber-50 text-amber-800"}`}>{status}</span>}</div>
                    {view==="questions"?<p className="mt-2 break-words text-xs text-slate-500">{str(row.topic)} · {String(row.estimatedMinutes??"—")} min estimated</p>:<><p className="mt-2 text-xs text-slate-500">Attempt {String(row.attemptNumber)} · {row.isLatestAttempt===true?"Latest attempt":"Previous attempt"} · {date(str(row.submittedAt))}</p>{status==="Changes requested"&&str(row.reviewNotes)&&<p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{str(row.reviewNotes)}</p>}</>}
                  </div>
                  {questionId&&!loading&&<Link prefetch={false} href={`/student/coding/${questionId}`} className="shrink-0 rounded-xl bg-blue-600 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-blue-700">{view==="questions"?"Solve challenge":status==="Approved"?"View solution":status==="Changes requested"&&row.isLatestAttempt===true?"Review & revise":"View submission"} →</Link>}
                </article>;
              })}</div>}
              <nav aria-label="Coding pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 p-4 text-sm text-slate-500"><span>Page {workspace.pages?page:0} of {workspace.pages}</span><div className="flex gap-2"><button className={control} disabled={loading||page<=1} onClick={()=>{setLanguage("");setPage(p=>p-1);}}>Previous</button><button className={control} disabled={loading||page>=workspace.pages} onClick={()=>{setLanguage("");setPage(p=>p+1);}}>Next</button></div></nav>
            </div>
          </section>
        </div>
      </>}
      <footer className="border-t border-slate-200 py-5 text-xs text-slate-500">CyberNet Technology · Student Operations · IST</footer>
    </div>
  </main>;
}
