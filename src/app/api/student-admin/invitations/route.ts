import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { createHash, createHmac, randomUUID } from "node:crypto";

import {
  ADMIN_AUTH_COOKIE_NAME,
  AUTH_COOKIE_NAME,
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
  verifyAccessToken,
} from "@/lib/auth";
import {
  getInvitationEmailJobModel,
  INVITATION_EMAIL_FLOW_VERSION,
  INVITATION_EMAIL_JOB_LIMITS,
  INVITATION_EMAIL_JOB_VERSION,
  INVITATION_EMAIL_TEMPLATE,
  INVITATION_PLAN_POLICY_VERSION,
  type InvitationEmailJobAuthorizationSnapshot,
  type InvitationEmailJobStatus,
} from "@/models/InvitationEmailJob";
import {
  getStudentAdminModel,
  requireStudentAdminSessionPermission,
  type StudentAdminSessionContext,
} from "@/models/StudentAdmin";
import {
  getInternshipInvitationPlans,
  getInvitationEmailConfig,
  INVITATION_EMAIL_SUBJECT,
  isValidInvitationEmail,
  normalizeInvitationEmail,
  verifyInvitationUnsubscribeSignature,
} from "@/services/invitation-email.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const maxDuration = 60;

type UnknownRecord = Record<string, unknown>;

type InvitationResultStatus =
  | "sent"
  | "queued"
  | "processing"
  | "failed"
  | "skipped"
  | "uncertain";

type InvitationResult = {
  email: string;
  status: InvitationResultStatus;
  message: string;
};

type InvitationRequest = {
  emails: string[];
  idempotencyKey: string;
};

type AuthorizedAdministrator = {
  adminId: string;
  session: StudentAdminSessionContext;
};

type InvitationBatchStatus =
  | "queued"
  | "processing"
  | "completed"
  | "review-required";

type InvitationBatch = {
  _id: string;
  requestId: string;
  administratorId: string;
  campaignId: string;
  fingerprint: string;
  template: typeof INVITATION_EMAIL_TEMPLATE;
  flowVersion: number;
  planPolicyVersion: number;
  status: InvitationBatchStatus;
  recipientCount: number;
  finalized?: boolean;
  queuedCount: number;
  skippedCount: number;
  createdAt: Date;
  updatedAt: Date;
};

type InvitationSuppression = {
  _id: string;
  email: string;
  source: "unsubscribe";
  campaignId: string;
  createdAt: Date;
  updatedAt: Date;
};

const COLLECTIONS = Object.freeze({
  batches: "internship_invitation_batches",
  suppressions: "internship_invitation_suppressions",
});

const LIMITS = Object.freeze({
  maxRecipients: readIntegerEnvironment("INVITATION_MAX_RECIPIENTS", 100, 1, 200),
  maxBodyBytes: readIntegerEnvironment(
    "INVITATION_MAX_REQUEST_BYTES",
    2 * 1024 * 1024,
    64 * 1024,
    8 * 1024 * 1024,
  ),
  maxStatusResults: readIntegerEnvironment(
    "INVITATION_MAX_STATUS_RESULTS",
    10_000,
    100,
    50_000,
  ),
});

const SECURITY_HEADERS = Object.freeze({
  "Cache-Control": "no-store, private, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Vary": "Cookie, Origin",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
});

class InvitationError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfter?: number;

  constructor(
    code: string,
    message: string,
    status = 400,
    retryAfter?: number,
  ) {
    super(message);
    this.name = "InvitationError";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function readIntegerEnvironment(
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) &&
    parsed >= minimum &&
    parsed <= maximum
    ? parsed
    : fallback;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): UnknownRecord {
  return isRecord(value) ? value : {};
}

function safeText(value: unknown, fallback = "", maxLength = 300): string {
  if (typeof value !== "string") return fallback;
  return (
    value
      .normalize("NFKC")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, maxLength) || fallback
  );
}

function normalizeStatus(value: unknown): string {
  return safeText(value, "", 100)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function isValidObjectId(value: string): boolean {
  return /^[a-f0-9]{24}$/i.test(value);
}

function isValidUuid(value: string): boolean {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
    value,
  );
}

function isNonNegativeInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hmac(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value, "utf8").digest("hex");
}

function isDuplicateKey(error: unknown): boolean {
  return isRecord(error) && error.code === 11000;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function jsonResponse(
  body: UnknownRecord,
  status = 200,
  additionalHeaders: Record<string, string> = {},
) {
  return NextResponse.json(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      ...additionalHeaders,
    },
  });
}

function errorResponse(error: unknown, requestId: string) {
  if (error instanceof InvitationError) {
    const headers: Record<string, string> = {};
    if (error.retryAfter !== undefined) {
      headers["Retry-After"] = String(error.retryAfter);
    }

    return jsonResponse(
      {
        success: false,
        requestId,
        code: error.code,
        message: error.message,
      },
      error.status,
      headers,
    );
  }

  console.error("[InternshipInvitations]", {
    requestId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      success: false,
      requestId,
      code: "INVITATION_SERVICE_ERROR",
      message:
        "The invitation service could not complete the request. Review the batch status before submitting it again.",
    },
    500,
  );
}

