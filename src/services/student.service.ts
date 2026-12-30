import { awaitingCredentialDelivery } from "@/lib/enrollment-delivery";
import "server-only";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import Payment, { hasVerifiedPaymentEvidence, hasClosedUnpaidCheckoutEvidence } from "@/models/Payment";
import { ASSESSMENT_CONSTANTS, getAssessmentAttemptModel, getAssessmentPlanEligibility, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import mongoose, {
  type ClientSession,
} from "mongoose";

import crypto from "node:crypto";

import AdminModel from "@/models/Admin";
import { getStudentAdminModel, hasStudentAdminPermission, type StudentAdminPermission, type StudentAdminAccessRecord } from "@/models/StudentAdmin";
import StudentModelSource, { canStudentAccessInitialPortal } from "@/models/Student";
import ApplicationModelSource, { INTERNSHIP_PLAN_PRICES } from "@/models/Application";
import { getStudentOperationsModel } from "@/models/StudentOperations";

import connectDB from "@/lib/db";

import {
  hashPassword,
} from "@/lib/auth";

import {
  sendStudentCredentialsEmail,
  sendDashboardCredentialsEmail as deliverDashboardCredentialsEmail,
} from "@/services/email.service";


const StudentModel = StudentModelSource;
const ApplicationModel = ApplicationModelSource;


const STUDENT_ID_PREFIX = "CN";

const MAIN_PASSWORD_LENGTH = 14;

const DASHBOARD_PASSWORD_LENGTH = 16;

const MAIN_CREDENTIAL_EXPIRY_DAYS = 3;



const INTERNSHIP_SELECTION_WINDOW_HOURS = ASSESSMENT_CONSTANTS.PLAN_SELECTION_WINDOW_HOURS;

const DEFAULT_PASSING_SCORE = ASSESSMENT_CONSTANTS.PASSING_MARKS;

const MAX_ID_ATTEMPTS = 30;


export const INTERNSHIP_PLANS = {
  "1 month": {
    name: "1 Month",
    durationMonths: 1,
    durationDays: 30,
    amount: INTERNSHIP_PLAN_PRICES.ONE_MONTH,
    currency: "INR",
  },

  "3 months": {
    name: "3 Months",
    durationMonths: 3,
    durationDays: 90,
    amount: INTERNSHIP_PLAN_PRICES.THREE_MONTHS,
    currency: "INR",
  },

  "6 months": {
    name: "6 Months",
    durationMonths: 6,
    durationDays: 180,
    amount: INTERNSHIP_PLAN_PRICES.SIX_MONTHS,
    currency: "INR",
  },
} as const;

export type InternshipPlan =
  keyof typeof INTERNSHIP_PLANS;

function normalizeInternshipPlan(value: unknown): InternshipPlan | null {
  const rawValue = cleanString(value);
  const code = rawValue.toUpperCase().replace(/[\s-]+/g, "_");
  if (code === "ONE_MONTH" || code === "1_MONTH") return "1 month";
  if (code === "THREE_MONTHS" || code === "3_MONTHS") return "3 months";
  if (code === "SIX_MONTHS" || code === "6_MONTHS") return "6 months";

  const normalized = rawValue
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();

  const aliases: Record<string, InternshipPlan> = {
    "1 month": "1 month",
    "one month": "1 month",
    "1": "1 month",
    "one month plan": "1 month",
    "3 months": "3 months",
    "three months": "3 months",
    "3 month": "3 months",
    "3": "3 months",
    "three month plan": "3 months",
    "6 months": "6 months",
    "six months": "6 months",
    "6 month": "6 months",
    "6": "6 months",
    "six month plan": "6 months",
  };

  return aliases[normalized] ?? null;
}

function getInternshipPlanCode(plan: InternshipPlan): "ONE_MONTH" | "THREE_MONTHS" | "SIX_MONTHS" {
  if (plan === "1 month") return "ONE_MONTH";
  if (plan === "3 months") return "THREE_MONTHS";
  return "SIX_MONTHS";
}

function getInternshipPlanByCode(value: unknown): InternshipPlan | null {
  const code = cleanString(value).toUpperCase().replace(/[\s-]+/g, "_");
  if (code === "ONE_MONTH") return "1 month";
  if (code === "THREE_MONTHS") return "3 months";
  if (code === "SIX_MONTHS") return "6 months";
  return normalizeInternshipPlan(value);
}


export interface ServiceResult<
  T = unknown,
> {
  success: boolean;
  message: string;
  code?: string;
  data?: T;
}

export interface StudentActor {
  id: string;
  role?: string;
}

export interface ApproveApplicationInput {
  applicationId: string;
  actor: StudentActor;
  sendCredentials?: boolean;
  reason?: string;
}

export interface RejectApplicationInput {
  applicationId: string;
  actor: StudentActor;
  reason: string;
}

export interface ResendCredentialsInput {
  studentId: string;
  actor: StudentActor;
}

export interface AssessmentResultInput {
  studentId: string;
  score: number;
  passingScore?: number;
  resultStatus?: "passed" | "failed";
}

export interface SelectInternshipInput {
  internshipId?: string;
  studentId: string;
  plan: InternshipPlan | string;
  track?: string;
  startPreference?: string;
}

export interface PaymentVerificationInput {
  studentId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature?: string;
  amount?: number;
  currency?: string;
}

export interface StudentOperationsApprovalInput {
  studentId: string;
  actor: StudentActor;
  approved: boolean;
  reason?: string;
}

export interface GenerateDashboardCredentialsInput {
  studentId: string;
  actor: StudentActor;
  sendCredentials?: boolean;
  reason?: string;
}

export interface DashboardStatusInput {
  studentId: string;
  actor: StudentActor;
  status:
    | "active"
    | "suspended"
    | "completed"
    | "locked";
  reason?: string;
}

export interface CompleteInternshipInput {
  studentId: string;
  adminToken?: string;
  expectedEvidenceDigest?: string;
  actor?: StudentActor;
}

export interface StudentSummary {
  id: string;
  studentId: string;
  dashboardStudentId: string;
  applicationId: string;

  fullName: string;
  email: string;
  phone: string;

  applicationStatus: string;
  adminApprovalStatus: string;

  assessmentStatus: string;
  resultStatus: string;

  internshipStatus: string;
  internshipPlan: string;
  internshipTrack: string;

  paymentStatus: string;
  paymentAmount: number;

  studentOpsApprovalStatus: string;
  studentOpsStatus: string;

  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
  dashboardCredentialsGenerated: boolean;

  learningStatus: string;
  taskCompletionPercentage: number;
  learningProgressPercentage: number;
  attendancePercentage: number;

  weeklyAssessmentStatus: string;
  saturdayAssessmentStatus: string;

  projectStatus: string;
  projectCompletionPercentage: number;

  certificateStatus: string;
  certificateId: string;

  createdAt?: Date;
  updatedAt?: Date;
}


type DatabaseRecord =
  Record<string, unknown>;


type StudentDocument = NonNullable<
  Awaited<ReturnType<typeof StudentModel.findOne>>
>;


export class StudentServiceError
  extends Error {

  public readonly code: string;

  public readonly status: number;

  constructor(
    code: string,
    message: string,
    status = 400,
  ) {
    super(message);

    this.name =
      "StudentServiceError";

    this.code =
      code;

    this.status =
      status;
  }
}


function cleanString(
  value: unknown,
): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}


function normalizeId(
  value: unknown,
): string {
  return cleanString(value)
    .toUpperCase();
}


function normalizeEmail(
  value: unknown,
): string {
  return cleanString(value)
    .toLowerCase();
}


function numberValue(
  value: unknown,
  fallback = 0,
): number {
  const result =
    Number(value);

  return Number.isFinite(result)
    ? result
    : fallback;
}


function booleanValue(
  value: unknown,
): boolean {
  return value === true;
}


function objectIdString(
  value: unknown,
): string {
  if (!value) {
    return "";
  }

  try {
    return String(value);
  } catch {
    return "";
  }
}


function dateOrNull(
  value: unknown,
): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(
      value.getTime(),
    )
      ? null
      : value;
  }

  if (
    typeof value === "string" ||
    typeof value === "number"
  ) {
    const date =
      new Date(value);

    return Number.isNaN(
      date.getTime(),
    )
      ? null
      : date;
  }

  return null;
}


function normalizedStatus(
  value: unknown,
): string {
  return cleanString(value)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}


function isStatus(
  value: unknown,
  ...allowed: string[]
): boolean {
  const normalizedValue = normalizedStatus(value);
  return allowed.some(
    (status) => normalizedStatus(status) === normalizedValue,
  );
}


function assertNonEmpty(
  value: unknown,
  field: string,
): string {
  const result =
    cleanString(value);

  if (!result) {
    throw new StudentServiceError(
      "INVALID_INPUT",
      `${field} is required.`,
      400,
    );
  }

  return result;
}


function assertScore(
  value: unknown,
): number {
  const score =
    numberValue(value, -1);

  if (
    score < 0 ||
    score > ASSESSMENT_CONSTANTS.TOTAL_MARKS || !Number.isSafeInteger(score)
  ) {
    throw new StudentServiceError(
      "INVALID_SCORE",
      "Score must be an integer within the official assessment marks.",
      400,
    );
  }

  return score;
}


function assertReason(
  value: unknown,
): string {
  const reason =
    cleanString(value);

  if (!reason) {
    throw new StudentServiceError(
      "REASON_REQUIRED",
      "A reason is required.",
      400,
    );
  }

  return reason.slice(
    0,
    1000,
  );
}


const MAIN_ADMIN_ROLES =
  new Set([
    "Super Admin",
    "Admin",
    "HR",
  ]);


const STUDENT_OPERATIONS_ROLES =
  new Set([
    "Student Operations Admin",
  ]);


function assertActor(
  actor: StudentActor,
): void {
  if (
    !actor ||
    !cleanString(actor.id)
  ) {
    throw new StudentServiceError(
      "UNAUTHORIZED",
      "Authenticated administrator is required.",
      401,
    );
  }
}


function assertMainAdminRole(
  actor: StudentActor,
): void {
  assertActor(actor);

  const role =
    cleanString(actor.role);

  if (
    !MAIN_ADMIN_ROLES.has(role)
  ) {
    throw new StudentServiceError(
      "FORBIDDEN",
      "You are not authorized for Main Admin student operations.",
      403,
    );
  }
}


function assertStudentOperationsRole(
  actor: StudentActor,
): void {
  assertActor(actor);

  const role =
    cleanString(actor.role);

  if (
    !STUDENT_OPERATIONS_ROLES.has(
      role,
    )
  ) {
    throw new StudentServiceError(
      "FORBIDDEN",
      "You are not authorized for Student Operations actions.",
      403,
    );
  }
}


async function assertCurrentOperationsActor(actor: StudentActor, permissions: StudentAdminPermission[]): Promise<void> {
  assertStudentOperationsRole(actor);
  if (!/^[a-fA-F0-9]{24}$/.test(actor.id)) throw new StudentServiceError("UNAUTHORIZED", "Invalid administrator identity.", 401);
  if (actor.role === "Student Operations Admin") {
    const Model = await getStudentAdminModel();
    const record = await Model.findById(actor.id).lean().exec();
    if (!record || record.role !== actor.role || !permissions.every(permission => hasStudentAdminPermission(record as unknown as StudentAdminAccessRecord, permission))) throw new StudentServiceError("FORBIDDEN", "Current Main Admin delegated permissions are required.", 403);
  } else {
    const record = await AdminModel.findOne({ _id: actor.id, isActive: true, isEmailVerified: true, role: { $in: ["Super Admin", "Admin"] }, "permissions.students": true }).select("role").lean().exec();
    if (!record || record.role !== actor.role) throw new StudentServiceError("FORBIDDEN", "Current Main Admin student permission is required.", 403);
  }
}

async function ensureDatabase(): Promise<void> {
  await connectDB();
}


async function syncPaidApplicantReview(student: DatabaseRecord): Promise<void> {
  if (student.flowVersion !== 2 || student.paymentStatus !== "paid") return;
  const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain || student.selectionAssessmentDomain));
  const plan = normalizeInternshipPlan(student.internshipPlanCode || student.internshipPlan);
  const paymentId = cleanString(student.razorpayPaymentId);
  const paidAt = dateOrNull(student.paymentCompletedAt);
  if (!domain || !plan || !paidAt || !paymentId || !student.applicantId || !student.selectionAttemptId || !student.selectionAssessmentId) throw new StudentServiceError("APPLICATION_SYNC_INVALID", "Applicant payment identity is incomplete.", 409);
  const applicationId = cleanString(student.applicationId);
  if (!applicationId) throw new StudentServiceError("APPLICATION_SYNC_INVALID", "Applicant payment identity is incomplete.", 409);
  const applications = await ApplicationModel.find({ applicationId, flowVersion: 2 }).limit(2).maxTimeMS(8000).exec();
  const application = applications[0];
  if (applications.length !== 1 || !application || application.status !== "approved" || application.emailVerified !== true || application.studentId !== student.studentId || !application.approvedBy || String(application.approvedBy) !== String(student.adminApprovedBy) || !dateOrNull(application.approvedAt) || dateOrNull(application.approvedAt)?.getTime() !== dateOrNull(student.adminApprovedAt)?.getTime() || !dateOrNull(application.selectionCompletedAt) || dateOrNull(application.selectionCompletedAt)?.getTime() !== dateOrNull(student.resultDeclaredAt)?.getTime() || String(application.applicantId) !== String(student.applicantId) || normalizeEmail(application.email) !== normalizeEmail(student.email) || normalizeAssessmentDomain(cleanString(application.internshipDomain || application.internshipTrack)) !== domain || normalizeAssessmentDomain(cleanString(application.selectionAssessmentDomain)) !== domain || String(application.selectionAttemptId) !== String(student.selectionAttemptId) || String(application.selectionAssessmentId) !== String(student.selectionAssessmentId) || application.assessmentStatus !== "passed" || application.selectionAssessmentMarks !== student.assessmentScore || application.selectionPassingMarks !== student.assessmentPassingScore || String(application.internshipId) !== String(student.internshipId) || application.planCode !== getInternshipPlanCode(plan)) throw new StudentServiceError("APPLICATION_SYNC_CONFLICT", "Authoritative application evidence does not match enrollment.", 409);
  if (application.paymentStatus === "paid") {
    if (application.paymentId !== paymentId || dateOrNull(application.paymentPaidAt)?.getTime() !== paidAt.getTime() || !application.enrollmentReviewStatus || application.enrollmentReviewStatus === "not_ready") throw new StudentServiceError("APPLICATION_SYNC_CONFLICT", "Existing application payment requires reconciliation.", 409);
    const decision = student.studentOpsApprovalStatus;
    if (decision !== "approved" && decision !== "rejected") return;
    const approved = decision === "approved";
    const reviewedAt = dateOrNull(student.studentOpsReviewedAt);
    const reviewer = objectIdString(student.studentOpsApprovedBy);
    const enrollmentId = objectIdString(student.enrollmentId);
    const finalStudentId = normalizeId(student.dashboardStudentId);
    const conflict = () => new StudentServiceError("APPLICATION_SYNC_CONFLICT", "Enrollment review evidence requires reconciliation.", 409);
    if (!reviewer || !reviewedAt || reviewedAt < paidAt || reviewedAt > new Date() ||
        (approved && (!enrollmentId || !finalStudentId || student.loginEnabled !== false || !student.initialCredentialsRevokedAt)) ||
        (!approved && !cleanString(student.studentOpsRejectionReason))) throw conflict();
    if (application.enrollmentReviewStatus !== "pending" &&
        (application.enrollmentReviewStatus !== decision || String(application.enrollmentReviewedBy) !== reviewer ||
         application.enrollmentReviewedAt?.getTime() !== reviewedAt.getTime())) throw conflict();
    if ((application.enrollmentId && String(application.enrollmentId) !== enrollmentId) ||
        (application.finalStudentId && application.finalStudentId !== finalStudentId)) throw conflict();
    const active = student.dashboardStatus === "active" && student.dashboardLoginEnabled === true && student.dashboardCredentialsEmailSent === true;
    const review = await ApplicationModel.updateOne({
      _id: application._id, updatedAt: application.updatedAt, paymentStatus: "paid", paymentId,
      enrollmentReviewStatus: application.enrollmentReviewStatus,
    }, { $set: {
      applicantAccessStatus: "closed", enrollmentReviewStatus: decision,
      enrollmentReviewedAt: reviewedAt, enrollmentReviewedBy: reviewer,
      ...(approved ? { enrollmentId, finalStudentId, finalAccountStatus: active ? "active" : "activation_pending" }
        : { enrollmentReviewReason: cleanString(student.studentOpsRejectionReason) }),
    } }, { runValidators: true }).maxTimeMS(8000).exec();
    if (review.matchedCount !== 1) throw conflict();
    return;
  }
  if (!["active", "closed"].includes(application.applicantAccessStatus ?? "") || application.paymentId || application.paymentPaidAt || student.studentOpsApprovalStatus !== "pending" || student.studentOpsStatus !== "pending-review" || student.dashboardStatus !== "locked" || student.dashboardLoginEnabled === true || student.dashboardStudentId || (application.enrollmentReviewStatus && application.enrollmentReviewStatus !== "not_ready")) throw new StudentServiceError("APPLICATION_SYNC_CONFLICT", "Enrollment review state requires reconciliation.", 409);
  const result = await ApplicationModel.updateOne({ _id: application._id, updatedAt: application.updatedAt, paymentStatus: { $in: ["pending", "failed", "not_required"] }, paymentId: { $in: [null, ""] }, paymentPaidAt: null, $or: [{ enrollmentReviewStatus: "not_ready" }, { enrollmentReviewStatus: { $exists: false } }] }, { $set: { paymentStatus: "paid", paymentId, paymentPaidAt: paidAt, applicantAccessStatus: "closed", enrollmentReviewStatus: "pending" } }, { runValidators: true }).maxTimeMS(8000).exec();
  if (result.matchedCount !== 1) throw new StudentServiceError("APPLICATION_SYNC_CONFLICT", "Application changed during payment synchronization. Retry reconciliation.", 409);
}

