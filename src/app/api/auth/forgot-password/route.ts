import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import StudentModel, { canStudentAccessInitialPortal } from "@/models/Student";
import { sendPasswordResetEmail } from "@/services/email.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

const TTL_MINUTES = 15;
const WINDOW_MS = 15 * 60_000;
const MESSAGE = "If an eligible account exists, password recovery instructions will be sent to its registered email.";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function reply(status = 202) {
  return NextResponse.json({ success: status === 202, message: status === 202 ? MESSAGE : "Password recovery is temporarily unavailable." }, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
}

export async function POST(request: NextRequest) {
  if (process.env.PASSWORD_RECOVERY_ENABLED !== "true") return reply(503);
  try {
    const origin = new URL(process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://www.cncareers.me");
    if (origin.protocol !== "https:" || origin.username || origin.password) return reply(503);
    if (request.headers.get("origin") !== origin.origin || !request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply();
    const reader = request.body?.getReader();
    if (!reader) return reply();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2048) { await reader.cancel(); return reply(); }
      chunks.push(value);
    }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return reply(); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply();
    const input = body as Record<string, unknown>;
    const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    if (input.mode !== "student" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply();
    await connectDB();
    const db = StudentModel.db.db;
    if (!db) return reply(503);
    const now = new Date();
    const limits = db.collection<{ _id: string; expiresAt: Date }>("password_recovery_limits");
    const bucket = Math.floor(now.getTime() / WINDOW_MS);
    const key = digest(`student:${email}:${bucket}`);
    try { await limits.insertOne({ _id: key, expiresAt: new Date((bucket + 2) * WINDOW_MS) }); }
    catch (error) { if ((error as { code?: number })?.code === 11000) return reply(); throw error; }
    const students = await StudentModel.find({ email, emailVerified: true, isActive: true, loginEnabled: true }).select("+loginPasswordHash").limit(2).maxTimeMS(5000).exec();
    const student = students[0];
    if (students.length !== 1 || !student || !canStudentAccessInitialPortal(student) || !student.loginPasswordHash) return reply();
    const token = randomBytes(32).toString("hex");
    const resets = db.collection<{ _id: string; tokenHash: string; studentId: string; email: string; credentialFingerprint: string; createdAt: Date; expiresAt: Date; consumedAt: Date | null }>("password_recovery_tokens");
    const resetId = `student:${String(student._id)}`;
    const tokenHash = digest(token);
    await resets.replaceOne({ _id: resetId }, { tokenHash, studentId: String(student._id), email, credentialFingerprint: digest(student.loginPasswordHash), createdAt: now, expiresAt: new Date(now.getTime() + TTL_MINUTES * 60_000), consumedAt: null }, { upsert: true });
    const url = new URL("/reset-password", origin.origin);
    url.hash = new URLSearchParams({ token, mode: "student" }).toString();
    try {
      const result = await sendPasswordResetEmail({ email, name: student.fullName, resetUrl: url.toString(), expiresInMinutes: TTL_MINUTES, accountType: "student" });
      if (!result.success) throw new Error("EMAIL_NOT_ACCEPTED");
    } catch {
      await resets.deleteOne({ _id: resetId, tokenHash });
      console.error("[PASSWORD_RECOVERY] Email not accepted");
    }
    return reply();
  } catch {
    console.error("[PASSWORD_RECOVERY] Request failed");
    return reply();
  }
}
