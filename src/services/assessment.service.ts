import "server-only";
import mongoose, { type Model } from "mongoose";
import { connectDB } from "@/lib/db";
import StudentModel, { canStudentReplaceInternshipPlan } from "@/models/Student";
import getAssessmentAttemptModel, {
  ASSESSMENT_CONSTANTS,
  getAssessmentPlanEligibility,
  hasOfficialAssessmentEvidence,
  getVerifiedAssessmentPlanEligibility,
  persistSelectionFinalResult,
  type AssessmentPhase,
  type IAssessmentAttempt,
} from "@/models/AssessmentAttempt";
import {
  startAssessment as startStudentAssessment,
  submitAssessmentResult as submitStudentAssessmentResult,
  type ServiceResult,
} from "@/services/student.service";
const C = ASSESSMENT_CONSTANTS;
const ACTIVE_STATUSES = ["in-progress", "coding-in-progress"] as const;
const LOCKING_STATUSES = [...ACTIVE_STATUSES, "submitted", "evaluating"] as const;
const EVALUATION_STATUSES = ["submitted", "evaluating"] as const;
const MAX_HISTORY_LIMIT = 50;
const MAX_ID_LENGTH = 200;
const MAX_TEXT_LENGTH = 300;
const MAX_INCREMENT = 100;
const SELECTION_WINDOW_MS = 72 * 60 * 60 * 1000;
type AnyRecord = Record<string, unknown>;
export interface AssessmentStartInput {
  studentId: string;
  assessmentId?: string;
  domain?: string;
  internshipTrack?: string;
}
export interface AssessmentResultInput {
  studentId: string;
  score: number;
  passingScore?: number;
  resultStatus?: "passed" | "failed";
}
export interface AssessmentAttemptInput {
  studentId: string;
  attemptId: string;
}
export interface AssessmentIntegrityInput extends AssessmentAttemptInput {
  tabSwitches?: number;
  fullscreenExitCount?: number;
  copyAttempts?: number;
  pasteAttempts?: number;
  shortcutAttempts?: number;
}
export interface AssessmentStatus {
  available: boolean;
  status: string;
  attemptId?: string;
  currentPhase?: string;
  remainingSeconds?: number;
  finalDeadline?: Date;
  totalQuestions: number;
  mcqQuestions: number;
  codingQuestions: number;
  totalMarks: number;
  passingMarks: number;
  passingPercentage: number;
  score?: number | null;
  percentage?: number | null;
  passed?: boolean;
  failed?: boolean;
  internshipSelectionUnlocked: boolean;
  internshipSelectionDeadlineAt?: Date;
  internshipSelectionRemainingSeconds?: number;
  internshipSelectionWindowExpired?: boolean;
}
export interface SafeAssessmentQuestion {
  questionId: string;
  section: string;
  order: number;
  marks: number;
}
export interface SafeAssessmentAttempt {
  attemptId: string;
  assessmentId: string;
  studentId: string;
  domain: string;
  internshipTrack: string;
  status: string;
  currentPhase: string;
  questions: SafeAssessmentQuestion[];
  startedAt?: Date;
  mcqStartedAt?: Date;
  mcqDeadline?: Date;
  codingStartedAt?: Date;
  codingDeadline?: Date;
  finalDeadline?: Date;
  remainingSeconds: number;
  mcqRemainingSeconds: number;
  codingRemainingSeconds: number;
  totalMarks: number;
  passingMarks: number;
  score?: number;
  percentage?: number;
  passed?: boolean;
  tabSwitches: number;
  fullscreenExitCount: number;
  copyAttempts: number;
  pasteAttempts: number;
  shortcutAttempts: number;
  createdAt?: Date;
  updatedAt?: Date;
}
export interface AssessmentHistoryItem {
  attemptId: string;
  assessmentId: string;
  status: string;
  currentPhase: string;
  score: number;
  percentage: number;
  passingMarks: number;
  passed: boolean;
  startedAt?: Date;
  submittedAt?: Date;
  evaluatedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}