async function syncStudentOperationsRecord(
  student: Record<string, unknown>,
): Promise<void> {
  const mainStudentId = objectIdString(student._id);

  if (!mainStudentId) {
    throw new StudentServiceError(
      "STUDENT_OPERATIONS_ID_MISSING",
      "A valid Main DB student ID is required to sync Student Operations.",
      500,
    );
  }

  const persisted = await StudentModel.findById(mainStudentId).maxTimeMS(8000).lean().exec();
  if (!persisted) throw new StudentServiceError("STUDENT_NOT_FOUND", "Student account was not found.", 404);
  if (student.updatedAt && dateOrNull(student.updatedAt)?.getTime() !== dateOrNull((persisted as unknown as DatabaseRecord).updatedAt)?.getTime()) throw new StudentServiceError("OPERATIONS_SYNC_CONFLICT", "Main enrollment changed. Retry synchronization.", 409);
  student = persisted as unknown as DatabaseRecord;
  const studentId = normalizeId(student.studentId);
  const applicationId = normalizeId(student.applicationId);
  const OperationsModel = await getStudentOperationsModel();
  if (student.paymentStatus !== "paid" && !(await OperationsModel.exists({ mainStudentId }))) return;
  const orderId = cleanString(student.razorpayOrderId);
  const paymentId = cleanString(student.razorpayPaymentId);
  const records = orderId && paymentId ? await Payment.find({ $or: [{ orderId }, { paymentId }] }).limit(2).maxTimeMS(8000).lean().exec() : [];
  const ledger = records[0];
  const valid = /^[a-f0-9]{24}$/.test(cleanString(student.internshipId)) && String(ledger?.internshipId ?? "") === String(student.internshipId ?? "") && student.paymentReconciliationRequired !== true && records.length === 1 && !!ledger && ledger.orderId === orderId && ledger.paymentId === paymentId && ledger.applicationId === applicationId && (ledger.studentId === studentId || ledger.studentId === mainStudentId) && normalizeEmail(ledger.email) === normalizeEmail(student.email) && hasVerifiedPaymentEvidence(ledger);
  if (student.flowVersion === 2 && student.paymentStatus === "paid") {
    if (!valid) throw new StudentServiceError("PAYMENT_EVIDENCE_INVALID", "Verified ledger is required for enrollment synchronization.", 409);
    await assertOperationsPaymentEvidence(StudentModel.hydrate(student));
    await syncPaidApplicantReview(student);
  }
  const accessAllowed = valid && student.paymentStatus === "paid" && student.applicationStatus === "approved" && student.adminApprovalStatus === "approved" && isStatus(student.assessmentStatus, "passed", "evaluated") && student.resultStatus === "passed" && student.studentOpsApprovalStatus === "approved";
  if (accessAllowed && student.dashboardLoginEnabled === true && student.dashboardSessionVersion == null) {
    const existing = await OperationsModel.find({ mainStudentId }).limit(2).maxTimeMS(8000).lean().exec();
    if (existing.length > 1) throw new StudentServiceError("OPERATIONS_IDENTITY_CONFLICT", "Duplicate Operations records require review.", 409);
    const previous = existing[0];
    if (previous && (previous.studentId !== studentId || previous.applicationId !== applicationId || previous.dashboardStudentId !== normalizeId(student.dashboardStudentId))) throw new StudentServiceError("OPERATIONS_IDENTITY_CONFLICT", "Operations identity requires review.", 409);
    const version = Math.max(0, numberValue(previous?.dashboardSessionVersion)) + 1;
    const initialization = await StudentModel.updateOne({ _id: mainStudentId, updatedAt: student.updatedAt as Date, dashboardSessionVersion: null }, { $set: { dashboardSessionVersion: version } }, { runValidators: true }).maxTimeMS(8000).exec();
    if (initialization.matchedCount !== 1) throw new StudentServiceError("OPERATIONS_SYNC_CONFLICT", "Student session changed. Retry synchronization.", 409);
    const initialized = await StudentModel.findById(mainStudentId).maxTimeMS(8000).lean().exec();
    if (!initialized) throw new StudentServiceError("OPERATIONS_SYNC_CONFLICT", "Student session changed. Retry synchronization.", 409);
    student = initialized as unknown as DatabaseRecord;
  }
  const now = new Date();
  const rawProjectStatus = cleanString(student.projectStatus);
  const projectStatus =
    rawProjectStatus === "locked" || rawProjectStatus === "available"
      ? "not-started"
      : rawProjectStatus === "review"
        ? "under-review"
        : rawProjectStatus || "not-started";

  const fields: Record<string, unknown> = {
    mainStudentId,
    ...(student.flowVersion === 2 ? { flowVersion: 2, applicantId: normalizeId(student.applicantId), applicationDomain: cleanString(student.applicationDomain || student.selectionAssessmentDomain), selectionAssessmentDomain: cleanString(student.selectionAssessmentDomain), selectionAssessmentId: objectIdString(student.selectionAssessmentId), selectionAttemptId: objectIdString(student.selectionAttemptId), enrollmentId: objectIdString(student.enrollmentId), enrolledDomain: cleanString(student.enrolledDomain), paymentRecordId: objectIdString(ledger?._id) } : {}),
    studentId,
    applicationId,
    dashboardStudentId: normalizeId(student.dashboardStudentId),
    dashboardStudentIdNormalized: normalizeId(student.dashboardStudentId),
    fullName: cleanString(student.fullName),
    email: normalizeEmail(student.email),
    phone: cleanString(student.phone),
    applicationStatus: cleanString(student.applicationStatus) || "pending",
    adminApprovalStatus: cleanString(student.adminApprovalStatus) || "pending",
    adminApprovedAt: dateOrNull(student.adminApprovedAt),
    resultDeclaredAt: dateOrNull(student.resultDeclaredAt),
    internshipSelectionAt: dateOrNull(student.internshipSelectionAt),
    internshipSelectionWindowStartedAt: dateOrNull(student.internshipSelectionWindowStartedAt),
    internshipSelectionDeadlineAt: dateOrNull(student.internshipSelectionDeadlineAt),
    internshipSelectionExpiredAt: dateOrNull(student.internshipSelectionExpiredAt),
    razorpayCheckoutCreatedAt: dateOrNull(student.razorpayCheckoutCreatedAt),
    studentOpsApprovedAt: dateOrNull(student.studentOpsApprovedAt),
    adminApprovedBy: objectIdString(student.adminApprovedBy),
    studentOpsApprovedBy: objectIdString(student.studentOpsApprovedBy),
    assessmentPassingScore: numberValue(student.assessmentPassingScore, DEFAULT_PASSING_SCORE),
    internshipSelectionWindowExpired: student.internshipSelectionWindowExpired === true,
    razorpayOrderId: orderId,
    razorpayPaymentId: paymentId,
    paymentGatewayOrderStatus: cleanString(ledger?.gatewayOrderStatus),
    paymentGatewayPaymentStatus: cleanString(ledger?.gatewayPaymentStatus),
    paymentReconciliationRequired: !valid || student.paymentReconciliationRequired === true,
    paymentRefundAmount: numberValue(ledger?.totalRefundedAmount),
    paymentRefundedAt: dateOrNull(ledger?.refundedAt || student.paymentRefundedAt),
    paymentReconciledBy: objectIdString(ledger?.adminReviewedBy),
    paymentReconciledAt: dateOrNull(ledger?.adminReviewedAt),
    dashboardSessionVersion: numberValue(student.dashboardSessionVersion),
    isEmailVerified: student.emailVerified === true,
    emailVerifiedAt: dateOrNull(student.emailVerifiedAt),
    dashboardCredentialsEmailSent: student.dashboardCredentialsEmailSent === true,
    dashboardCredentialsEmailSentAt: dateOrNull(student.dashboardCredentialsEmailSentAt),
    dashboardActivatedAt: dateOrNull(student.dashboardActivatedAt),
    assessmentStatus: cleanString(student.assessmentStatus) || "not-started",
    assessmentScore:
      student.assessmentScore == null
        ? null
        : numberValue(student.assessmentScore),
    resultStatus: cleanString(student.resultStatus) || "not-declared",
    internshipStatus: cleanString(student.internshipStatus) || "not-started",
    internshipId: cleanString(student.internshipId),
    internshipTrack: cleanString(student.internshipTrack) || cleanString(student.selectedInternshipDomain) || cleanString(student.internshipDomain),
    internshipPlan: cleanString(student.internshipPlan),
    internshipPlanCode: getInternshipPlanByCode(student.internshipPlanCode || student.internshipPlan)
      ? getInternshipPlanCode(getInternshipPlanByCode(student.internshipPlanCode || student.internshipPlan) as InternshipPlan)
      : "",
    internshipDurationMonths: numberValue(
      student.internshipDurationMonths,
      numberValue(student.internshipDurationDays) / 30,
    ),
    internshipDurationDays: numberValue(student.internshipDurationDays),
    internshipStartedAt: dateOrNull(student.internshipStartedAt),
    internshipEndsAt: dateOrNull(student.internshipEndsAt),
    paymentStatus: cleanString(student.paymentStatus) || "unpaid",
    paymentAmount: numberValue(student.paymentAmount),
    paymentCurrency: cleanString(student.paymentCurrency).toUpperCase() || "INR",
    paymentAttemptGroupId: cleanString(student.paymentAttemptGroupId),
    checkoutRevision: numberValue(student.checkoutRevision),
    checkoutLifecycleStatus: cleanString(student.checkoutLifecycleStatus) || "none",
    checkoutClosedAt: dateOrNull(student.checkoutClosedAt),
    checkoutCloseReason: cleanString(student.checkoutCloseReason),
    razorpayCheckoutExpiresAt: dateOrNull(student.razorpayCheckoutExpiresAt),
    paymentExpiredAt: dateOrNull(student.paymentExpiredAt),
    paymentVerificationSource: cleanString(student.paymentVerificationSource),
    paymentCompletedAt: dateOrNull(student.paymentCompletedAt),
    paymentVerifiedAt: dateOrNull(student.paymentVerifiedAt),
    studentOpsApprovalStatus:
      cleanString(student.studentOpsApprovalStatus) || "pending",
    operationsApprovalStatus:
      cleanString(student.studentOpsApprovalStatus) || "pending",
    operationsApprovedBy: objectIdString(student.studentOpsApprovedBy),
    operationsApprovedAt: dateOrNull(student.studentOpsApprovedAt),
    operationsReviewedAt: dateOrNull(student.studentOpsReviewedAt),
    operationsRejectionReason: cleanString(student.studentOpsRejectionReason),
    studentOpsStatus: cleanString(student.studentOpsStatus) || "not-ready",
    operationsStatus: cleanString(student.studentOpsStatus) || "not-ready",
    dashboardStatus: accessAllowed ? cleanString(student.dashboardStatus) || "locked" : "locked",
    dashboardLoginEnabled: accessAllowed && student.dashboardLoginEnabled === true,
    dashboardLoginEnabledAt: dateOrNull(student.dashboardLoginEnabledAt),
    dashboardCredentialsGenerated:
      student.dashboardCredentialsGenerated === true,
    dashboardCredentialsGeneratedAt:
      dateOrNull(student.dashboardCredentialsGeneratedAt),
    dashboardCredentialsExpiresAt:
      dateOrNull(student.dashboardCredentialsExpiresAt),
    dashboardCredentialsRegeneratedAt: dateOrNull(student.dashboardCredentialsRegeneratedAt),
    dashboardCredentialsRegeneratedBy: student.dashboardCredentialsRegeneratedBy ? String(student.dashboardCredentialsRegeneratedBy) : "",
    dashboardCredentialsRegenerationReason: cleanString(student.dashboardCredentialsRegenerationReason),
    dashboardCredentialsRegenerationCount: numberValue(student.dashboardCredentialsRegenerationCount),
    dashboardPasswordChangedAt:
      dateOrNull(student.dashboardPasswordChangedAt),
    dashboardMustChangePassword:
      student.dashboardMustChangePassword !== false,
    dashboardLastLoginAt: dateOrNull(student.dashboardLastLoginAt),
    dashboardLoginAttempts: numberValue(student.dashboardLoginAttempts),
    dashboardAccountLocked: student.dashboardAccountLocked === true,
    dashboardLockedUntil: dateOrNull(student.dashboardLockedUntil),
    dashboardDeactivatedAt: dateOrNull(student.dashboardDeactivatedAt),
    dashboardDeactivationReason: cleanString(
      student.dashboardDeactivationReason,
    ),
    learningStatus: cleanString(student.learningStatus) || "not-started",
    currentLearningDay: numberValue(student.currentLearningDay),
    completedLearningDays: numberValue(student.completedLearningDays),
    taskCompletionPercentage: numberValue(student.taskCompletionPercentage),
    learningProgressPercentage: numberValue(
      student.learningProgressPercentage,
    ),
    attendancePercentage: numberValue(student.attendancePercentage),
    currentTaskId: cleanString(student.currentTaskId),
    lastTaskAssignedAt: dateOrNull(student.lastTaskAssignedAt),
    lastTaskSubmittedAt: dateOrNull(student.lastTaskSubmittedAt),
    totalTasksAssigned: numberValue(student.totalTasksAssigned),
    totalTasksSubmitted: numberValue(student.totalTasksSubmitted),
    totalTasksApproved: numberValue(student.totalTasksApproved),
    weeklyAssessmentStatus:
      cleanString(student.weeklyAssessmentStatus) || "locked",
    weeklyAssessmentScore:
      student.weeklyAssessmentScore == null
        ? null
        : numberValue(student.weeklyAssessmentScore),
    weeklyAssessmentSubmittedAt:
      dateOrNull(student.weeklyAssessmentSubmittedAt),
    saturdayAssessmentStatus:
      cleanString(student.saturdayAssessmentStatus) || "locked",
    saturdayAssessmentScore:
      student.saturdayAssessmentScore == null
        ? null
        : numberValue(student.saturdayAssessmentScore),
    saturdayAssessmentSubmittedAt:
      dateOrNull(student.saturdayAssessmentSubmittedAt),
    attendanceDaysPresent: numberValue(student.attendanceDaysPresent),
    attendanceDaysAbsent: numberValue(student.attendanceDaysAbsent),
    lastAttendanceAt: dateOrNull(student.lastAttendanceAt),
    projectStatus,
    projectFolderReference: cleanString(student.projectFolderReference),
    projectSubmittedAt: dateOrNull(student.projectSubmittedAt),
    projectReviewedAt: dateOrNull(student.projectReviewedAt),
    projectReviewNotes: cleanString(student.projectReviewNotes),
    certificateStatus:
      cleanString(student.certificateStatus) || "not-eligible",
    certificateId: cleanString(student.certificateId),
    certificateGeneratedAt: dateOrNull(student.certificateGeneratedAt),
    notes: cleanString(student.notes),
    sourceVersion: Math.max(1, numberValue(student.__v, 1) + 1),
    sourceUpdatedAt: dateOrNull(student.updatedAt) || now,
    lastSyncedAt: now,
    syncStatus: "synced",
    syncError: "",
    updatedAt: now,
  };

  try {
    const existing = await OperationsModel.find({ mainStudentId }).limit(2).maxTimeMS(8000).lean().exec();
    if (existing.length > 1 || (existing[0] && (existing[0].studentId !== studentId || existing[0].applicationId !== applicationId || (existing[0].dashboardStudentId && existing[0].dashboardStudentId !== fields.dashboardStudentId) || numberValue(existing[0].dashboardSessionVersion) > numberValue(fields.dashboardSessionVersion)))) throw new StudentServiceError("OPERATIONS_SYNC_CONFLICT", "Operations identity or session requires reconciliation.", 409);
    const currentMain = await StudentModel.exists({ _id: mainStudentId, updatedAt: student.updatedAt as Date }).maxTimeMS(8000).exec();
    if (!currentMain) throw new StudentServiceError("OPERATIONS_SYNC_CONFLICT", "Main enrollment changed. Retry synchronization.", 409);
    const mirrorWrite = await OperationsModel.updateOne(
      { mainStudentId, ...(existing[0] ? { updatedAt: existing[0].updatedAt } : {}) },
      {
        $set: fields,
        $unset: {
          dashboardPasswordHash: 1,
          passwordHash: 1,
          loginPasswordHash: 1,
        },
        $setOnInsert: { createdAt: dateOrNull(student.createdAt) || now },
      },
      {
        upsert: !existing[0],
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    ).maxTimeMS(8000).exec();

    if (mirrorWrite.matchedCount + mirrorWrite.upsertedCount !== 1) throw new StudentServiceError("OPERATIONS_SYNC_CONFLICT", "Operations record changed during synchronization.", 409);
    const mainWrite = await StudentModel.updateOne(
      { _id: student._id, updatedAt: student.updatedAt as Date },
      {
        $set: {
          operationsSyncStatus: "synced",
          operationsStudentRef: mainStudentId,
          operationsLastSyncedAt: now,
          ...(student.flowVersion === 2 && student.paymentStatus === "paid" && student.studentOpsApprovalStatus === "pending" && !student.paymentReviewQueuedAt ? { paymentReviewQueuedAt: now } : {}),
          operationsSyncError: "",
        },
      },
    ).exec();
    if (mainWrite.matchedCount !== 1) throw new StudentServiceError("OPERATIONS_SYNC_CONFLICT", "Main student changed during synchronization.", 409);
  } catch (error) {
    const syncError =
      error instanceof Error ? error.message.slice(0, 500) : "Unknown sync error";

    try {
      await StudentModel.updateOne(
        { _id: student._id, updatedAt: student.updatedAt as Date },
        {
          $set: {
            operationsSyncStatus: "failed",
            operationsStudentRef: mainStudentId,
            operationsSyncError: syncError,
          },
        },
      ).exec();
    } catch (statusError) {
      console.error(
        "[StudentService] Unable to persist Operations sync failure:",
        statusError,
      );
    }

    throw error;
  }
}

function generateSecurePassword(
  length = MAIN_PASSWORD_LENGTH,
): string {
  const letters =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

  const numbers =
    "23456789";

  const symbols =
    "@#$%&*!";

  const all =
    letters +
    numbers +
    symbols;

  const output: string[] =
    [];

  output.push(
    symbols[
      crypto.randomInt(
        0,
        symbols.length,
      )
    ],
  );

  output.push(
    numbers[
      crypto.randomInt(
        0,
        numbers.length,
      )
    ],
  );

  while (
    output.length < length
  ) {
    output.push(
      all[
        crypto.randomInt(
          0,
          all.length,
        )
      ],
    );
  }

  for (
    let index =
      output.length - 1;
    index > 0;
    index--
  ) {
    const randomIndex =
      crypto.randomInt(
        0,
        index + 1,
      );

    [
      output[index],
      output[randomIndex],
    ] = [
      output[randomIndex],
      output[index],
    ];
  }

  return output.join("");
}


function generateStudentId(): string {
  const year =
    new Date().getFullYear();

  return `${STUDENT_ID_PREFIX}-${year}-${crypto.randomInt(
    100000,
    1000000,
  )}`;
}


function getInternshipDomainCode(value: unknown): string {
  const normalized = cleanString(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim();

  if (!normalized) {
    throw new StudentServiceError(
      "INTERNSHIP_DOMAIN_REQUIRED",
      "A valid internship domain is required before generating dashboard credentials.",
      409,
    );
  }

  const words = normalized.split(/\s+/).filter(Boolean);
  const code = words.length >= 2
    ? `${words[0][0]}${words[1][0]}`
    : words[0].slice(0, 2);

  return code.toUpperCase().padEnd(2, "X").slice(0, 2);
}

function generateDashboardStudentId(internshipTrack: unknown): string {
  const year = new Date().getFullYear();
  const domainCode = getInternshipDomainCode(internshipTrack);
  const randomNumber = crypto.randomInt(1000, 10000);

  return `CNT-${domainCode}-${year}-${randomNumber}`;
}


async function generateUniqueStudentId(
  session?: ClientSession | null,
): Promise<string> {
  for (
    let attempt = 0;
    attempt < MAX_ID_ATTEMPTS;
    attempt++
  ) {
    const candidate =
      generateStudentId();

    const query =
      StudentModel.exists({
        studentId:
          candidate,
      });

    if (session) {
      query.session(session);
    }

    if (
      !(await query.exec())
    ) {
      return candidate;
    }
  }

  throw new StudentServiceError(
    "STUDENT_ID_GENERATION_FAILED",
    "Unable to generate a unique Student ID.",
    500,
  );
}


async function generateUniqueDashboardStudentId(
  internshipTrack: unknown,
): Promise<string> {
  const OperationsModel = await getStudentOperationsModel();

  for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
    const candidate = generateDashboardStudentId(internshipTrack);
    const [mainExists, operationsExists] = await Promise.all([
      StudentModel.exists({ dashboardStudentId: candidate }),
      OperationsModel.exists({
        $or: [
          { dashboardStudentId: candidate },
          { dashboardStudentIdNormalized: candidate },
        ],
      }),
    ]);

    if (!mainExists && !operationsExists) {
      return candidate;
    }
  }

  throw new StudentServiceError(
    "DASHBOARD_ID_GENERATION_FAILED",
    "Unable to allocate a unique internship dashboard ID. Please retry the approval.",
    500,
  );
}


function createExpiryDate(
  days: number,
  from = new Date(),
): Date {
  if (!Number.isInteger(days) || days < 1 || days > 366) {
    throw new StudentServiceError(
      "INVALID_INTERNSHIP_DURATION",
      "A valid internship duration is required.",
      400,
    );
  }

  return new Date(
    from.getTime() +
      days *
        24 *
        60 *
        60 *
        1000,
  );
}

function getVerifiedInternshipDurationDays(student: StudentDocument): number {
  const plan = normalizeInternshipPlan(student.internshipPlanCode || student.internshipPlan);
  const configuredDays = plan ? INTERNSHIP_PLANS[plan].durationDays : 0;
  const storedDays = numberValue(student.internshipDurationDays, 0);
  const durationDays = configuredDays || storedDays;

  if (![30, 90, 180].includes(durationDays)) {
    throw new StudentServiceError(
      "INVALID_INTERNSHIP_DURATION",
      "The selected internship plan must be 1, 3, or 6 months before dashboard activation.",
      409,
    );
  }

  if (configuredDays && storedDays && configuredDays !== storedDays) {
    throw new StudentServiceError(
      "INTERNSHIP_DURATION_MISMATCH",
      "The saved internship duration does not match the selected plan. Contact an administrator.",
      409,
    );
  }

  return durationDays;
}

function createHoursExpiryDate(hours: number, from = new Date()): Date {
  return new Date(from.getTime() + hours * 60 * 60 * 1000);
}


function ensureInternshipSelectionDeadline(student: StudentDocument): Date {
  const declared = dateOrNull(student.resultDeclaredAt);
  const started = dateOrNull(student.internshipSelectionWindowStartedAt);
  const deadline = dateOrNull(student.internshipSelectionDeadlineAt);
  const conflict = () => new StudentServiceError("ASSESSMENT_RECORD_CONFLICT", "The official selection deadline requires reconciliation.", 409);
  if (!declared || !started || !deadline || declared.getTime() > Date.now() || started.getTime() !== declared.getTime()) {
    throw conflict();
  }
  const officialDeadline = createHoursExpiryDate(INTERNSHIP_SELECTION_WINDOW_HOURS, declared).getTime();
  if (student.flowVersion !== 2) {
    if (deadline.getTime() !== officialDeadline) throw conflict();
    return deadline;
  }
  const issuedAt = dateOrNull(student.credentialsGeneratedAt);
  const expiresAt = dateOrNull(student.credentialsExpiresAt);
  if (!issuedAt || !expiresAt || issuedAt > declared || expiresAt.getTime() !== createExpiryDate(MAIN_CREDENTIAL_EXPIRY_DAYS, issuedAt).getTime()) throw conflict();
  const effectiveDeadline = Math.min(officialDeadline, expiresAt.getTime());
  if (effectiveDeadline <= declared.getTime() || deadline.getTime() <= declared.getTime() || deadline.getTime() > officialDeadline) throw conflict();
  return new Date(Math.min(deadline.getTime(), effectiveDeadline));
}

function expireUnpaidSelectionJourney(student: StudentDocument, now = new Date()): void {
  if (isStatus(student.paymentStatus, "paid")) {
    return;
  }

  student.internshipSelectionWindowExpired = true;
  student.internshipSelectionExpiredAt =
    dateOrNull(student.internshipSelectionExpiredAt) || now;
  student.journeyExpired = true;
  student.journeyExpiresAt =
    dateOrNull(student.journeyExpiresAt) || now;
  student.loginEnabled = false;
  student.initialCredentialsRevokedAt = now;
  student.internshipApplicationAllowed = false;
  student.internshipStatus = "expired";

}


function credentialEmailDiagnostic(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]{1,80}$/.test(code) ? code : "EMAIL_OR_STATE_UPDATE_FAILED";
}

async function sendMainCredentialsEmail(
  params: {
    email: string;
    name: string;
    studentId: string;
    password: string;
    internship?: string;
    expiresAt?: Date;
  },
): Promise<void> {
  const result = await sendStudentCredentialsEmail({
    studentEmail: params.email,
    studentName: params.name,
    studentId: params.studentId,
    password: params.password,
    internshipName: params.internship || "CyberNet Careers Internship",
    ...(params.expiresAt ? { expiresAt: params.expiresAt } : {}),
  });
  if (!result.success || !cleanString(result.messageId)) {
    throw Object.assign(new Error("Assessment credential email was not accepted by the provider."), { code: result.errorCode || "EMAIL_NOT_ACCEPTED" });
  }
}


// A late provider error must never overwrite a newer credential generation.
async function recordDispatchProblem(student: StudentDocument, error: unknown) {
  const failed = error instanceof Error && "code" in error && [
    "EMAIL_NOT_ACCEPTED", "EMAIL_API_KEY_REJECTED", "EMAIL_PROVIDER_FORBIDDEN",
    "EMAIL_RATE_LIMITED", "EMAIL_PROVIDER_VALIDATION",
  ].includes(String(error.code));
  try {
    await StudentModel.updateOne({
      _id: student._id, dashboardSessionVersion: student.dashboardSessionVersion,
      dashboardCredentialsGeneratedAt: student.dashboardCredentialsGeneratedAt,
      dashboardCredentialDispatch: "pending", dashboardCredentialsEmailSent: false,
    }, { $set: { dashboardCredentialDispatch: failed ? "failed" : "uncertain" } }).exec();
  } catch {
    console.error("[StudentService] Could not record credential dispatch state");
  }
}

