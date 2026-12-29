import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import {
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  getVerifiedStudentDashboardFromToken,
  verifyAccessToken,
} from "@/lib/auth";
import { getWeeklyAssessmentPlanConfig, getWeeklyAssessmentModel } from "@/models/WeeklyAssessment";
import StudentModel, {
  hasStudentMainAdminApproval,
} from "@/models/Student";
import {
  startWeeklyAssessment,
  WeeklyAssessmentServiceError,
} from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 4096;
const OBJECT_ID = /^[a-f0-9]{24}$/i;
const QUERY_TIMEOUT_MS = 15000;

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
      error: { code, message },
      requestId,
    },
    {
      status,
      headers: headers(requestId),
    },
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

async function readAssessmentId(
  request: NextRequest,
): Promise<string> {
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") fail("UNSUPPORTED_ENCODING", "Unsupported request encoding.", 415);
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

  if (length !== null && Number(length) !== bytes) fail("INVALID_CONTENT_LENGTH", "Request length mismatch.", 400);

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

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    return fail(
      "INVALID_BODY",
      "Expected a JSON object.",
      400,
    );
  }

  const body = parsed as Record<string, unknown>;

  if (
    Object.keys(body).some(
      key => key !== "assessmentId" && key !== "scope",
    )
  ) {
    fail(
      "INVALID_FIELDS",
      "Unsupported request fields.",
      400,
    );
  }

  if (
    body.scope !== undefined &&
    body.scope !== "weekly"
  ) {
    fail(
      "INVALID_SCOPE",
      "This endpoint supports weekly assessments only.",
      400,
    );
  }

  if (
    typeof body.assessmentId !== "string" ||
    !OBJECT_ID.test(body.assessmentId)
  ) {
    return fail(
      "INVALID_ASSESSMENT_ID",
      "A valid assessment ID is required.",
      400,
    );
  }

  return body.assessmentId.toLowerCase();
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

  const session = verifyAccessToken(cookies[0].value);
  if (!session || session.role !== "student" || session.sessionType !== "student-dashboard" || typeof session.sessionVersion !== "number" || !Number.isSafeInteger(session.sessionVersion) || session.sessionVersion < 0 || session.exp * 1000 <= Date.now()) fail("INVALID_SESSION", "Invalid student dashboard session.", 401);

  const user =
    await getVerifiedStudentDashboardFromToken(
      cookies[0].value,
    );

  if (
    !user ||
    user.role !== "student" ||
    user.sessionType !== "student-dashboard" ||
    typeof user.id !== "string" ||
    !OBJECT_ID.test(user.id)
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

  const start = dateValue(student.internshipStartedAt);
  const end = dateValue(student.internshipEndsAt);
  const credentialExpiry = dateValue(
    student.dashboardCredentialsExpiresAt,
  );

  const durationDays = student.internshipDurationDays;
  const plan = getWeeklyAssessmentPlanConfig(student.internshipPlanCode);

  if (
    typeof durationDays !== "number" ||
    !plan || plan.durationDays !== durationDays ||
    start === null ||
    end === null ||
    start > now ||
    end <= now ||
    end - start !== durationDays * 86400000 ||
    credentialExpiry !== end
  ) {
    fail(
      "INVALID_ENROLLMENT",
      "Your internship enrollment is invalid or has expired.",
      403,
    );
  }

  if (
    typeof student.internshipTrack !== "string" ||
    !student.internshipTrack.trim() ||
    typeof student.internshipPlanCode !== "string" ||
    !student.internshipPlanCode.trim()
  ) {
    fail(
      "ENROLLMENT_CONFIGURATION_REQUIRED",
      "Your internship domain or plan is not configured.",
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
    sessionVersion: user.sessionVersion,
    identifier: user.identifier,
    sessionId: session.jti,
    planCode: plan.code,
    start,
    end,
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

  console.error("[WEEKLY_ASSESSMENT_START]", {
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

    const assessmentId = await readAssessmentId(request);
    const student = await authenticate(request);

    const attempt = await startWeeklyAssessment(
      student.studentId,
      assessmentId,
    );

    const current = await authenticate(request);

    if (
      current.id !== student.id ||
      current.studentId !== student.studentId ||
      current.identifier !== student.identifier ||
      current.sessionVersion !== student.sessionVersion ||
      current.sessionId !== student.sessionId ||
      current.planCode !== student.planCode ||
      current.start !== student.start || current.end !== student.end
    ) {
      fail(
        "AUTHORIZATION_CHANGED",
        "Your authorization changed. Sign in again.",
        403,
      );
    }

    if (attempt.assessmentId !== assessmentId || attempt.planCode !== student.planCode || !["in-progress", "submitted", "expired"].includes(attempt.status)) fail("INVALID_ATTEMPT", "Assessment attempt could not be verified.", 409);
    const active = attempt.status === "in-progress";
    if (active && attempt.canContinue) {
      const model = await getWeeklyAssessmentModel();
      if (!await model.exists({ _id: assessmentId, version: attempt.assessmentVersion, status: "published", isLocked: false, scheduleMode: "enrollment", domainKey: attempt.domainKey, eligiblePlanCodes: student.planCode }).maxTimeMS(QUERY_TIMEOUT_MS).exec()) fail("ASSESSMENT_CHANGED", "Assessment is no longer available.", 409);
      if (Date.parse(attempt.expiresAt) <= Date.now()) fail("ATTEMPT_EXPIRED", "Attempt time has elapsed. Refresh the official attempt.", 409);
    }

    const result = active
      ? null
      : {
          status: attempt.status,
          resultStatus: attempt.resultStatus,
          score: attempt.obtainedMarks,
          obtainedMarks: attempt.obtainedMarks,
          totalMarks: attempt.totalMarks,
          percentage: attempt.percentage,
          questionCount: attempt.questionCount,
          answeredCount: attempt.answeredCount,
          correctAnswers: attempt.correctAnswers,
          incorrectAnswers: attempt.incorrectAnswers,
          wrongAnswers: attempt.incorrectAnswers,
          unansweredQuestions: attempt.unansweredQuestions,
          accuracy: attempt.accuracy,
          timeTakenSeconds: attempt.timeTakenSeconds,
          submittedAt: attempt.submittedAt,
          evaluatedAt: attempt.evaluatedAt,
          evaluationMode: "score-only",
          passingCriteriaEnabled: false,
          completionIndependentOfScore: true,
        };

    return NextResponse.json(
      {
        success: true,
        message: active
          ? "Weekly assessment attempt is ready."
          : "Existing weekly assessment result loaded.",
        data: {
          scope: "weekly",
          attempt,
          result,
          policy: {
            questionCount: 30,
            marksPerQuestion: 1,
            totalMarks: 30,
            durationMinutes: 15,
            durationSeconds: 900,
            maxAttempts: 1,
            assessmentDay: "Saturday",
            timezone: "Asia/Kolkata",
            scheduleMode: "enrollment",
            evaluationMode: "score-only",
            passingCriteriaEnabled: false,
            negativeMarking: false,
            automaticEvaluation: true,
            completionIndependentOfScore: true,
            scoreBasedProgressBlocking: false,
            sharedAcrossPlans: true,
          },
          serverTime: new Date().toISOString(),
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
    "Only POST requests can start weekly assessments.",
    405,
  );
}

export const GET = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;