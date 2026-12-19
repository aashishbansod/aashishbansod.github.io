"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";

import { useSearchParams } from "next/navigation";

import { ArrowRight, Eye, EyeOff, Loader2, LockKeyhole, ShieldCheck, UserRound } from "lucide-react";

type Portal = "admin" | "student-admin" | "student" | "student-dashboard";

type Mode = Portal | "auto";

type RecordValue = Record<string, unknown>;

const HOMES: Record<Portal, string> = {

  admin: "/admin/dashboard",

  "student-admin": "/student-admin/dashboard",

  student: "/assessment",

  "student-dashboard": "/student/dashboard",

};

function record(value: unknown): RecordValue {

  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};

}

function string(value: unknown): string {

  return typeof value === "string" ? value : "";

}

function normalize(value: unknown): string {

  return string(value).trim().toLowerCase().replace(/[\s_]+/g, "-");

}

function portal(value: unknown): Portal | null {

  const normalized = normalize(value);

  return normalized === "admin" || normalized === "student-admin" || normalized === "student" || normalized === "student-dashboard" ? normalized : null;

}

function within(path: string, base: string): boolean {

  return path === base || path.startsWith(`${base}/`);

}

function safePath(value: string | null): string | null {

  if (!value || value.length > 2048 || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u0020\u007f]/.test(value) || /%(?:2f|5c|00|0a|0d|25)/i.test(value)) return null;

  try {

    const url = new URL(value, "https://local.invalid");

    if (url.origin !== "https://local.invalid") return null;

    return `${url.pathname}${url.search}${url.hash}`;

  } catch { return null; }

}

const WORKSPACE_PATHS = ["/student/dashboard", "/student/tasks", "/student/progress", "/student/certificates", "/student/coding", "/student/assessments", "/student/assessment", "/student/projects", "/student/placement"] as const;

const INTERN_ID = /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/i;

