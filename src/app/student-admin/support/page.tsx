"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

const guides = [
  { category: "Admissions", title: "Paid application awaiting approval", detail: "Check the verified payment and official assessment evidence in Applications. Approve admission only after the required checks. Do not ask the applicant to pay again while reconciliation is pending.", href: "/student-admin/applications" },
  { category: "Accounts", title: "Student cannot sign in", detail: "Check the approved internship record and permanent student ID. Use the authorized credential recovery workflow. Never request a student's password or OTP.", href: "/student-admin/students" },
  { category: "Payments", title: "Payment verification pending", detail: "Check the existing payment reference and reconciliation status before requesting any further payment. Escalate unresolved gateway discrepancies to Main Admin.", href: "/student-admin/payments" },
  { category: "Training", title: "Daily task is unavailable", detail: "Check the student's official internship start date, enrolled domain and the published task for the relevant day.", href: "/student-admin/tasks" },
  { category: "Training", title: "Coding submission awaiting review", detail: "Review the submitted source in the coding dashboard. Approve or reject using the authorized review workflow and provide a reason for rejection.", href: "/student-admin/coding" },
  { category: "Training", title: "Weekly assessment or answer key unavailable", detail: "Check the published domain assessment, scheduled unlock and submission review status. Release the answer key through the assessment workflow.", href: "/student-admin/assessments" },
  { category: "Training", title: "Project document or ZIP submission issue", detail: "Check the published project, assigned domain and submission record. Review uploaded archives without executing untrusted code.", href: "/student-admin/projects" },
  { category: "Training", title: "Interview practice questions unavailable", detail: "Check that interview questions are published for the student's enrolled domain and appropriate category.", href: "/student-admin/placement" },
  { category: "Certificates", title: "Certificate not available", detail: "Check official completion requirements and certificate eligibility before issuing or escalating a certificate.", href: "/student-admin/certificates" },
  { category: "Accounts", title: "Student Admin access or permissions", detail: "Check your account settings. Only Main Admin can resolve approval or permission restrictions; this page does not override them.", href: "/student-admin/settings" },
] as const;

const categories = ["All", "Admissions", "Accounts", "Payments", "Training", "Certificates"] as const;
type Category = (typeof categories)[number];

export default function SupportPage() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("All");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [reference, setReference] = useState("");
  const [description, setDescription] = useState("");
  const [feedback, setFeedback] = useState("");
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return guides.filter(item => (category === "All" || item.category === category) && `${item.title} ${item.detail} ${item.category}`.toLowerCase().includes(term));
  }, [query, category]);
  const draft = `Subject: ${subject.trim()}\nReference: ${reference.trim() || "Not provided"}\n\n${description.trim()}`;
  const ready = subject.trim().length >= 5 && description.trim().length >= 15;

  async function copyDraft() {
    if (!ready) return;
    try {
      await navigator.clipboard.writeText(draft);
      setFeedback("Draft copied. Share it through your authorized support channel.");
    } catch {
      setFeedback("Clipboard unavailable. Select and copy the draft manually.");
    }
  }

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      <header className="rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-950 to-blue-700 p-6 text-white sm:p-9">
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">CyberNet Technology · Student Operations</p>
        <h1 className="mt-3 text-3xl font-bold">Help &amp; Support</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-blue-100">Resolve internship operational issues, locate the appropriate workspace and prepare an escalation for Main Admin.</p>
      </header>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900">
        <h2 className="text-lg font-semibold">Support knowledge base</h2>
        <label htmlFor="support-search" className="mt-4 block text-sm font-medium">Search guidance</label>
        <input id="support-search" type="search" value={query} maxLength={160} onChange={event => setQuery(event.target.value)} placeholder="Search payments, tasks, login..." className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 focus:outline-blue-600" />
        <div className="my-4 flex flex-wrap gap-2" aria-label="Support categories">
          {categories.map(item => <button key={item} type="button" aria-pressed={category === item} onClick={() => { setCategory(item); setExpanded(null); }} className={`rounded-full px-4 py-2 text-sm font-medium ${category === item ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-blue-50"}`}>{item}</button>)}
        </div>
        <p className="mb-3 text-sm text-slate-500" aria-live="polite">{filtered.length} help articles</p>
        <div className="space-y-3">
          {filtered.map(item => <article key={item.title} className="rounded-xl border border-slate-200">
            <button type="button" aria-expanded={expanded === item.title} onClick={() => setExpanded(expanded === item.title ? null : item.title)} className="flex w-full items-center justify-between gap-4 p-4 text-left font-medium hover:bg-slate-50"><span>{item.title}</span><span aria-hidden="true">{expanded === item.title ? "−" : "+"}</span></button>
            {expanded === item.title && <div className="space-y-3 border-t border-slate-100 p-4"><p className="text-sm leading-6 text-slate-600">{item.detail}</p><Link prefetch={false} href={item.href} className="inline-block rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100">Open relevant workspace</Link></div>}
          </article>)}
          {!filtered.length && <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-600">No matching articles. Try another search or category.</p>}
        </div>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900">
        <h2 className="text-lg font-semibold">Prepare Main Admin escalation</h2>
        <p className="mt-2 text-sm text-slate-600">Create a local support draft. This does not create a ticket or send a message automatically. Do not include passwords, OTPs, payment card details or confidential documents.</p>
        <form className="mt-5 space-y-4" onSubmit={event => { event.preventDefault(); void copyDraft(); }} onChange={() => setFeedback("")}>
          <label className="block text-sm font-medium">Issue subject<input required minLength={5} maxLength={120} value={subject} onChange={event => setSubject(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-300 p-3" /></label>
          <label className="block text-sm font-medium">Internal reference (optional)<input maxLength={100} value={reference} onChange={event => setReference(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-300 p-3" /></label>
          <label className="block text-sm font-medium">Issue description<textarea required minLength={15} maxLength={2000} rows={5} value={description} onChange={event => setDescription(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-300 p-3" /></label>
          <div className="flex flex-wrap gap-3"><button type="submit" disabled={!ready} className="rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">Copy escalation draft</button><button type="button" onClick={() => { setSubject(""); setReference(""); setDescription(""); setFeedback(""); }} className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-medium">Clear</button></div>
          {feedback && <p role="status" className="text-sm text-blue-800">{feedback}</p>}
          {ready && <textarea aria-label="Escalation draft preview" readOnly rows={5} value={draft} className="w-full rounded-xl bg-slate-50 p-3 text-sm" />}
        </form>
      </section>
    </main>
  );
}
