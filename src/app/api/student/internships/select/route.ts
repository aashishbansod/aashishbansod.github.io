import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

import connectDB from "@/lib/db";
import StudentModel from "@/models/Student";
import InternshipModel from "@/models/Internship";
import Payment from "@/models/Payment";
import { ASSESSMENT_CONSTANTS, getAssessmentAttemptModel, getAssessmentPlanEligibility } from "@/models/AssessmentAttempt";

import {
  AUTH_COOKIE_NAME,
  STUDENT_AUTH_COOKIE_NAME,
  verifyAccessToken,
} from "@/lib/auth";

import {
  getInternshipPlan,
  normalizeInternshipPlanCode,
  getInternshipSelectionWindow,
  getInternshipCheckoutWindow,
  getInternshipPaymentReadiness,
  selectInternship,
  INTERNSHIP_FLOW_LIMITS,
  type InternshipPlanDetails,
} from "@/services/internship.service";

import {
  abandonInternshipSelection,
} from "@/services/student.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 12_000;
const MAX_TOKEN_LENGTH = 8192;
const MAX_STUDENT_ID_LENGTH = 100;
const MAX_INTERNSHIP_ID_LENGTH = 24;
const MAX_TRACK_LENGTH = 150;
const MAX_START_PREFERENCE_LENGTH = 100;

const ALLOWED_METHODS =
  "POST, DELETE, HEAD, OPTIONS";

const RESPONSE_HEADERS: Record<string, string> = {
  "Cache-Control":
    "private, no-store, no-cache, max-age=0, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
  Vary: "Cookie, Origin",
};

const ALLOWED_BODY_FIELDS = new Set([
  "internshipId",
  "plan",
  "planCode",
  "track",
  "internshipTrack",
  "startPreference",
  "dateOfBirth",
]);

const TERMINAL_PAYMENT_STATUSES = new Set([
  "paid",
  "refunded",
  "partially-refunded",
]);

const TERMINAL_INTERNSHIP_STATUSES = new Set([
  "payment-completed",
  "pending-review",
  "under-review",
  "approved",
  "active",
  "completed",
  "rejected",
  "cancelled",
  "canceled",
  "expired",
  "suspended",
]);

const TERMINAL_OPERATIONS_STATUSES = new Set([
  "approved",
  "active",
  "completed",
  "expired",
  "suspended",
  "rejected",
  "cancelled",
]);

const STUDENT_PROJECTION = [
  "_id",
  "studentId",
  "applicationId",
  "isActive",
  "emailVerified",
  "isEmailVerified",
  "emailVerifiedAt",
  "applicationStatus",
  "adminApprovalStatus",
  "adminApprovedAt",
  "adminApprovedBy",
  "assessmentStatus",
  "assessmentScore",
  "assessmentPassingScore",
  "assessmentEvaluatedAt",
  "assessmentSubmittedAt",
  "resultStatus",
  "resultDeclaredAt",
  "internshipApplicationAllowed",
  "loginEnabled",
  "accountLocked",
  "lockedUntil",
  "journeyExpired",
  "internshipPlan",
  "internshipPlanCode",
  "internshipTrack",
  "internshipDurationMonths",
  "internshipDurationDays",
  "selectedInternshipDomain",
  "internshipDomain",
  "assessmentDomain",
  "selectedDomain",
  "internshipStatus",
  "internshipSelectionAt",
  "internshipSelectionWindowStartedAt",
  "internshipSelectionDeadlineAt",
  "internshipSelectionExpiredAt",
  "internshipSelectionWindowExpired",
  "startPreference",
  "dateOfBirth",
  "paymentStatus",
  "paymentAmount",
  "paymentCurrency",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "paymentRefundedAt",
  "paymentVerificationSource",
  "paymentReconciliationRequired",
  "paymentAttemptGroupId",
  "paymentGatewayPaymentStatus",
  "razorpayOrderId",
  "razorpayPaymentId",
  "razorpayCheckoutCreatedAt",
  "razorpayCheckoutExpiresAt",
  "studentOpsApprovalStatus",
  "studentOpsStatus",
  "dashboardStatus",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardDeactivatedAt",
  "updatedAt",
].join(" ");

const INTERNSHIP_PROJECTION = [
  "_id",
  "title",
  "name",
  "domain",
  "assessmentDomain",
  "planCode",
  "duration",
  "durationMonths",
  "durationDays",
  "price",
  "priceInPaise",
  "currency",
  "status",
  "isPublic",
  "isSelectable",
  "startDate",
  "endDate",
].join(" ");

type PlainRecord = Record<string, unknown>;

type TokenPayload = {
  userId?: unknown;
  id?: unknown;
  identifier?: unknown;
  role?: unknown;
  sessionType?: unknown;
};

type SelectionBody = {
  internshipId?: unknown;
  plan?: unknown;
  planCode?: unknown;
  track?: unknown;
  internshipTrack?: unknown;
  startPreference?: unknown;
  dateOfBirth?: unknown;
};

type AuthenticatedStudent = {
  userId: string;
};

type ValidatedSelection = {
  internshipId: string;
  planCode: "ONE_MONTH" | "THREE_MONTHS" | "SIX_MONTHS";
  requestedTrack: string;
  startPreference: string;
  dateOfBirth: string;
};

type StudentRecord = PlainRecord & {
  _id: unknown;
  studentId: string;
};

type InternshipRecord = PlainRecord & {
  _id: unknown;
};

class InternshipSelectionApiError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly data?: PlainRecord;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
    data?: PlainRecord,
  ) {
    super(message);

    this.name = "InternshipSelectionApiError";
    this.code = code;
    this.statusCode = statusCode;
    this.data = data;
  }
}

function isRecord(
  value: unknown,
): value is PlainRecord {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function asRecord(
  value: unknown,
): PlainRecord {
  return isRecord(value) ? value : {};
}

function cleanString(
  value: unknown,
  maxLength = 200,
): string {
  if (
    typeof value !== "string" ||
    value.length > maxLength * 4 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    return "";
  }

  const normalized = value
    .normalize("NFKC")
    .trim();

  return normalized.length <= maxLength
    ? normalized
    : "";
}

function normalizeStatus(
  value: unknown,
): string {
  return cleanString(value, 80)
    .toLowerCase()
    .replace(/_/g, "-");
}

function normalizeStudentId(
  value: unknown,
): string {
  const studentId = cleanString(
    value,
    MAX_STUDENT_ID_LENGTH,
  ).toUpperCase();

  return /^[A-Z0-9][A-Z0-9_-]*$/.test(
    studentId,
  )
    ? studentId
    : "";
}

function normalizeCurrency(
  value: unknown,
): string {
  return cleanString(value, 3)
    .toUpperCase();
}

function normalizeDomain(
  value: unknown,
): string {
  let normalized = cleanString(
    value,
    180,
  )
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const suffix =
    /\s+(developer|development|engineer|engineering)$/i;

  while (suffix.test(normalized)) {
    normalized = normalized
      .replace(suffix, "")
      .trim();
  }

  return normalized
    .replace(/\s+/g, " ")
    .trim();
}

function isObjectId(
  value: unknown,
): value is string {
  return (
    typeof value === "string" &&
    /^[a-f0-9]{24}$/i.test(value)
  );
}

function safeDate(
  value: unknown,
): Date | null {
  if (value instanceof Date) {
    return Number.isFinite(
      value.getTime(),
    )
      ? new Date(value.getTime())
      : null;
  }

  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }

  if (
    typeof value === "string" &&
    !value.trim()
  ) {
    return null;
  }

  const date = new Date(value);

  return Number.isFinite(
    date.getTime(),
  )
    ? date
    : null;
}

function finiteNumber(
  value: unknown,
): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (
    typeof value === "string" &&
    !/^\d+(?:\.\d+)?$/.test(
      value.trim(),
    )
  ) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

function getRequestId(): string {
  return randomUUID();
}

function json(
  data: PlainRecord,
  status = 200,
  requestId = getRequestId(),
  extraHeaders: Record<string, string> = {},
) {
  return NextResponse.json(
    {
      ...data,
      requestId,
    },
    {
      status,
      headers: {
        ...RESPONSE_HEADERS,
        ...extraHeaders,
        "X-Request-Id": requestId,
      },
    },
  );
}

function success(
  code: string,
  message: string,
  data: PlainRecord,
  requestId: string,
) {
  return json(
    {
      success: true,
      code,
      message,
      data,
    },
    200,
    requestId,
  );
}

