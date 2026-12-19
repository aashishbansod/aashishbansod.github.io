import "server-only";
import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/db";
import getAssessmentAttemptModel, {
  ASSESSMENT_CONSTANTS,
  getAssessmentPlanEligibility,
} from "@/models/AssessmentAttempt";
import StudentModel from "@/models/Student";
import { INTERNSHIP_PLANS } from "@/services/student.service";
import { finalizeAssessmentAttempt } from "@/services/assessment.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const C = ASSESSMENT_CONSTANTS;
const MAX_BODY_BYTES = 8 * 1024;
const MAX_ID_LENGTH = 200;
const EVALUATOR_SECRET_HEADER = "x-assessment-evaluator-secret";
type JsonRecord = Record<string, unknown>;
type StoredAttempt = {
  attemptId?: unknown;
  studentId?: unknown;
  status?: unknown;
  mcqScore?: unknown;
  codingScore?: unknown;
  totalScore?: unknown;
  percentage?: unknown;
  passed?: unknown;
};
function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });
}
function fail(
  message: string,
  code: string,
  status: number,
): NextResponse {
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
function isRecord(value: unknown): value is JsonRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}
function cleanString(value: unknown, max = MAX_ID_LENGTH): string {
  if (typeof value !== "string") return "";
  const result = value.trim();
  if (!result || result.length > max) return "";
  return result;
}
function finiteScore(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}
function constantTimeEqual(
  received: string,
  expected: string,
): boolean {
  const a = Buffer.from(received, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length === 0 || a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}
async function readLimitedJson(
  request: NextRequest,
): Promise<JsonRecord | null> {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";")[0].trim().toLowerCase() !== "application/json") {
    return null;
  }
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null) {
    const contentLength = Number(rawLength);
    if (
      !Number.isSafeInteger(contentLength) ||
      contentLength < 0 ||
      contentLength > MAX_BODY_BYTES
    ) {
      throw new Error("BODY_TOO_LARGE");
    }
  }
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return isRecord(parsed) ? parsed : null;
}
function normalizedStatus(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}
function resultSnapshot(attempt: StoredAttempt) {
  const score = finiteScore(attempt.totalScore) ?? 0;
  const percentage =
    typeof attempt.percentage === "number" &&
    Number.isFinite(attempt.percentage)
      ? attempt.percentage
      : Number(((score / C.TOTAL_MARKS) * 100).toFixed(2));
  return {
    attemptId: String(attempt.attemptId ?? ""),
    status: normalizedStatus(attempt.status),
    mcqScore: finiteScore(attempt.mcqScore) ?? 0,
    codingScore: finiteScore(attempt.codingScore) ?? 0,
    score,
    percentage,
    passed: attempt.passed === true,
    passingMarks: C.PASSING_MARKS,
    totalMarks: C.TOTAL_MARKS,
  };
}
export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  try {
    const configuredSecret =
      process.env.ASSESSMENT_EVALUATOR_SECRET?.trim() ?? "";
    if (configuredSecret.length < 32) {
      console.error(
        "[assessment/evaluate] Evaluator secret is missing or too short.",
      );
      return fail(
        "Assessment evaluator integration is not configured.",
        "EVALUATOR_NOT_CONFIGURED",
        503,
      );
    }
    const suppliedSecret =
      request.headers.get(EVALUATOR_SECRET_HEADER)?.trim() ?? "";
    if (!constantTimeEqual(suppliedSecret, configuredSecret)) {
      return fail(
        "Evaluator authentication failed.",
        "EVALUATOR_UNAUTHORIZED",
        401,
      );
    }
    const body = await readLimitedJson(request);
    if (!body) {
      return fail(
        "A valid JSON request body is required.",
        "INVALID_REQUEST_BODY",
        400,
      );
    }
    const allowedKeys = new Set(["attemptId", "studentId", "codingScore"]);
    if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
      return fail(
        "The request contains unsupported fields.",
        "UNSUPPORTED_REQUEST_FIELDS",
        400,
      );
    }

    const attemptId = cleanString(body.attemptId);
    const studentId = cleanString(body.studentId, 100);
    const codingScore = body.codingScore === undefined ? 0 : finiteScore(body.codingScore);
    if (!attemptId || !studentId) {
      return fail(
        "attemptId and studentId are required.",
        "MISSING_REQUIRED_FIELDS",
        400,
      );
    }

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(attemptId)) {
      return fail(
        "attemptId must be a valid assessment attempt identifier.",
        "INVALID_ATTEMPT_ID",
        400,
      );
    }

    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(studentId)) {
      return fail(
        "studentId contains invalid characters.",
        "INVALID_STUDENT_ID",
        400,
      );
    }
    if (
      codingScore === null ||
      codingScore < 0 ||
      codingScore > C.CODING_TOTAL_MARKS
    ) {
      return fail(
        `codingScore must be an integer between 0 and ${C.CODING_TOTAL_MARKS}.`,
        "INVALID_CODING_SCORE",
        400,
      );
    }
    await connectDB();
    const student = await StudentModel.findOne({ studentId }).lean().exec();
    if (!student) return fail("Student account was not found.", "STUDENT_NOT_FOUND", 404);
    const account = student as unknown as JsonRecord;
    const now = new Date();
    const validAccount = (record: JsonRecord) => {
      const expiry = (value: unknown) => value == null ? false : !Number.isFinite(new Date(String(value)).getTime()) || new Date(String(value)) <= new Date();
      return record.loginEnabled === true && record.applicationStatus === "approved" && record.adminApprovalStatus === "approved" && record.accountLocked !== true && record.journeyExpired !== true && !expiry(record.journeyExpiresAt) && !expiry(record.credentialsExpiresAt);
    };
    if (!validAccount(account)) return fail("Student account requires administrative review.", "STUDENT_NOT_ELIGIBLE", 403);
    const Attempt = await getAssessmentAttemptModel();
    const filter = { attemptId, studentId: student._id };
    const attempt = await Attempt.findOne(filter).select("+answerKey").lean().exec();
    if (!attempt) return fail("Assessment attempt was not found.", "ATTEMPT_NOT_FOUND", 404);
    const status = normalizedStatus(attempt.status);
    const terminal = status === "passed" || status === "failed";
    if (!terminal && !["submitted", "evaluating"].includes(status)) return fail("Assessment attempt is not awaiting evaluation.", "ATTEMPT_NOT_EVALUATING", 409);
    let score = finiteScore(attempt.totalScore);
    if (!terminal) {
      if (!(attempt.submittedAt instanceof Date) || !Number.isFinite(attempt.submittedAt.getTime()) || attempt.submittedAt > now) return fail("Submission timestamp is invalid.", "INVALID_SUBMISSION_TIME", 409);
      const rawKey = attempt.answerKey;
      const key = new Map<string, unknown>(rawKey instanceof Map ? Array.from(rawKey.entries()) : Object.entries(rawKey ?? {}));
      const ids = new Set<string>();
      const counts = { easy: 0, medium: 0, hard: 0 };
      for (const question of attempt.questions) {
        if (!question.questionId || ids.has(question.questionId) || question.section !== "mcq" || question.marks !== C.MCQ_MARKS_PER_QUESTION || !Object.prototype.hasOwnProperty.call(counts, question.difficulty) || !["A", "B", "C", "D"].includes(String(key.get(question.questionId)))) return fail("Invalid question snapshot.", "INVALID_QUESTION_SNAPSHOT", 409);
        ids.add(question.questionId);
        counts[question.difficulty as keyof typeof counts]++;
      }
      if (ids.size !== C.MCQ_COUNT || key.size !== ids.size || counts.easy !== C.EASY_COUNT || counts.medium !== C.MEDIUM_COUNT || counts.hard !== C.HARD_COUNT) return fail("Question snapshot requires administrative review.", "INVALID_QUESTION_SNAPSHOT", 409);
      score = 0;
      const answered = new Set<string>();
      for (const answer of attempt.mcqAnswers) {
        if (!ids.has(answer.questionId) || answered.has(answer.questionId) || !["A", "B", "C", "D"].includes(answer.answer) || !(answer.answeredAt instanceof Date) || !Number.isFinite(answer.answeredAt.getTime()) || answer.answeredAt > attempt.finalDeadline) return fail("Stored answers require administrative review.", "INVALID_STORED_ANSWERS", 409);
        answered.add(answer.questionId);
        const marks = key.get(answer.questionId) === answer.answer ? C.MCQ_MARKS_PER_QUESTION : 0;
        if (answer.marksAwarded !== marks) return fail("Stored marks require reconciliation.", "STORED_MARKS_MISMATCH", 409);
        score += marks;
      }
    }
    if (score === null || score < 0 || score > C.TOTAL_MARKS || attempt.mcqScore !== score || attempt.codingScore !== 0 || (terminal && (attempt.passed !== (score >= C.PASSING_MARKS) || status !== (score >= C.PASSING_MARKS ? "passed" : "failed")))) return fail("Stored score requires reconciliation.", "INVALID_STORED_SCORE", 409);
    const result = await finalizeAssessmentAttempt({ studentId, attemptId, score, mcqScore: score, codingScore: 0, passed: score >= C.PASSING_MARKS });
    if (!result.success) return fail("Assessment result could not be synchronized.", result.code ?? "EVALUATION_FINALIZATION_FAILED", result.code === "ASSESSMENT_FINALIZED_SYNC_PENDING" ? 503 : 409);
    const [finalAttempt, refreshed] = await Promise.all([Attempt.findOne(filter).lean().exec(), StudentModel.findById(student._id).lean().exec()]);
    if (!finalAttempt || !refreshed || !["passed", "failed"].includes(finalAttempt.status)) return fail("Result synchronization is pending.", "RESULT_SYNC_PENDING", 503);
    const record = refreshed as unknown as JsonRecord;
    if (record.resultStatus !== finalAttempt.status || record.assessmentScore !== finalAttempt.totalScore) return fail("Result synchronization is pending.", "RESULT_SYNC_PENDING", 503);
    const window = getAssessmentPlanEligibility(finalAttempt);
    const storedDeadline = new Date(String(record.internshipSelectionDeadlineAt ?? ""));
    const deadline = window.selectionDeadline && Number.isFinite(storedDeadline.getTime()) ? new Date(Math.min(window.selectionDeadline.getTime(), storedDeadline.getTime())) : null;
    const selected = Boolean(record.internshipPlanCode || record.internshipSelectionAt);
    const expired = window.expired || record.internshipSelectionWindowExpired === true || Boolean(deadline && deadline.getTime() <= Date.now());
    const unlocked = validAccount(record) && window.eligible && !expired && !selected && record.internshipApplicationAllowed === true && !!deadline && record.paymentStatus !== "paid";
    return json({ success: true, message: result.message, code: result.code, data: { ...resultSnapshot(finalAttempt), totalScore: finalAttempt.totalScore, studentSyncPending: false, internshipSelectionUnlocked: unlocked, internshipSelectionDeadlineAt: deadline?.toISOString() ?? null, internshipSelectionWindowExpired: expired, internshipSelectionRemainingSeconds: deadline ? Math.max(0, Math.ceil((deadline.getTime() - Date.now()) / 1000)) : 0, internship: { eligible: unlocked, selectionAllowed: unlocked, paymentRequired: (unlocked || selected) && record.paymentStatus !== "paid", operationsApprovalRequired: true, plans: Object.values(INTERNSHIP_PLANS) } } });
  } catch (error) {
    if (error instanceof Error && error.message === "BODY_TOO_LARGE") {
      return fail(
        "Request body is too large.",
        "BODY_TOO_LARGE",
        413,
      );
    }
    console.error("[assessment/evaluate] Request failed.", {
      errorType:
        error instanceof Error ? error.name : "UnknownError",
    });
    return fail(
      "Assessment evaluation could not be completed.",
      "ASSESSMENT_EVALUATION_ERROR",
      500,
    );
  }
}
export function GET(): NextResponse {
  return fail("Method not allowed.", "METHOD_NOT_ALLOWED", 405);
}
export function PUT(): NextResponse {
  return fail("Method not allowed.", "METHOD_NOT_ALLOWED", 405);
}
export function PATCH(): NextResponse {
  return fail("Method not allowed.", "METHOD_NOT_ALLOWED", 405);
}
export function DELETE(): NextResponse {
  return fail("Method not allowed.", "METHOD_NOT_ALLOWED", 405);
}
