import "server-only";

import { randomUUID, randomBytes } from "node:crypto";

import type { NextRequest } from "next/server";

import { ADMIN_AUTH_COOKIE_NAME, STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken, getVerifiedStudentCertificateFromToken, getVerifiedMainAdminFromToken } from "@/lib/auth";

import { requireStudentAdminCertificateAction, assertStudentAdminRequestOrigin, requireStudentAdminCertificateReview } from "@/lib/student-admin-auth";

import { getStudentOperationsModel, hasStudentOperationsMainAdminApproval, hasStudentOperationsPassedAssessment, hasStudentOperationsVerifiedPayment, hasStudentOperationsApproval } from "@/models/StudentOperations";

import { getCertificateModel, getCertificatePlan, getCertificateExpectedWeeklyAssessments, CERTIFICATE_VALIDATION_SELECT, CERTIFICATE_LIMITS, canAccessCertificateWithLiveProgress, canSubmitCertificateForm, canDownloadCertificate, serializeStudentCertificate, serializePublicCertificate, evaluateCertificateEligibility, type CertificateEligibilityEvidence } from "@/models/Certificate";

import { getVerifiedStudentProgress } from "@/services/student-progress.service";

import { getStudentProjectSubmissionModel } from "@/models/StudentProjectSubmission";

import { getStudentProjectModel, normalizeStudentProjectDomain } from "@/models/StudentProject";

import { connectStudentDB } from "@/lib/db";

import { generateCertificatePdf } from "@/services/certificate-pdf.service";

import { storeCertificatePdf, readCertificatePdf, type CertificateStorageReference } from "@/services/certificate-storage.service";

import { queueCertificateEmail } from "@/services/certificate-email.service";


export class CertificateServiceError extends Error {

  constructor(readonly code: string, message: string, readonly statusCode = 400) {

    super(message);

    this.name = "CertificateServiceError";

  }

}

function fail(code: string, message: string, status = 400): never {

  throw new CertificateServiceError(code, message, status);

}

function certificateIdentity(value: unknown): string {

  if (typeof value !== "string" || !/^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/i.test(value)) fail("INVALID_CERTIFICATE_ID", "Invalid certificate identifier.");

  return value.toUpperCase();

}

function identity(value: unknown): string {

  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) fail("INVALID_IDENTITY", "Invalid identity.");

  return value.toLowerCase();

}

function text(value: unknown, max: number, min = 0): string {

  if (typeof value !== "string") fail("INVALID_FIELD", "Invalid text field.");

  const result = value.normalize("NFKC").trim();

  if (result.length < min || result.length > max || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069<>]/.test(result)) fail("INVALID_FIELD", "Invalid text length or content.");

  return result;

}

function optionalString(value: unknown): string | undefined {

  return typeof value === "string" ? value : undefined;

}

function optionalDate(value: unknown): Date | undefined {

  return value instanceof Date && Number.isFinite(value.getTime()) ? value : undefined;

}

async function session(request: NextRequest) {

  assertStudentAdminRequestOrigin(request);

  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);

  const token = cookies.length === 1 ? cookies[0].value : "";

  const payload = token && token.length <= 8192 ? verifyAccessToken(token) : null;

  const now = Math.floor(Date.now() / 1000);

  if (!payload || payload.role !== "student" || payload.sessionType !== "student-dashboard" || !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) || payload.iat > now || payload.exp <= now || payload.exp <= payload.iat || payload.exp - payload.iat > 900) fail("INVALID_SESSION", "A valid certificate session is required.", 401);

  const user = await getVerifiedStudentCertificateFromToken(token);

  if (!user || user.role !== "student" || user.sessionType !== "student-dashboard" || user.id !== payload.sub || payload.exp * 1000 <= Date.now()) fail("INVALID_SESSION", "Your certificate session is no longer valid.", 401);

  const id = identity(user.id);

  return id;

}

async function mainAdmin(request: NextRequest) {

  assertStudentAdminRequestOrigin(request);

  const cookies = request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME);

  if (cookies.length !== 1 || !cookies[0].value) fail("UNAUTHORIZED", "Administrator authentication required.", 401);

  const actor = await getVerifiedMainAdminFromToken(cookies[0].value);

  if (!actor) fail("MAIN_ADMIN_REQUIRED", "Active Super Admin approval required.", 403);

  return identity(actor.id);

}

async function certificateFor(studentId: string) {

  const model = await getCertificateModel();

  const rows = await model.find({ mainStudentId: identity(studentId) }).select(CERTIFICATE_VALIDATION_SELECT).limit(2).maxTimeMS(8000).exec();

  if (rows.length > 1) fail("CERTIFICATE_RECONCILIATION_REQUIRED", "Duplicate certificate records require reconciliation.", 409);

  return rows[0] ?? null;

}

async function operationsFor(studentId: string) {

  const model = await getStudentOperationsModel();

  const rows = await model.find({ mainStudentId: identity(studentId) }).limit(2).maxTimeMS(8000).lean().exec();

  if (rows.length !== 1) fail("OPERATIONS_RECONCILIATION_REQUIRED", "Unique enrollment evidence required.", 409);

  return rows[0];

}

