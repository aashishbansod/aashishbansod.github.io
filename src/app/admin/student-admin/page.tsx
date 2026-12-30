"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const API = "/api/admin/student-admins";
const actions = ["approve", "reject", "revoke", "suspend", "restore", "update-permissions", "revoke-sessions"] as const;
type Action = typeof actions[number];
type Admin = { adminId: string; fullName?: string; email?: string; registrationStatus?: string; isActive?: boolean; isEmailVerified?: boolean; mainAdminApprovalStatus?: string; permissions?: Record<string, boolean>; effectivePermissions?: Record<string, boolean>; permissionsVersion: number; sessionVersion: number; security?: { accountLocked?: boolean; lockedUntil?: string; requiresPasswordChange?: boolean } };
const reserved = ["issueInternshipCertificates", "revokeInternshipCertificates"];
const dependencies: Record<string, string[]> = { reviewVerifiedPayments: ["payments"], approveInternships: ["students", "internships", "payments", "reviewVerifiedPayments"], rejectInternships: ["students", "internships"], generateDashboardCredentials: ["students", "internships", "approveInternships"], activateStudentDashboard: ["dashboard", "generateDashboardCredentials"], suspendStudentDashboard: ["students"], manageInternshipTasks: ["internships"], manageInternshipProjects: ["internships"], reviewCertificates: ["certificates"], manageInternshipAssessments: ["internships"], evaluateInternshipAssessments: ["manageInternshipAssessments"], manageInternshipCoding: ["internships"], evaluateInternshipCoding: ["manageInternshipCoding"], evaluateInternshipTasks: ["manageInternshipTasks"], evaluateInternshipProjects: ["manageInternshipProjects"], manageMentorConnect: ["students", "internships"], manageInternshipPlacement: ["students", "internships"], manageEmailCenter: ["applications", "internships"], sendInternshipInvitations: ["manageEmailCenter"] };
const label = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/-/g, " ").replace(/^./, c => c.toUpperCase());
const active = (a: Admin) => a.isActive === true && a.isEmailVerified === true && a.registrationStatus === "active";
function allowed(a: Admin, action: Action) {
  switch (action) {
    case "approve": return active(a) && ["pending", "rejected", "revoked"].includes(a.mainAdminApprovalStatus ?? "");
    case "reject": return a.mainAdminApprovalStatus === "pending";
    case "revoke": return a.mainAdminApprovalStatus === "approved";
    case "suspend": return active(a);
    case "restore": return a.isEmailVerified === true && a.registrationStatus === "suspended";
    case "update-permissions": return active(a) && a.mainAdminApprovalStatus === "approved";
    case "revoke-sessions": return true;
  }
}
const validVersion = (n: unknown, min: number) => typeof n === "number" && Number.isSafeInteger(n) && n >= min && n < Number.MAX_SAFE_INTEGER;
function validRow(a: unknown): a is Admin {
  if (!a || typeof a !== "object") return false;
  const r = a as Admin;
  return typeof r.adminId === "string" && /^[A-Z0-9][A-Z0-9_-]{3,39}$/.test(r.adminId) && validVersion(r.permissionsVersion, 1) && validVersion(r.sessionVersion, 0);
}
async function request(path: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store", signal: controller.signal });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.success !== true) throw new Error(typeof result?.message === "string" ? result.message : `Request failed (${response.status}).`);
    return result;
  } finally { window.clearTimeout(timer); }
}
const button = "rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold disabled:opacity-40";
export default function StudentAdminManagementPage() {
  const [rows, setRows] = useState<Admin[]>([]);
  const [keys, setKeys] = useState<string[]>([]);
  const [blocked, setBlocked] = useState<string[]>(reserved);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Admin | null>(null);
  const [action, setAction] = useState<Action>("update-permissions");
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [freshAt, setFreshAt] = useState(0);
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const sequence = useRef(0);
  const load = useCallback(async (p: number) => {
    const id = ++sequence.current;
    setLoading(true); setError(""); setSelected(null); setRows([]); setKeys([]); setFreshAt(0);
    try {
      const result = await request(`${API}?page=${p}`);
      if (id !== sequence.current) return;
      if (!Array.isArray(result.data) || !result.data.every(validRow) || new Set(result.data.map((r: Admin) => r.adminId)).size !== result.data.length || !Array.isArray(result.permissionKeys) || !result.permissionKeys.length || !result.permissionKeys.every((k: unknown) => typeof k === "string" && /^[a-zA-Z][a-zA-Z0-9]*$/.test(k) && !["constructor", "prototype"].includes(k)) || new Set(result.permissionKeys).size !== result.permissionKeys.length || !Array.isArray(result.reservedPermissions) || !reserved.every(k => result.reservedPermissions.includes(k)) || !validVersion(result.total, 0) || !validVersion(result.pagination?.totalPages, 0) || result.pagination?.page !== p) throw new Error("Invalid management API response.");
      setRows(result.data); setKeys(result.permissionKeys); setBlocked([...new Set<string>([...reserved, ...result.reservedPermissions.filter((k: unknown) => typeof k === "string")])]); setPages(Math.max(1, result.pagination.totalPages)); setTotal(result.total); setFreshAt(Date.now()); setUncertain(false);
    } catch (e) { if (id === sequence.current) setError(e instanceof Error ? e.message : "Unable to load accounts."); }
    finally { if (id === sequence.current) setLoading(false); }
  }, []);
  useEffect(() => {
    const sequenceRef = sequence;
    const timeout = window.setTimeout(() => { void load(page); }, 0);
    return () => { window.clearTimeout(timeout); sequenceRef.current++; };
  }, [load, page]);
  const permissionAction = action === "approve" || action === "update-permissions";
  const changed = keys.filter(k => draft[k] !== (selected?.permissions?.[k] === true));
  const dirty = !!selected && (reason.length > 0 || changed.length > 0 || confirmed);
  useEffect(() => { if (!dirty && !saving) return; const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; }; window.addEventListener("beforeunload", guard); return () => window.removeEventListener("beforeunload", guard); }, [dirty, saving]);
  function discard() { return !dirty || window.confirm("Discard unsaved management changes?"); }
  function select(a: Admin) {
    if (lock.current || !discard()) return;
    setSelected(a); setAction(actions.find(x => allowed(a, x)) ?? "revoke-sessions"); setDraft(Object.fromEntries(keys.map(k => [k, !blocked.includes(k) && a.permissions?.[k] === true]))); setReason(""); setConfirmed(false); setError(""); setNotice("");
  }
  const issues = permissionAction ? [...(!draft.dashboard ? ["Dashboard permission is required."] : []), ...keys.flatMap(k => draft[k] ? (dependencies[k] ?? []).filter(d => !draft[d]).map(d => `${label(k)} requires ${label(d)}.`) : [])] : [];
  const validReason = reason.trim().length >= 10 && reason.trim().length <= 500 && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(reason.trim());
  const canSave = !!selected && allowed(selected, action) && !loading && !saving && !uncertain && confirmed && validReason && !issues.length && (action !== "update-permissions" || changed.length > 0);
  async function save() {
    if (!canSave || !selected || lock.current) return;
    if (!navigator.onLine || Date.now() - freshAt > 120000) { setError("Refresh account details before submitting."); return; }
    lock.current = true; setSaving(true); setError(""); setNotice("");
    try {
      const permissions = Object.fromEntries(keys.map(k => [k, !blocked.includes(k) && draft[k] === true]));
      const result = await request(API, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ adminId: selected.adminId, action, expectedPermissionsVersion: selected.permissionsVersion, expectedSessionVersion: selected.sessionVersion, reason: reason.trim(), ...(permissionAction ? { permissions } : {}) }) });
      if (result.data?.adminId !== selected.adminId || result.data?.action !== action || result.data?.sessionsRevoked !== true) throw new Error("Account update confirmation could not be verified.");
      setNotice("Account updated. Existing sessions revoked. Student Admin must sign in again."); setReason(""); setConfirmed(false); await load(page);
    } catch (e) { setUncertain(true); setError(`${e instanceof Error ? e.message : "Update failed."} Refresh account state before retrying.`); }
    finally { lock.current = false; setSaving(false); }
  }
  const visible = rows.filter(a => `${a.adminId} ${a.fullName ?? ""} ${a.email ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 md:p-8">
    <header className="rounded-3xl bg-gradient-to-br from-blue-950 to-blue-700 p-8 text-white"><p className="text-xs font-bold uppercase tracking-widest text-blue-200">CyberNet · Main Admin</p><h1 className="mt-3 text-3xl font-bold">Student Admin Management</h1><p className="mt-2 text-blue-100">Approve accounts, delegate access and control active sessions.</p></header>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error}</div>}{notice && <div role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-800">{notice}</div>}
    <section className="grid gap-3 sm:grid-cols-3">{[["Total accounts", total], ["Approved on this page", rows.filter(a => active(a) && a.mainAdminApprovalStatus === "approved").length], ["Pending on this page", rows.filter(a => a.mainAdminApprovalStatus === "pending").length]].map(([name, count]) => <div key={name} className="rounded-2xl border border-blue-100 bg-white p-5"><p className="text-sm text-slate-500">{name}</p><p className="mt-2 text-3xl font-bold text-blue-900">{count}</p></div>)}</section>
    <section className="rounded-2xl border bg-white p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Administrator directory</h2><button className={button} disabled={loading || saving} onClick={() => { if (discard()) void load(page); }}>Refresh</button></div><input aria-label="Search current page" placeholder="Search current page" maxLength={120} value={search} onChange={e => setSearch(e.target.value)} className="my-4 w-full rounded-xl border p-3"/>
    {loading ? <p role="status">Loading accounts…</p> : <div className="space-y-2">{!visible.length && <p>No matching accounts.</p>}{visible.map(a => <button key={a.adminId} disabled={saving || uncertain} onClick={() => select(a)} className={`flex w-full flex-wrap justify-between gap-3 rounded-xl border p-4 text-left ${selected?.adminId === a.adminId ? "border-blue-600 bg-blue-50" : "hover:bg-slate-50"}`}><span><strong>{a.fullName || a.adminId}</strong><span className="block text-sm text-slate-500">{a.email} · {a.adminId}</span></span><span className="text-sm">{label(a.mainAdminApprovalStatus ?? "unknown")} · {label(a.registrationStatus ?? "unknown")}</span></button>)}</div>}
    <div className="mt-5 flex items-center justify-between"><button className={button} disabled={loading || saving || page <= 1} onClick={() => { if (discard()) setPage(p => p - 1); }}>Previous</button><span>Page {page} of {pages}</span><button className={button} disabled={loading || saving || page >= pages} onClick={() => { if (discard()) setPage(p => p + 1); }}>Next</button></div></section>
    {selected && <section className="space-y-5 rounded-2xl border bg-white p-6"><h2 className="text-xl font-bold">Manage {selected.fullName || selected.adminId}</h2><p className="text-sm text-slate-500">Permission version {selected.permissionsVersion} · Session version {selected.sessionVersion}</p><fieldset disabled={saving || loading || uncertain} className="space-y-5"><label className="block font-medium">Management action<select className="mt-2 w-full rounded-xl border p-3" value={action} onChange={e => { setAction(e.target.value as Action); setConfirmed(false); }}>{actions.filter(a => allowed(selected, a)).map(a => <option key={a} value={a}>{label(a)}</option>)}</select></label>
    {action === "restore" && <p className="rounded-xl bg-amber-50 p-3 text-amber-900">Restoration returns the account to pending approval. Permissions must be assigned again.</p>}
    {permissionAction && <><p className="text-sm text-slate-600">Assign minimum required access. Certificate issuance and revocation remain exclusive to Main Admin.</p><div className="grid gap-3 md:grid-cols-2">{keys.map(k => <label key={k} className="flex items-center gap-3 rounded-xl border p-3"><input type="checkbox" className="h-5 w-5 accent-blue-600" disabled={blocked.includes(k)} checked={!blocked.includes(k) && draft[k] === true} onChange={e => { setDraft(d => ({ ...d, [k]: e.target.checked })); setConfirmed(false); }}/><span>{label(k)}{blocked.includes(k) && <small className="block text-slate-500">Main Admin only</small>}{selected.effectivePermissions?.[k] === true && <small className="block text-blue-700">Currently effective</small>}</span></label>)}</div>{issues.length > 0 && <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{issues.map(i => <p key={i}>{i}</p>)}</div>}</>}
    <label className="block font-medium">Review reason (10–500 characters)<textarea rows={3} maxLength={500} value={reason} onChange={e => { setReason(e.target.value); setConfirmed(false); }} className="mt-2 w-full rounded-xl border p-3"/></label><label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="mt-1 accent-blue-600"/>I authorize this account change and understand that existing sessions will be revoked.</label><button disabled={!canSave} onClick={() => void save()} className="rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-40">{saving ? "Updating…" : label(action)}</button></fieldset></section>}
  </main>;
}
