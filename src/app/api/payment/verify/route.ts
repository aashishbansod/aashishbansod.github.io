import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import crypto from "node:crypto";

import connectDB from "@/lib/db";
import Student from "@/models/Student";
import Internship from "@/models/Internship";
import Application from "@/models/Application";
import Payment from "@/models/Payment";

import {
  AUTH_COOKIE_NAME,
  STUDENT_AUTH_COOKIE_NAME,
  verifyAccessToken,
} from "@/lib/auth";

import { recordVerifiedPayment } from "@/services/student.service";
import { sendPaymentReceiptEmail } from "@/services/email.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const RAZORPAY_API = "https://api.razorpay.com/v1";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 16 * 1024;
const MIN_AMOUNT_PAISE = 100;
const MAX_PAYMENT_ATTEMPTS = 100;
const RECEIPT_CLAIM_TIMEOUT_MS = 10 * 60 * 1000;

const PLANS = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    duration: "1 Month",
    months: 1,
    days: 30,
    amount: 499,
    paise: 49_900,
    studentPlan: "1 month",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    duration: "3 Months",
    months: 3,
    days: 90,
    amount: 999,
    paise: 99_900,
    studentPlan: "3 months",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    duration: "6 Months",
    months: 6,
    days: 180,
    amount: 1_699,
    paise: 169_900,
    studentPlan: "6 months",
  },
} as const;

type PlanCode = keyof typeof PLANS;

type VerifyBody = {
  internshipId?: unknown;
  planCode?: unknown;
  razorpayOrderId?: unknown;
  razorpayPaymentId?: unknown;
  razorpaySignature?: unknown;
};

type TokenClaims = {
  userId?: unknown;
  id?: unknown;
  identifier?: unknown;
  role?: unknown;
  sessionType?: unknown;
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

type RazorpayPayment = {
  id?: unknown;
  amount?: unknown;
  currency?: unknown;
  status?: unknown;
  captured?: unknown;
  order_id?: unknown;
  method?: unknown;
  error_code?: unknown;
  error_description?: unknown;
  error_source?: unknown;
  created_at?: unknown;
  captured_at?: unknown;
};

type StudentRecord = {
  _id: unknown;
  studentId?: unknown;
  applicationId?: unknown;
  fullName?: unknown;
  email?: unknown;
  loginEnabled?: unknown;
  accountLocked?: unknown;
  lockedUntil?: unknown;
  emailVerified?: unknown;
  applicationStatus?: unknown;
  adminApprovalStatus?: unknown;
  assessmentStatus?: unknown;
  resultStatus?: unknown;
  internshipApplicationAllowed?: unknown;
  internshipTrack?: unknown;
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
  razorpayCheckoutExpiresAt?: unknown;
  internshipSelectionDeadlineAt?: unknown;
  receiptEmailSent?: unknown;
  studentOpsStatus?: unknown;
  studentOpsApprovalStatus?: unknown;
  dashboardStatus?: unknown;
  dashboardLoginEnabled?: unknown;
  internshipSelectionWindowExpired?: unknown;
};

type InternshipRecord = {
  _id: unknown;
  title?: unknown;
  name?: unknown;
  domain?: unknown;
  assessmentDomain?: unknown;
  planCode?: unknown;
  duration?: unknown;
  durationMonths?: unknown;
  price?: unknown;
  priceInPaise?: unknown;
  currency?: unknown;
  status?: unknown;
  isPublic?: unknown;
  isSelectable?: unknown;
  endDate?: unknown;
};

type RazorpayConfig = {
  keyId: string;
  keySecret: string;
};

type PaymentAttemptStatus =
  | "authorized"
  | "captured"
  | "failed"
  | "pending"
  | "unknown";

type PaymentAttemptRecord = {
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

type LedgerStatus = "pending" | "failed" | "success";

function json(
  body: Record<string, unknown>,
  status = 200,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control":
        "private, no-store, no-cache, max-age=0, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      Allow: "POST, OPTIONS",
      Vary: "Cookie, Origin",
    },
  });
}

function fail(
  message: string,
  code: string,
  status = 400,
): NextResponse {
  return json(
    {
      success: false,
      verified: false,
      message,
      code,
    },
    status,
  );
}

