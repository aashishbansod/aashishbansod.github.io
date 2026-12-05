"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  LockKeyhole,
  ReceiptText,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";

type Data = Record<string, unknown>;

const API = "/api/student-admin/payments";
const PAGE_SIZE = 25;
const REFRESH_INTERVAL = 30000;
const REQUEST_TIMEOUT = 25000;
const MAX_PDF_SIZE = 20 * 1024 * 1024;

const PLANS = {
  ONE_MONTH: {
    name: "1 Month",
    days: 30,
    months: 1,
    amount: 499,
    paise: 49900,
  },
  THREE_MONTHS: {
    name: "3 Months",
    days: 90,
    months: 3,
    amount: 999,
    paise: 99900,
  },
  SIX_MONTHS: {
    name: "6 Months",
    days: 180,
    months: 6,
    amount: 1699,
    paise: 169900,
  },
} as const;

type PlanCode = keyof typeof PLANS;

type PaymentStatus =
  | "success"
  | "pending"
  | "processing"
  | "failed"
  | "expired"
  | "cancelled"
  | "refunded"
  | "partially_refunded"
  | "disputed"
  | "unknown";

type Verification =
  | "verified"
  | "reported_paid"
  | "pending"
  | "review_required"
  | "reversed"
  | "not_verified";

type Permission =
  | "payments"
  | "applications"
  | "reviewVerifiedPayments"
  | "approveInternships"
  | "viewAuditHistory"
  | "students"
  | "reports";

type Permissions = Partial<Record<Permission, boolean>>;

type Payment = {
  id: string;
  studentId: string;
  internId: string;
  applicationId: string;
  name: string;
  email: string;
  domain: string;
  planCode: PlanCode | null;
  planName: string;
  durationDays: number | null;
  durationMonths: number | null;
  amount: number | null;
  amountInPaise: number | null;
  currency: string;
  status: PaymentStatus;
  rawStatus: string;
  paymentId: string;
  orderId: string;
  receiptId: string;
  method: string;
  gatewayPaymentStatus: string;
  gatewayOrderStatus: string;
  verified: boolean | null;
  verificationSource: string;
  reconciliationRequired: boolean | null;
  reconciliationReason: string;
  refundAmount: number | null;
  refundStatus: string;
  disputeStatus: string;
  failureReason: string;
  attemptNumber: number | null;
  attemptGroupId: string;
  createdAt: string | null;
  completedAt: string | null;
  verifiedAt: string | null;
  expiresAt: string | null;
  selectionExpiresAt: string | null;
  refundedAt: string | null;
  updatedAt: string | null;
  mainAdminApproval: string;
  assessmentStatus: string;
  assessmentResult: string;
  applicationStatus: string;
  operationsApproval: string;
  operationsStatus: string;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean | null;
  receiptAvailable: boolean | null;
  receiptEmailSent: boolean | null;
  receiptEmailSentAt: string | null;
};

type Statistics = {
  total: number | null;
  successful: number | null;
  verified: number | null;
  pending: number | null;
  failed: number | null;
  expired: number | null;
  refunded: number | null;
  reconciliation: number | null;
  revenue: number | null;
  verifiedRevenue: number | null;
  refundAmount: number | null;
  netRevenue: number | null;
  currency: string;
};

type Directory = {
  payments: Payment[];
  statistics: Statistics;
  permissions: Permissions;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  generatedAt: string | null;
};

type Snapshot = {
  query: string;
  directory: Directory;
  receivedAt: number;
};

type Notice = {
  type: "success" | "error" | "info";
  message: string;
};

type Tone = "green" | "amber" | "red" | "blue" | "slate";

const PLAN_CODES = Object.keys(PLANS) as PlanCode[];

const PANEL =
  "rounded-2xl border border-slate-200 bg-white shadow-sm";

const BUTTON =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40";

const PRIMARY =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40";

const INPUT =
  "min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const TONES: Record<Tone, string> = {
  green: "border-emerald-200 bg-emerald-50 text-emerald-700",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  red: "border-rose-200 bg-rose-50 text-rose-700",
  blue: "border-blue-200 bg-blue-50 text-blue-700",
  slate: "border-slate-200 bg-slate-100 text-slate-600",
};

const SERVER_STATUSES = [
  ["", "All transactions"],
  ["success", "Successful"],
  ["pending", "Pending"],
  ["failed", "Failed"],
  ["refunded", "Refunded"],
] as const;

const VERIFICATION_LABELS: Record<Verification, string> = {
  verified: "Server verified",
  reported_paid: "Reported paid",
  pending: "Verification pending",
  review_required: "Review required",
  reversed: "Refund / dispute",
  not_verified: "Not verified",
};

function object(value: unknown): Data {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
    ? (value as Data)
    : {};
}

function text(value: unknown, limit = 300): string {
  return typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .trim()
        .slice(0, limit)
    : "";
}

function first(...values: unknown[]): string {
  for (const value of values) {
    const result = text(value);

    if (result) return result;
  }

  return "";
}

function key(value: unknown): string {
  return text(value)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function number(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
    ? value
    : null;
}

function integer(value: unknown): number | null {
  const result = number(value);

  return result !== null && Number.isSafeInteger(result)
    ? result
    : null;
}

function amount(value: unknown): number | null {
  const result = number(value);

  if (result === null) return null;

  const paise = Math.round(result * 100);

  return Number.isSafeInteger(paise) &&
    Math.abs(result * 100 - paise) < 0.00001
    ? result
    : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function date(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== "string" || !value.trim()) continue;

    const timestamp = Date.parse(value);

    if (Number.isFinite(timestamp)) {
      return new Date(timestamp).toISOString();
    }
  }

  return null;
}

function dateValue(value: string | null): number | null {
  if (!value) return null;

  const timestamp = Date.parse(value);

  return Number.isFinite(timestamp) ? timestamp : null;
}

function formatDate(value: string | null): string {
  const timestamp = dateValue(value);

  if (timestamp === null) return "Not available";

  return (
    new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    }).format(timestamp) + " IST"
  );
}

function formatNumber(value: number | null | undefined): string {
  return value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat("en-IN").format(value);
}

