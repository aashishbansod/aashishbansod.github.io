"use client";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { LockKeyhole, LoaderCircle } from "lucide-react";
import { EnrollmentCard, EnrollmentSkeleton } from "../Enrollment";
import { useRouter, useSearchParams } from "next/navigation";
type PlanCode = "ONE_MONTH" | "THREE_MONTHS" | "SIX_MONTHS";
type PaymentState = "loading" | "ready" | "processing" | "verifying" | "failed";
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
  const [canChangePlan, setCanChangePlan] = useState(false);
  const [canRelease, setCanRelease] = useState(false);
  const [domain, setDomain] = useState("");
  const identity = useRef({ studentId: "", applicationId: "", domain: "" });
  const [state, setState] = useState<PaymentState>("loading");
  const [razorpayLoaded, setRazorpayLoaded] = useState(false);
  const [checkoutScriptFailed, setCheckoutScriptFailed] = useState(false);
  const [checkoutScriptAttempt, setCheckoutScriptAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [duration, setDuration] = useState(selectedPlan?.duration || "—");
  const [currency, setCurrency] = useState(INR);
  const [studentName, setStudentName] = useState("");
  const [orderId, setOrderId] = useState("");
  const [retryDeadline, setRetryDeadline] = useState<number | null>(null);
  const [withinDeadline, setWithinDeadline] = useState(false);
  const [checkoutExpiresAt, setCheckoutExpiresAt] = useState<number | null>(null);
  const [checkoutSecondsLeft, setCheckoutSecondsLeft] = useState<number | null>(null);
  const [totalAmountPaise, setTotalAmountPaise] = useState(selectedPlan?.amountPaise || 0);
  const [paymentUncertain, setPaymentUncertain] = useState(false);
  const mounted = useRef(false);
  const profileRequest = useRef<AbortController | null>(null);
  const [confirmationPending, setConfirmationPending] = useState(false);
  const confirmationReceived = useRef(false);
  const checkout = useRef<RazorpayInstance | null>(null);
  const paymentStarted = useRef(false);
  const cancellationStarted = useRef(false);
  const activeOrder = useRef("");
  const verifyStarted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      profileRequest.current?.abort();
      try { checkout.current?.close?.(); } catch {}
      checkout.current = null;
    };
  }, []);
  useEffect(() => {
    let disposed = false;
    let script: HTMLScriptElement | null = null;

    let timeout: number | undefined;
    const stop = () => {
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
  // Only the header displays a ticking clock. Re-render checkout controls on expiry.
  useEffect(() => {
    if (retryDeadline === null) return;
    const timeout = window.setTimeout(() => {
      setProfileReady(false);
      setWithinDeadline(false);
      if (paymentStarted.current && !verifyStarted.current && !confirmationReceived.current) {
        checkout.current?.close?.();
      }
    }, Math.max(0, retryDeadline - Date.now()));
    return () => window.clearTimeout(timeout);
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
      const assignedDomain = str(internship.applicationDomain) || str(internship.selectionAssessmentDomain);
      const studentId = str(enrollmentStudent.studentId);
      const appId = str(enrollmentStudent.applicationId);
      if (!studentId || studentId !== str(profile.studentId) || !appId || !assignedDomain || domainKey(assignedDomain) !== domainKey(internship.selectionAssessmentDomain) || internship.mainAdminApproved !== true || internship.assessmentPassed !== true) throw new Error("Your approved domain and assessment could not be confirmed.");
      const score = internship.assessmentScore;
      const threshold = internship.assessmentPassingScore;
      if (typeof score !== "number" || typeof threshold !== "number" || !Number.isSafeInteger(score) || !Number.isSafeInteger(threshold) || threshold < 1 || score < threshold) throw new Error("Your assessment result requires review.");
      identity.current = { studentId, applicationId: appId, domain: domainKey(assignedDomain) };
      setDomain(assignedDomain);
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

      if (serverStatus.paymentVerified === true && status === "paid" && payment.verified === true && profile.paymentVerified === true && Number.isFinite(Date.parse(verified)) && storedPlan && Number.isSafeInteger(amount) && amount === PLANS[storedPlan].amountPaise && str(profile.paymentCurrency).toUpperCase() === INR) {
        setDuration(PLANS[storedPlan].duration);
        setTotalAmountPaise(amount);
        setOrderId(str(payment.existingOrderId));
        confirmationReceived.current = true;
        setPaymentUncertain(false);
        setError("");
        setProfileReady(false);
        window.location.replace("/payment-confirmation");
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
      setWithinDeadline(remaining > 0);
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
      setDuration(PLANS[storedPlan].duration);
      if ((requestedInternshipId && requestedInternshipId !== storedInternshipId) || (requestedPlan && requestedPlan !== storedPlan)) setNotice("Your current saved plan has been restored. Use Change plan to choose another duration.");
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
    if (checkoutExpiresAt === null) return;
    const expireCheckout = window.setTimeout(() => {
      if (!activeOrder.current || confirmationReceived.current) return;
      setCheckoutSecondsLeft(0);
      setProfileReady(false);
      if (paymentStarted.current && !verifyStarted.current) { try { checkout.current?.close?.(); } catch {} }
      if (state === "ready") {
        setPaymentUncertain(true);
        setState("failed");
        setError("Checkout expired. Check payment status before continuing.");
      }
    }, Math.max(0, checkoutExpiresAt - Date.now()));
    return () => window.clearTimeout(expireCheckout);
  }, [checkoutExpiresAt, state]);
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
        setDuration(durationValue);
        setCurrency(currencyValue);
        setStudentName(previous => name || previous);
        setOrderId(orderIdValue);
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
        if (str(data.studentId) !== identity.current.studentId || str(data.applicationId) !== identity.current.applicationId || domainKey(data.domain) !== identity.current.domain) throw new Error("Payment enrollment identity could not be confirmed.");
        if (!mounted.current) return;
        setProfileReady(false);
        checkout.current = null;
        window.location.replace("/payment-confirmation");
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
          setConfirmationPending(true);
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
    if (state !== "failed" || !paymentUncertain || confirmationReceived.current) return;
    const interval = window.setInterval(() => { if (!document.hidden && !profileRequest.current && !verifyStarted.current && !paymentStarted.current) void refreshProfile(); }, 30000);
    return () => window.clearInterval(interval);
  }, [state, paymentUncertain, refreshProfile]);
  useEffect(() => {
    const onFocus = () => { if (!document.hidden && !confirmationReceived.current && !profileRequest.current) void refreshProfile(); };
    const onRestore = (event: PageTransitionEvent) => { if (event.persisted) onFocus(); };
    window.addEventListener("pageshow", onRestore);
    window.addEventListener("focus", onFocus);
    return () => { window.removeEventListener("focus", onFocus); window.removeEventListener("pageshow", onRestore); };
  }, [refreshProfile]);
  const busy = state === "processing" || state === "verifying";
  const canPay = state === "ready" && profileReady && !paymentUncertain && razorpayLoaded &&
    withinDeadline && checkoutSecondsLeft !== 0 && Boolean(internshipId && planCode);
  if (state === "loading") return <EnrollmentSkeleton/>;
  if (state === "failed") return <main className="mx-auto max-w-lg p-6 sm:pt-16">
    <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-7 shadow-sm">
      <h1 className="text-2xl font-bold">Payment status</h1>
      <p role="alert" className="text-sm leading-6 text-slate-700">{error || "We could not confirm payment. If debited, please do not pay again."}</p>
      {confirmationPending
        ? <Link href="/payment-confirmation" prefetch={false} className="block font-semibold text-blue-700">View payment confirmation</Link>
        : <button onClick={retry} className="rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white">Check payment status</button>}
      {canRelease && <button onClick={releaseCheckout} className="block font-semibold text-blue-700">Check unpaid order and change plan</button>}
      <Link className="block text-sm underline" href="/contact">Contact support</Link>
    </section>
  </main>;

  return <EnrollmentCard domain={domain} payment summary={<>
    <div className="flex items-center justify-between gap-2 font-medium">
      Total payable <strong className="text-3xl">{money(totalAmountPaise, currency)}</strong>
    </div>
    {error && <p className="mt-4 text-sm text-red-700" role="alert">{error}</p>}
    {notice && <p className="mt-4 text-sm text-slate-600" role="status">{notice}</p>}
    {checkoutScriptFailed && !busy ?
      <button className="mt-6 w-full rounded-xl bg-blue-700 p-4 font-semibold text-white" onClick={() => {
        setCheckoutScriptFailed(false); setCheckoutScriptAttempt(value => value + 1);
      }}>Retry loading secure checkout</button> :
      <button type="button" disabled={!canPay} onClick={startPayment}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 p-4 font-semibold text-white hover:bg-blue-800 disabled:bg-slate-600">
        {canPay ? <LockKeyhole size={17}/> : <LoaderCircle size={17} className="animate-spin"/>}
        {state === "verifying" ? "Verifying payment…" : busy ? "Opening checkout…" : canPay ? "Pay " + money(totalAmountPaise, currency) + " with Razorpay" : "Preparing payment…"}
      </button>}
    <p className="mt-3 text-center text-xs text-slate-600">Secure checkout powered by Razorpay</p>
  </>}>
    <dl className="divide-y divide-slate-100 text-sm">
      <div className="flex flex-wrap justify-between gap-3 pb-5"><dt className="text-slate-600">Applicant</dt><dd className="break-all font-semibold">{studentName}</dd></div>
      <div className="flex flex-wrap items-center justify-between gap-3 pt-5"><dt className="text-slate-600">Internship plan</dt><dd className="font-semibold">{duration} · {planCode === "ONE_MONTH" ? 30 : planCode === "THREE_MONTHS" ? 90 : 180} days</dd></div>
      {orderId && checkoutSecondsLeft !== null && <div className="flex flex-wrap items-center justify-between gap-3 pt-5"><dt className="text-slate-600">Checkout expires in</dt><dd className="font-semibold tabular-nums text-blue-800">{Math.floor(checkoutSecondsLeft / 60)}:{String(checkoutSecondsLeft % 60).padStart(2, "0")}</dd></div>}
    </dl>
    {state === "ready" && (orderId ? canRelease : canChangePlan) && <button type="button" disabled={!profileReady}
      className="mt-4 text-sm font-semibold text-blue-700 underline underline-offset-4 disabled:opacity-50"
      onClick={() => activeOrder.current ? void releaseCheckout() : goBack()}>Change plan</button>}
  </EnrollmentCard>;
}

export default function StudentPaymentPage() {
  return <Suspense fallback={<EnrollmentSkeleton/>}><PaymentPageContent/></Suspense>;
}
