"use client";
import Curriculum from "@/app/student-admin/assessments/Curriculum";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, Plus, RefreshCw, ShieldCheck, X } from "lucide-react";

const API = "/api/student-admin/assessments";
const LIMIT = 12;
const PLANS = [{ code: "ONE_MONTH", label: "30 Days · ₹499", days: 30, amount: 499, weeks: 4 }, { code: "THREE_MONTHS", label: "90 Days · ₹999", days: 90, amount: 999, weeks: 12 }, { code: "SIX_MONTHS", label: "180 Days · ₹1,699", days: 180, amount: 1699, weeks: 25 }] as const;
type PlanCode = typeof PLANS[number]["code"];
type Domain = { name: string; key: string; eligiblePlanCodes: PlanCode[] };
type Question = { questionId?: string; marks?: number; explanation?: string; question: string; options: string[]; correctOptionIndex: number; topic: string; difficulty: string };
type Row = { version: number; domainKey: string; topics: string[]; description?: string; instructions?: string; id: string; title: string; domain: string; module: string; weekNumber: number; eligiblePlanCodes: PlanCode[]; status: string; availability: string; assessmentType: string; scheduleMode?: string; startAt: string | null; dueAt: string | null; questionCount: number; passingMarks: number; totalMarks: number; questions?: Question[]; assessmentCode: string };
type ResultRow = { assessmentDueAt?: string | null; evaluatedAt?: string | null; answerKeyReleasedAt?: string | null; answerKeyAvailable?: boolean; attemptId: string; studentId: string; status: string; obtainedMarks?: number; totalMarks: number; percentage?: number; correctAnswers?: number | null; incorrectAnswers?: number | null; unansweredQuestions?: number | null; accuracy?: number | null; timeTakenSeconds?: number | null; submittedAt?: string };
type Review = { attempt: ResultRow; questions: { questionId: string; question: string; options: string[]; selectedOptionIndex: number | null; correctOptionIndex: number; evaluation: string }[] };
type Results = { assessment: { id: string; title: string }; records: ResultRow[]; page: number; total: number; totalPages: number };
type Directory = { assessments: Row[]; domains: Domain[]; total: number; totalPages: number; statistics: Record<string, number>; viewer: { mainAdminApproved: boolean }; permissions: { internships: boolean; manageInternshipAssessments: boolean; settings?: boolean }; configuration: { questionCount: number; durationMinutes: number; maxAttempts: number; plans?: { code: string; maximumWeekNumber: number; durationDays: number; amount: number }[] } };
type Draft = { id?: string; version?: number; description?: string; instructions?: string; title: string; domain: string; module: string; week: number; topics: string; questions: Question[] };
const field = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50";
const button = "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold disabled:opacity-40";
const primary = `${button} border-blue-600 bg-blue-600 text-white hover:bg-blue-700`;
const normalize = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const date = (s: string | null) => { if (!s) return "—"; const d = new Date(s); return Number.isFinite(d.getTime()) ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—"; };
const complete = (q: Question) => q.question.trim().length >= 5 && q.question.trim().length <= 4000 && q.topic.length <= 160 && (q.explanation?.length ?? 0) <= 4000 && ["easy", "medium", "hard"].includes(q.difficulty) && q.options.length === 4 && q.options.every(o => o.trim() && o.trim().length <= 1000) && new Set(q.options.map(normalize)).size === 4 && Number.isInteger(q.correctOptionIndex) && q.correctOptionIndex >= 0 && q.correctOptionIndex < 4;
class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
async function request<T>(url: string, signal: AbortSignal, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const response = await fetch(url, { method, credentials: "same-origin", cache: "no-store", redirect: "error", signal, headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true || !payload.data) throw new ApiError(typeof payload?.message === "string" ? payload.message : "Assessment request failed.", response.status);
  return payload.data as T;
}
function authorized(data: Directory | null) { return data?.viewer?.mainAdminApproved === true && data.permissions?.internships === true && data.permissions?.manageInternshipAssessments === true; }
function weekLimit(data: Directory | null, code: PlanCode) { const limit = data?.configuration?.plans?.find(p => p.code === code)?.maximumWeekNumber; return Number.isInteger(limit) && Number(limit) > 0 ? Number(limit) : PLANS.find(p => p.code === code)!.weeks; }
function validate(d: Draft, data: Directory) {
  if ((d.description?.length ?? 0) > 4000 || (d.instructions?.length ?? 0) > 5000) return "Description or instructions exceed the permitted length.";
  const domain = data.domains.find(x => x.key === d.domain);
  if (!domain || !domain.eligiblePlanCodes.some(p => d.week <= weekLimit(data, p)) || !Number.isInteger(d.week) || d.week < 1) return "Select an active domain, eligible plans and valid learning week.";
  if (d.title.trim().length < 4 || d.title.trim().length > 180 || d.module.trim().length < 2 || d.module.trim().length > 160) return "Enter a valid title and module.";
  const topics = d.topics.split(/[,\n]/).map(t => t.trim()).filter(Boolean);
  if (!topics.length || topics.length > 40 || topics.some(t => t.length < 2 || t.length > 160) || new Set(topics.map(normalize)).size !== topics.length) return "Enter 1–40 unique topics, each 2–160 characters.";
  if ([d.title,d.module,d.topics,d.description ?? "",d.instructions ?? "",...d.questions.flatMap(q=>[q.question,q.topic,q.explanation ?? "",...q.options])].some(v=>v.includes("\u0000"))) return "Invalid control character in assessment content.";
  if (d.questions.length !== 30) return "Exactly 30 questions are required.";
  const bad = d.questions.findIndex(q => !complete(q) || (q.marks ?? 1) !== 1);
  if (bad >= 0) return `Complete question ${bad + 1} with four unique options and a correct answer.`;
  if (new Set(d.questions.map(q => normalize(q.question))).size !== 30) return "Duplicate questions are not allowed.";
  return "";
}
export default function StudentAdminAssessmentsPage(){
  const [legacy,setLegacy]=useState(false);
  return legacy?<><button className="m-3 rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={()=>setLegacy(false)}>Five-day assessments</button><Original/></>:<Curriculum create={false} legacy={()=>setLegacy(true)}/>;
}
function Original() {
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
  const [review, setReview] = useState<Review | null>(null);
  const [resultsLoading, setResultsLoading] = useState(false);
  const resultsRef = useRef<AbortController | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const listRef = useRef<AbortController | null>(null);
  const detailRef = useRef<AbortController | null>(null);
  const mutationRef = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const [verifiedAt, setVerifiedAt] = useState(0);
  const [clock, setClock] = useState(0);
  const access = authorized(data) && verifiedAt > 0 && clock >= verifiedAt && clock - verifiedAt < 90000;
  const lifecycle = access && data?.permissions.settings === true;
  useEffect(() => { const t = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const policy = data?.configuration?.questionCount === 30 && data.configuration.durationMinutes === 15 && data.configuration.maxAttempts === 1 && PLANS.every(p => data.configuration.plans?.some(v => v.code === p.code && v.maximumWeekNumber === p.weeks && v.durationDays === p.days && v.amount === p.amount));
  const clear = useCallback(() => { setVerifiedAt(0); setData(null); setDraft(null); setDetail(null); setResults(null); setReview(null); resultsRef.current?.abort(); detailRef.current?.abort(); mutationRef.current?.abort(); }, []);
  const load = useCallback(async () => {
    listRef.current?.abort(); const controller = new AbortController(); listRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(LIMIT), search: query, status, planCode: plan, domain });
      const result = await request<Directory>(`${API}?${params}`, controller.signal);
      if (listRef.current !== controller || controller.signal.aborted) return;
      if (!authorized(result) || !Array.isArray(result.assessments) || !Array.isArray(result.domains) || !Number.isSafeInteger(result.total) || !Number.isSafeInteger(result.totalPages) || result.assessments.some(r => !/^[a-f0-9]{24}$/i.test(r.id) || !Number.isSafeInteger(r.version) || !Array.isArray(r.eligiblePlanCodes)) || result.domains.some(d => typeof d.key !== "string" || typeof d.name !== "string" || !Array.isArray(d.eligiblePlanCodes))) throw new ApiError("Main Admin approval and assessment permissions are required.", 403);
      const now = Date.now(); setVerifiedAt(now); setClock(now); setData(result); if (page > result.totalPages) setPage(Math.max(1, result.totalPages));
    } catch (e) { if (listRef.current !== controller) return; clear(); setError(controller.signal.aborted ? "Request timed out. Please refresh." : e instanceof Error ? e.message : "Unable to load assessments."); }
    finally { window.clearTimeout(timeout); if (listRef.current === controller) setLoading(false); }
  }, [page, query, status, plan, domain, clear]);
  useEffect(() => { const t = window.setTimeout(() => { setQuery(search.normalize("NFKC").trim()); setPage(1); }, 350); return () => window.clearTimeout(t); }, [search]);
  useEffect(() => { const t = window.setTimeout(() => void load(), 0); const interval = window.setInterval(() => { if (!lock.current && document.visibilityState === "visible") void load(); }, 30000); return () => { window.clearTimeout(t); window.clearInterval(interval); const c = listRef.current; listRef.current = null; c?.abort(); }; }, [load]);
  useEffect(() => { const refresh = () => { if (!lock.current && document.visibilityState === "visible") void load(); }; window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh); return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); }; }, [load]);
  useEffect(() => () => { detailRef.current?.abort(); mutationRef.current?.abort(); resultsRef.current?.abort(); }, []);
  function update(patch: Partial<Draft>) { setDraft(old => old ? { ...old, ...patch } : old); }
  function question(patch: Partial<Question>) { setDraft(old => old ? { ...old, questions: old.questions.map((q, i) => i === index ? { ...q, ...patch } : q) } : old); }
  async function inspect(row: Row, edit = false) {
    if (!access || loading || lock.current) return; if (edit && draft && !window.confirm("Discard unsaved changes?")) return; detailRef.current?.abort(); const c = new AbortController(); detailRef.current = c; setDetail(row); setDetailLoading(true); const timer = window.setTimeout(() => c.abort(), 25000);
    try { const result = await request<{ assessment: Row }>(`${API}/${encodeURIComponent(row.id)}?${new URLSearchParams({includeAnswerKey:String(edit)})}`, c.signal); if (detailRef.current !== c || c.signal.aborted) return;
      const r = result.assessment; if (!r || r.id !== row.id || !Number.isSafeInteger(r.version)) throw new Error("Invalid assessment response."); if (!Array.isArray(r.questions) || r.questions.some(q => typeof q.question !== "string" || !Array.isArray(q.options) || q.options.some(o=>typeof o!=="string"))) throw new Error("Invalid question data."); setDetail(r);
      if (edit) {
        if (r.status !== "draft" || r.assessmentType !== "mcq" || !Number.isSafeInteger(r.version) || r.questions?.length !== 30 || !r.questions.every(q => Array.isArray(q.options) && q.options.length === 4 && Number.isInteger(q.correctOptionIndex))) throw new Error("Draft or answer key unavailable for editing.");
        setDraft({ id:r.id, version:r.version, title:r.title, domain:r.domainKey, module:r.module, week:r.weekNumber, topics:r.topics.join(", "), questions:r.questions, description:r.description, instructions:r.instructions }); setIndex(0); setDetail(null);
      } }
    catch (e) { if (detailRef.current !== c) return; if (e instanceof ApiError && [401, 403].includes(e.status)) clear(); setError(e instanceof Error ? e.message : "Unable to load details."); }
    finally { window.clearTimeout(timer); if (detailRef.current === c) setDetailLoading(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!draft || !data || !access || !policy || lock.current || loading) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const publish = !draft.id && submitter?.value === "published";
    const problem = validate(draft, data); if (problem) { setError(problem); return; }
    if (publish && !lifecycle) { setError("Main Admin settings permission is required to publish."); return; }
    if (publish && !window.confirm("Create and publish this weekly assessment for eligible plans?")) return;
    lock.current = true; setSaving(true); setError(""); setNotice(""); const c = new AbortController(); mutationRef.current = c; const timer = window.setTimeout(() => c.abort(), 30000);
    try {
      const content = { title: draft.title.trim(), domain: data.domains.find(d => d.key === draft.domain)!.name, module: draft.module.trim(), description: draft.description ?? "", instructions: draft.instructions ?? "", weekNumber: draft.week, topics: draft.topics.split(/[,\n]/).map(t => t.trim()).filter(Boolean), questions: draft.questions.map(q => ({ questionId:q.questionId, question:q.question.trim(), options:q.options.map(o=>o.trim()), correctOptionIndex:q.correctOptionIndex, topic:q.topic.trim(), difficulty:q.difficulty, marks:1, explanation:q.explanation ?? "" })) };
      let result = await request<{ assessment: Row }>(draft.id ? `${API}/${encodeURIComponent(draft.id)}` : API, c.signal, draft.id ? { ...content, action:"edit", version:draft.version } : { ...content, assessmentType:"mcq", status:"draft" }, draft.id ? "PATCH" : "POST");
      if (!/^[a-f0-9]{24}$/i.test(result.assessment?.id ?? "") || result.assessment.status !== "draft" || !Number.isSafeInteger(result.assessment.version)) throw new Error("Draft save confirmation unavailable. Refresh before retrying.");
      if (publish) { const saved = result.assessment; setDraft(old => old ? {...old,id:saved.id,version:saved.version} : old); result = await request<{assessment:Row}>(`${API}/${encodeURIComponent(saved.id)}`,c.signal,{action:"publish",version:saved.version},"PATCH"); }
      if (!result.assessment?.id || result.assessment.status !== (publish ? "published" : "draft")) throw new Error("Save confirmation unavailable. Refresh before retrying.");
      setDraft(null); setNotice(publish ? "Assessment published." : "Draft saved successfully."); await load();
    } catch (e) { if (e instanceof ApiError && [401, 403].includes(e.status)) clear(); if (e instanceof ApiError && e.status === 409) await load(); setError(c.signal.aborted ? "Save outcome uncertain. Refresh the directory before retrying." : e instanceof Error ? e.message : "Unable to save assessment."); }
    finally { window.clearTimeout(timer); lock.current = false; setSaving(false); }
  }
  async function transition(row: Row, action: "publish" | "lock" | "archive") {
    if (!lifecycle || !policy || row.scheduleMode !== "enrollment" || loading || lock.current || !Number.isSafeInteger(row.version) || row.assessmentType !== "mcq") return;
    if (!window.confirm(`${action.toUpperCase()} ${row.title}? This changes the assessment lifecycle.`)) return;
    lock.current = true; setSaving(true); setError(""); setNotice("");
    const c = new AbortController(); mutationRef.current = c; const timer = window.setTimeout(()=>c.abort(),30000);
    try {
      const result = await request<{assessment:Row}>(`${API}/${encodeURIComponent(row.id)}`,c.signal,{action,version:row.version},"PATCH");
      if (result.assessment?.id !== row.id || result.assessment.status !== ({publish:"published",lock:"locked",archive:"archived"}[action])) throw new Error("Lifecycle confirmation unavailable. Refresh before retrying.");
       setDetail(result.assessment); setNotice("Assessment lifecycle updated."); await load();
    } catch(e) { if(e instanceof ApiError && [401,403].includes(e.status)) clear(); setError(c.signal.aborted ? "Outcome uncertain. Refresh before retrying." : e instanceof Error ? e.message : "Lifecycle update failed."); if(e instanceof ApiError && e.status===409) {setDetail(null); await load();} }
    finally {window.clearTimeout(timer); lock.current=false; setSaving(false);}
  }
  async function loadResults(row: {id:string}, page=1) {
    if(!access || lock.current || loading) return;
    resultsRef.current?.abort(); const c=new AbortController(); resultsRef.current=c; setResultsLoading(true); setResults(null); setReview(null); setError("");
    const timer=window.setTimeout(()=>c.abort(),25000);
    try {const response=await request<{attempts:ResultRow[];pagination:{page:number;total:number;totalPages:number}}>(`${API}?${new URLSearchParams({view:"submissions",assessmentId:row.id,page:String(page),limit:"25"})}`,c.signal); const result:Results={assessment:{id:row.id,title:data?.assessments.find(a=>a.id===row.id)?.title ?? "Assessment"},records:response.attempts,...response.pagination}; if (result.assessment?.id !== row.id || !Array.isArray(result.records) || !Number.isSafeInteger(result.total) || !Number.isSafeInteger(result.totalPages) || result.page !== page) throw new Error("Invalid results response."); if(resultsRef.current===c && !c.signal.aborted) setResults(result);}
    catch(e){if(resultsRef.current!==c)return; if(e instanceof ApiError && [401,403].includes(e.status))clear();setError(e instanceof Error?e.message:"Results unavailable.");}
    finally{window.clearTimeout(timer);if(resultsRef.current===c)setResultsLoading(false);}
  }
  async function openReview(attemptId: string) {
    if (!access || lock.current || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(attemptId)) return;
    resultsRef.current?.abort();
    const c = new AbortController(); resultsRef.current = c;
    setReview(null); setResultsLoading(true); setError("");
    const timer = window.setTimeout(() => c.abort(), 25000);
    try {
      const value = await request<Review>(`${API}?${new URLSearchParams({view:"submission",attemptId})}`, c.signal);
      if (value.attempt?.attemptId !== attemptId || !value.attempt.evaluatedAt || !Array.isArray(value.questions) || value.questions.length !== 30 || value.questions.some(q => !Array.isArray(q.options) || q.options.length !== 4 || !Number.isInteger(q.correctOptionIndex) || q.correctOptionIndex < 0 || q.correctOptionIndex > 3 || (q.selectedOptionIndex !== null && (!Number.isInteger(q.selectedOptionIndex) || q.selectedOptionIndex < 0 || q.selectedOptionIndex > 3)))) throw new Error("Invalid review record.");
      if (resultsRef.current === c && !c.signal.aborted) setReview(value);
    } catch (e) {
      if (resultsRef.current !== c) return;
      if (e instanceof ApiError && [401,403].includes(e.status)) clear();
      setError(e instanceof Error ? e.message : "Review unavailable.");
    } finally { window.clearTimeout(timer); if (resultsRef.current === c) setResultsLoading(false); }
  }
  async function release() {
    if (!access || !review || !review.attempt.assessmentDueAt || !Number.isFinite(Date.parse(review.attempt.assessmentDueAt)) || Date.parse(review.attempt.assessmentDueAt) > Date.now() || review.attempt.answerKeyReleasedAt || lock.current || !review.attempt.evaluatedAt) return;
    if (!window.confirm("Release this answer key to this student? The correct answers will become visible to them.")) return;
    const attemptId = review.attempt.attemptId;
    lock.current = true; setSaving(true); setError(""); setNotice("");
    const c = new AbortController(); mutationRef.current = c;
    const timer = window.setTimeout(() => c.abort(), 30000);
    try {
      const value = await request<{attempt:ResultRow}>(API,c.signal,{action:"releaseAnswerKey",attemptId});
      if (value.attempt?.attemptId !== attemptId || !value.attempt.answerKeyReleasedAt) throw new Error("Release confirmation unavailable. Reopen review before retrying.");
      if (!c.signal.aborted) {
        setReview(old => old?.attempt.attemptId === attemptId ? {...old,attempt:value.attempt} : old);
        setResults(old => old ? {...old,records:old.records.map(a=>a.attemptId===attemptId?value.attempt:a)} : old);
        setNotice("Answer key released to the student.");
      }
    } catch(e) {
      if(e instanceof ApiError && [401,403].includes(e.status)) clear();
      setError(c.signal.aborted ? "Release outcome uncertain. Reopen review before retrying." : e instanceof Error ? e.message : "Release failed.");
    } finally {window.clearTimeout(timer);lock.current=false;setSaving(false);}
  }
  useEffect(() => { if (!draft) return; const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [draft]);
  const selectedDomain = data?.domains.find(d => d.key === draft?.domain);
  const q = draft?.questions[index];
  if (draft && access && q) return <main className="min-h-screen bg-gradient-to-b from-blue-50 to-slate-50 p-4 text-slate-900 md:p-8"><div className="mx-auto max-w-5xl space-y-5"><div className="flex flex-wrap items-center justify-between gap-3"><button className={button} disabled={saving} onClick={() => { if (window.confirm("Discard unsaved changes?")) { setDraft(null); setError(""); } }}><ChevronLeft size={16}/> Assessment bank</button><span className="text-sm font-medium text-blue-700">Main Admin access verified</span></div><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md" aria-label="Edit assessment"><div className="flex justify-between"><h2 className="text-xl font-bold">{draft.id ? "Edit weekly assessment" : "Create weekly assessment"}</h2><button aria-label="Close editor" disabled={saving} className={button} onClick={() => {if(window.confirm("Discard this unsaved assessment?")) setDraft(null);}}><X size={18}/></button></div><form onSubmit={save} className="mt-5 space-y-5"><fieldset disabled={saving} className="space-y-5"><div className="grid gap-4 md:grid-cols-2"><label>Title<input className={field} value={draft.title} maxLength={180} onChange={e=>update({title:e.target.value})}/></label><label>Module<input className={field} value={draft.module} maxLength={160} onChange={e=>update({module:e.target.value})}/></label><label>Main Admin domain<select className={field} value={draft.domain} onChange={e=>update({domain:e.target.value,week:1})}><option value="">Select domain</option>{data?.domains.map(d=><option key={d.key} value={d.key}>{d.name}</option>)}</select></label><label>Learning week<input type="number" min={1} max={25} className={field} value={draft.week} onChange={e=>update({week:Number(e.target.value)})}/></label><label>Description<textarea className={field} maxLength={4000} value={draft.description ?? ""} onChange={e=>update({description:e.target.value})}/></label><label>Instructions<textarea className={field} maxLength={5000} value={draft.instructions ?? ""} onChange={e=>update({instructions:e.target.value})}/></label><label>Topics (comma separated)<textarea className={field} value={draft.topics} onChange={e=>update({topics:e.target.value})}/></label></div><div className="rounded-xl bg-blue-50 p-4 text-sm text-blue-900"><strong>Automatic plan eligibility</strong><p className="mt-2">{PLANS.filter(p=>selectedDomain?.eligiblePlanCodes.includes(p.code) && draft.week<=weekLimit(data,p.code)).map(p=>p.label).join(" · ")}</p><p className="mt-1">{selectedDomain?.eligiblePlanCodes.some(p=>draft.week<=weekLimit(data,p)) ? "Active catalog plan available" : "Select a domain with an eligible active plan"}. Unlocks after completed internship weeks, 30 marks, no passing threshold.</p></div><div className="rounded-xl border border-slate-200 p-4 space-y-4"><h3 className="font-bold">Question {index+1} of 30 · {draft.questions.filter(complete).length} completed</h3><div className="flex flex-wrap gap-2">{draft.questions.map((item,i)=><button key={i} type="button" aria-label={`Question ${i+1}`} aria-pressed={index===i} className={`rounded-lg border px-3 py-2 text-sm ${index===i?"bg-blue-600 text-white":complete(item)?"bg-emerald-50":"bg-slate-50"}`} onClick={()=>setIndex(i)}>{i+1}</button>)}</div><label>Question<textarea className={field} value={q.question} maxLength={4000} onChange={e=>question({question:e.target.value})}/></label>{q.options.map((o,i)=><div key={i} className="flex items-center gap-3"><input type="radio" name="correct-answer" aria-label={`Mark option ${i+1} correct`} checked={q.correctOptionIndex===i} onChange={()=>question({correctOptionIndex:i})}/><input aria-label={`Option ${i+1}`} className={field} value={o} maxLength={1000} onChange={e=>question({options:q.options.map((v,j)=>j===i?e.target.value:v)})}/></div>)}<label>Answer explanation (optional)<textarea className={field} maxLength={4000} value={q.explanation ?? ""} onChange={e=>question({explanation:e.target.value})}/></label><label>Question topic<input className={field} maxLength={160} value={q.topic} onChange={e=>question({topic:e.target.value})}/></label><label>Difficulty<select className={field} value={q.difficulty} onChange={e=>question({difficulty:e.target.value})}>{["easy","medium","hard"].map(d=><option key={d}>{d}</option>)}</select></label><div className="flex justify-between"><button type="button" className={button} disabled={index===0} onClick={()=>setIndex(i=>i-1)}>Previous</button><button type="button" className={button} disabled={index===29} onClick={()=>setIndex(i=>i+1)}>Next question</button></div></div></fieldset>{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}<div className="flex flex-wrap justify-end gap-3"><button className={button} type="submit" value="draft" disabled={saving||loading||!policy}>Save draft</button>{!draft.id && <button className={primary} type="submit" value="published" disabled={saving||loading||!policy||!lifecycle}>{saving?"Saving…":"Create & publish"}</button>}</div></form></section></div></main>;
  return <main className="min-h-screen bg-gradient-to-b from-blue-50 to-slate-50 p-4 text-slate-900 md:p-8"><div className="mx-auto max-w-7xl space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">CyberNet Technology · Student Operations</p><h1 className="mt-2 text-3xl font-bold">Weekly Assessments</h1><p className="mt-2 text-sm text-slate-600">One reusable assessment per domain and week. Individual attempts and approved answer keys.</p></div><div className="flex gap-2"><button className={button} disabled={loading || saving} onClick={() => void load()}><RefreshCw size={16}/> Refresh</button><button className={primary} disabled={!access || !policy || loading || saving || !data?.domains.length} onClick={() => { if (lock.current || loading) return; if (draft && !window.confirm("Discard unsaved changes?")) return; setDraft({title:"",domain:"",module:"",week:1,topics:"",questions:Array.from({length:30},()=>({question:"",options:["","","",""],correctOptionIndex:-1,topic:"",difficulty:"medium"}))}); setIndex(0); setError(""); setNotice(""); }}><Plus size={16}/> Create assessment</button></div></header>
    <div className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-wrap items-center gap-3"><ShieldCheck className="text-blue-600"/><div><strong>{access ? "Main Admin access verified" : "Main Admin authorization required"}</strong><p className="text-sm text-slate-500">Internships + manageInternshipAssessments · server-authorized access</p></div></div>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}{notice && <div role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[["Total", "total"], ["Drafts", "draft"], ["Published", "published"], ["Reusable bank", "enrollment"]].map(([label,key]) => <div key={key} className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-3xl font-bold">{data?.statistics?.[key] ?? "—"}</p></div>)}</div>
    <div className="grid gap-3 sm:grid-cols-3">{PLANS.map(p => <div key={p.code} className="rounded-2xl border border-slate-200 bg-white p-4"><BookOpen size={19} className="text-blue-600"/><h2 className="mt-2 font-bold">{p.label}</h2><p className="text-sm text-slate-500">Up to {weekLimit(data,p.code)} learning weeks</p></div>)}</div>
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex flex-wrap gap-4 text-sm font-medium"><span className="flex gap-2"><ClipboardCheck size={18}/>30 MCQs</span><span className="flex gap-2"><CalendarClock size={18}/>Every 7 completed days · 15 minutes</span><span className="flex gap-2"><CheckCircle2 size={18}/>One attempt · No passing criteria · No negative marking</span></div><p className="mt-3 text-sm text-slate-500">Initial selection examinations are managed separately. Student eligibility, scoring and timers must be enforced by the student-side backend.</p></section>
    <section className="rounded-2xl border border-slate-200 bg-white p-4"><div className="grid gap-3 md:grid-cols-4"><input aria-label="Search assessments" className={field} maxLength={100} placeholder="Search assessments" value={search} onChange={e => setSearch(e.target.value)}/><select aria-label="Domain filter" className={field} value={domain} onChange={e => {setDomain(e.target.value);setPage(1);}}><option value="all">All domains</option>{data?.domains.map(d => <option key={d.key} value={d.name}>{d.name}</option>)}</select><select aria-label="Status filter" className={field} value={status} onChange={e => {setStatus(e.target.value);setPage(1);}}>{["all","draft","published","locked","archived"].map(s => <option key={s} value={s}>{s}</option>)}</select><select aria-label="Plan filter" className={field} value={plan} onChange={e => {setPlan(e.target.value);setPage(1);}}><option value="all">All plans</option>{PLANS.map(p => <option key={p.code} value={p.code}>{p.label}</option>)}</select></div>
    <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{access && data?.assessments.map(r => <article key={r.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"><div className="flex items-center justify-between gap-2"><span className="text-xs font-bold uppercase tracking-wide text-blue-600">Week {r.weekNumber}</span><span className={`rounded-full px-3 py-1 text-xs font-semibold ${r.status === "published" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-700"}`}>{r.status}</span></div><h3 className="mt-3 text-lg font-bold break-words">{r.title}</h3><p className="mt-1 text-sm text-slate-500">{r.domain} · {r.module}</p><div className="mt-4 flex flex-wrap gap-2">{r.eligiblePlanCodes.map(c=><span key={c} className="rounded-lg bg-blue-50 px-2 py-1 text-xs text-blue-700">{PLANS.find(p=>p.code===c)?.label ?? c}</span>)}</div><p className="mt-4 text-sm text-slate-600">{r.scheduleMode === "enrollment" ? `Unlocks after ${r.weekNumber * 7} completed days` : `Legacy schedule: ${date(r.startAt)}`}</p><p className="mt-1 text-sm text-slate-500">{r.questionCount} questions · {r.totalMarks} marks</p><div className="mt-4 flex flex-wrap gap-2"><button className={button} onClick={()=>void inspect(r)}>View details</button><button className={button} onClick={()=>void loadResults(r)}>Submissions</button>{r.status === "draft" && r.assessmentType === "mcq" && r.scheduleMode === "enrollment" && <button className={primary} disabled={saving||loading||!policy||!lifecycle} onClick={()=>void transition(r,"publish")}>Publish</button>}</div></article>)}</div>{loading ? <p className="p-6 text-center">Loading assessments…</p> : !data?.assessments.length ? <p className="p-6 text-center text-slate-500">No assessments available.</p> : null}<div className="mt-4 flex items-center justify-between"><span className="text-sm">Page {page} of {data?.totalPages ?? 1} · {data?.total ?? 0} records</span><div className="flex gap-2"><button aria-label="Previous page" className={button} disabled={loading || page <= 1} onClick={() => setPage(p => p-1)}><ChevronLeft size={18}/></button><button aria-label="Next page" className={button} disabled={loading || page >= (data?.totalPages ?? 1)} onClick={() => setPage(p => p+1)}><ChevronRight size={18}/></button></div></div></section>
    {detail && access && <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex justify-between"><h2 className="text-xl font-bold">{detail.title}</h2><button className={button} aria-label="Close details" onClick={()=>{const c=detailRef.current;detailRef.current=null;c?.abort();setDetail(null);}}><X size={18}/></button></div><p className="mt-2 text-sm">{detail.assessmentCode} · {detail.status} · {detail.questionCount} questions · {detail.totalMarks} marks · Score only</p><p className="mt-2 text-sm text-slate-500">{detail.scheduleMode === "enrollment" ? "Individual internship timeline" : `${date(detail.startAt)} – ${date(detail.dueAt)} IST`}</p>{detailLoading?<p>Loading details…</p>:detail.questions?.map((item,i)=><div key={i} className="mt-4 rounded-xl border border-slate-200 p-4"><strong>{i+1}. {item.question}</strong>{item.options.map((o,j)=><p key={j} className="mt-1 text-sm">{String.fromCharCode(65+j)}. {o}</p>)}</div>)}<p className="mt-4 text-sm text-slate-500">Published content is immutable. Results are read-only.</p><div className="mt-4 flex flex-wrap gap-2">{detail.assessmentType === "mcq" && detail.scheduleMode === "enrollment" && detail.status === "draft" && <><button className={button} disabled={saving||detailLoading} onClick={()=>void inspect(detail,true)}>Edit draft</button><button className={primary} disabled={saving||loading||detailLoading||!policy||!lifecycle} onClick={()=>void transition(detail,"publish")}>Publish</button></>}{detail.scheduleMode === "enrollment" && detail.status === "published" && <button className={button} disabled={saving||loading||detailLoading||!lifecycle} onClick={()=>void transition(detail,"lock")}>Lock assessment</button>}{detail.scheduleMode === "enrollment" && ["draft","locked"].includes(detail.status) && <button className={button} disabled={saving||loading||detailLoading||!lifecycle} onClick={()=>void transition(detail,"archive")}>Archive</button>}<button className={button} disabled={resultsLoading||detailLoading} onClick={()=>void loadResults(detail)}>Student submissions</button></div></section>}
    {resultsLoading && <p role="status">Loading student results…</p>}
    {results && access && <section className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex justify-between gap-3"><h2 className="text-xl font-bold">Submissions · {results.assessment.title}</h2><button className={button} onClick={()=>{resultsRef.current?.abort();setResults(null);setReview(null);}}>Close</button></div><p className="mt-2 text-sm text-slate-500">{results.total} attempts · Internal evaluation</p><div className="overflow-x-auto mt-4"><table className="w-full text-left text-sm"><thead><tr>{["Student ID","Attempt","Status","Marks","Percentage","Correct","Wrong","Unanswered","Accuracy","Time (sec)","Submitted (IST)","Answer key"].map(h=><th className="p-3" key={h}>{h}</th>)}</tr></thead><tbody>{results.records.map(r=><tr key={r.attemptId} className="border-t border-slate-200"><td className="p-3">{r.studentId}</td><td className="p-3">{r.attemptId}</td><td className="p-3">{r.status}</td><td className="p-3">{r.status === "in-progress" ? "—" : `${r.obtainedMarks ?? "—"}/${r.totalMarks}`}</td><td className="p-3">{r.status === "in-progress" || r.percentage == null ? "—" : `${r.percentage}%`}</td><td className="p-3">{r.status === "in-progress" ? "—" : r.correctAnswers ?? "—"}</td><td className="p-3">{r.status === "in-progress" ? "—" : r.incorrectAnswers ?? "—"}</td><td className="p-3">{r.status === "in-progress" ? "—" : r.unansweredQuestions ?? "—"}</td><td className="p-3">{r.status === "in-progress" ? "—" : r.accuracy ?? "—"}</td><td className="p-3">{r.status === "in-progress" ? "—" : r.timeTakenSeconds ?? "—"}</td><td className="p-3">{r.submittedAt ? date(r.submittedAt) : "—"}</td><td className="p-3"><button className={button} disabled={saving||resultsLoading||!r.evaluatedAt||r.status==="in-progress"} onClick={()=>void openReview(r.attemptId)}>{r.answerKeyReleasedAt?"Released · View":"Review answers"}</button></td></tr>)}</tbody></table></div>{!results.records.length && <p className="p-4 text-slate-500">No attempts recorded.</p>}<div className="mt-4 flex justify-between items-center"><button className={button} disabled={results.page<=1} onClick={()=>void loadResults(results.assessment,results.page-1)}>Previous</button><span>Page {results.page} of {Math.max(1,results.totalPages)}</span><button className={button} disabled={results.page>=results.totalPages} onClick={()=>void loadResults(results.assessment,results.page+1)}>Next</button></div></section>}
    {review && access && <section className="rounded-3xl border border-blue-200 bg-white p-5 shadow-sm md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">Individual evaluation</p><h2 className="mt-2 text-2xl font-bold">Answer key review</h2><p className="mt-1 break-all text-sm text-slate-500">Student record: {review.attempt.studentId}</p></div><button className={button} disabled={saving} onClick={()=>setReview(null)}>Close review</button></div>
      <div className="my-5 grid grid-cols-2 gap-3 md:grid-cols-4">{[["Correct",review.attempt.correctAnswers],["Incorrect",review.attempt.incorrectAnswers],["Unanswered",review.attempt.unansweredQuestions],["Internal marks",`${review.attempt.obtainedMarks ?? "—"}/${review.attempt.totalMarks}`]].map(([label,value])=><div key={label} className="rounded-2xl bg-slate-50 p-4"><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold">{value ?? "—"}</p></div>)}</div>
      <div className="space-y-3">{review.questions.map((q,i)=><article key={q.questionId} className="rounded-2xl border border-slate-200 p-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{i+1}. {q.question}</h3><span className="text-xs font-bold uppercase text-slate-600">{q.evaluation}</span></div><div className="mt-3 grid gap-2 sm:grid-cols-2">{q.options.map((o,j)=><div key={j} className={`rounded-xl border p-3 text-sm ${j===q.correctOptionIndex?"border-emerald-200 bg-emerald-50 text-emerald-900":j===q.selectedOptionIndex?"border-red-200 bg-red-50 text-red-900":"border-slate-200"}`}><span className="font-semibold">{String.fromCharCode(65+j)}.</span> {o}<p className="mt-1 text-xs font-semibold">{j===q.correctOptionIndex?"Correct answer":""}{j===q.selectedOptionIndex?" · Student answer":""}</p></div>)}</div>{q.selectedOptionIndex===null&&<p className="mt-2 text-sm text-slate-500">Not attempted</p>}</article>)}</div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-blue-50 p-4"><p className="text-sm text-blue-900">{review.attempt.answerKeyReleasedAt?`Released ${date(review.attempt.answerKeyReleasedAt)}`:"Internal evaluation only. Release is available after the individual examination window closes."}</p><button className={primary} disabled={saving||!!review.attempt.answerKeyReleasedAt||!review.attempt.assessmentDueAt||!Number.isFinite(Date.parse(review.attempt.assessmentDueAt))||Date.parse(review.attempt.assessmentDueAt)>clock} onClick={()=>void release()}>{saving?"Processing…":review.attempt.answerKeyReleasedAt?"Answer key released":"Release answer key"}</button></div>
    </section>}
  </div></main>;
}
