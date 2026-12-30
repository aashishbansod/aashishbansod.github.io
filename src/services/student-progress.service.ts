import {fiveDayProgress} from "@/models/TrainingAssessment";
import "server-only";
import { createHash } from "node:crypto";
import mongoose from "mongoose";
import connectDB, { connectStudentDB } from "@/lib/db";
import Student from "@/models/Student";
import Application from "@/models/Application";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import { getAssessmentAttemptModel, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, type StudentTaskEnrollment } from "@/models/StudentTask";
import { calculateStudentTaskProgress } from "@/models/StudentSubmission";
import { getWeeklyAssessmentModel, getWeeklyAssessmentPlanConfig, getWeeklyAssessmentEnrollmentWindow, normalizeWeeklyAssessmentDomain, calculateWeeklyAssessmentScore, type WeeklyAssessmentScoringQuestion } from "@/models/WeeklyAssessment";
import { getWeeklyAssessmentAttemptModel } from "@/models/WeeklyAssessmentAttempt";
import { getStudentOperationsModel, getStudentOperationsAttendanceDate, hasStudentOperationsVerifiedCompletion, hasStudentOperationsMainAdminApproval, hasStudentOperationsPassedAssessment, hasStudentOperationsVerifiedPayment, hasStudentOperationsApproval } from "@/models/StudentOperations";
import { getCodingQuestionModel } from "@/models/CodingQuestion";
import { getCodingSubmissionModel } from "@/models/CodingSubmission";
import { getStudentProjectModel, STUDENT_PROJECT_CURRICULUM, STUDENT_PROJECT_DOMAIN_CURRICULUM, getStudentProjectFinalUnlockDay } from "@/models/StudentProject";
import { getStudentProjectSubmissionModel } from "@/models/StudentProjectSubmission";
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
        "assessmentPassingScore",
        "flowVersion",
        "enrollmentId", "assessmentCurriculum", "projectCurriculum",
        "enrolledDomain",
        "initialCredentialsRevokedAt",
        "loginEnabled",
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
    student.dashboardStudentId ??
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
    (student.flowVersion !== 2 || !/^[a-f0-9]{24}$/i.test(String(student.enrollmentId ?? "")) || student.loginEnabled !== false || !student.initialCredentialsRevokedAt || normalizeAssessmentDomain(String(student.enrolledDomain ?? "")) !== normalizeAssessmentDomain(String(student.selectionAssessmentDomain ?? ""))) ||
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
  if (startedAt.getTime() > Date.now()) fail("ENROLLMENT_NOT_STARTED", "Internship has not started.", 409);
  if (student.lockedUntil != null && dateValue(student.lockedUntil, "lockedUntil").getTime() > Date.now()) fail("ACCOUNT_LOCKED", "Student account is locked.", 403);
  const checkedAt = Date.now();
  if (dateValue(student.dashboardPasswordChangedAt, "dashboardPasswordChangedAt").getTime() > checkedAt) fail("INVALID_PASSWORD_EVIDENCE", "Password state requires verification.", 409);
  for (const field of ["adminApprovedAt", "studentOpsApprovedAt", "resultDeclaredAt", "initialCredentialsRevokedAt"] as const) {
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
      String(paymentData.applicationId ?? "") !==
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
    student.paymentReconciliationRequired !== false ||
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
    ...(student.projectCurriculum === STUDENT_PROJECT_CURRICULUM || student.projectCurriculum === STUDENT_PROJECT_DOMAIN_CURRICULUM ? { projectCurriculum: student.projectCurriculum } : {}),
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
    evidence: { curriculum: String(student.assessmentCurriculum??"weekly"), enrollmentId: String(student.enrollmentId), assessmentScore: Number(student.assessmentScore), assessmentPassingScore: passingScore, flowVersion: Number(student.flowVersion ?? 1), revision: dateValue(student.updatedAt, "updatedAt").getTime(), orderId, paymentId, internshipId: String(student.internshipId), applicationId: String(student.applicationId), email: String(student.email).trim().toLowerCase(), adminApprovedBy: String(student.adminApprovedBy), studentOpsApprovedBy: String(student.studentOpsApprovedBy), sessionVersion: Number(student.dashboardSessionVersion), paymentRevision: dateValue(paymentData.updatedAt, "paymentUpdatedAt").getTime() },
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
  publishedAt: Date | null;
  totalMarks: number;
  status: string;
  isLocked: boolean;
  lockedAt?: Date | null;
  archivedAt?: Date | null;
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
  totalMarks: number;
  obtainedMarks: number | null;
  percentage: number | null;
  correctAnswers?: number | null;
  incorrectAnswers?: number | null;
  unansweredQuestions?: number | null;
  accuracy?: number | null;
  timeTakenSeconds?: number | null;
  answerKeyReleasedAt?: Date | null;
  answerKeyReleasedBy?: unknown;
  status: "in-progress" | "submitted" | "expired";
}

function validProgressDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function validAssessmentRevision(assessment: WeeklyProgressAssessment, attempt: WeeklyProgressAttempt, startedAt: Date): boolean {
  if (!Number.isSafeInteger(assessment.version) || !Number.isSafeInteger(attempt.assessmentVersion) || attempt.assessmentVersion < 1) return false;
  if (assessment.status === "published") return attempt.assessmentVersion === assessment.version;
  if (assessment.status === "locked") return validProgressDate(assessment.lockedAt) && assessment.lockedAt >= startedAt && assessment.version === attempt.assessmentVersion + 1;
  if (assessment.status === "archived") return validProgressDate(assessment.lockedAt) && validProgressDate(assessment.archivedAt) && assessment.lockedAt >= startedAt && assessment.archivedAt >= assessment.lockedAt && assessment.version === attempt.assessmentVersion + 2;
  return false;
}

function validStoredAssessmentWindow(enrollment: StudentTaskEnrollment, weekNumber: number, storedStart: Date, storedEnd: Date, startAt: Date, dueAt: Date): boolean {
  return storedStart.getTime() === startAt.getTime() && storedEnd.getTime() === dueAt.getTime() && weekNumber >= 1 && weekNumber * 7 < enrollment.durationDays;
}

async function weeklyProgress(enrollment: Awaited<ReturnType<typeof loadEnrollment>>, now: Date) {
  if(enrollment.evidence.curriculum==="five-day")return fiveDayProgress(enrollment,now);
  const plan = getWeeklyAssessmentPlanConfig(enrollment.planCode);
  if (!plan) fail("INVALID_PLAN", "Weekly assessment plan is unavailable.", 409);
  const domainKey = normalizeWeeklyAssessmentDomain(enrollment.domain);
  const windows = Array.from({ length: plan.maximumWeekNumber }, (_, i) => ({ weekNumber: i + 1, window: getWeeklyAssessmentEnrollmentWindow(enrollment.internshipStartedAt, enrollment.internshipEndsAt, i + 1) })).flatMap(({ weekNumber, window }) => window ? [{ weekNumber, ...window }] : []);
  if (windows.length !== plan.maximumWeekNumber) fail("INVALID_ASSESSMENT_SCHEDULE", "Weekly assessment schedule requires reconciliation.", 409);
  const [assessmentModel, attemptModel] = await Promise.all([getWeeklyAssessmentModel(), getWeeklyAssessmentAttemptModel()]);
  const [assessmentRows, attemptRows] = await Promise.all([
    assessmentModel.find({ domainKey, eligiblePlanCodes: plan.code, assessmentType: "mcq", scheduleMode: "enrollment", status: { $in: ["published", "locked", "archived"] }, weekNumber: { $in: windows.map(w => w.weekNumber) } }).select("_id title weekNumber version publishedAt status isLocked lockedAt archivedAt totalMarks").limit(501).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    attemptModel.find({ studentId: new mongoose.Types.ObjectId(enrollment.studentId), flowVersion: 2, enrollmentId: new mongoose.Types.ObjectId(String(enrollment.evidence.enrollmentId)), domainKey, planCode: plan.code, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt }).select("+answerKey").limit(501).maxTimeMS(QUERY_TIMEOUT).lean().exec()
  ]);
  const assessments = assessmentRows as unknown as WeeklyProgressAssessment[];
  const attempts = attemptRows as unknown as WeeklyProgressAttempt[];
  if (assessments.length > 500 || attempts.length > 500) fail("ASSESSMENT_RECONCILIATION_REQUIRED", "Assessment records require reconciliation.", 409);
  const blockers = new Set<string>();
  const byWeek = new Map<number, WeeklyProgressAssessment>();
  const byAssessment = new Map<string, WeeklyProgressAttempt>();
  for (const assessment of assessments) {
    const previous = byWeek.get(assessment.weekNumber);
    if (previous?.status === "published" && assessment.status === "published") blockers.add("DUPLICATE_ASSESSMENT_WEEK");
    if (!previous || assessment.status === "published" || (previous.status !== "published" && assessment.version > previous.version)) byWeek.set(assessment.weekNumber, assessment);
  }
  for (const attempt of attempts) {
    const key = String(attempt.assessmentId);
    if (byAssessment.has(key)) blockers.add("DUPLICATE_ASSESSMENT_ATTEMPT");
    else byAssessment.set(key, attempt);
  }
  let pendingReviewCount = 0, releasedAnswerKeyCount = 0;
  const attemptsByWeek = new Map<number, WeeklyProgressAttempt[]>();
  for (const attempt of attempts) {
    const group = attemptsByWeek.get(attempt.weekNumber) ?? [];
    group.push(attempt);
    attemptsByWeek.set(attempt.weekNumber, group);
    if (group.length > 1) blockers.add("DUPLICATE_ASSESSMENT_ATTEMPT");
  }
  const completedWeeks: number[] = [];
  const records = windows.map(({ weekNumber, startAt, dueAt }) => {
    const candidates = attemptsByWeek.get(weekNumber) ?? [];
    const attempt = candidates.length === 1 ? candidates[0] : undefined;
    const assessment = attempt ? assessments.find(row => String(row._id) === String(attempt.assessmentId) && row.weekNumber === weekNumber) : byWeek.get(weekNumber);
    const id = assessment ? String(assessment._id) : null;
    if (id) byAssessment.delete(id);
    let verified = false;
    let score: ReturnType<typeof calculateWeeklyAssessmentScore> | null = null;
    const published = assessment && validProgressDate(assessment.publishedAt) && assessment.publishedAt <= now && assessment.totalMarks === 30;
    if (assessment && !published) blockers.add("INVALID_ASSESSMENT_PUBLICATION");
    if (attempt && assessment && (attempt.status === "submitted" || attempt.status === "expired")) {
      try {
        const computed = calculateWeeklyAssessmentScore(attempt.answerKey, attempt.answers.map(a => ({ questionId: a.questionId, selectedOptionIndex: a.selectedOptionIndex ?? null })), 0);
        const { startedAt, expiresAt, submittedAt, evaluatedAt, assessmentStartAt, assessmentDueAt } = attempt;
        if (validProgressDate(startedAt) && validProgressDate(expiresAt) && validProgressDate(submittedAt) && validProgressDate(evaluatedAt) && validProgressDate(assessmentStartAt) && validProgressDate(assessmentDueAt)) {
          const seconds = Math.ceil((submittedAt.getTime() - startedAt.getTime()) / 1000);
          verified = Boolean(published && validProgressDate(assessment.publishedAt) && assessment.publishedAt <= startedAt && attempt.weekNumber === weekNumber && validAssessmentRevision(assessment, attempt, startedAt) && attempt.answerKey.length === 30 && new Set(attempt.answerKey.map(q => q.questionId)).size === 30 && attempt.answerKey.every(q => q.marks === 1 && Number.isInteger(q.correctOptionIndex) && q.correctOptionIndex >= 0 && q.correctOptionIndex <= 3) && Array.isArray(attempt.answers) && attempt.answers.length <= 30 && new Set(attempt.answers.map(a => a.questionId)).size === attempt.answers.length && attempt.answers.every(a => attempt.answerKey.some(q => q.questionId === a.questionId) && (a.selectedOptionIndex === null || Number.isInteger(a.selectedOptionIndex) && a.selectedOptionIndex >= 0 && a.selectedOptionIndex <= 3)) && computed.totalMarks === 30 && attempt.totalMarks === computed.totalMarks && attempt.obtainedMarks === computed.obtainedMarks && attempt.percentage === computed.percentage && (attempt.correctAnswers == null || attempt.correctAnswers === computed.correctAnswers) && (attempt.incorrectAnswers == null || attempt.incorrectAnswers === computed.incorrectAnswers) && (attempt.unansweredQuestions == null || attempt.unansweredQuestions === computed.unansweredQuestions) && (attempt.accuracy == null || attempt.accuracy === computed.accuracy) && (attempt.timeTakenSeconds == null || attempt.timeTakenSeconds === seconds) && validStoredAssessmentWindow(enrollment, weekNumber, assessmentStartAt, assessmentDueAt, startAt, dueAt) && startedAt >= assessmentStartAt && expiresAt <= assessmentDueAt && expiresAt.getTime() - startedAt.getTime() === 900000 && submittedAt >= startedAt && evaluatedAt >= submittedAt && evaluatedAt <= now && (attempt.status === "submitted" ? submittedAt < expiresAt : submittedAt.getTime() === expiresAt.getTime()));
          if (verified) score = computed;
        }
      } catch { verified = false; }
      if (!verified) blockers.add("UNVERIFIED_ASSESSMENT_RESULT");
    }
    if (verified && score) {
      completedWeeks.push(weekNumber);

    }
    const released = Boolean(verified && attempt && validProgressDate(attempt.answerKeyReleasedAt) && validProgressDate(attempt.evaluatedAt) && validProgressDate(attempt.assessmentDueAt) && attempt.answerKeyReleasedAt >= attempt.assessmentDueAt && attempt.answerKeyReleasedAt >= attempt.evaluatedAt && attempt.answerKeyReleasedAt <= now && /^[a-f0-9]{24}$/i.test(String(attempt.answerKeyReleasedBy ?? "")));
    if (verified) {
      if (released) releasedAnswerKeyCount++;
      else pendingReviewCount++;
    }
    const status = verified ? "completed" : attempt ? attempt.status === "in-progress" ? validProgressDate(attempt.expiresAt) && now >= attempt.expiresAt ? "finalization-pending" : "in-progress" : "verification-required" : !assessment ? now >= dueAt ? "missed" : "not-published" : now < startAt ? "upcoming" : now >= dueAt ? "missed" : !published || assessment.status !== "published" || assessment.isLocked ? "locked" : dueAt.getTime() - now.getTime() < 900000 ? "closed" : "available";
    return { assessmentId: id, title: assessment?.title ?? `Week ${weekNumber} Assessment`, weekNumber, startAt, dueAt, status, verified, answerKeyAvailable: released, answerKeyReleasedAt: released ? attempt?.answerKeyReleasedAt ?? null : null, reviewStatus: verified ? released ? "released" : "pending" : null };
  });
  if (attempts.some(a => !windows.some(w => w.weekNumber === a.weekNumber))) blockers.add("INVALID_ASSESSMENT_WEEK");
  if (byAssessment.size) blockers.add("UNMATCHED_ASSESSMENT_ATTEMPT");
  return { records, expectedAssessments: windows.length, scheduledAssessments: records.filter(r => r.assessmentId !== null).length, verifiedAssessments: completedWeeks.length, completedAssessments: completedWeeks.length, missedAssessments: records.filter(r => r.status === "missed").length, unpublishedAssessments: records.filter(r => r.assessmentId === null).length, pendingReviewCount, releasedAnswerKeyCount, percentage: percent(completedWeeks.length, windows.length), completionPercentage: percent(completedWeeks.length, windows.length), maximumWeekNumber: plan.maximumWeekNumber, completedWeeks, progressVerified: blockers.size === 0, blockers: [...blockers], completionPolicyVerified: false };
}

