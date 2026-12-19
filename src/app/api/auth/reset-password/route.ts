import "server-only";
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import StudentModel, { canStudentAccessInitialPortal } from "@/models/Student";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const INVALID = "The recovery link is invalid or expired. Please request a new link.";

type ResetRecord = {
  _id: string;
  tokenHash: string;
  studentId: string;
  email: string;
  credentialFingerprint: string;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
};

function reply(status: number, code: string, message: string) {
  return NextResponse.json({ success: status === 200, code, message }, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
}

function invalid() {
  return reply(400, "INVALID_RESET_TOKEN", INVALID);
}

export async function POST(request: NextRequest) {
  if (process.env.PASSWORD_RECOVERY_ENABLED !== "true") return reply(503, "RECOVERY_UNAVAILABLE", "Password recovery is temporarily unavailable.");
  try {
    const origin = new URL(process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://www.cncareers.me");
    if (origin.protocol !== "https:" || origin.username || origin.password || request.headers.get("origin") !== origin.origin) return reply(403, "REQUEST_DENIED", "Request denied.");
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return reply(415, "INVALID_CONTENT_TYPE", "JSON is required.");
    const reader = request.body?.getReader();
    if (!reader) return invalid();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) { await reader.cancel(); return reply(413, "REQUEST_TOO_LARGE", "Request too large."); }
      chunks.push(value);
    }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return invalid(); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return invalid();
    const { token, mode, password, confirmPassword } = body as Record<string, unknown>;
    if (mode !== "student" || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return invalid();
    if (typeof password !== "string" || password.length < 12 || password.length > 128 || password.includes("\u0000") || !password.trim() || password !== confirmPassword) return reply(400, "INVALID_PASSWORD", "Use a password of 12 to 128 characters and matching confirmation.");
    await connectDB();
    const db = StudentModel.db.db;
    if (!db) throw new Error("DATABASE_UNAVAILABLE");
    const resets = db.collection<ResetRecord>("password_recovery_tokens");
    const tokenHash = digest(token);
    const lookup = { tokenHash, consumedAt: null, expiresAt: { $gt: new Date() } };
    const candidate = await resets.findOne(lookup);
    if (!candidate || !/^[a-f0-9]{24}$/i.test(candidate.studentId) || candidate._id !== `student:${candidate.studentId}`) return invalid();
    const preliminary = await StudentModel.findById(candidate.studentId).select("+loginPasswordHash").maxTimeMS(5000).exec();
    if (!preliminary || preliminary.emailVerified !== true || preliminary.email !== candidate.email || !canStudentAccessInitialPortal(preliminary) || !preliminary.loginPasswordHash || digest(preliminary.loginPasswordHash) !== candidate.credentialFingerprint) return invalid();
    const newHash = await hashPassword(password);
    const session = await StudentModel.db.startSession();
    let changed = false;
    try {
      changed = await session.withTransaction(async () => {
        const now = new Date();
        const reset = await resets.findOne({ _id: candidate._id, tokenHash, consumedAt: null, expiresAt: { $gt: now } }, { session });
        if (!reset || reset.studentId !== candidate.studentId || reset.email !== candidate.email || reset.credentialFingerprint !== candidate.credentialFingerprint || !(reset.createdAt instanceof Date) || reset.createdAt > now || reset.expiresAt.getTime() - reset.createdAt.getTime() !== 15 * 60_000) return false;
        const student = await StudentModel.findById(reset.studentId).select("+loginPasswordHash").session(session).exec();
        if (!student || student.emailVerified !== true || student.email !== reset.email || !canStudentAccessInitialPortal(student, now) || !student.loginPasswordHash || digest(student.loginPasswordHash) !== reset.credentialFingerprint) return false;
        const version = student.applicantSessionVersion ?? 0;
        if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) return false;
        const consumed = await resets.updateOne({ _id: reset._id, tokenHash, consumedAt: null, expiresAt: { $gt: now } }, { $set: { consumedAt: now } }, { session });
        if (consumed.modifiedCount !== 1) throw new Error("RESET_CONFLICT");
        const updated = await StudentModel.updateOne({ _id: student._id, loginPasswordHash: student.loginPasswordHash, applicantSessionVersion: student.applicantSessionVersion ?? { $exists: false }, loginEnabled: true, emailVerified: true, isActive: true, initialCredentialsRevokedAt: null }, { $set: { loginPasswordHash: newHash, passwordChangedAt: now, applicantSessionVersion: version + 1, loginAttempts: 0, accountLocked: false, lockedUntil: null } }, { session, runValidators: true }).exec();
        if (updated.modifiedCount !== 1) throw new Error("RESET_CONFLICT");
        return true;
      }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
    } finally {
      await session.endSession();
    }
    if (!changed) return invalid();
    return reply(200, "PASSWORD_RESET_SUCCESS", "Password updated successfully. Please sign in with your new password.");
  } catch {
    console.error("[PASSWORD_RECOVERY] Reset completion failed");
    return reply(503, "RECOVERY_UNAVAILABLE", "Unable to complete password recovery. Please try again or request a new link.");
  }
}
