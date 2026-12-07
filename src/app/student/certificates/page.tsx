"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Award, LockKeyhole, RefreshCw, ShieldCheck, CheckCircle2, FileText } from "lucide-react";

type Row = Record<string, unknown>;
type Fields = { certificateName: string; institutionName: string; qualification: string; studentNote: string };
const API = "/api/student/certificates";
const empty: Fields = { certificateName: "", institutionName: "", qualification: "", studentNote: "" };
const plans: Record<string, number> = { ONE_MONTH: 30, THREE_MONTHS: 90, SIX_MONTHS: 180 };
const input = "w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60";
const button = "inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50";
function obj(v: unknown): Row { return v && typeof v === "object" && !Array.isArray(v) ? v as Row : {}; }
function str(v: unknown): string { return typeof v === "string" ? v : ""; }
function date(v: unknown) { const d = new Date(str(v)); return Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "—"; }
function label(v: unknown) { return str(v).replace(/-/g, " ") || "Unavailable"; }
async function request(signal: AbortSignal, body?: Fields) {
  const response = await fetch(API, { method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal, headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify({ action: "submit-form", ...body, declarationAccepted: true }) } : {}) });
  const payload = obj(await response.json().catch(() => null));
  if (!response.ok || payload.success !== true) throw new Error(str(payload.message) || `Request failed (${response.status}).`);
  const data = obj(payload.data);
  if (typeof data.unlocked !== "boolean") throw new Error("Invalid certificate response.");
  return data;
}
function Detail({ name, value }: { name: string; value: string }) { return <div className="rounded-xl bg-slate-50 p-4"><dt className="text-xs text-slate-500">{name}</dt><dd className="mt-1 break-words font-semibold text-slate-900">{value || "—"}</dd></div>; }
export default function StudentCertificatesPage() {
  const [data, setData] = useState<Row>({});
  const [fields, setFields] = useState<Fields>(empty);
  const [accepted, setAccepted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const active = useRef<AbortController | null>(null);
  const pending = useRef(false);
  const apply = useCallback((next: Row) => {
    setData(next);
    const c = obj(next.certificate), f = obj(c.form);
    setFields(next.unlocked === true ? { certificateName: str(f.certificateName) || str(c.studentName), institutionName: str(f.institutionName), qualification: str(f.qualification), studentNote: str(f.studentNote) } : empty);
    setAccepted(false);
  }, []);
  const load = useCallback(async () => {
    if (pending.current) return;
    active.current?.abort();
    const controller = new AbortController(); active.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 25000);
    setLoading(true); setError(""); setData({}); setAccepted(false);
    try { const next = await request(controller.signal); if (active.current === controller && !controller.signal.aborted) apply(next); }
    catch (e) { if (active.current === controller) setError(controller.signal.aborted ? "Request timed out. Refresh to retry." : e instanceof Error ? e.message : "Unable to load certificate."); }
    finally { window.clearTimeout(timer); if (active.current === controller) setLoading(false); }
  }, [apply]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => { window.clearTimeout(timer); active.current?.abort(); active.current = null; };
  }, [load]);
  const c = obj(data.certificate), caps = obj(data.capabilities);
  const days = plans[str(c.internshipPlanCode)];
  const unlocked = data.unlocked === true && c.dashboardCertificateUnlocked === true && c.eligibilityApprovalStatus === "approved" && c.overallProgressPercentage === 100 && !!days && days === c.internshipDurationDays;
  const canSubmit = unlocked && caps.formSubmission === true && c.canSubmitForm === true && ["available", "correction-required"].includes(str(c.formStatus));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !accepted || pending.current || loading) return;
    const clean = Object.fromEntries(Object.entries(fields).map(([k,v]) => [k,v.normalize("NFKC").trim()])) as Fields;
    if (clean.certificateName.length < 2 || clean.certificateName.length > 150 || clean.institutionName.length > 200 || clean.qualification.length > 150 || clean.studentNote.length > 500 || Object.values(clean).some(v => /[\u0000-\u001f\u007f]/.test(v))) { setError("Check the form lengths and remove control characters or line breaks."); return; }
    pending.current = true; setBusy(true); setError(""); setMessage("");
    active.current?.abort(); const controller = new AbortController(); active.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 30000);
    try { const next = await request(controller.signal, clean); if (active.current === controller && !controller.signal.aborted) { apply(next); setMessage("Application submitted. Awaiting authorized review."); } }
    catch (e) { if (active.current === controller) { setData({}); setAccepted(false); setError(controller.signal.aborted ? "Submission status is uncertain. Refresh before retrying." : e instanceof Error ? e.message : "Submission failed."); } }
    finally { window.clearTimeout(timer); pending.current = false; if (active.current === controller) setBusy(false); }
  }
  return <main className="min-h-screen bg-slate-100 text-slate-900"><div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
    <header className="rounded-3xl bg-gradient-to-br from-slate-950 to-blue-800 p-7 text-white"><div className="flex flex-wrap items-center justify-between gap-4"><Award size={36}/><Link href="/student/dashboard" className="text-sm font-semibold underline">Back to dashboard</Link></div><h1 className="mt-5 text-3xl font-bold">My Certificates</h1><p className="mt-2 text-sm text-blue-100">Complete your internship, obtain Main Admin approval and submit your certificate application.</p><button type="button" onClick={() => void load()} disabled={loading || busy} className={`${button} mt-5`}><RefreshCw size={16} className={loading ? "animate-spin" : ""}/> Refresh status</button></header>
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>}{message && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-800">{message}</p>}
    <section className="grid gap-3 sm:grid-cols-3">{Object.entries(plans).map(([code,duration],i) => <div key={code} className={`rounded-2xl border bg-white p-5 ${unlocked && c.internshipPlanCode === code ? "border-blue-500" : "border-slate-200"}`}><p className="text-sm font-semibold">{[1,3,6][i]} Month Internship</p><p className="mt-2 text-2xl font-bold">{duration} days</p><p className="mt-2 text-xs text-slate-500">100% verified completion required</p></div>)}</section>
    {loading ? <section role="status" className="rounded-2xl bg-white p-8 text-center">Checking certificate access…</section> : !unlocked ? <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center"><LockKeyhole className="mx-auto text-slate-500" size={36}/><h2 className="mt-4 text-xl font-bold">Certificate section locked</h2><p className="mx-auto mt-3 max-w-xl text-sm text-slate-600">{error ? "Access could not be verified. Refresh to check again." : "Your certificate application requires 100% verified progress, completed internship duration, verified payment and authorized Main Admin approval."}</p><Link href="/student/progress" className={`${button} mt-5`}>View internship progress</Link></section> : <>
    <section className="rounded-2xl bg-white p-6 shadow-sm"><div className="flex items-center gap-2 text-emerald-700"><ShieldCheck size={22}/><h2 className="font-bold">Eligibility approved</h2></div><p className="mt-3 text-sm font-semibold">Verified progress: 100%</p><div role="progressbar" aria-label="Verified progress" aria-valuenow={100} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2 rounded-full bg-emerald-500"/><dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><Detail name="Student" value={str(c.studentName)}/><Detail name="Intern ID" value={str(c.internId)}/><Detail name="Registered email" value={str(c.email)}/><Detail name="Domain" value={str(c.internship)}/><Detail name="Plan" value={`${days} days`}/><Detail name="Completion date" value={date(c.internshipEndsAt)}/><Detail name="Workflow" value={label(c.workflowStatus)}/><Detail name="Form status" value={label(c.formStatus)}/><Detail name="Approval date" value={date(c.eligibilityApprovedAt)}/></dl></section>
    <section className="rounded-2xl bg-white p-6 shadow-sm"><h2 className="flex items-center gap-2 text-xl font-bold"><FileText size={22}/> Certificate application</h2>{str(c.correctionReason) && <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{str(c.correctionReason)}</p>}{canSubmit ? <form onSubmit={submit} className="mt-5 space-y-4">{([{key:"certificateName",name:"Name on certificate",max:150},{key:"institutionName",name:"Institution (optional)",max:200},{key:"qualification",name:"Qualification (optional)",max:150},{key:"studentNote",name:"Note (optional)",max:500}] as const).map(f => <label key={f.key} className="block space-y-2 text-sm font-medium"><span>{f.name}</span><input className={input} value={fields[f.key]} maxLength={f.max} minLength={f.key === "certificateName" ? 2 : undefined} required={f.key === "certificateName"} disabled={busy} onChange={e => {setFields(old => ({...old,[f.key]:e.target.value}));setAccepted(false);}}/></label>)}<label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={accepted} required disabled={busy} onChange={e => setAccepted(e.target.checked)}/> I confirm that the certificate details are accurate and belong to my registered internship.</label><button className={button} disabled={!accepted || busy || loading} type="submit">{busy ? "Submitting…" : "Submit application"}</button></form> : <div className="mt-4 space-y-3 text-sm text-slate-600"><p>Current status: {label(c.formStatus)}.</p>{str(obj(c.form).certificateName) && <p>Submitted certificate name: {str(obj(c.form).certificateName)}</p>}<p>Submitted on: {date(c.formSubmittedAt)}</p><p>Form changes are available only when authorized by the server.</p></div>}</section>
    <section className="rounded-2xl bg-white p-6 shadow-sm"><h2 className="flex items-center gap-2 text-xl font-bold"><CheckCircle2 size={22}/> Certificate delivery</h2><dl className="mt-4 grid gap-3 sm:grid-cols-2"><Detail name="Certificate status" value={label(c.status)}/><Detail name="Certificate ID" value={str(c.certificateId)}/><Detail name="Issued on" value={date(c.issueDate)}/><Detail name="Email status" value={label(c.emailStatus)}/></dl><p className="mt-4 text-sm text-slate-600">Secure PDF download is not available through the current API.</p><button disabled type="button" className={`${button} mt-4`}>Download certificate</button></section>
    </>}
  </div></main>;
}
