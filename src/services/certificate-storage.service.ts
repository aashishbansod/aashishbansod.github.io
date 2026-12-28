import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { Schema, type Connection, type Model } from "mongoose";
import { connectStudentDB } from "@/lib/db";
import { CERTIFICATE_LIMITS } from "@/models/Certificate";
import { CERTIFICATE_TEMPLATE_VERSION, type CertificatePdfResult } from "./certificate-pdf.service";
const MODEL_NAME = "CertificatePrivatePdf";
const COLLECTION = "certificate_private_pdfs";
const ID_PATTERN = /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/;
const MAX_BYTES = CERTIFICATE_LIMITS.MAX_PDF_BYTES;
const MAX_NEW_BYTES = Math.min(MAX_BYTES, 8 * 1024 * 1024);
const LEGACY_TEMPLATE_VERSIONS = new Set([3, CERTIFICATE_TEMPLATE_VERSION]);
const MAX_FORM_REVISIONS = CERTIFICATE_LIMITS.MAX_FORM_REVISIONS;
const OFFICIAL_ORIGIN = "https\://cncareers.me";
export class CertificateStorageError extends Error {
  constructor(public readonly code: string, message: string, public readonly statusCode: number) {
    super(message);
    this.name = "CertificateStorageError";
  }
}
interface StoredPdf {
  _id: string;
  certificateId: string;
  mainStudentId: string;
  pdfGenerationKey: string;
  pdfFormRevision: number;
  pdfTemplateVersion: number;
  pdfSha256: string;
  pdfFileName: string;
  pdfFileSize: number;
  pdfContentType: "application/pdf";
  bytes: Buffer;
  issueDate: Date;
  createdAt: Date;
}
export interface CertificateStorageReference {
  certificateId: string;
  mainStudentId: string;
  pdfStorageKey: string;
  pdfGenerationKey: string;
  pdfFormRevision: number;
  pdfTemplateVersion: number;
  pdfSha256: string;
  pdfFileName: string;
  pdfFileSize: number;
  pdfContentType: "application/pdf";
}
export interface CertificateStoredPdf extends CertificateStorageReference {
  bytes: Buffer;
  issueDate: Date;
  createdAt: Date;
}
const schema = new Schema<StoredPdf>({
  _id: { type: String, required: true, match: HASH_PATTERN },
  certificateId: { type: String, required: true, immutable: true, match: ID_PATTERN },
  mainStudentId: { type: String, required: true, immutable: true, match: OBJECT_ID_PATTERN },
  pdfGenerationKey: { type: String, required: true, immutable: true, match: HASH_PATTERN },
  pdfFormRevision: { type: Number, required: true, immutable: true, min: 1, validate: Number.isSafeInteger },
  pdfTemplateVersion: { type: Number, required: true, immutable: true, min: 1, validate: Number.isSafeInteger },
  pdfSha256: { type: String, required: true, immutable: true, match: HASH_PATTERN },
  pdfFileName: { type: String, required: true, immutable: true, maxlength: 120 },
  pdfFileSize: { type: Number, required: true, immutable: true, min: 100, max: MAX_BYTES, validate: Number.isSafeInteger },
  pdfContentType: { type: String, required: true, immutable: true, enum: ["application/pdf"] },
  bytes: { type: Buffer, required: true, immutable: true, select: false, validate: (value: Buffer) => Buffer.isBuffer(value) && value.length > 0 && value.length <= MAX_BYTES },
  issueDate: { type: Date, required: true, immutable: true },
  createdAt: { type: Date, required: true, immutable: true, default: Date.now },
}, { collection: COLLECTION, strict: "throw", versionKey: false, autoIndex: false, bufferCommands: false });
schema.pre("validate", function () {
  const reference = referenceOf(this);
  validateReference(reference);
  validateBytes(this.bytes, this.pdfFileSize, this.pdfSha256);
  if (!(this.issueDate instanceof Date) || !(this.createdAt instanceof Date) || !Number.isFinite(this.issueDate.getTime()) || !Number.isFinite(this.createdAt.getTime()) || this.issueDate.getTime() > this.createdAt.getTime() || this.createdAt.getTime() > Date.now()) fail("INVALID_STORAGE_METADATA", "Certificate storage metadata is invalid.", 409);
});
schema.pre("save", function () {
  if (!this.isNew) fail("IMMUTABLE_STORAGE", "Stored certificate PDFs cannot be modified.", 409);
});
schema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], function () {
  fail("IMMUTABLE_STORAGE", "Stored certificate PDFs cannot be modified or removed through this model.", 409);
});
const models = new WeakMap<Connection, Model<StoredPdf>>();
function fail(code: string, message: string, status = 400): never {
  throw new CertificateStorageError(code, message, status);
}
async function getModel(): Promise<Model<StoredPdf>> {
  const connection = await connectStudentDB();
  if (connection.readyState !== 1 || !connection.db) fail("STORAGE_UNAVAILABLE", "Certificate storage is unavailable.", 503);
  const cached = models.get(connection);
  if (cached) return cached;
  const model = (connection.models[MODEL_NAME] as Model<StoredPdf> | undefined) ?? connection.model<StoredPdf>(MODEL_NAME, schema);
  models.set(connection, model);
  return model;
}
function hash(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function equalHash(left: string, right: string): boolean {
  return typeof left === "string" && typeof right === "string" && HASH_PATTERN.test(left) && HASH_PATTERN.test(right) && timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}
function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}
function storageId(certificateId: string, mainStudentId: string, generationKey: string): string {
  if (typeof certificateId !== "string" || typeof mainStudentId !== "string" || typeof generationKey !== "string" || !ID_PATTERN.test(certificateId) || !OBJECT_ID_PATTERN.test(mainStudentId) || !HASH_PATTERN.test(generationKey)) fail("INVALID_STORAGE_IDENTITY", "Invalid certificate storage identity.");
  return hash(JSON.stringify([certificateId, mainStudentId, generationKey]));
}
function validateBytes(bytes: Buffer, size: number, sha256: string): void {
  if (!Buffer.isBuffer(bytes) || !positiveInteger(size) || size < 100 || size > MAX_BYTES || bytes.length !== size || !/^%PDF-(?:1\.[0-7]|2\.0)(?:\r\n|\r|\n)/.test(bytes.subarray(0, 16).toString("ascii")) || !/%%EOF[\x09\x0a\x0c\x0d\x20\x00]*$/.test(bytes.subarray(Math.max(0, size - 1024)).toString("latin1")) || !equalHash(hash(bytes), sha256)) fail("PDF_INTEGRITY_FAILED", "Certificate PDF integrity verification failed.", 409);
}
function validateReference(reference: CertificateStorageReference): string {
  if (!reference || typeof reference !== "object" || typeof reference.pdfSha256 !== "string") fail("INVALID_STORAGE_REFERENCE", "Invalid certificate storage reference.");
  const id = storageId(reference.certificateId, reference.mainStudentId, reference.pdfGenerationKey);
  if (reference.pdfStorageKey !== `certificates/${id}.pdf` || !HASH_PATTERN.test(reference.pdfSha256) || !positiveInteger(reference.pdfFormRevision) || reference.pdfFormRevision > MAX_FORM_REVISIONS || !LEGACY_TEMPLATE_VERSIONS.has(reference.pdfTemplateVersion) || !positiveInteger(reference.pdfFileSize) || reference.pdfFileSize < 100 || reference.pdfFileSize > MAX_BYTES || reference.pdfFileName !== `${reference.certificateId}.pdf` || reference.pdfContentType !== "application/pdf") fail("INVALID_STORAGE_REFERENCE", "Invalid certificate storage reference.");
  return id;
}
function referenceOf(record: StoredPdf): CertificateStorageReference {
  return {
    certificateId: record.certificateId,
    mainStudentId: record.mainStudentId,
    pdfStorageKey: `certificates/${record._id}.pdf`,
    pdfGenerationKey: record.pdfGenerationKey,
    pdfFormRevision: record.pdfFormRevision,
    pdfTemplateVersion: record.pdfTemplateVersion,
    pdfSha256: record.pdfSha256,
    pdfFileName: record.pdfFileName,
    pdfFileSize: record.pdfFileSize,
    pdfContentType: record.pdfContentType,
  };
}
async function readRecord(id: string, certificateId: string, mainStudentId: string): Promise<StoredPdf | null> {
  const model = await getModel();
  const record = await model.findOne({ _id: id, certificateId, mainStudentId }).select("+bytes").read("primary").readConcern("majority").maxTimeMS(8000).exec();
  if (!record) return null;
  if (!Buffer.isBuffer(record.bytes) || record.bytes.length > MAX_BYTES) fail("PDF_INTEGRITY_FAILED", "Certificate PDF integrity verification failed.", 409);
  return { ...record.toObject(), bytes: Buffer.from(record.bytes) };
}
function checkedRecord(record: StoredPdf): CertificateStoredPdf {
  const reference = referenceOf(record);
  validateReference(reference);
  validateBytes(record.bytes, reference.pdfFileSize, reference.pdfSha256);
  if (!(record.issueDate instanceof Date) || !Number.isFinite(record.issueDate.getTime()) || !(record.createdAt instanceof Date) || !Number.isFinite(record.createdAt.getTime()) || record.issueDate.getTime() > record.createdAt.getTime() || record.createdAt.getTime() > Date.now()) fail("INVALID_STORAGE_METADATA", "Certificate storage metadata is invalid.", 409);
  return { ...reference, bytes: Buffer.from(record.bytes), issueDate: new Date(record.issueDate.getTime()), createdAt: new Date(record.createdAt.getTime()) };
}
export async function storeCertificatePdf(input: { certificateId: string; mainStudentId: string; pdf: CertificatePdfResult }): Promise<CertificateStorageReference> {
  if (!input || typeof input !== "object" || !input.pdf || typeof input.pdf !== "object") fail("INVALID_STORAGE_INPUT", "Certificate PDF is required.");
  const { certificateId, mainStudentId, pdf } = input;
  if (pdf.pdfTemplateVersion !== CERTIFICATE_TEMPLATE_VERSION) fail("INVALID_TEMPLATE_VERSION", "Current certificate template required.", 409);
  if (pdf.mode !== "final") fail("PREVIEW_STORAGE_DENIED", "Preview PDFs cannot be stored as official certificates.");
  const id = storageId(certificateId, mainStudentId, pdf.pdfGenerationKey);
  const reference: CertificateStorageReference = { certificateId, mainStudentId, pdfStorageKey: `certificates/${id}.pdf`, pdfGenerationKey: pdf.pdfGenerationKey, pdfFormRevision: pdf.pdfFormRevision, pdfTemplateVersion: pdf.pdfTemplateVersion, pdfSha256: pdf.sha256, pdfFileName: pdf.fileName, pdfFileSize: pdf.fileSize, pdfContentType: pdf.contentType };
  validateReference(reference);
  if (!Buffer.isBuffer(pdf.bytes) || pdf.bytes.length > MAX_NEW_BYTES || pdf.fileSize > MAX_NEW_BYTES) fail("PDF_SIZE_INVALID", "Certificate PDF exceeds the email attachment limit.", 409);
  const expectedUrl = new URL("/certificate", OFFICIAL_ORIGIN);
  expectedUrl.searchParams.set("certificateId", certificateId);
  if (pdf.verificationUrl !== expectedUrl.toString()) fail("INVALID_VERIFICATION_URL", "Official certificate verification URL required.");
  const bytes = Buffer.from(pdf.bytes);
  validateBytes(bytes, reference.pdfFileSize, reference.pdfSha256);
  const now = Date.now();
  if (!(pdf.issueDate instanceof Date) || !Number.isFinite(pdf.issueDate.getTime()) || !(pdf.pdfGeneratedAt instanceof Date) || !Number.isFinite(pdf.pdfGeneratedAt.getTime()) || pdf.issueDate.getTime() > pdf.pdfGeneratedAt.getTime() || pdf.pdfGeneratedAt.getTime() > now || pdf.pdfTemplateVersion !== CERTIFICATE_TEMPLATE_VERSION || !positiveInteger(pdf.pdfFormRevision) || pdf.pdfFormRevision > MAX_FORM_REVISIONS) fail("INVALID_ISSUE_DATE", "Invalid certificate generation chronology.");
  const issueDate = new Date(pdf.issueDate.getTime());
  const model = await getModel();
  try {
    const record = new model({ _id: id, certificateId, mainStudentId, pdfGenerationKey: reference.pdfGenerationKey, pdfFormRevision: reference.pdfFormRevision, pdfTemplateVersion: reference.pdfTemplateVersion, pdfSha256: reference.pdfSha256, pdfFileName: reference.pdfFileName, pdfFileSize: reference.pdfFileSize, pdfContentType: reference.pdfContentType, bytes, issueDate });
    await record.save({ w: "majority", j: true, wtimeout: 10000 });
  } catch (error: unknown) {
    if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
  }
  const stored = await readRecord(id, certificateId, mainStudentId);
  if (!stored) fail("STORAGE_WRITE_UNCONFIRMED", "Certificate storage write could not be confirmed.", 503);
  const verified = checkedRecord(stored);
  if (verified.pdfStorageKey !== reference.pdfStorageKey || verified.pdfGenerationKey !== reference.pdfGenerationKey || verified.pdfFileName !== reference.pdfFileName || verified.pdfContentType !== reference.pdfContentType || verified.pdfFormRevision !== reference.pdfFormRevision || verified.pdfTemplateVersion !== reference.pdfTemplateVersion || verified.issueDate.getTime() !== issueDate.getTime() || verified.pdfFileSize !== reference.pdfFileSize || !equalHash(verified.pdfSha256, reference.pdfSha256)) fail("STORAGE_GENERATION_CONFLICT", "Certificate generation metadata conflicts with existing storage.", 409);
  return referenceOf(stored);
}
export async function readCertificatePdf(reference: CertificateStorageReference): Promise<CertificateStoredPdf> {
  const id = validateReference(reference);
  const record = await readRecord(id, reference.certificateId, reference.mainStudentId);
  if (!record) fail("PDF_NOT_FOUND", "Certificate PDF is unavailable.", 404);
  const verified = checkedRecord(record);
  if (verified.pdfGenerationKey !== reference.pdfGenerationKey || verified.pdfFormRevision !== reference.pdfFormRevision || verified.pdfTemplateVersion !== reference.pdfTemplateVersion || verified.pdfFileSize !== reference.pdfFileSize || verified.pdfFileName !== reference.pdfFileName || !equalHash(verified.pdfSha256, reference.pdfSha256)) fail("STORAGE_REFERENCE_MISMATCH", "Certificate PDF does not match the approved record.", 409);
  return verified;
}
export async function verifyCertificatePdfStorage(reference: CertificateStorageReference): Promise<CertificateStorageReference> {
  const { bytes, issueDate, createdAt, ...verified } = await readCertificatePdf(reference);
  void bytes;
  void issueDate;
  void createdAt;
  return verified;
}
export default Object.freeze({ storeCertificatePdf, readCertificatePdf, verifyCertificatePdfStorage });
