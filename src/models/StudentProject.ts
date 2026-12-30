import "server-only";

import { randomUUID } from "node:crypto";

import { Schema, type Connection, type Model, type InferSchemaType, type HydratedDocument } from "mongoose";

import { connectStudentDB } from "@/lib/student-db";

import { STUDENT_TASK_PLAN_CONFIG, STUDENT_TASK_PLAN_CODES, getStudentTaskPlan, normalizeStudentTaskDomain, normalizeStudentTaskPlanCode, assertStudentTaskEnrollment, getStudentTaskCurrentDay, type StudentTaskEnrollment, type StudentTaskPlanCode } from "@/models/StudentTask";

export const STUDENT_PROJECT_PLAN_CONFIG = STUDENT_TASK_PLAN_CONFIG;

export const STUDENT_PROJECT_PLAN_CODES = STUDENT_TASK_PLAN_CODES;

export const STUDENT_PROJECT_STATUSES = ["draft", "published", "archived"] as const;

export const STUDENT_PROJECT_DIFFICULTIES = ["beginner", "intermediate", "advanced"] as const;

export const STUDENT_PROJECT_COLLECTION = "student_projects";

export const STUDENT_PROJECT_TIME_ZONE = "Asia/Kolkata";

export type StudentProjectPlanCode = StudentTaskPlanCode;

export type StudentProjectStatus = typeof STUDENT_PROJECT_STATUSES[number];

export type StudentProjectDifficulty = typeof STUDENT_PROJECT_DIFFICULTIES[number];

export type StudentProjectEnrollment = StudentTaskEnrollment;

export const normalizeStudentProjectDomain = normalizeStudentTaskDomain;

export type StudentProjectCatalogRow = {
  domain?: unknown;
  assessmentDomain?: unknown;
  planCode?: unknown;
  durationDays?: unknown;
  durationMonths?: unknown;
  price?: unknown;
  priceInPaise?: unknown;
  currency?: unknown;
  status?: unknown;
};

export type StudentProjectCatalogDomain = {
  name: string;
  key: string;
  eligiblePlanCodes: string[];
};

