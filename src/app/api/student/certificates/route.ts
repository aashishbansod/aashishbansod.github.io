import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getStudentCertificate, submitCertificateForm, CertificateServiceError } from "@/services/certificate.service";
import { StudentProgressServiceError } from "@/services/student-progress.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 8192;
const ALLOW = "GET, POST, HEAD, OPTIONS";
class RouteError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode = 400) { super(message); }
}
function fail(code: string, message: string, status = 400): never { throw new RouteError(code, message, status); }
function headers(id: string): Record<string, string> {
  return { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Expires: "0", Vary: "Cookie", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "X-Request-Id": id, Allow: ALLOW };
}
function json(id: string, data: unknown, status = 200) { return NextResponse.json(data, { status, headers: headers(id) }); }
function success(id: string, data: unknown) { return json(id, { success: true, data, requestId: id, generatedAt: new Date().toISOString() }); }
function errorResponse(id: string, error: unknown) {
  if (error instanceof RouteError || error instanceof CertificateServiceError || error instanceof StudentProgressServiceError) {
    const status = error.statusCode;
    if ([400, 401, 403, 404, 409, 413, 415, 422, 429, 503].includes(status)) return json(id, { success: false, code: error.code, message: status === 503 ? "Certificate service temporarily unavailable." : error.message, requestId: id }, status);
  }
  if (error instanceof Error && error.name === "VersionError") return json(id, { success: false, code: "VERSION_CONFLICT", message: "The certificate changed. Refresh before retrying.", requestId: id }, 409);
  console.error("[STUDENT_CERTIFICATES]", { requestId: id, name: error instanceof Error ? error.name : "UnknownError" });
  return json(id, { success: false, code: "CERTIFICATE_REQUEST_FAILED", message: "Unable to process certificate request.", requestId: id }, 500);
}
function assertOrigin(request: NextRequest) {
  const configured = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!configured && process.env.NODE_ENV === "production") fail("ORIGIN_NOT_CONFIGURED", "Application origin is not configured.", 503);
  let expected: string;
  try { expected = new URL(configured || request.url).origin; } catch { fail("ORIGIN_NOT_CONFIGURED", "Application origin is invalid.", 503); }
  if (request.headers.get("sec-fetch-site") === "cross-site" || request.headers.get("origin") !== expected) fail("INVALID_ORIGIN", "Cross-origin requests are not allowed.", 403);
}
async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") fail("INVALID_CONTENT_TYPE", "JSON body required.", 415);
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) fail("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) fail("INVALID_BODY", "Request body required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) { await reader.cancel(); fail("PAYLOAD_TOO_LARGE", "Request body is too large.", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); } catch { fail("INVALID_JSON", "Invalid JSON body."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("INVALID_BODY", "JSON object required.");
  return value as Record<string, unknown>;
}
function field(value: unknown, max: number, min = 0): string {
  if (value === undefined && min === 0) return "";
  if (typeof value !== "string") fail("INVALID_FIELD", "Invalid form field.");
  const result = value.normalize("NFKC").trim();
  if (result.length < min || result.length > max || /[\u0000-\u001f\u007f]/.test(result)) fail("INVALID_FIELD", "Invalid form field length or content.");
  return result;
}
const capabilities = { formSubmission: true, download: false, pdfDelivery: false, emailDelivery: false, mainAdminApprovalRequired: true, requiredProgressPercentage: 100 };
export async function GET(request: NextRequest) {
  const id = randomUUID();
  try {
    if (request.nextUrl.searchParams.size) fail("INVALID_QUERY", "Query parameters are not supported.");
    const result = await getStudentCertificate(request);
    return success(id, { ...result, capabilities });
  } catch (error) { return errorResponse(id, error); }
}
export async function POST(request: NextRequest) {
  const id = randomUUID();
  try {
    assertOrigin(request);
    if (request.nextUrl.searchParams.size) fail("INVALID_QUERY", "Query parameters are not supported.");
    const body = await readBody(request);
    const allowed = new Set(["action", "certificateName", "institutionName", "qualification", "studentNote", "declarationAccepted"]);
    if (Object.keys(body).some(key => !allowed.has(key))) fail("UNKNOWN_FIELD", "Unsupported form field.");
    if (body.action !== "submit-form") fail("INVALID_ACTION", "Only certificate form submission is supported.");
    if (body.declarationAccepted !== true) fail("DECLARATION_REQUIRED", "Accept the declaration before submitting.");
    const certificate = await submitCertificateForm(request, { certificateName: field(body.certificateName, 150, 2), institutionName: field(body.institutionName, 200), qualification: field(body.qualification, 150), studentNote: field(body.studentNote, 500), declarationAccepted: true });
    return success(id, { unlocked: true, certificate, reason: null, capabilities });
  } catch (error) { return errorResponse(id, error); }
}
export async function HEAD(request: NextRequest) {
  const response = await GET(request);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}
export function OPTIONS() { return new NextResponse(null, { status: 204, headers: headers(randomUUID()) }); }
function methodNotAllowed() { return json(randomUUID(), { success: false, code: "METHOD_NOT_ALLOWED", message: "Method not allowed." }, 405); }
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
