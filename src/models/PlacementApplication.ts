import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { Schema, type Connection, type Model, type InferSchemaType, type HydratedDocument } from "mongoose";
import { connectStudentDB } from "@/lib/student-db";
import { assertStudentTaskEnrollment, normalizeStudentTaskDomain, getStudentTaskPlan } from "@/models/StudentTask";
import { PLACEMENT_PLAN_CODES, PlacementError, assertPlacementActor, evaluatePlacementAccess, getPlacementModel, type PlacementActor, type PlacementEnrollment } from "@/models/Placement";

export const PLACEMENT_APPLICATION_COLLECTION = "placement_applications";
export const PLACEMENT_APPLICATION_STATUSES = ["applied", "shortlisted", "interview", "selected", "rejected", "withdrawn"] as const;
export type PlacementApplicationStatus = typeof PLACEMENT_APPLICATION_STATUSES[number];
const fail = (code: string, message: string, status = 400): never => { throw new PlacementError(code, message, status); };
const dateValid = (v: unknown): v is Date => v instanceof Date && Number.isFinite(v.getTime());
const text = (max: number) => ({ type: String, required: true, trim: true, maxlength: max });
function clean(v: unknown, max: number, min = 1): string {
  if (typeof v !== "string" || v.length > max || v.trim().length < min || /\u0000/.test(v)) return fail("INVALID_INPUT", "Invalid text value.");
  return v.trim();
}
function url(v: unknown): string {
  const s = clean(v, 2048);
  try { const u = new URL(s); if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) throw new Error(); if (u.href.length > 2048 || u.hostname.endsWith(".local") || u.hostname.endsWith(".localhost")) throw new Error(); return u.href; } catch { return fail("INVALID_URL", "A valid HTTPS link is required."); }
}
const historySchema = new Schema({ from: { type: String, enum: PLACEMENT_APPLICATION_STATUSES }, to: { type: String, enum: PLACEMENT_APPLICATION_STATUSES, required: true }, actorId: text(128), actorRole: { type: String, enum: ["Student", "Main Admin", "Student Operations Admin"], required: true }, at: { type: Date, required: true }, note: { type: String, maxlength: 2000 } }, { _id: false, strict: "throw" });
export const placementApplicationSchema = new Schema({
  applicationId: { ...text(64), immutable: true, default: () => `CN-PA-${randomUUID().toUpperCase()}` },
  placementId: { ...text(64), immutable: true }, placementObjectId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  studentId: { ...text(128), immutable: true }, internId: { ...text(128), immutable: true }, domainKey: { ...text(160), immutable: true },
  planCode: { type: String, enum: PLACEMENT_PLAN_CODES, required: true, immutable: true }, durationDays: { type: Number, enum: [30,90,180], required: true, immutable: true },
  internshipStartedAt: { type: Date, required: true, immutable: true }, internshipEndsAt: { type: Date, required: true, immutable: true },
  company: { ...text(180), immutable: true }, title: { ...text(180), immutable: true },
  placementApprovedAt: { type: Date, required: true, immutable: true }, placementApprovedBy: { ...text(128), immutable: true },
  opensAt: { type: Date, required: true, immutable: true }, closesAt: { type: Date, required: true, immutable: true },
  appliedAt: { type: Date, required: true, immutable: true },
  resumeUrl: { ...text(2048), immutable: true }, portfolioUrl: { type: String, maxlength: 2048, immutable: true }, coverLetter: { type: String, maxlength: 4000, immutable: true },
  idempotencyKey: { ...text(128), immutable: true, select: false }, contentHash: { ...text(64), immutable: true, select: false },
  status: { type: String, enum: PLACEMENT_APPLICATION_STATUSES, default: "applied", required: true },
  interviewAt: Date, interviewMode: { type: String, enum: ["online", "onsite"] }, interviewDetails: { type: String, maxlength: 2000 },
  decisionAt: Date, feedback: { type: String, maxlength: 2000 },
  history: { type: [historySchema], required: true, select: false }, schemaVersion: { type: Number, default: 1, immutable: true }
}, { collection: PLACEMENT_APPLICATION_COLLECTION, timestamps: true, strict: "throw", strictQuery: "throw", optimisticConcurrency: true, autoIndex: process.env.NODE_ENV !== "production" });
export type IPlacementApplication = InferSchemaType<typeof placementApplicationSchema>;
export type PlacementApplicationDocument = HydratedDocument<IPlacementApplication>;
export type PlacementApplicationModel = Model<IPlacementApplication>;
const authorized = new WeakSet<object>();
const transitions: Record<PlacementApplicationStatus, readonly PlacementApplicationStatus[]> = { applied: ["shortlisted","rejected","withdrawn"], shortlisted: ["interview","rejected","withdrawn"], interview: ["interview","selected","rejected","withdrawn"], selected: [], rejected: [], withdrawn: [] };
placementApplicationSchema.pre("validate", function () {
  const plan = getStudentTaskPlan(this.planCode);
  if (!plan || plan.code !== this.planCode || plan.durationDays !== this.durationDays || !dateValid(this.internshipStartedAt) || !dateValid(this.internshipEndsAt) || this.internshipEndsAt.getTime()-this.internshipStartedAt.getTime() !== this.durationDays*86400000) fail("INVALID_PLAN", "Invalid enrollment snapshot.");
  if (![this.opensAt,this.closesAt,this.appliedAt,this.placementApprovedAt].every(dateValid) || this.appliedAt < this.opensAt || this.appliedAt >= this.closesAt || this.appliedAt < this.placementApprovedAt || this.appliedAt.getTime() > Date.now()) fail("INVALID_WINDOW", "Invalid application window.");
  identifier(this.applicationId,"CN-PA"); identifier(this.placementId,"CN-PLC"); if (!/^[a-f0-9]{24}$/i.test(this.studentId) || !this.domainKey || normalizeStudentTaskDomain(this.domainKey) !== this.domainKey || this.appliedAt < this.internshipStartedAt) fail("INVALID_IDENTITY", "Invalid application identity.");
  url(this.resumeUrl); if (this.portfolioUrl) url(this.portfolioUrl);
  if (!Array.isArray(this.history) || !this.history.length || this.history.length > 50 || this.history[0].to !== "applied" || this.history[0].actorRole !== "Student" || this.history[0].actorId !== this.studentId || !dateValid(this.history[0].at) || this.history[0].from != null || this.history[0].at.getTime() !== this.appliedAt.getTime()) fail("INVALID_HISTORY", "Invalid application history.");
  for (let i=1;i<this.history.length;i++) { const prev=this.history[i-1], next=this.history[i]; if (next.from !== prev.to || !transitions[prev.to as PlacementApplicationStatus].includes(next.to as PlacementApplicationStatus) || !dateValid(next.at) || next.at < prev.at || next.at.getTime()>Date.now() || (next.to === "withdrawn" ? next.actorRole !== "Student" || next.actorId !== this.studentId : next.actorRole === "Student") || (next.to === "selected" && next.actorRole !== "Main Admin")) fail("INVALID_HISTORY", "Invalid status transition evidence."); }
  if (this.history[this.history.length-1].to !== this.status) fail("INVALID_HISTORY", "Status history mismatch.");
  if (["interview","selected"].includes(this.status) && (!dateValid(this.interviewAt) || !this.interviewMode || !this.interviewDetails)) fail("INTERVIEW_REQUIRED", "Interview evidence required.");
  if (["selected","rejected","withdrawn"].includes(this.status) && (!dateValid(this.decisionAt) || this.decisionAt.getTime() !== this.history[this.history.length-1].at.getTime())) fail("DECISION_REQUIRED", "Decision evidence required.");
});
placementApplicationSchema.pre("save", function () { if (!authorized.has(this)) fail("DIRECT_WRITE_DENIED", "Use authorized application operations.",403); });
placementApplicationSchema.pre(["updateOne","updateMany","findOneAndUpdate","replaceOne","findOneAndReplace","deleteOne","deleteMany","findOneAndDelete"], function () { fail("DIRECT_WRITE_DENIED", "Direct mutations disabled.",403); });
placementApplicationSchema.pre("deleteOne", { document:true, query:false }, function () { fail("DIRECT_WRITE_DENIED", "Deletion disabled.",403); });
placementApplicationSchema.pre("insertMany", function () { fail("DIRECT_WRITE_DENIED", "Bulk insertion disabled.",403); });
placementApplicationSchema.pre("bulkWrite", function () { fail("DIRECT_WRITE_DENIED", "Bulk mutation disabled.",403); });
placementApplicationSchema.index({ applicationId:1 }, { unique:true });
placementApplicationSchema.index({ studentId:1, placementId:1 }, { unique:true });
placementApplicationSchema.index({ studentId:1, appliedAt:-1, _id:-1 });
placementApplicationSchema.index({ placementId:1, status:1, appliedAt:-1, _id:-1 });
placementApplicationSchema.index({ status:1, updatedAt:-1, _id:-1 });
export async function getPlacementApplicationModel(connection?: Connection): Promise<PlacementApplicationModel> { const db=connection ?? await connectStudentDB(); if (db.readyState !== 1) fail("DATABASE_UNAVAILABLE","Application storage unavailable.",503); return (db.models.PlacementApplication as PlacementApplicationModel | undefined) ?? db.model<IPlacementApplication>("PlacementApplication",placementApplicationSchema); }
const indexes = new WeakMap<Connection,Promise<void>>();
export async function ensurePlacementApplicationIndexes(connection: Connection): Promise<void> { let pending=indexes.get(connection); if (!pending) { pending=getPlacementApplicationModel(connection).then(async m=>{ await m.createIndexes(); }).catch(e=>{ indexes.delete(connection); throw e; }); indexes.set(connection,pending); } await pending; }
async function save(doc: PlacementApplicationDocument) { authorized.add(doc); try { return await doc.save(); } catch(e) { if(e && typeof e==="object" && (("code" in e && e.code===11000)||("name" in e && e.name==="VersionError"))) fail("APPLICATION_CONFLICT","Application changed. Reload and retry.",409); throw e; } finally { authorized.delete(doc); } }
function identifier(v: unknown, prefix: "CN-PLC"|"CN-PA") { const s=clean(v,64); if (!new RegExp(`^${prefix}-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$`).test(s)) fail("INVALID_ID","Invalid identifier."); return s; }
function owner(e: PlacementEnrollment) { assertStudentTaskEnrollment(e,new Date()); return { studentId:clean(e.studentId,128),internId:clean(e.internId,128),domainKey:normalizeStudentTaskDomain(e.domain),planCode:e.planCode,durationDays:e.durationDays,internshipStartedAt:e.internshipStartedAt,internshipEndsAt:e.internshipEndsAt }; }
function matches(doc:IPlacementApplication,e:ReturnType<typeof owner>) { return doc.studentId===e.studentId && doc.internId===e.internId && doc.domainKey===e.domainKey && doc.planCode===e.planCode && doc.durationDays===e.durationDays && doc.internshipStartedAt.getTime()===e.internshipStartedAt.getTime() && doc.internshipEndsAt.getTime()===e.internshipEndsAt.getTime(); }
export interface ApplyPlacementInput { placementId:string; idempotencyKey:string; resumeUrl:string; portfolioUrl?:string; coverLetter?:string }
export async function applyForPlacement(connection:Connection,enrollment:PlacementEnrollment,input:ApplyPlacementInput) {
  const identity=owner(enrollment); if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(k=>!["placementId","idempotencyKey","resumeUrl","portfolioUrl","coverLetter"].includes(k))) fail("INVALID_INPUT","Unsupported application fields.");
  const placementId=identifier(input.placementId,"CN-PLC"), key=clean(input.idempotencyKey,128,16); if(!/^[A-Za-z0-9_-]+$/.test(key)) fail("INVALID_KEY","Invalid request key.");
  const resumeUrl=url(input.resumeUrl),portfolioUrl=input.portfolioUrl===undefined?undefined:url(input.portfolioUrl),coverLetter=input.coverLetter===undefined?undefined:clean(input.coverLetter,4000,0);
  const hash=createHash("sha256").update(JSON.stringify([resumeUrl,portfolioUrl??"",coverLetter??""])).digest("hex");
  const model=await getPlacementApplicationModel(connection); const indexList = await model.collection.indexes(); if (!indexList.some(i => i.unique === true && Object.keys(i.key).length === 2 && i.key.studentId === 1 && i.key.placementId === 1 && !i.sparse && !i.partialFilterExpression)) fail("INDEX_REQUIRED", "Application storage is not ready.", 503);
  const existing=await model.findOne({studentId:identity.studentId,placementId}).select("+idempotencyKey +contentHash").maxTimeMS(15000);
  if(existing) { if(matches(existing,identity)&&existing.idempotencyKey===key&&existing.contentHash===hash) return serializePlacementApplication(existing); fail("ALREADY_APPLIED","An application already exists.",409); }
  const placement=await (await getPlacementModel(connection)).findOne({placementId,status:"published"}).maxTimeMS(15000); if(!placement) return fail("NOT_FOUND","Placement unavailable.",404);
  const now=new Date(); if(!evaluatePlacementAccess(placement,enrollment,now).canApply || !placement.approvedBy || !dateValid(placement.approvedAt)) fail("NOT_ELIGIBLE","Placement application is unavailable.",403);
  const doc=new model({...identity,placementId,placementObjectId:placement._id,company:placement.company,title:placement.title,placementApprovedAt:placement.approvedAt,placementApprovedBy:placement.approvedBy,opensAt:placement.opensAt,closesAt:placement.closesAt,appliedAt:now,resumeUrl,portfolioUrl,coverLetter,idempotencyKey:key,contentHash:hash,status:"applied",history:[{to:"applied",actorId:identity.studentId,actorRole:"Student",at:now}]});
  try { return serializePlacementApplication(await save(doc)); } catch (error) {
    if (!(error instanceof PlacementError) || error.code !== "APPLICATION_CONFLICT") throw error;
    const winner = await model.findOne({studentId:identity.studentId,placementId}).select("+idempotencyKey +contentHash").maxTimeMS(15000);
    if (winner && matches(winner,identity) && winner.idempotencyKey === key && winner.contentHash === hash) return serializePlacementApplication(winner);
    throw error;
  }
}
export interface ReviewPlacementApplicationInput { applicationId:string; expectedVersion:number; status:"shortlisted"|"interview"|"selected"|"rejected"; feedback?:string; interviewAt?:Date; interviewMode?:"online"|"onsite"; interviewDetails?:string }
async function load(connection:Connection,id:string,version:number) { if(!Number.isSafeInteger(version)||version<0) fail("INVALID_VERSION","Invalid version."); const doc=await (await getPlacementApplicationModel(connection)).findOne({applicationId:identifier(id,"CN-PA")}).select("+history").maxTimeMS(15000); if(!doc) return fail("NOT_FOUND","Application unavailable.",404); if(doc.get("__v")!==version) fail("APPLICATION_CONFLICT","Application changed.",409); return doc; }
export async function reviewPlacementApplication(connection:Connection,actor:PlacementActor,enrollment:PlacementEnrollment,input:ReviewPlacementApplicationInput) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(k=>!["applicationId","expectedVersion","status","feedback","interviewAt","interviewMode","interviewDetails"].includes(k))) fail("INVALID_INPUT","Unsupported review fields.");
  if (input.status !== "interview" && [input.interviewAt,input.interviewMode,input.interviewDetails].some(v=>v!==undefined)) fail("INVALID_INPUT","Interview fields require an interview transition.");
  assertPlacementActor(actor,input.status==="selected"); const identity=owner(enrollment); const doc=await load(connection,input.applicationId,input.expectedVersion); if(!matches(doc,identity)) fail("ENROLLMENT_CONFLICT","Enrollment mismatch.",409);
  if(!["shortlisted","interview","selected","rejected"].includes(input.status)||!transitions[doc.status as PlacementApplicationStatus].includes(input.status)) fail("INVALID_TRANSITION","Status transition unavailable.",409);
  const now=new Date(); const feedback=input.feedback===undefined?undefined:clean(input.feedback,2000,5);
  if(input.status==="interview") { if(!dateValid(input.interviewAt)||input.interviewAt<=now||!input.interviewMode||!["online","onsite"].includes(input.interviewMode)) fail("INVALID_INTERVIEW","Future interview schedule required."); doc.interviewAt=input.interviewAt; doc.interviewMode=input.interviewMode; doc.interviewDetails=clean(input.interviewDetails,2000,5); }
  if(input.status==="selected"&&(!dateValid(doc.interviewAt)||doc.interviewAt>now)) fail("INTERVIEW_PENDING","Interview must have occurred.",409);
  if(["selected","rejected"].includes(input.status)) { if(!feedback) fail("FEEDBACK_REQUIRED","Decision feedback required."); doc.decisionAt=now; }
  doc.history.push({from:doc.status,to:input.status,actorId:actor.id,actorRole:actor.role,at:now,note:feedback}); doc.status=input.status; doc.feedback=feedback; return serializeAdminPlacementApplication(await save(doc));
}
export async function withdrawPlacementApplication(connection:Connection,enrollment:PlacementEnrollment,id:string,version:number) { const identity=owner(enrollment); const doc=await load(connection,id,version); if(!matches(doc,identity)) fail("NOT_FOUND","Application unavailable.",404); if(!transitions[doc.status as PlacementApplicationStatus].includes("withdrawn")) fail("INVALID_TRANSITION","Withdrawal unavailable.",409); const now=new Date(); doc.history.push({from:doc.status,to:"withdrawn",actorId:identity.studentId,actorRole:"Student",at:now}); doc.status="withdrawn"; doc.decisionAt=now; return serializePlacementApplication(await save(doc)); }
export function serializePlacementApplication(doc:IPlacementApplication) { return {applicationId:doc.applicationId,placementId:doc.placementId,company:doc.company,title:doc.title,planCode:doc.planCode,durationDays:doc.durationDays,status:doc.status,appliedAt:doc.appliedAt,resumeUrl:doc.resumeUrl,portfolioUrl:doc.portfolioUrl,coverLetter:doc.coverLetter,interviewAt:doc.interviewAt,interviewMode:doc.interviewMode,interviewDetails:doc.interviewDetails,decisionAt:doc.decisionAt,feedback:doc.feedback,version:Number((doc as unknown as {__v?:number}).__v??0)}; }
export function serializeAdminPlacementApplication(doc:IPlacementApplication) { return {...serializePlacementApplication(doc),studentId:doc.studentId,internId:doc.internId,domainKey:doc.domainKey,history:doc.history}; }
function pagination(page:number,limit:number) { if(!Number.isSafeInteger(page)||page<1||page>10000||!Number.isSafeInteger(limit)||limit<1||limit>100) fail("INVALID_PAGINATION","Invalid pagination."); }
export async function listStudentPlacementApplications(connection:Connection,enrollment:PlacementEnrollment,page=1,limit=20) { const identity=owner(enrollment); pagination(page,limit); const model=await getPlacementApplicationModel(connection); const [rows,total]=await Promise.all([model.find(identity).sort({appliedAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).maxTimeMS(15000).lean(),model.countDocuments(identity).maxTimeMS(15000)]); return {applications:rows.map(serializePlacementApplication),total,page,limit,totalPages:Math.ceil(total/limit)}; }
export async function listAdminPlacementApplications(connection:Connection,actor:PlacementActor,options:{page?:number;limit?:number;placementId?:string;status?:PlacementApplicationStatus}={}) { assertPlacementActor(actor); const page=options.page??1,limit=options.limit??20; pagination(page,limit); const filter:{placementId?:string;status?:PlacementApplicationStatus}={}; if(options.placementId) filter.placementId=identifier(options.placementId,"CN-PLC"); if(options.status) { if(!PLACEMENT_APPLICATION_STATUSES.includes(options.status)) fail("INVALID_STATUS","Invalid status."); filter.status=options.status; } const model=await getPlacementApplicationModel(connection); const [rows,total]=await Promise.all([model.find(filter).select("+history").sort({appliedAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).maxTimeMS(15000).lean(),model.countDocuments(filter).maxTimeMS(15000)]); return {applications:rows.map(serializeAdminPlacementApplication),total,page,limit,totalPages:Math.ceil(total/limit)}; }
placementApplicationSchema.set("toJSON", { transform: (_doc, ret) => { const value = ret as unknown as Record<string, unknown>; delete value.idempotencyKey; delete value.contentHash; delete value.history; return ret; } });
export default getPlacementApplicationModel;
