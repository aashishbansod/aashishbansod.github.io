import "server-only";
import type { NextRequest } from "next/server";
import connectDB from "@/lib/db";
import { connectStudentDB } from "@/lib/student-db";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, ADMIN_AUTH_COOKIE_NAME, verifyAccessToken, getVerifiedStudentDashboardFromToken, getVerifiedMainAdminFromToken } from "@/lib/auth";
import { requireStudentAdminPermissions } from "@/lib/student-admin-auth";
import Student, { hasStudentMainAdminApproval } from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { requireStudentOperationsTrainingAccess, StudentOperationsServiceError } from "@/services/student-operations.service";
import type { Connection } from "mongoose";
import { getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, type StudentTaskEnrollment } from "@/models/StudentTask";

import { PlacementError, getPlacementModel, ensurePlacementIndexes, createPlacement as createRecord, updatePlacement as updateRecord, transitionPlacement as transitionRecord, listAvailablePlacements, serializePlacement, PLACEMENT_STATUSES, type PlacementActor, type PlacementAction, type PlacementStatus, type CreatePlacementInput, type UpdatePlacementInput } from "@/models/Placement";
import { applyForPlacement, reviewPlacementApplication, withdrawPlacementApplication, listStudentPlacementApplications, listAdminPlacementApplications, getPlacementApplicationModel, serializePlacementApplication, type ApplyPlacementInput, type ReviewPlacementApplicationInput, type PlacementApplicationStatus } from "@/models/PlacementApplication";