async function sendDashboardCredentialsEmail(
  params: {
    email: string;
    name: string;
    dashboardStudentId: string;
    password: string;
    term: StudentDocument;
    internship?: string;
  },
): Promise<void> {
  const result = await deliverDashboardCredentialsEmail({
    email: params.email,
    name: params.name,
    dashboardStudentId: params.dashboardStudentId,
    durationDays: params.term.internshipDurationDays,
    startedAt: params.term.internshipStartedAt ?? undefined,
    endsAt: params.term.internshipEndsAt ?? undefined,
    password: params.password,
    internship: params.internship || "CyberNet Careers Internship",
  });
  if (!result.success || !cleanString(result.messageId)) {
    throw Object.assign(new Error("Dashboard credential email was not accepted by the provider."), { code: result.errorCode || "EMAIL_PROVIDER_RESPONSE_INVALID" });
  }
}


async function findStudentById(
  studentId: string,
  session?: ClientSession,
): Promise<StudentDocument | null> {
  const id =
    normalizeId(studentId);

  const lookupConditions: Record<string, unknown>[] = [
    { studentId: id },
    { applicantId: id },
    { dashboardStudentId: id },
  ];


  if (mongoose.Types.ObjectId.isValid(cleanString(studentId))) {
    lookupConditions.push({
      _id: new mongoose.Types.ObjectId(cleanString(studentId)),
    });
  }

  const query = StudentModel.findOne({
    $or: lookupConditions,
  });

  if (session) {
    query.session(session);
  }

  return query.exec();
}


function sanitizeStudentSummary(
  student: DatabaseRecord,
): StudentSummary {
  return {
    id:
      objectIdString(
        student._id,
      ),

    studentId:
      normalizeId(
        student.studentId,
      ),

    dashboardStudentId:
      normalizeId(
        student.dashboardStudentId,
      ),

    applicationId:
      normalizeId(
        student.applicationId,
      ),

    fullName:
      cleanString(
        student.fullName,
      ),

    email:
      normalizeEmail(
        student.email,
      ),

    phone:
      cleanString(
        student.phone,
      ),

    applicationStatus:
      cleanString(
        student.applicationStatus,
      ),

    adminApprovalStatus:
      cleanString(
        student.adminApprovalStatus,
      ),

    assessmentStatus:
      cleanString(
        student.assessmentStatus,
      ),

    resultStatus:
      cleanString(
        student.resultStatus,
      ),

    internshipStatus:
      cleanString(
        student.internshipStatus,
      ),

    internshipPlan:
      cleanString(
        student.internshipPlan,
      ),

    internshipTrack:
      cleanString(
        student.internshipTrack,
      ),

    paymentStatus:
      cleanString(
        student.paymentStatus,
      ),

    paymentAmount:
      numberValue(
        student.paymentAmount,
      ),

    studentOpsApprovalStatus:
      cleanString(
        student.studentOpsApprovalStatus,
      ),

    studentOpsStatus:
      cleanString(
        student.studentOpsStatus,
      ),

    dashboardStatus:
      cleanString(
        student.dashboardStatus,
      ),

    dashboardLoginEnabled:
      booleanValue(
        student.dashboardLoginEnabled,
      ),

    dashboardCredentialsGenerated:
      booleanValue(
        student.dashboardCredentialsGenerated,
      ),

    learningStatus:
      cleanString(
        student.learningStatus,
      ),

    taskCompletionPercentage:
      numberValue(
        student.taskCompletionPercentage,
      ),

    learningProgressPercentage:
      numberValue(
        student.learningProgressPercentage,
      ),

    attendancePercentage:
      numberValue(
        student.attendancePercentage,
      ),

    weeklyAssessmentStatus:
      cleanString(
        student.weeklyAssessmentStatus,
      ),

    saturdayAssessmentStatus:
      cleanString(
        student.saturdayAssessmentStatus,
      ),

    projectStatus:
      cleanString(
        student.projectStatus,
      ),

    projectCompletionPercentage:
      numberValue(
        student.projectCompletionPercentage,
      ),

    certificateStatus:
      cleanString(
        student.certificateStatus,
      ),

    certificateId:
      cleanString(
        student.certificateId,
      ),

    createdAt:
      dateOrNull(
        student.createdAt,
      ) || undefined,

    updatedAt:
      dateOrNull(
        student.updatedAt,
      ) || undefined,
  };
}


export async function getStudent(
  studentId: string,
): Promise<
  ServiceResult<StudentSummary>
> {
  try {
    await ensureDatabase();

    const id =
      assertNonEmpty(
        studentId,
        "Student ID",
      );

    const student =
      await findStudentById(id);

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    return {
      success: true,
      message:
        "Student loaded successfully.",
      data:
        sanitizeStudentSummary(
          student.toObject(),
        ),
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] getStudent",
      error,
    );
  }
}


export async function getStudentByApplicationId(
  applicationId: string,
): Promise<
  ServiceResult<StudentSummary>
> {
  try {
    await ensureDatabase();

    const id =
      assertNonEmpty(
        applicationId,
        "Application ID",
      );

    const student =
      await StudentModel.findOne({
        applicationId:
          normalizeId(id),
      }).exec();

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found for this application.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    return {
      success: true,
      message:
        "Student loaded successfully.",
      data:
        sanitizeStudentSummary(
          student.toObject(),
        ),
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] getStudentByApplicationId",
      error,
    );
  }
}


export async function listStudents(
  input?: {
    applicationStatus?: string;
    assessmentStatus?: string;
    internshipStatus?: string;
    paymentStatus?: string;
    studentOpsApprovalStatus?: string;
    studentOpsStatus?: string;
    dashboardStatus?: string;
    search?: string;
    page?: number;
    limit?: number;
  },
): Promise<
  ServiceResult<{
    students: StudentSummary[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>
> {
  try {
    await ensureDatabase();

    const page =
      Math.max(
        1,
        Math.floor(
          numberValue(
            input?.page,
            1,
          ),
        ),
      );

    const limit =
      Math.min(
        100,
        Math.max(
          1,
          Math.floor(
            numberValue(
              input?.limit,
              25,
            ),
          ),
        ),
      );

    const filter:
      Record<string, unknown> =
      {};

    const fields = [
      "applicationStatus",
      "assessmentStatus",
      "internshipStatus",
      "paymentStatus",
      "studentOpsApprovalStatus",
      "studentOpsStatus",
      "dashboardStatus",
    ] as const;

    for (
      const field of fields
    ) {
      const value =
        cleanString(
          input?.[field],
        );

      if (value) {
        filter[field] =
          value;
      }
    }

    const search =
      cleanString(
        input?.search,
      );

    if (search) {
      const escaped =
        search.slice(0, 120).replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&",
        );

      const regex =
        new RegExp(
          escaped,
          "i",
        );

      filter.$or = [
        { studentId: regex },
        {
          dashboardStudentId:
            regex,
        },
        { applicationId: regex },
        { fullName: regex },
        { email: regex },
        { phone: regex },
        {
          internshipTrack:
            regex,
        },
      ];
    }

    const skip =
      (page - 1) *
      limit;

    const [
      students,
      total,
    ] = await Promise.all([
      StudentModel.find(
        filter,
      )
        .sort({
          createdAt: -1,
        })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),

      StudentModel.countDocuments(
        filter,
      ).exec(),
    ]);

    return {
      success: true,
      message:
        "Students loaded successfully.",
      data: {
        students:
          students.map(
            (student: DatabaseRecord) =>
              sanitizeStudentSummary(
                student,
              ),
          ),

        total,

        page,

        limit,

        totalPages:
          Math.ceil(
            total / limit,
          ),
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] listStudents",
      error,
    );
  }
}


export async function approveApplication(
  input: ApproveApplicationInput,
): Promise<ServiceResult> {
  let session:
    | ClientSession
    | null = null;

  try {
    assertMainAdminRole(
      input.actor,
    );

    const applicationId =
      assertNonEmpty(
        input.applicationId,
        "Application ID",
      );

    await ensureDatabase();

    if (!/^[a-fA-F0-9]{24}$/.test(input.actor.id)) {
      throw new StudentServiceError("UNAUTHORIZED", "Invalid administrator identity.", 401);
    }

    session =
      await StudentModel.db.startSession();

    const temporaryPassword =
      generateSecurePassword(
        MAIN_PASSWORD_LENGTH,
      );

    const passwordHash =
      await hashPassword(
        temporaryPassword,
      );

    let createdStudentId = "";
    let createdApplicantId = "";
    let credentialExpiry: Date | undefined;

    let studentEmail = "";

    let studentName = "";

    let internshipTrack = "";

    await session.withTransaction(
      async () => {
        const admin = await AdminModel.findOne({ _id: input.actor.id, isActive: true, isEmailVerified: true, role: { $in: ["Super Admin", "Admin", "HR"] }, "permissions.applications": true }).select("_id role").session(session).exec();
        if (!admin || admin.role !== input.actor.role) {
          throw new StudentServiceError("FORBIDDEN", "Main Admin application permission is required.", 403);
        }

        const application =
          await ApplicationModel.findOne({
            applicationId:
              normalizeId(
                applicationId,
              ),
          })
            .session(session)
            .exec();

        if (!application) {
          throw new StudentServiceError(
            "APPLICATION_NOT_FOUND",
            "Application was not found.",
            404,
          );
        }

        if (
          application.status ===
          "approved"
        ) {
          throw new StudentServiceError(
            "APPLICATION_ALREADY_APPROVED",
            "Application is already approved.",
            409,
          );
        }

        if (
          application.status ===
          "rejected"
        ) {
          throw new StudentServiceError(
            "APPLICATION_REJECTED",
            "A rejected application cannot be approved directly.",
            409,
          );
        }

        if (
          application.emailVerified !==
          true
        ) {
          throw new StudentServiceError(
            "EMAIL_NOT_VERIFIED",
            "Student email must be verified before approval.",
            403,
          );
        }

        if (!["pending", "under_review"].includes(application.status)) {
          throw new StudentServiceError("INVALID_APPLICATION_STATE", "Application cannot be approved in its current state.", 409);
        }
        if (application.consentTerms !== true || application.consentPrivacy !== true || application.consentDeclaration !== true) {
          throw new StudentServiceError("CONSENT_REQUIRED", "Required application consent is missing.", 403);
        }
        if (![application.fullName, application.email, application.phone, application.collegeUniversity, application.course, application.branchStream, application.internshipTrack].every(value => cleanString(value).length > 0)) {
          throw new StudentServiceError("INVALID_APPLICATION_PROFILE", "Required application profile fields are missing.", 400);
        }

        const profileFields = [
          ["fullName", cleanString(application.fullName), 2, 120],
          ["email", normalizeEmail(application.email), 3, 254],
          ["phone", cleanString(application.phone).replace(/[\s()-]/g, ""), 7, 16],
          ["collegeUniversity", cleanString(application.collegeUniversity), 1, 200],
          ["course", cleanString(application.course), 1, 120],
          ["branchStream", cleanString(application.branchStream), 1, 120],
          ["graduationYear", cleanString(application.graduationYear), 0, 50],
          ["internshipTrack", cleanString(application.internshipTrack), 1, 150],
        ] as const;
        const invalidFields = profileFields.filter(([, value, min, max]) => value.length < min || value.length > max).map(([field]) => field);
        if (invalidFields.length || !/^\+?[0-9]{7,15}$/.test(profileFields[2][1]) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profileFields[1][1])) {
          throw new StudentServiceError("INVALID_APPLICATION_PROFILE", "Application profile does not satisfy student account requirements. Review name, email, phone, institution, course, branch, year and domain.", 400);
        }
        const verifiedAt = dateOrNull(application.emailVerifiedAt);
        if (!verifiedAt || verifiedAt > new Date()) throw new StudentServiceError("EMAIL_VERIFICATION_EVIDENCE_REQUIRED", "Valid email verification evidence is required before approval.", 409);
        const existing =
          await StudentModel.findOne({
            $or: [
              {
                applicationId:
                  application.applicationId,
              },
              {
                email:
                  normalizeEmail(
                    application.email,
                  ),
              },
            ],
          })
            .session(session)
            .exec();

        if (existing) {
          throw new StudentServiceError(
            "STUDENT_ALREADY_EXISTS",
            "A student account already exists for this application.",
            409,
          );
        }

        const studentId =
          await generateUniqueStudentId(
            session,
          );

        const now =
          new Date();

        const domain = cleanString(application.internshipTrack);
        const domainKey = normalizeAssessmentDomain(domain);
        const isNewFlow = application.flowVersion === 2;
        if (!isNewFlow) throw new StudentServiceError("LEGACY_APPLICATION_REVIEW_REQUIRED", "Legacy applications require reconciliation before approval.", 409);
        if (!domainKey || (isNewFlow && (normalizeAssessmentDomain(cleanString(application.internshipDomain)) !== domainKey || application.applicantAccessStatus !== "pending" || application.applicantId || application.assessmentStatus !== "not_started" || application.enrollmentReviewStatus !== "not_ready"))) {
          throw new StudentServiceError("APPLICATION_IDENTITY_CONFLICT", "Applicant domain or lifecycle requires reconciliation.", 409);
        }
        if (!["pending", "not_required", "unpaid"].includes(cleanString(application.paymentStatus)) || application.paymentId || application.paymentPaidAt || application.studentId || application.finalAccountStatus !== "not_created") {
          throw new StudentServiceError("APPLICATION_STATE_CONFLICT", "Existing enrollment or payment evidence requires reconciliation.", 409);
        }
        credentialExpiry = createExpiryDate(MAIN_CREDENTIAL_EXPIRY_DAYS, now);
        const applicantId = `CN-APP-${application._id.toString().toUpperCase()}`;
        const student =
          new StudentModel({
            ...(isNewFlow ? { flowVersion: 2, applicantId, applicationDomain: domain, applicantSessionVersion: 0 } : {}),
            applicationId:
              application.applicationId,

            fullName:
              cleanString(
                application.fullName,
              ),

            email:
              normalizeEmail(
                application.email,
              ),

            emailVerified:
              true,

            emailVerifiedAt:
              verifiedAt,

            phone:
              cleanString(
                application.phone,
              ),

            collegeName:
              cleanString(
                application.collegeUniversity,
              ),

            university:
              cleanString(
                application.collegeUniversity,
              ),

            course:
              cleanString(
                application.course,
              ),

            branchStream:
              cleanString(
                application.branchStream,
              ),

            year:
              cleanString(
                application.graduationYear,
              ),

            studentId,

            internshipTrack: cleanString(application.internshipTrack),

            loginPasswordHash:
              passwordHash,

            credentialsGenerated:
              true,

            credentialsGeneratedAt:
              now,

            credentialsExpiresAt:
              credentialExpiry,

            loginEnabled:
              true,

            loginEnabledAt:
              now,

            mustChangePassword:
              true,

            accountLocked:
              false,

            loginAttempts:
              0,

            applicationStatus:
              "approved",

            assessmentStatus:
              "not-started",

            assessmentScore: null,
            assessmentAttemptCount: 0,
            assessmentPassingScore:
              DEFAULT_PASSING_SCORE,

            resultStatus:
              "pending",

            internshipApplicationAllowed:
              false,

            internshipStatus:
              "locked",

            paymentStatus:
              "unpaid",

            paymentAmount:
              0,

            paymentCurrency:
              "INR",

            adminApprovalStatus:
              "approved",

            adminApprovedBy:
              admin._id,

            adminApprovedAt:
              now,

            adminReviewedAt:
              now,

            approvedAt:
              now,

            studentOpsApprovalStatus:
              "pending",

            studentOpsStatus:
              "not-ready",

            dashboardCredentialsGenerated:
              false,

            dashboardLoginEnabled:
              false,

            dashboardStatus:
              "locked",

            dashboardMustChangePassword:
              true,

            dashboardLoginAttempts:
              0,

            dashboardAccountLocked:
              false,

            learningStatus:
              "not-started",

            currentLearningDay:
              0,

            completedLearningDays:
              0,

            taskCompletionPercentage:
              0,

            learningProgressPercentage:
              0,

            attendancePercentage:
              0,

            dailyCodingProblemsCompleted:
              0,

            dailyTasksCompleted:
              0,

            projectCompletionPercentage:
              0,

            weeklyAssessmentStatus:
              "locked",

            saturdayAssessmentStatus:
              "locked",

            projectStatus:
              "not-started",

            certificateStatus:
              "not-eligible",

            certificateId:
              "",

            applicationApprovalEmailSent:
              false,

            dashboardCredentialsEmailSent:
              false,

            consentTerms:
              application.consentTerms,

            consentPrivacy:
              application.consentPrivacy,

            consentDeclaration:
              application.consentDeclaration,

            consentAcceptedAt:
              now,

            notes:
              "",
          });

        await student.save({
          session,
        });

        const updated = await ApplicationModel.updateOne(
          { _id: application._id, updatedAt: application.updatedAt, status: { $in: ["pending", "under_review"] }, emailVerified: true, consentTerms: true, consentPrivacy: true, consentDeclaration: true },
          { $set: { status: "approved", studentId, ...(isNewFlow ? { applicantId, applicantAccessStatus: "active", applicantCredentialsIssuedAt: now, applicantCredentialsExpiresAt: credentialExpiry, approvedBy: admin._id, approvedAt: now, internshipDomain: domain, enrollmentReviewStatus: "not_ready", finalAccountStatus: "not_created" } : {}) } },
          { session: session ?? undefined, runValidators: true },
        ).exec();
        if (updated.matchedCount !== 1) {
          throw new StudentServiceError("APPLICATION_CONFLICT", "Application changed during approval. Refresh and retry.", 409);
        }

        createdStudentId =
          studentId;
        createdApplicantId = applicantId;

        studentEmail =
          normalizeEmail(
            application.email,
          );

        studentName =
          cleanString(
            application.fullName,
          );

        internshipTrack =
          cleanString(
            application.internshipTrack,
          );
      },
    );

    try {
      const approvedStudent = await StudentModel.findOne({
        studentId: createdStudentId,
      }).exec();

      if (approvedStudent) {
        await syncStudentOperationsRecord(approvedStudent.toObject());
      }
    } catch (syncError) {
      console.error(
        "[StudentService] Initial Student Operations mirror sync failed:",
        { name: syncError instanceof Error ? syncError.name : "UnknownError" },
      );
    }

    if (
      input.sendCredentials !==
      false
    ) {
      try {
        await sendMainCredentialsEmail({
          email:
            studentEmail,

          name:
            studentName,

          studentId:
            createdApplicantId,

          password:
            temporaryPassword,

          internship:
            internshipTrack,
          expiresAt: credentialExpiry,
        });

        await StudentModel.updateOne(
          {
            studentId:
              createdStudentId,
          },
          {
            $set: {
              applicationApprovalEmailSent:
                true,

              applicationApprovalEmailSentAt:
                new Date(),
            },
          },
        ).exec();

        return {
          success: true,
          message:
            "Application approved. Main student credentials were generated and emailed successfully.",
          code:
            "STUDENT_CREATED",
          data: {
            studentId:
              createdStudentId,
            applicantId: createdApplicantId,

            credentialsGenerated:
              true,

            credentialsSent:
              true,
          },
        };
      } catch (emailError) {
        console.error(
          "[StudentService] Main credentials email failed:",
          credentialEmailDiagnostic(emailError),
        );

        return {
          success: true,
          message:
            "Application approved and student account created, but the credential email failed. Use Resend Credentials.",
          code:
            "CREDENTIAL_EMAIL_FAILED",
          data: {
            studentId:
              createdStudentId,
            applicantId: createdApplicantId,

            credentialsGenerated:
              true,

            credentialsSent:
              false,
          },
        };
      }
    }

    return {
      success: true,
      message:
        "Application approved and student account created successfully.",
      code:
        "STUDENT_CREATED",
      data: {
        studentId:
          createdStudentId,
        applicantId: createdApplicantId,

        credentialsGenerated:
          true,

        credentialsSent:
          false,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] approveApplication",
      error,
    );
  } finally {
    if (session) {
      await session.endSession().catch(() => undefined);
    }
  }
}


export async function rejectApplication(
  input: RejectApplicationInput,
): Promise<ServiceResult> {
  try {
    assertMainAdminRole(
      input.actor,
    );

    const applicationId =
      assertNonEmpty(
        input.applicationId,
        "Application ID",
      );

    const reason =
      assertReason(
        input.reason,
      );

    await ensureDatabase();
    const actorRole = input.actor.role as "Admin" | "Super Admin" | "HR";
    const authorizedAdmin = /^[a-fA-F0-9]{24}$/.test(input.actor.id) ? await AdminModel.exists({ _id: input.actor.id, role: actorRole, isActive: true, isEmailVerified: true, "permissions.applications": true }) : null;
    if (!authorizedAdmin) throw new StudentServiceError("FORBIDDEN", "Current Main Admin permission is required.", 403);

    const application =
      await ApplicationModel.findOne({
        applicationId:
          normalizeId(
            applicationId,
          ),
      }).exec();

    if (!application) {
      return {
        success: false,
        message:
          "Application was not found.",
        code:
          "APPLICATION_NOT_FOUND",
      };
    }

    if (
      application.status ===
      "approved"
    ) {
      return {
        success: false,
        message:
          "An approved application cannot be rejected.",
        code:
          "APPLICATION_ALREADY_APPROVED",
      };
    }

    application.status =
      "rejected";

    await application.save();

    return {
      success: true,
      message:
        "Application rejected successfully.",
      code:
        "APPLICATION_REJECTED",
      data: {
        applicationId:
          application.applicationId,

        status:
          application.status,

        rejectionReason:
          reason,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] rejectApplication",
      error,
    );
  }
}


