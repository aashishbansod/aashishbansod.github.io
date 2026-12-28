import "server-only";
import {
  Schema,
  type Connection,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from "mongoose";
import { getStudentConnection } from "@/lib/student-db";
const COLLECTION_NAME = "internship_invitation_email_jobs";
const MODEL_NAME = "InvitationEmailJob";
export const INVITATION_EMAIL_JOB_VERSION = 1 as const;
export const INVITATION_EMAIL_FLOW_VERSION = 2 as const;
export const INVITATION_PLAN_POLICY_VERSION = 3 as const;
export const INVITATION_EMAIL_TEMPLATE = "INTERNSHIP_APPLICATION_OPEN" as const;
export const INVITATION_EMAIL_JOB_STATUSES = [
  "queued",
  "processing",
  "sent",
  "failed",
  "uncertain",
  "suppressed",
] as const;
export type InvitationEmailJobStatus =
  (typeof INVITATION_EMAIL_JOB_STATUSES)[number];
export const INVITATION_EMAIL_PROVIDER_STATUSES = [
  "pending",
  "accepted",
  "rejected",
  "rate-limited",
  "temporary-failure",
  "uncertain",
] as const;
export type InvitationEmailProviderStatus =
  (typeof INVITATION_EMAIL_PROVIDER_STATUSES)[number];
export const INVITATION_EMAIL_JOB_LIMITS = Object.freeze({
  MAX_ATTEMPTS: 5,
  DEFAULT_MAX_ATTEMPTS: 4,
  LEASE_SECONDS: 90,
  MAX_LEASE_SECONDS: 300,
  MAX_ERROR_MESSAGE_LENGTH: 1000,
  MAX_PROVIDER_MESSAGE_ID_LENGTH: 256,
  MAX_ADMIN_ID_LENGTH: 40,
  MAX_CAMPAIGN_ID_LENGTH: 200,
  MAX_BATCH_ID_LENGTH: 200,
  MAX_DISPATCH_ID_LENGTH: 200,
  MAX_IDEMPOTENCY_KEY_LENGTH: 256,
});
const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const ADMIN_ID_PATTERN = /^[A-Z0-9][A-Z0-9_-]*$/;
const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,255}$/;
const HEX_64_PATTERN = /^[a-f0-9]{64}$/i;
function normalizeText(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFKC").replace(/\u0000/g, "").trim()
    : "";
}
function normalizeEmail(value: unknown): string {
  return normalizeText(value).toLowerCase();
}
function normalizeAdminId(value: unknown): string {
  return normalizeText(value).toUpperCase();
}
function isValidDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}
function isHistoricalDate(value: unknown, now = Date.now()): value is Date {
  return isValidDate(value) && value.getTime() <= now;
}
function isValidEmail(value: unknown): boolean {
  const email = normalizeEmail(value);
  if (
    email.length < 5 ||
    email.length > 254 ||
    /[\u0000-\u0020\u007f]/.test(email) ||
    !EMAIL_PATTERN.test(email)
  ) {
    return false;
  }
  const at = email.lastIndexOf("@");
  if (at <= 0) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return (
    local.length <= 64 &&
    !local.includes("..") && !local.startsWith(".") && !local.endsWith(".") &&
    domain.length <= 253 &&
    domain.split(".").every((label) => label.length >= 1 && label.length <= 63)
  );
}
function nullableDate(index = false) {
  return {
    type: Date,
    default: null,
    index,
    validate: {
      validator: (value: unknown) => value == null || isValidDate(value),
      message: "Invalid date value.",
    },
  };
}
function optionalText(maxlength: number) {
  return {
    type: String,
    trim: true,
    default: "",
    maxlength,
    set: normalizeText,
  };
}
function nonNegativeInteger(max = Number.MAX_SAFE_INTEGER) {
  return {
    type: Number,
    default: 0,
    min: 0,
    max,
    validate: {
      validator: Number.isSafeInteger,
      message: "Value must be a valid whole number.",
    },
  };
}
const AuthorizationSnapshotSchema = new Schema(
  {
    adminId: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 4,
      maxlength: INVITATION_EMAIL_JOB_LIMITS.MAX_ADMIN_ID_LENGTH,
      match: ADMIN_ID_PATTERN,
      immutable: true,
      set: normalizeAdminId,
    },
    mainAdminApproved: {
      type: Boolean,
      required: true,
      immutable: true,
    },
    canManageEmailCenter: {
      type: Boolean,
      required: true,
      immutable: true,
    },
    canSendInternshipInvitations: {
      type: Boolean,
      required: true,
      immutable: true,
    },
    sessionVersion: {
      ...nonNegativeInteger(),
      required: true,
      immutable: true,
    },
    permissionsVersion: {
      type: Number,
      required: true,
      min: 1,
      immutable: true,
      validate: {
        validator: Number.isSafeInteger,
        message: "Invalid permissions version.",
      },
    },
    issuedAt: {
      type: Date,
      required: true,
      immutable: true,
      validate: {
        validator: isValidDate,
        message: "Invalid authorization issue timestamp.",
      },
    },
  },
  {
    _id: false,
    strict: "throw",
    minimize: false,
  },
);
const ProviderSchema = new Schema(
  {
    name: {
      type: String,
      enum: ["resend"],
      default: "resend",
      required: true,
      immutable: true,
    },
    status: {
      type: String,
      enum: INVITATION_EMAIL_PROVIDER_STATUSES,
      default: "pending",
      required: true,
      index: true,
    },
    messageId: {
      type: String,
      trim: true,
      default: "",
      maxlength: INVITATION_EMAIL_JOB_LIMITS.MAX_PROVIDER_MESSAGE_ID_LENGTH,
    },
    httpStatus: {
      type: Number,
      default: null,
      min: 100,
      max: 599,
      validate: {
        validator: (value: unknown) =>
          value == null ||
          (typeof value === "number" &&
            Number.isSafeInteger(value) &&
            value >= 100 &&
            value <= 599),
        message: "Invalid provider HTTP status.",
      },
    },
    acceptedAt: nullableDate(),
    lastResponseAt: nullableDate(),
  },
  {
    _id: false,
    strict: "throw",
    minimize: false,
  },
);
const FailureSchema = new Schema(
  {
    code: optionalText(120),
    message: optionalText(
      INVITATION_EMAIL_JOB_LIMITS.MAX_ERROR_MESSAGE_LENGTH,
    ),
    failedAt: nullableDate(),
    retryable: {
      type: Boolean,
      default: false,
    },
  },
  {
    _id: false,
    strict: "throw",
    minimize: false,
  },
);
const InvitationEmailJobSchema = new Schema(
  {
    jobVersion: {
      type: Number,
      enum: [INVITATION_EMAIL_JOB_VERSION],
      default: INVITATION_EMAIL_JOB_VERSION,
      required: true,
      immutable: true,
    },
    flowVersion: {
      type: Number,
      enum: [INVITATION_EMAIL_FLOW_VERSION],
      default: INVITATION_EMAIL_FLOW_VERSION,
      required: true,
      immutable: true,
    },
    planPolicyVersion: {
      type: Number,
      enum: [INVITATION_PLAN_POLICY_VERSION],
      default: INVITATION_PLAN_POLICY_VERSION,
      required: true,
      immutable: true,
    },
    template: {
      type: String,
      enum: [INVITATION_EMAIL_TEMPLATE],
      default: INVITATION_EMAIL_TEMPLATE,
      required: true,
      immutable: true,
    },
    batchId: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      maxlength: INVITATION_EMAIL_JOB_LIMITS.MAX_BATCH_ID_LENGTH,
      match: SAFE_IDENTIFIER_PATTERN,
      immutable: true,
      index: true,
      set: normalizeText,
    },
    requestId: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      maxlength: INVITATION_EMAIL_JOB_LIMITS.MAX_BATCH_ID_LENGTH,
      match: SAFE_IDENTIFIER_PATTERN,
      immutable: true,
      index: true,
      set: normalizeText,
    },
    dispatchId: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      maxlength: INVITATION_EMAIL_JOB_LIMITS.MAX_DISPATCH_ID_LENGTH,
      match: SAFE_IDENTIFIER_PATTERN,
      immutable: true,
      unique: true,
      set: normalizeText,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      minlength: 16,
      maxlength: INVITATION_EMAIL_JOB_LIMITS.MAX_IDEMPOTENCY_KEY_LENGTH,
      immutable: true,
      unique: true,
      set: normalizeText,
    },
    campaignId: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      maxlength: INVITATION_EMAIL_JOB_LIMITS.MAX_CAMPAIGN_ID_LENGTH,
      match: SAFE_IDENTIFIER_PATTERN,
      immutable: true,
      index: true,
      set: normalizeText,
    },
    recipientEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      immutable: true,
      index: true,
      set: normalizeEmail,
      validate: {
        validator: isValidEmail,
        message: "Invalid recipient email address.",
      },
    },
    recipientName: {
      type: String,
      trim: true,
      default: "",
      maxlength: 80,
      immutable: true,
      set: (value: unknown) =>
        normalizeText(value)
          .replace(/[\r\n\t]+/g, " ")
          .replace(/\s{2,}/g, " ")
          .slice(0, 80),
    },
    recipientHash: {
      type: String,
      required: true,
      lowercase: true,
      immutable: true,
      match: HEX_64_PATTERN,
      index: true,
    },
    authorization: {
      type: AuthorizationSnapshotSchema,
      required: true,
      immutable: true,
    },
    consentConfirmed: {
      type: Boolean,
      required: true,
      immutable: true,
      validate: {
        validator: (value: boolean) => value === true,
        message: "Recipient communication consent is required.",
      },
    },
    status: {
      type: String,
      enum: INVITATION_EMAIL_JOB_STATUSES,
      default: "queued",
      required: true,
      index: true,
    },
    active: {
      type: Boolean,
      default: false,
      required: true,
      index: true,
    },
    priority: {
      type: Number,
      default: 100,
      min: 0,
      max: 1000,
      validate: {
        validator: Number.isSafeInteger,
        message: "Invalid job priority.",
      },
      index: true,
    },
    attempts: nonNegativeInteger(INVITATION_EMAIL_JOB_LIMITS.MAX_ATTEMPTS),
    maxAttempts: {
      type: Number,
      default: INVITATION_EMAIL_JOB_LIMITS.DEFAULT_MAX_ATTEMPTS,
      min: 1,
      max: INVITATION_EMAIL_JOB_LIMITS.MAX_ATTEMPTS,
      validate: {
        validator: Number.isSafeInteger,
        message: "Invalid maximum attempt count.",
      },
    },
    nextAttemptAt: {
      type: Date,
      default: Date.now,
      required: true,
      index: true,
      validate: {
        validator: isValidDate,
        message: "Invalid next-attempt timestamp.",
      },
    },
    leaseId: {
      type: String,
      trim: true,
      default: "",
      maxlength: 200,
      set: normalizeText,
    },
    leaseAcquiredAt: nullableDate(),
    leaseExpiresAt: {
      ...nullableDate(),
      index: true,
    },
    processingStartedAt: nullableDate(),
    lastAttemptAt: nullableDate(),
    sentAt: nullableDate(),
    completedAt: nullableDate(),
    suppressedAt: nullableDate(),
    suppressionReason: optionalText(500),
    provider: {
      type: ProviderSchema,
      default: () => ({}),
      required: true,
    },
    failure: {
      type: FailureSchema,
      default: () => ({}),
      required: true,
    },
    createdBy: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 4,
      maxlength: INVITATION_EMAIL_JOB_LIMITS.MAX_ADMIN_ID_LENGTH,
      match: ADMIN_ID_PATTERN,
      immutable: true,
      set: normalizeAdminId,
    },
    updatedBy: optionalText(120),
  },
  {
    timestamps: true,
    collection: COLLECTION_NAME,
    strict: "throw",
    versionKey: false,
    minimize: false,
    autoIndex: process.env.NODE_ENV !== "production",
  },
);
InvitationEmailJobSchema.pre("validate", function (
  this: HydratedDocument<InferSchemaType<typeof InvitationEmailJobSchema>>,
) {
  const now = Date.now();
  if (
    !this.authorization ||
    this.authorization.adminId !== this.createdBy ||
    this.authorization.mainAdminApproved !== true ||
    this.authorization.canManageEmailCenter !== true ||
    this.authorization.canSendInternshipInvitations !== true ||
    !Number.isSafeInteger(this.authorization.permissionsVersion) ||
    this.authorization.permissionsVersion < 1 ||
    !isHistoricalDate(this.authorization.issuedAt, now)
  ) {
    this.invalidate(
      "authorization",
      "A valid Main Admin-approved invitation authorization snapshot is required.",
    );
  }
  if (!Number.isSafeInteger(this.attempts) || !Number.isSafeInteger(this.maxAttempts) || this.attempts > this.maxAttempts) {
    this.invalidate("attempts", "Attempt count exceeds the configured limit.");
  }
  if (this.status === "queued") {
    if (this.attempts >= this.maxAttempts) this.invalidate("attempts", "Queued job has exhausted its attempts.");
    if (
      this.leaseId ||
      this.leaseAcquiredAt != null ||
      this.leaseExpiresAt != null
    ) {
      this.invalidate("leaseId", "Queued jobs cannot hold an active lease.");
    }
    if (this.completedAt != null || this.sentAt != null) {
      this.invalidate("completedAt", "Queued jobs cannot be completed.");
    }
  }
  if (this.status === "processing") {
    if (
      !this.active ||
      !this.leaseId ||
      !isValidDate(this.leaseAcquiredAt) ||
      !isValidDate(this.leaseExpiresAt) ||
      this.leaseExpiresAt.getTime() <= this.leaseAcquiredAt.getTime() ||
      this.leaseExpiresAt.getTime() - this.leaseAcquiredAt.getTime() >
        INVITATION_EMAIL_JOB_LIMITS.MAX_LEASE_SECONDS * 1000 ||
      !isValidDate(this.processingStartedAt)
    ) {
      this.invalidate(
        "leaseExpiresAt",
        "Processing jobs require a valid bounded worker lease.",
      );
    }
    if (this.completedAt != null || this.sentAt != null) {
      this.invalidate(
        "completedAt",
        "Processing jobs cannot already be completed.",
      );
    }
  }
  if (this.status === "sent") {
    if (
      !isHistoricalDate(this.sentAt, now) ||
      !isHistoricalDate(this.completedAt, now) ||
      this.provider.status !== "accepted" ||
      !normalizeText(this.provider.messageId) ||
      !isHistoricalDate(this.provider.acceptedAt, now)
    ) {
      this.invalidate(
        "status",
        "Sent jobs require a verified provider acceptance record.",
      );
    }
  }
  if (this.status === "failed") {
    if (
      !isHistoricalDate(this.completedAt, now) ||
      !normalizeText(this.failure.code) ||
      !normalizeText(this.failure.message) ||
      !isHistoricalDate(this.failure.failedAt, now) ||
      this.failure.retryable === true
    ) {
      this.invalidate(
        "status",
        "Failed jobs require a final non-retryable failure record.",
      );
    }
  }
  if (this.status === "uncertain") {
    if (
      !isHistoricalDate(this.completedAt, now) ||
      !normalizeText(this.failure.code) ||
      !normalizeText(this.failure.message) ||
      !isHistoricalDate(this.failure.failedAt, now) ||
      this.failure.retryable === true ||
      this.provider.status !== "uncertain"
    ) {
      this.invalidate(
        "status",
        "Uncertain jobs require a terminal uncertain provider outcome.",
      );
    }
  }
  if (this.status === "suppressed") {
    if (
      !isHistoricalDate(this.suppressedAt, now) ||
      !isHistoricalDate(this.completedAt, now) ||
      !normalizeText(this.suppressionReason)
    ) {
      this.invalidate(
        "status",
        "Suppressed jobs require a suppression reason and timestamp.",
      );
    }
  }
  if (
    ["sent", "failed", "uncertain", "suppressed"].includes(this.status) &&
    (this.leaseId ||
      this.leaseAcquiredAt != null ||
      this.leaseExpiresAt != null)
  ) {
    this.invalidate(
      "leaseId",
      "Terminal jobs cannot retain a worker lease.",
    );
  }
  if (["sent", "failed", "uncertain", "suppressed"].includes(this.status) && this.active) this.invalidate("active", "Terminal jobs cannot remain active.");
  if (this.status !== "sent" && (this.sentAt != null || this.provider.acceptedAt != null || this.provider.status === "accepted")) this.invalidate("provider", "Unexpected acceptance evidence.");
  const historicalDates = [
    ["leaseAcquiredAt", this.leaseAcquiredAt],
    ["processingStartedAt", this.processingStartedAt],
    ["lastAttemptAt", this.lastAttemptAt],
    ["sentAt", this.sentAt],
    ["completedAt", this.completedAt],
    ["suppressedAt", this.suppressedAt],
    ["provider.acceptedAt", this.provider.acceptedAt],
    ["provider.lastResponseAt", this.provider.lastResponseAt],
    ["failure.failedAt", this.failure.failedAt],
  ] as const;
  for (const [field, value] of historicalDates) {
    if (isValidDate(value) && value.getTime() > now) {
      this.invalidate(field, "Historical timestamps cannot be in the future.");
    }
  }
});
for (const operation of ["updateOne", "updateMany", "findOneAndUpdate"] as const) {
  InvitationEmailJobSchema.pre(operation, function () {
    this.setOptions({
      runValidators: true,
      strict: "throw",
      writeConcern: { w: "majority", j: true, wtimeout: 10000 },
    });
    if (this.getOptions().upsert) throw new Error("Job upserts are not permitted.");
    if (Array.isArray(this.getUpdate())) {
      throw new Error("Update pipelines are not permitted.");
    }
  });
}
InvitationEmailJobSchema.pre("replaceOne", function () {
  throw new Error("Invitation email job replacement is not permitted.");
});
InvitationEmailJobSchema.pre("findOneAndReplace", function () {
  throw new Error("Invitation email job replacement is not permitted.");
});
InvitationEmailJobSchema.index(
  {
    active: 1,
    status: 1,
    priority: 1,
    nextAttemptAt: 1,
    createdAt: 1,
  },
  {
    name: "invitation_email_worker_queue",
  },
);
InvitationEmailJobSchema.index(
  {
    status: 1,
    leaseExpiresAt: 1,
  },
  {
    name: "invitation_email_expired_leases",
  },
);
InvitationEmailJobSchema.index(
  {
    batchId: 1,
    createdAt: 1,
  },
  {
    name: "invitation_email_batch_jobs",
  },
);
InvitationEmailJobSchema.index(
  {
    requestId: 1,
    createdAt: 1,
  },
  {
    name: "invitation_email_request_jobs",
  },
);
InvitationEmailJobSchema.index(
  {
    campaignId: 1,
    recipientHash: 1,
  },
  {
    name: "invitation_email_campaign_recipient",
    unique: true,
  },
);
InvitationEmailJobSchema.index(
  {
    createdBy: 1,
    createdAt: -1,
  },
  {
    name: "invitation_email_admin_history",
  },
);
InvitationEmailJobSchema.index(
  {
    "provider.messageId": 1,
  },
  {
    name: "invitation_email_provider_message",
    unique: true,
    partialFilterExpression: {
      "provider.messageId": { $type: "string", $gt: "" },
    },
  },
);
export type InvitationEmailJobDocument = InferSchemaType<
  typeof InvitationEmailJobSchema
 >;
