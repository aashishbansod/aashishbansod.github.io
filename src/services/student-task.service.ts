import "server-only";
import connectDB, { connectStudentDB } from "@/lib/db";
import Student from "@/models/Student";
import Application from "@/models/Application";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import { getAssessmentAttemptModel, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, type StudentTaskEnrollment } from "@/models/StudentTask";
const QUERY_TIMEOUT = 8000;
const DAY_MS = 86400000;
type JsonRecord = Record<string, unknown>;
export class StudentTaskServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "StudentTaskServiceError";
  }
}
function fail(
  code: string,
  message: string,
  statusCode = 400,
): never {
  throw new StudentTaskServiceError(code, message, statusCode);
}
function stringValue(
  value: unknown,
  field: string,
  max: number,
  min = 1,
): string {
  if (typeof value !== "string") {
    fail(
      "INVALID_STRING",
      `${field} must be a string.`,
    );
  }
  const result = value.normalize("NFKC").trim();
  if (
    result.length < min ||
    result.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
      result,
    )
  ) {
    fail(
      "INVALID_FIELD_LENGTH",
      `${field} contains invalid content or length.`,
    );
  }
  return result;
}

function dateValue(
  value: unknown,
  field: string,
): Date {
  const date =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : null;
  if (!date || !Number.isFinite(date.getTime())) {
    fail(
      "INVALID_ENROLLMENT_DATE",
      `${field} requires verification.`,
      409,
    );
  }
  return date;
}

