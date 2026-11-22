import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import mongoose from "mongoose";

import connectDB from "@/lib/db";
import StudentModel from "@/models/Student";
import ApplicationModel from "@/models/Application";
import Payment from "@/models/Payment";
import { getStudentOperationsModel } from "@/models/StudentOperations";
import { recordVerifiedPayment } from "@/services/student.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 512 * 1024;
const INR = "INR";
const RAZORPAY_API = "https://api.razorpay.com/v1";
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_PAYMENT_ATTEMPTS = 100;

const PAYMENT_PLANS = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    amount: 499,
    paise: 49_900,
    durationDays: 30,
    duration: "1 Month",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    amount: 999,
    paise: 99_900,
    durationDays: 90,
    duration: "3 Months",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    amount: 1_699,
    paise: 169_900,
    durationDays: 180,
    duration: "6 Months",
  },
} as const;

type PlanCode = keyof typeof PAYMENT_PLANS;
type LedgerStatus = "success" | "pending" | "failed" | "refunded";
type JsonObject = Record<string, unknown>;

type RazorpayPayment = {
  id?: unknown;
  order_id?: unknown;
  amount?: unknown;
  currency?: unknown;
  status?: unknown;
  captured?: unknown;
  method?: unknown;
  notes?: unknown;
  error_code?: unknown;
  error_description?: unknown;
  error_source?: unknown;
  created_at?: unknown;
  captured_at?: unknown;
};

type RazorpayOrder = {
  id?: unknown;
  amount?: unknown;
  amount_paid?: unknown;
  amount_due?: unknown;
  currency?: unknown;
  status?: unknown;
  notes?: unknown;
};

type RazorpayRefund = {
  id?: unknown;
  payment_id?: unknown;
  amount?: unknown;
  status?: unknown;
  created_at?: unknown;
};

type WebhookPayload = {
  event?: unknown;
  payload?: {
    payment?: { entity?: RazorpayPayment };
    order?: { entity?: RazorpayOrder };
    refund?: { entity?: RazorpayRefund };
  };
};

type StudentRecord = {
  _id?: unknown;
  studentId?: unknown;
  applicationId?: unknown;
  fullName?: unknown;
  name?: unknown;
  studentName?: unknown;
  email?: unknown;
  selectedInternship?: unknown;
  internshipName?: unknown;
  internship?: unknown;
  internshipTrack?: unknown;
  internshipPlan?: unknown;
  internshipPlanCode?: unknown;
  internshipDurationDays?: unknown;
  paymentAmount?: unknown;
  paymentCurrency?: unknown;
  paymentStatus?: unknown;
  razorpayOrderId?: unknown;
  razorpayPaymentId?: unknown;
  paymentAttemptGroupId?: unknown;
  internshipStatus?: unknown;
  studentOpsApprovalStatus?: unknown;
  studentOpsStatus?: unknown;
  dashboardStatus?: unknown;
  dashboardLoginEnabled?: unknown;
  dashboardCredentialsGenerated?: unknown;
  internshipSelectionDeadlineAt?: unknown;
  internshipSelectionWindowExpired?: unknown;
  receiptEmailSent?: unknown;
};

type PaymentAttemptStatus =
  | "authorized"
  | "captured"
  | "failed"
  | "pending"
  | "unknown"
  | "refunded";

type PaymentAttempt = {
  paymentId: string;
  status: PaymentAttemptStatus;
  amount: number;
  amountInPaise: number;
  currency: string;
  method: string;
  errorCode: string;
  errorDescription: string;
  errorSource: string;
  createdAt: Date;
  authorizedAt: Date | null;
  capturedAt: Date | null;
  failedAt: Date | null;
  refundedAt: Date | null;
  updatedAt: Date;
};

type PaymentLedger = {
  _id?: unknown;
  studentId?: unknown;
  applicationId?: unknown;
  email?: unknown;
  studentName?: unknown;
  internship?: unknown;
  internshipId?: unknown;
  planCode?: unknown;
  planName?: unknown;
  planDurationDays?: unknown;
  amount?: unknown;
  currency?: unknown;
  status?: unknown;
  paymentId?: unknown;
  orderId?: unknown;
  attemptGroupId?: unknown;
  paymentAttempts?: PaymentAttempt[];
  totalRefundedAmount?: unknown;
  totalRefundedAmountInPaise?: unknown;
};

function clean(value: unknown, max = 200): string {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").trim().slice(0, max);
}

function textValue(value: unknown, max = 200): string {
  if (typeof value === "string") return clean(value, max);
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value).slice(0, max);
  }
  return "";
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const result = textValue(value);
    if (result) return result;
  }
  return "";
}

function numberValue(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }

  if (typeof value === "string" && !value.trim()) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function statusOf(value: unknown): string {
  return clean(value).toLowerCase().replace(/[\s_]+/g, "-");
}

function normalizePlanCode(value: unknown): PlanCode | null {
  const key = clean(value, 60).toUpperCase().replace(/[\s-]+/g, "_");

  if (["ONE_MONTH", "1_MONTH", "1M"].includes(key)) {
    return "ONE_MONTH";
  }

  if (["THREE_MONTHS", "3_MONTHS", "3M"].includes(key)) {
    return "THREE_MONTHS";
  }

  if (["SIX_MONTHS", "6_MONTHS", "6M"].includes(key)) {
    return "SIX_MONTHS";
  }

  return null;
}

function asObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getStudentRecord(value: unknown): StudentRecord {
  if (!asObject(value)) return {};

  const document = value as { toObject?: () => unknown };
  const result =
    typeof document.toObject === "function"
      ? document.toObject()
      : value;

  return asObject(result) ? (result as StudentRecord) : {};
}

function getStudentName(student: StudentRecord): string {
  return firstText(student.fullName, student.name, student.studentName);
}

function getStudentEmail(student: StudentRecord): string {
  return clean(student.email, 254).toLowerCase();
}

function getStudentInternship(student: StudentRecord): string {
  return firstText(
    student.selectedInternship,
    student.internshipName,
    student.internship,
    student.internshipTrack,
  );
}

function getStudentPlan(student: StudentRecord): PlanCode | null {
  return (
    normalizePlanCode(student.internshipPlanCode) ||
    normalizePlanCode(student.internshipPlan)
  );
}

function rupeesToPaise(value: unknown): number {
  const amount = numberValue(value);
  if (amount === null || amount <= 0) return 0;

  const paise = Math.round(amount * 100);
  return Number.isSafeInteger(paise) ? paise : 0;
}

function response(
  body: JsonObject,
  status = 200,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      Allow: "POST, OPTIONS",
    },
  });
}

