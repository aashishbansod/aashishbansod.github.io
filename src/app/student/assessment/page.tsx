"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarDays, Clock3, ShieldCheck, RefreshCw, GraduationCap } from "lucide-react";

type Progress = { scheduledAssessments: number; publishedAssessments: number; completedAssessments: number; missedAssessments: number; completionPercentage: number; pendingReview: number; releasedAnswerKeys: number };
type Row = { calendarStatus?: string; answerKeyAvailable?: boolean; id: string; title: string; domain: string; weekNumber: number; startAt: string; dueAt: string; canStart: boolean; attemptId: string | null; attemptStatus: string | null; availability: string; eligiblePlanCodes: string[]; questionCount: number; durationMinutes: number; maxAttempts: number };
type Question = { questionId: string; question: string; options: string[] };
type Attempt = { answerKeyAvailable?: boolean; planCode: string; requiresFinalization?: boolean; attemptId: string; assessmentId: string; status: string; expiresAt: string; serverTime: string; questions: Question[]; answers: { questionId: string; selectedOptionIndex: number | null }[]; totalMarks: number };
const plans = { ONE_MONTH: { days: 30, price: 499, weeks: 4 }, THREE_MONTHS: { days: 90, price: 999, weeks: 12 }, SIX_MONTHS: { days: 180, price: 1699, weeks: 25 } } as const;
const validPlan = (v: unknown): v is keyof typeof plans => typeof v === "string" && Object.prototype.hasOwnProperty.call(plans, v);
const base = "/api/student/assessment";
const button = "rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40";
const date = (v: string) => Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";
const validId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{24}$/i.test(v);
const validAttempt = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
async function request(path: string, body?: object) {
  const response = await fetch(path, { method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000), headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const payload = await response.json();
  if (!payload || typeof payload !== "object") throw new Error("Invalid assessment response.");
  if (!response.ok || payload.success !== true || !payload.data || typeof payload.data !== "object") throw new Error(typeof payload.message === "string" ? payload.message : "Assessment request failed.");
  if (payload.data.scope !== "weekly") throw new Error("Invalid assessment scope.");
  return payload.data;
}
function validateAttempt(a: Attempt, id: string) {
  if (!a || !validPlan(a.planCode) || a.totalMarks !== 30 || !validAttempt(a.attemptId) || a.assessmentId !== id || !["in-progress", "submitted", "expired"].includes(a.status) || !Number.isFinite(Date.parse(a.expiresAt)) || !Number.isFinite(Date.parse(a.serverTime)) || !Array.isArray(a.answers)) throw new Error("Invalid official attempt. Refresh or contact support.");
  if (a.answers.length > 30 || new Set(a.answers.map(x => x.questionId)).size !== a.answers.length || a.answers.some(x => !x || typeof x.questionId !== "string" || (x.selectedOptionIndex !== null && (!Number.isInteger(x.selectedOptionIndex) || x.selectedOptionIndex < 0 || x.selectedOptionIndex > 3)))) throw new Error("Invalid saved answers.");
  if (a.status === "in-progress" && !a.requiresFinalization && (!Array.isArray(a.questions) || a.questions.length !== 30 || new Set(a.questions.map(q => q.questionId)).size !== 30 || a.questions.some(q => !q.questionId || typeof q.question !== "string" || !q.question || !Array.isArray(q.options) || q.options.length !== 4 || q.options.some(o => typeof o !== "string" || !o.trim())))) throw new Error("Invalid question snapshot.");
  if (a.status === "in-progress" && !a.requiresFinalization && a.answers.some(answer => !a.questions.some(q => q.questionId === answer.questionId))) throw new Error("Saved answers do not match the question snapshot.");
  return a;
}
export default function WeeklyAssessmentsPage() {
  const [verifiedAt, setVerifiedAt] = useState(0);
  const scheduleClock = useRef({ server: 0, monotonic: 0 });
  const [uncertain, setUncertain] = useState(false);
  const [clock, setClock] = useState(0);
  const loadingRef = useRef(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [keyData, setKeyData] = useState<{releasedAt: string; questions: (Question & {selectedOptionIndex: number | null; correctOptionIndex: number; explanation?: string})[]} | null>(null);
  const [review, setReview] = useState<string[]>([]);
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
      if (data.scope !== "weekly" || !Array.isArray(data.assessments) || data.assessments.length > 25 || data.total !== data.assessments.length) throw new Error("Weekly assessment service unavailable.");
      const list = data.assessments as Row[];
      if (list.some(r => !r || (r.id !== "" && !validId(r.id)) || (r.canStart && !validId(r.id)) || typeof r.title !== "string" || typeof r.domain !== "string" || !r.domain || r.questionCount !== 30 || r.durationMinutes !== 15 || !Number.isInteger(r.weekNumber) || r.weekNumber < 1 || r.weekNumber > 25 || typeof r.canStart !== "boolean" || !Number.isFinite(Date.parse(r.startAt)) || !Number.isFinite(Date.parse(r.dueAt)) || (r.attemptId !== null && !validAttempt(r.attemptId)))) throw new Error("Assessment schedule failed validation.");
      if (new Set(list.map(r => r.weekNumber)).size !== list.length) throw new Error("Duplicate assessment weeks.");
      const server = Date.parse(data.serverTime);
      if (!Number.isFinite(server) || ![4, 12, 25].includes(list.length) || list.some((r, i) => r.weekNumber !== i + 1 || Date.parse(r.dueAt) <= Date.parse(r.startAt) || r.domain !== list[0].domain)) throw new Error("Invalid enrollment schedule.");
      scheduleClock.current = { server, monotonic: performance.now() };
      setVerifiedAt(server); setClock(server);
      setRows([...list].sort((a,b) => a.weekNumber - b.weekNumber));
      const p = data.progress;
      if (p && p.scheduledAssessments === list.length && p.completedAssessments <= list.length && p.publishedAssessments <= list.length && [p.scheduledAssessments,p.publishedAssessments,p.completedAssessments,p.missedAssessments,p.completionPercentage,p.pendingReview,p.releasedAnswerKeys].every(v => typeof v === "number" && Number.isFinite(v) && v >= 0) && p.completionPercentage <= 100) setProgress(p); else throw new Error("Invalid assessment progress.");
    } catch (e) { setVerifiedAt(0); setRows([]); setProgress(null); setError(e instanceof Error ? e.message : "Unable to load assessments."); } finally { loadingRef.current = false; setLoading(false); }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  useEffect(() => { const update = () => setOnline(navigator.onLine); update(); window.addEventListener("online", update); window.addEventListener("offline", update); return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); }; }, []);
  useEffect(() => { if (attempt) return; const refresh = () => { if (document.visibilityState === "visible" && navigator.onLine) void load(); }; const timer = window.setInterval(refresh, 60000); window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh); return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); }; }, [attempt, load]);
  useEffect(() => { const timer = window.setInterval(() => setClock(scheduleClock.current.server + Math.max(0, performance.now() - scheduleClock.current.monotonic)), 1000); return () => window.clearInterval(timer); }, []);
  const elapsedSinceVerification = verifiedAt > 0 ? Math.max(0, clock - verifiedAt) : -1;
  const fresh = verifiedAt > 0 && elapsedSinceVerification >= 0 && elapsedSinceVerification < 90000;
  const apply = useCallback((raw: Attempt, id: string) => { const a = validateAttempt(raw, id); deadline.current = performance.now() + Math.max(0, Math.min(900000, Date.parse(a.expiresAt) - Date.parse(a.serverTime))); setRemaining(Math.ceil(Math.max(0, deadline.current - performance.now()) / 1000)); setAttempt(a); setUncertain(false); }, []);
  const open = async (row: Row) => {
    if (lock.current || loadingRef.current || !fresh || !online || (!row.attemptId && (!row.canStart || clock < Date.parse(row.startAt) || clock >= Date.parse(row.dueAt)))) return;
    if (!row.attemptId && !window.confirm("Start your single 15-minute attempt? The timer cannot be paused.")) return;
    lock.current = true; setBusy(true); setError("");
    try { const data = row.attemptId ? await request(`${base}?scope=weekly&attemptId=${encodeURIComponent(row.attemptId)}`) : await request(`${base}?scope=weekly`, { action: "start", assessmentId: row.id }); apply(data.attempt, row.id); setKeyData(null); setReview([]); setIndex(0); if (data.attempt.status === "in-progress") { try { await document.documentElement.requestFullscreen?.(); } catch {} } setConfirm(false); } catch (e) { setError(e instanceof Error ? e.message : "Unable to open attempt."); } finally { lock.current = false; setBusy(false); }
  };
  const mutate = useCallback(async (a: Attempt, submit: boolean, answer?: { questionId: string; selectedOptionIndex: number | null }) => {
    if (lock.current || !navigator.onLine || (uncertain && !submit) || a.status !== "in-progress" || (!submit && performance.now() >= deadline.current)) return;
    lock.current = true; setBusy(true); setError("");
    try { const data = await request(`${base}?scope=weekly`, submit && performance.now() >= deadline.current ? { action: "expire", attemptId: a.attemptId } : { action: submit ? "submit" : "save", attemptId: a.attemptId, answers: answer ? [answer] : [] }); apply(data.attempt, a.assessmentId); setConfirm(false); } catch (e) { setUncertain(true); setError(e instanceof Error ? e.message : "Request not confirmed. Refresh official attempt before continuing."); } finally { lock.current = false; setBusy(false); }
  }, [apply, uncertain]);
  useEffect(() => {
    if (!attempt || attempt.status !== "in-progress") return;
    const tick = () => { const left = Math.max(0, Math.ceil((deadline.current - performance.now()) / 1000)); setRemaining(left); if (!left && navigator.onLine && !lock.current && Date.now() >= retryAt.current) { retryAt.current = Date.now() + 10000; void mutate(attempt, true); } };
    tick(); const timer = window.setInterval(tick, 500); return () => window.clearInterval(timer);
  }, [attempt, mutate]);
  const refreshAttempt = async () => { if (!attempt || lock.current) return; setKeyData(null); lock.current = true; setBusy(true); setError(""); try { const data = await request(`${base}?scope=weekly&attemptId=${encodeURIComponent(attempt.attemptId)}`); apply(data.attempt, attempt.assessmentId); } catch (e) { setError(e instanceof Error ? e.message : "Refresh failed."); } finally { lock.current = false; setBusy(false); } };
  const loadAnswerKey = async () => {
    if (!attempt || attempt.status === "in-progress" || !attempt.answerKeyAvailable || lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const data = await request(`${base}?scope=weekly&view=answer-key&attemptId=${encodeURIComponent(attempt.attemptId)}`);
      const key = data.answerKey;
      if (!key || key.attemptId !== attempt.attemptId || !Number.isFinite(Date.parse(key.releasedAt)) || !Array.isArray(key.questions) || key.questions.length !== 30 || new Set(key.questions.map((q: Question) => q.questionId)).size !== 30 || key.questions.some((q: Question & {correctOptionIndex: number; selectedOptionIndex: number | null}) => !q || typeof q.question !== "string" || !Array.isArray(q.options) || q.options.length !== 4 || q.options.some(o => typeof o !== "string") || !Number.isInteger(q.correctOptionIndex) || q.correctOptionIndex < 0 || q.correctOptionIndex > 3 || (q.selectedOptionIndex !== null && (!Number.isInteger(q.selectedOptionIndex) || q.selectedOptionIndex < 0 || q.selectedOptionIndex > 3)))) throw new Error("Invalid approved answer key.");
      setKeyData(key);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load answer key."); } finally { lock.current = false; setBusy(false); }
  };
  useEffect(() => {
    if (!attempt || attempt.status === "in-progress") return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, [attempt]);
  const question = attempt?.questions?.[index];
  const answered = attempt?.answers.filter(a => a.selectedOptionIndex !== null).length ?? 0;
  const activePlan = Object.values(plans).find(p => p.weeks === progress?.scheduledAssessments);
  useEffect(() => {
    if (attempt?.status !== "in-progress") return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [attempt?.status]);
  return <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 sm:p-8">
    <header className="rounded-3xl border border-blue-100 bg-gradient-to-br from-white to-blue-50 p-6 text-slate-900 sm:p-8"><div className="flex items-center gap-2 text-sm text-blue-700"><GraduationCap size={20}/> Training & Evaluation</div><h1 className="mt-3 text-3xl font-bold">Weekly assessments</h1><p className="mt-2 text-sm text-slate-600">Your learning journey · Weekly unlocks from your internship start date</p><Link onClick={event => { if (attempt?.status === "in-progress" && !window.confirm("Your examination timer will continue. Leave this page?")) event.preventDefault(); }} href="/student/dashboard" className="mt-4 inline-block text-sm text-blue-700 underline">Back to dashboard</Link></header>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{[["Questions", "30 MCQs"], ["Duration", "15 minutes"], ["Attempts", "1 per assessment"]].map(([label,value]) => <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-bold">{value}</p></div>)}</div>
    {!attempt && activePlan && <section className="rounded-2xl border border-blue-100 bg-blue-50 p-5"><p className="text-xs font-semibold uppercase text-blue-700">Your verified internship plan</p><h2 className="mt-2 text-xl font-bold">{activePlan.days} days · ₹{activePlan.price.toLocaleString("en-IN")}</h2><p className="mt-1 text-sm text-slate-600">{activePlan.weeks} scheduled weekly assessments</p></section>}
    {!attempt && progress && <section className="rounded-2xl border border-blue-100 bg-white p-5"><h2 className="text-lg font-bold">Weekly assessment progress</h2><div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">{[["Scheduled",progress.scheduledAssessments],["Awaiting review",progress.pendingReview],["Completed",progress.completedAssessments],["Answer keys released",progress.releasedAnswerKeys]].map(([label,value])=><div key={label} className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></div>)}</div><div className="mt-5 flex justify-between text-sm"><span>Completion</span><strong>{progress.completionPercentage}%</strong></div><progress className="mt-2 h-3 w-full accent-blue-700" max={100} value={progress.completionPercentage}/><p className="mt-3 text-sm text-slate-600">Assessments unlock according to your verified enrollment schedule. Answer keys are available after Student Admin review.</p></section>}
    {!online && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-900">Offline. Reconnect to save answers. Your official timer continues.</p>}
    {uncertain && attempt?.status === "in-progress" && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-900">The last save was not confirmed. Refresh the official attempt before changing answers or submitting.</p>}
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}
    {attempt ? <section className="space-y-5 rounded-3xl border border-blue-100 bg-white p-5 shadow-sm sm:p-8">
      {attempt.status === "in-progress" ? <><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">Question {index+1} of 30</h2><span className="flex items-center gap-2 font-mono font-bold text-blue-700"><Clock3 size={18}/>{Math.floor(remaining/60)}:{String(remaining%60).padStart(2,"0")}</span><span className="text-sm">{answered}/30 saved</span></div>
      {question && <><h3 className="whitespace-pre-wrap text-lg font-semibold">{question.question}</h3><div className="grid gap-3">{question.options.map((option,i) => <button key={i} type="button" disabled={busy || uncertain || !online || remaining===0} aria-pressed={attempt.answers.some(a=>a.questionId===question.questionId && a.selectedOptionIndex===i)} onClick={()=>void mutate(attempt,false,{questionId:question.questionId,selectedOptionIndex:i})} className={`rounded-xl border p-4 text-left disabled:opacity-50 ${attempt.answers.some(a=>a.questionId===question.questionId && a.selectedOptionIndex===i)?"border-blue-600 bg-blue-50":"border-slate-200"}`}>{String.fromCharCode(65+i)}. {option}</button>)}</div><button type="button" className="text-sm font-semibold text-blue-700 disabled:opacity-40" disabled={busy || uncertain || !online || remaining===0 || !attempt.answers.some(a=>a.questionId===question.questionId && a.selectedOptionIndex!==null)} onClick={()=>void mutate(attempt,false,{questionId:question.questionId,selectedOptionIndex:null})}>Clear answer</button></>}
      <div className="flex flex-wrap gap-3"><button className="rounded-xl border px-3 py-2 text-sm" onClick={()=>question && setReview(v=>v.includes(question.questionId)?v.filter(x=>x!==question.questionId):[...v,question.questionId])}>{question && review.includes(question.questionId)?"Remove review flag":"Mark for review"}</button><button className="rounded-xl border px-3 py-2 text-sm" onClick={()=>{void document.documentElement.requestFullscreen?.().catch(()=>{});}}>Enter fullscreen</button></div><div className="grid grid-cols-6 gap-2 sm:grid-cols-10">{(attempt.questions ?? []).map((q,i)=><button key={q.questionId} type="button" disabled={busy} onClick={()=>setIndex(i)} aria-current={index===i?"step":undefined} className={`rounded-lg p-2 text-sm ${index===i?"bg-blue-700 text-white":attempt.answers.some(a=>a.questionId===q.questionId&&a.selectedOptionIndex!==null)?"bg-emerald-100":review.includes(q.questionId)?"bg-amber-100":"bg-slate-100"}`}>{i+1}</button>)}</div>
      <div className="flex flex-wrap gap-3"><button className={button} disabled={busy||index===0} onClick={()=>setIndex(i=>i-1)}>Previous</button><button className={button} disabled={busy||index===29} onClick={()=>setIndex(i=>i+1)}>Next</button><button className={button} disabled={busy||uncertain||!online||remaining===0} onClick={()=>setConfirm(true)}>Finish assessment</button><button disabled={busy||!online} onClick={()=>void refreshAttempt()} className="text-sm font-semibold text-blue-700">Refresh official attempt</button></div>
      {confirm && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4"><p>Submit {answered} saved answers? This attempt cannot be restarted.</p><div className="mt-3 flex gap-3"><button className={button} disabled={busy||uncertain||!online} onClick={()=>void mutate(attempt,true)}>Confirm submission</button><button onClick={()=>setConfirm(false)}>Cancel</button></div></div>}</> : <><div className="rounded-2xl bg-blue-50 p-6"><ShieldCheck size={32} className="text-blue-700"/><h2 className="mt-3 text-2xl font-bold">{attempt.answerKeyAvailable ? "Your approved answer key" : "Assessment submitted"}</h2><p className="mt-2 text-sm text-slate-600">{attempt.answerKeyAvailable ? "Review your responses and the correct answers." : "Your saved responses are awaiting Student Admin review. Your answer key will appear here after approval."}</p></div><div className="flex flex-wrap gap-3"><button className={button} disabled={busy||!online} onClick={()=>void refreshAttempt()}>Check review status</button>{attempt.answerKeyAvailable && <button className={button} disabled={busy||!online} onClick={()=>void loadAnswerKey()}>View approved answer key</button>}<button className="rounded-xl border px-4 py-3 text-sm font-semibold" onClick={()=>{setAttempt(null);setKeyData(null);void load();}}>Return to assessments</button></div>{keyData && <section className="space-y-4"><p className="text-sm text-slate-500">Released {date(keyData.releasedAt)} IST</p>{keyData.questions.map((q,i)=><article key={q.questionId} className="rounded-2xl border border-slate-200 p-5"><p className="text-xs font-semibold text-blue-700">Question {i+1} · {q.selectedOptionIndex === null ? "Unanswered" : q.selectedOptionIndex === q.correctOptionIndex ? "Correct" : "Incorrect"}</p><h3 className="mt-2 font-semibold whitespace-pre-wrap">{q.question}</h3><div className="mt-3 grid gap-2">{q.options.map((o,k)=><div key={k} className={`rounded-xl border p-3 text-sm ${k===q.correctOptionIndex?"border-emerald-300 bg-emerald-50":k===q.selectedOptionIndex?"border-rose-300 bg-rose-50":"border-slate-200"}`}>{String.fromCharCode(65+k)}. {o}{k===q.correctOptionIndex?" · Correct answer":""}{k===q.selectedOptionIndex?" · Your answer":""}</div>)}</div>{q.explanation && <p className="mt-3 text-sm text-slate-600">{q.explanation}</p>}</article>)}</section>}</>}
    </section> : <section className="space-y-4"><div className="flex items-center justify-between"><h2 className="text-xl font-bold">Your weekly learning calendar</h2><button disabled={loading||busy} onClick={()=>void load()} className="flex items-center gap-2 text-sm font-semibold text-blue-700"><RefreshCw size={16}/> Refresh</button></div>{loading?<p role="status">Loading official schedule…</p>:!rows.length&&!error?<p className="rounded-xl border p-5">No published assessments are available for your enrollment.</p>:rows.map(row=><article key={row.weekNumber} className="rounded-3xl border border-blue-100 bg-white p-6 shadow-sm"><p className="text-xs font-bold uppercase text-blue-700">Week {row.weekNumber} · {row.domain}</p><h3 className="mt-2 text-lg font-bold">{row.title}</h3><p className="mt-3 flex items-center gap-2 text-sm text-slate-600"><CalendarDays size={16}/> {date(row.startAt)} – {date(row.dueAt)} IST</p><p className="mt-2 text-xs text-slate-500">Schedule: Week {row.weekNumber} · Server-controlled access</p><p className="mt-2 text-sm text-slate-600">{row.calendarStatus === "awaiting-publication" ? "Awaiting Assessment Publication" : row.attemptId && row.attemptStatus !== "in-progress" ? (row.answerKeyAvailable ? "Answer key released" : "Submitted — Awaiting Admin Review") : row.calendarStatus === "locked" ? `Locked · ${Math.max(0, Math.ceil((Date.parse(row.startAt)-clock)/86400000))} days until unlock` : row.calendarStatus ?? row.attemptStatus ?? row.availability}</p><button className={`${button} mt-4`} disabled={busy||loading||!fresh||!online||(!row.attemptId&&(!row.canStart||clock<Date.parse(row.startAt)||clock>=Date.parse(row.dueAt)))} onClick={()=>void open(row)}>{row.attemptId?(row.attemptStatus==="in-progress"?"Resume attempt":"View submission"):row.canStart?"Start assessment":"Unavailable"}</button></article>)}</section>}
    <footer className="flex gap-2 rounded-xl bg-blue-50 p-4 text-sm text-blue-900"><ShieldCheck className="shrink-0" size={20}/> Access, schedule, attempt ownership and evaluation are determined by the server. Weekly assessments do not change your initial selection assessment.</footer>
  </main>;
}