/** Build the project catalog from active Main Admin internship plan records. */
export function buildStudentProjectCatalogDomains(rows: readonly StudentProjectCatalogRow[]): StudentProjectCatalogDomain[] {
  const domains = new Map<string, StudentProjectCatalogDomain>();
  for (const row of rows) {
    if (row.status !== "active" || typeof row.domain !== "string" || typeof row.assessmentDomain !== "string" || normalizeStudentProjectDomain(row.domain) !== normalizeStudentProjectDomain(row.assessmentDomain) || typeof row.planCode !== "string" || !Object.prototype.hasOwnProperty.call(STUDENT_PROJECT_PLAN_CONFIG, row.planCode)) continue;
    const code = row.planCode as keyof typeof STUDENT_PROJECT_PLAN_CONFIG;
    const plan = STUDENT_PROJECT_PLAN_CONFIG[code];
    if (row.durationDays !== plan.durationDays || row.durationMonths !== plan.durationMonths || row.price !== plan.amount || row.priceInPaise !== plan.amountInPaise || row.currency !== "INR") continue;
    const name = row.domain.normalize("NFKC").trim();
    const key = normalizeStudentProjectDomain(name);
    if (!key || name.length > 180) continue;
    const domain = domains.get(key) ?? { name, key, eligiblePlanCodes: [] };
    if (!domain.eligiblePlanCodes.includes(code)) domain.eligiblePlanCodes.push(code);
    domains.set(key, domain);
  }
  return [...domains.values()].map(domain => ({
    ...domain,
    eligiblePlanCodes: Object.keys(STUDENT_PROJECT_PLAN_CONFIG).filter(code => domain.eligiblePlanCodes.includes(code)),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export const normalizeStudentProjectPlanCode = normalizeStudentTaskPlanCode;

export const getStudentProjectPlan = getStudentTaskPlan;

export class StudentProjectError extends Error {

  constructor(public readonly code: string, message: string, public readonly statusCode = 400) {

    super(message);

    this.name = "StudentProjectError";

  }

}

export interface StudentProjectActor {

  id: string;

  role: "Main Admin" | "Student Operations Admin";

  authenticated: boolean;

  active: boolean;

  mainAdminApproved: boolean;

  permissions?: { internships?: boolean; manageInternshipProjects?: boolean; evaluateInternshipProjects?: boolean; settings?: boolean };

}

export function assertStudentProjectActor(actor: StudentProjectActor, evaluate = false, lifecycle = false): void {

  if (!actor || actor.authenticated !== true || actor.active !== true || typeof actor.id !== "string" || !actor.id.trim() || actor.id !== actor.id.trim() || actor.id.length > 128) throw new StudentProjectError("AUTH_REQUIRED", "Active administrator authentication required.", 401);

  if (actor.role === "Main Admin" && actor.mainAdminApproved === true) return;

  if (actor.role !== "Student Operations Admin" || actor.mainAdminApproved !== true || actor.permissions?.internships !== true || actor.permissions?.manageInternshipProjects !== true || (evaluate && actor.permissions?.evaluateInternshipProjects !== true) || (lifecycle && actor.permissions?.settings !== true)) throw new StudentProjectError("PERMISSION_DENIED", "Main Admin authorization required.", 403);

}

const integer = (min: number, max: number) => ({ validator: (v: number) => Number.isSafeInteger(v) && v >= min && v <= max, message: "Invalid integer value." });

const text = (max: number, required = true) => ({ type: String, trim: true, required, maxlength: max, validate: (v: string) => typeof v === "string" && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v) });

const httpsUrl = (value: string) => {

  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password && value.length <= 2048; } catch { return false; }

};

const unique = (values: string[]) => new Set(values.map(v => v.normalize("NFKC").trim().toLowerCase())).size === values.length;

export const STUDENT_PROJECT_TYPES = ["mini", "final"] as const;
export const STUDENT_PROJECT_CURRICULUM = "single-final-v1" as const;
export const STUDENT_PROJECT_DOMAIN_CURRICULUM = "domain-curriculum-v2" as const;
export function getStudentProjectFinalUnlockDay(days: number): number {
  if (days === 30) return 25;
  if (days === 90) return 80;
  if (days === 180) return 170;
  throw new StudentProjectError("INVALID_PLAN", "Unsupported project plan.");
}

export const STUDENT_PROJECT_PDF_MAX_BYTES = 10 * 1024 * 1024;

export const STUDENT_PROJECT_ZIP_MAX_BYTES = 50 * 1024 * 1024;

export interface StudentProjectDocumentInput {

  storageId: string;

  fileName: string;

  sizeBytes: number;

  sha256: string;

}

const projectPdfSchema = new Schema({

  storageId: { type: String, required: true, match: /^[a-fA-F0-9]{24}$/ },

  fileName: { type: String, required: true, maxlength: 180, validate: (v: string) => /^[^/\\\x00-\x1f\x7f]+\.pdf$/i.test(v) },

  sizeBytes: { type: Number, required: true, validate: integer(1, STUDENT_PROJECT_PDF_MAX_BYTES) },

  sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },

  contentType: { type: String, enum: ["application/pdf"], default: "application/pdf" }

}, { _id: false, strict: "throw" });

const milestoneSchema = new Schema({ title: text(180), description: text(4000), dueDay: { type: Number, required: true, validate: integer(1, 180) } }, { _id: false, strict: "throw" });

const rubricSchema = new Schema({ criterion: text(180), description: text(2000), maximumPoints: { type: Number, required: true, validate: integer(1, 1000) } }, { _id: false, strict: "throw" });

const resourceSchema = new Schema({ title: text(180), url: { type: String, required: true, validate: httpsUrl } }, { _id: false, strict: "throw" });

export const studentProjectSchema = new Schema({

  projectId: { type: String, required: true, immutable: true, match: /^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/, default: () => `CN-PRJ-${randomUUID().toUpperCase()}` },

  projectType: { type: String, enum: STUDENT_PROJECT_TYPES, default: "final", immutable: true },

  curriculumVersion: { type: String, enum: [STUDENT_PROJECT_CURRICULUM, STUDENT_PROJECT_DOMAIN_CURRICULUM], default: undefined, immutable: true },

  scheduleScope: { type: String, enum: ["plan", "shared"], default: "shared", immutable: true },

  document: { type: projectPdfSchema, default: undefined, select: false },

  zipRequired: { type: Boolean, default: true },

  title: text(180),

  description: text(12000),

  instructions: text(16000),

  domain: { ...text(180), immutable: true },

  domainKey: { ...text(180), immutable: true },

  planCode: { type: String, enum: STUDENT_PROJECT_PLAN_CODES, required: true, immutable: true },

  durationDays: { type: Number, enum: [30, 90, 180], required: true, immutable: true },

  unlockDay: { type: Number, required: true, immutable: true, validate: integer(1, 180) },

  dueDay: { type: Number, required: true, validate: integer(1, 180) },

  sequence: { type: Number, default: 1, immutable: true, validate: integer(1, 100) },

  difficulty: { type: String, enum: STUDENT_PROJECT_DIFFICULTIES, required: true },

  learningObjectives: { type: [String], default: [] },

  deliverables: { type: [String], default: [] },

  technologies: { type: [String], default: [] },

  milestones: { type: [milestoneSchema], default: [] },

  resources: { type: [resourceSchema], default: [] },

  evaluationRubric: { type: [rubricSchema], default: [] },

  maximumPoints: { type: Number, required: true, default: 100, validate: integer(1, 1000) },

  passingPoints: { type: Number, required: true, default: 1, validate: integer(1, 1000) },

  repositoryRequired: { type: Boolean, default: false },

  demoRequired: { type: Boolean, default: false },

  requiredForCompletion: { type: Boolean, default: true },

  allowResubmission: { type: Boolean, default: true },

  maximumAttempts: { type: Number, default: 10, validate: integer(1, 10) },

  status: { type: String, enum: STUDENT_PROJECT_STATUSES, default: "draft", required: true },

  createdBy: { ...text(128), immutable: true },

  updatedBy: text(128),

  publishedBy: text(128, false),

  publishedAt: Date,

  archivedBy: text(128, false),

  archivedAt: Date,

  archiveReason: text(1000, false),

  schemaVersion: { type: Number, default: 2, immutable: true }

}, { collection: STUDENT_PROJECT_COLLECTION, timestamps: true, strict: "throw", strictQuery: "throw", optimisticConcurrency: true, autoIndex: process.env.NODE_ENV !== "production" });

export type IStudentProject = InferSchemaType<typeof studentProjectSchema>;

export type StudentProjectDocument = HydratedDocument<IStudentProject>;

export type StudentProjectModel = Model<IStudentProject>;

const authorized = new WeakSet<object>();

studentProjectSchema.pre("validate", function () {

  const plan = getStudentProjectPlan(this.planCode);

  if (!plan || plan.code !== this.planCode || plan.durationDays !== this.durationDays || this.unlockDay > this.dueDay || this.dueDay > this.durationDays) this.invalidate("planCode", "Invalid project plan or schedule.");

  if (this.scheduleScope === "shared" && this.curriculumVersion !== STUDENT_PROJECT_DOMAIN_CURRICULUM && (this.durationDays !== 30 || this.planCode !== "ONE_MONTH" || this.dueDay > 30)) this.invalidate("scheduleScope", "Legacy shared projects must fit the shortest plan.");

  if (this.curriculumVersion === STUDENT_PROJECT_DOMAIN_CURRICULUM && (this.scheduleScope === "shared" ? this.durationDays !== 180 || this.planCode !== "SIX_MONTHS" : this.durationDays !== plan?.durationDays)) this.invalidate("curriculumVersion", "Project curriculum does not match its shared domain or eligible plan schedule.");

  if (this.zipRequired !== true) this.invalidate("zipRequired", "ZIP submission is required.");

  if (this.curriculumVersion === STUDENT_PROJECT_CURRICULUM && (this.projectType !== "final" || this.scheduleScope !== "plan" || this.sequence !== 1 || this.unlockDay !== getStudentProjectFinalUnlockDay(this.durationDays) || this.dueDay !== this.durationDays || this.requiredForCompletion !== true)) this.invalidate("curriculumVersion", "The original final-project curriculum has a fixed schedule.");

  if (!this.domainKey || this.domainKey !== normalizeStudentProjectDomain(this.domain)) this.invalidate("domainKey", "Invalid domain identity.");

  if (this.passingPoints > this.maximumPoints) this.invalidate("passingPoints", "Passing points exceed maximum points.");

  if (!this.allowResubmission && this.maximumAttempts !== 1) this.invalidate("maximumAttempts", "Resubmission is disabled.");

  for (const key of ["learningObjectives", "deliverables", "technologies"] as const) {

    const values = this[key];

    if (!Array.isArray(values) || values.length > 20 || values.some(v => typeof v !== "string" || !v.trim() || v.length > 500 || /[\x00-\x1f\x7f]/.test(v)) || !unique(values)) this.invalidate(key, "Invalid or duplicate list entries.");

  }

  if (!Array.isArray(this.milestones) || this.milestones.length > 20 || !unique(this.milestones.map(m => m.title)) || this.milestones.some((m, i) => m.dueDay < this.unlockDay || m.dueDay > this.dueDay || (i > 0 && m.dueDay < this.milestones[i - 1].dueDay))) this.invalidate("milestones", "Invalid milestone schedule.");

  if (!Array.isArray(this.resources) || this.resources.length > 20 || !unique(this.resources.map(r => r.url))) this.invalidate("resources", "Invalid resources.");

  if (!Array.isArray(this.evaluationRubric) || this.evaluationRubric.length > 20 || !unique(this.evaluationRubric.map(r => r.criterion)) || (this.evaluationRubric.length > 0 && this.evaluationRubric.reduce((sum, r) => sum + r.maximumPoints, 0) !== this.maximumPoints)) this.invalidate("evaluationRubric", "Invalid evaluation rubric.");

  if (this.status === "published" && (!this.publishedBy || !this.publishedAt || this.publishedAt.getTime() > Date.now() || !this.document)) this.invalidate("status", "Publication requirements are incomplete.");

  if (this.status === "draft" && (this.publishedAt || this.publishedBy)) this.invalidate("publishedAt", "Unexpected publication evidence.");

  if (this.status !== "archived" && (this.archivedAt || this.archivedBy || this.archiveReason)) this.invalidate("archivedAt", "Unexpected archive evidence.");

  if (this.status === "archived" && (!this.archivedBy || !this.archivedAt || this.archivedAt.getTime() > Date.now() || !this.archiveReason || this.archiveReason.length < 5)) this.invalidate("status", "Archive evidence required.");

});

studentProjectSchema.pre("save", function () { if (!authorized.has(this)) throw new StudentProjectError("DIRECT_WRITE_DENIED", "Use authorized project lifecycle functions.", 403); });

studentProjectSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], function () { throw new StudentProjectError("DIRECT_WRITE_DENIED", "Direct project mutations are disabled.", 403); });

