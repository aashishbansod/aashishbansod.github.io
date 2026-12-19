import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  requireStudentAdminPermissions,
  StudentAdminAuthError,
  assertStudentAdminRequestOrigin,
} from "@/lib/student-admin-auth";
import {
  getWeeklyAssessmentModel,
  getWeeklyAssessmentEligiblePlans,
  WEEKLY_ASSESSMENT_LIMITS,
  WEEKLY_ASSESSMENT_PLAN_CONFIG,
  normalizeWeeklyAssessmentPlanCode,
} from "@/models/WeeklyAssessment";
import {
  listWeeklyAssessmentResults,
  WeeklyAssessmentServiceError,
} from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const PERMISSIONS = [
  "internships",
  "manageInternshipAssessments",
] as const;

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;
const ALLOWED_PARAMETERS = new Set([
  "assessmentId",
  "page",
  "limit",
]);

const MAX_PAGE = 1000;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 25;
const QUERY_TIMEOUT_MS = 15000;

class RequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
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
    "X-Request-Id": requestId,
    Allow: "GET, HEAD, OPTIONS",
  };
}

function json(
  requestId: string,
  body: unknown,
  status = 200,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: headers(requestId),
  });
}

function failure(
  requestId: string,
  status: number,
  code: string,
  message: string,
): NextResponse {
  return json(
    requestId,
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
    status,
  );
}

function parseInteger(
  value: string | null,
  fallback: number,
  maximum: number,
): number {
  if (value === null) {
    return fallback;
  }

  if (!/^[1-9][0-9]{0,5}$/.test(value)) {
    throw new RequestError(
      "INVALID_PAGINATION",
      "Invalid pagination parameters.",
    );
  }

  const parsed = Number(value);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > maximum
  ) {
    throw new RequestError(
      "INVALID_PAGINATION",
      "Pagination exceeds the permitted range.",
    );
  }

  return parsed;
}

function parseRequest(request: NextRequest) {
  assertStudentAdminRequestOrigin(request);

  const params = request.nextUrl.searchParams;

  for (const key of params.keys()) {
    if (
      !ALLOWED_PARAMETERS.has(key) ||
      params.getAll(key).length !== 1
    ) {
      throw new RequestError(
        "INVALID_QUERY",
        "Unsupported or duplicate query parameter.",
      );
    }
  }

  const assessmentId = params.get("assessmentId");

  if (
    !assessmentId ||
    !OBJECT_ID_PATTERN.test(assessmentId)
  ) {
    throw new RequestError(
      "INVALID_ASSESSMENT_ID",
      "A valid weekly assessment ID is required.",
    );
  }

  return {
    assessmentId: assessmentId.toLowerCase(),
    page: parseInteger(
      params.get("page"),
      1,
      MAX_PAGE,
    ),
    limit: parseInteger(
      params.get("limit"),
      DEFAULT_LIMIT,
      MAX_LIMIT,
    ),
  };
}

function validNumber(
  value: unknown,
  maximum = Number.MAX_SAFE_INTEGER,
): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > maximum
  ) {
    return null;
  }

  return value;
}

function validCount(
  value: unknown,
  maximum: number,
): number | null {
  const parsed = validNumber(value, maximum);

  return parsed !== null &&
    Number.isSafeInteger(parsed)
    ? parsed
    : null;
}

function roundPercentage(value: number): number {
  return Math.round(value * 100) / 100;
}

async function authenticate(request: NextRequest) {
  const administrator =
    await requireStudentAdminPermissions(
      request,
      PERMISSIONS,
    );

  if (
    administrator.mainAdminApproved !== true ||
    administrator.effectivePermissions.internships !== true ||
    administrator.effectivePermissions.manageInternshipAssessments !== true
  ) {
    throw new RequestError(
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Main Admin authorization is required.",
      403,
    );
  }

  return administrator;
}

type Administrator = Awaited<
  ReturnType<typeof authenticate>
>;

function verifyAuthorization(
  initial: Administrator,
  current: Administrator,
): void {
  if (
    current.id !== initial.id ||
    current.sessionId !== initial.sessionId ||
    current.permissionsVersion !==
      initial.permissionsVersion ||
    current.sessionVersion !==
      initial.sessionVersion ||
    current.mainAdminApproved !== true
  ) {
    throw new RequestError(
      "AUTHORIZATION_CHANGED",
      "Authorization changed. Refresh and try again.",
      403,
    );
  }
}

