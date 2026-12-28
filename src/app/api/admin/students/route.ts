import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getVerifiedStudentProgress } from "@/services/student-progress.service";
import { approveStudentOperationsCompletion } from "@/services/student-operations.service";
import { completeInternship } from "@/services/student.service";
import connectDB from "@/lib/db";
import Student, {
  STUDENT_INTERNSHIP_PLANS,
  getStudentInternshipPlan,
  hasStudentVerifiedPayment,
  canStudentSelectInternshipPlan,
  canStudentOperationsApprove,
  canStudentAccessDashboard,
} from "@/models/Student";
import {
  getVerifiedAdminFromToken,
  getVerifiedMainAdminFromToken,
  ADMIN_AUTH_COOKIE_NAME,
  type AuthenticatedAdmin,
} from "@/lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_SEARCH_LENGTH = 100;
const MAX_BODY_BYTES = 16_384;
type JsonRecord = Record<string, unknown>;
const PROFILE_FIELDS = new Set([
  "fullName",
  "phone",
  "dateOfBirth",
  "gender",
  "fatherName",
  "motherName",
  "parentGuardianName",
  "parentGuardianPhone",
  "emergencyContact",
  "address",
  "city",
  "state",
  "pincode",
  "collegeName",
  "university",
  "course",
  "branchStream",
  "year",
  "semester",
  "cgpa",
  "backlogStatus",
  "linkedinUrl",
  "githubUrl",
  "portfolioUrl",
  "resumeUrl",
  "collegeIdUrl",
  "photoUrl",
  "batchName",
  "batchDate",
  "notes",
]);
const SAFE_FIELDS = [
  "_id",
  "applicationId",
  "applicantId",
  "flowVersion",
  "enrollmentId",
  "enrolledDomain",
  "fullName",
  "email",
  "emailVerified",
  "emailVerifiedAt",
  "phone",
  "dateOfBirth",
  "gender",
  "fatherName",
  "motherName",
  "parentGuardianName",
  "parentGuardianPhone",
  "emergencyContact",
  "address",
  "city",
  "state",
  "pincode",
  "collegeName",
  "university",
  "course",
  "branchStream",
  "year",
  "semester",
  "cgpa",
  "backlogStatus",
  "linkedinUrl",
  "githubUrl",
  "portfolioUrl",
  "resumeUrl",
  "collegeIdUrl",
  "photoUrl",
  "studentId",
  "credentialsGenerated",
  "credentialsGeneratedAt",
  "credentialsExpiresAt",
  "loginEnabled",
  "loginEnabledAt",
  "lastLoginAt",
  "accountLocked",
  "mustChangePassword",
  "journeyStartedAt",
  "journeyExpiresAt",
  "journeyExpired",
  "applicationStatus",
  "adminApprovalStatus",
  "adminApprovedAt",
  "submittedAt",
  "batchName",
  "batchDate",
  "assessmentStatus",
  "assessmentScore",
  "assessmentStartedAt",
  "assessmentSubmittedAt",
  "assessmentEvaluatedAt",
  "resultDeclaredAt",
  "resultVisibleAt",
  "resultStatus",
  "internshipApplicationAllowed",
  "internshipTrack",
  "internshipPlan",
  "internshipPlanCode",
  "internshipDurationMonths",
  "internshipDurationDays",
  "internshipSelectionAt",
  "internshipSelectionWindowStartedAt",
  "internshipSelectionDeadlineAt",
  "internshipSelectionExpiredAt",
  "internshipSelectionWindowExpired",
  "internshipStartedAt",
  "internshipEndsAt",
  "internshipActivatedAt",
  "internshipCompletedAt",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "paymentVerificationSource",
  "paymentRefundedAt",
  "studentOpsApprovalStatus",
  "studentOpsApprovedAt",
  "studentOpsApprovedBy",
  "studentOpsStatus",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsExpiresAt",
  "dashboardStudentId",
  "dashboardAccountLocked",
  "dashboardLockedUntil",
  "dashboardActivatedAt",
  "dashboardDeactivatedAt",
  "operationsSyncStatus",
  "operationsLastSyncedAt",
  "assessmentPassingScore",
  "isActive",
  "internshipStatus",
  "paymentStatus",
  "paymentAmount",
  "paymentCurrency",
  "dashboardStatus",
  "certificateId",
  "certificateStatus",
  "whatsappJoined",
  "consentTerms",
  "consentPrivacy",
  "consentDeclaration",
  "consentUpdates",
  "consentAcceptedAt",
  "notes",
  "createdAt",
  "updatedAt",
] as const;
const SAFE_PROJECTION = SAFE_FIELDS.join(" ");
const FLOW_PROJECTION = `${SAFE_PROJECTION} adminApprovedBy internshipId lockedUntil initialCredentialsRevokedAt dashboardCredentialsGeneratedAt paymentRefundAmount paymentReconciliationRequired paymentGatewayOrderStatus paymentGatewayPaymentStatus razorpayOrderId razorpayPaymentId`;
const response = (body: JsonRecord, status = 200): NextResponse =>
  NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      Vary: "Cookie, Authorization",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      Allow: "GET, HEAD, POST, PUT, PATCH, OPTIONS",
      "X-Content-Type-Options": "nosniff",
    },
  });
