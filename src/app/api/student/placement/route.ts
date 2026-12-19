import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { PlacementError } from "@/models/Placement";
import { StudentTaskModelError } from "@/models/StudentTask";
import type { ApplyPlacementInput } from "@/models/PlacementApplication";
import { listStudentPlacements, getStudentPlacement, applyPlacement, withdrawApplication, listMyPlacementApplications } from "@/services/placement.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MAX_BODY_BYTES = 32768;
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
function headers(requestId: string): HeadersInit {
  return {
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin, Sec-Fetch-Site",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    Allow: "GET, HEAD, POST, OPTIONS",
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
      error: { code, message },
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
    Array.isArray(value)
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
        `Unsupported field: ${key}`,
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
  const result = value.normalize("NFKC").trim();
  if (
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
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") fail("UNSUPPORTED_ENCODING", "Unsupported content encoding.", 415);
  const declaredLength =
    request.headers.get("content-length");
  if (
    declaredLength &&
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
  if (total === 0) fail("BODY_REQUIRED", "Request body is required.");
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
  const allowed = new Set<string>(["https://cncareers.me", "https://www.cncareers.me"]);
  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:")) allowed.add(url.origin);
    } catch { continue; }
  }
  if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) allowed.add(request.nextUrl.origin);
  const origin = request.headers.get("origin");
  if ((!origin && mutation) || (origin && (!allowed.has(origin) || origin !== request.nextUrl.origin))) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
}

function handleError(error: unknown, requestId: string) {
  if (error instanceof RouteError || error instanceof PlacementError || error instanceof StudentTaskModelError) {
    const status = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 503;
    return failure(requestId, error.code, status >= 500 ? "Placement service temporarily unavailable." : error.message, status);
  }
  if (error instanceof mongoose.Error.VersionError || (error && typeof error === "object" && "code" in error && error.code === 11000)) return failure(requestId, "APPLICATION_CONFLICT", "Refresh your application before retrying with the same request key.", 409);
  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) return failure(requestId, "VALIDATION_FAILED", "Invalid placement data.", 400);
  console.error("[student/placement]", requestId, error instanceof Error ? error.name : "UnknownError");
  return failure(requestId, "PLACEMENT_SERVICE_UNAVAILABLE", "Placement service temporarily unavailable.", 503);
}
function identifier(value: unknown, prefix: "CN-PLC" | "CN-PA") {
  const id = stringValue(value, "identifier", 64);
  if (!new RegExp(`^${prefix}-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$`).test(id)) fail("INVALID_ID", "Invalid identifier.");
  return id;
}
function httpsUrl(value: unknown, field: string): string {
  const text = stringValue(value, field, 2048);
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") || url.port || url.href.length > 2048 || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(url.hostname) || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(url.hostname)) fail("INVALID_URL", "A valid HTTPS link is required.");
    return url.href;
  } catch { return fail("INVALID_URL", "A valid HTTPS link is required."); }
}
const capabilities = { applications: true, withdrawal: true, privateFileUpload: false, interviewPreparation: false, finalSelectionEnabled: false, eligibilityServerControlled: true, mainAdminApprovalRequired: true };
export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request);
    const params = request.nextUrl.searchParams;
    const allowed = new Set(["view", "placementId", "id", "page", "limit"]);
    const seen = new Set<string>();
    params.forEach((_, key) => {
      if (!allowed.has(key) || seen.has(key)) fail("INVALID_QUERY", "Unsupported or duplicate query parameter.");
      seen.add(key);
    });
    if (params.has("id") && params.has("placementId")) fail("INVALID_QUERY", "Specify one placement ID.");
    const id = params.get("placementId") ?? params.get("id");
    const view = params.get("view") ?? (id !== null ? "detail" : "library");
    if (view === "detail") {
      if (id === null || params.has("page") || params.has("limit")) fail("INVALID_QUERY", "Placement detail requires a placement ID only.");
      return success(requestId, { ...await getStudentPlacement(request, identifier(id, "CN-PLC")), capabilities });
    }
    if (id !== null || !["library", "opportunities", "applications"].includes(view)) fail("INVALID_QUERY", "Invalid placement view.");
    const page = queryInteger(params, "page", 1, 10000);
    const limit = queryInteger(params, "limit", 20, 100);
    const data = view === "applications" ? await listMyPlacementApplications(request, page, limit) : await listStudentPlacements(request, { page, limit });
    return success(requestId, { ...data, capabilities });
  } catch (error) { return handleError(error, requestId); }
}
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request, true);
    if (request.nextUrl.search) fail("INVALID_QUERY", "Mutations do not accept query parameters.");
    const body = await readBody(request);
    const action = body.action === undefined ? "apply" : body.action;
    if (action === "withdraw") {
      allowedFields(body, ["action", "applicationId", "expectedVersion"]);
      const application = await withdrawApplication(request, identifier(body.applicationId, "CN-PA"), integer(body.expectedVersion, "expectedVersion", 0, Number.MAX_SAFE_INTEGER));
      return success(requestId, { application, capabilities });
    }
    if (action !== "apply") fail("INVALID_ACTION", "Unsupported application action.");
    allowedFields(body, ["action", "placementId", "idempotencyKey", "resumeUrl", "portfolioUrl", "coverLetter"]);
    const idempotencyKey = stringValue(body.idempotencyKey, "idempotencyKey", 128, 16);
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) fail("INVALID_KEY", "Invalid request key.");
    const input: ApplyPlacementInput = {
      placementId: identifier(body.placementId, "CN-PLC"),
      idempotencyKey,
      resumeUrl: httpsUrl(body.resumeUrl, "resumeUrl"),
      portfolioUrl: body.portfolioUrl === undefined || body.portfolioUrl === "" ? undefined : httpsUrl(body.portfolioUrl, "portfolioUrl"),
      coverLetter: body.coverLetter === undefined ? undefined : stringValue(body.coverLetter, "coverLetter", 4000, 0),
    };
    const application = await applyPlacement(request, input);
    return success(requestId, { application, capabilities });
  } catch (error) { return handleError(error, requestId); }
}
export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { ...headers(randomUUID()), Allow: "GET, HEAD, POST, OPTIONS" } });
}

export async function HEAD(request: NextRequest) {
  const response = await GET(request);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}

function methodNotAllowed() {
  return failure(randomUUID(), "METHOD_NOT_ALLOWED", "Unsupported placement method.", 405);
}

export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
