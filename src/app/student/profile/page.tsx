"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

const fields = [
  ["phone", "Phone number", 20, "tel"],
  ["collegeName", "College", 200, "text"],
  ["university", "University", 200, "text"],
  ["course", "Course", 120, "text"],
  ["branchStream", "Branch / Stream", 120, "text"],
  ["year", "Graduation year", 50, "text"],
  ["semester", "Semester", 50, "text"],
  ["cgpa", "CGPA", 20, "text"],
  ["linkedinUrl", "LinkedIn", 500, "url"],
  ["githubUrl", "GitHub", 500, "url"],
  ["portfolioUrl", "Portfolio", 500, "url"],
  ["address", "Address", 500, "text"],
  ["city", "City", 100, "text"],
  ["state", "State", 100, "text"],
  ["pincode", "Postal code", 10, "text"],
] as const;

type Field = (typeof fields)[number][0];
type Values = Record<Field, string>;
type RecordData = Record<string, unknown>;

function record(value: unknown): RecordData {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordData : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function valuesOf(profile: RecordData): Values {
  return Object.fromEntries(fields.map(([key]) => [key, text(profile[key])])) as Values;
}

function date(value: unknown): string {
  const parsed = Date.parse(text(value));
  return Number.isFinite(parsed) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(parsed) : "Not available";
}

function validate(key: Field, value: string): string {
  const limit = fields.find(([field]) => field === key)?.[2] ?? 0;
  if (value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) return "Invalid characters or length.";
  if (!value) return "";
  if (key === "phone" && !/^\+?[1-9]\d{6,14}$/.test(value.replace(/[\s()-]/g, ""))) return "Enter a valid phone number.";
  if (key === "year" && (!/^\d{4}$/.test(value) || Number(value) < 2020 || Number(value) > 2050)) return "Enter a year from 2020 to 2050.";
  if (key === "cgpa" && (!/^\d{1,2}(?:\.\d{1,2})?$/.test(value) || Number(value) > 10)) return "Enter a CGPA from 0 to 10.";
  if (key === "pincode" && !/^\d{4,10}$/.test(value)) return "Enter a valid postal code.";
  if (key === "linkedinUrl" || key === "githubUrl" || key === "portfolioUrl") {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.toString().length > limit) return "Use a valid HTTPS URL.";
      if (key === "linkedinUrl" && url.hostname !== "linkedin.com" && !url.hostname.endsWith(".linkedin.com")) return "Use a LinkedIn URL.";
      if (key === "githubUrl" && !["github.com", "www.github.com"].includes(url.hostname)) return "Use a GitHub URL.";
    } catch { return "Enter a valid HTTPS URL."; }
  }
  return "";
}

class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function requestProfile(signal: AbortSignal, updates?: Partial<Values>): Promise<RecordData> {
  const response = await fetch("/api/student/profile", {
    method: updates ? "PUT" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: updates ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" },
    ...(updates ? { body: JSON.stringify(updates) } : {}),
  });
  const payload = record(await response.json().catch(() => null));
  if (!response.ok || payload.success !== true) throw new RequestError(text(payload.message) || "Unable to synchronize your profile.", response.status);
  const profile = record(payload.profile ?? payload.student ?? payload.data);
  if (!text(profile.id) || !text(profile.email)) throw new RequestError("The server returned an incomplete profile.", 502);
  return profile;
}

