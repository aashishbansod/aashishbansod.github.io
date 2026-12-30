import "server-only";
import { Types } from "mongoose";
import type { NextRequest } from "next/server";
import connectDB from "@/lib/db";
import StudentModel, { hasStudentMainAdminApproval, hasStudentPassedAssessment, canStudentAccessWeeklyAssessments } from "@/models/Student";
import { requireStudentAdminPermissions, assertStudentAdminRequestOrigin } from "@/lib/student-admin-auth";
import { cookies } from "next/headers";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken, getVerifiedStudentDashboardFromToken } from "@/lib/auth";
import { requireStudentOperationsTrainingAccess, StudentOperationsServiceError } from "@/services/student-operations.service";
import { getWeeklyAssessmentModel, getWeeklyAssessmentEligibility, serializeWeeklyAssessmentForStudent, normalizeWeeklyAssessmentDomain, getWeeklyAssessmentPlanConfig, getWeeklyAssessmentEnrollmentWindow, WEEKLY_ASSESSMENT_LIMITS as L, type WeeklyAssessmentEligibilityInput } from "@/models/WeeklyAssessment";
import { getWeeklyAssessmentAttemptModel, createWeeklyAssessmentAttempt, serializeWeeklyAssessmentAttempt, type WeeklyAttemptSource, WeeklyAssessmentAttemptError, saveWeeklyAssessmentAttemptAnswers, submitWeeklyAssessmentAttempt, expireWeeklyAssessmentAttempt, finalizeExpiredWeeklyAssessmentAttempts, serializeWeeklyAssessmentAttemptForAdmin, type WeeklyAssessmentAttemptStatus, releaseWeeklyAssessmentAnswerKey, getReleasedWeeklyAssessmentAnswerKey } from "@/models/WeeklyAssessmentAttempt";

import { getVerifiedStudentProgress } from "@/services/student-progress.service";

export class WeeklyAssessmentServiceError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) { super(message); this.name = "WeeklyAssessmentServiceError"; }
  get statusCode() { return this.status; }
}
const fail = (code: string, message: string, status = 400): never => { throw new WeeklyAssessmentServiceError(code, message, status); };
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
const date = (v: unknown): Date | null => v instanceof Date && Number.isFinite(v.getTime()) ? v : null;
const objectId = (v: string) => { if (!/^[a-f0-9]{24}$/i.test(v)) fail("INVALID_ID", "Invalid identifier."); return new Types.ObjectId(v); };
const attemptId = (v: string) => { if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v)) fail("INVALID_ATTEMPT", "Invalid attempt identifier."); return v; };
const conflict = (e: unknown) => e instanceof Error && (e.name === "VersionError" || e.name === "DocumentNotFoundError" || (e as Error & { code?: number }).code === 11000);

