import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { CERTIFICATE_LIMITS, getCertificateModel, getCertificatePlan, getCertificateExpectedWeeklyAssessments, getEffectiveCertificateStatus, serializePublicCertificate, evaluateCertificateEligibility } from "@/models/Certificate";
import { consumePublicVerificationRequest } from "@/lib/public-verification-rate-limit";
import { getStudentOperationsModel, hasStudentOperationsApproval, hasStudentOperationsCredentialDelivery, hasStudentOperationsMainAdminApproval, hasStudentOperationsVerifiedPayment } from "@/models/StudentOperations";
import Student, { hasStudentMainAdminApproval, hasStudentVerifiedPayment } from "@/models/Student";
import Payment from "@/models/Payment";
import connectDB from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const ID_PATTERN = /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/;
const ALLOW = "GET, HEAD, OPTIONS";
const POLICY_VERSION = 3;
const TEMPLATE_VERSION = 3;
const MAX_CONCURRENT = 12;
let concurrent = 0;

function response(body: Record<string, unknown>, status = 200, retryAfter?: number) {
  return NextResponse.json(body, { status, headers: {
    "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
    "X-Request-Id": randomUUID(),
    "Expires": "0",
    "Allow": ALLOW,
    "Vary": "Origin",
    "Pragma": "no-cache",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": "no-referrer",
    ...(retryAfter === undefined ? {} : { "Retry-After": String(retryAfter) }),
  } });
}

function invalid(status = "invalid") {
  return response({ success: true, valid: false, status, certificate: null, message: "This certificate could not be verified." });
}

function timestamp(value: unknown): number {
  return value instanceof Date ? value.getTime() : NaN;
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);
}

function validRequest(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  const length = request.headers.get("content-length");
  const encoding = request.headers.get("content-encoding");
  return !request.signal.aborted && request.nextUrl.search.length <= 256 &&
    (origin === null || origin === request.nextUrl.origin) &&
    !request.headers.has("access-control-request-method") &&
    !request.headers.has("access-control-request-headers") &&
    !request.headers.has("transfer-encoding") && request.body === null &&
    (length === null || length === "0") &&
    (encoding === null || encoding.toLowerCase() === "identity");
}

