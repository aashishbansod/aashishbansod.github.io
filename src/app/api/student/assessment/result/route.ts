import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, getVerifiedStudentDashboardFromToken, verifyAccessToken } from "@/lib/auth";
import StudentModel, { hasStudentMainAdminApproval } from "@/models/Student";
import { getWeeklyAssessmentPlanConfig } from "@/models/WeeklyAssessment";
import { getWeeklyAssessmentAttempt, WeeklyAssessmentServiceError } from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const QUERY_TIMEOUT_MS = 15000;

const ATTEMPT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

class RequestError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number) {
    super(message);
  }
}

function headers(requestId: string) {
  return {
    "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Vary": "Cookie, Origin, Sec-Fetch-Site",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Request-Id": requestId,
    "Allow": "GET, HEAD, OPTIONS"
  };
}

function fail(code: string, message: string, status: number): never {
  throw new RequestError(code, message, status);
}

function dateValue(value: unknown): number | null {
  if (
    !(value instanceof Date) &&
    typeof value !== "string"
  ) {
    return null;
  }

  const timestamp =
    value instanceof Date
      ? value.getTime()
      : new Date(value).getTime();

  return Number.isFinite(timestamp)
    ? timestamp
    : null;
}

async function authenticate(request: NextRequest) {
  const cookies = request.cookies.getAll(
    STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  );

  if (
    cookies.length !== 1 ||
    !cookies[0].value
  ) {
    return fail(
      "UNAUTHORIZED",
      "Student dashboard login is required.",
      401,
    );
  }

  const token = cookies[0].value;
  const session = verifyAccessToken(token);
  if (!session || session.role !== "student" || session.sessionType !== "student-dashboard" || !OBJECT_ID.test(session.sub) || typeof session.sessionVersion !== "number" || !Number.isSafeInteger(session.sessionVersion) || session.sessionVersion < 0 || session.exp * 1000 <= Date.now()) {
    return fail("INVALID_SESSION", "Sign in again.", 401);
  }
  const user = await getVerifiedStudentDashboardFromToken(token);

  if (
    !user ||
    user.role !== "student" ||
    user.sessionType !== "student-dashboard" ||
    typeof user.id !== "string" ||
    !OBJECT_ID.test(user.id) ||
    user.id !== session.sub || user.identifier !== session.identifier || user.sessionVersion !== session.sessionVersion
  ) {
    return fail(
      "INVALID_SESSION",
      "Invalid student dashboard session.",
      401,
    );
  }

  await connectDB();

  const student = await StudentModel
    .findById(user.id)
    .select(
      [
        "_id",
        "studentId",
        "applicationId",
        "flowVersion",
        "applicantId",
        "emailVerified",
        "emailVerifiedAt",
        "isActive",
        "accountLocked",
        "lockedUntil",
        "applicationStatus",
        "adminApprovalStatus",
        "adminApprovedBy",
        "adminApprovedAt",
        "dashboardStudentId",
        "dashboardSessionVersion",
        "dashboardLoginEnabled",
        "dashboardStatus",
        "dashboardAccountLocked",
        "dashboardMustChangePassword",
        "dashboardCredentialsExpiresAt",
        "studentOpsApprovalStatus",
        "operationsSyncStatus",
        "internshipStatus",
        "internshipTrack",
        "internshipPlanCode",
        "internshipDurationDays",
        "internshipStartedAt",
        "internshipEndsAt",
        "paymentStatus",
        "resultStatus",
      ].join(" "),
    )
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .lean()
    .exec();

  if (!student) {
    return fail(
      "INVALID_SESSION",
      "Invalid student dashboard session.",
      401,
    );
  }

  if (
    student.dashboardStudentId !== user.identifier ||
    student.dashboardSessionVersion !== user.sessionVersion
  ) {
    fail(
      "SESSION_REVOKED",
      "Your dashboard session has expired. Sign in again.",
      401,
    );
  }

  if (!hasStudentMainAdminApproval(student)) {
    fail(
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Main Admin approval is required.",
      403,
    );
  }

  const now = Date.now();
  const lockedUntil = dateValue(student.lockedUntil);

  if (
    student.isActive !== true ||
    student.emailVerified !== true ||
    student.accountLocked === true ||
    student.dashboardAccountLocked === true ||
    (lockedUntil !== null && lockedUntil > now) ||
    student.dashboardLoginEnabled !== true ||
    student.dashboardStatus !== "active"
  ) {
    fail(
      "ACCESS_DENIED",
      "Your student dashboard access is unavailable.",
      403,
    );
  }

  if (student.dashboardMustChangePassword !== false) {
    fail(
      "PASSWORD_CHANGE_REQUIRED",
      "Change your initial dashboard password first.",
      403,
    );
  }

  if (
    student.applicationStatus !== "approved" ||
    student.adminApprovalStatus !== "approved" ||
    student.studentOpsApprovalStatus !== "approved" ||
    student.operationsSyncStatus !== "synced" ||
    student.internshipStatus !== "active" ||
    student.paymentStatus !== "paid" ||
    student.resultStatus !== "passed"
  ) {
    fail(
      "ENROLLMENT_ACCESS_REQUIRED",
      "Verified and approved internship enrollment is required.",
      403,
    );
  }

  const plan = getWeeklyAssessmentPlanConfig(
    student.internshipPlanCode,
  );

  const start = dateValue(student.internshipStartedAt);
  const end = dateValue(student.internshipEndsAt);

  const credentialExpiry = dateValue(
    student.dashboardCredentialsExpiresAt,
  );

  if (
    !plan ||
    start === null ||
    end === null ||
    start > now ||
    end <= now ||
    credentialExpiry !== end ||
    student.internshipDurationDays !== plan.durationDays ||
    end - start !== plan.durationDays * 86400000
  ) {
    fail(
      "INVALID_ENROLLMENT",
      "Your internship enrollment is invalid or has expired.",
      403,
    );
  }

  if (
    typeof student.internshipTrack !== "string" ||
    !student.internshipTrack.trim()
  ) {
    fail(
      "DOMAIN_NOT_ASSIGNED",
      "Your internship domain is not configured.",
      409,
    );
  }

  if (
    typeof student.studentId !== "string" ||
    !/^[A-Za-z0-9_.:-]{1,150}$/.test(student.studentId)
  ) {
    return fail(
      "INVALID_STUDENT",
      "Student identity is unavailable.",
      403,
    );
  }

  return {
    id: user.id,
    studentId: student.studentId,
    identifier: user.identifier,
    sessionVersion: user.sessionVersion,
    planCode: student.internshipPlanCode,
    domain: student.internshipTrack,
    enrollmentStart: start,
    enrollmentEnd: end,
  };
}

