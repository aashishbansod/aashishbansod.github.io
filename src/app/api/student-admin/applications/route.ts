import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireStudentAdminAuth, StudentAdminAuthError } from "@/lib/student-admin-auth";
import connectDB from "@/lib/db";
import StudentModel, { STUDENT_INTERNSHIP_PLANS } from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { getAssessmentAttemptModel, hasOfficialAssessmentEvidence } from "@/models/AssessmentAttempt";
import {
  approveStudentOperations,
  listStudents,
  type StudentActor,
} from "@/services/student.service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const LIMITS = Object.freeze({
  DEFAULT_PAGE_SIZE: 25,
  MAX_PAGE_SIZE: 100,
  MAX_PAGE: 10000,
  MAX_SEARCH_LENGTH: 120,
  MAX_BODY_BYTES: 12000,
  MAX_IDENTIFIER_LENGTH: 150,
  MIN_REASON_LENGTH: 10,
  MAX_REASON_LENGTH: 1000,
});
const FLOW_LIMITS = Object.freeze({
  PLAN_SELECTION_HOURS: 72,
  CHECKOUT_MINUTES: 10,
  INITIAL_CREDENTIALS_DAYS: 3,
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
type ReviewAction = "approve" | "reject";
type ApprovalStatus = "pending" | "approved" | "rejected";
type Permission =
  | "applications"
  | "reviewVerifiedPayments"
  | "approveInternships"
  | "rejectInternships";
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
};
type ReviewBody =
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
    reviewVerifiedPayments: effective.reviewVerifiedPayments,
    approveInternships: effective.approveInternships && effective.generateDashboardCredentials && effective.activateStudentDashboard,
    rejectInternships: effective.rejectInternships,
  };
  return { id: administrator.id, role: "Student Operations Admin", reviewer: {
    adminId: administrator.adminId, fullName: administrator.fullName, role: "Student Operations Admin",
    mainAdminApprovalStatus: administrator.mainAdminApprovalStatus, mainAdminApproved: administrator.mainAdminApproved,
    readOnly: !permissions.approveInternships && !permissions.rejectInternships, permissions,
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
      : "rejectInternships";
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
  return {
    page,
    limit,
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
    action !== "reject"
  ) {
    throw new RouteError(
      "INVALID_ACTION",
      "Only approve and reject actions are supported."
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
      "A rejection reason is required."
    );
  }
  if (
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
      parsed.reason
    )
  ) {
    throw new RouteError(
      "INVALID_REASON",
      "The rejection reason contains invalid characters."
    );
  }
  const reason = parsed.reason
    .normalize("NFKC")
    .trim();
  if (
    reason.length < LIMITS.MIN_REASON_LENGTH ||
    reason.length > LIMITS.MAX_REASON_LENGTH
  ) {
    throw new RouteError(
      "INVALID_REASON_LENGTH",
      `The rejection reason must contain between ${LIMITS.MIN_REASON_LENGTH} and ${LIMITS.MAX_REASON_LENGTH} characters.`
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
  "isActive",
  "accountLocked",
  "lockedUntil",
  "paymentRefundedAt",
  "internshipDomain",
  "selectedInternshipDomain",
  "studentId",
  "applicationId",
  "dashboardStudentId",
  "internId",
  "internshipId",
  "fullName",
  "email",
  "phone",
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
  "operationsSyncStatus",
  "dashboardStatus",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsExpiresAt",
  "dashboardCredentialsEmailSent",
  "dashboardCredentialsEmailSentAt",
  "dashboardActivatedAt",
  "dashboardExpiresAt",
  "dashboardAccountLocked",
  "dashboardMustChangePassword",
  "credentialEmailStatus",
  "credentialsIssuedAt",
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
    const scalar = publicScalar(value[field]);
    if (scalar !== undefined) {
      record[field] = scalar;
    }
  }
  const id = cleanString(
    record.id || record.studentId
  );
  if (!validIdentifier(id)) {
    return null;
  }
  record.id = id;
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
    value > 0
  );
}
function getReviewEligibility(
  student: JsonObject,
  reviewer: Reviewer
): JsonObject {
  const reasons: string[] = [];
  if (student.isActive !== true || student.accountLocked === true || (timestamp(student.lockedUntil) ?? 0) > Date.now()) reasons.push("STUDENT_ACCOUNT_RESTRICTED");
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
    student.emailVerified === true ||
    student.isEmailVerified === true;
  if (!emailVerified) {
    reasons.push("EMAIL_NOT_VERIFIED");
  }
  const score = student.assessmentScore;
  const passingScore =
    typeof student.assessmentPassingScore === "number"
      ? student.assessmentPassingScore
      : 36;
  const assessmentPassed =
    ["passed", "evaluated"].includes(normalizeStatus(student.assessmentStatus)) &&
    normalizeStatus(
      student.resultStatus
    ) === "passed" &&
    typeof score === "number" &&
    Number.isFinite(score) &&
    score >= 0 &&
    score <= 90 &&
    Number.isFinite(passingScore) &&
    passingScore === 36 &&
    Number.isSafeInteger(score) &&
    score >= passingScore;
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
    Boolean(student.paymentRefundedAt) ||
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
      !gatewayOrderStatus ||
      gatewayOrderStatus === "paid"
    ) &&
    (
      !gatewayPaymentStatus ||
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
  const operationsStatus = normalizeStatus(
    student.operationsApprovalStatus
  );
  const pendingReview =
    reviewStatus === "pending" &&
    (
      !operationsStatus ||
      operationsStatus === "pending"
    );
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
    assessmentPassed,
    validPlan,
    paymentEvidencePresent,
    requiresServerPaymentValidation: true,
    reconciliationRequired,
    pendingReview,
    credentialsGenerated,
    dashboardActive,
    reasons,
    plan,
  };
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
  for (let offset = 0; offset < value.students.length; offset += 8) {
    const batch = await Promise.all(value.students.slice(offset, offset + 8).map(async (entry: unknown) => {
      const listed = publicStudent(entry);
      if (!listed) throw new RouteError("INVALID_STUDENT_RECORD", "Invalid student record.", 500);
      const raw = await loadReviewStudent(cleanString(listed.id));
      const record = publicStudent({ ...raw, id: listed.id });
      if (!record) throw new RouteError("INVALID_STUDENT_RECORD", "Invalid student record.", 500);
      const eligibility = getReviewEligibility(raw, reviewer);
      const reasons = eligibility.reasons as string[];
      if (eligibility.paymentEvidencePresent === true && eligibility.validPlan === true) {
        try { await validateLedger(raw); }
        catch (error) {
          if (!(error instanceof RouteError)) throw error;
          reasons.push(error.code);
          eligibility.paymentEvidencePresent = false;
        }
      }
      if (eligibility.assessmentPassed === true && eligibility.validPlan === true && eligibility.pendingReview === true) {
        try { await validateAssessment(raw); }
        catch (error) {
          if (!(error instanceof RouteError)) throw error;
          reasons.push(error.code);
          eligibility.assessmentPassed = false;
        }
      }
      if (!["approved", "active"].includes(normalizeStatus(raw.internshipStatus))) reasons.push("INTERNSHIP_NOT_APPROVED");
      eligibility.eligible = reasons.length === 0;
      eligibility.canApprove = eligibility.eligible && reviewer.permissions.approveInternships;
      eligibility.canReject = eligibility.eligible && reviewer.permissions.rejectInternships;
      return { ...record, reviewEligibility: eligibility };
    }));
    students.push(...batch);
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
    case "CONCURRENT_UPDATE":
    case "INVALID_TRANSITION":
    case "INVALID_STATUS":
    case "DASHBOARD_CREDENTIALS_ALREADY_GENERATED":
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
    const result = await listStudents({
      page: query.page,
      limit: query.limit,
      paymentStatus: query.paymentStatus,
      ...(
        query.studentOpsApprovalStatus
          ? {
              studentOpsApprovalStatus:
                query.studentOpsApprovalStatus,
            }
          : {}
      ),
      ...(
        query.search
          ? { search: query.search }
          : {}
      ),
    });
    if (!result.success) {
      return serviceFailure(
        requestId,
        result.code,
        result.message,
        "APPLICATIONS_LOAD_FAILED",
        "Unable to load student applications."
      );
    }
    const data = await publicListData(
      result.data,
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
  const rows = await StudentModel.find({ $or: [{ studentId: identifier.toUpperCase() }, ...(/^[a-f0-9]{24}$/i.test(identifier) ? [{ _id: identifier }] : [])] }).select(PUBLIC_STUDENT_FIELDS.filter(field => field !== "id").join(" ")).limit(2).maxTimeMS(8000).lean().exec();
  if (rows.length !== 1 || !isObject(rows[0])) throw new RouteError(rows.length ? "DUPLICATE_RECORD" : "STUDENT_NOT_FOUND", "Student identity requires verification.", rows.length ? 409 : 404);
  return rows[0];
}
async function validateReviewEvidence(body: ReviewBody, reviewer: Reviewer): Promise<void> {
  await connectDB();
  const student = await loadReviewStudent(body.studentId);
  const eligibility = getReviewEligibility(student, reviewer);
  if (eligibility.eligible !== true || !["approved", "active"].includes(normalizeStatus(student.internshipStatus))) {
    throw new RouteError("STUDENT_NOT_ELIGIBLE", `Review blocked: ${(eligibility.reasons as string[]).join(", ") || "INTERNSHIP_NOT_APPROVED"}.`, 422);
  }
  await validateAssessment(student);
  await validateLedger(student);
}
function normalizedDomain(value: unknown): string {
  return cleanString(value).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
}
async function validateAssessment(student: JsonObject): Promise<void> {
  const declared = timestamp(student.resultDeclaredAt);
  const started = timestamp(student.internshipSelectionWindowStartedAt);
  const deadline = timestamp(student.internshipSelectionDeadlineAt);
  const selected = timestamp(student.internshipSelectionAt);
  if (declared === null || declared > Date.now() || started !== declared || deadline !== declared + FLOW_LIMITS.PLAN_SELECTION_HOURS * 3600000 || selected === null || selected < declared || selected >= deadline) {
    throw new RouteError("ASSESSMENT_RECORD_CONFLICT", "Official assessment selection dates require reconciliation.", 409);
  }
  const Attempt = await getAssessmentAttemptModel();
  const attempt = await Attempt.findOne({ studentId: String(student._id ?? "") }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
  if (!attempt || !hasOfficialAssessmentEvidence(attempt) || attempt.status !== "passed" || attempt.passed !== true || attempt.totalScore !== student.assessmentScore || timestamp(attempt.resultDeclaredAt) !== declared || !normalizedDomain(student.internshipTrack) || normalizedDomain(attempt.domain) !== normalizedDomain(student.internshipTrack)) {
    throw new RouteError("ASSESSMENT_EVIDENCE_INVALID", "Official assessment evidence does not match the enrollment.", 409);
  }
}
async function validateLedger(student: JsonObject): Promise<void> {
  const planCode = normalizePlanCode(student.internshipPlanCode || student.internshipPlan);
  if (student.internshipPlanCode && student.internshipPlan && normalizePlanCode(student.internshipPlanCode) !== normalizePlanCode(student.internshipPlan)) throw new RouteError("INVALID_INTERNSHIP_PLAN", "Conflicting internship plan evidence.", 422);
  if (!planCode) {
    throw new RouteError("INVALID_INTERNSHIP_PLAN", "Invalid internship plan.", 422);
  }
  const plan = INTERNSHIP_PLANS[planCode];
  const records = await Payment.find({
    $or: [
      { orderId: cleanString(student.razorpayOrderId) },
      { paymentId: cleanString(student.razorpayPaymentId) },
    ],
  }).limit(2).maxTimeMS(8000).lean().exec();
  const payment = records[0];
  if (records.length !== 1 || !isObject(payment)) {
    throw new RouteError("PAYMENT_RECONCILIATION_REQUIRED", "Payment ledger requires reconciliation.", 409);
  }
  const attempts = Array.isArray(payment.paymentAttempts) ? payment.paymentAttempts.filter(isObject) : [];
  const captures = attempts.filter(attempt => attempt.status === "captured");
  const capture = captures[0];
  const capturedAt = timestamp(capture?.capturedAt);
  const selectedAt = timestamp(student.internshipSelectionAt);
  const deadline = timestamp(student.internshipSelectionDeadlineAt);
  const source = normalizeStatus(payment.verificationSource);
  const sourceValid = source === "razorpay-checkout" || source === "razorpay-webhook" || (
    source === "admin-reconciliation" && payment.adminReviewStatus === "approved" &&
    Boolean(cleanString(payment.adminReviewedBy)) && historicalDate(payment.adminReviewedAt) && Boolean(cleanString(payment.adminReviewReason))
  );
  if (!hasVerifiedPaymentEvidence(payment as unknown as Parameters<typeof hasVerifiedPaymentEvidence>[0])) {
    throw new RouteError("PAYMENT_LEDGER_EVIDENCE_INVALID", "Payment ledger evidence requires reconciliation.", 409);
  }
  if (capturedAt === null || selectedAt === null || deadline === null || capturedAt < selectedAt || (source !== "admin-reconciliation" && capturedAt >= deadline)) {
    throw new RouteError("PAYMENT_CAPTURE_WINDOW_INVALID", "Payment capture chronology requires reconciliation.", 409);
  }
  if (
    payment.status !== "success" || payment.archivedAt || payment.reconciliationRequired === true ||
    ![cleanString(student.studentId), String(student._id ?? "")].filter(Boolean).includes(cleanString(payment.studentId)) || !cleanString(student.applicationId) || payment.applicationId !== student.applicationId ||
    payment.orderId !== student.razorpayOrderId || payment.paymentId !== student.razorpayPaymentId ||
    payment.internshipId !== student.internshipId || !/^[a-f0-9]{24}$/.test(cleanString(student.internshipId)) ||
    cleanString(payment.email).toLowerCase() !== cleanString(student.email).toLowerCase() ||
    normalizedDomain(payment.internship) !== normalizedDomain(student.internshipTrack) ||
    payment.planCode !== planCode || payment.planDurationDays !== plan.durationDays ||
    payment.amount !== plan.amount || payment.currency !== plan.currency ||
    !historicalDate(payment.verifiedAt) || !sourceValid || source !== normalizeStatus(student.paymentVerificationSource) ||
    payment.gatewayOrderStatus !== "paid" || payment.gatewayPaymentStatus !== "captured" ||
    positiveAmount(payment.totalRefundedAmount) || positiveAmount(payment.totalRefundedAmountInPaise) || payment.refundedAt ||
    captures.length !== 1 || !capture || capture.paymentId !== payment.paymentId ||
    capture.amount !== plan.amount || capture.amountInPaise !== plan.amountInPaise || capture.currency !== plan.currency || !historicalDate(capture.capturedAt)
  ) {
    throw new RouteError("PAYMENT_EVIDENCE_INVALID", "Verified payment ledger does not match the student application.", 422);
  }
}
export async function POST(
  request: NextRequest
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    validateOrigin(request, true);
    validateContentHeaders(request);
    const administrator = await authenticate(
      request
    );
    const body = await readActionBody(
      request
    );
    requireReviewPermission(
      administrator,
      body.action
    );
    await validateReviewEvidence(body, administrator.reviewer);
    const currentAdministrator = await authenticate(
      request
    );
    if (
      currentAdministrator.reviewer.adminId !==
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
    const actor: StudentActor = {
      id: currentAdministrator.id,
      role: currentAdministrator.role,
    };
    const result = await approveStudentOperations({
      studentId: body.studentId,
      actor,
      approved: body.action === "approve",
      ...(
        body.action === "reject"
          ? { reason: body.reason }
          : {}
      ),
    });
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
    const student = isObject(data.student)
      ? data.student
      : {};
    const approval =
      body.action === "approve";
    const credentialEmailConfirmed =
      data.credentialsSent === true ||
      data.dashboardCredentialsEmailSent === true ||
      student.dashboardCredentialsEmailSent === true;
    const credentialsGenerated =
      data.credentialsGenerated === true ||
      data.dashboardCredentialsGenerated === true ||
      student.dashboardCredentialsGenerated === true;
    const dashboardStudentId = cleanString(
      data.dashboardStudentId ||
        student.dashboardStudentId
    );
    const internId = cleanString(
      data.internId ||
        student.internId
    );
    const permanentIdAvailable =
      /^CNT-[A-Z0-9]{2}-[0-9]{4}-[0-9]{4}$/.test(dashboardStudentId || internId);
    const emailFailed =
      result.code ===
        "DASHBOARD_CREDENTIAL_EMAIL_FAILED" ||
      data.credentialsSent === false ||
      data.dashboardCredentialsEmailSent === false ||
      student.dashboardCredentialsEmailSent === false;
    const dashboardActivated = data.dashboardLoginEnabled === true || student.dashboardLoginEnabled === true;
    const provisioningPending =
      approval &&
      (
        !dashboardActivated ||
        !credentialsGenerated ||
        !permanentIdAvailable ||
        !credentialEmailConfirmed ||
        emailFailed
      );
    const responseCode = provisioningPending
      ? emailFailed
        ? "DASHBOARD_CREDENTIAL_EMAIL_FAILED"
        : "APPLICATION_APPROVED_PROVISIONING_PENDING"
      : cleanString(
          result.code,
          approval
            ? "APPLICATION_APPROVED"
            : "APPLICATION_REJECTED"
        );
    const message = provisioningPending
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
                    dashboardStudentId || null,
                  internId:
                    internId || null,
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
      provisioningPending ? 202 : 200,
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
