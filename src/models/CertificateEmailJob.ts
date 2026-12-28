import "server-only";
import { randomUUID } from "node:crypto";
import { Schema, type Connection, type HydratedDocument, type Model } from "mongoose";
import { connectStudentDB } from "@/lib/db";
import {
  CERTIFICATE_LIMITS,
  getCertificateEmailDeliveryKey,
  getCertificateEmailRetryDate,
} from "./Certificate";
export const CERTIFICATE_EMAIL_JOB_STATUSES = [
  "queued",
  "sending",
  "sent",
  "failed",
  "cancelled",
  "uncertain",
] as const;
export type CertificateEmailJobStatus =
  (typeof CERTIFICATE_EMAIL_JOB_STATUSES)[number];
const MODEL_NAME = "CertificateEmailJob";
const COLLECTION_NAME = "certificate_email_jobs";
const DATABASE_TIMEOUT_MS = 8000;
const LEASE_MS = 5 * 60 * 1000;
const MAX_PROVIDER_MESSAGE_ID = 250;
const MAX_ERROR_CODE = 80;
const MAX = CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS;
const ID = /^[a-f0-9]{24}$/;
const CERT =
  /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const EMAIL =
  /^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/;
const LEASE_ID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const DELIVERY_KEY =
  /^certificate:CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}:pdf:(?:[1-9]|[1-9][0-9]|100)$/;
const ERROR_CODE = /^[A-Z0-9_]{1,80}$/;
const CONTROL_CHARACTERS = /[\x00-\x1f\x7f]/;
function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}
function validEmail(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 3 || value.length > 254) {
    return false;
  }
  if (CONTROL_CHARACTERS.test(value) || !EMAIL.test(value)) {
    return false;
  }
  const at = value.lastIndexOf("@");
  if (at <= 0 || at > 64 || at === value.length - 1) {
    return false;
  }
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (
    !/^[A-Za-z0-9.!#$%&' *+/=?^_`{|}~-]+$/.test(local) ||
    local.includes(" ") ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    domain.length > 253 ||
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    domain.startsWith("-") ||
    domain.endsWith("-") ||
    domain.includes("..")
  ) {
    return false;
  }
  const labels = domain.split(".");
  return (
    labels.length >= 2 &&
    labels.every(
      (label) =>
        label.length >= 1 &&
        label.length <= 63 &&
        !label.startsWith("-") &&
        !label.endsWith("-") &&
        /^[A-Za-z0-9-]+$/.test(label),
    )
  );
}
function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}
function validProviderMessageId(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= MAX_PROVIDER_MESSAGE_ID &&
    !CONTROL_CHARACTERS.test(value)
  );
}
function duplicateKey(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}
function assertJobInput(input: CertificateEmailJobInput): void {
  if (
    !input ||
    typeof input !== "object" ||
    typeof input.certificateId !== "string" ||
    !CERT.test(input.certificateId) ||
    typeof input.mainStudentId !== "string" ||
    !ID.test(input.mainStudentId) ||
    typeof input.approvedBy !== "string" ||
    !ID.test(input.approvedBy) ||
    typeof input.pdfSha256 !== "string" ||
    !HASH.test(input.pdfSha256) ||
    !Number.isSafeInteger(input.pdfVersion) ||
    input.pdfVersion < 1 ||
    input.pdfVersion > 100 ||
    typeof input.recipient !== "string" ||
    !validEmail(normalizeEmail(input.recipient)) ||
    !validDate(input.approvedAt) ||
    input.approvedAt.getTime() > Date.now()
  ) {
    throw new Error("Invalid certificate email job input.");
  }
}
export interface CertificateEmailJobRecord {
  _id: string;
  certificateId: string;
  mainStudentId: string;
  pdfVersion: number;
  pdfSha256: string;
  recipient: string;
  approvedBy: string;
  approvedAt: Date;
  status: CertificateEmailJobStatus;
  attempts: number;
  nextRetryAt: Date | null;
  leaseId: string | null;
  leaseExpiresAt: Date | null;
  lastAttemptAt: Date | null;
  sentAt: Date | null;
  providerMessageId: string;
  lastErrorCode: string;
  createdAt: Date;
  updatedAt: Date;
}
export type CertificateEmailJobDocument =
  HydratedDocument<CertificateEmailJobRecord>;
