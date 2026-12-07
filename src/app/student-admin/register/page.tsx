"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const API = "/api/student-admin/students";
const LOGIN = "/login?next=%2Fstudent-admin%2Fregister";
const LIMIT = 25;
const button = "rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed";
const primary = `${button} !border-blue-600 !bg-blue-600 !text-white hover:!bg-blue-700`;
const panel = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";

type RecordValue = Record<string, unknown>;
type Action = "approve" | "generate-credentials";
type Directory = { students: RecordValue[]; permissions: RecordValue; page: number; totalPages: number; total: number };
const record = (v: unknown): v is RecordValue => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, fallback = "Not recorded") => typeof v === "string" && v.trim() ? v.trim() : fallback;
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const money = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(v) : "Not recorded";
const date = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(v)) : "Not recorded";
const eligibility = (s: RecordValue): RecordValue => record(s.eligibility) ? s.eligibility : {};
const idOf = (s: RecordValue) => typeof s.id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(s.id) ? s.id : "";
const required: Record<Action, string[]> = {
  approve: ["students", "applications", "reviewVerifiedPayments", "approveInternships", "generateDashboardCredentials", "activateStudentDashboard"],
  "generate-credentials": ["students", "reviewVerifiedPayments", "generateDashboardCredentials", "activateStudentDashboard"],
};
function allowed(s: RecordValue, p: RecordValue, action: Action) {
  const e = eligibility(s);
  return Boolean(idOf(s)) && required[action].every(k => p[k] === true) && ["mainAdminApproved", "assessmentPassed", "internshipApproved", "validPlan", "paymentVerified", "readyForOperations"].every(k => e[k] === true) && (action === "approve" ? e.canApprove === true && s.studentOpsApprovalStatus === "pending" : e.canGenerateCredentials === true && e.operationsApproved === true && s.dashboardCredentialsGenerated !== true);
}
async function request(url: string, options: RequestInit) {
  const response = await fetch(url, { ...options, credentials: "same-origin", cache: "no-store", redirect: "error", headers: { Accept: "application/json", ...options.headers } });
  if (response.status === 401) { window.location.replace(LOGIN); throw new Error("Session expired. Sign in again."); }
  if (response.status === 403) throw new Error("Access restricted by Main Admin. Refresh permissions before continuing.");
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Unexpected server response.");
  const body: unknown = await response.json();
  if (!response.ok || !record(body) || body.success !== true || !record(body.data)) throw new Error(response.status === 429 ? "Request limit reached. Try again later." : response.status === 409 ? "Student state changed. Refresh and review again." : response.status === 422 ? "Server eligibility or payment verification failed." : "The server could not confirm this request.");
  return body.data;
}
function parseDirectory(data: RecordValue): Directory {
  if (!Array.isArray(data.students) || !data.students.every(s => record(s) && idOf(s)) || !record(data.permissions) || data.permissions.students !== true || !count(data.page) || data.page < 1 || !count(data.totalPages) || !count(data.total)) throw new Error("Student directory response could not be verified.");
  return { students: data.students, permissions: data.permissions, page: data.page, totalPages: data.totalPages, total: data.total };
}
function Check({ label, value }: { label: string; value: unknown }) {
  return <div className="flex items-center justify-between gap-3 border-b border-slate-100 py-2.5 text-sm"><span>{label}</span><span className={value === true ? "font-semibold text-emerald-700" : "font-medium text-amber-700"}>{value === true ? "Confirmed" : "Not confirmed"}</span></div>;
}