function validateRequestOrigin(
  request: NextRequest,
  publicOrigin: string,
): void {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");

  if (fetchSite === "cross-site") {
    throw new InvitationError(
      "INVALID_REQUEST_ORIGIN",
      "Cross-site invitation requests are not permitted.",
      403,
    );
  }

  if (!origin) {
    throw new InvitationError(
      "ORIGIN_REQUIRED",
      "The invitation request origin is required.",
      403,
    );
  }

  const localDevelopmentOrigin =
    process.env.NODE_ENV !== "production" &&
    origin === request.nextUrl.origin &&
    (request.nextUrl.hostname === "localhost" ||
      request.nextUrl.hostname === "127.0.0.1");

  if (origin !== publicOrigin && !localDevelopmentOrigin) {
    throw new InvitationError(
      "INVALID_REQUEST_ORIGIN",
      "The invitation request origin is not authorized.",
      403,
    );
  }
}

async function readLimitedBody(
  request: NextRequest,
  maxBytes: number,
): Promise<string> {
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    const length = Number(contentLength);
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > maxBytes
    ) {
      throw new InvitationError(
        "REQUEST_TOO_LARGE",
        "The invitation request is too large.",
        413,
      );
    }
  }

  if (!request.body) {
    throw new InvitationError(
      "REQUEST_BODY_REQUIRED",
      "A request body is required.",
      400,
    );
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let totalBytes = 0;
  let body = "";

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;

      totalBytes += result.value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new InvitationError(
          "REQUEST_TOO_LARGE",
          "The invitation request is too large.",
          413,
        );
      }

      body += decoder.decode(result.value, { stream: true });
    }

    body += decoder.decode();
    return body;
  } catch (error: unknown) {
    if (error instanceof InvitationError) throw error;

    throw new InvitationError(
      "INVALID_REQUEST_BODY",
      "The invitation request body could not be read.",
      400,
    );
  } finally {
    reader.releaseLock();
  }
}

async function parseInvitationRequest(
  request: NextRequest,
): Promise<InvitationRequest> {
  const contentType =
    request.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase() ?? "";

  if (contentType !== "application/json") {
    throw new InvitationError(
      "UNSUPPORTED_CONTENT_TYPE",
      "The request must contain JSON data.",
      415,
    );
  }

  const idempotencyKey =
    request.headers.get("idempotency-key")?.trim().toLowerCase() ?? "";

  if (!isValidUuid(idempotencyKey)) {
    throw new InvitationError(
      "INVALID_IDEMPOTENCY_KEY",
      "A valid unique invitation request key is required.",
      400,
    );
  }

  if (request.nextUrl.search || request.headers.has("content-encoding") && request.headers.get("content-encoding") !== "identity") {
    throw new InvitationError("INVALID_REQUEST", "Invalid invitation request.", 400);
  }
  const raw = await readLimitedBody(request, LIMITS.maxBodyBytes);

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new InvitationError(
      "INVALID_JSON",
      "The invitation request contains invalid JSON.",
      400,
    );
  }

  if (!isRecord(payload)) {
    throw new InvitationError(
      "INVALID_INVITATION_REQUEST",
      "Invalid invitation request.",
      400,
    );
  }

  const allowedKeys = new Set([
    "action",
    "emails",
    "template",
    "consentConfirmed",
  ]);

  if (Object.keys(payload).some((key) => !allowedKeys.has(key))) {
    throw new InvitationError(
      "UNSUPPORTED_REQUEST_FIELDS",
      "Unsupported invitation request fields were received.",
      400,
    );
  }

  if (
    payload.action !== "send-invitations" ||
    payload.template !== INVITATION_EMAIL_TEMPLATE
  ) {
    throw new InvitationError(
      "INVALID_INVITATION_TEMPLATE",
      "Only the official internship application invitation is supported.",
      400,
    );
  }

  if (payload.consentConfirmed !== true) {
    throw new InvitationError(
      "RECIPIENT_AUTHORIZATION_REQUIRED",
      "Recipient authorization must be confirmed before invitations are queued.",
      422,
    );
  }

  if (!Array.isArray(payload.emails) || payload.emails.length < 1 || payload.emails.length > LIMITS.maxRecipients) {
    throw new InvitationError(
      "INVALID_RECIPIENT_COUNT",
      `Enter between 1 and ${LIMITS.maxRecipients} recipient email addresses.`,
      422,
    );
  }

  const recipients = new Set<string>();

  for (const value of payload.emails) {
    if (typeof value !== "string") {
      throw new InvitationError(
        "INVALID_RECIPIENT_EMAIL",
        "Every recipient must have a valid email address.",
        422,
      );
    }

    const email = normalizeInvitationEmail(value);

    if (!isValidInvitationEmail(email)) {
      throw new InvitationError(
        "INVALID_RECIPIENT_EMAIL",
        "One or more recipient email addresses are invalid.",
        422,
      );
    }

    recipients.add(email);
  }

  if (recipients.size < 1) {
    throw new InvitationError(
      "INVALID_RECIPIENT_COUNT",
      "Enter at least one valid recipient email address.",
      422,
    );
  }

  return {
    emails: [...recipients].sort(),
    idempotencyKey,
  };
}