function failure(
  code: string,
  message: string,
  statusCode: number,
  requestId: string,
  data?: PlainRecord,
) {
  return json(
    {
      success: false,
      code,
      message,
      ...(data ? { data } : {}),
    },
    statusCode,
    requestId,
  );
}

function getTrustedOrigins(
  request: NextRequest,
): Set<string> {
  const origins = new Set<string>();

  origins.add("https://www.cncareers.me");
  origins.add("https://cncareers.me");
  if (process.env.NODE_ENV !== "production") {
    const local = new URL(request.url);
    if (["localhost", "127.0.0.1", "[::1]"].includes(local.hostname)) origins.add(local.origin);
  }

  const configuredOrigins = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
  ];

  for (const configured of configuredOrigins) {
    if (!configured) {
      continue;
    }

    try {
      const url = new URL(configured);

      if (
        url.protocol === "https:" ||
        (
          process.env.NODE_ENV !== "production" &&
          url.protocol === "http:"
        )
      ) {
        origins.add(url.origin);
      }
    } catch {
      continue;
    }
  }

  return origins;
}

function isTrustedOrigin(
  request: NextRequest,
): boolean {
  const origin =
    request.headers.get("origin");

  const fetchSite =
    request.headers.get("sec-fetch-site");

  if (
    fetchSite === "cross-site" ||
    origin === "null"
  ) {
    return false;
  }

  const trustedOrigins =
    getTrustedOrigins(request);

  if (origin) {
    try {
      return trustedOrigins.has(
        new URL(origin).origin,
      );
    } catch {
      return false;
    }
  }

  const referer =
    request.headers.get("referer");

  if (referer) {
    try {
      return trustedOrigins.has(
        new URL(referer).origin,
      );
    } catch {
      return false;
    }
  }

  return false;
}

function assertTrustedOrigin(
  request: NextRequest,
): void {
  if (!isTrustedOrigin(request)) {
    throw new InternshipSelectionApiError(
      "UNTRUSTED_ORIGIN",
      "Request origin could not be verified.",
      403,
    );
  }
}

async function parseBody(
  request: NextRequest,
): Promise<SelectionBody> {
  const contentType = (
    request.headers.get("content-type") ?? ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (contentType !== "application/json") {
    throw new InternshipSelectionApiError(
      "UNSUPPORTED_MEDIA_TYPE",
      "Content-Type must be application/json.",
      415,
    );
  }

  const contentEncoding = (
    request.headers.get("content-encoding") ?? "identity"
  )
    .trim()
    .toLowerCase();

  if (contentEncoding !== "identity") {
    throw new InternshipSelectionApiError(
      "UNSUPPORTED_CONTENT_ENCODING",
      "Compressed request bodies are not supported.",
      415,
    );
  }

  const contentLength =
    request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new InternshipSelectionApiError(
        "INVALID_CONTENT_LENGTH",
        "Invalid request content length.",
        400,
      );
    }

    const declaredLength =
      Number(contentLength);

    if (
      !Number.isSafeInteger(declaredLength) ||
      declaredLength > MAX_BODY_BYTES
    ) {
      throw new InternshipSelectionApiError(
        "REQUEST_TOO_LARGE",
        "Request body is too large.",
        413,
      );
    }
  }

  if (!request.body) {
    throw new InternshipSelectionApiError(
      "REQUEST_BODY_REQUIRED",
      "Request body is required.",
      400,
    );
  }

  const reader =
    request.body.getReader();

  const chunks: Uint8Array[] = [];

  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } =
        await reader.read();

      if (done) {
        break;
      }

      if (!value) {
        continue;
      }

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(
          () => undefined,
        );

        throw new InternshipSelectionApiError(
          "REQUEST_TOO_LARGE",
          "Request body is too large.",
          413,
        );
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new InternshipSelectionApiError(
      "REQUEST_BODY_REQUIRED",
      "Request body is required.",
      400,
    );
  }

  const bytes =
    new Uint8Array(totalBytes);

  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);

    offset += chunk.byteLength;
  }

  let parsed: unknown;

  try {
    const decoder = new TextDecoder(
      "utf-8",
      { fatal: true },
    );

    parsed = JSON.parse(
      decoder.decode(bytes),
    );
  } catch {
    throw new InternshipSelectionApiError(
      "INVALID_REQUEST_BODY",
      "Request body contains invalid JSON.",
      400,
    );
  }

  if (!isRecord(parsed)) {
    throw new InternshipSelectionApiError(
      "INVALID_REQUEST_BODY",
      "A JSON object is required.",
      400,
    );
  }

  for (const [key, value] of Object.entries(parsed)) {
    if (!ALLOWED_BODY_FIELDS.has(key)) {
      throw new InternshipSelectionApiError(
        "UNSUPPORTED_REQUEST_FIELD",
        "The request contains unsupported fields.",
        400,
      );
    }

    if (
      value !== undefined &&
      typeof value !== "string"
    ) {
      throw new InternshipSelectionApiError(
        "INVALID_REQUEST_FIELD",
        `The ${key} field must be a string.`,
        400,
      );
    }
  }

  return parsed as SelectionBody;
}

function validateDateOfBirth(
  value: string,
  now = new Date(),
): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const date = new Date(
    `${value}T00:00:00.000Z`,
  );

  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value ||
    date.getTime() > now.getTime()
  ) {
    return null;
  }

  let age =
    now.getUTCFullYear() -
    date.getUTCFullYear();

  const monthDifference =
    now.getUTCMonth() -
    date.getUTCMonth();

  if (
    monthDifference < 0 ||
    (
      monthDifference === 0 &&
      now.getUTCDate() < date.getUTCDate()
    )
  ) {
    age -= 1;
  }

  return age >= 13 && age <= 100
    ? date
    : null;
}

function validateSelectionBody(
  body: SelectionBody,
): ValidatedSelection {
  const internshipId = cleanString(
    body.internshipId,
    MAX_INTERNSHIP_ID_LENGTH,
  );

  if (!isObjectId(internshipId)) {
    throw new InternshipSelectionApiError(
      "INVALID_INTERNSHIP_ID",
      "Choose a valid internship program.",
      400,
    );
  }

  const canonicalPlan =
    normalizeInternshipPlanCode(
      body.planCode,
    );

  const legacyPlan =
    normalizeInternshipPlanCode(
      body.plan,
    );

  if (
    (
      body.planCode !== undefined &&
      !canonicalPlan
    ) ||
    (
      body.plan !== undefined &&
      !legacyPlan
    )
  ) {
    throw new InternshipSelectionApiError(
      "INVALID_INTERNSHIP_PLAN",
      "Choose a valid internship plan.",
      400,
    );
  }

  if (
    canonicalPlan &&
    legacyPlan &&
    canonicalPlan !== legacyPlan
  ) {
    throw new InternshipSelectionApiError(
      "CONFLICTING_PLAN_CODES",
      "The supplied internship plan codes do not match.",
      400,
    );
  }

  const planCode =
    canonicalPlan || legacyPlan;

  if (!planCode) {
    throw new InternshipSelectionApiError(
      "INVALID_INTERNSHIP_PLAN",
      "Choose a valid internship plan.",
      400,
    );
  }

  const track = cleanString(
    body.track,
    MAX_TRACK_LENGTH,
  );

  const internshipTrack = cleanString(
    body.internshipTrack,
    MAX_TRACK_LENGTH,
  );

  if (
    (
      body.track !== undefined &&
      !track
    ) ||
    (
      body.internshipTrack !== undefined &&
      !internshipTrack
    )
  ) {
    throw new InternshipSelectionApiError(
      "INVALID_INTERNSHIP_TRACK",
      "The supplied internship track is invalid.",
      400,
    );
  }

  if (
    track &&
    internshipTrack &&
    normalizeDomain(track) !==
      normalizeDomain(internshipTrack)
  ) {
    throw new InternshipSelectionApiError(
      "CONFLICTING_INTERNSHIP_TRACKS",
      "The supplied internship tracks do not match.",
      400,
    );
  }

  const startPreference = cleanString(
    body.startPreference,
    MAX_START_PREFERENCE_LENGTH,
  );

  if (
    typeof body.startPreference === "string" &&
    body.startPreference.trim() &&
    !startPreference
  ) {
    throw new InternshipSelectionApiError(
      "INVALID_START_PREFERENCE",
      "Enter a valid internship start preference.",
      400,
    );
  }

  const dateOfBirth = cleanString(
    body.dateOfBirth,
    10,
  );

  if (
    body.dateOfBirth !== undefined &&
    !validateDateOfBirth(dateOfBirth)
  ) {
    throw new InternshipSelectionApiError(
      "INVALID_DATE_OF_BIRTH",
      "Enter a valid date of birth. The allowed age range is 13 to 100 years.",
      400,
    );
  }

  return {
    internshipId: internshipId.toLowerCase(),
    planCode,
    requestedTrack:
      track || internshipTrack,
    startPreference,
    dateOfBirth,
  };
}

