import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID, createHash } from "node:crypto";
import mongoose from "mongoose";
import connectDB, { connectStudentDB } from "@/lib/db";
import { STUDENT_AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import Student from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, StudentTaskModelError, type StudentTaskEnrollment } from "@/models/StudentTask";
import { getCodingQuestionModel } from "@/models/CodingQuestion";
import { getCodingSubmissionModel, SUBMISSION_LANGUAGES } from "@/models/CodingSubmission";
import { getStudentOperationsModel, canStudentOperationsAccessTrainingModule } from "@/models/StudentOperations";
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
      "Student enrollment is not authorized for coding.",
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

const QUESTION_FIELDS = "_id questionCode title track topic difficulty language planCode durationDays dayNumber points estimatedMinutes problemStatement inputFormat outputFormat constraints sampleInput sampleOutput starterCode tags allowResubmission maxAttempts version publishedAt";
const SUBMISSION_FIELDS = "_id submissionId questionId questionCode questionTitle dayNumber language attemptNumber status evaluationStatus reviewStatus score maxScore scorePercentage submittedAt evaluatedAt passedTestCases failedTestCases totalTestCases questionVersion";
function exact(value: string) { return new RegExp("^" + value.trim().split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+") + "$", "i"); }
function objectId(value: unknown) { const id = stringValue(value, "questionId", 24, 24); if (!/^[a-f0-9]{24}$/i.test(id)) fail("INVALID_ID", "Invalid question identifier."); return id; }
async function context(studentId: string) {
  await database();
  const enrollment = await loadEnrollment(studentId);
  assertStudentTaskEnrollment(enrollment);
  const now = new Date();
  if (enrollment.internshipStatus !== "active" || enrollment.dashboardStatus !== "active" || now >= enrollment.internshipEndsAt) fail("CODING_ACCESS_DENIED", "Active internship access is required.", 403);
  const Operations = await getStudentOperationsModel();
  const rows = await Operations.find({ mainStudentId: studentId }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (rows.length !== 1 || !canStudentOperationsAccessTrainingModule(rows[0], "coding", now)) fail("CODING_ACCESS_DENIED", "Coding enrollment requires verification.", 403);
  const operation = rows[0] as unknown as JsonRecord;
  const identity = await Student.findById(studentId).select("studentId fullName email dashboardStudentId internId").maxTimeMS(QUERY_TIMEOUT).lean().exec() as unknown as JsonRecord | null;
  if (!identity || String(operation.studentId) !== String(identity.studentId) || String(identity.dashboardStudentId ?? identity.internId) !== enrollment.internId) fail("IDENTITY_MISMATCH", "Student identity requires reconciliation.", 409);
  const currentDay = Math.min(enrollment.durationDays, Math.floor((now.getTime() - enrollment.internshipStartedAt.getTime()) / DAY_MS) + 1);
  const owner = { mainStudentId: studentId, studentOperationsId: String(operation._id), dashboardStudentId: enrollment.internId.toUpperCase(), planCode: enrollment.planCode, durationDays: enrollment.durationDays, submittedAt: { $gte: enrollment.internshipStartedAt, $lt: enrollment.internshipEndsAt } };
  const scope = { track: exact(enrollment.domain), planCode: enrollment.planCode, durationDays: enrollment.durationDays, status: "published" as const, publishedAt: { $lte: now }, dayNumber: { $gte: 1, $lte: currentDay } };
  return { enrollment, identity, currentDay, owner, scope, meta: { plan: getStudentTaskPlan(enrollment.planCode), domain: enrollment.domain, currentDay, durationDays: enrollment.durationDays, internshipEndsAt: enrollment.internshipEndsAt, capabilities: { submission: true, immediateExecution: false, automaticProgressSynchronization: false } } };
}
function handleError(error: unknown, requestId: string) {
  if (error instanceof RouteError || error instanceof StudentTaskModelError) return failure(requestId, error.code, error.message, error.statusCode);
  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) return failure(requestId, "VALIDATION_FAILED", "Invalid coding data.", 400);
  if (error && typeof error === "object" && "code" in error && error.code === 11000) return failure(requestId, "SUBMISSION_CONFLICT", "Refresh and retry with the same request identifier.", 409);
  console.error("[student/coding]", requestId, error instanceof Error ? error.name : "UnknownError");
  return failure(requestId, "CODING_UNAVAILABLE", "Coding service temporarily unavailable.", 503);
}
export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request);
    const studentId = await authenticate(request);
    const params = request.nextUrl.searchParams;
    for (const key of params.keys()) if (!["view", "page", "limit", "questionId", "dayNumber"].includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", "Unsupported query parameter.");
    const view = enumValue(params.get("view") ?? "questions", ["questions", "overview", "submissions"] as const, "view");
    const page = queryInteger(params, "page", 1, 1000);
    const limit = queryInteger(params, "limit", 20, 50);
    const id = params.has("questionId") ? objectId(params.get("questionId")) : undefined;
    const ctx = await context(studentId);
    const Questions = await getCodingQuestionModel();
    const Submissions = await getCodingSubmissionModel();
    if (id) {
      const question = await Questions.findOne({ ...ctx.scope, _id: id }).select(QUESTION_FIELDS).maxTimeMS(QUERY_TIMEOUT).lean().exec();
      if (!question) fail("QUESTION_NOT_FOUND", "Coding question unavailable.", 404);
      const submissions = await Submissions.find({ ...ctx.owner, questionId: id }).select(SUBMISSION_FIELDS).sort({ attemptNumber: -1 }).limit(50).maxTimeMS(QUERY_TIMEOUT).lean().exec();
      return success(requestId, { ...ctx.meta, question, submissions });
    }
    if (view === "submissions") {
      const [submissions, total] = await Promise.all([Submissions.find(ctx.owner).select(SUBMISSION_FIELDS).sort({ submittedAt: -1, _id: -1 }).skip((page-1)*limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).lean().exec(), Submissions.countDocuments(ctx.owner).maxTimeMS(QUERY_TIMEOUT).exec()]);
      return success(requestId, { ...ctx.meta, submissions, pagination: { page, limit, total, totalPages: Math.ceil(total/limit) } });
    }
    const day = params.has("dayNumber") ? queryInteger(params, "dayNumber", 1, ctx.currentDay) : undefined;
    const filter = { ...ctx.scope, ...(day ? { dayNumber: { $eq: day, $lte: ctx.currentDay } } : {}) };
    const [questions, total] = await Promise.all([Questions.find(filter).select(QUESTION_FIELDS).sort({ dayNumber: 1, _id: 1 }).skip((page-1)*limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).lean().exec(), Questions.countDocuments(filter).maxTimeMS(QUERY_TIMEOUT).exec()]);
    return success(requestId, { ...ctx.meta, questions, pagination: { page, limit, total, totalPages: Math.ceil(total/limit) } });
  } catch (error) { return handleError(error, requestId); }
}
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    assertOrigin(request, true);
    const studentId = await authenticate(request);
    const body = await readBody(request);
    allowedFields(body, ["action", "questionId", "language", "sourceCode", "idempotencyKey"]);
    if (body.action !== "submit-code") fail("INVALID_ACTION", "Only submit-code is supported.");
    const id = objectId(body.questionId);
    const language = enumValue(body.language, SUBMISSION_LANGUAGES, "language");
    const key = stringValue(body.idempotencyKey, "idempotencyKey", 128, 16);
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) fail("INVALID_KEY", "Invalid request identifier.");
    const sourceCode = body.sourceCode;
    if (typeof sourceCode !== "string" || !sourceCode.trim() || sourceCode.includes("\0") || Buffer.byteLength(sourceCode, "utf8") > 100000) fail("INVALID_CODE", "Invalid source code or size.");
    const ctx = await context(studentId);
    const Questions = await getCodingQuestionModel();
    const Submissions = await getCodingSubmissionModel();
    const question = await Questions.findOne({ ...ctx.scope, _id: id }).select("+testCases").maxTimeMS(QUERY_TIMEOUT).exec();
    if (!question || question.language !== language || !question.testCases?.length) fail("QUESTION_UNAVAILABLE", "Question or language unavailable.", 409);
    const indexes = await Submissions.collection.indexes();
    if (!["uniq_coding_submission_idempotency", "uniq_coding_student_question_attempt"].every(name => indexes.some(index => index.name === name && index.unique === true))) fail("INDEX_REQUIRED", "Submission storage requires initialization.", 503);
    const idempotencyKey = createHash("sha256").update(studentId + ":" + key).digest("hex");
    const hash = createHash("sha256").update(sourceCode).digest("hex");
    const existing = await Submissions.findOne({ ...ctx.owner, idempotencyKey }).select(SUBMISSION_FIELDS + " +sourceCodeHash").exec();
    if (existing) {
      if (String(existing.questionId) !== id || existing.language !== language || existing.sourceCodeHash !== hash) fail("IDEMPOTENCY_CONFLICT", "Request identifier already used.", 409);
      const safe = await Submissions.findById(existing._id).select(SUBMISSION_FIELDS).lean().exec();
      return success(requestId, { submission: safe, replayed: true });
    }
    const previous = await Submissions.findOne({ studentOperationsId: ctx.owner.studentOperationsId, questionId: id }).sort({ attemptNumber: -1 }).maxTimeMS(QUERY_TIMEOUT).exec();
    if (previous && (!question.allowResubmission || previous.attemptNumber >= question.maxAttempts || ["pending", "running"].includes(previous.evaluationStatus) || previous.status === "accepted")) fail("ATTEMPT_RESTRICTED", "Another attempt is not available.", 409);
    if (previous && previous.submittedAt < ctx.enrollment.internshipStartedAt) fail("ENROLLMENT_CONFLICT", "Prior enrollment requires reconciliation.", 409);
    const fresh = await context(studentId);
    if (fresh.owner.studentOperationsId !== ctx.owner.studentOperationsId || fresh.enrollment.internshipStartedAt.getTime() !== ctx.enrollment.internshipStartedAt.getTime() || fresh.enrollment.planCode !== ctx.enrollment.planCode) fail("ENROLLMENT_CHANGED", "Enrollment changed. Retry.", 409);
    if (!await Questions.exists({ ...fresh.scope, _id: id, version: question.version })) fail("QUESTION_CHANGED", "Question changed. Refresh and retry.", 409);
    const submission = await Submissions.create({ idempotencyKey, studentOperationsId: ctx.owner.studentOperationsId, mainStudentId: studentId, studentId: stringValue(ctx.identity.studentId, "studentId", 80), dashboardStudentId: ctx.owner.dashboardStudentId, studentName: stringValue(ctx.identity.fullName, "studentName", 120, 2), studentEmail: stringValue(ctx.identity.email, "email", 254), questionId: question._id, questionCode: question.questionCode, questionTitle: question.title, track: question.track, planCode: ctx.enrollment.planCode, durationDays: ctx.enrollment.durationDays, questionVersion: question.version, dayNumber: question.dayNumber, attemptNumber: (previous?.attemptNumber ?? 0) + 1, language, sourceCode, totalTestCases: question.testCases.length, maxScore: question.points, status: "submitted", evaluationStatus: "pending", isLatestAttempt: true, isPractice: false });
    const safe = await Submissions.findById(submission._id).select(SUBMISSION_FIELDS).lean().exec();
    return success(requestId, { submission: safe, message: "Submission saved for trusted evaluation.", executionPerformed: false }, 201);
  } catch (error) { return handleError(error, requestId); }
}
export async function OPTIONS() { return new NextResponse(null, { status: 204, headers: { ...headers(randomUUID()), Allow: "GET, POST, OPTIONS" } }); }