function verifySignature(
  rawBody: string,
  receivedSignature: string,
  secret: string,
): boolean {
  if (
    !rawBody ||
    !secret ||
    !/^[a-f0-9]{64}$/i.test(receivedSignature)
  ) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest();

  const received = Buffer.from(receivedSignature, "hex");

  return (
    received.length === expected.length &&
    crypto.timingSafeEqual(expected, received)
  );
}

async function readBoundedBody(
  request: NextRequest,
): Promise<
  | { success: true; rawBody: string }
  | { success: false; tooLarge: boolean }
> {
  const reader = request.body?.getReader();

  if (!reader) {
    return { success: true, rawBody: "" };
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      if (!result.value) continue;

      totalBytes += result.value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return { success: false, tooLarge: true };
      }

      chunks.push(result.value);
    }

    const buffer = Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk)),
    );

    return {
      success: true,
      rawBody: new TextDecoder("utf-8", { fatal: true }).decode(buffer),
    };
  } finally {
    reader.releaseLock();
  }
}

function notesBelongToStudent(
  notes: unknown,
  student: StudentRecord,
): boolean {
  if (!asObject(notes)) return true;

  const checks: Array<[string, unknown]> = [
    ["studentId", student.studentId],
    ["applicationId", student.applicationId],
    ["studentObjectId", student._id],
  ];

  for (const [key, value] of checks) {
    const noteValue = clean(notes[key], 150);
    if (!noteValue) continue;

    const storedValue =
      key === "studentObjectId"
        ? String(value ?? "")
        : textValue(value, 150);

    if (!storedValue || noteValue !== storedValue) {
      return false;
    }
  }

  return true;
}

function makePaymentAttempt(
  payment: RazorpayPayment,
): PaymentAttempt | null {
  const paymentId = clean(payment.id, 100);
  const amountInPaise = numberValue(payment.amount);
  const currency = clean(payment.currency).toUpperCase();
  const gatewayStatus = statusOf(payment.status);

  if (
    !/^pay_[A-Za-z0-9]+$/.test(paymentId) ||
    amountInPaise === null ||
    !Number.isSafeInteger(amountInPaise) ||
    amountInPaise <= 0 ||
    currency !== INR
  ) {
    return null;
  }

  const now = new Date();
  const createdAtSeconds = numberValue(payment.created_at);
  const capturedAtSeconds = numberValue(payment.captured_at);

  const createdAt =
    createdAtSeconds !== null && createdAtSeconds > 0
      ? new Date(createdAtSeconds * 1000)
      : now;

  const captured =
    payment.captured === true || gatewayStatus === "captured";

  let status: PaymentAttemptStatus = "unknown";

  if (captured) {
    status = "captured";
  } else if (gatewayStatus === "authorized") {
    status = "authorized";
  } else if (gatewayStatus === "failed") {
    status = "failed";
  } else if (["created", "pending"].includes(gatewayStatus)) {
    status = "pending";
  } else if (gatewayStatus === "refunded") {
    status = "refunded";
  }

  return {
    paymentId,
    status,
    amount: amountInPaise / 100,
    amountInPaise,
    currency,
    method: clean(payment.method, 80),
    errorCode: clean(payment.error_code, 120),
    errorDescription: clean(payment.error_description, 500),
    errorSource: clean(payment.error_source, 100),
    createdAt,
    authorizedAt: status === "authorized" ? now : null,
    capturedAt:
      capturedAtSeconds !== null && capturedAtSeconds > 0
        ? new Date(capturedAtSeconds * 1000)
        : captured
          ? now
          : null,
    failedAt: status === "failed" ? now : null,
    refundedAt: status === "refunded" ? now : null,
    updatedAt: now,
  };
}

function mergePaymentAttempts(
  existing: unknown,
  incoming: PaymentAttempt,
): PaymentAttempt[] {
  const attempts = Array.isArray(existing)
    ? (existing as PaymentAttempt[])
    : [];

  const map = new Map<string, PaymentAttempt>();

  for (const attempt of attempts) {
    const id = clean(attempt?.paymentId, 100);
    if (id) map.set(id, attempt);
  }

  const previous = map.get(incoming.paymentId);

  if (previous?.status === "captured" && incoming.status !== "captured") {
    return Array.from(map.values()).slice(-MAX_PAYMENT_ATTEMPTS);
  }

  map.set(incoming.paymentId, {
    ...previous,
    ...incoming,
    authorizedAt:
      incoming.authorizedAt || previous?.authorizedAt || null,
    capturedAt:
      incoming.capturedAt || previous?.capturedAt || null,
    failedAt: incoming.failedAt || previous?.failedAt || null,
    refundedAt: incoming.refundedAt || previous?.refundedAt || null,
  });

  return Array.from(map.values()).slice(-MAX_PAYMENT_ATTEMPTS);
}

function getRazorpayCredentials(): {
  keyId: string;
  keySecret: string;
} {
  const keyId = clean(
    process.env.RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY,
    200,
  );

  const keySecret = clean(
    process.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_SECRET,
    500,
  );

  if (!keyId || !keySecret) {
    throw new Error("RAZORPAY_API_CREDENTIALS_MISSING");
  }

  return { keyId, keySecret };
}

async function razorpayGet<T>(path: string): Promise<T> {
  const credentials = getRazorpayCredentials();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const result = await fetch(`${RAZORPAY_API}${path}`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        Authorization: `Basic ${Buffer.from(
          `${credentials.keyId}:${credentials.keySecret}`,
          "utf8",
        ).toString("base64")}`,
      },
    });

    const data: unknown = await result.json().catch(() => null);

    if (!result.ok || !asObject(data)) {
      throw new Error(`RAZORPAY_API_ERROR_${result.status}`);
    }

    return data as T;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("RAZORPAY_API_TIMEOUT");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function findStudentForOrder(
  orderId: string,
): Promise<{ student: StudentRecord; document: unknown; ledger: PaymentLedger | null } | null> {
  const ledger = (await Payment.findOne({ orderId })
    .select(
      "studentId applicationId email studentName internship internshipId planCode planName planDurationDays amount currency status paymentId orderId attemptGroupId paymentAttempts totalRefundedAmount totalRefundedAmountInPaise",
    )
    .lean()
    .exec()) as PaymentLedger | null;

  let document = await StudentModel.findOne({
    razorpayOrderId: orderId,
  }).exec();

  if (!document && ledger) {
    const alternatives: JsonObject[] = [];

    const ledgerStudentId = clean(ledger.studentId, 100);
    const applicationId = clean(ledger.applicationId, 120);

    if (ledgerStudentId) {
      alternatives.push({ studentId: ledgerStudentId });

      if (mongoose.isValidObjectId(ledgerStudentId)) {
        alternatives.push({
          _id: new mongoose.Types.ObjectId(ledgerStudentId),
        });
      }
    }

    if (applicationId) {
      alternatives.push({ applicationId });
    }

    if (alternatives.length) {
      document = await StudentModel.findOne({
        $or: alternatives,
      }).exec();
    }
  }

  if (!document) return null;

  const student = getStudentRecord(document);

  if (ledger) {
    const ledgerStudentId = clean(ledger.studentId, 100);
    const actualIds = [
      clean(student.studentId, 100),
      String(student._id ?? ""),
    ].filter(Boolean);

    if (
      ledgerStudentId &&
      !actualIds.includes(ledgerStudentId)
    ) {
      return null;
    }

    const ledgerApplicationId = clean(ledger.applicationId, 120);
    const studentApplicationId = clean(student.applicationId, 120);

    if (
      ledgerApplicationId &&
      studentApplicationId &&
      ledgerApplicationId !== studentApplicationId
    ) {
      return null;
    }
  }

  return { student, document, ledger };
}