async function authenticateMainStudent(
  request: NextRequest,
): Promise<AuthenticatedStudent> {
  if (request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME).length > 1 ||
      request.cookies.getAll(AUTH_COOKIE_NAME).length > 1) {
    throw new InternshipSelectionApiError("INVALID_STUDENT_SESSION", "Please log in again.", 401);
  }
  const studentToken =
    request.cookies.get(
      STUDENT_AUTH_COOKIE_NAME,
    )?.value;

  const fallbackToken =
    request.cookies.get(
      AUTH_COOKIE_NAME,
    )?.value;

  const token =
    studentToken || fallbackToken;

  if (
    !token ||
    token.length > MAX_TOKEN_LENGTH
  ) {
    throw new InternshipSelectionApiError(
      "STUDENT_AUTH_REQUIRED",
      "Please log in using your main student credentials.",
      401,
    );
  }

  let payload: unknown;

  try {
    payload =
      await verifyAccessToken(token);
  } catch {
    throw new InternshipSelectionApiError(
      "INVALID_STUDENT_SESSION",
      "Your session is invalid or expired. Please log in again.",
      401,
    );
  }

  if (!isRecord(payload)) {
    throw new InternshipSelectionApiError(
      "INVALID_STUDENT_SESSION",
      "Your student session could not be verified.",
      401,
    );
  }

  const claims =
    payload as TokenPayload;

  const role =
    normalizeStatus(claims.role);

  const sessionType =
    normalizeStatus(claims.sessionType);

  if (role !== "student") {
    throw new InternshipSelectionApiError(
      "STUDENT_ROLE_REQUIRED",
      "This action is available only to students.",
      403,
    );
  }

  if (
    sessionType !== "student"
  ) {
    throw new InternshipSelectionApiError(
      "MAIN_STUDENT_SESSION_REQUIRED",
      "Use your main student portal credentials.",
      403,
    );
  }

  const userId = cleanString(
    claims.userId ??
      claims.id ??
      claims.identifier,
    MAX_STUDENT_ID_LENGTH,
  );

  if (
    !userId ||
    (
      !isObjectId(userId) &&
      !normalizeStudentId(userId)
    )
  ) {
    throw new InternshipSelectionApiError(
      "INVALID_STUDENT_IDENTITY",
      "Your student identity could not be verified.",
      401,
    );
  }

  return { userId };
}

async function findMainStudent(
  userId: string,
): Promise<StudentRecord> {
  const normalizedId =
    normalizeStudentId(userId);

  const records = await StudentModel.find({
    $or: [
      {
        studentId: normalizedId,
      },
      ...(
        isObjectId(userId)
          ? [{ _id: userId }]
          : []
      ),
    ],
  })
    .select(STUDENT_PROJECTION)
    .limit(2)
    .lean()
    .exec();

  if (records.length > 1) {
    throw new InternshipSelectionApiError(
      "STUDENT_IDENTITY_CONFLICT",
      "Your student identity could not be uniquely resolved.",
      409,
    );
  }

  const student =
    asRecord(records[0]);

  const studentId =
    normalizeStudentId(student.studentId);

  if (
    !student._id ||
    !studentId
  ) {
    throw new InternshipSelectionApiError(
      "STUDENT_NOT_FOUND",
      "Your student account could not be found.",
      404,
    );
  }

  return {
    ...student,
    _id: student._id,
    studentId,
  };
}

function assertStudentAccountAvailable(
  student: StudentRecord,
  now = new Date(),
): void {
  const lockedUntil =
    safeDate(student.lockedUntil);

  if (
    student.accountLocked === true ||
    (
      lockedUntil &&
      lockedUntil.getTime() > now.getTime()
    )
  ) {
    throw new InternshipSelectionApiError(
      "ACCOUNT_LOCKED",
      "Your account is locked. Please contact support.",
      403,
    );
  }

  if (student.isActive === false || student.loginEnabled !== true) {
    throw new InternshipSelectionApiError(
      "STUDENT_LOGIN_DISABLED",
      "Your student login is currently disabled.",
      403,
    );
  }

  const emailVerified =
    student.emailVerified === true ||
    student.isEmailVerified === true;

  if (!emailVerified) {
    throw new InternshipSelectionApiError(
      "EMAIL_VERIFICATION_REQUIRED",
      "Verify your email before selecting an internship.",
      403,
    );
  }
}

function assertMainAdminApproval(
  student: StudentRecord,
  now = new Date(),
): void {
  const applicationStatus =
    normalizeStatus(
      student.applicationStatus,
    );

  const adminApprovalStatus =
    normalizeStatus(
      student.adminApprovalStatus,
    );

  const approvedAt =
    safeDate(student.adminApprovedAt);

  const approvedBy =
    String(student.adminApprovedBy ?? "");

  if (
    applicationStatus !== "approved" ||
    adminApprovalStatus !== "approved" ||
    !approvedAt ||
    approvedAt.getTime() > now.getTime() ||
    !isObjectId(approvedBy)
  ) {
    throw new InternshipSelectionApiError(
      "APPLICATION_NOT_APPROVED",
      "Verified Main Admin approval is required before internship selection.",
      403,
    );
  }
}

