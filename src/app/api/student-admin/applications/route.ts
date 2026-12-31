import { awaitingCredentialDelivery } from "@/lib/enrollment-delivery";
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireStudentAdminAuth, StudentAdminAuthError } from "@/lib/student-admin-auth";
import { listAdmissions } from "@/services/admissions.service";
import connectDB from "@/lib/db";
import StudentModel, { STUDENT_INTERNSHIP_PLANS } from "@/models/Student";
import { getStudentOperationsModel, getStudentOperationsDashboardAccessBlockers, hasStudentOperationsApproval, canStudentOperationsRegenerateCredentials, canStudentOperationsApprove } from "@/models/StudentOperations";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import Application from "@/models/Application";
import Payment, { hasVerifiedPaymentEvidence, hasPaymentSelectionIdentity } from "@/models/Payment";
import { getAssessmentAttemptModel, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import {
  reconcileStudentEnrollment,
} from "@/services/student.service";
import { approveStudentInternship, rejectStudentInternship, generateStudentDashboardCredentials, synchronizeStudentEnrollment, StudentOperationsServiceError, type StudentOperationsActor } from "@/services/student-operations.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const LIMITS = Object.freeze({
  DEFAULT_PAGE_SIZE: 25,
  MAX_PAGE_SIZE: 100,
  MAX_PAGE: 10000,
  MAX_SEARCH_LENGTH: 120,
  MAX_BODY_BYTES: 12000,
  MAX_IDENTIFIER_LENGTH: 150,
  MIN_REASON_LENGTH: 10,
  MAX_REASON_LENGTH: 500,
});
const FLOW_LIMITS = Object.freeze({
  PLAN_SELECTION_HOURS: 72,
  CHECKOUT_MINUTES: 10,
  ASSESSMENT_CREDENTIALS_DAYS: 3,
  DASHBOARD_CREDENTIAL_VALIDITY: "internship-end",
  CURRENCY: "INR",
});
const INTERNSHIP_PLANS = Object.freeze({
  ONE_MONTH: planConfig(STUDENT_INTERNSHIP_PLANS.ONE_MONTH),
  THREE_MONTHS: planConfig(STUDENT_INTERNSHIP_PLANS.THREE_MONTHS),
  SIX_MONTHS: planConfig(STUDENT_INTERNSHIP_PLANS.SIX_MONTHS),
});
function planConfig(plan: (typeof STUDENT_INTERNSHIP_PLANS)[keyof typeof STUDENT_INTERNSHIP_PLANS]) {
  return Object.freeze({ code: plan.code, name: plan.name, durationMonths: plan.months, durationDays: plan.days, amount: plan.amount, amountInPaise: plan.amountInPaise, currency: "INR" });
}
type JsonObject = Record<string, unknown>;
type PlanCode = keyof typeof INTERNSHIP_PLANS;
type ReviewAction = "approve" | "reject" | "regenerate-credentials" | "sync-enrollment";
type ApprovalStatus = "pending" | "approved" | "rejected";
type Permission =
  | "applications"
  | "reviewVerifiedPayments"
  | "approveInternships"
  | "rejectInternships"
  | "generateDashboardCredentials"
  | "syncEnrollment";
type Reviewer = {
  adminId: string;
  fullName: string;
  role: "Student Operations Admin";
  mainAdminApprovalStatus: string;
  mainAdminApproved: boolean;
  readOnly: boolean;
  permissions: Record<Permission, boolean>;
};
type AuthenticatedAdmin = {
  id: string;
  role: "Student Operations Admin";
  reviewer: Reviewer;
  operationsActor: StudentOperationsActor;
};
type ReviewBody =
  | { action: "regenerate-credentials"; studentId: string; reason: string }
  | { action: "sync-enrollment"; studentId: string; reason: string }
  | {
      action: "approve";
      studentId: string;
    }
  | {
      action: "reject";
      studentId: string;
      reason: string;
    };
