import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

import type { NextRequest } from "next/server";

import connectDB from "@/lib/db";

import Student from "@/models/Student";

import { ADMIN_AUTH_COOKIE_NAME, getVerifiedMainAdminFromToken } from "@/lib/auth";

import { getCertificateModel, CERTIFICATE_VALIDATION_SELECT, isCertificateValid, getCertificatePlan, getCertificateExpectedWeeklyAssessments, canAccessCertificateDashboard, getCertificateEmailDeliveryKey, type CertificateDocument } from "@/models/Certificate";

import { enqueueCertificateEmailJob, claimCertificateEmailJob, settleCertificateEmailJob, recoverExpiredCertificateEmailJobs, getCertificateEmailJobModel, type CertificateEmailJobDocument } from "@/models/CertificateEmailJob";

import { readCertificatePdf, CertificateStorageError } from "@/services/certificate-storage.service";

import { assertStudentAdminRequestOrigin } from "@/lib/student-admin-auth";

import { getVerifiedStudentProgress } from "@/services/student-progress.service";

import { sendEmail } from "@/services/email.service";

export class CertificateEmailError extends Error {

  constructor(readonly code: string, readonly statusCode = 400) {

    super(code);

    this.name = "CertificateEmailError";

  }

}

const ID = /^[a-f0-9]{24}$/;

const CERT = /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/;

const HASH = /^[a-f0-9]{64}$/;

const EMAIL = /^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/;

const MAX_ATTACHMENT = 8 * 1024 * 1024;

function fail(code: string, status = 400): never {

  throw new CertificateEmailError(code, status);

}

function escapeHtml(value: string): string {

  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);

}

function date(value: unknown): Date | null {
  return value instanceof Date && Number.isFinite(value.getTime()) ? new Date(value.getTime()) : null;
}

async function requireMainAdmin(request: NextRequest): Promise<string> {

  assertStudentAdminRequestOrigin(request);

  const cookies = request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME);

  if (cookies.length !== 1 || !cookies[0].value || cookies[0].value.length > 8192) fail("UNAUTHORIZED", 401);

  const session = await getVerifiedMainAdminFromToken(cookies[0].value);

  if (!session || !ID.test(session.id)) fail("MAIN_ADMIN_REQUIRED", 403);

  return session.id;

}

async function loadIssuedCertificate(certificateId: string, studentId: string) {

  if (!CERT.test(certificateId) || !ID.test(studentId)) fail("INVALID_IDENTITY");

  const model = await getCertificateModel();

  const rows = await model.find({ certificateId, mainStudentId: studentId }).select(CERTIFICATE_VALIDATION_SELECT).limit(2).read("primary").maxTimeMS(8000).exec();

  if (rows.length !== 1) fail("CERTIFICATE_NOT_FOUND", 404);

  const certificate = rows[0];

  const plan = getCertificatePlan(certificate.internshipPlanCode);

  const evidence = certificate.eligibilityEvidence as Record<string, unknown> | null | undefined;

  const start = certificate.internshipStartedAt;

  const end = certificate.internshipEndsAt;

  if (!plan || plan.code !== certificate.internshipPlanCode || plan.durationMonths !== certificate.internshipDurationMonths || !(start instanceof Date) || !(end instanceof Date) || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end.getTime() - start.getTime() !== plan.durationDays * 86400000 || end.getTime() > Date.now()) fail("INVALID_ENROLLMENT", 409);

  const expected = getCertificateExpectedWeeklyAssessments(plan.code, start, end);

  if (!evidence || evidence.evidenceVersion !== 4 || evidence.paymentVerified !== true || evidence.paymentReconciliationRequired !== false || evidence.paymentRefundAmount !== 0 || evidence.projectRequired !== true || evidence.projectApproved !== true || evidence.finalAssessmentRequired !== false || evidence.weeklyAssessmentResultMode !== "score-only" || expected < 1 || evidence.totalRequiredWeeklyAssessments !== expected || evidence.totalCompletedWeeklyAssessments !== expected || evidence.weeklyAssessmentCompletionPercentage !== 100) fail("INVALID_ELIGIBILITY_EVIDENCE", 409);

  if (!plan || plan.durationDays !== certificate.internshipDurationDays || !canAccessCertificateDashboard(certificate as unknown as Parameters<typeof canAccessCertificateDashboard>[0], studentId) || certificate.studentDownloadEnabled !== true) fail("CERTIFICATE_NOT_DELIVERABLE", 409);

  if (!isCertificateValid(certificate as unknown as Parameters<typeof isCertificateValid>[0]) || certificate.formStatus !== "verified" || certificate.pdfMalwareScanStatus !== "clean" || certificate.eligibilityApprovalStatus !== "approved" || !certificate.issueDate || !ID.test(String(certificate.issuedById)) || String(certificate.issuedByRole ?? "").toLowerCase().replace(/[^a-z]/g, "") !== "superadmin" || !HASH.test(String(certificate.pdfSha256 ?? "")) || certificate.pdfFormRevision !== certificate.formRevision || typeof certificate.pdfVersion !== "number" || !Number.isSafeInteger(certificate.pdfVersion) || certificate.pdfVersion < 1 || certificate.pdfVersion > 100) fail("CERTIFICATE_NOT_DELIVERABLE", 409);

  return certificate;

}