async function live(studentId: string) {

  const progress = await getVerifiedStudentProgress(studentId);

  const plan = getCertificatePlan(progress.planCode);

  if (!plan || progress.completionApprovalStatus !== "approved" || progress.completionApprovalMatches !== true || !/^[a-f0-9]{64}$/.test(progress.progressEvidenceDigest) || progress.durationDays !== plan.durationDays || progress.internshipEndsAt.getTime() - progress.internshipStartedAt.getTime() !== plan.durationDays * 86400000 || progress.internshipEndsAt.getTime() > Date.now()) fail("ENROLLMENT_MISMATCH", "Verified plan and completed duration required.", 409);

  if (progress.studentId !== studentId || progress.overallProgressPercentage !== 100 || !progress.progressVerified || !progress.completionEligible || !progress.certificateEligible || !progress.durationCompleted || progress.blockers.length) fail("CERTIFICATE_LOCKED", "Verified completion and Main Admin approval are required.", 403);

  const weekly = progress.weeklyAssessments;

  const expected = getCertificateExpectedWeeklyAssessments(progress.planCode, progress.internshipStartedAt, progress.internshipEndsAt, "curriculum" in weekly ? weekly.curriculum : undefined);

  if (expected < 1 || !weekly.progressVerified || !weekly.completionPolicyVerified || weekly.expectedAssessments !== expected || weekly.completedAssessments !== expected || weekly.verifiedAssessments !== expected || weekly.completionPercentage !== 100 || weekly.missedAssessments !== 0) fail("WEEKLY_COMPLETION_REQUIRED", "All required weekly assessments must be completed.", 409);

  return progress;

}

export async function getStudentCertificate(request: NextRequest) {

  const studentId = await session(request);

  const certificate = await certificateFor(studentId);

  if (!certificate) {

    if (await session(request) !== studentId) fail("SESSION_CHANGED", "Student session changed.", 401);

    return { unlocked: false, certificate: null, reason: "CERTIFICATE_REVIEW_REQUIRED" };

  }

  if (certificate.status === "issued" && canDownloadCertificate(certificate as unknown as Parameters<typeof canDownloadCertificate>[0], studentId)) {

    if (await session(request) !== studentId) fail("SESSION_CHANGED", "Student session changed.", 401);

    return { unlocked: true, certificate: serializeStudentCertificate(certificate as unknown as Parameters<typeof serializeStudentCertificate>[0], studentId), reason: null };

  }

  const progress = await getVerifiedStudentProgress(studentId);

  if (await session(request) !== studentId) fail("SESSION_CHANGED", "Student session changed.", 401);

  if (!canAccessCertificateWithLiveProgress(certificate as unknown as Parameters<typeof canAccessCertificateWithLiveProgress>[0], studentId, progress)) return { unlocked: false, certificate: null, reason: "CERTIFICATE_LOCKED" };

  return { unlocked: true, certificate: serializeStudentCertificate(certificate as unknown as Parameters<typeof serializeStudentCertificate>[0], studentId), reason: null };

}

export async function requestCertificateReview(request: NextRequest, studentId: string) {

  requireMutation(request);

  const actor = await requireStudentAdminCertificateReview(request);

  studentId = identity(studentId);

  const progress = await live(studentId);

  const row = await operationsFor(studentId);

  const plan = getCertificatePlan(progress.planCode);

  if (!row || !plan || row.dashboardStudentId !== progress.internId || row.internshipPlanCode !== plan.code || !row.paymentRecordId) fail("ENROLLMENT_RECONCILIATION_REQUIRED", "Enrollment evidence requires reconciliation.", 409);

  const existing = await certificateFor(studentId);

  if (existing) {

    if (existing.dashboardStudentId !== progress.internId || existing.internshipPlanCode !== plan.code || existing.paymentRecordId !== row.paymentRecordId || existing.operationsStudentId !== String(row._id) || optionalDate(existing.internshipStartedAt)?.getTime() !== progress.internshipStartedAt.getTime() || optionalDate(existing.internshipEndsAt)?.getTime() !== progress.internshipEndsAt.getTime()) fail("ENROLLMENT_MISMATCH", "Existing certificate requires reconciliation.", 409);

    return { certificateId: existing.certificateId, workflowStatus: existing.workflowStatus };

  }

  if ((await requireStudentAdminCertificateReview(request)).id !== actor.id) fail("SESSION_CHANGED", "Administrator session changed.", 401);

  const latestProgress = await live(studentId);
  if (latestProgress.progressEvidenceDigest !== progress.progressEvidenceDigest) fail("COMPLETION_EVIDENCE_CHANGED", "Completion evidence changed. Refresh before retrying.", 409);
  const latestOperations = await operationsFor(studentId);
  if (String(latestOperations._id) !== String(row._id) || latestOperations.progressEvidenceDigest !== progress.progressEvidenceDigest || latestOperations.paymentRecordId !== row.paymentRecordId) fail("ENROLLMENT_MISMATCH", "Enrollment evidence changed.", 409);

  const model = await getCertificateModel();

  const indexes = await model.collection.indexes();

  if (!["certificateId", "mainStudentId"].every(field => indexes.some(index => index.unique === true && !index.partialFilterExpression && !index.sparse && Object.keys(index.key).length === 1 && index.key[field] === 1))) fail("CERTIFICATE_INDEX_REQUIRED", "Certificate uniqueness indexes require migration.", 503);

  try {

  const record = await model.create({ certificateId: `CN-CERT-${randomUUID().toUpperCase()}`, mainStudentId: studentId, operationsStudentId: String(row._id), applicationId: row.applicationId, studentId: row.studentId, dashboardStudentId: row.dashboardStudentId, studentName: row.fullName, email: row.email, internship: row.internshipTrack, internshipPlan: plan.name, internshipPlanCode: plan.code, internshipDurationDays: plan.durationDays, internshipDurationMonths: plan.durationMonths, internshipStartedAt: row.internshipStartedAt, internshipEndsAt: row.internshipEndsAt, internshipCompletedAt: row.internshipCompletedAt, paymentRecordId: row.paymentRecordId, paymentOrderId: row.razorpayOrderId, paymentTransactionId: row.razorpayPaymentId, paymentAmount: plan.amount, paymentAmountInPaise: plan.amountInPaise, paymentCurrency: plan.currency, overallProgressPercentage: 100, auditTrail: [{ action: "created", actorId: actor.id, actorRole: "Student Operations Admin", occurredAt: new Date() }] });

  return { certificateId: record.certificateId, workflowStatus: record.workflowStatus };

  } catch (error) {

    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {

      const concurrent = await certificateFor(studentId);

      if (concurrent && concurrent.dashboardStudentId === progress.internId && concurrent.internshipPlanCode === plan.code && concurrent.paymentRecordId === row.paymentRecordId && concurrent.operationsStudentId === String(row._id)) return { certificateId: concurrent.certificateId, workflowStatus: concurrent.workflowStatus };

      fail("CERTIFICATE_RECONCILIATION_REQUIRED", "Certificate identity conflict.", 409);

    }

    throw error;

  }

}

