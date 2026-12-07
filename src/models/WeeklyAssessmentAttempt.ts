import { Schema, Types, type Connection, type InferSchemaType, type Model } from "mongoose";
import { randomUUID, randomInt } from "node:crypto";
import { connectStudentDB } from "@/lib/db";
import { WEEKLY_ASSESSMENT_LIMITS as L, WEEKLY_ASSESSMENT_PLAN_CODES, getWeeklyAssessmentPlanConfig, normalizeWeeklyAssessmentDomain, getWeeklyAssessmentEligibility, getWeeklyAssessmentAttemptDeadline, calculateWeeklyAssessmentScore, getWeeklyAssessmentRemainingSeconds, type WeeklyAssessmentEligibilityInput, type WeeklyAssessmentEligibilityRecord, type WeeklyAssessmentScoringQuestion } from "@/models/WeeklyAssessment";

export const WEEKLY_ASSESSMENT_ATTEMPT_STATUSES = ["in-progress", "submitted", "expired"] as const;
export type WeeklyAssessmentAttemptStatus = typeof WEEKLY_ASSESSMENT_ATTEMPT_STATUSES[number];
const COLLECTION = "weekly_assessment_attempts";
const integer = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const date = (v: unknown): v is Date => v instanceof Date && Number.isFinite(v.getTime());
const identifier = (v: string) => /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(v);
const normalized = (v: string) => v.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const questionSchema = new Schema({
  questionId: { type: String, required: true, validate: identifier },
  question: { type: String, required: true, trim: true, minlength: 5, maxlength: L.MAX_QUESTION_LENGTH },
  options: { type: [String], required: true, validate: (v: string[]) => v.length === 4 && v.every(x => x.trim().length > 0 && x.length <= L.MAX_OPTION_LENGTH) && new Set(v.map(normalized)).size === 4 },
  marks: { type: Number, required: true, validate: (v: number) => integer(v, 1, 100) }
}, { _id: false, strict: "throw" });
const keySchema = new Schema({
  questionId: { type: String, required: true, validate: identifier },
  correctOptionIndex: { type: Number, required: true, validate: (v: number) => integer(v, 0, 3) },
  marks: { type: Number, required: true, validate: (v: number) => integer(v, 1, 100) }
}, { _id: false, strict: "throw" });
const answerSchema = new Schema({
  questionId: { type: String, required: true, validate: identifier },
  selectedOptionIndex: { type: Number, default: null, validate: (v: number | null) => v === null || integer(v, 0, 3) }
}, { _id: false, strict: "throw" });
const schema = new Schema({
  attemptId: { type: String, required: true, default: randomUUID, immutable: true, validate: identifier },
  studentId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  assessmentId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  assessmentVersion: { type: Number, required: true, immutable: true, validate: (v: number) => integer(v, 1, Number.MAX_SAFE_INTEGER) },
  domainKey: { type: String, required: true, immutable: true, maxlength: 140 },
  planCode: { type: String, required: true, enum: WEEKLY_ASSESSMENT_PLAN_CODES, immutable: true },
  weekNumber: { type: Number, required: true, immutable: true },
  internshipStartedAt: { type: Date, required: true, immutable: true },
  internshipEndsAt: { type: Date, required: true, immutable: true },
  assessmentStartAt: { type: Date, required: true, immutable: true },
  assessmentDueAt: { type: Date, required: true, immutable: true },
  startedAt: { type: Date, required: true, immutable: true },
  expiresAt: { type: Date, required: true, immutable: true },
  questions: { type: [questionSchema], required: true, immutable: true },
  answerKey: { type: [keySchema], required: true, immutable: true, select: false },
  answers: { type: [answerSchema], default: [] },
  passingMarks: { type: Number, required: true, immutable: true },
  totalMarks: { type: Number, required: true, immutable: true },
  status: { type: String, enum: WEEKLY_ASSESSMENT_ATTEMPT_STATUSES, default: "in-progress", required: true },
  obtainedMarks: { type: Number, default: null },
  percentage: { type: Number, default: null },
  passed: { type: Boolean, default: null },
  submittedAt: { type: Date, default: null },
  evaluatedAt: { type: Date, default: null },
  tabSwitches: { type: Number, default: 0, validate: (v: number) => integer(v, 0, L.MAX_VIOLATIONS) },
  fullscreenExits: { type: Number, default: 0, validate: (v: number) => integer(v, 0, L.MAX_VIOLATIONS) }
}, { timestamps: true, collection: COLLECTION, strict: "throw", optimisticConcurrency: true, autoIndex: process.env.NODE_ENV !== "production", toJSON: { transform: (_doc, ret) => { Reflect.deleteProperty(ret, "answerKey"); Reflect.deleteProperty(ret, "__v"); return ret; } } });
schema.index({ studentId: 1, assessmentId: 1 }, { unique: true, name: "weekly_attempt_student_assessment_unique" });
schema.index({ attemptId: 1 }, { unique: true, name: "weekly_attempt_id_unique" });
schema.index({ status: 1, expiresAt: 1 });
schema.index({ assessmentId: 1, status: 1, createdAt: -1 });
schema.pre("validate", function () {
  const plan = getWeeklyAssessmentPlanConfig(this.planCode);
  if (!plan || !integer(this.weekNumber, 1, plan.maximumWeekNumber) || normalizeWeeklyAssessmentDomain(this.domainKey) !== this.domainKey || !this.domainKey) throw new Error("Invalid plan or domain snapshot.");
  const dates = [this.startedAt, this.expiresAt, this.internshipStartedAt, this.internshipEndsAt, this.assessmentStartAt, this.assessmentDueAt];
  if (!dates.every(date) || this.internshipEndsAt.getTime() - this.internshipStartedAt.getTime() !== plan.durationDays * 86400000 || this.assessmentStartAt < this.internshipStartedAt || this.assessmentDueAt > this.internshipEndsAt || this.startedAt < this.assessmentStartAt || this.startedAt.getTime() > Date.now() || this.expiresAt.getTime() !== this.startedAt.getTime() + L.DURATION_MS || this.expiresAt > this.assessmentDueAt || this.weekNumber > Math.floor((this.startedAt.getTime() - this.internshipStartedAt.getTime()) / 604800000) + 1) throw new Error("Invalid attempt schedule.");
  if (this.questions.length !== L.QUESTION_COUNT || this.answerKey.length !== L.QUESTION_COUNT || new Set(this.questions.map(q => q.questionId)).size !== L.QUESTION_COUNT || new Set(this.questions.map(q => normalized(q.question))).size !== L.QUESTION_COUNT) throw new Error("Invalid question snapshot.");
  const keys = new Map(this.answerKey.map(q => [q.questionId, q]));
  if (this.questions.some(q => keys.get(q.questionId)?.marks !== q.marks)) throw new Error("Answer key mismatch.");
  const score = calculateWeeklyAssessmentScore(this.answerKey, this.answers.map(a => ({ questionId: a.questionId, selectedOptionIndex: a.selectedOptionIndex ?? null })), this.passingMarks);
  if (score.totalMarks !== this.totalMarks) throw new Error("Invalid total marks.");
  if (this.status === "in-progress") {
    if (this.submittedAt || this.evaluatedAt || this.obtainedMarks != null || this.percentage != null || this.passed != null || Date.now() >= this.expiresAt.getTime()) throw new Error("Invalid active attempt state.");
  } else {
    if (!date(this.submittedAt) || !date(this.evaluatedAt) || this.submittedAt < this.startedAt || this.evaluatedAt < this.submittedAt || this.evaluatedAt.getTime() > Date.now() || (this.status === "submitted" && this.submittedAt >= this.expiresAt) || (this.status === "expired" && this.submittedAt.getTime() !== this.expiresAt.getTime())) throw new Error("Invalid finalization time.");
    this.obtainedMarks = score.obtainedMarks;
    this.percentage = score.percentage;
    this.passed = score.passed;
  }
});
export type WeeklyAssessmentAttemptDocument = InferSchemaType<typeof schema>;
schema.pre("save", async function () {
  if (this.isNew) { if (this.status !== "in-progress" || this.answers.length) throw new Error("New attempts must start empty."); return; }
  const model = this.constructor as Model<WeeklyAssessmentAttemptDocument>;
  const previous = await model.findById(this._id).select("status expiresAt answers tabSwitches fullscreenExits").lean().exec();
  if (!previous || previous.status !== "in-progress") throw new Error("Finalized attempts cannot be modified.");
  if (!date(previous.expiresAt)) throw new Error("Invalid attempt expiration.");
  if (typeof previous.tabSwitches !== "number" || typeof previous.fullscreenExits !== "number" || this.tabSwitches < previous.tabSwitches || this.fullscreenExits < previous.fullscreenExits) throw new Error("Integrity counters cannot decrease.");
  if (Date.now() >= previous.expiresAt.getTime()) {
    if (this.status !== "expired" || this.isModified("answers")) throw new Error("Attempt expired; finalize stored answers only.");
  } else if (this.status === "expired") throw new Error("Attempt has not expired.");
});
function denyMutation(): never { throw new Error("Use validated attempt document saves; deletion and bulk mutation are prohibited."); }
schema.pre("updateOne", { query: true, document: false }, denyMutation);
schema.pre("updateMany", denyMutation);
schema.pre("findOneAndUpdate", denyMutation);
schema.pre("replaceOne", denyMutation);
schema.pre("findOneAndReplace", denyMutation);
schema.pre("deleteOne", { query: true, document: false }, denyMutation);
schema.pre("deleteOne", { query: false, document: true }, denyMutation);
schema.pre("deleteMany", denyMutation);
schema.pre("findOneAndDelete", denyMutation);
schema.pre("insertMany", denyMutation);
schema.pre("bulkWrite", denyMutation);
const registry = new WeakMap<Connection, Model<WeeklyAssessmentAttemptDocument>>();
export async function getWeeklyAssessmentAttemptModel(): Promise<Model<WeeklyAssessmentAttemptDocument>> {
  const connection = await connectStudentDB();
  const cached = registry.get(connection);
  if (cached) return cached;
  const model = (connection.models.WeeklyAssessmentAttempt as Model<WeeklyAssessmentAttemptDocument> | undefined) ?? connection.model<WeeklyAssessmentAttemptDocument>("WeeklyAssessmentAttempt", schema, COLLECTION);
  registry.set(connection, model);
  return model;
}
export const getWeeklyAssessmentAttempt = getWeeklyAssessmentAttemptModel;
export interface WeeklyAttemptSource extends WeeklyAssessmentEligibilityRecord {
  _id: Types.ObjectId;
  version: number;
  passingMarks: number;
  totalMarks: number;
  questions: readonly (WeeklyAssessmentScoringQuestion & { question: string; options: readonly string[] })[];
}
function shuffle<T>(values: readonly T[]): T[] {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) { const j = randomInt(i + 1); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
}
export async function createWeeklyAssessmentAttempt(studentId: Types.ObjectId, student: WeeklyAssessmentEligibilityInput, assessment: WeeklyAttemptSource) {
  const now = new Date();
  const eligibility = getWeeklyAssessmentEligibility(assessment, student, now);
  if (!eligibility.eligible) throw new Error(eligibility.message);
  const expiresAt = getWeeklyAssessmentAttemptDeadline(assessment, now);
  const plan = getWeeklyAssessmentPlanConfig(student.planCode);
  if (!expiresAt || !plan || !student.internshipStartedAt || !student.internshipEndsAt || !assessment.startAt || !assessment.dueAt) throw new Error("Invalid attempt eligibility.");
  const score = calculateWeeklyAssessmentScore(assessment.questions, [], assessment.passingMarks);
  if (score.totalMarks !== assessment.totalMarks) throw new Error("Invalid assessment marks.");
  const snapshots = shuffle(assessment.questions).map(q => {
    if (q.options.length !== 4) throw new Error("Invalid options.");
    const order = shuffle([0, 1, 2, 3]);
    return { question: { questionId: q.questionId, question: q.question, options: order.map(i => q.options[i]), marks: q.marks }, key: { questionId: q.questionId, correctOptionIndex: order.indexOf(q.correctOptionIndex), marks: q.marks } };
  });
  const model = await getWeeklyAssessmentAttemptModel();
  return model.create({ studentId, assessmentId: assessment._id, assessmentVersion: assessment.version, domainKey: assessment.domainKey, planCode: plan.code, weekNumber: assessment.weekNumber, internshipStartedAt: student.internshipStartedAt, internshipEndsAt: student.internshipEndsAt, assessmentStartAt: assessment.startAt, assessmentDueAt: assessment.dueAt, startedAt: now, expiresAt, questions: snapshots.map(s => s.question), answerKey: snapshots.map(s => s.key), passingMarks: assessment.passingMarks, totalMarks: assessment.totalMarks });
}
export function serializeWeeklyAssessmentAttempt(attempt: WeeklyAssessmentAttemptDocument, now = new Date()) {
  const startedAt = attempt.startedAt;
  const expiresAt = attempt.expiresAt;
  if (!date(startedAt) || !date(expiresAt)) throw new Error("Invalid attempt timestamps.");
  return { attemptId: attempt.attemptId, assessmentId: String(attempt.assessmentId), status: attempt.status, startedAt: startedAt.toISOString(), expiresAt: expiresAt.toISOString(), remainingSeconds: attempt.status === "in-progress" ? getWeeklyAssessmentRemainingSeconds(expiresAt, now) : 0, questions: attempt.status === "in-progress" && now < expiresAt ? attempt.questions.map(q => ({ questionId: q.questionId, question: q.question, options: [...q.options], marks: q.marks })) : [], answers: attempt.answers.map(a => ({ questionId: a.questionId, selectedOptionIndex: a.selectedOptionIndex ?? null })), totalMarks: attempt.totalMarks, passingMarks: attempt.passingMarks, obtainedMarks: attempt.status === "in-progress" ? null : attempt.obtainedMarks, percentage: attempt.status === "in-progress" ? null : attempt.percentage, passed: attempt.status === "in-progress" ? null : attempt.passed, serverTime: now.toISOString() };
}
