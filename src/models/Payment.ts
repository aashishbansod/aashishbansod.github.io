import mongoose, { Schema, type Model } from "mongoose";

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
    amount: 499,
    amountInPaise: 49900,
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationDays: 90,
    amount: 999,
    amountInPaise: 99900,
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationDays: 180,
    amount: 1699,
    amountInPaise: 169900,
  },
};

export function normalizePaymentPlanCode(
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

export interface IPayment {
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

  adminReviewStatus?: "not_required" | "pending" | "approved" | "rejected";
  adminReviewedAt?: Date | null;
  adminReviewedBy?: string;
  adminReviewReason?: string;

  auditHistory: IPaymentAuditEntry[];

  createdAt: Date;
  updatedAt: Date;
}

const MAX_TEXT_LENGTH = 200;
const MAX_EMAIL_LENGTH = 254;
const MAX_AMOUNT = 10_000_000;
const MAX_NOTES_LENGTH = 2000;
const MAX_EMAIL_ERROR_LENGTH = 500;
const MAX_RECEIPT_ATTEMPTS = 1000;
const MAX_AUDIT_ENTRIES = 100;
const MAX_PAYMENT_ATTEMPTS = 100;
const MAX_AUDIT_VALUE_SIZE = 10000;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RAZORPAY_ORDER_PATTERN = /^order_[A-Za-z0-9]+$/;
const RAZORPAY_PAYMENT_PATTERN = /^pay_[A-Za-z0-9]+$/;

const PAYMENT_STATUSES: PaymentStatus[] = [
  "success",
  "pending",
  "failed",
  "refunded",
  "expired",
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

const PLAN_CONFIG: Record<
  InternshipPlanCode,
  {
    name: string;
    days: number;
    amount: number;
    paise: number;
  }
> = {
  ONE_MONTH: {
    name: PAYMENT_PLAN_CONFIG.ONE_MONTH.name,
    days: PAYMENT_PLAN_CONFIG.ONE_MONTH.durationDays,
    amount: PAYMENT_PLAN_CONFIG.ONE_MONTH.amount,
    paise: PAYMENT_PLAN_CONFIG.ONE_MONTH.amountInPaise,
  },
  THREE_MONTHS: {
    name: PAYMENT_PLAN_CONFIG.THREE_MONTHS.name,
    days: PAYMENT_PLAN_CONFIG.THREE_MONTHS.durationDays,
    amount: PAYMENT_PLAN_CONFIG.THREE_MONTHS.amount,
    paise: PAYMENT_PLAN_CONFIG.THREE_MONTHS.amountInPaise,
  },
  SIX_MONTHS: {
    name: PAYMENT_PLAN_CONFIG.SIX_MONTHS.name,
    days: PAYMENT_PLAN_CONFIG.SIX_MONTHS.durationDays,
    amount: PAYMENT_PLAN_CONFIG.SIX_MONTHS.amount,
    paise: PAYMENT_PLAN_CONFIG.SIX_MONTHS.amountInPaise,
  },
};

const auditEntrySchema = new Schema<IPaymentAuditEntry>(
  {
    action: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    performedBy: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    performedByRole: {
      type: String,
      default: "",
      trim: true,
      maxlength: 80,
    },
    reason: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },
    previousValue: {
      type: Schema.Types.Mixed,
      default: {},
      validate: {
        validator: (value: unknown) =>
          isSafeAuditValue(value),
        message: "Invalid previous audit value.",
      },
    },
    newValue: {
      type: Schema.Types.Mixed,
      default: {},
      validate: {
        validator: (value: unknown) =>
          isSafeAuditValue(value),
        message: "Invalid new audit value.",
      },
    },
    createdAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    _id: false,
    versionKey: false,
    strict: true,
  },
);

const paymentAttemptSchema = new Schema<IPaymentAttempt>(
  {
    paymentId: {
      type: String,
      trim: true,
      default: "",
      maxlength: 100,
      validate: {
        validator: (value: string) =>
          value === "" || RAZORPAY_PAYMENT_PATTERN.test(value),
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
      max: MAX_AMOUNT,
    },
    amountInPaise: {
      type: Number,
      required: true,
      min: 0,
      max: MAX_AMOUNT * 100,
      validate: {
        validator: (value: number) =>
          Number.isSafeInteger(value) && value >= 0,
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
    method: {
      type: String,
      trim: true,
      default: "",
      maxlength: 80,
    },
    errorCode: {
      type: String,
      trim: true,
      default: "",
      maxlength: 120,
    },
    errorDescription: {
      type: String,
      trim: true,
      default: "",
      maxlength: 500,
    },
    errorSource: {
      type: String,
      trim: true,
      default: "",
      maxlength: 100,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    authorizedAt: {
      type: Date,
      default: null,
    },
    capturedAt: {
      type: Date,
      default: null,
    },
    failedAt: {
      type: Date,
      default: null,
    },
    refundedAt: {
      type: Date,
      default: null,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    _id: true,
    versionKey: false,
    strict: true,
  },
);

function isSafeAuditValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;

  try {
    const serialized = JSON.stringify(value);

    if (typeof serialized !== "string") return false;

    return (
      Buffer.byteLength(serialized, "utf8") <=
      MAX_AUDIT_VALUE_SIZE
    );
  } catch {
    return false;
  }
}

function isValidAmount(value: number): boolean {
  if (!Number.isFinite(value) || value <= 0) return false;

  const paise = Math.round(value * 100);

  return (
    Number.isSafeInteger(paise) &&
    Math.abs(value * 100 - paise) < 1e-7
  );
}

function getCapturedAttemptCount(
  attempts: IPaymentAttempt[],
): number {
  return attempts.filter(
    (attempt) => attempt.status === "captured",
  ).length;
}

function getSuccessfulPlan(
  planCode: InternshipPlanCode,
): PaymentPlan {
  return PAYMENT_PLAN_CONFIG[planCode];
}

const paymentSchema = new Schema<IPayment>(
  {
    studentName: {
      type: String,
      trim: true,
      default: "",
      maxlength: MAX_TEXT_LENGTH,
    },

    studentId: {
      type: String,
      trim: true,
      default: "",
      maxlength: MAX_TEXT_LENGTH,
      required: true,
    },

    applicationId: {
      type: String,
      trim: true,
      default: "",
      maxlength: MAX_TEXT_LENGTH,
      index: true,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
      maxlength: MAX_EMAIL_LENGTH,
      validate: {
        validator: (value: string) =>
          value === "" || EMAIL_PATTERN.test(value),
        message: "Payment email address is invalid.",
      },
    },

    internship: {
      type: String,
      trim: true,
      default: "",
      maxlength: MAX_TEXT_LENGTH,
    },

    internshipId: {
      type: String,
      trim: true,
      default: "",
      maxlength: 100,
      index: true,
    },

    planCode: {
      type: String,
      enum: ["", "ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"],
      default: "",
      index: true,
    },

    planName: {
      type: String,
      trim: true,
      default: "",
      maxlength: 80,
    },

    planDurationDays: {
      type: Number,
      default: 0,
      min: 0,
      max: 3650,
      validate: {
        validator: (value: number) =>
          Number.isInteger(value),
        message: "Plan duration must be a whole number of days.",
      },
    },

    amount: {
      type: Number,
      required: true,
      min: 0.01,
      max: MAX_AMOUNT,
      validate: {
        validator: isValidAmount,
        message: "Payment amount must be a valid currency amount.",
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
      type: String,
      trim: true,
      default: "Razorpay",
      maxlength: 80,
    },

    paymentId: {
      type: String,
      trim: true,
      default: "",
      maxlength: 100,
      validate: {
        validator: (value: string) =>
          value === "" || RAZORPAY_PAYMENT_PATTERN.test(value),
        message: "Invalid Razorpay payment ID.",
      },
    },

    orderId: {
      type: String,
      trim: true,
      default: "",
      maxlength: 100,
      validate: {
        validator: (value: string) =>
          value === "" || RAZORPAY_ORDER_PATTERN.test(value),
        message: "Invalid Razorpay order ID.",
      },
    },

    attemptGroupId: {
      type: String,
      trim: true,
      default: "",
      maxlength: 120,
      index: true,
    },

    paymentAttempts: {
      type: [paymentAttemptSchema],
      default: [],
      validate: {
        validator: (value: IPaymentAttempt[]) =>
          Array.isArray(value) &&
          value.length <= MAX_PAYMENT_ATTEMPTS &&
          new Set(
            value
              .map((attempt) => attempt.paymentId)
              .filter(Boolean),
          ).size === value.filter((attempt) => attempt.paymentId).length,
        message: "Payment attempt history is invalid or duplicated.",
      },
    },

    checkoutExpiresAt: {
      type: Date,
      default: null,
      index: true,
    },

    selectionWindowExpiresAt: {
      type: Date,
      default: null,
      index: true,
    },

    expiredAt: {
      type: Date,
      default: null,
    },

    verifiedAt: {
      type: Date,
      default: null,
    },

    verificationSource: {
      type: String,
      enum: [
        "",
        "razorpay_checkout",
        "razorpay_webhook",
        "admin_reconciliation",
        "legacy",
      ],
      default: "",
    },

    gatewayOrderStatus: {
      type: String,
      trim: true,
      default: "",
      maxlength: 80,
    },

    gatewayPaymentStatus: {
      type: String,
      trim: true,
      default: "",
      maxlength: 80,
    },

    totalRefundedAmount: {
      type: Number,
      default: 0,
      min: 0,
      max: MAX_AMOUNT,
    },

    totalRefundedAmountInPaise: {
      type: Number,
      default: 0,
      min: 0,
      max: MAX_AMOUNT * 100,
      validate: {
        validator: (value: number) =>
          Number.isSafeInteger(value) && value >= 0,
        message: "Invalid refunded amount in paise.",
      },
    },

    refundId: {
      type: String,
      trim: true,
      default: "",
      maxlength: 100,
    },

    refundStatus: {
      type: String,
      trim: true,
      default: "",
      maxlength: 80,
    },

    refundedAt: {
      type: Date,
      default: null,
    },

    notes: {
      type: String,
      trim: true,
      default: "",
      maxlength: MAX_NOTES_LENGTH,
    },

    archivedAt: {
      type: Date,
      default: null,
      index: true,
    },

    archivedBy: {
      type: String,
      trim: true,
      default: "",
      maxlength: 120,
    },

    receiptEmailStatus: {
      type: String,
      enum: [
        "pending",
        "sent",
        "failed",
        "not_required",
      ],
      default: "not_required",
      required: true,
      index: true,
    },

    receiptEmailSentAt: {
      type: Date,
      default: null,
    },

    receiptEmailLastAttemptAt: {
      type: Date,
      default: null,
    },

    receiptEmailAttempts: {
      type: Number,
      default: 0,
      min: 0,
      max: MAX_RECEIPT_ATTEMPTS,
      validate: {
        validator: (value: number) =>
          Number.isInteger(value) &&
          value >= 0 &&
          value <= MAX_RECEIPT_ATTEMPTS,
        message: "Receipt email attempts must be valid.",
      },
    },

    receiptEmailError: {
      type: String,
      trim: true,
      default: "",
      maxlength: MAX_EMAIL_ERROR_LENGTH,
      select: false,
    },

    isManuallyEdited: {
      type: Boolean,
      default: false,
      index: true,
    },

    lastEditedAt: {
      type: Date,
      default: null,
    },

    lastEditedBy: {
      type: String,
      trim: true,
      default: "",
      maxlength: 120,
    },

    adminReviewStatus: {
      type: String,
      enum: [
        "not_required",
        "pending",
        "approved",
        "rejected",
      ],
      default: "not_required",
      index: true,
    },

    adminReviewedAt: {
      type: Date,
      default: null,
    },

    adminReviewedBy: {
      type: String,
      trim: true,
      default: "",
      maxlength: 120,
    },

    adminReviewReason: {
      type: String,
      trim: true,
      default: "",
      maxlength: 500,
    },

    auditHistory: {
      type: [auditEntrySchema],
      default: [],
      validate: {
        validator: (value: IPaymentAuditEntry[]) =>
          Array.isArray(value) &&
          value.length <= MAX_AUDIT_ENTRIES,
        message: `Payment audit history cannot exceed ${MAX_AUDIT_ENTRIES} entries.`,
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
  },
);

paymentSchema.pre("validate", function () {
  if (typeof this.studentName === "string") {
    this.studentName = this.studentName.trim();
  }

  if (typeof this.studentId === "string") {
    this.studentId = this.studentId.trim();
  }

  if (typeof this.applicationId === "string") {
    this.applicationId = this.applicationId.trim();
  }

  if (typeof this.email === "string") {
    this.email = this.email.trim().toLowerCase();
  }

  if (typeof this.internship === "string") {
    this.internship = this.internship.trim();
  }

  if (typeof this.internshipId === "string") {
    this.internshipId = this.internshipId.trim();
  }

  if (typeof this.currency === "string") {
    this.currency = this.currency.trim().toUpperCase();
  }

  if (typeof this.paymentId === "string") {
    this.paymentId = this.paymentId.trim();
  }

  if (typeof this.orderId === "string") {
    this.orderId = this.orderId.trim();
  }

  if (typeof this.attemptGroupId === "string") {
    this.attemptGroupId = this.attemptGroupId.trim();
  }

  if (typeof this.gatewayOrderStatus === "string") {
    this.gatewayOrderStatus = this.gatewayOrderStatus.trim().toLowerCase();
  }

  if (typeof this.gatewayPaymentStatus === "string") {
    this.gatewayPaymentStatus = this.gatewayPaymentStatus.trim().toLowerCase();
  }

  if (typeof this.refundId === "string") {
    this.refundId = this.refundId.trim();
  }

  if (typeof this.refundStatus === "string") {
    this.refundStatus = this.refundStatus.trim().toLowerCase();
  }

  if (this.planCode) {
    const normalizedPlanCode =
      normalizePaymentPlanCode(this.planCode);

    if (!normalizedPlanCode) {
      this.invalidate(
        "planCode",
        "The selected internship plan is invalid.",
      );
    } else {
      this.planCode = normalizedPlanCode;

      const plan = getSuccessfulPlan(normalizedPlanCode);

      if (!this.planName) {
        this.planName = plan.name;
      }

      if (!this.planDurationDays) {
        this.planDurationDays = plan.durationDays;
      }

      if (this.planName !== plan.name) {
        this.invalidate(
          "planName",
          "Plan name does not match the selected plan.",
        );
      }

      if (this.planDurationDays !== plan.durationDays) {
        this.invalidate(
          "planDurationDays",
          "Plan duration does not match the selected plan.",
        );
      }

      if (this.amount !== plan.amount) {
        this.invalidate(
          "amount",
          "Payment amount does not match the selected internship plan.",
        );
      }

      if (this.currency !== "INR") {
        this.invalidate(
          "currency",
          "Internship plan payments must use INR.",
        );
      }

      this.planName = plan.name;
    }
  }

  if (this.currency !== "INR") {
    this.invalidate(
      "currency",
      "Only INR payments are supported.",
    );
  }

  if (
    this.planCode &&
    !normalizePaymentPlanCode(this.planCode)
  ) {
    this.invalidate(
      "planCode",
      "The selected internship plan is invalid.",
    );
  }

  if (
    this.totalRefundedAmountInPaise !== undefined &&
    this.totalRefundedAmount !== undefined &&
    Math.round(this.totalRefundedAmount * 100) !==
      this.totalRefundedAmountInPaise
  ) {
    this.invalidate(
      "totalRefundedAmountInPaise",
      "Refund amount values do not match.",
    );
  }

  if (
    Number(this.totalRefundedAmountInPaise || 0) >
    Math.round(Number(this.amount || 0) * 100)
  ) {
    this.invalidate(
      "totalRefundedAmountInPaise",
      "The total refunded amount cannot exceed the original payment amount.",
    );
  }

  if (
    this.totalRefundedAmount !== undefined &&
    (!Number.isFinite(this.totalRefundedAmount) ||
      this.totalRefundedAmount < 0 ||
      !Number.isSafeInteger(Math.round(this.totalRefundedAmount * 100)))
  ) {
    this.invalidate(
      "totalRefundedAmount",
      "The total refunded amount must be a valid INR amount.",
    );
  }

  if (this.status === "success") {
    if (!this.paymentId) {
      this.invalidate(
        "paymentId",
        "A successful payment requires a verified Razorpay payment ID.",
      );
    }

    if (!this.verifiedAt) {
      this.verifiedAt = new Date();
    }

    if (!this.verificationSource) {
      this.verificationSource = "legacy";
    }

    if (this.verificationSource === "razorpay_checkout" ||
        this.verificationSource === "razorpay_webhook") {
      if (!RAZORPAY_ORDER_PATTERN.test(this.orderId || "")) {
        this.invalidate(
          "orderId",
          "The verified Razorpay order ID is invalid.",
        );
      }

      if (!RAZORPAY_PAYMENT_PATTERN.test(this.paymentId || "")) {
        this.invalidate(
          "paymentId",
          "The verified payment ID is invalid.",
        );
      }

      if (!RAZORPAY_ORDER_PATTERN.test(this.orderId || "")) {
        this.invalidate(
          "orderId",
          "The verified order ID is invalid.",
        );
      }
    }

    this.expiredAt = null;
    this.checkoutExpiresAt = null;

    if (this.receiptEmailStatus === "not_required") {
      this.receiptEmailStatus = "pending";
    }

    if (this.adminReviewStatus === "not_required") {
      this.adminReviewStatus = "pending";
    }
  }

  if (this.status === "expired") {
    if (this.paymentId) {
      this.invalidate(
        "status",
        "A payment with a captured payment ID cannot be marked expired.",
      );
    }

    if (
      (Array.isArray(this.paymentAttempts) &&
        getCapturedAttemptCount(this.paymentAttempts) > 0) ||
      this.gatewayPaymentStatus?.toLowerCase() === "captured" ||
      this.gatewayOrderStatus?.toLowerCase() === "paid"
    ) {
      this.invalidate(
        "status",
        "A payment with a captured gateway payment cannot be expired.",
      );
    }

    if (!this.expiredAt) {
      this.expiredAt = new Date();
    }

    this.verifiedAt = null;
    this.verificationSource = "";
    this.receiptEmailStatus = "not_required";
    this.receiptEmailSentAt = null;
  }

  if (this.status === "failed") {
    this.receiptEmailStatus = "not_required";
    this.receiptEmailSentAt = null;
  }

  if (this.status === "refunded") {
    if (!this.paymentId) {
      this.invalidate(
        "status",
        "A payment cannot be marked refunded without a verified payment ID.",
      );
    }

    if (!this.refundedAt) {
      this.refundedAt = new Date();
    }

    if (
      this.totalRefundedAmountInPaise !== undefined &&
      this.totalRefundedAmountInPaise <= 0
    ) {
      this.invalidate(
        "totalRefundedAmountInPaise",
        "A refunded payment must have a positive refunded amount.",
      );
    }
  }

  if (
    this.refundId &&
    !/^rfnd_[A-Za-z0-9]+$/.test(this.refundId)
  ) {
    this.invalidate(
      "refundId",
      "Invalid Razorpay refund ID.",
    );
  }

  if (this.receiptEmailStatus === "sent") {
    if (!this.receiptEmailSentAt) {
      this.receiptEmailSentAt = new Date();
    }
  } else {
    this.receiptEmailSentAt = null;
  }

  if (this.paymentAttempts?.length) {
    const seenPaymentIds = new Set<string>();

    for (const attempt of this.paymentAttempts) {
      if (attempt.paymentId) {
        if (seenPaymentIds.has(attempt.paymentId)) {
          this.invalidate(
            "paymentAttempts",
            "Duplicate payment IDs are not allowed in payment history.",
          );
          break;
        }

        seenPaymentIds.add(attempt.paymentId);
      }

      if (attempt.currency !== "INR") {
        this.invalidate(
          "paymentAttempts",
          "Payment attempts must use INR.",
        );
        break;
      }

      if (
        !Number.isSafeInteger(attempt.amountInPaise) ||
        Math.round(attempt.amount * 100) !==
          attempt.amountInPaise
      ) {
        this.invalidate(
          "paymentAttempts",
          "Payment attempt amount is inconsistent.",
        );
        break;
      }

      if (
        attempt.paymentId &&
        !RAZORPAY_PAYMENT_PATTERN.test(attempt.paymentId)
      ) {
        this.invalidate(
          "paymentAttempts",
          "Invalid Razorpay payment attempt ID.",
        );
        break;
      }
    }
  }

  if (
    this.status === "success" &&
    this.paymentId &&
    this.paymentAttempts?.length
  ) {
    const matchingAttempt = this.paymentAttempts.find(
      (attempt) => attempt.paymentId === this.paymentId,
    );

    if (!matchingAttempt) {
      this.invalidate(
        "paymentAttempts",
        "The successful payment must exist in the payment attempt history.",
      );
    } else if (
      matchingAttempt.status !== "captured" &&
      matchingAttempt.status !== "refunded"
    ) {
      this.invalidate(
        "paymentAttempts",
        "The successful payment must match a captured payment attempt.",
      );
    }
  }

  if (
    this.auditHistory &&
    this.auditHistory.length > MAX_AUDIT_ENTRIES
  ) {
    this.auditHistory = this.auditHistory.slice(
      -MAX_AUDIT_ENTRIES,
    );
  }

  if (
    this.paymentAttempts &&
    this.paymentAttempts.length > MAX_PAYMENT_ATTEMPTS
  ) {
    this.invalidate(
      "paymentAttempts",
      "Payment attempt history has reached its maximum capacity.",
    );
  }

  if (
    this.archivedAt &&
    !this.archivedBy
  ) {
    this.invalidate(
      "archivedBy",
      "An administrator must be identified when archiving a payment.",
    );
  }

  if (
    this.isManuallyEdited &&
    (!this.lastEditedAt || !this.lastEditedBy)
  ) {
    this.invalidate(
      "lastEditedBy",
      "Manual payment changes require administrator details.",
    );
  }

  if (
    this.adminReviewStatus === "approved" &&
    (!this.adminReviewedAt || !this.adminReviewedBy)
  ) {
    this.invalidate(
      "adminReviewedBy",
      "Approved payment reviews require administrator details.",
    );
  }
});

paymentSchema.index(
  { paymentId: 1 },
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
  { orderId: 1 },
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
  { studentId: 1, createdAt: -1 },
  {
    name: "payments_student_created_at",
  },
);

paymentSchema.index(
  { applicationId: 1, createdAt: -1 },
  {
    name: "payments_application_created_at",
  },
);

paymentSchema.index(
  { internshipId: 1, status: 1 },
  {
    name: "payments_internship_status",
  },
);

paymentSchema.index(
  { status: 1, createdAt: -1 },
  {
    name: "payments_status_created_at",
  },
);

paymentSchema.index(
  { status: 1, archivedAt: 1, createdAt: -1 },
  {
    name: "payments_admin_status_archive_created_at",
  },
);

paymentSchema.index(
  { receiptEmailStatus: 1, createdAt: 1 },
  {
    name: "payments_receipt_email_delivery",
  },
);

paymentSchema.index(
  { archivedAt: 1, createdAt: -1 },
  {
    name: "payments_archive_created_at",
  },
);

paymentSchema.index(
  { studentId: 1, attemptGroupId: 1, createdAt: -1 },
  {
    name: "payments_student_attempt_group",
  },
);

paymentSchema.index(
  { studentId: 1, status: 1, createdAt: -1 },
  {
    name: "payments_student_status_created_at",
  },
);

paymentSchema.index(
  { attemptGroupId: 1, status: 1, createdAt: -1 },
  {
    name: "payments_attempt_group_status",
  },
);

paymentSchema.index(
  { status: 1, checkoutExpiresAt: 1 },
  {
    name: "payments_status_checkout_expiry",
  },
);

paymentSchema.index(
  { status: 1, selectionWindowExpiresAt: 1 },
  {
    name: "payments_selection_window_expiry",
  },
);

paymentSchema.index(
  { createdAt: -1 },
  {
    name: "payments_created_at",
  },
);

paymentSchema.index(
  { email: 1, createdAt: -1 },
  {
    name: "payments_email_created_at",
  },
);

paymentSchema.index(
  { verificationSource: 1, verifiedAt: -1 },
  {
    name: "payments_verification_source_verified_at",
  },
);

paymentSchema.index(
  { adminReviewStatus: 1, createdAt: -1 },
  {
    name: "payments_admin_review_status",
  },
);

paymentSchema.index(
  { "paymentAttempts.paymentId": 1 },
  {
    name: "payments_attempt_payment_id",
    sparse: true,
  },
);

paymentSchema.index(
  { "paymentAttempts.status": 1, updatedAt: -1 },
  {
    name: "payments_attempt_status_updated_at",
  },
);

const Payment: Model<IPayment> =
  (mongoose.models.Payment as Model<IPayment> | undefined) ??
  mongoose.model<IPayment>("Payment", paymentSchema);

export default Payment;