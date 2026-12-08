import "server-only";
import mongoose from "mongoose";
import connectDB, { connectStudentDB } from "@/lib/db";
import Student from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, type StudentTaskEnrollment } from "@/models/StudentTask";
import { calculateStudentTaskProgress } from "@/models/StudentSubmission";
import { getWeeklyAssessmentModel, getWeeklyAssessmentPlanConfig, normalizeWeeklyAssessmentDomain, calculateWeeklyAssessmentScore, type WeeklyAssessmentScoringQuestion } from "@/models/WeeklyAssessment";
import { getWeeklyAssessmentAttemptModel } from "@/models/WeeklyAssessmentAttempt";
import { getStudentOperationsModel, getStudentOperationsAttendanceDate, hasStudentOperationsVerifiedCompletion, hasStudentOperationsMainAdminApproval, hasStudentOperationsPassedAssessment, hasStudentOperationsVerifiedPayment, hasStudentOperationsApproval } from "@/models/StudentOperations";
import { getCodingQuestionModel } from "@/models/CodingQuestion";
import { getCodingSubmissionModel } from "@/models/CodingSubmission";
import { getStudentProjectModel } from "@/models/StudentProject";
import { getProjectSubmissionModel } from "@/models/ProjectSubmission";
const QUERY_TIMEOUT = 8000;
const DAY_MS = 86400000;
type JsonRecord = Record<string, unknown>;
export class StudentProgressServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "StudentProgressServiceError";
  }
}
function fail(
  code: string,
  message: string,
  statusCode = 400,
): never {
  throw new StudentProgressServiceError(code, message, statusCode);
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
        "resultDeclaredAt",
        "studentOpsApprovedBy",
        "studentOpsApprovedAt",
        "internshipId",
        "internshipTrack",
        "paymentStatus",
        "operationsSyncStatus",
        "dashboardDeactivatedAt",
        "dashboardCredentialsGenerated",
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
    student.dashboardStudentId ??
    student.internId;
  if (typeof permanentId !== "string" || !/^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(permanentId) || (student.dashboardStudentId && student.internId && student.dashboardStudentId !== student.internId)) {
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
  if (
    student.isActive !== true ||
    student.accountLocked === true ||
    student.emailVerified !== true ||
    student.paymentStatus !== "paid" ||
    student.operationsSyncStatus !== "synced" ||
    student.dashboardDeactivatedAt != null ||
    student.dashboardCredentialsGenerated !== true ||
    student.dashboardCredentialsEmailSent !== true ||
    !Number.isSafeInteger(student.dashboardSessionVersion) ||
    Number(student.dashboardSessionVersion) < 0 ||
    !/^[a-f0-9]{24}$/i.test(String(student.adminApprovedBy ?? "")) ||
    !/^[a-f0-9]{24}$/i.test(String(student.studentOpsApprovedBy ?? "")) ||
    !/^[a-f0-9]{24}$/i.test(String(student.internshipId ?? "")) ||
    !Number.isSafeInteger(student.assessmentScore) ||
    Number(student.assessmentScore) < 36 || Number(student.assessmentScore) > 90 ||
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
    evidence: { revision: dateValue(student.updatedAt, "updatedAt").getTime(), orderId, paymentId, internshipId: String(student.internshipId), applicationId: String(student.applicationId), email: String(student.email).trim().toLowerCase(), adminApprovedBy: String(student.adminApprovedBy), studentOpsApprovedBy: String(student.studentOpsApprovedBy), sessionVersion: Number(student.dashboardSessionVersion), paymentRevision: dateValue(paymentData.updatedAt, "paymentUpdatedAt").getTime() },
  } satisfies StudentTaskEnrollment & { evidence: Record<string, string | number> };
}


function enrollmentMetadata(enrollment: StudentTaskEnrollment) {
  return { internId: enrollment.internId, domain: enrollment.domain, plan: getStudentTaskPlan(enrollment.planCode), planCode: enrollment.planCode, durationDays: enrollment.durationDays, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt, internshipStatus: enrollment.internshipStatus, timeZone: "Asia/Kolkata", capabilities: { fileSubmission: false, automaticCertificateApproval: false, automaticProgressSynchronization: false } };
}

interface WeeklyProgressAssessment {
  _id: unknown;
  title: string;
  weekNumber: number;
  version: number;
  startAt: Date | null;
  dueAt: Date | null;
  publishedAt: Date | null;
  totalMarks: number;
  passingMarks: number;
}

interface WeeklyProgressAttempt {
  assessmentId: unknown;
  assessmentVersion: number;
  weekNumber: number;
  assessmentStartAt: Date | null;
  assessmentDueAt: Date | null;
  startedAt: Date | null;
  expiresAt: Date | null;
  submittedAt: Date | null;
  evaluatedAt: Date | null;
  answerKey: readonly WeeklyAssessmentScoringQuestion[];
  answers: readonly { questionId: string; selectedOptionIndex: number | null }[];
  passingMarks: number;
  totalMarks: number;
  obtainedMarks: number | null;
  percentage: number | null;
  passed: boolean | null;
  status: "in-progress" | "submitted" | "expired";
}

async function weeklyProgress(enrollment: StudentTaskEnrollment, now: Date) {
  const plan = getWeeklyAssessmentPlanConfig(enrollment.planCode);
  if (!plan) fail("INVALID_PLAN", "Weekly assessment plan is unavailable.", 409);
  const domainKey = normalizeWeeklyAssessmentDomain(enrollment.domain);
  const [assessmentModel, attemptModel] = await Promise.all([getWeeklyAssessmentModel(), getWeeklyAssessmentAttemptModel()]);
  const [assessmentRows, attemptRows] = await Promise.all([
    assessmentModel.find({ domainKey, eligiblePlanCodes: plan.code, assessmentType: "mcq", status: { $in: ["published", "locked", "archived"] }, startAt: { $gte: enrollment.internshipStartedAt }, dueAt: { $lte: enrollment.internshipEndsAt } }).select("_id title weekNumber version startAt dueAt publishedAt status totalMarks passingMarks").limit(501).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    attemptModel.find({ studentId: new mongoose.Types.ObjectId(enrollment.studentId), domainKey, planCode: plan.code, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt }).select("+answerKey").limit(501).maxTimeMS(QUERY_TIMEOUT).lean().exec()
  ]);
  const assessments = assessmentRows as unknown as WeeklyProgressAssessment[];
  const attempts = attemptRows as unknown as WeeklyProgressAttempt[];
  if (assessments.length > 500 || attempts.length > 500) fail("ASSESSMENT_RECONCILIATION_REQUIRED", "Assessment records require reconciliation.", 409);
  const blockers = new Set<string>();
  const byAssessment = new Map<string, typeof attempts[number]>();
  for (const attempt of attempts) {
    const key = String(attempt.assessmentId);
    if (byAssessment.has(key)) blockers.add("DUPLICATE_ASSESSMENT_ATTEMPT");
    byAssessment.set(key, attempt);
  }
  const weeks = new Set<number>();
  const passedWeeks = new Set<number>();
  let obtainedMarks = 0;
  let totalMarks = 0;
  const records = assessments.map(assessment => {
    const id = String(assessment._id);
    const week = assessment.weekNumber;
    if (!Number.isSafeInteger(week) || week < 1 || week > plan.maximumWeekNumber || weeks.has(week)) blockers.add("INVALID_OR_DUPLICATE_WEEK");
    if (Number.isSafeInteger(week) && week >= 1 && week <= plan.maximumWeekNumber) weeks.add(week);
    const attempt = byAssessment.get(id);
    byAssessment.delete(id);
    const startAt = assessment.startAt instanceof Date && Number.isFinite(assessment.startAt.getTime()) ? assessment.startAt : null;
    const dueAt = assessment.dueAt instanceof Date && Number.isFinite(assessment.dueAt.getTime()) ? assessment.dueAt : null;
    const publishedAt = assessment.publishedAt instanceof Date && Number.isFinite(assessment.publishedAt.getTime()) ? assessment.publishedAt : null;
    if (!publishedAt || !startAt || !dueAt || publishedAt > startAt || publishedAt > now || dueAt <= startAt) blockers.add("INVALID_ASSESSMENT_PUBLICATION");
    let verified = false;
    let passed = false;
    let marks: number | null = null;
    if (attempt && (attempt.status === "submitted" || attempt.status === "expired")) {
      try {
        const score = calculateWeeklyAssessmentScore(attempt.answerKey, attempt.answers.map(a => ({ questionId: a.questionId, selectedOptionIndex: a.selectedOptionIndex ?? null })), attempt.passingMarks);
        const submittedAt = attempt.submittedAt instanceof Date && Number.isFinite(attempt.submittedAt.getTime()) ? attempt.submittedAt : null;
        const evaluatedAt = attempt.evaluatedAt instanceof Date && Number.isFinite(attempt.evaluatedAt.getTime()) ? attempt.evaluatedAt : null;
        const attemptStartedAt = attempt.startedAt instanceof Date && Number.isFinite(attempt.startedAt.getTime()) ? attempt.startedAt : null;
        const expiresAt = attempt.expiresAt instanceof Date && Number.isFinite(attempt.expiresAt.getTime()) ? attempt.expiresAt : null;
        const attemptAssessmentStartAt = attempt.assessmentStartAt instanceof Date && Number.isFinite(attempt.assessmentStartAt.getTime()) ? attempt.assessmentStartAt : null;
        const attemptAssessmentDueAt = attempt.assessmentDueAt instanceof Date && Number.isFinite(attempt.assessmentDueAt.getTime()) ? attempt.assessmentDueAt : null;
        verified = !!publishedAt && !!startAt && !!dueAt && publishedAt <= startAt && attempt.weekNumber === week && attempt.assessmentVersion === assessment.version && attempt.totalMarks === assessment.totalMarks && attempt.passingMarks === assessment.passingMarks && score.totalMarks === attempt.totalMarks && score.obtainedMarks === attempt.obtainedMarks && score.percentage === attempt.percentage && score.passed === attempt.passed && !!submittedAt && !!evaluatedAt && !!attemptStartedAt && !!expiresAt && !!attemptAssessmentStartAt && !!attemptAssessmentDueAt && submittedAt >= attemptStartedAt && evaluatedAt >= submittedAt && evaluatedAt <= now && attemptAssessmentStartAt.getTime() === startAt.getTime() && attemptAssessmentDueAt.getTime() === dueAt.getTime() && attemptStartedAt >= startAt && expiresAt <= dueAt && expiresAt.getTime() - attemptStartedAt.getTime() === 900000 && (attempt.status === "submitted" ? submittedAt < expiresAt : submittedAt.getTime() === expiresAt.getTime());
        if (verified) { marks = score.obtainedMarks; passed = score.passed; obtainedMarks += score.obtainedMarks; totalMarks += score.totalMarks; if (passed) passedWeeks.add(week); }
      } catch { verified = false; }
      if (!verified) blockers.add("UNVERIFIED_ASSESSMENT_RESULT");
    }
    return { assessmentId: id, title: assessment.title, weekNumber: week, startAt, dueAt, status: verified ? (passed ? "passed" : "failed") : attempt ? (attempt.status === "in-progress" ? "in-progress" : "verification-required") : !startAt || now < startAt ? "upcoming" : !dueAt || now >= dueAt ? "missed" : "available", verified, passed, obtainedMarks: marks, totalMarks: assessment.totalMarks, passingMarks: assessment.passingMarks };
  });
  if (byAssessment.size) blockers.add("UNMATCHED_ASSESSMENT_ATTEMPT");
  records.sort((a,b) => a.weekNumber - b.weekNumber);
  return { records, scheduledAssessments: records.length, verifiedAssessments: records.filter(r => r.verified).length, passedAssessments: records.filter(r => r.passed).length, obtainedMarks, totalMarks, percentage: totalMarks ? Math.round(obtainedMarks / totalMarks * 10000) / 100 : null, maximumWeekNumber: plan.maximumWeekNumber, passedWeeks: [...passedWeeks].sort((a,b) => a-b), progressVerified: blockers.size === 0, blockers: [...blockers], completionPolicyVerified: false };
}
function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor(done / total * 10000) / 100) : 0;
}