const fail = (
  message: string,
  code: string,
  status: number,
): NextResponse => response({ success: false, message, code }, status);
const succeed = (
  message: string,
  data: JsonRecord,
  status = 200,
): NextResponse =>
  response({ success: true, message, data }, status);
function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function normalize(value: unknown): string {
  return stringValue(value).toLowerCase().replace(/[\s-]+/g, "_");
}
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function positiveInteger(value: string | null, fallback: number): number {
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}
function assessmentFilter(status: "passed" | "failed"): JsonRecord {
  const variants =
    status === "passed"
      ? ["passed", "Passed", "pass", "PASS"]
      : ["failed", "Failed", "fail", "FAIL"];
  return {
    $or: [
      { assessmentStatus: { $in: variants } },
      { resultStatus: { $in: variants } },
    ],
  };
}
function buildFilter(search: string, status: string, now = new Date()): JsonRecord | null {
  const conditions: JsonRecord[] = [];
  if (search) {
    const regex = new RegExp(escapeRegExp(search), "i");
    conditions.push({
      $or: [
        { fullName: regex },
        { email: regex },
        { studentId: regex },
        { applicationId: regex },
        { phone: regex },
        { collegeName: regex },
        { university: regex },
        { course: regex },
        { branchStream: regex },
        { internshipTrack: regex },
        { internshipPlan: regex },
      ],
    });
  }
  switch (status) {
    case "":
    case "all":
    case "all_students":
      break;
    case "active":
      conditions.push({ loginEnabled: true, accountLocked: { $ne: true } });
      break;
    case "inactive":
      conditions.push({
        $or: [{ loginEnabled: { $ne: true } }, { accountLocked: true }],
      });
      break;
    case "pending":
      conditions.push({
        $or: [
          { applicationStatus: "pending" },
          { adminApprovalStatus: "pending" },
        ],
      });
      break;
    case "approved":
      conditions.push({
        $or: [
          { applicationStatus: "approved" },
          { adminApprovalStatus: "approved" },
        ],
      });
      break;
    case "rejected":
      conditions.push({
        $or: [
          { applicationStatus: "rejected" },
          { adminApprovalStatus: "rejected" },
        ],
      });
      break;
    case "under_review":
      conditions.push({
        applicationStatus: { $in: ["under_review", "under-review"] },
      });
      break;
    case "verified":
      conditions.push({ emailVerified: true });
      break;
    case "unverified":
      conditions.push({ emailVerified: { $ne: true } });
      break;
    case "assessment_passed":
      conditions.push(assessmentFilter("passed"));
      break;
    case "assessment_failed":
      conditions.push(assessmentFilter("failed"));
      break;
    case "paid":
      conditions.push({ paymentStatus: "paid" });
      break;
    case "payment_pending":
      conditions.push({ paymentStatus: "pending" });
      break;
    case "operations_pending":
      conditions.push({ paymentStatus: "paid", studentOpsApprovalStatus: "pending", studentOpsStatus: "pending-review" });
      break;
    case "dashboard_active":
      conditions.push({ dashboardStatus: "active", dashboardLoginEnabled: true, internshipStatus: "active", internshipEndsAt: { $gt: now }, dashboardCredentialsExpiresAt: { $gt: now }, dashboardAccountLocked: { $ne: true }, isActive: { $ne: false } });
      break;
    case "selection_expired":
      conditions.push({ paymentStatus: { $nin: ["paid", "refunded"] }, $or: [{ internshipSelectionWindowExpired: true }, { internshipSelectionDeadlineAt: { $type: "date", $lte: now } }] });
      break;
    case "internship_expired":
      conditions.push({ $or: [{ internshipStatus: "expired" }, { internshipStatus: "active", internshipEndsAt: { $type: "date", $lte: now } }] });
      break;
    case "completed":
      conditions.push({ internshipStatus: "completed" });
      break;
    default:
      return null;
  }
  if (conditions.length === 0) return {};
  return conditions.length === 1 ? conditions[0] : { $and: conditions };
}
async function authenticateAdmin(request: NextRequest): Promise<{ user: AuthenticatedAdmin } | null> {
  const token = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value;
  if (!token) return null;
  const user = await getVerifiedAdminFromToken(token);
  if (!user || user.sessionType !== "admin" || !user.permissions.students) return null;
  return { user };
}
function verifyMutationOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  if (["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") || "") || (!origin && !referer)) return false;
  try {
    const expected = request.nextUrl.origin;
    if (origin && new URL(origin).origin !== expected) return false;
    if (referer && new URL(referer).origin !== expected) return false;
    return true;
  } catch {
    return false;
  }
}
async function readJsonBody(
  request: NextRequest,
): Promise<{ body: JsonRecord } | { error: NextResponse }> {
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") return { error: fail("Unsupported content encoding.", "INVALID_ENCODING", 415) };
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null && (!/^\d+$/.test(rawLength) || !Number.isSafeInteger(Number(rawLength)))) {
    return { error: fail("Invalid content length.", "INVALID_CONTENT_LENGTH", 400) };
  }
  const contentLength = Number(rawLength || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return {
      error: fail("Request body is too large.", "BODY_TOO_LARGE", 413),
    };
  }
  const contentType = request.headers.get("content-type") || "";
  if (contentType.split(";")[0].trim().toLowerCase() !== "application/json") {
    return {
      error: fail(
        "Content-Type must be application/json.",
        "INVALID_CONTENT_TYPE",
        415,
      ),
    };
  }
  try {
    const reader = request.body?.getReader();
    if (!reader) return { error: fail("A JSON body is required.", "INVALID_BODY", 400) };
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY_BYTES) {
          void reader.cancel().catch(() => undefined);
          return { error: fail("Request body is too large.", "BODY_TOO_LARGE", 413) };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) {
      return {
        error: fail("Request body must be a JSON object.", "INVALID_BODY", 400),
      };
    }
    return { body: parsed };
  } catch {
    return {
      error: fail("A valid JSON request body is required.", "INVALID_JSON", 400),
    };
  }
}
function serializeStudent(raw: unknown): JsonRecord {
  if (!isRecord(raw)) return {};
  const output: JsonRecord = {};
  for (const field of SAFE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(raw, field)) {
      output[field] = raw[field];
    }
  }
  if (output._id != null) output._id = String(output._id);
  delete output.password;
  delete output.passwordHash;
  delete output.loginPasswordHash;
  delete output.dashboardPasswordHash;
  delete output.temporaryPassword;
  delete output.razorpaySignature;
  delete output.refreshToken;
  delete output.__v;
  return output;
}
function isDuplicateKey(error: unknown): boolean {
  return isRecord(error) && Number(error.code) === 11000;
}
function isValidationError(error: unknown): boolean {
  return isRecord(error) && error.name === "ValidationError";
}
function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authenticated = await authenticateAdmin(request);
    if (!authenticated) {
      return fail(
        "Your admin session is invalid or does not have Students permission.",
        "UNAUTHORIZED",
        401,
      );
    }
    await connectDB();
    const params = request.nextUrl.searchParams;
    if (params.has("view")) {
      if (params.get("view") !== "completion" || [...params.keys()].some(key => !["view", "id"].includes(key) || params.getAll(key).length !== 1)) return fail("Invalid completion query.", "INVALID_QUERY", 400);
      const id = params.get("id") ?? "";
      if (!/^[a-f0-9]{24}$/i.test(id)) return fail("Invalid student identity.", "INVALID_IDENTIFIER", 400);
      const progress = await getVerifiedStudentProgress(id.toLowerCase());
      const fresh = await authenticateAdmin(request);
      if (!fresh || fresh.user.id !== authenticated.user.id) return fail("Admin authorization changed.", "UNAUTHORIZED", 401);
      const main = await getVerifiedMainAdminFromToken(request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value ?? "");
      return succeed("Verified completion review retrieved.", { progress, canApproveCompletion: Boolean(main && main.id === fresh.user.id && progress.completionEligible && !progress.certificateEligible), canSynchronizeCompletion: Boolean(main && main.id === fresh.user.id && progress.certificateEligible), certificateGenerated: false });
    }
    if ([...params.keys()].some(key => !["page", "limit", "search", "status", "plan"].includes(key) || params.getAll(key).length !== 1)) return fail("Invalid query parameters.", "INVALID_QUERY", 400);
    for (const key of ["page", "limit"]) {
      const value = params.get(key);
      if (value !== null && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > (key === "page" ? 10000 : MAX_PAGE_SIZE))) return fail("Invalid pagination.", "INVALID_PAGINATION", 400);
    }
    const page = positiveInteger(params.get("page"), 1);
    const limit = Math.min(
      positiveInteger(params.get("limit"), DEFAULT_PAGE_SIZE),
      MAX_PAGE_SIZE,
    );
    const search = stringValue(params.get("search")).slice(
      0,
      MAX_SEARCH_LENGTH,
    );
    const status = normalize(params.get("status"));
    const baseFilter = buildFilter(search, status);
    const requestedPlan = stringValue(params.get("plan"));
    const plan = requestedPlan && requestedPlan !== "all" ? getStudentInternshipPlan(requestedPlan) : null;
    if (requestedPlan && requestedPlan !== "all" && !plan) return fail("Unsupported internship plan.", "INVALID_PLAN", 400);
    const filter = baseFilter && plan ? { $and: [baseFilter, { $or: [{ internshipPlanCode: plan.code }, { internshipPlanCode: { $in: [null, ""] }, internshipPlan: { $in: [plan.legacyName, plan.name] } }] }] } : baseFilter;
    if (!filter) {
      return fail("Unsupported student status filter.", "INVALID_FILTER", 400);
    }
    const [
      total,
      totalStudents,
      activeStudents,
      pendingStudents,
      verifiedStudents,
      approvedStudents,
      rejectedStudents,
      paidStudents,
      assessmentPassed,
      assessmentFailed,
    ] = await Promise.all([
      Student.countDocuments(filter).maxTimeMS(8000).exec(),
      Student.countDocuments({}).maxTimeMS(8000).exec(),
      Student.countDocuments({
        loginEnabled: true,
        accountLocked: { $ne: true },
      }).maxTimeMS(8000).exec(),
      Student.countDocuments({
        $or: [
          { applicationStatus: "pending" },
          { adminApprovalStatus: "pending" },
        ],
      }).maxTimeMS(8000).exec(),
      Student.countDocuments({ emailVerified: true }).maxTimeMS(8000).exec(),
      Student.countDocuments({
        $or: [
          { applicationStatus: "approved" },
          { adminApprovalStatus: "approved" },
        ],
      }).maxTimeMS(8000).exec(),
      Student.countDocuments({
        $or: [
          { applicationStatus: "rejected" },
          { adminApprovalStatus: "rejected" },
        ],
      }).maxTimeMS(8000).exec(),
      Student.countDocuments({ paymentStatus: "paid" }).maxTimeMS(8000).exec(),
      Student.countDocuments(assessmentFilter("passed")).maxTimeMS(8000).exec(),
      Student.countDocuments(assessmentFilter("failed")).maxTimeMS(8000).exec(),
    ]);
    const totalPages = total > 0 ? Math.ceil(total / limit) : 0;
    const effectivePage =
      totalPages > 0 ? Math.min(page, totalPages) : 1;
    const studentDocuments = await Student.find(filter)
      .select(FLOW_PROJECTION)
      .sort({ createdAt: -1, _id: -1 })
      .skip((effectivePage - 1) * limit)
      .limit(limit)
      .lean()
      .maxTimeMS(8000)
      .exec();
    const candidates = studentDocuments.filter(student => hasStudentVerifiedPayment(student as unknown as Parameters<typeof hasStudentVerifiedPayment>[0]));
    const orders = candidates.map(student => student.razorpayOrderId);
    const payments = candidates.map(student => student.razorpayPaymentId);
    const ledger = candidates.length ? await Payment.find({ $or: [{ orderId: { $in: orders } }, { paymentId: { $in: payments } }] }).limit(candidates.length * 4 + 1).maxTimeMS(8000).exec() : [];
    const ledgerComplete = ledger.length <= candidates.length * 4;
    const students = studentDocuments.map((student) => {
      const flow = student as unknown as Parameters<typeof hasStudentVerifiedPayment>[0];
      const plan = getStudentInternshipPlan(flow.internshipPlanCode || flow.internshipPlan);
      const matches = ledger.filter(payment => payment.orderId === flow.razorpayOrderId || payment.paymentId === flow.razorpayPaymentId);
      const payment = matches[0];
      const paymentVerified = Boolean(ledgerComplete && plan && hasStudentVerifiedPayment(flow) && matches.length === 1 && payment && hasVerifiedPaymentEvidence(payment) && payment.orderId === flow.razorpayOrderId && payment.paymentId === flow.razorpayPaymentId && (String(payment.studentId) === String(student._id) || String(payment.studentId) === flow.studentId) && payment.applicationId === flow.applicationId && payment.internshipId === flow.internshipId && normalize(payment.email) === normalize(flow.email) && String(payment.internship).trim().toLowerCase().replace(/\s+/g, " ") === String(flow.internshipTrack || "").trim().toLowerCase().replace(/\s+/g, " ") && payment.planCode === plan.code && payment.planDurationDays === plan.days && payment.amount === plan.amount && payment.currency === "INR" && payment.verificationSource === flow.paymentVerificationSource);
      return {
        ...serializeStudent(student),
        planFlow: {
          plan: getStudentInternshipPlan(flow.internshipPlanCode || flow.internshipPlan),
          paymentVerified,
          paymentLedgerChecked: ledgerComplete,
          selectionAllowed: canStudentSelectInternshipPlan(flow),
          operationsApprovalEligible: paymentVerified && canStudentOperationsApprove(flow),
          dashboardAccessEligible: paymentVerified && canStudentAccessDashboard(flow),
        },
      };
    });
    if (!await authenticateAdmin(request)) return fail("Admin authorization changed.", "UNAUTHORIZED", 401);
    const pagination = {
      page: effectivePage,
      requestedPage: page,
      limit,
      total,
      totalPages,
      hasNextPage: effectivePage < totalPages,
      hasPreviousPage: effectivePage > 1,
    };
    const stats = {
      totalStudents,
      activeStudents,
      pending: pendingStudents,
      verified: verifiedStudents,
      approved: approvedStudents,
      rejected: rejectedStudents,
      paid: paidStudents,
      assessmentPassed,
      assessmentFailed,
    };
    return succeed("Students fetched successfully.", {
      students,
      records: students,
      pagination,
      filters: { search: search || null, status: status || "all", plan: plan?.code ?? "all" },
      plans: Object.values(STUDENT_INTERNSHIP_PLANS),
      stats,
      totalStudents,
      activeStudents,
      applications: approvedStudents,
      pending: pendingStudents,
    });
  } catch (error) {
    console.error("[ADMIN STUDENTS] GET failed:", error instanceof Error ? error.name : "UnknownError");
    return fail(
      "Unable to fetch student records.",
      "STUDENTS_FETCH_FAILED",
      500,
    );
  }
}
export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    if (!verifyMutationOrigin(request)) {
      return fail("Request origin could not be verified.", "INVALID_ORIGIN", 403);
    }
    const authenticated = await authenticateAdmin(request);
    if (!authenticated) {
      return fail(
        "Your admin session is invalid or does not have Students permission.",
        "UNAUTHORIZED",
        401,
      );
    }
    if (
      authenticated.user.adminRole !== "Super Admin" &&
      authenticated.user.adminRole !== "Admin" &&
      authenticated.user.adminRole !== "HR"
    ) {
      return fail(
        "Your admin role cannot modify student profiles.",
        "FORBIDDEN",
        403,
      );
    }
    const parsed = await readJsonBody(request);
    if ("error" in parsed) return parsed.error;
    const body = parsed.body;
    if (Object.keys(body).some(key => !["studentId", "applicationId", "id", "updates"].includes(key))) return fail("Unsupported request field.", "INVALID_BODY", 400);
    const studentId = stringValue(body.studentId);
    const applicationId = stringValue(body.applicationId);
    const id = stringValue(body.id);
    if ([studentId, applicationId, id].filter(Boolean).length !== 1 || [studentId, applicationId, id].some(value => value.length > 128)) {
      return fail("Provide exactly one valid student identifier.", "INVALID_IDENTIFIER", 400);
    }
    const filter: JsonRecord | null = studentId
      ? { studentId }
      : applicationId
        ? { applicationId }
        : mongoose.isValidObjectId(id)
          ? { _id: new mongoose.Types.ObjectId(id) }
          : null;
    if (!filter) {
      return fail(
        "A valid studentId, applicationId or id is required.",
        "IDENTIFIER_REQUIRED",
        400,
      );
    }
    if (!isRecord(body.updates)) {
      return fail(
        "A valid updates object is required.",
        "UPDATES_REQUIRED",
        400,
      );
    }
    const updates: JsonRecord = {};
    const ignoredFields: string[] = [];
    for (const [key, value] of Object.entries(body.updates)) {
      if (!PROFILE_FIELDS.has(key)) return fail("Protected or unsupported profile field.", "PROTECTED_FIELD", 400);
      if (
        value !== null &&
        typeof value !== "string" &&
        !(key === "cgpa" && typeof value === "number" && Number.isFinite(value))
      ) {
        return fail(
          `Field "${key}" must be a string or null.`,
          "INVALID_FIELD_TYPE",
          400,
        );
      }
      if (typeof value === "string" && value.length > 2000) {
        return fail(
          `Field "${key}" exceeds the allowed length.`,
          "FIELD_TOO_LONG",
          400,
        );
      }
      updates[key] = typeof value === "string" ? value.trim() : key === "cgpa" && typeof value === "number" ? String(value) : value;
    }
    if (Object.keys(updates).length === 0) {
      return response(
        {
          success: false,
          message: "No permitted student fields were provided for update.",
          code: "NO_VALID_FIELDS",
          ...(ignoredFields.length ? { ignoredFields } : {}),
        },
        400,
      );
    }
    if (
      "fullName" in updates &&
      (typeof updates.fullName !== "string" || updates.fullName.length < 2 || updates.fullName.length > 120)
    ) {
      return fail(
        "Full name must contain between 2 and 120 characters.",
        "INVALID_FULL_NAME",
        400,
      );
    }
    if (
      typeof updates.phone === "string" &&
      !/^\+?[0-9][0-9 ()-]{6,19}$/.test(updates.phone)
    ) {
      return fail("Invalid phone number.", "INVALID_PHONE", 400);
    }
    if (
      typeof updates.email !== "undefined" ||
      typeof updates.loginEnabled !== "undefined" ||
      typeof updates.accountLocked !== "undefined"
    ) {
      return fail(
        "Email and account security fields cannot be changed through profile editing.",
        "PROTECTED_FIELD",
        400,
      );
    }
    for (const field of [
      "linkedinUrl",
      "githubUrl",
      "portfolioUrl",
      "resumeUrl",
      "collegeIdUrl",
      "photoUrl",
    ]) {
      const value = updates[field];
      if (typeof value === "string" && value && !isValidHttpUrl(value)) {
        return fail(
          `${field} must be a valid HTTP or HTTPS URL.`,
          "INVALID_URL",
          400,
        );
      }
    }
    for (const field of ["batchDate", "dateOfBirth"]) {
      const value = updates[field];
      if (typeof value === "string" && value) {
        const date = new Date(value);
        if (Number.isNaN(date.getTime()) || (field === "dateOfBirth" && date.getTime() > Date.now())) {
          return fail(
            `Invalid ${field} value.`,
            "INVALID_DATE",
            400,
          );
        }
        updates[field] = date;
      }
    }
    if (
      typeof updates.cgpa === "string" &&
      updates.cgpa.trim() !== "" &&
      (!Number.isFinite(Number(updates.cgpa)) || Number(updates.cgpa) < 0 || Number(updates.cgpa) > 10)
    ) {
      return fail("CGPA must be a valid number.", "INVALID_CGPA", 400);
    }
    await connectDB();
    const existing = await Student.find(filter).select("_id updatedAt paymentStatus dashboardStatus certificateStatus").limit(2).lean().maxTimeMS(8000).exec();
    if (existing.length !== 1) return fail("Student record is missing or ambiguous.", "STUDENT_LOOKUP_FAILED", existing.length ? 409 : 404);
    const current = existing[0];
    if (!current.updatedAt) return fail("Student revision is unavailable.", "REVISION_REQUIRED", 409);
    if (("fullName" in updates || "dateOfBirth" in updates) && (current.paymentStatus === "paid" || current.dashboardStatus === "active" || current.certificateStatus === "generated")) return fail("Enrolled student identity changes require the dedicated verification workflow.", "IDENTITY_CHANGE_RESTRICTED", 409);
    const fresh = await authenticateAdmin(request);
    if (!fresh || fresh.user.id !== authenticated.user.id || fresh.user.adminRole !== authenticated.user.adminRole) return fail("Admin authorization changed.", "UNAUTHORIZED", 401);
    const updated = await Student.findOneAndUpdate(
      { _id: current._id, updatedAt: current.updatedAt },
      { $set: updates },
      { new: true, runValidators: true, context: "query" },
    )
      .select(SAFE_PROJECTION)
      .lean()
      .maxTimeMS(8000)
      .exec();
    if (!updated) {
      return fail("Student record changed. Refresh and retry.", "STUDENT_UPDATE_CONFLICT", 409);
    }
    return response({
      success: true,
      message: "Student profile updated successfully.",
      data: { student: serializeStudent(updated) },
      ...(ignoredFields.length ? { ignoredFields } : {}),
    });
  } catch (error) {
    if (isDuplicateKey(error)) {
      return fail(
        "A student with the same unique information already exists.",
        "DUPLICATE_STUDENT",
        409,
      );
    }
    if (isValidationError(error)) {
      return fail(
        "Student data validation failed.",
        "VALIDATION_ERROR",
        400,
      );
    }
    console.error("[ADMIN STUDENTS] PUT failed:", error instanceof Error ? error.name : "UnknownError");
    return fail(
      "Unable to update student profile.",
      "STUDENT_UPDATE_FAILED",
      500,
    );
  }
}
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  return PUT(request);
}
export async function DELETE(): Promise<NextResponse> {
  return fail("Permanent student deletion is disabled to preserve application, assessment, payment and internship history.", "STUDENT_DELETE_DISABLED", 405);
}
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    if (!verifyMutationOrigin(request)) return fail("Request origin could not be verified.", "INVALID_ORIGIN", 403);
    const token = request.cookies.get(ADMIN_AUTH_COOKIE_NAME)?.value ?? "";
    const admin = await getVerifiedMainAdminFromToken(token);
    if (!admin || !admin.permissions.students) return fail("Main Admin authorization is required.", "FORBIDDEN", 403);
    const parsed = await readJsonBody(request);
    if ("error" in parsed) return parsed.error;
    const { body } = parsed;
    if (Object.keys(body).some(key => !["action", "id", "reason", "expectedEvidenceDigest"].includes(key))) return fail("Unsupported request field.", "INVALID_BODY", 400);
    const action = body.action;
    const id = stringValue(body.id).toLowerCase();
    const digest = stringValue(body.expectedEvidenceDigest);
    const reason = stringValue(body.reason);
    if (action !== "approve-completion" && action !== "sync-completion") return fail("Unsupported action.", "INVALID_ACTION", 400);
    if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{64}$/.test(digest)) return fail("Student identity and current evidence digest are required.", "INVALID_COMPLETION_REVIEW", 400);
    if (action === "approve-completion" && (reason.length < 10 || reason.length > 500 || /[\u0000-\u001f\u007f]/.test(reason))) return fail("Provide a review reason of 10 to 500 characters.", "INVALID_REASON", 400);
    await connectDB();
    const progress = await getVerifiedStudentProgress(id);
    if (!progress.progressVerified || !progress.completionEligible || !progress.durationCompleted || progress.overallProgressPercentage !== 100 || progress.progressEvidenceDigest !== digest) return fail("Current verified completion evidence is required.", "COMPLETION_EVIDENCE_INVALID", 409);
    const fresh = await getVerifiedMainAdminFromToken(token);
    if (!fresh || fresh.id !== admin.id || !fresh.permissions.students) return fail("Main Admin authorization changed.", "FORBIDDEN", 403);
    if (action === "approve-completion" && !progress.certificateEligible) {
      await approveStudentOperationsCompletion(token, id, reason, digest);
    }
    const verified = await getVerifiedStudentProgress(id);
    if (!verified.certificateEligible || verified.progressEvidenceDigest !== digest) return fail("Completion approval requires reconciliation before synchronization.", "COMPLETION_RECONCILIATION_REQUIRED", 409);
    const result = await completeInternship({ studentId: id, adminToken: token, expectedEvidenceDigest: digest, actor: { id: admin.id, role: admin.adminRole } });
    if (!result.success) return response({ success: false, code: result.code ?? "COMPLETION_SYNC_REQUIRED", message: "Completion approval exists but Main Student synchronization could not be confirmed. Refresh and retry synchronization.", data: { approvalSaved: true, synchronizationRequired: true, certificateGenerated: false } }, 409);
    return succeed("Verified internship completion synchronized.", { completionApproved: true, mainStudentSynchronized: true, certificateEligible: true, certificateGenerated: false, operationsCertificateSynchronizationRequired: true, result: result.data });
  } catch (error) {
    console.error("[ADMIN STUDENTS] completion failed:", error instanceof Error ? error.name : "UnknownError");
    return fail("Completion could not be confirmed. Refresh the verified review before retrying.", "COMPLETION_REVIEW_FAILED", 409);
  }
}
export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: { Allow: "GET, HEAD, POST, PUT, PATCH, OPTIONS", "Cache-Control": "no-store" } });
}