function destination(account: Portal, next: string | null, result: RecordValue, user: RecordValue): string {

  if (account === "student-dashboard" && result.certificateOnly === true) return "/student/certificates";

  const path = safePath(next);

  const pathname = path?.split(/[?#]/)[0] ?? "";

  if (account === "admin" && path && within(pathname, "/admin") && !within(pathname, "/admin/login") && !within(pathname, "/admin/setup")) return path;

  if (account === "student-admin" && path && within(pathname, "/student-admin") && !within(pathname, "/student-admin/register") && !within(pathname, "/student-admin/login")) return path;

  if (account === "student-dashboard" && (result.requiresPasswordChange === true || user.requiresPasswordChange === true)) return HOMES[account];

  if (account === "student-dashboard" && path && WORKSPACE_PATHS.some(base => within(pathname, base))) return path;

  if (account !== "student") return HOMES[account];

  const journeyStage = normalize(result.applicantJourneyStage ?? user.applicantJourneyStage);
  const journeyPath = string(result.applicantNextPath ?? user.applicantNextPath);
  if (journeyStage || journeyPath) {
    const target = safePath(journeyPath);
    if (!target) throw new Error("Invalid applicant journey destination");
    const url = new URL(target, "https://local.invalid");
    if (url.hash) throw new Error("Invalid applicant journey destination");
    if (url.pathname === "/assessment" || url.pathname === "/student/internships") {
      if (url.search) throw new Error("Invalid applicant journey destination");
      return url.pathname;
    }
    if (url.pathname === "/student/payment") {
      if (!url.search) return url.pathname;
      const internshipId = url.searchParams.get("internshipId") ?? "";
      const planCode = url.searchParams.get("planCode") ?? "";
      if (!/^[a-f0-9]{24}$/i.test(internshipId) ||
          !["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"].includes(planCode) ||
          url.searchParams.getAll("internshipId").length !== 1 ||
          url.searchParams.getAll("planCode").length !== 1 ||
          Array.from(url.searchParams.keys()).some(key => key !== "internshipId" && key !== "planCode")) {
        throw new Error("Invalid applicant payment destination");
      }
      return `/student/payment?${new URLSearchParams({ internshipId, planCode }).toString()}`;
    }
    throw new Error("Invalid applicant journey destination");
  }

  const step = normalize(result.nextStep);

  const paymentStatus = normalize(user.paymentStatus ?? result.paymentStatus);

  const assessmentStatus = normalize(user.assessmentStatus ?? result.assessmentStatus);

  const resultStatus = normalize(user.resultStatus ?? result.resultStatus);

  if (paymentStatus === "paid" || user.paymentReconciliationRequired === true || result.paymentReconciliationRequired === true || ["student-admin-review", "enrollment-under-review", "student-dashboard"].includes(step)) return "/student/internships";

  if (["application-status", "assessment", "assessment-pending", "assessment-in-progress", "assessment-failed"].includes(step)) return "/assessment";

  const passed = assessmentStatus === "passed" || (assessmentStatus === "evaluated" && resultStatus === "passed");

  if (!passed || resultStatus !== "passed") return "/assessment";

  if (step === "payment") {

    if (!["unpaid", "pending", "failed"].includes(paymentStatus) ||

        normalize(user.applicationStatus) !== "approved" || normalize(user.adminApprovalStatus) !== "approved" ||

        !["selected", "payment-pending"].includes(normalize(user.internshipStatus)) ||

        ["cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"].includes(normalize(user.checkoutLifecycleStatus))) return "/student/internships";

    const plans = {

      "one-month": { code: "ONE_MONTH", months: 1, days: 30, amount: 499 },

      "three-months": { code: "THREE_MONTHS", months: 3, days: 90, amount: 999 },

      "six-months": { code: "SIX_MONTHS", months: 6, days: 180, amount: 1699 },

    } as const;

    const key = normalize(user.internshipPlanCode);

    const plan = Object.prototype.hasOwnProperty.call(plans, key) ? plans[key as keyof typeof plans] : null;

    const internshipId = string(user.internshipId).toLowerCase();

    if (!plan || !/^[a-f0-9]{24}$/.test(internshipId) || user.internshipDurationMonths !== plan.months ||

        user.internshipDurationDays !== plan.days || user.paymentAmount !== plan.amount || user.paymentCurrency !== "INR") return "/student/internships";

    const redirect = safePath(string(result.redirectTo));

    if (!redirect) return "/student/internships";

    const url = new URL(redirect, "https://local.invalid");

    if (url.pathname !== "/student/payment" || url.hash ||

        url.searchParams.getAll("internshipId").length !== 1 || url.searchParams.getAll("planCode").length !== 1 ||

        url.searchParams.get("internshipId") !== internshipId || url.searchParams.get("planCode") !== plan.code ||

        Array.from(url.searchParams.keys()).some(key => key !== "internshipId" && key !== "planCode")) return "/student/internships";

    return `/student/payment?${new URLSearchParams({ internshipId, planCode: plan.code }).toString()}`;

  }

  return "/student/internships";

}

const ERRORS: Record<string, string> = {

  ENROLLMENT_SYNC_REQUIRED: "Your internship enrollment requires synchronization. Contact Student Operations. Do not submit another payment.",

  AUTH_MODE_MISMATCH: "Use the login credentials issued for this portal.",

  ACCOUNT_NOT_ACTIVE: "Your account is not active. Contact support.",

  ACCOUNT_ROLE_NOT_CONFIGURED: "Your account permissions require administrator verification.",

  INVALID_ORIGIN: "Reload the official CyberNet login page and try again.",

  INVALID_CREDENTIALS: "Incorrect login ID or password.",

  INVALID_AUTH_MODE: "Unable to identify the account. Use your unique registered login ID.",

  EMAIL_NOT_VERIFIED: "Verify your email before signing in.",

  ACCOUNT_INACTIVE: "Your account is inactive. Contact support.",

  ACCOUNT_DISABLED: "Your account is disabled. Contact support.",

  REGISTRATION_NOT_ACTIVE: "Your account registration is not active.",

  MAIN_ADMIN_APPROVAL_REQUIRED: "Main Admin approval is required for operational access.",

  APPLICATION_NOT_APPROVED: "Your application is awaiting approval.",

  APPLICATION_PENDING: "Your application is awaiting approval.",

  APPLICATION_REJECTED: "Your application was rejected.",

  PAYMENT_NOT_VERIFIED: "Verified payment is required for dashboard access.",

  STUDENT_OPS_NOT_APPROVED: "Student Operations approval is pending.",

  DASHBOARD_NOT_ACTIVE: "Your internship dashboard is not currently available. Eligible completed students can access certificates using their permanent Intern ID.",

  DASHBOARD_LOGIN_NOT_ENABLED: "Dashboard login is not enabled yet.",

  DASHBOARD_CREDENTIALS_NOT_GENERATED: "Dashboard credentials have not been issued yet.",

  DASHBOARD_CREDENTIALS_EXPIRED: "Your dashboard credential authorization requires verification. Contact Student Operations for synchronization or secure recovery using your existing Intern ID.",

  CREDENTIALS_EXPIRED: "Your applicant credentials or selection window have expired. Applicant credentials are valid for 72 hours from original issuance. Contact Main Admin.",

  ACCOUNT_TEMPORARILY_LOCKED: "Your account is temporarily locked. Try again later.",

  DASHBOARD_ACCOUNT_TEMPORARILY_LOCKED: "Your dashboard account is temporarily locked.",

  ASSESSMENT_NOT_PASSED: "Pass your official assessment before accessing the internship dashboard.",

  ASSESSMENT_RESULT_INVALID: "Your assessment result requires verification. Contact support.",

  INTERNSHIP_PLAN_INVALID: "Your selected internship plan requires verification.",

  INTERNSHIP_DURATION_MISMATCH: "Your internship duration requires verification. Contact support.",

  PAYMENT_PLAN_MISMATCH: "Your payment does not match the selected plan. Contact support.",

  PAYMENT_RECONCILIATION_REQUIRED: "Your payment requires Main Admin verification. Contact support.",

  INTERNSHIP_NOT_APPROVED: "Your internship approval is pending.",

  STUDENT_OPS_NOT_ACTIVE: "Your Student Operations record is not active.",

  OPERATIONS_IDENTITY_OR_SESSION_MISMATCH: "Your internship account requires synchronization. Contact support.",

  OPERATIONS_RECORD_MISSING_OR_DUPLICATE: "Your internship account requires verification. Contact support.",

  ATTENDANCE_RECORDING_FAILED: "Unable to confirm login attendance. Please try again later.",

  SESSION_CHANGED: "Your account session changed. Please sign in again.",

  LOGIN_DISABLED: "Login is disabled for this account. Contact support.",

  PORTAL_ACCESS_DENIED: "This account cannot access the requested portal.",

  CREDENTIALS_NOT_GENERATED: "Your login credentials have not been issued yet.",

  INVALID_IDENTIFIER: "Enter a valid login ID, username or email.",

  INVALID_STUDENT_ID: "Enter your registered student or Intern ID.",

  DATABASE_UNAVAILABLE: "Authentication is temporarily unavailable. Please try again later.",

  STUDENT_DATABASE_NOT_READY: "The student portal is temporarily unavailable. Please try again later.",

  RATE_LIMITED: "Too many attempts. Try again later.",

};

function errorMessage(result: RecordValue, status: number): string {

  const code = string(result.code);

  if (Object.prototype.hasOwnProperty.call(ERRORS, code)) return ERRORS[code];

  if (status === 401) return ERRORS.INVALID_CREDENTIALS;

  if (status === 403) return "Access is restricted for this account. Contact your administrator.";

  if (status === 429) return ERRORS.RATE_LIMITED;

  if (status >= 500) return "Authentication is temporarily unavailable. Please try again later.";

  return "Unable to sign in. Check your details and try again.";

}

function RecoveryDialog({ initialEmail, onClose }: { initialEmail: string; onClose: () => void }) {

  const dialog = useRef<HTMLDialogElement>(null);

  const active = useRef<AbortController | null>(null);

  const [email, setEmail] = useState(initialEmail);

  const [busy, setBusy] = useState(false);

  const [sent, setSent] = useState(false);

  const [error, setError] = useState("");

  useEffect(() => {

    const element = dialog.current;

    element?.showModal();

    return () => { const controller = active.current; active.current = null; controller?.abort(); element?.close(); };

  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {

    event.preventDefault();

    if (active.current || sent) return;

    const address = email.trim().toLowerCase();

    if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {

      setError("Enter your registered email address.");

      return;

    }

    const controller = new AbortController();

    active.current = controller;

    setBusy(true);

    setError("");

    const timer = window.setTimeout(() => controller.abort(), 65000);

    try {

      const response = await fetch("/api/auth/forgot-password", {

        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",

        headers: { "Content-Type": "application/json", Accept: "application/json" },

        body: JSON.stringify({ email: address, mode: "student" }), signal: controller.signal,

      });

      const result = record(await response.json().catch(() => null));

      if (active.current !== controller) return;

      if (response.status === 202 && result.success === true) setSent(true);

      else setError(response.status === 429 ? "Too many requests. Try again later." : "Password recovery is temporarily unavailable. Please try again later.");

    } catch {

      if (active.current === controller) setError("Unable to confirm your request. Check your inbox before trying again.");

    } finally {

      window.clearTimeout(timer);

      if (active.current === controller) { active.current = null; setBusy(false); }

    }

  }

  return (

    <dialog ref={dialog} aria-labelledby="recovery-title" onCancel={event => { event.preventDefault(); onClose(); }} className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl border border-slate-200 bg-white p-7 text-slate-900 shadow-2xl backdrop:bg-slate-950/50 sm:p-9">

      <div className="flex items-center justify-between gap-3">

        <span className="rounded-full bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700">Applicant recovery</span>

        <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Close</button>

      </div>

      <h2 id="recovery-title" className="mt-5 text-2xl font-black tracking-tight">{sent ? "Check your inbox" : "Forgot your password?"}</h2>

      {sent ? <div role="status" className="mt-4 space-y-4 text-sm leading-6 text-slate-600"><p>If an eligible account exists, recovery instructions will be sent to its registered email. Check your spam folder as well.</p><p>The reset link expires after 15 minutes. Recovery does not extend your assessment or enrollment deadline.</p><button type="button" onClick={onClose} className="w-full rounded-xl bg-blue-600 px-4 py-3 font-bold text-white">Back to sign in</button></div> : <form onSubmit={submit} aria-busy={busy} className="mt-4 space-y-4">

        <p className="text-sm leading-6 text-slate-600">Enter the email used for your approved internship application. Admin and permanent Intern ID accounts require separate recovery.</p>

        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        <label htmlFor="recovery-email" className="block text-sm font-bold">Registered email</label>

        <input id="recovery-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} required disabled={busy} value={email} onChange={event => { setEmail(event.target.value); setError(""); }} className="h-12 w-full rounded-xl border border-slate-200 px-4 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100" />

        <button type="submit" disabled={busy} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-bold text-white disabled:opacity-60">{busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Requesting recovery...</> : "Send recovery link"}</button>

      </form>}

    </dialog>

  );

}

function LoginForm({ next }: { next: string | null }) {

  const [identifier, setIdentifier] = useState("");

  const [recoveryOpen, setRecoveryOpen] = useState(false);

  const permanentLogin = INTERN_ID.test(identifier.normalize("NFKC").trim());

  const recoveryAllowed = !permanentLogin;

  const [password, setPassword] = useState("");

  const [visible, setVisible] = useState(false);

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState("");

  const [reference, setReference] = useState("");

  const [retryUntil, setRetryUntil] = useState(0);

  const [remaining, setRemaining] = useState(0);

  const active = useRef<AbortController | null>(null);

  const mounted = useRef(false);

  const submitting = useRef(false);

  useEffect(() => {

    mounted.current = true;

    return () => { mounted.current = false; active.current?.abort(); active.current = null; };

  }, []);

  useEffect(() => {

    if (!retryUntil) return;

    const tick = () => { const seconds = Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000)); setRemaining(seconds); if (!seconds) setRetryUntil(0); };

    tick();

    const timer = window.setInterval(tick, 1000);

    return () => window.clearInterval(timer);

  }, [retryUntil]);

  function clearError() { setError(""); setReference(""); }

  async function submit(event: FormEvent<HTMLFormElement>) {

    event.preventDefault();

    if (submitting.current || Date.now() < retryUntil) return;

    clearError();

    const loginId = identifier.normalize("NFKC").trim();

    const effectiveMode: Mode = INTERN_ID.test(loginId) ? "student-dashboard" : "auto";

    if (!loginId || loginId.length > 254 || /[\u0000-\u001f\u007f]/.test(loginId)) { setError("Enter a valid login ID, username or email."); return; }

    if (password.length < 8 || password.length > 128 || password.includes("\u0000")) { setError("Enter a valid password."); return; }

    submitting.current = true;

    setBusy(true);

    setVisible(false);

    const controller = new AbortController();

    active.current = controller;

    let timedOut = false;

    let navigating = false;

    const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, 30000);

    try {

      const response = await fetch("/api/auth/login", {

        method: "POST",

        headers: { "Content-Type": "application/json", Accept: "application/json" },

        credentials: "same-origin",

        cache: "no-store",

        signal: controller.signal,

        body: JSON.stringify({ identifier: INTERN_ID.test(loginId) ? loginId.toUpperCase() : loginId, password, mode: effectiveMode }),

        redirect: "error",

      });

      const result = record(await response.json().catch(() => null));

      if (!mounted.current || active.current !== controller || controller.signal.aborted) return;

      const requestId = string(result.requestId) || response.headers.get("X-Request-ID") || "";

      if (/^[a-zA-Z0-9_-]{1,100}$/.test(requestId)) setReference(requestId);

      if (!response.ok || result.success !== true) {

        setError(errorMessage(result, response.status));

        if (response.status === 429 || (response.status === 423 && (result.retryAfter !== undefined || response.headers.has("Retry-After")))) {

          const raw = result.retryAfter ?? response.headers.get("Retry-After");

          const numeric = Number(raw);

          const dateDelay = typeof raw === "string" ? (Date.parse(raw) - Date.now()) / 1000 : NaN;

          const seconds = Number.isFinite(numeric) && numeric > 0 ? numeric : Number.isFinite(dateDelay) && dateDelay > 0 ? dateDelay : 60;

          const delay = Math.min(86400, Math.ceil(seconds));

          setRemaining(delay);

          setRetryUntil(Date.now() + delay * 1000);

        }

        setPassword("");

        return;

      }

      const data = record(result.data);

      const user = record(result.user ?? data.user);

      const account = portal(result.portal ?? result.sessionType ?? data.portal ?? user.sessionType ?? user.authenticationMode);

      if (!account || (effectiveMode !== "auto" && account !== effectiveMode) || (INTERN_ID.test(loginId) && account !== "student-dashboard")) {

        setPassword("");

        setError("The server returned an unexpected account type. Contact support.");

        return;

      }

      setPassword("");

      setReference("");

      const certificateOnly = result.certificateOnly === true;

      const certificateSignal = certificateOnly || user.certificateOnly === true || normalize(result.nextStep) === "certificate-only" || result.credentialValidity === "certificate-session";

      if (certificateSignal && (!certificateOnly || account !== "student-dashboard" || user.certificateOnly !== true || normalize(result.nextStep) !== "certificate-only" || result.redirectTo !== "/student/certificates" || result.requiresPasswordChange !== false || user.requiresPasswordChange !== false || typeof result.expiresIn !== "number" || !Number.isSafeInteger(result.expiresIn) || result.expiresIn <= 0 || result.expiresIn > 900)) {

        setError("Unable to confirm certificate access. Please contact Student Operations.");

        return;

      }

      let target: string;
      try {
        target = destination(account, next, { ...data, ...result }, user);
      } catch {
        setError("Unable to confirm your next step. Please contact support.");
        return;
      }

      window.location.replace(target);

      navigating = true;

    } catch {

      if (mounted.current && (!controller.signal.aborted || timedOut)) setError(timedOut ? "The request timed out. Please try again." : "Unable to connect to the server. Please try again.");

    } finally {

      window.clearTimeout(timer);

      if (active.current === controller) active.current = null;

      if (!navigating) { submitting.current = false; if (mounted.current) setBusy(false); }

    }

  }

  const inputClass = "h-12 w-full rounded-xl border border-slate-200 bg-white px-4 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-50";

  return (

    <main className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-gradient-to-br from-slate-50 via-white to-blue-50 px-4 py-10">

      <div aria-hidden="true" className="pointer-events-none absolute -left-32 -top-32 h-80 w-80 rounded-full bg-blue-400/15 blur-3xl" />

      <div aria-hidden="true" className="pointer-events-none absolute -bottom-40 -right-24 h-96 w-96 rounded-full bg-cyan-400/15 blur-3xl" />

      <section aria-labelledby="login-title" className="relative w-full max-w-md">

        <div className="rounded-[32px] border border-slate-200/80 bg-white/95 p-7 shadow-[0_24px_80px_rgba(15,23,42,0.10)] backdrop-blur-xl sm:p-10">

          <header className="text-center">

            <div className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-4 py-2 text-xs font-bold text-blue-700"><ShieldCheck className="h-4 w-4" aria-hidden="true" />CyberNet Careers</div>

            <h1 id="login-title" className="mt-5 text-4xl font-black tracking-tight text-slate-950">Welcome Back</h1>

            <p className="mt-2 text-sm leading-6 text-slate-500">{permanentLogin ? "Sign in with your permanent Intern ID. Active internship access and eligible post-completion certificate access are verified automatically." : "Sign in with your registered credentials."}</p>

          </header>

          <form onSubmit={submit} className="mt-8 space-y-5" aria-busy={busy}>

          {/^CN-APP-[A-F0-9]{24}$/i.test(identifier.trim()) && <p className="rounded-xl bg-blue-50 p-3 text-xs leading-5 text-blue-800">Use your Applicant ID. Applicant credentials expire 72 hours after original issuance. Password recovery does not extend this deadline.</p>}

            {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-700">{error}{reference && <p className="mt-1 break-all text-xs">Reference: {reference}</p>}</div>}

            <div>

              <label htmlFor="identifier" className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-700"><UserRound className="h-4 w-4 text-blue-600" aria-hidden="true" />Login ID / Username / Email</label>

              <input id="identifier" name="identifier" type="text" value={identifier} onChange={event => { setIdentifier(event.target.value); clearError(); }} placeholder="Enter your ID, username or email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={254} disabled={busy} required className={inputClass} />

            </div>

            <div>

              <label htmlFor="password" className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-700"><LockKeyhole className="h-4 w-4 text-blue-600" aria-hidden="true" />Password</label>

              <div className="relative">

                <input id="password" name="password" type={visible ? "text" : "password"} value={password} onChange={event => { setPassword(event.target.value); clearError(); }} placeholder="Enter your password" autoComplete="current-password" maxLength={128} disabled={busy} required className={`${inputClass} pr-12`} />

                <button type="button" disabled={busy} onClick={() => setVisible(value => !value)} aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible} className="absolute inset-y-0 right-0 flex items-center px-4 text-slate-500 hover:text-blue-600">{visible ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}</button>

              </div>

            </div>

            {recoveryAllowed && <div className="flex justify-end"><button type="button" disabled={busy} onClick={() => { setPassword(""); setVisible(false); setRecoveryOpen(true); }} className="text-sm font-semibold text-blue-700 hover:underline disabled:opacity-50">Forgot password?</button></div>}

            <button type="submit" disabled={busy || remaining > 0} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 px-5 text-sm font-bold text-white shadow-lg disabled:cursor-not-allowed disabled:opacity-60">

              {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Verifying credentials...</> : remaining > 0 ? `Try again in ${remaining}s` : <>Sign in<ArrowRight className="h-4 w-4" aria-hidden="true" /></>}

            </button>

          </form>

          {permanentLogin && <p className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs leading-5 text-blue-800">Completed your internship? Sign in with your existing Intern ID to access eligible certificates. Certificate sessions are limited to 15 minutes and do not reopen internship activities.</p>}

          {recoveryOpen && <RecoveryDialog initialEmail={/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim()) ? identifier.trim() : ""} onClose={() => setRecoveryOpen(false)} />}

          <footer className="mt-6 flex items-center justify-center gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500"><ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />Protected by secure server-managed sessions</footer>

        </div>

        <p className="mt-4 text-center text-xs text-slate-400">© 2026 CyberNet Careers</p>

      </section>

    </main>

  );

}

function LoginContent() {

  const params = useSearchParams();

  const next = params.get("next");

  return <LoginForm key={next ?? ""} next={next} />;

}

export default function LoginPage() {

  return <Suspense fallback={<main className="flex min-h-[100dvh] items-center justify-center bg-slate-50"><div role="status" className="flex items-center gap-3 text-sm text-slate-600"><Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />Loading secure login...</div></main>}><LoginContent /></Suspense>;

}