function readAuthenticationToken(request: NextRequest): string {
  const primary = request.cookies.get(
    STUDENT_ADMIN_AUTH_COOKIE_NAME,
  )?.value;

  if (primary) return primary;

  return (
    request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value ||
    request.cookies.get(AUTH_COOKIE_NAME)?.value ||
    ""
  );
}

async function verifyAdministratorPermission(
  administrator: AuthorizedAdministrator,
  requireSending = true,
): Promise<void> {
  try {
    await requireStudentAdminSessionPermission(
      administrator.adminId,
      "manageEmailCenter",
      administrator.session,
    );

    if (requireSending) {
      await requireStudentAdminSessionPermission(
        administrator.adminId,
        "sendInternshipInvitations",
        administrator.session,
      );
    }
  } catch (error: unknown) {
    const details = asRecord(error);
    const unauthorized =
      details.statusCode === 401 || details.status === 401;

    throw new InvitationError(
      unauthorized
        ? "INVALID_SESSION"
        : "INVITATION_PERMISSION_REQUIRED",
      unauthorized
        ? "The administrator session must be renewed."
        : "Main Admin approval and internship invitation permission are required.",
      unauthorized ? 401 : 403,
    );
  }
}

async function authenticate(
  request: NextRequest,
  requireSending = true,
): Promise<AuthorizedAdministrator> {
  const token = readAuthenticationToken(request);

  if (!token || token.length > 16384) {
    throw new InvitationError(
      "AUTHENTICATION_REQUIRED",
      "An authorized Student Operations session is required.",
      401,
    );
  }

  let claims: UnknownRecord;
  try {
    claims = asRecord(await verifyAccessToken(token));
  } catch {
    throw new InvitationError(
      "INVALID_SESSION",
      "Your administrator session is invalid or expired.",
      401,
    );
  }

  const role = normalizeStatus(claims.role);
  const administratorRole = normalizeStatus(claims.adminRole);
  const sessionType = normalizeStatus(claims.sessionType);

  if (
    role !== "admin" ||
    administratorRole !== "student-operations-admin" ||
    !["student-admin", "student-operations-admin"].includes(sessionType)
  ) {
    throw new InvitationError(
      "STUDENT_OPERATIONS_ACCESS_REQUIRED",
      "Only authorized Student Operations administrators may manage internship invitations.",
      403,
    );
  }

  const identity = safeText(
    claims.userId,
    safeText(claims.id, safeText(claims.sub)),
    150,
  );

  if (!identity) {
    throw new InvitationError(
      "INVALID_ADMINISTRATOR_IDENTITY",
      "The administrator identity is unavailable.",
      401,
    );
  }

  if (
    typeof claims.iat !== "number" ||
    !Number.isSafeInteger(claims.iat) ||
    claims.iat <= 0 ||
    claims.iat * 1000 > Date.now()
  ) {
    throw new InvitationError(
      "INVALID_SESSION_TIMESTAMP",
      "The administrator session timestamp is invalid.",
      401,
    );
  }

  const rawSessionVersion =
    claims.sessionVersion ?? claims.tokenVersion;

  if (!isNonNegativeInteger(rawSessionVersion)) {
    throw new InvitationError(
      "INVALID_SESSION_VERSION",
      "The administrator session version is invalid.",
      401,
    );
  }

  const rawPermissionsVersion = claims.permissionsVersion;

  if (
    !isNonNegativeInteger(rawPermissionsVersion) ||
    rawPermissionsVersion < 1
  ) {
    throw new InvitationError(
      "INVALID_PERMISSION_VERSION",
      "The administrator permission version is invalid.",
      401,
    );
  }

  const StudentAdmin = await getStudentAdminModel();
  const administrator = await StudentAdmin.findOne(
    isValidObjectId(identity)
      ? { _id: identity }
      : { adminId: identity.toUpperCase() },
  )
    .select("adminId")
    .lean();

  if (!administrator) {
    throw new InvitationError(
      "ADMINISTRATOR_NOT_FOUND",
      "The administrator account could not be verified.",
      401,
    );
  }

  const adminId = safeText(administrator.adminId, "", 150).toUpperCase();

  if (!adminId) {
    throw new InvitationError(
      "INVALID_ADMINISTRATOR_IDENTITY",
      "The administrator identity is invalid.",
      401,
    );
  }

  const session: StudentAdminSessionContext = {
    sessionVersion: rawSessionVersion,
    issuedAt: new Date(claims.iat * 1000),
    permissionsVersion: rawPermissionsVersion,
  };

  const authorized = {
    adminId,
    session,
  };

  await verifyAdministratorPermission(authorized, requireSending);
  return authorized;
}

