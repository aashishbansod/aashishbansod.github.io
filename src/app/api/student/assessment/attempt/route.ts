import "server-only";

import { randomUUID } from "node:crypto";
import { getWeeklyAssessmentAttempt, WeeklyAssessmentServiceError } from "@/services/weekly-assessment.service";
import { getWeeklyAssessmentAttemptModel, serializeWeeklyAssessmentAttempt, WeeklyAssessmentAttemptError } from "@/models/WeeklyAssessmentAttempt";
import { getWeeklyAssessmentModel, WEEKLY_ASSESSMENT_LIMITS, isWeeklyAssessmentSaturday } from "@/models/WeeklyAssessment";
import { Types } from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import {
  STUDENT_AUTH_COOKIE_NAME,
  verifyAuthToken,
  STUDENT_DASHBOARD_AUTH_COOKIE_NAME,
  getVerifiedStudentDashboardFromToken,
} from "@/lib/auth";
import StudentModel from "@/models/Student";
import getAssessmentAttemptModel from "@/models/AssessmentAttempt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 4 * 1024;
const MAX_COUNTER = 1000;
const ACTIVE_STATUS = "in-progress";

const EVENT_FIELDS = {
  "tab-switch": "tabSwitches",
  "fullscreen-exit": "fullscreenExitCount",
  copy: "copyAttempts",
  paste: "pasteAttempts",
  shortcut: "shortcutAttempts",
} as const;

type EventType = keyof typeof EVENT_FIELDS;
type AnyRecord = Record<string, unknown>;

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, maximum = 200): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).normalize("NFKC").trim().slice(0, maximum);
}

function safeDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function json(
  payload: AnyRecord,
  status = 200,
): NextResponse {
  const requestId = randomUUID();
  return NextResponse.json({ ...payload, requestId }, {
    status,
    headers: {
      "Cache-Control": "private, no-store, no-cache, max-age=0, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      Vary: "Cookie, Origin, Sec-Fetch-Site",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": requestId,
      Allow: "GET, POST, OPTIONS",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), display-capture=()",
    },
  });
}

function fail(message: string, code: string, status: number): NextResponse {
  return json(
    {
      success: false,
      message,
      code,
      error: { code, message },
    },
    status,
  );
}

function ok(data: AnyRecord, message = "Success."): NextResponse {
  return json({ success: true, message, data });
}

function sameOrigin(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (site && site !== "same-origin") return false;
  const allowed = new Set<string>(["https://cncareers.me", "https://www.cncareers.me"]);
  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value) continue;
    try { const url = new URL(value); if (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:")) allowed.add(url.origin); } catch { continue; }
  }
  if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) {
    allowed.add(request.nextUrl.origin);
  }
  const origin = request.headers.get("origin");
  if (!origin || !allowed.has(origin)) return false;
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      if (new URL(referer).origin !== origin) return false;
    } catch {
      return false;
    }
  }
  return origin === request.nextUrl.origin || site === "same-origin" || (referer !== null && allowed.has(origin));
}

function validAttemptId(value: unknown): string {
  if (typeof value !== "string") return "";
  return /^[A-Za-z0-9_-]{16,100}$/.test(value) ? value : "";
}

async function authenticateStudent(
  request: NextRequest,
): Promise<
  | { valid: true; studentId: Types.ObjectId }
  | { valid: false; response: NextResponse }
