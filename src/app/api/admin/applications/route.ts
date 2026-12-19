import "server-only";

import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";
import {
  GET as approvalGET,
  POST as approvalPOST,
  PATCH as approvalPATCH,
} from "../approval/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const ALLOWED_METHODS = "GET, HEAD, POST, PATCH, OPTIONS";
const MAX_REQUEST_BODY_BYTES = 16 * 1024;
const MAX_JSON_DEPTH = 32;
const MAX_JSON_FIELDS = 1024;

type SupportedMethod = "GET" | "POST" | "PATCH";

type RouteHandler = (
  request: NextRequest,
) => Promise<Response>;

type ErrorDefinition = {
  code: string;
  message: string;
};

const METHOD_ERRORS: Record<SupportedMethod, ErrorDefinition> = {
  GET: {
    code: "APPLICATIONS_LOAD_FAILED",
    message: "Unable to load applications right now.",
  },
  POST: {
    code: "APPLICATION_ACTION_FAILED",
    message: "Unable to process this application action right now.",
  },
  PATCH: {
    code: "APPLICATION_STATUS_UPDATE_FAILED",
    message: "Unable to update the application status right now.",
  },
};

function mergeVaryHeaders(headers: Headers): void {
  const current = headers.get("Vary") ?? "";

  if (current.trim() === "*") {
    return;
  }

  const values = new Map<string, string>();

  for (const value of current.split(",")) {
    const normalized = value.trim();

    if (normalized) {
      values.set(normalized.toLowerCase(), normalized);
    }
  }

  values.set("cookie", "Cookie");
  values.set("authorization", "Authorization");
  values.set("origin", "Origin");

  headers.set("Vary", Array.from(values.values()).join(", "));
}

function responseHeaders(input?: HeadersInit): Headers {
  const headers = new Headers(input);

  headers.set(
    "Cache-Control",
    "private, no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
  );

  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("Surrogate-Control", "no-store");
  headers.set("CDN-Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Permitted-Cross-Domain-Policies", "none");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");

  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  );

  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );

  headers.set("Allow", ALLOWED_METHODS);

  headers.delete("X-Powered-By");
  headers.delete("Server");
  headers.delete("Access-Control-Allow-Origin");
  headers.delete("Access-Control-Allow-Credentials");
  headers.delete("Access-Control-Allow-Methods");
  headers.delete("Access-Control-Allow-Headers");
  headers.delete("Access-Control-Expose-Headers");
  headers.delete("Access-Control-Max-Age");

  mergeVaryHeaders(headers);

  return headers;
}

function jsonResponse(
  body: unknown,
  status = 200,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: responseHeaders({
      "Content-Type": "application/json; charset=utf-8",
    }),
  });
}

function errorResponse(
  message: string,
  status: number,
  code: string,
): NextResponse {
  return jsonResponse(
    {
      success: false,
      code,
      message,
    },
    status,
  );
}

function normalizeDelegatedResponse(
  response: Response,
  headOnly = false,
): NextResponse {
  const headers = responseHeaders(response.headers);

  const bodyForbidden =
    headOnly ||
    response.status === 204 ||
    response.status === 205 ||
    response.status === 304;

  if (bodyForbidden) {
    headers.delete("Content-Length");
    if (response.body && !response.body.locked) {
      void response.body.cancel().catch(() => undefined);
    }
  }

  return new NextResponse(
    bodyForbidden ? null : response.body,
    {
      status: response.status,
      statusText: response.statusText,
      headers,
    },
  );
}