studentProjectSchema.pre("deleteOne", { document: true, query: false }, function () { throw new StudentProjectError("DIRECT_WRITE_DENIED", "Direct project deletion is disabled.", 403); });

studentProjectSchema.pre("insertMany", function () { throw new StudentProjectError("DIRECT_WRITE_DENIED", "Bulk insertion is disabled.", 403); });

studentProjectSchema.pre("bulkWrite", function () { throw new StudentProjectError("DIRECT_WRITE_DENIED", "Bulk mutation is disabled.", 403); });

studentProjectSchema.index({ projectId: 1 }, { unique: true });

studentProjectSchema.index({ domainKey: 1, planCode: 1, unlockDay: 1, sequence: 1 }, { unique: true });

studentProjectSchema.index({ domainKey: 1, planCode: 1, status: 1, unlockDay: 1, sequence: 1 });

studentProjectSchema.index({ status: 1, updatedAt: -1 });
studentProjectSchema.index({ domainKey: 1, status: 1, scheduleScope: 1, unlockDay: 1, sequence: 1 });

export async function getStudentProjectModel(connection?: Connection): Promise<StudentProjectModel> {

  const db = connection ?? await connectStudentDB();

  if (db.readyState !== 1) throw new StudentProjectError("DATABASE_UNAVAILABLE", "Project database unavailable.", 503);

  return (db.models.StudentProject as StudentProjectModel | undefined) ?? db.model<IStudentProject>("StudentProject", studentProjectSchema);

}

