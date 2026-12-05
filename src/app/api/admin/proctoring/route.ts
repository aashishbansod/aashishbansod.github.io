import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE_NAME, ADMIN_AUTH_COOKIE_NAME } from "@/lib/auth";
import { ProctoringError, listProctoringSessions, claimProctoringViewer, releaseProctoringViewer, authorizeProctoringViewer, revokeProctoringSession } from "@/services/proctoring.service";
import { getAdminProctoringIceConfiguration } from "@/lib/webrtc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const MAX_BODY_BYTES = 4096;
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  Vary: "Cookie, Origin",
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
  const configured = process.env.PROCTORING_APP_ORIGIN;
  let expected: string;
  try {
    expected = configured ? new URL(configured).origin : request.nextUrl.origin;
  } catch {
    fail("CONFIGURATION_ERROR", 503, "Monitoring configuration unavailable.");
  }
  if (!origin || origin !== expected || (site && site !== "same-origin")) {
    fail("INVALID_ORIGIN", 403, "Request origin rejected.");
  }
}

function requireToken(request: NextRequest): string {
  const token = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value ?? request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!token || token.length > 8192) fail("UNAUTHORIZED", 401, "Main Admin authentication required.");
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

function errorReply(error: unknown) {
  if (error instanceof ProctoringError) return reply({ success: false, code: error.code, message: error.message }, error.status);
  return reply({ success: false, code: "MONITORING_UNAVAILABLE", message: "Monitoring service temporarily unavailable." }, 503);
}

export async function GET(request: NextRequest) {
  try {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") fail("INVALID_ORIGIN", 403, "Request origin rejected.");
    if (request.headers.has("origin")) requireOrigin(request);
    const token = requireToken(request);
    const params = request.nextUrl.searchParams;
    if (Array.from(params.keys()).some(key => key !== "limit") || params.getAll("limit").length > 1) fail("INVALID_QUERY", 400, "Invalid monitoring query.");
    const raw = params.get("limit") ?? "50";
    if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > 100) fail("INVALID_LIMIT", 400, "Limit must be between 1 and 100.");
    const limit = Number(raw);
    const sessions = await listProctoringSessions(token, limit);
    return reply({ success: true, data: { sessions, limit, returned: sessions.length, possiblyTruncated: sessions.length === limit, generatedAt: new Date().toISOString() } });
  } catch (error) {
    return errorReply(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireOrigin(request);
    const token = requireToken(request);
    const payload = await readPayload(request);
    exactFields(payload, ["action", "sessionId"]);
    const sessionId = reference(payload.sessionId);
    switch (payload.action) {
      case "claim":
      case "renew": {
        if (payload.action === "renew") await authorizeProctoringViewer(token, sessionId);
        const session = await claimProctoringViewer(token, sessionId);
        return reply({ success: true, data: { session, viewerLeaseSeconds: 30, recommendedRenewalSeconds: 10 } });
      }
      case "status": {
        const session = await authorizeProctoringViewer(token, sessionId);
        return reply({ success: true, data: { session } });
      }
      case "release": {
        const session = await releaseProctoringViewer(token, sessionId);
        return reply({ success: true, data: { session } });
      }
      case "revoke": {
        const session = await revokeProctoringSession(token, sessionId);
        return reply({ success: true, data: { session } });
      }
      case "ice": {
        try {
          const iceConfiguration = await getAdminProctoringIceConfiguration(token, sessionId);
          return reply({ success: true, data: { iceConfiguration } });
        } catch (error) {
          if (error instanceof ProctoringError) throw error;
          fail("ICE_UNAVAILABLE", 503, "Secure camera connection unavailable.");
        }
      }
      default:
        fail("INVALID_ACTION", 400, "Unsupported monitoring action.");
    }
  } catch (error) {
    return errorReply(error);
  }
}