export async function approveCertificateEligibility(request: NextRequest, studentId: string) {

  requireMutation(request);

  const actorId = await mainAdmin(request);

  studentId = identity(studentId);

  const progress = await live(studentId);

  const certificate = await certificateFor(studentId);

  if (!certificate || certificate.workflowStatus !== "eligibility-review") fail("INVALID_WORKFLOW", "Pending certificate review required.", 409);

  const row = await operationsFor(studentId);

  if (!row || row.dashboardStudentId !== progress.internId || certificate.dashboardStudentId !== progress.internId || certificate.internshipPlanCode !== progress.planCode) fail("ENROLLMENT_MISMATCH", "Enrollment requires reconciliation.", 409);

  const plan = getCertificatePlan(progress.planCode);

  if (!plan || certificate.internshipDurationDays !== plan.durationDays || certificate.operationsStudentId !== String(row._id) || certificate.applicationId !== row.applicationId || certificate.paymentRecordId !== row.paymentRecordId || certificate.paymentOrderId !== row.razorpayOrderId || certificate.paymentTransactionId !== row.razorpayPaymentId || optionalDate(certificate.internshipStartedAt)?.getTime() !== progress.internshipStartedAt.getTime() || optionalDate(certificate.internshipEndsAt)?.getTime() !== progress.internshipEndsAt.getTime()) fail("ENROLLMENT_MISMATCH", "Certificate enrollment evidence changed.", 409);

  const connection = await connectStudentDB();

  const [submissions, catalog] = await Promise.all([

    getStudentProjectSubmissionModel(connection),

    getStudentProjectModel(connection)

  ]);

  const domainKey = normalizeStudentProjectDomain(progress.domain);

  const finals = await catalog.find({

    domainKey, status: "published", projectType: "final", requiredForCompletion: true,

    $or: [{ scheduleScope: "shared" }, { planCode: progress.planCode, durationDays: progress.durationDays }]

  }).select("+document").limit(1001).maxTimeMS(8000).lean().exec();

  if (!progress.projects.completed || progress.projects.approved !== progress.projects.required || !finals.length || finals.length > 1000) fail("PROJECT_EVIDENCE_REQUIRED", "All required projects and a final project must be approved.", 409);

  const finalIds = finals.map(item => item.projectId);

  const projects = await submissions.find({

    studentId, internId: progress.internId, domainKey, planCode: progress.planCode,

    internshipStartedAt: progress.internshipStartedAt, internshipEndsAt: progress.internshipEndsAt,

    projectId: { $in: finalIds }, status: "approved"

  }).select("+attempts").limit(1001).maxTimeMS(8000).lean().exec();

  if (projects.length !== finals.length) fail("PROJECT_EVIDENCE_REQUIRED", "Approved final project evidence required.", 409);

  const verified = finals.map(item => {

    const matches = projects.filter(entry => entry.projectId === item.projectId);

    const project = matches[0];

    const review = project?.attempts?.[project.attempts.length - 1];

    const reviewedAt = optionalDate(review?.reviewedAt);

    const approvedAt = optionalDate(project?.approvedAt);

    if (matches.length !== 1 || !project || !review || review.status !== "approved" ||

        String(project.projectObjectId) !== String(item._id) || project.projectVersion !== item.__v ||

        !review.reviewedBy || !["Main Admin", "Student Operations Admin"].includes(String(review.reviewedByRole)) ||

        !reviewedAt || reviewedAt > new Date() ||

        !approvedAt || approvedAt.getTime() !== reviewedAt.getTime() ||

        !review.zip || !/^[a-f0-9]{24}$/i.test(review.zip.storageId) || !/^[a-f0-9]{64}$/.test(review.zip.sha256)) {

      fail("PROJECT_EVIDENCE_REQUIRED", "Verified final project ZIP review required.", 409);

    }

    return { project, review };

  });

  verified.sort((a, b) => b.review.reviewedAt!.getTime() - a.review.reviewedAt!.getTime() || a.project.projectId.localeCompare(b.project.projectId));

  const { project, review } = verified[0];

  const now = new Date();

  if (!hasStudentOperationsMainAdminApproval(row, now) || !hasStudentOperationsPassedAssessment(row) || !hasStudentOperationsVerifiedPayment(row, now) || !hasStudentOperationsApproval(row, now)) fail("ENROLLMENT_EVIDENCE_INVALID", "Verified enrollment evidence required.", 409);

  const learningProgressPercentage = typeof row.learningProgressPercentage === "number" ? row.learningProgressPercentage : undefined;

  const evidence: CertificateEligibilityEvidence = { mainAdminApproved: true, mainAdminApprovedBy: optionalString(row.adminApprovedBy), mainAdminApprovedAt: optionalDate(row.adminApprovedAt), assessmentPassed: true, paymentVerified: true, paymentVerifiedAt: optionalDate(row.paymentVerifiedAt), paymentReconciliationRequired: false, paymentRefundAmount: 0, studentOperationsApproved: true, studentOperationsApprovedBy: optionalString(row.operationsApprovedBy), studentOperationsApprovedAt: optionalDate(row.operationsApprovedAt), internshipCompleted: true, internshipCompletedAt: optionalDate(row.internshipCompletedAt), overallProgressPercentage: 100, learningCompleted: row.learningStatus === "completed", learningProgressPercentage, attendanceEligible: progress.attendance.completed, attendancePercentage: progress.attendance.percentage, tasksCompleted: progress.tasks.tasksCompleted, taskCompletionPercentage: progress.tasks.taskCompletionPercentage, totalRequiredTasks: progress.tasks.totalRequiredTasks, totalApprovedTasks: progress.tasks.totalApprovedRequiredTasks, weeklyAssessmentsCompleted: progress.weeklyAssessments.completionPolicyVerified, assessmentCurriculum: "curriculum" in progress.weeklyAssessments ? progress.weeklyAssessments.curriculum : undefined, totalRequiredWeeklyAssessments: progress.weeklyAssessments.expectedAssessments, totalCompletedWeeklyAssessments: progress.weeklyAssessments.completedAssessments, weeklyAssessmentCompletionPercentage: progress.weeklyAssessments.completionPercentage, weeklyAssessmentResultMode: "score-only", codingCompleted: progress.coding.completed, totalRequiredCodingQuestions: progress.coding.required, totalAcceptedCodingQuestions: progress.coding.solved, projectRequired: true, projectApproved: progress.projects.completed, projectAssignmentId: optionalString(project.projectId), projectReviewedBy: optionalString(review.reviewedBy), projectReviewedAt: optionalDate(review.reviewedAt), finalAssessmentRequired: false, finalAssessmentPassed: false, certificateEligible: true, eligibilityVerifiedBy: actorId, eligibilityVerifiedAt: now, evidenceVersion: 4 };

  if (!evaluateCertificateEligibility(evidence, now).eligible) fail("ELIGIBILITY_EVIDENCE_INVALID", "Completion evidence requires reconciliation.", 409);

  if (await mainAdmin(request) !== actorId) fail("SESSION_CHANGED", "Administrator session changed.", 401);

  const latestProgress = await live(studentId);
  if (latestProgress.progressEvidenceDigest !== progress.progressEvidenceDigest) fail("COMPLETION_EVIDENCE_CHANGED", "Completion evidence changed. Refresh before retrying.", 409);

  certificate.set({ eligibilityEvidence: evidence, overallProgressPercentage: 100, eligibilityApprovalStatus: "approved", eligibilityApprovedBy: actorId, eligibilityApprovedByRole: "Super Admin", eligibilityApprovedAt: now, dashboardCertificateUnlocked: true, dashboardCertificateUnlockedAt: now, dashboardCertificateUnlockedBy: actorId, workflowStatus: "eligibility-approved", formStatus: "available" });

  certificate.auditTrail.push({ action: "eligibility-approved", actorId, actorRole: "Super Admin", occurredAt: now });

  if (certificate.auditTrail.length > CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES) certificate.auditTrail.splice(0, certificate.auditTrail.length - CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES);

  await saveTransition(certificate);

  return { certificateId: certificate.certificateId, workflowStatus: certificate.workflowStatus };

}

