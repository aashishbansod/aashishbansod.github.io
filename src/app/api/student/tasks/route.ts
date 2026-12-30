import { privatePdf } from "@/lib/private-assignment";
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID, createHash } from "node:crypto";
import mongoose from "mongoose";
import connectDB, { connectStudentDB } from "@/lib/db";
import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken, isStudentDashboardSession, getVerifiedStudentDashboardFromToken } from "@/lib/auth";
import { getStudentOperationsModel, isStudentOperationsSessionValid } from "@/models/StudentOperations";
import Application from "@/models/Application";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import { getAssessmentAttemptModel, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import { StudentTaskServiceError, submitStudentTask as submitVerifiedTask } from "@/services/student-task.service";
import Student from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getStudentTaskModel, getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, listAvailableStudentTasks, serializeStudentTask, StudentTaskModelError, type StudentTaskEnrollment } from "@/models/StudentTask";
import { draftStore, saveRevision } from "./drafts";
import { getStudentSubmissionModel, normalizeStudentFrontendCode, listStudentSubmissions, getStudentSubmissionById, calculateStudentTaskProgress, StudentSubmissionModelError, STUDENT_SUBMISSION_STATUSES, type CreateStudentSubmissionInput } from "@/models/StudentSubmission";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MAX_BODY_BYTES = 1310720;
const QUERY_TIMEOUT = 8000;
const DAY_MS = 86400000;
type JsonRecord = Record<string, unknown>;
class RouteError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "RouteError";
  }
}
function fail(
  code: string,
  message: string,
  statusCode = 400,
): never {
  throw new RouteError(code, message, statusCode);
}
function headers(requestId: string): HeadersInit {
  return {
    "CDN-Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie",
    "X-Content-Type-Options": "nosniff",
    "X-Request-Id": requestId,
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Allow": "GET, POST, OPTIONS",
  };
}
function success(
  requestId: string,
  data: unknown,
  status = 200,
) {
  return NextResponse.json(
    {
      success: true,
      data,
      requestId,
      generatedAt: new Date().toISOString(),
    },
    {
      status,
      headers: headers(requestId),
    },
  );
}
function failure(
  requestId: string,
  code: string,
  message: string,
  status: number,
) {
  return NextResponse.json(
    {
      success: false,
      code,
      message,
      requestId,
    },
    {
      status,
      headers: {
        ...headers(requestId),
        ...(status === 503
          ? { "Retry-After": "5" }
          : {}),
      },
    },
  );
}
function record(value: unknown): JsonRecord {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    fail(
      "INVALID_OBJECT",
      "A valid JSON object is required.",
    );
  }
  return value as JsonRecord;
}
function allowedFields(
  value: JsonRecord,
  fields: readonly string[],
) {
  const allowed = new Set(fields);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      fail(
        "UNSUPPORTED_FIELD",
        `Unsupported field: ${key}`,
      );
    }
  }
}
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
function integer(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    fail(
      "INVALID_INTEGER",
      `${field} must be an integer between ${min} and ${max}.`,
    );
  }
  return value;
}
function enumValue<T extends string>(
  value: unknown,
  values: readonly T[],
  field: string,
): T {
  if (
    typeof value !== "string" ||
    !values.includes(value as T)
  ) {
    fail(
      "INVALID_ENUM",
      `Invalid ${field}.`,
    );
  }
  return value as T;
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
function queryInteger(
  params: URLSearchParams,
  field: string,
  fallback: number,
  maximum: number,
) {
  const raw = params.get(field);
  if (raw === null) {
    return fallback;
  }
  if (!/^[1-9]\d*$/.test(raw)) {
    fail(
      "INVALID_QUERY",
      `Invalid ${field}.`,
    );
  }
  return integer(
    Number(raw),
    field,
    1,
    maximum,
  );
}
function queryString(
  params: URLSearchParams,
  field: string,
  max: number,
) {
  const value = params.get(field);
  if (
    value === null ||
    value === "" ||
    value === "all"
  ) {
    return undefined;
  }
  return stringValue(value, field, max);
}
async function readBody(
  request: NextRequest,
): Promise<JsonRecord> {
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") fail("UNSUPPORTED_CONTENT_ENCODING", "Compressed request bodies are not supported.", 415);
  const contentType =
    request.headers.get("content-type") ?? "";
  if (
    contentType.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    fail(
      "UNSUPPORTED_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415,
    );
  }
  const declaredLength =
    request.headers.get("content-length");
  if (
    declaredLength !== null &&
    (
      !/^\d+$/.test(declaredLength) ||
      Number(declaredLength) > MAX_BODY_BYTES
    )
  ) {
    fail(
      "BODY_TOO_LARGE",
      "Request body exceeds the permitted size.",
      413,
    );
  }
  if (!request.body) {
    fail(
      "BODY_REQUIRED",
      "Request body is required.",
    );
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } =
        await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        fail(
          "BODY_TOO_LARGE",
          "Request body exceeds the permitted size.",
          413,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (declaredLength !== null && Number(declaredLength) !== total) fail("INVALID_BODY_LENGTH", "Request body length differs.");
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return record(
      JSON.parse(
        new TextDecoder("utf-8", {
          fatal: true,
        }).decode(bytes),
      ),
    );
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }
    fail(
      "INVALID_JSON",
      "Request body contains invalid JSON.",
    );
  }
}
async function database() {
  await connectDB();
  if (mongoose.connection.readyState !== 1) fail("DATABASE_UNAVAILABLE", "Main database is unavailable.", 503);
  const connection = await connectStudentDB();
  if (
    !connection ||
    connection.readyState !== 1
  ) {
    fail(
      "DATABASE_UNAVAILABLE",
      "Student database is unavailable.",
      503,
    );
  }
  return connection;
}
async function loadEnrollment(
  session: NonNullable<ReturnType<typeof verifyAccessToken>>,
): Promise<StudentTaskEnrollment> {
  const studentId = session.sub;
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
        "studentId", "flowVersion", "applicantId", "selectionAssessmentDomain", "selectionAttemptId", "selectionAssessmentId", "assessmentScore", "resultDeclaredAt", "paymentCompletedAt", "updatedAt",
        "isActive",
        "accountLocked",
        "lockedUntil",
        "emailVerified", "adminApprovedBy", "adminApprovedAt", "studentOpsApprovedBy", "studentOpsApprovedAt",
        "internshipId", "internshipTrack", "operationsSyncStatus", "dashboardSessionVersion",
        "dashboardCredentialsGenerated", "dashboardCredentialsGeneratedAt", "dashboardCredentialsExpiresAt",
        "dashboardCredentialsEmailSent", "dashboardCredentialsEmailSentAt", "dashboardMustChangePassword",
        "dashboardPasswordChangedAt", "dashboardDeactivatedAt", "dashboardSessionsRevokedAt", "paymentStatus",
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
        "internshipDurationMonths", "paymentAmount",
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
      plan.durationDays || student.internshipDurationMonths !== plan.durationMonths || student.paymentAmount !== plan.amount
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
    student.isActive !== true ||
    student.accountLocked === true ||
    student.emailVerified !== true ||
    student.dashboardDeactivatedAt != null ||
    student.paymentStatus !== "paid" ||
    student.applicationStatus !== "approved" ||
    student.adminApprovalStatus !== "approved" ||
    (
      !["passed", "evaluated"].includes(String(student.assessmentStatus)) ||
      student.resultStatus !== "passed"
    ) ||
    student.studentOpsApprovalStatus !== "approved" ||
    student.dashboardAccountLocked === true
  ) {
    fail(
      "ENROLLMENT_APPROVAL_REQUIRED",
      "Student enrollment is not authorized for task review.",
      403,
    );
  }
  if (student.lockedUntil != null && dateValue(student.lockedUntil, "lockedUntil").getTime() > Date.now()) fail("ACCOUNT_LOCKED", "Student account is locked.", 403);
  const now = new Date();
  const time = (value: unknown) => value == null ? null : dateValue(value, "enrollment evidence").getTime();
  const generated = time(student.dashboardCredentialsGeneratedAt);
  const delivered = time(student.dashboardCredentialsEmailSentAt);
  const changed = time(student.dashboardPasswordChangedAt);
  const revoked = time(student.dashboardSessionsRevokedAt);
  const issued = session.iat * 1000;
  const version = session.sessionVersion;
  if (!Number.isSafeInteger(version) || typeof version !== "number" || version < 0 || version !== student.dashboardSessionVersion || !Number.isSafeInteger(session.iat) || !Number.isSafeInteger(session.exp) || issued > now.getTime() || session.exp * 1000 <= now.getTime() || session.exp * 1000 > endsAt.getTime() || (revoked !== null && issued <= revoked)) fail("SESSION_REVOKED", "Please sign in again.", 401);
  if (startedAt > now || endsAt <= now || student.internshipStatus !== "active" || student.dashboardStatus !== "active" || student.dashboardLoginEnabled !== true) fail("ACCESS_EXPIRED", "Active internship access is required.", 403);
  if (student.dashboardMustChangePassword !== false) fail("PASSWORD_CHANGE_REQUIRED", "Change your initial dashboard password first.", 403);
  if (!/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(permanentId) || session.identifier !== permanentId || student.operationsSyncStatus !== "synced" || student.dashboardCredentialsGenerated !== true || generated === null || generated > now.getTime() || time(student.dashboardCredentialsExpiresAt) !== endsAt.getTime() || student.dashboardCredentialsEmailSent !== true || delivered === null || delivered < generated || delivered > now.getTime() || changed === null || changed < generated || changed > issued + 999) fail("ENROLLMENT_SYNC_REQUIRED", "Enrollment requires Student Operations review.", 409);
  for (const [actor, at] of [[student.adminApprovedBy, student.adminApprovedAt], [student.studentOpsApprovedBy, student.studentOpsApprovedAt]]) {
    const approvedAt = time(at);
    if (!/^[a-f0-9]{24}$/i.test(String(actor ?? "")) || approvedAt === null || approvedAt > now.getTime()) fail("ENROLLMENT_APPROVAL_REQUIRED", "Verified administrator approval is required.", 403);
  }
  const operations = await getStudentOperationsModel();
  const mirrors = await operations.find({ mainStudentId: studentId }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (mirrors.length !== 1 || !isStudentOperationsSessionValid(mirrors[0], version, new Date(issued), now)) fail("ENROLLMENT_SYNC_REQUIRED", "Enrollment requires Student Operations review.", 409);
  const mirror = mirrors[0] as unknown as JsonRecord;
  for (const field of ["studentId", "applicationId", "internshipId", "dashboardStudentId", "internshipPlanCode", "internshipDurationDays", "razorpayOrderId", "razorpayPaymentId", "studentOpsApprovedBy", "adminApprovedBy", "internshipDurationMonths", "paymentAmount", "dashboardSessionVersion", "dashboardMustChangePassword"]) {
    if (String(mirror[field] ?? "") !== String(student[field] ?? "")) fail("ENROLLMENT_SYNC_REQUIRED", "Enrollment records differ.", 409);
  }
  for (const field of ["internshipStartedAt", "internshipEndsAt", "dashboardCredentialsGeneratedAt", "dashboardCredentialsExpiresAt", "dashboardCredentialsEmailSentAt", "dashboardPasswordChangedAt", "studentOpsApprovedAt", "adminApprovedAt"]) {
    if (time(mirror[field]) !== time(student[field])) fail("ENROLLMENT_SYNC_REQUIRED", "Enrollment dates differ.", 409);
  }
  if (String(mirror.operationsApprovedBy ?? "") !== String(student.studentOpsApprovedBy ?? "") || time(mirror.operationsApprovedAt) !== time(student.studentOpsApprovedAt)) fail("ENROLLMENT_SYNC_REQUIRED", "Operations approval evidence differs.", 409);
  if (mirror.dashboardCredentialsEmailSent !== true || String(mirror.email).toLowerCase() !== String(student.email).toLowerCase() || normalizeStudentTaskDomain(String(mirror.internshipTrack ?? "")) !== normalizeStudentTaskDomain(String(student.internshipTrack || student.selectedInternshipDomain || (student.internshipDomain ?? "")))) fail("ENROLLMENT_SYNC_REQUIRED", "Enrollment identity differs.", 409);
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
    $or: [{ orderId }, { paymentId }],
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
    payment.orderId !== orderId || payment.paymentId !== paymentId ||
    String(paymentData.internshipId ?? "") !== String(student.internshipId ?? "") ||
    String(payment.email).toLowerCase() !==
      String(student.email).toLowerCase() ||
    (
      String(paymentData.applicationId ?? "") !==
        String(student.applicationId)
    ) ||
    normalizeStudentTaskDomain(payment.internship) !== normalizeStudentTaskDomain(stringValue(student.internshipTrack || student.selectedInternshipDomain || (student.internshipDomain ?? ""), "internshipDomain", 160)) ||
    payment.planCode !== plan.code ||
    payment.planDurationDays !== plan.durationDays ||
    payment.amount !== plan.amount ||
    payment.currency !== "INR" ||
    payment.status !== "success" ||
    paymentData.archivedAt ||
    paymentData.reconciliationRequired === true ||
    student.paymentReconciliationRequired !== false ||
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
  if (student.flowVersion !== 2) fail("OFFICIAL_ENROLLMENT_REQUIRED", "New plan enrollment is required.", 409);
  if (student.flowVersion === 2) {
    const domain = normalizeAssessmentDomain(String(student.selectionAssessmentDomain ?? ""));
    const attemptId = String(student.selectionAttemptId ?? "");
    const assessmentId = String(student.selectionAssessmentId ?? "");
    if (!domain || domain !== normalizeAssessmentDomain(String(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain || "")) || !/^[a-f0-9]{24}$/i.test(attemptId) || !/^[a-f0-9]{24}$/i.test(assessmentId) || !student.applicantId || !student.applicationId) fail("OFFICIAL_ENROLLMENT_REQUIRED", "Official enrollment identity requires verification.", 409);
    const Attempt = await getAssessmentAttemptModel();
    const [attempt, applications] = await Promise.all([
      Attempt.findOne({ _id: attemptId, studentId, flowVersion: 2 }).select("+answerKey").maxTimeMS(QUERY_TIMEOUT).exec(),
      Application.find({ applicationId: String(student.applicationId), flowVersion: 2 }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
    ]);
    const app = applications[0] as unknown as JsonRecord | undefined;
    const declared = dateValue(student.resultDeclaredAt, "resultDeclaredAt").getTime();
    if (!attempt || !hasOfficialAssessmentEvidence(attempt) || attempt.status !== "passed" || attempt.applicationId !== student.applicationId || attempt.applicantId !== student.applicantId || String(attempt.assessmentRef) !== assessmentId || attempt.domainKey !== domain || attempt.totalScore !== student.assessmentScore || attempt.passingMarks !== 36 || dateValue(attempt.resultDeclaredAt, "resultDeclaredAt").getTime() !== declared || dateValue(attempt.resultSynchronizedAt, "resultSynchronizedAt").getTime() !== declared || applications.length !== 1 || !app || app.status !== "approved" || app.emailVerified !== true || app.applicantId !== student.applicantId || app.studentId !== student.studentId || String(app.email).trim().toLowerCase() !== String(student.email).trim().toLowerCase() || String(app.approvedBy) !== String(student.adminApprovedBy) || dateValue(app.approvedAt, "approvedAt").getTime() !== dateValue(student.adminApprovedAt, "adminApprovedAt").getTime() || app.assessmentStatus !== "passed" || String(app.selectionAttemptId) !== attemptId || String(app.selectionAssessmentId) !== assessmentId || app.selectionAssessmentMarks !== student.assessmentScore || app.selectionPassingMarks !== 36 || dateValue(app.selectionCompletedAt, "selectionCompletedAt").getTime() !== declared || normalizeAssessmentDomain(String(app.internshipDomain || app.internshipTrack || "")) !== domain || app.planCode !== plan.code || String(app.internshipId) !== String(student.internshipId) || app.paymentStatus !== "paid" || app.paymentId !== paymentId || dateValue(app.paymentPaidAt, "paymentPaidAt").getTime() !== dateValue(student.paymentCompletedAt, "paymentCompletedAt").getTime() || paymentData.applicantId !== student.applicantId || String(paymentData.selectionAssessmentId) !== assessmentId || String(paymentData.selectionAttemptId) !== attemptId || paymentData.selectionScore !== student.assessmentScore || paymentData.selectionPassingMarks !== 36 || dateValue(paymentData.selectionResultDeclaredAt, "selectionResultDeclaredAt").getTime() !== declared) fail("OFFICIAL_ENROLLMENT_REQUIRED", "Official application, assessment or payment records require synchronization.", 409);
  }
  const checkedAt = new Date();
  if (checkedAt >= endsAt || session.exp * 1000 <= checkedAt.getTime() || !isStudentOperationsSessionValid(mirrors[0], version, new Date(issued), checkedAt)) fail("SESSION_EXPIRED", "Please sign in again.", 401);
  const current = await Student.findOne({ _id: studentId, updatedAt: dateValue(student.updatedAt, "updatedAt"), dashboardSessionVersion: version, paymentStatus: "paid", studentOpsApprovalStatus: "approved", dashboardLoginEnabled: true }).select("_id").maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (!current) fail("ENROLLMENT_CHANGED", "Refresh your enrollment before continuing.", 409);
  return {
    studentId,
    internId: permanentId,
    domain: stringValue(
      student.internshipTrack || student.selectedInternshipDomain ||
        (student.internshipDomain ?? ""),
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

function handleError(error: unknown, requestId: string) {
  if (error instanceof RouteError || error instanceof StudentTaskServiceError || error instanceof StudentTaskModelError || error instanceof StudentSubmissionModelError) {
    const status = error.statusCode;
    return failure(requestId, error.code, status >= 500 ? "Task service temporarily unavailable." : error.message, status);
  }
  if (error instanceof mongoose.Error.VersionError) return failure(requestId, "VERSION_CONFLICT", "Refresh and try again.", 409);
  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) return failure(requestId, "VALIDATION_FAILED", "Invalid task data.", 400);
  if (error && typeof error === "object" && "code" in error && error.code === 11000) return failure(requestId, "DUPLICATE_SUBMISSION", "Refresh your submission before retrying.", 409);
  console.error("[student/tasks]", requestId, error instanceof Error ? error.name : "UnknownError");
  return failure(requestId, "TASK_SERVICE_UNAVAILABLE", "Task service temporarily unavailable.", 503);
}
function assertOrigin(request: NextRequest, mutation = false) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && (!(!mutation && site === "none"))) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
  if (!mutation) {
    const origin = request.headers.get("origin");
    if (origin && origin !== request.nextUrl.origin) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
    return;
  }
  const allowed = new Set<string>();
  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:")) allowed.add(url.origin);
    } catch { continue; }
  }
  if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) allowed.add(request.nextUrl.origin);
  const origin = request.headers.get("origin");
  if (!origin || !allowed.has(origin)) fail("INVALID_ORIGIN", "Request origin rejected.", 403);
}
async function authenticate(request: NextRequest) {
  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value || cookies[0].value.length > 8192) fail("UNAUTHORIZED", "Student dashboard login required.", 401);
  let user: ReturnType<typeof verifyAccessToken>;
  try { user = verifyAccessToken(cookies[0].value); } catch { fail("INVALID_SESSION", "Invalid student session.", 401); }
  if (!user || !/^[a-f0-9]{24}$/i.test(user.sub) || !isStudentDashboardSession({ id: user.sub, identifier: user.identifier, role: user.role, adminRole: user.adminRole, sessionType: user.sessionType, sessionVersion: user.sessionVersion, sessionId: user.jti })) fail("INVALID_SESSION", "Invalid student dashboard session.", 401);
  const verified = await getVerifiedStudentDashboardFromToken(cookies[0].value);
  if (!verified || verified.id !== user.sub || verified.sessionVersion !== user.sessionVersion) fail("INVALID_SESSION", "Please sign in again.", 401);
  return user;
}
function enrollmentMetadata(enrollment: StudentTaskEnrollment) {
  return { internId: enrollment.internId, domain: enrollment.domain, plan: getStudentTaskPlan(enrollment.planCode), planCode: enrollment.planCode, durationDays: enrollment.durationDays, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt, internshipStatus: enrollment.internshipStatus, timeZone: "Asia/Kolkata", capabilities: { frontendCodeSubmission: true, persistentDrafts: true, pdfPreview: true, fileSubmission: false, automaticCertificateApproval: false, automaticProgressSynchronization: false, liveTaskProgressCalculation: true } };
}
type TaskConnection = Awaited<ReturnType<typeof database>>;
function draftId(enrollment: StudentTaskEnrollment, taskId: string) {
  return createHash("sha256").update(JSON.stringify([enrollment.studentId, taskId])).digest("hex");
}
async function loadTask(connection: TaskConnection, enrollment: StudentTaskEnrollment, taskId: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(taskId)) fail("INVALID_TASK_ID", "Invalid task identifier.");
  const task = await getStudentTaskModel(connection).findOne({ taskId, status: "published", domainKey: normalizeStudentTaskDomain(enrollment.domain), dayNumber: { $gte: 1, $lte: enrollment.durationDays }, $or: [{ workspaceMode: "frontend" }, { workspaceMode: { $ne: "frontend" }, planCode: enrollment.planCode, durationDays: enrollment.durationDays }] }).select("+instructionPdf +starterCode").maxTimeMS(QUERY_TIMEOUT).exec();
  if (!task) fail("TASK_NOT_FOUND", "Task is unavailable.", 404);
  const safe = serializeStudentTask(task, enrollment);
  if (!safe || !safe.access.unlocked) fail("TASK_NOT_FOUND", "Task is unavailable.", 404);
  return { task, safe };
}
async function readInstructionPdf(connection: TaskConnection, metadata: unknown) {
  const pdf = record(metadata);
  if (!connection.db) fail("DATABASE_UNAVAILABLE", "Student database is unavailable.", 503);
  const stored = await connection.db.collection<{ _id: string; fileName: string; sizeBytes: number; sha256: string; contentBase64: string }>("student_task_instruction_pdfs").findOne({ _id: String(pdf.storageKey), sha256: String(pdf.sha256), sizeBytes: Number(pdf.sizeBytes) }, { maxTimeMS: QUERY_TIMEOUT });
  if (!stored || stored.sizeBytes < 5 || stored.sizeBytes > 3 * 1024 * 1024 || typeof stored.contentBase64 !== "string" || stored.contentBase64.length > 4194304) fail("PDF_NOT_FOUND", "Task instructions are unavailable.", 404);
  const bytes = Buffer.from(stored.contentBase64, "base64");
  if (bytes.length !== stored.sizeBytes || createHash("sha256").update(bytes).digest("hex") !== stored.sha256 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") fail("PDF_INTEGRITY_FAILED", "Task instructions require verification.", 409);
  return { fileName: stored.fileName, sizeBytes: stored.sizeBytes, contentBase64: stored.contentBase64 };
}
export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request);
    const session = await authenticate(request);
    const params = request.nextUrl.searchParams;
    for (const key of params.keys()) if (!["view", "page", "limit", "dayNumber", "taskId", "submissionId", "status"].includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", "Unsupported or duplicate query parameter.");
    const view = enumValue(params.get("view") ?? "overview", ["overview", "tasks", "submissions", "progress", "pdf"] as const, "view");
    const page = queryInteger(params, "page", 1, 10000);
    const limit = queryInteger(params, "limit", 20, 50);
    const taskId = queryString(params, "taskId", 100);
    const submissionId = queryString(params, "submissionId", 100);
    if (submissionId && taskId) fail("INVALID_QUERY", "Select one record identifier.");
    const connection = await database();
    const enrollment = await loadEnrollment(session);
    assertStudentTaskEnrollment(enrollment);
    const meta = enrollmentMetadata(enrollment);
    const respond = async (data: unknown) => {
      await authenticate(request);
      const latest = await loadEnrollment(session);
      if (JSON.stringify(latest) !== JSON.stringify(enrollment)) fail("ENROLLMENT_CHANGED", "Refresh your enrollment before continuing.", 409);
      return success(requestId, data);
    };
    if (submissionId) return await respond({ ...meta, submission: await getStudentSubmissionById(connection, enrollment, submissionId) });
    if (view === "submissions") {
      const raw = queryString(params, "status", 40);
      const status = raw ? enumValue(raw, STUDENT_SUBMISSION_STATUSES, "status") : undefined;
      const result = await listStudentSubmissions(connection, enrollment, { page, limit: Math.min(limit, 20), taskId, status });
      return await respond({ ...meta, ...result });
    }
    if (view === "pdf" && !taskId) fail("INVALID_QUERY", "Task identifier is required.");
    if (view === "progress") return await respond({ ...meta, progress: await calculateStudentTaskProgress(connection, enrollment) });
    if (taskId) {
      const { task, safe } = await loadTask(connection, enrollment, taskId);
      if (view === "pdf") {
        if (!task.instructionPdf) fail("PDF_NOT_FOUND", "Task instructions are unavailable.", 404);
        const pdf = await readInstructionPdf(connection, task.instructionPdf);
        if (request.headers.get("accept") === "application/pdf") {
          await authenticate(request);
          if (JSON.stringify(await loadEnrollment(session)) !== JSON.stringify(enrollment)) fail("ENROLLMENT_CHANGED","Refresh your enrollment.",409);
          return privatePdf(Buffer.from(pdf.contentBase64,"base64"));
        }
        return await respond({ pdf });
      }
      const submissions = await listStudentSubmissions(connection, enrollment, { taskId, page: 1, limit: 1 });
      const submission = submissions.submissions[0] ?? null;
      const draft = safe.submissionType === "frontend" ? await draftStore(connection).findOne({ _id: draftId(enrollment, taskId), attemptCount: submission?.attemptCount ?? 0 }, { maxTimeMS: QUERY_TIMEOUT }) : null;
      return await respond({ ...meta, task: { ...safe, starterCode: task.starterCode }, submission, draft: draft && (!submission || submission.canResubmit) ? { code: draft.code, revision: draft.revision, updatedAt: draft.updatedAt } : null, pdfAvailable: Boolean(task.instructionPdf) });
    }
    const dayNumber = params.has("dayNumber") ? queryInteger(params, "dayNumber", 1, enrollment.durationDays) : undefined;
    const [result, progress] = await Promise.all([
      listAvailableStudentTasks(connection, enrollment, { page, limit, dayNumber }),
      view === "overview" ? calculateStudentTaskProgress(connection, enrollment) : Promise.resolve(undefined),
    ]);
    // Fetch only the current enrollment's summaries. Code and attempts stay on the detail route.
    const taskIds = result.tasks.filter(task => task.submissionRequired && task.access.unlocked).map(task => task.taskId);
    const submissions = view === "overview" && taskIds.length
      ? await getStudentSubmissionModel(connection).find({
          studentId: enrollment.studentId, internId: enrollment.internId,
          domainKey: normalizeStudentTaskDomain(enrollment.domain),
          planCode: enrollment.planCode, durationDays: enrollment.durationDays,
          internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt,
          taskId: { $in: taskIds },
        }).select("taskId taskTitle status submissionType feedback awardedPoints maximumPoints maximumAttempts attemptCount allowResubmission dueAt allowLateSubmission -_id")
          .limit(taskIds.length + 1).maxTimeMS(QUERY_TIMEOUT).lean().exec() : [];
    if (new Set(submissions.map(row => row.taskId)).size !== submissions.length)
      fail("DUPLICATE_SUBMISSION", "Task history requires verification.", 409);
    const summaries = submissions.map(row => ({
      taskId: row.taskId, taskTitle: row.taskTitle, status: row.status, feedback: row.feedback,
      awardedPoints: row.submissionType === "frontend" ? null : row.awardedPoints, maximumPoints: row.maximumPoints,
      remainingAttempts: Math.max(0, row.maximumAttempts - row.attemptCount),
      canResubmit: ["rejected","revision-required"].includes(row.status) && row.allowResubmission &&
        row.attemptCount < row.maximumAttempts && (row.allowLateSubmission || row.dueAt.getTime() > Date.now()),
    }));
    const editable = result.tasks.filter(task => {
      const summary = summaries.find(item => item.taskId === task.taskId);
      return task.submissionType === "frontend" && task.access.canSubmit && (!summary || summary.canResubmit);
    });
    const drafts = view === "overview" && editable.length
      ? await draftStore(connection).find({ _id: { $in: editable.map(task => draftId(enrollment,task.taskId)) } },
          { projection: { _id: 1, attemptCount: 1 }, maxTimeMS: QUERY_TIMEOUT }).toArray()
      : [];
    const savedTaskIds = editable.filter(task => drafts.some(draft =>
      draft._id === draftId(enrollment,task.taskId) && draft.attemptCount ===
        (submissions.find(row => row.taskId === task.taskId)?.attemptCount ?? 0)
    )).map(task => task.taskId);
    return await respond({ ...meta, ...result, savedTaskIds, submissions: summaries, progress, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } });
  } catch (error) { return handleError(error, requestId); }
}
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request, true);
    const session = await authenticate(request);
    if (request.nextUrl.search) fail("INVALID_QUERY", "Submission query parameters are not supported.");
    const body = await readBody(request);
    if (body.action === "save-draft") {
      allowedFields(body, ["action", "taskId", "code", "revision", "attemptCount"]);
      const taskId = stringValue(body.taskId, "taskId", 100);
      const revision = integer(body.revision, "revision", 0, Number.MAX_SAFE_INTEGER - 1);
      const code = normalizeStudentFrontendCode(body.code);
      if (Object.values(code).some(value => value.includes("\u0000"))) fail("INVALID_FRONTEND_CODE", "Invalid source code.");
      const connection = await database();
      const enrollment = await loadEnrollment(session);
      assertStudentTaskEnrollment(enrollment);
      const { safe } = await loadTask(connection, enrollment, taskId);
      if (safe.submissionType !== "frontend" || !safe.access.canSubmit) fail("DRAFT_NOT_ALLOWED", "Task is not editable.", 409);
      const submissions = await listStudentSubmissions(connection, enrollment, { taskId, page: 1, limit: 1 });
      const submission = submissions.submissions[0] ?? null;
      if (submission && !submission.canResubmit) fail("DRAFT_NOT_ALLOWED", "Task is not editable.", 409);
      const attemptCount = submission?.attemptCount ?? 0;
      if (integer(body.attemptCount, "attemptCount", 0, 100) !== attemptCount) fail("DRAFT_CONFLICT", "Submission changed. Reload the task.", 409);
      const collection = draftStore(connection);
      const _id = draftId(enrollment, taskId);
      await authenticate(request);
      const currentEnrollment = await loadEnrollment(session);
      if (JSON.stringify(currentEnrollment) !== JSON.stringify(enrollment)) fail("ENROLLMENT_CHANGED", "Refresh before saving.", 409);
      const currentTask = await loadTask(connection, currentEnrollment, taskId);
      if (currentTask.safe.submissionType !== "frontend" || !currentTask.safe.access.canSubmit) fail("DRAFT_NOT_ALLOWED", "Task is not editable.", 409);
      const latestSubmissions = await listStudentSubmissions(connection, currentEnrollment, { taskId, page: 1, limit: 1 });
      const latestSubmission = latestSubmissions.submissions[0] ?? null;
      if ((latestSubmission?.attemptCount ?? 0) !== attemptCount || (latestSubmission && !latestSubmission.canResubmit)) fail("DRAFT_CONFLICT", "Submission changed. Reload the task.", 409);
      const updatedAt = new Date();
      if (!await saveRevision(collection, { _id, code, revision, attemptCount, updatedAt })) {
        fail("DRAFT_CONFLICT", "Another session saved this task. Reload the latest draft.", 409);
      }
      return success(requestId, { draft: { code, revision: revision + 1, updatedAt } });
    }
    allowedFields(body, ["action", "taskId", "idempotencyKey", "text", "links", "repositoryUrl", "code"]);
    if (body.action !== "submit-task") fail("INVALID_ACTION", "Only submit-task is supported.");
    const input: CreateStudentSubmissionInput = { taskId: stringValue(body.taskId, "taskId", 100), idempotencyKey: stringValue(body.idempotencyKey, "idempotencyKey", 128, 16) };
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(input.taskId)) fail("INVALID_TASK_ID", "Invalid task identifier.");
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) fail("INVALID_IDEMPOTENCY_KEY", "Invalid submission request identifier.");
    if (body.code !== undefined) input.code = normalizeStudentFrontendCode(body.code);
    if (body.text !== undefined) input.text = stringValue(body.text, "text", 30000, 0);
    if (body.repositoryUrl !== undefined) input.repositoryUrl = stringValue(body.repositoryUrl, "repositoryUrl", 2048, 0);
    if (body.links !== undefined) {
      if (!Array.isArray(body.links) || body.links.length > 10) fail("INVALID_LINKS", "A maximum of ten links is supported.");
      input.links = body.links.map(value => stringValue(value, "link", 2048));
    }
    const connection = await database();
    const enrollment = await loadEnrollment(session);
    assertStudentTaskEnrollment(enrollment);
    const submission = await submitVerifiedTask(request.cookies.get(STUDENT_DASHBOARD_AUTH_COOKIE_NAME)!.value, input);
    let progress: Awaited<ReturnType<typeof calculateStudentTaskProgress>> | null = null;
    try {
      await authenticate(request);
      const latest = await loadEnrollment(session);
      if (JSON.stringify(latest) === JSON.stringify(enrollment)) progress = await calculateStudentTaskProgress(connection, latest);
    } catch { progress = null; }
    return success(requestId, { submission, message: "Submission saved successfully.", ...enrollmentMetadata(enrollment), progress, progressRefreshRequired: progress === null });
  } catch (error) { return handleError(error, requestId); }
}
export async function OPTIONS(request: NextRequest) {
  try { assertOrigin(request); } catch (error) { return handleError(error, randomUUID()); }
  return new NextResponse(null, { status: 204, headers: { ...headers(randomUUID()), Allow: "GET, POST, OPTIONS" } });
}