async function assertAssessmentPassed(
  student: StudentRecord,
): Promise<void> {
  if (
    normalizeStatus(
      student.assessmentStatus,
    ) !== "passed" ||
    normalizeStatus(
      student.resultStatus,
    ) !== "passed"
  ) {
    throw new InternshipSelectionApiError(
      "ASSESSMENT_NOT_PASSED",
      "Pass the main assessment before selecting an internship.",
      403,
    );
  }

  const score =
    finiteNumber(student.assessmentScore);

  if (
    score === null ||
    !Number.isInteger(score) ||
    score < ASSESSMENT_CONSTANTS.PASSING_MARKS ||
    score > ASSESSMENT_CONSTANTS.TOTAL_MARKS
  ) {
    throw new InternshipSelectionApiError(
      "INVALID_ASSESSMENT_SCORE",
      "Your assessment result requires administrative review.",
      409,
    );
  }

  if (
    student.assessmentPassingScore !== undefined &&
    student.assessmentPassingScore !== null
  ) {
    const passingScore =
      finiteNumber(
        student.assessmentPassingScore,
      );

    if (
      passingScore === null ||
      passingScore !== ASSESSMENT_CONSTANTS.PASSING_MARKS ||
      score < passingScore
    ) {
      throw new InternshipSelectionApiError(
        "ASSESSMENT_PASSING_SCORE_NOT_MET",
        "The required assessment passing score has not been achieved.",
        403,
      );
    }
  }
  const Attempt = await getAssessmentAttemptModel();
  const attempt = await Attempt.findOne({ studentId: String(student._id) })
    .sort({ createdAt: -1, _id: -1 })
    .select("status passed totalScore resultDeclaredAt domain")
    .maxTimeMS(8000).exec();
  const now = new Date();
  const eligibility = attempt ? getAssessmentPlanEligibility(attempt, now) : null;
  const officialDeclaredAt = safeDate(attempt?.resultDeclaredAt);
  const officialDeadline = eligibility?.selectionDeadline;
  const declaredAt = safeDate(student.resultDeclaredAt);
  const deadline = safeDate(student.internshipSelectionDeadlineAt);
  const startedAt = safeDate(student.internshipSelectionWindowStartedAt);
  if (!attempt || !officialDeadline || !officialDeclaredAt || officialDeclaredAt > now ||
      attempt.totalScore !== score || !normalizeDomain(attempt.domain) ||
      normalizeDomain(attempt.domain) !== normalizeDomain(getAssignedStudentDomain(student))) {
    throw new InternshipSelectionApiError("ASSESSMENT_RECORD_CONFLICT", "The official assessment evidence does not match your profile. Contact support.", 409);
  }
  if (declaredAt?.getTime() === officialDeclaredAt.getTime() &&
      deadline?.getTime() === officialDeadline.getTime() &&
      (!startedAt || startedAt.getTime() === officialDeclaredAt.getTime())) return;
  if (!eligibility?.eligible || student.journeyExpired === true || student.internshipSelectionWindowExpired === true ||
      (deadline && deadline < officialDeadline) ||
      (declaredAt && Math.abs(declaredAt.getTime() - officialDeclaredAt.getTime()) > 1000) ||
      (startedAt && Math.abs(startedAt.getTime() - officialDeclaredAt.getTime()) > 1000) ||
      (student.resultDeclaredAt != null && !declaredAt) ||
      (student.internshipSelectionDeadlineAt != null && !deadline) ||
      (student.internshipSelectionWindowStartedAt != null && !startedAt) ||
      cleanString(student.razorpayOrderId, 200)) {
    throw new InternshipSelectionApiError("ASSESSMENT_RECORD_CONFLICT", "The assessment selection window cannot be synchronized safely. Contact support.", 409);
  }
  assertStudentLifecycleAvailable(student);
  assertNoCapturedPayment(student);
  await assertPaymentLedgerAvailable(student);
  const updatedAt = safeDate(student.updatedAt);
  if (!updatedAt) throw new InternshipSelectionApiError("STUDENT_VERSION_UNAVAILABLE", "Refresh your profile and try again.", 409);
  const canonical = {
    resultDeclaredAt: officialDeclaredAt,
    internshipSelectionWindowStartedAt: officialDeclaredAt,
    internshipSelectionDeadlineAt: officialDeadline,
  };
  const updated = await StudentModel.updateOne({
    _id: student._id, updatedAt, assessmentStatus: "passed", resultStatus: "passed",
    assessmentScore: score, internshipApplicationAllowed: true,
    accountLocked: { $ne: true }, loginEnabled: true, isActive: { $ne: false },
    journeyExpired: { $ne: true }, internshipSelectionWindowExpired: { $ne: true },
    paymentStatus: { $nin: ["paid", "refunded"] },
    paymentReconciliationRequired: { $ne: true },
    paymentVerifiedAt: null, paymentCompletedAt: null,
    razorpayOrderId: { $in: [null, ""] }, razorpayPaymentId: { $in: [null, ""] },
  }, { $set: canonical }, { runValidators: true }).exec();
  if (updated.matchedCount !== 1) throw new InternshipSelectionApiError("ASSESSMENT_SYNC_CONFLICT", "Your profile changed. Refresh and try again.", 409);
  const refreshed = await findMainStudent(String(student._id));
  if (safeDate(refreshed.resultDeclaredAt)?.getTime() !== officialDeclaredAt.getTime() ||
      safeDate(refreshed.internshipSelectionDeadlineAt)?.getTime() !== officialDeadline.getTime()) {
    throw new InternshipSelectionApiError("ASSESSMENT_SYNC_CONFLICT", "Your profile changed. Refresh and try again.", 409);
  }
  Object.assign(student, refreshed);
}

async function assertPaymentLedgerAvailable(student: StudentRecord): Promise<void> {
  const records = await Payment.find({
    $or: [{ studentId: String(student._id) }, { studentId: student.studentId }],
  }).select("status orderId paymentId reconciliationRequired reconciliationStatus archivedAt").limit(101).maxTimeMS(8000).lean().exec();
  if (records.length > 100) {
    throw new InternshipSelectionApiError("PAYMENT_RECONCILIATION_REQUIRED", "Your payment history requires administrative review.", 409);
  }
  const existingOrder = cleanString(student.razorpayOrderId, 200);
  for (const raw of records) {
    const record = asRecord(raw);
    const status = normalizeStatus(record.status);
    const order = cleanString(record.orderId, 200);
    const reconciliation = normalizeStatus(record.reconciliationStatus);
    if (record.reconciliationRequired === true || ["pending", "processing", "failed"].includes(reconciliation) ||
        cleanString(record.paymentId, 200) || !["failed", "cancelled", "canceled", "expired"].includes(status) &&
        !(existingOrder && order === existingOrder && status === "pending" && !record.archivedAt)) {
      throw new InternshipSelectionApiError("PAYMENT_RECONCILIATION_REQUIRED", "Existing payment activity must be reconciled before continuing.", 409);
    }
  }
}

function assertStudentLifecycleAvailable(
  student: StudentRecord,
): void {
  const paymentStatus =
    normalizeStatus(
      student.paymentStatus,
    );

  const internshipStatus =
    normalizeStatus(
      student.internshipStatus,
    );

  const operationsStatus =
    normalizeStatus(
      student.studentOpsStatus,
    );

  const operationsApprovalStatus =
    normalizeStatus(
      student.studentOpsApprovalStatus,
    );

  const dashboardStatus =
    normalizeStatus(
      student.dashboardStatus,
    );

  if (
    TERMINAL_PAYMENT_STATUSES.has(
      paymentStatus,
    ) ||
    safeDate(student.paymentVerifiedAt) ||
    safeDate(student.paymentRefundedAt)
  ) {
    throw new InternshipSelectionApiError(
      "PAYMENT_ALREADY_PROCESSED",
      "Your payment has already been processed. Open your internship status for further information.",
      409,
    );
  }

  if (
    student.paymentReconciliationRequired === true ||
    ["captured", "authorized"].includes(normalizeStatus(student.paymentGatewayPaymentStatus))
  ) {
    throw new InternshipSelectionApiError(
      "PAYMENT_RECONCILIATION_REQUIRED",
      "Your existing payment requires reconciliation before continuing.",
      409,
    );
  }

  if (
    TERMINAL_INTERNSHIP_STATUSES.has(
      internshipStatus,
    ) ||
    TERMINAL_OPERATIONS_STATUSES.has(
      operationsStatus,
    ) ||
    operationsApprovalStatus !== "pending"
  ) {
    throw new InternshipSelectionApiError(
      "INTERNSHIP_STATE_CONFLICT",
      "Your current internship status does not allow a new selection.",
      409,
    );
  }

  if (
    dashboardStatus === "active" ||
    dashboardStatus === "completed" ||
    dashboardStatus === "suspended" ||
    student.dashboardLoginEnabled === true ||
    student.dashboardCredentialsGenerated === true ||
    safeDate(student.dashboardDeactivatedAt)
  ) {
    throw new InternshipSelectionApiError(
      "DASHBOARD_STATE_CONFLICT",
      "An existing dashboard account prevents a new internship selection.",
      409,
    );
  }
}

function assertSelectionWindow(
  student: StudentRecord,
  now = new Date(),
) {
  const selection =
    getInternshipSelectionWindow(
      student,
      now,
    );

  const existingOrderId =
    cleanString(
      student.razorpayOrderId,
      200,
    );

  const existingPaymentId =
    cleanString(
      student.razorpayPaymentId,
      200,
    );

  if (
    !selection.valid ||
    !selection.startedAt ||
    !selection.deadlineAt
  ) {
    throw new InternshipSelectionApiError(
      "SELECTION_WINDOW_UNAVAILABLE",
      "Your internship selection window is unavailable. Contact support.",
      409,
    );
  }

  if (
    selection.expired ||
    student.journeyExpired === true ||
    student.internshipSelectionWindowExpired === true
  ) {
    if (
      existingOrderId ||
      existingPaymentId
    ) {
      throw new InternshipSelectionApiError(
        "PAYMENT_ORDER_REQUIRES_RECONCILIATION",
        "An existing payment must be reconciled before the expired selection can be finalized.",
        409,
        {
          expired: true,
          reconciliationRequired: true,
          deadlineAt: selection.deadlineAt,
          dashboardStatus: "locked",
          dashboardLoginEnabled: false,
        },
      );
    }

    throw new InternshipSelectionApiError(
      "INTERNSHIP_SELECTION_SESSION_EXPIRED",
      "Your 72-hour internship selection window has expired. Contact support to request administrative review.",
      410,
      {
        expired: true,
        deadlineAt: selection.deadlineAt,
        selectionRemainingSeconds: 0,
        dashboardStatus: "locked",
        dashboardLoginEnabled: false,
      },
    );
  }

  if (
    student.internshipApplicationAllowed !== true
  ) {
    throw new InternshipSelectionApiError(
      "INTERNSHIP_SELECTION_NOT_ALLOWED",
      "Internship selection is not enabled for your account.",
      403,
    );
  }

  return selection;
}

