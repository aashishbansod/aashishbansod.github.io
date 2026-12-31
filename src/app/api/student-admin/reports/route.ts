import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/db";
import { connectStudentDB } from "@/lib/student-db";
import {
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
  requireStudentAdminPermissions,
} from "@/lib/student-admin-auth";
import Payment from "@/models/Payment";
import { getStudentOperationsModel } from "@/models/StudentOperations";
import getCertificateModel from "@/models/Certificate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_RANGE_DAYS = 365;
const MAX_SEARCH_LENGTH = 120;

type PlainRecord = Record<string, unknown>;
type AdminIdentity = {
  id: string;
  permissions: Record<string, boolean>;
  role: "Student Operations Admin";
};

class ReportError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "ReportError";
    this.status = status;
    this.code = code;
  }
}

function clean(value: unknown, max = 200): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
}

function requestIdFor(request: NextRequest): string {
  const supplied = clean(request.headers.get("x-request-id"), 100);
  return /^[a-zA-Z0-9._:-]{8,100}$/.test(supplied) ? supplied : randomUUID();
}

function secure(response: NextResponse, requestId: string): NextResponse {
  response.headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  response.headers.set("Vary", "Cookie, Authorization");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  response.headers.set("X-Request-Id", requestId);
  return response;
}

function json(requestId: string, body: unknown, status = 200): NextResponse {
  return secure(NextResponse.json(body, { status }), requestId);
}

function fail(requestId: string, status: number, code: string, message: string): NextResponse {
  return json(requestId, { success: false, code, message, requestId }, status);
}

async function authenticate(request: NextRequest): Promise<AdminIdentity> {
  const admin = await requireStudentAdminPermissions(request, ["reports"]);
  return {
    id: admin.id,
    permissions: admin.effectivePermissions,
    role: "Student Operations Admin",
  };
}

function parseRange(value: string | null): number {
  if (!value) return 30;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_RANGE_DAYS) {
    throw new ReportError(`Range must be between 1 and ${MAX_RANGE_DAYS} days.`, 400, "INVALID_RANGE");
  }
  return parsed;
}

function parseCustomRange(from: string | null, to: string | null, now: Date): { from: Date; to: Date } | null {
  if (from === null && to === null) return null;
  if (from === null || to === null || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new ReportError("Provide both report dates in YYYY-MM-DD format.", 400, "INVALID_DATE_RANGE");
  }
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(`${to}T23:59:59.999+05:30`);
  const fromCalendar = new Date(`${from}T00:00:00.000Z`);
  const toCalendar = new Date(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || !Number.isFinite(fromCalendar.getTime()) || !Number.isFinite(toCalendar.getTime()) || fromCalendar.toISOString().slice(0, 10) !== from || toCalendar.toISOString().slice(0, 10) !== to || end < start || start > now) {
    throw new ReportError("The custom report range is invalid or includes a future date.", 400, "INVALID_DATE_RANGE");
  }
  const cappedEnd = end > now ? now : end;
  if (cappedEnd.getTime() - start.getTime() > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
    throw new ReportError(`Custom report ranges cannot exceed ${MAX_RANGE_DAYS} days.`, 400, "INVALID_DATE_RANGE");
  }
  return { from: start, to: cappedEnd };
}

function safeCount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : 0;
}

function safeAmount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : 0;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function verifiedCaptureMatch(now: Date): PlainRecord {
  return {
    archivedAt: null,
    status: "success",
    currency: "INR",
    gatewayPaymentStatus: "captured",
    gatewayOrderStatus: "paid",
    verifiedAt: { $type: "date", $lte: now },
    reconciliationRequired: { $ne: true },
    checkoutClosure: { $in: [null, ""] },
    checkoutClosedAt: null,
    totalRefundedAmountInPaise: 0,
    totalRefundedAmount: 0,
    verificationSource: { $in: ["razorpay_checkout", "razorpay_webhook", "admin_reconciliation"] },
    $or: [
      { planCode: "ONE_MONTH", planDurationDays: 30, amount: 499 },
      { planCode: "THREE_MONTHS", planDurationDays: 90, amount: 999 },
      { planCode: "SIX_MONTHS", planDurationDays: 180, amount: 1699 },
    ],
  };
}