type ListQuery = {
  page: number;
  limit: number;
  paymentStatus: string;
  domain?: string;
  internshipPlanCode?: string;
  sort?: string;
  studentOpsApprovalStatus?: ApprovalStatus;
  search?: string;
};
class RouteError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(
    code: string,
    message: string,
    status = 400
  ) {
    super(message);
    this.name = "RouteError";
    this.code = code;
    this.status = status;
  }
}
function isObject(value: unknown): value is JsonObject {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}
function cleanString(
  value: unknown,
  fallback = ""
): string {
  if (typeof value !== "string") {
    return fallback;
  }
  return (
    value
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim() || fallback
  );
}
function normalizeStatus(value: unknown): string {
  return cleanString(value)
    .toLowerCase()
    .replace(/[_\s]+/g, "-");
}
function normalizePlanCode(
  value: unknown
): PlanCode | null {
  const normalized = cleanString(value)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  switch (normalized) {
    case "ONE_MONTH":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
      return "ONE_MONTH";
    case "THREE_MONTHS":
    case "THREE_MONTH":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
      return "THREE_MONTHS";
    case "SIX_MONTHS":
    case "SIX_MONTH":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
      return "SIX_MONTHS";
    default:
      return null;
  }
}
function timestamp(value: unknown): number | null {
  if (
    !(value instanceof Date) &&
    typeof value !== "string"
  ) {
    return null;
  }
  const result =
    value instanceof Date
      ? value.getTime()
      : Date.parse(value);
  return Number.isFinite(result) ? result : null;
}
function historicalDate(
  value: unknown,
  now = Date.now()
): boolean {
  const result = timestamp(value);
  return (
    result !== null &&
    result > 0 &&
    result <= now
  );
}
function validIdentifier(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= LIMITS.MAX_IDENTIFIER_LENGTH &&
    /^[a-zA-Z0-9_-]+$/.test(value)
  );
}
function secureResponse(
  response: NextResponse,
  requestId: string
): NextResponse {
  response.headers.set(
    "Cache-Control",
    "private, no-store, no-cache, must-revalidate, max-age=0"
  );
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set(
    "X-Robots-Tag",
    "noindex, nofollow, noarchive"
  );
  response.headers.set(
    "Cross-Origin-Resource-Policy",
    "same-origin"
  );
  response.headers.set("Vary", "Cookie, Origin");
  response.headers.set("X-Request-Id", requestId);
  return response;
}
function json(
  body: unknown,
  status: number,
  requestId: string
): NextResponse {
  return secureResponse(
    NextResponse.json(body, { status }),
    requestId
  );
}
function failure(
  requestId: string,
  status: number,
  code: string,
  message: string
): NextResponse {
  return json(
    {
      success: false,
      code,
      message,
      requestId,
    },
    status,
    requestId
  );
}
function validateOrigin(
  request: NextRequest,
  requireOrigin: boolean
): void {
  const fetchSite = normalizeStatus(
    request.headers.get("sec-fetch-site")
  );
  if (fetchSite === "cross-site") {
    throw new RouteError(
      "INVALID_ORIGIN",
      "Cross-site requests are not permitted.",
      403
    );
  }
  const origin = request.headers.get("origin");
  if (!origin) {
    if (requireOrigin) {
      throw new RouteError(
        "ORIGIN_REQUIRED",
        "A valid request origin is required.",
        403
      );
    }
    return;
  }
  try {
    const actual = new URL(origin);
    const expected = new URL(request.url);
    if (
      actual.origin !== expected.origin ||
      actual.username ||
      actual.password ||
      actual.pathname !== "/" ||
      actual.search ||
      actual.hash
    ) {
      throw new Error("Invalid origin");
    }
  } catch {
    throw new RouteError(
      "INVALID_ORIGIN",
      "Cross-origin requests are not permitted.",
      403
    );
  }
}
function validateContentHeaders(
  request: NextRequest
): void {
  const contentType = cleanString(
    request.headers.get("content-type")
  );
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      contentType
    )
  ) {
    throw new RouteError(
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415
    );
  }
  const encoding = request.headers.get("content-encoding");
  if (encoding !== null && encoding.trim().toLowerCase() !== "identity") throw new RouteError("INVALID_CONTENT_TYPE", "Unsupported request encoding.", 415);
  const header = request.headers.get("content-length");
  if (header === null) {
    return;
  }
  if (!/^\d+$/.test(header)) {
    throw new RouteError(
      "INVALID_CONTENT_LENGTH",
      "Invalid request content length."
    );
  }
  const length = Number(header);
  if (
    !Number.isSafeInteger(length) ||
    length < 0 ||
    length > LIMITS.MAX_BODY_BYTES
  ) {
    throw new RouteError(
      "PAYLOAD_TOO_LARGE",
      "The request payload exceeds the permitted size.",
      413
    );
  }
}
async function authenticate(request: NextRequest): Promise<AuthenticatedAdmin> {
  const administrator = await requireStudentAdminAuth(request, { permissions: ["applications", "reviewVerifiedPayments"], requireAllPermissions: true, requireMainAdminApproval: true });
  const effective = administrator.effectivePermissions;
  const permissions: Record<Permission, boolean> = {
    applications: effective.applications,
    syncEnrollment: effective.reviewVerifiedPayments && effective.approveInternships && effective.activateStudentDashboard,
    reviewVerifiedPayments: effective.reviewVerifiedPayments,
    approveInternships: effective.approveInternships && effective.generateDashboardCredentials && effective.activateStudentDashboard,
    rejectInternships: effective.rejectInternships,
    generateDashboardCredentials: effective.generateDashboardCredentials && effective.activateStudentDashboard,
  };
  return { id: administrator.id, operationsActor: { authenticatedAdminId: administrator.adminId, session: administrator.session }, role: "Student Operations Admin", reviewer: {
    adminId: administrator.adminId, fullName: administrator.fullName, role: "Student Operations Admin",
    mainAdminApprovalStatus: administrator.mainAdminApprovalStatus, mainAdminApproved: administrator.mainAdminApproved,
    readOnly: !permissions.approveInternships && !permissions.rejectInternships && !permissions.generateDashboardCredentials && !permissions.syncEnrollment, permissions,
  } };
}
function requireReviewPermission(
  administrator: AuthenticatedAdmin,
  action: ReviewAction
): void {
  if (!administrator.reviewer.mainAdminApproved) {
    throw new RouteError(
      "MAIN_ADMIN_AUTHORIZATION_REQUIRED",
      "Main Admin authorization is required before approving or rejecting internship applications.",
      403
    );
  }
  const permission =
    action === "approve"
      ? "approveInternships"
      : action === "regenerate-credentials" ? "generateDashboardCredentials" : action === "sync-enrollment" ? "syncEnrollment" : "rejectInternships";
  if (
    administrator.reviewer.permissions[
      permission
    ] !== true
  ) {
    throw new RouteError(
      "INSUFFICIENT_PERMISSIONS",
      "Your account is not authorized to perform this review action.",
      403
    );
  }
}
function queryValue(
  request: NextRequest,
  key: string
): string {
  const values =
    request.nextUrl.searchParams.getAll(key);
  if (values.length > 1) {
    throw new RouteError(
      "DUPLICATE_QUERY_PARAMETER",
      `The ${key} query parameter cannot be repeated.`
    );
  }
  const value = values[0] ?? "";
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new RouteError(
      "INVALID_QUERY_PARAMETER",
      `The ${key} query parameter is invalid.`
    );
  }
  return value.trim();
}
function parsePositiveInteger(
  raw: string,
  fallback: number,
  maximum: number
): number {
  if (!raw) {
    return fallback;
  }
  if (!/^\d+$/.test(raw)) {
    throw new RouteError(
      "INVALID_PAGINATION",
      "Page and limit must be positive integers."
    );
  }
  const value = Number(raw);
  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > maximum
  ) {
    throw new RouteError(
      "INVALID_PAGINATION",
      `Pagination values must be between 1 and ${maximum}.`
    );
  }
  return value;
}
function parseListQuery(
  request: NextRequest
): ListQuery {
  const page = parsePositiveInteger(
    queryValue(request, "page"),
    1,
    LIMITS.MAX_PAGE
  );
  const limit = parsePositiveInteger(
    queryValue(request, "limit"),
    LIMITS.DEFAULT_PAGE_SIZE,
    LIMITS.MAX_PAGE_SIZE
  );
  const status = normalizeStatus(
    queryValue(
      request,
      "studentOpsApprovalStatus"
    )
  );
  if (
    status &&
    status !== "all" &&
    status !== "pending" &&
    status !== "approved" &&
    status !== "rejected"
  ) {
    throw new RouteError(
      "INVALID_APPROVAL_STATUS",
      "Unsupported Student Operations approval status."
    );
  }
  const search = queryValue(
    request,
    "search"
  ).normalize("NFKC");
  if (search.length > LIMITS.MAX_SEARCH_LENGTH) {
    throw new RouteError(
      "SEARCH_TOO_LONG",
      `Search cannot exceed ${LIMITS.MAX_SEARCH_LENGTH} characters.`
    );
  }
  const domain = queryValue(request, "domain").normalize("NFKC").trim();
  const sort = queryValue(request, "sort") || "newest";
  if (!["newest","oldest","name","review-deadline"].includes(sort)) throw new RouteError("INVALID_SORT", "Unsupported application order.", 400);
  const internshipPlanCode = queryValue(request, "internshipPlanCode");
  if (domain.length > 180 || (internshipPlanCode && !Object.hasOwn(INTERNSHIP_PLANS, internshipPlanCode))) {
    throw new RouteError("INVALID_FILTER", "Choose a valid domain and plan.");
  }
  return {
    page, limit, domain, internshipPlanCode, sort,
    paymentStatus: "paid",
    ...(
      status === "pending" ||
      status === "approved" ||
      status === "rejected"
        ? { studentOpsApprovalStatus: status }
        : {}
    ),
    ...(search ? { search } : {}),
  };
}
async function readActionBody(
  request: NextRequest
): Promise<ReviewBody> {
  if (!request.body) {
    throw new RouteError(
      "BODY_REQUIRED",
      "A JSON request body is required."
    );
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let raw = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      totalBytes += chunk.value.byteLength;
      if (totalBytes > LIMITS.MAX_BODY_BYTES) {
        await reader.cancel().catch(
          () => undefined
        );
        throw new RouteError(
          "PAYLOAD_TOO_LARGE",
          "The request payload exceeds the permitted size.",
          413
        );
      }
      chunks.push(chunk.value);
    }
    const combined = new Uint8Array(
      totalBytes
    );
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const declaredLength = request.headers.get("content-length");
    if (declaredLength !== null && Number(declaredLength) !== totalBytes) throw new RouteError("INVALID_CONTENT_LENGTH", "Request content length does not match the body.");
    raw = new TextDecoder("utf-8", {
      fatal: true,
    }).decode(combined);
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }
    throw new RouteError(
      "INVALID_REQUEST_BODY",
      "Unable to read a valid UTF-8 request body."
    );
  } finally {
    reader.releaseLock();
  }
  if (!raw.trim()) {
    throw new RouteError(
      "BODY_REQUIRED",
      "A JSON request body is required."
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new RouteError(
      "INVALID_JSON",
      "The request body must contain valid JSON."
    );
  }
  if (!isObject(parsed)) {
    throw new RouteError(
      "INVALID_BODY",
      "The request body must be a JSON object."
    );
  }
  const allowedFields = new Set([
    "action",
    "studentId",
    "reason",
  ]);
  if (
    Object.keys(parsed).some(
      (key) => !allowedFields.has(key)
    )
  ) {
    throw new RouteError(
      "UNSUPPORTED_FIELDS",
      "The request contains unsupported fields."
    );
  }
  const action = cleanString(
    parsed.action
  ).toLowerCase();
  if (
    action !== "approve" &&
    action !== "reject" && action !== "regenerate-credentials" && action !== "sync-enrollment"
  ) {
    throw new RouteError(
      "INVALID_ACTION",
      "Unsupported application action."
    );
  }
  if (
    typeof parsed.studentId !== "string" ||
    /[\u0000-\u001f\u007f]/.test(
      parsed.studentId
    )
  ) {
    throw new RouteError(
      "INVALID_STUDENT_ID",
      "A valid student record ID is required."
    );
  }
  const studentId = parsed.studentId.trim();
  if (!validIdentifier(studentId)) {
    throw new RouteError(
      "INVALID_STUDENT_ID",
      "A valid student record ID is required."
    );
  }
  if (action === "approve") {
    if (
      parsed.reason !== undefined &&
      parsed.reason !== ""
    ) {
      throw new RouteError(
        "UNEXPECTED_REASON",
        "A rejection reason cannot be supplied for approval."
      );
    }
    return {
      action,
      studentId,
    };
  }
  if (typeof parsed.reason !== "string") {
    throw new RouteError(
      "REASON_REQUIRED",
      "An action reason is required."
    );
  }
  if (
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
      parsed.reason
    )
  ) {
    throw new RouteError(
      "INVALID_REASON",
      "The action reason contains invalid characters."
    );
  }
  if (/[\r\n]/.test(parsed.reason)) throw new RouteError("INVALID_REASON", "Use a single-line review reason.");
  const reason = parsed.reason
    .normalize("NFKC")
    .trim();
  if (
    reason.length < LIMITS.MIN_REASON_LENGTH ||
    reason.length > LIMITS.MAX_REASON_LENGTH
  ) {
    throw new RouteError(
      "INVALID_REASON_LENGTH",
      `The action reason must contain between ${LIMITS.MIN_REASON_LENGTH} and ${LIMITS.MAX_REASON_LENGTH} characters.`
    );
  }
  return {
    action,
    studentId,
    reason,
  };
}
const PUBLIC_STUDENT_FIELDS = [
  "id",
  "flowVersion",
  "applicantId",
  "applicationDomain",
  "selectionAssessmentDomain",
  "selectionAssessmentId",
  "selectionAttemptId",
  "enrollmentId",
  "enrolledDomain",
  "isActive",
  "accountLocked",
  "lockedUntil",
  "paymentRefundedAt",
  "paymentRefundId",
  "internshipDomain",
  "selectedInternshipDomain",
  "studentId",
  "applicationId",
  "dashboardStudentId",
  "internId",
  "internshipId",
  "fullName",
  "dateOfBirth",
  "email",
  "phone",
  "collegeName",
  "university",
  "course",
  "branchStream",
  "emailVerified",
  "isEmailVerified",
  "emailVerifiedAt",
  "applicationStatus",
  "adminApprovalStatus",
  "adminApprovedBy",
  "adminApprovedByName",
  "adminApprovedAt",
  "adminReviewedAt",
  "adminRejectionReason",
  "assessmentStatus",
  "resultStatus",
  "assessmentScore",
  "assessmentPassingScore",
  "assessmentCompletedAt",
  "assessmentPassedAt",
  "resultDeclaredAt",
  "internshipApplicationAllowed",
  "internshipStatus",
  "internshipTrack",
  "internshipPlan",
  "internshipPlanCode",
  "internshipDurationMonths",
  "internshipDurationDays",
  "internshipSelectionAt",
  "internshipSelectionWindowStartedAt",
  "internshipSelectionDeadlineAt",
  "internshipSelectionWindowExpired",
  "internshipStartedAt",
  "internshipEndsAt",
  "internshipCompletedAt",
  "internshipExpiredAt",
  "planCode",
  "durationMonths",
  "paymentStatus",
  "paymentAmount",
  "paymentCurrency",
  "razorpayOrderId",
  "razorpayPaymentId",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "paymentReviewQueuedAt",
  "paymentVerificationSource",
  "paymentGatewayOrderStatus",
  "paymentGatewayPaymentStatus",
  "paymentReconciliationRequired",
  "paymentReconciliationReason",
  "paymentRefundAmount",
  "totalRefundedAmount",
  "totalRefundedAmountInPaise",
  "razorpayCheckoutCreatedAt",
  "razorpayCheckoutExpiresAt",
  "receiptEmailSent",
  "receiptEmailSentAt",
  "studentOpsApprovalStatus",
  "studentOpsApprovedBy",
  "studentOpsApprovedByName",
  "studentOpsApprovedAt",
  "studentOpsReviewedAt",
  "studentOpsRejectionReason",
  "studentOpsStatus",
  "operationsApprovalStatus",
  "operationsApprovedBy",
  "operationsApprovedAt",
  "operationsReviewedBy",
  "operationsReviewedAt",
  "operationsRejectionReason",
  "checkoutLifecycleStatus",
  "operationsSyncStatus",
  "dashboardStatus",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsExpiresAt",
  "dashboardCredentialsRegeneratedAt",
  "dashboardCredentialsRegenerationCount",
  "dashboardCredentialsRegeneratedBy",
  "dashboardCredentialDispatch",
  "dashboardCredentialsEmailSent",
  "dashboardCredentialsEmailSentAt",
  "dashboardActivatedAt",
  "dashboardExpiresAt",
  "dashboardAccountLocked",
  "dashboardMustChangePassword",
  "dashboardPasswordChangedAt",
  "dashboardSessionVersion",
  "dashboardDeactivatedAt",
  "credentialEmailStatus",
  "credentialsIssuedAt",
  "credentialsGeneratedAt",
  "credentialsExpiresAt",
  "offerLetterStatus",
  "offerLetterId",
  "certificateStatus",
  "certificateId",
  "createdAt",
  "updatedAt",
] as const;
function publicScalar(
  value: unknown
): string | number | boolean | null | undefined {
  if (value === null) {
    return null;
  }
  if (
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }
  if (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  ) {
    return value.toISOString();
  }
  return undefined;
}
function publicStudent(
  value: unknown
): JsonObject | null {
  if (!isObject(value)) {
    return null;
  }
  const record: JsonObject = {};
  for (const field of PUBLIC_STUDENT_FIELDS) {
    const scalar = ["selectionAssessmentId", "selectionAttemptId", "enrollmentId", "internshipId", "adminApprovedBy", "studentOpsApprovedBy"].includes(field) && /^[a-f0-9]{24}$/i.test(String(value[field] ?? "")) ? String(value[field]) : publicScalar(value[field]);
    if (scalar !== undefined) {
      record[field] = scalar;
    }
  }
  const id = cleanString(record.id || record.studentId) || (/^[a-f0-9]{24}$/i.test(String(value._id ?? "")) ? String(value._id) : "");
  if (!validIdentifier(id)) {
    return null;
  }
  record.id = id;
  record.dashboardCredentialsValidUntil = publicScalar(record.internshipEndsAt);
  record.dashboardCredentialValidityPolicy = "internship-end";
  const planCode = normalizePlanCode(
    record.internshipPlanCode ||
      record.planCode ||
      record.internshipPlan
  );
  if (planCode) {
    record.internshipPlanCode = planCode;
  }
  return record;
}
function positiveAmount(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value !== 0
  );
}
function getReviewEligibility(
  student: JsonObject,
  reviewer: Reviewer,
  allowMissingGatewaySnapshot = false
): JsonObject {
  const reasons: string[] = [];
  if (student.flowVersion === 2 && ![student.fullName, student.email, student.phone,
      student.collegeName || student.university, student.course, student.branchStream].every(value => cleanString(value))) {
    reasons.push("INCOMPLETE_PROFILE");
  }
  const birth = timestamp(student.dateOfBirth);
  const today = new Date();
  const dob = birth === null ? null : new Date(birth);
  const age = dob ? today.getUTCFullYear() - dob.getUTCFullYear() - (today.getUTCMonth() < dob.getUTCMonth() || (today.getUTCMonth() === dob.getUTCMonth() && today.getUTCDate() < dob.getUTCDate()) ? 1 : 0) : -1;
  if (student.flowVersion === 2 && student.studentOpsApprovalStatus === "pending" && (age < 13 || age > 100)) reasons.push("DATE_OF_BIRTH_REQUIRED");
  if (student.accountLocked === true || (timestamp(student.lockedUntil) ?? 0) > Date.now() || (student.flowVersion !== 2 && student.isActive !== true)) reasons.push("STUDENT_ACCOUNT_RESTRICTED");
  const planCode = normalizePlanCode(
    student.internshipPlanCode ||
      student.internshipPlan
  );
  const plan = planCode
    ? INTERNSHIP_PLANS[planCode]
    : null;
  const mainAdminApproved =
    normalizeStatus(
      student.adminApprovalStatus
    ) === "approved" &&
    normalizeStatus(
      student.applicationStatus
    ) === "approved" &&
    /^[a-f0-9]{24}$/i.test(String(student.adminApprovedBy ?? "")) &&
    historicalDate(
      student.adminApprovedAt
    );
  if (!mainAdminApproved) {
    reasons.push("MAIN_ADMIN_APPROVAL_REQUIRED");
  }
  const emailVerified =
    student.emailVerified === true;
  if (!emailVerified) {
    reasons.push("EMAIL_NOT_VERIFIED");
  }
  const score = student.assessmentScore;
  const passingScore =
    typeof student.assessmentPassingScore === "number"
      ? student.assessmentPassingScore
      : student.flowVersion === 2 ? 0 : 36;
  const assessmentPassed =
    ["passed", "evaluated"].includes(normalizeStatus(student.assessmentStatus)) &&
    normalizeStatus(
      student.resultStatus
    ) === "passed" &&
    typeof score === "number" &&
    Number.isFinite(score) &&
    score >= 0 &&
    (student.flowVersion === 2 || score <= 90) &&
    Number.isFinite(passingScore) &&
    Number.isSafeInteger(passingScore) &&
    (student.flowVersion === 2 ? passingScore >= 1 : passingScore === 36) &&
    Number.isSafeInteger(score) &&
    score >= passingScore;
  const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain) || cleanString(student.selectionAssessmentDomain));
  const domainVerified = student.flowVersion !== 2 || Boolean(domain && cleanString(student.applicantId) && cleanString(student.applicationId) && /^[a-f0-9]{24}$/i.test(String(student.selectionAssessmentId ?? "")) && /^[a-f0-9]{24}$/i.test(String(student.selectionAttemptId ?? "")) && normalizeAssessmentDomain(cleanString(student.selectionAssessmentDomain)) === domain && normalizeAssessmentDomain(cleanString(student.internshipTrack)) === domain);
  if (!domainVerified) reasons.push("ASSESSMENT_IDENTITY_MISMATCH");
  if (!assessmentPassed) {
    reasons.push("ASSESSMENT_NOT_PASSED");
  }
  const validPlan =
    plan !== null &&
    (!student.internshipPlanCode || !student.internshipPlan || normalizePlanCode(student.internshipPlanCode) === normalizePlanCode(student.internshipPlan)) &&
    Boolean(
      cleanString(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain)
    ) &&
    student.internshipDurationMonths ===
      plan.durationMonths &&
    student.internshipDurationDays ===
      plan.durationDays;
  if (!validPlan) {
    reasons.push("INVALID_INTERNSHIP_PLAN");
  }
  const source = normalizeStatus(
    student.paymentVerificationSource
  );
  const supportedSource =
    source === "razorpay-checkout" ||
    source === "razorpay-webhook" ||
    source === "admin-reconciliation";
  const refunded =
    Boolean(student.paymentRefundedAt || student.paymentRefundId) ||
    positiveAmount(student.paymentRefundAmount) ||
    positiveAmount(student.totalRefundedAmount) ||
    positiveAmount(
      student.totalRefundedAmountInPaise
    );
  const reconciliationRequired =
    student.paymentReconciliationRequired === true;
  const gatewayOrderStatus = normalizeStatus(
    student.paymentGatewayOrderStatus
  );
  const gatewayPaymentStatus = normalizeStatus(
    student.paymentGatewayPaymentStatus
  );
  const gatewayEvidenceValid =
    (
      ((student.flowVersion !== 2 || allowMissingGatewaySnapshot) && !gatewayOrderStatus) ||
      gatewayOrderStatus === "paid"
    ) &&
    (
      ((student.flowVersion !== 2 || allowMissingGatewaySnapshot) && !gatewayPaymentStatus) ||
      gatewayPaymentStatus === "captured"
    );
  const verifiedAt = timestamp(
    student.paymentVerifiedAt
  );
  const completedAt = timestamp(
    student.paymentCompletedAt
  );
  const paymentEvidencePresent =
    plan !== null &&
    normalizeStatus(student.paymentStatus) === "paid" &&
    student.paymentAmount === plan.amount &&
    cleanString(student.paymentCurrency) ===
      plan.currency &&
    /^order_[a-zA-Z0-9]+$/.test(
      cleanString(student.razorpayOrderId)
    ) &&
    /^pay_[a-zA-Z0-9]+$/.test(
      cleanString(student.razorpayPaymentId)
    ) &&
    historicalDate(student.paymentVerifiedAt) &&
    historicalDate(student.paymentCompletedAt) &&
    verifiedAt !== null &&
    completedAt !== null &&
    verifiedAt >= completedAt &&
    supportedSource &&
    gatewayEvidenceValid &&
    !refunded &&
    !reconciliationRequired;
  if (!paymentEvidencePresent) {
    reasons.push("PAYMENT_EVIDENCE_REVIEW_REQUIRED");
  }
  if (refunded) {
    reasons.push("PAYMENT_REFUNDED");
  }
  if (reconciliationRequired) {
    reasons.push("PAYMENT_RECONCILIATION_REQUIRED");
  }
  const reviewStatus = normalizeStatus(
    student.studentOpsApprovalStatus
  );
  // Student stores studentOpsApprovalStatus. The Operations mirror is checked separately in validateLedger.
  const operationsStatus = normalizeStatus(
    student.operationsApprovalStatus ?? student.studentOpsApprovalStatus
  );
  const pendingReview =
    reviewStatus === "pending" &&
    (
      !operationsStatus ||
      operationsStatus === "pending"
    );
  if (pendingReview && student.flowVersion === 2 && (student.operationsSyncStatus !== "synced" || student.studentOpsStatus !== "pending-review" || operationsStatus !== "pending" || student.checkoutLifecycleStatus !== "verified" || student.dashboardStatus !== "locked" || student.dashboardLoginEnabled === true || student.dashboardCredentialsGenerated === true || Boolean(student.enrollmentId) || Boolean(student.dashboardStudentId))) reasons.push("ENROLLMENT_SYNC_REQUIRED");
  if (!pendingReview) {
    reasons.push("APPLICATION_ALREADY_REVIEWED");
  }
  const credentialsGenerated =
    student.dashboardCredentialsGenerated === true;
  const dashboardActive =
    student.dashboardLoginEnabled === true ||
    normalizeStatus(student.dashboardStatus) === "active";
  if (credentialsGenerated || dashboardActive) {
    reasons.push("DASHBOARD_ALREADY_PROVISIONED");
  }
  const eligible =
    reasons.length === 0;
  return {
    eligible,
    canApprove:
      eligible &&
      reviewer.permissions.approveInternships,
    canReject:
      eligible &&
      reviewer.permissions.rejectInternships,
    mainAdminApproved,
    emailVerified,
    assessmentPassed: assessmentPassed && domainVerified,
    domainVerified,
    applicationDomain: cleanString(student.applicationDomain) || cleanString(student.selectionAssessmentDomain) || cleanString(student.internshipTrack),
    passingMarks: passingScore,
    validPlan,
    paymentEvidencePresent,
    dateOfBirthRecorded: age >= 13 && age <= 100,
    requiresServerPaymentValidation: true,
    reconciliationRequired,
    pendingReview,
    credentialsGenerated,
    dashboardActive,
    reasons,
    plan,
  };
}
async function enrollmentSyncEligibility(student: JsonObject, reviewer: Reviewer, eligibility = getReviewEligibility(student, reviewer), snapshot?: PageEvidence) {
  const reasons = (eligibility.reasons as string[]).filter(reason => !["APPLICATION_ALREADY_REVIEWED", "DASHBOARD_ALREADY_PROVISIONED"].includes(reason));
  const id = String(student._id ?? "");
  if (student.flowVersion === 2 && student.studentOpsApprovalStatus === "pending") {
    const missingGatewaySnapshot = !normalizeStatus(student.paymentGatewayOrderStatus) || !normalizeStatus(student.paymentGatewayPaymentStatus);
    const recoverableSnapshot = missingGatewaySnapshot && (!normalizeStatus(student.paymentGatewayOrderStatus) || normalizeStatus(student.paymentGatewayOrderStatus) === "paid") && (!normalizeStatus(student.paymentGatewayPaymentStatus) || normalizeStatus(student.paymentGatewayPaymentStatus) === "captured");
    const freshEligibility = getReviewEligibility(student, reviewer, recoverableSnapshot);
    const blockers = (freshEligibility.reasons as string[]).filter(reason => reason !== "ENROLLMENT_SYNC_REQUIRED" && reason !== "APPLICATION_ENROLLMENT_MISMATCH");
    if (!reviewer.permissions.syncEnrollment) blockers.push("INSUFFICIENT_PERMISSIONS");
    try { await validateAssessment(student, snapshot); await validateLedger(student, false, snapshot); }
    catch (error) { if (!(error instanceof RouteError)) throw error; blockers.push(error.code); }
    let required = student.operationsSyncStatus !== "synced" || recoverableSnapshot;
    try { await validateApplication(student, snapshot); await validateLedger(student, true, snapshot); }
    catch (error) { if (!(error instanceof RouteError)) throw error; required = true; }
    return { eligible: blockers.length === 0 && required, canSync: blockers.length === 0 && required, required, synchronized: !required, reasons: [...new Set(blockers)], blockers: [], requiresReason: true };
  }
  const plan = normalizePlanCode(student.internshipPlanCode || student.internshipPlan);
  const start = timestamp(student.internshipStartedAt);
  const end = timestamp(student.internshipEndsAt);
  const version = student.dashboardSessionVersion;
  if (!/^[a-f0-9]{24}$/i.test(id) || student.emailVerified !== true || student.studentOpsApprovalStatus !== "approved" || !/^[a-f0-9]{24}$/i.test(String(student.studentOpsApprovedBy ?? "")) || !historicalDate(student.studentOpsApprovedAt) || (student.operationsApprovalStatus != null && student.operationsApprovalStatus !== "approved") || student.studentOpsStatus !== "active" || student.internshipStatus !== "active" || student.dashboardStatus !== "active" || student.dashboardLoginEnabled !== true || student.dashboardCredentialsGenerated !== true || student.dashboardAccountLocked === true || student.dashboardDeactivatedAt || !/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(cleanString(student.dashboardStudentId)) || !plan || start === null || end === null || start > Date.now() || end <= Date.now() || end - start !== INTERNSHIP_PLANS[plan].durationDays * 86400000 || typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) reasons.push("ENROLLMENT_REVIEW_REQUIRED");
  if (!reviewer.permissions.syncEnrollment) reasons.push("INSUFFICIENT_PERMISSIONS");
  const Model = await getStudentOperationsModel();
  const mirrors = snapshot ? snapshot.mirrors.filter(row => String(row.mainStudentId) === String(student._id)) : await Model.find({ mainStudentId: id }).limit(2).maxTimeMS(8000).lean().exec();
  const mirror = mirrors[0];
  if (mirrors.length > 1 || (mirror && (mirror.studentId !== student.studentId || mirror.applicationId !== student.applicationId || (mirror.dashboardStudentId && mirror.dashboardStudentId !== student.dashboardStudentId) || (typeof version === "number" && typeof mirror.dashboardSessionVersion === "number" && mirror.dashboardSessionVersion > version) || mirror.dashboardAccountLocked === true || mirror.dashboardDeactivatedAt))) reasons.push("OPERATIONS_STATE_CONFLICT");
  const blockers = mirror ? getStudentOperationsDashboardAccessBlockers(mirror) : ["OPERATIONS_RECORD_MISSING"];
  const mismatch = !mirror || String(mirror.internshipId) !== String(student.internshipId) || mirror.internshipPlanCode !== plan || mirror.razorpayOrderId !== student.razorpayOrderId || mirror.razorpayPaymentId !== student.razorpayPaymentId || mirror.dashboardStudentId !== student.dashboardStudentId || mirror.dashboardSessionVersion !== version || mirror.dashboardMustChangePassword !== student.dashboardMustChangePassword || timestamp(mirror.dashboardCredentialsGeneratedAt) !== timestamp(student.dashboardCredentialsGeneratedAt) || timestamp(mirror.dashboardCredentialsExpiresAt) !== timestamp(student.dashboardCredentialsExpiresAt) || mirror.dashboardCredentialsEmailSent !== student.dashboardCredentialsEmailSent || timestamp(mirror.dashboardCredentialsEmailSentAt) !== timestamp(student.dashboardCredentialsEmailSentAt) || timestamp(mirror.internshipStartedAt) !== start || timestamp(mirror.internshipEndsAt) !== end || mirror.operationsApprovedBy !== String(student.studentOpsApprovedBy ?? "") || timestamp(mirror.operationsApprovedAt) !== timestamp(student.studentOpsApprovedAt) || cleanString(mirror.email).toLowerCase() !== cleanString(student.email).toLowerCase();
  const required = mismatch || blockers.length > 0 || student.operationsSyncStatus !== "synced" || timestamp(student.dashboardCredentialsExpiresAt) !== end;
  return { eligible: reasons.length === 0 && required, canSync: reasons.length === 0 && required, required, synchronized: !required, reasons: [...new Set(reasons)], blockers, requiresReason: true };
}
async function credentialRecoveryEligibility(student: JsonObject, reviewer: Reviewer, eligibility = getReviewEligibility(student, reviewer), snapshot?: PageEvidence): Promise<JsonObject> {
  const now = Date.now();
  const generated = timestamp(student.dashboardCredentialsGeneratedAt);
  const expires = timestamp(student.dashboardCredentialsExpiresAt);
  const reasons = (eligibility.reasons as string[]).filter(reason => !["APPLICATION_ALREADY_REVIEWED", "DASHBOARD_ALREADY_PROVISIONED"].includes(reason));
  if (student.studentOpsApprovalStatus !== "approved" || student.dashboardCredentialsGenerated !== true) return { eligible: false, canRegenerate: false, credentialReissueRequired: false, reasons: ["CREDENTIAL_RECOVERY_NOT_REQUIRED"], preservesInternId: true, requiresReason: true };
  const Model = await getStudentOperationsModel();
  const mirrors = snapshot ? snapshot.mirrors.filter(row => String(row.mainStudentId) === String(student._id)) : await Model.find({ mainStudentId: String(student._id ?? "") }).limit(2).maxTimeMS(8000).lean().exec();
  const mirror = mirrors[0];
  const approvedBy = String(student.studentOpsApprovedBy ?? "");
  const approvalDate = timestamp(student.studentOpsApprovedAt);
  if (student.studentOpsApprovalStatus !== "approved" || (student.operationsApprovalStatus != null && student.operationsApprovalStatus !== "approved") || !/^[a-f0-9]{24}$/i.test(approvedBy) || !historicalDate(student.studentOpsApprovedAt) || mirrors.length !== 1 || !mirror || !hasStudentOperationsApproval(mirror) || mirror.operationsApprovedBy !== approvedBy || timestamp(mirror.operationsApprovedAt) !== approvalDate) reasons.push("OPERATIONS_APPROVAL_REQUIRED");
  if (!mirror || mirror.studentId !== student.studentId || mirror.applicationId !== student.applicationId || mirror.dashboardStudentId !== student.dashboardStudentId || String(mirror.internshipId) !== String(student.internshipId) || mirror.razorpayPaymentId !== student.razorpayPaymentId || mirror.razorpayOrderId !== student.razorpayOrderId || mirror.dashboardSessionVersion !== student.dashboardSessionVersion || timestamp(mirror.dashboardCredentialsGeneratedAt) !== generated || timestamp(mirror.dashboardCredentialsExpiresAt) !== expires || mirror.dashboardMustChangePassword !== student.dashboardMustChangePassword || mirror.syncStatus !== "synced" || mirror.operationsStatus !== "active" || mirror.studentOpsStatus !== "active" || mirror.dashboardStatus !== student.dashboardStatus || mirror.dashboardLoginEnabled !== student.dashboardLoginEnabled || mirror.dashboardAccountLocked === true || mirror.dashboardDeactivatedAt) reasons.push("ENROLLMENT_SYNC_REQUIRED");
  if (timestamp(student.dashboardCredentialsExpiresAt) !== timestamp(student.internshipEndsAt)) reasons.push("ENROLLMENT_SYNC_REQUIRED");
  if (mirror && !canStudentOperationsRegenerateCredentials(mirror)) reasons.push("ENROLLMENT_REVIEW_REQUIRED");
  if (!/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(cleanString(student.dashboardStudentId)) || cleanString(student.dashboardStudentId).toUpperCase() === cleanString(student.applicantId).toUpperCase()) reasons.push("PERMANENT_ID_REQUIRED");
  if (student.dashboardStatus === "suspended" || student.dashboardDeactivatedAt || student.emailVerified !== true || student.dashboardAccountLocked === true || student.operationsSyncStatus !== "synced" || student.studentOpsStatus !== "active" || (!awaitingCredentialDelivery(student) && student.internshipStatus !== "active") || (timestamp(student.internshipEndsAt) ?? 0) <= now) reasons.push("ENROLLMENT_REVIEW_REQUIRED");
  if (!reviewer.permissions.generateDashboardCredentials) reasons.push("INSUFFICIENT_PERMISSIONS");
  return { eligible: reasons.length === 0, canRegenerate: reasons.length === 0, credentialReissueRequired: student.dashboardCredentialsEmailSent !== true, validityPolicy: "internship-end", validUntil: publicScalar(student.internshipEndsAt), reasons: [...new Set(reasons)], preservesInternId: true, requiresReason: true };
}
function nonNegativeInteger(
  value: unknown,
  fallback: number
): number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  )
    ? value
    : fallback;
}
// Only list reads share a page snapshot. Mutations always reload independent evidence.
async function loadPageEvidence(ids: string[]) {
  const upper = ids.map(id => id.toUpperCase());
  const rows = await StudentModel.find({ $or: [
    { _id: { $in: ids } }, { studentId: { $in: upper } }, { applicantId: { $in: upper } },
  ] }).select(PUBLIC_STUDENT_FIELDS.filter(field => field !== "id").join(" ")).maxTimeMS(8000).lean().exec();
  const students: JsonObject[] = ids.map(id => {
    const matches = rows.filter(row => String(row._id) === id || row.studentId === id.toUpperCase() || row.applicantId === id.toUpperCase());
    if (matches.length !== 1) throw new RouteError("INVALID_STUDENT_RECORD", "Student identity requires verification.", 409);
    return matches[0];
  });
  const keys = (field: string) => students.map(row => cleanString(row[field])).filter(Boolean);
  const [Operations, Attempt] = await Promise.all([getStudentOperationsModel(), getAssessmentAttemptModel()]);
  const [applications, payments, mirrors, attempts] = await Promise.all([
    Application.find({applicationId: {$in: keys("applicationId")}}).maxTimeMS(8000).lean().exec(),
    Payment.find({$or: [{orderId: {$in: keys("razorpayOrderId")}}, {paymentId: {$in: keys("razorpayPaymentId")}}]}).maxTimeMS(8000).lean().exec(),
    Operations.find({mainStudentId: {$in: ids}}).maxTimeMS(8000).lean().exec(),
    Attempt.find({studentId: {$in: ids}, _id: {$in: students.filter(row => row.flowVersion === 2)
      .map(row => String(row.selectionAttemptId)).filter(id => /^[a-f0-9]{24}$/i.test(id))}})
      .select("+answerKey").maxTimeMS(8000).exec(),
  ]);
  return {students, applications, payments, mirrors, attempts};
}
type PageEvidence = Awaited<ReturnType<typeof loadPageEvidence>>;

