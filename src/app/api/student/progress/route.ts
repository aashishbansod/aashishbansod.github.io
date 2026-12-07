import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import connectDB, { connectStudentDB } from "@/lib/db";
import { STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import Student from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, StudentTaskModelError, type StudentTaskEnrollment } from "@/models/StudentTask";
import { calculateStudentTaskProgress, StudentSubmissionModelError } from "@/models/StudentSubmission";
import { getWeeklyAssessmentModel, getWeeklyAssessmentPlanConfig, normalizeWeeklyAssessmentDomain, calculateWeeklyAssessmentScore } from "@/models/WeeklyAssessment";
import { getWeeklyAssessmentAttemptModel } from "@/models/WeeklyAssessmentAttempt";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const QUERY_TIMEOUT = 8000;
const DAY_MS = 86400000;
type JsonRecord = Record<string, unknown>;
class RouteError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "RouteError";
  }
}
function fail(
  code: string,
  message: string,
  statusCode = 400,
): never {
  throw new RouteError(code, message, statusCode);
}
function headers(requestId: string): HeadersInit {
  return {
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie",
    "X-Content-Type-Options": "nosniff",
    "X-Request-Id": requestId,
  };
}
function success(
  requestId: string,
  data: unknown,
  status = 200,
) {
  return NextResponse.json(
    {
      success: true,
      data,
      requestId,
      generatedAt: new Date().toISOString(),
    },
    {
      status,
      headers: headers(requestId),
    },
  );
}
function failure(
  requestId: string,
  code: string,
  message: string,
  status: number,
) {
  return NextResponse.json(
    {
      success: false,
      code,
      message,
      requestId,
    },
    {
      status,
      headers: {
        ...headers(requestId),
        ...(status === 503
          ? { "Retry-After": "5" }
          : {}),
      },
    },
  );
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
): Promise<StudentTaskEnrollment> {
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
        "journeyExpired",
        "journeyExpiresAt",
        "credentialsExpiresAt",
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
  if (typeof permanentId !== "string" || !permanentId.trim()) {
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
    student.journeyExpired === true ||
    student.applicationStatus !== "approved" ||
    student.adminApprovalStatus !== "approved" ||
    (
      student.assessmentStatus !== "passed" ||
      student.resultStatus !== "passed"
    ) ||
    student.studentOpsApprovalStatus !== "approved" ||
    student.dashboardAccountLocked === true
  ) {
    fail(
      "ENROLLMENT_APPROVAL_REQUIRED",
      "Student enrollment is not authorized for task review.",
      403,
    );
  }
  if (student.lockedUntil != null && dateValue(student.lockedUntil, "lockedUntil").getTime() > Date.now()) fail("ACCOUNT_LOCKED", "Student account is locked.", 403);
  for (const value of [student.journeyExpiresAt, student.credentialsExpiresAt]) {
    if (value != null && dateValue(value, "accessExpiry").getTime() <= Date.now()) fail("ACCESS_EXPIRED", "Student access has expired.", 403);
  }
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
    orderId,
    paymentId,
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
      owner !== String(student.studentId)
    ) ||
    String(payment.email).toLowerCase() !==
      String(student.email).toLowerCase() ||
    (
      paymentData.applicationId &&
      String(paymentData.applicationId) !==
        String(student.applicationId)
    ) ||
    normalizeStudentTaskDomain(payment.internship) !== normalizeStudentTaskDomain(stringValue(student.selectedInternshipDomain ?? student.internshipDomain, "internshipDomain", 160)) ||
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
      student.selectedInternshipDomain ??
        student.internshipDomain,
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
  };
}


async function authenticate(request: NextRequest) {
  const cookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value) fail("UNAUTHORIZED", "Student login required.", 401);
  const user = await verifyAuthToken(cookies[0].value);
  if (!user || user.role !== "student" || user.sessionType !== "student" || typeof user.id !== "string" || !/^[a-f0-9]{24}$/i.test(user.id)) fail("INVALID_SESSION", "Invalid student session.", 401);
  return user.id;
}
function enrollmentMetadata(enrollment: StudentTaskEnrollment) {
  return { internId: enrollment.internId, domain: enrollment.domain, plan: getStudentTaskPlan(enrollment.planCode), planCode: enrollment.planCode, durationDays: enrollment.durationDays, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt, internshipStatus: enrollment.internshipStatus, timeZone: "Asia/Kolkata", capabilities: { fileSubmission: false, automaticCertificateApproval: false, automaticProgressSynchronization: false } };
}

