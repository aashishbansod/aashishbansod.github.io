"use client";
import Script from "next/script";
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
const CANCEL_API = "/api/payment/cancel";
const VERIFY_API = "/api/payment/verify";
const RAZORPAY_SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";
const INR = "INR";
const TIMEOUT_MS = 60000;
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
function PaymentPageContent() {
  const router = useRouter();
  const search = useSearchParams();
  const rawInternshipId = str(search.get("internshipId"));
  const internshipId = /^[a-f0-9]{24}$/i.test(rawInternshipId) ? rawInternshipId.toLowerCase() : "";
  const planCode = normalizePlan(search.get("planCode"));
  const selectedPlan = planCode ? PLANS[planCode] : null;
  const [profileReady, setProfileReady] = useState(false);
  const [paymentId, setPaymentId] = useState("");
  const [verifiedAt, setVerifiedAt] = useState("");
  const [opsStatus, setOpsStatus] = useState("");
  const [dashboardActive, setDashboardActive] = useState(false);
  const [state, setState] = useState<PaymentState>("loading");
  const [razorpayLoaded, setRazorpayLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [title, setTitle] = useState("Selected internship");
  const [duration, setDuration] = useState(selectedPlan?.duration || "—");
  const [currency, setCurrency] = useState(INR);
  const [studentName, setStudentName] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const [applicationId, setApplicationId] = useState("");
  const [orderId, setOrderId] = useState("");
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
  const uncertainAttempt = useRef(false);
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
  const refreshProfile = useCallback(async () => {
    if (paymentStarted.current || verifyStarted.current || cancellationStarted.current || profileRequest.current) return;
    const controller = new AbortController();
    profileRequest.current = controller;
    const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch("/api/student/profile", { credentials: "same-origin", redirect: "error", cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } });
      const payload: unknown = await response.json().catch(() => null);
      if (response.status === 401) { router.replace("/login"); return; }
      if (!response.ok || obj(payload).success !== true) throw new Error("Unable to verify your student account.");
      const data = dataOf(payload);
      const profile = obj(data.student ?? data.profile ?? data);
      if (!mounted.current || profileRequest.current !== controller) return;
      const flow = obj(profile.flow ?? data.flow);
      const status = str(profile.paymentStatus).toLowerCase();
      const authorization = obj(profile.authorization ?? data.authorization);
      const storedInternshipId = str(profile.internshipId).toLowerCase();
      setOrderId(str(profile.razorpayOrderId));
      activeOrder.current = str(profile.razorpayOrderId);
      const storedPlan = normalizePlan(firstString(profile, ["internshipPlanCode", "internshipPlan"]));
      const amount = num(profile.paymentAmount) * 100;
      const verified = str(profile.paymentVerifiedAt);
      setStudentName(str(profile.fullName));
      setStudentEmail(str(profile.email));
      setApplicationId(str(profile.applicationId));
      setOpsStatus(firstString(profile, ["studentOpsApprovalStatus", "operationsApprovalStatus"]).toLowerCase());
      setDashboardActive(str(profile.dashboardStatus) === "active" && profile.dashboardLoginEnabled === true && flow.dashboardAccessAllowed === true && authorization.studentOperationsApproved === true && profile.paymentVerified === true);
      if (status === "paid" && profile.paymentVerified === true && Number.isFinite(Date.parse(verified)) && storedPlan && Number.isSafeInteger(amount) && amount === PLANS[storedPlan].amountPaise && str(profile.paymentCurrency).toUpperCase() === INR) {
        setTitle(firstString(profile, ["internshipTitle", "internshipTrack", "selectedInternshipDomain", "internshipDomain"]) || "Selected internship");
        setDuration(PLANS[storedPlan].duration);
        setTotalAmountPaise(amount);
        setBaseAmountPaise(amount);
        setPaymentId(firstString(profile, ["paymentId", "razorpayPaymentId"]));
        setOrderId(str(profile.razorpayOrderId));
        setVerifiedAt(verified);
        setPaymentUncertain(false);
        setReceiptEmailSent(profile.receiptEmailSent === true || profile.paymentReceiptEmailSent === true);
        setError("");
        setProfileReady(false);
        setState("pending");
        return;
      }
      if (status === "paid" || status === "refunded" || status === "reconciliation-required" || profile.paymentReconciliationRequired === true || firstString(profile, ["paymentId", "razorpayPaymentId"]) || confirmationReceived.current || uncertainAttempt.current) {
        setPaymentUncertain(true);
        setState("failed");
        setError("An existing payment requires confirmation. Do not pay again until its status is reconciled.");
        return;
      }
      if (flow.checkoutClosureRequired === true || flow.checkoutExpired === true) {
        setProfileReady(false);
        setPaymentUncertain(true);
        setState("failed");
        setError("Your previous checkout must be safely released before selecting another plan.");
        return;
      }
      if (!internshipId || !planCode || storedInternshipId !== internshipId || authorization.mainAdminApproved !== true || authorization.assessmentPassed !== true || flow.checkoutAllowed !== true || storedPlan !== planCode || str(profile.adminApprovalStatus) !== "approved" || str(profile.applicationStatus) !== "approved" || str(profile.assessmentStatus) !== "passed" || str(profile.resultStatus) !== "passed" || !["unpaid", "pending", "failed"].includes(status) || !["selected", "payment-pending"].includes(str(profile.internshipStatus)) || amount !== PLANS[planCode].amountPaise || str(profile.paymentCurrency).toUpperCase() !== INR) throw new Error("Your saved selection could not be verified. Return to internship selection.");
      const deadline = Date.parse(firstString(profile, ["internshipSelectionDeadlineAt"]) || str(flow.selectionDeadline));
      if (profile.internshipSelectionWindowExpired === true || flow.selectionWindowExpired === true || !Number.isFinite(deadline) || typeof flow.remainingSeconds !== "number" || !Number.isFinite(flow.remainingSeconds) || flow.remainingSeconds <= 0 || flow.remainingSeconds > 259200) throw new Error("Your selection window has expired.");
      const expiry = Date.parse(str(profile.razorpayCheckoutExpiresAt));
      setCheckoutExpiresAt(activeOrder.current && Number.isFinite(expiry) ? expiry : null);
      setTitle(firstString(profile, ["internshipTitle", "internshipTrack", "selectedInternshipDomain", "internshipDomain"]) || "Selected internship");
      setDuration(PLANS[planCode].duration);
      setBaseAmountPaise(amount);
      setTotalAmountPaise(amount);
      setError("");
      setPaymentUncertain(false);
      setProfileReady(true);
      setState("ready");
    } catch (cause) {
      if (!mounted.current || profileRequest.current !== controller) return;
      setProfileReady(false);
      setError(cause instanceof Error ? cause.message : "Unable to verify payment status.");
      setDashboardActive(false);
      setState("failed");
    } finally { window.clearTimeout(timer); if (profileRequest.current === controller) profileRequest.current = null; }
  }, [internshipId, planCode, router]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void refreshProfile(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshProfile]);
  const releaseCheckout = useCallback(async () => {
    if (cancellationStarted.current || verifyStarted.current || confirmationReceived.current || profileRequest.current) return;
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
      const currentOrder = str(profile.razorpayOrderId);
      const revision = profile.checkoutRevision;
      if (confirmationReceived.current || verifyStarted.current || profile.paymentVerified === true || profile.paymentReconciliationRequired === true || flow.reconciliationRequired === true || firstString(profile, ["paymentId", "razorpayPaymentId"]) || ["paid", "refunded", "reconciliation-required"].includes(str(profile.paymentStatus))) throw new Error("Payment requires confirmation. Do not pay again.");
      if (!currentOrder) {
        if (activeOrder.current && flow.canChangePlan !== true) throw new Error("Checkout status is not confirmed.");
        router.replace("/student/internships");
        return;
      }
      if (activeOrder.current && activeOrder.current !== currentOrder) throw new Error("Checkout changed. Refresh payment status.");
      if (str(profile.internshipId).toLowerCase() !== internshipId || normalizePlan(str(profile.internshipPlanCode)) !== planCode || !/^order_[A-Za-z0-9]+$/.test(currentOrder) || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new Error("Checkout identity could not be confirmed.");
      const cancelled = await fetch(CANCEL_API, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000), headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ orderId: currentOrder, checkoutRevision: revision }) });
      const result: unknown = await cancelled.json().catch(() => null);
      const released = dataOf(result);
      if (!cancelled.ok || !isSuccess(result) || released.selectionReleased !== true || released.orderId !== currentOrder || released.paymentVerified !== false) throw new Error(apiMessage(result, "Checkout could not be safely released."));
      if (confirmationReceived.current || verifyStarted.current) return;
      activeOrder.current = "";
      uncertainAttempt.current = false;
      router.replace("/student/internships");
    } catch (cause) {
      if (!mounted.current || confirmationReceived.current || verifyStarted.current) return;
      setState("failed");
      setError(cause instanceof Error ? cause.message : "Checkout status could not be confirmed.");
    } finally { cancellationStarted.current = false; }
  }, [internshipId, planCode, router]);
  const goBack = useCallback(() => {
    if (paymentStarted.current || verifyStarted.current || cancellationStarted.current || confirmationReceived.current) return;
    void releaseCheckout();
  }, [releaseCheckout]);
  useEffect(() => {
    if (checkoutSecondsLeft !== 0 || !activeOrder.current || state !== "processing" || confirmationReceived.current) return;
    void releaseCheckout();
  }, [checkoutSecondsLeft, releaseCheckout, state]);
  const createOrder = useCallback(async () => {
    if (!profileReady || !internshipId || !planCode) throw new Error("Select an internship plan before continuing.");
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
        firstNumber(data, ["totalAmountInPaise", "amountInPaise", "payableAmountInPaise", "amount"]) ||
        firstNumber(order, ["amount"]) ||
        firstNumber(razorpayOrder, ["amount"]);
      const currencyValue =
        (firstString(data, ["currency"]) || firstString(order, ["currency"])).toUpperCase();
      if (!/^order_[A-Za-z0-9]+$/.test(orderIdValue) || !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId) || !Number.isSafeInteger(amountPaise) || amountPaise !== PLANS[planCode].amountPaise || str(data.internshipId).toLowerCase() !== internshipId || normalizePlan(str(data.planCode)) !== planCode || str(data.razorpayOrderId) !== orderIdValue || data.ledgerRecorded !== true || data.paymentVerified !== false || data.reconciliationRequired === true) {
        throw new Error("The payment service returned incomplete order details. Please try again.");
      }
      if (currencyValue !== INR) throw new Error("The selected payment currency is not supported.");
      const internship = obj(data.internship);
      const student = obj(data.student);
      const pricing = obj(data.pricing);
      const checkoutSession = obj(data.checkoutSession);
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
        setStudentName(name);
        setStudentEmail(email);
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
  }, [internshipId, planCode, profileReady]);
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
        const dashboard = firstString(data, ["dashboardStatus"]).toLowerCase();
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
        setDashboardActive(dashboard === "active" && ops === "approved" && data.dashboardLoginEnabled === true && data.dashboardCredentialsGenerated === true);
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
    if (profileRequest.current || cancellationStarted.current || paymentStarted.current || state !== "ready" || !profileReady || paymentUncertain) return;
    if (!internshipId || !planCode) {
      setState("failed");
      setError("Internship details are missing. Please select a plan again.");
      return;
    }
    if (!razorpayLoaded || !window.Razorpay) {
      setError("Secure checkout is still loading. Please wait a moment and try again.");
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
            void releaseCheckout();
          },
        },
        handler: async (razorpayResponse) => {
          if (!mounted.current) return;
          confirmationReceived.current = true;
          setState("verifying");
          setError("");
          setNotice("Payment received. Confirming your payment...");
          try {
            await verifyPayment(created, razorpayResponse);
          } catch (verificationError) {
            if (!mounted.current) return;
            uncertainAttempt.current = true;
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
        paymentStarted.current = false;
        if (!mounted.current) return;
        if (verifyStarted.current || confirmationReceived.current) return;
        setNotice(failure.error?.description || "Payment attempt ended. Checking checkout status.");
        void releaseCheckout();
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
      uncertainAttempt.current = true;
      setPaymentUncertain(true);
      setState("failed");
    }
  }, [createOrder, internshipId, planCode, razorpayLoaded, state, verifyPayment, profileReady, paymentUncertain, releaseCheckout]);
  const retry = useCallback(() => { if (paymentStarted.current || verifyStarted.current || cancellationStarted.current) return; try { checkout.current?.close?.(); } catch {} checkout.current = null; void refreshProfile(); }, [refreshProfile]);
  useEffect(() => {
    if (state !== "pending" && !(state === "failed" && paymentUncertain)) return;
    const interval = window.setInterval(() => { if (!document.hidden && !profileRequest.current && !verifyStarted.current && !paymentStarted.current) void refreshProfile(); }, 15000);
    return () => window.clearInterval(interval);
  }, [state, paymentUncertain, refreshProfile]);
  const busy = state === "processing" || state === "verifying";
  const canPay = state === "ready" && profileReady && !paymentUncertain && razorpayLoaded && Boolean(internshipId && planCode);
  return (
    <>
      <Script
        src={RAZORPAY_SCRIPT}
        strategy="afterInteractive"
        onReady={() => {
          if (!mounted.current) return;
          if (window.Razorpay) {
            setRazorpayLoaded(true);
            
          } else {
            setError("Secure checkout could not be initialized. Please refresh and try again.");
            setState(current => current === "pending" ? current : "failed");
          }
        }}
        onError={() => {
          setRazorpayLoaded(false);
          setError("Unable to load secure checkout. Check your internet connection and refresh the page.");
          setState(current => current === "pending" ? current : "failed");
        }}
      />
      <main className="min-h-screen bg-slate-50 text-slate-900">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex min-h-[68px] w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
            <div>
              <h1 className="text-xl font-black tracking-tight sm:text-2xl">Internship Fee Payment</h1>
              <p className="mt-1 text-xs text-slate-500">Review your selected program before paying</p>
            </div>
            <button
              type="button"
              onClick={goBack}
              disabled={busy || state === "pending"}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          </div>
        </header>
        <section className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
          {state === "pending" ? (
            <section className="mx-auto max-w-3xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl">
              <div className="bg-gradient-to-br from-slate-950 to-emerald-900 p-8 text-center text-white sm:p-12">
                <CheckCircle2 className="mx-auto h-16 w-16 text-emerald-300"/>
                <h2 className="mt-5 text-3xl font-black">Payment successful</h2>
                <p className="mt-2 text-sm text-emerald-100">Your payment has been verified by the server.</p>
                <p className="mt-5 text-4xl font-black">{money(totalAmountPaise, currency)}</p>
              </div>
              <div className="space-y-4 p-6 sm:p-8">
                <SummaryRow label="Internship" value={title}/><SummaryRow label="Duration" value={duration}/>
                {studentName && <SummaryRow label="Student" value={studentName}/>}
                {applicationId && <SummaryRow label="Application ID" value={applicationId}/>}
                {paymentId && <SummaryRow label="Transaction ID" value={paymentId}/>}
                {orderId && <SummaryRow label="Order reference" value={orderId}/>}
                {verifiedAt && Number.isFinite(Date.parse(verifiedAt)) && <SummaryRow label="Verified at" value={new Date(verifiedAt).toLocaleString("en-IN")}/>}
                {studentEmail && <SummaryRow label="Receipt email" value={studentEmail}/>}
                {receiptEmailSent && <p className="text-sm text-emerald-700">Receipt sent to your registered email.</p>}
                <div className="rounded-2xl border border-slate-200 p-5">
                  <h3 className="text-lg font-black">Admin Review</h3>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <InfoTile icon={<CheckCircle2/>} label="Payment" value="Verified"/>
                    <InfoTile icon={<Clock3/>} label="Student Operations" value={opsStatus === "approved" ? "Approved" : opsStatus === "rejected" ? "Rejected — contact support" : "Awaiting approval confirmation"}/>
                    <InfoTile icon={<LockKeyhole/>} label="Internship credentials" value={dashboardActive && opsStatus === "approved" ? "Issued" : "Awaiting confirmation"}/>
                    <InfoTile icon={<ShieldCheck/>} label="Dashboard" value={dashboardActive && opsStatus === "approved" ? "Active" : "Access not confirmed"}/>
                  </div>
                </div>
                <button onClick={() => void refreshProfile()} className="w-full rounded-xl border px-4 py-3 text-sm font-bold">Refresh approval status</button>
                {dashboardActive && opsStatus === "approved" && <button onClick={() => router.replace("/student/dashboard")} className="w-full rounded-xl bg-blue-700 px-4 py-3 font-bold text-white">Continue to dashboard</button>}
              </div>
            </section>
          ) : (!internshipId || !planCode) && !paymentUncertain && state !== "loading" ? (
            <div className="mx-auto max-w-xl rounded-3xl border border-red-200 bg-white p-8 text-center shadow-sm">
              <XCircle className="mx-auto h-12 w-12 text-red-500" />
              <h2 className="mt-4 text-xl font-black">Select an internship plan</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">The payment link is missing a valid internship or plan. Return to the internship list and select your plan again.</p>
              <button onClick={goBack} className="mt-6 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700">Back to internships</button>
            </div>
          ) : (
            <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
              <div className="space-y-5">
                <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
                  <div className="bg-gradient-to-r from-blue-700 to-indigo-600 px-6 py-6 text-white sm:px-8">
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
                        After payment is confirmed, your payment receipt will be processed and your application will go to Student Operations for review. Dashboard access stays locked until approval.
                      </p>
                    </div>
                  </div>
                  <div className="mt-5 grid gap-3 sm:grid-cols-3">
                    <ProcessStep number="1" title="Pay securely" text="Complete the payment in Razorpay Checkout." />
                    <ProcessStep number="2" title="Payment confirmation" text="Your payment is checked before the status is updated." />
                    <ProcessStep number="3" title="Operations review" text="Student Operations reviews your verified enrollment before dashboard activation." />
                  </div>
                </section>
              </div>
              <aside className="h-fit">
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
                      <SummaryRow label="Plan fee" value={money(baseAmountPaise, currency)} />
                      {taxAmountPaise > 0 ? <SummaryRow label={taxLabel} value={money(taxAmountPaise, currency)} /> : null}
                      {feeAmountPaise > 0 ? <SummaryRow label={feeLabel} value={money(feeAmountPaise, currency)} /> : null}
                      <div className="border-t border-slate-200 pt-3">
                        <div className="flex items-end justify-between gap-3">
                          <span className="text-sm font-bold text-slate-600">Total payable</span>
                          <span className="text-2xl font-black tracking-tight">{money(totalAmountPaise, currency)}</span>
                        </div>
                      </div>
                    </div>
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
                    {state === "ready" || state === "loading" ? (
                      <button
                        type="button"
                        onClick={startPayment}
                        disabled={!canPay}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-4 text-sm font-extrabold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {!razorpayLoaded ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <LockKeyhole className="h-5 w-5" />}
                        {razorpayLoaded ? "Continue to secure payment" : "Preparing secure checkout"}
                        {razorpayLoaded ? <ArrowRight className="h-4 w-4" /> : null}
                      </button>
                    ) : null}
                    {busy ? <StatusPanel title={state === "processing" ? "Preparing payment" : "Confirming payment"} text={state === "processing" ? "Please wait while your payment is prepared." : "Please wait while your payment is confirmed."} /> : null}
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
                          <button type="button" disabled={busy} onClick={goBack} className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50">Release checkout / change plan</button>
                        </div>
                      </div>
                    ) : null}
                    {orderId ? <p className="break-all text-center text-[11px] text-slate-400">Order reference: {orderId}</p> : null}
                    <p className="flex items-center justify-center gap-2 text-center text-xs leading-5 text-slate-400">
                      <LockKeyhole className="h-3.5 w-3.5 shrink-0" /> Secure payment powered by Razorpay
                    </p>
                    <p className="text-center text-[11px] leading-5 text-slate-400">
                      Taxes or processing charges are shown only when returned by the payment service. The final amount is confirmed by the server.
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