async function publicListData(
  value: unknown,
  query: ListQuery,
  reviewer: Reviewer
): Promise<JsonObject> {
  if (
    !isObject(value) ||
    !Array.isArray(value.students)
  ) {
    throw new RouteError(
      "INVALID_SERVICE_RESPONSE",
      "The student service returned an invalid application list.",
      500
    );
  }
  await connectDB();
  const students: JsonObject[] = [];
  const snapshot = value.students.length ? await loadPageEvidence(value.students.map((entry: unknown) => cleanString(publicStudent(entry)?.id))) : undefined;
  for (let offset = 0; offset < value.students.length; offset += 8) {
    const batch = await Promise.all(value.students.slice(offset, offset + 8).map(async (entry: unknown) => {
      const listed = publicStudent(entry);
      if (!listed) throw new RouteError("INVALID_STUDENT_RECORD", "Invalid student record.", 500);
      const raw = snapshot?.students.find(row => String(row._id) === listed.id);
      if (!raw) throw new RouteError("INVALID_STUDENT_RECORD", "Invalid student record.", 500);
      const record = publicStudent({ ...raw, id: listed.id });
      if (!record) throw new RouteError("INVALID_STUDENT_RECORD", "Invalid student record.", 500);
      const verifiedAt = timestamp(raw.paymentVerifiedAt);
      const reviewDeadlineAt = verifiedAt === null ? null : new Date(verifiedAt + 48 * 60 * 60 * 1000).toISOString();
      record.reviewDeadlineAt = reviewDeadlineAt;
      record.reviewOverdue = raw.studentOpsApprovalStatus === "pending" && verifiedAt !== null &&
        verifiedAt + 48 * 60 * 60 * 1000 < Date.now();
      const eligibility = getReviewEligibility(raw, reviewer);
      const reasons = eligibility.reasons as string[];
      if (eligibility.validPlan === true && normalizeStatus(raw.paymentStatus) === "paid") {
        try {
          await validateLedger(raw, false, snapshot);
          if (eligibility.paymentEvidencePresent !== true) reasons.push("PAYMENT_EVIDENCE_REVIEW_REQUIRED");
        } catch (error) {
          if (!(error instanceof RouteError)) throw error;
          reasons.push(error.code);
          eligibility.paymentEvidencePresent = false;
        }
        if (raw.flowVersion === 2) {
          try { await validateApplication(raw, snapshot); }
          catch (error) {
            if (!(error instanceof RouteError)) throw error;
            reasons.push(error.code);
          }
          if (raw.studentOpsApprovalStatus === "pending" && eligibility.paymentEvidencePresent === true) {
            try { await validateLedger(raw, true, snapshot); }
            catch (error) {
              if (!(error instanceof RouteError)) throw error;
              reasons.push(error.code);
              if (error.code !== "ENROLLMENT_SYNC_REQUIRED") eligibility.paymentEvidencePresent = false;
            }
          }
        }
      }
      if (eligibility.assessmentPassed === true && eligibility.validPlan === true && (eligibility.pendingReview === true || raw.studentOpsApprovalStatus === "approved")) {
        try { await validateAssessment(raw, snapshot); }
        catch (error) {
          if (!(error instanceof RouteError)) throw error;
          reasons.push(error.code);
          eligibility.assessmentPassed = false;
        }
      }
      if (!["approved", "active"].includes(normalizeStatus(raw.internshipStatus))) reasons.push("INTERNSHIP_NOT_APPROVED");
      eligibility.reasons = [...new Set(reasons)];
      eligibility.eligible = reasons.length === 0;
      eligibility.canApprove = eligibility.eligible && reviewer.permissions.approveInternships;
      eligibility.canReject = eligibility.eligible && reviewer.permissions.rejectInternships;
      return { ...record, reviewEligibility: eligibility, enrollmentSync: (raw.studentOpsApprovalStatus === "approved" || (raw.flowVersion === 2 && raw.studentOpsApprovalStatus === "pending")) ? await enrollmentSyncEligibility(raw, reviewer, eligibility, snapshot) : null, credentialRecovery: await credentialRecoveryEligibility(raw, reviewer, eligibility, snapshot) };
    }));
    students.push(...batch);
  }
  if (snapshot) {
    const dates = new Map(snapshot.applications.map(row => [row.applicationId, row.createdAt]));
    for (const student of students) student.applicationDate = dates.get(cleanString(student.applicationId));
  }
  const total = nonNegativeInteger(
    value.total,
    students.length
  );
  const page = Math.max(
    1,
    nonNegativeInteger(
      value.page,
      query.page
    )
  );
  const limit = Math.max(
    1,
    nonNegativeInteger(
      value.limit,
      query.limit
    )
  );
  const totalPages = nonNegativeInteger(
    value.totalPages,
    Math.ceil(total / limit)
  );
  return {
    students,
    total,
    page,
    limit,
    totalPages,
    reviewer,
    permissions: reviewer.permissions,
    access: {
      canViewApplications: true,
      canSyncEnrollment: reviewer.permissions.syncEnrollment,
      canRegenerateCredentials: reviewer.permissions.generateDashboardCredentials,
      canReviewVerifiedPayments: true,
      canApprove:
        reviewer.permissions.approveInternships,
      canReject:
        reviewer.permissions.rejectInternships,
      mainAdminApproved:
        reviewer.mainAdminApproved,
      readOnly: reviewer.readOnly,
      reason: !reviewer.mainAdminApproved
        ? "MAIN_ADMIN_AUTHORIZATION_REQUIRED"
        : reviewer.readOnly
          ? "REVIEW_ACTION_PERMISSION_REQUIRED"
          : null,
    },
    plans: Object.values(INTERNSHIP_PLANS),
    flowLimits: FLOW_LIMITS,
    generatedAt: new Date().toISOString(),
  };
}
const PUBLIC_REVIEW_FIELDS = [
  "studentId",
  "applicationId",
  "dashboardStudentId",
  "internId",
  "studentOpsApprovalStatus",
  "operationsApprovalStatus",
  "dashboardStatus",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsExpiresAt",
  "dashboardCredentialsRegeneratedAt",
  "dashboardCredentialsRegenerationCount",
  "dashboardCredentialsRegeneratedBy",
  "dashboardCredentialDispatch",
  "dashboardCredentialsEmailSent",
  "dashboardCredentialsEmailSentAt",
  "credentialsGenerated",
  "credentialsSent",
  "emailSent",
  "offerLetterStatus",
  "offerLetterId",
  "operationsSyncStatus",
  "internshipStartedAt",
  "internshipEndsAt",
] as const;
function publicReviewData(
  value: unknown
): JsonObject {
  if (!isObject(value)) {
    return {};
  }
  const result: JsonObject = {};
  const student = publicStudent(
    value.student ?? value
  );
  if (student) {
    result.student = student;
  }
  for (const field of PUBLIC_REVIEW_FIELDS) {
    const scalar = publicScalar(value[field]);
    if (scalar !== undefined) {
      result[field] = scalar;
    }
  }
  return result;
}
function serviceStatus(code: unknown): number {
  switch (
    cleanString(code).toUpperCase()
  ) {
    case "UNAUTHORIZED":
    case "INVALID_SESSION":
    case "SESSION_REVOKED":
      return 401;
    case "FORBIDDEN":
    case "INSUFFICIENT_PERMISSIONS":
    case "ADMIN_ACCOUNT_RESTRICTED":
    case "MAIN_ADMIN_AUTHORIZATION_REQUIRED":
    case "APPLICATIONS_PERMISSION_REQUIRED":
    case "PAYMENT_REVIEW_PERMISSION_REQUIRED":
      return 403;
    case "STUDENT_NOT_FOUND":
    case "APPLICATION_NOT_FOUND":
    case "PAYMENT_NOT_FOUND":
      return 404;
    case "DUPLICATE_RECORD":
    case "ALREADY_APPROVED":
    case "ALREADY_REJECTED":
    case "ALREADY_REVIEWED":
    case "ENROLLMENT_CHANGED":
    case "ENROLLMENT_SYNC_REQUIRED":
    case "ENROLLMENT_SYNC_BLOCKED":
    case "ENROLLMENT_SYNC_CONFLICT":
    case "CREDENTIAL_EVIDENCE_INVALID":
    case "INVALID_SESSION_VERSION":
    case "OPERATIONS_SYNC_CONFLICT":
    case "ENROLLMENT_REVIEW_REQUIRED":
    case "OPERATIONS_STATE_CONFLICT":
    case "CONCURRENT_UPDATE":
    case "INVALID_TRANSITION":
    case "INVALID_STATUS":
    case "DASHBOARD_CREDENTIALS_ALREADY_GENERATED":
    case "APPLICATION_ENROLLMENT_MISMATCH":
    case "PAYMENT_SELECTION_IDENTITY_MISMATCH":
    case "ASSESSMENT_IDENTITY_MISMATCH":
    case "ASSESSMENT_RECORD_CONFLICT":
    case "ASSESSMENT_EVIDENCE_INVALID":
    case "PAYMENT_LEDGER_EVIDENCE_INVALID":
    case "PAYMENT_CAPTURE_WINDOW_INVALID":
    case "PAYMENT_RECONCILIATION_REQUIRED":
      return 409;
    case "PAYMENT_NOT_VERIFIED":
    case "PAYMENT_AMOUNT_MISMATCH":
    case "PAYMENT_CURRENCY_MISMATCH":
    case "PAYMENT_REFUNDED":
    case "PAYMENT_EVIDENCE_INVALID":
    case "INTERNSHIP_NOT_APPROVED":
    case "INVALID_PLAN":
    case "INVALID_INTERNSHIP_PLAN":
    case "ASSESSMENT_NOT_PASSED":
    case "MAIN_ADMIN_APPROVAL_REQUIRED":
    case "APPLICATION_NOT_APPROVED":
    case "EMAIL_NOT_VERIFIED":
    case "STUDENT_NOT_ELIGIBLE":
    case "INTERNSHIP_DURATION_MISMATCH":
    case "INVALID_INTERNSHIP_DURATION":
      return 422;
    case "RATE_LIMIT_EXCEEDED":
      return 429;
    case "DATABASE_UNAVAILABLE":
    case "SERVICE_UNAVAILABLE":
      return 503;
    case "INTERNAL_SERVER_ERROR":
    case "STUDENT_OPERATIONS_SYNC_FAILED":
    case "DASHBOARD_ID_GENERATION_FAILED":
    case "DASHBOARD_CREDENTIAL_GENERATION_FAILED":
    case "DASHBOARD_CREDENTIAL_EMAIL_FAILED":
      return 500;
    default:
      return 400;
  }
}
function serviceFailure(
  requestId: string,
  code: unknown,
  message: unknown,
  fallbackCode: string,
  fallbackMessage: string
): NextResponse {
  const normalizedCode = cleanString(
    code,
    fallbackCode
  ).toUpperCase();
  const safeCode =
    /^[A-Z0-9_]{1,100}$/.test(normalizedCode)
      ? normalizedCode
      : fallbackCode;
  const status = serviceStatus(safeCode);
  return failure(
    requestId,
    status,
    safeCode,
    status >= 500
      ? fallbackMessage
      : cleanString(
          message,
          fallbackMessage
        ).slice(0, 500)
  );
}
function handleError(
  error: unknown,
  requestId: string,
  method: "GET" | "POST"
): NextResponse {
  if (error instanceof StudentOperationsServiceError) return failure(requestId, error.statusCode, error.code, error.statusCode >= 500 ? "The requested operation could not be confirmed. Refresh the application before retrying." : error.message);
  if (error instanceof StudentAdminAuthError) {
    return failure(requestId, error.statusCode, error.code, error.message);
  }
  if (error instanceof RouteError) {
    return failure(
      requestId,
      error.status,
      error.code,
      error.message
    );
  }
  const errorName =
    error instanceof Error
      ? error.name
      : "UnknownError";
  const errorCode = isObject(error)
    ? error.code
    : undefined;
  if (errorCode === 11000) {
    return failure(
      requestId,
      409,
      "DUPLICATE_RECORD",
      "A conflicting record already exists. Refresh the application before continuing."
    );
  }
  console.error(
    "[StudentAdminApplications]",
    {
      method,
      requestId,
      errorName,
      errorCode:
        typeof errorCode === "string" ||
        typeof errorCode === "number"
          ? errorCode
          : undefined,
    }
  );
  if (
    errorName === "MongoServerSelectionError" ||
    errorName === "MongoNetworkError" ||
    errorName === "MongoNetworkTimeoutError" ||
    errorName === "MongooseServerSelectionError"
  ) {
    return failure(
      requestId,
      503,
      "DATABASE_UNAVAILABLE",
      "The application database is temporarily unavailable."
    );
  }
  return failure(
    requestId,
    500,
    "INTERNAL_SERVER_ERROR",
    method === "GET"
      ? "Unable to load Student Operations applications."
      : "Unable to confirm the application review. Refresh the student record before attempting another action."
  );
}
export async function GET(
  request: NextRequest
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateOrigin(request, false);
    const administrator = await authenticate(
      request
    );
    const query = parseListQuery(request);
    const data = await publicListData(
      await listAdmissions(query),
      query,
      administrator.reviewer
    );
    const refreshed = await authenticate(request);
    if (refreshed.id !== administrator.id || JSON.stringify(refreshed.reviewer.permissions) !== JSON.stringify(administrator.reviewer.permissions)) throw new RouteError("PERMISSIONS_CHANGED", "Refresh the application list.", 409);
    return json(
      {
        success: true,
        code: "APPLICATIONS_LOADED",
        message: administrator.reviewer.readOnly
          ? "Applications loaded with read-only access."
          : "Student Operations applications loaded successfully.",
        data,
        requestId,
      },
      200,
      requestId
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "GET"
    );
  }
}
async function loadReviewStudent(identifier: string): Promise<JsonObject> {
  if (!validIdentifier(identifier)) throw new RouteError("INVALID_STUDENT_ID", "Invalid student ID.");
  const rows = await StudentModel.find({ $or: [{ studentId: identifier.toUpperCase() }, { applicantId: identifier.toUpperCase() }, ...(/^[a-f0-9]{24}$/i.test(identifier) ? [{ _id: identifier }] : [])] }).select(PUBLIC_STUDENT_FIELDS.filter(field => field !== "id").join(" ")).limit(2).maxTimeMS(8000).lean().exec();
  if (rows.length !== 1 || !isObject(rows[0])) throw new RouteError(rows.length ? "DUPLICATE_RECORD" : "STUDENT_NOT_FOUND", "Student identity requires verification.", rows.length ? 409 : 404);
  return rows[0];
}
async function validateReviewEvidence(body: ReviewBody, reviewer: Reviewer): Promise<void> {
  await connectDB();
  const student = await loadReviewStudent(body.studentId);
  const eligibility = getReviewEligibility(student, reviewer);
  if (body.action === "sync-enrollment") {
    const sync = await enrollmentSyncEligibility(student, reviewer, eligibility);
    if (sync.reasons.length) throw new RouteError("ENROLLMENT_SYNC_BLOCKED", `Synchronization blocked: ${sync.reasons.join(", ")}.`, 409);
    await validateAssessment(student);
    await validateLedger(student, student.studentOpsApprovalStatus !== "pending");
    if (student.flowVersion === 2 && student.studentOpsApprovalStatus !== "pending") await validateApplication(student);
    return;
  }
  if (body.action === "regenerate-credentials") {
    const recovery = await credentialRecoveryEligibility(student, reviewer, eligibility);
    if (recovery.eligible !== true) throw new RouteError("CREDENTIAL_RECOVERY_BLOCKED", `Recovery blocked: ${(recovery.reasons as string[]).join(", ")}.`, 409);
    await validateAssessment(student);
    await validateLedger(student);
    if (student.flowVersion === 2) await validateApplication(student);
    return;
  }
  if (eligibility.eligible !== true || !["approved", "active"].includes(normalizeStatus(student.internshipStatus))) {
    throw new RouteError("STUDENT_NOT_ELIGIBLE", `Review blocked: ${(eligibility.reasons as string[]).join(", ") || "INTERNSHIP_NOT_APPROVED"}.`, 422);
  }
  await validateAssessment(student);
  await validateLedger(student);
  if (student.flowVersion === 2) await validateApplication(student);
}
function normalizedDomain(value: unknown): string {
  return cleanString(value).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
}
async function validateAssessment(student: JsonObject, snapshot?: PageEvidence): Promise<void> {
  const declared = timestamp(student.resultDeclaredAt);
  const started = timestamp(student.internshipSelectionWindowStartedAt);
  const deadline = timestamp(student.internshipSelectionDeadlineAt);
  const selected = timestamp(student.internshipSelectionAt);
  const issued = timestamp(student.credentialsGeneratedAt);
  const expires = timestamp(student.credentialsExpiresAt);
  const validWindow = declared !== null && deadline !== null && (
    student.flowVersion === 2
      ? issued !== null && expires !== null && expires === issued + FLOW_LIMITS.ASSESSMENT_CREDENTIALS_DAYS * 86400000 && declared >= issued && deadline <= declared + FLOW_LIMITS.PLAN_SELECTION_HOURS * 3600000 && Math.min(deadline, expires) > declared
      : deadline === declared + FLOW_LIMITS.PLAN_SELECTION_HOURS * 3600000
  );
  if (declared === null || declared > Date.now() || started !== declared || !validWindow || deadline === null || selected === null || selected < declared || selected >= deadline || (student.flowVersion === 2 && (expires === null || selected >= expires))) {
    throw new RouteError("ASSESSMENT_RECORD_CONFLICT", "Official assessment selection dates require reconciliation.", 409);
  }
  const Attempt = await getAssessmentAttemptModel();
  const attempt = snapshot && student.flowVersion === 2
    ? snapshot.attempts.find(row => String(row.studentId) === String(student._id) && String(row._id) === String(student.selectionAttemptId))
    : await Attempt.findOne({ studentId: String(student._id ?? ""), ...(student.flowVersion === 2 ? { _id: String(student.selectionAttemptId ?? "") } : {}) }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
  if (!attempt || !hasOfficialAssessmentEvidence(attempt) || attempt.status !== "passed" || attempt.passed !== true || attempt.totalScore !== student.assessmentScore || attempt.passingMarks !== (student.assessmentPassingScore ?? 36) || timestamp(attempt.resultDeclaredAt) !== declared || !normalizedDomain(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain) || normalizedDomain(attempt.domain) !== normalizedDomain(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain)) {
    throw new RouteError("ASSESSMENT_EVIDENCE_INVALID", "Official assessment evidence does not match the enrollment.", 409);
  }
  if (student.flowVersion === 2 && (timestamp(attempt.resultSynchronizedAt) !== declared || attempt.flowVersion !== 2 || attempt.assessmentKind !== "selection" || attempt.applicationId !== student.applicationId || attempt.applicantId !== student.applicantId || String(attempt.assessmentRef) !== String(student.selectionAssessmentId) || attempt.domainKey !== normalizeAssessmentDomain(cleanString(student.applicationDomain) || cleanString(student.selectionAssessmentDomain)) || normalizeAssessmentDomain(cleanString(student.selectionAssessmentDomain)) !== attempt.domainKey || normalizeAssessmentDomain(cleanString(student.internshipTrack)) !== attempt.domainKey)) {
    throw new RouteError("ASSESSMENT_IDENTITY_MISMATCH", "The official selection assessment does not belong to this applicant and domain.", 409);
  }
}
async function validateApplication(student: JsonObject, snapshot?: PageEvidence): Promise<void> {
  const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain) || cleanString(student.selectionAssessmentDomain));
  const rows = snapshot ? snapshot.applications.filter(row => row.applicationId === cleanString(student.applicationId)) : await Application.find({ applicationId: cleanString(student.applicationId) }).limit(2).maxTimeMS(8000).lean().exec();
  const application = rows[0];
  if (rows.length !== 1 || !application || application.flowVersion !== 2 || application.status !== "approved" || application.emailVerified !== true || application.applicantId !== student.applicantId || application.studentId !== student.studentId || String(application.approvedBy ?? "") !== String(student.adminApprovedBy ?? "") || !historicalDate(application.approvedAt) || timestamp(application.approvedAt) !== timestamp(student.adminApprovedAt) || timestamp(application.selectionCompletedAt) !== timestamp(student.resultDeclaredAt) || timestamp(application.paymentPaidAt) !== timestamp(student.paymentCompletedAt) || cleanString(application.email).toLowerCase() !== cleanString(student.email).toLowerCase() || !domain || normalizeAssessmentDomain(application.internshipDomain || application.internshipTrack || "") !== domain || normalizeAssessmentDomain(application.selectionAssessmentDomain || "") !== domain || String(application.selectionAttemptId) !== String(student.selectionAttemptId) || String(application.selectionAssessmentId) !== String(student.selectionAssessmentId) || application.selectionAssessmentMarks !== student.assessmentScore || application.selectionPassingMarks !== student.assessmentPassingScore || application.assessmentStatus !== "passed" || application.paymentStatus !== "paid" || application.paymentId !== student.razorpayPaymentId || String(application.internshipId) !== String(student.internshipId) || application.planCode !== normalizePlanCode(student.internshipPlanCode || student.internshipPlan) || application.enrollmentReviewStatus !== student.studentOpsApprovalStatus) {
    throw new RouteError("APPLICATION_ENROLLMENT_MISMATCH", "The approved application and enrollment require reconciliation.", 409);
  }
}

