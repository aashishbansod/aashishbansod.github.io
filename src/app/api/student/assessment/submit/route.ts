import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import {
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  getVerifiedStudentDashboardFromToken,
  verifyAccessToken,
} from "@/lib/auth";
import StudentModel, {
  hasStudentMainAdminApproval,
} from "@/models/Student";
import { getWeeklyAssessmentPlanConfig } from "@/models/WeeklyAssessment";
import {
  submitWeeklyAssessment,
  WeeklyAssessmentServiceError,
} from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 16384;
const MAX_QUESTIONS = 30;
const QUERY_TIMEOUT_MS = 15000;

const ATTEMPT_ID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const QUESTION_ID =
  /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;

const OBJECT_ID = /^[a-f0-9]{24}$/i;

type Answer = {
  questionId: string;
  selectedOptionIndex: number | null;
};

type Submission = {
  attemptId: string;
  answers: Answer[];
};

class RequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "RequestError";
  }
}

function headers(requestId: string): Record<string, string> {
  return {
    "Cache-Control":
      "private, no-store, no-cache, max-age=0, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=()",
    "X-Request-Id": requestId,
    Allow: "POST, OPTIONS",
  };
}

function fail(
  code: string,
  message: string,
  status: number,
): never {
  throw new RequestError(code, message, status);
}

function failure(
  requestId: string,
  code: string,
  message: string,
  status: number,
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      code,
      message,
      error: {
        code,
        message,
      },
      requestId,
    },
    {
      status,
      headers: headers(requestId),
    },
  );
}

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function verifyOrigin(request: NextRequest): void {
  const allowed = new Set<string>([
    "https://cncareers.me",
    "https://www.cncareers.me",
  ]);

  for (const value of [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ]) {
    if (!value) continue;

    try {
      const url = new URL(value);

      if (
        url.protocol === "https:" ||
        (
          process.env.NODE_ENV !== "production" &&
          url.protocol === "http:"
        )
      ) {
        allowed.add(url.origin);
      }
    } catch {
      continue;
    }
  }

  if (
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(
      request.nextUrl.hostname,
    )
  ) {
    allowed.add(request.nextUrl.origin);
  }

  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");

  if (
    !origin ||
    !allowed.has(origin) ||
    (site !== null && site !== "same-origin")
  ) {
    fail(
      "INVALID_ORIGIN",
      "Request origin rejected.",
      403,
    );
  }

  const referer = request.headers.get("referer");

  if (referer) {
    let refererOrigin: string;

    try {
      refererOrigin = new URL(referer).origin;
    } catch {
      return fail(
        "INVALID_ORIGIN",
        "Request origin rejected.",
        403,
      );
    }

    if (refererOrigin !== origin) {
      fail(
        "INVALID_ORIGIN",
        "Request origin rejected.",
        403,
      );
    }
  }

  if (
    [...request.nextUrl.searchParams.keys()].length > 0
  ) {
    fail(
      "INVALID_QUERY",
      "Unsupported query parameters.",
      400,
    );
  }
}

