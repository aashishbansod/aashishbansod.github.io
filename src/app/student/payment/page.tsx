"use client";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  CreditCard,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
type PlanCode = "ONE_MONTH" | "THREE_MONTHS" | "SIX_MONTHS";
type PaymentState = "loading" | "ready" | "processing" | "verifying" | "pending" | "failed";
type JsonObject = Record<string, unknown>;
type RazorpayResponse = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};
type RazorpayFailure = {
  error?: { description?: string; reason?: string; code?: string };
};
type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: { name?: string; email?: string; contact?: string };
  notes?: Record<string, string>;
  theme?: { color?: string };
  modal?: { escape?: boolean; backdropclose?: boolean; ondismiss?: () => void };
  handler: (response: RazorpayResponse) => void | Promise<void>;
};
type RazorpayInstance = {
  open: () => void;
  close?: () => void;
  on?: (event: string, handler: (response: RazorpayFailure) => void) => void;
};
declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  }
}
type Plan = { duration: string; amountPaise: number };
const PLANS: Record<PlanCode, Plan> = {
  ONE_MONTH: { duration: "1 Month", amountPaise: 49900 },
  THREE_MONTHS: { duration: "3 Months", amountPaise: 99900 },
  SIX_MONTHS: { duration: "6 Months", amountPaise: 169900 },
};
const CREATE_ORDER_API = "/api/payment/create-order";
const STATUS_API = "/api/payment/status";
const CANCEL_API = "/api/payment/cancel";
const VERIFY_API = "/api/payment/verify";
const RAZORPAY_SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";
const INR = "INR";
const TIMEOUT_MS = 60000;
const READ_TIMEOUT_MS = 15000;
function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function num(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return 0;
}
function obj(value: unknown): JsonObject {
  return isObject(value) ? value : {};
}
function firstString(source: JsonObject, keys: string[]): string {
  for (const key of keys) {
    const value = str(source[key]);
    if (value) return value;
  }
  return "";
}
function firstNumber(source: JsonObject, keys: string[]): number {
  for (const key of keys) {
    const value = num(source[key]);
    if (value > 0) return value;
  }
  return 0;
}
function dataOf(payload: unknown): JsonObject {
  const root = obj(payload);
  const data = obj(root.data);
  return Object.keys(data).length > 0 ? data : root;
}
function money(paise: number, currency = INR): string {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(paise / 100);
  } catch {
    return `₹${(paise / 100).toFixed(2)}`;
  }
}
function normalizePlan(value: string | null): PlanCode | null {
  const normalized = (value || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (["ONE_MONTH", "1_MONTH", "1M"].includes(normalized)) return "ONE_MONTH";
  if (["THREE_MONTHS", "3_MONTHS", "3M"].includes(normalized)) return "THREE_MONTHS";
  if (["SIX_MONTHS", "6_MONTHS", "6M"].includes(normalized)) return "SIX_MONTHS";
  return null;
}
function apiMessage(payload: unknown, fallback: string): string {
  const root = obj(payload);
  return firstString(root, ["message", "error"]) || fallback;
}
function isSuccess(payload: unknown): boolean {
  return obj(payload).success === true;
}
function abortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
function domainKey(value: unknown): string {
  return str(value).normalize("NFKC").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
async function loadEnrollment(signal: AbortSignal): Promise<JsonObject> {
  const response = await fetch("/api/student/internships", { credentials: "same-origin", cache: "no-store", redirect: "error", signal, headers: { Accept: "application/json" } });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !isSuccess(payload)) throw new Error("Unable to confirm enrollment status.");
  return dataOf(payload);
}
function PaymentPageContent() {
  const router = useRouter();
  const search = useSearchParams();
  const rawInternshipId = str(search.get("internshipId"));
  const requestedInternshipId = /^[a-f0-9]{24}$/i.test(rawInternshipId) ? rawInternshipId.toLowerCase() : "";
  const requestedPlan = normalizePlan(search.get("planCode"));
  const [selection, setSelection] = useState<{ internshipId: string; planCode: PlanCode } | null>(null);
  const internshipId = selection?.internshipId || "";
  const planCode = selection?.planCode || null;
  const selectedPlan = planCode ? PLANS[planCode] : null;
  const [profileReady, setProfileReady] = useState(false);
  const [paymentId, setPaymentId] = useState("");
  const [verifiedAt, setVerifiedAt] = useState("");
  const [opsStatus, setOpsStatus] = useState("");
  const [reviewStatus, setReviewStatus] = useState("");
  const [reviewReady, setReviewReady] = useState(false);
  const [canChangePlan, setCanChangePlan] = useState(false);
  const [canRelease, setCanRelease] = useState(false);
  const [domain, setDomain] = useState("");
  const [assessmentSummary, setAssessmentSummary] = useState("");
  const identity = useRef({ studentId: "", applicationId: "", domain: "" });
  const [state, setState] = useState<PaymentState>("loading");
  const [razorpayLoaded, setRazorpayLoaded] = useState(false);
  const [checkoutScriptFailed, setCheckoutScriptFailed] = useState(false);
  const [checkoutScriptAttempt, setCheckoutScriptAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [title, setTitle] = useState("Selected internship");
  const [duration, setDuration] = useState(selectedPlan?.duration || "—");
  const [currency, setCurrency] = useState(INR);
  const [studentName, setStudentName] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const [applicationId, setApplicationId] = useState("");
  const [orderId, setOrderId] = useState("");
  const [retryDeadline, setRetryDeadline] = useState<number | null>(null);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const [checkoutExpiresAt, setCheckoutExpiresAt] = useState<number | null>(null);
  const [checkoutSecondsLeft, setCheckoutSecondsLeft] = useState<number | null>(null);
  const [baseAmountPaise, setBaseAmountPaise] = useState(selectedPlan?.amountPaise || 0);
  const [taxAmountPaise, setTaxAmountPaise] = useState(0);
  const [feeAmountPaise, setFeeAmountPaise] = useState(0);
  const [totalAmountPaise, setTotalAmountPaise] = useState(selectedPlan?.amountPaise || 0);
  const [taxLabel, setTaxLabel] = useState("Tax");
  const [feeLabel, setFeeLabel] = useState("Payment processing fee");
  const [receiptEmailSent, setReceiptEmailSent] = useState(false);
  const [paymentUncertain, setPaymentUncertain] = useState(false);
  const mounted = useRef(false);
  const profileRequest = useRef<AbortController | null>(null);
  const confirmationReceived = useRef(false);
  const checkout = useRef<RazorpayInstance | null>(null);
  const paymentStarted = useRef(false);
  const cancellationStarted = useRef(false);
  const activeOrder = useRef("");
  const verifyStarted = useRef(false);
  const countdownInterval = useRef<number | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      profileRequest.current?.abort();
      try { checkout.current?.close?.(); } catch {}
      checkout.current = null;
      if (countdownInterval.current !== null) window.clearInterval(countdownInterval.current);
      countdownInterval.current = null;
    };
  }, []);
  useEffect(() => {
    let disposed = false;
    let script: HTMLScriptElement | null = null;
    let poll: number | undefined;
    let timeout: number | undefined;
    const stop = () => {
      if (poll !== undefined) window.clearInterval(poll);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
    const ready = () => {
      if (disposed || typeof window.Razorpay !== "function") return false;
      stop();
      setRazorpayLoaded(true);
      setCheckoutScriptFailed(false);
      return true;
    };
    const fail = () => {
      if (disposed || ready()) return;
      stop();
      script?.remove();
      setRazorpayLoaded(false);
      setCheckoutScriptFailed(true);
    };
    if (typeof window.Razorpay === "function") {
      queueMicrotask(ready);
    } else {
      queueMicrotask(() => {
        if (disposed) return;
        setRazorpayLoaded(false);
        setCheckoutScriptFailed(false);
      });
      script = document.createElement("script");
      script.src = RAZORPAY_SCRIPT;
      script.async = true;
      script.addEventListener("load", ready);
      script.addEventListener("error", fail);
      poll = window.setInterval(ready, 150);
      timeout = window.setTimeout(fail, 15000);
      document.head.appendChild(script);
    }
    return () => {
      disposed = true;
      stop();
      script?.removeEventListener("load", ready);
      script?.removeEventListener("error", fail);
      script?.remove();
    };
  }, [checkoutScriptAttempt]);
  useEffect(() => {
    if (countdownInterval.current !== null) {
      window.clearInterval(countdownInterval.current);
      countdownInterval.current = null;
    }
    if (!checkoutExpiresAt) {
      return;
    }
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((checkoutExpiresAt - Date.now()) / 1000));
      setCheckoutSecondsLeft(remaining);
      if (remaining === 0 && countdownInterval.current !== null) {
        window.clearInterval(countdownInterval.current);
        countdownInterval.current = null;
      }
    };
    const initialUpdate = window.setTimeout(updateCountdown, 0);
    countdownInterval.current = window.setInterval(updateCountdown, 1000);
    return () => {
      window.clearTimeout(initialUpdate);
      if (countdownInterval.current !== null) window.clearInterval(countdownInterval.current);
      countdownInterval.current = null;
    };
  }, [checkoutExpiresAt]);
  useEffect(() => {
    if (retryDeadline === null) return;
    const tick = () => setRetrySeconds(Math.max(0, Math.floor((retryDeadline - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [retryDeadline]);
  const refreshProfile = useCallback(async () => {
    if (paymentStarted.current || verifyStarted.current || cancellationStarted.current || profileRequest.current) return;
    const controller = new AbortController();
    profileRequest.current = controller;
    setProfileReady(false);
    setCanRelease(false);
    setCanChangePlan(false);
    setNotice("");
    const timer = window.setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    try {
      const enrollmentRequestedAt = Date.now();
      const requestedAt = enrollmentRequestedAt;
      const resultRequest = fetch("/api/assessment/result", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: { Accept: "application/json" } }).then(async response => ({ response, payload: await response.json().catch(() => null) })).catch(() => null);
      const [response, enrollment, statusResponse] = await Promise.all([
        fetch("/api/student/profile", { credentials: "same-origin", redirect: "error", cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } }),
        loadEnrollment(controller.signal).catch(() => null),
        fetch(STATUS_API, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal, headers: { Accept: "application/json" } }),
      ]);
      const payload: unknown = await response.json().catch(() => null);
      if (response.status === 401) { router.replace("/login"); return; }
      if (!response.ok || obj(payload).success !== true) throw new Error("Unable to verify your student account.");
      const statusPayload: unknown = await statusResponse.json().catch(() => null);
      if (statusResponse.status === 401) { router.replace("/login"); return; }
      if (!statusResponse.ok || !isSuccess(statusPayload)) throw new Error("Payment status could not be confirmed. Do not pay again until status is checked.");
      const serverStatus = dataOf(statusPayload);
      const data = dataOf(payload);
      const profile = obj(data.student ?? data.profile ?? data);
      if (!mounted.current || profileRequest.current !== controller) return;
      const flow = obj(profile.flow ?? data.flow);
      const status = str(profile.paymentStatus).toLowerCase();
      const authorization = obj(profile.authorization ?? data.authorization);
      const restricted = flow.statusOnly === true || authorization.statusOnly === true || data.statusOnly === true || profile.statusOnly === true;
      const existingPayment = serverStatus.paymentVerified === true || serverStatus.reconciliationRequired === true || ["paid", "refunded", "reconciliation-required"].includes(status) || profile.paymentReconciliationRequired === true || flow.reconciliationRequired === true || Boolean(firstString(profile, ["paymentId", "razorpayPaymentId"]));
      if (!enrollment && (restricted || existingPayment)) {
        setPaymentUncertain(true);
        setCanRelease(false);
        setReviewReady(false);
        setRetryDeadline(null);
        setCheckoutExpiresAt(null);
        setState("failed");
        setError("Your payment or admission status is being checked. Do not make another payment. Refresh status or contact support.");
        return;
      }
      if (!enrollment) throw new Error("Unable to confirm enrollment status. Check status again.");
      if (!mounted.current || profileRequest.current !== controller) return;
      const enrollmentStudent = obj(enrollment.student);
      const internship = obj(enrollment.internship);
      const payment = obj(enrollment.payment);
      const operations = obj(enrollment.operations);
      const assignedDomain = str(internship.applicationDomain) || str(internship.selectionAssessmentDomain);
      const studentId = str(enrollmentStudent.studentId);
      const appId = str(enrollmentStudent.applicationId);
      if (!studentId || studentId !== str(profile.studentId) || !appId || !assignedDomain || domainKey(assignedDomain) !== domainKey(internship.selectionAssessmentDomain) || internship.mainAdminApproved !== true || internship.assessmentPassed !== true) throw new Error("Your approved domain and assessment could not be confirmed.");
      const score = internship.assessmentScore;
      const threshold = internship.assessmentPassingScore;
      if (typeof score !== "number" || typeof threshold !== "number" || !Number.isSafeInteger(score) || !Number.isSafeInteger(threshold) || threshold < 1 || score < threshold) throw new Error("Your assessment result requires review.");
      identity.current = { studentId, applicationId: appId, domain: domainKey(assignedDomain) };
      setDomain(assignedDomain);
      setAssessmentSummary(`${score} marks · Passing marks: ${threshold}`);
      setReviewStatus(str(profile.enrollmentReviewStatus) || firstString(operations, ["enrollmentReviewStatus"]));
      setReviewReady(flow.reviewReady === true);
      const storedInternshipId = str(profile.internshipId).toLowerCase();
      setOrderId(str(payment.existingOrderId));
      activeOrder.current = str(payment.existingOrderId);
      const storedPlan = normalizePlan(firstString(profile, ["internshipPlanCode", "internshipPlan"]));
      if (/^[a-f0-9]{24}$/.test(storedInternshipId) && storedPlan) {
        setSelection({ internshipId: storedInternshipId, planCode: storedPlan });
      } else {
        setSelection(null);
      }
      const amount = num(profile.paymentAmount) * 100;
      const verified = str(profile.paymentVerifiedAt);
      setStudentName(str(profile.fullName));
      setStudentEmail(str(profile.email));
      setApplicationId(appId);
      setOpsStatus(firstString(profile, ["studentOpsApprovalStatus", "operationsApprovalStatus"]).toLowerCase());

      if (serverStatus.paymentVerified === true && status === "paid" && payment.verified === true && profile.paymentVerified === true && Number.isFinite(Date.parse(verified)) && storedPlan && Number.isSafeInteger(amount) && amount === PLANS[storedPlan].amountPaise && str(profile.paymentCurrency).toUpperCase() === INR) {
        setTitle(firstString(profile, ["internshipTitle", "internshipTrack", "selectedInternshipDomain", "internshipDomain"]) || "Selected internship");
        setDuration(PLANS[storedPlan].duration);
        setTotalAmountPaise(amount);
        setBaseAmountPaise(amount);
        setPaymentId(firstString(profile, ["paymentId", "razorpayPaymentId"]));
        setOrderId(str(payment.existingOrderId));
        setVerifiedAt(verified);
        confirmationReceived.current = true;
        setPaymentUncertain(false);
        setReceiptEmailSent(payment.receiptEmailSent === true || profile.receiptEmailSent === true || profile.paymentReceiptEmailSent === true);
        setError("");
        setProfileReady(false);
        setState("pending");
        return;
      }
      if (serverStatus.paymentVerified === true || serverStatus.reconciliationRequired === true || status === "paid" || status === "refunded" || status === "reconciliation-required" || profile.paymentReconciliationRequired === true || payment.reconciliationRequired === true || firstString(profile, ["paymentId", "razorpayPaymentId"]) || confirmationReceived.current) {
        setPaymentUncertain(true);
        setState("failed");
        setError("An existing payment requires confirmation. Do not pay again until its status is reconciled.");
        return;
      }
      if (restricted) {
        setPaymentUncertain(true);
        setCanRelease(false);
        setState("failed");
        setError("Your account is restricted to status review. No further payment is available.");
        return;
      }
      if (serverStatus.checkoutReleaseRequired === true || payment.checkoutClosureRequired === true || (flow.checkoutExpired === true && payment.canResumeCheckout !== true)) {
        setProfileReady(false);
        setPaymentUncertain(true);
        setCanRelease(payment.canCancelCheckout === true && payment.reconciliationRequired !== true && !confirmationReceived.current);
        setState("failed");
        setError("Your previous checkout must be reconciled before another payment. You can release it and select your plan again if the server confirms it is unpaid.");
        return;
      }
      if (!/^[a-f0-9]{24}$/.test(storedInternshipId) || !storedPlan || authorization.mainAdminApproved !== true || authorization.assessmentPassed !== true || (flow.checkoutAllowed !== true && flow.canResumeCheckout !== true) || str(profile.adminApprovalStatus) !== "approved" || str(profile.applicationStatus) !== "approved" || ! ["passed", "evaluated"].includes(str(profile.assessmentStatus)) || str(profile.resultStatus) !== "passed" || !["unpaid", "pending", "failed"].includes(status) || !["selected", "payment-pending"].includes(str(profile.internshipStatus)) || amount !== PLANS[storedPlan].amountPaise || str(profile.paymentCurrency).toUpperCase() !== INR) throw new Error("Your saved selection could not be verified. Return to internship selection.");
      if (profile.internshipSelectionWindowExpired === true && flow.canResumeCheckout !== true && flow.checkoutAllowed !== true) throw new Error("Your enrollment window has expired.");
      const official = await resultRequest;
      if (!official) throw new Error("Official payment eligibility could not be loaded. Check status again.");
      const { response: resultResponse, payload: resultPayload } = official;
      if (resultResponse.status === 401) { router.replace("/login"); return; }
      const result = dataOf(resultPayload);
      const resultFlow = obj(result.planFlow);
      const resultStudent = obj(result.student);
      if (!resultResponse.ok || !isSuccess(resultPayload) || result.available !== true || result.studentSyncPending !== false || obj(result.assessment).passed !== true || str(resultStudent.studentId) !== studentId || domainKey(resultStudent.domain) !== domainKey(assignedDomain) || (resultFlow.checkoutAllowed !== true && resultFlow.resumeCheckoutAllowed !== true)) throw new Error("Official payment eligibility could not be confirmed.");
      const serverTime = Date.parse(str(result.serverTime));
      const credentialDeadline = Date.parse(str(resultFlow.paymentRetryDeadlineAt));
      const remaining = Math.min(num(serverStatus.paymentRetryRemainingSeconds), 259200, (credentialDeadline - serverTime) / 1000, num(resultFlow.remainingSeconds)) - Math.ceil((Date.now() - requestedAt) / 1000);
      if (!Number.isFinite(remaining) || remaining <= 0) throw new Error("Your payment eligibility window has expired.");
      if (!mounted.current || profileRequest.current !== controller || confirmationReceived.current || verifyStarted.current) return;
      setRetryDeadline(Date.now() + remaining * 1000);
      setRetrySeconds(Math.floor(remaining));
      const checkoutInfo = obj(payment.checkout);
      const expiry = Date.parse(str(checkoutInfo.expiresAt));
      const enrollmentTime = Date.parse(str(enrollment.serverTime));
      const checkoutRemaining = Math.min(num(checkoutInfo.remainingSeconds), (expiry - enrollmentTime) / 1000) - Math.ceil((Date.now() - enrollmentRequestedAt) / 1000);
      if (payment.hasExistingOrder === true && (!activeOrder.current || payment.canResumeCheckout !== true || !Number.isFinite(checkoutRemaining) || checkoutRemaining <= 0)) throw new Error("Existing checkout requires confirmation before payment.");
      if ((payment.canCreateOrder !== true || resultFlow.retryPaymentAllowed !== true) && (payment.canResumeCheckout !== true || resultFlow.resumeCheckoutAllowed !== true)) throw new Error("Payment is not currently available for this selection.");
      setCheckoutExpiresAt(activeOrder.current && Number.isFinite(checkoutRemaining) ? Date.now() + checkoutRemaining * 1000 : null);
      setCheckoutSecondsLeft(activeOrder.current ? Math.max(0, Math.floor(checkoutRemaining)) : null);
      if (serverStatus.checkoutAllowed !== true || str(serverStatus.razorpayOrderId) !== activeOrder.current || str(serverStatus.internshipId).toLowerCase() !== storedInternshipId || normalizePlan(str(serverStatus.internshipPlan)) !== storedPlan) throw new Error("Payment status changed. Refresh before continuing.");
      setCanChangePlan(serverStatus.canSelectAnotherPlan === true);
      setCanRelease(payment.canCancelCheckout === true);
      setTitle(firstString(profile, ["internshipTitle", "internshipTrack", "selectedInternshipDomain", "internshipDomain"]) || "Selected internship");
      setDuration(PLANS[storedPlan].duration);
      if ((requestedInternshipId && requestedInternshipId !== storedInternshipId) || (requestedPlan && requestedPlan !== storedPlan)) setNotice("Your current saved plan has been restored. Use Change plan to choose another duration.");
      setBaseAmountPaise(amount);
      setTotalAmountPaise(amount);
      setError("");
      setPaymentUncertain(false);
      setProfileReady(true);
      setState("ready");
    } catch (cause) {
      if (!mounted.current || profileRequest.current !== controller || verifyStarted.current) return;
      setProfileReady(false);
      setPaymentUncertain(true);
      setError(controller.signal.aborted ? "Status check timed out. Check payment status again or return to internships." : cause instanceof Error ? cause.message : "Unable to verify payment status.");

      setState("failed");
    } finally { controller.abort(); window.clearTimeout(timer); if (profileRequest.current === controller) profileRequest.current = null; }
  }, [requestedInternshipId, requestedPlan, router]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void refreshProfile(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshProfile]);
  const releaseCheckout = useCallback(async () => {
    if (!canRelease || paymentStarted.current || cancellationStarted.current || verifyStarted.current || confirmationReceived.current || profileRequest.current) return;
    cancellationStarted.current = true;
    paymentStarted.current = false;
    setProfileReady(false);
    setPaymentUncertain(true);
    setState("processing");
    setError("");
    try {
      checkout.current?.close?.();
      checkout.current = null;
      const response = await fetch("/api/student/profile", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000), headers: { Accept: "application/json" } });
      const payload: unknown = await response.json().catch(() => null);
      if (response.status === 401) { router.replace("/login"); return; }
      if (!response.ok || !isSuccess(payload)) throw new Error("Unable to check the current checkout.");
      const data = dataOf(payload);
      const profile = obj(data.student ?? data.profile ?? data);
      const flow = obj(profile.flow ?? data.flow);
      const enrollment = await loadEnrollment(AbortSignal.timeout(20000));
      const payment = obj(enrollment.payment);
      const currentOrder = str(payment.existingOrderId);
      const revision = payment.checkoutRevision;
      if (payment.hasExistingOrder === true && !currentOrder) throw new Error("Existing checkout requires administrative confirmation.");
      if (confirmationReceived.current || verifyStarted.current || profile.paymentVerified === true || profile.paymentReconciliationRequired === true || flow.reconciliationRequired === true || firstString(profile, ["paymentId", "razorpayPaymentId"]) || ["paid", "refunded", "reconciliation-required"].includes(str(profile.paymentStatus))) throw new Error("Payment requires confirmation. Do not pay again.");
      if (!currentOrder) {
        if (flow.canChangePlan !== true) throw new Error("Checkout status is not confirmed.");
        router.replace("/student/internships");
        return;
      }
      if (payment.canCancelCheckout !== true || (activeOrder.current && activeOrder.current !== currentOrder)) throw new Error("Checkout changed. Refresh payment status.");
      if (str(profile.internshipId).toLowerCase() !== internshipId || normalizePlan(str(profile.internshipPlanCode)) !== planCode || !/^order_[A-Za-z0-9]+$/.test(currentOrder) || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new Error("Checkout identity could not be confirmed.");
      const cancelled = await fetch(CANCEL_API, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000), headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ orderId: currentOrder, checkoutRevision: revision, mode: "release" }) });
      const result: unknown = await cancelled.json().catch(() => null);
      const released = dataOf(result);
      if (!cancelled.ok || !isSuccess(result) || released.selectionReleased !== true || released.orderId !== currentOrder || released.paymentVerified !== false) throw new Error(apiMessage(result, "Checkout could not be safely released."));
      if (confirmationReceived.current || verifyStarted.current) return;
      activeOrder.current = "";
      router.replace("/student/internships");
    } catch (cause) {
      if (!mounted.current || confirmationReceived.current || verifyStarted.current) return;
      setState("failed");
      setError(cause instanceof Error ? cause.message : "Checkout status could not be confirmed.");
    } finally { cancellationStarted.current = false; }
  }, [internshipId, planCode, router, canRelease]);
  const goBack = useCallback(() => {
    if (paymentStarted.current || verifyStarted.current || cancellationStarted.current || confirmationReceived.current) return;
    profileRequest.current?.abort();
    router.replace("/student/internships");
  }, [router]);
  useEffect(() => {
    if (checkoutSecondsLeft !== 0 || !activeOrder.current || confirmationReceived.current) return;
    const expireCheckout = window.setTimeout(() => {
      setProfileReady(false);
      if (paymentStarted.current && !verifyStarted.current) { try { checkout.current?.close?.(); } catch {} }
      if (state === "ready") {
        setPaymentUncertain(true);
        setState("failed");
        setError("Checkout expired. Check payment status before continuing.");
      }
    }, 0);
    return () => window.clearTimeout(expireCheckout);
  }, [checkoutSecondsLeft, state]);
  const createOrder = useCallback(async () => {
    if (!profileReady || !internshipId || !planCode || retryDeadline === null || Date.now() >= retryDeadline) throw new Error("Select an internship plan before continuing.");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(CREATE_ORDER_API, {
        method: "POST",
        credentials: "same-origin", redirect: "error",
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({ internshipId, planCode }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok || !isSuccess(payload)) {
        throw new Error(apiMessage(payload, `Unable to prepare payment (HTTP ${response.status}).`));
      }
      const root = obj(payload);
      const data = dataOf(payload);
      const order = obj(data.order);
      const razorpayOrder = obj(data.razorpayOrder);
      const orderIdValue =
        firstString(data, ["orderId", "razorpayOrderId"]) ||
        firstString(order, ["id", "orderId"]) ||
        firstString(razorpayOrder, ["id", "orderId"]) ||
        firstString(root, ["orderId", "razorpayOrderId"]);
      if (/^order_[A-Za-z0-9]+$/.test(orderIdValue)) activeOrder.current = orderIdValue;
      const keyId =
        firstString(data, ["keyId", "key", "razorpayKeyId"]) ||
        firstString(root, ["keyId", "key", "razorpayKeyId"]);
      const amountPaise =
        firstNumber(data, ["totalAmountInPaise", "amountInPaise", "payableAmountInPaise"]) ||
        firstNumber(order, ["amount"]) ||
        firstNumber(razorpayOrder, ["amount"]);
      const currencyValue =
        (firstString(data, ["currency"]) || firstString(order, ["currency"])).toUpperCase();
      if (!/^order_[A-Za-z0-9]+$/.test(orderIdValue) || !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId) || !Number.isSafeInteger(amountPaise) || amountPaise !== PLANS[planCode].amountPaise || str(data.internshipId).toLowerCase() !== internshipId || normalizePlan(str(data.planCode)) !== planCode || str(data.razorpayOrderId) !== orderIdValue || str(data.studentId) !== identity.current.studentId || str(data.applicationId) !== identity.current.applicationId || data.ledgerRecorded !== true || data.paymentVerified !== false || data.reconciliationRequired === true) {
        throw new Error("The payment service returned incomplete order details. Please try again.");
      }
      if (currencyValue !== INR) throw new Error("The selected payment currency is not supported.");
      const internship = obj(data.internship);
      const student = obj(data.student);
      const pricing = obj(data.pricing);
      const checkoutSession = obj(data.checkoutSession);
      const revision = data.checkoutRevision;
      if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || data.checkoutAllowed !== true) throw new Error("Checkout revision could not be confirmed.");
      const checkoutExpiryValue = firstString(data, ["checkoutSessionExpiresAt", "checkoutExpiresAt"]) || firstString(checkoutSession, ["expiresAt"]);
      const checkoutExpiryTimestamp = checkoutExpiryValue ? Date.parse(checkoutExpiryValue) : Number.NaN;
      if (!Number.isFinite(checkoutExpiryTimestamp) || checkoutExpiryTimestamp <= Date.now()) throw new Error("The checkout session has expired. Check payment status before continuing.");
      const taxes = obj(data.tax);
      const fees = obj(data.fees);
      const titleValue =
        firstString(data, ["title", "internshipTitle", "programName", "internshipName"]) ||
        firstString(internship, ["title", "name", "internshipTitle"]) ||
        "CyberNet Internship Program";
      const durationValue =
        firstString(data, ["duration", "planDuration"]) ||
        firstString(pricing, ["duration", "planDuration"]) ||
        PLANS[planCode].duration;
      const baseValue =
        firstNumber(data, ["baseAmountInPaise", "subtotalInPaise", "planAmountInPaise"]) ||
        firstNumber(pricing, ["baseAmountInPaise", "subtotalInPaise", "amountInPaise"]) ||
        PLANS[planCode].amountPaise;
      const taxValue =
        num(data.taxAmountInPaise) ||
        num(data.gstAmountInPaise) ||
        num(taxes.amountInPaise) ||
        num(taxes.amount);
      const feeValue =
        num(data.processingFeeInPaise) ||
        num(data.razorpayFeeInPaise) ||
        num(fees.amountInPaise) ||
        num(fees.amount);
      if (baseValue !== amountPaise || taxValue !== 0 || feeValue !== 0) throw new Error("The checkout amount does not match the selected plan.");
      const email =
        firstString(data, ["receiptEmail", "email", "studentEmail"]) ||
        firstString(student, ["email", "receiptEmail"]);
      const name =
        firstString(data, ["studentName", "fullName", "name"]) ||
        firstString(student, ["fullName", "name"]);
      const appId =
        firstString(data, ["applicationId"]) ||
        firstString(student, ["applicationId"]);
      if (mounted.current) {
        setTitle(titleValue);
        setDuration(durationValue);
        setCurrency(currencyValue);
        setStudentName(previous => name || previous);
        setStudentEmail(previous => email || previous);
        setApplicationId(appId);
        setOrderId(orderIdValue);
        setBaseAmountPaise(baseValue);
        setTaxAmountPaise(Math.max(0, taxValue));
        setFeeAmountPaise(Math.max(0, feeValue));
        setTaxLabel(firstString(data, ["taxLabel"]) || firstString(taxes, ["label", "name"]) || "GST / applicable tax");
        setFeeLabel(firstString(data, ["feeLabel"]) || firstString(fees, ["label", "name"]) || "Payment processing fee");
        setTotalAmountPaise(amountPaise);
        setCheckoutExpiresAt(Number.isFinite(checkoutExpiryTimestamp) ? checkoutExpiryTimestamp : null);
      }
      return {
        orderId: orderIdValue,
        revision,
        keyId,
        amountPaise,
        currency: currencyValue,
        title: titleValue,
        duration: durationValue,
        email,
        name,
        appId,
        checkoutExpiresAt: Number.isFinite(checkoutExpiryTimestamp) ? checkoutExpiryTimestamp : null,
      };
    } finally {
      window.clearTimeout(timer);
    }
  }, [internshipId, planCode, profileReady, retryDeadline]);
  const verifyPayment = useCallback(async (
    createdOrder: {
      orderId: string;
      amountPaise: number;
      title: string;
      duration: string;
      email: string;
    },
    responseData: RazorpayResponse,
  ) => {
    if (verifyStarted.current) return;
    verifyStarted.current = true;
    confirmationReceived.current = true;
    try {
      if (!/^pay_[A-Za-z0-9]+$/.test(responseData?.razorpay_payment_id || "") || !/^order_[A-Za-z0-9]+$/.test(responseData?.razorpay_order_id || "") || !/^[a-f0-9]{64}$/i.test(responseData?.razorpay_signature || "")) {
        throw new Error("The payment provider returned an incomplete confirmation.");
      }
      if (responseData.razorpay_order_id !== createdOrder.orderId) {
        throw new Error("The payment order could not be matched. Please contact support before trying again.");
      }
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const response = await fetch(VERIFY_API, {
          method: "POST",
          credentials: "same-origin", redirect: "error",
          cache: "no-store",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Requested-With": "XMLHttpRequest",
          },
          body: JSON.stringify({
            internshipId,
            planCode,
            razorpayOrderId: responseData.razorpay_order_id,
            razorpayPaymentId: responseData.razorpay_payment_id,
            razorpaySignature: responseData.razorpay_signature,
          }),
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok || !isSuccess(payload)) {
          throw new Error(apiMessage(payload, `Payment confirmation is not complete (HTTP ${response.status}).`));
        }
        const root = obj(payload);
        const data = dataOf(payload);
        if (root.verified !== true || root.reconciliationRequired !== false || data.verified !== true || str(data.razorpayOrderId) !== createdOrder.orderId || str(data.razorpayPaymentId) !== responseData.razorpay_payment_id || num(data.amountInPaise) !== createdOrder.amountPaise || str(data.currency) !== INR || str(data.internshipId).toLowerCase() !== internshipId || normalizePlan(str(data.planCode)) !== planCode) {
          throw new Error("Payment confirmation could not be verified.");
        }
        const paymentStatus = firstString(data, ["paymentStatus", "status"]).toLowerCase();
        if (paymentStatus !== "paid") {
          throw new Error("Your payment is not yet confirmed. If your bank shows a debit, do not pay again; contact support to check the transaction.");
        }
        const ops = firstString(data, ["studentOpsApprovalStatus", "operationsApprovalStatus"]).toLowerCase();
        if (str(data.studentId) !== identity.current.studentId || str(data.applicationId) !== identity.current.applicationId || domainKey(data.domain) !== identity.current.domain) throw new Error("Payment enrollment identity could not be confirmed.");
        const receipt = obj(data.receipt);
        const emailSent =
          data.receiptEmailSent === true ||
          data.emailSent === true ||
          data.receiptSent === true ||
          receipt.emailSent === true ||
          receipt.receiptEmailSent === true;
        if (!mounted.current) return;
        setReceiptEmailSent(emailSent);
        setNotice(
          emailSent
            ? "Payment confirmed. Your receipt has been sent to your registered email."
            : "Payment confirmed. Your receipt may take a little time to arrive."
        );
        setPaymentId(responseData.razorpay_payment_id);
        setVerifiedAt(firstString(data, ["paymentVerifiedAt", "verifiedAt", "paymentCompletedAt"]));
        setOpsStatus(ops);
        setReviewStatus(str(data.enrollmentReviewStatus));
        setReviewReady(data.reviewReady === true);
        setPaymentUncertain(false);
        setProfileReady(false);
        setState("pending");
        checkout.current = null;
      } finally {
        window.clearTimeout(timer);
      }
    } finally {
      verifyStarted.current = false;
    }
  }, [internshipId, planCode]);
  const startPayment = useCallback(async () => {
    if (profileRequest.current || cancellationStarted.current || paymentStarted.current || verifyStarted.current || confirmationReceived.current || state !== "ready" || !profileReady || paymentUncertain || retryDeadline === null || Date.now() >= retryDeadline || (checkoutExpiresAt !== null && Date.now() >= checkoutExpiresAt)) return;
    if (!internshipId || !planCode) {
      setState("failed");
      setError("Internship details are missing. Please select a plan again.");
      return;
    }
    if (!razorpayLoaded || !window.Razorpay) {
      setCheckoutScriptFailed(true);
      setRazorpayLoaded(false);
      return;
    }
    paymentStarted.current = true;
    setState("processing");
    setError("");
    setNotice("");
    try {
      const created = await createOrder();
      if (!mounted.current) return;
      const Razorpay = window.Razorpay;
      if (!created.checkoutExpiresAt || created.checkoutExpiresAt <= Date.now()) throw new Error("Checkout session expired.");
      if (!Razorpay) throw new Error("Secure checkout is unavailable. Please refresh the page.");
      try {
        checkout.current?.close?.();
      } catch {}
      checkout.current = null;
      const instance = new Razorpay({
        key: created.keyId,
        amount: created.amountPaise,
        currency: created.currency,
        name: "CyberNet",
        description: `${created.title} - ${created.duration}`,
        order_id: created.orderId,
        prefill: {
          name: created.name || undefined,
          email: created.email || undefined,
        },
        notes: {
          internshipId,
          planCode,
          ...(created.appId ? { applicationId: created.appId } : {}),
        },
        theme: { color: "#155eef" },
        modal: {
          escape: true,
          backdropclose: false,
          ondismiss: () => {
            paymentStarted.current = false;
            if (!mounted.current) return;
            if (verifyStarted.current || confirmationReceived.current) return;
            setProfileReady(false);
            setPaymentUncertain(true);
            setState("failed");
            setError("Checkout closed. Your plan remains saved. Checking payment status before retry.");
            checkout.current = null;
            if (cancellationStarted.current) return;
            cancellationStarted.current = true;
            void (async () => {
              try {
                const cancelled = await fetch(CANCEL_API, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ orderId: created.orderId, checkoutRevision: created.revision, mode: "retry" }) });
                const payload: unknown = await cancelled.json().catch(() => null);
                const data = dataOf(payload);
                if (!cancelled.ok || !isSuccess(payload) || data.selectionPreserved !== true || data.checkoutClosed !== true || data.paymentVerified !== false || data.orderId !== created.orderId) throw new Error("Checkout status requires confirmation. Do not pay again until checked.");
                if (mounted.current && !confirmationReceived.current && !verifyStarted.current) {
                  activeOrder.current = "";
                  setOrderId("");
                  setCheckoutExpiresAt(null);
                  setCheckoutSecondsLeft(null);
                }
              } catch {
                if (mounted.current && !confirmationReceived.current) setError("Checkout closed. Payment status still requires confirmation. Do not pay again until checked.");
              } finally {
                cancellationStarted.current = false;
                if (mounted.current && !verifyStarted.current) void refreshProfile();
              }
            })();
          },
        },
        handler: async (razorpayResponse) => {
          if (!mounted.current) return;
          confirmationReceived.current = true;
          profileRequest.current?.abort();
          setState("verifying");
          setError("");
          setNotice("Payment received. Confirming your payment...");
          try {
            await verifyPayment(created, razorpayResponse);
          } catch (verificationError) {
            if (!mounted.current) return;
            setPaymentUncertain(true);
            setError(
              abortError(verificationError)
                ? "Payment was returned by checkout, but server confirmation timed out. Do not pay again. Contact CyberNet support and share your order reference."
                : verificationError instanceof Error
                  ? `${verificationError.message} Do not make another payment until this transaction is checked.`
                  : "Payment confirmation is pending. Do not pay again until CyberNet support checks the transaction."
            );
            setNotice("");
            setState("failed");
          } finally {
            paymentStarted.current = false;
          }
        },
      });
      instance.on?.("payment.failed", (failure) => {
        if (!mounted.current || verifyStarted.current || confirmationReceived.current) return;
        setNotice(failure.error?.description || "Payment attempt failed. Retry inside checkout or close it to check status.");
        return;
      });
      checkout.current = instance;
      instance.open();
    } catch (paymentError) {
      paymentStarted.current = false;
      if (!mounted.current) return;
      setError(
        abortError(paymentError)
          ? "The request timed out. If your bank or UPI app shows a debit, do not pay again before checking the transaction."
          : paymentError instanceof Error
            ? paymentError.message
            : "Unable to start payment. Please try again."
      );
      setProfileReady(false);
      setPaymentUncertain(true);
      setState("failed");
    }
  }, [createOrder, internshipId, planCode, razorpayLoaded, state, verifyPayment, profileReady, paymentUncertain, retryDeadline, checkoutExpiresAt, refreshProfile]);
  const retry = useCallback(() => { if (paymentStarted.current || verifyStarted.current || cancellationStarted.current) return; try { checkout.current?.close?.(); } catch {} checkout.current = null; void refreshProfile(); }, [refreshProfile]);
  useEffect(() => {
    if (state !== "pending" && !(state === "failed" && paymentUncertain)) return;
    const interval = window.setInterval(() => { if (!document.hidden && !profileRequest.current && !verifyStarted.current && !paymentStarted.current) void refreshProfile(); }, 30000);
    return () => window.clearInterval(interval);
  }, [state, paymentUncertain, refreshProfile]);
  useEffect(() => {
    const onFocus = () => { if (!document.hidden) void refreshProfile(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshProfile]);
  const busy = state === "processing" || state === "verifying";
  const reviewLabel = opsStatus === "approved" ? "Approved" : opsStatus === "rejected" ? "Rejected — contact support" : !reviewReady ? "Enrollment synchronization pending" : ["on_hold", "on-hold", "hold"].includes(reviewStatus) ? "On hold — check your email" : "Awaiting Student Admin review";
  const canPay = state === "ready" && profileReady && !paymentUncertain && razorpayLoaded && retrySeconds > 0 && checkoutSecondsLeft !== 0 && Boolean(internshipId && planCode);
  return (
    <>
      <main className="min-h-screen bg-slate-50 text-slate-900">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex min-h-[68px] w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
            <div>
              <h1 className="text-xl font-black tracking-tight sm:text-2xl">Internship Fee Payment</h1>
              <p className="mt-1 text-xs text-slate-500">Your saved plan, secure payment and admission status</p>
            </div>
            <button
              type="button"
              onClick={goBack}
              disabled={busy || state === "pending" || paymentUncertain || !profileReady}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          </div>
        </header>
        <section className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
          {state === "pending" ? (
            <section className="mx-auto max-w-3xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl">
              <div className="bg-gradient-to-br from-blue-950 to-blue-700 p-8 text-center text-white sm:p-12">
                <CheckCircle2 className="mx-auto h-16 w-16 text-blue-100"/>
                <h2 className="mt-5 text-3xl font-black">Payment Successful</h2>
                <p className="mt-2 text-sm text-blue-100">Your payment has been verified by the server.</p>
                <p className="mt-5 text-4xl font-black">{money(totalAmountPaise, currency)}</p>
              </div>
              <div className="space-y-4 p-6 sm:p-8">
                <SummaryRow label="Internship" value={title}/><SummaryRow label="Duration" value={duration}/>
                <SummaryRow label="Approved domain" value={domain}/>
                <SummaryRow label="Selection assessment" value={assessmentSummary}/>
                {studentName && <SummaryRow label="Student" value={studentName}/>}
                {applicationId && <SummaryRow label="Application ID" value={applicationId}/>}
                {paymentId && <SummaryRow label="Transaction ID" value={paymentId}/>}
                {orderId && <SummaryRow label="Order reference" value={orderId}/>}
                {verifiedAt && Number.isFinite(Date.parse(verifiedAt)) && <SummaryRow label="Verified at" value={new Date(verifiedAt).toLocaleString("en-IN")}/>}
                {studentEmail && <SummaryRow label="Receipt email" value={studentEmail}/>}
                {receiptEmailSent && <p className="text-sm text-emerald-700">Receipt sent to your registered email.</p>}
                <div className="rounded-2xl border border-slate-200 p-5">
                  <h3 className="text-lg font-black">Student Admin Enrollment Review</h3>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <InfoTile icon={<CheckCircle2/>} label="Payment" value="Verified"/>
                    <InfoTile icon={<Clock3/>} label="Student Admin" value={reviewLabel}/>
                    <InfoTile icon={<LockKeyhole/>} label="Internship credentials" value={"Separate account activation"}/>
                    <InfoTile icon={<ShieldCheck/>} label="Dashboard" value={"Locked in applicant portal"}/>
                  </div>
                </div>
                <div role="status" className="rounded-2xl border border-blue-200 bg-blue-50 p-5">
                  <h3 className="font-extrabold text-blue-950">{opsStatus === "approved" ? "Admission approved" : opsStatus === "rejected" ? "Admission decision recorded" : reviewReady && reviewStatus === "pending" ? "Application submitted for review" : "Enrollment processing"}</h3>
                  <p className="mt-2 text-sm leading-6 text-blue-900">{opsStatus === "approved" ? "Sign in using your separate internship credentials once received. Your applicant credentials cannot open the internship dashboard." : opsStatus === "rejected" ? "Contact support for your admission decision and any applicable payment resolution." : reviewReady && reviewStatus === "pending" ? "Your payment has been verified successfully. Your profile has been forwarded to our Student Admin team for review. We aim to complete your profile verification within 48 hours. Once approved, your permanent Intern ID and dashboard login credentials will be sent to your registered email address." : "Your payment is verified. Enrollment synchronization is still pending; forwarding to Student Administration has not yet been confirmed."}</p>
                  <p className="mt-3 text-sm font-semibold text-blue-950">Do not make another payment for this enrollment.</p>
                </div>
                <p className="text-sm text-slate-600">Your applicant credentials are no longer valid. Keep your transaction ID for future support.</p>
                <Link href="/payment-confirmation" prefetch={false} className="block text-center font-semibold text-blue-700">View private payment confirmation</Link>
                <Link href="/" className="block w-full rounded-xl bg-blue-700 px-4 py-3 text-center font-bold text-white hover:bg-blue-800">Return to Home</Link>
              </div>
            </section>
          ) : state === "failed" && paymentUncertain && !canRelease ? (
            <section className="mx-auto max-w-2xl rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-sm">
              <Clock3 className="mx-auto h-12 w-12 text-amber-600" />
              <h2 className="mt-4 text-2xl font-black">Payment status under review</h2>
              <p role="status" className="mt-3 text-sm leading-6 text-slate-700">{error || "Your payment status has not yet been confirmed."}</p>
              <p className="mt-3 font-bold text-amber-900">Do not pay again until the server confirms your eligibility.</p>
              {orderId
                ? <Link href="/payment-confirmation" prefetch={false} className="mt-6 block rounded-xl bg-blue-600 px-5 py-3 font-bold text-white">Check payment confirmation</Link>
                : <button type="button" onClick={retry} className="mt-6 w-full rounded-xl bg-blue-600 px-5 py-3 font-bold text-white">Refresh payment status</button>}
              <a href="mailto:hr@cncareers.me" className="mt-4 inline-block text-sm font-semibold text-blue-700">Contact support</a>
            </section>
          ) : (!internshipId || !planCode) && !paymentUncertain && state === "failed" ? (
            <div className="mx-auto max-w-xl rounded-3xl border border-red-200 bg-white p-8 text-center shadow-sm">
              <XCircle className="mx-auto h-12 w-12 text-red-500" />
              <h2 className="mt-4 text-xl font-black">Select an internship plan</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">{error || "No saved internship plan could be confirmed. Check your status or select a plan."}</p>
              <button onClick={retry} className="mt-6 mr-2 rounded-xl border px-5 py-3 text-sm font-bold">Check status</button>
              <button onClick={goBack} className="mt-6 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700">Back to internships</button>
            </div>
          ) : (
            <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
              <div className="space-y-5">
                <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
                  <div className="bg-gradient-to-r from-blue-950 to-blue-700 px-6 py-6 text-white sm:px-8">
                    <div className="flex items-start gap-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15">
                        <CreditCard className="h-6 w-6" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-100">Selected internship</p>
                        <h2 className="mt-2 text-xl font-black leading-tight sm:text-2xl">{title}</h2>
                        <p className="mt-2 text-sm font-medium text-blue-100">{duration} · INR</p>
                      </div>
                    </div>
                  </div>
                  <div className="grid gap-3 p-5 sm:grid-cols-2 sm:p-6">
                    <InfoTile icon={<CheckCircle2 className="h-5 w-5" />} label="Approved domain" value={domain || "Awaiting verification"} />
                    <InfoTile icon={<CheckCircle2 className="h-5 w-5" />} label="Main Admin assessment" value={assessmentSummary || "Awaiting verification"} />
                    <InfoTile icon={<ShieldCheck className="h-5 w-5" />} label="Secure checkout" value="Razorpay" />
                    <InfoTile icon={<Clock3 className="h-5 w-5" />} label="After payment" value="Server verification" />
                    {studentName ? <InfoTile icon={<CheckCircle2 className="h-5 w-5" />} label="Student" value={studentName} /> : null}
                    {studentEmail ? <InfoTile icon={<Mail className="h-5 w-5" />} label="Receipt email" value={studentEmail} /> : null}
                    {applicationId ? <InfoTile icon={<CheckCircle2 className="h-5 w-5" />} label="Application ID" value={applicationId} /> : null}
                  </div>
                </section>
                <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex items-start gap-3">
                    <div className="rounded-xl bg-emerald-50 p-2 text-emerald-700"><ShieldCheck className="h-5 w-5" /></div>
                    <div>
                      <h3 className="font-extrabold">What happens next?</h3>
                      <p className="mt-1 text-sm leading-6 text-slate-600">
                        After payment is confirmed, your payment receipt will be processed and your application will go to Student Admin for review. Dashboard access stays locked until approval.
                      </p>
                    </div>
                  </div>
                  <div className="mt-5 grid gap-3 sm:grid-cols-3">
                    <ProcessStep number="1" title="Pay securely" text="Complete the payment in Razorpay Checkout." />
                    <ProcessStep number="2" title="Payment confirmation" text="Your payment is checked before the status is updated." />
                    <ProcessStep number="3" title="Operations review" text="Student Admin reviews your verified enrollment before dashboard activation." />
                  </div>
                </section>
              </div>
              <aside className="h-fit lg:sticky lg:top-6">
                <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-lg shadow-slate-200/60">
                  <div className="border-b border-slate-100 px-6 py-5">
                    <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-slate-400">Payment summary</p>
                    <h2 className="mt-1 text-xl font-black">Review your plan</h2>
                  </div>
                  <div className="space-y-5 p-6">
                    <SummaryRow label="Internship" value={title} />
                    <SummaryRow label="Duration" value={duration} />
                    <SummaryRow label="Currency" value={currency} />
                    <div className="space-y-3 rounded-2xl bg-slate-50 p-4">
                      <SummaryRow label="Plan fee" value={baseAmountPaise > 0 ? money(baseAmountPaise, currency) : "Awaiting verification"} />
                      {taxAmountPaise > 0 ? <SummaryRow label={taxLabel} value={money(taxAmountPaise, currency)} /> : null}
                      {feeAmountPaise > 0 ? <SummaryRow label={feeLabel} value={money(feeAmountPaise, currency)} /> : null}
                      <div className="border-t border-slate-200 pt-3">
                        <div className="flex items-end justify-between gap-3">
                          <span className="text-sm font-bold text-slate-600">Total payable</span>
                          <span className="text-2xl font-black tracking-tight">{totalAmountPaise > 0 ? money(totalAmountPaise, currency) : "—"}</span>
                        </div>
                      </div>
                    </div>
                    {retryDeadline !== null && <div className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900"><p className="font-bold">Payment eligibility remaining</p><p className="mt-1 font-mono tabular-nums">{Math.floor(retrySeconds / 3600)}h {Math.floor(retrySeconds % 3600 / 60)}m {retrySeconds % 60}s</p><p className="mt-1 text-xs">Your original 72-hour login window does not restart when you close checkout, change plans or sign in again.</p></div>}
                    {checkoutExpiresAt !== null && checkoutSecondsLeft !== null ? (
                      <div className={`rounded-xl border p-3 ${checkoutSecondsLeft > 0 ? "border-blue-100 bg-blue-50" : "border-amber-200 bg-amber-50"}`}>
                        <div className="flex items-center justify-between gap-3">
                          <span className={`text-xs font-semibold ${checkoutSecondsLeft > 0 ? "text-blue-800" : "text-amber-800"}`}>
                            {checkoutSecondsLeft > 0 ? "Checkout session time remaining" : "Website checkout session ended"}
                          </span>
                          <span className={`font-mono text-sm font-black tabular-nums ${checkoutSecondsLeft > 0 ? "text-blue-900" : "text-amber-900"}`}>
                            {Math.floor(checkoutSecondsLeft / 60).toString().padStart(2, "0")}:{(checkoutSecondsLeft % 60).toString().padStart(2, "0")}
                          </span>
                        </div>
                        <p className={`mt-1 text-[11px] leading-5 ${checkoutSecondsLeft > 0 ? "text-blue-700" : "text-amber-800"}`}>
                          {checkoutSecondsLeft > 0
                            ? "This is the website session timer. Razorpay may still process an already-open checkout; payment verification remains authoritative."
                            : "The website session has ended. Check payment status before continuing. Do not pay again if a previous attempt may have debited your account."}
                        </p>
                      </div>
                    ) : null}
                    {(state === "ready" || state === "loading") && !checkoutScriptFailed ? (
                      <button
                        type="button"
                        onClick={startPayment}
                        disabled={!canPay}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-4 text-sm font-extrabold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {!razorpayLoaded ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <LockKeyhole className="h-5 w-5" />}
                        {!profileReady ? "Checking saved plan" : razorpayLoaded ? (orderId ? "Resume secure payment" : "Continue to secure payment") : "Preparing secure checkout"}
                        {razorpayLoaded ? <ArrowRight className="h-4 w-4" /> : null}
                      </button>
                    ) : null}
                    {checkoutScriptFailed && (state === "ready" || state === "loading") ? (
                      <div role="alert" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                        <p>Secure checkout could not load within 15 seconds. Your saved plan is unchanged. Check your connection or browser content blocker and retry.</p>
                        <button type="button" onClick={() => { setCheckoutScriptFailed(false); setCheckoutScriptAttempt(value => value + 1); }} className="w-full rounded-xl bg-blue-600 px-4 py-3 font-bold text-white hover:bg-blue-700">Retry secure checkout</button>
                      </div>
                    ) : null}
                    {state === "ready" && <button type="button" onClick={() => { if (activeOrder.current) { if (canRelease) void releaseCheckout(); else void refreshProfile(); } else if (canChangePlan) goBack(); }} disabled={orderId ? !canRelease : !canChangePlan} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Change plan</button>}
                    {busy ? <StatusPanel title={state === "processing" ? "Secure checkout" : "Confirming payment"} text={state === "processing" ? "Please wait while your payment is prepared." : "Please wait while your payment is confirmed."} /> : null}
                    {error && state === "ready" ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
                    {notice ? <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm leading-6 text-blue-800">{notice}</p> : null}
                    {state === "failed" ? (
                      <div className={`rounded-2xl border p-4 ${paymentUncertain ? "border-amber-200 bg-amber-50" : "border-red-200 bg-red-50"}`}>
                        <div className="flex gap-3">
                          {paymentUncertain ? <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" /> : <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />}
                          <div>
                            <h3 className={`font-extrabold ${paymentUncertain ? "text-amber-900" : "text-red-900"}`}>{paymentUncertain ? "Payment confirmation needs review" : "Payment could not be completed"}</h3>
                            <p role="alert" className={`mt-1 text-sm leading-6 ${paymentUncertain ? "text-amber-800" : "text-red-800"}`}>{error || "Please try again or return to internship selection."}</p>
                          </div>
                        </div>
                        <div className={`mt-4 grid gap-3 ${paymentUncertain ? "grid-cols-1" : "grid-cols-2"}`}>
                          {<button type="button" onClick={retry} className="rounded-xl bg-blue-600 px-3 py-3 text-sm font-bold text-white hover:bg-blue-700">Check payment status</button>}
                          <button type="button" disabled={busy || !canRelease} onClick={() => void releaseCheckout()} className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50">Release checkout / change plan</button>
                        </div>
                      </div>
                    ) : null}
                    {orderId ? <p className="break-all text-center text-[11px] text-slate-400">Order reference: {orderId}</p> : null}
                    <p className="flex items-center justify-center gap-2 text-center text-xs leading-5 text-slate-400">
                      <LockKeyhole className="h-3.5 w-3.5 shrink-0" /> Secure payment powered by Razorpay
                    </p>
                    <p className="text-center text-[11px] leading-5 text-slate-400">
                      The selected program fee is confirmed by the server. No additional checkout charges are accepted by this page.
                    </p>
                  </div>
                </section>
              </aside>
            </div>
          )}
        </section>
        <footer className="border-t border-slate-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-5 text-center text-xs text-slate-400 sm:px-6">
            Secure internship fee payment
          </div>
        </footer>
      </main>
    </>
  );
}
export default function StudentPaymentPage() {
  return (
    <Suspense fallback={
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <LoaderCircle className="mx-auto h-8 w-8 animate-spin text-blue-600" />
          <p className="mt-4 font-bold">Loading payment page…</p>
        </div>
      </main>
    }>
      <PaymentPageContent />
    </Suspense>
  );
}
function InfoTile({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-2xl border border-slate-100 bg-slate-50 p-4">
      <span className="shrink-0 text-blue-600">{icon}</span>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-slate-500">{label}</p>
        <p className="mt-1 break-words text-sm font-bold text-slate-900">{value}</p>
      </div>
    </div>
  );
}
function ProcessStep({ number, title, text }: { number: string; title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-xs font-black text-white">{number}</span>
      <h3 className="mt-3 text-sm font-extrabold">{title}</h3>
      <p className="mt-1 text-xs leading-5 text-slate-500">{text}</p>
    </div>
  );
}
function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="shrink-0 text-sm font-medium text-slate-500">{label}</span>
      <span className="max-w-[65%] break-words text-right text-sm font-bold text-slate-900">{value}</span>
    </div>
  );
}
function StatusPanel({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4">
      <div className="flex items-start gap-3">
        <LoaderCircle className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-blue-700" />
        <div>
          <h3 className="font-extrabold text-blue-900">{title}</h3>
          <p className="mt-1 text-sm leading-6 text-blue-800">{text}</p>
        </div>
      </div>
    </div>
  );
}