type StudentIdentity = Awaited<
  ReturnType<typeof authenticate>
>;

function verifyAuthorization(
  initial: StudentIdentity,
  current: StudentIdentity,
): void {
  if (
    current.id !== initial.id ||
    current.studentId !== initial.studentId ||
    current.identifier !== initial.identifier ||
    current.sessionVersion !== initial.sessionVersion ||
    current.planCode !== initial.planCode ||
    current.domain !== initial.domain ||
    current.enrollmentStart !== initial.enrollmentStart ||
    current.enrollmentEnd !== initial.enrollmentEnd
  ) {
    fail(
      "AUTHORIZATION_CHANGED",
      "Your enrollment or authorization changed. Sign in again.",
      403,
    );
  }
}

function parseRequest(request: NextRequest): string {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if ((site && site !== "same-origin" && site !== "none") || (origin && origin !== request.nextUrl.origin)) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
  const params = request.nextUrl.searchParams;
  for (const key of params.keys()) {
    if (!["attemptId", "scope"].includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", "Unsupported or duplicate query parameter.", 400);
  }
  const scope = params.get("scope");
  if (scope !== null && scope !== "weekly") fail("INVALID_SCOPE", "This endpoint supports weekly assessments only.", 400);
  const id = params.get("attemptId");
  if (!id || !ATTEMPT_ID.test(id)) return fail("INVALID_ATTEMPT_ID", "A valid attempt ID is required.", 400);
  return id.toLowerCase();
}

function number(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

function count(value: unknown, max: number): number | null {
  const n = number(value, max);
  return n !== null && Number.isInteger(n) ? n : null;
}

type Attempt = Awaited<ReturnType<typeof getWeeklyAssessmentAttempt>>;

function resultFor(attempt: Attempt) {
  const totalMarks = number(attempt.totalMarks, Number.MAX_SAFE_INTEGER);
  const obtainedMarks = number(attempt.obtainedMarks, totalMarks ?? 0);
  const percentage = number(attempt.percentage, 100);
  const validScore = totalMarks === 30 && obtainedMarks !== null && Number.isInteger(obtainedMarks) && percentage !== null && Math.abs(percentage - Math.round(obtainedMarks / 30 * 10000) / 100) < 0.000001;
  const questionCount = count(attempt.questionCount, 30);
  const correct = count(attempt.correctAnswers, 30);
  const incorrect = count(attempt.incorrectAnswers, 30);
  const unanswered = count(attempt.unansweredQuestions, 30);
  const answeredCount = count(attempt.answeredCount, 30);
  const accuracy = number(attempt.accuracy, 100);
  const breakdown = validScore && questionCount === 30 && correct !== null && incorrect !== null && unanswered !== null && correct + incorrect + unanswered === questionCount && answeredCount === correct + incorrect && obtainedMarks === correct && accuracy !== null && Math.abs(accuracy - (answeredCount ? Math.round(correct / answeredCount * 10000) / 100 : 0)) < 0.000001;
  const evaluated = breakdown && dateValue(attempt.submittedAt) !== null && dateValue(attempt.evaluatedAt) !== null && count(attempt.timeTakenSeconds, 900) !== null;
  return {
    attemptId: attempt.attemptId,
    assessmentId: attempt.assessmentId,
    status: attempt.status,
    resultStatus: evaluated ? "completed" : "pending-evaluation",
    completed: true,
    finalized: true,
    evaluated,
    autoSubmitted: attempt.status === "expired",
    questionCount: evaluated ? questionCount : null,
    answeredCount: evaluated ? answeredCount : null,
    correctAnswers: evaluated ? correct : null,
    incorrectAnswers: evaluated ? incorrect : null,
    wrongAnswers: evaluated ? incorrect : null,
    unansweredQuestions: evaluated ? unanswered : null,
    score: evaluated ? obtainedMarks : null,
    obtainedMarks: evaluated ? obtainedMarks : null,
    totalMarks: totalMarks === 30 ? totalMarks : null,
    percentage: evaluated ? percentage : null,
    accuracy: evaluated ? accuracy : null,
    timeTakenSeconds: count(attempt.timeTakenSeconds, 900),
    submittedAt: attempt.submittedAt,
    evaluatedAt: attempt.evaluatedAt,
    resultBreakdownAvailable: evaluated,
    evaluationMode: "score-only",
    passingCriteriaEnabled: false,
    negativeMarking: false,
    completionIndependentOfScore: true,
    scoreBasedProgressBlocking: false,
  };
}

function failure(requestId: string, code: string, message: string, status: number): NextResponse {
  return NextResponse.json({ success: false, code, message, error: { code, message }, requestId }, { status, headers: headers(requestId) });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    const attemptId = parseRequest(request);
    const student = await authenticate(request);
    const attempt = await getWeeklyAssessmentAttempt(student.studentId, attemptId);
    const current = await authenticate(request);
    verifyAuthorization(student, current);
    if (attempt.attemptId !== attemptId || attempt.planCode !== getWeeklyAssessmentPlanConfig(current.planCode)?.code) fail("ENROLLMENT_MISMATCH", "Assessment enrollment does not match.", 403);
    const finalized = attempt.status === "submitted" || attempt.status === "expired";
    if (!finalized && attempt.status !== "in-progress") fail("RESULT_UNAVAILABLE", "Assessment result is unavailable.", 409);
    const result = finalized ? resultFor(attempt) : null;
    return NextResponse.json({
      success: true,
      message: !finalized ? "Assessment is still in progress." : result?.evaluated ? "Assessment result loaded." : "Assessment result is pending verification.",
      data: {
        scope: "weekly",
        finalized,
        evaluated: result?.evaluated ?? false,
        attempt: {
          attemptId: attempt.attemptId,
          assessmentId: attempt.assessmentId,
          assessmentVersion: attempt.assessmentVersion,
          domainKey: attempt.domainKey,
          planCode: attempt.planCode,
          weekNumber: attempt.weekNumber,
          status: attempt.status,
          startedAt: attempt.startedAt,
          expiresAt: attempt.expiresAt,
          submittedAt: attempt.submittedAt,
          evaluatedAt: attempt.evaluatedAt,
          remainingSeconds: finalized ? 0 : attempt.remainingSeconds,
        },
        result,
        policy: { questionCount: 30, marksPerQuestion: 1, totalMarks: 30, durationMinutes: 15, durationSeconds: 900, maxAttempts: 1, assessmentDay: "Saturday", timezone: "Asia/Kolkata", scheduleMode: "enrollment", sharedAcrossPlans: true, evaluationMode: "score-only", passingCriteriaEnabled: false, negativeMarking: false, completionIndependentOfScore: true, scoreBasedProgressBlocking: false, automaticEvaluation: true, assessmentFrequency: "weekly" },
        serverTime: new Date().toISOString(),
      },
      requestId,
    }, { status: 200, headers: headers(requestId) });
  } catch (error) {
    if (error instanceof RequestError || error instanceof WeeklyAssessmentServiceError) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      return failure(requestId, status >= 500 ? "ASSESSMENT_SERVICE_ERROR" : error.code, status >= 500 ? "Assessment service temporarily unavailable." : error.message, status);
    }
    if (error instanceof Error && ["MongoServerSelectionError", "MongooseServerSelectionError", "MongoNetworkError", "MongoNetworkTimeoutError", "MongoOperationTimeoutError"].includes(error.name)) return failure(requestId, "DATABASE_UNAVAILABLE", "Assessment service temporarily unavailable.", 503);
    console.error("[WEEKLY_ASSESSMENT_RESULT]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return failure(requestId, "ASSESSMENT_SERVICE_ERROR", "Assessment service temporarily unavailable.", 500);
  }
}

export async function HEAD(request: NextRequest): Promise<NextResponse> {
  const response = await GET(request);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers(randomUUID()) });
}

function methodNotAllowed(): NextResponse {
  return failure(randomUUID(), "METHOD_NOT_ALLOWED", "Assessment results are read-only.", 405);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