const QUERY_TIMEOUT = 8000;
const DAY_MS = 86400000;
type JsonRecord = Record<string, unknown>;
function fail(code: string, message: string, statusCode = 400): never { throw new PlacementError(code, message, statusCode); }
function stringValue(
  value: unknown,
  field: string,
  max: number,
  min = 1,
): string {
  if (typeof value !== "string") {
    fail(
      "INVALID_STRING",
      `${field} must be a string.`,
    );
  }
  const result = value.normalize("NFKC").trim();
  if (
    result.length < min ||
    result.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
      result,
    )
  ) {
    fail(
      "INVALID_FIELD_LENGTH",
      `${field} contains invalid content or length.`,
    );
  }
  return result;
}
function dateValue(
  value: unknown,
  field: string,
): Date {
  const date =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : null;
  if (!date || !Number.isFinite(date.getTime())) {
    fail(
      "INVALID_ENROLLMENT_DATE",
      `${field} requires verification.`,
      409,
    );
  }
  return date;
}
async function loadEnrollment(
  studentId: string,
): Promise<StudentTaskEnrollment> {
  if (!/^[a-fA-F0-9]{24}$/.test(studentId)) {
    fail(
      "INVALID_STUDENT_REFERENCE",
      "Student identity requires reconciliation.",
      409,
    );
  }
  const document = await Student.findById(
    studentId,
  )
    .select(
      [
        "studentId",
        "emailVerified", "dashboardMustChangePassword", "operationsSyncStatus", "studentOpsStatus", "dashboardSessionVersion", "dashboardCredentialsExpiresAt", "adminApprovedBy", "adminApprovedAt", "paymentStatus", "paymentRefundedAt", "internshipTrack",
        "isActive",
        "accountLocked",
        "lockedUntil",
        "journeyExpired",
        "journeyExpiresAt",
        "credentialsExpiresAt",
        "applicationId",
        "email",
        "applicationStatus",
        "adminApprovalStatus",
        "assessmentStatus",
        "resultStatus",
        "studentOpsApprovalStatus",
        "dashboardStudentId",
        "internId",
        "selectedInternshipDomain",
        "internshipDomain",
        "internshipPlanCode",
        "internshipDurationDays",
        "internshipStartedAt",
        "internshipEndsAt",
        "internshipStatus",
        "dashboardStatus",
        "dashboardLoginEnabled",
        "dashboardAccountLocked",
        "razorpayOrderId",
        "razorpayPaymentId",
        "paymentReconciliationRequired",
        "paymentRefundAmount",
      ].join(" "),
    )
    .maxTimeMS(QUERY_TIMEOUT)
    .lean()
    .exec();
  if (!document) {
    fail(
      "STUDENT_NOT_FOUND",
      "Student enrollment was not found.",
      404,
    );
  }
  const student =
    document as unknown as JsonRecord;
  const permanentId =
    student.dashboardStudentId ??
    student.internId;
  if (typeof permanentId !== "string" || !permanentId.trim()) {
    fail(
      "INTERN_ID_MISMATCH",
      "Permanent Intern ID requires verification.",
      409,
    );
  }
  const plan = getStudentTaskPlan(
    student.internshipPlanCode,
  );
  if (
    !plan ||
    student.internshipDurationDays !==
      plan.durationDays
  ) {
    fail(
      "INVALID_ENROLLMENT_PLAN",
      "Student internship plan requires verification.",
      409,
    );
  }
  const startedAt = dateValue(
    student.internshipStartedAt,
    "internshipStartedAt",
  );
  const endsAt = dateValue(
    student.internshipEndsAt,
    "internshipEndsAt",
  );
  if (
    endsAt.getTime() - startedAt.getTime() !==
    plan.durationDays * DAY_MS
  ) {
    fail(
      "INVALID_ENROLLMENT_PERIOD",
      "Internship dates do not match the selected plan.",
      409,
    );
  }
  if (
    !hasStudentMainAdminApproval(document) ||
    student.emailVerified !== true || student.dashboardMustChangePassword !== false || student.operationsSyncStatus !== "synced" || student.studentOpsStatus !== "active" || student.paymentStatus !== "paid" || student.paymentRefundedAt != null ||
    student.isActive !== true ||
    student.accountLocked === true ||
    student.journeyExpired === true ||
    student.applicationStatus !== "approved" ||
    student.adminApprovalStatus !== "approved" ||
    (
      student.assessmentStatus !== "passed" ||
      student.resultStatus !== "passed"
    ) ||
    student.studentOpsApprovalStatus !== "approved" ||
    student.dashboardAccountLocked === true
  ) {
    fail(
      "ENROLLMENT_APPROVAL_REQUIRED",
      "Student enrollment is not authorized for placement access.",
      403,
    );
  }
  if (student.lockedUntil != null && dateValue(student.lockedUntil, "lockedUntil").getTime() > Date.now()) fail("ACCOUNT_LOCKED", "Student account is locked.", 403);
  for (const value of [student.journeyExpiresAt, student.credentialsExpiresAt]) {
    if (value != null && dateValue(value, "accessExpiry").getTime() <= Date.now()) fail("ACCESS_EXPIRED", "Student access has expired.", 403);
  }
  const orderId = stringValue(
    student.razorpayOrderId,
    "paymentOrderId",
    128,
  );
  const paymentId = stringValue(
    student.razorpayPaymentId,
    "paymentId",
    128,
  );
  const payments = await Payment.find({
    orderId,
    paymentId,
  })
    .limit(2)
    .maxTimeMS(QUERY_TIMEOUT)
    .exec();
  if (payments.length !== 1) {
    fail(
      "PAYMENT_RECONCILIATION_REQUIRED",
      "A unique verified payment record is required.",
      409,
    );
  }
  const payment = payments[0];
  const paymentData =
    payment.toObject() as unknown as JsonRecord;
  const owner = String(payment.studentId);
  if (
    (
      owner !== studentId &&
      owner !== String(student.studentId)
    ) ||
    String(payment.email).toLowerCase() !==
      String(student.email).toLowerCase() ||
    (
      paymentData.applicationId &&
      String(paymentData.applicationId) !==
        String(student.applicationId)
    ) ||
    normalizeStudentTaskDomain(payment.internship) !== normalizeStudentTaskDomain(stringValue(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain, "internshipDomain", 160)) ||
    payment.planCode !== plan.code ||
    payment.planDurationDays !== plan.durationDays ||
    payment.amount !== plan.amount ||
    payment.currency !== "INR" ||
    payment.status !== "success" ||
    paymentData.archivedAt ||
    paymentData.reconciliationRequired === true ||
    student.paymentReconciliationRequired === true ||
    Number(paymentData.totalRefundedAmount ?? 0) !== 0 ||
    Number(paymentData.totalRefundedAmountInPaise ?? 0) !== 0 ||
    Number(student.paymentRefundAmount ?? 0) !== 0 ||
    [
      "pending",
      "processing",
      "failed",
    ].includes(
      String(paymentData.reconciliationStatus),
    ) ||
    !hasVerifiedPaymentEvidence(payment)
  ) {
    fail(
      "PAYMENT_VERIFICATION_FAILED",
      "Student payment requires reconciliation.",
      409,
    );
  }
  return {
    studentId,
    internId: permanentId,
    domain: stringValue(
      student.internshipTrack || student.selectedInternshipDomain ||
        student.internshipDomain,
      "internshipDomain",
      160,
    ),
    planCode: plan.code,
    durationDays: plan.durationDays,
    internshipStartedAt: startedAt,
    internshipEndsAt: endsAt,
    internshipStatus: String(
      student.internshipStatus ?? "",
    ),
    dashboardStatus: String(
      student.dashboardStatus ?? "",
    ),
    dashboardLoginEnabled:
      student.dashboardLoginEnabled === true,
    dashboardAccountLocked: false,
    mainAdminApproved: true,
    assessmentPassed: true,
    paymentVerified: true,
    paymentReconciliationRequired: false,
    paymentRefundAmount: 0,
    studentOperationsApproved: true,
  };
}

