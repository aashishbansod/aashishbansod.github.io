"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarDays, Clock3, ShieldCheck, RefreshCw, GraduationCap } from "lucide-react";

type Progress = { scheduledAssessments: number; publishedAssessments: number; completedAssessments: number; missedAssessments: number; completionPercentage: number; averagePercentage: number };
type Row = { calendarStatus?: string; id: string; title: string; domain: string; weekNumber: number; startAt: string; dueAt: string; canStart: boolean; attemptId: string | null; attemptStatus: string | null; availability: string; eligiblePlanCodes: string[]; questionCount: number; durationMinutes: number; maxAttempts: number };
type Question = { questionId: string; question: string; options: string[] };
type Attempt = { planCode: string; requiresFinalization?: boolean; attemptId: string; assessmentId: string; status: string; expiresAt: string; serverTime: string; questions: Question[]; answers: { questionId: string; selectedOptionIndex: number | null }[]; obtainedMarks: number | null; totalMarks: number; percentage: number | null; correctAnswers: number | null; incorrectAnswers: number | null; unansweredQuestions: number | null; accuracy: number | null; timeTakenSeconds: number | null };
const plans = { ONE_MONTH: { days: 30, price: 499, weeks: 5 }, THREE_MONTHS: { days: 90, price: 999, weeks: 13 }, SIX_MONTHS: { days: 180, price: 1699, weeks: 26 } } as const;
const validPlan = (v: unknown): v is keyof typeof plans => typeof v === "string" && Object.prototype.hasOwnProperty.call(plans, v);
const base = "/api/student/assessment";
const button = "rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40";
const date = (v: string) => Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";
const validId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{24}$/i.test(v);
const validAttempt = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
async function request(path: string, body?: object) {
  const response = await fetch(path, { method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000), headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const payload = await response.json();
  if (!response.ok || payload.success !== true || !payload.data || typeof payload.data !== "object") throw new Error(typeof payload.message === "string" ? payload.message : "Assessment request failed.");
  return payload.data;
}
function validateAttempt(a: Attempt, id: string) {
  if (!a || !validPlan(a.planCode) || a.totalMarks !== 30 || !validAttempt(a.attemptId) || a.assessmentId !== id || !["in-progress", "submitted", "expired"].includes(a.status) || !Number.isFinite(Date.parse(a.expiresAt)) || !Number.isFinite(Date.parse(a.serverTime)) || !Array.isArray(a.answers)) throw new Error("Invalid official attempt. Refresh or contact support.");
  if (a.answers.length > 30 || new Set(a.answers.map(x => x.questionId)).size !== a.answers.length || a.answers.some(x => !x || typeof x.questionId !== "string" || (x.selectedOptionIndex !== null && (!Number.isInteger(x.selectedOptionIndex) || x.selectedOptionIndex < 0 || x.selectedOptionIndex > 3)))) throw new Error("Invalid saved answers.");
  if (a.status === "in-progress" && !a.requiresFinalization && (!Array.isArray(a.questions) || a.questions.length !== 30 || new Set(a.questions.map(q => q.questionId)).size !== 30 || a.questions.some(q => !q.questionId || typeof q.question !== "string" || !q.question || !Array.isArray(q.options) || q.options.length !== 4 || q.options.some(o => typeof o !== "string" || !o.trim())))) throw new Error("Invalid question snapshot.");
  return a;
}
export default function WeeklyAssessmentsPage() {
  const [verifiedAt, setVerifiedAt] = useState(0);
  const [clock, setClock] = useState(0);
  const loadingRef = useRef(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [index, setIndex] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [online, setOnline] = useState(true);
  const lock = useRef(false);
  const deadline = useRef(0);
  const retryAt = useRef(0);
  const load = useCallback(async () => {
    if (loadingRef.current || lock.current) return;
    loadingRef.current = true; setLoading(true); setError("");
    try {
      const data = await request(`${base}?scope=weekly&page=1&limit=100`);
      if (data.scope !== "weekly" || !Array.isArray(data.assessments) || data.assessments.length > 26 || data.total !== data.assessments.length) throw new Error("Weekly assessment service unavailable.");
      const list = data.assessments as Row[];
      if (list.some(r => !validId(r.id) || typeof r.title !== "string" || typeof r.domain !== "string" || !r.domain || r.questionCount !== 30 || r.durationMinutes !== 15 || r.maxAttempts !== 1 || !Number.isInteger(r.weekNumber) || r.weekNumber < 1 || r.weekNumber > 26 || typeof r.canStart !== "boolean" || !Array.isArray(r.eligiblePlanCodes) || !r.eligiblePlanCodes.length || r.eligiblePlanCodes.some(code => !validPlan(code) || r.weekNumber > plans[code].weeks) || !Number.isFinite(Date.parse(r.startAt)) || !Number.isFinite(Date.parse(r.dueAt)) || Date.parse(r.startAt) >= Date.parse(r.dueAt) || (r.attemptId !== null && !validAttempt(r.attemptId)))) throw new Error("Assessment schedule failed validation.");
      if (new Set(list.map(r => r.id)).size !== list.length) throw new Error("Duplicate assessment records.");
      setVerifiedAt(Date.now()); setClock(Date.now());
      setRows([...list].sort((a,b) => a.weekNumber - b.weekNumber));
      const p = data.progress;
      if (p && [p.scheduledAssessments,p.publishedAssessments,p.completedAssessments,p.missedAssessments,p.completionPercentage,p.averagePercentage].every(v => typeof v === "number" && Number.isFinite(v) && v >= 0) && p.completionPercentage <= 100 && p.averagePercentage <= 100) setProgress(p);
    } catch (e) { setVerifiedAt(0); setRows([]); setProgress(null); setError(e instanceof Error ? e.message : "Unable to load assessments."); } finally { loadingRef.current = false; setLoading(false); }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  useEffect(() => { const update = () => setOnline(navigator.onLine); update(); window.addEventListener("online", update); window.addEventListener("offline", update); return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); }; }, []);
  useEffect(() => { if (attempt) return; const refresh = () => { if (document.visibilityState === "visible" && navigator.onLine) void load(); }; const timer = window.setInterval(refresh, 60000); window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh); return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); }; }, [attempt, load]);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const fresh = verifiedAt > 0 && clock - verifiedAt < 90000;
  const apply = useCallback((raw: Attempt, id: string) => { const a = validateAttempt(raw, id); deadline.current = performance.now() + Math.max(0, Math.min(900000, Date.parse(a.expiresAt) - Date.parse(a.serverTime))); setRemaining(Math.ceil(Math.max(0, deadline.current - performance.now()) / 1000)); setAttempt(a); }, []);
  const open = async (row: Row) => {
    if (lock.current || loadingRef.current || !fresh || !online || (!row.attemptId && (!row.canStart || clock < Date.parse(row.startAt) || clock + 900000 > Date.parse(row.dueAt)))) return;
    if (!row.attemptId && !window.confirm("Start your single 15-minute attempt? The timer cannot be paused.")) return;
    lock.current = true; setBusy(true); setError("");
    try { const data = row.attemptId ? await request(`${base}?scope=weekly&attemptId=${encodeURIComponent(row.attemptId)}`) : await request(`${base}?scope=weekly`, { action: "start", assessmentId: row.id }); apply(data.attempt, row.id); setIndex(0); setConfirm(false); } catch (e) { setError(e instanceof Error ? e.message : "Unable to open attempt."); } finally { lock.current = false; setBusy(false); }
  };
  const mutate = useCallback(async (a: Attempt, submit: boolean, answer?: { questionId: string; selectedOptionIndex: number | null }) => {
    if (lock.current || !navigator.onLine || a.status !== "in-progress" || (!submit && performance.now() >= deadline.current)) return;
    lock.current = true; setBusy(true); setError("");
    try { const data = await request(`${base}?scope=weekly`, submit && performance.now() >= deadline.current ? { action: "expire", attemptId: a.attemptId } : { action: submit ? "submit" : "save", attemptId: a.attemptId, answers: answer ? [answer] : [] }); apply(data.attempt, a.assessmentId); setConfirm(false); } catch (e) { setError(e instanceof Error ? e.message : "Request not confirmed. Retry or refresh official attempt."); } finally { lock.current = false; setBusy(false); }
  }, [apply]);
  useEffect(() => {
    if (!attempt || attempt.status !== "in-progress") return;
    const tick = () => { const left = Math.max(0, Math.ceil((deadline.current - performance.now()) / 1000)); setRemaining(left); if (!left && navigator.onLine && !lock.current && Date.now() >= retryAt.current) { retryAt.current = Date.now() + 10000; void mutate(attempt, true); } };
    tick(); const timer = window.setInterval(tick, 500); return () => window.clearInterval(timer);
  }, [attempt, mutate]);
  const refreshAttempt = async () => { if (!attempt || lock.current) return; lock.current = true; setBusy(true); setError(""); try { const data = await request(`${base}?scope=weekly&attemptId=${encodeURIComponent(attempt.attemptId)}`); apply(data.attempt, attempt.assessmentId); } catch (e) { setError(e instanceof Error ? e.message : "Refresh failed."); } finally { lock.current = false; setBusy(false); } };
  const question = attempt?.questions?.[index];
  const answered = attempt?.answers.filter(a => a.selectedOptionIndex !== null).length ?? 0;
  return <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 sm:p-8">
    <header className="rounded-3xl border border-blue-100 bg-gradient-to-br from-white to-blue-50 p-6 text-slate-900 sm:p-8"><div className="flex items-center gap-2 text-sm text-blue-700"><GraduationCap size={20}/> Training & Evaluation</div><h1 className="mt-3 text-3xl font-bold">Weekly assessments</h1><p className="mt-2 text-sm text-slate-600">Enrollment-based Saturday assessments · India Standard Time · Score-only evaluation</p><Link href="/student/dashboard" className="mt-4 inline-block text-sm text-blue-700 underline">Back to dashboard</Link></header>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{[["Questions", "30 MCQs"], ["Duration", "15 minutes"], ["Attempts", "1 per assessment"]].map(([label,value]) => <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-bold">{value}</p></div>)}</div>
    {!attempt && progress && <section className="rounded-2xl border border-blue-100 bg-white p-5"><h2 className="text-lg font-bold">Weekly assessment progress</h2><div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">{[["Scheduled",progress.scheduledAssessments],["Published",progress.publishedAssessments],["Completed",progress.completedAssessments],["Missed",progress.missedAssessments]].map(([label,value])=><div key={label} className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></div>)}</div><div className="mt-5 flex justify-between text-sm"><span>Completion</span><strong>{progress.completionPercentage}%</strong></div><progress className="mt-2 h-3 w-full accent-blue-700" max={100} value={progress.completionPercentage}/><p className="mt-3 text-sm text-slate-600">Your verified enrollment determines the number of Saturdays. Average score: {progress.completedAssessments ? `${progress.averagePercentage}%` : "—"}. Scores do not determine weekly completion.</p></section>}
    {!online && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-900">Offline. Reconnect to save answers. Your official timer continues.</p>}
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}
    {attempt ? <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5">
      {attempt.status === "in-progress" ? <><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">Question {index+1} of 30</h2><span className="flex items-center gap-2 font-mono font-bold text-blue-700"><Clock3 size={18}/>{Math.floor(remaining/60)}:{String(remaining%60).padStart(2,"0")}</span><span className="text-sm">{answered}/30 saved</span></div>
      {question && <><h3 className="whitespace-pre-wrap text-lg font-semibold">{question.question}</h3><div className="grid gap-3">{question.options.map((option,i) => <button key={i} type="button" disabled={busy || !online || remaining===0} aria-pressed={attempt.answers.some(a=>a.questionId===question.questionId && a.selectedOptionIndex===i)} onClick={()=>void mutate(attempt,false,{questionId:question.questionId,selectedOptionIndex:i})} className={`rounded-xl border p-4 text-left disabled:opacity-50 ${attempt.answers.some(a=>a.questionId===question.questionId && a.selectedOptionIndex===i)?"border-blue-600 bg-blue-50":"border-slate-200"}`}>{String.fromCharCode(65+i)}. {option}</button>)}</div><button type="button" className="text-sm font-semibold text-blue-700 disabled:opacity-40" disabled={busy || !online || remaining===0 || !attempt.answers.some(a=>a.questionId===question.questionId && a.selectedOptionIndex!==null)} onClick={()=>void mutate(attempt,false,{questionId:question.questionId,selectedOptionIndex:null})}>Clear answer</button></>}
      <div className="grid grid-cols-6 gap-2 sm:grid-cols-10">{attempt.questions.map((q,i)=><button key={q.questionId} type="button" disabled={busy} onClick={()=>setIndex(i)} aria-current={index===i?"step":undefined} className={`rounded-lg p-2 text-sm ${index===i?"bg-blue-700 text-white":attempt.answers.some(a=>a.questionId===q.questionId&&a.selectedOptionIndex!==null)?"bg-emerald-100":"bg-slate-100"}`}>{i+1}</button>)}</div>
      <div className="flex flex-wrap gap-3"><button className={button} disabled={busy||index===0} onClick={()=>setIndex(i=>i-1)}>Previous</button><button className={button} disabled={busy||index===29} onClick={()=>setIndex(i=>i+1)}>Next</button><button className={button} disabled={busy||!online||remaining===0} onClick={()=>setConfirm(true)}>Finish assessment</button><button disabled={busy||!online} onClick={()=>void refreshAttempt()} className="text-sm font-semibold text-blue-700">Refresh official attempt</button></div>
      {confirm && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4"><p>Submit {answered} saved answers? Unanswered questions may receive zero marks. This attempt cannot be restarted.</p><div className="mt-3 flex gap-3"><button className={button} disabled={busy||!online} onClick={()=>void mutate(attempt,true)}>Confirm submission</button><button onClick={()=>setConfirm(false)}>Cancel</button></div></div>}</> : <><h2 className="text-xl font-bold">Official assessment result</h2><p className="text-sm text-blue-700">{validPlan(attempt.planCode) ? `${plans[attempt.planCode].days}-day internship` : "Verified internship"}</p><p className="text-sm">{attempt.status === "expired" ? "Time expired" : "Submitted"}</p><p className="text-3xl font-bold">{attempt.obtainedMarks === null ? "Pending" : `${attempt.obtainedMarks}/${attempt.totalMarks}`}</p><p className="text-sm text-slate-600">Completed · No passing criteria</p><div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[["Correct",attempt.correctAnswers],["Incorrect",attempt.incorrectAnswers],["Unanswered",attempt.unansweredQuestions],["Score",attempt.percentage == null ? null : `${attempt.percentage}%`],["Accuracy",attempt.accuracy == null ? null : `${attempt.accuracy}%`],["Time taken",attempt.timeTakenSeconds == null ? null : `${Math.floor(attempt.timeTakenSeconds/60)}m ${attempt.timeTakenSeconds%60}s`]].map(([label,value])=><div key={label} className="rounded-xl border border-slate-200 p-4"><p className="text-sm text-slate-500">{label}</p><p className="mt-1 text-xl font-bold">{value ?? "—"}</p></div>)}</div><button className={button} onClick={()=>{setAttempt(null);void load();}}>Return to assessments</button></>}
    </section> : <section className="space-y-4"><div className="flex items-center justify-between"><h2 className="text-xl font-bold">Your Saturday calendar</h2><button disabled={loading||busy} onClick={()=>void load()} className="flex items-center gap-2 text-sm font-semibold text-blue-700"><RefreshCw size={16}/> Refresh</button></div>{loading?<p role="status">Loading official schedule…</p>:!rows.length&&!error?<p className="rounded-xl border p-5">No published assessments are available for your enrollment.</p>:rows.map(row=><article key={row.id} className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-xs font-bold uppercase text-blue-700">Week {row.weekNumber} · {row.domain}</p><h3 className="mt-2 text-lg font-bold">{row.title}</h3><p className="mt-3 flex items-center gap-2 text-sm text-slate-600"><CalendarDays size={16}/> {date(row.startAt)} – {date(row.dueAt)} IST</p><p className="mt-2 text-xs text-slate-500">Eligible durations: {row.eligiblePlanCodes.filter(validPlan).map(code => `${plans[code].days} days`).join(" · ")}</p><p className="mt-2 text-sm text-slate-600">{row.calendarStatus ?? row.attemptStatus ?? row.availability}</p><button className={`${button} mt-4`} disabled={busy||loading||!fresh||!online||(!row.attemptId&&(!row.canStart||clock<Date.parse(row.startAt)||clock+900000>Date.parse(row.dueAt)))} onClick={()=>void open(row)}>{row.attemptId?(row.attemptStatus==="in-progress"?"Resume attempt":"View result"):row.canStart?"Start assessment":"Unavailable"}</button></article>)}</section>}
    <footer className="flex gap-2 rounded-xl bg-blue-50 p-4 text-sm text-blue-900"><ShieldCheck className="shrink-0" size={20}/> Access, schedule, attempt ownership and marks are determined by the server. Weekly assessments do not change your initial selection assessment.</footer>
  </main>;
}
