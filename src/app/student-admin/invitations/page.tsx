"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

const API = "/api/student-admin/invitations";
const TEMPLATE = "INTERNSHIP_APPLICATION_OPEN";
type Result = { email: string; status: "sent" | "queued" | "failed" | "skipped"; message: string };
type Config = { enabled: boolean; template: string; subject: string; limits: { maxRecipients: number; dailyAdministratorRecipients: number } };
type Batch = { key: string; emails: string[] };
type Reply = { success?: boolean; requestId?: string; message?: string; data?: { requestId?: string; results?: Result[]; status?: string } };
const panel = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const primary = "rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50";
const secondary = "rounded-xl border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";

function validEmail(email: string) {
  const parts = email.split("@");
  if (parts.length !== 2 || email.length > 254) return false;
  const [local, domain] = parts;
  return local.length > 0 && local.length <= 64 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) && !local.startsWith(".") && !local.endsWith(".") && !local.includes("..") && domain.split(".").length >= 2 && domain.split(".").every(v => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(v)) && /\.(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i.test(domain);
}

async function request(url: string, options?: RequestInit): Promise<Reply> {
  const response = await fetch(url, { ...options, credentials: "same-origin", cache: "no-store" });
  const body = await response.json();
  if (!body || typeof body !== "object") throw new Error("Invalid server response.");
  if (!response.ok || body.success !== true) throw new Error(typeof body.message === "string" ? body.message : `Request failed (${response.status}).`);
  return body;
}