export async function resendCredentials(
  input: ResendCredentialsInput,
): Promise<ServiceResult> {
  try {
    assertMainAdminRole(
      input.actor,
    );

    const studentId =
      assertNonEmpty(
        input.studentId,
        "Student ID",
      );

    await ensureDatabase();
    const authorizedAdmin = /^[a-fA-F0-9]{24}$/.test(input.actor.id) ? await AdminModel.exists({ _id: input.actor.id, role: input.actor.role as "Super Admin" | "Admin" | "HR", isActive: true, isEmailVerified: true, "permissions.applications": true }) : null;
    if (!authorizedAdmin) throw new StudentServiceError("FORBIDDEN", "Current Main Admin permission is required.", 403);

    const student =
      await StudentModel.findOne({
        $or: [{ studentId: normalizeId(studentId) }, { applicantId: normalizeId(studentId) }],
      })
        .select(
          "+loginPasswordHash",
        )
        .exec();

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    if (
      !isStatus(
        student.applicationStatus,
        "approved",
      )
    ) {
      return {
        success: false,
        message:
          "Student application is not approved.",
        code:
          "APPLICATION_NOT_APPROVED",
      };
    }

    const now = new Date();
    const expiry = dateOrNull(student.credentialsExpiresAt);
    const issuedAt = dateOrNull(student.credentialsGeneratedAt);
    if (!issuedAt || !expiry || expiry.getTime() !== createExpiryDate(MAIN_CREDENTIAL_EXPIRY_DAYS, issuedAt).getTime()) throw new StudentServiceError("CREDENTIAL_EXPIRY_CONFLICT", "Original applicant credential validity requires reconciliation.", 409);
    if (student.flowVersion !== 2 || !student.applicantId || !expiry || expiry <= now || student.initialCredentialsRevokedAt || student.journeyExpired || student.internshipSelectionWindowExpired || student.paymentStatus === "paid" || student.resultStatus === "failed" || student.loginEnabled !== true || student.isActive === false || (student.resultStatus === "passed" && ensureInternshipSelectionDeadline(student) <= now)) {
      throw new StudentServiceError("CREDENTIAL_REISSUE_NOT_ALLOWED", "Expired or completed applicant access cannot be reopened.", 409);
    }
    const temporaryPassword = generateSecurePassword(MAIN_PASSWORD_LENGTH);
    const passwordHash = await hashPassword(temporaryPassword);
    const rotated = await StudentModel.updateOne({
      _id: student._id, updatedAt: student.updatedAt, flowVersion: 2,
      credentialsExpiresAt: { $eq: expiry, $gt: new Date() }, loginEnabled: true,
      initialCredentialsRevokedAt: null, journeyExpired: { $ne: true },
      paymentStatus: { $ne: "paid" }
    }, { $set: {
      loginPasswordHash: passwordHash, mustChangePassword: true,
      passwordChangedAt: null, loginAttempts: 0, accountLocked: false,
      lockedUntil: null, applicationApprovalEmailSent: false,
      applicationApprovalEmailSentAt: null
    }, $inc: { applicantSessionVersion: 1 } }, { runValidators: true }).exec();
    if (rotated.matchedCount !== 1) throw new StudentServiceError("CREDENTIAL_CONFLICT", "Applicant access changed. Refresh and retry.", 409);

    try {
      await sendMainCredentialsEmail({
        email:
          normalizeEmail(
            student.email,
          ),

        name:
          cleanString(
            student.fullName,
          ),

        studentId:
          normalizeId(student.applicantId),

        password:
          temporaryPassword,

        internship:
          cleanString(
            student.internshipTrack,
          ),
        expiresAt: expiry,
      });

      const delivered = await StudentModel.updateOne({ _id: student._id, loginPasswordHash: passwordHash }, { $set: { applicationApprovalEmailSent: true, applicationApprovalEmailSentAt: new Date() } }).exec();
      if (delivered.matchedCount !== 1) throw new StudentServiceError("CREDENTIAL_CONFLICT", "Applicant credentials changed during delivery.", 409);

      return {
        success: true,
        message:
          "Main student credentials regenerated and emailed successfully.",
        code:
          "CREDENTIALS_RESENT",
        data: {
          studentId:
            student.studentId,

          credentialsSent:
            true,
        },
      };
    } catch (emailError) {
      console.error(
        "[StudentService] Credential email failed:",
          credentialEmailDiagnostic(emailError),
      );

      return {
        success: true,
        message:
          "Credentials were regenerated but the email could not be sent.",
        code:
          "CREDENTIAL_EMAIL_FAILED",
        data: {
          studentId:
            student.studentId,

          credentialsSent:
            false,
        },
      };
    }
  } catch (error) {
    return handleServiceError(
      "[StudentService] resendCredentials",
      error,
    );
  }
}


export async function startAssessment(
  studentId: string,
): Promise<ServiceResult> {
  try {
    await ensureDatabase();

    const id =
      assertNonEmpty(
        studentId,
        "Student ID",
      );

    const student =
      await findStudentById(id);

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    if (
      !isStatus(student.applicationStatus, "approved") ||
      !isStatus(student.adminApprovalStatus, "approved")
    ) {
      return {
        success: false,
        message: "Main Admin application approval is required.",
        code: "APPLICATION_NOT_APPROVED",
      };
    }

    if (!canStudentAccessInitialPortal(student) || (student.flowVersion === 2 && (!dateOrNull(student.credentialsExpiresAt) || dateOrNull(student.credentialsExpiresAt)!.getTime() <= Date.now()))) {
      return {
        success: false,
        message:
          "Student login is not enabled.",
        code:
          "LOGIN_NOT_ENABLED",
      };
    }

    if (
      !isStatus(
        student.assessmentStatus,
        "not-started",
      )
    ) {
      return {
        success: false,
        message:
          "Assessment cannot be started in the current state.",
        code:
          "ASSESSMENT_NOT_AVAILABLE",
      };
    }

    student.assessmentStatus =
      "in-progress";

    student.assessmentStartedAt =
      new Date();

    student.assessmentAttemptCount =
      numberValue(
        student.assessmentAttemptCount,
      ) + 1;

    await student.save();

    return {
      success: true,
      message:
        "Assessment started successfully.",
      code:
        "ASSESSMENT_STARTED",
      data: {
        studentId:
          student.studentId,

        assessmentStatus:
          student.assessmentStatus,

        assessmentAttemptCount:
          student.assessmentAttemptCount,

        assessmentStartedAt:
          student.assessmentStartedAt,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] startAssessment",
      error,
    );
  }
}


export async function submitAssessmentResult(
  input: AssessmentResultInput,
): Promise<ServiceResult> {
  try {
    await ensureDatabase();

    const studentId =
      assertNonEmpty(
        input.studentId,
        "Student ID",
      );

    const score =
      assertScore(
        input.score,
      );

    const student =
      await findStudentById(
        studentId,
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    if (
      !isStatus(student.applicationStatus, "approved") ||
      !isStatus(student.adminApprovalStatus, "approved")
    ) {
      return {
        success: false,
        message: "Main Admin application approval is required.",
        code: "APPLICATION_NOT_APPROVED",
      };
    }

    if (
      !isStatus(
        student.assessmentStatus,
        "in-progress",
        "submitted",
        "evaluated",
        "passed",
        "failed",
      )
    ) {
      return {
        success: false,
        message:
          "Assessment is not currently available for result submission.",
        code:
          "ASSESSMENT_NOT_IN_PROGRESS",
      };
    }

    const passingScore = ASSESSMENT_CONSTANTS.PASSING_MARKS;
    const Attempt = await getAssessmentAttemptModel();
    const attempt = await Attempt.findOne({ studentId: student._id, ...(student.flowVersion === 2 ? { _id: student.selectionAttemptId, flowVersion: 2 } : {}) }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").exec();
    const declaredAt = dateOrNull(attempt?.resultDeclaredAt);
    const passed = score >= passingScore;
    const status = passed ? "passed" : "failed";
    const normalizeDomain = (value: unknown) => cleanString(value).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
    const domain = normalizeDomain(student.internshipTrack);
    if (!Number.isSafeInteger(score) || score < 0 || score > ASSESSMENT_CONSTANTS.TOTAL_MARKS || (input.passingScore != null && input.passingScore !== passingScore) || !attempt || !hasOfficialAssessmentEvidence(attempt) || !declaredAt || declaredAt.getTime() > Date.now() || !dateOrNull(attempt.submittedAt) || attempt.totalScore !== score || attempt.status !== status || attempt.passed !== passed || !domain || domain !== normalizeDomain(attempt.domain) || attempt.mcqAnswers.reduce((sum, answer) => sum + answer.marksAwarded, 0) !== score) {
      return { success: false, message: "Official finalized assessment evidence is required.", code: "ASSESSMENT_EVIDENCE_INVALID" };
    }
    const official = getAssessmentPlanEligibility(attempt);
    const credentialDeadline = dateOrNull(student.credentialsExpiresAt);
    const deadline = official.selectionDeadline && student.flowVersion === 2 && credentialDeadline ? new Date(Math.min(official.selectionDeadline.getTime(), credentialDeadline.getTime())) : official.selectionDeadline;
    const previousDeadline = dateOrNull(student.internshipSelectionDeadlineAt);
    if (student.isActive === false || student.accountLocked === true || student.loginEnabled !== true || (student.flowVersion === 2 && (!dateOrNull(student.credentialsExpiresAt) || dateOrNull(student.credentialsExpiresAt)!.getTime() <= Date.now())) || student.journeyExpired === true || student.internshipSelectionWindowExpired === true || !isStatus(student.paymentStatus, "unpaid") || student.internshipSelectionAt || student.internshipPlanCode || student.razorpayOrderId || student.razorpayPaymentId || (passed && (!deadline || (previousDeadline && previousDeadline < deadline)))) {
      return { success: false, message: "Student lifecycle requires reconciliation.", code: "ASSESSMENT_RECORD_CONFLICT" };
    }
    const updated = await StudentModel.findOneAndUpdate({
      _id: student._id,
      updatedAt: student.updatedAt,
      applicationStatus: "approved",
      adminApprovalStatus: "approved",
      paymentStatus: "unpaid",
      internshipSelectionAt: null,
      internshipPlanCode: { $in: [null, ""] },
      razorpayOrderId: { $in: [null, ""] },
      razorpayPaymentId: { $in: [null, ""] },
      accountLocked: { $ne: true },
      isActive: { $ne: false },
      loginEnabled: true,
      journeyExpired: { $ne: true },
      internshipSelectionWindowExpired: { $ne: true },
      ...(student.flowVersion === 2 ? { credentialsExpiresAt: { $gt: new Date() } } : {}),
    }, { $set: {
      assessmentScore: score,
      assessmentPassingScore: passingScore,
      assessmentStatus: status,
      resultStatus: status,
      assessmentSubmittedAt: attempt.submittedAt,
      assessmentEvaluatedAt: dateOrNull(attempt.evaluatedAt) || declaredAt,
      resultDeclaredAt: declaredAt,
      resultVisibleAt: declaredAt,
      internshipApplicationAllowed: passed && official.eligible,
      internshipStatus: passed && official.eligible ? "available" : "locked",
      ...(passed && deadline ? { internshipSelectionWindowStartedAt: declaredAt, internshipSelectionDeadlineAt: deadline, internshipSelectionWindowExpired: official.expired, internshipSelectionExpiredAt: official.expired ? deadline : null } : {}),
    } }, { returnDocument: "after", runValidators: true }).exec();
    if (!updated) return { success: false, message: "Student lifecycle changed. Retry safely.", code: "ASSESSMENT_RECORD_CONFLICT" };

    return {
      success: true,
      message:
        passed
          ? (official.eligible ? "Assessment passed. Internship selection is now available." : "Assessment passed. The selection window has expired.")
          : "Assessment result recorded. Student did not meet the passing score.",
      code:
        passed
          ? "ASSESSMENT_PASSED"
          : "ASSESSMENT_FAILED",
      data: {
        studentId:
          updated.studentId,

        score,

        passingScore,

        assessmentStatus:
          updated.assessmentStatus,

        resultStatus:
          updated.resultStatus,

        internshipApplicationAllowed:
          updated.internshipApplicationAllowed,

        internshipStatus:
          updated.internshipStatus,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] submitAssessmentResult",
      error,
    );
  }
}


export async function selectInternship(input: SelectInternshipInput): Promise<ServiceResult> {
  try {
    const plan = getInternshipPlanByCode(input.plan);
    const internshipId = cleanString(input.internshipId).toLowerCase();
    if (!plan || !/^[a-f0-9]{24}$/.test(internshipId)) {
      throw new StudentServiceError("INVALID_INTERNSHIP_SELECTION", "A valid internship and plan are required.", 400);
    }
    const { selectInternship: selectAuthoritativeInternship } = await import("@/services/internship.service");
    return await selectAuthoritativeInternship({ studentId: assertNonEmpty(input.studentId, "Student ID"), internshipId, plan, track: assertNonEmpty(input.track, "Internship track"), startPreference: input.startPreference });
  } catch (error) {
    return handleServiceError("[StudentService] selectInternship", error);
  }
}

export async function abandonInternshipSelection(input: { studentId: string }): Promise<ServiceResult> {
  try {
    await ensureDatabase();
    const session = await StudentModel.db.startSession();
    try {
    return await session.withTransaction(async (): Promise<ServiceResult> => {
    const student = await findStudentById(assertNonEmpty(input.studentId, "Student ID"), session);
    if (!student) throw new StudentServiceError("STUDENT_NOT_FOUND", "Student account was not found.", 404);
    const deadline = ensureInternshipSelectionDeadline(student);
    const now = new Date();
    const credentialsDeadline = dateOrNull(student.credentialsExpiresAt);
    const journeyDeadline = dateOrNull(student.journeyExpiresAt);
    if (student.flowVersion === 2 && (!credentialsDeadline || credentialsDeadline <= now || (student.journeyExpiresAt != null && (!journeyDeadline || journeyDeadline <= now)))) throw new StudentServiceError("SELECTION_WINDOW_EXPIRED", "Applicant access has expired.", 409);
    if (deadline <= now || student.studentOpsApprovalStatus !== "pending" || student.dashboardLoginEnabled === true || student.dashboardCredentialsGenerated === true || !canStudentAccessInitialPortal(student, now) || student.paymentReconciliationRequired || !isStatus(student.paymentStatus, "unpaid", "pending", "failed", "expired") || student.razorpayPaymentId || student.paymentVerifiedAt || student.paymentCompletedAt || student.paymentRefundedAt) {
      throw new StudentServiceError("SELECTION_NOT_REPLACEABLE", "The current selection cannot be released.", 409);
    }
    const orderId = cleanString(student.razorpayOrderId);
    const groupId = cleanString(student.paymentAttemptGroupId);
    if (orderId || groupId) {
      if (!orderId || !groupId) throw new StudentServiceError("PAYMENT_ORDER_CONFLICT", "Checkout identity requires reconciliation.", 409);
      const records = await Payment.find({ orderId }).limit(2).session(session).maxTimeMS(8000).lean().exec();
      const ledger = records[0];
      if (records.length !== 1 || !ledger || (ledger.studentId !== student.studentId && ledger.studentId !== objectIdString(student._id)) || ledger.applicationId !== student.applicationId || ledger.attemptGroupId !== groupId || normalizeEmail(ledger.email) !== normalizeEmail(student.email) || String(ledger.internshipId) !== String(student.internshipId) || !hasClosedUnpaidCheckoutEvidence(ledger, now) || !dateOrNull(ledger.gatewayClosureCheckedAt) || dateOrNull(ledger.gatewayClosureCheckedAt)!.getTime() > now.getTime() || now.getTime() - dateOrNull(ledger.gatewayClosureCheckedAt)!.getTime() > 60000) {
        throw new StudentServiceError("PAYMENT_ORDER_ALREADY_CREATED", "Verified unpaid checkout closure is required before selecting another plan.", 409);
      }
    }
    if (student.flowVersion === 2) {
      const applications = await ApplicationModel.find({ applicationId: student.applicationId, flowVersion: 2 }).limit(2).session(session).exec();
      const application = applications[0];
      const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain || student.selectionAssessmentDomain));
      if (applications.length !== 1 || !application || !domain || application.status !== "approved" || application.emailVerified !== true || application.applicantAccessStatus !== "active" || application.applicantId !== student.applicantId || application.studentId !== student.studentId || normalizeEmail(application.email) !== normalizeEmail(student.email) || String(application.approvedBy) !== String(student.adminApprovedBy) || normalizeAssessmentDomain(cleanString(application.internshipDomain)) !== domain || application.assessmentStatus !== "passed" || String(application.selectionAttemptId) !== String(student.selectionAttemptId) || String(application.selectionAssessmentId) !== String(student.selectionAssessmentId) || application.selectionAssessmentMarks !== student.assessmentScore || application.selectionPassingMarks !== student.assessmentPassingScore || dateOrNull(application.selectionCompletedAt)?.getTime() !== dateOrNull(student.resultDeclaredAt)?.getTime() || application.paymentStatus === "paid" || application.paymentId || application.paymentPaidAt || application.enrollmentReviewStatus !== "not_ready" || String(application.internshipId ?? "") !== String(student.internshipId ?? "") || (application.planCode ?? "") !== (student.internshipPlanCode ?? "")) {
        throw new StudentServiceError("APPLICATION_SELECTION_SYNC_REQUIRED", "Application selection requires reconciliation.", 409);
      }
      const released = await ApplicationModel.updateOne({ _id: application._id, updatedAt: application.updatedAt, paymentStatus: { $ne: "paid" }, paymentId: { $in: [null, ""] }, enrollmentReviewStatus: "not_ready" }, { $unset: { internshipId: 1, internshipTitle: 1, planCode: 1, selectedDuration: 1, durationMonths: 1, price: 1, priceInPaise: 1, planSelectedAt: 1 }, $set: { paymentStatus: "pending" } }, { session, runValidators: true }).exec();
      if (released.matchedCount !== 1) throw new StudentServiceError("APPLICATION_SELECTION_SYNC_REQUIRED", "Application changed during checkout release.", 409);
    }
    const atomicFilter: Record<string, unknown> = { _id: student._id, updatedAt: student.updatedAt, internshipSelectionDeadlineAt: { $gt: now }, ...(student.flowVersion === 2 ? { credentialsExpiresAt: { $gt: now }, initialCredentialsRevokedAt: null } : {}), studentOpsApprovalStatus: "pending", dashboardLoginEnabled: { $ne: true }, dashboardCredentialsGenerated: { $ne: true }, paymentStatus: { $in: ["unpaid", "pending", "failed", "expired"] }, paymentReconciliationRequired: { $ne: true }, razorpayPaymentId: { $in: [null, ""] } };
    const updated = await StudentModel.findOneAndUpdate(atomicFilter, { $set: {
      internshipId: "", internshipPlan: "", internshipPlanCode: "", internshipDurationMonths: 0, internshipDurationDays: 0, internshipSelectionAt: null, internshipStatus: "available", paymentStatus: "unpaid", paymentAmount: 0, razorpayOrderId: "", paymentAttemptGroupId: "", razorpayCheckoutCreatedAt: null, razorpayCheckoutExpiresAt: null, paymentExpiredAt: null, checkoutLifecycleStatus: orderId ? "superseded" : "none", checkoutClosedAt: orderId ? now : null, checkoutCloseReason: orderId ? "Verified unpaid checkout released" : "", checkoutRetryAuthorizedAt: null, checkoutRetryAuthorizedRevision: null, internshipPlanChangedAt: now
    }, $inc: { checkoutRevision: 1, internshipPlanRevision: 1 } }, { returnDocument: "after", runValidators: true, session }).exec();
    if (!updated) throw new StudentServiceError("SELECTION_CONFLICT", "Selection changed. Refresh and retry.", 409);
    return { success: true, code: "INTERNSHIP_SELECTION_RELEASED", message: "Select another plan within the original deadline.", data: { expired: false, selectionDeadlineAt: deadline, paymentStatus: "unpaid" } };
    });
    } finally {
      await session.endSession();
    }
  } catch (error) {
    return handleServiceError("[StudentService] abandonInternshipSelection", error);
  }
}

