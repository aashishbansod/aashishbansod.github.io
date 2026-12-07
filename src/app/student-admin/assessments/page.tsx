"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, Plus, RefreshCw, ShieldCheck, X } from "lucide-react";

const API = "/api/student-admin/assessments";
const LIMIT = 12;
const PLANS = [{ code: "ONE_MONTH", label: "1 Month", weeks: 5 }, { code: "THREE_MONTHS", label: "3 Months", weeks: 13 }, { code: "SIX_MONTHS", label: "6 Months", weeks: 26 }] as const;
type PlanCode = typeof PLANS[number]["code"];
type Domain = { name: string; key: string; eligiblePlanCodes: PlanCode[] };
type Question = { questionId?: string; marks?: number; explanation?: string; question: string; options: string[]; correctOptionIndex: number; topic: string; difficulty: string };
type Row = { version: number; domainKey: string; topics: string[]; description?: string; instructions?: string; id: string; title: string; domain: string; module: string; weekNumber: number; eligiblePlanCodes: PlanCode[]; status: string; availability: string; assessmentType: string; startAt: string; dueAt: string; questionCount: number; passingMarks: number; totalMarks: number; questions?: Question[]; assessmentCode: string };
type ResultRow = { attemptId: string; studentId: string; status: string; obtainedMarks?: number; totalMarks: number; percentage?: number; passed?: boolean; submittedAt?: string };
type Results = { assessment: { id: string; title: string }; records: ResultRow[]; page: number; total: number; totalPages: number };
type Directory = { assessments: Row[]; domains: Domain[]; total: number; totalPages: number; statistics: Record<string, number>; viewer: { mainAdminApproved: boolean }; permissions: { internships: boolean; manageInternshipAssessments: boolean }; configuration: { questionCount: number; durationMinutes: number; maxAttempts: number; plans?: { code: string; maximumWeekNumber: number }[] } };
type Draft = { id?: string; version?: number; description?: string; instructions?: string; title: string; domain: string; module: string; week: number; plans: PlanCode[]; topics: string; start: string; end: string; passing: number; questions: Question[] };
const field = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50";
const button = "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold disabled:opacity-40";
const primary = `${button} border-blue-600 bg-blue-600 text-white hover:bg-blue-700`;
const blank = (): Draft => ({ title: "", domain: "", module: "", week: 1, plans: [], topics: "", start: "", end: "", passing: 12, questions: Array.from({ length: 30 }, () => ({ question: "", options: ["", "", "", ""], correctOptionIndex: -1, topic: "", difficulty: "medium" })) });
const normalize = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const date = (s: string) => { const d = new Date(s); return Number.isFinite(d.getTime()) ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—"; };
const localIST = (s: string) => new Date(new Date(s).getTime() + 19800000).toISOString().slice(0,16);
const totalMarks = (d: Draft) => d.questions.reduce((sum,q) => sum + (q.marks ?? 1),0);
const india = (s: string) => new Date(`${s}:00+05:30`);
const complete = (q: Question) => q.question.trim().length >= 5 && q.options.length === 4 && q.options.every(o => o.trim()) && new Set(q.options.map(normalize)).size === 4 && Number.isInteger(q.correctOptionIndex) && q.correctOptionIndex >= 0 && q.correctOptionIndex < 4;
class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
async function request<T>(url: string, signal: AbortSignal, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const response = await fetch(url, { method, credentials: "same-origin", cache: "no-store", signal, headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true || !payload.data) throw new ApiError(typeof payload?.message === "string" ? payload.message : "Assessment request failed.", response.status);
  return payload.data as T;
}
function authorized(data: Directory | null) { return data?.viewer?.mainAdminApproved === true && data.permissions?.internships === true && data.permissions?.manageInternshipAssessments === true; }
function weekLimit(data: Directory | null, code: PlanCode) { const limit = data?.configuration?.plans?.find(p => p.code === code)?.maximumWeekNumber; return Number.isInteger(limit) && Number(limit) > 0 ? Number(limit) : PLANS.find(p => p.code === code)!.weeks; }
function validate(d: Draft, data: Directory, publish: boolean) {
  const domain = data.domains.find(x => x.key === d.domain);
  if (!domain || !d.plans.length || !d.plans.every(p => domain.eligiblePlanCodes.includes(p) && d.week <= weekLimit(data, p)) || !Number.isInteger(d.week) || d.week < 1) return "Select an active domain, eligible plans and valid learning week.";
  if (d.title.trim().length < 4 || d.title.trim().length > 180 || d.module.trim().length < 2 || d.module.trim().length > 160) return "Enter a valid title and module.";
  const topics = d.topics.split(/[,\n]/).map(t => t.trim()).filter(Boolean);
  if (!topics.length || topics.length > 40 || topics.some(t => t.length < 2 || t.length > 160) || new Set(topics.map(normalize)).size !== topics.length) return "Enter 1–40 unique topics, each 2–160 characters.";
  if (!Number.isInteger(d.passing) || d.passing < 1 || d.passing > totalMarks(d)) return "Passing marks must be within the total marks.";
  const start = india(d.start), end = india(d.end);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "long" }).format(start) !== "Saturday" || d.start.slice(0, 10) !== d.end.slice(0, 10) || +end - +start < 900000 || +end <= Date.now() || (publish && +start <= Date.now())) return "Choose a valid Saturday IST window of at least 15 minutes; publication requires a future start.";
  if (d.questions.length !== 30) return "Exactly 30 questions are required.";
  const bad = d.questions.findIndex(q => !complete(q) || !Number.isInteger(q.marks ?? 1) || (q.marks ?? 1) < 1 || (q.marks ?? 1) > 100);
  if (bad >= 0) return `Complete question ${bad + 1} with four unique options and a correct answer.`;
  if (new Set(d.questions.map(q => normalize(q.question))).size !== 30) return "Duplicate questions are not allowed.";
  return "";
}
export default function StudentAdminAssessmentsPage() {
  const [data, setData] = useState<Directory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [plan, setPlan] = useState("all");
  const [domain, setDomain] = useState("all");
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<Row | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const resultsRef = useRef<AbortController | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const listRef = useRef<AbortController | null>(null);
  const detailRef = useRef<AbortController | null>(null);
  const mutationRef = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const access = authorized(data);
  const policy = data?.configuration?.questionCount === 30 && data.configuration.durationMinutes === 15 && data.configuration.maxAttempts === 1;
  const clear = useCallback(() => { setData(null); setDraft(null); setDetail(null); setResults(null); resultsRef.current?.abort(); detailRef.current?.abort(); mutationRef.current?.abort(); resultsRef.current?.abort(); }, []);
  const load = useCallback(async () => {
    listRef.current?.abort(); const controller = new AbortController(); listRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(LIMIT), search: query, status, planCode: plan, domain });
      const result = await request<Directory>(`${API}?${params}`, controller.signal);
      if (listRef.current !== controller || controller.signal.aborted) return;
      if (!authorized(result) || !Array.isArray(result.assessments) || !Array.isArray(result.domains)) throw new ApiError("Main Admin approval and assessment permissions are required.", 403);
      setData(result); if (page > result.totalPages) setPage(Math.max(1, result.totalPages));
    } catch (e) { if (listRef.current !== controller) return; clear(); setError(controller.signal.aborted ? "Request timed out. Please refresh." : e instanceof Error ? e.message : "Unable to load assessments."); }
    finally { window.clearTimeout(timeout); if (listRef.current === controller) setLoading(false); }
  }, [page, query, status, plan, domain, clear]);
  useEffect(() => { const t = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, 350); return () => window.clearTimeout(t); }, [search]);
  useEffect(() => { const updateNow = () => setNow(Date.now()); updateNow(); const interval = window.setInterval(updateNow, 30000); return () => window.clearInterval(interval); }, []);
  useEffect(() => { const t = window.setTimeout(() => void load(), 0); const interval = window.setInterval(() => { if (!lock.current && document.visibilityState === "visible") void load(); }, 30000); return () => { window.clearTimeout(t); window.clearInterval(interval); const c = listRef.current; listRef.current = null; c?.abort(); }; }, [load]);
  useEffect(() => () => { detailRef.current?.abort(); mutationRef.current?.abort(); resultsRef.current?.abort(); }, []);
  function update(patch: Partial<Draft>) { setDraft(old => old ? { ...old, ...patch } : old); }
  function question(patch: Partial<Question>) { setDraft(old => old ? { ...old, questions: old.questions.map((q, i) => i === index ? { ...q, ...patch } : q) } : old); }
  async function inspect(row: Row, edit = false) {
    if (!access || lock.current) return; if (edit && draft && !window.confirm("Discard unsaved changes?")) return; detailRef.current?.abort(); const c = new AbortController(); detailRef.current = c; setDetail(row); setDetailLoading(true); const timer = window.setTimeout(() => c.abort(), 25000);
    try { const result = await request<{ assessment: Row }>(`${API}/${encodeURIComponent(row.id)}${edit ? "?includeAnswerKey=true" : ""}`, c.signal); if (detailRef.current !== c || c.signal.aborted) return;
      const r = result.assessment; setDetail(r);
      if (edit) {
        if (r.status !== "draft" || r.assessmentType !== "mcq" || !Number.isSafeInteger(r.version) || r.questions?.length !== 30 || !r.questions.every(complete)) throw new Error("Draft or answer key unavailable for editing.");
        setDraft({ id:r.id, version:r.version, title:r.title, domain:r.domainKey, module:r.module, week:r.weekNumber, plans:r.eligiblePlanCodes, topics:r.topics.join(", "), start:localIST(r.startAt), end:localIST(r.dueAt), passing:r.passingMarks, questions:r.questions, description:r.description, instructions:r.instructions }); setIndex(0); setDetail(null);
      } }
    catch (e) { if (detailRef.current !== c) return; if (e instanceof ApiError && [401, 403].includes(e.status)) clear(); setError(e instanceof Error ? e.message : "Unable to load details."); }
    finally { window.clearTimeout(timer); if (detailRef.current === c) setDetailLoading(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!draft || !data || !access || !policy || lock.current || loading) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const publish = submitter?.value === "published";
    const problem = validate(draft, data, publish); if (problem) { setError(problem); return; }
    if (publish && !window.confirm("Create and publish this Saturday assessment for eligible plans?")) return;
    lock.current = true; setSaving(true); setError(""); setNotice(""); const c = new AbortController(); mutationRef.current = c; const timer = window.setTimeout(() => c.abort(), 30000);
    try {
      const content = { title: draft.title.trim(), domain: data.domains.find(d => d.key === draft.domain)!.name, module: draft.module.trim(), weekNumber: draft.week, eligiblePlanCodes: draft.plans, topics: draft.topics.split(/[,\n]/).map(t => t.trim()).filter(Boolean), passingMarks: draft.passing, startAt: india(draft.start).toISOString(), dueAt: india(draft.end).toISOString(), questions: draft.questions.map(q => ({ questionId:q.questionId, question:q.question.trim(), options:q.options.map(o=>o.trim()), correctOptionIndex:q.correctOptionIndex, topic:q.topic.trim(), difficulty:q.difficulty, marks:q.marks ?? 1, explanation:q.explanation ?? "" })) };
      const result = await request<{ assessment: Row }>(draft.id ? `${API}/${encodeURIComponent(draft.id)}` : API, c.signal, draft.id ? { ...content, action:"edit", version:draft.version } : { ...content, assessmentType:"mcq", status:publish?"published":"draft" }, draft.id ? "PATCH" : "POST");
      if (!result.assessment?.id || result.assessment.status !== (publish ? "published" : "draft")) throw new Error("Save confirmation unavailable. Refresh before retrying.");
      setDraft(null); setNotice(publish ? "Assessment published." : "Draft saved successfully."); await load();
    } catch (e) { if (e instanceof ApiError && [401, 403].includes(e.status)) clear(); setError(c.signal.aborted ? "Save outcome uncertain. Refresh the directory before retrying." : e instanceof Error ? e.message : "Unable to save assessment."); }
    finally { window.clearTimeout(timer); lock.current = false; setSaving(false); }
  }
  async function transition(row: Row, action: "publish" | "lock" | "archive") {
    if (!access || lock.current || !Number.isSafeInteger(row.version) || row.assessmentType !== "mcq") return;
    if (!window.confirm(`${action.toUpperCase()} ${row.title}? This changes the assessment lifecycle.`)) return;
    lock.current = true; setSaving(true); setError(""); setNotice("");
    const c = new AbortController(); mutationRef.current = c; const timer = window.setTimeout(()=>c.abort(),30000);
    try {
      const result = await request<{assessment:Row}>(`${API}/${encodeURIComponent(row.id)}`,c.signal,{action,version:row.version},"PATCH");
      setDetail(result.assessment); setNotice("Assessment lifecycle updated."); await load();
    } catch(e) { if(e instanceof ApiError && [401,403].includes(e.status)) clear(); setError(c.signal.aborted ? "Outcome uncertain. Refresh before retrying." : e instanceof Error ? e.message : "Lifecycle update failed."); if(e instanceof ApiError && e.status===409) {setDetail(null); await load();} }
    finally {window.clearTimeout(timer); lock.current=false; setSaving(false);}
  }
  async function loadResults(row: {id:string}, page=1) {
    if(!access) return;
    resultsRef.current?.abort(); const c=new AbortController(); resultsRef.current=c; setResultsLoading(true); setResults(null); setError("");
    const timer=window.setTimeout(()=>c.abort(),25000);
    try {const result=await request<Results>(`${API}/results?${new URLSearchParams({assessmentId:row.id,page:String(page),limit:"25"})}`,c.signal); if(resultsRef.current===c && !c.signal.aborted) setResults(result);}
    catch(e){if(resultsRef.current!==c)return; if(e instanceof ApiError && [401,403].includes(e.status))clear();setError(e instanceof Error?e.message:"Results unavailable.");}
    finally{window.clearTimeout(timer);if(resultsRef.current===c)setResultsLoading(false);}
  }
  const selectedDomain = data?.domains.find(d => d.key === draft?.domain);
  const q = draft?.questions[index];
  return <main className="min-h-screen bg-slate-50 p-4 text-slate-900 md:p-8"><div className="mx-auto max-w-7xl space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">CyberNet · Student Operations</p><h1 className="mt-2 text-3xl font-bold">Weekly Assessments</h1><p className="mt-2 text-sm text-slate-600">Plan-based examinations for active internship cohorts.</p></div><div className="flex gap-2"><button className={button} disabled={loading || saving} onClick={() => void load()}><RefreshCw size={16}/> Refresh</button><button className={primary} disabled={!access || !policy || loading || saving || !data?.domains.length} onClick={() => { setDraft(blank()); setIndex(0); setError(""); }}><Plus size={16}/> New assessment</button></div></header>
    <div className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-wrap items-center gap-3"><ShieldCheck className="text-blue-600"/><div><strong>{access ? "Main Admin access verified" : "Main Admin authorization required"}</strong><p className="text-sm text-slate-500">Internships + manageInternshipAssessments · server-authorized access</p></div></div>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}{notice && <div role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[["Total", "total"], ["Drafts", "draft"], ["Published", "published"], ["Available", "available"]].map(([label,key]) => <div key={key} className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-3xl font-bold">{data?.statistics?.[key] ?? "—"}</p></div>)}</div>
    <div className="grid gap-3 sm:grid-cols-3">{PLANS.map(p => <div key={p.code} className="rounded-2xl border border-slate-200 bg-white p-4"><BookOpen size={19} className="text-blue-600"/><h2 className="mt-2 font-bold">{p.label}</h2><p className="text-sm text-slate-500">Up to {weekLimit(data,p.code)} learning weeks</p></div>)}</div>
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex flex-wrap gap-4 text-sm font-medium"><span className="flex gap-2"><ClipboardCheck size={18}/>30 MCQs</span><span className="flex gap-2"><CalendarClock size={18}/>Saturday · IST · 15 minutes</span><span className="flex gap-2"><CheckCircle2 size={18}/>One attempt · No negative marking</span></div><p className="mt-3 text-sm text-slate-500">Initial selection examinations are managed separately. Student eligibility, scoring and timers must be enforced by the student-side backend.</p></section>
    <section className="rounded-2xl border border-slate-200 bg-white p-4"><div className="grid gap-3 md:grid-cols-4"><input aria-label="Search assessments" className={field} maxLength={100} placeholder="Search assessments" value={search} onChange={e => setSearch(e.target.value)}/><select aria-label="Domain filter" className={field} value={domain} onChange={e => {setDomain(e.target.value);setPage(1);}}><option value="all">All domains</option>{data?.domains.map(d => <option key={d.key} value={d.name}>{d.name}</option>)}</select><select aria-label="Status filter" className={field} value={status} onChange={e => {setStatus(e.target.value);setPage(1);}}>{["all","draft","published","locked","archived"].map(s => <option key={s} value={s}>{s}</option>)}</select><select aria-label="Plan filter" className={field} value={plan} onChange={e => {setPlan(e.target.value);setPage(1);}}><option value="all">All plans</option>{PLANS.map(p => <option key={p.code} value={p.code}>{p.label}</option>)}</select></div>
    <div className="mt-5 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-slate-500"><tr>{["Assessment","Plans","Schedule (IST)","Status","Details"].map(t => <th key={t} className="p-3">{t}</th>)}</tr></thead><tbody>{access && data?.assessments.map(r => <tr key={r.id} className="border-b"><td className="p-3"><strong>{r.title}</strong><p className="text-xs text-slate-500">{r.domain} · Week {r.weekNumber} · {r.assessmentType}</p></td><td className="p-3">{r.eligiblePlanCodes.map(c => PLANS.find(p => p.code === c)?.label ?? c).join(", ") || "—"}</td><td className="p-3">{date(r.startAt)}<p className="text-xs text-slate-500">Closes {date(r.dueAt)}</p></td><td className="p-3"><span className="rounded-full bg-slate-100 px-3 py-1">{r.status}</span></td><td className="p-3"><button className={button} onClick={() => void inspect(r)}>View</button></td></tr>)}</tbody></table>{loading ? <p className="p-6 text-center">Loading assessments…</p> : !data?.assessments.length ? <p className="p-6 text-center text-slate-500">No assessments available.</p> : null}</div><div className="mt-4 flex items-center justify-between"><span className="text-sm">Page {page} of {data?.totalPages ?? 1} · {data?.total ?? 0} records</span><div className="flex gap-2"><button aria-label="Previous page" className={button} disabled={loading || page <= 1} onClick={() => setPage(p => p-1)}><ChevronLeft size={18}/></button><button aria-label="Next page" className={button} disabled={loading || page >= (data?.totalPages ?? 1)} onClick={() => setPage(p => p+1)}><ChevronRight size={18}/></button></div></div></section>
    {draft && access && q && <section className="rounded-2xl border border-slate-200 bg-white p-5" aria-label="Create assessment"><div className="flex justify-between"><h2 className="text-xl font-bold">{draft.id ? "Edit weekly assessment" : "Create weekly assessment"}</h2><button aria-label="Close editor" disabled={saving} className={button} onClick={() => {if(window.confirm("Discard this unsaved assessment?")) setDraft(null);}}><X size={18}/></button></div><form onSubmit={save} className="mt-5 space-y-5"><fieldset disabled={saving} className="space-y-5"><div className="grid gap-4 md:grid-cols-2"><label>Title<input className={field} value={draft.title} maxLength={180} onChange={e=>update({title:e.target.value})}/></label><label>Module<input className={field} value={draft.module} maxLength={160} onChange={e=>update({module:e.target.value})}/></label><label>Main Admin domain<select className={field} value={draft.domain} onChange={e=>update({domain:e.target.value,plans:[],week:1})}><option value="">Select domain</option>{data?.domains.map(d=><option key={d.key} value={d.key}>{d.name}</option>)}</select></label><label>Learning week<input type="number" min={1} max={26} className={field} value={draft.week} onChange={e=>update({week:Number(e.target.value),plans:[]})}/></label><label>Saturday start (IST)<input type="datetime-local" className={field} value={draft.start} onChange={e=>update({start:e.target.value})}/></label><label>Saturday deadline (IST)<input type="datetime-local" className={field} value={draft.end} onChange={e=>update({end:e.target.value})}/></label><label>Passing marks / {totalMarks(draft)}<input type="number" min={1} max={totalMarks(draft)} className={field} value={draft.passing} onChange={e=>update({passing:Number(e.target.value)})}/></label><label>Topics (comma separated)<textarea className={field} value={draft.topics} onChange={e=>update({topics:e.target.value})}/></label></div><div className="flex flex-wrap gap-4">{PLANS.map(p=><label key={p.code} className="flex gap-2"><input type="checkbox" disabled={!selectedDomain?.eligiblePlanCodes.includes(p.code)||draft.week>weekLimit(data,p.code)} checked={draft.plans.includes(p.code)} onChange={e=>update({plans:e.target.checked?[...draft.plans,p.code]:draft.plans.filter(c=>c!==p.code)})}/>{p.label}</label>)}</div><div className="rounded-xl border border-slate-200 p-4 space-y-4"><h3 className="font-bold">Question {index+1} of 30 · {draft.questions.filter(complete).length} completed</h3><div className="flex flex-wrap gap-2">{draft.questions.map((item,i)=><button key={i} type="button" aria-label={`Question ${i+1}`} aria-pressed={index===i} className={`rounded-lg border px-3 py-2 text-sm ${index===i?"bg-blue-600 text-white":complete(item)?"bg-emerald-50":"bg-slate-50"}`} onClick={()=>setIndex(i)}>{i+1}</button>)}</div><label>Question<textarea className={field} value={q.question} onChange={e=>question({question:e.target.value})}/></label>{q.options.map((o,i)=><div key={i} className="flex items-center gap-3"><input type="radio" name="correct-answer" aria-label={`Mark option ${i+1} correct`} checked={q.correctOptionIndex===i} onChange={()=>question({correctOptionIndex:i})}/><input aria-label={`Option ${i+1}`} className={field} value={o} onChange={e=>question({options:q.options.map((v,j)=>j===i?e.target.value:v)})}/></div>)}<label>Question topic<input className={field} maxLength={160} value={q.topic} onChange={e=>question({topic:e.target.value})}/></label><label>Difficulty<select className={field} value={q.difficulty} onChange={e=>question({difficulty:e.target.value})}>{["easy","medium","hard"].map(d=><option key={d}>{d}</option>)}</select></label><div className="flex justify-between"><button type="button" className={button} disabled={index===0} onClick={()=>setIndex(i=>i-1)}>Previous</button><button type="button" className={button} disabled={index===29} onClick={()=>setIndex(i=>i+1)}>Next</button></div></div></fieldset>{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}<div className="flex flex-wrap justify-end gap-3"><button className={button} type="submit" value="draft" disabled={saving||loading||!policy}>Save draft</button>{!draft.id && <button className={primary} type="submit" value="published" disabled={saving||loading||!policy}>{saving?"Saving…":"Create & publish"}</button>}</div></form></section>}
    {detail && access && <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex justify-between"><h2 className="text-xl font-bold">{detail.title}</h2><button className={button} aria-label="Close details" onClick={()=>{const c=detailRef.current;detailRef.current=null;c?.abort();setDetail(null);}}><X size={18}/></button></div><p className="mt-2 text-sm">{detail.assessmentCode} · {detail.status} · {detail.questionCount} questions · Passing {detail.passingMarks}/{detail.totalMarks}</p><p className="mt-2 text-sm text-slate-500">{date(detail.startAt)} – {date(detail.dueAt)} IST</p>{detailLoading?<p>Loading details…</p>:detail.questions?.map((item,i)=><div key={i} className="mt-4 rounded-xl border border-slate-200 p-4"><strong>{i+1}. {item.question}</strong>{item.options.map((o,j)=><p key={j} className="mt-1 text-sm">{String.fromCharCode(65+j)}. {o}</p>)}</div>)}<p className="mt-4 text-sm text-slate-500">Published content is immutable. Results are read-only.</p><div className="mt-4 flex flex-wrap gap-2">{detail.assessmentType === "mcq" && detail.status === "draft" && <><button className={button} disabled={saving||detailLoading} onClick={()=>void inspect(detail,true)}>Edit draft</button><button className={primary} disabled={saving||detailLoading||!policy||now === null||Date.parse(detail.startAt)<=now} onClick={()=>void transition(detail,"publish")}>Publish</button></>}{detail.status === "published" && <button className={button} disabled={saving||detailLoading||now === null||Date.parse(detail.dueAt)>now} onClick={()=>void transition(detail,"lock")}>Lock after exam</button>}{["draft","locked"].includes(detail.status) && <button className={button} disabled={saving||detailLoading} onClick={()=>void transition(detail,"archive")}>Archive</button>}<button className={button} disabled={resultsLoading||detailLoading} onClick={()=>void loadResults(detail)}>Student results</button></div></section>}
    {resultsLoading && <p role="status">Loading student results…</p>}
    {results && access && <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex justify-between gap-3"><h2 className="text-xl font-bold">Results · {results.assessment.title}</h2><button className={button} onClick={()=>{resultsRef.current?.abort();setResults(null);}}>Close</button></div><p className="mt-2 text-sm text-slate-500">{results.total} attempts · Read-only</p><div className="overflow-x-auto mt-4"><table className="w-full text-left text-sm"><thead><tr>{["Student ID","Attempt","Status","Marks","Percentage","Result","Submitted (IST)"].map(h=><th className="p-3" key={h}>{h}</th>)}</tr></thead><tbody>{results.records.map(r=><tr key={r.attemptId} className="border-t border-slate-200"><td className="p-3">{r.studentId}</td><td className="p-3">{r.attemptId}</td><td className="p-3">{r.status}</td><td className="p-3">{r.status === "in-progress" ? "—" : `${r.obtainedMarks ?? "—"}/${r.totalMarks}`}</td><td className="p-3">{r.status === "in-progress" || r.percentage == null ? "—" : `${r.percentage}%`}</td><td className="p-3">{r.status === "in-progress" || typeof r.passed !== "boolean" ? "—" : r.passed ? "Passed" : "Failed"}</td><td className="p-3">{r.submittedAt ? date(r.submittedAt) : "—"}</td></tr>)}</tbody></table></div>{!results.records.length && <p className="p-4 text-slate-500">No attempts recorded.</p>}<div className="mt-4 flex justify-between items-center"><button className={button} disabled={results.page<=1} onClick={()=>void loadResults(results.assessment,results.page-1)}>Previous</button><span>Page {results.page} of {Math.max(1,results.totalPages)}</span><button className={button} disabled={results.page>=results.totalPages} onClick={()=>void loadResults(results.assessment,results.page+1)}>Next</button></div></section>}
  </div></main>;
}
