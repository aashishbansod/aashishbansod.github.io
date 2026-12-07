import "server-only";
import { Types } from "mongoose";
import type { NextRequest } from "next/server";
import connectDB from "@/lib/db";
import StudentModel from "@/models/Student";
import { requireStudentAdminPermissions } from "@/lib/student-admin-auth";
import { getPaymentStatus } from "@/services/payment.service";
import { getWeeklyAssessmentModel, getWeeklyAssessmentEligibility, serializeWeeklyAssessmentForStudent, normalizeWeeklyAssessmentDomain, WEEKLY_ASSESSMENT_LIMITS as L, type WeeklyAssessmentEligibilityInput } from "@/models/WeeklyAssessment";
import { getWeeklyAssessmentAttemptModel, createWeeklyAssessmentAttempt, serializeWeeklyAssessmentAttempt, type WeeklyAttemptSource } from "@/models/WeeklyAssessmentAttempt";

export class WeeklyAssessmentServiceError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) { super(message); this.name = "WeeklyAssessmentServiceError"; }
}
const fail = (code: string, message: string, status = 400): never => { throw new WeeklyAssessmentServiceError(code, message, status); };
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
const date = (v: unknown): Date | null => v instanceof Date && Number.isFinite(v.getTime()) ? v : null;
const objectId = (v: string) => { if (!/^[a-f0-9]{24}$/i.test(v)) fail("INVALID_ID", "Invalid identifier."); return new Types.ObjectId(v); };
const attemptId = (v: string) => { if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v)) fail("INVALID_ATTEMPT", "Invalid attempt identifier."); return v; };
const conflict = (e: unknown) => e instanceof Error && (e.name === "VersionError" || e.name === "DocumentNotFoundError" || (e as Error & { code?: number }).code === 11000);

async function studentContext(authenticatedStudentId: string) {
  if (!/^[A-Za-z0-9_.:-]{1,150}$/.test(authenticatedStudentId)) fail("UNAUTHORIZED", "Student authentication required.", 401);
  await connectDB();
  const student = await StudentModel.findOne({ studentId: authenticatedStudentId }).lean().exec();
  if (!student) return fail("STUDENT_NOT_FOUND", "Student not found.", 404);
  const s = student as unknown as Record<string, unknown>;
  if (s.applicationStatus !== "approved" || s.adminApprovalStatus !== "approved" || s.isActive !== true || s.accountLocked === true || s.journeyExpired === true || s.dashboardLoginEnabled !== true || s.dashboardStatus !== "active" || s.internshipStatus !== "active" || s.studentOpsApprovalStatus !== "approved") fail("ACCESS_DENIED", "Active approved internship dashboard access required.", 403);
  const payment = await getPaymentStatus(authenticatedStudentId);
  if (!payment.success || payment.data?.paymentVerified !== true || s.paymentReconciliationRequired === true || s.paymentRefundedAt) fail("PAYMENT_REQUIRED", "Verified internship payment required.", 403);
  const eligibility: WeeklyAssessmentEligibilityInput = { domain: text(s.selectedInternshipDomain || s.internshipDomain || s.assessmentDomain || s.internshipTrack), planCode: s.internshipPlanCode, internshipStartedAt: date(s.internshipStartedAt), internshipEndsAt: date(s.internshipEndsAt), internshipStatus: text(s.internshipStatus), dashboardLoginEnabled: true, operationsApproved: true, paymentVerified: true, completedAttempt: false };
  return { id: objectId(String(s._id)), eligibility };
}