function assertOrigin(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if ((site && site !== "same-origin" && site !== "none") || (origin && origin !== request.nextUrl.origin)) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !origin) fail("INVALID_ORIGIN", "Request origin required.", 403);
}

async function authenticate(request: NextRequest) {
  assertOrigin(request);
  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value) return fail("UNAUTHORIZED", "Student dashboard login required.", 401);
  const token = verifyAccessToken(cookies[0].value);
  const user = await getVerifiedStudentDashboardFromToken(cookies[0].value);
  if (!token || !user || token.role !== "student" || token.sessionType !== "student-dashboard" || user.id !== token.sub || user.identifier !== token.identifier || user.sessionVersion !== token.sessionVersion || typeof token.sessionVersion !== "number" || !Number.isSafeInteger(token.sessionVersion) || token.sessionVersion < 0) return fail("INVALID_SESSION", "Invalid dashboard session.", 401);
  try {
    const access = await requireStudentOperationsTrainingAccess({ mainStudentId: token.sub, sessionVersion: token.sessionVersion, issuedAt: new Date(token.iat * 1000) }, "placement");
    return { user, token, access };
  } catch (error) {
    if (error instanceof StudentOperationsServiceError) return fail(error.code, error.message, error.statusCode);
    throw error;
  }
}

function identifier(value: string, prefix: "CN-PLC" | "CN-PA") {
  if (typeof value !== "string" || !new RegExp(`^${prefix}-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$`).test(value)) fail("INVALID_ID", "Invalid identifier.");
  return value;
}
function pagination(page = 1, limit = 20) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_PAGINATION", "Invalid pagination.");
  return { page, limit };
}
function versionCheck(version: number) {
  if (!Number.isSafeInteger(version) || version < 0) fail("INVALID_VERSION", "Invalid record version.");
}
async function actorFor(request: NextRequest, mainOnly = false): Promise<PlacementActor> {
  assertOrigin(request);
  const cookies = request.cookies.getAll(ADMIN_AUTH_COOKIE_NAME);
  if (cookies.length) {
    if (cookies.length !== 1 || !cookies[0].value) fail("INVALID_SESSION", "Invalid administrator session.", 401);
    const user = await getVerifiedMainAdminFromToken(cookies[0].value);
    if (!user) return fail("PERMISSION_DENIED", "Verified Main Admin authorization required.", 403);
    return { id: user.id, role: "Main Admin", authenticated: true, active: true, mainAdminApproved: true };
  }
  if (mainOnly) fail("MAIN_ADMIN_REQUIRED", "Main Admin authorization required.", 403);
  const admin = await requireStudentAdminPermissions(request, ["students", "internships", "manageInternshipPlacement"]);
  return { id: admin.id, role: "Student Operations Admin", authenticated: true, active: true, mainAdminApproved: admin.mainAdminApproved, permissions: admin.effectivePermissions };
}
async function adminContext(request: NextRequest, mainOnly = false) {
  const actor = await actorFor(request, mainOnly);
  await connectDB();
  return { actor, connection: await connectStudentDB() };
}
async function studentContext(request: NextRequest) {
  const { user, token, access } = await authenticate(request);
  await connectDB();
  const connection = await connectStudentDB();
  const enrollment = await loadEnrollment(user.id);
  if (enrollment.internId !== user.identifier || String(access.mainStudentId) !== user.id || enrollment.planCode !== access.plan.code || enrollment.internshipStartedAt.getTime() !== access.internshipStartedAt?.getTime() || enrollment.internshipEndsAt.getTime() !== access.internshipEndsAt?.getTime()) fail("ENROLLMENT_CHANGED", "Enrollment requires verification.", 409);
  assertStudentTaskEnrollment(enrollment);
  const current = await authenticate(request);
  if (current.token.jti !== token.jti || current.user.id !== user.id || current.access.plan.code !== access.plan.code || current.access.internshipStartedAt?.getTime() !== enrollment.internshipStartedAt.getTime() || current.access.internshipEndsAt?.getTime() !== enrollment.internshipEndsAt.getTime()) fail("AUTHORIZATION_CHANGED", "Refresh and sign in again.", 409);
  return { connection, enrollment };
}
const indexPromises = new WeakMap<Connection, Promise<void>>();
async function ensureIndexes(connection: Connection) {
  let pending = indexPromises.get(connection);
  if (!pending) {
    pending = ensurePlacementIndexes(connection).catch(error => { indexPromises.delete(connection); throw error; });
    indexPromises.set(connection, pending);
  }
  await pending;
}
export async function createPlacement(request: NextRequest, input: CreatePlacementInput) {
  const { connection } = await adminContext(request);
  await ensureIndexes(connection);
  return (await createRecord(connection, await actorFor(request), input)).toObject();
}
export async function updatePlacement(request: NextRequest, id: string, version: number, input: UpdatePlacementInput) {
  identifier(id, "CN-PLC"); versionCheck(version);
  const { connection } = await adminContext(request);
  return (await updateRecord(connection, await actorFor(request), id, version, input)).toObject();
}
export async function transitionPlacement(request: NextRequest, id: string, version: number, action: PlacementAction, reason?: string) {
  identifier(id, "CN-PLC"); versionCheck(version);
  const mainOnly = action === "publish" || action === "return-to-draft";
  const { connection } = await adminContext(request, mainOnly);
  return (await transitionRecord(connection, await actorFor(request, mainOnly), id, version, action, reason)).toObject();
}
export async function listAdminPlacements(request: NextRequest, options: { page?: number; limit?: number; status?: PlacementStatus; domain?: string; planCode?: string } = {}) {
  const { connection } = await adminContext(request);
  const { page, limit } = pagination(options.page, options.limit);
  const filter: Record<string, unknown> = {};
  if (options.status !== undefined) { if (!PLACEMENT_STATUSES.includes(options.status)) fail("INVALID_STATUS", "Invalid placement status."); filter.status = options.status; }
  if (options.domain !== undefined) { const domain = normalizeStudentTaskDomain(stringValue(options.domain, "domain", 160)); if (!domain) fail("INVALID_DOMAIN", "Invalid domain."); filter.domainKeys = domain; }
  if (options.planCode !== undefined) { const plan = getStudentTaskPlan(options.planCode); if (!plan || plan.code !== options.planCode) fail("INVALID_PLAN", "Invalid plan."); filter["eligibility.planCode"] = plan.code; }
  const model = await getPlacementModel(connection);
  const [placements, total] = await Promise.all([model.find(filter).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).lean().exec(), model.countDocuments(filter).maxTimeMS(QUERY_TIMEOUT).exec()]);
  await actorFor(request);
  return { placements, total, page, limit, totalPages: Math.ceil(total / limit) };
}
export async function listStudentPlacements(request: NextRequest, options: { page?: number; limit?: number } = {}) {
  const { connection, enrollment } = await studentContext(request);
  const result = await listAvailablePlacements(connection, enrollment, pagination(options.page, options.limit));
  await studentContext(request);
  return result;
}
export async function getStudentPlacement(request: NextRequest, id: string) {
  identifier(id, "CN-PLC");
  const { connection, enrollment } = await studentContext(request);
  const record = await (await getPlacementModel(connection)).findOne({ placementId: id, status: "published" }).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  const placement = record ? serializePlacement(record, enrollment) : null;
  if (!placement) fail("NOT_FOUND", "Placement unavailable.", 404);
  const application = await (await getPlacementApplicationModel(connection)).findOne({ placementId: id, studentId: enrollment.studentId, internId: enrollment.internId, domainKey: normalizeStudentTaskDomain(enrollment.domain), planCode: enrollment.planCode, durationDays: enrollment.durationDays, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt }).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  await studentContext(request);
  return { placement, application: application ? serializePlacementApplication(application) : null };
}
export async function applyPlacement(request: NextRequest, input: ApplyPlacementInput) {
  const { connection, enrollment } = await studentContext(request);
  return applyForPlacement(connection, enrollment, input);
}
export async function withdrawApplication(request: NextRequest, id: string, version: number) {
  identifier(id, "CN-PA"); versionCheck(version);
  const { connection, enrollment } = await studentContext(request);
  return withdrawPlacementApplication(connection, enrollment, id, version);
}
export async function listMyPlacementApplications(request: NextRequest, page = 1, limit = 20) {
  pagination(page, limit);
  const { connection, enrollment } = await studentContext(request);
  const result = await listStudentPlacementApplications(connection, enrollment, page, limit);
  await studentContext(request);
  return result;
}
export async function listPlacementApplications(request: NextRequest, options: { page?: number; limit?: number; placementId?: string; status?: PlacementApplicationStatus } = {}) {
  const { connection, actor } = await adminContext(request);
  const result = await listAdminPlacementApplications(connection, actor, options);
  await actorFor(request);
  return result;
}
export async function reviewApplication(request: NextRequest, input: ReviewPlacementApplicationInput) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !["applicationId", "expectedVersion", "status", "feedback", "interviewAt", "interviewMode", "interviewDetails"].includes(key))) fail("INVALID_INPUT", "Invalid review input.");
  identifier(input.applicationId, "CN-PA"); versionCheck(input.expectedVersion);
  if (!["shortlisted", "interview", "selected", "rejected"].includes(input.status)) fail("INVALID_STATUS", "Invalid review status.");
  const { connection } = await adminContext(request, input.status === "selected");
  const application = await (await getPlacementApplicationModel(connection)).findOne({ applicationId: input.applicationId }).select("studentId placementId status").maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (!application) fail("NOT_FOUND", "Application unavailable.", 404);
  const enrollment = await loadEnrollment(application.studentId);
  assertStudentTaskEnrollment(enrollment);
  if (input.status === "selected") fail("VACANCY_TRANSACTION_REQUIRED", "Final selection requires atomic vacancy and application updates. Contact Main Admin.", 503);
  return reviewPlacementApplication(connection, await actorFor(request), enrollment, input);
}
const placementService = { createPlacement, updatePlacement, transitionPlacement, listAdminPlacements, listStudentPlacements, getStudentPlacement, applyPlacement, withdrawApplication, listMyPlacementApplications, listPlacementApplications, reviewApplication };
export default placementService;
