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

type Data = { capabilities?: { privateArchiveUpload?: boolean; malwareScanConfigured?: boolean }; stats?: { total: number; published: number; drafts: number; pendingReviews: number; approved: number; rejected: number }; generatedAt?: string; projects?: Project[]; submissions?: Submission[]; domains: Domain[]; plans: Plan[]; permissions: { manage: boolean; evaluate: boolean; publish: boolean; archive: boolean }; pagination: { page: number; total: number; totalPages: number } };

type Editor = { draft: Draft; project?: Project };

const blank = (): Draft => ({ projectType:"mini", scheduleScope:"shared", title: "", description: "", instructions: "", domain: "", planCode: "SIX_MONTHS", unlockDay: 1, dueDay: 30, sequence: 1, difficulty: "beginner", learningObjectives: [], deliverables: [], technologies: [], milestones: [], resources: [], evaluationRubric: [], maximumPoints: 100, passingPoints: 40, repositoryRequired: false, demoRequired: false, requiredForCompletion: true, allowResubmission: true, maximumAttempts: 10 });

const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50";

const button = "rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed";

const primary = "rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed";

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

    if (!response.ok || result.success !== true || !result.data) {
      if (result.code === "MALWARE_SCANNER_UNAVAILABLE") throw new Error("PDF upload is quarantined until the private malware scanner is configured.");
      if (result.code === "MALWARE_DETECTED") throw new Error("The PDF was rejected by malware scanning.");
      throw new Error(result.code || "PDF upload failed.");
    }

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
  if (!plan || !validPlan(plan) || (creating && !domains.some(x => x.name === d.domain && (d.scheduleScope === "shared" ? x.eligiblePlanCodes.length > 0 : x.eligiblePlanCodes.includes(d.planCode))))) throw new Error("Select an active Main Admin domain and eligible plan.");
  if (!(["mini","final"] as const).includes(d.projectType) || !(["plan","shared"] as const).includes(d.scheduleScope) || (d.scheduleScope === "shared" && d.planCode !== "SIX_MONTHS") || !Number.isSafeInteger(d.sequence) || d.sequence < 1 || d.unlockDay < 1 || d.unlockDay > d.dueDay || d.dueDay > plan.durationDays) throw new Error("Choose a valid project type and unlock and due days.");
  if (!d.title.trim() || d.title.length>180 || !d.description.trim() || !d.instructions.trim()) throw new Error("A project title and uploaded instructions PDF are required.");
}