export class AssessmentServiceError extends Error {
  public readonly code: string;
  public readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "AssessmentServiceError";
    this.code = code;
    this.status = status;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
function cleanString(value: unknown, maxLength = MAX_TEXT_LENGTH): string {
  if (typeof value !== "string") return "";
  const normalized = value.trim();
  return normalized.length <= maxLength && !/[\u0000-\u001f\u007f]/.test(normalized) ? normalized : "";
}
function normalizeStatus(value: unknown): string {
  return cleanString(value, 100).toLowerCase();
}
function numberValue(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function safeDate(value: unknown): Date | undefined {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) return date;
  }
  return undefined;
}
function clampScore(value: unknown): number {
  return Math.max(0, Math.min(C.TOTAL_MARKS, numberValue(value, 0)));
}
function clampPercentage(value: unknown): number {
  return Math.max(0, Math.min(100, numberValue(value, 0)));
}
function clampIncrement(value: unknown): number {
  return Math.min(MAX_INCREMENT, Math.max(0, Math.floor(numberValue(value, 0))));
}
function getRemainingSeconds(deadline: unknown): number {
  const date = safeDate(deadline);
  return date ? Math.max(0, Math.ceil((date.getTime() - Date.now()) / 1000)) : 0;
}
function isActiveStatus(value: unknown): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(normalizeStatus(value));
}
async function ensureMainDatabase(): Promise<void> {
  await connectDB();
}
async function getAttemptModel(): Promise<Model<IAssessmentAttempt>> {
  return getAssessmentAttemptModel();
}
async function findStudent(studentId: string) {
  const id = cleanString(studentId, MAX_ID_LENGTH);
  if (!id) return null;
  await ensureMainDatabase();
  return StudentModel.findOne({ studentId: id }).exec();
}
async function findStudentAndAttempt(
  studentId: string,
  attemptId: string,
 ) {
  const student = await findStudent(studentId);
  if (!student) return null;
  const Attempt = await getAttemptModel();
  const attempt = await Attempt.findOne({
    attemptId: cleanString(attemptId, MAX_ID_LENGTH),
    studentId: student._id,
  }).select("+answerKey").exec();
  return attempt ? { student, attempt } : null;
}
async function findActiveAttempt(studentObjectId: mongoose.Types.ObjectId) {
  const Attempt = await getAttemptModel();
  return Attempt.findOne({
    studentId: studentObjectId,
    status: { $in: ACTIVE_STATUSES },
  }).sort({ createdAt: -1 }).exec();
}
async function findLockingAttempt(studentObjectId: mongoose.Types.ObjectId) {
  const Attempt = await getAttemptModel();
  return Attempt.findOne({
    studentId: studentObjectId,
    status: { $in: LOCKING_STATUSES },
  }).sort({ createdAt: -1 }).exec();
}
function calculatePhase(attempt: AnyRecord): AssessmentPhase {
  const finalDeadline = safeDate(attempt.finalDeadline);
  if (!finalDeadline || Date.now() >= finalDeadline.getTime()) return "completed";
  return "mcq";
}
function sanitizeQuestion(raw: unknown): SafeAssessmentQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const q = raw as AnyRecord;
  const questionId = cleanString(q.questionId ?? q.id, MAX_ID_LENGTH);
  if (!questionId) return null;
  return {
    questionId,
    section: normalizeStatus(q.section),
    order: Math.max(0, Math.floor(numberValue(q.order))),
    marks: Math.max(0, Math.min(C.TOTAL_MARKS, numberValue(q.marks))),
  };
}
function serializeAttempt(value: unknown): SafeAssessmentAttempt {
  const raw = value as AnyRecord;
  const phase = isActiveStatus(raw.status) ? calculatePhase(raw) : "completed";
  const mcqDeadline = safeDate(raw.mcqDeadline);
  const codingDeadline = safeDate(raw.codingDeadline);
  const finalDeadline = safeDate(raw.finalDeadline);
  return {
    attemptId: cleanString(raw.attemptId, MAX_ID_LENGTH),
    assessmentId: cleanString(raw.assessmentId, MAX_ID_LENGTH),
    studentId: String(raw.studentId ?? ""),
    domain: cleanString(raw.domain),
    internshipTrack: cleanString(raw.internshipTrack),
    status: normalizeStatus(raw.status),
    currentPhase: phase,
    questions: (Array.isArray(raw.questions) ? raw.questions : [])
      .map(sanitizeQuestion)
      .filter((q: SafeAssessmentQuestion | null): q is SafeAssessmentQuestion => q !== null)
      .slice(0, C.MCQ_COUNT + C.CODING_COUNT),
    startedAt: safeDate(raw.startedAt),
    mcqStartedAt: safeDate(raw.mcqStartedAt),
    mcqDeadline,
    codingStartedAt: safeDate(raw.codingStartedAt),
    codingDeadline,
    finalDeadline,
    remainingSeconds: isActiveStatus(raw.status) ? getRemainingSeconds(finalDeadline) : 0,
    mcqRemainingSeconds: isActiveStatus(raw.status) ? getRemainingSeconds(mcqDeadline) : 0,
    codingRemainingSeconds: isActiveStatus(raw.status) ? getRemainingSeconds(codingDeadline) : 0,
    totalMarks: C.TOTAL_MARKS,
    passingMarks: numberValue(raw.passingMarks, C.PASSING_MARKS),
    score: ["passed", "failed"].includes(normalizeStatus(raw.status)) ? clampScore(raw.totalScore) : undefined,
    percentage: ["passed", "failed"].includes(normalizeStatus(raw.status)) ? clampPercentage(raw.percentage) : undefined,
    passed: raw.passed === true,
    tabSwitches: Math.max(0, numberValue(raw.tabSwitches)),
    fullscreenExitCount: Math.max(0, numberValue(raw.fullscreenExitCount)),
    copyAttempts: Math.max(0, numberValue(raw.copyAttempts)),
    pasteAttempts: Math.max(0, numberValue(raw.pasteAttempts)),
    shortcutAttempts: Math.max(0, numberValue(raw.shortcutAttempts)),
    createdAt: safeDate(raw.createdAt),
    updatedAt: safeDate(raw.updatedAt),
  };
}
async function expireAttemptIfRequired(attempt: {
  _id: mongoose.Types.ObjectId;
  status: unknown;
  finalDeadline: unknown;
}): Promise<boolean> {
  if (!isActiveStatus(attempt.status)) return false;
  const deadline = safeDate(attempt.finalDeadline);
  if (!deadline) throw new AssessmentServiceError("ASSESSMENT_DEADLINE_INVALID", "Assessment deadline requires reconciliation.", 409);
  if (Date.now() < deadline.getTime()) return false;
  const Attempt = await getAttemptModel();
  const now = new Date();
  const session = await Attempt.db.startSession();
  try {
    await session.withTransaction(async () => {
      const current = await Attempt.findById(attempt._id).select("+answerKey +codingStartedAt +codingDeadline").session(session).exec();
      if (!current || !isActiveStatus(current.status)) return;
      if (!current.finalDeadline || current.finalDeadline > now) throw new AssessmentServiceError("ASSESSMENT_STATE_CONFLICT", "Assessment deadline changed.", 409);
      if (current.flowVersion === 2) {
        await persistSelectionFinalResult(current, session, now);
        return;
      }
      const result = await Attempt.updateOne(
    {
      _id: attempt._id as mongoose.Types.ObjectId,
      status: { $in: ACTIVE_STATUSES },
      finalDeadline: { $lte: now },
    },
    {
      $set: {
        status: "expired",
        currentPhase: "completed",
        lastActivityAt: now,
      },
    },
  ).session(session).exec();
      if (result.modifiedCount !== 1) throw new AssessmentServiceError("ASSESSMENT_STATE_CONFLICT", "Assessment deadline state changed. Retry safely.", 409);
    });
    return true;
  } finally {
    await session.endSession();
  }
}
function errorResult<T = unknown>(context: string, error: unknown): ServiceResult<T> {
  if (error instanceof AssessmentServiceError) {
    return { success: false, message: error.message, code: error.code } as ServiceResult<T>;
  }
  console.error(context, error instanceof Error ? error.name : "UnknownError");
  if (error instanceof mongoose.Error) {
    return {
      success: false,
      message: "Database error while processing assessment.",
      code: "DATABASE_ERROR",
    } as ServiceResult<T>;
  }
  return {
    success: false,
    message: "Unable to process assessment request right now. Please try again later.",
    code: "INTERNAL_SERVER_ERROR",
  } as ServiceResult<T>;
}
function normalizeDomain(value: unknown): string {
  return cleanString(value, 180).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
}

function applicantAccessAllowed(record: AnyRecord): boolean {
  const lockedUntil = safeDate(record.lockedUntil);
  return normalizeStatus(record.applicationStatus) === "approved" &&
    normalizeStatus(record.adminApprovalStatus) === "approved" && record.isActive !== false &&
    record.loginEnabled === true && record.accountLocked !== true && !record.initialCredentialsRevokedAt &&
    (!record.lockedUntil || (!!lockedUntil && lockedUntil.getTime() <= Date.now())) &&
    (record.flowVersion !== 2 || record.emailVerified === true);
}

function originalApplicantExpiry(record: AnyRecord): Date | undefined {
  const issued = safeDate(record.credentialsGeneratedAt);
  const expires = safeDate(record.credentialsExpiresAt);
  if (!issued || !expires || issued.getTime() > Date.now() ||
      expires.getTime() !== issued.getTime() + SELECTION_WINDOW_MS) return undefined;
  return expires;
}

