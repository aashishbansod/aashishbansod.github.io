"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";

type Phase = "loading" | "invalid" | "ready" | "success";

export default function ResetPasswordPage() {
  const [phase, setPhase] = useState<Phase>("loading");
  const token = useRef("");
  const initialized = useRef(false);
  const pending = useRef(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const validPassword = password.length >= 12 && password.length <= 128 && Boolean(password.trim()) && !password.includes("\u0000");
  const matches = Boolean(confirmPassword) && password === confirmPassword;

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const value = params.get("token") ?? "";
    const valid = params.getAll("token").length === 1 && params.getAll("mode").length === 1 && params.get("mode") === "student" && /^[a-f0-9]{64}$/.test(value);
    window.history.replaceState(window.history.state, "", window.location.pathname);
    if (valid) token.current = value;
    setPhase(valid ? "ready" : "invalid");
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || phase !== "ready" || !token.current) return;
    if (!validPassword || !matches) {
      setError("Use 12–128 characters and enter the same password twice.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 65000);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: controller.signal,
        body: JSON.stringify({ token: token.current, mode: "student", password, confirmPassword }),
      });
      const data: unknown = await response.json();
      const result = data && typeof data === "object" ? data as Record<string, unknown> : {};
      if (response.ok && result.success === true && result.code === "PASSWORD_RESET_SUCCESS") {
        token.current = "";
        setPassword("");
        setConfirmPassword("");
        setVisible(false);
        setPhase("success");
      } else if (result.code === "INVALID_RESET_TOKEN") {
        token.current = "";
        setPassword("");
        setConfirmPassword("");
        setPhase("invalid");
      } else {
        setError(result.code === "INVALID_PASSWORD" ? "Choose a password of 12–128 characters with matching confirmation." : "Password recovery is temporarily unavailable. Please try again later.");
      }
    } catch {
      setError("We could not confirm the reset. Try signing in with your new password before requesting another link.");
    } finally {
      window.clearTimeout(timeout);
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-900 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-md">
        <div className="mb-8 text-center">
          <Link href="/" className="text-xl font-bold tracking-tight text-blue-800">CyberNet Technology</Link>
          <p className="mt-2 text-sm text-slate-600">Careers · Applicant account security</p>
        </div>
        <section aria-labelledby="reset-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-blue-950/5">
          <div className="bg-gradient-to-br from-blue-800 to-blue-600 px-7 py-8 text-white sm:px-9">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="mb-4 h-9 w-9"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></svg>
            <h1 id="reset-heading" className="text-2xl font-bold">Reset your password</h1>
            <p className="mt-2 text-sm leading-6 text-blue-100">Secure recovery for your internship application account.</p>
          </div>
          <div className="p-7 sm:p-9">
            {phase === "loading" && <p role="status" className="text-sm text-slate-600">Checking recovery link…</p>}
            {phase === "invalid" && <div role="alert"><h2 className="font-semibold text-slate-900">Recovery link unavailable</h2><p className="mt-2 text-sm leading-6 text-slate-600">This link is missing, invalid, expired or already used. Open your latest recovery email or request a new link from the login page.</p></div>}
            {phase === "success" && <div role="status"><h2 className="text-lg font-semibold text-emerald-700">Password updated successfully</h2><p className="mt-2 text-sm leading-6 text-slate-600">Sign in with your new password. Your application, assessment and payment records remain unchanged.</p></div>}
            {phase === "ready" && <form onSubmit={submit} className="space-y-5" aria-busy={busy}>
              <p className="text-sm leading-6 text-slate-600">Choose a new password. Recovery links are valid for 15 minutes and can only be used once.</p>
              <div><label htmlFor="new-password" className="mb-2 block text-sm font-semibold">New password</label><input id="new-password" type={visible ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} value={password} onChange={e => setPassword(e.target.value)} aria-describedby="password-rules" className="w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:opacity-60" /></div>
              <div><label htmlFor="confirm-password" className="mb-2 block text-sm font-semibold">Confirm new password</label><input id="confirm-password" type={visible ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-3 text-base outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:opacity-60" /></div>
              <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} disabled={busy} className="h-4 w-4 accent-blue-700" /> Show passwords</label>
              <div id="password-rules" className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm"><p className={validPassword ? "text-emerald-700" : "text-slate-600"}>{validPassword ? "✓" : "○"} 12–128 characters</p><p className={matches ? "text-emerald-700" : "text-slate-600"}>{matches ? "✓" : "○"} Passwords match</p><p className="text-xs text-slate-600">Use a unique password or a long passphrase.</p></div>
              {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
              <button type="submit" disabled={busy || !validPassword || !matches} className="w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Updating password…" : "Update password"}</button>
            </form>}
            <Link href="/login?mode=student" className="mt-6 block text-center text-sm font-semibold text-blue-700 hover:underline">{phase === "success" ? "Sign in with new password" : "Back to applicant login"}</Link>
          </div>
        </section>
        <p className="mt-6 text-center text-xs leading-5 text-slate-500">Never share your password or recovery link with anyone.</p>
      </div>
    </main>
  );
}
