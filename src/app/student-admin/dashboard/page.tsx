"use client";

import { OperationsHeader } from "../EnrollmentControls";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, RefreshCw, Clock3, BadgeCheck, Users, CircleX } from "lucide-react";

type Group = { _id: string; count: number };
type Activity = { fullName: string; internshipTrack: string; paymentAmount?: number;
  paymentVerifiedAt?: string; studentOpsApprovedAt?: string; dashboardStudentId?: string };
type Overview = {
  asOf: string; paymentHistory: Daily[]; enrollmentHistory: Daily[];
  enabled: {count:number}[]; dispatched: {count:number}[]; failures: {count:number}[];
  moduleStatistics?: {values: Record<string,number|null>; restricted:string[]};
  reviews: Group[]; lifecycle: Group[]; domains: Group[]; plans: Group[]; issues: {count: number}[];
  payments: Activity[]; approvals: Activity[]; viewer: { permissions: Record<string,boolean> };
};
const panel = "rounded-2xl bg-white border border-slate-200 shadow-sm p-5";
const plans: Record<string,string> = {ONE_MONTH:"1 month",THREE_MONTHS:"3 months",SIX_MONTHS:"6 months"};
const count = (groups: Group[], key:string) => groups.find(item => item._id === key)?.count ?? 0;
const date = new Intl.DateTimeFormat("en-IN", { timeZone:"Asia/Kolkata", day:"numeric",month:"short",year:"numeric" });

type Daily = { _id: number; count: number };

function Trends({data}: {data: Overview}) {
  const [period, setPeriod] = useState("Daily");
  const today = Math.floor((Date.parse(data.asOf) + 19800000) / 86400000);
  const month = new Date(today * 86400000);
  const bins = Array.from({length: period === "Daily" ? 14 : 12}, (_,index) => {
    const back = (period === "Daily" ? 13 : 11) - index;
    const day = period === "Monthly" ? Date.UTC(month.getUTCFullYear(), month.getUTCMonth()-back, 1) / 86400000
      : period === "Weekly" ? today - ((today + 3) % 7) - back * 7 : today - back;
    return day;
  });
  const rows = bins.map((day,index) => {
    const total = (series: Daily[]) => series.reduce((sum,item) =>
      sum + (item._id >= day && item._id < (bins[index+1] ?? today+1) ? item.count : 0),0);
    return { label: new Date(day*86400000).toLocaleDateString("en-IN", {timeZone:"UTC", month:"short",
      day: period === "Monthly" ? undefined : "numeric", year: period === "Monthly" ? "2-digit" : undefined}),
      payments:total(data.paymentHistory), approvals:total(data.enrollmentHistory) };
  });
  const peak = Math.max(...rows.flatMap(row => [row.payments,row.approvals]));
  return <section className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-bold">Admission trends</h2>
      <div className="flex rounded-xl bg-slate-100 p-1">
        {["Daily","Weekly","Monthly"].map(item => <button key={item} aria-pressed={item===period}
          onClick={() => setPeriod(item)} className="rounded-lg px-3 py-2 text-xs font-semibold aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm">{item}</button>)}
      </div>
    </div>
    <div className="my-3 flex flex-wrap gap-4 text-xs font-semibold">
      <span className="text-blue-700">● Verified payments</span><span className="text-teal-700">● Enrollments</span>
      <span className="text-slate-500">Period starting · IST</span>
    </div>
    {peak === 0 ? <p className="py-8 text-center text-sm text-slate-500">No payments or approvals in this period.</p> :
      <div dir="rtl" className="overflow-x-auto" aria-label="Most recent periods on the right"><div dir="ltr" className="flex min-w-[700px]">
        {rows.map(row => <div key={row.label} className="flex-1 text-center text-[11px] tabular-nums text-slate-600">
          <div className="flex h-32 items-end justify-center gap-1 border-b border-slate-200">
            {[row.payments,row.approvals].map((value,i) => <div key={i}
              className={"relative w-4 rounded-t-md " + (i ? "bg-teal-500" : "bg-blue-600")}
              style={{height: value / peak * 78 + "%"}}>
              <span className="absolute -top-5 left-1/2 -translate-x-1/2">{value || ""}</span>
            </div>)}
          </div><div className="mt-2">{row.label}</div>
        </div>)}
      </div></div>}
  </section>;
}

