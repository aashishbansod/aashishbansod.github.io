import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, getVerifiedStudentDashboardFromToken, verifyAccessToken } from "@/lib/auth";
import StudentModel from "@/models/Student";
import { saveWeeklyAssessmentAnswers, WeeklyAssessmentServiceError } from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 16384;
const ATTEMPT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const QUESTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
type Answer = { questionId: string; selectedOptionIndex: number | null };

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
    "Vary": "Cookie, Origin, Sec-Fetch-Site",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Request-Id": requestId,
    "Allow": "POST, OPTIONS"
  };
}

function fail(code: string, message: string, status: number): never {
  throw new RequestError(code, message, status);
}

function verifyOrigin(request: NextRequest) {
  const allowed = new Set<string>(["https://cncareers.me", "https://www.cncareers.me"]);
  if (request.nextUrl.search) fail("INVALID_QUERY", "Unsupported query parameters.", 400);
  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:")) allowed.add(url.origin);
    } catch { continue; }
  }
  if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) allowed.add(request.nextUrl.origin);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || !allowed.has(origin) || (site !== null && site !== "same-origin")) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
}

async function readAnswers(request: NextRequest): Promise<{ attemptId: string; answers: Answer[] }> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") fail("UNSUPPORTED_CONTENT_TYPE", "Content-Type must be application/json.", 415);
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") fail("UNSUPPORTED_ENCODING", "Unsupported content encoding.", 415);
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length))) fail("INVALID_CONTENT_LENGTH", "Invalid content length.", 400);
    if (Number(length) > MAX_BODY_BYTES) fail("REQUEST_TOO_LARGE", "Request body is too large.", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) return fail("INVALID_BODY", "Request body is required.", 400);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        fail("REQUEST_TOO_LARGE", "Request body is too large.", 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    if (length !== null && bytes !== Number(length)) fail("INVALID_CONTENT_LENGTH", "Request length mismatch.", 400);
  } catch (error) {
    if (error instanceof RequestError) throw error;
    return fail("INVALID_BODY", "Request body could not be read.", 400);
  } finally { reader.releaseLock(); }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return fail("INVALID_JSON", "Invalid JSON body.", 400); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("INVALID_BODY", "Expected a JSON object.", 400);
  const body = parsed as Record<string, unknown>;
  if (Object.keys(body).some(key => !["attemptId", "scope", "answers"].includes(key))) fail("INVALID_FIELDS", "Unsupported request fields.", 400);
  if (body.scope !== undefined && body.scope !== "weekly") fail("INVALID_SCOPE", "This endpoint is for weekly assessments only.", 400);
  if (typeof body.attemptId !== "string" || !ATTEMPT_ID.test(body.attemptId)) return fail("INVALID_ATTEMPT_ID", "A valid attempt ID is required.", 400);
  if (!Array.isArray(body.answers) || body.answers.length < 1 || body.answers.length > 30) return fail("INVALID_ANSWERS", "Provide between 1 and 30 answers.", 400);
  const seen = new Set<string>();
  const answers: Answer[] = [];
  for (const value of body.answers as unknown[]) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return fail("INVALID_ANSWER", "Invalid answer.", 400);
    const answer = value as Record<string, unknown>;
    if (Object.keys(answer).some(key => key !== "questionId" && key !== "selectedOptionIndex")) fail("INVALID_FIELDS", "Unsupported answer fields.", 400);
    const { questionId, selectedOptionIndex } = answer;
    if (typeof questionId !== "string" || !QUESTION_ID.test(questionId) || seen.has(questionId)) return fail("INVALID_QUESTION", "Invalid or duplicate question ID.", 400);
    if (selectedOptionIndex !== null && (typeof selectedOptionIndex !== "number" || !Number.isInteger(selectedOptionIndex) || selectedOptionIndex < 0 || selectedOptionIndex > 3)) return fail("INVALID_OPTION", "Select an option from 0 to 3 or null.", 400);
    seen.add(questionId);
    answers.push({ questionId, selectedOptionIndex });
  }
  return { attemptId: body.attemptId.toLowerCase(), answers };
}