export type InvitationEmailJobHydratedDocument =
  HydratedDocument<InvitationEmailJobDocument>;
export interface InvitationEmailJobAuthorizationSnapshot {
  adminId: string;
  mainAdminApproved: true;
  canManageEmailCenter: true;
  canSendInternshipInvitations: true;
  sessionVersion: number;
  permissionsVersion: number;
  issuedAt: Date;
}
export interface CreateInvitationEmailJobInput {
  batchId: string;
  requestId: string;
  dispatchId: string;
  idempotencyKey: string;
  campaignId: string;
  recipientEmail: string;
  recipientName?: string;
  recipientHash: string;
  authorization: InvitationEmailJobAuthorizationSnapshot;
  consentConfirmed: true;
  createdBy: string;
  active?: boolean;
  priority?: number;
  maxAttempts?: number;
  nextAttemptAt?: Date;
}
function assertStudentConnection(connection: Connection): void {
  if (connection.readyState !== 1 || connection.db == null) {
    throw new Error("Student Operations database connection is not ready.");
  }
}
export async function getInvitationEmailJobModel(
  connection?: Connection,
): Promise<Model<InvitationEmailJobDocument>> {
  const studentConnection = connection ?? (await getStudentConnection());
  assertStudentConnection(studentConnection);
  const existing = studentConnection.models[MODEL_NAME] as
    | Model<InvitationEmailJobDocument>
    | undefined;
  if (existing) return existing;
  return studentConnection.model<InvitationEmailJobDocument>(
    MODEL_NAME,
    InvitationEmailJobSchema,
    COLLECTION_NAME,
  );
}
export function isInvitationEmailJobTerminal(
  status: InvitationEmailJobStatus,
): boolean {
  return (
    status === "sent" ||
    status === "failed" ||
    status === "uncertain" ||
    status === "suppressed"
  );
}
export function canRetryInvitationEmailJob(input: {
  status: InvitationEmailJobStatus;
  attempts: number;
  maxAttempts: number;
  retryableFailure: boolean;
}): boolean {
  return (
    input.status === "queued" &&
    input.retryableFailure === true &&
    Number.isSafeInteger(input.attempts) &&
    Number.isSafeInteger(input.maxAttempts) &&
    input.attempts >= 0 &&
    input.maxAttempts >= 1 &&
    input.maxAttempts <= INVITATION_EMAIL_JOB_LIMITS.MAX_ATTEMPTS &&
    input.attempts < input.maxAttempts
  );
}
export function getInvitationEmailRetryDelayMs(attempt: number): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    return 60_000;
  }
  const base = Math.min(60_000 * 2 ** Math.min(attempt - 1, 5), 30 * 60_000);
  return base;
}
export function getInvitationEmailNextAttemptAt(
  attempt: number,
  now = new Date(),
): Date {
  if (!isValidDate(now)) {
    throw new Error("Invalid retry base timestamp.");
  }
  return new Date(now.getTime() + getInvitationEmailRetryDelayMs(attempt));
}
export async function createInvitationEmailJob(
  input: CreateInvitationEmailJobInput,
  connection?: Connection,
): Promise<InvitationEmailJobHydratedDocument> {
  const model = await getInvitationEmailJobModel(connection);
  if (!input || input.consentConfirmed !== true || !input.authorization || !isValidEmail(input.recipientEmail)) throw new Error("Valid recipient consent and authorization are required.");
  const authorization = input.authorization;
  if (
    authorization.mainAdminApproved !== true ||
    authorization.canManageEmailCenter !== true ||
    authorization.canSendInternshipInvitations !== true
  ) {
    throw new Error(
      "Main Admin approval and invitation permissions are required.",
    );
  }
  const nextAttemptAt =
    input.nextAttemptAt && isValidDate(input.nextAttemptAt)
      ? input.nextAttemptAt
      : new Date();
  return model.create({
    jobVersion: INVITATION_EMAIL_JOB_VERSION,
    flowVersion: INVITATION_EMAIL_FLOW_VERSION,
    planPolicyVersion: INVITATION_PLAN_POLICY_VERSION,
    template: INVITATION_EMAIL_TEMPLATE,
    batchId: normalizeText(input.batchId),
    requestId: normalizeText(input.requestId),
    dispatchId: normalizeText(input.dispatchId),
    idempotencyKey: normalizeText(input.idempotencyKey),
    campaignId: normalizeText(input.campaignId),
    recipientEmail: normalizeEmail(input.recipientEmail),
    recipientName: normalizeText(input.recipientName),
    recipientHash: normalizeText(input.recipientHash).toLowerCase(),
    authorization: {
      adminId: normalizeAdminId(authorization.adminId),
      mainAdminApproved: true,
      canManageEmailCenter: true,
      canSendInternshipInvitations: true,
      sessionVersion: authorization.sessionVersion,
      permissionsVersion: authorization.permissionsVersion,
      issuedAt: authorization.issuedAt,
    },
    consentConfirmed: true,
    status: "queued",
    active: input.active === true,
    priority:
      Number.isSafeInteger(input.priority) &&
      (input.priority ?? 0) >= 0 &&
      (input.priority ?? 0) <= 1000
        ? input.priority
        : 100,
    attempts: 0,
    maxAttempts:
      Number.isSafeInteger(input.maxAttempts) &&
      (input.maxAttempts ?? 0) >= 1 &&
      (input.maxAttempts ?? 0) <= INVITATION_EMAIL_JOB_LIMITS.MAX_ATTEMPTS
        ? input.maxAttempts
        : INVITATION_EMAIL_JOB_LIMITS.DEFAULT_MAX_ATTEMPTS,
    nextAttemptAt,
    provider: {
      name: "resend",
      status: "pending",
    },
    failure: {},
    createdBy: normalizeAdminId(input.createdBy),
    updatedBy: normalizeAdminId(input.createdBy),
  });
}
export async function ensureInvitationEmailJobIndexes(
  connection?: Connection,
): Promise<void> {
  const model = await getInvitationEmailJobModel(connection);
  await model.createIndexes();
}
export {
  InvitationEmailJobSchema,
  AuthorizationSnapshotSchema,
  ProviderSchema,
  FailureSchema,
};
InvitationEmailJobSchema.pre("deleteOne", { query: true, document: false }, function () {
  throw new Error("Invitation delivery history cannot be deleted through this model.");
});
InvitationEmailJobSchema.pre("deleteMany", function () {
  throw new Error("Invitation delivery history cannot be deleted through this model.");
});
InvitationEmailJobSchema.pre("findOneAndDelete", function () {
  throw new Error("Invitation delivery history cannot be deleted through this model.");
});
export default getInvitationEmailJobModel;
