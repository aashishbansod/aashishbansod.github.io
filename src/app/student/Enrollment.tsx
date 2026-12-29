import Link from "next/link";
import { ArrowUpRight, Headphones, Layers3, Timer } from "lucide-react";
import type { ReactNode } from "react";

export function EnrollmentHeader({ time }: { time: string }) {
  return <header className="border-b border-slate-200 bg-white">
    <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-8">
      <div className="flex items-center gap-2 font-bold tracking-tight text-slate-950 sm:text-lg">
        <Layers3 className="rounded-xl bg-blue-700 p-2 text-white" size={38}/>
        <span>CyberNet <span className="text-blue-700">Careers</span></span>
      </div>
      <div className="flex items-center gap-4 text-sm font-semibold">
        <span className="flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-2 text-blue-900">
          <Timer size={16}/><span className="hidden sm:inline">Applicant access ends in</span>
          <span className="tabular-nums" aria-label="Applicant access remaining">{time}</span>
        </span>
        <Link href="/contact" prefetch={false} aria-label="Support" className="flex items-center gap-2 text-slate-600 hover:text-blue-700"><Headphones size={18}/><span className="hidden sm:inline">Support</span></Link>
      </div>
    </div>
  </header>;
}

export function EnrollmentSkeleton() {
  return <div role="status" aria-label="Loading enrollment" className="mx-auto max-w-5xl space-y-5 p-6 motion-safe:animate-pulse">
    <div className="h-9 w-1/2 rounded-lg bg-slate-100"/>
    <div className="h-52 rounded-3xl bg-slate-100"/>
  </div>;
}

export function EnrollmentCard({ domain, payment, children, summary }: {
  domain: string; payment?: boolean; children: ReactNode; summary: ReactNode;
}) {
  return <main className="mx-auto max-w-5xl px-4 py-7 text-slate-950 sm:px-8 sm:py-12">
    <p className="mb-3 text-xs font-bold uppercase tracking-[.16em] text-blue-700">Internship enrollment</p>
    <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{payment ? "Review and pay" : "Choose your plan"}</h1>
    <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1.35fr_1fr]">
      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="relative isolate overflow-hidden bg-gradient-to-br from-blue-700 to-blue-950 p-6 text-white sm:p-8">
          <svg aria-hidden="true" className="absolute -right-7 -top-4 -z-10 h-52 w-56 text-sky-300/35" viewBox="0 0 200 200" fill="none">
            {Array.from({length: 12}, (_, i) => <path key={i} d="M0 190 Q100 180 100 95 T210 0" transform={`translate(${i*7} ${i*5})`} stroke="currentColor" strokeWidth="1.5"/>)}
          </svg>
          <p className="mb-2 text-sm text-blue-100">Approved domain</p>
          <h2 className="break-words text-2xl font-semibold tracking-tight">{domain}</h2>
          {!payment && <p className="mt-3 max-w-sm text-sm leading-6 text-blue-50">Build practical skills through daily tasks, weekly assessments and project work.</p>}
        </div>
        <div className="p-5 sm:p-7">{children}</div>
      </section>
      <aside className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
        <h2 className="mb-5 text-lg font-bold">Fee summary</h2>
        {summary}
        <div className="mt-5 space-y-2 border-t border-slate-100 pt-5 text-sm leading-6 text-slate-600">
          <p>Enrollment requires profile approval after payment. Employment is not guaranteed.</p>
          <p>Request a refund within 7 calendar days of payment. <Link className="inline-flex items-center font-semibold text-blue-700 underline underline-offset-4" href="/terms-and-conditions#refund" target="_blank" rel="noopener noreferrer">Refund terms<ArrowUpRight size={14}/></Link></p>
        </div>
      </aside>
    </div>
  </main>;
}