function Breakdown({ title, rows }: {title: string; rows: Group[]}) {
  const peak = Math.max(1,...rows.map(row => row.count));
  return <section className={panel}><h2 className="font-bold">{title}</h2>
    <div className="mt-4 max-h-64 space-y-4 overflow-y-auto">
      {!rows.length && <p className="text-sm text-slate-500">No enrolled interns yet.</p>}
      {rows.map(row => <div key={row._id}>
        <div className="mb-2 flex justify-between gap-3 text-sm"><span>{plans[row._id] || row._id || "Unassigned"}</span><strong>{row.count}</strong></div>
        <div className="h-2 rounded-full bg-blue-50"><div className="h-full rounded-full bg-blue-600" style={{width: row.count / peak * 100 + "%"}}/></div>
      </div>)}
    </div>
  </section>;
}

function Recent({title,rows}: {title:string;rows:Activity[]}) {
  return <section className={panel}><h2 className="mb-3 font-bold">{title}</h2>
    {!rows.length && <p className="text-sm text-slate-500">No recent activity.</p>}
    <ul className="divide-y divide-slate-100">{rows.map((row,i) => {
      const when = row.paymentVerifiedAt || row.studentOpsApprovedAt;
      return <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
        <div className="break-words"><strong>{row.fullName}</strong><p className="text-xs text-slate-500">{row.internshipTrack}</p></div>
        <div className="text-right"><strong className="text-blue-700">{row.dashboardStudentId || "₹" + row.paymentAmount}</strong>
          <p className="text-xs text-slate-500">{when && date.format(new Date(when))}</p></div>
      </li>;
    })}</ul></section>;
}