function clean(value: unknown, max = 200): string {
  return typeof value === "string"
    ? value.replace(/\u0000/g, "").trim().slice(0, max)
    : "";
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
  return clean(value)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function normalizePlan(value: unknown): PlanCode | null {
  const key = clean(value)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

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

function getTitle(internship: InternshipRecord): string {
  return (
    clean(internship.title) ||
    clean(internship.name) ||
    "CyberNet Careers Internship"
  );
}

function getValidDate(value: unknown): Date | null {
  if (!value) return null;

  const date =
    value instanceof Date ? value : new Date(String(value));

  return Number.isNaN(date.getTime()) ? null : date;
}

function razorpayConfig(): RazorpayConfig {
  const keyId =
    clean(process.env.RAZORPAY_KEY_ID) ||
    clean(process.env.RAZORPAY_KEY);

  const keySecret =
    clean(process.env.RAZORPAY_KEY_SECRET) ||
    clean(process.env.RAZORPAY_SECRET);

  if (!keyId || !keySecret) {
    throw new Error("RAZORPAY_NOT_CONFIGURED");
  }

  return { keyId, keySecret };
}

function signature(
  orderId: string,
  paymentId: string,
  secret: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`, "utf8")
    .digest("hex");
}

function safeHexEqual(a: string, b: string): boolean {
  if (
    !/^[a-f0-9]{64}$/i.test(a) ||
    !/^[a-f0-9]{64}$/i.test(b)
  ) {
    return false;
  }

  const first = Buffer.from(a, "hex");
  const second = Buffer.from(b, "hex");

  return (
    first.length === second.length &&
    crypto.timingSafeEqual(first, second)
  );
}

function basicAuth(
  keyId: string,
  keySecret: string,
): string {
  return Buffer.from(
    `${keyId}:${keySecret}`,
    "utf8",
  ).toString("base64");
}

async function razorpayFetch<T>(
  path: string,
  config: RazorpayConfig,
  method: "GET" | "POST",
  body?: Record<string, unknown>,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetch(`${RAZORPAY_API}${path}`, {
      method,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        Authorization: `Basic ${basicAuth(
          config.keyId,
          config.keySecret,
        )}`,
        ...(body
          ? { "Content-Type": "application/json" }
          : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

    const payload: unknown = await response
      .json()
      .catch(() => null);

    if (!response.ok) {
      const message =
        payload &&
        typeof payload === "object" &&
        "error" in payload
          ? clean(
              (
                payload as {
                  error?: { description?: unknown };
                }
              ).error?.description,
              500,
            )
          : "";

      const error = new Error(
        message || `Razorpay API returned ${response.status}.`,
      ) as Error & { status?: number };

      error.status = response.status;
      throw error;
    }

    if (!payload || typeof payload !== "object") {
      throw new Error("Invalid Razorpay response.");
    }

    return payload as T;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("RAZORPAY_REQUEST_TIMEOUT");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function isTrustedRequestOrigin(
  request: NextRequest,
): boolean {
  const origin = request.headers.get("origin")?.trim();

  if (!origin) {
    return (
      request.headers.get("sec-fetch-site")?.toLowerCase() !==
      "cross-site"
    );
  }

  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(request.url);

    return (
      originUrl.protocol === requestUrl.protocol &&
      originUrl.host === requestUrl.host
    );
  } catch {
    return false;
  }
}

async function authenticate(
  request: NextRequest,
): Promise<{ userId: string } | null> {
  const tokens = [
    request.cookies.get(STUDENT_AUTH_COOKIE_NAME)?.value,
    request.cookies.get(AUTH_COOKIE_NAME)?.value,
  ].filter((value): value is string =>
    Boolean(value?.trim()),
  );

  for (const token of tokens) {
    try {
      const payload = await verifyAccessToken(token);

      if (!payload || typeof payload !== "object") {
        continue;
      }

      const claims = payload as TokenClaims;
      const userId = clean(
        claims.userId ?? claims.id ?? claims.identifier,
        100,
      );
      const role = clean(claims.role).toLowerCase();
      const session = clean(claims.sessionType).toLowerCase();

      if (!mongoose.isValidObjectId(userId)) continue;
      if (role !== "student") continue;
      if (
        session === "admin" ||
        session === "student-dashboard"
      ) {
        continue;
      }

      if (
        session &&
        !["student", "legacy"].includes(session)
      ) {
        continue;
      }

      return { userId };
    } catch {
      continue;
    }
  }

  return null;
}

async function parseBody(
  request: NextRequest,
): Promise<VerifyBody | null> {
  const contentLength = Number(
    request.headers.get("content-length") || 0,
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_BODY_BYTES
  ) {
    throw new Error("REQUEST_TOO_LARGE");
  }

  if (!request.body) return null;

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;
      if (!value) continue;

      total += value.byteLength;

      if (total > MAX_BODY_BYTES) {
        throw new Error("REQUEST_TOO_LARGE");
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(decoder.decode(bytes));
  } catch {
    throw new Error("INVALID_JSON");
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    throw new Error("INVALID_BODY");
  }

  const record = parsed as Record<string, unknown>;
  const allowedFields = new Set([
    "internshipId",
    "planCode",
    "razorpayOrderId",
    "razorpayPaymentId",
    "razorpaySignature",
  ]);

  if (
    Object.keys(record).some(
      (key) => !allowedFields.has(key),
    )
  ) {
    throw new Error("UNSUPPORTED_FIELDS");
  }

  return record as VerifyBody;
}

function getPaymentAttempt(
  payment: RazorpayPayment,
): PaymentAttemptRecord | null {
  const paymentId = clean(payment.id, 100);
  const amountInPaise = numberValue(payment.amount);
  const currency = clean(payment.currency).toUpperCase();
  const gatewayStatus = statusOf(payment.status);

  if (
    !/^pay_[A-Za-z0-9]+$/.test(paymentId) ||
    amountInPaise === null ||
    !Number.isSafeInteger(amountInPaise) ||
    amountInPaise <= 0 ||
    currency !== "INR"
  ) {
    return null;
  }

  const now = new Date();
  const createdAtValue = numberValue(payment.created_at);
  const capturedAtValue = numberValue(payment.captured_at);

  const createdAt =
    createdAtValue !== null && createdAtValue > 0
      ? new Date(createdAtValue * 1000)
      : now;

  const captured =
    payment.captured === true ||
    gatewayStatus === "captured";

  const attemptStatus: PaymentAttemptStatus = captured
    ? "captured"
    : gatewayStatus === "authorized"
      ? "authorized"
      : gatewayStatus === "failed"
        ? "failed"
        : gatewayStatus === "created"
          ? "pending"
          : "unknown";

  return {
    paymentId,
    status: attemptStatus,
    amount: amountInPaise / 100,
    amountInPaise,
    currency,
    method: clean(payment.method, 80),
    errorCode: clean(payment.error_code, 120),
    errorDescription: clean(
      payment.error_description,
      500,
    ),
    errorSource: clean(payment.error_source, 100),
    createdAt,
    authorizedAt:
      attemptStatus === "authorized" ? now : null,
    capturedAt:
      capturedAtValue !== null && capturedAtValue > 0
        ? new Date(capturedAtValue * 1000)
        : captured
          ? now
          : null,
    failedAt:
      attemptStatus === "failed" ? now : null,
    refundedAt: null,
    updatedAt: now,
  };
}

async function persistPaymentAttempt(input: {
  student: StudentRecord;
  internship: InternshipRecord;
  planCode: PlanCode;
  orderId: string;
  payment: RazorpayPayment;
  ledgerStatus: LedgerStatus;
  manualReconciliationRequired?: boolean;
}): Promise<boolean> {
  const attempt = getPaymentAttempt(input.payment);

  if (!attempt) return false;

  const studentId =
    clean(input.student.studentId) ||
    String(input.student._id);

  const existing = await Payment.findOne({
    orderId: input.orderId,
  })
    .select(
      "studentId paymentId status planCode paymentAttempts",
    )
    .lean()
    .exec() as {
    studentId?: unknown;
    paymentId?: unknown;
    status?: unknown;
    planCode?: unknown;
    paymentAttempts?: PaymentAttemptRecord[];
  } | null;

  if (
    existing &&
    clean(existing.studentId) &&
    clean(existing.studentId) !== studentId
  ) {
    return false;
  }

  if (
    existing &&
    ["success", "refunded"].includes(
      statusOf(existing.status),
    )
  ) {
    return (
      statusOf(existing.status) === "success" &&
      clean(existing.paymentId) === attempt.paymentId
    );
  }

  const existingPlan = normalizePlan(existing?.planCode);

  if (existingPlan && existingPlan !== input.planCode) {
    return false;
  }

  const previousAttempts = Array.isArray(
    existing?.paymentAttempts,
  )
    ? existing.paymentAttempts
    : [];

  const attemptsById = new Map<
    string,
    PaymentAttemptRecord
  >();

  for (const previous of previousAttempts) {
    if (previous?.paymentId) {
      attemptsById.set(previous.paymentId, previous);
    }
  }

  const previousAttempt = attemptsById.get(
    attempt.paymentId,
  );

  if (
    previousAttempt?.status === "captured" &&
    attempt.status !== "captured"
  ) {
    return true;
  }

  attemptsById.set(attempt.paymentId, {
    ...previousAttempt,
    ...attempt,
    authorizedAt:
      attempt.authorizedAt ||
      previousAttempt?.authorizedAt ||
      null,
    capturedAt:
      attempt.capturedAt ||
      previousAttempt?.capturedAt ||
      null,
    failedAt:
      attempt.failedAt ||
      previousAttempt?.failedAt ||
      null,
    refundedAt: previousAttempt?.refundedAt || null,
  });

  const paymentAttempts = Array.from(
    attemptsById.values(),
  ).slice(-MAX_PAYMENT_ATTEMPTS);

  const plan = PLANS[input.planCode];
  const email = clean(input.student.email, 254).toLowerCase();
  const title = getTitle(input.internship);

  const setValues: Record<string, unknown> = {
    studentName:
      clean(input.student.fullName) || "Student",
    studentId,
    applicationId: clean(input.student.applicationId),
    email,
    internship: title,
    internshipId: String(input.internship._id),
    planCode: input.planCode,
    planName: plan.duration,
    planDurationDays: plan.days,
    amount: plan.amount,
    currency: "INR",
    status: input.ledgerStatus,
    method: "Razorpay",
    gatewayPaymentStatus: statusOf(input.payment.status),
    orderId: input.orderId,
    attemptGroupId: clean(
      input.student.paymentAttemptGroupId,
      120,
    ),
    paymentAttempts,
    checkoutExpiresAt: null,
    selectionWindowExpiresAt:
      getValidDate(input.student.internshipSelectionDeadlineAt),
    expiredAt: null,
    notes: `Internship: ${title} | Plan: ${plan.duration} | Payment attempt: ${attempt.paymentId}${input.manualReconciliationRequired ? " | MANUAL RECONCILIATION REQUIRED: selection window expired" : ""}`,
  };

  if (input.manualReconciliationRequired) {
    setValues.adminReviewStatus = "pending";
    setValues.adminReviewReason =
      "Captured payment requires manual reconciliation because the 72-hour internship selection window expired.";
  }

  if (input.ledgerStatus === "success") {
    setValues.paymentId = attempt.paymentId;
    setValues.verifiedAt = new Date();
    setValues.verificationSource = "razorpay_checkout";
    setValues.receiptEmailStatus = "pending";
    setValues.receiptEmailSentAt = null;
    setValues.archivedAt = null;
    setValues.archivedBy = "";
  } else if (input.ledgerStatus === "failed") {
    setValues.paymentId = "";
    setValues.verifiedAt = null;
    setValues.verificationSource = "";
  } else {
    setValues.paymentId = "";
    setValues.verifiedAt = null;
    setValues.verificationSource = "";
  }

  if (existing) {
    const existingPaymentId = clean(existing.paymentId);

    if (
      existingPaymentId &&
      existingPaymentId !== attempt.paymentId &&
      statusOf(existing.status) === "success"
    ) {
      return false;
    }

    const updated = await Payment.updateOne(
      {
        orderId: input.orderId,
        studentId,
        status: { $nin: ["success", "refunded"] },
        $or: [
          { paymentId: "" },
          { paymentId: attempt.paymentId },
          { paymentId: { $exists: false } },
        ],
      },
      {
        $set: setValues,
      },
      {
        runValidators: true,
      },
    ).exec();

    if (updated.matchedCount === 1) {
      return true;
    }

    const latest = await Payment.findOne({
      orderId: input.orderId,
    })
      .select("studentId paymentId status")
      .lean()
      .exec();

    return Boolean(
      latest &&
        clean(latest.studentId) === studentId &&
        clean(latest.paymentId) === attempt.paymentId &&
        statusOf(latest.status) === "success",
    );
  }

  try {
    await Payment.create({
      ...setValues,
      receiptEmailStatus:
        input.ledgerStatus === "success"
          ? "pending"
          : "not_required",
      receiptEmailAttempts: 0,
      receiptEmailLastAttemptAt: null,
      receiptEmailError: "",
      auditHistory: [],
    });

    return true;
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      Number((error as { code?: unknown }).code) === 11000
    ) {
      const latest = await Payment.findOne({
        orderId: input.orderId,
      })
        .select("studentId paymentId status")
        .lean()
        .exec();

      return Boolean(
        latest &&
          clean(latest.studentId) === studentId &&
          clean(latest.paymentId) === attempt.paymentId &&
          statusOf(latest.status) === "success",
      );
    }

    throw error;
  }
}

async function upsertVerifiedPaymentLedger(input: {
  student: StudentRecord;
  internship: InternshipRecord;
  planCode: PlanCode;
  orderId: string;
  payment: RazorpayPayment;
  manualReconciliationRequired?: boolean;
}): Promise<boolean> {
  return persistPaymentAttempt({
    ...input,
    ledgerStatus: "success",
  });
}

async function claimReceiptEmail(
  orderId: string,
  paymentId: string,
): Promise<"claimed" | "sent" | "busy" | "missing"> {
  const now = new Date();
  const staleBefore = new Date(
    now.getTime() - RECEIPT_CLAIM_TIMEOUT_MS,
  );

  const claimed = await Payment.findOneAndUpdate(
    {
      orderId,
      paymentId,
      status: "success",
      $or: [
        { receiptEmailStatus: "failed" },
        {
          receiptEmailStatus: "pending",
          $or: [
            { receiptEmailLastAttemptAt: null },
            {
              receiptEmailLastAttemptAt: {
                $lte: staleBefore,
              },
            },
            {
              receiptEmailLastAttemptAt: {
                $exists: false,
              },
            },
          ],
        },
      ],
    },
    {
      $set: {
        receiptEmailStatus: "pending",
        receiptEmailLastAttemptAt: now,
        receiptEmailError: "",
      },
      $inc: {
        receiptEmailAttempts: 1,
      },
    },
    {
      new: true,
      runValidators: true,
    },
  )
    .select({ _id: 1 })
    .lean()
    .exec();

  if (claimed) return "claimed";

  const current = await Payment.findOne({
    orderId,
    paymentId,
  })
    .select("receiptEmailStatus status")
    .lean()
    .exec();

  if (!current || statusOf(current.status) !== "success") {
    return "missing";
  }

  if (current.receiptEmailStatus === "sent") {
    return "sent";
  }

  return "busy";
}

async function updateReceiptEmailLedger(
  orderId: string,
  paymentId: string,
  sent: boolean,
  errorCode: string | null,
): Promise<void> {
  await Payment.updateOne(
    {
      orderId,
      paymentId,
      status: "success",
    },
    {
      $set: {
        receiptEmailStatus: sent ? "sent" : "failed",
        receiptEmailSentAt: sent ? new Date() : null,
        receiptEmailError: sent
          ? ""
          : clean(
              errorCode || "RECEIPT_EMAIL_SEND_FAILED",
              500,
            ),
      },
    },
  ).exec();
}

async function reconcileCapturedPayment(input: {
  studentId: string;
  orderId: string;
  paymentId: string;
  planCode: PlanCode;
  reason: string;
}): Promise<boolean> {
  const now = new Date();

  const result = await Student.updateOne(
    {
      _id: new mongoose.Types.ObjectId(input.studentId),
      razorpayOrderId: input.orderId,
      paymentStatus: { $in: ["pending", "paid"] },
      $or: [
        { razorpayPaymentId: "" },
        { razorpayPaymentId: input.paymentId },
        { razorpayPaymentId: { $exists: false } },
        { razorpayPaymentId: null },
      ],
    },
    {
      $set: {
        paymentStatus: "paid",
        razorpayPaymentId: input.paymentId,
        paymentCompletedAt: now,
        paymentVerifiedAt: now,
        paymentVerificationSource: "razorpay_checkout",
        internshipPlanCode: input.planCode,
        internshipDurationDays: PLANS[input.planCode].days,
        internshipStatus: "payment-completed",
        studentOpsApprovalStatus: "pending",
        studentOpsStatus: "pending-review",
        dashboardStatus: "locked",
        dashboardLoginEnabled: false,
        dashboardCredentialsGenerated: false,
        operationsSyncStatus: "pending",
        operationsSyncError: input.reason,
      },
    },
  ).exec();

  if (result.matchedCount === 1) {
    return true;
  }

  const latest = await Student.findById(input.studentId)
    .select(
      "paymentStatus razorpayOrderId razorpayPaymentId",
    )
    .lean()
    .exec();

  return Boolean(
    statusOf(latest?.paymentStatus) === "paid" &&
      clean(latest?.razorpayOrderId) === input.orderId &&
      clean(latest?.razorpayPaymentId) === input.paymentId,
  );
}

async function syncApplicationPayment(input: {
  applicationId: string;
  paymentId: string;
  planCode: PlanCode;
}): Promise<void> {
  if (!input.applicationId) return;

  await Application.updateOne(
    {
      applicationId: input.applicationId,
    },
    {
      $set: {
        paymentStatus: "paid",
        paymentId: input.paymentId,
        paymentPaidAt: new Date(),
        planCode: input.planCode,
        selectedDuration: PLANS[input.planCode].duration,
        durationMonths: PLANS[input.planCode].months,
      },
    },
  ).exec();
}

function methodNotAllowed(): NextResponse {
  return fail(
    "This HTTP method is not supported.",
    "METHOD_NOT_ALLOWED",
    405,
  );
}

export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  try {
    if (!isTrustedRequestOrigin(request)) {
      return fail(
        "Cross-origin payment verification requests are not allowed.",
        "UNTRUSTED_ORIGIN",
        403,
      );
    }

    if (
      !clean(request.headers.get("content-type"))
        .toLowerCase()
        .startsWith("application/json")
    ) {
      return fail(
        "Content-Type must be application/json.",
        "INVALID_CONTENT_TYPE",
        415,
      );
    }

    const auth = await authenticate(request);

    if (!auth) {
      return fail(
        "Please log in with your main student account.",
        "UNAUTHORIZED",
        401,
      );
    }

    if (!mongoose.isValidObjectId(auth.userId)) {
      return fail(
        "Invalid student session.",
        "INVALID_STUDENT_SESSION",
        401,
      );
    }

    let body: VerifyBody | null;

    try {
      body = await parseBody(request);
    } catch (error) {
      const code =
        error instanceof Error ? error.message : "";

      if (code === "REQUEST_TOO_LARGE") {
        return fail(
          "Request body is too large.",
          code,
          413,
        );
      }

      return fail(
        code === "INVALID_JSON"
          ? "Invalid JSON request body."
          : code === "UNSUPPORTED_FIELDS"
            ? "Request contains unsupported fields."
            : "Request body must be a valid JSON object.",
        code || "INVALID_BODY",
        400,
      );
    }

    if (!body) {
      return fail(
        "Payment verification data is required.",
        "INVALID_BODY",
        400,
      );
    }

    const internshipId = clean(body.internshipId, 100);
    const planCode = normalizePlan(body.planCode);
    const orderId = clean(body.razorpayOrderId, 100);
    const paymentId = clean(body.razorpayPaymentId, 100);
    const receivedSignature = clean(
      body.razorpaySignature,
      128,
    );

    if (!mongoose.isValidObjectId(internshipId)) {
      return fail(
        "A valid internship ID is required.",
        "INVALID_INTERNSHIP_ID",
      );
    }

    if (!planCode) {
      return fail(
        "A valid internship plan is required.",
        "INVALID_PLAN",
      );
    }

    if (!/^order_[A-Za-z0-9]+$/.test(orderId)) {
      return fail(
        "A valid Razorpay order ID is required.",
        "INVALID_ORDER_ID",
      );
    }

    if (!/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
      return fail(
        "A valid Razorpay payment ID is required.",
        "INVALID_PAYMENT_ID",
      );
    }

    if (!/^[a-f0-9]{64}$/i.test(receivedSignature)) {
      return fail(
        "A valid Razorpay signature is required.",
        "INVALID_SIGNATURE_FORMAT",
      );
    }

    await connectDB();

    const student = (await Student.findById(auth.userId)
      .lean()
      .exec()) as unknown as StudentRecord | null;

    if (!student) {
      return fail(
        "Student account was not found.",
        "STUDENT_NOT_FOUND",
        404,
      );
    }

    if (student.loginEnabled !== true) {
      return fail(
        "Your student account is disabled.",
        "STUDENT_ACCOUNT_DISABLED",
        403,
      );
    }

    if (student.accountLocked === true) {
      const lockedUntil = getValidDate(student.lockedUntil);

      if (
        !lockedUntil ||
        lockedUntil.getTime() > Date.now()
      ) {
        return fail(
          "Your student account is temporarily locked.",
          "STUDENT_ACCOUNT_LOCKED",
          423,
        );
      }
    }

    if (student.emailVerified !== true) {
      return fail(
        "Please verify your email before payment.",
        "EMAIL_NOT_VERIFIED",
        403,
      );
    }

    if (
      statusOf(student.applicationStatus) !== "approved" ||
      statusOf(student.adminApprovalStatus) !== "approved"
    ) {
      return fail(
        "Your application has not been approved.",
        "APPLICATION_NOT_APPROVED",
        403,
      );
    }

    if (
      statusOf(student.assessmentStatus) !== "passed" ||
      statusOf(student.resultStatus) !== "passed"
    ) {
      return fail(
        "You must pass the required assessment before payment.",
        "ASSESSMENT_NOT_PASSED",
        403,
      );
    }

    if (student.internshipApplicationAllowed !== true) {
      return fail(
        "Internship payment is not enabled for this account.",
        "INTERNSHIP_PAYMENT_NOT_ALLOWED",
        403,
      );
    }

    const storedOrderId = clean(
      student.razorpayOrderId,
      100,
    );

    if (!storedOrderId) {
      return fail(
        "No active payment order was found.",
        "PAYMENT_ORDER_NOT_FOUND",
        404,
      );
    }

    if (storedOrderId !== orderId) {
      return fail(
        "Payment order does not belong to this student.",
        "ORDER_OWNERSHIP_MISMATCH",
        403,
      );
    }

    const plan = PLANS[planCode];
    const paymentStatusStored = statusOf(
      student.paymentStatus,
    );

    const isSameCompletedPayment =
      paymentStatusStored === "paid" &&
      clean(student.razorpayPaymentId) === paymentId;

    if (
      paymentStatusStored === "paid" &&
      !isSameCompletedPayment
    ) {
      return fail(
        "A different payment has already been completed for this account.",
        "PAYMENT_ALREADY_COMPLETED",
        409,
      );
    }

    if (
      !["pending", "paid"].includes(paymentStatusStored) &&
      !isSameCompletedPayment
    ) {
      return fail(
        "This payment is not pending verification.",
        "PAYMENT_NOT_PENDING",
        409,
      );
    }

    if (
      !isSameCompletedPayment &&
      statusOf(student.internshipStatus) !==
        "payment-pending"
    ) {
      return fail(
        "Your internship selection is not awaiting payment.",
        "INTERNSHIP_NOT_PAYMENT_PENDING",
        409,
      );
    }

    const storedPlanCode =
      normalizePlan(student.internshipPlanCode) ||
      normalizePlan(student.internshipPlan);

    if (storedPlanCode !== planCode) {
      return fail(
        "Selected internship duration does not match this payment.",
        "STUDENT_PLAN_MISMATCH",
        409,
      );
    }

    const studentAmount = numberValue(
      student.paymentAmount,
    );

    if (
      studentAmount === null ||
      Math.round(studentAmount * 100) !== plan.paise
    ) {
      return fail(
        "Student payment amount does not match the selected plan.",
        "STUDENT_PAYMENT_AMOUNT_MISMATCH",
        409,
      );
    }

    if (
      clean(student.paymentCurrency).toUpperCase() !==
      "INR"
    ) {
      return fail(
        "Student payment currency is invalid.",
        "STUDENT_PAYMENT_CURRENCY_MISMATCH",
        409,
      );
    }

    const internshipRecord = (await Internship.findById(
      internshipId,
    )
      .select({
        _id: 1,
        title: 1,
        name: 1,
        domain: 1,
        assessmentDomain: 1,
        planCode: 1,
        duration: 1,
        durationMonths: 1,
        price: 1,
        priceInPaise: 1,
        currency: 1,
        status: 1,
        isPublic: 1,
        isSelectable: 1,
        endDate: 1,
      })
      .lean()
      .exec()) as unknown as InternshipRecord | null;

    if (!internshipRecord) {
      return fail(
        "The selected internship was not found.",
        "INTERNSHIP_NOT_FOUND",
        404,
      );
    }

    const internship = internshipRecord;

    if (
      normalizePlan(internship.planCode) !== planCode
    ) {
      return fail(
        "Internship plan does not match the server record.",
        "PLAN_MISMATCH",
        409,
      );
    }

    if (
      clean(internship.duration) !== plan.duration ||
      numberValue(internship.durationMonths) !==
        plan.months
    ) {
      return fail(
        "Internship duration configuration is inconsistent.",
        "INVALID_PLAN_DURATION",
        503,
      );
    }

    const internshipPrice = numberValue(internship.price);
    const internshipPriceInPaise = numberValue(
      internship.priceInPaise,
    );

    if (
      internshipPrice === null ||
      internshipPriceInPaise === null ||
      Math.round(internshipPrice * 100) !== plan.paise ||
      Math.round(internshipPriceInPaise) !== plan.paise
    ) {
      return fail(
        "Internship pricing does not match the selected plan.",
        "INVALID_PLAN_PRICING",
        503,
      );
    }

    if (
      clean(internship.currency).toUpperCase() !== "INR"
    ) {
      return fail(
        "Internship currency configuration is invalid.",
        "INVALID_INTERNSHIP_CURRENCY",
        503,
      );
    }

    if (plan.paise < MIN_AMOUNT_PAISE) {
      return fail(
        "The selected payment plan is invalid.",
        "INVALID_PLAN_AMOUNT",
        503,
      );
    }

    let config: RazorpayConfig;

    try {
      config = razorpayConfig();
    } catch {
      return fail(
        "Payment gateway is not configured on the server.",
        "RAZORPAY_NOT_CONFIGURED",
        503,
      );
    }

    const expectedSignature = signature(
      orderId,
      paymentId,
      config.keySecret,
    );

    if (
      !safeHexEqual(
        expectedSignature,
        receivedSignature,
      )
    ) {
      return fail(
        "Payment signature verification failed.",
        "INVALID_PAYMENT_SIGNATURE",
        400,
      );
    }

    let order: RazorpayOrder;

    try {
      order = await razorpayFetch<RazorpayOrder>(
        `/orders/${encodeURIComponent(orderId)}`,
        config,
        "GET",
      );
    } catch (error) {
      console.error(
        "[PAYMENT VERIFY] Order lookup failed.",
        {
          status:
            error instanceof Error && "status" in error
              ? (error as Error & { status?: number }).status
              : undefined,
          name:
            error instanceof Error
              ? error.name
              : "UnknownError",
        },
      );

      return fail(
        "Unable to verify the Razorpay order. Please retry.",
        "RAZORPAY_ORDER_LOOKUP_FAILED",
        502,
      );
    }

    if (clean(order.id) !== orderId) {
      return fail(
        "Razorpay order ID mismatch.",
        "RAZORPAY_ORDER_ID_MISMATCH",
        409,
      );
    }

    if (numberValue(order.amount) !== plan.paise) {
      return fail(
        "Razorpay order amount mismatch.",
        "RAZORPAY_ORDER_AMOUNT_MISMATCH",
        409,
      );
    }

    if (
      clean(order.currency).toUpperCase() !== "INR"
    ) {
      return fail(
        "Razorpay order currency mismatch.",
        "RAZORPAY_ORDER_CURRENCY_MISMATCH",
        409,
      );
    }

    const razorpayOrderStatus = statusOf(order.status);

    if (
      razorpayOrderStatus &&
      !["created", "attempted", "paid"].includes(
        razorpayOrderStatus,
      )
    ) {
      return fail(
        "Razorpay order is not in a payable state.",
        "RAZORPAY_ORDER_NOT_PAYABLE",
        409,
      );
    }

    if (
      !order.notes ||
      typeof order.notes !== "object" ||
      Array.isArray(order.notes)
    ) {
      return fail(
        "Razorpay order metadata is missing.",
        "RAZORPAY_ORDER_METADATA_MISSING",
        409,
      );
    }

    const notes = order.notes as Record<
      string,
      unknown
    >;

    const noteStudentId = clean(notes.studentId);
    const noteStudentObjectId = clean(
      notes.studentObjectId,
    );
    const noteInternshipId = clean(
      notes.internshipId,
    );
    const notePlan = normalizePlan(notes.planCode);
    const studentPublicId =
      clean(student.studentId) || auth.userId;

    if (
      noteStudentId !== studentPublicId ||
      noteStudentObjectId !== auth.userId
    ) {
      return fail(
        "Razorpay order ownership mismatch.",
        "RAZORPAY_ORDER_OWNER_MISMATCH",
        403,
      );
    }

    if (noteInternshipId !== internshipId) {
      return fail(
        "Razorpay order internship mismatch.",
        "RAZORPAY_ORDER_INTERNSHIP_MISMATCH",
        409,
      );
    }

    if (notePlan !== planCode) {
      return fail(
        "Razorpay order plan mismatch.",
        "RAZORPAY_ORDER_PLAN_MISMATCH",
        409,
      );
    }

    const orderAttemptGroupId = clean(
      notes.attemptGroupId,
      120,
    );
    const studentAttemptGroupId = clean(
      student.paymentAttemptGroupId,
      120,
    );

    if (
      orderAttemptGroupId &&
      studentAttemptGroupId &&
      orderAttemptGroupId !== studentAttemptGroupId
    ) {
      return fail(
        "Payment attempt session does not match this order.",
        "PAYMENT_ATTEMPT_GROUP_MISMATCH",
        409,
      );
    }

    const paymentIdConflict = await Payment.findOne({
      paymentId,
      orderId: { $ne: orderId },
    })
      .select({ _id: 1 })
      .lean()
      .exec();

    if (paymentIdConflict) {
      return fail(
        "This Razorpay payment is already linked to another order.",
        "PAYMENT_ID_ALREADY_LINKED",
        409,
      );
    }

    let payment: RazorpayPayment;

    try {
      payment = await razorpayFetch<RazorpayPayment>(
        `/payments/${encodeURIComponent(paymentId)}`,
        config,
        "GET",
      );
    } catch (error) {
      console.error(
        "[PAYMENT VERIFY] Payment lookup failed.",
        {
          status:
            error instanceof Error && "status" in error
              ? (error as Error & { status?: number }).status
              : undefined,
          name:
            error instanceof Error
              ? error.name
              : "UnknownError",
        },
      );

      return fail(
        "Unable to verify the Razorpay payment. Please retry.",
        "RAZORPAY_PAYMENT_LOOKUP_FAILED",
        502,
      );
    }

    if (
      clean(payment.id) !== paymentId ||
      clean(payment.order_id) !== orderId
    ) {
      return fail(
        "Payment does not belong to this order.",
        "PAYMENT_ORDER_MISMATCH",
        409,
      );
    }

    if (numberValue(payment.amount) !== plan.paise) {
      return fail(
        "Payment amount mismatch.",
        "PAYMENT_AMOUNT_MISMATCH",
        409,
      );
    }

    if (
      clean(payment.currency).toUpperCase() !== "INR"
    ) {
      return fail(
        "Payment currency mismatch.",
        "PAYMENT_CURRENCY_MISMATCH",
        409,
      );
    }

    const initialPaymentStatus = statusOf(payment.status);

    if (initialPaymentStatus === "failed") {
      await persistPaymentAttempt({
        student,
        internship,
        planCode,
        orderId,
        payment,
        ledgerStatus: "failed",
      }).catch((error) => {
        console.error(
          "[PAYMENT VERIFY] Failed attempt ledger persistence failed.",
          {
            orderId,
            paymentId,
            error:
              error instanceof Error
                ? error.message
                : "UnknownError",
          },
        );
      });

      return fail(
        "Razorpay reports that this payment failed. You may retry after checking your payment status.",
        "PAYMENT_FAILED",
        402,
      );
    }

    if (initialPaymentStatus === "refunded") {
      return fail(
        "This payment has been refunded.",
        "PAYMENT_REFUNDED",
        409,
      );
    }

    if (
      initialPaymentStatus === "authorized" &&
      payment.captured !== true
    ) {
      try {
        await razorpayFetch<RazorpayPayment>(
          `/payments/${encodeURIComponent(paymentId)}/capture`,
          config,
          "POST",
          {
            amount: plan.paise,
            currency: "INR",
          },
        );
      } catch {
        console.warn(
          "[PAYMENT VERIFY] Capture request returned an error. Rechecking gateway state.",
        );
      }

      try {
        payment = await razorpayFetch<RazorpayPayment>(
          `/payments/${encodeURIComponent(paymentId)}`,
          config,
          "GET",
        );
      } catch {
        return fail(
          "Payment state is temporarily unavailable. Please retry.",
          "PAYMENT_FINAL_STATE_UNAVAILABLE",
          503,
        );
      }
    }

    if (
      clean(payment.id) !== paymentId ||
      clean(payment.order_id) !== orderId ||
      numberValue(payment.amount) !== plan.paise ||
      clean(payment.currency).toUpperCase() !== "INR"
    ) {
      return fail(
        "Final payment validation failed.",
        "FINAL_PAYMENT_VALIDATION_FAILED",
        409,
      );
    }

    const finalPaymentStatus = statusOf(payment.status);

    if (
      finalPaymentStatus !== "captured" ||
      payment.captured !== true
    ) {
      if (
        ["authorized", "created", "pending"].includes(
          finalPaymentStatus,
        )
      ) {
        await persistPaymentAttempt({
          student,
          internship,
          planCode,
          orderId,
          payment,
          ledgerStatus: "pending",
        }).catch((error) => {
          console.error(
            "[PAYMENT VERIFY] Pending attempt ledger persistence failed.",
            {
              orderId,
              paymentId,
              error:
                error instanceof Error
                  ? error.message
                  : "UnknownError",
            },
          );
        });

        return fail(
          "Payment is not captured yet. Do not make another payment while this transaction is processing. Refresh payment status shortly.",
          "PAYMENT_NOT_CAPTURED",
          409,
        );
      }

      return fail(
        "Payment has not been captured yet. Please retry shortly.",
        "PAYMENT_NOT_CAPTURED",
        409,
      );
    }

    const selectionDeadline = getValidDate(
      student.internshipSelectionDeadlineAt,
    );
    const selectionWindowExpired =
      student.internshipSelectionWindowExpired === true ||
      Boolean(
        selectionDeadline &&
          selectionDeadline.getTime() <= Date.now(),
      );

    let manualReconciliationRequired = selectionWindowExpired;

    if (selectionWindowExpired) {
      const reconciled = await reconcileCapturedPayment({
        studentId: auth.userId,
        orderId,
        paymentId,
        planCode,
        reason:
          "Captured payment requires manual reconciliation because the 72-hour internship selection window expired.",
      });

      if (!reconciled) {
        console.error(
          "[PAYMENT VERIFY] Captured payment reconciliation failed.",
          {
            studentId: auth.userId,
            orderId,
            paymentId,
          },
        );

        return json(
          {
            success: true,
            verified: true,
            reconciliationRequired: true,
            message:
              "Razorpay captured your payment, but your student record requires manual reconciliation. Do not pay again. Keep your payment ID and contact support.",
            code: "CAPTURED_PAYMENT_RECONCILIATION_REQUIRED",
            data: {
              paymentStatus: "paid",
              razorpayOrderId: orderId,
              razorpayPaymentId: paymentId,
              dashboardStatus: "locked",
              dashboardLoginEnabled: false,
              studentOpsApprovalStatus: "pending",
              manualReconciliationRequired: true,
            },
          },
          202,
        );
      }
    } else {
      const committed = await recordVerifiedPayment({
        studentId: auth.userId,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: receivedSignature,
        amount: plan.amount,
        currency: "INR",
      });

      if (!committed.success) {
        const latest = await Student.findById(auth.userId)
          .select(
            "paymentStatus razorpayOrderId razorpayPaymentId",
          )
          .lean()
          .exec();

        const alreadyCommitted =
          statusOf(latest?.paymentStatus) === "paid" &&
          clean(latest?.razorpayOrderId) === orderId &&
          clean(latest?.razorpayPaymentId) === paymentId;

        if (!alreadyCommitted) {
          console.error(
            "[PAYMENT VERIFY] Captured payment could not be committed.",
            {
              code: committed.code || "UNKNOWN",
              studentId: auth.userId,
              orderId,
              paymentId,
            },
          );

          return json(
            {
              success: true,
              verified: true,
              reconciliationRequired: true,
              message:
                "Razorpay captured your payment, but the student record could not be safely updated. Do not pay again. Keep your payment ID and contact support.",
              code: "CAPTURED_PAYMENT_RECONCILIATION_REQUIRED",
              data: {
                paymentStatus: "paid",
                razorpayOrderId: orderId,
                razorpayPaymentId: paymentId,
                dashboardStatus: "locked",
                dashboardLoginEnabled: false,
                studentOpsApprovalStatus: "pending",
                manualReconciliationRequired: true,
              },
            },
            202,
          );
        }
      }
    }

    const applicationId = clean(
      student.applicationId,
      120,
    );

    try {
      await syncApplicationPayment({
        applicationId,
        paymentId,
        planCode,
      });
    } catch (error) {
      console.error(
        "[PAYMENT VERIFY] Application payment synchronization failed.",
        {
          applicationId,
          orderId,
          paymentId,
          error:
            error instanceof Error
              ? error.message
              : "UnknownError",
        },
      );
    }

    let ledgerSaved = false;

    try {
      ledgerSaved = await upsertVerifiedPaymentLedger({
        student,
        internship,
        planCode,
        orderId,
        payment,
        manualReconciliationRequired,
      });
    } catch (error) {
      console.error(
        "[PAYMENT VERIFY] Verified payment ledger persistence failed.",
        {
          studentId: auth.userId,
          orderId,
          paymentId,
          error:
            error instanceof Error
              ? error.message
              : "UnknownError",
        },
      );
    }

    if (!ledgerSaved) {
      console.error(
        "[PAYMENT VERIFY] Payment ledger requires reconciliation.",
        {
          studentId: auth.userId,
          orderId,
          paymentId,
        },
      );

      return json(
        {
          success: true,
          verified: true,
          reconciliationRequired: true,
          message:
            "Payment captured successfully. Your student record is updated, but the payment ledger requires reconciliation. Do not pay again. Keep your payment ID and contact support.",
          code: "PAYMENT_LEDGER_RECONCILIATION_REQUIRED",
          data: {
            paymentStatus: "paid",
            internshipStatus: "payment-completed",
            studentOpsStatus: "pending-review",
            studentOpsApprovalStatus: "pending",
            dashboardStatus: "locked",
            dashboardLoginEnabled: false,
            studentId: studentPublicId,
            studentObjectId: auth.userId,
            applicationId,
            internshipId,
            planCode,
            razorpayOrderId: orderId,
            razorpayPaymentId: paymentId,
            manualReconciliationRequired: true,
          },
        },
        202,
      );
    }

    const email = clean(
      student.email,
      254,
    ).toLowerCase();

    let receiptEmailSent = false;
    let receiptEmailErrorCode: string | null = null;
    let receiptEmailPending = false;

    if (!email) {
      receiptEmailErrorCode = "STUDENT_EMAIL_MISSING";

      await updateReceiptEmailLedger(
        orderId,
        paymentId,
        false,
        receiptEmailErrorCode,
      ).catch(() => undefined);
    } else if (student.receiptEmailSent === true) {
      receiptEmailSent = true;

      await updateReceiptEmailLedger(
        orderId,
        paymentId,
        true,
        null,
      ).catch(() => undefined);
    } else {
      const claim = await claimReceiptEmail(
        orderId,
        paymentId,
      );

      if (claim === "sent") {
        receiptEmailSent = true;
      } else if (claim === "busy") {
        receiptEmailPending = true;
        receiptEmailErrorCode =
          "RECEIPT_EMAIL_ALREADY_IN_PROGRESS";
      } else if (claim === "missing") {
        receiptEmailErrorCode =
          "RECEIPT_EMAIL_CLAIM_FAILED";
      } else {
        try {
          receiptEmailSent = Boolean(
            await sendPaymentReceiptEmail({
              email,
              name:
                clean(student.fullName) || "Student",
              studentId:
                clean(student.studentId) || auth.userId,
              plan: plan.duration,
              amount: plan.amount,
              currency: "INR",
              paymentId,
              orderId,
              paymentDate: new Date(),
              internship: getTitle(internship),
            }),
          );

          if (!receiptEmailSent) {
            receiptEmailErrorCode =
              "RECEIPT_EMAIL_NOT_SENT";
          }
        } catch (error) {
          receiptEmailErrorCode =
            "RECEIPT_EMAIL_SEND_FAILED";

          console.error(
            "[PAYMENT VERIFY] Receipt email delivery failed.",
            {
              orderId,
              paymentId,
              error:
                error instanceof Error
                  ? error.message
                  : "UnknownError",
            },
          );
        }

        try {
          await updateReceiptEmailLedger(
            orderId,
            paymentId,
            receiptEmailSent,
            receiptEmailErrorCode,
          );
        } catch (error) {
          console.error(
            "[PAYMENT VERIFY] Receipt email ledger update failed.",
            {
              orderId,
              paymentId,
              error:
                error instanceof Error
                  ? error.message
                  : "UnknownError",
            },
          );

          if (receiptEmailSent) {
            receiptEmailErrorCode =
              "RECEIPT_EMAIL_STATE_UPDATE_FAILED";
          }
        }
      }
    }

    if (
      receiptEmailSent &&
      student.receiptEmailSent !== true
    ) {
      await Student.updateOne(
        {
          _id: new mongoose.Types.ObjectId(auth.userId),
          paymentStatus: "paid",
          razorpayPaymentId: paymentId,
        },
        {
          $set: {
            receiptEmailSent: true,
            receiptEmailSentAt: new Date(),
          },
        },
      )
        .exec()
        .catch((error) => {
          console.error(
            "[PAYMENT VERIFY] Student receipt status update failed.",
            {
              studentId: auth.userId,
              paymentId,
              error:
                error instanceof Error
                  ? error.message
                  : "UnknownError",
            },
          );
        });
    }

    const latestStudent = await Student.findById(auth.userId)
      .select(
        "paymentStatus internshipStatus studentOpsStatus studentOpsApprovalStatus dashboardStatus dashboardLoginEnabled",
      )
      .lean()
      .exec();

    const studentOpsApprovalStatus =
      clean(latestStudent?.studentOpsApprovalStatus) ||
      "pending";

    const studentOpsStatus =
      clean(latestStudent?.studentOpsStatus) ||
      "pending-review";

    const dashboardStatus =
      clean(latestStudent?.dashboardStatus) || "locked";

    const dashboardLoginEnabled =
      latestStudent?.dashboardLoginEnabled === true;

    return json({
      success: true,
      verified: true,
      reconciliationRequired: manualReconciliationRequired,
      message: manualReconciliationRequired
        ? "Payment captured and recorded. Your selection window had expired, so your payment is flagged for manual reconciliation before Student Operations approval."
        : receiptEmailSent
          ? "Payment verified. Receipt emailed. Your profile is awaiting Student Operations approval."
          : receiptEmailPending
            ? "Payment verified. Receipt email delivery is already in progress. Your profile is awaiting Student Operations approval."
            : "Payment verified. Your profile is awaiting Student Operations approval; receipt email could not be sent.",
      data: {
        paymentStatus: "paid",
        internshipStatus:
          clean(latestStudent?.internshipStatus) ||
          "payment-completed",
        studentOpsStatus,
        studentOpsApprovalStatus,
        dashboardStatus,
        dashboardLoginEnabled,
        studentId: studentPublicId,
        studentObjectId: auth.userId,
        applicationId,
        internshipId,
        planCode,
        title: getTitle(internship),
        duration: plan.duration,
        durationMonths: plan.months,
        durationDays: plan.days,
        amount: plan.amount,
        amountInPaise: plan.paise,
        currency: "INR",
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        verifiedAt: new Date().toISOString(),
        receiptEmailSent,
        receiptEmailPending,
        receiptEmailErrorCode,
        manualReconciliationRequired,
      },
    });
  } catch (error) {
    console.error(
      "[POST /api/payment/verify] Unexpected error.",
      {
        name:
          error instanceof Error
            ? error.name
            : "UnknownError",
        message:
          error instanceof Error
            ? error.message
            : "UnknownError",
      },
    );

    return fail(
      "Unable to verify the payment right now. If your account was debited, do not pay again. Refresh payment status or contact support.",
      "PAYMENT_VERIFICATION_INTERNAL_ERROR",
      500,
    );
  }
}

export async function GET(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PUT(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PATCH(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed();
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
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}