async function loadReport(rangeDays: number, search: string, includePayments: boolean, customRange: { from: Date; to: Date } | null) {
  const [Operations, Certificate, studentConnection] = await Promise.all([
    getStudentOperationsModel(),
    getCertificateModel(),
    connectStudentDB(),
    connectDB(),
  ]).then(([operations, certificate, connection]) => [operations, certificate, connection] as const);

  if (studentConnection.readyState !== 1 || !studentConnection.db) {
    throw new Error("Student Operations database connection is not ready.");
  }

  const now = new Date();
  const rangeStart = customRange?.from ?? new Date(now.getTime() - rangeDays * 24 * 60 * 60 * 1000);
  const rangeEnd = customRange?.to ?? now;
  const searchFilter: PlainRecord = search
    ? {
        $or: [
          { fullName: new RegExp(escapeRegex(search), "i") },
          { email: new RegExp(escapeRegex(search), "i") },
          { studentId: new RegExp(escapeRegex(search), "i") },
          { dashboardStudentId: new RegExp(escapeRegex(search), "i") },
          { applicationId: new RegExp(escapeRegex(search), "i") },
        ],
      }
    : {};

  const studentCollection = Operations.collection;
  const certificateCollection = Certificate.collection;
  const codingCollection = studentConnection.collection("codingquestions");
  const paymentFilter: PlainRecord = { archivedAt: null };

  const [
    totalStudents,
    newStudents,
    activeStudents,
    approvedStudents,
    pendingApprovals,
    completedInternships,
    studentsByTrack,
    studentTrend,
    paymentStatusRows,
    successfulPayments,
    revenueResult,
    monthlyRevenue,
    revenueBreakdowns,
    totalCertificates,
    issuedCertificates,
    pendingCertificates,
    revokedCertificates,
    expiredCertificates,
    codingTotal,
    codingPublished,
    codingDraft,
    codingArchived,
    codingByDifficulty,
    taskTotals,
    taskSubmissionTotals,
    codingSubmissionTotals,
    weeklyAssessmentTotals,
    projectTotals,
    attendanceTotals,
    mentorTotals,
  ] = await Promise.all([
    studentCollection.countDocuments(searchFilter),
    studentCollection.countDocuments({ ...searchFilter, createdAt: { $gte: rangeStart, $lte: rangeEnd } }),
    studentCollection.countDocuments({ ...searchFilter, dashboardStatus: "active", dashboardLoginEnabled: true }),
    studentCollection.countDocuments({ ...searchFilter, operationsApprovalStatus: "approved" }),
    studentCollection.countDocuments({ ...searchFilter, operationsApprovalStatus: { $in: ["pending", "pending-review"] } }),
    studentCollection.countDocuments({ ...searchFilter, operationsStatus: "completed" }),
    studentCollection.aggregate([
      { $match: searchFilter },
      { $group: { _id: { $ifNull: ["$internshipTrack", "Unassigned"] }, count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 12 },
    ]).toArray(),
    studentCollection.aggregate([
      { $match: { ...searchFilter, createdAt: { $gte: rangeStart, $lte: rangeEnd } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Asia/Kolkata" } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]).toArray(),
    includePayments ? Payment.aggregate([
      { $match: paymentFilter },
      { $sort: { createdAt: -1, _id: -1 } },
      { $group: { _id: { $ifNull: ["$orderId", { $toString: "$_id" }] }, status: { $first: "$status" }, reconciliationRequired: { $max: { $cond: [{ $eq: ["$reconciliationRequired", true] }, 1, 0] } } } },
      { $group: {
        _id: null,
        total: { $sum: 1 },
        pending: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
        failed: { $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
        refunded: { $sum: { $cond: [{ $eq: ["$status", "refunded"] }, 1, 0] } },
        reconciled: { $sum: { $cond: [{ $eq: ["$reconciliationRequired", 1] }, 1, 0] } },
      } },
    ]).exec() : Promise.resolve([]),
    includePayments ? Payment.aggregate([
      { $match: verifiedCaptureMatch(now) },
      { $sort: { verifiedAt: 1, _id: 1 } },
      { $group: { _id: "$orderId" } },
      { $count: "count" },
    ]).exec() : Promise.resolve([]),
    includePayments ? Payment.aggregate([
      { $match: verifiedCaptureMatch(now) },
      { $sort: { verifiedAt: 1, _id: 1 } },
      { $group: { _id: "$orderId", amount: { $first: "$amount" } } },
      { $group: { _id: null, revenue: { $sum: "$amount" } } },
    ]).exec() : Promise.resolve([]),
    includePayments ? Payment.aggregate([
      { $match: { ...verifiedCaptureMatch(now), verifiedAt: { $gte: rangeStart, $lte: rangeEnd } } },
      { $sort: { verifiedAt: 1, _id: 1 } },
      { $group: { _id: "$orderId", amount: { $first: "$amount" }, planCode: { $first: "$planCode" }, domain: { $first: "$internship" }, verifiedAt: { $first: "$verifiedAt" } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$verifiedAt", timezone: "Asia/Kolkata" } }, revenue: { $sum: "$amount" }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]).exec() : Promise.resolve([]),
    includePayments ? Payment.aggregate([
      { $match: verifiedCaptureMatch(now) },
      { $sort: { verifiedAt: 1, _id: 1 } },
      { $group: { _id: "$orderId", amount: { $first: "$amount" }, planCode: { $first: "$planCode" }, domain: { $first: "$internship" }, verifiedAt: { $first: "$verifiedAt" } } },
      { $facet: {
        byPlan: [{ $group: { _id: "$planCode", revenue: { $sum: "$amount" }, payments: { $sum: 1 } } }, { $sort: { _id: 1 } }],
        byDomain: [{ $group: { _id: { $ifNull: ["$domain", "Unassigned"] }, revenue: { $sum: "$amount" }, payments: { $sum: 1 } } }, { $sort: { revenue: -1, _id: 1 } }, { $limit: 100 }],
        daily: [{ $match: { verifiedAt: { $gte: rangeStart, $lte: rangeEnd } } }, { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$verifiedAt", timezone: "Asia/Kolkata" } }, revenue: { $sum: "$amount" }, payments: { $sum: 1 } } }, { $sort: { _id: 1 } }],
        weekly: [{ $match: { verifiedAt: { $gte: rangeStart, $lte: rangeEnd } } }, { $group: { _id: { $dateToString: { format: "%G-W%V", date: "$verifiedAt", timezone: "Asia/Kolkata" } }, revenue: { $sum: "$amount" }, payments: { $sum: 1 } } }, { $sort: { _id: 1 } }],
        monthly: [{ $match: { verifiedAt: { $gte: rangeStart, $lte: rangeEnd } } }, { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$verifiedAt", timezone: "Asia/Kolkata" } }, revenue: { $sum: "$amount" }, payments: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      } },
    ]).exec() : Promise.resolve([]),
    certificateCollection.countDocuments({}),
    certificateCollection.countDocuments({ status: "issued" }),
    certificateCollection.countDocuments({ status: "pending" }),
    certificateCollection.countDocuments({ status: "revoked" }),
    certificateCollection.countDocuments({ status: "expired" }),
    codingCollection.countDocuments({}),
    codingCollection.countDocuments({ status: "published" }),
    codingCollection.countDocuments({ status: "draft" }),
    codingCollection.countDocuments({ status: "archived" }),
    codingCollection.aggregate([
      { $group: { _id: "$difficulty", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]).toArray(),
    studentConnection.collection("student_tasks").aggregate([
      { $group: { _id: null, total: { $sum: 1 }, published: { $sum: { $cond: [{ $eq: ["$status", "published"] }, 1, 0] } } } },
    ]).toArray(),
    studentConnection.collection("student_submissions").aggregate([
      { $group: { _id: null, total: { $sum: 1 }, pending: { $sum: { $cond: [{ $in: ["$status", ["submitted", "under-review"]] }, 1, 0] } }, approved: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } }, rejected: { $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] } } } },
    ]).toArray(),
    studentConnection.collection("coding_submissions").aggregate([
      { $group: { _id: null, total: { $sum: 1 }, pendingEvaluation: { $sum: { $cond: [{ $in: ["$evaluationStatus", ["pending", "running"]] }, 1, 0] } }, completedEvaluation: { $sum: { $cond: [{ $eq: ["$evaluationStatus", "completed"] }, 1, 0] } }, manualReviewPending: { $sum: { $cond: [{ $eq: ["$reviewStatus", "pending"] }, 1, 0] } }, approved: { $sum: { $cond: [{ $eq: ["$reviewStatus", "approved"] }, 1, 0] } } } },
    ]).toArray(),
    studentConnection.collection("weekly_assessment_attempts").aggregate([
      { $group: { _id: null, total: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ["$status", "submitted"] }, 1, 0] } }, inProgress: { $sum: { $cond: [{ $eq: ["$status", "in-progress"] }, 1, 0] } }, expired: { $sum: { $cond: [{ $eq: ["$status", "expired"] }, 1, 0] } } } },
    ]).toArray(),
    studentConnection.collection("student_project_submissions").aggregate([
      { $group: { _id: null, total: { $sum: 1 }, pending: { $sum: { $cond: [{ $in: ["$status", ["submitted", "under-review"]] }, 1, 0] } }, approved: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } }, rejected: { $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] } } } },
    ]).toArray(),
    studentCollection.aggregate([
      { $group: { _id: null, students: { $sum: 1 }, presentDays: { $sum: { $ifNull: ["$attendanceDaysPresent", 0] } }, absentDays: { $sum: { $ifNull: ["$attendanceDaysAbsent", 0] } }, active: { $sum: { $cond: [{ $eq: ["$dashboardStatus", "active"] }, 1, 0] } }, completed: { $sum: { $cond: [{ $eq: ["$operationsStatus", "completed"] }, 1, 0] } }, certificateEligible: { $sum: { $cond: [{ $and: [{ $eq: ["$completionApprovalStatus", "approved"] }, { $eq: ["$overallProgressPercentage", 100] }] }, 1, 0] } } } },
    ]).toArray(),
    studentConnection.collection("mentor_conversations").aggregate([
      { $group: { _id: null, conversations: { $sum: 1 }, unresolved: { $sum: { $cond: [{ $eq: ["$resolved", false] }, 1, 0] } }, unread: { $sum: { $ifNull: ["$adminUnread", 0] } } } },
    ]).toArray(),
  ]);

  const studentStatsByCertificate = await studentCollection.aggregate([
    { $match: searchFilter },
    { $group: { _id: "$certificateStatus", count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]).toArray();

  const paymentRevenue = safeAmount(revenueResult[0]?.revenue);
  const revenueBreakdown = (revenueBreakdowns[0] ?? {}) as PlainRecord;
  const taskStats = (taskTotals[0] ?? {}) as PlainRecord;
  const taskSubmissionStats = (taskSubmissionTotals[0] ?? {}) as PlainRecord;
  const codingSubmissionStats = (codingSubmissionTotals[0] ?? {}) as PlainRecord;
  const weeklyStats = (weeklyAssessmentTotals[0] ?? {}) as PlainRecord;
  const projectStats = (projectTotals[0] ?? {}) as PlainRecord;
  const attendanceStats = (attendanceTotals[0] ?? {}) as PlainRecord;
  const mentorStats = (mentorTotals[0] ?? {}) as PlainRecord;
  const codingDifficulty = Object.fromEntries(
    codingByDifficulty.map((item: PlainRecord) => [clean(item._id, 30) || "unknown", safeCount(item.count)]),
  );

  return {
    overview: {
      totalStudents: safeCount(totalStudents),
      newStudentsInRange: safeCount(newStudents),
      activeStudents: safeCount(activeStudents),
      approvedStudents: safeCount(approvedStudents),
      pendingApprovals: safeCount(pendingApprovals),
      completedInternships: safeCount(completedInternships),
      attendance: { presentDays: safeCount(attendanceStats.presentDays), absentDays: safeCount(attendanceStats.absentDays), students: safeCount(attendanceStats.students) },
      internshipProgress: { active: safeCount(attendanceStats.active), completed: safeCount(attendanceStats.completed), certificateEligible: safeCount(attendanceStats.certificateEligible) },
    },
    payments: {
      available: includePayments,
      total: includePayments ? safeCount(paymentStatusRows[0]?.total) : null,
      successful: includePayments ? safeCount((successfulPayments as PlainRecord[] | null)?.[0]?.count) : null,
      pending: includePayments ? safeCount(paymentStatusRows[0]?.pending) : null,
      failed: includePayments ? safeCount(paymentStatusRows[0]?.failed) : null,
      refunded: includePayments ? safeCount(paymentStatusRows[0]?.refunded) : null,
      reconciled: includePayments ? safeCount(paymentStatusRows[0]?.reconciled) : null,
      revenue: includePayments ? paymentRevenue : null,
      currency: "INR",
      revenueInRange: includePayments ? monthlyRevenue.reduce((sum: number, item: PlainRecord) => sum + safeAmount(item.revenue), 0) : null,
      monthlyRevenue: includePayments ? monthlyRevenue.map((item: PlainRecord) => ({ month: clean(item._id, 7), revenue: safeAmount(item.revenue), payments: safeCount(item.count) })) : [],
      revenueByPlan: includePayments && Array.isArray(revenueBreakdown.byPlan) ? revenueBreakdown.byPlan.map((item: PlainRecord) => ({ planCode: clean(item._id, 32), revenue: safeAmount(item.revenue), payments: safeCount(item.payments) })) : [],
      revenueByDomain: includePayments && Array.isArray(revenueBreakdown.byDomain) ? revenueBreakdown.byDomain.map((item: PlainRecord) => ({ domain: clean(item._id, 160) || "Unassigned", revenue: safeAmount(item.revenue), payments: safeCount(item.payments) })) : [],
      dailyRevenue: includePayments && Array.isArray(revenueBreakdown.daily) ? revenueBreakdown.daily.map((item: PlainRecord) => ({ period: clean(item._id, 16), revenue: safeAmount(item.revenue), payments: safeCount(item.payments) })) : [],
      weeklyRevenue: includePayments && Array.isArray(revenueBreakdown.weekly) ? revenueBreakdown.weekly.map((item: PlainRecord) => ({ period: clean(item._id, 16), revenue: safeAmount(item.revenue), payments: safeCount(item.payments) })) : [],
      monthlyRevenueByVerifiedAt: includePayments && Array.isArray(revenueBreakdown.monthly) ? revenueBreakdown.monthly.map((item: PlainRecord) => ({ period: clean(item._id, 16), revenue: safeAmount(item.revenue), payments: safeCount(item.payments) })) : [],
    },
    certificates: {
      total: safeCount(totalCertificates),
      issued: safeCount(issuedCertificates),
      pending: safeCount(pendingCertificates),
      revoked: safeCount(revokedCertificates),
      expired: safeCount(expiredCertificates),
      studentStatusBreakdown: studentStatsByCertificate.map((item: PlainRecord) => ({ status: clean(item._id, 40) || "not-set", count: safeCount(item.count) })),
    },
    coding: {
      totalQuestions: safeCount(codingTotal),
      publishedQuestions: safeCount(codingPublished),
      draftQuestions: safeCount(codingDraft),
      archivedQuestions: safeCount(codingArchived),
      byDifficulty: codingDifficulty,
      submissions: { total: safeCount(codingSubmissionStats.total), pendingEvaluation: safeCount(codingSubmissionStats.pendingEvaluation), completedEvaluation: safeCount(codingSubmissionStats.completedEvaluation), manualReviewPending: safeCount(codingSubmissionStats.manualReviewPending), approved: safeCount(codingSubmissionStats.approved) },
      submissionStatsAvailable: true,
    },
    tasks: {
      available: true,
      totalTasks: safeCount(taskStats.total),
      publishedTasks: safeCount(taskStats.published),
      pendingReviews: safeCount(taskSubmissionStats.pending),
      approvedSubmissions: safeCount(taskSubmissionStats.approved),
      rejectedSubmissions: safeCount(taskSubmissionStats.rejected),
      totalSubmissions: safeCount(taskSubmissionStats.total),
    },
    weeklyAssessments: { totalAttempts: safeCount(weeklyStats.total), completed: safeCount(weeklyStats.completed), inProgress: safeCount(weeklyStats.inProgress), expired: safeCount(weeklyStats.expired) },
    projects: { submissions: safeCount(projectStats.total), pendingReviews: safeCount(projectStats.pending), approved: safeCount(projectStats.approved), rejected: safeCount(projectStats.rejected) },
    mentorConnect: { conversations: safeCount(mentorStats.conversations), unresolved: safeCount(mentorStats.unresolved), unreadMessages: safeCount(mentorStats.unread) },
    charts: {
      studentRegistrations: studentTrend.map((item: PlainRecord) => ({ date: clean(item._id, 10), count: safeCount(item.count) })),
      trackDistribution: studentsByTrack.map((item: PlainRecord) => ({ track: clean(item._id, 120) || "Unassigned", count: safeCount(item.count) })),
    },
    range: { days: Math.ceil((rangeEnd.getTime() - rangeStart.getTime()) / (24 * 60 * 60 * 1000)), from: rangeStart.toISOString(), to: rangeEnd.toISOString(), timeZone: "Asia/Kolkata" },
    generatedAt: now.toISOString(),
    sources: {
      students: "student_operations",
      payments: "main_careers",
      certificates: "student_operations",
      codingQuestions: "student_operations.codingquestions",
      tasks: "student_operations.student_tasks_and_student_submissions",
      codingSubmissions: "student_operations.coding_submissions",
    },
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestId = requestIdFor(request);

  try {
    const admin = await authenticate(request);
    const params = request.nextUrl.searchParams;
    const rangeDays = parseRange(params.get("range"));
    const customRange = parseCustomRange(params.get("from"), params.get("to"), new Date());
    const search = clean(params.get("search"), MAX_SEARCH_LENGTH);
    const report = await loadReport(rangeDays, search, admin.permissions.payments === true, customRange);

    return json(requestId, {
      success: true,
      message: "Student Operations reports loaded successfully.",
      data: report,
      viewer: { role: admin.role, financialReports: admin.permissions.payments === true },
      requestId,
    });
  } catch (error) {
    if (isStudentAdminAuthError(error)) {
      return secure(createStudentAdminAuthErrorResponse(error, requestId), requestId);
    }
    if (error instanceof ReportError) {
      return fail(requestId, error.status, error.code, error.message);
    }

    console.error("[STUDENT_ADMIN_REPORTS_GET]", {
      requestId,
      name: error instanceof Error ? error.name : "UnknownError",
    });

    return fail(requestId, 500, "REPORTS_LOAD_FAILED", "Unable to load Student Operations reports.");
  }
}

export async function OPTIONS(): Promise<NextResponse> {
  const response = new NextResponse(null, {
    status: 204,
    headers: { Allow: "GET, OPTIONS" },
  });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  return response;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return fail(requestIdFor(request), 405, "METHOD_NOT_ALLOWED", "Reports are read-only.");
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  return fail(requestIdFor(request), 405, "METHOD_NOT_ALLOWED", "Reports are read-only.");
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  return fail(requestIdFor(request), 405, "METHOD_NOT_ALLOWED", "Reports are read-only.");
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  return fail(requestIdFor(request), 405, "METHOD_NOT_ALLOWED", "Reports are read-only.");
}