export default function StudentAdminDashboardPage() {
  const [data,setData] = useState<Overview>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(true);
  const active = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/student-admin/dashboard?view=enrollment", {
        cache:"no-store",credentials:"same-origin",redirect:"error",
        signal:AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      if ([401,403].includes(response.status)) throw new Error("Sign in with an authorized Student Admin account.");
      const result = await response.json();
      if (!response.ok || result.success !== true || !result.data?.viewer) throw new Error("Unable to load enrollment data.");
      if (!controller.signal.aborted) setData(result.data);
    } catch {
      if (!controller.signal.aborted) {
        setData(undefined);
        setError("Enrollment data is unavailable. Check your connection and Student Admin access.");
      }
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(refresh,0);
    const visible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange",visible);
    return () => { clearTimeout(timer); active.current?.abort(); active.current = null; document.removeEventListener("visibilitychange",visible); };
  },[refresh]);
  const permissions = data?.viewer.permissions;
  const modules = data?.moduleStatistics;
  const queues = [
    ["tasksPendingReview", "tasks", "Tasks to review"],
    ["codingPendingEvaluation", "coding", "Coding evaluations"],
    ["projectsPendingReview", "projects", "Projects to review"],
    ["weeklyAssessmentsDraft", "assessments", "Weekly drafts"],
    ["weeklyAssessmentsPublished", "assessments", "Published tests"],
    ["placementApplicationsPending", "placement", "Placement applications"],
    ["certificateRequestsPending", "certificates", "Certificate requests"],
  ].filter(([key]) => modules && key in modules.values && !modules.restricted.includes(key));
  return <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-6">
    <div className="w-full space-y-5">
      <OperationsHeader title="Dashboard" subtitle="Enrollment and internship activity">
        <button onClick={refresh} disabled={busy} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold">
          <RefreshCw size={16} className={busy ? "animate-spin" : ""}/>Refresh</button>
      </OperationsHeader>
      {error && <p role="alert" className={panel}>{error} <Link className="text-blue-700 underline" href="/login?mode=student-admin">Sign in</Link></p>}
      {!data && busy && <div role="status" aria-label="Loading enrollment" className="h-60 animate-pulse rounded-2xl bg-slate-200"/>}
      {data && <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([
            ["Verified admissions",data.reviews.reduce((sum,row)=>sum+row.count,0),BadgeCheck],
            ["Pending reviews",count(data.reviews,"pending"),Clock3],
            ["Approved interns",count(data.reviews,"approved"),Users],
            ["Rejected admissions",count(data.reviews,"rejected"),CircleX],
          ] as const).map(([label,value,Icon],index) => <div key={label} className={panel + " relative hover:border-blue-300"}>
            {permissions?.applications && <Link className="absolute inset-0 rounded-2xl" href={"/student-admin/applications?status=" + ["all","pending","approved","rejected"][index]} aria-label={label} prefetch={false}/>}
            <Icon className={"mb-3 rounded-xl p-2 " + ["bg-blue-50 text-blue-700","bg-amber-50 text-amber-700","bg-emerald-50 text-emerald-700","bg-rose-50 text-rose-700"][index]} size={37}/><p className="text-sm text-slate-600">{label}</p>
            <strong className="text-3xl tabular-nums">{value}</strong>
          </div>)}
        </div>
        <section className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border border-blue-100 bg-blue-50/70 p-5 text-blue-950">
          <div className="flex flex-wrap gap-7">{["active","completed","expired"].map(key =>
            <div key={key}><p className="text-sm capitalize text-slate-600">{key}</p><strong className="text-2xl">{count(data.lifecycle,key)}</strong></div>)}</div>
          <nav className="flex flex-wrap gap-2 text-sm font-semibold">
            {permissions?.applications && <Link href="/student-admin/applications" prefetch={false} className="flex items-center gap-1 rounded-xl bg-blue-700 px-4 py-3 text-white hover:bg-blue-800">Review applications<ArrowUpRight size={16}/></Link>}
            {permissions?.students && <Link href="/student-admin/students" prefetch={false} className="rounded-xl border border-blue-300 px-4 py-3">View interns</Link>}
          </nav>
        </section>
        {data.issues[0]?.count > 0 && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {data.issues[0].count} admission records need synchronization or credential delivery. Review them in Applications.</p>}
        <section className="grid gap-3 sm:grid-cols-3">
          {([["Dashboard enabled",data.enabled],["Credentials accepted by provider",data.dispatched],["Failed credential emails",data.failures]] as const).map(([label,rows]) =>
            <div className={panel+" flex items-center justify-between gap-3"} key={label}><span className="text-sm text-slate-600">{label === "Dashboard enabled" && permissions?.students
                ? <Link href="/student-admin/students?dashboardLoginEnabled=true" prefetch={false} className="text-blue-700 hover:underline">{label} ↗</Link>
                : permissions?.applications && label !== "Dashboard enabled" ? <Link href="/student-admin/applications?status=approved" prefetch={false} className="text-blue-700 hover:underline">{label} ↗</Link> : label}</span>
              <strong className="text-2xl">{rows[0]?.count ?? 0}</strong></div>)}
        </section>
        <Trends data={data}/>
        <div className="grid gap-5 lg:grid-cols-2">
          <Breakdown title="Interns by domain" rows={data.domains}/>
          <Breakdown title="Interns by plan" rows={data.plans}/>
          {modules && queues.length > 0 && <section className={panel + " lg:col-span-2"}>
            <h2 className="font-bold">Training &amp; Evaluation</h2>
            <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {queues.map(([key,path,label]) =>
                <Link key={key} prefetch={false} href={"/student-admin/"+path}
                  className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 text-sm font-medium transition hover:bg-blue-50 hover:text-blue-800">
                  <strong className="rounded-lg bg-white px-3 py-2 text-blue-700 shadow-sm">{modules.values[key] ?? "Unavailable"}</strong>
                  {label}<ArrowUpRight className="ml-auto" size={16}/>
                </Link>)}
            </div>
          </section>}
          <Recent title="Recent verified payments" rows={data.payments}/>
          <Recent title="Recent approvals" rows={data.approvals}/>
        </div>
      </>}
    </div>
  </main>;
}
