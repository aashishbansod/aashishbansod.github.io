import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { AUTH_COOKIE_NAME, ADMIN_AUTH_COOKIE_NAME, STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { getProctoringSessionModel, hasProctoringViewerLease } from "@/models/ProctoringSession";
import { getAssessmentAttemptModel } from "@/models/AssessmentAttempt";
import StudentModel, { canStudentAccessInitialPortal } from "@/models/Student";
import { ProctoringError, authorizeProctoringViewer } from "@/services/proctoring.service";
import { WEBRTC_LIMITS, parseProctoringSignal, type SignalRole, type ProctoringSignal } from "@/lib/webrtc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const MAX_BODY_BYTES = WEBRTC_LIMITS.MAX_SIGNAL_BYTES;
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  Vary: "Cookie, Origin, Sec-Fetch-Site",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
};

type Payload = Record<string, unknown>;

function fail(code: string, status: number, message: string): never {
  throw new ProctoringError(code, status, message);
}

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: HEADERS });
}

function requireOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const allowed = new Set(["https://cncareers.me", "https://www.cncareers.me"]);
  try {
    for (const value of [process.env.PROCTORING_APP_ORIGIN, process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
      if (!value) continue;
      const url = new URL(value);
      if (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.protocol === "http:")) throw new Error("Invalid origin configuration");
      allowed.add(url.origin);
    }
    if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) allowed.add(request.nextUrl.origin);
  } catch {
    fail("CONFIGURATION_ERROR", 503, "Monitoring configuration unavailable.");
  }
  if (!origin || !allowed.has(origin) || (site && site !== "same-origin") || (!site && origin !== request.nextUrl.origin)) {
    fail("INVALID_ORIGIN", 403, "Request origin rejected.");
  }
}

async function readPayload(request: NextRequest): Promise<Payload> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    fail("UNSUPPORTED_MEDIA_TYPE", 415, "JSON request required.");
  }
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) {
    fail("PAYLOAD_TOO_LARGE", 413, "Request exceeds the permitted size.");
  }
  const reader = request.body?.getReader();
  if (!reader) fail("INVALID_BODY", 400, "Request body required.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        fail("PAYLOAD_TOO_LARGE", 413, "Request exceeds the permitted size.");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("INVALID_BODY", 400, "Invalid request body.");
    return value as Payload;
  } catch (error) {
    if (error instanceof ProctoringError) throw error;
    fail("INVALID_BODY", 400, "Invalid JSON request.");
  } finally {
    reader.releaseLock();
  }
}

function exactFields(payload: Payload, fields: readonly string[]) {
  if (Object.keys(payload).some(key => !fields.includes(key))) fail("INVALID_FIELDS", 400, "Unexpected request fields.");
}

function reference(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) fail("INVALID_ID", 400, "Invalid session or assessment reference.");
  return value.toLowerCase();
}

type Entry = { id: string; sender: SignalRole; signal: ProctoringSignal; createdAt: Date };
type Mailbox = { _id: string; viewerId: string; generation: string; expiresAt: Date; entries: Entry[]; updatedAt: Date };
const MAX_ENTRIES = 64;
const indexPromises = new WeakMap<object, Promise<string>>();

async function authorize(request: NextRequest, role: SignalRole, sessionId: string) {
  const name = role === "admin" ? ADMIN_AUTH_COOKIE_NAME : STUDENT_AUTH_COOKIE_NAME;
  const primary = request.cookies.getAll(name);
  const cookies = primary.length ? primary : request.cookies.getAll(AUTH_COOKIE_NAME);
  if (cookies.length !== 1) fail("UNAUTHORIZED", 401, "Authentication required.");
  const token = cookies[0].value;
  if (!token || token.length > 8192) fail("UNAUTHORIZED", 401, "Authentication required.");
  const Model = await getProctoringSessionModel();
  const user = await verifyAuthToken(token);
  if (!user || user.sessionType !== role) fail("UNAUTHORIZED", 401, "Invalid session.");
  if (role === "admin") await authorizeProctoringViewer(token, sessionId);
  else {
    if (user.role !== "student") fail("FORBIDDEN", 403, "Student access required.");
    const student = await StudentModel.findById(reference(user.id)).lean().exec();
    if (!student || student.isActive !== true || !canStudentAccessInitialPortal(student) || (student.email.toLowerCase() !== user.identifier.toLowerCase() && student.studentId?.toLowerCase() !== user.identifier.toLowerCase())) fail("FORBIDDEN", 403, "Student access unavailable.");
  }
  const session = await Model.findOne({ _id: sessionId, ...(role === "student" ? { studentId: reference(user.id) } : { viewerAdminId: reference(user.id) }), status: "active", cameraStatus: "granted" }).exec();
  if (!session || !session.viewerAdminId || !hasProctoringViewerLease(session, session.viewerAdminId)) fail("VIEWER_UNAVAILABLE", 409, "Active viewer lease required.");
  const Attempt = await getAssessmentAttemptModel();
  if (!await Attempt.exists({ _id: session.attemptId, studentId: session.studentId, status: "in-progress", currentPhase: "mcq", finalDeadline: { $gt: new Date() } })) fail("ASSESSMENT_INACTIVE", 409, "Assessment is not active.");
  const collection = Model.db.collection<Mailbox>("proctoringsignalmailboxes");
  let index = indexPromises.get(Model.db);
  if (!index) {
    index = collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "signal_mailbox_ttl" });
    indexPromises.set(Model.db, index);
  }
  try { await index; } catch (error) { indexPromises.delete(Model.db); throw error; }
  return { collection, viewerId: String(session.viewerAdminId), deadline: session.expiresAt.getTime() };
}

