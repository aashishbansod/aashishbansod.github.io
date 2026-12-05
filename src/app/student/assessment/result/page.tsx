"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

type RecordValue = Record<string, unknown>;
type Result = {
  status: string;
  final: boolean;
  passed: boolean;
  score: number | null;
  percentage: number | null;
  declaredAt: string;
  deadline: string;
  remaining: number;
  receivedAt: number;
  selectionAllowed: boolean;
  checkoutAllowed: boolean;
  expired: boolean;
  paymentVerified: boolean;
  dashboardAllowed: boolean;
  nextStep: string;
};

function record(value: unknown): RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as RecordValue : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function timestamp(value: unknown): number {
  return Date.parse(text(value));
}

function normalize(payload: unknown): Result {
  const root = record(payload);
  const data = record(root.data);
  const assessment = record(data.assessment);
  const flow = record(data.planFlow);
  const eligibility = record(data.eligibility);
  const status = text(data.status ?? assessment.result ?? assessment.status ?? data.result).toLowerCase();
  if (root.success !== true || !status || typeof data.available !== "boolean") throw new Error("The result service returned an invalid response.");
  const final = data.available === true;
  const score = final ? number(assessment.totalScore ?? assessment.score ?? data.score) : null;
  const percentage = final ? number(assessment.percentage ?? data.percentage) : null;
  const passed = final && status === "passed" && assessment.passed === true;
  if (final && (!text(data.attemptId) || (status !== "passed" && status !== "failed") || score === null || !Number.isInteger(score) || score < 0 || score > 90 || number(assessment.totalMarks) !== 90 || number(assessment.passingMarks) !== 36 || passed !== (score >= 36) || assessment.passed !== passed || percentage === null || percentage < 0 || percentage > 100 || Math.abs(percentage - score / 90 * 100) > 0.1 || !Number.isFinite(timestamp(assessment.resultDeclaredAt)))) throw new Error("Your result requires administrative review.");
  const deadline = text(flow.selectionDeadlineAt);
  const serverTime = timestamp(data.serverTime);
  const end = timestamp(deadline);
  const supplied = number(flow.remainingSeconds);
  const remaining = Number.isFinite(serverTime) && Number.isFinite(end) && supplied !== null ? Math.max(0, Math.min(259200, supplied, Math.ceil((end - serverTime) / 1000))) : 0;
  const synchronized = passed && data.studentSyncPending === false;
  const expired = flow.selectionWindowExpired === true || eligibility.selectionWindowExpired === true;
  const open = synchronized && !expired && remaining > 0;
  const paymentVerified = synchronized && flow.paymentVerified === true;
  return { status, final, passed, score, percentage, declaredAt: text(assessment.resultDeclaredAt), deadline, remaining, receivedAt: performance.now(), selectionAllowed: open && flow.selectionAllowed === true && eligibility.internshipSelectionUnlocked === true, checkoutAllowed: open && flow.checkoutAllowed === true, expired, paymentVerified, dashboardAllowed: paymentVerified && flow.operationsApprovalStatus === "approved" && flow.dashboardAccessAllowed === true, nextStep: text(flow.nextStep) };
}

function formatTime(seconds: number): string {
  return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
}

function formatDate(value: string): string {
  return Number.isFinite(timestamp(value)) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "Unavailable";
}

const pollingStatuses = new Set(["pending", "submitted", "evaluating", "processing", "result-scheduled", "evaluation-pending", "awaiting-evaluation"]);
const primary = "inline-flex min-h-12 items-center justify-center rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700 disabled:opacity-50";
const secondary = "inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700 disabled:opacity-50";

