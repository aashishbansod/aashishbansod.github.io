"use client";
/* eslint-disable @next/next/no-img-element -- Profile avatars are supplied as verified HTTPS URLs and use initials as a fallback. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCheck, CircleAlert, LoaderCircle, MessageCircle, RefreshCw, Search, Send } from "lucide-react";

type Thread = {
  _id: string;
  name: string;
  avatar: string | null;
  internId: string;
  domain: string;
  plan: string;
  start: string;
  end: string;
  days: number;
  currentDay: number;
  seq: number;
  adminUnread: number;
  studentUnread: number;
  resolved: boolean;
  waiting: boolean;
  updated: string;
  lastMessage: string;
  lastMessageAt: string;
  lastMessageAdmin: boolean;
};
type Message = { seq: number; admin: boolean; author: string; text: string; sent: string };
type Chat = { active: boolean; thread: Thread | null; mentor: string; messages: Message[]; more: boolean };
type Inbox = {
  stats: { total: number; unread: number; unreadConversations: number; active: number; resolved: number };
  domains: string[];
  plans: string[];
  rows: Thread[];
  count: number;
  page: number;
  limit: number;
  totalPages: number;
};
type Envelope<T> = { success: boolean; data?: T; message?: string };

const officialMentor = "CyberNet Mentor";
const field = "rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:opacity-60";
const button = "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50";

async function request<T>(url: string, input?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal, ...(input ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) } : {}) });
  let envelope: Envelope<T>;
  try { envelope = await response.json() as Envelope<T>; }
  catch { throw new Error("Mentor Connect returned an unreadable response."); }
  if (!response.ok || envelope.success !== true || !envelope.data) throw new Error(envelope.message || (response.status === 403 ? "Mentor Connect access is not available for this account." : "Could not load Mentor Connect. Please retry."));
  return envelope.data;
}

function usePoll<T>(url: string, revision: number, interval = 12000) {
  const [result, setResult] = useState<{ url: string; data: T }>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!url) return;
    let disposed = false;
    let busy = false;
    let delay = interval;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    const tick = async () => {
      if (disposed || busy || document.hidden) return;
      busy = true;
      controller = new AbortController();
      try {
        const data = await request<T>(url, undefined, controller.signal);
        if (!disposed) { setResult({ url, data }); setError(""); delay = interval; }
      } catch (reason) {
        if (!disposed && !(reason instanceof DOMException && reason.name === "AbortError")) {
          setError(reason instanceof Error ? reason.message : "Mentor Connect is temporarily unavailable.");
          delay = Math.min(60000, Math.max(interval, delay * 2));
        }
      } finally {
        busy = false;
        if (!disposed) timer = setTimeout(() => void tick(), delay);
      }
    };
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void tick(); } };
    timer = setTimeout(() => void tick(), 120);
    document.addEventListener("visibilitychange", visible);
    return () => { disposed = true; clearTimeout(timer); controller?.abort(); document.removeEventListener("visibilitychange", visible); };
  }, [url, revision, interval]);
  return { data: result?.url === url ? result.data : undefined, error };
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? "").join("").toUpperCase() || "CN";
}

function Avatar({ name, url, size = "md" }: { name: string; url?: string | null; size?: "sm" | "md" }) {
  const [failed, setFailed] = useState(false);
  const dimensions = size === "sm" ? "h-10 w-10 text-xs" : "h-12 w-12 text-sm";
  const safe = typeof url === "string" && url.startsWith("https://") && !failed;
  return <span className={`${dimensions} inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-blue-100 font-bold text-blue-800 ring-1 ring-blue-200`} aria-label={`${name} profile avatar`}>
    {safe ? <img src={url ?? ""} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setFailed(true)}/> : initials(name)}
  </span>;
}

function timestamp(value: string | undefined) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date) : "";
}

function SkeletonRows() {
  return <div className="space-y-3" aria-label="Loading conversations" role="status">{Array.from({ length: 5 }, (_, i) => <div key={i} className="animate-pulse rounded-2xl border border-slate-100 p-4"><div className="flex gap-3"><div className="h-10 w-10 rounded-full bg-slate-100"/><div className="flex-1 space-y-2"><div className="h-3 w-2/5 rounded bg-slate-100"/><div className="h-3 w-4/5 rounded bg-slate-100"/><div className="h-3 w-3/5 rounded bg-slate-100"/></div></div></div>)}</div>;
}

function Conversation({ admin, id, url, revision, refresh, onBack }: { admin: boolean; id: string; url: string; revision: number; refresh: () => void; onBack?: () => void }) {
  const { data, error } = usePoll<Chat>(url + "?id=" + encodeURIComponent(id), revision);
  const [older, setOlder] = useState<Message[]>([]);
  const [olderState, setOlderState] = useState<{ seq: number; hasMore: boolean } | null>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState("");
  const [notice, setNotice] = useState("");
  const [olderBusy, setOlderBusy] = useState(false);
  const clientId = useRef("");
  const box = useRef<HTMLDivElement>(null);
  const thread = data?.thread;
  const unread = admin ? thread?.adminUnread ?? 0 : thread?.studentUnread ?? 0;
  const messages = useMemo(() => [...older, ...(data?.messages ?? [])], [older, data?.messages]);
  const moreOlder = olderState && thread && olderState.seq === thread.seq ? olderState.hasMore : data?.more ?? false;
  useEffect(() => { if (box.current && !olderBusy) box.current.scrollTop = box.current.scrollHeight; }, [olderBusy, thread?.seq]);
  const act = useCallback(async (action: string) => {
    if (!thread && action !== "send") return;
    setPending(action); setNotice("");
    try {
      if (action === "older") {
        if (!messages.length) return;
        setOlderBusy(true);
        const history = await request<Chat>(url + "?id=" + encodeURIComponent(id) + "&before=" + messages[0].seq);
        setOlder(previous => [...history.messages, ...previous]);
        setOlderState({ seq: thread?.seq ?? 0, hasMore: history.more });
      } else {
        if (action === "send" && !clientId.current) clientId.current = crypto.randomUUID();
        await request(url, { action, id, seq: thread?.seq, text, clientId: clientId.current });
        if (action === "send") { setText(""); clientId.current = ""; setNotice("Message sent to CyberNet Mentor."); }
        refresh();
      }
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "The action could not be completed. Retry.");
    } finally { setPending(""); setOlderBusy(false); }
  }, [id, messages, refresh, text, thread, url]);
  const mentorName = data?.mentor || officialMentor;

  return <section className="flex min-h-[min(74vh,760px)] min-w-0 flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
    <header className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-white p-4 sm:p-5">
      {onBack && <button type="button" className={`${button} lg:hidden`} onClick={onBack}><ArrowLeft size={16}/> Inbox</button>}
      <Avatar name={admin ? thread?.name ?? "Student" : mentorName} url={admin ? thread?.avatar : null}/>
      <div className="min-w-0 flex-1"><h2 className="truncate font-bold text-slate-950">{admin ? thread?.name ?? "Conversation" : mentorName}</h2>
        <p className="truncate text-xs text-slate-500">{admin && thread ? `${thread.internId} · ${thread.domain} · ${thread.plan.replaceAll("_", " ")}` : "Official one-to-one CyberNet support"}</p>
        {admin && thread && <p className="mt-1 text-xs text-slate-500">{timestamp(thread.start)} – {timestamp(thread.end)} · Day {thread.currentDay} of {thread.days}</p>}
      </div>
      <div className="flex items-center gap-2">
        {unread > 0 && <button type="button" disabled={!!pending} className={button} onClick={() => void act("read")}><CheckCheck size={15}/> {unread} unread · Mark read</button>}
        {admin && thread && <button type="button" disabled={!!pending} className={button} onClick={() => void act(thread.resolved ? "reopen" : "resolve")}>{thread.resolved ? "Reopen" : "Resolve"}</button>}
        <button type="button" className={button} onClick={refresh} aria-label="Refresh conversation"><RefreshCw size={15}/></button>
      </div>
    </header>
    <div ref={box} className="flex-1 space-y-3 overflow-y-auto bg-gradient-to-b from-slate-50 to-white p-4 sm:p-6" aria-live="polite">
      {moreOlder && data && <button type="button" className={`${button} mx-auto flex`} disabled={!!pending} onClick={() => void act("older")}>{olderBusy || pending === "older" ? <LoaderCircle className="animate-spin" size={15}/> : null} Earlier messages</button>}
      {!data && !error && <div className="space-y-4" role="status" aria-label="Loading conversation"><div className="h-16 w-2/3 animate-pulse rounded-2xl bg-slate-100"/><div className="ml-auto h-16 w-3/5 animate-pulse rounded-2xl bg-blue-100"/></div>}
      {data && !messages.length && <div className="mx-auto max-w-sm py-12 text-center"><span className="mx-auto mb-3 inline-flex rounded-2xl bg-blue-50 p-3 text-blue-700"><MessageCircle size={22}/></span><h3 className="font-semibold text-slate-900">Start a private conversation</h3><p className="mt-1 text-sm text-slate-500">Ask about your internship learning, tasks, coding, assessments or projects.</p></div>}
      {messages.map(message => <article key={message.seq} className={`w-fit max-w-[92%] rounded-2xl px-4 py-3 shadow-sm sm:max-w-[78%] ${admin === message.admin ? "ml-auto bg-blue-700 text-white" : "border border-slate-100 bg-white text-slate-800"}`}>
        <p className="whitespace-pre-wrap break-words text-sm leading-6">{message.text}</p><footer className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] opacity-75"><span>{message.author}</span><span aria-hidden="true">·</span><time dateTime={message.sent}>{timestamp(message.sent)}</time></footer>
      </article>)}
      {pending === "send" && <p className="ml-auto text-xs text-blue-700" role="status">Sending securely…</p>}
    </div>
    {(notice || error) && <div role="alert" className="flex items-start justify-between gap-3 border-t border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-900"><span className="flex items-start gap-2"><CircleAlert className="mt-0.5 shrink-0" size={16}/>{notice || error}</span><button type="button" className="font-semibold underline" onClick={refresh}>Retry</button></div>}
    {data?.active ? <form className="flex items-end gap-2 border-t border-slate-100 bg-white p-3 sm:p-4" onSubmit={event => { event.preventDefault(); void act("send"); }}>
      <label className="sr-only" htmlFor="mentor-message">Message</label><textarea id="mentor-message" aria-label="Message" placeholder="Write a message…" rows={2} className={`${field} min-h-[48px] min-w-0 flex-1 resize-y`} disabled={!!pending} maxLength={2000} value={text} onChange={event => { setText(event.target.value); clientId.current = ""; }}/>
      <button type="submit" className={primary} disabled={!!pending || !text.trim() || !!error}><Send size={16}/>{pending === "send" ? "Sending…" : "Send"}</button>
    </form> : data && <p className="border-t border-slate-100 bg-slate-50 p-4 text-sm text-slate-600">Enrollment inactive · Conversation history is read only.</p>}
  </section>;
}

export default function MentorWorkspace({ admin }: { admin: boolean }) {
  const [selectedId, select] = useState("");
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<"all" | "unread" | "active">("all");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [domain, setDomain] = useState("");
  const [plan, setPlan] = useState("");
  const [revision, refresh] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const url = admin ? "/api/student-admin/mentor" : "/api/student/mentor";
  useEffect(() => { clearTimeout(timer.current); timer.current = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 250); return () => clearTimeout(timer.current); }, [query]);
  const inboxUrl = useMemo(() => {
    if (!admin) return "";
    const params = new URLSearchParams({ page: String(page), filter });
    if (search) params.set("q", search);
    if (domain) params.set("domain", domain);
    if (plan) params.set("plan", plan);
    return `${url}?${params}`;
  }, [admin, domain, filter, page, plan, search, url]);
  const { data, error } = usePoll<Inbox>(inboxUrl, revision, 20000);
  const invalidate = () => refresh(value => value + 1);
  const filters: Array<{ key: "all" | "unread" | "active"; label: string; count?: number }> = [
    { key: "all", label: "All conversations", count: data?.stats.total },
    { key: "unread", label: "Unread", count: data?.stats.unreadConversations },
    { key: "active", label: "Active", count: data?.stats.active },
  ];

  return <main className="mx-auto max-w-7xl space-y-5 px-1 pb-6 text-slate-900 sm:px-0">
    <header className="overflow-hidden rounded-3xl bg-gradient-to-r from-blue-950 via-blue-900 to-blue-700 p-5 text-white shadow-sm sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-4"><div className="flex items-center gap-3"><span className="rounded-2xl bg-white/10 p-3"><MessageCircle size={23}/></span><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-100">CyberNet support</p><h1 className="text-2xl font-bold sm:text-3xl">Mentor Connect</h1></div></div><p className="max-w-xl text-sm leading-6 text-blue-50">{admin ? "A private support inbox for enrolled interns. Replies are sent as CyberNet Mentor." : "Your private conversation with the official CyberNet Mentor."}</p></div>
    </header>

    {!admin ? <Conversation admin={false} id="" url={url} revision={revision} refresh={invalidate}/> : <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Conversation totals">
        {[["Conversations", data?.stats.total], ["Unread messages", data?.stats.unread], ["Active", data?.stats.active], ["Resolved", data?.stats.resolved]].map(([label, value]) => <article key={String(label)} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-slate-950">{value === undefined ? <span className="inline-block h-7 w-12 animate-pulse rounded bg-slate-100"/> : Number(value).toLocaleString()}</p></article>)}
      </section>
      <div className="grid gap-4 lg:grid-cols-[minmax(290px,380px)_minmax(0,1fr)]">
        <aside className={`overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm ${selectedId ? "hidden lg:block" : ""}`} aria-label="Student conversations">
          <div className="border-b border-slate-100 p-4 sm:p-5"><div className="flex items-center justify-between gap-3"><h2 className="font-bold text-slate-950">Student inbox</h2><button type="button" className={button} onClick={invalidate} aria-label="Refresh inbox"><RefreshCw size={15}/> Refresh</button></div>
            <label className="relative mt-4 block"><span className="sr-only">Search by student, Intern ID, or domain</span><Search size={17} className="absolute left-3 top-3 text-slate-400"/><input className={`${field} w-full pl-9`} placeholder="Student name, Intern ID, domain" value={query} onChange={event => setQuery(event.target.value)}/></label>
            <div className="mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1">{filters.map(item => <button type="button" key={item.key} aria-pressed={filter === item.key} className={`rounded-xl px-2 py-2 text-xs font-semibold transition sm:text-sm ${filter === item.key ? "bg-white text-blue-800 shadow-sm" : "text-slate-600 hover:text-slate-900"}`} onClick={() => { setFilter(item.key); setPage(1); }}>{item.label}{item.count !== undefined ? <span className="ml-1 text-slate-500">{item.count}</span> : null}</button>)}</div>
            <div className="mt-3 grid grid-cols-2 gap-2"><label><span className="sr-only">Filter by domain</span><select className={`${field} w-full`} value={domain} onChange={event => { setDomain(event.target.value); setPage(1); }}><option value="">All domains</option>{data?.domains.map(value => <option key={value}>{value}</option>)}</select></label><label><span className="sr-only">Filter by plan</span><select className={`${field} w-full`} value={plan} onChange={event => { setPlan(event.target.value); setPage(1); }}><option value="">All plans</option>{data?.plans.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select></label></div>
          </div>
          <div className="max-h-[min(62vh,680px)] overflow-y-auto p-2">
            {!data && !error ? <SkeletonRows/> : data && !data.rows.length ? <div className="px-5 py-12 text-center"><span className="mx-auto inline-flex rounded-2xl bg-blue-50 p-3 text-blue-700"><MessageCircle size={22}/></span><h3 className="mt-3 font-semibold">{filter === "unread" ? "No unread conversations" : filter === "active" ? "No active conversations" : "No conversations yet"}</h3><p className="mt-1 text-sm text-slate-500">{search || domain || plan ? "Try another search or clear a filter." : "Student conversations appear here when an eligible intern sends a message."}</p></div> : data?.rows.map(thread => <button type="button" key={thread._id} aria-current={selectedId === thread._id ? "true" : undefined} onClick={() => select(thread._id)} className={`mb-1 flex w-full gap-3 rounded-2xl p-3 text-left transition hover:bg-blue-50 ${selectedId === thread._id ? "bg-blue-50 ring-1 ring-blue-200" : ""}`}>
              <Avatar name={thread.name} url={thread.avatar} size="sm"/><span className="min-w-0 flex-1"><span className="flex items-start justify-between gap-2"><strong className="truncate text-sm text-slate-950">{thread.name}</strong><time className="shrink-0 text-[10px] text-slate-500">{timestamp(thread.lastMessageAt)}</time></span><span className="mt-0.5 block truncate text-xs font-medium text-blue-800">{thread.internId} · {thread.domain}</span><span className="mt-0.5 block truncate text-[11px] text-slate-500">{thread.plan.replaceAll("_", " ")}{thread.lastMessage ? ` · ${thread.lastMessageAdmin ? officialMentor : thread.name}: ${thread.lastMessage}` : " · No messages"}</span><span className="mt-1 flex items-center justify-between gap-2"><span className={`text-[10px] ${thread.resolved ? "text-slate-500" : "text-emerald-700"}`}>{thread.resolved ? "Resolved" : thread.waiting ? "Awaiting mentor reply" : "Active conversation"}</span>{thread.adminUnread > 0 && <span className="rounded-full bg-blue-700 px-2 py-0.5 text-[10px] font-bold text-white">{thread.adminUnread} unread</span>}</span></span>
            </button>)}
          </div>
          {data && data.totalPages > 1 && <footer className="flex items-center justify-between gap-2 border-t border-slate-100 p-3"><button type="button" className={button} disabled={page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</button><span className="text-xs text-slate-500">Page {page} of {data.totalPages}</span><button type="button" className={button} disabled={page >= data.totalPages} onClick={() => setPage(value => value + 1)}>Next</button></footer>}
          {error && <div role="alert" className="m-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{error} <button className="ml-1 font-semibold underline" onClick={invalidate}>Retry</button></div>}
        </aside>
        {selectedId ? <Conversation key={selectedId} admin id={selectedId} url={url} revision={revision} refresh={invalidate} onBack={() => select("")}/> : <section className="hidden min-h-[min(74vh,760px)] items-center justify-center rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center lg:flex"><div className="max-w-sm"><span className="mx-auto inline-flex rounded-3xl bg-blue-50 p-5 text-blue-700"><MessageCircle size={30}/></span><h2 className="mt-4 text-lg font-bold text-slate-950">Select a conversation</h2><p className="mt-2 text-sm leading-6 text-slate-500">Open a student thread to review the conversation and reply as the official CyberNet Mentor.</p></div></section>}
      </div>
    </>}
  </main>;
}
