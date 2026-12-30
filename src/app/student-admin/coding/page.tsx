"use client";
import { ProblemPdf, AssignmentUpload } from "@/app/AssignmentViewer";
import { assignmentTitle } from "@/lib/assignment-pdf";

import { useEffect, useState, useRef, type FormEvent } from "react";

type UnknownRecord = Record<string, unknown>;
const API_URL = "/api/student-admin/coding";
const REQUEST_TIMEOUT = 25000;
const PAGE_SIZE = 10;
const FRESHNESS_MS = 120000;
const PLANS = [{code:"ONE_MONTH",days:30,price:499},{code:"THREE_MONTHS",days:90,price:999},{code:"SIX_MONTHS",days:180,price:1699}] as const;
const validId = (value: string) => /^[a-f0-9]{24}$/i.test(value);
const INPUT = "mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100";
const BUTTON = "rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold disabled:opacity-40";
const PRIMARY = BUTTON + " bg-blue-600 text-white";
const PANEL = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function record(value: unknown): UnknownRecord {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function text(
  value: unknown,
  fallback = "",
  maxLength = 12000,
): string {
  if (typeof value !== "string") return fallback;

  const cleaned = value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLength);

  return cleaned || fallback;
}

function numberValue(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (typeof value === "string" && !value.trim()) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : null;
}

function integer(value: unknown): number | null {
  const parsed = numberValue(value);

  return parsed !== null && Number.isSafeInteger(parsed)
    ? parsed
    : null;
}

function validDate(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : null;
}

function dateLabel(value: string | null): string {
  if (!value) return "Not available";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Not available";
  }

  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function normalizeKey(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

async function requestJson(
  url: string,
  options: RequestInit = {},
  externalSignal?: AbortSignal,
): Promise<UnknownRecord> {
  const controller = new AbortController();

  let timedOut = false;

  const abort = () => controller.abort();

  if (externalSignal?.aborted) {
    controller.abort();
  }

  externalSignal?.addEventListener("abort", abort, {
    once: true,
  });

  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT);

  try {
    const headers = new Headers(options.headers);

    headers.set("Accept", "application/json");

    const response = await fetch(url, {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers,
      signal: controller.signal,
    });

    const payload = record(
      await response.json().catch(() => null),
    );

    if (!response.ok || payload.success !== true) {
      const defaultMessage =
        response.status === 401
          ? "Your session has expired."
          : response.status === 403
            ? "Main Admin authorization is required."
            : response.status === 409
              ? "A conflicting record already exists."
              : response.status === 429
                ? "Too many requests. Please try again later."
                : `Request failed (${response.status}).`;

      throw new ApiError(
        text(payload.message, defaultMessage, 500),
        response.status,
      );
    }

    return payload;
  } catch (error) {
    if (timedOut) {
      throw new ApiError(
        "The request timed out. Refresh before retrying a write operation.",
        408,
      );
    }

    throw error;
  } finally {
    window.clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", abort);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "An unexpected error occurred.";
}

function isAuthorizationError(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    (error.status === 401 || error.status === 403)
  );
}


