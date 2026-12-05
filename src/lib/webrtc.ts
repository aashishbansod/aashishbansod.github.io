import "server-only";

import StudentModel, { canStudentAccessInitialPortal } from "@/models/Student";
import { connectDB } from "@/lib/db";
import { createHash } from "node:crypto";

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

function meteredSettings() {
  const provider = process.env.PROCTORING_TURN_PROVIDER?.trim();
  const domain = process.env.METERED_APP_DOMAIN?.trim().toLowerCase();
  const apiKey = process.env.METERED_TURN_API_KEY?.trim();
  if (provider !== "metered" || !domain || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.metered\.live$/.test(domain) || !apiKey || !/^[A-Za-z0-9_-]{16,256}$/.test(apiKey) || /^(YOUR_|PASTE_)/i.test(apiKey)) throw new Error("TURN configuration unavailable.");
  return { domain, apiKey };
}

export function validateProctoringTurnConfiguration(): void {
  meteredSettings();
}

type IceServer = ProctoringIceConfiguration["iceServers"][number];

const METERED_CACHE_TTL_MS = 60000;
const METERED_REQUEST_TIMEOUT_MS = 18000;
let cachedIce: { key: string; expiresAt: number; servers: IceServer[] } | undefined;
let pendingIce: { key: string; promise: Promise<IceServer[]> } | undefined;

function cloneIceServers(servers: IceServer[]): IceServer[] {
  return servers.map(server => ({ ...server, urls: [...server.urls] }));
}

async function requestMeteredIceServers({ domain, apiKey }: ReturnType<typeof meteredSettings>): Promise<IceServer[]> {
  const endpoint = new URL(`https://${domain}/api/v1/turn/credentials`);
  endpoint.searchParams.set("apiKey", apiKey);
  try {
    const response = await fetch(endpoint, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(METERED_REQUEST_TIMEOUT_MS), headers: { Accept: "application/json" } });
    if (!response.ok || !response.body) {
      if (response.body) await response.body.cancel().catch(() => undefined);
      throw new Error("Invalid provider response.");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0;
    let body = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 32768) { await reader.cancel(); throw new Error("Provider response too large."); }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    } finally { reader.releaseLock(); }
    const data: unknown = JSON.parse(body);
    if (!Array.isArray(data) || data.length < 1 || data.length > 16) throw new Error("Invalid provider response.");
    const servers: IceServer[] = [];
    for (const item of data) {
      const entry = record(item);
      const rawUrls = typeof entry.urls === "string" ? [entry.urls] : entry.urls;
      if (!Array.isArray(rawUrls) || rawUrls.length > 8) throw new Error("Invalid relay endpoints.");
      const urls: string[] = [];
      for (const raw of rawUrls) {
        if (typeof raw !== "string") throw new Error("Invalid relay endpoint.");
        if (raw.startsWith("stun:")) continue;
        const match = /^(turns?):([a-z0-9.-]+):([0-9]{1,5})(?:\?transport=(udp|tcp))?$/i.exec(raw);
        if (!match || !match[2].toLowerCase().endsWith(".relay.metered.ca") || Number(match[3]) < 1 || Number(match[3]) > 65535 || (match[1] === "turns" && match[4] === "udp")) throw new Error("Invalid relay endpoint.");
        urls.push(raw);
      }
      if (!urls.length) continue;
      const username = bounded(entry.username, 512);
      const credential = bounded(entry.credential, 1024);
      servers.push({ urls: [...new Set(urls)], username, credential });
    }
    if (!servers.some(server => server.urls.some(url => url.startsWith("turns:")))) throw new Error("Secure relay unavailable.");
    return servers;
  } catch {
    throw new Error("Metered TURN service unavailable.");
  }
}

async function fetchMeteredIceServers(): Promise<IceServer[]> {
  const settings = meteredSettings();
  const key = createHash("sha256").update(settings.domain).update("\0").update(settings.apiKey).digest("hex");
  if (cachedIce?.key === key && cachedIce.expiresAt > Date.now()) return cloneIceServers(cachedIce.servers);
  if (cachedIce) cachedIce = undefined;
  if (pendingIce?.key === key) return cloneIceServers(await pendingIce.promise);
  const promise = requestMeteredIceServers(settings);
  pendingIce = { key, promise };
  try {
    const servers = await promise;
    if (pendingIce?.promise === promise) cachedIce = { key, expiresAt: Date.now() + METERED_CACHE_TTL_MS, servers };
    return cloneIceServers(servers);
  } finally {
    if (pendingIce?.promise === promise) pendingIce = undefined;
  }
}

export async function checkProctoringTurnReadiness(): Promise<void> {
  await fetchMeteredIceServers();
}

async function issueIceConfiguration(sessionId: string, deadline: string): Promise<ProctoringIceConfiguration> {
  if (!/^[a-fA-F0-9]{24}$/.test(sessionId)) throw new Error("Invalid session reference.");
  const expiry = Math.min(Date.now() + WEBRTC_LIMITS.TURN_TTL_SECONDS * 1000, Date.parse(deadline));
  if (!Number.isFinite(expiry) || expiry <= Date.now()) throw new Error("Monitoring session expired.");
  const iceServers = await fetchMeteredIceServers();
  if (expiry <= Date.now()) throw new Error("Monitoring session expired.");
  return { iceServers, iceTransportPolicy: "relay", bundlePolicy: "max-bundle", expiresAt: new Date(expiry).toISOString() };
}

export async function getAdminProctoringIceConfiguration(token: string, sessionId: string): Promise<ProctoringIceConfiguration> {
  const { authorizeProctoringViewer } = await import("@/services/proctoring.service");
  const session = await authorizeProctoringViewer(token, sessionId);
  const configuration = await issueIceConfiguration(session.id, session.expiresAt);
  await authorizeProctoringViewer(token, sessionId);
  return configuration;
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
  const configuration = await issueIceConfiguration(sessionId, current.expiresAt.toISOString());
  const valid = await Model.exists({ _id: sessionId, studentId: user.id, status: "active", cameraStatus: "granted", expiresAt: { $gt: new Date() }, viewerLeaseExpiresAt: { $gt: new Date() }, viewerAdminId: current.viewerAdminId });
  if (!valid) throw new Error("Active monitoring session required.");
  const activeAttempt = await Attempt.exists({ _id: current.attemptId, studentId: user.id, status: "in-progress", currentPhase: "mcq", finalDeadline: { $gt: new Date() } });
  if (!activeAttempt) throw new Error("Active assessment required.");
  return configuration;
}
