import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getInvitationEmailJobModel } from "@/models/InvitationEmailJob";
import { canStudentAdminManageEmailCenter, canStudentAdminSendInternshipInvitations, getStudentAdminModel, hasStudentAdminMainApproval, type StudentAdminAccessRecord } from "@/models/StudentAdmin";

export const INVITATION_EMAIL_TEMPLATE = "INTERNSHIP_APPLICATION_OPEN" as const;
export const INVITATION_EMAIL_SUBJECT =
  "Internship Applications Are Open | CyberNet Technology" as const;
export const INVITATION_EMAIL_FLOW_VERSION = 2 as const;
export const INVITATION_PLAN_POLICY_VERSION = 3 as const;
export const INTERNSHIP_INVITATION_PLANS = Object.freeze({
  ONE_MONTH: Object.freeze({
    code: "ONE_MONTH",
    durationDays: 30,
    durationMonths: 1,
    amount: 499,
    amountInPaise: 49_900,
    currency: "INR",
  }),
  THREE_MONTHS: Object.freeze({
    code: "THREE_MONTHS",
    durationDays: 90,
    durationMonths: 3,
    amount: 999,
    amountInPaise: 99_900,
    currency: "INR",
  }),
  SIX_MONTHS: Object.freeze({
    code: "SIX_MONTHS",
    durationDays: 180,
    durationMonths: 6,
    amount: 1699,
    amountInPaise: 169_900,
    currency: "INR",
  }),
} as const);
export type InternshipInvitationPlanCode =
  keyof typeof INTERNSHIP_INVITATION_PLANS;
export type InvitationProviderStatus =
  | "sent"
  | "failed"
  | "retryable"
  | "uncertain";
