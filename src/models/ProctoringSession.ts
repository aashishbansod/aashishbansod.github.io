import "server-only";

import mongoose, { Schema, Types, type Model } from "mongoose";
import { connectDB } from "@/lib/db";
import { ASSESSMENT_CONSTANTS } from "./AssessmentAttempt";

export const PROCTORING_SESSION_STATUSES = ["active", "ended", "expired", "revoked"] as const;
export const PROCTORING_MEDIA_STATUSES = ["unknown", "granted", "denied", "unavailable", "stopped"] as const;
export const PROCTORING_CONNECTION_STATUSES = ["new", "connecting", "connected", "disconnected", "failed", "closed"] as const;
export const PROCTORING_LIMITS = Object.freeze({
  MAX_SESSION_SECONDS: ASSESSMENT_CONSTANTS.TOTAL_DURATION_SECONDS,
  HEARTBEAT_INTERVAL_SECONDS: 15,
  HEARTBEAT_TIMEOUT_SECONDS: 60,
  RETENTION_DAYS: 7,
  CONSENT_VERSION: "live-proctoring-v1",
});

export type ProctoringSessionStatus = (typeof PROCTORING_SESSION_STATUSES)[number];
export type ProctoringMediaStatus = (typeof PROCTORING_MEDIA_STATUSES)[number];
export type ProctoringConnectionStatus = (typeof PROCTORING_CONNECTION_STATUSES)[number];

export interface IProctoringSession {
  studentId: Types.ObjectId;
  attemptId: Types.ObjectId;
  assessmentId: string;
  status: ProctoringSessionStatus;
  consentVersion: string;
  consentedAt: Date;
  startedAt: Date;
  expiresAt: Date;
  purgeAt: Date;
  lastHeartbeatAt: Date;
  cameraStatus: ProctoringMediaStatus;
  connectionStatus: ProctoringConnectionStatus;
  viewerAdminId: Types.ObjectId | null;
  viewerLeaseExpiresAt: Date | null;
  sessionVersion: number;
  endedAt: Date | null;
  endReason: string;
  revokedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
const validId = (value: unknown): boolean => value instanceof Types.ObjectId;

export const ProctoringSessionSchema = new Schema<IProctoringSession>({
  studentId: { type: Schema.Types.ObjectId, ref: "Student", required: true, immutable: true },
  attemptId: { type: Schema.Types.ObjectId, ref: "AssessmentAttempt", required: true, immutable: true },
  assessmentId: { type: String, required: true, trim: true, maxlength: 128, immutable: true },
  status: { type: String, enum: PROCTORING_SESSION_STATUSES, default: "active", required: true },
  consentVersion: { type: String, enum: [PROCTORING_LIMITS.CONSENT_VERSION], required: true, immutable: true },
  consentedAt: { type: Date, required: true, immutable: true },
  startedAt: { type: Date, required: true, immutable: true },
  expiresAt: { type: Date, required: true, immutable: true },
  purgeAt: { type: Date, required: true, immutable: true },
  lastHeartbeatAt: { type: Date, required: true },
  cameraStatus: { type: String, enum: PROCTORING_MEDIA_STATUSES, default: "unknown", required: true },
  connectionStatus: { type: String, enum: PROCTORING_CONNECTION_STATUSES, default: "new", required: true },
  viewerAdminId: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
  viewerLeaseExpiresAt: { type: Date, default: null },
  sessionVersion: { type: Number, default: 1, min: 1, max: Number.MAX_SAFE_INTEGER, validate: Number.isSafeInteger },
  endedAt: { type: Date, default: null },
  endReason: { type: String, trim: true, maxlength: 240, default: "" },
  revokedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
}, {
  collection: "proctoringsessions",
  timestamps: true,
  strict: "throw",
  strictQuery: true,
  optimisticConcurrency: true,
  autoIndex: process.env.NODE_ENV !== "production",
  toJSON: { virtuals: false, versionKey: false },
});

ProctoringSessionSchema.pre("validate", function () {
  const now = Date.now();
  if (!validId(this.studentId)) this.invalidate("studentId", "Invalid student reference.");
  if (!validId(this.attemptId)) this.invalidate("attemptId", "Invalid assessment attempt reference.");
  if (!validDate(this.startedAt) || !validDate(this.expiresAt) || !validDate(this.consentedAt) || !validDate(this.purgeAt) || !validDate(this.lastHeartbeatAt)) return;
  const start = this.startedAt.getTime();
  const expiry = this.expiresAt.getTime();
  if (start > now || this.consentedAt.getTime() > start) this.invalidate("consentedAt", "Consent must precede session start.");
  if (expiry <= start || expiry - start > PROCTORING_LIMITS.MAX_SESSION_SECONDS * 1000) this.invalidate("expiresAt", "Invalid assessment session window.");
  if (this.purgeAt.getTime() !== expiry + PROCTORING_LIMITS.RETENTION_DAYS * 86400000) this.invalidate("purgeAt", "Invalid retention deadline.");
  if (this.lastHeartbeatAt.getTime() < start || this.lastHeartbeatAt.getTime() > Math.min(now, expiry)) this.invalidate("lastHeartbeatAt", "Invalid heartbeat timestamp.");
  if (this.status === "active") {
    if (expiry <= now) this.invalidate("expiresAt", "Session has expired.");
    if (this.endedAt || this.revokedBy || this.endReason) this.invalidate("status", "Active sessions cannot contain termination details.");
  } else {
    if (!validDate(this.endedAt) || this.endedAt.getTime() < start || this.endedAt.getTime() > now) this.invalidate("endedAt", "A valid termination timestamp is required.");
    if (!this.endReason) this.invalidate("endReason", "Termination reason is required.");
    if (this.viewerAdminId || this.viewerLeaseExpiresAt) this.invalidate("viewerAdminId", "Terminated sessions cannot retain a viewer.");
    if (this.connectionStatus !== "closed" || this.cameraStatus !== "stopped") this.invalidate("connectionStatus", "Terminated sessions must close media and connection state.");
    if (this.status === "revoked" && !validId(this.revokedBy)) this.invalidate("revokedBy", "Revoking admin is required.");
    if (this.status !== "revoked" && this.revokedBy) this.invalidate("revokedBy", "Unexpected revocation reference.");
  }
  if (Boolean(this.viewerAdminId) !== Boolean(this.viewerLeaseExpiresAt)) this.invalidate("viewerLeaseExpiresAt", "Viewer and lease must be assigned together.");
  if (this.viewerLeaseExpiresAt && (!validDate(this.viewerLeaseExpiresAt) || this.viewerLeaseExpiresAt.getTime() > expiry || this.viewerLeaseExpiresAt.getTime() < start)) this.invalidate("viewerLeaseExpiresAt", "Invalid viewer lease.");
});

ProctoringSessionSchema.index({ attemptId: 1 }, { unique: true, name: "unique_proctoring_attempt" });
ProctoringSessionSchema.index({ studentId: 1 }, { unique: true, partialFilterExpression: { status: "active" }, name: "unique_active_proctoring_student" });
ProctoringSessionSchema.index({ status: 1, expiresAt: 1, lastHeartbeatAt: 1 });
ProctoringSessionSchema.index({ viewerAdminId: 1, status: 1 });
ProctoringSessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0, name: "proctoring_retention_ttl" });