export default function AssessmentResultPage() {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setUnauthorized(false);
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const url = new URL("/api/assessment/result", window.location.origin);
      const attemptId = new URLSearchParams(window.location.search).get("attemptId")?.trim();
      if (attemptId) url.searchParams.set("attemptId", attemptId);
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: { Accept: "application/json" } });
      if (active.current !== controller) return;
      if (!response.ok) {
        setUnauthorized(response.status === 401);
        throw new Error(response.status === 401 ? "Please sign in to view your result." : response.status === 403 ? "Your account cannot access this result." : response.status === 409 ? "Your result requires administrative review." : response.status === 404 ? "No assessment result was found." : "Unable to retrieve your result. Please try again.");
      }
      const next = normalize(await response.json());
      if (active.current !== controller) return;
      setResult(next);
      setRemaining(Math.floor(next.remaining));
    } catch {
      if (active.current !== controller) return;
      setResult(null);
      setRemaining(0);
      setError(controller.signal.aborted ? "The request timed out. Please try again." : "Unable to verify your result. Please refresh or contact support.");
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(timer);
      const controller = active.current;
      active.current = null;
      controller?.abort();
    };
  }, [load]);

  useEffect(() => {
    if (!result) return;
    const tick = () => setRemaining(Math.max(0, Math.floor(result.remaining - (performance.now() - result.receivedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [result]);

  useEffect(() => {
    if (!result) return;
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, pollingStatuses.has(result.status) ? 15000 : 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [result, load]);

  const canContinue = !busy && !error && !!result?.passed && remaining > 0 && (result.selectionAllowed || result.checkoutAllowed);
  const pending = !!result && pollingStatuses.has(result.status);
  const heading = result?.final ? result.passed ? "Assessment passed" : "Assessment not passed" : pending ? "Result pending" : "Result unavailable";
  const description = result?.final ? result.passed ? "You have met the assessment passing criteria." : "You have not met the required passing score." : pending ? "Your final result is not available yet." : "No final assessment result is available for this attempt.";

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:px-6 sm:py-14">
      <div className="mx-auto max-w-2xl">
        <header className="mb-6 flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-700 font-bold text-white">CN</span>
          <div><p className="text-sm font-bold">CyberNet Careers</p><p className="text-xs text-slate-500">Technical Assessment</p></div>
        </header>
        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm" aria-busy={busy}>
          {!result ? <div className="p-10 text-center" role={error ? "alert" : "status"}>
            {busy && <div className="mx-auto mb-5 h-10 w-10 animate-spin rounded-full border-4 border-blue-100 border-t-blue-700 motion-reduce:animate-none" />}
            <h1 className="text-2xl font-bold">{busy ? "Checking your result" : "Result unavailable"}</h1>
            {error && <p className="mt-3 text-sm text-slate-600">{error}</p>}
            {!busy && <div className="mt-6 flex justify-center gap-3"><button className={primary} onClick={() => void load()}>Try again</button>{unauthorized && <Link href="/login" className={secondary}>Sign in</Link>}</div>}
          </div> : <>
            <div className="bg-gradient-to-br from-blue-800 to-indigo-700 px-6 py-10 text-center text-white sm:px-10">
              <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full bg-white/15 text-3xl" aria-hidden="true">{result.final ? result.passed ? "✓" : "×" : "…"}</div>
              <h1 className="text-3xl font-bold tracking-tight">{heading}</h1>
              <p className="mt-2 text-sm text-blue-100">{description}</p>
            </div>
            <div className="space-y-6 p-6 sm:p-8">
              {result.final && <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-slate-50 p-5"><p className="text-xs font-semibold text-slate-500">Final score</p><p className="mt-2 text-3xl font-bold tabular-nums">{result.score}<span className="text-lg text-slate-400"> / 90</span></p></div>
                  <div className="rounded-2xl bg-slate-50 p-5"><p className="text-xs font-semibold text-slate-500">Percentage</p><p className="mt-2 text-3xl font-bold tabular-nums">{result.percentage?.toFixed(2)}%</p></div>
                </div>
                <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500"><span>Passing marks: 36 / 90</span><span>Declared: {formatDate(result.declaredAt)}</span></div>
              </>}
              {result.passed && <div className="rounded-2xl border border-slate-200 p-5">
                <h2 className="font-semibold">Internship eligibility</h2>
                {result.paymentVerified ? <p className="mt-2 text-sm text-slate-600">{result.dashboardAllowed ? "Your student dashboard is available." : result.nextStep === "administrative-review" ? "Your application requires administrative review." : "Payment verified. Awaiting final activation."}</p> : result.expired || ((result.selectionAllowed || result.checkoutAllowed) && remaining === 0) ? <p className="mt-2 text-sm text-amber-800">Your selection window has expired. Contact support for assistance.</p> : result.selectionAllowed || result.checkoutAllowed ? <><p className="mt-2 text-sm text-slate-600">{result.checkoutAllowed ? "Complete your internship enrollment before the deadline." : "Select your internship within the available window."}</p><p className="mt-4 text-3xl font-bold tabular-nums text-blue-700" aria-label="Remaining selection time">{formatTime(remaining)}</p><p className="mt-1 text-xs text-slate-500">Deadline: {formatDate(result.deadline)}</p></> : <p className="mt-2 text-sm text-slate-600">Internship access is awaiting server confirmation. Contact support if this persists.</p>}
              </div>}
              {pending && <p className="text-sm text-slate-600" role="status">This page automatically checks for your final result.</p>}
              <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
                <button type="button" className={secondary} disabled={busy} onClick={() => void load()}>{busy ? "Checking…" : "Refresh result"}</button>
                {canContinue && <Link href="/student/internships" prefetch={false} className={primary}>{result.checkoutAllowed ? "Continue enrollment" : "Continue to internship selection"}</Link>}
                {!busy && result.dashboardAllowed && <Link href="/student/dashboard" prefetch={false} className={primary}>Open student dashboard</Link>}
                {!busy && ["in-progress", "coding-in-progress", "not-started"].includes(result.status) && <Link href="/student/assessment" className={primary}>Return to assessment</Link>}
              </div>
            </div>
          </>}
        </section>
      </div>
    </main>
  );
}