async function readSubmission(
  request: NextRequest,
): Promise<Submission> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();

  if (contentType !== "application/json") {
    fail(
      "UNSUPPORTED_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415,
    );
  }

  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") fail("UNSUPPORTED_ENCODING", "Unsupported content encoding.", 415);
  const length = request.headers.get("content-length");

  if (length !== null) {
    if (
      !/^\d+$/.test(length) ||
      !Number.isSafeInteger(Number(length))
    ) {
      fail(
        "INVALID_CONTENT_LENGTH",
        "Invalid content length.",
        400,
      );
    }

    if (Number(length) > MAX_BODY_BYTES) {
      fail(
        "REQUEST_TOO_LARGE",
        "Request body is too large.",
        413,
      );
    }
  }

  const reader = request.body?.getReader();

  if (!reader) {
    return fail(
      "INVALID_BODY",
      "Request body is required.",
      400,
    );
  }

  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });

  let raw = "";
  let bytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      bytes += value.byteLength;

      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);

        fail(
          "REQUEST_TOO_LARGE",
          "Request body is too large.",
          413,
        );
      }

      raw += decoder.decode(value, {
        stream: true,
      });
    }

    raw += decoder.decode();
    if (length !== null && bytes !== Number(length)) fail("INVALID_CONTENT_LENGTH", "Content length mismatch.", 400);
  } catch (error) {
    if (error instanceof RequestError) {
      throw error;
    }

    return fail(
      "INVALID_BODY",
      "Request body could not be read.",
      400,
    );
  } finally {
    reader.releaseLock();
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail(
      "INVALID_JSON",
      "Invalid JSON body.",
      400,
    );
  }

  if (!isRecord(parsed)) {
    return fail(
      "INVALID_BODY",
      "Expected a JSON object.",
      400,
    );
  }

  const allowedFields = new Set([
    "attemptId",
    "scope",
    "answers",
  ]);

  if (
    Object.keys(parsed).some(
      key => !allowedFields.has(key),
    )
  ) {
    fail(
      "INVALID_FIELDS",
      "Unsupported submission fields.",
      400,
    );
  }

  if (
    parsed.scope !== undefined &&
    parsed.scope !== "weekly"
  ) {
    fail(
      "INVALID_SCOPE",
      "This endpoint supports weekly assessments only.",
      400,
    );
  }

  if (
    typeof parsed.attemptId !== "string" ||
    !ATTEMPT_ID.test(parsed.attemptId)
  ) {
    return fail(
      "INVALID_ATTEMPT_ID",
      "A valid attempt ID is required.",
      400,
    );
  }

  const submittedAnswers =
    parsed.answers === undefined
      ? []
      : parsed.answers;

  if (
    !Array.isArray(submittedAnswers) ||
    submittedAnswers.length > MAX_QUESTIONS
  ) {
    return fail(
      "INVALID_ANSWERS",
      "Provide at most 30 answers.",
      400,
    );
  }

  const seen = new Set<string>();
  const answers: Answer[] = [];

  for (const value of submittedAnswers) {
    if (!isRecord(value)) {
      return fail(
        "INVALID_ANSWER",
        "Invalid answer entry.",
        400,
      );
    }

    if (
      Object.keys(value).some(
        key =>
          key !== "questionId" &&
          key !== "selectedOptionIndex",
      )
    ) {
      fail(
        "INVALID_FIELDS",
        "Unsupported answer fields.",
        400,
      );
    }

    const {
      questionId,
      selectedOptionIndex,
    } = value;

    if (
      typeof questionId !== "string" ||
      !QUESTION_ID.test(questionId) ||
      seen.has(questionId)
    ) {
      return fail(
        "INVALID_QUESTION",
        "Invalid or duplicate question ID.",
        400,
      );
    }

    if (
      selectedOptionIndex !== null &&
      (
        typeof selectedOptionIndex !== "number" ||
        !Number.isInteger(selectedOptionIndex) ||
        selectedOptionIndex < 0 ||
        selectedOptionIndex > 3
      )
    ) {
      return fail(
        "INVALID_OPTION",
        "Select an option from 0 to 3 or null.",
        400,
      );
    }

    seen.add(questionId);

    answers.push({
      questionId,
      selectedOptionIndex,
    });
  }

  return {
    attemptId: parsed.attemptId.toLowerCase(),
    answers,
  };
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

function validNumber(
  value: unknown,
  maximum = Number.MAX_SAFE_INTEGER,
): number | null {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= maximum
  )
    ? value
    : null;
}

function validCount(
  value: unknown,
  maximum = MAX_QUESTIONS,
): number | null {
  const number = validNumber(value, maximum);

  return number !== null &&
    Number.isSafeInteger(number)
    ? number
    : null;
}

