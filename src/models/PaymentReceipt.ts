import mongoose, { Schema, type Model, type HydratedDocument } from "mongoose";
import { createHash } from "node:crypto";
import { getPaymentPlanConfig, hasVerifiedPaymentEvidence, type IPayment, type InternshipPlanCode } from "./Payment";

export interface IPaymentReceipt {
  receiptNumber: string;
  studentId: string;
  applicationId: string;
  studentName: string;
  email: string;
  internship: string;
  internshipId: string;
  orderId: string;
  paymentId: string;
  planCode: InternshipPlanCode;
  planName: string;
  planDurationDays: number;
  amount: number;
  amountInPaise: number;
  currency: "INR";
  paidAt: Date;
  issuedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type PaymentReceiptDocument = HydratedDocument<IPaymentReceipt>;

const text = (maxlength: number) => ({ type: String, required: true, trim: true, maxlength, immutable: true });
const orderPattern = /^order_[A-Za-z0-9]{1,80}$/;
const paymentPattern = /^pay_[A-Za-z0-9]{1,80}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validDate = (value: Date) => value instanceof Date && Number.isFinite(value.getTime()) && value.getTime() <= Date.now();
const dateField = () => ({ type: Date, required: true, immutable: true, validate: validDate });

export function getPaymentReceiptNumber(paymentId: string): string {
  if (!paymentPattern.test(paymentId)) throw new Error("Invalid gateway payment ID.");
  return `CN-${createHash("sha256").update(paymentId).digest("hex").toUpperCase()}`;
}

export const paymentReceiptSchema = new Schema<IPaymentReceipt>({
  receiptNumber: { ...text(67), match: /^CN-[A-F0-9]{64}$/ },
  studentId: text(200),
  applicationId: text(200),
  studentName: text(200),
  email: { ...text(254), lowercase: true, match: emailPattern },
  internship: text(200),
  internshipId: { ...text(24), match: /^[a-f0-9]{24}$/ },
  orderId: { ...text(100), match: orderPattern },
  paymentId: { ...text(100), match: paymentPattern },
  planCode: { ...text(20), enum: ["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"] },
  planName: text(80),
  planDurationDays: { type: Number, required: true, immutable: true, enum: [30, 90, 180] },
  amount: { type: Number, required: true, immutable: true, min: 0.01, max: 10000000 },
  amountInPaise: { type: Number, required: true, immutable: true, min: 1, max: 1000000000, validate: Number.isSafeInteger },
  currency: { type: String, required: true, immutable: true, enum: ["INR"], default: "INR" },
  paidAt: dateField(),
  issuedAt: { ...dateField(), default: Date.now },
}, { timestamps: true, collection: "paymentreceipts", strict: "throw", versionKey: false, autoIndex: process.env.NODE_ENV !== "production" });

paymentReceiptSchema.pre("validate", function () {
  if (paymentPattern.test(this.paymentId) && this.receiptNumber !== getPaymentReceiptNumber(this.paymentId)) this.invalidate("receiptNumber", "Receipt identity mismatch.");
  if (!Number.isSafeInteger(this.amountInPaise) || Math.abs(this.amount * 100 - this.amountInPaise) > 1e-7) this.invalidate("amountInPaise", "Receipt amount mismatch.");
  if (this.isNew) {
    const plan = getPaymentPlanConfig(this.planCode);
    if (!plan || plan.name !== this.planName || plan.durationDays !== this.planDurationDays || plan.amountInPaise !== this.amountInPaise) this.invalidate("planCode", "Receipt plan mismatch.");
  }
  if (this.paidAt > this.issuedAt) this.invalidate("issuedAt", "Receipt cannot precede payment.");
});

paymentReceiptSchema.pre("save", function () {
  if (!this.isNew && this.isModified()) throw new Error("Issued receipts cannot be modified.");
});

paymentReceiptSchema.pre("updateOne", function () { throw new Error("Issued receipts cannot be modified."); });
paymentReceiptSchema.pre("updateMany", function () { throw new Error("Issued receipts cannot be modified."); });
paymentReceiptSchema.pre("findOneAndUpdate", function () { throw new Error("Issued receipts cannot be modified."); });
paymentReceiptSchema.pre("replaceOne", function () { throw new Error("Issued receipts cannot be replaced."); });
paymentReceiptSchema.pre("findOneAndReplace", function () { throw new Error("Issued receipts cannot be replaced."); });

paymentReceiptSchema.index({ receiptNumber: 1 }, { unique: true });
paymentReceiptSchema.index({ paymentId: 1 }, { unique: true });
paymentReceiptSchema.index({ orderId: 1 }, { unique: true });
paymentReceiptSchema.index({ studentId: 1, issuedAt: -1 });
paymentReceiptSchema.index({ applicationId: 1, issuedAt: -1 });

const PaymentReceipt: Model<IPaymentReceipt> = (mongoose.models.PaymentReceipt as Model<IPaymentReceipt> | undefined) ?? mongoose.model<IPaymentReceipt>("PaymentReceipt", paymentReceiptSchema);

export function buildPaymentReceipt(payment: IPayment): Omit<IPaymentReceipt, "createdAt" | "updatedAt"> {
  const plan = getPaymentPlanConfig(payment.planCode);
  const capture = payment.paymentAttempts?.find(attempt => attempt.paymentId === payment.paymentId && attempt.status === "captured");
  if (!plan || !hasVerifiedPaymentEvidence(payment) || !capture?.capturedAt || !validDate(capture.capturedAt) || !payment.applicationId || !payment.internshipId || !payment.studentName) throw new Error("Verified payment evidence is required to issue a receipt.");
  return {
    receiptNumber: getPaymentReceiptNumber(payment.paymentId),
    studentId: payment.studentId,
    applicationId: payment.applicationId,
    studentName: payment.studentName,
    email: payment.email,
    internship: payment.internship,
    internshipId: payment.internshipId,
    orderId: payment.orderId,
    paymentId: payment.paymentId,
    planCode: plan.code,
    planName: plan.name,
    planDurationDays: plan.durationDays,
    amount: plan.amount,
    amountInPaise: plan.amountInPaise,
    currency: "INR",
    paidAt: capture.capturedAt,
    issuedAt: new Date(),
  };
}

export default PaymentReceipt;
