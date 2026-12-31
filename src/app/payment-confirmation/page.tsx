import { cookies } from "next/headers";
import Link from "next/link";
import { CheckCircle2, Clock3, LockKeyhole, MailCheck, ShieldCheck } from "lucide-react";
import { confirmationCookie, readConfirmation } from "@/lib/payment-confirmation";

export const metadata = { title: "Payment confirmation", robots: { index: false, follow: false } };

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const dateLabel = (value?: string) => {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? `${dateTime.format(date)} IST` : "Not available";
};

export default async function PaymentConfirmationPage() {
  const tokens = (await cookies()).getAll(confirmationCookie);
  const receipt = tokens.length === 1 ? await readConfirmation(tokens[0].value).catch(() => null) : null;
  const reviewLabel = receipt?.reviewStatus === "pending" ? "In Student Admin review"
    : receipt?.reviewStatus === "approved" ? "Enrollment approved"
      : receipt?.reviewStatus === "rejected" ? "Review requires follow-up" : "Review synchronization in progress";

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900 sm:py-16">
      <section className="mx-auto max-w-2xl overflow-hidden rounded-3xl border border-blue-100 bg-white shadow-xl shadow-blue-950/5">
        <header className="bg-gradient-to-br from-blue-800 to-blue-600 px-6 py-8 text-white sm:px-10 sm:py-10">
          <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15">
            {receipt ? <CheckCircle2 aria-hidden="true" className="h-7 w-7" /> : <ShieldCheck aria-hidden="true" className="h-7 w-7" />}
          </div>
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-blue-100">CyberNet Careers</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{receipt ? "Payment verified" : "Confirmation unavailable"}</h1>
          {receipt && <p className="mt-3 text-lg text-blue-50">{inr.format(receipt.amount)} received securely</p>}
        </header>

        <div className="space-y-7 p-6 sm:p-10">
          {receipt ? <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Detail label="Applicant" value={receipt.name || "Verified applicant"} />
              <Detail label="Application ID" value={receipt.applicationId || "Not available"} />
              <Detail label="Internship" value={[receipt.domain, receipt.plan].filter(Boolean).join(" · ") || "Not available"} />
              <Detail label="Duration" value={receipt.durationDays ? `${receipt.durationDays} days` : "Not available"} />
              <Detail label="Payment reference" value={receipt.paymentId} mono />
              <Detail label="Verified at" value={dateLabel(receipt.verifiedAt)} />
            </div>

            <div className="rounded-2xl border border-blue-100 bg-blue-50/70 p-5">
              <div className="flex items-start gap-3">
                {receipt.reviewStatus === "pending" ? <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" /> : <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />}
                <div>
                  <h2 className="font-semibold">{reviewLabel}</h2>
                  <p className="mt-1 text-sm leading-6 text-slate-600">
                    {receipt.reviewStatus === "pending"
                      ? receipt.reviewOverdue
                        ? "Your verified enrollment is still awaiting Student Admin review past the 48-hour target. Contact support for an update."
                        : "Your verified enrollment is queued for Student Admin review. The review target is within 48 hours of payment verification."
                      : receipt.reviewStatus === "approved"
                        ? receipt.internId
                          ? `Your permanent Intern ID is ${receipt.internId}. ${receipt.credentialEmailSent ? "Dashboard credentials have been sent to your registered email." : "Dashboard credential delivery is being processed."}`
                          : "Your enrollment has been approved. Dashboard access will be available after permanent credentials are issued."
                        : receipt.reviewStatus === "rejected"
                          ? "Your payment is verified, but the enrollment review needs follow-up. Check your registered email for the review update."
                          : "Payment is verified and the enrollment review sync is still completing. Do not make another payment; refresh this page or contact support if the status does not update."}
                  </p>
                  {receipt.reviewStatus === "pending" && <p className={`mt-3 text-sm font-semibold ${receipt.reviewOverdue ? "text-red-700" : "text-blue-800"}`}>Review target: {dateLabel(receipt.reviewDeadlineAt)}{receipt.reviewOverdue ? " · overdue" : ""}</p>}
                  {receipt.reviewStatus === "approved" && receipt.internId && <p className="mt-3 text-sm font-semibold text-blue-800">Permanent Intern ID: {receipt.internId}</p>}
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Step done title="Payment verified" detail={dateLabel(receipt.verifiedAt)} />
              <Step done={receipt.reviewStatus === "pending" || receipt.reviewStatus === "approved" || receipt.reviewStatus === "rejected"} title="Student Admin review" detail={reviewLabel} />
              <Step done={receipt.reviewStatus === "approved" && receipt.credentialEmailSent} title="Dashboard credentials" detail={receipt.reviewStatus === "approved" ? receipt.credentialEmailSent ? "Email sent" : "After approval" : "After approval"} />
            </div>

            <p className="flex items-center gap-2 text-xs text-slate-500"><LockKeyhole aria-hidden="true" className="h-4 w-4" /> Applicant credentials are revoked after verified payment. Dashboard credentials are issued separately after approval.</p>
            {receipt.receiptEmailStatus && <p className="flex items-center gap-2 text-sm text-slate-600"><MailCheck aria-hidden="true" className="h-4 w-4 text-blue-700" />Payment receipt email: {receipt.receiptEmailStatus.replaceAll("_", " ")}</p>}
          </> : <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-950">
            Verification may still be processing, or this private confirmation has expired. If you were debited, check your email or contact support before paying again.
          </div>}

          <div className="flex flex-col gap-3 sm:flex-row">
            {receipt && <Link href="/login?next=%2Fstudent%2Fpayment" className="rounded-xl bg-blue-700 px-5 py-3 text-center text-sm font-semibold text-white hover:bg-blue-800">View enrollment status</Link>}
            <Link href="/contact" className="rounded-xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50">Contact support</Link>
            <Link href="/" className="rounded-xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50">Home</Link>
          </div>
        </div>
      </section>
    </main>
  );
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div className="min-w-0 rounded-xl border border-slate-200 p-4"><p className="text-xs font-medium text-slate-500">{label}</p><p className={`mt-1 break-words text-sm font-semibold ${mono ? "font-mono" : ""}`}>{value}</p></div>;
}

function Step({ done, title, detail }: { done: boolean; title: string; detail: string }) {
  return <div className={`rounded-xl border p-4 ${done ? "border-blue-100 bg-blue-50/50" : "border-slate-200 bg-slate-50"}`}><p className={`text-xs font-semibold ${done ? "text-blue-800" : "text-slate-500"}`}>{done ? "Confirmed" : "Next"}</p><p className="mt-1 text-sm font-semibold">{title}</p><p className="mt-1 text-xs text-slate-500">{detail}</p></div>;
}
