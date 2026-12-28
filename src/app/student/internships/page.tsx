"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight, BadgeCheck, BriefcaseBusiness, Check, ChevronDown, Clock3,
  Code2, CreditCard, Database, Laptop, LoaderCircle, LockKeyhole, MapPin,
  RefreshCw, Search, ShieldCheck, Sparkles, X,
} from "lucide-react";
type PlanCode = "ONE_MONTH" | "THREE_MONTHS" | "SIX_MONTHS";
type Profile = {
  studentId?: string;
  flowVersion?: number;
  applicantId?: string;
  applicationDomain?: string;
  selectionAssessmentDomain?: string;
  fullName?: string;
  email?: string;
  dateOfBirth?: string | null;
  internshipId?: string;
  internshipPlanCode?: string;
  applicationStatus?: string;
  adminApprovalStatus?: string;
  assessmentStatus?: string;
  assessmentPassed?: boolean;
  resultStatus?: string;
  internshipApplicationAllowed?: boolean;
  assessmentDomain?: string;
  internshipDomain?: string;
  domain?: string;
  selectedDomain?: string;
  selectedInternshipDomain?: string;
  internshipTrack?: string;
  internshipSelectionWindowStartedAt?: string | Date | null;
  internshipSelectionDeadlineAt?: string | Date | null;
  internshipSelectionExpiredAt?: string | Date | null;
  internshipSelectionWindowExpired?: boolean;
  paymentStatus?: string;
  paymentId?: string | null;
  paymentReconciliationRequired?: boolean;
  paymentVerified?: boolean;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  checkoutRevision?: number;
  flow?: { selectionAllowed?: boolean; canChangePlan?: boolean; checkoutAllowed?: boolean; canResumeCheckout?: boolean; hasExistingOrder?: boolean; checkoutExpired?: boolean; checkoutClosureRequired?: boolean; reconciliationRequired?: boolean; paymentVerified?: boolean; selectionWindowExpired?: boolean; remainingSeconds?: number };
};
type Eligibility = { eligible: boolean; canCancelCheckout?: boolean; checkoutClosureRequired?: boolean; applicationApproved?: boolean; assessmentPassed?: boolean; internshipApplicationAllowed?: boolean; reasonCode?: string; eligibilityBlocker?: string; reason?: string; paymentReady?: boolean; canResumeCheckout?: boolean; reconciliationRequired?: boolean; requiresRefresh?: boolean };
type CheckoutState = { orderId: string; revision: number | null; exists: boolean; canCancel: boolean; canResume: boolean; remaining: number; received: number };
type RawPlan = {
  internshipId?: string; planCode?: string; duration?: string; durationMonths?: number | string;
  price?: number | string; priceInPaise?: number | string; currency?: string; stipend?: string | number;
};
type RawProgram = {
  _id?: string; id?: string; title?: string; name?: string; description?: string;
  domain?: string; assessmentDomain?: string; mode?: string; location?: string;
  currency?: string; skills?: unknown; technologies?: unknown; status?: string;
  isActive?: boolean; isPublic?: boolean; isSelectable?: boolean; plans?: RawPlan[];
  planCode?: string; duration?: string; durationMonths?: number | string;
  price?: number | string; priceInPaise?: number | string; stipend?: string | number;
};
type Plan = { internshipId: string; planCode: PlanCode; duration: string; months: 1 | 3 | 6; price: number; currency: string; stipend?: string | number };
type Program = { id: string; title: string; description: string; domain: string; mode: string; location: string; skills: string[]; technologies: string[]; plans: Plan[] };
type Payload = { success?: boolean; message?: string; error?: string; data?: unknown; student?: unknown; profile?: unknown; internships?: unknown; items?: unknown; results?: unknown };
const PLAN_ORDER: PlanCode[] = ["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"];
const PLAN_INFO: Record<PlanCode, { label: string; months: 1 | 3 | 6; price: number; tier: string }> = {
  ONE_MONTH: { label: "1 Month", months: 1, price: 499, tier: "Starter" },
  THREE_MONTHS: { label: "3 Months", months: 3, price: 999, tier: "Standard" },
  SIX_MONTHS: { label: "6 Months", months: 6, price: 1699, tier: "Advanced" },
};
const normalizeDomain = (value: string) => value.normalize("NFKC").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 150);
function assignedDomainFor(p: Profile): string {
  const domain = str(p.applicationDomain) || str(p.selectionAssessmentDomain) || str(p.assessmentDomain) || str(p.internshipTrack) || str(p.selectedInternshipDomain) || str(p.internshipDomain) || str(p.selectedDomain) || str(p.domain);
  const key = normalizeDomain(domain);
  const evidence = [p.applicationDomain, p.selectionAssessmentDomain, p.assessmentDomain, p.internshipTrack].map(str).filter(Boolean);
  if (!key || evidence.some(value => normalizeDomain(value) !== key)) return "";
  if (p.flowVersion === 2 && (!str(p.applicantId) || !str(p.selectionAssessmentDomain))) return "";
  return domain;
}
const str = (v: unknown) => typeof v === "string" ? v.trim() : "";
const status = (v: unknown) => str(v).toLowerCase().replace(/_/g, "-");
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const list = (v: unknown): string[] => Array.isArray(v)
  ? [...new Set(v.map(str).filter(Boolean))]
  : typeof v === "string" ? [...new Set(v.split(",").map(s => s.trim()).filter(Boolean))] : [];
