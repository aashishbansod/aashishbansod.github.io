import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireStudentAdminPermissions, StudentAdminAuthError } from "@/lib/student-admin-auth";
import { getWeeklyAssessmentModel } from "@/models/WeeklyAssessment";
import { listWeeklyAssessmentResults, WeeklyAssessmentServiceError } from "@/services/weekly-assessment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const permissions = ["internships", "manageInternshipAssessments"] as const;
const objectId = /^[a-f0-9]{24}$/i;

class RequestError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) {
    super(message);
  }
}

function headers(requestId: string) {
  return {
    "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    Pragma: "no-cache",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Request-Id": requestId,
    Allow: "GET, HEAD, OPTIONS"
  };
}

function failure(requestId: string, status: number, code: string, message: string) {
  return NextResponse.json({ success: false, code, message, error: { code, message }, requestId }, { status, headers: headers(requestId) });
}

function integer(value: string | null, fallback: number, max: number): number {
  if (value === null) return fallback;
  if (!/^[1-9][0-9]{0,5}$/.test(value)) throw new RequestError("INVALID_PAGINATION", "Invalid pagination.");
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > max) throw new RequestError("INVALID_PAGINATION", "Pagination exceeds the permitted range.");
  return number;
}

function parse(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw new RequestError("INVALID_ORIGIN", "Request origin rejected.", 403);
  const params = request.nextUrl.searchParams;
  const allowed = new Set(["assessmentId", "page", "limit"]);
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) throw new RequestError("INVALID_QUERY", "Unsupported or duplicate query parameter.");
  }
  const assessmentId = params.get("assessmentId");
  if (!assessmentId || !objectId.test(assessmentId)) throw new RequestError("INVALID_ASSESSMENT_ID", "A valid assessment ID is required.");
  return { assessmentId: assessmentId.toLowerCase(), page: integer(params.get("page"), 1, 1000), limit: integer(params.get("limit"), 25, 100) };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    const viewer = await requireStudentAdminPermissions(request, permissions);
    const { assessmentId, page, limit } = parse(request);
    const model = await getWeeklyAssessmentModel();
    const assessment = await model.findById(assessmentId).select("assessmentCode title domain domainKey weekNumber eligiblePlanCodes status").lean().exec();
    if (!assessment) throw new RequestError("ASSESSMENT_NOT_FOUND", "Weekly assessment not found.", 404);
    const result = await listWeeklyAssessmentResults(request, assessmentId, page, limit);
    const current = await requireStudentAdminPermissions(request, permissions);
    if (current.id !== viewer.id || current.sessionId !== viewer.sessionId || current.permissionsVersion !== viewer.permissionsVersion || current.sessionVersion !== viewer.sessionVersion) throw new RequestError("AUTHORIZATION_CHANGED", "Authorization changed. Refresh and try again.", 403);
    const records = result.records.map(row => ({
      attemptId: row.attemptId,
      studentId: String(row.studentId),
      assessmentId,
      status: row.status,
      obtainedMarks: row.obtainedMarks,
      totalMarks: row.totalMarks,
      passingMarks: row.passingMarks,
      percentage: row.percentage,
      passed: row.passed,
      submittedAt: row.submittedAt,
      evaluatedAt: row.evaluatedAt,
      tabSwitches: row.tabSwitches,
      fullscreenExits: row.fullscreenExits
    }));
    const pagination = { page, limit, total: result.total, totalPages: result.totalPages, hasNextPage: page < result.totalPages, hasPreviousPage: page > 1 };
    return NextResponse.json({ success: true, message: "Weekly assessment results loaded.", data: { scope: "weekly", assessment: { id: assessmentId, assessmentCode: assessment.assessmentCode, title: assessment.title, domain: assessment.domain, domainKey: assessment.domainKey, weekNumber: assessment.weekNumber, eligiblePlanCodes: assessment.eligiblePlanCodes, status: assessment.status }, records, results: records, ...pagination, pagination, readOnly: true, permissions: { viewResults: true, modifyResults: false }, generatedAt: new Date().toISOString() }, requestId }, { status: 200, headers: headers(requestId) });
  } catch (error) {
    if (error instanceof StudentAdminAuthError || error instanceof RequestError || error instanceof WeeklyAssessmentServiceError) {
      const raw = error instanceof StudentAdminAuthError ? error.statusCode : error.status;
      const status = Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : 500;
      return failure(requestId, status, status >= 500 ? "SERVICE_UNAVAILABLE" : error.code, status >= 500 ? "Assessment results temporarily unavailable." : error.message);
    }
    console.error("[STUDENT_ADMIN_WEEKLY_RESULTS]", { requestId, name: error instanceof Error ? error.name : "UnknownError" });
    return failure(requestId, 500, "RESULTS_SERVICE_ERROR", "Assessment results temporarily unavailable.");
  }
}

export async function HEAD(request: NextRequest): Promise<NextResponse> {
  const response = await GET(request);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: headers(randomUUID()) });
}

function methodNotAllowed(): NextResponse {
  return failure(randomUUID(), 405, "METHOD_NOT_ALLOWED", "Assessment results are read-only.");
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