async function syncApplicationPayment(
  applicationId: string,
  paymentStatus: "paid" | "failed" | "refunded",
  paymentId?: string,
  planCode?: PlanCode,
): Promise<void> {
  if (!applicationId) return;

  await ApplicationModel.updateOne(
    { applicationId },
    {
      $set: {
        paymentStatus,
        ...(paymentId ? { paymentId } : {}),
        ...(planCode
          ? {
              planCode,
              selectedDuration: PAYMENT_PLANS[planCode].duration,
              durationMonths:
                planCode === "ONE_MONTH" ? 1 : planCode === "THREE_MONTHS" ? 3 : 6,
              price: PAYMENT_PLANS[planCode].amount,
              priceInPaise: PAYMENT_PLANS[planCode].paise,
              currency: INR,
              ...(paymentStatus === "paid" ? { paymentPaidAt: new Date() } : {}),
            }
          : {}),
      },
    },
  ).exec();
}

async function syncPaymentLedger(input: {
  student: StudentRecord;
  orderId: string;
  payment: RazorpayPayment;
  status: LedgerStatus;
  notes: string;
  planCode: PlanCode;
  manualReconciliation?: boolean;
  refund?: {
    refundId: string;
    refundStatus: string;
    totalRefundedPaise: number;
  };
}): Promise<void> {
  const { student, orderId, payment, status, planCode } = input;
  const attempt = makePaymentAttempt(payment);

  if (!attempt) {
    throw new Error("INVALID_PAYMENT_ATTEMPT_DATA");
  }

  const plan = PAYMENT_PLANS[planCode];
  const paymentId = attempt.paymentId;
  const amount = numberValue(student.paymentAmount);

  if (
    amount === null ||
    Math.round(amount * 100) !== plan.paise ||
    attempt.amountInPaise !== plan.paise
  ) {
    throw new Error("PAYMENT_LEDGER_AMOUNT_MISMATCH");
  }

  const details = {
    studentName: getStudentName(student),
    studentId: textValue(student.studentId) || String(student._id ?? ""),
    applicationId: textValue(student.applicationId, 120),
    email: getStudentEmail(student),
    internship: getStudentInternship(student),
    planCode,
    planName: plan.duration,
    planDurationDays: plan.durationDays,
    amount: plan.amount,
    currency: INR,
    status,
    method: attempt.method || "Razorpay",
    paymentId,
    orderId,
    attemptGroupId: textValue(student.paymentAttemptGroupId, 120),
    paymentAttempts: [] as PaymentAttempt[],
    checkoutExpiresAt: null,
    selectionWindowExpiresAt:
      student.internshipSelectionDeadlineAt instanceof Date
        ? student.internshipSelectionDeadlineAt
        : null,
    expiredAt: null,
    gatewayOrderStatus: status === "success" ? "paid" : status,
    gatewayPaymentStatus: statusOf(payment.status),
    adminReviewStatus: input.manualReconciliation ? "pending" : "not_required",
    adminReviewReason: input.manualReconciliation
      ? "Captured payment requires Main Admin review before Student Operations synchronization."
      : "",
    notes: clean(input.notes, 2000),
  };

  const existing = (await Payment.findOne({ orderId })
    .select(
      "studentId paymentId status paymentAttempts attemptGroupId totalRefundedAmount totalRefundedAmountInPaise",
    )
    .lean()
    .exec()) as PaymentLedger | null;

  if (
    existing &&
    clean(existing.studentId) &&
    clean(existing.studentId) !== details.studentId
  ) {
    throw new Error("PAYMENT_ORDER_LEDGER_OWNERSHIP_MISMATCH");
  }

  const existingStatus = statusOf(existing?.status);

  if (
    ["success", "refunded"].includes(existingStatus) &&
    status !== "refunded"
  ) {
    if (
      existingStatus === "success" &&
      clean(existing?.paymentId) === paymentId
    ) {
      return;
    }

    throw new Error("PAYMENT_LEDGER_FINAL_STATE_CONFLICT");
  }

  const paymentIdConflict = await Payment.findOne({
    paymentId,
    orderId: { $ne: orderId },
  })
    .select("_id")
    .lean()
    .exec();

  if (paymentIdConflict) {
    throw new Error("PAYMENT_ID_ALREADY_LINKED");
  }

  details.paymentAttempts = mergePaymentAttempts(
    existing?.paymentAttempts,
    attempt,
  );

  const update: JsonObject = {
    ...details,
    verifiedAt: status === "success" || status === "refunded"
      ? new Date()
      : null,
    verificationSource:
      status === "success" || status === "refunded"
        ? "razorpay_webhook"
        : "",
    receiptEmailStatus:
      status === "success"
        ? "pending"
        : "not_required",
    ...(input.refund
      ? {
          refundId: input.refund.refundId,
          refundStatus: input.refund.refundStatus,
          totalRefundedAmountInPaise:
            input.refund.totalRefundedPaise,
          totalRefundedAmount:
            input.refund.totalRefundedPaise / 100,
          refundedAt: new Date(),
        }
      : {}),
  };

  if (status === "failed") {
    update.paymentId = "";
    update.verifiedAt = null;
    update.verificationSource = "";
    update.receiptEmailStatus = "not_required";
  }

  const filter: JsonObject = {
    orderId,
    ...(existing
      ? {
          studentId: details.studentId,
          status:
            status === "refunded"
              ? { $in: ["success", "refunded"] }
              : { $nin: ["success", "refunded"] },
        }
      : {}),
  };

  try {
    const result = await Payment.findOneAndUpdate(
      filter,
      {
        $set: update,
        $setOnInsert: {
          receiptEmailAttempts: 0,
          receiptEmailLastAttemptAt: null,
          receiptEmailSentAt: null,
          receiptEmailError: "",
          auditHistory: [],
          archivedAt: null,
          archivedBy: "",
        },
      },
      {
        upsert: !existing,
        new: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    )
      .select("_id paymentId status")
      .lean()
      .exec();

    if (
      !result ||
      (
        status !== "failed" &&
        clean(result.paymentId) !== paymentId
      ) ||
      statusOf(result.status) !== status
    ) {
      throw new Error("PAYMENT_LEDGER_STATE_NOT_CONFIRMED");
    }
  } catch (error) {
    const duplicateKey =
      error &&
      typeof error === "object" &&
      "code" in error &&
      Number((error as { code?: unknown }).code) === 11000;

    if (duplicateKey) {
      const latest = await Payment.findOne({ orderId })
        .select("studentId paymentId status")
        .lean()
        .exec();

      if (
        latest &&
        clean(latest.studentId) === details.studentId &&
        clean(latest.paymentId) === paymentId &&
        statusOf(latest.status) === status
      ) {
        return;
      }
    }

    throw error;
  }
}

async function commitCapturedPayment(input: {
  student: StudentRecord;
  orderId: string;
  paymentId: string;
  planCode: PlanCode;
}): Promise<{
  committed: boolean;
  duplicate: boolean;
  manualReconciliation: boolean;
}> {
  const { student, orderId, paymentId, planCode } = input;
  const studentObjectId = String(student._id ?? "");

  if (!mongoose.isValidObjectId(studentObjectId)) {
    return {
      committed: false,
      duplicate: false,
      manualReconciliation: true,
    };
  }

  const currentOrderId = clean(student.razorpayOrderId, 100);
  const currentPaymentId = clean(student.razorpayPaymentId, 100);
  const currentStatus = statusOf(student.paymentStatus);

  if (
    currentStatus === "paid" &&
    currentOrderId === orderId &&
    currentPaymentId === paymentId
  ) {
    return {
      committed: true,
      duplicate: true,
      manualReconciliation: false,
    };
  }

  if (
    currentStatus === "paid" &&
    currentPaymentId &&
    currentPaymentId !== paymentId
  ) {
    return {
      committed: false,
      duplicate: false,
      manualReconciliation: true,
    };
  }

  if (currentOrderId && currentOrderId !== orderId) {
    return {
      committed: false,
      duplicate: false,
      manualReconciliation: true,
    };
  }

  const committed = await recordVerifiedPayment({
    studentId: studentObjectId,
    razorpayOrderId: orderId,
    razorpayPaymentId: paymentId,
    amount: PAYMENT_PLANS[planCode].amount,
    currency: INR,
  });

  if (committed.success) {
    return {
      committed: true,
      duplicate: false,
      manualReconciliation: false,
    };
  }

  if (committed.code === "PAYMENT_ALREADY_VERIFIED") {
    const latest = await StudentModel.findById(studentObjectId)
      .select("paymentStatus razorpayOrderId razorpayPaymentId")
      .lean()
      .exec();

    const samePayment =
      statusOf(latest?.paymentStatus) === "paid" &&
      clean(latest?.razorpayOrderId) === orderId &&
      clean(latest?.razorpayPaymentId) === paymentId;

    if (samePayment) {
      return {
        committed: true,
        duplicate: true,
        manualReconciliation: false,
      };
    }
  }

  if (
    committed.code !== "INTERNSHIP_SELECTION_WINDOW_EXPIRED"
  ) {
    return {
      committed: false,
      duplicate: false,
      manualReconciliation: true,
    };
  }

  const now = new Date();

  const reconciliation = await StudentModel.updateOne(
    {
      _id: new mongoose.Types.ObjectId(studentObjectId),
      razorpayOrderId: orderId,
      paymentStatus: { $in: ["pending", "failed", "paid"] },
      $or: [
        { razorpayPaymentId: "" },
        { razorpayPaymentId: paymentId },
        { razorpayPaymentId: { $exists: false } },
        { razorpayPaymentId: null },
      ],
    },
    {
      $set: {
        paymentStatus: "paid",
        razorpayPaymentId: paymentId,
        paymentCompletedAt: now,
        paymentVerifiedAt: now,
        paymentVerificationSource: "razorpay_webhook",
        internshipPlanCode: planCode,
        internshipPlan: PAYMENT_PLANS[planCode].duration,
        internshipDurationMonths:
          planCode === "ONE_MONTH" ? 1 : planCode === "THREE_MONTHS" ? 3 : 6,
        internshipDurationDays: PAYMENT_PLANS[planCode].durationDays,
        internshipStatus: "payment-completed",
        studentOpsApprovalStatus: "pending",
        studentOpsStatus: "pending-review",
        dashboardStatus: "locked",
        dashboardLoginEnabled: false,
        dashboardCredentialsGenerated: false,
        operationsSyncStatus: "pending",
        operationsSyncError:
          "Captured payment requires manual reconciliation because the internship selection window expired.",
      },
    },
  ).exec();

  if (reconciliation.matchedCount === 1) {
    return {
      committed: true,
      duplicate: false,
      manualReconciliation: true,
    };
  }

  const latest = await StudentModel.findById(studentObjectId)
    .select("paymentStatus razorpayOrderId razorpayPaymentId")
    .lean()
    .exec();

  const alreadyCommitted =
    statusOf(latest?.paymentStatus) === "paid" &&
    clean(latest?.razorpayOrderId) === orderId &&
    clean(latest?.razorpayPaymentId) === paymentId;

  return {
    committed: alreadyCommitted,
    duplicate: alreadyCommitted,
    manualReconciliation: !alreadyCommitted,
  };
}

async function syncStudentOperationsRefund(
  student: StudentRecord,
): Promise<void> {
  const mainStudentId = String(student._id ?? "");
  const fullName = getStudentName(student);
  const email = getStudentEmail(student);

  if (
    !mainStudentId ||
    fullName.length < 2 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new Error("STUDENT_OPERATIONS_REFUND_DATA_INVALID");
  }

  const OperationsModel = await getStudentOperationsModel();

  await OperationsModel.updateOne(
    { mainStudentId },
    {
      $set: {
        mainStudentId,
        applicationId: textValue(student.applicationId, 120),
        studentId: textValue(student.studentId, 100),
        fullName,
        email,
        internshipTrack: textValue(student.internshipTrack, 150),
        internshipPlan: textValue(student.internshipPlan, 30),
        internshipDurationDays: Math.max(
          0,
          numberValue(student.internshipDurationDays) || 0,
        ),
        operationsApprovalStatus: "rejected",
        operationsReviewedAt: new Date(),
        operationsRejectionReason: "Payment fully refunded.",
        operationsStatus: "suspended",
        dashboardStatus: "locked",
        dashboardLoginEnabled: false,
      },
      $setOnInsert: {
        createdAt: new Date(),
      },
    },
    {
      upsert: true,
      runValidators: true,
      setDefaultsOnInsert: true,
    },
  ).exec();
}

async function fetchProcessedRefundTotal(
  paymentId: string,
): Promise<number> {
  const result = await razorpayGet<{
    items?: RazorpayRefund[];
    count?: number;
  }>(
    `/payments/${encodeURIComponent(paymentId)}/refunds?count=100`,
  );

  const items = Array.isArray(result.items) ? result.items : [];

  return items.reduce((total, refund) => {
    if (statusOf(refund.status) !== "processed") return total;

    const amount = numberValue(refund.amount);
    if (amount === null || !Number.isSafeInteger(amount) || amount < 0) {
      return total;
    }

    return total + amount;
  }, 0);
}

async function handleCapturedPayment(
  payload: WebhookPayload,
  event: string,
): Promise<NextResponse> {
  const payment = payload.payload?.payment?.entity;
  const order = payload.payload?.order?.entity;

  const paymentOrderId = clean(payment?.order_id, 100);
  const eventOrderId = clean(order?.id, 100);
  const orderId = paymentOrderId || eventOrderId;
  const paymentId = clean(payment?.id, 100);

  if (
    paymentOrderId &&
    eventOrderId &&
    paymentOrderId !== eventOrderId
  ) {
    return response({
      success: false,
      code: "EVENT_ORDER_ID_MISMATCH",
      message: "Payment and order entities refer to different orders.",
    }, 409);
  }

  if (
    !/^order_[A-Za-z0-9]+$/.test(orderId) ||
    !/^pay_[A-Za-z0-9]+$/.test(paymentId)
  ) {
    return response({
      success: false,
      code: "PAYMENT_IDENTIFIERS_INVALID",
      message: "Valid payment and order identifiers are required.",
    }, 400);
  }

  if (!payment) {
    return response({
      success: false,
      code: "PAYMENT_ENTITY_MISSING",
      message: "Razorpay payment entity is missing.",
    }, 400);
  }

  const lookup = await findStudentForOrder(orderId);

  if (!lookup) {
    console.error("[RAZORPAY WEBHOOK] Student order mapping unavailable.", {
      event,
      orderId,
      paymentId,
    });

    return response({
      success: false,
      handled: false,
      code: "STUDENT_ORDER_NOT_FOUND",
      message: "Student order mapping is unavailable. Webhook retry is required.",
    }, 500);
  }

  const student = lookup.student;
  const paymentStatus = statusOf(payment.status);
  const captured =
    payment.captured === true || paymentStatus === "captured";

  if (!captured) {
    return response({
      success: false,
      code: "PAYMENT_NOT_CAPTURED",
      message: "Razorpay has not confirmed this payment as captured.",
    }, 409);
  }

  const planCode =
    getStudentPlan(student) || normalizePlanCode(lookup.ledger?.planCode);

  if (!planCode) {
    return response({
      success: false,
      code: "STUDENT_PLAN_CODE_INVALID",
      message: "The selected plan is invalid. Payment requires manual reconciliation.",
    }, 409);
  }

  const plan = PAYMENT_PLANS[planCode];
  const expectedAmountPaise = plan.paise;
  const receivedAmountPaise = numberValue(payment.amount);
  const paymentCurrency = clean(payment.currency).toUpperCase();

  if (
    receivedAmountPaise === null ||
    !Number.isSafeInteger(receivedAmountPaise) ||
    receivedAmountPaise !== expectedAmountPaise
  ) {
    return response({
      success: false,
      code: "PAYMENT_AMOUNT_MISMATCH",
      message: "Captured payment amount does not match the selected plan.",
    }, 409);
  }

  if (paymentCurrency !== INR) {
    return response({
      success: false,
      code: "PAYMENT_CURRENCY_MISMATCH",
      message: "Captured payment currency does not match the selected plan.",
    }, 409);
  }

  const studentAmountPaise = rupeesToPaise(student.paymentAmount);

  if (studentAmountPaise !== expectedAmountPaise) {
    return response({
      success: false,
      code: "STUDENT_PAYMENT_AMOUNT_MISMATCH",
      message: "Stored student payment amount does not match the selected plan.",
    }, 409);
  }

  if (
    student.paymentCurrency &&
    clean(student.paymentCurrency).toUpperCase() !== INR
  ) {
    return response({
      success: false,
      code: "STUDENT_PAYMENT_CURRENCY_MISMATCH",
      message: "Stored student payment currency is invalid.",
    }, 409);
  }

  const orderNotes = asObject(order?.notes) ? order?.notes : null;
  const paymentNotes = asObject(payment.notes) ? payment.notes : null;
  const notes = paymentNotes || orderNotes;

  if (notes && !notesBelongToStudent(notes, student)) {
    return response({
      success: false,
      code: "PAYMENT_OWNERSHIP_MISMATCH",
      message: "Payment metadata does not match the student account.",
    }, 409);
  }

  const notesPlan = normalizePlanCode(
    paymentNotes?.planCode ?? orderNotes?.planCode,
  );

  if (notesPlan && notesPlan !== planCode) {
    return response({
      success: false,
      code: "RAZORPAY_PLAN_MISMATCH",
      message: "Razorpay payment metadata does not match the selected plan.",
    }, 409);
  }

  if (order) {
    const orderAmount = numberValue(order.amount);
    const orderCurrency = clean(order.currency).toUpperCase();

    if (
      orderAmount === null ||
      orderAmount !== expectedAmountPaise ||
      orderCurrency !== INR
    ) {
      return response({
        success: false,
        code: "RAZORPAY_ORDER_CONFIGURATION_MISMATCH",
        message: "Razorpay order amount or currency does not match the plan.",
      }, 409);
    }

    if (clean(order.id) !== orderId) {
      return response({
        success: false,
        code: "RAZORPAY_ORDER_ID_MISMATCH",
        message: "Razorpay order identifier mismatch.",
      }, 409);
    }
  }

  const attempt = makePaymentAttempt(payment);

  if (!attempt) {
    return response({
      success: false,
      code: "PAYMENT_ATTEMPT_INVALID",
      message: "Payment attempt data could not be validated.",
    }, 409);
  }

  const paymentIdConflict = await Payment.findOne({
    paymentId,
    orderId: { $ne: orderId },
  })
    .select("_id")
    .lean()
    .exec();

  if (paymentIdConflict) {
    return response({
      success: false,
      code: "PAYMENT_ID_ALREADY_LINKED",
      message: "This Razorpay payment is already linked to another order.",
    }, 409);
  }

  const currentStatus = statusOf(student.paymentStatus);
  const currentPaymentId = clean(student.razorpayPaymentId, 100);
  const currentOrderId = clean(student.razorpayOrderId, 100);

  if (
    currentStatus === "paid" &&
    currentPaymentId &&
    currentPaymentId !== paymentId
  ) {
    return response({
      success: false,
      code: "PAYMENT_ALREADY_COMPLETED",
      message: "A different payment is already recorded for this student.",
    }, 409);
  }

  if (
    currentOrderId &&
    currentOrderId !== orderId &&
    currentStatus !== "paid"
  ) {
    return response({
      success: false,
      code: "ORDER_REPLACED_REQUIRES_RECONCILIATION",
      message: "This captured payment belongs to an earlier order and requires manual reconciliation.",
    }, 500);
  }

  const commit = await commitCapturedPayment({
    student,
    orderId,
    paymentId,
    planCode,
  });

  if (!commit.committed) {
    console.error("[RAZORPAY WEBHOOK] Captured payment commit failed.", {
      studentId: textValue(student.studentId),
      orderId,
      paymentId,
    });

    return response({
      success: false,
      handled: false,
      code: "CAPTURED_PAYMENT_RECONCILIATION_REQUIRED",
      message: "Razorpay captured the payment, but the student record requires manual reconciliation.",
    }, 500);
  }

  await syncApplicationPayment(
    textValue(student.applicationId, 120),
    "paid",
    paymentId,
    planCode,
  );

  await syncPaymentLedger({
    student,
    orderId,
    payment,
    status: "success",
    planCode,
    manualReconciliation: commit.manualReconciliation,
    notes: commit.manualReconciliation
      ? "Razorpay captured payment. Main Admin reconciliation is required because the selection window expired or student payment state needs review."
      : "Verified through Razorpay webhook.",
  });

  return response({
    success: true,
    handled: true,
    duplicate: commit.duplicate,
    reconciliationRequired: commit.manualReconciliation,
    event,
    studentId: textValue(student.studentId),
    orderId,
    paymentId,
    paymentStatus: "paid",
    planCode,
    planName: plan.duration,
    durationDays: plan.durationDays,
    amount: plan.amount,
    currency: INR,
    internshipStatus: "payment-completed",
    studentOperationsStatus: "pending-review",
    studentOpsApprovalStatus: "pending",
    dashboardStatus: "locked",
    dashboardLoginEnabled: false,
  });
}

async function handleFailedPayment(
  payload: WebhookPayload,
): Promise<NextResponse> {
  const payment = payload.payload?.payment?.entity;
  const order = payload.payload?.order?.entity;

  const paymentOrderId = clean(payment?.order_id, 100);
  const eventOrderId = clean(order?.id, 100);
  const orderId = paymentOrderId || eventOrderId;
  const paymentId = clean(payment?.id, 100);

  if (!/^order_[A-Za-z0-9]+$/.test(orderId)) {
    return response({
      success: false,
      code: "ORDER_ID_INVALID",
      message: "Failed payment order ID is missing or invalid.",
    }, 400);
  }

  if (
    paymentOrderId &&
    eventOrderId &&
    paymentOrderId !== eventOrderId
  ) {
    return response({
      success: false,
      code: "PAYMENT_ORDER_MISMATCH",
      message: "Failed payment does not belong to the supplied order.",
    }, 409);
  }

  if (payment && statusOf(payment.status) !== "failed") {
    return response({
      success: false,
      code: "INVALID_FAILED_PAYMENT_STATUS",
      message: "Razorpay payment entity is not marked as failed.",
    }, 409);
  }

  const lookup = await findStudentForOrder(orderId);

  if (!lookup) {
    return response({
      success: false,
      handled: false,
      code: "STUDENT_ORDER_NOT_FOUND",
      message: "Student order mapping is unavailable. Webhook retry is required.",
    }, 500);
  }

  const student = lookup.student;
  const currentStatus = statusOf(student.paymentStatus);

  if (["paid", "refunded"].includes(currentStatus)) {
    return response({
      success: true,
      handled: true,
      ignored: true,
      paymentStatus: currentStatus,
      orderId,
      paymentId,
    });
  }

  const planCode =
    getStudentPlan(student) || normalizePlanCode(lookup.ledger?.planCode);

  if (!planCode) {
    return response({
      success: false,
      code: "STUDENT_PLAN_CODE_INVALID",
      message: "Failed payment cannot be reconciled because the selected plan is invalid.",
    }, 409);
  }

  const plan = PAYMENT_PLANS[planCode];

  if (payment) {
    const amount = numberValue(payment.amount);
    const currency = clean(payment.currency).toUpperCase();

    if (
      amount !== null &&
      amount > 0 &&
      amount !== plan.paise
    ) {
      return response({
        success: false,
        code: "FAILED_PAYMENT_AMOUNT_MISMATCH",
        message: "Failed payment amount does not match the selected plan.",
      }, 409);
    }

    if (currency && currency !== INR) {
      return response({
        success: false,
        code: "FAILED_PAYMENT_CURRENCY_MISMATCH",
        message: "Failed payment currency does not match the selected plan.",
      }, 409);
    }

    if (paymentId && !/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
      return response({
        success: false,
        code: "FAILED_PAYMENT_ID_INVALID",
        message: "Failed payment identifier is invalid.",
      }, 400);
    }
  }

  const updated = await StudentModel.updateOne(
    {
      _id: student._id,
      razorpayOrderId: orderId,
      paymentStatus: { $nin: ["paid", "refunded"] },
    },
    {
      $set: {
        paymentStatus: "failed",
        internshipStatus: "payment-pending",
        dashboardStatus: "locked",
        dashboardLoginEnabled: false,
      },
    },
  ).exec();

  if (updated.matchedCount === 0) {
    const latest = await StudentModel.findById(student._id)
      .select("paymentStatus razorpayOrderId razorpayPaymentId")
      .lean()
      .exec();

    const latestStatus = statusOf(latest?.paymentStatus);

    if (["paid", "refunded"].includes(latestStatus)) {
      return response({
        success: true,
        handled: true,
        ignored: true,
        paymentStatus: latestStatus,
      });
    }

    if (clean(latest?.razorpayOrderId) !== orderId) {
      return response({
        success: true,
        handled: true,
        ignored: true,
        code: "STALE_PAYMENT_FAILURE",
      });
    }

    return response({
      success: false,
      code: "FAILED_PAYMENT_UPDATE_FAILED",
      message: "Unable to update failed payment status.",
    }, 500);
  }

  if (payment && paymentId) {
    await syncPaymentLedger({
      student,
      orderId,
      payment,
      status: "failed",
      planCode,
      notes: `Razorpay payment failed. ${clean(payment.error_description, 300)}`,
    });
  }

  await syncApplicationPayment(
    textValue(student.applicationId, 120),
    "failed",
    paymentId || undefined,
    planCode,
  );

  return response({
    success: true,
    handled: true,
    event: "payment.failed",
    orderId,
    paymentId,
    paymentStatus: "failed",
    retryAllowed: true,
    dashboardStatus: "locked",
  });
}

async function handleRefund(
  payload: WebhookPayload,
  event: string,
): Promise<NextResponse> {
  const refund = payload.payload?.refund?.entity;
  const paymentId = clean(refund?.payment_id, 100);
  const refundId = clean(refund?.id, 100);
  const refundStatus = statusOf(refund?.status);

  if (
    !/^pay_[A-Za-z0-9]+$/.test(paymentId) ||
    !/^rfnd_[A-Za-z0-9]+$/.test(refundId)
  ) {
    return response({
      success: false,
      code: "REFUND_IDENTIFIERS_INVALID",
      message: "Valid refund and payment identifiers are required.",
    }, 400);
  }

  const ledger = (await Payment.findOne({ paymentId })
    .select("orderId studentId applicationId amount currency planCode status")
    .lean()
    .exec()) as PaymentLedger | null;

  const studentDocument = await StudentModel.findOne({
    razorpayPaymentId: paymentId,
  }).exec();

  let student: StudentRecord | null = studentDocument
    ? getStudentRecord(studentDocument)
    : null;

  if (!student && ledger?.orderId) {
    const lookup = await findStudentForOrder(clean(ledger.orderId, 100));
    student = lookup?.student || null;
  }

  if (!student || !ledger) {
    return response({
      success: false,
      handled: false,
      code: "REFUND_PAYMENT_MAPPING_NOT_FOUND",
      message: "Refund payment mapping is unavailable. Webhook retry is required.",
    }, 500);
  }

  const originalAmountPaise = rupeesToPaise(ledger.amount);

  if (originalAmountPaise < 100) {
    return response({
      success: false,
      code: "INVALID_ORIGINAL_PAYMENT_AMOUNT",
      message: "Original payment amount could not be validated.",
    }, 409);
  }

  if (event !== "refund.processed" || refundStatus !== "processed") {
    return response({
      success: true,
      handled: true,
      event,
      paymentId,
      refundId,
      refundStatus,
      paymentStatus: statusOf(student.paymentStatus),
    });
  }

  const refundAmount = numberValue(refund?.amount);

  if (
    refundAmount === null ||
    !Number.isSafeInteger(refundAmount) ||
    refundAmount <= 0
  ) {
    return response({
      success: false,
      code: "INVALID_REFUND_AMOUNT",
      message: "Processed refund amount is invalid.",
    }, 409);
  }

  let totalRefundedPaise: number;

  try {
    totalRefundedPaise = await fetchProcessedRefundTotal(paymentId);
  } catch (error) {
    console.error("[RAZORPAY WEBHOOK] Refund reconciliation lookup failed.", {
      paymentId,
      refundId,
      error: error instanceof Error ? error.message : "UnknownError",
    });

    return response({
      success: false,
      code: "REFUND_RECONCILIATION_UNAVAILABLE",
      message: "Refund status could not be reconciled. Webhook retry is required.",
    }, 500);
  }

  if (
    totalRefundedPaise <= 0 ||
    totalRefundedPaise > originalAmountPaise
  ) {
    return response({
      success: false,
      code: "INVALID_REFUND_TOTAL",
      message: "Processed refund total does not match the original payment.",
    }, 409);
  }

  const fullyRefunded = totalRefundedPaise >= originalAmountPaise;
  const orderId = clean(ledger.orderId, 100);
  const refundNote = fullyRefunded
    ? `Full refund processed (${refundId}).`
    : `Partial refund processed. Total refunded INR ${(totalRefundedPaise / 100).toFixed(2)} (${refundId}).`;

  if (!fullyRefunded) {
    await Payment.updateOne(
      {
        orderId,
        paymentId,
        status: { $in: ["success", "refunded"] },
      },
      {
        $set: {
          totalRefundedAmountInPaise: totalRefundedPaise,
          totalRefundedAmount: totalRefundedPaise / 100,
          refundId,
          refundStatus,
          refundedAt: new Date(),
          notes: refundNote,
        },
      },
    ).exec();

    return response({
      success: true,
      handled: true,
      partialRefund: true,
      event,
      paymentId,
      refundId,
      refundedAmount: totalRefundedPaise / 100,
      paymentStatus: statusOf(student.paymentStatus) || "paid",
    });
  }

  const currentPaymentStatus = statusOf(student.paymentStatus);

  if (currentPaymentStatus !== "refunded") {
    const updated = await StudentModel.updateOne(
      {
        _id: student._id,
        razorpayPaymentId: paymentId,
        paymentStatus: { $in: ["paid", "refunded"] },
      },
      {
        $set: {
          paymentStatus: "refunded",
          internshipStatus: "rejected",
          studentOpsApprovalStatus: "rejected",
          studentOpsStatus: "suspended",
          dashboardStatus: "locked",
          dashboardLoginEnabled: false,
          dashboardActivatedAt: null,
          dashboardCredentialsGenerated: false,
          studentOpsRejectionReason: "Payment fully refunded.",
        },
      },
    ).exec();

    if (updated.matchedCount === 0) {
      const latest = await StudentModel.findById(student._id)
        .select("paymentStatus razorpayPaymentId")
        .lean()
        .exec();

      if (
        statusOf(latest?.paymentStatus) !== "refunded" ||
        clean(latest?.razorpayPaymentId) !== paymentId
      ) {
        return response({
          success: false,
          code: "FULL_REFUND_STUDENT_UPDATE_FAILED",
          message: "Unable to update the student after full refund.",
        }, 500);
      }
    }
  }

  await syncApplicationPayment(
    textValue(student.applicationId, 120),
    "refunded",
    paymentId,
    getStudentPlan(student) || undefined,
  );

  const ledgerUpdate = await Payment.updateOne(
    {
      orderId,
      paymentId,
      status: { $in: ["success", "refunded"] },
    },
    {
      $set: {
        status: "refunded",
        gatewayPaymentStatus: "refunded",
        totalRefundedAmountInPaise: totalRefundedPaise,
        totalRefundedAmount: totalRefundedPaise / 100,
        refundId,
        refundStatus,
        refundedAt: new Date(),
        notes: refundNote,
      },
    },
  ).exec();

  if (ledgerUpdate.matchedCount === 0) {
    const latestLedger = await Payment.findOne({
      orderId,
      paymentId,
    })
      .select("status")
      .lean()
      .exec();

    if (statusOf(latestLedger?.status) !== "refunded") {
      return response({
        success: false,
        code: "REFUND_LEDGER_UPDATE_FAILED",
        message: "Refund was applied to the student but payment ledger synchronization failed.",
      }, 500);
    }
  }

  try {
    await syncStudentOperationsRefund({
      ...student,
      paymentStatus: "refunded",
      studentOpsApprovalStatus: "rejected",
      studentOpsStatus: "suspended",
      dashboardStatus: "locked",
      dashboardLoginEnabled: false,
    });
  } catch (error) {
    console.error("[RAZORPAY WEBHOOK] Student Operations refund sync failed.", {
      studentId: textValue(student.studentId),
      paymentId,
      error: error instanceof Error ? error.message : "UnknownError",
    });

    return response({
      success: false,
      code: "STUDENT_OPERATIONS_REFUND_SYNC_FAILED",
      message: "Refund was recorded, but Student Operations synchronization requires retry.",
    }, 500);
  }

  return response({
    success: true,
    handled: true,
    event,
    paymentId,
    refundId,
    paymentStatus: "refunded",
    refundedAmount: totalRefundedPaise / 100,
    studentOperationsStatus: "suspended",
    dashboardStatus: "locked",
    dashboardLoginEnabled: false,
  });
}

export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  try {
    const contentType = clean(
      request.headers.get("content-type"),
      100,
    ).toLowerCase();

    if (
      contentType &&
      !contentType.includes("application/json")
    ) {
      return response({
        success: false,
        code: "INVALID_WEBHOOK_CONTENT_TYPE",
        message: "Webhook content type must be application/json.",
      }, 415);
    }

    const contentLengthHeader = request.headers.get("content-length");

    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);

      if (
        Number.isFinite(contentLength) &&
        contentLength > MAX_BODY_BYTES
      ) {
        return response({
          success: false,
          code: "WEBHOOK_PAYLOAD_TOO_LARGE",
          message: "Webhook payload is too large.",
        }, 413);
      }
    }

    const receivedSignature = clean(
      request.headers.get("x-razorpay-signature"),
      256,
    );

    if (!receivedSignature) {
      return response({
        success: false,
        code: "WEBHOOK_SIGNATURE_MISSING",
        message: "Razorpay webhook signature is required.",
      }, 401);
    }

    const webhookSecret = clean(
      process.env.RAZORPAY_WEBHOOK_SECRET,
      500,
    );

    if (!webhookSecret) {
      console.error("[RAZORPAY WEBHOOK] Webhook secret is not configured.");

      return response({
        success: false,
        code: "WEBHOOK_NOT_CONFIGURED",
        message: "Payment webhook is not configured.",
      }, 503);
    }

    const bodyResult = await readBoundedBody(request);

    if (!bodyResult.success) {
      return response({
        success: false,
        code: "WEBHOOK_PAYLOAD_TOO_LARGE",
        message: "Webhook payload is too large.",
      }, 413);
    }

    const rawBody = bodyResult.rawBody;

    if (!rawBody) {
      return response({
        success: false,
        code: "WEBHOOK_BODY_EMPTY",
        message: "Webhook body is empty.",
      }, 400);
    }

    if (!verifySignature(rawBody, receivedSignature, webhookSecret)) {
      console.warn("[RAZORPAY WEBHOOK] Invalid signature rejected.");

      return response({
        success: false,
        code: "INVALID_WEBHOOK_SIGNATURE",
        message: "Invalid Razorpay webhook signature.",
      }, 401);
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return response({
        success: false,
        code: "INVALID_WEBHOOK_JSON",
        message: "Invalid webhook JSON.",
      }, 400);
    }

    if (!asObject(parsed)) {
      return response({
        success: false,
        code: "INVALID_WEBHOOK_PAYLOAD",
        message: "Invalid webhook payload.",
      }, 400);
    }

    const payload = parsed as WebhookPayload;
    const event = clean(payload.event, 100).toLowerCase();

    if (!event) {
      return response({
        success: false,
        code: "WEBHOOK_EVENT_MISSING",
        message: "Webhook event is missing.",
      }, 400);
    }

    await connectDB();

    if (event === "payment.captured" || event === "order.paid") {
      return await handleCapturedPayment(payload, event);
    }

    if (event === "payment.failed") {
      return await handleFailedPayment(payload);
    }

    if (
      event === "refund.created" ||
      event === "refund.processed" ||
      event === "refund.failed"
    ) {
      return await handleRefund(payload, event);
    }

    return response({
      success: true,
      handled: false,
      event,
    });
  } catch (error) {
    console.error("[RAZORPAY WEBHOOK] Processing failed.", {
      name: error instanceof Error ? error.name : "UnknownError",
      message: error instanceof Error ? error.message : "UnknownError",
    });

    return response({
      success: false,
      code: "WEBHOOK_INTERNAL_ERROR",
      message: "Unable to process Razorpay webhook. Retry later.",
    }, 500);
  }
}

export async function GET(): Promise<NextResponse> {
  return response({
    success: false,
    code: "METHOD_NOT_ALLOWED",
    message: "GET is not supported.",
  }, 405);
}

export async function PUT(): Promise<NextResponse> {
  return response({
    success: false,
    code: "METHOD_NOT_ALLOWED",
    message: "PUT is not supported.",
  }, 405);
}

export async function PATCH(): Promise<NextResponse> {
  return response({
    success: false,
    code: "METHOD_NOT_ALLOWED",
    message: "PATCH is not supported.",
  }, 405);
}

export async function DELETE(): Promise<NextResponse> {
  return response({
    success: false,
    code: "METHOD_NOT_ALLOWED",
    message: "DELETE is not supported.",
  }, 405);
}

export async function HEAD(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 405,
    headers: {
      Allow: "POST, OPTIONS",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "POST, OPTIONS",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}