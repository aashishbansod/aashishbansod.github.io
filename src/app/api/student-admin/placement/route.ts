import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PlacementError, PLACEMENT_INTERVIEW_CATEGORIES, PLACEMENT_INTERVIEW_DIFFICULTIES, PLACEMENT_INTERVIEW_STATUSES, type PlacementInterviewInput } from "@/models/Placement";
import { getPlacementInterviewCatalog, listAdminPlacementInterviews, createPlacementInterview, updatePlacementInterview, transitionPlacementInterview } from "@/services/placement.service";
import { isStudentAdminAuthError, createStudentAdminAuthErrorResponse } from "@/lib/student-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const fields = ["domain", "category", "topic", "question", "answer", "explanation", "solutionCode", "interviewTips", "difficulty"] as const;
const maxBytes = 256 * 1024;
type RecordValue = Record<string, unknown>;

function fail(code: string, message: string, status = 400): never {
  throw new PlacementError(code, message, status);
}

function headers(id: string) {
  return { "Cache-Control": "private, no-store", "Vary": "Cookie, Origin", "X-Request-Id": id, "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" };
}

function reply(id: string, data: object, status = 200) {
  return NextResponse.json({ ...data, requestId: id }, { status, headers: headers(id) });
}

function errorReply(id: string, error: unknown) {
  if (isStudentAdminAuthError(error)) {
    const response = createStudentAdminAuthErrorResponse(error);
    for (const [key, value] of Object.entries(headers(id))) response.headers.set(key, value);
    return response;
  }
  if (error instanceof PlacementError) return reply(id, { success: false, code: error.code, message: error.statusCode >= 500 ? "Placement service temporarily unavailable." : error.message }, error.statusCode);
  if (error instanceof Error && error.name === "VersionError") return reply(id, { success: false, code: "VERSION_CONFLICT", message: "Refresh the question and retry." }, 409);
  if (error && typeof error === "object" && Reflect.get(error, "code") === 11000) return reply(id, { success: false, code: "DUPLICATE_QUESTION", message: "Question already exists." }, 409);
  console.error("[student-admin/placement]", id, error instanceof Error ? error.name : "UnknownError");
  return reply(id, { success: false, code: "PLACEMENT_UNAVAILABLE", message: "Placement service temporarily unavailable." }, 503);
}

function origin(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  const value = request.headers.get("origin");
  if ((site && site !== "same-origin" && site !== "none") || (value && value !== request.nextUrl.origin) || (request.method !== "GET" && !value)) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
}

function record(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("INVALID_BODY", "JSON object required.");
  return value as RecordValue;
}

function allowed(value: RecordValue, keys: readonly string[]) {
  if (Object.keys(value).some(key => !keys.includes(key))) fail("UNSUPPORTED_FIELD", "Unsupported request field.");
}

function text(value: unknown, name: string, max: number, optional = false): string {
  if (optional && value === undefined) return "";
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail("INVALID_FIELD", `Invalid ${name}.`);
  return value.trim();
}

function choice<T extends string>(value: unknown, values: readonly T[], name: string): T {
  const match = values.find(item => item === value);
  if (match === undefined) fail("INVALID_FIELD", `Invalid ${name}.`);
  return match;
}

function input(value: RecordValue): PlacementInterviewInput {
  allowed(value, fields);
  return {
    domain: text(value.domain, "domain", 160),
    category: choice(value.category, PLACEMENT_INTERVIEW_CATEGORIES, "category"),
    topic: text(value.topic, "topic", 160),
    question: text(value.question, "question", 8000),
    answer: text(value.answer, "answer", 24000),
    explanation: text(value.explanation, "explanation", 24000, true),
    solutionCode: text(value.solutionCode, "solutionCode", 32000, true),
    interviewTips: text(value.interviewTips, "interviewTips", 8000, true),
    difficulty: choice(value.difficulty, PLACEMENT_INTERVIEW_DIFFICULTIES, "difficulty")
  };
}

async function body(request: NextRequest) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") fail("INVALID_CONTENT_TYPE", "JSON required.", 415);
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) fail("BODY_TOO_LARGE", "Request exceeds size limit.", 413);
  if (!request.body) fail("INVALID_BODY", "Request body required.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        fail("BODY_TOO_LARGE", "Request exceeds size limit.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { return fail("INVALID_JSON", "Invalid JSON body."); }
  return record(parsed);
}

function numberParam(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max) fail("INVALID_PAGINATION", "Invalid pagination.");
  return Number(value);
}

export async function GET(request: NextRequest) {
  const id = randomUUID();
  try {
    origin(request);
    const params = request.nextUrl.searchParams;
    const keys = ["view", "page", "limit", "domain", "category", "difficulty", "status", "topic", "search"];
    for (const key of params.keys()) if (!keys.includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", "Invalid query parameter.");
    const view = params.get("view") ?? "questions";
    if (view !== "questions" && view !== "catalog") fail("INVALID_VIEW", "Invalid placement view.");
    const catalog = await getPlacementInterviewCatalog(request);
    if (view === "catalog") return reply(id, { success: true, ...catalog });
    const category = params.get("category");
    const difficulty = params.get("difficulty");
    const status = params.get("status");
    const domain = params.get("domain");
    const topic = params.get("topic");
    const search = params.get("search");
    const result = await listAdminPlacementInterviews(request, {
      page: numberParam(params.get("page"), 1, 10000),
      limit: numberParam(params.get("limit"), 20, 100),
      ...(category && category !== "all" ? { category: choice(category, PLACEMENT_INTERVIEW_CATEGORIES, "category") } : {}),
      ...(difficulty && difficulty !== "all" ? { difficulty: choice(difficulty, PLACEMENT_INTERVIEW_DIFFICULTIES, "difficulty") } : {}),
      ...(status && status !== "all" ? { status: choice(status, PLACEMENT_INTERVIEW_STATUSES, "status") } : {}),
      ...(domain && domain !== "all" ? { domain: text(domain, "domain", 160) } : {}),
      ...(topic ? { topic: text(topic, "topic", 160) } : {}),
      ...(search ? { search: text(search, "search", 120) } : {})
    });
    return reply(id, { success: true, ...catalog, ...result });
  } catch (error) { return errorReply(id, error); }
}

async function mutate(request: NextRequest) {
  const id = randomUUID();
  try {
    origin(request);
    const value = await body(request);
    const action = value.action ?? (request.method === "POST" ? "create" : "update");
    if (action === "create") {
      allowed(value, ["action", ...fields]);
      const data = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "action"));
      const question = await createPlacementInterview(request, input(data));
      return reply(id, { success: true, question }, 201);
    }
    const questionId = text(value.questionId, "questionId", 64);
    const version = value.expectedVersion;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) fail("INVALID_VERSION", "Valid record version required.");
    if (action === "update") {
      allowed(value, ["action", "questionId", "expectedVersion", ...fields]);
      const data = Object.fromEntries(Object.entries(value).filter(([key]) => !["action", "questionId", "expectedVersion"].includes(key)));
      const question = await updatePlacementInterview(request, questionId, version, input(data));
      return reply(id, { success: true, question });
    }
    if (action === "publish" || action === "archive") {
      allowed(value, ["action", "questionId", "expectedVersion"]);
      const question = await transitionPlacementInterview(request, questionId, version, action);
      return reply(id, { success: true, question });
    }
    return fail("INVALID_ACTION", "Unsupported placement action.");
  } catch (error) { return errorReply(id, error); }
}

export const POST = mutate;
export const PATCH = mutate;