function getAssignedStudentDomain(
  student: StudentRecord,
): string {
  return (
    cleanString(
      student.assessmentDomain,
      MAX_TRACK_LENGTH,
    ) ||
    cleanString(
      student.selectedInternshipDomain,
      MAX_TRACK_LENGTH,
    ) ||
    cleanString(
      student.internshipDomain,
      MAX_TRACK_LENGTH,
    ) ||
    cleanString(
      student.selectedDomain,
      MAX_TRACK_LENGTH,
    )
  );
}

async function findInternship(
  internshipId: string,
): Promise<InternshipRecord> {
  const result =
    await InternshipModel.findById(
      internshipId,
    )
      .select(INTERNSHIP_PROJECTION)
      .lean()
      .exec();

  const internship =
    asRecord(result);

  if (!internship._id) {
    throw new InternshipSelectionApiError(
      "INTERNSHIP_NOT_FOUND",
      "The selected internship program was not found.",
      404,
    );
  }

  return {
    ...internship,
    _id: internship._id,
  };
}

function assertInternshipAvailable(
  internship: InternshipRecord,
  now = new Date(),
): void {
  if (
    normalizeStatus(
      internship.status,
    ) !== "active" ||
    internship.isPublic !== true ||
    internship.isSelectable !== true
  ) {
    throw new InternshipSelectionApiError(
      "INTERNSHIP_UNAVAILABLE",
      "This internship program is not currently available.",
      409,
    );
  }

  const endDate =
    safeDate(internship.endDate);

  if (
    internship.endDate != null &&
    internship.endDate !== "" &&
    !endDate
  ) {
    throw new InternshipSelectionApiError(
      "INVALID_INTERNSHIP_CONFIGURATION",
      "This internship program requires administrative review.",
      409,
    );
  }

  if (
    endDate &&
    endDate.getTime() <= now.getTime()
  ) {
    throw new InternshipSelectionApiError(
      "INTERNSHIP_PROGRAM_EXPIRED",
      "This internship program is no longer available.",
      410,
    );
  }
}

function assertInternshipPlanConfiguration(
  internship: InternshipRecord,
  plan: InternshipPlanDetails,
): void {
  const storedPlanCode =
    normalizeInternshipPlanCode(
      internship.planCode,
    );

  const storedMonths =
    finiteNumber(
      internship.durationMonths,
    );

  const storedDays =
    finiteNumber(
      internship.durationDays,
    );

  const storedPrice =
    finiteNumber(internship.price);

  const storedPriceInPaise =
    finiteNumber(
      internship.priceInPaise,
    );

  const storedCurrency =
    normalizeCurrency(
      internship.currency,
    );

  const hasRupeePrice =
    internship.price !== undefined &&
    internship.price !== null &&
    internship.price !== "";

  const hasPaisePrice =
    internship.priceInPaise !== undefined &&
    internship.priceInPaise !== null &&
    internship.priceInPaise !== "";

  const hasDurationDays =
    internship.durationDays !== undefined &&
    internship.durationDays !== null &&
    internship.durationDays !== "";

  const validRupeePrice =
    !hasRupeePrice ||
    storedPrice === plan.amount;

  const validPaisePrice =
    !hasPaisePrice ||
    (
      storedPriceInPaise !== null &&
      Number.isSafeInteger(
        storedPriceInPaise,
      ) &&
      storedPriceInPaise ===
        plan.amountInPaise
    );

  if (
    storedPlanCode !== plan.planCode ||
    storedMonths !== plan.durationMonths ||
    storedCurrency !== plan.currency ||
    (!hasRupeePrice && !hasPaisePrice) ||
    !validRupeePrice ||
    !validPaisePrice ||
    (
      hasDurationDays &&
      storedDays !== plan.durationDays
    )
  ) {
    throw new InternshipSelectionApiError(
      "INTERNSHIP_PLAN_CONFIGURATION_MISMATCH",
      "This internship plan is temporarily unavailable. Please contact support.",
      409,
    );
  }
}

function resolveAuthorizedTrack(
  student: StudentRecord,
  internship: InternshipRecord,
  requestedTrack: string,
): string {
  const track =
    cleanString(
      internship.domain,
      MAX_TRACK_LENGTH,
    ) ||
    cleanString(
      internship.assessmentDomain,
      MAX_TRACK_LENGTH,
    );

  const assessmentDomain =
    cleanString(
      internship.assessmentDomain,
      MAX_TRACK_LENGTH,
    ) || track;

  if (
    !track ||
    !normalizeDomain(track)
  ) {
    throw new InternshipSelectionApiError(
      "INTERNSHIP_DOMAIN_MISSING",
      "This internship program is not configured correctly.",
      503,
    );
  }

  const assignedDomain =
    getAssignedStudentDomain(student);

  if (
    !assignedDomain ||
    normalizeDomain(assignedDomain) !==
      normalizeDomain(assessmentDomain)
  ) {
    throw new InternshipSelectionApiError(
      "INTERNSHIP_DOMAIN_MISMATCH",
      "You can only select an internship matching your assigned assessment domain.",
      403,
    );
  }

  if (
    requestedTrack &&
    normalizeDomain(requestedTrack) !==
      normalizeDomain(track)
  ) {
    throw new InternshipSelectionApiError(
      "REQUESTED_TRACK_MISMATCH",
      "The selected track does not match the authorized internship program.",
      400,
    );
  }

  return track;
}

async function ensureStudentDateOfBirth(
  student: StudentRecord,
  requestedDateOfBirth: string,
): Promise<void> {
  const storedDate =
    safeDate(student.dateOfBirth);

  if (
    student.dateOfBirth != null &&
    student.dateOfBirth !== "" &&
    !storedDate
  ) {
    throw new InternshipSelectionApiError(
      "INVALID_STORED_DATE_OF_BIRTH",
      "Your profile date of birth requires administrative review.",
      409,
    );
  }

  if (storedDate) {
    const storedDateString =
      storedDate.toISOString().slice(0, 10);

    if (
      !validateDateOfBirth(storedDateString)
    ) {
      throw new InternshipSelectionApiError(
        "INVALID_STORED_DATE_OF_BIRTH",
        "Your profile date of birth requires administrative review.",
        409,
      );
    }

    if (
      requestedDateOfBirth &&
      storedDateString !== requestedDateOfBirth
    ) {
      throw new InternshipSelectionApiError(
        "DATE_OF_BIRTH_MISMATCH",
        "The date of birth does not match your verified student profile.",
        409,
      );
    }

    return;
  }

  const dateOfBirth =
    validateDateOfBirth(
      requestedDateOfBirth,
    );

  if (!dateOfBirth) {
    throw new InternshipSelectionApiError(
      "DATE_OF_BIRTH_REQUIRED",
      "Enter a valid date of birth before selecting an internship.",
      400,
    );
  }

  const updatedAt =
    safeDate(student.updatedAt);

  if (!updatedAt) {
    throw new InternshipSelectionApiError(
      "STUDENT_VERSION_UNAVAILABLE",
      "Your student profile requires synchronization.",
      409,
    );
  }

  const updated =
    await StudentModel.updateOne(
      {
        _id: student._id,
        updatedAt,
        applicationStatus: "approved",
        adminApprovalStatus: "approved",
        assessmentStatus: "passed",
        resultStatus: "passed",
        internshipApplicationAllowed: true,
        accountLocked: { $ne: true },
        loginEnabled: true,
        paymentStatus: {
          $nin: ["paid", "refunded"],
        },
        dateOfBirth: null,
        $and: [
          {
            $or: [
              { razorpayOrderId: "" },
              { razorpayOrderId: null },
            ],
          },
          {
            $or: [
              { razorpayPaymentId: "" },
              { razorpayPaymentId: null },
            ],
          },
        ],
      },
      {
        $set: {
          dateOfBirth,
        },
      },
      {
        runValidators: true,
      },
    ).exec();

  if (updated.matchedCount !== 1) {
    const latest =
      await StudentModel.findById(
        student._id,
      )
        .select("dateOfBirth")
        .lean()
        .exec();

    const latestDate =
      safeDate(
        asRecord(latest).dateOfBirth,
      );

    if (
      latestDate &&
      latestDate.toISOString().slice(0, 10) ===
        requestedDateOfBirth
    ) {
      return;
    }

    throw new InternshipSelectionApiError(
      "DATE_OF_BIRTH_UPDATE_CONFLICT",
      "Your profile changed while saving your date of birth. Refresh and try again.",
      409,
    );
  }
}

