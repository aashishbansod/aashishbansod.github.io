import "server-only";
import { sendStudentCredentialsEmail as sendAssessmentCredentials, sendDashboardCredentialsEmail as sendDashboardCredentials, sendPaymentReceiptEmail as sendVerifiedReceipt, sendEmail as sendResendEmail, getEmailServiceStatus, type DashboardCredentialsEmailInput, type EmailResult } from "@/services/email.service";
import nodemailer, {
  type SendMailOptions,
  type Transporter,
} from "nodemailer";
const SMTP_HOST = (process.env.SMTP_HOST || "smtp.gmail.com").trim();
const SMTP_PORT = Number(process.env.SMTP_PORT || "465");
const SMTP_USER = (process.env.SMTP_USER || "").trim();
const SMTP_PASS = (process.env.SMTP_PASS || "").trim();
const OTP_EXPIRE_MINUTES = Math.max(
  1,
  Math.min(60, Number.parseInt(process.env.OTP_EXPIRE_MINUTES || "10", 10) || 10),
);
const EMAIL_FROM =
  (process.env.SMTP_FROM_EMAIL || process.env.EMAIL_FROM || "").trim() ||
  `CyberNet Careers <${SMTP_USER || "no-reply@cybernetsystems.tech"}>`;
export type OTPPurpose =
  | "registration"
  | "login"
  | "reset-password"
  | "verification";