export async function ensureStudentProjectIndexes(connection?: Connection): Promise<void> { const model = await getStudentProjectModel(connection); await model.createIndexes(); }

export interface CreateStudentProjectInput {

  title: string; description: string; instructions: string; domain: string; planCode: StudentProjectPlanCode; unlockDay: number; dueDay: number; sequence?: number; difficulty: StudentProjectDifficulty;

  learningObjectives?: string[]; deliverables?: string[]; technologies?: string[]; milestones?: { title: string; description: string; dueDay: number }[]; resources?: { title: string; url: string }[]; evaluationRubric?: { criterion: string; description: string; maximumPoints: number }[];

  projectType?: typeof STUDENT_PROJECT_TYPES[number]; scheduleScope?: "plan" | "shared"; curriculumVersion?: typeof STUDENT_PROJECT_CURRICULUM | typeof STUDENT_PROJECT_DOMAIN_CURRICULUM; document?: StudentProjectDocumentInput; maximumPoints?: number; passingPoints?: number; repositoryRequired?: boolean; demoRequired?: boolean; requiredForCompletion?: boolean; allowResubmission?: boolean; maximumAttempts?: number;

}

export type UpdateStudentProjectInput = Partial<Omit<CreateStudentProjectInput, "domain" | "planCode" | "unlockDay" | "sequence" | "projectType" | "scheduleScope">>;