function getPublicPlan(
  plan: InternshipPlanDetails,
): PlainRecord {
  return {
    code: plan.planCode,
    planCode: plan.planCode,
    legacyCode: plan.code,
    name: plan.name,
    durationMonths: plan.durationMonths,
    durationDays: plan.durationDays,
    amount: plan.amount,
    amountInPaise: plan.amountInPaise,
    currency: plan.currency,
  };
}

function getExistingPlanCode(
  student: StudentRecord,
) {
  const canonical =
    normalizeInternshipPlanCode(
      student.internshipPlanCode,
    );

  const legacy =
    normalizeInternshipPlanCode(
      student.internshipPlan,
    );

  if (
    canonical &&
    legacy &&
    canonical !== legacy
  ) {
    throw new InternshipSelectionApiError(
      "STORED_PLAN_CONFIGURATION_CONFLICT",
      "Your existing internship plan requires administrative review.",
      409,
    );
  }

  return canonical || legacy;
}

function assertNoCapturedPayment(
  student: StudentRecord,
): void {
  if (
    cleanString(
      student.razorpayPaymentId,
      200,
    ) ||
    safeDate(
      student.paymentCompletedAt,
    ) ||
    safeDate(
      student.paymentVerifiedAt,
    )
  ) {
    throw new InternshipSelectionApiError(
      "PAYMENT_RECONCILIATION_REQUIRED",
      "Existing payment evidence must be reconciled before changing your internship selection.",
      409,
      {
        reconciliationRequired: true,
        dashboardStatus: "locked",
        dashboardLoginEnabled: false,
      },
    );
  }
}

function buildSelectionResponse(
  student: StudentRecord,
  internshipId: string,
  plan: InternshipPlanDetails,
  track: string,
  startPreference: string,
  now = new Date(),
): PlainRecord {
  const selection =
    getInternshipSelectionWindow(
      student,
      now,
    );

  const checkout =
    getInternshipCheckoutWindow(
      student,
      now,
    );

  const existingOrderId =
    cleanString(
      student.razorpayOrderId,
      200,
    );

  const canResumeCheckout =
    Boolean(existingOrderId) &&
    checkout.valid &&
    !checkout.expired &&
    !selection.expired &&
    normalizeStatus(
      student.paymentStatus,
    ) === "pending";

  return {
    studentId: student.studentId,
    internshipId,
    internshipTrack: track,
    internshipPlan: plan.name,
    internshipPlanCode: plan.planCode,
    planCode: plan.planCode,
    plan: getPublicPlan(plan),
    durationMonths: plan.durationMonths,
    durationDays: plan.durationDays,
    amount: plan.amount,
    amountInPaise: plan.amountInPaise,
    currency: plan.currency,
    startPreference,
    internshipStatus: "payment-pending",
    paymentStatus: "pending",
    paymentVerified: false,
    pricingAuthoritative: true,
    mainAdminApproved: true,
    assessmentPassed: true,
    selectionWindowStartedAt:
      selection.startedAt,
    selectionDeadlineAt:
      selection.deadlineAt,
    selectionRemainingSeconds:
      selection.remainingSeconds,
    selectionWindowExpired:
      selection.expired,
    selectionWindowHours:
      INTERNSHIP_FLOW_LIMITS.PLAN_SELECTION_HOURS,
    checkoutDurationMinutes:
      INTERNSHIP_FLOW_LIMITS.CHECKOUT_MINUTES,
    checkoutCreatedAt:
      checkout.createdAt,
    checkoutExpiresAt:
      checkout.expiresAt,
    checkoutRemainingSeconds:
      checkout.remainingSeconds,
    checkoutExpired:
      checkout.expired,
    existingOrderId:
      existingOrderId || null,
    canResumeCheckout,
    paymentAttempt:
      canResumeCheckout
        ? "resume-existing-order"
        : "continue",
    studentOpsApprovalStatus: "pending",
    operationsApprovalRequired: false,
    operationsApprovalRequiredAfterPayment: true,
    administrativeReviewRequired: false,
    dashboardStatus: "locked",
    dashboardLoginEnabled: false,
    dashboardActivationAllowed: false,
    initialCredentialsExpiryDays:
      INTERNSHIP_FLOW_LIMITS.INITIAL_CREDENTIALS_DAYS,
    nextStep: "PAYMENT",
  };
}

function getServiceFailureStatus(
  code: string,
): number {
  const normalized =
    code.toUpperCase();

  if (
    normalized.includes("INTERNAL_SERVER") ||
    normalized.includes("CONFIGURATION_MISSING") ||
    normalized.includes("CONFIGURATION_MISMATCH")
  ) {
    return 500;
  }

  if (
    normalized.includes("NOT_FOUND")
  ) {
    return 404;
  }

  if (
    normalized.includes("AUTH_REQUIRED") ||
    normalized.includes("INVALID_SESSION")
  ) {
    return 401;
  }

  if (
    normalized.includes("WINDOW_EXPIRED") ||
    normalized.includes("SESSION_EXPIRED")
  ) {
    return 410;
  }

  if (
    normalized.includes("CONFLICT") ||
    normalized.includes("RECONCILIATION") ||
    normalized.includes("ALREADY") ||
    normalized.includes("STATE") ||
    normalized.includes("VERSION_UNAVAILABLE")
  ) {
    return 409;
  }

  if (
    normalized.includes("APPROVAL") ||
    normalized.includes("NOT_APPROVED") ||
    normalized.includes("ASSESSMENT") ||
    normalized.includes("NOT_ALLOWED") ||
    normalized.includes("NOT_AVAILABLE") ||
    normalized.includes("NOT_ELIGIBLE") ||
    normalized.includes("LOCKED")
  ) {
    return 403;
  }

  if (
    normalized.includes("INVALID") ||
    normalized.includes("REQUIRED")
  ) {
    return 400;
  }

  return 422;
}

function handleApiError(
  error: unknown,
  requestId: string,
  operation: "POST" | "DELETE",
) {
  if (
    error instanceof InternshipSelectionApiError
  ) {
    return failure(
      error.code,
      error.message,
      error.statusCode,
      requestId,
      error.data,
    );
  }

  if (
    isRecord(error) &&
    error.code === 11000
  ) {
    return failure(
      "DATABASE_CONFLICT",
      "Your internship record changed. Refresh and try again.",
      409,
      requestId,
    );
  }

  if (
    error instanceof Error &&
    error.name === "ValidationError"
  ) {
    return failure(
      "DATABASE_VALIDATION_FAILED",
      "The internship request could not be validated.",
      422,
      requestId,
    );
  }

  if (
    error instanceof Error &&
    (
      error.name === "MongoServerSelectionError" ||
      error.name === "MongoNetworkError" ||
      error.name === "MongooseServerSelectionError"
    )
  ) {
    return failure(
      "SERVICE_TEMPORARILY_UNAVAILABLE",
      "The internship service is temporarily unavailable. Please try again.",
      503,
      requestId,
    );
  }

  console.error(
    "[STUDENT_INTERNSHIP_SELECTION_API]",
    {
      requestId,
      operation,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
    },
  );

  return failure(
    "INTERNAL_SERVER_ERROR",
    operation === "DELETE"
      ? "Unable to expire the internship selection session right now."
      : "Unable to select this internship right now.",
    500,
    requestId,
  );
}

