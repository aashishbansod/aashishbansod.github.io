"use client";

import { useEffect, useState } from "react";

export function EnrollmentFilters({ domain, plan, onFilter, disabled }: {
  domain: string; plan: string; onFilter: (domain: string, plan: string) => void; disabled?: boolean;
}) {
  const [term, setTerm] = useState(domain);
  useEffect(() => {
    if (term.trim() === domain || disabled) return;
    const timer = setTimeout(() => onFilter(term.trim(), plan), 350);
    return () => clearTimeout(timer);
  }, [term, domain, plan, onFilter, disabled]);
  const style = "w-full sm:w-52 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 focus:ring-2 focus:ring-blue-500";
  return <div className="flex flex-wrap items-center gap-3">
    <input className={style} type="search" aria-label="Filter by exact domain" placeholder="Exact domain name" value={term}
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
