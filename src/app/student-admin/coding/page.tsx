"use client";

import { useEffect, useState, useRef, type FormEvent } from "react";

type UnknownRecord = Record<string, unknown>;
const API_URL = "/api/student-admin/coding";
const REQUEST_TIMEOUT = 25000;
const PAGE_SIZE = 10;
const FRESHNESS_MS = 120000;
const PLANS = [{code:"ONE_MONTH",days:30,price:499},{code:"THREE_MONTHS",days:90,price:999},{code:"SIX_MONTHS",days:180,price:1699}] as const;
const validId = (value: string) => /^[a-f0-9]{24}$/i.test(value);
const INPUT = "w-full rounded-xl border border-slate-200 bg-white p-3 text-sm disabled:bg-slate-100";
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
export default function CodingPage() {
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
        const result = record((await requestJson(`${API_URL}?${params}`,{},controller.signal)).data);
        if(controller.signal.aborted) return;
        setData(result);
        if(tab==="submissions") {
          const result2 = await requestJson(`${API_URL}?view=submissions&page=${reviewPage}&limit=${PAGE_SIZE}`,{},controller.signal);
          if(!controller.signal.aborted) setSubmissions(record(result2.data));
        }
        if(!controller.signal.aborted){setLoadedKey(snapshotKey);setLoadedAt(Date.now());setUncertain(false);}
      } catch(e) {
        if(!controller.signal.aborted) {setError(errorMessage(e));setData({});setSubmissions({});}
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
      const result = await requestJson(API_URL,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const saved=record(result.data); if(body.action==="review-submission" ? saved.id!==body.id||saved.reviewStatus!==body.decision : !validId(id(record(saved.question)))) throw new Error("Server confirmation incomplete. Refresh before retrying.");
      setNotice(message);setFormOpen(false);setSelected(null);setRefresh(v=>v+1);
    } catch(e) {
      setError(errorMessage(e));
      setUncertain(true);setLoadedKey("");
      if(isAuthorizationError(e)) {setData({});setSelected(null);setFormOpen(false);}
    } finally {lock.current=false;setBusy(false);}
  }
  function edit(row:UnknownRecord) {
    if(disabled||row.scheduleScope!=="shared"||row.status!=="draft"||!validId(id(row))||!integer(row.version))return;
    setEditing(row);
    setDraft(Object.fromEntries(Object.entries(blank).map(([k,v])=>[k,k==="dayNumber"?String(row[k]??1):typeof row[k]==="string"?row[k]:v])) as Draft);
    setFormOpen(true);
  }
  function save(event:FormEvent) {
    event.preventDefault();
    if(!languages(draft.track).includes(draft.language)) {setError("Select a language supported by the domain.");return;}
    const dayNumber=Number(draft.dayNumber);
    if(!Number.isInteger(dayNumber)||dayNumber<1||dayNumber>180) {setError("Invalid day.");return;}
    if(!domains.some(d=>text(d.name)===draft.track)||draft.title.trim().length<5||draft.topic.trim().length<2||draft.problemStatement.trim().length<20||Object.values(draft).some(v=>/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v))){setError("Check the domain and required question fields.");return;}
    const question={...draft,dayNumber,points:0,scheduleScope:"shared",allowResubmission:true,maxAttempts:0};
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
  return <main className="mx-auto max-w-7xl space-y-5 p-4 text-slate-800 md:p-6">
    <header className={PANEL+" flex flex-wrap items-center justify-between gap-3 bg-gradient-to-br from-blue-50 to-white"}><div><p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Training & Evaluation</p><h1 className="text-2xl font-bold">Coding Management</h1><p className="text-sm text-slate-500">Daily challenges and manual solution review</p></div><div className="flex gap-2"><button className={BUTTON} disabled={busy} onClick={()=>{if(!dirty||window.confirm("Refresh the workspace?"))setRefresh(v=>v+1);}}>Refresh</button><button className={PRIMARY} disabled={disabled||formOpen} onClick={()=>{setEditing(null);setDraft(blank);setFormOpen(true);setTab("questions");}}>Create question</button></div></header>
    {uncertain&&<p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">Write outcome needs confirmation. Refresh and inspect the record before retrying.</p>}
    {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <div className="grid gap-3 sm:grid-cols-3">{[["Total questions","totalQuestions"],["Published","publishedQuestions"],["Drafts","draftQuestions"]].map(([label,key])=><div className={PANEL} key={key}><p className="text-sm text-slate-500">{label}</p><p className="text-2xl font-bold">{integer(stats[key])??"—"}</p></div>)}</div>
    <section className="grid gap-3 md:grid-cols-3">{PLANS.map(p=><div key={p.code} className={PANEL}><p className="text-xs font-semibold uppercase tracking-wide text-blue-600">{p.days} day plan</p><p className="mt-2 text-xl font-bold">₹{p.price.toLocaleString("en-IN")}</p><p className="text-sm text-slate-500">{p.days} daily coding challenges</p></div>)}</section>
    <section className={PANEL}><h2 className="font-semibold">Shared curriculum policy</h2><p className="mt-2 text-sm text-slate-600">One challenge per domain and day. Manual review, unlimited resubmissions and no automatic code execution. Publication requires delegated Main Admin settings permission; evaluation requires separate coding evaluation permission. Progress synchronization is not performed by this workspace.</p></section>
    <nav className="flex gap-2"><button className={tab==="questions"?PRIMARY:BUTTON} disabled={busy||formOpen} onClick={()=>setTab("questions")}>Questions</button><button className={tab==="submissions"?PRIMARY:BUTTON} disabled={busy||formOpen} onClick={()=>{setFormOpen(false);setTab("submissions");}}>Submission review</button></nav>
    {loading&&<p role="status">Loading coding workspace…</p>}
    {!loading&&!allowed&&<p className={PANEL}>Main Admin authorization is required.</p>}
    {allowed&&tab==="questions"&&<>
      {formOpen&&<form className={PANEL+" space-y-4"} onSubmit={save}>
        <h2 className="font-bold">{editing?"Edit draft":"Create daily question"}</h2>
        <p className="text-sm text-slate-500">One shared question per domain and day. Students unlock questions according to their internship duration.</p>
        <fieldset disabled={disabled} className="grid gap-3 md:grid-cols-2">
          <label>Domain<select className={INPUT} required disabled={!!editing} value={draft.track} onChange={e=>setDraft(v=>({...v,track:e.target.value,language:""}))}><option value="">Select domain</option>{domains.map(d=><option key={text(d.name)}>{text(d.name)}</option>)}</select></label>
          <label>Language<select className={INPUT} required value={draft.language} onChange={e=>setDraft(v=>({...v,language:e.target.value}))}><option value="">Select language</option>{languages(draft.track).map(l=><option key={l}>{l}</option>)}</select></label>
          <label>Day<input className={INPUT} type="number" min={1} max={180} required disabled={!!editing} value={draft.dayNumber} onChange={e=>setDraft(v=>({...v,dayNumber:e.target.value}))}/></label>
          <label>Difficulty<select className={INPUT} value={draft.difficulty} onChange={e=>setDraft(v=>({...v,difficulty:e.target.value}))}>{["easy","medium","hard"].map(d=><option key={d}>{d}</option>)}</select></label>
          <label>Title<input className={INPUT} required minLength={5} maxLength={180} value={draft.title} onChange={e=>setDraft(v=>({...v,title:e.target.value}))}/></label>
          <label>Topic<input className={INPUT} required minLength={2} maxLength={100} value={draft.topic} onChange={e=>setDraft(v=>({...v,topic:e.target.value}))}/></label>
          {([["problemStatement","Instructions",12000],["inputFormat","Input format",3000],["outputFormat","Output format",3000],["constraints","Constraints",3000],["sampleInput","Sample input",5000],["sampleOutput","Sample output",5000],["starterCode","Starter code",20000],["explanation","Explanation",5000]] as const).map(([key,label,max])=><label key={key} className={key==="problemStatement"?"md:col-span-2":""}>{label}<textarea className={INPUT} rows={key==="problemStatement"?6:3} required={key==="problemStatement"} minLength={key==="problemStatement"?20:undefined} maxLength={max} value={draft[key]} onChange={e=>setDraft(v=>({...v,[key]:e.target.value}))}/></label>)}
        </fieldset><p className="text-xs text-slate-500">PDF upload is not available yet. Enter instructions above.</p><div className="flex gap-2"><button className={PRIMARY} disabled={disabled}>Save draft</button><button type="button" className={BUTTON} disabled={busy} onClick={()=>setFormOpen(false)}>Cancel</button></div>
      </form>}
      <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(busy||formOpen)return;setPage(1);setQuery(search.normalize("NFKC").trim());}}><input aria-label="Search questions" className={INPUT+" max-w-xs"} maxLength={100} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search questions"/><button className={BUTTON} disabled={busy}>Search</button><select aria-label="Filter domain" disabled={busy||formOpen} className={INPUT+" max-w-xs"} value={domain} onChange={e=>{setDomain(e.target.value);setPage(1);}}><option value="">All domains</option>{domains.map(d=><option key={text(d.name)}>{text(d.name)}</option>)}</select><select aria-label="Filter plan" className={INPUT+" max-w-xs"} disabled={busy||formOpen} value={plan} onChange={e=>{setPlan(e.target.value);setDay("");setPage(1);}}><option value="">All plans</option>{PLANS.map(p=><option key={p.code} value={p.code}>{p.days} days</option>)}</select><select aria-label="Filter status" className={INPUT+" max-w-xs"} disabled={busy||formOpen} value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="">All statuses</option>{["draft","published","archived"].map(v=><option key={v}>{v}</option>)}</select><select aria-label="Filter day" className={INPUT+" max-w-xs"} disabled={busy||formOpen} value={day} onChange={e=>{setDay(e.target.value);setPage(1);}}><option value="">All days</option>{Array.from({length:PLANS.find(p=>p.code===plan)?.days??180},(_,i)=><option key={i+1} value={i+1}>Day {i+1}</option>)}</select></form>
      <section className={PANEL+" space-y-3"}>{!questions.length&&!loading&&<p>No questions found.</p>}{questions.map(q=><article key={id(q)} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap justify-between gap-2"><div><p className="text-xs text-blue-600">Day {text(String(q.dayNumber??"—"))} · {text(q.track)} · {text(q.language)}</p><h3 className="font-semibold">{text(q.title)}</h3><p className="text-xs text-slate-500">{text(q.status)} · {text(q.scheduleScope)==="shared"?"Shared":"Legacy plan"}</p></div>{q.status==="draft"&&<div className="flex flex-wrap gap-2">{q.scheduleScope==="shared"&&<button className={BUTTON} disabled={disabled||formOpen} onClick={()=>edit(q)}>Edit</button>}{q.scheduleScope==="shared"&&capabilities.questionPublication===true&&<button className={PRIMARY} disabled={disabled||formOpen} onClick={()=>{if(window.confirm("Publish this question? Published questions are locked."))void mutate("PATCH",{action:"publish-question",id:id(q),expectedVersion:q.version},"Question published.");}}>Publish</button>}{capabilities.questionArchiving===true&&<button className={BUTTON} disabled={disabled||formOpen} onClick={()=>{if(window.confirm("Archive this draft?"))void mutate("PATCH",{action:"archive-question",id:id(q),expectedVersion:q.version},"Draft archived.");}}>Archive</button>}</div>}</div><details className="mt-2"><summary className="cursor-pointer text-sm text-blue-600">Instructions</summary><p className="mt-2 whitespace-pre-wrap text-sm">{text(q.problemStatement)}</p></details></article>)}</section>
    </>}
    {allowed&&tab==="submissions"&&<section className={PANEL+" space-y-3"}><h2 className="font-bold">Latest student submissions</h2>{!rows(submissions.submissions).length&&!loading&&<p>No submissions found.</p>}{rows(submissions.submissions).map(r=><article key={id(r)} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"><div><h3 className="font-semibold">{text(r.questionTitle)}</h3><p className="text-sm">{text(r.studentName)} · {text(r.dashboardStudentId)} · {text(r.language)}</p><p className="text-xs text-slate-500">{r.reviewStatus==="not-reviewed"?"Pending review":text(r.reviewStatus)} · Attempt {integer(r.attemptNumber)??"—"} · {dateLabel(validDate(r.submittedAt))}</p></div><button className={BUTTON} disabled={disabled} onClick={()=>void openReview(r)}>View answer</button></article>)}
      {selected&&<article className="space-y-3 rounded-xl border p-4"><div className="flex justify-between"><h3 className="font-bold">{text(selected.questionTitle)} — {text(selected.studentName)}</h3><button className={BUTTON} disabled={busy} onClick={()=>setSelected(null)}>Close</button></div><pre className="max-h-[500px] overflow-auto rounded-xl bg-slate-900 p-4 text-sm text-slate-100">{typeof selected.sourceCode==="string"?selected.sourceCode:"Source unavailable"}</pre><p className="whitespace-pre-wrap text-sm">{text(selected.reviewNotes)}</p>{canReview&&reviewable(selected)&&typeof selected.sourceCode==="string"&&<><label className="block">Review feedback (required for rejection)<textarea className={INPUT} maxLength={5000} value={reason} disabled={disabled} onChange={e=>setReason(e.target.value)}/></label><div className="flex gap-2"><button className={PRIMARY} disabled={disabled||!(selected.totalTestCases===0&&selected.maxScore===0||selected.status==="accepted")} onClick={()=>{if(window.confirm("Approve this answer?"))void mutate("PATCH",{action:"review-submission",id:id(selected),decision:"approved",reason:reason.trim()},"Answer approved.");}}>Approve</button><button className={BUTTON+" text-rose-700"} disabled={disabled||!reason.trim()} onClick={()=>{if(window.confirm("Reject this answer? Resubmission remains subject to the original challenge policy."))void mutate("PATCH",{action:"review-submission",id:id(selected),decision:"rejected",reason:reason.trim()},"Answer rejected.");}}>Reject</button></div></>}</article>}
    </section>}
    {allowed&&<footer className="flex items-center justify-between"><button className={BUTTON} disabled={disabled||formOpen||current<=1} onClick={()=>setCurrent(v=>v-1)}>Previous</button><span className="text-sm">Page {current} of {integer(pagination.totalPages)??1}</span><button className={BUTTON} disabled={disabled||formOpen||current>=(integer(pagination.totalPages)??1)} onClick={()=>setCurrent(v=>v+1)}>Next</button></footer>}
  </main>;
}
