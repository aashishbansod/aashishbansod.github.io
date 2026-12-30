import {LockKeyhole} from "lucide-react";

export default function PlacementLock(){
  return <section className="mx-auto my-8 max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <h1 className="flex items-center gap-3 bg-blue-950 p-6 text-xl font-semibold text-white">
      <LockKeyhole className="shrink-0" aria-hidden/>Placement &amp; Career Opportunities
    </h1>
    <div className="p-6"><h2 className="font-semibold text-blue-700">Coming Soon</h2>
      <p className="mt-2 text-sm text-slate-600">Career support and interview preparation will be available in a future update.</p>
    </div>
  </section>
}
