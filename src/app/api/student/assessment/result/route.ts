import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import StudentModel from "@/models/Student";
import { getWeeklyAssessmentAttempt, WeeklyAssessmentServiceError } from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ATTEMPT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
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
    "Allow": "GET, OPTIONS"
  };
}

function fail(code: string, message: string, status: number): never {
  throw new RequestError(code, message, status);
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

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") fail("INVALID_ORIGIN", "Request origin rejected.", 403);
    const params = request.nextUrl.searchParams;
    if (Array.from(params.keys()).some(key => !["attemptId", "scope"].includes(key))) fail("INVALID_QUERY", "Unsupported query parameters.", 400);
    const ids = params.getAll("attemptId");
    const scopes = params.getAll("scope");
    if (scopes.length > 1 || (scopes.length === 1 && scopes[0] !== "weekly")) fail("INVALID_SCOPE", "This endpoint is for weekly assessments only.", 400);
    if (ids.length !== 1 || !ATTEMPT_ID.test(ids[0])) fail("INVALID_ATTEMPT_ID", "A valid attempt ID is required.", 400);
    const studentId = await authenticate(request);
    const attempt = await getWeeklyAssessmentAttempt(studentId, ids[0].toLowerCase());
    const finalized = attempt.status === "submitted" || attempt.status === "expired";
    if (!finalized && attempt.status !== "in-progress") fail("RESULT_UNAVAILABLE", "Assessment result is unavailable.", 409);
    const result = finalized ? {
      attemptId: attempt.attemptId,
      assessmentId: attempt.assessmentId,
      status: attempt.status,
      obtainedMarks: attempt.obtainedMarks,
      totalMarks: attempt.totalMarks,
      passingMarks: attempt.passingMarks,
      percentage: attempt.percentage,
      passed: attempt.passed
    } : null;
    return NextResponse.json({ success: true, message: finalized ? "Assessment result loaded." : "Assessment is still in progress.", data: { scope: "weekly", finalized, attempt: { attemptId: attempt.attemptId, assessmentId: attempt.assessmentId, status: attempt.status, startedAt: attempt.startedAt, expiresAt: attempt.expiresAt, remainingSeconds: attempt.remainingSeconds }, result, serverTime: new Date().toISOString() }, requestId }, { status: 200, headers: headers(requestId) });
  } catch (error) {
    if (error instanceof RequestError || error instanceof WeeklyAssessmentServiceError) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      const message = status >= 500 ? "Assessment service temporarily unavailable." : error.message;
      return NextResponse.json({ success: false, code: error.code, message, error: { code: error.code, message }, requestId }, { status, headers: headers(requestId) });
    }
    console.error("[WEEKLY_ASSESSMENT_RESULT]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ success: false, code: "ASSESSMENT_SERVICE_ERROR", message: "Assessment service temporarily unavailable.", requestId }, { status: 500, headers: headers(requestId) });
  }
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers(randomUUID()) });
}