async function synchronizeOfficialResult(studentId: string, attemptId: string): Promise<AnyRecord> {
  const found = await findStudentAndAttempt(studentId, attemptId);
  if (!found) throw new AssessmentServiceError("ATTEMPT_NOT_FOUND", "Assessment evidence was not found.", 404);
  const { student, attempt } = found;
  const record = student.toObject() as unknown as AnyRecord;
  const status = normalizeStatus(attempt.status);
  const score = attempt.totalScore;
  const declared = safeDate(attempt.resultDeclaredAt);
  const passed = status === "passed";
  const Attempt = await getAttemptModel();
  const latest = await Attempt.findOne({ studentId: student._id }).sort({ createdAt: -1, _id: -1 }).select("_id").lean().exec();
  if (!hasOfficialAssessmentEvidence(attempt) || !latest || String(latest._id) !== String(attempt._id) || !["passed", "failed"].includes(status) || !Number.isSafeInteger(score) || score < 0 || score > C.TOTAL_MARKS || passed !== isPassingScore(score) || attempt.passed !== passed || !declared || declared.getTime() > Date.now() || !safeDate(attempt.submittedAt) || attempt.mcqAnswers.reduce((sum, answer) => sum + answer.marksAwarded, 0) !== score) {
    throw new AssessmentServiceError("ASSESSMENT_EVIDENCE_INVALID", "Official assessment evidence requires reconciliation.", 409);
  }
  if (record.flowVersion === 2 && (attempt.flowVersion !== 2 ||
      !record.selectionAttemptId || String(record.selectionAttemptId) !== String(attempt._id) ||
      !record.applicationId || String(record.applicationId) !== String(attempt.applicationId) ||
      !record.applicantId || String(record.applicantId) !== String(attempt.applicantId) ||
      !record.selectionAssessmentId || String(record.selectionAssessmentId) !== String(attempt.assessmentRef))) {
    throw new AssessmentServiceError("ASSESSMENT_RECORD_CONFLICT", "Official assessment identity requires reconciliation.", 409);
  }
  const domain = normalizeDomain(record.selectionAssessmentDomain || record.applicationDomain || record.assessmentDomain || record.selectedInternshipDomain || record.internshipDomain || record.selectedDomain || record.internshipTrack);
  if (!domain || domain !== normalizeDomain(attempt.domain) || normalizeStatus(record.applicationStatus) !== "approved" || normalizeStatus(record.adminApprovalStatus) !== "approved") {
    throw new AssessmentServiceError("ASSESSMENT_RECORD_CONFLICT", "Assessment domain or application approval does not match the official record.", 409);
  }
  const originalExpiry = originalApplicantExpiry(record);
  const official = getVerifiedAssessmentPlanEligibility(attempt);
  const effective = record.flowVersion === 2
    ? (originalExpiry ? getVerifiedAssessmentPlanEligibility(attempt, new Date(), originalExpiry) : { eligible: false, expired: false, selectionDeadline: null })
    : official;
  const deadline = record.flowVersion === 2 ? effective.selectionDeadline : official.selectionDeadline;
  if (passed && (!deadline || deadline.getTime() > declared.getTime() + SELECTION_WINDOW_MS)) {
    throw new AssessmentServiceError("ASSESSMENT_WINDOW_INVALID", "Official plan selection deadline requires Main Admin reconciliation.", 409);
  }
  const currentDeadline = safeDate(record.internshipSelectionDeadlineAt);
  const matches = normalizeStatus(record.assessmentStatus) === status && normalizeStatus(record.resultStatus) === status && record.assessmentScore === score && safeDate(record.resultDeclaredAt)?.getTime() === declared.getTime() && (!passed || (!!deadline && currentDeadline?.getTime() === deadline.getTime() && safeDate(record.internshipSelectionWindowStartedAt)?.getTime() === declared.getTime()));
  if (matches && (!passed || !effective.eligible || record.internshipApplicationAllowed === true || record.paymentStatus === "paid")) return record;
  if (record.internshipSelectionAt || record.internshipPlanCode || record.razorpayOrderId || record.razorpayPaymentId || record.paymentAttemptGroupId || record.paymentVerifiedAt || record.paymentCompletedAt || record.paymentRefundedAt || record.paymentReconciliationRequired === true || record.initialCredentialsRevokedAt || normalizeStatus(record.paymentStatus) !== "unpaid" || record.journeyExpired === true || record.internshipSelectionWindowExpired === true || record.isActive === false || record.accountLocked === true || record.loginEnabled !== true || (passed && currentDeadline && deadline && currentDeadline < deadline)) {
    throw new AssessmentServiceError("ASSESSMENT_RECORD_CONFLICT", "Assessment lifecycle requires reconciliation.", 409);
  }
  if (!["passed", "failed"].includes(normalizeStatus(record.assessmentStatus))) {
    const sync = await submitStudentAssessmentResult({ studentId, score, passingScore: C.PASSING_MARKS, resultStatus: passed ? "passed" : "failed" });
    if (!sync.success) throw new AssessmentServiceError("ASSESSMENT_FINALIZED_SYNC_PENDING", "Student lifecycle synchronization is pending.", 409);
  }
  const refreshed = await findStudent(studentId);
  if (!refreshed) throw new AssessmentServiceError("STUDENT_NOT_FOUND", "Student account was not found.", 404);
  const snapshot = refreshed.toObject() as unknown as AnyRecord;
  const filter = { _id: student._id, updatedAt: snapshot.updatedAt, applicationStatus: "approved", adminApprovalStatus: "approved", paymentStatus: "unpaid", internshipSelectionAt: null, internshipPlanCode: { $in: [null, ""] }, razorpayOrderId: { $in: [null, ""] }, razorpayPaymentId: { $in: [null, ""] }, paymentAttemptGroupId: { $in: [null, ""] }, paymentVerifiedAt: null, paymentCompletedAt: null, paymentRefundedAt: null, paymentReconciliationRequired: { $ne: true }, initialCredentialsRevokedAt: null, isActive: { $ne: false }, loginEnabled: true, accountLocked: { $ne: true }, journeyExpired: { $ne: true }, internshipSelectionWindowExpired: { $ne: true } };
  const fields: AnyRecord = { assessmentScore: score, assessmentPassingScore: C.PASSING_MARKS, assessmentStatus: status, resultStatus: status, resultDeclaredAt: declared, resultVisibleAt: declared, assessmentSubmittedAt: attempt.submittedAt, assessmentEvaluatedAt: safeDate(attempt.evaluatedAt) ?? declared, internshipApplicationAllowed: passed && effective.eligible };
  if (passed && deadline) Object.assign(fields, { internshipSelectionWindowStartedAt: declared, internshipSelectionDeadlineAt: deadline, internshipSelectionWindowExpired: effective.expired, internshipStatus: effective.expired ? "expired" : "available", internshipSelectionExpiredAt: effective.expired ? effective.selectionDeadline : null });
  const updated = await StudentModel.findOneAndUpdate(filter as unknown as Parameters<typeof StudentModel.findOneAndUpdate>[0], { $set: fields }, { returnDocument: "after", runValidators: true }).exec();
  if (!updated) throw new AssessmentServiceError("ASSESSMENT_FINALIZED_SYNC_PENDING", "Student lifecycle changed during synchronization. Retry safely.", 409);
  return updated.toObject() as unknown as AnyRecord;
}