function money(
  value: number | null | undefined,
  currency = "INR",
): string {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(value) ||
    !/^[A-Z]{3}$/.test(currency)
  ) {
    return "—";
  }

  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${formatNumber(value)}`;
  }
}

function label(value: unknown): string {
  return (
    text(value)
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (character) => character.toUpperCase()) ||
    "Not available"
  );
}

function yesNo(value: boolean | null): string {
  return value === null ? "Not confirmed" : value ? "Yes" : "No";
}

function normalizePlan(value: unknown): PlanCode | null {
  switch (key(value)) {
    case "one_month":
    case "one_months":
    case "one_month_plan":
    case "1_month":
    case "1_months":
    case "1m":
      return "ONE_MONTH";

    case "three_month":
    case "three_months":
    case "three_month_plan":
    case "3_month":
    case "3_months":
    case "3m":
      return "THREE_MONTHS";

    case "six_month":
    case "six_months":
    case "six_month_plan":
    case "6_month":
    case "6_months":
    case "6m":
      return "SIX_MONTHS";

    default:
      return null;
  }
}

function normalizeStatus(value: unknown): PaymentStatus {
  switch (key(value)) {
    case "success":
    case "successful":
    case "paid":
    case "captured":
    case "verified":
      return "success";

    case "pending":
    case "created":
    case "initiated":
      return "pending";

    case "processing":
    case "authorized":
    case "verification_pending":
      return "processing";

    case "failed":
    case "failure":
      return "failed";

    case "expired":
    case "timeout":
      return "expired";

    case "cancelled":
    case "canceled":
      return "cancelled";

    case "refunded":
    case "reversed":
      return "refunded";

    case "partially_refunded":
    case "partial_refund":
      return "partially_refunded";

    case "disputed":
    case "chargeback":
      return "disputed";

    default:
      return "unknown";
  }
}

function normalizePayment(value: unknown): Payment {
  const row = object(value);
  const student = object(row.student);
  const payment = object(row.payment);
  const plan = object(row.plan);
  const verification = object(row.verification);
  const gateway = object(row.gateway);

  const paymentId = first(
    row.paymentId,
    row.razorpayPaymentId,
    payment.paymentId,
    payment.razorpayPaymentId,
  );

  const orderId = first(
    row.orderId,
    row.razorpayOrderId,
    payment.orderId,
    payment.razorpayOrderId,
  );

  const id = first(row.id, row._id, paymentId, orderId);

  if (!id) {
    throw new Error("A payment record has no valid identity.");
  }

  const planCode = normalizePlan(
    first(
      row.planCode,
      row.internshipPlanCode,
      plan.code,
      plan.planCode,
      row.internshipPlan,
      row.plan,
    ),
  );

  const amountInPaise = integer(
    row.amountInPaise ??
      row.paymentAmountInPaise ??
      payment.amountInPaise,
  );

  const recordedAmount = amount(
    row.amount ?? row.paymentAmount ?? payment.amount,
  );

  const rawStatus = first(
    row.status,
    row.paymentStatus,
    payment.status,
  );

  return {
    id,
    studentId: first(row.studentId, student.studentId),
    internId: first(
      row.internId,
      row.permanentInternId,
      row.dashboardStudentId,
      student.internId,
      student.dashboardStudentId,
    ),
    applicationId: first(row.applicationId, student.applicationId),
    name:
      first(
        row.fullName,
        row.studentName,
        student.fullName,
        student.name,
      ) || "Unnamed student",
    email: first(row.email, student.email),
    domain:
      first(
        row.domain,
        row.internshipDomain,
        row.selectedInternshipDomain,
        row.internship,
        row.internshipTrack,
        student.selectedInternshipDomain,
        student.internshipDomain,
      ) || "Unassigned",
    planCode,
    planName: planCode
      ? PLANS[planCode].name
      : first(row.internshipPlan, row.plan, plan.name),
    durationDays: integer(
      row.durationDays ??
        row.internshipDurationDays ??
        plan.durationDays,
    ),
    durationMonths: integer(
      row.durationMonths ??
        row.internshipDurationMonths ??
        plan.durationMonths,
    ),
    amount:
      recordedAmount ??
      (amountInPaise !== null ? amountInPaise / 100 : null),
    amountInPaise,
    currency: first(
      row.currency,
      row.paymentCurrency,
      payment.currency,
    ).toUpperCase(),
    status: normalizeStatus(rawStatus),
    rawStatus,
    paymentId,
    orderId,
    receiptId: first(
      row.receiptId,
      row.receiptNumber,
      payment.receiptId,
    ),
    method: first(row.method, row.paymentMethod, payment.method),
    gatewayPaymentStatus: key(
      first(
        row.gatewayPaymentStatus,
        row.paymentGatewayPaymentStatus,
        gateway.paymentStatus,
        payment.gatewayPaymentStatus,
      ),
    ),
    gatewayOrderStatus: key(
      first(
        row.gatewayOrderStatus,
        row.paymentGatewayOrderStatus,
        gateway.orderStatus,
        payment.gatewayOrderStatus,
      ),
    ),
    verified: bool(
      row.paymentVerified ??
        row.isVerified ??
        row.verified ??
        verification.verified ??
        payment.verified,
    ),
    verificationSource: first(
      row.verificationSource,
      row.paymentVerificationSource,
      verification.source,
      payment.verificationSource,
    ),
    reconciliationRequired: bool(
      row.reconciliationRequired ??
        row.paymentReconciliationRequired ??
        payment.reconciliationRequired,
    ),
    reconciliationReason: first(
      row.reconciliationReason,
      row.paymentReconciliationReason,
      payment.reconciliationReason,
    ),
    refundAmount: amount(
      row.refundedAmount ??
        row.refundAmount ??
        row.totalRefundedAmount ??
        payment.refundedAmount,
    ),
    refundStatus: key(row.refundStatus ?? payment.refundStatus),
    disputeStatus: key(row.disputeStatus ?? payment.disputeStatus),
    failureReason: first(
      row.failureReason,
      row.paymentFailureReason,
      payment.failureReason,
    ),
    attemptNumber: integer(
      row.attemptNumber ??
        row.paymentAttemptNumber ??
        payment.attemptNumber,
    ),
    attemptGroupId: first(
      row.attemptGroupId,
      row.paymentAttemptGroupId,
      payment.attemptGroupId,
    ),
    createdAt: date(row.createdAt, payment.createdAt),
    completedAt: date(
      row.paymentCompletedAt,
      row.completedAt,
      row.paidAt,
      payment.completedAt,
    ),
    verifiedAt: date(
      row.paymentVerifiedAt,
      row.verifiedAt,
      verification.verifiedAt,
      payment.verifiedAt,
    ),
    expiresAt: date(
      row.checkoutExpiresAt,
      row.razorpayCheckoutExpiresAt,
      row.paymentExpiresAt,
      payment.expiresAt,
    ),
    selectionExpiresAt: date(
      row.planSelectionExpiresAt,
      row.internshipSelectionDeadlineAt,
      student.planSelectionExpiresAt,
    ),
    refundedAt: date(
      row.paymentRefundedAt,
      row.refundedAt,
      payment.refundedAt,
    ),
    updatedAt: date(row.updatedAt, payment.updatedAt),
    mainAdminApproval: key(
      row.adminApprovalStatus ?? student.adminApprovalStatus,
    ),
    assessmentStatus: key(
      row.assessmentStatus ?? student.assessmentStatus,
    ),
    assessmentResult: key(
      row.resultStatus ?? student.resultStatus,
    ),
    applicationStatus: key(
      row.applicationStatus ?? student.applicationStatus,
    ),
    operationsApproval: key(
      row.studentOpsApprovalStatus ??
        student.studentOpsApprovalStatus,
    ),
    operationsStatus: key(
      row.studentOpsStatus ?? student.studentOpsStatus,
    ),
    dashboardStatus: key(
      row.dashboardStatus ?? student.dashboardStatus,
    ),
    dashboardLoginEnabled: bool(
      row.dashboardLoginEnabled ?? student.dashboardLoginEnabled,
    ),
    receiptAvailable: bool(
      row.receiptAvailable ?? payment.receiptAvailable,
    ),
    receiptEmailSent: bool(
      row.receiptEmailSent ?? payment.receiptEmailSent,
    ),
    receiptEmailSentAt: date(
      row.receiptEmailSentAt,
      payment.receiptEmailSentAt,
    ),
  };
}

function normalizeStatistics(value: unknown): Statistics {
  const data = object(value);

  return {
    total: integer(
      data.total ?? data.totalPayments ?? data.totalTransactions,
    ),
    successful: integer(data.successful ?? data.success ?? data.paid),
    verified: integer(data.verified ?? data.verifiedPayments),
    pending: integer(data.pending),
    failed: integer(data.failed),
    expired: integer(data.expired),
    refunded: integer(data.refunded),
    reconciliation: integer(
      data.reconciliationRequired ?? data.requiresReconciliation,
    ),
    revenue: amount(data.revenue ?? data.totalRevenue),
    verifiedRevenue: amount(data.verifiedRevenue),
    refundAmount: amount(
      data.refundedAmount ?? data.totalRefundedAmount,
    ),
    netRevenue: amount(data.netRevenue),
    currency: text(data.currency, 3).toUpperCase(),
  };
}

function normalizePermissions(value: unknown): Permissions {
  const source = object(value);
  const result: Permissions = {};

  const keys: Permission[] = [
    "payments",
    "applications",
    "reviewVerifiedPayments",
    "approveInternships",
    "viewAuditHistory",
    "students",
    "reports",
  ];

  for (const permission of keys) {
    const current = source[permission];

    if (typeof current === "boolean") {
      result[permission] = current;
    }
  }

  return result;
}

function parseDirectory(
  payload: unknown,
  requestedPage: number,
): Directory {
  const root = object(payload);

  if (root.success !== true) {
    throw new Error("Invalid payment service response.");
  }

  const data = object(root.data);
  const pagination = object(data.pagination ?? root.pagination);

  const rows = Array.isArray(root.data)
    ? root.data
    : data.payments ??
      data.records ??
      root.payments ??
      root.records;

  if (!Array.isArray(rows)) {
    throw new Error("Payment records are missing from the response.");
  }

  const total = integer(
    pagination.total ?? data.total ?? root.total,
  );

  const page =
    integer(pagination.page ?? data.page ?? root.page) ??
    requestedPage;

  const limit =
    integer(pagination.limit ?? data.limit ?? root.limit) ??
    PAGE_SIZE;

  if (
    total === null ||
    page < 1 ||
    limit < 1 ||
    limit > 100 ||
    rows.length > limit ||
    rows.length > total
  ) {
    throw new Error("Invalid payment pagination.");
  }

  const payments = rows.map(normalizePayment);
  const identities = new Set<string>();

  for (const payment of payments) {
    if (identities.has(payment.id)) {
      throw new Error("Duplicate payment record identity.");
    }

    identities.add(payment.id);
  }

  return {
    payments,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    statistics: normalizeStatistics(
      data.statistics ??
        data.stats ??
        root.statistics ??
        root.stats,
    ),
    permissions: normalizePermissions(
      data.permissions ??
        object(data.viewer).permissions ??
        root.permissions,
    ),
    generatedAt: date(data.generatedAt, root.generatedAt),
  };
}

function hasRefund(payment: Payment): boolean {
  return (
    ["refunded", "partially_refunded", "disputed"].includes(
      payment.status,
    ) ||
    (payment.refundAmount ?? 0) > 0 ||
    payment.refundedAt !== null ||
    !["", "none", "not_refunded"].includes(payment.refundStatus) ||
    !["", "none", "not_disputed"].includes(payment.disputeStatus)
  );
}

function hasPlanMismatch(payment: Payment): boolean {
  if (!payment.planCode) return false;

  const plan = PLANS[payment.planCode];

  return (
    (payment.amount !== null && payment.amount !== plan.amount) ||
    (payment.amountInPaise !== null &&
      payment.amountInPaise !== plan.paise) ||
    (payment.durationDays !== null &&
      payment.durationDays !== plan.days) ||
    (payment.durationMonths !== null &&
      payment.durationMonths !== plan.months) ||
    (payment.currency !== "" && payment.currency !== "INR")
  );
}

function getReviewReasons(
  payment: Payment,
  now: number,
): string[] {
  const reasons: string[] = [];

  if (payment.reconciliationRequired === true) {
    reasons.push("Server reconciliation required.");
  }

  if (hasPlanMismatch(payment)) {
    reasons.push("Recorded amount or duration does not match the plan.");
  }

  if (
    payment.amount !== null &&
    payment.amountInPaise !== null &&
    Math.round(payment.amount * 100) !== payment.amountInPaise
  ) {
    reasons.push("Rupee and paise amounts are inconsistent.");
  }

  if (payment.verified === true && payment.status !== "success") {
    reasons.push("Verification flag conflicts with transaction status.");
  }

  const completed = dateValue(payment.completedAt);
  const verified = dateValue(payment.verifiedAt);

  if (
    (completed !== null && completed > now + 300000) ||
    (verified !== null && verified > now + 300000) ||
    (completed !== null && verified !== null && verified < completed)
  ) {
    reasons.push("Payment timestamps are inconsistent.");
  }

  if (payment.status === "success") {
    if (
      payment.gatewayPaymentStatus &&
      payment.gatewayPaymentStatus !== "captured"
    ) {
      reasons.push("Gateway payment is not reported as captured.");
    }

    if (
      payment.gatewayOrderStatus &&
      payment.gatewayOrderStatus !== "paid"
    ) {
      reasons.push("Gateway order is not reported as paid.");
    }

    if (!payment.planCode) {
      reasons.push("Selected internship plan is unconfirmed.");
    }

    if (payment.amount === null || payment.currency !== "INR") {
      reasons.push("Payment amount or currency is unconfirmed.");
    }

    if (
      !/^pay_[A-Za-z0-9]+$/.test(payment.paymentId) ||
      !/^order_[A-Za-z0-9]+$/.test(payment.orderId)
    ) {
      reasons.push("Razorpay transaction references are incomplete.");
    }
  }

  if (
    payment.refundAmount !== null &&
    payment.amount !== null &&
    payment.refundAmount > payment.amount
  ) {
    reasons.push("Refund exceeds the recorded payment amount.");
  }

  return reasons;
}

function verificationStatus(
  payment: Payment,
  now: number,
): Verification {
  if (hasRefund(payment)) return "reversed";

  if (getReviewReasons(payment, now).length > 0) {
    return "review_required";
  }

  if (payment.status === "success") {
    if (
      payment.verified === true &&
      payment.planCode !== null &&
      payment.amount !== null &&
      payment.currency === "INR" &&
      payment.completedAt !== null &&
      payment.verifiedAt !== null &&
      payment.gatewayPaymentStatus === "captured" &&
      payment.gatewayOrderStatus === "paid" &&
      Boolean(payment.verificationSource)
    ) {
      return "verified";
    }

    return payment.verified === false
      ? "pending"
      : "reported_paid";
  }

  if (
    payment.status === "pending" ||
    payment.status === "processing"
  ) {
    return "pending";
  }

  return "not_verified";
}

function monitoringStatus(
  payment: Payment,
  now: number,
): PaymentStatus {
  const expiry = dateValue(payment.expiresAt);

  if (
    ["pending", "processing"].includes(payment.status) &&
    expiry !== null &&
    expiry <= now
  ) {
    return "expired";
  }

  return payment.status;
}

function remainingTime(
  value: string | null,
  now: number,
): string {
  const expiry = dateValue(value);

  if (expiry === null) return "Not available";

  const seconds = Math.max(0, Math.ceil((expiry - now) / 1000));

  if (seconds === 0) return "Expired";

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  return hours > 0
    ? `${hours}h ${minutes}m`
    : `${minutes}m ${seconds % 60}s`;
}

function canReviewApplications(permissions: Permissions): boolean {
  return (
    permissions.applications === true &&
    permissions.reviewVerifiedPayments === true
  );
}

function canAccessReceipt(
  payment: Payment,
  permissions: Permissions,
  now: number,
): boolean {
  return (
    permissions.payments !== false &&
    permissions.reviewVerifiedPayments !== false &&
    payment.receiptAvailable === true &&
    verificationStatus(payment, now) === "verified" &&
    /^[A-Za-z0-9_-]{1,150}$/.test(payment.studentId)
  );
}

function statusTone(value: string): Tone {
  if (
    [
      "success",
      "verified",
      "approved",
      "passed",
      "active",
      "completed",
      "captured",
      "paid",
    ].includes(value)
  ) {
    return "green";
  }

  if (
    [
      "failed",
      "expired",
      "rejected",
      "refunded",
      "partially_refunded",
      "disputed",
      "cancelled",
      "suspended",
      "reversed",
      "review_required",
    ].includes(value)
  ) {
    return "red";
  }

  if (
    ["pending", "processing", "reported_paid", "under_review"].includes(
      value,
    )
  ) {
    return "amber";
  }

  return "slate";
}

function Badge({
  value,
  title,
  tone,
}: {
  value: string;
  title?: string;
  tone?: Tone;
}) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${
        TONES[tone ?? statusTone(value)]
      }`}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      <span className="break-words">{title ?? label(value)}</span>
    </span>
  );
}