function hasValidMutationOrigin(
  request: NextRequest,
): boolean {
  const fetchSite = request.headers
    .get("sec-fetch-site")
    ?.trim()
    .toLowerCase();

  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }

  const origin = request.headers.get("origin");

  if (!origin) {
    return false;
  }

  if (origin === "null") {
    return false;
  }

  try {
    const parsedOrigin = new URL(origin);

    if (
      parsedOrigin.protocol !== "https:" &&
      parsedOrigin.protocol !== "http:"
    ) {
      return false;
    }

    if (
      parsedOrigin.username ||
      parsedOrigin.password ||
      parsedOrigin.search ||
      parsedOrigin.hash ||
      parsedOrigin.pathname !== "/"
    ) {
      return false;
    }

    const allowed = new Set(["https://cncareers.me", "https://www.cncareers.me"]);
    for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
      if (!value) continue;
      try {
        const url = new URL(value);
        if (url.protocol === "https:" && !url.username && !url.password) allowed.add(url.origin);
      } catch {
        continue;
      }
    }
    const target = request.nextUrl.origin;
    if (process.env.NODE_ENV !== "production" && request.nextUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) allowed.add(target);
    return allowed.has(target) && parsedOrigin.origin === target;
  } catch {
    return false;
  }
}

function validateContentLength(
  request: NextRequest,
): NextResponse | null {
  const rawLength = request.headers.get("content-length");

  if (rawLength === null) {
    return null;
  }

  if (!/^\d+$/.test(rawLength.trim())) {
    return errorResponse(
      "Invalid request content length.",
      400,
      "INVALID_CONTENT_LENGTH",
    );
  }

  const contentLength = Number(rawLength);

  if (
    !Number.isSafeInteger(contentLength) ||
    contentLength < 0
  ) {
    return errorResponse(
      "Invalid request content length.",
      400,
      "INVALID_CONTENT_LENGTH",
    );
  }

  if (contentLength === 0) {
    return errorResponse(
      "A JSON request body is required.",
      400,
      "EMPTY_REQUEST_BODY",
    );
  }

  if (contentLength > MAX_REQUEST_BODY_BYTES) {
    return errorResponse(
      "Request body exceeds the allowed size.",
      413,
      "REQUEST_BODY_TOO_LARGE",
    );
  }

  return null;
}

function validateMutationRequest(
  request: NextRequest,
): NextResponse | null {
  if (!hasValidMutationOrigin(request)) {
    return errorResponse(
      "Request origin is not allowed.",
      403,
      "INVALID_ORIGIN",
    );
  }

  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();

  if (contentType !== "application/json") {
    return errorResponse(
      "Content-Type must be application/json.",
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
  }

  const contentEncoding = request.headers
    .get("content-encoding")
    ?.trim()
    .toLowerCase();

  if (
    contentEncoding &&
    contentEncoding !== "identity"
  ) {
    return errorResponse(
      "Encoded request bodies are not supported.",
      415,
      "UNSUPPORTED_CONTENT_ENCODING",
    );
  }

  if (request.bodyUsed) {
    return errorResponse(
      "The request body is no longer available.",
      400,
      "REQUEST_BODY_UNAVAILABLE",
    );
  }

  if (!request.body) {
    return errorResponse(
      "A JSON request body is required.",
      400,
      "EMPTY_REQUEST_BODY",
    );
  }

  return validateContentLength(request);
}

async function validateBodySize(
  request: NextRequest,
): Promise<NextResponse | null> {
  const clonedRequest = request.clone();
  const reader = clonedRequest.body?.getReader();
  if (!reader) return errorResponse("A JSON request body is required.", 400, "EMPTY_REQUEST_BODY");
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > MAX_REQUEST_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        void request.body?.cancel().catch(() => undefined);
        return errorResponse("Request body exceeds the allowed size.", 413, "REQUEST_BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
    if (!receivedBytes) return errorResponse("A JSON request body is required.", 400, "EMPTY_REQUEST_BODY");
    const declaredLength = request.headers.get("content-length");
    if (declaredLength !== null && Number(declaredLength) !== receivedBytes) {
      return errorResponse("Request content length does not match the body.", 400, "INVALID_CONTENT_LENGTH");
    }
    const bytes = new Uint8Array(receivedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return errorResponse("A JSON object is required.", 400, "INVALID_REQUEST_BODY");
    }
    const pending: Array<{ value: unknown; depth: number }> = [{ value: parsed, depth: 0 }];
    let fieldCount = 0;
    while (pending.length) {
      const entry = pending.pop();
      if (!entry) break;
      const { value, depth } = entry;
      if (depth > MAX_JSON_DEPTH) return errorResponse("Request body is too deeply nested.", 400, "INVALID_REQUEST_BODY");
      if (!value || typeof value !== "object") continue;
      for (const [key, child] of Object.entries(value)) {
        fieldCount += 1;
        if (fieldCount > MAX_JSON_FIELDS || key.startsWith("$") || key.includes(".") || ["__proto__", "constructor", "prototype"].includes(key)) {
          return errorResponse("Invalid request field.", 400, "INVALID_REQUEST_BODY");
        }
        if (child && typeof child === "object") pending.push({ value: child, depth: depth + 1 });
      }
    }
    return null;
  } catch {
    return errorResponse("Unable to read a valid JSON request body.", 400, "INVALID_REQUEST_BODY");
  } finally {
    reader.releaseLock();
  }
}

function logUnexpectedError(
  method: SupportedMethod,
  error: unknown,
): void {
  const details: {
    method: SupportedMethod;
    name: string;
    code?: string;
  } = {
    method,
    name: error instanceof Error
      ? error.name
      : "UnknownError",
  };

  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error
  ) {
    const code = error.code;

    if (
      typeof code === "string" ||
      typeof code === "number"
    ) {
      const normalizedCode = String(code);
      if (/^[A-Z0-9_-]{1,64}$/.test(normalizedCode)) details.code = normalizedCode;
    }
  }

  console.error("[ADMIN_APPLICATIONS]", details);
}