export async function markPaymentPending(
  input: {
    studentId: string;
    razorpayOrderId: string;
    amount: number;
    currency?: string;
  },
): Promise<ServiceResult> {
  try {
    await ensureDatabase();

    const studentId = assertNonEmpty(input.studentId, "Student ID");
    const orderId = assertNonEmpty(input.razorpayOrderId, "Razorpay Order ID");
    if (!/^order_[A-Za-z0-9]+$/.test(orderId)) {
      return { success: false, message: "Invalid Razorpay order ID.", code: "INVALID_PAYMENT_ORDER" };
    }
    const amount = numberValue(input.amount, -1);
    const currency = cleanString(input.currency).toUpperCase() || "INR";

    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return {
        success: false,
        message: "Invalid payment amount.",
        code: "INVALID_PAYMENT_AMOUNT",
      };
    }

    if (currency !== "INR") {
      return {
        success: false,
        message: "Only INR payments are supported.",
        code: "PAYMENT_CURRENCY_UNSUPPORTED",
      };
    }

    const student = await findStudentById(studentId);

    if (!student) {
      return {
        success: false,
        message: "Student account was not found.",
        code: "STUDENT_NOT_FOUND",
      };
    }

    if (
      !isStatus(student.applicationStatus, "approved") ||
      !isStatus(student.adminApprovalStatus, "approved") ||
      !isStatus(student.assessmentStatus, "passed", "evaluated") ||
      !isStatus(student.resultStatus, "passed") ||
      student.internshipApplicationAllowed !== true ||
      student.loginEnabled !== true ||
      student.accountLocked === true ||
      student.journeyExpired === true ||
      student.emailVerified !== true
    ) {
      return {
        success: false,
        message: "Payment requires verified email, active student login, Main Admin approval, a passed assessment, and an active internship selection.",
        code: "PAYMENT_NOT_ELIGIBLE",
      };
    }

    if (!isStatus(student.internshipStatus, "payment-pending")) {
      return {
        success: false,
        message: "Student is not currently waiting for payment.",
        code: "PAYMENT_NOT_ALLOWED",
      };
    }

    const selectedPlan = normalizeInternshipPlan(student.internshipPlanCode || student.internshipPlan);

    if (!selectedPlan) {
      return {
        success: false,
        message: "A valid internship plan must be selected before payment.",
        code: "INTERNSHIP_PLAN_REQUIRED",
      };
    }

    const officialPlan = INTERNSHIP_PLANS[selectedPlan];

    if (
      amount !== officialPlan.amount ||
      numberValue(student.paymentAmount, -1) !== officialPlan.amount ||
      cleanString(student.paymentCurrency).toUpperCase() !== officialPlan.currency ||
      currency !== officialPlan.currency
    ) {
      return {
        success: false,
        message: "Payment amount or currency does not match the official internship plan.",
        code: "PAYMENT_PLAN_MISMATCH",
      };
    }

    if (
      isStatus(student.paymentStatus, "paid") ||
      isStatus(student.paymentStatus, "refunded")
    ) {
      return {
        success: false,
        message: "This payment is already completed or refunded and cannot be replaced.",
        code: isStatus(student.paymentStatus, "paid") ? "PAYMENT_ALREADY_VERIFIED" : "PAYMENT_REFUNDED",
      };
    }

    if (!/^[a-f0-9]{24}$/.test(cleanString(student.internshipId)) || !canStudentAccessInitialPortal(student) || student.paymentReconciliationRequired || student.razorpayPaymentId) throw new StudentServiceError("PAYMENT_NOT_ELIGIBLE", "Checkout is not available.", 409);
    const existingOrderId = cleanString(student.razorpayOrderId);

    if (existingOrderId && existingOrderId !== orderId) {
      return {
        success: false,
        message: "A different Razorpay order is already linked to this student. Reconcile that order before creating another.",
        code: "PAYMENT_ORDER_CONFLICT",
      };
    }

    if (!existingOrderId) {
      const selectionDeadline = ensureInternshipSelectionDeadline(student);
      const now = new Date();

      if (
        student.internshipSelectionWindowExpired === true ||
        selectionDeadline.getTime() <= now.getTime()
      ) {
        expireUnpaidSelectionJourney(student, now);
        await student.save();

        return {
          success: false,
          message: "The 72-hour selection/payment window has expired. A new payment order cannot be created.",
          code: "INTERNSHIP_SELECTION_WINDOW_EXPIRED",
        };
      }
    }

    const updatedStudent = await StudentModel.findOneAndUpdate(
      {
        _id: student._id,
        updatedAt: student.updatedAt,
        paymentReconciliationRequired: { $ne: true },
        internshipSelectionDeadlineAt: { $gt: new Date() },
        paymentStatus: { $nin: ["paid", "refunded"] },
        internshipStatus: "payment-pending",
        applicationStatus: "approved",
        adminApprovalStatus: "approved",
        assessmentStatus: { $in: ["passed", "evaluated"] },
        resultStatus: "passed",
        internshipApplicationAllowed: true,
        loginEnabled: true,
        accountLocked: { $ne: true },
        journeyExpired: { $ne: true },
        emailVerified: true,
        paymentAmount: officialPlan.amount,
        paymentCurrency: officialPlan.currency,
        internshipPlanCode: getInternshipPlanCode(selectedPlan),
        $and: [
          {
            $or: [
              { razorpayOrderId: orderId },
              { razorpayOrderId: { $exists: false } },
              { razorpayOrderId: null },
              { razorpayOrderId: "" },
            ],
          },
        ],
      },
      {
        $set: {
          checkoutLifecycleStatus: "pending",
          checkoutClosedAt: null,
          checkoutCloseReason: "",
          razorpayCheckoutCreatedAt: dateOrNull(student.razorpayCheckoutCreatedAt) || new Date(),
          razorpayOrderId: orderId,
          internshipPlanCode: getInternshipPlanCode(selectedPlan),
          paymentCurrency: officialPlan.currency,
          paymentAttemptGroupId: cleanString(student.paymentAttemptGroupId) || crypto.randomUUID(),
          razorpayCheckoutExpiresAt: dateOrNull(student.razorpayCheckoutExpiresAt) || new Date(Math.min(Date.now() + 10 * 60 * 1000, ensureInternshipSelectionDeadline(student).getTime())),
          paymentExpiredAt: null,
          paymentStatus: "pending",
          paymentAmount: officialPlan.amount,
          studentOpsStatus: "not-ready",
          studentOpsApprovalStatus: "pending",
          dashboardStatus: "locked",
          dashboardLoginEnabled: false,
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
        context: "query",
      },
    ).exec();

    if (!updatedStudent) {
      return {
        success: false,
        message: "The payment order could not be linked because the student payment state changed. Reconcile the existing Razorpay order before retrying.",
        code: "PAYMENT_ORDER_LINK_CONFLICT",
      };
    }

    return {
      success: true,
      message: "Payment order recorded successfully.",
      code: "PAYMENT_PENDING",
      data: {
        studentId: updatedStudent.studentId,
        razorpayOrderId: updatedStudent.razorpayOrderId,
        planCode: getInternshipPlanCode(selectedPlan),
        internshipPlan: officialPlan.name,
        internshipDurationMonths: officialPlan.durationMonths,
        internshipDurationDays: officialPlan.durationDays,
        paymentAmount: updatedStudent.paymentAmount,
        paymentCurrency: updatedStudent.paymentCurrency,
        paymentStatus: updatedStudent.paymentStatus,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] markPaymentPending",
      error,
    );
  }
}


export async function recordVerifiedPayment(
  input: PaymentVerificationInput,
): Promise<ServiceResult> {
  try {
    await ensureDatabase();

    const studentId =
      assertNonEmpty(
        input.studentId,
        "Student ID",
      );

    const orderId =
      assertNonEmpty(
        input.razorpayOrderId,
        "Razorpay Order ID",
      );

    const paymentId =
      assertNonEmpty(
        input.razorpayPaymentId,
        "Razorpay Payment ID",
      );

    if (!/^order_[A-Za-z0-9]+$/.test(orderId) || !/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
      return { success: false, message: "Invalid payment identifiers.", code: "INVALID_PAYMENT_IDENTIFIERS" };
    }

    const student =
      await findStudentById(
        studentId,
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    const selectedPlan = normalizeInternshipPlan(student.internshipPlanCode || student.internshipPlan);

    if (!selectedPlan) {
      return {
        success: false,
        message: "A valid selected internship plan is required to verify payment.",
        code: "INTERNSHIP_PLAN_REQUIRED",
      };
    }

    const officialPlan = INTERNSHIP_PLANS[selectedPlan];

    if (
      numberValue(student.paymentAmount, -1) !== officialPlan.amount ||
      cleanString(student.paymentCurrency).toUpperCase() !== officialPlan.currency
    ) {
      return {
        success: false,
        message: "The saved payment details do not match the official selected plan.",
        code: "PAYMENT_PLAN_MISMATCH",
      };
    }

    if (
      student.razorpayOrderId !==
      orderId
    ) {
      return {
        success: false,
        message:
          "Razorpay Order ID does not match the student's payment order.",
        code:
          "PAYMENT_ORDER_MISMATCH",
      };
    }

    if (
      numberValue(input.amount, officialPlan.amount) !== officialPlan.amount
    ) {
      return {
        success: false,
        message:
          "Payment amount does not match the selected internship plan.",
        code:
          "PAYMENT_AMOUNT_MISMATCH",
      };
    }

    if (
      !isStatus(student.applicationStatus, "approved") ||
      !isStatus(student.adminApprovalStatus, "approved") ||
      !isStatus(student.assessmentStatus, "passed", "evaluated") ||
      !isStatus(student.resultStatus, "passed")
    ) {
      return {
        success: false,
        message: "Main Admin approval and a passed assessment are required before payment can be committed.",
        code: "PAYMENT_NOT_ELIGIBLE",
      };
    }

    const incomingCurrency =
      cleanString(
        input.currency,
      ).toUpperCase() ||
      "INR";

    if (
      incomingCurrency !==
      cleanString(
        student.paymentCurrency,
      ).toUpperCase()
    ) {
      return {
        success: false,
        message:
          "Payment currency does not match the expected currency.",
        code:
          "PAYMENT_CURRENCY_MISMATCH",
      };
    }


    if (
      isStatus(
        student.paymentStatus,
        "paid",
      ) &&
      student.razorpayPaymentId ===
        paymentId
    ) {
      await assertOperationsPaymentEvidence(student);
      if (student.flowVersion === 2 || student.operationsSyncStatus !== "synced") {
        await syncStudentOperationsRecord(student.toObject());
      }
      return {
        success: true,
        message:
          "Payment was already verified.",
        code:
          "PAYMENT_ALREADY_VERIFIED",
        data: {
          studentId:
            student.studentId,

          paymentStatus:
            student.paymentStatus,

          internshipStatus:
            student.internshipStatus,

          studentOpsStatus:
            student.studentOpsStatus,

          receiptEmailSent:
            booleanValue(
              student.receiptEmailSent,
            ),
        },
      };
    }

    if (
      isStatus(student.paymentStatus, "paid") &&
      student.razorpayPaymentId !== paymentId
    ) {
      return {
        success: false,
        message: "A different Razorpay payment is already recorded for this student. Manual reconciliation is required.",
        code: "PAYMENT_ALREADY_CAPTURED",
      };
    }

    if (
      isStatus(
        student.paymentStatus,
        "refunded",
      )
    ) {
      return {
        success: false,
        message:
          "A refunded payment cannot be reused.",
        code:
          "PAYMENT_REFUNDED",
      };
    }

    const selectionDeadline = ensureInternshipSelectionDeadline(student);
    const ledgerRecords = await Payment.find({ $or: [{ orderId }, { paymentId }] }).limit(2).maxTimeMS(8000).lean().exec();
    const ledger = ledgerRecords[0];
    const capture = ledger?.paymentAttempts?.find(attempt => attempt.paymentId === paymentId && attempt.status === "captured");
    const capturedAt = dateOrNull(capture?.capturedAt);
    const ledgerDeadline = dateOrNull(ledger?.selectionWindowExpiresAt);
    if (
      ledgerRecords.length !== 1 || !ledger || String(ledger.internshipId) !== String(student.internshipId) || (ledger.studentId !== student.studentId && ledger.studentId !== objectIdString(student._id)) || ledger.applicationId !== student.applicationId || ledger.orderId !== orderId || ledger.paymentId !== paymentId || !hasVerifiedPaymentEvidence(ledger) ||
      !capturedAt || !ledgerDeadline || (ledgerDeadline.getTime() !== selectionDeadline.getTime() && ledgerDeadline.getTime() !== dateOrNull(student.internshipSelectionDeadlineAt)?.getTime()) ||
      capturedAt.getTime() >= selectionDeadline.getTime() ||
      student.internshipSelectionWindowExpired === true
    ) {
      return {
        success: false,
        message: "The 72-hour selection window has expired. A captured payment must be handled through manual reconciliation and must not be paid again.",
        code: "INTERNSHIP_SELECTION_WINDOW_EXPIRED",
      };
    }

    if (!cleanString(student.razorpayOrderId) || student.razorpayOrderId !== orderId) {
      return {
        success: false,
        message: "A matching server-created payment order is required.",
        code: "PAYMENT_ORDER_MISMATCH",
      };
    }

    const verifiedAt = new Date();
    const paymentUpdate: Record<string, unknown> = {
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      paymentStatus: "paid",
      checkoutLifecycleStatus: "verified",
      paymentReconciliationRequired: false,
      internshipSelectionWindowExpired: false,
      journeyExpired: false,
      paymentCompletedAt: capturedAt,
      paymentVerifiedAt: verifiedAt,
      paymentVerificationSource: ledger.verificationSource,
      ...(student.flowVersion === 2 ? {
        paymentGatewayOrderStatus: ledger.gatewayOrderStatus,
        paymentGatewayPaymentStatus: ledger.gatewayPaymentStatus,
        loginEnabled: false,
        initialCredentialsRevokedAt: student.initialCredentialsRevokedAt ?? verifiedAt,
        checkoutRetryAuthorizedAt: null,
        checkoutRetryAuthorizedRevision: null,
      } : {}),
      operationsSyncStatus: "pending",
      razorpayCheckoutExpiresAt: student.flowVersion === 2 ? ledger.checkoutExpiresAt : null,
      paymentExpiredAt: null,
      internshipPlanCode: getInternshipPlanCode(selectedPlan),
      internshipStatus: "approved",
      studentOpsApprovalStatus: "pending",
      studentOpsStatus: "pending-review",
      dashboardStatus: "locked",
      dashboardLoginEnabled: false,
      dashboardCredentialsGenerated: false,
    };

    if (input.razorpaySignature) {
      paymentUpdate.razorpaySignature = input.razorpaySignature;
    }

    const evidenceStudent = StudentModel.hydrate(student.toObject());
    evidenceStudent.set(paymentUpdate);
    await assertOperationsPaymentEvidence(evidenceStudent);

    const verifiedStudent = await StudentModel.findOneAndUpdate(
      {
        _id: student._id,
        updatedAt: student.updatedAt,
        razorpayOrderId: orderId,
        applicationStatus: "approved",
        adminApprovalStatus: "approved",
        assessmentStatus: { $in: ["passed", "evaluated"] },
        resultStatus: "passed",
        paymentStatus: { $nin: ["paid", "refunded"] },
        paymentAmount: officialPlan.amount,
        paymentCurrency: officialPlan.currency,
        internshipPlanCode: getInternshipPlanCode(selectedPlan),
        internshipSelectionWindowExpired: { $ne: true },
      },
      {
        $set: paymentUpdate,
        ...(student.flowVersion === 2 ? { $inc: { applicantSessionVersion: 1 } } : {}),
      },
      {
        returnDocument: "after",
        runValidators: true,
        context: "query",
      },
    ).exec();

    if (!verifiedStudent) {
      const latestStudent = await findStudentById(studentId);

      if (
        latestStudent &&
        isStatus(latestStudent.paymentStatus, "paid") &&
        cleanString(latestStudent.razorpayPaymentId) === paymentId
      ) {
        await assertOperationsPaymentEvidence(latestStudent);
        await syncStudentOperationsRecord(latestStudent.toObject());
        return {
          success: true,
          message: "Payment was already verified.",
          code: "PAYMENT_ALREADY_VERIFIED",
          data: {
            studentId: latestStudent.studentId,
            paymentStatus: latestStudent.paymentStatus,
            internshipStatus: latestStudent.internshipStatus,
            studentOpsStatus: latestStudent.studentOpsStatus,
          },
        };
      }

      return {
        success: false,
        message: "Payment could not be committed because the student payment state changed. Reconcile the Razorpay order and payment ledger.",
        code: "PAYMENT_COMMIT_CONFLICT",
      };
    }

    try {
      await syncStudentOperationsRecord(verifiedStudent.toObject());
    } catch (syncError) {
      throw syncError;
    }

    return {
      success: true,
      message:
        "Payment verified successfully. Your enrollment has been forwarded to Student Operations for review. An update is expected within 48 hours; dashboard credentials will be emailed after approval.",
      code:
        "PAYMENT_VERIFIED",
      data: {
        studentId:
          verifiedStudent.studentId,

        internshipPlan:
          verifiedStudent.internshipPlan,

        planCode:
          getInternshipPlanCode(selectedPlan),

        internshipDurationMonths:
          officialPlan.durationMonths,

        internshipDurationDays:
          officialPlan.durationDays,

        internshipStatus:
          verifiedStudent.internshipStatus,

        paymentStatus:
          verifiedStudent.paymentStatus,

        paymentAmount:
          verifiedStudent.paymentAmount,

        paymentCurrency:
          verifiedStudent.paymentCurrency,

        razorpayOrderId:
          verifiedStudent.razorpayOrderId,

        razorpayPaymentId:
          verifiedStudent.razorpayPaymentId,

        studentOpsApprovalStatus:
          verifiedStudent.studentOpsApprovalStatus,

        studentOpsStatus:
          verifiedStudent.studentOpsStatus,

        dashboardStatus:
          verifiedStudent.dashboardStatus,

        receiptEmailSent:
          booleanValue(
            verifiedStudent.receiptEmailSent,
          ),
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] recordVerifiedPayment",
      error,
    );
  }
}


async function assertOperationsPaymentEvidence(student: StudentDocument): Promise<void> {
  const planKey = normalizeInternshipPlan(student.internshipPlanCode || student.internshipPlan);
  if (student.internshipPlanCode && student.internshipPlan && normalizeInternshipPlan(student.internshipPlanCode) !== normalizeInternshipPlan(student.internshipPlan)) throw new StudentServiceError("PAYMENT_PLAN_MISMATCH", "Conflicting internship plan records require reconciliation.", 409);
  const now = Date.now();
  const approvedAt = dateOrNull(student.adminApprovedAt);
  const verifiedAt = dateOrNull(student.paymentVerifiedAt);
  const score = student.assessmentScore;
  const passingScore = numberValue((student.toObject() as DatabaseRecord).assessmentPassingScore, DEFAULT_PASSING_SCORE);
  if (!planKey || student.applicationStatus !== "approved" || student.adminApprovalStatus !== "approved" ||
      !student.adminApprovedBy || !approvedAt || approvedAt.getTime() > now ||
      !isStatus(student.assessmentStatus, "passed", "evaluated") || student.resultStatus !== "passed" ||
      typeof score !== "number" || !Number.isSafeInteger(score) || (!Number.isSafeInteger(passingScore) || passingScore < 1 || passingScore > 90 || (student.flowVersion !== 2 && passingScore !== DEFAULT_PASSING_SCORE)) || score < passingScore || score > ASSESSMENT_CONSTANTS.TOTAL_MARKS ||
      student.paymentStatus !== "paid" || !verifiedAt || verifiedAt.getTime() > now) {
    throw new StudentServiceError("STUDENT_NOT_ELIGIBLE", "Main Admin approval, passed assessment and verified payment are required.", 409);
  }
  const Attempt = await getAssessmentAttemptModel();
  const attempt = await Attempt.findOne({ studentId: student._id, ...(student.flowVersion === 2 ? { _id: student.selectionAttemptId, flowVersion: 2 } : {}) }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
  const normalizeDomain = (value: unknown) => cleanString(value).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
  const selectedAt = dateOrNull(student.internshipSelectionAt);
  const deadline = ensureInternshipSelectionDeadline(student);
  if (!attempt || !hasOfficialAssessmentEvidence(attempt) || attempt.status !== "passed" || attempt.passed !== true || attempt.totalScore !== score || !attempt.resultDeclaredAt || dateOrNull(student.resultDeclaredAt)?.getTime() !== attempt.resultDeclaredAt.getTime() || !selectedAt || selectedAt < attempt.resultDeclaredAt || selectedAt >= deadline || normalizeDomain(attempt.domain) !== normalizeDomain(student.internshipTrack) || student.paymentReconciliationRequired) {
    throw new StudentServiceError("ASSESSMENT_EVIDENCE_INVALID", "Official enrollment evidence requires reconciliation.", 409);
  }
  if (student.flowVersion === 2) {
    const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain || student.selectionAssessmentDomain));
    if (!domain || !attempt || attempt.flowVersion !== 2 || String(attempt.applicationId) !== String(student.applicationId) || String(attempt.applicantId) !== String(student.applicantId) || String(attempt.assessmentRef) !== String(student.selectionAssessmentId) || attempt.passingMarks !== passingScore || normalizeAssessmentDomain(cleanString(attempt.domain)) !== domain || normalizeAssessmentDomain(cleanString(student.selectionAssessmentDomain)) !== domain || normalizeAssessmentDomain(cleanString(student.internshipTrack)) !== domain) {
      throw new StudentServiceError("ASSESSMENT_EVIDENCE_INVALID", "Applicant domain or assessment evidence does not match.", 409);
    }
  }
  const plan = INTERNSHIP_PLANS[planKey];
  const orderId = cleanString(student.razorpayOrderId);
  const paymentId = cleanString(student.razorpayPaymentId);
  if (!/^order_[A-Za-z0-9]+$/.test(orderId) || !/^pay_[A-Za-z0-9]+$/.test(paymentId) ||
      student.paymentAmount !== plan.amount || student.paymentCurrency !== plan.currency ||
      student.internshipDurationDays !== plan.durationDays || student.internshipDurationMonths !== plan.durationMonths || !cleanString(student.internshipTrack)) {
    throw new StudentServiceError("PAYMENT_PLAN_MISMATCH", "Payment and internship plan details do not match.", 409);
  }
  const records = await Payment.find({ $or: [{ orderId }, { paymentId }] }).limit(2).maxTimeMS(8000).lean().exec();
  const payment = records[0];
  if (student.flowVersion === 2 && (!payment || payment.flowVersion !== 2 || String(payment.applicantId) !== String(student.applicantId) || String(payment.selectionAttemptId) !== String(student.selectionAttemptId) || String(payment.selectionAssessmentId) !== String(student.selectionAssessmentId) || normalizeAssessmentDomain(cleanString(payment.applicationDomain)) !== normalizeAssessmentDomain(cleanString(student.applicationDomain || student.selectionAssessmentDomain)) || normalizeAssessmentDomain(cleanString(payment.selectionAssessmentDomain)) !== normalizeAssessmentDomain(cleanString(student.applicationDomain || student.selectionAssessmentDomain)) || payment.selectionScore !== score || payment.selectionPassingMarks !== passingScore || dateOrNull(payment.selectionResultDeclaredAt)?.getTime() !== dateOrNull(student.resultDeclaredAt)?.getTime())) throw new StudentServiceError("PAYMENT_IDENTITY_MISMATCH", "Payment selection identity requires reconciliation.", 409);
  const source = cleanString(payment?.verificationSource);
  const ledgerVerifiedAt = dateOrNull(payment?.verifiedAt);
  const evidence = payment as unknown as DatabaseRecord | undefined;
  const captures = Array.isArray(payment?.paymentAttempts) ? payment.paymentAttempts.filter(attempt => attempt.status === "captured") : [];
  const capture = captures[0];
  const capturedAt = dateOrNull(capture?.capturedAt);
  const validSource = source === "razorpay_checkout" || source === "razorpay_webhook" ||
    (source === "admin_reconciliation" && evidence?.adminReviewStatus === "approved" && Boolean(evidence.adminReviewedBy) && Boolean(dateOrNull(evidence.adminReviewedAt)) && Boolean(cleanString(evidence.adminReviewReason)));
  if (records.length !== 1 || !payment || !hasVerifiedPaymentEvidence(payment) || normalizeEmail(payment.email) !== normalizeEmail(student.email) || payment.status !== "success" || payment.archivedAt ||
      evidence?.reconciliationRequired === true || (payment.studentId !== student.studentId && payment.studentId !== objectIdString(student._id)) ||
      payment.applicationId !== student.applicationId || !student.applicationId ||
      payment.orderId !== orderId || payment.paymentId !== paymentId || String(payment.internshipId) !== String(student.internshipId) || !/^[a-f0-9]{24}$/.test(student.internshipId || "") ||
      payment.planCode !== getInternshipPlanCode(planKey) || payment.planDurationDays !== plan.durationDays ||
      payment.amount !== plan.amount || payment.currency !== plan.currency || normalizeDomain(payment.internship) !== normalizeDomain(student.internshipTrack) ||
      !ledgerVerifiedAt || ledgerVerifiedAt.getTime() > now || !validSource || source !== student.paymentVerificationSource ||
      payment.gatewayOrderStatus !== "paid" || payment.gatewayPaymentStatus !== "captured" ||
      numberValue(payment.totalRefundedAmount) > 0 || numberValue(payment.totalRefundedAmountInPaise) > 0 || payment.refundedAt ||
      captures.length !== 1 || !capture || capture.paymentId !== paymentId || capture.amountInPaise !== plan.amount * 100 ||
      capture.currency !== plan.currency || !capturedAt || capturedAt.getTime() > now || capturedAt < selectedAt || (source !== "admin_reconciliation" && capturedAt >= deadline)) {
    throw new StudentServiceError("PAYMENT_EVIDENCE_INVALID", "Payment ledger requires verification or reconciliation before access can be granted.", 409);
  }
}

