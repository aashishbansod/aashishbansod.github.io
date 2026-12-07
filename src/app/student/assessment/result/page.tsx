"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

type Plan = { code: string; name: string; price: number };
type Result = { status: string; score: number | null; percentage: number | null; passed: boolean; deadline: number; allowed: boolean; expired: boolean; nextStep: string; plans: Plan[] };
const pending = new Set(["pending", "submitted", "evaluating", "evaluation-pending", "pending-evaluation", "processing"]);
const primary = "inline-flex items-center justify-center rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-50";
const secondary = "inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-5 py-3 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function text(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }
function numeric(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) ? value : null; }
function normalize(payload: unknown): Result {
  const root = record(payload), data = record(root.data), result = record(data.result), attempt = record(data.attempt);
  if (root.success !== true || !root.data || typeof root.data !== "object") throw new Error("Invalid assessment response.");
  const status = text(result.status || attempt.status) || "not-started";
  const final = status === "passed" || status === "failed";
  const score = final ? numeric(result.score) : null;
  const percentage = final ? numeric(result.percentage) : null;
  const passed = final && status === "passed";
  if (final && (score === null || !Number.isInteger(score) || score < 0 || score > 90 || percentage === null || percentage < 0 || percentage > 100 || Math.abs(percentage - score / 90 * 100) > 0.1 || result.passed !== passed || passed !== (score >= 36))) throw new Error("Your result requires administrative review.");
  const flow = record(data.internship ?? result.internship);
  const deadline = Date.parse(text(flow.selectionDeadlineAt));
  const plans: Plan[] = [];
  if (Array.isArray(flow.plans)) for (const item of flow.plans) {
    const p = record(item), code = text(p.planCode), name = text(p.duration), price = numeric(p.price);
    if (["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"].includes(code) && name && price !== null && Number.isSafeInteger(price) && price > 0 && p.currency === "INR" && !plans.some(plan => plan.code === code)) plans.push({ code, name, price });
  }
  return { status, score, percentage, passed, deadline, allowed: passed && flow.selectionAllowed === true && flow.eligible === true && flow.selectionWindowExpired === false && Number.isFinite(deadline), expired: flow.selectionWindowExpired === true, nextStep: text(flow.nextStep), plans };
}
function countdown(seconds: number) { return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, "0")).join(":"); }
export default function AssessmentResultPage() {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);
  const [now, setNow] = useState(0);
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (active.current) return;
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setError(""); setUnauthorized(false);
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch("/api/student/assessment?scope=selection", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: { Accept: "application/json" } });
      if (active.current !== controller) return;
      if (!response.ok) { setUnauthorized(response.status === 401); throw new Error(response.status === 401 ? "Sign in to view your result." : response.status === 403 ? "Your account is not authorized to access this result." : response.status === 409 ? "Your assessment requires administrative review." : "Unable to retrieve your result. Please try again."); }
      const next = normalize(await response.json());
      if (active.current === controller) { setNow(Date.now()); setResult(next); }
    } catch (cause) {
      if (active.current === controller) { setResult(null); setError(controller.signal.aborted ? "Request timed out. Please try again." : cause instanceof Error ? cause.message : "Unable to verify your result."); }
    } finally { window.clearTimeout(timeout); if (active.current === controller) { active.current = null; setBusy(false); } }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => { window.clearTimeout(timer); const controller = active.current; active.current = null; controller?.abort(); }; }, [load]);
  const shouldPoll = !!result && (pending.has(result.status) || result.nextStep === "result-sync-pending");
  useEffect(() => { if (!shouldPoll) return; const refresh = () => { if (document.visibilityState === "visible") void load(); }; const timer = window.setInterval(refresh, 15000); document.addEventListener("visibilitychange", refresh); return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); }; }, [shouldPoll, load]);
  useEffect(() => { if (!result?.allowed) return; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, [result?.allowed]);
  const seconds = result && Number.isFinite(result.deadline) ? Math.max(0, Math.ceil((result.deadline - now) / 1000)) : 0;
  const canSelect = !!result?.allowed && !result.expired && seconds > 0 && !busy;
  const final = result?.status === "passed" || result?.status === "failed";
  const heading = final ? result?.passed ? "Assessment passed" : "Assessment not passed" : shouldPoll ? "Result pending" : "Result unavailable";
  return <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900 sm:px-6">
    <div className="mx-auto max-w-3xl">
      <header className="mb-6 flex items-center gap-3"><span className="grid h-12 w-12 place-items-center rounded-xl bg-blue-700 font-bold text-white">CN</span><div><p className="font-bold">CyberNet Careers</p><p className="text-sm text-slate-500">Selection assessment · Official result</p></div></header>
      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm" aria-busy={busy}>
        {!result ? <div className="p-10 text-center" role={error ? "alert" : "status"}><h1 className="text-2xl font-bold">{busy ? "Checking your result…" : "Result unavailable"}</h1><p className="mt-3 text-sm text-slate-600">{error}</p><div className="mt-6 flex flex-wrap justify-center gap-3"><button className={primary} disabled={busy} onClick={() => void load()}>Try again</button>{unauthorized && <Link href="/login" className={secondary}>Sign in</Link>}</div></div> : <>
          <div className="bg-gradient-to-br from-blue-800 to-indigo-700 p-10 text-center text-white"><span aria-hidden="true" className="text-4xl">{final ? result.passed ? "✓" : "×" : "…"}</span><h1 className="mt-4 text-3xl font-bold">{heading}</h1><p className="mt-2 text-blue-100">{final ? result.passed ? "You have met the selection assessment passing criteria." : "The required passing score was not achieved." : "A final result is not currently available."}</p></div>
          <div className="space-y-6 p-6 sm:p-8">
            {final && <><div className="grid grid-cols-2 gap-4"><div className="rounded-2xl bg-slate-50 p-5"><p className="text-sm text-slate-500">Final score</p><p className="mt-2 text-3xl font-bold">{result.score}<span className="text-lg text-slate-400"> / 90</span></p></div><div className="rounded-2xl bg-slate-50 p-5"><p className="text-sm text-slate-500">Percentage</p><p className="mt-2 text-3xl font-bold">{result.percentage?.toFixed(2)}%</p></div></div><p className="text-sm text-slate-500">Passing criteria: 36 / 90 marks (40%)</p></>}
            {result.passed && result.allowed && seconds > 0 && !result.expired && <section className="rounded-2xl border border-blue-200 p-5"><h2 className="text-xl font-bold">Choose your internship plan</h2><p className="mt-2 text-sm text-slate-600">Selection window remaining</p><p className="mt-1 text-2xl font-bold tabular-nums">{countdown(seconds)}</p><p className="mt-2 text-xs text-slate-500">Deadline: {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(result.deadline)} IST</p><div className="mt-5 grid gap-3 sm:grid-cols-3">{result.plans.map(plan => <div key={plan.code} className="rounded-xl border border-slate-200 p-4"><p className="text-sm font-medium">{plan.name}</p><p className="mt-2 text-xl font-bold">{new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(plan.price)}</p></div>)}</div><p className="mt-4 text-sm text-slate-600">Plan selection, payment verification and operations approval are completed through the internship portal.</p></section>}
            {result.passed && (result.expired || (result.allowed && seconds === 0)) && <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">The selection window has closed. Contact support if you need assistance.</p>}
            {shouldPoll && <p role="status" className="text-sm text-slate-600">Your result or eligibility is being synchronized. This page checks automatically.</p>}
            {result.passed && !result.allowed && !result.expired && !["payment-required", "operations-approval"].includes(result.nextStep) && !shouldPoll && <p className="text-sm text-slate-600">Internship selection is not currently authorized. Refresh or contact support.</p>}
            <div className="flex flex-wrap gap-3"><button className={secondary} disabled={busy} onClick={() => void load()}>{busy ? "Checking…" : "Refresh result"}</button>{canSelect && <Link href="/student/internships" prefetch={false} className={primary}>Select internship plan</Link>}{!busy && result.passed && ["payment-required", "operations-approval"].includes(result.nextStep) && <Link href="/student/internships" prefetch={false} className={primary}>{result.nextStep === "payment-required" ? "Continue to payment" : "View internship status"}</Link>}{!busy && ["in-progress", "coding-in-progress", "not-started"].includes(result.status) && <Link href="/student/assessment" className={primary}>Return to assessment</Link>}</div>
          </div></>}
      </section>
    </div>
  </main>;
}
