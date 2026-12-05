import "server-only";

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { ASSESSMENT_CONSTANTS as C, getAssessmentAttemptModel } from "@/models/AssessmentAttempt";
import { POST as studentAssessmentPost } from "@/app/api/student/assessment/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 100_000;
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
  if (source === null) return request.headers.get("sec-fetch-site") === "same-origin";
  try {
    return new URL(source).origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}


class PayloadError extends Error {
  constructor(public code: string, public status: number, message: string) {
    super(message);
  }
}

async function readBody(request: NextRequest): Promise<RecordValue> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) {
    throw new PayloadError("INVALID_CONTENT_LENGTH", 400, "Invalid Content-Length.");
  }
  if (length !== null && Number(length) > MAX_BODY_BYTES) {
    throw new PayloadError("PAYLOAD_TOO_LARGE", 413, "Submission payload is too large.");
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new PayloadError("UNSUPPORTED_MEDIA_TYPE", 415, "Content-Type must be application/json.");
  }
  if (!request.body) throw new PayloadError("INVALID_JSON", 400, "A JSON body is required.");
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
        throw new PayloadError("PAYLOAD_TOO_LARGE", 413, "Submission payload is too large.");
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const parsed: unknown = JSON.parse(raw);
    if (!record(parsed)) throw new Error("INVALID_BODY");
    return parsed;
  } catch (error) {
    if (error instanceof PayloadError) throw error;
    throw new PayloadError("INVALID_JSON", 400, "Invalid JSON request body.");
  } finally {
    reader.releaseLock();
  }
}

function string(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function invalidAnswers(): never {
  throw new PayloadError("INVALID_ANSWERS", 400, "Invalid or duplicate assessment answers.");
}

function normalizeAnswers(body: RecordValue, questions: unknown): { questionId: string; answer: string }[] {
  const sources = ["answers", "responses", "submissions"].filter(key => body[key] !== undefined);
  if (sources.length !== 1) return invalidAnswers();
  const raw = body[sources[0]];
  const entries: [unknown, unknown][] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!record(item)) return invalidAnswers();
      entries.push([item.questionId ?? item.id, item]);
    }
  } else if (record(raw)) {
    entries.push(...Object.entries(raw));
  } else return invalidAnswers();
  if (entries.length > C.MCQ_COUNT || !Array.isArray(questions)) return invalidAnswers();
  const optionsById = new Map<string, unknown[]>();
  for (const question of questions) {
    if (record(question) && Array.isArray(question.options)) optionsById.set(string(question.questionId), question.options);
  }
  const seen = new Set<string>();
  const answers: { questionId: string; answer: string }[] = [];
  for (const [id, item] of entries) {
    const questionId = string(id);
    const options = optionsById.get(questionId);
    if (!questionId || questionId.length > 256 || seen.has(questionId) || !options || options.length !== 4) return invalidAnswers();
    seen.add(questionId);
    const value = record(item) ? item.answer ?? item.selectedOption ?? item.selectedAnswer ?? item.optionId ?? item.value : item;
    if (typeof value !== "string" || value.length > 5000) return invalidAnswers();
    const rawAnswer = value.trim();
    if (!rawAnswer) continue;
    let answer = rawAnswer.toUpperCase();
    if (!/^[A-D]$/.test(answer)) {
      if (/^[0-3]$/.test(rawAnswer)) answer = String.fromCharCode(65 + Number(rawAnswer));
      else {
        const matches = options.map((option, index) => string(option) === rawAnswer ? index : -1).filter(index => index >= 0);
        if (matches.length !== 1) return invalidAnswers();
        answer = String.fromCharCode(65 + matches[0]);
      }
    }
    answers.push({ questionId, answer });
  }
  return answers;
}

