"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type Row = Record<string, unknown>;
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
  if (!response.ok || body.success !== true) throw new Error(text(body.message) || text(body.code) || "Request failed.");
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
  const operation = useRef<AbortController | null>(null);
  const objectUrl = useRef("");
  const pending = useRef<{ file: File; uploadId: string; requestId: string; storageId?: string } | null>(null);
  useEffect(() => {
    const c = new AbortController();
    api(`/api/student/projects?view=detail&projectId=${encodeURIComponent(projectId)}`, { signal: c.signal }).then(d => { if (!c.signal.aborted) { setDetail(d); setError(""); } }).catch(e => { if (!c.signal.aborted) setError(message(e)); });
    return () => c.abort();
  }, [projectId, refresh]);
  useEffect(() => () => { operation.current?.abort(); if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); }, []);
  const project = detail?.project ? row(detail.project) : null;
  const submission = detail?.submission ? row(detail.submission) : null;
  const attempts = submission ? rows(submission.attempts) : [];
  const canSubmit = project && row(project.access).canSubmit === true && (!submission || (submission.status === "rejected" && project.allowResubmission === true && attempts.length < Number(project.maximumAttempts)));
  async function documentFile(download: boolean) {
    if (operation.current || !project?.document) return;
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
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      const href = URL.createObjectURL(blob); objectUrl.current = href; setPdf(href);
      if (download) { const a = document.createElement("a"); a.href = href; a.download = text(doc.fileName) || "project.pdf"; a.click(); }
    } catch (e) { if (!c.signal.aborted) setError(message(e)); } finally { operation.current = null; if (!c.signal.aborted) { setBusy(false); setProgress(""); } }
  }
  async function submit() {
    if (operation.current || !canSubmit || !file) return;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,175}\\.zip$/i.test(file.name) || file.size < 22 || file.size > 50 * 1024 * 1024) { setError("Choose a valid ZIP file up to 50 MB with a simple filename."); return; }
    if (!description.trim() || description.length > 8000 || (project?.repositoryRequired === true && !repository.trim()) || (project?.demoRequired === true && !demo.trim())) { setError("Complete all required submission fields."); return; }
    for (const value of [repository, demo]) { if (value.trim()) { try { const u = new URL(value.trim()); if (u.protocol !== "https:" || u.username || u.password || u.port) throw new Error(); } catch { setError("Enter valid HTTPS links."); return; } } }
    if (!window.confirm("Submit this project for Student Admin review? It will be read-only while pending.")) return;
    const c = new AbortController(); operation.current = c; setBusy(true); setError("");
    try {
      if (!pending.current || pending.current.file !== file) pending.current = { file, uploadId: crypto.randomUUID(), requestId: crypto.randomUUID() };
      const job = pending.current;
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
      await api("/api/student/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, requestId: job.requestId, storageId: job.storageId, description: description.trim(), repositoryUrl: repository.trim(), demoUrl: demo.trim() }), signal: signal() });
      pending.current = null; setFile(null); setDescription(""); setRepository(""); setDemo(""); setDetail(null); setRefresh(n => n + 1); onSubmitted();
    } catch (e) { if (!c.signal.aborted) setError(message(e) + " Refresh status before retrying if the submission may have completed."); } finally { operation.current = null; if (!c.signal.aborted) { setBusy(false); setProgress(""); } }
  }
  return <section className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">{text(project?.title) || "Project workspace"}</h2><button className={button} disabled={busy} onClick={onClose}>Close workspace</button></div>
    {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {!project && !error && <p role="status" className="mt-4">Loading project…</p>}
    {project && <div className="mt-5 grid gap-6 lg:grid-cols-2">
      <div className="space-y-4"><p className="text-sm text-blue-700">{text(project.domain)} · {text(project.projectType)}</p><p className="whitespace-pre-wrap break-words text-sm">{text(project.description)}</p><p className="whitespace-pre-wrap break-words text-sm">{text(project.instructions)}</p><p className="text-sm text-slate-500">Due: {date(row(project.access).dueAt)}</p>
      {project.document ? <div className="rounded-xl border border-blue-100 p-4"><p className="font-semibold">Project instructions PDF</p><p className="my-2 break-all text-sm">{text(row(project.document).fileName)}</p><div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={() => void documentFile(false)}>Load PDF</button><button className={button} disabled={busy} onClick={() => void documentFile(true)}>Download PDF</button>{pdf && <a className={button} href={pdf} target="_blank" rel="noopener noreferrer">Open PDF preview</a>}</div></div> : <p className="text-sm text-slate-500">No PDF attached.</p>}
      </div>
      <div className="space-y-4"><div className="rounded-xl bg-blue-50 p-4"><p className="text-xs text-slate-500">Review status</p><p className="font-bold">{status(submission?.status)}</p></div>
      {attempts.map((a,i) => <div key={i} className="rounded-xl border border-slate-200 p-3 text-sm"><p className="font-semibold">Attempt {i+1} · {status(a.status)}</p><p className="text-slate-500">{date(a.submittedAt)}</p>{text(a.feedback) && <p className="mt-2 whitespace-pre-wrap break-words">{text(a.feedback)}</p>}</div>)}
      {canSubmit ? <form className="space-y-3" onSubmit={e => { e.preventDefault(); void submit(); }}><label className="block text-sm font-semibold">Project ZIP (max 50 MB)<input className={field} type="file" accept=".zip,application/zip" disabled={busy} required={!file} onChange={e => { setFile(e.target.files?.[0] ?? null); pending.current = null; }} /></label><label className="block text-sm font-semibold">Submission description<textarea className={field} value={description} onChange={e => setDescription(e.target.value)} required maxLength={8000} disabled={busy}/></label><label className="block text-sm">Repository URL<input className={field} type="url" value={repository} onChange={e => setRepository(e.target.value)} required={project.repositoryRequired === true} disabled={busy}/></label><label className="block text-sm">Demo URL<input className={field} type="url" value={demo} onChange={e => setDemo(e.target.value)} required={project.demoRequired === true} disabled={busy}/></label><button className={primary} disabled={busy || !file}>{submission ? "Resubmit project" : "Submit final project"}</button></form> : <p className="text-sm text-slate-500">Submission is currently read-only.</p>}
      <button className={button} disabled={busy} onClick={() => setRefresh(n => n + 1)}>Refresh review status</button></div>
    </div>}
    {progress && <p className="mt-4 text-sm font-semibold text-blue-700" role="status">{progress}</p>}
  </section>;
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
    api(`/api/student/projects?view=${view}&page=${page}&limit=20`, { signal: c.signal }).then(data => { if (!c.signal.aborted) { rows(data[view === "library" ? "projects" : "submissions"]).forEach(p => id(p.projectId)); setResult({ key,data }); } }).catch(e => { if (!c.signal.aborted) setResult({key,error:message(e)}); });
    return () => c.abort();
  },[view,page,key]);
  const current = result?.key === key ? result : null;
  const data = current?.data;
  const items = data ? rows(data[view === "library" ? "projects" : "submissions"]) : [];
  const filtered = items.filter(p => `${text(p.title)} ${text(p.domain)} ${text(p.projectId)}`.toLowerCase().includes(search.toLowerCase()));
  return <main className="mx-auto max-w-7xl space-y-5 p-4 text-slate-900 sm:p-6">
    <header className="rounded-3xl bg-gradient-to-br from-slate-900 to-blue-900 p-7 text-white"><Link href="/student/dashboard" className="text-sm text-blue-200">Back to dashboard</Link><h1 className="mt-3 text-3xl font-bold">Internship Projects</h1><p className="mt-2 text-sm text-blue-100">Build practical projects in your enrolled domain and submit your work for manual review.</p></header>
    <div className="flex flex-wrap gap-2">{(["library","submissions"] as const).map(v => <button key={v} className={view === v ? primary : button} aria-pressed={view === v} onClick={() => { setView(v); setPage(1); setSearch(""); }}>{v === "library" ? "Project library" : "My submissions"}</button>)}<button className={button} onClick={() => setRefresh(n => n+1)}>Refresh</button></div>
    {selected && <Workspace key={selected} projectId={selected} onClose={() => setSelected("")} onSubmitted={() => setRefresh(n => n+1)}/>}
    {!current && <p role="status" className={panel}>Loading verified projects…</p>}
    {current?.error && <p role="alert" className={panel}>{current.error}</p>}
    {data && <><div className="grid gap-3 sm:grid-cols-3">{[["Records",String(data.total ?? 0)],["Internship day",view === "library" ? `${data.currentDay} / ${data.durationDays}` : "—"],["Review process","Manual approval"]].map(([label,value]) => <div key={label} className={panel}><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-xl font-bold">{value}</p></div>)}</div><input aria-label="Search current page" className={field} placeholder="Search current page" value={search} onChange={e => setSearch(e.target.value)}/><div className="grid gap-4 lg:grid-cols-2">{filtered.map(p => <article key={text(p.submissionId) || id(p.projectId)} className={panel}><p className="text-xs font-semibold uppercase text-blue-700">{text(p.domain) || "Project submission"}</p><h2 className="mt-2 break-words text-xl font-bold">{text(p.title) || id(p.projectId)}</h2><p className="mt-2 line-clamp-3 text-sm text-slate-600">{text(p.description)}</p><p className="mt-3 text-sm">{view === "library" ? `${text(p.projectType)} · Day ${p.unlockDay} · ${row(p.access).canSubmit === true ? "Open" : "Read only"}` : status(p.status)}</p><button className={primary+" mt-4"} disabled={!!selected} onClick={() => setSelected(id(p.projectId))}>Open project workspace</button></article>)}</div>{!filtered.length && <p className={panel}>No matching records. Projects appear when published and unlocked for your enrollment.</p>}<nav className="flex items-center justify-between"><button className={button} disabled={page<=1} onClick={() => setPage(n=>n-1)}>Previous</button><span className="text-sm">Page {page} of {Math.max(1,Number(data.totalPages)||0)}</span><button className={button} disabled={page>=Number(data.totalPages)} onClick={() => setPage(n=>n+1)}>Next</button></nav></>}
  </main>;
}
