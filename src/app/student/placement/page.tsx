"use client";

import { useEffect, useState } from "react";
import PlacementLock from "@/app/student/placement/PlacementLock";
import Link from "next/link";

const categories = [
  ["personal-hr", "Personal & HR Interview", "Introduction, career goals and communication"],
  ["technical", "Technical Interview", "Domain-specific concepts and technical knowledge"],
  ["coding", "Coding Round", "Programming problems and solution explanations"],
  ["aptitude", "Aptitude & Logical Reasoning", "Quantitative and logical problem solving"],
  ["project", "Project Interview", "Architecture, implementation and practical knowledge"],
  ["behavioral", "Behavioral Interview", "Teamwork and professional situations"]
] as const;
const difficulties = ["beginner", "intermediate", "advanced"] as const;
type Question = { questionId: string; category: string; topic: string; question: string; answer: string; difficulty: string; explanation?: string; solutionCode?: string; interviewTips?: string };
type Result = { domain: string; questions: Question[]; total: number; page: number; limit: number; totalPages: number; categories: { category: string; count: number }[] };
type LoadState = { key: string; data?: Result; error?: string; unauthorized?: boolean; locked?: boolean };
const panel = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const button = "rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40 disabled:cursor-not-allowed";
const field = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600";
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function validQuestion(value: unknown): value is Question {
  return record(value) && typeof value.questionId === "string" && /^CN-INT-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/.test(value.questionId)
    && categories.some(item => item[0] === value.category) && difficulties.some(item => item === value.difficulty)
    && ["topic", "question", "answer"].every(key => typeof value[key] === "string")
    && ["explanation", "solutionCode", "interviewTips"].every(key => value[key] == null || typeof value[key] === "string");
}
function validResult(value: unknown, page: number): value is Result {
  return record(value) && value.success === true && typeof value.domain === "string" && !!value.domain.trim()
    && Array.isArray(value.questions) && value.questions.length <= 10 && value.questions.every(validQuestion)
    && count(value.total) && value.page === page && value.limit === 10 && count(value.totalPages)
    && value.totalPages === Math.ceil(value.total / 10) && value.questions.length <= value.total
    && Array.isArray(value.categories) && value.categories.length === categories.length
    && categories.every(item => (value.categories as unknown[]).filter(row => record(row) && row.category === item[0] && count(row.count)).length === 1);
}
function QuestionCard({ item }: { item: Question }) {
  const [open, setOpen] = useState(false);
  const [practiced, setPracticed] = useState(false);
  return <article className={panel}>
    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
      <span className="rounded-full bg-blue-50 px-3 py-1 text-blue-800">{item.topic}</span>
      <span className="capitalize text-slate-600">{item.difficulty}</span>
      {practiced && <span className="text-emerald-700">Practiced this session</span>}
    </div>
    <h3 className="mt-4 whitespace-pre-wrap break-words text-lg font-semibold text-slate-900">{item.question}</h3>
    <p className="mt-2 text-sm text-slate-500">Try answering on your own before revealing the model answer.</p>
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" className={button} aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "Hide Answer" : "Show Answer"}</button>
      <button type="button" className={button} aria-pressed={practiced} onClick={() => setPracticed(value => !value)}>{practiced ? "Undo practiced" : "Mark as practiced"}</button>
    </div>
    {open && <div className="mt-4 space-y-4 rounded-xl border border-blue-100 bg-blue-50/50 p-4">
      <section><h4 className="font-semibold text-blue-900">Model Answer</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7 text-slate-800">{item.answer}</p></section>
      {item.explanation && <section><h4 className="font-semibold text-blue-900">Explanation</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7">{item.explanation}</p></section>}
      {item.solutionCode && <section><h4 className="font-semibold text-blue-900">Solution Code</h4><pre className="mt-2 max-h-96 overflow-auto rounded-xl bg-slate-950 p-4 text-sm text-slate-100"><code>{item.solutionCode}</code></pre></section>}
      {item.interviewTips && <section><h4 className="font-semibold text-blue-900">Interview Tips</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7">{item.interviewTips}</p></section>}
    </div>}
  </article>;
}
export default function StudentPlacementPage(){return <ReleasedPage/>}
function ReleasedPage() {
  const [category, setCategory] = useState("all");
  const [difficulty, setDifficulty] = useState("all");
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<LoadState | null>(null);
  const key = JSON.stringify([category, difficulty, search, page, revision]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setState({ key, error: "Request timed out. Please retry." });
    }, 20000);
    const params = new URLSearchParams({ view: "questions", page: String(page), limit: "10", category, difficulty });
    if (search) params.set("search", search);
    async function load() {
      try {
        const response = await fetch(`/api/student/placement?${params}`, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: { Accept: "application/json" } });
        const body: unknown = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setState({ key, locked: response.status === 403 && record(body) && body.code === "PLACEMENT_LOCKED", unauthorized: response.status === 401, error: response.status === 401 ? "Your session has expired. Please sign in again." : response.status === 403 ? "Your enrollment does not permit access to this library." : "Unable to load interview questions. Please retry." });
          return;
        }
        if (!validResult(body, page)) throw new Error("Invalid response");
        setState({ key, data: body });
      } catch {
        if (!controller.signal.aborted) setState({ key, error: "Unable to load interview questions. Please retry." });
      } finally {
        window.clearTimeout(timer);
      }
    }
    void load();
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [key, category, difficulty, search, page]);
  const current = state?.key === key ? state : null;
  const data = current?.data;
  if (current?.locked) return <PlacementLock/>;
  return <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 sm:p-6">
    <header className="rounded-2xl bg-gradient-to-br from-blue-950 to-blue-700 p-6 text-white sm:p-8">
      <p className="text-sm font-medium text-blue-100">CyberNet Technology · Career preparation</p>
      <h1 className="mt-2 text-3xl font-bold">Placement Preparation</h1>
      <p className="mt-2 text-blue-100">Explore interview questions, learn model answers and practice at your own pace.</p>
      {data && <p className="mt-4 font-semibold">Your domain: {data.domain}</p>}
    </header>
    <section aria-label="Interview categories" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {categories.map(([id, name, description]) => <button type="button" key={id} aria-pressed={category === id} onClick={() => { setCategory(id); setPage(1); }} className={`${panel} text-left transition hover:border-blue-500 focus-visible:outline-2 focus-visible:outline-blue-600 ${category === id ? "ring-2 ring-blue-600" : ""}`}>
        <span className="block text-base font-bold text-blue-900">{name}</span>
        <span className="mt-2 block text-sm text-slate-600">{description}</span>
        <span className="mt-3 block text-sm font-semibold text-blue-700">{data ? `${data.categories.find(row => row.category === id)?.count ?? 0} questions` : "Explore questions"}</span>
      </button>)}
    </section>
    <section className={panel} aria-label="Question filters">
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={event => { event.preventDefault(); setSearch(draft.normalize("NFKC").trim().slice(0, 120)); setPage(1); }}>
        <label className="space-y-1 text-sm font-medium">Search<input className={field} value={draft} maxLength={120} onChange={event => setDraft(event.target.value)} placeholder="Question or topic" /></label>
        <label className="space-y-1 text-sm font-medium">Category<select className={field} value={category} onChange={event => { setCategory(event.target.value); setPage(1); }}><option value="all">All categories</option>{categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label className="space-y-1 text-sm font-medium">Difficulty<select className={field} value={difficulty} onChange={event => { setDifficulty(event.target.value); setPage(1); }}><option value="all">All levels</option>{difficulties.map(level => <option key={level} value={level}>{level[0].toUpperCase() + level.slice(1)}</option>)}</select></label>
        <div className="flex items-end gap-2"><button type="submit" className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Search</button><button type="button" className={button} onClick={() => { setDraft(""); setSearch(""); setCategory("all"); setDifficulty("all"); setPage(1); }}>Reset</button></div>
      </form>
    </section>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-bold">{categories.find(item => item[0] === category)?.[1] ?? "All interview questions"}</h2>
      <button type="button" className={button} onClick={() => setRevision(value => value + 1)}>Refresh</button>
    </div>
    {!current && <div className={panel} role="status">Loading interview questions…</div>}
    {current?.error && <div className={panel} role="alert"><p className="text-red-700">{current.error}</p><div className="mt-3">{current.unauthorized ? <Link href="/login" className={button}>Sign in</Link> : <button className={button} onClick={() => setRevision(value => value + 1)}>Retry</button>}</div></div>}
    {data && <section className="space-y-4" aria-label="Practice questions">
      <p className="text-sm text-slate-600">{data.total} matching questions · Self-practice only</p>
      {data.questions.length === 0 && <div className={panel}>No published questions match your filters.</div>}
      {data.questions.map(item => <QuestionCard key={`${key}:${item.questionId}`} item={item} />)}
      <nav className="flex flex-wrap items-center justify-between gap-3" aria-label="Question pages">
        <button className={button} disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button>
        <span className="text-sm text-slate-600">Page {page} of {Math.max(1, data.totalPages)}</span>
        <button className={button} disabled={page >= data.totalPages || page >= 10000} onClick={() => setPage(value => value + 1)}>Next</button>
      </nav>
    </section>}
    <footer className="text-sm text-slate-500">Practice is optional and does not affect certificate eligibility. This library does not guarantee job placement.</footer>
  </main>;
}
