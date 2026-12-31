import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import nodemailer from "nodemailer";
import connectDB from "@/lib/mongodb";
import Application from "@/models/Application";
import EmailVerification from "@/models/EmailVerification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const COOLDOWN = 60;
const MAX_RESENDS = 5;
const MAX_ATTEMPTS = 5;
const MAX_BODY_BYTES = 4096;

function respond(body: Record<string, unknown>, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers } });
}

function fail(message: string, code: string, status: number, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return respond({ success: false, message, error: message, code, ...extra }, status, headers);
}

function validEmail(email: string) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 2)}********@${domain}`;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

async function readBody(request: NextRequest): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RangeError("Body too large");
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    reader.releaseLock();
  }
}

function cooldown(sentAt: Date) {
  const retryAfter = Math.max(1, Math.ceil((sentAt.getTime() + COOLDOWN * 1000 - Date.now()) / 1000));
  return fail(`Please wait ${retryAfter} seconds before requesting another OTP.`, "OTP_COOLDOWN", 429, { retryAfter, cooldown: retryAfter }, { "Retry-After": String(retryAfter) });
}

function createTransporter() {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  const port = Number(process.env.SMTP_PORT ?? 465);
  if (!host || !user || !pass?.trim() || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid SMTP configuration");
  return nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass }, tls: { minVersion: "TLSv1.2" }, connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 20000 });
}

export async function POST(request: NextRequest) {
  const requestId = crypto.randomUUID();
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") return fail("Invalid request origin.", "INVALID_ORIGIN", 403);
    const origin = request.headers.get("origin");
    if (origin && origin !== request.nextUrl.origin && origin !== "https://cncareers.me" && origin !== "https://www.cncareers.me") return fail("Invalid request origin.", "INVALID_ORIGIN", 403);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return fail("Invalid request format.", "UNSUPPORTED_CONTENT_TYPE", 415);
    let raw: unknown;
    try { raw = await readBody(request); } catch (error) { return fail("Invalid or oversized request body.", "INVALID_REQUEST_BODY", error instanceof RangeError ? 413 : 400); }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("Invalid request body.", "INVALID_REQUEST_BODY", 400);
    const body = raw as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!validEmail(email)) return fail("A valid registration email is required.", "INVALID_EMAIL", 400);
    const expiryMinutes = Number(process.env.OTP_EXPIRE_MINUTES?.trim() || 10);
    if (!Number.isInteger(expiryMinutes) || expiryMinutes < 1 || expiryMinutes > 60) return fail("Email verification is temporarily unavailable.", "OTP_CONFIGURATION_ERROR", 503);
    await connectDB();
    if (await Application.exists({ email })) return fail("An application already exists for this email address.", "APPLICATION_ALREADY_EXISTS", 409);
    const session = await EmailVerification.findOne({ email }).select("+otpHash").exec();
    if (!session) return fail("OTP session not found. Please submit your application again.", "OTP_SESSION_NOT_FOUND", 404);
    if (session.verifiedAt || session.pendingApplication?.email !== email || !/^[a-f0-9]{64}$/.test(session.otpHash)) return fail("Invalid verification session. Please submit your application again.", "INVALID_APPLICATION_SESSION", 409);
    if (!Number.isInteger(session.resendCount) || session.resendCount < 0 || session.resendCount >= MAX_RESENDS) return fail("OTP resend limit reached. Please try again later.", "OTP_RESEND_LIMIT", 429);
    const now = new Date();
    if (!(session.lastSentAt instanceof Date) || !Number.isFinite(session.lastSentAt.getTime())) return fail("Invalid verification session.", "INVALID_APPLICATION_SESSION", 409);
    if (now.getTime() - session.lastSentAt.getTime() < COOLDOWN * 1000) return cooldown(session.lastSentAt);
    const otp = crypto.randomInt(0, 1000000).toString().padStart(6, "0");
    const otpHash = crypto.createHash("sha256").update(otp, "utf8").digest("hex");
    const expiresAt = new Date(now.getTime() + expiryMinutes * 60000);
    const transporter = createTransporter();
    try {
      const claim = await EmailVerification.updateOne({ _id: session._id, email, otpHash: session.otpHash, verifiedAt: null, lastSentAt: { $lte: new Date(now.getTime() - COOLDOWN * 1000) }, resendCount: { $gte: 0, $lt: MAX_RESENDS }, "pendingApplication.email": email }, { $set: { otpHash, attempts: 0, maxAttempts: MAX_ATTEMPTS, expiresAt, lastSentAt: now }, $inc: { resendCount: 1 } }, { runValidators: true }).exec();
      if (claim.modifiedCount !== 1) return fail("Verification session changed. Please wait before retrying.", "OTP_SESSION_CHANGED", 409);
      const name = session.pendingApplication.fullName;
      const delivery = await transporter.sendMail({
        from: process.env.EMAIL_FROM?.trim() || `CyberNet Careers <${process.env.SMTP_USER?.trim()}>`,
        to: email,
        subject: "CyberNet Careers | Email Verification OTP",
        text: `Hello ${name},\n\nYour verification code is ${otp}. It expires in ${expiryMinutes} minutes. Never share this code.`,
        html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CyberNet Careers Email Verification</title></head><body style="margin:0;padding:24px 12px;background:#f4f8ff;font-family:Arial,Helvetica,sans-serif;color:#0f172a"><main style="width:100%;max-width:600px;margin:0 auto;background:#fff;border:1px solid #dbe7ff;border-radius:16px;overflow:hidden"><header style="padding:24px;text-align:center;background:#2563eb;color:#fff;font-size:22px;font-weight:800">CyberNet Careers</header><section style="padding:28px 24px;text-align:center"><h1 style="margin:0;text-align:center;font-size:25px">Verify Your Email</h1><p style="color:#475569;line-height:1.6">Hello ${escapeHtml(name)}, use this verification code to continue your application.</p><div style="margin:24px 0;padding:24px;text-align:center;background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px"><div style="font-size:11px;letter-spacing:2px;color:#64748b;font-weight:700">VERIFICATION CODE</div><div style="margin-top:12px;color:#2563eb;font-size:34px;font-weight:800;letter-spacing:8px">${otp}</div></div><p style="color:#475569">This code expires in <strong>${expiryMinutes} minutes</strong>.</p><p style="padding:14px;background:#f8fafc;border-radius:10px;color:#334155;line-height:1.6">Never share this one-time code. If you did not request it, ignore this email.</p></section><footer style="padding:18px;text-align:center;background:#f8fafc;color:#64748b;font-size:12px">Automated email — please do not reply.</footer></main></body></html>`,
      });
      if (!delivery.accepted.length) throw new Error("Email not accepted");
    } catch {
      return fail("Unable to complete OTP resend. Please wait before retrying.", "OTP_RESEND_FAILED", 503, { cooldown: COOLDOWN, requestId });
    } finally {
      transporter.close();
    }
    return respond({ success: true, message: "A new OTP has been sent to your registered email.", email: maskEmail(email), otpRequired: true, requiresOtp: true, emailVerified: false, applicationCreated: false, planSelected: false, paymentRequired: false, expiresInMinutes: expiryMinutes, otpExpiresInMinutes: expiryMinutes, expiresInSeconds: expiryMinutes * 60, resendCooldownSeconds: COOLDOWN, resendAvailableIn: COOLDOWN, cooldown: COOLDOWN, requestId });
  } catch {
    console.error("[APPLY/RESEND] Request failed", { requestId });
    return fail("Unable to resend OTP. Please try again later.", "OTP_RESEND_FAILED", 503, { requestId });
  }
}

function methodNotAllowed() {
  return fail("Use POST /api/apply/resend to resend the OTP.", "METHOD_NOT_ALLOWED", 405, {}, { Allow: "POST, OPTIONS" });
}

export async function GET() { return methodNotAllowed(); }
export async function PUT() { return methodNotAllowed(); }
export async function PATCH() { return methodNotAllowed(); }
export async function DELETE() { return methodNotAllowed(); }
export async function OPTIONS() { return respond({ success: true, methods: ["POST", "OPTIONS"] }, 200, { Allow: "POST, OPTIONS" }); }
