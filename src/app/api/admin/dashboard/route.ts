import "server-only";

import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import type { Db, Document } from "mongodb";
import AdminModel from "@/models/Admin";
import connectDB from "@/lib/db";
import { ADMIN_AUTH_COOKIE_NAME, AUTH_COOKIE_NAME, getVerifiedAdminFromToken } from "@/lib/auth";
import { STUDENT_INTERNSHIP_PLANS } from "@/models/Student";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const API_VERSION = "15.0.0";
const REFRESH_INTERVAL_MS = 30_000;
const QUERY_TIMEOUT_MS = 8_000;
const RECENT_ACTIVITY_MS = 5 * 60 * 1000;
const EXPIRY_WARNING_MS = 3 * 24 * 60 * 60 * 1000;
const ALLOWED_ADMIN_ROLES = new Set(["super_admin", "admin", "hr"]);

const PAYMENT_PENDING_STATUSES = ["pending", "created", "Pending", "PENDING"];
const PAYMENT_FAILED_STATUSES = ["failed", "cancelled", "canceled", "Failed", "FAILED"];

type AdminDto = {
  id: string;
  adminId: string;
  fullName: string;
  email: string;
  role: string;
  designation: string;
  department: string;
  capabilities: { manageStudentAdmins: boolean; reports: boolean; financialReports: boolean };
};

type DatabaseUsage = {
  connected: boolean;
  databaseName: string;
  dataSizeBytes: number;
  storageSizeBytes: number;
  indexSizeBytes: number;
  totalSizeBytes: number;
  collections: number;
  objects: number;
  refreshedAt: string;
  metricsAvailable: boolean;
};

type DashboardStats = {
  students: number;
  applications: number;
  assessments: number;
  internships: number;
  pendingApplications: number;
  assessmentPending: number;
  payments: number;
  paymentPending: number;
  paymentPaid: number;
  paymentFailed: number;
  paymentApprovalPending: number;
  activeStudents: number;
  expiredStudents: number;
  recentlyActiveStudents: number;
  expiringWithin3Days: number;
  certificates: number;
  revenue: number;
  activeInternships: number;
  approvedApplications: number;
  rejectedApplications: number;
  passedAssessments: number;
  failedAssessments: number;
};

type PaymentStats = {
  total: number;
  pending: number;
  paid: number;
  failed: number;
  approvalPending: number;
  revenue: number;
};

const EMPTY_STATS: DashboardStats = {
  students: 0,
  applications: 0,
  assessments: 0,
  internships: 0,
  pendingApplications: 0,
  assessmentPending: 0,
  payments: 0,
  paymentPending: 0,
  paymentPaid: 0,
  paymentFailed: 0,
  paymentApprovalPending: 0,
  activeStudents: 0,
  expiredStudents: 0,
  recentlyActiveStudents: 0,
  expiringWithin3Days: 0,
  certificates: 0,
  revenue: 0,
  activeInternships: 0,
  approvedApplications: 0,
  rejectedApplications: 0,
  passedAssessments: 0,
  failedAssessments: 0,
};

function jsonResponse(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, no-cache, must-revalidate, proxy-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      Vary: "Cookie, Authorization",
      Allow: "GET, HEAD, OPTIONS",
    },
  });
}

function fail(message: string, status: number, code: string): NextResponse {
  return jsonResponse({ success: false, message, code }, status);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.replace(/\u0000/g, "").trim() : "";
}

function numberOf(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function normalize(value: unknown): string {
  return textOf(value).toLowerCase().replace(/[\s-]+/g, "_");
}

function isDatabaseUnavailable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: string; code?: number | string; message?: string };
  const name = textOf(candidate.name).toLowerCase();
  const message = textOf(candidate.message).toLowerCase();
  const code = String(candidate.code ?? "").toUpperCase();
  return (
    name.includes("mongo") ||
    name.includes("mongoose") ||
    ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "ESERVFAIL"].includes(code) ||
    message.includes("mongo") ||
    message.includes("server selection") ||
    message.includes("connection") ||
    message.includes("timed out") ||
    message.includes("not authorized") ||
    message.includes("unauthorized") ||
    message.includes("command not found") ||
    message.includes("not supported")
  );
}

async function authenticateAdmin(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return null;
  const authorization = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1] ?? "";
  const token = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value?.trim() ||
    request.cookies.get(AUTH_COOKIE_NAME)?.value?.trim() || bearer;
  if (!token || token.length > 8192) return null;
  return getVerifiedAdminFromToken(token);
}

