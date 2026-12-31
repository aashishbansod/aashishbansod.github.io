"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Check, CalendarDays } from "lucide-react";
import { EnrollmentCard, EnrollmentSkeleton } from "../Enrollment";

type Plan = { internshipId: string; planCode: string; days: number; price: number };
type Summary = {
  student: { dateOfBirthRecorded: boolean };
  internship: { internshipId: string | null; internshipPlanCode: string };
  eligibility: {
    applicationDomain: string; eligible: boolean; domainVerified: boolean; mainAdminApproved: boolean;
    assessmentPassed: boolean; requiresRefresh: boolean; reconciliationRequired: boolean;
    canContinuePayment: boolean; selectionWindowExpired: boolean;
  };
  availablePlans: Plan[];
};
const matches = (data: Summary, plan: Plan) => data.internship.internshipId === plan.internshipId &&
  data.internship.internshipPlanCode === plan.planCode;

export default function InternshipsPage() {
  const router = useRouter();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [choice, setChoice] = useState("");
  const [dob, setDob] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const active = useRef<AbortController | null>(null);
  const form = "enrollment-plan";

  const load = useCallback(async (recover?: Plan) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    try {
      setError("");
      const response = await fetch("/api/student/internships?include=plans", {
        cache: "no-store", credentials: "same-origin", redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      if (response.status === 401) { router.replace("/login?next=/student/internships"); return; }
      const payload = await response.json();
      if (controller.signal.aborted) return;
      const data: Summary = payload.data;
      if (!response.ok || payload.success !== true || !Array.isArray(data?.availablePlans)) throw new Error();
      const access = data.eligibility;
      if (!access.mainAdminApproved || !access.assessmentPassed || !access.domainVerified ||
          access.requiresRefresh || access.reconciliationRequired || access.selectionWindowExpired) throw new Error();
      if (access.canContinuePayment && (!access.eligible || (recover && matches(data, recover)))) {
        router.replace("/student/payment");
        return;
      }
      if (!access.eligible) throw new Error();
      const options = data.availablePlans.sort((a, b) => a.days - b.days);
      const saved = options.find(plan => matches(data, plan));
      setChoice(current => options.some(plan => plan.internshipId === current) ? current :
        saved?.internshipId ?? (options.length === 1 ? options[0].internshipId : ""));
      setSummary(data);
      if (recover) setError("Your selection was not confirmed. Review the plan and try again.");
    } catch {
      if (!controller.signal.aborted) {
        setSummary(null);
        setError("We could not confirm enrollment access. Try again or contact support if this continues.");
      }
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && !pending.current) { setSummary(null); void load(); }
    };
    window.addEventListener("pageshow", restore);
    return () => { clearTimeout(timer); active.current?.abort(); window.removeEventListener("pageshow", restore); };
  }, [load]);

  if (!summary) return error ? <main className="mx-auto max-w-lg p-8">
    <p role="alert">{error}</p><button className="mt-5 font-bold text-blue-700" onClick={() => void load()}>Try again</button>
  </main> : <EnrollmentSkeleton/>;

  const options = summary.availablePlans;
  const plan = options.find(item => item.internshipId === choice);
  const recorded = summary.student.dateOfBirthRecorded;
  async function submit() {
    if (pending.current || !plan || !summary) return;
    if (matches(summary, plan) && summary.eligibility.canContinuePayment) {
      router.replace("/student/payment"); return;
    }
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/student/internships/select", {
        method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ internshipId: plan.internshipId, planCode: plan.planCode, ...(!recorded && { dateOfBirth: dob }) }),
      });
      if (response.status === 401) { router.replace("/login?next=/student/internships"); return; }
      const payload = await response.json();
      if (response.status >= 500 || response.status === 408) throw new Error();
      if (!response.ok || payload.success !== true) {
        if (response.ok) throw new Error();
        if (response.status === 409) await load();
        setError(payload.message || "This plan could not be saved. Please try again.");
        return;
      }
      const saved = payload.data;
      if (saved?.internshipId !== plan.internshipId || saved.planCode !== plan.planCode ||
          saved.paymentVerified !== false || !saved.pricingAuthoritative || !saved.mainAdminApproved ||
          !saved.assessmentPassed || saved.amount !== plan.price || saved.amountInPaise !== plan.price * 100 ||
          saved.currency !== "INR") throw new Error();
      router.replace("/student/payment");
    } catch {
      await load(plan);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <EnrollmentCard domain={summary.eligibility.applicationDomain} summary={<>
    <div className="flex justify-between text-sm text-slate-600"><span>Program duration</span><strong>{plan ? plan.days + " days" : "Choose a plan"}</strong></div>
    <div className="my-5 flex items-center justify-between border-t border-slate-200 pt-5 font-semibold">Program fee <strong className="text-3xl">{plan ? "₹" + plan.price : "—"}</strong></div>
    {error && <p role="alert" className="mb-4 text-sm text-red-700">{error}</p>}
    <button form={form} type="submit" disabled={!plan || saving || (!recorded && !dob)}
      className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-3 py-4 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500">
      {saving ? "Saving selection…" : "Confirm and continue to payment"}<ArrowRight size={17}/>
    </button>
  </>}>
    <form id={form} onSubmit={event => { event.preventDefault(); void submit(); }}>
      <fieldset disabled={saving} className="space-y-3">
        <legend className="mb-4 font-semibold">Program duration</legend>
        {!options.length && <p className="text-sm">No plans are open for this domain right now. <Link href="/contact" className="text-blue-700 underline">Contact support</Link></p>}
        {options.map(item => <label key={item.internshipId} className="group flex cursor-pointer items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-blue-400 hover:shadow-sm has-[:checked]:border-blue-700 has-[:checked]:bg-blue-50 has-[:checked]:shadow-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-300">
          <input type="radio" name="plan" required checked={choice === item.internshipId} onChange={() => { setChoice(item.internshipId); setError(""); }} className="size-5 accent-blue-700"/>
          <span className="grow font-semibold">{item.days / 30} {item.days === 30 ? "month" : "months"}<span className="block text-sm font-normal text-slate-600">{item.days} days</span></span>
          <span className="flex flex-col items-end gap-1"><strong className="text-lg">₹{item.price}</strong>{choice === item.internshipId && <span className="text-[10px] font-bold uppercase tracking-wide text-blue-700">Selected</span>}</span>
        </label>)}
        {recorded ? <p className="flex items-center gap-2 pt-3 text-sm text-slate-600"><Check size={17}/>Date of birth on file</p> : options.length > 0 &&
          <label className="block pt-3 text-sm font-semibold"><span className="flex items-center gap-2"><CalendarDays size={17}/> Date of birth</span>
            <input className="mt-2 block min-h-12 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-base font-normal" type="date" autoComplete="bday" value={dob} required onChange={event => setDob(event.target.value)}/>
          </label>}
      </fieldset>
    </form>
  </EnrollmentCard>;
}
