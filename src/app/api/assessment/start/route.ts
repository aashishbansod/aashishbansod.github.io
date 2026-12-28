import "server-only";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import { STUDENT_AUTH_COOKIE_NAME, getVerifiedApplicantFromToken } from "@/lib/auth";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { POST as studentAssessmentPost } from "@/app/api/student/assessment/route";
import { GET as assessmentResultGet } from "@/app/api/assessment/result/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 16384;
const HEADERS = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie, Origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  Allow: "POST, OPTIONS",
};
type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
}
function text(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }
function json(value: unknown, status = 200): NextResponse { return NextResponse.json(value, { status, headers: HEADERS }); }
function fail(message: string, code: string, status: number): NextResponse { return json({ success: false, message, code, error: { code, message } }, status); }
function sameOrigin(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const source = request.headers.get("origin") ?? request.headers.get("referer");
  if (!source) return false;
  try { return new URL(source).origin === request.nextUrl.origin; } catch { return false; }
}
async function validateBody(request: NextRequest): Promise<NextResponse | null> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) return fail("Invalid Content-Length.", "INVALID_CONTENT_LENGTH", 400);
  if (length !== null && Number(length) > MAX_BODY_BYTES) return fail("Request body is too large.", "REQUEST_TOO_LARGE", 413);
  if (request.nextUrl.search) return fail("Unexpected query parameters.", "INVALID_QUERY", 400);
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.trim().toLowerCase() !== "identity") return fail("Unsupported content encoding.", "UNSUPPORTED_ENCODING", 415);
  if (!request.body) return length !== null && Number(length) !== 0 ? fail("Request length mismatch.", "INVALID_CONTENT_LENGTH", 400) : null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let raw = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) { await reader.cancel().catch(() => undefined); return fail("Request body is too large.", "REQUEST_TOO_LARGE", 413); }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch { return fail("Invalid request body.", "INVALID_BODY", 400); }
  finally { reader.releaseLock(); }
  if (length !== null && size !== Number(length)) return fail("Request length mismatch.", "INVALID_CONTENT_LENGTH", 400);
  if (!raw.length) return null;
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return fail("Content-Type must be application/json.", "UNSUPPORTED_CONTENT_TYPE", 415);
  try {
    const value: unknown = JSON.parse(raw);
    const body = record(value);
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(body).some(key => key !== "action") || (body.action !== undefined && body.action !== "start")) return fail("Only the start action is accepted. Assessment configuration is controlled by Main Admin.", "INVALID_START_PAYLOAD", 400);
  } catch { return fail("Invalid JSON request body.", "INVALID_JSON", 400); }
  return null;
}
function internalRequest(request: NextRequest, path: string, method: "GET" | "POST"): NextRequest {
  const url = request.nextUrl.clone();
  url.pathname = path;
  url.search = "";
  if (method === "POST") url.searchParams.set("scope", "selection");
  const headers = new Headers(request.headers);
  headers.set("cache-control", "no-store");
  for (const key of ["x-user-id", "x-user-role", "x-student-id", "x-admin-id", "x-applicant-id", "authorization"]) headers.delete(key);
  for (const key of ["content-length", "content-encoding", "transfer-encoding"]) headers.delete(key);
  headers.set("content-type", "application/json");
  return new NextRequest(url, { method, headers, ...(method === "POST" ? { body: JSON.stringify({ action: "start" }) } : {}) });
}
async function readState(request: NextRequest) {
  const response = await assessmentResultGet(internalRequest(request, "/api/assessment/result", "GET"));
  if (!response.ok) return { response, data: null };
  const payload = record(await response.json());
  if (payload.success !== true || !payload.data || typeof payload.data !== "object" || Array.isArray(payload.data)) return { response: fail("Invalid assessment state.", "ASSESSMENT_RESPONSE_INVALID", 502), data: null };
  return { response, data: record(payload.data) };
}
function domainKey(value: unknown): string { return normalizeAssessmentDomain(text(value)); }
function serializeStart(data: RecordValue, requestId: string, resumed: boolean): NextResponse {
  const assessment = record(data.assessment);
  const student = record(data.student);
  const attempt = record(data.attempt);
  const domain = text(assessment.domain);
  const id = text(assessment.assessmentId ?? assessment.id);
  const threshold = Number(assessment.passingMarks);
  const duration = Number(assessment.durationMinutes);
  const startedAt = text(attempt.startedAt);
  const deadline = text(attempt.deadline);
  const start = Date.parse(startedAt), end = Date.parse(deadline), now = Date.now();
  if (!text(student.studentId) || !text(student.applicationId) || !id || !domainKey(domain) || domainKey(domain) !== domainKey(student.applicationDomain ?? student.internshipTrack ?? student.domain) || !Number.isInteger(threshold) || threshold !== 36 || duration !== 90 || !Number.isFinite(start) || !Number.isFinite(end) || start > now || end - start !== duration * 60000 || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(text(attempt.attemptId)) || attempt.status !== "in-progress") return fail("The assessment attempt requires administrative review.", "INVALID_ATTEMPT_STATE", 409);
  if (end <= now) return fail("Assessment time has expired. Refresh to complete submission.", "ATTEMPT_STATE_CHANGED", 409);
  const questions = (Array.isArray(attempt.questions) ? attempt.questions : []).map(value => {
    const q = record(value);
    return { questionId: text(q.questionId), question: text(q.question), difficulty: text(q.difficulty), order: Number(q.order), options: (Array.isArray(q.options) ? q.options : []).map((value, index) => { const o = record(value); return { id: typeof value === "string" ? String.fromCharCode(65 + index) : text(o.id ?? o.optionId ?? o.key), text: typeof value === "string" ? value.trim() : text(o.text ?? o.label ?? o.value ?? o.option) }; }) };
  });
  if (questions.length !== 90 || new Set(questions.map(q => q.questionId)).size !== 90 || new Set(questions.map(q => q.order)).size !== 90 || ["easy", "medium", "hard"].some(d => questions.filter(q => q.difficulty === d).length !== 30) || questions.some(q => !q.questionId || !q.question || !Number.isSafeInteger(q.order) || q.order < 1 || q.order > 90 || q.options.length !== 4 || new Set(q.options.map(o => o.id)).size !== 4 || q.options.some((o, index) => o.id !== String.fromCharCode(65 + index) || !o.text) || new Set(q.options.map(o => o.text)).size !== 4)) return fail("Invalid published question bank.", "INVALID_QUESTION_BANK", 409);
  if (!Array.isArray(attempt.answers)) return fail("Saved answer state is unavailable. Refresh before continuing.", "INVALID_SAVED_ANSWERS", 409);
  const answers = attempt.answers.map(value => { const a = record(value); return { questionId: text(a.questionId), answer: text(a.answer) }; });
  if (answers.length > 90 || (attempt.answeredCount !== undefined && attempt.answeredCount !== answers.length) || new Set(answers.map(a => a.questionId)).size !== answers.length || answers.some(a => !questions.some(q => q.questionId === a.questionId && q.options.some(o => o.id === a.answer)))) return fail("Invalid saved answers.", "INVALID_SAVED_ANSWERS", 409);
  questions.sort((a, b) => a.order - b.order);
  if (questions.some((q, index) => q.difficulty !== (index < 30 ? "easy" : index < 60 ? "medium" : "hard"))) return fail("Invalid assessment section order.", "INVALID_QUESTION_BANK", 409);
  const safeAttempt = { answeredCount: answers.length, attemptId: text(attempt.attemptId), status: "in-progress", questions, answers, startedAt, deadline, finalDeadline: deadline, remainingSeconds: Math.ceil((end - now) / 1000) };
  const safeAssessment = { id, assessmentId: id, title: text(assessment.title), domain, questionCount: 90, totalQuestions: 90, totalMarks: 90, passingMarks: threshold, passingPercentage: 40, durationMinutes: duration };
  return json({ success: true, data: { student: { studentId: text(student.studentId), applicationId: text(student.applicationId), fullName: text(student.fullName), domain, internshipTrack: domain }, attempt: safeAttempt, assessment: safeAssessment, ...safeAttempt, serverTime: new Date(now).toISOString() }, attempt: safeAttempt, assessment: safeAssessment, resumed, meta: { requestId, resumed, serverTime: new Date(now).toISOString() } }, resumed ? 200 : 201);
}
export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    if (!sameOrigin(request)) return fail("Cross-origin requests are not allowed.", "CROSS_ORIGIN_REQUEST_BLOCKED", 403);
    const tokens = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
    if (tokens.length !== 1 || !tokens[0]?.value || tokens[0].value.length > 8192) return fail("Applicant login required.", "AUTH_REQUIRED", 401);
    const applicant = await getVerifiedApplicantFromToken(tokens[0].value);
    if (!applicant) return fail("Applicant session is invalid or expired.", "AUTH_REQUIRED", 401);
    const invalid = await validateBody(request);
    if (invalid) return invalid;
    const before = await readState(request);
    if (!before.data) return before.response;
    if (before.data.attempt) {
      if (record(before.data.attempt).status !== "in-progress") return fail("This assessment has already ended. Refresh to view your result.", "ATTEMPT_STATE_CHANGED", 409);
      return serializeStart(before.data, requestId, true);
    }
    if (before.data.status !== "not-started") return fail("This assessment cannot be restarted.", "ATTEMPT_STATE_CHANGED", 409);
    if (!(await getVerifiedApplicantFromToken(tokens[0].value))) return fail("Applicant session is invalid or expired.", "AUTH_REQUIRED", 401);
    const result = await studentAssessmentPost(internalRequest(request, "/api/student/assessment", "POST"));
    if (!result.ok) {
      const rejected = record(await result.clone().json().catch(() => null));
      if (result.status !== 409 || rejected.code !== "ATTEMPT_WRITE_CONFLICT") return result;
    }
    const mutation = result.ok ? record(await result.clone().json()) : {};
    const committedId = text(record(mutation.data).attemptId);
    if (result.ok && (mutation.success !== true || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(committedId))) return fail("Assessment start could not be verified. Refresh before retrying.", "ATTEMPT_NOT_VERIFIED", 502);
    const after = await readState(request);
    if (!after.data) return after.response;
    if (!after.data.attempt && !result.ok) return result;
    if (!after.data.attempt) return fail("The selection attempt could not be verified. Refresh or contact support.", "ATTEMPT_NOT_VERIFIED", 409);
    if (committedId && text(record(after.data.attempt).attemptId) !== committedId) return fail("Assessment attempt identity mismatch.", "ATTEMPT_NOT_VERIFIED", 409);
    if (record(after.data.attempt).status !== "in-progress") return fail("This assessment has already ended. Refresh to view your result.", "ATTEMPT_STATE_CHANGED", 409);
    if (!(await getVerifiedApplicantFromToken(tokens[0].value))) return fail("Applicant session is invalid or expired.", "AUTH_REQUIRED", 401);
    return serializeStart(after.data, requestId, result.status !== 201);
  } catch (error) {
    console.error("[assessment/start]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return fail("Unable to start the assessment. Please retry or contact support.", "ASSESSMENT_START_FAILED", 500);
  }
}
export async function GET() { return fail("Method not allowed. Use POST.", "METHOD_NOT_ALLOWED", 405); }
export async function PUT() { return GET(); }
export async function PATCH() { return GET(); }
export async function DELETE() { return GET(); }
export async function OPTIONS(request: NextRequest) {
  if (!sameOrigin(request)) return fail("Cross-origin requests are not allowed.", "CROSS_ORIGIN_REQUEST_BLOCKED", 403);
  return new NextResponse(null, { status: 204, headers: HEADERS });
}
export async function HEAD() { return new NextResponse(null, { status: 405, headers: HEADERS }); }
