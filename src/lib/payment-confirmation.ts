import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import connectDB from "@/lib/db";
import Application from "@/models/Application";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import Student, { getStudentInternshipPlan, hasStudentVerifiedPayment, hasStudentPassedAssessment } from "@/models/Student";
import { canStudentOperationsApprove, getStudentOperationsModel, hasStudentOperationsApproval } from "@/models/StudentOperations";

export const confirmationCookie = "cn_payment_confirmation";
export const confirmationLifetime = 15 * 60;

function signature(scope: string) {
  const secret = process.env.AUTH_SECRET?.trim() || process.env.JWT_SECRET?.trim() || "";
  if (Buffer.byteLength(secret) < 32) throw new Error("Missing authentication configuration");
  return createHmac("sha256", secret).update("payment-confirmation-v1:" + scope).digest("hex");
}

// A checkout-scoped capability authorizes reading one receipt, never a login or a payment write.
export function issueConfirmation(studentId: string, orderId: string) {
  const scope = [studentId, orderId, Date.now() + confirmationLifetime * 1000].join(".");
  return scope + "." + signature(scope);
}

export async function readConfirmation(token: string) {
  const parts = /^([a-f0-9]{24})\.(order_[A-Za-z0-9]{1,80})\.(\d{13})\.([a-f0-9]{64})$/.exec(token);
  if (!parts) return null;
  const [, id, orderId, expiry, mac] = parts;
  const remaining = Number(expiry) - Date.now();
  if (remaining <= 0 || remaining > confirmationLifetime * 1000 ||
      !timingSafeEqual(Buffer.from(mac), Buffer.from(signature([id, orderId, expiry].join("."))))) return null;
  await connectDB();
  const [student, payments] = await Promise.all([
    Student.findOne({ _id: id, flowVersion: 2, razorpayOrderId: orderId, loginEnabled: false }).maxTimeMS(5000).lean(),
    Payment.find({ orderId, flowVersion: 2 }).limit(2).maxTimeMS(5000).lean(),
  ]);
  const ledger = payments[0];
  if (!student?.initialCredentialsRevokedAt || !hasStudentPassedAssessment(student) || !hasStudentVerifiedPayment(student) ||
      payments.length !== 1 || !ledger || !hasVerifiedPaymentEvidence(ledger) ||
      ledger.studentId !== student.studentId || ledger.applicationId !== student.applicationId ||
      ledger.applicantId !== student.applicantId || ledger.paymentId !== student.razorpayPaymentId ||
      ledger.attemptGroupId !== student.paymentAttemptGroupId || ledger.planCode !== student.internshipPlanCode ||
      ledger.internshipId !== student.internshipId || ledger.selectionAttemptId !== String(student.selectionAttemptId) ||
      ledger.selectionAssessmentId !== String(student.selectionAssessmentId)) return null;

  const verifiedAt = ledger.verifiedAt instanceof Date && Number.isFinite(ledger.verifiedAt.getTime())
    ? ledger.verifiedAt
    : student.paymentVerifiedAt instanceof Date && Number.isFinite(student.paymentVerifiedAt.getTime())
      ? student.paymentVerifiedAt
      : null;
  if (!verifiedAt) return null;
  const reviewDeadlineAt = new Date(verifiedAt.getTime() + 48 * 60 * 60 * 1000);
  const receipt = {
    name: student.fullName,
    applicationId: student.applicationId,
    domain: student.applicationDomain,
    plan: getStudentInternshipPlan(ledger.planCode)?.name,
    durationDays: getStudentInternshipPlan(ledger.planCode)?.days,
    paymentId: ledger.paymentId,
    amount: ledger.amount,
    verifiedAt: verifiedAt.toISOString(),
    reviewDeadlineAt: reviewDeadlineAt.toISOString(),
    reviewOverdue: student.studentOpsApprovalStatus === "pending" && Date.now() > reviewDeadlineAt.getTime(),
    reviewStatus: student.studentOpsApprovalStatus === "approved" ? "approved"
      : student.studentOpsApprovalStatus === "rejected" ? "rejected" : "syncing",
    reviewReady: false,
    internId: null as string | null,
    credentialEmailSent: false,
    receiptEmailStatus: ledger.receiptEmailStatus,
  };
  if (student.operationsSyncStatus !== "synced") return receipt;
  if (student.studentOpsApprovalStatus === "pending" &&
      (student.studentOpsStatus !== "pending-review" || student.dashboardLoginEnabled || !student.paymentReviewQueuedAt)) return receipt;
  if (student.studentOpsApprovalStatus === "rejected") return receipt;
  try {
    const Operations = await getStudentOperationsModel();
    const [application, mirrors] = await Promise.all([
      Application.exists({ flowVersion: 2, applicationId: student.applicationId, applicantId: student.applicantId,
        studentId: student.studentId, paymentId: ledger.paymentId, paymentStatus: "paid", status: "approved",
        applicantAccessStatus: "closed", enrollmentReviewStatus: "pending", paymentPaidAt: student.paymentCompletedAt }),
      Operations.find({ mainStudentId: id }).limit(2).maxTimeMS(5000).lean(),
    ]);
    const mirror = mirrors[0];
    receipt.reviewReady = Boolean(application && mirrors.length === 1 && mirror && canStudentOperationsApprove(mirror) &&
      mirror.applicantId === student.applicantId && mirror.applicationId === student.applicationId &&
      mirror.paymentRecordId === String(ledger._id) && mirror.razorpayPaymentId === ledger.paymentId &&
      mirror.razorpayOrderId === orderId && mirror.selectionAttemptId === ledger.selectionAttemptId);
    if (receipt.reviewReady) receipt.reviewStatus = "pending";
    if (student.studentOpsApprovalStatus === "approved" && student.operationsSyncStatus === "synced" &&
        mirrors.length === 1 && mirror && hasStudentOperationsApproval(mirror) &&
        mirror.operationsStatus === "active" &&
        /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(String(student.dashboardStudentId ?? "")) &&
        student.dashboardCredentialsGenerated === true) {
      receipt.internId = String(student.dashboardStudentId);
      receipt.credentialEmailSent = student.dashboardCredentialsEmailSent === true;
    }
  } catch {
    // The ledger remains authoritative while the review database is unavailable.
  }
  return receipt;
}