async function authenticate(request: NextRequest) {
  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value) return fail("UNAUTHORIZED", "Student dashboard login required.", 401);
  const token = cookies[0].value;
  const session = verifyAccessToken(token);
  if (!session || session.role !== "student" || session.sessionType !== "student-dashboard" || !/^[a-f0-9]{24}$/i.test(session.sub) || typeof session.sessionVersion !== "number" || !Number.isSafeInteger(session.sessionVersion) || session.sessionVersion < 0 || session.exp * 1000 <= Date.now()) return fail("INVALID_SESSION", "Sign in again.", 401);
  const user = await getVerifiedStudentDashboardFromToken(token);
  if (!user || user.role !== "student" || user.sessionType !== "student-dashboard" || user.id !== session.sub || user.identifier !== session.identifier || user.sessionVersion !== session.sessionVersion) return fail("SESSION_REVOKED", "Sign in again.", 401);
  await connectDB();
  const student = await StudentModel.findById(user.id).select("studentId dashboardStudentId dashboardSessionVersion").lean().maxTimeMS(8000).exec();
  if (!student || student.dashboardStudentId !== user.identifier || student.dashboardSessionVersion !== session.sessionVersion || typeof student.studentId !== "string" || !/^[A-Za-z0-9_.:-]{1,150}$/.test(student.studentId)) return fail("SESSION_REVOKED", "Sign in again.", 401);
  return { id: user.id, studentId: student.studentId, identifier: user.identifier, sessionVersion: session.sessionVersion };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    verifyOrigin(request);
    const student = await authenticate(request);
    const { attemptId, answers } = await readAnswers(request);
    const attempt = await saveWeeklyAssessmentAnswers(student.studentId, attemptId, answers);
    const current = await authenticate(request);
    if (current.id !== student.id || current.studentId !== student.studentId || current.identifier !== student.identifier || current.sessionVersion !== student.sessionVersion) fail("AUTHORIZATION_CHANGED", "Sign in again.", 403);
    return NextResponse.json({ success: true, message: attempt.status === "in-progress" ? "Answers saved successfully." : "Attempt is closed; no new answers were accepted.", data: { scope: "weekly", saved: attempt.status === "in-progress", attempt, evaluationMode: "score-only", passingCriteriaEnabled: false, completionIndependentOfScore: true, serverTime: new Date().toISOString() }, requestId }, { status: 200, headers: headers(requestId) });
  } catch (error) {
    if (error instanceof RequestError || error instanceof WeeklyAssessmentServiceError) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      const message = status >= 500 ? "Assessment service temporarily unavailable." : error.message;
      return NextResponse.json({ success: false, code: status >= 500 ? "ASSESSMENT_SERVICE_ERROR" : error.code, message, error: { code: status >= 500 ? "ASSESSMENT_SERVICE_ERROR" : error.code, message }, requestId }, { status, headers: headers(requestId) });
    }
    if (error instanceof Error && ["MongoServerSelectionError", "MongooseServerSelectionError", "MongoNetworkError", "MongoNetworkTimeoutError", "MongoOperationTimeoutError"].includes(error.name)) return NextResponse.json({ success: false, code: "DATABASE_UNAVAILABLE", message: "Assessment service temporarily unavailable.", requestId }, { status: 503, headers: headers(requestId) });
    console.error("[WEEKLY_ASSESSMENT_ANSWER]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ success: false, code: "ASSESSMENT_SERVICE_ERROR", message: "Assessment service temporarily unavailable.", requestId }, { status: 500, headers: headers(requestId) });
  }
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers(randomUUID()) });
}

function methodNotAllowed(): NextResponse {
  const requestId = randomUUID();
  return NextResponse.json({ success: false, code: "METHOD_NOT_ALLOWED", message: "Only POST requests can save answers.", requestId }, { status: 405, headers: headers(requestId) });
}

export const GET = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