async function verifyCompletion(studentId: string, certificate: CertificateDocument): Promise<string> {
  const progress = await getVerifiedStudentProgress(studentId);
  if (progress.studentId !== studentId || progress.internId !== certificate.dashboardStudentId || progress.planCode !== certificate.internshipPlanCode || progress.durationDays !== certificate.internshipDurationDays || progress.internshipStartedAt.getTime() !== date(certificate.internshipStartedAt)?.getTime() || progress.internshipEndsAt.getTime() !== date(certificate.internshipEndsAt)?.getTime() || progress.overallProgressPercentage !== 100 || progress.progressVerified !== true || progress.durationCompleted !== true || progress.completionEligible !== true || progress.certificateEligible !== true || progress.completionApprovalStatus !== "approved" || progress.completionApprovalMatches !== true || progress.blockers.length !== 0 || !HASH.test(progress.progressEvidenceDigest)) fail("COMPLETION_RECONCILIATION_REQUIRED", 409);
  return progress.progressEvidenceDigest;
}

async function registeredRecipient(studentId: string, certificate: CertificateDocument): Promise<string> {

  await connectDB();

  const student = await Student.findById(studentId).select("email emailVerified isActive paymentStatus paymentReconciliationRequired paymentRefundAmount paymentRefundedAt internshipStatus studentOpsApprovalStatus").read("primary").lean().maxTimeMS(8000).exec();

  const email = typeof student?.email === "string" ? student.email.trim().toLowerCase() : "";

  const certificateEmail = typeof certificate.email === "string" ? certificate.email.trim().toLowerCase() : "";

  if (!student || student.emailVerified !== true || student.isActive !== true || student.paymentStatus !== "paid" || student.paymentReconciliationRequired === true || (student.paymentRefundAmount ?? 0) !== 0 || student.paymentRefundedAt || student.internshipStatus !== "completed" || student.studentOpsApprovalStatus !== "approved" || email.length > 254 || !EMAIL.test(email) || email !== certificateEmail) fail("RECIPIENT_VERIFICATION_REQUIRED", 409);

  return email;

}

function verificationUrl(certificateId: string): string {

  const url = new URL("https://cncareers.me/certificate");

  url.searchParams.set("certificateId", certificateId);

  return url.toString();

}

function issueDay(date: Date): string {

  if (!Number.isFinite(date.getTime())) fail("PDF_DELIVERY_VALIDATION_FAILED", 409);

  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

}

async function loadPdf(certificate: CertificateDocument, studentId: string) {

  const pdfFormRevision = certificate.pdfFormRevision;

  const pdfTemplateVersion = certificate.pdfTemplateVersion;

  if (![3, 4].includes(Number(pdfTemplateVersion)) || typeof pdfFormRevision !== "number" || !Number.isSafeInteger(pdfFormRevision) || pdfFormRevision < 1 || typeof pdfTemplateVersion !== "number" || !Number.isSafeInteger(pdfTemplateVersion) || pdfTemplateVersion < 1) fail("PDF_DELIVERY_VALIDATION_FAILED", 409);

  const pdf = await readCertificatePdf({ certificateId: String(certificate.certificateId), mainStudentId: studentId, pdfStorageKey: typeof certificate.pdfStorageKey === "string" ? certificate.pdfStorageKey : "", pdfGenerationKey: typeof certificate.pdfGenerationKey === "string" ? certificate.pdfGenerationKey : "", pdfFormRevision, pdfTemplateVersion, pdfSha256: typeof certificate.pdfSha256 === "string" ? certificate.pdfSha256 : "", pdfFileName: typeof certificate.pdfFileName === "string" ? certificate.pdfFileName : "", pdfFileSize: typeof certificate.pdfFileSize === "number" ? certificate.pdfFileSize : 0, pdfContentType: "application/pdf" });

  if (pdf.bytes.length !== certificate.pdfFileSize || pdf.pdfFileName !== `${certificate.certificateId}.pdf` || pdf.bytes.length > MAX_ATTACHMENT || pdf.bytes.length < 5 || pdf.bytes.subarray(0, 5).toString("ascii") !== "%PDF-" || createHash("sha256").update(pdf.bytes).digest("hex") !== certificate.pdfSha256 || !(pdf.issueDate instanceof Date) || !(certificate.issueDate instanceof Date) || issueDay(pdf.issueDate) !== issueDay(certificate.issueDate) || pdf.issueDate.getTime() > certificate.issueDate.getTime()) fail("PDF_DELIVERY_VALIDATION_FAILED", 409);

  return pdf;

}

