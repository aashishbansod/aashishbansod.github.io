import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PlacementError, PLACEMENT_INTERVIEW_CATEGORIES, PLACEMENT_INTERVIEW_DIFFICULTIES } from "@/models/Placement";
import { StudentTaskModelError } from "@/models/StudentTask";
import { listStudentPlacementInterviews, getStudentPlacementInterview } from "@/services/placement.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const capabilities = {
  interviewPreparation: true,
  selfPractice: true,
  applications: false,
  withdrawal: false,
  privateFileUpload: false,
  submissions: false,
  manualReview: false,
  certificateDependency: false,
  persistentPracticeTracking: false
} as const;

function fail(code: string, message: string, status = 400): never {
  throw new PlacementError(code, message, status);
}

function headers(id: string) {
  return {
    "Cache-Control": "private, no-store, max-age=0",
    "Vary": "Cookie, Origin, Sec-Fetch-Site",
    "X-Request-Id": id,
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Allow": "GET, HEAD, OPTIONS"
  };
}

function reply(id: string, data: object, status = 200) {
  return NextResponse.json({ ...data, requestId: id }, {
    status,
    headers: { ...headers(id), ...(status === 503 ? { "Retry-After": "5" } : {}) }
  });
}

function errorReply(id: string, error: unknown) {
  if (error instanceof PlacementError || error instanceof StudentTaskModelError) {
    const status = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 503;
    const message = status >= 500 ? "Placement service temporarily unavailable." : error.message;
    return reply(id, { success: false, code: error.code, message, error: { code: error.code, message } }, status);
  }
  console.error("[student/placement]", id, error instanceof Error ? error.name : "UnknownError");
  return reply(id, { success: false, code: "PLACEMENT_UNAVAILABLE", message: "Placement service temporarily unavailable." }, 503);
}

function assertOrigin(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if ((site && site !== "same-origin" && site !== "none") || (origin && origin !== request.nextUrl.origin)) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
}

function numberParam(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  const number = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(number) || number > max) fail("INVALID_PAGINATION", "Invalid pagination.");
  return number;
}

function text(value: string, name: string, max: number) {
  const normalized = value.normalize("NFKC").trim();
  if (!normalized || normalized.length > max || /[\u0000-\u001f\u007f]/.test(normalized)) fail("INVALID_QUERY", `Invalid ${name}.`);
  return normalized;
}

function choice<T extends string>(value: string, values: readonly T[], name: string): T {
  const match = values.find(item => item === value);
  if (match === undefined) fail("INVALID_QUERY", `Invalid ${name}.`);
  return match;
}

export async function GET(request: NextRequest) {
  const id = randomUUID();
  try {
    assertOrigin(request);
    if (request.nextUrl.search.length > 4096) fail("INVALID_QUERY", "Query exceeds permitted size.", 414);
    const params = request.nextUrl.searchParams;
    const keys = ["view", "questionId", "id", "page", "limit", "category", "difficulty", "topic", "search"];
    for (const key of params.keys()) {
      if (!keys.includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", "Unsupported or duplicate query parameter.");
    }
    if (params.has("id") && params.has("questionId")) fail("INVALID_QUERY", "Specify one question ID.");
    const questionId = params.get("questionId") ?? params.get("id");
    const view = params.get("view") ?? (questionId !== null ? "detail" : "questions");
    if (view === "detail") {
      if (!questionId || !/^CN-INT-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/.test(questionId) || ["page", "limit", "category", "difficulty", "topic", "search"].some(key => params.has(key))) fail("INVALID_QUERY", "A valid question ID is required.");
      const question = await getStudentPlacementInterview(request, questionId);
      return reply(id, { success: true, question, capabilities });
    }
    if (!["questions", "library"].includes(view) || questionId !== null) fail("INVALID_VIEW", "Invalid placement view.");
    const category = params.get("category");
    const difficulty = params.get("difficulty");
    const topic = params.get("topic");
    const search = params.get("search");
    const result = await listStudentPlacementInterviews(request, {
      page: numberParam(params.get("page"), 1, 10000),
      limit: numberParam(params.get("limit"), 10, 10),
      ...(category !== null && category !== "all" ? { category: choice(category, PLACEMENT_INTERVIEW_CATEGORIES, "category") } : {}),
      ...(difficulty !== null && difficulty !== "all" ? { difficulty: choice(difficulty, PLACEMENT_INTERVIEW_DIFFICULTIES, "difficulty") } : {}),
      ...(topic ? { topic: text(topic, "topic", 160) } : {}),
      ...(search ? { search: text(search, "search", 120) } : {})
    });
    return reply(id, { success: true, ...result, difficulties: PLACEMENT_INTERVIEW_DIFFICULTIES, capabilities });
  } catch (error) {
    return errorReply(id, error);
  }
}

export async function HEAD(request: NextRequest) {
  const response = await GET(request);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: headers(randomUUID()) });
}

function methodNotAllowed() {
  return reply(randomUUID(), { success: false, code: "METHOD_NOT_ALLOWED", message: "Placement preparation is read-only." }, 405);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