function VerificationBadge({
  payment,
  now,
}: {
  payment: Payment;
  now: number;
}) {
  const status = verificationStatus(payment, now);

  return (
    <Badge
      value={status}
      title={VERIFICATION_LABELS[status]}
    />
  );
}

function Detail({
  title,
  value,
}: {
  title: string;
  value: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {title}
      </dt>
      <dd className="mt-2 break-words text-xs font-semibold leading-6 text-slate-800">
        {value || "Not available"}
      </dd>
    </div>
  );
}

function csvCell(value: unknown): string {
  let result = String(value ?? "");

  if (/^[\s\u0000-\u001f\u007f\u200b-\u200f\ufeff]*[=+\-@]/.test(result)) {
    result = `'${result}`;
  }

  return `"${result.replace(/"/g, '""')}"`;
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener noreferrer";

  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();

    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60000);
  }
}

function exportCsv(
  payments: Payment[],
  page: number,
  now: number,
): void {
  const headers = [
    "Record ID",
    "Student ID",
    "Intern ID",
    "Application ID",
    "Name",
    "Email",
    "Domain",
    "Plan Code",
    "Plan Name",
    "Recorded Duration",
    "Expected Amount INR",
    "Recorded Amount",
    "Currency",
    "Payment Status",
    "Monitoring Status",
    "Verification",
    "Payment ID",
    "Order ID",
    "Verification Source",
    "Completed At",
    "Verified At",
    "Refund Amount",
    "Refund Status",
    "Main Admin Approval",
    "Assessment Result",
    "Operations Approval",
    "Dashboard Status",
    "Review Reasons",
  ];

  const rows = payments.map((payment) => [
    payment.id,
    payment.studentId,
    payment.internId,
    payment.applicationId,
    payment.name,
    payment.email,
    payment.domain,
    payment.planCode,
    payment.planName,
    payment.durationDays,
    payment.planCode ? PLANS[payment.planCode].amount : "",
    payment.amount,
    payment.currency,
    payment.rawStatus,
    monitoringStatus(payment, now),
    verificationStatus(payment, now),
    payment.paymentId,
    payment.orderId,
    payment.verificationSource,
    payment.completedAt,
    payment.verifiedAt,
    payment.refundAmount,
    payment.refundStatus,
    payment.mainAdminApproval,
    payment.assessmentResult,
    payment.operationsApproval,
    payment.dashboardStatus,
    getReviewReasons(payment, now).join("; "),
  ]);

  const csv = [headers, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");

  download(
    new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8;",
    }),
    `CyberNet-Payments-Page-${page}-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`,
  );
}

async function readPdf(response: Response): Promise<Blob> {
  const contentType = (response.headers.get("content-type") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (contentType !== "application/pdf") {
    throw new Error("The server did not return a PDF receipt.");
  }

  const contentLength = response.headers.get("content-length");

  if (contentLength !== null) {
    const size = Number(contentLength);

    if (
      !Number.isSafeInteger(size) ||
      size < 5 ||
      size > MAX_PDF_SIZE
    ) {
      throw new Error("Invalid receipt file size.");
    }
  }

  if (!response.body) {
    throw new Error("The receipt response is empty.");
  }

  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let size = 0;

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) break;

      size += result.value.byteLength;

      if (size > MAX_PDF_SIZE) {
        throw new Error("Receipt exceeds the allowed file size.");
      }

      const copy = new Uint8Array(result.value.byteLength);

      copy.set(result.value);

      chunks.push(copy.buffer);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);

    throw error;
  } finally {
    reader.releaseLock();
  }

  const blob = new Blob(chunks, {
    type: "application/pdf",
  });

  if (
    blob.size < 5 ||
    (await blob.slice(0, 5).text()) !== "%PDF-"
  ) {
    throw new Error("Invalid PDF receipt.");
  }

  return blob;
}