export async function approveStudentOperations(
  input: StudentOperationsApprovalInput,
): Promise<ServiceResult> {
  try {
    assertStudentOperationsRole(
      input.actor,
    );

    const studentId =
      assertNonEmpty(
        input.studentId,
        "Student ID",
      );

    await ensureDatabase();
    if (typeof input.approved !== "boolean") throw new StudentServiceError("INVALID_INPUT", "An explicit approval decision is required.", 400);
    await assertCurrentOperationsActor(input.actor, input.approved ? ["reviewVerifiedPayments", "approveInternships", "generateDashboardCredentials", "activateStudentDashboard"] : ["reviewVerifiedPayments", "rejectInternships"]);

    const student =
      await findStudentById(
        studentId,
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    if (
      !isStatus(
        student.paymentStatus,
        "paid",
      )
    ) {
      return {
        success: false,
        message:
          "Verified payment is required before Student Operations approval.",
        code:
          "PAYMENT_NOT_VERIFIED",
      };
    }

    if (
      !isStatus(student.applicationStatus, "approved") ||
      !isStatus(student.adminApprovalStatus, "approved") ||
      !isStatus(student.assessmentStatus, "passed", "evaluated") ||
      !isStatus(student.resultStatus, "passed")
    ) {
      return {
        success: false,
        message: "Main Admin application approval and a passed assessment are required.",
        code: "STUDENT_NOT_ELIGIBLE",
      };
    }

    if (
      !isStatus(
        student.internshipStatus,
        "approved", "active",
      )
    ) {
      return {
        success: false,
        message:
          "Internship is not ready for Student Operations approval.",
        code:
          "INTERNSHIP_NOT_APPROVED",
      };
    }

    await assertOperationsPaymentEvidence(student);

    const selectedPlan = normalizeInternshipPlan(
      student.internshipPlanCode || student.internshipPlan,
    );

    if (!selectedPlan) {
      return {
        success: false,
        message: "A valid internship plan is required before Student Operations approval.",
        code: "INTERNSHIP_PLAN_REQUIRED",
      };
    }

    const officialPlan = INTERNSHIP_PLANS[selectedPlan];
    const verifiedAmount = numberValue(student.paymentAmount, -1);
    const verifiedCurrency = cleanString(student.paymentCurrency).toUpperCase();

    if (
      verifiedAmount !== officialPlan.amount ||
      verifiedCurrency !== officialPlan.currency ||
      !cleanString(student.razorpayOrderId) ||
      !cleanString(student.razorpayPaymentId)
    ) {
      return {
        success: false,
        message: "Verified Razorpay payment details do not match the selected internship plan.",
        code: "PAYMENT_PLAN_MISMATCH",
      };
    }

    const verifiedDurationDays = getVerifiedInternshipDurationDays(student);

    if (verifiedDurationDays !== officialPlan.durationDays) {
      return {
        success: false,
        message: "The saved internship duration does not match the selected plan.",
        code: "INTERNSHIP_DURATION_MISMATCH",
      };
    }

    if (
      input.approved === true &&
      isStatus(student.studentOpsApprovalStatus, "approved") &&
      isStatus(student.dashboardStatus, "active") &&
      student.dashboardLoginEnabled === true &&
      student.dashboardCredentialsEmailSent === true
    ) {
      await syncStudentOperationsRecord(student.toObject());
      return {
        success: true,
        message: "Student Operations approval and dashboard activation are already complete.",
        code: "STUDENT_OPS_ALREADY_APPROVED",
        data: {
          studentId: student.studentId,
          dashboardStudentId: student.dashboardStudentId,
          studentOpsApprovalStatus: student.studentOpsApprovalStatus,
          studentOpsStatus: student.studentOpsStatus,
          dashboardStatus: student.dashboardStatus,
          dashboardLoginEnabled: student.dashboardLoginEnabled,
          credentialsGenerated: student.dashboardCredentialsGenerated === true,
          credentialsSent: true,
        },
      };
    }

    if (input.approved && student.studentOpsApprovalStatus === "approved" && student.dashboardStatus === "locked" && student.dashboardLoginEnabled !== true) {
      return generateDashboardCredentials({ studentId: String(student._id), actor: input.actor, sendCredentials: true });
    }
    if (student.studentOpsApprovalStatus !== "pending") {
      throw new StudentServiceError("STUDENT_OPS_ALREADY_REVIEWED", "This application has already been reviewed. Refresh before taking another action.", 409);
    }

    // A concurrent reviewer must not replace the first decision or issue a second identity.
    student.$where = { studentOpsApprovalStatus: "pending", updatedAt: student.updatedAt, paymentStatus: "paid" };
    if (student.flowVersion === 2 && !student.initialCredentialsRevokedAt) {
      student.initialCredentialsRevokedAt = new Date();
      student.loginEnabled = false;
      student.applicantSessionVersion = (student.applicantSessionVersion ?? 0) + 1;
    }
    if (student.isActive === false || (student.flowVersion !== 2 && student.accountLocked === true) || student.dashboardAccountLocked === true) throw new StudentServiceError("STUDENT_ACCOUNT_RESTRICTED", "Student account requires administrator review.", 409);
    const now =
      new Date();

    if (
      input.approved !==
      true
    ) {
      const reason =
        assertReason(
          input.reason,
        );

      student.studentOpsApprovalStatus =
        "rejected";

      student.studentOpsApprovedBy =
        new mongoose.Types.ObjectId(input.actor.id);

      student.studentOpsApprovedAt =
        now;

      student.studentOpsReviewedAt =
        now;

      student.studentOpsRejectionReason =
        reason;

      student.studentOpsStatus =
        "suspended";

      student.studentOpsSuspendedAt =
        now;

      student.studentOpsSuspensionReason =
        reason;

      student.dashboardLoginEnabled =
        false;

      student.dashboardStatus =
        "locked";

      await student.save();


      try {
        await syncStudentOperationsRecord(student.toObject());
      } catch (syncError) {
        console.error(
          "[StudentService] Student Operations mirror sync failed after rejection:",
          syncError,
        );
        return {
          success: false,
          message: "The rejection was saved in the Main database, but Student Operations synchronization failed. Keep dashboard access locked and retry synchronization.",
          code: "STUDENT_OPERATIONS_SYNC_FAILED",
          data: {
            studentId: student.studentId,
            studentOpsApprovalStatus: student.studentOpsApprovalStatus,
            dashboardStatus: student.dashboardStatus,
            dashboardLoginEnabled: false,
          },
        };
      }

      return {
        success: true,
        message:
          "Student Operations approval rejected and synchronized.",
        code:
          "STUDENT_OPS_REJECTED",
        data: {
          studentId:
            student.studentId,

          studentOpsApprovalStatus:
            student.studentOpsApprovalStatus,

          studentOpsStatus:
            student.studentOpsStatus,

          dashboardStatus:
            student.dashboardStatus,
        },
      };
    }


    if (student.flowVersion === 2) {
      if (![student.fullName, student.email, student.phone, student.collegeName || student.university,
        student.course, student.branchStream].every(value => cleanString(value)) || !dateOrNull(student.dateOfBirth)) {
        throw new StudentServiceError("INCOMPLETE_PROFILE", "Complete the applicant profile before approval.", 422);
      }
      if (student.enrollmentId || student.dashboardStudentId || student.enrolledDomain) {
        throw new StudentServiceError("ENROLLMENT_CONFLICT", "An enrollment identity already exists.", 409);
      }
      student.enrollmentId = new mongoose.Types.ObjectId();
      student.assessmentCurriculum = "five-day";
      student.projectCurriculum = "domain-curriculum-v2";
      student.enrolledDomain = student.applicationDomain || student.selectionAssessmentDomain;
    }
    student.studentOpsApprovalStatus =
      "approved";

    student.studentOpsApprovedBy =
      new mongoose.Types.ObjectId(input.actor.id);

    student.studentOpsApprovedAt =
      now;

    student.studentOpsReviewedAt =
      now;

    student.studentOpsRejectionReason =
      "";

    student.studentOpsStatus =
      "active";

    student.studentOpsActivatedAt =
      now;


    const dashboardStudentId =
      cleanString(student.dashboardStudentId) ||
      await generateUniqueDashboardStudentId(
        student.internshipTrack || student.internshipPlan,
      );

    const temporaryPassword =
      generateSecurePassword(
        DASHBOARD_PASSWORD_LENGTH,
      );

    student.dashboardStudentId =
      dashboardStudentId;

    student.dashboardSessionVersion = numberValue(student.dashboardSessionVersion) + 1;
    student.dashboardPasswordHash =
      await hashPassword(
        temporaryPassword,
      );

    student.dashboardCredentialsGenerated =
      true;

    student.dashboardCredentialDispatch = "pending";
    student.dashboardCredentialsEmailSent =
      false;

    student.dashboardCredentialsEmailSentAt =
      null;

    student.dashboardCredentialsGeneratedAt =
      now;

    const internshipDurationDays =
      getVerifiedInternshipDurationDays(student);

    const internshipStartedAt =
      dateOrNull(student.internshipStartedAt) || now;

    const internshipEndsAt =
      createExpiryDate(
        internshipDurationDays,
        internshipStartedAt,
      );

    student.internshipPlanCode = getInternshipPlanCode(selectedPlan);
    student.internshipPlan = selectedPlan;
    student.internshipDurationMonths = officialPlan.durationMonths;
    student.internshipDurationDays = internshipDurationDays;

    if (internshipStartedAt > now || internshipEndsAt <= now) throw new StudentServiceError("INTERNSHIP_PERIOD_INVALID", "Internship dates require reconciliation.", 409);
    student.internshipStartedAt =
      internshipStartedAt;

    student.internshipEndsAt =
      internshipEndsAt;

    student.dashboardCredentialsExpiresAt =
      internshipEndsAt;

    student.dashboardLoginEnabled =
      false;

    student.dashboardLoginEnabledAt =
      null;

    student.dashboardPasswordChangedAt =
      null;

    student.dashboardMustChangePassword =
      true;

    student.dashboardLoginAttempts =
      0;

    student.dashboardAccountLocked =
      false;

    student.dashboardLockedUntil =
      null;

    student.dashboardStatus =
      "locked";

    student.dashboardActivatedAt =
      null;

    student.dashboardDeactivatedAt =
      null;

    student.dashboardDeactivationReason =
      "";

    await student.save();
    student.$where = {};


    try {
      await syncStudentOperationsRecord(student.toObject());
    } catch (syncError) {
      console.error(
        "[StudentService] Student Operations mirror sync failed after approval:",
        syncError,
      );
      return {
        success: false,
        message: "Student Operations approval was saved, but the Operations database sync failed. Dashboard credentials remain locked. Retry after synchronization is restored.",
        code: "STUDENT_OPERATIONS_SYNC_FAILED",
        data: {
          studentId: student.studentId,
          studentOpsApprovalStatus: student.studentOpsApprovalStatus,
          dashboardStatus: student.dashboardStatus,
          dashboardLoginEnabled: false,
        },
      };
    }

    try {
      await sendDashboardCredentialsEmail({
        term: student,
        email:
          normalizeEmail(
            student.email,
          ),

        name:
          cleanString(
            student.fullName,
          ),

        dashboardStudentId,

        password:
          temporaryPassword,

        internship:
          cleanString(
            student.internshipTrack,
          ),
      });

      student.dashboardCredentialDispatch = "accepted";
      student.dashboardCredentialsEmailSent =
        true;

      student.dashboardCredentialsEmailSentAt =
        new Date();

      student.dashboardLoginEnabled =
        true;

      student.dashboardLoginEnabledAt =
        new Date();

      student.internshipStatus = "active";
      student.dashboardStatus =
        "active";

      student.dashboardActivatedAt =
        new Date();

      await student.save();

      try {
        await syncStudentOperationsRecord(student.toObject());
      } catch (syncError) {
        console.error("[StudentService] Dashboard synchronization failed:", syncError);
        await StudentModel.updateOne({ _id: student._id }, { $set: { dashboardLoginEnabled: false, dashboardStatus: "locked" } }).exec();
        throw new StudentServiceError("STUDENT_OPERATIONS_SYNC_FAILED", "Dashboard access remains locked until synchronization succeeds.", 503);
      }

      return {
        success: true,
        message:
          "Student approved successfully. New dashboard credentials were generated and emailed to the student.",
        code:
          "STUDENT_OPS_APPROVED_AND_DASHBOARD_ACTIVATED",
        data: {
          studentId:
            student.studentId,

          dashboardStudentId: cleanString(dashboardStudentId),

          studentOpsApprovalStatus:
            student.studentOpsApprovalStatus,

          studentOpsStatus:
            student.studentOpsStatus,

          dashboardStatus:
            student.dashboardStatus,

          dashboardLoginEnabled:
            student.dashboardLoginEnabled,

          credentialsGenerated:
            true,

          credentialsSent:
            true,
        },
      };
    } catch (emailError) {
      await recordDispatchProblem(student, emailError);
      console.error(
        "[StudentService] Dashboard credential email failed:",
          credentialEmailDiagnostic(emailError),
      );

      return {
        success: true,
        message:
          "Student Operations approval is complete, but dashboard access remains locked because the credential email failed. Resend credentials to activate access.",
        code:
          "DASHBOARD_CREDENTIAL_EMAIL_FAILED",
        data: {
          studentId:
            student.studentId,

          dashboardStudentId,

          dashboardStatus:
            student.dashboardStatus,

          dashboardLoginEnabled:
            student.dashboardLoginEnabled,

          credentialsGenerated:
            true,

          credentialsSent:
            false,
        },
      };
    }
  } catch (error) {
    return handleServiceError(
      "[StudentService] approveStudentOperations",
      error,
    );
  }
}


export async function reconcileStudentEnrollment(input: { studentId: string; actor: StudentActor }): Promise<ServiceResult> {
  try {
    await ensureDatabase();
    await assertCurrentOperationsActor(input.actor, ["reviewVerifiedPayments", "approveInternships", "activateStudentDashboard"]);
    const id = assertNonEmpty(input.studentId, "Student ID");
    const student = await findStudentById(id);
    if (!student) throw new StudentServiceError("STUDENT_NOT_FOUND", "Student account was not found.", 404);
    await assertOperationsPaymentEvidence(student);
    const now = new Date();
    const approvedAt = dateOrNull(student.studentOpsApprovedAt);
    const startedAt = dateOrNull(student.internshipStartedAt);
    const endsAt = dateOrNull(student.internshipEndsAt);
    const planKey = normalizeInternshipPlan(student.internshipPlanCode || student.internshipPlan);
    if (!planKey || student.emailVerified !== true || student.isActive !== true || (student.flowVersion !== 2 && student.accountLocked === true) || student.dashboardAccountLocked === true || student.dashboardDeactivatedAt || student.studentOpsApprovalStatus !== "approved" || !/^[a-f0-9]{24}$/i.test(objectIdString(student.studentOpsApprovedBy)) || !approvedAt || approvedAt > now || !startedAt || !endsAt || startedAt > now || endsAt <= now || endsAt.getTime() - startedAt.getTime() !== INTERNSHIP_PLANS[planKey].durationDays * 86400000 || student.studentOpsStatus !== "active" || student.internshipStatus !== "active" || student.dashboardStatus !== "active" || student.dashboardLoginEnabled !== true || student.dashboardCredentialsGenerated !== true || !/^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(cleanString(student.dashboardStudentId))) {
      throw new StudentServiceError("ENROLLMENT_REVIEW_REQUIRED", "Active verified enrollment evidence is required for synchronization.", 409);
    }
    const version = student.dashboardSessionVersion;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) throw new StudentServiceError("INVALID_SESSION_VERSION", "Session state requires administrator review.", 409);
    const generatedAt = dateOrNull(student.dashboardCredentialsGeneratedAt);
    const deliveredAt = dateOrNull(student.dashboardCredentialsEmailSentAt);
    const changedAt = dateOrNull(student.dashboardPasswordChangedAt);
    if (!generatedAt || generatedAt > now || generatedAt >= endsAt || student.dashboardCredentialsEmailSent !== true || !deliveredAt || deliveredAt < generatedAt || deliveredAt > now || (student.dashboardMustChangePassword !== true && (student.dashboardMustChangePassword !== false || !changedAt || changedAt < generatedAt || changedAt > now))) {
      throw new StudentServiceError("CREDENTIAL_EVIDENCE_INVALID", "Credential issuance or delivery evidence requires review.", 409);
    }
    await assertCurrentOperationsActor(input.actor, ["reviewVerifiedPayments", "approveInternships", "activateStudentDashboard"]);
    const updatedAt = (student as StudentDocument & { updatedAt?: Date }).updatedAt;
    if (!updatedAt || !dateOrNull(updatedAt)) throw new StudentServiceError("ENROLLMENT_SYNC_CONFLICT", "Enrollment revision is missing.", 409);
    if (dateOrNull(student.dashboardCredentialsExpiresAt)?.getTime() !== endsAt.getTime()) {
      const migration = await StudentModel.updateOne({ _id: student._id, updatedAt, dashboardSessionVersion: version }, { $set: { dashboardCredentialsExpiresAt: endsAt, operationsSyncStatus: "pending" } }, { runValidators: true }).maxTimeMS(8000).exec();
      if (migration.matchedCount !== 1) throw new StudentServiceError("ENROLLMENT_SYNC_CONFLICT", "Enrollment changed during migration.", 409);
    }
    const current = await findStudentById(id);
    if (!current || current.dashboardSessionVersion !== version || dateOrNull(current.dashboardCredentialsExpiresAt)?.getTime() !== endsAt.getTime() || dateOrNull(current.dashboardCredentialsGeneratedAt)?.getTime() !== generatedAt.getTime()) throw new StudentServiceError("ENROLLMENT_SYNC_CONFLICT", "Credential state changed during migration.", 409);
    await assertOperationsPaymentEvidence(current);
    await syncStudentOperationsRecord(current.toObject() as unknown as DatabaseRecord);
    return { success: true, code: "ENROLLMENT_SYNCED", message: "Verified enrollment synchronized without changing credentials or internship dates." };
  } catch (error) {
    return handleServiceError("[StudentService] Enrollment reconciliation failed", error);
  }
}

