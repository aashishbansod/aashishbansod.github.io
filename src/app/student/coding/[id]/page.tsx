"use client";

import Link from "next/link";
import { runBrowserCoding, supportsBrowserCoding, type BrowserExecutionResult } from "@/lib/coding-runtime";
import { ProblemPdf } from "@/app/AssignmentViewer";
import { lazy, Suspense } from "react";
const Editor = lazy(async()=>{
  const [react,monaco]=await Promise.all([import("@monaco-editor/react"),import("monaco-editor")]);
  const scope=self as typeof self & {MonacoEnvironment?: {getWorker:(id:string,label:string)=>Worker}};
  scope.MonacoEnvironment={getWorker(_module,label){
    if(label==="javascript"||label==="typescript")return new Worker(new URL("monaco-editor/esm/vs/language/typescript/ts.worker.js",import.meta.url),{type:"module"});
    return new Worker(new URL("monaco-editor/esm/vs/editor/editor.worker.js",import.meta.url),{type:"module"});
  }};
  react.loader.config({monaco});
  return react;
});
import type { OnMount } from "@monaco-editor/react";
import { useParams } from "next/navigation";
import { useEffectEvent, useEffect, useRef, useState } from "react";

type Row = Record<string, unknown>;
type Workspace = { question: Row; attempts: Row[]; domain: string; plan: string; days: number; day: number; ends: number; verifiedAt: number; submission: boolean; immediateExecution: boolean };
type Pending = { sourceCode: string; idempotencyKey: string };
const plans: Record<string, number> = { ONE_MONTH: 30, THREE_MONTHS: 90, SIX_MONTHS: 180 };
const panel = "rounded-2xl border border-slate-200 bg-white text-slate-900 p-5 sm:p-6";
const button = "rounded-xl border border-slate-500 px-4 py-2.5 text-sm font-medium focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-40";
function object(value: unknown): Row { if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid server response."); return value as Row; }
function text(value: unknown): string { return typeof value === "string" ? value : ""; }
function integer(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid server data."); return value; }
function formatDate(value: unknown): string { const date = new Date(text(value)); return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(date) + " IST" : "Unavailable"; }
function label(value: unknown): string { return text(value).replace(/-/g, " ") || "Unknown"; }
async function request(url: string, init: RequestInit, signal: AbortSignal): Promise<Row> {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", redirect: "error", signal });
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Invalid server response.");
  const body = object(await response.json());
  if (!response.ok || body.success !== true) throw new Error(response.status === 401 ? "Your session has expired. Sign in again." : text(body.message) || "Coding request failed.");
  return object(body.data);
}
function parse(data: Row, id: string): Workspace {
  const question = object(data.question), plan = object(data.plan), capabilities = object(data.capabilities);
  const days = integer(data.durationDays), day = integer(data.currentDay), ends = Date.parse(text(data.internshipEndsAt));
  const code = text(plan.code), domain = text(data.domain);
  const started = Date.parse(text(data.internshipStartedAt));
  const serverTime = Date.parse(text(data.serverTime));
  const prices: Record<string, number> = { ONE_MONTH: 499, THREE_MONTHS: 999, SIX_MONTHS: 1699 };
  if (!Object.prototype.hasOwnProperty.call(plans, code) || plans[code] !== days || plan.durationDays !== days || plan.amount !== prices[code] || plan.currency !== "INR" || plan.durationMonths !== days / 30 || day < 1 || day > days || !domain || !Number.isFinite(serverTime) || !Number.isFinite(started) || ends - started !== days * 86400000 || serverTime < started || serverTime >= ends || day !== Math.floor((serverTime - started) / 86400000) + 1 || ends <= Date.now() || question._id !== id || question.scheduleScope !== "shared" || question.points !== 0 || question.allowResubmission !== true || question.maxAttempts !== 0 || integer(question.dayNumber) < 1 || integer(question.dayNumber) > day || !text(question.language) || !text(question.title) || !text(question.problemStatement) || text(question.track).normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() !== domain.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() || !Number.isFinite(Date.parse(text(question.publishedAt))) || Date.parse(text(question.publishedAt)) > serverTime || capabilities.sharedCurriculum !== true || capabilities.unlimitedResubmissions !== true || capabilities.manualReview !== true || capabilities.automaticEvaluation !== false) throw new Error("Challenge access requires verification.");
  integer(question.version);
  if (!Array.isArray(data.submissions)) throw new Error("Invalid attempt history.");
  const attempts = data.submissions.map(object);
  if (attempts.length > 50 || new Set(attempts.map(a => a.attemptNumber)).size !== attempts.length || attempts.some(a => a.questionId !== id || integer(a.attemptNumber) < 1 || a.language !== question.language || a.questionVersion !== question.version || !["not-reviewed", "approved", "rework", "rejected"].includes(text(a.reviewStatus)) || !Number.isFinite(Date.parse(text(a.submittedAt))) || Date.parse(text(a.submittedAt)) < started || Date.parse(text(a.submittedAt)) >= ends || typeof a.sourceCode !== "string")) throw new Error("Invalid attempt history.");
  attempts.sort((a,b) => integer(b.attemptNumber) - integer(a.attemptNumber));
  return { question, attempts, domain, plan: text(plan.name), days, day, ends, verifiedAt: Date.now(), submission: capabilities.submission === true, immediateExecution: capabilities.browserExecution === true };
}
function Section({ title, value }: { title: string; value: unknown }) {
  if (!text(value)) return null;
  return <section className="space-y-2"><h3 className="text-sm font-semibold text-slate-700">{title}</h3><pre className="whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 text-sm leading-relaxed text-slate-800">{text(value)}</pre></section>;
}
function editorLanguage(value: unknown): string {
  const language = text(value).toLowerCase().trim().replace(/[ _-]+/g, "");
  const mapping: Record<string, string> = { java: "java", python: "python", python3: "python", javascript: "javascript", nodejs: "javascript", node: "javascript", typescript: "typescript", c: "c", cpp: "cpp", "c++": "cpp", csharp: "csharp", "c#": "csharp", sql: "sql", mysql: "sql", postgresql: "pgsql", r: "r", go: "go", golang: "go", rust: "rust", php: "php", ruby: "ruby", kotlin: "kotlin", swift: "swift" };
  return mapping[language] ?? "plaintext";
}

function CodingWorkspace({ id }: { id: string }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [source, setSource] = useState("");
  const [editorTheme, setEditorTheme] = useState<"vs-dark" | "vs">("vs-dark");
  const [expanded, setExpanded] = useState(false);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const mountEditor: OnMount = editor => { editorRef.current = editor; };
  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);
  useEffect(() => { editorRef.current?.layout(); }, [expanded]);
  const [instructions, setInstructions] = useState(true);
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [execution, setExecution] = useState<BrowserExecutionResult | null>(null);
  const runLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<Pending | null>(null);
  const [clock, setClock] = useState<{ ends: number; now: number } | null>(null);
  const initialized = useRef("");
  const savedDraft = useRef("");
  const draftRevision = useRef(0);
  const savingDraft = useRef(false);
  const [draftStatus,setDraftStatus] = useState("");
  const [full,setFull]=useState(false);
  const submitting = useRef(false);
  const postController = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; postController.current?.abort(); }; }, []);
  const ends = workspace?.ends;
  useEffect(() => {
    if (ends === undefined) return;
    const update = () => setClock({ ends, now: Date.now() });
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [ends]);
  function reload() { setLoading(true); setError(""); setWorkspace(null); setRevision(n => n + 1); }
  useEffect(() => {
    let lastRefresh=Date.now();
    const refresh = () => { if (document.visibilityState==="visible" && Date.now()-lastRefresh>30000 && !submitting.current && !runLock.current) { lastRefresh=Date.now(); setRevision(n => n + 1); } };
    const visibility = () => { if (document.visibilityState === "visible") refresh(); };
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", visibility);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", visibility); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    void (async () => {
      try {
        const data = await request(`/api/student/coding?questionId=${encodeURIComponent(id)}`, { headers: { Accept: "application/json" } }, controller.signal);
        const next = parse(data, id);
        if (!active) return;
        setWorkspace(next);
        const identity = JSON.stringify([id,next.question.version,next.attempts[0]?.attemptNumber]);
        if(initialized.current!==identity){
          const draft=data.draft?object(data.draft):null;
          const code=draft?text(draft.sourceCode):text(next.attempts[0]?.sourceCode)||text(next.question.starterCode);
          const stdin=text(draft?.input);
          setSource(code);setInput(stdin);
          savedDraft.current=JSON.stringify([code,stdin]);
          draftRevision.current=draft?integer(draft.revision):0;
          setDraftStatus(draft?"Draft restored":"");
          initialized.current=identity;
        }
      } catch (cause) { if (active) { setWorkspace(null); setError(controller.signal.aborted ? "Request timed out. Refresh to retry." : cause instanceof Error ? cause.message : "Unable to load challenge."); } }
      finally { window.clearTimeout(timeout); if (active) setLoading(false); }
    })();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [id, revision]);
  const question = workspace?.question;
  const documentName = question?.document ? text(object(question.document).fileName) : "";
  const latest = workspace?.attempts[0];
  const used = latest ? integer(latest.attemptNumber) : 0;
  const max = question ? integer(question.maxAttempts) : 0;
  const blocked = !!latest && (latest.isLatestAttempt !== true || question?.allowResubmission !== true || (max > 0 && used >= max) || !["rejected", "rework"].includes(text(latest.reviewStatus)));
  const bytes = new TextEncoder().encode(source).length;
  const valid = !!source.trim() && !source.includes("\0") && bytes <= 100000;
  const fresh = !!workspace && !!clock && clock.now - workspace.verifiedAt < 90000;
  const canSubmit = fresh && !!workspace?.submission && clock?.ends === workspace.ends && workspace.ends > clock.now && !loading && !busy && !running && (pending !== null || (!blocked && valid));
  const inputValid = !input.includes("\0") && new TextEncoder().encode(input).length <= 20000;
  const runtimeAvailable = question?.remoteExecution===true || supportsBrowserCoding(text(question?.language));
  const editorReadOnly = !fresh || loading || busy || running || pending !== null || blocked || !workspace?.submission || clock?.ends !== workspace?.ends || (workspace?.ends ?? 0) <= (clock?.now ?? 0);
  const canRun = fresh && !!workspace?.immediateExecution && clock?.ends === workspace.ends && workspace.ends > clock.now && !loading && !busy && !running && !blocked && !pending && valid && inputValid && runtimeAvailable;
  const saveDraft=useEffectEvent(async()=>{
    if(editorReadOnly || !inputValid || bytes>100000 || !question || savingDraft.current || submitting.current)return;
    const snapshot=JSON.stringify([source,input]);
    if(snapshot===savedDraft.current)return;
    const key=initialized.current;
    savingDraft.current=true;
    setDraftStatus("Saving…");
    try {
      const result=await request("/api/student/coding",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"save-draft",questionId:id,version:question.version,attemptNumber:used,sourceCode:source,input,revision:draftRevision.current})},AbortSignal.timeout(20000));
      if(mounted.current && initialized.current===key){
        draftRevision.current=integer(result.revision);
        savedDraft.current=snapshot;
        setDraftStatus("Draft saved");
      }
    } catch(cause){if(mounted.current)setDraftStatus(cause instanceof Error?cause.message:"Draft not saved");}
    finally{savingDraft.current=false}
  });
  const [saveCount,triggerSave]=useState(0);
  const handled=useRef(0);
  const draftSaved=draftStatus==="Draft saved";
  useEffect(()=>{
    if(editorReadOnly)return;
    const immediate=handled.current!==saveCount;
    const timer=setTimeout(()=>{handled.current=saveCount;void saveDraft()},immediate?0:900);
    return ()=>clearTimeout(timer);
  },[source,input,editorReadOnly,saveCount,draftSaved]);
  async function runCode() {
    if (!canRun || !question || runLock.current || submitting.current) return;
    runLock.current = true;
    setRunning(true); setExecution(null); setError(""); setNotice("");
    const controller = new AbortController();
    postController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 85000);
    try {
      const result = await request("/api/student/coding", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ action: "run-code", questionId: id, language: question.language, sourceCode: source, input }) }, controller.signal);
      if(question.remoteExecution===true && result.executionMode==="isolated" && result.executionPerformed===true){
        const output=object(result.result);
        if(mounted.current)setExecution({verdict:output.verdict==="accepted"?"accepted":output.verdict==="time-limit"?"time-limit":output.verdict==="compile-error"?"compile-error":"runtime-error",
          stdout:text(output.stdout),stderr:text(output.stderr),compileOutput:text(output.compileOutput),executionTimeMs:integer(output.executionTimeMs),memoryUsedKb:integer(output.memoryUsedKb)});
        return;
      }
      const policy = object(result.executionPolicy);
      const language = text(question.language);
      const expectedRuntime = language.toLowerCase();
      if (!supportsBrowserCoding(language) || result.executionMode !== "browser" || result.executionPerformed !== false || policy.trusted !== false || policy.language !== language || policy.runtime !== expectedRuntime || policy.sourceCode !== source || policy.input !== input) throw new Error("Browser execution authorization unavailable.");
      const limit = integer(policy.timeLimitMs);
      if (limit < 100 || limit > 10000) throw new Error("Invalid execution limit.");
      const output = await runBrowserCoding({ language, sourceCode: source, input, timeoutMs: limit, memoryLimitMb: integer(policy.memoryLimitMb), signal: controller.signal });
      if (mounted.current) setExecution(output);
    } catch (cause) {
      if (mounted.current) setError(controller.signal.aborted ? "Execution cancelled or timed out. Run again to retry." : cause instanceof Error ? cause.message : "Execution failed.");
    } finally {
      window.clearTimeout(timeout);
      runLock.current = false;
      if (mounted.current) setRunning(false);
    }
  }
  async function submit() {
    if (!workspace || !question || !canSubmit || submitting.current || runLock.current) return;
    if (!pending && !window.confirm("Submit this solution for manual Student Admin review? Editing is locked until review.")) return;
    submitting.current = true; setBusy(true); setError(""); setNotice("");
    const controller = new AbortController(); postController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 30000);
    try {
      const payload = pending ?? { sourceCode: source, idempotencyKey: crypto.randomUUID() };
      setPending(payload);
      const result = await request("/api/student/coding", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ action: "submit-code", questionId: id, language: question.language, ...payload }) }, controller.signal);
      if (!mounted.current) return;
      const saved = object(result.submission);
      if (saved.questionId !== id || !text(saved.submissionId)) throw new Error("Submission confirmation unavailable. Retry the same request.");
      setPending(null); reload(); setNotice("Submission saved. Awaiting Student Admin review.");
    } catch (cause) { if (mounted.current) { setWorkspace(null); setRevision(n => n + 1); setError(controller.signal.aborted ? "Submission confirmation timed out. Retry the same request to avoid duplicates." : cause instanceof Error ? cause.message : "Submission failed. Retry the same request."); } }
    finally { window.clearTimeout(timeout); submitting.current = false; if (mounted.current) setBusy(false); }
  }
  return <main className={"min-h-screen bg-slate-50 text-slate-900 "+(full?"fixed inset-0 z-[80] overflow-auto":"")}><div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
    <header className="flex flex-wrap items-center justify-between gap-3"><Link href="/student/coding" className="text-sm font-medium text-blue-700 hover:underline">← Coding challenges</Link><button className={button} onClick={()=>setFull(!full)}>{full?"Exit fullscreen":"Fullscreen"}</button><button className={button} disabled={loading || busy || running} onClick={reload}>Refresh status</button></header>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error} <Link href="/login?mode=student-dashboard" className="underline">Student login</Link></div>}
    {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}
    {loading && <div role="status" className={panel}>Loading verified challenge…</div>}
    {workspace && question && !loading && <>
      <section className="rounded-3xl bg-linear-to-br from-slate-950 via-blue-950 to-blue-700 p-6 text-white"><p className="text-xs font-semibold uppercase tracking-widest text-blue-200">{workspace.domain} · {workspace.plan}</p><h1 className="mt-2 break-words text-2xl font-bold sm:text-3xl">{text(question.title)}</h1><p className="mt-3 text-sm text-blue-100">Day {integer(question.dayNumber)} of {workspace.days} · Training day {workspace.day} · {label(question.difficulty)}</p><p className="mt-2 text-xs text-blue-100">Internship ends {formatDate(new Date(workspace.ends).toISOString())}</p></section>
      <div className="flex flex-wrap gap-2">{!documentName&&<button className={button} aria-expanded={instructions} onClick={() => setInstructions(v => !v)}>{instructions ? "Hide instructions" : "Problem instructions"}</button>}{documentName && <ProblemPdf src={"/api/student/coding?view=pdf&questionId="+id}/>}{documentName && <span className="self-center text-xs text-slate-500">{documentName}</span>}</div>{!documentName && instructions && <article className={`${panel} space-y-5 min-w-0`}><h2 className="text-lg font-semibold">Problem statement</h2><p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">{text(question.problemStatement)}</p><Section title="Input format" value={question.inputFormat}/><Section title="Output format" value={question.outputFormat}/><Section title="Constraints" value={question.constraints}/><Section title="Sample input" value={question.sampleInput}/><Section title="Sample output" value={question.sampleOutput}/></article>}<div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"><section className={`${panel} space-y-4 min-w-0 ${expanded ? "fixed inset-2 z-50 overflow-auto shadow-2xl" : ""}`}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Code editor</h2><select className="rounded-lg bg-blue-50 px-3 py-2" aria-label="Programming language" value={text(question.language)} onChange={()=>setExecution(null)}><option>{text(question.language)}</option></select></div><p className="text-sm text-slate-500">Language is assigned by the challenge. Manual review · Attempts used: {used} / {max === 0 ? "Unlimited" : max}.</p><div className="flex flex-wrap items-center gap-2"><button type="button" className={button} onClick={() => setEditorTheme(v => v === "vs-dark" ? "vs" : "vs-dark")}>{editorTheme === "vs-dark" ? "Light editor" : "Dark editor"}</button><button type="button" className={button} aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? "Exit expanded editor" : "Expand editor"}</button><button type="button" className={button} onClick={() => editorRef.current?.focus()}>Focus editor</button></div><div className="overflow-hidden rounded-xl border border-slate-200"><Suspense fallback={<p>Loading editor…</p>}><Editor height={expanded ? "calc(100dvh - 230px)" : "520px"} language={editorLanguage(question.language)} theme={editorTheme} value={source} onMount={mountEditor} onChange={value => { if (!editorReadOnly) { setSource(value ?? ""); setDraftStatus("Unsaved changes"); setExecution(null); } }} loading={<div role="status" className="p-5 text-sm">Loading code editor…</div>} options={{ readOnly: editorReadOnly, domReadOnly: editorReadOnly, ariaLabel: "Source code", automaticLayout: true, minimap: { enabled: false }, fontSize: 14, lineNumbers: "on", tabSize: 4, insertSpaces: true, wordWrap: "on", scrollBeyondLastLine: false, padding: { top: 12, bottom: 12 }, renderWhitespace: "selection", quickSuggestions: true, suggestOnTriggerCharacters: true, accessibilitySupport: "auto" }}/></Suspense></div><p className={`text-xs ${bytes > 100000 ? "text-red-700" : "text-slate-500"}`}>{bytes.toLocaleString()} / 100,000 bytes</p>{blocked && <p className="text-sm text-slate-500">Your latest solution is locked for review or has been approved. Rejected solutions may be revised after review.</p>}{pending && <p className="text-sm text-amber-800">An unconfirmed request is retained. Retry it unchanged, or refresh and check attempt history before discarding it.</p>}</section><section className={`${panel} space-y-4 min-w-0`}><h2 className="text-lg font-semibold">Execution console</h2><button className={`${button} w-full bg-blue-600 text-white`} disabled={!canRun} onClick={() => void runCode()}>{running ? "Running…" : "Run Code"}</button><label htmlFor="stdin" className="block text-sm font-medium">{question.language === "SQL" ? "Database setup SQL (optional)" : "Custom input"}</label><textarea id="stdin" value={input} onChange={e => { setInput(e.target.value); setDraftStatus("Unsaved changes"); setExecution(null); }} disabled={running || busy} maxLength={20000} className="min-h-24 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-sm"/><h3 className="text-sm font-semibold">Console output</h3>{!workspace.immediateExecution && <p className="text-sm text-amber-800">Browser execution is not authorized.</p>}{!runtimeAvailable && <p className="text-sm text-amber-800">Run is unavailable for this language. Manual submission is available yet. You can still submit your source code for manual review.</p>}{!inputValid && <p className="text-sm text-red-700">Input exceeds 20,000 bytes or contains invalid characters.</p>}{execution ? <div role="status" className="space-y-3"><p className="font-semibold capitalize">{execution.verdict === "accepted" ? "Execution completed" : label(execution.verdict)}</p><p className="text-xs text-slate-500">{integer(execution.executionTimeMs)} ms</p><pre className="min-h-28 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 text-sm">{text(execution.stdout) || "No standard output."}</pre><Section title="Standard error" value={execution.stderr}/><Section title="Compiler output" value={execution.compileOutput}/><p className="text-xs text-slate-500">Local practice output only. Student Admin reviews your submitted source code.</p></div> : <pre className="min-h-28 whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-sm text-slate-500">{running ? "Loading runtime and executing code…" : "Run your code to see output."}</pre>}<h3 className="text-sm font-semibold">Sample test cases</h3>{Array.isArray(question.sampleTestCases) && question.sampleTestCases.map((item, i) => { const sample = object(item); return <div key={i} className="space-y-2 rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Case {i+1} · Not run</p><Section title="Input" value={sample.input}/><Section title="Expected output" value={sample.expectedOutput}/></div>; })}{latest && <div className="rounded-xl border border-slate-200 p-3"><p className="text-sm font-semibold">Review: {label(latest.reviewStatus)}</p><Section title="Reviewer feedback" value={latest.reviewNotes}/></div>}<div className="flex flex-wrap gap-2"><button className={`${button} bg-blue-600 text-white`} disabled={!canSubmit} onClick={() => void submit()}>{busy ? "Submitting…" : pending ? "Retry same submission" : blocked ? latest?.reviewStatus==="approved" ? "Approved · Locked" : "Pending review" : "Submit solution"}</button><button className={button} disabled={editorReadOnly} onClick={() => { if (window.confirm("Replace your editor contents with the starter code?")) { setSource(text(question.starterCode)); setExecution(null); } }}>Reset editor</button><button className={button} disabled={editorReadOnly} onClick={()=>triggerSave(n=>n+1)}>Save draft</button><span role="status">{draftStatus}</span>{pending && <button className={button} disabled={busy || loading || !fresh} onClick={() => { if (window.confirm("Discard the retry identifier only after checking the refreshed attempt history?")) { setPending(null); reload(); } }}>Discard retry</button>}</div></section></div><section className={panel}><h2 className="text-lg font-semibold">Recent submissions</h2>{workspace.attempts.length === 0 ? <p className="mt-4 text-sm text-slate-500">No submissions yet.</p> : <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-slate-500"><tr>{["Attempt", "Review", "Submitted", "Feedback"].map(h => <th key={h} scope="col" className="whitespace-nowrap p-3">{h}</th>)}</tr></thead><tbody>{workspace.attempts.map(a => <tr key={text(a.submissionId)} className="border-t border-slate-200"><td className="p-3">{integer(a.attemptNumber)}</td><td className="p-3 capitalize">{label(a.reviewStatus)}</td><td className="whitespace-nowrap p-3">{formatDate(a.submittedAt)}</td><td>{text(a.reviewNotes)}</td></tr>)}</tbody></table></div>}</section>
    </>}
  </div></main>;
}
export default function StudentCodingDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === "string" ? params.id.toLowerCase() : "";
  if (!/^[a-f0-9]{24}$/.test(id)) return <main className="p-6"><h1>Invalid coding challenge</h1><Link href="/student/coding">Return to challenges</Link></main>;
  return <CodingWorkspace key={id} id={id}/>;
}