function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor(done / total * 10000) / 100) : 0;
}

async function operationsProgress(enrollment: Awaited<ReturnType<typeof loadEnrollment>>, now: Date) {
  const model = await getStudentOperationsModel();
  const rows = await model.find({ mainStudentId: enrollment.studentId }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (rows.length !== 1) fail("OPERATIONS_RECONCILIATION_REQUIRED", "Unique operations record required.", 409);
  const record = rows[0];
  if (String(record.enrollmentId ?? "") !== String(enrollment.evidence.enrollmentId) || record.dashboardStudentId !== enrollment.internId || record.internshipPlanCode !== enrollment.planCode || record.internshipDurationDays !== enrollment.durationDays || normalizeStudentTaskDomain(record.internshipTrack) !== normalizeStudentTaskDomain(enrollment.domain) || !(record.internshipStartedAt instanceof Date) || record.internshipStartedAt.getTime() !== enrollment.internshipStartedAt.getTime() || !(record.internshipEndsAt instanceof Date) || record.internshipEndsAt.getTime() !== enrollment.internshipEndsAt.getTime() || !hasStudentOperationsMainAdminApproval(record, now) || !hasStudentOperationsVerifiedPayment(record, now) || !hasStudentOperationsApproval(record, now) || record.syncStatus !== "synced") fail("OPERATIONS_ENROLLMENT_MISMATCH", "Operations enrollment requires reconciliation.", 409);
  const evidence = enrollment.evidence;
  if (record.assessmentScore !== evidence.assessmentScore || (record.assessmentPassingScore ?? 36) !== evidence.assessmentPassingScore || Number(record.flowVersion ?? 1) !== evidence.flowVersion || record.isEmailVerified !== true || String(record.email).trim().toLowerCase() !== evidence.email || String(record.applicationId) !== evidence.applicationId || String(record.internshipId) !== evidence.internshipId || record.razorpayOrderId !== evidence.orderId || record.razorpayPaymentId !== evidence.paymentId || record.adminApprovedBy !== evidence.adminApprovedBy || record.operationsApprovedBy !== evidence.studentOpsApprovedBy || record.dashboardSessionVersion !== evidence.sessionVersion || !hasStudentOperationsPassedAssessment(record) || record.dashboardMustChangePassword !== false || !validProgressDate(record.dashboardPasswordChangedAt) || record.dashboardPasswordChangedAt > now || record.dashboardAccountLocked === true || record.dashboardDeactivatedAt != null || !(record.lastSyncedAt instanceof Date) || !Number.isFinite(record.lastSyncedAt.getTime()) || record.lastSyncedAt > now) fail("OPERATIONS_ENROLLMENT_MISMATCH", "Operations authorization requires reconciliation.", 409);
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
    questions.find({ status: "published", dayNumber: { $lte: enrollment.durationDays }, $or: [{ scheduleScope: "shared" }, { planCode: enrollment.planCode, durationDays: enrollment.durationDays }] }).select("_id track dayNumber version publishedAt language questionCode").limit(5001).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    submissions.find({ mainStudentId: enrollment.studentId, studentOperationsId: operationsId, dashboardStudentId: enrollment.internId, planCode: enrollment.planCode, durationDays: enrollment.durationDays, isLatestAttempt: true, isPractice: false, submittedAt: { $gte: enrollment.internshipStartedAt, $lt: enrollment.internshipEndsAt } }).select("questionId questionCode questionVersion track dayNumber language submittedAt reviewedAt reviewedBy reviewStatus status evaluationStatus totalTestCases maxScore").limit(5001).maxTimeMS(QUERY_TIMEOUT).lean().exec()
  ]);
  if (catalog.length > 5000 || attempts.length > 5000) fail("CODING_RECORD_LIMIT", "Coding records require reconciliation.", 409);
  const domain = normalizeStudentTaskDomain(enrollment.domain);
  const required = catalog.filter(q => normalizeStudentTaskDomain(q.track) === domain);
  const solved = new Set<string>();
  const blockers = new Set<string>();
  const days = new Set<number>();
  const groups = new Map<string, (typeof attempts)[number][]>();
  for (const a of attempts) {
    const key = String(a.questionId);
    const group = groups.get(key) ?? [];
    group.push(a);
    groups.set(key, group);
  }
  for (const q of required) {
    if (!Number.isSafeInteger(q.dayNumber) || q.dayNumber < 1 || q.dayNumber > enrollment.durationDays || !(q.publishedAt instanceof Date) || !Number.isFinite(q.publishedAt.getTime()) || q.publishedAt > now || q.publishedAt >= enrollment.internshipEndsAt) { blockers.add("INVALID_CODING_CURRICULUM"); continue; }
    if (days.has(q.dayNumber)) blockers.add("DUPLICATE_CODING_CURRICULUM");
    days.add(q.dayNumber);
    const group = groups.get(String(q._id)) ?? [];
    if (group.length > 1) { blockers.add("DUPLICATE_CODING_SUBMISSION"); continue; }
    const a = group[0];
    if (!a || a.reviewStatus !== "approved") continue;
    const unlock = enrollment.internshipStartedAt.getTime() + (q.dayNumber - 1) * DAY_MS;
    const manual = a.status === "submitted" && a.evaluationStatus === "pending" && a.totalTestCases === 0 && a.maxScore === 0;
    if (!manual || a.submittedAt > now || a.questionVersion !== q.version || a.questionCode !== q.questionCode || normalizeStudentTaskDomain(a.track) !== domain || a.dayNumber !== q.dayNumber || a.language !== q.language || !(a.submittedAt instanceof Date) || !Number.isFinite(a.submittedAt.getTime()) || a.submittedAt.getTime() < Math.max(unlock, q.publishedAt.getTime()) || !(a.reviewedAt instanceof Date) || !Number.isFinite(a.reviewedAt.getTime()) || a.reviewedAt < a.submittedAt || a.reviewedAt > now || !a.reviewedBy) { blockers.add("UNVERIFIED_CODING_APPROVAL"); continue; }
    solved.add(String(q._id));
  }
  if (days.size !== enrollment.durationDays) blockers.add("CODING_CURRICULUM_INCOMPLETE");
  return { required: enrollment.durationDays, solved: solved.size, percentage: percent(solved.size, enrollment.durationDays), completed: solved.size === enrollment.durationDays && blockers.size === 0, blockers: [...blockers] };
}

