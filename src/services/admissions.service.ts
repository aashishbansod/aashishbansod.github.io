import "server-only";
import type { PipelineStage } from "mongoose";
import Student from "@/models/Student";
import Payment, { PAYMENT_PLAN_CONFIG } from "@/models/Payment";
import connectDB from "@/lib/db";

type Filters = { search?: string; domain?: string; internshipPlanCode?: string; studentOpsApprovalStatus?: string };
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The ledger lives on the main connection. Never join the separate Operations DB.
// These are read filters only. Review mutations still validate the complete evidence.
function verifiedAdmissions(now: Date, filters: Filters = {}): PipelineStage[] {
  const search = filters.search ? new RegExp(escape(filters.search), "i") : null;
  const fields = ["fullName", "applicationId", "applicantId", "email", "studentId", "dashboardStudentId"];
  return [
    { $match: {
      applicationStatus: "approved", adminApprovalStatus: "approved", paymentStatus: "paid",
      paymentCurrency: "INR", paymentReconciliationRequired: { $ne: true },
      paymentCompletedAt: { $gt: new Date(0), $lte: now }, paymentRefundAmount: { $in: [0, null] },
      paymentVerifiedAt: { $gt: new Date(0), $lte: now }, razorpayPaymentId: /^pay_[A-Za-z0-9]+$/,
      razorpayOrderId: /^order_[A-Za-z0-9]+$/,
      studentOpsApprovalStatus: filters.studentOpsApprovalStatus ?? { $in: ["pending", "approved", "rejected"] },
      ...(filters.domain && { internshipTrack: new RegExp("^" + escape(filters.domain) + "$", "i") }),
      ...(filters.internshipPlanCode && { internshipPlanCode: filters.internshipPlanCode }),
      ...(search && { $or: fields.map(field => ({ [field]: search })) }),
    } },
    { $lookup: { from: Payment.collection.name, localField: "razorpayOrderId", foreignField: "orderId", as: "ledger" } },
    { $match: { ledger: { $size: 1 } } },
    { $unwind: "$ledger" },
    { $match: {
      "ledger.status": "success", "ledger.gatewayPaymentStatus": "captured", "ledger.gatewayOrderStatus": "paid",
      "ledger.currency": "INR", "ledger.verifiedAt": { $gt: new Date(0), $lte: now },
      "ledger.gatewayPaymentCapturedAt": { $gt: new Date(0), $lte: now },
      "ledger.reconciliationRequired": { $ne: true }, "ledger.reconciliationStatus": { $nin: ["pending", "failed", "processing"] },
      "ledger.adminReviewStatus": { $ne: "rejected" }, "ledger.archivedAt": null, "ledger.refundedAt": null,
      "ledger.totalRefundedAmountInPaise": { $in: [null, 0] }, "ledger.totalRefundedAmount": { $in: [null, 0] },
      "ledger.refundId": { $in: [null, ""] }, "ledger.refundStatus": { $in: [null, "", "none"] },
      "ledger.paymentAttempts.status": { $ne: "refunded" },
      $or: Object.entries(PAYMENT_PLAN_CONFIG).map(([code, plan]) => ({
        internshipPlanCode: code, paymentAmount: plan.amount, "ledger.amount": plan.amount,
        "ledger.planCode": code, "ledger.planDurationDays": plan.durationDays,
        "ledger.paymentAttempts": { $elemMatch: { status: "captured", amount: plan.amount, amountInPaise: plan.amountInPaise, currency: "INR" } },
      })),
      $expr: { $and: [
        { $lte: ["$paymentCompletedAt", "$paymentVerifiedAt"] },
        { $eq: ["$ledger.paymentId", "$razorpayPaymentId"] },
        { $eq: ["$ledger.studentId", "$studentId"] },
        { $eq: ["$ledger.applicationId", "$applicationId"] },
        { $eq: ["$ledger.internshipId", { $toString: "$internshipId" }] },
        { $or: [{ $ne: ["$flowVersion", 2] }, { $and: [
          { $eq: ["$ledger.flowVersion", 2] }, { $eq: ["$ledger.applicantId", "$applicantId"] },
          { $eq: ["$ledger.selectionAttemptId", { $toString: "$selectionAttemptId" }] },
        ] }] },
        { $eq: [{ $map: { input: { $filter: { input: { $ifNull: ["$ledger.paymentAttempts", []] }, as: "a", cond: { $eq: ["$$a.status", "captured"] } } },
          as: "capture", in: "$$capture.paymentId" } }, ["$razorpayPaymentId"]] },
      ] },
    } },
    { $project: { _id: 1, fullName: 1, internshipTrack: 1, internshipPlanCode: 1, studentOpsApprovalStatus: 1,
      dashboardLoginEnabled: 1, dashboardCredentialDispatch: 1, dashboardCredentialsEmailSentAt: 1,
      studentOpsApprovedAt: 1, dashboardStudentId: 1, internshipStatus: 1, paymentVerifiedAt: 1,
      internshipStartedAt: 1, internshipEndsAt: 1, paymentAmount: 1, dashboardCredentialsEmailSent: 1, operationsSyncStatus: 1 } },
  ];
}

