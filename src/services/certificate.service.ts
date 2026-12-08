import "server-only";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import connectDB from "@/lib/db";
import Admin from "@/models/Admin";
import { ADMIN_AUTH_COOKIE_NAME, STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { requireStudentAdminCertificateReview } from "@/lib/student-admin-auth";
import { getStudentOperationsModel } from "@/models/StudentOperations";
import { getCertificateModel, getCertificatePlan, CERTIFICATE_VALIDATION_SELECT, CERTIFICATE_LIMITS, canAccessCertificateWithLiveProgress, canSubmitCertificateForm, serializeStudentCertificate, serializePublicCertificate, evaluateCertificateEligibility, type CertificateEligibilityEvidence } from "@/models/Certificate";
import { getVerifiedStudentProgress } from "@/services/student-progress.service";
import { getProjectSubmissionModel } from "@/models/ProjectSubmission";

export class CertificateServiceError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode = 400) {
    super(message);
    this.name = "CertificateServiceError";
  }
}
function fail(code: string, message: string, status = 400): never {
  throw new CertificateServiceError(code, message, status);
}
function identity(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) fail("INVALID_IDENTITY", "Invalid identity.");
  return value.toLowerCase();
}
function text(value: unknown, max: number, min = 0): string {
  if (typeof value !== "string") fail("INVALID_FIELD", "Invalid text field.");
  const result = value.normalize("NFKC").trim();
  if (result.length < min || result.length > max || /[\u0000-\u001f\u007f]/.test(result)) fail("INVALID_FIELD", "Invalid text length or content.");
  return result;
}
function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
function optionalDate(value: unknown): Date | undefined {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value : undefined;
}
async function session(request: NextRequest, admin = false) {
  const cookies = request.cookies.getAll(admin ? ADMIN_AUTH_COOKIE_NAME : STUDENT_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value) fail("UNAUTHORIZED", "Authentication required.", 401);
  const user = await verifyAuthToken(cookies[0].value);
  if (!user || user.role !== (admin ? "admin" : "student") || user.sessionType !== (admin ? "admin" : "student")) fail("UNAUTHORIZED", "Invalid session.", 401);
  return identity(user.id);
}
async function mainAdmin(request: NextRequest) {
  const id = await session(request, true);
  await connectDB();
  const row = await Admin.findById(id).select("role isActive isEmailVerified security").lean().exec();
  const record = row as unknown as { role?: string; isActive?: boolean; isEmailVerified?: boolean; security?: { accountLocked?: boolean; lockedUntil?: Date } } | null;
  if (!record || record.isActive !== true || record.isEmailVerified !== true || record.role?.toLowerCase().replace(/[^a-z]/g, "") !== "superadmin" || record.security?.accountLocked === true || (record.security?.lockedUntil && new Date(record.security.lockedUntil).getTime() > Date.now())) fail("MAIN_ADMIN_REQUIRED", "Active Super Admin approval required.", 403);
  return id;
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
  if (progress.studentId !== studentId || progress.overallProgressPercentage !== 100 || !progress.progressVerified || !progress.completionEligible || !progress.certificateEligible || !progress.durationCompleted || progress.blockers.length) fail("CERTIFICATE_LOCKED", "Verified completion and Main Admin approval are required.", 403);
  return progress;
}
export async function getStudentCertificate(request: NextRequest) {
  const studentId = await session(request);
  const certificate = await certificateFor(studentId);
  if (!certificate) return { unlocked: false, certificate: null, reason: "CERTIFICATE_REVIEW_REQUIRED" };
  const progress = await getVerifiedStudentProgress(studentId);
  if (!canAccessCertificateWithLiveProgress(certificate as unknown as Parameters<typeof canAccessCertificateWithLiveProgress>[0], studentId, progress)) return { unlocked: false, certificate: null, reason: "CERTIFICATE_LOCKED" };
  return { unlocked: true, certificate: serializeStudentCertificate(certificate as unknown as Parameters<typeof serializeStudentCertificate>[0], studentId), reason: null };
}
export async function requestCertificateReview(request: NextRequest, studentId: string) {
  const actor = await requireStudentAdminCertificateReview(request);
  studentId = identity(studentId);
  const progress = await live(studentId);
  const row = await operationsFor(studentId);
  const plan = getCertificatePlan(progress.planCode);
  if (!row || !plan || row.dashboardStudentId !== progress.internId || row.internshipPlanCode !== plan.code || !row.paymentRecordId) fail("ENROLLMENT_RECONCILIATION_REQUIRED", "Enrollment evidence requires reconciliation.", 409);
  const existing = await certificateFor(studentId);
  if (existing) return { certificateId: existing.certificateId, workflowStatus: existing.workflowStatus };
  await requireStudentAdminCertificateReview(request);
  await live(studentId);
  const model = await getCertificateModel();
  try {
  const record = await model.create({ certificateId: `CN-CERT-${randomUUID().toUpperCase()}`, mainStudentId: studentId, operationsStudentId: String(row._id), applicationId: row.applicationId, studentId: row.studentId, dashboardStudentId: row.dashboardStudentId, studentName: row.fullName, email: row.email, internship: row.internshipTrack, internshipPlan: plan.name, internshipPlanCode: plan.code, internshipDurationDays: plan.durationDays, internshipDurationMonths: plan.durationMonths, internshipStartedAt: row.internshipStartedAt, internshipEndsAt: row.internshipEndsAt, internshipCompletedAt: row.internshipCompletedAt, paymentRecordId: row.paymentRecordId, paymentOrderId: row.razorpayOrderId, paymentTransactionId: row.razorpayPaymentId, paymentAmount: plan.amount, paymentAmountInPaise: plan.amountInPaise, paymentCurrency: plan.currency, overallProgressPercentage: 100, auditTrail: [{ action: "created", actorId: actor.id, actorRole: "Student Operations Admin", occurredAt: new Date() }] });
  return { certificateId: record.certificateId, workflowStatus: record.workflowStatus };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      const concurrent = await certificateFor(studentId);
      if (concurrent) return { certificateId: concurrent.certificateId, workflowStatus: concurrent.workflowStatus };
      fail("CERTIFICATE_RECONCILIATION_REQUIRED", "Certificate identity conflict.", 409);
    }
    throw error;
  }
}
export async function approveCertificateEligibility(request: NextRequest, studentId: string) {
  const actorId = await mainAdmin(request);
  studentId = identity(studentId);
  const progress = await live(studentId);
  const certificate = await certificateFor(studentId);
  if (!certificate || certificate.workflowStatus !== "eligibility-review") fail("INVALID_WORKFLOW", "Pending certificate review required.", 409);
  const row = await operationsFor(studentId);
  if (!row || row.dashboardStudentId !== progress.internId || certificate.dashboardStudentId !== progress.internId || certificate.internshipPlanCode !== progress.planCode) fail("ENROLLMENT_MISMATCH", "Enrollment requires reconciliation.", 409);
  const submissions = await getProjectSubmissionModel();
  const project = await submissions.findOne({ studentId, internId: progress.internId, planCode: progress.planCode, internshipStartedAt: progress.internshipStartedAt, internshipEndsAt: progress.internshipEndsAt, status: "approved" }).select("+attempts").lean().exec();
  const review = project?.attempts?.[project.attempts.length - 1];
  if (!project || !review || review.status !== "approved" || !review.reviewerId || !review.reviewedAt) fail("PROJECT_EVIDENCE_REQUIRED", "Verified project review required.", 409);
  const now = new Date();
  const learningProgressPercentage = typeof row.learningProgressPercentage === "number" ? row.learningProgressPercentage : undefined;
  const evidence: CertificateEligibilityEvidence = { mainAdminApproved: true, mainAdminApprovedBy: optionalString(row.adminApprovedBy), mainAdminApprovedAt: optionalDate(row.adminApprovedAt), assessmentPassed: true, paymentVerified: true, paymentVerifiedAt: optionalDate(row.paymentVerifiedAt), paymentReconciliationRequired: false, paymentRefundAmount: 0, studentOperationsApproved: true, studentOperationsApprovedBy: optionalString(row.operationsApprovedBy), studentOperationsApprovedAt: optionalDate(row.operationsApprovedAt), internshipCompleted: true, internshipCompletedAt: optionalDate(row.internshipCompletedAt), overallProgressPercentage: 100, learningCompleted: row.learningStatus === "completed", learningProgressPercentage, attendanceEligible: progress.attendance.completed, attendancePercentage: progress.attendance.percentage, tasksCompleted: progress.tasks.tasksCompleted, taskCompletionPercentage: progress.tasks.taskCompletionPercentage, totalRequiredTasks: progress.tasks.totalRequiredTasks, totalApprovedTasks: progress.tasks.totalApprovedRequiredTasks, weeklyAssessmentsCompleted: progress.weeklyAssessments.completionPolicyVerified, totalRequiredWeeklyAssessments: progress.weeklyAssessments.scheduledAssessments, totalPassedWeeklyAssessments: progress.weeklyAssessments.passedAssessments, codingCompleted: progress.coding.completed, totalRequiredCodingQuestions: progress.coding.required, totalAcceptedCodingQuestions: progress.coding.solved, projectRequired: true, projectApproved: progress.projects.completed, projectAssignmentId: optionalString(project.projectId), projectReviewedBy: optionalString(review.reviewerId), projectReviewedAt: optionalDate(review.reviewedAt), finalAssessmentRequired: true, finalAssessmentPassed: false, certificateEligible: true, eligibilityVerifiedBy: actorId, eligibilityVerifiedAt: now, evidenceVersion: 3 };
  if (!evaluateCertificateEligibility(evidence, now).eligible) fail("ELIGIBILITY_EVIDENCE_INVALID", "Completion evidence requires reconciliation.", 409);
  if (await mainAdmin(request) !== actorId) fail("SESSION_CHANGED", "Administrator session changed.", 401);
  await live(studentId);
  certificate.set({ eligibilityEvidence: evidence, overallProgressPercentage: 100, eligibilityApprovalStatus: "approved", eligibilityApprovedBy: actorId, eligibilityApprovedByRole: "Super Admin", eligibilityApprovedAt: now, dashboardCertificateUnlocked: true, dashboardCertificateUnlockedAt: now, dashboardCertificateUnlockedBy: actorId, workflowStatus: "eligibility-approved", formStatus: "available" });
  certificate.auditTrail.push({ action: "eligibility-approved", actorId, actorRole: "Super Admin", occurredAt: now });
  await certificate.save();
  return { certificateId: certificate.certificateId, workflowStatus: certificate.workflowStatus };
}
export async function submitCertificateForm(request: NextRequest, input: { certificateName: string; institutionName?: string; qualification?: string; studentNote?: string; declarationAccepted: boolean }) {
  const studentId = await session(request);
  const progress = await live(studentId);
  const certificate = await certificateFor(studentId);
  if (!certificate || !canAccessCertificateWithLiveProgress(certificate as unknown as Parameters<typeof canAccessCertificateWithLiveProgress>[0], studentId, progress) || !canSubmitCertificateForm(certificate as unknown as Parameters<typeof canSubmitCertificateForm>[0], studentId)) fail("FORM_LOCKED", "Certificate form is locked.", 403);
  if (!input || input.declarationAccepted !== true) fail("DECLARATION_REQUIRED", "Declaration must be accepted.");
  const currentRevision = certificate.formRevision;
  if (typeof currentRevision !== "number") fail("INVALID_FORM_REVISION", "Certificate form revision requires reconciliation.", 409);
  const revision = currentRevision + 1;
  if (revision > CERTIFICATE_LIMITS.MAX_FORM_REVISIONS) fail("REVISION_LIMIT", "Form revision limit reached.", 409);
  const now = new Date();
  certificate.set({ studentForm: { internId: certificate.dashboardStudentId, fullName: certificate.studentName, certificateName: text(input.certificateName, 150, 2), email: certificate.email, internshipDomain: certificate.internship, planCode: certificate.internshipPlanCode, durationDays: certificate.internshipDurationDays, institutionName: text(input.institutionName ?? "", 200), qualification: text(input.qualification ?? "", 150), studentNote: text(input.studentNote ?? "", 500), declarationAccepted: true, declarationVersion: 1, submittedByStudentId: studentId, submittedAt: now, revision }, formRevision: revision, formSubmittedAt: now, formStatus: "submitted", workflowStatus: "form-submitted" });
  certificate.auditTrail.push({ action: revision === 1 ? "form-submitted" : "form-resubmitted", actorId: studentId, actorRole: "Student", occurredAt: now });
  if (await session(request) !== studentId) fail("SESSION_CHANGED", "Student session changed.", 401);
  await live(studentId);
  await certificate.save();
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

export default Object.freeze({ getStudentCertificate, requestCertificateReview, approveCertificateEligibility, submitCertificateForm, verifyPublicCertificate });