async function loadAdmin(userId: string, expectedRole: string): Promise<AdminDto | null> {
  if (!mongoose.isValidObjectId(userId)) return null;
  const admin = await AdminModel.findById(userId)
    .select("_id adminId fullName email role designation department isActive isEmailVerified permissions security")
    .maxTimeMS(QUERY_TIMEOUT_MS).lean().exec();
  if (!admin || admin.isActive !== true || admin.isEmailVerified !== true || admin.role !== expectedRole) return null;
  if (!ALLOWED_ADMIN_ROLES.has(normalize(admin.role))) return null;
  if (admin.role !== "Super Admin" && admin.permissions?.dashboard !== true) return null;
  const lockUntil = admin.security?.lockedUntil;
  if (admin.security?.accountLocked === true || (lockUntil && (!Number.isFinite(new Date(lockUntil).getTime()) || new Date(lockUntil).getTime() > Date.now()))) return null;
  return {
    id: String(admin._id),
    adminId: textOf(admin.adminId),
    fullName: textOf(admin.fullName) || "CyberNet Admin",
    email: textOf(admin.email).toLowerCase(),
    role: admin.role,
    designation: textOf(admin.designation),
    department: textOf(admin.department),
    capabilities: {
      manageStudentAdmins: admin.role === "Super Admin",
      reports: admin.role === "Super Admin" || admin.permissions?.reports === true,
      financialReports: admin.role === "Super Admin" || admin.permissions?.payments === true,
    },
  };
}

function getDatabase(): Db {
  const db = mongoose.connection.db;
  if (!db || mongoose.connection.readyState !== 1) {
    throw new Error("MongoDB connection is not ready.");
  }
  return db;
}

function queryOptions() {
  return { maxTimeMS: QUERY_TIMEOUT_MS };
}

async function getApplicationStats(db: Db) {
  const applications = db.collection<Document>("applications");
  const [total, pending, review, approved, rejected] = await Promise.all([
    applications.countDocuments({}, queryOptions()),
    applications.countDocuments({ status: { $in: ["pending", "Pending", "PENDING"] } }, queryOptions()),
    applications.countDocuments({ status: { $in: ["under_review", "under-review", "Under Review", "review"] } }, queryOptions()),
    applications.countDocuments({ status: { $in: ["approved", "Approved", "APPROVED"] } }, queryOptions()),
    applications.countDocuments({ status: { $in: ["rejected", "Rejected", "REJECTED"] } }, queryOptions()),
  ]);
  return { total, pending: pending + review, approved, rejected };
}

async function getAssessmentStats(db: Db) {
  const students = db.collection<Document>("students");
  const [total, pending, active, passed, failed] = await Promise.all([
    db.collection<Document>("assessmentattempts").countDocuments({}, queryOptions()),
    students.countDocuments({ assessmentStatus: { $in: ["not-started", "not_started", "scheduled", "submitted", "evaluated"] } }, queryOptions()),
    students.countDocuments({ assessmentStatus: { $in: ["in-progress", "in_progress", "active"] } }, queryOptions()),
    students.countDocuments({ assessmentStatus: { $in: ["passed", "Pass", "PASSED"] } }, queryOptions()),
    students.countDocuments({ assessmentStatus: { $in: ["failed", "Fail", "FAILED"] } }, queryOptions()),
  ]);
  return { total, pending, active, passed, failed };
}

async function getInternshipStats(db: Db) {
  const internships = db.collection<Document>("internships");
  const [total, active] = await Promise.all([
    internships.countDocuments({}, queryOptions()),
    internships.countDocuments({ status: { $in: ["active", "Active", "published", "Published"] } }, queryOptions()),
  ]);
  return { total, active };
}