export default function ProjectsPage() {

  const [tab,setTab] = useState<"overview"|"library"|"create"|"submissions">("overview");

  const [page,setPage] = useState(1);

  const [status,setStatus] = useState("all");

  const [domain,setDomain] = useState("");

  const [plan,setPlan] = useState("");

  const [data,setData] = useState<Data|null>(null);

  const [stats,setStats] = useState<Data["stats"]>();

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

    const requestView = tab === "create" ? "library" : tab;
    const q = new URLSearchParams({ view:requestView, page:String(page), limit:String(LIMIT), status });

    if(domain) q.set("domain",domain); if(tab!=="submissions"&&tab!=="create"&&plan) q.set("planCode",plan);

    request<Data>(`?${q}`,"GET",undefined,c.signal).then(d=>{ if(!c.signal.aborted) { const projectsView=tab!=="submissions"; if(d.permissions?.manage !== true || typeof d.permissions.evaluate !== "boolean" || typeof d.permissions.publish !== "boolean" || typeof d.permissions.archive !== "boolean" || !Array.isArray(d.plans) || d.plans.length !== 3 || !d.plans.every(validPlan) || new Set(d.plans.map(p=>p.code)).size !== 3 || !Array.isArray(d.domains) || !d.domains.every(x=>typeof x.name==="string" && typeof x.key==="string" && Array.isArray(x.eligiblePlanCodes) && x.eligiblePlanCodes.every(code=>Object.prototype.hasOwnProperty.call(PLAN_RULES,code))) || !d.pagination || d.pagination.page!==page || !nonnegative(d.pagination.total) || d.pagination.totalPages!==Math.ceil(d.pagination.total/LIMIT) || (projectsView ? !Array.isArray(d.projects) || !d.projects.every(p=>validProjectId(p.projectId)&&nonnegative(p.version)&&Object.prototype.hasOwnProperty.call(PLAN_RULES,p.planCode)&&["draft","published","archived"].includes(p.status)&&Array.isArray(p.evaluationRubric)&&Array.isArray(p.milestones)&&Array.isArray(p.resources)&&Array.isArray(p.learningObjectives)&&Array.isArray(p.deliverables)&&Array.isArray(p.technologies)) : !Array.isArray(d.submissions)||!d.submissions.every(s=>validProjectId(s.projectId)&&nonnegative(s.version)&&Array.isArray(s.attempts)&&s.attempts.length>0)) || (d.stats && ![d.stats.total,d.stats.published,d.stats.drafts,d.stats.pendingReviews,d.stats.approved,d.stats.rejected].every(nonnegative))) throw new Error("Invalid administrator response."); loadedAt.current=Date.now(); workspaceFresh.current=true; window.setTimeout(()=>{workspaceFresh.current=false},90000); if(d.stats)setStats(d.stats); setData(d); } }).catch(e=>{if(!c.signal.aborted)setError(message(e));}).finally(()=>{if(!c.signal.aborted)setLoading(false);});

    return ()=>c.abort();

  },[tab,page,status,domain,plan,refresh]);

  function changeTab(next: typeof tab) { setTab(next); setPage(1); setStatus("all"); setDomain(""); setPlan(""); setData(null); setNotice(""); }

  async function run(work: ()=>Promise<void>) { if(lock.current)return; lock.current=true; setBusy(true); setError(""); setNotice(""); try { await work(); } catch(e){setError(message(e));} finally {lock.current=false;setBusy(false);} }

  async function mutate(body: object, method="PATCH") { if(!workspaceFresh.current) throw new Error("Authorization snapshot expired. Close this dialog and refresh before retrying."); await request("",method,body); setEditor(null);setConfirm(null);setReview(null);setDetail(null);setNotice("Changes saved. Refreshing verified records.");setRefresh(x=>x+1); }

  function edit(p?: Project) { const d=blank(); if(p) for(const key of Object.keys(d) as (keyof Draft)[]) {if(p[key]!==undefined)Object.assign(d,{[key]:p[key]});} else { const first=data?.domains[0]; d.domain=first?.name??"";d.planCode="SIX_MONTHS";d.unlockDay=1;d.dueDay=30;d.sequence=1;d.projectType="mini";d.scheduleScope="shared";d.description="See the attached project instructions PDF.";d.instructions="Complete the project described in the attached PDF and submit one ZIP archive."; } pdfSelection.current++;receipt.current=null;setPdf(null);setPdfUrl("");setEditor({draft:d,project:p});setDetail(null);setError(""); }

  function patch<K extends keyof Draft>(key:K,value:Draft[K]) { setEditor(e=>e?{...e,draft:{...e.draft,[key]:value}}:e); }

  function save(e:FormEvent) { e.preventDefault(); if(!editor||!data?.permissions.manage)return; void run(async()=>{const d={...editor.draft,title:editor.draft.title.trim()||(pdf?.name.replace(/\.pdf$/i,"").slice(0,180)||editor.project?.document?.fileName.replace(/\.pdf$/i,"").slice(0,180)||"Project"),learningObjectives:editor.draft.learningObjectives.map(x=>x.trim()).filter(Boolean), deliverables:editor.draft.deliverables.map(x=>x.trim()).filter(Boolean), technologies:editor.draft.technologies.map(x=>x.trim()).filter(Boolean)};validate(d,data.plans.find(p=>p.code===d.planCode),!editor.project,data.domains); let document:DocumentInfo|undefined;

    if(!editor.project&&!pdf)throw new Error("Select the required project PDF."); if(pdf){setTransfer("Uploading PDF 0%");try{document=receipt.current?.file===pdf?receipt.current.doc:await uploadPdf(pdf,n=>setTransfer(`Uploading PDF ${n}%`));receipt.current={file:pdf,doc:document};}finally{setTransfer("");}}

    if(editor.project){const editable: Partial<Draft> = {...d}; delete editable.projectType; delete editable.scheduleScope; delete editable.domain; delete editable.planCode; delete editable.unlockDay; delete editable.sequence; await mutate({action:"update-project",projectId:editor.project.projectId,expectedVersion:editor.project.version,...editable,...(document?{document}:{})});}else await mutate({action:"create-project",...d,...(document?{document}:{})},"POST");}); }

  function openReview(s:Submission) { if(data?.permissions.evaluate && s.status==="submitted") { setReviewedArchive("");setInspectionConfirmed(false);setReview({submission:s,feedback:""}); setError(""); } }

  const [pdf,setPdf] = useState<File|null>(null);

  const [pdfUrl,setPdfUrl] = useState("");

  useEffect(()=>{ if(!pdf)return; const url=URL.createObjectURL(pdf); setPdfUrl(url); return ()=>URL.revokeObjectURL(url); },[pdf]);

  function selectPdf(file:File|undefined) { const selection=++pdfSelection.current; setPdf(null);setPdfUrl(""); if(!file)return; if(!/\.pdf$/i.test(file.name)||file.size<1||file.size>10*1024*1024){setError("Select a PDF up to 10 MB.");return;} void file.slice(0,5).text().then(signature=>{if(selection!==pdfSelection.current)return;if(signature!=="%PDF-"){setError("Invalid PDF signature.");return;}setPdf(file);setEditor(v=>v?{...v,draft:{...v.draft,title:v.draft.title.trim()||file.name.replace(/\.pdf$/i,"").slice(0,180)}}:v);setError("");}).catch(()=>setError("Unable to read PDF.")); }

  const d=editor?.draft;

  const modal=!!(editor||detail||confirm||review);
  const scannerReady=data?.capabilities?.malwareScanConfigured===true;
  useEffect(()=>{if(!modal)return;const previous=document.body.style.overflow;document.body.style.overflow="hidden";return()=>{document.body.style.overflow=previous;};},[modal]);

  useEffect(()=>{

    if(modal||busy) return;

    const refreshAccess=()=>{if(document.visibilityState==="visible"&&!lock.current)setRefresh(x=>x+1);};

    const timer=window.setInterval(refreshAccess,60000);

    window.addEventListener("focus",refreshAccess);

    return ()=>{window.clearInterval(timer);window.removeEventListener("focus",refreshAccess);};

  },[modal,busy]);

  return <main className="mx-auto max-w-7xl space-y-5 p-4 text-slate-900 md:p-8">

    <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-blue-800 p-6 text-white shadow-lg md:p-8"><div><Link href="/student-admin/dashboard" className="text-sm font-medium text-blue-200">Back to dashboard</Link><h1 className="mt-2 text-3xl font-bold tracking-tight">Projects</h1><p className="mt-1 text-sm text-blue-100">Publish domain projects and review student ZIP submissions.</p></div><div className="flex gap-2"><button className="rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/15" disabled={loading||busy||modal} onClick={()=>setRefresh(x=>x+1)}>Refresh</button><button className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-blue-950 hover:bg-blue-50 disabled:opacity-40" disabled={loading||busy||modal||!data?.permissions.manage||!data.domains.length||!scannerReady} onClick={()=>{changeTab("create");edit();}}>Create project</button></div></header>

    {transfer&&<p role="status" className="rounded-xl bg-blue-50 p-3 text-sm">{transfer}</p>}{error&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}{notice&&<div role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">{([["Total projects",stats?.total],["Published",stats?.published],["Drafts",stats?.drafts],["Pending review",stats?.pendingReviews],["Approved",stats?.approved],["Rejected",stats?.rejected]] as const).map(([label,value])=><article className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm" key={label}><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold text-slate-950">{value===undefined?"—":value.toLocaleString("en-IN")}</p></article>)}</section>

    {!loading&&data&&!scannerReady&&<section role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><strong>Secure uploads are paused.</strong> Configure the private malware scanner to accept project PDFs and student ZIP files. Existing records and project browsing remain available.</section>}

    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-wrap gap-2 border-b border-slate-200 bg-slate-50 p-3">{(["overview","library","create","submissions"] as const).map(value=><button key={value} className={tab===value?primary:button} disabled={busy||modal||(value==="submissions"&&!data?.permissions.evaluate)||((value==="create")&&!scannerReady)} onClick={()=>{if(value==="create"){changeTab(value);edit();}else changeTab(value);}}>{value==="overview"?"Overview":value==="library"?"Library":value==="create"?"Create project":"Submissions"}</button>)}</div><div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-2 lg:grid-cols-3"><select aria-label="Status" className={input} value={status} disabled={busy||modal} onChange={e=>{setStatus(e.target.value);setPage(1);}}>{(tab==="submissions"?["all","submitted","approved","rejected"]:["all","draft","published","archived"]).map(s=><option key={s} value={s}>{s}</option>)}</select>{tab!=="create"&&<select aria-label="Domain" className={input} value={domain} disabled={busy||modal} onChange={e=>{setDomain(e.target.value);setPage(1);}}><option value="">All domains</option>{data?.domains.map(x=><option key={x.key} value={x.name}>{x.name}</option>)}</select>}{tab!=="submissions"&&tab!=="create"&&<select aria-label="Plan" className={input} value={plan} disabled={busy||modal} onChange={e=>{setPlan(e.target.value);setPage(1);}}><option value="">All plans</option>{data?.plans.map(x=><option key={x.code} value={x.code}>{x.name}</option>)}</select>}</div>

    {loading?<p role="status" className="px-5 py-10 text-center text-slate-500">Loading projects...</p>:data?<><p className="px-5 pt-4 text-sm text-slate-500">{data.pagination.total.toLocaleString("en-IN")} matching records</p><div className="space-y-3 p-4">{tab==="submissions"?data.submissions?.map(s=>{const a=s.attempts[s.attempts.length-1];return <article key={s.submissionId} className="rounded-2xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-950">{s.internId} / {s.status}</h3><p className="mt-1 text-sm text-slate-500">{s.projectId} / {s.domainKey} / {s.planCode}</p><p className="mt-2 text-sm">Attempt {s.attempts.length} / Submitted {date(a?.submittedAt??"")} IST</p></div>{s.status==="submitted"&&<button className={primary} disabled={busy||modal||!data.permissions.evaluate} onClick={()=>openReview(s)}>Review submission</button>}</div><p className="mt-3 whitespace-pre-wrap break-words text-sm">{a?.description}</p><div className="mt-3 flex flex-wrap gap-3">{[["Repository",a?.repositoryUrl],["Demo",a?.demoUrl]].map(([label,url])=>{const safe=safeUrl(url);return safe?<a key={label} href={safe} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-700 underline">{label}</a>:null;})}</div>{a?.feedback&&<p className="mt-2 whitespace-pre-wrap text-sm">Feedback: {a.feedback}</p>}<div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3 text-sm">{a?.zip?`${a.zip.fileName} / ${(a.zip.sizeBytes/1048576).toFixed(2)} MB`:"ZIP metadata unavailable"}{a?.zip&&<button className={button} disabled={busy||modal} onClick={()=>getDocument(a.zip!,new URLSearchParams({submissionId:s.submissionId,attempt:String(s.attempts.length-1),download:"1"}),true)}>Download ZIP</button>}</div>{s.attempts.length>1&&<details className="mt-3"><summary className="cursor-pointer text-sm font-medium text-blue-800">Submission history ({s.attempts.length})</summary>{s.attempts.map((attempt,i)=><div key={i} className="mt-2 rounded-xl border p-3 text-sm"><p>Attempt {i+1} / {date(attempt.submittedAt)} / {attempt.status}</p>{attempt.zip&&<button className={button+" mt-2"} disabled={busy||modal} onClick={()=>getDocument(attempt.zip!,new URLSearchParams({submissionId:s.submissionId,attempt:String(i),download:"1"}),true)}>Download attempt ZIP</button>}<p className="mt-2 whitespace-pre-wrap">{attempt.feedback}</p></div>)}</details>}</article>}) : data.projects?.map(p=><article key={p.projectId} className="rounded-2xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-950">{p.title}</h3><p className="mt-1 text-sm text-slate-500">{p.domain} / {p.scheduleScope==="shared"?"Shared plans":data.plans.find(x=>x.code===p.planCode)?.name??p.planCode} / Day {p.unlockDay} to {p.dueDay}</p><p className="mt-1 text-xs text-slate-500">{p.projectId} / {p.status} / {p.projectType==="mini"?"Mini project":"Final project"}</p></div><div className="flex flex-wrap gap-2"><button className={button} disabled={busy||modal} onClick={()=>{setSavedPreview(null);setSavedUrl("");setDetail(p);}}>View</button>{p.status==="draft"&&<><button className={button} disabled={busy||modal} onClick={()=>edit(p)}>Edit</button><button className={primary} disabled={busy||modal||!data.permissions.publish} onClick={()=>{setConfirm({project:p,action:"publish-project"});setReason("");}}>Publish</button><button className={button} disabled={busy||modal||!data.permissions.archive} onClick={()=>{setConfirm({project:p,action:"archive-project"});setReason("");}}>Archive</button></>}</div></div></article>)}</div>{data.pagination.total===0&&<p className="px-5 pb-7 text-center text-sm text-slate-500">No projects or submissions match these filters.</p>}<div className="flex items-center justify-between border-t border-slate-100 px-5 py-4"><button className={button} disabled={page<=1||busy||modal} onClick={()=>setPage(x=>x-1)}>Previous</button><span className="text-sm text-slate-500">Page {page} of {Math.max(1,data.pagination.totalPages)}</span><button className={button} disabled={page>=data.pagination.totalPages||page>=10000||busy||modal} onClick={()=>setPage(x=>x+1)}>Next</button></div></>:<p className="p-6 text-sm text-slate-500">Records unavailable. Refresh to retry.</p>}</section>

    {modal&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3" role="presentation"><section role="dialog" aria-modal="true" aria-label={editor?"Project editor":review?"Submission review":"Project details"} className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"><div className="mb-4 flex items-center justify-between"><h2 className="text-xl font-bold">{editor?(editor.project?"Edit draft":"Create project"):review?"Review submission":confirm?"Confirm action":"Project details"}</h2><button className={button} disabled={busy} onClick={()=>{setEditor(null);setDetail(null);setConfirm(null);setReview(null);setSavedPreview(null);setSavedUrl("");}}>Close</button></div>{transfer&&<p role="status" className="mb-4 text-sm text-blue-700">{transfer}</p>}{error&&<p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}

    {editor&&d&&<form onSubmit={save} className="space-y-4"><fieldset disabled={busy} className="space-y-4">
      <label className="block text-sm font-semibold">Main Admin domain<select className={input} required disabled={!!editor.project} value={d.domain} onChange={e=>patch("domain",e.target.value)}><option value="">Select active domain</option>{data?.domains.map(x=><option key={x.key} value={x.name}>{x.name}</option>)}</select></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm font-semibold">Project type<select className={input} value={d.projectType} disabled={!!editor.project} onChange={e=>patch("projectType",e.target.value as Draft["projectType"])}><option value="mini">Mini project</option><option value="final">Final project</option></select></label><label className="block text-sm font-semibold">Availability<select className={input} value={d.scheduleScope} disabled={!!editor.project} onChange={e=>{const scope=e.target.value as Draft["scheduleScope"];const code=scope==="shared"?"SIX_MONTHS":data?.domains.find(x=>x.name===d.domain)?.eligiblePlanCodes[0]??"ONE_MONTH";const days=data?.plans.find(x=>x.code===code)?.durationDays??180;setEditor(v=>v?{...v,draft:{...v.draft,scheduleScope:scope,planCode:code,dueDay:Math.max(v.draft.unlockDay,Math.min(v.draft.dueDay,scope==="shared"?30:days))}}:v);}}><option value="shared">Shared across eligible plans</option><option value="plan">One eligible plan</option></select></label></div>
      {d.scheduleScope==="plan"&&<label className="block text-sm font-semibold">Eligible internship plan<select className={input} required disabled={!!editor.project} value={d.planCode} onChange={e=>{const plan=data?.plans.find(x=>x.code===e.target.value);if(plan)setEditor(v=>v?{...v,draft:{...v.draft,planCode:plan.code,dueDay:Math.max(v.draft.unlockDay,Math.min(v.draft.dueDay,plan.durationDays))}}:v)}}>{data?.plans.filter(x=>data.domains.find(domain=>domain.name===d.domain)?.eligiblePlanCodes.includes(x.code)).map(x=><option key={x.code} value={x.code}>{x.durationDays} days / INR {x.amount}</option>)}</select></label>}
      <div className="grid gap-3 rounded-2xl border border-blue-100 bg-blue-50 p-4 sm:grid-cols-2"><label className="block text-sm font-semibold">Unlock day<input className={input+" mt-1"} type="number" disabled={!!editor.project} min={1} max={d.scheduleScope==="shared"?180:(data?.plans.find(x=>x.code===d.planCode)?.durationDays??180)} value={d.unlockDay} onChange={e=>patch("unlockDay",Number(e.target.value))}/></label><label className="block text-sm font-semibold">Due day<input className={input+" mt-1"} type="number" disabled={!!editor.project} min={d.unlockDay} max={d.scheduleScope==="shared"?180:(data?.plans.find(x=>x.code===d.planCode)?.durationDays??180)} value={d.dueDay} onChange={e=>patch("dueDay",Number(e.target.value))}/></label><p className="text-xs text-slate-600 sm:col-span-2">Unlocks from each verified internship start date. Students on shorter plans only see projects due within their plan.</p></div>
      <label className="block text-sm font-semibold">Instructions PDF <span className="font-normal text-slate-500">Up to 10 MB. Upload is disabled while malware scanning is unavailable.</span><input className={input+" mt-1"} type="file" accept="application/pdf,.pdf" required={!editor.project} disabled={!scannerReady} onChange={e=>selectPdf(e.target.files?.[0])}/></label>
      <label className="block text-sm font-semibold">Project title <span className="font-normal text-slate-500">Optional; defaults to the PDF filename</span><input className={input+" mt-1"} maxLength={180} value={d.title} onChange={e=>patch("title",e.target.value)} placeholder="Project title"/></label>
      {editor.project?.document&&<p className="text-sm text-slate-600">Current PDF: {editor.project.document.fileName}</p>}{pdf&&<p className="text-sm text-slate-600">Selected PDF: {pdf.name}</p>}{pdfUrl&&<iframe title="Project PDF preview" sandbox="" src={pdfUrl} className="h-72 w-full rounded-xl border"/>}
      <p className="text-xs text-slate-500">Project requirements stay in the PDF. Students submit one ZIP archive with optional repository and demo links.</p>

      <button className={primary} type="submit" disabled={busy||!data?.permissions.manage||(!editor.project&&!scannerReady)}>{editor.project?"Save draft":"Create project draft"}</button>
    </fieldset></form>}

    {detail&&<div className="space-y-4 text-sm"><h3 className="text-lg font-bold">{detail.title}</h3><p>{detail.domain} · {detail.planCode} · {detail.status}</p><p className="whitespace-pre-wrap break-words">{detail.description}</p><h4 className="font-semibold">Instructions</h4><p className="whitespace-pre-wrap break-words">{detail.instructions}</p>{([ ["Learning objectives",detail.learningObjectives],["Deliverables",detail.deliverables],["Technologies",detail.technologies] ] as const).map(([label,items])=><div key={label}><h4 className="font-semibold">{label}</h4><ul className="list-disc pl-5">{items.map(x=><li key={x}>{x}</li>)}</ul></div>)}<h4 className="font-semibold">Milestones</h4>{detail.milestones.map(m=><p key={m.title}>Day {m.dueDay}: {m.title} — {m.description}</p>)}<h4 className="font-semibold">Project PDF</h4><p>{detail.document?.fileName??"Document metadata unavailable"}</p>{detail.document&&<div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={()=>getDocument(detail.document!,new URLSearchParams({projectId:detail.projectId}),false,true)}>Preview PDF</button><button className={button} disabled={busy} onClick={()=>getDocument(detail.document!,new URLSearchParams({projectId:detail.projectId,download:"1"}),false)}>Download PDF</button></div>}{savedPreview&&savedUrl&&<iframe title="Project PDF preview" sandbox="" src={savedUrl} className="h-96 w-full rounded-lg border"/>}<h4 className="font-semibold">Resources</h4>{detail.resources.map(r=>{const url=safeUrl(r.url);return url?<p key={r.url}><a className="text-blue-600 underline" href={url} target="_blank" rel="noopener noreferrer">{r.title}</a></p>:null;})}</div>}

    {confirm&&<form className="space-y-4" onSubmit={e=>{e.preventDefault();void run(async()=>{const p=confirm.project;if(!data?.permissions.manage || !(confirm.action==="publish-project"?data.permissions.publish:data.permissions.archive))throw new Error("Main Admin settings permission required.");if(confirm.action==="publish-project"){validate(p,data.plans.find(x=>x.code===p.planCode),true,data.domains);await mutate({action:confirm.action,projectId:p.projectId,expectedVersion:p.version});}else{if(reason.trim().length<5)throw new Error("Provide an archive reason of at least five characters.");await mutate({action:confirm.action,projectId:p.projectId,expectedVersion:p.version,reason:reason.trim()});}});}}><p className="text-sm">{confirm.project.title}</p><p className="text-sm text-slate-600">{confirm.action==="publish-project"?"Publication locks the draft and makes it available to eligible students according to their plan schedule.":"Archiving permanently locks this draft."}</p>{confirm.action==="archive-project"&&<textarea aria-label="Archive reason" className={input} required minLength={5} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/>}<button className={primary} disabled={busy||!data?.permissions.manage||!(confirm.action==="publish-project"?data.permissions.publish:data.permissions.archive)} type="submit">Confirm {confirm.action==="publish-project"?"publication":"archive"}</button></form>}

    {review&&<div className="space-y-4"><p className="text-sm">{review.submission.internId} · {review.submission.projectId}</p><p className="text-sm text-slate-600">Download and inspect the actual project archive before making a decision.</p><p className="whitespace-pre-wrap break-words text-sm">{review.submission.attempts[review.submission.attempts.length-1]?.description}</p>{review.submission.attempts[review.submission.attempts.length-1]?.zip&&<button className={button} disabled={busy} onClick={()=>getDocument(review.submission.attempts[review.submission.attempts.length-1].zip!,new URLSearchParams({submissionId:review.submission.submissionId,attempt:String(review.submission.attempts.length-1),download:"1"}),true,false,`${review.submission.submissionId}:${review.submission.version}`)}>Download ZIP for review</button>}<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inspectionConfirmed} disabled={busy||reviewedArchive!==`${review.submission.submissionId}:${review.submission.version}`} onChange={e=>setInspectionConfirmed(e.target.checked)}/>I inspected the downloaded archive and verified the project requirements.</label><label className="block text-sm">Review feedback (required for rejection)<textarea className={input} rows={4} maxLength={4000} disabled={busy} value={review.feedback} onChange={e=>setReview(v=>v?{...v,feedback:e.target.value}:v)}/></label><div className="flex flex-wrap gap-2">{(["approve","reject"] as const).map(action=><button key={action} className={action==="approve"?primary:button} disabled={busy||!data?.permissions.evaluate||review.submission.status!=="submitted"||!review.submission.attempts[review.submission.attempts.length-1]?.zip||!inspectionConfirmed||reviewedArchive!==`${review.submission.submissionId}:${review.submission.version}`||(action==="reject"&&review.feedback.trim().length<5)} onClick={()=>void run(async()=>{if(!inspectionConfirmed||reviewedArchive!==`${review.submission.submissionId}:${review.submission.version}`)throw new Error("Inspect the current archive first.");if(action==="reject"&&review.feedback.trim().length<5)throw new Error("Provide a rejection reason of at least five characters.");await mutate({action:"review-submission",submissionId:review.submission.submissionId,expectedVersion:review.submission.version,reviewAction:action,feedback:review.feedback.trim()});})}>{action==="approve"?"Approve project":"Reject project"}</button>)}</div></div>}

    </section></div>}

  </main>;

}