async function projectProgress(connection: Awaited<ReturnType<typeof database>>, enrollment: StudentTaskEnrollment, now: Date) {
  const [projects, submissions] = await Promise.all([getStudentProjectModel(connection), getStudentProjectSubmissionModel(connection)]);
  const domainKey = normalizeStudentTaskDomain(enrollment.domain);
  const curriculumFilter: Record<string, unknown> = enrollment.projectCurriculum === STUDENT_PROJECT_CURRICULUM ? { curriculumVersion: STUDENT_PROJECT_CURRICULUM, projectType: "final", scheduleScope: "plan", sequence: 1, unlockDay: getStudentProjectFinalUnlockDay(enrollment.durationDays), dueDay: enrollment.durationDays } : enrollment.projectCurriculum === STUDENT_PROJECT_DOMAIN_CURRICULUM ? { curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM } : { $or: [{ curriculumVersion: { $exists: false } }, { curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM }] };
  const [catalog, attempts] = await Promise.all([
    projects.find({ $and: [curriculumFilter, { domainKey, status: "published", requiredForCompletion: true, $or: [{ scheduleScope: "shared" }, { planCode: enrollment.planCode, durationDays: enrollment.durationDays }] }] } as never).select("+document").limit(1001).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    submissions.find({ domainKey, planCode: enrollment.planCode, studentId: enrollment.studentId, internId: enrollment.internId, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt }).select("+attempts").limit(1001).maxTimeMS(QUERY_TIMEOUT).lean().exec()
  ]);
  if (catalog.length > 1000 || attempts.length > 1000) fail("PROJECT_RECORD_LIMIT", "Project records require reconciliation.", 409);
  const groups = new Map<string, (typeof attempts)[number][]>();
  for (const a of attempts) {
    const group = groups.get(a.projectId) ?? [];
    group.push(a);
    groups.set(a.projectId, group);
  }
  let approved = 0;
  const blockers = new Set<string>();
  const seen = new Set<string>();
  for (const project of catalog) {
    if (seen.has(project.projectId)) { blockers.add("DUPLICATE_PROJECT_CATALOG"); continue; }
    seen.add(project.projectId);
    if (!Number.isSafeInteger(project.unlockDay) || !Number.isSafeInteger(project.dueDay) || project.unlockDay < 1 || project.dueDay < project.unlockDay || project.dueDay > enrollment.durationDays || !(project.publishedAt instanceof Date) || !Number.isFinite(project.publishedAt.getTime()) || project.publishedAt > now || project.publishedAt >= enrollment.internshipEndsAt || !project.document || !/^[a-f0-9]{64}$/.test(project.document.sha256) || !/^[a-f0-9]{24}$/i.test(project.document.storageId)) { blockers.add("INVALID_PROJECT_CURRICULUM"); continue; }
    const matches = groups.get(project.projectId) ?? [];
    if (matches.length > 1) { blockers.add("DUPLICATE_PROJECT_SUBMISSION"); continue; }
    const a = matches[0];
    if (!a || a.status !== "approved") continue;
    const last = a.attempts?.[a.attempts.length - 1];
    const unlock = Math.max(project.publishedAt.getTime(), enrollment.internshipStartedAt.getTime() + (project.unlockDay - 1) * DAY_MS);
    const due = Math.min(enrollment.internshipEndsAt.getTime(), enrollment.internshipStartedAt.getTime() + project.dueDay * DAY_MS);
    if (!last || last.status !== "approved" || String(a.projectObjectId) !== String(project._id) || a.projectVersion !== project.__v || !last.reviewedBy || !["Main Admin", "Student Operations Admin"].includes(String(last.reviewedByRole)) || !(last.submittedAt instanceof Date) || !Number.isFinite(last.submittedAt.getTime()) || last.submittedAt.getTime() < unlock || last.submittedAt.getTime() >= due || !(last.reviewedAt instanceof Date) || !Number.isFinite(last.reviewedAt.getTime()) || last.reviewedAt < last.submittedAt || last.reviewedAt > now || !(a.approvedAt instanceof Date) || a.approvedAt.getTime() !== last.reviewedAt.getTime() || !last.zip || !/^[a-f0-9]{24}$/i.test(last.zip.storageId) || !/^[a-f0-9]{64}$/.test(last.zip.sha256) || !Number.isSafeInteger(last.zip.sizeBytes) || last.zip.sizeBytes < 1 || last.zip.sizeBytes > 50 * 1024 * 1024) { blockers.add("UNVERIFIED_PROJECT_APPROVAL"); continue; }
    approved++;
  }
  return { required: catalog.length, approved, percentage: percent(approved, catalog.length), completed: catalog.length > 0 && approved === catalog.length && blockers.size === 0, blockers: [...blockers] };
}