async function operationsProgress(enrollment: Awaited<ReturnType<typeof loadEnrollment>>, now: Date) {
  const model = await getStudentOperationsModel();
  const rows = await model.find({ mainStudentId: enrollment.studentId }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (rows.length !== 1) fail("OPERATIONS_RECONCILIATION_REQUIRED", "Unique operations record required.", 409);
  const record = rows[0];
  if (record.dashboardStudentId !== enrollment.internId || record.internshipPlanCode !== enrollment.planCode || record.internshipDurationDays !== enrollment.durationDays || normalizeStudentTaskDomain(record.internshipTrack) !== normalizeStudentTaskDomain(enrollment.domain) || !(record.internshipStartedAt instanceof Date) || record.internshipStartedAt.getTime() !== enrollment.internshipStartedAt.getTime() || !(record.internshipEndsAt instanceof Date) || record.internshipEndsAt.getTime() !== enrollment.internshipEndsAt.getTime() || !hasStudentOperationsMainAdminApproval(record, now) || !hasStudentOperationsVerifiedPayment(record, now) || !hasStudentOperationsApproval(record, now) || record.syncStatus !== "synced") fail("OPERATIONS_ENROLLMENT_MISMATCH", "Operations enrollment requires reconciliation.", 409);
  const evidence = enrollment.evidence;
  if (record.isEmailVerified !== true || String(record.email).trim().toLowerCase() !== evidence.email || String(record.applicationId) !== evidence.applicationId || String(record.internshipId) !== evidence.internshipId || record.razorpayOrderId !== evidence.orderId || record.razorpayPaymentId !== evidence.paymentId || record.adminApprovedBy !== evidence.adminApprovedBy || record.operationsApprovedBy !== evidence.studentOpsApprovedBy || record.dashboardSessionVersion !== evidence.sessionVersion || !hasStudentOperationsPassedAssessment(record) || record.dashboardAccountLocked === true || record.dashboardDeactivatedAt != null || !(record.lastSyncedAt instanceof Date) || !Number.isFinite(record.lastSyncedAt.getTime()) || record.lastSyncedAt > now) fail("OPERATIONS_ENROLLMENT_MISMATCH", "Operations authorization requires reconciliation.", 409);
  const dates = record.attendanceLoginDates ?? [];
  if (!Array.isArray(dates)) fail("ATTENDANCE_RECONCILIATION_REQUIRED", "Attendance evidence is invalid.", 409);
  const first = getStudentOperationsAttendanceDate(enrollment.internshipStartedAt);
  const last = getStudentOperationsAttendanceDate(new Date(enrollment.internshipEndsAt.getTime() - 1));
  const today = getStudentOperationsAttendanceDate(now);
  const verified = dates.length === record.attendanceDaysPresent && new Set(dates).size === dates.length && dates.length <= enrollment.durationDays && dates.every(d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d && d >= first && d <= last && d <= today) && typeof record.attendanceDaysAbsent === "number" && Number.isSafeInteger(record.attendanceDaysAbsent) && record.attendanceDaysAbsent >= 0 && dates.length + record.attendanceDaysAbsent <= enrollment.durationDays;
  return { record, attendance: { presentDays: dates.length, requiredDays: enrollment.durationDays, percentage: verified ? percent(dates.length, enrollment.durationDays) : 0, verified, completed: verified && dates.length === enrollment.durationDays } };
}

async function codingProgress(enrollment: StudentTaskEnrollment, operationsId: string, now: Date) {
  const [questions, submissions] = await Promise.all([getCodingQuestionModel(), getCodingSubmissionModel()]);
  const [catalog, attempts] = await Promise.all([
    questions.find({ planCode: enrollment.planCode, durationDays: enrollment.durationDays, status: "published" }).select("_id track dayNumber version points publishedAt language +testCases").limit(5001).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    submissions.find({ mainStudentId: enrollment.studentId, studentOperationsId: operationsId, dashboardStudentId: enrollment.internId, planCode: enrollment.planCode, durationDays: enrollment.durationDays, status: "accepted", evaluationStatus: "completed", submittedAt: { $gte: enrollment.internshipStartedAt, $lt: enrollment.internshipEndsAt } }).select("questionId questionVersion track dayNumber language submittedAt evaluatedAt totalTestCases passedTestCases failedTestCases score maxScore reviewStatus +testResults").limit(5001).maxTimeMS(QUERY_TIMEOUT).lean().exec()
  ]);
  if (catalog.length > 5000 || attempts.length > 5000) fail("CODING_RECORD_LIMIT", "Coding records require reconciliation.", 409);
  const domain = normalizeStudentTaskDomain(enrollment.domain);
  const required = catalog.filter(q => normalizeStudentTaskDomain(q.track) === domain);
  const attemptsByQuestion = new Map<string, (typeof attempts)[number][]>();
  for (const attempt of attempts) {
    const key = String(attempt.questionId);
    const group = attemptsByQuestion.get(key) ?? [];
    group.push(attempt);
    attemptsByQuestion.set(key, group);
  }
  const solved = new Set<string>();
  const blockers: string[] = [];
  for (const q of required) {
    const unlock = enrollment.internshipStartedAt.getTime() + (q.dayNumber - 1) * DAY_MS;
    if (!Number.isSafeInteger(q.dayNumber) || q.dayNumber < 1 || q.dayNumber > enrollment.durationDays || !(q.publishedAt instanceof Date) || !Number.isFinite(q.publishedAt.getTime()) || q.publishedAt > now || !q.testCases?.length || !Number.isSafeInteger(q.points) || q.points <= 0 || q.testCases.reduce((sum, test) => sum + test.points, 0) !== q.points) { blockers.push("INVALID_CODING_CURRICULUM"); continue; }
    if ((attemptsByQuestion.get(String(q._id)) ?? []).some(a => String(a.questionId) === String(q._id) && a.questionVersion === q.version && normalizeStudentTaskDomain(a.track) === domain && a.dayNumber === q.dayNumber && a.language === q.language && a.submittedAt instanceof Date && a.submittedAt.getTime() >= Math.max(unlock, q.publishedAt!.getTime()) && a.evaluatedAt instanceof Date && a.evaluatedAt >= a.submittedAt && a.evaluatedAt <= now && a.reviewStatus !== "rejected" && a.reviewStatus !== "rework" && a.totalTestCases === q.testCases.length && a.passedTestCases === a.totalTestCases && a.failedTestCases === 0 && a.score === q.points && a.maxScore === q.points && a.testResults?.length === a.totalTestCases && new Set(a.testResults.map(t => t.testCaseIndex)).size === a.totalTestCases && a.testResults.every(t => t.passed === true && Number.isInteger(t.testCaseIndex) && t.testCaseIndex >= 0 && t.testCaseIndex < a.totalTestCases && t.pointsAwarded === q.testCases?.[t.testCaseIndex]?.points))) solved.add(String(q._id));
  }
  return { required: required.length, solved: solved.size, percentage: percent(solved.size, required.length), completed: required.length > 0 && solved.size === required.length && !blockers.length, blockers };
}

async function projectProgress(connection: Awaited<ReturnType<typeof database>>, enrollment: StudentTaskEnrollment, now: Date) {
  const [projects, submissions] = await Promise.all([getStudentProjectModel(connection), getProjectSubmissionModel(connection)]);
  const owner = { domainKey: normalizeStudentTaskDomain(enrollment.domain), planCode: enrollment.planCode, durationDays: enrollment.durationDays };
  const [catalog, attempts] = await Promise.all([
    projects.find({ ...owner, status: "published", requiredForCompletion: true }).limit(1001).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    submissions.find({ ...owner, studentId: enrollment.studentId, internId: enrollment.internId, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt }).select("+attempts").limit(1001).maxTimeMS(QUERY_TIMEOUT).lean().exec()
  ]);
  if (catalog.length > 1000 || attempts.length > 1000) fail("PROJECT_RECORD_LIMIT", "Project records require reconciliation.", 409);
  const attemptsByProject = new Map<string, (typeof attempts)[number][]>();
  for (const attempt of attempts) {
    const key = String(attempt.projectId);
    const group = attemptsByProject.get(key) ?? [];
    group.push(attempt);
    attemptsByProject.set(key, group);
  }
  let approved = 0;
  const blockers: string[] = [];
  for (const project of catalog) {
    const matches = attemptsByProject.get(String(project.projectId)) ?? [];
    if (matches.length > 1) { blockers.push("DUPLICATE_PROJECT_SUBMISSION"); continue; }
    const a = matches[0];
    const last = a?.attempts?.[a.attempts.length - 1];
    if (!a || !last || a.status !== "approved" || last.status !== "approved") continue;
    const rubric = project.evaluationRubric;
    if (String(a.projectObjectId) !== String(project._id) || a.projectVersion !== project.__v || a.maximumPoints !== project.maximumPoints || a.passingPoints !== project.passingPoints || !(project.publishedAt instanceof Date) || !Number.isFinite(project.publishedAt.getTime()) || project.publishedAt > now || !last.reviewerId || !(last.reviewedAt instanceof Date) || !(last.submittedAt instanceof Date) || !(a.unlockAt instanceof Date) || !(a.dueAt instanceof Date) || last.submittedAt < project.publishedAt || last.submittedAt < a.unlockAt || last.submittedAt >= a.dueAt || last.reviewedAt < last.submittedAt || last.reviewedAt > now || typeof last.score !== "number" || !Number.isFinite(last.score) || last.score < project.passingPoints || last.score > project.maximumPoints || !Array.isArray(last.rubricScores) || !Array.isArray(rubric) || last.rubricScores.length !== rubric.length || !last.rubricScores.every((r: { criterion: string; points: number }, i: number) => r.criterion === rubric[i].criterion && Number.isFinite(r.points) && r.points >= 0 && r.points <= rubric[i].maximumPoints) || last.rubricScores.reduce((sum: number, r: { criterion: string; points: number }) => sum + r.points, 0) !== last.score) { blockers.push("UNVERIFIED_PROJECT_APPROVAL"); continue; }
    approved++;
  }
  return { required: catalog.length, approved, percentage: percent(approved, catalog.length), completed: catalog.length > 0 && approved === catalog.length && !blockers.length, blockers };
}

export async function getVerifiedStudentProgress(studentId: string) {
  if (typeof studentId !== "string" || !/^[a-f0-9]{24}$/i.test(studentId)) fail("INVALID_STUDENT_REFERENCE", "Invalid student identity.", 400);
  studentId = studentId.toLowerCase();
  const connection = await database();
  const enrollment = await loadEnrollment(studentId);
  assertStudentTaskEnrollment(enrollment);
  const now = new Date();
  const operations = await operationsProgress(enrollment, now);
  const [tasks, weeklyAssessments, coding, projects] = await Promise.all([calculateStudentTaskProgress(connection, enrollment), weeklyProgress(enrollment, now), codingProgress(enrollment, String(operations.record._id), now), projectProgress(connection, enrollment, now)]);
  const latest = await loadEnrollment(studentId);
  assertStudentTaskEnrollment(latest);
  const current = await operationsProgress(latest, new Date());
  if (JSON.stringify(enrollment) !== JSON.stringify(latest) || !(current.record.updatedAt instanceof Date) || !(operations.record.updatedAt instanceof Date) || current.record.updatedAt.getTime() !== operations.record.updatedAt.getTime()) fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh your progress.", 409);
  const elapsedDays = Math.min(enrollment.durationDays, Math.max(0, Math.floor((now.getTime() - enrollment.internshipStartedAt.getTime()) / DAY_MS)));
  const durationCompleted = now >= enrollment.internshipEndsAt;
  const expectedWeeks = Math.floor(enrollment.durationDays / 7);
  const weeklyCompleted = weeklyAssessments.progressVerified && weeklyAssessments.scheduledAssessments >= expectedWeeks && weeklyAssessments.passedAssessments === weeklyAssessments.scheduledAssessments && Array.from({ length: expectedWeeks }, (_, index) => index + 1).every(week => weeklyAssessments.passedWeeks.includes(week));
  const blockers = new Set([...tasks.blockers, ...weeklyAssessments.blockers, ...coding.blockers, ...projects.blockers]);
  if (!tasks.tasksCompleted) blockers.add("TASKS_INCOMPLETE");
  if (!weeklyCompleted) blockers.add("WEEKLY_ASSESSMENTS_INCOMPLETE");
  if (!coding.completed) blockers.add("CODING_INCOMPLETE");
  if (!projects.completed) blockers.add("PROJECTS_INCOMPLETE");
  if (!operations.attendance.completed) blockers.add("ATTENDANCE_INCOMPLETE");
  if (!durationCompleted) blockers.add("INTERNSHIP_DURATION_INCOMPLETE");
  const progressVerified = tasks.progressVerified && weeklyAssessments.progressVerified && !coding.blockers.length && !projects.blockers.length && operations.attendance.verified;
  const rawOverallProgressPercentage = Math.min(tasks.taskCompletionPercentage, percent(weeklyAssessments.passedAssessments, Math.max(expectedWeeks, weeklyAssessments.scheduledAssessments)), coding.percentage, projects.percentage, operations.attendance.percentage, percent(elapsedDays, enrollment.durationDays), blockers.size ? 99.99 : 100);
  const overallProgressPercentage = Number.isFinite(rawOverallProgressPercentage) ? Math.max(0, Math.min(rawOverallProgressPercentage, progressVerified ? 100 : 99.99)) : 0;
   if (!progressVerified) blockers.add("PROGRESS_EVIDENCE_UNVERIFIED");
   const completionEligible = progressVerified && blockers.size === 0 && overallProgressPercentage === 100;
  const evidence = { studentId, internId: enrollment.internId, planCode: enrollment.planCode, durationDays: enrollment.durationDays, overallProgressPercentage, progressVerified, completionEligible, certificateEligible: completionEligible, durationCompleted, blockers: [...blockers] };
  const certificateEligible = completionEligible && hasStudentOperationsVerifiedCompletion(current.record, evidence, now);
  if (completionEligible && !certificateEligible) blockers.add("COMPLETION_APPROVAL_REQUIRED");
  const progress = { ...evidence, certificateEligible, blockers: [...blockers], taskCompletionPercentage: tasks.taskCompletionPercentage, weeklyAssessmentPercentage: weeklyAssessments.percentage, tasksCompleted: tasks.tasksCompleted };
  return { ...enrollmentMetadata(enrollment), ...progress, elapsedDays, currentDay: Math.min(enrollment.durationDays, elapsedDays + 1), remainingDays: Math.max(0, Math.ceil((enrollment.internshipEndsAt.getTime() - now.getTime()) / DAY_MS)), tasks, weeklyAssessments: { ...weeklyAssessments, completionPolicyVerified: weeklyCompleted }, coding, projects, attendance: operations.attendance, progress, automaticProgressSynchronization: false, automaticInternshipCompletion: false, automaticCertificateApproval: false, readOnly: true };
}

export type VerifiedStudentProgress = Awaited<ReturnType<typeof getVerifiedStudentProgress>>;

export default Object.freeze({ getVerifiedStudentProgress });
