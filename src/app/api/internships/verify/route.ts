import "server-only";

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/db";
import { getStudentOperationsModel, hasStudentOperationsApproval, hasStudentOperationsCompletionApproval, hasStudentOperationsCredentialDelivery, hasStudentOperationsMainAdminApproval, hasStudentOperationsVerifiedPayment } from "@/models/StudentOperations";
import { getStudentInternshipPlan, hasStudentMainAdminApproval, hasStudentVerifiedPayment } from "@/models/Student";
import Student from "@/models/Student";
import Payment from "@/models/Payment";
import { getCertificateModel, getEffectiveCertificateStatus, serializePublicCertificate } from "@/models/Certificate";
import { consumePublicVerificationRequest } from "@/lib/public-verification-rate-limit";
import { getPublicInternshipStatus, normalizePermanentInternId } from "@/lib/public-credential-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const INTERN_ID_PATTERN = /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/;
const ALLOW = "GET, HEAD, OPTIONS";

function json(body: Record<string, unknown>, status = 200, retryAfterSeconds?: number): NextResponse {
  return NextResponse.json(body, { status, headers: {
    "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "Pragma": "no-cache",
    "Expires": "0",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": "no-referrer",
    "Vary": "Origin",
    "Allow": ALLOW,
    "X-Request-Id": randomUUID(),
    ...(retryAfterSeconds ? { "Retry-After": String(retryAfterSeconds) } : {}),
  } });
}

function failure(status = "invalid", httpStatus = 200) {
  return json({ success: true, verified: false, valid: false, status, credential: null, message: "This internship credential could not be verified." }, httpStatus);
}

function date(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function exactDate(left: unknown, right: unknown): boolean {
  return date(left) && date(right) && left.getTime() === right.getTime();
}

function safeText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);
}

