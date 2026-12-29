"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, RefreshCw, Clock3, BadgeCheck, Users, CircleX } from "lucide-react";

type Group = { _id: string; count: number };
type Activity = { fullName: string; internshipTrack: string; paymentAmount?: number;
  paymentVerifiedAt?: string; studentOpsApprovedAt?: string; dashboardStudentId?: string };
type Overview = {
  reviews: Group[]; lifecycle: Group[]; domains: Group[]; plans: Group[]; issues: {count: number}[];
  payments: Activity[]; approvals: Activity[]; viewer: { permissions: Record<string,boolean> };
};
const panel = "rounded-2xl bg-white border border-slate-200 shadow-sm p-5";
const plans: Record<string,string> = {ONE_MONTH:"1 month",THREE_MONTHS:"3 months",SIX_MONTHS:"6 months"};
const count = (groups: Group[], key:string) => groups.find(item => item._id === key)?.count ?? 0;
const date = new Intl.DateTimeFormat("en-IN", { timeZone:"Asia/Kolkata", day:"numeric",month:"short",year:"numeric" });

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
  return <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-7">
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">Student Operations</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">Enrollment overview</h1></div>
        <button onClick={refresh} disabled={busy} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold">
          <RefreshCw size={16} className={busy ? "animate-spin" : ""}/>Refresh</button>
      </header>
      {error && <p role="alert" className={panel}>{error} <Link className="text-blue-700 underline" href="/login?mode=student-admin">Sign in</Link></p>}
      {!data && busy && <div role="status" aria-label="Loading enrollment" className="h-60 animate-pulse rounded-2xl bg-slate-200"/>}
      {data && <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([
            ["Verified admissions",data.reviews.reduce((sum,row)=>sum+row.count,0),BadgeCheck],
            ["Pending reviews",count(data.reviews,"pending"),Clock3],
            ["Approved interns",count(data.reviews,"approved"),Users],
            ["Rejected admissions",count(data.reviews,"rejected"),CircleX],
          ] as const).map(([label,value,Icon]) => <section key={label} className={panel}>
            <Icon className="mb-3 text-blue-600" size={21}/><p className="text-sm text-slate-600">{label}</p>
            <strong className="text-3xl tabular-nums">{value}</strong>
          </section>)}
        </div>
        <section className="flex flex-wrap items-center justify-between gap-5 rounded-2xl bg-gradient-to-r from-blue-800 to-blue-600 p-6 text-white">
          <div className="flex flex-wrap gap-7">{["active","completed","expired"].map(key =>
            <div key={key}><p className="text-sm capitalize text-blue-100">{key}</p><strong className="text-2xl">{count(data.lifecycle,key)}</strong></div>)}</div>
          <nav className="flex flex-wrap gap-2 text-sm font-semibold">
            {permissions?.applications && <Link href="/student-admin/applications" prefetch={false} className="flex items-center gap-1 rounded-xl bg-white px-4 py-3 text-blue-800">Review applications<ArrowUpRight size={16}/></Link>}
            {permissions?.students && <Link href="/student-admin/students" prefetch={false} className="rounded-xl border border-blue-300 px-4 py-3">View interns</Link>}
          </nav>
        </section>
        {!!data.issues.length && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {data.issues[0].count} admission records need synchronization or credential delivery. Review them in Applications.</p>}
        <div className="grid gap-5 lg:grid-cols-2">
          <Breakdown title="Interns by domain" rows={data.domains}/>
          <Breakdown title="Interns by plan" rows={data.plans}/>
          <Recent title="Recent verified payments" rows={data.payments}/>
          <Recent title="Recent approvals" rows={data.approvals}/>
        </div>
      </>}
    </div>
  </main>;
}