export type InvitationAuthorizationContext = Readonly<{
  adminId: string;
  mainAdminApproved: boolean;
  canManageEmailCenter: boolean;
  canSendInternshipInvitations: boolean;
}>;
export type InvitationEmailRecipient = Readonly<{
  email: string;
  name?: string | null;
}>;
export type InvitationEmailPayload = Readonly<{
  recipient: InvitationEmailRecipient;
  dispatchId: string;
  campaignId?: string;
  authorization: InvitationAuthorizationContext;
}>;
export type InvitationEmailResult = Readonly<{
  status: InvitationProviderStatus;
  provider: "resend";
  providerMessageId: string | null;
  retryable: boolean;
  uncertain: boolean;
  code: string;
  message: string;
  httpStatus: number | null;
}>;
export class InvitationEmailServiceError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(code: string, message: string, statusCode = 500) {
    super(message);
    this.name = "InvitationEmailServiceError";
    this.code = code;
    this.statusCode = statusCode;
  }
}
type InvitationEmailConfig = Readonly<{
  apiKey: string;
  fromEmail: string;
  publicOrigin: string;
  applicationUrl: string;
  signingSecret: string;
  campaignId: string;
  timeoutMs: number;
}>;
const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/;
const RESEND_TAG_VALUE_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;
const MAX_PROVIDER_RESPONSE_BYTES = 64 * 1024;
function normalizeText(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFKC").replace(/\u0000/g, "").trim()
    : "";
}
export function normalizeInvitationEmail(value: unknown): string {
  return normalizeText(value).toLowerCase();
}
export function isValidInvitationEmail(value: unknown): value is string {
  const email = normalizeInvitationEmail(value);
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) return false;
  if (
    email.length < 5 ||
    email.length > 254 ||
    /[\u0000-\u0020\u007f]/.test(email) ||
    !EMAIL_PATTERN.test(email)
  ) {
    return false;
  }
  const [local, domain] = email.split("@");
  if (!local || !domain || local.length > 64 || (local.includes("..") || local.startsWith(".") || local.endsWith("."))) {
    return false;
  }
  return domain.split(".").every((label) => label.length <= 63);
}
function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
}
function requireHttpsUrl(value: string, name: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InvitationEmailServiceError(
      "INVITATION_EMAIL_CONFIG_INVALID",
      `${name} must be a valid absolute URL.`,
      500,
    );
  }
  const developmentLocalhost =
    process.env.NODE_ENV !== "production" &&
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url.protocol !== "https:" && !developmentLocalhost) {
    throw new InvitationEmailServiceError(
      "INVITATION_EMAIL_CONFIG_INVALID",
      `${name} must use HTTPS.`,
      500,
    );
  }
  if (url.username || url.password || url.hash) throw new InvitationEmailServiceError("INVITATION_EMAIL_CONFIG_INVALID", "URL credentials and fragments are not allowed.", 500);
  return url;
}
export function getInvitationEmailConfig(): InvitationEmailConfig {
  if (process.env.INTERNSHIP_INVITATIONS_ENABLED !== "true") {
    throw new InvitationEmailServiceError(
      "INVITATION_CAMPAIGN_DISABLED",
      "Internship invitation sending is disabled.",
      503,
    );
  }
  const apiKey = process.env.RESEND_API_KEY ?? "";
  const fromEmail = normalizeInvitationEmail(process.env.INVITATION_FROM_EMAIL);
  const signingSecret = normalizeText(process.env.INVITATION_SIGNING_SECRET);
  const campaignId =
    normalizeText(process.env.INVITATION_CAMPAIGN_ID) ||
    "internship-applications";
  if (!/^re_[A-Za-z0-9_-]{10,250}$/.test(apiKey) || !fromEmail || !isValidInvitationEmail(fromEmail)) {
    throw new InvitationEmailServiceError(
      "INVITATION_EMAIL_CONFIG_INVALID",
      "Invitation email provider configuration is incomplete.",
      500,
    );
  }
  if (Buffer.byteLength(signingSecret, "utf8") < 32) {
    throw new InvitationEmailServiceError(
      "INVITATION_EMAIL_CONFIG_INVALID",
      "Invitation signing secret must contain at least 32 bytes.",
      500,
    );
  }
  if (!SAFE_ID_PATTERN.test(campaignId)) {
    throw new InvitationEmailServiceError(
      "INVITATION_EMAIL_CONFIG_INVALID",
      "Invitation campaign identifier is invalid.",
      500,
    );
  }
  const publicOrigin = requireHttpsUrl(
    normalizeText(process.env.INVITATION_PUBLIC_ORIGIN),
    "INVITATION_PUBLIC_ORIGIN",
  );
  const applicationUrl = requireHttpsUrl(
    normalizeText(process.env.INVITATION_APPLICATION_URL),
    "INVITATION_APPLICATION_URL",
  );
  if (publicOrigin.pathname !== "/" || publicOrigin.search || publicOrigin.origin !== applicationUrl.origin) {
    throw new InvitationEmailServiceError(
      "INVITATION_EMAIL_CONFIG_INVALID",
      "Application URL must use the official public origin.",
      500,
    );
  }
  return Object.freeze({
    apiKey,
    fromEmail,
    publicOrigin: publicOrigin.origin,
    applicationUrl: applicationUrl.toString(),
    signingSecret,
    campaignId,
    timeoutMs: parsePositiveInteger(
      process.env.INVITATION_PROVIDER_TIMEOUT_MS,
      12_000,
      3_000,
      30_000,
    ),
  });
}
function assertAuthorization(
  authorization: InvitationAuthorizationContext,
): void {
  const adminId = normalizeText(authorization?.adminId).toUpperCase();
  if (
    !adminId ||
    authorization?.mainAdminApproved !== true ||
    authorization?.canManageEmailCenter !== true ||
    authorization?.canSendInternshipInvitations !== true
  ) {
    throw new InvitationEmailServiceError(
      "INVITATION_EMAIL_NOT_AUTHORIZED",
      "Main Admin approval and internship invitation permission are required.",
      403,
    );
  }
}
function safeEqualHex(left: string, right: string): boolean {
  if (
    !/^[a-f0-9]{64}$/i.test(left) ||
    !/^[a-f0-9]{64}$/i.test(right)
  ) {
    return false;
  }
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
function createUnsubscribeSignature(
  email: string,
  campaignId: string,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`${campaignId}\n${email}`, "utf8")
    .digest("hex");
}
export function verifyInvitationUnsubscribeSignature(
  emailValue: unknown,
  campaignIdValue: unknown,
  signatureValue: unknown,
  secretValue?: string,
): boolean {
  const email = normalizeInvitationEmail(emailValue);
  const campaignId = normalizeText(campaignIdValue);
  const signature = normalizeText(signatureValue).toLowerCase();
  const secret =
    secretValue === undefined
      ? normalizeText(process.env.INVITATION_SIGNING_SECRET)
      : normalizeText(secretValue);
  if (
    !isValidInvitationEmail(email) ||
    !SAFE_ID_PATTERN.test(campaignId) ||
    Buffer.byteLength(secret, "utf8") < 32
  ) {
    return false;
  }
  const expected = createUnsubscribeSignature(email, campaignId, secret);
  return safeEqualHex(signature, expected);
}
export function createInvitationUnsubscribeUrl(
  emailValue: unknown,
  config = getInvitationEmailConfig(),
): string {
  const email = normalizeInvitationEmail(emailValue);
  if (!isValidInvitationEmail(email)) {
    throw new InvitationEmailServiceError(
      "INVALID_RECIPIENT",
      "A valid recipient email address is required.",
      400,
    );
  }
  const url = new URL(
    "/api/student-admin/invitations",
    config.publicOrigin,
  );
  url.searchParams.set("action", "unsubscribe");
  url.searchParams.set("email", email);
  url.searchParams.set("campaignId", config.campaignId);
  url.searchParams.set(
    "signature",
    createUnsubscribeSignature(email, config.campaignId, config.signingSecret),
  );
  return url.toString();
}
function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character,
  );
}
function safeRecipientName(value: unknown): string {
  const name = normalizeText(value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .slice(0, 80);
  return name || "Student";
}
function formatInr(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}
export function renderInternshipInvitationEmail(input: {
  recipient: InvitationEmailRecipient;
  applicationUrl: string;
  unsubscribeUrl: string;
}): { subject: string; html: string; text: string } {
  const name = safeRecipientName(input.recipient.name);
  const escapedName = escapeHtml(name);
  const escapedApplicationUrl = escapeHtml(input.applicationUrl);
  const escapedUnsubscribeUrl = escapeHtml(input.unsubscribeUrl);
  const plans = Object.values(INTERNSHIP_INVITATION_PLANS);
  const planRows = plans
    .map(
      (plan) =>
        `<td style="width:33.333%;padding:8px"><div style="border:1px solid #dbeafe;border-radius:14px;padding:16px 10px;background:#f8fbff"><div style="font-size:12px;font-weight:700;color:#2563eb">${plan.durationDays} DAYS</div><div style="margin-top:6px;font-size:20px;font-weight:800;color:#0f172a">${formatInr(plan.amount)}</div></div></td>`,
    )
    .join("");
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:28px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#ffffff;border-radius:22px;overflow:hidden;border:1px solid #e2e8f0"><tr><td align="center" style="background:#08142d;padding:38px 24px;color:#ffffff"><div style="display:inline-block;background:#2563eb;border-radius:16px;padding:15px 17px;font-size:22px;font-weight:800">CN</div><h1 style="margin:18px 0 0;font-size:26px">CyberNet Technology</h1><div style="margin-top:8px;font-size:11px;font-weight:700;letter-spacing:2px;color:#93c5fd">CAREERS &amp; INTERNSHIPS</div></td></tr><tr><td style="padding:38px 34px"><div style="font-size:12px;font-weight:800;letter-spacing:1.5px;color:#2563eb">APPLICATIONS ARE OPEN</div><h2 style="margin:12px 0 20px;font-size:28px;line-height:1.2">Internship Applications Are Open</h2><p style="margin:0 0 14px;font-size:15px;line-height:1.7">Hello ${escapedName},</p><p style="margin:0 0 18px;font-size:15px;line-height:1.7;color:#475569">CyberNet Technology is accepting internship applications. Submit your application through the official careers portal to enter the selection process.</p><div style="margin:24px 0;padding:18px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0"><div style="font-size:13px;font-weight:800;color:#0f172a">Selection flow</div><div style="margin-top:9px;font-size:14px;line-height:1.7;color:#475569">Application → Main Admin review → Selection assessment → Plan selection → Verified payment → Student Admin review → Internship dashboard</div></div><p style="margin:0 0 10px;font-size:14px;line-height:1.7;color:#475569">Application is free. After passing the selection assessment, the listed paid internship plans are available. Applicant credentials are valid for 72 hours from issuance; retrying or changing plans does not extend validity. Review the program terms and refund policy before paying.</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:12px -8px 24px"><tr>${planRows}</tr></table><div style="text-align:center;margin:28px 0"><a href="${escapedApplicationUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:15px 26px;border-radius:12px;font-size:14px;font-weight:800">Apply for Internship →</a></div><p style="margin:0;font-size:12px;line-height:1.7;color:#64748b">Applications are subject to eligibility review and the official selection process. Provider acceptance of this email does not guarantee inbox delivery.</p></td></tr><tr><td align="center" style="padding:22px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;line-height:1.7;color:#64748b">To stop receiving this campaign, use the unsubscribe link. <a href="${escapedUnsubscribeUrl}" style="color:#2563eb">Unsubscribe</a></td></tr></table></td></tr></table></body></html>`;
  const planText = plans
    .map((plan) => `${plan.durationDays} days — ${formatInr(plan.amount)}`)
    .join("\n");
  const text = `CyberNet Technology\n\nInternship Applications Are Open\n\nHello ${name},\n\nCyberNet Technology is accepting internship applications. Submit your application through the official careers portal to enter the selection process.\n\nSelection flow:\nApplication → Main Admin review → Selection assessment → Plan selection → Verified payment → Student Admin review → Internship dashboard\n\nApplication is free. After passing the selection assessment, the listed paid internship plans are available. Applicant credentials are valid for 72 hours from issuance; retrying or changing plans does not extend validity. Review the program terms and refund policy before paying.\n\n${planText}\n\nApply: ${input.applicationUrl}\n\nApplications are subject to eligibility review and the official selection process.\n\nUnsubscribe: ${input.unsubscribeUrl}`;
  return {
    subject: INVITATION_EMAIL_SUBJECT,
    html,
    text,
  };
}
async function readProviderJson(
  response: Response,
): Promise<Record<string, unknown> | null> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader) {
    const length = Number(lengthHeader);
    if (Number.isFinite(length) && length > MAX_PROVIDER_RESPONSE_BYTES) {
      try {
        await response.body?.cancel();
      } catch {}
      return null;
    }
  }
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      totalBytes += chunk.value.byteLength;
      if (totalBytes > MAX_PROVIDER_RESPONSE_BYTES) {
        try {
          await reader.cancel();
        } catch {}
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return null;
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
function providerErrorMessage(
  _body: Record<string, unknown> | null,
  fallback: string,
): string {
  return fallback.slice(0, 500);
}
function toResendTagValue(value: string, fallback: string): string {
  const normalized = normalizeText(value)
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 256);
  if (normalized && RESEND_TAG_VALUE_PATTERN.test(normalized)) {
    return normalized;
  }
  return fallback;
}
export async function sendInternshipInvitationEmail(
  payload: InvitationEmailPayload,
): Promise<InvitationEmailResult> {
  if (!payload || !payload.recipient) throw new InvitationEmailServiceError("INVALID_PAYLOAD", "Invalid invitation payload.", 400);
  assertAuthorization(payload.authorization);
  const config = getInvitationEmailConfig();
  const email = normalizeInvitationEmail(payload.recipient.email);
  const dispatchId = normalizeText(payload.dispatchId);
  const requestedCampaignId = normalizeText(payload.campaignId);
  if (!isValidInvitationEmail(email)) {
    throw new InvitationEmailServiceError(
      "INVALID_RECIPIENT",
      "A valid recipient email address is required.",
      400,
    );
  }
  if (!SAFE_ID_PATTERN.test(dispatchId)) {
    throw new InvitationEmailServiceError(
      "INVALID_DISPATCH_ID",
      "A valid dispatch identifier is required.",
      400,
    );
  }
  if (requestedCampaignId && requestedCampaignId !== config.campaignId) {
    throw new InvitationEmailServiceError(
      "CAMPAIGN_MISMATCH",
      "Invitation campaign does not match the active server campaign.",
      409,
    );
  }
  const adminId = normalizeText(payload.authorization.adminId).toUpperCase();
  const Admin = await getStudentAdminModel();
  const admins = await Admin.find({ adminId, role: "Student Operations Admin", registrationStatus: "active", isActive: true, isEmailVerified: true }).select("adminId role registrationStatus isActive isEmailVerified emailVerifiedAt mainAdminApprovalStatus mainAdminApprovedBy mainAdminApprovedAt permissions permissionsVersion security").limit(2).maxTimeMS(8000).lean().exec();
  const admin = admins[0] as unknown as StudentAdminAccessRecord;
  if (admins.length !== 1 || !hasStudentAdminMainApproval(admin) || !canStudentAdminManageEmailCenter(admin) || !canStudentAdminSendInternshipInvitations(admin)) throw new InvitationEmailServiceError("INVITATION_EMAIL_NOT_AUTHORIZED", "Current administrator authorization is required.", 403);
  const db = (await getInvitationEmailJobModel()).db.db;
  if (!db) throw new InvitationEmailServiceError("INVITATION_DATABASE_UNAVAILABLE", "Invitation database unavailable.", 503);
  const suppressed = await db.collection<{ _id: string; email?: string; recipientEmail?: string; campaignId?: string }>("internship_invitation_suppressions").findOne({ $or: [{ email, campaignId: config.campaignId }, { recipientEmail: email, campaignId: config.campaignId }, { _id: `${config.campaignId}:${email}` }] }, { projection: { _id: 1 }, maxTimeMS: 5000 });
  if (suppressed) throw new InvitationEmailServiceError("RECIPIENT_SUPPRESSED", "Recipient is suppressed.", 409);
  const unsubscribeUrl = createInvitationUnsubscribeUrl(email, config);
  const rendered = renderInternshipInvitationEmail({
    recipient: {
      email,
      name: payload.recipient.name,
    },
    applicationUrl: config.applicationUrl,
    unsubscribeUrl,
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "Idempotency-Key": `cybernet-invitation-${dispatchId}`,
        },
        body: JSON.stringify({
          from: `CyberNet Technology <${config.fromEmail}>`,
          to: [email],
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          headers: {
            "List-Unsubscribe": `<${unsubscribeUrl}>`,
          },
          tags: [
            {
                name: "template",
                value: toResendTagValue(
                  INVITATION_EMAIL_TEMPLATE,
                  "INTERNSHIP_APPLICATION_OPEN",
                ),
              },
              {
                name: "campaign",
                value: toResendTagValue(
                  config.campaignId,
                  "internship_applications",
                ),
              },
          ],
        }),
      });
    } catch {
      return {
        status: "uncertain",
        provider: "resend",
        providerMessageId: null,
        retryable: false,
        uncertain: true,
        code: "PROVIDER_OUTCOME_UNCERTAIN",
        message:
          "Provider outcome is uncertain. Automatic retry is blocked to prevent duplicate email delivery.",
        httpStatus: null,
      };
    }
    const body = await readProviderJson(response);
    if (response.ok) {
      const providerMessageId =
        typeof body?.id === "string" ? normalizeText(body.id) : "";
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(providerMessageId)) {
        return {
          status: "uncertain",
          provider: "resend",
          providerMessageId: null,
          retryable: false,
          uncertain: true,
          code: "PROVIDER_RESPONSE_UNCERTAIN",
          message:
            "Provider accepted the request but did not return a verifiable message identifier. Automatic retry is blocked.",
          httpStatus: response.status,
        };
      }
      return {
        status: "sent",
        provider: "resend",
        providerMessageId,
        retryable: false,
        uncertain: false,
        code: "PROVIDER_ACCEPTED",
        message: "Invitation was accepted by the email provider.",
        httpStatus: response.status,
      };
    }
    if (response.status >= 500 || response.status === 408 || response.status === 409) {
      return { status: "uncertain", provider: "resend", providerMessageId: null, retryable: false, uncertain: true, code: "PROVIDER_OUTCOME_UNCERTAIN", message: "Provider outcome requires reconciliation before resending.", httpStatus: response.status };
    }
    if (response.status === 429) {
      return {
        status: "retryable",
        provider: "resend",
        providerMessageId: null,
        retryable: true,
        uncertain: false,
        code:
          response.status === 429
            ? "PROVIDER_RATE_LIMITED"
            : "PROVIDER_TEMPORARY_FAILURE",
        message: providerErrorMessage(
          body,
          "The email provider reported a temporary failure.",
        ),
        httpStatus: response.status,
      };
    }
    return {
      status: "failed",
      provider: "resend",
      providerMessageId: null,
      retryable: false,
      uncertain: false,
      code: "PROVIDER_REJECTED",
      message: providerErrorMessage(
        body,
        "The email provider rejected the invitation request.",
      ),
      httpStatus: response.status,
    };
  } finally {
    clearTimeout(timeout);
  }
}
export function getInternshipInvitationPlan(
  code: InternshipInvitationPlanCode,
) {
  return INTERNSHIP_INVITATION_PLANS[code];
}
export function getInternshipInvitationPlans() {
  return Object.values(INTERNSHIP_INVITATION_PLANS);
}
