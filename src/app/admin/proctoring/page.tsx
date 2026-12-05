import "server-only";

import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_AUTH_COOKIE_NAME, AUTH_COOKIE_NAME, getVerifiedAdminFromToken } from "@/lib/auth";
import AdminLiveMonitor from "@/components/proctoring/AdminLiveMonitor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "Live Assessment Monitoring | CyberNet Careers",
  description: "Authorized assessment monitoring workspace.",
  robots: { index: false, follow: false, nocache: true },
};

export default async function AdminProctoringPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_AUTH_COOKIE_NAME)?.value ?? cookieStore.get(AUTH_COOKIE_NAME)?.value;

  if (!token || token.length > 8192) redirect("/admin/login");

  const admin = await getVerifiedAdminFromToken(token);

  if (!admin || admin.sessionType !== "admin") redirect("/admin/login");

  const authorized = admin.adminRole === "Super Admin" || (admin.adminRole === "Assessment Manager" && admin.permissions?.assessment === true);

  if (!authorized) {
    return (
      <main className="flex min-h-[70vh] items-center justify-center bg-slate-50 p-6">
        <section aria-labelledby="access-heading" className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">Main Admin · Restricted workspace</p>
          <h1 id="access-heading" className="mt-4 text-2xl font-bold text-slate-950">Monitoring access restricted</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">Live assessment video is available only to authorized administrators. Contact your Super Admin if monitoring access is required.</p>
          <Link href={admin.permissions?.dashboard ? "/admin/dashboard" : "/login"} prefetch={false} className="mt-6 inline-flex rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-slate-900">{admin.permissions?.dashboard ? "Return to dashboard" : "Return to login"}</Link>
        </section>
      </main>
    );
  }

  return (
    <div className="min-w-0 w-full bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
        {(admin.adminRole === "Super Admin" || admin.permissions?.dashboard === true) && (
          <Link href="/admin/dashboard" prefetch={false} className="inline-flex rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
            Return to Main Admin workspace
          </Link>
        )}
        <aside aria-label="Monitoring policy" className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-600">
          Monitor only consented assessment sessions. Close the viewer when supervision ends. Camera interruptions require human review and do not independently determine assessment results, internship eligibility, payment verification or dashboard activation.
        </aside>
      </div>
      <AdminLiveMonitor />
    </div>
  );
}