type FinalizedAttempt = Awaited<
  ReturnType<typeof submitWeeklyAssessment>
>;

function serializeResult(attempt: FinalizedAttempt) {
  if (
    attempt.status !== "submitted" &&
    attempt.status !== "expired"
  ) {
    return fail(
      "SUBMISSION_CONFLICT",
      "Assessment is not finalized. Refresh and retry.",
      409,
    );
  }

  const totalMarks = validNumber(
    attempt.totalMarks,
  );

  const obtainedMarks = validNumber(
    attempt.obtainedMarks,
    totalMarks ?? 0,
  );

  const percentage = validNumber(
    attempt.percentage,
    100,
  );

  if (
    totalMarks === null ||
    totalMarks !== MAX_QUESTIONS ||
    obtainedMarks === null ||
    percentage === null ||
    !Number.isInteger(obtainedMarks) ||
    Math.abs(percentage - obtainedMarks * 100 / totalMarks) > 0.011
  ) {
    return fail(
      "RESULT_VERIFICATION_REQUIRED",
      "Your submission is recorded, but the result requires verification.",
      409,
    );
  }

  const questionCount = validCount(
    attempt.questionCount,
  );

  const correctAnswers = validCount(
    attempt.correctAnswers,
  );

  const incorrectAnswers = validCount(
    attempt.incorrectAnswers,
  );

  const unansweredQuestions = validCount(
    attempt.unansweredQuestions,
  );

  const answeredCount = validCount(
    attempt.answeredCount,
  );

  const hasBreakdown =
    questionCount === MAX_QUESTIONS &&
    correctAnswers !== null &&
    incorrectAnswers !== null &&
    unansweredQuestions !== null &&
    correctAnswers +
      incorrectAnswers +
      unansweredQuestions === questionCount &&
    answeredCount ===
      correctAnswers + incorrectAnswers;

  if (!hasBreakdown || correctAnswers !== obtainedMarks) {
    return fail("RESULT_VERIFICATION_REQUIRED", "Your submission is recorded, but the result requires verification.", 409);
  }
  const accuracy = validNumber(attempt.accuracy, 100);
  const expectedAccuracy = answeredCount ? correctAnswers * 100 / answeredCount : 0;
  if (accuracy === null || Math.abs(accuracy - expectedAccuracy) > 0.011) {
    return fail("RESULT_VERIFICATION_REQUIRED", "Your submission is recorded, but the result requires verification.", 409);
  }

  return {
    attemptId: attempt.attemptId,
    assessmentId: attempt.assessmentId,
    status: attempt.status,
    resultStatus: "completed",
    completed: true,
    finalized: true,
    evaluated: true,
    autoSubmitted: attempt.status === "expired",
    questionCount,
    answeredCount,
    correctAnswers: hasBreakdown
      ? correctAnswers
      : null,
    incorrectAnswers: hasBreakdown
      ? incorrectAnswers
      : null,
    wrongAnswers: hasBreakdown
      ? incorrectAnswers
      : null,
    unansweredQuestions: hasBreakdown
      ? unansweredQuestions
      : null,
    score: obtainedMarks,
    obtainedMarks,
    totalMarks,
    percentage,
    accuracy,
    timeTakenSeconds: validCount(
      attempt.timeTakenSeconds,
      Number.MAX_SAFE_INTEGER,
    ),
    submittedAt: attempt.submittedAt,
    evaluatedAt: attempt.evaluatedAt,
    resultBreakdownAvailable: hasBreakdown,
    evaluationMode: "score-only",
    passingCriteriaEnabled: false,
    negativeMarking: false,
    completionIndependentOfScore: true,
    scoreBasedProgressBlocking: false,
  };
}