async function validateLedger(student: JsonObject, requireMirror = true, snapshot?: PageEvidence): Promise<void> {
  const planCode = normalizePlanCode(student.internshipPlanCode || student.internshipPlan);
  if (student.internshipPlanCode && student.internshipPlan && normalizePlanCode(student.internshipPlanCode) !== normalizePlanCode(student.internshipPlan)) throw new RouteError("INVALID_INTERNSHIP_PLAN", "Conflicting internship plan evidence.", 422);
  if (!planCode) {
    throw new RouteError("INVALID_INTERNSHIP_PLAN", "Invalid internship plan.", 422);
  }
  const plan = INTERNSHIP_PLANS[planCode];
  const records = snapshot ? snapshot.payments.filter(row => row.orderId === cleanString(student.razorpayOrderId) ||
    row.paymentId === cleanString(student.razorpayPaymentId)) : await Payment.find({
    $or: [
      { orderId: cleanString(student.razorpayOrderId) },
      { paymentId: cleanString(student.razorpayPaymentId) },
    ],
  }).limit(2).maxTimeMS(8000).lean().exec();
  const payment = records[0];
  if (records.length !== 1 || !isObject(payment)) {
    throw new RouteError("PAYMENT_RECONCILIATION_REQUIRED", "Payment ledger requires reconciliation.", 409);
  }
  if (student.flowVersion === 2) {
    const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain) || cleanString(student.selectionAssessmentDomain));
    if (!hasPaymentSelectionIdentity(payment as unknown as Parameters<typeof hasPaymentSelectionIdentity>[0]) || payment.applicantId !== student.applicantId || normalizeAssessmentDomain(cleanString(payment.internship)) !== domain || String(payment.selectionAssessmentId) !== String(student.selectionAssessmentId) || String(payment.selectionAttemptId) !== String(student.selectionAttemptId) || normalizeAssessmentDomain(cleanString(payment.applicationDomain)) !== domain || normalizeAssessmentDomain(cleanString(payment.selectionAssessmentDomain)) !== domain || payment.selectionScore !== student.assessmentScore || payment.selectionPassingMarks !== student.assessmentPassingScore || timestamp(payment.selectionResultDeclaredAt) !== timestamp(student.resultDeclaredAt)) throw new RouteError("PAYMENT_SELECTION_IDENTITY_MISMATCH", "Payment selection identity requires reconciliation.", 409);

  } else if (payment.flowVersion === 2) throw new RouteError("PAYMENT_SELECTION_IDENTITY_MISMATCH", "Payment flow identity requires reconciliation.", 409);
  const attempts = Array.isArray(payment.paymentAttempts) ? payment.paymentAttempts.filter(isObject) : [];
  const captures = attempts.filter(attempt => attempt.status === "captured");
  const capture = captures[0];
  const capturedAt = timestamp(capture?.capturedAt);
  const selectedAt = timestamp(student.internshipSelectionAt);
  const deadline = timestamp(student.internshipSelectionDeadlineAt);
  const applicantExpiry = timestamp(student.credentialsExpiresAt);
  const captureDeadline = student.flowVersion === 2 && applicantExpiry !== null && deadline !== null ? Math.min(deadline, applicantExpiry) : deadline;
  const source = normalizeStatus(payment.verificationSource);
  const sourceValid = source === "razorpay-checkout" || source === "razorpay-webhook" || (
    source === "admin-reconciliation" && payment.adminReviewStatus === "approved" &&
    Boolean(cleanString(payment.adminReviewedBy)) && historicalDate(payment.adminReviewedAt) && Boolean(cleanString(payment.adminReviewReason))
  );
  if (!hasVerifiedPaymentEvidence(payment as unknown as Parameters<typeof hasVerifiedPaymentEvidence>[0])) {
    throw new RouteError("PAYMENT_LEDGER_EVIDENCE_INVALID", "Payment ledger evidence requires reconciliation.", 409);
  }
  if (capturedAt === null || selectedAt === null || deadline === null || capturedAt < selectedAt || capturedAt !== timestamp(student.paymentCompletedAt) || (source !== "admin-reconciliation" && (captureDeadline === null || capturedAt >= captureDeadline))) {
    throw new RouteError("PAYMENT_CAPTURE_WINDOW_INVALID", "Payment capture chronology requires reconciliation.", 409);
  }
  if (
    payment.status !== "success" || payment.archivedAt || payment.reconciliationRequired === true ||
    ![cleanString(student.studentId), String(student._id ?? "")].filter(Boolean).includes(String(payment.studentId ?? "")) || !cleanString(student.applicationId) || payment.applicationId !== student.applicationId ||
    payment.orderId !== student.razorpayOrderId || payment.paymentId !== student.razorpayPaymentId ||
    String(payment.internshipId) !== String(student.internshipId) || !/^[a-f0-9]{24}$/.test(String(student.internshipId ?? "")) ||
    cleanString(payment.email).toLowerCase() !== cleanString(student.email).toLowerCase() ||
    normalizedDomain(payment.internship) !== normalizedDomain(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain) ||
    payment.planCode !== planCode || payment.planDurationDays !== plan.durationDays ||
    payment.amount !== plan.amount || payment.currency !== plan.currency ||
    !historicalDate(payment.verifiedAt) || !sourceValid || source !== normalizeStatus(student.paymentVerificationSource) ||
    payment.gatewayOrderStatus !== "paid" || payment.gatewayPaymentStatus !== "captured" ||
    positiveAmount(payment.totalRefundedAmount) || positiveAmount(payment.totalRefundedAmountInPaise) || payment.refundedAt || payment.refundId ||
    captures.length !== 1 || !capture || capture.paymentId !== payment.paymentId ||
    capture.amount !== plan.amount || capture.amountInPaise !== plan.amountInPaise || capture.currency !== plan.currency || !historicalDate(capture.capturedAt)
  ) {
    throw new RouteError("PAYMENT_EVIDENCE_INVALID", "Verified payment ledger does not match the student application.", 422);
  }
    if (student.flowVersion === 2 && requireMirror && student.studentOpsApprovalStatus === "pending") {
      const domain = normalizeAssessmentDomain(cleanString(student.applicationDomain) || cleanString(student.selectionAssessmentDomain));
      const Model = await getStudentOperationsModel();
      const mirrors = snapshot ? snapshot.mirrors.filter(row => String(row.mainStudentId) === String(student._id)) : await Model.find({ mainStudentId: String(student._id) }).limit(2).maxTimeMS(8000).lean().exec();
      const mirror = mirrors[0];
      if (mirrors.length !== 1 || !mirror || !canStudentOperationsApprove(mirror) || mirror.flowVersion !== 2 || mirror.applicantId !== student.applicantId || mirror.applicationId !== student.applicationId || mirror.studentId !== student.studentId || String(mirror.paymentRecordId) !== String(payment._id) || mirror.razorpayOrderId !== payment.orderId || mirror.razorpayPaymentId !== payment.paymentId || String(mirror.selectionAttemptId) !== String(student.selectionAttemptId) || String(mirror.selectionAssessmentId) !== String(student.selectionAssessmentId) || normalizeAssessmentDomain(cleanString(mirror.applicationDomain)) !== domain || String(mirror.internshipId) !== String(student.internshipId) || mirror.internshipPlanCode !== planCode || mirror.assessmentScore !== student.assessmentScore || mirror.assessmentPassingScore !== student.assessmentPassingScore || cleanString(mirror.email).toLowerCase() !== cleanString(student.email).toLowerCase()) throw new RouteError("ENROLLMENT_SYNC_REQUIRED", "The verified enrollment has not synchronized to Student Operations.", 409);
    }
}
export async function POST(
  request: NextRequest
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateOrigin(request, true);
    validateContentHeaders(request);
    if (request.nextUrl.search) throw new RouteError("UNSUPPORTED_QUERY_PARAMETERS", "Review actions do not accept query parameters.");
    const administrator = await authenticate(
      request
    );
    const input = await readActionBody(request);
    requireReviewPermission(administrator, input.action);
    await connectDB();
    const resolvedStudent = await loadReviewStudent(input.studentId);
    const canonicalId = String(resolvedStudent._id ?? "");
    if (!/^[a-f0-9]{24}$/i.test(canonicalId)) throw new RouteError("INVALID_STUDENT_ID", "Student identity requires verification.", 409);
    const body: ReviewBody = { ...input, studentId: canonicalId };
    requireReviewPermission(
      administrator,
      body.action
    );
    await validateReviewEvidence(body, administrator.reviewer);
    const currentAdministrator = await authenticate(
      request
    );
    if (
      currentAdministrator.id !== administrator.id || currentAdministrator.reviewer.adminId !==
      administrator.reviewer.adminId
    ) {
      throw new RouteError(
        "ADMIN_IDENTITY_CHANGED",
        "The administrator identity changed. Please sign in again.",
        401
      );
    }
    requireReviewPermission(
      currentAdministrator,
      body.action
    );
    await validateReviewEvidence(body, currentAdministrator.reviewer);
    if (body.action === "sync-enrollment") {
      const before = await loadReviewStudent(body.studentId);
      const targetId = String(before._id);
      const eligibility = await enrollmentSyncEligibility(before, currentAdministrator.reviewer);
      if (eligibility.reasons.length) throw new RouteError("ENROLLMENT_SYNC_BLOCKED", "Enrollment requires administrator review.", 409);
      if (eligibility.required) {
        const result = before.flowVersion === 2 && before.studentOpsApprovalStatus === "pending" ? await synchronizeStudentEnrollment(currentAdministrator.operationsActor, targetId) : await reconcileStudentEnrollment({ studentId: targetId, actor: { id: currentAdministrator.id, role: currentAdministrator.role } });
        if (!result.success) return serviceFailure(requestId, result.code, result.message, "ENROLLMENT_SYNC_FAILED", "Enrollment synchronization could not be confirmed.");
      }
      const after = await loadReviewStudent(targetId);
      const sync = await enrollmentSyncEligibility(after, currentAdministrator.reviewer);
      const confirmed = sync.synchronized && sync.reasons.length === 0 && after.studentOpsApprovalStatus === before.studentOpsApprovalStatus && after.dashboardStudentId === before.dashboardStudentId && after.dashboardSessionVersion === before.dashboardSessionVersion && timestamp(after.internshipStartedAt) === timestamp(before.internshipStartedAt) && timestamp(after.internshipEndsAt) === timestamp(before.internshipEndsAt);
      console.info("[StudentAdminApplications] Enrollment synchronization", { requestId, administratorId: currentAdministrator.id, studentId: targetId, confirmed });
      return json({ success: true, code: confirmed ? "ENROLLMENT_SYNCED" : "ENROLLMENT_SYNC_PENDING", message: confirmed ? (after.studentOpsApprovalStatus === "pending" ? "Verified enrollment synchronized and ready for review." : "Verified enrollment synchronized. Existing credentials and internship dates are unchanged.") : "Synchronization requires further verification.", data: { student: publicStudent({ ...after, id: targetId }), enrollmentSync: sync, credentialRecovery: await credentialRecoveryEligibility(after, currentAdministrator.reviewer) }, requestId }, confirmed ? 200 : 202, requestId);
    }
    if (body.action === "regenerate-credentials") {
      const before = await loadReviewStudent(body.studentId);
      const result = await generateStudentDashboardCredentials(currentAdministrator.operationsActor, String(before._id), body.reason);
      if (!result.success) return serviceFailure(requestId, result.code, result.message, "CREDENTIAL_RECOVERY_FAILED", "Credential recovery could not be confirmed. Refresh the application before retrying.");
      const after = await loadReviewStudent(String(before._id));
      const confirmed = after.dashboardStudentId === before.dashboardStudentId && cleanString(after.dashboardStudentId).toUpperCase() !== cleanString(after.applicantId).toUpperCase() && after.dashboardCredentialsEmailSent === true && after.dashboardLoginEnabled === true && after.operationsSyncStatus === "synced" && historicalDate(after.dashboardCredentialsGeneratedAt) && timestamp(after.dashboardCredentialsGeneratedAt) !== timestamp(before.dashboardCredentialsGeneratedAt) && typeof before.dashboardSessionVersion === "number" && after.dashboardSessionVersion === before.dashboardSessionVersion + 1 && after.dashboardCredentialsRegenerationCount === ((before.dashboardCredentialsRegenerationCount ?? 0) as number) + 1 && timestamp(after.internshipStartedAt) === timestamp(before.internshipStartedAt) && timestamp(after.internshipEndsAt) === timestamp(before.internshipEndsAt) && timestamp(after.dashboardCredentialsExpiresAt) === timestamp(after.internshipEndsAt) && after.dashboardMustChangePassword === true;
      console.info("[StudentAdminApplications] Credential recovery", { requestId, administratorId: currentAdministrator.id, studentId: String(before._id), confirmed });
      return json({ success: true, code: confirmed ? "CREDENTIALS_REGENERATED" : "CREDENTIAL_RECOVERY_PENDING", message: confirmed ? "New dashboard credentials were sent to the registered email. The permanent Intern ID and internship dates are unchanged." : "Credential recovery requires verification. Refresh the application before retrying.", data: { student: publicStudent({ ...after, id: String(after._id) }), credentialRecovery: await credentialRecoveryEligibility(after, currentAdministrator.reviewer), credentialsSent: confirmed }, requestId }, confirmed ? 200 : 202, requestId);
    }
    const target = await loadReviewStudent(body.studentId);
    const targetId = String(target._id);
    const result = body.action === "approve"
      ? await approveStudentInternship(currentAdministrator.operationsActor, targetId)
      : await rejectStudentInternship(currentAdministrator.operationsActor, targetId, body.reason);
    if (!result.success) {
      return serviceFailure(
        requestId,
        result.code,
        result.message,
        "APPLICATION_REVIEW_FAILED",
        "The application review could not be confirmed. Refresh the student record before retrying."
      );
    }
    const data = publicReviewData(
      result.data
    );
    const persisted = await loadReviewStudent(targetId);
    if (persisted.studentOpsApprovalStatus !== (body.action === "approve" ? "approved" : "rejected")) throw new RouteError("ENROLLMENT_CHANGED", "The review state could not be confirmed. Refresh before retrying.", 409);
    let reviewSynchronized = true;
    if (persisted.flowVersion === 2) {
      try { await validateApplication(persisted); }
      catch (error) { if (!(error instanceof RouteError)) throw error; reviewSynchronized = false; }
    }
    const student = publicStudent({ ...persisted, id: targetId }) ?? {};
    data.student = student;
    const approval =
      body.action === "approve";
    const credentialEmailConfirmed = student.dashboardCredentialsEmailSent === true;
    const credentialsGenerated = student.dashboardCredentialsGenerated === true;
    const dashboardStudentId = cleanString(student.dashboardStudentId);
    const internId = cleanString(student.internId);
    const permanentIdAvailable =
      /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(dashboardStudentId) &&
      dashboardStudentId.toUpperCase() !== cleanString(student.applicantId).toUpperCase() &&
      (student.flowVersion !== 2 || (Boolean(cleanString(student.applicantId)) && dashboardStudentId.toUpperCase() !== cleanString(student.studentId).toUpperCase())) &&
      (!internId || internId === dashboardStudentId);
    data.dashboardStudentId = permanentIdAvailable ? dashboardStudentId : null;
    data.internId = permanentIdAvailable ? dashboardStudentId : null;
    const emailFailed =
      result.code ===
        "DASHBOARD_CREDENTIAL_EMAIL_FAILED" ||
      data.credentialsSent === false ||
      data.dashboardCredentialsEmailSent === false ||
      student.dashboardCredentialsEmailSent === false;
    const dashboardActivated = student.dashboardLoginEnabled === true && student.dashboardStatus === "active" && student.operationsSyncStatus === "synced" && timestamp(student.dashboardCredentialsExpiresAt) !== null && timestamp(student.dashboardCredentialsExpiresAt) === timestamp(student.internshipEndsAt) && (timestamp(student.internshipEndsAt) ?? 0) > Date.now();
    const provisioningPending =
      approval &&
      (
        !dashboardActivated ||
        !credentialsGenerated ||
        !permanentIdAvailable ||
        !credentialEmailConfirmed ||
        emailFailed
      );
    const responseCode = !reviewSynchronized ? "APPLICATION_REVIEW_SYNC_PENDING" : provisioningPending
      ? emailFailed
        ? "DASHBOARD_CREDENTIAL_EMAIL_FAILED"
        : "APPLICATION_APPROVED_PROVISIONING_PENDING"
      : cleanString(
          result.code,
          approval
            ? "APPLICATION_APPROVED"
            : "APPLICATION_REJECTED"
        );
    const message = !reviewSynchronized ? "Review saved, but authoritative application synchronization requires verification. Do not repeat the review." : provisioningPending
      ? "The review was saved, but dashboard credential provisioning or email delivery is not fully confirmed. Refresh the student record before continuing."
      : cleanString(
          result.message,
          approval
            ? "Student Operations approval completed successfully."
            : "Student Operations rejection completed successfully."
        );
    return json(
      {
        success: true,
        code: responseCode,
        message,
        data: {
          ...data,
          reviewSynchronized,
          ...(approval
            ? {
                provisioning: {
                  credentialsGenerated,
                dashboardActivated,
                  permanentIdAvailable,
                  credentialEmailConfirmed,
                  requiresAttention:
                    provisioningPending,
                  dashboardStudentId:
                    permanentIdAvailable ? dashboardStudentId : null,
                  internId:
                    permanentIdAvailable ? dashboardStudentId : null,
                },
              }
            : {}),
        },
        reviewer: currentAdministrator.reviewer,
        ...(
          provisioningPending
            ? {
                credentialsSent:
                  credentialEmailConfirmed &&
                  !emailFailed,
                warning:
                  "Do not repeat approval to regenerate credentials. Check the saved student record and credential delivery status.",
              }
            : {}
        ),
        requestId,
      },
      provisioningPending || !reviewSynchronized ? 202 : 200,
      requestId
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "POST"
    );
  }
}
export async function OPTIONS(): Promise<NextResponse> {
  const requestId = randomUUID();
  return secureResponse(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: "GET, POST, OPTIONS",
      },
    }),
    requestId
  );
}
