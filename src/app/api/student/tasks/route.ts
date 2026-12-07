import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import connectDB, { connectStudentDB } from "@/lib/db";
import { STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import Student from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getStudentTaskModel, getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, listAvailableStudentTasks, serializeStudentTask, StudentTaskModelError, type StudentTaskEnrollment } from "@/models/StudentTask";
import { submitStudentTask, serializeStudentSubmission, listStudentSubmissions, getStudentSubmissionById, calculateStudentTaskProgress, StudentSubmissionModelError, STUDENT_SUBMISSION_STATUSES, type CreateStudentSubmissionInput } from "@/models/StudentSubmission";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MAX_BODY_BYTES = 131072;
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
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie",
    "X-Content-Type-Options": "nosniff",
    "X-Request-Id": requestId,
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
    declaredLength &&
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
        await reader.cancel();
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
      "Student enrollment is not authorized for task review.",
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
    normalizeStudentTaskDomain(payment.internship) !== normalizeStudentTaskDomain(stringValue(student.selectedInternshipDomain ?? student.internshipDomain, "internshipDomain", 160)) ||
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
      student.selectedInternshipDomain ??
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

function handleError(error: unknown, requestId: string) {
  if (error instanceof RouteError || error instanceof StudentTaskModelError || error instanceof StudentSubmissionModelError) {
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
  if (!mutation) return;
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
  const cookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
  if (cookies.length !== 1 || !cookies[0].value) fail("UNAUTHORIZED", "Student login required.", 401);
  const user = await verifyAuthToken(cookies[0].value);
  if (!user || user.role !== "student" || user.sessionType !== "student" || typeof user.id !== "string" || !/^[a-f0-9]{24}$/i.test(user.id)) fail("INVALID_SESSION", "Invalid student session.", 401);
  return user.id;
}
function enrollmentMetadata(enrollment: StudentTaskEnrollment) {
  return { internId: enrollment.internId, domain: enrollment.domain, plan: getStudentTaskPlan(enrollment.planCode), planCode: enrollment.planCode, durationDays: enrollment.durationDays, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt, internshipStatus: enrollment.internshipStatus, timeZone: "Asia/Kolkata", capabilities: { fileSubmission: false, automaticCertificateApproval: false, automaticProgressSynchronization: false } };
}
export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request);
    const studentId = await authenticate(request);
    const params = request.nextUrl.searchParams;
    for (const key of params.keys()) if (!["view", "page", "limit", "dayNumber", "taskId", "submissionId", "status"].includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", "Unsupported or duplicate query parameter.");
    const view = enumValue(params.get("view") ?? "overview", ["overview", "tasks", "submissions", "progress"] as const, "view");
    const page = queryInteger(params, "page", 1, 10000);
    const limit = queryInteger(params, "limit", 20, 50);
    const taskId = queryString(params, "taskId", 100);
    const submissionId = queryString(params, "submissionId", 100);
    if (submissionId && taskId) fail("INVALID_QUERY", "Select one record identifier.");
    const connection = await database();
    const enrollment = await loadEnrollment(studentId);
    assertStudentTaskEnrollment(enrollment);
    const meta = enrollmentMetadata(enrollment);
    if (submissionId) return success(requestId, { ...meta, submission: await getStudentSubmissionById(connection, enrollment, submissionId) });
    if (view === "submissions") {
      const raw = queryString(params, "status", 40);
      const status = raw ? enumValue(raw, STUDENT_SUBMISSION_STATUSES, "status") : undefined;
      const result = await listStudentSubmissions(connection, enrollment, { page, limit: Math.min(limit, 20), taskId, status });
      return success(requestId, { ...meta, ...result });
    }
    if (view === "progress") return success(requestId, { ...meta, progress: await calculateStudentTaskProgress(connection, enrollment) });
    if (taskId) {
      const task = await getStudentTaskModel(connection).findOne({ taskId, status: "published", domainKey: normalizeStudentTaskDomain(enrollment.domain), planCode: enrollment.planCode, durationDays: enrollment.durationDays }).maxTimeMS(QUERY_TIMEOUT).exec();
      const safe = task ? serializeStudentTask(task, enrollment) : null;
      if (!safe || !safe.access.unlocked) fail("TASK_NOT_FOUND", "Task is unavailable.", 404);
      const submissions = await listStudentSubmissions(connection, enrollment, { taskId, page: 1, limit: 1 });
      return success(requestId, { ...meta, task: safe, submission: submissions.submissions[0] ?? null });
    }
    const dayNumber = params.has("dayNumber") ? queryInteger(params, "dayNumber", 1, enrollment.durationDays) : undefined;
    const result = await listAvailableStudentTasks(connection, enrollment, { page, limit, dayNumber });
    const progress = view === "overview" ? await calculateStudentTaskProgress(connection, enrollment) : undefined;
    return success(requestId, { ...meta, ...result, progress, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } });
  } catch (error) { return handleError(error, requestId); }
}
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request, true);
    const studentId = await authenticate(request);
    const body = await readBody(request);
    allowedFields(body, ["action", "taskId", "idempotencyKey", "text", "links", "repositoryUrl"]);
    if (body.action !== "submit-task") fail("INVALID_ACTION", "Only submit-task is supported.");
    const input: CreateStudentSubmissionInput = { taskId: stringValue(body.taskId, "taskId", 100), idempotencyKey: stringValue(body.idempotencyKey, "idempotencyKey", 128, 16) };
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) fail("INVALID_IDEMPOTENCY_KEY", "Invalid submission request identifier.");
    if (body.text !== undefined) input.text = stringValue(body.text, "text", 30000, 0);
    if (body.repositoryUrl !== undefined) input.repositoryUrl = stringValue(body.repositoryUrl, "repositoryUrl", 2048);
    if (body.links !== undefined) {
      if (!Array.isArray(body.links) || body.links.length > 10) fail("INVALID_LINKS", "A maximum of ten links is supported.");
      input.links = body.links.map(value => stringValue(value, "link", 2048));
    }
    const connection = await database();
    const enrollment = await loadEnrollment(studentId);
    assertStudentTaskEnrollment(enrollment);
    const submission = await submitStudentTask(connection, enrollment, input);
    return success(requestId, { submission: serializeStudentSubmission(submission, enrollment), message: "Submission saved successfully.", ...enrollmentMetadata(enrollment) });
  } catch (error) { return handleError(error, requestId); }
}
export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { ...headers(randomUUID()), Allow: "GET, POST, OPTIONS" } });
}
