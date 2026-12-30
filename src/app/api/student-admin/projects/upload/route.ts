import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { Types } from "mongoose";
import { connectStudentDB } from "@/lib/student-db";
import { scanProjectUpload, quarantineProjectUpload } from "@/services/project-malware-scanner";
import { getProjectGridFSBucket } from "@/lib/gridfs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { requireStudentAdminPermissions, assertStudentAdminRequestOrigin, isStudentAdminAuthError, createStudentAdminAuthErrorResponse } from "@/lib/student-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CHUNK = 2 * 1024 * 1024;
const MAX = 10 * 1024 * 1024;
const TTL = 3600000;
class UploadError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
function fail(status: number, code: string): never { throw new UploadError(status, code); }
function hash(value: string | Buffer) { return createHash("sha256").update(value).digest("hex"); }
async function authorize(request: NextRequest) {
  assertStudentAdminRequestOrigin(request);
  const admin = await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects"]);
  if (!admin.mainAdminApproved || !admin.id) fail(403, "PROJECT_ACCESS_DENIED");
  return admin.id;
}
async function readChunk(request: NextRequest, expected: number) {
  if (request.headers.get("content-type") !== "application/octet-stream" || !request.body) fail(415, "INVALID_CONTENT_TYPE");
  const length = request.headers.get("content-length");
  if (length !== null && Number(length) !== expected) fail(400, "INVALID_CHUNK_SIZE");
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > expected) { await reader.cancel(); fail(413, "CHUNK_TOO_LARGE"); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  if (size !== expected) fail(400, "INVALID_CHUNK_SIZE");
  return Buffer.concat(parts);
}
async function validatePdf(bytes: Buffer) {
  if (!/^%PDF-[12]\\.\\d/.test(bytes.subarray(0, 8).toString("ascii")) || !/%%EOF[\\s\\x00]*$/.test(bytes.subarray(-1024).toString("latin1"))) fail(400, "INVALID_PDF");
  try {
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: false, throwOnInvalidObject: true, updateMetadata: false });
    if (pdf.isEncrypted || pdf.getPageCount() < 1 || pdf.getPageCount() > 500) fail(400, "INVALID_PDF");
  } catch { fail(400, "INVALID_OR_ENCRYPTED_PDF"); }
}
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  const reply = (data: object, status = 200) => NextResponse.json({ ...data, requestId }, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Request-Id": requestId } });
  try {
    const ownerId = await authorize(request);
    const q = request.nextUrl.searchParams;
    const action = q.get("action"), uploadId = q.get("uploadId") ?? "", filename = q.get("filename") ?? "", total = Number(q.get("size"));
    const allowed = new Set(["action", "uploadId", "filename", "size", "index"]);
    for (const key of q.keys()) if (!allowed.has(key) || q.getAll(key).length !== 1) fail(400, "INVALID_QUERY");
    if (!["chunk", "complete"].includes(action ?? "") || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(uploadId) || !/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,175}\\.pdf$/i.test(filename) || !Number.isSafeInteger(total) || total < 16 || total > MAX) fail(400, "INVALID_UPLOAD");
    const connection = await connectStudentDB();
    const db = connection.db;
    if (!db) fail(503, "STORAGE_UNAVAILABLE");
    const bucket = getProjectGridFSBucket(connection);
    const chunks = db.collection("project_pdf_upload_parts");
    await chunks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    const key = hash(JSON.stringify([ownerId, uploadId, filename, total]));
    const count = Math.ceil(total / CHUNK);
    if (action === "chunk") {
      const index = Number(q.get("index"));
      if (!q.has("index") || !Number.isSafeInteger(index) || index < 0 || index >= count) fail(400, "INVALID_CHUNK_INDEX");
      const bytes = await readChunk(request, Math.min(CHUNK, total - index * CHUNK));
      const id = new Types.ObjectId(hash(`${key}:${index}`).slice(0, 24));
      const sha256 = hash(bytes);
      await chunks.updateOne({ _id: id }, { $setOnInsert: { key, index, sha256, bytes, expiresAt: new Date(Date.now() + TTL) } }, { upsert: true });
      if (!await chunks.findOne({ _id: id, key, sha256, expiresAt: { $gt: new Date() } }, { projection: { _id: 1 } })) fail(409, "CHUNK_CONFLICT");
      return reply({ success: true, data: { uploadId, index, count } });
    }
    if (q.has("index") || request.body) fail(400, "INVALID_COMPLETE_REQUEST");
    const storageId = new Types.ObjectId(hash(`pdf:${key}`).slice(0, 24));
    const files = db.collection("project_uploads.files");
    const existing = await files.findOne({ _id: storageId, "metadata.kind": "pdf", "metadata.ownerId": ownerId, "metadata.validationStatus": "verified", "metadata.scanStatus": "clean" });
    if (existing) return reply({ success: true, data: { storageId: storageId.toString(), fileName: filename, sizeBytes: total, sha256: existing.metadata.sha256 } });
    const parts = await chunks.find({ key, expiresAt: { $gt: new Date() } }, { promoteBuffers: true }).sort({ index: 1 }).limit(count + 1).toArray();
    if (parts.length !== count || parts.some((part, i) => part.index !== i || !Buffer.isBuffer(part.bytes) || part.bytes.length !== Math.min(CHUNK, total - i * CHUNK) || hash(part.bytes) !== part.sha256)) fail(409, "UPLOAD_INCOMPLETE");
    const bytes = Buffer.concat(parts.map(part => part.bytes as Buffer));
    await validatePdf(bytes);
    const sha256 = hash(bytes);
    const scan = await scanProjectUpload("pdf", bytes, sha256);
    if (scan !== "clean") {
      await quarantineProjectUpload(connection, { key, kind: "pdf", ownerId, fileName: filename, sizeBytes: total, sha256, reason: scan === "infected" ? "infected" : "scanner-unavailable" });
      fail(scan === "infected" ? 422 : 503, scan === "infected" ? "MALWARE_DETECTED" : "MALWARE_SCANNER_UNAVAILABLE");
    }
    const locks = db.collection("project_upload_locks");
    await locks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    try { await locks.insertOne({ _id: storageId, expiresAt: new Date(Date.now() + TTL) }); } catch { fail(409, "UPLOAD_FINALIZING"); }
    try {
      if (await authorize(request) !== ownerId) fail(403, "PROJECT_ACCESS_DENIED");
      const saved = await files.findOne({ _id: storageId, "metadata.ownerId": ownerId, "metadata.validationStatus": "verified", "metadata.scanStatus": "clean" });
      if (saved) return reply({ success: true, data: { storageId: storageId.toString(), fileName: filename, sizeBytes: total, sha256: saved.metadata.sha256 } });
      const stream = bucket.openUploadStreamWithId(storageId, filename, { metadata: { kind: "pdf", ownerId, contentType: "application/pdf", originalFilename: filename, sha256, validationStatus: "verified", scanStatus: "clean", scannedAt: new Date(), uploadedAt: new Date() } });
      try { await pipeline(Readable.from([bytes]), stream); } catch (error) { try { await stream.abort(); } catch {} try { await bucket.delete(storageId); } catch {} throw error; }
      await chunks.deleteMany({ key }).catch(() => undefined);
      return reply({ success: true, data: { storageId: storageId.toString(), fileName: filename, sizeBytes: total, sha256 } }, 201);
    } finally { await locks.deleteOne({ _id: storageId }).catch(() => undefined); }
  } catch (error) {
    if (isStudentAdminAuthError(error)) return createStudentAdminAuthErrorResponse(error, requestId);
    if (error instanceof UploadError) return reply({ success: false, code: error.code }, error.status);
    console.error("[project-pdf-upload]", requestId, error instanceof Error ? error.name : "UnknownError");
    return reply({ success: false, code: "UPLOAD_UNAVAILABLE" }, 503);
  }
}
