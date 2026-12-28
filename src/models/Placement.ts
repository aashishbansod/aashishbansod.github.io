import "server-only";
import { randomUUID } from "node:crypto";
import { Schema, type Connection, type Model, type InferSchemaType, type HydratedDocument } from "mongoose";
import { connectStudentDB } from "@/lib/student-db";
import { STUDENT_TASK_PLAN_CONFIG, STUDENT_TASK_PLAN_CODES, getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, getStudentTaskCurrentDay, type StudentTaskEnrollment, type StudentTaskPlanCode } from "@/models/StudentTask";

export const PLACEMENT_PLAN_CONFIG = STUDENT_TASK_PLAN_CONFIG;
export const PLACEMENT_PLAN_CODES = STUDENT_TASK_PLAN_CODES;
export const PLACEMENT_STATUSES = ["draft", "pending-approval", "published", "closed", "archived"] as const;
export const PLACEMENT_WORK_MODES = ["remote", "hybrid", "onsite"] as const;
export const PLACEMENT_EMPLOYMENT_TYPES = ["full-time", "part-time", "internship", "contract"] as const;
export const PLACEMENT_COLLECTION = "placements";
export type PlacementPlanCode = StudentTaskPlanCode;
export type PlacementEnrollment = StudentTaskEnrollment;
export type PlacementStatus = typeof PLACEMENT_STATUSES[number];
export class PlacementError extends Error {
  constructor(public readonly code: string, message: string, public readonly statusCode = 400) { super(message); this.name = "PlacementError"; }
}
export interface PlacementActor {
  id: string;
  role: "Main Admin" | "Student Operations Admin";
  authenticated: boolean;
  active: boolean;
  mainAdminApproved: boolean;
  permissions?: { students?: boolean; internships?: boolean; manageInternshipPlacement?: boolean };
}
export function assertPlacementActor(actor: PlacementActor, approval = false): void {
  if (!actor || actor.authenticated !== true || actor.active !== true || typeof actor.id !== "string" || !actor.id.trim() || actor.id !== actor.id.trim() || !/^[A-Za-z0-9_.:-]{1,128}$/.test(actor.id)) throw new PlacementError("AUTH_REQUIRED", "Active administrator authentication required.", 401);
  if (actor.role === "Main Admin") return;
  if (approval || actor.role !== "Student Operations Admin" || actor.mainAdminApproved !== true || actor.permissions?.students !== true || actor.permissions?.internships !== true || actor.permissions?.manageInternshipPlacement !== true) throw new PlacementError("PERMISSION_DENIED", "Main Admin authorization required.", 403);
}
const text = (maxlength: number) => ({ type: String, required: true, trim: true, maxlength });
const integer = (min: number, max: number) => ({ validator: (v: number) => Number.isSafeInteger(v) && v >= min && v <= max, message: "Invalid integer." });
const validDate = (v: unknown): v is Date => v instanceof Date && Number.isFinite(v.getTime());
const safeUrl = (v: string) => { try { const u = new URL(v); return v.length <= 2048 && u.protocol === "https:" && !u.username && !u.password; } catch { return false; } };
const eligibilitySchema = new Schema({ planCode: { type: String, enum: PLACEMENT_PLAN_CODES, required: true }, minimumDay: { type: Number, required: true, validate: integer(1, 180) }, completionRequired: { type: Boolean, required: true } }, { _id: false, strict: "throw" });
export const placementSchema = new Schema({
  placementId: { type: String, required: true, immutable: true, default: () => `CN-PLC-${randomUUID().toUpperCase()}` },
  company: text(180), title: text(180), description: text(12000), location: text(250),
  workMode: { type: String, enum: PLACEMENT_WORK_MODES, required: true },
  employmentType: { type: String, enum: PLACEMENT_EMPLOYMENT_TYPES, required: true },
  domains: { type: [String], required: true }, domainKeys: { type: [String], required: true },
  eligibility: { type: [eligibilitySchema], required: true },
  skills: { type: [String], default: [] },
  openings: { type: Number, required: true, validate: integer(1, 100000) },
  applicationUrl: { type: String, maxlength: 2048, validate: safeUrl },
  opensAt: { type: Date, required: true }, closesAt: { type: Date, required: true },
  status: { type: String, enum: PLACEMENT_STATUSES, required: true, default: "draft" },
  createdBy: { ...text(128), immutable: true }, updatedBy: text(128),
  approvedBy: String, approvedAt: Date, publishedAt: Date, closedAt: Date, archivedAt: Date,
  closureReason: { type: String, maxlength: 2000 },
  schemaVersion: { type: Number, default: 1, immutable: true }
}, { collection: PLACEMENT_COLLECTION, timestamps: true, strict: "throw", strictQuery: "throw", optimisticConcurrency: true, versionKey: "__v", autoIndex: process.env.NODE_ENV !== "production" });
export type IPlacement = InferSchemaType<typeof placementSchema>;
export type PlacementDocument = HydratedDocument<IPlacement>;
export type PlacementModel = Model<IPlacement>;
const authorized = new WeakSet<object>();
placementSchema.pre("validate", function () {
  if (!validDate(this.opensAt) || !validDate(this.closesAt) || this.closesAt <= this.opensAt) throw new PlacementError("INVALID_WINDOW", "Application closing time must follow opening time.");
  if (!Array.isArray(this.domains) || !Array.isArray(this.eligibility) || !Array.isArray(this.skills)) throw new PlacementError("INVALID_INPUT", "Invalid placement arrays.");
  const keys = this.domains.map(normalizeStudentTaskDomain);
  if (!keys.length || keys.length > 50 || keys.some(k => !k) || new Set(keys).size !== keys.length || this.domains.some(d => d.length > 160)) throw new PlacementError("INVALID_DOMAINS", "Unique eligible domains are required.");
  if (this.domainKeys.length !== keys.length || this.domainKeys.some((key, index) => key !== keys[index])) this.domainKeys = keys;
  if (!this.eligibility.length || this.eligibility.length > 3 || new Set(this.eligibility.map(e => e.planCode)).size !== this.eligibility.length) throw new PlacementError("INVALID_ELIGIBILITY", "Unique plan eligibility rules are required.");
  for (const rule of this.eligibility) { const plan = getStudentTaskPlan(rule.planCode); if (!plan || plan.code !== rule.planCode || !Number.isSafeInteger(rule.minimumDay) || rule.minimumDay < 1 || rule.minimumDay > plan.durationDays) throw new PlacementError("INVALID_PLAN", "Eligibility day exceeds the selected plan."); }
  if (this.skills.length > 50 || this.skills.some(s => !s.trim() || s.length > 100) || new Set(this.skills.map(s => s.trim().toLowerCase())).size !== this.skills.length) throw new PlacementError("INVALID_SKILLS", "Invalid or duplicate skills.");
  if (["published", "closed"].includes(this.status) && (!this.approvedBy || !validDate(this.approvedAt) || !validDate(this.publishedAt) || this.approvedAt.getTime() !== this.publishedAt.getTime())) throw new PlacementError("APPROVAL_REQUIRED", "Publication requires Main Admin approval.");
  if (this.status === "archived" && !validDate(this.archivedAt)) throw new PlacementError("INVALID_ARCHIVE", "Archive evidence required.");
  if (this.publishedAt && (!validDate(this.approvedAt) || !this.approvedBy || this.approvedAt.getTime() !== this.publishedAt.getTime())) throw new PlacementError("APPROVAL_REQUIRED", "Publication evidence is invalid.");
  if ((this.status === "closed" || (this.status === "archived" && this.publishedAt)) && (!validDate(this.closedAt) || !this.closureReason)) throw new PlacementError("INVALID_CLOSURE", "Closure evidence required.");
});
placementSchema.pre("save", function () { if (!authorized.has(this)) throw new PlacementError("DIRECT_WRITE_DENIED", "Use authorized placement operations.", 403); });
placementSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Direct mutations disabled.", 403); });
placementSchema.pre("updateOne", { document: true, query: false }, function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Direct mutations disabled.", 403); });
placementSchema.pre("deleteOne", { document: true, query: false }, function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Deletion disabled.", 403); });
placementSchema.pre("insertMany", function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Bulk insertion disabled.", 403); });
placementSchema.pre("bulkWrite", function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Bulk mutation disabled.", 403); });
placementSchema.index({ placementId: 1 }, { unique: true });
placementSchema.index({ status: 1, domainKeys: 1, closesAt: 1 });
placementSchema.index({ status: 1, closesAt: 1, _id: 1 });
placementSchema.index({ status: 1, updatedAt: -1, _id: -1 });
export async function getPlacementModel(connection?: Connection): Promise<PlacementModel> { const db = connection ?? await connectStudentDB(); if (db.readyState !== 1) throw new PlacementError("DATABASE_UNAVAILABLE", "Placement database unavailable.", 503); return (db.models.Placement as PlacementModel | undefined) ?? db.model<IPlacement>("Placement", placementSchema); }
export async function ensurePlacementIndexes(connection?: Connection): Promise<void> { await (await getPlacementModel(connection)).createIndexes(); }
export interface CreatePlacementInput {
  company: string; title: string; description: string; location: string; workMode: typeof PLACEMENT_WORK_MODES[number]; employmentType: typeof PLACEMENT_EMPLOYMENT_TYPES[number]; domains: string[]; eligibility: { planCode: PlacementPlanCode; minimumDay: number; completionRequired: boolean }[]; skills?: string[]; openings: number; applicationUrl?: string; opensAt: Date; closesAt: Date;
}
export type UpdatePlacementInput = Partial<CreatePlacementInput>;
const fields = ["company", "title", "description", "location", "workMode", "employmentType", "domains", "eligibility", "skills", "openings", "applicationUrl", "opensAt", "closesAt"];
function validateInput(input: UpdatePlacementInput): void {
  if (!input || typeof input !== "object" || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input)) || !Object.keys(input).length || Object.keys(input).some(k => !fields.includes(k))) throw new PlacementError("INVALID_INPUT", "Unsupported placement fields.");
  for (const k of ["company", "title", "description", "location", "workMode", "employmentType", "applicationUrl"] as const) if (k in input && typeof input[k] !== "string") throw new PlacementError("INVALID_INPUT", `Invalid ${k}.`);
  for (const k of ["domains", "skills"] as const) if (k in input && (!Array.isArray(input[k]) || input[k]!.some(v => typeof v !== "string"))) throw new PlacementError("INVALID_INPUT", `Invalid ${k}.`);
  if ("eligibility" in input && (!Array.isArray(input.eligibility) || input.eligibility.some(r => !r || typeof r !== "object" || Array.isArray(r) || ![Object.prototype, null].includes(Object.getPrototypeOf(r)) || Object.keys(r).some(k => !["planCode", "minimumDay", "completionRequired"].includes(k)) || typeof r.completionRequired !== "boolean" || !Number.isSafeInteger(r.minimumDay) || !PLACEMENT_PLAN_CODES.includes(r.planCode)))) throw new PlacementError("INVALID_INPUT", "Invalid eligibility rules.");
  if ("openings" in input && (!Number.isSafeInteger(input.openings) || Number(input.openings) < 1 || Number(input.openings) > 100000)) throw new PlacementError("INVALID_INPUT", "Invalid openings.");
  const limits = { company: 180, title: 180, description: 12000, location: 250 } as const;
  for (const k of Object.keys(limits) as (keyof typeof limits)[]) if (k in input && (!input[k]?.trim() || input[k]!.trim().length > limits[k])) throw new PlacementError("INVALID_INPUT", `Invalid ${k}.`);
  if (input.workMode !== undefined && !PLACEMENT_WORK_MODES.includes(input.workMode)) throw new PlacementError("INVALID_INPUT", "Invalid work mode.");
  if (input.employmentType !== undefined && !PLACEMENT_EMPLOYMENT_TYPES.includes(input.employmentType)) throw new PlacementError("INVALID_INPUT", "Invalid employment type.");
  if (input.applicationUrl !== undefined && !safeUrl(input.applicationUrl)) throw new PlacementError("INVALID_INPUT", "Invalid application URL.");
  for (const k of ["opensAt", "closesAt"] as const) if (k in input && !validDate(input[k])) throw new PlacementError("INVALID_INPUT", `Invalid ${k}.`);
}
async function savePlacement(doc: PlacementDocument) { authorized.add(doc); try { return await doc.save(); } catch (e) { if (e && typeof e === "object" && (("code" in e && e.code === 11000) || ("name" in e && e.name === "VersionError"))) throw new PlacementError("PLACEMENT_CONFLICT", "Placement changed. Reload and retry.", 409); throw e; } finally { authorized.delete(doc); } }
export async function createPlacement(connection: Connection, actor: PlacementActor, input: CreatePlacementInput) { assertPlacementActor(actor); validateInput(input); const model = await getPlacementModel(connection); return savePlacement(new model({ ...input, status: "draft", createdBy: actor.id, updatedBy: actor.id })); }
async function loadPlacement(connection: Connection, id: string, version: number) { if (typeof id !== "string" || !/^CN-PLC-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/.test(id) || !Number.isSafeInteger(version) || version < 0) throw new PlacementError("INVALID_ID", "Valid placement ID and version required."); const doc = await (await getPlacementModel(connection)).findOne({ placementId: id }).maxTimeMS(15000).exec(); if (!doc) throw new PlacementError("NOT_FOUND", "Placement not found.", 404); if (doc.get("__v") !== version) throw new PlacementError("PLACEMENT_CONFLICT", "Placement changed.", 409); return doc; }
export async function updatePlacement(connection: Connection, actor: PlacementActor, id: string, version: number, input: UpdatePlacementInput) { assertPlacementActor(actor); validateInput(input); const doc = await loadPlacement(connection, id, version); if (doc.status !== "draft") throw new PlacementError("PLACEMENT_LOCKED", "Only drafts can be edited.", 409); doc.set(input); doc.updatedBy = actor.id; return savePlacement(doc); }
export type PlacementAction = "request-approval" | "return-to-draft" | "publish" | "close" | "archive";
export async function transitionPlacement(connection: Connection, actor: PlacementActor, id: string, version: number, action: PlacementAction, reason?: string) {
  assertPlacementActor(actor, action === "publish" || action === "return-to-draft"); const doc = await loadPlacement(connection, id, version); const now = new Date();
  if (action === "request-approval" && doc.status === "draft" && doc.closesAt > now) doc.status = "pending-approval";
  else if (action === "return-to-draft" && doc.status === "pending-approval") doc.status = "draft";
  else if (action === "publish" && doc.status === "pending-approval" && doc.closesAt > now) { doc.status = "published"; doc.approvedBy = actor.id; doc.approvedAt = now; doc.publishedAt = now; }
  else if (action === "close" && doc.status === "published") { if (typeof reason !== "string" || reason.trim().length < 5 || reason.length > 2000) throw new PlacementError("INVALID_REASON", "Closure reason required."); doc.status = "closed"; doc.closedAt = now; doc.closureReason = reason.trim(); }
  else if (action === "archive" && ["draft", "closed"].includes(doc.status)) { doc.status = "archived"; doc.archivedAt = now; }
  else throw new PlacementError("INVALID_TRANSITION", "Placement transition is not allowed.", 409);
  doc.updatedBy = actor.id; return savePlacement(doc);
}
export function evaluatePlacementAccess(placement: IPlacement, enrollment: PlacementEnrollment, now = new Date()) {
  assertStudentTaskEnrollment(enrollment, now); const day = getStudentTaskCurrentDay(enrollment, now); const rule = placement.eligibility.find(r => r.planCode === enrollment.planCode);
  const visible = placement.status === "published" && validDate(placement.opensAt) && validDate(placement.closesAt) && placement.closesAt > placement.opensAt && validDate(placement.approvedAt) && validDate(placement.publishedAt) && placement.approvedAt.getTime() === placement.publishedAt.getTime() && placement.publishedAt <= now && !!placement.approvedBy && placement.domainKeys.includes(normalizeStudentTaskDomain(enrollment.domain)) && !!rule;
  const eligible = visible && day !== null && !!rule && Number.isSafeInteger(rule.minimumDay) && rule.minimumDay >= 1 && rule.minimumDay <= enrollment.durationDays && typeof rule.completionRequired === "boolean" && day >= rule.minimumDay && (!rule.completionRequired || enrollment.internshipStatus === "completed");
  return { visible, eligible, canApply: eligible && placement.opensAt <= now && now < placement.closesAt, currentDay: day, minimumDay: rule?.minimumDay ?? null, completionRequired: rule?.completionRequired ?? false };
}
export function serializePlacement(placement: IPlacement, enrollment: PlacementEnrollment, now = new Date()) { const access = evaluatePlacementAccess(placement, enrollment, now); if (!access.visible) return null; return { placementId: placement.placementId, company: placement.company, title: placement.title, description: placement.description, location: placement.location, workMode: placement.workMode, employmentType: placement.employmentType, skills: placement.skills, openings: placement.openings, opensAt: placement.opensAt, closesAt: placement.closesAt, planCode: enrollment.planCode, access, applicationUrl: access.canApply ? placement.applicationUrl : undefined }; }
export async function listAvailablePlacements(connection: Connection, enrollment: PlacementEnrollment, options: { page?: number; limit?: number } = {}, now = new Date()) { assertStudentTaskEnrollment(enrollment, now); const page = options.page ?? 1; const limit = options.limit ?? 20; if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new PlacementError("INVALID_PAGINATION", "Invalid pagination."); const model = await getPlacementModel(connection); const filter = { status: "published" as const, publishedAt: { $lte: now }, approvedBy: { $type: "string" as const, $ne: "" }, domainKeys: normalizeStudentTaskDomain(enrollment.domain), "eligibility.planCode": enrollment.planCode, closesAt: { $gt: now } }; const [rows, total] = await Promise.all([model.find(filter).sort({ closesAt: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(15000).lean().exec(), model.countDocuments(filter).maxTimeMS(15000).exec()]); return { placements: rows.map(row => serializePlacement(row, enrollment, now)).filter(row => row !== null), total, page, limit, totalPages: Math.ceil(total / limit), generatedAt: now.toISOString() }; }
export default getPlacementModel;

export const PLACEMENT_INTERVIEW_CATEGORIES = ["personal-hr", "technical", "coding", "aptitude", "project", "behavioral"] as const;
export const PLACEMENT_INTERVIEW_DIFFICULTIES = ["beginner", "intermediate", "advanced"] as const;
export const PLACEMENT_INTERVIEW_STATUSES = ["draft", "published", "archived"] as const;
export type PlacementInterviewCategory = typeof PLACEMENT_INTERVIEW_CATEGORIES[number];
export type PlacementInterviewDifficulty = typeof PLACEMENT_INTERVIEW_DIFFICULTIES[number];
export interface PlacementInterviewInput {
  domain: string;
  category: PlacementInterviewCategory;
  topic: string;
  question: string;
  answer: string;
  explanation?: string;
  solutionCode?: string;
  interviewTips?: string;
  difficulty: PlacementInterviewDifficulty;
}
const interviewLimits = { domain: 160, topic: 160, question: 8000, answer: 24000, explanation: 24000, solutionCode: 32000, interviewTips: 8000 } as const;
const interviewSchema = new Schema({
  questionId: { type: String, required: true, immutable: true, default: () => `CN-INT-${randomUUID().toUpperCase()}` },
  domain: text(160),
  domainKey: text(160),
  category: { type: String, enum: PLACEMENT_INTERVIEW_CATEGORIES, required: true },
  topic: text(160),
  question: text(8000),
  answer: text(24000),
  explanation: { type: String, maxlength: 24000, default: "" },
  solutionCode: { type: String, maxlength: 32000, default: "" },
  interviewTips: { type: String, maxlength: 8000, default: "" },
  difficulty: { type: String, enum: PLACEMENT_INTERVIEW_DIFFICULTIES, required: true },
  status: { type: String, enum: PLACEMENT_INTERVIEW_STATUSES, required: true, default: "draft" },
  createdBy: { ...text(128), immutable: true },
  updatedBy: text(128),
  publishedBy: String,
  publishedAt: Date,
  archivedAt: Date
}, { collection: "placementInterviewQuestions", timestamps: true, strict: "throw", strictQuery: "throw", optimisticConcurrency: true, autoIndex: process.env.NODE_ENV !== "production" });
export type IPlacementInterview = InferSchemaType<typeof interviewSchema>;
export type PlacementInterviewDocument = HydratedDocument<IPlacementInterview>;
export type PlacementInterviewModel = Model<IPlacementInterview>;
const interviewWrites = new WeakSet<object>();
interviewSchema.pre("validate", function () {
  const key = normalizeStudentTaskDomain(this.domain);
  if (!key || key !== this.domainKey) throw new PlacementError("INVALID_DOMAIN", "Invalid interview domain.");
  if (this.category !== "coding" && this.solutionCode) throw new PlacementError("INVALID_SOLUTION", "Solution code is reserved for coding questions.");
  if (this.status === "published" && (!this.publishedBy || !validDate(this.publishedAt))) throw new PlacementError("INVALID_PUBLICATION", "Publication evidence required.");
  if (this.status === "archived" && !validDate(this.archivedAt)) throw new PlacementError("INVALID_ARCHIVE", "Archive evidence required.");
});
interviewSchema.pre("save", function () { if (!interviewWrites.has(this)) throw new PlacementError("DIRECT_WRITE_DENIED", "Use authorized interview operations.", 403); });
interviewSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Direct mutations disabled.", 403); });
interviewSchema.pre("updateOne", { document: true, query: false }, function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Direct mutations disabled.", 403); });
interviewSchema.pre("deleteOne", { document: true, query: false }, function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Direct mutations disabled.", 403); });
interviewSchema.pre("insertMany", function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Bulk insertion disabled.", 403); });
interviewSchema.pre("bulkWrite", function () { throw new PlacementError("DIRECT_WRITE_DENIED", "Bulk mutation disabled.", 403); });
interviewSchema.index({ questionId: 1 }, { unique: true });
interviewSchema.index({ domainKey: 1, status: 1, category: 1, createdAt: -1, _id: -1 });
interviewSchema.index({ status: 1, updatedAt: -1, _id: -1 });
export async function getPlacementInterviewModel(connection?: Connection): Promise<PlacementInterviewModel> {
  const db = connection ?? await connectStudentDB();
  if (db.readyState !== 1) throw new PlacementError("DATABASE_UNAVAILABLE", "Placement database unavailable.", 503);
  return (db.models.PlacementInterview as PlacementInterviewModel | undefined) ?? db.model<IPlacementInterview>("PlacementInterview", interviewSchema);
}
export async function ensurePlacementInterviewIndexes(connection?: Connection) {
  await (await getPlacementInterviewModel(connection)).createIndexes();
}
function validateInterview(input: PlacementInterviewInput, officialDomains: readonly string[]) {
  if (!input || typeof input !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(input)) || Object.keys(input).some(k => ![...Object.keys(interviewLimits), "category", "difficulty"].includes(k))) throw new PlacementError("INVALID_INPUT", "Unsupported interview fields.");
  for (const [field, limit] of Object.entries(interviewLimits)) {
    const value = input[field as keyof typeof interviewLimits];
    const required = ["domain", "topic", "question", "answer"].includes(field);
    if (value === undefined && !required) continue;
    if (typeof value !== "string" || value.length > limit || value.includes("\0") || (required && !value.trim())) throw new PlacementError("INVALID_INPUT", `Invalid ${field}.`);
  }
  if (!PLACEMENT_INTERVIEW_CATEGORIES.includes(input.category) || !PLACEMENT_INTERVIEW_DIFFICULTIES.includes(input.difficulty)) throw new PlacementError("INVALID_INPUT", "Invalid category or difficulty.");
  const key = normalizeStudentTaskDomain(input.domain);
  const domain = officialDomains.find(d => normalizeStudentTaskDomain(d) === key);
  if (!key || !domain) throw new PlacementError("INVALID_DOMAIN", "Select an official internship domain.");
  return { ...input, domain, domainKey: key };
}
async function saveInterview(doc: PlacementInterviewDocument) {
  interviewWrites.add(doc);
  try { return await doc.save(); }
  catch (e) {
    if (e && typeof e === "object" && (("code" in e && e.code === 11000) || ("name" in e && e.name === "VersionError"))) throw new PlacementError("PLACEMENT_CONFLICT", "Question changed. Reload and retry.", 409);
    throw e;
  } finally { interviewWrites.delete(doc); }
}
export async function createPlacementInterview(connection: Connection, actor: PlacementActor, input: PlacementInterviewInput, officialDomains: readonly string[]) {
  assertPlacementActor(actor);
  const data = validateInterview(input, officialDomains);
  const model = await getPlacementInterviewModel(connection);
  return saveInterview(new model({ ...data, createdBy: actor.id, updatedBy: actor.id, status: "draft" }));
}
async function loadInterview(connection: Connection, id: string, version: number) {
  if (typeof id !== "string" || !/^CN-INT-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/.test(id) || !Number.isSafeInteger(version) || version < 0) throw new PlacementError("INVALID_ID", "Valid question ID and version required.");
  const doc = await (await getPlacementInterviewModel(connection)).findOne({ questionId: id }).maxTimeMS(8000).exec();
  if (!doc) throw new PlacementError("NOT_FOUND", "Question not found.", 404);
  if (doc.get("__v") !== version) throw new PlacementError("PLACEMENT_CONFLICT", "Question changed.", 409);
  return doc;
}
export async function updatePlacementInterview(connection: Connection, actor: PlacementActor, id: string, version: number, input: PlacementInterviewInput, officialDomains: readonly string[]) {
  assertPlacementActor(actor);
  const doc = await loadInterview(connection, id, version);
  if (doc.status === "archived") throw new PlacementError("PLACEMENT_LOCKED", "Archived questions cannot be edited.", 409);
  doc.set(validateInterview(input, officialDomains));
  doc.updatedBy = actor.id;
  return saveInterview(doc);
}
export async function transitionPlacementInterview(connection: Connection, actor: PlacementActor, id: string, version: number, action: "publish" | "archive", officialDomains: readonly string[]) {
  assertPlacementActor(actor);
  const doc = await loadInterview(connection, id, version);
  if (action === "publish" && doc.status === "draft") {
    if (!officialDomains.some(d => normalizeStudentTaskDomain(d) === doc.domainKey)) throw new PlacementError("INVALID_DOMAIN", "Domain is not in the official catalog.");
    doc.status = "published";
    doc.publishedAt = new Date();
    doc.publishedBy = actor.id;
  } else if (action === "archive" && doc.status !== "archived") {
    doc.status = "archived";
    doc.archivedAt = new Date();
  } else throw new PlacementError("INVALID_TRANSITION", "Invalid question transition.", 409);
  doc.updatedBy = actor.id;
  return saveInterview(doc);
}
export async function listPlacementInterviews(connection: Connection, enrollment: PlacementEnrollment, options: { page?: number; limit?: number; category?: PlacementInterviewCategory } = {}, now = new Date()) {
  assertStudentTaskEnrollment(enrollment, now);
  const page = options.page ?? 1;
  const limit = options.limit ?? 20;
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || (options.category !== undefined && !PLACEMENT_INTERVIEW_CATEGORIES.includes(options.category))) throw new PlacementError("INVALID_INPUT", "Invalid filters.");
  const filter = { domainKey: normalizeStudentTaskDomain(enrollment.domain), status: "published" as const, publishedAt: { $lte: now }, ...(options.category ? { category: options.category } : {}) };
  const model = await getPlacementInterviewModel(connection);
  const [rows, total] = await Promise.all([
    model.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(8000).lean().exec(),
    model.countDocuments(filter).maxTimeMS(8000).exec()
  ]);
  return { questions: rows.map(q => ({ questionId: q.questionId, domain: q.domain, category: q.category, topic: q.topic, question: q.question, answer: q.answer, explanation: q.explanation, solutionCode: q.solutionCode, interviewTips: q.interviewTips, difficulty: q.difficulty })), page, limit, total, totalPages: Math.ceil(total / limit) };
}