export interface CertificateEmailJobInput {
  certificateId: string;
  mainStudentId: string;
  pdfVersion: number;
  pdfSha256: string;
  recipient: string;
  approvedBy: string;
  approvedAt: Date;
}
const schema = new Schema<CertificateEmailJobRecord>(
  {
    _id: {
      type: String,
      required: true,
      maxlength: 200,
      match: DELIVERY_KEY,
    },
    certificateId: {
      type: String,
      required: true,
      immutable: true,
      match: CERT,
    },
    mainStudentId: {
      type: String,
      required: true,
      immutable: true,
      match: ID,
    },
    pdfVersion: {
      type: Number,
      required: true,
      immutable: true,
      min: 1,
      max: 100,
      validate: Number.isSafeInteger,
    },
    pdfSha256: {
      type: String,
      required: true,
      immutable: true,
      match: HASH,
    },
    recipient: {
      type: String,
      required: true,
      immutable: true,
      maxlength: 254,
      validate: validEmail,
      select: false,
    },
    approvedBy: {
      type: String,
      required: true,
      immutable: true,
      match: ID,
    },
    approvedAt: {
      type: Date,
      required: true,
      immutable: true,
    },
    status: {
      type: String,
      enum: CERTIFICATE_EMAIL_JOB_STATUSES,
      required: true,
      default: "queued",
    },
    attempts: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: MAX,
      validate: Number.isSafeInteger,
    },
    nextRetryAt: {
      type: Date,
      default: null,
    },
    leaseId: {
      type: String,
      default: null,
      match: LEASE_ID,
      select: false,
    },
    leaseExpiresAt: {
      type: Date,
      default: null,
    },
    lastAttemptAt: {
      type: Date,
      default: null,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    providerMessageId: {
      type: String,
      default: "",
      maxlength: MAX_PROVIDER_MESSAGE_ID,
      select: false,
    },
    lastErrorCode: {
      type: String,
      default: "",
      maxlength: MAX_ERROR_CODE,
    },
  },
  {
    collection: COLLECTION_NAME,
    timestamps: true,
    strict: "throw",
    versionKey: "__v",
    autoIndex: false,
    bufferCommands: false,
    optimisticConcurrency: true,
  },
);
schema.index({ status: 1, nextRetryAt: 1, createdAt: 1 });
schema.index({ status: 1, leaseExpiresAt: 1 });
schema.index({ certificateId: 1, pdfVersion: 1 });
schema.index({ mainStudentId: 1, certificateId: 1, pdfVersion: -1 });
schema.index({ mainStudentId: 1, createdAt: -1 });
schema.pre("validate", function () {
  const now = Date.now();
  if (
    !CERT.test(this.certificateId) ||
    !Number.isSafeInteger(this.pdfVersion) ||
    this.pdfVersion < 1 ||
    this.pdfVersion > 100 ||
    this._id !==
      getCertificateEmailDeliveryKey(
        this.certificateId,
        this.pdfVersion,
      )
  ) {
    this.invalidate("_id", "Invalid delivery identity.");
  }
  if (!ID.test(this.mainStudentId)) {
    this.invalidate("mainStudentId", "Invalid student identity.");
  }
  if (!HASH.test(this.pdfSha256)) {
    this.invalidate("pdfSha256", "Invalid PDF identity.");
  }
  if (!ID.test(this.approvedBy)) {
    this.invalidate("approvedBy", "Invalid approval identity.");
  }
  if (
    !validDate(this.approvedAt) ||
    this.approvedAt.getTime() > now
  ) {
    this.invalidate("approvedAt", "Invalid approval date.");
  }
  if (!validEmail(this.recipient)) {
    this.invalidate("recipient", "Invalid certificate recipient.");
  }
  if (
    !Number.isSafeInteger(this.attempts) ||
    this.attempts < 0 ||
    this.attempts > MAX
  ) {
    this.invalidate("attempts", "Invalid delivery attempt count.");
  }
  const hasLeaseId =
    typeof this.leaseId === "string" && this.leaseId.length > 0;
  const hasLeaseExpiry = validDate(this.leaseExpiresAt);
  if (
    this.status === "sending"
      ? !hasLeaseId || !hasLeaseExpiry
      : hasLeaseId || this.leaseExpiresAt !== null
  ) {
    this.invalidate("leaseId", "Invalid delivery lease.");
  }
  if (
    this.status === "sending" &&
    (
      !LEASE_ID.test(this.leaseId ?? "") ||
      this.attempts < 1 ||
      !validDate(this.lastAttemptAt) ||
      !validDate(this.leaseExpiresAt) ||
      this.leaseExpiresAt.getTime() <=
        this.lastAttemptAt.getTime()
    )
  ) {
    this.invalidate("leaseExpiresAt", "Invalid lease window.");
  }
  if (
    this.status === "sent" &&
    (
      !validDate(this.sentAt) ||
      !validProviderMessageId(this.providerMessageId) ||
      !validDate(this.lastAttemptAt) ||
      this.sentAt.getTime() > now ||
      this.attempts < 1
    )
  ) {
    this.invalidate("sentAt", "Missing delivery evidence.");
  }
  if (
    this.status !== "sent" &&
    (this.sentAt !== null || this.providerMessageId !== "")
  ) {
    this.invalidate("sentAt", "Unexpected delivery evidence.");
  }
  if (
    this.status === "queued" &&
    (
      this.attempts !== 0 ||
      !validDate(this.nextRetryAt) ||
      this.lastAttemptAt !== null ||
      this.lastErrorCode !== ""
    )
  ) {
    this.invalidate("attempts", "Invalid queued job.");
  }
  if (
    this.status === "failed" &&
    (
      this.attempts < 1 ||
      !validDate(this.lastAttemptAt) ||
      !validDate(this.nextRetryAt) ||
      this.attempts >= MAX ||
      this.nextRetryAt.getTime() <= this.lastAttemptAt.getTime() ||
      !ERROR_CODE.test(this.lastErrorCode)
    )
  ) {
    this.invalidate("nextRetryAt", "Invalid retry state.");
  }
  if (
    (this.status === "sent" ||
      this.status === "cancelled" ||
      this.status === "uncertain") &&
    this.nextRetryAt !== null
  ) {
    this.invalidate("nextRetryAt", "Unexpected retry date.");
  }
  if (
    (this.status === "cancelled" ||
      this.status === "uncertain") &&
    (
      this.attempts < 1 ||
      !validDate(this.lastAttemptAt) ||
      !ERROR_CODE.test(this.lastErrorCode)
    )
  ) {
    this.invalidate("lastErrorCode", "Invalid terminal delivery state.");
  }
  if (
    this.lastErrorCode !== "" &&
    !ERROR_CODE.test(this.lastErrorCode)
  ) {
    this.invalidate("lastErrorCode", "Invalid delivery error code.");
  }
  if (
    this.lastAttemptAt !== null &&
    (!validDate(this.lastAttemptAt) || this.lastAttemptAt.getTime() > now)
  ) {
    this.invalidate("lastAttemptAt", "Invalid delivery attempt date.");
  }
  if (
    validDate(this.lastAttemptAt) &&
    validDate(this.approvedAt) &&
    this.lastAttemptAt.getTime() < this.approvedAt.getTime()
  ) {
    this.invalidate("lastAttemptAt", "Invalid delivery chronology.");
  }
  if (
    validDate(this.sentAt) &&
    validDate(this.lastAttemptAt) &&
    this.sentAt.getTime() < this.lastAttemptAt.getTime()
  ) {
    this.invalidate("sentAt", "Invalid delivery chronology.");
  }
});
schema.pre("save", function () {
  if (!this.isNew) throw new Error("Delivery records must be transitioned through the queue service.");
});