export async function generateDashboardCredentials(
  input: GenerateDashboardCredentialsInput,
): Promise<ServiceResult> {
  try {
    assertStudentOperationsRole(
      input.actor,
    );

    const studentId =
      assertNonEmpty(
        input.studentId,
        "Student ID",
      );

    await ensureDatabase();
    await assertCurrentOperationsActor(input.actor, ["generateDashboardCredentials", "activateStudentDashboard", "reviewVerifiedPayments"]);

    const student =
      await findStudentById(
        studentId,
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    if (
      !isStatus(
        student.paymentStatus,
        "paid",
      )
    ) {
      return {
        success: false,
        message:
          "Verified payment is required.",
        code:
          "PAYMENT_NOT_VERIFIED",
      };
    }

    if (
      !isStatus(
        student.studentOpsApprovalStatus,
        "approved",
      )
    ) {
      return {
        success: false,
        message:
          "Student Operations approval is required.",
        code:
          "STUDENT_OPS_NOT_APPROVED",
      };
    }

    if (
      !isStatus(student.studentOpsStatus, "active")
    ) {
      return {
        success: false,
        message: "Student Operations account is not active.",
        code: "STUDENT_OPS_NOT_ACTIVE",
      };
    }

    if (
      !isStatus(student.applicationStatus, "approved") ||
      !isStatus(student.adminApprovalStatus, "approved") ||
      !isStatus(student.assessmentStatus, "passed", "evaluated") ||
      !isStatus(student.resultStatus, "passed")
    ) {
      return {
        success: false,
        message: "Main Admin approval and a passed assessment are required before dashboard credentials can be generated.",
        code: "STUDENT_NOT_ELIGIBLE",
      };
    }

    await assertOperationsPaymentEvidence(student);
    if (student.isActive === false || (student.flowVersion !== 2 && student.accountLocked === true) || student.dashboardAccountLocked === true) throw new StudentServiceError("STUDENT_ACCOUNT_RESTRICTED", "Student account requires administrator review.", 409);

    const selectedPlan = normalizeInternshipPlan(student.internshipPlanCode || student.internshipPlan);
    if (!selectedPlan) {
      return {
        success: false,
        message: "A valid internship plan is required before dashboard credentials can be generated.",
        code: "INTERNSHIP_PLAN_REQUIRED",
      };
    }

    const officialPlan = INTERNSHIP_PLANS[selectedPlan];
    if (
      numberValue(student.paymentAmount, -1) !== officialPlan.amount ||
      cleanString(student.paymentCurrency).toUpperCase() !== officialPlan.currency ||
      !cleanString(student.razorpayOrderId) ||
      !cleanString(student.razorpayPaymentId)
    ) {
      return {
        success: false,
        message: "Verified payment details do not match the selected internship plan.",
        code: "PAYMENT_PLAN_MISMATCH",
      };
    }

    if (student.emailVerified !== true || student.isActive !== true || student.dashboardDeactivatedAt) {
      throw new StudentServiceError("STUDENT_ACCOUNT_RESTRICTED", "Student account requires administrator review.", 409);
    }
    const previousVersion = student.dashboardSessionVersion;
    const version = previousVersion == null ? 0 : previousVersion;
    if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) {
      throw new StudentServiceError("INVALID_SESSION_VERSION", "Session state requires administrator review.", 409);
    }
    const previousUpdatedAt = (student as StudentDocument & { updatedAt?: Date }).updatedAt;
    if (!previousUpdatedAt || !dateOrNull(previousUpdatedAt)) throw new StudentServiceError("ENROLLMENT_SYNC_REQUIRED", "Enrollment state requires review.", 409);
    const existingId = cleanString(student.dashboardStudentId);
    const recovering = student.dashboardCredentialsGenerated === true;
    if (recovering) {
      const reason = cleanString(input.reason);
      const start = dateOrNull(student.internshipStartedAt);
      const end = dateOrNull(student.internshipEndsAt);
      const count = student.dashboardCredentialsRegenerationCount ?? 0;
      if (!/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(existingId) || !start || !end || end <= new Date() || student.operationsSyncStatus !== "synced" || (!awaitingCredentialDelivery(student) && (student.dashboardStatus !== "active" || student.dashboardLoginEnabled !== true || student.internshipStatus !== "active")) || start > new Date() || end.getTime() - start.getTime() !== officialPlan.durationDays * 86400000) {
        throw new StudentServiceError("CREDENTIAL_RECOVERY_NOT_ALLOWED", "Enrollment requires administrator review.", 409);
      }
      if (reason.length < 10 || reason.length > 500) throw new StudentServiceError("INVALID_REGENERATION_REASON", "Provide a regeneration reason of 10 to 500 characters.", 400);
      if (!Number.isSafeInteger(count) || count < 0 || count >= Number.MAX_SAFE_INTEGER) throw new StudentServiceError("INVALID_REGENERATION_COUNT", "Credential audit state requires review.", 409);
      student.dashboardCredentialsRegeneratedAt = new Date();
      student.dashboardCredentialsRegeneratedBy = new mongoose.Types.ObjectId(input.actor.id);
      student.dashboardCredentialsRegenerationReason = reason;
      student.dashboardCredentialsRegenerationCount = count + 1;
    }

    const dashboardStudentId =
      cleanString(student.dashboardStudentId) ||
      await generateUniqueDashboardStudentId(
        student.internshipTrack || student.internshipPlan,
      );

    const temporaryPassword =
      generateSecurePassword(
        DASHBOARD_PASSWORD_LENGTH,
      );

    student.dashboardStudentId =
      dashboardStudentId;

    student.dashboardSessionVersion = version + 1;
    student.dashboardPasswordHash =
      await hashPassword(
        temporaryPassword,
      );

    student.dashboardCredentialsGenerated =
      true;

    student.dashboardCredentialDispatch = "pending";
    student.dashboardCredentialsEmailSent =
      false;

    student.dashboardCredentialsEmailSentAt =
      null;

    const credentialGeneratedAt = new Date();

    student.dashboardCredentialsGeneratedAt =
      credentialGeneratedAt;
    const internshipDurationDays =
      getVerifiedInternshipDurationDays(student);

    const internshipStartedAt =
      dateOrNull(student.internshipStartedAt) || credentialGeneratedAt;

    const internshipEndsAt =
      dateOrNull(student.internshipEndsAt) ||
      createExpiryDate(internshipDurationDays, internshipStartedAt);

    if (internshipStartedAt > credentialGeneratedAt || internshipEndsAt.getTime() !== createExpiryDate(internshipDurationDays, internshipStartedAt).getTime() || internshipEndsAt.getTime() <= credentialGeneratedAt.getTime()) {
      return {
        success: false,
        message: "The internship period has expired. Dashboard credentials cannot be generated.",
        code: "INTERNSHIP_PERIOD_EXPIRED",
      };
    }

    student.internshipDurationDays =
      internshipDurationDays;

    student.internshipStartedAt =
      internshipStartedAt;

    student.internshipEndsAt =
      internshipEndsAt;

    student.dashboardCredentialsExpiresAt =
      internshipEndsAt;

    student.dashboardLoginEnabled =
      false;

    student.dashboardLoginEnabledAt =
      null;

    student.dashboardPasswordChangedAt =
      null;

    student.dashboardMustChangePassword =
      true;

    student.dashboardLoginAttempts =
      0;

    student.dashboardAccountLocked =
      false;

    student.dashboardLockedUntil =
      null;

    student.dashboardStatus =
      "locked";

    student.dashboardActivatedAt =
      null;

    student.$where = { updatedAt: previousUpdatedAt, dashboardSessionVersion: previousVersion ?? null };
    await student.save();


    try {
      await syncStudentOperationsRecord(student.toObject());
    } catch {
      throw new StudentServiceError("STUDENT_OPERATIONS_SYNC_FAILED", "Credentials remain locked until synchronization succeeds.", 503);
    }

    if (
      input.sendCredentials !==
      false
    ) {
      try {
        await sendDashboardCredentialsEmail({
          term: student,
          email:
            normalizeEmail(
              student.email,
            ),

          name:
            cleanString(
              student.fullName,
            ),

          dashboardStudentId,

          password:
            temporaryPassword,

          internship:
            cleanString(
              student.internshipTrack,
            ),
        });

        student.$where = { dashboardSessionVersion: version + 1, dashboardLoginEnabled: false, dashboardStatus: "locked" };
        student.dashboardCredentialDispatch = "accepted";
        student.dashboardCredentialsEmailSent =
          true;

        student.dashboardCredentialsEmailSentAt =
          new Date();

        student.dashboardLoginEnabled =
          true;

        student.dashboardLoginEnabledAt =
          new Date();

        student.internshipStatus = "active";
        student.dashboardStatus =
          "active";

        student.dashboardActivatedAt =
          new Date();

        await student.save();

        try {
          await syncStudentOperationsRecord(student.toObject());
        } catch (syncError) {
          console.error("[StudentService] Dashboard synchronization failed:", syncError);
          await StudentModel.updateOne({ _id: student._id, dashboardSessionVersion: version + 1 }, { $set: { dashboardLoginEnabled: false, dashboardStatus: "locked" } }).exec();
          throw new StudentServiceError("STUDENT_OPERATIONS_SYNC_FAILED", "Dashboard access remains locked until synchronization succeeds.", 503);
        }

        return {
          success: true,
          message:
            "Dashboard credentials generated and emailed successfully.",
          code:
            "DASHBOARD_ACTIVATED",
          data: {
            dashboardStudentId,
            credentialsSent:
              true,
          },
        };
      } catch (emailError) {
        if (emailError instanceof StudentServiceError) throw emailError;
        if (emailError instanceof Error && emailError.name === "DocumentNotFoundError") throw new StudentServiceError("ENROLLMENT_CHANGED", "Enrollment changed. Refresh and retry.", 409);
        await recordDispatchProblem(student, emailError);
        console.error(
          "[StudentService] Dashboard credentials email failed:",
          credentialEmailDiagnostic(emailError),
        );

        return {
          success: true,
          message:
            "Dashboard credentials were generated, but dashboard access remains locked until the credential email is delivered.",
          code:
            "DASHBOARD_CREDENTIAL_EMAIL_FAILED",
          data: {
            dashboardStudentId,
            credentialsSent:
              false,
          },
        };
      }
    }

    return {
      success: true,
      message:
        "Dashboard credentials generated. Dashboard access remains locked until credentials are emailed.",
      code:
        "DASHBOARD_CREDENTIALS_GENERATED_LOCKED",
      data: {
        dashboardStudentId,
        credentialsSent:
          false,
      },
    };
  } catch (error) {
    if (error instanceof Error && error.name === "DocumentNotFoundError") return { success: false, message: "Enrollment changed. Refresh and retry.", code: "ENROLLMENT_CHANGED" };
    return handleServiceError(
      "[StudentService] generateDashboardCredentials",
      error,
    );
  }
}


