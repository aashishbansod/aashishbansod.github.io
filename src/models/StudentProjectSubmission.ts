import "server-only";
import { Schema, type Connection, type Model, type InferSchemaType, type HydratedDocument } from "mongoose";
import { randomUUID } from "node:crypto";
import { getStudentProjectModel, evaluateStudentProjectAccess, assertStudentProjectActor, StudentProjectError, STUDENT_PROJECT_ZIP_MAX_BYTES, type StudentProjectActor, type StudentProjectEnrollment } from "./StudentProject";
import { normalizeStudentTaskDomain } from "./StudentTask";

const statuses = ["submitted", "approved", "rejected"] as const;
const text = (max: number) => ({ type: String, required: true, trim: true, maxlength: max });
const zipSchema = new Schema({
  storageId: { type: String, required: true, match: /^[a-f0-9]{24}$/ },
  fileName: { ...text(180), validate: (v: string) => /^[^\\/\x00-\x1f]+\.zip$/i.test(v) },
  sizeBytes: { type: Number, required: true, validate: (v: number) => Number.isSafeInteger(v) && v > 0 && v <= STUDENT_PROJECT_ZIP_MAX_BYTES },
  sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ }
}, { _id: false, strict: "throw" });
const attemptSchema = new Schema({
  requestId: { type: String, required: true, match: /^[a-f0-9-]{36}$/i },
  zip: { type: zipSchema, required: true },
  description: text(8000),
  repositoryUrl: { type: String, default: "", maxlength: 2048 },
  demoUrl: { type: String, default: "", maxlength: 2048 },
  submittedAt: { type: Date, required: true },
  status: { type: String, enum: statuses, required: true },
  reviewedAt: Date,
  reviewedBy: String,
  reviewedByRole: { type: String, enum: ["Main Admin", "Student Operations Admin"] },
  feedback: { type: String, maxlength: 4000 }
}, { _id: false, strict: "throw" });

export const studentProjectSubmissionSchema = new Schema({
  submissionId: { ...text(80), immutable: true, default: () => `CN-PS-${randomUUID()}` },
  projectId: { ...text(100), immutable: true },
  projectObjectId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  projectVersion: { type: Number, required: true, immutable: true },
  studentId: { ...text(128), immutable: true },
  internId: { ...text(128), immutable: true },
  domainKey: { ...text(180), immutable: true },
  planCode: { ...text(32), immutable: true },
  internshipStartedAt: { type: Date, required: true, immutable: true },
  internshipEndsAt: { type: Date, required: true, immutable: true },
  status: { type: String, enum: statuses, required: true },
  attempts: { type: [attemptSchema], required: true, select: false },
  lastSubmittedAt: { type: Date, required: true },
  approvedAt: Date
}, { collection: "student_project_submissions", timestamps: true, strict: "throw", strictQuery: "throw", optimisticConcurrency: true, autoIndex: false });

studentProjectSubmissionSchema.index({ submissionId: 1 }, { unique: true });
studentProjectSubmissionSchema.index({ studentId: 1, internId: 1, internshipStartedAt: 1, projectId: 1 }, { unique: true });
studentProjectSubmissionSchema.index({ status: 1, lastSubmittedAt: -1 });
const writes = new WeakSet<object>();
studentProjectSubmissionSchema.pre("save", function () {
  if (!writes.has(this)) throw new StudentProjectError("DIRECT_WRITE_DENIED", "Use project submission lifecycle functions.", 403);
});
studentProjectSubmissionSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], function () { throw new StudentProjectError("DIRECT_WRITE_DENIED", "Direct mutation denied.", 403); });
studentProjectSubmissionSchema.pre("insertMany", function () { throw new StudentProjectError("DIRECT_WRITE_DENIED", "Bulk insertion denied.", 403); });
studentProjectSubmissionSchema.pre("bulkWrite", function () { throw new StudentProjectError("DIRECT_WRITE_DENIED", "Bulk mutation denied.", 403); });