async function getCollections() {
  const StudentAdmin = await getStudentAdminModel();
  const database = StudentAdmin.db.db;

  if (StudentAdmin.db.readyState !== 1 || !database) {
    throw new InvitationError(
      "INVITATION_DATABASE_UNAVAILABLE",
      "The invitation database is currently unavailable.",
      503,
    );
  }

  return {
    batches: database.collection<InvitationBatch>(COLLECTIONS.batches),
    suppressions:
      database.collection<InvitationSuppression>(COLLECTIONS.suppressions),
  };
}

type Collections = Awaited<ReturnType<typeof getCollections>>;

function recipientHash(email: string, secret: string): string {
  return hmac(`recipient:${normalizeInvitationEmail(email)}`, secret);
}

function createDispatchId(campaignId: string, hash: string): string {
  return sha256(`invitation:${campaignId}:${hash}`);
}

function createBatchId(adminId: string, key: string): string {
  return sha256(`batch:${adminId}:${key}`);
}

function createJobIdempotencyKey(
  batchId: string,
  dispatchId: string,
): string {
  return sha256(`job:${batchId}:${dispatchId}`);
}

function createFingerprint(
  input: InvitationRequest,
  campaignId: string,
): string {
  return sha256(
    JSON.stringify({
      template: INVITATION_EMAIL_TEMPLATE,
      campaignId,
      flowVersion: INVITATION_EMAIL_FLOW_VERSION,
      planPolicyVersion: INVITATION_PLAN_POLICY_VERSION,
      emails: input.emails,
    }),
  );
}

function statusMessage(status: InvitationEmailJobStatus): string {
  switch (status) {
    case "queued":
      return "Invitation is queued for provider delivery.";
    case "processing":
      return "Invitation is currently being processed.";
    case "sent":
      return "Invitation was accepted by the email provider.";
    case "failed":
      return "Invitation delivery failed.";
    case "uncertain":
      return "Provider outcome is uncertain. Automatic duplicate sending is blocked.";
    case "suppressed":
      return "Recipient is suppressed from internship invitations.";
  }
}

function publicResultStatus(
  status: InvitationEmailJobStatus,
): InvitationResultStatus {
  if (status === "suppressed") return "skipped";
  return status;
}

function summarizeResults(results: InvitationResult[]) {
  const statistics = {
    total: results.length,
    sent: 0,
    queued: 0,
    processing: 0,
    failed: 0,
    skipped: 0,
    uncertain: 0,
  };

  for (const result of results) {
    statistics[result.status] += 1;
  }

  return statistics;
}

function deriveBatchStatus(
  counts: Record<InvitationEmailJobStatus, number>,
): InvitationBatchStatus {
  if ((counts.uncertain ?? 0) > 0) return "review-required";

  if (
    (counts.queued ?? 0) > 0 ||
    (counts.processing ?? 0) > 0
  ) {
    return (counts.processing ?? 0) > 0 ? "processing" : "queued";
  }

  return "completed";
}