const editable = ["document", "title", "description", "instructions", "dueDay", "difficulty", "learningObjectives", "deliverables", "technologies", "milestones", "resources", "evaluationRubric", "maximumPoints", "passingPoints", "repositoryRequired", "demoRequired", "requiredForCompletion", "allowResubmission", "maximumAttempts"] as const;

function validateInput(input: object, keys: readonly string[]) { if (!input || typeof input !== "object" || Array.isArray(input) || (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) || Object.keys(input).some(k => !keys.includes(k))) throw new StudentProjectError("INVALID_INPUT", "Unsupported project fields."); }

async function saveProject(doc: StudentProjectDocument) {

  authorized.add(doc);

  try { return await doc.save(); } catch (error) { if (error && typeof error === "object" && ("code" in error && error.code === 11000 || "name" in error && error.name === "VersionError")) throw new StudentProjectError("PROJECT_CONFLICT", "Project slot or version conflict.", 409); throw error; } finally { authorized.delete(doc); }

}

export async function createStudentProject(connection: Connection, actor: StudentProjectActor, input: CreateStudentProjectInput) {

  assertStudentProjectActor(actor);

  validateInput(input, [...editable, "domain", "planCode", "unlockDay", "sequence", "projectType", "scheduleScope", "curriculumVersion"]);

  const plan = getStudentProjectPlan(input.planCode);

  if (!plan || plan.code !== input.planCode || typeof input.domain !== "string" || !normalizeStudentProjectDomain(input.domain)) throw new StudentProjectError("INVALID_PLAN", "Valid domain and plan required.");

  if ((input.scheduleScope ?? "shared") === "shared" && (plan.code !== "SIX_MONTHS" || plan.durationDays !== 180)) throw new StudentProjectError("INVALID_PLAN", "New shared projects use the 180-day domain schedule anchor.");

  const model = await getStudentProjectModel(connection);

  const indexes = await model.collection.indexes();

  if (!indexes.some(index => index.unique === true && Object.keys(index.key).length === 1 && index.key.projectId === 1 && !index.partialFilterExpression && !index.sparse) || !indexes.some(index => index.unique === true && Object.keys(index.key).join(",") === "domainKey,planCode,unlockDay,sequence" && Object.values(index.key).every(value => value === 1) && !index.partialFilterExpression && !index.sparse)) throw new StudentProjectError("INDEX_REQUIRED", "Project indexes require deployment verification.", 503);

  return saveProject(new model({ ...input, scheduleScope: input.scheduleScope ?? "shared", maximumAttempts: input.allowResubmission === false ? 1 : input.maximumAttempts ?? 10, domainKey: normalizeStudentProjectDomain(input.domain), durationDays: plan.durationDays, schemaVersion: 2, status: "draft", createdBy: actor.id, updatedBy: actor.id }));

}