export async function submitCertificateForm(request: NextRequest, input: { certificateName: string; institutionName?: string; qualification?: string; studentNote?: string; declarationAccepted: boolean }) {

  requireMutation(request);

  const studentId = await session(request);

  const progress = await live(studentId);

  const certificate = await certificateFor(studentId);

  if (!certificate || !canAccessCertificateWithLiveProgress(certificate as unknown as Parameters<typeof canAccessCertificateWithLiveProgress>[0], studentId, progress) || !canSubmitCertificateForm(certificate as unknown as Parameters<typeof canSubmitCertificateForm>[0], studentId)) fail("FORM_LOCKED", "Certificate form is locked.", 403);

  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !["certificateName", "institutionName", "qualification", "studentNote", "declarationAccepted"].includes(key))) fail("INVALID_FORM", "Invalid certificate form.");

  if (input.declarationAccepted !== true) fail("DECLARATION_REQUIRED", "Declaration must be accepted.");

  if (!/\p{L}/u.test(text(input.certificateName, 150, 2))) fail("INVALID_NAME", "Certificate name must contain a letter.");

  const currentRevision = certificate.formRevision;

  if (typeof currentRevision !== "number" || !Number.isSafeInteger(currentRevision) || currentRevision < 0) fail("INVALID_FORM_REVISION", "Certificate form revision requires reconciliation.", 409);

  const revision = currentRevision + 1;

  if (revision > CERTIFICATE_LIMITS.MAX_FORM_REVISIONS) fail("REVISION_LIMIT", "Form revision limit reached.", 409);

  const now = new Date();

  certificate.set({ studentForm: { internId: certificate.dashboardStudentId, fullName: certificate.studentName, certificateName: text(input.certificateName, 150, 2), email: certificate.email, internshipDomain: certificate.internship, planCode: certificate.internshipPlanCode, durationDays: certificate.internshipDurationDays, institutionName: text(input.institutionName ?? "", 200), qualification: text(input.qualification ?? "", 150), studentNote: text(input.studentNote ?? "", 500), declarationAccepted: true, declarationVersion: 1, submittedByStudentId: studentId, submittedAt: now, revision }, formRevision: revision, formSubmittedAt: now, correctionReason: "", correctionRequestedAt: undefined, correctionRequestedBy: "", formReviewedAt: undefined, formReviewedBy: "", formReviewedByRole: "", formVerifiedAt: undefined, formVerifiedBy: "", formReviewNotes: "", formStatus: "submitted", workflowStatus: "form-submitted" });

  certificate.auditTrail.push({ action: revision === 1 ? "form-submitted" : "form-resubmitted", actorId: studentId, actorRole: "Student", occurredAt: now });

  if (await session(request) !== studentId) fail("SESSION_CHANGED", "Student session changed.", 401);

  await live(studentId);

  if (certificate.auditTrail.length > CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES) certificate.auditTrail.splice(0, certificate.auditTrail.length - CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES);

  await saveTransition(certificate);

  return serializeStudentCertificate(certificate as unknown as Parameters<typeof serializeStudentCertificate>[0], studentId);

}