async function getStudentStats(db: Db, now: Date) {
  const students = db.collection<Document>("students");
  const recentSince = new Date(now.getTime() - RECENT_ACTIVITY_MS);
  const expiryEnd = new Date(now.getTime() + EXPIRY_WARNING_MS);
  const [total, active, expired, recentlyActive, expiring] = await Promise.all([
    students.countDocuments({}, queryOptions()),
    students.countDocuments({
      dashboardStatus: { $in: ["active", "Active"] },
      isActive: { $ne: false },
      dashboardLoginEnabled: true,
      internshipEndsAt: { $gt: now },
      studentOpsApprovalStatus: "approved",
      paymentStatus: "paid",
      dashboardAccountLocked: { $ne: true },
      dashboardCredentialsExpiresAt: { $gt: now },
      $or: [
        { flowVersion: 2 },
        { journeyExpired: { $ne: true }, $or: [{ journeyExpiresAt: null }, { journeyExpiresAt: { $gt: now } }] },
      ],
    }, queryOptions()),
    students.countDocuments({
      $or: [
        { flowVersion: { $ne: 2 }, journeyExpired: true },
        { flowVersion: { $ne: 2 }, journeyExpiresAt: { $type: "date", $lte: now } },
        { internshipEndsAt: { $type: "date", $lte: now }, internshipStatus: { $in: ["active", "expired"] } },
      ],
    }, queryOptions()),
    students.countDocuments({
      isActive: { $ne: false },
      $or: [
        { loginEnabled: true, lastLoginAt: { $gte: recentSince, $lte: now }, $or: [{ flowVersion: { $ne: 2 } }, { credentialsExpiresAt: { $gt: now } }] },
        { dashboardLoginEnabled: true, dashboardLastLoginAt: { $gte: recentSince, $lte: now } },
      ],
    }, queryOptions()),
    students.countDocuments({
      $or: [
        { flowVersion: { $ne: 2 }, journeyExpired: { $ne: true }, journeyExpiresAt: { $gt: now, $lte: expiryEnd } },
        { internshipEndsAt: { $gt: now, $lte: expiryEnd }, internshipStatus: "active" },
      ],
    }, queryOptions()),
  ]);
  return { total, active, expired, recentlyActive, expiring };
}

async function getApplicantCredentialStats(db: Db, now: Date) {
  const students = db.collection<Document>("students");
  const base = { flowVersion: 2, applicationStatus: "approved", adminApprovalStatus: "approved", applicantId: { $type: "string", $ne: "" } };
  const [issued, active, expired] = await Promise.all([
    students.countDocuments(base, queryOptions()),
    students.countDocuments({ ...base, loginEnabled: true, isActive: { $ne: false }, accountLocked: { $ne: true }, initialCredentialsRevokedAt: null, journeyExpired: { $ne: true }, credentialsExpiresAt: { $type: "date", $gt: now } }, queryOptions()),
    students.countDocuments({ ...base, credentialsExpiresAt: { $type: "date", $lte: now } }, queryOptions()),
  ]);
  return { issued, active, expired, validityHours: 72 };
}

async function getPaymentStats(db: Db): Promise<PaymentStats> {
  const rows = await db.collection<Document>("payments").aggregate<PaymentStats>([
    { $match: { archivedAt: null } },
    { $set: { verified: { $and: [
      { $eq: ["$status", "success"] },
      { $eq: ["$currency", "INR"] },
      { $eq: ["$gatewayPaymentStatus", "captured"] },
      { $eq: ["$gatewayOrderStatus", "paid"] },
      { $eq: [{ $type: "$verifiedAt" }, "date"] },
      { $lte: ["$verifiedAt", "$$NOW"] },
      { $eq: [{ $type: "$paymentId" }, "string"] },
      { $ne: [{ $ifNull: ["$paymentId", ""] }, ""] },
      { $eq: [{ $type: "$orderId" }, "string"] },
      { $ne: [{ $ifNull: ["$orderId", ""] }, ""] },
      { $ne: ["$reconciliationRequired", true] },
      { $eq: [{ $ifNull: ["$checkoutClosure", ""] }, ""] },
      { $eq: [{ $ifNull: ["$checkoutClosedAt", null] }, null] },
      { $eq: [{ $ifNull: ["$totalRefundedAmountInPaise", 0] }, 0] },
      { $eq: [{ $ifNull: ["$totalRefundedAmount", 0] }, 0] },
      { $in: ["$verificationSource", ["razorpay_checkout", "razorpay_webhook", "admin_reconciliation"]] },
      { $or: Object.values(STUDENT_INTERNSHIP_PLANS).map(plan => ({ $and: [
        { $eq: ["$planCode", plan.code] }, { $eq: ["$amount", plan.amount] },
        { $eq: ["$planDurationDays", plan.days] },
      ] })) },
    ] } } },
    { $sort: { verifiedAt: 1, _id: 1 } },
    { $group: {
      _id: "$orderId",
      status: { $first: "$status" },
      checkoutClosure: { $first: "$checkoutClosure" },
      verified: { $max: { $cond: ["$verified", 1, 0] } },
      reconciliationRequired: { $max: { $cond: [{ $eq: ["$reconciliationRequired", true] }, 1, 0] } },
      amount: { $first: "$amount" },
    } },
    { $group: {
      _id: null,
      total: { $sum: 1 },
      pending: { $sum: { $cond: [{ $and: [{ $in: ["$status", PAYMENT_PENDING_STATUSES] }, { $eq: [{ $ifNull: ["$checkoutClosure", ""] }, ""] }] }, 1, 0] } },
      paid: { $sum: { $cond: [{ $eq: ["$verified", 1] }, 1, 0] } },
      failed: { $sum: { $cond: [{ $and: [{ $eq: ["$verified", 0] }, { $in: ["$status", [...PAYMENT_FAILED_STATUSES, "expired"]] }] }, 1, 0] } },
      approvalPending: { $sum: { $cond: [{ $eq: ["$reconciliationRequired", 1] }, 1, 0] } },
      revenue: { $sum: { $cond: [{ $eq: ["$verified", 1] }, "$amount", 0] } },
    } },
  ], queryOptions()).toArray();
  const row = rows[0];
  return { total: row?.total ?? 0, pending: row?.pending ?? 0, paid: row?.paid ?? 0, failed: row?.failed ?? 0, approvalPending: row?.approvalPending ?? 0, revenue: row?.revenue ?? 0 };
}

