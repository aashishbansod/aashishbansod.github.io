import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import StudentModel from "@/models/Student";
import { startWeeklyAssessment, WeeklyAssessmentServiceError } from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4096;
const OBJECT_ID = /^[a-f0-9]{24}$/i;

class RequestError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number) {
    super(message);
  }
}

function headers(requestId: string) {
  return {
    "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    "Pragma": "no-cache",
    "Vary": "Cookie, Origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Request-Id": requestId,
    "Allow": "POST, OPTIONS"
  };
}

function fail(code: string, message: string, status: number): never {
  throw new RequestError(code, message, status);
}

function verifyOrigin(request: NextRequest) {
  const allowed = new Set<string>();
  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:")) allowed.add(url.origin);
    } catch { continue; }
  }
  if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) allowed.add(request.nextUrl.origin);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || !allowed.has(origin) || (site !== null && site !== "same-origin")) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
}

async function readAssessmentId(request: NextRequest): Promise<string> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") fail("UNSUPPORTED_CONTENT_TYPE", "Content-Type must be application/json.", 415);
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length)) fail("INVALID_CONTENT_LENGTH", "Invalid content length.", 400);
    if (Number(length) > MAX_BODY_BYTES) fail("REQUEST_TOO_LARGE", "Request body is too large.", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) return fail("INVALID_BODY", "Request body is required.", 400);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        fail("REQUEST_TOO_LARGE", "Request body is too large.", 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch (error) {
    if (error instanceof RequestError) throw error;
    return fail("INVALID_BODY", "Request body could not be read.", 400);
  } finally { reader.releaseLock(); }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return fail("INVALID_JSON", "Invalid JSON body.", 400); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("INVALID_BODY", "Expected a JSON object.", 400);
  const body = parsed as Record<string, unknown>;
  if (Object.keys(body).some(key => key !== "assessmentId" && key !== "scope")) fail("INVALID_FIELDS", "Unsupported request fields.", 400);
  if (body.scope !== undefined && body.scope !== "weekly") fail("INVALID_SCOPE", "This endpoint is for weekly assessments only.", 400);
  if (typeof body.assessmentId !== "string" || !OBJECT_ID.test(body.assessmentId)) return fail("INVALID_ASSESSMENT_ID", "A valid assessment ID is required.", 400);
  return body.assessmentId.toLowerCase();
}

async function authenticate(request: NextRequest): Promise<string> {
  const cookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value) return fail("UNAUTHORIZED", "Student login required.", 401);
  const user = await verifyAuthToken(cookies[0].value);
  if (!user || user.role !== "student" || user.sessionType !== "student" || typeof user.id !== "string" || !OBJECT_ID.test(user.id)) return fail("INVALID_SESSION", "Invalid student session.", 401);
  await connectDB();
  const student = await StudentModel.findById(user.id).select("studentId isActive accountLocked lockedUntil dashboardLoginEnabled dashboardStatus applicationStatus adminApprovalStatus journeyExpired journeyExpiresAt credentialsExpiresAt internshipStatus studentOpsApprovalStatus").lean().exec() as unknown as Record<string, unknown> | null;
  if (!student) return fail("INVALID_SESSION", "Invalid student session.", 401);
  if (student.isActive !== true || student.accountLocked === true || student.dashboardLoginEnabled !== true || student.dashboardStatus !== "active" || student.applicationStatus !== "approved" || student.adminApprovalStatus !== "approved" || student.studentOpsApprovalStatus !== "approved" || student.internshipStatus !== "active" || student.journeyExpired === true) fail("ACCESS_DENIED", "Active approved internship access required.", 403);
  for (const value of [student.journeyExpiresAt, student.credentialsExpiresAt]) {
    if (value == null) continue;
    const expiry = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
    if (!Number.isFinite(expiry) || expiry <= Date.now()) fail("ACCESS_EXPIRED", "Student access has expired.", 403);
  }
  if (typeof student.studentId !== "string" || !/^[A-Za-z0-9_.:-]{1,150}$/.test(student.studentId)) return fail("INVALID_STUDENT", "Student identity is unavailable.", 403);
  return student.studentId;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    verifyOrigin(request);
    const assessmentId = await readAssessmentId(request);
    const studentId = await authenticate(request);
    const attempt = await startWeeklyAssessment(studentId, assessmentId);
    return NextResponse.json({ success: true, message: attempt.status === "in-progress" ? "Weekly assessment attempt ready." : "Existing assessment result loaded.", data: { scope: "weekly", attempt, serverTime: new Date().toISOString() }, requestId }, { status: 200, headers: headers(requestId) });
  } catch (error) {
    if (error instanceof RequestError || error instanceof WeeklyAssessmentServiceError) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      const message = status >= 500 ? "Assessment service temporarily unavailable." : error.message;
      return NextResponse.json({ success: false, code: error.code, message, error: { code: error.code, message }, requestId }, { status, headers: headers(requestId) });
    }
    console.error("[WEEKLY_ASSESSMENT_START]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ success: false, code: "ASSESSMENT_SERVICE_ERROR", message: "Assessment service temporarily unavailable.", requestId }, { status: 500, headers: headers(requestId) });
  }
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers(randomUUID()) });
}