type AssessmentResults = Awaited<
  ReturnType<typeof listWeeklyAssessmentResults>
>;

type AssessmentResultRow =
  AssessmentResults["records"][number];

function serializeResult(
  row: AssessmentResultRow,
  assessmentId: string,
) {
  const planCode = normalizeWeeklyAssessmentPlanCode(row.planCode);
  if (row.assessmentId !== assessmentId || !OBJECT_ID_PATTERN.test(String(row.studentId)) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.attemptId) || !["submitted", "expired"].includes(row.status)) {
    throw new RequestError("INVALID_RESULT_RECORD", "Stored assessment result requires verification.", 500);
  }
  const plan = planCode ? WEEKLY_ASSESSMENT_PLAN_CONFIG[planCode] : null;
  const questionCount = validCount(row.questionCount, 10000);

  const maximumQuestions = questionCount ?? 10000;

  const correctAnswers = validCount(
    row.correctAnswers,
    maximumQuestions,
  );

  const incorrectAnswers = validCount(
    row.incorrectAnswers,
    maximumQuestions,
  );

  const unansweredQuestions = validCount(
    row.unansweredQuestions,
    maximumQuestions,
  );

  const answeredCount = validCount(
    row.answeredCount,
    maximumQuestions,
  );

  const totalMarks = validNumber(row.totalMarks);

  const obtainedMarks = validNumber(
    row.obtainedMarks,
    totalMarks ?? Number.MAX_SAFE_INTEGER,
  );

  const percentage = validNumber(
    row.percentage,
    100,
  );

  const hasCompleteBreakdown =
    questionCount !== null &&
    correctAnswers !== null &&
    incorrectAnswers !== null &&
    unansweredQuestions !== null &&
    correctAnswers +
      incorrectAnswers +
      unansweredQuestions ===
      questionCount &&
    (
      answeredCount === null ||
      answeredCount ===
        correctAnswers + incorrectAnswers
    );

  const accuracy = hasCompleteBreakdown
    ? validNumber(row.accuracy, 100)
    : null;

  const finalized =
    row.status === "submitted" ||
    row.status === "expired";

  const evaluated =
    finalized &&
    obtainedMarks !== null &&
    totalMarks !== null &&
    totalMarks > 0 &&
    percentage !== null &&
    Math.abs(percentage - roundPercentage(obtainedMarks / totalMarks * 100)) <= 0.011 &&
    hasCompleteBreakdown;

  return {
    id: row.attemptId,
    attemptId: row.attemptId,
    studentId: String(row.studentId),
    assessmentId,
    assessmentVersion: row.assessmentVersion,
    domainKey: row.domainKey,
    planCode: row.planCode,
    plan: plan ? { ...plan, currency: "INR" } : null,
    planWeekValid: plan !== null && Number.isSafeInteger(row.weekNumber) && row.weekNumber >= 1 && row.weekNumber <= plan.maximumWeekNumber,
    weekNumber: row.weekNumber,
    status: row.status,
    resultStatus: evaluated
      ? "completed"
      : "pending-evaluation",
    isCompleted: finalized,
    isEvaluated: evaluated,
    autoSubmitted: row.status === "expired",
    evaluationMode: "score-only",
    passingCriteriaEnabled: false,
    negativeMarking: false,
    questionCount,
    answeredCount,
    correctAnswers: evaluated && hasCompleteBreakdown
      ? correctAnswers
      : null,
    incorrectAnswers: evaluated && hasCompleteBreakdown
      ? incorrectAnswers
      : null,
    unansweredQuestions: evaluated && hasCompleteBreakdown
      ? unansweredQuestions
      : null,
    wrongAnswers: evaluated && hasCompleteBreakdown
      ? incorrectAnswers
      : null,
    obtainedMarks: evaluated ? obtainedMarks : null,
    totalMarks,
    percentage: evaluated ? percentage : null,
    accuracy: evaluated ? accuracy : null,
    timeTakenSeconds: validCount(
      row.timeTakenSeconds,
      Number.MAX_SAFE_INTEGER,
    ),
    resultBreakdownAvailable: evaluated && hasCompleteBreakdown,
    internshipStartedAt: row.internshipStartedAt,
    internshipEndsAt: row.internshipEndsAt,
    assessmentStartAt: row.assessmentStartAt,
    assessmentDueAt: row.assessmentDueAt,
    startedAt: row.startedAt,
    expiresAt: row.expiresAt,
    submittedAt: row.submittedAt,
    evaluatedAt: row.evaluatedAt,
    tabSwitches: validCount(
      row.tabSwitches,
      Number.MAX_SAFE_INTEGER,
    ),
    fullscreenExits: validCount(
      row.fullscreenExits,
      Number.MAX_SAFE_INTEGER,
    ),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type SerializedResult = ReturnType<
  typeof serializeResult
>;

function calculatePageStatistics(
  records: SerializedResult[],
) {
  let completed = 0;
  let evaluated = 0;
  let submitted = 0;
  let expired = 0;
  let correctAnswers = 0;
  let incorrectAnswers = 0;
  let unansweredQuestions = 0;
  let obtainedMarks = 0;
  let totalMarks = 0;
  let percentageSum = 0;
  let accuracySum = 0;
  let accuracyCount = 0;
  let breakdownCount = 0;
  let timeTakenSum = 0;
  let timeTakenCount = 0;

  for (const record of records) {
    if (record.isCompleted) {
      completed += 1;
    }

    if (record.status === "submitted") {
      submitted += 1;
    }

    if (record.status === "expired") {
      expired += 1;
    }

    if (record.isEvaluated) {
      evaluated += 1;
      obtainedMarks += record.obtainedMarks ?? 0;
      totalMarks += record.totalMarks ?? 0;
      percentageSum += record.percentage ?? 0;
    }

    if (record.isEvaluated && record.resultBreakdownAvailable) {
      breakdownCount += 1;
      correctAnswers += record.correctAnswers ?? 0;
      incorrectAnswers += record.incorrectAnswers ?? 0;
      unansweredQuestions +=
        record.unansweredQuestions ?? 0;
    }

    if (
      record.isEvaluated &&
      record.accuracy !== null
    ) {
      accuracySum += record.accuracy;
      accuracyCount += 1;
    }

    if (
      record.isCompleted &&
      record.timeTakenSeconds !== null
    ) {
      timeTakenSum += record.timeTakenSeconds;
      timeTakenCount += 1;
    }
  }

  return {
    scope: "current-page",
    totalRecords: records.length,
    completedAttempts: completed,
    evaluatedAttempts: evaluated,
    pendingEvaluation: completed - evaluated,
    submittedAttempts: submitted,
    expiredAttempts: expired,
    autoSubmittedAttempts: expired,
    resultBreakdownCount: breakdownCount,
    missingBreakdownCount:
      records.length - breakdownCount,
    correctAnswers,
    incorrectAnswers,
    unansweredQuestions,
    obtainedMarks,
    totalMarks,
    averagePercentage:
      evaluated > 0
        ? roundPercentage(
            percentageSum / evaluated,
          )
        : null,
    averageAccuracy:
      accuracyCount > 0
        ? roundPercentage(
            accuracySum / accuracyCount,
          )
        : null,
    averageTimeTakenSeconds:
      timeTakenCount > 0
        ? Math.round(
            timeTakenSum / timeTakenCount,
          )
        : null,
    passingCriteriaEnabled: false,
  };
}

function handleError(
  error: unknown,
  requestId: string,
): NextResponse {
  if (
    error instanceof StudentAdminAuthError ||
    error instanceof RequestError ||
    error instanceof WeeklyAssessmentServiceError
  ) {
    const rawStatus =
      error instanceof StudentAdminAuthError
        ? error.statusCode
        : error.status;

    const status =
      Number.isInteger(rawStatus) &&
      rawStatus >= 400 &&
      rawStatus <= 599
        ? rawStatus
        : 500;

    return failure(
      requestId,
      status,
      status >= 500
        ? "SERVICE_UNAVAILABLE"
        : error.code,
      status >= 500
        ? "Assessment results are temporarily unavailable."
        : error.message,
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
      503,
      "DATABASE_UNAVAILABLE",
      "Assessment results are temporarily unavailable.",
    );
  }

  console.error(
    "[STUDENT_ADMIN_WEEKLY_RESULTS]",
    {
      requestId,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
    },
  );

  return failure(
    requestId,
    500,
    "RESULTS_SERVICE_ERROR",
    "Unable to load assessment results.",
  );
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    assertStudentAdminRequestOrigin(request);
    const viewer = await authenticate(request);

    const {
      assessmentId,
      page,
      limit,
    } = parseRequest(request);

    const model = await getWeeklyAssessmentModel();

    const assessment = await model
      .findById(assessmentId)
      .select(
        [
          "assessmentType",
          "assessmentCode",
          "title",
          "domain",
          "domainKey",
          "weekNumber",
          "eligiblePlanCodes",
          "status",
          "scheduleMode",
          "schemaVersion",
          "totalMarks",
        ].join(" "),
      )
      .maxTimeMS(QUERY_TIMEOUT_MS)
      .lean()
      .exec();

    if (!assessment) {
      throw new RequestError(
        "ASSESSMENT_NOT_FOUND",
        "Weekly assessment not found.",
        404,
      );
    }

    if (assessment.assessmentType !== "mcq") {
      throw new RequestError("UNSUPPORTED_ASSESSMENT_TYPE", "Only weekly MCQ results are supported.", 409);
    }
    const result =
      await listWeeklyAssessmentResults(
        request,
        assessmentId,
        page,
        limit,
      );

    const current = await authenticate(request);

    verifyAuthorization(viewer, current);

    if (!Array.isArray(result.records) || result.records.length > limit || result.page !== page || result.limit !== limit || !Number.isSafeInteger(result.total) || result.total < 0 || result.totalPages !== Math.ceil(result.total / limit)) {
      throw new RequestError("INVALID_RESULTS_RESPONSE", "Results could not be verified.", 503);
    }
    const records = result.records.map(
      (row) => serializeResult(row, assessmentId),
    );

    const isReusableAssessment =
      assessment.scheduleMode === "enrollment";

    const eligiblePlanCodes =
      isReusableAssessment
        ? getWeeklyAssessmentEligiblePlans(
            assessment.weekNumber as number,
          )
        : assessment.eligiblePlanCodes;

    const pagination = {
      page,
      limit,
      total: result.total,
      totalPages: result.totalPages,
      hasNextPage: page < result.totalPages,
      hasPreviousPage:
        page > 1 && result.totalPages > 0,
    };

    const pageStatistics =
      calculatePageStatistics(records);

    const generatedAt =
      new Date().toISOString();

    return json(requestId, {
      success: true,
      message:
        "Weekly assessment results loaded successfully.",
      data: {
        scope: "weekly",
        assessment: {
          id: assessmentId,
          assessmentCode:
            assessment.assessmentCode,
          title: assessment.title,
          domain: assessment.domain,
          domainKey: assessment.domainKey,
          weekNumber: assessment.weekNumber,
          eligiblePlanCodes,
          status: assessment.status,
          scheduleMode:
            assessment.scheduleMode ?? "fixed",
          schemaVersion:
            assessment.schemaVersion ?? 2,
          reusable: isReusableAssessment,
          sharedAcrossPlans:
            isReusableAssessment,
          legacy: !isReusableAssessment,
          totalMarks: assessment.totalMarks,
          evaluationMode: "score-only",
          passingCriteriaEnabled: false,
          assessmentDay: "Saturday",
          assessmentFrequency: "weekly",
          timezone:
            WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
        },
        plans: Object.values(WEEKLY_ASSESSMENT_PLAN_CONFIG).map(plan => ({ ...plan, currency: "INR" })),
        assessmentPolicy: {
          appliesTo: "enrollment-based-mcq",
          questionCount:
            WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
          optionsPerQuestion:
            WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION,
          durationMinutes:
            WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
          durationSeconds:
            WEEKLY_ASSESSMENT_LIMITS.DURATION_SECONDS,
          maxAttempts: 1,
          assessmentDay: "Saturday",
          timezone:
            WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
          evaluationMode: "score-only",
          passingCriteriaEnabled: false,
          negativeMarking: false,
          completionIndependentOfScore: true,
          scoreBasedProgressBlocking: false,
          automaticEvaluation: true,
          resultBreakdown: true,
        },
        records,
        results: records,
        ...pagination,
        pagination,
        statistics: {
          totalFinalizedAttempts: result.total,
          currentPage: pageStatistics,
        },
        pageStatistics,
        readOnly: true,
        permissions: {
          mainAdminApproved: true,
          viewResults: true,
          modifyResults: false,
          deleteResults: false,
          overrideMarks: false,
        },
        generatedAt,
        serverTime: generatedAt,
      },
      requestId,
    });
  } catch (error) {
    return handleError(error, requestId);
  }
}

export async function HEAD(
  request: NextRequest,
): Promise<NextResponse> {
  const response = await GET(request);

  return new NextResponse(null, {
    status: response.status,
    headers: response.headers,
  });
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
    405,
    "METHOD_NOT_ALLOWED",
    "Weekly assessment results are read-only.",
  );
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;