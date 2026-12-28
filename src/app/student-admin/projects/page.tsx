"use client";



import Link from "next/link";

import { useEffect, useState, useRef, type FormEvent } from "react";



const API = "/api/student-admin/projects";

const LIMIT = 20;

const PLAN_RULES: Record<string, { days: number; amount: number }> = { ONE_MONTH: { days: 30, amount: 499 }, THREE_MONTHS: { days: 90, amount: 999 }, SIX_MONTHS: { days: 180, amount: 1699 } };

const validPlan = (p: Plan) => Object.prototype.hasOwnProperty.call(PLAN_RULES, p.code) && PLAN_RULES[p.code].days === p.durationDays && PLAN_RULES[p.code].amount === p.amount && p.currency === "INR";

const validProjectId = (v: string) => /^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(v);

const nonnegative = (v: number) => Number.isSafeInteger(v) && v >= 0;

type Plan = { code: string; name: string; durationDays: number; amount: number; currency: string };

type Domain = { name: string; key: string; eligiblePlanCodes: string[] };

type Rubric = { criterion: string; description: string; maximumPoints: number };

type Milestone = { title: string; description: string; dueDay: number };

type Resource = { title: string; url: string };

type DocumentInfo = { fileName: string; sizeBytes: number; storageId?: string; sha256?: string };

type Draft = { projectType: "mini"|"final"; scheduleScope: "plan"|"shared"; title: string; description: string; instructions: string; domain: string; planCode: string; unlockDay: number; dueDay: number; sequence: number; difficulty: string; learningObjectives: string[]; deliverables: string[]; technologies: string[]; milestones: Milestone[]; resources: Resource[]; evaluationRubric: Rubric[]; maximumPoints: number; passingPoints: number; repositoryRequired: boolean; demoRequired: boolean; requiredForCompletion: boolean; allowResubmission: boolean; maximumAttempts: number };

type Project = Draft & { document?: DocumentInfo; projectId: string; version: number; status: string; updatedAt: string };

type Attempt = { zip?: DocumentInfo; status?: string; repositoryUrl?: string; demoUrl?: string; description: string; submittedAt: string; feedback?: string; score?: number };

type Submission = { submissionId: string; projectId: string; studentId: string; internId: string; domainKey: string; planCode: string; version: number; status: string; attempts: Attempt[] };

type Data = { capabilities?: { privateArchiveUpload?: boolean }; generatedAt?: string; projects?: Project[]; submissions?: Submission[]; domains: Domain[]; plans: Plan[]; permissions: { manage: boolean; evaluate: boolean; publish: boolean; archive: boolean }; pagination: { page: number; total: number; totalPages: number } };

type Editor = { draft: Draft; project?: Project };

const blank = (): Draft => ({ projectType:"final", scheduleScope:"shared", title: "", description: "", instructions: "", domain: "", planCode: "", unlockDay: 1, dueDay: 1, sequence: 1, difficulty: "beginner", learningObjectives: [], deliverables: [], technologies: [], milestones: [], resources: [], evaluationRubric: [], maximumPoints: 100, passingPoints: 40, repositoryRequired: false, demoRequired: false, requiredForCompletion: true, allowResubmission: true, maximumAttempts: 10 });

const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50";

const button = "rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed";

const primary = "rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed";

const panel = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";

const message = (e: unknown) => e instanceof Error ? e.message : "Request failed.";

const date = (s: string) => Number.isFinite(Date.parse(s)) ? new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—";

function safeUrl(value?: string) { try { const u = new URL(value ?? ""); return u.protocol === "https:" && !u.username && !u.password ? u.href : null; } catch { return null; } }

