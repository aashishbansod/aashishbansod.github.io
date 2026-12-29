import "server-only";
import { sendAssessmentResultEmail } from "@/services/email.service";
import { randomInt, randomUUID } from "node:crypto";
import { STUDENT_AUTH_COOKIE_NAME, getVerifiedApplicantFromToken } from "@/lib/auth";
import Assessment, { normalizeAssessmentDomain, isSelectionAssessmentAvailable } from "@/models/Assessment";
import { getSelectionQuestionBank } from "@/models/Question";
import Application from "@/models/Application";
import { ASSESSMENT_CONSTANTS as C, getAssessmentAttemptModel, hasOfficialAssessmentEvidence, persistSelectionFinalResult, persistSelectionAnswerChanges, type IMCQAnswer } from "@/models/AssessmentAttempt";
import { canStudentAccessInitialPortal, canStudentAccessSelectionAssessment, getStudentApplicantDeadline } from "@/models/Student";
import mongoose, { Types } from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import {
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  getVerifiedStudentDashboardFromToken,
} from "@/lib/auth";
import StudentModel, { hasStudentMainAdminApproval } from "@/models/Student";
import { PAYMENT_PLAN_CONFIG } from "@/models/Payment";
import {
  listWeeklyAssessments,
  startWeeklyAssessment,
  getWeeklyAssessmentAttempt,
  saveWeeklyAssessmentAnswers,
  submitWeeklyAssessment,
  WeeklyAssessmentServiceError,
  getWeeklyAssessmentReleasedAnswers,
  getWeeklyAssessmentCompletionProgress,
} from "@/services/weekly-assessment.service";
import {
  serializeWeeklyAssessmentAttempt,
  WeeklyAssessmentAttemptError,
} from "@/models/WeeklyAssessmentAttempt";
import { getPaymentStatus } from "@/services/payment.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MAX_BODY_BYTES = 48 * 1024;
const MAX_WEEKLY_ANSWERS = 30;
const MAX_PAGE = 1000;
const MAX_LIMIT = 100;
const DAY_MS = 86_400_000;
const RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store, no-cache, max-age=0, must-revalidate",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie, Origin, Sec-Fetch-Site",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  Allow: "GET, POST, OPTIONS",
} as const;
type AnyRecord = Record<string, unknown>;
type StudentContext = {
  id: Types.ObjectId;
  record: AnyRecord;
};
function isRecord(value: unknown): value is AnyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value: unknown, maximum = 500): string {
  if (value instanceof Types.ObjectId) return value.toString().slice(0, maximum);
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).normalize("NFKC").trim().slice(0, maximum);
}
function safeDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}
function response(body: AnyRecord, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: RESPONSE_HEADERS,
  });
}
function success(data: AnyRecord, message = "Success.", status = 200): NextResponse {
  return response({ success: true, message, data }, status);
}
function failure(message: string, code: string, status: number): NextResponse {
  return response(
    {
      success: false,
      message,
      code,
      error: { code, message },
    },
    status,
  );
}
function validAttemptId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
  );
}
function allowedOrigin(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return false;
  const source = request.headers.get("origin") ?? request.headers.get("referer");
  if (!source) return request.method === "GET" || request.method === "HEAD";
  try { return new URL(source).origin === request.nextUrl.origin; } catch { return false; }
}
async function getStudentContext(
  request: NextRequest,
): Promise<
  | { valid: true; student: StudentContext }
  | { valid: false; response: NextResponse }