export type IStudentProjectSubmission = InferSchemaType<typeof studentProjectSubmissionSchema>;
type SubmissionDocument = HydratedDocument<IStudentProjectSubmission>;
export function getStudentProjectSubmissionModel(connection: Connection): Model<IStudentProjectSubmission> {
  if (connection.readyState !== 1 || connection.name !== (process.env.STUDENT_MONGODB_DATABASE || "cybernet_student")) throw new StudentProjectError("DATABASE_UNAVAILABLE", "Student database unavailable.", 503);
  return (connection.models.StudentProjectSubmission as Model<IStudentProjectSubmission> | undefined) ?? connection.model<IStudentProjectSubmission>("StudentProjectSubmission", studentProjectSubmissionSchema);
}
export async function ensureStudentProjectSubmissionIndexes(connection: Connection) {
  await getStudentProjectSubmissionModel(connection).createIndexes();
}
async function save(doc: SubmissionDocument) {
  writes.add(doc);
  try { return await doc.save(); }
  catch (error) {
    if (error && typeof error === "object" && (("code" in error && error.code === 11000) || ("name" in error && error.name === "VersionError"))) throw new StudentProjectError("SUBMISSION_CONFLICT", "Submission changed. Refresh and retry.", 409);
    throw error;
  } finally { writes.delete(doc); }
}
export interface VerifiedProjectArchive {
  storageId: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
}
export interface SubmitProjectInput {
  requestId: string;
  description: string;
  repositoryUrl?: string;
  demoUrl?: string;
}
function url(value: string | undefined, required: boolean) {
  if (!value && !required) return "";
  try {
    if (typeof value !== "string" || value.length > 2048) throw new Error();
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error();
    return parsed.href;
  } catch { throw new StudentProjectError("INVALID_URL", "Valid HTTPS URL required."); }
}
export async function submitStudentProject(connection: Connection, enrollment: StudentProjectEnrollment, projectId: string, input: SubmitProjectInput, verifyArchive: () => Promise<VerifiedProjectArchive>) {
  const model = getStudentProjectSubmissionModel(connection);
  const indexes = await model.collection.indexes();
  if (!indexes.some(i => i.unique === true && !i.sparse && !i.partialFilterExpression && Object.keys(i.key).join(",") === "studentId,internId,internshipStartedAt,projectId" && Object.values(i.key).every(v => v === 1))) throw new StudentProjectError("INDEX_REQUIRED", "Submission indexes must be initialized.", 503);
  const project = await (await getStudentProjectModel(connection)).findOne({ projectId }).maxTimeMS(8000).exec();
  if (!project) throw new StudentProjectError("NOT_FOUND", "Project not found.", 404);
  if (!evaluateStudentProjectAccess(project, enrollment).canSubmit) throw new StudentProjectError("PROJECT_LOCKED", "Project submission is unavailable.", 403);
  if (!input || typeof input.requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(input.requestId) || typeof input.description !== "string" || !input.description.trim() || input.description.length > 8000) throw new StudentProjectError("INVALID_INPUT", "Invalid project submission.");
  const filter = { studentId: enrollment.studentId, internId: enrollment.internId, internshipStartedAt: enrollment.internshipStartedAt, projectId };
  let doc = await model.findOne(filter).select("+attempts").maxTimeMS(8000).exec();
  if (doc?.attempts.some(a => a.requestId === input.requestId)) return serializeProjectSubmission(doc);
  if (doc && (doc.status !== "rejected" || !project.allowResubmission || doc.attempts.length >= project.maximumAttempts || doc.projectVersion !== project.get("__v") || String(doc.projectObjectId) !== String(project._id))) throw new StudentProjectError("SUBMISSION_LOCKED", "Submission is locked.", 409);
  const repositoryUrl = url(input.repositoryUrl, project.repositoryRequired);
  const demoUrl = url(input.demoUrl, project.demoRequired);
  const zip = await verifyArchive();
  const now = new Date();
  if (!evaluateStudentProjectAccess(project, enrollment, now).canSubmit) throw new StudentProjectError("PROJECT_LOCKED", "Submission window closed.", 403);
  if (!doc) doc = new model({ ...filter, projectObjectId: project._id, projectVersion: project.get("__v"), domainKey: normalizeStudentTaskDomain(enrollment.domain), planCode: enrollment.planCode, internshipEndsAt: enrollment.internshipEndsAt, status: "submitted", attempts: [], lastSubmittedAt: now });
  doc.attempts.push({ requestId: input.requestId, zip, description: input.description.trim(), repositoryUrl, demoUrl, submittedAt: now, status: "submitted" });
  doc.status = "submitted";
  doc.lastSubmittedAt = now;
  return serializeProjectSubmission(await save(doc));
}
export async function reviewStudentProjectSubmission(connection: Connection, actor: StudentProjectActor, submissionId: string, expectedVersion: number, decision: "approved" | "rejected", feedback = "") {
  assertStudentProjectActor(actor, true);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || !["approved", "rejected"].includes(decision) || typeof feedback !== "string" || feedback.length > 4000 || (decision === "rejected" && feedback.trim().length < 5)) throw new StudentProjectError("INVALID_REVIEW", "Valid review and rejection reason required.");
  const doc = await getStudentProjectSubmissionModel(connection).findOne({ submissionId }).select("+attempts").maxTimeMS(8000).exec();
  if (!doc) throw new StudentProjectError("NOT_FOUND", "Submission not found.", 404);
  const attempt = doc.attempts[doc.attempts.length - 1];
  if (doc.status !== "submitted" || doc.get("__v") !== expectedVersion || !attempt || attempt.status !== "submitted") throw new StudentProjectError("REVIEW_CONFLICT", "Submission is no longer pending.", 409);
  const now = new Date();
  attempt.status = decision;
  attempt.reviewedAt = now;
  attempt.reviewedBy = actor.id;
  attempt.reviewedByRole = actor.role;
  attempt.feedback = feedback.trim();
  doc.status = decision;
  if (decision === "approved") doc.approvedAt = now;
  return serializeProjectSubmission(await save(doc));
}
export function serializeProjectSubmission(doc: SubmissionDocument) {
  return { submissionId: doc.submissionId, projectId: doc.projectId, status: doc.status, version: doc.get("__v"), lastSubmittedAt: doc.lastSubmittedAt, approvedAt: doc.approvedAt ?? null, attempts: doc.attempts.map(a => ({ description: a.description, repositoryUrl: a.repositoryUrl, demoUrl: a.demoUrl, submittedAt: a.submittedAt, status: a.status, reviewedAt: a.reviewedAt, feedback: a.feedback, zip: { fileName: a.zip.fileName, sizeBytes: a.zip.sizeBytes } })) };
}
export default getStudentProjectSubmissionModel;