> {
  const portalCookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  if (portalCookies.length > 1) {
    return { valid: false, response: fail("Conflicting session cookies. Please sign in again.", "INVALID_STUDENT_SESSION", 401) };
  }
  const token = portalCookies[0]?.value;

  if (!token) {
    return {
      valid: false,
      response: fail("Student login is required.", "UNAUTHORIZED", 401),
    };
  }

  const user = await verifyAuthToken(token);

  if (
    !user ||
    user.role !== "student" ||
    user.sessionType !== "student" ||
    !/^[a-f0-9]{24}$/i.test(user.id)
  ) {
    return {
      valid: false,
      response: fail("A valid student portal session is required.", "INVALID_STUDENT_SESSION", 401),
    };
  }

  await connectDB();

  const student = await StudentModel.findById(user.id)
    .select("_id loginEnabled credentialsGenerated accountLocked lockedUntil credentialsExpiresAt journeyExpired journeyExpiresAt applicationStatus adminApprovalStatus emailVerified isActive")
    .maxTimeMS(8000)
    .lean()
    .exec() as unknown as AnyRecord | null;

  if (!student) {
    return {
      valid: false,
      response: fail("Student account was not found.", "STUDENT_NOT_FOUND", 404),
    };
  }

  const now = new Date();
  const lockedUntil = safeDate(student.lockedUntil);
  const credentialsExpiresAt = safeDate(student.credentialsExpiresAt);
  const journeyExpiresAt = safeDate(student.journeyExpiresAt);

  if (student.loginEnabled !== true || student.isActive !== true) {
    return {
      valid: false,
      response: fail("Your student account is not enabled.", "STUDENT_LOGIN_DISABLED", 403),
    };
  }

  if (student.emailVerified !== true) {
    return { valid: false, response: fail("Verify your email before accessing the assessment.", "EMAIL_NOT_VERIFIED", 403) };
  }

  if (student.credentialsGenerated !== true) {
    return {
      valid: false,
      response: fail("Your student login credentials are not active.", "STUDENT_CREDENTIALS_NOT_ACTIVE", 403),
    };
  }

  if (
    student.adminApprovalStatus !== "approved" ||
    student.applicationStatus !== "approved"
  ) {
    return {
      valid: false,
      response: fail("Your application is not approved.", "APPLICATION_NOT_APPROVED", 403),
    };
  }

  if (student.accountLocked === true || (lockedUntil !== null && lockedUntil > now)) {
    return {
      valid: false,
      response: fail("Your student account is temporarily locked.", "STUDENT_ACCOUNT_LOCKED", 403),
    };
  }

  if ((student.credentialsExpiresAt && !credentialsExpiresAt) || (credentialsExpiresAt && credentialsExpiresAt <= now)) {
    return {
      valid: false,
      response: fail("Your student credentials have expired.", "STUDENT_CREDENTIALS_EXPIRED", 403),
    };
  }

  if (student.journeyExpired === true || (student.journeyExpiresAt && !journeyExpiresAt) || (journeyExpiresAt && journeyExpiresAt <= now)) {
    return {
      valid: false,
      response: fail("Your application journey has expired.", "STUDENT_JOURNEY_EXPIRED", 403),
    };
  }

  return {
    valid: true,
    studentId: new Types.ObjectId(user.id),
  };
}

function serializeAttempt(attempt: AnyRecord): AnyRecord {
  const now = new Date();
  const deadline = safeDate(attempt.finalDeadline);
  const remainingSeconds = deadline ? Math.max(0, Math.ceil((deadline.getTime() - now.getTime()) / 1000)) : 0;
  const active = attempt.status === ACTIVE_STATUS && remainingSeconds > 0;
  const finalized = attempt.status === "passed" || attempt.status === "failed";
  return {
    serverTime: now.toISOString(),
    remainingSeconds: active ? remainingSeconds : 0,
    active,
    expired: attempt.status === "expired" || (attempt.status === ACTIVE_STATUS && remainingSeconds === 0),
    resultFinalized: finalized,
    resultEndpoint: finalized ? `/api/assessment/result?attemptId=${encodeURIComponent(String(attempt.attemptId))}` : null,
    attemptId: cleanText(attempt.attemptId, 100),
    status: cleanText(attempt.status, 40),
    currentPhase: cleanText(attempt.currentPhase, 30),
    startedAt: safeDate(attempt.startedAt)?.toISOString() ?? null,
    deadline: safeDate(attempt.finalDeadline)?.toISOString() ?? null,
    lastActivityAt: safeDate(attempt.lastActivityAt)?.toISOString() ?? null,
    activity: {
      tabSwitches: Number(attempt.tabSwitches) || 0,
      fullscreenExitCount: Number(attempt.fullscreenExitCount) || 0,
      copyAttempts: Number(attempt.copyAttempts) || 0,
      pasteAttempts: Number(attempt.pasteAttempts) || 0,
      shortcutAttempts: Number(attempt.shortcutAttempts) || 0,
    },
  };
}

async function findStudentAttempt(
  attemptId: string,
  studentId: Types.ObjectId,
): Promise<AnyRecord | null> {
  const Attempt = await getAssessmentAttemptModel();

  const attempt = await Attempt.findOne({
    attemptId,
    studentId,
  })
    .select("attemptId status currentPhase startedAt finalDeadline lastActivityAt tabSwitches fullscreenExitCount copyAttempts pasteAttempts shortcutAttempts")
    .maxTimeMS(8000)
    .lean()
    .exec();

  return attempt as unknown as AnyRecord | null;
}

const WEEKLY_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