export async function POST(
  request: NextRequest,
) {
  const requestId =
    getRequestId();

  try {
    assertTrustedOrigin(request);

    const authenticated =
      await authenticateMainStudent(
        request,
      );

    const body =
      await parseBody(request);

    const input =
      validateSelectionBody(body);

    const plan =
      getInternshipPlan(
        input.planCode,
      );

    if (!plan) {
      throw new InternshipSelectionApiError(
        "PLAN_NOT_AVAILABLE",
        "The selected internship plan is unavailable.",
        400,
      );
    }

    await connectDB();

    const student =
      await findMainStudent(
        authenticated.userId,
      );

    const now =
      new Date();

    assertStudentAccountAvailable(
      student,
      now,
    );

    assertMainAdminApproval(
      student,
      now,
    );

    await assertAssessmentPassed(student);

    assertStudentLifecycleAvailable(
      student,
    );

    assertSelectionWindow(
      student,
      now,
    );

    assertNoCapturedPayment(
      student,
    );

    await assertPaymentLedgerAvailable(student);

    const internship =
      await findInternship(
        input.internshipId,
      );

    assertInternshipAvailable(
      internship,
      now,
    );

    assertInternshipPlanConfiguration(
      internship,
      plan,
    );

    const track =
      resolveAuthorizedTrack(
        student,
        internship,
        input.requestedTrack,
      );

    const existingOrderId =
      cleanString(
        student.razorpayOrderId,
        200,
      );

    const existingPlanCode =
      getExistingPlanCode(
        student,
      );

    const existingTrack =
      cleanString(
        student.internshipTrack,
        MAX_TRACK_LENGTH,
      );

    const existingStartPreference =
      cleanString(
        student.startPreference,
        MAX_START_PREFERENCE_LENGTH,
      );

    const startPreference =
      body.startPreference === undefined
        ? existingStartPreference
        : input.startPreference;

    const sameSelection =
      existingPlanCode ===
        plan.planCode &&
      Boolean(existingTrack) &&
      normalizeDomain(existingTrack) ===
        normalizeDomain(track) &&
      existingStartPreference ===
        startPreference;

    if (existingOrderId) {
      const checkout =
        getInternshipCheckoutWindow(
          student,
          now,
        );

      if (
        !sameSelection ||
        !checkout.valid ||
        checkout.expired ||
        normalizeStatus(
          student.paymentStatus,
        ) !== "pending"
      ) {
        throw new InternshipSelectionApiError(
          "PAYMENT_ORDER_REQUIRES_RECONCILIATION",
          "An existing Razorpay order must be reconciled before changing or restarting your internship selection.",
          409,
          {
            existingOrderId,
            existingPlan:
              existingPlanCode || null,
            existingTrack:
              existingTrack || null,
            checkoutExpiresAt:
              checkout.expiresAt,
            checkoutRemainingSeconds:
              checkout.remainingSeconds,
            checkoutExpired:
              checkout.expired,
            reconciliationRequired: true,
            dashboardStatus: "locked",
            dashboardLoginEnabled: false,
          },
        );
      }

      const storedDateOfBirth =
        safeDate(student.dateOfBirth);

      if (!storedDateOfBirth) {
        throw new InternshipSelectionApiError(
          "STUDENT_PROFILE_REVIEW_REQUIRED",
          "Your existing payment requires student profile verification.",
          409,
        );
      }

      await ensureStudentDateOfBirth(
        student,
        input.dateOfBirth,
      );

      const readiness =
        await getInternshipPaymentReadiness(
          student.studentId,
        );

      if (
        !readiness.success ||
        !readiness.data ||
        readiness.data.canResumeCheckout !== true ||
        readiness.data.reconciliationRequired === true
      ) {
        throw new InternshipSelectionApiError(
          "PAYMENT_ORDER_REQUIRES_RECONCILIATION",
          "Your existing payment order cannot be resumed until its status is verified.",
          409,
        );
      }

      const latestStudent =
        await findMainStudent(
          authenticated.userId,
        );

      const latestNow =
        new Date();

      assertStudentAccountAvailable(
        latestStudent,
        latestNow,
      );

      assertMainAdminApproval(
        latestStudent,
        latestNow,
      );

      await assertAssessmentPassed(
        latestStudent,
      );

      assertStudentLifecycleAvailable(
        latestStudent,
      );

      assertSelectionWindow(
        latestStudent,
        latestNow,
      );

      assertNoCapturedPayment(
        latestStudent,
      );

      await assertPaymentLedgerAvailable(latestStudent);

      const latestCheckout =
        getInternshipCheckoutWindow(
          latestStudent,
          latestNow,
        );

      if (
        latestStudent.razorpayOrderId !==
          existingOrderId ||
        getExistingPlanCode(latestStudent) !==
          plan.planCode ||
        normalizeDomain(
          latestStudent.internshipTrack,
        ) !== normalizeDomain(track) ||
        finiteNumber(
          latestStudent.paymentAmount,
        ) !== plan.amount ||
        normalizeCurrency(
          latestStudent.paymentCurrency,
        ) !== plan.currency ||
        normalizeStatus(
          latestStudent.paymentStatus,
        ) !== "pending" ||
        !latestCheckout.valid ||
        latestCheckout.expired
      ) {
        throw new InternshipSelectionApiError(
          "PAYMENT_CHECKOUT_CONFLICT",
          "Your payment checkout changed. Refresh and check your payment status.",
          409,
        );
      }

      return success(
        "INTERNSHIP_SELECTION_EXISTS",
        "Your internship selection is already saved. Continue with your existing payment attempt.",
        {
          ...buildSelectionResponse(
            latestStudent,
            input.internshipId,
            plan,
            track,
            startPreference,
            latestNow,
          ),
          idempotent: true,
          canResumeExistingPayment: true,
        },
        requestId,
      );
    }

    await ensureStudentDateOfBirth(
      student,
      input.dateOfBirth,
    );

    const refreshedStudent =
      await findMainStudent(
        authenticated.userId,
      );

    const refreshedNow =
      new Date();

    assertStudentAccountAvailable(
      refreshedStudent,
      refreshedNow,
    );

    assertMainAdminApproval(
      refreshedStudent,
      refreshedNow,
    );

    await assertAssessmentPassed(
      refreshedStudent,
    );

    assertStudentLifecycleAvailable(
      refreshedStudent,
    );

    assertSelectionWindow(
      refreshedStudent,
      refreshedNow,
    );

    assertNoCapturedPayment(
      refreshedStudent,
    );

    await assertPaymentLedgerAvailable(refreshedStudent);

    if (
      cleanString(
        refreshedStudent.razorpayOrderId,
        200,
      )
    ) {
      throw new InternshipSelectionApiError(
        "PAYMENT_ORDER_ALREADY_CREATED",
        "A payment order was recently created. Refresh and continue with your existing payment.",
        409,
      );
    }

    const refreshedInternship =
      await findInternship(
        input.internshipId,
      );

    assertInternshipAvailable(
      refreshedInternship,
      refreshedNow,
    );

    assertInternshipPlanConfiguration(
      refreshedInternship,
      plan,
    );

    const authorizedTrack =
      resolveAuthorizedTrack(
        refreshedStudent,
        refreshedInternship,
        input.requestedTrack,
      );

    if (
      normalizeDomain(authorizedTrack) !==
      normalizeDomain(track)
    ) {
      throw new InternshipSelectionApiError(
        "INTERNSHIP_CONFIGURATION_CHANGED",
        "The internship configuration changed. Refresh and select your plan again.",
        409,
      );
    }

    assertSelectionWindow(refreshedStudent, new Date());
    const result =
      await selectInternship({
        studentId:
          refreshedStudent.studentId,
        plan:
          plan.planCode,
        track:
          authorizedTrack,
        startPreference,
      });

    if (!result.success) {
      const code =
        cleanString(
          result.code,
          100,
        ) ||
        "INTERNSHIP_SELECTION_FAILED";

      throw new InternshipSelectionApiError(
        code,
        cleanString(
          result.message,
          500,
        ) ||
          "Internship selection could not be completed.",
        getServiceFailureStatus(code),
      );
    }

    const selectedStudent =
      await findMainStudent(
        authenticated.userId,
      );

    const selectedNow =
      new Date();

    assertStudentAccountAvailable(
      selectedStudent,
      selectedNow,
    );

    assertMainAdminApproval(
      selectedStudent,
      selectedNow,
    );

    await assertAssessmentPassed(
      selectedStudent,
    );

    assertStudentLifecycleAvailable(
      selectedStudent,
    );

    assertSelectionWindow(
      selectedStudent,
      selectedNow,
    );

    assertNoCapturedPayment(
      selectedStudent,
    );

    await assertPaymentLedgerAvailable(selectedStudent);

    const selectedPlanCode =
      getExistingPlanCode(
        selectedStudent,
      );

    if (
      selectedPlanCode !== plan.planCode ||
      normalizeDomain(
        selectedStudent.internshipTrack,
      ) !== normalizeDomain(
        authorizedTrack,
      ) ||
      finiteNumber(
        selectedStudent.internshipDurationMonths,
      ) !== plan.durationMonths ||
      finiteNumber(
        selectedStudent.internshipDurationDays,
      ) !== plan.durationDays ||
      finiteNumber(
        selectedStudent.paymentAmount,
      ) !== plan.amount ||
      normalizeCurrency(
        selectedStudent.paymentCurrency,
      ) !== plan.currency ||
      normalizeStatus(
        selectedStudent.paymentStatus,
      ) !== "pending" ||
      normalizeStatus(
        selectedStudent.internshipStatus,
      ) !== "payment-pending"
    ) {
      throw new InternshipSelectionApiError(
        "INTERNSHIP_SELECTION_STATE_CONFLICT",
        "Your internship selection changed. Refresh and check your internship status.",
        409,
      );
    }

    const paymentReadiness =
      await getInternshipPaymentReadiness(
        selectedStudent.studentId,
      );

    if (
      !paymentReadiness.success ||
      !paymentReadiness.data
    ) {
      throw new InternshipSelectionApiError(
        "PAYMENT_READINESS_UNAVAILABLE",
        "Your selection was saved, but payment readiness could not be verified. Refresh and check your internship status.",
        409,
      );
    }

    if (
      paymentReadiness.data.reconciliationRequired === true
    ) {
      throw new InternshipSelectionApiError(
        "PAYMENT_RECONCILIATION_REQUIRED",
        "Your internship selection requires payment reconciliation before continuing.",
        409,
      );
    }

    if (
      paymentReadiness.data.ready !== true &&
      paymentReadiness.data.canResumeCheckout !== true
    ) {
      throw new InternshipSelectionApiError(
        paymentReadiness.data.reasonCode ||
          "PAYMENT_NOT_READY",
        paymentReadiness.data.reason ||
          "Your internship payment is not ready.",
        409,
      );
    }

    const resultData =
      asRecord(result.data);

    const idempotent =
      resultData.idempotent === true ||
      result.code === "INTERNSHIP_ALREADY_SELECTED";

    return success(
      idempotent
        ? "INTERNSHIP_SELECTION_EXISTS"
        : "INTERNSHIP_SELECTED",
      idempotent
        ? "Your internship selection is already saved. Continue to secure payment."
        : "Internship selected successfully. Continue to secure payment.",
      {
        ...buildSelectionResponse(
          selectedStudent,
          input.internshipId,
          plan,
          authorizedTrack,
          startPreference,
          selectedNow,
        ),
        paymentReady:
          paymentReadiness.data.ready,
        canResumeCheckout:
          paymentReadiness.data.canResumeCheckout === true,
        reconciliationRequired: false,
        idempotent,
      },
      requestId,
    );
  } catch (error) {
    return handleApiError(
      error,
      requestId,
      "POST",
    );
  }
}

