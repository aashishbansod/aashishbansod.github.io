import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import StudentModel from "@/models/Student";
import { submitWeeklyAssessment, WeeklyAssessmentServiceError } from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16384;
const ATTEMPT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const QUESTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
type Answer = { questionId: string; selectedOptionIndex: number | null };
const OBJECT_ID = /^[a-f0-9]{24}$/i;

class RequestError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number) {
    super(message);
  }
}

function headers(requestId: string) {
  return {
    "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    "Pragma": "no-cache",
    "Vary": "Cookie, Origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Request-Id": requestId,
    "Allow": "POST, OPTIONS"
  };
}

function fail(code: string, message: string, status: number): never {
  throw new RequestError(code, message, status);
}

function verifyOrigin(request: NextRequest) {
  const allowed = new Set<string>();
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

async function readSubmission(request: NextRequest): Promise<{ attemptId: string; answers: Answer[] }> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") fail("UNSUPPORTED_CONTENT_TYPE", "Content-Type must be application/json.", 415);
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length)) fail("INVALID_CONTENT_LENGTH", "Invalid content length.", 400);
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
  const submittedAnswers = body.answers === undefined ? [] : body.answers;
  if (!Array.isArray(submittedAnswers) || submittedAnswers.length > 30) return fail("INVALID_ANSWERS", "Provide at most 30 answers.", 400);
  const seen = new Set<string>();
  const answers: Answer[] = [];
  for (const value of submittedAnswers as unknown[]) {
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

async function authenticate(request: NextRequest): Promise<string> {
  const cookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value) return fail("UNAUTHORIZED", "Student login required.", 401);
  const user = await verifyAuthToken(cookies[0].value);
  if (!user || user.role !== "student" || user.sessionType !== "student" || typeof user.id !== "string" || !OBJECT_ID.test(user.id)) return fail("INVALID_SESSION", "Invalid student session.", 401);
  await connectDB();
  const student = await StudentModel.findById(user.id).select("studentId isActive accountLocked lockedUntil dashboardLoginEnabled dashboardStatus applicationStatus adminApprovalStatus journeyExpired journeyExpiresAt credentialsExpiresAt internshipStatus studentOpsApprovalStatus").lean().exec() as unknown as Record<string, unknown> | null;
  if (!student) return fail("INVALID_SESSION", "Invalid student session.", 401);
  if (student.isActive !== true || student.accountLocked === true || student.dashboardLoginEnabled !== true || student.dashboardStatus !== "active" || student.applicationStatus !== "approved" || student.adminApprovalStatus !== "approved" || student.studentOpsApprovalStatus !== "approved" || student.internshipStatus !== "active" || student.journeyExpired === true) fail("ACCESS_DENIED", "Active approved internship access required.", 403);
  for (const value of [student.journeyExpiresAt, student.credentialsExpiresAt]) {
    if (value == null) continue;
    const expiry = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
    if (!Number.isFinite(expiry) || expiry <= Date.now()) fail("ACCESS_EXPIRED", "Student access has expired.", 403);
  }
  if (typeof student.studentId !== "string" || !/^[A-Za-z0-9_.:-]{1,150}$/.test(student.studentId)) return fail("INVALID_STUDENT", "Student identity is unavailable.", 403);
  return student.studentId;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    verifyOrigin(request);
    const { attemptId, answers } = await readSubmission(request);
    const studentId = await authenticate(request);
    const attempt = await submitWeeklyAssessment(studentId, attemptId, answers);
    if (attempt.status !== "submitted" && attempt.status !== "expired") fail("SUBMISSION_CONFLICT", "Assessment is not finalized. Refresh and retry.", 409);
    const result = {
      attemptId: attempt.attemptId,
      assessmentId: attempt.assessmentId,
      status: attempt.status,
      obtainedMarks: attempt.obtainedMarks,
      totalMarks: attempt.totalMarks,
      passingMarks: attempt.passingMarks,
      percentage: attempt.percentage,
      passed: attempt.passed
    };
    return NextResponse.json({ success: true, message: attempt.status === "expired" ? "Time expired. Previously saved answers were evaluated." : "Assessment submitted and evaluated successfully.", data: { scope: "weekly", finalized: true, attempt, result, serverTime: new Date().toISOString() }, requestId }, { status: 200, headers: headers(requestId) });
  } catch (error) {
    if (error instanceof RequestError || error instanceof WeeklyAssessmentServiceError) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      const message = status >= 500 ? "Assessment service temporarily unavailable." : error.message;
      return NextResponse.json({ success: false, code: error.code, message, error: { code: error.code, message }, requestId }, { status, headers: headers(requestId) });
    }
    console.error("[WEEKLY_ASSESSMENT_SUBMIT]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ success: false, code: "ASSESSMENT_SERVICE_ERROR", message: "Assessment service temporarily unavailable.", requestId }, { status: 500, headers: headers(requestId) });
  }
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers(randomUUID()) });
}
