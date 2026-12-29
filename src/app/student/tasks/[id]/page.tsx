"use client";

import TaskEditor from "../TaskEditor";
import { TaskPreview, type Run } from "../TaskPreview";
const tool = "rounded-lg bg-blue-900 px-3 py-2 text-xs font-semibold hover:bg-blue-800 disabled:opacity-50";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

type FrontendCode = { html: string; css: string; javascript: string };
const emptyCode: FrontendCode = { html: "", css: "", javascript: "" };
type Rubric = { criterion: string; description: string; maximumPoints: number };
type Content = { text: string; links: string[]; repositoryUrl: string; code?: FrontendCode };
type Submission = { taskId: string; status: string; attemptCount: number; maximumAttempts: number; remainingAttempts: number; awardedPoints: number | null; maximumPoints: number; feedback: string; canResubmit: boolean; completionEligible: boolean; content: Content | null; attempts: { attemptNumber: number; submittedAt: string; lateSubmission: boolean; review: { decision: string; score: number | null; feedback: string; reviewedAt: string; rubricScores: { criterion: string; awardedPoints: number; maximumPoints: number; feedback: string }[] } | null }[] };
type Task = { starterCode?: FrontendCode; taskId: string; title: string; description: string; instructions: string; domain: string; planCode: string; durationDays: number; dayNumber: number; difficulty: string; topic: string; estimatedMinutes: number; maximumPoints: number; passingPoints: number; learningObjectives: string[]; resources: { title: string; url: string; description: string; type: string }[]; expectedOutcome: string; evaluationRubric: Rubric[]; submissionType: string; submissionRequired: boolean; reviewRequired: boolean; requiredForCompletion: boolean; allowLateSubmission: boolean; maximumAttempts: number; access: { unlocked: boolean; canSubmit: boolean; overdue: boolean; unlockAt: string; dueAt: string } };
type Draft = { code: FrontendCode; revision: number; updatedAt: string };
function validCode(value: unknown): value is FrontendCode { return object(value) && ["html", "css", "javascript"].every(key => typeof value[key] === "string" && new TextEncoder().encode(value[key] as string).length <= 65536); }
function parseDraft(value: unknown): Draft { if (!object(value) || !validCode(value.code) || typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 1 || !validDate(value.updatedAt)) throw new Error("Invalid saved draft."); return value as unknown as Draft; }
type Workspace = { serverTime: string; draft?: Draft | null; pdfAvailable?: boolean; internId: string; domain: string; planCode: string; durationDays: number; internshipEndsAt: string; internshipStatus: string; task: Task; submission: Submission | null };
const plans: Record<string, { name: string; days: number; price: number }> = { ONE_MONTH: { name: "1 Month", days: 30, price: 499 }, THREE_MONTHS: { name: "3 Months", days: 90, price: 999 }, SIX_MONTHS: { name: "6 Months", days: 180, price: 1699 } };
const panel = "rounded-2xl border border-slate-200 bg-white p-5 sm:p-7";
const control = "rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-50";
const primary = "rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50";
function date(value: string) { const time = new Date(value); return Number.isFinite(time.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(time) + " IST" : "Unavailable"; }
function https(value: string, repository = false) { try { const url = new URL(value); return value.length <= 2048 && url.protocol === "https:" && !url.username && !url.password && (!repository || (["github.com", "gitlab.com", "bitbucket.org"].includes(url.hostname) && !url.port && !url.search && !url.hash && url.pathname.split("/").filter(Boolean).length >= 2)); } catch { return false; } }
function label(value: string) { return value.replace(/-/g, " "); }
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function domainKey(value: unknown) { return typeof value === "string" ? value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() : ""; }
function nonnegative(value: unknown): boolean { return typeof value === "number" && Number.isFinite(value) && value >= 0; }
function validDate(value: unknown): boolean { return typeof value === "string" && Number.isFinite(Date.parse(value)); }
function validAttempt(value: unknown): boolean {
  if (!object(value) || !nonnegative(value.attemptNumber) || !validDate(value.submittedAt) || typeof value.lateSubmission !== "boolean") return false;
  const review = value.review;
  return review === null || (object(review) && typeof review.decision === "string" && typeof review.feedback === "string" && (review.score === null || nonnegative(review.score)) && Array.isArray(review.rubricScores) && review.rubricScores.every(v => object(v) && typeof v.criterion === "string" && typeof v.feedback === "string" && nonnegative(v.awardedPoints) && nonnegative(v.maximumPoints)));
}
function parse(value: unknown, id: string): Workspace { if (!object(value) || !object(value.task) || !validDate(value.serverTime)) throw new Error("Invalid task response."); const t = value.task; const plan = typeof value.planCode === "string" && Object.prototype.hasOwnProperty.call(plans, value.planCode) ? plans[value.planCode] : null; if (!plan || !domainKey(value.domain) || domainKey(t.domain) !== domainKey(value.domain) || value.durationDays !== plan.days || t.durationDays !== plan.days || t.planCode !== value.planCode || t.taskId !== id || typeof t.dayNumber !== "number" || !Number.isInteger(t.dayNumber) || t.dayNumber < 1 || t.dayNumber > plan.days || !object(t.access) || t.access.unlocked !== true || typeof t.access.canSubmit !== "boolean" || !Array.isArray(t.resources) || !Array.isArray(t.learningObjectives) || !Array.isArray(t.evaluationRubric) || typeof value.internId !== "string" || typeof value.internshipEndsAt !== "string" || !Number.isFinite(Date.parse(value.internshipEndsAt)) || typeof t.access.dueAt !== "string" || !Number.isFinite(Date.parse(t.access.dueAt)) || typeof t.title !== "string" || typeof t.description !== "string" || typeof t.instructions !== "string" || typeof t.submissionType !== "string" || !["none", "text", "link", "repository", "mixed", "file", "frontend"].includes(t.submissionType)) throw new Error("Task enrollment or access could not be verified."); if (value.submission !== null && (!object(value.submission) || value.submission.taskId !== id || !Array.isArray(value.submission.attempts) || typeof value.submission.status !== "string")) throw new Error("Invalid submission response."); if (value.internshipStatus !== "active" || !/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(value.internId) || !validDate(value.internshipStartedAt) || Date.parse(value.internshipEndsAt) - Date.parse(value.internshipStartedAt as string) !== plan.days * 86400000 || !validDate(t.access.unlockAt) || Date.parse(t.access.dueAt) > Date.parse(value.internshipEndsAt) || ![t.maximumPoints, t.passingPoints, t.estimatedMinutes, t.maximumAttempts].every(nonnegative) || ![t.submissionRequired, t.reviewRequired, t.requiredForCompletion, t.allowLateSubmission].every(v => typeof v === "boolean") || !t.learningObjectives.every(v => typeof v === "string") || !t.resources.every(v => object(v) && [v.title, v.url, v.description, v.type].every(x => typeof x === "string")) || !t.evaluationRubric.every(v => object(v) && typeof v.criterion === "string" && typeof v.description === "string" && nonnegative(v.maximumPoints))) throw new Error("Invalid task details.");
  const sub = value.submission;
  if (object(sub)) {
    if (![sub.attemptCount, sub.maximumAttempts, sub.remainingAttempts].every(nonnegative) || !(nonnegative(sub.maximumPoints) || (t.submissionType === "frontend" && sub.maximumPoints === null)) || !(sub.awardedPoints === null || nonnegative(sub.awardedPoints)) || typeof sub.feedback !== "string" || typeof sub.canResubmit !== "boolean" || typeof sub.completionEligible !== "boolean" || !Array.isArray(sub.attempts) || !sub.attempts.every(validAttempt) || !(sub.content === null || (object(sub.content) && (sub.content.code === undefined || sub.content.code === null || validCode(sub.content.code)) && typeof sub.content.text === "string" && typeof sub.content.repositoryUrl === "string" && Array.isArray(sub.content.links) && sub.content.links.every(v => typeof v === "string")))) throw new Error("Invalid submission details.");
  }
  if (value.draft != null) parseDraft(value.draft);
  return value as unknown as Workspace; }
class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function request(url: string, options: RequestInit = {}): Promise<Record<string, unknown>> { const response = await fetch(url, { ...options, signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000), credentials: "same-origin", redirect: "error", cache: "no-store", headers: { Accept: "application/json", ...options.headers } }); const body: unknown = await response.json().catch(() => null); if (!response.ok || !object(body) || body.success !== true || !object(body.data)) throw new ApiError(object(body) && typeof body.message === "string" ? body.message : `Request failed (${response.status}).`, response.status); return { ...body.data, serverTime: body.generatedAt }; }
function StudentTaskDetailPageContent({ id }: { id: string }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [text, setText] = useState("");
  const [links, setLinks] = useState("");
  const [repository, setRepository] = useState("");
  const [code, setCode] = useState<FrontendCode>(emptyCode);
  const [tab, setTab] = useState<keyof FrontendCode>("html");
  const [preview, setPreview] = useState<Run | null>(null);
  const [split,setSplit] = useState(50);
  const [output,setOutput] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const initialized = useRef("");
  const draftVersion = useRef(0);
  const savedCode = useRef("");
  const [draftState, setDraftState] = useState("Not saved");
  const [draftBlocked, setDraftBlocked] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);
  const [savedCodeSnapshot, setSavedCodeSnapshot] = useState("");
  const [pdfUrl, setPdfUrl] = useState("");
  const [pdfError, setPdfError] = useState("");
  const [pdfLoading, setPdfLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(0);
  const clock = useRef<{ server: number; received: number } | null>(null);
  const [verifiedAt, setVerifiedAt] = useState(0);
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);
  const generation = useRef(0);
  useEffect(() => { const tick = () => { const anchor = clock.current; if (anchor) setNow(anchor.server + Math.max(0, performance.now() - anchor.received)); }; tick(); const timer = window.setInterval(tick, 1000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { const controller = new AbortController(); const current = ++generation.current; async function load() { if (current === 1) setLoading(true); setError(""); try { if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error("Invalid task identifier."); const result = parse(await request(`/api/student/tasks?${new URLSearchParams({ taskId: id })}`, { signal: controller.signal }), id); if (!controller.signal.aborted && generation.current === current) { const server = Date.parse(result.serverTime); clock.current = { server, received: performance.now() }; setNow(server); setWorkspace(result); setVerifiedAt(server); setUncertain(false); } } catch (cause) { if (!controller.signal.aborted) { setUncertain(true); if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) { setWorkspace(null); setPreview(null); } setError(cause instanceof Error ? cause.message : "Unable to load task."); } } finally { if (!controller.signal.aborted) setLoading(false); } } void load(); return () => { controller.abort(); generation.current = current + 1; }; }, [id, revision]);
  useEffect(() => {
    const refresh = () => { if (!busy.current && document.visibilityState === "visible") setRevision(v => v + 1); };
    const timer = window.setInterval(refresh, 60000);
    return () => window.clearInterval(timer);
  }, []);
  const task = workspace?.task;
  const submission = workspace?.submission;
  const frontend = task?.submissionType === "frontend";
  useEffect(() => {
    if (!workspace) return;
    const key = `${workspace.internId}:${workspace.task.taskId}:${workspace.submission?.attemptCount ?? 0}`;
    if (initialized.current === key) return;
    initialized.current = key;
    setText(workspace.submission?.content?.text ?? "");
    setLinks(workspace.submission?.content?.links.join("\n") ?? "");
    setRepository(workspace.submission?.content?.repositoryUrl ?? "");
    if (workspace.task.submissionType !== "frontend") return;
    const draft = workspace.draft;
    const saved = draft?.code ?? workspace.submission?.content?.code ?? workspace.task.starterCode;
    draftVersion.current = draft?.revision ?? 0;
    savedCode.current = JSON.stringify(validCode(saved) ? saved : emptyCode);
    setSavedCodeSnapshot(savedCode.current);
    setDraftState(draft ? "Saved" : "Not saved");
    setDraftBlocked(false);
    setCode(saved && typeof saved.html === "string" && typeof saved.css === "string" && typeof saved.javascript === "string" ? { html: saved.html, css: saved.css, javascript: saved.javascript } : { ...emptyCode });
    setPreview(null);
  }, [workspace]);
  function runCode() {
    if (uncertain || !validCode(code) || !workspace || now >= Date.parse(workspace.internshipEndsAt)) return;
    setPreview({source:code,id:crypto.randomUUID()}); setOutput(true); setInstructionsOpen(false);


  }
  const end = workspace ? Date.parse(workspace.internshipEndsAt) : 0;
  const due = task ? Date.parse(task.access.dueAt) : 0;
  const canSubmit = !!(workspace && task && now && !uncertain && now - verifiedAt < 90000 && task.access.canSubmit && task.submissionRequired && task.submissionType !== "file" && task.submissionType !== "none" && workspace.internshipStatus === "active" && now < end && (now < due || task.allowLateSubmission) && (!submission || (submission.canResubmit === true && submission.status !== "approved")));
  const dirty = JSON.stringify(code) !== savedCodeSnapshot;
  const saveDraft = useCallback(async () => {
    if (!frontend || !canSubmit || draftBlocked || busy.current || !dirty || !validCode(code)) return;
    busy.current = true;
    setDraftSaving(true);
    setDraftState("Saving…");
    const snapshot = JSON.stringify(code);
    try {
      const result = await request("/api/student/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save-draft", taskId: id, code, attemptCount: submission?.attemptCount ?? 0, revision: draftVersion.current }) });
      const draft = parseDraft(result.draft);
      if (draft.revision !== draftVersion.current + 1 || JSON.stringify(draft.code) !== snapshot) throw new Error("Draft confirmation could not be verified.");
      draftVersion.current = draft.revision;
      savedCode.current = snapshot;
      setSavedCodeSnapshot(snapshot);
      setDraftState("Saved");
    } catch (cause) {
      setDraftBlocked(cause instanceof ApiError && cause.status === 409);
      setDraftState(cause instanceof ApiError && cause.status === 409 ? "Draft conflict — copy your code before reloading" : "Save unconfirmed — retry Save draft");
    } finally { busy.current = false; setDraftSaving(false); }
  }, [frontend, canSubmit, draftBlocked, dirty, code, id, submission]);
  useEffect(() => {
    if (!frontend || !canSubmit || !dirty || draftBlocked || draftSaving || saving || draftState.startsWith("Save unconfirmed")) return;
    const timer = window.setTimeout(() => { void saveDraft(); }, 1800);
    return () => window.clearTimeout(timer);
  }, [code, frontend, canSubmit, dirty, draftBlocked, draftSaving, saving, saveDraft, draftState]);
  useEffect(() => {
    if (!dirty || !frontend) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, frontend]);
  useEffect(() => {
    if (!instructionsOpen || !workspace?.pdfAvailable || uncertain) return;
    const controller = new AbortController();
    let url = "";
    void (async () => {
      setPdfLoading(true);
      setPdfError("");
      try {
        const result = await request(`/api/student/tasks?${new URLSearchParams({ taskId: id, view: "pdf" })}`, { signal: controller.signal });
        const pdf = result.pdf;
        if (!object(pdf) || typeof pdf.contentBase64 !== "string" || pdf.contentBase64.length > 4194304 || typeof pdf.sizeBytes !== "number") throw new Error("Invalid PDF response.");
        const raw = atob(pdf.contentBase64);
        if (raw.length !== pdf.sizeBytes || !raw.startsWith("%PDF-")) throw new Error("Invalid PDF content.");
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(new Blob([Uint8Array.from(raw, c => c.charCodeAt(0))], { type: "application/pdf" }));
        setPdfUrl(url);
      } catch (cause) { if (!controller.signal.aborted) setPdfError(cause instanceof Error ? cause.message : "Unable to load PDF."); }
      finally { if (!controller.signal.aborted) setPdfLoading(false); }
    })();
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); setPdfUrl(""); setPdfLoading(false); };
  }, [id, instructionsOpen, workspace?.pdfAvailable, workspace?.internshipEndsAt, uncertain]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canSubmit || !task || !workspace || busy.current || draftBlocked) return;
    setError(""); setNotice("");
    const type = task.submissionType; const content = text.trim(); const urls = [...new Set(links.split(/\r?\n/).map(v => v.trim()).filter(Boolean))]; const repo = repository.trim();
    const useText = type === "text" || type === "mixed"; const useLinks = type === "link" || type === "mixed"; const useRepo = type === "repository" || type === "mixed";
    if ((type === "text" && content.length < 10) || (useText && content.length > 30000) || (type === "link" && !urls.length) || (useLinks && (urls.length > 10 || urls.some(v => !https(v)))) || (type === "repository" && !repo) || (useRepo && repo && !https(repo, true)) || (type === "mixed" && !content && !urls.length && !repo)) { setError("Enter valid submission content. Text requires 10 characters for text-only tasks; links must use HTTPS and repositories must be supported Git hosting URLs."); return; }
    if (frontend && (!code.html.trim() || Object.values(code).some(value => new TextEncoder().encode(value).length > 65536))) { setError("HTML is required. Each source file must be at most 64 KiB."); return; }
    const payload = { ...(frontend ? { code } : {}), action: "submit-task", taskId: task.taskId, ...(useText && content ? { text: content } : {}), ...(useLinks && urls.length ? { links: urls } : {}), ...(useRepo && repo ? { repositoryUrl: repo } : {}) };
    if (busy.current) return;
    if (!window.confirm(submission ? "Submit your revised work for review?" : "Submit this work for review?")) return;
    busy.current = true; setSaving(true); const current = generation.current;
    try { const fingerprint = JSON.stringify({ internId: workspace.internId, payload }); if (retry.current?.fingerprint !== fingerprint) retry.current = { fingerprint, key: crypto.randomUUID() }; const result = await request("/api/student/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, idempotencyKey: retry.current.key }) }); if (!object(result.submission) || result.submission.taskId !== task.taskId || result.internId !== workspace.internId || result.planCode !== workspace.planCode || domainKey(result.domain) !== domainKey(workspace.domain)) throw new Error("Submission confirmation could not be verified. Refresh before retrying."); if (generation.current !== current) return; retry.current = null; setText(""); setLinks(""); setRepository(""); setNotice("Submission saved successfully. Your review status will appear below."); setRevision(v => v + 1); } catch (cause) { if (generation.current === current) { setUncertain(true); setError(cause instanceof Error ? `${cause.message} Refresh to verify the current submission before retrying.` : "Unable to confirm submission. Refresh before retrying."); } } finally { busy.current = false; setSaving(false); }
  }
  if (frontend && task && workspace && !uncertain && now < end) {
    return <dialog aria-label="Daily task workspace" ref={node => { if (node && !node.open) node.showModal(); }}
      onCancel={event=>{ event.preventDefault(); setInstructionsOpen(false); }}
      className="fixed inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none flex-col bg-slate-100 text-slate-900">
      <div className="flex h-full w-full flex-col bg-slate-100">
      <header className="flex flex-wrap items-center gap-2 bg-blue-950 p-3 text-white">
        <Link href="/student/tasks" className="rounded-lg border border-blue-500 px-3 py-2 text-xs" onClick={e=>{
          if (dirty && !window.confirm("Leave without saving your latest edits?")) e.preventDefault();
        }}>← Back to Tasks</Link>
        <h1 className="mr-auto max-w-full truncate px-2 font-semibold">Day {task.dayNumber} · {task.title}</h1>
        <button type="button" className={tool} onClick={()=>setInstructionsOpen(!instructionsOpen)}>Instructions{workspace.pdfAvailable && " / PDF"}</button>
        <button type="button" className={tool} disabled={!canSubmit || !dirty || draftSaving || saving || draftBlocked} onClick={()=>void saveDraft()}>Save draft</button>
        <button type="button" className={tool} onClick={runCode}>{preview ? "Run again" : "Run"}</button>
        <form onSubmit={submit}><button className="rounded-lg bg-blue-500 px-3 py-2 text-xs font-bold disabled:opacity-50" disabled={!canSubmit || saving || draftSaving || draftBlocked || !code.html.trim()}>{submission ? "Resubmit" : "Submit task"}</button></form>
        <button type="button" className={tool} onClick={async e=>{
          try { if(document.fullscreenElement) await document.exitFullscreen();
            else await e.currentTarget.closest("dialog")?.querySelector("section")?.parentElement?.requestFullscreen();
          } catch {setNotice("Full viewport active. Browser fullscreen unavailable.");}
        }}>Fullscreen</button>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 text-xs">
        {draftBlocked && <button className={control} onClick={()=>{ if(window.confirm("Discard local changes and load the server draft?")){ initialized.current=""; setRevision(v=>v+1); } }}>Load saved draft</button>}
        <span role="status">{draftBlocked || draftSaving || draftState.startsWith("Save unconfirmed") ? draftState : dirty ? "Unsaved changes" : draftState}</span>
        <span>{submission ? label(submission.status) + " · " : ""}Due {date(task.access.dueAt)}</span>
        <label className="hidden items-center gap-2 lg:flex">Editor width
          <input type="range" min="30" max="70" value={split} onChange={e=>setSplit(Number(e.target.value))}/>
        </label>
        <div className="flex gap-3 lg:hidden">
          <button aria-pressed={!instructionsOpen && !output} onClick={()=>{setInstructionsOpen(false);setOutput(false)}}>Editor</button>
          <button aria-pressed={!instructionsOpen && output} onClick={()=>{setInstructionsOpen(false);setOutput(true)}}>Output</button>
        </div>
      </div>
      {(notice || error || submission?.feedback) && <p role="status" className="max-h-20 overflow-auto break-words bg-amber-50 p-2 text-sm text-amber-900">{error || notice || submission?.feedback}</p>}
      <section className="relative flex min-h-0 flex-1">
        <div style={{"--editor":split+"%"} as React.CSSProperties} className={(output ? "hidden " : "flex ")+"min-w-0 w-full flex-col bg-slate-950 text-white lg:flex lg:w-(--editor)"}>
          <div className="flex border-b border-slate-700">{(["html","css","javascript"] as const).map(name =>
            <button key={name} aria-pressed={tab===name} onClick={()=>setTab(name)} className="px-4 py-3 text-xs font-semibold aria-pressed:bg-blue-700">{name.toUpperCase()}</button>)}</div>
          <TaskEditor key={tab} language={tab} value={code[tab]} locked={!canSubmit || saving}
            update={value=>setCode(old=>({...old,[tab]:value}))}/>
        </div>
        <div className={(output ? "block " : "hidden ")+"min-w-0 flex-1 lg:block"}>
          {preview ? <TaskPreview key={preview.id} run={preview} stop={()=>setPreview(null)}/> :
            <div className="grid h-full place-items-center text-sm text-slate-600">Select Run to preview your work.</div>}
        </div>
        {instructionsOpen && <aside className="absolute inset-y-0 right-0 z-10 w-full max-w-2xl overflow-auto bg-white p-5 shadow-xl">
          <button type="button" className={control} onClick={()=>setInstructionsOpen(false)}>Close instructions</button>
          <h2 className="my-4 text-xl font-bold">{task.title}</h2>
          <p className="whitespace-pre-wrap break-words">{task.description}</p>
          <p className="my-4 whitespace-pre-wrap break-words">{task.instructions}</p>
          <ul className="list-inside list-disc">{task.learningObjectives.map((v,i)=><li key={i}>{v}</li>)}</ul>
          <p className="my-4 whitespace-pre-wrap break-words">{task.expectedOutcome}</p>
          {task.evaluationRubric.map(item=><p key={item.criterion}>{item.criterion} · {item.description}</p>)}
          {task.resources.map((r,i)=><a key={i} className="block text-blue-700 underline" href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a>)}
          {submission?.attempts.map(a=><p className="mt-3" key={a.attemptNumber}>Attempt {a.attemptNumber} · {date(a.submittedAt)} · {a.review?.feedback || "Pending review"}</p>)}
          {pdfLoading && "Loading PDF…"}{pdfError}
          {pdfUrl && <><a className="my-3 block text-blue-700 underline" href={pdfUrl} download="instructions.pdf">Download PDF</a>
            <iframe title="Instructions PDF" sandbox="" referrerPolicy="no-referrer" src={pdfUrl} className="h-[65vh] w-full"/></>}
        </aside>}
      </section>
      </div>
    </dialog>;
  }
  return <main className="min-h-screen bg-slate-50 text-slate-900"><div className="mx-auto max-w-[1600px] space-y-6 px-4 py-8 sm:px-6">
    <nav className="flex flex-wrap items-center justify-between gap-3"><Link href="/student/tasks" onClick={event => { if ((dirty && frontend || saving || draftSaving) && !window.confirm("Leave this workspace? Unsaved changes may be lost.")) event.preventDefault(); }} className="text-sm font-semibold text-blue-700 hover:text-blue-900">← Back to tasks</Link><button type="button" className={control} disabled={loading || saving || draftSaving} onClick={() => setRevision(v => v + 1)}>Refresh task</button></nav>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800">{notice}</p>}
    {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</div>}
    {loading && <section role="status" className={`${panel} py-16 text-center`}>Loading verified task details…</section>}
    {!loading && !workspace && <section className={panel}><h1 className="text-xl font-bold">Task unavailable</h1><p className="mt-2 text-sm text-slate-600">Access requires a verified internship enrollment and an unlocked published task.</p><Link href="/student/dashboard" className="mt-4 inline-block text-blue-700">Return to dashboard</Link></section>}
    {!loading && workspace && (uncertain || now >= end) && <section className={panel} role="alert">Workspace access requires verification. Refresh the task to continue.</section>}
    {!loading && workspace && task && !uncertain && now < end && <>
      <header className="rounded-3xl border border-blue-200 bg-gradient-to-br from-blue-50 via-white to-blue-50 p-6 sm:p-9 shadow-xl"><p className="text-xs font-semibold uppercase tracking-widest text-blue-700">CyberNet Technology · Training & Evaluation</p><h1 className="mt-3 break-words text-3xl font-bold">{task.title}</h1><p className="mt-3 text-slate-700">{task.domain} · {plans[workspace.planCode].name} · ₹{plans[workspace.planCode].price.toLocaleString("en-IN")} · Day {task.dayNumber} of {task.durationDays}</p><p className="mt-2 text-xs text-blue-800">Intern ID: {workspace.internId} · Verified enrollment</p><div className="mt-5 flex flex-wrap gap-3 text-sm"><span className="rounded-lg bg-blue-500/20 px-3 py-2 capitalize">{submission ? label(submission.status) : task.submissionRequired ? canSubmit ? "Available" : "Submission closed" : "Learning activity"}</span><span className="rounded-lg bg-slate-100 px-3 py-2 capitalize">{task.difficulty}</span><span className="rounded-lg bg-slate-100 px-3 py-2">{task.estimatedMinutes} minutes</span>{!frontend && <span className="rounded-lg bg-slate-100 px-3 py-2">{task.maximumPoints} points</span>}</div></header>
      <div className="grid gap-4 sm:grid-cols-3">{[["Submission deadline", date(task.access.dueAt)], ["Internship ends", date(workspace.internshipEndsAt)], [frontend ? "Review" : "Passing score", frontend ? "Student Admin approval" : `${task.passingPoints} / ${task.maximumPoints}`]].map(([name, value]) => <section key={name} className={panel}><p className="text-xs text-slate-600">{name}</p><p className="mt-2 font-semibold">{value}</p></section>)}</div>
      <section className={panel}><button type="button" className={control} onClick={() => setInstructionsOpen(v => !v)}>{instructionsOpen ? "Hide instructions" : "Show task instructions"}</button>{frontend && <p className="mt-2 text-xs text-slate-500">{workspace.pdfAvailable ? "PDF instructions available" : "No PDF instructions attached"}</p>}{instructionsOpen && workspace.pdfAvailable && <div className="mt-4">{pdfLoading && <p role="status">Loading PDF…</p>}{pdfError && <p role="alert">{pdfError}</p>}{pdfUrl && <><iframe title="Task PDF instructions" sandbox="" referrerPolicy="no-referrer" src={pdfUrl} className="h-[600px] w-full rounded-xl border"/><a href={pdfUrl} download="task-instructions.pdf" className="mt-2 inline-block text-sm text-blue-700">Download instructions</a></>}</div>}{(!frontend || instructionsOpen) && <><h2 className="mt-4 text-xl font-bold">Task description</h2><p className="mt-4 whitespace-pre-wrap break-words leading-7 text-slate-700">{task.description}</p><h2 className="mt-7 text-lg font-bold">Instructions</h2><p className="mt-3 whitespace-pre-wrap break-words leading-7 text-slate-700">{task.instructions}</p>{task.learningObjectives.length > 0 && <><h2 className="mt-7 font-bold">Learning objectives</h2><ul className="mt-3 list-disc space-y-2 pl-5 text-slate-700">{task.learningObjectives.map((item, i) => <li key={i} className="break-words">{item}</li>)}</ul></>}{task.expectedOutcome && <><h2 className="mt-7 font-bold">Expected outcome</h2><p className="mt-3 whitespace-pre-wrap break-words text-slate-700">{task.expectedOutcome}</p></>}</>}</section>
      {task.resources.length > 0 && <section className={panel}><h2 className="text-lg font-bold">Learning resources</h2><div className="mt-4 grid gap-3 sm:grid-cols-2">{task.resources.map((resource, i) => <article key={i} className="rounded-xl border border-slate-300 p-4"><p className="text-xs capitalize text-slate-600">{resource.type}</p>{https(resource.url) ? <a href={resource.url} target="_blank" rel="noopener noreferrer" className="mt-2 block break-words font-semibold text-blue-700">{resource.title} ↗</a> : <p className="mt-2">{resource.title}</p>}<p className="mt-2 break-words text-sm text-slate-600">{resource.description}</p></article>)}</div></section>}
      {task.evaluationRubric.length > 0 && <section className={panel}><h2 className="text-lg font-bold">Evaluation criteria</h2><div className="mt-4 divide-y divide-slate-200">{task.evaluationRubric.map((item, i) => <div key={i} className="flex justify-between gap-4 py-4"><div><h3 className="font-semibold break-words">{item.criterion}</h3><p className="mt-1 text-sm text-slate-600 break-words">{item.description}</p></div>{!frontend && <span className="shrink-0 text-blue-700">{item.maximumPoints} pts</span>}</div>)}</div></section>}
      {submission && <section className={panel}><h2 className="text-xl font-bold">Submission and review</h2><p className="mt-3 capitalize text-blue-700">{label(submission.status)} · Attempt {submission.attemptCount}/{submission.maximumAttempts}</p>{!frontend && submission.awardedPoints !== null && <p className="mt-3 text-2xl font-bold">{submission.awardedPoints}/{submission.maximumPoints} points</p>}{submission.feedback && <p className="mt-4 whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 text-slate-700">{submission.feedback}</p>}<p className="mt-3 text-sm text-slate-600">Remaining attempts: {submission.remainingAttempts}. {submission.completionEligible ? "Approved completion evidence recorded." : "Completion approval is not yet recorded."}</p>{submission.content && <div className="mt-5 space-y-2 rounded-xl bg-slate-50 p-4"><h3 className="font-semibold">Latest submitted work</h3><p className="whitespace-pre-wrap break-words text-sm text-slate-700">{submission.content.text}</p>{[...submission.content.links, submission.content.repositoryUrl].filter(Boolean).map((url, i) => https(url) ? <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="block break-all text-sm text-blue-700">{url}</a> : <p key={i} className="break-all text-sm">{url}</p>)}</div>}<h3 className="mt-6 font-bold">Attempt history</h3>{submission.attempts.map(attempt => <details key={attempt.attemptNumber} className="mt-3 rounded-xl border border-slate-300 p-4"><summary className="cursor-pointer text-sm">Attempt {attempt.attemptNumber} · {date(attempt.submittedAt)}{attempt.lateSubmission ? " · Late" : ""}</summary>{attempt.review ? <div className="mt-3 space-y-2 text-sm"><p className="capitalize">{label(attempt.review.decision)} · {!frontend && `${attempt.review.score ?? "—"} points`}</p><p className="whitespace-pre-wrap break-words text-slate-700">{attempt.review.feedback}</p>{attempt.review.rubricScores?.map((score, i) => <div key={i} className="rounded-lg bg-slate-50 p-3"><p>{score.criterion}{!frontend && `: ${score.awardedPoints}/${score.maximumPoints}`}</p><p className="break-words text-slate-600">{score.feedback}</p></div>)}</div> : <p className="mt-3 text-sm text-slate-600">Awaiting review.</p>}</details>)}</section>}







      <section className={panel}><h2 className="text-xl font-bold">{submission ? "Revise your work" : "Submit your work"}</h2><p className="mt-2 text-sm text-slate-600">Submission format: {task.submissionType}. {task.allowLateSubmission ? "Late submissions are permitted until internship expiry." : "Late submissions are not permitted."}</p>{canSubmit ? <form onSubmit={submit} className="mt-5 space-y-5"><fieldset disabled={saving || draftSaving || (frontend && draftBlocked)} className="space-y-5">{["text", "mixed"].includes(task.submissionType) && <label className="block text-sm">Solution / explanation<textarea className={`${control} mt-2 block w-full`} rows={10} maxLength={30000} minLength={task.submissionType === "text" ? 10 : undefined} required={task.submissionType === "text"} value={text} onChange={e => setText(e.target.value)}/><span className="mt-1 block text-xs text-slate-600">{text.length}/30000</span></label>}{["link", "mixed"].includes(task.submissionType) && <label className="block text-sm">HTTPS links (one per line, maximum 10)<textarea className={`${control} mt-2 block w-full`} rows={4} maxLength={20500} required={task.submissionType === "link"} value={links} onChange={e => setLinks(e.target.value)}/></label>}{["repository", "mixed"].includes(task.submissionType) && <label className="block text-sm">GitHub, GitLab or Bitbucket repository<input className={`${control} mt-2 block w-full`} type="url" maxLength={2048} required={task.submissionType === "repository"} value={repository} onChange={e => setRepository(e.target.value)}/></label>}<p className="text-xs text-slate-600">Do not include passwords, API keys or private credentials. Submissions are reviewed by authorized Student Operations staff.</p><button type="submit" disabled={saving || draftSaving || (frontend && draftBlocked)} className={primary}>{saving ? "Submitting…" : submission ? "Submit revision" : "Submit task"}</button></fieldset></form> : <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-700">{task.submissionType === "file" ? "Secure file uploads are not currently available. Contact Student Operations." : !task.submissionRequired ? "No submission is required for this learning activity." : submission && !submission.canResubmit ? "No further submission is currently permitted. Check your review status above." : "Submission is unavailable under your current deadline or enrollment status."}</p>}</section>
    </>}
    <footer className="border-t border-slate-200 py-5 text-xs text-slate-500">CyberNet Technology · Student Operations · All deadlines in IST</footer>
  </div></main>;
}

export default function StudentTaskDetailPage() {
  const params = useParams<{ id?: string; taskId?: string }>();
  const taskId = typeof params.id === "string" ? params.id : typeof params.taskId === "string" ? params.taskId : "";
  return <StudentTaskDetailPageContent key={taskId} id={taskId} />;
}
