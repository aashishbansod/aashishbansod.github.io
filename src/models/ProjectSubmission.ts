import "server-only";
import { randomUUID, createHash } from "node:crypto";
import { Schema, type Connection, type Model, type InferSchemaType, type HydratedDocument } from "mongoose";
import { connectStudentDB } from "@/lib/student-db";
import { getStudentProjectModel, getStudentProjectPlan, normalizeStudentProjectDomain, assertStudentProjectActor, evaluateStudentProjectAccess, STUDENT_PROJECT_PLAN_CODES, StudentProjectError, type StudentProjectActor, type StudentProjectEnrollment } from "@/models/StudentProject";
import { assertStudentTaskEnrollment } from "@/models/StudentTask";

export const PROJECT_SUBMISSION_COLLECTION = "project_submissions";
export const PROJECT_SUBMISSION_STATUSES = ["pending", "under-review", "approved", "rejected", "revision-required"] as const;
export type ProjectSubmissionStatus = typeof PROJECT_SUBMISSION_STATUSES[number];
const integer = (min: number, max: number) => ({ validator: (v: number) => Number.isSafeInteger(v) && v >= min && v <= max, message: "Invalid integer." });
const text = (max: number, required = true) => ({ type: String, trim: true, maxlength: max, required });
const fail = (code: string, message: string, status = 400): never => { throw new StudentProjectError(code, message, status); };
function validUrl(value: string, repository = false): boolean {
  try {
    const u = new URL(value);
    return value.length <= 2048 && u.protocol === "https:" && !u.username && !u.password && !u.port && (!repository || (["github.com", "gitlab.com", "bitbucket.org"].includes(u.hostname) && u.pathname.split("/").filter(Boolean).length >= 2 && !u.search && !u.hash));
  } catch { return false; }
}
const rubricSchema = new Schema({ criterion: text(180), maximumPoints: { type: Number, required: true, validate: integer(1, 1000) } }, { _id: false, strict: "throw" });
const scoreSchema = new Schema({ criterion: text(180), points: { type: Number, required: true, validate: integer(0, 1000) } }, { _id: false, strict: "throw" });
const attemptSchema = new Schema({
  attemptNumber: { type: Number, required: true, validate: integer(1, 10) },
  idempotencyKey: { type: String, required: true, match: /^[A-Za-z0-9_-]{16,128}$/ },
  contentHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  repositoryUrl: { ...text(2048, false), validate: (v: string) => !v || validUrl(v, true) },
  demoUrl: { ...text(2048, false), validate: (v: string) => !v || validUrl(v) },
  description: text(12000),
  submittedAt: { type: Date, required: true },
  status: { type: String, enum: PROJECT_SUBMISSION_STATUSES, required: true },
  reviewerId: text(128, false), reviewStartedAt: Date, reviewedAt: Date, feedback: text(8000, false),
  score: { type: Number, validate: integer(0, 1000) }, rubricScores: { type: [scoreSchema], default: [] }
}, { _id: false, strict: "throw" });
export const projectSubmissionSchema = new Schema({
  submissionId: { type: String, required: true, immutable: true, default: () => `CN-PS-${randomUUID().toUpperCase()}` },
  projectId: { ...text(80), immutable: true }, projectObjectId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  projectVersion: { type: Number, required: true, immutable: true, validate: integer(0, Number.MAX_SAFE_INTEGER) },
  studentId: { ...text(128), immutable: true }, internId: { ...text(128), immutable: true },
  domainKey: { ...text(180), immutable: true }, planCode: { type: String, enum: STUDENT_PROJECT_PLAN_CODES, required: true, immutable: true },
  durationDays: { type: Number, enum: [30, 90, 180], required: true, immutable: true },
  internshipStartedAt: { type: Date, required: true, immutable: true }, internshipEndsAt: { type: Date, required: true, immutable: true },
  unlockAt: { type: Date, required: true, immutable: true }, dueAt: { type: Date, required: true, immutable: true },
  maximumPoints: { type: Number, required: true, immutable: true, validate: integer(1, 1000) }, passingPoints: { type: Number, required: true, immutable: true, validate: integer(1, 1000) },
  evaluationRubric: { type: [rubricSchema], required: true, immutable: true },
  repositoryRequired: { type: Boolean, required: true, immutable: true }, demoRequired: { type: Boolean, required: true, immutable: true },
  requiredForCompletion: { type: Boolean, required: true, immutable: true }, allowResubmission: { type: Boolean, required: true, immutable: true },
  maximumAttempts: { type: Number, required: true, immutable: true, validate: integer(1, 10) },
  status: { type: String, enum: PROJECT_SUBMISSION_STATUSES, required: true, default: "pending" },
  attempts: { type: [attemptSchema], required: true, select: false },
  schemaVersion: { type: Number, default: 1, immutable: true }
}, { collection: PROJECT_SUBMISSION_COLLECTION, timestamps: true, strict: "throw", strictQuery: "throw", optimisticConcurrency: true, autoIndex: process.env.NODE_ENV !== "production", toJSON: { transform: (_doc, ret) => { Reflect.deleteProperty(ret, "attempts"); return ret; } } });
export type IProjectSubmission = InferSchemaType<typeof projectSubmissionSchema>;
export type ProjectSubmissionDocument = HydratedDocument<IProjectSubmission>;
export type ProjectSubmissionModel = Model<IProjectSubmission>;
const authorized = new WeakSet<object>();
projectSubmissionSchema.pre("validate", function () {
  const now = Date.now();
  if (![this.internshipStartedAt, this.internshipEndsAt, this.unlockAt, this.dueAt].every(v => v instanceof Date && Number.isFinite(v.getTime()))) { this.invalidate("unlockAt", "Invalid enrollment dates."); return; }
  if (!Array.isArray(this.evaluationRubric) || !Array.isArray(this.attempts)) { this.invalidate("attempts", "Missing submission evidence."); return; }
  const plan = getStudentProjectPlan(this.planCode);
  if (!plan || plan.code !== this.planCode || plan.durationDays !== this.durationDays || this.internshipEndsAt.getTime() - this.internshipStartedAt.getTime() !== this.durationDays * 86400000 || this.unlockAt < this.internshipStartedAt || this.dueAt > this.internshipEndsAt || this.unlockAt >= this.dueAt) this.invalidate("planCode", "Invalid enrollment schedule.");
  if (this.passingPoints > this.maximumPoints || this.evaluationRubric.length < 1 || this.evaluationRubric.length > 20 || new Set(this.evaluationRubric.map(r => r.criterion.normalize("NFKC").toLowerCase())).size !== this.evaluationRubric.length || this.evaluationRubric.reduce((s,r) => s+r.maximumPoints,0) !== this.maximumPoints) this.invalidate("evaluationRubric", "Invalid rubric.");
  if ((!this.allowResubmission && this.maximumAttempts !== 1) || !this.attempts?.length || this.attempts.length > this.maximumAttempts) { this.invalidate("attempts", "Invalid attempt count."); return; }
  const keys = new Set<string>();
  const hashes = new Set<string>();
  for (const [i,a] of this.attempts.entries()) {
    if (!a || !(a.submittedAt instanceof Date) || !Number.isFinite(a.submittedAt.getTime()) || typeof a.description !== "string" || !Array.isArray(a.rubricScores)) { this.invalidate("attempts", "Invalid attempt evidence."); continue; }
    const previous = this.attempts[i-1];
    const final = ["approved", "rejected", "revision-required"].includes(a.status);
    if (a.attemptNumber !== i+1 || keys.has(a.idempotencyKey) || hashes.has(a.contentHash) || a.contentHash !== contentHash(a.repositoryUrl ?? "", a.demoUrl ?? "", a.description) || a.submittedAt < this.unlockAt || a.submittedAt >= this.dueAt || a.submittedAt.getTime() > now || (previous && (!previous.reviewedAt || previous.reviewedAt > a.submittedAt || !["rejected", "revision-required"].includes(previous.status))) || (this.repositoryRequired && !a.repositoryUrl) || (this.demoRequired && !a.demoUrl) || a.description.trim().length < 10) this.invalidate("attempts", "Invalid submission evidence.");
    keys.add(a.idempotencyKey); hashes.add(a.contentHash);
    if (a.status === "pending" && (a.reviewerId || a.reviewStartedAt || a.reviewedAt || a.feedback || a.score != null || a.rubricScores.length)) this.invalidate("attempts", "Unexpected review evidence.");
    if (a.status !== "pending" && (!a.reviewerId || !a.reviewStartedAt || a.reviewStartedAt < a.submittedAt || a.reviewStartedAt.getTime() > now)) this.invalidate("attempts", "Invalid reviewer evidence.");
    if (a.status === "under-review" && (a.reviewedAt || a.feedback || a.score != null || a.rubricScores.length)) this.invalidate("attempts", "Review is not final.");
    if (final && (!a.reviewedAt || !a.reviewStartedAt || a.reviewedAt < a.reviewStartedAt || a.reviewedAt.getTime() > now || !a.feedback || a.feedback.trim().length < 5 || a.score == null || a.rubricScores.length !== this.evaluationRubric.length || a.rubricScores.some((r,j) => r.criterion !== this.evaluationRubric[j]?.criterion || r.points > this.evaluationRubric[j].maximumPoints) || a.rubricScores.reduce((s,r)=>s+r.points,0) !== a.score || (a.status === "approved" && a.score < this.passingPoints))) this.invalidate("attempts", "Invalid final review.");
  }
  if (this.status !== this.attempts[this.attempts.length-1].status) this.invalidate("status", "Status mismatch.");
});
projectSubmissionSchema.pre("save", function () { if (!authorized.has(this)) fail("DIRECT_WRITE_DENIED", "Use authorized submission functions.", 403); });
projectSubmissionSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], function () { fail("DIRECT_WRITE_DENIED", "Direct mutations disabled.", 403); });
projectSubmissionSchema.pre("deleteOne", { document: true, query: false }, function () { fail("DIRECT_WRITE_DENIED", "Deletion disabled.", 403); });
projectSubmissionSchema.pre("insertMany", function () { fail("DIRECT_WRITE_DENIED", "Bulk insertion disabled.", 403); });
projectSubmissionSchema.pre("bulkWrite", function () { fail("DIRECT_WRITE_DENIED", "Bulk mutation disabled.", 403); });
projectSubmissionSchema.index({ submissionId: 1 }, { unique: true });
projectSubmissionSchema.index({ studentId: 1, projectId: 1, internshipStartedAt: 1 }, { unique: true });
projectSubmissionSchema.index({ studentId: 1, internshipStartedAt: 1, updatedAt: -1 });
projectSubmissionSchema.index({ status: 1, domainKey: 1, planCode: 1, updatedAt: -1 });
export async function getProjectSubmissionModel(connection?: Connection): Promise<ProjectSubmissionModel> {
  const db = connection ?? await connectStudentDB();
  if (db.readyState !== 1) fail("DATABASE_UNAVAILABLE", "Student database unavailable.", 503);
  return (db.models.ProjectSubmission as ProjectSubmissionModel | undefined) ?? db.model<IProjectSubmission>("ProjectSubmission", projectSubmissionSchema);
}
const indexes = new WeakMap<Connection, Promise<void>>();
export async function ensureProjectSubmissionIndexes(connection: Connection): Promise<void> {
  let pending = indexes.get(connection);
  if (!pending) { pending = getProjectSubmissionModel(connection).then(async m => { await m.createIndexes(); }).catch(e => { indexes.delete(connection); throw e; }); indexes.set(connection, pending); }
  await pending;
}
async function save(doc: ProjectSubmissionDocument) {
  authorized.add(doc);
  try { return await doc.save(); } catch(e) { if (e && typeof e === "object" && (("code" in e && e.code === 11000) || ("name" in e && e.name === "VersionError"))) fail("SUBMISSION_CONFLICT", "Submission changed. Retry with the same request key.",409); throw e; } finally { authorized.delete(doc); }
}
function validateRequest(input: unknown, allowed: readonly string[]): void {
  if (!input || typeof input !== "object" || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input)) || Object.keys(input).some(key => !allowed.includes(key))) fail("INVALID_INPUT", "Unsupported request fields.");
}
function contentHash(repositoryUrl: string, demoUrl: string, description: string) { return createHash("sha256").update(JSON.stringify([repositoryUrl,demoUrl,description])).digest("hex"); }
function clean(value: unknown, max: number, min = 0): string { if (typeof value !== "string" || value.trim().length < min || value.length > max || /\u0000/.test(value)) return fail("INVALID_INPUT", "Invalid text input."); return value.trim(); }
function identity(e: StudentProjectEnrollment) { return { studentId: clean(e.studentId,128,1), internId: clean(e.internId,128,1), internshipStartedAt: e.internshipStartedAt, internshipEndsAt: e.internshipEndsAt, domainKey: normalizeStudentProjectDomain(e.domain), planCode: e.planCode, durationDays: e.durationDays }; }
function projectKey(id: string) { if (!/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(id)) fail("INVALID_PROJECT", "Invalid project ID."); return id; }
export interface SubmitProjectInput { projectId: string; idempotencyKey: string; repositoryUrl?: string; demoUrl?: string; description: string }
export async function submitStudentProject(connection: Connection, enrollment: StudentProjectEnrollment, input: SubmitProjectInput) {
  assertStudentTaskEnrollment(enrollment, new Date());
  validateRequest(input, ["projectId", "idempotencyKey", "repositoryUrl", "demoUrl", "description"]);
  const owner = identity(enrollment);
  const projectId = projectKey(input.projectId);
  const key = clean(input.idempotencyKey,128,16);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) fail("INVALID_KEY", "Invalid request key.");
  const repositoryUrl = clean(input.repositoryUrl ?? "",2048), demoUrl = clean(input.demoUrl ?? "",2048), description = clean(input.description,12000,10);
  if ((repositoryUrl && !validUrl(repositoryUrl,true)) || (demoUrl && !validUrl(demoUrl))) fail("INVALID_URL", "Valid HTTPS project links required.");
  const hash = contentHash(repositoryUrl,demoUrl,description);
  const model = await getProjectSubmissionModel(connection);
  await ensureProjectSubmissionIndexes(connection);
  const existing = await model.findOne({ studentId: owner.studentId, projectId, internshipStartedAt: owner.internshipStartedAt }).select("+attempts").maxTimeMS(8000).exec();
  if (existing && (existing.internId !== owner.internId || existing.domainKey !== owner.domainKey || existing.planCode !== owner.planCode || existing.durationDays !== owner.durationDays || !(existing.internshipEndsAt instanceof Date) || existing.internshipEndsAt.getTime() !== owner.internshipEndsAt.getTime())) fail("ENROLLMENT_CONFLICT", "Submission enrollment mismatch.",409);
  if (existing && !Array.isArray(existing.attempts)) fail("SUBMISSION_CONFLICT", "Submission evidence unavailable.", 409);
  const replay = existing?.attempts.find(a=>a.idempotencyKey===key);
  if (replay) { if (replay.contentHash !== hash) fail("IDEMPOTENCY_CONFLICT", "Request key already used.",409); return serializeProjectSubmission(existing!); }
  const projects = await getStudentProjectModel(connection);
  const project = await projects.findOne({ projectId, status: "published", domainKey: owner.domainKey, planCode: owner.planCode, durationDays: owner.durationDays }).maxTimeMS(8000).exec();
  if (!project) return fail("NOT_FOUND", "Project unavailable.",404);
  const now = new Date();
  const access = evaluateStudentProjectAccess(project,enrollment,now);
  if (!access.canSubmit) fail("SUBMISSION_CLOSED", "Project submission is not available.",403);
  if ((project.repositoryRequired && !repositoryUrl) || (project.demoRequired && !demoUrl)) fail("DELIVERABLE_REQUIRED", "Required project links are missing.");
  const version = Number(project.get("__v"));
  if (!Number.isSafeInteger(version) || version < 0) fail("PROJECT_VERSION", "Project version unavailable.",409);
  const existingAttempts = Array.isArray(existing?.attempts) ? existing.attempts as unknown as { contentHash: string }[] : null;
  if (existing && (!existing.projectObjectId || String(existing.projectObjectId) !== String(project._id) || existing.projectVersion !== version || !existing.unlockAt || !existing.dueAt || Number(existing.unlockAt) !== Number(access.unlockAt) || Number(existing.dueAt) !== Number(access.dueAt) || !existing.allowResubmission || !existingAttempts || typeof existing.maximumAttempts !== "number" || existingAttempts.length >= existing.maximumAttempts || (existing.status !== "rejected" && existing.status !== "revision-required") || existingAttempts.some(a => a.contentHash === hash))) fail("RESUBMISSION_DENIED", "Resubmission is unavailable or unchanged.",409);
  const doc = existing ?? new model({ ...owner, projectId, projectObjectId: project._id, projectVersion: version, unlockAt: access.unlockAt, dueAt: access.dueAt, maximumPoints: project.maximumPoints, passingPoints: project.passingPoints, evaluationRubric: project.evaluationRubric.map(r=>({criterion:r.criterion,maximumPoints:r.maximumPoints})), repositoryRequired: project.repositoryRequired, demoRequired: project.demoRequired, requiredForCompletion: project.requiredForCompletion, allowResubmission: project.allowResubmission, maximumAttempts: project.maximumAttempts, attempts: [] });
  doc.attempts.push({ attemptNumber: doc.attempts.length+1, idempotencyKey:key, contentHash:hash, repositoryUrl, demoUrl, description, submittedAt:now, status:"pending", rubricScores:[] });
  doc.status="pending";
  assertStudentTaskEnrollment(enrollment, new Date());
  if (!evaluateStudentProjectAccess(project, enrollment, new Date()).canSubmit) fail("SUBMISSION_CLOSED", "Project submission is not available.", 403);
  try { return serializeProjectSubmission(await save(doc)); } catch (error) {
    if (!(error instanceof StudentProjectError) || error.code !== "SUBMISSION_CONFLICT") throw error;
    const concurrent = await model.findOne({ ...owner, projectId }).select("+attempts").maxTimeMS(8000).exec();
    const attempt = concurrent?.attempts?.find(a => a.idempotencyKey === key);
    if (concurrent && attempt && attempt.contentHash === hash) return serializeProjectSubmission(concurrent);
    throw error;
  }
}
export interface ReviewProjectInput { submissionId: string; expectedVersion: number; action: "start-review" | "approve" | "reject" | "request-revision"; feedback?: string; rubricScores?: {criterion:string; points:number}[] }
export async function reviewStudentProjectSubmission(connection: Connection, actor: StudentProjectActor, enrollment: StudentProjectEnrollment, input: ReviewProjectInput) {
  assertStudentProjectActor(actor,true);
  validateRequest(input, ["submissionId", "expectedVersion", "action", "feedback", "rubricScores"]);
  assertStudentTaskEnrollment(enrollment,new Date());
  if (!/^CN-PS-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(input.submissionId) || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion<0 || !["start-review","approve","reject","request-revision"].includes(input.action)) fail("INVALID_REVIEW", "Invalid review request.");
  const model = await getProjectSubmissionModel(connection);
  const doc = await model.findOne({ ...identity(enrollment), submissionId:input.submissionId }).select("+attempts").maxTimeMS(8000).exec();
  if (!doc) return fail("NOT_FOUND", "Submission not found.",404);
  if (doc.get("__v") !== input.expectedVersion || (doc.status !== "pending" && doc.status !== "under-review")) fail("REVIEW_CONFLICT", "Submission changed or already reviewed.",409);
  const projects = await getStudentProjectModel(connection);
  const project = await projects.findOne().where("projectId").equals(doc.projectId).where("status").equals("published").where("domainKey").equals(doc.domainKey).where("planCode").equals(doc.planCode).where("durationDays").equals(doc.durationDays).maxTimeMS(8000).exec();
  if (!project || String(project._id) !== String(doc.projectObjectId) || Number(project.get("__v")) !== doc.projectVersion) fail("PROJECT_CONFLICT", "Published project version unavailable.",409);
  const a = doc.attempts[doc.attempts.length-1];
  if (!a || (a.reviewerId && a.reviewerId !== actor.id && actor.role !== "Main Admin")) fail("REVIEW_ASSIGNED", "Review assigned to another administrator.",409);
  const now = new Date();
  if (input.action === "start-review") {
    if (input.feedback !== undefined || input.rubricScores !== undefined) fail("INVALID_REVIEW", "Start review cannot contain final scores.");
    if (doc.status !== "pending") fail("REVIEW_CONFLICT", "Review already started.",409);
    a.reviewerId=actor.id; a.reviewStartedAt=now; a.status="under-review";
  } else {
    if (doc.status !== "under-review") fail("REVIEW_REQUIRED", "Start review first.",409);
    const feedback=clean(input.feedback,8000,5);
    const scores=input.rubricScores;
    if (!Array.isArray(scores) || scores.length!==doc.evaluationRubric.length || scores.some((r,i)=>!r || typeof r !== "object" || Object.keys(r).some(k => k !== "criterion" && k !== "points") || r.criterion!==doc.evaluationRubric[i].criterion || !Number.isSafeInteger(r.points) || r.points<0 || r.points>doc.evaluationRubric[i].maximumPoints)) return fail("INVALID_SCORE", "Rubric scores must match the project.");
    const score=scores.reduce((s,r)=>s+r.points,0);
    if (input.action==="approve" && score < (doc.passingPoints as number)) fail("PASSING_SCORE_REQUIRED", "Passing score required.");
    if (input.action==="request-revision" && (!doc.allowResubmission || doc.attempts.length>=(doc.maximumAttempts as number) || !doc.dueAt || now>=doc.dueAt || enrollment.internshipStatus!=="active" || enrollment.dashboardStatus!=="active")) fail("REVISION_UNAVAILABLE", "No remaining submission window or attempts.",409);
    a.reviewerId=actor.id; a.reviewedAt=now; a.feedback=feedback; a.score=score; a.rubricScores.splice(0,a.rubricScores.length,...scores); a.status=input.action==="approve"?"approved":input.action==="reject"?"rejected":"revision-required";
  }
  doc.status=a.status;
  return serializeAdminProjectSubmission(await save(doc));
}
export function serializeProjectSubmission(doc: ProjectSubmissionDocument) {
  if (!Array.isArray(doc.attempts)) fail("SUBMISSION_EVIDENCE_MISSING", "Submission evidence unavailable.", 409);
  return { submissionId:doc.submissionId, projectId:doc.projectId, planCode:doc.planCode, durationDays:doc.durationDays, status:doc.status, maximumPoints:doc.maximumPoints, passingPoints:doc.passingPoints, maximumAttempts:doc.maximumAttempts, allowResubmission:doc.allowResubmission, unlockAt:doc.unlockAt, dueAt:doc.dueAt, attemptCount:doc.attempts.length, attempts:doc.attempts.map(a=>({attemptNumber:a.attemptNumber,repositoryUrl:a.repositoryUrl,demoUrl:a.demoUrl,description:a.description,submittedAt:a.submittedAt,status:a.status,reviewedAt:a.reviewedAt,feedback:a.feedback,score:a.score,rubricScores:a.rubricScores.map((r: { criterion: string; points: number })=>({criterion:r.criterion,points:r.points}))})), createdAt:doc.createdAt, updatedAt:doc.updatedAt };
}
export function serializeAdminProjectSubmission(doc: ProjectSubmissionDocument) { return { ...serializeProjectSubmission(doc), studentId:doc.studentId, internId:doc.internId, domainKey:doc.domainKey, version:Number(doc.get("__v")), reviewers:doc.attempts.map(a=>({attemptNumber:a.attemptNumber,reviewerId:a.reviewerId,reviewStartedAt:a.reviewStartedAt})) }; }
function pagination(page:number,limit:number) { if (!Number.isSafeInteger(page)||page<1||page>10000||!Number.isSafeInteger(limit)||limit<1||limit>100) fail("INVALID_PAGINATION","Invalid pagination."); }
export async function listStudentProjectSubmissions(connection:Connection,enrollment:StudentProjectEnrollment,page=1,limit=20) {
  assertStudentTaskEnrollment(enrollment,new Date()); pagination(page,limit);
  const model=await getProjectSubmissionModel(connection), filter=identity(enrollment);
  const [docs,total]=await Promise.all([model.find(filter).select("+attempts").sort({updatedAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).maxTimeMS(8000).exec(),model.countDocuments(filter).maxTimeMS(8000).exec()]);
  return { submissions:docs.map(serializeProjectSubmission),total,page,limit,totalPages:Math.ceil(total/limit) };
}
export async function listAdminProjectSubmissions(connection:Connection,actor:StudentProjectActor,options:{page?:number;limit?:number;status?:ProjectSubmissionStatus}={}) {
  assertStudentProjectActor(actor,true); const page=options.page??1,limit=options.limit??20; pagination(page,limit);
  if (options.status && !PROJECT_SUBMISSION_STATUSES.includes(options.status)) fail("INVALID_STATUS","Invalid status.");
  const model=await getProjectSubmissionModel(connection),filter=options.status?{status:options.status}:{};
  const [docs,total]=await Promise.all([model.find(filter).select("+attempts").sort({updatedAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).maxTimeMS(8000).exec(),model.countDocuments(filter).maxTimeMS(8000).exec()]);
  return { submissions:docs.map(serializeAdminProjectSubmission),total,page,limit,totalPages:Math.ceil(total/limit) };
}
export default getProjectSubmissionModel;