async function loadDraft(connection: Connection, projectId: string, expectedVersion: number) {

  if (typeof projectId !== "string" || !/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(projectId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new StudentProjectError("INVALID_ID", "Valid project ID and version required.");

  const model = await getStudentProjectModel(connection);

  const doc = await model.findOne({ projectId }).select("+document").maxTimeMS(8000).exec();

  if (!doc) throw new StudentProjectError("NOT_FOUND", "Project not found.", 404);

  if (doc.status !== "draft" || doc.get("__v") !== expectedVersion) throw new StudentProjectError("PROJECT_CONFLICT", "Project is locked or has changed.", 409);

  return doc;

}

export async function updateStudentProject(connection: Connection, actor: StudentProjectActor, projectId: string, expectedVersion: number, input: UpdateStudentProjectInput) {

  assertStudentProjectActor(actor); validateInput(input, editable);

  const doc = await loadDraft(connection, projectId, expectedVersion);

  if (!Object.keys(input).length) throw new StudentProjectError("INVALID_INPUT", "Project changes required.");

  for (const key of editable) if (Object.prototype.hasOwnProperty.call(input, key)) doc.set(key, input[key]);

  doc.updatedBy = actor.id;

  return saveProject(doc);

}

export async function publishStudentProject(connection: Connection, actor: StudentProjectActor, projectId: string, expectedVersion: number) {

  assertStudentProjectActor(actor, false, true);

  const doc = await loadDraft(connection, projectId, expectedVersion);

  doc.status = "published"; doc.publishedBy = actor.id; doc.publishedAt = new Date(); doc.updatedBy = actor.id;

  return saveProject(doc);

}

export async function archiveStudentProject(connection: Connection, actor: StudentProjectActor, projectId: string, expectedVersion: number, reason: string) {

  assertStudentProjectActor(actor, false, true);

  if (typeof reason !== "string" || reason.trim().length < 5 || reason.length > 1000) throw new StudentProjectError("INVALID_REASON", "Archive reason required.");

  const doc = await loadDraft(connection, projectId, expectedVersion);

  doc.status = "archived"; doc.archivedBy = actor.id; doc.archivedAt = new Date(); doc.archiveReason = reason.trim(); doc.updatedBy = actor.id;

  return saveProject(doc);

}

export function evaluateStudentProjectAccess(project: IStudentProject, enrollment: StudentProjectEnrollment, now = new Date()) {

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new StudentProjectError("INVALID_DATE", "Invalid project access time.");

  assertStudentTaskEnrollment(enrollment, now);

  const currentDay = getStudentTaskCurrentDay(enrollment, now) ?? 0;

  const sharedSchedule = project.scheduleScope === "shared" && (project.curriculumVersion === STUDENT_PROJECT_DOMAIN_CURRICULUM ? project.durationDays === 180 && project.planCode === "SIX_MONTHS" : project.durationDays === 30 && project.planCode === "ONE_MONTH");
  const planSchedule = project.scheduleScope === "plan" && project.planCode === enrollment.planCode && project.durationDays === enrollment.durationDays;
  const curriculumAllowed = enrollment.projectCurriculum === STUDENT_PROJECT_CURRICULUM
    ? project.curriculumVersion === STUDENT_PROJECT_CURRICULUM && project.projectType === "final" && project.scheduleScope === "plan" && project.sequence === 1 && project.unlockDay === getStudentProjectFinalUnlockDay(enrollment.durationDays)
    : enrollment.projectCurriculum === STUDENT_PROJECT_DOMAIN_CURRICULUM
      ? project.curriculumVersion === STUDENT_PROJECT_DOMAIN_CURRICULUM
    : !project.curriculumVersion || project.curriculumVersion === STUDENT_PROJECT_DOMAIN_CURRICULUM;
  const allowed = project.zipRequired === true && !!project.document && project.status === "published" && !!project.publishedAt && project.publishedAt <= now && project.publishedAt < enrollment.internshipEndsAt && Number.isSafeInteger(project.unlockDay) && Number.isSafeInteger(project.dueDay) && project.unlockDay >= 1 && project.dueDay >= project.unlockDay && project.dueDay <= enrollment.durationDays && project.domainKey === normalizeStudentProjectDomain(enrollment.domain) && (sharedSchedule || planSchedule) && curriculumAllowed && project.unlockDay <= enrollment.durationDays;

  const unlockAt = new Date(Math.max(enrollment.internshipStartedAt.getTime() + (project.unlockDay - 1) * 86400000, project.publishedAt?.getTime() ?? 0));

  const dueAt = new Date(Math.min(enrollment.internshipEndsAt.getTime(), enrollment.internshipStartedAt.getTime() + project.dueDay * 86400000));

  const unlocked = allowed && currentDay >= project.unlockDay && now >= unlockAt;
  return { allowed, unlocked, currentDay, unlockAt, dueAt, overdue: now >= dueAt, canSubmit: unlocked && enrollment.internshipStatus === "active" && enrollment.dashboardStatus === "active" && now < dueAt };

}

export function serializeStudentProject(project: IStudentProject, enrollment: StudentProjectEnrollment, now = new Date()) {

  const access = evaluateStudentProjectAccess(project, enrollment, now);

  if (!access.allowed) return null;

  const { projectId, title, description, instructions, domain, planCode, durationDays, unlockDay, dueDay, sequence, difficulty, learningObjectives, deliverables, technologies, milestones, resources, evaluationRubric, maximumPoints, passingPoints, repositoryRequired, demoRequired, requiredForCompletion, allowResubmission, maximumAttempts } = project;

  if (!access.unlocked) return { projectId, title, description: `Unlocks on Day ${unlockDay}.`, instructions: "", domain, planCode, durationDays, unlockDay, dueDay, sequence, difficulty, learningObjectives: [], deliverables: [], technologies: [], milestones: [], resources: [], evaluationRubric: [], maximumPoints, passingPoints, repositoryRequired, demoRequired, requiredForCompletion, allowResubmission, maximumAttempts, projectType: project.projectType, scheduleScope: project.scheduleScope, zipRequired: project.zipRequired, document: null, access };

  return { projectId, title, description, instructions, domain, planCode, durationDays, unlockDay, dueDay, sequence, difficulty, learningObjectives, deliverables, technologies, milestones, resources, evaluationRubric, maximumPoints, passingPoints, repositoryRequired, demoRequired, requiredForCompletion, allowResubmission, maximumAttempts, projectType: project.projectType, scheduleScope: project.scheduleScope, zipRequired: project.zipRequired, document: project.document ? { fileName: project.document.fileName, sizeBytes: project.document.sizeBytes, contentType: project.document.contentType } : null, access };

}

export async function listAvailableStudentProjects(connection: Connection, enrollment: StudentProjectEnrollment, options: { page?: number; limit?: number } = {}, now = new Date()) {

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new StudentProjectError("INVALID_DATE", "Invalid project access time.");

  assertStudentTaskEnrollment(enrollment, now);

  const currentDay = getStudentTaskCurrentDay(enrollment, now) ?? 0;

  const page = options.page ?? 1, limit = options.limit ?? 20;

  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new StudentProjectError("INVALID_PAGINATION", "Invalid pagination.");

  const model = await getStudentProjectModel(connection);

  const curriculumFilter = enrollment.projectCurriculum === STUDENT_PROJECT_DOMAIN_CURRICULUM
    ? { curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM }
    : enrollment.projectCurriculum === STUDENT_PROJECT_CURRICULUM
      ? { curriculumVersion: STUDENT_PROJECT_CURRICULUM }
      : { $and: [{ $or: [{ curriculumVersion: { $exists: false } }, { curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM }] }] };

  const filter = {

    ...curriculumFilter,
    domainKey: normalizeStudentProjectDomain(enrollment.domain),

    $or: [

      { scheduleScope: "shared" as const, ...(enrollment.projectCurriculum === STUDENT_PROJECT_DOMAIN_CURRICULUM ? { durationDays: 180, planCode: "SIX_MONTHS" } : { durationDays: 30, planCode: "ONE_MONTH", dueDay: { $lte: 30 } }) },

      { scheduleScope: "plan" as const, planCode: enrollment.planCode, durationDays: enrollment.durationDays }

    ],

    status: "published" as const,
    zipRequired: true,
    "document.storageId": { $exists: true },

    publishedAt: { $lte: now, $lt: enrollment.internshipEndsAt },

    unlockDay: { $gte: 1, $lte: enrollment.durationDays },

    dueDay: { $lte: enrollment.durationDays },

    $expr: { $gte: ["$dueDay", "$unlockDay"] }

  };

  const [records, total] = await Promise.all([model.find(filter as never).select("+document").sort({ unlockDay: 1, sequence: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(8000).exec(), model.countDocuments(filter as never).maxTimeMS(8000).exec()]);

  return { projects: records.map(record => serializeStudentProject(record, enrollment, now)).filter(value => value !== null), total, page, limit, totalPages: Math.ceil(total / limit), currentDay, planCode: enrollment.planCode, durationDays: enrollment.durationDays, generatedAt: now.toISOString() };

}

export default getStudentProjectModel;
