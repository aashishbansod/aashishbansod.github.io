"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import PlacementLock from "@/app/student/placement/PlacementLock";

const API = "/api/student-admin/placement";
const categories = [
  ["personal-hr", "Personal & HR"],
  ["technical", "Technical Interview"],
  ["coding", "Coding Round"],
  ["aptitude", "Aptitude & Reasoning"],
  ["project", "Project Interview"],
  ["behavioral", "Behavioral Interview"]
] as const;
const difficulties = ["beginner", "intermediate", "advanced"] as const;
const statuses = ["draft", "published", "archived"] as const;
type Category = typeof categories[number][0];
type Difficulty = typeof difficulties[number];
type Status = typeof statuses[number];
type Fields = { domain: string; category: Category; topic: string; question: string; answer: string; explanation: string; solutionCode: string; interviewTips: string; difficulty: Difficulty };
type Question = Fields & { questionId: string; __v: number; status: Status; updatedAt?: string };
type Result = { success: boolean; message?: string; domains: string[]; questions: Question[]; total: number; totalPages: number; page: number };
const empty: Fields = { domain: "", category: "personal-hr", topic: "", question: "", answer: "", explanation: "", solutionCode: "", interviewTips: "", difficulty: "beginner" };
const control = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500";
const primary = "rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-40";
const secondary = "rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40";

async function request(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) } });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.success !== true) {
    const error = new Error(typeof data?.message === "string" ? data.message : `Request failed (${response.status}).`);
    Object.assign(error, { code: data?.code });
    throw error;
  }
  return data;
}