function PaymentDialog({
  payment,
  permissions,
  now,
  disabled,
  receiptBusy,
  onClose,
  onReceipt,
}: {
  payment: Payment;
  permissions: Permissions;
  now: number;
  disabled: boolean;
  receiptBusy: boolean;
  onClose: () => void;
  onReceipt: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const plan = payment.planCode
    ? PLANS[payment.planCode]
    : null;

  const reasons = getReviewReasons(payment, now);
  const verification = verificationStatus(payment, now);

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog?.open) dialog.close();

      if (
        previousFocus instanceof HTMLElement &&
        previousFocus.isConnected
      ) {
        previousFocus.focus();
      }
    };
  }, []);

  const sections = [
    {
      title: "Student and internship",
      fields: [
        ["Student name", payment.name],
        ["Email", payment.email],
        ["Student ID", payment.studentId],
        ["Permanent Intern ID", payment.internId],
        ["Application ID", payment.applicationId],
        ["Internship domain", payment.domain],
        ["Plan code", payment.planCode ?? "Unconfirmed"],
        [
          "Recorded duration",
          payment.durationDays === null
            ? "Not confirmed"
            : `${payment.durationDays} days`,
        ],
      ],
    },
    {
      title: "Razorpay verification evidence",
      fields: [
        ["Transaction record ID", payment.id],
        ["Razorpay payment ID", payment.paymentId],
        ["Razorpay order ID", payment.orderId],
        ["Payment method", label(payment.method)],
        ["Gateway payment status", label(payment.gatewayPaymentStatus)],
        ["Gateway order status", label(payment.gatewayOrderStatus)],
        ["Server verification", yesNo(payment.verified)],
        ["Verification source", label(payment.verificationSource)],
        ["Currency", payment.currency],
        ["Amount in paise", formatNumber(payment.amountInPaise)],
        ["Attempt number", formatNumber(payment.attemptNumber)],
        ["Attempt group", payment.attemptGroupId],
      ],
    },
    {
      title: "Payment timeline",
      fields: [
        ["Record created", formatDate(payment.createdAt)],
        ["Plan selection deadline", formatDate(payment.selectionExpiresAt)],
        ["Checkout expiry", formatDate(payment.expiresAt)],
        ["Payment completed", formatDate(payment.completedAt)],
        ["Payment verified", formatDate(payment.verifiedAt)],
        ["Last updated", formatDate(payment.updatedAt)],
        [
          "Checkout remaining",
          ["pending", "processing"].includes(payment.status)
            ? remainingTime(payment.expiresAt, now)
            : "Not applicable",
        ],
      ],
    },
    {
      title: "Main Admin enrollment workflow",
      fields: [
        ["Application status", label(payment.applicationStatus)],
        ["Main Admin approval", label(payment.mainAdminApproval)],
        ["Assessment status", label(payment.assessmentStatus)],
        ["Assessment result", label(payment.assessmentResult)],
        ["Payment verification", VERIFICATION_LABELS[verification]],
        ["Operations approval", label(payment.operationsApproval)],
        ["Operations status", label(payment.operationsStatus)],
        ["Dashboard status", label(payment.dashboardStatus)],
        ["Dashboard login enabled", yesNo(payment.dashboardLoginEnabled)],
      ],
    },
    {
      title: "Refund and reconciliation",
      fields: [
        ["Reconciliation required", yesNo(payment.reconciliationRequired)],
        ["Reconciliation reason", payment.reconciliationReason],
        ["Refund amount", money(payment.refundAmount, payment.currency)],
        ["Refund status", label(payment.refundStatus)],
        ["Dispute status", label(payment.disputeStatus)],
        ["Refund date", formatDate(payment.refundedAt)],
        ["Failure reason", payment.failureReason],
      ],
    },
    {
      title: "Payment receipt",
      fields: [
        ["Receipt reference", payment.receiptId],
        ["Receipt available", yesNo(payment.receiptAvailable)],
        ["Receipt email sent", yesNo(payment.receiptEmailSent)],
        ["Receipt email date", formatDate(payment.receiptEmailSentAt)],
      ],
    },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="payment-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-dvh w-full max-w-3xl overflow-hidden border-0 bg-slate-50 p-0 shadow-2xl backdrop:bg-slate-950/60"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white p-5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-blue-600">
              CyberNet Financial Operations
            </p>
            <h2
              id="payment-dialog-title"
              className="mt-1 text-lg font-bold text-slate-950"
            >
              Transaction details
            </h2>
          </div>

          <button
            type="button"
            aria-label="Close transaction details"
            onClick={onClose}
            className={BUTTON}
          >
            <X size={18} />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          <section className="rounded-2xl bg-slate-950 p-6 text-white">
            <p className="text-xs font-semibold text-slate-400">
              Recorded payment amount
            </p>

            <p className="mt-3 break-words text-4xl font-bold">
              {money(payment.amount, payment.currency)}
            </p>

            <p className="mt-3 text-sm text-slate-300">
              {payment.name} · {payment.domain}
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <Badge value={monitoringStatus(payment, now)} />
              <VerificationBadge payment={payment} now={now} />
            </div>

            <div className="mt-6 grid grid-cols-3 gap-2">
              {[
                ["Plan", plan?.name ?? "Unconfirmed"],
                ["Duration", plan ? `${plan.days} days` : "—"],
                ["Expected fee", plan ? money(plan.amount) : "—"],
              ].map(([title, value]) => (
                <div
                  key={title}
                  className="rounded-xl border border-white/10 bg-white/5 p-3"
                >
                  <p className="text-[10px] text-slate-400">
                    {title}
                  </p>
                  <p className="mt-2 text-sm font-bold">{value}</p>
                </div>
              ))}
            </div>
          </section>

          {(reasons.length > 0 || hasRefund(payment)) && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <div className="flex items-center gap-2 text-amber-900">
                <CircleAlert size={18} />
                <h3 className="text-sm font-bold">
                  Financial review required
                </h3>
              </div>

              <ul className="mt-3 space-y-2 text-xs leading-6 text-amber-800">
                {reasons.map((reason) => (
                  <li key={reason}>• {reason}</li>
                ))}

                {hasRefund(payment) && (
                  <li>• Refund or dispute evidence requires review.</li>
                )}
              </ul>
            </section>
          )}

          {disabled && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
              Financial actions are unavailable until synchronization completes.
            </div>
          )}

          {sections.map((section) => (
            <section
              key={section.title}
              className={`${PANEL} p-5`}
            >
              <h3 className="mb-4 text-sm font-bold text-slate-950">
                {section.title}
              </h3>

              <dl className="grid gap-3 sm:grid-cols-2">
                {section.fields.map(([title, value]) => (
                  <Detail
                    key={title}
                    title={title}
                    value={value}
                  />
                ))}
              </dl>
            </section>
          ))}

          <section className={`${PANEL} p-5`}>
            <h3 className="text-sm font-bold text-slate-950">
              Authorized actions
            </h3>

            <p className="mt-2 text-xs leading-6 text-slate-500">
              Payment verification, enrollment approval and dashboard
              activation remain controlled by the secured backend.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              {canReviewApplications(permissions) && !disabled && (
                <Link
                  href="/student-admin/applications"
                  className={PRIMARY}
                >
                  Review applications
                  <ArrowRight size={15} />
                </Link>
              )}

              {permissions.students === true && (
                <Link
                  href="/student-admin/students"
                  className={BUTTON}
                >
                  Student records
                  <ArrowRight size={15} />
                </Link>
              )}

              <button
                type="button"
                disabled={
                  disabled ||
                  receiptBusy ||
                  !canAccessReceipt(payment, permissions, now)
                }
                onClick={onReceipt}
                className={BUTTON}
              >
                {receiptBusy ? (
                  <RefreshCw size={15} className="animate-spin" />
                ) : (
                  <Download size={15} />
                )}

                Download receipt
              </button>
            </div>
          </section>
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-slate-200 bg-white p-4">
          <span className="flex items-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck size={16} className="text-blue-600" />
            Server-controlled records
          </span>

          <button
            type="button"
            onClick={onClose}
            className={BUTTON}
          >
            Close
          </button>
        </footer>
      </div>
    </dialog>
  );
}