function assertProgressEnrollment(enrollment: StudentTaskEnrollment): void {
  const now = new Date();
  if (now < enrollment.internshipEndsAt) {
    assertStudentTaskEnrollment(enrollment, now);
    return;
  }
  if (!["active", "completed", "expired"].includes(enrollment.internshipStatus) || !["active", "completed", "expired"].includes(enrollment.dashboardStatus) || enrollment.dashboardAccountLocked !== false) fail("PROGRESS_REVIEW_RESTRICTED", "Historical enrollment requires authorization.", 403);
}

export async function getVerifiedStudentProgress(studentId: string) {
  if (typeof studentId !== "string" || !/^[a-f0-9]{24}$/i.test(studentId)) fail("INVALID_STUDENT_REFERENCE", "Invalid student identity.", 400);
  studentId = studentId.toLowerCase();
  const connection = await database();
  const enrollment = await loadEnrollment(studentId);
  assertProgressEnrollment(enrollment);
  const now = new Date();
  const operations = await operationsProgress(enrollment, now);
  const [tasks, weeklyAssessments, coding, projects] = await Promise.all([calculateStudentTaskProgress(connection, enrollment), weeklyProgress(enrollment, now), codingProgress(enrollment, String(operations.record._id), now), projectProgress(connection, enrollment, now)]);
  const latest = await loadEnrollment(studentId);
  assertProgressEnrollment(latest);
  const current = await operationsProgress(latest, new Date());
  if (JSON.stringify(enrollment) !== JSON.stringify(latest) || !(current.record.updatedAt instanceof Date) || !(operations.record.updatedAt instanceof Date) || current.record.updatedAt.getTime() !== operations.record.updatedAt.getTime()) fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh your progress.", 409);
  const elapsedDays = Math.min(enrollment.durationDays, Math.max(0, Math.floor((now.getTime() - enrollment.internshipStartedAt.getTime()) / DAY_MS)));
  const durationCompleted = now >= enrollment.internshipEndsAt;
  const expectedWeeks = weeklyAssessments.expectedAssessments;
  const weeklyCompleted = weeklyAssessments.progressVerified && expectedWeeks > 0 && weeklyAssessments.completedAssessments === expectedWeeks;
  const blockers = new Set([...tasks.blockers, ...weeklyAssessments.blockers, ...coding.blockers, ...projects.blockers]);
  if (!tasks.tasksCompleted) blockers.add("TASKS_INCOMPLETE");
  if (!weeklyCompleted) blockers.add("WEEKLY_ASSESSMENTS_INCOMPLETE");
  if (!coding.completed) blockers.add("CODING_INCOMPLETE");
  if (!projects.completed) blockers.add("PROJECTS_INCOMPLETE");
  if (!operations.attendance.completed) blockers.add("ATTENDANCE_INCOMPLETE");
  if (!durationCompleted) blockers.add("INTERNSHIP_DURATION_INCOMPLETE");
  const progressVerified = tasks.progressVerified && weeklyAssessments.progressVerified && !coding.blockers.length && !projects.blockers.length && operations.attendance.verified;
  const components = [tasks.taskCompletionPercentage, weeklyAssessments.completionPercentage, coding.percentage, projects.percentage, operations.attendance.percentage, percent(elapsedDays, enrollment.durationDays)];
   const rawOverallProgressPercentage = components.every(v => Number.isFinite(v) && v >= 0 && v <= 100) ? Math.min(Math.floor(components.reduce((sum, value) => sum + value, 0) / components.length * 100) / 100, blockers.size ? 99.99 : 100) : 0;
  const overallProgressPercentage = Number.isFinite(rawOverallProgressPercentage) ? Math.max(0, Math.min(rawOverallProgressPercentage, progressVerified ? 100 : 99.99)) : 0;
   if (!progressVerified || !components.every(v => Number.isFinite(v) && v >= 0 && v <= 100)) blockers.add("PROGRESS_EVIDENCE_UNVERIFIED");
   const completionEligible = progressVerified && blockers.size === 0 && overallProgressPercentage === 100;
  const evidence = { studentId, internId: enrollment.internId, planCode: enrollment.planCode, durationDays: enrollment.durationDays, overallProgressPercentage, progressVerified, completionEligible, certificateEligible: completionEligible, durationCompleted, blockers: [...blockers] };
  const progressEvidenceDigest = createHash("sha256").update(JSON.stringify({
    version: 1,
    studentId,
    enrollmentId: enrollment.evidence.enrollmentId,
    internId: enrollment.internId,
    domain: normalizeStudentTaskDomain(enrollment.domain),
    planCode: enrollment.planCode,
    startedAt: enrollment.internshipStartedAt.toISOString(),
    endsAt: enrollment.internshipEndsAt.toISOString(),
    paymentId: enrollment.evidence.paymentId,
    orderId: enrollment.evidence.orderId,
    components,
    completedWeeks: [...weeklyAssessments.completedWeeks].sort((a, b) => a - b),
    attendanceDates: [...(current.record.attendanceLoginDates ?? [])].sort(),
    tasks: { required: tasks.totalRequiredTasks, approved: tasks.totalApprovedRequiredTasks },
    coding: { required: coding.required, solved: coding.solved },
    projects: { required: projects.required, approved: projects.approved },
    completionEligible,
    blockers: [...blockers].sort(),
  })).digest("hex");
  const completionApprovalMatches = current.record.progressEvidenceDigest === progressEvidenceDigest;
  const certificateEligible = completionEligible && completionApprovalMatches && hasStudentOperationsVerifiedCompletion(current.record, evidence, now);
  if (completionEligible && !certificateEligible) blockers.add(current.record.completionApprovalStatus === "approved" && !completionApprovalMatches ? "COMPLETION_EVIDENCE_CHANGED" : "COMPLETION_APPROVAL_REQUIRED");
  const progress = { ...evidence, progressEvidenceDigest, completionApprovalMatches, completionApprovalStatus: current.record.completionApprovalStatus ?? "pending", certificateEligible, blockers: [...blockers], taskCompletionPercentage: tasks.taskCompletionPercentage, weeklyAssessmentPercentage: weeklyAssessments.percentage, weeklyAssessmentCompletionPercentage: weeklyAssessments.completionPercentage, tasksCompleted: tasks.tasksCompleted };
  return { ...enrollmentMetadata(enrollment), ...progress, elapsedDays, currentDay: Math.min(enrollment.durationDays, elapsedDays + 1), remainingDays: Math.max(0, Math.ceil((enrollment.internshipEndsAt.getTime() - now.getTime()) / DAY_MS)), tasks, weeklyAssessments: { ...weeklyAssessments, completionPolicyVerified: weeklyCompleted }, coding, projects, attendance: operations.attendance, progress, automaticProgressSynchronization: false, automaticInternshipCompletion: false, automaticCertificateApproval: false, readOnly: true, progressCalculation: "equal-weight-six-components", generatedAt: now.toISOString() };
}

export type VerifiedStudentProgress = Awaited<ReturnType<typeof getVerifiedStudentProgress>>;

export default Object.freeze({ getVerifiedStudentProgress });