> {
  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0]?.value) {
    return {
      valid: false,
      response: failure("Student dashboard login is required.", "UNAUTHORIZED", 401),
    };
  }
  const user = await getVerifiedStudentDashboardFromToken(cookies[0].value);
  if (!user || user.role !== "student" || user.sessionType !== "student-dashboard") {
    return {
      valid: false,
      response: failure(
        "A valid student dashboard session is required.",
        "INVALID_STUDENT_SESSION",
        401,
      ),
    };
  }
  if (!mongoose.isValidObjectId(user.id)) {
    return {
      valid: false,
      response: failure("The student session is invalid.", "INVALID_STUDENT_ID", 401),
    };
  }
  await connectDB();
  const student = (await StudentModel.findById(user.id)
    .select(
      "_id flowVersion enrollmentId initialCredentialsRevokedAt loginEnabled applicationId adminApprovedBy adminApprovedAt studentOpsStatus paymentReconciliationRequired paymentRefundedAt emailVerified emailVerifiedAt applicantId dashboardSessionVersion dashboardStudentId dashboardMustChangePassword dashboardAccountLocked dashboardCredentialsExpiresAt internshipStartedAt internshipEndsAt internshipDurationDays studentOpsApprovalStatus operationsSyncStatus resultStatus dashboardLoginEnabled dashboardStatus isActive internshipPlanCode paymentStatus internshipStatus studentId adminApprovalStatus applicationStatus",
    )
    .maxTimeMS(8000)
    .lean()
    .exec()) as unknown as AnyRecord | null;
  if (!student) {
    return {
      valid: false,
      response: failure("Student account was not found.", "STUDENT_NOT_FOUND", 404),
    };
  }
  const now = new Date();
  if (
    student.flowVersion !== 2 ||
    !(student.enrollmentId instanceof Types.ObjectId) ||
    student.loginEnabled !== false ||
    !safeDate(student.initialCredentialsRevokedAt) ||
    safeDate(student.initialCredentialsRevokedAt)!.getTime() > now.getTime() ||
    student.emailVerified !== true ||
    student.isActive !== true ||
    student.dashboardLoginEnabled !== true ||
    student.dashboardStatus !== "active" ||
    student.dashboardAccountLocked === true
  ) {
    return {
      valid: false,
      response: failure(
        "Your student dashboard account is not active.",
        "STUDENT_DASHBOARD_DISABLED",
        403,
      ),
    };
  }
  if (
    student.adminApprovalStatus !== "approved" ||
    student.applicationStatus !== "approved" ||
    !hasStudentMainAdminApproval(
      student as unknown as Parameters<typeof hasStudentMainAdminApproval>[0],
    )
  ) {
    return {
      valid: false,
      response: failure(
        "Main Admin approval is required.",
        "MAIN_ADMIN_APPROVAL_REQUIRED",
        403,
      ),
    };
  }
  const plan = Object.values(PAYMENT_PLAN_CONFIG).find(
    (entry) => entry.code === student.internshipPlanCode,
  );
  const internshipStartedAt = safeDate(student.internshipStartedAt);
  const internshipEndsAt = safeDate(student.internshipEndsAt);
  const dashboardCredentialsExpiresAt = safeDate(student.dashboardCredentialsExpiresAt);
  if (
    !plan ||
    !internshipStartedAt ||
    !internshipEndsAt ||
    internshipStartedAt > now ||
    internshipEndsAt <= now ||
    student.internshipDurationDays !== plan.durationDays ||
    internshipEndsAt.getTime() - internshipStartedAt.getTime() !== plan.durationDays * DAY_MS ||
    !dashboardCredentialsExpiresAt ||
    dashboardCredentialsExpiresAt.getTime() !== internshipEndsAt.getTime() ||
    student.internshipStatus !== "active" ||
    student.studentOpsApprovalStatus !== "approved" ||
    student.studentOpsStatus !== "active" ||
    student.operationsSyncStatus !== "synced" ||
    student.resultStatus !== "passed" ||
    student.paymentStatus !== "paid"
  ) {
    return {
      valid: false,
      response: failure(
        "Verified active internship enrollment is required.",
        "ENROLLMENT_ACCESS_REQUIRED",
        403,
      ),
    };
  }
  if (
    student.dashboardStudentId !== user.identifier ||
    student.dashboardSessionVersion !== user.sessionVersion
  ) {
    return {
      valid: false,
      response: failure(
        "Your student dashboard session is no longer valid.",
        "STUDENT_SESSION_REVOKED",
        401,
      ),
    };
  }
  const approvedAt = safeDate(student.adminApprovedAt);
  if (
    !student.applicationId ||
    !student.adminApprovedBy ||
    !approvedAt ||
    approvedAt > now ||
    student.paymentReconciliationRequired === true ||
    Boolean(student.paymentRefundedAt)
  ) {
    return {
      valid: false,
      response: failure(
        "Main Admin approval and verified enrollment are required.",
        "ENROLLMENT_ACCESS_REQUIRED",
        403,
      ),
    };
  }
  if (student.dashboardMustChangePassword !== false) {
    return {
      valid: false,
      response: failure(
        "Change your initial dashboard password before accessing weekly assessments.",
        "PASSWORD_CHANGE_REQUIRED",
        403,
      ),
    };
  }
  const studentId = text(student.studentId, 150);
  if (!studentId) {
    return {
      valid: false,
      response: failure(
        "The student enrollment identifier is unavailable.",
        "STUDENT_ENROLLMENT_INVALID",
        409,
      ),
    };
  }
  const payment = await getPaymentStatus(studentId);
  if (!payment.success || payment.data?.paymentVerified !== true) {
    return {
      valid: false,
      response: failure("Verified internship payment is required.", "PAYMENT_REQUIRED", 403),
    };
  }
  return {
    valid: true,
    student: {
      id: new Types.ObjectId(user.id),
      record: student,
    },
  };
}
async function readRequestBody(
  request: NextRequest,
): Promise<
  | { valid: true; body: AnyRecord }
  | { valid: false; response: NextResponse }
