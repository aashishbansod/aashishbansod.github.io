"use client";

import { useEffect, useState, useRef } from "react";

type Row = { id: string; studentName: string; studentId: string; email: string; applicationId: string; internship: string; planCode: string | null; planName: string; planDurationDays: number | null; expectedPlanAmount: number | null; amount: number; currency: string; status: string; paymentVerified: boolean; reconciliationRequired: boolean; reconciliationStatus: string; adminReviewStatus: string; paymentId: string; orderId: string; method: string; verifiedAt: string | null; gatewayPaymentCapturedAt: string | null; checkoutExpiresAt: string | null; selectionWindowExpiresAt: string | null; totalRefundedAmount: number; verificationSource: string; receiptEmailStatus: string; createdAt: string; updatedAt: string; notes: string; archivedAt: string | null };
type Stats = { total: number; successful: number; pending: number; failed: number; refunded: number; expired: number; revenue: number };
type Plan = { code: string; name: string; durationDays: number; amount: number; currency: string };
type Payload = { success: boolean; message?: string; data: Row[]; total: number; offset: number; limit: number; hasMore: boolean; stats: Stats; planCatalog: Plan[] };
const statuses = ["all", "success", "pending", "failed", "refunded", "expired"];
const control = "rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-40";
const panel = "rounded-2xl border border-slate-200 bg-white shadow-sm";
const money = (value: number, currency = "INR") => Number.isFinite(value) && /^[A-Z]{3}$/.test(currency) ? new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(value) : "—";
const date = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST" : "—";
const label = (value: string) => value.replace(/_/g, " ");
function Badge({ row }: { row: Row }) {
  const verified = row.status === "success" && row.paymentVerified === true && row.reconciliationRequired === false && !row.archivedAt;
  return <div className="space-y-1"><span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${verified ? "bg-emerald-50 text-emerald-700" : row.reconciliationRequired || row.status === "success" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-700"}`}>{verified ? "Verified" : row.status === "success" ? "Success · not verified" : label(row.status)}</span>{row.reconciliationRequired && <p className="text-xs font-semibold text-amber-700">Reconciliation required</p>}</div>;
}
function exportRows(rows: Row[]) {
  const cell = (value: unknown) => { const s = String(value ?? ""); return '"' + (/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'; };
  const lines = [["Student ID", "Student", "Email", "Application", "Plan", "Amount", "Currency", "Status", "Verified", "Reconciliation", "Payment ID", "Order ID", "Created"], ...rows.map(r => [r.studentId,r.studentName,r.email,r.applicationId,r.planName,r.amount,r.currency,r.status,r.paymentVerified,r.reconciliationRequired,r.paymentId,r.orderId,r.createdAt])];
  const url = URL.createObjectURL(new Blob(["\uFEFF", lines.map(r => r.map(cell).join(",")).join("\r\n")], {type:"text/csv;charset=utf-8"}));
  const a = document.createElement("a"); a.href = url; a.download = "cybernet-payments-page.csv"; document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function validPayload(p: Payload): boolean {
  return p?.success === true && Array.isArray(p.data) && p.data.every(r => r && typeof r.id === "string" && typeof r.status === "string" && typeof r.paymentVerified === "boolean" && typeof r.reconciliationRequired === "boolean") && Number.isSafeInteger(p.total) && p.total >= 0 && Number.isSafeInteger(p.offset) && p.offset >= 0 && Number.isSafeInteger(p.limit) && p.limit > 0 && typeof p.hasMore === "boolean" && !!p.stats && [p.stats.total,p.stats.successful,p.stats.pending,p.stats.failed,p.stats.refunded,p.stats.expired,p.stats.revenue].every(n => Number.isFinite(n) && n >= 0) && Array.isArray(p.planCatalog);
}
export default function AdminPaymentsPage() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [archived, setArchived] = useState(false);
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(20);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const detail = payload?.data.find(r => r.id === selected);
  useEffect(() => { const t = window.setTimeout(() => {setQuery(search.trim());setOffset(0);}, 350); return () => window.clearTimeout(t); }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const params = new URLSearchParams({search:query,status,offset:String(offset),limit:String(limit),includeArchived:String(archived)});
    let requestTimer: number | undefined;
    const startTimer = window.setTimeout(() => {
      if (!active) return;
      setBusy(true); setError(""); setPayload(null); setSelected(null);
      requestTimer = window.setTimeout(() => controller.abort(), 20000);
      void (async () => {
        try {
          const res = await fetch(`/api/admin/payments?${params}`, {credentials:"same-origin",cache:"no-store",signal:controller.signal,headers:{Accept:"application/json"}});
          if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "Main Admin payment access is required. Sign in again or check permissions." : `Unable to load payments (${res.status}).`);
          const data = await res.json() as Payload;
          if (!validPayload(data) || data.offset !== offset || data.limit !== limit) throw new Error("Invalid payment API response.");
          if (active) {setPayload(data);setLastSync(new Date().toISOString());}
        } catch (e) {if(active) setError(controller.signal.aborted ? "Request timed out. Refresh to retry." : e instanceof Error ? e.message : "Unable to load payments.");}
        finally {if(requestTimer !== undefined) window.clearTimeout(requestTimer);if(active)setBusy(false);}
      })();
    }, 0);
    return () => {active=false;window.clearTimeout(startTimer);controller.abort();if(requestTimer !== undefined) window.clearTimeout(requestTimer);};
  }, [query,status,offset,limit,archived,refresh]);
  useEffect(() => {if(detail && !dialog.current?.open) dialog.current?.showModal(); else if(!detail && dialog.current?.open) dialog.current.close();},[detail]);
  useEffect(() => {const t=window.setInterval(()=>{if(document.visibilityState === "visible" && !selected && !busy) setRefresh(v=>v+1);},30000);return ()=>window.clearInterval(t);},[selected,busy]);
  const rows = payload?.data ?? [];
  const stats = payload?.stats;
  return <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-8"><div className="mx-auto max-w-[1600px] space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-5"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-700">CyberNet Careers / Main Admin</p><h1 className="mt-2 text-3xl font-bold tracking-tight">Payments & reconciliation</h1><p className="mt-2 text-sm text-slate-500">Razorpay transaction ledger and internship plan verification</p></div><div className="flex gap-2"><button className={control} disabled={busy} onClick={()=>setRefresh(v=>v+1)}>Refresh</button><button className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40" disabled={busy || !rows.length} onClick={()=>exportRows(rows)}>Export current page</button></div></header>
    {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error} <button className="underline" onClick={()=>setRefresh(v=>v+1)}>Retry</button></div>}
    <section aria-label="Financial summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">{[["Records",stats?.total],["Reported success",stats?.successful],["Pending",stats?.pending],["Failed",stats?.failed],["Refunded",stats?.refunded],["Expired",stats?.expired],["Gross success amount",stats ? money(stats.revenue) : undefined]].map(([name,value])=><article key={name} className={`${panel} p-4`}><p className="text-xs font-medium text-slate-500">{name}</p><p className="mt-3 break-words text-xl font-bold">{value ?? "—"}</p></article>)}</section>
    <p className="text-xs text-slate-500">Summary follows search and archive scope, across all payment statuses. Gross success amount is not verified net revenue.</p>
    <section className={`${panel} p-5`}><h2 className="font-semibold">Server plan catalog</h2><div className="mt-4 grid gap-3 sm:grid-cols-3">{payload?.planCatalog.map(p=><div key={p.code} className="rounded-xl border border-slate-200 p-4"><p className="text-sm font-semibold">{p.name}</p><p className="mt-2 text-2xl font-bold">{money(p.amount,p.currency)}</p><p className="text-xs text-slate-500">{p.durationDays} days</p></div>)}</div><p className="mt-4 text-sm text-slate-600">Assessment pass → plan selection within 72 hours → verified payment → Student Operations approval → dashboard activation.</p></section>
    <section className={`${panel} overflow-hidden`}><div className="space-y-4 p-5"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Transaction ledger</h2><span className="text-xs text-slate-500">{busy ? "Loading…" : payload ? `Updated ${date(lastSync)}` : "Unavailable"}</span></div><div className="flex flex-wrap gap-3"><input className={`${control} min-w-0 flex-1`} aria-label="Search transactions" placeholder="Student, email, order or payment ID" maxLength={120} value={search} onChange={e=>setSearch(e.target.value)}/><select className={control} aria-label="Payment status" value={status} onChange={e=>{setStatus(e.target.value);setOffset(0);}}>{statuses.map(s=><option key={s} value={s}>{label(s)}</option>)}</select><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived} onChange={e=>{setArchived(e.target.checked);setOffset(0);}}/> Include archived</label></div></div>
    <div className="overflow-x-auto"><table className="w-full min-w-[950px] text-left text-sm"><thead className="bg-slate-100 text-xs uppercase text-slate-500"><tr>{["Student","Internship / plan","Amount","Verification","Payment review","Date","Details"].map(h=><th key={h} scope="col" className="px-5 py-3">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{rows.map(r=><tr key={r.id} className="hover:bg-slate-50"><td className="p-5"><p className="font-semibold">{r.studentName || "—"}</p><p className="text-xs text-slate-500">{r.studentId}</p><p className="text-xs text-slate-500">{r.email}</p></td><td className="p-5">{r.internship || "—"}<p className="text-xs text-slate-500">{r.planName} · {r.planDurationDays ?? "—"} days</p></td><td className="p-5 font-semibold">{money(r.amount,r.currency)}{r.expectedPlanAmount !== null && r.amount !== r.expectedPlanAmount && <p className="text-xs text-amber-700">Plan amount mismatch</p>}</td><td className="p-5"><Badge row={r}/>{r.archivedAt && <p className="text-xs">Archived</p>}</td><td className="p-5 capitalize">{label(r.adminReviewStatus || "not reported")}</td><td className="p-5 text-xs">{date(r.createdAt)}</td><td className="p-5"><button className={control} onClick={()=>setSelected(r.id)}>Inspect</button></td></tr>)}</tbody></table></div>
    {!rows.length && <p role="status" className="p-12 text-center text-sm text-slate-500">{busy ? "Loading payment records…" : error ? "Payment data unavailable." : "No matching transactions."}</p>}
    <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4 text-sm"><span>{payload ? `${rows.length ? offset+1 : 0}–${offset+rows.length} of ${payload.total}` : "—"}</span><div className="flex flex-wrap gap-2"><select className={control} aria-label="Page size" value={limit} onChange={e=>{setLimit(Number(e.target.value));setOffset(0);}}>{[10,20,50,100].map(n=><option key={n} value={n}>{n} per page</option>)}</select><button className={control} disabled={busy || offset===0} onClick={()=>setOffset(v=>Math.max(0,v-limit))}>Previous</button><button className={control} disabled={busy || !payload?.hasMore || offset+limit>100000} onClick={()=>setOffset(v=>v+limit)}>Next</button></div></footer></section>
    <p className="text-sm text-slate-500">Financial status is read-only. Payment review is not Student Operations enrollment approval. Enrollment and dashboard activation are not returned by this payment endpoint.</p>
  </div><dialog ref={dialog} onCancel={()=>setSelected(null)} onClose={()=>setSelected(null)} className="m-auto max-h-[90vh] w-[94vw] max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-950/60">{detail && <><div className="flex items-start justify-between gap-4"><div><h2 className="text-xl font-bold">Transaction details</h2><p className="text-sm text-slate-500">{detail.studentName} · {detail.studentId}</p></div><button autoFocus className={control} onClick={()=>setSelected(null)}>Close</button></div><div className="my-5 flex items-center justify-between"><p className="text-3xl font-bold">{money(detail.amount,detail.currency)}</p><Badge row={detail}/></div><dl className="grid gap-3 sm:grid-cols-2">{[["Application",detail.applicationId],["Email",detail.email],["Internship",detail.internship],["Plan",detail.planName],["Expected amount",detail.expectedPlanAmount===null?"—":money(detail.expectedPlanAmount,detail.currency)],["Payment ID",detail.paymentId],["Order ID",detail.orderId],["Method",detail.method],["Verification source",detail.verificationSource],["Verified at",date(detail.verifiedAt)],["Captured at",date(detail.gatewayPaymentCapturedAt)],["Selection deadline",date(detail.selectionWindowExpiresAt)],["Checkout deadline",date(detail.checkoutExpiresAt)],["Refunded amount",money(detail.totalRefundedAmount,detail.currency)],["Reconciliation",detail.reconciliationStatus],["Payment review",detail.adminReviewStatus],["Receipt email",detail.receiptEmailStatus],["Last updated",date(detail.updatedAt)],["Archived at",date(detail.archivedAt)],["Notes",detail.notes]].map(([k,v])=><div key={k} className="min-w-0 rounded-xl border border-slate-200 p-3"><dt className="text-xs text-slate-500">{k}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm font-medium">{v || "—"}</dd></div>)}</dl><p className="mt-5 text-sm text-slate-500">Student Operations approval and dashboard activation must be confirmed separately.</p></>}</dialog></main>;
}
