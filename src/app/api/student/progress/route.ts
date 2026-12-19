import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, getVerifiedStudentDashboardFromToken, verifyAccessToken } from "@/lib/auth";
import { getVerifiedStudentProgress, StudentProgressServiceError, type VerifiedStudentProgress } from "@/services/student-progress.service";
import { requireStudentOperationsTrainingAccess, StudentOperationsServiceError } from "@/services/student-operations.service";
import { getStudentTaskPlan, StudentTaskModelError } from "@/models/StudentTask";
import { StudentSubmissionModelError } from "@/models/StudentSubmission";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

class RouteError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode: number) {
    super(message);
    this.name = "RouteError";
  }
}

function headers(requestId: string): Record<string, string> {
  return {
    "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Request-Id": requestId,
    Allow: "GET, HEAD, OPTIONS",
  };
}

function failure(requestId: string, code: string, message: string, status: number) {
  return NextResponse.json({ success: false, code, message, error: { code, message }, requestId }, {
    status,
    headers: { ...headers(requestId), ...(status === 503 ? { "Retry-After": "5" } : {}) },
  });
}

function validateRequest(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if ((site !== null && site !== "same-origin" && site !== "none") || (origin !== null && origin !== request.nextUrl.origin)) {
    throw new RouteError("INVALID_ORIGIN", "Request origin rejected.", 403);
  }
  if (request.nextUrl.search) throw new RouteError("INVALID_QUERY", "Query parameters are not supported.", 400);
  const length = request.headers.get("content-length");
  if ((length !== null && length !== "0") || request.headers.has("transfer-encoding")) {
    throw new RouteError("UNEXPECTED_BODY", "Request bodies are not supported.", 400);
  }
}

async function authenticate(request: NextRequest) {
  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value || cookies[0].value.length > 8192) {
    throw new RouteError("UNAUTHORIZED", "Student dashboard login required.", 401);
  }
  const raw = cookies[0].value;
  const token = verifyAccessToken(raw);
  if (!token || token.role !== "student" || token.sessionType !== "student-dashboard" || !/^[a-f0-9]{24}$/i.test(token.sub) || !/^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(token.identifier) || typeof token.sessionVersion !== "number" || !Number.isSafeInteger(token.sessionVersion) || token.sessionVersion < 0 || !Number.isSafeInteger(token.iat) || !Number.isSafeInteger(token.exp) || token.iat * 1000 > Date.now() || token.exp * 1000 <= Date.now() || !token.jti) {
    throw new RouteError("INVALID_SESSION", "Invalid or expired dashboard session.", 401);
  }
  const user = await getVerifiedStudentDashboardFromToken(raw);
  if (!user || user.role !== "student" || user.sessionType !== "student-dashboard" || user.id !== token.sub || user.identifier !== token.identifier || user.sessionVersion !== token.sessionVersion || user.sessionId !== token.jti) {
    throw new RouteError("INVALID_SESSION", "Invalid or expired dashboard session.", 401);
  }
  const access = await requireStudentOperationsTrainingAccess({ mainStudentId: token.sub, sessionVersion: token.sessionVersion, issuedAt: new Date(token.iat * 1000) }, "certificates");
  const plan = getStudentTaskPlan(access.plan.code);
  if (!plan || String(access.mainStudentId).toLowerCase() !== token.sub.toLowerCase() || access.plan.durationDays !== plan.durationDays || access.plan.amount !== plan.amount || !(access.internshipStartedAt instanceof Date) || !(access.internshipEndsAt instanceof Date) || access.internshipEndsAt.getTime() - access.internshipStartedAt.getTime() !== plan.durationDays * 86400000 || access.internshipStartedAt.getTime() > Date.now() || access.internshipEndsAt.getTime() <= Date.now()) {
    throw new RouteError("ENROLLMENT_MISMATCH", "Enrollment requires verification.", 409);
  }
  return { id: token.sub.toLowerCase(), identifier: token.identifier, sessionVersion: token.sessionVersion, sessionId: token.jti, planCode: plan.code, durationDays: plan.durationDays, start: access.internshipStartedAt.getTime(), end: access.internshipEndsAt.getTime() };
}

type Session = Awaited<ReturnType<typeof authenticate>>;

function validateProgress(data: VerifiedStudentProgress, session: Session) {
  if (data.studentId !== session.id || data.internId !== session.identifier || data.planCode !== session.planCode || data.durationDays !== session.durationDays || data.internshipStartedAt.getTime() !== session.start || data.internshipEndsAt.getTime() !== session.end || !Number.isFinite(data.overallProgressPercentage) || data.overallProgressPercentage < 0 || data.overallProgressPercentage > 100 || data.readOnly !== true || data.automaticCertificateApproval !== false || data.automaticInternshipCompletion !== false || data.automaticProgressSynchronization !== false || (data.completionEligible && (!data.progressVerified || !data.durationCompleted || data.overallProgressPercentage !== 100)) || (data.certificateEligible && !data.completionEligible)) {
    throw new RouteError("PROGRESS_EVIDENCE_MISMATCH", "Progress evidence requires reconciliation.", 409);
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateRequest(request);
    const session = await authenticate(request);
    const data = await getVerifiedStudentProgress(session.id);
    validateProgress(data, session);
    const current = await authenticate(request);
    if (JSON.stringify(current) !== JSON.stringify(session)) {
      throw new RouteError("AUTHORIZATION_CHANGED", "Enrollment or session changed. Sign in again.", 403);
    }
    return NextResponse.json({ success: true, data, requestId, generatedAt: new Date().toISOString() }, { status: 200, headers: headers(requestId) });
  } catch (error) {
    if (error instanceof RouteError || error instanceof StudentProgressServiceError || error instanceof StudentOperationsServiceError || error instanceof StudentTaskModelError || error instanceof StudentSubmissionModelError) {
      const status = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 503;
      return failure(requestId, status >= 500 ? "PROGRESS_UNAVAILABLE" : error.code, status >= 500 ? "Progress service temporarily unavailable." : error.message, status);
    }
    console.error("[student/progress]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return failure(requestId, "PROGRESS_UNAVAILABLE", "Progress service temporarily unavailable.", 503);
  }
}

export async function HEAD(request: NextRequest): Promise<NextResponse> {
  const response = await GET(request);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}

export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateRequest(request);
    return new NextResponse(null, { status: 204, headers: headers(requestId) });
  } catch (error) {
    if (error instanceof RouteError) return failure(requestId, error.code, error.message, error.statusCode);
    return failure(requestId, "INVALID_REQUEST", "Request rejected.", 400);
  }
}

function methodNotAllowed(): NextResponse {
  return failure(randomUUID(), "METHOD_NOT_ALLOWED", "Progress is read-only.", 405);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