async function studentContext(authenticatedStudentId: string) {
  if (!/^[A-Za-z0-9_.:-]{1,150}$/.test(authenticatedStudentId)) fail("UNAUTHORIZED", "Student authentication required.", 401);
  const jar = await cookies();
  const tokens = jar.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  const session = tokens.length === 1 ? verifyAccessToken(tokens[0].value) : null;
  if (!session || session.role !== "student" || session.sessionType !== "student-dashboard" || !/^[a-f0-9]{24}$/i.test(session.sub) || typeof session.sessionVersion !== "number" || !Number.isSafeInteger(session.sessionVersion) || session.sessionVersion < 0 || session.exp * 1000 <= Date.now()) return fail("UNAUTHORIZED", "Student dashboard authentication required.", 401);
  if (!await getVerifiedStudentDashboardFromToken(tokens[0].value)) return fail("UNAUTHORIZED", "Student dashboard session is no longer valid.", 401);
  const access = await requireStudentOperationsTrainingAccess({ mainStudentId: session.sub, sessionVersion: session.sessionVersion, issuedAt: new Date(session.iat * 1000) }, "assessments").catch((error: unknown) => {
    if (error instanceof StudentOperationsServiceError) return fail(error.code, error.statusCode >= 500 ? "Enrollment verification unavailable." : error.message, error.statusCode);
    throw error;
  });
  await connectDB();
  const student = await StudentModel.findOne({ _id: objectId(session.sub), studentId: authenticatedStudentId }).maxTimeMS(8000).lean().exec();
  if (!student) return fail("ACCESS_DENIED", "Student enrollment does not match the session.", 403);
  const s = student as unknown as Record<string, unknown>;
  if (s.assessmentCurriculum === "five-day") return fail("CURRICULUM_CHANGED","Use the five-day assessment workspace.",403);
  const start = date(s.internshipStartedAt), end = date(s.internshipEndsAt);
  const plan = getWeeklyAssessmentPlanConfig(s.internshipPlanCode);
  const domain = text(s.enrolledDomain);
  if (s.flowVersion !== 2 || !(s.enrollmentId instanceof Types.ObjectId) || !canStudentAccessWeeklyAssessments(student) || !hasStudentPassedAssessment(student) || s.loginEnabled !== false || !date(s.initialCredentialsRevokedAt) || date(s.initialCredentialsRevokedAt)!.getTime() > Date.now() || [s.applicationDomain || s.selectionAssessmentDomain, s.selectionAssessmentDomain, s.internshipTrack].some(value => normalizeWeeklyAssessmentDomain(text(value)) !== normalizeWeeklyAssessmentDomain(domain))) return fail("FINAL_ENROLLMENT_REQUIRED", "Verified final enrollment required.", 403);
  if (!plan || !start || !end || !normalizeWeeklyAssessmentDomain(domain) || plan.code !== access.plan.code || String(access.mainStudentId) !== session.sub || access.studentId !== authenticatedStudentId || s.dashboardStudentId !== session.identifier || s.dashboardSessionVersion !== session.sessionVersion || !hasStudentMainAdminApproval(student) || s.operationsSyncStatus !== "synced" || s.dashboardMustChangePassword !== false || s.dashboardAccountLocked === true || s.dashboardLoginEnabled !== true || s.dashboardStatus !== "active" || s.internshipStatus !== "active" || s.studentOpsApprovalStatus !== "approved" || s.isActive !== true || s.accountLocked === true || start.getTime() !== access.internshipStartedAt?.getTime() || end.getTime() !== access.internshipEndsAt?.getTime() || end.getTime() - start.getTime() !== plan.durationDays * 86400000 || start.getTime() > Date.now() || end.getTime() <= Date.now()) return fail("INVALID_ENROLLMENT", "Verified active enrollment required.", 403);
  const eligibility: WeeklyAssessmentEligibilityInput = { domain, planCode: plan.code, internshipStartedAt: start, internshipEndsAt: end, internshipStatus: "active", dashboardLoginEnabled: true, operationsApproved: true, paymentVerified: true, completedAttempt: false, mainAdminApproved: true, enrollmentSynchronized: true, requiresPasswordChange: false, flowVersion: 2, enrollmentId: s.enrollmentId, applicationDomain: text(s.applicationDomain), selectionAssessmentDomain: text(s.selectionAssessmentDomain), enrolledDomain: domain, selectionPassed: true, initialCredentialsRevokedAt: date(s.initialCredentialsRevokedAt), loginEnabled: false };
  return { id: objectId(session.sub), eligibility };

}

