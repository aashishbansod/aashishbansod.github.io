import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID, createHash } from "node:crypto";
import { connectStudentDB } from "@/lib/student-db";
import { getProjectGridFSBucket, toGridFSObjectId } from "@/lib/gridfs";
import { getStudentProjectModel, StudentProjectError } from "@/models/StudentProject";
import { StudentTaskModelError } from "@/models/StudentTask";
import { StudentOperationsServiceError } from "@/services/student-operations.service";
import { getStudentProject } from "@/services/project.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

const MAX_PDF = 10 * 1024 * 1024;
const MAX_RESPONSE = 2 * 1024 * 1024;

class DocumentError extends Error {
  constructor(readonly code: string, readonly statusCode: number) {
    super(code);
  }
}

function fail(code: string, status: number): never {
  throw new DocumentError(code, status);
}

function baseHeaders(id: string) {
  return {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "sandbox; default-src 'none'; frame-ancestors 'self'",
    "X-Frame-Options": "SAMEORIGIN",
    "Vary": "Cookie, Range",
    "X-Request-Id": id
  };
}

function parseRange(raw: string | null, size: number) {
  if (!raw) {
    if (size > MAX_RESPONSE) fail("RANGE_REQUIRED", 413);
    return { start: 0, end: size - 1, partial: false };
  }
  const match = /^bytes=(\d{1,10})-(\d{0,10})$/.exec(raw);
  if (!match) fail("INVALID_RANGE", 416);
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : Math.min(size - 1, start + MAX_RESPONSE - 1);
  if (start >= size || end < start || end - start + 1 > MAX_RESPONSE) fail("INVALID_RANGE", 416);
  return { start, end, partial: true };
}

async function serve(request: NextRequest, head: boolean) {
  const id = randomUUID();
  const headers = baseHeaders(id);
  let size = 0;
  try {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") fail("INVALID_ORIGIN", 403);
    const params = request.nextUrl.searchParams;
    const seen = new Set<string>();
    params.forEach((_, key) => {
      if (!["projectId", "download"].includes(key) || seen.has(key)) fail("INVALID_QUERY", 400);
      seen.add(key);
    });
    const projectId = params.get("projectId") ?? "";
    if (!/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(projectId)) fail("INVALID_PROJECT", 400);
    const download = params.get("download") ?? "0";
    if (!["0", "1"].includes(download)) fail("INVALID_QUERY", 400);
    const access = await getStudentProject(request, projectId);
    if (!access.project?.document) fail("DOCUMENT_NOT_FOUND", 404);
    const connection = await connectStudentDB();
    const model = await getStudentProjectModel(connection);
    const project = await model.findOne({ projectId, status: "published", domain: access.project.domain, planCode: access.project.planCode, durationDays: access.project.durationDays, unlockDay: access.project.unlockDay, dueDay: access.project.dueDay }).select("+document").maxTimeMS(8000).exec();
    const doc = project?.document;
    if (!project || !doc || doc.fileName !== access.project.document.fileName || doc.sizeBytes !== access.project.document.sizeBytes || doc.contentType !== "application/pdf" || !/^[a-f0-9]{64}$/.test(doc.sha256)) fail("DOCUMENT_NOT_FOUND", 404);
    if (!connection.db) fail("STORAGE_UNAVAILABLE", 503);
    const bucket = getProjectGridFSBucket(connection);
    const storageId = toGridFSObjectId(doc.storageId);
    const file = await connection.db.collection("project_uploads.files").findOne({ _id: storageId, "metadata.kind": "pdf", "metadata.validationStatus": "verified", "metadata.sha256": doc.sha256 }, { maxTimeMS: 8000 });
    if (!file || file.filename !== doc.fileName || file.length !== doc.sizeBytes || !Number.isSafeInteger(file.length) || file.length < 5 || file.length > MAX_PDF) fail("DOCUMENT_NOT_FOUND", 404);
    size = file.length;
    const filename = doc.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "project.pdf";
    const common = { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `${download === "1" ? "attachment" : "inline"}; filename="${filename}"`, "Accept-Ranges": "bytes" };
    if (head) return new NextResponse(null, { headers: { ...common, "Content-Length": String(size) } });
    const range = parseRange(request.headers.get("range"), size);
    const stream = bucket.openDownloadStream(storageId);
    const chunks: Buffer[] = [];
    let total = 0;
    const abort = () => stream.destroy(new Error("Aborted"));
    request.signal.addEventListener("abort", abort, { once: true });
    try {
      if (request.signal.aborted) abort();
      for await (const chunk of stream) {
        const bytes = Buffer.from(chunk);
        total += bytes.length;
        if (total > size) fail("DOCUMENT_INTEGRITY_FAILED", 503);
        chunks.push(bytes);
      }
    } finally {
      request.signal.removeEventListener("abort", abort);
      stream.destroy();
    }
    const bytes = Buffer.concat(chunks);
    if (total !== size || bytes.subarray(0, 5).toString("ascii") !== "%PDF-" || createHash("sha256").update(bytes).digest("hex") !== doc.sha256) fail("DOCUMENT_INTEGRITY_FAILED", 503);
    const current = await getStudentProject(request, projectId);
    if (!current.project?.document || current.project.document.fileName !== doc.fileName || current.project.document.sizeBytes !== size) fail("DOCUMENT_NOT_FOUND", 404);
    const unchanged = await model.exists({ _id: project._id, status: "published", "document.storageId": doc.storageId, "document.sha256": doc.sha256 }).maxTimeMS(8000).exec();
    if (!unchanged) fail("DOCUMENT_NOT_FOUND", 404);
    const body = new Uint8Array(bytes.subarray(range.start, range.end + 1));
    return new NextResponse(body, { status: range.partial ? 206 : 200, headers: { ...common, "Content-Length": String(body.byteLength), ...(range.partial ? { "Content-Range": `bytes ${range.start}-${range.end}/${size}` } : {}) } });
  } catch (error) {
    const known = error instanceof DocumentError || error instanceof StudentProjectError || error instanceof StudentTaskModelError || error instanceof StudentOperationsServiceError;
    const status = known && Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 503;
    const code = known && status < 500 ? error.code : "DOCUMENT_UNAVAILABLE";
    if (status >= 500) console.error("[student/projects/document]", id, error instanceof Error ? error.name : "UnknownError");
    const extra = { ...headers, ...(status === 416 && size ? { "Content-Range": `bytes */${size}` } : {}) };
    return head ? new NextResponse(null, { status, headers: extra }) : NextResponse.json({ success: false, code, requestId: id }, { status, headers: extra });
  }
}

export async function GET(request: NextRequest) {
  return serve(request, false);
}

export async function HEAD(request: NextRequest) {
  return serve(request, true);
}
