"use client";

import { useEffect, useState } from "react";

export function EnrollmentFilters({ domains, domain, plan, onFilter, disabled }: {
  domains?: string[]; domain: string; plan: string; onFilter: (domain: string, plan: string) => void; disabled?: boolean;
}) {
  const [term, setTerm] = useState(domain);
  useEffect(() => {
    if (term.trim() === domain || disabled) return;
    const timer = setTimeout(() => onFilter(term.trim(), plan), 350);
    return () => clearTimeout(timer);
  }, [term, domain, plan, onFilter, disabled]);
  const style = "w-full sm:w-52 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 focus:ring-2 focus:ring-blue-500";
  return <div className="flex flex-wrap items-center gap-3">
    <datalist id="enrollment-domains">{domains?.map(name => <option key={name} value={name}/>)}</datalist>
    <input list="enrollment-domains" className={style} type="search" aria-label="Filter by exact domain" placeholder="Exact domain name" value={term}
      disabled={disabled} maxLength={120} onChange={event => setTerm(event.target.value)}/>
    <select className={style} aria-label="Filter by plan" value={plan} disabled={disabled}
      onChange={event => onFilter(term.trim(), event.target.value)}>
      <option value="">All plans</option>
      <option value="ONE_MONTH">1 month · 30 days</option>
      <option value="THREE_MONTHS">3 months · 90 days</option>
      <option value="SIX_MONTHS">6 months · 180 days</option>
    </select>
    {(term || plan) && <button className="text-sm font-semibold text-blue-700" type="button" disabled={disabled}
      onClick={() => { setTerm(""); onFilter("", ""); }}>Clear domain and plan</button>}
  </div>;
}

export function OperationsHeader({title, subtitle, children}: {
  title: string; subtitle: string; children: React.ReactNode;
}) {
  return <header className="relative isolate flex flex-wrap items-center justify-between gap-5 overflow-hidden rounded-3xl bg-linear-to-br from-slate-950 via-blue-950 to-blue-700 p-6 shadow-lg shadow-blue-950/10 sm:p-8">
    <div aria-hidden className="pointer-events-none absolute -top-52 right-12 -z-10 size-96 rounded-full border border-white/15 shadow-[0_0_0_32px_#ffffff08,0_0_0_64px_#ffffff08,0_0_0_96px_#ffffff08]"/>
    <div className="text-white">
      <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.19em] text-blue-200">
        <span className="h-0.5 w-6 bg-sky-400"/>Student Operations
      </div>
      <h1 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
      <p className="mt-2 text-sm text-blue-100">{subtitle}</p>
    </div>
    {children}
  </header>;
}