async function ownedAttempt(studentId: Types.ObjectId, id: string) {
  const model = await getWeeklyAssessmentAttemptModel();
  const attempt = await model.findOne({ studentId, attemptId: attemptId(id) }).maxTimeMS(8000).exec();
  if (!attempt) return fail("ATTEMPT_NOT_FOUND", "Attempt not found.", 404);
  return attempt;
}
type Attempt = Awaited<ReturnType<typeof ownedAttempt>>;
type Context = Awaited<ReturnType<typeof studentContext>>;
type AssessmentRow = { weekNumber: number } & Record<string, unknown>;
function assertAttemptEnrollment(attempt: Attempt, ctx: Context) {
  if (attempt.flowVersion !== 2 || String(attempt.enrollmentId) !== String(ctx.eligibility.enrollmentId) || String(attempt.studentId) !== String(ctx.id) || attempt.planCode !== ctx.eligibility.planCode || attempt.domainKey !== normalizeWeeklyAssessmentDomain(ctx.eligibility.domain) || attempt.internshipStartedAt.getTime() !== ctx.eligibility.internshipStartedAt?.getTime() || attempt.internshipEndsAt.getTime() !== ctx.eligibility.internshipEndsAt?.getTime()) fail("ENROLLMENT_MISMATCH", "Attempt belongs to a different enrollment.", 403);
}

