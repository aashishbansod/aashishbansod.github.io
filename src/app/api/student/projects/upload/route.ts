import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Types } from "mongoose";
import { connectStudentDB } from "@/lib/student-db";
import { getProjectGridFSBucket } from "@/lib/gridfs";
import { scanProjectUpload, quarantineProjectUpload } from "@/services/project-malware-scanner";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken } from "@/lib/auth";
import { getStudentProject } from "@/services/project.service";
import { assertStudentAdminRequestOrigin } from "@/lib/student-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CHUNK = 2 * 1024 * 1024;
const MAX = 50 * 1024 * 1024;
const TTL = 3600000;
class UploadError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
function fail(status: number, code: string): never { throw new UploadError(status, code); }
function digest(value: Buffer | string) { return createHash("sha256").update(value).digest("hex"); }
function crc32(data: Buffer) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function validateZip(data: Buffer) {
  const bad = () => fail(400, "INVALID_ZIP");
  if (data.length < 22 || data.readUInt32LE(0) !== 0x04034b50) bad();
  let end = data.length - 22;
  const floor = Math.max(0, end - 65535);
  while (end >= floor && (data.readUInt32LE(end) !== 0x06054b50 || end + 22 + data.readUInt16LE(end + 20) !== data.length)) end--;
  if (end < floor) bad();
  const count = data.readUInt16LE(end + 10);
  const start = data.readUInt32LE(end + 16);
  if (!count || count > 2000 || data.readUInt16LE(end + 4) || data.readUInt16LE(end + 6) || data.readUInt16LE(end + 8) !== count || start + data.readUInt32LE(end + 12) !== end) bad();
  let cursor = start, expanded = 0;
  const names = new Set<string>();
  const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || data.readUInt32LE(cursor) !== 0x02014b50) bad();
    const flags = data.readUInt16LE(cursor + 8), method = data.readUInt16LE(cursor + 10);
    const crc = data.readUInt32LE(cursor + 16), compressed = data.readUInt32LE(cursor + 20), size = data.readUInt32LE(cursor + 24);
    const n = data.readUInt16LE(cursor + 28), extra = data.readUInt16LE(cursor + 30), comment = data.readUInt16LE(cursor + 32);
    const offset = data.readUInt32LE(cursor + 42);
    const mode = data.readUInt32LE(cursor + 38) >>> 16;
    if (flags & ~0x806 || ![0, 8].includes(method) || data.readUInt16LE(cursor + 34) || ((mode & 0xf000) !== 0 && ![0x4000, 0x8000].includes(mode & 0xf000)) || cursor + 46 + n + extra + comment > end || !n) bad();
    const raw = data.subarray(cursor + 46, cursor + 46 + n);
    const name = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    const key = name.normalize("NFKC").toLowerCase().replace(/\/$/, "");
    if (!key || /[\\:\x00-\x1f\x7f]/.test(key) || key.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part)) || names.has(key)) bad();
    names.add(key);
    if (offset + 30 > start || data.readUInt32LE(offset) !== 0x04034b50 || data.readUInt16LE(offset + 6) !== flags || data.readUInt16LE(offset + 8) !== method || data.readUInt32LE(offset + 14) !== crc || data.readUInt32LE(offset + 18) !== compressed || data.readUInt32LE(offset + 22) !== size || data.readUInt16LE(offset + 26) !== n) bad();
    const body = offset + 30 + n + data.readUInt16LE(offset + 28);
    if (body + compressed > start || !data.subarray(offset + 30, offset + 30 + n).equals(raw)) bad();
    expanded += size;
    if (expanded > 150 * 1024 * 1024 || size > MAX || size > Math.max(1024 * 1024, compressed * 200)) bad();
    const bytes = data.subarray(body, body + compressed);
    let plain: Buffer;
    try { plain = method === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: Math.max(1, size) }); } catch { return bad(); }
    if (plain.length !== size || crc32(plain) !== crc || (name.endsWith("/") && size !== 0)) bad();
    ranges.push([offset, body + compressed]);
    cursor += 46 + n + extra + comment;
  }
  ranges.sort((a, b) => a[0] - b[0]);
  if (cursor !== end || ranges[0][0] !== 0 || ranges.some((r, i) => i > 0 && r[0] !== ranges[i - 1][1]) || ranges[ranges.length - 1][1] !== start) bad();
}
async function readChunk(request: NextRequest, expected: number) {
  if (!request.body || request.headers.get("content-type") !== "application/octet-stream" || request.headers.get("content-encoding")) fail(415, "INVALID_CONTENT_TYPE");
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
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  const reply = (data: object, status = 200) => NextResponse.json({ ...data, requestId }, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  try {
    assertStudentAdminRequestOrigin(request);
    const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
    const session = cookies.length === 1 ? verifyAccessToken(cookies[0].value) : null;
    if (!session || session.role !== "student" || session.sessionType !== "student-dashboard" || !/^[a-f0-9]{24}$/i.test(session.sub)) fail(401, "UNAUTHORIZED");
    const q = request.nextUrl.searchParams;
    const projectId = q.get("projectId") ?? "", uploadId = q.get("uploadId") ?? "", action = q.get("action");
    const filename = q.get("filename") ?? "", total = Number(q.get("size"));
    if (!/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(projectId) || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(uploadId) || !/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,175}\.zip$/i.test(filename) || !Number.isSafeInteger(total) || total < 22 || total > MAX || !["chunk", "complete"].includes(action ?? "")) fail(400, "INVALID_UPLOAD");
    const detail = await getStudentProject(request, projectId);
    if (!detail.project.access.canSubmit || (detail.submission && detail.submission.status !== "rejected")) fail(403, "SUBMISSION_NOT_OPEN");
    const connection = await connectStudentDB();
    const db = connection.db;
    if (!db) fail(503, "STORAGE_UNAVAILABLE");
    const chunks = db.collection("project_upload_parts");
    await chunks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    const key = digest(`${session.sub}:${projectId}:${uploadId}:${filename}:${total}`);
    const count = Math.ceil(total / CHUNK);
    if (action === "chunk") {
      const index = Number(q.get("index"));
      if (!q.has("index") || !Number.isSafeInteger(index) || index < 0 || index >= count) fail(400, "INVALID_CHUNK_INDEX");
      const bytes = await readChunk(request, Math.min(CHUNK, total - index * CHUNK));
      const id = new Types.ObjectId(digest(`${key}:${index}`).slice(0, 24));
      const hash = digest(bytes);
      await chunks.updateOne({ _id: id }, { $setOnInsert: { key, index, hash, bytes, expiresAt: new Date(Date.now() + TTL) } }, { upsert: true });
      const saved = await chunks.findOne({ _id: id, key, hash, expiresAt: { $gt: new Date() } }, { projection: { _id: 1 } });
      if (!saved) fail(409, "CHUNK_CONFLICT");
      return reply({ success: true, data: { uploadId, index, count } });
    }
    const bucket = getProjectGridFSBucket(connection);
    const files = db.collection("project_uploads.files");
    const storageId = new Types.ObjectId(digest(`file:${key}`).slice(0, 24));
    const existing = await files.findOne({ _id: storageId, "metadata.ownerId": session.sub, "metadata.projectId": projectId, "metadata.validationStatus": "verified", "metadata.scanStatus": "clean" });
    if (existing) return reply({ success: true, data: { storageId: storageId.toString(), filename, size: total } });
    const parts = await chunks.find({ key, expiresAt: { $gt: new Date() } }, { promoteBuffers: true }).sort({ index: 1 }).limit(count + 1).toArray();
    if (parts.length !== count || parts.some((part, i) => part.index !== i || !Buffer.isBuffer(part.bytes) || part.bytes.length !== Math.min(CHUNK, total - i * CHUNK) || digest(part.bytes) !== part.hash)) fail(409, "UPLOAD_INCOMPLETE");
    const archive = Buffer.concat(parts.map(part => part.bytes as Buffer));
    try { validateZip(archive); } catch { fail(400, "INVALID_OR_UNSUPPORTED_ZIP"); }
    const sha256 = digest(archive);
    const scan = await scanProjectUpload("zip", archive, sha256);
    if (scan !== "clean") {
      await quarantineProjectUpload(connection, { key, kind: "zip", ownerId: session.sub, projectId, fileName: filename, sizeBytes: total, sha256, reason: scan === "infected" ? "infected" : "scanner-unavailable" });
      fail(scan === "infected" ? 422 : 503, scan === "infected" ? "MALWARE_DETECTED" : "MALWARE_SCANNER_UNAVAILABLE");
    }
    const locks = db.collection("project_upload_locks");
    await locks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    try { await locks.insertOne({ _id: storageId, expiresAt: new Date(Date.now() + TTL) }); } catch { fail(409, "UPLOAD_FINALIZING"); }
    try {
      const current = await getStudentProject(request, projectId);
      if (!current.project.access.canSubmit || (current.submission && current.submission.status !== "rejected")) fail(403, "SUBMISSION_NOT_OPEN");
      const stream = bucket.openUploadStreamWithId(storageId, filename, { metadata: { kind: "zip", ownerId: session.sub, projectId, contentType: "application/zip", originalFilename: filename, sha256, validationStatus: "verified", scanStatus: "clean", scannedAt: new Date(), uploadedAt: new Date() } });
      try { await pipeline(Readable.from([archive]), stream); } catch (error) { try { await stream.abort(); } catch {} try { await bucket.delete(storageId); } catch {} throw error; }
      await chunks.deleteMany({ key }).catch(() => undefined);
      return reply({ success: true, data: { storageId: storageId.toString(), filename, size: total } }, 201);
    } finally { await locks.deleteOne({ _id: storageId }).catch(() => undefined); }
  } catch (error) {
    if (error instanceof UploadError) return reply({ success: false, code: error.code }, error.status);
    if (error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500) return reply({ success: false, code: "PROJECT_ACCESS_DENIED" }, error.statusCode);
    console.error("[project-upload]", requestId, error instanceof Error ? error.name : "UnknownError");
    return reply({ success: false, code: "UPLOAD_UNAVAILABLE" }, 503);
  }
}
