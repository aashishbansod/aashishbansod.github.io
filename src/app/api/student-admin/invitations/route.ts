import "server-only";
import { NextRequest, NextResponse } from "next/server";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  ADMIN_AUTH_COOKIE_NAME,
  AUTH_COOKIE_NAME,
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
  verifyAccessToken,
} from "@/lib/auth";
import {
  getStudentAdminModel,
  requireStudentAdminSessionPermission,
  type StudentAdminSessionContext,
} from "@/models/StudentAdmin";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 300;
type UnknownRecord = Record<string, unknown>;
type InvitationStatus =
  | "sent"
  | "queued"
  | "failed"
  | "skipped";
type DispatchStatus =
  | "processing"
  | "sent"
  | "failed"
  | "uncertain"
  | "suppressed";
type InvitationResult = {
  email: string;
  status: InvitationStatus;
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
type InvitationConfiguration = {
  apiKey: string;
  senderEmail: string;
  applicationUrl: string;
  publicOrigin: string;
  signingSecret: string;
  campaignId: string;
  animationUrl: string;
};
type InvitationBatch = {
  _id: string;
  requestId: string;
  administratorId: string;
  campaignId: string;
  fingerprint: string;
  status: "processing" | "completed" | "review-required";
  recipientCount: number;
  results: InvitationResult[];
  createdAt: Date;
  updatedAt: Date;
  completedAt?: Date;
};
type InvitationDispatch = {
  _id: string;
  recipientHash: string;
  email: string;
  campaignId: string;
  administratorId: string;
  requestId: string;
  status: DispatchStatus;
  providerMessageId?: string;
  providerStatus?: number;
  createdAt: Date;
  updatedAt: Date;
  sentAt?: Date;
  failedAt?: Date;
  message?: string;
};
type InvitationSuppression = {
  _id: string;
  source: "unsubscribe";
  createdAt: Date;
  updatedAt: Date;
};
type InvitationQuota = {
  _id: string;
  count: number;
  createdAt: Date;
  updatedAt: Date;
};
type ProviderResult =
  | {
      status: "sent";
      providerMessageId: string;
      providerStatus: number;
      message: string;
    }
  | {
      status: "failed" | "uncertain";
      providerStatus?: number;
      message: string;
    };
const TEMPLATE =
  "INTERNSHIP_APPLICATION_OPEN";
const SUBJECT =
  "Internship Applications Are Open | CyberNet Technology";
const COLLECTIONS = Object.freeze({
  batches: "internship_invitation_batches",
  dispatches: "internship_invitation_dispatches",
  suppressions: "internship_invitation_suppressions",
  quotas: "internship_invitation_quotas",
});
const LIMITS = Object.freeze({
  maxRecipients: 50,
  maxBodyBytes: 24000,
  maxDailyAdministratorRecipients: 100,
  maxDailyGlobalRecipients: 300,
  providerTimeoutMs: 10000,
  providerIntervalMs: 600,
  processingReviewAfterMs: 15 * 60 * 1000,
  maxProcessingMs: 240000,
});
const SECURITY_HEADERS = Object.freeze({
  "Cache-Control": "no-store, private, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=()",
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
function isRecord(
  value: unknown,
): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}
function asRecord(
  value: unknown,
): UnknownRecord {
  return isRecord(value)
    ? value
    : {};
}
function safeText(
  value: unknown,
  fallback = "",
  maxLength = 300,
): string {
  if (typeof value !== "string") {
    return fallback;
  }
  return (
    value
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, maxLength) || fallback
  );
}
function normalizeStatus(
  value: unknown,
): string {
  return safeText(value, "", 100)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}
function normalizeEmail(
  value: string,
): string {
  return value.trim().toLowerCase();
}
function isValidEmail(
  value: string,
): boolean {
  if (
    value.length < 5 ||
    value.length > 254 ||
    /[\u0000-\u0020\u007f]/.test(value)
  ) {
    return false;
  }
  const parts = value.split("@");
  if (parts.length !== 2) {
    return false;
  }
  const [local, domain] = parts;
  if (
    !local ||
    !domain ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  ) {
    return false;
  }
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(
      local,
    )
  ) {
    return false;
  }
  const labels = domain.split(".");
  if (labels.length < 2) {
    return false;
  }
  if (
    !labels.every(
      (label) =>
        label.length >= 1 &&
        label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(
          label,
        ),
    )
  ) {
    return false;
  }
  const extension =
    labels[labels.length - 1];
  return (
    /^[a-z]{2,63}$/i.test(extension) ||
    /^xn--[a-z0-9-]{2,59}$/i.test(extension)
  );
}
function isValidObjectId(
  value: string,
): boolean {
  return /^[a-f0-9]{24}$/i.test(value);
}
function isValidUuid(
  value: string,
): boolean {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
    value,
  );
}
function isNonNegativeInteger(
  value: unknown,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}