export async function verifyPublicCertificate(identifier: string) {

  const value = text(identifier, 128, 16);

  if (!/^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/i.test(value)) fail("INVALID_CERTIFICATE_ID", "Invalid certificate identifier.", 400);

  const model = await getCertificateModel();

  const rows = await model.find({ certificateId: value.toUpperCase(), status: { $in: ["issued", "revoked", "expired"] } }).select(CERTIFICATE_VALIDATION_SELECT).limit(2).maxTimeMS(8000).lean().exec();

  if (rows.length !== 1) return { valid: false, status: "invalid", certificate: null };

  const result = serializePublicCertificate(rows[0] as unknown as Parameters<typeof serializePublicCertificate>[0]);

  return { valid: result.valid, status: result.status, certificate: result.valid ? result : null };

}

type ReviewInput = { revision: number; decision: "verify" | "request-correction"; reason?: string };

async function requireCurrentCertificate(studentId: string) {

  const progress = await live(studentId);

  const certificate = await certificateFor(studentId);

  if (!certificate || certificate.status !== "pending" || !canAccessCertificateWithLiveProgress(certificate as unknown as Parameters<typeof canAccessCertificateWithLiveProgress>[0], studentId, progress)) fail("CERTIFICATE_LOCKED", "Current approved certificate evidence required.", 409);

  const row = await operationsFor(studentId);

  if (certificate.dashboardStudentId !== progress.internId || certificate.internshipPlanCode !== progress.planCode || certificate.internshipDurationDays !== progress.durationDays || certificate.operationsStudentId !== String(row._id) || certificate.applicationId !== row.applicationId || certificate.paymentRecordId !== row.paymentRecordId || certificate.paymentOrderId !== row.razorpayOrderId || certificate.paymentTransactionId !== row.razorpayPaymentId || optionalDate(certificate.internshipStartedAt)?.getTime() !== progress.internshipStartedAt.getTime() || optionalDate(certificate.internshipEndsAt)?.getTime() !== progress.internshipEndsAt.getTime()) fail("ENROLLMENT_MISMATCH", "Certificate enrollment evidence changed.", 409);

  return certificate;

}

async function saveTransition(certificate: NonNullable<Awaited<ReturnType<typeof certificateFor>>>) {

  if (certificate.auditTrail.length > CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES) certificate.auditTrail.splice(0, certificate.auditTrail.length - CERTIFICATE_LIMITS.MAX_AUDIT_ENTRIES);

  try { await certificate.save(); } catch (error) {

    if (error instanceof Error && error.name === "VersionError") fail("CONCURRENT_UPDATE", "Certificate changed. Refresh before retrying.", 409);

    throw error;

  }

  return { certificateId: certificate.certificateId, workflowStatus: certificate.workflowStatus, formStatus: certificate.formStatus, pdfStatus: certificate.pdfStatus, status: certificate.status, formRevision: certificate.formRevision };

}

