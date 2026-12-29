import "server-only";

import crypto from "node:crypto";

import StudentModel from "@/models/Student";
import Application from "@/models/Application";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import Payment, { PAYMENT_PLAN_CONFIG, PAYMENT_FLOW_LIMITS, hasVerifiedPaymentEvidence, hasClosedUnpaidCheckoutEvidence, hasPaymentSelectionIdentity, type IPayment } from "@/models/Payment";
import { getAssessmentAttemptModel, getVerifiedAssessmentPlanEligibility, ASSESSMENT_CONSTANTS } from "@/models/AssessmentAttempt";
import connectDB from "@/lib/db";

import {
  markPaymentPending,
  recordVerifiedPayment,
} from "@/services/student.service";

import { sendPaymentReceiptEmail } from "@/services/email.service";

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
  internshipId?: string;
}

export interface VerifyPaymentInput {
  studentId: string;
  internshipId?: string;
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
  created_at?: unknown;
}

interface RazorpayPayment {
  id?: unknown;
  order_id?: unknown;
  amount?: unknown;
  amount_refunded?: unknown;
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

interface StudentRecord {
  _id: unknown;
  studentId?: unknown;
  applicationId?: unknown;
  fullName?: unknown;
  email?: unknown;
  emailVerified?: unknown;
  applicationStatus?: unknown;
  adminApprovalStatus?: unknown;
  assessmentStatus?: unknown;
  assessmentScore?: unknown;
  resultDeclaredAt?: unknown;
  assessmentPassingScore?: unknown;
  resultStatus?: unknown;
  internshipApplicationAllowed?: unknown;
  internshipTrack?: unknown;
  selectedInternship?: unknown;
  internshipId?: unknown;
  internshipPlan?: unknown;
  internshipPlanCode?: unknown;
  internshipDurationMonths?: unknown;
  internshipDurationDays?: unknown;
  internshipStatus?: unknown;
  internshipSelectionAt?: unknown;
  internshipSelectionWindowStartedAt?: unknown;
  internshipSelectionDeadlineAt?: unknown;
  internshipSelectionWindowExpired?: unknown;
  selectionWindowOpen?: unknown;
  selectionWindowEndsAt?: unknown;
  paymentStatus?: unknown;
  paymentAmount?: unknown;
  paymentCurrency?: unknown;
  razorpayOrderId?: unknown;
  razorpayPaymentId?: unknown;
  razorpayCheckoutCreatedAt?: unknown;
  razorpayCheckoutExpiresAt?: unknown;
  paymentAttemptGroupId?: unknown;
  paymentVerifiedAt?: unknown;
  paymentCompletedAt?: unknown;
  paymentVerificationSource?: unknown;
  receiptEmailSent?: unknown;
  receiptEmailSentAt?: unknown;
  studentOpsStatus?: unknown;
  studentOpsApprovalStatus?: unknown;
  dashboardStatus?: unknown;
  dashboardLoginEnabled?: unknown;
  dashboardCredentialsGenerated?: unknown;
  operationsSyncStatus?: unknown;
  [key: string]: unknown;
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

interface PaymentLedgerRecord {
  flowVersion?: number;
  applicantId?: string;
  applicationDomain?: string;
  selectionAssessmentDomain?: string;
  selectionAssessmentId?: string;
  selectionAttemptId?: string;
  selectionScore?: number;
  selectionPassingMarks?: number;
  selectionResultDeclaredAt?: Date | null;
  internshipId?: unknown;
  checkoutClosure?: unknown;
  checkoutClosedAt?: unknown;
  _id?: unknown;
  email?: unknown;
  archivedAt?: unknown;
  reconciliationRequired?: unknown;
  reconciliationStatus?: unknown;
  adminReviewStatus?: unknown;
  studentId?: unknown;
  applicationId?: unknown;
  orderId?: unknown;
  paymentId?: unknown;
  status?: unknown;
  planCode?: unknown;
  amount?: unknown;
  currency?: unknown;
  attemptGroupId?: unknown;
  checkoutExpiresAt?: unknown;
  gatewayOrderCreatedAt?: unknown;
  selectionWindowExpiresAt?: unknown;
  verifiedAt?: unknown;
  verificationSource?: unknown;
  receiptEmailStatus?: unknown;
  receiptEmailAttempts?: unknown;
  paymentAttempts?: PaymentAttemptRecord[];
}

interface ReceiptResult {
  sent: boolean;
  configured: boolean;
  errorCode?: string;
}

interface CreateOrderData {
  internshipId: string;
  keyId: string;
  orderId: string;
  razorpayOrderId: string;
  studentId: string;
  plan: PaymentPlan;
  title: string;
  receipt: string;
  paymentStatus: string;
  checkoutExpiresAt: string;
  checkoutExpiresInSeconds: number;
  selectionDeadlineAt: string;
}

interface VerifyPaymentData {
  internshipId: string;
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
  reconciliationRequired: boolean;
}

interface PaymentStatusData {
  internshipId: string;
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
  checkoutExpiresAt: string | null;
  checkoutExpired: boolean;
  checkoutExpiresInSeconds: number;
  selectionDeadlineAt: string | null;
  selectionWindowExpired: boolean;
  paymentRetryDeadlineAt: string | null;
  paymentRetryRemainingSeconds: number;
  paymentVerified: boolean;
  studentOpsApprovalStatus: string;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
}

class PaymentServiceError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(
    code: string,
    message: string,
    status = 500,
  ) {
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
    amount: PAYMENT_PLAN_CONFIG.ONE_MONTH.amount,
    amountInPaise: PAYMENT_PLAN_CONFIG.ONE_MONTH.amountInPaise,
    currency: "INR",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationMonths: 3,
    durationDays: 90,
    amount: PAYMENT_PLAN_CONFIG.THREE_MONTHS.amount,
    amountInPaise: PAYMENT_PLAN_CONFIG.THREE_MONTHS.amountInPaise,
    currency: "INR",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationMonths: 6,
    durationDays: 180,
    amount: PAYMENT_PLAN_CONFIG.SIX_MONTHS.amount,
    amountInPaise: PAYMENT_PLAN_CONFIG.SIX_MONTHS.amountInPaise,
    currency: "INR",
  },
};

Object.freeze(PAYMENT_PLANS.ONE_MONTH);
Object.freeze(PAYMENT_PLANS.THREE_MONTHS);
Object.freeze(PAYMENT_PLANS.SIX_MONTHS);
Object.freeze(PAYMENT_PLANS);

const RAZORPAY_API = "https://api.razorpay.com/v1";
const REQUEST_TIMEOUT = 15000;
const MAX_STUDENT_ID_LENGTH = 100;
const MAX_TEXT_LENGTH = 200;
const MAX_PAYMENT_ATTEMPTS = 100;
const MAX_RECEIPT_ATTEMPTS = 10;
const CHECKOUT_DURATION_MS = PAYMENT_FLOW_LIMITS.CHECKOUT_DURATION_MS;
const SELECTION_DURATION_MS = PAYMENT_FLOW_LIMITS.SELECTION_WINDOW_MS;
const RECEIPT_RETRY_DELAY_MS = 10 * 60 * 1000;
const INR = "INR";

const ORDER_ID_PATTERN = /^order_[A-Za-z0-9]{1,80}$/;
const PAYMENT_ID_PATTERN = /^pay_[A-Za-z0-9]{1,80}$/;
const SIGNATURE_PATTERN = /^[a-f0-9]{64}$/i;

const orderCreationLocks = new Set<string>();

function fail(
  code: string,
  message: string,
  status = 409,
): never {
  throw new PaymentServiceError(
    code,
    message,
    status,
  );
}

function cleanString(
  value: unknown,
  max = MAX_TEXT_LENGTH,
): string {
  return typeof value === "string"
    ? value.replace(/\u0000/g, "").trim().slice(0, max)
    : "";
}

function statusString(value: unknown): string {
  return cleanString(value).toLowerCase();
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

    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return Number.NaN;
}

function toDate(value: unknown): Date | null {
  if (
    !(value instanceof Date) &&
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }

  const date =
    value instanceof Date
      ? value
      : new Date(value);

  return Number.isFinite(date.getTime())
    ? date
    : null;
}

function fromUnixTimestamp(
  value: unknown,
): Date | null {
  const timestamp = toNumber(value);

  if (
    !Number.isFinite(timestamp) ||
    timestamp <= 0
  ) {
    return null;
  }

  return toDate(timestamp * 1000);
}

function normalizeStudentId(
  value: unknown,
): string {
  if (
    typeof value !== "string" ||
    value.length > MAX_STUDENT_ID_LENGTH
  ) {
    return "";
  }

  const normalized = value.trim();

  return /^[A-Za-z0-9_-]+$/.test(normalized)
    ? normalized
    : "";
}

function objectIdString(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (
    value &&
    typeof value === "object" &&
    "toString" in value
  ) {
    return String(value);
  }

  return "";
}

function isDuplicateKeyError(
  error: unknown,
): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    Number(error.code) === 11000,
  );
}

function getRazorpayConfig(): {
  keyId: string;
  keySecret: string;
} {
  const keyId =
    process.env.RAZORPAY_KEY_ID?.trim() ||
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim() ||
    "";

  const keySecret =
    process.env.RAZORPAY_KEY_SECRET?.trim() || "";

  if (!keyId || !keySecret) {
    fail(
      "RAZORPAY_CONFIGURATION_MISSING",
      "Payment gateway configuration is unavailable.",
      503,
    );
  }

  return {
    keyId,
    keySecret,
  };
}

export function normalizeInternshipPlanCode(
  value: unknown,
): InternshipPlanCode | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if (
    [
      "ONE_MONTH",
      "ONE_MONTHS",
      "1_MONTH",
      "1_MONTHS",
      "1M",
    ].includes(normalized)
  ) {
    return "ONE_MONTH";
  }

  if (
    [
      "THREE_MONTHS",
      "THREE_MONTH",
      "3_MONTHS",
      "3_MONTH",
      "3M",
    ].includes(normalized)
  ) {
    return "THREE_MONTHS";
  }

  if (
    [
      "SIX_MONTHS",
      "SIX_MONTH",
      "6_MONTHS",
      "6_MONTH",
      "6M",
    ].includes(normalized)
  ) {
    return "SIX_MONTHS";
  }

  return null;
}

export function getPaymentPlan(
  value: unknown,
): PaymentPlan | null {
  const code = normalizeInternshipPlanCode(value);

  return code
    ? { ...PAYMENT_PLANS[code] }
    : null;
}

function getPlan(value: unknown): PaymentPlan {
  const plan = getPaymentPlan(value);

  if (!plan) {
    fail(
      "INVALID_INTERNSHIP_PLAN",
      "Invalid internship plan.",
      400,
    );
  }

  if (!Number.isSafeInteger(plan.amountInPaise) || plan.amountInPaise <= 0 || !Number.isFinite(plan.amount) || plan.amount !== plan.amountInPaise / 100) {
    fail("PLAN_CONFIGURATION_INVALID", "The official plan price is unavailable.", 503);
  }
  return plan;
}

