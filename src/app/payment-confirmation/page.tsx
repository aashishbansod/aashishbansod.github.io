import { cookies } from "next/headers";
import Link from "next/link";
import { confirmationCookie, readConfirmation } from "@/lib/payment-confirmation";

export const metadata = { title: "Payment confirmation", robots: { index: false, follow: false } };

export default async function PaymentConfirmationPage() {
  const tokens = (await cookies()).getAll(confirmationCookie);
  const receipt = tokens.length === 1 ? await readConfirmation(tokens[0].value).catch(() => null) : null;
  return (
    <main className="min-h-screen bg-blue-50 px-4 py-16 text-slate-900">
      <section className="mx-auto max-w-xl overflow-hidden rounded-3xl bg-white shadow-lg">
        <header className="bg-blue-800 p-8 text-white">
          <h1 className="text-3xl font-bold">{receipt ? "Payment Successful" : "Payment confirmation unavailable"}</h1>
          {receipt && <p className="mt-3 text-2xl">Verified · ₹{receipt.amount}</p>}
        </header>
        <div className="space-y-5 p-8">
          {receipt ? <>
            <p className="font-semibold">{receipt.domain} · {receipt.plan}</p>
            <p className="break-all">Payment reference: {receipt.paymentId}</p>
            <p role="status">{receipt.reviewReady
              ? "Your payment has been verified and your profile has been submitted to our Student Operations team for review. We aim to complete your profile review within 48 hours. Once approved, your permanent Intern ID and Student Dashboard login credentials will be sent to your registered email address."
              : "Your payment is verified. We cannot confirm the review queue status yet. Please check your registered email for updates and do not pay again."}</p>
            <p>Your applicant credentials are no longer valid.</p>
          </> : <p role="status">Verification may still be processing, or this private confirmation has expired. If you were debited, please check your email or contact support before paying again.</p>}
          <Link href="/" className="block rounded-xl bg-blue-700 p-3 text-center font-bold text-white">Return to Home</Link>
        </div>
      </section>
    </main>
  );
}