export async function queueCertificateEmail(request: NextRequest, input: { certificateId: string; mainStudentId: string }) {

  if (!["POST", "PATCH", "PUT"].includes(request.method.toUpperCase())) fail("METHOD_NOT_ALLOWED", 405);

  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !["certificateId", "mainStudentId"].includes(key)) || typeof input.certificateId !== "string" || typeof input.mainStudentId !== "string") fail("INVALID_IDENTITY");

  const actor = await requireMainAdmin(request);

  const certificate = await loadIssuedCertificate(input.certificateId, input.mainStudentId);

  const recipient = await registeredRecipient(input.mainStudentId, certificate);

  const evidenceDigest = await verifyCompletion(input.mainStudentId, certificate);
  await loadPdf(certificate, input.mainStudentId);

  if (await requireMainAdmin(request) !== actor) fail("SESSION_CHANGED", 401);

  const latest = await loadIssuedCertificate(input.certificateId, input.mainStudentId);

  if (latest.pdfSha256 !== certificate.pdfSha256 || latest.pdfVersion !== certificate.pdfVersion || await registeredRecipient(input.mainStudentId, latest) !== recipient) fail("CERTIFICATE_CHANGED", 409);

  if (await requireMainAdmin(request) !== actor) fail("SESSION_CHANGED", 401);

  if (await verifyCompletion(input.mainStudentId, latest) !== evidenceDigest) fail("COMPLETION_EVIDENCE_CHANGED", 409);
  if (await requireMainAdmin(request) !== actor) fail("SESSION_CHANGED", 401);
  const job = await enqueueCertificateEmailJob({ certificateId: String(latest.certificateId), mainStudentId: input.mainStudentId, pdfVersion: latest.pdfVersion as number, pdfSha256: String(latest.pdfSha256 ?? ""), recipient, approvedBy: actor, approvedAt: new Date() });

  if (job.status === "sent") await syncAcceptedDelivery(job);

  if (["cancelled", "uncertain"].includes(job.status) || (job.status === "failed" && !job.nextRetryAt)) fail("DELIVERY_RECONCILIATION_REQUIRED", 409);

  return { deliveryKey: job._id, status: job.status, attempts: job.attempts };

}

async function syncAcceptedDelivery(job: CertificateEmailJobDocument): Promise<void> {

  try {

    const model = await getCertificateEmailJobModel();

    const accepted = await model.findById(job._id).select("+providerMessageId +recipient").maxTimeMS(8000).exec();

    if (!accepted || accepted.status !== "sent" || !accepted.sentAt || !accepted.providerMessageId || accepted.certificateId !== job.certificateId || accepted.mainStudentId !== job.mainStudentId || accepted.pdfVersion !== job.pdfVersion || accepted.pdfSha256 !== job.pdfSha256) return;

    const certificate = await loadIssuedCertificate(job.certificateId, job.mainStudentId);

    if (certificate.pdfVersion !== job.pdfVersion || certificate.pdfSha256 !== job.pdfSha256 || typeof certificate.email !== "string" || certificate.email.trim().toLowerCase() !== accepted.recipient || certificate.emailStatus === "sent") return;

    certificate.set({ emailStatus: "sent", emailRecipient: accepted.recipient, emailDeliveryKey: job._id, emailQueuedAt: accepted.approvedAt, emailSentAt: accepted.sentAt, emailLastAttemptAt: accepted.lastAttemptAt, emailAttempts: accepted.attempts, emailProviderMessageId: accepted.providerMessageId, emailLastError: "", emailLeaseId: "", emailLeaseExpiresAt: null, emailNextRetryAt: null });

    await certificate.save();

  } catch {

    console.error("[CERTIFICATE_EMAIL] Accepted delivery projection requires reconciliation.");

  }

}