function errorResult(
  error: unknown,
): PaymentFailure {
  if (error instanceof PaymentServiceError) {
    return {
      success: false,
      message: error.message,
      code: error.code,
      status: error.status,
    };
  }

  console.error(
    "[PaymentService] Unexpected payment processing error.",
    {
      name:
        error instanceof Error
          ? error.name
          : "UnknownError",
    },
  );

  return {
    success: false,
    message:
      "Unable to process the payment right now. Please check your payment status before retrying.",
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
  const { keyId, keySecret } =
    getRazorpayConfig();

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT,
  );

  try {
    const token = Buffer.from(
      `${keyId}:${keySecret}`,
      "utf8",
    ).toString("base64");

    const response = await fetch(
      `${RAZORPAY_API}${path}`,
      {
        method: options.method ?? "GET",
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
        redirect: "error",
        signal: controller.signal,
      },
    );

    const payload: unknown = await response
      .json()
      .catch(() => null);

    if (controller.signal.aborted) {
      fail("RAZORPAY_TIMEOUT", "Payment gateway request timed out. Check your payment status before retrying.", 504);
    }

    if (!response.ok) {
      console.error(
        "[PaymentService] Gateway request failed.",
        {
          status: response.status,
          method: options.method ?? "GET",
        },
      );

      fail(
        "RAZORPAY_API_ERROR",
        "The payment gateway could not complete the request.",
        response.status === 429 ? 503 : 502,
      );
    }

    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload)
    ) {
      fail(
        "RAZORPAY_INVALID_RESPONSE",
        "The payment gateway returned an invalid response.",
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
      fail(
        "RAZORPAY_TIMEOUT",
        "Payment gateway request timed out. Check your payment status before retrying.",
        504,
      );
    }

    fail(
      "RAZORPAY_NETWORK_ERROR",
      "Unable to connect to the payment gateway.",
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

function paymentOrderId(
  payment: RazorpayPayment,
): string {
  return cleanString(payment.order_id, 100);
}

function paymentAmount(
  payment: RazorpayPayment,
): number {
  return toNumber(payment.amount);
}

function paymentCurrency(
  payment: RazorpayPayment,
): string {
  return cleanString(payment.currency).toUpperCase();
}

function createReceipt(
  studentId: string,
  plan: InternshipPlanCode,
): string {
  const student = studentId
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(-10)
    .toUpperCase();

  const code =
    plan === "ONE_MONTH"
      ? "1M"
      : plan === "THREE_MONTHS"
        ? "3M"
        : "6M";

  const random = crypto
    .randomBytes(8)
    .toString("hex");

  return `CNT-${student}-${code}-${random}`;
}

export function generatePaymentSignature(
  orderIdValue: string,
  paymentIdValue: string,
): string {
  if (
    !ORDER_ID_PATTERN.test(orderIdValue) ||
    !PAYMENT_ID_PATTERN.test(paymentIdValue)
  ) {
    fail(
      "RAZORPAY_IDENTIFIER_INVALID",
      "Invalid Razorpay order or payment identifier.",
      400,
    );
  }

  const { keySecret } = getRazorpayConfig();

  return crypto
    .createHmac("sha256", keySecret)
    .update(
      `${orderIdValue}|${paymentIdValue}`,
      "utf8",
    )
    .digest("hex");
}

function timingSafeEqual(
  expected: string,
  received: string,
): boolean {
  if (
    !SIGNATURE_PATTERN.test(expected) ||
    !SIGNATURE_PATTERN.test(received)
  ) {
    return false;
  }

  const expectedBuffer = Buffer.from(
    expected,
    "hex",
  );

  const receivedBuffer = Buffer.from(
    received,
    "hex",
  );

  return (
    expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(
      expectedBuffer,
      receivedBuffer,
    )
  );
}

export function verifyPaymentSignature(
  orderIdValue: string,
  paymentIdValue: string,
  signature: string,
): boolean {
  if (
    !ORDER_ID_PATTERN.test(orderIdValue) ||
    !PAYMENT_ID_PATTERN.test(paymentIdValue) ||
    !SIGNATURE_PATTERN.test(signature)
  ) {
    return false;
  }

  try {
    return timingSafeEqual(
      generatePaymentSignature(
        orderIdValue,
        paymentIdValue,
      ),
      signature,
    );
  } catch {
    return false;
  }
}

async function getStudent(
  studentId: string,
): Promise<StudentRecord | null> {
  await connectDB();

  const records = await StudentModel.find({ studentId }).limit(2).maxTimeMS(8000).lean().exec();
  if (records.length > 1) fail("STUDENT_PAYMENT_IDENTITY_CONFLICT", "Student payment identity requires Main Admin review.", 409);
  return (records[0] ?? null) as unknown as StudentRecord | null;
}

async function requireStudent(
  studentId: string,
): Promise<StudentRecord> {
  const student = await getStudent(studentId);

  if (!student) {
    fail(
      "STUDENT_NOT_FOUND",
      "Student account was not found.",
      404,
    );
  }

  return student;
}

function requireInternshipId(student: StudentRecord, expected?: string): string {
  const id = objectIdString(student.internshipId);
  if (!/^[a-f0-9]{24}$/.test(id) || (expected !== undefined && expected !== id)) {
    fail("INTERNSHIP_SELECTION_MISMATCH", "The stored internship reference could not be verified. Refresh your selection or contact support.", 409);
  }
  return id;
}

function getStudentPlan(
  student: StudentRecord,
): InternshipPlanCode | null {
  const code = normalizeInternshipPlanCode(
    student.internshipPlanCode,
  );

  const legacy = normalizeInternshipPlanCode(
    student.internshipPlan,
  );

  if (code && legacy && code !== legacy) {
    return null;
  }

  return code || legacy;
}

function getStudentName(
  student: StudentRecord,
): string {
  return cleanString(student.fullName, 200) || "Student";
}

function getStudentEmail(
  student: StudentRecord,
): string {
  return cleanString(
    student.email,
    254,
  ).toLowerCase();
}

function getStudentInternship(
  student: StudentRecord,
): string {
  return (
    cleanString(student.internshipTrack, 200) ||
    cleanString(student.selectedInternship, 200) ||
    cleanString(student.selectedInternshipDomain, 200) ||
    cleanString(student.internshipDomain, 200)
  );
}

function getStudentPublicId(
  student: StudentRecord,
): string {
  return cleanString(student.studentId, 100);
}

function getSelectionDeadline(
  student: StudentRecord,
): Date | null {
  const deadlines = [toDate(student.internshipSelectionDeadlineAt), toDate(student.selectionWindowEndsAt)].filter((value): value is Date => value !== null);
  const deadline = deadlines.length ? new Date(Math.min(...deadlines.map(value => value.getTime()))) : null;

  const startedAt = toDate(
    student.internshipSelectionWindowStartedAt,
  );

  if (!deadline) {
    return null;
  }

  if (startedAt) {
    const maximumDeadline =
      startedAt.getTime() + SELECTION_DURATION_MS;

    return new Date(
      Math.min(
        deadline.getTime(),
        maximumDeadline,
      ),
    );
  }

  return deadline;
}

function getPaymentRetryDeadline(student: StudentRecord): Date | null {
  const selection = getSelectionDeadline(student);
  const credentials = toDate(student.credentialsExpiresAt);
  const journey = toDate(student.journeyExpiresAt);
  if (!selection || !credentials || (student.journeyExpiresAt && !journey)) return null;
  const issued = toDate(student.credentialsGeneratedAt);
  if (student.flowVersion === 2 && (!issued || issued.getTime() > Date.now() ||
      credentials.getTime() !== issued.getTime() + 72 * 60 * 60 * 1000)) return null;
  return new Date(Math.min(selection.getTime(), credentials.getTime(), journey?.getTime() ?? Infinity));
}

function getCheckoutDeadline(
  student: StudentRecord,
  order?: RazorpayOrder,
): Date | null {
  const candidates: number[] = [];

  const storedExpiry = toDate(
    student.razorpayCheckoutExpiresAt,
  );

  const storedCreation = toDate(
    student.razorpayCheckoutCreatedAt,
  );

  const gatewayCreation = order
    ? fromUnixTimestamp(order.created_at)
    : null;

  const selectionDeadline =
    getSelectionDeadline(student);

  if (storedExpiry) {
    candidates.push(storedExpiry.getTime());
  }

  if (storedCreation) {
    candidates.push(
      storedCreation.getTime() + CHECKOUT_DURATION_MS,
    );
  }

  if (gatewayCreation) {
    candidates.push(
      gatewayCreation.getTime() + CHECKOUT_DURATION_MS,
    );
  }

  if (candidates.length === 0) {
    return null;
  }

  if (selectionDeadline) {
    candidates.push(selectionDeadline.getTime());
  }
  if (student.flowVersion === 2) {
    const retryDeadline = getPaymentRetryDeadline(student);
    if (!retryDeadline) return null;
    candidates.push(retryDeadline.getTime());
  }

  return new Date(Math.min(...candidates));
}

function secondsRemaining(
  deadline: Date | null,
): number {
  return deadline
    ? Math.max(
        0,
        Math.ceil(
          (deadline.getTime() - Date.now()) / 1000,
        ),
      )
    : 0;
}

function assertSelectionWindowOpen(
  student: StudentRecord,
): void {
  const deadline = getSelectionDeadline(student);

  const startedAt = toDate(
    student.internshipSelectionWindowStartedAt,
  );

  if (
    !deadline ||
    student.selectionWindowOpen === false ||
    student.internshipSelectionWindowExpired === true ||
    deadline.getTime() <= Date.now() ||
    (
      startedAt &&
      startedAt.getTime() > Date.now()
    )
  ) {
    fail(
      "SELECTION_WINDOW_CLOSED",
      "The 72-hour internship selection window is closed.",
      403,
    );
  }
}

function assertMainAdminApproval(
  student: StudentRecord,
  requireActive = true,
): void {
  if (
    (requireActive && student.isActive === false) ||
    !toDate(student.adminApprovedAt) || (toDate(student.adminApprovedAt)?.getTime() ?? Infinity) > Date.now() ||
    !/^[a-f0-9]{24}$/i.test(objectIdString(student.adminApprovedBy)) ||
    !cleanString(student.applicationId) ||
    statusString(student.applicationStatus) !== "approved" ||
    statusString(student.adminApprovalStatus) !== "approved"
  ) {
    fail(
      "APPLICATION_NOT_APPROVED",
      "Main Admin application approval is required.",
      403,
    );
  }
}

function assertAssessmentPassed(
  student: StudentRecord,
): void {
  const score = toNumber(
    student.assessmentScore,
  );

  const passingScore = toNumber(
    student.assessmentPassingScore,
  );

  if (
    statusString(student.assessmentStatus) !== "passed" ||
    statusString(student.resultStatus) !== "passed" ||
    !Number.isFinite(score) ||
    !Number.isFinite(passingScore) ||
    score < passingScore ||
    score < 0 ||
    score > ASSESSMENT_CONSTANTS.TOTAL_MARKS ||
    !Number.isSafeInteger(passingScore) || passingScore < 1 || passingScore > ASSESSMENT_CONSTANTS.TOTAL_MARKS ||
    (student.flowVersion !== 2 && passingScore !== ASSESSMENT_CONSTANTS.PASSING_MARKS) ||
    !Number.isSafeInteger(score)
  ) {
    fail(
      "ASSESSMENT_NOT_PASSED",
      "A verified passing assessment result is required.",
      403,
    );
  }
}

function normalizeDomain(value: unknown): string {
  return cleanString(value, 180).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
}

function getVerifiedSelectionDomain(student: StudentRecord): string {
  const applicationDomain = cleanString(student.applicationDomain);
  const assessmentDomain = cleanString(student.selectionAssessmentDomain);
  const domain = applicationDomain || assessmentDomain;
  if (!domain || !assessmentDomain ||
      normalizeAssessmentDomain(domain) !== normalizeAssessmentDomain(assessmentDomain)) {
    fail("SELECTION_IDENTITY_MISMATCH", "Official selection domain evidence is inconsistent.", 409);
  }
  return domain;
}

async function assertOfficialAssessment(student: StudentRecord, checkoutOnly = false): Promise<void> {
  assertMainAdminApproval(student, checkoutOnly);
  assertAssessmentPassed(student);
  const now = new Date();
  if (student.flowVersion === 2) {
    const applicationId = cleanString(student.applicationId, 100);
    const records = await Application.find({ applicationId, flowVersion: 2 }).limit(2).maxTimeMS(8000).lean().exec();
    const application = records[0];
    if (records.length !== 1 || !application || application.status !== "approved" || application.emailVerified !== true ||
        application.applicantId !== student.applicantId || application.studentId !== student.studentId ||
        !/^[a-f0-9]{24}$/i.test(objectIdString(application.approvedBy)) || objectIdString(application.approvedBy) !== objectIdString(student.adminApprovedBy) || toDate(application.approvedAt)?.getTime() !== toDate(student.adminApprovedAt)?.getTime() || !toDate(application.approvedAt) || toDate(application.approvedAt)!.getTime() > now.getTime() ||
        (checkoutOnly && (application.applicantAccessStatus !== "active" || !["pending", "unpaid", "failed"].includes(statusString(application.paymentStatus)) || application.enrollmentReviewStatus !== "not_ready")) ||
        cleanString(application.email).toLowerCase() !== getStudentEmail(student) ||
        normalizeAssessmentDomain(cleanString(application.internshipDomain || application.internshipTrack)) !== normalizeAssessmentDomain(getVerifiedSelectionDomain(student)) ||
        objectIdString(application.selectionAssessmentId) !== objectIdString(student.selectionAssessmentId) ||
        objectIdString(application.selectionAttemptId) !== objectIdString(student.selectionAttemptId) ||
        application.assessmentStatus !== "passed" || application.selectionAssessmentMarks !== toNumber(student.assessmentScore) ||
        application.selectionPassingMarks !== toNumber(student.assessmentPassingScore) ||
        toDate(application.selectionCompletedAt)?.getTime() !== toDate(student.resultDeclaredAt)?.getTime() ||
        objectIdString(application.internshipId) !== requireInternshipId(student) || application.planCode !== getStudentPlan(student)) {
      fail("APPLICATION_PAYMENT_EVIDENCE_MISMATCH", "Main Admin application and plan evidence requires reconciliation.", 409);
    }
  }
  const Attempt = await getAssessmentAttemptModel();
  const attempt = await Attempt.findOne({
    studentId: objectIdString(student._id),
    ...(student.flowVersion === 2
      ? {
          _id: objectIdString(student.selectionAttemptId),
          flowVersion: 2,
        }
      : {}),
  })
    .sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
  if (student.flowVersion === 2) {
    const domainKey = normalizeAssessmentDomain(getVerifiedSelectionDomain(student));
    if (!attempt || !domainKey || !cleanString(student.applicantId) ||
        !/^[a-f0-9]{24}$/i.test(objectIdString(student.selectionAttemptId)) ||
        !/^[a-f0-9]{24}$/i.test(objectIdString(student.selectionAssessmentId)) ||
        attempt.assessmentKind !== "selection" || attempt.applicationId !== student.applicationId ||
        attempt.applicantId !== student.applicantId || attempt.domainKey !== domainKey ||
        objectIdString(attempt.assessmentRef) !== objectIdString(student.selectionAssessmentId) ||
        normalizeAssessmentDomain(cleanString(student.selectionAssessmentDomain)) !== domainKey ||
        normalizeAssessmentDomain(cleanString(student.internshipTrack)) !== domainKey ||
        attempt.passingMarks !== toNumber(student.assessmentPassingScore) || attempt.passed !== true) {
      fail("SELECTION_IDENTITY_MISMATCH", "Official domain assessment evidence is required.", 409);
    }
  }
  const eligibility = attempt ? getVerifiedAssessmentPlanEligibility(attempt, now) : null;
  const deadline = getSelectionDeadline(student);
  const credentialsExpiry = student.flowVersion === 2 ? toDate(student.credentialsExpiresAt) : null;
  const issued = student.flowVersion === 2 ? toDate(student.credentialsGeneratedAt) : null;
  const boundedEligibility = attempt && credentialsExpiry && issued &&
    issued.getTime() <= now.getTime() &&
    credentialsExpiry.getTime() === issued.getTime() + 72 * 60 * 60 * 1000
    ? getVerifiedAssessmentPlanEligibility(attempt, now, credentialsExpiry)
    : null;
  const storedDeadline = toDate(student.internshipSelectionDeadlineAt);
  const allowedDeadlines = [eligibility?.selectionDeadline, boundedEligibility?.selectionDeadline]
    .filter((value): value is Date => value instanceof Date)
    .map(value => value.getTime());
  const declared = toDate(attempt?.resultDeclaredAt);
  const domain = normalizeDomain([student.applicationDomain, student.selectionAssessmentDomain, student.assessmentDomain, student.selectedInternshipDomain, student.internshipDomain, student.selectedDomain, student.internshipTrack].map(value => cleanString(value, 180)).find(Boolean));
  if (!attempt || !eligibility?.selectionDeadline || !deadline || !declared || declared > now ||
      attempt.totalScore !== toNumber(student.assessmentScore) ||
      toDate(student.resultDeclaredAt)?.getTime() !== declared.getTime() ||
      !storedDeadline || !allowedDeadlines.includes(storedDeadline.getTime()) ||
      !allowedDeadlines.includes(deadline.getTime()) || deadline.getTime() > storedDeadline.getTime() ||
      !domain || normalizeDomain(attempt.domain) !== domain ||
      normalizeDomain(getStudentInternship(student)) !== domain) {
    fail("ASSESSMENT_RECORD_CONFLICT", "Your assessment or selected plan could not be validated. Refresh your internship selection before continuing.", 409);
  }
}

function assertStoredPlan(
  student: StudentRecord,
  plan: PaymentPlan,
): void {
  requireInternshipId(student);
  if (getStudentPlan(student) !== plan.code) {
    fail(
      "PLAN_MISMATCH",
      "The selected internship plan does not match the stored plan.",
    );
  }

  if (
    toNumber(student.internshipDurationDays) !==
      plan.durationDays ||
    toNumber(student.internshipDurationMonths) !==
      plan.durationMonths
  ) {
    fail(
      "PLAN_DURATION_MISMATCH",
      "The stored internship duration is invalid.",
    );
  }

  if (
    toNumber(student.paymentAmount) !== plan.amount
  ) {
    fail(
      "PAYMENT_AMOUNT_MISMATCH",
      "The stored payment amount does not match the official plan price.",
    );
  }

  if (
    cleanString(student.paymentCurrency)
      .toUpperCase() !== plan.currency
  ) {
    fail(
      "PAYMENT_CURRENCY_MISMATCH",
      "The stored payment currency is invalid.",
    );
  }
}

function assertStudentEligibleForPayment(
  student: StudentRecord,
  plan: PaymentPlan,
): void {
  assertMainAdminApproval(student);
  assertAssessmentPassed(student);
  assertSelectionWindowOpen(student);
  const retryDeadline = getPaymentRetryDeadline(student);
  if (!retryDeadline || retryDeadline.getTime() <= Date.now()) {
    fail("PAYMENT_RETRY_WINDOW_EXPIRED", "Payment eligibility or initial credentials have expired.", 403);
  }
  assertStoredPlan(student, plan);

  if (student.paymentReconciliationRequired === true || student.razorpayPaymentId || student.paymentVerifiedAt || student.paymentCompletedAt || student.paymentRefundedAt || student.initialCredentialsRevokedAt) {
    fail("PAYMENT_RECONCILIATION_REQUIRED", "Existing payment or revoked credentials prevent checkout.", 409);
  }
  if (student.emailVerified !== true) {
    fail("EMAIL_NOT_VERIFIED", "Email verification is required before payment.", 403);
  }
  const lockedUntil = toDate(student.lockedUntil);
  if (student.loginEnabled !== true || student.accountLocked === true || student.journeyExpired === true ||
      (lockedUntil && lockedUntil.getTime() > Date.now())) {
    fail("APPLICANT_ACCESS_DISABLED", "Applicant access is not available for checkout.", 403);
  }

  if (
    student.internshipApplicationAllowed !== true
  ) {
    fail(
      "INTERNSHIP_NOT_AVAILABLE",
      "Internship selection is not currently available.",
      403,
    );
  }

  if (!getStudentInternship(student)) {
    fail(
      "INTERNSHIP_TRACK_REQUIRED",
      "An internship track must be selected before payment.",
    );
  }

  if (
    ![
      "selected",
      "payment-pending",
    ].includes(statusString(student.internshipStatus))
  ) {
    fail(
      "PAYMENT_NOT_ALLOWED",
      "The student is not currently eligible for internship payment.",
    );
  }

  const paymentStatus = statusString(
    student.paymentStatus,
  );

  if (paymentStatus === "paid") {
    fail(
      "PAYMENT_ALREADY_COMPLETED",
      "The internship payment has already been completed.",
    );
  }

  if (paymentStatus === "refunded") {
    fail(
      "PAYMENT_ALREADY_REFUNDED",
      "This payment has been refunded. Contact support.",
    );
  }

  if (
    !["unpaid", "pending", "failed"].includes(
      paymentStatus,
    )
  ) {
    fail(
      "PAYMENT_STATE_INVALID",
      "The current payment state does not permit checkout.",
    );
  }

  if (student.flowVersion === 2 && statusString(student.studentOpsApprovalStatus) !== "pending") {
    fail("ENROLLMENT_STATE_INVALID", "Enrollment review state does not permit checkout.", 409);
  }
  if (
    statusString(student.studentOpsApprovalStatus) ===
      "approved" ||
    statusString(student.dashboardStatus) === "active" ||
    student.dashboardLoginEnabled === true
  ) {
    fail(
      "STUDENT_ALREADY_ACTIVATED",
      "An activated internship cannot create another payment order.",
    );
  }
}

function validateRazorpayOrder(
  order: RazorpayOrder,
  plan: PaymentPlan,
  student: StudentRecord,
  expectedOrderId?: string,
): void {
  const id = orderId(order);

  if (!ORDER_ID_PATTERN.test(id)) {
    fail(
      "RAZORPAY_ORDER_ID_INVALID",
      "The payment gateway returned an invalid order ID.",
      502,
    );
  }

  if (expectedOrderId && id !== expectedOrderId) {
    fail(
      "RAZORPAY_ORDER_ID_MISMATCH",
      "The gateway returned an unexpected payment order.",
    );
  }

  if (!Number.isSafeInteger(orderAmount(order)) || orderAmount(order) !== plan.amountInPaise) {
    fail(
      "RAZORPAY_AMOUNT_MISMATCH",
      "Gateway order amount verification failed.",
    );
  }

  if (orderCurrency(order) !== plan.currency) {
    fail(
      "RAZORPAY_CURRENCY_MISMATCH",
      "Gateway order currency verification failed.",
    );
  }

  const notes =
    order.notes &&
    typeof order.notes === "object" &&
    !Array.isArray(order.notes)
      ? order.notes as Record<string, unknown>
      : {};

  const selectedId = requireInternshipId(student);
  if (notes.internshipId !== selectedId) {
    fail("RAZORPAY_INTERNSHIP_MISMATCH", "Gateway internship ownership could not be verified. Contact support before retrying.", 409);
  }

  const noteStudentId = cleanString(
    notes.studentId,
    100,
  );

  const noteObjectId = cleanString(
    notes.studentObjectId,
    100,
  );

  const noteApplicationId = cleanString(
    notes.applicationId,
    120,
  );

  const notePlan = normalizeInternshipPlanCode(
    notes.internshipPlanCode ||
    notes.internshipPlan,
  );

  if (
    !noteStudentId ||
    noteStudentId !== getStudentPublicId(student)
  ) {
    fail(
      "RAZORPAY_ORDER_STUDENT_MISMATCH",
      "Payment order ownership could not be verified.",
      403,
    );
  }

  if (
    !noteObjectId ||
    noteObjectId !== objectIdString(student._id)
  ) {
    fail(
      "RAZORPAY_ORDER_OWNER_MISMATCH",
      "Payment order ownership validation failed.",
      403,
    );
  }

  if (
    noteApplicationId !==
    cleanString(student.applicationId, 120)
  ) {
    fail(
      "RAZORPAY_APPLICATION_MISMATCH",
      "The payment order does not belong to this application.",
      403,
    );
  }

  if (student.flowVersion === 2 && (String(notes.flowVersion) !== "2" ||
      notes.applicantId !== student.applicantId || notes.selectionAttemptId !== objectIdString(student.selectionAttemptId) ||
      notes.selectionAssessmentId !== objectIdString(student.selectionAssessmentId))) {
    fail("GATEWAY_SELECTION_MISMATCH", "Gateway selection identity requires Main Admin reconciliation.", 409);
  }
  if (notePlan !== plan.code) {
    fail(
      "RAZORPAY_ORDER_PLAN_MISMATCH",
      "The payment order does not match the selected plan.",
    );
  }
}

function validateGatewayPayment(
  payment: RazorpayPayment,
  expectedOrderId: string,
  expectedPaymentId: string,
  plan: PaymentPlan,
): void {
  if (
    paymentId(payment) !== expectedPaymentId ||
    !PAYMENT_ID_PATTERN.test(paymentId(payment))
  ) {
    fail(
      "RAZORPAY_PAYMENT_ID_MISMATCH",
      "Gateway payment identifier verification failed.",
    );
  }

  if (
    paymentOrderId(payment) !== expectedOrderId
  ) {
    fail(
      "PAYMENT_OWNERSHIP_MISMATCH",
      "The payment does not belong to the expected order.",
    );
  }

  if (
    !Number.isSafeInteger(paymentAmount(payment)) || paymentAmount(payment) !== plan.amountInPaise
  ) {
    fail(
      "PAYMENT_AMOUNT_MISMATCH",
      "Gateway payment amount does not match the official plan price.",
    );
  }

  if (paymentCurrency(payment) !== plan.currency) {
    fail(
      "PAYMENT_CURRENCY_MISMATCH",
      "Gateway payment currency verification failed.",
    );
  }
}

function makePaymentAttempt(
  payment: RazorpayPayment,
): PaymentAttemptRecord {
  const id = paymentId(payment);
  const amountInPaise = paymentAmount(payment);
  const currency = paymentCurrency(payment);
  const gatewayStatus = statusString(payment.status);

  if (
    !PAYMENT_ID_PATTERN.test(id) ||
    !Number.isSafeInteger(amountInPaise) ||
    amountInPaise <= 0 ||
    currency !== INR
  ) {
    fail(
      "PAYMENT_ATTEMPT_INVALID",
      "The gateway payment attempt is invalid.",
    );
  }

  const now = new Date();

  let status: PaymentAttemptRecord["status"] =
    "unknown";

  if (
    gatewayStatus === "refunded" ||
    toNumber(payment.amount_refunded) >= amountInPaise
  ) {
    status = "refunded";
  } else if (
    gatewayStatus === "captured" &&
    payment.captured === true
  ) {
    status = "captured";
  } else if (gatewayStatus === "authorized") {
    status = "authorized";
  } else if (gatewayStatus === "failed") {
    status = "failed";
  } else if (
    ["created", "pending"].includes(gatewayStatus)
  ) {
    status = "pending";
  }

  return {
    paymentId: id,
    status,
    amount: amountInPaise / 100,
    amountInPaise,
    currency,
    method: cleanString(payment.method, 80),
    errorCode: cleanString(payment.error_code, 120),
    errorDescription: cleanString(
      payment.error_description,
      500,
    ),
    errorSource: cleanString(
      payment.error_source,
      100,
    ),
    createdAt:
      fromUnixTimestamp(payment.created_at) || now,
    authorizedAt:
      status === "authorized" ? now : null,
    capturedAt:
      status === "captured"
        ? fromUnixTimestamp(payment.captured_at)
        : null,
    failedAt:
      status === "failed" ? now : null,
    refundedAt:
      status === "refunded" ? now : null,
    updatedAt: now,
  };
}

async function getPaymentLedger(
  order: string,
): Promise<PaymentLedgerRecord | null> {
  const records = await Payment.find({ orderId: order }).limit(2).maxTimeMS(8000).lean().exec();
  if (records.length > 1) fail("PAYMENT_LEDGER_CONFLICT", "Duplicate payment records require Main Admin reconciliation. Do not pay again.", 409);
  return (records[0] ?? null) as unknown as PaymentLedgerRecord | null;
}

function selectionIdentity(student: StudentRecord) {
  if (student.flowVersion !== 2) return {};
  const result = toDate(student.resultDeclaredAt);
  const domain = normalizeAssessmentDomain(getVerifiedSelectionDomain(student));
  const assessmentId = objectIdString(student.selectionAssessmentId);
  const attemptId = objectIdString(student.selectionAttemptId);
  const applicantId = cleanString(student.applicantId, 60);
  assertAssessmentPassed(student);
  if (!result || result.getTime() > Date.now() || !applicantId || !domain ||
      !/^[a-f0-9]{24}$/i.test(assessmentId) || !/^[a-f0-9]{24}$/i.test(attemptId) ||
      normalizeAssessmentDomain(cleanString(student.selectionAssessmentDomain)) !== domain ||
      normalizeAssessmentDomain(getStudentInternship(student)) !== domain) {
    fail("SELECTION_IDENTITY_MISMATCH", "Selection identity could not be verified.", 409);
  }
  return { flowVersion: 2, applicantId, applicationDomain: getVerifiedSelectionDomain(student),
    selectionAssessmentDomain: cleanString(student.selectionAssessmentDomain),
    selectionAssessmentId: assessmentId, selectionAttemptId: attemptId,
    selectionScore: toNumber(student.assessmentScore), selectionPassingMarks: toNumber(student.assessmentPassingScore),
    selectionResultDeclaredAt: result };
}

function ledgerSelectionMatches(ledger: PaymentLedgerRecord, student: StudentRecord): boolean {
  if (student.flowVersion !== 2) return ledger.flowVersion !== 2;
  const identity = selectionIdentity(student);
  return hasPaymentSelectionIdentity(ledger as unknown as IPayment) &&
    ledger.applicantId === identity.applicantId &&
    objectIdString(ledger.selectionAssessmentId) === identity.selectionAssessmentId &&
    objectIdString(ledger.selectionAttemptId) === identity.selectionAttemptId &&
    normalizeAssessmentDomain(ledger.applicationDomain || "") === normalizeAssessmentDomain(identity.applicationDomain || "") &&
    ledger.selectionScore === identity.selectionScore && ledger.selectionPassingMarks === identity.selectionPassingMarks &&
    toDate(ledger.selectionResultDeclaredAt)?.getTime() === identity.selectionResultDeclaredAt?.getTime();
}

function assertLedgerOwnership(
  ledger: PaymentLedgerRecord,
  student: StudentRecord,
  plan: PaymentPlan,
): void {
  if (
    objectIdString(ledger.internshipId) !== requireInternshipId(student) ||
    cleanString(ledger.studentId) !==
      getStudentPublicId(student) ||
    cleanString(ledger.applicationId) !==
      cleanString(student.applicationId) ||
    cleanString(ledger.email).toLowerCase() !== getStudentEmail(student) ||
    !ledgerSelectionMatches(ledger, student) ||
    Boolean(ledger.archivedAt)
  ) {
    fail(
      "PAYMENT_LEDGER_OWNERSHIP_MISMATCH",
      "Payment ledger ownership validation failed.",
      403,
    );
  }

  if (
    normalizeInternshipPlanCode(ledger.planCode) !==
      plan.code ||
    toNumber(ledger.amount) !== plan.amount ||
    cleanString(ledger.currency).toUpperCase() !==
      plan.currency
  ) {
    fail(
      "PAYMENT_LEDGER_PLAN_MISMATCH",
      "The payment ledger does not match the selected plan.",
    );
  }
}

async function assertUniquePayment(
  order: string,
  payment: string,
  student: StudentRecord,
): Promise<void> {
  const [ledgerConflict, studentConflict] =
    await Promise.all([
      Payment.findOne({
        paymentId: payment,
        orderId: { $ne: order },
      })
        .select("_id")
        .lean()
        .exec(),

      StudentModel.findOne({
        _id: { $ne: student._id },
        razorpayPaymentId: payment,
      })
        .select("_id")
        .lean()
        .exec(),
    ]);

  if (ledgerConflict || studentConflict) {
    fail(
      "PAYMENT_ID_ALREADY_LINKED",
      "The payment identifier is already linked to another transaction.",
    );
  }
}

async function persistPendingPaymentLedger(
  input: {
    student: StudentRecord;
    plan: PaymentPlan;
    order: RazorpayOrder;
    receipt: string;
    checkoutExpiresAt: Date;
  },
): Promise<void> {
  const {
    student,
    plan,
    order,
    receipt,
    checkoutExpiresAt,
  } = input;

  const id = orderId(order);
  const studentId = getStudentPublicId(student);

  if (
    !studentId ||
    !ORDER_ID_PATTERN.test(id)
  ) {
    fail(
      "PAYMENT_LEDGER_DATA_INVALID",
      "Payment ledger information is incomplete.",
      500,
    );
  }

  const existing = await getPaymentLedger(id);

  if (existing) {
    assertLedgerOwnership(
      existing,
      student,
      plan,
    );

    if (existing.checkoutClosure || existing.checkoutClosedAt || existing.reconciliationRequired === true || ["pending", "processing", "failed"].includes(statusString(existing.reconciliationStatus))) {
      fail("PAYMENT_RECONCILIATION_REQUIRED", "Existing payment requires reconciliation. Do not pay again.", 409);
    }

    if (
      ["success", "refunded"].includes(
        statusString(existing.status),
      )
    ) {
      fail(
        "PAYMENT_ORDER_FINALIZED",
        "The payment order has already been finalized.",
      );
    }

    const existingExpiry = toDate(
      existing.checkoutExpiresAt,
    );

    const effectiveExpiry = existingExpiry
      ? new Date(
          Math.min(
            existingExpiry.getTime(),
            checkoutExpiresAt.getTime(),
          ),
        )
      : checkoutExpiresAt;

    const result = await Payment.updateOne(
      {
        orderId: id,
        studentId,
        internshipId: requireInternshipId(student),
        status: "pending",
        checkoutClosure: { $in: [null, ""] },
        checkoutClosedAt: null,
        reconciliationRequired: { $ne: true },
      },
      {
        $set: {
          checkoutExpiresAt: effectiveExpiry,
          gatewayOrderStatus: statusString(
            order.status,
          ),
        },
      },
      { runValidators: true },
    ).exec();

    if (result.matchedCount !== 1) {
      fail(
        "PAYMENT_LEDGER_STATE_CHANGED",
        "The payment state changed. Refresh your payment status.",
      );
    }

    return;
  }

  try {
    await Payment.create({
      ...selectionIdentity(student),
      ...(student.flowVersion === 2 ? { credentialsGeneratedAt: toDate(student.credentialsGeneratedAt) } : {}),
      studentName: getStudentName(student),
      studentId,
      applicationId: cleanString(
        student.applicationId,
        120,
      ),
      email: getStudentEmail(student),
      internship: getStudentInternship(student),
      internshipId: requireInternshipId(student),
      planCode: plan.code,
      planName: plan.name,
      planDurationDays: plan.durationDays,
      amount: plan.amount,
      currency: plan.currency,
      status: "pending",
      method: "Razorpay",
      paymentId: "",
      orderId: id,
      attemptGroupId: cleanString(
        student.paymentAttemptGroupId,
        120,
      ),
      checkoutExpiresAt,
      selectionWindowExpiresAt: getSelectionDeadline(student),
      gatewayOrderCreatedAt: fromUnixTimestamp(order.created_at),
      expiredAt: null,
      verifiedAt: null,
      verificationSource: "",
      gatewayOrderStatus: statusString(order.status),
      receiptEmailStatus: "not_required",
      receiptEmailAttempts: 0,
      receiptEmailLastAttemptAt: null,
      receiptEmailSentAt: null,
      receiptEmailError: "",
      paymentAttempts: [],
      auditHistory: [],
      archivedAt: null,
      archivedBy: "",
      totalRefundedAmount: 0,
      totalRefundedAmountInPaise: 0,
      notes: `Razorpay order created. Receipt: ${cleanString(receipt, 100)}`,
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }

    const latest = await getPaymentLedger(id);

    if (!latest) {
      throw error;
    }

    assertLedgerOwnership(
      latest,
      student,
      plan,
    );

    if (statusString(latest.status) !== "pending") {
      fail(
        "PAYMENT_LEDGER_STATE_CHANGED",
        "The payment order is no longer pending.",
      );
    }
  }
}

async function persistPaymentAttempt(
  input: {
    student: StudentRecord;
    plan: PaymentPlan;
    orderId: string;
    payment: RazorpayPayment;
  },
): Promise<void> {
  const {
    student,
    plan,
    orderId: order,
    payment,
  } = input;

  const attempt = makePaymentAttempt(payment);

  if (
    attempt.amountInPaise !== plan.amountInPaise ||
    attempt.currency !== plan.currency ||
    toNumber(payment.amount_refunded) !== 0 ||
    paymentOrderId(payment) !== order
  ) {
    fail(
      "PAYMENT_ATTEMPT_MISMATCH",
      "The payment attempt does not match the stored order.",
    );
  }

  const ledger = await getPaymentLedger(order);

  if (!ledger) {
    fail(
      "PAYMENT_LEDGER_NOT_FOUND",
      "The payment ledger record is unavailable.",
    );
  }

  assertLedgerOwnership(
    ledger,
    student,
    plan,
  );

  if (
    ["success", "refunded"].includes(
      statusString(ledger.status),
    )
  ) {
    return;
  }

  const filter = {
    orderId: order,
    internshipId: requireInternshipId(student),
    studentId: getStudentPublicId(student),
    status: { $nin: ["success", "refunded"] as const },
  };

  const updated = await Payment.updateOne(
    {
      ...filter,
      paymentAttempts: {
        $elemMatch: {
          paymentId: attempt.paymentId,
          status: { $nin: ["captured", "refunded"] as const },
        },
      },
    },
    {
      $set: {
        "paymentAttempts.$.status": attempt.status,
        "paymentAttempts.$.method": attempt.method,
        "paymentAttempts.$.errorCode": attempt.errorCode,
        "paymentAttempts.$.errorDescription":
          attempt.errorDescription,
        "paymentAttempts.$.errorSource":
          attempt.errorSource,
        "paymentAttempts.$.updatedAt":
          attempt.updatedAt,
        gatewayPaymentStatus: attempt.status,
      },
    },
    { runValidators: true },
  ).exec();

  if (updated.matchedCount === 1) {
    return;
  }

  await Payment.updateOne(
    {
      ...filter,
      "paymentAttempts.paymentId": {
        $ne: attempt.paymentId,
      },
    },
    {
      $push: {
        paymentAttempts: {
          $each: [attempt],
          $slice: -MAX_PAYMENT_ATTEMPTS,
        },
      },
      $set: {
        gatewayPaymentStatus: attempt.status,
      },
    },
    { runValidators: true },
  ).exec();
}

async function syncSuccessfulPaymentLedger(
  input: {
    student: StudentRecord;
    plan: PaymentPlan;
    orderId: string;
    payment: RazorpayPayment;
    source: "razorpay_checkout" | "razorpay_webhook";
  },
): Promise<void> {
  const {
    student,
    plan,
    orderId: order,
    payment,
    source,
  } = input;

  const attempt = makePaymentAttempt(payment);
  const id = attempt.paymentId;
  const studentId = getStudentPublicId(student);

  if (
    attempt.status !== "captured" ||
    attempt.amountInPaise !== plan.amountInPaise ||
    paymentOrderId(payment) !== order
  ) {
    fail(
      "PAYMENT_LEDGER_VERIFICATION_INVALID",
      "The captured payment does not match the selected plan.",
    );
  }

  await assertUniquePayment(
    order,
    id,
    student,
  );

  const existing = await getPaymentLedger(order);

  if (!existing) {
    fail(
      "PAYMENT_LEDGER_NOT_FOUND",
      "The captured payment requires ledger reconciliation.",
      503,
    );
  }

  assertLedgerOwnership(
    existing,
    student,
    plan,
  );

  const existingStatus = statusString(
    existing.status,
  );

  if (existingStatus === "refunded") {
    fail(
      "PAYMENT_ALREADY_REFUNDED",
      "The payment has already been refunded.",
    );
  }

  if (existingStatus === "success") {
    if (existing.reconciliationRequired === true || existing.adminReviewStatus === "rejected" || ["pending", "processing", "failed"].includes(statusString(existing.reconciliationStatus))) {
      fail("PAYMENT_RECONCILIATION_REQUIRED", "Main Admin reconciliation is required. Do not pay again.", 409);
    }
    if (cleanString(existing.paymentId) !== id) {
      fail(
        "PAYMENT_LEDGER_FINAL_STATE_CONFLICT",
        "A different payment has already finalized this order.",
      );
    }

    if (!hasVerifiedPaymentEvidence(existing as unknown as IPayment)) {
      fail("PAYMENT_LEDGER_EVIDENCE_INCOMPLETE", "Existing captured payment evidence requires Main Admin reconciliation. Do not pay again.", 409);
    }
    return;
  }

  const attempts = Array.isArray(
    existing.paymentAttempts,
  )
    ? existing.paymentAttempts.filter(
        (item) => item.paymentId !== id,
      )
    : [];

  const verifiedAt = new Date();
  const expiry = toDate(existing.checkoutExpiresAt);
  const capture = fromUnixTimestamp(payment.captured_at);
  const created = toDate(existing.gatewayOrderCreatedAt);
  const selectionExpiry = toDate(existing.selectionWindowExpiresAt);
  const applicantDeadline = student.flowVersion === 2 ? getPaymentRetryDeadline(student) : null;
  const outsideApplicantWindow = student.flowVersion === 2 &&
    (!applicantDeadline || !capture || capture.getTime() >= applicantDeadline.getTime());
  const requiresReview = outsideApplicantWindow || Boolean(existing.checkoutClosure || existing.checkoutClosedAt) || !expiry || !capture || !created || !selectionExpiry || capture < created || capture >= selectionExpiry || capture >= expiry || capture > verifiedAt || attempts.some(item => item.status === "captured" || item.status === "refunded");
  if (existing.reconciliationRequired || ["pending", "processing", "failed"].includes(statusString(existing.reconciliationStatus)) || existing.adminReviewStatus === "rejected") {
    fail("PAYMENT_RECONCILIATION_REQUIRED", "Main Admin reconciliation is required. Do not pay again.", 409);
  }

  try {
    const result = await Payment.updateOne(
      {
        orderId: order,
        studentId,
        internshipId: requireInternshipId(student),
        status: {
          $nin: ["success", "refunded"],
        },
        archivedAt: null,
        reconciliationRequired: { $ne: true },
        reconciliationStatus: { $nin: ["pending", "processing", "failed"] },
        adminReviewStatus: { $ne: "rejected" },
        $or: [
          { paymentId: "" },
          { paymentId: null },
          { paymentId: id },
          { paymentId: { $exists: false } },
        ],
      },
      {
        $set: {
          status: "success",
          method: attempt.method || "Razorpay",
          paymentId: id,
          amount: plan.amount,
          currency: plan.currency,
          planCode: plan.code,
          planName: plan.name,
          planDurationDays: plan.durationDays,
          verifiedAt,
          verificationSource: source,
          gatewayOrderStatus: "paid",
          gatewayPaymentStatus: "captured",
          gatewayPaymentCapturedAt: attempt.capturedAt,
          reconciliationRequired: requiresReview,
          reconciliationStatus: requiresReview ? "pending" : "not_required",
          reconciliationReason: requiresReview ? "Capture time is missing or outside checkout; Main Admin review required." : "",
          adminReviewStatus: "pending",
          receiptEmailStatus: "pending",
          paymentAttempts: [
            ...attempts,
            attempt,
          ].slice(-MAX_PAYMENT_ATTEMPTS),
        },
      },
      { runValidators: true },
    ).exec();

    if (result.matchedCount === 1) {
      return;
    }
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }
  }

  const latest = await getPaymentLedger(order);

  if (
    latest &&
    cleanString(latest.studentId) === studentId &&
    cleanString(latest.paymentId) === id &&
    statusString(latest.status) === "success"
  ) {
    assertLedgerOwnership(latest, student, plan);
    if (latest.reconciliationRequired !== true && latest.adminReviewStatus !== "rejected" && !["pending", "processing", "failed"].includes(statusString(latest.reconciliationStatus)) && hasVerifiedPaymentEvidence(latest as unknown as IPayment)) return;
  }

  fail(
    "PAYMENT_LEDGER_CONFIRMATION_FAILED",
    "The captured payment requires reconciliation. Do not pay again.",
    503,
  );
}

function buildOrderResult(
  input: {
    student: StudentRecord;
    plan: PaymentPlan;
    order: RazorpayOrder;
    keyId: string;
    checkoutExpiresAt: Date;
    reused: boolean;
  },
): PaymentSuccess<CreateOrderData> {
  const {
    student,
    plan,
    order,
    keyId,
    checkoutExpiresAt,
    reused,
  } = input;

  const selectionDeadline =
    getPaymentRetryDeadline(student);

  if (
    !selectionDeadline ||
    checkoutExpiresAt.getTime() <= Date.now()
  ) {
    fail(
      "CHECKOUT_EXPIRED",
      "The payment checkout window has expired.",
    );
  }

  return {
    success: true,
    message: reused
      ? "Existing payment order is ready for checkout."
      : "Payment order created successfully.",
    code: reused
      ? "PAYMENT_ORDER_REUSED"
      : "PAYMENT_ORDER_CREATED",
    data: {
      keyId,
      orderId: orderId(order),
      razorpayOrderId: orderId(order),
      studentId: getStudentPublicId(student),
      internshipId: requireInternshipId(student),
      plan: { ...plan },
      title: getStudentInternship(student),
      receipt: cleanString(order.receipt, 100),
      paymentStatus: "pending",
      checkoutExpiresAt:
        checkoutExpiresAt.toISOString(),
      checkoutExpiresInSeconds:
        secondsRemaining(checkoutExpiresAt),
      selectionDeadlineAt:
        selectionDeadline.toISOString(),
    },
  };
}

async function reuseExistingOrder(
  student: StudentRecord,
  plan: PaymentPlan,
  keyId: string,
): Promise<PaymentSuccess<CreateOrderData> | null> {
  const existingOrderId = cleanString(
    student.razorpayOrderId,
    100,
  );

  if (!existingOrderId) {
    return null;
  }

  if (["cancelled", "failed", "expired", "superseded", "reconciliation-required"].includes(statusString(student.checkoutLifecycleStatus))) {
    fail("CHECKOUT_CLOSED", "This checkout is closed. Confirm its status before starting a new checkout.", 409);
  }

  if (!ORDER_ID_PATTERN.test(existingOrderId)) {
    fail(
      "EXISTING_ORDER_ID_INVALID",
      "The existing payment order requires reconciliation.",
    );
  }

  const order = await razorpayRequest<RazorpayOrder>(
    `/orders/${encodeURIComponent(existingOrderId)}`,
  );

  validateRazorpayOrder(
    order,
    plan,
    student,
    existingOrderId,
  );

  const existingLedger = await getPaymentLedger(existingOrderId);
  if (existingLedger) {
    assertLedgerOwnership(existingLedger, student, plan);
    if (existingLedger.checkoutClosure || existingLedger.checkoutClosedAt || existingLedger.reconciliationRequired || existingLedger.paymentId || existingLedger.verifiedAt || ["pending", "processing", "failed"].includes(statusString(existingLedger.reconciliationStatus)) || statusString(existingLedger.status) !== "pending") {
      fail("PAYMENT_RECONCILIATION_REQUIRED", "This checkout is closed or requires reconciliation. Do not pay again.", 409);
    }
  }
  const gatewayStatus = statusString(order.status);

  if (
    gatewayStatus === "paid" ||
    toNumber(order.amount_paid) !== 0 || toNumber(order.amount_due) !== plan.amountInPaise
  ) {
    fail(
      "EXISTING_ORDER_REQUIRES_RECONCILIATION",
      "A payment exists for this order. Verify the existing payment before continuing.",
    );
  }

  if (
    !["created", "attempted"].includes(gatewayStatus)
  ) {
    fail(
      "EXISTING_ORDER_STATE_INVALID",
      "The existing payment order requires reconciliation.",
    );
  }

  const storedDeadline = getCheckoutDeadline(student, order);
  const retryDeadline = getPaymentRetryDeadline(student);
  const deadline = storedDeadline && retryDeadline ? new Date(Math.min(storedDeadline.getTime(), retryDeadline.getTime())) : null;

  if (
    !deadline ||
    deadline.getTime() <= Date.now()
  ) {
    fail(
      "CHECKOUT_EXPIRED",
      "This checkout has expired. Confirm the previous payment status before starting another checkout.",
    );
  }

  const history = await razorpayRequest<{ count?: unknown; items?: unknown }>(`/orders/${encodeURIComponent(existingOrderId)}/payments?count=100&skip=0`);
  if (!Array.isArray(history.items) || history.items.length >= MAX_PAYMENT_ATTEMPTS || toNumber(history.count) !== history.items.length || history.items.some((item: RazorpayPayment) => statusString(item.status) !== "failed" || item.captured !== false || toNumber(item.amount_refunded) !== 0)) fail("PAYMENT_IN_PROGRESS", "Existing payment must be confirmed before checkout resumes.", 409);
  for (const item of history.items as RazorpayPayment[]) {
    validateGatewayPayment(item, existingOrderId, paymentId(item), plan);
  }
  if (new Set((history.items as RazorpayPayment[]).map(paymentId)).size !== history.items.length) fail("PAYMENT_HISTORY_CONFLICT", "Payment history requires reconciliation.", 409);
  await persistPendingPaymentLedger({
    student,
    plan,
    order,
    receipt: cleanString(order.receipt, 100),
    checkoutExpiresAt: deadline,
  });

  return buildOrderResult({
    student,
    plan,
    order,
    keyId,
    checkoutExpiresAt: deadline,
    reused: true,
  });
}

export async function reconcileUnpaidCheckout(input: {
  studentId: string;
  orderId: string;
  checkoutRevision: number;
  reservationToken: string;
  reason?: "cancelled" | "expired" | "failed";
}): Promise<PaymentResult<{ orderId: string; gatewayOrderCancelled: false; checkoutClosed: true }>> {
  try {
    const studentId = normalizeStudentId(input.studentId);
    if (!studentId || !ORDER_ID_PATTERN.test(input.orderId) || !Number.isSafeInteger(input.checkoutRevision) || input.checkoutRevision < 0 || !input.reservationToken) {
      fail("CHECKOUT_INPUT_INVALID", "Invalid checkout reference.", 400);
    }
    const student = await requireStudent(studentId);
    const locks = StudentModel.db.collection<{ _id: string; token: string }>("payment_order_reservations");
    if (!await locks.findOne({ _id: studentId, token: input.reservationToken })) fail("CHECKOUT_RESERVATION_REQUIRED", "Checkout reservation is required.", 409);
    const plan = getPlan(getStudentPlan(student));
    assertStudentEligibleForPayment(student, plan);
    await assertOfficialAssessment(student, true);
    if (student.razorpayOrderId !== input.orderId || (student.checkoutRevision ?? 0) !== input.checkoutRevision) fail("STALE_CHECKOUT", "Refresh your checkout status.", 409);
    const ledger = await getPaymentLedger(input.orderId);
    if (!ledger) fail("PAYMENT_LEDGER_NOT_FOUND", "Payment ledger requires reconciliation.", 409);
    assertLedgerOwnership(ledger, student, plan);
    if (ledger.attemptGroupId !== student.paymentAttemptGroupId || !ledger.attemptGroupId || ledger.paymentId || ledger.verifiedAt || ledger.reconciliationRequired || ["pending", "processing", "failed"].includes(statusString(ledger.reconciliationStatus)) || !["pending", "failed", "expired"].includes(statusString(ledger.status))) fail("PAYMENT_RECONCILIATION_REQUIRED", "Existing payment requires reconciliation. Do not pay again.", 409);
    const path = `/orders/${encodeURIComponent(input.orderId)}`;
    const order = await razorpayRequest<RazorpayOrder>(path);
    validateRazorpayOrder(order, plan, student, input.orderId);
    const payments = await razorpayRequest<{ count?: unknown; items?: unknown }>(`${path}/payments?count=100&skip=0`);
    if (!Array.isArray(payments.items) || payments.items.length >= MAX_PAYMENT_ATTEMPTS || toNumber(payments.count) !== payments.items.length) fail("PAYMENT_HISTORY_UNCONFIRMED", "Payment history could not be fully verified.", 409);
    const attempts = payments.items.map((item: RazorpayPayment) => {
      validateGatewayPayment(item, input.orderId, paymentId(item), plan);
      if (statusString(item.status) !== "failed" || item.captured !== false || toNumber(item.amount_refunded) !== 0) fail("PAYMENT_IN_PROGRESS", "A payment is pending or captured. Do not pay again.", 409);
      return makePaymentAttempt(item);
    });
    if (new Set(attempts.map(item => item.paymentId)).size !== attempts.length || (ledger.paymentAttempts ?? []).some(item => item.status !== "failed" || !attempts.some(attempt => attempt.paymentId === item.paymentId))) fail("PAYMENT_HISTORY_CONFLICT", "Payment history requires reconciliation.", 409);
    const finalOrder = await razorpayRequest<RazorpayOrder>(path);
    validateRazorpayOrder(finalOrder, plan, student, input.orderId);
    if (![order, finalOrder].every(item => ["created", "attempted"].includes(statusString(item.status)) && toNumber(item.amount_paid) === 0 && toNumber(item.amount_due) === plan.amountInPaise)) fail("PAYMENT_IN_PROGRESS", "Payment status is not safely unpaid.", 409);
    const latest = await requireStudent(studentId);
    if (!await locks.findOne({ _id: studentId, token: input.reservationToken })) fail("CHECKOUT_RESERVATION_REQUIRED", "Checkout reservation was lost.", 409);
    assertStudentEligibleForPayment(latest, plan);
    if (latest.razorpayOrderId !== input.orderId || (latest.checkoutRevision ?? 0) !== input.checkoutRevision || requireInternshipId(latest) !== requireInternshipId(student)) fail("STALE_CHECKOUT", "Checkout changed. Refresh your status.", 409);
    const now = new Date();
    const deadline = getCheckoutDeadline(latest, finalOrder);
    const closure = !deadline || deadline <= now ? "expired" : input.reason === "failed" ? "failed" : "cancelled";
    const updated = await Payment.updateOne({ orderId: input.orderId, studentId, internshipId: requireInternshipId(student), status: { $in: ["pending", "failed", "expired"] }, paymentId: { $in: [null, ""] }, verifiedAt: null, archivedAt: null, reconciliationRequired: { $ne: true }, reconciliationStatus: { $nin: ["pending", "processing", "failed"] }, gatewayPaymentStatus: { $in: [null, "", "failed"] }, paymentAttempts: { $not: { $elemMatch: { status: { $ne: "failed" } } } }, totalRefundedAmountInPaise: 0 }, { $set: { status: closure === "expired" ? "expired" : "failed", checkoutClosure: closure, checkoutClosedAt: now, gatewayClosureCheckedAt: now, checkoutCloseReason: `Local checkout ${closure}; gateway unpaid at verification`, gatewayOrderStatus: statusString(finalOrder.status), gatewayPaymentStatus: attempts.length ? "failed" : "", paymentAttempts: attempts } }, { runValidators: true }).exec();
    if (updated.matchedCount !== 1) fail("CHECKOUT_STATE_CHANGED", "Payment state changed. Refresh before retrying.", 409);
    const closed = await getPaymentLedger(input.orderId);
    if (!closed || !hasClosedUnpaidCheckoutEvidence(closed as unknown as IPayment)) fail("CHECKOUT_CLOSURE_UNCONFIRMED", "Checkout closure could not be confirmed.", 409);
    return { success: true, code: "CHECKOUT_CLOSED", message: "Local checkout closed after gateway verification.", data: { orderId: input.orderId, gatewayOrderCancelled: false, checkoutClosed: true } };
  } catch (error) {
    return errorResult(error);
  }
}

async function assertNoBlockingPriorPayment(student: StudentRecord): Promise<void> {
  const records = await Payment.find({ $or: [{ studentId: { $in: [getStudentPublicId(student), objectIdString(student._id)] } }, { applicationId: cleanString(student.applicationId) }] }).limit(101).maxTimeMS(8000).lean().exec();
  if (records.length > 100) fail("PAYMENT_HISTORY_UNCONFIRMED", "Payment history requires Main Admin review before retrying.", 409);
  if (records.some(record => {
    const ledger = record as unknown as IPayment;
    return !hasClosedUnpaidCheckoutEvidence(ledger) || ledger.studentId !== getStudentPublicId(student) || ledger.applicationId !== cleanString(student.applicationId) || cleanString(ledger.email).toLowerCase() !== getStudentEmail(student);
  })) {
    fail("PAYMENT_RECONCILIATION_REQUIRED", "Previous payment activity must be safely reconciled before checkout.", 409);
  }
  const verifyPrior = async (record: (typeof records)[number]): Promise<void> => {
    const prior = record as unknown as PaymentLedgerRecord;
    const id = cleanString(prior.orderId);
    const plan = getPlan(prior.planCode);
    if (!ORDER_ID_PATTERN.test(id)) fail("PAYMENT_HISTORY_UNCONFIRMED", "Previous order reference is invalid.", 409);
    const path = `/orders/${encodeURIComponent(id)}`;
    const [order, history] = await Promise.all([
      razorpayRequest<RazorpayOrder>(path),
      razorpayRequest<{ count?: unknown; items?: unknown }>(`${path}/payments?count=100&skip=0`),
    ]);
    if (orderId(order) !== id || orderAmount(order) !== plan.amountInPaise || orderCurrency(order) !== plan.currency ||
        !["created", "attempted"].includes(statusString(order.status)) || toNumber(order.amount_paid) !== 0 ||
        toNumber(order.amount_due) !== plan.amountInPaise || !Array.isArray(history.items) ||
        history.items.length >= MAX_PAYMENT_ATTEMPTS || toNumber(history.count) !== history.items.length ||
        history.items.some((item: RazorpayPayment) => paymentOrderId(item) !== id || !PAYMENT_ID_PATTERN.test(paymentId(item)) ||
          paymentAmount(item) !== plan.amountInPaise || paymentCurrency(item) !== plan.currency ||
          statusString(item.status) !== "failed" || item.captured !== false || toNumber(item.amount_refunded) !== 0)) {
      fail("PAYMENT_RECONCILIATION_REQUIRED", "A previous order is no longer confirmed unpaid. Do not pay again.", 409);
    }
  };
  const batchSize = 3;
  for (let offset = 0; offset < records.length; offset += batchSize) {
    await Promise.all(records.slice(offset, offset + batchSize).map(verifyPrior));
  }
}

export async function createPaymentOrder(
  input: CreatePaymentOrderInput,
): Promise<PaymentResult<CreateOrderData>> {
  const studentId = normalizeStudentId(
    input?.studentId,
  );

  if (!studentId) {
    return errorResult(
      new PaymentServiceError(
        "STUDENT_ID_REQUIRED",
        "A valid student ID is required.",
        400,
      ),
    );
  }

  if (orderCreationLocks.has(studentId)) {
    return errorResult(
      new PaymentServiceError(
        "PAYMENT_ORDER_CREATION_IN_PROGRESS",
        "A payment order is already being processed. Please wait.",
        409,
      ),
    );
  }

  orderCreationLocks.add(studentId);
  let reservation: string | null = null;
  let safeToRelease = true;
  try {
    const plan = getPlan(input.plan);

    let student = await requireStudent(studentId);
    const selectedInternshipId = requireInternshipId(student, input.internshipId);

    assertStudentEligibleForPayment(
      student,
      plan,
    );

    await assertOfficialAssessment(student, true);
    const selectedTrack = getStudentInternship(student);

    const requestedTrack = cleanString(input.track, 200);

    if (
      requestedTrack &&
      normalizeDomain(requestedTrack) !== normalizeDomain(selectedTrack)
    ) {
      fail(
        "INTERNSHIP_TRACK_MISMATCH",
        "The requested internship track does not match the stored selection.",
      );
    }

    const { keyId } = getRazorpayConfig();

    const locks = StudentModel.db.collection<{ _id: string; token: string; createdAt: Date; receipt?: string; internshipId?: string; planCode?: InternshipPlanCode; orderId?: string }>("payment_order_reservations");
    const token = crypto.randomUUID();
    try {
      await locks.insertOne({ _id: studentId, token, createdAt: new Date() });
      reservation = token;
    } catch (error) {
      if (isDuplicateKeyError(error)) fail("PAYMENT_ORDER_CREATION_IN_PROGRESS", "An existing order reservation requires confirmation. Contact support if it persists.", 409);
      throw error;
    }
    const reservedStudent = await requireStudent(studentId);
    requireInternshipId(reservedStudent, selectedInternshipId);
    assertStudentEligibleForPayment(reservedStudent, plan);
    await assertOfficialAssessment(reservedStudent, true);
    const existingOrder = await reuseExistingOrder(reservedStudent, plan, keyId);
    if (existingOrder) return existingOrder;
    await assertNoBlockingPriorPayment(reservedStudent);
    student = reservedStudent;
    const receipt = createReceipt(
      studentId,
      plan.code,
    );

    const reservedReceipt = await locks.updateOne({ _id: studentId, token }, { $set: { receipt, internshipId: selectedInternshipId, planCode: plan.code } });
    if (reservedReceipt.matchedCount !== 1) fail("PAYMENT_RESERVATION_LOST", "Checkout reservation could not be confirmed.", 409);
    safeToRelease = false;
    const order = await razorpayRequest<RazorpayOrder>(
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
            studentObjectId: objectIdString(
              student._id,
            ),
            applicationId: cleanString(
              student.applicationId,
              120,
            ),
            internshipId: selectedInternshipId,
            internshipPlan: plan.code,
            internshipPlanCode: plan.code,
            ...(student.flowVersion === 2 ? {
              flowVersion: "2",
              applicantId: cleanString(student.applicantId, 60),
              selectionAttemptId: objectIdString(student.selectionAttemptId),
              selectionAssessmentId: objectIdString(student.selectionAssessmentId),
            } : {}),
          },
        },
      },
    );

    validateRazorpayOrder(
      order,
      plan,
      student,
    );

    if (cleanString(order.receipt, 100) !== receipt || statusString(order.status) !== "created" || toNumber(order.amount_paid) !== 0 || toNumber(order.amount_due) !== plan.amountInPaise) {
      fail("GATEWAY_ORDER_STATE_INVALID", "New order requires reconciliation. Do not pay again.", 409);
    }
    const newOrderId = orderId(order);
    const recordedReservation = await locks.updateOne({ _id: studentId, token }, { $set: { orderId: newOrderId } });
    if (recordedReservation.matchedCount !== 1) fail("PAYMENT_RESERVATION_LOST", "Order requires Main Admin reconciliation. Do not pay again.", 409);

    const gatewayCreatedAt = fromUnixTimestamp(
      order.created_at,
    );

    if (!gatewayCreatedAt || gatewayCreatedAt.getTime() > Date.now() + 60000) {
      fail(
        "RAZORPAY_ORDER_TIMESTAMP_INVALID",
        "The gateway order creation time could not be verified.",
        502,
      );
    }

    const selectionDeadline =
      getPaymentRetryDeadline(student);

    if (!selectionDeadline) {
      fail(
        "SELECTION_WINDOW_CLOSED",
        "The internship selection window is unavailable.",
        403,
      );
    }

    const checkoutExpiresAt = new Date(
      Math.min(
        gatewayCreatedAt.getTime() +
          CHECKOUT_DURATION_MS,
        selectionDeadline.getTime(),
      ),
    );

    if (
      checkoutExpiresAt.getTime() <= Date.now()
    ) {
      fail(
        "CHECKOUT_EXPIRED",
        "The checkout window expired before the order could be created.",
      );
    }

    const latestStudent = await requireStudent(
      studentId,
    );

    assertStudentEligibleForPayment(
      latestStudent,
      plan,
    );
    requireInternshipId(latestStudent, selectedInternshipId);
    await assertOfficialAssessment(latestStudent, true);

    const concurrentOrderId = cleanString(
      latestStudent.razorpayOrderId,
      100,
    );

    if (
      concurrentOrderId &&
      concurrentOrderId !== newOrderId
    ) {
      fail(
        "PAYMENT_ORDER_CONFLICT",
        "Another payment order is already associated with this student.",
      );
    }

    const pending = await markPaymentPending({
      studentId,
      razorpayOrderId: newOrderId,
      amount: plan.amount,
      currency: plan.currency,
    });

    if (!pending.success) {
      fail(
        pending.code || "PAYMENT_PENDING_SAVE_FAILED",
        pending.message || "Unable to save the payment order.",
      );
    }

    const checkoutUpdate =
      await StudentModel.updateOne(
        {
          _id: student._id,
          studentId,
          razorpayOrderId: newOrderId,
          paymentStatus: "pending",
          internshipId: selectedInternshipId,
          internshipPlanCode: plan.code,
          paymentAmount: plan.amount,
          paymentCurrency: plan.currency,
        },
        {
          $set: {
            razorpayCheckoutCreatedAt:
              gatewayCreatedAt,
            razorpayCheckoutExpiresAt:
              checkoutExpiresAt,
          },
        },
        { runValidators: true },
      ).exec();

    if (checkoutUpdate.matchedCount !== 1) {
      fail(
        "PAYMENT_CHECKOUT_SAVE_FAILED",
        "The payment checkout state could not be confirmed.",
        503,
      );
    }

    const refreshedStudent =
      await requireStudent(studentId);

    if (
      cleanString(refreshedStudent.razorpayOrderId) !==
        newOrderId ||
      statusString(refreshedStudent.paymentStatus) !==
        "pending"
    ) {
      fail(
        "PAYMENT_ORDER_STATE_CHANGED",
        "The payment order state changed. Refresh the payment page.",
      );
    }

    requireInternshipId(refreshedStudent, selectedInternshipId);
    await persistPendingPaymentLedger({
      student: refreshedStudent,
      plan,
      order,
      receipt,
      checkoutExpiresAt,
    });

    safeToRelease = true;
    return buildOrderResult({
      student: refreshedStudent,
      plan,
      order,
      keyId,
      checkoutExpiresAt,
      reused: false,
    });
  } catch (error) {
    return errorResult(error);
  } finally {
    if (reservation && safeToRelease) {
      try {
        await StudentModel.db.collection<{ _id: string; token: string }>("payment_order_reservations").deleteOne({ _id: studentId, token: reservation });
      } catch { console.error("[PaymentService] Order reservation cleanup requires review."); }
    }
    orderCreationLocks.delete(studentId);
  }
}

