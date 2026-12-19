import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Certificate Verification | CyberNet Technology",
  description: "Verify internship certificates issued by CyberNet Technology.",
  robots: {
    index: false,
    follow: false,
  },
};

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function CertificateVerificationPage({
  params,
}: PageProps) {
  const { id } = await params;
  const certificateId = id.trim();

  if (!/^[A-Za-z0-9_-]{8,128}$/.test(certificateId)) {
    notFound();
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-16 text-slate-900">
      <div className="mx-auto max-w-2xl">
        <header className="mb-8 text-center">
          <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
            CyberNet Technology
          </p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight">
            Certificate Verification
          </h1>
          <p className="mt-3 text-sm text-slate-500">
            Official internship certificate verification portal
          </p>
        </header>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
            <p className="text-xs font-bold uppercase tracking-wider text-amber-700">
              Verification unavailable
            </p>
            <h2 className="mt-2 text-lg font-semibold text-amber-900">
              Certificate authenticity not yet confirmed
            </h2>
            <p className="mt-2 text-sm leading-6 text-amber-800">
              This certificate has not been independently verified by the
              certificate verification service. Do not treat this page as
              confirmation of authenticity.
            </p>
          </div>

          <dl className="mt-6 divide-y divide-slate-100">
            <div className="py-4">
              <dt className="text-xs font-medium text-slate-500">
                Certificate reference
              </dt>
              <dd className="mt-2 break-all font-mono text-sm font-semibold">
                {certificateId}
              </dd>
            </div>

            <div className="py-4">
              <dt className="text-xs font-medium text-slate-500">
                Issuing organization
              </dt>
              <dd className="mt-2 text-sm font-semibold">
                CyberNet Technology
              </dd>
            </div>

            <div className="py-4">
              <dt className="text-xs font-medium text-slate-500">
                Verification status
              </dt>
              <dd className="mt-2 text-sm font-semibold text-amber-700">
                Not verified
              </dd>
            </div>
          </dl>

          <div className="mt-6 rounded-xl bg-slate-50 p-5">
            <h3 className="text-sm font-semibold">
              Supported internship programs
            </h3>

            <div className="mt-4 grid grid-cols-3 gap-3">
              {[
                { name: "1 Month", days: 30 },
                { name: "3 Months", days: 90 },
                { name: "6 Months", days: 180 },
              ].map((plan) => (
                <div
                  key={plan.name}
                  className="rounded-lg border border-slate-200 bg-white p-3 text-center"
                >
                  <p className="text-sm font-bold">{plan.name}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {plan.days} days
                  </p>
                </div>
              ))}
            </div>

            <p className="mt-4 text-xs leading-6 text-slate-500">
              Certificate issuance requires verified internship completion,
              authorized Main Admin approval and successful certificate
              issuance validation.
            </p>
          </div>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/verify"
              className="inline-flex flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-700"
            >
              Verify another certificate
            </Link>

            <Link
              href="/"
              className="inline-flex flex-1 items-center justify-center rounded-xl border border-slate-200 px-5 py-3 text-sm font-semibold transition hover:bg-slate-50"
            >
              Return to homepage
            </Link>
          </div>
        </section>

        <footer className="mt-8 text-center text-xs leading-6 text-slate-500">
          CyberNet Technology · Official Certificate Verification Portal
        </footer>
      </div>
    </main>
  );
}