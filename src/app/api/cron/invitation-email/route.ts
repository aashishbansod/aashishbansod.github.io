import "server-only";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getInvitationEmailJobModel, getInvitationEmailNextAttemptAt, INVITATION_EMAIL_JOB_LIMITS } from "@/models/InvitationEmailJob";
import { canStudentAdminManageEmailCenter, canStudentAdminSendInternshipInvitations, getStudentAdminModel, hasStudentAdminMainApproval, type StudentAdminAccessRecord } from "@/models/StudentAdmin";
import { getInvitationEmailConfig, sendInternshipInvitationEmail, type InvitationEmailResult } from "@/services/invitation-email.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

const WORKER_ID = `invitation-email-${randomUUID()}`;
const SUPPRESSION_COLLECTION = "internship_invitation_suppressions";

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFKC").replace(/\u0000/g, "").trim() : "";
}
function positiveInteger(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}
function safeSecretEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
function authorizeCron(request: NextRequest): boolean {
  const configured = normalizeText(process.env.CRON_SECRET);
  if (Buffer.byteLength(configured, "utf8") < 32) return false;
  const authorization = normalizeText(request.headers.get("authorization"));
  if (!authorization.startsWith("Bearer ")) return false;
  return safeSecretEqual(authorization.slice(7).trim(), configured);
}
function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
function terminalUpdate(now: Date) {
  return {
    active: false,
    leaseId: "",
    leaseAcquiredAt: null,
    leaseExpiresAt: null,
    completedAt: now,
    updatedBy: WORKER_ID,
  };
}
async function currentAuthorization(adminId: string): Promise<StudentAdminAccessRecord | null> {
  const StudentAdmin = await getStudentAdminModel();
  const admin = await StudentAdmin.findOne({
    adminId,
    role: "Student Operations Admin",
    registrationStatus: "active",
    isActive: true,
    isEmailVerified: true,
  })
    .select("adminId role registrationStatus isActive isEmailVerified emailVerifiedAt mainAdminApprovalStatus mainAdminApprovedBy mainAdminApprovedAt permissions permissionsVersion security")
    .maxTimeMS(8000)
    .lean()
    .exec();
  return admin ? (admin as unknown as StudentAdminAccessRecord) : null;
}
async function isSuppressed(email: string, campaignId: string): Promise<boolean> {
  const Job = await getInvitationEmailJobModel();
  const db = Job.db.db;
  if (!db) throw new Error("Invitation database is unavailable.");
  const suppression = await db.collection<{
    _id: string;
    email?: string;
    recipientEmail?: string;
    campaignId?: string;
  }>(SUPPRESSION_COLLECTION).findOne(
    {
      $or: [
        { email, campaignId },
        { recipientEmail: email, campaignId },
        { _id: `${campaignId}:${email}` },
      ],
    },
    { projection: { _id: 1 }, maxTimeMS: 5000 },
  );
  return suppression != null;
}
async function recoverExpiredLeases(now: Date): Promise<number> {
  const Job = await getInvitationEmailJobModel();
  const result = await Job.updateMany(
    {
      status: "processing",
      active: true,
      leaseExpiresAt: { $lte: now },
    },
    {
      $set: {
        status: "queued",
        leaseId: "",
        leaseAcquiredAt: null,
        leaseExpiresAt: null,
        processingStartedAt: null,
        nextAttemptAt: now,
        updatedBy: WORKER_ID,
        "failure.code": "WORKER_LEASE_EXPIRED",
        "failure.message": "The previous worker lease expired before completion.",
        "failure.failedAt": now,
        "failure.retryable": true,
      },
    },
  ).exec();
  return result.modifiedCount;
}
async function claimNextJob(now: Date, leaseMs: number) {
  const Job = await getInvitationEmailJobModel();
  const leaseId = `${WORKER_ID}:${randomUUID()}`;
  const leaseExpiresAt = new Date(now.getTime() + leaseMs);
  return Job.findOneAndUpdate(
    {
      status: "queued",
      active: true,
      nextAttemptAt: { $lte: now },
      attempts: { $lt: INVITATION_EMAIL_JOB_LIMITS.MAX_ATTEMPTS },
      $or: [{ leaseExpiresAt: null }, { leaseExpiresAt: { $lte: now } }],
    },
    {
      $set: {
        status: "processing",
        leaseId,
        leaseAcquiredAt: now,
        leaseExpiresAt,
        processingStartedAt: now,
        lastAttemptAt: now,
        updatedBy: WORKER_ID,
      },
      $inc: { attempts: 1 },
    },
    {
      returnDocument: "after",
      sort: { priority: 1, nextAttemptAt: 1, createdAt: 1 },
      runValidators: true,
    },
  ).exec();
}
async function suppressJob(jobId: unknown, leaseId: string, reason: string, now: Date) {
  const Job = await getInvitationEmailJobModel();
  await Job.updateOne(
    { _id: jobId, status: "processing", leaseId },
    {
      $set: {
        ...terminalUpdate(now),
        status: "suppressed",
        suppressedAt: now,
        suppressionReason: reason.slice(0, 500),
        "failure.code": "",
        "failure.message": "",
        "failure.failedAt": null,
        "failure.retryable": false,
      },
    },
  ).exec();
}
async function failJob(jobId: unknown, leaseId: string, code: string, message: string, now: Date) {
  const Job = await getInvitationEmailJobModel();
  await Job.updateOne(
    { _id: jobId, status: "processing", leaseId },
    {
      $set: {
        ...terminalUpdate(now),
        status: "failed",
        "failure.code": code.slice(0, 120),
        "failure.message": message.slice(0, 500),
        "failure.failedAt": now,
        "failure.retryable": false,
      },
    },
  ).exec();
}
async function applyProviderResult(job: NonNullable<Awaited<ReturnType<typeof claimNextJob>>>, result: InvitationEmailResult, now: Date): Promise<"sent" | "retried" | "failed" | "uncertain"> {
  const Job = await getInvitationEmailJobModel();
  const filter = { _id: job._id, status: "processing", leaseId: job.leaseId } as const;
  const providerBase = {
    "provider.name": "resend",
    "provider.messageId": result.providerMessageId ?? "",
    "provider.httpStatus": result.httpStatus,
    "provider.lastResponseAt": now,
  };
  if (result.status === "sent" && result.providerMessageId) {
    await Job.updateOne(filter, {
      $set: {
        ...terminalUpdate(now),
        status: "sent",
        sentAt: now,
        "provider.status": "accepted",
        ...providerBase,
        "provider.acceptedAt": now,
        "failure.code": "",
        "failure.message": "",
        "failure.failedAt": null,
        "failure.retryable": false,
      },
    }).exec();
    return "sent";
  }
  if (result.status === "uncertain" || result.uncertain) {
    await Job.updateOne(filter, {
      $set: {
        ...terminalUpdate(now),
        status: "uncertain",
        "provider.status": "uncertain",
        ...providerBase,
        "provider.acceptedAt": null,
        "failure.code": result.code,
        "failure.message": result.message,
        "failure.failedAt": now,
        "failure.retryable": false,
      },
    }).exec();
    return "uncertain";
  }
  const attempts = Number(job.attempts);
  const maxAttempts = Number(job.maxAttempts);
  if (result.status === "retryable" && result.retryable && Number.isSafeInteger(attempts) && Number.isSafeInteger(maxAttempts) && attempts < maxAttempts) {
    const nextAttemptAt = getInvitationEmailNextAttemptAt(attempts, now);
    await Job.updateOne(filter, {
      $set: {
        status: "queued",
        active: true,
        leaseId: "",
        leaseAcquiredAt: null,
        leaseExpiresAt: null,
        processingStartedAt: null,
        nextAttemptAt,
        updatedBy: WORKER_ID,
        "provider.status": result.httpStatus === 429 ? "rate-limited" : "temporary-failure",
        ...providerBase,
        "provider.acceptedAt": null,
        "failure.code": result.code,
        "failure.message": result.message,
        "failure.failedAt": now,
        "failure.retryable": true,
      },
    }).exec();
    return "retried";
  }
  await Job.updateOne(filter, {
    $set: {
      ...terminalUpdate(now),
      status: "failed",
      "provider.status": "rejected",
      ...providerBase,
      "provider.acceptedAt": null,
      "failure.code": result.code || "PROVIDER_REJECTED",
      "failure.message": result.message || "The invitation could not be sent.",
      "failure.failedAt": now,
      "failure.retryable": false,
    },
  }).exec();
  return "failed";
}
async function processJob(job: NonNullable<Awaited<ReturnType<typeof claimNextJob>>>): Promise<"sent" | "retried" | "failed" | "uncertain" | "suppressed"> {
  const now = new Date();
  const adminId = normalizeText(job.authorization?.adminId || job.createdBy).toUpperCase();
  const admin = await currentAuthorization(adminId);
  if (!admin || !hasStudentAdminMainApproval(admin) || !canStudentAdminManageEmailCenter(admin) || !canStudentAdminSendInternshipInvitations(admin)) {
    await failJob(job._id, job.leaseId, "ADMIN_AUTHORIZATION_REVOKED", "The current Student Operations administrator authorization is no longer valid.", now);
    return "failed";
  }
  if (await isSuppressed(job.recipientEmail, job.campaignId)) {
    await suppressJob(job._id, job.leaseId, "Recipient unsubscribed or is suppressed for this campaign.", now);
    return "suppressed";
  }
  let result: InvitationEmailResult;
  try {
    result = await sendInternshipInvitationEmail({
      recipient: { email: job.recipientEmail, name: job.recipientName || null },
      dispatchId: job.dispatchId,
      campaignId: job.campaignId,
      authorization: {
        adminId,
        mainAdminApproved: true,
        canManageEmailCenter: true,
        canSendInternshipInvitations: true,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invitation email service failed.";
    await failJob(job._id, job.leaseId, "INVITATION_SERVICE_ERROR", message, new Date());
    return "failed";
  }
  return applyProviderResult(job, result, new Date());
}
async function runWorker(request: NextRequest) {
  if (!authorizeCron(request)) return json({ ok: false, error: "Unauthorized." }, 401);
  try {
    getInvitationEmailConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invitation email configuration is unavailable.";
    return json({ ok: false, error: message }, 503);
  }
  const startedAt = Date.now();
  const batchSize = positiveInteger(process.env.INVITATION_WORKER_BATCH_SIZE, 20, 1, 100);
  const leaseSeconds = positiveInteger(process.env.INVITATION_WORKER_LEASE_SECONDS, 45, 15, Math.min(INVITATION_EMAIL_JOB_LIMITS.MAX_LEASE_SECONDS, 300));
  const timeBudgetMs = positiveInteger(process.env.INVITATION_WORKER_TIME_BUDGET_MS, 50_000, 5_000, 55_000);
  const recovered = await recoverExpiredLeases(new Date());
  const counts = { claimed: 0, sent: 0, retried: 0, failed: 0, uncertain: 0, suppressed: 0 };
  for (let index = 0; index < batchSize; index += 1) {
    if (Date.now() - startedAt >= timeBudgetMs) break;
    const job = await claimNextJob(new Date(), leaseSeconds * 1000);
    if (!job) break;
    counts.claimed += 1;
    try {
      const outcome = await processJob(job);
      counts[outcome] += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Worker processing failed.";
      try {
        await failJob(job._id, job.leaseId, "WORKER_PROCESSING_ERROR", message, new Date());
      } catch {}
      counts.failed += 1;
    }
  }
  return json({
    ok: true,
    workerId: WORKER_ID,
    recovered,
    counts,
    durationMs: Date.now() - startedAt,
  });
}
export async function GET(request: NextRequest) {
  return runWorker(request);
}
export async function POST(request: NextRequest) {
  return runWorker(request);
}
