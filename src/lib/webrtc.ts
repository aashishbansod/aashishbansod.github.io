import "server-only";

import { createHmac, randomUUID } from "node:crypto";
import StudentModel, { canStudentAccessInitialPortal } from "@/models/Student";
import { connectDB } from "@/lib/db";
import { authorizeProctoringViewer } from "@/services/proctoring.service";

export const WEBRTC_LIMITS = Object.freeze({
  MAX_SDP_BYTES: 65536,
  MAX_CANDIDATE_BYTES: 4096,
  MAX_SIGNAL_BYTES: 73728,
  TURN_TTL_SECONDS: 600,
  SIGNAL_TTL_SECONDS: 30,
});

export type SignalRole = "student" | "admin";
export type ProctoringSignal =
  | { type: "offer" | "answer"; sdp: string }
  | { type: "candidate"; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null; usernameFragment: string | null };

export interface ProctoringIceConfiguration {
  iceServers: { urls: string[]; username: string; credential: string }[];
  iceTransportPolicy: "relay";
  bundlePolicy: "max-bundle";
  expiresAt: string;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid signal payload.");
  return value as Record<string, unknown>;
}

function bounded(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.length || Buffer.byteLength(value, "utf8") > max || value.includes("\0")) throw new Error("Invalid signal field.");
  return value;
}

function nullableString(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  const result = bounded(value, max);
  if (/[\x00-\x20\x7f]/.test(result)) throw new Error("Invalid signal identifier.");
  return result;
}

export function parseProctoringSignal(value: unknown, sender: SignalRole): ProctoringSignal {
  if (sender !== "student" && sender !== "admin") throw new Error("Invalid sender role.");
  const input = record(value);
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > WEBRTC_LIMITS.MAX_SIGNAL_BYTES) throw new Error("Signal payload too large.");
  if (input.type === "offer" || input.type === "answer") {
    if (input.type !== (sender === "student" ? "offer" : "answer")) throw new Error("Unexpected signal direction.");
    const sdp = bounded(input.sdp, WEBRTC_LIMITS.MAX_SDP_BYTES);
    const lines = sdp.split(/\r?\n/);
    const media = lines.filter(line => line.startsWith("m="));
    if (lines[0] !== "v=0" || media.length !== 1 || !/^m=video \d+ UDP\/TLS\/RTP\/SAVPF /.test(media[0]) || !lines.some(line => /^a=fingerprint:sha-256 (?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$/.test(line))) throw new Error("Only encrypted video sessions are supported.");
    const direction = sender === "student" ? "a=sendonly" : "a=recvonly";
    if (!lines.includes(direction) || lines.some(line => /^a=(sendrecv|inactive)$/.test(line) || line === (sender === "student" ? "a=recvonly" : "a=sendonly"))) throw new Error("Invalid media direction.");
    if (lines.some(line => line.startsWith("a=candidate:") && !/\btyp relay\b/.test(line))) throw new Error("Only relay candidates are permitted.");
    return { type: input.type, sdp };
  }
  if (input.type !== "candidate") throw new Error("Unsupported signal type.");
  const candidate = bounded(input.candidate, WEBRTC_LIMITS.MAX_CANDIDATE_BYTES);
  if (!candidate.startsWith("candidate:") || /[\r\n]/.test(candidate) || !/\btyp relay\b/.test(candidate)) throw new Error("Invalid relay candidate.");
  const sdpMid = nullableString(input.sdpMid, 128);
  const usernameFragment = nullableString(input.usernameFragment, 256);
  const index = input.sdpMLineIndex ?? null;
  if (index !== null && index !== 0) throw new Error("Invalid media index.");
  if (sdpMid === null && index === null) throw new Error("Missing media reference.");
  return { type: "candidate", candidate, sdpMid, sdpMLineIndex: index, usernameFragment };
}

