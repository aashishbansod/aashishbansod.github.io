import mongoose, {
  Schema,
  type Model,
  type HydratedDocument,
} from "mongoose";
import { INTERNSHIP_PLAN_PRICES, INTERNSHIP_PLAN_PRICES_IN_PAISE } from "./Application";
import { normalizeAssessmentDomain } from "./Assessment";
export type PaymentStatus =
  | "success"
  | "pending"
  | "failed"
  | "refunded"
  | "expired";
export type ReceiptEmailStatus =
  | "pending"
  | "sent"
  | "failed"
  | "not_required";
export type InternshipPlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";
export type LegacyInternshipPlanCode =
  | "1_MONTH"
  | "3_MONTHS"
  | "6_MONTHS"
  | "1 month"
  | "3 months"
  | "6 months";
export type InternshipPlanInput =
  | InternshipPlanCode
  | LegacyInternshipPlanCode;
export type PaymentVerificationSource =
  | "razorpay_checkout"
  | "razorpay_webhook"
  | "admin_reconciliation"
  | "legacy";
export type PaymentAttemptStatus =
  | "created"
  | "authorized"
  | "captured"
  | "failed"
  | "refunded"
  | "pending"
  | "unknown";
export type PaymentAdminAction =
  | "payment_verified"
  | "payment_reconciled"
  | "payment_refunded"
  | "payment_archived"
  | "payment_unarchived"
  | "payment_edited"
  | "payment_status_changed"
  | "receipt_resend"
  | "manual_review"
  | "payment_note_updated";
export type PaymentAdminReviewStatus =
  | "not_required"
  | "pending"
  | "approved"
  | "rejected";
export type PaymentReconciliationStatus =
  | "not_required"
  | "pending"
  | "processing"
  | "completed"
  | "failed";
export interface PaymentPlan {
  code: InternshipPlanCode;
  name: string;
  durationDays: number;
  amount: number;
  amountInPaise: number;
}
export const PAYMENT_PLAN_CONFIG: Record<
  InternshipPlanCode,
  PaymentPlan
> = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    name: "1 Month",
    durationDays: 30,
    amount: INTERNSHIP_PLAN_PRICES.ONE_MONTH,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.ONE_MONTH,
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationDays: 90,
    amount: INTERNSHIP_PLAN_PRICES.THREE_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.THREE_MONTHS,
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationDays: 180,
    amount: INTERNSHIP_PLAN_PRICES.SIX_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.SIX_MONTHS,
  },
};
Object.freeze(PAYMENT_PLAN_CONFIG.ONE_MONTH);
Object.freeze(PAYMENT_PLAN_CONFIG.THREE_MONTHS);
Object.freeze(PAYMENT_PLAN_CONFIG.SIX_MONTHS);
Object.freeze(PAYMENT_PLAN_CONFIG);
export const PAYMENT_FLOW_LIMITS = Object.freeze({
  CHECKOUT_DURATION_MINUTES: 10,
  CHECKOUT_DURATION_MS: 600000,
  SELECTION_WINDOW_HOURS: 72,
  SELECTION_WINDOW_MS: 259200000,
  MAX_PAYMENT_ATTEMPTS: 100,
  MAX_AUDIT_ENTRIES: 100,
  MAX_RECEIPT_ATTEMPTS: 1000,
  MAX_AMOUNT: 10000000,
  MAX_AUDIT_VALUE_SIZE: 10000,
});
const PAYMENT_STATUSES: PaymentStatus[] = [
  "success",
  "pending",
  "failed",
  "refunded",
  "expired",
];
const RECEIPT_EMAIL_STATUSES: ReceiptEmailStatus[] = [
  "pending",
  "sent",
  "failed",
  "not_required",
];
const ATTEMPT_STATUSES: PaymentAttemptStatus[] = [
  "created",
  "authorized",
  "captured",
  "failed",
  "refunded",
  "pending",
  "unknown",
];
const VERIFICATION_SOURCES: PaymentVerificationSource[] = [
  "razorpay_checkout",
  "razorpay_webhook",
  "admin_reconciliation",
  "legacy",
];
const ADMIN_REVIEW_STATUSES: PaymentAdminReviewStatus[] = [
  "not_required",
  "pending",
  "approved",
  "rejected",
];
const RECONCILIATION_STATUSES: PaymentReconciliationStatus[] = [
  "not_required",
  "pending",
  "processing",
  "completed",
  "failed",
];
const PLAN_CODES: InternshipPlanCode[] = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RAZORPAY_ORDER_PATTERN = /^order_[A-Za-z0-9]{1,80}$/;
const RAZORPAY_PAYMENT_PATTERN = /^pay_[A-Za-z0-9]{1,80}$/;
const RAZORPAY_REFUND_PATTERN = /^rfnd_[A-Za-z0-9]{1,80}$/;
export function normalizePaymentPlanCode(
  value: unknown,
): InternshipPlanCode | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  switch (normalized) {
    case "ONE_MONTH":
    case "ONE_MONTHS":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
      return "ONE_MONTH";
    case "THREE_MONTHS":
    case "THREE_MONTH":
    case "3_MONTHS":
    case "3_MONTH":
    case "3M":
      return "THREE_MONTHS";
    case "SIX_MONTHS":
    case "SIX_MONTH":
    case "6_MONTHS":
    case "6_MONTH":
    case "6M":
      return "SIX_MONTHS";
    default:
      return null;
  }
}
export function getPaymentPlanConfig(
  value: unknown,
): PaymentPlan | null {
  const code = normalizePaymentPlanCode(value);
  return code
    ? { ...PAYMENT_PLAN_CONFIG[code] }
    : null;
}
export interface IPaymentAuditEntry {
  action: string;
  performedBy: string;
  performedByRole: string;
  reason: string;
  previousValue: Record<string, unknown>;
  newValue: Record<string, unknown>;
  createdAt: Date;
}
export interface IPaymentAttempt {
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
}
export type PaymentCheckoutClosure = "" | "cancelled" | "expired" | "failed" | "superseded";
export interface IPayment {
  flowVersion?: number;
  applicantId?: string;
  applicationDomain?: string;
  selectionAssessmentDomain?: string;
  selectionAssessmentId?: string;
  selectionAttemptId?: string;
  selectionScore?: number;
  selectionPassingMarks?: number;
  selectionResultDeclaredAt?: Date | null;
  checkoutRevision?: number;
  internshipPlanRevision?: number;
  credentialsGeneratedAt?: Date | null;
  checkoutClosedAt?: Date | null;
  checkoutCloseReason?: string;
  checkoutClosure?: PaymentCheckoutClosure;
  gatewayClosureCheckedAt?: Date | null;
  studentName: string;
  studentId: string;
  applicationId?: string;
  email: string;
  internship: string;
  internshipId?: string;
  planCode: InternshipPlanCode | "";
  planName: string;
  planDurationDays: number;
  amount: number;
  currency: string;
  status: PaymentStatus;
  method: string;
  paymentId: string;
  orderId: string;
  attemptGroupId: string;
  paymentAttempts?: IPaymentAttempt[];
  checkoutExpiresAt: Date | null;
  selectionWindowExpiresAt?: Date | null;
  expiredAt: Date | null;
  verifiedAt: Date | null;
  verificationSource: PaymentVerificationSource | "";
  gatewayOrderStatus?: string;
  gatewayPaymentStatus?: string;
  totalRefundedAmount?: number;
  totalRefundedAmountInPaise?: number;
  refundId?: string;
  refundStatus?: string;
  refundedAt?: Date | null;
  notes: string;
  archivedAt: Date | null;
  archivedBy: string;
  receiptEmailStatus: ReceiptEmailStatus;
  receiptEmailSentAt: Date | null;
  receiptEmailLastAttemptAt: Date | null;
  receiptEmailAttempts: number;
  receiptEmailError: string;
  isManuallyEdited: boolean;
  lastEditedAt: Date | null;
  lastEditedBy: string;
  adminReviewStatus?: PaymentAdminReviewStatus;
  adminReviewedAt?: Date | null;
  adminReviewedBy?: string;
  adminReviewReason?: string;
  reconciliationStatus?: PaymentReconciliationStatus;
  reconciliationRequired?: boolean;
  reconciliationReason?: string;
  reconciliationAttempts?: number;
  reconciliationLastAttemptAt?: Date | null;
  reconciledAt?: Date | null;
  reconciledBy?: string;
  gatewayOrderCreatedAt?: Date | null;
  gatewayPaymentCapturedAt?: Date | null;
  auditHistory: IPaymentAuditEntry[];
  createdAt: Date;
  updatedAt: Date;
}
export type PaymentDocument = HydratedDocument<IPayment>;
function isValidAmount(value: number): boolean {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > PAYMENT_FLOW_LIMITS.MAX_AMOUNT
  ) {
    return false;
  }
  const paise = Math.round(value * 100);
  return (
    Number.isSafeInteger(paise) &&
    Math.abs(value * 100 - paise) < 1e-7
  );
}
function isValidNonNegativeAmount(
  value: number,
): boolean {
  return value === 0 || isValidAmount(value);
}
function isValidPaise(value: number): boolean {
  return (
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= PAYMENT_FLOW_LIMITS.MAX_AMOUNT * 100
  );
}
function isValidDate(value: unknown): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}
function isValidOptionalDate(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    isValidDate(value)
  );
}
function isValidInteger(value: number): boolean {
  return Number.isSafeInteger(value);
}
function isSafeAuditValue(value: unknown): boolean {
  if (
    value === null ||
    value === undefined
  ) {
    return true;
  }
  if (
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }
  try {
    const serialized = JSON.stringify(value);
    if (
      typeof serialized !== "string" ||
      Buffer.byteLength(serialized, "utf8") >
        PAYMENT_FLOW_LIMITS.MAX_AUDIT_VALUE_SIZE
    ) {
      return false;
    }
    const parsed: unknown = JSON.parse(serialized);
    const inspect = (
      item: unknown,
      depth: number,
    ): boolean => {
      if (depth > 12) {
        return false;
      }
      if (
        item === null ||
        typeof item !== "object"
      ) {
        return true;
      }
      if (Array.isArray(item)) {
        return item.every((entry) =>
          inspect(entry, depth + 1),
        );
      }
      return Object.entries(
        item as Record<string, unknown>,
      ).every(([key, entry]) => {
        const normalized = key
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");
        if (
          key.startsWith("$") ||
          key.includes(".") ||
          [
            "__proto__",
            "constructor",
            "prototype",
          ].includes(key) ||
          [
            "password",
            "passwordhash",
            "secret",
            "keysecret",
            "razorpaykeysecret",
            "razorpaysignature",
            "authorization",
            "accesstoken",
            "refreshtoken",
            "cvv",
            "cardnumber",
            "otp",
          ].includes(normalized)
        ) {
          return false;
        }
        return inspect(entry, depth + 1);
      });
    };
    return inspect(parsed, 0);
  } catch {
    return false;
  }
}
function optionalText(
  maxlength = 200,
) {
  return {
    type: String,
    trim: true,
    default: "",
    maxlength,
  };
}
function requiredText(
  maxlength = 200,
) {
  return {
    type: String,
    trim: true,
    required: true,
    maxlength,
  };
}
function nullableDate() {
  return {
    type: Date,
    default: null,
    validate: {
      validator: isValidOptionalDate,
      message: "Invalid date value.",
    },
  };
}
function requiredDate() {
  return {
    type: Date,
    required: true,
    default: Date.now,
    validate: {
      validator: isValidDate,
      message: "Invalid date value.",
    },
  };
}
function nonNegativeInteger(
  maximum: number,
  defaultValue = 0,
) {
  return {
    type: Number,
    default: defaultValue,
    min: 0,
    max: maximum,
    validate: {
      validator: isValidInteger,
      message: "Value must be a valid integer.",
    },
  };
}
const auditEntrySchema = new Schema<IPaymentAuditEntry>(
  {
    action: requiredText(80),
    performedBy: requiredText(120),
    performedByRole: optionalText(80),
    reason: optionalText(500),
    previousValue: {
      type: Schema.Types.Mixed,
      default: () => ({}),
      validate: {
        validator: isSafeAuditValue,
        message: "Invalid previous audit value.",
      },
    },
    newValue: {
      type: Schema.Types.Mixed,
      default: () => ({}),
      validate: {
        validator: isSafeAuditValue,
        message: "Invalid new audit value.",
      },
    },
    createdAt: requiredDate(),
  },
  {
    _id: false,
    versionKey: false,
    strict: true,
    minimize: false,
  },
);
const paymentAttemptSchema = new Schema<IPaymentAttempt>(
  {
    paymentId: {
      ...optionalText(100),
      validate: {
        validator: (value: string) =>
          value === "" ||
          RAZORPAY_PAYMENT_PATTERN.test(value),
        message: "Invalid Razorpay payment ID.",
      },
    },
    status: {
      type: String,
      enum: ATTEMPT_STATUSES,
      default: "created",
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
      max: PAYMENT_FLOW_LIMITS.MAX_AMOUNT,
      validate: {
        validator: isValidNonNegativeAmount,
        message: "Invalid payment attempt amount.",
      },
    },
    amountInPaise: {
      type: Number,
      required: true,
      min: 0,
      max: PAYMENT_FLOW_LIMITS.MAX_AMOUNT * 100,
      validate: {
        validator: isValidPaise,
        message: "Invalid payment attempt amount in paise.",
      },
    },
    currency: {
      type: String,
      trim: true,
      uppercase: true,
      default: "INR",
      enum: ["INR"],
      required: true,
    },
    method: optionalText(80),
    errorCode: optionalText(120),
    errorDescription: optionalText(500),
    errorSource: optionalText(100),
    createdAt: requiredDate(),
    authorizedAt: nullableDate(),
    capturedAt: nullableDate(),
    failedAt: nullableDate(),
    refundedAt: nullableDate(),
    updatedAt: requiredDate(),
  },
  {
    _id: true,
    versionKey: false,
    strict: true,
    minimize: false,
  },
);
paymentAttemptSchema.pre(
  "validate",
  function () {
    if (
      Math.round(this.amount * 100) !==
      this.amountInPaise
    ) {
      this.invalidate(
        "amountInPaise",
        "Payment attempt amount values do not match.",
      );
    }
    if (
      [
        "authorized",
        "captured",
        "refunded",
      ].includes(this.status) &&
      !RAZORPAY_PAYMENT_PATTERN.test(this.paymentId)
    ) {
      this.invalidate(
        "paymentId",
        "A gateway payment ID is required.",
      );
    }
    if (
      this.status === "captured" &&
      this.capturedAt != null && !isValidDate(this.capturedAt)
    ) {
      this.invalidate(
        "capturedAt",
        "Invalid capture timestamp.",
      );
    }
    if (
      isValidDate(this.capturedAt) &&
      this.capturedAt.getTime() >
        Date.now() + 60000
    ) {
      this.invalidate(
        "capturedAt",
        "Capture timestamp cannot be in the future.",
      );
    }
  },
);
function validatePaymentAttempts(
  attempts: IPaymentAttempt[],
): boolean {
  if (
    !Array.isArray(attempts) ||
    attempts.length >
      PAYMENT_FLOW_LIMITS.MAX_PAYMENT_ATTEMPTS
  ) {
    return false;
  }
  const paymentIds = new Set<string>();
  for (const attempt of attempts) {
    if (!attempt) {
      return false;
    }
    if (attempt.paymentId) {
      if (
        !RAZORPAY_PAYMENT_PATTERN.test(
          attempt.paymentId,
        ) ||
        paymentIds.has(attempt.paymentId)
      ) {
        return false;
      }
      paymentIds.add(attempt.paymentId);
    }
    if (
      !ATTEMPT_STATUSES.includes(attempt.status) ||
      attempt.currency !== "INR" ||
      !isValidNonNegativeAmount(attempt.amount) ||
      !isValidPaise(attempt.amountInPaise) ||
      Math.round(attempt.amount * 100) !==
        attempt.amountInPaise
    ) {
      return false;
    }
  }
  return true;
}
export function hasPaymentSelectionIdentity(payment: IPayment): boolean {
  if (!payment || typeof payment !== "object" || payment.flowVersion !== 2) return false;
  const domain = normalizeAssessmentDomain(payment.applicationDomain || "");
  const score = payment.selectionScore;
  const threshold = payment.selectionPassingMarks;
  const result = payment.selectionResultDeclaredAt;
  const windowStart = payment.credentialsGeneratedAt ?? result;
  return Boolean(payment.applicantId?.trim() && payment.applicationId?.trim() &&
    /^[a-f0-9]{24}$/i.test(payment.selectionAssessmentId || "") &&
    /^[a-f0-9]{24}$/i.test(payment.selectionAttemptId || "") &&
    domain && domain === normalizeAssessmentDomain(payment.selectionAssessmentDomain || "") &&
    domain === normalizeAssessmentDomain(payment.internship || "") &&
    typeof score === "number" && Number.isInteger(score) && score <= 90 &&
    typeof threshold === "number" && Number.isInteger(threshold) && threshold >= 1 && threshold <= 90 && score >= threshold &&
    isValidDate(result) && result.getTime() > 0 && result.getTime() <= Date.now() &&
    isValidDate(payment.selectionWindowExpiresAt) &&
    isValidDate(windowStart) && windowStart.getTime() <= result.getTime() &&
    payment.selectionWindowExpiresAt.getTime() - windowStart.getTime() === PAYMENT_FLOW_LIMITS.SELECTION_WINDOW_MS &&
    isValidDate(payment.gatewayOrderCreatedAt) && payment.gatewayOrderCreatedAt.getTime() >= result.getTime() &&
    payment.gatewayOrderCreatedAt.getTime() < payment.selectionWindowExpiresAt.getTime() &&
    payment.gatewayOrderCreatedAt.getTime() <= Date.now() + 60000);
}
export const paymentSchema = new Schema<IPayment>(
  {
    flowVersion: { type: Number, enum: [1, 2], immutable: true },
    applicantId: { type: String, trim: true, maxlength: 60, immutable: true },
    applicationDomain: { type: String, trim: true, maxlength: 200, immutable: true },
    selectionAssessmentDomain: { type: String, trim: true, maxlength: 200, immutable: true },
    selectionAssessmentId: { type: String, match: /^[a-f0-9]{24}$/i, immutable: true },
    selectionAttemptId: { type: String, match: /^[a-f0-9]{24}$/i, immutable: true },
    selectionScore: { type: Number, min: 0, max: 90, validate: isValidInteger, immutable: true },
    selectionPassingMarks: { type: Number, min: 1, max: 90, validate: isValidInteger, immutable: true },
    selectionResultDeclaredAt: { type: Date, validate: isValidOptionalDate, immutable: true },
    studentName: optionalText(200),
    studentId: requiredText(200),
    applicationId: {
      ...optionalText(200),
      index: true,
    },
    email: {
      ...optionalText(254),
      lowercase: true,
      validate: {
        validator: (value: string) =>
          value === "" ||
          EMAIL_PATTERN.test(value),
        message: "Invalid payment email address.",
      },
    },
    internship: optionalText(200),
    internshipId: {
      ...optionalText(24),
      lowercase: true,
      validate: { validator: (value: string) => !value || /^[a-f0-9]{24}$/.test(value), message: "Invalid internship ID." },
      index: true,
    },
    planCode: {
      type: String,
      enum: ["", ...PLAN_CODES],
      default: "",
      index: true,
      set: (value: unknown) => {
        if (
          value === "" ||
          value === null ||
          value === undefined
        ) {
          return "";
        }
        return (
          normalizePaymentPlanCode(value) ||
          value
        );
      },
    },
    planName: optionalText(80),
    planDurationDays: nonNegativeInteger(3650),
    amount: {
      type: Number,
      required: true,
      min: 0.01,
      max: PAYMENT_FLOW_LIMITS.MAX_AMOUNT,
      validate: {
        validator: isValidAmount,
        message: "Payment amount must be a valid INR amount.",
      },
    },
    currency: {
      type: String,
      trim: true,
      uppercase: true,
      default: "INR",
      enum: ["INR"],
      required: true,
    },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "pending",
      required: true,
      index: true,
    },
    method: {
      ...optionalText(80),
      default: "Razorpay",
    },
    paymentId: {
      ...optionalText(100),
      validate: {
        validator: (value: string) =>
          value === "" ||
          RAZORPAY_PAYMENT_PATTERN.test(value),
        message: "Invalid Razorpay payment ID.",
      },
    },
    orderId: {
      ...optionalText(100),
      validate: {
        validator: (value: string) =>
          value === "" ||
          RAZORPAY_ORDER_PATTERN.test(value),
        message: "Invalid Razorpay order ID.",
      },
    },
    attemptGroupId: {
      ...optionalText(120),
      index: true,
    },
    paymentAttempts: {
      type: [paymentAttemptSchema],
      default: () => [],
      validate: {
        validator: validatePaymentAttempts,
        message: "Payment attempt history is invalid or duplicated.",
      },
    },
    checkoutExpiresAt: {
      ...nullableDate(),
      index: true,
    },
    selectionWindowExpiresAt: {
      ...nullableDate(),
      index: true,
    },
    checkoutRevision: nonNegativeInteger(Number.MAX_SAFE_INTEGER),
    internshipPlanRevision: nonNegativeInteger(Number.MAX_SAFE_INTEGER),
    credentialsGeneratedAt: { type: Date, validate: isValidOptionalDate, immutable: true },
    checkoutClosedAt: nullableDate(),
    checkoutCloseReason: optionalText(120),
    checkoutClosure: { type: String, enum: ["", "cancelled", "expired", "failed", "superseded"], default: "" },
    gatewayClosureCheckedAt: nullableDate(),
    expiredAt: nullableDate(),
    verifiedAt: nullableDate(),
    verificationSource: {
      type: String,
      enum: ["", ...VERIFICATION_SOURCES],
      default: "",
    },
    gatewayOrderStatus: {
      ...optionalText(80),
      lowercase: true,
    },
    gatewayPaymentStatus: {
      ...optionalText(80),
      lowercase: true,
    },
    gatewayOrderCreatedAt: nullableDate(),
    gatewayPaymentCapturedAt: nullableDate(),
    totalRefundedAmount: {
      type: Number,
      default: 0,
      min: 0,
      max: PAYMENT_FLOW_LIMITS.MAX_AMOUNT,
      validate: {
        validator: isValidNonNegativeAmount,
        message: "Invalid total refunded amount.",
      },
    },
    totalRefundedAmountInPaise: {
      type: Number,
      default: 0,
      min: 0,
      max: PAYMENT_FLOW_LIMITS.MAX_AMOUNT * 100,
      validate: {
        validator: isValidPaise,
        message: "Invalid refunded amount in paise.",
      },
    },
    refundId: {
      ...optionalText(100),
      validate: {
        validator: (value: string) =>
          value === "" ||
          RAZORPAY_REFUND_PATTERN.test(value),
        message: "Invalid Razorpay refund ID.",
      },
    },
    refundStatus: {
      ...optionalText(80),
      lowercase: true,
    },
    refundedAt: nullableDate(),
    notes: optionalText(2000),
    archivedAt: {
      ...nullableDate(),
      index: true,
    },
    archivedBy: optionalText(120),
    receiptEmailStatus: {
      type: String,
      enum: RECEIPT_EMAIL_STATUSES,
      default: "not_required",
      required: true,
      index: true,
    },
    receiptEmailSentAt: nullableDate(),
    receiptEmailLastAttemptAt: nullableDate(),
    receiptEmailAttempts: nonNegativeInteger(
      PAYMENT_FLOW_LIMITS.MAX_RECEIPT_ATTEMPTS,
    ),
    receiptEmailError: {
      ...optionalText(500),
      select: false,
    },
    isManuallyEdited: {
      type: Boolean,
      default: false,
      index: true,
    },
    lastEditedAt: nullableDate(),
    lastEditedBy: optionalText(120),
    adminReviewStatus: {
      type: String,
      enum: ADMIN_REVIEW_STATUSES,
      default: "not_required",
      index: true,
    },
    adminReviewedAt: nullableDate(),
    adminReviewedBy: optionalText(120),
    adminReviewReason: optionalText(500),
    reconciliationStatus: {
      type: String,
      enum: RECONCILIATION_STATUSES,
      default: "not_required",
    },
    reconciliationRequired: {
      type: Boolean,
      default: false,
    },
    reconciliationReason: optionalText(1000),
    reconciliationAttempts: nonNegativeInteger(1000),
    reconciliationLastAttemptAt: nullableDate(),
    reconciledAt: nullableDate(),
    reconciledBy: optionalText(120),
    auditHistory: {
      type: [auditEntrySchema],
      default: () => [],
      validate: {
        validator: (value: IPaymentAuditEntry[]) =>
          Array.isArray(value) &&
          value.length <=
            PAYMENT_FLOW_LIMITS.MAX_AUDIT_ENTRIES,
        message: "Payment audit history exceeds the allowed limit.",
      },
    },
  },
  {
    timestamps: true,
    collection: "payments",
    strict: true,
    minimize: false,
    versionKey: false,
    autoIndex: process.env.NODE_ENV !== "production",
    toJSON: {
      virtuals: false,
    },
    toObject: {
      virtuals: false,
    },
  },
);
paymentSchema.pre(
  "validate",
  function () {
    const now = Date.now();
    if (this.flowVersion === 2) {
      if (!hasPaymentSelectionIdentity(this)) {
        this.invalidate("selectionAttemptId", "Valid domain-wise selection assessment evidence is required.");
      }
      if (!RAZORPAY_ORDER_PATTERN.test(this.orderId || "") || !this.attemptGroupId || !this.studentId || !EMAIL_PATTERN.test(this.email || "") || !/^[a-f0-9]{24}$/.test(this.internshipId || "")) {
        this.invalidate("orderId", "Complete applicant and gateway order identity is required.");
      }
      if (!normalizePaymentPlanCode(this.planCode)) {
        this.invalidate("planCode", "A valid internship plan is required.");
      }
      if (!isValidDate(this.checkoutExpiresAt)) {
        this.invalidate("checkoutExpiresAt", "An official checkout deadline is required.");
      }
    }
    const normalizedPlan = normalizePaymentPlanCode(
      this.planCode,
    );
    const plan = normalizedPlan
      ? PAYMENT_PLAN_CONFIG[normalizedPlan]
      : null;
    const attempts = this.paymentAttempts || [];
    const capturedAttempts = attempts.filter(
      (attempt) =>
        attempt.status === "captured",
    );
    const hasCapturedEvidence =
      capturedAttempts.length > 0 ||
      this.gatewayPaymentStatus === "captured" ||
      this.gatewayOrderStatus === "paid";
    const isFinalPayment =
      this.status === "success" ||
      this.status === "refunded";
    const isNewGatewayPayment =
      this.isNew && Boolean(this.orderId);
    if (isNewGatewayPayment) {
      if (!/^[a-f0-9]{24}$/.test(this.internshipId || "")) this.invalidate("internshipId", "A valid selected internship ID is required.");
      if (!this.attemptGroupId) this.invalidate("attemptGroupId", "A checkout attempt group is required.");
      if (!this.email || !EMAIL_PATTERN.test(this.email)) {
        this.invalidate("email", "A valid student email is required.");
      }
      if (!isValidDate(this.selectionWindowExpiresAt)) {
        this.invalidate("selectionWindowExpiresAt", "An official selection deadline is required.");
      }
      if (!isValidDate(this.gatewayOrderCreatedAt)) {
        this.invalidate("gatewayOrderCreatedAt", "Gateway order creation time is required.");
      }
      if (isValidDate(this.gatewayOrderCreatedAt) && isValidDate(this.selectionWindowExpiresAt)) {
        const created = this.gatewayOrderCreatedAt.getTime();
        const deadline = this.selectionWindowExpiresAt.getTime();
        if (created >= deadline || deadline - created > PAYMENT_FLOW_LIMITS.SELECTION_WINDOW_MS || created > now + 60000) {
          this.invalidate("selectionWindowExpiresAt", "Gateway order is outside the selection window.");
        }
      }
      if (this.status === "pending" && isValidDate(this.checkoutExpiresAt) && this.checkoutExpiresAt.getTime() <= now) {
        this.invalidate("checkoutExpiresAt", "New checkout must have an active payment window.");
      }
    }
    if (!this.isNew && this.isModified("orderId") && !this.orderId) {
      this.invalidate("orderId", "Gateway order identity cannot be cleared.");
    }
    if (
      this.planCode &&
      !normalizedPlan
    ) {
      this.invalidate(
        "planCode",
        "The selected internship plan is invalid.",
      );
    }
    if (
      isNewGatewayPayment &&
      !plan
    ) {
      this.invalidate(
        "planCode",
        "A valid internship plan is required.",
      );
    }
    if (plan) {
      this.planCode = plan.code;
      if (!this.planName) {
        this.planName = plan.name;
      }
      if (!this.planDurationDays) {
        this.planDurationDays =
          plan.durationDays;
      }
      if (
        this.planName !== plan.name
      ) {
        this.invalidate(
          "planName",
          "Plan name does not match the selected plan.",
        );
      }
      if (
        this.planDurationDays !==
        plan.durationDays
      ) {
        this.invalidate(
          "planDurationDays",
          "Plan duration does not match the selected plan.",
        );
      }
      if (
        this.amount !== plan.amount
      ) {
        this.invalidate(
          "amount",
          "Payment amount does not match the official internship plan price.",
        );
      }
    }
    if (
      this.currency !== "INR"
    ) {
      this.invalidate(
        "currency",
        "Only INR payments are supported.",
      );
    }
    if (
      isNewGatewayPayment &&
      !this.applicationId
    ) {
      this.invalidate(
        "applicationId",
        "A valid student application is required.",
      );
    }
    if (
      isNewGatewayPayment &&
      !this.internship
    ) {
      this.invalidate(
        "internship",
        "An internship track is required.",
      );
    }
    if (
      isNewGatewayPayment &&
      this.status === "pending" &&
      !isValidDate(this.checkoutExpiresAt)
    ) {
      this.invalidate(
        "checkoutExpiresAt",
        "Pending gateway payments require a checkout expiry.",
      );
    }
    if (
      isValidDate(this.checkoutExpiresAt) &&
      isValidDate(this.selectionWindowExpiresAt) &&
      this.checkoutExpiresAt.getTime() >
        this.selectionWindowExpiresAt.getTime()
    ) {
      this.invalidate(
        "checkoutExpiresAt",
        "Checkout expiry cannot exceed the internship selection deadline.",
      );
    }
    if (
      isValidDate(this.gatewayOrderCreatedAt) &&
      isValidDate(this.checkoutExpiresAt)
    ) {
      const checkoutDuration =
        this.checkoutExpiresAt.getTime() -
        this.gatewayOrderCreatedAt.getTime();
      if (
        checkoutDuration <= 0 ||
        checkoutDuration >
          PAYMENT_FLOW_LIMITS.CHECKOUT_DURATION_MS
      ) {
        this.invalidate(
          "checkoutExpiresAt",
          "Checkout duration cannot exceed 10 minutes.",
        );
      }
    }
    if (
      this.isNew &&
      this.status === "pending" &&
      isValidDate(this.checkoutExpiresAt) &&
      this.checkoutExpiresAt.getTime() >
        now +
          PAYMENT_FLOW_LIMITS.CHECKOUT_DURATION_MS
    ) {
      this.invalidate(
        "checkoutExpiresAt",
        "Checkout expiry exceeds the allowed payment window.",
      );
    }
    const refundedAmount =
      this.totalRefundedAmount ?? 0;
    const refundedPaise =
      this.totalRefundedAmountInPaise ?? 0;
    if (
      !isValidNonNegativeAmount(refundedAmount) ||
      !isValidPaise(refundedPaise) ||
      Math.round(refundedAmount * 100) !==
        refundedPaise
    ) {
      this.invalidate(
        "totalRefundedAmountInPaise",
        "Refund amount values are inconsistent.",
      );
    }
    if (
      refundedPaise >
      Math.round(this.amount * 100)
    ) {
      this.invalidate(
        "totalRefundedAmountInPaise",
        "The refunded amount cannot exceed the original payment amount.",
      );
    }
    if (
      !validatePaymentAttempts(attempts)
    ) {
      this.invalidate(
        "paymentAttempts",
        "Payment attempt history is invalid.",
      );
    }
    for (const attempt of attempts) {
      if (
        plan &&
        attempt.amountInPaise !==
          plan.amountInPaise
      ) {
        this.invalidate(
          "paymentAttempts",
          "Payment attempt amount does not match the selected plan.",
        );
        break;
      }
    }
    if (this.status === "success" && isValidDate(this.gatewayPaymentCapturedAt) && isValidDate(this.checkoutExpiresAt) && this.gatewayPaymentCapturedAt.getTime() > this.checkoutExpiresAt.getTime() && !(this.verificationSource === "admin_reconciliation" && this.reconciliationStatus === "completed" && this.adminReviewStatus === "approved")) {
      this.reconciliationRequired = true;
      this.reconciliationStatus = "pending";
      this.reconciliationReason = "Capture occurred after checkout expiry; Main Admin reconciliation is required.";
      this.adminReviewStatus = "pending";
    }
    if (this.status === "success" && this.verificationSource !== "legacy") {
      const capture = capturedAttempts.find(attempt => attempt.paymentId === this.paymentId);
      if (!capture || !isValidDate(capture.capturedAt) || !isValidDate(this.gatewayPaymentCapturedAt) || capture.capturedAt.getTime() !== this.gatewayPaymentCapturedAt.getTime() || !isValidDate(this.gatewayOrderCreatedAt) || !isValidDate(this.verifiedAt) || capture.capturedAt.getTime() < this.gatewayOrderCreatedAt.getTime() || capture.capturedAt.getTime() > this.verifiedAt.getTime()) {
        this.reconciliationRequired = true;
        this.reconciliationStatus = "pending";
        this.reconciliationReason = "Incomplete or inconsistent gateway capture evidence requires Main Admin reconciliation.";
        this.adminReviewStatus = "pending";
      }
    }
    if (this.status === "success" && refundedPaise > 0) {
      this.reconciliationRequired = true;
      this.reconciliationStatus = "pending";
      this.reconciliationReason = "Partial refund requires Main Admin reconciliation.";
      this.adminReviewStatus = "pending";
    }
    if (
      capturedAttempts.length > 1
    ) {
      this.reconciliationRequired = true;
      this.reconciliationStatus = "pending";
      this.reconciliationReason =
        "Multiple captured payments require Main Admin reconciliation.";
      this.adminReviewStatus = "pending";
    }
    if (isFinalPayment) {
      if (
        !RAZORPAY_PAYMENT_PATTERN.test(
          this.paymentId || "",
        )
      ) {
        this.invalidate(
          "paymentId",
          "A finalized payment requires a valid Razorpay payment ID.",
        );
      }
      if (
        !isValidDate(this.verifiedAt)
      ) {
        this.invalidate(
          "verifiedAt",
          "Explicit payment verification evidence is required.",
        );
      } else if (
        this.verifiedAt.getTime() >
        now + 60000
      ) {
        this.invalidate(
          "verifiedAt",
          "Payment verification time cannot be in the future.",
        );
      }
      if (
        !this.verificationSource ||
        !VERIFICATION_SOURCES.includes(
          this.verificationSource,
        )
      ) {
        this.invalidate(
          "verificationSource",
          "An explicit payment verification source is required.",
        );
      }
      if (
        this.verificationSource === "legacy" &&
        (
          this.isNew ||
          this.isModified("status") ||
          this.isModified("verificationSource")
        )
      ) {
        this.invalidate(
          "verificationSource",
          "Legacy verification cannot finalize a new payment.",
        );
      }
      if (
        this.verificationSource !== "legacy" &&
        !RAZORPAY_ORDER_PATTERN.test(
          this.orderId || "",
        )
      ) {
        this.invalidate(
          "orderId",
          "A verified Razorpay order ID is required.",
        );
      }
      if (
        this.verificationSource !== "legacy" &&
        !plan
      ) {
        this.invalidate(
          "planCode",
          "A finalized internship payment requires a valid plan.",
        );
      }
      if (
        this.verificationSource ===
          "razorpay_checkout" ||
        this.verificationSource ===
          "razorpay_webhook"
      ) {
        if (
          this.gatewayOrderStatus !== "paid"
        ) {
          this.invalidate(
            "gatewayOrderStatus",
            "The gateway order must be confirmed as paid.",
          );
        }
        if (
          this.status === "success" &&
          this.gatewayPaymentStatus !== "captured"
        ) {
          this.invalidate(
            "gatewayPaymentStatus",
            "The gateway payment must be confirmed as captured.",
          );
        }
        const matchingAttempt = attempts.find(
          (attempt) =>
            attempt.paymentId === this.paymentId,
        );
        if (
          !matchingAttempt ||
          (
            this.status === "success" &&
            matchingAttempt.status !== "captured"
          ) ||
          (
            this.status === "refunded" &&
            ![
              "captured",
              "refunded",
            ].includes(matchingAttempt.status)
          )
        ) {
          this.invalidate(
            "paymentAttempts",
            "A finalized payment requires matching gateway attempt evidence.",
          );
        }
      }
      if (
        this.verificationSource ===
        "admin_reconciliation"
      ) {
        if (
          this.adminReviewStatus !== "approved" ||
          !this.adminReviewedBy ||
          !isValidDate(this.adminReviewedAt) ||
          !this.adminReviewReason
        ) {
          this.invalidate(
            "adminReviewedBy",
            "Administrator identity, review time and reconciliation reason are required.",
          );
        }
      }
    }
    if (
      this.status === "success"
    ) {
      if (
        refundedPaise >=
        Math.round(this.amount * 100)
      ) {
        this.invalidate(
          "status",
          "A fully refunded payment cannot remain successful.",
        );
      }
      if (
        this.receiptEmailStatus === "not_required"
      ) {
        this.receiptEmailStatus = "pending";
      }
      if (
        this.adminReviewStatus === "not_required"
      ) {
        this.adminReviewStatus = "pending";
      }
    }
    if (this.flowVersion === 2 && this.checkoutClosedAt && !this.checkoutClosure) {
      this.invalidate("checkoutClosure", "A closed checkout requires a closure classification.");
    }
    if (this.checkoutClosure) {
      if (!isValidDate(this.checkoutClosedAt) || !this.checkoutCloseReason || !isValidDate(this.gatewayClosureCheckedAt) || this.gatewayClosureCheckedAt.getTime() > now || this.checkoutClosedAt.getTime() > now || this.gatewayClosureCheckedAt.getTime() < this.checkoutClosedAt.getTime()) {
        this.invalidate("checkoutClosure", "Checkout closure requires a timestamp, reason and subsequent gateway check.");
      }
      if (hasCapturedEvidence || this.verifiedAt || attempts.some(attempt => attempt.status === "authorized")) {
        this.reconciliationRequired = true;
        this.reconciliationStatus = "pending";
        this.reconciliationReason = "Gateway payment evidence exists for a closed checkout.";
        this.adminReviewStatus = "pending";
      }
    }
    if (
      this.status === "expired"
    ) {
      if (
        this.paymentId ||
        hasCapturedEvidence ||
        this.verifiedAt
      ) {
        this.invalidate(
          "status",
          "A captured or verified payment cannot be marked expired.",
        );
      }
      if (
        isValidDate(this.checkoutExpiresAt) &&
        this.checkoutExpiresAt.getTime() > now
      ) {
        this.invalidate(
          "checkoutExpiresAt",
          "The checkout window has not expired.",
        );
      }
      if (
        !isValidDate(this.expiredAt)
      ) {
        this.expiredAt = new Date();
      }
      this.receiptEmailStatus = "not_required";
      this.receiptEmailSentAt = null;
    }
    if (
      this.status === "failed"
    ) {
      if (
        hasCapturedEvidence ||
        this.verifiedAt
      ) {
        this.invalidate(
          "status",
          "A captured or verified payment cannot be marked failed.",
        );
      }
      this.receiptEmailStatus = "not_required";
      this.receiptEmailSentAt = null;
    }
    if (
      this.status === "refunded"
    ) {
      if (
        refundedPaise !==
        Math.round(this.amount * 100)
      ) {
        this.invalidate(
          "totalRefundedAmountInPaise",
          "Refunded status requires a confirmed full refund.",
        );
      }
      if (
        !RAZORPAY_REFUND_PATTERN.test(
          this.refundId || "",
        )
      ) {
        this.invalidate(
          "refundId",
          "A valid gateway refund ID is required.",
        );
      }
      if (
        this.refundStatus !== "processed"
      ) {
        this.invalidate(
          "refundStatus",
          "The gateway refund must be confirmed as processed.",
        );
      }
      if (
        !isValidDate(this.refundedAt)
      ) {
        this.invalidate(
          "refundedAt",
          "A confirmed refund timestamp is required.",
        );
      }
    }
    if (
      this.receiptEmailStatus === "sent"
    ) {
      if (
        !isValidDate(this.receiptEmailSentAt)
      ) {
        this.invalidate(
          "receiptEmailSentAt",
          "Receipt delivery requires an explicit sent timestamp.",
        );
      }
      if (
        !isFinalPayment
      ) {
        this.invalidate(
          "receiptEmailStatus",
          "A payment receipt requires a finalized payment.",
        );
      }
    }
    if (
      this.archivedAt &&
      !this.archivedBy
    ) {
      this.invalidate(
        "archivedBy",
        "Administrator identity is required when archiving a payment.",
      );
    }
    if (
      this.isManuallyEdited &&
      (
        !isValidDate(this.lastEditedAt) ||
        !this.lastEditedBy
      )
    ) {
      this.invalidate(
        "lastEditedBy",
        "Manual payment changes require administrator details.",
      );
    }
    if (this.adminReviewStatus === "approved" && this.status !== "success" && this.status !== "refunded") {
      this.invalidate("adminReviewStatus", "Payment approval requires a finalized payment.");
    }
    if (
      this.adminReviewStatus === "approved" ||
      this.adminReviewStatus === "rejected"
    ) {
      if (
        !isValidDate(this.adminReviewedAt) ||
        !this.adminReviewedBy
      ) {
        this.invalidate(
          "adminReviewedBy",
          "Completed payment reviews require administrator details.",
        );
      }
      if (
        this.adminReviewStatus === "rejected" &&
        !this.adminReviewReason
      ) {
        this.invalidate(
          "adminReviewReason",
          "A rejected payment review requires a reason.",
        );
      }
    }
    if (
      this.reconciliationStatus === "completed"
    ) {
      if (
        !isValidDate(this.reconciledAt) ||
        !this.reconciledBy
      ) {
        this.invalidate(
          "reconciledBy",
          "Completed reconciliation requires administrator details.",
        );
      }
      if (this.verificationSource === "admin_reconciliation" && this.adminReviewStatus === "approved" && !this.checkoutClosure && capturedAttempts.length <= 1 && refundedPaise === 0 && isValidDate(this.gatewayPaymentCapturedAt) && capturedAttempts.some(attempt => attempt.paymentId === this.paymentId && isValidDate(attempt.capturedAt) && attempt.capturedAt.getTime() === this.gatewayPaymentCapturedAt!.getTime())) {
        if (this.reconciliationRequired !== false) {
        this.invalidate("reconciliationRequired", "Reconciliation must be explicitly cleared by the authorized reconciliation service.");
      }
      }
    }
    if (
      this.reconciliationStatus === "pending" ||
      this.reconciliationStatus === "processing" ||
      this.reconciliationStatus === "failed"
    ) {
      this.reconciliationRequired = true;
    }
    if (
      this.reconciliationRequired &&
      !this.reconciliationReason
    ) {
      this.invalidate(
        "reconciliationReason",
        "Payment reconciliation requires a reason.",
      );
    }
    if (
      this.auditHistory.length >
      PAYMENT_FLOW_LIMITS.MAX_AUDIT_ENTRIES
    ) {
      this.invalidate(
        "auditHistory",
        "Payment audit history has reached its maximum capacity.",
      );
    }
  },
);
paymentSchema.pre(
  "updateOne",
  function () {
    if (Array.isArray(this.getUpdate())) {
      throw new Error("Payment aggregation pipeline updates are not permitted.");
    }
    this.setOptions({
      runValidators: true,
    });
  },
);
paymentSchema.pre("updateMany", function () {
  throw new Error("Bulk payment ledger updates are not permitted.");
});
paymentSchema.pre(
  "findOneAndUpdate",
  function () {
    if (Array.isArray(this.getUpdate())) {
      throw new Error("Payment aggregation pipeline updates are not permitted.");
    }
    this.setOptions({
      runValidators: true,
    });
  },
);
paymentSchema.pre(
  "replaceOne",
  function () {
    throw new Error("Payment ledger replacement is not permitted.");
  },
);
paymentSchema.pre(
  "findOneAndReplace",
  function () {
    throw new Error("Payment ledger replacement is not permitted.");
  },
);
export function isPaymentCheckoutExpired(
  payment: Pick<
    IPayment,
    "status" | "checkoutExpiresAt" | "checkoutClosure" | "checkoutClosedAt"
  >,
  now = new Date(),
): boolean {
  if (
    payment.status === "success" ||
    payment.status === "refunded"
  ) {
    return false;
  }
  if (
    payment.status === "expired" || payment.status === "failed" || Boolean(payment.checkoutClosure || payment.checkoutClosedAt)
  ) {
    return true;
  }
  return (
    !isValidDate(payment.checkoutExpiresAt) ||
    payment.checkoutExpiresAt.getTime() <=
      now.getTime()
  );
}
export function getPaymentCheckoutRemainingSeconds(
  payment: Pick<
    IPayment,
    "status" | "checkoutExpiresAt" | "checkoutClosure" | "checkoutClosedAt"
  >,
  now = new Date(),
): number {
  if (
    payment.status !== "pending" ||
    Boolean(payment.checkoutClosure || payment.checkoutClosedAt) ||
    !isValidDate(payment.checkoutExpiresAt)
  ) {
    return 0;
  }
  return Math.max(
    0,
    Math.ceil(
      (
        payment.checkoutExpiresAt.getTime() -
        now.getTime()
      ) / 1000,
    ),
  );
}
export function isPaymentSelectionWindowExpired(
  payment: Pick<
    IPayment,
    "selectionWindowExpiresAt"
  >,
  now = new Date(),
): boolean {
  return (
    !isValidDate(
      payment.selectionWindowExpiresAt,
    ) ||
    payment.selectionWindowExpiresAt.getTime() <=
      now.getTime()
  );
}
export function hasVerifiedPaymentEvidence(
  payment: IPayment,
): boolean {
  if (!payment || typeof payment !== "object") return false;
  if (payment.flowVersion === 2 && !hasPaymentSelectionIdentity(payment)) return false;
  if (payment.flowVersion != null && payment.flowVersion !== 1 && payment.flowVersion !== 2) return false;
  const plan = getPaymentPlanConfig(payment.planCode);
  const now = Date.now();
  if (
    !Array.isArray(payment.paymentAttempts) ||
    !validatePaymentAttempts(payment.paymentAttempts) ||
    payment.paymentAttempts.some(attempt => attempt.status === "refunded") ||
    Boolean(payment.refundId || payment.refundedAt) ||
    !["", "none"].includes(payment.refundStatus || "") ||
    (payment.adminReviewStatus === "approved" && (!payment.adminReviewedBy?.trim() || !isValidDate(payment.adminReviewedAt) || payment.adminReviewedAt.getTime() > now)) ||
    !plan ||
    payment.status !== "success" ||
    payment.amount !== plan.amount ||
    payment.planDurationDays !==
      plan.durationDays ||
    payment.currency !== "INR" ||
    !RAZORPAY_ORDER_PATTERN.test(
      payment.orderId,
    ) ||
    !RAZORPAY_PAYMENT_PATTERN.test(
      payment.paymentId,
    ) ||
    !isValidDate(payment.verifiedAt) ||
    payment.verifiedAt.getTime() >
      Date.now() ||
    payment.reconciliationRequired ||
    Boolean(payment.checkoutClosure || payment.checkoutClosedAt) ||
    Boolean(payment.archivedAt) ||
    payment.adminReviewStatus === "rejected" ||
    ["pending", "processing", "failed"].includes(payment.reconciliationStatus || "not_required") ||
    (payment.totalRefundedAmount ?? 0) !== 0 ||
    (payment.totalRefundedAmountInPaise ?? 0) !== 0 ||
    !payment.studentId || !payment.applicationId || !EMAIL_PATTERN.test(payment.email || "") || !payment.internship ||
    !/^[a-f0-9]{24}$/.test(payment.internshipId || "") || !payment.attemptGroupId ||
    payment.planName !== plan.name || !isValidDate(payment.gatewayPaymentCapturedAt) ||
    !isValidDate(payment.selectionWindowExpiresAt) ||
    !isValidDate(payment.checkoutExpiresAt) ||
    !isValidDate(payment.gatewayOrderCreatedAt) ||
    payment.gatewayOrderCreatedAt.getTime() >= payment.selectionWindowExpiresAt.getTime() ||
    payment.selectionWindowExpiresAt.getTime() - payment.gatewayOrderCreatedAt.getTime() > PAYMENT_FLOW_LIMITS.SELECTION_WINDOW_MS ||
    payment.checkoutExpiresAt.getTime() > payment.selectionWindowExpiresAt.getTime() ||
    payment.checkoutExpiresAt.getTime() <= payment.gatewayOrderCreatedAt.getTime() ||
    payment.checkoutExpiresAt.getTime() - payment.gatewayOrderCreatedAt.getTime() > PAYMENT_FLOW_LIMITS.CHECKOUT_DURATION_MS ||
    (payment.paymentAttempts || []).filter(attempt => attempt.status === "captured").length !== 1
  ) {
    return false;
  }
  const matchingCapture = payment.paymentAttempts?.find(attempt => attempt.paymentId === payment.paymentId && attempt.status === "captured");
  if (!matchingCapture || matchingCapture.amount !== plan.amount || matchingCapture.amountInPaise !== plan.amountInPaise || matchingCapture.currency !== "INR" || !isValidDate(matchingCapture.capturedAt) || matchingCapture.capturedAt.getTime() !== payment.gatewayPaymentCapturedAt!.getTime() || matchingCapture.capturedAt.getTime() > payment.verifiedAt.getTime() || matchingCapture.capturedAt.getTime() < payment.gatewayOrderCreatedAt.getTime() || payment.gatewayOrderStatus !== "paid" || payment.gatewayPaymentStatus !== "captured") {
    return false;
  }
  if (
    payment.verificationSource ===
    "admin_reconciliation"
  ) {
    return (
      payment.adminReviewStatus === "approved" &&
      payment.reconciliationStatus === "completed" &&
      isValidDate(payment.reconciledAt) && Boolean(payment.reconciledBy) &&
      Boolean(payment.adminReviewedBy) &&
      Boolean(payment.adminReviewReason) &&
      isValidDate(payment.adminReviewedAt) &&
      payment.adminReviewedAt.getTime() <= now &&
      payment.reconciledAt.getTime() <= now &&
      payment.reconciledAt.getTime() >= payment.adminReviewedAt.getTime() &&
      payment.adminReviewedAt.getTime() >= matchingCapture.capturedAt.getTime()
    );
  }
  if (
    payment.verificationSource !==
      "razorpay_checkout" &&
    payment.verificationSource !==
      "razorpay_webhook"
  ) {
    return false;
  }
  if (matchingCapture.capturedAt.getTime() >= payment.selectionWindowExpiresAt.getTime() || matchingCapture.capturedAt.getTime() > payment.checkoutExpiresAt.getTime()) {
    return false;
  }
  return (
    payment.gatewayOrderStatus === "paid" &&
    payment.gatewayPaymentStatus === "captured" &&
    Boolean(
      payment.paymentAttempts?.some(
        (attempt) =>
          attempt.paymentId === payment.paymentId &&
          attempt.status === "captured" &&
          attempt.amountInPaise ===
            plan.amountInPaise &&
          attempt.currency === "INR",
      ),
    )
  );
}
export function hasClosedUnpaidCheckoutEvidence(payment: IPayment, now = new Date()): boolean {
  if (!payment || !isValidDate(now)) return false;
  if (payment.flowVersion === 2 && !hasPaymentSelectionIdentity(payment)) return false;
  if (payment.flowVersion != null && payment.flowVersion !== 1 && payment.flowVersion !== 2) return false;
  const plan = getPaymentPlanConfig(payment.planCode);
  if (!plan || payment.amount !== plan.amount || payment.currency !== "INR" ||
      payment.planDurationDays !== plan.durationDays || !payment.studentId || !payment.applicationId ||
      !payment.attemptGroupId || !RAZORPAY_ORDER_PATTERN.test(payment.orderId || "") ||
      !EMAIL_PATTERN.test(payment.email || "") || !/^[a-f0-9]{24}$/.test(payment.internshipId || "") ||
      !Array.isArray(payment.paymentAttempts) || !validatePaymentAttempts(payment.paymentAttempts) ||
      !isValidDate(payment.gatewayOrderCreatedAt) || !isValidDate(payment.checkoutExpiresAt) ||
      !isValidDate(payment.selectionWindowExpiresAt) ||
      payment.checkoutExpiresAt.getTime() <= payment.gatewayOrderCreatedAt.getTime() ||
      payment.checkoutExpiresAt.getTime() > payment.selectionWindowExpiresAt.getTime() ||
      payment.checkoutExpiresAt.getTime() - payment.gatewayOrderCreatedAt.getTime() > PAYMENT_FLOW_LIMITS.CHECKOUT_DURATION_MS ||
      payment.gatewayPaymentCapturedAt || payment.adminReviewStatus === "approved" ||
      payment.adminReviewStatus === "rejected") return false;
  return ["cancelled", "expired", "failed", "superseded"].includes(payment.checkoutClosure || "") &&
    ["failed", "expired"].includes(payment.status) &&
    !payment.archivedAt && !payment.paymentId && !payment.verifiedAt &&
    !payment.reconciliationRequired && !requiresPaymentReconciliation(payment) &&
    isValidDate(payment.checkoutClosedAt) && isValidDate(payment.gatewayClosureCheckedAt) &&
    payment.checkoutClosedAt.getTime() >= payment.gatewayOrderCreatedAt.getTime() &&
    payment.checkoutClosedAt.getTime() <= payment.gatewayClosureCheckedAt.getTime() &&
    payment.gatewayClosureCheckedAt.getTime() <= now.getTime() &&
    Boolean(payment.checkoutCloseReason) &&
    ["created", "attempted"].includes(payment.gatewayOrderStatus || "") &&
    (!payment.gatewayPaymentStatus || payment.gatewayPaymentStatus === "failed") &&
    payment.paymentAttempts.every(attempt => attempt.status === "failed" && RAZORPAY_PAYMENT_PATTERN.test(attempt.paymentId) && attempt.amountInPaise === plan.amountInPaise) &&
    (payment.totalRefundedAmountInPaise ?? 0) === 0 &&
    (payment.totalRefundedAmount ?? 0) === 0 &&
    !payment.refundId && !payment.refundedAt &&
    ["", "none"].includes(payment.refundStatus || "");
}
export function canAdminReviewPayment(
  payment: IPayment,
): boolean {
  return (
    !payment.archivedAt &&
    hasVerifiedPaymentEvidence(payment) &&
    [
      "not_required",
      "pending",
    ].includes(
      payment.adminReviewStatus ||
        "not_required",
    )
  );
}
export function requiresPaymentReconciliation(
  payment: IPayment,
): boolean {
  if (
    payment.reconciliationRequired ||
    [
      "pending",
      "processing",
      "failed",
    ].includes(
      payment.reconciliationStatus ||
        "not_required",
    )
  ) {
    return true;
  }
  if (
    payment.status === "success" &&
    !hasVerifiedPaymentEvidence(payment)
  ) {
    return true;
  }
  if (
    payment.status !== "success" &&
    payment.status !== "refunded" &&
    (
      payment.gatewayOrderStatus === "paid" ||
      payment.gatewayPaymentStatus === "captured" ||
      payment.gatewayPaymentStatus === "authorized" ||
      payment.paymentAttempts?.some(
        (attempt) =>
          attempt.status === "captured" || attempt.status === "authorized",
      )
    )
  ) {
    return true;
  }
  return false;
}
paymentSchema.index(
  {
    paymentId: 1,
  },
  {
    name: "uniq_payment_gateway_payment_id_nonempty",
    unique: true,
    partialFilterExpression: {
      paymentId: {
        $type: "string",
        $gt: "",
      },
    },
  },
);
paymentSchema.index(
  {
    orderId: 1,
  },
  {
    name: "uniq_payment_gateway_order_id_nonempty",
    unique: true,
    partialFilterExpression: {
      orderId: {
        $type: "string",
        $gt: "",
      },
    },
  },
);
paymentSchema.index(
  {
    studentId: 1,
    createdAt: -1,
  },
  {
    name: "payments_student_created_at",
  },
);
paymentSchema.index(
  {
    applicationId: 1,
    createdAt: -1,
  },
  {
    name: "payments_application_created_at",
  },
);
paymentSchema.index(
  {
    internshipId: 1,
    status: 1,
  },
  {
    name: "payments_internship_status",
  },
);
paymentSchema.index(
  {
    status: 1,
    createdAt: -1,
  },
  {
    name: "payments_status_created_at",
  },
);
paymentSchema.index(
  {
    status: 1,
    archivedAt: 1,
    createdAt: -1,
  },
  {
    name: "payments_admin_status_archive_created_at",
  },
);
paymentSchema.index(
  {
    receiptEmailStatus: 1,
    createdAt: 1,
  },
  {
    name: "payments_receipt_email_delivery",
  },
);
paymentSchema.index(
  {
    archivedAt: 1,
    createdAt: -1,
  },
  {
    name: "payments_archive_created_at",
  },
);
paymentSchema.index(
  {
    studentId: 1,
    attemptGroupId: 1,
    createdAt: -1,
  },
  {
    name: "payments_student_attempt_group",
  },
);
paymentSchema.index(
  {
    studentId: 1,
    status: 1,
    createdAt: -1,
  },
  {
    name: "payments_student_status_created_at",
  },
);
paymentSchema.index(
  {
    attemptGroupId: 1,
    status: 1,
    createdAt: -1,
  },
  {
    name: "payments_attempt_group_status",
  },
);
paymentSchema.index(
  {
    status: 1,
    checkoutExpiresAt: 1,
  },
  {
    name: "payments_status_checkout_expiry",
  },
);
paymentSchema.index(
  {
    status: 1,
    selectionWindowExpiresAt: 1,
  },
  {
    name: "payments_selection_window_expiry",
  },
);
paymentSchema.index(
  {
    createdAt: -1,
  },
  {
    name: "payments_created_at",
  },
);
paymentSchema.index(
  {
    email: 1,
    createdAt: -1,
  },
  {
    name: "payments_email_created_at",
  },
);
paymentSchema.index(
  {
    verificationSource: 1,
    verifiedAt: -1,
  },
  {
    name: "payments_verification_source_verified_at",
  },
);
paymentSchema.index(
  {
    adminReviewStatus: 1,
    createdAt: -1,
  },
  {
    name: "payments_admin_review_status",
  },
);
paymentSchema.index(
  {
    "paymentAttempts.paymentId": 1,
  },
  {
    name: "payments_attempt_payment_id",
    sparse: true,
  },
);
paymentSchema.index(
  {
    "paymentAttempts.status": 1,
    updatedAt: -1,
  },
  {
    name: "payments_attempt_status_updated_at",
  },
);
paymentSchema.index(
  {
    reconciliationRequired: 1,
    reconciliationStatus: 1,
    updatedAt: 1,
  },
  {
    name: "payments_reconciliation_queue",
  },
);
paymentSchema.index(
  {
    studentId: 1,
    applicationId: 1,
    status: 1,
    createdAt: -1,
  },
  {
    name: "payments_student_application_status",
  },
);
paymentSchema.index(
  { applicationId: 1 },
  {
    name: "uniq_successful_payment_per_application",
    unique: true,
    partialFilterExpression: {
      applicationId: { $type: "string", $gt: "" },
      status: "success",
    },
  },
);
paymentSchema.index({ applicantId: 1, createdAt: -1 }, { name: "payments_applicant_created_at", partialFilterExpression: { flowVersion: 2 } });
paymentSchema.index({ selectionAttemptId: 1, status: 1 }, { name: "payments_selection_attempt_status", partialFilterExpression: { flowVersion: 2 } });
const Payment: Model<IPayment> =
  (
    mongoose.models.Payment as
      | Model<IPayment>
      | undefined
  ) ??
  mongoose.model<IPayment>(
    "Payment",
    paymentSchema,
  );
export default Payment;