function getError(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== "object") return fallback;
  const p = payload as Payload;
  return str(p.message) || str(p.error) || fallback;
}
function getProfile(payload: unknown): Profile | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Payload;
  const d = p.data;
  if (d && typeof d === "object") {
    const x = d as Record<string, unknown>;
    if (x.student && typeof x.student === "object") return x.student as Profile;
    if (x.profile && typeof x.profile === "object") return x.profile as Profile;
    return d as Profile;
  }
  if (p.student && typeof p.student === "object") return p.student as Profile;
  if (p.profile && typeof p.profile === "object") return p.profile as Profile;
  return payload as Profile;
}
function getPrograms(payload: unknown): RawProgram[] {
  if (Array.isArray(payload)) return payload as RawProgram[];
  if (!payload || typeof payload !== "object") return [];
  const p = payload as Record<string, unknown>;
  for (const candidate of [p.internships, p.items, p.results, p.data]) {
    if (Array.isArray(candidate)) return candidate as RawProgram[];
    if (candidate && typeof candidate === "object") {
      const n = candidate as Record<string, unknown>;
      for (const nested of [n.internships, n.items, n.results, n.data]) {
        if (Array.isArray(nested)) return nested as RawProgram[];
      }
    }
  }
  return [];
}
function resolvePlan(v: unknown, months: unknown): PlanCode | null {
  const c = str(v).toUpperCase().replace(/[\s-]+/g, "_");
  const m = num(months);
  const code = ["ONE_MONTH", "1_MONTH", "1M"].includes(c) ? "ONE_MONTH" : ["THREE_MONTHS", "3_MONTHS", "3M"].includes(c) ? "THREE_MONTHS" : ["SIX_MONTHS", "6_MONTHS", "6M"].includes(c) ? "SIX_MONTHS" : null;
  if (c && !code) return null;
  if (code) return months == null || m === PLAN_INFO[code].months ? code : null;
  if (m === 1) return "ONE_MONTH";
  if (m === 3) return "THREE_MONTHS";
  if (m === 6) return "SIX_MONTHS";
  return null;
}
function normalizeProgram(r: RawProgram, official: Map<PlanCode, number>): Program | null {
  if (!r || typeof r !== "object") return null;
  const s = status(r.status);
  if (r.isActive === false || r.isPublic === false || r.isSelectable === false || (s && s !== "active")) return null;
  const id = str(r._id) || str(r.id);
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  const currency = str(r.currency) || "INR";
  if (currency !== "INR") return null;
  const source = Array.isArray(r.plans) && r.plans.length ? r.plans : [{
    internshipId: id, planCode: r.planCode, duration: r.duration, durationMonths: r.durationMonths,
    price: r.price, priceInPaise: r.priceInPaise, currency, stipend: r.stipend,
  }];
  const map = new Map<PlanCode, Plan>();
  for (const p of source) {
    if (!p || typeof p !== "object") continue;
    const code = resolvePlan(p.planCode, p.durationMonths);
    if (!code || map.has(code) || !official.has(code)) continue;
    const price = official.get(code)!;
    const advertised = num(p.price);
    const paise = num(p.priceInPaise);
    if ((advertised === null && paise === null) || (advertised !== null && advertised !== price) || (paise !== null && paise !== price * 100) || (p.currency && p.currency !== "INR")) continue;
    const planId = str(p.internshipId) || id;
    if (!/^[a-f0-9]{24}$/i.test(planId)) continue;
    const config = PLAN_INFO[code];
    map.set(code, {
      internshipId: planId,
      planCode: code,
      duration: config.label,
      months: config.months,
      price,
      currency: "INR",
      stipend: p.stipend,
    });
  }
  const plans = PLAN_ORDER.flatMap(code => map.has(code) ? [map.get(code)!] : []);
  if (!plans.length) return null;
  return {
    id, title: str(r.title) || str(r.name) || "Internship Program",
    description: str(r.description) || "Build practical skills through structured tasks and projects.",
    domain: str(r.domain) || str(r.assessmentDomain) || "Technology",
    mode: str(r.mode) || "Remote", location: str(r.location) || "Online",
    skills: list(r.skills), technologies: list(r.technologies), plans,
  };
}
function approved(p: Profile) {
  return status(p.applicationStatus) === "approved" && status(p.adminApprovalStatus) === "approved";
}
function passed(p: Profile) {
  return p.assessmentPassed === true && ["passed", "evaluated", "completed"].includes(status(p.assessmentStatus)) && status(p.resultStatus) === "passed";
}
function money(n: number, currency = "INR") {
  try { return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(n); }
  catch { return `${currency} ${Math.round(n).toLocaleString("en-IN")}`; }
}
function modeName(m: string) {
  const v = m.toLowerCase();
  if (["online", "remote"].includes(v)) return "Remote";
  if (["onsite", "on-site", "offline"].includes(v)) return "On-site";
  if (v === "hybrid") return "Hybrid";
  return m || "Remote";
}
function modeKey(m: string) {
  const v = modeName(m).toLowerCase();
  return v === "remote" ? "REMOTE" : v === "on-site" ? "ONSITE" : v === "hybrid" ? "HYBRID" : "OTHER";
}
function localToday() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function validDob(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v > localToday()) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v) return false;
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) age--;
  return age >= 13 && age <= 100;
}
function iconFor(domain: string) {
  const d = domain.toLowerCase();
  if (d.includes("python") || d.includes("data") || d.includes("ai")) return Database;
  if (d.includes("java") || d.includes("backend")) return Code2;
  return Laptop;
}
export default function StudentInternshipsPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [checkout, setCheckout] = useState<CheckoutState | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState("ALL");
  const [modeFilter, setModeFilter] = useState("ALL");
  const [chosenProgram, setChosenProgram] = useState<Program | null>(null);
  const [chosenPlan, setChosenPlan] = useState<Plan | null>(null);
  const [dob, setDob] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [selectionUncertain, setSelectionUncertain] = useState(false);
  const [releaseError, setReleaseError] = useState("");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [flow, setFlow] = useState<{ deadline: number; received: number; remaining: number; selection: boolean; checkout: boolean; verified: boolean; review: string; expired: boolean; blocker: string } | null>(null);
  const loadLock = useRef(false);
  const submitLock = useRef(false);
  const loadData = useCallback(async (refresh = false) => {
    if (loadLock.current || submitLock.current) return;
    loadLock.current = true;
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setProfile(null);
    setFlow(null);
    setCheckout(null);
    setPrograms([]);
    setEligibility(null);
    setChosenProgram(null);
    setChosenPlan(null);
    setFormError("");
    setError("");
    try {
      const request = (url: string) => fetch(url, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" } }).then(async response => ({ response, body: await response.json().catch(() => null) })).catch(() => null);
      let resultRequestedAt = Date.now();
      let resultRead = await request("/api/assessment/result");
      const [profileRead, eligibilityRead, catalogRead] = await Promise.all([
        request("/api/student/profile"), request("/api/student/internships"), request("/api/internships")
      ]);
      if (!profileRead) throw new Error("Unable to load your profile. Please retry.");
      const pr = profileRead.response;
      const pp: unknown = profileRead.body;
      if (pr.status === 401) { router.replace("/login?next=/student/internships"); return; }
      if (!pr.ok || !pp || typeof pp !== "object" || (pp as Payload).success !== true) throw new Error(`Account verification (/api/student/profile, HTTP ${pr.status}): ${getError(pp, "Unable to verify your applicant account.")}`);
      let next = getProfile(pp);
      if (!next || !str(next.studentId)) throw new Error("Account verification (/api/student/profile): missing student identity in the server response.");
      setProfile(next);
      setEligibility(null);
      setPrograms([]);
      if (!approved(next) || !passed(next)) {
        setEligibility({
          eligible: false,
          applicationApproved: approved(next),
          assessmentPassed: passed(next),
          reason: !approved(next)
            ? "Main Admin application approval is required."
            : "Your official assessment result must be Passed.",
        });
        return;
      }
      if (!eligibilityRead) throw new Error("Unable to load internship eligibility. Please retry.");
      const eligibilityResponse = eligibilityRead.response;
      const eligibilityPayload: unknown = eligibilityRead.body;
      if (eligibilityResponse.status === 401) {
        router.replace("/login?next=/student/internships");
        return;
      }
      if (!eligibilityResponse.ok) {
        throw new Error(`Enrollment verification (/api/student/internships, HTTP ${eligibilityResponse.status}): ${getError(eligibilityPayload, "Unable to verify internship eligibility.")}`);
      }
      const eligibilityRoot = eligibilityPayload && typeof eligibilityPayload === "object"
        ? eligibilityPayload as Record<string, unknown>
        : {};
      const eligibilityData = eligibilityRoot.data && typeof eligibilityRoot.data === "object"
        ? eligibilityRoot.data as Record<string, unknown>
        : {};
      let eligibilityValue = eligibilityData.eligibility && typeof eligibilityData.eligibility === "object"
        ? eligibilityData.eligibility as Eligibility
        : null;
      if (eligibilityRoot.success !== true || !eligibilityValue || typeof eligibilityValue.eligible !== "boolean") {
        throw new Error("Internship eligibility response was invalid.");
      }
      if (eligibilityValue.requiresRefresh) {
        const refreshed = await fetch("/api/student/profile", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" } });
        const body = await refreshed.json().catch(() => null);
        if (refreshed.status === 401) { router.replace("/login?next=/student/internships"); return; }
        const updated = getProfile(body);
        if (!refreshed.ok || body?.success !== true || !updated || updated.studentId !== next.studentId) throw new Error("Unable to refresh student eligibility.");
        next = updated;
        setProfile(next);
        const refreshedEligibility = await request("/api/student/internships");
        if (refreshedEligibility?.response.status === 401) { router.replace("/login?next=/student/internships"); return; }
        const refreshedData = refreshedEligibility?.body?.data;
        if (!refreshedEligibility?.response.ok || refreshedEligibility.body?.success !== true || typeof refreshedData?.eligibility?.eligible !== "boolean") throw new Error("Unable to refresh internship eligibility.");
        eligibilityValue = refreshedData.eligibility as Eligibility;
        Object.assign(eligibilityData, refreshedData);
        resultRequestedAt = Date.now();
        resultRead = await request("/api/assessment/result");
      }
      if (!approved(next) || !passed(next) || !assignedDomainFor(next)) throw new Error("Your approved assessment domain could not be verified.");
      const payment = eligibilityData.payment as Record<string, unknown> | undefined;
      const checkoutData = payment?.checkout as Record<string, unknown> | undefined;
      const revision = payment?.checkoutRevision;
      const orderId = str(payment?.existingOrderId);
      const checkoutRemaining = num(checkoutData?.remainingSeconds);
      const checkoutState: CheckoutState = {
        orderId,
        revision: typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0 ? revision : null,
        exists: payment?.hasExistingOrder === true || next.flow?.hasExistingOrder === true || Boolean(str(next.razorpayOrderId)),
        canCancel: payment?.canCancelCheckout === true && eligibilityValue.canCancelCheckout === true,
        canResume: payment?.canResumeCheckout === true && eligibilityValue.canResumeCheckout === true,
        remaining: checkoutRemaining === null ? 0 : Math.max(0, Math.min(600, checkoutRemaining)),
        received: Date.now(),
      };
      setCheckout(checkoutState);
      setEligibility(eligibilityValue);
      if (!resultRead) throw new Error("Unable to load your official result. Please retry.");
      const rr = resultRead.response;
      if (rr.status === 401) { router.replace("/login?next=/student/internships"); return; }
      const rp = resultRead.body;
      const rd = rp?.data;
      const f = rd?.planFlow;
      if (!rr.ok || rp?.success !== true) throw new Error(`Result verification (/api/assessment/result, HTTP ${rr.status}): ${getError(rp, "Unable to verify your official result.")}`);
      if (rd?.studentSyncPending === true) throw new Error("Your official assessment result is awaiting account synchronization. Please retry.");
      if (rd?.available !== true || rd?.studentSyncPending !== false || rd?.assessment?.passed !== true || !f) throw new Error("Result verification (/api/assessment/result): official passed result or enrollment eligibility is not confirmed.");
      if (str(rd.student?.studentId) !== str(next.studentId) || normalizeDomain(str(rd.student?.domain)) !== normalizeDomain(assignedDomainFor(next))) throw new Error("Official result does not match your approved domain.");
      const resultDeadline = Date.parse(f.selectionDeadlineAt);
      const apiDeadline = Date.parse(str(eligibilityData.eligibility && (eligibilityData.eligibility as Record<string, unknown>).selectionDeadlineAt));
      const selectionDeadline = Number.isFinite(apiDeadline) ? Math.min(resultDeadline, apiDeadline) : resultDeadline;
      const retryDeadline = Date.parse(f.paymentRetryDeadlineAt);
      const selecting = eligibilityValue.eligible === true && (!str(next.internshipId) || next.flow?.canChangePlan === true) && !checkoutState.exists && !eligibilityValue.requiresRefresh && !eligibilityValue.reconciliationRequired;
      const deadline = Number.isFinite(retryDeadline) ? Math.min(selectionDeadline, retryDeadline) : selectionDeadline;
      const serverTime = Date.parse(rd.serverTime);
      const remaining = Number.isFinite(deadline) && Number.isFinite(serverTime) && typeof f.remainingSeconds === "number" && Number.isFinite(f.remainingSeconds) ? Math.max(0, Math.min(259200, f.remainingSeconds, Math.floor((deadline - serverTime) / 1000))) : 0;
      const nextFlow = { deadline, received: Date.now(), remaining: Math.max(0, remaining - Math.ceil(Math.max(0, Date.now() - resultRequestedAt) / 1000)), selection: selecting && !next.paymentVerified && f.paymentVerified !== true, checkout: f.checkoutAllowed === true && (next.flow?.checkoutAllowed === true || next.flow?.canResumeCheckout === true) && !eligibilityValue.requiresRefresh && !eligibilityValue.reconciliationRequired, verified: f.paymentVerified === true && payment?.verified === true, review: f.reviewReady === true && ["pending", "approved", "rejected", "on-hold"].includes(status(f.operationsApprovalStatus)) ? status(f.operationsApprovalStatus) : "sync-pending", expired: f.selectionWindowExpired === true || (Number.isFinite(deadline) && Number.isFinite(serverTime) && deadline <= serverTime), blocker: [str(eligibilityValue.eligibilityBlocker) || str(eligibilityValue.reasonCode), selecting ? "" : str(f.eligibilityBlocker)].filter(Boolean).join(" / ") };
      setFlow(nextFlow);
      setSelectionUncertain(false);
      if (!nextFlow.selection || nextFlow.expired || nextFlow.remaining <= 0) return;
      const official = new Map<PlanCode, number>();
      if (Array.isArray(f.plans)) for (const plan of f.plans) {
        const code = resolvePlan(plan?.planCode, plan?.durationMonths);
        if (code && plan.currency === "INR" && plan.price === PLAN_INFO[code].price && plan.priceInPaise === plan.price * 100) official.set(code, plan.price);
      }
      if (eligibilityValue.eligible !== true || eligibilityValue.requiresRefresh || eligibilityValue.reconciliationRequired) return;
      if (!catalogRead) throw new Error("Unable to load internship programs. Please retry.");
      const ir = catalogRead.response;
      const ip: unknown = catalogRead.body;
      if (ir.status === 401) { router.replace("/login?next=/student/internships"); return; }
      if (!ir.ok || (ip && typeof ip === "object" && (ip as Payload).success === false)) throw new Error(getError(ip, "Unable to load internship programs."));
      setPrograms(getPrograms(ip).map(program => normalizeProgram(program, official)).filter((x): x is Program => x !== null && normalizeDomain(x.domain) === normalizeDomain(assignedDomainFor(next))));
      setSelectionUncertain(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load internship information.");
    } finally { loadLock.current = false; setLoading(false); setRefreshing(false); }
  }, [router]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadData(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);
  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    const refreshOnReturn = () => { if (!document.querySelector('[aria-modal="true"]')) void loadData(true); };
    const onVisible = () => { if (document.visibilityState === "visible") refreshOnReturn(); };
    window.addEventListener("pageshow", refreshOnReturn);
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pageshow", refreshOnReturn);
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadData]);
  const deadlineMs = flow?.deadline ?? Number.NaN;
  const serverSessionExpired = flow?.expired === true || profile?.internshipSelectionWindowExpired === true || Boolean(profile?.internshipSelectionExpiredAt) || Boolean(flow && Number.isFinite(flow.deadline) && flow.remaining * 1000 <= Math.max(0, clockNow - flow.received));
  const paymentInProgress = Boolean(
    profile &&
    !["paid", "refunded", "partially-refunded", "reconciliation-required"].includes(status(profile.paymentStatus)) &&
    (checkout?.exists || profile.flow?.hasExistingOrder === true || str(profile.razorpayOrderId)) &&
    !str(profile.razorpayPaymentId) && !str(profile.paymentId) && !profile.paymentReconciliationRequired
  );
  const hasUnpaidSession = Boolean(
    profile &&
    flow?.selection &&
    !serverSessionExpired &&
    !paymentInProgress &&
    !["paid", "refunded", "partially-refunded", "reconciliation-required"].includes(status(profile.paymentStatus)) &&
    !str(profile.razorpayPaymentId) && !str(profile.paymentId) && !profile.paymentReconciliationRequired
  );
  const remainingSeconds = flow && Number.isFinite(deadlineMs) ? Math.max(0, Math.floor(flow.remaining - Math.max(0, clockNow - flow.received) / 1000)) : 0;
  const countdown = `${String(Math.floor(remainingSeconds / 3600)).padStart(2, "0")}:${String(Math.floor((remainingSeconds % 3600) / 60)).padStart(2, "0")}:${String(remainingSeconds % 60).padStart(2, "0")}`;
  const handleBack = useCallback(() => {
    if (!submitLock.current) router.push("/assessment");
  }, [router]);
  const canSelect = Boolean(
    profile &&
    approved(profile) &&
    passed(profile) &&
    eligibility?.eligible === true && !eligibility.requiresRefresh && !eligibility.reconciliationRequired &&
    flow?.selection === true && remainingSeconds > 0 && !refreshing && !error && !selectionUncertain &&
    !serverSessionExpired &&
    !paymentInProgress && !checkout?.exists && !profile.flow?.hasExistingOrder && !profile.paymentVerified && !flow?.verified &&
    !str(profile.razorpayPaymentId) && !str(profile.paymentId) && !profile.paymentReconciliationRequired &&
    !["paid", "refunded", "partially-refunded", "reconciliation-required"].includes(status(profile.paymentStatus))
  );
  const checkoutSeconds = checkout ? Math.max(0, Math.floor(checkout.remaining - Math.max(0, clockNow - checkout.received) / 1000)) : 0;
  const checkoutCountdown = `${String(Math.floor(checkoutSeconds / 60)).padStart(2, "0")}:${String(checkoutSeconds % 60).padStart(2, "0")}`;
  const assignedDomain = profile ? assignedDomainFor(profile) : "";
  const savedPlanCode = resolvePlan(profile?.internshipPlanCode, null);
  const savedPlanId = str(profile?.internshipId);
  const savedPlanAvailable = Boolean(!error && !profile?.paymentVerified && !profile?.paymentReconciliationRequired && !str(profile?.paymentId) && !str(profile?.razorpayPaymentId) && flow?.checkout && !serverSessionExpired && remainingSeconds > 0 && !checkout?.exists && !refreshing && !submitting && !selectionUncertain && !eligibility?.requiresRefresh && !eligibility?.reconciliationRequired && /^[a-f0-9]{24}$/i.test(savedPlanId) && savedPlanCode);
  const domainPrograms = useMemo(() => {
    if (!assignedDomain) return [];
    const assignedKey = normalizeDomain(assignedDomain);
    return programs.filter((program) => normalizeDomain(program.domain) === assignedKey);
  }, [programs, assignedDomain]);
  const domains = useMemo(() => [...new Set(domainPrograms.map(p => p.domain))].sort((a: string, b: string) => a.localeCompare(b)), [domainPrograms]);
  const filtered = useMemo(() => {
    const q = search.normalize("NFKC").trim().toLowerCase();
    return domainPrograms.filter(p => {
      const haystack = [p.title, p.description, p.domain, p.mode, p.location, ...p.skills, ...p.technologies].join(" ").toLowerCase();
      return (!q || haystack.includes(q)) && (domainFilter === "ALL" || p.domain === domainFilter) && (modeFilter === "ALL" || modeKey(p.mode) === modeFilter);
    });
  }, [domainPrograms, search, domainFilter, modeFilter]);
  const groups = useMemo(() => {
    const m = new Map<string, Program[]>();
    for (const p of filtered) m.set(p.domain, [...(m.get(p.domain) || []), p]);
    return [...m.entries()].sort(([a], [b]) => {
      const aa = Boolean(assignedDomain && a.toLowerCase() === assignedDomain.toLowerCase());
      const bb = Boolean(assignedDomain && b.toLowerCase() === assignedDomain.toLowerCase());
      return aa === bb ? a.localeCompare(b) : aa ? -1 : 1;
    });
  }, [filtered, assignedDomain]);
  async function releaseCheckout() {
    if (!profile || submitLock.current || loadLock.current || refreshing || serverSessionExpired || profile.paymentReconciliationRequired || profile.flow?.reconciliationRequired || profile.paymentVerified || str(profile.paymentId)) return;
    const orderId = checkout?.orderId || "";
    const revision = checkout?.revision;
    if (!checkout?.canCancel || eligibility?.requiresRefresh || eligibility?.reconciliationRequired || flow?.verified || str(profile.razorpayPaymentId)) return;
    if (!/^order_[a-zA-Z0-9]+$/.test(orderId) || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) { setReleaseError("Checkout details are unavailable. Refresh your status."); return; }
    submitLock.current = true;
    setSubmitting(true);
    setReleaseError("");
    try {
      const response = await fetch("/api/payment/cancel", { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000), headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ orderId, checkoutRevision: revision, mode: "release" }) });
      const payload = await response.json().catch(() => null);
      if (response.status === 401) { router.replace("/login?next=/student/internships"); return; }
      if (!response.ok || payload?.success !== true || payload?.data?.selectionReleased !== true || payload?.data?.checkoutClosed !== true || payload?.data?.orderId !== orderId || payload?.data?.paymentVerified !== false) throw new Error(getError(payload, "Checkout could not be safely released. Refresh payment status."));
    } catch (e) {
      setReleaseError(e instanceof Error ? e.message : "Unable to release checkout.");
    } finally {
      submitLock.current = false;
      setSubmitting(false);
      await loadData(true);
    }
  }
  function openProgram(p: Program) {
    if (!canSelect || submitting || loadLock.current || submitLock.current || !domainPrograms.some(item => item.id === p.id)) return;
    setChosenProgram(p); setChosenPlan(p.plans.find(plan => plan.internshipId === savedPlanId && plan.planCode === savedPlanCode) ?? (p.plans.length === 1 ? p.plans[0] : null));
    setDob(typeof profile?.dateOfBirth === "string" ? profile.dateOfBirth.slice(0, 10) : "");
    setFormError("");
  }
  useEffect(() => {
    if (!chosenProgram) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitLock.current) { setChosenProgram(null); setChosenPlan(null); setFormError(""); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chosenProgram]);
  function closeModal() {
    if (submitLock.current) return;
    setChosenProgram(null);
    setChosenPlan(null);
    setFormError("");
  }
  async function submitSelection(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (submitLock.current || loadLock.current) return; setFormError("");
    if (!profile || !chosenProgram || !chosenPlan) { setFormError("Choose an internship and duration."); return; }
    if (!canSelect || !flow || flow.remaining * 1000 <= Math.max(0, Date.now() - flow.received)) { setFormError("Your account is not currently eligible for a new internship selection. Refresh your profile or contact support."); return; }
    if (!domainPrograms.some(p => p.id === chosenProgram.id && p.plans.some(plan => plan.internshipId === chosenPlan.internshipId && plan.planCode === chosenPlan.planCode))) { setFormError("The selected plan is no longer available. Refresh programs."); return; }
    if (typeof profile.dateOfBirth === "string" && validDob(profile.dateOfBirth.slice(0, 10)) && profile.dateOfBirth.slice(0, 10) !== dob) { setFormError("Enter the date of birth registered on your student profile."); return; }
    if (!validDob(dob)) { setFormError("Enter a valid date of birth."); return; }
    submitLock.current = true;
    setSubmitting(true);
    try {
      const response = await fetch("/api/student/internships/select", {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000),
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          internshipId: chosenPlan.internshipId,
          planCode: chosenPlan.planCode,
          dateOfBirth: dob,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (response.status === 401) { router.replace("/login?next=/student/internships"); return; }
      if (!response.ok || !payload || typeof payload !== "object" || (payload as Payload).success !== true) {
        setSelectionUncertain(true);
        throw new Error(getError(payload, "Unable to save internship selection. Check your current selection before retrying."));
      }
      const saved = (payload as Payload).data as Record<string, unknown> | undefined;
      if (!saved || str(saved.internshipId).toLowerCase() !== chosenPlan.internshipId.toLowerCase() || resolvePlan(saved.planCode, null) !== chosenPlan.planCode || saved.paymentVerified !== false || saved.pricingAuthoritative !== true || saved.mainAdminApproved !== true || saved.assessmentPassed !== true || saved.amount !== chosenPlan.price || saved.amountInPaise !== chosenPlan.price * 100 || saved.currency !== "INR") {
        setSelectionUncertain(true);
        throw new Error("Selection response could not be confirmed. Check your saved selection before continuing.");
      }
      setSelectionUncertain(true);
      router.replace(`/student/payment?${new URLSearchParams({ internshipId: str(saved.internshipId), planCode: chosenPlan.planCode }).toString()}`);
    } catch (e) {
      setSelectionUncertain(true);
      setFormError(e instanceof Error ? e.message : "Unable to continue. Please try again.");
    } finally { submitLock.current = false; setSubmitting(false); }
  }
  if (loading || (refreshing && !profile)) return <main className="min-h-screen bg-slate-50 p-5 sm:p-10"><div className="mx-auto max-w-7xl animate-pulse"><div className="h-10 w-64 rounded-xl bg-slate-200" /><div className="mt-5 h-5 max-w-xl rounded bg-slate-200" /><div className="mt-8 grid gap-4 md:grid-cols-3">{[1,2,3].map(n => <div key={n} className="h-28 rounded-2xl bg-white" />)}</div><div className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3">{[1,2,3,4,5,6].map(n => <div key={n} className="h-72 rounded-3xl bg-white" />)}</div></div></main>;
  if (error || !profile) return <main className="grid min-h-screen place-items-center bg-slate-50 p-5"><section className="w-full max-w-lg rounded-3xl border border-red-100 bg-white p-8 text-center shadow-xl"><ShieldCheck className="mx-auto text-red-600" size={32}/><h1 className="mt-4 text-2xl font-black">Unable to verify account</h1><p className="mt-3 text-sm leading-6 text-slate-600">{error || "Account verification has not completed. Retry or sign in again."}</p><button onClick={() => void loadData()} className="mt-6 rounded-xl bg-blue-600 px-5 py-3 font-bold text-white">Try again</button></section></main>;
  if (!approved(profile)) return <LockedScreen title="Application approval required" message="Internship selection remains locked until the Main Admin approves your application." action="Check status" onAction={() => void loadData(true)} refreshing={refreshing}/>;
  if (!assignedDomain) return <main className="grid min-h-screen place-items-center bg-slate-50 p-5"><section className="w-full max-w-xl rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-xl"><LockKeyhole className="mx-auto text-amber-600" size={32}/><h1 className="mt-4 text-2xl font-black">Internship domain not assigned</h1><p className="mt-3 text-sm leading-6 text-slate-600">Your student profile does not contain a selected internship or assessment domain yet. Please contact Student Operations to correct your profile. Other domains remain hidden.</p><button onClick={() => void loadData(true)} disabled={refreshing} className="mt-6 rounded-xl border px-5 py-3 text-sm font-bold disabled:opacity-60"><RefreshCw size={15} className={`mr-2 inline ${refreshing?"animate-spin":""}`}/>Refresh profile</button></section></main>;
  if ((!profile.paymentVerified && !flow?.verified && Boolean(str(profile.paymentId) || str(profile.razorpayPaymentId))) || status(profile.paymentStatus) === "partially-refunded" || profile.paymentReconciliationRequired || eligibility?.reconciliationRequired || status(profile.paymentStatus) === "reconciliation-required" || profile.flow?.reconciliationRequired) return <main className="grid min-h-screen place-items-center bg-slate-50 p-5"><section className="w-full max-w-xl rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-xl"><Clock3 className="mx-auto text-amber-600" size={34}/><p className="mt-4 text-xs font-black uppercase tracking-[.2em] text-blue-700">Payment reconciliation</p><h1 className="mt-3 text-2xl font-black">Payment status is being confirmed</h1><p className="mt-3 text-sm leading-6 text-slate-600">A Razorpay order is already linked to your internship selection. Do not create another order or select a different plan until the existing payment is reconciled. Refresh this page after confirmation.</p><button onClick={() => void loadData(true)} disabled={refreshing} className="mt-6 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white disabled:opacity-60"><RefreshCw size={16} className={refreshing ? "animate-spin" : ""}/>Refresh payment status</button></section></main>;
  if (profile.paymentVerified || flow?.verified || ["paid", "refunded"].includes(status(profile.paymentStatus))) return <main className="grid min-h-screen place-items-center bg-slate-50 p-5"><section className="w-full max-w-xl rounded-3xl border border-emerald-200 bg-white p-8 text-center shadow-xl"><ShieldCheck className="mx-auto text-emerald-600" size={34}/><p className="mt-4 text-xs font-black uppercase tracking-[.2em] text-emerald-700">Enrollment status</p><h1 className="mt-3 text-2xl font-black">{(profile.paymentVerified || flow?.verified || status(profile.paymentStatus) === "paid") ? (flow?.verified ? "Payment verified" : "Payment status recorded") : "Payment refunded"}</h1><p className="mt-3 text-sm leading-6 text-slate-600">{(profile.paymentVerified || flow?.verified || status(profile.paymentStatus) === "paid") ? (flow?.verified ? (flow.review === "sync-pending" ? "Payment is verified. Enrollment synchronization is pending. Do not pay again." : flow.review === "approved" ? "Student Admin has approved your enrollment. Follow the account activation instructions sent by the team." : flow.review === "rejected" ? "Your enrollment requires administrative assistance. Contact support." : flow.review === "on-hold" ? "Your enrollment is on hold. Contact Student Admin for assistance." : "Your verified payment is recorded. Your profile has been forwarded to Student Operations for enrollment review. After approval, student login details and secure activation instructions will be sent to your registered email. No further payment is required.") : "Payment verification is pending. Do not pay again. Refresh your status before taking any further action.") : "This payment is marked as refunded. Contact support for the next step."}</p><button onClick={() => void loadData(true)} disabled={refreshing} className="mt-6 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white">Refresh enrollment status <RefreshCw size={16}/></button></section></main>;
  if (paymentInProgress) {
    const savedId = str(profile.internshipId);
    const savedCode = resolvePlan(profile.internshipPlanCode, null);
    const resume = !serverSessionExpired && flow?.checkout === true && checkout?.canResume === true && checkoutSeconds > 0 && !refreshing && !eligibility?.requiresRefresh && profile.flow?.canResumeCheckout === true && /^[a-f0-9]{24}$/i.test(savedId) && savedCode !== null;
    return <main className="grid min-h-screen place-items-center bg-slate-50 p-5"><section className="w-full max-w-xl rounded-3xl border bg-white p-8 text-center shadow-xl"><Clock3 className="mx-auto text-blue-600" size={34}/><h1 className="mt-4 text-2xl font-black">{resume ? "Resume your checkout" : "Release previous checkout"}</h1><p className="mt-3 text-sm leading-6 text-slate-600">Continue your existing checkout if available, or request a secure release before choosing another plan. Your original payment deadline remains unchanged. If the window has expired, refresh the status or contact support; do not create another order.</p><p className="mt-4 font-mono text-xl font-bold">{countdown}</p><p className="mt-2 text-sm text-slate-600">{checkoutSeconds > 0 ? `Checkout remaining: ${checkoutCountdown}` : "Checkout expired or unavailable. Request a secure release."}</p>{releaseError && <p role="alert" className="mt-4 text-sm text-red-700">{releaseError}</p>}<div className="mt-6 flex flex-wrap justify-center gap-3">{resume && <button disabled={submitting || refreshing} onClick={() => router.push(`/student/payment?${new URLSearchParams({ internshipId: savedId, planCode: savedCode! })}`)} className="rounded-xl bg-blue-600 px-5 py-3 font-bold text-white disabled:opacity-50">Continue payment</button>}<button disabled={submitting || refreshing || remainingSeconds <= 0 || !checkout?.canCancel || eligibility?.requiresRefresh} onClick={() => void releaseCheckout()} className="rounded-xl border px-5 py-3 font-bold disabled:opacity-50">{submitting ? "Checking payment…" : "Cancel checkout and choose plan"}</button><button disabled={submitting || refreshing} onClick={() => void loadData(true)} className="rounded-xl border px-5 py-3 font-bold disabled:opacity-50">Refresh status</button><button type="button" onClick={() => router.push("/assessment")} className="rounded-xl border px-5 py-3 font-bold">Back to result</button></div></section></main>;
  }
  if (savedPlanAvailable && flow?.checkout && !flow.selection && !serverSessionExpired && remainingSeconds > 0 && !["paid", "refunded", "partially-refunded", "reconciliation-required"].includes(status(profile.paymentStatus)) && !checkout?.exists && !profile.paymentReconciliationRequired && !str(profile.paymentId) && !str(profile.razorpayPaymentId)) {
    const savedId = str(profile.internshipId);
    const savedCode = resolvePlan(profile.internshipPlanCode, null);
    if (/^[a-f0-9]{24}$/i.test(savedId) && savedCode) return <LockedScreen title="Your internship plan is saved" message={`Your ${PLAN_INFO[savedCode].label} plan (${money(PLAN_INFO[savedCode].price)}) is awaiting payment. Complete payment before the original selection deadline.`} action="Continue to payment" onAction={() => { if (!loadLock.current && !submitLock.current && remainingSeconds > 0) router.push(`/student/payment?${new URLSearchParams({ internshipId: savedId, planCode: savedCode })}`); }} refreshing={refreshing}/>;
  }
  if (serverSessionExpired) return <LockedScreen title="Selection window expired" message="Contact Student Operations for assistance." action="View result" onAction={() => router.push("/assessment")} refreshing={false}/>;
  if (!passed(profile) || eligibility?.eligible !== true || !flow?.selection) return <main className="grid min-h-screen place-items-center bg-gradient-to-b from-blue-50 via-slate-50 to-white p-4 sm:p-8"><section className="w-full max-w-2xl overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-2xl shadow-blue-950/10"><div className="bg-gradient-to-br from-slate-950 via-blue-950 to-blue-700 p-8 text-white sm:p-10"><div className="flex items-center gap-3"><div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/10"><LockKeyhole size={25}/></div><div><p className="text-xs font-black uppercase tracking-[.2em] text-blue-200">Student pathway</p><p className="mt-1 text-sm font-bold">Internship selection locked</p></div></div><h1 className="mt-8 text-3xl font-black sm:text-4xl">{!passed(profile) ? "Pass your assessment to unlock internships" : "Internship selection is not available yet"}</h1><p className="mt-4 max-w-xl text-sm leading-7 text-blue-100">{([eligibility?.eligible === false ? eligibility.reason : "", flow?.blocker ? `Eligibility check: ${flow.blocker}` : ""].filter(Boolean).join(" ")) || (!passed(profile) ? "Internship selection remains locked until your official result is recorded as Passed. A pending result does not unlock selection." : "Your eligibility is being checked against the official student record. Refresh your status or contact support if this continues.")}</p></div><div className="grid gap-3 p-6 sm:grid-cols-3 sm:p-8">{[{title:"Complete",body:"Finish the technical assessment."},{title:"Result verified",body:"Wait until the official result says Passed."},{title:"Select program",body:"Choose a duration in your approved domain after unlock."}].map((x,i)=><div key={x.title} className="rounded-2xl border border-slate-200 p-4"><BadgeCheck className="text-blue-600" size={21}/><p className="mt-3 text-sm font-extrabold">{i+1}. {x.title}</p><p className="mt-1 text-xs leading-5 text-slate-500">{x.body}</p></div>)}</div><div className="flex flex-col gap-3 border-t bg-slate-50 p-6 sm:flex-row sm:justify-between sm:p-8"><button onClick={() => void loadData(true)} disabled={refreshing} className="inline-flex items-center justify-center gap-2 rounded-xl border bg-white px-5 py-3 text-sm font-bold disabled:opacity-60"><RefreshCw size={16} className={refreshing ? "animate-spin" : ""}/> Refresh result</button><button onClick={() => !passed(profile) ? router.push("/assessment") : void loadData(true)} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-extrabold text-white hover:bg-blue-700">{!passed(profile) ? "Go to assessment" : "Check eligibility again"} <ArrowRight size={17}/></button></div></section></main>;
  return <main className="min-h-screen bg-gradient-to-b from-blue-50/70 via-slate-50 to-white text-slate-950">
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
        <div className="flex flex-col items-center text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-4 py-2 text-[11px] font-black uppercase tracking-[.18em] text-blue-700">
            <Sparkles size={14}/> CyberNet Careers · Internship Programs
          </span>
          <h1 className="mt-4 text-3xl font-black tracking-tight sm:text-4xl">{savedPlanCode ? "Manage your internship plan" : "Choose your internship plan"}</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600">Your technical assessment is complete. Choose an internship in your approved domain, review the program fee and confirm your enrollment details.</p>
          {hasUnpaidSession && <div className="mt-5 flex flex-col items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-center sm:flex-row sm:justify-center"><span className="inline-flex items-center gap-2 text-sm font-bold text-amber-900"><Clock3 size={16}/> Selection window active</span><span className="font-mono text-lg font-black tabular-nums text-amber-950">{countdown}</span><span className="text-xs text-amber-800">Remaining time from original credential issuance</span></div>}
          {serverSessionExpired && <div role="status" className="mt-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">Your 72-hour internship payment window has expired. Contact support if you need assistance.</div>}
          {selectionUncertain && <div role="alert" className="mt-3 max-w-xl rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">Check your saved selection before trying again. Refresh programs to verify the current server status.</div>}
          <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button onClick={() => void handleBack()} disabled={submitting} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-slate-700 hover:border-red-200 hover:text-red-700 disabled:opacity-60">
            <ArrowRight size={16} className="rotate-180"/> Back to result
          </button>
          <button onClick={() => void loadData(true)} disabled={refreshing || submitting} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold shadow-sm hover:border-blue-200 hover:text-blue-700 disabled:opacity-60">
            <RefreshCw size={16} className={refreshing ? "animate-spin" : ""}/>{refreshing ? "Refreshing…" : "Refresh programs"}
          </button>
          </div>
        </div>
        {savedPlanAvailable && savedPlanCode && <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-blue-200 bg-blue-50 p-4"><div><p className="text-xs font-bold uppercase tracking-wider text-blue-700">Saved unpaid plan</p><p className="mt-1 font-black">{PLAN_INFO[savedPlanCode].label} · {money(PLAN_INFO[savedPlanCode].price)}</p><p className="mt-1 text-xs text-slate-600">Continue payment or select another available plan below. Your original deadline remains unchanged.</p></div><button type="button" onClick={() => { if (!loadLock.current && !submitLock.current && flow && Date.now() - flow.received < flow.remaining * 1000) router.push(`/student/payment?${new URLSearchParams({ internshipId: savedPlanId, planCode: savedPlanCode }).toString()}`); }} className="rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white">Continue payment</button></div>}
        <div className="mt-7 grid grid-cols-2 gap-2 rounded-2xl border border-blue-100 bg-blue-50/60 p-3 sm:grid-cols-4">{["Assessment passed", "Choose plan", "Verify payment", "Enrollment review"].map((step, i) => <div key={step} className={`flex items-center gap-2 rounded-xl px-3 py-3 text-xs font-bold ${i === 1 ? "bg-blue-700 text-white" : i === 0 ? "bg-white text-emerald-700" : "text-slate-600"}`}><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-current">{i === 0 ? <Check size={14}/> : i + 1}</span>{step}</div>)}</div>
        <div className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Applicant" value={profile.fullName || "Applicant"} detail={profile.applicantId || profile.studentId || "Applicant ID verified"}/>
          <Stat label="Assessment" value="Passed" detail="Internship selection unlocked" success/>
          <Stat label="Your domain" value={assignedDomain} detail={`${domainPrograms.length} matching active program${domainPrograms.length === 1 ? "" : "s"}`}/>
          <Stat label="Plans" value="1 · 3 · 6 months" detail="1, 3 or 6 months when offered"/>
        </div>
      </div>
    </header>
    <section className="mx-auto w-full max-w-6xl px-4 py-7 sm:px-6 lg:px-8 lg:py-9"><div className="mb-7 grid gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4 lg:grid-cols-[minmax(240px,1fr)_250px_190px]"><label className="relative"><span className="sr-only">Search programs</span><Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18}/><input value={search} maxLength={150} onChange={e => setSearch(e.target.value)} type="search" placeholder="Search domains, skills or technologies…" className="h-12 w-full rounded-xl border bg-slate-50 pl-11 pr-4 text-sm outline-none focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/10"/></label><label className="relative"><span className="sr-only">Domain filter</span><select value={domainFilter} onChange={e => setDomainFilter(e.target.value)} className="h-12 w-full appearance-none rounded-xl border bg-white px-4 pr-9 text-sm font-semibold outline-none focus:border-blue-500"><option value="ALL">Your approved domain</option>{domains.map(d => <option key={d} value={d}>{d}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" size={16}/></label><label className="relative"><span className="sr-only">Mode filter</span><select value={modeFilter} onChange={e => setModeFilter(e.target.value)} className="h-12 w-full appearance-none rounded-xl border bg-white px-4 pr-9 text-sm font-semibold outline-none focus:border-blue-500"><option value="ALL">All modes</option><option value="REMOTE">Remote</option><option value="ONSITE">On-site</option><option value="HYBRID">Hybrid</option><option value="OTHER">Other</option></select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" size={16}/></label></div>
    {domainPrograms.length === 0 ? <Empty title={`No active programs for ${assignedDomain}`} message="Only programs matching your assigned domain can be shown. Ask Student Operations to check domain mapping or program availability." onClick={() => void loadData(true)} /> : filtered.length === 0 ? <Empty title="No matching programs" message="Try another search or clear the filters." onClick={() => {setSearch("");setDomainFilter("ALL");setModeFilter("ALL");}}/> : <div className="space-y-10">{groups.map(([domain, items]) => { const Icon = iconFor(domain); const assigned = Boolean(assignedDomain && normalizeDomain(domain) === normalizeDomain(assignedDomain)); return <section key={domain}><div className="mb-4 flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-end sm:justify-between"><div className="flex items-start gap-3"><div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-lg shadow-blue-700/15"><Icon size={23}/></div><div><div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-black tracking-tight sm:text-2xl">{domain}</h2>{assigned && <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-700">Your assessment domain</span>}</div><p className="mt-1 text-sm text-slate-500">{items.length} available {items.length === 1 ? "program" : "programs"}</p></div></div><span className="inline-flex items-center gap-1.5 self-start rounded-full border bg-white px-3 py-1.5 text-xs font-bold text-slate-600 sm:self-auto"><ShieldCheck size={14} className="text-emerald-600"/> Active programs only</span></div><div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{items.map(p => {const cheapest = Math.min(...p.plans.map(x => x.price)); const isPopular = p.plans.some(x => x.planCode === "THREE_MONTHS"); return <article key={p.id} className={`group relative flex min-w-0 flex-col overflow-hidden rounded-3xl border bg-white shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-xl hover:shadow-blue-950/10 ${isPopular ? "border-blue-500 ring-2 ring-blue-500/20 shadow-lg shadow-blue-600/10" : "border-slate-200 hover:border-blue-200"}`}><div className={`h-2 ${isPopular ? "bg-gradient-to-r from-blue-700 via-indigo-600 to-cyan-400" : "bg-gradient-to-r from-slate-300 via-slate-200 to-slate-300"}`}/>{isPopular && <div className="flex items-center justify-center gap-2 bg-gradient-to-r from-blue-700 via-indigo-600 to-blue-700 px-3 py-2.5 text-center text-xs font-black uppercase tracking-[.12em] text-white shadow-sm"><Sparkles size={15} className="shrink-0"/> 3-month option <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] tracking-normal">3 Months</span></div>}<div className="flex flex-1 flex-col p-5 sm:p-6"><div className="flex items-start gap-3"><div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-blue-50 text-blue-700"><Icon size={22}/></div><div className="min-w-0"><h3 className="break-words text-lg font-black leading-snug">{p.title}</h3><p className="mt-1 text-xs font-bold text-blue-700">{p.domain}</p></div></div><p className="mt-4 line-clamp-3 text-sm leading-6 text-slate-600">{p.description}</p><div className="mt-4 grid grid-cols-2 gap-2"><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-black uppercase tracking-wider text-slate-400"><Laptop size={13} className="mr-1 inline"/> Mode</p><p className="mt-1 text-sm font-bold">{modeName(p.mode)}</p></div><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-black uppercase tracking-wider text-slate-400"><MapPin size={13} className="mr-1 inline"/> Location</p><p className="mt-1 truncate text-sm font-bold">{p.location}</p></div></div>{(p.skills.length > 0 || p.technologies.length > 0) && <div className="mt-4"><p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Skills & technologies</p><div className="mt-2 flex flex-wrap gap-1.5">{[...p.skills,...p.technologies].filter((s,i,a)=>a.indexOf(s)===i).slice(0,5).map(s=><span key={s} className="rounded-lg border bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">{s}</span>)}</div></div>}<div className="mt-5 flex items-end justify-between gap-3 border-t border-slate-100 pt-4"><div><p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Plans from</p><p className="mt-1 text-2xl font-black tracking-tight">{money(cheapest,p.plans[0]?.currency || "INR")}</p><p className="mt-1 text-xs text-slate-500">{p.plans.length} duration option{p.plans.length===1?"":"s"}</p>{isPopular && <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-extrabold text-blue-800"><Sparkles size={12}/> 3-month plan available</p>}</div><button onClick={()=>openProgram(p)} disabled={!canSelect || submitting} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-extrabold text-white shadow-lg shadow-blue-600/15 hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{p.plans.some(plan => plan.internshipId === savedPlanId && plan.planCode === savedPlanCode) ? "Selected plan" : savedPlanAvailable ? "Change plan" : "Select"} <ArrowRight size={16}/></button></div></div></article>})}</div></section>})}</div>}
    <div className="mt-10 flex gap-3 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm leading-6 text-blue-950"><ShieldCheck className="mt-0.5 shrink-0 text-blue-700" size={19}/><p><strong>Secure enrollment:</strong> selecting a plan does not activate your dashboard. Payment must be verified and Student Operations must approve your profile. Your dashboard credentials are issued securely by the server after approval.</p></div>
    </section>
    {chosenProgram && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeModal();}}><section role="dialog" aria-modal="true" aria-labelledby="selection-title" className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white shadow-2xl" style={{ width: "100%", maxWidth: "640px" }}><div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b bg-white/95 p-5 backdrop-blur sm:p-6"><div><p className="text-[10px] font-black uppercase tracking-[.18em] text-blue-700">Confirm selection</p><h2 id="selection-title" className="mt-2 text-xl font-black sm:text-2xl">{chosenProgram.title}</h2><p className="mt-1 text-sm text-slate-500">{chosenProgram.domain}</p></div><button type="button" onClick={closeModal} disabled={submitting} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-xl border text-slate-500 hover:bg-slate-50 disabled:opacity-50"><X size={18}/></button></div><form onSubmit={submitSelection} className="space-y-6 p-5 sm:p-6"><div><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-extrabold">Choose duration</h3><span className="text-xs text-slate-500">Select one plan</span></div><div className="grid gap-3 sm:grid-cols-3">{chosenProgram.plans.map(plan=>{const cfg=PLAN_INFO[plan.planCode];const active=chosenPlan?.planCode===plan.planCode;return <button type="button" key={plan.planCode} disabled={submitting || selectionUncertain} aria-pressed={active} onClick={()=>{setChosenPlan(plan);setFormError("");}} className={`relative rounded-2xl border p-4 pt-7 text-left transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 ${plan.planCode === "THREE_MONTHS" ? (active ? "border-blue-600 bg-blue-50 ring-2 ring-blue-600/15 shadow-lg shadow-blue-600/10" : "border-blue-400 bg-blue-50/50 shadow-md shadow-blue-600/5") : (active ? "border-blue-600 bg-blue-50 ring-2 ring-blue-600/10" : "border-slate-200 hover:border-blue-200 hover:bg-slate-50")}`}>
{plan.planCode === "THREE_MONTHS" && <span className="absolute inset-x-0 top-0 flex items-center justify-center rounded-t-[14px] bg-gradient-to-r from-blue-600 to-indigo-600 py-1 text-[10px] font-black uppercase tracking-wider text-white"><Sparkles size={11} className="mr-1"/> 3-month option</span>}
<p className={`text-xs font-bold ${plan.planCode === "THREE_MONTHS" ? "text-blue-700" : "text-slate-500"}`}>{cfg.tier}</p><p className="mt-2 text-sm font-extrabold">{plan.duration}</p><p className="mt-2 text-2xl font-black">{money(plan.price,plan.currency)}</p><p className="mt-2 flex items-center gap-1 text-xs font-semibold text-slate-500"><Clock3 size={13}/>{plan.months} month{plan.months===1?"":"s"}</p>{active&&<span className="absolute right-3 bottom-3 grid h-5 w-5 place-items-center rounded-full bg-blue-600 text-white"><Check size={12}/></span>}</button>})}</div></div><div><label htmlFor="student-dob" className="mb-2 block text-sm font-extrabold">Date of birth</label><input id="student-dob" type="date" disabled={submitting} required max={localToday()} value={dob} onChange={e=>setDob(e.target.value)} className="h-12 w-full rounded-xl border border-slate-200 px-4 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"/><p className="mt-2 text-xs leading-5 text-slate-500">Required for your enrollment record and identity verification by Student Operations. Your date of birth is sent securely, never in the URL.</p></div>{selectionUncertain && <button type="button" disabled={submitting} onClick={() => { closeModal(); void loadData(true); }} className="w-full rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">Check saved selection</button>}{formError&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">{formError}</div>}<div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900"><p className="flex items-center gap-2 font-extrabold"><CreditCard size={15}/> Paid internship program</p><p className="mt-1">The displayed amount is the program fee. Payment does not guarantee employment or immediate enrollment. Student Admin reviews your profile after verified payment.</p>{hasUnpaidSession && <p className="mt-2 font-bold">Your selection window has {countdown} remaining.</p>}</div><div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:justify-end"><button type="button" onClick={closeModal} disabled={submitting} className="rounded-xl border px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button><button type="submit" disabled={submitting||!canSelect||!chosenPlan||!validDob(dob)} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-extrabold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{submitting?<><LoaderCircle size={17} className="animate-spin"/> Saving selection…</>:<>Continue to payment <ArrowRight size={17}/></>}</button></div></form></section></div>}
  </main>;
}
function Stat({label,value,detail,success=false}:{label:string;value:string;detail:string;success?:boolean}) {
  return <div className={`rounded-2xl border p-4 ${success?"border-emerald-100 bg-emerald-50":"border-slate-200 bg-slate-50"}`}><p className={`text-[10px] font-black uppercase tracking-[.18em] ${success?"text-emerald-700":"text-slate-500"}`}>{label}</p><p className={`mt-2 truncate text-base font-extrabold ${success?"text-emerald-800":"text-slate-900"}`}>{success&&<Check size={16} className="mr-1 inline"/>}{value}</p><p className={`mt-1 text-xs ${success?"text-emerald-700":"text-slate-500"}`}>{detail}</p></div>;
}
function Empty({title,message,onClick}:{title:string;message:string;onClick:()=>void}) {
  return <div className="rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center"><BriefcaseBusiness className="mx-auto text-slate-400" size={29}/><h2 className="mt-4 text-xl font-black">{title}</h2><p className="mt-2 text-sm text-slate-500">{message}</p><button onClick={onClick} className="mt-5 rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold hover:bg-slate-50">Clear filters / refresh</button></div>;
}
function LockedScreen({title,message,action,onAction,refreshing}:{title:string;message:string;action:string;onAction:()=>void;refreshing:boolean}) {
  return <main className="grid min-h-screen place-items-center bg-slate-50 p-5"><section className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl"><LockKeyhole className="mx-auto text-amber-600" size={32}/><p className="mt-4 text-xs font-black uppercase tracking-[.2em] text-blue-700">CyberNet Careers</p><h1 className="mt-3 text-2xl font-black">{title}</h1><p className="mt-3 text-sm leading-6 text-slate-600">{message}</p><button onClick={onAction} disabled={refreshing} className="mt-6 rounded-xl border px-5 py-3 text-sm font-bold disabled:opacity-60"><RefreshCw size={15} className={`mr-2 inline ${refreshing?"animate-spin":""}`}/>{action}</button></section></main>;
}