function requestIsSafe(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  const length = request.headers.get("content-length");
  return !request.signal.aborted && request.nextUrl.search.length <= 180 &&
    (origin === null || origin === request.nextUrl.origin) &&
    !request.headers.has("access-control-request-method") &&
    !request.headers.has("transfer-encoding") && request.body === null &&
    (length === null || length === "0");
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!requestIsSafe(request)) return failure("invalid", 400);
  const params = request.nextUrl.searchParams;
  const ids = params.getAll("internId");
  if (ids.length !== 1 || Array.from(params.keys()).some(key => key !== "internId") || ids[0].length > 60) return failure("invalid", 400);
  const internId = normalizePermanentInternId(ids[0]);
  if (!internId || !INTERN_ID_PATTERN.test(internId)) return failure("invalid", 400);

  try {
    const limiter = await consumePublicVerificationRequest(request);
    if (!limiter.allowed) return json({ success: false, verified: false, valid: false, status: "rate-limited", credential: null, message: "Too many verification requests. Please retry shortly." }, 429, limiter.retryAfterSeconds);

    await connectDB();
    const Operations = await getStudentOperationsModel();
    const operationsRows = await Operations.find({ dashboardStudentId: internId })
      .select("mainStudentId applicationId studentId applicantId flowVersion dashboardStudentId dashboardStudentIdNormalized fullName isEmailVerified applicationStatus adminApprovalStatus adminApprovedBy adminApprovedAt assessmentStatus assessmentScore assessmentPassingScore resultStatus resultDeclaredAt internshipTrack internshipPlan internshipPlanCode internshipDurationDays internshipDurationMonths internshipSelectionAt internshipSelectionWindowStartedAt internshipSelectionDeadlineAt internshipId paymentStatus paymentAmount paymentCurrency paymentRecordId paymentVerifiedAt paymentCompletedAt paymentVerificationSource paymentReconciliationRequired paymentGatewayOrderStatus paymentGatewayPaymentStatus paymentRefundAmount paymentRefundedAt paymentRefundId checkoutLifecycleStatus paymentReconciledBy paymentReconciledAt operationsApprovalStatus operationsApprovedBy operationsApprovedAt studentOpsApprovalStatus studentOpsApprovedBy studentOpsApprovedAt studentOpsStatus operationsStatus syncStatus lastSyncedAt dashboardCredentialsGenerated dashboardCredentialsGeneratedAt dashboardCredentialsEmailSent dashboardCredentialsEmailSentAt dashboardStatus dashboardLoginEnabled dashboardSessionVersion dashboardDeactivatedAt dashboardAccountLocked lockedUntil internshipStartedAt internshipEndsAt internshipCompletedAt completionApprovalStatus completionApprovedBy completionApprovedAt progressVerifiedAt progressEvidenceDigest learningProgressPercentage dashboardCredentialsExpiresAt")
      .limit(2).maxTimeMS(5000).lean().exec();
    if (operationsRows.length !== 1) return failure();
    const ops = operationsRows[0];
    const plan = getStudentInternshipPlan(ops.internshipPlanCode || ops.internshipPlan);
    const now = new Date();
    const start = ops.internshipStartedAt;
    const end = ops.internshipEndsAt;
    const identityValid = ops.dashboardStudentId === internId && ops.dashboardStudentIdNormalized === internId &&
      INTERN_ID_PATTERN.test(ops.dashboardStudentId) && ops.dashboardStudentId !== ops.applicantId && ops.dashboardStudentId !== ops.studentId;
    if (!identityValid || !plan || ops.internshipDurationDays !== plan.days || ops.internshipDurationMonths !== plan.months || !date(start) || !date(end) || end.getTime() - start.getTime() !== plan.days * 86_400_000) return failure();

    const mainRows = await Student.find({ _id: ops.mainStudentId, dashboardStudentId: internId })
      .select("_id applicantId studentId applicationId dashboardStudentId fullName isActive emailVerified emailVerifiedAt applicationStatus adminApprovalStatus adminApprovedBy adminApprovedAt assessmentStatus assessmentScore assessmentPassingScore resultStatus resultDeclaredAt internshipStatus internshipTrack internshipPlan internshipPlanCode internshipDurationMonths internshipDurationDays internshipStartedAt internshipEndsAt studentOpsApprovalStatus studentOpsApprovedBy studentOpsApprovedAt studentOpsStatus paymentStatus paymentAmount paymentCurrency paymentVerifiedAt paymentCompletedAt paymentVerificationSource paymentReconciliationRequired paymentGatewayOrderStatus paymentGatewayPaymentStatus razorpayOrderId razorpayPaymentId paymentRefundAmount paymentRefundedAt paymentRefundId checkoutLifecycleStatus studentId operationsSyncStatus dashboardStatus dashboardLoginEnabled dashboardCredentialsGenerated dashboardCredentialsEmailSent dashboardCredentialsExpiresAt dashboardAccountLocked dashboardDeactivatedAt")
      .limit(2).maxTimeMS(5000).lean().exec();
    if (mainRows.length !== 1) return failure();
    const main = mainRows[0];
    const mainAdminApproval = hasStudentMainAdminApproval(main);
    const mainPayment = hasStudentVerifiedPayment(main);
    const paymentRows = await Payment.collection.find({ orderId: ops.razorpayOrderId, paymentId: ops.razorpayPaymentId, studentId: ops.studentId, applicationId: ops.applicationId, status: "success", currency: "INR", archivedAt: null, gatewayOrderStatus: "paid", gatewayPaymentStatus: "captured", reconciliationRequired: { $ne: true }, checkoutClosure: { $in: [null, ""] }, checkoutClosedAt: null, totalRefundedAmount: { $in: [null, 0] }, totalRefundedAmountInPaise: { $in: [null, 0] }, verificationSource: { $in: ["razorpay_checkout", "razorpay_webhook", "admin_reconciliation"] }, verifiedAt: { $type: "date", $lte: now }, planCode: plan.code, planDurationDays: plan.days, amount: plan.amount }, { maxTimeMS: 5000 }).limit(2).toArray();
    const opsPayment = hasStudentOperationsVerifiedPayment(ops, now);
    const mainPaymentMatch = main.razorpayOrderId === ops.razorpayOrderId && main.razorpayPaymentId === ops.razorpayPaymentId &&
      main.paymentAmount === plan.amount && main.paymentCurrency === "INR" && exactDate(main.paymentVerifiedAt, ops.paymentVerifiedAt) &&
      main.paymentStatus === "paid" && main.paymentReconciliationRequired !== true && main.paymentRefundedAt == null &&
      (main.paymentRefundAmount ?? 0) === 0 && main.checkoutLifecycleStatus === "verified";
    const enrollmentMatches = String(main._id) === ops.mainStudentId && main.applicationId === ops.applicationId && main.studentId === ops.studentId && main.fullName === ops.fullName &&
      main.internshipPlanCode === plan.code && main.internshipDurationDays === plan.days && main.internshipDurationMonths === plan.months &&
      main.internshipTrack === ops.internshipTrack && exactDate(main.internshipStartedAt, start) && exactDate(main.internshipEndsAt, end);
    if (!mainAdminApproval || !hasStudentOperationsMainAdminApproval(ops, now) || !opsPayment || !mainPayment || !mainPaymentMatch || paymentRows.length !== 1 || !enrollmentMatches ||
      !hasStudentOperationsApproval(ops, now) || !hasStudentOperationsCredentialDelivery(ops, now) || ops.dashboardCredentialsGenerated !== true || ops.dashboardCredentialsEmailSent !== true || main.dashboardCredentialsGenerated !== true || main.dashboardCredentialsEmailSent !== true || ops.studentOpsApprovalStatus !== "approved" || ops.operationsApprovalStatus !== "approved" || main.studentOpsApprovalStatus !== "approved" || main.operationsSyncStatus !== "synced" || paymentRows.length !== 1 || String(paymentRows[0]._id) !== String(ops.paymentRecordId)) return failure();

    const suspended = ops.operationsStatus === "suspended" || ops.studentOpsStatus === "suspended" || ops.dashboardStatus === "suspended" || ops.dashboardDeactivatedAt != null || ops.dashboardAccountLocked === true || Reflect.get(ops, "accountLocked") === true || main.dashboardAccountLocked === true || main.dashboardDeactivatedAt != null || main.studentOpsStatus === "suspended";
    const completed = ops.operationsStatus === "completed" || ops.studentOpsStatus === "completed" || ops.dashboardStatus === "completed" || main.internshipStatus === "completed" || main.studentOpsStatus === "completed";
    const completionApproved = hasStudentOperationsCompletionApproval(ops, now) && ops.learningProgressPercentage === 100;
    const status = getPublicInternshipStatus({
      now,
      start,
      end,
      suspended,
      completed,
      completionApproved,
      activeStatusesMatch: ops.operationsStatus === "active" && ops.studentOpsStatus === "active" && ops.dashboardStatus === "active" && main.internshipStatus === "active" && main.studentOpsStatus === "active",
    });
    if (status === "pending") return failure("pending");

    const Certificate = await getCertificateModel();
    const certificateRows = await Certificate.find({ operationsStudentId: String(ops._id), dashboardStudentId: internId })
      .select("certificateId mainStudentId operationsStudentId applicationId studentId dashboardStudentId paymentRecordId paymentOrderId paymentTransactionId studentName internship internshipPlanCode internshipDurationDays internshipStartedAt internshipEndsAt internshipCompletedAt eligibilityPolicyVersion eligibilityApprovalStatus eligibilityApprovedBy eligibilityApprovedByRole eligibilityApprovedAt overallProgressPercentage formStatus formVerifiedAt pdfStatus pdfVerifiedAt pdfMalwareScanStatus pdfMalwareScannedAt pdfSha256 issuedById issuedByRole issueDate expiryDate revokedAt status workflowStatus studentForm +eligibilityEvidence")
      .limit(2).maxTimeMS(5000).lean().exec();
    let issuedCertificate: { certificateId: string; issueDate: string } | null = null;
    let certificateStatus = certificateRows.length === 0 ? "not-issued" : "pending";
    if (certificateRows.length === 1) {
      const cert = certificateRows[0];
      certificateStatus = getEffectiveCertificateStatus(cert as unknown as Parameters<typeof getEffectiveCertificateStatus>[0], now);
      const publicCert = serializePublicCertificate(cert as unknown as Parameters<typeof serializePublicCertificate>[0], now);
      const form = cert.studentForm as { certificateName?: unknown; internId?: unknown; planCode?: unknown; durationDays?: unknown; internshipDomain?: unknown } | null;
      const certIssuedAt = cert.issueDate;
      const certMatchesEnrollment = cert.mainStudentId === ops.mainStudentId && cert.operationsStudentId === String(ops._id) && cert.applicationId === ops.applicationId && cert.studentId === ops.studentId && cert.dashboardStudentId === internId && cert.paymentRecordId === ops.paymentRecordId && cert.paymentOrderId === ops.razorpayOrderId && cert.paymentTransactionId === ops.razorpayPaymentId && cert.internshipPlanCode === plan.code && cert.internshipDurationDays === plan.days && cert.internship === ops.internshipTrack && exactDate(cert.internshipStartedAt, start) && exactDate(cert.internshipEndsAt, end) && cert.eligibilityPolicyVersion === 3 && cert.eligibilityApprovalStatus === "approved" && cert.overallProgressPercentage === 100 && cert.formStatus === "verified" && cert.pdfStatus === "verified" && cert.pdfMalwareScanStatus === "clean" && safeText(cert.pdfSha256, 64) && /^[a-f0-9]{64}$/i.test(cert.pdfSha256) && safeText(cert.eligibilityApprovedBy, 120) && safeText(cert.issuedById, 120) && ["Main Admin", "Super Admin"].includes(String(cert.eligibilityApprovedByRole)) && ["Main Admin", "Super Admin"].includes(String(cert.issuedByRole)) && date(certIssuedAt) && certIssuedAt <= now && form?.internId === internId && form.planCode === plan.code && form.durationDays === plan.days && form.internshipDomain === ops.internshipTrack && safeText(form.certificateName, 150);
      if (certificateStatus === "issued" && certMatchesEnrollment && publicCert.valid && publicCert.certificateId === cert.certificateId && date(certIssuedAt)) {
        issuedCertificate = { certificateId: cert.certificateId, issueDate: certIssuedAt.toISOString() };
      } else if (certificateStatus === "issued") {
        certificateStatus = "unavailable";
      }
    } else if (certificateRows.length > 1) {
      certificateStatus = "unavailable";
    }

    if (request.signal.aborted) return failure("invalid", 400);
    return json({ success: true, verified: !suspended, valid: !suspended, status, credential: {
      studentName: safeText(main.fullName, 120) ? main.fullName.trim() : "Verified student",
      internId,
      organization: "CyberNet Technology",
      internshipDomain: safeText(main.internshipTrack, 150) ? main.internshipTrack.trim() : "",
      internshipDurationDays: plan.days,
      internshipPlanCode: plan.code,
      internshipPlan: plan.name,
      internshipMode: "internshipMode" in ops && safeText(ops.internshipMode, 40) ? ops.internshipMode.trim() : undefined,
      internshipStartDate: start.toISOString(),
      internshipEndDate: end.toISOString(),
      internshipStatus: status,
      status,
      certificateId: issuedCertificate?.certificateId ?? null,
      certificateIssueDate: issuedCertificate?.issueDate ?? null,
      certificateStatus,
      verifiedAt: now.toISOString(),
      verificationReference: randomUUID(),
    } });
  } catch (error) {
    console.error("[PUBLIC_INTERNSHIP_VERIFICATION]", { name: error instanceof Error ? error.name : "UnknownError" });
    return json({ success: false, verified: false, valid: false, status: "unavailable", credential: null, message: "Verification is temporarily unavailable. Please retry." }, 503, 10);
  }
}

export async function HEAD(request: NextRequest) {
  const result = await GET(request);
  return new NextResponse(null, { status: result.status, headers: result.headers });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { Allow: ALLOW, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" } });
}

function methodNotAllowed() {
  return json({ success: false, verified: false, valid: false, status: "invalid", credential: null, message: "This verification endpoint is read-only." }, 405);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