async function commitCapturedPayment(
  input: {
    student: StudentRecord;
    studentId: string;
    orderId: string;
    paymentId: string;
    plan: PaymentPlan;
    signature: string;
  },
): Promise<{
  duplicate: boolean;
  reconciliationRequired: boolean;
}> {
  const {
    student,
    studentId,
    orderId: order,
    paymentId: payment,
    plan,
    signature,
  } = input;

  const latest = await requireStudent(studentId);
  requireInternshipId(latest, requireInternshipId(student));

  assertStoredPlan(latest, plan);
  await assertOfficialAssessment(latest);
  const ledger = await getPaymentLedger(order);
  if (!ledger || cleanString(ledger.paymentId) !== payment || !hasVerifiedPaymentEvidence(ledger as unknown as IPayment)) fail("PAYMENT_RECONCILIATION_REQUIRED", "Verified ledger evidence is required. Do not pay again.", 409);
  assertLedgerOwnership(ledger, latest, plan);
  if (latest.paymentReconciliationRequired === true || toNumber(latest.paymentRefundAmount ?? 0) !== 0) fail("PAYMENT_RECONCILIATION_REQUIRED", "Main Admin reconciliation is required. Do not pay again.", 409);
  const currentStatus = statusString(
    latest.paymentStatus,
  );

  const currentOrder = cleanString(
    latest.razorpayOrderId,
    100,
  );

  const currentPayment = cleanString(
    latest.razorpayPaymentId,
    100,
  );

  if (currentOrder !== order) {
    fail(
      "PAYMENT_ORDER_MISMATCH",
      "The captured payment does not match the student's current order.",
    );
  }

  if (currentStatus === "refunded") {
    fail(
      "PAYMENT_ALREADY_REFUNDED",
      "This payment has already been refunded.",
    );
  }

  if (currentStatus === "paid") {
    if (currentPayment !== payment) {
      fail(
        "ANOTHER_PAYMENT_ALREADY_COMMITTED",
        "Another payment has already been confirmed.",
      );
    }

    if (!toDate(latest.paymentVerifiedAt)) {
      fail(
        "PAYMENT_VERIFICATION_EVIDENCE_MISSING",
        "The existing payment requires reconciliation.",
      );
    }

    if (statusString(latest.operationsSyncStatus) !== "synced") {
      const synced = await recordVerifiedPayment({ studentId, razorpayOrderId: order, razorpayPaymentId: payment, razorpaySignature: signature, amount: plan.amount, currency: plan.currency });
      if (!synced.success || statusString((await requireStudent(studentId)).operationsSyncStatus) !== "synced") return { duplicate: true, reconciliationRequired: true };
    }
    return { duplicate: true, reconciliationRequired: false };
  }

  assertStoredPlan(latest, plan);

  const committed = await recordVerifiedPayment({
    studentId,
    razorpayOrderId: order,
    razorpayPaymentId: payment,
    razorpaySignature: signature,
    amount: plan.amount,
    currency: plan.currency,
  });

  if (committed.success) {
    const synchronized = await requireStudent(studentId);
    if (statusString(synchronized.operationsSyncStatus) !== "synced") return { duplicate: false, reconciliationRequired: true };
    return {
      duplicate: false,
      reconciliationRequired: false,
    };
  }

  const refreshed = await requireStudent(studentId);

  if (
    statusString(refreshed.paymentStatus) === "paid" &&
    cleanString(refreshed.razorpayOrderId) === order &&
    cleanString(refreshed.razorpayPaymentId) === payment &&
    toDate(refreshed.paymentVerifiedAt) && statusString(refreshed.operationsSyncStatus) === "synced"
  ) {
    return {
      duplicate: true,
      reconciliationRequired: false,
    };
  }

  await StudentModel.updateOne(
    {
      _id: student._id,
      studentId,
      razorpayOrderId: order,
      paymentStatus: {
        $in: ["unpaid", "pending", "failed"],
      },
      studentOpsApprovalStatus: {
        $ne: "approved",
      },
      dashboardLoginEnabled: {
        $ne: true,
      },
    },
    {
      $set: {
        paymentReconciliationRequired: true,
        checkoutLifecycleStatus: "reconciliation-required",
        operationsSyncStatus: "failed",
        operationsSyncError:
          "Gateway payment captured. Main Admin reconciliation is required before internship activation.",
      },
    },
    { runValidators: true },
  ).exec();

  return {
    duplicate: false,
    reconciliationRequired: true,
  };
}