async function processJob(job: CertificateEmailJobDocument) {

  const leaseId = job.leaseId;

  if (!leaseId) fail("INVALID_DELIVERY_LEASE", 409);

  let sending = false;

  try {

    const certificate = await loadIssuedCertificate(job.certificateId, job.mainStudentId);

    if (certificate.pdfVersion !== job.pdfVersion || certificate.pdfSha256 !== job.pdfSha256) fail("CERTIFICATE_CHANGED", 409);

    const recipient = await registeredRecipient(job.mainStudentId, certificate);

    if (recipient !== job.recipient) fail("RECIPIENT_CHANGED", 409);

    const evidenceDigest = await verifyCompletion(job.mainStudentId, certificate);
    const pdf = await loadPdf(certificate, job.mainStudentId);

    const latest = await loadIssuedCertificate(job.certificateId, job.mainStudentId);

    if (latest.pdfSha256 !== job.pdfSha256 || latest.pdfVersion !== job.pdfVersion || await registeredRecipient(job.mainStudentId, latest) !== recipient) fail("CERTIFICATE_CHANGED", 409);

    if (!job.leaseExpiresAt || job.leaseExpiresAt.getTime() - Date.now() < 120000) fail("LEASE_TIME_INSUFFICIENT", 503);

    const active = await (await getCertificateEmailJobModel()).exists({ _id: job._id, status: "sending", leaseId, leaseExpiresAt: { $gt: new Date(Date.now() + 120000) }, pdfSha256: job.pdfSha256 }).maxTimeMS(8000).exec();

    if (!active || job._id !== getCertificateEmailDeliveryKey(job.certificateId, job.pdfVersion)) fail("INVALID_DELIVERY_LEASE", 409);

    const finalCertificate = await loadIssuedCertificate(job.certificateId, job.mainStudentId);

    if (finalCertificate.pdfSha256 !== job.pdfSha256 || finalCertificate.pdfVersion !== job.pdfVersion || await registeredRecipient(job.mainStudentId, finalCertificate) !== recipient) fail("CERTIFICATE_CHANGED", 409);

    if (!job.leaseExpiresAt || job.leaseExpiresAt.getTime() - Date.now() < 120000) fail("LEASE_TIME_INSUFFICIENT", 503);

    const studentForm = finalCertificate.studentForm as { certificateName?: unknown } | undefined;

    const name = String(studentForm?.certificateName ?? finalCertificate.studentName ?? "").trim();

    const domain = String(finalCertificate.internship ?? "").trim();

    if (!name || name.length > 200 || !domain || domain.length > 500 || /[\x00-\x1f\x7f]/.test(name + domain)) fail("INVALID_CERTIFICATE_DETAILS", 409);

    if (!(finalCertificate.issueDate instanceof Date)) fail("INVALID_CERTIFICATE_DETAILS", 409);

    const issued = issueDay(finalCertificate.issueDate);

    const url = verificationUrl(job.certificateId);

    const text = `Congratulations, ${name}!\nYour official CyberNet Technology internship certificate is attached.\nInternship: ${domain}\nCertificate ID: ${job.certificateId}\nIssue date: ${issued}\nVerify: ${url}`;

    const html = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5fb;font-family:Arial,sans-serif;color:#172554"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #dbeafe;border-radius:16px"><tr><td align="center" style="background:#173b80;color:#ffffff;padding:24px;font-size:20px;font-weight:bold">CyberNet Technology<br><span style="font-size:12px;font-weight:normal">CyberNet Careers</span></td></tr><tr><td align="center" style="padding:32px 24px"><p style="color:#2563eb;font-size:12px;font-weight:bold;letter-spacing:1px">CERTIFICATE ISSUED</p><h1 style="font-size:26px;color:#173b80">Congratulations, ${escapeHtml(name)}!</h1><p style="color:#475569;line-height:1.7">Your official internship certificate is attached to this email.</p><table role="presentation" width="100%" cellpadding="12" cellspacing="0" style="background:#eff6ff;border-radius:12px;font-size:14px;overflow-wrap:anywhere"><tr><td>Internship</td><td align="right"><strong>${escapeHtml(domain)}</strong></td></tr><tr><td>Certificate ID</td><td align="right"><strong>${escapeHtml(job.certificateId)}</strong></td></tr><tr><td>Issue date</td><td align="right"><strong>${escapeHtml(issued)}</strong></td></tr></table><p style="margin:28px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:14px 24px;border-radius:8px;font-weight:bold">Verify certificate</a></p><p style="font-size:13px;color:#64748b">Keep the attached PDF for your records.</p></td></tr><tr><td align="center" style="padding:20px;background:#f8fafc;color:#64748b;font-size:12px">CyberNet Technology · Official certificate notification</td></tr></table></td></tr></table>`;

    if (await verifyCompletion(job.mainStudentId, finalCertificate) !== evidenceDigest) fail("COMPLETION_EVIDENCE_CHANGED", 409);
    const currentLease = await (await getCertificateEmailJobModel()).exists({ _id: job._id, status: "sending", leaseId, leaseExpiresAt: { $gt: new Date(Date.now() + 120000) }, pdfSha256: job.pdfSha256, pdfVersion: job.pdfVersion }).maxTimeMS(8000).exec();

    if (!currentLease) fail("LEASE_TIME_INSUFFICIENT", 503);

    const deliverable = await loadIssuedCertificate(job.certificateId, job.mainStudentId);
    if (deliverable.pdfSha256 !== job.pdfSha256 || deliverable.pdfVersion !== job.pdfVersion || await registeredRecipient(job.mainStudentId, deliverable) !== recipient || !job.leaseExpiresAt || job.leaseExpiresAt.getTime() - Date.now() < 120000) fail("DELIVERY_STATE_CHANGED", 409);
    sending = true;

    const result = await sendEmail({ to: recipient, subject: `CyberNet Technology | Certificate ${job.certificateId}`, html, text, attachments: [{ filename: pdf.pdfFileName, content: pdf.bytes, contentType: "application/pdf" }], idempotencyKey: job._id });

    if (!result.success || typeof result.messageId !== "string" || !result.messageId.trim()) fail("DELIVERY_OUTCOME_UNKNOWN", 502);

    const settled = await settleCertificateEmailJob({ key: job._id, leaseId, outcome: "sent", providerMessageId: result.messageId });

    if (settled) await syncAcceptedDelivery(job);

    return settled ? "sent" : "uncertain";

  } catch (error) {

    const permanent = (error instanceof CertificateEmailError || error instanceof CertificateStorageError) && error.statusCode < 500;

    const outcome = sending ? "uncertain" : permanent ? "cancelled" : "retry";

    const settled = await settleCertificateEmailJob({ key: job._id, leaseId, outcome, errorCode: sending ? "DELIVERY_OUTCOME_UNKNOWN" : permanent ? "DELIVERY_VALIDATION_FAILED" : "DELIVERY_PREPARATION_FAILED" }).catch(() => false);

    return settled ? outcome : "uncertain";

  }

}