async function getCertificateCount(db: Db): Promise<number> {
  const certificates = db.collection<Document>("certificates");
  const count = await certificates.countDocuments({}, queryOptions());
  if (count > 0) return count;
  return db.collection<Document>("students").countDocuments({
    certificateStatus: { $in: ["generated", "verified", "issued", "Generated", "Verified"] },
  }, queryOptions());
}

async function getPlanFlow(db: Db, now: Date) {
  const plans = Object.values(STUDENT_INTERNSHIP_PLANS);
  const selected = { $in: ["$plan", plans.map((plan) => plan.code)] };
  const paid = { $eq: ["$paymentStatus", "paid"] };
  const active = { $and: [
    { $eq: ["$dashboardStatus", "active"] },
    { $eq: ["$dashboardLoginEnabled", true] },
    { $eq: ["$internshipStatus", "active"] },
    { $eq: ["$studentOpsStatus", "active"] },
    { $eq: ["$studentOpsApprovalStatus", "approved"] },
    { $gt: ["$internshipEndsAt", now] },
    { $gt: ["$dashboardCredentialsExpiresAt", now] },
    { $ne: ["$isActive", false] },
    { $ne: ["$dashboardAccountLocked", true] },
    { $eq: [{ $type: "$internshipEndsAt" }, "date"] },
    { $eq: [{ $type: "$dashboardCredentialsExpiresAt" }, "date"] },
    { $or: [{ $eq: ["$flowVersion", 2] }, { $and: [{ $ne: ["$journeyExpired", true] }, { $or: [{ $in: [{ $type: "$journeyExpiresAt" }, ["missing", "null"]] }, { $and: [{ $eq: [{ $type: "$journeyExpiresAt" }, "date"] }, { $gt: ["$journeyExpiresAt", now] }] }] }] }] },
  ] };
  const count = (condition: Document) => ({ $sum: { $cond: [condition, 1, 0] } });
  const rows = await db.collection<Document>("students").aggregate<{
    _id: string | null;
    students: number;
    selected: number;
    selectionOpen: number;
    selectionExpired: number;
    paymentPending: number;
    paid: number;
    verifiedPaid: number;
    operationsPending: number;
    dashboardActive: number;
    completed: number;
    retryAvailable: number;
    checkoutCancelled: number;
    checkoutExpired: number;
    reconciliationRequired: number;
  }>([
    { $set: { plan: { $switch: {
      branches: plans.map((plan) => ({
        case: { $or: [
          { $eq: ["$internshipPlanCode", plan.code] },
          { $and: [
            { $in: [{ $ifNull: ["$internshipPlanCode", ""] }, [""]] },
            { $in: ["$internshipPlan", [plan.legacyName, plan.name]] },
          ] },
        ] },
        then: plan.code,
      })),
      default: null,
    } } } },
    { $lookup: {
      from: "payments", localField: "razorpayOrderId", foreignField: "orderId",
      let: { sid: "$studentId", aid: "$applicationId", iid: "$internshipId", pid: "$razorpayPaymentId", plan: "$plan", amount: "$paymentAmount" },
      pipeline: [{ $match: { status: "success", archivedAt: null, currency: "INR", gatewayPaymentStatus: "captured", gatewayOrderStatus: "paid", reconciliationRequired: { $ne: true }, checkoutClosure: { $in: [null, ""] }, checkoutClosedAt: null, totalRefundedAmountInPaise: { $in: [null, 0] }, totalRefundedAmount: { $in: [null, 0] }, verificationSource: { $in: ["razorpay_checkout", "razorpay_webhook", "admin_reconciliation"] }, verifiedAt: { $type: "date", $lte: now }, $expr: { $and: [
        { $eq: ["$studentId", "$$sid"] }, { $eq: ["$applicationId", "$$aid"] }, { $eq: ["$internshipId", "$$iid"] }, { $eq: ["$paymentId", "$$pid"] }, { $eq: ["$planCode", "$$plan"] }, { $eq: ["$amount", "$$amount"] },
        { $or: plans.map(plan => ({ $and: [{ $eq: ["$planCode", plan.code] }, { $eq: ["$amount", plan.amount] }, { $eq: ["$planDurationDays", plan.days] }] })) },
      ] } } }, { $project: { _id: 1 } }, { $limit: 2 }], as: "verifiedLedger",
    } },
    { $set: { verifiedPaid: { $and: [
      paid,
      { $eq: [{ $size: "$verifiedLedger" }, 1] },
      { $ne: ["$paymentReconciliationRequired", true] },
      { $eq: [{ $ifNull: ["$paymentRefundedAt", null] }, null] },
      { $eq: ["$paymentCurrency", "INR"] },
      { $or: plans.map((plan) => ({ $and: [
        { $eq: ["$plan", plan.code] },
        { $eq: ["$paymentAmount", plan.amount] },
        { $eq: ["$internshipDurationMonths", plan.months] },
        { $eq: ["$internshipDurationDays", plan.days] },
      ] })) },
      { $ne: [{ $ifNull: ["$razorpayOrderId", ""] }, ""] },
      { $ne: [{ $ifNull: ["$razorpayPaymentId", ""] }, ""] },
      { $eq: [{ $type: "$paymentCompletedAt" }, "date"] },
      { $eq: [{ $type: "$paymentVerifiedAt" }, "date"] },
      { $gte: ["$paymentVerifiedAt", "$paymentCompletedAt"] },
      { $lte: ["$paymentVerifiedAt", now] },
      { $in: ["$paymentVerificationSource", ["razorpay_checkout", "razorpay_webhook", "admin_reconciliation"]] },
    ] } } },
    { $group: {
      _id: "$plan",
      students: { $sum: 1 },
      selected: count(selected),
      selectionOpen: count({ $and: [
        { $eq: ["$applicationStatus", "approved"] },
        { $eq: ["$adminApprovalStatus", "approved"] },
        { $eq: ["$assessmentStatus", "passed"] },
        { $eq: ["$resultStatus", "passed"] },
        { $eq: ["$internshipApplicationAllowed", true] },
        { $ne: ["$internshipSelectionWindowExpired", true] },
        { $ne: ["$journeyExpired", true] },
        { $not: [{ $in: ["$paymentStatus", ["paid", "refunded"]] }] },
        { $eq: [{ $type: "$internshipSelectionWindowStartedAt" }, "date"] },
        { $lte: ["$internshipSelectionWindowStartedAt", now] },
        { $gt: ["$internshipSelectionDeadlineAt", now] },
        { $or: [{ $ne: ["$flowVersion", 2] }, { $and: [{ $eq: [{ $type: "$credentialsExpiresAt" }, "date"] }, { $gt: ["$credentialsExpiresAt", now] }] }] },
        { $eq: ["$internshipSelectionWindowStartedAt", "$resultDeclaredAt"] },
        { $eq: ["$internshipSelectionDeadlineAt", { $add: [{ $convert: { input: "$resultDeclaredAt", to: "date", onError: null, onNull: null } }, 259200000] }] },
        { $ne: ["$paymentReconciliationRequired", true] },
        { $eq: ["$loginEnabled", true] },
        { $eq: [{ $ifNull: ["$initialCredentialsRevokedAt", null] }, null] },
        { $ne: ["$isActive", false] },
      ] }),
      selectionExpired: count({ $and: [
        { $eq: ["$resultStatus", "passed"] },
        { $not: [{ $in: ["$paymentStatus", ["paid", "refunded"]] }] },
        { $or: [
          { $eq: ["$internshipSelectionWindowExpired", true] },
          { $and: [ { $eq: [{ $type: "$internshipSelectionDeadlineAt" }, "date"] }, { $lte: ["$internshipSelectionDeadlineAt", now] } ] },
        ] },
      ] }),
      paymentPending: count({ $and: [selected, { $eq: ["$paymentStatus", "pending"] }, { $in: ["$checkoutLifecycleStatus", ["created", "pending"]] }, { $gt: ["$razorpayCheckoutExpiresAt", now] }, { $gt: ["$internshipSelectionDeadlineAt", now] }] }),
      retryAvailable: count({ $and: [
        { $eq: ["$applicationStatus", "approved"] }, { $eq: ["$adminApprovalStatus", "approved"] },
        { $eq: ["$assessmentStatus", "passed"] }, { $eq: ["$resultStatus", "passed"] },
        { $eq: ["$internshipApplicationAllowed", true] }, { $eq: ["$loginEnabled", true] },
        { $ne: ["$isActive", false] }, { $ne: ["$journeyExpired", true] },
        { $ne: ["$internshipSelectionWindowExpired", true] }, { $ne: ["$paymentReconciliationRequired", true] },
        { $eq: [{ $ifNull: ["$initialCredentialsRevokedAt", null] }, null] },
        { $gt: ["$internshipSelectionDeadlineAt", now] },
        { $or: [{ $ne: ["$flowVersion", 2] }, { $and: [{ $eq: [{ $type: "$credentialsExpiresAt" }, "date"] }, { $gt: ["$credentialsExpiresAt", now] }] }] },
        { $eq: ["$internshipSelectionWindowStartedAt", "$resultDeclaredAt"] },
        { $eq: ["$internshipSelectionDeadlineAt", { $add: [{ $convert: { input: "$resultDeclaredAt", to: "date", onError: null, onNull: null } }, 259200000] }] },
        { $in: ["$paymentStatus", ["unpaid", "failed", "expired", "pending"]] },
        { $eq: [{ $ifNull: ["$razorpayOrderId", ""] }, ""] },
        { $eq: [{ $ifNull: ["$paymentAttemptGroupId", ""] }, ""] },
        { $eq: [{ $ifNull: ["$razorpayPaymentId", ""] }, ""] },
        { $in: [{ $ifNull: ["$checkoutLifecycleStatus", "none"] }, ["none", "cancelled", "expired", "failed", "superseded"]] },
      ] }),
      checkoutCancelled: count({ $in: ["$checkoutLifecycleStatus", ["cancelled", "superseded"]] }),
      checkoutExpired: count({ $or: [{ $eq: ["$checkoutLifecycleStatus", "expired"] }, { $and: [{ $in: ["$checkoutLifecycleStatus", ["created", "pending"]] }, { $eq: [{ $type: "$razorpayCheckoutExpiresAt" }, "date"] }, { $lte: ["$razorpayCheckoutExpiresAt", now] }] }] }),
      reconciliationRequired: count({ $or: [{ $eq: ["$paymentReconciliationRequired", true] }, { $eq: ["$checkoutLifecycleStatus", "reconciliation-required"] }] }),
      paid: count(paid),
      verifiedPaid: count({ $eq: ["$verifiedPaid", true] }),
      operationsPending: count({ $and: [
        { $eq: ["$verifiedPaid", true] },
        { $eq: ["$studentOpsApprovalStatus", "pending"] },
        { $eq: ["$studentOpsStatus", "pending-review"] },
      ] }),
      dashboardActive: count({ $and: [active, { $eq: ["$verifiedPaid", true] }] }),
      completed: count({ $eq: ["$internshipStatus", "completed"] }),
    } },
  ], queryOptions()).toArray();
  const totals = {
    students: 0, selected: 0, selectionOpen: 0, selectionExpired: 0,
    paymentPending: 0, paid: 0, verifiedPaid: 0, operationsPending: 0,
    dashboardActive: 0, completed: 0, retryAvailable: 0, checkoutCancelled: 0, checkoutExpired: 0, reconciliationRequired: 0,
  };
  for (const row of rows) {
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += row[key];
  }
  return {
    currency: "INR",
    ...totals,
    unselected: totals.students - totals.selected,
    paidWithoutVerifiedPlan: totals.paid - totals.verifiedPaid,
    plans: plans.map((plan) => {
      const row = rows.find((item) => item._id === plan.code);
      return {
        code: plan.code, name: plan.name, durationMonths: plan.months,
        durationDays: plan.days, amount: plan.amount, amountInPaise: plan.amountInPaise,
        selected: row?.selected ?? 0, paymentPending: row?.paymentPending ?? 0,
        paid: row?.paid ?? 0, verifiedPaid: row?.verifiedPaid ?? 0,
        operationsPending: row?.operationsPending ?? 0,
        dashboardActive: row?.dashboardActive ?? 0, completed: row?.completed ?? 0, retryAvailable: row?.retryAvailable ?? 0, checkoutCancelled: row?.checkoutCancelled ?? 0, checkoutExpired: row?.checkoutExpired ?? 0, reconciliationRequired: row?.reconciliationRequired ?? 0,
      };
    }),
  };
}

