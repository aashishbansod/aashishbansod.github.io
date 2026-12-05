import "server-only";

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ASSESSMENT_CONSTANTS as C } from "@/models/AssessmentAttempt";
import { POST as studentAssessmentPost } from "@/app/api/student/assessment/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 16 * 1024;
const HEADERS = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie, Origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  Allow: "POST, OPTIONS",
};

type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(value: unknown, status = 200): NextResponse {
  return NextResponse.json(value, { status, headers: HEADERS });
}

function fail(message: string, code: string, status: number): NextResponse {
  return json({ success: false, message, code, error: { code, message } }, status);
}

function sameOrigin(request: NextRequest): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const source = request.headers.get("origin") ?? request.headers.get("referer");
  if (source === null) return true;
  try {
    return new URL(source).origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}

async function validateBody(request: NextRequest): Promise<NextResponse | null> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) {
    return fail("Invalid Content-Length.", "INVALID_CONTENT_LENGTH", 400);
  }
  if (length !== null && Number(length) > MAX_BODY_BYTES) {
    return fail("Request body is too large.", "REQUEST_TOO_LARGE", 413);
  }
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let raw = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return fail("Request body is too large.", "REQUEST_TOO_LARGE", 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch {
    return fail("Invalid request body.", "INVALID_BODY", 400);
  } finally {
    reader.releaseLock();
  }
  if (!raw.trim()) return null;
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return fail("Content-Type must be application/json.", "UNSUPPORTED_CONTENT_TYPE", 415);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail("Invalid JSON request body.", "INVALID_JSON", 400);
  }
  if (!record(body) || Object.keys(body).some(key => !["action", "assessmentConfig"].includes(key)) || (body.action !== undefined && body.action !== "start")) {
    return fail("Invalid assessment start payload.", "INVALID_START_PAYLOAD", 400);
  }
  if (body.assessmentConfig !== undefined && !record(body.assessmentConfig)) {
    return fail("Invalid assessment configuration.", "INVALID_ASSESSMENT_CONFIG", 400);
  }
  return null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = `assessment-start-${randomUUID()}`;
  try {
    if (!sameOrigin(request)) return fail("Cross-origin requests are not allowed.", "CROSS_ORIGIN_REQUEST_BLOCKED", 403);
    const invalid = await validateBody(request);
    if (invalid) return invalid;
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    headers.delete("transfer-encoding");
    headers.set("content-type", "application/json");
    const delegated = new NextRequest(request.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "start" }),
    });
    const result = await studentAssessmentPost(delegated);
    if (!result.ok) return result;
    const payload: unknown = await result.json();
    if (!record(payload) || payload.success !== true || !record(payload.data)) {
      return fail("Invalid assessment service response.", "ASSESSMENT_RESPONSE_INVALID", 502);
    }
    const source = payload.data;
    if (!record(source.attempt)) {
      return json({ ...payload, resumed: false, meta: { requestId, serverTime: new Date().toISOString() } }, result.status);
    }
    const attempt = source.attempt;
    const assessment = record(source.assessment) ? source.assessment : {};
    const startedAt = typeof attempt.startedAt === "string" ? attempt.startedAt : "";
    const deadline = typeof attempt.deadline === "string" ? attempt.deadline : "";
    const startMs = Date.parse(startedAt);
    const endMs = Date.parse(deadline);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs - startMs !== C.TOTAL_DURATION_SECONDS * 1000 || typeof attempt.attemptId !== "string" || !Array.isArray(attempt.questions) || attempt.questions.length !== C.MCQ_COUNT) {
      return fail("The assessment attempt requires administrative review.", "INVALID_ATTEMPT_STATE", 409);
    }
    const now = Date.now();
    if (endMs <= now || attempt.status !== "in-progress") {
      return fail("Refresh the assessment to retrieve its latest status.", "ATTEMPT_STATE_CHANGED", 409);
    }
    const remainingSeconds = Math.max(0, Math.ceil((endMs - now) / 1000));
    const resumed = result.status !== 201;
    const data = {
      attemptId: attempt.attemptId,
      assessmentId: assessment.id ?? "",
      domain: assessment.domain ?? "",
      internshipTrack: assessment.domain ?? "",
      status: attempt.status,
      currentPhase: "mcq",
      questions: attempt.questions,
      answers: Array.isArray(attempt.answers) ? attempt.answers : [],
      startedAt,
      deadline,
      finalDeadline: deadline,
      remainingSeconds,
      totalDurationMinutes: C.TOTAL_DURATION_MINUTES,
      totalQuestions: C.MCQ_COUNT,
      totalMarks: C.TOTAL_MARKS,
      passingMarks: C.PASSING_MARKS,
      passingScore: C.PASSING_MARKS,
      mcq: { count: C.MCQ_COUNT, marksPerQuestion: C.MCQ_MARKS_PER_QUESTION, totalMarks: C.MCQ_TOTAL_MARKS, durationMinutes: C.MCQ_DURATION_MINUTES, startedAt, deadline, remainingSeconds },
      coding: { count: 0, marksPerQuestion: 0, totalMarks: 0, durationMinutes: 0, startedAt: deadline, deadline, remainingSeconds: 0 },
    };
    return json({ success: true, message: payload.message, data, attemptId: data.attemptId, questions: data.questions, assessment: data, resumed, meta: { requestId, resumed, serverTime: new Date(now).toISOString(), authenticated: true } }, result.status);
  } catch (error) {
    console.error("[assessment/start]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return fail("Unable to start the assessment. Please retry or contact support.", "ASSESSMENT_START_FAILED", 500);
  }
}

export async function GET() { return fail("Method not allowed. Use POST.", "METHOD_NOT_ALLOWED", 405); }
export async function PUT() { return GET(); }
export async function PATCH() { return GET(); }
export async function DELETE() { return GET(); }
export async function OPTIONS() { return new NextResponse(null, { status: 204, headers: HEADERS }); }
export async function HEAD() { return new NextResponse(null, { status: 405, headers: HEADERS }); }