function iso(value: unknown): string | null {
  const date = value instanceof Date ? value : new Date(string(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = `assessment-submit-${randomUUID()}`;
  try {
    if (!sameOrigin(request)) return fail("Cross-origin submission is not allowed.", "CROSS_ORIGIN_REQUEST", 403);
    const token = request.cookies.get(STUDENT_AUTH_COOKIE_NAME)?.value;
    const user = token ? await verifyAuthToken(token) : null;
    if (!user || user.role !== "student" || user.sessionType !== "student" || !/^[a-f0-9]{24}$/i.test(user.id)) {
      return fail("A valid student session is required.", "AUTH_REQUIRED", 401);
    }
    const body = await readBody(request);
    const allowed = new Set(["attemptId", "answers", "responses", "submissions", "autoSubmitted", "submittedBy", "action", "tabSwitches", "fullscreenExitCount", "copyAttempts", "pasteAttempts", "shortcutAttempts"]);
    if (Object.keys(body).some(key => !allowed.has(key)) || (body.action !== undefined && body.action !== "submit")) {
      return fail("Unsupported submission fields.", "INVALID_SUBMISSION_PAYLOAD", 400);
    }
    const attemptId = string(body.attemptId);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(attemptId)) return fail("A valid attempt ID is required.", "INVALID_ATTEMPT_ID", 400);
    if ((body.autoSubmitted !== undefined && typeof body.autoSubmitted !== "boolean") || (body.submittedBy !== undefined && body.submittedBy !== "student" && body.submittedBy !== "system") || (body.autoSubmitted !== undefined && body.submittedBy !== undefined && body.autoSubmitted !== (body.submittedBy === "system"))) {
      return fail("Invalid submission flag.", "INVALID_SUBMISSION_FLAG", 400);
    }
    const Attempt = await getAssessmentAttemptModel();
    const filter = { attemptId, studentId: new mongoose.Types.ObjectId(user.id) };
    const attempt = await Attempt.findOne(filter).select("questions.questionId questions.options status").lean().exec();
    if (!attempt) return fail("Assessment attempt was not found.", "ATTEMPT_NOT_FOUND", 404);
    const answers = ["passed", "failed", "expired"].includes(String(attempt.status)) ? [] : normalizeAnswers(body, attempt.questions);
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    headers.delete("transfer-encoding");
    headers.set("content-type", "application/json");
    const delegated = new NextRequest(request.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "submit", attemptId, answers, autoSubmitted: body.autoSubmitted === true || body.submittedBy === "system" }),
    });
    const result = await studentAssessmentPost(delegated);
    if (!result.ok) return result;
    const payload: unknown = await result.json();
    if (!record(payload) || payload.success !== true || !record(payload.data) || !record(payload.data.result)) {
      return fail("Invalid assessment service response.", "ASSESSMENT_RESPONSE_INVALID", 502);
    }
    const outcome = payload.data.result;
    const internship = record(outcome.internship) ? outcome.internship : {};
    const saved = await Attempt.findOne(filter).select("status passed totalScore mcqScore percentage mcqAnswers submittedAt evaluatedAt resultDeclaredAt").lean().exec();
    if (!saved || !["passed", "failed", "expired"].includes(String(saved.status))) {
      return fail("Assessment result is pending.", "RESULT_PENDING", 409);
    }
    const score = Number(saved.totalScore);
    if (!Number.isFinite(score) || score < 0 || score > C.TOTAL_MARKS) return fail("Invalid assessment result.", "INVALID_RESULT", 500);
    const passed = saved.status === "passed" && saved.passed === true && score >= C.PASSING_MARKS;
    const unlocked = passed && internship.selectionAllowed === true;
    const status = String(saved.status);
    return json({
      success: true,
      message: payload.message,
      status,
      data: {
        attemptId,
        assessment: {
          totalQuestions: C.MCQ_COUNT,
          answeredQuestions: Array.isArray(saved.mcqAnswers) ? saved.mcqAnswers.length : 0,
          correctAnswers: score / C.MCQ_MARKS_PER_QUESTION,
          totalMarks: C.TOTAL_MARKS,
          passingMarks: C.PASSING_MARKS,
          score,
          mcqScore: Number(saved.mcqScore),
          codingScore: 0,
          percentage: Math.round(score / C.TOTAL_MARKS * 10000) / 100,
          result: status,
          passed,
          failed: status === "failed",
          submittedAt: iso(saved.submittedAt),
          evaluatedAt: iso(saved.evaluatedAt),
          resultDeclaredAt: iso(saved.resultDeclaredAt),
        },
        result: outcome,
        internship,
        eligibility: {
          assessmentPassed: passed,
          internshipEligible: unlocked,
          internshipSelectionUnlocked: unlocked,
          selectionDeadlineAt: internship.selectionDeadlineAt ?? null,
          remainingSeconds: internship.remainingSeconds ?? 0,
          selectionWindowExpired: internship.selectionWindowExpired === true,
          paymentRequired: internship.paymentRequired === true,
          operationsApprovalRequired: true,
        },
        nextStep: unlocked || (passed && Boolean(internship.selectedPlanCode)) ? "/student/internships" : "/student/dashboard",
      },
      meta: { requestId, serverTime: new Date().toISOString() },
    });
  } catch (error) {
    if (error instanceof PayloadError) return fail(error.message, error.code, error.status);
    console.error("[assessment/submit]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return fail("Unable to submit the assessment. Please retry or contact support.", "ASSESSMENT_SUBMIT_FAILED", 500);
  }
}

export async function GET() { return fail("Method not allowed. Use POST.", "METHOD_NOT_ALLOWED", 405); }
export async function PUT() { return GET(); }
export async function PATCH() { return GET(); }
export async function DELETE() { return GET(); }
export async function OPTIONS() { return new NextResponse(null, { status: 204, headers: HEADERS }); }
export async function HEAD() { return new NextResponse(null, { status: 405, headers: HEADERS }); }
