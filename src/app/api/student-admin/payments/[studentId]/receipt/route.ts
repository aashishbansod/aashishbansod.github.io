import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/db";
import Student from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence, normalizePaymentPlanCode, type IPayment } from "@/models/Payment";
import PaymentReceipt, { buildPaymentReceipt, type IPaymentReceipt } from "@/models/PaymentReceipt";
import { requireStudentAdminPermissions, isStudentAdminAuthError, createStudentAdminAuthErrorResponse } from "@/lib/student-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const permissions = ["payments", "reviewVerifiedPayments"] as const;
const timeout = 10000;
type Context = { params: Promise<{ studentId: string }> };

class ReceiptError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

function headers(id: string) {
  return new Headers({ "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Expires: "0", Vary: "Cookie", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive", "X-Request-Id": id });
}

function fail(id: string, status: number, code: string, message: string) {
  return NextResponse.json({ success: false, code, message, requestId: id }, { status, headers: headers(id) });
}

function str(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }
function date(value: Date): string { return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(value) + " IST"; }
function ascii(value: string): string { return value.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\x20-\x7e]/g, "?"); }
function literal(value: string): string { return ascii(value).replace(/[\\()]/g, "\\$&"); }

function createPdf(receipt: IPaymentReceipt): Buffer {
  const commands: string[] = ["0.08 0.15 0.26 rg 0 742 595 100 re f"];
  const text = (value: string, x: number, y: number, size = 10, bold = false, color = "0.12 0.18 0.25") => commands.push(`${color} rg BT /${bold ? "F2" : "F1"} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${literal(value)}) Tj ET`);
  text("CYBERNET TECHNOLOGY", 42, 799, 21, true, "1 1 1");
  text("VERIFIED PAYMENT RECEIPT", 42, 767, 13, true, "1 1 1");
  let y = 715;
  const field = (label: string, value: string) => {
    text(label, 42, y, 9, true);
    y -= 15;
    const safe = ascii(value);
    for (let i = 0; i < Math.max(1, safe.length); i += 76) { text(safe.slice(i, i + 76), 42, y); y -= 13; }
    y -= 8;
  };
  field("Receipt reference", receipt.receiptNumber);
  field("Issued on", date(receipt.issuedAt));
  field("Student", receipt.studentName);
  field("Student ID", receipt.studentId);
  field("Application ID", receipt.applicationId);
  field("Email", receipt.email);
  field("Internship", receipt.internship);
  field("Plan", `${receipt.planName} / ${receipt.planDurationDays} days`);
  field("Amount paid", `INR ${(receipt.amountInPaise / 100).toFixed(2)}`);
  field("Razorpay payment ID", receipt.paymentId);
  field("Razorpay order ID", receipt.orderId);
  field("Captured on", date(receipt.paidAt));
  if (y < 72) throw new ReceiptError(409, "RECEIPT_LAYOUT_LIMIT", "Receipt details exceed the supported layout.");
  text("Payment confirmation is not internship approval.", 42, 52, 9);
  text("Computer generated receipt. No physical signature required.", 42, 36, 8);
  const stream = commands.join("\n");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>", `<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream`];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf, "ascii")); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, "ascii");
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "ascii");
}

