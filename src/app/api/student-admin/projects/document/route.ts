import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID, createHash } from "node:crypto";
import { connectStudentDB } from "@/lib/student-db";
import { getProjectGridFSBucket, toGridFSObjectId } from "@/lib/gridfs";
import { getStudentProjectModel, StudentProjectError } from "@/models/StudentProject";
import { getStudentProjectSubmissionModel } from "@/models/StudentProjectSubmission";
import { requireStudentAdminPermissions, isStudentAdminAuthError, createStudentAdminAuthErrorResponse } from "@/lib/student-admin-auth";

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
    for (const key of params.keys()) {
      if (!["projectId", "submissionId", "attempt", "download"].includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", 400);
    }
    const projectId = params.get("projectId");
    const submissionId = params.get("submissionId");
    if (Boolean(projectId) === Boolean(submissionId)) fail("INVALID_QUERY", 400);
    const download = params.get("download") ?? "0";
    if (!["0", "1"].includes(download)) fail("INVALID_QUERY", 400);
    const zip = Boolean(submissionId);
    const authorize = async () => {
      const admin = await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects", ...(zip ? ["evaluateInternshipProjects" as const] : [])]);
      if (!admin.mainAdminApproved || !admin.id) fail("PROJECT_ACCESS_DENIED", 403);
      return admin.id;
    };
    const actor = await authorize();
    const connection = await connectStudentDB();
    const model = await getStudentProjectModel(connection);
    const submissions = getStudentProjectSubmissionModel(connection);
    const resolve = async () => {
      if (submissionId) {
        if (!/^CN-PS-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(submissionId)) fail("INVALID_SUBMISSION", 400);
        const raw = params.get("attempt");
        if (raw !== null && !/^\\d{1,4}$/.test(raw)) fail("INVALID_ATTEMPT", 400);
        const submission = await submissions.findOne({ submissionId }).select("+attempts").maxTimeMS(8000).exec();
        if (!submission) fail("DOCUMENT_NOT_FOUND", 404);
        const index = raw === null ? submission.attempts.length - 1 : Number(raw);
        const attempt = submission.attempts[index];
        if (!attempt?.zip) fail("DOCUMENT_NOT_FOUND", 404);
        const project = await model.exists({ _id: submission.projectObjectId, projectId: submission.projectId }).maxTimeMS(8000).exec();
        if (!project) fail("DOCUMENT_NOT_FOUND", 404);
        return { doc: attempt.zip, owner: submission.studentId, projectKey: submission.projectId };
      }
      if (!projectId || !/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(projectId) || params.has("attempt")) fail("INVALID_PROJECT", 400);
      const project = await model.findOne({ projectId }).select("+document").maxTimeMS(8000).exec();
      if (!project?.document || project.document.contentType !== "application/pdf") fail("DOCUMENT_NOT_FOUND", 404);
      return { doc: project.document, owner: null, projectKey: projectId };
    };
    const selected = await resolve();
    const doc = selected.doc;
    if (!/^[a-f0-9]{64}$/.test(doc.sha256)) fail("DOCUMENT_NOT_FOUND", 404);
    if (!connection.db) fail("STORAGE_UNAVAILABLE", 503);
    const bucket = getProjectGridFSBucket(connection);
    const storageId = toGridFSObjectId(doc.storageId);
    const mime = zip ? "application/zip" : "application/pdf";
    const file = await connection.db.collection("project_uploads.files").findOne({
      _id: storageId, "metadata.kind": zip ? "zip" : "pdf",
      "metadata.validationStatus": "verified", "metadata.sha256": doc.sha256,
      "metadata.contentType": mime,
      ...(zip ? { "metadata.ownerId": selected.owner, "metadata.projectId": selected.projectKey } : {})
    }, { maxTimeMS: 8000 });
    if (!file || file.filename !== doc.fileName || file.length !== doc.sizeBytes || !Number.isSafeInteger(file.length) || file.length < 5 || file.length > (zip ? 50 * 1024 * 1024 : MAX_PDF)) fail("DOCUMENT_NOT_FOUND", 404);
    size = file.length;
    const filename = doc.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || (zip ? "project.zip" : "project.pdf");
    const common = { ...headers, "Content-Type": mime, "Content-Disposition": `${zip || download === "1" ? "attachment" : "inline"}; filename="${filename}"`, "Accept-Ranges": "bytes" };
    if (head) return new NextResponse(null, { headers: { ...common, "Content-Length": String(size) } });
    const range = parseRange(request.headers.get("range"), size);
    const stream = bucket.openDownloadStream(storageId);
    const digest = createHash("sha256");
    const chunks: Buffer[] = [];
    let total = 0;
    const abort = () => stream.destroy(new Error("Aborted"));
    request.signal.addEventListener("abort", abort, { once: true });
    try {
      if (request.signal.aborted) abort();
      for await (const chunk of stream) {
        const bytes = Buffer.from(chunk);
        const offset = total;
        total += bytes.length;
        if (total > size) fail("DOCUMENT_INTEGRITY_FAILED", 503);
        digest.update(bytes);
        const start = Math.max(0, range.start - offset);
        const end = Math.min(bytes.length, range.end + 1 - offset);
        if (end > start) chunks.push(Buffer.from(bytes.subarray(start, end)));
      }
    } finally {
      request.signal.removeEventListener("abort", abort);
      stream.destroy();
    }
    if (total !== size || digest.digest("hex") !== doc.sha256) fail("DOCUMENT_INTEGRITY_FAILED", 503);
    if (await authorize() !== actor) fail("PROJECT_ACCESS_DENIED", 403);
    const current = await resolve();
    if (current.doc.storageId !== doc.storageId || current.doc.sha256 !== doc.sha256 || current.doc.sizeBytes !== size || current.owner !== selected.owner || current.projectKey !== selected.projectKey) fail("DOCUMENT_NOT_FOUND", 404);
    const body = new Uint8Array(Buffer.concat(chunks));
    if (body.byteLength !== range.end - range.start + 1) fail("DOCUMENT_INTEGRITY_FAILED", 503);
    return new NextResponse(body, { status: range.partial ? 206 : 200, headers: { ...common, "Content-Length": String(body.byteLength), ...(range.partial ? { "Content-Range": `bytes ${range.start}-${range.end}/${size}` } : {}) } });
  } catch (error) {
    if (isStudentAdminAuthError(error)) return createStudentAdminAuthErrorResponse(error, id);
    const known = error instanceof DocumentError || error instanceof StudentProjectError;
    const status = known && Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : 503;
    const code = known && status < 500 ? error.code : "DOCUMENT_UNAVAILABLE";
    if (status >= 500) console.error("[student-admin/projects/document]", id, error instanceof Error ? error.name : "UnknownError");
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