export default function StudentAdminRegisterPage() {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState("");
  const [confirmation, setConfirmation] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const mutation = useRef(false);
  const mounted = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const student = directory?.students.find(s => idOf(s) === selected);
  const refresh = () => { setDirectory(null); setSelected(""); setConfirmation(null); setLoading(true); setRevision(v => v + 1); };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    const timer = window.setTimeout(() => controller.abort(), 20000);
    const query = new URLSearchParams({ page: String(page), limit: String(LIMIT), view: "students" });
    if (search) query.set("search", search);
    void request(`${API}?${query}`, { method: "GET", signal: controller.signal }).then(parseDirectory).then(data => { if (current) { setDirectory(data); setError(""); } }).catch((err: unknown) => { if (current) { setDirectory(null); setError(controller.signal.aborted ? "Student directory request timed out." : err instanceof Error ? err.message : "Unable to load students."); } }).finally(() => { window.clearTimeout(timer); if (current) setLoading(false); });
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [page, search, revision]);
  useEffect(() => { const element = dialog.current; if (student && element && !element.open) element.showModal(); if (!student && element?.open) element.close(); }, [student]);
  function close() { if (!mutation.current) { setSelected(""); setConfirmation(null); } }
  function navigate(next: number) { if (busy || next < 1 || next === page) return; setDirectory(null); setSelected(""); setConfirmation(null); setLoading(true); setPage(next); }
  async function submit() {
    if (mutation.current || !student || !directory || !confirmation || !allowed(student, directory.permissions, confirmation)) return;
    const action = confirmation;
    const studentId = idOf(student);
    mutation.current = true; setBusy(true); setNotice(""); setError("");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 45000);
    try {
      await request(API, { method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, studentId, ...(action === "generate-credentials" ? { sendCredentials: true } : {}) }) });
      if (mounted.current) setNotice("Server accepted the operation. Review the refreshed enrollment and credential status. Email delivery is not independently confirmed.");
    } catch (err: unknown) {
      if (mounted.current) setNotice(`${controller.signal.aborted ? "Request timed out." : err instanceof Error ? err.message : "Request could not be confirmed."} Review the refreshed record before attempting another operation.`);
    } finally {
      window.clearTimeout(timer); mutation.current = false;
      if (mounted.current) { setBusy(false); refresh(); }
    }
  }
  return (
    <main className="mx-auto max-w-[1600px] space-y-6 pb-8 text-slate-800">
      <header className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">CyberNet Technology / Student Operations</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Student Registration & Enrollment</h1><p className="mt-2 text-sm text-slate-500">Review existing applications and authorize eligible student onboarding.</p></div><div className="flex flex-wrap gap-2"><Link href="/student-admin/applications" className={button}>Applications</Link><button type="button" className={button} disabled={busy || loading} onClick={refresh}>Refresh</button></div></header>
      <section className="rounded-2xl bg-slate-950 p-7 text-white"><h2 className="text-2xl font-bold">Verified enrollment workflow</h2><p className="mt-3 max-w-3xl text-sm leading-7 text-slate-300">Main Admin approval, assessment qualification, selected internship plan and payment evidence must be confirmed before Student Operations approval. The server controls final payment verification, Intern ID, internship dates and dashboard credentials.</p></section>
      <section className="grid gap-3 sm:grid-cols-3" aria-label="Internship plan reference">{[{name:"1 Month",amount:499,days:30},{name:"3 Months",amount:999,days:90},{name:"6 Months",amount:1699,days:180}].map(plan => <article key={plan.name} className={panel}><p className="text-sm font-semibold">{plan.name} Internship</p><p className="mt-2 text-2xl font-bold text-blue-600">{money(plan.amount)}</p><p className="mt-1 text-xs text-slate-500">{plan.days} calendar days · Reference pricing</p></article>)}</section>
      {notice && <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">{notice}</p>}
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
      <section className={panel} aria-busy={loading}>
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); if (busy) return; const next = input.trim(); if (next === search && page === 1) { refresh(); return; } setDirectory(null); setSelected(""); setConfirmation(null); setLoading(true); setPage(1); setSearch(next); }}><label className="min-w-0 flex-1 text-sm font-semibold">Search students<input value={input} maxLength={120} disabled={busy} onChange={event => setInput(event.target.value)} placeholder="Name, email or student ID" className="mt-2 block w-full rounded-xl border border-slate-200 px-4 py-3 font-normal focus:ring-2 focus:ring-blue-500" /></label><button className={primary} disabled={busy} type="submit">Search</button></form>
        <p className="my-4 text-sm text-slate-500" role="status">{loading ? "Loading verified student records…" : directory ? `${directory.total} matching students` : "Directory unavailable"}</p>
        {directory && <><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{["Student", "Plan", "Payment", "Operations", "Dashboard", "Review"].map(h => <th key={h} scope="col" className="p-3">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{directory.students.map(s => <tr key={idOf(s)}><td className="p-3"><p className="font-semibold">{text(s.fullName)}</p><p className="break-all text-xs text-slate-500">{text(s.email)}</p></td><td className="p-3">{text(s.internshipPlan)}<p className="text-xs text-slate-500">{money(s.planAmount)}</p></td><td className="p-3">{eligibility(s).paymentVerified === true ? "Evidence recorded" : text(s.paymentStatus)}</td><td className="p-3">{text(s.studentOpsApprovalStatus)}</td><td className="p-3">{s.dashboardLoginActive === true ? "Active" : "Not active"}</td><td className="p-3"><button type="button" className={button} disabled={busy} onClick={() => { setSelected(idOf(s)); setConfirmation(null); }}>Review</button></td></tr>)}</tbody></table></div>{directory.students.length === 0 && <p className="py-10 text-center text-sm text-slate-500">No matching student records.</p>}<div className="mt-5 flex items-center justify-between gap-3"><button type="button" className={button} disabled={busy || page <= 1} onClick={() => navigate(page - 1)}>Previous</button><span className="text-xs text-slate-500">Page {directory.page} of {Math.max(1, directory.totalPages)}</span><button type="button" className={button} disabled={busy || page >= directory.totalPages} onClick={() => navigate(page + 1)}>Next</button></div></>}
      </section>
      <dialog ref={dialog} onCancel={event => { event.preventDefault(); close(); }} aria-labelledby="enrollment-title" className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-24px)] max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl backdrop:bg-slate-950/60">
        {student && directory && <><div className="flex items-start justify-between gap-3"><div><h2 id="enrollment-title" className="text-xl font-bold">{text(student.fullName)}</h2><p className="break-all text-sm text-slate-500">{text(student.email)}</p></div><button type="button" className={button} disabled={busy} onClick={close}>Close</button></div><dl className="my-5 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">{[["Application ID",text(student.applicationId)],["Permanent Intern ID",text(student.permanentInternId)],["Selected plan",text(student.internshipPlan)],["Expected amount",money(student.planAmount)],["Recorded payment",money(student.paymentAmount)],["Payment verified at",date(student.paymentVerifiedAt)],["Internship starts",date(student.internshipStartedAt)],["Internship ends",date(student.internshipEndsAt)]].map(([label,value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="break-words text-sm font-semibold">{value}</dd></div>)}</dl><h3 className="font-bold">Eligibility verification</h3>{[["Main Admin approval","mainAdminApproved"],["Assessment qualification","assessmentPassed"],["Internship approval","internshipApproved"],["Valid internship plan","validPlan"],["Recorded payment evidence","paymentVerified"],["Student Operations approval","operationsApproved"],["Dashboard access","dashboardLoginActive"]].map(([label,key]) => <Check key={key} label={label} value={eligibility(student)[key]} />)}<p className="mt-4 text-xs leading-5 text-slate-500">Payment evidence is preliminary. The server rechecks authoritative payment records before any enrollment mutation.</p><div className="mt-5 flex flex-wrap gap-2">{allowed(student,directory.permissions,"approve") && <button type="button" className={primary} disabled={busy} onClick={() => setConfirmation("approve")}>Approve enrollment</button>}{allowed(student,directory.permissions,"generate-credentials") && <button type="button" className={primary} disabled={busy} onClick={() => setConfirmation("generate-credentials")}>Generate dashboard credentials</button>}{!allowed(student,directory.permissions,"approve") && !allowed(student,directory.permissions,"generate-credentials") && <p className="text-sm text-slate-500">No enrollment action is currently authorized for this record.</p>}</div>{confirmation && <section className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4"><h3 className="font-semibold">Confirm {confirmation === "approve" ? "enrollment approval" : "credential generation"}</h3><p className="mt-2 text-sm">This request affects {text(student.email)}. The server will revalidate permissions and eligibility.</p><div className="mt-4 flex flex-wrap gap-2"><button type="button" className={primary} disabled={busy} onClick={() => void submit()}>{busy ? "Processing…" : "Confirm operation"}</button><button type="button" className={button} disabled={busy} onClick={() => setConfirmation(null)}>Cancel</button></div></section>}</>}
      </dialog>
    </main>
  );
}