export async function POST(request: NextRequest) {
  try {
    requireOrigin(request);
    const payload = await readPayload(request);
    const role = payload.role;
    if (role !== "student" && role !== "admin") fail("INVALID_ROLE", 400, "Invalid participant role.");
    if (payload.action !== "begin" && payload.action !== "poll" && payload.action !== "send") fail("INVALID_ACTION", 400, "Unsupported signaling action.");
    exactFields(payload, payload.action === "send" ? ["action", "role", "sessionId", "generation", "signal"] : ["action", "role", "sessionId"]);
    const sessionId = reference(payload.sessionId);
    const { collection, viewerId, deadline } = await authorize(request, role, sessionId);
    const now = new Date();
    const expiresAt = new Date(Math.min(deadline, now.getTime() + WEBRTC_LIMITS.SIGNAL_TTL_SECONDS * 1000));
    if (expiresAt <= now) fail("SESSION_EXPIRED", 409, "Session expired.");
    if (payload.action === "begin") {
      exactFields(payload, ["action", "role", "sessionId"]);
      if (role !== "admin") fail("FORBIDDEN", 403, "Viewer must initiate negotiation.");
      const generation = randomUUID();
      try {
        await collection.updateOne({ _id: sessionId, $or: [{ expiresAt: { $lte: now } }, { viewerId: { $ne: viewerId } }] }, { $set: { viewerId, generation, expiresAt, entries: [], updatedAt: now } }, { upsert: true });
      } catch (error) {
        if ((error as { code?: number })?.code === 11000) fail("NEGOTIATION_EXISTS", 409, "An active negotiation already exists. Poll for its generation.");
        throw error;
      }
      return reply({ success: true, data: { generation, expiresAt: expiresAt.toISOString() } });
    }
    const filter = { _id: sessionId, viewerId, expiresAt: { $gt: now } };
    if (payload.action === "poll") {
      exactFields(payload, ["action", "role", "sessionId"]);
      const box = await collection.findOne(filter);
      return reply({ success: true, data: { generation: box?.generation ?? null, expiresAt: box?.expiresAt.toISOString() ?? null, signals: box?.entries.filter(entry => entry.sender !== role) ?? [] } });
    }
    if (payload.action !== "send") fail("INVALID_ACTION", 400, "Unsupported signaling action.");
    exactFields(payload, ["action", "role", "sessionId", "generation", "signal"]);
    const generation = payload.generation;
    if (typeof generation !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(generation)) fail("INVALID_GENERATION", 400, "Invalid negotiation reference.");
    let signal: ProctoringSignal;
    try { signal = parseProctoringSignal(payload.signal, role); } catch { fail("INVALID_SIGNAL", 400, "Invalid WebRTC signal."); }
    const entry: Entry = { id: randomUUID(), sender: role, signal, createdAt: now };
    const box = await collection.findOne({ ...filter, generation });
    if (!box) fail("NEGOTIATION_EXPIRED", 409, "Negotiation expired. Start again.");
    const duplicate = box.entries.find(item => item.sender === role && JSON.stringify(item.signal) === JSON.stringify(signal));
    if (duplicate) return reply({ success: true, data: { id: duplicate.id, generation } });
    if (box.entries.length >= MAX_ENTRIES) fail("SIGNAL_LIMIT", 429, "Negotiation capacity reached.");
    const offer = box.entries.some(item => item.signal.type === "offer");
    const answer = box.entries.some(item => item.signal.type === "answer");
    if ((signal.type === "offer" && offer) || (signal.type === "answer" && (!offer || answer)) || (signal.type === "candidate" && !(role === "student" ? offer : answer))) fail("SIGNAL_ORDER", 409, "Unexpected negotiation sequence.");
    const result = await collection.updateOne({ ...filter, expiresAt: { $gt: new Date() }, generation, entries: { $size: box.entries.length } }, { $push: { entries: entry }, $set: { updatedAt: now } });
    if (result.modifiedCount !== 1) fail("SIGNAL_CONFLICT", 409, "Negotiation changed. Poll and retry.");
    return reply({ success: true, data: { id: entry.id, generation } });
  } catch (error) {
    if (error instanceof ProctoringError) return reply({ success: false, code: error.code, message: error.message }, error.status);
    console.error("[ProctoringSignal] Request failed", { name: error instanceof Error ? error.name : "UnknownError", code: (error as { code?: unknown })?.code });
    return reply({ success: false, code: "SIGNAL_UNAVAILABLE", message: "Signaling temporarily unavailable." }, 503);
  }
}
