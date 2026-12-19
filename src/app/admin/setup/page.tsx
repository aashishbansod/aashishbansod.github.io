"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

type RecordValue = Record<string, unknown>;
type Plan = { code: string; name: string; durationMonths: number; amount: number; selected: number; verifiedPaid: number; operationsPending: number; dashboardActive: number };
type Snapshot = { role: string; generatedAt: string; version: string; connected: boolean; metrics: { name: string; collections: number; objects: number; bytes: number } | null; stats: Record<string, number>; flow: Record<string, number>; plans: Plan[] };
const modules = [["students", "Students", "/admin/students"], ["applications", "Applications", "/admin/applications"], ["assessments", "Assessments", "/admin/assessments"], ["internships", "Internships", "/admin/internships"], ["payments", "Payments", "/admin/payments"], ["certificates", "Certificates", "/admin/certificates"]] as const;
const stages = [["selectionOpen", "Selection open"], ["selectionExpired", "Selection expired"], ["paymentPending", "Payment pending"], ["verifiedPaid", "Recorded verified payments"], ["operationsPending", "Operations review"], ["dashboardActive", "Dashboard active"], ["completed", "Completed"], ["paidWithoutVerifiedPlan", "Payment evidence review"]] as const;
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("en-IN");
function record(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid dashboard response.");
  return value as RecordValue;
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid dashboard metrics.");
  return value;
}
function string(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Invalid dashboard metadata.");
  return value;
}
function parse(value: unknown): Snapshot {
  const root = record(value), meta = record(root.meta), db = record(root.database), stats = record(root.stats), flow = record(root.planFlow);
  if (root.success !== true || meta.authenticated !== true || typeof db.connected !== "boolean" || flow.currency !== "INR") throw new Error("Dashboard authentication or configuration could not be confirmed.");
  const generatedAt = string(meta.generatedAt);
  if (!Number.isFinite(Date.parse(generatedAt))) throw new Error("Invalid snapshot timestamp.");
  if (!Array.isArray(flow.plans) || flow.plans.length !== 3) throw new Error("Internship plan configuration is incomplete.");
  const expected = new Map([[1, 499], [3, 999], [6, 1699]]);
  const seen = new Set<number>();
  const codes = new Set<string>();
  const plans = flow.plans.map((value: unknown): Plan => {
    const p = record(value), durationMonths = count(p.durationMonths), amount = count(p.amount), code = string(p.code);
    if (seen.has(durationMonths) || codes.has(code) || expected.get(durationMonths) !== amount || p.durationDays !== durationMonths * 30 || p.amountInPaise !== amount * 100) throw new Error("Internship plan policy mismatch.");
    seen.add(durationMonths); codes.add(code);
    return { code, name: string(p.name), durationMonths, amount, selected: count(p.selected), verifiedPaid: count(p.verifiedPaid), operationsPending: count(p.operationsPending), dashboardActive: count(p.dashboardActive) };
  }).sort((a, b) => a.durationMonths - b.durationMonths);
  return { role: string(meta.role), generatedAt, version: string(meta.version), connected: db.connected, metrics: db.connected && db.metricsAvailable === true && meta.role === "Super Admin" ? { name: string(db.databaseName), collections: count(db.collections), objects: count(db.objects), bytes: count(db.totalSizeBytes) } : null, stats: Object.fromEntries(modules.map(([key]) => [key, count(stats[key])])), flow: Object.fromEntries(stages.map(([key]) => [key, count(flow[key])])), plans };
}
const panel = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
export default function AdminSetupPage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const request = useRef<AbortController | null>(null);
  const blocked = useRef(false);
  const load = useCallback(async () => {
    if (request.current || blocked.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError("");
    const timer = window.setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch("/api/admin/dashboard", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" }, signal: controller.signal });
      if (request.current !== controller) return;
      if (response.status === 401 || response.status === 403) {
        blocked.current = true; setDenied(true); setSnapshot(null); setError("Your admin session is unavailable or access is restricted."); return;
      }
      if (!response.ok) throw new Error("Dashboard check failed. Please retry.");
      const data = parse(await response.json());
      if (request.current === controller) setSnapshot(data);
    } catch (cause) {
      if (request.current === controller) { setSnapshot(null); setError(controller.signal.aborted ? "The setup check timed out." : cause instanceof Error ? cause.message : "Setup check failed."); }
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }, []);
  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); const current = request.current; request.current = null; current?.abort(); };
  }, [load]);
  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4 rounded-3xl bg-slate-950 p-7 text-white">
          <div><p className="text-xs font-semibold uppercase tracking-widest text-sky-300">Main Admin / Control center</p><h1 className="mt-3 text-3xl font-bold">System setup</h1><p className="mt-2 text-sm text-slate-300">Authenticated environment diagnostics and internship lifecycle monitoring.</p></div>
          <button type="button" disabled={busy || denied} onClick={() => void load()} className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold hover:bg-blue-500 disabled:opacity-50">{busy ? "Checking…" : "Run setup check"}</button>
        </header>
        <div role="status" aria-live="polite" className="text-sm text-slate-600">{busy ? "Refreshing authenticated snapshot…" : snapshot ? `Last checked: ${new Date(snapshot.generatedAt).toLocaleString("en-IN")}` : "No verified snapshot available."}</div>
        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error} {denied && <Link className="font-semibold underline" href="/admin/login">Return to admin login</Link>}</div>}
        {snapshot && !denied && <>
          <section className="grid gap-4 sm:grid-cols-3">
            <div className={panel}><p className="text-sm text-slate-500">Authentication</p><p className="mt-2 text-xl font-bold text-emerald-700">Verified</p><p className="mt-1 text-sm">{snapshot.role}</p></div>
            <div className={panel}><p className="text-sm text-slate-500">Database status</p><p className="mt-2 text-xl font-bold">{snapshot.connected ? "Reported connected" : "Unavailable"}</p><p className="mt-1 text-xs text-slate-500">Dashboard API evidence</p></div>
            <div className={panel}><p className="text-sm text-slate-500">API version</p><p className="mt-2 break-all text-xl font-bold">{snapshot.version}</p><p className="mt-1 text-xs text-slate-500">Read-only diagnostics</p></div>
          </section>
          <section className={panel}><h2 className="text-lg font-bold">Internship plan configuration</h2><p className="mt-1 text-sm text-slate-500">Validated against the current server plan catalog.</p><div className="mt-4 grid gap-4 md:grid-cols-3">{snapshot.plans.map(plan => <article key={plan.code} className="rounded-xl border border-slate-200 p-5"><h3 className="font-semibold">{plan.name}</h3><p className="mt-2 text-3xl font-bold">{money.format(plan.amount)}</p><p className="mt-1 text-sm text-slate-500">{plan.durationMonths} months</p><dl className="mt-4 space-y-2 text-sm">{[["Selected", plan.selected], ["Recorded verified", plan.verifiedPaid], ["Operations review", plan.operationsPending], ["Dashboard active", plan.dashboardActive]].map(([label, value]) => <div key={label} className="flex justify-between gap-2"><dt>{label}</dt><dd className="font-semibold">{value}</dd></div>)}</dl></article>)}</div></section>
          <section className={panel}><h2 className="text-lg font-bold">Student journey</h2><p className="mt-2 text-sm text-slate-600">Application → Main Admin approval → Assessment → Plan selection → Verified payment → Student Operations approval → Dashboard activation.</p><p className="mt-2 text-xs text-slate-500">Expected policy: 90 MCQs, 30 per difficulty, 90 minutes, 36 passing marks, coding disabled and 72 hours for plan selection. Assessment enforcement is not tested by this endpoint.</p><div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{stages.map(([key, label]) => <div key={key} className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-600">{label}</p><p className={`mt-2 text-2xl font-bold ${key === "paidWithoutVerifiedPlan" && snapshot.flow[key] > 0 ? "text-amber-700" : ""}`}>{number.format(snapshot.flow[key])}</p></div>)}</div><p className="mt-4 text-xs text-slate-500">Lifecycle counts are reported by the dashboard aggregation and do not independently verify Razorpay transactions.</p></section>
          <section className={panel}><h2 className="text-lg font-bold">Module data availability</h2><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{modules.map(([key, label, href]) => <Link key={key} href={href} className="rounded-xl border border-slate-200 p-4 hover:border-blue-400"><p className="text-sm font-semibold">{label}</p><p className="mt-2 text-2xl font-bold">{number.format(snapshot.stats[key])}</p><p className="mt-1 text-xs text-slate-500">Reported records · Open module</p></Link>)}</div></section>
          <section className={panel}><h2 className="text-lg font-bold">Database metrics</h2>{snapshot.metrics ? <dl className="mt-4 grid gap-4 sm:grid-cols-4">{[["Database", snapshot.metrics.name], ["Collections", number.format(snapshot.metrics.collections)], ["Objects", number.format(snapshot.metrics.objects)], ["Reported size", `${(snapshot.metrics.bytes / 1048576).toFixed(2)} MiB`]].map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 break-all font-semibold">{value}</dd></div>)}</dl> : <p className="mt-3 text-sm text-slate-500">Detailed metrics are restricted or unavailable.</p>}</section>
          <section className={panel}><h2 className="text-lg font-bold">Production verification checklist</h2><div className="mt-4 divide-y divide-slate-100">{["Razorpay checkout and signed webhook delivery", "Email and credential delivery", "Assessment timing and submission", "Student Operations approval and dashboard activation", "Certificate generation and verification", "Camera monitoring and live signaling", "Database indexes and transaction support", "Settings and maintenance enforcement"].map(label => <div key={label} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span>{label}</span><span className="font-medium text-amber-700">Not tested by dashboard API</span></div>)}</div><Link href="/admin/settings" className="mt-4 inline-block text-sm font-semibold text-blue-700 hover:underline">Open admin settings</Link></section>
        </>}
        <footer className="text-xs text-slate-500">Automatic refresh every 30 seconds while visible. No configuration changes are performed by this page.</footer>
      </div>
    </main>
  );
}