async function delegate(
  handler: RouteHandler,
  request: NextRequest,
  method: SupportedMethod,
  headOnly = false,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    if (method === "POST" || method === "PATCH") {
      const validationFailure =
        validateMutationRequest(request);

      if (validationFailure) {
        validationFailure.headers.set("X-Request-Id", requestId);
        return validationFailure;
      }

      const bodySizeFailure =
        await validateBodySize(request);

      if (bodySizeFailure) {
        bodySizeFailure.headers.set("X-Request-Id", requestId);
        return bodySizeFailure;
      }
    }

    const response = await handler(request);

    if (!(response instanceof Response)) {
      throw new TypeError("Invalid delegated response.");
    }

    if (response.status >= 500) {
      console.error("[ADMIN_APPLICATIONS_DELEGATED_FAILURE]", {
        requestId,
        method,
        status: response.status,
        operation: "approval-route",
      });
    }
    const normalized = normalizeDelegatedResponse(response, headOnly);
    normalized.headers.set("X-Request-Id", requestId);
    return normalized;
  } catch (error) {
    logUnexpectedError(method, error);
    console.error("[ADMIN_APPLICATIONS_REQUEST_FAILURE]", { requestId, method });

    const failure = METHOD_ERRORS[method];

    const response = errorResponse(
      failure.message,
      500,
      failure.code,
    );

    response.headers.set("X-Request-Id", requestId);
    return headOnly
      ? normalizeDelegatedResponse(response, true)
      : response;
  }
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  return delegate(
    approvalGET,
    request,
    "GET",
  );
}

export async function HEAD(
  request: NextRequest,
): Promise<NextResponse> {
  return delegate(
    approvalGET,
    request,
    "GET",
    true,
  );
}

export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  return delegate(
    approvalPOST,
    request,
    "POST",
  );
}

export async function PATCH(
  request: NextRequest,
): Promise<NextResponse> {
  return delegate(
    approvalPATCH,
    request,
    "PATCH",
  );
}

export async function DELETE(): Promise<NextResponse> {
  return errorResponse(
    "Permanent application deletion is disabled to preserve audit history and linked student, assessment, internship, and payment records.",
    405,
    "APPLICATION_DELETE_DISABLED",
  );
}

export async function PUT(): Promise<NextResponse> {
  return errorResponse(
    "PUT is not supported. Use POST for application approval actions or PATCH for permitted status changes.",
    405,
    "METHOD_NOT_ALLOWED",
  );
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 204,
    headers: responseHeaders(),
  });
}