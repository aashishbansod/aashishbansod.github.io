import "server-only";
import { Types, type HydratedDocument } from "mongoose";
import { connectDB } from "@/lib/db";
import { verifyAuthToken, getVerifiedAdminFromToken } from "@/lib/auth";
import StudentModel, { canStudentAccessInitialPortal } from "@/models/Student";
import { getAssessmentAttemptModel } from "@/models/AssessmentAttempt";
import { getProctoringSessionModel, PROCTORING_LIMITS, PROCTORING_MEDIA_STATUSES, PROCTORING_CONNECTION_STATUSES, isProctoringSessionLive, hasProctoringViewerLease, type IProctoringSession, type ProctoringMediaStatus, type ProctoringConnectionStatus } from "@/models/ProctoringSession";

type Session = HydratedDocument<IProctoringSession>;
export class ProctoringError extends Error {
  constructor(public readonly code: string, public readonly status: number, message: string) { super(message); this.name = "ProctoringError"; }
}
function fail(code: string, status: number, message: string): never { throw new ProctoringError(code, status, message); }
function id(value: unknown): Types.ObjectId {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) fail("INVALID_ID", 400, "Invalid reference.");
  return new Types.ObjectId(value);
}
async function studentIdentity(token: string) {
  if (typeof token !== "string" || !token || token.length > 8192) fail("UNAUTHORIZED", 401, "Student authentication required.");
  const user = await verifyAuthToken(token);
  if (!user || user.role !== "student" || user.sessionType !== "student") fail("UNAUTHORIZED", 401, "Student authentication required.");
  await connectDB();
  const student = await StudentModel.findById(id(user.id)).lean().exec();
  if (!student || !canStudentAccessInitialPortal(student) || student.isActive !== true || student.email?.toLowerCase() !== user.identifier.toLowerCase() && student.studentId?.toLowerCase() !== user.identifier.toLowerCase()) fail("FORBIDDEN", 403, "Student access unavailable.");
  return id(user.id);
}
async function requireMonitoringConfiguration(verifyProvider = false) {
  try {
    const { validateProctoringTurnConfiguration, checkProctoringTurnReadiness } = await import("@/lib/webrtc");
    validateProctoringTurnConfiguration();
    if (verifyProvider) await checkProctoringTurnReadiness();
  } catch {
    fail("TURN_UNAVAILABLE", 503, "Secure monitoring configuration or provider is unavailable.");
  }
}

function requireConsent(input: { consent: boolean; consentVersion: string }) {
  if (!input || input.consent !== true || input.consentVersion !== PROCTORING_LIMITS.CONSENT_VERSION) fail("CONSENT_REQUIRED", 400, "Current monitoring consent is required.");
}

async function checkMonitoringDatabase(studentId: Types.ObjectId): Promise<void> {
  try {
    const [Model, Attempt] = await Promise.all([getProctoringSessionModel(), getAssessmentAttemptModel()]);
    await Promise.all([
      Model.exists({ studentId }).maxTimeMS(5000).exec(),
      Attempt.exists({ studentId }).maxTimeMS(5000).exec(),
    ]);
  } catch {
    fail("DATABASE_UNAVAILABLE", 503, "Monitoring database is temporarily unavailable.");
  }
}

export async function checkProctoringReadiness(token: string, input: { consent: boolean; consentVersion: string }) {
  requireConsent(input);
  const studentId = await studentIdentity(token);
  await Promise.all([requireMonitoringConfiguration(true), checkMonitoringDatabase(studentId)]);
  return { configurationReady: true, databaseReady: true, providerReady: true, connectivityVerified: false, consentVersion: PROCTORING_LIMITS.CONSENT_VERSION };
}