async function getDatabaseUsage(): Promise<DatabaseUsage> {
  const refreshedAt = new Date().toISOString();
  const db = mongoose.connection.db;

  if (!db || mongoose.connection.readyState !== 1) {
    return {
      connected: false,
      metricsAvailable: false,
      databaseName: "",
      dataSizeBytes: 0,
      storageSizeBytes: 0,
      indexSizeBytes: 0,
      totalSizeBytes: 0,
      collections: 0,
      objects: 0,
      refreshedAt,
    };
  }

  try {
    const stats = await db.command({ dbStats: 1, scale: 1, maxTimeMS: QUERY_TIMEOUT_MS });
    const dataSizeBytes = numberOf(stats.dataSize);
    const indexSizeBytes = numberOf(stats.indexSize);
    return {
      connected: true,
      metricsAvailable: true,
      databaseName: db.databaseName,
      dataSizeBytes,
      storageSizeBytes: numberOf(stats.storageSize),
      indexSizeBytes,
      totalSizeBytes: dataSizeBytes + indexSizeBytes,
      collections: numberOf(stats.collections),
      objects: numberOf(stats.objects),
      refreshedAt,
    };
  } catch (error) {
    console.warn("[ADMIN DASHBOARD] Database usage metrics unavailable.", error instanceof Error ? error.name : "UnknownError");
    return {
      connected: true,
      metricsAvailable: false,
      databaseName: db.databaseName,
      dataSizeBytes: 0,
      storageSizeBytes: 0,
      indexSizeBytes: 0,
      totalSizeBytes: 0,
      collections: 0,
      objects: 0,
      refreshedAt,
    };
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const payload = await authenticateAdmin(request);
    if (!payload) return fail("Admin authentication required.", 401, "UNAUTHORIZED");
    if (payload.sessionType !== "admin" || payload.permissions?.dashboard !== true || !ALLOWED_ADMIN_ROLES.has(normalize(payload.adminRole))) return fail("Main Admin dashboard permission required.", 403, "ADMIN_FORBIDDEN");

    await connectDB();

    const admin = await loadAdmin(payload.id, payload.adminRole);
    if (!admin) return fail("Admin account is unavailable, inactive, or not authorized for Main Admin analytics.", 403, "ADMIN_FORBIDDEN");
    const view = request.nextUrl.searchParams.get("view");
    if (view !== null && view !== "reports") return fail("Unsupported dashboard view.", 400, "INVALID_VIEW");
    if (view === "reports" && !admin.capabilities.reports) return fail("Reports permission is required for analytics.", 403, "REPORTS_FORBIDDEN");

    const db = getDatabase();
    const now = new Date();

    const [applications, assessments, internships, payments, students, certificates, database, planFlow, applicantCredentials] = await Promise.all([
      getApplicationStats(db),
      getAssessmentStats(db),
      getInternshipStats(db),
      admin.capabilities.financialReports
        ? getPaymentStats(db)
        : Promise.resolve({ total: 0, pending: 0, paid: 0, failed: 0, approvalPending: 0, revenue: 0 }),
      getStudentStats(db, now),
      getCertificateCount(db),
      admin.role === "Super Admin" ? getDatabaseUsage() : Promise.resolve({ connected: true, metricsAvailable: false, databaseName: "", dataSizeBytes: 0, storageSizeBytes: 0, indexSizeBytes: 0, totalSizeBytes: 0, collections: 0, objects: 0, refreshedAt: now.toISOString() }),
      getPlanFlow(db, now),
      getApplicantCredentialStats(db, now),
    ]);
    const visiblePayments = admin.capabilities.financialReports ? payments : { total: 0, pending: 0, paid: 0, failed: 0, approvalPending: 0, revenue: 0 };
    const visiblePlanFlow = admin.capabilities.financialReports ? planFlow : {
      ...planFlow,
      paymentPending: 0,
      paid: 0,
      verifiedPaid: 0,
      paidWithoutVerifiedPlan: 0,
      plans: planFlow.plans.map(plan => ({ ...plan, paymentPending: 0, paid: 0, verifiedPaid: 0 })),
    };

    const stats: DashboardStats = {
      ...EMPTY_STATS,
      students: students.total,
      applications: applications.total,
      assessments: assessments.total,
      internships: internships.total,
      pendingApplications: applications.pending,
      assessmentPending: assessments.pending + assessments.active,
      payments: visiblePayments.total,
      paymentPending: visiblePayments.pending,
      paymentPaid: visiblePayments.paid,
      paymentFailed: visiblePayments.failed,
      paymentApprovalPending: visiblePayments.approvalPending,
      activeStudents: students.active,
      expiredStudents: students.expired,
      recentlyActiveStudents: students.recentlyActive,
      expiringWithin3Days: students.expiring,
      certificates,
      revenue: visiblePayments.revenue,
      activeInternships: internships.active,
      approvedApplications: applications.approved,
      rejectedApplications: applications.rejected,
      passedAssessments: assessments.passed,
      failedAssessments: assessments.failed,
    };

    const currentAdmin = await loadAdmin(payload.id, payload.adminRole);
    if (!currentAdmin) return fail("Main Admin authorization changed.", 403, "ADMIN_FORBIDDEN");
    if (view === "reports" && !currentAdmin.capabilities.reports) return fail("Reports permission is required for analytics.", 403, "REPORTS_FORBIDDEN");
    const finalStats = currentAdmin.capabilities.financialReports ? stats : {
      ...stats,
      payments: 0,
      paymentPending: 0,
      paymentPaid: 0,
      paymentFailed: 0,
      paymentApprovalPending: 0,
      revenue: 0,
    };
    const finalPlanFlow = currentAdmin.capabilities.financialReports ? visiblePlanFlow : {
      ...visiblePlanFlow,
      paymentPending: 0,
      paid: 0,
      verifiedPaid: 0,
      paidWithoutVerifiedPlan: 0,
      plans: visiblePlanFlow.plans.map(plan => ({ ...plan, paymentPending: 0, paid: 0, verifiedPaid: 0 })),
    };
    return jsonResponse({
      success: true,
      message: "Main Admin dashboard analytics loaded successfully.",
      admin: currentAdmin,
      capabilities: currentAdmin.capabilities,
      applicantCredentials,
      workflow: { loginUrl: "/login", applicantValidityHours: 72, separateInternCredentials: true, paidAdmissionIndependentOfApplicantExpiry: true, admissionAuthority: "student-admin" },
      stats: finalStats,
      planFlow: finalPlanFlow,
      database,
      meta: {
        generatedAt: now.toISOString(),
        authenticated: true,
        paymentMetricsBasis: "stored-ledger-evidence",
        retryMetricsBasis: "student-snapshot",
        role: admin.role,
        version: API_VERSION,
        refreshIntervalMs: REFRESH_INTERVAL_MS,
        dataSources: ["main_database.students", "main_database.applications", "main_database.assessmentattempts", "main_database.internships", "main_database.payments", "main_database.certificates"],
      },
    });
  } catch (error) {
    console.error("[GET /api/admin/dashboard]", error instanceof Error ? error.name : "UnknownError");
    if (isDatabaseUnavailable(error)) {
      return fail("Dashboard database is temporarily unavailable. Please try again shortly.", 503, "DATABASE_UNAVAILABLE");
    }
    return fail("Unable to load the Main Admin dashboard right now.", 500, "INTERNAL_SERVER_ERROR");
  }
}