export async function listAdmissions(query: Filters & {page: number; limit: number; sort?: string}) {
  const order: Record<string, 1 | -1> = query.sort === "name"
    ? { fullName: 1, _id: 1 }
    : { paymentVerifiedAt: query.sort === "oldest" || query.sort === "review-deadline" ? 1 : -1, _id: 1 };
  await connectDB();
  const [data] = await Student.aggregate([
    ...verifiedAdmissions(new Date(), query),
    { $facet: {
      students: [{ $sort: order }, { $skip: (query.page - 1) * query.limit },
        { $limit: query.limit }, { $project: { _id: 0, id: { $toString: "$_id" } } }],
      count: [{ $count: "total" }],
    } },
  ]).option({maxTimeMS: 10000}).exec();
  return { students: data.students, total: data.count[0]?.total ?? 0, page: query.page, limit: query.limit };
}

export async function enrollmentOverview() {
  await connectDB();
  const now = new Date();
  // Bound both historical series and aggregate by IST calendar day before returning data.
  const history = (field: string): PipelineStage.FacetPipelineStage[] => [
    { $match: { [field]: { $gte: new Date(now.getTime() - 366 * 86400000), $lte: now } } },
    { $group: { _id: { $floor: { $divide: [{ $add: [{ $toLong: "$" + field }, 19800000] }, 86400000] } }, count: { $sum: 1 } } },
  ];
  const enrolled = { studentOpsApprovalStatus: "approved", dashboardStudentId: /^CNT-[A-Z0-9]{2,12}-\d{4}-\d{4,12}$/ };
  const [data] = await Student.aggregate([
    ...verifiedAdmissions(now),
    { $facet: {
      paymentHistory: history("paymentVerifiedAt"),
      enrollmentHistory: [{ $match: enrolled }, ...history("studentOpsApprovedAt")],
      enabled: [{ $match: { ...enrolled, dashboardLoginEnabled: true } }, { $count: "count" }],
      dispatched: [{ $match: { ...enrolled, dashboardCredentialsEmailSent: true, dashboardCredentialsEmailSentAt: { $gt: new Date(0), $lte: now } } }, { $count: "count" }],
      failures: [{ $match: { ...enrolled, dashboardCredentialsEmailSent: false, dashboardCredentialDispatch: "failed" } }, { $count: "count" }],
      reviews: [{ $group: { _id: "$studentOpsApprovalStatus", count: { $sum: 1 } } }],
      lifecycle: [{ $match: enrolled }, { $group: { _id: { $switch: { branches: [
        { case: { $eq: ["$internshipStatus", "completed"] }, then: "completed" },
        { case: { $or: [{ $eq: ["$internshipStatus", "expired"] }, { $and: [{ $gt: ["$internshipEndsAt", null] }, { $lte: ["$internshipEndsAt", now] }] }] }, then: "expired" },
        { case: { $and: [{ $eq: ["$internshipStatus", "active"] }, { $lte: ["$internshipStartedAt", now] }, { $gt: ["$internshipEndsAt", now] }] }, then: "active" },
      ], default: "other" } }, count: { $sum: 1 } } }],
      domains: [{ $match: enrolled }, { $group: { _id: "$internshipTrack", count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 50 }],
      plans: [{ $match: enrolled }, { $group: { _id: "$internshipPlanCode", count: { $sum: 1 } } }, { $sort: { count: -1 } }],
      issues: [{ $match: { $or: [{ operationsSyncStatus: { $ne: "synced" } },
        { studentOpsApprovalStatus: "approved", dashboardCredentialsEmailSent: { $ne: true } }] } }, { $count: "count" }],
      payments: [{ $sort: { paymentVerifiedAt: -1 } }, { $limit: 5 }, { $project: { _id: 0, fullName: 1, paymentVerifiedAt: 1, paymentAmount: 1, internshipTrack: 1 } }],
      approvals: [{ $match: enrolled }, { $sort: { studentOpsApprovedAt: -1 } }, { $limit: 5 },
        { $project: { _id: 0, fullName: 1, dashboardStudentId: 1, studentOpsApprovedAt: 1, internshipTrack: 1 } }],
    } },
  ]).option({maxTimeMS: 10000, allowDiskUse: true}).exec();
  return { ...data, asOf: now.toISOString() };
}