async function weeklyIdentity(request: NextRequest): Promise<{ id: Types.ObjectId; studentId: string }> {
  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  const user = cookies.length === 1 && cookies[0].value ? await getVerifiedStudentDashboardFromToken(cookies[0].value) : null;
  if (!user || user.role !== "student" || user.sessionType !== "student-dashboard" || !/^[a-f0-9]{24}$/i.test(user.id)) throw new WeeklyAssessmentServiceError("UNAUTHORIZED", "Student dashboard login required.", 401);
  await connectDB();
  const student = await StudentModel.findById(user.id).select("studentId dashboardStudentId dashboardSessionVersion").lean().maxTimeMS(8000).exec();
  if (!student || student.dashboardStudentId !== user.identifier || student.dashboardSessionVersion !== user.sessionVersion || typeof user.sessionVersion !== "number" || !Number.isSafeInteger(user.sessionVersion) || user.sessionVersion < 0) throw new WeeklyAssessmentServiceError("SESSION_REVOKED", "Sign in again.", 401);
  if (typeof student.studentId !== "string" || !/^[A-Za-z0-9_.:-]{1,150}$/.test(student.studentId)) throw new WeeklyAssessmentServiceError("INVALID_STUDENT", "Student identity unavailable.", 403);
  return { id: new Types.ObjectId(user.id), studentId: student.studentId };
}

function weeklyResponse(attempt: ReturnType<typeof serializeWeeklyAssessmentAttempt>, activity?: AnyRecord) {
  const active = attempt.status === "in-progress" && attempt.remainingSeconds > 0;
  const finalized = attempt.status === "submitted" || attempt.status === "expired";
  return { ...attempt, scope: "weekly", active, expired: attempt.status === "expired", resultFinalized: finalized, evaluationMode: "score-only", passingCriteriaEnabled: false, wrongAnswers: finalized ? attempt.incorrectAnswers : null, completionIndependentOfScore: true, deadline: attempt.expiresAt, resultEndpoint: finalized ? `/api/student/assessment/result?scope=weekly&attemptId=${encodeURIComponent(cleanText(attempt.attemptId))}` : null, ...(activity ? { activity } : {}) };
}

