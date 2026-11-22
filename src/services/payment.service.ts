import "server-only";

import crypto from "node:crypto";
import mongoose from "mongoose";

import StudentModel from "@/models/Student";
import Payment from "@/models/Payment";
import connectDB from "@/lib/db";

import {
  markPaymentPending,
  recordVerifiedPayment,
} from "@/services/student.service";

import { sendPaymentReceiptEmail } from "@/lib/email";

export type InternshipPlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";

export type LegacyInternshipPlanCode =
  | "1 month"
  | "3 months"
  | "6 months"
  | "1_MONTH"
  | "3_MONTHS"
  | "6_MONTHS";

export type InternshipPlanInput =
  | InternshipPlanCode
  | LegacyInternshipPlanCode;

export interface PaymentPlan {
  code: InternshipPlanCode;
  name: string;
  durationMonths: number;
  durationDays: number;
  amount: number;
  amountInPaise: number;
  currency: "INR";
}

export interface CreatePaymentOrderInput {
  studentId: string;
  plan: InternshipPlanInput;
  track?: string;
}

export interface VerifyPaymentInput {
  studentId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export interface PaymentSuccess<T = unknown> {
  success: true;
  message: string;
  code: string;
  data: T;
}

export interface PaymentFailure {
  success: false;
  message: string;
  code: string;
  status: number;
}

export type PaymentResult<T = unknown> =
  | PaymentSuccess<T>
  | PaymentFailure;

interface RazorpayOrder {
  id?: unknown;
  amount?: unknown;
  amount_paid?: unknown;
  amount_due?: unknown;
  currency?: unknown;
  receipt?: unknown;
  status?: unknown;
  notes?: unknown;
}

interface RazorpayPayment {
  id?: unknown;
  order_id?: unknown;
  amount?: unknown;
  currency?: unknown;
  status?: unknown;
  captured?: unknown;
  method?: unknown;
  created_at?: unknown;
  captured_at?: unknown;
  error_code?: unknown;
  error_description?: unknown;
  error_source?: unknown;
}

interface ReceiptResult {
  sent: boolean;
  configured: boolean;
  messageId?: string;
  errorCode?: string;
}

interface PaymentAttemptRecord {
  paymentId: string;
  status:
    | "authorized"
    | "captured"
    | "failed"
    | "pending"
    | "unknown"
    | "refunded";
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
}

interface StudentRecord {
  _id: unknown;
  studentId?: unknown;
  applicationId?: unknown;
  fullName?: unknown;
  email?: unknown;
  emailVerified?: unknown;
  applicationStatus?: unknown;
  assessmentStatus?: unknown;
  internshipApplicationAllowed?: unknown;
  internshipTrack?: unknown;
  selectedInternship?: unknown;
  internshipId?: unknown;
  internshipPlan?: unknown;
  internshipPlanCode?: unknown;
  internshipDurationDays?: unknown;
  internshipStatus?: unknown;
  paymentStatus?: unknown;
  paymentAmount?: unknown;
  paymentCurrency?: unknown;
  razorpayOrderId?: unknown;
  razorpayPaymentId?: unknown;
  paymentAttemptGroupId?: unknown;
  paymentVerifiedAt?: unknown;
  paymentCompletedAt?: unknown;
  paymentVerificationSource?: unknown;
  receiptEmailSent?: unknown;
  receiptEmailSentAt?: unknown;
  selectionWindowOpen?: unknown;
  selectionWindowEndsAt?: unknown;
  internshipSelectionDeadlineAt?: unknown;
  internshipSelectionWindowExpired?: unknown;
  dashboardStatus?: unknown;
  dashboardLoginEnabled?: unknown;
  dashboardCredentialsGenerated?: unknown;
  studentOpsStatus?: unknown;
  studentOpsApprovalStatus?: unknown;
  [key: string]: unknown;
}

interface PaymentLedgerRecord {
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
  paymentAttempts?: PaymentAttemptRecord[];
}

class PaymentServiceError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = "PaymentServiceError";
    this.code = code;
    this.status = status;
  }
}

export const PAYMENT_PLANS: Record<
  InternshipPlanCode,
  PaymentPlan
> = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    name: "1 Month",
    durationMonths: 1,
    durationDays: 30,
    amount: 499,
    amountInPaise: 49900,
    currency: "INR",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationMonths: 3,
    durationDays: 90,
    amount: 999,
    amountInPaise: 99900,
    currency: "INR",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationMonths: 6,
    durationDays: 180,
    amount: 1699,
    amountInPaise: 169900,
    currency: "INR",
  },
};

const RAZORPAY_API = "https://api.razorpay.com/v1";
const REQUEST_TIMEOUT = 15000;
const MAX_STUDENT_ID_LENGTH = 100;
const MAX_TEXT_LENGTH = 200;
const MAX_PAYMENT_ATTEMPTS = 100;
const INR = "INR";

function cleanString(value: unknown, max = MAX_TEXT_LENGTH): string {
  return typeof value === "string"
    ? value.replace(/\u0000/g, "").trim().slice(0, max)
    : "";
}

function toNumber(value: unknown): number {
  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }

  if (
    typeof value === "string" &&
    value.trim()
  ) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  return NaN;
}

function normalizeStudentId(value: unknown): string {
  return cleanString(value, MAX_STUDENT_ID_LENGTH);
}

function objectIdString(value: unknown): string {
  if (
    value &&
    typeof value === "object" &&
    "toString" in value
  ) {
    return String(value);
  }

  return cleanString(value);
}

function getRazorpayConfig(): {
  keyId: string;
  keySecret: string;
} {
  const keyId =
    cleanString(process.env.RAZORPAY_KEY_ID, 200) ||
    cleanString(process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID, 200);

  const keySecret = cleanString(
    process.env.RAZORPAY_KEY_SECRET,
    500,
  );

  if (!keyId || !keySecret) {
    throw new PaymentServiceError(
      "RAZORPAY_CONFIGURATION_MISSING",
      "Razorpay server configuration is missing.",
      500,
    );
  }

  return { keyId, keySecret };
}

export function normalizeInternshipPlanCode(
  value: unknown,
): InternshipPlanCode | null {
  if (typeof value !== "string") return null;

  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if (
    ["ONE_MONTH", "1_MONTH", "1M"].includes(normalized)
  ) {
    return "ONE_MONTH";
  }

  if (
    ["THREE_MONTHS", "3_MONTHS", "3M"].includes(normalized)
  ) {
    return "THREE_MONTHS";
  }

  if (
    ["SIX_MONTHS", "6_MONTHS", "6M"].includes(normalized)
  ) {
    return "SIX_MONTHS";
  }

  return null;
}

function getPlan(value: unknown): PaymentPlan {
  const code = normalizeInternshipPlanCode(value);

  if (!code) {
    throw new PaymentServiceError(
      "INVALID_INTERNSHIP_PLAN",
      "Invalid internship plan.",
      400,
    );
  }

  return PAYMENT_PLANS[code];
}