export default function InvitationsPage() {
  const [config, setConfig] = useState<Config | null>(null);
  const [loading, setLoading] = useState(true);
  const [raw, setRaw] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [reference, setReference] = useState("");
  const [lookup, setLookup] = useState("");
  const [pending, setPending] = useState<Batch | null>(null);
  const lock = useRef(false);
  const tokens = useMemo(() => raw.split(/[\s,;]+/).map(v => v.trim().toLowerCase()).filter(Boolean), [raw]);
  const emails = useMemo(() => [...new Set(tokens)].sort(), [tokens]);
  const invalid = emails.filter(v => !validEmail(v));
  const limit = config?.limits.maxRecipients ?? 0;
  const ready = Boolean(config?.enabled && config.template === TEMPLATE && emails.length && emails.length <= limit && !invalid.length && consent && !pending && !busy);
  useEffect(() => {
    const controller = new AbortController();
    fetch(API, { credentials: "same-origin", cache: "no-store", signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok || body.success !== true) throw new Error(body.message || "Access unavailable.");
      const data = body.data as Config;
      if (!data || data.template !== TEMPLATE || typeof data.enabled !== "boolean" || !Number.isSafeInteger(data.limits?.maxRecipients) || data.limits.maxRecipients < 1 || data.limits.maxRecipients > 50) throw new Error("Invalid invitation configuration.");
      if (!controller.signal.aborted) setConfig(data);
    }).catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Unable to load invitations."); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);
  async function dispatch(batch: Batch) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setNotice(""); setPending(batch);
    try {
      const reply = await request(API, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": batch.key }, body: JSON.stringify({ action: "send-invitations", template: TEMPLATE, emails: batch.emails, consentConfirmed: true }) });
      if (!Array.isArray(reply.data?.results)) throw new Error("Batch results unavailable. Check the same request again.");
      setResults(reply.data.results); setReference(reply.data.requestId || reply.requestId || ""); setNotice(reply.message || "Batch processed."); setPending(null); setRaw(""); setConsent(false);
    } catch (e) { setError(`${e instanceof Error ? e.message : "Request failed."} Recheck using the same batch key; do not create a duplicate batch.`); }
    finally { lock.current = false; setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || lock.current) return;
    if (!window.confirm(`Send internship invitations to ${emails.length} authorized recipients?`)) return;
    if (!globalThis.crypto?.randomUUID) { setError("A secure browser context is required."); return; }
    setResults([]); setReference(""); void dispatch({ key: crypto.randomUUID(), emails });
  }
  async function checkBatch() {
    if (lock.current || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lookup.trim())) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try { const reply = await request(`${API}?requestId=${encodeURIComponent(lookup.trim())}`); setResults(reply.data?.results ?? []); setReference(reply.data?.requestId || lookup.trim()); setNotice(`Batch status: ${reply.data?.status || "Unknown"}`); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to retrieve batch."); }
    finally { lock.current = false; setBusy(false); }
  }
  return <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 sm:p-6">
    <header><p className="text-sm font-semibold text-blue-700">Student Operations / Communications</p><h1 className="mt-2 text-3xl font-bold">Internship Email Center</h1><p className="mt-2 text-slate-600">Send official internship application invitations to authorized students.</p></header>
    {loading && <p role="status">Checking administrator access…</p>}
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error}</div>}
    {notice && <div role="status" className="rounded-xl bg-blue-50 p-4 text-blue-900">{notice}</div>}
    {config && <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{(["sent", "queued", "failed", "skipped"] as const).map(status => <section key={status} className={panel}><p className="capitalize text-sm text-slate-600">{status === "sent" ? "Provider accepted" : status}</p><p className="mt-2 text-3xl font-bold">{results.filter(r => r.status === status).length}</p></section>)}</div>
      {!config.enabled && <p role="status" className="rounded-xl bg-amber-50 p-4 text-amber-900">Invitation sending is disabled by server configuration.</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={submit} className={`${panel} space-y-4`}><h2 className="text-xl font-bold">Create invitation batch</h2><p className="text-sm text-slate-600">Maximum {limit} recipients per batch. Daily administrator limit: {config.limits.dailyAdministratorRecipients}.</p>
          <label htmlFor="recipients" className="block font-semibold">Student email addresses</label><textarea id="recipients" value={raw} onChange={e => { setRaw(e.target.value); setConsent(false); }} disabled={busy || !!pending} maxLength={20000} rows={9} placeholder="student@example.com" className="w-full rounded-xl border border-slate-300 p-3" />
          <p className="text-sm text-slate-600">{emails.length} unique · {tokens.length - emails.length} duplicates removed · {invalid.length} invalid</p>
          {invalid.length > 0 && <p className="break-all text-sm text-red-700">Invalid: {invalid.slice(0, 5).join(", ")}</p>}
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} disabled={busy || !!pending} className="mt-1"/>I confirm these recipients have authorized internship communications and the application campaign is currently open.</label>
          <button type="submit" disabled={!ready} className={primary}>{busy ? "Processing…" : `Send ${emails.length} invitation(s)`}</button>
          {pending && <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm"><p>Unresolved batch. Keep this page open and recheck using the original key.</p><button type="button" className={secondary} disabled={busy || !config.enabled} onClick={() => void dispatch(pending)}>Recheck same batch</button></div>}
        </form>
        <section className={`${panel} space-y-4`}><h2 className="text-xl font-bold">Email preview</h2><p className="break-words text-sm text-slate-600">Subject: {config.subject}</p><div className="overflow-hidden rounded-2xl border border-slate-200 text-center"><div className="bg-[#08142d] p-8 text-white"><div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-blue-600 text-2xl font-bold">CN</div><h3 className="text-2xl font-bold">CyberNet Technology</h3><p className="mt-2 text-xs tracking-widest text-blue-300">CAREERS &amp; INTERNSHIPS</p></div><div className="space-y-5 p-6"><p className="text-xs font-bold tracking-widest text-blue-700">APPLICATIONS ARE OPEN</p><h3 className="text-2xl font-bold">Internship Applications Are Open!</h3><p className="font-semibold">Hello Student,</p><p className="text-slate-600">We are pleased to announce that internship applications are now open at CyberNet Technology.</p><p className="text-slate-600">Take the next step in your professional journey and submit your internship application today.</p><span className="inline-block rounded-xl bg-blue-600 px-6 py-4 font-bold text-white">Apply for Internship →</span><p className="text-xs text-slate-500">Applications are subject to eligibility review and the official selection process.</p><p className="text-xs text-slate-500">Unsubscribe from internship invitations</p></div></div><p className="text-xs text-slate-500">Illustrative preview. The server supplies the official application and unsubscribe links.</p></section>
      </div>
      <section className={`${panel} space-y-4`}><h2 className="text-xl font-bold">Batch results</h2><div className="flex flex-wrap gap-2"><input aria-label="Batch request ID" value={lookup} onChange={e => setLookup(e.target.value)} maxLength={36} placeholder="Batch request ID" className="min-w-0 flex-1 rounded-xl border border-slate-300 p-3"/><button type="button" className={secondary} disabled={busy || !lookup.trim()} onClick={() => void checkBatch()}>Find batch</button></div>{reference && <p className="break-all text-sm">Batch reference: {reference}</p>}<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-3">Recipient</th><th className="p-3">Status</th><th className="p-3">Details</th></tr></thead><tbody>{results.map((r, i) => <tr key={`${r.email}-${i}`} className="border-b"><td className="p-3">{r.email}</td><td className="p-3 capitalize font-medium">{r.status}</td><td className="p-3">{r.message}</td></tr>)}</tbody></table>{!results.length && <p className="p-4 text-sm text-slate-500">No batch results loaded.</p>}</div><p className="text-xs text-slate-500">Provider acceptance does not confirm inbox delivery.</p></section>
    </>}
  </main>;
}
