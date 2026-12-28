import "server-only";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getInvitationEmailJobModel, getInvitationEmailNextAttemptAt, INVITATION_EMAIL_JOB_LIMITS } from "@/models/InvitationEmailJob";
import { canStudentAdminManageEmailCenter, canStudentAdminSendInternshipInvitations, getStudentAdminModel, hasStudentAdminMainApproval, type StudentAdminAccessRecord } from "@/models/StudentAdmin";
import { getInvitationEmailConfig, sendInternshipInvitationEmail, type InvitationEmailResult } from "@/services/invitation-email.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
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
function authorizeCron(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  if (!secret || !/^[\x21-\x7e]{32,2048}$/.test(secret) || secret.includes(",") || authorization.length > 2055) return false;
  return timingSafeEqual(createHash("sha256").update(authorization).digest(), createHash("sha256").update(`Bearer ${secret}`).digest());
}

function validRequest(request: NextRequest): boolean {
  return request.method === "GET" && !request.nextUrl.search && !request.signal.aborted && request.body === null && !["origin", "cookie", "range", "transfer-encoding", "access-control-request-method"].some(key => request.headers.has(key)) && [null, "0"].includes(request.headers.get("content-length")) && [null, "none"].includes(request.headers.get("sec-fetch-site"));
}

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "CDN-Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Allow": "GET",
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
       $or: [{ leaseExpiresAt: { $lte: now } }, { leaseExpiresAt: null }, { leaseId: "" }],
    },
    {
      $set: {
        ...terminalUpdate(now),
        status: "uncertain",
        "provider.status": "uncertain",
        leaseId: "",
        leaseAcquiredAt: null,
        leaseExpiresAt: null,
        processingStartedAt: null,
        nextAttemptAt: now,
        updatedBy: WORKER_ID,
        "failure.code": "WORKER_LEASE_EXPIRED",
        "failure.message": "Previous delivery outcome requires reconciliation.",
        "failure.failedAt": now,
        "failure.retryable": false,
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
      $expr: { $lt: ["$attempts", "$maxAttempts"] },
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
  const filter = { _id: job._id, status: "processing", leaseId: job.leaseId, leaseExpiresAt: { $gt: now } } as const;
  const providerBase = {
    "provider.name": "resend",
    "provider.messageId": result.providerMessageId ?? "",
    "provider.httpStatus": result.httpStatus,
    "provider.lastResponseAt": now,
  };
  if (result.status === "sent" && result.providerMessageId) {
    const settled = await Job.updateOne(filter, {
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
    return settled.modifiedCount === 1 ? "sent" : "uncertain";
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
    const settled = await Job.updateOne(filter, {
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
    return settled.modifiedCount === 1 ? "retried" : "uncertain";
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
  const latestAdmin = await currentAuthorization(adminId);
  if (!latestAdmin || !hasStudentAdminMainApproval(latestAdmin) || !canStudentAdminManageEmailCenter(latestAdmin) || !canStudentAdminSendInternshipInvitations(latestAdmin) || await isSuppressed(job.recipientEmail, job.campaignId)) {
    await failJob(job._id, job.leaseId, "AUTHORIZATION_CHANGED", "Delivery authorization changed.", new Date());
    return "failed";
  }
  const Job = await getInvitationEmailJobModel();
  if (!await Job.exists({ _id: job._id, status: "processing", leaseId: job.leaseId, leaseExpiresAt: { $gt: new Date(Date.now() + 20000) } }).maxTimeMS(5000).exec()) return "uncertain";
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
  } catch {
    await Job.updateOne({ _id: job._id, status: "processing", leaseId: job.leaseId }, { $set: { ...terminalUpdate(new Date()), status: "uncertain", "provider.status": "uncertain", "failure.code": "DELIVERY_OUTCOME_UNKNOWN", "failure.message": "Provider acceptance could not be confirmed.", "failure.failedAt": new Date(), "failure.retryable": false } }).exec();
    return "uncertain";
  }
  return applyProviderResult(job, result, new Date());
}
async function runWorker(request: NextRequest) {
  if (!authorizeCron(request)) return json({ ok: false, error: "Unauthorized." }, 401);
  if (!validRequest(request)) return json({ ok: false, error: "Invalid request." }, 400);
  try {
    getInvitationEmailConfig();
  } catch {
    return json({ ok: false, error: "Invitation email configuration is unavailable." }, 503);
  }
  const startedAt = Date.now();
  const batchSize = positiveInteger(process.env.INVITATION_WORKER_BATCH_SIZE, 20, 1, 100);
  const leaseSeconds = positiveInteger(process.env.INVITATION_WORKER_LEASE_SECONDS, 45, 15, Math.min(INVITATION_EMAIL_JOB_LIMITS.MAX_LEASE_SECONDS, 300));
  const timeBudgetMs = positiveInteger(process.env.INVITATION_WORKER_TIME_BUDGET_MS, 50_000, 5_000, 55_000);
  const recovered = await recoverExpiredLeases(new Date());
  const counts = { claimed: 0, sent: 0, retried: 0, failed: 0, uncertain: 0, suppressed: 0 };
  for (let index = 0; index < batchSize; index += 1) {
    if (request.signal.aborted || Date.now() - startedAt + 20000 >= timeBudgetMs) break;
    const job = await claimNextJob(new Date(), leaseSeconds * 1000);
    if (!job) break;
    counts.claimed += 1;
    try {
      const outcome = await processJob(job);
      counts[outcome] += 1;
    } catch {
      counts.uncertain += 1;
      break;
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
