import "server-only";
import mongoose, { type Connection } from "mongoose";
import { GridFSBucket, ObjectId } from "mongodb";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createHash } from "node:crypto";

export interface GridFSUploadResult {
  fileId: string;
  filename: string;
  contentType: string;
  size: number;
}

export type GridFSMetadata = Record<string, unknown>;
export type ProjectFileKind = "pdf" | "zip";

export interface ProjectUploadResult extends GridFSUploadResult {
  sha256: string;
  validationStatus: "pending";
}

const LEGACY_BUCKET = "careerDocuments";
const PROJECT_BUCKET = "project_uploads";
const PROJECT_LIMITS = { pdf: 10 * 1024 * 1024, zip: 50 * 1024 * 1024 } as const;
const PROJECT_TYPES = { pdf: "application/pdf", zip: "application/zip" } as const;

export function getGridFSBucket(): GridFSBucket {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB database connection is not ready.");
  return new GridFSBucket(db, { bucketName: LEGACY_BUCKET });
}

export function getProjectGridFSBucket(connection: Connection): GridFSBucket {
  const db = connection.db;
  const expected = process.env.STUDENT_MONGODB_DATABASE || "cybernet_student";
  if (!db || connection.readyState !== 1 || connection === mongoose.connection || db.databaseName !== expected) {
    throw new Error("Student storage connection is not ready.");
  }
  return new GridFSBucket(db, { bucketName: PROJECT_BUCKET });
}

function normalizeFilename(filename: string, max = 255): string {
  if (typeof filename !== "string") throw new Error("Filename is required.");
  const cleaned = filename.trim().replace(/[\r\n]/g, "").replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "_");
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.length > max) throw new Error("Invalid filename.");
  return cleaned;
}

function normalizeContentType(value: string): string {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(normalized) ? normalized : "application/octet-stream";
}

export function isValidGridFSFileId(fileId: string): boolean {
  return typeof fileId === "string" && /^[a-f0-9]{24}$/i.test(fileId.trim());
}

export function toGridFSObjectId(fileId: string): ObjectId {
  if (!isValidGridFSFileId(fileId)) throw new Error("Invalid GridFS file ID.");
  return new ObjectId(fileId.trim());
}

async function writeFile(bucket: GridFSBucket, filename: string, buffer: Buffer, metadata: GridFSMetadata): Promise<string> {
  const stream = bucket.openUploadStream(filename, { metadata });
  try {
    await pipeline(Readable.from([buffer]), stream);
    return stream.id.toString();
  } catch (error) {
    try { await stream.abort(); } catch {}
    try { await bucket.delete(stream.id); } catch {}
    throw error;
  }
}

export async function uploadToGridFS(file: File, filename: string, metadata: GridFSMetadata = {}): Promise<GridFSUploadResult> {
  if (!(file instanceof File) || file.size < 1) throw new Error("A nonempty File is required.");
  const safeFilename = normalizeFilename(filename);
  const buffer = Buffer.from(await file.arrayBuffer());
  const contentType = normalizeContentType(file.type);
  const fileId = await writeFile(getGridFSBucket(), safeFilename, buffer, {
    ...metadata, contentType, originalFilename: safeFilename, uploadedAt: new Date()
  });
  return { fileId, filename: safeFilename, contentType, size: buffer.length };
}

export async function deleteFromGridFS(fileId: string): Promise<void> {
  await getGridFSBucket().delete(toGridFSObjectId(fileId));
}

function validateOwner(ownerId: string): void {
  if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128 || /[\x00-\x1f\x7f]/.test(ownerId)) throw new Error("Invalid storage owner.");
}

export async function stageProjectUpload(
  connection: Connection,
  input: { kind: ProjectFileKind; ownerId: string; projectId?: string; filename: string; buffer: Buffer }
): Promise<ProjectUploadResult> {
  const { kind, ownerId, projectId, buffer } = input;
  if (kind !== "pdf" && kind !== "zip") throw new Error("Unsupported project file type.");
  validateOwner(ownerId);
  if ((kind === "zip" || projectId !== undefined) && (!projectId || !/^[a-f0-9]{24}$/.test(projectId))) throw new Error("Invalid project ID.");
  const filename = normalizeFilename(input.filename, 180);
  if (!filename.toLowerCase().endsWith(`.${kind}`) || !Buffer.isBuffer(buffer) || buffer.length < 5 || buffer.length > PROJECT_LIMITS[kind]) throw new Error("Invalid project file.");
  if (kind === "pdf" && buffer.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("Invalid PDF signature.");
  if (kind === "zip" && buffer.readUInt32LE(0) !== 0x04034b50) throw new Error("Invalid ZIP signature.");
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const contentType = PROJECT_TYPES[kind];
  const fileId = await writeFile(getProjectGridFSBucket(connection), filename, buffer, {
    kind, ownerId, ...(projectId ? { projectId } : {}), contentType,
    originalFilename: filename, sha256, validationStatus: "pending", uploadedAt: new Date()
  });
  return { fileId, filename, contentType, size: buffer.length, sha256, validationStatus: "pending" };
}
