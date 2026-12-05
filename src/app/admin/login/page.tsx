import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_AUTH_COOKIE_NAME, getVerifiedAdminFromToken } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AdminLoginPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_AUTH_COOKIE_NAME)?.value;
  const admin = token ? await getVerifiedAdminFromToken(token) : null;

  if (admin?.sessionType === "admin" && admin.permissions.dashboard) {
    redirect("/admin/dashboard");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-12 text-white sm:px-8">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 shadow-2xl lg:grid-cols-2">
        <section className="flex flex-col justify-between border-b border-slate-800 bg-slate-950 p-8 sm:p-12 lg:border-b-0 lg:border-r">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-sky-400">CyberNet Careers</p>
            <h1 className="mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">Main Admin Portal</h1>
            <p className="mt-4 text-sm leading-7 text-slate-400">Manage applications, assessments, internship enrollments, verified payments and student operations from a centralized administration workspace.</p>
          </div>
          <div className="mt-10 space-y-4 border-t border-slate-800 pt-6 text-sm text-slate-300">
            { ["Application approval and assessment management", "Internship selection and payment oversight", "Student Operations access and dashboard activation"].map((item) => (
              <div key={item} className="flex items-start gap-3">
                <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
                <span>{item}</span>
              </div>
            )) }
          </div>
        </section>
        <section aria-labelledby="signin-heading" className="flex flex-col justify-center p-8 sm:p-12">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-sky-300">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-6 w-6"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></svg>
          </div>
          <h2 id="signin-heading" className="mt-6 text-2xl font-semibold">Administrator sign in</h2>
          <p className="mt-3 text-sm leading-6 text-slate-400">Continue through the official CyberNet Careers login using your authorized Main Admin credentials.</p>
          {admin && (
            <p role="status" className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm leading-6 text-amber-200">Your current session does not grant Main Admin dashboard access. Sign in with an authorized account or contact your Super Admin.</p>
          )}
          <Link href="/login" prefetch={false} className="mt-8 flex min-h-12 items-center justify-center gap-3 rounded-xl bg-sky-500 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-400">
            Continue to secure login <span aria-hidden="true">→</span>
          </Link>
          <p className="mt-5 text-xs leading-5 text-slate-400">Access is subject to server-side account verification and assigned permissions. Student and Student Operations accounts use their respective authorized portals.</p>
          <div className="mt-8 border-t border-slate-800 pt-5">
            <Link href="/" className="text-sm text-slate-300 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-400">Return to website</Link>
          </div>
        </section>
      </div>
    </main>
  );
}
