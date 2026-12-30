import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { StudentProjectError } from "@/models/StudentProject";
import { StudentOperationsServiceError } from "@/services/student-operations.service";
import { StudentTaskModelError, getStudentTaskPlan } from "@/models/StudentTask";

import { listStudentProjects, getStudentProject, submitProject, listMyProjectSubmissions } from "@/services/project.service";
import { projectMalwareScannerConfigured } from "@/services/project-malware-scanner";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;
const MAX_BODY_BYTES = 131072;
type JsonRecord = Record<string, unknown>;
class RouteError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "RouteError";
  }
}
function fail(
  code: string,
  message: string,
  statusCode = 400,
): never {
  throw new RouteError(code, message, statusCode);
}
function headers(requestId: string): Record<string, string> {
  return {
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "X-Frame-Options": "DENY",
    Allow: "GET, POST, OPTIONS",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Request-Id": requestId,
  };
}
function success(
  requestId: string,
  data: unknown,
  status = 200,
) {
  return NextResponse.json(
    {
      success: true,
      data,
      requestId,
      generatedAt: new Date().toISOString(),
    },
    {
      status,
      headers: headers(requestId),
    },
  );
}
function failure(
  requestId: string,
  code: string,
  message: string,
  status: number,
) {
  return NextResponse.json(
    {
      success: false,
      code,
      message,
      requestId,
    },
    {
      status,
      headers: {
        ...headers(requestId),
        ...(status === 503
          ? { "Retry-After": "5" }
          : {}),
      },
    },
  );
}
function record(value: unknown): JsonRecord {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    fail(
      "INVALID_OBJECT",
      "A valid JSON object is required.",
    );
  }
  return value as JsonRecord;
}
function allowedFields(
  value: JsonRecord,
  fields: readonly string[],
) {
  const allowed = new Set(fields);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      fail(
        "UNSUPPORTED_FIELD",
        "Unsupported request field.",
      );
    }
  }
}
function stringValue(
  value: unknown,
  field: string,
  max: number,
  min = 1,
): string {
  if (typeof value !== "string") {
    fail(
      "INVALID_STRING",
      `${field} must be a string.`,
    );
  }
  const result = value.trim();
  if (
    value.length > max ||
    result.length < min ||
    result.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
      result,
    )
  ) {
    fail(
      "INVALID_FIELD_LENGTH",
      `${field} contains invalid content or length.`,
    );
  }
  return result;
}
function integer(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    fail(
      "INVALID_INTEGER",
      `${field} must be an integer between ${min} and ${max}.`,
    );
  }
  return value;
}
function queryInteger(
  params: URLSearchParams,
  field: string,
  fallback: number,
  maximum: number,
) {
  const raw = params.get(field);
  if (raw === null) {
    return fallback;
  }
  if (!/^[1-9]\d*$/.test(raw)) {
    fail(
      "INVALID_QUERY",
      `Invalid ${field}.`,
    );
  }
  return integer(
    Number(raw),
    field,
    1,
    maximum,
  );
}
async function readBody(
  request: NextRequest,
): Promise<JsonRecord> {
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.trim().toLowerCase() !== "identity") fail("UNSUPPORTED_ENCODING", "Compressed requests are not supported.", 415);
  const contentType =
    request.headers.get("content-type") ?? "";
  if (
    contentType.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    fail(
      "UNSUPPORTED_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415,
    );
  }
  if (contentType.split(";").slice(1).some(part => /^\s*charset\s*=/i.test(part) && !/^\s*charset\s*=\s*(?:utf-8|"utf-8")\s*$/i.test(part))) fail("UNSUPPORTED_CHARSET", "UTF-8 JSON is required.", 415);
  const declaredLength =
    request.headers.get("content-length");
  if (
    declaredLength !== null &&
    (
      !/^\d+$/.test(declaredLength) ||
      Number(declaredLength) > MAX_BODY_BYTES
    )
  ) {
    fail(
      "BODY_TOO_LARGE",
      "Request body exceeds the permitted size.",
      413,
    );
  }
  if (!request.body) {
    fail(
      "BODY_REQUIRED",
      "Request body is required.",
    );
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } =
        await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        fail(
          "BODY_TOO_LARGE",
          "Request body exceeds the permitted size.",
          413,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (declaredLength !== null && Number(declaredLength) !== total) fail("INVALID_BODY_LENGTH", "Request body length mismatch.");
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return record(
      JSON.parse(
        new TextDecoder("utf-8", {
          fatal: true,
        }).decode(bytes),
      ),
    );
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }
    fail(
      "INVALID_JSON",
      "Request body contains invalid JSON.",
    );
  }
}
function assertOrigin(request: NextRequest, mutation = false) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && (!(!mutation && site === "none"))) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
  if (!mutation && !request.headers.has("origin")) return;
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
  if (!origin || !allowed.has(origin)) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
}