export async function processCertificateEmailQueue(request: NextRequest) {

  const secret = process.env.CRON_SECRET;

  const supplied = request.headers.get("authorization") ?? "";

  if (request.method.toUpperCase() !== "GET") fail("METHOD_NOT_ALLOWED", 405);

  if (!secret || secret.includes(",") || !/^[\x21-\x7e]{32,2048}$/.test(secret) || supplied.length > 2055 || !timingSafeEqual(createHash("sha256").update(supplied).digest(), createHash("sha256").update(`Bearer ${secret}`).digest())) fail("UNAUTHORIZED", 401);

  if (request.nextUrl.search || request.headers.has("origin") || request.headers.has("cookie") || request.headers.has("transfer-encoding") || request.body !== null || (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "none")) fail("UNAUTHORIZED", 401);

  const recovered = await recoverExpiredCertificateEmailJobs();

  const job = await claimCertificateEmailJob();

  if (!job) return { recovered, processed: 0, status: "idle" };

  return { recovered, processed: 1, status: await processJob(job) };

}

export async function getCertificateEmailStatus(request: NextRequest, certificateId: string, mainStudentId: string) {

  if (request.method.toUpperCase() !== "GET") fail("METHOD_NOT_ALLOWED", 405);
  const actor = await requireMainAdmin(request);

  if (!CERT.test(certificateId) || !ID.test(mainStudentId)) fail("INVALID_IDENTITY");

  const model = await getCertificateEmailJobModel();

  const records = await model.find({ certificateId, mainStudentId }).select("certificateId pdfVersion status attempts nextRetryAt sentAt lastErrorCode updatedAt").sort({ pdfVersion: -1 }).limit(10).lean().maxTimeMS(8000).exec();

  if (await requireMainAdmin(request) !== actor) fail("SESSION_CHANGED", 401);

  return records;

}

export default Object.freeze({ queueCertificateEmail, processCertificateEmailQueue, getCertificateEmailStatus });
