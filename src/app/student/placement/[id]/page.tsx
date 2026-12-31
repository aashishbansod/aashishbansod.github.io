"use client";

import PlacementLock from "@/app/student/placement/PlacementLock";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

type Row = Record<string, unknown>;
type Detail = { placement: Row; application: Row | null; capabilities: Row };
const applicationStatuses = ["applied", "shortlisted", "interview", "selected", "rejected", "withdrawn"];
const endpoint = "/api/student/placement";
const panel = "rounded-2xl border border-slate-200 bg-white shadow-sm p-5 sm:p-6";
const button = "rounded-xl border border-slate-300 px-4 py-2 font-medium text-sm hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40 disabled:cursor-not-allowed";
const field = "mt-2 block w-full rounded-xl border border-slate-300 bg-white p-3 text-slate-900";
const plans: Record<string, string> = { ONE_MONTH: "1 Month · 30 days · ₹499", THREE_MONTHS: "3 Months · 90 days · ₹999", SIX_MONTHS: "6 Months · 180 days · ₹1,699" };
function object(value: unknown): Row | null { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : null; }
function text(value: unknown, fallback = "—") { return typeof value === "string" && value.trim() ? value : fallback; }
function label(value: unknown) { return text(value).replace(/[-_]/g, " "); }
function validId(value: unknown, prefix: string): value is string { return typeof value === "string" && new RegExp(`^${prefix}-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$`).test(value); }
function date(value: unknown) { const time = typeof value === "string" ? new Date(value) : null; return time && Number.isFinite(time.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(time) + " IST" : "—"; }
function https(value: unknown): string | null { if (typeof value !== "string" || value.length > 2048) return null; try { const url = new URL(value.trim()); return url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".") && url.href.length <= 2048 ? url.href : null; } catch { return null; } }
async function request(url: string, signal: AbortSignal, payload?: Row): Promise<Row> {
  const response = await fetch(url, { method: payload ? "POST" : "GET", credentials: "same-origin", cache: "no-store", signal, headers: { Accept: "application/json", ...(payload ? { "Content-Type": "application/json" } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
  const body = object(await response.json().catch(() => null));
  const data = object(body?.data);
  if (!response.ok || body?.success !== true || !data) {
    const error = new Error(text(body?.message, response.status === 401 ? "Your session has expired. Please sign in again." : "Placement service unavailable. Please refresh."));
    Object.assign(error, { code: body?.code });
    throw error;
  }
  return data;
}
function decode(data: Row, id: string): Detail {
  const placement = object(data.placement), capabilities = object(data.capabilities), application = object(data.application);
  if (!placement || placement.placementId !== id || !object(placement.access) || !capabilities || (data.application !== null && (!application || application.placementId !== id || !validId(application.applicationId, "CN-PA")))) throw new Error("Invalid placement response. Please refresh.");
  const access = object(placement.access);
  if (!access || typeof access.canApply !== "boolean" || typeof access.eligible !== "boolean" || typeof access.completionRequired !== "boolean" || typeof placement.planCode !== "string" || !Object.hasOwn(plans, placement.planCode) || typeof capabilities.applications !== "boolean" || typeof capabilities.withdrawal !== "boolean" || (application && (application.planCode !== placement.planCode || !applicationStatuses.includes(text(application.status, "")) || typeof application.version !== "number" || !Number.isSafeInteger(application.version) || application.version < 0))) throw new Error("Placement verification failed. Please refresh.");
  return { placement, application, capabilities };
}
function Facts({ rows }: { rows: [string, string][] }) { return <dl className="grid gap-4 sm:grid-cols-2">{rows.map(([name, value]) => <div key={name} className="min-w-0 rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">{name}</dt><dd className="mt-1 break-words text-sm font-medium">{value}</dd></div>)}</dl>; }
function ExternalLink({ value, name }: { value: unknown; name: string }) { const url = https(value); return url ? <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="break-all text-sm text-blue-700 underline">{name}</a> : null; }
export default function StudentPlacementDetailPage(){return <ReleasedPage/>}
function ReleasedPage() { const params = useParams<{ id: string }>(); return <PlacementWorkspace key={params.id} id={params.id} />; }
function PlacementWorkspace({ id }: { id: string }) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ revision: number; detail?: Detail; error?: string; locked?: boolean } | null>(null);
  const [resume, setResume] = useState("");
  const [portfolio, setPortfolio] = useState("");
  const [letter, setLetter] = useState("");
  const [consent, setConsent] = useState(false);
  const [confirmWithdrawal, setConfirmWithdrawal] = useState(false);
  const [verifiedAt, setVerifiedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const mutation = useRef<AbortController | null>(null);
  useEffect(() => { if (!validId(id, "CN-PLC")) return; const controller = new AbortController(); request(`${endpoint}?${new URLSearchParams({ view: "detail", placementId: id })}`, controller.signal).then(data => { if (!controller.signal.aborted) { const detail = decode(data, id); setVerifiedAt(Date.now()); setState({ revision, detail }); } }).catch((cause: unknown) => { if (!controller.signal.aborted) setState({ revision, locked: Boolean(cause && typeof cause === "object" && Reflect.get(cause, "code") === "PLACEMENT_LOCKED"), error: cause instanceof Error ? cause.message : "Unable to load placement." }); }); return () => controller.abort(); }, [id, revision]);
  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    const refresh = () => { if (!mutation.current && document.visibilityState === "visible") setRevision(value => value + 1); };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("online", refresh); };
  }, []);
  const current = state?.revision === revision ? state : null;
  if (current?.locked) return <PlacementLock/>;
  const detail = current?.detail;
  const p = detail?.placement, a = detail?.application, access = object(p?.access);
  const canApply = !!detail && !a && access?.canApply === true && detail.capabilities.applications === true;
  const canWithdraw = !!detail && !!a && detail.capabilities.withdrawal === true && ["applied", "shortlisted", "interview"].includes(text(a.status)) && validId(a.applicationId, "CN-PA") && typeof a.version === "number" && Number.isSafeInteger(a.version) && a.version >= 0;
  async function mutate(payload: Row, message: string) {
    if (mutation.current) return;
    const controller = new AbortController(); mutation.current = controller; setBusy(true); setError(""); setNotice("");
    try { const result = await request(endpoint, controller.signal, payload); if (controller.signal.aborted) return; const application = object(result.application); if (!application || application.placementId !== id || !validId(application.applicationId, "CN-PA") || (payload.action === "withdraw" ? application.applicationId !== payload.applicationId || application.status !== "withdrawn" : !applicationStatuses.includes(text(application.status, "")))) throw new Error("Application outcome could not be confirmed. Refresh before retrying."); pending.current = null; setNotice(message); setConfirmWithdrawal(false); setConsent(false); setResume(""); setPortfolio(""); setLetter(""); }
    catch (cause: unknown) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Request outcome uncertain. Refresh before retrying."); }
    finally { if (!controller.signal.aborted) { mutation.current = null; setBusy(false); setRevision(value => value + 1); } }
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canApply || !consent || mutation.current) return;
    if (Date.now() - verifiedAt > 60000 || !navigator.onLine) { setError("Refresh your verified eligibility while online before submitting."); setRevision(value => value + 1); return; }
    const resumeUrl = https(resume), portfolioUrl = portfolio.trim() ? https(portfolio) : undefined, coverLetter = letter.trim();
    if (!resumeUrl || portfolioUrl === null || coverLetter.length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(coverLetter)) { setError("Enter valid HTTPS links and a cover letter of at most 4,000 characters."); return; }
    const fingerprint = JSON.stringify([id, resumeUrl, portfolioUrl ?? "", coverLetter]);
    if (!pending.current || pending.current.fingerprint !== fingerprint) { if (typeof globalThis.crypto?.randomUUID !== "function") { setError("A secure browser context is required."); return; } pending.current = { fingerprint, key: crypto.randomUUID() }; }
    void mutate({ action: "apply", placementId: id, idempotencyKey: pending.current.key, resumeUrl, ...(portfolioUrl ? { portfolioUrl } : {}), coverLetter }, "Application submitted successfully.");
  }
  function withdraw() { if (!canWithdraw || !confirmWithdrawal || !a || mutation.current) return; if (Date.now() - verifiedAt > 60000 || !navigator.onLine) { setError("Refresh your application while online before withdrawing."); setRevision(value => value + 1); return; } void mutate({ action: "withdraw", applicationId: a.applicationId, expectedVersion: a.version }, "Application withdrawn successfully."); }
  return <main className="mx-auto max-w-6xl space-y-6 p-4 text-slate-900 sm:p-6 lg:p-8">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><Link href="/student/placement" className="text-sm text-blue-700 underline">Back to placement centre</Link><h1 className="mt-3 text-3xl font-bold">{text(p?.title, "Placement details")}</h1><p className="mt-2 text-slate-500">{text(p?.company, "Verified career opportunities")}</p></div><button type="button" className={button} disabled={busy} onClick={() => setRevision(value => value + 1)}>Refresh</button></header>
    {!validId(id, "CN-PLC") ? <p role="alert" className={panel}>Invalid placement identifier.</p> : !current ? <p role="status" className={panel}>Loading verified placement details…</p> : current.error ? <section role="alert" className={panel}><p className="text-rose-700">{current.error}</p><button className={`${button} mt-3`} onClick={() => setRevision(value => value + 1)}>Try again</button><Link className="ml-4 text-sm text-blue-700 underline" href="/student/placement">View my applications</Link></section> : null}
    {notice && <p role="status" className={`${panel} text-emerald-700`}>{notice}</p>}{error && <p role="alert" className={`${panel} text-rose-700`}>{error}</p>}
    {p && detail && <><section className={panel}><h2 className="mb-4 text-xl font-semibold">Opportunity overview</h2><Facts rows={[["Internship plan", plans[text(p.planCode, "")] ?? "Verified plan"], ["Location", text(p.location)], ["Work mode", label(p.workMode)], ["Employment type", label(p.employmentType)], ["Advertised openings", typeof p.openings === "number" ? String(p.openings) : "—"], ["Application opens", date(p.opensAt)], ["Deadline", date(p.closesAt)], ["Eligibility", access?.eligible === true ? "Eligible" : "Not currently eligible"]]} /><h3 className="mt-6 font-semibold">Job description</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{text(p.description)}</p><h3 className="mt-5 font-semibold">Required skills</h3><div className="mt-2 flex flex-wrap gap-2">{(Array.isArray(p.skills) ? p.skills : []).filter((skill): skill is string => typeof skill === "string").map((skill, index) => <span key={index} className="rounded-lg bg-slate-50 px-3 py-1 text-sm">{skill}</span>)}</div></section>
    <section className={panel}><h2 className="mb-3 text-xl font-semibold">Verified eligibility</h2><Facts rows={[["Current internship day", text(typeof access?.currentDay === "number" ? String(access.currentDay) : null)], ["Minimum internship day", text(typeof access?.minimumDay === "number" ? String(access.minimumDay) : null)], ["Completion required", access?.completionRequired === true ? "Yes" : "No"], ["Application window", access?.canApply === true ? "Open" : "Unavailable"]]} /><p className="mt-3 text-sm text-slate-500">The server verifies your enrollment, payment, plan, domain and Main Admin approval status before accepting applications. Placement is not guaranteed.</p></section>
    {a ? <section className={panel}><h2 className="mb-4 text-xl font-semibold">Your application</h2><Facts rows={[["Application ID", text(a.applicationId)], ["Status", label(a.status)], ["Applied", date(a.appliedAt)], ["Decision date", date(a.decisionAt)], ["Interview", date(a.interviewAt)], ["Interview mode", label(a.interviewMode)]]} /><div className="mt-4 flex flex-wrap gap-4"><ExternalLink value={a.resumeUrl} name="Submitted resume" /><ExternalLink value={a.portfolioUrl} name="Submitted portfolio" /></div>{[["Cover letter", a.coverLetter], ["Interview instructions", a.interviewDetails], ["Feedback", a.feedback]].map(([name, value]) => typeof value === "string" && value.trim() ? <div key={String(name)} className="mt-4 rounded-xl bg-slate-50 p-4"><h3 className="font-semibold">{String(name)}</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm">{value}</p></div> : null)}{canWithdraw && <div className="mt-6 border-t border-slate-200 pt-4"><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmWithdrawal} disabled={busy} onChange={event => setConfirmWithdrawal(event.target.checked)} />I understand withdrawal is final and I cannot apply again for this opportunity.</label><button type="button" className={`${button} mt-3 text-rose-700`} disabled={busy || !confirmWithdrawal} onClick={withdraw}>{busy ? "Processing…" : "Withdraw application"}</button></div>}</section> : <section className={panel}><h2 className="text-xl font-semibold">Apply for this opportunity</h2>{canApply ? <form className="mt-4 space-y-4" onSubmit={apply}><label className="block text-sm">Resume HTTPS link<input className={field} type="url" required maxLength={2048} value={resume} disabled={busy} onChange={event => setResume(event.target.value)} placeholder="https://…" /></label><label className="block text-sm">Portfolio HTTPS link (optional)<input className={field} type="url" maxLength={2048} value={portfolio} disabled={busy} onChange={event => setPortfolio(event.target.value)} /></label><label className="block text-sm">Cover letter (optional)<textarea className={field} rows={5} maxLength={4000} value={letter} disabled={busy} onChange={event => setLetter(event.target.value)} /><span className="text-xs text-slate-500">{letter.length}/4000</span></label><p className="text-sm text-slate-500">Use links accessible to authorized reviewers. Do not include passwords, identity documents or confidential information.</p><label className="flex items-start gap-2 text-sm"><input type="checkbox" required checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} />I confirm these details are accurate and authorize their use for placement review.</label><button type="submit" className={`${button} bg-blue-700 text-white hover:!bg-blue-800`} disabled={busy || !consent}>{busy ? "Submitting…" : "Submit application"}</button></form> : <p className="mt-3 text-sm text-amber-700">Applications are not currently available for your enrollment or this opportunity.</p>}</section>}
    </>}
    <p className="text-xs text-slate-500">All dates are displayed in IST. Private file uploads and final candidate selection are not enabled in this release.</p>
  </main>;
}