export default function StudentAdminPaymentsPage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [serverStatus, setServerStatus] = useState("");
  const [planFilter, setPlanFilter] = useState<PlanCode | "all">("all");
  const [domainFilter, setDomainFilter] = useState("all");
  const [verificationFilter, setVerificationFilter] = useState("all");
  const [monitorFilter, setMonitorFilter] = useState("all");
  const [reviewOnly, setReviewOnly] = useState(false);
  const [approvalOnly, setApprovalOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<{
    query: string;
    message: string;
  } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [receiptBusy, setReceiptBusy] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  const controllerRef = useRef<AbortController | null>(null);
  const receiptControllerRef = useRef<AbortController | null>(null);
  const requestSequence = useRef(0);
  const receiptSequence = useRef(0);
  const blockedRef = useRef(false);
  const receiptLock = useRef(false);
  const retryAt = useRef(0);

  const query = useMemo(() => {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_SIZE),
    });

    if (search) params.set("search", search);
    if (serverStatus) params.set("status", serverStatus);

    return params.toString();
  }, [page, search, serverStatus]);

  const cancelReceipt = useCallback(() => {
    receiptSequence.current += 1;
    receiptControllerRef.current?.abort();
    receiptControllerRef.current = null;
    receiptLock.current = false;
    setReceiptBusy(null);
  }, []);

  const denyAccess = useCallback(
    (message: string, redirect = false) => {
      blockedRef.current = true;
      requestSequence.current += 1;

      controllerRef.current?.abort();
      controllerRef.current = null;

      cancelReceipt();

      setSnapshot(null);
      setSelectedId(null);
      setRefreshing(false);
      setNotice(null);
      setForbidden(true);
      setError({ query, message });

      if (redirect) {
        window.location.replace(
          "/login?mode=student-admin&next=%2Fstudent-admin%2Fpayments",
        );
      }
    },
    [query, cancelReceipt],
  );

  const loadPayments = useCallback(
    async (force = false) => {
      if (blockedRef.current) return;

      if (Date.now() < retryAt.current) {
        setError({
          query,
          message: "Request limit reached. Please retry after the cooldown.",
        });

        return;
      }

      if (
        !force &&
        (controllerRef.current !== null || receiptLock.current)
      ) {
        return;
      }

      if (force) cancelReceipt();

      controllerRef.current?.abort();

      const controller = new AbortController();
      const sequence = ++requestSequence.current;

      controllerRef.current = controller;

      const isCurrent = () =>
        sequence === requestSequence.current &&
        !blockedRef.current;

      let timedOut = false;

      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT);

      setRefreshing(true);
      setError(null);

      try {
        const response = await fetch(`${API}?${query}`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            Accept: "application/json",
          },
          signal: controller.signal,
        });

        if (!isCurrent()) return;

        if (response.status === 401 || response.status === 403) {
          denyAccess(
            response.status === 401
              ? "Your administrator session has expired."
              : "Main Admin payment authorization is required.",
            response.status === 401,
          );

          return;
        }

        if (response.status === 429) {
          const header = response.headers.get("Retry-After");
          const seconds = header === null ? NaN : Number(header);
          const retryDate = header === null ? NaN : Date.parse(header);

          const delay =
            Number.isFinite(seconds) && seconds >= 0
              ? seconds * 1000
              : Number.isFinite(retryDate)
                ? retryDate - Date.now()
                : 60000;

          retryAt.current =
            Date.now() + Math.max(1000, delay);

          throw new Error("Too many requests. Please retry later.");
        }

        if (!response.ok) {
          throw new Error(
            `Unable to retrieve payments (${response.status}).`,
          );
        }

        if (
          !(response.headers.get("content-type") ?? "")
            .toLowerCase()
            .includes("application/json")
        ) {
          throw new Error("Unexpected payment service response.");
        }

        const payload: unknown = await response.json();

        if (!isCurrent() || controller.signal.aborted) return;

        const directory = parseDirectory(payload, page);

        if (directory.permissions.payments === false) {
          denyAccess("Main Admin has disabled payment access.");

          return;
        }

        const lastPage = Math.max(1, directory.totalPages);

        if (page > lastPage) {
          setPage(lastPage);

          return;
        }

        if (directory.page !== page) {
          throw new Error("The server returned an unexpected page.");
        }

        const receivedAt = Date.now();

        setNow(receivedAt);

        setSnapshot({
          query,
          directory,
          receivedAt,
        });

        setSelectedId((current) =>
          current &&
          directory.payments.some((payment) => payment.id === current)
            ? current
            : null,
        );
      } catch (failure: unknown) {
        if (!isCurrent()) return;

        if (controller.signal.aborted && !timedOut) return;

        setError({
          query,
          message: timedOut
            ? "Payment synchronization timed out."
            : failure instanceof Error &&
                failure.name !== "TypeError" &&
                failure.name !== "SyntaxError"
              ? text(failure.message)
              : "Unable to connect to the payment service.",
        });
      } finally {
        window.clearTimeout(timeout);

        if (isCurrent()) {
          controllerRef.current = null;
          setRefreshing(false);
        }
      }
    },
    [page, query, denyAccess, cancelReceipt],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPayments(true);
    }, 0);

    return () => {
      window.clearTimeout(timer);

      requestSequence.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;

      receiptSequence.current += 1;
      receiptControllerRef.current?.abort();
      receiptControllerRef.current = null;
      receiptLock.current = false;
    };
  }, [loadPayments]);

  useEffect(() => {
    if (forbidden) return;

    const refresh = () => {
      if (
        document.visibilityState === "visible" &&
        navigator.onLine
      ) {
        void loadPayments();
      }
    };

    const interval = window.setInterval(
      refresh,
      REFRESH_INTERVAL,
    );

    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadPayments, forbidden]);

  useEffect(() => {
    if (forbidden) return;

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setNow(Date.now());
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [forbidden]);

  const directory =
    !forbidden && snapshot?.query === query
      ? snapshot.directory
      : null;

  const currentError =
    error?.query === query ? error.message : "";

  const loading = !directory && !currentError && !forbidden;
  const busy = loading || refreshing;
  const stale = !directory || Boolean(currentError);

  const permissions = useMemo(
    () => directory?.permissions ?? {},
    [directory],
  );

  const payments = useMemo(
    () => directory?.payments ?? [],
    [directory],
  );

  const statistics = directory?.statistics;

  const domains = useMemo(
    () =>
      Array.from(
        new Set(payments.map((payment) => payment.domain)),
      ).sort((a, b) => a.localeCompare(b)),
    [payments],
  );

  const evaluated = useMemo(
    () =>
      payments.map((payment) => ({
        payment,
        verification: verificationStatus(payment, now),
        status: monitoringStatus(payment, now),
        reasons: getReviewReasons(payment, now),
      })),
    [payments, now],
  );

  const filtered = useMemo(
    () =>
      evaluated
        .filter(({ payment, verification, status, reasons }) => {
          if (
            planFilter !== "all" &&
            payment.planCode !== planFilter
          ) {
            return false;
          }

          if (
            domainFilter !== "all" &&
            payment.domain !== domainFilter
          ) {
            return false;
          }

          if (
            verificationFilter !== "all" &&
            verification !== verificationFilter
          ) {
            return false;
          }

          if (
            monitorFilter !== "all" &&
            status !== monitorFilter
          ) {
            return false;
          }

          if (
            reviewOnly &&
            reasons.length === 0 &&
            verification !== "reported_paid" &&
            verification !== "reversed"
          ) {
            return false;
          }

          if (
            approvalOnly &&
            !(
              verification === "verified" &&
              payment.operationsApproval === "pending"
            )
          ) {
            return false;
          }

          return true;
        })
        .map(({ payment }) => payment),
    [
      evaluated,
      planFilter,
      domainFilter,
      verificationFilter,
      monitorFilter,
      reviewOnly,
      approvalOnly,
    ],
  );

  const pageSummary = useMemo(
    () => ({
      verified: evaluated.filter(
        (item) => item.verification === "verified",
      ).length,
      review: evaluated.filter(
        (item) =>
          item.reasons.length > 0 ||
          item.verification === "reported_paid" ||
          item.verification === "reversed",
      ).length,
      expired: evaluated.filter(
        (item) => item.status === "expired",
      ).length,
      approval: evaluated.filter(
        (item) =>
          item.verification === "verified" &&
          item.payment.operationsApproval === "pending",
      ).length,
    }),
    [evaluated],
  );

  const planSummaries = useMemo(
    () =>
      PLAN_CODES.map((code) => {
        const records = evaluated.filter(
          ({ payment }) => payment.planCode === code,
        );

        const paid = records.filter(
          ({ payment }) => payment.status === "success",
        );

        const verified = records.filter(
          (item) => item.verification === "verified",
        );

        const eligible = verified.filter(
          ({ payment }) =>
            payment.currency === "INR" &&
            payment.amount !== null,
        );

        const verifiedAmount =
          eligible.reduce(
            (sum, { payment }) =>
              sum + Math.round((payment.amount ?? 0) * 100),
            0,
          ) / 100;

        return {
          code,
          total: records.length,
          paid: paid.length,
          verified: verified.length,
          verifiedAmount,
        };
      }),
    [evaluated],
  );

  const selectedPayment =
    payments.find((payment) => payment.id === selectedId) ?? null;

  const lastUpdated =
    directory?.generatedAt ??
    (directory && snapshot
      ? new Date(snapshot.receivedAt).toISOString()
      : null);

  function resetLocalFilters() {
    setPlanFilter("all");
    setDomainFilter("all");
    setVerificationFilter("all");
    setMonitorFilter("all");
    setReviewOnly(false);
    setApprovalOnly(false);
  }

  function clearFilters() {
    cancelReceipt();
    setSelectedId(null);
    setSearchInput("");
    setSearch("");
    setServerStatus("");
    setPage(1);
    resetLocalFilters();
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const next = text(searchInput, 120).replace(/\s+/g, " ");

    cancelReceipt();
    setSelectedId(null);
    resetLocalFilters();

    if (next === search && page === 1) {
      void loadPayments(true);

      return;
    }

    setSearch(next);
    setPage(1);
  }

  function changePage(next: number) {
    if (
      busy ||
      !directory ||
      !Number.isSafeInteger(next) ||
      next < 1 ||
      next > directory.totalPages
    ) {
      return;
    }

    cancelReceipt();
    setSelectedId(null);
    setDomainFilter("all");
    setPage(next);
  }

  async function requestReceipt(payment: Payment) {
    if (
      blockedRef.current ||
      receiptLock.current ||
      stale ||
      busy ||
      !canAccessReceipt(payment, permissions, now)
    ) {
      return;
    }

    const matching = payments.find(
      (item) => item.id === payment.id,
    );

    if (
      !matching ||
      !canAccessReceipt(matching, permissions, now)
    ) {
      return;
    }

    receiptLock.current = true;

    const controller = new AbortController();
    const sequence = ++receiptSequence.current;

    receiptControllerRef.current = controller;

    const isCurrent = () =>
      sequence === receiptSequence.current &&
      !blockedRef.current;

    let timedOut = false;

    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 30000);

    setReceiptBusy(payment.id);
    setNotice(null);

    try {
      const response = await fetch(
        `${API}/${encodeURIComponent(matching.studentId)}/receipt`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            Accept: "application/pdf",
          },
          signal: controller.signal,
        },
      );

      if (!isCurrent()) return;

      if (response.status === 401) {
        denyAccess("Your administrator session has expired.", true);

        return;
      }

      if (response.status === 403) {
        throw new Error("Main Admin receipt authorization is required.");
      }

      if (response.status === 404) {
        throw new Error("No authorized receipt was found.");
      }

      if (response.status === 409 || response.status === 422) {
        throw new Error("Receipt eligibility could not be verified.");
      }

      if (!response.ok) {
        throw new Error(
          `Receipt request failed (${response.status}).`,
        );
      }

      const blob = await readPdf(response);

      if (!isCurrent() || controller.signal.aborted) return;

      download(
        blob,
        `CyberNet-Receipt-${matching.studentId}.pdf`,
      );

      setNotice({
        type: "success",
        message: "Authorized receipt downloaded.",
      });
    } catch (failure: unknown) {
      if (!isCurrent()) return;

      if (controller.signal.aborted && !timedOut) return;

      setNotice({
        type: "error",
        message: timedOut
          ? "Receipt request timed out."
          : failure instanceof Error
            ? text(failure.message)
            : "Unable to retrieve the payment receipt.",
      });
    } finally {
      window.clearTimeout(timeout);

      if (isCurrent()) {
        receiptControllerRef.current = null;
        receiptLock.current = false;
        setReceiptBusy(null);
      }
    }
  }

  function handleExport() {
    if (
      busy ||
      stale ||
      filtered.length === 0 ||
      permissions.reports === false
    ) {
      return;
    }

    try {
      exportCsv(filtered, page, now);

      setNotice({
        type: "success",
        message: "Visible payment records exported.",
      });
    } catch {
      setNotice({
        type: "error",
        message: "Unable to export payment records.",
      });
    }
  }

  if (forbidden) {
    return (
      <main className="mx-auto flex min-h-[65vh] max-w-lg items-center justify-center p-5">
        <section className={`${PANEL} w-full p-8 text-center`}>
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-rose-50 text-rose-600">
            <LockKeyhole size={28} />
          </span>

          <h1 className="mt-5 text-xl font-bold text-slate-950">
            Payment access restricted
          </h1>

          <p className="mt-3 text-sm leading-6 text-slate-500">
            {error?.message ?? "Main Admin authorization is required."}
          </p>

          <Link
            href="/student-admin/dashboard"
            className={`${PRIMARY} mt-6 w-full`}
          >
            Return to dashboard
            <ArrowRight size={16} />
          </Link>
        </section>
      </main>
    );
  }

  const metrics = [
    {
      title: "Total transactions",
      value: formatNumber(statistics?.total ?? directory?.total),
      icon: ReceiptText,
      tone: "blue" as const,
    },
    {
      title: "Reported successful",
      value: formatNumber(statistics?.successful),
      icon: CheckCircle2,
      tone: "green" as const,
    },
    {
      title: "Verified payments",
      value: formatNumber(statistics?.verified),
      icon: ShieldCheck,
      tone: "green" as const,
    },
    {
      title: "Pending payments",
      value: formatNumber(statistics?.pending),
      icon: Clock3,
      tone: "amber" as const,
    },
    {
      title: "Failed payments",
      value: formatNumber(statistics?.failed),
      icon: CircleAlert,
      tone: "red" as const,
    },
    {
      title: "Expired payments",
      value: formatNumber(statistics?.expired),
      icon: Clock3,
      tone: "amber" as const,
    },
    {
      title: "Refunded transactions",
      value: formatNumber(statistics?.refunded),
      icon: Wallet,
      tone: "red" as const,
    },
    {
      title: "Reconciliation required",
      value: formatNumber(statistics?.reconciliation),
      icon: Activity,
      tone: "amber" as const,
    },
  ];

  return (
    <main
      aria-busy={loading}
      className="mx-auto w-full max-w-[1800px] space-y-6 pb-8 text-slate-800"
    >
      <header className="flex flex-col justify-between gap-4 xl:flex-row xl:items-center">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-blue-600">
            <ShieldCheck size={15} />
            CyberNet Technology · Financial Operations
          </div>

          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Payment Management Center
          </h1>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            Manage internship transaction monitoring, verification,
            reconciliation and authorized receipts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge
            value={
              currentError
                ? "sync_unavailable"
                : busy
                  ? "synchronizing"
                  : "connected"
            }
            tone={
              currentError
                ? "amber"
                : busy
                  ? "blue"
                  : "green"
            }
          />

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadPayments(true)}
            className={BUTTON}
          >
            <RefreshCw
              size={15}
              className={refreshing ? "animate-spin" : ""}
            />
            Refresh
          </button>

          <button
            type="button"
            disabled={
              busy ||
              stale ||
              filtered.length === 0 ||
              permissions.reports === false
            }
            onClick={handleExport}
            className={PRIMARY}
          >
            <FileSpreadsheet size={16} />
            Export visible records
          </button>
        </div>
      </header>

      {currentError && (
        <section
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4"
        >
          <div>
            <p className="text-sm font-bold text-amber-950">
              Synchronization unavailable
            </p>

            <p className="mt-2 text-xs leading-6 text-amber-800">
              {currentError}
            </p>

            {directory && (
              <p className="mt-2 text-xs text-amber-700">
                Loaded records may be outdated. Financial actions are disabled.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => void loadPayments(true)}
            disabled={refreshing}
            className={BUTTON}
          >
            Retry
          </button>
        </section>
      )}

      {notice && (
        <div
          role={notice.type === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-xl border p-4 text-xs ${
            notice.type === "success"
              ? TONES.green
              : notice.type === "error"
                ? TONES.red
                : TONES.blue
          }`}
        >
          <span>{notice.message}</span>

          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setNotice(null)}
          >
            <X size={16} />
          </button>
        </div>
      )}

      <section className="relative overflow-hidden rounded-2xl bg-slate-950 p-6 text-white sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 -top-32 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl"
        />

        <div className="relative grid gap-6 xl:grid-cols-[1fr_340px]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-blue-200">
              <Wallet size={16} />
              Internship Financial Workspace
            </span>

            <h2 className="mt-5 text-2xl font-bold tracking-tight sm:text-3xl">
              Secure payment lifecycle
            </h2>

            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-400">
              Monitor the complete internship enrollment payment flow
              with server-controlled verification and Main Admin authorization.
            </p>

            <div className="mt-6 flex flex-wrap gap-2">
              {canReviewApplications(permissions) && !stale && (
                <Link
                  href="/student-admin/applications"
                  className={PRIMARY}
                >
                  Review applications
                  <ArrowRight size={15} />
                </Link>
              )}

              <a
                href="https://dashboard.razorpay.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10"
              >
                Razorpay dashboard
                <ArrowRight size={15} />
              </a>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <p className="text-xs font-semibold text-slate-400">
              Server-reported revenue
            </p>

            <p className="mt-3 break-words text-3xl font-bold">
              {money(
                statistics?.revenue,
                statistics?.currency || "",
              )}
            </p>

            <p className="mt-2 text-[11px] leading-5 text-slate-400">
              Not a confirmed bank settlement balance.
            </p>

            <div className="mt-5 space-y-3 border-t border-white/10 pt-4 text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Matching records</span>
                <span>{formatNumber(directory?.total)}</span>
              </div>

              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Auto refresh</span>
                <span>30 seconds</span>
              </div>

              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Last synchronized</span>
                <span className="text-right">
                  {formatDate(lastUpdated)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-bold text-slate-950">
          Financial overview
        </h2>

        <p className="mt-1 text-xs text-slate-500">
          Server-reported statistics. Missing values are not treated as zero.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map((metric) => {
            const Icon = metric.icon;

            return (
              <article
                key={metric.title}
                className={`${PANEL} p-5`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-500">
                      {metric.title}
                    </p>

                    <p className="mt-3 text-3xl font-bold text-slate-950">
                      {loading ? "—" : metric.value}
                    </p>
                  </div>

                  <span
                    className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border ${TONES[metric.tone]}`}
                  >
                    <Icon size={21} />
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className={`${PANEL} p-5`}>
        <h2 className="text-lg font-bold text-slate-950">
          Revenue reconciliation
        </h2>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Reported gross revenue", statistics?.revenue],
            ["Verified revenue", statistics?.verifiedRevenue],
            ["Refunded amount", statistics?.refundAmount],
            ["Reported net revenue", statistics?.netRevenue],
          ].map(([title, value]) => (
            <div
              key={String(title)}
              className="rounded-xl border border-slate-200 bg-slate-50 p-4"
            >
              <p className="text-xs font-semibold text-slate-500">
                {title}
              </p>

              <p className="mt-3 break-words text-xl font-bold text-slate-950">
                {money(
                  typeof value === "number" ? value : null,
                  statistics?.currency || "",
                )}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-950">
              Internship plans
            </h2>

            <p className="mt-1 text-xs text-slate-500">
              Expected plan catalog and current-page payment statistics.
            </p>
          </div>

          <span className="flex items-center gap-2 text-xs font-semibold text-blue-700">
            <ShieldCheck size={16} />
            Server-authorized enrollment
          </span>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {planSummaries.map((summary) => {
            const plan = PLANS[summary.code];
            const selected = planFilter === summary.code;

            return (
              <button
                key={summary.code}
                type="button"
                aria-pressed={selected}
                onClick={() =>
                  setPlanFilter(selected ? "all" : summary.code)
                }
                className={`rounded-2xl border p-5 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  selected
                    ? "border-blue-500 bg-blue-50"
                    : "border-slate-200 bg-white hover:border-blue-300"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-100 text-blue-700">
                    <CreditCard size={22} />
                  </span>

                  <Badge
                    value={`${plan.days} days`}
                    tone="blue"
                  />
                </div>

                <h3 className="mt-4 text-lg font-bold text-slate-950">
                  {plan.name}
                </h3>

                <p className="mt-2 text-3xl font-bold text-blue-700">
                  {money(plan.amount)}
                </p>

                <p className="mt-2 text-[10px] font-semibold text-slate-500">
                  {summary.code}
                </p>

                <div className="mt-5 grid grid-cols-3 gap-2">
                  {[
                    ["Records", summary.total],
                    ["Paid", summary.paid],
                    ["Verified", summary.verified],
                  ].map(([title, value]) => (
                    <div
                      key={String(title)}
                      className="rounded-xl border border-slate-200 bg-white p-3"
                    >
                      <p className="text-xl font-bold text-slate-950">
                        {directory ? value : "—"}
                      </p>

                      <p className="mt-1 text-[10px] text-slate-500">
                        {title}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="mt-4 rounded-xl bg-slate-950 p-4 text-white">
                  <p className="text-[10px] text-slate-400">
                    Verified amount on current page
                  </p>

                  <p className="mt-2 text-xl font-bold">
                    {directory ? money(summary.verifiedAmount) : "—"}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between text-xs font-semibold text-blue-700">
                  {selected ? "Selected plan" : "View plan transactions"}
                  <ArrowRight size={15} />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className={`${PANEL} p-5`}>
        <h2 className="text-lg font-bold text-slate-950">
          Enrollment payment workflow
        </h2>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          {[
            ["01", "Main Admin approval", "Application authorization"],
            ["02", "Assessment", "Qualification required"],
            ["03", "Plan selection", "72-hour selection window"],
            ["04", "Razorpay checkout", "10-minute payment window"],
            ["05", "Verified payment", "Backend ledger validation"],
            ["06", "Operations approval", "Intern ID and dashboard access"],
          ].map(([step, title, description]) => (
            <div
              key={step}
              className="rounded-xl border border-slate-200 bg-slate-50 p-4"
            >
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-100 text-xs font-bold text-blue-700">
                {step}
              </span>

              <p className="mt-3 text-xs font-bold text-slate-950">
                {title}
              </p>

              <p className="mt-2 text-[11px] leading-5 text-slate-500">
                {description}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-4 text-xs leading-6 text-slate-500">
          Internship durations are 30, 90 or 180 days. Credential validity
          and internship activation are enforced by the enrollment backend.
        </p>
      </section>

      <section>
        <h2 className="text-lg font-bold text-slate-950">
          Operational review queue
        </h2>

        <p className="mt-1 text-xs text-slate-500">
          Monitoring indicators for records on the current page.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              title: "Verified records",
              value: pageSummary.verified,
              selected: verificationFilter === "verified",
              action: () => {
                resetLocalFilters();
                setVerificationFilter(
                  verificationFilter === "verified" ? "all" : "verified",
                );
              },
            },
            {
              title: "Requires review",
              value: pageSummary.review,
              selected: reviewOnly,
              action: () => {
                resetLocalFilters();
                setReviewOnly(!reviewOnly);
              },
            },
            {
              title: "Expired checkout",
              value: pageSummary.expired,
              selected: monitorFilter === "expired",
              action: () => {
                resetLocalFilters();
                setMonitorFilter(
                  monitorFilter === "expired" ? "all" : "expired",
                );
              },
            },
            {
              title: "Pending operations approval",
              value: pageSummary.approval,
              selected: approvalOnly,
              action: () => {
                resetLocalFilters();
                setApprovalOnly(!approvalOnly);
              },
            },
          ].map((item) => (
            <button
              key={item.title}
              type="button"
              aria-pressed={item.selected}
              onClick={item.action}
              className={`rounded-2xl border p-5 text-left shadow-sm transition ${
                item.selected
                  ? "border-blue-500 bg-blue-50"
                  : "border-slate-200 bg-white hover:border-blue-300"
              }`}
            >
              <p className="text-xs font-semibold text-slate-500">
                {item.title}
              </p>

              <p className="mt-3 text-3xl font-bold text-slate-950">
                {directory ? item.value : "—"}
              </p>

              <div className="mt-4 flex items-center justify-between text-xs font-semibold text-blue-700">
                {item.selected ? "Filter selected" : "Review records"}
                <ArrowRight size={15} />
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className={`${PANEL} overflow-hidden`}>
        <header className="border-b border-slate-200 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-950">
                Transaction directory
              </h2>

              <p className="mt-1 text-xs leading-5 text-slate-500">
                Search student payments and inspect transaction evidence.
              </p>
            </div>

            <Badge
              value={`${filtered.length} visible records`}
              tone="blue"
            />
          </div>

          <form
            onSubmit={submitSearch}
            className="mt-5 flex flex-col gap-2 sm:flex-row"
          >
            <div className="relative flex-1">
              <Search
                size={17}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />

              <input
                type="search"
                aria-label="Search payment records"
                value={searchInput}
                maxLength={120}
                onChange={(event) =>
                  setSearchInput(event.target.value)
                }
                placeholder="Search name, email, student ID or payment reference"
                className={`${INPUT} pl-10`}
              />
            </div>

            <button type="submit" className={PRIMARY}>
              <Search size={15} />
              Search
            </button>
          </form>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="space-y-2">
              <span className="block text-xs font-semibold text-slate-600">
                Server payment status
              </span>

              <select
                value={serverStatus}
                onChange={(event) => {
                  const value = event.target.value;

                  if (
                    !SERVER_STATUSES.some(
                      ([status]) => status === value,
                    )
                  ) {
                    return;
                  }

                  cancelReceipt();
                  setSelectedId(null);
                  resetLocalFilters();
                  setServerStatus(value);
                  setPage(1);
                }}
                className={INPUT}
              >
                {SERVER_STATUSES.map(([value, title]) => (
                  <option key={value} value={value}>
                    {title}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-2">
              <span className="block text-xs font-semibold text-slate-600">
                Internship plan
              </span>

              <select
                value={planFilter}
                onChange={(event) => {
                  const value = event.target.value;

                  if (value === "all") {
                    setPlanFilter("all");

                    return;
                  }

                  const code = normalizePlan(value);

                  if (code) setPlanFilter(code);
                }}
                className={INPUT}
              >
                <option value="all">All plans</option>

                {PLAN_CODES.map((code) => (
                  <option key={code} value={code}>
                    {PLANS[code].name} — {money(PLANS[code].amount)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-2">
              <span className="block text-xs font-semibold text-slate-600">
                Internship domain
              </span>

              <select
                value={domainFilter}
                onChange={(event) =>
                  setDomainFilter(event.target.value)
                }
                className={INPUT}
              >
                <option value="all">All loaded domains</option>

                {domains.map((domain) => (
                  <option key={domain} value={domain}>
                    {domain}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-2">
              <span className="block text-xs font-semibold text-slate-600">
                Verification status
              </span>

              <select
                value={verificationFilter}
                onChange={(event) =>
                  setVerificationFilter(event.target.value)
                }
                className={INPUT}
              >
                <option value="all">All verification states</option>

                {Object.entries(VERIFICATION_LABELS).map(
                  ([value, title]) => (
                    <option key={value} value={value}>
                      {title}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] leading-5 text-slate-500">
              Plan, domain and verification filters apply to the loaded page.
              Search and server payment status apply to the API query.
            </p>

            <button
              type="button"
              onClick={clearFilters}
              className={BUTTON}
            >
              <X size={14} />
              Clear filters
            </button>
          </div>
        </header>

        {loading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, index) => (
              <div
                key={index}
                className="h-20 animate-pulse rounded-xl bg-slate-100"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-slate-100 text-slate-500">
              <ReceiptText size={28} />
            </span>

            <h3 className="mt-5 text-base font-bold text-slate-950">
              {currentError
                ? "Payment directory unavailable"
                : "No matching transactions"}
            </h3>

            <p className="mt-2 text-xs leading-6 text-slate-500">
              {currentError
                ? "Retry synchronization to retrieve authorized records."
                : "Change your filters or select another page."}
            </p>

            <button
              type="button"
              onClick={
                currentError
                  ? () => void loadPayments(true)
                  : clearFilters
              }
              className={`${PRIMARY} mt-5`}
            >
              {currentError ? "Retry synchronization" : "Clear filters"}
            </button>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[1250px] border-collapse text-left">
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    {[
                      "Student",
                      "Internship plan",
                      "Amount",
                      "Payment status",
                      "Verification",
                      "Razorpay reference",
                      "Payment date",
                      "Operations approval",
                      "Actions",
                    ].map((title) => (
                      <th
                        key={title}
                        scope="col"
                        className="px-4 py-4 text-[10px] font-bold uppercase tracking-wide text-slate-500"
                      >
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filtered.map((payment) => (
                    <tr
                      key={payment.id}
                      className="transition hover:bg-slate-50"
                    >
                      <td className="max-w-[240px] px-4 py-5 align-top">
                        <p className="break-words text-sm font-bold text-slate-950">
                          {payment.name}
                        </p>

                        <p className="mt-1 break-all text-xs text-slate-500">
                          {payment.email || "Email unavailable"}
                        </p>

                        <p className="mt-2 break-all text-[11px] font-semibold text-blue-700">
                          {payment.studentId || "ID unavailable"}
                        </p>

                        {payment.internId && (
                          <p className="mt-1 break-all text-[11px] text-slate-500">
                            Intern: {payment.internId}
                          </p>
                        )}
                      </td>

                      <td className="max-w-[200px] px-4 py-5 align-top">
                        <p className="text-xs font-bold text-slate-900">
                          {payment.domain}
                        </p>

                        <p className="mt-2 text-xs font-semibold text-blue-700">
                          {payment.planName || "Unconfirmed"}
                        </p>

                        <p className="mt-1 text-[11px] text-slate-500">
                          {payment.planCode
                            ? `${PLANS[payment.planCode].days} days`
                            : "Duration unconfirmed"}
                        </p>
                      </td>

                      <td className="px-4 py-5 align-top">
                        <p className="whitespace-nowrap text-sm font-bold text-slate-950">
                          {money(payment.amount, payment.currency)}
                        </p>

                        {payment.planCode && (
                          <p className="mt-2 text-[11px] text-slate-500">
                            Expected: {money(PLANS[payment.planCode].amount)}
                          </p>
                        )}

                        {hasPlanMismatch(payment) && (
                          <div className="mt-2">
                            <Badge value="Plan mismatch" tone="red" />
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-5 align-top">
                        <Badge value={monitoringStatus(payment, now)} />

                        <p className="mt-2 text-[11px] text-slate-500">
                          {label(payment.method)}
                        </p>
                      </td>

                      <td className="max-w-[180px] px-4 py-5 align-top">
                        <VerificationBadge payment={payment} now={now} />
                      </td>

                      <td className="max-w-[200px] px-4 py-5 align-top">
                        <p className="break-all text-[11px] font-semibold text-slate-800">
                          {payment.paymentId || "Not available"}
                        </p>

                        <p className="mt-2 break-all text-[11px] text-slate-500">
                          {payment.orderId || "Order unavailable"}
                        </p>
                      </td>

                      <td className="px-4 py-5 align-top">
                        <p className="text-[11px] text-slate-700">
                          {formatDate(payment.completedAt)}
                        </p>
                      </td>

                      <td className="px-4 py-5 align-top">
                        <Badge value={payment.operationsApproval} />

                        <p className="mt-2 text-[11px] text-slate-500">
                          Dashboard: {label(payment.dashboardStatus)}
                        </p>
                      </td>

                      <td className="px-4 py-5 align-top">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedId(payment.id)}
                            className={BUTTON}
                          >
                            <Eye size={14} />
                            Details
                          </button>

                          <button
                            type="button"
                            disabled={
                              stale ||
                              busy ||
                              receiptBusy !== null ||
                              !canAccessReceipt(payment, permissions, now)
                            }
                            onClick={() => void requestReceipt(payment)}
                            className={PRIMARY}
                          >
                            {receiptBusy === payment.id ? (
                              <RefreshCw
                                size={14}
                                className="animate-spin"
                              />
                            ) : (
                              <Download size={14} />
                            )}

                            PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-3 p-4 lg:hidden">
              {filtered.map((payment) => (
                <article
                  key={payment.id}
                  className="rounded-2xl border border-slate-200 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words text-sm font-bold text-slate-950">
                        {payment.name}
                      </h3>

                      <p className="mt-1 break-all text-xs text-slate-500">
                        {payment.email}
                      </p>

                      <p className="mt-2 break-all text-[11px] font-semibold text-blue-700">
                        {payment.studentId}
                      </p>
                    </div>

                    <p className="shrink-0 text-sm font-bold text-slate-950">
                      {money(payment.amount, payment.currency)}
                    </p>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <Badge value={monitoringStatus(payment, now)} />
                    <VerificationBadge payment={payment} now={now} />
                  </div>

                  <dl className="mt-4 grid grid-cols-2 gap-2">
                    <Detail
                      title="Domain"
                      value={payment.domain}
                    />

                    <Detail
                      title="Plan"
                      value={payment.planName}
                    />

                    <Detail
                      title="Payment date"
                      value={formatDate(payment.completedAt)}
                    />

                    <Detail
                      title="Operations approval"
                      value={label(payment.operationsApproval)}
                    />
                  </dl>

                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedId(payment.id)}
                      className={BUTTON}
                    >
                      <Eye size={15} />
                      Details
                    </button>

                    <button
                      type="button"
                      disabled={
                        stale ||
                        busy ||
                        receiptBusy !== null ||
                        !canAccessReceipt(payment, permissions, now)
                      }
                      onClick={() => void requestReceipt(payment)}
                      className={PRIMARY}
                    >
                      {receiptBusy === payment.id ? (
                        <RefreshCw
                          size={15}
                          className="animate-spin"
                        />
                      ) : (
                        <Download size={15} />
                      )}

                      Receipt
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-5">
          <div>
            <p className="text-xs font-semibold text-slate-700">
              Page {page} of {Math.max(1, directory?.totalPages ?? 1)}
            </p>

            <p className="mt-1 text-[11px] text-slate-500">
              {filtered.length} visible · {formatNumber(directory?.total)} matching records
            </p>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || page <= 1}
              onClick={() => changePage(page - 1)}
              className={BUTTON}
            >
              <ArrowLeft size={15} />
              Previous
            </button>

            <button
              type="button"
              disabled={
                busy ||
                !directory ||
                page >= directory.totalPages
              }
              onClick={() => changePage(page + 1)}
              className={BUTTON}
            >
              Next
              <ArrowRight size={15} />
            </button>
          </div>
        </footer>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <span className="flex items-center gap-2 text-xs font-semibold text-slate-600">
          <ShieldCheck size={17} className="text-blue-600" />
          CyberNet Secure Financial Operations
        </span>

        <span className="text-[11px] text-slate-500">
          Read-only payment monitoring · Server-controlled authorization
        </span>
      </footer>

      {selectedPayment && (
        <PaymentDialog
          key={selectedPayment.id}
          payment={selectedPayment}
          permissions={permissions}
          now={now}
          disabled={stale || busy}
          receiptBusy={receiptBusy !== null}
          onClose={() => {
            cancelReceipt();
            setSelectedId(null);
          }}
          onReceipt={() => void requestReceipt(selectedPayment)}
        />
      )}
    </main>
  );
}