const cache = new WeakMap<
  Connection,
  Model<CertificateEmailJobRecord>
>();
export async function getCertificateEmailJobModel(): Promise<
  Model<CertificateEmailJobRecord>
> {
  const connection = await connectStudentDB();
  if (connection.readyState !== 1 || !connection.db) {
    throw new Error("Certificate email database unavailable.");
  }
  const cached = cache.get(connection);
  if (cached) {
    return cached;
  }
  const existing = connection.models[MODEL_NAME] as
    | Model<CertificateEmailJobRecord>
    | undefined;
  const model =
    existing ??
    connection.model<CertificateEmailJobRecord>(
      MODEL_NAME,
      schema,
    );
  cache.set(connection, model);
  return model;
}
export async function enqueueCertificateEmailJob(
  input: CertificateEmailJobInput,
): Promise<CertificateEmailJobDocument> {
  assertJobInput(input);
  const recipient = normalizeEmail(input.recipient);
  if (!validEmail(recipient)) {
    throw new Error("Invalid certificate recipient.");
  }
  const model = await getCertificateEmailJobModel();
  const key = getCertificateEmailDeliveryKey(
    input.certificateId,
    input.pdfVersion,
  );
  if (!DELIVERY_KEY.test(key)) {
    throw new Error("Invalid certificate delivery identity.");
  }
  const approvedAt = new Date(input.approvedAt.getTime());
  const now = new Date();
  const candidate = new model({
    _id: key,
    certificateId: input.certificateId,
    mainStudentId: input.mainStudentId,
    pdfVersion: input.pdfVersion,
    pdfSha256: input.pdfSha256,
    recipient,
    approvedBy: input.approvedBy,
    approvedAt,
    status: "queued",
    attempts: 0,
    nextRetryAt: now,
    leaseId: null,
    leaseExpiresAt: null,
    lastAttemptAt: null,
    sentAt: null,
    providerMessageId: "",
    lastErrorCode: "",
  });
  await candidate.validate();
  try {
    return await candidate.save({
      w: "majority",
      j: true,
      wtimeout: 10000,
    });
  } catch (error: unknown) {
    if (!duplicateKey(error)) {
      throw error;
    }
    const existing = await model
      .findById(key)
      .select("+recipient")
      .read("primary")
      .maxTimeMS(DATABASE_TIMEOUT_MS)
      .exec();
    if (
      !existing ||
      existing._id !== key ||
      existing.certificateId !== input.certificateId ||
      existing.pdfVersion !== input.pdfVersion ||
      existing.mainStudentId !== input.mainStudentId ||
      existing.pdfSha256 !== input.pdfSha256 ||
      existing.recipient !== recipient ||
      !ID.test(existing.approvedBy) ||
      !validDate(existing.approvedAt) || existing.approvedAt.getTime() > Date.now()
    ) {
      throw new Error(
        "Conflicting certificate delivery identity.",
      );
    }
    return existing;
  }
}
export async function claimCertificateEmailJob(): Promise<
  CertificateEmailJobDocument | null