async function database() {
  await connectDB();
  const connection = await connectStudentDB();
  if (
    !connection ||
    connection.readyState !== 1
  ) {
    fail(
      "DATABASE_UNAVAILABLE",
      "Student database is unavailable.",
      503,
    );
  }
  return connection;
}
async function loadEnrollment(
  studentId: string,
) {
  if (!/^[a-fA-F0-9]{24}$/.test(studentId)) {
    fail(
      "INVALID_STUDENT_REFERENCE",
      "Student identity requires reconciliation.",
      409,
    );
  }
  const document = await Student.findById(
    studentId,
  )
    .select(
      [
        "studentId",
        "isActive",
        "accountLocked",
        "lockedUntil",
        "emailVerified",
        "adminApprovedBy",
        "adminApprovedAt",
        "assessmentScore",
        "assessmentPassingScore",
        "flowVersion",
        "applicantId",
        "selectionAssessmentId",
        "selectionAttemptId",
        "selectionAssessmentDomain",
        "paymentCompletedAt",
        "resultDeclaredAt",
        "studentOpsApprovedBy",
        "studentOpsApprovedAt",
        "internshipId",
        "internshipTrack",
        "paymentStatus",
        "operationsSyncStatus",
        "dashboardDeactivatedAt",
        "dashboardCredentialsGenerated",
        "dashboardMustChangePassword",
        "dashboardPasswordChangedAt",
        "dashboardCredentialsExpiresAt",
        "dashboardCredentialsEmailSent",
        "dashboardSessionVersion",
        "updatedAt",
        "applicationId",
        "email",
        "applicationStatus",
        "adminApprovalStatus",
        "assessmentStatus",
        "resultStatus",
        "studentOpsApprovalStatus",
        "dashboardStudentId",
        "internId",
        "selectedInternshipDomain",
        "internshipDomain",
        "internshipPlanCode",
        "internshipDurationDays",
        "internshipStartedAt",
        "internshipEndsAt",
        "internshipStatus",
        "dashboardStatus",
        "dashboardLoginEnabled",
        "dashboardAccountLocked",
        "razorpayOrderId",
        "razorpayPaymentId",
        "paymentReconciliationRequired",
        "paymentRefundAmount",
      ].join(" "),
    )
    .maxTimeMS(QUERY_TIMEOUT)
    .lean()
    .exec();
  if (!document) {
    fail(
      "STUDENT_NOT_FOUND",
      "Student enrollment was not found.",
      404,
    );
  }
  const student =
    document as unknown as JsonRecord;
  const permanentId =
    student.dashboardStudentId ||
    student.internId;
  if (typeof permanentId !== "string" || !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(permanentId) || (student.dashboardStudentId && student.internId && student.dashboardStudentId !== student.internId)) {
    fail(
      "INTERN_ID_MISMATCH",
      "Permanent Intern ID requires verification.",
      409,
    );
  }
  const plan = getStudentTaskPlan(
    student.internshipPlanCode,
  );
  if (
    !plan ||
    student.internshipDurationDays !==
      plan.durationDays
  ) {
    fail(
      "INVALID_ENROLLMENT_PLAN",
      "Student internship plan requires verification.",
      409,
    );
  }
  const startedAt = dateValue(
    student.internshipStartedAt,
    "internshipStartedAt",
  );
  const endsAt = dateValue(
    student.internshipEndsAt,
    "internshipEndsAt",
  );
  if (
    endsAt.getTime() - startedAt.getTime() !==
    plan.durationDays * DAY_MS
  ) {
    fail(
      "INVALID_ENROLLMENT_PERIOD",
      "Internship dates do not match the selected plan.",
      409,
    );
  }
  const passingScore = 36;
  if (
    (student.flowVersion != null && student.flowVersion !== 1 && student.flowVersion !== 2) ||
    (student.flowVersion === 2 ? student.assessmentPassingScore !== passingScore : student.assessmentPassingScore != null && student.assessmentPassingScore !== passingScore) ||
    student.isActive !== true ||
    student.accountLocked === true ||
    student.emailVerified !== true ||
    student.paymentStatus !== "paid" ||
    student.operationsSyncStatus !== "synced" ||
    student.dashboardDeactivatedAt != null ||
    student.dashboardCredentialsGenerated !== true ||
    student.dashboardMustChangePassword !== false ||
    student.dashboardCredentialsEmailSent !== true ||
    !Number.isSafeInteger(student.dashboardSessionVersion) ||
    Number(student.dashboardSessionVersion) < 0 ||
    !/^[a-f0-9]{24}$/i.test(String(student.adminApprovedBy ?? "")) ||
    !/^[a-f0-9]{24}$/i.test(String(student.studentOpsApprovedBy ?? "")) ||
    !/^[a-f0-9]{24}$/i.test(String(student.internshipId ?? "")) ||
    !Number.isSafeInteger(student.assessmentScore) ||
    Number(student.assessmentScore) < passingScore || Number(student.assessmentScore) > 90 ||
    student.applicationStatus !== "approved" ||
    student.adminApprovalStatus !== "approved" ||
    (
      !["passed", "evaluated"].includes(String(student.assessmentStatus)) ||
      student.resultStatus !== "passed"
    ) ||
    student.studentOpsApprovalStatus !== "approved" ||
    student.dashboardAccountLocked === true
  ) {
    fail(
      "ENROLLMENT_APPROVAL_REQUIRED",
      "Student enrollment is not authorized for progress review.",
      403,
    );
  }
  if (student.lockedUntil != null && dateValue(student.lockedUntil, "lockedUntil").getTime() > Date.now()) fail("ACCOUNT_LOCKED", "Student account is locked.", 403);
  const checkedAt = Date.now();
  if (dateValue(student.dashboardPasswordChangedAt, "dashboardPasswordChangedAt").getTime() > checkedAt) fail("INVALID_PASSWORD_EVIDENCE", "Password state requires verification.", 409);
  for (const field of ["adminApprovedAt", "studentOpsApprovedAt", "resultDeclaredAt"] as const) {
    if (dateValue(student[field], field).getTime() > checkedAt) fail("INVALID_APPROVAL_EVIDENCE", "Approval evidence requires verification.", 409);
  }
  if (dateValue(student.dashboardCredentialsExpiresAt, "dashboardCredentialsExpiresAt").getTime() !== endsAt.getTime()) fail("ENROLLMENT_SYNC_REQUIRED", "Dashboard credential validity requires synchronization.", 409);
  const orderId = stringValue(
    student.razorpayOrderId,
    "paymentOrderId",
    128,
  );
  const paymentId = stringValue(
    student.razorpayPaymentId,
    "paymentId",
    128,
  );
  const payments = await Payment.find({
    $or: [{ orderId }, { paymentId }],
  })
    .limit(2)
    .maxTimeMS(QUERY_TIMEOUT)
    .exec();
  if (payments.length !== 1) {
    fail(
      "PAYMENT_RECONCILIATION_REQUIRED",
      "A unique verified payment record is required.",
      409,
    );
  }
  const payment = payments[0];
  const paymentData =
    payment.toObject() as unknown as JsonRecord;
  const owner = String(payment.studentId);
  if (
    (
      owner !== studentId &&
      (typeof student.studentId !== "string" || !student.studentId.trim() || owner !== student.studentId)
    ) ||
    typeof student.email !== "string" || !student.email.trim() ||
    String(payment.email).trim().toLowerCase() !== student.email.trim().toLowerCase() ||
    (
      paymentData.applicationId &&
      String(paymentData.applicationId) !==
        String(student.applicationId)
    ) ||
    normalizeStudentTaskDomain(payment.internship) !== normalizeStudentTaskDomain(stringValue(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain, "internshipDomain", 160)) ||
    payment.orderId !== orderId || payment.paymentId !== paymentId ||
    String(paymentData.internshipId ?? "") !== String(student.internshipId) ||
    payment.planCode !== plan.code ||
    payment.planDurationDays !== plan.durationDays ||
    payment.amount !== plan.amount ||
    payment.currency !== "INR" ||
    payment.status !== "success" ||
    paymentData.archivedAt ||
    paymentData.reconciliationRequired === true ||
    student.paymentReconciliationRequired === true ||
    Number(paymentData.totalRefundedAmount ?? 0) !== 0 ||
    Number(paymentData.totalRefundedAmountInPaise ?? 0) !== 0 ||
    Number(student.paymentRefundAmount ?? 0) !== 0 ||
    [
      "pending",
      "processing",
      "failed",
    ].includes(
      String(paymentData.reconciliationStatus),
    ) ||
    !hasVerifiedPaymentEvidence(payment)
  ) {
    fail(
      "PAYMENT_VERIFICATION_FAILED",
      "Student payment requires reconciliation.",
      409,
    );
  }
  if (student.flowVersion !== 2) fail("OFFICIAL_ENROLLMENT_REQUIRED", "New plan enrollment is required.", 409);
  if (student.flowVersion === 2) {
    const domain = normalizeAssessmentDomain(String(student.selectionAssessmentDomain ?? ""));
    const attemptId = String(student.selectionAttemptId ?? "");
    const assessmentId = String(student.selectionAssessmentId ?? "");
    if (!domain || domain !== normalizeAssessmentDomain(String(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain || "")) || !/^[a-f0-9]{24}$/i.test(attemptId) || !/^[a-f0-9]{24}$/i.test(assessmentId) || !student.applicantId || !student.applicationId) fail("OFFICIAL_ENROLLMENT_REQUIRED", "Official enrollment identity requires verification.", 409);
    const Attempt = await getAssessmentAttemptModel();
    const [attempt, applications] = await Promise.all([
      Attempt.findOne({ _id: attemptId, studentId, flowVersion: 2 }).select("+answerKey").maxTimeMS(QUERY_TIMEOUT).exec(),
      Application.find({ applicationId: String(student.applicationId), flowVersion: 2 }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    ]);
    const app = applications[0] as unknown as JsonRecord | undefined;
    const declared = dateValue(student.resultDeclaredAt, "resultDeclaredAt").getTime();
    if (!attempt || !hasOfficialAssessmentEvidence(attempt) || attempt.status !== "passed" || attempt.applicationId !== student.applicationId || attempt.applicantId !== student.applicantId || String(attempt.assessmentRef) !== assessmentId || attempt.domainKey !== domain || attempt.totalScore !== student.assessmentScore || attempt.passingMarks !== 36 || dateValue(attempt.resultDeclaredAt, "resultDeclaredAt").getTime() !== declared || dateValue(attempt.resultSynchronizedAt, "resultSynchronizedAt").getTime() !== declared || applications.length !== 1 || !app || app.status !== "approved" || app.emailVerified !== true || app.applicantId !== student.applicantId || app.studentId !== student.studentId || String(app.email).trim().toLowerCase() !== String(student.email).trim().toLowerCase() || String(app.approvedBy) !== String(student.adminApprovedBy) || dateValue(app.approvedAt, "approvedAt").getTime() !== dateValue(student.adminApprovedAt, "adminApprovedAt").getTime() || app.assessmentStatus !== "passed" || String(app.selectionAttemptId) !== attemptId || String(app.selectionAssessmentId) !== assessmentId || app.selectionAssessmentMarks !== student.assessmentScore || app.selectionPassingMarks !== 36 || dateValue(app.selectionCompletedAt, "selectionCompletedAt").getTime() !== declared || normalizeAssessmentDomain(String(app.internshipDomain || app.internshipTrack || "")) !== domain || app.planCode !== plan.code || String(app.internshipId) !== String(student.internshipId) || app.paymentStatus !== "paid" || app.paymentId !== paymentId || dateValue(app.paymentPaidAt, "paymentPaidAt").getTime() !== dateValue(student.paymentCompletedAt, "paymentCompletedAt").getTime() || paymentData.applicantId !== student.applicantId || String(paymentData.selectionAssessmentId) !== assessmentId || String(paymentData.selectionAttemptId) !== attemptId || paymentData.selectionScore !== student.assessmentScore || paymentData.selectionPassingMarks !== 36 || dateValue(paymentData.selectionResultDeclaredAt, "selectionResultDeclaredAt").getTime() !== declared) fail("OFFICIAL_ENROLLMENT_REQUIRED", "Official application, assessment or payment records require synchronization.", 409);
  }
  return {
    studentId,
    internId: permanentId,
    domain: stringValue(
      student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain,
      "internshipDomain",
      160,
    ),
    planCode: plan.code,
    durationDays: plan.durationDays,
    internshipStartedAt: startedAt,
    internshipEndsAt: endsAt,
    internshipStatus: String(
      student.internshipStatus ?? "",
    ),
    dashboardStatus: String(
      student.dashboardStatus ?? "",
    ),
    dashboardLoginEnabled:
      student.dashboardLoginEnabled === true,
    dashboardAccountLocked: false,
    mainAdminApproved: true,
    assessmentPassed: true,
    paymentVerified: true,
    paymentReconciliationRequired: false,
    paymentRefundAmount: 0,
    studentOperationsApproved: true,
    evidence: { assessmentScore: Number(student.assessmentScore), assessmentPassingScore: passingScore, flowVersion: Number(student.flowVersion ?? 1), revision: dateValue(student.updatedAt, "updatedAt").getTime(), orderId, paymentId, internshipId: String(student.internshipId), applicationId: String(student.applicationId), email: String(student.email).trim().toLowerCase(), adminApprovedBy: String(student.adminApprovedBy), studentOpsApprovedBy: String(student.studentOpsApprovedBy), sessionVersion: Number(student.dashboardSessionVersion), paymentRevision: dateValue(paymentData.updatedAt, "paymentUpdatedAt").getTime() },
  } satisfies StudentTaskEnrollment & { evidence: Record<string, string | number> };
}



import * as Tasks from "@/models/StudentTask";
import * as Submissions from "@/models/StudentSubmission";
import { getVerifiedStudentDashboardFromToken, getVerifiedMainAdminFromToken, getVerifiedStudentOperationsAdminFromToken } from "@/lib/auth";
import { getStudentOperationsModel, hasStudentOperationsMainAdminApproval, hasStudentOperationsVerifiedPayment, hasStudentOperationsApproval, hasStudentOperationsPassedAssessment } from "@/models/StudentOperations";
import { getVerifiedStudentProgress } from "@/services/student-progress.service";
async function verifyOperations(enrollment: Awaited<ReturnType<typeof loadEnrollment>>, now: Date) {
  const model = await getStudentOperationsModel();
  const rows = await model.find({ mainStudentId: enrollment.studentId }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (rows.length !== 1) fail("OPERATIONS_RECONCILIATION_REQUIRED", "Unique operations record required.", 409);
  const record = rows[0];
  if (record.dashboardStudentId !== enrollment.internId || record.internshipPlanCode !== enrollment.planCode || record.internshipDurationDays !== enrollment.durationDays || normalizeStudentTaskDomain(record.internshipTrack) !== normalizeStudentTaskDomain(enrollment.domain) || !(record.internshipStartedAt instanceof Date) || record.internshipStartedAt.getTime() !== enrollment.internshipStartedAt.getTime() || !(record.internshipEndsAt instanceof Date) || record.internshipEndsAt.getTime() !== enrollment.internshipEndsAt.getTime() || !hasStudentOperationsMainAdminApproval(record, now) || !hasStudentOperationsVerifiedPayment(record, now) || !hasStudentOperationsApproval(record, now) || record.syncStatus !== "synced") fail("OPERATIONS_ENROLLMENT_MISMATCH", "Operations enrollment requires reconciliation.", 409);
  const evidence = enrollment.evidence;
  if (record.assessmentScore !== evidence.assessmentScore || (record.assessmentPassingScore ?? 36) !== evidence.assessmentPassingScore || Number(record.flowVersion ?? 1) !== evidence.flowVersion || record.isEmailVerified !== true || String(record.email).trim().toLowerCase() !== evidence.email || String(record.applicationId) !== evidence.applicationId || String(record.internshipId) !== evidence.internshipId || record.razorpayOrderId !== evidence.orderId || record.razorpayPaymentId !== evidence.paymentId || record.adminApprovedBy !== evidence.adminApprovedBy || record.operationsApprovedBy !== evidence.studentOpsApprovedBy || record.dashboardSessionVersion !== evidence.sessionVersion || !hasStudentOperationsPassedAssessment(record) || record.dashboardMustChangePassword !== false || !(record.dashboardPasswordChangedAt instanceof Date && Number.isFinite(record.dashboardPasswordChangedAt.getTime())) || record.dashboardPasswordChangedAt > now || record.dashboardAccountLocked === true || record.dashboardDeactivatedAt != null || !(record.lastSyncedAt instanceof Date) || !Number.isFinite(record.lastSyncedAt.getTime()) || record.lastSyncedAt > now) fail("OPERATIONS_ENROLLMENT_MISMATCH", "Operations authorization requires reconciliation.", 409);
  return record;
}

function tokenValue(token: string): string {
  if (typeof token !== "string" || !token || token.length > 8192) fail("AUTHENTICATION_REQUIRED", "Authentication is required.", 401);
  return token;
}

async function studentContext(token: string) {
  const user = await getVerifiedStudentDashboardFromToken(tokenValue(token));
  if (!user || user.sessionType !== "student-dashboard") fail("DASHBOARD_AUTHENTICATION_REQUIRED", "Student dashboard authentication is required.", 401);
  const connection = await database();
  const enrollment = await loadEnrollment(user.id);
  assertStudentTaskEnrollment(enrollment);
  if (user.identifier !== enrollment.internId || user.sessionVersion !== enrollment.evidence.sessionVersion) fail("SESSION_CHANGED", "Please sign in again.", 401);
  const operations = await verifyOperations(enrollment, new Date());
  return { connection, enrollment, operations };
}

async function adminContext(token: string, publication = false) {
  tokenValue(token);
  const main = await getVerifiedMainAdminFromToken(token);
  let actor: Tasks.StudentTaskActor;
  if (main) {
    actor = { id: main.id, role: "Main Admin", authenticated: true, active: true, mainAdminApproved: true, permissions: {} };
  } else {
    const admin = await getVerifiedStudentOperationsAdminFromToken(token);
    if (!admin) fail("ADMIN_AUTHENTICATION_REQUIRED", "Administrator authentication is required.", 401);
    const permissions = admin.effectivePermissions as unknown as Record<string, unknown>;
    actor = { id: admin.id, role: "Student Operations Admin", authenticated: true, active: true, mainAdminApproved: admin.mainAdminApproved, permissions: { internships: permissions.internships === true, manageInternshipTasks: permissions.manageInternshipTasks === true, settings: permissions.settings === true } };
  }
  Tasks.assertStudentTaskActor(actor, publication);
  return { connection: await database(), actor };
}

function identifier(value: unknown): string {
  return stringValue(value, "identifier", 100);
}

async function assertUnchanged(token: string, before: Awaited<ReturnType<typeof studentContext>>) {
  const after = await studentContext(token);
  if (JSON.stringify(before.enrollment) !== JSON.stringify(after.enrollment) || String(before.operations.updatedAt) !== String(after.operations.updatedAt)) fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh before continuing.", 409);
  return after;
}

export async function listStudentTasks(token: string, options: Tasks.StudentTaskListOptions = {}) {
  const context = await studentContext(token);
  const result = await Tasks.listAvailableStudentTasks(context.connection, context.enrollment, options);
  await assertUnchanged(token, context);
  return result;
}

export async function getStudentTask(token: string, taskId: string) {
  const context = await studentContext(token);
  const task = await Tasks.getStudentTaskModel(context.connection).findOne({ taskId: identifier(taskId), status: "published" }).maxTimeMS(8000).exec();
  const result = task && Tasks.serializeStudentTask(task, context.enrollment);
  if (!result) fail("TASK_NOT_FOUND", "Task is unavailable.", 404);
  await assertUnchanged(token, context);
  return result;
}

export async function submitStudentTask(token: string, input: Submissions.CreateStudentSubmissionInput) {
  const context = await studentContext(token);
  const current = await assertUnchanged(token, context);
  const submission = await Submissions.submitStudentTask(current.connection, current.enrollment, input);
  return Submissions.serializeStudentSubmission(submission, current.enrollment);
}

export async function listStudentSubmissions(token: string, options: Submissions.StudentSubmissionListOptions = {}) {
  const context = await studentContext(token);
  const result = await Submissions.listStudentSubmissions(context.connection, context.enrollment, options);
  await assertUnchanged(token, context);
  return result;
}

export async function getStudentSubmissionById(token: string, submissionId: string) {
  const context = await studentContext(token);
  const result = await Submissions.getStudentSubmissionById(context.connection, context.enrollment, identifier(submissionId));
  await assertUnchanged(token, context);
  return result;
}

export async function getStudentTaskProgress(token: string) {
  const context = await studentContext(token);
  const result = await Submissions.calculateStudentTaskProgress(context.connection, context.enrollment);
  await assertUnchanged(token, context);
  return result;
}

export async function getStudentCompletionProgress(token: string) {
  const context = await studentContext(token);
  const result = await getVerifiedStudentProgress(context.enrollment.studentId);
  await assertUnchanged(token, context);
  return result;
}

function adminTask(task: Tasks.StudentTaskDocument) {
  return { ...task.toJSON(), version: Number(task.get("__v")) };
}

export async function createStudentTask(token: string, input: Tasks.CreateStudentTaskInput) {
  const { connection, actor } = await adminContext(token);
  return adminTask(await Tasks.createStudentTask(connection, actor, input));
}

export async function updateStudentTask(token: string, taskId: string, expectedVersion: number, input: Tasks.UpdateStudentTaskInput) {
  const { connection, actor } = await adminContext(token);
  return adminTask(await Tasks.updateStudentTask(connection, actor, identifier(taskId), expectedVersion, input));
}

export async function publishStudentTask(token: string, taskId: string, expectedVersion: number) {
  const { connection, actor } = await adminContext(token, true);
  return adminTask(await Tasks.publishStudentTask(connection, actor, identifier(taskId), expectedVersion));
}

export async function archiveStudentTask(token: string, taskId: string, expectedVersion: number, reason: string) {
  const { connection, actor } = await adminContext(token, true);
  return adminTask(await Tasks.archiveStudentTask(connection, actor, identifier(taskId), expectedVersion, reason));
}

export async function listAdminStudentSubmissions(token: string, options: Submissions.StudentAdminSubmissionListOptions = {}) {
  const { connection, actor } = await adminContext(token);
  return Submissions.listAdminStudentSubmissions(connection, actor, options);
}

export async function getAdminStudentSubmissionById(token: string, submissionId: string) {
  const { connection, actor } = await adminContext(token);
  return Submissions.getAdminStudentSubmissionById(connection, actor, identifier(submissionId));
}

export async function reviewStudentSubmission(token: string, input: Submissions.ReviewStudentSubmissionInput) {
  const { connection, actor } = await adminContext(token);
  const submission = await Submissions.getStudentSubmissionModel(connection).findOne({ submissionId: identifier(input.submissionId) }).select("studentId").maxTimeMS(8000).lean().exec();
  if (!submission) fail("SUBMISSION_NOT_FOUND", "Submission was not found.", 404);
  const enrollment = await loadEnrollment(submission.studentId);
  await verifyOperations(enrollment, new Date());
  const current = await adminContext(token);
  if (current.actor.id !== actor.id || current.actor.role !== actor.role) fail("SESSION_CHANGED", "Administrator session changed.", 401);
  const latest = await loadEnrollment(submission.studentId);
  if (JSON.stringify(latest) !== JSON.stringify(enrollment)) fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh before reviewing.", 409);
  await verifyOperations(latest, new Date());
  const reviewed = await Submissions.reviewStudentSubmission(connection, current.actor, latest, input);
  return Submissions.serializeAdminStudentSubmission(reviewed, current.actor);
}

export async function getStudentSubmissionStatistics(token: string, options: { domain?: string; planCode?: Tasks.StudentTaskPlanCode } = {}) {
  const { connection, actor } = await adminContext(token);
  return Submissions.getStudentSubmissionStatistics(connection, actor, options);
}

export default Object.freeze({ listStudentTasks, getStudentTask, submitStudentTask, listStudentSubmissions, getStudentSubmissionById, getStudentTaskProgress, getStudentCompletionProgress, createStudentTask, updateStudentTask, publishStudentTask, archiveStudentTask, listAdminStudentSubmissions, getAdminStudentSubmissionById, reviewStudentSubmission, getStudentSubmissionStatistics });
