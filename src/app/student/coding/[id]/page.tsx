"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Row = Record<string, unknown>;
type Workspace = { question: Row; attempts: Row[]; domain: string; plan: string; days: number; day: number; ends: number; submission: boolean };
type Pending = { sourceCode: string; idempotencyKey: string };
const plans: Record<string, number> = { ONE_MONTH: 30, THREE_MONTHS: 90, SIX_MONTHS: 180 };
const languages = ["JavaScript", "TypeScript", "Java", "Python", "C", "C++", "SQL"];
const panel = "rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6";
const button = "rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-medium focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-40";
function object(value: unknown): Row { if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid server response."); return value as Row; }
function text(value: unknown): string { return typeof value === "string" ? value : ""; }
function integer(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid server data."); return value; }
function formatDate(value: unknown): string { const date = new Date(text(value)); return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(date) + " IST" : "Unavailable"; }
function label(value: unknown): string { return text(value).replace(/-/g, " ") || "Unknown"; }
async function request(url: string, init: RequestInit, signal: AbortSignal): Promise<Row> {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", signal });
  const body = object(await response.json());
  if (!response.ok || body.success !== true) throw new Error(response.status === 401 ? "Your session has expired. Sign in again." : text(body.message) || "Coding request failed.");
  return object(body.data);
}
function parse(data: Row, id: string): Workspace {
  const question = object(data.question), plan = object(data.plan), capabilities = object(data.capabilities);
  const days = integer(data.durationDays), day = integer(data.currentDay), ends = Date.parse(text(data.internshipEndsAt));
  const code = text(plan.code), domain = text(data.domain);
  if (!Object.prototype.hasOwnProperty.call(plans, code) || plans[code] !== days || day < 1 || day > days || !domain || !Number.isFinite(ends) || ends <= Date.now() || question._id !== id || question.planCode !== code || question.durationDays !== days || integer(question.dayNumber) < 1 || integer(question.dayNumber) > day || !languages.includes(text(question.language)) || !text(question.title) || integer(question.maxAttempts) < 1) throw new Error("Challenge access requires verification.");
  if (!Array.isArray(data.submissions)) throw new Error("Invalid attempt history.");
  const attempts = data.submissions.map(object);
  if (attempts.some(a => a.questionId !== id || integer(a.attemptNumber) < 1)) throw new Error("Invalid attempt history.");
  attempts.sort((a,b) => integer(b.attemptNumber) - integer(a.attemptNumber));
  return { question, attempts, domain, plan: text(plan.name), days, day, ends, submission: capabilities.submission === true };
}
function Section({ title, value }: { title: string; value: unknown }) {
  if (!text(value)) return null;
  return <section className="space-y-2"><h3 className="text-sm font-semibold text-slate-300">{title}</h3><pre className="whitespace-pre-wrap break-words rounded-xl bg-slate-950 p-4 text-sm leading-relaxed text-slate-200">{text(value)}</pre></section>;
}
function CodingWorkspace({ id }: { id: string }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<Pending | null>(null);
  const [clock, setClock] = useState<{ ends: number; now: number } | null>(null);
  const initialized = useRef(false);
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
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    void (async () => {
      try {
        const data = await request(`/api/student/coding?questionId=${encodeURIComponent(id)}`, { headers: { Accept: "application/json" } }, controller.signal);
        const next = parse(data, id);
        if (!active) return;
        setWorkspace(next);
        if (!initialized.current) { setSource(text(next.question.starterCode)); initialized.current = true; }
      } catch (cause) { if (active) setError(controller.signal.aborted ? "Request timed out. Refresh to retry." : cause instanceof Error ? cause.message : "Unable to load challenge."); }
      finally { window.clearTimeout(timeout); if (active) setLoading(false); }
    })();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [id, revision]);
  const question = workspace?.question;
  const latest = workspace?.attempts[0];
  const used = latest ? integer(latest.attemptNumber) : 0;
  const max = question ? integer(question.maxAttempts) : 0;
  const blocked = !!latest && (question?.allowResubmission !== true || used >= max || ["pending", "running"].includes(text(latest.evaluationStatus)) || latest.status === "accepted");
  const bytes = new TextEncoder().encode(source).length;
  const valid = !!source.trim() && !source.includes("\0") && bytes <= 100000;
  const canSubmit = !!workspace?.submission && clock?.ends === workspace.ends && workspace.ends > clock.now && !loading && !busy && (pending !== null || (!blocked && valid));
  async function submit() {
    if (!workspace || !question || !canSubmit || submitting.current) return;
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
      setPending(null); setNotice("Submission saved for trusted evaluation. No code was executed here."); reload();
    } catch (cause) { if (mounted.current) setError(controller.signal.aborted ? "Submission confirmation timed out. Retry the same request to avoid duplicates." : cause instanceof Error ? cause.message : "Submission failed. Retry the same request."); }
    finally { window.clearTimeout(timeout); submitting.current = false; if (mounted.current) setBusy(false); }
  }
  return <main className="min-h-screen bg-slate-950 text-slate-100"><div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
    <header className="flex flex-wrap items-center justify-between gap-3"><Link href="/student/coding" className="text-sm font-medium text-blue-300 hover:underline">← Coding challenges</Link><button className={button} disabled={loading || busy} onClick={reload}>Refresh status</button></header>
    {error && <div role="alert" className="rounded-xl border border-red-900 bg-red-950/40 p-4 text-sm text-red-200">{error} <Link href="/student/login" className="underline">Student login</Link></div>}
    {notice && <div role="status" className="rounded-xl border border-emerald-800 bg-emerald-950/40 p-4 text-sm text-emerald-200">{notice}</div>}
    {loading && <div role="status" className={panel}>Loading verified challenge…</div>}
    {workspace && question && !loading && <>
      <section className={panel}><p className="text-xs font-semibold uppercase tracking-widest text-blue-300">{workspace.domain} · {workspace.plan}</p><h1 className="mt-2 break-words text-2xl font-bold sm:text-3xl">{text(question.title)}</h1><p className="mt-3 text-sm text-slate-400">Day {integer(question.dayNumber)} of {workspace.days} · Training day {workspace.day} · {label(question.difficulty)} · {integer(question.points)} points</p><p className="mt-2 text-xs text-slate-400">Internship ends {formatDate(new Date(workspace.ends).toISOString())}</p></section>
      <div className="grid gap-6 lg:grid-cols-2"><article className={`${panel} space-y-5 min-w-0`}><h2 className="text-lg font-semibold">Problem statement</h2><p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-200">{text(question.problemStatement)}</p><Section title="Input format" value={question.inputFormat}/><Section title="Output format" value={question.outputFormat}/><Section title="Constraints" value={question.constraints}/><Section title="Sample input" value={question.sampleInput}/><Section title="Sample output" value={question.sampleOutput}/></article>
      <section className={`${panel} space-y-4 min-w-0`}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Code editor</h2><span className="rounded-lg bg-slate-800 px-3 py-1 text-sm">{text(question.language)}</span></div><p className="text-sm text-slate-400">Language is assigned by the challenge. Attempts used: {used} / {max}.</p><label htmlFor="source" className="sr-only">Source code</label><textarea id="source" spellCheck={false} autoCapitalize="off" autoCorrect="off" disabled={busy || pending !== null} value={source} onChange={e => setSource(e.target.value)} className="min-h-[360px] w-full resize-y rounded-xl border border-slate-700 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 focus-visible:ring-2 focus-visible:ring-blue-400"/><p className={`text-xs ${bytes > 100000 ? "text-red-300" : "text-slate-400"}`}>{bytes.toLocaleString()} / 100,000 bytes</p><p className="text-sm text-amber-200">Immediate execution is unavailable. Submissions are saved for trusted evaluation.</p>{blocked && <p className="text-sm text-slate-400">Another attempt is not currently available.</p>}{pending && <p className="text-sm text-amber-200">An unconfirmed request is retained. Retry it unchanged, or refresh and check attempt history before discarding it.</p>}<div className="flex flex-wrap gap-2"><button className={`${button} bg-blue-600 text-white`} disabled={!canSubmit} onClick={() => void submit()}>{busy ? "Submitting…" : pending ? "Retry same submission" : "Submit code"}</button><button className={button} disabled={busy || !!pending} onClick={() => { if (window.confirm("Replace your editor contents with the starter code?")) setSource(text(question.starterCode)); }}>Reset editor</button>{pending && <button className={button} disabled={busy} onClick={() => { if (window.confirm("Discard the retry identifier? Check attempt history first; the previous request may already have been saved.")) { setPending(null); reload(); } }}>Discard retry</button>}</div></section></div>
      <section className={panel}><h2 className="text-lg font-semibold">Recent submissions</h2>{workspace.attempts.length === 0 ? <p className="mt-4 text-sm text-slate-400">No submissions yet.</p> : <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-slate-400"><tr>{["Attempt", "Status", "Evaluation", "Review", "Score", "Submitted"].map(h => <th key={h} scope="col" className="whitespace-nowrap p-3">{h}</th>)}</tr></thead><tbody>{workspace.attempts.map(a => <tr key={text(a.submissionId)} className="border-t border-slate-800"><td className="p-3">{integer(a.attemptNumber)}</td><td className="p-3 capitalize">{label(a.status)}</td><td className="p-3 capitalize">{label(a.evaluationStatus)}</td><td className="p-3 capitalize">{label(a.reviewStatus)}</td><td className="p-3">{a.evaluationStatus === "completed" ? `${integer(a.score)} / ${integer(a.maxScore)}` : "Pending"}</td><td className="whitespace-nowrap p-3">{formatDate(a.submittedAt)}</td></tr>)}</tbody></table></div>}</section>
    </>}
  </div></main>;
}
export default function StudentCodingDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === "string" ? params.id.toLowerCase() : "";
  if (!/^[a-f0-9]{24}$/.test(id)) return <main className="p-6"><h1>Invalid coding challenge</h1><Link href="/student/coding">Return to challenges</Link></main>;
  return <CodingWorkspace key={id} id={id}/>;
}