function eligible(payment: IPayment): boolean {
  return hasVerifiedPaymentEvidence(payment) && payment.totalRefundedAmount === 0 && payment.totalRefundedAmountInPaise === 0 && !payment.refundId && !payment.refundedAt && ["", "none", "not_required"].includes(str(payment.refundStatus).toLowerCase()) && payment.adminReviewStatus !== "pending";
}

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  const id = randomUUID();
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") return fail(id, 403, "CROSS_SITE_REQUEST_DENIED", "Cross-site access is not permitted.");
    const admin = await requireStudentAdminPermissions(request, permissions);
    const { studentId } = await context.params;
    if (!/^[A-Za-z0-9_-]{3,100}$/.test(studentId)) return fail(id, 400, "INVALID_STUDENT_ID", "A valid student ID is required.");
    await connectDB();
    const conditions = [{ studentId }, ...(/^[a-fA-F0-9]{24}$/.test(studentId) ? [{ _id: new mongoose.Types.ObjectId(studentId) }] : [])];
    const students = await Student.find({ $or: conditions }).select("studentId applicationId email internshipPlan internshipPlanCode paymentStatus paymentAmount paymentCurrency razorpayOrderId razorpayPaymentId").limit(2).maxTimeMS(timeout).lean().exec();
    if (students.length !== 1) return fail(id, students.length ? 409 : 404, "STUDENT_LOOKUP_FAILED", "A unique student record is required.");
    const student = students[0] as unknown as Record<string, unknown>;
    const sid = str(student.studentId);
    const orderId = str(student.razorpayOrderId);
    const paymentId = str(student.razorpayPaymentId);
    if (!sid || !/^order_[A-Za-z0-9]{1,80}$/.test(orderId) || !/^pay_[A-Za-z0-9]{1,80}$/.test(paymentId) || student.paymentStatus !== "paid") return fail(id, 409, "PAYMENT_NOT_VERIFIED", "A verified student payment is required.");
    const filter = { studentId: sid, orderId, paymentId, status: "success" as const, archivedAt: null };
    const payments = await Payment.find(filter).limit(2).maxTimeMS(timeout).lean().exec();
    if (payments.length !== 1) return fail(id, 409, "PAYMENT_LEDGER_MISMATCH", "A unique verified ledger entry is required.");
    const payment: IPayment = payments[0];
    if (!eligible(payment) || !str(student.applicationId) || str(student.applicationId) !== payment.applicationId || str(student.email).toLowerCase() !== payment.email.toLowerCase() || student.paymentAmount !== payment.amount || student.paymentCurrency !== "INR" || normalizePaymentPlanCode(student.internshipPlanCode || student.internshipPlan) !== payment.planCode) return fail(id, 409, "PAYMENT_REVIEW_REQUIRED", "Payment evidence requires Main Admin review.");
    const expected = buildPaymentReceipt(payment);
    let receipt = await PaymentReceipt.findOne({ paymentId }).maxTimeMS(timeout).lean().exec();
    if (!receipt) {
      try { await PaymentReceipt.create(expected); }
      catch (error) { if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error; }
      receipt = await PaymentReceipt.findOne({ paymentId }).maxTimeMS(timeout).lean().exec();
    }
    if (!receipt || receipt.receiptNumber !== expected.receiptNumber || receipt.studentId !== expected.studentId || receipt.applicationId !== expected.applicationId || receipt.orderId !== expected.orderId || receipt.email !== expected.email || receipt.planCode !== expected.planCode || receipt.planName !== expected.planName || receipt.planDurationDays !== expected.planDurationDays || receipt.amount !== expected.amount || receipt.amountInPaise !== expected.amountInPaise || receipt.currency !== expected.currency || receipt.internshipId !== expected.internshipId || receipt.paidAt.getTime() !== expected.paidAt.getTime()) return fail(id, 409, "RECEIPT_REVIEW_REQUIRED", "Receipt evidence requires Main Admin review.");
    const latest = await Payment.findOne(filter).maxTimeMS(timeout).lean().exec();
    if (!latest || !eligible(latest) || latest.updatedAt.getTime() !== payment.updatedAt.getTime()) return fail(id, 409, "PAYMENT_CHANGED", "Payment changed. Please retry.");
    await requireStudentAdminPermissions(request, permissions);
    const pdf = createPdf(receipt);
    const responseHeaders = headers(id);
    responseHeaders.set("Content-Type", "application/pdf");
    responseHeaders.set("Content-Disposition", `attachment; filename="CyberNet-Receipt-${receipt.receiptNumber}.pdf"`);
    responseHeaders.set("Content-Length", String(pdf.length));
    console.info("PAYMENT_RECEIPT_DOWNLOAD", { requestId: id, adminId: admin.id, receiptNumber: receipt.receiptNumber });
    return new NextResponse(new Uint8Array(pdf), { status: 200, headers: responseHeaders });
  } catch (error) {
    if (isStudentAdminAuthError(error)) {
      const response = createStudentAdminAuthErrorResponse(error, id);
      headers(id).forEach((value, key) => response.headers.set(key, value));
      return response;
    }
    if (error instanceof ReceiptError) return fail(id, error.status, error.code, error.message);
    console.error("PAYMENT_RECEIPT_FAILED", { requestId: id, errorName: error instanceof Error ? error.name : "Unknown" });
    return fail(id, 500, "RECEIPT_GENERATION_FAILED", "Unable to generate payment receipt.");
  }
}

export function OPTIONS(): NextResponse {
  const responseHeaders = headers(randomUUID());
  responseHeaders.set("Allow", "GET, OPTIONS");
  return new NextResponse(null, { status: 204, headers: responseHeaders });
}