const OTP_PURPOSES: readonly OTPPurpose[] = [
  "registration",
  "login",
  "reset-password",
  "verification",
];
export interface StudentCredentialsEmailData {
  studentEmail: string;
  studentName: string;
  studentId: string;
  password: string;
  internshipName?: string;
  selectedDomain?: string;
  loginUrl?: string;
  communityUrl?: string;
}
export interface PaymentReceiptEmailData {
  reviewReady?: boolean;
  studentEmail: string;
  studentName: string;
  studentId?: string;
  paymentId: string;
  orderId?: string;
  amount: number;
  currency?: string;
  planName?: string;
  planDuration?: string;
  paidAt?: Date | string | number;
  receiptUrl?: string;
}
function normalizeEmail(email: string): string {
  return String(email || "").trim().toLowerCase();
}
function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[A-Za-z0-9.!#$%&'+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email);
}
function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
function cleanText(value: unknown, maxLength = 500): string {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLength);
}
function getPurposeLabel(purpose: OTPPurpose): string {
  switch (purpose) {
    case "registration":
      return "Registration";
    case "login":
      return "Login";
    case "reset-password":
      return "Password Reset";
    default:
      return "Email Verification";
  }
}
function validateSMTPConfig(): void {
  if (!SMTP_HOST) throw new Error("SMTP_HOST is not configured.");
  if (!SMTP_USER) throw new Error("SMTP_USER is not configured.");
  if (!SMTP_PASS) throw new Error("SMTP_PASS is not configured.");
  if (!Number.isInteger(SMTP_PORT) || SMTP_PORT < 1 || SMTP_PORT > 65535) {
    throw new Error("SMTP_PORT must be a valid port between 1 and 65535.");
  }
  if (!EMAIL_FROM) throw new Error("EMAIL_FROM is not configured.");
}
const transporter: Transporter = nodemailer.createTransport({
  host: SMTP_HOST,
  port: SMTP_PORT,
  secure: SMTP_PORT === 465,
  requireTLS: SMTP_PORT !== 465,
  auth: {
    user: SMTP_USER,
    pass: SMTP_PASS,
  },
  pool: true,
  maxConnections: 3,
  maxMessages: 100,
  connectionTimeout: 15000,
  greetingTimeout: 15000,
  socketTimeout: 25000,
  tls: {
    minVersion: "TLSv1.2",
  },
});
export async function verifyMailConnection(): Promise<void> {
  validateSMTPConfig();
  try {
    await transporter.verify();
    console.info("CyberNet Careers SMTP connection verified.");
  } catch (error) {
    console.error(
      "CyberNet Careers SMTP verification failed:",
      "SMTP operation failed",
    );
    throw new Error("Unable to connect to the SMTP email server.");
  }
}
async function sendEmail(options: SendMailOptions): Promise<void> {
  validateSMTPConfig();
  if (!options.to) {
    throw new Error("Email recipient is required.");
  }
  const recipients = Array.isArray(options.to) ? options.to : [options.to];
  if (recipients.length === 0) {
    throw new Error("At least one email recipient is required.");
  }
  try {
    const result = await transporter.sendMail({
      ...options,
      from: options.from || EMAIL_FROM,
    });
    if (!result.accepted?.length || result.rejected?.length) {
      throw new Error("SMTP did not accept all email recipients.");
    }
    console.info(
      `CyberNet Careers email accepted by SMTP. Message ID: ${result.messageId}`,
    );
  } catch (error) {
    console.error(
      "CyberNet Careers email sending failed:",
      "SMTP operation failed",
    );
    throw error instanceof Error
      ? error
      : new Error("Email delivery failed.");
  }
}
interface EmailShellOptions {
  eyebrow: string;
  title: string;
  subtitle: string;
  content: string;
  footer?: string;
}
function emailShell({
  eyebrow,
  title,
  subtitle,
  content,
  footer = "Automated message from CyberNet Careers. Please do not reply.",
}: EmailShellOptions): string {
  const safeEyebrow = escapeHtml(eyebrow.toUpperCase());
  const safeTitle = escapeHtml(title);
  const safeSubtitle = escapeHtml(subtitle);
  const safeFooter = escapeHtml(footer);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${safeTitle} | CyberNet Careers</title>
<style>
@media screen and (max-width:620px) {
.outer-pad{padding:12px 8px!important}
.card-pad{padding:22px 18px!important}
.brand-pad{padding:16px 14px!important}
.mail-title{font-size:23px!important}
.otp-code{font-size:27px!important;letter-spacing:4px!important}
}
</style>
</head>
<body style="margin:0;padding:0;background:#f1f5fb;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
<div style="display:none!important;max-height:0;overflow:hidden;opacity:0;">${safeSubtitle}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f1f5fb;border-collapse:collapse;">
<tr><td align="center" class="outer-pad" style="padding:24px 12px;">
<table role="presentation" width="440" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:440px;margin:0 auto;border-collapse:separate;border-spacing:0;background:#ffffff;border:1px solid #dce5f2;border-radius:14px;overflow:hidden;table-layout:fixed;">
<tr><td align="center" class="brand-pad" style="padding:22px 24px;background:#163b8c;background-image:linear-gradient(120deg,#10254a,#245be8);text-align:center;">
<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:0 auto;"><tr>
<td align="center" valign="middle" style="width:38px;height:38px;border-radius:10px;background:#ffffff;color:#245be8;font-size:20px;line-height:38px;font-weight:800;">C</td>
<td align="left" valign="middle" style="padding-left:11px;">
<div style="font-size:18px;line-height:1.3;font-weight:700;color:#ffffff;">CyberNet Careers</div>
<div style="margin-top:4px;font-size:9px;line-height:1.4;font-weight:700;letter-spacing:1.5px;color:#dbeafe;">${safeEyebrow}</div>
</td>
</tr></table>
</td></tr>
<tr><td align="center" class="card-pad" style="padding:30px 34px;background:#ffffff;color:#0f172a;text-align:center;">
<h1 class="mail-title" style="margin:0 0 10px;font-size:28px;line-height:1.25;font-weight:750;letter-spacing:-.4px;color:#163b8c;text-align:center;">${safeTitle}</h1>
<p style="margin:0 0 24px;font-size:14px;line-height:1.7;color:#52627a;text-align:center;">${safeSubtitle}</p>
${content}
</td></tr>
<tr><td align="center" style="padding:16px 22px;background:#f8faff;border-top:1px solid #e5edf7;text-align:center;font-size:10px;line-height:1.7;color:#738198;">
<strong style="color:#425574;">CyberNet Careers · CyberNet Technology</strong><br>${safeFooter}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
function detailPanel(label: string, value: string): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 12px;border-collapse:separate;border-spacing:0;background:#f3f7ff;border:1px solid #d7e4fb;border-radius:10px;">
<tr><td align="center" style="padding:13px 15px;text-align:center;">
<div style="margin:0 0 5px;font-size:9px;line-height:1.5;font-weight:700;letter-spacing:.9px;text-transform:uppercase;color:#607697;">${escapeHtml(label)}</div>
<div style="font-size:14px;line-height:1.6;font-weight:700;overflow-wrap:anywhere;color:#163b8c;">${escapeHtml(value)}</div>
</td></tr>
</table>`;
}
export async function sendOTPEmail(
  studentEmail: string,
  secondValue: string,
  thirdValue: string,
  selectedDomain?: string,
): Promise<void> {
  const email = normalizeEmail(studentEmail);
  if (!email || !isValidEmail(email)) {
    throw new Error("A valid student email address is required.");
  }
  const second = cleanText(secondValue, 120);
  const third = cleanText(thirdValue, 120);
  if (!second || !third) {
    throw new Error("OTP information is incomplete.");
  }
  let studentName = "Student";
  let otp = "";
  let purpose: OTPPurpose = "registration";
  if (/^\d{4,8}$/.test(second) && OTP_PURPOSES.includes(third as OTPPurpose)) {
    otp = second;
    purpose = third as OTPPurpose;
  } else {
    studentName = second || "Student";
    otp = third;
  }
  if (!/^\d{4,8}$/.test(otp)) {
    throw new Error("Invalid OTP format.");
  }
  const purposeLabel = getPurposeLabel(purpose);
  const domain = cleanText(selectedDomain, 120);
  const domainHtml = domain ? detailPanel("Internship domain", domain) : "";
  const domainText = domain ? `\nInternship domain: ${domain}` : "";
  const safeName = escapeHtml(studentName);
  const safeOtp = escapeHtml(otp);
  const content = `
<p style="margin:0 0 12px;font-size:14px;line-height:1.7;color:#334155;text-align:center;">Hello <strong>${safeName}</strong>,</p>
<p style="margin:0 0 14px;font-size:13px;line-height:1.7;color:#52627a;text-align:center;">Enter this one-time code on CyberNet Careers to verify your email. Never share it with anyone.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:16px 0;border-collapse:separate;border-spacing:0;table-layout:fixed;"><tr><td align="center" style="padding:16px 8px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;text-align:center;">
<div style="margin-bottom:8px;font-size:9px;line-height:1.4;font-weight:700;letter-spacing:1.4px;color:#627694;">VERIFICATION CODE</div>
<div class="otp-code" style="font-family:Consolas,'Courier New',monospace;font-size:32px;line-height:1.3;font-weight:700;letter-spacing:7px;color:#245be8;overflow-wrap:anywhere;">${safeOtp}</div>
</td></tr></table>
<p style="margin:0 0 12px;font-size:12px;line-height:1.6;color:#52627a;text-align:center;">This code expires in <strong>${OTP_EXPIRE_MINUTES} minutes</strong>.</p>
${domainHtml}
<p style="margin:0;padding:11px 12px;background:#f3f7ff;border:1px solid #d7e4fb;border-radius:8px;color:#163b8c;font-size:11px;line-height:1.6;text-align:center;"><strong>Security:</strong> Never share this OTP.</p>`;
  const text = `Hello ${studentName},
Your CyberNet Careers ${purposeLabel.toLowerCase()} code is: ${otp}${domainText}
This code expires in ${OTP_EXPIRE_MINUTES} minutes. Never share it with anyone.
CyberNet Careers · CyberNet Technology`;
  await sendEmail({
    to: email,
    subject: `CyberNet Careers — ${purposeLabel} code`,
    text,
    html: emailShell({
      eyebrow: purposeLabel,
      title: "Verify your email",
      subtitle: "Enter the one-time code below to continue your application.",
      content,
      footer: `OTP expires in ${OTP_EXPIRE_MINUTES} minutes. If you did not request it, ignore this email.`,
    }),
  });
}
export async function sendApplicationOTP(
  studentEmail: string,
  studentName: string,
  otp: string,
  selectedDomain?: string,
): Promise<void> {
  await sendOTPEmail(studentEmail, studentName, otp, selectedDomain);
}
function requireAccepted(result: EmailResult): EmailResult {
  if (!result.success || typeof result.messageId !== "string" || !result.messageId.trim()) {
    throw Object.assign(new Error("Email was not accepted by the provider."), { code: "EMAIL_NOT_ACCEPTED" });
  }
  return result;
}
export function getEmailProviderConfiguration() {
  return {
    smtpConfigured: Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS && EMAIL_FROM && Number.isInteger(SMTP_PORT) && SMTP_PORT > 0 && SMTP_PORT <= 65535),
    resend: getEmailServiceStatus(),
  };
}
export async function sendResendTestEmail(studentEmail: string): Promise<EmailResult> {
  const email = normalizeEmail(studentEmail);
  if (!isValidEmail(email)) throw new Error("A valid email address is required.");
  return requireAccepted(await sendResendEmail({
    to: email,
    subject: "CyberNet Careers — Resend service test",
    text: "CyberNet Careers Resend provider test.",
    html: emailShell({ eyebrow: "System test", title: "Resend provider test", subtitle: "This message tests the provider used for credentials and payment receipts.", content: "<p>This is an automated provider test.</p>" }),
    tags: [{ name: "category", value: "provider-test" }],
  }));
}
export async function sendStudentCredentialsEmail(data: StudentCredentialsEmailData): Promise<EmailResult> {
  return requireAccepted(await sendAssessmentCredentials({
    studentEmail: data.studentEmail,
    studentName: data.studentName,
    studentId: data.studentId,
    password: data.password,
    internshipName: data.selectedDomain || data.internshipName,
    loginUrl: data.loginUrl,
  }));
}
export async function sendDashboardCredentialsEmail(data: DashboardCredentialsEmailInput): Promise<EmailResult> {
  return requireAccepted(await sendDashboardCredentials(data));
}
export async function sendApprovalEmail(
  data: StudentCredentialsEmailData,
): Promise<void> {
  await sendStudentCredentialsEmail(data);
}
export async function sendApplicationApprovalEmail(
  data: StudentCredentialsEmailData,
): Promise<void> {
  await sendStudentCredentialsEmail(data);
}
export async function sendStudentLoginCredentials(
  studentEmail: string,
  studentName: string,
  studentId: string,
  password: string,
): Promise<void> {
  await sendStudentCredentialsEmail({
    studentEmail,
    studentName,
    studentId,
    password,
  });
}
export async function sendPaymentReceiptEmail(data: PaymentReceiptEmailData): Promise<EmailResult> {
  const paymentDate = data.paidAt === undefined ? undefined : data.paidAt instanceof Date ? new Date(data.paidAt.getTime()) : typeof data.paidAt === "number" ? new Date(data.paidAt) : new Date(data.paidAt);
  if (paymentDate && !Number.isFinite(paymentDate.getTime())) throw new Error("Invalid payment date.");
  return requireAccepted(await sendVerifiedReceipt({
    email: data.studentEmail,
    name: data.studentName,
    studentId: data.studentId,
    paymentId: data.paymentId,
    orderId: data.orderId,
    amount: data.amount,
    currency: data.currency,
    plan: [data.planName, data.planDuration].filter(Boolean).join(" · "),
    paymentDate,
    reviewReady: data.reviewReady === true,
  }));
}
export async function sendTestEmail(studentEmail: string): Promise<void> {
  const email = normalizeEmail(studentEmail);
  if (!email || !isValidEmail(email)) {
    throw new Error("A valid email address is required.");
  }
  const content = `
<p style="margin:0 0 12px;font-size:13px;line-height:1.7;color:#334155;text-align:center;">Your CyberNet Careers email service is working.</p>
<p style="margin:0;padding:12px 13px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;color:#163b8c;font-size:12px;line-height:1.6;font-weight:700;text-align:center;">Email delivery test successful.</p>`;
  await sendEmail({
    to: email,
    subject: "CyberNet Careers — Email service test",
    text: "CyberNet Careers email service test successful.",
    html: emailShell({
      eyebrow: "System test",
      title: "Email service is working",
      subtitle: "This is a test message to verify email delivery.",
      content,
      footer: "This is an automated test message.",
    }),
  });
}
export default transporter;