export async function reviewCertificateForm(request: NextRequest, studentId: string, input: ReviewInput) {

  requireMutation(request);

  const actor = await certificateReviewer(request, "reviewForm");

  const actorId = actor.id;

  studentId = identity(studentId);

  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !["revision", "decision", "reason"].includes(key)) || !Number.isSafeInteger(input.revision) || input.revision < 1 || !["verify", "request-correction"].includes(input.decision)) fail("INVALID_REVIEW", "Valid form revision and decision required.");

  const reason = text(input.reason ?? "", 1000, input.decision === "request-correction" ? 10 : 0);

  const certificate = await requireCurrentCertificate(studentId);

  const workflowStatus = certificate.workflowStatus;

  const formStatus = certificate.formStatus;

  const studentForm = certificate.studentForm as { revision?: unknown; declarationAccepted?: unknown } | null | undefined;

  if (typeof workflowStatus !== "string" || typeof formStatus !== "string" || !["form-submitted", "form-under-review"].includes(workflowStatus) || !["submitted", "under-review"].includes(formStatus) || certificate.formRevision !== input.revision || !studentForm || studentForm.revision !== input.revision || studentForm.declarationAccepted !== true || certificate.pdfStatus !== "not-uploaded") fail("INVALID_WORKFLOW", "Current submitted form required.", 409);

  await live(studentId);

  if ((await certificateReviewer(request, "reviewForm")).id !== actorId) fail("SESSION_CHANGED", "Administrator session changed.", 401);

  const now = new Date();

  const verified = input.decision === "verify";

  certificate.set({ formReviewedAt: now, formReviewedBy: actorId, formReviewedByRole: actor.role, formReviewNotes: reason, formStatus: verified ? "verified" : "correction-required", workflowStatus: verified ? "form-verified" : "correction-required", formVerifiedAt: verified ? now : undefined, formVerifiedBy: verified ? actorId : "", correctionReason: verified ? "" : reason, correctionRequestedAt: verified ? undefined : now, correctionRequestedBy: verified ? "" : actorId });

  certificate.auditTrail.push({ action: verified ? "form-verified" : "correction-requested", actorId, actorRole: actor.role, occurredAt: now });

  const result = await saveTransition(certificate);
  if (!verified) return { ...result, pdfGenerationRequired: false };
  try {
    const draft = await generateCertificateDraft(request, studentId, input.revision);
    return { ...result, ...draft, pdfGenerationRequired: false };
  } catch {
    return { ...result, pdfGenerationRequired: true };
  }

}

type ReviewAction = "reviewForm" | "preview" | "generateDraft";

async function certificateReviewer(request: NextRequest, action: ReviewAction) {

  if (request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME).length > 0) {

    return { id: await mainAdmin(request), role: "Super Admin" as const };

  }

  const actor = await requireStudentAdminCertificateAction(request, action);

  return { id: actor.id, role: "Student Operations Admin" as const };

}

function requireMutation(request: NextRequest) {

  assertStudentAdminRequestOrigin(request);

  if (!["POST", "PATCH", "PUT"].includes(request.method.toUpperCase())) fail("METHOD_NOT_ALLOWED", "Mutation request required.", 405);

}

function reference(certificate: NonNullable<Awaited<ReturnType<typeof certificateFor>>>): CertificateStorageReference {

  const pdfFormRevision = certificate.pdfFormRevision;

  const pdfTemplateVersion = certificate.pdfTemplateVersion;

  const pdfFileSize = certificate.pdfFileSize;

  if (typeof pdfFormRevision !== "number" || typeof pdfTemplateVersion !== "number" || typeof pdfFileSize !== "number") fail("INVALID_FIELD", "Invalid certificate PDF metadata.");

  return { certificateId: String(certificate.certificateId), mainStudentId: String(certificate.mainStudentId), pdfStorageKey: String(certificate.pdfStorageKey ?? ""), pdfGenerationKey: String(certificate.pdfGenerationKey ?? ""), pdfFormRevision, pdfTemplateVersion, pdfSha256: String(certificate.pdfSha256 ?? ""), pdfFileName: String(certificate.pdfFileName ?? ""), pdfFileSize, pdfContentType: "application/pdf" };

}

function checkRevision(certificate: NonNullable<Awaited<ReturnType<typeof certificateFor>>>, revision: number) {

  if (!Number.isSafeInteger(revision) || revision < 1 || revision > CERTIFICATE_LIMITS.MAX_FORM_REVISIONS || certificate.formRevision !== revision || certificate.formStatus !== "verified") fail("FORM_CHANGED", "Current verified form required.", 409);

}

export async function previewCertificate(request: NextRequest, studentId: string, revision: number) {

  const actor = await certificateReviewer(request, "preview");

  studentId = identity(studentId);

  const certificate = await requireCurrentCertificate(studentId);

  checkRevision(certificate, revision);

  const issueDate = certificate.pdfStatus === "uploaded" || certificate.pdfStatus === "verified" ? (await readCertificatePdf(reference(certificate))).issueDate : new Date();

  const pdf = await generateCertificatePdf(certificate, { mode: "preview", issueDate });

  const latest = await requireCurrentCertificate(studentId);

  checkRevision(latest, revision);

  if ((await certificateReviewer(request, "preview")).id !== actor.id) fail("SESSION_CHANGED", "Administrator session changed.", 401);

  return pdf;

}

