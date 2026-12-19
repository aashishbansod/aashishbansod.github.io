import "server-only";
import { sendAssessmentResultEmail } from "@/services/email.service";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import { ASSESSMENT_CONSTANTS as C, getAssessmentAttemptModel, persistSelectionFinalResult } from "@/models/AssessmentAttempt";
import StudentModel, { hasStudentMainAdminApproval, canStudentAccessInitialPortal } from "@/models/Student";
import Application from "@/models/Application";
import mongoose, { Types } from "mongoose";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function reply(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

function authorized(request: NextRequest, secret: string): boolean {
  const supplied = request.headers.get("authorization") ?? "";
  return timingSafeEqual(createHash("sha256").update(supplied).digest(), createHash("sha256").update(`Bearer ${secret}`).digest());
}

class ExpiryPersistenceError extends Error {
  constructor(readonly stage: string, readonly original: unknown) {
    super("Assessment expiry persistence failed.");
    this.name = "ExpiryPersistenceError";
  }
}

async function persistStage<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new ExpiryPersistenceError(stage, error);
  }
}

function diagnostic(error: unknown) {
  const cause = error instanceof ExpiryPersistenceError ? error.original : error;
  const paths = cause instanceof mongoose.Error.ValidationError ? Object.keys(cause.errors) : cause instanceof mongoose.Error.CastError ? [cause.path] : [];
  return {
    stage: error instanceof ExpiryPersistenceError ? error.stage : "eligibility",
    name: cause instanceof Error ? cause.name : "UnknownError",
    paths: paths.map(path => path.replace(/^answerKey\..+$/, "answerKey.*").replace(/\.\d+(?=\.|$)/g, ".*")).filter(path => /^[A-Za-z][A-Za-z0-9_.*]{0,100}$/.test(path)).slice(0, 20),
    code: cause instanceof Error && /^[A-Z][A-Z0-9_]{2,100}$/.test(cause.message) ? cause.message : undefined,
  };
}

type ResultNotification = Parameters<typeof sendAssessmentResultEmail>[0];