function handleError(
  error: unknown,
  requestId: string,
): NextResponse {
  if (
    error instanceof RequestError ||
    error instanceof WeeklyAssessmentServiceError
  ) {
    const status =
      Number.isInteger(error.status) &&
      error.status >= 400 &&
      error.status <= 599
        ? error.status
        : 500;

    return failure(
      requestId,
      status >= 500
        ? "ASSESSMENT_SERVICE_ERROR"
        : error.code,
      status >= 500
        ? "Assessment service temporarily unavailable."
        : error.message,
      status,
    );
  }

  if (
    error instanceof Error &&
    [
      "MongoServerSelectionError",
      "MongooseServerSelectionError",
      "MongoNetworkError",
      "MongoNetworkTimeoutError",
      "MongoOperationTimeoutError",
    ].includes(error.name)
  ) {
    return failure(
      requestId,
      "DATABASE_UNAVAILABLE",
      "Assessment service temporarily unavailable.",
      503,
    );
  }

  if (
    error instanceof Error &&
    error.name === "VersionError"
  ) {
    return failure(
      requestId,
      "SUBMISSION_CONFLICT",
      "Your assessment changed during submission. Refresh and retry.",
      409,
    );
  }

  console.error("[WEEKLY_ASSESSMENT_SUBMIT]", {
    requestId,
    name:
      error instanceof Error
        ? error.name
        : "UnknownError",
  });

  return failure(
    requestId,
    "ASSESSMENT_SERVICE_ERROR",
    "Assessment service temporarily unavailable.",
    500,
  );
}

export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    verifyOrigin(request);

    const {
      attemptId,
      answers,
    } = await readSubmission(request);
    const student = await authenticate(request);

    const attempt = await submitWeeklyAssessment(
      student.studentId,
      attemptId,
      answers,
    );

    const current = await authenticate(request);

    verifyAuthorization(student, current);

    if (attempt.attemptId !== attemptId || attempt.planCode !== getWeeklyAssessmentPlanConfig(student.planCode)?.code) fail("RESULT_VERIFICATION_REQUIRED", "Your submission requires verification.", 409);
    const result = serializeResult(attempt);
    const serverTime = new Date().toISOString();

    return NextResponse.json(
      {
        success: true,
        message:
          attempt.status === "expired"
            ? "Assessment time expired. Previously saved answers were evaluated."
            : "Assessment submitted and evaluated successfully.",
        data: {
          scope: "weekly",
          finalized: true,
          completed: true,
          evaluated: true,
          attempt,
          result,
          policy: {
            questionCount: MAX_QUESTIONS,
            marksPerQuestion: 1,
            totalMarks: MAX_QUESTIONS,
            durationMinutes: 15,
            durationSeconds: 900,
            maxAttempts: 1,
            assessmentDay: "Saturday",
            assessmentFrequency: "weekly",
            timezone: "Asia/Kolkata",
            scheduleMode: "enrollment",
            sharedAcrossPlans: true,
            evaluationMode: "score-only",
            passingCriteriaEnabled: false,
            negativeMarking: false,
            automaticEvaluation: true,
            completionIndependentOfScore: true,
            scoreBasedProgressBlocking: false,
            unansweredQuestionsAllowed: true,
          },
          progress: {
            assessmentCompleted: true,
            completionPercentage: 100,
            scope: "current-assessment",
            scorePercentage: result.percentage,
            accuracy: result.accuracy,
            scoreBasedProgressBlocking: false,
          },
          resultEndpoint:
            `/api/student/assessment/result?scope=weekly&attemptId=${encodeURIComponent(attemptId)}`,
          serverTime,
        },
        requestId,
      },
      {
        status: 200,
        headers: headers(requestId),
      },
    );
  } catch (error) {
    return handleError(error, requestId);
  }
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 204,
    headers: headers(randomUUID()),
  });
}

function methodNotAllowed(): NextResponse {
  return failure(
    randomUUID(),
    "METHOD_NOT_ALLOWED",
    "Only POST requests can submit weekly assessments.",
    405,
  );
}

export const GET = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;