> {
  const model = await getCertificateEmailJobModel();
  const now = new Date();
  const leaseId = randomUUID().toLowerCase();
  return model
    .findOneAndUpdate(
      {
        status: { $in: ["queued", "failed"] },
        nextRetryAt: { $type: "date", $lte: now },
        attempts: { $gte: 0, $lt: MAX },
        sentAt: null,
        providerMessageId: "",
        leaseId: null,
        leaseExpiresAt: null,
        approvedAt: { $type: "date", $lte: now },
        $or: [
          { status: "queued", attempts: 0, lastAttemptAt: null, lastErrorCode: "" },
          { status: "failed", attempts: { $gte: 1, $lt: MAX }, lastAttemptAt: { $type: "date", $lte: now }, lastErrorCode: { $regex: ERROR_CODE } },
        ],
      },
      {
        $set: {
          status: "sending",
          leaseId,
          leaseExpiresAt: new Date(
            now.getTime() + LEASE_MS,
          ),
          lastAttemptAt: now,
          nextRetryAt: null,
          lastErrorCode: "",
        },
        $inc: {
          attempts: 1,
          __v: 1,
        },
      },
      {
        new: true,
        sort: {
          nextRetryAt: 1,
          createdAt: 1,
        },
        runValidators: true,
        writeConcern: { w: "majority", j: true, wtimeout: 10000 },
      },
    )
    .select("+recipient +leaseId")
    .read("primary")
    .maxTimeMS(DATABASE_TIMEOUT_MS)
    .exec();
}
export async function settleCertificateEmailJob(input: {
  key: string;
  leaseId: string;
  outcome: "sent" | "retry" | "uncertain" | "cancelled";
  providerMessageId?: string;
  errorCode?: string;
}): Promise<boolean> {
  if (
    !input ||
    typeof input !== "object" ||
    typeof input.key !== "string" ||
    !DELIVERY_KEY.test(input.key) ||
    typeof input.leaseId !== "string" ||
    !LEASE_ID.test(input.leaseId) ||
    !["sent", "retry", "uncertain", "cancelled"].includes(
      input.outcome,
    ) ||
    (
      input.providerMessageId !== undefined &&
      typeof input.providerMessageId !== "string"
    ) ||
    (
      input.errorCode !== undefined &&
      (
        typeof input.errorCode !== "string" ||
        !ERROR_CODE.test(input.errorCode)
      )
    )
  ) {
    throw new Error("Invalid certificate settlement input.");
  }
  const model = await getCertificateEmailJobModel();
  const now = new Date();
  const job = await model
    .findOne({
      _id: input.key,
      status: "sending",
      leaseId: input.leaseId,
      leaseExpiresAt: { $gt: now },
    })
    .select("+leaseId")
    .read("primary")
    .maxTimeMS(DATABASE_TIMEOUT_MS)
    .exec();
  if (!job) {
    return false;
  }
  const messageId =
    input.providerMessageId?.trim() ?? "";
  if (
    input.outcome === "sent" &&
    !validProviderMessageId(messageId)
  ) {
    throw new Error("Invalid provider delivery evidence.");
  }
  if (
    input.outcome !== "sent" &&
    messageId !== ""
  ) {
    throw new Error("Unexpected provider delivery evidence.");
  }
  const requestedErrorCode =
    input.errorCode ??
    (
      input.outcome === "uncertain"
        ? "DELIVERY_OUTCOME_UNKNOWN"
        : input.outcome === "cancelled"
          ? "DELIVERY_CANCELLED"
          : "DELIVERY_FAILED"
    );
  if (
    input.outcome !== "sent" &&
    !ERROR_CODE.test(requestedErrorCode)
  ) {
    throw new Error("Invalid delivery error code.");
  }
  const canRetry =
    input.outcome === "retry" &&
    job.attempts < MAX;
  const status: CertificateEmailJobStatus =
    input.outcome === "sent"
      ? "sent"
      : input.outcome === "uncertain"
        ? "uncertain"
        : input.outcome === "cancelled"
          ? "cancelled"
          : canRetry
            ? "failed"
            : "cancelled";
  const errorCode =
    status === "sent"
      ? ""
      : input.outcome === "retry" && !canRetry
        ? "MAX_DELIVERY_ATTEMPTS_REACHED"
        : requestedErrorCode;
  const retryAt =
    status === "failed"
      ? getCertificateEmailRetryDate(
          job.attempts,
          now,
        )
      : null;
  if (
    status === "failed" &&
    (
      !validDate(retryAt) ||
      retryAt.getTime() <= now.getTime()
    )
  ) {
    throw new Error("Invalid certificate retry schedule.");
  }
  const result = await model
    .updateOne(
      {
        _id: input.key,
        status: "sending",
        leaseId: input.leaseId,
        leaseExpiresAt: { $gt: new Date() },
        attempts: job.attempts,
        pdfSha256: job.pdfSha256,
        pdfVersion: job.pdfVersion,
        sentAt: null,
        providerMessageId: "",
      },
      {
        $set: {
          status,
          nextRetryAt: retryAt,
          leaseId: null,
          leaseExpiresAt: null,
          sentAt: status === "sent" ? now : null,
          providerMessageId:
            status === "sent" ? messageId : "",
          lastErrorCode: errorCode,
        },
        $inc: {
          __v: 1,
        },
      },
      {
        runValidators: true,
        writeConcern: { w: "majority", j: true, wtimeout: 10000 },
      },
    )
    .maxTimeMS(DATABASE_TIMEOUT_MS)
    .exec();
  return result.modifiedCount === 1;
}
export async function recoverExpiredCertificateEmailJobs(): Promise<number> {
  const model = await getCertificateEmailJobModel();
  const now = new Date();
  const result = await model
    .updateMany(
      {
        status: "sending",
        sentAt: null,
        providerMessageId: "",
        $or: [
          {
            leaseExpiresAt: {
              $lte: now,
            },
          },
          {
            leaseExpiresAt: null,
          },
          {
            leaseId: null,
          },
        ],
      },
      {
        $set: {
          status: "uncertain",
          leaseId: null,
          leaseExpiresAt: null,
          nextRetryAt: null,
          sentAt: null,
          providerMessageId: "",
          lastErrorCode: "DELIVERY_OUTCOME_UNKNOWN",
        },
        $inc: {
          __v: 1,
        },
      },
      {
        runValidators: true,
        writeConcern: { w: "majority", j: true, wtimeout: 10000 },
      },
    )
    .maxTimeMS(DATABASE_TIMEOUT_MS)
    .exec();
  return result.modifiedCount;
}
export default getCertificateEmailJobModel;