export async function DELETE(
  request: NextRequest,
) {
  const requestId =
    getRequestId();

  try {
    assertTrustedOrigin(request);

    const authenticated =
      await authenticateMainStudent(
        request,
      );

    await connectDB();

    const student =
      await findMainStudent(
        authenticated.userId,
      );

    const now =
      new Date();

    assertStudentAccountAvailable(
      student,
      now,
    );

    assertMainAdminApproval(
      student,
      now,
    );

    await assertAssessmentPassed(
      student,
    );

    assertStudentLifecycleAvailable(
      student,
    );

    assertNoCapturedPayment(
      student,
    );

    await assertPaymentLedgerAvailable(student);

    const existingOrderId =
      cleanString(
        student.razorpayOrderId,
        200,
      );

    if (existingOrderId) {
      throw new InternshipSelectionApiError(
        "PAYMENT_ORDER_REQUIRES_RECONCILIATION",
        "Your existing Razorpay order must be reconciled before the internship selection can be expired.",
        409,
        {
          existingOrderId,
          reconciliationRequired: true,
          dashboardStatus: "locked",
          dashboardLoginEnabled: false,
        },
      );
    }

    const selection =
      getInternshipSelectionWindow(
        student,
        now,
      );

    if (
      student.internshipSelectionWindowExpired === true
    ) {
      return success(
        "INTERNSHIP_SELECTION_ALREADY_EXPIRED",
        "Your internship selection session is already expired.",
        {
          expired: true,
          selectionWindowExpired: true,
          selectionDeadlineAt:
            selection.deadlineAt,
          selectionRemainingSeconds: 0,
          dashboardStatus: "locked",
          dashboardLoginEnabled: false,
          idempotent: true,
        },
        requestId,
      );
    }

    if (
      !selection.valid ||
      !selection.startedAt ||
      !selection.deadlineAt
    ) {
      throw new InternshipSelectionApiError(
        "SELECTION_WINDOW_UNAVAILABLE",
        "Your internship selection window requires administrative review.",
        409,
      );
    }

    if (!selection.expired) {
      throw new InternshipSelectionApiError(
        "INTERNSHIP_SELECTION_WINDOW_ACTIVE",
        "Your internship selection window is still active and cannot be expired prematurely.",
        409,
        {
          expired: false,
          selectionDeadlineAt:
            selection.deadlineAt,
          selectionRemainingSeconds:
            selection.remainingSeconds,
        },
      );
    }

    const result =
      await abandonInternshipSelection({
        studentId: student.studentId,
      });

    if (!result.success) {
      const code =
        cleanString(
          result.code,
          100,
        ) ||
        "INTERNSHIP_SELECTION_ABANDON_FAILED";

      throw new InternshipSelectionApiError(
        code,
        cleanString(
          result.message,
          500,
        ) ||
          "The internship selection session could not be expired.",
        getServiceFailureStatus(code),
      );
    }

    const latestStudent =
      await findMainStudent(
        authenticated.userId,
      );

    if (
      cleanString(
        latestStudent.razorpayOrderId,
        200,
      ) ||
      cleanString(
        latestStudent.razorpayPaymentId,
        200,
      ) ||
      TERMINAL_PAYMENT_STATUSES.has(
        normalizeStatus(
          latestStudent.paymentStatus,
        ),
      ) ||
      safeDate(
        latestStudent.paymentVerifiedAt,
      )
    ) {
      throw new InternshipSelectionApiError(
        "INTERNSHIP_SELECTION_EXPIRE_CONFLICT",
        "Payment activity was detected while finalizing the selection. Check your payment status.",
        409,
      );
    }

    if (
      latestStudent.internshipSelectionWindowExpired !== true
    ) {
      throw new InternshipSelectionApiError(
        "INTERNSHIP_EXPIRY_NOT_CONFIRMED",
        "The selection expiry could not be confirmed. Refresh and try again.",
        409,
      );
    }

    return success(
      "INTERNSHIP_SELECTION_EXPIRED",
      "Your internship selection session has expired successfully.",
      {
        expired: true,
        selectionWindowExpired: true,
        selectionDeadlineAt:
          selection.deadlineAt,
        selectionRemainingSeconds: 0,
        paymentStatus:
          normalizeStatus(
            latestStudent.paymentStatus,
          ) || "unpaid",
        dashboardStatus: "locked",
        dashboardLoginEnabled: false,
        reconciliationRequired: false,
        idempotent: false,
        nextStep: "CONTACT_SUPPORT",
      },
      requestId,
    );
  } catch (error) {
    return handleApiError(
      error,
      requestId,
      "DELETE",
    );
  }
}

function methodNotAllowed() {
  return json(
    {
      success: false,
      code: "METHOD_NOT_ALLOWED",
      message:
        "Use POST to select an internship or DELETE to finalize an expired selection.",
    },
    405,
    getRequestId(),
    {
      Allow: ALLOWED_METHODS,
    },
  );
}

export async function GET() {
  return methodNotAllowed();
}

export async function PUT() {
  return methodNotAllowed();
}

export async function PATCH() {
  return methodNotAllowed();
}

export async function HEAD() {
  return new NextResponse(
    null,
    {
      status: 204,
      headers: {
        ...RESPONSE_HEADERS,
        Allow: ALLOWED_METHODS,
        "X-Request-Id":
          getRequestId(),
      },
    },
  );
}

export async function OPTIONS(
  request: NextRequest,
) {
  const requestId =
    getRequestId();

  const origin =
    request.headers.get("origin");

  if (
    origin &&
    !isTrustedOrigin(request)
  ) {
    return failure(
      "UNTRUSTED_ORIGIN",
      "Request origin could not be verified.",
      403,
      requestId,
    );
  }

  const headers: Record<string, string> = {
    ...RESPONSE_HEADERS,
    Allow: ALLOWED_METHODS,
    "X-Request-Id": requestId,
  };

  if (
    origin &&
    isTrustedOrigin(request)
  ) {
    headers["Access-Control-Allow-Origin"] =
      origin;

    headers["Access-Control-Allow-Credentials"] =
      "true";

    headers["Access-Control-Allow-Methods"] =
      ALLOWED_METHODS;

    headers["Access-Control-Allow-Headers"] =
      "Content-Type";

    headers["Access-Control-Max-Age"] =
      "600";
  }

  return new NextResponse(
    null,
    {
      status: 204,
      headers,
    },
  );
}