export function getPaymentPlan(
  value: unknown,
): PaymentPlan | null {
  const code = normalizeInternshipPlanCode(value);
  return code ? PAYMENT_PLANS[code] : null;
}

function errorResult(error: unknown): PaymentFailure {
  if (error instanceof PaymentServiceError) {
    return {
      success: false,
      message: error.message,
      code: error.code,
      status: error.status,
    };
  }

  console.error("[PaymentService] Unexpected error:", {
    name: error instanceof Error ? error.name : "UnknownError",
    message: error instanceof Error ? error.message : "Unknown error",
  });

  return {
    success: false,
    message: "Unable to process the payment right now. Please try again.",
    code: "PAYMENT_SERVICE_INTERNAL_ERROR",
    status: 500,
  };
}

async function razorpayRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: unknown;
  } = {},
): Promise<T> {
  const config = getRazorpayConfig();
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT,
  );

  try {
    const token = Buffer.from(
      `${config.keyId}:${config.keySecret}`,
      "utf8",
    ).toString("base64");

    const response = await fetch(`${RAZORPAY_API}${path}`, {
      method: options.method || "GET",
      headers: {
        Authorization: `Basic ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body:
        options.body === undefined
          ? undefined
          : JSON.stringify(options.body),
      cache: "no-store",
      signal: controller.signal,
    });

    const payload: unknown = await response
      .json()
      .catch(() => null);

    if (!response.ok) {
      let message = `Razorpay returned HTTP ${response.status}.`;

      if (
        payload &&
        typeof payload === "object" &&
        "error" in payload
      ) {
        const gatewayError = payload.error;

        if (
          gatewayError &&
          typeof gatewayError === "object" &&
          "description" in gatewayError
        ) {
          message =
            cleanString(gatewayError.description, 500) ||
            message;
        }
      }

      throw new PaymentServiceError(
        "RAZORPAY_API_ERROR",
        message,
        response.status >= 500 ? 502 : response.status,
      );
    }

    if (!payload || typeof payload !== "object") {
      throw new PaymentServiceError(
        "RAZORPAY_INVALID_RESPONSE",
        "Razorpay returned an invalid response.",
        502,
      );
    }

    return payload as T;
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      throw error;
    }

    if (
      error instanceof Error &&
      error.name === "AbortError"
    ) {
      throw new PaymentServiceError(
        "RAZORPAY_TIMEOUT",
        "Razorpay request timed out. Please try again.",
        504,
      );
    }

    throw new PaymentServiceError(
      "RAZORPAY_NETWORK_ERROR",
      "Unable to connect to Razorpay.",
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}

function orderId(order: RazorpayOrder): string {
  return cleanString(order.id, 100);
}

function orderAmount(order: RazorpayOrder): number {
  return toNumber(order.amount);
}

function orderCurrency(order: RazorpayOrder): string {
  return cleanString(order.currency).toUpperCase();
}

function paymentId(payment: RazorpayPayment): string {
  return cleanString(payment.id, 100);
}

function paymentOrderId(payment: RazorpayPayment): string {
  return cleanString(payment.order_id, 100);
}

function paymentAmount(payment: RazorpayPayment): number {
  return toNumber(payment.amount);
}

function paymentCurrency(payment: RazorpayPayment): string {
  return cleanString(payment.currency).toUpperCase();
}

function createReceipt(
  studentId: string,
  plan: InternshipPlanCode,
): string {
  const student = studentId
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(-12)
    .toUpperCase();

  const planCode = plan
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 8)
    .toUpperCase();

  const random = crypto
    .randomBytes(5)
    .toString("hex")
    .toUpperCase();

  return `CNT-${student}-${planCode}-${random}`;
}

export function generatePaymentSignature(
  orderIdValue: string,
  paymentIdValue: string,
): string {
  if (
    !/^order_[A-Za-z0-9]+$/.test(orderIdValue) ||
    !/^pay_[A-Za-z0-9]+$/.test(paymentIdValue)
  ) {
    throw new PaymentServiceError(
      "RAZORPAY_IDENTIFIER_INVALID",
      "Razorpay order or payment ID is invalid.",
      400,
    );
  }

  const { keySecret } = getRazorpayConfig();

  return crypto
    .createHmac("sha256", keySecret)
    .update(`${orderIdValue}|${paymentIdValue}`, "utf8")
    .digest("hex");
}

function timingSafeEqual(
  expected: string,
  received: string,
): boolean {
  if (
    !/^[a-f0-9]{64}$/i.test(expected) ||
    !/^[a-f0-9]{64}$/i.test(received)
  ) {
    return false;
  }

  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(received, "hex");

  return (
    a.length === b.length &&
    crypto.timingSafeEqual(a, b)
  );
}

export function verifyPaymentSignature(
  orderIdValue: string,
  paymentIdValue: string,
  signature: string,
): boolean {
  if (
    !/^order_[A-Za-z0-9]+$/.test(orderIdValue) ||
    !/^pay_[A-Za-z0-9]+$/.test(paymentIdValue) ||
    !/^[a-f0-9]{64}$/i.test(signature)
  ) {
    return false;
  }

  try {
    const expected = generatePaymentSignature(
      orderIdValue,
      paymentIdValue,
    );

    return timingSafeEqual(expected, signature);
  } catch {
    return false;
  }
}

async function getStudent(
  studentId: string,
): Promise<StudentRecord | null> {
  await connectDB();

  return StudentModel.findOne({ studentId })
    .exec() as Promise<StudentRecord | null>;
}

function getStudentPlan(
  student: StudentRecord,
): InternshipPlanCode | null {
  return (
    normalizeInternshipPlanCode(student.internshipPlanCode) ||
    normalizeInternshipPlanCode(student.internshipPlan)
  );
}

function getStudentName(student: StudentRecord): string {
  return cleanString(student.fullName, 200) || "Student";
}

function getStudentEmail(student: StudentRecord): string {
  return cleanString(student.email, 254).toLowerCase();
}

function getStudentInternship(student: StudentRecord): string {
  return (
    cleanString(student.internshipTrack, 200) ||
    cleanString(student.selectedInternship, 200) ||
    "CyberNet Careers Internship"
  );
}

function getStudentPublicId(student: StudentRecord): string {
  return (
    cleanString(student.studentId, 100) ||
    objectIdString(student._id)
  );
}

function getSelectionDeadline(student: StudentRecord): number {
  const candidates = [
    student.internshipSelectionDeadlineAt,
    student.selectionWindowEndsAt,
  ];

  for (const value of candidates) {
    if (!value) continue;

    const timestamp =
      value instanceof Date
        ? value.getTime()
        : new Date(value as string | number).getTime();

    if (Number.isFinite(timestamp)) return timestamp;
  }

  return Number.NaN;
}

function assertSelectionWindowOpen(
  student: StudentRecord,
): void {
  const deadline = getSelectionDeadline(student);

  if (
    student.selectionWindowOpen === false ||
    student.internshipSelectionWindowExpired === true ||
    (Number.isFinite(deadline) && deadline <= Date.now())
  ) {
    throw new PaymentServiceError(
      "SELECTION_WINDOW_CLOSED",
      "The internship selection window is closed.",
      403,
    );
  }
}

function assertStudentEligibleForPayment(
  student: StudentRecord,
  plan: PaymentPlan,
): void {
  assertSelectionWindowOpen(student);

  if (student.emailVerified !== true) {
    throw new PaymentServiceError(
      "EMAIL_NOT_VERIFIED",
      "Email verification is required before payment.",
      403,
    );
  }

  if (cleanString(student.applicationStatus).toLowerCase() !== "approved") {
    throw new PaymentServiceError(
      "APPLICATION_NOT_APPROVED",
      "Application approval is required before payment.",
      403,
    );
  }

  if (cleanString(student.assessmentStatus).toLowerCase() !== "passed") {
    throw new PaymentServiceError(
      "ASSESSMENT_NOT_PASSED",
      "You must pass the assessment before payment.",
      403,
    );
  }

  if (student.internshipApplicationAllowed !== true) {
    throw new PaymentServiceError(
      "INTERNSHIP_NOT_AVAILABLE",
      "Internship selection is not currently available.",
      403,
    );
  }

  if (
    cleanString(student.internshipStatus).toLowerCase() !==
    "payment-pending"
  ) {
    throw new PaymentServiceError(
      "PAYMENT_NOT_ALLOWED",
      "Student is not currently ready for internship payment.",
      409,
    );
  }

  const selectedPlan = getStudentPlan(student);

  if (selectedPlan !== plan.code) {
    throw new PaymentServiceError(
      "PLAN_MISMATCH",
      "Selected internship plan does not match the student's selected plan.",
      409,
    );
  }

  if (toNumber(student.paymentAmount) !== plan.amount) {
    throw new PaymentServiceError(
      "PAYMENT_AMOUNT_MISMATCH",
      "Payment amount does not match the selected internship plan.",
      409,
    );
  }

  const currency = cleanString(student.paymentCurrency).toUpperCase();

  if (currency && currency !== plan.currency) {
    throw new PaymentServiceError(
      "PAYMENT_CURRENCY_MISMATCH",
      "Payment currency does not match the selected internship plan.",
      409,
    );
  }

  if (cleanString(student.paymentStatus).toLowerCase() === "paid") {
    throw new PaymentServiceError(
      "PAYMENT_ALREADY_COMPLETED",
      "This internship payment has already been completed.",
      409,
    );
  }

  if (cleanString(student.paymentStatus).toLowerCase() === "refunded") {
    throw new PaymentServiceError(
      "PAYMENT_ALREADY_REFUNDED",
      "This payment has been refunded. Contact support for assistance.",
      409,
    );
  }
}

function validateRazorpayOrder(
  order: RazorpayOrder,
  plan: PaymentPlan,
  expectedStudentId: string,
  expectedObjectId: string,
): void {
  if (!/^order_[A-Za-z0-9]+$/.test(orderId(order))) {
    throw new PaymentServiceError(
      "RAZORPAY_ORDER_ID_INVALID",
      "Razorpay returned an invalid order ID.",
      502,
    );
  }

  if (orderAmount(order) !== plan.amountInPaise) {
    throw new PaymentServiceError(
      "RAZORPAY_AMOUNT_MISMATCH",
      "Razorpay order amount verification failed.",
      502,
    );
  }

  if (orderCurrency(order) !== plan.currency) {
    throw new PaymentServiceError(
      "RAZORPAY_CURRENCY_MISMATCH",
      "Razorpay order currency verification failed.",
      502,
    );
  }

  const notes =
    order.notes &&
    typeof order.notes === "object"
      ? order.notes as Record<string, unknown>
      : {};

  const noteStudentId = cleanString(notes.studentId, 100);
  const noteObjectId = cleanString(notes.studentObjectId, 100);
  const notePlan = normalizeInternshipPlanCode(
    notes.internshipPlanCode || notes.internshipPlan,
  );

  if (noteStudentId && noteStudentId !== expectedStudentId) {
    throw new PaymentServiceError(
      "RAZORPAY_ORDER_STUDENT_MISMATCH",
      "Razorpay order does not belong to this student.",
      403,
    );
  }

  if (noteObjectId && noteObjectId !== expectedObjectId) {
    throw new PaymentServiceError(
      "RAZORPAY_ORDER_OWNER_MISMATCH",
      "Razorpay order ownership could not be verified.",
      403,
    );
  }

  if (notePlan && notePlan !== plan.code) {
    throw new PaymentServiceError(
      "RAZORPAY_ORDER_PLAN_MISMATCH",
      "Razorpay order does not match the selected internship plan.",
      409,
    );
  }
}

function makePaymentAttempt(
  payment: RazorpayPayment,
): PaymentAttemptRecord {
  const id = paymentId(payment);
  const amountInPaise = paymentAmount(payment);
  const currency = paymentCurrency(payment);
  const status = cleanString(payment.status).toLowerCase();

  if (
    !/^pay_[A-Za-z0-9]+$/.test(id) ||
    !Number.isSafeInteger(amountInPaise) ||
    amountInPaise <= 0 ||
    currency !== INR
  ) {
    throw new PaymentServiceError(
      "PAYMENT_ATTEMPT_INVALID",
      "Razorpay payment attempt data is invalid.",
      409,
    );
  }

  const now = new Date();
  const createdAtSeconds = toNumber(payment.created_at);
  const capturedAtSeconds = toNumber(payment.captured_at);
  const captured =
    payment.captured === true || status === "captured";

  let attemptStatus: PaymentAttemptRecord["status"] = "unknown";

  if (captured) {
    attemptStatus = "captured";
  } else if (status === "authorized") {
    attemptStatus = "authorized";
  } else if (status === "failed") {
    attemptStatus = "failed";
  } else if (status === "created" || status === "pending") {
    attemptStatus = "pending";
  } else if (status === "refunded") {
    attemptStatus = "refunded";
  }

  return {
    paymentId: id,
    status: attemptStatus,
    amount: amountInPaise / 100,
    amountInPaise,
    currency,
    method: cleanString(payment.method, 80),
    errorCode: cleanString(payment.error_code, 120),
    errorDescription: cleanString(payment.error_description, 500),
    errorSource: cleanString(payment.error_source, 100),
    createdAt:
      Number.isFinite(createdAtSeconds) && createdAtSeconds > 0
        ? new Date(createdAtSeconds * 1000)
        : now,
    authorizedAt: attemptStatus === "authorized" ? now : null,
    capturedAt:
      Number.isFinite(capturedAtSeconds) && capturedAtSeconds > 0
        ? new Date(capturedAtSeconds * 1000)
        : captured
          ? now
          : null,
    failedAt: attemptStatus === "failed" ? now : null,
    refundedAt: attemptStatus === "refunded" ? now : null,
    updatedAt: now,
  };
}

function mergePaymentAttempts(
  existing: unknown,
  incoming: PaymentAttemptRecord,
): PaymentAttemptRecord[] {
  const attempts = Array.isArray(existing)
    ? existing as PaymentAttemptRecord[]
    : [];

  const map = new Map<string, PaymentAttemptRecord>();

  for (const attempt of attempts) {
    const id = cleanString(attempt?.paymentId, 100);
    if (id) map.set(id, attempt);
  }

  const previous = map.get(incoming.paymentId);

  if (
    previous?.status === "captured" &&
    incoming.status !== "captured"
  ) {
    return Array.from(map.values()).slice(-MAX_PAYMENT_ATTEMPTS);
  }

  map.set(incoming.paymentId, {
    ...previous,
    ...incoming,
    authorizedAt:
      incoming.authorizedAt || previous?.authorizedAt || null,
    capturedAt:
      incoming.capturedAt || previous?.capturedAt || null,
    failedAt:
      incoming.failedAt || previous?.failedAt || null,
    refundedAt:
      incoming.refundedAt || previous?.refundedAt || null,
  });

  return Array.from(map.values()).slice(-MAX_PAYMENT_ATTEMPTS);
}

async function persistPendingPaymentLedger(input: {
  student: StudentRecord;
  plan: PaymentPlan;
  order: RazorpayOrder;
  receipt: string;
}): Promise<void> {
  const { student, plan, order } = input;
  const orderIdValue = orderId(order);
  const studentId = getStudentPublicId(student);

  if (
    !studentId ||
    !/^order_[A-Za-z0-9]+$/.test(orderIdValue)
  ) {
    throw new PaymentServiceError(
      "PAYMENT_LEDGER_DATA_INVALID",
      "Payment ledger information is incomplete.",
      500,
    );
  }

  const existing = await Payment.findOne({ orderId: orderIdValue })
    .select("studentId status paymentId")
    .lean()
    .exec() as PaymentLedgerRecord | null;

  if (
    existing &&
    cleanString(existing.studentId) !== studentId
  ) {
    throw new PaymentServiceError(
      "PAYMENT_ORDER_OWNERSHIP_CONFLICT",
      "This payment order is already linked to another student.",
      409,
    );
  }

  if (
    existing &&
    ["success", "refunded"].includes(
      cleanString(existing.status).toLowerCase(),
    )
  ) {
    throw new PaymentServiceError(
      "PAYMENT_ORDER_FINALIZED",
      "This payment order has already reached a final payment state.",
      409,
    );
  }

  const update = {
    studentName: getStudentName(student),
    studentId,
    applicationId: cleanString(student.applicationId, 120),
    email: getStudentEmail(student),
    internship: getStudentInternship(student),
    internshipId: cleanString(student.internshipId, 100),
    planCode: plan.code,
    planName: plan.name,
    planDurationDays: plan.durationDays,
    amount: plan.amount,
    currency: INR,
    status: "pending",
    method: "Razorpay",
    paymentId: "",
    orderId: orderIdValue,
    attemptGroupId: cleanString(student.paymentAttemptGroupId, 120),
    checkoutExpiresAt: null,
    expiredAt: null,
    verifiedAt: null,
    verificationSource: "",
    receiptEmailStatus: "not_required",
    notes: `Razorpay order created. Receipt: ${cleanString(input.receipt, 100)}`,
  };

  try {
    const result = await Payment.findOneAndUpdate(
      {
        orderId: orderIdValue,
        status: { $nin: ["success", "refunded"] },
      },
      {
        $set: update,
        $setOnInsert: {
          paymentAttempts: [],
          receiptEmailAttempts: 0,
          receiptEmailLastAttemptAt: null,
          receiptEmailSentAt: null,
          receiptEmailError: "",
          auditHistory: [],
          archivedAt: null,
          archivedBy: "",
          totalRefundedAmount: 0,
          totalRefundedAmountInPaise: 0,
        },
      },
      {
        upsert: true,
        new: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    )
      .select("_id studentId orderId status")
      .lean()
      .exec();

    if (
      !result ||
      cleanString(result.studentId) !== studentId ||
      cleanString(result.orderId) !== orderIdValue ||
      cleanString(result.status) !== "pending"
    ) {
      throw new PaymentServiceError(
        "PAYMENT_LEDGER_SAVE_FAILED",
        "Unable to confirm the payment ledger record.",
        503,
      );
    }
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      Number((error as { code?: unknown }).code) === 11000
    ) {
      const latest = await Payment.findOne({
        orderId: orderIdValue,
      })
        .select("studentId orderId status")
        .lean()
        .exec();

      if (
        latest &&
        cleanString(latest.studentId) === studentId &&
        cleanString(latest.orderId) === orderIdValue &&
        cleanString(latest.status) === "pending"
      ) {
        return;
      }
    }

    throw error;
  }
}

async function syncSuccessfulPaymentLedger(input: {
  student: StudentRecord;
  plan: PaymentPlan;
  orderId: string;
  payment: RazorpayPayment;
  source: "razorpay_checkout" | "razorpay_webhook";
}): Promise<void> {
  const { student, plan, orderId: orderIdValue, payment, source } = input;
  const attempt = makePaymentAttempt(payment);
  const id = paymentId(payment);
  const studentId = getStudentPublicId(student);

  if (
    !studentId ||
    attempt.status !== "captured" ||
    attempt.amountInPaise !== plan.amountInPaise
  ) {
    throw new PaymentServiceError(
      "PAYMENT_LEDGER_VERIFICATION_INVALID",
      "Verified payment details do not match the selected plan.",
      409,
    );
  }

  const existing = await Payment.findOne({ orderId: orderIdValue })
    .select(
      "studentId paymentId status paymentAttempts attemptGroupId",
    )
    .lean()
    .exec() as PaymentLedgerRecord | null;

  if (
    existing &&
    cleanString(existing.studentId) !== studentId
  ) {
    throw new PaymentServiceError(
      "PAYMENT_LEDGER_OWNERSHIP_MISMATCH",
      "Payment ledger ownership validation failed.",
      409,
    );
  }

  const currentStatus = cleanString(existing?.status).toLowerCase();

  if (currentStatus === "refunded") {
    throw new PaymentServiceError(
      "PAYMENT_ALREADY_REFUNDED",
      "This payment has already been refunded.",
      409,
    );
  }

  if (
    currentStatus === "success" &&
    cleanString(existing?.paymentId) !== id
  ) {
    throw new PaymentServiceError(
      "PAYMENT_LEDGER_FINAL_STATE_CONFLICT",
      "A different payment is already linked to this order.",
      409,
    );
  }

  const duplicatePayment = await Payment.findOne({
    paymentId: id,
    orderId: { $ne: orderIdValue },
  })
    .select("_id")
    .lean()
    .exec();

  if (duplicatePayment) {
    throw new PaymentServiceError(
      "PAYMENT_ID_ALREADY_LINKED",
      "This Razorpay payment is already linked to another order.",
      409,
    );
  }

  const paymentAttempts = mergePaymentAttempts(
    existing?.paymentAttempts,
    attempt,
  );

  const now = new Date();

  const update = {
    studentName: getStudentName(student),
    studentId,
    applicationId: cleanString(student.applicationId, 120),
    email: getStudentEmail(student),
    internship: getStudentInternship(student),
    internshipId: cleanString(student.internshipId, 100),
    planCode: plan.code,
    planName: plan.name,
    planDurationDays: plan.durationDays,
    amount: plan.amount,
    currency: INR,
    status: "success",
    method: attempt.method || "Razorpay",
    paymentId: id,
    orderId: orderIdValue,
    attemptGroupId:
      cleanString(student.paymentAttemptGroupId, 120) ||
      cleanString(existing?.attemptGroupId, 120),
    paymentAttempts,
    checkoutExpiresAt: null,
    expiredAt: null,
    verifiedAt: now,
    verificationSource: source,
    gatewayOrderStatus: "paid",
    gatewayPaymentStatus: "captured",
    receiptEmailStatus: "pending",
  };

  try {
    const result = await Payment.findOneAndUpdate(
      {
        orderId: orderIdValue,
        status: { $ne: "refunded" },
        $or: [
          { paymentId: "" },
          { paymentId: id },
          { paymentId: { $exists: false } },
          { paymentId: null },
        ],
      },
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
          totalRefundedAmount: 0,
          totalRefundedAmountInPaise: 0,
        },
      },
      {
        upsert: true,
        new: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    )
      .select("studentId paymentId orderId status")
      .lean()
      .exec();

    if (
      !result ||
      cleanString(result.studentId) !== studentId ||
      cleanString(result.paymentId) !== id ||
      cleanString(result.orderId) !== orderIdValue ||
      cleanString(result.status) !== "success"
    ) {
      throw new PaymentServiceError(
        "PAYMENT_LEDGER_CONFIRMATION_FAILED",
        "The verified payment could not be confirmed in the payment ledger.",
        503,
      );
    }
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      Number((error as { code?: unknown }).code) === 11000
    ) {
      const latest = await Payment.findOne({
        orderId: orderIdValue,
      })
        .select("studentId paymentId status")
        .lean()
        .exec();

      if (
        latest &&
        cleanString(latest.studentId) === studentId &&
        cleanString(latest.paymentId) === id &&
        cleanString(latest.status) === "success"
      ) {
        return;
      }
    }

    throw error;
  }
}


async function persistFailedPaymentAttempt(input: {
  student: StudentRecord;
  plan: PaymentPlan;
  orderId: string;
  payment: RazorpayPayment;
}): Promise<void> {
  const { student, plan, orderId: orderIdValue, payment } = input;
  const attempt = makePaymentAttempt(payment);
  const studentId = getStudentPublicId(student);

  if (
    !studentId ||
    attempt.status !== "failed" ||
    attempt.amountInPaise !== plan.amountInPaise ||
    paymentOrderId(payment) !== orderIdValue
  ) {
    throw new PaymentServiceError(
      "FAILED_PAYMENT_ATTEMPT_INVALID",
      "Failed payment attempt details could not be validated.",
      409,
    );
  }

  const existing = await Payment.findOne({ orderId: orderIdValue })
    .select("studentId paymentAttempts status paymentId")
    .lean()
    .exec() as PaymentLedgerRecord | null;

  if (!existing || cleanString(existing.studentId) !== studentId) {
    throw new PaymentServiceError(
      "PAYMENT_LEDGER_NOT_FOUND",
      "The payment ledger record could not be matched to this student.",
      409,
    );
  }

  if (["success", "refunded"].includes(cleanString(existing.status).toLowerCase())) {
    return;
  }

  const paymentAttempts = mergePaymentAttempts(existing.paymentAttempts, attempt);

  await Payment.updateOne(
    {
      orderId: orderIdValue,
      studentId,
      status: { $nin: ["success", "refunded"] },
      paymentId: { $in: ["", null] },
    },
    {
      $set: {
        paymentAttempts,
        gatewayOrderStatus: "attempted",
        gatewayPaymentStatus: "failed",
      },
    },
    { runValidators: true },
  ).exec();
}

async function commitCapturedPayment(input: {
  student: StudentRecord;
  studentId: string;
  orderId: string;
  paymentId: string;
  plan: PaymentPlan;
  signature: string;
}): Promise<{
  duplicate: boolean;
  reconciliationRequired: boolean;
}> {
  const {
    student,
    studentId,
    orderId: orderIdValue,
    paymentId: paymentIdValue,
    plan,
    signature,
  } = input;

  const currentStatus = cleanString(student.paymentStatus).toLowerCase();
  const currentOrderId = cleanString(student.razorpayOrderId, 100);
  const currentPaymentId = cleanString(student.razorpayPaymentId, 100);

  if (
    currentStatus === "paid" &&
    currentOrderId === orderIdValue &&
    currentPaymentId === paymentIdValue
  ) {
    return {
      duplicate: true,
      reconciliationRequired: false,
    };
  }

  if (
    currentStatus === "paid" &&
    currentPaymentId &&
    currentPaymentId !== paymentIdValue
  ) {
    throw new PaymentServiceError(
      "ANOTHER_PAYMENT_ALREADY_COMMITTED",
      "A different payment has already been confirmed for this internship.",
      409,
    );
  }

  if (
    currentOrderId &&
    currentOrderId !== orderIdValue
  ) {
    throw new PaymentServiceError(
      "PAYMENT_ORDER_MISMATCH",
      "The payment order does not match the student's active payment order.",
      409,
    );
  }

  const committed = await recordVerifiedPayment({
    studentId,
    razorpayOrderId: orderIdValue,
    razorpayPaymentId: paymentIdValue,
    razorpaySignature: signature,
    amount: plan.amount,
    currency: plan.currency,
  });

  if (committed.success) {
    return {
      duplicate: false,
      reconciliationRequired: false,
    };
  }

  if (committed.code === "PAYMENT_ALREADY_VERIFIED") {
    const latest = await getStudent(studentId);

    if (
      latest &&
      cleanString(latest.paymentStatus).toLowerCase() === "paid" &&
      cleanString(latest.razorpayOrderId) === orderIdValue &&
      cleanString(latest.razorpayPaymentId) === paymentIdValue
    ) {
      return {
        duplicate: true,
        reconciliationRequired: false,
      };
    }
  }

  if (committed.code !== "INTERNSHIP_SELECTION_WINDOW_EXPIRED") {
    throw new PaymentServiceError(
      committed.code || "PAYMENT_COMMIT_FAILED",
      committed.message || "Verified payment could not be committed.",
      409,
    );
  }

  const studentObjectId = objectIdString(student._id);

  if (!mongoose.isValidObjectId(studentObjectId)) {
    throw new PaymentServiceError(
      "PAYMENT_RECONCILIATION_STUDENT_INVALID",
      "Student record requires manual payment reconciliation.",
      500,
    );
  }

  const now = new Date();

  const reconciliation = await StudentModel.updateOne(
    {
      _id: new mongoose.Types.ObjectId(studentObjectId),
      razorpayOrderId: orderIdValue,
      paymentStatus: { $in: ["pending", "failed", "paid"] },
      $or: [
        { razorpayPaymentId: "" },
        { razorpayPaymentId: paymentIdValue },
        { razorpayPaymentId: { $exists: false } },
        { razorpayPaymentId: null },
      ],
    },
    {
      $set: {
        paymentStatus: "paid",
        razorpayPaymentId: paymentIdValue,
        paymentCompletedAt: now,
        paymentVerifiedAt: now,
        paymentVerificationSource: "razorpay_checkout",
        internshipPlanCode: plan.code,
        internshipDurationDays: plan.durationDays,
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
      duplicate: false,
      reconciliationRequired: true,
    };
  }

  const latest = await StudentModel.findById(student._id)
    .select("paymentStatus razorpayOrderId razorpayPaymentId")
    .lean()
    .exec();

  const alreadyCommitted =
    cleanString(latest?.paymentStatus).toLowerCase() === "paid" &&
    cleanString(latest?.razorpayOrderId) === orderIdValue &&
    cleanString(latest?.razorpayPaymentId) === paymentIdValue;

  if (!alreadyCommitted) {
    throw new PaymentServiceError(
      "CAPTURED_PAYMENT_RECONCILIATION_REQUIRED",
      "Razorpay captured the payment, but the student record requires manual reconciliation.",
      500,
    );
  }

  return {
    duplicate: true,
    reconciliationRequired: true,
  };
}

export async function createPaymentOrder(
  input: CreatePaymentOrderInput,
): Promise<
  PaymentResult<{
    keyId: string;
    orderId: string;
    razorpayOrderId: string;
    studentId: string;
    plan: PaymentPlan;
    title: string;
    receipt: string;
    paymentStatus: string;
  }>
> {
  try {
    const studentId = normalizeStudentId(input?.studentId);

    if (!studentId) {
      throw new PaymentServiceError(
        "STUDENT_ID_REQUIRED",
        "Student ID is required.",
        400,
      );
    }

    const plan = getPlan(input.plan);
    const student = await getStudent(studentId);

    if (!student) {
      throw new PaymentServiceError(
        "STUDENT_NOT_FOUND",
        "Student account was not found.",
        404,
      );
    }

    assertStudentEligibleForPayment(student, plan);

    const config = getRazorpayConfig();
    const existingOrderId = cleanString(student.razorpayOrderId, 100);

    if (
      existingOrderId &&
      cleanString(student.paymentStatus).toLowerCase() === "pending"
    ) {
      if (!/^order_[A-Za-z0-9]+$/.test(existingOrderId)) {
        throw new PaymentServiceError(
          "EXISTING_ORDER_ID_INVALID",
          "The existing payment order is invalid and requires reconciliation.",
          409,
        );
      }

      let existingOrder: RazorpayOrder;

      try {
        existingOrder = await razorpayRequest<RazorpayOrder>(
          `/orders/${encodeURIComponent(existingOrderId)}`,
        );
      } catch {
        throw new PaymentServiceError(
          "EXISTING_ORDER_CHECK_FAILED",
          "Unable to verify the existing payment order. Please try again shortly.",
          503,
        );
      }

      validateRazorpayOrder(
        existingOrder,
        plan,
        studentId,
        objectIdString(student._id),
      );

      const existingStatus = cleanString(
        existingOrder.status,
      ).toLowerCase();

      if (
        existingStatus === "created" ||
        existingStatus === "attempted"
      ) {
        const receipt = cleanString(existingOrder.receipt, 100);

        await persistPendingPaymentLedger({
          student,
          plan,
          order: existingOrder,
          receipt,
        });

        return {
          success: true,
          message: "Existing payment order is ready for checkout.",
          code: "PAYMENT_ORDER_REUSED",
          data: {
            keyId: config.keyId,
            orderId: existingOrderId,
            razorpayOrderId: existingOrderId,
            studentId,
            plan,
            title:
              cleanString(input.track, 200) ||
              getStudentInternship(student),
            receipt,
            paymentStatus: "pending",
          },
        };
      }

      if (existingStatus === "paid") {
        throw new PaymentServiceError(
          "EXISTING_ORDER_REQUIRES_RECONCILIATION",
          "The existing Razorpay order requires payment reconciliation before a new order can be created.",
          409,
        );
      }
    }

    const receipt = createReceipt(studentId, plan.code);

    const razorpayOrder = await razorpayRequest<RazorpayOrder>(
      "/orders",
      {
        method: "POST",
        body: {
          amount: plan.amountInPaise,
          currency: plan.currency,
          receipt,
          partial_payment: false,
          notes: {
            studentId,
            studentObjectId: objectIdString(student._id),
            applicationId:
              cleanString(student.applicationId, 120) || "NA",
            internshipPlan: plan.code,
            internshipPlanCode: plan.code,
          },
        },
      },
    );

    validateRazorpayOrder(
      razorpayOrder,
      plan,
      studentId,
      objectIdString(student._id),
    );

    const newOrderId = orderId(razorpayOrder);

    const pending = await markPaymentPending({
      studentId,
      razorpayOrderId: newOrderId,
      amount: plan.amount,
      currency: plan.currency,
    });

    if (!pending.success) {
      throw new PaymentServiceError(
        pending.code || "PAYMENT_PENDING_SAVE_FAILED",
        pending.message || "Unable to save the payment order.",
        409,
      );
    }

    const refreshedStudent = await getStudent(studentId);

    if (!refreshedStudent) {
      throw new PaymentServiceError(
        "STUDENT_REFRESH_FAILED",
        "Unable to refresh the student payment record.",
        500,
      );
    }

    await persistPendingPaymentLedger({
      student: refreshedStudent,
      plan,
      order: razorpayOrder,
      receipt,
    });

    return {
      success: true,
      message: "Payment order created successfully.",
      code: "PAYMENT_ORDER_CREATED",
      data: {
        keyId: config.keyId,
        orderId: newOrderId,
        razorpayOrderId: newOrderId,
        studentId,
        plan,
        title:
          cleanString(input.track, 200) ||
          getStudentInternship(refreshedStudent),
        receipt,
        paymentStatus: "pending",
      },
    };
  } catch (error) {
    return errorResult(error);
  }
}

export async function verifyPayment(
  input: VerifyPaymentInput,
): Promise<
  PaymentResult<{
    studentId: string;
    paymentStatus: "paid";
    internshipStatus: string;
    studentOpsStatus: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    amount: number;
    currency: string;
    verifiedAt: string;
    receiptEmailSent: boolean;
  }>
> {
  try {
    const studentId = normalizeStudentId(input?.studentId);
    const order = cleanString(input?.razorpayOrderId, 100);
    const payment = cleanString(input?.razorpayPaymentId, 100);
    const signature = cleanString(input?.razorpaySignature, 128);

    if (!studentId) {
      throw new PaymentServiceError(
        "STUDENT_ID_REQUIRED",
        "Student ID is required.",
        400,
      );
    }

    if (
      !/^order_[A-Za-z0-9]+$/.test(order) ||
      !/^pay_[A-Za-z0-9]+$/.test(payment)
    ) {
      throw new PaymentServiceError(
        "RAZORPAY_IDENTIFIER_INVALID",
        "Razorpay order or payment ID is invalid.",
        400,
      );
    }

    if (!/^[a-f0-9]{64}$/i.test(signature)) {
      throw new PaymentServiceError(
        "RAZORPAY_SIGNATURE_INVALID",
        "A valid Razorpay payment signature is required.",
        400,
      );
    }

    const student = await getStudent(studentId);

    if (!student) {
      throw new PaymentServiceError(
        "STUDENT_NOT_FOUND",
        "Student account was not found.",
        404,
      );
    }

    const storedOrder = cleanString(student.razorpayOrderId, 100);

    if (!storedOrder || storedOrder !== order) {
      throw new PaymentServiceError(
        "PAYMENT_ORDER_MISMATCH",
        "Razorpay Order ID does not match the student's payment order.",
        409,
      );
    }

    if (!verifyPaymentSignature(storedOrder, payment, signature)) {
      throw new PaymentServiceError(
        "INVALID_PAYMENT_SIGNATURE",
        "Razorpay payment signature verification failed.",
        400,
      );
    }

    const planCode = getStudentPlan(student);

    if (!planCode) {
      throw new PaymentServiceError(
        "INVALID_STUDENT_PLAN",
        "The selected internship plan is invalid.",
        409,
      );
    }

    const plan = PAYMENT_PLANS[planCode];

    if (toNumber(student.paymentAmount) !== plan.amount) {
      throw new PaymentServiceError(
        "STUDENT_PAYMENT_AMOUNT_MISMATCH",
        "Stored student payment amount does not match the selected plan.",
        409,
      );
    }

    const [razorpayOrder, razorpayPayment] = await Promise.all([
      razorpayRequest<RazorpayOrder>(
        `/orders/${encodeURIComponent(storedOrder)}`,
      ),
      razorpayRequest<RazorpayPayment>(
        `/payments/${encodeURIComponent(payment)}`,
      ),
    ]);

    validateRazorpayOrder(
      razorpayOrder,
      plan,
      studentId,
      objectIdString(student._id),
    );

    if (paymentId(razorpayPayment) !== payment) {
      throw new PaymentServiceError(
        "RAZORPAY_PAYMENT_ID_MISMATCH",
        "Razorpay returned a different payment identifier.",
        409,
      );
    }

    if (paymentOrderId(razorpayPayment) !== storedOrder) {
      throw new PaymentServiceError(
        "PAYMENT_OWNERSHIP_MISMATCH",
        "Razorpay payment does not belong to this order.",
        409,
      );
    }

    if (paymentAmount(razorpayPayment) !== plan.amountInPaise) {
      throw new PaymentServiceError(
        "PAYMENT_AMOUNT_MISMATCH",
        "Captured payment amount does not match the selected plan.",
        409,
      );
    }

    if (paymentCurrency(razorpayPayment) !== plan.currency) {
      throw new PaymentServiceError(
        "PAYMENT_CURRENCY_MISMATCH",
        "Captured payment currency does not match the selected plan.",
        409,
      );
    }

    const paymentGatewayStatus = cleanString(
      razorpayPayment.status,
    ).toLowerCase();

    if (paymentGatewayStatus === "failed") {
      await persistFailedPaymentAttempt({
        student,
        plan,
        orderId: storedOrder,
        payment: razorpayPayment,
      });

      throw new PaymentServiceError(
        "PAYMENT_FAILED",
        "Razorpay reports that this payment failed. You may retry using the active payment order.",
        402,
      );
    }

    if (paymentGatewayStatus === "refunded") {
      throw new PaymentServiceError(
        "PAYMENT_REFUNDED",
        "This payment has been refunded.",
        409,
      );
    }

    if (
      paymentGatewayStatus !== "captured" ||
      razorpayPayment.captured !== true
    ) {
      throw new PaymentServiceError(
        "PAYMENT_NOT_CAPTURED",
        "Payment has not been captured yet. Please try again after the payment is captured.",
        409,
      );
    }

    const paymentIdConflict = await Payment.findOne({
      paymentId: payment,
      orderId: { $ne: storedOrder },
    })
      .select("_id")
      .lean()
      .exec();

    if (paymentIdConflict) {
      throw new PaymentServiceError(
        "PAYMENT_ID_ALREADY_LINKED",
        "This Razorpay payment is already linked to another order.",
        409,
      );
    }

    const commit = await commitCapturedPayment({
      student,
      studentId,
      orderId: storedOrder,
      paymentId: payment,
      plan,
      signature,
    });

    const updated = await getStudent(studentId);

    if (!updated) {
      throw new PaymentServiceError(
        "STUDENT_REFRESH_FAILED",
        "Payment was committed but the student could not be refreshed.",
        500,
      );
    }

    await syncSuccessfulPaymentLedger({
      student: updated,
      plan,
      orderId: storedOrder,
      payment: razorpayPayment,
      source: "razorpay_checkout",
    });

    const receipt = await sendPaymentReceipt(
      updated,
      plan,
      storedOrder,
      payment,
    );

    const verifiedAtValue =
      updated.paymentVerifiedAt ||
      updated.paymentCompletedAt ||
      new Date();

    const verifiedAt =
      verifiedAtValue instanceof Date
        ? verifiedAtValue
        : new Date(verifiedAtValue as string | number);

    return {
      success: true,
      message: receipt.sent
        ? "Payment verified successfully. Payment receipt has been sent."
        : "Payment verified successfully. Student is now waiting for Student Operations approval.",
      code: commit.duplicate
        ? "PAYMENT_ALREADY_VERIFIED"
        : "PAYMENT_VERIFIED",
      data: {
        studentId,
        paymentStatus: "paid",
        internshipStatus: cleanString(updated.internshipStatus),
        studentOpsStatus: cleanString(updated.studentOpsStatus),
        razorpayOrderId: storedOrder,
        razorpayPaymentId: payment,
        amount: plan.amount,
        currency: plan.currency,
        verifiedAt: Number.isNaN(verifiedAt.getTime())
          ? new Date().toISOString()
          : verifiedAt.toISOString(),
        receiptEmailSent: receipt.sent,
      },
    };
  } catch (error) {
    return errorResult(error);
  }
}

export async function getPaymentStatus(
  studentIdInput: string,
): Promise<
  PaymentResult<{
    studentId: string;
    paymentStatus: string;
    paymentAmount: number;
    paymentCurrency: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    internshipPlan: string;
    internshipStatus: string;
    studentOpsStatus: string;
    receiptEmailSent: boolean;
  }>
> {
  try {
    const studentId = normalizeStudentId(studentIdInput);

    if (!studentId) {
      throw new PaymentServiceError(
        "STUDENT_ID_REQUIRED",
        "Student ID is required.",
        400,
      );
    }

    const student = await getStudent(studentId);

    if (!student) {
      throw new PaymentServiceError(
        "STUDENT_NOT_FOUND",
        "Student account was not found.",
        404,
      );
    }

    return {
      success: true,
      message: "Payment status fetched successfully.",
      code: "PAYMENT_STATUS_FETCHED",
      data: {
        studentId,
        paymentStatus: cleanString(student.paymentStatus),
        paymentAmount: toNumber(student.paymentAmount) || 0,
        paymentCurrency:
          cleanString(student.paymentCurrency).toUpperCase() || INR,
        razorpayOrderId: cleanString(student.razorpayOrderId, 100),
        razorpayPaymentId: cleanString(student.razorpayPaymentId, 100),
        internshipPlan:
          getStudentPlan(student) ||
          cleanString(student.internshipPlanCode) ||
          cleanString(student.internshipPlan),
        internshipStatus: cleanString(student.internshipStatus),
        studentOpsStatus: cleanString(student.studentOpsStatus),
        receiptEmailSent: student.receiptEmailSent === true,
      },
    };
  } catch (error) {
    return errorResult(error);
  }
}

async function sendPaymentReceipt(
  student: StudentRecord,
  plan: PaymentPlan,
  order: string,
  payment: string,
): Promise<ReceiptResult> {
  const email = getStudentEmail(student);

  if (!email) {
    return {
      sent: false,
      configured: true,
      errorCode: "STUDENT_EMAIL_MISSING",
    };
  }

  if (
    student.receiptEmailSent === true &&
    cleanString(student.razorpayPaymentId) === payment
  ) {
    return { sent: true, configured: true };
  }

  const now = new Date();
  const staleBefore = new Date(now.getTime() - 10 * 60 * 1000);

  const claim = await Payment.findOneAndUpdate(
    {
      orderId: order,
      paymentId: payment,
      status: "success",
      receiptEmailStatus: { $in: ["pending", "failed"] },
      receiptEmailAttempts: { $lt: 1000 },
      $or: [
        { receiptEmailLastAttemptAt: null },
        { receiptEmailLastAttemptAt: { $exists: false } },
        { receiptEmailLastAttemptAt: { $lte: staleBefore } },
      ],
    },
    {
      $set: {
        receiptEmailLastAttemptAt: now,
        receiptEmailError: "",
      },
      $inc: { receiptEmailAttempts: 1 },
    },
    { new: true },
  )
    .select("_id")
    .lean()
    .exec();

  if (!claim) {
    const latest = await Payment.findOne({
      orderId: order,
      paymentId: payment,
      status: "success",
    })
      .select("receiptEmailStatus")
      .lean()
      .exec();

    if (cleanString(latest?.receiptEmailStatus) === "sent") {
      return { sent: true, configured: true };
    }

    return {
      sent: false,
      configured: true,
      errorCode: "RECEIPT_EMAIL_ALREADY_IN_PROGRESS",
    };
  }

  const paidAtValue =
    student.paymentVerifiedAt ||
    student.paymentCompletedAt ||
    now;

  const paidAt =
    paidAtValue instanceof Date
      ? paidAtValue
      : new Date(paidAtValue as string | number);

  try {
    await sendPaymentReceiptEmail({
      studentEmail: email,
      studentName: getStudentName(student),
      studentId: getStudentPublicId(student),
      paymentId: payment,
      orderId: order,
      amount: plan.amount,
      currency: plan.currency,
      planName: plan.name,
      planDuration: `${plan.durationDays} days`,
      paidAt: Number.isNaN(paidAt.getTime()) ? now : paidAt,
    });

    const updateResult = await StudentModel.updateOne(
      {
        _id: student._id,
        paymentStatus: "paid",
        razorpayPaymentId: payment,
      },
      {
        $set: {
          receiptEmailSent: true,
          receiptEmailSentAt: now,
        },
      },
    ).exec();

    await Payment.updateOne(
      {
        orderId: order,
        paymentId: payment,
        status: "success",
      },
      {
        $set: {
          receiptEmailStatus: "sent",
          receiptEmailSentAt: now,
          receiptEmailLastAttemptAt: now,
          receiptEmailError: "",
        },
      },
    ).exec();

    return {
      sent: true,
      configured: true,
      ...(updateResult.matchedCount === 0
        ? { errorCode: "RECEIPT_STATUS_UPDATE_MISSED" }
        : {}),
    };
  } catch (error) {
    console.error(
      "[PaymentService] Receipt email delivery failed:",
      error instanceof Error ? error.message : "Unknown email error",
    );

    await Promise.allSettled([
      StudentModel.updateOne(
        {
          _id: student._id,
          paymentStatus: "paid",
          razorpayPaymentId: payment,
        },
        {
          $set: { receiptEmailSent: false },
        },
      ).exec(),
      Payment.updateOne(
        {
          orderId: order,
          paymentId: payment,
          status: "success",
        },
        {
          $set: {
            receiptEmailStatus: "failed",
            receiptEmailLastAttemptAt: new Date(),
            receiptEmailError: "Receipt email delivery failed.",
          },
        },
      ).exec(),
    ]);

    return {
      sent: false,
      configured: true,
      errorCode: "RECEIPT_EMAIL_SEND_FAILED",
    };
  }
}

const paymentService = {
  PAYMENT_PLANS,
  normalizeInternshipPlanCode,
  getPaymentPlan,
  createPaymentOrder,
  verifyPayment,
  getPaymentStatus,
  generatePaymentSignature,
  verifyPaymentSignature,
};

export default paymentService;