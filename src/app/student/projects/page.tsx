"use client";



import Link from "next/link";

import { useEffect, useRef, useState } from "react";



type Row = Record<string, unknown>;

const PLANS: Record<string, readonly [number, number]> = { ONE_MONTH: [30, 499], THREE_MONTHS: [90, 999], SIX_MONTHS: [180, 1699] };
function checkPlan(value: unknown) { const p = row(value); const code = text(p.code); const rule = Object.prototype.hasOwnProperty.call(PLANS, code) ? PLANS[code] : undefined; if (!rule || p.durationDays !== rule[0] || p.amount !== rule[1] || p.currency !== "INR") throw new Error("Internship plan verification failed."); }
function checkPolicy(data: Row) { const c = row(data.capabilities); if (c.sharedCurriculum !== true || c.manualReview !== true || c.requiresVerifiedUpload !== true || typeof c.malwareScanConfigured !== "boolean" || c.automaticCertificateApproval !== false || c.automaticCompletion !== false || c.maximumArchiveBytes !== 52428800 || c.maximumAttempts !== 10) throw new Error("Project policy verification failed."); }
function checkProject(value: unknown) { const p = row(value); id(p.projectId); const a = row(p.access); if (typeof a.canSubmit !== "boolean" || !Number.isFinite(Date.parse(text(a.dueAt))) || !Number.isSafeInteger(p.maximumAttempts) || Number(p.maximumAttempts) < 1 || Number(p.maximumAttempts) > 10 || p.zipRequired !== true) throw new Error("Invalid project access record."); return p; }
function checkSubmission(value: unknown, projectId?: string) { const s = row(value); if (projectId && id(s.projectId) !== projectId) throw new Error("Submission identity mismatch."); if (!["submitted", "approved", "rejected"].includes(text(s.status))) throw new Error("Invalid review status."); const a = rows(s.attempts); if (!a.length || a.length > 10 || a[a.length-1].status !== s.status) throw new Error("Invalid attempt history."); return s; }
const CHUNK = 2 * 1024 * 1024;

const panel = "rounded-2xl border border-blue-100 bg-white p-5 shadow-sm";

const button = "rounded-xl border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40";

const primary = "rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40";

const field = "mt-2 w-full rounded-xl border border-slate-200 p-3 text-sm";