function sha256(
  value: string,
): string {
  return createHash("sha256")
    .update(value, "utf8")
    .digest("hex");
}
function hmac(
  value: string,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(value, "utf8")
    .digest("hex");
}
function equalHex(
  first: string,
  second: string,
): boolean {
  if (
    !/^[a-f0-9]{64}$/i.test(first) ||
    !/^[a-f0-9]{64}$/i.test(second)
  ) {
    return false;
  }
  return timingSafeEqual(
    Buffer.from(first, "hex"),
    Buffer.from(second, "hex"),
  );
}
function isDuplicateKey(
  error: unknown,
): boolean {
  return (
    isRecord(error) &&
    error.code === 11000
  );
}
function escapeHtml(
  value: string,
): string {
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
function successResponse(
  requestId: string,
  results: InvitationResult[],
  replayed = false,
) {
  const statistics = {
    total: results.length,
    sent: 0,
    queued: 0,
    failed: 0,
    skipped: 0,
  };
  for (const item of results) {
    statistics[item.status] += 1;
  }
  return jsonResponse({
    success: true,
    requestId,
    message: replayed
      ? "The existing invitation results were retrieved."
      : "The invitation request has been processed.",
    data: {
      requestId,
      results,
      statistics,
      replayed,
    },
  });
}
function errorResponse(
  error: unknown,
  requestId: string,
) {
  if (error instanceof InvitationError) {
    const headers: Record<string, string> = {};
    if (error.retryAfter !== undefined) {
      headers["Retry-After"] =
        String(error.retryAfter);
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
  console.error(
    "[InternshipInvitations]",
    {
      requestId,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
    },
  );
  return jsonResponse(
    {
      success: false,
      requestId,
      code: "INVITATION_SERVICE_ERROR",
      message:
        "The invitation service could not complete the request. Review its status before creating another batch.",
    },
    500,
  );
}
function getRequiredEnvironment(
  name: string,
): string {
  const value =
    process.env[name]?.trim() ?? "";
  if (!value) {
    throw new InvitationError(
      "INVITATION_CONFIGURATION_REQUIRED",
      "The internship invitation service has not been configured.",
      503,
    );
  }
  return value;
}
function getSigningSecret(): string {
  const secret = getRequiredEnvironment(
    "INVITATION_SIGNING_SECRET",
  );
  if (
    Buffer.byteLength(secret, "utf8") < 32
  ) {
    throw new InvitationError(
      "INVALID_INVITATION_CONFIGURATION",
      "The invitation signing configuration is invalid.",
      503,
    );
  }
  return secret;
}
function validatePublicUrl(
  value: string,
): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InvitationError(
      "INVALID_INVITATION_CONFIGURATION",
      "An invitation URL is not configured correctly.",
      503,
    );
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !url.hostname ||
    url.hash
  ) {
    throw new InvitationError(
      "INVALID_INVITATION_CONFIGURATION",
      "Invitation links must use valid public HTTPS URLs.",
      503,
    );
  }
  return url;
}
function getPublicOrigin(): string {
  const value = getRequiredEnvironment(
    "INVITATION_PUBLIC_ORIGIN",
  );
  const url = validatePublicUrl(value);
  if (
    url.pathname !== "/" ||
    url.search
  ) {
    throw new InvitationError(
      "INVALID_INVITATION_CONFIGURATION",
      "The invitation public origin is invalid.",
      503,
    );
  }
  return url.origin;
}
function getConfiguration(): InvitationConfiguration {
  if (
    process.env
      .INTERNSHIP_INVITATIONS_ENABLED !== "true"
  ) {
    throw new InvitationError(
      "INVITATIONS_DISABLED",
      "Internship invitations are currently disabled.",
      503,
    );
  }
  const apiKey = getRequiredEnvironment(
    "RESEND_API_KEY",
  );
  const senderEmail = normalizeEmail(
    getRequiredEnvironment(
      "INVITATION_FROM_EMAIL",
    ),
  );
  if (!isValidEmail(senderEmail)) {
    throw new InvitationError(
      "INVALID_INVITATION_CONFIGURATION",
      "The invitation sender address is invalid.",
      503,
    );
  }
  const publicOrigin = getPublicOrigin();
  const applicationUrl = validatePublicUrl(
    getRequiredEnvironment(
      "INVITATION_APPLICATION_URL",
    ),
  );
  if (
    applicationUrl.origin !== publicOrigin
  ) {
    throw new InvitationError(
      "INVALID_INVITATION_CONFIGURATION",
      "The application URL must belong to the official invitation origin.",
      503,
    );
  }
  const campaignId = getRequiredEnvironment(
    "INVITATION_CAMPAIGN_ID",
  );
  if (
    !/^[a-z0-9][a-z0-9_-]{2,79}$/i.test(
      campaignId,
    )
  ) {
    throw new InvitationError(
      "INVALID_INVITATION_CONFIGURATION",
      "The invitation campaign configuration is invalid.",
      503,
    );
  }
  const rawAnimationUrl =
    process.env.INVITATION_GIF_URL?.trim() ??
    "";
  const animationUrl = rawAnimationUrl
    ? validatePublicUrl(
        rawAnimationUrl,
      ).toString()
    : "";
  return {
    apiKey,
    senderEmail,
    applicationUrl:
      applicationUrl.toString(),
    publicOrigin,
    signingSecret: getSigningSecret(),
    campaignId,
    animationUrl,
  };
}
function validateRequestOrigin(
  request: NextRequest,
  publicOrigin: string,
) {
  const origin =
    request.headers.get("origin");
  const fetchSite =
    request.headers.get("sec-fetch-site");
  if (
    fetchSite === "cross-site"
  ) {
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
    (
      request.nextUrl.hostname === "localhost" ||
      request.nextUrl.hostname === "127.0.0.1"
    );
  if (
    origin !== publicOrigin &&
    !localDevelopmentOrigin
  ) {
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
  const contentLength =
    request.headers.get("content-length");
  if (contentLength !== null) {
    const length = Number(contentLength);
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > maxBytes
    ) {
      throw new InvitationError(
        "REQUEST_TOO_LARGE",
        "The request exceeds the permitted size.",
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
  const reader =
    request.body.getReader();
  const decoder = new TextDecoder(
    "utf-8",
    {
      fatal: true,
    },
  );
  let totalBytes = 0;
  let body = "";
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) {
        break;
      }
      totalBytes +=
        result.value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new InvitationError(
          "REQUEST_TOO_LARGE",
          "The request exceeds the permitted size.",
          413,
        );
      }
      body += decoder.decode(
        result.value,
        {
          stream: true,
        },
      );
    }
    body += decoder.decode();
    return body;
  } catch (error: unknown) {
    if (error instanceof InvitationError) {
      throw error;
    }
    throw new InvitationError(
      "INVALID_REQUEST_BODY",
      "The request body could not be read.",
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
  if (
    contentType !== "application/json"
  ) {
    throw new InvitationError(
      "UNSUPPORTED_CONTENT_TYPE",
      "The request must contain JSON data.",
      415,
    );
  }
  const idempotencyKey =
    request.headers
      .get("idempotency-key")
      ?.trim()
      .toLowerCase() ?? "";
  if (!isValidUuid(idempotencyKey)) {
    throw new InvitationError(
      "INVALID_IDEMPOTENCY_KEY",
      "A valid unique invitation request key is required.",
      400,
    );
  }
  const raw = await readLimitedBody(
    request,
    LIMITS.maxBodyBytes,
  );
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
  if (
    Object.keys(payload).some(
      (key) => !allowedKeys.has(key),
    )
  ) {
    throw new InvitationError(
      "UNSUPPORTED_REQUEST_FIELDS",
      "Unsupported invitation request fields were received.",
      400,
    );
  }
  if (
    payload.action !== "send-invitations" ||
    payload.template !== TEMPLATE
  ) {
    throw new InvitationError(
      "INVALID_INVITATION_TEMPLATE",
      "Only the official internship application invitation is supported.",
      400,
    );
  }
  if (
    payload.consentConfirmed !== true
  ) {
    throw new InvitationError(
      "RECIPIENT_AUTHORIZATION_REQUIRED",
      "Recipient authorization must be confirmed before sending invitations.",
      422,
    );
  }
  if (
    !Array.isArray(payload.emails) ||
    payload.emails.length < 1 ||
    payload.emails.length >
      LIMITS.maxRecipients
  ) {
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
    const email = normalizeEmail(value);
    if (!isValidEmail(email)) {
      throw new InvitationError(
        "INVALID_RECIPIENT_EMAIL",
        "One or more recipient email addresses are invalid.",
        422,
      );
    }
    recipients.add(email);
  }
  return {
    emails: [...recipients].sort(),
    idempotencyKey,
  };
}
function readAuthenticationToken(
  request: NextRequest,
): string {
  const primary =
    request.cookies.get(
      STUDENT_ADMIN_AUTH_COOKIE_NAME,
    )?.value;
  if (primary) {
    return primary;
  }
  return (
    request.cookies.get(
      ADMIN_AUTH_COOKIE_NAME,
    )?.value ||
    request.cookies.get(
      AUTH_COOKIE_NAME,
    )?.value ||
    ""
  );
}
async function authenticate(
  request: NextRequest,
  requireSending = true,
): Promise<AuthorizedAdministrator> {
  const token = readAuthenticationToken(
    request,
  );
  if (
    !token ||
    token.length > 16384
  ) {
    throw new InvitationError(
      "AUTHENTICATION_REQUIRED",
      "An authorized Student Operations session is required.",
      401,
    );
  }
  let claims: UnknownRecord;
  try {
    claims = asRecord(
      await verifyAccessToken(token),
    );
  } catch {
    throw new InvitationError(
      "INVALID_SESSION",
      "Your administrator session is invalid or expired.",
      401,
    );
  }
  const role = normalizeStatus(
    claims.role,
  );
  const administratorRole =
    normalizeStatus(
      claims.adminRole,
    );
  const sessionType = normalizeStatus(
    claims.sessionType,
  );
  if (
    role !== "admin" ||
    administratorRole !==
      "student-operations-admin" ||
    ![
      "student-admin",
      "student-operations-admin",
    ].includes(sessionType)
  ) {
    throw new InvitationError(
      "STUDENT_OPERATIONS_ACCESS_REQUIRED",
      "Only authorized Student Operations administrators may send internship invitations.",
      403,
    );
  }
  const identity = safeText(
    claims.userId,
    safeText(
      claims.id,
      safeText(claims.sub),
    ),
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
    claims.sessionVersion ??
    claims.tokenVersion ??
    0;
  if (
    !isNonNegativeInteger(
      rawSessionVersion,
    )
  ) {
    throw new InvitationError(
      "INVALID_SESSION_VERSION",
      "The administrator session version is invalid.",
      401,
    );
  }
  const rawPermissionsVersion =
    claims.permissionsVersion;
  if (
    !isNonNegativeInteger(rawPermissionsVersion) || rawPermissionsVersion < 1
  ) {
    throw new InvitationError(
      "INVALID_PERMISSION_VERSION",
      "The administrator permission version is invalid.",
      401,
    );
  }
  const StudentAdmin =
    await getStudentAdminModel();
  const administrator =
    await StudentAdmin.findOne(
      isValidObjectId(identity)
        ? {
            _id: identity,
          }
        : {
            adminId:
              identity.toUpperCase(),
          },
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
  const adminId = safeText(
    administrator.adminId,
    "",
    150,
  ).toUpperCase();
  if (!adminId) {
    throw new InvitationError(
      "INVALID_ADMINISTRATOR_IDENTITY",
      "The administrator identity is invalid.",
      401,
    );
  }
  const session: StudentAdminSessionContext =
    {
      sessionVersion:
        rawSessionVersion,
      issuedAt: new Date(
        claims.iat * 1000,
      ),
      ...(
        isNonNegativeInteger(
          rawPermissionsVersion,
        )
          ? {
              permissionsVersion:
                rawPermissionsVersion,
            }
          : {}
      ),
    };
  await verifyAdministratorPermission(
    {
      adminId,
      session,
    }, requireSending);
  return {
    adminId,
    session,
  };
}
async function verifyAdministratorPermission(
  administrator: AuthorizedAdministrator,
  requireSending = true,
): Promise<void> {
  try {
    await requireStudentAdminSessionPermission(administrator.adminId, "manageEmailCenter", administrator.session);
    if (requireSending) await requireStudentAdminSessionPermission(
      administrator.adminId,
      "sendInternshipInvitations",
      administrator.session,
    );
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
async function getCollections() {
  const StudentAdmin =
    await getStudentAdminModel();
  const database =
    StudentAdmin.db.db;
  if (
    StudentAdmin.db.readyState !== 1 ||
    !database
  ) {
    throw new InvitationError(
      "INVITATION_DATABASE_UNAVAILABLE",
      "The invitation database is currently unavailable.",
      503,
    );
  }
  return {
    batches:
      database.collection<InvitationBatch>(
        COLLECTIONS.batches,
      ),
    dispatches:
      database.collection<InvitationDispatch>(
        COLLECTIONS.dispatches,
      ),
    suppressions:
      database.collection<InvitationSuppression>(
        COLLECTIONS.suppressions,
      ),
    quotas:
      database.collection<InvitationQuota>(
        COLLECTIONS.quotas,
      ),
  };
}
type Collections = Awaited<
  ReturnType<typeof getCollections>
>;
function recipientHash(
  email: string,
  secret: string,
): string {
  return hmac(
    `recipient:${normalizeEmail(email)}`,
    secret,
  );
}
function createDispatchId(
  campaignId: string,
  hash: string,
): string {
  return sha256(
    `invitation:${campaignId}:${hash}`,
  );
}
function createBatchId(
  adminId: string,
  key: string,
): string {
  return sha256(
    `batch:${adminId}:${key}`,
  );
}
function createFingerprint(
  request: InvitationRequest,
  campaignId: string,
): string {
  return sha256(
    JSON.stringify({
      template: TEMPLATE,
      campaignId,
      emails: request.emails,
    }),
  );
}
function createUnsubscribeToken(
  hash: string,
  secret: string,
): string {
  const signature = hmac(
    `unsubscribe:v1:${hash}`,
    secret,
  );
  return `${hash}.${signature}`;
}
function verifyUnsubscribeToken(
  token: string,
  secret: string,
): string {
  if (
    token.length !== 129 ||
    !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(
      token,
    )
  ) {
    throw new InvitationError(
      "INVALID_UNSUBSCRIBE_TOKEN",
      "The unsubscribe link is invalid.",
      400,
    );
  }
  const [hash, signature] =
    token.split(".");
  const expected = hmac(
    `unsubscribe:v1:${hash}`,
    secret,
  );
  if (
    !equalHex(signature, expected)
  ) {
    throw new InvitationError(
      "INVALID_UNSUBSCRIBE_TOKEN",
      "The unsubscribe link is invalid.",
      400,
    );
  }
  return hash;
}
function createUnsubscribeUrl(
  hash: string,
  config: InvitationConfiguration,
): string {
  const url = new URL(
    "/api/student-admin/invitations",
    config.publicOrigin,
  );
  url.searchParams.set(
    "action",
    "unsubscribe",
  );
  url.searchParams.set(
    "token",
    createUnsubscribeToken(
      hash,
      config.signingSecret,
    ),
  );
  return url.toString();
}
function getDailyWindow(
  now = new Date(),
) {
  const date =
    now.toISOString().slice(0, 10);
  const nextDay = new Date(now);
  nextDay.setUTCHours(
    24,
    0,
    0,
    0,
  );
  return {
    date,
    retryAfter: Math.max(
      1,
      Math.ceil(
        (
          nextDay.getTime() -
          now.getTime()
        ) / 1000,
      ),
    ),
  };
}
async function reserveQuota(
  collections: Collections,
  key: string,
  amount: number,
  maximum: number,
): Promise<void> {
  const now = new Date();
  try {
    const result =
      await collections.quotas.updateOne(
        {
          _id: key,
          count: {
            $lte:
              maximum - amount,
          },
        },
        {
          $inc: {
            count: amount,
          },
          $set: {
            updatedAt: now,
          },
          $setOnInsert: {
            createdAt: now,
          },
        },
        {
          upsert: true,
        },
      );
    if (
      result.modifiedCount !== 1 &&
      result.upsertedCount !== 1
    ) {
      throw new InvitationError(
        "DAILY_INVITATION_LIMIT_REACHED",
        "The daily internship invitation limit has been reached.",
        429,
        getDailyWindow(now)
          .retryAfter,
      );
    }
  } catch (error: unknown) {
    if (isDuplicateKey(error)) {
      throw new InvitationError(
        "DAILY_INVITATION_LIMIT_REACHED",
        "The daily internship invitation limit has been reached.",
        429,
        getDailyWindow(now)
          .retryAfter,
      );
    }
    throw error;
  }
}
async function reserveDailyLimits(
  collections: Collections,
  administratorId: string,
  amount: number,
): Promise<void> {
  const window = getDailyWindow();
  const administratorKey =
    `administrator:${administratorId}:${window.date}`;
  const globalKey =
    `global:${window.date}`;
  await reserveQuota(
    collections,
    administratorKey,
    amount,
    LIMITS.maxDailyAdministratorRecipients,
  );
  try {
    await reserveQuota(
      collections,
      globalKey,
      amount,
      LIMITS.maxDailyGlobalRecipients,
    );
  } catch (error: unknown) {
    if (
      error instanceof InvitationError &&
      error.status === 429
    ) {
      await collections.quotas.updateOne(
        {
          _id: administratorKey,
          count: {
            $gte: amount,
          },
        },
        {
          $inc: {
            count: -amount,
          },
          $set: {
            updatedAt: new Date(),
          },
        },
      );
    }
    throw error;
  }
}
function buildInvitationHtml(
  config: InvitationConfiguration,
  unsubscribeUrl: string,
): string {
  const applicationUrl = escapeHtml(
    config.applicationUrl,
  );
  const unsubscribe = escapeHtml(
    unsubscribeUrl,
  );
  const animation = config.animationUrl
    ? `
      <tr>
        <td align="center" style="padding:30px 24px 12px;">
          <img
            src="${escapeHtml(config.animationUrl)}"
            width="220"
            alt="Internship applications are open"
            style="display:block;width:220px;max-width:100%;height:auto;border:0;margin:0 auto;"
          />
        </td>
      </tr>
    `
    : `
      <tr>
        <td align="center" style="padding:32px 24px 12px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td width="96" height="96" align="center" valign="middle" bgcolor="#eff6ff" style="border-radius:24px;color:#2563eb;font-size:42px;font-weight:700;">
                &lt;/&gt;
              </td>
            </tr>
          </table>
        </td>
      </tr>
    `;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <meta name="color-scheme" content="light"/>
  <title>Internship Applications Are Open</title>
</head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">
    Internship applications are now open at CyberNet Technology. Submit your application today.
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef2f7">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;border:1px solid #dce4ef;border-radius:18px;overflow:hidden;">
          <tr>
            <td align="center" bgcolor="#08142d" style="padding:36px 24px;color:#ffffff;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" width="60" height="60" bgcolor="#2563eb" style="border-radius:16px;font-size:28px;font-weight:700;color:#ffffff;">
                    CN
                  </td>
                </tr>
              </table>
              <h1 style="margin:20px 0 8px;font-size:25px;line-height:34px;font-weight:700;color:#ffffff;">
                CyberNet Technology
              </h1>
              <p style="margin:0;color:#93c5fd;font-size:11px;line-height:20px;font-weight:700;letter-spacing:2px;">
                CAREERS &amp; INTERNSHIPS
              </p>
            </td>
          </tr>
          ${animation}
          <tr>
            <td align="center" style="padding:12px 28px 0;">
              <p style="margin:0 0 14px;color:#2563eb;font-size:11px;line-height:20px;font-weight:700;letter-spacing:2px;">
                APPLICATIONS ARE OPEN
              </p>
              <h2 style="margin:0;color:#0f172a;font-size:29px;line-height:38px;font-weight:700;">
                Internship Applications Are Open!
              </h2>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px 28px 4px;">
              <p style="margin:0 0 16px;font-size:15px;line-height:25px;color:#334155;font-weight:600;">
                Hello Student,
              </p>
              <p style="margin:0 0 16px;font-size:15px;line-height:27px;color:#475569;">
                We are pleased to announce that internship applications are now open at CyberNet Technology.
              </p>
              <p style="margin:0;font-size:15px;line-height:27px;color:#475569;">
                Take the next step in your professional journey and submit your internship application today.
              </p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:28px 24px 20px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" bgcolor="#2563eb" style="border-radius:10px;">
                    <a href="${applicationUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:16px 34px;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;font-weight:700;text-decoration:none;border:1px solid #2563eb;border-radius:10px;">
                      Apply for Internship &rarr;
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:0 28px 28px;">
              <p style="margin:0 0 12px;font-size:12px;line-height:22px;color:#64748b;">
                Applications are subject to eligibility review and the official selection process.
              </p>
              <p style="margin:0;font-size:11px;line-height:20px;color:#64748b;word-break:break-all;">
                If the button does not work, open the official application link:
                <br/>
                <a href="${applicationUrl}" style="color:#2563eb;text-decoration:underline;">
                  ${applicationUrl}
                </a>
              </p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px 28px 30px;border-top:1px solid #e2e8f0;">
              <p style="margin:0 0 6px;font-size:14px;line-height:23px;font-weight:700;color:#334155;">
                Best regards,
              </p>
              <p style="margin:0;font-size:13px;line-height:23px;color:#64748b;">
                Internship Recruitment Team
              </p>
              <p style="margin:5px 0 0;font-size:13px;line-height:23px;font-weight:700;color:#2563eb;">
                CyberNet Technology
              </p>
            </td>
          </tr>
          <tr>
            <td align="center" bgcolor="#08142d" style="padding:25px 24px;color:#ffffff;">
              <p style="margin:0;font-size:14px;line-height:24px;font-weight:700;color:#ffffff;">
                CyberNet Technology
              </p>
              <p style="margin:7px 0 0;font-size:11px;line-height:21px;color:#94a3b8;">
                Student Operations &amp; Careers
              </p>
              <p style="margin:14px 0 0;font-size:11px;line-height:21px;color:#94a3b8;">
                You received this invitation because you were identified as an authorized recipient of internship announcements.
              </p>
              <p style="margin:14px 0 0;font-size:11px;line-height:21px;">
                <a href="${unsubscribe}" style="color:#bfdbfe;text-decoration:underline;">
                  Unsubscribe from internship invitations
                </a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
function buildInvitationText(
  config: InvitationConfiguration,
  unsubscribeUrl: string,
): string {
  return [
    "CyberNet Technology",
    "Careers & Internships",
    "",
    "Internship Applications Are Open!",
    "",
    "Hello Student,",
    "",
    "We are pleased to announce that internship applications are now open at CyberNet Technology.",
    "",
    "Take the next step in your professional journey and submit your internship application today.",
    "",
    "Apply for Internship:",
    config.applicationUrl,
    "",
    "Applications are subject to eligibility review and the official selection process.",
    "",
    "Best regards,",
    "Internship Recruitment Team",
    "CyberNet Technology",
    "",
    "Unsubscribe from internship invitations:",
    unsubscribeUrl,
  ].join("\n");
}
async function sendProviderEmail(
  email: string,
  dispatchId: string,
  hash: string,
  config: InvitationConfiguration,
): Promise<ProviderResult> {
  const unsubscribeUrl =
    createUnsubscribeUrl(
      hash,
      config,
    );
  const controller =
    new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    LIMITS.providerTimeoutMs,
  );
  try {
    const response = await fetch(
      "https://api.resend.com/emails",
      {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        headers: {
          Authorization:
            `Bearer ${config.apiKey}`,
          "Content-Type":
            "application/json",
          Accept:
            "application/json",
          "Idempotency-Key":
            `cybernet-invitation-${dispatchId}`,
        },
        body: JSON.stringify({
          from:
            `CyberNet Technology <${config.senderEmail}>`,
          to: [email],
          subject: SUBJECT,
          html: buildInvitationHtml(
            config,
            unsubscribeUrl,
          ),
          text: buildInvitationText(
            config,
            unsubscribeUrl,
          ),
          headers: {
            "List-Unsubscribe":
              `<${unsubscribeUrl}>`,
            "List-Unsubscribe-Post":
              "List-Unsubscribe=One-Click",
          },
          tags: [
            {
              name: "template",
              value: "internship_application_open",
            },
            {
              name: "campaign",
              value: config.campaignId,
            },
          ],
        }),
      },
    );
    if (!response.ok) {
      if (
        response.status === 429 ||
        response.status === 400 ||
        response.status === 401 ||
        response.status === 403 ||
        response.status === 422
      ) {
        return {
          status: "failed",
          providerStatus:
            response.status,
          message:
            response.status === 429
              ? "The email provider sending limit was reached."
              : "The email provider rejected the invitation.",
        };
      }
      return {
        status: "uncertain",
        providerStatus:
          response.status,
        message:
          "The provider outcome is uncertain. Reconciliation is required before resending.",
      };
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return {
        status: "uncertain",
        providerStatus:
          response.status,
        message:
          "The provider accepted the request but returned an unreadable confirmation.",
      };
    }
    const providerMessageId = safeText(
      asRecord(payload).id,
      "",
      150,
    );
    if (!providerMessageId) {
      return {
        status: "uncertain",
        providerStatus:
          response.status,
        message:
          "The email provider did not return a valid message reference.",
      };
    }
    return {
      status: "sent",
      providerMessageId,
      providerStatus:
        response.status,
      message:
        "Invitation accepted by the email sending provider.",
    };
  } catch {
    return {
      status: "uncertain",
      message:
        "Email sending could not be independently confirmed. Automatic duplicate sending has been blocked.",
    };
  } finally {
    clearTimeout(timer);
  }
}
function resultFromExistingDispatch(
  email: string,
  dispatch: InvitationDispatch | null,
): InvitationResult {
  if (!dispatch) {
    return {
      email,
      status: "skipped",
      message:
        "An existing invitation reservation requires review.",
    };
  }
  switch (dispatch.status) {
    case "sent":
      return {
        email,
        status: "skipped",
        message:
          "An invitation has already been sent to this recipient for the current campaign.",
      };
    case "failed":
      return {
        email,
        status: "skipped",
        message:
          "A previous attempt failed. Review the existing sending record before retrying.",
      };
    case "suppressed":
      return {
        email,
        status: "skipped",
        message:
          "This recipient has opted out of internship invitations.",
      };
    case "processing":
    case "uncertain":
      return {
        email,
        status: "skipped",
        message:
          "An existing invitation has an unconfirmed outcome. Duplicate sending was prevented.",
      };
  }
}
async function processRecipient(
  collections: Collections,
  email: string,
  administrator: AuthorizedAdministrator,
  requestId: string,
  config: InvitationConfiguration,
): Promise<InvitationResult> {
  const hash = recipientHash(
    email,
    config.signingSecret,
  );
  const dispatchId = createDispatchId(
    config.campaignId,
    hash,
  );
  const suppressed =
    await collections.suppressions.findOne(
      {
        _id: hash,
      },
      {
        projection: {
          _id: 1,
        },
      },
    );
  if (suppressed) {
    return {
      email,
      status: "skipped",
      message:
        "The recipient has unsubscribed from internship invitations.",
    };
  }
  const now = new Date();
  try {
    await collections.dispatches.insertOne(
      {
        _id: dispatchId,
        recipientHash: hash,
        email,
        campaignId:
          config.campaignId,
        administratorId:
          administrator.adminId,
        requestId,
        status: "processing",
        createdAt: now,
        updatedAt: now,
      },
    );
  } catch (error: unknown) {
    if (!isDuplicateKey(error)) {
      throw error;
    }
    const existing =
      await collections.dispatches.findOne(
        {
          _id: dispatchId,
        },
      );
    return resultFromExistingDispatch(
      email,
      existing,
    );
  }
  const latestSuppression =
    await collections.suppressions.findOne(
      {
        _id: hash,
      },
      {
        projection: {
          _id: 1,
        },
      },
    );
  if (latestSuppression) {
    await collections.dispatches.updateOne(
      {
        _id: dispatchId,
        status: "processing",
      },
      {
        $set: {
          status: "suppressed",
          message:
            "Recipient opted out before sending.",
          updatedAt: new Date(),
        },
      },
    );
    return {
      email,
      status: "skipped",
      message:
        "The recipient has unsubscribed from internship invitations.",
    };
  }
  try {
    await verifyAdministratorPermission(
      administrator,
    );
  } catch (error: unknown) {
    await collections.dispatches.updateOne(
      {
        _id: dispatchId,
        status: "processing",
      },
      {
        $set: {
          status: "failed",
          message:
            "Administrator authorization was no longer available before sending.",
          failedAt: new Date(),
          updatedAt: new Date(),
        },
      },
    );
    throw error;
  }
  const providerResult =
    await sendProviderEmail(
      email,
      dispatchId,
      hash,
      config,
    );
  const updatedAt = new Date();
  if (
    providerResult.status === "sent"
  ) {
    const updated =
      await collections.dispatches.updateOne(
        {
          _id: dispatchId,
          status: "processing",
        },
        {
          $set: {
            status: "sent",
            providerMessageId:
              providerResult.providerMessageId,
            providerStatus:
              providerResult.providerStatus,
            message:
              providerResult.message,
            sentAt: updatedAt,
            updatedAt,
          },
        },
      );
    if (updated.modifiedCount !== 1) {
      throw new InvitationError(
        "INVITATION_RECONCILIATION_REQUIRED",
        "The sending provider accepted an invitation but its database record requires reconciliation.",
        500,
      );
    }
    return {
      email,
      status: "sent",
      message:
        "Invitation accepted by the email sending provider.",
    };
  }
  const updated =
    await collections.dispatches.updateOne(
      {
        _id: dispatchId,
        status: "processing",
      },
      {
        $set: {
          status:
            providerResult.status,
          message:
            providerResult.message,
          updatedAt,
          ...(
            providerResult.providerStatus !==
              undefined
              ? {
                  providerStatus:
                    providerResult.providerStatus,
                }
              : {}
          ),
          ...(
            providerResult.status === "failed"
              ? {
                  failedAt:
                    updatedAt,
                }
              : {}
          ),
        },
      },
    );
  if (updated.modifiedCount !== 1) {
    throw new InvitationError(
      "INVITATION_RECONCILIATION_REQUIRED",
      "The invitation sending record requires reconciliation.",
      500,
    );
  }
  return {
    email,
    status:
      providerResult.status === "failed"
        ? "failed"
        : "skipped",
    message:
      providerResult.message,
  };
}
async function readExistingBatch(
  collections: Collections,
  batchId: string,
  fingerprint: string,
  administrator: AuthorizedAdministrator,
) {
  const existing =
    await collections.batches.findOne(
      {
        _id: batchId,
        administratorId:
          administrator.adminId,
      },
    );
  if (!existing) {
    throw new InvitationError(
      "INVITATION_BATCH_CONFLICT",
      "The invitation request reservation could not be confirmed.",
      409,
      30,
    );
  }
  if (
    existing.fingerprint !== fingerprint
  ) {
    throw new InvitationError(
      "IDEMPOTENCY_KEY_REUSED",
      "The request key has already been used for different invitation data.",
      409,
    );
  }
  if (
    existing.status === "completed"
  ) {
    return successResponse(
      existing.requestId,
      existing.results,
      true,
    );
  }
  const processingExpired =
    Date.now() -
      existing.updatedAt.getTime() >=
    LIMITS.processingReviewAfterMs;
  if (
    existing.status === "review-required" ||
    processingExpired
  ) {
    if (
      existing.status === "processing"
    ) {
      await collections.batches.updateOne(
        {
          _id: batchId,
          status: "processing",
          updatedAt:
            existing.updatedAt,
        },
        {
          $set: {
            status: "review-required",
            updatedAt: new Date(),
          },
        },
      );
    }
    return jsonResponse(
      {
        success: false,
        requestId:
          existing.requestId,
        code:
          "INVITATION_REVIEW_REQUIRED",
        message:
          "The previous invitation batch requires reconciliation. Automatic resending has been blocked.",
      },
      409,
    );
  }
  return jsonResponse(
    {
      success: false,
      requestId:
        existing.requestId,
      code:
        "INVITATION_BATCH_PROCESSING",
      message:
        "This invitation batch is already being processed.",
    },
    409,
    {
      "Retry-After": "30",
    },
  );
}
function delay(
  milliseconds: number,
): Promise<void> {
  return new Promise(
    (resolve) =>
      setTimeout(
        resolve,
        milliseconds,
      ),
  );
}
async function handleInvitationRequest(
  request: NextRequest,
  requestId: string,
) {
  const administrator =
    await authenticate(request);
  const config =
    getConfiguration();
  validateRequestOrigin(
    request,
    config.publicOrigin,
  );
  const input =
    await parseInvitationRequest(
      request,
    );
  const collections =
    await getCollections();
  const batchId = createBatchId(
    administrator.adminId,
    input.idempotencyKey,
  );
  const fingerprint =
    createFingerprint(
      input,
      config.campaignId,
    );
  const now = new Date();
  try {
    await collections.batches.insertOne(
      {
        _id: batchId,
        requestId,
        administratorId:
          administrator.adminId,
        campaignId:
          config.campaignId,
        fingerprint,
        status: "processing",
        recipientCount:
          input.emails.length,
        results: [],
        createdAt: now,
        updatedAt: now,
      },
    );
  } catch (error: unknown) {
    if (!isDuplicateKey(error)) {
      throw error;
    }
    return readExistingBatch(
      collections,
      batchId,
      fingerprint,
      administrator,
    );
  }
  try {
    await reserveDailyLimits(
      collections,
      administrator.adminId,
      input.emails.length,
    );
  } catch (error: unknown) {
    if (
      error instanceof InvitationError &&
      error.status === 429
    ) {
      await collections.batches.deleteOne(
        {
          _id: batchId,
          requestId,
          status: "processing",
        },
      );
    } else {
      await collections.batches.updateOne(
        {
          _id: batchId,
          requestId,
          status: "processing",
        },
        {
          $set: {
            status: "review-required",
            updatedAt: new Date(),
          },
        },
      );
    }
    throw error;
  }
  const results: InvitationResult[] = [];
  const processingStartedAt =
    Date.now();
  let authorizationUnavailable =
    false;
  let providerUnavailable =
    false;
  try {
    for (
      let index = 0;
      index < input.emails.length;
      index += 1
    ) {
      const email =
        input.emails[index];
      let result: InvitationResult;
      const processingLimitReached =
        Date.now() -
          processingStartedAt >=
        LIMITS.maxProcessingMs;
      if (
        authorizationUnavailable ||
        processingLimitReached ||
        providerUnavailable
      ) {
        result = {
          email,
          status: "skipped",
          message: authorizationUnavailable
            ? "Administrator authorization is no longer available."
            : processingLimitReached
              ? "The processing time limit was reached. This recipient was not processed."
              : "The email provider is temporarily unavailable. This recipient was not processed.",
        };
      } else {
        try {
          result =
            await processRecipient(
              collections,
              email,
              administrator,
              requestId,
              config,
            );
          if (
            result.status === "failed" &&
            result.message ===
              "The email provider sending limit was reached."
          ) {
            providerUnavailable =
              true;
          }
          if (
            result.status === "failed" &&
            result.message ===
              "The email provider rejected the invitation."
          ) {
            providerUnavailable =
              true;
          }
        } catch (error: unknown) {
          if (
            error instanceof InvitationError &&
            (
              error.status === 401 ||
              error.status === 403
            )
          ) {
            authorizationUnavailable =
              true;
            result = {
              email,
              status: "skipped",
              message:
                "Administrator authorization changed before sending.",
            };
          } else {
            throw error;
          }
        }
      }
      results.push(result);
      const updated =
        await collections.batches.updateOne(
          {
            _id: batchId,
            requestId,
            status: "processing",
          },
          {
            $set: {
              results,
              updatedAt: new Date(),
            },
          },
        );
      if (
        updated.matchedCount !== 1
      ) {
        throw new InvitationError(
          "INVITATION_BATCH_REVIEW_REQUIRED",
          "The invitation batch reservation is no longer available.",
          409,
        );
      }
      if (
        index <
          input.emails.length - 1 &&
        !authorizationUnavailable &&
        !providerUnavailable &&
        !processingLimitReached
      ) {
        await delay(
          LIMITS.providerIntervalMs,
        );
      }
    }
    const completedAt = new Date();
    const completed =
      await collections.batches.updateOne(
        {
          _id: batchId,
          requestId,
          status: "processing",
        },
        {
          $set: {
            status: "completed",
            results,
            completedAt,
            updatedAt:
              completedAt,
          },
        },
      );
    if (
      completed.modifiedCount !== 1
    ) {
      throw new InvitationError(
        "INVITATION_BATCH_REVIEW_REQUIRED",
        "The invitation batch requires reconciliation.",
        409,
      );
    }
    return successResponse(
      requestId,
      results,
    );
  } catch (error: unknown) {
    try {
      await collections.batches.updateOne(
        {
          _id: batchId,
          requestId,
          status: "processing",
        },
        {
          $set: {
            status: "review-required",
            results,
            updatedAt: new Date(),
          },
        },
      );
    } catch {
      console.error(
        "[InternshipInvitations]",
        {
          requestId,
          code:
            "BATCH_RECONCILIATION_WRITE_FAILED",
        },
      );
    }
    throw error;
  }
}
function getUnsubscribeToken(
  request: NextRequest,
): string {
  const tokens =
    request.nextUrl.searchParams.getAll(
      "token",
    );
  if (tokens.length !== 1) {
    throw new InvitationError(
      "INVALID_UNSUBSCRIBE_TOKEN",
      "The unsubscribe link is invalid.",
      400,
    );
  }
  return tokens[0];
}
function unsubscribeHtmlResponse(
  title: string,
  message: string,
  status = 200,
  formAction?: string,
) {
  const form = formAction
    ? `
      <form method="post" action="${escapeHtml(formAction)}" style="margin:26px 0 0;">
        <input type="hidden" name="confirm" value="unsubscribe"/>
        <button type="submit" style="border:0;background:#2563eb;color:#ffffff;padding:14px 24px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;">
          Confirm Unsubscribe
        </button>
      </form>
    `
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
    <header style="padding:26px;background:#08142d;color:#ffffff;">
      <h1 style="margin:0;font-size:23px;">
        CyberNet Technology
      </h1>
    </header>
    <section style="padding:32px 24px;">
      <h2 style="margin:0;font-size:23px;line-height:32px;">
        ${escapeHtml(title)}
      </h2>
      <p style="margin:18px 0 0;color:#475569;font-size:14px;line-height:25px;">
        ${escapeHtml(message)}
      </p>
      ${form}
    </section>
    <footer style="padding:18px;background:#f8fafc;color:#64748b;font-size:12px;">
      Student Operations &amp; Careers
    </footer>
  </main>
</body>
</html>`;
  return new NextResponse(html, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type":
        "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "X-Robots-Tag":
        "noindex, nofollow, noarchive",
    },
  });
}
async function handleUnsubscribeGet(
  request: NextRequest,
) {
  try {
    const token =
      getUnsubscribeToken(request);
    const hash =
      verifyUnsubscribeToken(
        token,
        getSigningSecret(),
      );
    const collections =
      await getCollections();
    const existing =
      await collections.suppressions.findOne(
        {
          _id: hash,
        },
        {
          projection: {
            _id: 1,
          },
        },
      );
    if (existing) {
      return unsubscribeHtmlResponse(
        "Already unsubscribed",
        "Your email address is already excluded from future CyberNet internship invitation campaigns.",
      );
    }
    const action = new URL(
      "/api/student-admin/invitations",
      getPublicOrigin(),
    );
    action.searchParams.set(
      "action",
      "unsubscribe",
    );
    action.searchParams.set(
      "token",
      token,
    );
    return unsubscribeHtmlResponse(
      "Unsubscribe from invitations",
      "Confirm below if you no longer wish to receive internship application announcements from CyberNet Technology.",
      200,
      action.toString(),
    );
  } catch (error: unknown) {
    return unsubscribeHtmlResponse(
      "Unsubscribe unavailable",
      error instanceof InvitationError &&
        error.status === 400
        ? "This unsubscribe link is invalid."
        : "Your request could not be processed. Please contact CyberNet Technology.",
      error instanceof InvitationError
        ? error.status
        : 503,
    );
  }
}
async function handleUnsubscribePost(
  request: NextRequest,
) {
  try {
    const token =
      getUnsubscribeToken(request);
    const hash =
      verifyUnsubscribeToken(
        token,
        getSigningSecret(),
      );
    const contentType =
      request.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() ?? "";
    if (
      contentType !==
      "application/x-www-form-urlencoded"
    ) {
      throw new InvitationError(
        "INVALID_UNSUBSCRIBE_REQUEST",
        "Invalid unsubscribe request format.",
        415,
      );
    }
    const raw = await readLimitedBody(
      request,
      2048,
    );
    const parameters =
      new URLSearchParams(raw);
    const oneClick =
      parameters.getAll(
        "List-Unsubscribe",
      ).length === 1 &&
      parameters.get(
        "List-Unsubscribe",
      ) === "One-Click";
    const confirmed =
      parameters.getAll(
        "confirm",
      ).length === 1 &&
      parameters.get(
        "confirm",
      ) === "unsubscribe";
    if (
      !oneClick &&
      !confirmed
    ) {
      throw new InvitationError(
        "UNSUBSCRIBE_CONFIRMATION_REQUIRED",
        "Unsubscribe confirmation is required.",
        400,
      );
    }
    const collections =
      await getCollections();
    const now = new Date();
    try {
      await collections.suppressions.updateOne(
        {
          _id: hash,
        },
        {
          $set: {
            updatedAt: now,
          },
          $setOnInsert: {
            source: "unsubscribe",
            createdAt: now,
          },
        },
        {
          upsert: true,
        },
      );
    } catch (error: unknown) {
      if (!isDuplicateKey(error)) {
        throw error;
      }
      const existing =
        await collections.suppressions.findOne(
          {
            _id: hash,
          },
          {
            projection: {
              _id: 1,
            },
          },
        );
      if (!existing) {
        throw error;
      }
    }
    if (oneClick) {
      return new NextResponse(null, {
        status: 204,
        headers:
          SECURITY_HEADERS,
      });
    }
    return unsubscribeHtmlResponse(
      "Successfully unsubscribed",
      "Your email address has been excluded from future CyberNet internship invitation campaigns. This does not affect an existing student account or internship enrollment.",
    );
  } catch (error: unknown) {
    return unsubscribeHtmlResponse(
      "Unsubscribe unavailable",
      error instanceof InvitationError &&
        error.status < 500
        ? error.message
        : "Your unsubscribe request could not be confirmed. Please try again.",
      error instanceof InvitationError
        ? error.status
        : 503,
    );
  }
}
export async function GET(
  request: NextRequest,
) {
  const requestId = randomUUID();
  if (
    request.nextUrl.searchParams.get(
      "action",
    ) === "unsubscribe"
  ) {
    return handleUnsubscribeGet(
      request,
    );
  }
  try {
    const administrator = await authenticate(request, false);
    const batchRequestId = request.nextUrl.searchParams.get("requestId");
    if (batchRequestId !== null) {
      if (!isValidUuid(batchRequestId)) throw new InvitationError("INVALID_REQUEST_ID", "Invalid invitation request reference.", 400);
      const collections = await getCollections();
      const batch = await collections.batches.findOne({ requestId: batchRequestId, administratorId: administrator.adminId });
      if (!batch) throw new InvitationError("INVITATION_BATCH_NOT_FOUND", "Invitation batch not found.", 404);
      return jsonResponse({ success: true, requestId, data: { requestId: batch.requestId, status: batch.status, recipientCount: batch.recipientCount, results: batch.results, createdAt: batch.createdAt, updatedAt: batch.updatedAt } });
    }
    return jsonResponse({
      success: true,
      requestId,
      data: {
        enabled:
          process.env
            .INTERNSHIP_INVITATIONS_ENABLED ===
          "true",
        template: TEMPLATE,
        subject: SUBJECT,
        limits: {
          maxRecipients:
            LIMITS.maxRecipients,
          dailyAdministratorRecipients:
            LIMITS.maxDailyAdministratorRecipients,
        },
      },
    });
  } catch (error: unknown) {
    return errorResponse(
      error,
      requestId,
    );
  }
}
export async function POST(
  request: NextRequest,
) {
  const requestId = randomUUID();
  if (
    request.nextUrl.searchParams.get(
      "action",
    ) === "unsubscribe"
  ) {
    return handleUnsubscribePost(
      request,
    );
  }
  try {
    return await handleInvitationRequest(
      request,
      requestId,
    );
  } catch (error: unknown) {
    return errorResponse(
      error,
      requestId,
    );
  }
}
