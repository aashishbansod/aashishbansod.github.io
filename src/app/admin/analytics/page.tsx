"use client";

import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  BriefcaseBusiness,
  CircleDollarSign,
  ClipboardCheck,
  Database,
  FileCheck2,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ElementType,
} from "react";

type MainStats = {
  students: number;
  applications: number;
  assessments: number;
  internships: number;
  pendingApplications: number;
  assessmentPending: number;
  payments: number;
  paymentPending: number;
  paymentPaid: number;
  paymentFailed: number;
  paymentApprovalPending: number;
  activeStudents: number;
  expiredStudents: number;
  recentlyActiveStudents: number;
  expiringWithin3Days: number;
  certificates: number;
  revenue: number;
  activeInternships: number;
  approvedApplications: number;
  rejectedApplications: number;
  passedAssessments: number;
  failedAssessments: number;
};

type Tone = "blue" | "indigo" | "violet" | "green" | "amber" | "red";
type MetricProps = { label: string; value: string; detail: string; icon: ElementType; tone?: Tone };
const MAIN_KEYS = ["students", "applications", "assessments", "internships", "pendingApplications", "assessmentPending", "payments", "paymentPending", "paymentPaid", "paymentFailed", "paymentApprovalPending", "activeStudents", "expiredStudents", "recentlyActiveStudents", "expiringWithin3Days", "certificates", "revenue", "activeInternships", "approvedApplications", "rejectedApplications", "passedAssessments", "failedAssessments"] as const;
const FLOW_KEYS = ["students", "selected", "selectionOpen", "selectionExpired", "paymentPending", "paid", "verifiedPaid", "operationsPending", "dashboardActive", "completed", "unselected", "paidWithoutVerifiedPlan"] as const;
const PLAN_KEYS = ["selected", "paymentPending", "paid", "verifiedPaid", "operationsPending", "dashboardActive", "completed"] as const;
type Flow = Record<(typeof FLOW_KEYS)[number], number>;
type Plan = Record<(typeof PLAN_KEYS)[number], number> & { code: string; name: string; durationMonths: number; durationDays: number; amount: number; amountInPaise: number };
type Snapshot = { stats: MainStats; flow: Flow; plans: Plan[]; generatedAt: string; role: string; reports: boolean; financialReports: boolean; database: { connected: boolean; metricsAvailable: boolean; databaseName: string; dataSizeBytes: number; storageSizeBytes: number; indexSizeBytes: number; collections: number; objects: number } };
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid analytics response.");
  return value as Record<string, unknown>;
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid analytics counter.");
  return value;
}
function amountValue(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("Invalid monetary value.");
  return value;
}
function textValue(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Incomplete analytics response.");
  return value.trim();
}
function counters<K extends string>(value: Record<string, unknown>, keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map(key => [key, count(value[key])])) as Record<K, number>;
}
function parseSnapshot(value: unknown): Snapshot {
  const root = record(value), meta = record(root.meta), stats = record(root.stats), flow = record(root.planFlow), db = record(root.database), capabilities = record(root.capabilities);
  if (root.success !== true || meta.authenticated !== true || flow.currency !== "INR") throw new Error("Analytics authentication or currency validation failed.");
  const generatedAt = textValue(meta.generatedAt);
  if (!Number.isFinite(Date.parse(generatedAt))) throw new Error("Invalid analytics timestamp.");
  if (!Array.isArray(flow.plans) || flow.plans.length !== 3) throw new Error("Incomplete internship plan catalogue.");
  const plans = flow.plans.map((item: unknown): Plan => {
    const p = record(item);
    const plan = { ...counters(p, PLAN_KEYS), code: textValue(p.code), name: textValue(p.name), durationMonths: count(p.durationMonths), durationDays: count(p.durationDays), amount: count(p.amount), amountInPaise: count(p.amountInPaise) };
    const expected = new Map([[1,499],[3,999],[6,1699]]).get(plan.durationMonths);
    if (expected !== plan.amount || plan.durationDays !== plan.durationMonths * 30 || plan.amountInPaise !== plan.amount * 100) throw new Error("Internship plan configuration mismatch.");
    return plan;
  }).sort((a,b) => a.durationMonths-b.durationMonths);
  if (new Set(plans.map(p => p.durationMonths)).size !== 3 || new Set(plans.map(p => p.code)).size !== 3) throw new Error("Duplicate internship plans.");
  const normalized = Object.fromEntries(MAIN_KEYS.map(key => [key, key === "revenue" ? amountValue(stats[key]) : count(stats[key])])) as MainStats;
  const metricsAvailable = db.metricsAvailable === true && db.connected === true;
  return { stats: normalized, flow: counters(flow, FLOW_KEYS), plans, generatedAt, role: textValue(meta.role), reports: capabilities.reports === true, financialReports: capabilities.financialReports === true, database: { connected: db.connected === true, metricsAvailable, databaseName: metricsAvailable ? textValue(db.databaseName) : "", dataSizeBytes: metricsAvailable ? amountValue(db.dataSizeBytes) : 0, storageSizeBytes: metricsAvailable ? amountValue(db.storageSizeBytes) : 0, indexSizeBytes: metricsAvailable ? amountValue(db.indexSizeBytes) : 0, collections: metricsAvailable ? count(db.collections) : 0, objects: metricsAvailable ? count(db.objects) : 0 } };
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(value);
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatBytes(value: number): string {
  if (value < 1) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatTime(value: string): string {
  if (!value) return "Not available";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not available";
  return `${new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(date)} IST`;
}

function csvCell(value: string | number): string {
  const text = String(value).replace(/[\r\n]/g, " ");
  const safe = /^[=+@\-]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

function percent(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, (value / total) * 100));
}

function MetricCard({ label, value, detail, icon: Icon, tone = "blue" }: MetricProps) {
  const tones: Record<Tone, string> = {
    blue: "border-blue-100 bg-blue-50 text-blue-700",
    indigo: "border-indigo-100 bg-indigo-50 text-indigo-700",
    violet: "border-violet-100 bg-violet-50 text-violet-700",
    green: "border-emerald-100 bg-emerald-50 text-emerald-700",
    amber: "border-amber-100 bg-amber-50 text-amber-700",
    red: "border-red-100 bg-red-50 text-red-700",
  };

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-500">{label}</p>
          <p className="mt-2 break-words text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">{value}</p>
        </div>
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${tones[tone]}`}>
          <Icon size={20} />
        </span>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-500">{detail}</p>
    </article>
  );
}

function ProgressMetric({ label, value, total, detail, tone = "blue" }: {
  label: string;
  value: number;
  total: number;
  detail: string;
  tone?: Tone;
}) {
  const amount = percent(value, total);
  const fills: Record<Tone, string> = {
    blue: "bg-blue-600",
    indigo: "bg-indigo-600",
    violet: "bg-violet-600",
    green: "bg-emerald-600",
    amber: "bg-amber-500",
    red: "bg-red-600",
  };

  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-slate-800">{label}</p>
          <p className="mt-1 text-xs text-slate-500">{detail}</p>
        </div>
        <span className="shrink-0 text-sm font-black text-slate-900">{total > 0 && value <= total ? `${amount.toFixed(1)}%` : "—"}</span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200">
        <div className={`h-full rounded-full transition-all duration-500 ${fills[tone]}`} style={{ width: `${total > 0 && value <= total ? amount : 0}%` }} />
      </div>
    </div>
  );
}

function SectionHeading({ eyebrow, title, description, icon: Icon }: {
  eyebrow: string;
  title: string;
  description: string;
  icon: ElementType;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-blue-700">
        <Icon size={20} />
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-blue-600">{eyebrow}</p>
        <h2 className="mt-1 text-lg font-black tracking-tight text-slate-950 sm:text-xl">{title}</h2>
        <p className="mt-1 text-xs leading-5 text-slate-500">{description}</p>
      </div>
    </div>
  );
}

export default function AdminAnalyticsPage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch("/api/admin/dashboard?view=reports", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" }, signal: controller.signal });
      if (request.current !== controller) return;
      if (response.status === 401 || response.status === 403) {
        setSnapshot(null); setDenied(true); setError(response.status === 401 ? "Administrator session expired." : "Analytics access denied.");
        return;
      }
      if (!response.ok) throw new Error(`Analytics unavailable (${response.status}).`);
      const next = parseSnapshot(await response.json());
      if (request.current !== controller || controller.signal.aborted) return;
      setSnapshot(next); setError(""); setDenied(false);
    } catch (failure) {
      if (request.current === controller) setError(controller.signal.aborted ? "Analytics request timed out." : failure instanceof Error ? failure.message : "Analytics unavailable.");
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }, []);
  useEffect(() => {
    const initialLoad = window.setTimeout(() => { void load(); }, 0);
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearTimeout(initialLoad); window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); const active = request.current; request.current = null; active?.abort(); };
  }, [load]);
  const s = snapshot?.stats, f = snapshot?.flow, db = snapshot?.database;
  const exportCsv = () => {
    if (!snapshot) return;
    const rows: Array<[string, string | number]> = [
      ["Report", "Main Admin Reports & Analytics"], ["Generated at (IST)", formatTime(snapshot.generatedAt)],
      ["Students", snapshot.stats.students], ["Applications", snapshot.stats.applications],
      ["Pending applications", snapshot.stats.pendingApplications], ["Approved applications", snapshot.stats.approvedApplications],
      ["Rejected applications", snapshot.stats.rejectedApplications], ["Assessments passed", snapshot.stats.passedAssessments],
      ["Assessments failed", snapshot.stats.failedAssessments], ["Active internships", snapshot.stats.activeInternships],
      ["Certificates", snapshot.stats.certificates],
      ["Verified captured revenue (INR)", snapshot.financialReports ? snapshot.stats.revenue : "Restricted"],
      ...snapshot.plans.flatMap(plan => [
        [`${plan.name} ${plan.durationDays}d selected`, plan.selected] as [string, string | number],
        [`${plan.name} ${plan.durationDays}d active`, plan.dashboardActive] as [string, string | number],
        [`${plan.name} ${plan.durationDays}d verified paid`, snapshot.financialReports ? plan.verifiedPaid : "Restricted"] as [string, string | number],
      ]),
    ];
    const content = rows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([`\uFEFF${content}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "cybernet-main-admin-report.csv"; link.click(); URL.revokeObjectURL(url);
  };
  return <main className="min-h-full bg-slate-50 p-4 text-slate-900 sm:p-8"><div className="mx-auto max-w-[1500px] space-y-6">
    <header className="rounded-3xl border border-blue-100 bg-gradient-to-br from-white via-blue-50 to-white p-6 text-slate-950 shadow-sm sm:p-8"><div className="flex flex-wrap items-center justify-between gap-5"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">CyberNet · Main Admin</p><h1 className="mt-3 text-3xl font-bold">Reports &amp; Analytics</h1><p className="mt-2 text-sm text-slate-600">Enrollment, payments and internship lifecycle</p><p className="mt-3 text-xs text-slate-500" aria-live="polite">{snapshot ? `Snapshot: ${formatTime(snapshot.generatedAt)} · ${snapshot.role}` : "No authenticated snapshot"}{error && snapshot ? " · Stale data" : ""}</p></div><div className="flex flex-wrap gap-2 print:hidden"><button type="button" disabled={!snapshot} onClick={exportCsv} className="rounded-xl border border-blue-200 bg-white px-4 py-3 text-sm font-semibold text-blue-800 disabled:opacity-50">Export CSV</button><button type="button" disabled={!snapshot} onClick={() => window.print()} className="rounded-xl border border-blue-200 bg-white px-4 py-3 text-sm font-semibold text-blue-800 disabled:opacity-50">Save PDF</button><button type="button" disabled={busy} onClick={() => void load()} className="flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50"><RefreshCw size={16} className={busy ? "animate-spin" : ""}/>{busy ? "Refreshing" : "Refresh analytics"}</button></div></div></header>
    {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}{snapshot ? " Showing last successful snapshot." : ""}{denied && <a href="/admin/login" className="ml-3 font-bold underline">Admin login</a>}</div>}
    {!snapshot && busy && <div role="status" className="grid gap-4 sm:grid-cols-4">{[1,2,3,4].map(i => <div key={i} className="h-32 animate-pulse rounded-2xl bg-slate-200"/>)}</div>}
    {s && f && snapshot && <>
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <MetricCard label="Students" value={formatNumber(s.students)} detail="Main database records" icon={Users}/><MetricCard label="Applications" value={formatNumber(s.applications)} detail="Recorded applications" icon={FileCheck2} tone="indigo"/><MetricCard label="Assessments" value={formatNumber(s.assessments)} detail="Assessment records" icon={ClipboardCheck} tone="violet"/><MetricCard label="Verified captured revenue" value={snapshot.financialReports ? formatCurrency(s.revenue) : "Restricted"} detail={snapshot.financialReports ? "Deduplicated verified captured payments" : "Financial reporting permission required"} icon={CircleDollarSign} tone="green"/>
    </section>
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"><SectionHeading eyebrow="Enrollment intelligence" title="Internship plan lifecycle" description="90 MCQs · 36 marks to pass · 90 minutes · 72-hour plan selection. Counters may overlap." icon={BriefcaseBusiness}/><div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{([ ["Selection open",f.selectionOpen,"Eligible selection windows"], ["Selection expired",f.selectionExpired,"Expired unpaid windows"], ["Selected plans",f.selected,"Students with selected plans"], ["Payment pending",snapshot.financialReports ? f.paymentPending : null,"Selected plans awaiting payment"], ["Paid evidence",snapshot.financialReports ? f.verifiedPaid : null,"Verified payment evidence"], ["Operations review",f.operationsPending,"Evidence present; approval pending"], ["Dashboard active",f.dashboardActive,"API-reported active dashboards"], ["Completed",f.completed,"Completed internships"] ] as const).map(([label,value,detail]) => <MetricCard key={label} label={label} value={value === null ? "Restricted" : formatNumber(value)} detail={detail} icon={Activity}/>)}</div>{snapshot.financialReports && f.paidWithoutVerifiedPlan > 0 && <p role="alert" className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{formatNumber(f.paidWithoutVerifiedPlan)} paid student records lack matching plan/payment evidence. Review in Payments.</p>}<p className="mt-4 text-xs text-slate-500">Financial aggregates are visible only to administrators with payment reporting permission.</p></section>
    <section className="grid gap-4 lg:grid-cols-3">{snapshot.plans.map(p => <article key={p.code} className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-xs font-semibold uppercase tracking-wider text-blue-700">{p.durationDays} days</p><h2 className="mt-2 text-xl font-bold">{p.name}</h2><p className="mt-2 text-3xl font-bold">{formatCurrency(p.amount)}</p><dl className="mt-5 divide-y divide-slate-100">{([ ["Selected",p.selected], ["Pending payment",snapshot.financialReports ? p.paymentPending : null], ["Reported paid",snapshot.financialReports ? p.paid : null], ["Paid evidence",snapshot.financialReports ? p.verifiedPaid : null],["Operations pending",p.operationsPending],["Dashboard active",p.dashboardActive],["Completed",p.completed] ] as const).map(([label,value]) => <div key={label} className="flex justify-between gap-2 py-2 text-sm"><dt className="text-slate-600">{label}</dt><dd className="font-semibold tabular-nums">{value === null ? "Restricted" : formatNumber(value)}</dd></div>)}</dl></article>)}</section>
    <section className="grid gap-4 xl:grid-cols-2"><div className="rounded-2xl border border-slate-200 bg-white p-5"><SectionHeading eyebrow="Performance" title="Reported outcome ratios" description="Classified records only; unavailable ratios are not shown as zero." icon={BarChart3}/><div className="mt-5 space-y-3"><ProgressMetric label="Application approvals" value={s.approvedApplications} total={s.approvedApplications+s.rejectedApplications+s.pendingApplications} detail="Approved / classified applications"/><ProgressMetric label="Assessment pass rate" value={s.passedAssessments} total={s.passedAssessments+s.failedAssessments} detail="Passed / completed outcomes" tone="green"/><ProgressMetric label="Payment completion" value={s.paymentPaid} total={s.paymentPaid+s.paymentPending+s.paymentFailed} detail="Paid / classified payment records" tone="violet"/></div></div><div className="rounded-2xl border border-slate-200 bg-white p-5"><SectionHeading eyebrow="Operational queue" title="Review and access" description="Main Admin database counters" icon={ShieldCheck}/><div className="mt-5 grid gap-3 sm:grid-cols-2"><MetricCard label="Pending applications" value={formatNumber(s.pendingApplications)} detail="Awaiting review" icon={FileCheck2} tone="amber"/><MetricCard label="Assessment pending" value={formatNumber(s.assessmentPending)} detail="Pending or active" icon={ClipboardCheck} tone="amber"/><MetricCard label="Expiring in 3 days" value={formatNumber(s.expiringWithin3Days)} detail="Access expiry window" icon={AlertTriangle} tone="red"/><MetricCard label="Certificates" value={formatNumber(s.certificates)} detail="Main database count" icon={Award}/></div></div></section>
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><SectionHeading eyebrow="Infrastructure" title="Database health" description={db?.connected ? "Database connection reported available" : "Database connection unavailable"} icon={Database}/>{db?.metricsAvailable ? <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[["Database",db.databaseName],["Data size",formatBytes(db.dataSizeBytes)],["Storage + indexes",formatBytes(db.storageSizeBytes+db.indexSizeBytes)],["Collections / documents",`${formatNumber(db.collections)} / ${formatNumber(db.objects)}`]].map(([label,value]) => <div key={label} className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 break-words font-bold">{value}</p></div>)}</div> : <p className="mt-4 text-sm text-slate-500">Detailed database metrics are unavailable or restricted.</p>}</section>
    <footer className="rounded-xl border border-slate-200 bg-white p-4 text-xs leading-6 text-slate-500">Student Operations approval counts are sourced from Main Admin lifecycle records. Separate training, attendance, placement and login analytics require an authorized aggregate API. Refreshes every 30 seconds while visible.</footer>
    </>}
  </div></main>;
}