function methodNotAllowed(method: string): NextResponse {
  return jsonResponse({ success: false, message: `${method} method is not allowed.`, code: "METHOD_NOT_ALLOWED" }, 405);
}

export async function HEAD(request: NextRequest): Promise<NextResponse> {
  try {
    const payload = await authenticateAdmin(request);
    if (!payload) return new NextResponse(null, { status: 401, headers: jsonResponse(null).headers });
    if (payload.sessionType !== "admin" || payload.permissions?.dashboard !== true || !ALLOWED_ADMIN_ROLES.has(normalize(payload.adminRole))) return new NextResponse(null, { status: 403, headers: jsonResponse(null).headers });
    await connectDB();
    const admin = await loadAdmin(payload.id, payload.adminRole);
    return new NextResponse(null, { status: admin ? 200 : 403, headers: jsonResponse(null).headers });
  } catch {
    return new NextResponse(null, { status: 503, headers: jsonResponse(null).headers });
  }
}

export async function POST(): Promise<NextResponse> {
  return methodNotAllowed("POST");
}

export async function PUT(): Promise<NextResponse> {
  return methodNotAllowed("PUT");
}

export async function PATCH(): Promise<NextResponse> {
  return methodNotAllowed("PATCH");
}

export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed("DELETE");
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "GET, HEAD, OPTIONS",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
