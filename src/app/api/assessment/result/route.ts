import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import mongoose from "mongoose";
import connectDB from "@/lib/db";
import StudentModel, { hasStudentMainAdminApproval, canStudentSelectInternshipPlan, canStudentStartCheckout, hasStudentVerifiedPayment, canStudentAccessDashboard, getStudentInternshipPlan, STUDENT_INTERNSHIP_PLANS } from "@/models/Student";
import { ASSESSMENT_CONSTANTS, getAssessmentAttemptModel, getAssessmentPlanEligibility } from "@/models/AssessmentAttempt";
import {
  AUTH_COOKIE_NAME,
  STUDENT_AUTH_COOKIE_NAME,
  verifyAccessToken,
} from "@/lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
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
      Vary: "Cookie",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "same-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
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
  if (student.accountLocked !== true) return false;
  if (!student.lockedUntil) return true;
  const until = new Date(String(student.lockedUntil));
  return Number.isNaN(until.getTime()) || until.getTime() > Date.now();
}
function isJourneyExpired(student: StudentRecord): boolean {
  if (student.journeyExpired === true) return true;
  if (!student.journeyExpiresAt) return false;
  const expiresAt = new Date(String(student.journeyExpiresAt));
  return !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() <= Date.now();
}
async function authenticateStudent(): Promise<mongoose.Types.ObjectId | null> {
  const cookieStore = await cookies();
  const token =
    cookieStore.get(STUDENT_AUTH_COOKIE_NAME)?.value ??
    cookieStore.get(AUTH_COOKIE_NAME)?.value;
  if (!token) return null;
  const payload = await verifyAccessToken(token);
  if (!payload || cleanString(payload.role).toLowerCase() !== "student") return null;
  const claims = payload as unknown as AnyRecord;
  const sessionType = cleanString(claims.sessionType).toLowerCase();
  if (sessionType !== "student") return null;
  const rawUserId = cleanString(claims.userId ?? claims.sub ?? claims.id);
  if (!rawUserId || !/^[a-f0-9]{24}$/i.test(rawUserId)) return null;
  return new mongoose.Types.ObjectId(rawUserId);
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
function eligibilityPayload(passed: boolean) {
  return {
    assessmentPassed: passed,
    internshipEligible: passed,
    internshipSelectionUnlocked: passed,
    minimumPassingMarks: PASSING_MARKS,
  };
}
function isFinalStatus(status: string): boolean {
  return status === "passed" || status === "failed";
}
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") return errorResponse("Cross-site requests are not allowed.", "CROSS_SITE_REQUEST", 403);
    const userId = await authenticateStudent();
    if (!userId) {
      return errorResponse(
        "Authentication required. Please log in with your student account.",
        "UNAUTHORIZED",
        401,
      );
    }
    await connectDB();
    const studentDoc = await StudentModel.findById(userId)
      .select(
        [
          "_id",
          "studentId",
          "applicationId",
          "fullName",
          "email",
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
          "journeyExpiresAt", "isActive", "adminApprovalStatus", "resultStatus", "assessmentPassingScore", "internshipPlanCode", "internshipSelectionAt", "internshipSelectionWindowStartedAt", "internshipSelectionDeadlineAt", "internshipSelectionWindowExpired", "internshipDurationMonths", "internshipDurationDays", "paymentCompletedAt", "paymentVerifiedAt", "paymentVerificationSource", "razorpayOrderId", "razorpayPaymentId", "studentOpsApprovalStatus", "studentOpsApprovedBy", "studentOpsApprovedAt", "studentOpsStatus", "dashboardStatus", "dashboardLoginEnabled", "dashboardCredentialsGenerated", "dashboardStudentId", "dashboardCredentialsExpiresAt", "dashboardDeactivatedAt", "dashboardAccountLocked", "dashboardLockedUntil", "internshipStartedAt", "internshipEndsAt", "credentialsExpiresAt", "credentialsGenerated",
        ].join(" "),
      )
      .lean()
      .exec();
    if (!studentDoc) {
      return errorResponse("Student account could not be found.", "STUDENT_NOT_FOUND", 404);
    }
    const student = studentDoc as unknown as StudentRecord;
    if (isLocked(student)) {
      return errorResponse("Your student account is temporarily locked.", "ACCOUNT_TEMPORARILY_LOCKED", 423);
    }
    if (student.loginEnabled !== true) {
      return errorResponse("Student login is currently disabled.", "LOGIN_DISABLED", 403);
    }
    const credentialExpiry = dateOrNull(studentDoc.credentialsExpiresAt);
    if (!credentialExpiry || new Date(credentialExpiry).getTime() <= Date.now() || studentDoc.credentialsGenerated !== true) return errorResponse("Student credentials have expired or are unavailable.", "CREDENTIALS_EXPIRED", 403);
    if (isJourneyExpired(student)) {
      return errorResponse("Your internship journey has expired.", "JOURNEY_EXPIRED", 403);
    }
    if (!hasStudentMainAdminApproval(studentDoc)) {
      return errorResponse(
        "Your application is not approved for the assessment journey.",
        "APPLICATION_NOT_APPROVED",
        403,
      );
    }
    const AttemptModel = await getAssessmentAttemptModel();
    const requestedAttemptId = request.nextUrl.searchParams.get("attemptId")?.trim();
    const attemptQuery: AnyRecord = { studentId: userId };
    if (requestedAttemptId) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(requestedAttemptId)) {
        return errorResponse("Invalid assessment attempt ID.", "INVALID_ATTEMPT_ID", 400);
      }
      attemptQuery.attemptId = requestedAttemptId;
    }
    const attemptDoc = await AttemptModel.findOne(attemptQuery)
      .sort({ createdAt: -1, _id: -1 })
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
      const status = ["passed", "failed"].includes(studentAssessmentStatus) ? "administrative-review" : studentAssessmentStatus || "not-started";
      return jsonResponse({ success: true, message: "No authoritative assessment result is available.", data: { available: false, status, attemptId: null, assessment: { ...baseAssessment(), status, score: null, totalScore: null, percentage: null, passed: false, failed: false }, eligibility: eligibilityPayload(false) } });
    }
    const attempt = attemptDoc as unknown as AttemptRecord;
    if (String(attempt.studentId) !== String(userId)) {
      return errorResponse("Assessment attempt access denied.", "ATTEMPT_ACCESS_DENIED", 403);
    }
    const attemptStatus = statusOf(attempt.status);
    const counts = answerCounts(attempt);
    const finalDeadline = dateOrNull(attempt.finalDeadline);
    const expired = finalDeadline ? new Date(finalDeadline).getTime() <= Date.now() : false;
    if (["in-progress", "coding-in-progress"].includes(attemptStatus)) {
      return jsonResponse({
        success: true,
        message: expired
          ? "Assessment time has expired. Please complete submission."
          : "Assessment is currently in progress.",
        data: {
          available: false,
          attemptId: cleanString(attempt.attemptId),
          status: attemptStatus,
          currentPhase: statusOf(attempt.currentPhase) || "mcq",
          assessment: {
            ...baseAssessment(),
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
          eligibility: eligibilityPayload(false),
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
            currentPhase: "completed",
            assessment: {
              ...baseAssessment(),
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
            eligibility: eligibilityPayload(false),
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
          assessment: baseAssessment(),
          eligibility: eligibilityPayload(false),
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
    const passed = attemptStatus === "passed";
    if (attempt.passed !== passed || (passed && score < PASSING_MARKS) || (!passed && score >= PASSING_MARKS)) {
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
    const latest = requestedAttemptId ? await AttemptModel.findOne({ studentId: userId }).sort({ createdAt: -1, _id: -1 }).select("_id").lean().exec() : attemptDoc;
    const synchronized = String(latest?._id) === String(attemptDoc._id) && studentDoc.assessmentStatus === attemptStatus && studentDoc.resultStatus === attemptStatus && studentDoc.assessmentScore === score;
    const window = getAssessmentPlanEligibility(attemptDoc, now);
    const storedDeadline = dateOrNull(studentDoc.internshipSelectionDeadlineAt);
    const deadline = window.selectionDeadline && storedDeadline ? new Date(Math.min(window.selectionDeadline.getTime(), new Date(storedDeadline).getTime())) : null;
    const selectionExpired = window.expired || studentDoc.internshipSelectionWindowExpired === true || Boolean(deadline && deadline <= now);
    const plan = getStudentInternshipPlan(studentDoc.internshipPlanCode || studentDoc.internshipPlan);
    const selectedPlan = plan?.name ?? "";
    const selected = Boolean(plan && studentDoc.internshipSelectionAt);
    const paymentStatus = cleanString(student.paymentStatus) || "unpaid";
    const verified = passed && synchronized && selected && hasStudentVerifiedPayment(studentDoc);
    const open = passed && synchronized && window.eligible && !selectionExpired && Boolean(deadline && deadline > now);
    const selectionAllowed = open && !selected && canStudentSelectInternshipPlan(studentDoc, now);
    const checkoutAllowed = open && selected && canStudentStartCheckout(studentDoc, now);
    const dashboardAllowed = verified && canStudentAccessDashboard(studentDoc, now);
    const internshipStatus = cleanString(student.internshipStatus) || "locked";
    const planFlow = {
      eligible: selectionAllowed, selectionAllowed, checkoutAllowed,
      selectionDeadlineAt: deadline?.toISOString() ?? null,
      selectionWindowHours: ASSESSMENT_CONSTANTS.PLAN_SELECTION_WINDOW_HOURS,
      remainingSeconds: deadline && !selectionExpired ? Math.max(0, Math.ceil((deadline.getTime() - now.getTime()) / 1000)) : 0,
      selectionWindowExpired: selectionExpired,
      selectedPlanCode: plan?.code ?? "",
      paymentRequired: checkoutAllowed, paymentVerified: verified,
      operationsApprovalRequired: verified && studentDoc.studentOpsApprovalStatus !== "approved",
      operationsApprovalStatus: verified ? studentDoc.studentOpsApprovalStatus : "pending",
      dashboardAccessAllowed: dashboardAllowed,
      plans: Object.values(STUDENT_INTERNSHIP_PLANS).map(p => ({ planCode: p.code, duration: p.name, durationMonths: p.months, durationDays: p.days, price: p.amount, priceInPaise: p.amountInPaise, currency: "INR" })),
      nextStep: !passed ? "assessment-failed" : !synchronized ? "administrative-review" : dashboardAllowed ? "dashboard" : verified ? (studentDoc.studentOpsApprovalStatus === "approved" ? "dashboard-activation" : studentDoc.studentOpsApprovalStatus === "rejected" ? "administrative-review" : "operations-approval") : checkoutAllowed ? "payment-required" : selectionAllowed ? "select-internship-plan" : selectionExpired ? "plan-selection-expired" : "administrative-review",
    };
    const resultStatus = passed ? "passed" : "failed";
    return jsonResponse({
      success: true,
      message: "Assessment result loaded successfully.",
      data: {
        available: true,
        attemptId: cleanString(attempt.attemptId),
        student: {
          studentId: cleanString(student.studentId),
          applicationId: cleanString(student.applicationId),
          fullName: cleanString(student.fullName),
          email: cleanString(student.email),
        },
        assessment: {
          ...baseAssessment(),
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
          ...eligibilityPayload(passed),
          internshipEligible: selectionAllowed || checkoutAllowed || verified,
          internshipSelectionUnlocked: selectionAllowed,
          selectionDeadlineAt: planFlow.selectionDeadlineAt,
          selectionWindowExpired: selectionExpired,
          achievedMarks: score,
        },
        internship: {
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
          verified, checkoutAllowed,
          currency: cleanString(student.paymentCurrency).toUpperCase() || "INR",
        },
        planFlow,
        serverTime: now.toISOString(),
        studentSyncPending: !synchronized,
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
        result: resultStatus,
        totalMarks: TOTAL_MARKS,
        passingMarks: PASSING_MARKS,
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