export async function generateCertificateDraft(request: NextRequest, studentId: string, revision: number) {

  requireMutation(request);

  const actor = await certificateReviewer(request, "generateDraft");

  studentId = identity(studentId);

  const certificate = await requireCurrentCertificate(studentId);

  checkRevision(certificate, revision);

  const existingPdf = (certificate.workflowStatus === "awaiting-pdf" && certificate.pdfStatus === "uploaded") || (certificate.workflowStatus === "pdf-verified" && certificate.pdfStatus === "verified");

  if (existingPdf) {

    const storedPdf = await readCertificatePdf(reference(certificate));

    if (issueDay(storedPdf.issueDate) === issueDay(new Date())) {

      if ((await certificateReviewer(request, "generateDraft")).id !== actor.id) fail("SESSION_CHANGED", "Administrator session changed.", 401);

      return { certificateId: certificate.certificateId, workflowStatus: certificate.workflowStatus, pdfStatus: certificate.pdfStatus };

    }

    if (actor.role !== "Super Admin") fail("MAIN_ADMIN_REQUIRED", "Main Admin must regenerate an outdated PDF.", 403);

  } else if (certificate.workflowStatus !== "form-verified" || certificate.pdfStatus !== "not-uploaded") fail("INVALID_WORKFLOW", "Verified form required.", 409);

  if (typeof certificate.pdfVersion !== "number" || !Number.isSafeInteger(certificate.pdfVersion) || certificate.pdfVersion < 0 || certificate.pdfVersion >= 100) fail("PDF_VERSION_LIMIT", "PDF version requires reconciliation.", 409);

  const pdf = await generateCertificatePdf(certificate, { mode: "final", issueDate: new Date() });

  const stored = await storeCertificatePdf({ certificateId: text(certificate.certificateId, 128, 16), mainStudentId: studentId, pdf });

  await readCertificatePdf(stored);

  await live(studentId);

  if ((await certificateReviewer(request, "generateDraft")).id !== actor.id) fail("SESSION_CHANGED", "Administrator session changed.", 401);

  const now = new Date();

  const { certificateId: _certificateId, mainStudentId: _mainStudentId, ...fields } = stored;

  void _certificateId;

  void _mainStudentId;

  certificate.set({ ...fields, pdfGeneratedAt: pdf.pdfGeneratedAt, pdfVersion: typeof certificate.pdfVersion === "number" ? certificate.pdfVersion + 1 : 1, pdfUploadedAt: now, pdfUploadedBy: actor.id, pdfUploadedByRole: actor.role, pdfStatus: "uploaded", pdfMalwareScanStatus: "pending", pdfVerifiedAt: undefined, pdfVerifiedBy: "", pdfMalwareScannedAt: undefined, workflowStatus: "awaiting-pdf" });

  certificate.auditTrail.push({ action: "pdf-uploaded", actorId: actor.id, actorRole: actor.role, occurredAt: now });

  return saveTransition(certificate);

}

function issueDay(date: Date): string {

  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

}

async function scanPdf(bytes: Buffer, sha256: string) {

  const endpoint = process.env.CERTIFICATE_SCAN_URL;

  const secret = process.env.CERTIFICATE_SCAN_TOKEN;

  if (!endpoint || !secret || secret.length < 32 || secret.length > 2048 || !/^[\x21-\x7e]+$/.test(secret)) fail("SCAN_UNAVAILABLE", "Trusted PDF security scanner is not configured.", 503);

  let url: URL;

  try { url = new URL(endpoint); } catch { fail("SCAN_UNAVAILABLE", "Invalid scanner configuration.", 503); }

  if (url.protocol !== "https:" || url.username || url.password || url.hash) fail("SCAN_UNAVAILABLE", "Secure scanner configuration required.", 503);

  const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/pdf", "X-Content-SHA256": sha256 }, body: new Uint8Array(bytes), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) }).catch(() => fail("SCAN_UNAVAILABLE", "PDF security scanner unavailable.", 503));

  if (!response.ok) fail("SCAN_UNAVAILABLE", "PDF security scan failed.", 503);

  const reader = response.body?.getReader();

  if (!reader) fail("SCAN_UNAVAILABLE", "Invalid scanner response.", 503);

  const chunks: Uint8Array[] = [];

  let size = 0;

  try {

    while (true) {

      const { done, value } = await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > 8192) { await reader.cancel(); fail("SCAN_UNAVAILABLE", "Scanner response too large.", 503); }

      chunks.push(value);

    }

  } finally { reader.releaseLock(); }

  let result: unknown;

  try { result = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); } catch { fail("SCAN_UNAVAILABLE", "Invalid scanner response.", 503); }

  if (!result || typeof result !== "object" || !("status" in result) || !("sha256" in result) || result.status !== "clean" || result.sha256 !== sha256) fail("SCAN_NOT_CLEAN", "Verified clean scan required.", 409);

}

export async function verifyCertificatePdf(request: NextRequest, studentId: string, revision: number) {

  requireMutation(request);

  const actorId = await mainAdmin(request);

  studentId = identity(studentId);

  const certificate = await requireCurrentCertificate(studentId);

  checkRevision(certificate, revision);

  if (certificate.workflowStatus !== "awaiting-pdf" || certificate.pdfStatus !== "uploaded") fail("INVALID_WORKFLOW", "Stored PDF required.", 409);

  const pdf = await readCertificatePdf(reference(certificate));

  if (issueDay(pdf.issueDate) !== issueDay(new Date())) fail("PDF_DATE_CHANGED", "Regenerate the PDF before verification.", 409);

  await scanPdf(pdf.bytes, pdf.pdfSha256);

  const scannedAt = new Date();

  await live(studentId);

  if (await mainAdmin(request) !== actorId) fail("SESSION_CHANGED", "Administrator session changed.", 401);

  const now = new Date();

  if (issueDay(pdf.issueDate) !== issueDay(now)) fail("PDF_DATE_CHANGED", "Regenerate the PDF before verification.", 409);

  certificate.set({ pdfStatus: "verified", pdfMalwareScanStatus: "clean", pdfMalwareScannedAt: scannedAt, pdfVerifiedAt: now, pdfVerifiedBy: actorId, workflowStatus: "pdf-verified" });

  certificate.auditTrail.push({ action: "pdf-verified", actorId, actorRole: "Super Admin", occurredAt: now });

  return saveTransition(certificate);

}

