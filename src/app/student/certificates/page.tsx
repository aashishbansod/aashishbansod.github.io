"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Award, LockKeyhole, RefreshCw, ShieldCheck, CheckCircle2, FileText, Download, ExternalLink } from "lucide-react";
type Row = Record<string, unknown>;
type Fields = { certificateName: string; institutionName: string; qualification: string; studentNote: string };
const API = "/api/student/certificate";
const DOWNLOAD_API = "/api/student/certificates/download";
const MAX_PDF_BYTES = 8 * 1024 * 1024;
const SNAPSHOT_MS = 120000;
const LOGIN = "/login?mode=dashboard";
class CertificateRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const empty: Fields = { certificateName: "", institutionName: "", qualification: "", studentNote: "" };
const plans: Record<string, number> = { ONE_MONTH: 30, THREE_MONTHS: 90, SIX_MONTHS: 180 };
const weeks: Record<string, number> = { ONE_MONTH: 4, THREE_MONTHS: 12, SIX_MONTHS: 25 };
const input = "w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60";
const button = "inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50";
function obj(v: unknown): Row { return v && typeof v === "object" && !Array.isArray(v) ? v as Row : {}; }
function str(v: unknown): string { return typeof v === "string" ? v : ""; }
function date(v: unknown) { const d = new Date(str(v)); return Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "—"; }
function label(v: unknown) { return str(v).replace(/-/g, " ") || "Unavailable"; }
async function request(signal: AbortSignal, body?: Fields) {
  const response = await fetch(API, { method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal, headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify({ action: "submit-form", ...body, declarationAccepted: true }) } : {}) });
  if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new Error("Invalid certificate response.");
  const payload = obj(await response.json().catch(() => null));
  if (!response.ok || payload.success !== true) throw new CertificateRequestError(str(payload.message) || `Request failed (${response.status}).`, response.status);
  const data = obj(payload.data);
  if (typeof data.unlocked !== "boolean") throw new Error("Invalid certificate response.");
  const policy = obj(data.policy);
  const supported = policy.supportedPlans;
  if (policy.eligibilityPolicyVersion !== 3 || policy.evidenceVersion !== 4 || policy.requiredProgressPercentage !== 100 || policy.mainAdminApprovalRequired !== true || policy.verifiedPaymentRequired !== true || policy.projectRequired !== true || policy.projectApprovalRequired !== true || policy.weeklyAssessmentPassingRequired !== false || policy.weeklyAssessmentResultMode !== "score-only" || policy.automaticCertificateIssuance !== false || policy.automaticPdfGeneration !== true || policy.automaticEmailDeliveryAfterIssuance !== true || policy.uncertainEmailDeliveryAutomaticRetry !== false || policy.verifiedEnrollmentRequired !== true || policy.verifiedProgressRequired !== true || policy.internshipDurationCompletionRequired !== true || policy.attendanceCompletionRequired !== true || policy.dailyTaskCompletionRequired !== true || policy.codingCompletionRequired !== true || policy.weeklyAssessmentCompletionRequired !== true || policy.weeklyAssessmentScheduleMode !== "enrollment" || policy.weeklyAssessmentQuestionCount !== 30 || policy.weeklyAssessmentDurationMinutes !== 15 || policy.weeklyAssessmentMaximumAttempts !== 1 || !Array.isArray(supported) || supported.length !== 3 || !Object.entries(plans).every(([code, duration]) => supported.some(item => obj(item).code === code && obj(item).durationDays === duration && obj(item).maximumWeekNumber === weeks[code] && obj(item).amountInPaise === ({ONE_MONTH:49900, THREE_MONTHS:99900, SIX_MONTHS:169900} as Record<string, number>)[code] && obj(item).currency === "INR" && obj(item).amount === ({ONE_MONTH:499, THREE_MONTHS:999, SIX_MONTHS:1699} as Record<string, number>)[code]))) throw new Error("Certificate policy could not be verified.");
  if (body && (data.submissionAccepted !== true || data.unlocked !== true)) throw new Error("Submission confirmation unavailable. Refresh status.");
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
  const [requiresLogin, setRequiresLogin] = useState(false);
  const [formError, setFormError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const downloadRef = useRef<AbortController | null>(null);
  const [message, setMessage] = useState("");
  const [online, setOnline] = useState(true);
  const [uncertain, setUncertain] = useState(false);
  const active = useRef<AbortController | null>(null);
  const pending = useRef(false);
  const [receivedAt, setReceivedAt] = useState(0);
  const [clock, setClock] = useState(0);
  const dirty = useRef(false);
  const apply = useCallback((next: Row) => {
    setRequiresLogin(false);
    setData(next);
    setReceivedAt(Date.now());
    setClock(Date.now());
    dirty.current = false;
    const c = obj(next.certificate), f = obj(c.form);
    setFields(next.unlocked === true ? { certificateName: str(f.certificateName) || str(c.studentName), institutionName: str(f.institutionName), qualification: str(f.qualification), studentNote: str(f.studentNote) } : empty);
    setAccepted(false);
  }, []);
  const load = useCallback(async () => {
    if (pending.current || downloadRef.current) return;
    active.current?.abort();
    const controller = new AbortController(); active.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 25000);
    setReceivedAt(0);
    setLoading(true); setRequiresLogin(false); setError(""); setFormError(""); setData({}); setAccepted(false);
    try { const next = await request(controller.signal); if (active.current === controller && !controller.signal.aborted) { apply(next); setUncertain(false); } }
    catch (e) { if (active.current === controller) { setRequiresLogin(e instanceof CertificateRequestError && e.status === 401); setError(controller.signal.aborted ? "Request timed out. Refresh to retry." : e instanceof Error ? e.message : "Unable to load certificate."); } }
    finally { window.clearTimeout(timer); if (active.current === controller) setLoading(false); }
  }, [apply]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => { window.clearTimeout(timer); active.current?.abort(); active.current = null; downloadRef.current?.abort(); downloadRef.current = null; };
  }, [load]);
  useEffect(() => {
    const update = () => { setOnline(navigator.onLine); if (!navigator.onLine) { setAccepted(false); setReceivedAt(0); active.current?.abort(); downloadRef.current?.abort(); } };
    const tick = window.setInterval(() => setClock(Date.now()), 5000);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.clearInterval(tick); window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (dirty.current || pending.current) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);
  const c = obj(data.certificate), caps = obj(data.capabilities);
  const fresh = receivedAt > 0 && clock >= receivedAt && clock - receivedAt < SNAPSHOT_MS;
  const days = Object.prototype.hasOwnProperty.call(plans, str(c.internshipPlanCode)) ? plans[str(c.internshipPlanCode)] : undefined;
  const start = Date.parse(str(c.internshipStartedAt));
  const end = Date.parse(str(c.internshipEndsAt));
  const approved = Date.parse(str(c.eligibilityApprovedAt));
  const enrollmentValid = !!days && Number.isFinite(start) && Number.isFinite(end) && end - start === days * 86400000 && Number.isFinite(approved) && approved >= end && approved <= clock;
  const unlocked = online && fresh && !error && !uncertain && enrollmentValid && caps.mainAdminApprovalVerified === true && data.unlocked === true && c.dashboardCertificateUnlocked === true && c.eligibilityApprovalStatus === "approved" && c.overallProgressPercentage === 100 && !!days && days === c.internshipDurationDays;
  const issued = c.status === "issued" && c.workflowStatus === "issued";
  const restricted = Boolean(c.revokedAt) || !["pending", "issued"].includes(str(c.status)) || (c.expiryDate != null && (!Number.isFinite(Date.parse(str(c.expiryDate))) || Date.parse(str(c.expiryDate)) <= clock));
  const certificateId = str(c.certificateId);
  const validId = /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/i.test(certificateId);
  const canDownload = online && !loading && !busy && !uncertain && !error && unlocked && issued && !restricted && validId && caps.download === true && caps.downloadUrl === DOWNLOAD_API && c.canDownloadCertificate === true;
  const canSubmit = !loading && !busy && !downloading && !issued && !restricted && online && !uncertain && !error && unlocked && caps.formSubmission === true && c.canSubmitForm === true && ["available", "correction-required"].includes(str(c.formStatus));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !accepted || pending.current || downloadRef.current || loading || !navigator.onLine || Date.now() < receivedAt || Date.now() - receivedAt >= SNAPSHOT_MS) return;
    const clean = Object.fromEntries(Object.entries(fields).map(([k,v]) => [k,v.normalize("NFKC").trim().replace(/\s+/gu, " ")])) as Fields;
    if (!/\p{L}/u.test(clean.certificateName) || Object.values(fields).some(v => /[\u0000-\u001f\u007f-\u009f]/u.test(v)) || clean.certificateName.length < 2 || clean.certificateName.length > 150 || clean.institutionName.length > 200 || clean.qualification.length > 150 || clean.studentNote.length > 500 || Object.values(clean).some(v => /[<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v))) { setFormError("Check the form lengths and remove control characters or line breaks."); return; }
    pending.current = true; setBusy(true); setError(""); setFormError(""); setMessage("");
    active.current?.abort(); const controller = new AbortController(); active.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 30000);
    try { const next = await request(controller.signal, clean); if (active.current === controller && !controller.signal.aborted) { apply(next); setUncertain(false); setMessage("Certificate form submitted. Awaiting authorized review."); } }
    catch (e) { if (active.current === controller) { setRequiresLogin(e instanceof CertificateRequestError && e.status === 401); setData({}); setAccepted(false); setUncertain(true); setError(controller.signal.aborted ? "Submission status is uncertain. Refresh before retrying." : e instanceof Error ? e.message : "Submission failed."); } }
    finally { window.clearTimeout(timer); pending.current = false; if (active.current === controller) setBusy(false); }
  }
  async function download() {
    if (!canDownload || downloadRef.current || pending.current || !navigator.onLine || Date.now() < receivedAt || Date.now() - receivedAt >= SNAPSHOT_MS) return;
    const controller = new AbortController();
    downloadRef.current = controller;
    setDownloading(true); setMessage("");
    const timer = window.setTimeout(() => controller.abort(), 60000);
    try {
      const response = await fetch(DOWNLOAD_API, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: { Accept: "application/pdf" } });
      if (!response.ok) {
        const payload = obj(await response.json().catch(() => null));
        throw new CertificateRequestError(str(payload.message) || "Certificate download unavailable.", response.status);
      }
      const size = Number(response.headers.get("content-length"));
      if (response.headers.get("content-type")?.split(";")[0].trim() !== "application/pdf" || !Number.isSafeInteger(size) || size < 16 || size > MAX_PDF_BYTES) throw new Error("Invalid certificate response.");
      if (response.headers.get("content-disposition") !== `attachment; filename="${certificateId}.pdf"`) throw new Error("Certificate identity mismatch.");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Certificate stream unavailable.");
    const chunks: ArrayBuffer[] = [];
    let received = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        received += part.value.byteLength;
        if (received > size || received > MAX_PDF_BYTES) { await reader.cancel(); throw new Error("Certificate size mismatch."); }
        chunks.push(new Uint8Array(part.value).buffer);
      }
    } finally { reader.releaseLock(); }
    const blob = new Blob(chunks, { type: "application/pdf" });
      if (blob.size !== size || await blob.slice(0, 5).text() !== "%PDF-") throw new Error("Invalid certificate file.");
      if (downloadRef.current !== controller || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `${certificateId}.pdf`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setMessage("Certificate file prepared. Check your browser downloads.");
    } catch (cause) {
      if (downloadRef.current === controller) { setRequiresLogin(cause instanceof CertificateRequestError && cause.status === 401); setError(controller.signal.aborted ? "Download timed out. Refresh before retrying." : cause instanceof Error ? cause.message : "Download failed."); setData({}); }
    } finally {
      window.clearTimeout(timer);
      if (downloadRef.current === controller) { downloadRef.current = null; setDownloading(false); }
    }
  }
  const steps = [
    { title: "Eligibility approved", done: unlocked },
    { title: "Application submitted", done: ["submitted", "under-review", "verified", "correction-required"].includes(str(c.formStatus)) },
    { title: "Form verified", done: c.formStatus === "verified" },
    { title: "PDF verified", done: c.workflowStatus === "pdf-verified" || issued },
    { title: "Certificate issued", done: issued },
  ];
  return <main className="min-h-screen bg-gradient-to-b from-blue-50 via-slate-50 to-white text-slate-900"><div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
    <header className="rounded-3xl border border-blue-200 bg-gradient-to-br from-white via-blue-50 to-white p-7 text-slate-900 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-4"><Award size={36} className="text-blue-600"/><Link prefetch={false} href={LOGIN} className="text-sm font-semibold text-blue-700 underline">Sign in with Intern ID</Link></div><h1 className="mt-5 text-3xl font-bold">My Certificates</h1><p className="mt-2 text-xs font-semibold uppercase tracking-widest text-blue-700">CyberNet Technology · Certificate portal</p><p className="mt-2 text-sm text-slate-600">Complete your internship, obtain Main Admin approval and submit your certificate application.</p><button type="button" onClick={() => { if (!dirty.current || window.confirm("Refresh status and discard unsaved changes?")) void load(); }} disabled={loading || busy || downloading || !online} className={`${button} mt-5`}><RefreshCw size={16} className={loading ? "animate-spin" : ""}/> Refresh status</button></header>
    {!loading && online && !fresh && receivedAt > 0 && <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Certificate status has expired. Refresh to verify access again.</p>}{!online && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">You are offline. Reconnect and refresh before submitting.</p>}{uncertain && <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Refresh the server status before attempting another submission.</p>}{error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>}{requiresLogin && <Link prefetch={false} href={LOGIN} className={button}>Sign in with Intern ID</Link>}{message && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-800">{message}</p>}
    <section className="grid gap-3 sm:grid-cols-3">{Object.entries(plans).map(([code,duration],i) => <div key={code} className={`rounded-2xl border bg-white p-5 ${unlocked && c.internshipPlanCode === code ? "border-blue-500" : "border-slate-200"}`}><p className="text-sm font-semibold">{[1,3,6][i]} Month Internship</p><p className="mt-2 text-2xl font-bold">{duration} days</p><p className="mt-2 text-xs text-slate-500">{weeks[code]} weekly assessments · 100% verified completion required</p></div>)}</section>
    <section className="rounded-2xl border border-blue-100 bg-white p-6 shadow-sm"><h2 className="flex items-center gap-2 text-lg font-bold"><ShieldCheck size={20} className="text-blue-600"/> Completion requirements</h2><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{["Verified enrollment and payment", "Completed internship duration", "Attendance and daily tasks", "Coding and mandatory approved project", "Weekly assessment completion", "Main Admin eligibility approval"].map(requirement => <div key={requirement} className="rounded-xl bg-slate-50 p-3 text-sm font-medium text-slate-700">{requirement}</div>)}</div><p className="mt-4 text-sm leading-6 text-slate-600">Weekly assessments contain 30 questions with a 15-minute limit. Completion is required for each scheduled enrollment week; no minimum passing score applies. Eligibility is determined by the server, not by these displayed requirements.</p><p className="mt-3 text-xs text-slate-500">Certificate access does not grant access to active internship modules.</p></section>
    {loading ? <section role="status" className="rounded-2xl bg-white p-8 text-center">Checking certificate access…</section> : !unlocked ? <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center"><LockKeyhole className="mx-auto text-slate-500" size={36}/><h2 className="mt-4 text-xl font-bold">Certificate section locked</h2><p className="mx-auto mt-3 max-w-xl text-sm text-slate-600">{error ? "Access could not be verified. Refresh to check again." : "Your certificate application requires 100% verified progress, completed internship duration, verified payment and authorized Main Admin approval."}</p><button type="button" onClick={() => { if (!dirty.current || window.confirm("Refresh status and discard unsaved changes?")) void load(); }} disabled={!online || loading || busy || downloading} className={`${button} mt-5`}>Check eligibility again</button></section> : <>
    <section className="rounded-2xl bg-white p-6 shadow-sm"><div className="flex items-center gap-2 text-emerald-700"><ShieldCheck size={22}/><h2 className="font-bold">Eligibility approved</h2></div><p className="mt-3 text-sm font-semibold">Verified progress: 100%</p><div role="progressbar" aria-label="Verified progress" aria-valuenow={100} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2 rounded-full bg-emerald-500"/><dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><Detail name="Student" value={str(c.studentName)}/><Detail name="Intern ID" value={str(c.internId)}/><Detail name="Registered email" value={str(c.email)}/><Detail name="Domain" value={str(c.internship)}/><Detail name="Plan" value={`${days} days`}/><Detail name="Enrollment start" value={date(c.internshipStartedAt)}/><Detail name="Completion date" value={date(c.internshipEndsAt)}/><Detail name="Workflow" value={label(c.workflowStatus)}/><Detail name="Form status" value={label(c.formStatus)}/><Detail name="Approval date" value={date(c.eligibilityApprovedAt)}/></dl></section>
    <section className="rounded-2xl border border-blue-100 bg-white p-6 shadow-sm"><h2 className="text-lg font-bold">Certificate workflow</h2><ol className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{steps.map((step,index) => <li key={step.title} className={`rounded-xl border p-4 ${step.done ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-slate-50"}`}><span className="text-xs font-bold text-slate-500">STEP {index + 1}</span><p className="mt-2 text-sm font-semibold">{step.title}</p><p className="mt-1 text-xs">{step.done ? "Completed" : "Pending"}</p></li>)}</ol><p className="mt-4 text-sm text-slate-600">After authorized form verification, PDF generation is attempted automatically. Final issuance requires Main Admin approval. Email is queued after issuance; uncertain delivery requires reconciliation.</p></section>
    <section className="rounded-2xl bg-white p-6 shadow-sm"><h2 className="flex items-center gap-2 text-xl font-bold"><FileText size={22}/> Certificate application</h2>{str(c.correctionReason) && <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{str(c.correctionReason)}</p>}{formError && <p role="alert" className="mt-3 text-sm text-red-700">{formError}</p>}{canSubmit ? <form onSubmit={submit} className="mt-5 space-y-4">{([{key:"certificateName",name:"Name on certificate",max:150},{key:"institutionName",name:"Institution (optional)",max:200},{key:"qualification",name:"Qualification (optional)",max:150},{key:"studentNote",name:"Note (optional)",max:500}] as const).map(f => <label key={f.key} className="block space-y-2 text-sm font-medium"><span>{f.name}</span><input className={input} value={fields[f.key]} maxLength={f.max} minLength={f.key === "certificateName" ? 2 : undefined} required={f.key === "certificateName"} disabled={busy || !online || !fresh} onChange={e => {dirty.current = true;setFields(old => ({...old,[f.key]:e.target.value}));setAccepted(false);setFormError("");}}/></label>)}<label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={accepted} required disabled={busy || !online || !fresh} onChange={e => setAccepted(e.target.checked)}/> I confirm that the certificate details are accurate and belong to my registered internship.</label><button className={button} disabled={!accepted || busy || loading || !canSubmit} type="submit">{busy ? "Submitting…" : "Submit application"}</button></form> : <div className="mt-4 space-y-3 text-sm text-slate-600"><p>Current status: {label(c.formStatus)}.</p>{str(obj(c.form).certificateName) && <p>Submitted certificate name: {str(obj(c.form).certificateName)}</p>}<p>Submitted on: {date(c.formSubmittedAt)}</p><p>Verified on: {date(c.formVerifiedAt)}</p><p>Form changes are available only when authorized by the server.</p></div>}</section>
    <section className="rounded-2xl bg-white p-6 shadow-sm"><h2 className="flex items-center gap-2 text-xl font-bold"><CheckCircle2 size={22}/> Certificate delivery</h2><dl className="mt-4 grid gap-3 sm:grid-cols-2"><Detail name="Certificate status" value={label(c.status)}/><Detail name="Certificate ID" value={str(c.certificateId)}/><Detail name="Issued on" value={date(c.issueDate)}/><Detail name="Email status" value={c.emailStatus === "sent" ? "Accepted by email provider" : label(c.emailStatus)}/></dl><dl className="mt-3 grid gap-3 sm:grid-cols-2"><Detail name="Certificate name" value={str(obj(c.form).certificateName)}/><Detail name="Email sent on" value={date(c.emailSentAt)}/><Detail name="Expiry date" value={date(c.expiryDate)}/><Detail name="Download access" value={canDownload ? "Available" : "Not currently available"}/></dl><p className="mt-4 text-sm text-slate-600">{restricted ? "This certificate is no longer valid." : issued ? "Email provider acceptance does not confirm inbox delivery. Download access is independent of email delivery." : "Your certificate will become available after final Main Admin issuance."}</p><div className="mt-4 flex flex-wrap gap-3"><button disabled={!canDownload || downloading} onClick={() => void download()} type="button" className={button}><Download size={17}/>{downloading ? "Downloading…" : "Download certificate"}</button>{issued && validId && !restricted && <Link prefetch={false} href={`/certificate?certificateId=${encodeURIComponent(certificateId)}`} className="inline-flex items-center gap-2 rounded-xl border border-blue-200 px-4 py-3 text-sm font-semibold text-blue-700"><ExternalLink size={16}/> Verify certificate</Link>}</div></section>
    </>}
  </div></main>;
}