export default function StudentProfilePage() {
  const [profile, setProfile] = useState<RecordData | null>(null);
  const [form, setForm] = useState<Values>(() => valuesOf({}));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [requiresLogin, setRequiresLogin] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [refreshRequired, setRefreshRequired] = useState(false);
  const active = useRef<AbortController | null>(null);
  const busy = useRef(false);

  const load = useCallback(async () => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    busy.current = true;
    setLoading(true); setError(""); setNotice(""); setRequiresLogin(false);
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const result = await requestProfile(controller.signal);
      if (active.current !== controller) return;
      setProfile(result); setForm(valuesOf(result)); setErrors({}); setRefreshRequired(false);
    } catch (cause) {
      if (active.current !== controller) return;
      setProfile(null);
      setRequiresLogin(cause instanceof RequestError && cause.status === 401);
      setError(controller.signal.aborted ? "Request timed out. Please retry." : cause instanceof Error ? cause.message : "Profile unavailable.");
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) { busy.current = false; setLoading(false); }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => {
      window.clearTimeout(timer);
      const controller = active.current;
      active.current = null;
      controller?.abort();
    };
  }, [load]);

  const original = valuesOf(profile ?? {});
  const dirty = fields.some(([key]) => form[key] !== original[key]);
  const permissions = record(profile?.permissions);
  const capabilities = record(profile?.capabilities);
  const authorization = record(profile?.authorization);
  const canEdit = !!profile && permissions.profile === true && capabilities.profileUpdates === true && profile.dashboardMustChangePassword !== true && !requiresLogin && !refreshRequired;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || busy.current || !dirty) return;
    const updates: Partial<Values> = {};
    const invalid: Partial<Record<Field, string>> = {};
    for (const [key] of fields) {
      if (form[key] === original[key]) continue;
      const value = form[key].normalize("NFKC").trim();
      const message = validate(key, value);
      if (message) invalid[key] = message;
      else if (value !== original[key]) updates[key] = value;
    }
    setErrors(invalid); setNotice(""); setError("");
    if (Object.keys(invalid).length) return;
    if (!Object.keys(updates).length) { setForm(original); return; }
    busy.current = true; setSaving(true);
    const controller = new AbortController();
    active.current = controller;
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const result = await requestProfile(controller.signal, updates);
      if (active.current !== controller) return;
      setProfile(result); setForm(valuesOf(result)); setNotice("Profile updated successfully.");
    } catch (cause) {
      if (active.current !== controller) return;
      const status = cause instanceof RequestError ? cause.status : 0;
      setRequiresLogin(status === 401);
      setRefreshRequired(status === 0 || status === 401 || status === 403 || status === 409 || status === 423 || status >= 500);
      setError(controller.signal.aborted ? "Save outcome is uncertain. Reload your profile before retrying." : cause instanceof Error ? cause.message : "Unable to save profile.");
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) { busy.current = false; setSaving(false); }
    }
  }

  const inputClass = "w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60";
  const panel = "rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6";
  const plan = record(profile?.selectedPlan);

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div><p className="text-xs font-semibold uppercase tracking-widest text-blue-400">Student workspace</p><h1 className="mt-2 text-3xl font-bold">My Profile</h1><p className="mt-2 text-sm text-slate-400">Manage your information and review your verified enrollment.</p></div>
          <Link href="/student/dashboard" className="rounded-xl border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800">Back to dashboard</Link>
        </header>
        {error && <div role="alert" className="rounded-xl border border-red-900 bg-red-950/40 p-4 text-sm text-red-200">{error} {requiresLogin ? <Link className="ml-2 underline" href="/login?next=%2Fstudent%2Fprofile">Sign in again</Link> : <button type="button" disabled={loading || saving} onClick={() => { if (!dirty || window.confirm("Discard unsaved changes and reload?")) void load(); }} className="ml-2 underline">Reload profile</button>}</div>}
        {notice && <div role="status" className="rounded-xl border border-emerald-800 bg-emerald-950/40 p-4 text-sm text-emerald-200">{notice}</div>}
        {loading ? <div role="status" className={panel}>Loading verified profile…</div> : profile && <>
          <section className={panel}>
            <h2 className="text-lg font-semibold">Verified identity</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[["Full name", text(profile.fullName)], ["Registered email", text(profile.email)], ["Email verification", profile.emailVerified === true ? "Verified" : "Not verified"], ["Student ID", text(profile.studentId)], ["Permanent Intern ID", text(profile.permanentInternId)], ["Application ID", text(profile.applicationId)]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl bg-slate-950 p-4"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 break-words text-sm font-medium">{value || "Not available"}</p></div>)}
            </div>
            <p className="mt-4 text-xs text-slate-400">Identity and enrollment details are managed through authorized administrative workflows.</p>
          </section>
          <section className={panel}>
            <h2 className="text-lg font-semibold">Internship & authorization</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[["Domain", text(profile.internshipDomain)], ["Selected plan", text(plan.name)], ["Duration", typeof plan.durationDays === "number" ? `${plan.durationDays} days` : ""], ["Plan fee", typeof plan.amount === "number" ? `₹${plan.amount.toLocaleString("en-IN")}` : ""], ["Internship start", date(profile.internshipStartedAt)], ["Internship end / credential validity", date(profile.internshipEndsAt)], ["Main Admin approval", authorization.mainAdminApproved === true ? "Approved" : "Not confirmed"], ["Assessment", authorization.assessmentPassed === true ? "Passed" : "Not confirmed"], ["Payment", authorization.paymentVerified === true ? "Verified" : "Not confirmed"], ["Student Admin approval", authorization.studentOperationsApproved === true ? "Approved" : "Not confirmed"], ["Dashboard access", record(profile.flow).dashboardAccessAllowed === true ? "Authorized" : "Restricted"], ["Internship status", text(profile.internshipStatus)]].map(([label, value]) => <div key={label} className="min-w-0 rounded-xl bg-slate-950 p-4"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 break-words text-sm font-medium capitalize">{value || "Not available"}</p></div>)}
            </div>
            {profile.dashboardMustChangePassword === true && <p className="mt-4 text-sm text-amber-300">Your initial dashboard password must be changed before training access is enabled.</p>}
          </section>
          <form onSubmit={submit} className={panel}>
            <h2 className="text-lg font-semibold">Personal & academic information</h2>
            <p className="mt-1 text-sm text-slate-400">Only permitted profile fields can be edited.</p>
            {!canEdit && <p className="mt-3 text-sm text-amber-300">Profile editing is currently restricted. Reload or contact support if this persists.</p>}
            <fieldset disabled={!canEdit || saving} className="mt-6 grid gap-5 md:grid-cols-2">
              {fields.map(([key, label, limit, type]) => <div key={key} className={key === "address" ? "md:col-span-2" : ""}><label htmlFor={key} className="mb-2 block text-sm text-slate-300">{label}</label><input id={key} name={key} type={type} maxLength={limit} value={form[key]} aria-invalid={!!errors[key]} aria-describedby={errors[key] ? `${key}-error` : undefined} onChange={event => { setForm(previous => ({ ...previous, [key]: event.target.value })); setErrors(previous => ({ ...previous, [key]: undefined })); setNotice(""); }} className={inputClass}/>{errors[key] && <p id={`${key}-error`} className="mt-1 text-xs text-red-300">{errors[key]}</p>}</div>)}
            </fieldset>
            <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-800 pt-5"><button type="button" disabled={!dirty || saving} onClick={() => { setForm(original); setErrors({}); setNotice(""); }} className="rounded-xl border border-slate-700 px-5 py-3 text-sm disabled:opacity-40">Discard changes</button><button type="submit" disabled={!canEdit || !dirty || saving} className="rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold hover:bg-blue-500 disabled:opacity-40">{saving ? "Saving…" : "Save profile"}</button></div>
          </form>
        </>}
      </div>
    </main>
  );
}