export function isProctoringSessionLive(session: Pick<IProctoringSession, "status" | "expiresAt" | "startedAt" | "lastHeartbeatAt">, now = new Date()): boolean {
  return validDate(now) && session.status === "active" && validDate(session.startedAt) && validDate(session.expiresAt) && validDate(session.lastHeartbeatAt) && session.startedAt <= now && session.expiresAt > now && session.lastHeartbeatAt <= now && session.lastHeartbeatAt >= session.startedAt && now.getTime() - session.lastHeartbeatAt.getTime() <= PROCTORING_LIMITS.HEARTBEAT_TIMEOUT_SECONDS * 1000;
}

export function hasProctoringViewerLease(session: IProctoringSession, adminId: Types.ObjectId, now = new Date()): boolean {
  return isProctoringSessionLive(session, now) && validId(adminId) && Boolean(session.viewerAdminId?.equals(adminId)) && validDate(session.viewerLeaseExpiresAt) && session.viewerLeaseExpiresAt > now && session.viewerLeaseExpiresAt <= session.expiresAt;
}

export async function getProctoringSessionModel(): Promise<Model<IProctoringSession>> {
  await connectDB();
  const connection = mongoose.connection;
  if (connection.readyState !== 1) throw new Error("Main Careers database is unavailable.");
  return (connection.models.ProctoringSession as Model<IProctoringSession> | undefined) ?? connection.model<IProctoringSession>("ProctoringSession", ProctoringSessionSchema);
}

export default getProctoringSessionModel;