function handleError(error: unknown, requestId: string) {
  if (error instanceof RouteError || error instanceof StudentProjectError || error instanceof StudentTaskModelError || error instanceof StudentOperationsServiceError) {
    const status = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 503;
    return failure(requestId, error.code, status >= 500 ? "Project service temporarily unavailable." : error.message, status);
  }
  if (error instanceof mongoose.Error.VersionError || (error && typeof error === "object" && "code" in error && error.code === 11000)) return failure(requestId, "SUBMISSION_CONFLICT", "Refresh your submission before retrying with the same request key.", 409);
  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) return failure(requestId, "VALIDATION_FAILED", "Invalid project data.", 400);
  console.error("[student/projects]", requestId, error instanceof Error ? error.name : "UnknownError");
  return failure(requestId, "PROJECT_SERVICE_UNAVAILABLE", "Project service temporarily unavailable.", 503);
}
function projectId(value: unknown) {
  const id = stringValue(value, "projectId", 43);
  if (!/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(id)) fail("INVALID_PROJECT", "Invalid project ID.");
  return id;
}
function optionalUrl(value: unknown, field: string) {
  if (value === undefined || value === "") return undefined;
  const text = stringValue(value, field, 2048);
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password || url.port || (field === "repositoryUrl" && (!["github.com", "gitlab.com", "bitbucket.org"].includes(url.hostname) || url.pathname.split("/").filter(Boolean).length < 2 || url.search || url.hash))) fail("INVALID_URL", "Valid HTTPS links are required.");
  } catch { fail("INVALID_URL", "Valid HTTPS links are required."); }
  return new URL(text).href;
}
const capabilities = Object.freeze({ fileSubmission: true, directFileUpload: false, requiresVerifiedUpload: true, malwareScanConfigured: projectMalwareScannerConfigured(), sharedCurriculum: true, manualReview: true, automaticCompletion: false, automaticCertificateApproval: false, automaticProgressSynchronization: false, maximumArchiveBytes: 50 * 1024 * 1024, maximumAttempts: 10 });
const planRules = { ONE_MONTH: [30, 499, 1], THREE_MONTHS: [90, 999, 3], SIX_MONTHS: [180, 1699, 6] } as const;
function verifiedPlan(code: unknown, duration: unknown) {
  const plan = getStudentTaskPlan(code);
  const rule = typeof code === "string" && Object.prototype.hasOwnProperty.call(planRules, code) ? planRules[code as keyof typeof planRules] : undefined;
  if (!plan || !rule || plan.code !== code || plan.durationDays !== duration || plan.durationDays !== rule[0] || plan.amount !== rule[1] || plan.durationMonths !== rule[2] || plan.currency !== "INR" || plan.amountInPaise !== rule[1] * 100) fail("ENROLLMENT_CHANGED", "Project plan requires verification.", 409);
  return plan;
}
export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request);
    const params = request.nextUrl.searchParams;
    const allowed = new Set(["view", "projectId", "id", "page", "limit"]);
    const seen = new Set<string>();
    params.forEach((_, key) => {
      if (!allowed.has(key) || seen.has(key)) fail("INVALID_QUERY", "Unsupported or duplicate query parameter.");
      seen.add(key);
    });
    if (params.has("id") && params.has("projectId")) fail("INVALID_QUERY", "Specify one project ID.");
    const id = params.get("projectId") ?? params.get("id");
    const view = params.get("view") ?? (id !== null ? "detail" : "library");
    if (view === "detail") {
      if (id === null || params.has("page") || params.has("limit")) fail("INVALID_QUERY", "Project detail requires a project ID only.");
      const data = await getStudentProject(request, projectId(id));
      if (!data.project) fail("NOT_FOUND", "Project unavailable.", 404);
      const projectPlan = verifiedPlan(data.project.planCode, data.project.durationDays);
      if (data.project.zipRequired !== true || !data.project.document || !data.project.access.allowed || data.project.access.unlocked !== true || (data.project.scheduleScope === "shared" ? !((projectPlan.code === "ONE_MONTH" && projectPlan.durationDays === 30) || (projectPlan.code === "SIX_MONTHS" && projectPlan.durationDays === 180)) : data.project.scheduleScope !== "plan")) fail("PROJECT_UNAVAILABLE", "Project evidence requires verification.", 409);
      return success(requestId, { ...data, projectPlan, capabilities });
    }
    if (id !== null || !["library", "submissions"].includes(view)) fail("INVALID_QUERY", "Invalid project view.");
    const page = queryInteger(params, "page", 1, 10000);
    const limit = queryInteger(params, "limit", 20, 100);
    if (view === "submissions") {
      const data = await listMyProjectSubmissions(request, page, limit);
      return success(requestId, { ...data, capabilities });
    }
    const data = await listStudentProjects(request, { page, limit });
    const plan = verifiedPlan(data.planCode, data.durationDays);
    if (!Number.isSafeInteger(data.currentDay) || data.currentDay < 1 || data.currentDay > plan.durationDays || data.projects.some(project => !project || project.zipRequired !== true || !project.access.allowed || (project.access.unlocked === true ? !project.document : project.document !== null) || (project.scheduleScope === "shared" ? !((project.durationDays === 30 && project.planCode === "ONE_MONTH") || (project.durationDays === 180 && project.planCode === "SIX_MONTHS")) : project.scheduleScope !== "plan" || project.planCode !== plan.code || project.durationDays !== plan.durationDays))) fail("PROJECT_UNAVAILABLE", "Project evidence requires verification.", 409);
    return success(requestId, { ...data, plan, capabilities });
  } catch (error) { return handleError(error, requestId); }
}
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request, true);
    if (request.nextUrl.search) fail("INVALID_QUERY", "Submission does not accept query parameters.");
    const body = await readBody(request);
    allowedFields(body, ["projectId", "requestId", "idempotencyKey", "storageId", "repositoryUrl", "demoUrl", "description"]);
    if (body.requestId !== undefined && body.idempotencyKey !== undefined) fail("INVALID_KEY", "Specify one request key.");
    const requestKey = stringValue(body.requestId ?? body.idempotencyKey, "requestId", 36, 36).toLowerCase();
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(requestKey)) fail("INVALID_KEY", "A UUID request key is required.");
    const storageId = stringValue(body.storageId, "storageId", 24, 24).toLowerCase();
    if (!/^[a-f0-9]{24}$/.test(storageId)) fail("INVALID_STORAGE", "A verified ZIP upload ID is required.");
    const input = {
      projectId: projectId(body.projectId),
      requestId: requestKey,
      storageId,
      description: stringValue(body.description, "description", 8000),
      repositoryUrl: optionalUrl(body.repositoryUrl, "repositoryUrl"),
      demoUrl: optionalUrl(body.demoUrl, "demoUrl"),
    };
    const submission = await submitProject(request, input);
    if (!submission || submission.projectId !== input.projectId || !["submitted", "approved", "rejected"].includes(submission.status)) fail("SUBMISSION_RECONCILIATION_REQUIRED", "Submission outcome requires verification. Refresh before retrying.", 503);
    return success(requestId, { submission, capabilities });
  } catch (error) { return handleError(error, requestId); }
}
export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { ...headers(randomUUID()), Allow: "GET, POST, OPTIONS" } });
}

export async function PUT() { return failure(randomUUID(), "METHOD_NOT_ALLOWED", "Use POST to submit a project.", 405); }
export async function PATCH() { return failure(randomUUID(), "METHOD_NOT_ALLOWED", "Use POST to submit a project.", 405); }
export async function DELETE() { return failure(randomUUID(), "METHOD_NOT_ALLOWED", "Submission deletion is not allowed.", 405); }