function planEligibility(student: AnyRecord, attempt?: AnyRecord) {
  const official = attempt ? getAssessmentPlanEligibility({
    status: attempt.status as IAssessmentAttempt["status"],
    passed: attempt.passed === true,
    totalScore: typeof attempt.totalScore === "number" ? attempt.totalScore : -1,
    resultDeclaredAt: safeDate(attempt.resultDeclaredAt),
    passingMarks: typeof attempt.passingMarks === "number" ? attempt.passingMarks : undefined,
  }) : null;
  const originalExpiry = originalApplicantExpiry(student);
  const storedDeadline = official?.selectionDeadline ?? undefined;
  const deadline = storedDeadline && student.flowVersion === 2
    ? (originalExpiry ? new Date(Math.min(storedDeadline.getTime(), originalExpiry.getTime())) : undefined)
    : storedDeadline;
  const remaining = getRemainingSeconds(deadline);
  const declared = safeDate(attempt?.resultDeclaredAt);
  const exactWindow = !!declared && !!storedDeadline && declared.getTime() <= Date.now() && storedDeadline.getTime() === declared.getTime() + SELECTION_WINDOW_MS && safeDate(student.internshipSelectionDeadlineAt)?.getTime() === deadline?.getTime() && safeDate(student.resultDeclaredAt)?.getTime() === declared.getTime();
  const expired = student.internshipSelectionWindowExpired === true || (!!deadline && remaining === 0);
  return {
    internshipSelectionUnlocked:
      normalizeStatus(student.applicationStatus) === "approved" &&
      normalizeStatus(student.adminApprovalStatus) === "approved" &&
      applicantAccessAllowed(student) && student.journeyExpired !== true &&
      student.loginEnabled === true && student.accountLocked !== true &&
      normalizeStatus(student.resultStatus) === "passed" &&
      student.internshipApplicationAllowed === true &&
      official?.eligible === true && !!deadline && deadline.getTime() > Date.now() && exactWindow && !expired &&
      student.paymentReconciliationRequired !== true && !student.paymentRefundedAt && !student.initialCredentialsRevokedAt &&
      canStudentReplaceInternshipPlan(student as Parameters<typeof canStudentReplaceInternshipPlan>[0]),
    internshipSelectionDeadlineAt: deadline,
    internshipSelectionRemainingSeconds: remaining,
    internshipSelectionWindowExpired: expired,
  };
}

