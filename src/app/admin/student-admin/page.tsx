"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const API = "/api/admin/student-admin";
type Admin = { adminId: string; fullName?: string; email?: string; role?: string; registrationStatus?: string; isActive?: boolean; isEmailVerified?: boolean; mainAdminApprovalStatus?: string; permissions?: Record<string, boolean>; permissionsVersion: number };
type Result = { success: boolean; message?: string; data?: unknown; permissionKeys?: string[]; pagination?: { totalPages: number }; total?: number };
const label = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());
const approved = (a: Admin) => a.isActive === true && a.isEmailVerified === true && a.registrationStatus === "active" && a.mainAdminApprovalStatus === "approved";
async function request(init?: RequestInit, page = 1): Promise<Result> {
  const response = await fetch(`${API}?page=${page}`, { ...init, credentials: "same-origin", cache: "no-store" });
  const result = await response.json().catch(() => null) as Result | null;
  if (!response.ok || result?.success !== true) throw new Error(result?.message || `Request failed (${response.status}).`);
  return result;
}

export default function StudentAdminManagementPage() {
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [keys, setKeys] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Admin | null>(null);
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const sequence = useRef(0);
  const load = useCallback(async (p: number) => {
    const id = ++sequence.current;
    setLoading(true); setError(""); setSelected(null); setAdmins([]); setKeys([]);
    try {
      const result = await request(undefined, p);
      if (id !== sequence.current) return;
      if (!Array.isArray(result.data) || !Array.isArray(result.permissionKeys) || !result.permissionKeys.every(k => typeof k === "string" && /^[a-zA-Z][a-zA-Z0-9]*$/.test(k) && !["constructor", "prototype"].includes(k))) throw new Error("Invalid permission response.");
      setAdmins(result.data as Admin[]); setKeys(result.permissionKeys); setPages(Math.max(1, result.pagination?.totalPages ?? 1)); setTotal(result.total ?? 0);
    } catch (e) { if (id === sequence.current) setError(e instanceof Error ? e.message : "Unable to load administrators."); }
    finally { if (id === sequence.current) setLoading(false); }
  }, []);
  useEffect(() => {
    const currentSequence = sequence.current;
    const timer = window.setTimeout(() => { void load(page); }, 0);
    return () => { window.clearTimeout(timer); sequence.current = currentSequence + 1; };
  }, [load, page]);
  function select(a: Admin) {
    setSelected(a); setDraft(Object.fromEntries(keys.map(k => [k, a.permissions?.[k] === true]))); setReason(""); setError(""); setNotice("");
  }
  const changes = Object.fromEntries(keys.filter(k => selected && draft[k] !== (selected.permissions?.[k] === true)).map(k => [k, draft[k] === true]));
  const invalidEmail = (draft.manageEmailCenter && (!draft.applications || !draft.internships)) || (draft.sendInternshipInvitations && !draft.manageEmailCenter);
  async function save() {
    if (lock.current || !selected || !approved(selected) || !Number.isSafeInteger(selected.permissionsVersion) || selected.permissionsVersion < 1 || !Object.keys(changes).length || reason.trim().length < 3 || reason.trim().length > 500 || invalidEmail) return;
    lock.current = true; setSaving(true); setError(""); setNotice("");
    try {
      const result = await request({ method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ adminId: selected.adminId, permissions: changes, permissionsVersion: selected.permissionsVersion, reason: reason.trim() }) });
      setNotice(result.message || "Permissions updated. Ask the Student Admin to sign in again.");
      await load(page);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save permissions."); }
    finally { lock.current = false; setSaving(false); }
  }
  return <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 md:p-8">
    <header className="rounded-2xl bg-slate-950 p-6 text-white"><p className="text-xs font-semibold uppercase tracking-widest text-blue-300">CyberNet · Main Admin</p><h1 className="mt-2 text-3xl font-bold">Student Admin Permissions</h1><p className="mt-2 text-sm text-slate-300">Manage authorized access to enrollment, internship operations and email invitations.</p></header>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error}</div>}
    {notice && <div role="status" className="rounded-xl bg-green-50 p-4 text-green-800">{notice}</div>}
    <section className="rounded-xl border bg-white p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Administrators ({total})</h2><button disabled={loading || saving} onClick={() => void load(page)} className="rounded-lg border px-4 py-2 disabled:opacity-50">Refresh</button></div>
    {loading ? <p role="status" className="py-6">Loading administrators…</p> : <div className="mt-4 space-y-2">{admins.length === 0 && <p>No administrators available.</p>}{admins.map(a => <button key={a.adminId} disabled={saving} onClick={() => select(a)} className={`flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-left ${selected?.adminId === a.adminId ? "border-blue-600 bg-blue-50" : "hover:bg-slate-50"}`}><span><strong>{a.fullName || a.adminId}</strong><span className="block text-sm text-slate-600">{a.email} · {a.adminId}</span></span><span className="text-sm">{approved(a) ? "Approved · Active" : "Not eligible"} · {keys.filter(k => a.permissions?.[k] === true).length}/{keys.length}</span></button>)}</div>}
    <div className="mt-4 flex items-center justify-between"><button disabled={loading || saving || page <= 1} onClick={() => setPage(p => p - 1)} className="rounded border px-3 py-2 disabled:opacity-40">Previous</button><span>Page {page} of {pages}</span><button disabled={loading || saving || page >= pages} onClick={() => setPage(p => p + 1)} className="rounded border px-3 py-2 disabled:opacity-40">Next</button></div></section>
    {selected && <section className="space-y-5 rounded-xl border bg-white p-5"><h2 className="text-xl font-bold">Permissions — {selected.fullName || selected.adminId}</h2>{!approved(selected) && <p className="text-amber-800">An active, verified and approved account is required.</p>}
    <fieldset disabled={saving || !approved(selected)} className="space-y-4"><legend className="mb-3 text-sm text-slate-600">Select only the permissions required for this administrator.</legend><div className="grid gap-3 md:grid-cols-2">{keys.map(k => <label key={k} className={`flex items-center gap-3 rounded-lg border p-3 ${k === "manageEmailCenter" || k === "sendInternshipInvitations" ? "border-blue-200 bg-blue-50" : ""}`}><input type="checkbox" checked={draft[k] === true} onChange={e => setDraft(d => ({ ...d, [k]: e.target.checked }))} className="h-5 w-5 accent-blue-600"/><span>{label(k)}</span></label>)}</div>
    {invalidEmail && <p role="alert" className="text-sm text-red-700">Email Center requires Applications and Internships access. Sending invitations also requires Email Center access.</p>}
    <label className="block text-sm font-medium">Reason for permission changes<textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={500} rows={3} className="mt-2 w-full rounded-lg border p-3" placeholder="Explain why these permissions are changing"/></label>
    <div className="flex flex-wrap items-center justify-between gap-3"><span className="text-sm text-slate-600">{Object.keys(changes).length} unsaved changes</span><button disabled={saving || !Object.keys(changes).length || reason.trim().length < 3 || invalidEmail || !Number.isSafeInteger(selected.permissionsVersion) || selected.permissionsVersion < 1} onClick={() => void save()} className="rounded-lg bg-blue-600 px-5 py-3 font-semibold text-white disabled:opacity-40">{saving ? "Saving…" : "Save permissions"}</button></div></fieldset></section>}
  </main>;
}