export default function PlacementPage() {
  const [data, setData] = useState<Result | null>(null);
  const [category, setCategory] = useState<Category | "">("");
  const [domain, setDomain] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<Fields | null>(null);
  const [editing, setEditing] = useState<Question | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [confirm, setConfirm] = useState<{ item: Question; action: "publish" | "archive" } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    const start = window.setTimeout(() => { if (active) { setLoading(true); setError(""); } }, 0);
    const params = new URLSearchParams({ view: "questions", page: String(page), limit: "20" });
    if (category) params.set("category", category);
    if (domain) params.set("domain", domain);
    if (difficulty) params.set("difficulty", difficulty);
    if (status) params.set("status", status);
    if (query) params.set("search", query);
    void request(`${API}?${params}`, { signal: controller.signal }).then((result: Result) => {
      if (!active) return;
      if (!Array.isArray(result.questions) || !Array.isArray(result.domains) || !Number.isSafeInteger(result.totalPages)) throw new Error("Invalid server response.");
      setData(result);
      if (page > Math.max(1, result.totalPages)) setPage(Math.max(1, result.totalPages));
    }).catch((err: unknown) => {
      if (active) {
        setData(null);
        if (err && typeof err === "object" && Reflect.get(err, "code") === "PLACEMENT_LOCKED") setLocked(true);
        else setError(controller.signal.aborted ? "Request timed out. Retry." : err instanceof Error ? err.message : "Unable to load questions.");
      }
    }).finally(() => { if (active) setLoading(false); window.clearTimeout(timeout); });
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); window.clearTimeout(start); };
  }, [category, domain, difficulty, status, query, page, revision]);

  if (locked) return <PlacementLock/>;

  function open(item?: Question) {
    setError(""); setNotice(""); setEditing(item ?? null);
    setEditor(item ? { domain: item.domain, category: item.category, topic: item.topic, question: item.question, answer: item.answer, explanation: item.explanation ?? "", solutionCode: item.solutionCode ?? "", interviewTips: item.interviewTips ?? "", difficulty: item.difficulty } : { ...empty, domain: domain || data?.domains[0] || "", category: category || "personal-hr" });
  }

  async function mutate(payload: object, method: "POST" | "PATCH") {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      await request(API, { method, body: JSON.stringify(payload), signal: AbortSignal.timeout(25000) });
      setEditor(null); setEditing(null); setConfirm(null); setNotice("Question saved successfully."); setRevision(v => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save. Refresh before retrying.");
    } finally { lock.current = false; setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !data?.domains.includes(editor.domain)) { setError("Select an active official domain."); return; }
    if (!editor.topic.trim() || !editor.question.trim() || !editor.answer.trim()) { setError("Topic, question and answer are required."); return; }
    const fields = { ...editor, solutionCode: editor.category === "coding" ? editor.solutionCode : "" };
    void mutate(editing ? { action: "update", questionId: editing.questionId, expectedVersion: editing.__v, ...fields } : { action: "create", ...fields }, editing ? "PATCH" : "POST");
  }

  return (
    <main className="min-h-screen space-y-6 bg-slate-50 p-4 text-slate-900 md:p-8">
      <header className="rounded-3xl bg-gradient-to-br from-blue-950 to-blue-700 p-6 text-white md:p-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">CyberNet Technology · Training & Evaluation</p>
        <h1 className="mt-3 text-3xl font-bold">Placement Preparation</h1>
        <p className="mt-2 max-w-2xl text-sm text-blue-100">Manage domain-specific interview questions and professional answers for independent student practice.</p>
        <button className="mt-5 rounded-xl bg-white px-5 py-3 text-sm font-bold text-blue-800 disabled:opacity-40" disabled={loading || busy || !data?.domains.length} onClick={() => open()}>+ Create question</button>
      </header>
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error} <button className="ml-2 underline" onClick={() => setRevision(v => v + 1)}>Refresh</button></div>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3" aria-label="Interview categories">
        {categories.map(([key, label], index) => <button key={key} aria-pressed={category === key} onClick={() => { setCategory(category === key ? "" : key); setPage(1); }} className={`rounded-2xl border p-4 text-left transition ${category === key ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600" : "border-slate-200 bg-white hover:border-blue-400"}`}><span className="text-xs font-bold text-blue-700">0{index + 1}</span><span className="mt-2 block font-semibold">{label}</span><span className="mt-1 block text-xs text-slate-500">Manage question bank</span></button>)}
      </section>
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Question library</h2><span className="text-sm text-slate-500">{data?.total ?? 0} matching questions</span></div>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setQuery(search.trim()); setPage(1); }}><input aria-label="Search questions" className={control} maxLength={120} value={search} onChange={e => setSearch(e.target.value)} placeholder="Search questions or topics" /><button className={secondary}>Search</button></form>
        <div className="grid gap-3 sm:grid-cols-3">
          <select aria-label="Domain" className={control} value={domain} onChange={e => { setDomain(e.target.value); setPage(1); }}><option value="">All domains</option>{data?.domains.map(d => <option key={d}>{d}</option>)}</select>
          <select aria-label="Difficulty" className={control} value={difficulty} onChange={e => { setDifficulty(e.target.value); setPage(1); }}><option value="">All difficulties</option>{difficulties.map(d => <option key={d}>{d}</option>)}</select>
          <select aria-label="Status" className={control} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{statuses.map(d => <option key={d}>{d}</option>)}</select>
        </div>
        <button className={secondary} onClick={() => { setCategory(""); setDomain(""); setDifficulty(""); setStatus(""); setSearch(""); setQuery(""); setPage(1); }}>Clear filters</button>
      </section>
      {editor && <section className="rounded-2xl border border-blue-200 bg-white p-5">
        <h2 className="text-xl font-bold">{editing ? "Edit question" : "Create interview question"}</h2>
        <form onSubmit={save} className="mt-4 space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <label className="space-y-1 text-sm font-semibold">Official domain<select required className={control} value={editor.domain} onChange={e => setEditor({ ...editor, domain: e.target.value })}><option value="">Select domain</option>{data?.domains.map(d => <option key={d}>{d}</option>)}</select></label>
              <label className="space-y-1 text-sm font-semibold">Category<select className={control} value={editor.category} onChange={e => setEditor({ ...editor, category: e.target.value as Category, solutionCode: "" })}>{categories.map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="space-y-1 text-sm font-semibold">Difficulty<select className={control} value={editor.difficulty} onChange={e => setEditor({ ...editor, difficulty: e.target.value as Difficulty })}>{difficulties.map(d => <option key={d}>{d}</option>)}</select></label>
            </div>
            <label className="block space-y-1 text-sm font-semibold">Topic<input required maxLength={160} className={control} value={editor.topic} onChange={e => setEditor({ ...editor, topic: e.target.value })}/></label>
            {([{ key: "question", label: "Interview question", max: 8000, required: true }, { key: "answer", label: "Professional model answer", max: 24000, required: true }, { key: "explanation", label: "Detailed explanation", max: 24000, required: false }, { key: "solutionCode", label: "Solution code", max: 32000, required: false }, { key: "interviewTips", label: "Interview tips", max: 8000, required: false }] as const).filter(f => f.key !== "solutionCode" || editor.category === "coding").map(f => <label key={f.key} className="block space-y-1 text-sm font-semibold">{f.label}<textarea className={`${control} ${f.key === "solutionCode" ? "font-mono" : ""}`} rows={f.key === "question" ? 3 : 5} required={f.required} maxLength={f.max} value={editor[f.key]} onChange={e => setEditor({ ...editor, [f.key]: e.target.value })}/><span className="block text-right text-xs font-normal text-slate-500">{editor[f.key].length}/{f.max}</span></label>)}
          </fieldset>
          <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy || loading}>{busy ? "Saving..." : editing ? "Save changes" : "Save draft"}</button><button type="button" className={secondary} disabled={busy} onClick={() => { setEditor(null); setEditing(null); }}>Cancel</button></div>
        </form>
      </section>}
      {confirm && <section role="alertdialog" aria-label="Confirm question status" className="rounded-2xl border border-blue-200 bg-white p-5"><h2 className="font-bold">{confirm.action === "publish" ? "Publish question?" : "Archive question?"}</h2><p className="my-3 break-words text-sm">{confirm.item.question}</p><p className="mb-4 text-sm text-slate-600">{confirm.action === "publish" ? "Students in this domain will be able to practice this question." : "This question will no longer be available for student practice."}</p><div className="flex gap-2"><button className={primary} disabled={busy} onClick={() => void mutate({ action: confirm.action, questionId: confirm.item.questionId, expectedVersion: confirm.item.__v }, "PATCH")}>Confirm</button><button className={secondary} disabled={busy} onClick={() => setConfirm(null)}>Cancel</button></div></section>}
      {loading ? <p role="status" className="p-6 text-center text-slate-500">Loading question library...</p> : data?.questions.length ? <section className="grid gap-4 xl:grid-cols-2">{data.questions.map(item => <article key={item.questionId} className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap gap-2 text-xs font-semibold"><span className="rounded-lg bg-blue-50 px-2 py-1 text-blue-800">{categories.find(c => c[0] === item.category)?.[1]}</span><span className="rounded-lg bg-slate-100 px-2 py-1">{item.difficulty}</span><span className={`rounded-lg px-2 py-1 ${item.status === "published" ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>{item.status}</span></div>
        <p className="break-words text-xs text-slate-500">{item.domain} · {item.topic}</p><h3 className="whitespace-pre-wrap break-words font-bold">{item.question}</h3>
        <button className={secondary} aria-expanded={expanded === item.questionId} onClick={() => setExpanded(expanded === item.questionId ? null : item.questionId)}>{expanded === item.questionId ? "Hide preview" : "Preview answer"}</button>
        {expanded === item.questionId && <div className="space-y-3 rounded-xl bg-slate-50 p-4">{[["Model answer", item.answer], ["Explanation", item.explanation], ["Solution code", item.solutionCode], ["Interview tips", item.interviewTips]].filter(([,v]) => v).map(([label,value]) => <div key={label}><h4 className="mb-2 text-sm font-bold text-blue-900">{label}</h4>{label === "Solution code" ? <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-slate-900 p-3 text-xs text-white">{value}</pre> : <p className="whitespace-pre-wrap break-words text-sm leading-6">{value}</p>}</div>)}</div>}
        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">{item.status !== "archived" && <button className={secondary} disabled={busy || !!editor || !!confirm || !Number.isSafeInteger(item.__v)} onClick={() => open(item)}>Edit</button>}{item.status === "draft" && <button className={primary} disabled={busy || !!editor || !!confirm || !Number.isSafeInteger(item.__v)} onClick={() => setConfirm({ item, action: "publish" })}>Publish</button>}{item.status !== "archived" && <button className={secondary} disabled={busy || !!editor || !!confirm || !Number.isSafeInteger(item.__v)} onClick={() => setConfirm({ item, action: "archive" })}>Archive</button>}</div>
      </article>)}</section> : <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">No matching interview questions. Create a question or change the filters.</p>}
      <footer className="flex items-center justify-between gap-3"><button className={secondary} disabled={loading || page <= 1} onClick={() => setPage(v => v - 1)}>Previous</button><span className="text-sm text-slate-500">Page {page} of {Math.max(1, data?.totalPages ?? 1)}</span><button className={secondary} disabled={loading || page >= (data?.totalPages ?? 0)} onClick={() => setPage(v => v + 1)}>Next</button></footer>
    </main>
  );
}
