import "server-only";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
export type EmailProvider = "resend";
export type EmailResult = {
  success: boolean;
  messageId?: string;
  provider: EmailProvider;
  errorCode?: string;
  errorMessage?: string;
};
export type EmailAddressInput = {
  email: string;
  name?: string;
};
export type EmailTag = {
  name: string;
  value: string;
};
export type EmailAttachmentInput = {
  filename: string;
  content: string | Uint8Array;
  contentType?: string;
};
export type SendEmailInput = {
  to: string | EmailAddressInput | Array<string | EmailAddressInput>;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  tags?: EmailTag[];
  attachments?: EmailAttachmentInput[];
  idempotencyKey?: string;
};
export type StudentCredentialsEmailInput = {
  studentEmail: string;
  studentName: string;
  studentId: string;
  password: string;
  internshipName?: string;
  loginUrl?: string;
  expiresAt?: Date | string;
  idempotencyKey?: string;
};
export type DashboardCredentialsEmailInput = {
  durationDays?: number;
  startedAt?: Date;
  endsAt?: Date;
  email: string;
  name: string;
  dashboardStudentId: string;
  password: string;
  internship?: string;
  loginUrl?: string;
  idempotencyKey?: string;
};
export type ApplicationApprovalEmailInput = {
  email: string;
  name: string;
  studentId: string;
  internship?: string;
  loginUrl?: string;
};
export type PaymentReceiptEmailInput = {
  reviewReady?: boolean;
  email: string;
  name: string;
  studentId?: string;
  plan: string;
  amount: number;
  currency?: string;
  paymentId: string;
  orderId?: string;
  paymentDate?: Date | string;
  internship?: string;
};
export type AssessmentResultEmailInput = {
  email: string;
  name: string;
  studentId?: string;
  assessmentName?: string;
  score: number;
  passingScore?: number;
  passed: boolean;
  attemptNumber?: number;
  nextStep?: string;
  loginUrl?: string;
};
export type StudentOperationsApprovalEmailInput = {
  email: string;
  name: string;
  studentId: string;
  dashboardStudentId: string;
  internship?: string;
  startDate?: Date | string;
  loginUrl?: string;
};
export type CertificateEmailInput = {
  email: string;
  name: string;
  certificateId: string;
  internship?: string;
  course?: string;
  issueDate?: Date | string;
  verificationUrl: string;
  pdfBuffer?: Uint8Array;
  pdfBase64?: string;
  pdfFilename?: string;
};
export type StudentAdminOtpEmailInput = {
  email: string;
  name: string;
  otp: string;
  expiresInMinutes?: number;
};
export type StudentAdminRegistrationConfirmationEmailInput = {
  email: string;
  name: string;
  adminId: string;
  username: string;
  loginUrl?: string;
};
export class EmailServiceError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly cause?: unknown;
  constructor(code: string, message: string, statusCode = 500, cause?: unknown) {
    super(message);
    this.name = "EmailServiceError";
    this.code = code;
    this.statusCode = statusCode;
    this.cause = cause;
  }
}
const PROVIDER: EmailProvider = "resend";
const RESEND_API_URL = "https://api.resend.com/emails";
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 700;
const MAX_EMAIL_LENGTH = 254;
const MAX_SUBJECT_LENGTH = 200;
const MAX_NAME_LENGTH = 120;
const MAX_HTML_LENGTH = 2_000_000;
const MAX_TEXT_LENGTH = 2_000_000;
const MAX_MESSAGE_LENGTH = 10_000;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;
const DEFAULT_CURRENCY = "INR";
const DEFAULT_BRAND_NAME = "CyberNet Careers";
const DEFAULT_COMPANY_NAME = "CyberNet Technology";
const DEFAULT_SUPPORT_EMAIL = "hr\@cncareers.me";
const DEFAULT_APP_URL = "https://www.cncareers.me";
function getEnv(key: string): string {
  return process.env[key]?.trim() || "";
}
function getRequiredEnv(key: string): string {
  const value = getEnv(key);
  if (!value) {
    throw new EmailServiceError("EMAIL_ENV_MISSING", `${key} is not configured.`);
  }
  return value;
}
function getFromEmail(): string {
  return getEnv("RESEND_FROM_EMAIL") || getEnv("EMAIL_FROM");
}
function parseFromAddress(value: string): { email: string; name?: string } {
  if (typeof value !== "string" || value.length > 320 || /[\r\n\u0000]/.test(value)) throw new EmailServiceError("EMAIL_FROM_INVALID", "Sender configuration is invalid.");
  const input = value.trim();
  const match = input.match(/^(?:"?([^"<]*)"?\s*)?<([^<>\s]+)>$/);
  if (match) {
    const email = normalizeEmail(match[2]);
    const name = cleanString(match[1], MAX_NAME_LENGTH);
    return { email, name: name || undefined };
  }
  return { email: normalizeEmail(input) };
}
function getFromName(): string {
  return getEnv("RESEND_FROM_NAME") || getEnv("EMAIL_FROM_NAME") || DEFAULT_BRAND_NAME;
}
function getAppUrl(): string {
  const value = getEnv("NEXT_PUBLIC_APP_URL") || getEnv("APP_URL") || DEFAULT_APP_URL;
  try {
    const url = new URL(value);
    const local = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) throw new Error("Invalid origin");
    return url.origin;
  } catch {
    throw new EmailServiceError("EMAIL_APP_URL_INVALID", "Configure a valid portal origin.");
  }
}
function getSupportEmail(): string {
  return getEnv("SUPPORT_EMAIL") || DEFAULT_SUPPORT_EMAIL;
}
function cleanString(value: unknown, maxLength = 500): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}
function isValidEmail(email: string): boolean {
  return email.length >= 3 && email.length <= MAX_EMAIL_LENGTH &&
    /^[A-Za-z0-9.!#$%&\x27+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email);
}
function normalizeEmail(value: string): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!isValidEmail(email)) {
    throw new EmailServiceError("INVALID_EMAIL", "A valid recipient email address is required.", 400);
  }
  return email;
}
function normalizeName(value: string): string {
  return cleanString(value, MAX_NAME_LENGTH) || "Student";
}
function normalizeSubject(value: string): string {
  const subject = cleanString(value, MAX_SUBJECT_LENGTH);
  if (typeof value !== "string" || /[\r\n]/.test(value) || value.length > MAX_SUBJECT_LENGTH) throw new EmailServiceError("INVALID_SUBJECT", "Invalid email subject.", 400);
  if (!subject) {
    throw new EmailServiceError("INVALID_SUBJECT", "Email subject is required.", 400);
  }
  return subject;
}
function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\'": "&#39;" }[character] ?? character));
}
function safeUrl(value?: string): string {
  const candidate = cleanString(value, 2000);
  if (!candidate) return getAppUrl();
  try {
    const parsed = new URL(candidate);
    const isLocal = process.env.NODE_ENV !== "production" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (parsed.username || parsed.password || parsed.origin !== new URL(getAppUrl()).origin) throw new Error("Invalid portal URL");
    if (parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:")) {
      return getAppUrl();
    }
    return parsed.toString();
  } catch {
    return getAppUrl();
  }
}
function requireSafeUrl(value: string, fieldName: string): string {
  const candidate = cleanString(value, 2000);
  try {
    const parsed = new URL(candidate);
    const isLocal = process.env.NODE_ENV !== "production" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (parsed.username || parsed.password || parsed.origin !== new URL(getAppUrl()).origin) throw new Error("Invalid portal URL");
    if (
      !parsed.hostname ||
      (parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:"))
    ) {
      throw new Error("Invalid URL");
    }
    return parsed.toString();
  } catch {
    throw new EmailServiceError("INVALID_URL", `${fieldName} must be a valid HTTPS URL.`, 400);
  }
}
function commonLoginUrl(value?: string): string {
  void value;
  return `${getAppUrl()}/login`;
}
function isInternId(value: string): boolean {
  return /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-\d{4}-\d{4,12}$/i.test(value);
}
function formatDate(value?: Date | string): string {
  if (!value) return "Not provided";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
}
function formatReceiptDate(value?: Date | string): string {
  if (!value) return "Not provided";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(date);
}
function formatAmount(amount: number, currency = DEFAULT_CURRENCY): string {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new EmailServiceError("INVALID_AMOUNT", "A valid non-negative amount is required.", 400);
  }
  const code = cleanString(currency, 10).toUpperCase() || DEFAULT_CURRENCY;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: code,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    throw new EmailServiceError("INVALID_CURRENCY", "Currency code is invalid.", 400);
  }
}
function normalizeRecipient(value: string | EmailAddressInput): { email: string; name?: string } {
  if (typeof value === "string") return { email: normalizeEmail(value) };
  if (!value || typeof value !== "object") {
    throw new EmailServiceError("INVALID_RECIPIENT", "Recipient is invalid.", 400);
  }
  return {
    email: normalizeEmail(value.email),
    name: value.name ? normalizeName(value.name) : undefined,
  };
}
function normalizeRecipients(
  value: string | EmailAddressInput | Array<string | EmailAddressInput>,
): Array<{ email: string; name?: string }> {
  const list = Array.isArray(value) ? value : [value];
  if (!list.length || list.length > 50) {
    throw new EmailServiceError("INVALID_RECIPIENT_COUNT", "Between 1 and 50 recipients are supported.", 400);
  }
  const recipients = list.map(normalizeRecipient);
  if (new Set(recipients.map((item) => item.email)).size !== recipients.length) {
    throw new EmailServiceError("DUPLICATE_RECIPIENT", "Duplicate recipients are not allowed.", 400);
  }
  return recipients;
}
function normalizeTags(tags?: EmailTag[]): Array<{ name: string; value: string }> | undefined {
  if (!tags?.length) return undefined;
  return tags.slice(0, 10).map((tag) => ({
    name: cleanString(tag.name, 50),
    value: cleanString(tag.value, 100),
  })).filter((tag) => /^[a-zA-Z0-9_-]+$/.test(tag.name) && /^[a-zA-Z0-9_-]+$/.test(tag.value));
}
function normalizeAttachments(
  attachments?: EmailAttachmentInput[],
): Array<{ filename: string; content: string; content_type?: string }> | undefined {
  if (!attachments?.length) return undefined;
  if (attachments.length > MAX_ATTACHMENTS) {
    throw new EmailServiceError("TOO_MANY_ATTACHMENTS", `A maximum of ${MAX_ATTACHMENTS} attachments is supported.`, 400);
  }
  let totalBytes = 0;
  const normalized = attachments.map((attachment) => {
    if (!attachment || typeof attachment !== "object") {
      throw new EmailServiceError("INVALID_ATTACHMENT", "An email attachment is invalid.", 400);
    }
    const filename = cleanString(attachment.filename, 180).replace(/[\u0000-\u001F\u007F\\\/<>:"|?*]/g, "_");
    if (!filename || filename === "." || filename === "..") {
      throw new EmailServiceError("INVALID_ATTACHMENT_FILENAME", "A valid attachment filename is required.", 400);
    }
    let content: string;
    let bytes: number;
    if (typeof attachment.content === "string") {
      const base64 = attachment.content.replace(/^data:[^,]*;base64,/i, "").replace(/\s/g, "");
      if (base64.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 || !base64 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
        throw new EmailServiceError("INVALID_ATTACHMENT_CONTENT", "Attachment content must be valid Base64 or binary data.", 400);
      }
      content = base64;
      bytes = Buffer.from(base64, "base64").byteLength;
    } else if (attachment.content instanceof Uint8Array) {
      bytes = attachment.content.byteLength;
      content = Buffer.from(attachment.content).toString("base64");
    } else {
      throw new EmailServiceError("INVALID_ATTACHMENT_CONTENT", "Attachment content must be Base64 or Uint8Array.", 400);
    }
    if (!bytes || bytes > MAX_ATTACHMENT_BYTES) {
      throw new EmailServiceError("ATTACHMENT_SIZE_INVALID", "Each attachment must be between 1 byte and 8 MB.", 400);
    }
    totalBytes += bytes;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new EmailServiceError("ATTACHMENTS_TOO_LARGE", "Total attachment size must not exceed 10 MB.", 400);
    }
    const contentType = cleanString(attachment.contentType, 100).toLowerCase();
    if (contentType && !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(contentType)) {
      throw new EmailServiceError("INVALID_ATTACHMENT_CONTENT_TYPE", "Attachment content type is invalid.", 400);
    }
    return {
      filename,
      content,
      ...(contentType ? { content_type: contentType } : {}),
    };
  });
  return normalized;
}
function renderLayout(params: {
  title: string;
  previewText?: string;
  content: string;
  footerText?: string;
}): string {
  const brand = escapeHtml(DEFAULT_COMPANY_NAME);
  const operations = /internship (login|activated|enrollment approved)|student admin/i.test(params.title);
  const admissions = /assessment|application approved/i.test(params.title);
  const section = operations ? "STUDENT OPERATIONS" : admissions ? "ADMISSIONS & SELECTION" : "CAREERS & INTERNSHIPS";
  const accent = operations ? "#102e58" : "#1555d6";
  const company = escapeHtml(DEFAULT_COMPANY_NAME);
  const support = escapeHtml(normalizeEmail(getSupportEmail()));
  const title = escapeHtml(params.title);
  const preview = escapeHtml(params.previewText || params.title);
  const footer = escapeHtml(params.footerText || "This is an automated message from CyberNet Careers.");
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#f4f7fb;font-family:Arial,Helvetica,sans-serif;color:#172033;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preview}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#edf2f9;">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" align="center" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e5eaf2;">
<tr><td align="center" style="text-align:center;padding:32px 24px;background:${accent};color:#fff;">
<div style="font-size:22px;font-weight:700;">${brand}</div>
<div style="margin-top:6px;font-size:13px;color:#b9c5d8;">${section}</div>
</td></tr>
<tr><td align="center" style="padding:32px 24px;text-align:center;line-height:1.7;font-size:15px;"><div style="font-size:11px;letter-spacing:2px;color:#526b91;font-weight:700;margin-bottom:18px;">${section}</div>${params.content}</td></tr>
<tr><td align="center" style="text-align:center;padding:24px 24px;background:#f8fafc;border-top:1px solid #e9eef5;color:#667085;font-size:12px;line-height:1.7;">
<div>${footer}</div><div style="margin-top:8px;">Support: <a href="mailto:${support}" style="color:#3448c5;text-decoration:none;">${support}</a></div>
<div style="margin-top:8px;">© ${new Date().getFullYear()} ${company}. All rights reserved.</div>
</td></tr></table></td></tr></table></body></html>`;
}
function actionButton(label: string, url: string): string {
  return `<a href="${escapeHtml(safeUrl(url))}" style="display:inline-block;padding:13px 22px;border-radius:10px;background:#1555d6;color:#fff;text-decoration:none;font-weight:700;font-size:14px;">${escapeHtml(label)}</a>`;
}
function detailCard(rows: Array<[string, string]>): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f8ff;border:1px solid #cdddf8;border-radius:14px;margin:24px 0;">${rows.map(([label,value], index) => `<tr><td style="padding:14px 18px;${index ? "border-top:1px solid #d4e1fa;" : ""}text-align:center;"><div style="font-size:11px;letter-spacing:.7px;text-transform:uppercase;color:#526b91;font-weight:700;">${escapeHtml(label)}</div><div style="font-size:16px;font-weight:700;color:#173b80;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(value)}</div></td></tr>`).join("")}</table>`;
}
function heading(title: string, name: string, message: string): string {
  return `<h1 style="margin:0 0 18px;font-size:26px;line-height:1.3;color:#173b80;">${escapeHtml(title)}</h1><p>Hello <strong>${escapeHtml(name)}</strong>,</p><p style="color:#475467;font-size:15px;">${escapeHtml(message)}</p>`;
}
function textLines(...lines: Array<string | undefined>): string {
  return lines.filter((line): line is string => line !== undefined).join("\n");
}
function retryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}
function delay(attempt: number): Promise<void> {
  const wait = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1) + crypto.randomInt(0, 250);
  return new Promise((resolve) => setTimeout(resolve, wait));
}
export async function sendEmail(input: SendEmailInput): Promise<EmailResult> {
  if (!input || typeof input !== "object") {
    throw new EmailServiceError("INVALID_EMAIL_INPUT", "Email input is invalid.", 400);
  }
  const apiKey = getRequiredEnv("RESEND_API_KEY");
  const fromValue = getFromEmail();
  if (!fromValue) {
    throw new EmailServiceError(
      "EMAIL_FROM_MISSING",
      "RESEND_FROM_EMAIL or EMAIL_FROM is not configured.",
    );
  }
  if (!/^re_[A-Za-z0-9_-]+$/.test(apiKey)) {
    throw new EmailServiceError("EMAIL_API_KEY_INVALID", "RESEND_API_KEY is not a valid Resend API key.");
  }
  let fromAddress: ReturnType<typeof parseFromAddress>;
  try {
    fromAddress = parseFromAddress(fromValue);
  } catch {
    throw new EmailServiceError("EMAIL_FROM_INVALID", "Configure a valid sender address.");
  }
  const recipients = normalizeRecipients(input.to);
  const subject = normalizeSubject(input.subject);
  if (typeof input.html !== "string" || input.html.length > MAX_HTML_LENGTH || (input.text !== undefined && (typeof input.text !== "string" || input.text.length > MAX_TEXT_LENGTH))) throw new EmailServiceError("EMAIL_CONTENT_INVALID", "Email content is invalid or too large.", 400);
  const html = cleanString(input.html, MAX_HTML_LENGTH);
  const text = cleanString(input.text, MAX_TEXT_LENGTH);
  if (!html) throw new EmailServiceError("EMAIL_HTML_MISSING", "Email HTML content is required.", 400);
  const payload: Record<string, unknown> = {
    from: `${(fromAddress.name || getFromName()).replace(/[\u0000-\u001f\u007f<>"\\]/g, "")} <${fromAddress.email}>`,
    to: recipients.map((recipient) => recipient.email),
    subject,
    html,
  };
  if (text) payload.text = text;
  if (input.replyTo) payload.reply_to = normalizeEmail(input.replyTo);
  const tags = normalizeTags(input.tags);
  if (tags?.length) payload.tags = tags;
  const attachments = normalizeAttachments(input.attachments);
  if (attachments?.length) payload.attachments = attachments;
  if (input.idempotencyKey !== undefined && (typeof input.idempotencyKey !== "string" || input.idempotencyKey.length > 256)) throw new EmailServiceError("INVALID_IDEMPOTENCY_KEY", "Email idempotency key is invalid.", 400);
  const suppliedIdempotencyKey = cleanString(input.idempotencyKey, 256);
  if (suppliedIdempotencyKey && !/^[A-Za-z0-9._:-]{1,256}$/.test(suppliedIdempotencyKey)) {
    throw new EmailServiceError("INVALID_IDEMPOTENCY_KEY", "Email idempotency key is invalid.", 400);
  }
  const requestId = suppliedIdempotencyKey || crypto.randomUUID();
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(RESEND_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "Idempotency-Key": requestId,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: "no-store",
        redirect: "error",
      });
      const responseText = await response.text();
      let responseJson: Record<string, unknown> = {};
      if (responseText) {
        try {
          const parsed: unknown = JSON.parse(responseText);
          if (parsed && typeof parsed === "object") {
            responseJson = parsed as Record<string, unknown>;
          }
        } catch {
          responseJson = {};
        }
      }
      if (response.ok) {
        const messageId = typeof responseJson.id === "string" ? responseJson.id : undefined;
        if (!messageId) throw new EmailServiceError("EMAIL_PROVIDER_RESPONSE_INVALID", "Provider acceptance could not be confirmed.", 502);
        console.info("[EmailService] Email accepted.", { provider: PROVIDER, messageId });
        return { success: true, messageId, provider: PROVIDER };
      }
      const status = response.status;
      const providerName = typeof responseJson.name === "string" && /^[a-z_]{1,64}$/.test(responseJson.name) ? responseJson.name : "unknown";
      const code = status === 401 ? "EMAIL_API_KEY_REJECTED" : status === 403 ? "EMAIL_PROVIDER_FORBIDDEN" : status === 429 ? "EMAIL_RATE_LIMITED" : status === 409 ? "EMAIL_IDEMPOTENCY_CONFLICT" : status === 400 || status === 422 ? "EMAIL_PROVIDER_VALIDATION" : "EMAIL_PROVIDER_ERROR";
      console.warn("[EmailService] Provider rejected request.", { provider: PROVIDER, status, code, providerName, attempt });
      lastError = new EmailServiceError(code, `Email provider returned HTTP ${status}.`, status);
      if (!retryableStatus(response.status) || attempt === MAX_RETRIES) break;
    } catch (error) {
      lastError = error;
      console.warn("[EmailService] Provider request failed.", { provider: PROVIDER, attempt, code: controller.signal.aborted ? "EMAIL_TIMEOUT" : error instanceof EmailServiceError ? error.code : "EMAIL_NETWORK_ERROR" });
      if (attempt === MAX_RETRIES) break;
    } finally {
      clearTimeout(timeout);
    }
    await delay(attempt);
  }
  if (lastError instanceof EmailServiceError) throw lastError;
  throw new EmailServiceError(
    "EMAIL_SEND_FAILED",
    "Unable to send email through the configured provider.",
    502,
    lastError,
  );
}
export async function sendStudentAdminOtpEmail(
  params: StudentAdminOtpEmailInput,
): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const otp = cleanString(params.otp, 12);
  if (!/^\d{6}$/.test(otp)) {
    throw new EmailServiceError("INVALID_OTP", "A six-digit verification code is required.", 400);
  }
  const expiresIn = Number.isInteger(params.expiresInMinutes)
    ? Math.min(30, Math.max(1, params.expiresInMinutes as number))
    : 10;
  const content = `<h1 style="margin:0 0 12px;font-size:26px;color:#173b80;">Verify Student Admin Email</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#475467;">Hello ${escapeHtml(name)}, use this one-time code to verify your CyberNet Student Operations Admin registration.</p>
<table role="presentation" align="center" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:420px;margin:0 auto;background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;"><tr><td align="center" style="padding:24px 12px;text-align:center;">
<div style="font-size:12px;letter-spacing:1px;color:#667085;font-weight:700;">YOUR VERIFICATION CODE</div>
<div style="margin-top:10px;font-size:34px;letter-spacing:9px;font-weight:800;color:#173b80;font-family:monospace;">${escapeHtml(otp)}</div>
<div style="margin-top:12px;font-size:13px;color:#475467;">Valid for ${expiresIn} minutes</div>
</td></tr></table>
<div style="margin-top:22px;padding:14px 16px;background:#fff8e8;border:1px solid #f5d98b;border-radius:10px;color:#795500;font-size:13px;line-height:1.6;">This code expires in ${expiresIn} minutes. Do not share this code with anyone. CyberNet staff will never ask you to disclose it.</div>
<p style="margin:20px 0 0;font-size:13px;color:#667085;">If you did not start this registration, you can ignore this email.</p>`;
  return sendEmail({
    to: { email, name },
    subject: "Your CyberNet Student Admin Verification Code",
    html: renderLayout({
      title: "Student Admin Email Verification",
      previewText: "Your one-time verification code for Student Admin registration.",
      content,
    }),
    text: textLines(
      `Hello ${name},`,
      "",
      "Use this one-time code to verify your Student Operations Admin registration.",
      `Verification code: ${otp}`,
      `Expires in: ${expiresIn} minutes`,
      "",
      "Do not share this code with anyone.",
      DEFAULT_BRAND_NAME,
    ),
    tags: [{ name: "category", value: "student-admin-otp" }],
  });
}
export async function sendStudentAdminRegistrationConfirmationEmail(
  params: StudentAdminRegistrationConfirmationEmailInput,
): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const adminId = cleanString(params.adminId, 100);
  const username = cleanString(params.username, 30).toLowerCase();
  if (!adminId || !/^[A-Za-z0-9_-]{3,100}$/.test(adminId)) {
    throw new EmailServiceError("INVALID_ADMIN_ID", "A valid Student Admin ID is required.", 400);
  }
  if (!/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])$/.test(username) || username.length < 3 || username.length > 30) {
    throw new EmailServiceError("INVALID_USERNAME", "A valid Student Admin username is required.", 400);
  }
  const loginUrl = commonLoginUrl(params.loginUrl);
  const content = `<h1 style="margin:0 0 12px;font-size:26px;color:#173b80;">Student Admin Registration Confirmed</h1>
<p style="margin:0 0 22px;font-size:15px;line-height:1.7;color:#475467;">Hello ${escapeHtml(name)}, your email has been verified and your Student Operations Admin registration is confirmed. Access is subject to Main Admin approval and assigned permissions.</p>
<div style="padding:20px;background:#eff6ff;border:1px solid #c7d9ff;border-radius:12px;margin-bottom:22px;">
<div style="font-size:12px;color:#176b35;font-weight:700;margin-bottom:14px;">ACCOUNT DETAILS</div>
<div style="font-size:12px;color:#667085;margin-bottom:5px;">ADMIN ID</div>
<div style="font-size:18px;font-weight:800;color:#173b80;margin-bottom:16px;">${escapeHtml(adminId)}</div>
<div style="font-size:12px;color:#667085;margin-bottom:5px;">USERNAME</div>
<div style="font-size:18px;font-weight:700;color:#173b80;">${escapeHtml(username)}</div>
</div>
<p style="margin:0 0 22px;font-size:14px;line-height:1.7;color:#475467;">Once authorized, sign in using your Admin ID or username and the password you created during registration.</p>
${actionButton("Open Student Admin Login", loginUrl)}
<div style="margin-top:22px;padding:14px 16px;background:#fff8e8;border:1px solid #f5d98b;border-radius:10px;color:#795500;font-size:13px;line-height:1.6;">For your security, your password is not included in this email. Never share your password or verification codes.</div>`;
  return sendEmail({
    to: { email, name },
    subject: "Your CyberNet Student Admin Registration Is Confirmed",
    html: renderLayout({
      title: "Student Admin Registration Confirmed",
      previewText: "Your Student Operations Admin registration is verified.",
      content,
    }),
    text: textLines(
      `Hello ${name},`,
      "",
      "Your Student Operations Admin registration is confirmed. Access is subject to Main Admin approval.",
      `Admin ID: ${adminId}`,
      `Username: ${username}`,
      `Login: ${loginUrl}`,
      "",
      "Your password is not included in this email.",
      DEFAULT_BRAND_NAME,
    ),
    tags: [{ name: "category", value: "student-admin-registration" }],
  });
}
async function sendStudentCredentialsEmailInternal(params: StudentCredentialsEmailInput): Promise<EmailResult> {
  const email = normalizeEmail(params.studentEmail);
  const name = normalizeName(params.studentName);
  const studentId = cleanString(params.studentId, 100);
  const password = params.password;
  if (!/^[A-Za-z0-9_-]{3,100}$/.test(studentId) || isInternId(studentId) || typeof password !== "string" || !password || password.length > 128 || /[\u0000-\u001f\u007f]/.test(password)) throw new EmailServiceError("CREDENTIALS_MISSING", "Valid assessment credentials are required.", 400);
  const internship = cleanString(params.internshipName, 200) || "CyberNet Careers Internship";
  const loginUrl = commonLoginUrl(params.loginUrl);
  const expiry = params.expiresAt === undefined ? undefined : new Date(params.expiresAt instanceof Date ? params.expiresAt.getTime() : params.expiresAt);
  if (expiry && (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now() || expiry.getTime() > Date.now() + 72 * 60 * 60 * 1000)) {
    throw new EmailServiceError("INVALID_CREDENTIAL_EXPIRY", "Assessment credentials must have an unexpired original validity window of at most 72 hours.", 400);
  }
  const notice = "Assessment credentials expire 72 hours after original issuance, even if unused. Resending does not extend validity. These credentials cannot access the internship dashboard." + (expiry ? ` Expiry (IST): ${formatDate(expiry)}.` : "");
  const content = heading("Your selection assessment access", name, "Main Admin has approved your technical eligibility assessment access. Sign in with your applicant credentials. This is not final internship admission.") + detailCard([["Internship domain", internship], ["Applicant ID", studentId], ["Temporary password", password]]) + actionButton("Open Assessment Login", loginUrl) + `<p>${escapeHtml(notice)}</p><p>Keep your credentials private.</p>`;
  return sendEmail({to:{email,name},subject:"CyberNet Careers | Assessment access",html:renderLayout({title:"Assessment access",content}),text:textLines(`Hello ${name},`,`Domain: ${internship}`,`Applicant ID: ${studentId}`,`Temporary password: ${password}`,notice,`Login: ${loginUrl}`,"Keep your credentials private."),tags:[{name:"category",value:"student-credentials"}],idempotencyKey:params.idempotencyKey});
}
export async function sendStudentCredentialsEmail(params: StudentCredentialsEmailInput): Promise<EmailResult> {
  try {
    return await sendStudentCredentialsEmailInternal(params);
  } catch (error) {
    const code = error instanceof EmailServiceError ? error.code : "EMAIL_SEND_FAILED";
    console.warn("[EmailService] Assessment invitation not confirmed.", { provider: PROVIDER, code });
    throw error;
  }
}
export async function sendDashboardCredentialsEmail(params: DashboardCredentialsEmailInput): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const studentId = cleanString(params.dashboardStudentId, 100);
  const password = params.password;
  if (!isInternId(studentId) || typeof password !== "string" || !password || password.length > 128 || /[\u0000-\u001f\u007f]/.test(password)) throw new EmailServiceError("CREDENTIALS_MISSING", "Valid internship credentials are required.", 400);
  const internship = cleanString(params.internship, 200) || "CyberNet Careers Internship";
  const loginUrl = commonLoginUrl(params.loginUrl);
  const details: [string,string][] = [];
  if (params.durationDays && [30,90,180].includes(params.durationDays)) {
    details.push(["Internship plan", (params.durationDays / 30) + (params.durationDays === 30 ? " month" : " months") + " · " + params.durationDays + " days"]);
  }
  if (params.startedAt && params.endsAt) details.push(["Starts (IST)",formatDate(params.startedAt)],["Ends (IST)",formatDate(params.endsAt)]);
  const notice = "Your Intern ID is separate from your applicant ID and remains unchanged. Dashboard access is available until your internship ends, subject to account authorization. Change your temporary password at first sign-in. If credentials were regenerated, use only the latest password.";
  const content = heading("Welcome to your internship", name, "Use your Intern ID and current password to sign in to your internship workspace.") + detailCard([["Internship domain", internship], ...details, ["Permanent Intern ID", studentId], ["Initial password", password]]) + actionButton("Open Internship Dashboard", loginUrl) + `<p style="font-size:13px;color:#475467;">${escapeHtml(notice)}</p>`;
  return sendEmail({to:{email,name},subject:"CyberNet Careers | Internship login credentials",html:renderLayout({title:"Internship login",content}),text:textLines(`Hello ${name},`,`Domain: ${internship}`,...details.map(([label,value]) => label + ": " + value), "Support: " + getSupportEmail(),`Intern ID: ${studentId}`,`Initial password: ${password}`,`Login: ${loginUrl}`,notice),tags:[{name:"category",value:"dashboard-credentials"}],idempotencyKey:params.idempotencyKey});
}
export async function sendApplicationApprovalEmail(
  params: ApplicationApprovalEmailInput,
): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const studentId = cleanString(params.studentId, 100);
  if (!/^[A-Za-z0-9_-]{3,100}$/.test(studentId) || isInternId(studentId)) throw new EmailServiceError("STUDENT_ID_MISSING", "A valid applicant ID is required.", 400);
  const internship = cleanString(params.internship, 200) || "CyberNet Careers Internship";
  const loginUrl = commonLoginUrl(params.loginUrl);
  const content = heading("Application approved", name, "Main Admin has approved your application for the selection assessment. This is not final internship enrollment.") + detailCard([["Applicant ID", studentId], ["Internship domain", internship]]) + actionButton("Open Student Portal", loginUrl);
  return sendEmail({
    to: { email, name },
    subject: "CyberNet Careers Application Approved",
    html: renderLayout({ title: "Application Approved", content }),
    text: textLines(`Hello ${name},`, "Main Admin has approved your application for the selection assessment only. This is not final internship enrollment.", `Applicant ID: ${studentId}`, `Internship: ${internship}`, `Student Portal: ${loginUrl}`),
    tags: [{ name: "category", value: "application-approval" }],
  });
}
export async function sendPaymentReceiptEmail(
  params: PaymentReceiptEmailInput,
): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const paymentId = cleanString(params.paymentId, 150);
  if (!paymentId) throw new EmailServiceError("PAYMENT_ID_MISSING", "Payment ID is required.", 400);
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    throw new EmailServiceError("INVALID_AMOUNT", "A positive payment amount is required for a receipt.", 400);
  }
  const amount = formatAmount(params.amount, params.currency);
  const studentId = cleanString(params.studentId, 100) || "—";
  const plan = cleanString(params.plan, 100) || "Internship Plan";
  const internship = cleanString(params.internship, 200) || "CyberNet Careers Internship";
  const orderId = cleanString(params.orderId, 150) || "—";
  const paymentDate = formatReceiptDate(params.paymentDate);
  const idempotencyKey = `payment-receipt-${crypto.createHash("sha256").update(paymentId, "utf8").digest("hex")}`;
  const reviewNotice = params.reviewReady === true ? "Your enrollment is awaiting Student Operations review. Student Admin will review your enrollment; approval is not guaranteed." : "Your payment is verified. Enrollment review readiness is being confirmed. Do not pay again for this transaction.";
  const content = heading("Payment verified", name, "Your payment has been verified successfully.") + detailCard([["Amount paid", amount], ["Student ID", studentId], ["Plan", plan], ["Internship", internship], ["Payment ID", paymentId], ["Order ID", orderId], ["Payment date (IST)", paymentDate]]) + detailCard([["Enrollment status", params.reviewReady === true ? "Awaiting review" : "Review readiness unconfirmed"]]) + `<p>${escapeHtml(reviewNotice)}</p><p>Dashboard access requires separate Student Operations approval.</p>`;
  return sendEmail({
    to: { email, name },
    subject: `CyberNet Careers Payment Receipt - ${amount}`,
    html: renderLayout({ title: "Payment Receipt", content }),
    text: textLines(`Hello ${name},`, "Your payment has been verified.", `Amount: ${amount}`, `Plan: ${plan}`, `Internship: ${internship}`, `Payment ID: ${paymentId}`, `Order ID: ${orderId}`, `Date: ${paymentDate}`, reviewNotice),
    tags: [{ name: "category", value: "payment-receipt" }],
    idempotencyKey,
  });
}
export async function sendAssessmentResultEmail(
  params: AssessmentResultEmailInput,
): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  if (!Number.isFinite(params.score) || params.score < 0) {
    throw new EmailServiceError("INVALID_SCORE", "Assessment score must be a valid non-negative number.", 400);
  }
  const passingScore = Number.isFinite(params.passingScore) && (params.passingScore as number) >= 0
    ? params.passingScore as number
    : undefined;
  const passed = params.passed === true;
  const assessment = cleanString(params.assessmentName, 200) || "Main Assessment";
  const nextStep = cleanString(params.nextStep, 500) ||
    (passed ? "You can continue to internship selection." : "Please review your result and follow the available assessment instructions.");
  const loginUrl = commonLoginUrl(params.loginUrl);
  const status = passed ? "Assessment Passed" : "Assessment Not Passed";
  const content = `<h1 style="color:#173b80;">${escapeHtml(status)}</h1><p>Hello ${escapeHtml(name)}, your result has been recorded.</p><div style="padding:22px;background:${passed ? "#eefbf3" : "#fff5f5"};border-radius:12px;"><div>${escapeHtml(assessment)}</div><div style="font-size:34px;font-weight:800;">${escapeHtml(params.score)}</div><div>${passingScore === undefined ? "" : `Passing score: ${escapeHtml(passingScore)}`}</div></div><p>${escapeHtml(nextStep)}</p>${actionButton("Open Student Portal", loginUrl)}`;
  return sendEmail({
    to: { email, name },
    subject: `CyberNet Careers - ${status}`,
    html: renderLayout({ title: status, content }),
    text: textLines(`Hello ${name},`, status, `Assessment: ${assessment}`, `Score: ${params.score}`, passingScore === undefined ? undefined : `Passing score: ${passingScore}`, nextStep, `Student Portal: ${loginUrl}`),
    tags: [
      { name: "category", value: "assessment-result" },
      { name: "result", value: passed ? "passed" : "failed" },
    ],
  });
}
export async function sendStudentOperationsApprovalEmail(
  params: StudentOperationsApprovalEmailInput,
): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const dashboardStudentId = cleanString(params.dashboardStudentId, 100);
  if (!isInternId(dashboardStudentId) || dashboardStudentId.toUpperCase() === cleanString(params.studentId, 100).toUpperCase()) {
    throw new EmailServiceError("DASHBOARD_ID_MISSING", "Dashboard Student ID is required.", 400);
  }
  const studentId = cleanString(params.studentId, 100) || "—";
  const internship = cleanString(params.internship, 200) || "CyberNet Careers Internship";
  const startDate = params.startDate ? formatDate(params.startDate) : "To be announced";
  const loginUrl = commonLoginUrl(params.loginUrl);
  const content = heading("Welcome to your internship", name, "Student Operations has approved your enrollment. Use your separately issued internship credentials to access your workspace.") + detailCard([["Intern ID", dashboardStudentId], ["Internship domain", internship], ["Start date (IST)", startDate]]) + actionButton("Open Internship Dashboard", loginUrl);
  return sendEmail({
    to: { email, name },
    subject: "CyberNet Careers Internship Enrollment Approved",
    html: renderLayout({ title: "Internship Enrollment Approved", content }),
    text: textLines(`Hello ${name},`, "Your Student Operations approval is complete.", `Student ID: ${studentId}`, `Dashboard ID: ${dashboardStudentId}`, `Internship: ${internship}`, `Start: ${startDate}`, `Dashboard: ${loginUrl}`),
    tags: [{ name: "category", value: "student-operations-approval" }],
  });
}
export async function sendCertificateEmail(
  params: CertificateEmailInput,
): Promise<EmailResult> {
  if (!params || typeof params !== "object") {
    throw new EmailServiceError("INVALID_CERTIFICATE_EMAIL_INPUT", "Certificate email details are invalid.", 400);
  }
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const certificateId = cleanString(params.certificateId, 120);
  if (!certificateId || !/^[A-Za-z0-9][A-Za-z0-9._/-]{2,119}$/.test(certificateId)) {
    throw new EmailServiceError("INVALID_CERTIFICATE_ID", "A valid certificate ID is required.", 400);
  }
  const verificationUrl = requireSafeUrl(params.verificationUrl, "Certificate verification URL");
  const internship = cleanString(params.internship, 200) || "CyberNet Careers Internship";
  const course = cleanString(params.course, 200);
  const issueDate = params.issueDate ? formatDate(params.issueDate) : "—";
  const filename = cleanString(params.pdfFilename, 150)
    .replace(/[\u0000-\u001F\u007F\\\/<>:"|?*]/g, "_") || `CyberNet-Certificate-${certificateId}.pdf`;
  let pdf: Buffer;
  if (params.pdfBuffer instanceof Uint8Array) {
    pdf = Buffer.from(params.pdfBuffer);
  } else if (typeof params.pdfBase64 === "string") {
    const base64 = params.pdfBase64.replace(/^data:application\/pdf;base64,/i, "").replace(/\s/g, "");
    if (base64.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 || !base64 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
      throw new EmailServiceError("INVALID_CERTIFICATE_PDF", "Certificate PDF data is invalid.", 400);
    }
    pdf = Buffer.from(base64, "base64");
  } else {
    throw new EmailServiceError("CERTIFICATE_PDF_MISSING", "A certificate PDF buffer or Base64 value is required.", 400);
  }
  if (!pdf.length || pdf.length > MAX_ATTACHMENT_BYTES) {
    throw new EmailServiceError("CERTIFICATE_PDF_SIZE_INVALID", "Certificate PDF must be between 1 byte and 8 MB.", 400);
  }
  if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new EmailServiceError("CERTIFICATE_PDF_INVALID", "The supplied attachment is not a valid PDF file.", 400);
  }
  const courseLine = course
    ? `<tr><td style="padding:10px 0;color:#667085;font-size:13px;">Course</td><td style="padding:10px 0;text-align:right;color:#173b80;font-weight:700;">${escapeHtml(course)}</td></tr>`
    : "";
  const content = `<div style="text-align:center;">
    <div style="display:inline-block;padding:7px 12px;border-radius:999px;background:#ecfdf3;color:#027a48;font-size:12px;font-weight:700;letter-spacing:.4px;">CERTIFICATE ISSUED</div>
    <h1 style="margin:18px 0 10px;font-size:28px;line-height:1.25;color:#173b80;">Congratulations, ${escapeHtml(name)}!</h1>
    <p style="margin:0 auto 24px;max-width:480px;font-size:15px;line-height:1.8;color:#475467;">Your CyberNet Careers certificate has been issued. Your official certificate PDF is attached to this email.</p>
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e4eaf2;border-radius:12px;padding:8px 18px;margin:0 0 24px;">
    <tr><td style="padding:10px 0;color:#667085;font-size:13px;">Certificate ID</td><td style="padding:10px 0;text-align:right;color:#173b80;font-weight:700;">${escapeHtml(certificateId)}</td></tr>
    <tr><td style="padding:10px 0;color:#667085;font-size:13px;">Internship</td><td style="padding:10px 0;text-align:right;color:#173b80;font-weight:700;">${escapeHtml(internship)}</td></tr>
    ${courseLine}
    <tr><td style="padding:10px 0;color:#667085;font-size:13px;">Issue Date</td><td style="padding:10px 0;text-align:right;color:#173b80;font-weight:700;">${escapeHtml(issueDate)}</td></tr>
  </table>
  <div style="text-align:center;margin:0 0 20px;">${actionButton("Verify Certificate", verificationUrl)}</div>
  <div style="padding:14px 16px;background:#f1f5fd;border:1px solid #d4e1fa;border-radius:10px;color:#475467;font-size:13px;line-height:1.7;text-align:left;">Keep the attached PDF for your records. Anyone can verify the certificate using the official verification link above. If you believe this email was sent to you by mistake, contact our support team.</div>`;
  return sendEmail({
    to: { email, name },
    subject: `Your CyberNet Careers Certificate - ${certificateId}`,
    html: renderLayout({
      title: "Your Certificate Has Been Issued",
      previewText: "Your official CyberNet Careers certificate PDF is attached.",
      content,
      footerText: "This is an official certificate notification from CyberNet Careers.",
    }),
    text: textLines(
      `Hello ${name},`,
      "",
      "Congratulations! Your CyberNet Careers certificate has been issued.",
      `Certificate ID: ${certificateId}`,
      `Internship: ${internship}`,
      course ? `Course: ${course}` : undefined,
      `Issue Date: ${issueDate}`,
      `Verify certificate: ${verificationUrl}`,
      "",
      "Your official certificate PDF is attached to this email.",
      `Support: ${getSupportEmail()}`,
    ),
    attachments: [{
      filename: filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`,
      content: pdf,
      contentType: "application/pdf",
    }],
    tags: [
      { name: "category", value: "certificate-issued" },
      { name: "certificate", value: "issued" },
    ],
  });
}
export async function sendPasswordResetEmail(params: {
  email: string;
  name: string;
  resetUrl: string;
  expiresInMinutes?: number;
  accountType?: "student" | "dashboard" | "admin" | "applicant" | "student-admin";
}): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const resetUrl = requireSafeUrl(params.resetUrl, "Password reset URL");
  const expiresIn = Number.isInteger(params.expiresInMinutes)
    ? Math.min(1440, Math.max(1, params.expiresInMinutes as number))
    : 30;
  const accountType = params.accountType || "student";
  const content = `<h1 style="color:#173b80;">Password Reset Request</h1><p>Hello ${escapeHtml(name)}, we received a request to reset your ${escapeHtml(accountType)} account password.</p>${actionButton("Reset Password", resetUrl)}<p style="margin-top:20px;">This link expires in ${expiresIn} minutes. If you did not request this reset, ignore this email.</p>`;
  return sendEmail({
    to: { email, name },
    subject: "CyberNet Careers Password Reset",
    html: renderLayout({ title: "Password Reset", content }),
    text: textLines(`Hello ${name},`, "A password reset was requested.", `Reset password: ${resetUrl}`, `Expires in: ${expiresIn} minutes`, "If you did not request this, ignore this email."),
    tags: [
      { name: "category", value: "password-reset" },
      { name: "account", value: accountType },
    ],
  });
}
export async function sendEmailVerificationEmail(params: {
  email: string;
  name: string;
  verificationUrl: string;
  expiresInMinutes?: number;
}): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name);
  const verificationUrl = requireSafeUrl(params.verificationUrl, "Verification URL");
  const expiresIn = Number.isInteger(params.expiresInMinutes)
    ? Math.min(1440, Math.max(1, params.expiresInMinutes as number))
    : 30;
  const content = `<h1 style="color:#173b80;">Verify Your Email</h1><p>Hello ${escapeHtml(name)}, verify your email address to continue.</p>${actionButton("Verify Email", verificationUrl)}<p style="margin-top:20px;">This verification link expires in ${expiresIn} minutes.</p>`;
  return sendEmail({
    to: { email, name },
    subject: "Verify Your CyberNet Careers Email",
    html: renderLayout({ title: "Email Verification", content }),
    text: textLines(`Hello ${name},`, "Please verify your email address.", `Verification link: ${verificationUrl}`, `Expires in: ${expiresIn} minutes`),
    tags: [{ name: "category", value: "email-verification" }],
  });
}
export async function sendNotificationEmail(params: {
  email: string;
  name?: string;
  subject: string;
  title: string;
  message: string;
  actionLabel?: string;
  actionUrl?: string;
}): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name || "Student");
  const title = cleanString(params.title, 200) || "CyberNet Careers Update";
  const message = cleanString(params.message, MAX_MESSAGE_LENGTH);
  if (!message) throw new EmailServiceError("MESSAGE_MISSING", "Notification message is required.", 400);
  const subject = normalizeSubject(params.subject);
  const actionUrl = params.actionUrl ? requireSafeUrl(params.actionUrl, "Action URL") : "";
  const action = actionUrl ? actionButton(params.actionLabel || "Open", actionUrl) : "";
  const content = `<h1 style="color:#173b80;">${escapeHtml(title)}</h1><p style="font-size:15px;line-height:1.8;white-space:pre-line;">Hello ${escapeHtml(name)},<br><br>${escapeHtml(message)}</p>${action ? `<div style="margin-top:20px;">${action}</div>` : ""}`;
  return sendEmail({
    to: { email, name },
    subject,
    html: renderLayout({ title, previewText: title, content }),
    text: textLines(`Hello ${name},`, "", message, actionUrl ? `${params.actionLabel || "Open"}: ${actionUrl}` : ""),
    tags: [{ name: "category", value: "notification" }],
  });
}
export function getEmailServiceStatus(): {
  provider: EmailProvider;
  configured: boolean;
  fromConfigured: boolean;
} {
  const apiKey = getEnv("RESEND_API_KEY");
  const fromValue = getFromEmail();
  let fromConfigured = false;
  if (fromValue) {
    try {
      parseFromAddress(fromValue);
      fromConfigured = true;
    } catch {
      fromConfigured = false;
    }
  }
  return {
    provider: PROVIDER,
    configured: /^re_[A-Za-z0-9_-]+$/.test(apiKey),
    fromConfigured,
  };
}
export type InternshipInvitationEmailInput = {
  email: string;
  name?: string;
  internshipName: string;
  applicationUrl: string;
  campaignId: string;
  unsubscribeUrl: string;
};
export async function sendInternshipInvitationEmail(params: InternshipInvitationEmailInput): Promise<EmailResult> {
  const email = normalizeEmail(params.email);
  const name = normalizeName(params.name || "Candidate");
  const internship = cleanString(params.internshipName, 200);
  const campaignId = cleanString(params.campaignId, 100);
  if (!internship || !/^[A-Za-z0-9_-]{3,100}$/.test(campaignId)) throw new EmailServiceError("INVALID_INVITATION", "Internship and campaign ID are required.", 400);
  const applicationUrl = requireSafeUrl(params.applicationUrl, "Application URL");
  const unsubscribeUrl = requireSafeUrl(params.unsubscribeUrl, "Unsubscribe URL");
  if (new URL(applicationUrl).origin !== new URL(getAppUrl()).origin || new URL(unsubscribeUrl).origin !== new URL(getAppUrl()).origin) throw new EmailServiceError("INVALID_INVITATION_URL", "Invitation links must use the official portal.", 400);
  const content = `<div style="text-align:center;color:#173b80;font-size:13px;font-weight:700;letter-spacing:1px;">APPLICATIONS OPEN</div><h1 style="font-size:28px;color:#173b80;line-height:1.3;">Internship Invitation</h1><p>Hello ${escapeHtml(name)},</p><p>CyberNet Careers invites you to apply for our internship program.</p><div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:20px;color:#173b80;font-size:21px;font-weight:700;">${escapeHtml(internship)}</div><p>Submit your application through our official portal. Applications are reviewed for eligibility, followed by the applicable selection and assessment process.</p><p>${actionButton("Apply Now", applicationUrl)}</p><p style="font-size:13px;color:#475467;">An invitation does not guarantee selection.</p><p style="font-size:12px;"><a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe from internship invitations</a></p>`;
  return sendEmail({to: {email, name}, subject: "CyberNet Careers | Internship Applications Open", html: renderLayout({title: "Internship Invitation", content}), text: textLines(`Hello ${name},`, `Applications are open for ${internship}.`, `Apply: ${applicationUrl}`, "Applications are subject to eligibility and selection. An invitation does not guarantee selection.", `Unsubscribe: ${unsubscribeUrl}`), tags: [{name: "category", value: "internship-invitation"}], idempotencyKey: `invitation-${crypto.createHash("sha256").update(JSON.stringify([campaignId, email])).digest("hex")}`});
}
const emailService = {
  sendInternshipInvitationEmail,
  sendEmail,
  sendStudentAdminOtpEmail,
  sendStudentAdminRegistrationConfirmationEmail,
  sendStudentCredentialsEmail,
  sendDashboardCredentialsEmail,
  sendApplicationApprovalEmail,
  sendPaymentReceiptEmail,
  sendAssessmentResultEmail,
  sendStudentOperationsApprovalEmail,
  sendCertificateEmail,
  sendPasswordResetEmail,
  sendEmailVerificationEmail,
  sendNotificationEmail,
  getEmailServiceStatus,
};
export default emailService;