async function request<T>(query = "", method = "GET", body?: object, signal?: AbortSignal): Promise<T> {

  const controller = new AbortController();

  const abort = () => controller.abort();

  signal?.addEventListener("abort", abort, { once: true });

  if (signal?.aborted) abort();

  const timer = setTimeout(abort, 25000);

  try {

    const response = await fetch(API + query, { method, credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" }, body: body ? JSON.stringify(body) : undefined });

    const json = await response.json();

    if (!response.ok || json?.success !== true || !json.data) throw new Error(typeof json?.message === "string" ? json.message : `Request failed (${response.status}).`);

    return json.data as T;

  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }

}



const CHUNK = 2 * 1024 * 1024;

const DOCUMENT_API = API + "/document";

async function uploadPdf(file: File, progress: (n: number) => void): Promise<DocumentInfo> {

  const uploadId = crypto.randomUUID();

  const filename = file.name.replace(/[^a-zA-Z0-9 ._-]/g, "_").replace(/^[^a-zA-Z0-9]+/, "").slice(0, 175);

  const safeName = (filename.replace(/\.pdf$/i, "") || "project") + ".pdf";

  const query = new URLSearchParams({ uploadId, filename: safeName, size: String(file.size) });

  async function send(action: string, index?: number, body?: Blob) {

    const q = new URLSearchParams(query);

    q.set("action", action);

    if (index !== undefined) q.set("index", String(index));

    const response = await fetch(API + "/upload?" + q, { method: "POST", credentials: "same-origin", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(65000), headers: body ? { "Content-Type": "application/octet-stream" } : {}, body });

    const result = await response.json();

    if (!response.ok || result.success !== true || !result.data) throw new Error(result.code || "PDF upload failed.");

    return result.data;

  }

  for (let offset = 0; offset < file.size; offset += CHUNK) {

    await send("chunk", offset / CHUNK, file.slice(offset, offset + CHUNK));

    progress(Math.min(95, Math.floor((offset + CHUNK) / file.size * 95)));

  }

  const doc = await send("complete");

  if (!/^[a-f0-9]{24}$/.test(doc.storageId) || !/^[a-f0-9]{64}$/.test(doc.sha256) || doc.sizeBytes !== file.size || doc.fileName !== safeName) throw new Error("Invalid upload receipt.");

  progress(100);

  return { storageId: doc.storageId, sha256: doc.sha256, fileName: doc.fileName, sizeBytes: doc.sizeBytes };

}

async function retrieveDocument(query: URLSearchParams, info: DocumentInfo, zip: boolean, progress: (n: number) => void) {

  const size = info.sizeBytes;

  if (!Number.isSafeInteger(size) || size < 1 || size > (zip ? 50 : 10) * 1048576) throw new Error("Invalid document size.");

  const parts: ArrayBuffer[] = [];

  for (let start = 0; start < size; start += CHUNK) {

    const end = Math.min(size - 1, start + CHUNK - 1);

    const res = await fetch(DOCUMENT_API + "?" + query, { credentials: "same-origin", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(65000), headers: { Range: `bytes=${start}-${end}` } });

    const mime = zip ? "application/zip" : "application/pdf";

    if (res.status !== 206 || res.headers.get("content-range") !== `bytes ${start}-${end}/${size}` || res.headers.get("content-type") !== mime) throw new Error("Document access failed. Refresh and retry.");

    const bytes = await res.arrayBuffer();

    if (bytes.byteLength !== end - start + 1) throw new Error("Incomplete document response.");

    parts.push(bytes);

    progress(Math.round((end + 1) / size * 100));

  }

  return new Blob(parts, { type: zip ? "application/zip" : "application/pdf" });

}



function validate(d: Draft, plan: Plan | undefined, creating: boolean, domains: Domain[]) {

  if (d.scheduleScope==="shared" && d.planCode!=="ONE_MONTH") throw new Error("Shared projects require the 30-day anchor.");

  if (!plan || !validPlan(plan) || (creating && !domains.some(x => x.name === d.domain && (d.scheduleScope==="shared"?x.eligiblePlanCodes.length>0:x.eligiblePlanCodes.includes(d.planCode))))) throw new Error("Select an active Main Admin domain and eligible plan.");

  if (![d.title,d.description,d.instructions].every(x => x.trim()) || d.title.length > 180 || d.description.length > 12000 || d.instructions.length > 16000) throw new Error("Title, description and instructions are required.");

  const within = (n: number, min: number, max: number) => Number.isSafeInteger(n) && n >= min && n <= max;

  if (!within(d.unlockDay,1,plan.durationDays) || !within(d.dueDay,d.unlockDay,plan.durationDays) || !within(d.sequence,1,100) || !within(d.maximumPoints,1,1000) || !within(d.passingPoints,1,d.maximumPoints) || !within(d.maximumAttempts,1,10)) throw new Error("Check schedule, points and attempt limits.");

  if (!d.allowResubmission && d.maximumAttempts !== 1) throw new Error("Resubmission disabled requires one attempt.");

  if (!["beginner", "intermediate", "advanced"].includes(d.difficulty)) throw new Error("Invalid difficulty.");

  if ([...d.learningObjectives, ...d.deliverables, ...d.technologies].some(x => x.length > 500)) throw new Error("List entries must not exceed 500 characters.");

  for (const list of [d.learningObjectives,d.deliverables,d.technologies,d.milestones.map(x=>x.title),d.resources.map(x=>x.url),d.evaluationRubric.map(x=>x.criterion)]) if (list.length > 20 || list.some(x=>!x.trim()) || new Set(list.map(x=>x.trim().normalize("NFKC").toLowerCase())).size !== list.length) throw new Error("Lists must contain at most 20 unique nonempty entries.");

  if (d.milestones.some((m,i)=>!m.description.trim() || !within(m.dueDay,d.unlockDay,d.dueDay) || (i>0 && m.dueDay<d.milestones[i-1].dueDay))) throw new Error("Milestones must be ordered and within the project schedule.");

  if (d.resources.some(r=>!r.title.trim() || !safeUrl(r.url))) throw new Error("Resources require a title and HTTPS URL.");

  if (d.evaluationRubric.some(r=>!r.description.trim() || !within(r.maximumPoints,1,1000)) || (d.evaluationRubric.length && d.evaluationRubric.reduce((s,r)=>s+r.maximumPoints,0)!==d.maximumPoints)) throw new Error("Rubric points must equal maximum project points.");

}

export default function ProjectsPage() {

  const [tab,setTab] = useState<"library"|"submissions">("library");

  const [page,setPage] = useState(1);

  const [status,setStatus] = useState("all");

  const [domain,setDomain] = useState("");

  const [plan,setPlan] = useState("");

  const [data,setData] = useState<Data|null>(null);

  const [loading,setLoading] = useState(true);

  const [error,setError] = useState("");

  const [notice,setNotice] = useState("");

  const [refresh,setRefresh] = useState(0);

  const [busy,setBusy] = useState(false);

  const [transfer,setTransfer] = useState("");

  const [savedPreview,setSavedPreview] = useState<Blob|null>(null);

  const [savedUrl,setSavedUrl] = useState("");

  const [reviewedArchive,setReviewedArchive] = useState("");
  const [inspectionConfirmed,setInspectionConfirmed] = useState(false);
  const loadedAt = useRef(0);
  const workspaceFresh = useRef(false);
  const pdfSelection = useRef(0);

  const receipt = useRef<{file:File; doc:DocumentInfo}|null>(null);

  useEffect(()=>()=>{if(savedUrl)URL.revokeObjectURL(savedUrl);},[savedUrl]);

  function getDocument(info:DocumentInfo, query:URLSearchParams, zip:boolean, preview=false, reviewKey="") {

    void run(async()=>{

      setTransfer("Downloading 0%");

      try {

        const blob=await retrieveDocument(query,info,zip,n=>setTransfer(`Downloading ${n}%`));

        if(preview){setSavedPreview(blob);setSavedUrl(URL.createObjectURL(blob));return;}

        const url=URL.createObjectURL(blob);

        const link=document.createElement("a");

        link.href=url;link.download=info.fileName.replace(/[^a-zA-Z0-9 ._-]/g,"_");document.body.appendChild(link);link.click();link.remove();

        window.setTimeout(()=>URL.revokeObjectURL(url),60000);

        if(reviewKey){setReviewedArchive(reviewKey);setInspectionConfirmed(false);}

      } finally {setTransfer("");}

    });

  }

  const lock = useRef(false);

  const [editor,setEditor] = useState<Editor|null>(null);

  const [detail,setDetail] = useState<Project|null>(null);

  const [confirm,setConfirm] = useState<{ project: Project; action: "publish-project"|"archive-project" }|null>(null);

  const [reason,setReason] = useState("");

  const [review,setReview] = useState<{ submission: Submission; feedback: string }|null>(null);

  useEffect(()=>{

    const c = new AbortController();

    Promise.resolve().then(()=>{if(!c.signal.aborted){setLoading(true);setError("");setData(null);}});

    const q = new URLSearchParams({ view:tab, page:String(page), limit:String(LIMIT), status });

    if(tab==="library") { if(domain) q.set("domain",domain); if(plan) q.set("planCode",plan); }

    request<Data>(`?${q}`,"GET",undefined,c.signal).then(d=>{ if(!c.signal.aborted) { if(d.permissions?.manage !== true || typeof d.permissions.evaluate !== "boolean" || typeof d.permissions.publish !== "boolean" || typeof d.permissions.archive !== "boolean" || !Array.isArray(d.plans) || d.plans.length !== 3 || !d.plans.every(validPlan) || new Set(d.plans.map(p=>p.code)).size !== 3 || !Array.isArray(d.domains) || !d.domains.every(x=>typeof x.name==="string" && typeof x.key==="string" && Array.isArray(x.eligiblePlanCodes) && x.eligiblePlanCodes.every(code=>Object.prototype.hasOwnProperty.call(PLAN_RULES,code))) || !d.pagination || d.pagination.page!==page || !nonnegative(d.pagination.total) || d.pagination.totalPages!==Math.ceil(d.pagination.total/LIMIT) || (tab==="library" ? !Array.isArray(d.projects) || !d.projects.every(p=>validProjectId(p.projectId)&&nonnegative(p.version)&&Object.prototype.hasOwnProperty.call(PLAN_RULES,p.planCode)&&["draft","published","archived"].includes(p.status)&&Array.isArray(p.evaluationRubric)&&Array.isArray(p.milestones)&&Array.isArray(p.resources)&&Array.isArray(p.learningObjectives)&&Array.isArray(p.deliverables)&&Array.isArray(p.technologies)) : !Array.isArray(d.submissions)||!d.submissions.every(s=>validProjectId(s.projectId)&&nonnegative(s.version)&&Array.isArray(s.attempts)&&s.attempts.length>0))) throw new Error("Invalid administrator response."); loadedAt.current=Date.now(); workspaceFresh.current=true; window.setTimeout(()=>{workspaceFresh.current=false},90000); setData(d); } }).catch(e=>{if(!c.signal.aborted)setError(message(e));}).finally(()=>{if(!c.signal.aborted)setLoading(false);});

    return ()=>c.abort();

  },[tab,page,status,domain,plan,refresh]);

  function changeTab(next: typeof tab) { setTab(next); setPage(1); setStatus("all"); setDomain(""); setPlan(""); setData(null); setNotice(""); }

  async function run(work: ()=>Promise<void>) { if(lock.current)return; lock.current=true; setBusy(true); setError(""); setNotice(""); try { await work(); } catch(e){setError(message(e));} finally {lock.current=false;setBusy(false);} }

  async function mutate(body: object, method="PATCH") { if(!workspaceFresh.current) throw new Error("Authorization snapshot expired. Close this dialog and refresh before retrying."); await request("",method,body); setEditor(null);setConfirm(null);setReview(null);setDetail(null);setNotice("Changes saved. Refreshing verified records.");setRefresh(x=>x+1); }

  function edit(p?: Project) { const d=blank(); if(p) for(const key of Object.keys(d) as (keyof Draft)[]) {if(p[key]!==undefined)Object.assign(d,{[key]:p[key]});} else { const first=data?.domains[0]; d.domain=first?.name??"";d.planCode="ONE_MONTH";d.dueDay=data?.plans.find(x=>x.code===d.planCode)?.durationDays??1; } pdfSelection.current++;receipt.current=null;setPdf(null);setPdfUrl("");setEditor({draft:d,project:p});setDetail(null);setError(""); }

  function patch<K extends keyof Draft>(key:K,value:Draft[K]) { setEditor(e=>e?{...e,draft:{...e.draft,[key]:value}}:e); }

  function save(e:FormEvent) { e.preventDefault(); if(!editor||!data?.permissions.manage)return; void run(async()=>{const d={...editor.draft, learningObjectives:editor.draft.learningObjectives.map(x=>x.trim()).filter(Boolean), deliverables:editor.draft.deliverables.map(x=>x.trim()).filter(Boolean), technologies:editor.draft.technologies.map(x=>x.trim()).filter(Boolean)};validate(d,data.plans.find(p=>p.code===d.planCode),!editor.project,data.domains); let document:DocumentInfo|undefined;

    if(!editor.project&&!pdf)throw new Error("Select the required project PDF."); if(pdf){setTransfer("Uploading PDF 0%");try{document=receipt.current?.file===pdf?receipt.current.doc:await uploadPdf(pdf,n=>setTransfer(`Uploading PDF ${n}%`));receipt.current={file:pdf,doc:document};}finally{setTransfer("");}}

    if(editor.project){const editable: Partial<Draft> = {...d}; delete editable.projectType; delete editable.scheduleScope; delete editable.domain; delete editable.planCode; delete editable.unlockDay; delete editable.sequence; await mutate({action:"update-project",projectId:editor.project.projectId,expectedVersion:editor.project.version,...editable,...(document?{document}:{})});}else await mutate({action:"create-project",...d,...(document?{document}:{})},"POST");}); }

  function openReview(s:Submission) { if(data?.permissions.evaluate && s.status==="submitted") { setReviewedArchive("");setInspectionConfirmed(false);setReview({submission:s,feedback:""}); setError(""); } }

  const [pdf,setPdf] = useState<File|null>(null);

  const [pdfUrl,setPdfUrl] = useState("");

  useEffect(()=>{ if(!pdf)return; const url=URL.createObjectURL(pdf); setPdfUrl(url); return ()=>URL.revokeObjectURL(url); },[pdf]);

  function selectPdf(file:File|undefined) { const selection=++pdfSelection.current; setPdf(null);setPdfUrl(""); if(!file)return; if(!/\.pdf$/i.test(file.name)||file.size<1||file.size>10*1024*1024){setError("Select a PDF up to 10 MB.");return;} void file.slice(0,5).text().then(signature=>{if(selection!==pdfSelection.current)return;if(signature!=="%PDF-"){setError("Invalid PDF signature.");return;}setPdf(file);setError("");}).catch(()=>setError("Unable to read PDF.")); }

  function clearPdf() { pdfSelection.current++;setPdf(null);setPdfUrl(""); }

  const d=editor?.draft;

  const selectedPlan=data?.plans.find(p=>p.code===d?.planCode);

  const modal=!!(editor||detail||confirm||review);
  useEffect(()=>{if(!modal)return;const previous=document.body.style.overflow;document.body.style.overflow="hidden";return()=>{document.body.style.overflow=previous;};},[modal]);

  useEffect(()=>{

    if(modal||busy) return;

    const refreshAccess=()=>{if(document.visibilityState==="visible"&&!lock.current)setRefresh(x=>x+1);};

    const timer=window.setInterval(refreshAccess,60000);

    window.addEventListener("focus",refreshAccess);

    return ()=>{window.clearInterval(timer);window.removeEventListener("focus",refreshAccess);};

  },[modal,busy]);

  return <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 md:p-8">

    <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-blue-100 bg-gradient-to-br from-white to-blue-50 p-6"><div><Link href="/student-admin/dashboard" className="text-sm font-medium text-blue-600">← Dashboard</Link><h1 className="mt-2 text-3xl font-bold">Projects &amp; evaluation</h1><p className="mt-1 text-sm text-slate-500">Domain-wise projects, PDF instructions and manual ZIP submission review.</p></div><div className="flex gap-2"><button className={button} disabled={loading||busy||modal} onClick={()=>setRefresh(x=>x+1)}>Refresh</button><button className={primary} disabled={loading||busy||modal||!data?.permissions.manage||!data.domains.length} onClick={()=>edit()}>New project</button></div></header>

    {transfer&&<p role="status" className="rounded-xl bg-blue-50 p-3 text-sm">{transfer}</p>}{error&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}{notice&&<div role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}

    <section className="grid gap-3 sm:grid-cols-3">{data?.plans.map(p=><div className={panel} key={p.code}><p className="text-sm text-slate-500">{p.name} plan</p><p className="mt-2 text-2xl font-bold">{p.durationDays} days</p><p className="text-sm">{p.currency} {p.amount.toLocaleString("en-IN")}</p></div>)}</section>

    <section className={panel}><h2 className="font-semibold">Main Admin access</h2><p className="mt-1 text-sm text-slate-600">{data?.permissions.manage?"Project management authorized":"Authorization not verified"} · {data?.permissions.evaluate?"Evaluation authorized":"Evaluation unavailable"} · {data?.permissions.publish&&data.permissions.archive?"Lifecycle authorized":"Publication and archive require Main Admin settings permission"}</p><p className="mt-2 text-sm text-slate-500">Published projects unlock automatically for eligible enrolled students. PDF and ZIP transfers require separately configured private storage endpoints. Only approved submissions count toward project completion after progress integration.</p></section>

    <section className={panel}><div className="flex flex-wrap gap-2"><button className={tab==="library"?primary:button} disabled={busy||modal} onClick={()=>changeTab("library")}>Project library</button><button className={tab==="submissions"?primary:button} disabled={busy||modal||!data?.permissions.evaluate} onClick={()=>changeTab("submissions")}>Submissions</button></div><div className="my-4 grid gap-3 sm:grid-cols-3"><select aria-label="Status" className={input} value={status} disabled={busy||modal} onChange={e=>{setStatus(e.target.value);setPage(1);}}>{(tab==="library"?["all","draft","published","archived"]:["all","submitted","approved","rejected"]).map(s=><option key={s}>{s}</option>)}</select>{tab==="library"&&<><select aria-label="Domain" className={input} value={domain} disabled={busy||modal} onChange={e=>{setDomain(e.target.value);setPage(1);}}><option value="">All domains</option>{data?.domains.map(x=><option key={x.key} value={x.name}>{x.name}</option>)}</select><select aria-label="Plan" className={input} value={plan} disabled={busy||modal} onChange={e=>{setPlan(e.target.value);setPage(1);}}><option value="">All plans</option>{data?.plans.map(x=><option key={x.code} value={x.code}>{x.name}</option>)}</select></>}</div>

    {loading?<p role="status" className="py-10 text-center text-slate-500">Loading verified records…</p>:data?<><p className="mb-3 text-sm text-slate-500">{data.pagination.total} matching records</p><div className="space-y-3">{tab==="library"?data.projects?.map(p=><article key={p.projectId} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold">{p.title}</h3><p className="text-sm text-slate-500">{p.domain} · {data.plans.find(x=>x.code===p.planCode)?.name??p.planCode} · Day {p.unlockDay}–{p.dueDay}</p><p className="mt-1 text-xs text-slate-500">{p.projectId} · {p.status} · {p.projectType==="mini"?"Mini Project":"Final Project"} · {p.scheduleScope==="shared"?"Shared":"Plan-specific"}</p></div><div className="flex flex-wrap gap-2"><button className={button} disabled={busy||modal} onClick={()=>{setSavedPreview(null);setSavedUrl("");setDetail(p);}}>View</button>{p.status==="draft"&&<><button className={button} disabled={busy||modal} onClick={()=>edit(p)}>Edit</button><button className={primary} disabled={busy||modal||!data.permissions.publish} onClick={()=>{setConfirm({project:p,action:"publish-project"});setReason("");}}>Publish</button><button className={button} disabled={busy||modal||!data.permissions.archive} onClick={()=>{setConfirm({project:p,action:"archive-project"});setReason("");}}>Archive</button></>}</div></div></article>):data.submissions?.map(s=>{const a=s.attempts[s.attempts.length-1];return <article key={s.submissionId} className="space-y-2 rounded-xl border border-slate-200 p-4"><h3 className="font-semibold">{s.internId} · {s.status}</h3><p className="text-xs text-slate-500">{s.projectId} · {s.domainKey} · {s.planCode}</p><p className="text-sm">Attempt {s.attempts.length} · Submitted {date(a?.submittedAt??"")} IST</p><p className="whitespace-pre-wrap break-words text-sm">{a?.description}</p><div className="flex flex-wrap gap-3">{[ ["Repository",a?.repositoryUrl],["Demo",a?.demoUrl] ].map(([label,url])=>{const safe=safeUrl(url);return safe?<a key={label} href={safe} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 underline">{label}</a>:null;})}</div>{a?.feedback&&<p className="text-sm whitespace-pre-wrap">Feedback: {a.feedback}</p>}<div className="rounded-xl bg-slate-50 p-3 text-sm">{a?.zip?`${a.zip.fileName} · ${(a.zip.sizeBytes/1048576).toFixed(2)} MB`:"ZIP metadata unavailable"}{a?.zip&&<button className={button} disabled={busy||modal} onClick={()=>getDocument(a.zip!,new URLSearchParams({submissionId:s.submissionId,attempt:String(s.attempts.length-1),download:"1"}),true)}>Download ZIP</button>}</div>{s.attempts.length>1&&<details><summary className="cursor-pointer text-sm text-blue-700">Submission history</summary>{s.attempts.map((attempt,i)=><div key={i} className="mt-2 rounded-lg border p-3 text-sm"><p>Attempt {i+1} · {date(attempt.submittedAt)} · {attempt.status}</p><p>{attempt.zip?.fileName}</p>{attempt.zip&&<button className={button} disabled={busy||modal} onClick={()=>getDocument(attempt.zip!,new URLSearchParams({submissionId:s.submissionId,attempt:String(i),download:"1"}),true)}>Download attempt ZIP</button>}<p className="whitespace-pre-wrap break-words">{attempt.description}</p><p className="whitespace-pre-wrap break-words">{attempt.feedback}</p></div>)}</details>}{s.status==="submitted"&&<button className={primary} disabled={busy||modal||!data.permissions.evaluate} onClick={()=>openReview(s)}>Review submission</button>}</article>;})}</div>{data.pagination.total===0&&<p className="py-8 text-center text-slate-500">No records found.</p>}<div className="mt-5 flex items-center justify-between"><button className={button} disabled={page<=1||busy||modal} onClick={()=>setPage(x=>x-1)}>Previous</button><span className="text-sm">Page {page} of {Math.max(1,data.pagination.totalPages)}</span><button className={button} disabled={page>=data.pagination.totalPages||page>=10000||busy||modal} onClick={()=>setPage(x=>x+1)}>Next</button></div></>:<p className="py-6 text-sm text-slate-500">Records unavailable. Refresh to retry.</p>}</section>

    {modal&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3" role="presentation"><section role="dialog" aria-modal="true" aria-label={editor?"Project editor":review?"Submission review":"Project details"} className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"><div className="mb-4 flex items-center justify-between"><h2 className="text-xl font-bold">{editor?(editor.project?"Edit draft":"Create project"):review?"Review submission":confirm?"Confirm action":"Project details"}</h2><button className={button} disabled={busy} onClick={()=>{setEditor(null);setDetail(null);setConfirm(null);setReview(null);setSavedPreview(null);setSavedUrl("");}}>Close</button></div>{transfer&&<p role="status" className="mb-4 text-sm text-blue-700">{transfer}</p>}{error&&<p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}

    {editor&&d&&<form onSubmit={save} className="space-y-4"><fieldset disabled={busy} className="space-y-4"><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Domain<select className={input} disabled={!!editor.project} value={d.domain} required onChange={e=>{const name=e.target.value;const code=d.scheduleScope==="shared"?"ONE_MONTH":data?.domains.find(x=>x.name===name)?.eligiblePlanCodes[0]??"";setEditor(v=>v?{...v,draft:{...v.draft,domain:name,planCode:code,unlockDay:1,dueDay:data?.plans.find(p=>p.code===code)?.durationDays??1}}:v);}}>{editor.project?<option>{d.domain}</option>:data?.domains.map(x=><option key={x.key}>{x.name}</option>)}</select></label><label className="text-sm">Plan<select className={input} disabled={!!editor.project||d.scheduleScope==="shared"} value={d.planCode} required onChange={e=>{const code=e.target.value;setEditor(v=>v?{...v,draft:{...v.draft,planCode:code,unlockDay:1,dueDay:data?.plans.find(p=>p.code===code)?.durationDays??1}}:v);}}>{data?.plans.filter(p=>editor.project?p.code===d.planCode:d.scheduleScope==="shared"?p.code==="ONE_MONTH":data.domains.find(x=>x.name===d.domain)?.eligiblePlanCodes.includes(p.code)).map(p=><option key={p.code} value={p.code}>{p.name}</option>)}</select></label></div>

    <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Project type<select className={input} disabled={!!editor.project} value={d.projectType} onChange={e=>patch("projectType",e.target.value==="mini"?"mini":"final")}><option value="mini">Mini Project</option><option value="final">Final Project</option></select></label><label className="text-sm">Assignment<select className={input} disabled={!!editor.project} value={d.scheduleScope} onChange={e=>{const scope=e.target.value==="shared"?"shared":"plan";setEditor(v=>v?{...v,draft:{...v.draft,scheduleScope:scope,...(scope==="shared"?{planCode:"ONE_MONTH",unlockDay:1,dueDay:30}:{})}}:v);}}><option value="plan">Selected plan</option><option value="shared">All durations (30-day anchor)</option></select></label></div>

    <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-2"><h3 className="font-semibold">Project instructions PDF</h3>{editor.project?.document&&<p className="text-sm">{editor.project.document.fileName}</p>}<label className="block text-sm">Choose project PDF<input type="file" accept=".pdf,application/pdf" className={input} onChange={e=>selectPdf(e.target.files?.[0])}/></label>{pdf&&<div className="flex items-center gap-2"><p className="text-sm">{pdf.name} · {(pdf.size/1048576).toFixed(2)} MB</p><button type="button" className={button} onClick={clearPdf}>Clear selection</button></div>}{pdfUrl&&<details><summary className="cursor-pointer text-sm text-blue-700">Preview selected PDF</summary><iframe title="Local PDF preview" sandbox="" src={pdfUrl} className="mt-2 h-96 w-full rounded-lg border"/></details>}<p className="text-xs text-slate-600">PDF is uploaded privately when you save the draft. Maximum 10 MB.</p></div>

    {([ ["title","Title",180],["description","Description",12000],["instructions","Instructions",16000] ] as const).map(([key,label,max])=><label key={key} className="block text-sm font-medium">{label}<textarea className={input} rows={key==="title"?1:4} required maxLength={max} value={d[key]} onChange={e=>patch(key,e.target.value)}/></label>)}

    <div className="grid gap-3 sm:grid-cols-3">{([ ["unlockDay","Unlock day",selectedPlan?.durationDays??180],["dueDay","Due day",selectedPlan?.durationDays??180],["sequence","Sequence",100],["maximumAttempts","Attempts",10] ] as const).map(([key,label,max])=><label key={key} className="text-sm">{label}<input className={input} type="number" min={1} max={max} required disabled={(!!editor.project&&(key==="unlockDay"||key==="sequence"))||(key==="maximumAttempts"&&!d.allowResubmission)} value={d[key]} onChange={e=>patch(key,Number(e.target.value))}/></label>)}<label className="text-sm">Difficulty<select className={input} value={d.difficulty} onChange={e=>patch("difficulty",e.target.value)}>{["beginner","intermediate","advanced"].map(x=><option key={x}>{x}</option>)}</select></label></div>

    {([ ["learningObjectives","Learning objectives"],["deliverables","Deliverables"],["technologies","Technologies"] ] as const).map(([key,label])=><label key={key} className="block text-sm">{label} (one per line)<textarea className={input} rows={3} value={d[key].join("\n")} onChange={e=>patch(key,e.target.value.split("\n"))}/></label>)}

    <div className="space-y-2"><h3 className="font-semibold">Milestones</h3>{d.milestones.map((m,i)=><div key={i} className="grid gap-2 rounded-xl border p-3"><input aria-label="Milestone title" placeholder="Title" className={input} required maxLength={180} value={m.title} onChange={e=>patch("milestones",d.milestones.map((x,j)=>j===i?{...x,title:e.target.value}:x))}/><textarea aria-label="Milestone description" placeholder="Description" className={input} required maxLength={4000} value={m.description} onChange={e=>patch("milestones",d.milestones.map((x,j)=>j===i?{...x,description:e.target.value}:x))}/><label className="text-sm">Due day<input className={input} type="number" min={d.unlockDay} max={d.dueDay} value={m.dueDay} onChange={e=>patch("milestones",d.milestones.map((x,j)=>j===i?{...x,dueDay:Number(e.target.value)}:x))}/></label><button type="button" className={button} onClick={()=>patch("milestones",d.milestones.filter((_,j)=>j!==i))}>Remove milestone</button></div>)}<button type="button" className={button} disabled={d.milestones.length>=20} onClick={()=>patch("milestones",[...d.milestones,{title:"",description:"",dueDay:d.dueDay}])}>Add milestone</button></div>

    <div className="space-y-2"><h3 className="font-semibold">Resources</h3>{d.resources.map((r,i)=><div key={i} className="grid gap-2 rounded-xl border p-3"><input aria-label="Resource title" className={input} placeholder="Title" required maxLength={180} value={r.title} onChange={e=>patch("resources",d.resources.map((x,j)=>j===i?{...x,title:e.target.value}:x))}/><input aria-label="Resource URL" className={input} placeholder="https://" type="url" required maxLength={2048} value={r.url} onChange={e=>patch("resources",d.resources.map((x,j)=>j===i?{...x,url:e.target.value}:x))}/><button type="button" className={button} onClick={()=>patch("resources",d.resources.filter((_,j)=>j!==i))}>Remove resource</button></div>)}<button type="button" className={button} disabled={d.resources.length>=20} onClick={()=>patch("resources",[...d.resources,{title:"",url:""}])}>Add resource</button></div>

    <div className="grid gap-3 sm:grid-cols-2">{([ ["repositoryRequired","Repository required"],["demoRequired","Demo required"],["requiredForCompletion","Required for completion"],["allowResubmission","Allow resubmission"] ] as const).map(([key,label])=><label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d[key]} onChange={e=>{if(key==="allowResubmission"&&!e.target.checked)setEditor(v=>v?{...v,draft:{...v.draft,allowResubmission:false,maximumAttempts:1}}:v);else patch(key,e.target.checked);}}/>{label}</label>)}</div><button className={primary} type="submit" disabled={!data?.permissions.manage||busy}>{busy?"Saving…":"Save draft"}</button></fieldset></form>}

    {detail&&<div className="space-y-4 text-sm"><h3 className="text-lg font-bold">{detail.title}</h3><p>{detail.domain} · {detail.planCode} · {detail.status}</p><p className="whitespace-pre-wrap break-words">{detail.description}</p><h4 className="font-semibold">Instructions</h4><p className="whitespace-pre-wrap break-words">{detail.instructions}</p>{([ ["Learning objectives",detail.learningObjectives],["Deliverables",detail.deliverables],["Technologies",detail.technologies] ] as const).map(([label,items])=><div key={label}><h4 className="font-semibold">{label}</h4><ul className="list-disc pl-5">{items.map(x=><li key={x}>{x}</li>)}</ul></div>)}<h4 className="font-semibold">Milestones</h4>{detail.milestones.map(m=><p key={m.title}>Day {m.dueDay}: {m.title} — {m.description}</p>)}<h4 className="font-semibold">Project PDF</h4><p>{detail.document?.fileName??"Document metadata unavailable"}</p>{detail.document&&<div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={()=>getDocument(detail.document!,new URLSearchParams({projectId:detail.projectId}),false,true)}>Preview PDF</button><button className={button} disabled={busy} onClick={()=>getDocument(detail.document!,new URLSearchParams({projectId:detail.projectId,download:"1"}),false)}>Download PDF</button></div>}{savedPreview&&savedUrl&&<iframe title="Project PDF preview" sandbox="" src={savedUrl} className="h-96 w-full rounded-lg border"/>}<h4 className="font-semibold">Resources</h4>{detail.resources.map(r=>{const url=safeUrl(r.url);return url?<p key={r.url}><a className="text-blue-600 underline" href={url} target="_blank" rel="noopener noreferrer">{r.title}</a></p>:null;})}</div>}

    {confirm&&<form className="space-y-4" onSubmit={e=>{e.preventDefault();void run(async()=>{const p=confirm.project;if(!data?.permissions.manage || !(confirm.action==="publish-project"?data.permissions.publish:data.permissions.archive))throw new Error("Main Admin settings permission required.");if(confirm.action==="publish-project"){validate(p,data.plans.find(x=>x.code===p.planCode),true,data.domains);await mutate({action:confirm.action,projectId:p.projectId,expectedVersion:p.version});}else{if(reason.trim().length<5)throw new Error("Provide an archive reason of at least five characters.");await mutate({action:confirm.action,projectId:p.projectId,expectedVersion:p.version,reason:reason.trim()});}});}}><p className="text-sm">{confirm.project.title}</p><p className="text-sm text-slate-600">{confirm.action==="publish-project"?"Publication locks the draft and makes it available to eligible students according to their plan schedule.":"Archiving permanently locks this draft."}</p>{confirm.action==="archive-project"&&<textarea aria-label="Archive reason" className={input} required minLength={5} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/>}<button className={primary} disabled={busy||!data?.permissions.manage||!(confirm.action==="publish-project"?data.permissions.publish:data.permissions.archive)} type="submit">Confirm {confirm.action==="publish-project"?"publication":"archive"}</button></form>}

    {review&&<div className="space-y-4"><p className="text-sm">{review.submission.internId} · {review.submission.projectId}</p><p className="text-sm text-slate-600">Download and inspect the actual project archive before making a decision.</p><p className="whitespace-pre-wrap break-words text-sm">{review.submission.attempts[review.submission.attempts.length-1]?.description}</p>{review.submission.attempts[review.submission.attempts.length-1]?.zip&&<button className={button} disabled={busy} onClick={()=>getDocument(review.submission.attempts[review.submission.attempts.length-1].zip!,new URLSearchParams({submissionId:review.submission.submissionId,attempt:String(review.submission.attempts.length-1),download:"1"}),true,false,`${review.submission.submissionId}:${review.submission.version}`)}>Download ZIP for review</button>}<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inspectionConfirmed} disabled={busy||reviewedArchive!==`${review.submission.submissionId}:${review.submission.version}`} onChange={e=>setInspectionConfirmed(e.target.checked)}/>I inspected the downloaded archive and verified the project requirements.</label><label className="block text-sm">Review feedback (required for rejection)<textarea className={input} rows={4} maxLength={4000} disabled={busy} value={review.feedback} onChange={e=>setReview(v=>v?{...v,feedback:e.target.value}:v)}/></label><div className="flex flex-wrap gap-2">{(["approve","reject"] as const).map(action=><button key={action} className={action==="approve"?primary:button} disabled={busy||!data?.permissions.evaluate||review.submission.status!=="submitted"||!review.submission.attempts[review.submission.attempts.length-1]?.zip||!inspectionConfirmed||reviewedArchive!==`${review.submission.submissionId}:${review.submission.version}`||(action==="reject"&&review.feedback.trim().length<5)} onClick={()=>void run(async()=>{if(!inspectionConfirmed||reviewedArchive!==`${review.submission.submissionId}:${review.submission.version}`)throw new Error("Inspect the current archive first.");if(action==="reject"&&review.feedback.trim().length<5)throw new Error("Provide a rejection reason of at least five characters.");await mutate({action:"review-submission",submissionId:review.submission.submissionId,expectedVersion:review.submission.version,reviewAction:action,feedback:review.feedback.trim()});})}>{action==="approve"?"Approve project":"Reject project"}</button>)}</div></div>}

    </section></div>}

  </main>;

}