export async function verifyPayment(
  input: VerifyPaymentInput,
): Promise<PaymentResult<VerifyPaymentData>> {
  try {
    const studentId = normalizeStudentId(
      input?.studentId,
    );

    const order = cleanString(
      input?.razorpayOrderId,
      100,
    );

    const payment = cleanString(
      input?.razorpayPaymentId,
      100,
    );

    const signature =
      typeof input?.razorpaySignature === "string"
        ? input.razorpaySignature.trim()
        : "";

    if (!studentId) {
      fail(
        "STUDENT_ID_REQUIRED",
        "A valid student ID is required.",
        400,
      );
    }

    if (
      !ORDER_ID_PATTERN.test(order) ||
      !PAYMENT_ID_PATTERN.test(payment)
    ) {
      fail(
        "RAZORPAY_IDENTIFIER_INVALID",
        "Invalid Razorpay order or payment identifier.",
        400,
      );
    }

    if (!SIGNATURE_PATTERN.test(signature)) {
      fail(
        "RAZORPAY_SIGNATURE_INVALID",
        "A valid payment signature is required.",
        400,
      );
    }

    const student = await requireStudent(studentId);

    const selectedInternshipId = requireInternshipId(student, input.internshipId);
    const storedOrder = cleanString(
      student.razorpayOrderId,
      100,
    );

    if (!storedOrder || storedOrder !== order) {
      fail(
        "PAYMENT_ORDER_MISMATCH",
        "The payment order does not belong to this student.",
      );
    }

    if (
      !verifyPaymentSignature(
        storedOrder,
        payment,
        signature,
      )
    ) {
      fail(
        "INVALID_PAYMENT_SIGNATURE",
        "Payment signature verification failed.",
        400,
      );
    }

    const plan = getPlan(
      getStudentPlan(student),
    );

    assertStoredPlan(student, plan);

    const [
      gatewayOrder,
      gatewayPayment,
    ] = await Promise.all([
      razorpayRequest<RazorpayOrder>(
        `/orders/${encodeURIComponent(storedOrder)}`,
      ),
      razorpayRequest<RazorpayPayment>(
        `/payments/${encodeURIComponent(payment)}`,
      ),
    ]);

    validateRazorpayOrder(
      gatewayOrder,
      plan,
      student,
      storedOrder,
    );

    validateGatewayPayment(
      gatewayPayment,
      storedOrder,
      payment,
      plan,
    );

    const ledger = await getPaymentLedger(
      storedOrder,
    );

    if (!ledger) {
      const deadline = getCheckoutDeadline(
        student,
        gatewayOrder,
      );

      if (!deadline) {
        fail(
          "PAYMENT_LEDGER_RECONCILIATION_REQUIRED",
          "The payment ledger requires reconciliation. Do not pay again.",
          503,
        );
      }

      await persistPendingPaymentLedger({
        student,
        plan,
        order: gatewayOrder,
        receipt: cleanString(
          gatewayOrder.receipt,
          100,
        ),
        checkoutExpiresAt: deadline,
      });
    } else {
      assertLedgerOwnership(
        ledger,
        student,
        plan,
      );
    }

    const gatewayStatus = statusString(
      gatewayPayment.status,
    );

    if (gatewayStatus === "failed") {
      await persistPaymentAttempt({
        student,
        plan,
        orderId: storedOrder,
        payment: gatewayPayment,
      });

      fail(
        "PAYMENT_FAILED",
        "The payment failed. Check the active checkout window before retrying.",
        402,
      );
    }

    if (
      gatewayStatus === "refunded" ||
      toNumber(gatewayPayment.amount_refunded) !== 0
    ) {
      await Payment.updateOne({ orderId: storedOrder, studentId }, { $set: { reconciliationRequired: true, reconciliationStatus: "pending", reconciliationReason: "Gateway refund detected; Main Admin review required." } }, { runValidators: true }).exec();
      fail(
        "PAYMENT_REFUNDED",
        "The payment has a refund and requires reconciliation.",
      );
    }

    if (
      gatewayStatus !== "captured" ||
      gatewayPayment.captured !== true
    ) {
      await persistPaymentAttempt({
        student,
        plan,
        orderId: storedOrder,
        payment: gatewayPayment,
      });

      fail(
        "PAYMENT_NOT_CAPTURED",
        "Payment capture is pending. Do not create another payment.",
      );
    }

    if (
      statusString(gatewayOrder.status) !== "paid" ||
      toNumber(gatewayOrder.amount_paid) !==
        plan.amountInPaise ||
      toNumber(gatewayOrder.amount_due) !== 0
    ) {
      fail(
        "RAZORPAY_ORDER_SETTLEMENT_PENDING",
        "The gateway order is awaiting final confirmation. Do not pay again.",
      );
    }

    await assertUniquePayment(
      storedOrder,
      payment,
      student,
    );

    await syncSuccessfulPaymentLedger({
      student,
      plan,
      orderId: storedOrder,
      payment: gatewayPayment,
      source: "razorpay_checkout",
    });

    const confirmedLedger = await getPaymentLedger(storedOrder);
    if (!confirmedLedger || confirmedLedger.reconciliationRequired === true || confirmedLedger.adminReviewStatus === "rejected" || ["pending", "processing", "failed"].includes(statusString(confirmedLedger.reconciliationStatus)) || !hasVerifiedPaymentEvidence(confirmedLedger as unknown as IPayment)) {
      fail("CAPTURED_PAYMENT_RECONCILIATION_REQUIRED", "Payment recorded. Main Admin reconciliation is required. Do not pay again.", 409);
    }
    const currentStudent = await requireStudent(studentId);
    {
      try {
        requireInternshipId(currentStudent, selectedInternshipId);
        assertStoredPlan(currentStudent, plan);
        await assertOfficialAssessment(currentStudent);
      } catch (error) {
        if (!(error instanceof PaymentServiceError)) throw error;
        await Payment.updateOne({ orderId: storedOrder, studentId, paymentId: payment, status: "success" }, { $set: { reconciliationRequired: true, reconciliationStatus: "pending", reconciliationReason: "Captured payment requires assessment evidence reconciliation." } }, { runValidators: true }).exec();
        fail("CAPTURED_PAYMENT_RECONCILIATION_REQUIRED", "Payment captured. Do not pay again. Contact support for reconciliation.", 409);
      }
    }
    requireInternshipId(currentStudent, selectedInternshipId);
    const commit = await commitCapturedPayment({
      student: currentStudent,
      studentId,
      orderId: storedOrder,
      paymentId: payment,
      plan,
      signature,
    }).catch(() => ({ duplicate: false, reconciliationRequired: true }));

    if (commit.reconciliationRequired) {
      await Payment.updateOne({ orderId: storedOrder, studentId, paymentId: payment, status: "success" }, { $set: { reconciliationRequired: true, reconciliationStatus: "pending", reconciliationReason: "Student payment synchronization requires reconciliation." } }, { runValidators: true }).exec();
      fail(
        "CAPTURED_PAYMENT_RECONCILIATION_REQUIRED",
        "Your payment has been captured and recorded. Main Admin reconciliation is required. Do not pay again.",
        409,
      );
    }

    const updated = await requireStudent(studentId);

    const verifiedAt = toDate(
      updated.paymentVerifiedAt,
    );

    if (
      statusString(updated.paymentStatus) !== "paid" ||
      cleanString(updated.razorpayOrderId) !== storedOrder ||
      cleanString(updated.razorpayPaymentId) !== payment ||
      !verifiedAt
    ) {
      fail(
        "PAYMENT_COMMIT_CONFIRMATION_FAILED",
        "The payment was captured but requires student record reconciliation. Do not pay again.",
        503,
      );
    }

    if (updated.flowVersion === 2 && updated.studentOpsApprovalStatus !== "approved" &&
        (updated.studentOpsApprovalStatus !== "pending" || updated.studentOpsStatus !== "pending-review" || updated.dashboardLoginEnabled === true || updated.operationsSyncStatus !== "synced")) {
      await Payment.updateOne({ orderId: storedOrder, studentId, paymentId: payment, status: "success" }, { $set: { reconciliationRequired: true, reconciliationStatus: "pending", reconciliationReason: "Enrollment review synchronization requires Main Admin review." } }, { runValidators: true }).exec();
      fail("ENROLLMENT_REVIEW_SYNC_REQUIRED", "Payment captured. Enrollment review requires reconciliation. Do not pay again.", 409);
    }
    let receipt: ReceiptResult = {
      sent: updated.receiptEmailSent === true,
      configured: true,
    };

    try {
      receipt = await sendPaymentReceipt(
        updated,
        plan,
        storedOrder,
        payment,
      );
    } catch {
      console.error(
        "[PaymentService] Receipt processing requires retry.",
      );
    }

    return {
      success: true,
      message: commit.duplicate
        ? "Payment has already been verified."
        : receipt.sent
          ? "Payment verified successfully. Receipt sent."
          : "Payment verified successfully. Receipt delivery is pending.",
      code: commit.duplicate
        ? "PAYMENT_ALREADY_VERIFIED"
        : "PAYMENT_VERIFIED",
      data: {
        studentId,
        internshipId: requireInternshipId(updated, selectedInternshipId),
        paymentStatus: "paid",
        internshipStatus: cleanString(
          updated.internshipStatus,
        ),
        studentOpsStatus: cleanString(
          updated.studentOpsStatus,
        ),
        razorpayOrderId: storedOrder,
        razorpayPaymentId: payment,
        amount: plan.amount,
        currency: plan.currency,
        verifiedAt: verifiedAt.toISOString(),
        receiptEmailSent: receipt.sent,
        reconciliationRequired: false,
      },
    };
  } catch (error) {
    return errorResult(error);
  }
}

