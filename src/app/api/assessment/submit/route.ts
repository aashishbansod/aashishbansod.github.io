import "server-only";

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import { STUDENT_AUTH_COOKIE_NAME, getVerifiedApplicantFromToken } from "@/lib/auth";
import { ASSESSMENT_CONSTANTS as C, getAssessmentAttemptModel } from "@/models/AssessmentAttempt";
import StudentModel, { hasStudentMainAdminApproval } from "@/models/Student";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import { GET as assessmentResultGet } from "@/app/api/assessment/result/route";
import { POST as studentAssessmentPost } from "@/app/api/student/assessment/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 48 * 1024;
const HEADERS = {
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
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
  if (["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "")) return false;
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
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") throw new PayloadError("UNSUPPORTED_ENCODING", 415, "Unsupported content encoding.");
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
    if (length !== null && size !== Number(length)) throw new PayloadError("INVALID_CONTENT_LENGTH", 400, "Request length mismatch.");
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
  if (sources.length === 0) return [];
  if (sources.length !== 1) return invalidAnswers();
  const raw = body[sources[0]];
  const entries: [unknown, unknown][] = [];
  if (Array.isArray(raw)) {
    if (raw.length > C.MCQ_COUNT) return invalidAnswers();
    for (const item of raw) {
      if (!record(item)) return invalidAnswers();
      entries.push([item.questionId ?? item.id, item]);
    }
  } else if (record(raw)) {
    entries.push(...Object.entries(raw));
  } else return invalidAnswers();
  if (entries.length > C.MCQ_COUNT || !Array.isArray(questions) || questions.length !== C.MCQ_COUNT) return invalidAnswers();
  const optionsById = new Map<string, unknown[]>();
  for (const question of questions) {
    if (!record(question) || !Array.isArray(question.options) || question.options.length !== 4 || !string(question.questionId) || optionsById.has(string(question.questionId))) return invalidAnswers();
    optionsById.set(string(question.questionId), question.options);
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

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = `assessment-submit-${randomUUID()}`;
  try {
    if (!sameOrigin(request)) return fail("Cross-origin submission is not allowed.", "CROSS_ORIGIN_REQUEST", 403);
    if (request.nextUrl.search) return fail("Unexpected query parameters.", "INVALID_QUERY", 400);
    const tokens = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
    const token = tokens.length === 1 ? tokens[0].value : undefined;
    const user = token ? await getVerifiedApplicantFromToken(token) : null;
    if (!user || user.role !== "student" || user.sessionType !== "student" || !/^[a-f0-9]{24}$/i.test(user.id)) {
      return fail("A valid student session is required.", "AUTH_REQUIRED", 401);
    }
    const body = await readBody(request);
    const allowed = new Set(["attemptId", "answers", "responses", "submissions", "autoSubmitted", "submittedBy", "action", "tabSwitches", "fullscreenExitCount", "copyAttempts", "pasteAttempts", "shortcutAttempts"]);
    if (Object.keys(body).some(key => !allowed.has(key)) || (body.action !== undefined && body.action !== "submit")) {
      return fail("Unsupported submission fields.", "INVALID_SUBMISSION_PAYLOAD", 400);
    }
    for (const field of ["tabSwitches", "fullscreenExitCount", "copyAttempts", "pasteAttempts", "shortcutAttempts"]) {
      const value = body[field];
      if (value !== undefined && (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 100_000)) return fail("Invalid integrity counter.", "INVALID_INTEGRITY_COUNTERS", 400);
    }
    const attemptId = string(body.attemptId);
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(attemptId)) return fail("A valid attempt ID is required.", "INVALID_ATTEMPT_ID", 400);
    if ((body.autoSubmitted !== undefined && typeof body.autoSubmitted !== "boolean") || (body.submittedBy !== undefined && body.submittedBy !== "student" && body.submittedBy !== "system") || (body.autoSubmitted !== undefined && body.submittedBy !== undefined && body.autoSubmitted !== (body.submittedBy === "system"))) {
      return fail("Invalid submission flag.", "INVALID_SUBMISSION_FLAG", 400);
    }
    await connectDB();
    const student = await StudentModel.findById(user.id).maxTimeMS(8000).lean().exec();
    if (!student || student.emailVerified !== true || student.isActive !== true || !hasStudentMainAdminApproval(student)) return fail("Application approval is required.", "APPLICATION_NOT_APPROVED", 403);
    if ((student.applicantSessionVersion ?? 0) !== (user.sessionVersion ?? 0)) return fail("Applicant session revoked.", "AUTH_REQUIRED", 401);
    const domain = normalizeAssessmentDomain(string(student.applicationDomain || student.internshipTrack));
    if (!domain || domain !== normalizeAssessmentDomain(string(student.internshipTrack))) return fail("Assigned domain could not be verified.", "DOMAIN_MISMATCH", 409);
    const Attempt = await getAssessmentAttemptModel();
    const filter = { attemptId, studentId: new mongoose.Types.ObjectId(user.id) };
    const attempt = await Attempt.findOne(filter).select("questions.questionId questions.options mcqAnswers status flowVersion domain internshipTrack domainKey applicationId applicantId assessmentKind assessmentRef passingMarks finalDeadline").maxTimeMS(8000).lean().exec();
    if (!attempt) return fail("Assessment attempt was not found.", "ATTEMPT_NOT_FOUND", 404);
    if (normalizeAssessmentDomain(string(attempt.domain)) !== domain || normalizeAssessmentDomain(string(attempt.internshipTrack)) !== domain) return fail("Assessment domain mismatch.", "DOMAIN_MISMATCH", 409);
    if (student.flowVersion === 2 || attempt.flowVersion === 2) {
      if (student.flowVersion !== 2 || attempt.flowVersion !== 2 || attempt.assessmentKind !== "selection" || attempt.domainKey !== domain || !student.applicantId || attempt.applicantId !== student.applicantId || attempt.applicationId !== student.applicationId || String(attempt.assessmentRef) !== String(student.selectionAssessmentId) || String(attempt._id) !== String(student.selectionAttemptId) || normalizeAssessmentDomain(string(student.selectionAssessmentDomain)) !== domain) return fail("Assessment identity mismatch.", "ATTEMPT_MISMATCH", 409);
    }
    const threshold = attempt.passingMarks ?? (attempt.flowVersion === 2 ? 0 : C.PASSING_MARKS);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > C.TOTAL_MARKS || (attempt.flowVersion !== 2 && threshold !== C.PASSING_MARKS)) return fail("Invalid assessment threshold.", "INVALID_THRESHOLD", 409);
    const latest = await Attempt.findOne({ studentId: filter.studentId }).sort({ createdAt: -1, _id: -1 }).select("_id").maxTimeMS(8000).lean().exec();
    if (String(latest?._id) !== String(attempt._id)) return fail("This attempt is no longer current.", "STALE_ATTEMPT", 409);
    const headers = new Headers(request.headers);
    for (const key of ["content-length", "content-encoding", "transfer-encoding"]) headers.delete(key);
    headers.set("content-type", "application/json");
    const status = String(attempt.status);
    if (!["passed", "failed"].includes(status)) {
      if (status !== "in-progress") return fail("Assessment is not open for submission.", "ATTEMPT_STATE_CHANGED", 409);
      const deadline = attempt.finalDeadline instanceof Date ? attempt.finalDeadline.getTime() : NaN;
      if (!Number.isFinite(deadline)) return fail("Invalid assessment deadline.", "INVALID_DEADLINE", 409);
      const expired = Date.now() >= deadline;
      if (!expired && (body.autoSubmitted === true || body.submittedBy === "system")) return fail("Assessment timer has not expired.", "AUTO_SUBMIT_TOO_EARLY", 409);
      const answers = expired ? [] : normalizeAnswers(body, attempt.questions);
      if (!expired) {
        const saved = attempt.mcqAnswers;
        if (!Array.isArray(saved) || saved.length !== C.MCQ_COUNT) return fail("Wait until all answers are saved on the server before submitting.", "ANSWERS_NOT_SAVED", 409);
        const savedById = new Map(saved.map(answer => [answer.questionId, answer.answer]));
        if (savedById.size !== C.MCQ_COUNT || answers.some(answer => savedById.get(answer.questionId) !== answer.answer)) return fail("Your answers differ from the saved assessment. Save the latest changes before submitting.", "ANSWERS_NOT_SAVED", 409);
      }
      const encoded = JSON.stringify(expired ? { action: "expire", attemptId } : { action: "submit", attemptId, answers: [], autoSubmitted: false });
      if (Buffer.byteLength(encoded, "utf8") > MAX_BODY_BYTES) return fail("Submission payload is too large.", "PAYLOAD_TOO_LARGE", 413);
      const delegated = new NextRequest(new URL("/api/student/assessment?scope=selection", request.url), {
        method: "POST", headers,
        body: encoded,
      });
      const result = await studentAssessmentPost(delegated);
      if (result.ok) {
        const committed: unknown = await result.clone().json();
        if (!record(committed) || committed.success !== true || !record(committed.data) || committed.data.attemptId !== attemptId) return fail("Submission could not be verified. Refresh before retrying.", "ATTEMPT_NOT_VERIFIED", 502);
      } else {
        const current = await Attempt.findOne(filter).select("status").maxTimeMS(8000).lean().exec();
        if (!current || !["passed", "failed"].includes(String(current.status))) {
          const detail: unknown = await result.clone().json().catch(() => null);
          if (record(detail)) {
            console.warn("[assessment/submit delegated]", { requestId, status: result.status, code: string(detail.code).slice(0, 80), stage: string(detail.stage).slice(0, 80), diagnosticId: string(detail.diagnosticId).slice(0, 80) });
            return json(detail, result.status);
          }
          return fail("Assessment submission could not be completed. Saved answers are retained.", "ASSESSMENT_SUBMIT_FAILED", result.status);
        }
      }
    }
    const resultUrl = new URL("/api/assessment/result", request.url);
    resultUrl.searchParams.set("attemptId", attemptId);
    headers.delete("content-type");
    const verified = await assessmentResultGet(new NextRequest(resultUrl, { method: "GET", headers }));
    if (!verified.ok) return verified;
    const payload: unknown = await verified.json();
    if (!record(payload) || payload.success !== true || !record(payload.data)) return fail("Invalid assessment result response.", "ASSESSMENT_RESPONSE_INVALID", 502);
    const data = payload.data;
    const assessment = record(data.assessment) ? data.assessment : {};
    const plan = record(data.internship) ? data.internship : {};
    const officialResult = record(data.result) ? data.result : {};
    const finalStatus = string(officialResult.status) || string(data.status) || string(assessment.status) || "pending";
    const available = data.available === true;
    const passed = available && finalStatus === "passed" && assessment.passed === true && officialResult.passed === true;
    const failed = available && finalStatus === "failed" && assessment.failed === true;
    const eligible = passed && data.studentSyncPending === false && plan.eligible === true;
    const paymentVerified = eligible && plan.paymentVerified === true;
    const internship = { ...plan, eligible, paymentVerified, selectionAllowed: eligible && !paymentVerified && plan.selectionAllowed === true, checkoutAllowed: eligible && !paymentVerified && plan.checkoutAllowed === true, paymentRequired: eligible && !paymentVerified && plan.checkoutAllowed === true, dashboardAccessAllowed: false };
    if (!available || (!passed && !failed)) return fail("The official assessment result is not yet available. Refresh to check the result.", "RESULT_PENDING", 409);
    if (string(data.attemptId) !== attemptId) return fail("Official result identity mismatch.", "ATTEMPT_MISMATCH", 409);
    const nextStep = eligible && internship.checkoutAllowed ? "/student/payment" : eligible && internship.selectionAllowed ? "/student/internships" : "/assessment";
    const outcome = { ...assessment, ...officialResult, status: finalStatus, passed, failed, internship, internshipFlow: internship };
    return json({ success: true, message: string(payload.message) || "Assessment status retrieved.", status: finalStatus, data: { ...data, attemptId, assessment: outcome, result: outcome, internship, planFlow: internship, nextStep }, meta: { requestId, serverTime: new Date().toISOString() } });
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