async function weeklyActivity(request: NextRequest, attemptId: string, event: EventType): Promise<NextResponse> {
  const identity = await weeklyIdentity(request);
  const current = await getWeeklyAssessmentAttempt(identity.studentId, attemptId);
  if (current.status !== "in-progress" || current.remainingSeconds <= 0) return fail("This assessment attempt is no longer active.", "ATTEMPT_NOT_ACTIVE", 409);
  if (event !== "tab-switch" && event !== "fullscreen-exit") return fail("This event is not supported for weekly assessments.", "INVALID_EVENT", 400);
  const model = await getWeeklyAssessmentAttemptModel();
  const assessmentModel = await getWeeklyAssessmentModel();
  for (let retry = 0; retry < 3; retry++) {
    const attempt = await model.findOne({ studentId: identity.id, attemptId }).select("+answerKey").maxTimeMS(8000).exec();
    if (!attempt) return fail("Assessment attempt was not found.", "ATTEMPT_NOT_FOUND", 404);
    const expiresAt = safeDate(attempt.expiresAt);
    if (attempt.status !== "in-progress" || !expiresAt || expiresAt.getTime() <= Date.now() || !isWeeklyAssessmentSaturday(new Date())) return fail("The assessment is no longer active.", "ATTEMPT_NOT_ACTIVE", 409);
    if (!await assessmentModel.exists({ _id: attempt.assessmentId, status: "published", isLocked: false, scheduleMode: "enrollment", assessmentType: "mcq", version: attempt.assessmentVersion, domainKey: attempt.domainKey, eligiblePlanCodes: attempt.planCode }).maxTimeMS(8000)) return fail("Assessment is locked.", "ASSESSMENT_LOCKED", 409);
    const field = event === "tab-switch" ? "tabSwitches" : "fullscreenExits";
    const activityCount = Number(attempt[field]) || 0;
    if (activityCount >= WEEKLY_ASSESSMENT_LIMITS.MAX_VIOLATIONS) return fail("Activity limit reached.", "ACTIVITY_LIMIT_REACHED", 409);
    const verified = await getWeeklyAssessmentAttempt(identity.studentId, attemptId);
    if (verified.status !== "in-progress" || verified.remainingSeconds <= 0 || verified.planCode !== attempt.planCode || verified.domainKey !== attempt.domainKey || !isWeeklyAssessmentSaturday(new Date())) return fail("Assessment is no longer active.", "ATTEMPT_NOT_ACTIVE", 409);
    attempt.set(field, activityCount + 1);
    try {
      await attempt.save();
      const refreshed = await getWeeklyAssessmentAttempt(identity.studentId, attemptId);
      return ok({ attempt: weeklyResponse(refreshed, { tabSwitches: refreshed.tabSwitches, fullscreenExitCount: refreshed.fullscreenExits }) }, "Assessment activity recorded successfully.");
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "VersionError") throw error;
    }
  }
  return fail("Assessment changed concurrently. Please retry.", "VERSION_CONFLICT", 409);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") return fail("Request origin rejected.", "CROSS_ORIGIN_REQUEST", 403);
    if (request.headers.has("origin") && !sameOrigin(request)) return fail("Request origin rejected.", "CROSS_ORIGIN_REQUEST", 403);
    const params = request.nextUrl.searchParams;
    if (Array.from(params.keys()).some(key => !["attemptId", "scope"].includes(key)) || params.getAll("attemptId").length !== 1 || params.getAll("scope").length > 1) return fail("Invalid query parameters.", "INVALID_QUERY", 400);
    const attemptId = validAttemptId(params.get("attemptId"));
    const scope = params.get("scope") ?? (request.cookies.has(STUDENT_DASHBOARD_AUTH_COOKIE_NAME) && WEEKLY_ID.test(attemptId) ? "weekly" : "entry");
    if (scope !== "weekly" && scope !== "entry") return fail("Invalid assessment scope.", "INVALID_SCOPE", 400);
    if (scope === "weekly") {
      if (!WEEKLY_ID.test(attemptId)) return fail("Invalid attempt ID.", "ATTEMPT_ID_REQUIRED", 400);
      const identity = await weeklyIdentity(request);
      return ok({ attempt: weeklyResponse(await getWeeklyAssessmentAttempt(identity.studentId, attemptId.toLowerCase())) }, "Assessment attempt retrieved successfully.");
    }
    const auth = await authenticateStudent(request);
    if (!auth.valid) return auth.response;

    if (!attemptId) {
      return fail("A valid attemptId query parameter is required.", "ATTEMPT_ID_REQUIRED", 400);
    }

    const attempt = await findStudentAttempt(attemptId, auth.studentId);

    if (!attempt) {
      return fail("Assessment attempt was not found.", "ATTEMPT_NOT_FOUND", 404);
    }

    return ok(
      { attempt: serializeAttempt(attempt) },
      "Assessment attempt status retrieved successfully.",
    );
  } catch (error) {
    if (error instanceof WeeklyAssessmentServiceError || error instanceof WeeklyAssessmentAttemptError) {
      const raw = error instanceof WeeklyAssessmentServiceError ? error.status : error.statusCode;
      const status = Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : 500;
      return fail(status >= 500 ? "Assessment service temporarily unavailable." : error.message, status >= 500 ? "SERVICE_UNAVAILABLE" : error.code, status);
    }
    console.error("[student/assessment/attempt] GET failed", {
      name: error instanceof Error ? error.name : "UnknownError",
      code: isRecord(error) ? cleanText(error.code, 40) : "",
    });
    return fail("Unable to retrieve assessment attempt. Please try again.", "ATTEMPT_READ_FAILED", 500);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    if (!sameOrigin(request)) {
      return fail("Cross-origin requests are not allowed.", "CROSS_ORIGIN_REQUEST", 403);
    }

    if (request.nextUrl.search) return fail("Unsupported query parameters.", "INVALID_QUERY", 400);
    const encoding = request.headers.get("content-encoding");
    if (encoding && encoding.toLowerCase() !== "identity") return fail("Unsupported content encoding.", "UNSUPPORTED_CONTENT_ENCODING", 415);
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.split(";")[0].trim().toLowerCase() !== "application/json") {
      return fail("Content-Type must be application/json.", "UNSUPPORTED_CONTENT_TYPE", 415);
    }

    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader !== null && !/^\d+$/.test(contentLengthHeader)) return fail("Invalid Content-Length header.", "INVALID_CONTENT_LENGTH", 400);
    const declaredLength = contentLengthHeader === null ? null : Number(contentLengthHeader);
    if (declaredLength !== null && (!Number.isSafeInteger(declaredLength) || declaredLength < 0)) {
      return fail("Invalid Content-Length header.", "INVALID_CONTENT_LENGTH", 400);
    }

    if (declaredLength !== null && declaredLength > MAX_BODY_BYTES) {
      return fail("Request body is too large.", "REQUEST_TOO_LARGE", 413);
    }

    if (!request.body) return fail("A JSON body is required.", "INVALID_BODY", 400);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => undefined);
          return fail("Request body is too large.", "REQUEST_TOO_LARGE", 413);
        }
        chunks.push(value);
      }
    } catch {
      return fail("Request body could not be read.", "INVALID_BODY", 400);
    } finally {
      reader.releaseLock();
    }
    if (declaredLength !== null && declaredLength !== size) return fail("Invalid content length.", "INVALID_CONTENT_LENGTH", 400);
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      return fail("A valid JSON request body is required.", "INVALID_JSON", 400);
    }

    if (!isRecord(body)) {
      return fail("Request body must be a JSON object.", "INVALID_BODY", 400);
    }

    const allowedKeys = new Set(["attemptId", "event", "scope"]);
    if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
      return fail("The request contains unsupported fields.", "UNSUPPORTED_PAYLOAD", 400);
    }

    const attemptId = validAttemptId(body.attemptId);
    const event = (typeof body.event === "string" ? body.event : "") as EventType;

    if (!attemptId || attemptId.length < 16) {
      return fail("A valid attemptId is required.", "ATTEMPT_ID_REQUIRED", 400);
    }

    if (!Object.prototype.hasOwnProperty.call(EVENT_FIELDS, event)) {
      return fail("Event must be tab-switch, fullscreen-exit, copy, paste or shortcut.", "INVALID_EVENT", 400);
    }

    const scope = body.scope ?? (request.cookies.has(STUDENT_DASHBOARD_AUTH_COOKIE_NAME) && WEEKLY_ID.test(attemptId) ? "weekly" : "entry");
    if (scope !== "weekly" && scope !== "entry") return fail("Invalid assessment scope.", "INVALID_SCOPE", 400);
    if (scope === "weekly") {
      if (!WEEKLY_ID.test(attemptId)) return fail("Invalid attempt ID.", "ATTEMPT_ID_REQUIRED", 400);
      return await weeklyActivity(request, attemptId.toLowerCase(), event);
    }
    const auth = await authenticateStudent(request);
    if (!auth.valid) return auth.response;
    const Attempt = await getAssessmentAttemptModel();
    const field = EVENT_FIELDS[event];
    const now = new Date();

    const updated = await Attempt.findOneAndUpdate(
      {
        attemptId,
        studentId: auth.studentId,
        status: ACTIVE_STATUS,
        currentPhase: "mcq",
        finalDeadline: { $gt: now },
        [field]: { $lt: MAX_COUNTER },
      },
      {
        $inc: { [field]: 1 },
        $max: { lastActivityAt: now },
      },
      {
        new: true,
        projection: "attemptId status currentPhase startedAt finalDeadline lastActivityAt tabSwitches fullscreenExitCount copyAttempts pasteAttempts shortcutAttempts",
        runValidators: true,
      },
    )
      .lean()
      .exec();

    if (!updated) {
      const existing = await Attempt.findOne({
        attemptId,
        studentId: auth.studentId,
      })
        .select("status currentPhase finalDeadline")
        .lean()
        .exec() as unknown as AnyRecord | null;

      if (!existing) {
        return fail("Assessment attempt was not found.", "ATTEMPT_NOT_FOUND", 404);
      }

      if (existing.status !== ACTIVE_STATUS || existing.currentPhase !== "mcq") {
        return fail("This assessment attempt is no longer active.", "ATTEMPT_NOT_ACTIVE", 409);
      }

      if (!safeDate(existing.finalDeadline) || (safeDate(existing.finalDeadline) as Date) <= now) {
        return fail("The assessment deadline has passed.", "ATTEMPT_EXPIRED", 409);
      }

      return fail("The activity counter has reached its maximum allowed value.", "ACTIVITY_LIMIT_REACHED", 409);
    }

    return ok(
      { attempt: serializeAttempt(updated as unknown as AnyRecord) },
      "Assessment activity recorded successfully.",
    );
  } catch (error) {
    if (error instanceof WeeklyAssessmentServiceError || error instanceof WeeklyAssessmentAttemptError) {
      const raw = error instanceof WeeklyAssessmentServiceError ? error.status : error.statusCode;
      const status = Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : 500;
      return fail(status >= 500 ? "Assessment service temporarily unavailable." : error.message, status >= 500 ? "SERVICE_UNAVAILABLE" : error.code, status);
    }
    console.error("[student/assessment/attempt] POST failed", {
      name: error instanceof Error ? error.name : "UnknownError",
      code: isRecord(error) ? cleanText(error.code, 40) : "",
    });
    return fail("Unable to record assessment activity. Please try again.", "ATTEMPT_ACTIVITY_FAILED", 500);
  }
}

export function PUT(): NextResponse {
  return fail("Method not allowed.", "METHOD_NOT_ALLOWED", 405);
}

export const HEAD = PUT;
export const PATCH = PUT;
export const DELETE = PUT;

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: { Allow: "GET, POST, OPTIONS", "Cache-Control": "no-store" } });
}