const blank = { title:"", track:"", topic:"", language:"", difficulty:"easy", dayNumber:"1", problemStatement:"", inputFormat:"", outputFormat:"", constraints:"", sampleInput:"", sampleOutput:"", starterCode:"", explanation:"" };
type Draft = typeof blank;
function languages(domain: string) {
  const key = normalizeKey(domain);
  return /full stack|fullstack|mern/.test(key) ? ["JavaScript","TypeScript","SQL",...(/java/.test(key)?["Java"]:[])] : /java/.test(key)?["Java","SQL"]: /python|data science|machine learning|artificial intelligence|data analy/.test(key)?["Python","SQL"]: /backend|back end|software/.test(key)?["JavaScript","TypeScript","Java","Python","C","C++","SQL"]:[];
}
function rows(value: unknown): UnknownRecord[] { return Array.isArray(value)?value.map(record):[]; }
function id(row: UnknownRecord) { return text(row.id ?? row._id); }
function reviewable(row: UnknownRecord) {
  return row.isLatestAttempt === true && row.reviewStatus === "not-reviewed" && (row.totalTestCases === 0 && row.maxScore === 0 ? row.status === "submitted" && row.evaluationStatus === "pending" : ["completed","failed"].includes(text(row.evaluationStatus)));
}
function ReviewOutput({language,sourceCode}:{language:string;sourceCode:string}){
  const [output,setOutput]=useState("");
  const [running,setRunning]=useState(false);
  const [input,setInput]=useState("");
  if(!["JavaScript","TypeScript"].includes(language))return null;
  async function run(){
    setRunning(true);
    try{
      const {runBrowserCoding}=await import("@/lib/coding-runtime");
      const result=await runBrowserCoding({language,sourceCode,input});
      setOutput([result.verdict==="accepted"?"Execution completed":result.verdict,result.stdout,result.stderr,result.compileOutput].filter(Boolean).join("\n"));
    }catch{setOutput("Preview unavailable.");}
    finally{setRunning(false)}
  }
  return <section className="space-y-2">
    <textarea className={INPUT} placeholder="Custom input" aria-label="Custom input" value={input} onChange={event=>setInput(event.target.value)}/>
    <button className={BUTTON} disabled={running} onClick={()=>void run()}>{running?"Running…":"Run isolated preview"}</button>
    {output&&<pre role="log" className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-950 p-4 text-white">{output}</pre>}
  </section>;
}

export default function CodingPage() {
  const [overview,setOverview] = useState(true);
  const [pdf,setPdf] = useState<File|null>(null);
  const [tab,setTab] = useState<"questions"|"submissions">("questions");
  const [data,setData] = useState<UnknownRecord>({});
  const [submissions,setSubmissions] = useState<UnknownRecord>({});
  const [page,setPage] = useState(1);
  const [reviewPage,setReviewPage] = useState(1);
  const [refresh,setRefresh] = useState(0);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  const [draft,setDraft] = useState<Draft>(blank);
  const [editing,setEditing] = useState<UnknownRecord|null>(null);
  const [formOpen,setFormOpen] = useState(false);
  const [selected,setSelected] = useState<UnknownRecord|null>(null);
  const [reason,setReason] = useState("");
  const [search,setSearch] = useState("");
  const [query,setQuery] = useState("");
  const [domain,setDomain] = useState("");
  const [plan,setPlan] = useState("");
  const [status,setStatus] = useState("");
  const [day,setDay] = useState("");
  const [loadedKey,setLoadedKey] = useState("");
  const [loadedAt,setLoadedAt] = useState(0);
  const [uncertain,setUncertain] = useState(false);
  const workspaceFresh = useRef(false);
  const snapshotKey = JSON.stringify([page,reviewPage,refresh,tab,query,domain,plan,status,day]);
  const policy = record(data.policy);
  const canReview = record(data.capabilities).manualReview === true && record(record(data.viewer).effectivePermissions).evaluateInternshipCoding === true;
  const dirty = formOpen || (selected !== null && reason.trim().length > 0);
  useEffect(()=>{const guard=(event:BeforeUnloadEvent)=>{if(dirty||busy){event.preventDefault();event.returnValue="";}};window.addEventListener("beforeunload",guard);return()=>window.removeEventListener("beforeunload",guard);},[dirty,busy]);
  const viewer = record(data.viewer);
  const permissions = record(viewer.effectivePermissions);
  const capabilities = record(data.capabilities);
  const allowed = viewer.mainAdminApproved === true && permissions.internships === true && permissions.manageInternshipCoding === true && capabilities.mainAdminPermissionValidation === true && policy.scheduleScope === "shared" && policy.reviewMode === "manual" && policy.automaticProgressSynchronization === false && PLANS.every(p=>record(policy.requiredDailyChallenges)[p.code]===p.days && rows(data.plans).some(r=>r.code===p.code&&r.durationDays===p.days&&r.amount===p.price));
  const domains = rows(data.domains);
  const codes=domains.find(row=>row.name===draft.track)?.eligiblePlanCodes;
  const lastDay=Math.max(0,...PLANS.filter(p=>Array.isArray(codes)&&codes.includes(p.code)).map(p=>p.days));
  const questions = rows(data.questions);
  const stats = record(data.stats);
  useEffect(()=>{
    const controller = new AbortController();
    const params = new URLSearchParams({page:String(page),limit:String(PAGE_SIZE)});
    if(query) params.set("search",query);
    if(domain) params.set("track",domain);
    if(plan) params.set("planCode",plan);
    if(status) params.set("status",status);
    if(day) params.set("dayNumber",day);
    async function load() {
      setLoading(true); setError(""); setSelected(null); setLoadedKey("");
      try {
        if(tab!=="submissions") {
          const result = record((await requestJson(`${API_URL}?${params}`,{},controller.signal)).data);
          if(controller.signal.aborted) return;
          setData(result);
        } else {
          const result2 = await requestJson(`${API_URL}?view=submissions&page=${reviewPage}&limit=${PAGE_SIZE}`,{},controller.signal);
          if(!controller.signal.aborted) setSubmissions(record(result2.data));
        }
        if(!controller.signal.aborted){setLoadedKey(snapshotKey);setLoadedAt(Date.now());setUncertain(false);}
      } catch(e) {
        if(!controller.signal.aborted) {setError(errorMessage(e));setData({});setSubmissions({});setTab("questions");setOverview(true);}
      } finally {if(!controller.signal.aborted) setLoading(false);}
    }
    void load();
    return ()=>controller.abort();
  },[page,reviewPage,refresh,tab,query,domain,plan,status,day,snapshotKey]);
  useEffect(()=>{if(!loadedAt)return;workspaceFresh.current=true;const timer=window.setTimeout(()=>{workspaceFresh.current=false},FRESHNESS_MS);return()=>window.clearTimeout(timer);},[loadedAt]);
  async function mutate(method:string,body:UnknownRecord,message:string) {
    if(lock.current || !allowed || loading || uncertain || loadedKey!==snapshotKey) return;
    if(!workspaceFresh.current || !navigator.onLine){setError("Refresh the workspace while online before making changes.");return;}
    if(body.action==="review-submission"&&!canReview)return;
    if(body.action!=="create-question"&&!validId(text(body.id)))return;
    if(body.action==="publish-question"&&capabilities.questionPublication!==true)return;
    if(body.action==="archive-question"&&capabilities.questionArchiving!==true)return;
    lock.current=true;setBusy(true);setError("");setNotice("");
    try {
      if (pdf && (body.action==="create-question" || body.action==="update-question")) {
        const bytes = new Uint8Array(await pdf.arrayBuffer());
        let binary="";
        for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        body.pdfUpload={fileName:pdf.name,contentBase64:btoa(binary)};
      }
      const result = await requestJson(API_URL,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const saved=record(result.data); if(body.action==="review-submission" ? saved.id!==body.id||saved.reviewStatus!==body.decision : !validId(id(record(saved.question)))) throw new Error("Server confirmation incomplete. Refresh before retrying.");
      if(body.action==="create-question"){setPage(1);setDay("");setDomain("");setQuery("");setSearch("");setStatus("");setPlan("");}
      setPdf(null);setNotice(message);setFormOpen(false);setSelected(null);setRefresh(v=>v+1);
    } catch(e) {
      setError(errorMessage(e));
      setUncertain(true);setLoadedKey("");
      if(isAuthorizationError(e)) {setData({});setSelected(null);setFormOpen(false);}
    } finally {lock.current=false;setBusy(false);}
  }
  function edit(row:UnknownRecord) {
    if(disabled||row.scheduleScope!=="shared"||row.status!=="draft"||!validId(id(row))||!integer(row.version))return;
    setPdf(null);setEditing(row);
    setDraft(Object.fromEntries(Object.entries(blank).map(([k,v])=>[k,k==="dayNumber"?String(row[k]??1):typeof row[k]==="string"?row[k]:v])) as Draft);
    setFormOpen(true);
  }
  function save(event:FormEvent) {
    event.preventDefault();
    if(!languages(draft.track).includes(draft.language)) {setError("Select a language supported by the domain.");return;}
    const dayNumber=Number(draft.dayNumber);
    if(!Number.isInteger(dayNumber)||dayNumber<1||dayNumber>lastDay) {setError("Invalid day.");return;}
    if(!domains.some(d=>text(d.name)===draft.track)||(!pdf&&!editing)){setError("Choose an active domain and problem PDF.");return;}
    const question={...draft,dayNumber,points:0,scheduleScope:"shared",allowResubmission:true,maxAttempts:0};
    if(pdf || editing?.pdfName){
      question.title=draft.title.trim()||assignmentTitle(pdf?.name??"","Coding problem");
      question.topic="Coding challenge";
      question.problemStatement="Follow the attached coding problem PDF for all requirements.";
    }
    void mutate(editing?"PATCH":"POST",editing?{action:"update-question",id:id(editing),expectedVersion:editing.version,question}:{action:"create-question",question},"Draft saved.");
  }
  async function openReview(row:UnknownRecord) {
    if(lock.current||disabled||!validId(id(row)))return;
    lock.current=true;setBusy(true);setSelected(null);setReason("");setError("");
    try {
      const result=await requestJson(`${API_URL}?view=submissions&id=${encodeURIComponent(id(row))}`);
      const detail=record(record(result.data).submission);if(id(detail)!==id(row))throw new Error("Submission identity mismatch.");setSelected(detail);
    } catch(e) {setError(errorMessage(e));if(isAuthorizationError(e))setData({});}
    finally {lock.current=false;setBusy(false);}
  }
  const disabled=busy||loading||!allowed||uncertain||loadedKey!==snapshotKey;
  const pagination=record(tab==="questions"?data.pagination:submissions.pagination);
  const current=tab==="questions"?page:reviewPage;
  const setCurrent=tab==="questions"?setPage:setReviewPage;
  return <main className="min-h-screen space-y-5 bg-slate-50 p-4 text-slate-900 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-linear-to-br from-slate-950 via-blue-950 to-blue-700 p-6 text-white"><div><p className="text-xs font-semibold uppercase tracking-widest text-blue-200">Training & Evaluation</p><h1 className="mt-2 text-3xl font-bold tracking-tight">Coding</h1><p className="mt-2 text-sm text-blue-100">Schedule daily problems and review student solutions.</p></div><div className="flex gap-2"><button className={BUTTON+" bg-white text-blue-900"} disabled={busy} onClick={()=>{if(!dirty||window.confirm("Refresh the workspace?"))setRefresh(v=>v+1);}}>Refresh</button></div></header>
    {uncertain&&<p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">Write outcome needs confirmation. Refresh and inspect the record before retrying.</p>}
    {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {overview&&<div className="grid gap-3 sm:grid-cols-3">{[["Total questions","totalQuestions"],["Published","publishedQuestions"],["Drafts","draftQuestions"]].map(([label,key])=><div className={PANEL} key={key}><p className="text-sm text-slate-500">{label}</p><p className="text-2xl font-bold">{integer(stats[key])??"—"}</p></div>)}</div>}
    <nav aria-label="Coding sections" className="flex flex-wrap gap-2">
      <button className={overview?PRIMARY:BUTTON} disabled={busy} onClick={()=>{setOverview(true);setFormOpen(false);setTab("questions")}}>Overview</button>
      <button className={!overview&&!formOpen&&tab==="questions"?PRIMARY:BUTTON} disabled={busy} onClick={()=>{setOverview(false);setFormOpen(false);setTab("questions")}}>Library</button>
      <button className={formOpen?PRIMARY:BUTTON} disabled={disabled||formOpen} onClick={()=>{setOverview(false);setPdf(null);setEditing(null);setDraft(blank);setFormOpen(true);setTab("questions")}}>Create</button>
      <button className={tab==="submissions"?PRIMARY:BUTTON} disabled={busy||!canReview} onClick={()=>{setOverview(false);setFormOpen(false);setTab("submissions")}}>Submissions</button>
    </nav>
    {overview&&allowed&&<section className={PANEL}><h2 className="font-semibold">Daily coding curriculum</h2>
      {domains.map(row=><div className="mt-3 flex justify-between border-t border-slate-100 pt-3" key={text(row.key)}><span>{text(row.name)}</span><span className="text-sm text-blue-700">{languages(text(row.name)).join(" · ")||"No language configured"}</span></div>)}
      {!domains.length&&<p>No active internship domains available.</p>}</section>}
    {loading&&<p role="status">Loading coding workspace…</p>}
    {!loading&&!allowed&&<p className={PANEL}>Main Admin authorization is required.</p>}
    {allowed&&!overview&&tab==="questions"&&<>
      {formOpen&&<form className={PANEL+" space-y-4"} onSubmit={save}>
        <h2 className="text-xl font-bold">{editing?"Edit draft":"Daily coding problem"}</h2>
        <p className="text-sm text-slate-500">Include the problem, constraints and sample input and output in one PDF.</p>
        {!domains.length&&<p role="status">No active domains available.</p>}{draft.track&&!languages(draft.track).length&&<p role="alert">No languages configured for this domain.</p>}<fieldset disabled={disabled} className="grid gap-4 md:grid-cols-2">
          <label>Domain<select className={INPUT} required disabled={!!editing} value={draft.track} onChange={e=>setDraft(v=>({...v,track:e.target.value,language:""}))}><option value="">Select domain</option>{domains.map(d=><option key={text(d.name)}>{text(d.name)}</option>)}</select></label>
          <label>Language<select className={INPUT} required value={draft.language} onChange={e=>setDraft(v=>({...v,language:e.target.value}))}><option value="">Select language</option>{languages(draft.track).map(l=><option key={l}>{l}</option>)}</select></label>
          <label>Day<input className={INPUT} type="number" min={1} max={lastDay||180} required disabled={!!editing||!lastDay} value={draft.dayNumber} onChange={e=>setDraft(v=>({...v,dayNumber:e.target.value}))}/></label>
          <label>Problem title (optional)<input className={INPUT} minLength={5} maxLength={180} placeholder={pdf?assignmentTitle(pdf.name,"Coding problem"):"Use PDF filename"} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
          <AssignmentUpload label="Problem PDF" file={pdf} change={setPdf} existing={text(editing?.pdfName)}/>
          {!pdf&&editing?.pdfName?<ProblemPdf src={API_URL+"?view=pdf&id="+id(editing)}/>:null}
          {editing&&!editing.pdfName&&!pdf&&<label>Legacy instructions<textarea className={INPUT} value={draft.problemStatement} onChange={e=>setDraft({...draft,problemStatement:e.target.value})}/></label>}
        </fieldset><div className="flex gap-2"><button className={PRIMARY} disabled={disabled||!lastDay||!draft.track||!draft.language||(!pdf&&!editing)}>Save draft</button><button type="button" className={BUTTON} disabled={busy} onClick={()=>setFormOpen(false)}>Cancel</button></div>
      </form>}
      {!formOpen&&<><form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(busy||formOpen)return;setPage(1);setQuery(search.normalize("NFKC").trim());}}><input aria-label="Search questions" className={INPUT+" max-w-xs"} maxLength={100} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search questions"/><button className={BUTTON} disabled={busy}>Search</button><select aria-label="Filter domain" disabled={busy||formOpen} className={INPUT+" max-w-xs"} value={domain} onChange={e=>{setDomain(e.target.value);setPage(1);}}><option value="">All domains</option>{domains.map(d=><option key={text(d.name)}>{text(d.name)}</option>)}</select><select aria-label="Filter plan" className={INPUT+" max-w-xs"} disabled={busy||formOpen} value={plan} onChange={e=>{setPlan(e.target.value);setDay("");setPage(1);}}><option value="">All plans</option>{PLANS.map(p=><option key={p.code} value={p.code}>{p.days} days</option>)}</select><select aria-label="Filter status" className={INPUT+" max-w-xs"} disabled={busy||formOpen} value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="">All statuses</option>{["draft","published","archived"].map(v=><option key={v}>{v}</option>)}</select><select aria-label="Filter day" className={INPUT+" max-w-xs"} disabled={busy||formOpen} value={day} onChange={e=>{setDay(e.target.value);setPage(1);}}><option value="">All days</option>{Array.from({length:PLANS.find(p=>p.code===plan)?.days??180},(_,i)=><option key={i+1} value={i+1}>Day {i+1}</option>)}</select></form>
      <section className={PANEL+" space-y-3"}>{!questions.length&&!loading&&<p>No questions found.</p>}{questions.map(q=><article key={id(q)} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap justify-between gap-2"><div><p className="text-xs text-blue-600">Day {text(String(q.dayNumber??"—"))} · {text(q.track)} · {text(q.language)}</p><h3 className="font-semibold">{text(q.title)}</h3><p className={"mt-2 inline-flex rounded-full px-3 py-1 text-xs font-semibold capitalize "+(q.status==="published"?"bg-emerald-50 text-emerald-800":q.status==="draft"?"bg-amber-50 text-amber-800":"bg-slate-100 text-slate-600")}>{text(q.status)} · {text(q.scheduleScope)==="shared"?"Shared":"Legacy plan"}</p></div>{!!q.pdfName&&<ProblemPdf src={API_URL+"?view=pdf&id="+id(q)}/>}{q.status==="draft"&&<div className="flex flex-wrap gap-2">{q.scheduleScope==="shared"&&<button className={BUTTON} disabled={disabled||formOpen} onClick={()=>edit(q)}>Edit</button>}{q.scheduleScope==="shared"&&capabilities.questionPublication===true&&<button className={PRIMARY} disabled={disabled||formOpen} onClick={()=>{if(window.confirm("Publish this question? Published questions are locked."))void mutate("PATCH",{action:"publish-question",id:id(q),expectedVersion:q.version},"Question published.");}}>Publish</button>}{capabilities.questionArchiving===true&&<button className={BUTTON} disabled={disabled||formOpen} onClick={()=>{if(window.confirm("Archive this draft?"))void mutate("PATCH",{action:"archive-question",id:id(q),expectedVersion:q.version},"Draft archived.");}}>Archive</button>}</div>}</div>{!q.pdfName&&<details className="mt-2"><summary className="cursor-pointer text-sm text-blue-600">Instructions</summary><p className="mt-2 whitespace-pre-wrap text-sm">{text(q.problemStatement)}</p></details>}</article>)}</section>
      </>}
    </>}
    {allowed&&tab==="submissions"&&<section className={PANEL+" space-y-3"}><h2 className="font-bold">Latest student submissions</h2>{!rows(submissions.submissions).length&&!loading&&<p>No submissions found.</p>}{rows(submissions.submissions).map(r=><article key={id(r)} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"><div><h3 className="font-semibold">{text(r.questionTitle)}</h3><p className="text-sm">{text(r.studentName)} · {text(r.dashboardStudentId)} · {text(r.language)}</p><p className="text-xs text-slate-500">{r.reviewStatus==="not-reviewed"?"Pending review":text(r.reviewStatus)} · Attempt {integer(r.attemptNumber)??"—"} · {dateLabel(validDate(r.submittedAt))}</p></div><button className={BUTTON} disabled={disabled} onClick={()=>void openReview(r)}>View answer</button></article>)}
      {selected&&<article className="space-y-3 rounded-xl border p-4"><div className="flex justify-between"><h3 className="font-bold">{text(selected.questionTitle)} — {text(selected.studentName)}</h3><button className={BUTTON} disabled={busy} onClick={()=>setSelected(null)}>Close</button></div><p>{text(selected.dashboardStudentId)} · {text(selected.track)} · Day {String(selected.dayNumber)}</p>{!!selected.hasPdf&&<ProblemPdf src={API_URL+"?view=pdf&id="+text(selected.questionId)}/>}<details><summary>Attempt history</summary>{rows(selected.history).map(item=><p key={String(item.attemptNumber)}>Attempt {String(item.attemptNumber)} · {text(item.reviewStatus)} {text(item.reviewNotes)}</p>)}</details><pre className="max-h-[500px] overflow-auto rounded-xl bg-slate-900 p-4 text-sm text-slate-100">{typeof selected.sourceCode==="string"?selected.sourceCode:"Source unavailable"}</pre><ReviewOutput key={id(selected)} language={text(selected.language)} sourceCode={String(selected.sourceCode??"")}/><p className="whitespace-pre-wrap text-sm">{text(selected.reviewNotes)}</p>{canReview&&reviewable(selected)&&typeof selected.sourceCode==="string"&&<><label className="block">Review feedback (required for rejection)<textarea className={INPUT} maxLength={5000} value={reason} disabled={disabled} onChange={e=>setReason(e.target.value)}/></label><div className="flex gap-2"><button className={PRIMARY} disabled={disabled||!(selected.totalTestCases===0&&selected.maxScore===0||selected.status==="accepted")} onClick={()=>{if(window.confirm("Approve this answer?"))void mutate("PATCH",{action:"review-submission",id:id(selected),decision:"approved",reason:reason.trim()},"Answer approved.");}}>Approve</button><button className={BUTTON+" text-rose-700"} disabled={disabled||!reason.trim()} onClick={()=>{if(window.confirm("Reject this answer? Resubmission remains subject to the original challenge policy."))void mutate("PATCH",{action:"review-submission",id:id(selected),decision:"rejected",reason:reason.trim()},"Answer rejected.");}}>Reject</button></div></>}</article>}
    </section>}
    {allowed&&!overview&&!formOpen&&<footer className="flex items-center justify-between"><button className={BUTTON} disabled={disabled||formOpen||current<=1} onClick={()=>setCurrent(v=>v-1)}>Previous</button><span className="text-sm">Page {current} of {integer(pagination.totalPages)??1}</span><button className={BUTTON} disabled={disabled||formOpen||current>=(integer(pagination.totalPages)??1)} onClick={()=>setCurrent(v=>v+1)}>Next</button></footer>}
  </main>;
}