function turnSettings() {
  const secret = process.env.PROCTORING_TURN_SECRET;
  const raw = process.env.PROCTORING_TURN_URLS;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32 || !raw) throw new Error("TURN configuration unavailable.");
  const urls = [...new Set(raw.split(",").map(value => value.trim()).filter(Boolean))];
  if (!urls.length || urls.length > 8 || urls.some(url => !/^turns?:[a-zA-Z0-9.-]+(?::[0-9]{1,5})?(?:\?transport=(?:udp|tcp))?$/.test(url))) throw new Error("Invalid TURN configuration.");
  for (const url of urls) {
    const match = /^(turns?):([a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?(?:\?transport=(udp|tcp))?$/.exec(url);
    if (!match || (match[3] && (Number(match[3]) < 1 || Number(match[3]) > 65535)) || (match[1] === "turns" && match[4] === "udp")) throw new Error("Invalid TURN endpoint.");
  }
  return { secret, urls };
}

function issueIceConfiguration(sessionId: string, role: SignalRole, deadline: string): ProctoringIceConfiguration {
  if (!/^[a-fA-F0-9]{24}$/.test(sessionId)) throw new Error("Invalid session reference.");
  const now = Math.floor(Date.now() / 1000);
  const expiry = Math.min(now + WEBRTC_LIMITS.TURN_TTL_SECONDS, Math.floor(Date.parse(deadline) / 1000));
  if (!Number.isSafeInteger(expiry) || expiry <= now) throw new Error("Monitoring session expired.");
  const { secret, urls } = turnSettings();
  const username = `${expiry}:${sessionId}:${role}:${randomUUID()}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  return { iceServers: [{ urls, username, credential }], iceTransportPolicy: "relay", bundlePolicy: "max-bundle", expiresAt: new Date(expiry * 1000).toISOString() };
}

export async function getAdminProctoringIceConfiguration(token: string, sessionId: string): Promise<ProctoringIceConfiguration> {
  const session = await authorizeProctoringViewer(token, sessionId);
  return issueIceConfiguration(session.id, "admin", session.expiresAt);
}

export async function getStudentProctoringIceConfiguration(token: string, sessionId: string): Promise<ProctoringIceConfiguration> {
  const { verifyAuthToken } = await import("@/lib/auth");
  const { getProctoringSessionModel, isProctoringSessionLive } = await import("@/models/ProctoringSession");
  const { getAssessmentAttemptModel } = await import("@/models/AssessmentAttempt");
  const user = await verifyAuthToken(token);
  if (!user || user.role !== "student" || user.sessionType !== "student" || !/^[a-fA-F0-9]{24}$/.test(user.id) || !/^[a-fA-F0-9]{24}$/.test(sessionId)) throw new Error("Student authentication required.");
  await connectDB();
  const student = await StudentModel.findById(user.id).lean().exec();
  if (!student || student.isActive !== true || !canStudentAccessInitialPortal(student) || (student.email?.toLowerCase() !== user.identifier.toLowerCase() && student.studentId?.toLowerCase() !== user.identifier.toLowerCase())) throw new Error("Student access unavailable.");
  const Model = await getProctoringSessionModel();
  const session = await Model.findOne({ _id: sessionId, studentId: user.id, status: "active", cameraStatus: "granted", expiresAt: { $gt: new Date() }, viewerLeaseExpiresAt: { $gt: new Date() }, viewerAdminId: { $ne: null } }).exec();
  if (!session || !isProctoringSessionLive(session)) throw new Error("Active monitoring session required.");
  const Attempt = await getAssessmentAttemptModel();
  const attempt = await Attempt.exists({ _id: session.attemptId, studentId: user.id, status: "in-progress", currentPhase: "mcq", finalDeadline: { $gt: new Date() } });
  if (!attempt) throw new Error("Active assessment required.");
  const current = await Model.findOne({ _id: sessionId, studentId: user.id, status: "active", cameraStatus: "granted", expiresAt: { $gt: new Date() }, viewerLeaseExpiresAt: { $gt: new Date() }, viewerAdminId: session.viewerAdminId }).exec();
  if (!current || !isProctoringSessionLive(current)) throw new Error("Active monitoring session required.");
  return issueIceConfiguration(sessionId, "student", current.expiresAt.toISOString());
}