function row(v: unknown): Row { if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Invalid server response."); return v as Row; }

function text(v: unknown) { return typeof v === "string" ? v : ""; }

function rows(v: unknown): Row[] { if (!Array.isArray(v)) throw new Error("Invalid records."); return v.map(row); }

function date(v: unknown) { const d = new Date(text(v)); return Number.isFinite(d.getTime()) ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST" : "Unavailable"; }

function id(v: unknown) { const s = text(v); if (!/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(s)) throw new Error("Invalid project ID."); return s; }

function message(e: unknown) { return e instanceof Error ? e.message : "Request failed."; }

async function api(url: string, init: RequestInit = {}) {

  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", redirect: "error", signal: init.signal ?? AbortSignal.timeout(90000) });

  const body = row(await response.json());

  if (!response.ok || body.success !== true) {
    if (body.code === "MALWARE_SCANNER_UNAVAILABLE") throw new Error("ZIP upload is quarantined until the private malware scanner is configured.");
    if (body.code === "MALWARE_DETECTED") throw new Error("The ZIP was rejected by malware scanning.");
    throw new Error(text(body.message) || text(body.code) || "Request failed.");
  }

  return row(body.data);

}

function status(v: unknown) { return ({ submitted: "Pending review", approved: "Approved", rejected: "Rejected" } as Record<string,string>)[text(v)] || "Not submitted"; }



function Workspace({ projectId, onClose, onSubmitted }: { projectId: string; onClose: () => void; onSubmitted: () => void }) {

  const [detail, setDetail] = useState<Row | null>(null);

  const [error, setError] = useState("");

  const [busy, setBusy] = useState(false);

  const [progress, setProgress] = useState("");

  const [file, setFile] = useState<File | null>(null);

  const [description, setDescription] = useState("");

  const [repository, setRepository] = useState("");

  const [demo, setDemo] = useState("");

  const [pdf, setPdf] = useState("");

  const [refresh, setRefresh] = useState(0);
  const [verifiedAt, setVerifiedAt] = useState(0);
  const [clock, setClock] = useState(0);
  const [uncertain, setUncertain] = useState(false);
  const [pdfFullscreen, setPdfFullscreen] = useState(false);
  useEffect(() => { const tick = () => setClock(Date.now()); tick(); const timer = window.setInterval(tick, 1000); return () => window.clearInterval(timer); }, []);

  const operation = useRef<AbortController | null>(null);

  const objectUrl = useRef("");

  const pending = useRef<{ file: File; uploadId: string; requestId: string; storageId?: string; payload?: string } | null>(null);

  useEffect(() => {

    const c = new AbortController();

    api(`/api/student/projects?view=detail&projectId=${encodeURIComponent(projectId)}`, { signal: c.signal }).then(d => { if (!c.signal.aborted) { checkPolicy(d); checkPlan(d.projectPlan); const p = checkProject(d.project); if (p.projectId !== projectId) throw new Error("Project identity mismatch."); if (d.submission) checkSubmission(d.submission, projectId); setDetail(d); setVerifiedAt(Date.now()); setClock(Date.now()); setUncertain(false); setError(""); } }).catch(e => { if (!c.signal.aborted) { setDetail(null); setVerifiedAt(0); setError(message(e)); } });

    return () => c.abort();

  }, [projectId, refresh]);

  useEffect(() => () => { operation.current?.abort(); if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); }, []);

  const project = detail?.project ? row(detail.project) : null;

  const submission = detail?.submission ? row(detail.submission) : null;

  const attempts = submission ? rows(submission.attempts) : [];

  const due = project ? Date.parse(text(row(project.access).dueAt)) : 0;
  const fresh = verifiedAt > 0 && clock - verifiedAt < 90000;
  useEffect(() => { if (busy) return; const update = () => { if (document.visibilityState === "visible" && !operation.current) setRefresh(n => n + 1); }; const timer = window.setInterval(update, 60000); window.addEventListener("focus", update); return () => { window.clearInterval(timer); window.removeEventListener("focus", update); }; }, [busy]);
  const canSubmit = fresh && !uncertain && clock < due && project && row(project.access).canSubmit === true && (!submission || (submission.status === "rejected" && project.allowResubmission === true && attempts.length < Number(project.maximumAttempts)));
  const scannerReady = detail ? row(detail.capabilities).malwareScanConfigured === true : false;

  async function documentFile(download: boolean) {

    if (operation.current || !fresh || !project?.document) return;

    const c = new AbortController(); operation.current = c; setBusy(true); setError(""); setProgress("Loading PDF…");

    try {

      const doc = row(project.document), size = Number(doc.sizeBytes);

      if (!Number.isSafeInteger(size) || size < 5 || size > 10 * 1024 * 1024) throw new Error("Invalid PDF size.");

      const url = `/api/student/projects/document?projectId=${encodeURIComponent(projectId)}`;

      const parts: ArrayBuffer[] = [];

      for (let start = 0; start < size; start += CHUNK) {

        const end = Math.min(size, start + CHUNK) - 1;

        const r = await fetch(url, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.any([c.signal, AbortSignal.timeout(90000)]), headers: { Range: `bytes=${start}-${end}` } });

        if (r.status !== 206 || r.headers.get("content-range") !== `bytes ${start}-${end}/${size}` || r.headers.get("content-type")?.split(";")[0] !== "application/pdf") throw new Error("PDF access or integrity check failed.");

        const bytes = await r.arrayBuffer(); if (bytes.byteLength !== end - start + 1) throw new Error("Incomplete PDF.");

        parts.push(bytes); setProgress(`Loading PDF · ${Math.round((end + 1) / size * 100)}%`);

      }

      if (c.signal.aborted) return;

      const blob = new Blob(parts, { type: "application/pdf" });
      if (await blob.slice(0,5).text() !== "%PDF-") throw new Error("Invalid PDF signature.");

      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);

      const href = URL.createObjectURL(blob); objectUrl.current = href; setPdf(href);

      if (download) { const a = document.createElement("a"); a.href = href; a.download = text(doc.fileName).replace(/[^a-zA-Z0-9 ._-]/g, "_") || "project.pdf"; document.body.appendChild(a); a.click(); a.remove(); }

    } catch (e) { if (!c.signal.aborted) setError(message(e)); } finally { operation.current = null; if (!c.signal.aborted) { setBusy(false); setProgress(""); } }

  }

  async function submit() {

    if (operation.current || !canSubmit || !file) return;

    if (!/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,175}\.zip$/i.test(file.name) || file.size < 22 || file.size > 50 * 1024 * 1024) { setError("Choose a valid ZIP file up to 50 MB with a simple filename."); return; }

    if (!description.trim() || description.length > 8000 || (project?.repositoryRequired === true && !repository.trim()) || (project?.demoRequired === true && !demo.trim())) { setError("Complete all required submission fields."); return; }

    for (const [index, value] of [repository, demo].entries()) { if (value.trim()) { try { const u = new URL(value.trim()); if (u.protocol !== "https:" || u.username || u.password || u.port || (index === 0 && (!["github.com", "gitlab.com", "bitbucket.org"].includes(u.hostname) || u.pathname.split("/").filter(Boolean).length < 2 || u.search || u.hash))) throw new Error(); } catch { setError("Enter valid HTTPS links."); return; } } }

    if (!window.confirm("Submit this project for Student Admin review? It will be read-only while pending.")) return;

    const c = new AbortController(); operation.current = c; setBusy(true); setError("");

    try {

      if (!pending.current || pending.current.file !== file) pending.current = { file, uploadId: crypto.randomUUID(), requestId: crypto.randomUUID() };

      const job = pending.current;
      const payload = JSON.stringify({ description: description.trim(), repositoryUrl: repository.trim(), demoUrl: demo.trim() });
      if (job.payload && job.payload !== payload) throw new Error("Retry with the original submission details or refresh and select the archive again.");
      job.payload = payload;
      const signature = new Uint8Array(await file.slice(0,4).arrayBuffer());
      if (signature[0] !== 80 || signature[1] !== 75 || signature[2] !== 3 || signature[3] !== 4) throw new Error("Invalid ZIP signature.");

      const query = new URLSearchParams({ projectId, uploadId: job.uploadId, filename: file.name, size: String(file.size) });

      const signal = () => AbortSignal.any([c.signal, AbortSignal.timeout(90000)]);

      if (!job.storageId) {

        const count = Math.ceil(file.size / CHUNK);

        for (let index = 0; index < count; index++) {

          setProgress(`Uploading ZIP · ${Math.round(index / count * 100)}%`);

          await api(`/api/student/projects/upload?${query}&action=chunk&index=${index}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file.slice(index * CHUNK, (index + 1) * CHUNK), signal: signal() });

        }

        setProgress("Validating ZIP archive…");

        const result = await api(`/api/student/projects/upload?${query}&action=complete`, { method: "POST", signal: signal() });

        const storageId = text(result.storageId);

        if (!/^[a-f0-9]{24}$/.test(storageId)) throw new Error("Invalid upload confirmation.");

        job.storageId = storageId;

      }

      setProgress("Submitting for review…");

      setUncertain(true);
      const response = await api("/api/student/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, requestId: job.requestId, storageId: job.storageId, description: description.trim(), repositoryUrl: repository.trim(), demoUrl: demo.trim() }), signal: signal() });

      checkPolicy(response); checkSubmission(response.submission, projectId);
      pending.current = null; setUncertain(false); setFile(null); setDescription(""); setRepository(""); setDemo(""); setDetail(null); setRefresh(n => n + 1); onSubmitted();

    } catch (e) { if (!c.signal.aborted) setError(message(e) + " Refresh status before retrying if the submission may have completed."); } finally { operation.current = null; if (!c.signal.aborted) { setBusy(false); setProgress(""); } }

  }

  return <section className="fixed inset-0 z-50 overflow-y-auto bg-slate-100 p-3 sm:p-6"><div className="mx-auto max-w-7xl rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-7">

    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">{text(project?.title) || "Project workspace"}</h2><button className={button} disabled={busy} onClick={onClose}>Close workspace</button></div>

    {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    {!project && !error && <p role="status" className="mt-4">Loading project…</p>}

    {project && <div className="mt-5 grid gap-6 lg:grid-cols-2">

      <div className="space-y-4"><p className="text-sm text-blue-700">{text(project.domain)} · {text(project.projectType)}</p><p className="whitespace-pre-wrap break-words text-sm">{text(project.description)}</p><p className="whitespace-pre-wrap break-words text-sm">{text(project.instructions)}</p><p className="text-sm text-slate-500">Due: {date(row(project.access).dueAt)} · {clock >= due ? "Deadline closed" : `${Math.floor((due-clock)/3600000)}h ${Math.floor((due-clock)/60000)%60}m remaining`}</p>

      {project.document ? <div className="rounded-xl border border-blue-100 p-4"><p className="font-semibold">Project instructions PDF</p><p className="my-2 break-all text-sm">{text(row(project.document).fileName)}</p><div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={() => void documentFile(false)}>Load PDF</button><button className={button} disabled={busy} onClick={() => void documentFile(true)}>Download PDF</button>{pdf&&<button className={button} onClick={()=>{const frame=document.getElementById("project-instructions-frame");void frame?.requestFullscreen();}}>Fullscreen PDF</button>}</div>{pdf&&<iframe id="project-instructions-frame" title="Project instructions PDF" sandbox="" src={pdf} className={pdfFullscreen?"mt-3 h-[85vh] w-full rounded-xl border":"mt-3 h-[62vh] w-full rounded-xl border"} onDoubleClick={()=>setPdfFullscreen(value=>!value)}/>}</div> : <p className="text-sm text-slate-500">No PDF attached.</p>}

      </div>

      <div className="space-y-4"><div className="rounded-xl bg-blue-50 p-4"><p className="text-xs text-slate-500">Review status</p><p className="font-bold">{status(submission?.status)}</p></div>

      {attempts.map((a,i) => <div key={i} className="rounded-xl border border-slate-200 p-3 text-sm"><p className="font-semibold">Attempt {i+1} · {status(a.status)}</p><p className="text-slate-500">{date(a.submittedAt)}</p>{text(a.feedback) && <p className="mt-2 whitespace-pre-wrap break-words">{text(a.feedback)}</p>}</div>)}

      {canSubmit&&scannerReady ? <form className="space-y-3" onSubmit={e => { e.preventDefault(); void submit(); }}><label className="block text-sm font-semibold">Project ZIP (max 50 MB)<input className={field} type="file" accept=".zip,application/zip" disabled={busy||!scannerReady} required={!file} onChange={e => { setFile(e.target.files?.[0] ?? null); pending.current = null; }} /></label><label className="block text-sm font-semibold">Submission description<textarea className={field} value={description} onChange={e => setDescription(e.target.value)} required maxLength={8000} disabled={busy}/></label><label className="block text-sm">Repository URL<input className={field} type="url" value={repository} onChange={e => setRepository(e.target.value)} required={project.repositoryRequired === true} disabled={busy}/></label><label className="block text-sm">Demo URL<input className={field} type="url" value={demo} onChange={e => setDemo(e.target.value)} required={project.demoRequired === true} disabled={busy}/></label><button className={primary} disabled={busy || !file || !scannerReady}>{submission ? "Resubmit project" : "Submit project"}</button></form> : <p className="text-sm text-slate-500">{uncertain ? "Submission outcome requires refresh before retrying." : !scannerReady&&row(project.access).canSubmit===true ? "Secure ZIP uploads are paused until the malware scanner is available." : !fresh ? "Refresh to verify current access." : row(project.access).unlocked!==true ? `Locked until Day ${project.unlockDay}.` : "Submission is currently read-only."}</p>}

      <button className={button} disabled={busy} onClick={() => { setVerifiedAt(0); setRefresh(n => n + 1); }}>Refresh review status</button></div>

    </div>}

    {progress && <p className="mt-4 text-sm font-semibold text-blue-700" role="status">{progress}</p>}

  </div></section>;

}



export default function StudentProjectsPage() {

  const [view,setView] = useState<"library"|"submissions">("library");

  const [page,setPage] = useState(1);

  const [refresh,setRefresh] = useState(0);

  const [selected,setSelected] = useState("");

  const [search,setSearch] = useState("");

  const [result,setResult] = useState<{ key:string; data?:Row; error?:string } | null>(null);

  const key = `${view}:${page}:${refresh}`;

  useEffect(() => {

    const c = new AbortController();

    api(`/api/student/projects?view=${view}&page=${page}&limit=20`, { signal: c.signal }).then(data => { if (!c.signal.aborted) { checkPolicy(data); if (view === "library") checkPlan(data.plan); if (data.page !== page || !Number.isSafeInteger(data.total) || Number(data.total) < 0 || data.totalPages !== Math.ceil(Number(data.total)/20)) throw new Error("Invalid pagination."); rows(data[view === "library" ? "projects" : "submissions"]).forEach(p => { id(p.projectId); if (view === "library") checkProject(p); else checkSubmission(p); }); setResult({ key,data }); } }).catch(e => { if (!c.signal.aborted) setResult({key,error:message(e)}); });

    return () => c.abort();

  },[view,page,key]);

  const current = result?.key === key ? result : null;

  const data = current?.data;

  const items = data ? rows(data[view === "library" ? "projects" : "submissions"]) : [];

  const filtered = items.filter(p => `${text(p.title)} ${text(p.domain)} ${text(p.projectId)}`.toLowerCase().includes(search.toLowerCase()));

  return <main className="mx-auto max-w-7xl space-y-5 p-4 text-slate-900 sm:p-6">

    <header className="rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-blue-800 p-7 text-white shadow-lg"><Link href="/student/dashboard" className="text-sm font-medium text-blue-200">Back to dashboard</Link><h1 className="mt-3 text-3xl font-bold tracking-tight">Internship Projects</h1><p className="mt-2 max-w-2xl text-sm text-blue-100">Follow the instructions PDF, submit your project ZIP, and track Student Admin review.</p></header>

    <div className="flex flex-wrap gap-2">{(["library","submissions"] as const).map(v => <button key={v} className={view === v ? primary : button} aria-pressed={view === v} disabled={!!selected} onClick={() => { setView(v); setPage(1); setSearch(""); }}>{v === "library" ? "Project library" : "My submissions"}</button>)}<button className={button} onClick={() => setRefresh(n => n+1)}>Refresh</button></div>

    {selected && <Workspace key={selected} projectId={selected} onClose={() => setSelected("")} onSubmitted={() => setRefresh(n => n+1)}/>}

    {!current && <p role="status" className={panel}>Loading verified projects…</p>}

    {current?.error && <p role="alert" className={panel}>{current.error}</p>}

    {data&&<><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{(view==="library"?[["Projects on this page",String(items.length)],["Available now",String(items.filter(p=>row(p.access).canSubmit===true).length)],["Locked",String(items.filter(p=>row(p.access).unlocked!==true).length)],["Internship day",`${data.currentDay} / ${data.durationDays}`]]:[["Submissions",String(data.total??items.length)],["Pending",String(items.filter(p=>p.status==="submitted").length)],["Approved",String(items.filter(p=>p.status==="approved").length)],["Changes requested",String(items.filter(p=>p.status==="rejected").length)]] as string[][]).map(([label,value])=><article className={panel} key={label}><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold text-slate-950">{value}</p></article>)}</div><input aria-label="Search current page" className={field} placeholder="Search projects" value={search} onChange={e=>setSearch(e.target.value)}/><div className="grid gap-4 lg:grid-cols-2">{filtered.map(p=>{const access=view==="library"?row(p.access):{};const unlocked=view!=="library"||access.unlocked===true;const attempt=Array.isArray(p.attempts)?p.attempts[p.attempts.length-1] as Row|undefined:undefined;return <article key={text(p.submissionId)||id(p.projectId)} className={panel}><div className="flex items-start justify-between gap-3"><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">{text(p.domain)||"Project"}</p><span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-900">{view==="library"?(unlocked?"Available":"Locked"):status(p.status)}</span></div><h2 className="mt-2 break-words text-xl font-bold">{text(p.title)||id(p.projectId)}</h2><p className="mt-2 line-clamp-3 text-sm text-slate-600">{text(p.description)}</p>{view==="library"?<p className="mt-3 text-sm text-slate-600">{text(p.projectType)==="final"?"Final project":"Mini project"} / Unlock day {text(p.unlockDay)} / Due day {text(p.dueDay)}</p>:<><p className="mt-3 text-sm text-slate-600">{text(p.projectId)} / {text(p.planCode)} / {date(text(attempt?.submittedAt))}</p>{text(attempt?.feedback)&&<p className="mt-2 whitespace-pre-wrap text-sm">Feedback: {text(attempt?.feedback)}</p>}</>}<button className={(unlocked?primary:button)+" mt-4"} disabled={!!selected||!unlocked} onClick={()=>setSelected(id(p.projectId))}>{unlocked?(view==="library"?"Open project workspace":"View submission"):`Locked until Day ${p.unlockDay}`}</button></article>})}</div>{!filtered.length&&<p className={panel}>{view==="library"?"No published projects match your domain and internship plan yet.":"No project submissions yet."}</p>}<nav className="flex items-center justify-between"><button className={button} disabled={!!selected||page<=1} onClick={()=>setPage(n=>n-1)}>Previous</button><span className="text-sm text-slate-500">Page {page} of {Math.max(1,Number(data.totalPages)||0)}</span><button className={button} disabled={!!selected||page>=Number(data.totalPages)||page>=10000} onClick={()=>setPage(n=>n+1)}>Next</button></nav></>}

  </main>;

}