async function weeklyProgress(enrollment: StudentTaskEnrollment, now: Date) {
  const plan = getWeeklyAssessmentPlanConfig(enrollment.planCode);
  if (!plan) fail("INVALID_PLAN", "Weekly assessment plan is unavailable.", 409);
  const domainKey = normalizeWeeklyAssessmentDomain(enrollment.domain);
  const [assessmentModel, attemptModel] = await Promise.all([getWeeklyAssessmentModel(), getWeeklyAssessmentAttemptModel()]);
  const [assessments, attempts] = await Promise.all([
    assessmentModel.find({ domainKey, eligiblePlanCodes: plan.code, assessmentType: "mcq", status: { $in: ["published", "locked", "archived"] }, startAt: { $gte: enrollment.internshipStartedAt }, dueAt: { $lte: enrollment.internshipEndsAt } }).select("_id title weekNumber version startAt dueAt publishedAt status totalMarks passingMarks").limit(501).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    attemptModel.find({ studentId: new mongoose.Types.ObjectId(enrollment.studentId), domainKey, planCode: plan.code, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt }).select("+answerKey").limit(501).maxTimeMS(QUERY_TIMEOUT).lean().exec()
  ]);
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
    const week = assessment.weekNumber as number;
    if (!Number.isSafeInteger(week) || week < 1 || week > plan.maximumWeekNumber || weeks.has(week)) blockers.add("INVALID_OR_DUPLICATE_WEEK");
    weeks.add(week);
    const attempt = byAssessment.get(id);
    byAssessment.delete(id);
    let verified = false;
    let passed = false;
    let marks: number | null = null;
    if (attempt && (attempt.status === "submitted" || attempt.status === "expired")) {
      try {
        const answers = Array.from(attempt.answers as unknown as Parameters<typeof calculateWeeklyAssessmentScore>[1], a => ({ questionId: a.questionId, selectedOptionIndex: a.selectedOptionIndex ?? null })) as Parameters<typeof calculateWeeklyAssessmentScore>[1];
        const score = calculateWeeklyAssessmentScore(attempt.answerKey as unknown as Parameters<typeof calculateWeeklyAssessmentScore>[0], answers, attempt.passingMarks as number);
        verified = attempt.weekNumber === week && attempt.assessmentVersion === assessment.version && attempt.totalMarks === assessment.totalMarks && attempt.passingMarks === assessment.passingMarks && score.totalMarks === attempt.totalMarks && score.obtainedMarks === attempt.obtainedMarks && score.percentage === attempt.percentage && score.passed === attempt.passed && attempt.startedAt != null && !!attempt.submittedAt && !!attempt.evaluatedAt && attempt.assessmentStartAt != null && attempt.assessmentDueAt != null && assessment.startAt != null && assessment.dueAt != null && attempt.expiresAt != null && attempt.submittedAt >= attempt.startedAt && attempt.evaluatedAt >= attempt.submittedAt && attempt.evaluatedAt <= now && (attempt.assessmentStartAt as Date).getTime() === (assessment.startAt as Date).getTime() && (attempt.assessmentDueAt as Date).getTime() === (assessment.dueAt as Date).getTime() && attempt.startedAt >= assessment.startAt && attempt.expiresAt <= assessment.dueAt && (attempt.expiresAt as Date).getTime() - (attempt.startedAt as Date).getTime() === 900000 && (attempt.status === "submitted" ? attempt.submittedAt < attempt.expiresAt : (attempt.submittedAt as Date).getTime() === (attempt.expiresAt as Date).getTime());
        if (verified) { marks = score.obtainedMarks; passed = score.passed; obtainedMarks += score.obtainedMarks; totalMarks += score.totalMarks; if (passed) passedWeeks.add(week); }
      } catch { verified = false; }
      if (!verified) blockers.add("UNVERIFIED_ASSESSMENT_RESULT");
    }
    return { assessmentId: id, title: assessment.title, weekNumber: week, startAt: assessment.startAt, dueAt: assessment.dueAt, status: verified ? (passed ? "passed" : "failed") : attempt ? (attempt.status === "in-progress" ? "in-progress" : "verification-required") : assessment.startAt != null && now < assessment.startAt ? "upcoming" : assessment.dueAt != null && now >= assessment.dueAt ? "missed" : "available", verified, passed, obtainedMarks: marks, totalMarks: assessment.totalMarks, passingMarks: assessment.passingMarks };
  });
  if (byAssessment.size) blockers.add("UNMATCHED_ASSESSMENT_ATTEMPT");
  records.sort((a,b) => a.weekNumber - b.weekNumber);
  return { records, scheduledAssessments: records.length, verifiedAssessments: records.filter(r => r.verified).length, passedAssessments: records.filter(r => r.passed).length, obtainedMarks, totalMarks, percentage: totalMarks ? Math.round(obtainedMarks / totalMarks * 10000) / 100 : null, maximumWeekNumber: plan.maximumWeekNumber, passedWeeks: [...passedWeeks].sort((a,b) => a-b), progressVerified: blockers.size === 0, blockers: [...blockers], completionPolicyVerified: false };
}
export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  try {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") fail("INVALID_ORIGIN", "Request origin rejected.", 403);
    if ([...request.nextUrl.searchParams.keys()].length) fail("INVALID_QUERY", "Query parameters are not supported.");
    const studentId = await authenticate(request);
    const connection = await database();
    const enrollment = await loadEnrollment(studentId);
    assertStudentTaskEnrollment(enrollment);
    const now = new Date();
    const [tasks, weeklyAssessments] = await Promise.all([calculateStudentTaskProgress(connection, enrollment), weeklyProgress(enrollment, now)]);
    const latest = await loadEnrollment(studentId);
    assertStudentTaskEnrollment(latest);
    if (JSON.stringify(enrollment) !== JSON.stringify(latest)) fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh your progress.", 409);
    const elapsedDays = Math.min(enrollment.durationDays, Math.max(0, Math.floor((now.getTime() - enrollment.internshipStartedAt.getTime()) / DAY_MS)));
    const durationCompleted = now >= enrollment.internshipEndsAt;
    return success(requestId, { ...enrollmentMetadata(enrollment), elapsedDays, currentDay: Math.min(enrollment.durationDays, elapsedDays + 1), remainingDays: Math.max(0, Math.ceil((enrollment.internshipEndsAt.getTime() - now.getTime()) / DAY_MS)), durationCompleted, tasks, weeklyAssessments, progress: { taskCompletionPercentage: tasks.taskCompletionPercentage, weeklyAssessmentPercentage: weeklyAssessments.percentage, progressVerified: tasks.progressVerified && weeklyAssessments.progressVerified, tasksCompleted: tasks.tasksCompleted, durationCompleted, completionEligible: false, certificateEligible: false, blockers: [...tasks.blockers, ...weeklyAssessments.blockers, "COMPLETION_POLICY_REQUIRES_MAIN_ADMIN_VERIFICATION"] }, automaticProgressSynchronization: false, automaticInternshipCompletion: false, automaticCertificateApproval: false, readOnly: true });
  } catch (error) {
    if (error instanceof RouteError || error instanceof StudentTaskModelError || error instanceof StudentSubmissionModelError) return failure(requestId, error.code, error.statusCode >= 500 ? "Progress service temporarily unavailable." : error.message, error.statusCode);
    console.error("[student/progress]", requestId, error instanceof Error ? error.name : "UnknownError");
    return failure(requestId, "PROGRESS_UNAVAILABLE", "Progress service temporarily unavailable.", 503);
  }
}
export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { ...headers(randomUUID()), Allow: "GET, OPTIONS" } });
}