export async function getPaymentStatus(
  studentIdInput: string,
): Promise<PaymentResult<PaymentStatusData>> {
  try {
    const studentId = normalizeStudentId(
      studentIdInput,
    );

    if (!studentId) {
      fail(
        "STUDENT_ID_REQUIRED",
        "A valid student ID is required.",
        400,
      );
    }

    const student = await requireStudent(studentId);

    const selectionDeadline =
      getSelectionDeadline(student);

    const checkoutDeadline =
      getCheckoutDeadline(student);
    const locallyClosed = ["cancelled", "failed", "expired", "superseded"].includes(statusString(student.checkoutLifecycleStatus));

    const paymentStatus = statusString(
      student.paymentStatus,
    );

    const verifiedAt = toDate(
      student.paymentVerifiedAt,
    );

    const plan = getPaymentPlan(
      getStudentPlan(student),
    );

    const verificationSource = statusString(
      student.paymentVerificationSource,
    );

    const ledger = plan && ORDER_ID_PATTERN.test(cleanString(student.razorpayOrderId)) ? await getPaymentLedger(cleanString(student.razorpayOrderId)) : null;
    const paymentVerified = Boolean(
      student.paymentReconciliationRequired !== true && toNumber(student.paymentRefundAmount ?? 0) === 0 && ledger && ledgerSelectionMatches(ledger, student) && ledger.reconciliationRequired !== true && ledger.adminReviewStatus !== "rejected" && /^[a-f0-9]{24}$/.test(objectIdString(student.internshipId)) && objectIdString(ledger.internshipId) === objectIdString(student.internshipId) && normalizeInternshipPlanCode(ledger.planCode) === plan?.code && toNumber(ledger.amount) === plan?.amount && cleanString(ledger.currency).toUpperCase() === plan?.currency && !ledger.archivedAt && !["pending", "processing", "failed"].includes(statusString(ledger.reconciliationStatus)) && hasVerifiedPaymentEvidence(ledger as unknown as IPayment) &&
      cleanString(ledger.studentId) === studentId && cleanString(ledger.applicationId) === cleanString(student.applicationId) &&
      cleanString(ledger.email).toLowerCase() === getStudentEmail(student) && cleanString(ledger.paymentId) === cleanString(student.razorpayPaymentId) &&
      plan &&
      paymentStatus === "paid" &&
      toNumber(student.internshipDurationDays) === plan.durationDays &&
      toNumber(student.internshipDurationMonths) === plan.durationMonths &&
      verificationSource === statusString(ledger.verificationSource) &&
      verifiedAt &&
      verifiedAt.getTime() <= Date.now() &&
      ORDER_ID_PATTERN.test(
        cleanString(student.razorpayOrderId),
      ) &&
      PAYMENT_ID_PATTERN.test(
        cleanString(student.razorpayPaymentId),
      ) &&
      toNumber(student.paymentAmount) === plan.amount &&
      cleanString(student.paymentCurrency)
        .toUpperCase() === plan.currency &&
      [
        "razorpay_checkout",
        "razorpay_webhook",
        "admin_reconciliation",
      ].includes(verificationSource),
    );

    const amount = toNumber(student.paymentAmount);

    return {
      success: true,
      message: "Payment status fetched successfully.",
      code: "PAYMENT_STATUS_FETCHED",
      data: {
        studentId,
        internshipId: /^[a-f0-9]{24}$/.test(objectIdString(student.internshipId)) ? objectIdString(student.internshipId) : "",
        paymentStatus: student.paymentReconciliationRequired === true || ledger?.reconciliationRequired === true || (ledger && ["pending", "processing", "failed"].includes(statusString(ledger.reconciliationStatus))) || (ledger && statusString(ledger.status) === "success" && !paymentVerified) || (paymentStatus === "paid" && !paymentVerified) ? "reconciliation-required" : paymentStatus,
        paymentAmount:
          Number.isFinite(amount) && amount >= 0
            ? amount
            : 0,
        paymentCurrency:
          cleanString(student.paymentCurrency)
            .toUpperCase() || INR,
        razorpayOrderId: cleanString(
          student.razorpayOrderId,
          100,
        ),
        razorpayPaymentId: cleanString(
          student.razorpayPaymentId,
          100,
        ),
        internshipPlan:
          getStudentPlan(student) ||
          cleanString(student.internshipPlanCode) ||
          cleanString(student.internshipPlan),
        internshipStatus: cleanString(
          student.internshipStatus,
        ),
        studentOpsStatus: cleanString(student.studentOpsStatus),
        receiptEmailSent:
          student.receiptEmailSent === true,
        checkoutExpiresAt:
          checkoutDeadline?.toISOString() || null,
        checkoutExpired:
          paymentStatus !== "paid" && Boolean(cleanString(student.razorpayOrderId)) &&
          (
            locallyClosed || !checkoutDeadline ||
            checkoutDeadline.getTime() <= Date.now()
          ),
        checkoutExpiresInSeconds:
          paymentStatus === "paid" || locallyClosed
            ? 0
            : secondsRemaining(checkoutDeadline),
        selectionDeadlineAt:
          selectionDeadline?.toISOString() || null,
        selectionWindowExpired:
          student.internshipSelectionWindowExpired ===
            true ||
          !selectionDeadline ||
          selectionDeadline.getTime() <= Date.now(),
        paymentRetryDeadlineAt: getPaymentRetryDeadline(student)?.toISOString() ?? null,
        paymentRetryRemainingSeconds: secondsRemaining(getPaymentRetryDeadline(student)),
        paymentVerified,
        studentOpsApprovalStatus: cleanString(
          student.studentOpsApprovalStatus,
        ),
        dashboardStatus: cleanString(
          student.dashboardStatus,
        ),
        dashboardLoginEnabled:
          paymentVerified && student.isActive !== false && student.accountLocked !== true && !( (toDate(student.lockedUntil)?.getTime() ?? 0) > Date.now()) && student.applicationStatus === "approved" && student.adminApprovalStatus === "approved" && student.studentOpsApprovalStatus === "approved" && student.dashboardStatus === "active" && student.dashboardAccountLocked !== true && student.operationsSyncStatus === "synced" && student.dashboardLoginEnabled === true,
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

  if (
    !email ||
    student.emailVerified !== true ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return {
      sent: false,
      configured: true,
      errorCode: "STUDENT_EMAIL_INVALID",
    };
  }

  if (
    statusString(student.paymentStatus) !== "paid" ||
    cleanString(student.razorpayPaymentId) !== payment ||
    cleanString(student.razorpayOrderId) !== order
  ) {
    return {
      sent: false,
      configured: true,
      errorCode: "PAYMENT_NOT_CONFIRMED",
    };
  }

  const verifiedAt = toDate(
    student.paymentVerifiedAt,
  );

  if (!verifiedAt) {
    return {
      sent: false,
      configured: true,
      errorCode: "PAYMENT_VERIFICATION_MISSING",
    };
  }

  const studentId = getStudentPublicId(student);

  const ledger = await getPaymentLedger(order);

  if (!ledger) {
    return {
      sent: false,
      configured: true,
      errorCode: "PAYMENT_LEDGER_NOT_FOUND",
    };
  }

  assertLedgerOwnership(
    ledger,
    student,
    plan,
  );

  if (
    !hasVerifiedPaymentEvidence(ledger as unknown as IPayment) ||
    cleanString(ledger.paymentId) !== payment
  ) {
    return {
      sent: false,
      configured: true,
      errorCode: "PAYMENT_LEDGER_NOT_CONFIRMED",
    };
  }

  if (
    statusString(ledger.receiptEmailStatus) === "sent" ||
    student.receiptEmailSent === true
  ) {
    return {
      sent: true,
      configured: true,
    };
  }

  const now = new Date();

  const staleBefore = new Date(
    now.getTime() - RECEIPT_RETRY_DELAY_MS,
  );

  const claim = await Payment.findOneAndUpdate(
    {
      orderId: order,
      paymentId: payment,
      studentId,
      status: "success",
      reconciliationRequired: { $ne: true },
      checkoutClosure: { $in: [null, ""] },
      receiptEmailStatus: {
        $in: ["pending", "failed"],
      },
      receiptEmailAttempts: {
        $lt: MAX_RECEIPT_ATTEMPTS,
      },
      $or: [
        { receiptEmailLastAttemptAt: null },
        {
          receiptEmailLastAttemptAt: {
            $exists: false,
          },
        },
        {
          receiptEmailLastAttemptAt: {
            $lte: staleBefore,
          },
        },
      ],
    },
    {
      $set: {
        receiptEmailLastAttemptAt: now,
        receiptEmailError: "",
      },
      $inc: {
        receiptEmailAttempts: 1,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    },
  )
    .select("_id")
    .lean()
    .exec();

  if (!claim) {
    const latest = await getPaymentLedger(order);

    return {
      sent:
        statusString(latest?.receiptEmailStatus) ===
        "sent",
      configured: true,
    };
  }

  try {
    const reviewReady = student.flowVersion === 2 && student.studentOpsApprovalStatus === "pending" && student.studentOpsStatus === "pending-review" && student.operationsSyncStatus === "synced" && student.dashboardStatus === "locked" && student.dashboardLoginEnabled !== true && student.dashboardCredentialsGenerated !== true;
    const result = await sendPaymentReceiptEmail({
      email,
      name: getStudentName(student),
      studentId,
      paymentId: payment,
      orderId: order,
      amount: plan.amount,
      currency: plan.currency,
      plan: plan.name,
      internship: getStudentInternship(student),
      paymentDate: toDate(student.paymentCompletedAt) || verifiedAt,
      reviewReady,
    });
    if (!result.success || !result.messageId) {
      throw new Error("Receipt email acceptance was not confirmed.");
    }
  } catch {
    await Payment.updateOne(
      {
        orderId: order,
        paymentId: payment,
        studentId,
        status: "success",
        receiptEmailStatus: {
          $ne: "sent",
        },
        receiptEmailLastAttemptAt: now,
      },
      {
        $set: {
          receiptEmailStatus: "failed",
          receiptEmailError:
            "Receipt email delivery failed.",
        },
      },
      { runValidators: true },
    ).exec();

    return {
      sent: false,
      configured: true,
      errorCode: "RECEIPT_EMAIL_SEND_FAILED",
    };
  }

  const sentAt = new Date();

  const results = await Promise.allSettled([
    Payment.updateOne(
      {
        orderId: order,
        paymentId: payment,
        studentId,
        status: "success",
      },
      {
        $set: {
          receiptEmailStatus: "sent",
          receiptEmailSentAt: sentAt,
          receiptEmailError: "",
        },
      },
      { runValidators: true },
    ).exec(),

    StudentModel.updateOne(
      {
        _id: student._id,
        studentId,
        paymentStatus: "paid",
        razorpayOrderId: order,
        razorpayPaymentId: payment,
      },
      {
        $set: {
          receiptEmailSent: true,
          receiptEmailSentAt: sentAt,
        },
      },
      { runValidators: true },
    ).exec(),
  ]);

  const persistenceFailed = results.some(
    (result) =>
      result.status === "rejected" ||
      (
        result.status === "fulfilled" &&
        result.value.matchedCount !== 1
      ),
  );

  return {
    sent: true,
    configured: true,
    ...(persistenceFailed
      ? {
          errorCode:
            "RECEIPT_STATUS_RECONCILIATION_REQUIRED",
        }
      : {}),
  };
}

const paymentService = {
  PAYMENT_PLANS,
  normalizeInternshipPlanCode,
  getPaymentPlan,
  createPaymentOrder,
  reconcileUnpaidCheckout,
  verifyPayment,
  getPaymentStatus,
  generatePaymentSignature,
  verifyPaymentSignature,
};

export default paymentService;