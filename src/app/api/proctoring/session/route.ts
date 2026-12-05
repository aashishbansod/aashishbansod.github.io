import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE_NAME, STUDENT_AUTH_COOKIE_NAME } from "@/lib/auth";
import { PROCTORING_LIMITS, PROCTORING_MEDIA_STATUSES, PROCTORING_CONNECTION_STATUSES } from "@/models/ProctoringSession";
import { ProctoringError, checkProctoringReadiness, startProctoringSession, heartbeatProctoringSession, endProctoringSession } from "@/services/proctoring.service";
import { getStudentProctoringIceConfiguration } from "@/lib/webrtc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const MAX_BODY_BYTES = 4096;
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  Vary: "Cookie, Origin, Sec-Fetch-Site",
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

function requireToken(request: NextRequest): string {
  const primary = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  const cookies = primary.length ? primary : request.cookies.getAll(AUTH_COOKIE_NAME);
  const token = cookies.length === 1 ? cookies[0].value : "";
  if (!token || token.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) fail("UNAUTHORIZED", 401, "Student authentication required.");
  return token;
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

function enumValue<T extends string>(value: unknown, allowed: readonly T[]): T {
  const match = allowed.find(item => item === value);
  if (match === undefined) fail("INVALID_MEDIA_STATE", 400, "Invalid monitoring state.");
  return match;
}

function requireTurnConfiguration() {
  const secret = process.env.PROCTORING_TURN_SECRET;
  const urls = [...new Set((process.env.PROCTORING_TURN_URLS ?? "").split(",").map(value => value.trim()).filter(Boolean))];
  if (!secret || Buffer.byteLength(secret, "utf8") < 32 || !urls.length || urls.length > 8 || urls.some(url => !/^turns?:[a-zA-Z0-9.-]+(?::[0-9]{1,5})?(?:\?transport=(?:udp|tcp))?$/.test(url))) {
    fail("TURN_UNAVAILABLE", 503, "Secure monitoring configuration is unavailable. Contact support before starting.");
  }
  for (const url of urls) {
    const match = /^(turns?):([a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?(?:\?transport=(udp|tcp))?$/.exec(url);
    if (!match || (match[3] && (Number(match[3]) < 1 || Number(match[3]) > 65535)) || (match[1] === "turns" && match[4] === "udp")) fail("TURN_UNAVAILABLE", 503, "Invalid secure relay configuration.");
  }
}

export async function POST(request: NextRequest) {
  try {
    requireOrigin(request);
    const token = requireToken(request);
    const payload = await readPayload(request);
    switch (payload.action) {
      case "preflight": {
        exactFields(payload, ["action", "consent", "consentVersion"]);
        if (payload.consent !== true || payload.consentVersion !== PROCTORING_LIMITS.CONSENT_VERSION) fail("CONSENT_REQUIRED", 400, "Current monitoring consent is required.");
        requireTurnConfiguration();
        return reply({ success: true, data: await checkProctoringReadiness(token, { consent: true, consentVersion: PROCTORING_LIMITS.CONSENT_VERSION }) });
      }
      case "start": {
        exactFields(payload, ["action", "attemptId", "consent", "consentVersion"]);
        if (payload.consent !== true || payload.consentVersion !== PROCTORING_LIMITS.CONSENT_VERSION) fail("CONSENT_REQUIRED", 400, "Current monitoring consent is required.");
        requireTurnConfiguration();
        const session = await startProctoringSession(token, { attemptId: reference(payload.attemptId), consent: true, consentVersion: PROCTORING_LIMITS.CONSENT_VERSION });
        return reply({ success: true, data: { session } });
      }
      case "heartbeat": {
        exactFields(payload, ["action", "sessionId", "cameraStatus", "connectionStatus"]);
        const session = await heartbeatProctoringSession(token, reference(payload.sessionId), {
          cameraStatus: enumValue(payload.cameraStatus, PROCTORING_MEDIA_STATUSES),
          connectionStatus: enumValue(payload.connectionStatus, PROCTORING_CONNECTION_STATUSES),
        });
        return reply({ success: true, data: { session } });
      }
      case "end": {
        exactFields(payload, ["action", "sessionId"]);
        const session = await endProctoringSession(token, reference(payload.sessionId));
        return reply({ success: true, data: { session } });
      }
      case "ice": {
        exactFields(payload, ["action", "sessionId"]);
        const sessionId = reference(payload.sessionId);
        requireTurnConfiguration();
        try {
          const iceConfiguration = await getStudentProctoringIceConfiguration(token, sessionId);
          return reply({ success: true, data: { iceConfiguration } });
        } catch (error) {
          if (error instanceof ProctoringError) throw error;
          fail("ICE_UNAVAILABLE", 409, "Secure camera connection unavailable. Check your monitoring session and try again.");
        }
      }
      default:
        fail("INVALID_ACTION", 400, "Unsupported monitoring action.");
    }
  } catch (error) {
    if (error instanceof ProctoringError) return reply({ success: false, code: error.code, message: error.message }, error.status);
    return reply({ success: false, code: "MONITORING_UNAVAILABLE", message: "Monitoring service temporarily unavailable." }, 503);
  }
}