export async function issueCertificate(request: NextRequest, studentId: string, revision: number) {

  requireMutation(request);

  const actorId = await mainAdmin(request);

  studentId = identity(studentId);

  const certificate = await requireCurrentCertificate(studentId);

  checkRevision(certificate, revision);

  if (certificate.workflowStatus !== "pdf-verified" || certificate.pdfStatus !== "verified" || certificate.pdfMalwareScanStatus !== "clean") fail("PDF_VERIFICATION_REQUIRED", "Verified private PDF required.", 409);

  const pdf = await readCertificatePdf(reference(certificate));

  await live(studentId);

  if (await mainAdmin(request) !== actorId) fail("SESSION_CHANGED", "Administrator session changed.", 401);

  const now = new Date();

  if (issueDay(pdf.issueDate) !== issueDay(now)) fail("PDF_DATE_CHANGED", "PDF must be regenerated for the current issue date.", 409);

  if ((optionalDate(certificate.expiryDate)?.getTime() ?? Infinity) <= now.getTime()) fail("CERTIFICATE_EXPIRED", "Certificate expiry requires review.", 409);

  const verificationUrl = new URL("https://cncareers.me/certificate");

  verificationUrl.searchParams.set("certificateId", text(certificate.certificateId, 128, 16));

  certificate.set({ status: "issued", workflowStatus: "issued", issueDate: now, issuedById: actorId, issuedByRole: "Super Admin", verificationToken: randomBytes(32).toString("hex"), verificationUrl: verificationUrl.toString(), studentDownloadEnabled: true, studentDownloadEnabledAt: now });

  certificate.auditTrail.push({ action: "issued", actorId, actorRole: "Super Admin", occurredAt: now });

  const result = await saveTransition(certificate);

  try {
    if (await mainAdmin(request) !== actorId) return { ...result, downloadEnabled: true, emailQueued: false, emailRetryRequired: true };
    const delivery = await queueCertificateEmail(request, { certificateId: certificateIdentity(result.certificateId), mainStudentId: studentId });
    return { ...result, downloadEnabled: true, emailQueued: true, delivery };
  } catch {
    return { ...result, downloadEnabled: true, emailQueued: false, emailRetryRequired: true };
  }

}

export async function approveAndSendCertificate(request: NextRequest, studentId: string, revision: number) {

  requireMutation(request);

  const actorId = await mainAdmin(request);

  studentId = identity(studentId);

  const existing = await certificateFor(studentId);

  if (!Number.isSafeInteger(revision) || revision < 1 || revision > CERTIFICATE_LIMITS.MAX_FORM_REVISIONS || !existing || existing.formRevision !== revision) fail("FORM_CHANGED", "Current certificate revision required.", 409);

  if (existing.status === "issued" && !canDownloadCertificate(existing as unknown as Parameters<typeof canDownloadCertificate>[0], studentId)) fail("CERTIFICATE_NOT_DELIVERABLE", "Valid issued certificate required.", 409);

  const result = existing.status === "issued" ? { certificateId: existing.certificateId, status: existing.status } : await issueCertificate(request, studentId, revision);

  if ("emailQueued" in result && result.emailQueued === true) return result;
  if (await mainAdmin(request) !== actorId) fail("SESSION_CHANGED", "Administrator session changed.", 401);

  try {

    const delivery = await queueCertificateEmail(request, { certificateId: certificateIdentity(result.certificateId), mainStudentId: identity(studentId) });

    return { ...result, emailQueued: true, delivery };

  } catch {

    return { ...result, emailQueued: false, emailRetryRequired: true };

  }

}

export async function downloadStudentCertificate(request: NextRequest) {

  const studentId = await session(request);

  const certificate = await certificateFor(studentId);

  if (!certificate || !canDownloadCertificate(certificate as unknown as Parameters<typeof canDownloadCertificate>[0], studentId)) fail("DOWNLOAD_LOCKED", "Issued certificate required.", 403);

  const pdf = await readCertificatePdf(reference(certificate));

  const latest = await certificateFor(studentId);

  if (!latest || !canDownloadCertificate(latest as unknown as Parameters<typeof canDownloadCertificate>[0], studentId) || latest.pdfSha256 !== pdf.pdfSha256 || latest.pdfVersion !== certificate.pdfVersion || latest.certificateId !== certificate.certificateId || await session(request) !== studentId) fail("DOWNLOAD_LOCKED", "Certificate access changed.", 403);

  return pdf;

}

export default Object.freeze({ getStudentCertificate, requestCertificateReview, approveCertificateEligibility, submitCertificateForm, verifyPublicCertificate, reviewCertificateForm, previewCertificate, generateCertificateDraft, verifyCertificatePdf, issueCertificate, approveAndSendCertificate, downloadStudentCertificate });
