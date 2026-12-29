import "server-only";
import { NextRequest, NextResponse } from "next/server";
import Assessment, { normalizeAssessmentDomain, isSelectionAssessmentAvailable } from "@/models/Assessment";
import Application from "@/models/Application";
import mongoose from "mongoose";
import { getPaymentStatus } from "@/services/payment.service";
import connectDB from "@/lib/db";
import StudentModel, { hasStudentMainAdminApproval, canStudentSelectInternshipPlan, canStudentStartCheckout, canStudentUseCheckout, canStudentReplaceInternshipPlan, canStudentRetryPayment, hasStudentVerifiedPayment, canStudentAccessDashboard, getStudentInternshipPlan, STUDENT_INTERNSHIP_PLANS } from "@/models/Student";
import { ASSESSMENT_CONSTANTS, getAssessmentAttemptModel, getVerifiedAssessmentPlanEligibility, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import {
  STUDENT_AUTH_COOKIE_NAME,
  getVerifiedApplicantStatusFromToken,
} from "@/lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const MCQ_COUNT = ASSESSMENT_CONSTANTS.MCQ_COUNT;
const CODING_COUNT = ASSESSMENT_CONSTANTS.CODING_COUNT;
const MCQ_TOTAL_MARKS = ASSESSMENT_CONSTANTS.MCQ_TOTAL_MARKS;
const CODING_TOTAL_MARKS = ASSESSMENT_CONSTANTS.CODING_TOTAL_MARKS;
const TOTAL_QUESTIONS = MCQ_COUNT + CODING_COUNT;
const TOTAL_MARKS = ASSESSMENT_CONSTANTS.TOTAL_MARKS;
const PASSING_MARKS = ASSESSMENT_CONSTANTS.PASSING_MARKS;
const PASSING_PERCENTAGE = ASSESSMENT_CONSTANTS.PASSING_PERCENTAGE;
type AnyRecord = Record<string, unknown>;
type StudentRecord = {
  _id?: unknown;
  studentId?: unknown;
  applicationId?: unknown;
  fullName?: unknown;
  email?: unknown;
  loginEnabled?: unknown;
  accountLocked?: unknown;
  lockedUntil?: unknown;
  applicationStatus?: unknown;
  assessmentStatus?: unknown;
  assessmentScore?: unknown;
  assessmentStartedAt?: unknown;
  assessmentSubmittedAt?: unknown;
  assessmentEvaluatedAt?: unknown;
  resultDeclaredAt?: unknown;
  resultVisibleAt?: unknown;
  internshipApplicationAllowed?: unknown;
  internshipTrack?: unknown;
  internshipPlan?: unknown;
  internshipStatus?: unknown;
  paymentStatus?: unknown;
  paymentAmount?: unknown;
  paymentCurrency?: unknown;
  journeyExpired?: unknown;
  journeyExpiresAt?: unknown;
};
type AttemptRecord = {
  _id?: unknown;
  attemptId?: unknown;
  studentId?: unknown;
  assessmentId?: unknown;
  domain?: unknown;
  internshipTrack?: unknown;
  status?: unknown;
  currentPhase?: unknown;
  questions?: unknown;
  startedAt?: unknown;
  mcqDeadline?: unknown;
  codingDeadline?: unknown;
  finalDeadline?: unknown;
  mcqAnswers?: unknown;
  codingAnswers?: unknown;
  mcqScore?: unknown;
  codingScore?: unknown;
  totalScore?: unknown;
  percentage?: unknown;
  passed?: unknown;
  tabSwitches?: unknown;
  fullscreenExitCount?: unknown;
  copyAttempts?: unknown;
  pasteAttempts?: unknown;
  shortcutAttempts?: unknown;
  submittedAt?: unknown;
  evaluatedAt?: unknown;
  resultDeclaredAt?: unknown;
};
function jsonResponse(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
      Vary: "Cookie, Origin",
      "CDN-Cache-Control": "no-store",
      "Vercel-CDN-Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "same-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      Allow: "GET, OPTIONS",
    },
  });
}
function errorResponse(message: string, code: string, status: number): NextResponse {
  return jsonResponse(
    {
      success: false,
      message,
      code,
      error: { code, message },
    },
    status,
  );
}
function cleanString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  return "";
}
function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function dateOrNull(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function statusOf(value: unknown): string {
  return cleanString(value)
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, "-");
}
function validScore(value: unknown): number | null {
  const score = numberOrNull(value);
  if (
    score === null ||
    !Number.isSafeInteger(score) ||
    score < 0 ||
    score > TOTAL_MARKS
  ) {
    return null;
  }
  return score;
}
function percentage(score: number): number {
  return Number(((score / TOTAL_MARKS) * 100).toFixed(2));
}
function isLocked(student: StudentRecord): boolean {
  if (!student.lockedUntil) return student.accountLocked === true;
  if (student.accountLocked === true) return true;
  const until = new Date(String(student.lockedUntil));
  return Number.isNaN(until.getTime()) || until.getTime() > Date.now();
}
function isJourneyExpired(student: StudentRecord): boolean {
  if (student.journeyExpired === true) return true;
  if (!student.journeyExpiresAt) return false;
  const expiresAt = new Date(String(student.journeyExpiresAt));
  return !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() <= Date.now();
}
async function authenticateStudent(request: NextRequest) {
  const applicantCookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  if (applicantCookies.length !== 1) return null;
  const token = applicantCookies[0]?.value;
  if (!token) return null;
  const user = await getVerifiedApplicantStatusFromToken(token);
  const rawUserId = user?.id ?? "";
  if (!user || user.role !== "student" || user.sessionType !== "student" || !/^[a-f0-9]{24}$/i.test(rawUserId)) return null;
  return { id: new mongoose.Types.ObjectId(rawUserId), sessionVersion: user.sessionVersion ?? 0, statusOnly: user.applicantStatusOnly };
}
function answerCounts(attempt: AttemptRecord) {
  const questions = Array.isArray(attempt.questions)
    ? (attempt.questions as AnyRecord[])
    : [];
  const mcqQuestions = questions.filter((question) => statusOf(question?.section) === "mcq");
  const codingQuestions = questions.filter((question) => statusOf(question?.section) === "coding");
  const mcqAnswers = Array.isArray(attempt.mcqAnswers)
    ? (attempt.mcqAnswers as AnyRecord[])
    : [];
  const codingAnswers = Array.isArray(attempt.codingAnswers)
    ? (attempt.codingAnswers as AnyRecord[])
    : [];
  return {
    mcqTotal: mcqQuestions.length || MCQ_COUNT,
    codingTotal: codingQuestions.length || CODING_COUNT,
    mcqAnswered: mcqAnswers.filter((answer) => cleanString(answer?.answer).length > 0).length,
    codingAnswered: codingAnswers.filter((answer) => cleanString(answer?.code).length > 0).length,
  };
}
function baseAssessment() {
  return {
    totalQuestions: TOTAL_QUESTIONS,
    mcqQuestions: MCQ_COUNT,
    codingQuestions: CODING_COUNT,
    totalMarks: TOTAL_MARKS,
    passingMarks: PASSING_MARKS,
    passingPercentage: PASSING_PERCENTAGE,
    durationMinutes: ASSESSMENT_CONSTANTS.TOTAL_DURATION_MINUTES,
  };
}
function eligibilityPayload(passed: boolean, minimumPassingMarks: number = PASSING_MARKS) {
  return {
    assessmentPassed: passed,
    internshipEligible: false,
    internshipSelectionUnlocked: false,
    minimumPassingMarks,
  };
}
function isFinalStatus(status: string): boolean {
  return status === "passed" || status === "failed";
}
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    if (["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "") || (request.headers.has("origin") && request.headers.get("origin") !== request.nextUrl.origin)) return errorResponse("Cross-site requests are not allowed.", "CROSS_SITE_REQUEST", 403);
    const params = request.nextUrl.searchParams;
    if ([...params.keys()].some(key => key !== "attemptId") || params.getAll("attemptId").length > 1 || (params.has("attemptId") && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(params.get("attemptId") ?? ""))) return errorResponse("Invalid assessment query.", "INVALID_QUERY", 400);
    const auth = await authenticateStudent(request);
    if (!auth) {
      return errorResponse(
        "Authentication required. Please log in with your student account.",
        "UNAUTHORIZED",
        401,
      );
    }
    const userId = auth.id;
    await connectDB();
    const studentDoc = await StudentModel.findById(userId)
      .select(
        [
          "_id",
          "studentId",
          "applicationId",
          "fullName",
          "email",
          "emailVerifiedAt",
          "loginEnabled",
          "accountLocked",
          "lockedUntil",
          "applicationStatus",
          "assessmentStatus",
          "assessmentScore",
          "assessmentStartedAt",
          "assessmentSubmittedAt",
          "assessmentEvaluatedAt",
          "resultDeclaredAt",
          "resultVisibleAt",
          "internshipApplicationAllowed",
          "internshipTrack",
          "internshipPlan",
          "internshipStatus",
          "paymentStatus",
          "paymentAmount",
          "paymentCurrency",
          "journeyExpired",
          "journeyExpiresAt", "adminApprovedBy", "adminApprovedAt", "internshipId", "initialCredentialsRevokedAt", "paymentRefundedAt", "paymentRefundAmount", "paymentReconciliationRequired", "paymentGatewayOrderStatus", "paymentGatewayPaymentStatus", "enrollmentId", "enrolledDomain", "dashboardCredentialsGeneratedAt", "flowVersion", "applicantId", "applicationDomain", "selectionAssessmentDomain", "selectionAssessmentId", "selectionAttemptId", "isActive", "adminApprovalStatus", "resultStatus", "assessmentPassingScore", "internshipPlanCode", "internshipSelectionAt", "internshipSelectionWindowStartedAt", "internshipSelectionDeadlineAt", "internshipSelectionWindowExpired", "internshipDurationMonths", "internshipDurationDays", "paymentCompletedAt", "paymentVerifiedAt", "paymentVerificationSource", "razorpayOrderId", "razorpayPaymentId", "studentOpsApprovalStatus", "studentOpsApprovedBy", "studentOpsApprovedAt", "studentOpsStatus", "dashboardStatus", "dashboardLoginEnabled", "dashboardCredentialsGenerated", "dashboardStudentId", "dashboardCredentialsExpiresAt", "dashboardDeactivatedAt", "dashboardAccountLocked", "dashboardLockedUntil", "internshipStartedAt", "internshipEndsAt", "credentialsExpiresAt", "credentialsGeneratedAt", "credentialsGenerated", "emailVerified", "applicantSessionVersion", "assessmentAttemptCount", "checkoutLifecycleStatus", "paymentAttemptGroupId", "razorpayCheckoutCreatedAt", "razorpayCheckoutExpiresAt", "operationsSyncStatus", "checkoutRevision", "checkoutClosedAt", "checkoutGatewayCheckedAt", "checkoutRetryAuthorizedAt", "checkoutRetryAuthorizedRevision",
        ].join(" "),
      )
      .maxTimeMS(8000)
      .lean()
      .exec();
    if (!studentDoc) {
      return errorResponse("Student account could not be found.", "STUDENT_NOT_FOUND", 404);
    }
    if (studentDoc.emailVerified !== true || studentDoc.isActive !== true || (studentDoc.applicantSessionVersion ?? 0) !== auth.sessionVersion) return errorResponse("Applicant session is no longer valid.", "UNAUTHORIZED", 401);
    const student = studentDoc as unknown as StudentRecord;
    if (isLocked(student)) {
      return errorResponse("Your student account is temporarily locked.", "ACCOUNT_TEMPORARILY_LOCKED", 423);
    }
    if (student.loginEnabled !== true || studentDoc.initialCredentialsRevokedAt) {
      return errorResponse("Student login is currently disabled.", "LOGIN_DISABLED", 403);
    }
    const credentialExpiry = dateOrNull(studentDoc.credentialsExpiresAt);
    if (!credentialExpiry || (!auth.statusOnly && new Date(credentialExpiry).getTime() <= Date.now()) || studentDoc.credentialsGenerated !== true) return errorResponse("Student credentials have expired or are unavailable.", "CREDENTIALS_EXPIRED", 403);
    if (studentDoc.flowVersion === 2) {
      const issuedAt = dateOrNull(studentDoc.credentialsGeneratedAt);
      if (!issuedAt || Date.parse(issuedAt) > Date.now() || Date.parse(credentialExpiry) - Date.parse(issuedAt) !== 72 * 60 * 60 * 1000) return errorResponse("Applicant credential timestamps require administrative review.", "CREDENTIAL_EXPIRY_CONFLICT", 409);
    }
    if (!auth.statusOnly && isJourneyExpired(student)) {
      return errorResponse("Your internship journey has expired.", "JOURNEY_EXPIRED", 403);
    }
    if (!hasStudentMainAdminApproval(studentDoc)) {
      return errorResponse(
        "Your application is not approved for the assessment journey.",
        "APPLICATION_NOT_APPROVED",
        403,
      );
    }
    const domain = cleanString(studentDoc.applicationDomain) || cleanString(studentDoc.selectionAssessmentDomain) || cleanString(student.internshipTrack);
    const domainKey = normalizeAssessmentDomain(domain);
    if (!domainKey || [studentDoc.applicationDomain, studentDoc.selectionAssessmentDomain, student.internshipTrack].some(value => cleanString(value) !== "" && normalizeAssessmentDomain(cleanString(value)) !== domainKey)) return errorResponse("Your assigned domain could not be verified.", "DOMAIN_MISMATCH", 409);
    const application = await Application.findOne({ applicationId: studentDoc.applicationId, status: "approved", emailVerified: true }).maxTimeMS(8000).lean().exec();
    if (!application || application.studentId !== studentDoc.studentId || cleanString(application.email).toLowerCase() !== cleanString(studentDoc.email).toLowerCase() || normalizeAssessmentDomain(cleanString(application.internshipTrack)) !== domainKey || (studentDoc.flowVersion === 2 && (application.flowVersion !== 2 || application.applicantId !== studentDoc.applicantId || application.applicantAccessStatus !== "active" || String(application.approvedBy) !== String(studentDoc.adminApprovedBy) || !application.approvedAt || application.approvedAt > new Date() || normalizeAssessmentDomain(cleanString(application.internshipDomain || application.internshipTrack)) !== domainKey)) || (studentDoc.flowVersion !== 2 && application.flowVersion === 2)) return errorResponse("Approved application identity could not be verified.", "APPLICATION_MISMATCH", 409);
    const studentInfo = { studentId: cleanString(student.studentId), applicationId: cleanString(student.applicationId), fullName: cleanString(student.fullName), domain, internshipTrack: domain };
    const AttemptModel = await getAssessmentAttemptModel();
    const requestedAttemptId = request.nextUrl.searchParams.get("attemptId")?.trim();
    const attemptQuery: AnyRecord = { studentId: userId, ...(studentDoc.flowVersion !== 2 ? { flowVersion: { $ne: 2 } } : {}) };
    if (studentDoc.flowVersion === 2) {
      if (Boolean(studentDoc.selectionAttemptId) !== Boolean(studentDoc.selectionAssessmentId)) return errorResponse("Your assessment identity requires administrative review.", "ATTEMPT_MISMATCH", 409);
      attemptQuery.flowVersion = 2;
      if (studentDoc.selectionAttemptId) attemptQuery._id = studentDoc.selectionAttemptId;
    }
    if (requestedAttemptId) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(requestedAttemptId)) {
        return errorResponse("Invalid assessment attempt ID.", "INVALID_ATTEMPT_ID", 400);
      }
      attemptQuery.attemptId = requestedAttemptId;
    }
    const attemptDoc = await AttemptModel.findOne(attemptQuery)
      .sort({ createdAt: -1, _id: -1 })
      .select("+answerKey +codingStartedAt +codingDeadline")
      .maxTimeMS(8000)
      .lean()
      .exec();
    if (requestedAttemptId && !attemptDoc) {
      return errorResponse(
        "No assessment attempt matching this ID was found for your account.",
        "ASSESSMENT_ATTEMPT_NOT_FOUND",
        404,
      );
    }
    const studentAssessmentStatus = statusOf(student.assessmentStatus);
    if (!attemptDoc) {
      if (auth.statusOnly) return errorResponse("Official assessment result is unavailable.", "RESULT_SYNC_REQUIRED", 409);
      if (application.assessmentStatus !== "not_started" || (studentDoc.assessmentAttemptCount ?? 0) > 0) return errorResponse("Assessment record requires administrative review.", "ATTEMPT_MISSING", 409);
      if (studentDoc.flowVersion === 2 && studentDoc.selectionAttemptId) return errorResponse("Your assessment record requires administrative review.", "ATTEMPT_MISSING", 409);
      if (!["", "not-started", "pending"].includes(studentAssessmentStatus)) return errorResponse("Your assessment record requires administrative review.", "ATTEMPT_MISSING", 409);
      const published = await Assessment.find({ domainKey, status: "published", isActive: true, isSelectable: true }).limit(2).maxTimeMS(8000).lean().exec();
      const config = published[0];
      if (published.length !== 1 || !config || !isSelectionAssessmentAvailable(config, domain) || config.passingMarks !== PASSING_MARKS || config.totalDurationMinutes !== 90) return errorResponse("No unique published assessment is available for your domain.", "ASSESSMENT_UNAVAILABLE", 409);
      return jsonResponse({ success: true, data: { available: false, status: "not-started", student: studentInfo, attempt: null, result: null, assessment: { ...baseAssessment(), assessmentId: config.assessmentId, title: config.title, domain, passingMarks: config.passingMarks, passingPercentage: config.passingMarks / TOTAL_MARKS * 100, durationMinutes: config.totalDurationMinutes }, eligibility: eligibilityPayload(false, config.passingMarks), serverTime: new Date().toISOString() } });
    }
    const attempt = attemptDoc as unknown as AttemptRecord;
    if (String(attempt.studentId) !== String(userId)) {
      return errorResponse("Assessment attempt access denied.", "ATTEMPT_ACCESS_DENIED", 403);
    }
    if (normalizeAssessmentDomain(cleanString(attempt.domain)) !== domainKey || normalizeAssessmentDomain(cleanString(attempt.internshipTrack)) !== domainKey) return errorResponse("Assessment domain mismatch.", "DOMAIN_MISMATCH", 409);
    if (studentDoc.flowVersion === 2 && (attemptDoc.flowVersion !== 2 || attemptDoc.assessmentKind !== "selection" || attemptDoc.domainKey !== domainKey || cleanString(attemptDoc.applicantId) !== cleanString(studentDoc.applicantId) || cleanString(attemptDoc.applicationId) !== cleanString(student.applicationId) || String(attemptDoc.assessmentRef) !== String(studentDoc.selectionAssessmentId) || String(attemptDoc._id) !== String(studentDoc.selectionAttemptId) || normalizeAssessmentDomain(cleanString(studentDoc.selectionAssessmentDomain)) !== domainKey)) return errorResponse("Assessment identity mismatch.", "ATTEMPT_MISMATCH", 409);
    if (studentDoc.flowVersion === 2 && (String(application.selectionAttemptId) !== String(attemptDoc._id) || String(application.selectionAssessmentId) !== String(attemptDoc.assessmentRef) || normalizeAssessmentDomain(cleanString(application.selectionAssessmentDomain)) !== domainKey || application.selectionPassingMarks !== attemptDoc.passingMarks)) return errorResponse("Application assessment identity mismatch.", "ATTEMPT_MISMATCH", 409);
    if (studentDoc.flowVersion !== 2 && attemptDoc.flowVersion === 2) return errorResponse("Assessment identity mismatch.", "ATTEMPT_MISMATCH", 409);
    const threshold = attemptDoc.passingMarks ?? (studentDoc.flowVersion === 2 ? 0 : PASSING_MARKS);
    if (studentDoc.assessmentPassingScore !== threshold || !Number.isInteger(threshold) || threshold !== PASSING_MARKS) return errorResponse("Invalid passing threshold.", "INVALID_THRESHOLD", 409);
    const assessmentInfo = { ...baseAssessment(), assessmentId: cleanString(attempt.assessmentId), title: `${domain} Technical Assessment`, domain, passingMarks: threshold, passingPercentage: threshold / TOTAL_MARKS * 100 };
    const attemptStatus = statusOf(attempt.status);
    const counts = answerCounts(attempt);
    const finalDeadline = dateOrNull(attempt.finalDeadline);
    const expired = finalDeadline ? new Date(finalDeadline).getTime() <= Date.now() : false;
    if (attemptStatus === "in-progress") {
      if (auth.statusOnly) return errorResponse("Assessment access is no longer available.", "ASSESSMENT_ACCESS_EXPIRED", 403);
      const now = new Date();
      const start = dateOrNull(attempt.startedAt);
      if (!Array.isArray(attemptDoc.questions) || !Array.isArray(attemptDoc.mcqAnswers) || attemptDoc.currentPhase !== "mcq") return errorResponse("Assessment snapshot requires administrative review.", "INVALID_ATTEMPT_STATE", 409);
      const ids = new Set(attemptDoc.questions.map(q => q.questionId));
      const orders = new Set(attemptDoc.questions.map(q => q.order));
      const saved = attemptDoc.mcqAnswers;
      if (!start || !finalDeadline || Date.parse(start) > now.getTime() || Date.parse(finalDeadline) > Date.parse(credentialExpiry) || Date.parse(finalDeadline) - Date.parse(start) !== ASSESSMENT_CONSTANTS.TOTAL_DURATION_MINUTES * 60000 || studentDoc.assessmentStatus !== "in-progress" || application.assessmentStatus !== "active" || studentDoc.assessmentPassingScore !== threshold || attemptDoc.questions.length !== MCQ_COUNT || ids.size !== MCQ_COUNT || orders.size !== MCQ_COUNT || ["easy", "medium", "hard"].some(d => attemptDoc.questions.filter(q => q.difficulty === d).length !== 30) || attemptDoc.questions.some(q => !q.questionId || !q.question || q.section !== "mcq" || q.marks !== 1 || !Number.isInteger(q.order) || q.order < 1 || q.order > MCQ_COUNT || q.difficulty !== (q.order <= 30 ? "easy" : q.order <= 60 ? "medium" : "hard") || q.options?.length !== 4 || new Set(q.options).size !== 4 || q.options.some(o => typeof o !== "string" || !o.trim())) || new Set(saved.map(a => a.questionId)).size !== saved.length || saved.some(a => !ids.has(a.questionId) || !/^[A-D]$/.test(a.answer) || a.marksAwarded !== 0 || !(a.answeredAt instanceof Date) || !dateOrNull(a.answeredAt) || a.answeredAt.getTime() < Date.parse(start) || a.answeredAt.getTime() >= Date.parse(finalDeadline) || a.answeredAt.getTime() > now.getTime())) return errorResponse("Assessment snapshot requires administrative review.", "INVALID_ATTEMPT_STATE", 409);
      return jsonResponse({
        success: true,
        message: expired
          ? "Assessment time has expired. Please complete submission."
          : "Assessment is currently in progress.",
        data: {
          available: false,
          student: studentInfo,
          serverTime: now.toISOString(),
          result: null,
          attempt: { answeredCount: saved.length, remainingSeconds: Math.max(0, Math.ceil((Date.parse(finalDeadline) - now.getTime()) / 1000)), expired, finalizationPending: expired, finalDeadline, savedAt: dateOrNull(attemptDoc.lastActivityAt), attemptId: cleanString(attempt.attemptId), status: attemptStatus, deadline: finalDeadline, startedAt: dateOrNull(attempt.startedAt), questions: [...attemptDoc.questions].sort((a, b) => a.order - b.order).map(q => ({ questionId: q.questionId, question: q.question, difficulty: q.difficulty, order: q.order, options: q.options ?? [] })), answers: saved.map(a => ({ questionId: a.questionId, answer: a.answer })) },
          attemptId: cleanString(attempt.attemptId),
          status: attemptStatus,
          currentPhase: statusOf(attempt.currentPhase) || "mcq",
          assessment: {
            ...assessmentInfo,
            startedAt: dateOrNull(attempt.startedAt),
            mcqDeadline: dateOrNull(attempt.mcqDeadline),
            codingDeadline: dateOrNull(attempt.codingDeadline),
            finalDeadline,
            expired,
          },
          progress: {
            mcq: { total: counts.mcqTotal, answered: counts.mcqAnswered },
            coding: { total: counts.codingTotal, answered: counts.codingAnswered },
          },
          eligibility: eligibilityPayload(false, threshold),
        },
      });
    }
    const rawAttemptScore = validScore(attempt.totalScore);
    const pendingAttemptStatus = ["submitted", "evaluating", "pending"].includes(attemptStatus);
    const score = pendingAttemptStatus ? null : rawAttemptScore;
    if (pendingAttemptStatus) {
      if (score === null || pendingAttemptStatus) {
        return jsonResponse({
          success: true,
          message: "Assessment submitted successfully. The final evaluation is pending.",
          data: {
            available: false,
            attemptId: cleanString(attempt.attemptId),
            status: "pending",
            student: studentInfo,
            result: { status: "pending", passed: false, message: "Evaluation pending." },
            currentPhase: "completed",
            assessment: {
              ...assessmentInfo,
              status: "pending",
              mcqScore: null,
              codingScore: null,
              score,
              totalScore: score,
              percentage: score === null ? null : percentage(score),
              result: "pending",
              passed: false,
              failed: false,
              startedAt: dateOrNull(attempt.startedAt),
              submittedAt: dateOrNull(attempt.submittedAt),
              evaluatedAt: dateOrNull(attempt.evaluatedAt),
              resultDeclaredAt: dateOrNull(attempt.resultDeclaredAt),
            },
            sections: {
              mcq: {
                totalQuestions: MCQ_COUNT,
                totalMarks: MCQ_TOTAL_MARKS,
                answered: counts.mcqAnswered,
                score: null,
              },
              coding: {
                totalQuestions: CODING_COUNT,
                totalMarks: CODING_TOTAL_MARKS,
                answered: counts.codingAnswered,
                score: null,
                status: "pending-evaluation",
              },
            },
            eligibility: eligibilityPayload(false, threshold),
          },
        });
      }
    }
    if (["expired", "cancelled"].includes(attemptStatus)) {
      return jsonResponse({
        success: true,
        message: "This assessment attempt has expired and does not have a final evaluated result.",
        data: {
          available: false,
          attemptId: cleanString(attempt.attemptId),
          status: attemptStatus,
          student: studentInfo,
          result: null,
          assessment: assessmentInfo,
          eligibility: eligibilityPayload(false, threshold),
        },
      });
    }
    if (score === null) {
      return errorResponse(
        "Assessment result is not available because a valid final score has not been recorded.",
        "RESULT_NOT_EVALUATED",
        409,
      );
    }
    const statusIsExplicitlyFinal = isFinalStatus(attemptStatus);
    if (!statusIsExplicitlyFinal) {
      return errorResponse(
        "The assessment has a score record but no trusted final result status. Please contact support.",
        "RESULT_STATUS_NOT_FINAL",
        409,
      );
    }
    if (!hasOfficialAssessmentEvidence(attemptDoc)) return errorResponse("Official assessment evidence could not be verified.", "INVALID_EVIDENCE", 409);
    const passed = attemptStatus === "passed";
    if (attempt.passed !== passed || (passed && score < threshold) || (!passed && score >= threshold)) {
      return errorResponse(
        "The saved assessment status conflicts with its score. Please contact Student Operations for a result review.",
        "RESULT_SCORE_STATUS_MISMATCH",
        409,
      );
    }
    const declaredAt =
      dateOrNull(attempt.resultDeclaredAt);
    const explicitVisibleAt = dateOrNull(student.resultVisibleAt);
    if (explicitVisibleAt && new Date(explicitVisibleAt).getTime() > Date.now()) {
      return jsonResponse({
        success: true,
        message: "Assessment has been evaluated. The result is scheduled to become visible later.",
        data: {
          available: false,
          attemptId: cleanString(attempt.attemptId),
          status: "result-scheduled",
          student: studentInfo,
          result: { status: "pending", passed: false, message: "Your result is scheduled for release." },
          resultVisibleAt: explicitVisibleAt,
        },
      });
    }
    const mcqScoreRaw = numberOrNull(attempt.mcqScore);
    const codingScoreRaw = numberOrNull(attempt.codingScore);
    const mcqScore =
      mcqScoreRaw !== null && mcqScoreRaw >= 0 && mcqScoreRaw <= MCQ_TOTAL_MARKS
        ? Number(mcqScoreRaw.toFixed(2))
        : null;
    const codingScore =
      codingScoreRaw !== null && codingScoreRaw >= 0 && codingScoreRaw <= CODING_TOTAL_MARKS
        ? Number(codingScoreRaw.toFixed(2))
        : null;
    const now = new Date();
    if (!declaredAt || new Date(declaredAt) > now || !dateOrNull(attempt.evaluatedAt) || mcqScore !== score || codingScore !== 0) return errorResponse("The stored result requires administrative review.", "INVALID_FINAL_RESULT", 409);
    const latest = requestedAttemptId ? await AttemptModel.findOne({ studentId: userId, ...(studentDoc.flowVersion === 2 ? { flowVersion: 2 } : { flowVersion: { $ne: 2 } }) }).sort({ createdAt: -1, _id: -1 }).select("_id").maxTimeMS(8000).lean().exec() : attemptDoc;
    const applicationSynchronized = application.assessmentStatus === attemptStatus && application.assessmentScore === score && (studentDoc.flowVersion !== 2 || (application.selectionAssessmentMarks === score && application.selectionPassingMarks === threshold && dateOrNull(application.selectionCompletedAt) === declaredAt && dateOrNull(attemptDoc.resultSynchronizedAt) === declaredAt));
    const synchronized = applicationSynchronized && dateOrNull(attemptDoc.resultSynchronizedAt) === declaredAt && dateOrNull(studentDoc.assessmentSubmittedAt) === dateOrNull(attempt.submittedAt) && dateOrNull(studentDoc.assessmentEvaluatedAt) === dateOrNull(attempt.evaluatedAt) && dateOrNull(studentDoc.resultDeclaredAt) === declaredAt && String(latest?._id) === String(attemptDoc._id) && studentDoc.assessmentStatus === attemptStatus && studentDoc.resultStatus === attemptStatus && studentDoc.assessmentScore === score && (studentDoc.assessmentPassingScore ?? PASSING_MARKS) === threshold;
    const window = getVerifiedAssessmentPlanEligibility(attemptDoc, now, studentDoc.flowVersion === 2 ? new Date(credentialExpiry) : undefined);
    const storedDeadline = dateOrNull(studentDoc.internshipSelectionDeadlineAt);
    const credentialDeadline = Date.parse(credentialExpiry);
    const journeyDeadline = dateOrNull(studentDoc.journeyExpiresAt);
    const deadline = window.selectionDeadline && storedDeadline
      ? new Date(Math.min(window.selectionDeadline.getTime(), Date.parse(storedDeadline), credentialDeadline, journeyDeadline ? Date.parse(journeyDeadline) : Infinity))
      : null;
    const selectionExpired = !deadline || window.expired || studentDoc.internshipSelectionWindowExpired === true || Boolean(deadline && deadline <= now);
    const plan = getStudentInternshipPlan(studentDoc.internshipPlanCode || studentDoc.internshipPlan);
    const selectedPlan = plan?.name ?? "";
    const selected = Boolean(plan && studentDoc.internshipSelectionAt);
    const paymentStatus = cleanString(student.paymentStatus) || "unpaid";
    const paymentMirrorVerified = passed && synchronized && selected && hasStudentVerifiedPayment(studentDoc);
    const paymentEvidence = paymentMirrorVerified ? await getPaymentStatus(cleanString(student.studentId)) : null;
    const verified = paymentMirrorVerified && paymentEvidence?.success === true && paymentEvidence.data?.paymentVerified === true;
    const retryDeadline = deadline;
    const retryWindowExpired = Boolean(retryDeadline && retryDeadline <= now);
    const paymentEvidencePending = !verified && Boolean(studentDoc.paymentReconciliationRequired || studentDoc.razorpayPaymentId || studentDoc.paymentCompletedAt || studentDoc.paymentVerifiedAt || paymentStatus === "paid" || application.paymentStatus === "paid" || studentDoc.checkoutLifecycleStatus === "verified" || studentDoc.checkoutLifecycleStatus === "reconciliation-required");
    const paymentClosed = statusOf(application.paymentStatus) === "refunded" || statusOf(paymentStatus) === "refunded" || Boolean(studentDoc.paymentRefundedAt) || (studentDoc.paymentRefundAmount ?? 0) > 0;
    const applicationPlanMatches = studentDoc.flowVersion !== 2 || (selected && Boolean(studentDoc.internshipId) && Boolean(application.internshipId) && application.planCode === plan?.code && String(application.internshipId) === String(studentDoc.internshipId));
    const applicationPaymentMatches = studentDoc.flowVersion !== 2 || (applicationPlanMatches && application.paymentStatus === "paid" && application.paymentId === studentDoc.razorpayPaymentId && ["pending", "on_hold", "approved", "rejected"].includes(application.enrollmentReviewStatus ?? ""));
    const reviewReady = verified && applicationPaymentMatches && (studentDoc.flowVersion !== 2 || (studentDoc.operationsSyncStatus === "synced" && application.enrollmentReviewStatus === studentDoc.studentOpsApprovalStatus));
    const modelSelectionAllowed = canStudentSelectInternshipPlan(studentDoc, now);
    const modelCheckoutAllowed = selected && canStudentStartCheckout(studentDoc, now);
    const open = !auth.statusOnly && passed && synchronized && window.eligible && !selectionExpired && Boolean(deadline && deadline > now) && !paymentEvidencePending && !paymentClosed;
    const selectionAllowed = open && !verified && !selected && !studentDoc.razorpayOrderId && !studentDoc.paymentAttemptGroupId && modelSelectionAllowed;
    const checkoutAllowed = open && !retryWindowExpired && Boolean(retryDeadline && retryDeadline > now) && !verified && selected && applicationPlanMatches && modelCheckoutAllowed;
    const eligibilityBlocker = selectionAllowed || checkoutAllowed || verified ? null
      : !passed ? "ASSESSMENT_FAILED"
      : !applicationSynchronized ? "APPLICATION_RESULT_SYNC_REQUIRED"
      : !synchronized ? "STUDENT_RESULT_SYNC_REQUIRED"
      : paymentClosed ? "PAYMENT_CLOSED"
      : paymentEvidencePending ? "PAYMENT_RECONCILIATION_REQUIRED"
      : !deadline ? "SELECTION_DEADLINE_MISSING"
      : selectionExpired || retryWindowExpired ? "SELECTION_WINDOW_EXPIRED"
      : !window.eligible ? "OFFICIAL_ASSESSMENT_ELIGIBILITY_REQUIRED"
      : !selected && !modelSelectionAllowed ? "STUDENT_SELECTION_STATE_CONFLICT"
      : selected && !applicationPlanMatches ? "APPLICATION_PLAN_SYNC_REQUIRED"
      : selected && !modelCheckoutAllowed ? "CHECKOUT_STATE_CONFLICT"
      : "ENROLLMENT_STATE_CONFLICT";
    const resumeCheckoutAllowed = checkoutAllowed && canStudentUseCheckout(studentDoc, now);
    const checkoutClosureRequired = checkoutAllowed && Boolean(studentDoc.razorpayOrderId) && !resumeCheckoutAllowed;
    const retryPaymentAllowed = checkoutAllowed && !resumeCheckoutAllowed && !checkoutClosureRequired && canStudentRetryPayment(studentDoc, now);
    const changePlanAllowed = checkoutAllowed && !studentDoc.razorpayOrderId && !studentDoc.paymentAttemptGroupId && canStudentReplaceInternshipPlan(studentDoc, now);
    const dashboardAllowed = reviewReady && canStudentAccessDashboard(studentDoc, now);
    const internshipStatus = cleanString(student.internshipStatus) || "locked";
    const applicantJourneyStage = !passed ? "assessment-failed" : !synchronized ? "administrative-review" : verified ? "payment-verified" : paymentEvidencePending ? "payment-reconciliation" : paymentClosed ? "administrative-review" : selectionExpired ? "plan-selection-expired" : checkoutAllowed ? "payment-required" : selectionAllowed ? "internship-selection" : "administrative-review";
    const applicantNextPath = passed && synchronized && (verified || paymentEvidencePending || checkoutAllowed) ? "/student/payment" : selectionAllowed ? "/student/internships" : "/assessment";
    const planFlow = {
      navigationMode: "manual" as const,
      resultDisplayRequired: true,
      canContinueToInternship: selectionAllowed,
      eligible: selectionAllowed || checkoutAllowed || verified, selectionAllowed, checkoutAllowed,
      eligibilityBlocker,
      applicantJourneyStage,
      applicantNextPath,
      selectionDeadlineAt: deadline?.toISOString() ?? null,
      selectionWindowHours: ASSESSMENT_CONSTANTS.PLAN_SELECTION_WINDOW_HOURS,
      credentialValidityHours: 72,
      checkoutValidityMinutes: 10,
      expiryResetsOnRetry: false,
      statusOnly: auth.statusOnly,
      credentialsGeneratedAt: dateOrNull(studentDoc.credentialsGeneratedAt),
      remainingSeconds: deadline && !selectionExpired ? Math.max(0, Math.ceil((deadline.getTime() - now.getTime()) / 1000)) : 0,
      selectionWindowExpired: selectionExpired,
      credentialsExpiresAt: credentialExpiry,
      paymentRetryDeadlineAt: retryDeadline?.toISOString() ?? null,
      paymentRetryRemainingSeconds: retryDeadline ? Math.max(0, Math.ceil((retryDeadline.getTime() - now.getTime()) / 1000)) : 0,
      retryPaymentAllowed, resumeCheckoutAllowed, changePlanAllowed, checkoutClosureRequired,
      checkoutExpiresAt: dateOrNull(studentDoc.razorpayCheckoutExpiresAt),
      checkoutLifecycleStatus: studentDoc.checkoutLifecycleStatus ?? "none",
      paymentRecoveryRequired: paymentEvidencePending || (verified && !reviewReady),
      reviewReady,
      selectedPlanCode: plan?.code ?? "",
      paymentRequired: checkoutAllowed, paymentVerified: verified,
      operationsApprovalRequired: reviewReady && studentDoc.studentOpsApprovalStatus !== "approved",
      operationsApprovalStatus: reviewReady ? studentDoc.studentOpsApprovalStatus : "pending",
      dashboardAccessAllowed: dashboardAllowed,
      plans: Object.values(STUDENT_INTERNSHIP_PLANS).map(p => ({ planCode: p.code, duration: p.name, durationMonths: p.months, durationDays: p.days, price: p.amount, priceInPaise: p.amountInPaise, currency: "INR" })),
      nextStep: !passed ? "assessment-failed" : !synchronized ? "administrative-review" : dashboardAllowed ? "dashboard" : verified ? (!reviewReady ? "administrative-review" : studentDoc.studentOpsApprovalStatus === "approved" ? "dashboard-activation" : studentDoc.studentOpsApprovalStatus === "rejected" ? "administrative-review" : "operations-approval") : paymentEvidencePending || paymentClosed ? "administrative-review" : checkoutAllowed ? "payment-required" : selectionAllowed ? "select-internship-plan" : selectionExpired || retryWindowExpired ? "plan-selection-expired" : "administrative-review",
    };
    const resultStatus = passed ? "passed" : "failed";
    return jsonResponse({
      success: true,
      message: "Assessment result loaded successfully.",
      data: {
        available: true,
        status: resultStatus,
        attempt: null,
        attemptId: cleanString(attempt.attemptId),
        result: { status: resultStatus, score, percentage: percentage(score), passed, message: passed ? "You passed the selection assessment." : "You did not meet the passing threshold.", internshipFlow: planFlow },
        student: {
          domain,
          studentId: cleanString(student.studentId),
          applicationId: cleanString(student.applicationId),
          fullName: cleanString(student.fullName),
        },
        assessment: {
          ...assessmentInfo,
          status: resultStatus,
          score,
          totalScore: score,
          percentage: percentage(score),
          result: resultStatus,
          passed,
          failed: !passed,
          mcqScore,
          codingScore,
          startedAt: dateOrNull(attempt.startedAt),
          submittedAt:
            dateOrNull(attempt.submittedAt) ?? dateOrNull(student.assessmentSubmittedAt),
          evaluatedAt:
            dateOrNull(attempt.evaluatedAt) ?? dateOrNull(student.assessmentEvaluatedAt),
          declaredAt,
          resultDeclaredAt: declaredAt,
          visibleAt: explicitVisibleAt ?? declaredAt,
          finalDeadline,
        },
        sections: {
          mcq: {
            totalQuestions: MCQ_COUNT,
            totalMarks: MCQ_TOTAL_MARKS,
            answered: counts.mcqAnswered,
            score: mcqScore,
          },
          coding: {
            totalQuestions: CODING_COUNT,
            totalMarks: CODING_TOTAL_MARKS,
            answered: counts.codingAnswered,
            score: codingScore,
          },
        },
        eligibility: {
          ...eligibilityPayload(passed, threshold),
          internshipEligible: selectionAllowed || checkoutAllowed || verified,
          internshipSelectionUnlocked: selectionAllowed,
          selectionDeadlineAt: planFlow.selectionDeadlineAt,
          selectionWindowExpired: selectionExpired,
          achievedMarks: score,
          eligibilityBlocker,
          applicantJourneyStage,
          applicantNextPath,
        },
        internship: {
          ...planFlow,
          eligible: selectionAllowed || checkoutAllowed || verified,
          track: cleanString(attempt.internshipTrack) || cleanString(student.internshipTrack),
          selectedPlan,
          status: internshipStatus,
          selectionRequired: selectionAllowed,
          paymentRequired: checkoutAllowed,
        },
        payment: {
          status: paymentStatus,
          amount: plan?.amount ?? null,
          verified, checkoutAllowed, retryPaymentAllowed, resumeCheckoutAllowed, changePlanAllowed, checkoutClosureRequired,
          recoveryRequired: planFlow.paymentRecoveryRequired, retryDeadlineAt: planFlow.paymentRetryDeadlineAt,
          currency: cleanString(student.paymentCurrency).toUpperCase() || "INR",
        },
        planFlow,
        navigationMode: "manual",
        resultDisplayRequired: true,
        canContinueToInternship: selectionAllowed,
        applicantJourneyStage,
        applicantNextPath,
        serverTime: now.toISOString(),
        studentSyncPending: !synchronized,
        resultSynchronized: synchronized,
        security: {
          tabSwitches: numberOrNull(attempt.tabSwitches) ?? 0,
          fullscreenExitCount: numberOrNull(attempt.fullscreenExitCount) ?? 0,
          copyAttempts: numberOrNull(attempt.copyAttempts) ?? 0,
          pasteAttempts: numberOrNull(attempt.pasteAttempts) ?? 0,
          shortcutAttempts: numberOrNull(attempt.shortcutAttempts) ?? 0,
        },
        score,
        percentage: percentage(score),
        passed,
        failed: !passed,
        totalMarks: TOTAL_MARKS,
        passingMarks: threshold,
      },
    });
  } catch (error) {
    console.error("[ASSESSMENT_RESULT_GET_ERROR]", error instanceof Error ? error.name : "UnknownError");
    if (error instanceof mongoose.Error) {
      return errorResponse(
        "Database error while loading assessment result.",
        "DATABASE_ERROR",
        503,
      );
    }
    return errorResponse(
      "Unable to load assessment result right now.",
      "INTERNAL_SERVER_ERROR",
      500,
    );
  }
}
export async function POST(): Promise<NextResponse> {
  return errorResponse(
    "Method not allowed. Assessment results are generated by the assessment evaluation system.",
    "METHOD_NOT_ALLOWED",
    405,
  );
}
export async function PUT(): Promise<NextResponse> {
  return errorResponse(
    "Method not allowed. Assessment results cannot be changed through the student result API.",
    "METHOD_NOT_ALLOWED",
    405,
  );
}
export async function PATCH(): Promise<NextResponse> {
  return errorResponse(
    "Method not allowed. Assessment results cannot be changed through the student result API.",
    "METHOD_NOT_ALLOWED",
    405,
  );
}
export async function DELETE(): Promise<NextResponse> {
  return errorResponse(
    "Method not allowed. Assessment results cannot be deleted through the student result API.",
    "METHOD_NOT_ALLOWED",
    405,
  );
}
export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "GET, OPTIONS",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
export async function HEAD(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 405,
    headers: {
      Allow: "GET, OPTIONS",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