async function adminIdentity(token: string) {
  if (typeof token !== "string" || !token || token.length > 8192) fail("UNAUTHORIZED", 401, "Main Admin authentication required.");
  const admin = await getVerifiedAdminFromToken(token);
  if (!admin || admin.sessionType !== "admin") fail("UNAUTHORIZED", 401, "Main Admin authentication required.");
  if (admin.adminRole !== "Super Admin" && (admin.adminRole !== "Assessment Manager" || admin.permissions?.assessment !== true)) fail("FORBIDDEN", 403, "Live monitoring permission required.");
  return id(admin.id);
}
async function activeAttempt(studentId: Types.ObjectId, attemptId: Types.ObjectId) {
  const Attempt = await getAssessmentAttemptModel();
  const attempt = await Attempt.findOne({ _id: attemptId, studentId, status: "in-progress", currentPhase: "mcq", finalDeadline: { $gt: new Date() } }).select("_id studentId assessmentId startedAt finalDeadline").lean().exec();
  if (!attempt || !(attempt.startedAt instanceof Date) || !(attempt.finalDeadline instanceof Date) || !Number.isFinite(attempt.startedAt.getTime()) || !Number.isFinite(attempt.finalDeadline.getTime()) || attempt.finalDeadline <= attempt.startedAt || attempt.startedAt > new Date() || attempt.finalDeadline.getTime() - attempt.startedAt.getTime() > PROCTORING_LIMITS.MAX_SESSION_SECONDS * 1000) fail("ASSESSMENT_INACTIVE", 409, "No active assessment is available.");
  return attempt;
}
function serialize(s: Session) {
  return { id: String(s._id), studentId: String(s.studentId), attemptId: String(s.attemptId), assessmentId: s.assessmentId, status: s.status, cameraStatus: s.cameraStatus, connectionStatus: s.connectionStatus, startedAt: s.startedAt.toISOString(), expiresAt: s.expiresAt.toISOString(), lastHeartbeatAt: s.lastHeartbeatAt.toISOString(), live: isProctoringSessionLive(s), viewerAssigned: Boolean(s.viewerAdminId && s.viewerLeaseExpiresAt && s.viewerLeaseExpiresAt > new Date()), sessionVersion: s.sessionVersion, endedAt: s.endedAt?.toISOString() ?? null, heartbeatIntervalSeconds: PROCTORING_LIMITS.HEARTBEAT_INTERVAL_SECONDS };
}
async function save(s: Session) {
  if (s.sessionVersion >= Number.MAX_SAFE_INTEGER) fail("VERSION_LIMIT", 409, "Session version exhausted.");
  s.sessionVersion += 1;
  try { await s.save(); } catch (error) { if (error instanceof Error && error.name === "VersionError") fail("SESSION_CONFLICT", 409, "Session changed. Refresh and retry."); throw error; }
  return serialize(s);
}
async function terminate(s: Session, status: "ended" | "expired" | "revoked", reason: string, adminId: Types.ObjectId | null = null) {
  if (s.status !== "active") return serialize(s);
  s.status = status; s.endedAt = new Date(); s.endReason = reason; s.revokedBy = adminId; s.cameraStatus = "stopped"; s.connectionStatus = "closed"; s.viewerAdminId = null; s.viewerLeaseExpiresAt = null;
  return save(s);
}
async function requireSession(sessionId: string, studentId?: Types.ObjectId) {
  const Model = await getProctoringSessionModel();
  const s = await Model.findOne({ _id: id(sessionId), ...(studentId ? { studentId } : {}) }).exec();
  if (!s) fail("NOT_FOUND", 404, "Monitoring session not found.");
  return s;
}
async function requireActive(s: Session) {
  if (s.status !== "active") fail("SESSION_CLOSED", 409, "Monitoring session is closed.");
  if (s.expiresAt <= new Date()) { await terminate(s, "expired", "Assessment deadline reached"); fail("SESSION_EXPIRED", 409, "Monitoring session expired."); }
  const attempt = await activeAttempt(s.studentId, s.attemptId);
  if (attempt.finalDeadline.getTime() !== s.expiresAt.getTime()) fail("SESSION_CONFLICT", 409, "Assessment deadline changed.");
}
export async function startProctoringSession(token: string, input: { attemptId: string; consent: boolean; consentVersion: string }) {
  requireConsent(input);
  const studentId = await studentIdentity(token);
  await requireMonitoringConfiguration();
  const attemptId = id(input.attemptId);
  const attempt = await activeAttempt(studentId, attemptId);
  const Model = await getProctoringSessionModel();
  const existing = await Model.findOne({ attemptId, studentId }).exec();
  if (existing) { if (existing.status !== "active") fail("SESSION_CLOSED", 409, "Monitoring session is closed."); if (existing.expiresAt <= new Date()) { await terminate(existing, "expired", "Assessment deadline reached"); fail("SESSION_EXPIRED", 409, "Monitoring session expired."); } if (existing.expiresAt.getTime() !== attempt.finalDeadline.getTime()) fail("SESSION_CONFLICT", 409, "Assessment deadline changed."); return serialize(existing); }
  const now = new Date();
  const old = await Model.findOne({ studentId, status: "active" }).exec();
  if (old) { if (old.expiresAt > now) fail("SESSION_EXISTS", 409, "Another monitoring session is active."); await terminate(old, "expired", "Assessment deadline reached"); }
  try {
    const s = await Model.create({ studentId, attemptId, assessmentId: attempt.assessmentId, consentVersion: input.consentVersion, consentedAt: now, startedAt: now, expiresAt: attempt.finalDeadline, purgeAt: new Date(attempt.finalDeadline.getTime() + PROCTORING_LIMITS.RETENTION_DAYS * 86400000), lastHeartbeatAt: now });
    return serialize(s);
  } catch (error) { if ((error as { code?: number } | null)?.code === 11000) { const concurrent = await Model.findOne({ attemptId, studentId }).exec(); if (concurrent) { await requireActive(concurrent); return serialize(concurrent); } fail("SESSION_CONFLICT", 409, "Monitoring session already exists. Retry."); } throw error; }
}
async function heartbeatProctoringSessionOnce(token: string, sessionId: string, input: { cameraStatus: ProctoringMediaStatus; connectionStatus: ProctoringConnectionStatus }) {
  const s = await requireSession(sessionId, await studentIdentity(token));
  await requireActive(s);
  if (!PROCTORING_MEDIA_STATUSES.includes(input.cameraStatus) || !PROCTORING_CONNECTION_STATUSES.includes(input.connectionStatus)) fail("INVALID_MEDIA_STATE", 400, "Invalid monitoring state.");
  const now = new Date();
  if (now.getTime() - s.lastHeartbeatAt.getTime() < 2000 && s.cameraStatus === input.cameraStatus && s.connectionStatus === (input.cameraStatus === "granted" ? input.connectionStatus : "disconnected")) return serialize(s);
  s.lastHeartbeatAt = now; s.cameraStatus = input.cameraStatus; s.connectionStatus = input.cameraStatus === "granted" ? input.connectionStatus : "disconnected";
  if (s.cameraStatus !== "granted" || (s.viewerLeaseExpiresAt && s.viewerLeaseExpiresAt <= now)) { s.viewerAdminId = null; s.viewerLeaseExpiresAt = null; }
  return save(s);
}
async function endProctoringSessionOnce(token: string, sessionId: string) { return terminate(await requireSession(sessionId, await studentIdentity(token)), "ended", "Student stopped monitoring"); }
async function claimProctoringViewerOnce(token: string, sessionId: string) {
  const adminId = await adminIdentity(token); const s = await requireSession(sessionId); await requireActive(s);
  const now = new Date();
  if (!isProctoringSessionLive(s, now) || s.cameraStatus !== "granted") fail("MEDIA_UNAVAILABLE", 409, "Student camera is unavailable.");
  if (s.viewerAdminId && s.viewerLeaseExpiresAt && s.viewerLeaseExpiresAt > now && !s.viewerAdminId.equals(adminId)) fail("VIEWER_BUSY", 409, "Another authorized viewer is assigned.");
  s.viewerAdminId = adminId; s.viewerLeaseExpiresAt = new Date(Math.min(s.expiresAt.getTime(), now.getTime() + 30000));
  return save(s);
}
async function releaseProctoringViewerOnce(token: string, sessionId: string) {
  const adminId = await adminIdentity(token); const s = await requireSession(sessionId);
  if (!s.viewerAdminId) return serialize(s);
  if (!s.viewerAdminId.equals(adminId)) fail("FORBIDDEN", 403, "Viewer assignment required.");
  s.viewerAdminId = null; s.viewerLeaseExpiresAt = null; return save(s);
}
export async function authorizeProctoringViewer(token: string, sessionId: string) {
  const adminId = await adminIdentity(token); const s = await requireSession(sessionId); await requireActive(s);
  if (!isProctoringSessionLive(s) || !hasProctoringViewerLease(s, adminId) || s.cameraStatus !== "granted") fail("VIEWER_LEASE_REQUIRED", 403, "Active viewer lease required.");
  return { ...serialize(s), viewerAdminId: String(adminId) };
}
async function revokeProctoringSessionOnce(token: string, sessionId: string) { const adminId = await adminIdentity(token); return terminate(await requireSession(sessionId), "revoked", "Monitoring revoked by authorized admin", adminId); }
export async function listProctoringSessions(token: string, limit = 50) {
  await adminIdentity(token);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_LIMIT", 400, "Invalid session limit.");
  const Model = await getProctoringSessionModel();
  const sessions = await Model.find({ status: "active", expiresAt: { $gt: new Date() } }).sort({ lastHeartbeatAt: -1, _id: -1 }).limit(limit).exec();
  return sessions.map(serialize);
}

async function retrySessionMutation<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return await operation(); }
    catch (error) {
      if (!(error instanceof ProctoringError) || error.code !== "SESSION_CONFLICT" || attempt === 2) throw error;
      await new Promise<void>(resolve => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
  return fail("SESSION_CONFLICT", 409, "Session changed. Refresh and retry.");
}

export async function heartbeatProctoringSession(...args: Parameters<typeof heartbeatProctoringSessionOnce>) {
  return retrySessionMutation(() => heartbeatProctoringSessionOnce(...args));
}

export async function claimProctoringViewer(...args: Parameters<typeof claimProctoringViewerOnce>) {
  return retrySessionMutation(() => claimProctoringViewerOnce(...args));
}

export async function releaseProctoringViewer(...args: Parameters<typeof releaseProctoringViewerOnce>) {
  return retrySessionMutation(() => releaseProctoringViewerOnce(...args));
}

export async function endProctoringSession(...args: Parameters<typeof endProctoringSessionOnce>) {
  return retrySessionMutation(() => endProctoringSessionOnce(...args));
}

export async function revokeProctoringSession(...args: Parameters<typeof revokeProctoringSessionOnce>) {
  return retrySessionMutation(() => revokeProctoringSessionOnce(...args));
}