async function ownedAttempt(studentId: Types.ObjectId, id: string) {
  const model = await getWeeklyAssessmentAttemptModel();
  const attempt = await model.findOne({ studentId, attemptId: attemptId(id) }).select("+answerKey").exec();
  if (!attempt) return fail("ATTEMPT_NOT_FOUND", "Attempt not found.", 404);
  return attempt;
}
type Attempt = Awaited<ReturnType<typeof ownedAttempt>>;
async function expire(attempt: Attempt) {
  const now = new Date();
  if (attempt.status === "in-progress" && attempt.expiresAt instanceof Date && Number.isFinite(attempt.expiresAt.getTime()) && now >= attempt.expiresAt) {
    attempt.status = "expired";
    attempt.submittedAt = attempt.expiresAt;
    attempt.evaluatedAt = now;
    await attempt.save();
  }
  return attempt;
}
async function retry<T>(operation: () => Promise<T>): Promise<T> {
  for (let i = 0; i < 3; i++) { try { return await operation(); } catch (e) { if (!conflict(e)) throw e; } }
  return fail("CONFLICT", "Attempt changed. Refresh and retry.", 409);
}
export async function listWeeklyAssessments(authenticatedStudentId: string, page = 1, limit = 25) {
  const ctx = await studentContext(authenticatedStudentId);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_PAGINATION", "Invalid pagination.");
  const model = await getWeeklyAssessmentModel();
  const filter = { assessmentType: "mcq", status: "published", isLocked: false, domainKey: normalizeWeeklyAssessmentDomain(ctx.eligibility.domain), eligiblePlanCodes: String(ctx.eligibility.planCode), startAt: { $gte: ctx.eligibility.internshipStartedAt }, dueAt: { $lte: ctx.eligibility.internshipEndsAt } };
  const [rows, total] = await Promise.all([model.find(filter).select("-questions -tasks -metadata").sort({ startAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean().exec(), model.countDocuments(filter)]);
  const attempts = await getWeeklyAssessmentAttemptModel();
  const existing = await attempts.find({ studentId: ctx.id, assessmentId: { $in: rows.map(r => r._id) } }).select("assessmentId attemptId status expiresAt").lean().exec();
  const byAssessment = new Map(existing.map(a => [String(a.assessmentId), a]));
  return { assessments: rows.map(row => { const a = byAssessment.get(String(row._id)); const eligibility = getWeeklyAssessmentEligibility(row as unknown as Parameters<typeof getWeeklyAssessmentEligibility>[0], { ...ctx.eligibility, completedAttempt: Boolean(a) }); return { ...serializeWeeklyAssessmentForStudent(row), canStart: eligibility.eligible, eligibility, attemptId: a?.attemptId ?? null, attemptStatus: a?.status ?? null }; }), page, limit, total, totalPages: Math.ceil(total / limit) };
}
export async function startWeeklyAssessment(authenticatedStudentId: string, assessmentId: string) {
  const ctx = await studentContext(authenticatedStudentId);
  const id = objectId(assessmentId);
  const attempts = await getWeeklyAssessmentAttemptModel();
  await attempts.createIndexes();
  return retry(async () => {
    const existing = await attempts.findOne({ studentId: ctx.id, assessmentId: id }).select("+answerKey").exec();
    if (existing) return serializeWeeklyAssessmentAttempt(await expire(existing));
    const model = await getWeeklyAssessmentModel();
    const row = await model.findOne({ _id: id, assessmentType: "mcq", status: "published", isLocked: false }).select("+questions.correctOptionIndex").lean().exec();
    if (!row) return fail("ASSESSMENT_NOT_FOUND", "Assessment unavailable.", 404);
    const source = row as unknown as WeeklyAttemptSource;
    const eligibility = getWeeklyAssessmentEligibility(source, ctx.eligibility);
    if (!eligibility.eligible) fail(eligibility.code, eligibility.message, 403);
    return serializeWeeklyAssessmentAttempt(await createWeeklyAssessmentAttempt(ctx.id, ctx.eligibility, source));
  });
}
export async function getWeeklyAssessmentAttempt(authenticatedStudentId: string, id: string) {
  const ctx = await studentContext(authenticatedStudentId);
  return retry(async () => serializeWeeklyAssessmentAttempt(await expire(await ownedAttempt(ctx.id, id))));
}
export interface WeeklyAnswerInput { questionId: string; selectedOptionIndex: number | null }
function validateAnswers(input: unknown): WeeklyAnswerInput[] {
  if (!Array.isArray(input) || input.length > L.QUESTION_COUNT) return fail("INVALID_ANSWERS", "Invalid answers.");
  const seen = new Set<string>();
  return input.map(a => { if (!a || typeof a !== "object" || typeof a.questionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(a.questionId) || seen.has(a.questionId) || (a.selectedOptionIndex !== null && (!Number.isInteger(a.selectedOptionIndex) || a.selectedOptionIndex < 0 || a.selectedOptionIndex > 3))) return fail("INVALID_ANSWER", "Invalid or duplicate answer."); seen.add(a.questionId); return { questionId: a.questionId, selectedOptionIndex: a.selectedOptionIndex }; });
}
async function mutate(authenticatedStudentId: string, id: string, input: unknown, submit: boolean) {
  const answers = validateAnswers(input);
  const ctx = await studentContext(authenticatedStudentId);
  return retry(async () => {
    const attempt = await expire(await ownedAttempt(ctx.id, id));
    if (attempt.status !== "in-progress") return serializeWeeklyAssessmentAttempt(attempt);
    const model = await getWeeklyAssessmentModel();
    if (!await model.exists({ _id: attempt.assessmentId, status: "published", isLocked: false })) fail("ASSESSMENT_LOCKED", "Assessment is no longer open.", 409);
    const allowed = new Set(attempt.questions.map(q => q.questionId));
    const merged = new Map(attempt.answers.map(a => [a.questionId, a.selectedOptionIndex ?? null]));
    for (const a of answers) { if (!allowed.has(a.questionId)) fail("INVALID_QUESTION", "Question does not belong to this attempt."); merged.set(a.questionId, a.selectedOptionIndex); }
    const now = new Date();
    if (attempt.expiresAt instanceof Date && now >= attempt.expiresAt) return serializeWeeklyAssessmentAttempt(await expire(attempt));
    attempt.set("answers", Array.from(merged, ([questionId, selectedOptionIndex]) => ({ questionId, selectedOptionIndex })));
    if (submit) { attempt.status = "submitted"; attempt.submittedAt = now; attempt.evaluatedAt = now; }
    await attempt.save();
    return serializeWeeklyAssessmentAttempt(attempt);
  });
}
export const saveWeeklyAssessmentAnswers = (studentId: string, id: string, answers: unknown) => mutate(studentId, id, answers, false);
export const submitWeeklyAssessment = (studentId: string, id: string, answers: unknown = []) => mutate(studentId, id, answers, true);
export async function listWeeklyAssessmentResults(request: NextRequest, assessmentId: string, page = 1, limit = 25) {
  await requireStudentAdminPermissions(request, ["internships", "manageInternshipAssessments"]);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_PAGINATION", "Invalid pagination.");
  const model = await getWeeklyAssessmentAttemptModel();
  const filter = { assessmentId: objectId(assessmentId), status: { $in: ["submitted", "expired"] } };
  const [records, total] = await Promise.all([model.find(filter).select("studentId attemptId status obtainedMarks totalMarks passingMarks percentage passed submittedAt evaluatedAt tabSwitches fullscreenExits").sort({ submittedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean().exec(), model.countDocuments(filter)]);
  await requireStudentAdminPermissions(request, ["internships", "manageInternshipAssessments"]);
  return { records, total, page, limit, totalPages: Math.ceil(total / limit) };
}
export async function finalizeExpiredWeeklyAssessments(request: NextRequest, limit = 100) {
  await requireStudentAdminPermissions(request, ["internships", "manageInternshipAssessments"]);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_LIMIT", "Invalid batch limit.");
  const model = await getWeeklyAssessmentAttemptModel();
  const rows = await model.find({ status: "in-progress", expiresAt: { $lte: new Date() } }).select("studentId attemptId").sort({ expiresAt: 1 }).limit(limit).lean().exec();
  let finalized = 0;
  for (const row of rows) { const studentId = row.studentId; const attemptId = row.attemptId; if (!(studentId instanceof Types.ObjectId) || typeof attemptId !== "string") continue; await retry(async () => { await expire(await ownedAttempt(studentId, attemptId)); }); finalized++; }
  return { processed: finalized };
}