async function getBatchResults(
  batchId: string,
): Promise<{
  results: InvitationResult[];
  counts: Record<InvitationEmailJobStatus, number>;
  truncated: boolean;
}> {
  const Job = await getInvitationEmailJobModel();

  const grouped = await Job.aggregate<{
    _id: InvitationEmailJobStatus;
    count: number;
  }>([
    { $match: { batchId } },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);

  const counts: Record<InvitationEmailJobStatus, number> = {
    queued: 0,
    processing: 0,
    sent: 0,
    failed: 0,
    uncertain: 0,
    suppressed: 0,
  };

  for (const item of grouped) {
    if (item._id in counts) counts[item._id] = item.count;
  }

  const jobs = await Job.find({ batchId })
    .select(
      "recipientEmail status suppressionReason failure.message createdAt",
    )
    .sort({ createdAt: 1, _id: 1 })
    .limit(LIMITS.maxStatusResults + 1)
    .lean();

  const truncated = jobs.length > LIMITS.maxStatusResults;
  const visibleJobs = truncated
    ? jobs.slice(0, LIMITS.maxStatusResults)
    : jobs;

  const results: InvitationResult[] = visibleJobs.map((job) => ({
    email: job.recipientEmail,
    status: publicResultStatus(job.status),
    message:
      job.status === "suppressed"
        ? job.suppressionReason ||
          "Recipient is suppressed from internship invitations."
        : job.status === "failed" || job.status === "uncertain"
          ? job.failure?.message || statusMessage(job.status)
          : statusMessage(job.status),
  }));

  return { results, counts, truncated };
}

async function readExistingBatch(
  collections: Collections,
  batchId: string,
  fingerprint: string,
  administrator: AuthorizedAdministrator,
) {
  const existing = await collections.batches.findOne({
    _id: batchId,
    administratorId: administrator.adminId,
  });

  if (!existing) {
    throw new InvitationError(
      "INVITATION_BATCH_CONFLICT",
      "The invitation request reservation could not be confirmed.",
      409,
      15,
    );
  }

  if (existing.fingerprint !== fingerprint) {
    throw new InvitationError(
      "IDEMPOTENCY_KEY_REUSED",
      "The request key has already been used for different invitation data.",
      409,
    );
  }

  const { results, counts, truncated } = await getBatchResults(batchId);
  const status = existing.status === "review-required" || existing.finalized === false || existing.queuedCount + existing.skippedCount !== existing.recipientCount ? "review-required" : deriveBatchStatus(counts);

  if (status !== existing.status) {
    await collections.batches.updateOne(
      { _id: batchId, administratorId: administrator.adminId },
      { $set: { status, updatedAt: new Date() } },
    );
  }

  return jsonResponse({
    success: true,
    requestId: existing.requestId,
    message: "The existing invitation batch was retrieved.",
    data: {
      requestId: existing.requestId,
      batchId,
      status,
      recipientCount: existing.recipientCount,
      results,
      statistics: summarizeResults(results),
      counts,
      truncated,
      replayed: true,
      createdAt: existing.createdAt,
      updatedAt: existing.updatedAt,
    },
  });
}

async function handleInvitationRequest(
  request: NextRequest,
  requestId: string,
) {
  const administrator = await authenticate(request, true);

  let config: ReturnType<typeof getInvitationEmailConfig>;
  try {
    config = getInvitationEmailConfig();
  } catch {
    throw new InvitationError(
      "INVITATION_CONFIGURATION_REQUIRED",
      "The internship invitation service is not configured.",
      503,
    );
  }

  validateRequestOrigin(request, config.publicOrigin);

  const input = await parseInvitationRequest(request);
  const collections = await getCollections();
  const Job = await getInvitationEmailJobModel();

  const batchId = createBatchId(
    administrator.adminId,
    input.idempotencyKey,
  );
  const fingerprint = createFingerprint(input, config.campaignId);
  const now = new Date();
  const indexes = await Job.collection.indexes();
  const uniqueIndex = (keys: string[]) => indexes.some(index => index.unique === true && !index.partialFilterExpression && !index.sparse && Object.keys(index.key).length === keys.length && keys.every((key, i) => Object.keys(index.key)[i] === key && index.key[key] === 1));
  if (!uniqueIndex(["dispatchId"]) || !uniqueIndex(["idempotencyKey"]) || !uniqueIndex(["campaignId", "recipientHash"])) {
    throw new InvitationError("QUEUE_INDEXES_REQUIRED", "Invitation queue indexes must be installed before sending.", 503);
  }
  await verifyAdministratorPermission(administrator, true);

  try {
    await collections.batches.insertOne({
      _id: batchId,
      requestId,
      administratorId: administrator.adminId,
      campaignId: config.campaignId,
      fingerprint,
      template: INVITATION_EMAIL_TEMPLATE,
      flowVersion: INVITATION_EMAIL_FLOW_VERSION,
      planPolicyVersion: INVITATION_PLAN_POLICY_VERSION,
      status: "queued",
      recipientCount: input.emails.length,
      finalized: false,
      queuedCount: 0,
      skippedCount: 0,
      createdAt: now,
      updatedAt: now,
    }, { writeConcern: { w: "majority", j: true } });
  } catch (error: unknown) {
    if (!isDuplicateKey(error)) throw error;

    return readExistingBatch(
      collections,
      batchId,
      fingerprint,
      administrator,
    );
  }

  const authorization: InvitationEmailJobAuthorizationSnapshot = {
    adminId: administrator.adminId,
    mainAdminApproved: true,
    canManageEmailCenter: true,
    canSendInternshipInvitations: true,
    sessionVersion: administrator.session.sessionVersion,
    permissionsVersion: administrator.session.permissionsVersion ?? 1,
    issuedAt: administrator.session.issuedAt,
  };

  const results: InvitationResult[] = [];
  const createdJobIds: string[] = [];
  let queuedCount = 0;
  let skippedCount = 0;

  try {
    for (const email of input.emails) {
      const hash = recipientHash(email, config.signingSecret);
      const dispatchId = createDispatchId(config.campaignId, hash);

      const suppressed = await collections.suppressions.findOne(
        { $or: [{ _id: hash }, { email }] },
        { projection: { _id: 1 } },
      );

      if (suppressed) {
        skippedCount += 1;
        results.push({
          email,
          status: "skipped",
          message:
            "The recipient has unsubscribed from internship invitations.",
        });
        continue;
      }

      const existing = await Job.findOne({
        campaignId: config.campaignId,
        $or: [{ recipientHash: hash }, { recipientEmail: email }],
      })
        .select("status suppressionReason failure.message")
        .lean();

      if (existing) {
        skippedCount += 1;
        results.push({
          email,
          status: "skipped",
          message:
            existing.status === "sent"
              ? "An invitation has already been sent to this recipient for the current campaign."
              : existing.status === "suppressed"
                ? "The recipient is suppressed from internship invitations."
                : existing.status === "uncertain"
                  ? "A previous provider outcome is uncertain. Automatic duplicate sending is blocked."
                  : "An invitation job already exists for this recipient in the current campaign.",
        });
        continue;
      }

      try {
        const job = await Job.create({
          jobVersion: INVITATION_EMAIL_JOB_VERSION,
          flowVersion: INVITATION_EMAIL_FLOW_VERSION,
          planPolicyVersion: INVITATION_PLAN_POLICY_VERSION,
          template: INVITATION_EMAIL_TEMPLATE,
          batchId,
          requestId,
          dispatchId,
          idempotencyKey: createJobIdempotencyKey(batchId, dispatchId),
          campaignId: config.campaignId,
          recipientEmail: email,
          recipientName: "",
          recipientHash: hash,
          authorization,
          consentConfirmed: true,
          status: "queued",
          active: false,
          priority: 100,
          attempts: 0,
          maxAttempts: INVITATION_EMAIL_JOB_LIMITS.MAX_ATTEMPTS,
          nextAttemptAt: now,
          provider: {
            name: "resend",
            status: "pending",
          },
          failure: {},
          createdBy: administrator.adminId,
          updatedBy: administrator.adminId,
        });

        createdJobIds.push(String(job._id));
        queuedCount += 1;
        results.push({
          email,
          status: "queued",
          message: "Invitation queued for secure provider delivery.",
        });
      } catch (error: unknown) {
        if (!isDuplicateKey(error)) throw error;

        skippedCount += 1;
        results.push({
          email,
          status: "skipped",
          message:
            "An invitation job already exists for this recipient in the current campaign.",
        });
      }
    }

    await verifyAdministratorPermission(administrator, true);
    if (createdJobIds.length > 0) {
      const activated = await Job.updateMany(
        {
          _id: { $in: createdJobIds },
          batchId,
          status: "queued",
          active: false,
        },
        {
          $set: {
            active: true,
            updatedBy: administrator.adminId,
          },
        },
        {
          runValidators: true,
        },
      );

      if (activated.modifiedCount !== createdJobIds.length) {
        throw new InvitationError(
          "INVITATION_QUEUE_ACTIVATION_FAILED",
          "The invitation queue could not be activated safely.",
          500,
        );
      }
    }

    const updatedAt = new Date();

    const finalized = await collections.batches.updateOne(
      {
        _id: batchId,
        requestId,
        administratorId: administrator.adminId,
      },
      {
        $set: {
          status: queuedCount > 0 ? "queued" : "completed",
          finalized: true,
          queuedCount,
          skippedCount,
          updatedAt,
        },
      },
    );

    if (finalized.matchedCount !== 1) throw new InvitationError("BATCH_FINALIZATION_FAILED", "Batch requires reconciliation.", 503);
    return jsonResponse(
      {
        success: true,
        requestId,
        message:
          queuedCount > 0
            ? "Invitation batch was queued successfully."
            : "Invitation batch was processed without creating new delivery jobs.",
        data: {
          requestId,
          batchId,
          status: queuedCount > 0 ? "queued" : "completed",
          recipientCount: input.emails.length,
          results,
          statistics: summarizeResults(results),
          queuedCount,
          skippedCount,
          replayed: false,
          flowVersion: INVITATION_EMAIL_FLOW_VERSION,
          planPolicyVersion: INVITATION_PLAN_POLICY_VERSION,
        },
      },
      202,
    );
  } catch (error: unknown) {
    if (createdJobIds.length > 0) {
      try {
        await Job.updateMany({
          _id: { $in: createdJobIds },
          batchId,
          status: "queued",
          active: false,
        }, { $set: { status: "failed", active: false, completedAt: new Date(), "failure.code": "BATCH_PREPARATION_FAILED", "failure.message": "Batch preparation requires administrator review.", "failure.failedAt": new Date(), "failure.retryable": false } });
      } catch {
        console.error("[InternshipInvitations]", {
          requestId,
          code: "INACTIVE_QUEUE_ROLLBACK_FAILED",
        });
      }
    }

    await collections.batches.updateOne(
      {
        _id: batchId,
        requestId,
        administratorId: administrator.adminId,
      },
      {
        $set: {
          status: "review-required",
          finalized: false,
          queuedCount,
          skippedCount,
          updatedAt: new Date(),
        },
      },
    );

    throw error;
  }
}

function getUnsubscribeParameters(request: NextRequest) {
  const emailValues = request.nextUrl.searchParams.getAll("email");
  const campaignValues =
    request.nextUrl.searchParams.getAll("campaignId");
  const signatureValues =
    request.nextUrl.searchParams.getAll("signature");

  if (
    emailValues.length !== 1 ||
    campaignValues.length !== 1 ||
    signatureValues.length !== 1
  ) {
    throw new InvitationError(
      "INVALID_UNSUBSCRIBE_TOKEN",
      "The unsubscribe link is invalid.",
      400,
    );
  }

  const email = normalizeInvitationEmail(emailValues[0]);
  const campaignId = safeText(campaignValues[0], "", 200);
  const signature = safeText(signatureValues[0], "", 128).toLowerCase();

  if (
    !isValidInvitationEmail(email) ||
    !verifyInvitationUnsubscribeSignature(
      email,
      campaignId,
      signature,
    )
  ) {
    throw new InvitationError(
      "INVALID_UNSUBSCRIBE_TOKEN",
      "The unsubscribe link is invalid.",
      400,
    );
  }

  return { email, campaignId, signature };
}

function unsubscribeHtmlResponse(
  title: string,
  message: string,
  status = 200,
  formAction?: string,
) {
  const form = formAction
    ? `<form method="post" action="${escapeHtml(
        formAction,
      )}" style="margin:26px 0 0;"><input type="hidden" name="confirm" value="unsubscribe"/><button type="submit" style="border:0;background:#2563eb;color:#ffffff;padding:14px 24px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;">Confirm Unsubscribe</button></form>`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta name="robots" content="noindex,nofollow"/>
<title>${escapeHtml(title)} | CyberNet Technology</title>
</head>
<body style="margin:0;background:#eef2f7;font-family:Arial,Helvetica,sans-serif;color:#0f172a;padding:40px 16px;">
<main style="max-width:500px;margin:40px auto;background:#ffffff;border:1px solid #dce4ef;border-radius:18px;overflow:hidden;text-align:center;">
<header style="padding:26px;background:#08142d;color:#ffffff;"><h1 style="margin:0;font-size:23px;">CyberNet Technology</h1></header>
<section style="padding:32px 24px;"><h2 style="margin:0;font-size:23px;line-height:32px;">${escapeHtml(
    title,
  )}</h2><p style="margin:18px 0 0;color:#475569;font-size:14px;line-height:25px;">${escapeHtml(
    message,
  )}</p>${form}</section>
<footer style="padding:18px;background:#f8fafc;color:#64748b;font-size:12px;">Student Operations &amp; Careers</footer>
</main>
</body>
</html>`;

  return new NextResponse(html, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    },
  });
}

async function handleUnsubscribeGet(request: NextRequest) {
  try {
    const parameters = getUnsubscribeParameters(request);
    const signingSecret = process.env.INVITATION_SIGNING_SECRET ?? "";

    const collections = await getCollections();
    const hash = recipientHash(
      parameters.email,
      signingSecret,
    );

    const existing = await collections.suppressions.findOne(
      { $or: [{ _id: hash }, { email: parameters.email }] },
      { projection: { _id: 1 } },
    );

    if (existing) {
      return unsubscribeHtmlResponse(
        "Already unsubscribed",
        "Your email address is already excluded from future CyberNet internship invitation campaigns.",
      );
    }

    return unsubscribeHtmlResponse(
      "Unsubscribe from invitations",
      "Confirm below if you no longer wish to receive internship application announcements from CyberNet Technology.",
      200,
      request.nextUrl.toString(),
    );
  } catch (error: unknown) {
    return unsubscribeHtmlResponse(
      "Unsubscribe unavailable",
      error instanceof InvitationError && error.status === 400
        ? "This unsubscribe link is invalid."
        : "Your request could not be processed. Please contact CyberNet Technology.",
      error instanceof InvitationError ? error.status : 503,
    );
  }
}

async function handleUnsubscribePost(request: NextRequest) {
  try {
    const parameters = getUnsubscribeParameters(request);
    const signingSecret = process.env.INVITATION_SIGNING_SECRET ?? "";

    const contentType =
      request.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() ?? "";

    if (contentType !== "application/x-www-form-urlencoded") {
      throw new InvitationError(
        "INVALID_UNSUBSCRIBE_REQUEST",
        "Invalid unsubscribe request format.",
        415,
      );
    }

    const raw = await readLimitedBody(request, 2048);
    const parametersBody = new URLSearchParams(raw);

    const oneClick =
      parametersBody.getAll("List-Unsubscribe").length === 1 &&
      parametersBody.get("List-Unsubscribe") === "One-Click";
    const confirmed =
      parametersBody.getAll("confirm").length === 1 &&
      parametersBody.get("confirm") === "unsubscribe";

    if (!oneClick && !confirmed) {
      throw new InvitationError(
        "UNSUBSCRIBE_CONFIRMATION_REQUIRED",
        "Unsubscribe confirmation is required.",
        400,
      );
    }

    const collections = await getCollections();
    const Job = await getInvitationEmailJobModel();
    const hash = recipientHash(
      parameters.email,
      signingSecret,
    );
    const now = new Date();

    await collections.suppressions.updateOne(
      { _id: hash },
      {
        $set: {
          email: parameters.email,
          campaignId: parameters.campaignId,
          updatedAt: now,
        },
        $setOnInsert: {
          source: "unsubscribe",
          createdAt: now,
        },
      },
      { upsert: true },
    );

    await Job.updateMany(
      {
        $or: [{ recipientHash: hash }, { recipientEmail: parameters.email }],
        status: "queued",
      },
      {
        $set: {
          status: "suppressed",
          active: false,
          suppressedAt: now,
          completedAt: now,
          suppressionReason: "Recipient unsubscribed before delivery.",
          leaseId: "",
          leaseAcquiredAt: null,
          leaseExpiresAt: null,
          updatedBy: "SYSTEM",
        },
      },
      { runValidators: true },
    );

    if (oneClick) {
      return new NextResponse(null, {
        status: 204,
        headers: SECURITY_HEADERS,
      });
    }

    return unsubscribeHtmlResponse(
      "Successfully unsubscribed",
      "Your email address has been excluded from future CyberNet internship invitation campaigns. This does not affect an existing student account or internship enrollment.",
    );
  } catch (error: unknown) {
    return unsubscribeHtmlResponse(
      "Unsubscribe unavailable",
      error instanceof InvitationError && error.status < 500
        ? error.message
        : "Your unsubscribe request could not be confirmed. Please try again.",
      error instanceof InvitationError ? error.status : 503,
    );
  }
}

async function handleBatchStatus(
  request: NextRequest,
  administrator: AuthorizedAdministrator,
  requestId: string,
) {
  if (!isValidUuid(requestId)) {
    throw new InvitationError(
      "INVALID_REQUEST_ID",
      "Invalid invitation request reference.",
      400,
    );
  }

  const collections = await getCollections();
  const batch = await collections.batches.findOne({
    requestId,
    administratorId: administrator.adminId,
  });

  if (!batch) {
    throw new InvitationError(
      "INVITATION_BATCH_NOT_FOUND",
      "Invitation batch not found.",
      404,
    );
  }

  const { results, counts, truncated } =
    await getBatchResults(batch._id);
  const status = batch.status === "review-required" || batch.finalized === false || batch.queuedCount + batch.skippedCount !== batch.recipientCount ? "review-required" : deriveBatchStatus(counts);

  if (status !== batch.status) {
    await collections.batches.updateOne(
      {
        _id: batch._id,
        administratorId: administrator.adminId,
      },
      {
        $set: {
          status,
          updatedAt: new Date(),
        },
      },
    );
  }

  return jsonResponse({
    success: true,
    requestId: randomUUID(),
    data: {
      requestId: batch.requestId,
      batchId: batch._id,
      status,
      recipientCount: batch.recipientCount,
      results,
      statistics: summarizeResults(results),
      counts,
      truncated,
      createdAt: batch.createdAt,
      updatedAt: batch.updatedAt,
    },
  });
}

export async function GET(request: NextRequest) {
  const requestId = randomUUID();

  if (
    request.nextUrl.searchParams.get("action") === "unsubscribe"
  ) {
    return handleUnsubscribeGet(request);
  }

  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new InvitationError("INVALID_REQUEST_ORIGIN", "Cross-site requests are not permitted.", 403);
    const administrator = await authenticate(request, false);
    const batchRequestId =
      request.nextUrl.searchParams.get("requestId");

    if (batchRequestId !== null) {
      return await handleBatchStatus(
        request,
        administrator,
        batchRequestId,
      );
    }

    let enabled = false;
    try {
      getInvitationEmailConfig();
      enabled = true;
    } catch {
      enabled = false;
    }

    const plans = getInternshipInvitationPlans();

    return jsonResponse({
      success: true,
      requestId,
      data: {
        enabled,
        template: INVITATION_EMAIL_TEMPLATE,
        subject: INVITATION_EMAIL_SUBJECT,
        invitationFlowVersion: INVITATION_EMAIL_FLOW_VERSION,
        planPolicyVersion: INVITATION_PLAN_POLICY_VERSION,
        mainAdminApprovalRequired: true,
        limits: {
          unlimited: false,
          maxRecipients: LIMITS.maxRecipients,
          dailyAdministratorRecipients: null,
          maxRequestBytes: LIMITS.maxBodyBytes,
        },
        plans: Object.fromEntries(
          plans.map((plan) => [
            plan.code,
            {
              days: plan.durationDays,
              months: plan.durationMonths,
              amount: plan.amount,
              amountInPaise: plan.amountInPaise,
              currency: plan.currency,
            },
          ]),
        ),
      },
    });
  } catch (error: unknown) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: NextRequest) {
  const requestId = randomUUID();

  if (
    request.nextUrl.searchParams.get("action") === "unsubscribe"
  ) {
    return handleUnsubscribePost(request);
  }

  try {
    return await handleInvitationRequest(request, requestId);
  } catch (error: unknown) {
    return errorResponse(error, requestId);
  }
}