function eligibility(student: AnyRecord): { valid: boolean; code?: string; message?: string } {
  if (student.flowVersion === 2) {
    const expiry = originalApplicantExpiry(student);
    if (!expiry || expiry.getTime() <= Date.now()) {
      return { valid: false, code: "APPLICANT_CREDENTIALS_EXPIRED", message: "Applicant credential validity has expired or requires reconciliation." };
    }
  }
  if (normalizeStatus(student.applicationStatus) !== "approved" || normalizeStatus(student.adminApprovalStatus) !== "approved") {
    return { valid: false, code: "APPLICATION_NOT_APPROVED", message: "Student application must be approved before assessment." };
  }
  if (!applicantAccessAllowed(student) || student.journeyExpired === true) {
    return { valid: false, code: "LOGIN_NOT_ENABLED", message: "Student login is currently disabled." };
  }
  if (student.paymentReconciliationRequired === true || student.paymentVerifiedAt || student.paymentCompletedAt || student.paymentRefundedAt || student.internshipSelectionAt || student.initialCredentialsRevokedAt || student.internshipSelectionWindowExpired === true || normalizeStatus(student.paymentStatus) !== "unpaid") {
    return { valid: false, code: "ASSESSMENT_LIFECYCLE_CONFLICT", message: "Student lifecycle requires Main Admin review before another assessment." };
  }
  const status = normalizeStatus(student.assessmentStatus);
  if (["passed", "evaluated", "submitted", "evaluating"].includes(status) || (student.flowVersion === 2 && status === "failed")) {
    return { valid: false, code: "ASSESSMENT_ALREADY_COMPLETED", message: "Assessment has already been completed." };
  }
  return { valid: true };
}
export function getAssessmentConfiguration() {
  return {
    mcqCount: C.MCQ_COUNT,
    codingCount: C.CODING_COUNT,
    totalQuestions: C.MCQ_COUNT + C.CODING_COUNT,
    mcqMarksPerQuestion: C.MCQ_MARKS_PER_QUESTION,
    codingMarksPerQuestion: C.CODING_MARKS_PER_QUESTION,
    mcqTotalMarks: C.MCQ_TOTAL_MARKS,
    codingTotalMarks: C.CODING_TOTAL_MARKS,
    totalMarks: C.TOTAL_MARKS,
    passingMarks: C.PASSING_MARKS,
    passingPercentage: C.PASSING_PERCENTAGE,
    mcqDurationMinutes: C.MCQ_DURATION_MINUTES,
    codingDurationMinutes: C.CODING_DURATION_MINUTES,
    totalDurationMinutes: C.TOTAL_DURATION_MINUTES,
    mcqDurationSeconds: C.MCQ_DURATION_SECONDS,
    codingDurationSeconds: C.CODING_DURATION_SECONDS,
    totalDurationSeconds: C.TOTAL_DURATION_SECONDS,
  };
}
export async function startAssessment(input: AssessmentStartInput): Promise<ServiceResult> {
  try {
    const studentId = cleanString(input?.studentId, MAX_ID_LENGTH);
    if (!studentId) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    const student = await findStudent(studentId);
    if (!student) return { success: false, message: "Student account was not found.", code: "STUDENT_NOT_FOUND" };
    const check = eligibility(student.toObject ? student.toObject() : student);
    if (!check.valid) return { success: false, message: check.message ?? "Assessment is not available.", code: check.code ?? "ASSESSMENT_NOT_AVAILABLE" };
    if ((student.toObject() as unknown as AnyRecord).flowVersion === 2) {
      const Attempt = await getAttemptModel();
      const latest = await Attempt.findOne({ studentId: student._id }).sort({ createdAt: -1, _id: -1 }).select("status").lean().exec();
      if (latest && !isActiveStatus(latest.status) && !(EVALUATION_STATUSES as readonly string[]).includes(normalizeStatus(latest.status))) {
        return { success: false, message: "Assessment has already been completed.", code: "ASSESSMENT_ALREADY_COMPLETED" };
      }
    }
    const existing = await findLockingAttempt(student._id as mongoose.Types.ObjectId);
    if (existing) {
      const existingStatus = normalizeStatus(existing.status);
      if (isActiveStatus(existingStatus)) {
        const expired = await expireAttemptIfRequired(existing);
        if (!expired) {
          return {
            success: true,
            message: "An active assessment attempt already exists. Resume the existing attempt.",
            code: "ASSESSMENT_ATTEMPT_ACTIVE",
            data: {
              resumed: true,
              attemptId: existing.attemptId,
              assessment: serializeAttempt(existing.toObject ? existing.toObject() : existing),
            },
          };
        }
        if (student.flowVersion === 2) {
          await synchronizeOfficialResult(studentId, existing.attemptId);
          return { success: false, message: "Assessment time ended and saved answers were evaluated.", code: "ASSESSMENT_ALREADY_COMPLETED" };
        }
      } else {
        return {
          success: false,
          message: "An assessment attempt is already submitted or being evaluated.",
          code: "ASSESSMENT_EVALUATION_PENDING",
          data: { attemptId: cleanString(existing.attemptId, MAX_ID_LENGTH), status: existingStatus },
        };
      }
    }
    return await startStudentAssessment(studentId);
  } catch (error) {
    return errorResult("[AssessmentService] startAssessment", error);
  }
}
export async function submitAssessmentResult(input: AssessmentResultInput): Promise<ServiceResult> {
  try {
    const studentId = cleanString(input?.studentId, MAX_ID_LENGTH);
    const score = typeof input?.score === "number" && Number.isSafeInteger(input.score) ? input.score : -1;
    if (!studentId) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    if (score < 0 || score > C.TOTAL_MARKS) {
      return { success: false, message: `Assessment score must be between 0 and ${C.TOTAL_MARKS}.`, code: "INVALID_ASSESSMENT_SCORE" };
    }
    const student = await findStudent(studentId);
    if (!student) return { success: false, message: "Student account was not found.", code: "STUDENT_NOT_FOUND" };
    const Attempt = await getAttemptModel();
    const attempt = await Attempt.findOne({ studentId: student._id, status: { $in: EVALUATION_STATUSES } }).sort({ createdAt: -1 }).lean().exec();
    if (!attempt) return { success: false, message: "A submitted attempt is required.", code: "ATTEMPT_NOT_EVALUATING" };
    if (input.passingScore !== undefined && input.passingScore !== C.PASSING_MARKS) return { success: false, message: "Passing marks cannot be overridden.", code: "INVALID_PASSING_SCORE" };
    if (input.resultStatus && input.resultStatus !== getResultStatus(score)) return { success: false, message: "Assessment result does not match the score.", code: "INVALID_ASSESSMENT_RESULT" };
    return finalizeAssessmentAttempt({ studentId, attemptId: attempt.attemptId, score });
  } catch (error) {
    return errorResult("[AssessmentService] submitAssessmentResult", error);
  }
}
export async function getActiveAttempt(studentId: string): Promise<ServiceResult<{ active: boolean; attempt?: SafeAssessmentAttempt }>> {
  try {
    const id = cleanString(studentId, MAX_ID_LENGTH);
    if (!id) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    const student = await findStudent(id);
    if (!student) return { success: false, message: "Student account was not found.", code: "STUDENT_NOT_FOUND" };
    const attempt = await findActiveAttempt(student._id as mongoose.Types.ObjectId);
    if (!attempt) return { success: true, message: "No active assessment attempt exists.", code: "NO_ACTIVE_ATTEMPT", data: { active: false } };
    if (await expireAttemptIfRequired(attempt)) {
      return { success: true, message: "Assessment attempt has expired.", code: "ASSESSMENT_EXPIRED", data: { active: false } };
    }
    return { success: true, message: "Active assessment attempt loaded successfully.", code: "ACTIVE_ATTEMPT_FOUND", data: { active: true, attempt: serializeAttempt(attempt.toObject ? attempt.toObject() : attempt) } };
  } catch (error) {
    return errorResult("[AssessmentService] getActiveAttempt", error);
  }
}
export async function getAssessmentAttempt(input: AssessmentAttemptInput): Promise<ServiceResult<{ attempt: SafeAssessmentAttempt }>> {
  try {
    const studentId = cleanString(input?.studentId, MAX_ID_LENGTH);
    const attemptId = cleanString(input?.attemptId, MAX_ID_LENGTH);
    if (!studentId) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    if (!attemptId) return { success: false, message: "Assessment attempt ID is required.", code: "INVALID_ATTEMPT_ID" };
    const found = await findStudentAndAttempt(studentId, attemptId);
    if (!found) return { success: false, message: "Assessment attempt was not found.", code: "ATTEMPT_NOT_FOUND" };
    const record = found.attempt.toObject ? found.attempt.toObject() : found.attempt;
    return { success: true, message: "Assessment attempt loaded successfully.", code: "ATTEMPT_LOADED", data: { attempt: serializeAttempt(record) } };
  } catch (error) {
    return errorResult("[AssessmentService] getAssessmentAttempt", error);
  }
}
export async function getAssessmentStatus(studentId: string): Promise<ServiceResult<AssessmentStatus>> {
  try {
    const id = cleanString(studentId, MAX_ID_LENGTH);
    if (!id) {
      return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    }
    const student = await findStudent(id);
    if (!student) {
      return { success: false, message: "Student account was not found.", code: "STUDENT_NOT_FOUND" };
    }
    let record = student.toObject ? student.toObject() : student;
    const studentObjectId = student._id as mongoose.Types.ObjectId;
    const studentStatus = normalizeStatus(record.assessmentStatus) || "not-started";
    const rawStudentScore = Number(record.assessmentScore);
    const studentScore = Number.isFinite(rawStudentScore) ? clampScore(rawStudentScore) : null;
    const Attempt = await getAttemptModel();
    const activeAttempt = await findActiveAttempt(studentObjectId);
    if (activeAttempt) {
      const expired = await expireAttemptIfRequired(activeAttempt);
      if (!expired) {
        const safe = serializeAttempt(
          activeAttempt.toObject ? activeAttempt.toObject() : activeAttempt,
        );
        return {
          success: true,
          message: "Assessment status loaded successfully.",
          code: "ASSESSMENT_STATUS_LOADED",
          data: {
            available: true,
            status: normalizeStatus(activeAttempt.status) || studentStatus,
            attemptId: safe.attemptId,
            currentPhase: safe.currentPhase,
            remainingSeconds: safe.remainingSeconds,
            finalDeadline: safe.finalDeadline,
            totalQuestions: C.MCQ_COUNT + C.CODING_COUNT,
            mcqQuestions: C.MCQ_COUNT,
            codingQuestions: C.CODING_COUNT,
            totalMarks: C.TOTAL_MARKS,
            passingMarks: C.PASSING_MARKS,
            passingPercentage: C.PASSING_PERCENTAGE,
            score: safe.score ?? null,
            percentage: safe.percentage ?? null,
            passed: false,
            failed: false,
            internshipSelectionUnlocked: false,
          },
        };
      }
    }
    const latestAttempt = (await Attempt.findOne({ studentId: studentObjectId })
      .sort({ createdAt: -1, _id: -1 })
      .lean()
      .exec()) as AnyRecord | null;
    if (latestAttempt) {
      const attemptStatus = normalizeStatus(latestAttempt.status);
      if (attemptStatus === "passed" || attemptStatus === "failed") {
        record = await synchronizeOfficialResult(id, cleanString(latestAttempt.attemptId, MAX_ID_LENGTH)) as typeof record;
        const score = clampScore(latestAttempt.totalScore);
        const percentage = calculatePercentage(score);
        const passed = attemptStatus === "passed";
        const finalStatus = passed ? "passed" : "failed";
        return {
          success: true,
          message: "Final assessment result loaded successfully.",
          code: "ASSESSMENT_RESULT_FINAL",
          data: {
            available: false,
            status: finalStatus,
            attemptId: cleanString(latestAttempt.attemptId, MAX_ID_LENGTH),
            currentPhase: "completed",
            totalQuestions: C.MCQ_COUNT + C.CODING_COUNT,
            mcqQuestions: C.MCQ_COUNT,
            codingQuestions: C.CODING_COUNT,
            totalMarks: C.TOTAL_MARKS,
            passingMarks: numberValue(latestAttempt.passingMarks, C.PASSING_MARKS),
            passingPercentage: C.PASSING_PERCENTAGE,
            score,
            percentage,
            passed,
            failed: !passed,
            ...planEligibility(record, latestAttempt ?? undefined),
          },
        };
      }
      if (attemptStatus === "submitted" || attemptStatus === "evaluating") {
        return {
          success: true,
          message: "Assessment submitted; evaluation is still pending.",
          code: "ASSESSMENT_EVALUATION_PENDING",
          data: {
            available: false,
            status: attemptStatus,
            attemptId: cleanString(latestAttempt.attemptId, MAX_ID_LENGTH),
            currentPhase: "completed",
            totalQuestions: C.MCQ_COUNT + C.CODING_COUNT,
            mcqQuestions: C.MCQ_COUNT,
            codingQuestions: C.CODING_COUNT,
            totalMarks: C.TOTAL_MARKS,
            passingMarks: numberValue(latestAttempt.passingMarks, C.PASSING_MARKS),
            passingPercentage: C.PASSING_PERCENTAGE,
            score: null,
            percentage: null,
            passed: false,
            failed: false,
            internshipSelectionUnlocked: false,
          },
        };
      }
    }
    return {
      success: true,
      message: "Assessment status loaded successfully.",
      code: "ASSESSMENT_STATUS_LOADED",
      data: {
        available: eligibility(record).valid && (studentStatus === "not-started" || (record.flowVersion !== 2 && studentStatus === "failed")),
        status: studentStatus,
        totalQuestions: C.MCQ_COUNT + C.CODING_COUNT,
        mcqQuestions: C.MCQ_COUNT,
        codingQuestions: C.CODING_COUNT,
        totalMarks: C.TOTAL_MARKS,
        passingMarks: C.PASSING_MARKS,
        passingPercentage: C.PASSING_PERCENTAGE,
        score: studentScore,
        percentage: studentScore === null ? null : calculatePercentage(studentScore),
        passed: false,
        failed: studentStatus === "failed",
        ...planEligibility(record, latestAttempt ?? undefined),
        internshipSelectionUnlocked: studentStatus === "passed" && planEligibility(record, latestAttempt ?? undefined).internshipSelectionUnlocked,
      },
    };
  } catch (error) {
    return errorResult<AssessmentStatus>("[AssessmentService] getAssessmentStatus", error);
  }
}
export async function recordIntegrityEvents(input: AssessmentIntegrityInput): Promise<ServiceResult> {
  try {
    const studentId = cleanString(input?.studentId, MAX_ID_LENGTH);
    const attemptId = cleanString(input?.attemptId, MAX_ID_LENGTH);
    if (!studentId) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    if (!attemptId) return { success: false, message: "Assessment attempt ID is required.", code: "INVALID_ATTEMPT_ID" };
    const found = await findStudentAndAttempt(studentId, attemptId);
    if (!found) return { success: false, message: "Assessment attempt was not found.", code: "ATTEMPT_NOT_FOUND" };
    const { attempt } = found;
    const access = found.student.toObject() as unknown as AnyRecord;
    if (!applicantAccessAllowed(access) || access.journeyExpired === true || (access.flowVersion === 2 && !eligibility(access).valid)) return { success: false, message: "Assessment access is disabled.", code: "ASSESSMENT_ACCESS_DENIED" };
    if (await expireAttemptIfRequired(attempt)) return { success: false, message: "Assessment attempt has expired.", code: "ASSESSMENT_EXPIRED" };
    if (!isActiveStatus(attempt.status)) return { success: false, message: "Assessment attempt is no longer active.", code: "ATTEMPT_NOT_ACTIVE" };
    const increments: Record<string, number> = {};
    for (const key of ["tabSwitches", "fullscreenExitCount", "copyAttempts", "pasteAttempts", "shortcutAttempts"] as const) {
      const value = Math.min(clampIncrement(input[key]), Math.max(0, 1000 - numberValue(attempt[key])));
      if (value > 0) increments[key] = value;
    }
    if (!Object.keys(increments).length) return { success: true, message: "No new integrity events were recorded.", code: "NO_INTEGRITY_CHANGES", data: { attemptId, recorded: false } };
    const Attempt = await getAttemptModel();
    const now = new Date();
    const result = await Attempt.collection.updateOne(
      { _id: attempt._id, studentId: found.student._id, status: { $in: ACTIVE_STATUSES }, finalDeadline: { $gt: now }, ...Object.fromEntries(Object.entries(increments).map(([key, value]) => [key, { $lte: 1000 - value }])) },
      { $inc: increments, $set: { lastActivityAt: now, updatedAt: now } },
    );
    if (!result.modifiedCount) return { success: false, message: "Assessment attempt is no longer active.", code: "ATTEMPT_UPDATE_REJECTED" };
    return { success: true, message: "Assessment integrity events recorded successfully.", code: "INTEGRITY_EVENTS_RECORDED", data: { attemptId, recorded: true, events: increments } };
  } catch (error) {
    return errorResult("[AssessmentService] recordIntegrityEvents", error);
  }
}
export async function markEvaluationPending(input: AssessmentAttemptInput): Promise<ServiceResult> {
  try {
    const studentId = cleanString(input?.studentId, MAX_ID_LENGTH);
    const attemptId = cleanString(input?.attemptId, MAX_ID_LENGTH);
    if (!studentId) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    if (!attemptId) return { success: false, message: "Assessment attempt ID is required.", code: "INVALID_ATTEMPT_ID" };
    const found = await findStudentAndAttempt(studentId, attemptId);
    if (!found) return { success: false, message: "Assessment attempt was not found.", code: "ATTEMPT_NOT_FOUND" };
    const status = normalizeStatus(found.attempt.status);
    if (status === "passed" || status === "failed") {
      return { success: true, message: "Assessment has already been evaluated.", code: "ASSESSMENT_ALREADY_EVALUATED", data: { attemptId, status } };
    }
    if (!(EVALUATION_STATUSES as readonly string[]).includes(status)) {
      return { success: false, message: "Assessment attempt is not ready for evaluation.", code: "ATTEMPT_NOT_READY_FOR_EVALUATION" };
    }
    const Attempt = await getAttemptModel();
    const now = new Date();
    const existingEvaluationStartedAt = safeDate(found.attempt.evaluationStartedAt);
    const result = await Attempt.updateOne(
      { _id: found.attempt._id, status: { $in: EVALUATION_STATUSES } },
      {
        $set: {
          status: "evaluating",
          currentPhase: "completed",
          evaluationStartedAt: existingEvaluationStartedAt ?? now,
          lastActivityAt: now,
        },
      },
    ).exec();
    if (!result.modifiedCount) {
      const latest = await Attempt.findById(found.attempt._id).lean().exec() as AnyRecord | null;
      if (latest && normalizeStatus(latest.status) === "evaluating") {
        return { success: true, message: "Assessment is already in the evaluation queue.", code: "ASSESSMENT_EVALUATION_PENDING", data: { attemptId, status: "evaluating" } };
      }
      return { success: false, message: "Assessment evaluation state could not be updated.", code: "EVALUATION_STATE_UPDATE_FAILED" };
    }
    return { success: true, message: "Assessment moved to evaluation queue.", code: "ASSESSMENT_EVALUATION_PENDING", data: { attemptId, status: "evaluating" } };
  } catch (error) {
    return errorResult("[AssessmentService] markEvaluationPending", error);
  }
}
export async function finalizeAssessmentAttempt(input: {
  studentId: string;
  attemptId: string;
  score: number;
  mcqScore?: number;
  codingScore?: number;
  percentage?: number;
  passed?: boolean;
}): Promise<ServiceResult> {
  try {
    const studentId = cleanString(input?.studentId, MAX_ID_LENGTH);
    const attemptId = cleanString(input?.attemptId, MAX_ID_LENGTH);
    const score = typeof input?.score === "number" && Number.isSafeInteger(input.score) ? input.score : -1;
    if (!studentId) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    if (!attemptId) return { success: false, message: "Assessment attempt ID is required.", code: "INVALID_ATTEMPT_ID" };
    if (score < 0 || score > C.TOTAL_MARKS) return { success: false, message: `Final score must be between 0 and ${C.TOTAL_MARKS}.`, code: "INVALID_FINAL_SCORE" };
    const found = await findStudentAndAttempt(studentId, attemptId);
    if (!found) return { success: false, message: "Assessment attempt was not found.", code: "ATTEMPT_NOT_FOUND" };
    const { attempt } = found;
    const studentRecordBeforeFinalization = found.student.toObject() as unknown as AnyRecord;
    if (normalizeStatus(studentRecordBeforeFinalization.applicationStatus) !== "approved" || normalizeStatus(studentRecordBeforeFinalization.adminApprovalStatus) !== "approved") return { success: false, message: "Main Admin approval is required.", code: "APPLICATION_NOT_APPROVED" };
    const status = normalizeStatus(attempt.status);
    if (status === "passed" || status === "failed") {
      if (attempt.totalScore !== score) return { success: false, message: "Final score conflicts with the official result.", code: "RESULT_MISMATCH" };
      const studentRecord = await synchronizeOfficialResult(studentId, attemptId);
      return {
        success: true,
        message: "Assessment was already finalized.",
        code: "ASSESSMENT_ALREADY_FINALIZED",
        data: {
          attemptId,
          score: numberValue(attempt.totalScore),
          percentage: numberValue(attempt.percentage),
          passed: status === "passed",
          ...planEligibility(studentRecord, attempt.toObject() as unknown as AnyRecord),
          internshipSelectionUnlocked: status === "passed" && planEligibility(studentRecord, attempt.toObject() as unknown as AnyRecord).internshipSelectionUnlocked,
        },
      };
    }
    if (!(EVALUATION_STATUSES as readonly string[]).includes(status)) {
      return { success: false, message: "Assessment attempt is not ready for final evaluation.", code: "ATTEMPT_NOT_EVALUATING" };
    }
    const passed = score >= C.PASSING_MARKS;
    if (typeof input.passed === "boolean" && input.passed !== passed) {
      return { success: false, message: "Provided PASS/FAIL result does not match the authoritative score.", code: "RESULT_MISMATCH" };
    }
    const authoritativeScore = attempt.mcqAnswers.reduce((sum, answer) => sum + answer.marksAwarded, 0);
    if (!Number.isSafeInteger(authoritativeScore) || authoritativeScore !== score || attempt.totalScore !== score || !safeDate(attempt.submittedAt)) {
      return { success: false, message: "Final score must match the persisted evaluated answers.", code: "ASSESSMENT_EVIDENCE_INVALID" };
    }
    const mcqScore = numberValue(attempt.mcqScore, -1);
    const codingScore = numberValue(attempt.codingScore, -1);
    if ((input.mcqScore !== undefined && input.mcqScore !== mcqScore) || (input.codingScore !== undefined && input.codingScore !== codingScore) || (input.percentage !== undefined && input.percentage !== calculatePercentage(score))) return { success: false, message: "Supplied evaluation values conflict with persisted evidence.", code: "RESULT_MISMATCH" };
    if (!Number.isSafeInteger(mcqScore) || !Number.isSafeInteger(codingScore) || mcqScore < 0 || codingScore < 0 || mcqScore > C.MCQ_TOTAL_MARKS || codingScore > C.CODING_TOTAL_MARKS) return { success: false, message: "Invalid section scores.", code: "INVALID_SECTION_SCORES" };
    const sectionScoresProvided = input.mcqScore !== undefined || input.codingScore !== undefined;
    if (sectionScoresProvided && (input.mcqScore === undefined || input.codingScore === undefined)) {
      return {
        success: false,
        message: "Provide both MCQ and coding scores when supplying section scores.",
        code: "INCOMPLETE_SECTION_SCORES",
      };
    }
    if (Math.abs(mcqScore + codingScore - score) > 0.000001) {
      return { success: false, message: "When section scores are supplied, they must add up to the final score.", code: "SECTION_SCORE_MISMATCH" };
    }
    const Attempt = await getAttemptModel();
    const now = new Date();
    const finalFields = {
      mcqScore, codingScore, totalScore: score, percentage: calculatePercentage(score),
      passingMarks: C.PASSING_MARKS, passed, status: passed ? "passed" as const : "failed" as const,
      currentPhase: "completed" as const, evaluatedAt: now, resultDeclaredAt: now, lastActivityAt: now,
    };
    const candidate = { ...attempt.toObject(), ...finalFields } as IAssessmentAttempt;
    if (!hasOfficialAssessmentEvidence(candidate, now)) {
      return { success: false, message: "Final result does not match the official question snapshot and answer key.", code: "ASSESSMENT_EVIDENCE_INVALID" };
    }
    const latest = await Attempt.findOne({ studentId: found.student._id }).sort({ createdAt: -1, _id: -1 }).select("_id").lean().exec();
    if (!latest || String(latest._id) !== String(attempt._id)) {
      return { success: false, message: "Only the latest assessment attempt can be finalized.", code: "FINALIZATION_CONFLICT" };
    }
    const update = await Attempt.updateOne(
      { _id: attempt._id, studentId: found.student._id, status: { $in: EVALUATION_STATUSES }, totalScore: score, updatedAt: attempt.updatedAt },
      {
        $set: finalFields,
      },
      { runValidators: true },
    ).exec();
    if (!update.modifiedCount) {
      const latest = await Attempt.findById(attempt._id).lean().exec() as AnyRecord | null;
      if (latest && (normalizeStatus(latest.status) === "passed" || normalizeStatus(latest.status) === "failed")) {
        return finalizeAssessmentAttempt(input);
      }
      return { success: false, message: "Assessment finalization failed because the attempt changed state.", code: "FINALIZATION_CONFLICT" };
    }
    const refreshed = await synchronizeOfficialResult(studentId, attemptId);
    return {
      success: true, message: passed ? "Assessment passed successfully." : "Assessment failed.",
      code: passed ? "ASSESSMENT_PASSED" : "ASSESSMENT_FAILED",
      data: { attemptId, score, percentage: calculatePercentage(score), passed, mcqScore, codingScore, totalMarks: C.TOTAL_MARKS, passingMarks: C.PASSING_MARKS, ...planEligibility(refreshed, { status: passed ? "passed" : "failed", passed, totalScore: score, resultDeclaredAt: now }), studentSync: true },
    };
  } catch (error) {
    return errorResult("[AssessmentService] finalizeAssessmentAttempt", error);
  }
}
export async function getAssessmentHistory(studentId: string, limit = 20): Promise<ServiceResult<{ attempts: AssessmentHistoryItem[] }>> {
  try {
    const id = cleanString(studentId, MAX_ID_LENGTH);
    if (!id) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    const student = await findStudent(id);
    if (!student) return { success: false, message: "Student account was not found.", code: "STUDENT_NOT_FOUND" };
    const safeLimit = Math.max(1, Math.min(MAX_HISTORY_LIMIT, Math.floor(numberValue(limit, 20))));
    const Attempt = await getAttemptModel();
    const attempts = await Attempt.find({ studentId: student._id })
      .sort({ createdAt: -1 }).limit(safeLimit).lean().exec() as unknown as AnyRecord[];
    return {
      success: true, message: "Assessment history loaded successfully.", code: "ASSESSMENT_HISTORY_LOADED",
      data: {
        attempts: attempts.map((a) => ({
          attemptId: cleanString(a.attemptId, MAX_ID_LENGTH),
          assessmentId: cleanString(a.assessmentId, MAX_ID_LENGTH),
          status: normalizeStatus(a.status), currentPhase: normalizeStatus(a.currentPhase),
          score: clampScore(a.totalScore), percentage: clampPercentage(a.percentage),
          passingMarks: numberValue(a.passingMarks, C.PASSING_MARKS), passed: a.passed === true,
          startedAt: safeDate(a.startedAt), submittedAt: safeDate(a.submittedAt),
          evaluatedAt: safeDate(a.evaluatedAt), createdAt: safeDate(a.createdAt), updatedAt: safeDate(a.updatedAt),
        })),
      },
    };
  } catch (error) {
    return errorResult("[AssessmentService] getAssessmentHistory", error);
  }
}
export async function validateAttemptOwnership(input: AssessmentAttemptInput): Promise<ServiceResult<{ valid: boolean; attemptId?: string; studentId?: string }>> {
  try {
    const studentId = cleanString(input?.studentId, MAX_ID_LENGTH);
    const attemptId = cleanString(input?.attemptId, MAX_ID_LENGTH);
    if (!studentId) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    if (!attemptId) return { success: false, message: "Assessment attempt ID is required.", code: "INVALID_ATTEMPT_ID" };
    const found = await findStudentAndAttempt(studentId, attemptId);
    if (!found) return { success: true, message: "Assessment attempt does not belong to the student.", code: "ATTEMPT_OWNERSHIP_INVALID", data: { valid: false } };
    return { success: true, message: "Assessment attempt ownership verified.", code: "ATTEMPT_OWNERSHIP_VALID", data: { valid: true, attemptId, studentId } };
  } catch (error) {
    return errorResult("[AssessmentService] validateAttemptOwnership", error);
  }
}
export async function expireActiveAttempt(input: AssessmentAttemptInput): Promise<ServiceResult> {
  try {
    const studentId = cleanString(input?.studentId, MAX_ID_LENGTH);
    const attemptId = cleanString(input?.attemptId, MAX_ID_LENGTH);
    if (!studentId) return { success: false, message: "Student ID is required.", code: "INVALID_STUDENT_ID" };
    if (!attemptId) return { success: false, message: "Assessment attempt ID is required.", code: "INVALID_ATTEMPT_ID" };
    const found = await findStudentAndAttempt(studentId, attemptId);
    if (!found) return { success: false, message: "Assessment attempt was not found.", code: "ATTEMPT_NOT_FOUND" };
    const expired = await expireAttemptIfRequired(found.attempt);
    if (!expired) return { success: false, message: "Assessment attempt has not reached its final deadline.", code: "ATTEMPT_NOT_EXPIRED" };
    return { success: true, message: "Assessment attempt expired successfully.", code: "ASSESSMENT_EXPIRED", data: { attemptId, status: found.attempt.flowVersion === 2 ? "completed" : "expired" } };
  } catch (error) {
    return errorResult("[AssessmentService] expireActiveAttempt", error);
  }
}
export function calculatePercentage(score: number): number {
  return Number(((clampScore(score) / C.TOTAL_MARKS) * 100).toFixed(2));
}
export function isPassingScore(score: number): boolean {
  return Number.isSafeInteger(score) && score >= C.PASSING_MARKS && score <= C.TOTAL_MARKS;
}
export function getResultStatus(score: number): "passed" | "failed" {
  return isPassingScore(score) ? "passed" : "failed";
}
const assessmentService = {
  getAssessmentConfiguration,
  startAssessment,
  submitAssessmentResult,
  getActiveAttempt,
  getAssessmentAttempt,
  getAssessmentStatus,
  recordIntegrityEvents,
  markEvaluationPending,
  finalizeAssessmentAttempt,
  getAssessmentHistory,
  validateAttemptOwnership,
  expireActiveAttempt,
  calculatePercentage,
  isPassingScore,
  getResultStatus,
};
export default assessmentService;