async function finalize(id: Types.ObjectId): Promise<ResultNotification | null> {
  const Attempt = await getAssessmentAttemptModel();
  if (Attempt.db !== StudentModel.db || Application.db !== StudentModel.db) throw new Error("SELECTION_DATABASE_MISMATCH");
  const session = await StudentModel.db.startSession();
  try {
    return await session.withTransaction(async () => {
      const candidate = await Attempt.findOne({ _id: id, status: "in-progress", currentPhase: "mcq", finalDeadline: { $lte: new Date() } }).select("studentId").session(session).exec();
      if (!candidate) return null;
      const student = await StudentModel.findById(candidate.studentId).session(session).exec();
      if (!student || !hasStudentMainAdminApproval(student) || !canStudentAccessInitialPortal(student) || student.emailVerified !== true) throw new Error("EXPIRY_APPLICANT_INVALID");
      const domain = student.applicationDomain || student.internshipTrack;
      const key = normalizeAssessmentDomain(domain);
      if (!key || key !== normalizeAssessmentDomain(student.internshipTrack)) throw new Error("EXPIRY_IDENTITY_INVALID");
      const application = await Application.findOne({ applicationId: student.applicationId, status: "approved", emailVerified: true }).session(session).exec();
      if (!application || application.studentId !== student.studentId || text(application.email).toLowerCase() !== text(student.email).toLowerCase() || normalizeAssessmentDomain(application.internshipTrack) !== key || (student.flowVersion === 2 && (application.flowVersion !== 2 || application.applicantId !== student.applicantId || application.applicantAccessStatus !== "active" || !application.approvedAt || application.approvedAt > new Date() || String(application.approvedBy) !== String(student.adminApprovedBy) || normalizeAssessmentDomain(application.internshipDomain || application.internshipTrack) !== key)) || (student.flowVersion !== 2 && application.flowVersion === 2)) throw new Error("EXPIRY_IDENTITY_INVALID");
      const existing = await Attempt.findOne({ _id: id, studentId: student._id }).select("+answerKey +codingStartedAt +codingDeadline").session(session).exec();
      if (existing) {
        if (!(existing.updatedAt instanceof Date) || !Number.isFinite(existing.updatedAt.getTime())) throw new Error("EXPIRY_IDENTITY_INVALID");
        existing.$locals.originalUpdatedAt = existing.updatedAt;
        existing.$locals.originalStatus = existing.status;
      }
      if (existing && (normalizeAssessmentDomain(existing.domain) !== key || normalizeAssessmentDomain(existing.internshipTrack) !== key || (student.flowVersion !== 2 && existing.flowVersion === 2) || (student.flowVersion === 2 && (existing.flowVersion !== 2 || existing.assessmentKind !== "selection" || existing.domainKey !== key || existing.applicationId !== student.applicationId || existing.applicantId !== student.applicantId || String(existing._id) !== String(student.selectionAttemptId) || String(existing.assessmentRef) !== String(student.selectionAssessmentId) || String(existing._id) !== String(application.selectionAttemptId) || String(existing.assessmentRef) !== String(application.selectionAssessmentId) || normalizeAssessmentDomain(text(application.selectionAssessmentDomain)) !== key)))) throw new Error("EXPIRY_IDENTITY_INVALID");
      if (!existing || existing.status !== "in-progress") return null;
      const now = new Date();
      if (existing.currentPhase !== "mcq" || student.assessmentStatus !== "in-progress" || application.assessmentStatus !== "active" || !(existing.finalDeadline instanceof Date) || !Number.isFinite(existing.finalDeadline.getTime()) || now < existing.finalDeadline || !Number.isInteger(existing.passingMarks) || existing.passingMarks < 1 || existing.passingMarks > 90 || student.assessmentPassingScore !== existing.passingMarks || (student.flowVersion === 2 && application.selectionPassingMarks !== existing.passingMarks)) throw new Error("EXPIRY_STATE_INVALID");
      const { score, passed, status, submittedAt } = await persistStage("attempt.finalize", () => persistSelectionFinalResult(existing, session, now));
      student.set({ assessmentStatus: status, resultStatus: status, assessmentScore: score, assessmentPassingScore: existing.passingMarks, assessmentSubmittedAt: submittedAt, assessmentEvaluatedAt: submittedAt, resultDeclaredAt: submittedAt, resultVisibleAt: submittedAt, internshipApplicationAllowed: passed, internshipStatus: passed ? "available" : "locked", ...(passed ? { internshipSelectionWindowStartedAt: submittedAt, internshipSelectionDeadlineAt: new Date(submittedAt.getTime() + C.PLAN_SELECTION_WINDOW_HOURS * 3600_000), internshipSelectionWindowExpired: false } : {}) });
      application.set({ assessmentStatus: status, assessmentScore: score, selectionAssessmentMarks: score, selectionPassingMarks: existing.passingMarks, selectionCompletedAt: submittedAt, internshipEligible: passed });
      await persistStage("student.sync", () => student.save({ session }));
      await persistStage("application.sync", () => application.save({ session }));
      return {
        email: student.email,
        name: student.fullName,
        studentId: student.studentId,
        assessmentName: `${domain} Selection Assessment`,
        score,
        passingScore: existing.passingMarks,
        passed,
        nextStep: passed
          ? "Your assessment timer expired and your saved answers have been evaluated. You have qualified for internship selection. Sign in to check your available plans and selection deadline."
          : "Your assessment timer expired and your saved answers have been evaluated. You have not qualified for internship selection. Sign in to view your official result.",
      };
    }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  } finally {
    await session.endSession();
  }
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return reply({ success: false, code: "CRON_NOT_CONFIGURED" }, 503);
  if (!authorized(request, secret)) return reply({ success: false, code: "UNAUTHORIZED" }, 401);
  const started = Date.now();
  let finalized = 0;
  let skipped = 0;
  let failed = 0;
  let scanned = 0;
  let emailsAccepted = 0;
  let emailsFailed = 0;
  try {
    await connectDB();
    const Attempt = await getAssessmentAttemptModel();
    const cutoff = new Date();
    const candidates = await Attempt.find({ status: "in-progress", currentPhase: "mcq", finalDeadline: { $lte: cutoff } }).sort({ finalDeadline: 1, _id: 1 }).select("_id").limit(50).lean().exec();
    for (const candidate of candidates) {
      if (Date.now() - started >= 8000) break;
      scanned++;
      try {
        const notification = await finalize(candidate._id);
        if (!notification) {
          skipped++;
          continue;
        }
        finalized++;
        try {
          const delivery = await sendAssessmentResultEmail(notification);
          if (delivery.success && delivery.messageId) {
            emailsAccepted++;
          } else {
            emailsFailed++;
            console.warn("[ASSESSMENT_EXPIRY_EMAIL_NOT_ACCEPTED]", { attempt: String(candidate._id) });
          }
        } catch {
          emailsFailed++;
          console.warn("[ASSESSMENT_EXPIRY_EMAIL_FAILED]", { attempt: String(candidate._id) });
        }
      } catch (error) {
        failed++;
        console.error("[ASSESSMENT_EXPIRY_FAILURE]", { attempt: String(candidate._id), ...diagnostic(error) });
      }
    }
    return reply({ success: failed === 0, scanned, finalized, skipped, failed, emailsAccepted, emailsFailed, remainingPossible: candidates.length === 50 || scanned < candidates.length }, failed ? 500 : 200);
  } catch (error) {
    console.error("[ASSESSMENT_EXPIRY_CRON]", { name: error instanceof Error ? error.name : "UnknownError" });
    return reply({ success: false, code: "EXPIRY_PROCESSING_FAILED", scanned, finalized, skipped, failed, emailsAccepted, emailsFailed }, 500);
  }
}