export async function updateDashboardStatus(
  input: DashboardStatusInput,
): Promise<ServiceResult> {
  try {
    assertStudentOperationsRole(
      input.actor,
    );

    const studentId =
      assertNonEmpty(
        input.studentId,
        "Student ID",
      );

    await ensureDatabase();
    await assertCurrentOperationsActor(input.actor, [input.status === "active" ? "activateStudentDashboard" : "suspendStudentDashboard"]);
    if (input.status === "completed") throw new StudentServiceError("COMPLETION_VERIFICATION_REQUIRED", "Verified completion workflow is required.", 409);

    const student =
      await findStudentById(
        studentId,
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    if (
      input.status ===
      "active"
    ) {
      if (
        !isStatus(student.paymentStatus, "paid") ||
        !isStatus(student.studentOpsApprovalStatus, "approved") ||
        !isStatus(student.studentOpsStatus, "active")
      ) {
        return {
          success: false,
          message:
            "Verified payment and active Student Operations approval are required.",
          code:
            "STUDENT_OPS_NOT_APPROVED",
        };
      }

      await assertOperationsPaymentEvidence(student);
      const credentialGeneratedAt = dateOrNull(student.dashboardCredentialsGeneratedAt);
      const internshipExpiry = dateOrNull(student.internshipEndsAt);
      if (
        student.dashboardCredentialsGenerated !== true ||
        student.dashboardCredentialsEmailSent !== true ||
        !credentialGeneratedAt || credentialGeneratedAt.getTime() > Date.now() ||
        !internshipExpiry || internshipExpiry.getTime() <= Date.now()
      ) {
        return {
          success: false,
          message:
            "Valid, emailed dashboard credentials are required before activation.",
          code:
            "DASHBOARD_CREDENTIALS_NOT_GENERATED",
        };
      }

      student.dashboardCredentialsExpiresAt = internshipExpiry;
      student.dashboardStatus =
        "active";

      student.dashboardLoginEnabled =
        true;

      student.dashboardLoginEnabledAt =
        new Date();

      student.dashboardActivatedAt =
        new Date();

      student.dashboardDeactivatedAt =
        null;

      student.dashboardDeactivationReason =
        "";
    } else {
      student.dashboardSessionVersion = numberValue(student.dashboardSessionVersion) + 1;
      student.dashboardStatus =
        input.status;

      student.dashboardLoginEnabled =
        false;

      student.dashboardDeactivatedAt =
        new Date();

      student.dashboardDeactivationReason =
        cleanString(
          input.reason,
        );
    }

    await student.save();
    try {
      await syncStudentOperationsRecord(student.toObject());
    } catch (syncError) {
      console.error(
        "[StudentService] Student Operations mirror sync failed after dashboard status update:",
        syncError,
      );
      throw new StudentServiceError("STUDENT_OPERATIONS_SYNC_FAILED", "Dashboard synchronization requires retry.", 503);
    }


    return {
      success: true,
      message:
        `Dashboard status changed to ${input.status}.`,
      code:
        "DASHBOARD_STATUS_UPDATED",
      data: {
        studentId:
          student.studentId,

        dashboardStatus:
          student.dashboardStatus,

        dashboardLoginEnabled:
          student.dashboardLoginEnabled,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] updateDashboardStatus",
      error,
    );
  }
}


export async function canAccessDashboard(
  studentId: string,
): Promise<
  ServiceResult<{
    allowed: boolean;
    reason?: string;
  }>
> {
  try {
    await ensureDatabase();

    const id =
      assertNonEmpty(
        studentId,
        "Student ID",
      );

    const student =
      await findStudentById(id);

    if (!student) {
      return {
        success: true,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
        data: {
          allowed: false,
          reason:
            "Student account was not found.",
        },
      };
    }

    try {
      await assertOperationsPaymentEvidence(student);
    } catch (error) {
      if (!(error instanceof StudentServiceError)) throw error;
      return { success: true, message: error.message, code: error.code, data: { allowed: false, reason: error.message } };
    }
    const internshipEnd = dateOrNull(student.internshipEndsAt);
    const internshipStart = dateOrNull(student.internshipStartedAt);
    if (!internshipStart || !internshipEnd || internshipStart.getTime() > Date.now() || internshipEnd.getTime() <= Date.now() || student.dashboardAccountLocked === true || student.dashboardDeactivatedAt) {
      return { success: true, message: "Dashboard access is unavailable.", code: "DASHBOARD_ACCESS_UNAVAILABLE", data: { allowed: false, reason: "Dashboard access is unavailable." } };
    }

    const checks: Array<
      [boolean, string, string]
    > = [
      [
        isStatus(
          student.applicationStatus,
          "approved",
        ),
        "APPLICATION_NOT_APPROVED",
        "Application is not approved.",
      ],

      [
        isStatus(student.adminApprovalStatus, "approved"),
        "APPLICATION_NOT_APPROVED",
        "Main Admin approval is not complete.",
      ],
      [
        isStatus(student.assessmentStatus, "passed", "evaluated") &&
          isStatus(student.resultStatus, "passed"),
        "ASSESSMENT_NOT_PASSED",
        "Assessment has not been passed.",
      ],

      [
        isStatus(
          student.paymentStatus,
          "paid",
        ),
        "PAYMENT_NOT_VERIFIED",
        "Payment has not been verified.",
      ],

      [
        isStatus(
          student.studentOpsApprovalStatus,
          "approved",
        ),
        "STUDENT_OPS_NOT_APPROVED",
        "Student Operations approval is pending.",
      ],

      [
        isStatus(
          student.studentOpsStatus,
          "active",
        ),
        "STUDENT_OPS_NOT_ACTIVE",
        "Student Operations account is not active.",
      ],

      [
        isStatus(
          student.dashboardStatus,
          "active",
        ),
        "DASHBOARD_NOT_ACTIVE",
        "Dashboard is not active.",
      ],

      [
        student.dashboardLoginEnabled ===
          true,
        "DASHBOARD_LOGIN_NOT_ENABLED",
        "Dashboard login is disabled.",
      ],

      [
        student.dashboardCredentialsGenerated ===
          true,
        "DASHBOARD_CREDENTIALS_NOT_GENERATED",
        "Dashboard credentials have not been generated.",
      ],
    ];

    for (
      const [
        passed,
        code,
        reason,
      ] of checks
    ) {
      if (!passed) {
        return {
          success: true,
          message:
            reason,
          code,
          data: {
            allowed: false,
            reason,
          },
        };
      }
    }

    const generatedAt = dateOrNull(student.dashboardCredentialsGeneratedAt);

    if (!generatedAt || generatedAt.getTime() > Date.now() || generatedAt >= internshipEnd) {
      return {
        success: true,
        message:
          "Dashboard credentials have expired.",
        code:
          "DASHBOARD_CREDENTIALS_EXPIRED",
        data: {
          allowed: false,
          reason:
            "Dashboard credentials have expired.",
        },
      };
    }

    return {
      success: true,
      message:
        "Student dashboard access granted.",
      code:
        "DASHBOARD_ACCESS_GRANTED",
      data: {
        allowed: true,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] canAccessDashboard",
      error,
    );
  }
}


export async function updateLearningProgress(
  input: {
    studentId: string;
    currentLearningDay?: number;
    completedLearningDays?: number;
    totalLearningDays?: number;
    taskCompletionPercentage?: number;
    learningProgressPercentage?: number;
    attendancePercentage?: number;
    dailyCodingProblemsCompleted?: number;
    dailyTasksCompleted?: number;
    projectCompletionPercentage?: number;
  },
): Promise<ServiceResult> {
  try {
    await ensureDatabase();
    const student = await findStudentById(assertNonEmpty(input.studentId, "Student ID"));
    if (!student) return { success: false, code: "STUDENT_NOT_FOUND", message: "Student account was not found." };
    const { getVerifiedStudentProgress } = await import("@/services/student-progress.service");
    const evidence = await getVerifiedStudentProgress(String(student._id));
    if (!evidence.progressVerified) return { success: false, code: "PROGRESS_EVIDENCE_UNVERIFIED", message: "Training progress requires verified evidence.", data: evidence };
    return { success: true, code: "VERIFIED_PROGRESS_READ", message: "Verified training progress retrieved. Manual progress overrides are disabled.", data: evidence };
  } catch (error) {
    return handleServiceError("[StudentService] updateLearningProgress", error);
  }
}


export async function recordWeeklyAssessment(
  input: {
    studentId: string;
    score: number;
    saturday?: boolean;
  },
): Promise<ServiceResult> {
  try {
    if (!Number.isSafeInteger(input.score) || input.score < 0 || input.score > 30) return { success: false, code: "INVALID_WEEKLY_SCORE", message: "Weekly assessment scores must be integers between 0 and 30." };
    await ensureDatabase();
    const student = await findStudentById(assertNonEmpty(input.studentId, "Student ID"));
    if (!student) return { success: false, code: "STUDENT_NOT_FOUND", message: "Student account was not found." };
    const { getVerifiedStudentProgress } = await import("@/services/student-progress.service");
    const evidence = await getVerifiedStudentProgress(String(student._id));
    const weekly = evidence.weeklyAssessments;
    if (!weekly.progressVerified) return { success: false, code: "WEEKLY_EVIDENCE_UNVERIFIED", message: "Weekly assessment evidence could not be verified." };
    const latest = weekly.records.filter(record => record.verified && record.status === "completed").sort((left, right) => right.weekNumber - left.weekNumber)[0];
    if (!latest) return { success: false, code: "VERIFIED_ATTEMPT_REQUIRED", message: "Submit the assessment through the authorized weekly assessment endpoint." };
    return { success: true, code: "WEEKLY_ASSESSMENT_COMPLETED", message: "Verified weekly assessment result retrieved.", data: { studentId: student.studentId, ...latest, score: input.score, saturday: true, passingRequired: false, resultMode: "score-only", completedAssessments: weekly.completedAssessments, expectedAssessments: weekly.expectedAssessments, completionPercentage: weekly.completionPercentage } };
  } catch (error) {
    return handleServiceError("[StudentService] recordWeeklyAssessment", error);
  }
}


export async function updateProjectStatus(
  input: {
    studentId: string;
    status:
      | "locked"
      | "available"
      | "in-progress"
      | "submitted"
      | "review"
      | "approved"
      | "rejected"
      | "completed";
    projectId?: string;
    projectName?: string;
    completionPercentage?: number;
  },
): Promise<ServiceResult> {
  try {
    await ensureDatabase();

    const student =
      await findStudentById(
        assertNonEmpty(
          input.studentId,
          "Student ID",
        ),
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    if (
      input.completionPercentage !==
      undefined
    ) {
      if (
        input.completionPercentage <
          0 ||
        input.completionPercentage >
          100
      ) {
        return {
          success: false,
          message:
            "Project completion must be between 0 and 100.",
          code:
            "INVALID_PROJECT_PROGRESS",
        };
      }

      student.projectCompletionPercentage =
        input.completionPercentage;
    }

    student.projectStatus =
      input.status === "locked" ||
      input.status === "available"
        ? "not-started"
        : input.status === "review"
          ? "under-review"
          : input.status === "approved"
            ? "completed"
            : input.status;

    if (
      input.projectName !==
      undefined
    ) {
      student.currentProjectName =
        cleanString(
          input.projectName,
        );
    }

    if (
      input.projectId &&
      mongoose.Types.ObjectId.isValid(
        input.projectId,
      )
    ) {
      student.currentProjectId =
        new mongoose.Types.ObjectId(
          input.projectId,
        );
    }

    if (
      input.status ===
      "in-progress" &&
      !student.projectStartedAt
    ) {
      student.projectStartedAt =
        new Date();
    }

    if (
      input.status ===
        "completed" ||
      Number(student.projectCompletionPercentage) >=
        100
    ) {
      student.projectCompletedAt =
        new Date();

      student.projectCompletionPercentage =
        100;
    }

    await student.save();

    try {
      await syncStudentOperationsRecord(student.toObject());
    } catch (syncError) {
      console.error("[StudentService] Project status mirror sync failed:", syncError);
    }

    return {
      success: true,
      message:
        "Project status updated successfully.",
      code:
        "PROJECT_STATUS_UPDATED",
      data: {
        studentId:
          student.studentId,

        projectStatus:
          student.projectStatus,

        projectCompletionPercentage:
          student.projectCompletionPercentage,

        currentProjectName:
          student.currentProjectName,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] updateProjectStatus",
      error,
    );
  }
}


export async function completeInternship(input: CompleteInternshipInput): Promise<ServiceResult> {
  try {
    await ensureDatabase();
    const { getVerifiedMainAdminFromToken } = await import("@/lib/auth");
    const admin = await getVerifiedMainAdminFromToken(input.adminToken ?? "");
    if (!admin || (input.actor && input.actor.id !== admin.id)) throw new StudentServiceError("MAIN_ADMIN_REQUIRED", "Authenticated Main Admin approval is required.", 403);
    const student = await findStudentById(assertNonEmpty(input.studentId, "Student ID"));
    if (!student || student.flowVersion !== 2) throw new StudentServiceError("ENROLLMENT_REQUIRED", "Verified enrollment is required.", 409);
    const mainStudentId = String(student._id);
    const model = await getStudentOperationsModel();
    const rows = await model.find({ mainStudentId }).limit(2).maxTimeMS(8000).lean().exec();
    const record = rows[0];
    const { getVerifiedStudentProgress } = await import("@/services/student-progress.service");
    const progress = await getVerifiedStudentProgress(mainStudentId);
    if (rows.length !== 1 || !record || record.completionApprovalStatus !== "approved" || !progress.certificateEligible || !progress.progressVerified || !progress.durationCompleted || progress.overallProgressPercentage !== 100 || record.progressEvidenceDigest !== progress.progressEvidenceDigest || input.expectedEvidenceDigest !== progress.progressEvidenceDigest || String(record.enrollmentId) !== String(student.enrollmentId)) throw new StudentServiceError("VERIFIED_COMPLETION_REQUIRED", "Current approved completion evidence is required.", 409);
    const completedAt = dateOrNull(record.internshipCompletedAt);
    const endsAt = dateOrNull(student.internshipEndsAt);
    if (!completedAt || !endsAt || completedAt < endsAt || completedAt > new Date()) throw new StudentServiceError("COMPLETION_DATE_INVALID", "Completion dates require reconciliation.", 409);
    const currentAdmin = await getVerifiedMainAdminFromToken(input.adminToken ?? "");
    if (!currentAdmin || currentAdmin.id !== admin.id) throw new StudentServiceError("MAIN_ADMIN_REQUIRED", "Main Admin authorization changed.", 403);
    const unchanged = await model.exists({ _id: record._id, updatedAt: record.updatedAt, completionApprovalStatus: "approved", progressEvidenceDigest: progress.progressEvidenceDigest, syncStatus: "synced" }).maxTimeMS(8000).exec();
    if (!unchanged) throw new StudentServiceError("COMPLETION_CONFLICT", "Completion evidence changed. Refresh and retry.", 409);
    if (student.internshipStatus === "completed" && student.studentOpsStatus === "completed" && student.dashboardStatus === "completed" && ["eligible", "generated", "verified"].includes(student.certificateStatus)) return { success: true, code: "COMPLETION_ALREADY_SYNCED", message: "Completion already synchronized.", data: { mainStudentId, certificateEligible: true } };
    const write = await StudentModel.updateOne({ _id: student._id, updatedAt: student.updatedAt, flowVersion: 2, paymentStatus: "paid", paymentReconciliationRequired: { $ne: true }, studentOpsApprovalStatus: "approved", internshipEndsAt: { $lte: new Date() }, internshipStatus: { $in: ["active", "expired", "completed"] }, certificateStatus: { $in: ["not-eligible", "eligible"] } }, { $set: { internshipStatus: "completed", internshipCompletedAt: completedAt, studentOpsStatus: "completed", dashboardStatus: "completed", dashboardLoginEnabled: false, learningStatus: "completed", learningProgressPercentage: 100, taskCompletionPercentage: 100, attendancePercentage: 100, certificateStatus: "eligible" } }, { runValidators: true }).maxTimeMS(8000).exec();
    if (write.matchedCount !== 1) throw new StudentServiceError("COMPLETION_CONFLICT", "Main enrollment changed. Refresh and retry.", 409);
    const verified = await getVerifiedStudentProgress(mainStudentId);
    if (!verified.certificateEligible || verified.progressEvidenceDigest !== progress.progressEvidenceDigest) throw new StudentServiceError("COMPLETION_RECONCILIATION_REQUIRED", "Completion was saved but evidence requires reconciliation before certificate issuance.", 409);
    return { success: true, code: "COMPLETION_SYNCED", message: "Approved completion synchronized to Main Student.", data: { mainStudentId, certificateEligible: true, certificateGenerated: false, operationsCertificateSynchronizationRequired: true } };
  } catch (error) {
    return handleServiceError("[StudentService] completeInternship", error);
  }
}

export async function verifyCertificate(
  certificateId: string,
): Promise<ServiceResult> {
  try {
    await ensureDatabase();

    const id =
      assertNonEmpty(
        certificateId,
        "Certificate ID",
      );

    const student =
      await StudentModel.findOne({
        certificateId:
          normalizeId(id),
      })
        .lean()
        .exec();

    if (!student) {
      return {
        success: false,
        message:
          "Certificate was not found.",
        code:
          "CERTIFICATE_NOT_FOUND",
        data: {
          valid: false,
        },
      };
    }

    const valid =
      isStatus(
        student.certificateStatus,
        "eligible",
        "generated",
        "verified",
      );

    return {
      success: true,
      message:
        valid
          ? "Certificate verified successfully."
          : "Certificate is not currently valid.",
      code:
        valid
          ? "CERTIFICATE_VERIFIED"
          : "CERTIFICATE_INVALID",
      data: {
        valid,

        certificateId:
          student.certificateId,

        studentId:
          student.studentId,

        studentName:
          student.fullName,

        internshipPlan:
          student.internshipPlan,

        internshipTrack:
          student.internshipTrack,

        certificateStatus:
          student.certificateStatus,

        generatedAt:
          dateOrNull(
            student.certificateGeneratedAt,
          ),
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] verifyCertificate",
      error,
    );
  }
}


export async function changeMainPassword(
  input: {
    studentId: string;
    newPassword: string;
  },
): Promise<ServiceResult> {
  try {
    const studentId =
      assertNonEmpty(
        input.studentId,
        "Student ID",
      );

    const password =
      typeof input.newPassword ===
      "string"
        ? input.newPassword
        : "";

    if (
      password.length < 8 ||
      password.length > 128
    ) {
      return {
        success: false,
        message:
          "Password must contain 8 to 128 characters.",
        code:
          "INVALID_PASSWORD",
      };
    }

    await ensureDatabase();

    const student =
      await StudentModel.findOne({
        studentId:
          normalizeId(
            studentId,
          ),
      })
        .select(
          "+loginPasswordHash",
        )
        .exec();

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    student.loginPasswordHash =
      await hashPassword(
        password,
      );

    student.mustChangePassword =
      false;

    student.passwordChangedAt =
      new Date();

    student.loginAttempts =
      0;

    student.accountLocked =
      false;

    student.lockedUntil =
      null;

    await student.save();

    return {
      success: true,
      message:
        "Main student password changed successfully.",
      code:
        "PASSWORD_CHANGED",
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] changeMainPassword",
      error,
    );
  }
}


export async function changeDashboardPassword(
  input: {
    studentId: string;
    newPassword: string;
  },
): Promise<ServiceResult> {
  try {
    const studentId =
      assertNonEmpty(
        input.studentId,
        "Student ID",
      );

    const password =
      typeof input.newPassword ===
      "string"
        ? input.newPassword
        : "";

    if (
      password.length < 8 ||
      password.length > 128
    ) {
      return {
        success: false,
        message:
          "Dashboard password must contain 8 to 128 characters.",
        code:
          "INVALID_PASSWORD",
      };
    }

    await ensureDatabase();

    const student =
      await StudentModel.findOne({
        $or: [
          {
            studentId:
              normalizeId(
                studentId,
              ),
          },
          {
            dashboardStudentId:
              normalizeId(
                studentId,
              ),
          },
        ],
      })
        .select(
          "+dashboardPasswordHash",
        )
        .exec();

    if (!student) {
      return {
        success: false,
        message:
          "Student dashboard account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    student.dashboardSessionVersion = numberValue(student.dashboardSessionVersion) + 1;
    student.dashboardPasswordHash =
      await hashPassword(
        password,
      );

    student.dashboardMustChangePassword =
      false;

    student.dashboardPasswordChangedAt =
      new Date();

    student.dashboardLoginAttempts =
      0;

    student.dashboardAccountLocked =
      false;

    student.dashboardLockedUntil =
      null;

    await student.save();

    return {
      success: true,
      message:
        "Dashboard password changed successfully.",
      code:
        "DASHBOARD_PASSWORD_CHANGED",
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] changeDashboardPassword",
      error,
    );
  }
}


export async function suspendStudent(
  input: {
    studentId: string;
    actor: StudentActor;
    reason: string;
  },
): Promise<ServiceResult> {
  try {
    assertStudentOperationsRole(
      input.actor,
    );

    const reason =
      assertReason(
        input.reason,
      );

    await ensureDatabase();

    const student =
      await findStudentById(
        assertNonEmpty(
          input.studentId,
          "Student ID",
        ),
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    student.studentOpsStatus =
      "suspended";

    student.studentOpsSuspendedAt =
      new Date();

    student.studentOpsSuspensionReason =
      reason;

    student.dashboardLoginEnabled =
      false;

    student.dashboardStatus =
      "suspended";

    await student.save();

    try {
      await syncStudentOperationsRecord(student.toObject());
    } catch (syncError) {
      console.error("[StudentService] Suspension mirror sync failed:", syncError);
    }

    return {
      success: true,
      message:
        "Student account suspended successfully.",
      code:
        "STUDENT_SUSPENDED",
      data: {
        studentId:
          student.studentId,

        studentOpsStatus:
          student.studentOpsStatus,

        dashboardStatus:
          student.dashboardStatus,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] suspendStudent",
      error,
    );
  }
}


export async function reactivateStudent(
  input: {
    studentId: string;
    actor: StudentActor;
  },
): Promise<ServiceResult> {
  try {
    assertStudentOperationsRole(
      input.actor,
    );

    await ensureDatabase();

    const student =
      await findStudentById(
        assertNonEmpty(
          input.studentId,
          "Student ID",
        ),
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    if (
      !isStatus(
        student.studentOpsApprovalStatus,
        "approved",
      )
    ) {
      return {
        success: false,
        message:
          "Student Operations approval is required.",
        code:
          "STUDENT_OPS_NOT_APPROVED",
      };
    }

    if (
      !student.dashboardCredentialsGenerated
    ) {
      return {
        success: false,
        message:
          "Dashboard credentials must be generated before reactivation.",
        code:
          "DASHBOARD_CREDENTIALS_NOT_GENERATED",
      };
    }

    student.studentOpsStatus =
      "active";

    student.dashboardStatus =
      "active";

    student.dashboardLoginEnabled =
      true;

    student.dashboardLoginEnabledAt =
      new Date();

    student.dashboardDeactivatedAt =
      null;

    student.dashboardDeactivationReason =
      "";

    await student.save();

    try {
      await syncStudentOperationsRecord(student.toObject());
    } catch (syncError) {
      console.error("[StudentService] Reactivation mirror sync failed:", syncError);
    }

    return {
      success: true,
      message:
        "Student account reactivated successfully.",
      code:
        "STUDENT_REACTIVATED",
      data: {
        studentId:
          student.studentId,

        studentOpsStatus:
          student.studentOpsStatus,

        dashboardStatus:
          student.dashboardStatus,

        dashboardLoginEnabled:
          student.dashboardLoginEnabled,
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] reactivateStudent",
      error,
    );
  }
}


export async function unlockMainLogin(
  input: {
    studentId: string;
    actor: StudentActor;
  },
): Promise<ServiceResult> {
  try {
    assertMainAdminRole(
      input.actor,
    );

    await ensureDatabase();
    const authorizedAdmin = /^[a-fA-F0-9]{24}$/.test(input.actor.id) ? await AdminModel.exists({ _id: input.actor.id, role: input.actor.role as "Super Admin" | "Admin" | "HR", isActive: true, isEmailVerified: true, "permissions.students": true }) : null;
    if (!authorizedAdmin) throw new StudentServiceError("FORBIDDEN", "Current Main Admin permission is required.", 403);

    const student =
      await findStudentById(
        assertNonEmpty(
          input.studentId,
          "Student ID",
        ),
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    student.loginAttempts =
      0;

    student.accountLocked =
      false;

    student.lockedUntil =
      null;

    await student.save();

    return {
      success: true,
      message:
        "Student main login lock has been cleared.",
      code:
        "LOGIN_UNLOCKED",
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] unlockMainLogin",
      error,
    );
  }
}


export async function unlockDashboardLogin(
  input: {
    studentId: string;
    actor: StudentActor;
  },
): Promise<ServiceResult> {
  try {
    assertStudentOperationsRole(
      input.actor,
    );

    await ensureDatabase();

    const student =
      await findStudentById(
        assertNonEmpty(
          input.studentId,
          "Student ID",
        ),
      );

    if (!student) {
      return {
        success: false,
        message:
          "Student account was not found.",
        code:
          "STUDENT_NOT_FOUND",
      };
    }

    student.dashboardLoginAttempts =
      0;

    student.dashboardAccountLocked =
      false;

    student.dashboardLockedUntil =
      null;

    await student.save();

    return {
      success: true,
      message:
        "Student dashboard login lock has been cleared.",
      code:
        "DASHBOARD_LOGIN_UNLOCKED",
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] unlockDashboardLogin",
      error,
    );
  }
}


function isDuplicateKeyError(
  error: unknown,
): boolean {
  return (
    typeof error ===
      "object" &&
    error !== null &&
    "code" in error &&
    (
      error as {
        code?: unknown;
      }
    ).code === 11000
  );
}


function handleServiceError<T = never>(
  context: string,
  error: unknown,
): ServiceResult<T> {
  if (
    error instanceof
    StudentServiceError
  ) {
    return {
      success: false,
      message:
        error.message,
      code:
        error.code,
    };
  }

  if (error instanceof mongoose.Error.DocumentNotFoundError || error instanceof mongoose.Error.VersionError) {
    return { success: false, code: "OPERATIONS_STATE_CONFLICT", message: "The record changed. Refresh before retrying." };
  }
  if (error instanceof mongoose.Error.ValidationError) {
    console.error(context, { name: error.name, fields: Object.entries(error.errors).map(([path, issue]) => ({ path, kind: issue.kind, name: issue.name })) });
    return { success: false, code: "INVALID_STUDENT_DATA", message: "Student data failed validation. Review the application details." };
  }

  if (
    isDuplicateKeyError(
      error,
    )
  ) {
    console.error(context, { code: "DUPLICATE_RECORD" });

    return {
      success: false,
      message:
        "A duplicate student record already exists.",
      code:
        "DUPLICATE_RECORD",
    };
  }

  console.error(
    context,
    error,
  );

  return {
    success: false,
    message:
      "Unable to process the student operation right now. Please try again later.",
    code:
      "INTERNAL_SERVER_ERROR",
  };
}




export interface StudentOperationsDashboardQuery {
  applicationStatus?: string;
  assessmentStatus?: string;
  internshipStatus?: string;
  paymentStatus?: string;
  studentOpsApprovalStatus?: string;
  studentOpsStatus?: string;
  dashboardStatus?: string;
  internshipPlanCode?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface StudentOperationsDashboardStudent {
  id: string;
  mainStudentId: string;
  studentId: string;
  dashboardStudentId: string;
  applicationId: string;
  fullName: string;
  email: string;
  phone: string;
  applicationStatus: string;
  assessmentStatus: string;
  internshipStatus: string;
  internshipPlan: string;
  internshipPlanCode: "ONE_MONTH" | "THREE_MONTHS" | "SIX_MONTHS" | "";
  internshipDurationMonths: number;
  internshipDurationDays: number;
  internshipTrack: string;
  paymentStatus: string;
  paymentAmount: number;
  paymentCurrency: string;
  paymentAttemptGroupId: string;
  razorpayCheckoutExpiresAt?: Date;
  paymentExpiredAt?: Date;
  paymentVerificationSource: string;
  paymentCompletedAt?: Date;
  paymentVerifiedAt?: Date;
  studentOpsApprovalStatus: string;
  studentOpsStatus: string;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
  dashboardCredentialsGenerated: boolean;
  learningStatus: string;
  taskCompletionPercentage: number;
  learningProgressPercentage: number;
  attendancePercentage: number;
  weeklyAssessmentStatus: string;
  saturdayAssessmentStatus: string;
  projectStatus: string;
  certificateStatus: string;
  certificateId: string;
  createdAt?: Date;
  updatedAt?: Date;
}

function sanitizeOperationsDashboardStudent(
  value: Record<string, unknown>,
): StudentOperationsDashboardStudent {
  return {
    id: objectIdString(value._id),
    mainStudentId: cleanString(value.mainStudentId),
    studentId: normalizeId(value.studentId),
    dashboardStudentId: normalizeId(value.dashboardStudentId),
    applicationId: normalizeId(value.applicationId),
    fullName: cleanString(value.fullName),
    email: normalizeEmail(value.email),
    phone: cleanString(value.phone),
    applicationStatus: cleanString(value.applicationStatus) || "unknown",
    assessmentStatus: cleanString(value.assessmentStatus) || "not-started",
    internshipStatus: cleanString(value.internshipStatus) || "not-started",
    internshipPlan: cleanString(value.internshipPlan),
    internshipPlanCode: getInternshipPlanByCode(value.internshipPlanCode || value.internshipPlan)
      ? getInternshipPlanCode(getInternshipPlanByCode(value.internshipPlanCode || value.internshipPlan) as InternshipPlan)
      : "",
    internshipDurationMonths: numberValue(value.internshipDurationMonths),
    internshipDurationDays: numberValue(value.internshipDurationDays),
    internshipTrack: cleanString(value.internshipTrack),
    paymentStatus: cleanString(value.paymentStatus) || "unpaid",
    paymentAmount: numberValue(value.paymentAmount),
    paymentCurrency: cleanString(value.paymentCurrency).toUpperCase() || "INR",
    paymentAttemptGroupId: cleanString(value.paymentAttemptGroupId),
    razorpayCheckoutExpiresAt: dateOrNull(value.razorpayCheckoutExpiresAt) || undefined,
    paymentExpiredAt: dateOrNull(value.paymentExpiredAt) || undefined,
    paymentVerificationSource: cleanString(value.paymentVerificationSource),
    paymentCompletedAt: dateOrNull(value.paymentCompletedAt) || undefined,
    paymentVerifiedAt: dateOrNull(value.paymentVerifiedAt) || undefined,
    studentOpsApprovalStatus:
      cleanString(value.studentOpsApprovalStatus) ||
      cleanString(value.operationsApprovalStatus) ||
      "pending",
    studentOpsStatus:
      cleanString(value.studentOpsStatus) ||
      cleanString(value.operationsStatus) ||
      "not-ready",
    dashboardStatus: cleanString(value.dashboardStatus) || "locked",
    dashboardLoginEnabled: booleanValue(value.dashboardLoginEnabled),
    dashboardCredentialsGenerated:
      booleanValue(value.dashboardCredentialsGenerated),
    learningStatus: cleanString(value.learningStatus) || "not-started",
    taskCompletionPercentage: Math.min(
      100,
      Math.max(0, numberValue(value.taskCompletionPercentage)),
    ),
    learningProgressPercentage: Math.min(
      100,
      Math.max(0, numberValue(value.learningProgressPercentage)),
    ),
    attendancePercentage: Math.min(
      100,
      Math.max(0, numberValue(value.attendancePercentage)),
    ),
    weeklyAssessmentStatus:
      cleanString(value.weeklyAssessmentStatus) || "locked",
    saturdayAssessmentStatus:
      cleanString(value.saturdayAssessmentStatus) || "locked",
    projectStatus: cleanString(value.projectStatus) || "not-started",
    certificateStatus:
      cleanString(value.certificateStatus) || "not-eligible",
    certificateId: cleanString(value.certificateId),
    createdAt: dateOrNull(value.createdAt) || undefined,
    updatedAt: dateOrNull(value.updatedAt) || undefined,
  };
}

function buildOperationsDashboardFilter(
  input: StudentOperationsDashboardQuery,
): Record<string, unknown> {
  const filter: Record<string, unknown> = {};
  const statusFields = [
    "applicationStatus",
    "assessmentStatus",
    "internshipStatus",
    "paymentStatus",
    "studentOpsApprovalStatus",
    "studentOpsStatus",
    "dashboardStatus",
  ] as const;

  for (const field of statusFields) {
    const value = cleanString(input[field]).slice(0, 80);
    if (value) {
      if (field === "studentOpsApprovalStatus") {
        filter.$and = [
          ...((filter.$and as Record<string, unknown>[] | undefined) || []),
          {
            $or: [
              { studentOpsApprovalStatus: value },
              { operationsApprovalStatus: value },
            ],
          },
        ];
      } else if (field === "studentOpsStatus") {
        filter.$and = [
          ...((filter.$and as Record<string, unknown>[] | undefined) || []),
          {
            $or: [
              { studentOpsStatus: value },
              { operationsStatus: value },
            ],
          },
        ];
      } else {
        filter[field] = value;
      }
    }
  }

  const planCode = cleanString(input.internshipPlanCode).toUpperCase();
  if (["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"].includes(planCode)) {
    filter.internshipPlanCode = planCode;
  }

  const search = cleanString(input.search).slice(0, 120);
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");
    filter.$and = [
      ...((filter.$and as Record<string, unknown>[] | undefined) || []),
      {
        $or: [
          { fullName: regex },
          { email: regex },
          { phone: regex },
          { studentId: regex },
          { dashboardStudentId: regex },
          { applicationId: regex },
        ],
      },
    ];
  }

  return filter;
}

export async function getStudentOperationsDashboardRecord(
  identifier: string,
): Promise<ServiceResult<StudentOperationsDashboardStudent>> {
  try {
    const id = assertNonEmpty(identifier, "Student identifier").slice(0, 150);
    const OperationsModel = await getStudentOperationsModel();
    const normalized = normalizeId(id);
    const query = mongoose.isValidObjectId(id)
      ? {
          $or: [
            { _id: id },
            { mainStudentId: id },
            { studentId: normalized },
            { dashboardStudentId: normalized },
            { applicationId: normalized },
          ],
        }
      : {
          $or: [
            { mainStudentId: id },
            { studentId: normalized },
            { dashboardStudentId: normalized },
            { applicationId: normalized },
          ],
        };

    const record = await OperationsModel.findOne(query)
      .select(
        "-dashboardPasswordHash -passwordHash -loginPasswordHash -__v",
      )
      .lean()
      .exec();

    if (!record) {
      return {
        success: false,
        message: "Student Operations record was not found.",
        code: "STUDENT_NOT_FOUND",
      };
    }

    return {
      success: true,
      message: "Student Operations record loaded successfully.",
      data: sanitizeOperationsDashboardStudent(record),
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] getStudentOperationsDashboardRecord",
      error,
    );
  }
}

export async function listStudentOperationsDashboardRecords(
  input: StudentOperationsDashboardQuery = {},
): Promise<
  ServiceResult<{
    students: StudentOperationsDashboardStudent[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>
> {
  try {
    const OperationsModel = await getStudentOperationsModel();
    const page = Math.min(
      10000,
      Math.max(1, Math.floor(numberValue(input.page, 1))),
    );
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(numberValue(input.limit, 25))),
    );
    const filter = buildOperationsDashboardFilter(input);
    const skip = (page - 1) * limit;

    const [records, total] = await Promise.all([
      OperationsModel.find(filter)
        .select(
          "-dashboardPasswordHash -passwordHash -loginPasswordHash -__v",
        )
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      OperationsModel.countDocuments(filter).exec(),
    ]);

    return {
      success: true,
      message: "Student Operations records loaded successfully.",
      data: {
        students: records.map((record: Record<string, unknown>) =>
          sanitizeOperationsDashboardStudent(record),
        ),
        total,
        page,
        limit,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  } catch (error) {
    return handleServiceError(
      "[StudentService] listStudentOperationsDashboardRecords",
      error,
    );
  }
}


const studentService = {
  getStudent,
  getStudentByApplicationId,
  listStudents,
  getStudentOperationsDashboardRecord,
  listStudentOperationsDashboardRecords,

  approveApplication,
  rejectApplication,
  resendCredentials,

  startAssessment,
  submitAssessmentResult,

  selectInternship,
  abandonInternshipSelection,

  markPaymentPending,
  recordVerifiedPayment,

  approveStudentOperations,

  generateDashboardCredentials,
  reconcileStudentEnrollment,
  updateDashboardStatus,
  canAccessDashboard,

  updateLearningProgress,
  recordWeeklyAssessment,

  updateProjectStatus,
  completeInternship,

  verifyCertificate,

  changeMainPassword,
  changeDashboardPassword,

  suspendStudent,
  reactivateStudent,

  unlockMainLogin,
  unlockDashboardLogin,
};

export default studentService;