async function expire(attempt: Attempt) {
  if (attempt.status === "in-progress" && Date.now() >= attempt.expiresAt.getTime()) {
    return expireWeeklyAssessmentAttempt(attempt.studentId, attempt.attemptId);
  }
  return attempt;
}
async function retry<T>(operation: () => Promise<T>): Promise<T> {
  for (let i = 0; i < 3; i++) { try { return await operation(); } catch (e) { if (e instanceof WeeklyAssessmentAttemptError) throw new WeeklyAssessmentServiceError(e.code, e.message, e.statusCode); if (!conflict(e)) throw e; } }
  return fail("CONFLICT", "Attempt changed. Refresh and retry.", 409);
}
export async function listWeeklyAssessments(authenticatedStudentId: string, page = 1, limit = 25) {
  const ctx = await studentContext(authenticatedStudentId);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_PAGINATION", "Invalid pagination.");
  const model = await getWeeklyAssessmentModel();
  const plan = getWeeklyAssessmentPlanConfig(ctx.eligibility.planCode);
  if (!plan) return fail("INVALID_PLAN", "Invalid internship plan.", 403);
  const now = new Date();
  const weeks = Array.from({ length: plan.maximumWeekNumber }, (_, i) => i + 1).filter(week => getWeeklyAssessmentEnrollmentWindow(ctx.eligibility.internshipStartedAt, ctx.eligibility.internshipEndsAt, week) !== null);
  const filter = { assessmentType: "mcq", scheduleMode: "enrollment", status: "published", isLocked: false, domainKey: normalizeWeeklyAssessmentDomain(ctx.eligibility.domain), eligiblePlanCodes: plan.code, weekNumber: { $in: weeks } };
  const rows = await model.find(filter as never).select("-questions -tasks -metadata").sort({ weekNumber: 1, _id: 1 }).limit(51).maxTimeMS(8000).lean().exec() as unknown as AssessmentRow[];
  const attempts = await getWeeklyAssessmentAttemptModel();
  const existing = await attempts.find({ studentId: ctx.id, flowVersion: 2, enrollmentId: ctx.eligibility.enrollmentId, domainKey: normalizeWeeklyAssessmentDomain(ctx.eligibility.domain), planCode: plan.code, internshipStartedAt: ctx.eligibility.internshipStartedAt, internshipEndsAt: ctx.eligibility.internshipEndsAt } as never).sort({ createdAt: -1 }).limit(51).maxTimeMS(8000).exec() as unknown as Attempt[];
  if (rows.length > plan.maximumWeekNumber || existing.length > plan.maximumWeekNumber) return fail("ASSESSMENT_RECONCILIATION_REQUIRED", "Duplicate or inconsistent weekly assessment records require review.", 409);
  const resolved: Attempt[] = [];
  for (let offset = 0; offset < existing.length; offset += 4) {
    resolved.push(...await Promise.all(existing.slice(offset, offset + 4).map(a => { assertAttemptEnrollment(a, ctx); return retry(() => expire(a)); })));
  }
  const byWeek = new Map<number, (typeof resolved)[number]>();
  for (const a of resolved) { if (byWeek.has(a.weekNumber)) return fail("DUPLICATE_WEEK", "Weekly attempt records require review.", 409); byWeek.set(a.weekNumber, a); }
  const published = new Map<number, (typeof rows)[number]>();
  for (const row of rows) {
    if (published.has(row.weekNumber)) return fail("DUPLICATE_WEEK", "Weekly publication records require review.", 409);
    published.set(row.weekNumber, row);
  }
  const assessments = weeks.map(week => {
    const row = published.get(week);
    const a = byWeek.get(week);
    const window = getWeeklyAssessmentEnrollmentWindow(ctx.eligibility.internshipStartedAt, ctx.eligibility.internshipEndsAt, week)!;
    const serialized = row ? serializeWeeklyAssessmentForStudent(row, now, ctx.eligibility) : null;
    const eligibility = row ? getWeeklyAssessmentEligibility(row as unknown as Parameters<typeof getWeeklyAssessmentEligibility>[0], { ...ctx.eligibility, completedAttempt: Boolean(a) }, now) : null;
    const result = a && a.status !== "in-progress" ? serializeWeeklyAssessmentAttempt(a, now) : null;
    const calendarStatus = a ? (a.status === "in-progress" ? "in-progress" : "completed") : now >= window.dueAt ? "missed" : now < window.startAt ? "locked" : !serialized ? "awaiting-publication" : eligibility?.eligible ? "available" : "locked";
    return {
      ...(serialized ?? { id: "", title: `Week ${week} Assessment`, assessmentType: "mcq", weekNumber: week, week, domain: ctx.eligibility.domain, questionCount: L.QUESTION_COUNT, durationMinutes: L.DURATION_MINUTES, startAt: window.startAt.toISOString(), dueAt: window.dueAt.toISOString() }),
      id: a ? String(a.assessmentId) : serialized?.id ?? "",
      canStart: Boolean(serialized && eligibility?.eligible && !a),
      eligibility, attemptId: a?.attemptId ?? null, attemptStatus: a?.status ?? null,
      calendarStatus, result, answerKeyAvailable: result?.answerKeyAvailable ?? false,
    };
  });
  const latest = await studentContext(authenticatedStudentId);
  if (JSON.stringify(latest.eligibility) !== JSON.stringify(ctx.eligibility)) return fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh and retry.", 409);
  const completed = assessments.filter(a => a.result !== null);
  const total = assessments.length;
  return { assessments: assessments.slice((page - 1) * limit, page * limit), page, limit, total, totalPages: Math.ceil(total / limit), serverTime: now.toISOString(), progress: { scheduledAssessments: weeks.length, publishedAssessments: published.size, completedAssessments: completed.length, missedAssessments: assessments.filter(a => a.calendarStatus === "missed").length, completionPercentage: weeks.length ? Math.round(completed.length / weeks.length * 10000) / 100 : 0, pendingReview: completed.filter(a => !a.answerKeyAvailable).length, releasedAnswerKeys: completed.filter(a => a.answerKeyAvailable).length } };

}
export async function startWeeklyAssessment(authenticatedStudentId: string, assessmentId: string) {
  const ctx = await studentContext(authenticatedStudentId);
  const id = objectId(assessmentId);
  const attempts = await getWeeklyAssessmentAttemptModel();
  return retry(async () => {
    const existing = await attempts.findOne({ studentId: ctx.id, assessmentId: id } as never).maxTimeMS(8000).exec() as unknown as Attempt | null;
    if (existing) { assertAttemptEnrollment(existing, ctx); return serializeWeeklyAssessmentAttempt(await expire(existing)); }
    const model = await getWeeklyAssessmentModel();
    const row = await model.findOne({ _id: id, assessmentType: "mcq", scheduleMode: "enrollment", status: "published", isLocked: false }).select("+questions.correctOptionIndex").lean().exec();
    if (!row) return fail("ASSESSMENT_NOT_FOUND", "Assessment unavailable.", 404);
    const source = row as unknown as WeeklyAttemptSource;
    const prior = await attempts.findOne({ studentId: ctx.id, flowVersion: 2, enrollmentId: ctx.eligibility.enrollmentId, domainKey: normalizeWeeklyAssessmentDomain(ctx.eligibility.domain), weekNumber: source.weekNumber, internshipStartedAt: ctx.eligibility.internshipStartedAt, internshipEndsAt: ctx.eligibility.internshipEndsAt } as never).maxTimeMS(8000).exec() as unknown as Attempt | null;
    if (prior) { assertAttemptEnrollment(prior, ctx); return serializeWeeklyAssessmentAttempt(await expire(prior)); }
    const eligibility = getWeeklyAssessmentEligibility(source, ctx.eligibility);
    if (!eligibility.eligible) fail(eligibility.code, eligibility.message, 403);
    const fresh = await studentContext(authenticatedStudentId);
    if (JSON.stringify(fresh.eligibility) !== JSON.stringify(ctx.eligibility)) return fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh and retry.", 409);
    if (!await model.exists({ _id: id, version: source.version, status: "published", isLocked: false })) return fail("ASSESSMENT_CHANGED", "Assessment changed. Refresh and retry.", 409);
    return serializeWeeklyAssessmentAttempt(await createWeeklyAssessmentAttempt(fresh.id, fresh.eligibility, source));
  });
}
export async function getWeeklyAssessmentAttempt(authenticatedStudentId: string, id: string) {
  const ctx = await studentContext(authenticatedStudentId);
  return retry(async () => { const attempt = await ownedAttempt(ctx.id, id); assertAttemptEnrollment(attempt, ctx); return serializeWeeklyAssessmentAttempt(await expire(attempt)); });
}
export interface WeeklyAnswerInput { questionId: string; selectedOptionIndex: number | null }
function validateAnswers(input: unknown): WeeklyAnswerInput[] {
  if (!Array.isArray(input) || input.length > L.QUESTION_COUNT) return fail("INVALID_ANSWERS", "Invalid answers.");
  const seen = new Set<string>();
  return input.map(a => { if (!a || typeof a !== "object" || Array.isArray(a) || Object.keys(a).some(k => k !== "questionId" && k !== "selectedOptionIndex") || typeof a.questionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(a.questionId) || seen.has(a.questionId) || (a.selectedOptionIndex !== null && (!Number.isInteger(a.selectedOptionIndex) || a.selectedOptionIndex < 0 || a.selectedOptionIndex > 3))) return fail("INVALID_ANSWER", "Invalid or duplicate answer."); seen.add(a.questionId); return { questionId: a.questionId, selectedOptionIndex: a.selectedOptionIndex }; });
}
async function mutate(authenticatedStudentId: string, id: string, input: unknown, submit: boolean) {
  const answers = validateAnswers(input);
  const ctx = await studentContext(authenticatedStudentId);
  return retry(async () => {
    const owned = await ownedAttempt(ctx.id, id);
    assertAttemptEnrollment(owned, ctx);
    const attempt = await expire(owned);
    if (attempt.status !== "in-progress") return serializeWeeklyAssessmentAttempt(attempt);
    assertAttemptEnrollment(attempt, await studentContext(authenticatedStudentId));
    const updated = submit ? await submitWeeklyAssessmentAttempt(ctx.id, id, { answers }) : await saveWeeklyAssessmentAttemptAnswers(ctx.id, id, { answers });
    return serializeWeeklyAssessmentAttempt(updated);
  });
}
export const saveWeeklyAssessmentAnswers = (studentId: string, id: string, answers: unknown) => mutate(studentId, id, answers, false);
export const submitWeeklyAssessment = (studentId: string, id: string, answers: unknown = []) => mutate(studentId, id, answers, true);
export async function listWeeklyAssessmentResults(request: NextRequest, assessmentId: string, page = 1, limit = 25) {
  assertStudentAdminRequestOrigin(request);
  await authorizeReviewer(request);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_PAGINATION", "Invalid pagination.");
  const model = await getWeeklyAssessmentAttemptModel();
  const finalStatuses: WeeklyAssessmentAttemptStatus[] = ["submitted", "expired"];
  const filter = { assessmentId: objectId(assessmentId), flowVersion: 2, status: { $in: finalStatuses } };
  const [records, total] = await Promise.all([model.find(filter).select("-answerKey").sort({ submittedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(8000).lean().exec(), model.countDocuments(filter).maxTimeMS(8000).exec()]);
  assertStudentAdminRequestOrigin(request);
  await authorizeReviewer(request);
  return { records: records.map(record => serializeWeeklyAssessmentAttemptForAdmin(record)), total, page, limit, totalPages: Math.ceil(total / limit) };
}
export async function finalizeExpiredWeeklyAssessments(request: NextRequest, limit = 100) {
  assertStudentAdminRequestOrigin(request);
  await authorizeReviewer(request);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_LIMIT", "Invalid batch limit.");
  if (request.method !== "POST") return fail("METHOD_NOT_ALLOWED", "A POST request is required.", 405);
  const result = await retry(() => finalizeExpiredWeeklyAssessmentAttempts(limit));
  return result;
}

async function authorizeReviewer(request: NextRequest) {
  assertStudentAdminRequestOrigin(request);
  const admin = await requireStudentAdminPermissions(request, ["internships", "manageInternshipAssessments"]);
  if (admin.mainAdminApproved !== true) return fail("MAIN_ADMIN_APPROVAL_REQUIRED", "Main Admin approval is required.", 403);
  return admin;
}

export async function releaseWeeklyAssessmentResult(request: NextRequest, id: string) {
  const admin = await authorizeReviewer(request);
  if (request.method !== "POST" && request.method !== "PATCH") return fail("METHOD_NOT_ALLOWED", "A mutation request is required.", 405);
  const reviewerId = objectId(String(admin.adminId));
  const validatedId = attemptId(id);
  const model = await getWeeklyAssessmentAttemptModel();
  const record = await model.findOne({ attemptId: validatedId, flowVersion: 2 }).select("_id status assessmentDueAt").maxTimeMS(8000).lean().exec();
  if (!record) return fail("ATTEMPT_NOT_FOUND", "Attempt not found.", 404);
  if (record.status === "in-progress" || record.assessmentDueAt.getTime() > Date.now()) return fail("REVIEW_NOT_READY", "The examination window must close before release.", 409);
  const fresh = await authorizeReviewer(request);
  if (String(fresh.adminId) !== String(admin.adminId)) return fail("SESSION_CHANGED", "Administrator session changed.", 403);
  return retry(() => releaseWeeklyAssessmentAnswerKey(validatedId, reviewerId));
}

export async function getWeeklyAssessmentReleasedAnswers(authenticatedStudentId: string, id: string) {
  const ctx = await studentContext(authenticatedStudentId);
  const attempt = await ownedAttempt(ctx.id, id);
  assertAttemptEnrollment(attempt, ctx);
  if (attempt.assessmentDueAt.getTime() > Date.now()) return fail("REVIEW_NOT_READY", "The examination window has not closed.", 409);
  const result = await retry(() => getReleasedWeeklyAssessmentAnswerKey(ctx.id, id));
  assertAttemptEnrollment(attempt, await studentContext(authenticatedStudentId));
  return result;
}

export async function getWeeklyAssessmentCompletionProgress(authenticatedStudentId: string) {
  const ctx = await studentContext(authenticatedStudentId);
  const progress = await getVerifiedStudentProgress(String(ctx.id));
  const latest = await studentContext(authenticatedStudentId);
  if (JSON.stringify(latest.eligibility) !== JSON.stringify(ctx.eligibility)) return fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh and retry.", 409);
  return progress;
}
