"use client";
import Curriculum from "@/app/student-admin/assessments/Curriculum";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, BookOpen, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, ShieldCheck, Save, Send } from "lucide-react";

const API = "/api/student-admin/assessments";
const PLANS = [{ code: "ONE_MONTH", label: "1 Month", weeks: 5, days: 30, amount: 499 }, { code: "THREE_MONTHS", label: "3 Months", weeks: 13, days: 90, amount: 999 }, { code: "SIX_MONTHS", label: "6 Months", weeks: 26, days: 180, amount: 1699 }] as const;
type PlanCode = typeof PLANS[number]["code"];
type Domain = { name: string; key: string; eligiblePlanCodes: PlanCode[] };
type Question = { question: string; options: string[]; correctOptionIndex: number; topic: string; difficulty: string; explanation: string };
type Directory = { domains: Domain[]; viewer: { mainAdminApproved: boolean }; permissions: { internships: boolean; manageInternshipAssessments: boolean; settings?: boolean }; configuration: { questionCount: number; durationMinutes: number; maxAttempts: number; scheduleMode: string; passingRequired: boolean; totalMarks: number; optionsPerQuestion: number; timezone: string; assessmentDay: string; negativeMarking: boolean; plans?: { code: string; maximumWeekNumber: number; durationDays: number; amount: number }[] } };
const field = "mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50";
const btn = "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold disabled:opacity-40";
const primary = `${btn} border-blue-600 bg-blue-600 text-white hover:bg-blue-700`;
const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6";
const normalize = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const blank = (): Question => ({ question: "", options: ["", "", "", ""], correctOptionIndex: -1, topic: "", difficulty: "medium", explanation: "" });
const complete = (q: Question) => q.question.trim().length >= 5 && q.question.trim().length <= 4000 && q.options.length === 4 && q.options.every(o => o.trim().length > 0 && o.trim().length <= 1000) && new Set(q.options.map(normalize)).size === 4 && Number.isInteger(q.correctOptionIndex) && q.correctOptionIndex >= 0 && q.correctOptionIndex < 4 && q.topic.trim().length <= 160 && q.explanation.trim().length <= 4000 && ["easy", "medium", "hard"].includes(q.difficulty);
class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
async function request<T>(url: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(url, { method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store", signal, headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true || !payload.data) throw new ApiError(typeof payload?.message === "string" ? payload.message : "Assessment request failed.", response.status);
  return payload.data as T;
}
function authorized(data: Directory | null) { return data?.viewer?.mainAdminApproved === true && data.permissions?.internships === true && data.permissions?.manageInternshipAssessments === true; }
function policyValid(data: Directory | null) { return data?.configuration?.questionCount === 30 && data.configuration.durationMinutes === 15 && data.configuration.maxAttempts === 1 && data.configuration.scheduleMode === "enrollment" && data.configuration.passingRequired === false && data.configuration.totalMarks === 30 && data.configuration.optionsPerQuestion === 4 && data.configuration.timezone === "Asia/Kolkata" && data.configuration.assessmentDay === "Saturday" && data.configuration.negativeMarking === false && PLANS.every(p => data.configuration.plans?.some(v => v.code === p.code && v.maximumWeekNumber === p.weeks && v.durationDays === p.days && v.amount === p.amount)); }

export default function CreateAssessmentPage(){
  const [legacy,setLegacy]=useState(false);
  return legacy?<><button className="m-3 rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={()=>setLegacy(false)}>Five-day assessments</button><Original/></>:<Curriculum create={true} legacy={()=>setLegacy(true)}/>;
}
function Original() {
  const router = useRouter();
  const [data, setData] = useState<Directory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [domain, setDomain] = useState("");
  const [module, setModule] = useState("");
  const [week, setWeek] = useState(1);
  const [topics, setTopics] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [questions, setQuestions] = useState<Question[]>(() => Array.from({ length: 30 }, blank));
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [reload, setReload] = useState(0);
  const mutation = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  const access = authorized(data) && policyValid(data);
  const canPublish = access && data?.permissions.settings === true;
  const selected = data?.domains.find(d => d.key === domain);
  const plans = PLANS;
  const eligible = plans.filter(p => week <= p.weeks);
  const activePlans = eligible.filter(p => selected?.eligiblePlanCodes.includes(p.code));
  const count = questions.filter(complete).length;
  const q = questions[index];

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; mutation.current?.abort(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    const timer = window.setTimeout(() => controller.abort(), 25000);
    void request<Directory>(`${API}?page=1&limit=1`, controller.signal).then(result => {
      if (disposed) return;
      if (!authorized(result) || !Array.isArray(result.domains) || !result.domains.every(d => d && typeof d.name === "string" && typeof d.key === "string" && Array.isArray(d.eligiblePlanCodes) && d.eligiblePlanCodes.every(c => PLANS.some(p => p.code === c)))) throw new ApiError("Main Admin approval and assessment permissions are required.", 403);
      if (!policyValid(result)) throw new Error("The server assessment policy is not compatible with the new plan flow.");
      setData(result);
    }).catch(e => { if (!disposed) { setData(null); setError(controller.signal.aborted ? "Request timed out. Please retry." : e instanceof Error ? e.message : "Unable to load assessment configuration."); } }).finally(() => { window.clearTimeout(timer); if (!disposed) setLoading(false); });
    return () => { disposed = true; window.clearTimeout(timer); controller.abort(); };
  }, [reload]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function patchQuestion(patch: Partial<Question>) {
    setDirty(true);
    setQuestions(old => old.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
  async function save(status: "draft" | "published") {
    if (!access || loading || busy.current || uncertain) return;
    if (status === "published" && !canPublish) { setError("Main Admin settings permission is required to publish."); return; }
    setError("");
    if (description.trim().length > 4000 || instructions.trim().length > 4000) { setError("Description or instructions exceed the allowed length."); return; }
    const topicList = topics.split(/[,\n]/).map(t => t.trim()).filter(Boolean);
    if (!selected || !Number.isInteger(week) || week < 1 || week > 26 || !activePlans.length) { setError("Select an active Main Admin domain and an eligible learning week."); return; }
    if (title.trim().length < 4 || title.trim().length > 180 || module.trim().length < 2 || module.trim().length > 160) { setError("Enter a valid assessment title and module."); return; }
    if (!topicList.length || topicList.length > 40 || topicList.some(t => t.length < 2 || t.length > 160) || new Set(topicList.map(normalize)).size !== topicList.length) { setError("Enter 1–40 unique topics, each 2–160 characters."); return; }
    const invalid = questions.findIndex(item => !complete(item));
    if (invalid !== -1) { setIndex(invalid); setError(`Complete question ${invalid + 1} with four unique options and a correct answer.`); return; }
    if (new Set(questions.map(item => normalize(item.question))).size !== 30) { setError("Duplicate questions are not allowed."); return; }
    if (status === "published" && !window.confirm("Publish this permanent domain assessment? Published questions cannot be edited.")) return;
    busy.current = true; setSaving(true);
    const controller = new AbortController(); mutation.current = controller;
    let mutationStarted = false;
    const timer = window.setTimeout(() => controller.abort(), 30000);
    try {
      const latest = await request<Directory>(`${API}?page=1&limit=1`, controller.signal);
      if (!authorized(latest) || !policyValid(latest) || (status === "published" && latest.permissions.settings !== true)) { setData(null); throw new ApiError("Authorization or assessment policy changed. Verify access again.", 403); }
      if (!Array.isArray(latest.domains) || !latest.domains.some(d => d.key === selected.key && d.name === selected.name && Array.isArray(d.eligiblePlanCodes) && PLANS.some(p => week <= p.weeks && d.eligiblePlanCodes.includes(p.code)))) throw new ApiError("The selected domain or plan is no longer available.", 409);
      mutationStarted = true;
      const result = await request<{ assessment: { id: string; status: string } }>(API, controller.signal, { assessmentType: "mcq", status, title: title.trim(), domain: selected.name, module: module.trim(), weekNumber: week, topics: topicList, description: description.trim(), instructions: instructions.trim(), questions: questions.map(item => ({ question: item.question.trim(), options: item.options.map(o => o.trim()), correctOptionIndex: item.correctOptionIndex, topic: item.topic.trim(), difficulty: item.difficulty, explanation: item.explanation.trim(), marks: 1 })) });
      if (!mounted.current) return;
      if (!/^[a-f0-9]{24}$/i.test(result.assessment?.id ?? "") || result.assessment.status !== status) { setUncertain(true); throw new Error("Save confirmation unavailable. Check the assessment directory before retrying."); }
      setDirty(false); router.replace("/student-admin/assessments");
    } catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) setData(null);
      if (mutationStarted && (controller.signal.aborted || !(e instanceof ApiError) || e.status >= 500)) setUncertain(true);
      setError(controller.signal.aborted ? (mutationStarted ? "Save outcome uncertain. Check the assessment directory before retrying." : "Authorization check timed out. Please retry.") : e instanceof Error ? e.message : "Unable to save assessment.");
    } finally { window.clearTimeout(timer); busy.current = false; if (mounted.current) setSaving(false); }
  }

  return <main className="min-h-screen bg-slate-50 p-4 text-slate-900 md:p-8"><div className="mx-auto max-w-6xl space-y-6">
    <Link href="/student-admin/assessments" className="inline-flex items-center gap-2 text-sm font-semibold text-blue-700" onClick={e => { if (saving || (dirty && !window.confirm("Discard unsaved changes?"))) e.preventDefault(); }}><ArrowLeft size={18}/> Back to assessments</Link>
    <header><p className="text-xs font-bold uppercase tracking-widest text-blue-600">CyberNet · Student Operations</p><h1 className="mt-2 text-3xl font-bold">Create weekly assessment</h1><p className="mt-2 text-sm text-slate-600">Build a permanent domain-wise question bank for eligible internship plans.</p></header>
    <section className={`${card} flex items-center gap-3`}><ShieldCheck className="text-blue-600"/><div><strong>{loading ? "Verifying access…" : access ? "Main Admin access verified" : "Authorization or policy verification required"}</strong><p className="text-sm text-slate-500">Server-authorized internship assessment management</p></div></section>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    {!loading && !access && <button className={btn} onClick={() => { setLoading(true); setError(""); setReload(n => n + 1); }}>Retry authorization</button>}
    {access && <form onSubmit={e => e.preventDefault()} onChange={() => setDirty(true)} className="space-y-6"><fieldset disabled={saving || uncertain} className="space-y-6">
      <section className={card}><h2 className="text-lg font-bold">01 · Assessment details</h2><div className="mt-4 grid gap-4 md:grid-cols-2">
        <label className="text-sm font-medium">Title<input className={field} value={title} maxLength={180} onChange={e => setTitle(e.target.value)}/></label>
        <label className="text-sm font-medium">Module<input className={field} value={module} maxLength={160} onChange={e => setModule(e.target.value)}/></label>
        <label className="text-sm font-medium">Main Admin domain<select className={field} value={domain} onChange={e => { setDomain(e.target.value); setWeek(1); }}><option value="">Select domain</option>{data?.domains.map(d => <option key={d.key} value={d.key}>{d.name}</option>)}</select></label>
        <label className="text-sm font-medium">Learning week<select className={field} value={week} onChange={e => setWeek(Number(e.target.value))}>{Array.from({ length: 26 }, (_, i) => i + 1).map(n => <option key={n} value={n} disabled={!plans.some(p => selected?.eligiblePlanCodes.includes(p.code) && n <= p.weeks)}>Week {n}</option>)}</select></label>
        <label className="text-sm font-medium md:col-span-2">Topics (comma or newline separated)<textarea className={field} rows={2} maxLength={6500} value={topics} onChange={e => setTopics(e.target.value)}/></label>
        <label className="text-sm font-medium">Description<textarea className={field} rows={3} maxLength={4000} value={description} onChange={e => setDescription(e.target.value)}/></label>
        <label className="text-sm font-medium">Instructions<textarea className={field} rows={3} maxLength={4000} value={instructions} onChange={e => setInstructions(e.target.value)}/></label>
      </div></section>
      <section className={card}><h2 className="text-lg font-bold">02 · Automatic plan eligibility</h2><div className="mt-4 grid gap-3 sm:grid-cols-3">{plans.map(p => <div key={p.code} className={`rounded-xl border p-4 ${eligible.some(v => v.code === p.code) ? "border-blue-200 bg-blue-50" : "border-slate-200 bg-slate-50"}`}><BookOpen size={20} className="text-blue-600"/><h3 className="mt-2 font-semibold">{p.label}</h3><p className="text-sm text-slate-600">{p.days} days · ₹{p.amount} · Up to {p.weeks} weeks</p><p className="mt-2 text-xs font-semibold">{eligible.some(v => v.code === p.code) ? activePlans.some(v => v.code === p.code) ? "Eligible · active catalog" : "Duration eligible · catalog not active" : "Not eligible for this week"}</p></div>)}</div><div className="mt-4 flex gap-3 rounded-xl bg-slate-50 p-4 text-sm"><CalendarClock className="shrink-0 text-blue-600"/><div><strong>Every eligible Saturday · Asia/Kolkata</strong><p className="mt-1 text-slate-600">Enrollment-based calendar, Saturday 00:00 to Sunday 00:00, subject to enrollment validity. 30 MCQs · 30 marks · 15 minutes · one attempt · no passing threshold or negative marking.</p></div></div></section>
      <section className={card}><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">03 · Question editor</h2><span className="text-sm font-semibold text-blue-700">{count}/30 complete</span></div><progress className="mt-4 h-2 w-full accent-blue-600" value={count} max={30}/><div className="mt-4 grid grid-cols-6 gap-2 sm:grid-cols-10">{questions.map((item,i) => <button key={i} type="button" aria-label={`Question ${i+1}${complete(item) ? ", complete" : ""}`} aria-pressed={index===i} className={`rounded-lg border py-2 text-sm font-semibold ${index===i ? "border-blue-600 bg-blue-600 text-white" : complete(item) ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-white"}`} onClick={() => setIndex(i)}>{i+1}</button>)}</div>
      <div className="mt-6 space-y-4 rounded-xl border border-slate-200 p-4"><div className="flex items-center justify-between"><h3 className="font-bold">Question {index+1} of 30</h3><span className="text-xs text-slate-500">1 mark</span></div><label className="block text-sm font-medium">Question<textarea className={field} rows={3} maxLength={4000} value={q.question} onChange={e => patchQuestion({question:e.target.value})}/></label><p className="text-sm text-slate-600">Select the radio button beside the correct answer.</p>{q.options.map((option,i) => <div key={i} className="flex items-center gap-3"><input type="radio" name="correct-option" aria-label={`Mark option ${i+1} correct`} checked={q.correctOptionIndex===i} onChange={() => patchQuestion({correctOptionIndex:i})}/><label className="flex-1 text-sm">Option {String.fromCharCode(65+i)}<input className={field} maxLength={1000} value={option} onChange={e => patchQuestion({options:q.options.map((o,j) => j===i ? e.target.value : o)})}/></label></div>)}<div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium">Topic<input className={field} maxLength={160} value={q.topic} onChange={e => patchQuestion({topic:e.target.value})}/></label><label className="text-sm font-medium">Difficulty<select className={field} value={q.difficulty} onChange={e => patchQuestion({difficulty:e.target.value})}>{["easy","medium","hard"].map(d => <option key={d}>{d}</option>)}</select></label></div><label className="block text-sm font-medium">Answer explanation (optional)<textarea className={field} rows={2} maxLength={4000} value={q.explanation} onChange={e => patchQuestion({explanation:e.target.value})}/></label><div className="flex justify-between"><button type="button" className={btn} disabled={index===0} onClick={() => setIndex(i=>i-1)}><ChevronLeft size={16}/> Previous</button><button type="button" className={btn} disabled={index===29} onClick={() => setIndex(i=>i+1)}>Next <ChevronRight size={16}/></button></div></div></section>
      <section className={card}><h2 className="flex items-center gap-2 text-lg font-bold"><CheckCircle2 size={20} className="text-blue-600"/>04 · Review and publish</h2><p className="mt-2 text-sm text-slate-600">{!canPublish && <span className="block font-semibold text-amber-700">Publishing requires Main Admin settings permission.</span>} Both draft and publish require 30 complete questions under the current server policy. Drafts are hidden from students. Published content is immutable. The server checks duplicate domain/week combinations and permissions.</p><div className="mt-5 flex flex-wrap justify-end gap-3"><button type="button" className={btn} disabled={saving || uncertain} onClick={() => void save("draft")}><Save size={16}/> Save draft</button><button type="button" className={primary} disabled={saving || uncertain || !canPublish} onClick={() => void save("published")}><Send size={16}/> {saving ? "Saving…" : "Publish assessment"}</button></div></section>
    </fieldset></form>}
  </div></main>;
}