> {
  if (!allowedOrigin(request)) {
    return {
      valid: false,
      response: failure("Request origin rejected.", "INVALID_ORIGIN", 403),
    };
  }
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") {
    return {
      valid: false,
      response: failure("Unsupported content encoding.", "UNSUPPORTED_ENCODING", 415),
    };
  }
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";")[0].trim().toLowerCase() !== "application/json") {
    return {
      valid: false,
      response: failure(
        "Content-Type must be application/json.",
        "UNSUPPORTED_CONTENT_TYPE",
        415,
      ),
    };
  }
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    if (!/^(0|[1-9][0-9]*)$/.test(rawContentLength)) {
      return {
        valid: false,
        response: failure("Request Content-Length is invalid.", "INVALID_CONTENT_LENGTH", 400),
      };
    }
    const contentLength = Number(rawContentLength);
    if (!Number.isSafeInteger(contentLength) || contentLength > MAX_BODY_BYTES) {
      return {
        valid: false,
        response: failure("Request body is too large.", "REQUEST_TOO_LARGE", 413),
      };
    }
  }
  let rawBody = "";
  let bytes = 0;
  try {
    const reader = request.body?.getReader();
    if (!reader) {
      return {
        valid: false,
        response: failure("Request body is required.", "INVALID_BODY", 400),
      };
    }
    const decoder = new TextDecoder("utf-8", { fatal: true });
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => undefined);
          return {
            valid: false,
            response: failure("Request body is too large.", "REQUEST_TOO_LARGE", 413),
          };
        }
        rawBody += decoder.decode(value, { stream: true });
      }
      rawBody += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  } catch {
    return {
      valid: false,
      response: failure("Request body could not be read.", "INVALID_BODY", 400),
    };
  }
  if (rawContentLength !== null && bytes !== Number(rawContentLength)) {
    return {
      valid: false,
      response: failure("Request length mismatch.", "INVALID_CONTENT_LENGTH", 400),
    };
  }
  if (!rawBody.trim()) {
    return {
      valid: false,
      response: failure("Request body is required.", "INVALID_BODY", 400),
    };
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return {
      valid: false,
      response: failure(
        "Request body must contain valid JSON.",
        "INVALID_JSON",
        400,
      ),
    };
  }
  if (!isRecord(body)) {
    return {
      valid: false,
      response: failure("Request body must be a JSON object.", "INVALID_BODY", 400),
    };
  }
  return { valid: true, body };
}
function weeklyDataResponse(
  data: ReturnType<typeof serializeWeeklyAssessmentAttempt>,
  status = 200,
): NextResponse {
  return success(
    {
      scope: "weekly",
      attempt: redactWeeklyStudentData(data),
      result: data.status === "in-progress" ? null : { status: "completed", answerKeyAvailable: data.answerKeyAvailable },
      serverTime: data.serverTime,
    },
    "Weekly assessment loaded.",
    status,
  );
}
const WEEKLY_PRIVATE_FIELDS = new Set([
  "score", "obtainedMarks", "percentage", "correctAnswers", "incorrectAnswers",
  "wrongAnswers", "unansweredQuestions", "accuracy", "averagePercentage",
  "resultStatus", "passed", "passingMarks", "passingScore",
  "answerKey", "correctOptionIndex", "correctOption", "correctAnswer",
  "isCorrect", "explanation", "answerExplanation", "answerKeyReleasedBy",
]);
function redactWeeklyStudentData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactWeeklyStudentData);
  if (value instanceof Date || value instanceof Types.ObjectId) return value;
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !WEEKLY_PRIVATE_FIELDS.has(key))
      .map(([key, entry]) => [key, redactWeeklyStudentData(entry)]),
  );
}
async function handleWeeklyMutation(
  student: StudentContext,
  body: AnyRecord,
): Promise<NextResponse> {
  const action = body.action;
  if (
    action !== "start" &&
    action !== "save" &&
    action !== "submit" &&
    action !== "expire"
  ) {
    return failure(
      "Invalid weekly assessment action.",
      "INVALID_ASSESSMENT_ACTION",
      400,
    );
  }
  const fields =
    action === "start"
      ? ["action", "assessmentId"]
      : action === "expire"
        ? ["action", "attemptId"]
        : [
            "action",
            "attemptId",
            "answers",
            "tabSwitches",
            "fullscreenExits",
            ...(action === "submit" ? ["autoSubmitted"] : []),
          ];
  if (Object.keys(body).some((key) => !fields.includes(key))) {
    return failure(
      "Unsupported assessment fields.",
      "UNSUPPORTED_ASSESSMENT_PAYLOAD",
      400,
    );
  }
  const studentId = text(student.record.studentId, 150);
  if (action === "start") {
    if (
      typeof body.assessmentId !== "string" ||
      !/^[a-f0-9]{24}$/i.test(body.assessmentId)
    ) {
      return failure(
        "Invalid assessment identifier.",
        "INVALID_ASSESSMENT_ID",
        400,
      );
    }
    return weeklyDataResponse(
      await startWeeklyAssessment(studentId, body.assessmentId),
      201,
    );
  }
  if (!validAttemptId(body.attemptId)) {
    return failure("Invalid attempt identifier.", "INVALID_ATTEMPT_ID", 400);
  }
  if (
    body.autoSubmitted !== undefined &&
    typeof body.autoSubmitted !== "boolean"
  ) {
    return failure(
      "Invalid submission flag.",
      "INVALID_SUBMISSION_FLAG",
      400,
    );
  }
  for (const key of ["tabSwitches", "fullscreenExits"] as const) {
    const value = body[key];
    if (
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < 0 ||
        value > 100_000)
    ) {
      return failure(
        "Invalid integrity counter.",
        "INVALID_INTEGRITY_COUNTERS",
        400,
      );
    }
  }
  if (action === "save" && (!Array.isArray(body.answers) || body.answers.length === 0)) return failure("At least one answer change is required.", "INVALID_ANSWERS", 400);
  const answers = body.answers === undefined ? [] : body.answers;
  if (!Array.isArray(answers) || answers.length > MAX_WEEKLY_ANSWERS) {
    return failure("Invalid answers.", "INVALID_ANSWERS", 400);
  }
  const seen = new Set<string>();
  for (const entry of answers) {
    if (
      !isRecord(entry) ||
      Object.keys(entry).some(
        (key) => key !== "questionId" && key !== "selectedOptionIndex",
      ) ||
      typeof entry.questionId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(entry.questionId) ||
      seen.has(entry.questionId)
    ) {
      return failure(
        "Invalid or duplicate question.",
        "INVALID_ANSWERS",
        400,
      );
    }
    const option = entry.selectedOptionIndex;
    if (
      option !== null &&
      (typeof option !== "number" ||
        !Number.isInteger(option) ||
        option < 0 ||
        option > 3)
    ) {
      return failure("Invalid selected option.", "INVALID_ANSWERS", 400);
    }
    seen.add(entry.questionId);
  }
  if (action === "expire" || body.autoSubmitted === true) {
    const attempt = await getWeeklyAssessmentAttempt(
      studentId,
      body.attemptId,
    );
    if (attempt.status === "in-progress") {
      return failure(
        "The assessment timer has not expired.",
        "AUTO_SUBMIT_TOO_EARLY",
        409,
      );
    }
    return weeklyDataResponse(attempt);
  }
  if (action === "save") {
    return weeklyDataResponse(
      await saveWeeklyAssessmentAnswers(
        studentId,
        body.attemptId,
        answers,
      ),
    );
  }
  return weeklyDataResponse(
    await submitWeeklyAssessment(
      studentId,
      body.attemptId,
      answers,
    ),
  );
}
function serviceError(error: unknown): NextResponse | null {
  if (error instanceof WeeklyAssessmentAttemptError) {
    return failure(
      error.statusCode >= 500
        ? "Assessment service temporarily unavailable."
        : error.message,
      error.code,
      error.statusCode,
    );
  }
  if (error instanceof WeeklyAssessmentServiceError) {
    return failure(
      error.status >= 500
        ? "Assessment service temporarily unavailable."
        : error.message,
      error.code,
      error.status,
    );
  }
  if (
    error instanceof mongoose.Error.ValidationError ||
    error instanceof mongoose.Error.CastError
  ) {
    return failure(
      "Assessment data failed validation.",
      "ASSESSMENT_VALIDATION_ERROR",
      400,
    );
  }
  return null;
}
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    if (!allowedOrigin(request)) {
      return failure("Request origin rejected.", "INVALID_ORIGIN", 403);
    }
    const params = request.nextUrl.searchParams;
    const allowedKeys = new Set(["scope", "page", "limit", "attemptId", "view"]);
    for (const key of params.keys()) {
      if (!allowedKeys.has(key) || params.getAll(key).length !== 1) {
        return failure(
          "Unsupported or duplicate query parameter.",
          "INVALID_QUERY",
          400,
        );
      }
    }
    const scope = params.get("scope");
    if (scope !== null && scope !== "weekly") {
      return failure(
        "Invalid assessment scope.",
        "INVALID_ASSESSMENT_SCOPE",
        400,
      );
    }
    const auth = await getStudentContext(request);
    if (auth.valid === false) return auth.response;
    const studentId = text(auth.student.record.studentId, 150);
    const attemptId = params.get("attemptId");
    const view = params.get("view");
    if (view === "progress") {
      if (attemptId !== null || params.has("page") || params.has("limit")) return failure("Invalid progress query.", "INVALID_QUERY", 400);
      const progress = await getWeeklyAssessmentCompletionProgress(studentId);
      return success({ scope: "weekly", progress: redactWeeklyStudentData(progress), serverTime: new Date().toISOString() }, "Verified progress loaded.");
    }
    if (view !== null && (view !== "answer-key" || !attemptId)) {
      return failure("Invalid assessment view.", "INVALID_QUERY", 400);
    }
    if (attemptId !== null) {
      if (
        params.has("page") ||
        params.has("limit") ||
        !validAttemptId(attemptId)
      ) {
        return failure("Invalid attempt query.", "INVALID_QUERY", 400);
      }
      if (view === "answer-key") {
        const answerKey = await getWeeklyAssessmentReleasedAnswers(studentId, attemptId);
        return success({ scope: "weekly", answerKey, serverTime: new Date().toISOString() }, "Approved answer key loaded.");
      }
      return weeklyDataResponse(
        await getWeeklyAssessmentAttempt(studentId, attemptId),
      );
    }
    const rawPage = params.get("page") ?? "1";
    const rawLimit = params.get("limit") ?? "25";
    if (
      !/^[1-9][0-9]{0,3}$/.test(rawPage) ||
      !/^[1-9][0-9]{0,2}$/.test(rawLimit)
    ) {
      return failure("Invalid pagination.", "INVALID_PAGINATION", 400);
    }
    const page = Number(rawPage);
    const limit = Number(rawLimit);
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > MAX_PAGE ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > MAX_LIMIT
    ) {
      return failure("Invalid pagination.", "INVALID_PAGINATION", 400);
    }
    const data = await listWeeklyAssessments(studentId, page, limit);
    return success(
      {
        ...(redactWeeklyStudentData(data) as AnyRecord),
        scope: "weekly",
        serverTime: new Date().toISOString(),
      },
      "Weekly assessments loaded.",
    );
  } catch (error) {
    const known = serviceError(error);
    if (known) return known;
    console.error("[STUDENT WEEKLY ASSESSMENT GET]", {
      name: error instanceof Error ? error.name : "UnknownError",
      code: isRecord(error) ? text(error.code, 40) : "",
    });
    return failure(
      "The weekly assessment service is temporarily unavailable.",
      "WEEKLY_ASSESSMENT_SERVICE_ERROR",
      500,
    );
  }
}
class SelectionPersistenceError extends Error {
  constructor(readonly stage: string, readonly cause: unknown) {
    super("Selection assessment persistence failed.");
    this.name = "SelectionPersistenceError";
  }
}
async function persistSelection<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) {
      throw new SelectionPersistenceError(stage, error);
    }
    throw error;
  }
}
async function handleSelection(request: NextRequest, body: AnyRecord): Promise<NextResponse> {
  const tokens = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  const user = tokens.length === 1 ? await getVerifiedApplicantFromToken(tokens[0].value) : null;
  if (!user || user.role !== "student" || user.sessionType !== "student" || !/^[a-f0-9]{24}$/i.test(user.id)) return failure("Applicant login required.", "AUTH_REQUIRED", 401);
  if (body.action !== "start" && body.action !== "submit" && body.action !== "save" && body.action !== "expire") return failure("Invalid selection action.", "INVALID_ASSESSMENT_ACTION", 400);
  const allowed = body.action === "start" ? ["action"] : body.action === "save" ? ["action", "attemptId", "answers"] : body.action === "expire" ? ["action", "attemptId"] : ["action", "attemptId", "answers", "autoSubmitted"];
  if (Object.keys(body).some(key => !allowed.includes(key))) return failure("Unsupported selection fields.", "INVALID_PAYLOAD", 400);
  if (body.action !== "start" && !validAttemptId(body.attemptId)) return failure("Invalid attempt identifier.", "INVALID_ATTEMPT_ID", 400);
  await connectDB();
  const Attempt = await getAssessmentAttemptModel();
  if (Attempt.db !== StudentModel.db || Application.db !== StudentModel.db) throw new Error("SELECTION_DATABASE_MISMATCH");
  const session = await StudentModel.db.startSession();
  let notification: Parameters<typeof sendAssessmentResultEmail>[0] | undefined;
  try {
    const committed = await session.withTransaction(async () => {
      notification = undefined;
      const student = await StudentModel.findById(user.id).session(session).exec();
      if (!student || !hasStudentMainAdminApproval(student) || !canStudentAccessInitialPortal(student) || student.emailVerified !== true || student.accountLocked === true || (safeDate(student.lockedUntil)?.getTime() ?? 0) > Date.now() || (student.applicantSessionVersion ?? 0) !== (user.sessionVersion ?? 0)) return failure("Applicant access denied.", "AUTH_REQUIRED", 403);
      const applicantDeadline = getStudentApplicantDeadline(student);
      if (!applicantDeadline || applicantDeadline.getTime() <= Date.now()) return failure("Applicant credentials have expired.", "APPLICANT_EXPIRED", 403);
      const domain = student.applicationDomain || student.internshipTrack;
      const key = normalizeAssessmentDomain(domain);
      if (!key || key !== normalizeAssessmentDomain(student.internshipTrack)) return failure("Invalid applicant domain.", "DOMAIN_MISMATCH", 409);
      const application = await Application.findOne({ applicationId: student.applicationId, status: "approved", emailVerified: true }).session(session).exec();
      if (!application || application.studentId !== student.studentId || text(application.email).toLowerCase() !== text(student.email).toLowerCase() || normalizeAssessmentDomain(application.internshipTrack) !== key || (student.flowVersion === 2 && (application.flowVersion !== 2 || application.applicantId !== student.applicantId || application.applicantAccessStatus !== "active" || !application.approvedAt || application.approvedAt > new Date() || String(application.approvedBy) !== String(student.adminApprovedBy) || normalizeAssessmentDomain(application.internshipDomain || application.internshipTrack) !== key)) || (student.flowVersion !== 2 && application.flowVersion === 2)) return failure("Approved application identity required.", "APPLICATION_MISMATCH", 409);
      const existing = await Attempt.findOne({ studentId: student._id }).sort({ createdAt: -1 }).select("+answerKey +codingStartedAt +codingDeadline").session(session).exec();
      if (existing) {
        if (!(existing.updatedAt instanceof Date) || !Number.isFinite(existing.updatedAt.getTime())) return failure("Assessment revision is unavailable.", "ATTEMPT_REVISION_INVALID", 409);
        existing.$locals.originalUpdatedAt = existing.updatedAt;
        existing.$locals.originalStatus = existing.status;
      }
      if (existing && (normalizeAssessmentDomain(existing.domain) !== key || normalizeAssessmentDomain(existing.internshipTrack) !== key || (student.flowVersion !== 2 && existing.flowVersion === 2) || (student.flowVersion === 2 && (existing.flowVersion !== 2 || existing.domainKey !== key || existing.assessmentKind !== "selection" || existing.applicationId !== student.applicationId || existing.applicantId !== student.applicantId || String(existing._id) !== String(student.selectionAttemptId) || String(existing.assessmentRef) !== String(student.selectionAssessmentId) || String(existing._id) !== String(application.selectionAttemptId) || String(existing.assessmentRef) !== String(application.selectionAssessmentId) || normalizeAssessmentDomain(text(application.selectionAssessmentDomain)) !== key)))) return failure("Attempt identity mismatch.", "ATTEMPT_MISMATCH", 409);
      if (body.action === "start") {
        if (existing) return success({ attemptId: existing.attemptId }, "Existing attempt found.");
        if (!canStudentAccessSelectionAssessment(student) || student.assessmentAttemptCount > 0 || application.assessmentStatus !== "not_started") return failure("Assessment cannot be restarted.", "ATTEMPT_LIMIT", 409);
        const configs = await Assessment.find({ domainKey: key, status: "published", isActive: true, isSelectable: true }).limit(2).session(session).exec();
        const config = configs[0];
        if (configs.length !== 1 || !config || !isSelectionAssessmentAvailable(config, domain) || config.totalDurationMinutes !== 90) return failure("No unique published assessment is available for your assigned domain.", "ASSESSMENT_UNAVAILABLE", 409);
        if (config.passingMarks !== C.PASSING_MARKS) return failure("Your existing applicant account requires migration before using this assessment configuration.", "APPLICANT_MIGRATION_REQUIRED", 409);
        const bank = await getSelectionQuestionBank(config._id, domain, true, session).catch((error: unknown) => {
          if (error instanceof Error && /^(Invalid (selection|published|official)|Selection (assessment|question bank))/.test(error.message)) return null;
          throw error;
        });
        if (!bank) return failure("The published question bank requires Main Admin review.", "INVALID_QUESTION_BANK", 409);
        const answerKey = new Map<string, string>();
        const questions = (["easy", "medium", "hard"] as const).flatMap(difficulty => shuffle(bank.filter(q => q.difficulty === difficulty))).map((q, index) => {
          const options = shuffle(q.options.map(o => ({ id: o.optionId, text: o.text })));
          const correct = options.findIndex(o => o.id === q.correctOption);
          if (q.marks !== 1 || q.negativeMarks !== 0 || options.length !== 4 || correct < 0 || new Set(options.map(o => o.text.trim())).size !== 4 || options.some(o => !o.text.trim())) throw new Error("INVALID_QUESTION_BANK");
          answerKey.set(q.questionId, String.fromCharCode(65 + correct));
          return { questionId: q.questionId, section: "mcq", difficulty: q.difficulty, order: index + 1, marks: 1, question: q.question, options: options.map(o => o.text) };
        });
        const now = new Date();
        const deadline = new Date(now.getTime() + C.TOTAL_DURATION_SECONDS * 1000);
        if (deadline > applicantDeadline) return failure("Insufficient time remains in your original applicant validity window to start a 90-minute assessment.", "INSUFFICIENT_APPLICANT_TIME", 409);
        if (questions.length !== C.MCQ_COUNT || answerKey.size !== C.MCQ_COUNT || ["easy", "medium", "hard"].some(d => questions.filter(q => q.difficulty === d).length !== 30)) return failure("Invalid published question bank.", "INVALID_QUESTION_BANK", 409);
        const attempt = new Attempt({ attemptId: randomUUID(), studentId: student._id, assessmentId: config.assessmentId, domain, internshipTrack: student.internshipTrack, status: "in-progress", currentPhase: "mcq", questions, answerKey, startedAt: now, mcqStartedAt: now, mcqDeadline: deadline, finalDeadline: deadline, passingMarks: config.passingMarks, ...(student.flowVersion === 2 ? { flowVersion: 2, assessmentKind: "selection", applicationId: student.applicationId, applicantId: student.applicantId, assessmentRef: config._id, assessmentVersion: config.version } : {}) });
        await persistSelection("attempt.start", () => attempt.save({ session }));
        student.set({ assessmentStatus: "in-progress", assessmentAttemptCount: 1, assessmentStartedAt: now, assessmentPassingScore: config.passingMarks, selectionAssessmentId: config._id, selectionAttemptId: attempt._id, selectionAssessmentDomain: domain });
        application.set({ assessmentStatus: "active", assessmentStartedAt: now, assessmentDeadline: deadline, selectionAssessmentId: config._id, selectionAttemptId: attempt._id, selectionAssessmentDomain: application.internshipTrack, selectionPassingMarks: config.passingMarks });
        await persistSelection("student.sync", () => student.save({ session }));
        await persistSelection("application.sync", () => application.save({ session }));
        return success({ attemptId: attempt.attemptId }, "Assessment started.", 201);
      }
      if (!existing || body.attemptId !== existing.attemptId) return failure("Attempt not found.", "ATTEMPT_NOT_FOUND", 404);
      if (["passed", "failed"].includes(existing.status)) {
        if (body.action === "save") return failure("Assessment already evaluated.", "ATTEMPT_STATE_CHANGED", 409);
        if (!hasOfficialAssessmentEvidence(existing) || !existing.resultSynchronizedAt || student.resultStatus !== existing.status || student.assessmentScore !== existing.totalScore || application.assessmentStatus !== existing.status || application.assessmentScore !== existing.totalScore) return failure("Assessment result requires reconciliation.", "RESULT_SYNC_REQUIRED", 409);
        return success({ attemptId: existing.attemptId, result: { status: existing.status, score: existing.totalScore, passed: existing.passed } }, "Assessment already evaluated.");
      }
      if (existing.status !== "in-progress" || student.assessmentStatus !== "in-progress" || application.assessmentStatus !== "active") return failure("Attempt not open.", "ATTEMPT_STATE_CHANGED", 409);
      const now = new Date();
      if (!(existing.finalDeadline instanceof Date) || !Number.isFinite(existing.finalDeadline.getTime()) || !Number.isInteger(existing.passingMarks) || existing.passingMarks !== C.PASSING_MARKS || student.assessmentPassingScore !== existing.passingMarks || (student.flowVersion === 2 && application.selectionPassingMarks !== existing.passingMarks)) return failure("Assessment configuration requires review.", "INVALID_ASSESSMENT_CONFIGURATION", 409);
      const expired = now >= existing.finalDeadline;
      if ((body.autoSubmitted === true || body.action === "expire") && !expired) return failure("Assessment timer has not expired.", "AUTO_SUBMIT_TOO_EARLY", 409);
      const incoming = body.action === "expire" ? [] : body.answers;
      if (!Array.isArray(incoming) || incoming.length > 90 || (body.autoSubmitted !== undefined && typeof body.autoSubmitted !== "boolean")) return failure("Invalid answers.", "INVALID_ANSWERS", 400);
      const ids = new Set(existing.questions.map(q => q.questionId));
      const seen = new Set<string>();
      const changes: { questionId: string; answer: string | null }[] = [];
      const keyMap = existing.answerKey instanceof Map ? existing.answerKey : new Map(Object.entries(existing.answerKey ?? {}));
      if (existing.questions.length !== C.MCQ_COUNT || ids.size !== C.MCQ_COUNT || keyMap.size !== C.MCQ_COUNT || [...ids].some(id => !/^[A-D]$/.test(keyMap.get(id) ?? ""))) throw new Error("INVALID_ANSWER_KEY");
      for (const item of incoming) {
        if (!isRecord(item) || Object.keys(item).some(k => k !== "questionId" && k !== "answer") || typeof item.questionId !== "string" || !ids.has(item.questionId) || seen.has(item.questionId) || !(typeof item.answer === "string" && /^[A-D]$/.test(item.answer) || body.action === "save" && item.answer === null)) return failure("Invalid or duplicate answers.", "INVALID_ANSWERS", 400);
        seen.add(item.questionId);
        changes.push({ questionId: item.questionId, answer: item.answer as string | null });
      }
      if (body.action === "save" && !expired) {
        if (!changes.length) return failure("At least one answer change is required.", "INVALID_ANSWERS", 400);
        const saved: IMCQAnswer[] = await persistSelection("attempt.autosave", () =>
          persistSelectionAnswerChanges(existing, changes, session, now),
        );
        return success({ attemptId: existing.attemptId, answers: saved.map(a => ({ questionId: a.questionId, answer: a.answer })), answeredCount: saved.length, serverTime: new Date().toISOString(), deadline: existing.finalDeadline.toISOString() }, "Answers saved.");
      }
      let finalAttempt = existing;
      if (!expired) {
        if (changes.length) {
          const mergedIds = new Set([...existing.mcqAnswers.map(answer => answer.questionId), ...changes.map(change => change.questionId)]);
          if (mergedIds.size !== C.MCQ_COUNT) return failure("Answer all questions before submitting.", "INCOMPLETE_ANSWERS", 400);
          await persistSelection("attempt.submit-autosave", () => persistSelectionAnswerChanges(existing, changes, session, now));
          const refreshed = await Attempt.findOne({ _id: existing._id, studentId: student._id, attemptId: existing.attemptId }).select("+answerKey +codingStartedAt +codingDeadline").session(session).exec();
          if (!refreshed) throw new Error("SELECTION_ANSWER_WRITE_CONFLICT");
          finalAttempt = refreshed;
        }
        if (finalAttempt.mcqAnswers.length !== C.MCQ_COUNT) return failure("Answer all questions before submitting.", "INCOMPLETE_ANSWERS", 400);
      }
      const { score, passed, status, submittedAt } = await persistSelection("attempt.finalize", () => persistSelectionFinalResult(finalAttempt, session, new Date()));
      if (submittedAt >= applicantDeadline) throw new Error("SELECTION_ATTEMPT_NOT_OPEN");
      student.set({ assessmentStatus: status, resultStatus: status, assessmentScore: score, assessmentPassingScore: existing.passingMarks, assessmentSubmittedAt: submittedAt, assessmentEvaluatedAt: submittedAt, resultDeclaredAt: submittedAt, resultVisibleAt: submittedAt, internshipApplicationAllowed: passed, internshipStatus: passed ? "available" : "locked", ...(passed ? { internshipSelectionWindowStartedAt: submittedAt, internshipSelectionDeadlineAt: new Date(Math.min(applicantDeadline.getTime(), submittedAt.getTime() + C.PLAN_SELECTION_WINDOW_HOURS * 3600_000)), internshipSelectionWindowExpired: false } : {}) });
      application.set({ assessmentStatus: status, assessmentScore: score, selectionAssessmentMarks: score, selectionPassingMarks: existing.passingMarks, selectionCompletedAt: submittedAt, internshipEligible: passed });
      await persistSelection("student.sync", () => student.save({ session }));
      await persistSelection("application.sync", () => application.save({ session }));
      notification = {
        email: student.email,
        name: student.fullName,
        studentId: student.studentId,
        assessmentName: `${domain} Selection Assessment`,
        score,
        passingScore: existing.passingMarks,
        passed,
        nextStep: passed
          ? "You have qualified for internship selection. Sign in to check your available plans and selection deadline."
          : "You have not qualified for internship selection. Sign in to view your official result.",
      };
      return success({ attemptId: existing.attemptId, result: { status, score, passed }, selectionDeadline: passed ? applicantDeadline.toISOString() : null, nextStep: passed ? "/student/internships" : "/assessment", dashboardLoginEnabled: false }, "Assessment evaluated.");
    }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
    if (committed.ok && notification) {
      try {
        const delivery = await sendAssessmentResultEmail(notification);
        if (!delivery.success || !delivery.messageId) {
          console.warn("[SELECTION RESULT EMAIL NOT ACCEPTED]");
        }
      } catch {
        console.warn("[SELECTION RESULT EMAIL FAILED]");
      }
    }
    return committed;
  } finally {
    await session.endSession();
  }
}
function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const scope = request.nextUrl.searchParams.get("scope");
    if (
      [...request.nextUrl.searchParams.keys()].some((key) => key !== "scope") ||
      request.nextUrl.searchParams.getAll("scope").length > 1 ||
      (scope !== null && scope !== "weekly" && scope !== "selection")
    ) {
      return failure(
        "Invalid assessment scope.",
        "INVALID_ASSESSMENT_SCOPE",
        400,
      );
    }
    const parsed = await readRequestBody(request);
    if (parsed.valid === false) return parsed.response;
    if (scope === "selection" || (scope === null && request.cookies.has(STUDENT_AUTH_COOKIE_NAME) && !request.cookies.has(STUDENT_DASHBOARD_AUTH_COOKIE_NAME))) {
      const result = await handleSelection(request, parsed.body);
      if (!result.ok) {
        const detail = await result.clone().json().catch(() => null);
        console.warn("[SELECTION ASSESSMENT REJECTED]", { action: text(parsed.body.action, 20), status: result.status, code: isRecord(detail) ? text(detail.code, 80) : "UNKNOWN" });
      }
      return result;
    }
    const auth = await getStudentContext(request);
    if (auth.valid === false) return auth.response;
    return await handleWeeklyMutation(auth.student, parsed.body);
  } catch (error) {
    if (error instanceof SelectionPersistenceError) {
      const cause = error.cause;
      const paths = cause instanceof mongoose.Error.ValidationError ? Object.keys(cause.errors) : cause instanceof mongoose.Error.CastError ? [cause.path] : [];
      const safePaths = paths.map(path => path.replace(/^answerKey\..+$/, "answerKey.*").replace(/\.\d+(?=\.|$)/g, ".*")).filter(path => /^[A-Za-z][A-Za-z0-9_.*]{0,100}$/.test(path)).slice(0, 20);
      const diagnosticId = randomUUID();
      console.error("[SELECTION PERSISTENCE VALIDATION]", { diagnosticId, stage: error.stage, paths: safePaths, validationType: cause instanceof Error ? cause.name : "UnknownError" });
      return response({ success: false, message: "Assessment data failed validation. Contact support with the diagnostic ID.", code: "ASSESSMENT_VALIDATION_ERROR", diagnosticId, stage: error.stage, error: { code: "ASSESSMENT_VALIDATION_ERROR", message: "Assessment data failed validation." } }, 409);
    }
    if (isRecord(error) && error.code === 11000) return failure("An assessment attempt already exists. Reload the assessment.", "ATTEMPT_WRITE_CONFLICT", 409);
    if (error instanceof mongoose.Error.DocumentNotFoundError || error instanceof mongoose.Error.VersionError) return failure("Assessment changed or expired. Retry saving before submission.", "ATTEMPT_WRITE_CONFLICT", 409);
    if (error instanceof Error && ["SELECTION_ATTEMPT_NOT_OPEN", "INVALID_SELECTION_ANSWERS", "INVALID_SAVED_SELECTION_ANSWERS", "INVALID_ANSWER_KEY", "SELECTION_ANSWER_WRITE_CONFLICT", "INVALID_QUESTION_BANK"].includes(error.message)) {
      console.warn("[SELECTION ASSESSMENT INTEGRITY]", { code: error.message });
      return failure("Assessment answer data could not be saved safely.", error.message, 409);
    }
    const known = serviceError(error);
    if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) {
      console.error("[ASSESSMENT VALIDATION]", { name: error.name, paths: error instanceof mongoose.Error.ValidationError ? Object.keys(error.errors) : [error.path] });
    }
    if (known) return known;
    console.error("[STUDENT ASSESSMENT POST]", {
      name: error instanceof Error ? error.name : "UnknownError",
      code: isRecord(error) ? text(error.code, 40) : "",
    });
    return failure(
      "The assessment service could not complete your request.",
      "ASSESSMENT_SERVICE_ERROR",
      500,
    );
  }
}
export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 204,
    headers: RESPONSE_HEADERS,
  });
}
export async function HEAD(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 405,
    headers: RESPONSE_HEADERS,
  });
}
export async function PUT(): Promise<NextResponse> {
  return failure("Method not allowed.", "METHOD_NOT_ALLOWED", 405);
}
export async function PATCH(): Promise<NextResponse> {
  return failure("Method not allowed.", "METHOD_NOT_ALLOWED", 405);
}
export async function DELETE(): Promise<NextResponse> {
  return failure("Method not allowed.", "METHOD_NOT_ALLOWED", 405);
}