export async function GET(request: NextRequest) {
  if (!validRequest(request)) return response({ success: false, valid: false, certificate: null, message: "Invalid verification request." }, 400);
  const params = request.nextUrl.searchParams;
  const values = params.getAll("certificateId");
  if (values.length !== 1 || Array.from(params.keys()).some(key => key !== "certificateId") || values[0].length > 64) {
    return response({ success: false, valid: false, certificate: null, message: "Provide one valid certificate ID." }, 400);
  }
  const identifier = values[0].trim().toUpperCase();
  if (!ID_PATTERN.test(identifier)) {
    return response({ success: false, valid: false, certificate: null, message: "Invalid certificate ID." }, 400);
  }
  if (concurrent >= MAX_CONCURRENT) {
    return response({ success: false, valid: false, certificate: null, message: "Verification service is busy. Please retry shortly." }, 429, 5);
  }
  concurrent += 1;
  try {
    const rateLimit = await consumePublicVerificationRequest(request);
    if (!rateLimit.allowed) {
      return response({ success: false, valid: false, certificate: null, message: "Too many verification requests. Please retry shortly." }, 429, rateLimit.retryAfterSeconds);
    }
    const model = await getCertificateModel();
    await connectDB();
    const rows = await model.find({ certificateId: identifier }).select("certificateId mainStudentId operationsStudentId applicationId studentId paymentRecordId paymentOrderId paymentTransactionId paymentAmount paymentAmountInPaise paymentCurrency internshipDurationMonths formSubmittedAt updatedAt status workflowStatus eligibilityPolicyVersion pdfStatus issueDate expiryDate revokedAt studentName internship internshipPlan internshipPlanCode internshipDurationDays internshipStartedAt internshipEndsAt eligibilityApprovalStatus eligibilityApprovedBy eligibilityApprovedByRole eligibilityApprovedAt overallProgressPercentage issuedById issuedByRole dashboardStudentId internshipCompletedAt formStatus formRevision formVerifiedAt pdfFormRevision pdfTemplateVersion pdfVersion pdfGeneratedAt pdfVerifiedAt pdfMalwareScanStatus pdfMalwareScannedAt +pdfSha256 +pdfGenerationKey +studentForm +eligibilityEvidence").limit(2).maxTimeMS(8000).lean().exec();
    if (rows.length !== 1) return invalid();
    const row = rows[0];
    const checkedAt = new Date();
    const status = getEffectiveCertificateStatus(row as Parameters<typeof getEffectiveCertificateStatus>[0], checkedAt);
    if (status !== "issued") return invalid(status === "revoked" || status === "expired" || status === "pending" ? status : "invalid");
    const plan = getCertificatePlan(row.internshipPlanCode);
    const start = timestamp(row.internshipStartedAt);
    const end = timestamp(row.internshipEndsAt);
    const issued = timestamp(row.issueDate);
    const approved = timestamp(row.eligibilityApprovedAt);
    const evidence = row.eligibilityEvidence;
    const evidenceVersion = (evidence as { evidenceVersion?: unknown } | null)?.evidenceVersion;
    if (!plan || row.internshipPlanCode !== plan.code || row.eligibilityPolicyVersion !== POLICY_VERSION || row.paymentAmount !== plan.amount || row.paymentAmountInPaise !== plan.amountInPaise || row.paymentCurrency !== plan.currency || row.internshipDurationMonths !== plan.durationMonths || row.internshipDurationDays !== plan.durationDays || !Number.isFinite(start) || end - start !== plan.durationDays * 86400000 || !(end <= approved && approved <= issued && issued <= checkedAt.getTime()) || row.eligibilityApprovalStatus !== "approved" || typeof row.eligibilityApprovedByRole !== "string" || !["Main Admin", "Super Admin"].includes(row.eligibilityApprovedByRole) || !nonempty(row.eligibilityApprovedBy) || !row.issuedById || typeof row.issuedByRole !== "string" || !["Main Admin", "Super Admin"].includes(row.issuedByRole) || row.overallProgressPercentage !== 100 || !evidence || evidenceVersion !== 4 || !evaluateCertificateEligibility(evidence, checkedAt).eligible) return invalid();
    const form = row.studentForm;
    const completed = timestamp(row.internshipCompletedAt);
    const submitted = timestamp(row.formSubmittedAt);
    const formVerified = timestamp(row.formVerifiedAt);
    const generated = timestamp(row.pdfGeneratedAt);
    const scanned = timestamp(row.pdfMalwareScannedAt);
    const pdfVerified = timestamp(row.pdfVerifiedAt);
    if (!(end <= completed && completed <= approved && approved <= submitted && submitted <= formVerified && formVerified <= generated && generated <= scanned && scanned <= pdfVerified && pdfVerified <= issued)) return invalid();
    if (row.formStatus !== "verified" || typeof form !== "object" || form === null || !("declarationAccepted" in form) || form.declarationAccepted !== true || !("revision" in form) || !Number.isSafeInteger(row.formRevision) || Number(row.formRevision) < 1 || Number(row.formRevision) > CERTIFICATE_LIMITS.MAX_FORM_REVISIONS || form.revision !== row.formRevision || row.pdfFormRevision !== row.formRevision || row.pdfTemplateVersion !== TEMPLATE_VERSION || !Number.isSafeInteger(row.pdfVersion) || Number(row.pdfVersion) < 1 || Number(row.pdfVersion) > 100 || row.pdfMalwareScanStatus !== "clean" || !nonempty(row.pdfSha256) || !/^[a-f0-9]{64}$/i.test(row.pdfSha256) || !nonempty(row.pdfGenerationKey) || !/^[a-f0-9]{64}$/i.test(row.pdfGenerationKey)) return invalid();
    if (!("certificateName" in form) || !nonempty(form.certificateName) || form.certificateName.length > 150 || !nonempty(row.dashboardStudentId) || !("internId" in form) || form.internId !== row.dashboardStudentId || !("planCode" in form) || form.planCode !== plan.code || !("durationDays" in form) || form.durationDays !== plan.durationDays || !("internshipDomain" in form) || form.internshipDomain !== row.internship) return invalid();
    const expected = getCertificateExpectedWeeklyAssessments(plan.code, new Date(start), new Date(end));
    const weeklyEvidence = evidence as {
      totalRequiredWeeklyAssessments?: number;
      totalCompletedWeeklyAssessments?: number;
      weeklyAssessmentCompletionPercentage?: number;
      weeklyAssessmentResultMode?: string;
    };
    if (!Number.isSafeInteger(expected) || expected > plan.maximumWeekNumber || expected < 1 || weeklyEvidence.totalRequiredWeeklyAssessments !== expected || weeklyEvidence.totalCompletedWeeklyAssessments !== expected || weeklyEvidence.weeklyAssessmentCompletionPercentage !== 100 || weeklyEvidence.weeklyAssessmentResultMode !== "score-only") return invalid();
    const certificate = serializePublicCertificate(row as Parameters<typeof serializePublicCertificate>[0], checkedAt);
    if (!certificate.valid || certificate.certificateId !== identifier || !nonempty(certificate.studentName) || !nonempty(certificate.internship) || !certificate.issueDate) return invalid();
    if (request.signal.aborted) return response({ success: false, valid: false, certificate: null, message: "Verification request interrupted." }, 400);
    const latestRows = await model.find({ certificateId: identifier }).select("certificateId status workflowStatus eligibilityPolicyVersion pdfStatus issueDate expiryDate revokedAt updatedAt formRevision pdfFormRevision pdfVersion pdfTemplateVersion pdfMalwareScanStatus +pdfSha256 +pdfGenerationKey").limit(2).maxTimeMS(8000).lean().exec();
    if (latestRows.length !== 1) return invalid();
    const latest = latestRows[0];
    const latestStatus = getEffectiveCertificateStatus(latest as Parameters<typeof getEffectiveCertificateStatus>[0], new Date());
    if (latestStatus !== "issued") return invalid(latestStatus === "revoked" || latestStatus === "expired" || latestStatus === "pending" ? latestStatus : "invalid");
    if (String(latest._id) !== String(row._id) || timestamp(latest.updatedAt) !== timestamp(row.updatedAt) || latest.formRevision !== row.formRevision || latest.pdfFormRevision !== row.pdfFormRevision || latest.pdfVersion !== row.pdfVersion || latest.pdfTemplateVersion !== TEMPLATE_VERSION || latest.pdfMalwareScanStatus !== "clean" || latest.pdfSha256 !== row.pdfSha256 || latest.pdfGenerationKey !== row.pdfGenerationKey) return invalid();
    if (request.signal.aborted) return response({ success: false, valid: false, certificate: null, message: "Verification request interrupted." }, 400);

    const Operations = await getStudentOperationsModel();
    const [operationsRows, mainRows] = await Promise.all([
      Operations.find({ _id: row.operationsStudentId, mainStudentId: row.mainStudentId, applicationId: row.applicationId, studentId: row.studentId, dashboardStudentId: row.dashboardStudentId })
        .select("mainStudentId applicationId studentId dashboardStudentId dashboardStudentIdNormalized fullName isEmailVerified applicationStatus adminApprovalStatus adminApprovedBy adminApprovedAt assessmentStatus assessmentScore assessmentPassingScore resultStatus resultDeclaredAt internshipTrack internshipPlan internshipPlanCode internshipDurationDays internshipDurationMonths internshipSelectionAt internshipSelectionWindowStartedAt internshipSelectionDeadlineAt internshipId paymentStatus paymentAmount paymentCurrency paymentRecordId paymentVerifiedAt paymentCompletedAt paymentVerificationSource paymentReconciliationRequired paymentGatewayOrderStatus paymentGatewayPaymentStatus paymentRefundAmount paymentRefundedAt paymentRefundId checkoutLifecycleStatus paymentReconciledBy paymentReconciledAt operationsApprovalStatus operationsApprovedBy operationsApprovedAt studentOpsApprovalStatus studentOpsApprovedBy studentOpsApprovedAt studentOpsStatus operationsStatus syncStatus lastSyncedAt dashboardCredentialsGenerated dashboardCredentialsEmailSent dashboardCredentialsGeneratedAt dashboardCredentialsEmailSentAt")
        .limit(2).maxTimeMS(5000).lean().exec(),
      Student.find({ _id: row.mainStudentId, dashboardStudentId: row.dashboardStudentId })
        .select("_id applicantId studentId applicationId dashboardStudentId fullName isActive emailVerified emailVerifiedAt applicationStatus adminApprovalStatus adminApprovedBy adminApprovedAt assessmentStatus assessmentScore assessmentPassingScore resultStatus resultDeclaredAt internshipStatus internshipTrack internshipPlan internshipPlanCode internshipDurationMonths internshipDurationDays internshipStartedAt internshipEndsAt studentOpsApprovalStatus studentOpsApprovedBy studentOpsApprovedAt studentOpsStatus paymentStatus paymentAmount paymentCurrency paymentVerifiedAt paymentCompletedAt paymentVerificationSource paymentReconciliationRequired paymentGatewayOrderStatus paymentGatewayPaymentStatus razorpayOrderId razorpayPaymentId paymentRefundAmount paymentRefundedAt paymentRefundId checkoutLifecycleStatus operationsSyncStatus dashboardCredentialsGenerated dashboardCredentialsEmailSent")
        .limit(2).maxTimeMS(5000).lean().exec(),
    ]);
    if (operationsRows.length !== 1 || mainRows.length !== 1) return invalid();
    const operations = operationsRows[0];
    const mainStudent = mainRows[0];
    const liveStart = operations.internshipStartedAt;
    const liveEnd = operations.internshipEndsAt;
    const livePaymentRows = await Payment.collection.find({ orderId: row.paymentOrderId, paymentId: row.paymentTransactionId, studentId: row.studentId, applicationId: row.applicationId, status: "success", currency: plan.currency, archivedAt: null, gatewayOrderStatus: "paid", gatewayPaymentStatus: "captured", reconciliationRequired: { $ne: true }, checkoutClosure: { $in: [null, ""] }, checkoutClosedAt: null, totalRefundedAmount: { $in: [null, 0] }, totalRefundedAmountInPaise: { $in: [null, 0] }, verificationSource: { $in: ["razorpay_checkout", "razorpay_webhook", "admin_reconciliation"] }, verifiedAt: { $type: "date", $lte: checkedAt }, planCode: plan.code, planDurationDays: plan.durationDays, amount: plan.amount }, { maxTimeMS: 5000 }).limit(2).toArray();
    if (String(mainStudent._id) !== row.mainStudentId || mainStudent.fullName !== row.studentName || mainStudent.applicationId !== row.applicationId || mainStudent.studentId !== row.studentId ||
      !hasStudentMainAdminApproval(mainStudent) || !hasStudentVerifiedPayment(mainStudent) || mainStudent.studentOpsApprovalStatus !== "approved" || mainStudent.operationsSyncStatus !== "synced" || mainStudent.dashboardCredentialsGenerated !== true || mainStudent.dashboardCredentialsEmailSent !== true ||
      operations.dashboardStudentId !== row.dashboardStudentId || operations.internshipTrack !== row.internship || operations.internshipPlanCode !== plan.code || operations.internshipDurationDays !== plan.durationDays ||
      !(liveStart instanceof Date) || !(liveEnd instanceof Date) || liveStart.getTime() !== start || liveEnd.getTime() !== end ||
      !hasStudentOperationsMainAdminApproval(operations, checkedAt) || !hasStudentOperationsVerifiedPayment(operations, checkedAt) || !hasStudentOperationsApproval(operations, checkedAt) || !hasStudentOperationsCredentialDelivery(operations, checkedAt) || operations.dashboardCredentialsGenerated !== true ||
      operations.paymentRecordId !== String(row.paymentRecordId) || operations.razorpayOrderId !== row.paymentOrderId || operations.razorpayPaymentId !== row.paymentTransactionId || livePaymentRows.length !== 1 || String(livePaymentRows[0]._id) !== String(row.paymentRecordId)) return invalid();
    return response({ success: true, valid: true, status: "issued", certificate: {
      certificateId: certificate.certificateId,
      studentName: form.certificateName,
      certificateName: form.certificateName,
      internId: row.dashboardStudentId,
      organization: "CyberNet Technology",
      internshipPlan: plan.name,
      internshipCompletedAt: new Date(completed).toISOString(),
      internshipStartedAt: new Date(start).toISOString(),
      internshipEndsAt: new Date(end).toISOString(),
      internship: certificate.internship,
      internshipPlanCode: plan.code,
      internshipDurationDays: plan.durationDays,
      issueDate: certificate.issueDate,
      expiryDate: certificate.expiryDate,
      internshipStatus: "completed",
      verificationStatus: "verified",
      verifiedAt: checkedAt.toISOString(),
      verificationReference: randomUUID(),
      status: "issued",
    } });
  } catch (error: unknown) {
    console.error("[PUBLIC_CERTIFICATE_VERIFICATION]", { name: error instanceof Error ? error.name : "UnknownError" });
    return response({ success: false, valid: false, certificate: null, message: "Verification service is temporarily unavailable. Please retry." }, 503, 10);
  } finally {
    concurrent -= 1;
  }
}

export async function HEAD(request: NextRequest) {
  const result = await GET(request);
  return new NextResponse(null, { status: result.status, headers: result.headers });
}

export function OPTIONS(request: NextRequest) {
  if (!validRequest(request)) return response({ success: false, valid: false, certificate: null, message: "Invalid verification request." }, 400);
  return new NextResponse(null, { status: 204, headers: response({}).headers });
}

function methodNotAllowed() {
  const result = response({ success: false, valid: false, certificate: null, message: "Method not allowed." }, 405);
  result.headers.set("Allow", "GET, HEAD, OPTIONS");
  return result;
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
