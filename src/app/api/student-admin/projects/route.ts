import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import mongoose, { type Model } from "mongoose";
import connectDB, { connectStudentDB } from "@/lib/db";
import Internship from "@/models/Internship";
import Payment, {
  getPaymentPlanConfig,
  normalizePaymentPlanCode,
  hasVerifiedPaymentEvidence,
  requiresPaymentReconciliation,
  type IPayment,
} from "@/models/Payment";
import { getStudentOperationsModel } from "@/models/StudentOperations";
import {
  requireStudentAdminPermissions,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
  type AuthenticatedStudentAdmin,
} from "@/lib/student-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_BODY_BYTES = 64 * 1024;
const MAX_SEARCH_LENGTH = 120;
const MAX_LIMIT = 100;
const MAX_PAGE = 10000;
const MAX_TITLE_LENGTH = 140;
const MAX_DESCRIPTION_LENGTH = 1500;
const MAX_INSTRUCTIONS_LENGTH = 5000;
const MAX_FEEDBACK_LENGTH = 2000;
const MAX_ARCHIVE_SIZE = 100 * 1024 * 1024;
const MAX_REQUIREMENTS = 30;
const QUERY_TIMEOUT_MS = 15000;
const DAY_MS = 86400000;

const PROJECT_TYPES = ["Major", "Minor"] as const;

const PROJECT_STATUSES = [
  "draft",
  "published",
  "archived",
] as const;

const ASSIGNMENT_STATUSES = [
  "Not Started",
  "In Progress",
  "Submitted",
  "Under Review",
  "Approved",
  "Revision Required",
] as const;

const PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;

const PLAN_CONFIG = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    name: "1 Month",
    durationDays: 30,
    durationMonths: 1,
    amount: 499,
    amountInPaise: 49900,
    currency: "INR",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationDays: 90,
    durationMonths: 3,
    amount: 999,
    amountInPaise: 99900,
    currency: "INR",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationDays: 180,
    durationMonths: 6,
    amount: 1699,
    amountInPaise: 169900,
    currency: "INR",
  },
} as const;

const REVIEWABLE_STATUSES = [
  "Submitted",
  "Under Review",
] as const;

const ALLOWED_VIEWS = [
  "overview",
  "library",
  "projects",
  "assignments",
  "submissions",
] as const;

const ALLOWED_QUERY_FIELDS = new Set([
  "view",
  "section",
  "page",
  "limit",
  "search",
  "type",
  "kind",
  "status",
  "domain",
  "track",
  "planCode",
  "durationDays",
  "projectId",
  "studentId",
  "sortBy",
  "sortOrder",
]);
type ProjectType = (typeof PROJECT_TYPES)[number];

type ProjectStatus = (typeof PROJECT_STATUSES)[number];

type AssignmentStatus =
  (typeof ASSIGNMENT_STATUSES)[number];

type PlanCode = (typeof PLAN_CODES)[number];

type JsonRecord = Record<string, unknown>;

type DatabaseModel = Model<
  Record<string, unknown>
>;

type ProjectRecord = {
  _id: mongoose.Types.ObjectId;
  title: string;
  projectType: ProjectType;
  domain: string;
  domainKey?: string;
  description: string;
  instructions: string;
  requirements: string[];
  eligiblePlanCodes?: PlanCode[];
  archiveFileName: string;
  archiveSize: number;
  archiveObjectKey: string;
  archiveContentType: string;
  archiveVerifiedAt?: Date | null;
  archiveVerificationStatus?: string;
  status: ProjectStatus;
  createdBy: string;
  createdByEmail: string;
  updatedBy?: string;
  publishedBy?: string;
  archivedBy?: string;
  publishedAt?: Date | null;
  archivedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type AssignmentRecord = {
  _id: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  mainStudentId: string;
  studentOperationsId: mongoose.Types.ObjectId;
  studentName: string;
  studentEmail: string;
  studentId: string;
  dashboardStudentId: string;
  internshipTrack: string;
  projectTitle: string;
  projectType: ProjectType;
  planCode?: PlanCode;
  durationDays?: number;
  paymentRecordId?: string;
  paymentVerifiedAt?: Date | null;
  internshipStartedAt?: Date | null;
  internshipEndsAt?: Date | null;
  assignedBy: string;
  assignedByEmail: string;
  dueAt?: Date | null;
  status: AssignmentStatus;
  progressPercent: number;
  studentNote: string;
  submissionFileName: string;
  submissionObjectKey: string;
  submissionNote: string;
  submissionVerifiedAt?: Date | null;
  submissionVerificationStatus?: string;
  submittedAt?: Date | null;
  reviewFeedback: string;
  reviewedBy: string;
  reviewedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type ProjectModels = {
  Project: DatabaseModel;
  Assignment: DatabaseModel;
  Operations: DatabaseModel;
};

type EligibleEnrollment = {
  planCode: PlanCode;
  durationDays: number;
  startedAt: Date;
  endsAt: Date;
  paymentRecordId: string;
  paymentVerifiedAt: Date;
};

type Pagination = {
  page: number;
  limit: number;
  skip: number;
};

class RouteError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    message: string,
    status: number,
    code: string,
  ) {
    super(message);
    this.name = "RouteError";
    this.status = status;
    this.code = code;
  }
}

const assignmentIndexPromises = new WeakMap<
  object,
  Promise<void>
>();

function fail(
  message: string,
  status = 400,
  code = "INVALID_REQUEST",
): never {
  throw new RouteError(message, status, code);
}

function responseHeaders(requestId: string) {
  return {
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Authorization",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=()",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Request-Id": requestId,
  };
}

function json(
  requestId: string,
  data: unknown,
  status = 200,
) {
  return NextResponse.json(data, {
    status,
    headers: responseHeaders(requestId),
  });
}

function success(
  requestId: string,
  message: string,
  data: unknown,
  status = 200,
) {
  return json(
    requestId,
    {
      success: true,
      message,
      data,
      requestId,
    },
    status,
  );
}

function recordOf(value: unknown): JsonRecord | null {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    return null;
  }

  return value as JsonRecord;
}

function clean(
  value: unknown,
  maxLength = 200,
): string {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLength);
}

function validatedText(
  value: unknown,
  field: string,
  maxLength: number,
  minLength = 0,
): string {
  if (value === undefined && minLength === 0) {
    return "";
  }

  if (typeof value !== "string") {
    fail(`${field} must be a string.`);
  }

  const normalized = value.trim();

  if (
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(
      normalized,
    )
  ) {
    fail(`${field} contains unsupported characters.`);
  }

  if (
    normalized.length < minLength ||
    normalized.length > maxLength
  ) {
    fail(
      `${field} must contain between ${minLength} and ${maxLength} characters.`,
    );
  }

  return normalized;
}

function normalizedDomain(value: unknown): string {
  return clean(value, 200)
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizedStatus(value: unknown): string {
  return clean(value, 100)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function objectId(
  value: unknown,
  field: string,
): string {
  const id = clean(value, 80);

  if (!/^[a-fA-F0-9]{24}$/.test(id)) {
    fail(
      `A valid ${field} is required.`,
      400,
      "INVALID_OBJECT_ID",
    );
  }

  return id;
}

function dateOf(value: unknown): Date | null {
  if (
    !(value instanceof Date) &&
    typeof value !== "string"
  ) {
    return null;
  }

  const date =
    value instanceof Date
      ? value
      : new Date(value);

  return Number.isFinite(date.getTime())
    ? date
    : null;
}

function iso(value: unknown): string | null {
  return dateOf(value)?.toISOString() ?? null;
}

function finiteNumber(
  value: unknown,
): number | null {
  return typeof value === "number" &&
    Number.isFinite(value)
    ? value
    : null;
}

function integer(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    fail(
      `${field} must be an integer between ${minimum} and ${maximum}.`,
    );
  }

  return value;
}

function planCodeOf(
  value: unknown,
): PlanCode | null {
  const code = normalizePaymentPlanCode(value);

  if (
    code &&
    PLAN_CODES.includes(code as PlanCode)
  ) {
    return code as PlanCode;
  }

  return null;
}

function requirePlanCode(
  value: unknown,
): PlanCode {
  const code = planCodeOf(value);

  if (!code) {
    fail(
      "Select a valid 30, 90 or 180-day internship plan.",
      400,
      "INVALID_PLAN",
    );
  }

  return code;
}

function parsePlanCodes(
  value: unknown,
): PlanCode[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > PLAN_CODES.length
  ) {
    fail(
      "Select at least one valid internship plan.",
      400,
      "INVALID_ELIGIBLE_PLANS",
    );
  }

  const codes = value.map(requirePlanCode);

  if (new Set(codes).size !== codes.length) {
    fail(
      "Duplicate internship plans are not allowed.",
      400,
      "DUPLICATE_PLAN",
    );
  }

  return codes;
}

function storedPlanCodes(
  value: unknown,
): PlanCode[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return [
    ...new Set(
      value
        .map(planCodeOf)
        .filter(
          (code): code is PlanCode =>
            code !== null,
        ),
    ),
  ];
}

function projectTypeOf(
  value: unknown,
): ProjectType {
  const type = validatedText(
    value,
    "Project type",
    20,
    1,
  );

  if (
    !PROJECT_TYPES.includes(type as ProjectType)
  ) {
    fail(
      "Project type must be Major or Minor.",
      400,
      "INVALID_PROJECT_TYPE",
    );
  }

  return type as ProjectType;
}

function requirementsOf(
  value: unknown,
): string[] {
  if (value === undefined) {
    return [];
  }

  if (
    !Array.isArray(value) ||
    value.length > MAX_REQUIREMENTS
  ) {
    fail(
      `Requirements must contain no more than ${MAX_REQUIREMENTS} entries.`,
      400,
      "INVALID_REQUIREMENTS",
    );
  }

  return [
    ...new Set(
      value.map((item) =>
        validatedText(
          item,
          "Project requirement",
          300,
          1,
        ),
      ),
    ),
  ];
}

function zipFileName(
  value: unknown,
): string {
  const name = validatedText(
    value,
    "Archive file name",
    180,
  );

  if (!name) {
    return "";
  }

  if (
    !name.toLowerCase().endsWith(".zip") ||
    /[/\\:\u0000-\u001F]/.test(name) ||
    name.includes("..") ||
    name.startsWith(".")
  ) {
    fail(
      "A valid ZIP archive file name is required.",
      400,
      "INVALID_ARCHIVE_NAME",
    );
  }

  return name;
}

function assertAllowedFields(
  value: JsonRecord,
  allowed: readonly string[],
) {
  const fields = new Set(allowed);

  for (const key of Object.keys(value)) {
    if (!fields.has(key)) {
      fail(
        `Unsupported request field: ${key.slice(0, 80)}.`,
        400,
        "UNSUPPORTED_FIELD",
      );
    }
  }
}

function trustedOrigins(): Set<string> {
  const origins = new Set<string>();

  const values = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.INVITATION_PUBLIC_ORIGIN,
  ];

  for (const value of values) {
    if (!value) {
      continue;
    }

    try {
      const url = new URL(value);

      if (
        url.protocol === "https:" ||
        process.env.NODE_ENV !== "production"
      ) {
        origins.add(url.origin);
      }
    } catch {
      continue;
    }
  }

  return origins;
}

function assertTrustedOrigin(
  request: NextRequest,
) {
  const fetchSite = request.headers
    .get("sec-fetch-site")
    ?.toLowerCase();

  if (fetchSite === "cross-site") {
    fail(
      "Cross-origin requests are not allowed.",
      403,
      "INVALID_ORIGIN",
    );
  }

  const origin = request.headers.get("origin");

  if (!origin || origin === "null") {
    fail(
      "A trusted request origin is required.",
      403,
      "ORIGIN_REQUIRED",
    );
  }

  let parsed: URL;

  try {
    parsed = new URL(origin);
  } catch {
    fail(
      "Invalid request origin.",
      403,
      "INVALID_ORIGIN",
    );
  }

  if (trustedOrigins().has(parsed.origin)) {
    return;
  }

  if (
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(
      parsed.hostname,
    ) &&
    parsed.origin === new URL(request.url).origin
  ) {
    return;
  }

  fail(
    "Request origin is not authorized.",
    403,
    "INVALID_ORIGIN",
  );
}

async function readJson(
  request: NextRequest,
): Promise<JsonRecord> {
  const contentType = (
    request.headers.get("content-type") ?? ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (contentType !== "application/json") {
    fail(
      "Content-Type must be application/json.",
      415,
      "INVALID_CONTENT_TYPE",
    );
  }

  const length = request.headers.get(
    "content-length",
  );

  if (length !== null) {
    if (!/^\d+$/.test(length)) {
      fail(
        "Invalid Content-Length header.",
        400,
        "INVALID_CONTENT_LENGTH",
      );
    }

    if (Number(length) > MAX_BODY_BYTES) {
      fail(
        "Request body is too large.",
        413,
        "PAYLOAD_TOO_LARGE",
      );
    }
  }

  if (!request.body) {
    fail(
      "Request body is required.",
      400,
      "BODY_REQUIRED",
    );
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];

  let total = 0;

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) {
        break;
      }

      if (!result.value) {
        continue;
      }

      total += result.value.byteLength;

      if (total > MAX_BODY_BYTES) {
        await reader.cancel();

        fail(
          "Request body is too large.",
          413,
          "PAYLOAD_TOO_LARGE",
        );
      }

      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(
      Buffer.concat(chunks).toString("utf8"),
    );
  } catch {
    fail(
      "Request body must contain valid JSON.",
      400,
      "INVALID_JSON",
    );
  }

  const record = recordOf(parsed);

  if (!record) {
    fail(
      "A JSON object is required.",
      400,
      "INVALID_BODY",
    );
  }

  return record;
}

async function authenticate(
  request: NextRequest,
): Promise<AuthenticatedStudentAdmin> {
  return requireStudentAdminPermissions(
    request,
    ["internships", "manageInternshipProjects"],
  );
}

function actorId(
  actor: AuthenticatedStudentAdmin,
): string {
  const id = clean(
    actor.adminId || actor.identifier || actor.id,
    150,
  );

  if (!id) {
    fail(
      "Administrator identity is unavailable.",
      403,
      "INVALID_ADMIN_IDENTITY",
    );
  }

  return id;
}

function permissionsOf(
  actor: AuthenticatedStudentAdmin,
) {
  return {
    ...actor.effectivePermissions,
  };
}

function viewerOf(
  actor: AuthenticatedStudentAdmin,
) {
  return {
    id: actor.id,
    identifier: actor.identifier,
    role: actor.role,
    adminRole: actor.adminRole,
    mainAdminApproved:
      actor.mainAdminApproved === true,
    effectivePermissions:
      permissionsOf(actor),
  };
}

function getErrorResponse(
  error: unknown,
  operation: string,
  requestId: string,
) {
  if (isStudentAdminAuthError(error)) {
    return createStudentAdminAuthErrorResponse(
      error,
      requestId,
    );
  }

  if (error instanceof RouteError) {
    return json(
      requestId,
      {
        success: false,
        message: error.message,
        code: error.code,
        requestId,
      },
      error.status,
    );
  }

  const details = error as {
    name?: unknown;
    code?: unknown;
    codeName?: unknown;
  } | null;

  const code = String(details?.code ?? "");

  console.error(
    "[STUDENT_ADMIN_PROJECTS]",
    {
      requestId,
      operation,
      name: clean(details?.name, 100),
      code,
      codeName: clean(
        details?.codeName,
        100,
      ),
    },
  );

  if (code === "11000") {
    return json(
      requestId,
      {
        success: false,
        message:
          "This project assignment already exists.",
        code: "PROJECT_DUPLICATE",
        requestId,
      },
      409,
    );
  }

  if (
    details?.name === "ValidationError" ||
    details?.name === "CastError" ||
    details?.name === "StrictModeError"
  ) {
    return json(
      requestId,
      {
        success: false,
        message:
          "Project data failed validation.",
        code: "PROJECT_VALIDATION_FAILED",
        requestId,
      },
      400,
    );
  }

  if (
    code === "50" ||
    details?.name ===
      "MongoServerSelectionError" ||
    details?.name === "MongoNetworkError"
  ) {
    return json(
      requestId,
      {
        success: false,
        message:
          "Project services are temporarily unavailable. Please try again.",
        code: "PROJECT_SERVICE_UNAVAILABLE",
        requestId,
      },
      503,
    );
  }

  return json(
    requestId,
    {
      success: false,
      message:
        "Unable to process the project request.",
      code: `PROJECT_${operation.toUpperCase()}_FAILED`,
      requestId,
    },
    500,
  );
}

function archiveMetadataAvailable(
  project: ProjectRecord,
): boolean {
  return (
    typeof project.archiveObjectKey ===
      "string" &&
    project.archiveObjectKey.trim().length >
      0 &&
    typeof project.archiveFileName ===
      "string" &&
    project.archiveFileName
      .toLowerCase()
      .endsWith(".zip") &&
    Number.isSafeInteger(
      project.archiveSize,
    ) &&
    project.archiveSize > 0 &&
    project.archiveSize <=
      MAX_ARCHIVE_SIZE
  );
}

function archiveVerified(
  project: ProjectRecord,
): boolean {
  const verifiedAt = dateOf(
    project.archiveVerifiedAt,
  );

  return (
    archiveMetadataAvailable(project) &&
    project.archiveVerificationStatus ===
      "verified" &&
    verifiedAt !== null &&
    verifiedAt.getTime() <= Date.now()
  );
}

function submissionVerified(
  assignment: AssignmentRecord,
): boolean {
  const verifiedAt = dateOf(
    assignment.submissionVerifiedAt,
  );

  const submittedAt = dateOf(
    assignment.submittedAt,
  );

  return (
    Boolean(
      assignment.submissionObjectKey,
    ) &&
    Boolean(
      assignment.submissionFileName,
    ) &&
    assignment.submissionVerificationStatus ===
      "verified" &&
    verifiedAt !== null &&
    submittedAt !== null &&
    verifiedAt.getTime() <= Date.now() &&
    verifiedAt.getTime() >=
      submittedAt.getTime()
  );
}

function serializeProject(
  project: ProjectRecord,
) {
  const plans = storedPlanCodes(
    project.eligiblePlanCodes,
  );

  return {
    id: String(project._id),
    title: clean(
      project.title,
      MAX_TITLE_LENGTH,
    ),
    projectType: project.projectType,
    domain: clean(project.domain, 100),
    description: clean(
      project.description,
      MAX_DESCRIPTION_LENGTH,
    ),
    instructions: clean(
      project.instructions,
      MAX_INSTRUCTIONS_LENGTH,
    ),
    requirements: Array.isArray(
      project.requirements,
    )
      ? project.requirements
          .slice(0, MAX_REQUIREMENTS)
          .map((item) =>
            clean(item, 300),
          )
          .filter(Boolean)
      : [],
    eligiblePlanCodes: plans,
    eligiblePlans: plans.map(
      (code) => PLAN_CONFIG[code],
    ),
    planConfigurationRequired:
      plans.length === 0,
    archiveFileName: clean(
      project.archiveFileName,
      180,
    ),
    archiveSize:
      finiteNumber(project.archiveSize) ??
      0,
    archiveAvailable:
      archiveMetadataAvailable(project),
    archiveVerified:
      archiveVerified(project),
    archiveVerifiedAt: iso(
      project.archiveVerifiedAt,
    ),
    archiveVerificationStatus:
      clean(
        project.archiveVerificationStatus,
        40,
      ) || "unverified",
    status: project.status,
    createdBy: clean(
      project.createdBy,
      150,
    ),
    updatedBy: clean(
      project.updatedBy,
      150,
    ),
    publishedBy: clean(
      project.publishedBy,
      150,
    ),
    archivedBy: clean(
      project.archivedBy,
      150,
    ),
    createdAt: iso(project.createdAt),
    updatedAt: iso(project.updatedAt),
    publishedAt: iso(
      project.publishedAt,
    ),
    archivedAt: iso(
      project.archivedAt,
    ),
    assignable:
      project.status === "published" &&
      plans.length > 0 &&
      archiveVerified(project),
  };
}

function serializeAssignment(
  item: AssignmentRecord,
) {
  const planCode = planCodeOf(
    item.planCode,
  );

  const dueAt = dateOf(item.dueAt);

  const progress =
    finiteNumber(item.progressPercent);

  const overdue =
    dueAt !== null &&
    dueAt.getTime() < Date.now() &&
    [
      "Not Started",
      "In Progress",
      "Revision Required",
    ].includes(item.status);

  return {
    id: String(item._id),
    projectId: String(item.projectId),
    mainStudentId: clean(
      item.mainStudentId,
      150,
    ),
    studentOperationsId: String(
      item.studentOperationsId,
    ),
    studentName: clean(
      item.studentName,
      150,
    ),
    studentEmail: clean(
      item.studentEmail,
      254,
    ),
    studentId: clean(
      item.studentId,
      100,
    ),
    dashboardStudentId: clean(
      item.dashboardStudentId,
      100,
    ),
    internshipTrack: clean(
      item.internshipTrack,
      200,
    ),
    projectTitle: clean(
      item.projectTitle,
      MAX_TITLE_LENGTH,
    ),
    projectType: item.projectType,
    planCode,
    internshipPlanCode: planCode,
    planName: planCode
      ? PLAN_CONFIG[planCode].name
      : null,
    durationDays:
      finiteNumber(item.durationDays),
    internshipDurationDays:
      finiteNumber(item.durationDays),
    internshipStartedAt: iso(
      item.internshipStartedAt,
    ),
    internshipEndsAt: iso(
      item.internshipEndsAt,
    ),
    paymentVerifiedAt: iso(
      item.paymentVerifiedAt,
    ),
    paymentEvidenceRecorded: Boolean(
      item.paymentRecordId &&
        dateOf(item.paymentVerifiedAt),
    ),
    dueAt: iso(item.dueAt),
    status: item.status,
    progressPercent:
      progress !== null &&
      progress >= 0 &&
      progress <= 100
        ? progress
        : null,
    studentNote: clean(
      item.studentNote,
      1500,
    ),
    submissionFileName: clean(
      item.submissionFileName,
      180,
    ),
    submissionAvailable: Boolean(
      item.submissionObjectKey &&
        item.submissionFileName,
    ),
    submissionVerified:
      submissionVerified(item),
    submissionVerifiedAt: iso(
      item.submissionVerifiedAt,
    ),
    submissionNote: clean(
      item.submissionNote,
      2000,
    ),
    submittedAt: iso(item.submittedAt),
    reviewFeedback: clean(
      item.reviewFeedback,
      MAX_FEEDBACK_LENGTH,
    ),
    reviewedBy: clean(
      item.reviewedBy,
      150,
    ),
    reviewedAt: iso(item.reviewedAt),
    assignedBy: clean(
      item.assignedBy,
      150,
    ),
    createdAt: iso(item.createdAt),
    updatedAt: iso(item.updatedAt),
    overdue,
    reviewable:
      REVIEWABLE_STATUSES.includes(
        item.status as
          (typeof REVIEWABLE_STATUSES)[number],
      ) &&
      submissionVerified(item),
  };
}

async function getModels(): Promise<ProjectModels> {
  const connection =
    await connectStudentDB();

  if (
    connection.readyState !== 1 ||
    !connection.db
  ) {
    fail(
      "Student Operations database is unavailable.",
      503,
      "DATABASE_UNAVAILABLE",
    );
  }

  const projectSchema =
    new mongoose.Schema(
      {
        title: {
          type: String,
          required: true,
          trim: true,
          maxlength:
            MAX_TITLE_LENGTH,
        },
        projectType: {
          type: String,
          enum: [...PROJECT_TYPES],
          required: true,
        },
        domain: {
          type: String,
          required: true,
          trim: true,
          maxlength: 100,
        },
        domainKey: {
          type: String,
          trim: true,
          maxlength: 200,
          default: "",
        },
        description: {
          type: String,
          trim: true,
          maxlength:
            MAX_DESCRIPTION_LENGTH,
          default: "",
        },
        instructions: {
          type: String,
          trim: true,
          maxlength:
            MAX_INSTRUCTIONS_LENGTH,
          default: "",
        },
        requirements: {
          type: [String],
          default: [],
          validate: {
            validator: (
              values: string[],
            ) =>
              values.length <=
                MAX_REQUIREMENTS &&
              values.every(
                (value) =>
                  typeof value ===
                    "string" &&
                  value.length <=
                    300,
              ),
            message:
              "Invalid project requirements.",
          },
        },
        eligiblePlanCodes: {
          type: [String],
          enum: [...PLAN_CODES],
          default: [],
          validate: {
            validator: (
              values: string[],
            ) =>
              values.length <= 3 &&
              new Set(values).size ===
                values.length,
            message:
              "Invalid eligible plans.",
          },
        },
        archiveFileName: {
          type: String,
          trim: true,
          maxlength: 180,
          default: "",
        },
        archiveSize: {
          type: Number,
          min: 0,
          max: MAX_ARCHIVE_SIZE,
          default: 0,
        },
        archiveObjectKey: {
          type: String,
          trim: true,
          maxlength: 500,
          default: "",
        },
        archiveContentType: {
          type: String,
          trim: true,
          maxlength: 100,
          default:
            "application/zip",
        },
        archiveVerifiedAt: {
          type: Date,
          default: null,
        },
        archiveVerificationStatus: {
          type: String,
          enum: [
            "unverified",
            "verified",
            "rejected",
          ],
          default: "unverified",
        },
        status: {
          type: String,
          enum: [
            ...PROJECT_STATUSES,
          ],
          default: "draft",
          index: true,
        },
        createdBy: {
          type: String,
          required: true,
          maxlength: 150,
        },
        createdByEmail: {
          type: String,
          trim: true,
          lowercase: true,
          maxlength: 254,
          default: "",
        },
        updatedBy: {
          type: String,
          maxlength: 150,
          default: "",
        },
        publishedBy: {
          type: String,
          maxlength: 150,
          default: "",
        },
        archivedBy: {
          type: String,
          maxlength: 150,
          default: "",
        },
        publishedAt: {
          type: Date,
          default: null,
        },
        archivedAt: {
          type: Date,
          default: null,
        },
      },
      {
        timestamps: true,
        strict: "throw",
        versionKey: false,
        collection:
          "project_templates",
        autoIndex:
          process.env.NODE_ENV !==
          "production",
      },
    );

  projectSchema.index({
    status: 1,
    projectType: 1,
    domain: 1,
    createdAt: -1,
  });

  projectSchema.index({
    title: "text",
    domain: "text",
    description: "text",
  });

  projectSchema.index({
    domainKey: 1,
    status: 1,
    updatedAt: -1,
  });

  projectSchema.index({
    eligiblePlanCodes: 1,
    status: 1,
    updatedAt: -1,
  });

  const assignmentSchema =
    new mongoose.Schema(
      {
        projectId: {
          type:
            mongoose.Schema.Types
              .ObjectId,
          required: true,
          index: true,
        },
        mainStudentId: {
          type: String,
          required: true,
          trim: true,
          maxlength: 150,
        },
        studentOperationsId: {
          type:
            mongoose.Schema.Types
              .ObjectId,
          required: true,
          index: true,
        },
        studentName: {
          type: String,
          required: true,
          trim: true,
          maxlength: 150,
        },
        studentEmail: {
          type: String,
          required: true,
          trim: true,
          lowercase: true,
          maxlength: 254,
        },
        studentId: {
          type: String,
          trim: true,
          uppercase: true,
          maxlength: 100,
          default: "",
        },
        dashboardStudentId: {
          type: String,
          trim: true,
          uppercase: true,
          maxlength: 100,
          default: "",
        },
        internshipTrack: {
          type: String,
          trim: true,
          maxlength: 200,
          default: "",
        },
        projectTitle: {
          type: String,
          required: true,
          maxlength:
            MAX_TITLE_LENGTH,
        },
        projectType: {
          type: String,
          enum: [...PROJECT_TYPES],
          required: true,
        },
        planCode: {
          type: String,
          enum: [...PLAN_CODES],
        },
        durationDays: {
          type: Number,
          enum: [30, 90, 180],
        },
        paymentRecordId: {
          type: String,
          maxlength: 150,
          default: "",
        },
        paymentVerifiedAt: {
          type: Date,
          default: null,
        },
        internshipStartedAt: {
          type: Date,
          default: null,
        },
        internshipEndsAt: {
          type: Date,
          default: null,
        },
        assignedBy: {
          type: String,
          required: true,
          maxlength: 150,
        },
        assignedByEmail: {
          type: String,
          trim: true,
          lowercase: true,
          maxlength: 254,
          default: "",
        },
        dueAt: {
          type: Date,
          default: null,
        },
        status: {
          type: String,
          enum: [
            ...ASSIGNMENT_STATUSES,
          ],
          default: "Not Started",
          index: true,
        },
        progressPercent: {
          type: Number,
          min: 0,
          max: 100,
          default: 0,
        },
        studentNote: {
          type: String,
          trim: true,
          maxlength: 1500,
          default: "",
        },
        submissionFileName: {
          type: String,
          trim: true,
          maxlength: 180,
          default: "",
        },
        submissionObjectKey: {
          type: String,
          trim: true,
          maxlength: 500,
          default: "",
        },
        submissionNote: {
          type: String,
          trim: true,
          maxlength: 2000,
          default: "",
        },
        submissionVerifiedAt: {
          type: Date,
          default: null,
        },
        submissionVerificationStatus: {
          type: String,
          enum: [
            "unverified",
            "verified",
            "rejected",
          ],
          default: "unverified",
        },
        submittedAt: {
          type: Date,
          default: null,
        },
        reviewFeedback: {
          type: String,
          trim: true,
          maxlength:
            MAX_FEEDBACK_LENGTH,
          default: "",
        },
        reviewedBy: {
          type: String,
          trim: true,
          maxlength: 150,
          default: "",
        },
        reviewedAt: {
          type: Date,
          default: null,
        },
      },
      {
        timestamps: true,
        strict: "throw",
        versionKey: false,
        collection:
          "project_assignments",
        autoIndex:
          process.env.NODE_ENV !==
          "production",
      },
    );

  assignmentSchema.index(
    {
      projectId: 1,
      mainStudentId: 1,
    },
    {
      unique: true,
      name:
        "unique_project_student_assignment",
    },
  );

  assignmentSchema.index({
    status: 1,
    updatedAt: -1,
  });

  assignmentSchema.index({
    mainStudentId: 1,
    status: 1,
    createdAt: -1,
  });

  assignmentSchema.index({
    planCode: 1,
    status: 1,
    updatedAt: -1,
  });

  assignmentSchema.index({
    dueAt: 1,
    status: 1,
  });

  const Project =
    (connection.models
      .ProjectTemplate as
      | DatabaseModel
      | undefined) ||
    connection.model<
      Record<string, unknown>
    >(
      "ProjectTemplate",
      projectSchema,
      "project_templates",
    );

  const Assignment =
    (connection.models
      .ProjectAssignment as
      | DatabaseModel
      | undefined) ||
    connection.model<
      Record<string, unknown>
    >(
      "ProjectAssignment",
      assignmentSchema,
      "project_assignments",
    );

  const Operations =
    await getStudentOperationsModel();

  return {
    Project,
    Assignment,
    Operations:
      Operations as unknown as DatabaseModel,
  };
}

async function ensureAssignmentIndex(
  Assignment: DatabaseModel,
) {
  const key = Assignment.collection;

  let promise =
    assignmentIndexPromises.get(key);

  if (!promise) {
    promise = Assignment.collection
      .createIndex(
        {
          projectId: 1,
          mainStudentId: 1,
        },
        {
          unique: true,
          name:
            "unique_project_student_assignment",
        },
      )
      .then(() => undefined);

    assignmentIndexPromises.set(
      key,
      promise,
    );
  }

  try {
    await promise;
  } catch {
    assignmentIndexPromises.delete(
      key,
    );

    fail(
      "Project assignment integrity index is unavailable. Contact the administrator.",
      503,
      "ASSIGNMENT_INDEX_UNAVAILABLE",
    );
  }
}

function parseQueryInteger(
  value: string | null,
  field: string,
  fallback: number,
  maximum: number,
): number {
  if (
    value === null ||
    value === ""
  ) {
    return fallback;
  }

  if (!/^\d+$/.test(value)) {
    fail(
      `${field} must be a positive integer.`,
      400,
      "INVALID_PAGINATION",
    );
  }

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number < 1 ||
    number > maximum
  ) {
    fail(
      `${field} must be between 1 and ${maximum}.`,
      400,
      "INVALID_PAGINATION",
    );
  }

  return number;
}

function parsePagination(
  url: URL,
): Pagination {
  const page = parseQueryInteger(
    url.searchParams.get("page"),
    "Page",
    1,
    MAX_PAGE,
  );

  const limit = parseQueryInteger(
    url.searchParams.get("limit"),
    "Limit",
    20,
    MAX_LIMIT,
  );

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

function paginationOf(
  pagination: Pagination,
  total: number,
) {
  const totalPages = Math.ceil(
    total / pagination.limit,
  );

  return {
    page: pagination.page,
    limit: pagination.limit,
    total,
    totalPages,
    hasMore:
      pagination.page < totalPages,
    hasNextPage:
      pagination.page < totalPages,
    hasPreviousPage:
      pagination.page > 1,
  };
}

function validateQuery(url: URL) {
  const seen = new Set<string>();

  for (const key of url.searchParams.keys()) {
    if (
      !ALLOWED_QUERY_FIELDS.has(key)
    ) {
      fail(
        `Unsupported query parameter: ${key.slice(0, 80)}.`,
        400,
        "INVALID_QUERY_PARAMETER",
      );
    }

    if (seen.has(key)) {
      fail(
        `Duplicate query parameter: ${key}.`,
        400,
        "DUPLICATE_QUERY_PARAMETER",
      );
    }

    seen.add(key);
  }
}

function queryText(
  url: URL,
  field: string,
  maxLength: number,
): string {
  return validatedText(
    url.searchParams.get(field) ??
      "",
    field,
    maxLength,
  );
}

function queryPlan(
  url: URL,
): PlanCode | null {
  const code = queryText(
    url,
    "planCode",
    40,
  );

  const duration = queryText(
    url,
    "durationDays",
    10,
  );

  let result: PlanCode | null =
    null;

  if (
    code &&
    code.toLowerCase() !== "all"
  ) {
    result = requirePlanCode(code);
  }

  if (
    duration &&
    duration.toLowerCase() !== "all"
  ) {
    const matchingPlan =
      PLAN_CODES.find(
        (item) =>
          String(
            PLAN_CONFIG[item]
              .durationDays,
          ) === duration,
      );

    if (!matchingPlan) {
      fail(
        "Duration must be 30, 90 or 180 days.",
        400,
        "INVALID_DURATION",
      );
    }

    if (
      result &&
      result !== matchingPlan
    ) {
      fail(
        "Plan and duration do not match.",
        400,
        "PLAN_DURATION_MISMATCH",
      );
    }

    result = matchingPlan;
  }

  return result;
}

function querySort(
  url: URL,
  assignmentView: boolean,
): Record<string, 1 | -1> {
  const sortBy =
    queryText(url, "sortBy", 40) ||
    "updatedAt";

  const sortOrder =
    queryText(
      url,
      "sortOrder",
      10,
    ).toLowerCase() || "desc";

  const allowed = assignmentView
    ? [
        "createdAt",
        "updatedAt",
        "dueAt",
        "submittedAt",
        "studentName",
      ]
    : [
        "createdAt",
        "updatedAt",
        "title",
        "publishedAt",
      ];

  if (
    !allowed.includes(sortBy) ||
    !["asc", "desc"].includes(
      sortOrder,
    )
  ) {
    fail(
      "Invalid project sorting options.",
      400,
      "INVALID_SORT",
    );
  }

  const direction: 1 | -1 =
    sortOrder === "asc" ? 1 : -1;

  return {
    [sortBy]: direction,
    _id: direction,
  };
}

function capabilitiesOf() {
  return {
    projectLibrary: true,
    createProject: true,
    updateProject: true,
    archiveProject: true,
    projectPublication: true,
    projectAssignments: true,
    submissionReview: true,
    domainFiltering: true,
    planFiltering: true,
    planEligibility: true,
    verifiedPaymentRequired: true,
    mainAdminApprovalRequired: true,
    privateStorageConfigured: false,
    archiveUpload: false,
    archiveDownload: false,
    submissionDownload: false,
    automaticCertificateApproval: false,
    automaticOperationsSynchronization:
      false,
    supportedPlans: [...PLAN_CODES],
  };
}

function storageOf() {
  return {
    configured: false,
    provider: null,
    uploadEnabled: false,
    downloadEnabled: false,
    verificationRequired: true,
    maxArchiveSize: MAX_ARCHIVE_SIZE,
    allowedContentTypes: [
      "application/zip",
    ],
    message:
      "Private object storage and server-side file verification must be integrated before archive uploads and downloads can be enabled.",
  };
}

function responseMetadata(
  actor: AuthenticatedStudentAdmin,
) {
  return {
    viewer: viewerOf(actor),
    permissions: permissionsOf(actor),
    effectivePermissions:
      permissionsOf(actor),
    capabilities: capabilitiesOf(),
    plans: PLAN_CODES.map(
      (code) => PLAN_CONFIG[code],
    ),
    storage: storageOf(),
    generatedAt:
      new Date().toISOString(),
  };
}

async function validateCatalogDomain(
  domain: string,
  requestedPlans?: PlanCode[],
): Promise<{
  domain: string;
  domainKey: string;
  planCodes: PlanCode[];
}> {
  await connectDB();

  const domainKey =
    normalizedDomain(domain);

  if (!domainKey) {
    fail(
      "A valid internship domain is required.",
      400,
      "INVALID_DOMAIN",
    );
  }

  const records = await Internship.find({
    status: "active",
  })
    .select(
      "domain planCode durationDays durationMonths price priceInPaise currency status",
    )
    .limit(10001)
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .lean()
    .exec();

  if (records.length > 10000) {
    fail(
      "Internship catalog requires administrative maintenance.",
      503,
      "CATALOG_LIMIT_EXCEEDED",
    );
  }

  const available =
    new Set<PlanCode>();

  let canonicalDomain = "";

  for (const value of records) {
    const item = recordOf(value);

    if (!item) {
      continue;
    }

    if (
      normalizedDomain(
        item.domain,
      ) !== domainKey
    ) {
      continue;
    }

    const code = planCodeOf(
      item.planCode,
    );

    if (!code) {
      continue;
    }

    const config =
      PLAN_CONFIG[code];

    if (
      item.durationDays !==
        undefined &&
      item.durationDays !== null &&
      item.durationDays !==
        config.durationDays
    ) {
      continue;
    }

    if (
      item.durationMonths !==
        undefined &&
      item.durationMonths !== null &&
      item.durationMonths !==
        config.durationMonths
    ) {
      continue;
    }

    if (
      item.price !== config.amount
    ) {
      continue;
    }

    if (
      item.priceInPaise !==
        undefined &&
      item.priceInPaise !== null &&
      item.priceInPaise !==
        config.amountInPaise
    ) {
      continue;
    }

    if (
      item.currency !== undefined &&
      item.currency !== null &&
      clean(
        item.currency,
        10,
      ).toUpperCase() !== "INR"
    ) {
      continue;
    }

    canonicalDomain =
      clean(item.domain, 100);

    available.add(code);
  }

  if (
    !canonicalDomain ||
    available.size === 0
  ) {
    fail(
      "The selected domain has no active canonical internship plans.",
      409,
      "DOMAIN_NOT_AVAILABLE",
    );
  }

  const planCodes =
    requestedPlans ??
    PLAN_CODES.filter((code) =>
      available.has(code),
    );

  if (
    planCodes.length === 0 ||
    planCodes.some(
      (code) =>
        !available.has(code),
    )
  ) {
    fail(
      "One or more selected plans are not active for this internship domain.",
      409,
      "DOMAIN_PLAN_UNAVAILABLE",
    );
  }

  return {
    domain: canonicalDomain,
    domainKey,
    planCodes: [...planCodes],
  };
}

function assertOperationsEligibility(
  student: JsonRecord,
  project: ProjectRecord,
  requireActive: boolean,
) {
  const approval =
    normalizedStatus(
      student.operationsApprovalStatus ??
        student.studentOpsApprovalStatus,
    );

  const operationsStatus =
    normalizedStatus(
      student.operationsStatus ??
        student.studentOpsStatus,
    );

  if (approval !== "approved") {
    fail(
      "Student Operations approval is required.",
      409,
      "STUDENT_APPROVAL_REQUIRED",
    );
  }

  if (
    requireActive &&
    (student.isActive !== true ||
      operationsStatus !== "active")
  ) {
    fail(
      "Only active and approved students can receive projects.",
      409,
      "STUDENT_NOT_ACTIVE",
    );
  }

  if (
    !requireActive &&
    ![
      "active",
      "completed",
    ].includes(operationsStatus)
  ) {
    fail(
      "The student is not eligible for project review.",
      409,
      "STUDENT_NOT_ELIGIBLE",
    );
  }

  const mainStudentId = clean(
    student.mainStudentId,
    150,
  );

  const studentId = clean(
    student.studentId,
    100,
  );

  const dashboardStudentId = clean(
    student.dashboardStudentId,
    100,
  );

  const fullName = clean(
    student.fullName,
    150,
  );

  const email = clean(
    student.email,
    254,
  ).toLowerCase();

  if (
    !mainStudentId ||
    !studentId ||
    !dashboardStudentId ||
    !fullName ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      email,
    )
  ) {
    fail(
      "Student enrollment identity is incomplete.",
      409,
      "STUDENT_IDENTITY_INCOMPLETE",
    );
  }

  if (
    normalizedStatus(
      student.adminApprovalStatus,
    ) !== "approved"
  ) {
    fail(
      "Main Admin application approval is required.",
      409,
      "MAIN_ADMIN_APPROVAL_REQUIRED",
    );
  }

  const assessmentStatus =
    normalizedStatus(
      student.assessmentStatus,
    );

  const resultStatus =
    normalizedStatus(
      student.resultStatus,
    );

  if (
    !["passed", "pass"].includes(
      assessmentStatus,
    ) &&
    ![
      "passed",
      "pass",
      "qualified",
    ].includes(resultStatus)
  ) {
    fail(
      "The internship assessment must be passed.",
      409,
      "ASSESSMENT_NOT_PASSED",
    );
  }

  if (
    requireActive &&
    (student.dashboardLoginEnabled !==
      true ||
      student.dashboardAccountLocked ===
        true ||
      normalizedStatus(
        student.dashboardStatus,
      ) !== "active")
  ) {
    fail(
      "The student's internship dashboard must be active.",
      409,
      "DASHBOARD_NOT_ACTIVE",
    );
  }

  const studentDomain =
    normalizedDomain(
      student.internshipTrack ??
        student.internshipDomain ??
        student.selectedInternshipDomain,
    );

  if (
    !studentDomain ||
    studentDomain !==
      normalizedDomain(project.domain)
  ) {
    fail(
      "Project domain does not match the student's internship domain.",
      409,
      "PROJECT_DOMAIN_MISMATCH",
    );
  }

  const planCode = planCodeOf(
    student.internshipPlanCode ??
      student.planCode ??
      student.internshipPlan,
  );

  if (!planCode) {
    fail(
      "Student internship plan is missing or invalid.",
      409,
      "STUDENT_PLAN_INVALID",
    );
  }

  const plan = PLAN_CONFIG[planCode];

  const duration = finiteNumber(
    student.internshipDurationDays ??
      student.planDurationDays ??
      student.durationDays,
  );

  if (
    duration !== plan.durationDays
  ) {
    fail(
      "Student internship duration does not match the selected plan.",
      409,
      "STUDENT_DURATION_MISMATCH",
    );
  }

  const projectPlans =
    storedPlanCodes(
      project.eligiblePlanCodes,
    );

  if (
    !projectPlans.includes(planCode)
  ) {
    fail(
      "This project is not available for the student's internship plan.",
      409,
      "PROJECT_PLAN_NOT_ELIGIBLE",
    );
  }

  const startedAt = dateOf(
    student.internshipStartedAt ??
      student.internshipStartDate,
  );

  const endsAt = dateOf(
    student.internshipEndsAt ??
      student.internshipEndDate,
  );

  if (
    !startedAt ||
    !endsAt ||
    endsAt.getTime() -
      startedAt.getTime() !==
      plan.durationDays * DAY_MS
  ) {
    fail(
      "Student internship dates are incomplete or inconsistent.",
      409,
      "INTERNSHIP_DATES_INVALID",
    );
  }

  const now = Date.now();

  if (
    startedAt.getTime() > now
  ) {
    fail(
      "The student's internship has not started.",
      409,
      "INTERNSHIP_NOT_STARTED",
    );
  }

  if (
    requireActive &&
    endsAt.getTime() <= now
  ) {
    fail(
      "The student's internship has expired.",
      409,
      "INTERNSHIP_EXPIRED",
    );
  }

  return {
    mainStudentId,
    studentId,
    dashboardStudentId,
    fullName,
    email,
    planCode,
    durationDays:
      plan.durationDays,
    startedAt,
    endsAt,
    domain: studentDomain,
  };
}

async function verifyEnrollmentPayment(
  student: JsonRecord,
  planCode: PlanCode,
  domain: string,
): Promise<{
  paymentRecordId: string;
  paymentVerifiedAt: Date;
}> {
  await connectDB();

  const studentId = clean(
    student.studentId,
    100,
  );

  const applicationId = clean(
    student.applicationId,
    150,
  );

  if (
    !studentId ||
    !applicationId
  ) {
    fail(
      "Student payment identity is incomplete.",
      409,
      "PAYMENT_IDENTITY_MISSING",
    );
  }

  const config =
    getPaymentPlanConfig(planCode);

  if (!config) {
    fail(
      "Payment plan configuration is unavailable.",
      503,
      "PAYMENT_PLAN_UNAVAILABLE",
    );
  }

  const records = await Payment.find({
    studentId,
    applicationId,
    archivedAt: null,
    planCode,
    status: {
      $in: [
        "success",
        "refunded",
      ],
    },
  })
    .sort({
      verifiedAt: -1,
      _id: -1,
    })
    .limit(101)
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .lean()
    .exec();

  if (records.length > 100) {
    fail(
      "Payment history requires reconciliation.",
      409,
      "PAYMENT_HISTORY_REVIEW_REQUIRED",
    );
  }

  const matching = records.filter(
    (item) =>
      normalizedDomain(
        item.internship,
      ) === domain,
  );

  const successful =
    matching.filter(
      (item) =>
        item.status === "success",
    );

  if (successful.length !== 1) {
    fail(
      "A single verified internship payment is required.",
      409,
      "PAYMENT_RECONCILIATION_REQUIRED",
    );
  }

  const payment = successful[0];

  const evidence =
    payment as unknown as IPayment;

  if (
    !hasVerifiedPaymentEvidence(
      evidence,
    ) ||
    requiresPaymentReconciliation(
      evidence,
    )
  ) {
    fail(
      "Internship payment verification is incomplete.",
      409,
      "PAYMENT_NOT_VERIFIED",
    );
  }

  if (
    payment.amount !==
      config.amount ||
    payment.planDurationDays !==
      config.durationDays ||
    payment.currency !== "INR" ||
    payment.gatewayOrderStatus !==
      "paid" ||
    payment.gatewayPaymentStatus !==
      "captured" ||
    payment.reconciliationRequired ===
      true ||
    payment.adminReviewStatus ===
      "rejected"
  ) {
    fail(
      "Payment evidence does not match the selected internship plan.",
      409,
      "PAYMENT_EVIDENCE_MISMATCH",
    );
  }

  const refundedAmount =
    payment.totalRefundedAmount ??
    0;

  const refundedPaise =
    payment.totalRefundedAmountInPaise ??
    0;

  if (
    !Number.isFinite(
      refundedAmount,
    ) ||
    !Number.isFinite(
      refundedPaise,
    ) ||
    refundedAmount !== 0 ||
    refundedPaise !== 0
  ) {
    fail(
      "Refunded payments cannot authorize project access.",
      409,
      "PAYMENT_REFUNDED",
    );
  }

  const refundStatus =
    normalizedStatus(
      payment.refundStatus,
    );

  if (
    refundStatus &&
    ![
      "none",
      "not_refunded",
      "not_required",
    ].includes(refundStatus)
  ) {
    fail(
      "Payment refund status requires administrative review.",
      409,
      "PAYMENT_REFUND_REVIEW",
    );
  }

  const attempts = Array.isArray(
    payment.paymentAttempts,
  )
    ? payment.paymentAttempts
    : [];

  const capturedAttempts =
    attempts.filter(
      (attempt) =>
        attempt.status ===
        "captured",
    );

  if (
    capturedAttempts.length !== 1
  ) {
    fail(
      "Captured payment attempts require reconciliation.",
      409,
      "PAYMENT_ATTEMPT_CONFLICT",
    );
  }

  const captured =
    capturedAttempts[0];

  if (
    captured.paymentId !==
      payment.paymentId ||
    captured.amountInPaise !==
      config.amountInPaise ||
    captured.currency !== "INR"
  ) {
    fail(
      "Captured payment evidence is inconsistent.",
      409,
      "CAPTURE_EVIDENCE_MISMATCH",
    );
  }

  const capturedAt = dateOf(
    captured.capturedAt ??
      payment.gatewayPaymentCapturedAt,
  );

  const verifiedAt = dateOf(
    payment.verifiedAt,
  );

  if (
    !capturedAt ||
    !verifiedAt ||
    capturedAt.getTime() >
      verifiedAt.getTime() ||
    verifiedAt.getTime() >
      Date.now()
  ) {
    fail(
      "Payment verification timestamps are invalid.",
      409,
      "PAYMENT_TIMESTAMPS_INVALID",
    );
  }

  const studentPaymentId = clean(
    student.razorpayPaymentId ??
      student.paymentId,
    150,
  );

  const studentOrderId = clean(
    student.razorpayOrderId ??
      student.orderId,
    150,
  );

  if (
    (studentPaymentId &&
      studentPaymentId !==
        payment.paymentId) ||
    (studentOrderId &&
      studentOrderId !==
        payment.orderId)
  ) {
    fail(
      "Student and payment ledger references do not match.",
      409,
      "PAYMENT_REFERENCE_MISMATCH",
    );
  }

  return {
    paymentRecordId: String(
      payment._id,
    ),
    paymentVerifiedAt:
      verifiedAt,
  };
}

async function eligibleEnrollment(
  student: JsonRecord,
  project: ProjectRecord,
  requireActive: boolean,
): Promise<EligibleEnrollment> {
  const enrollment =
    assertOperationsEligibility(
      student,
      project,
      requireActive,
    );

  const payment =
    await verifyEnrollmentPayment(
      student,
      enrollment.planCode,
      enrollment.domain,
    );

  if (
    payment.paymentVerifiedAt.getTime() >
    enrollment.startedAt.getTime()
  ) {
    fail(
      "Internship activation predates verified payment.",
      409,
      "ENROLLMENT_PAYMENT_CONFLICT",
    );
  }

  return {
    planCode:
      enrollment.planCode,
    durationDays:
      enrollment.durationDays,
    startedAt:
      enrollment.startedAt,
    endsAt: enrollment.endsAt,
    paymentRecordId:
      payment.paymentRecordId,
    paymentVerifiedAt:
      payment.paymentVerifiedAt,
  };
}

function resolveDueDate(
  value: unknown,
  enrollment: EligibleEnrollment,
): Date {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return enrollment.endsAt;
  }

  if (typeof value !== "string") {
    fail(
      "Due date must be an ISO date string.",
      400,
      "INVALID_DUE_DATE",
    );
  }

  const raw = value.trim();

  const dateOnly =
    /^\d{4}-\d{2}-\d{2}$/.test(
      raw,
    );

  const localDateTime =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(
      raw,
    );

  const normalized = dateOnly
    ? `${raw}T23:59:59+05:30`
    : localDateTime
      ? `${raw}+05:30`
      : raw;

  const dueAt = dateOf(normalized);

  if (
    !dueAt ||
    dueAt.getTime() <= Date.now()
  ) {
    fail(
      "Project due date must be a valid future date.",
      400,
      "INVALID_DUE_DATE",
    );
  }

  if (
    dueAt.getTime() <
      enrollment.startedAt.getTime() ||
    dueAt.getTime() >
      enrollment.endsAt.getTime()
  ) {
    fail(
      "Project due date must fall within the student's internship period.",
      409,
      "DUE_DATE_OUTSIDE_INTERNSHIP",
    );
  }

  return dueAt;
}

function versionFilter(
  record: {
    _id: mongoose.Types.ObjectId;
    updatedAt?: Date;
    status: string;
  },
): JsonRecord {
  return {
    _id: record._id,
    status: record.status,
    ...(record.updatedAt
      ? {
          updatedAt:
            record.updatedAt,
        }
      : {
          updatedAt: {
            $exists: false,
          },
        }),
  };
}

async function projectStatistics(
  Project: DatabaseModel,
) {
  const rows = await Project.aggregate<{
    _id: string;
    count: number;
  }>([
    {
      $group: {
        _id: "$status",
        count: {
          $sum: 1,
        },
      },
    },
  ])
    .option({
      maxTimeMS:
        QUERY_TIMEOUT_MS,
    })
    .exec();

  const stats = {
    total: 0,
    draft: 0,
    published: 0,
    archived: 0,
  };

  for (const row of rows) {
    stats.total += row.count;

    if (row._id === "draft") {
      stats.draft += row.count;
    }

    if (
      row._id === "published"
    ) {
      stats.published += row.count;
    }

    if (
      row._id === "archived"
    ) {
      stats.archived += row.count;
    }
  }

  return {
    ...stats,
    totalProjects: stats.total,
    draftProjects: stats.draft,
    publishedProjects:
      stats.published,
    archivedProjects:
      stats.archived,
  };
}

async function assignmentStatistics(
  Assignment: DatabaseModel,
) {
  const rows =
    await Assignment.aggregate<{
      _id: string;
      count: number;
    }>([
      {
        $group: {
          _id: "$status",
          count: {
            $sum: 1,
          },
        },
      },
    ])
      .option({
        maxTimeMS:
          QUERY_TIMEOUT_MS,
      })
      .exec();

  const stats = {
    total: 0,
    notStarted: 0,
    inProgress: 0,
    submitted: 0,
    underReview: 0,
    pendingReview: 0,
    approved: 0,
    revisionRequired: 0,
  };

  for (const row of rows) {
    stats.total += row.count;

    switch (row._id) {
      case "Not Started":
        stats.notStarted +=
          row.count;
        break;

      case "In Progress":
        stats.inProgress +=
          row.count;
        break;

      case "Submitted":
        stats.submitted +=
          row.count;

        stats.pendingReview +=
          row.count;
        break;

      case "Under Review":
        stats.underReview +=
          row.count;

        stats.pendingReview +=
          row.count;
        break;

      case "Approved":
        stats.approved +=
          row.count;
        break;

      case "Revision Required":
        stats.revisionRequired +=
          row.count;
        break;
    }
  }

  const overdue =
    await Assignment.countDocuments({
      dueAt: {
        $type: "date",
        $lt: new Date(),
      },
      status: {
        $in: [
          "Not Started",
          "In Progress",
          "Revision Required",
        ],
      },
    })
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .exec();

  return {
    ...stats,
    overdue,
    assignments: stats.total,
    totalAssignments:
      stats.total,
    pendingReviews:
      stats.pendingReview,
    approvedProjects:
      stats.approved,
    approvalRate:
      stats.total > 0
        ? Math.round(
            (stats.approved /
              stats.total) *
              10000,
          ) / 100
        : 0,
  };
}

async function planStatistics(
  Assignment: DatabaseModel,
) {
  const rows =
    await Assignment.aggregate<{
      _id: {
        planCode: string;
        status: string;
      };
      count: number;
    }>([
      {
        $match: {
          planCode: {
            $in: [
              ...PLAN_CODES,
            ],
          },
        },
      },
      {
        $group: {
          _id: {
            planCode:
              "$planCode",
            status: "$status",
          },
          count: {
            $sum: 1,
          },
        },
      },
    ])
      .option({
        maxTimeMS:
          QUERY_TIMEOUT_MS,
      })
      .exec();

  return PLAN_CODES.map(
    (code) => {
      const matching =
        rows.filter(
          (row) =>
            row._id.planCode ===
            code,
        );

      const total =
        matching.reduce(
          (sum, row) =>
            sum + row.count,
          0,
        );

      const approved =
        matching
          .filter(
            (row) =>
              row._id.status ===
              "Approved",
          )
          .reduce(
            (sum, row) =>
              sum + row.count,
            0,
          );

      const pendingReview =
        matching
          .filter((row) =>
            [
              "Submitted",
              "Under Review",
            ].includes(
              row._id.status,
            ),
          )
          .reduce(
            (sum, row) =>
              sum + row.count,
            0,
          );

      return {
        ...PLAN_CONFIG[code],
        total,
        assignments: total,
        approved,
        pendingReview,
        approvalRate:
          total > 0
            ? Math.round(
                (approved /
                  total) *
                  10000,
              ) / 100
            : 0,
      };
    },
  );
}

async function loadLibrary(
  requestId: string,
  url: URL,
  actor: AuthenticatedStudentAdmin,
  Project: DatabaseModel,
  pagination: Pagination,
) {
  const filter: JsonRecord = {};

  const search = queryText(
    url,
    "search",
    MAX_SEARCH_LENGTH,
  );

  const type = queryText(
    url,
    "type",
    20,
  );

  const status = queryText(
    url,
    "status",
    40,
  );

  const domain =
    queryText(
      url,
      "domain",
      100,
    ) ||
    queryText(
      url,
      "track",
      100,
    );

  const planCode =
    queryPlan(url);

  if (
    type &&
    type.toLowerCase() !== "all"
  ) {
    filter.projectType =
      projectTypeOf(type);
  }

  if (
    status &&
    status.toLowerCase() !== "all"
  ) {
    if (
      !PROJECT_STATUSES.includes(
        status as ProjectStatus,
      )
    ) {
      fail(
        "Invalid project status.",
        400,
        "INVALID_PROJECT_STATUS",
      );
    }

    filter.status = status;
  }

  if (
    domain &&
    domain.toLowerCase() !== "all"
  ) {
    filter.domain = new RegExp(
      `^${escapeRegex(domain)}$`,
      "i",
    );
  }

  if (planCode) {
    filter.eligiblePlanCodes =
      planCode;
  }

  const projectId =
    url.searchParams.get(
      "projectId",
    );

  if (projectId) {
    filter._id = objectId(
      projectId,
      "project ID",
    );
  }

  if (search) {
    const regex = new RegExp(
      escapeRegex(search),
      "i",
    );

    filter.$or = [
      {
        title: regex,
      },
      {
        domain: regex,
      },
      {
        description: regex,
      },
    ];
  }

  const [
    records,
    total,
    stats,
  ] = await Promise.all([
    Project.find(filter)
      .sort(
        querySort(url, false),
      )
      .skip(pagination.skip)
      .limit(pagination.limit)
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec(),

    Project.countDocuments(
      filter,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .exec(),

    projectStatistics(Project),
  ]);

  const projects =
    records.map((item) =>
      serializeProject(
        item as unknown as ProjectRecord,
      ),
    );

  return success(
    requestId,
    "Project library loaded.",
    {
      projects,
      records: projects,
      stats,
      statistics: stats,
      pagination: paginationOf(
        pagination,
        total,
      ),
      filters: {
        search,
        type,
        status,
        domain,
        planCode,
      },
      ...responseMetadata(actor),
    },
  );
}

async function loadAssignments(
  requestId: string,
  url: URL,
  actor: AuthenticatedStudentAdmin,
  Assignment: DatabaseModel,
  pagination: Pagination,
  submissionsOnly: boolean,
) {
  const filter: JsonRecord = {};

  const search = queryText(
    url,
    "search",
    MAX_SEARCH_LENGTH,
  );

  const status = queryText(
    url,
    "status",
    40,
  );

  const type = queryText(
    url,
    "type",
    20,
  );

  const domain =
    queryText(
      url,
      "domain",
      100,
    ) ||
    queryText(
      url,
      "track",
      100,
    );

  const planCode =
    queryPlan(url);

  if (
    status &&
    status.toLowerCase() !== "all"
  ) {
    if (
      !ASSIGNMENT_STATUSES.includes(
        status as AssignmentStatus,
      )
    ) {
      fail(
        "Invalid assignment status.",
        400,
        "INVALID_ASSIGNMENT_STATUS",
      );
    }

    filter.status = status;
  } else if (submissionsOnly) {
    filter.status = {
      $in: [
        "Submitted",
        "Under Review",
        "Revision Required",
        "Approved",
      ],
    };
  }

  if (
    type &&
    type.toLowerCase() !== "all"
  ) {
    filter.projectType =
      projectTypeOf(type);
  }

  if (
    domain &&
    domain.toLowerCase() !== "all"
  ) {
    filter.internshipTrack =
      new RegExp(
        `^${escapeRegex(domain)}$`,
        "i",
      );
  }

  if (planCode) {
    filter.planCode = planCode;
  }

  const projectId =
    url.searchParams.get(
      "projectId",
    );

  if (projectId) {
    filter.projectId = objectId(
      projectId,
      "project ID",
    );
  }

  const studentId = queryText(
    url,
    "studentId",
    150,
  );

  if (studentId) {
    filter.mainStudentId =
      studentId;
  }

  if (search) {
    const regex = new RegExp(
      escapeRegex(search),
      "i",
    );

    filter.$or = [
      {
        studentName: regex,
      },
      {
        studentEmail: regex,
      },
      {
        studentId: regex,
      },
      {
        dashboardStudentId:
          regex,
      },
      {
        projectTitle: regex,
      },
      {
        internshipTrack: regex,
      },
    ];
  }

  const [
    records,
    total,
    stats,
    plans,
  ] = await Promise.all([
    Assignment.find(filter)
      .sort(
        querySort(url, true),
      )
      .skip(pagination.skip)
      .limit(pagination.limit)
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec(),

    Assignment.countDocuments(
      filter,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .exec(),

    assignmentStatistics(
      Assignment,
    ),

    planStatistics(Assignment),
  ]);

  const assignments =
    records.map((item) =>
      serializeAssignment(
        item as unknown as AssignmentRecord,
      ),
    );

  return success(
    requestId,
    submissionsOnly
      ? "Project submissions loaded."
      : "Project assignments loaded.",
    {
      assignments,
      submissions: assignments,
      records: assignments,
      stats,
      statistics: stats,
      planStatistics: plans,
      pagination: paginationOf(
        pagination,
        total,
      ),
      filters: {
        search,
        type,
        status,
        domain,
        planCode,
        studentId,
      },
      ...responseMetadata(actor),
    },
  );
}

async function loadOverview(
  requestId: string,
  actor: AuthenticatedStudentAdmin,
  models: ProjectModels,
  pagination: Pagination,
) {
  const [
    projects,
    assignments,
    plans,
    recentProjects,
    recentAssignments,
  ] = await Promise.all([
    projectStatistics(
      models.Project,
    ),

    assignmentStatistics(
      models.Assignment,
    ),

    planStatistics(
      models.Assignment,
    ),

    models.Project.find({})
      .sort({
        updatedAt: -1,
        _id: -1,
      })
      .limit(5)
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec(),

    models.Assignment.find({})
      .sort({
        updatedAt: -1,
        _id: -1,
      })
      .limit(5)
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec(),
  ]);

  const stats = {
    totalProjects:
      projects.total,
    publishedProjects:
      projects.published,
    draftProjects:
      projects.draft,
    archivedProjects:
      projects.archived,
    assignments:
      assignments.total,
    totalAssignments:
      assignments.total,
    notStarted:
      assignments.notStarted,
    inProgress:
      assignments.inProgress,
    submitted:
      assignments.submitted,
    underReview:
      assignments.underReview,
    pendingReviews:
      assignments.pendingReview,
    pendingReview:
      assignments.pendingReview,
    approvedProjects:
      assignments.approved,
    approved:
      assignments.approved,
    revisionRequired:
      assignments.revisionRequired,
    overdue:
      assignments.overdue,
    approvalRate:
      assignments.approvalRate,
  };

  return success(
    requestId,
    "Project management overview loaded.",
    {
      stats,
      statistics: stats,
      projectStatistics:
        projects,
      assignmentStatistics:
        assignments,
      planStatistics: plans,
      recentProjects:
        recentProjects.map(
          (item) =>
            serializeProject(
              item as unknown as ProjectRecord,
            ),
        ),
      recentAssignments:
        recentAssignments.map(
          (item) =>
            serializeAssignment(
              item as unknown as AssignmentRecord,
            ),
        ),
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
      },
      ...responseMetadata(actor),
    },
  );
}

async function createProject(
  requestId: string,
  body: JsonRecord,
  actor: AuthenticatedStudentAdmin,
  Project: DatabaseModel,
) {
  const nested =
    recordOf(body.project);

  if (
    body.project !== undefined &&
    !nested
  ) {
    fail(
      "Project data must be an object.",
      400,
      "INVALID_PROJECT_BODY",
    );
  }

  if (nested) {
    assertAllowedFields(body, [
      "action",
      "project",
    ]);
  }

  const input = nested ?? body;

  assertAllowedFields(input, [
    "action",
    "title",
    "projectType",
    "type",
    "domain",
    "track",
    "description",
    "instructions",
    "requirements",
    "eligiblePlanCodes",
    "planCodes",
    "planCode",
    "archiveFileName",
    "fileName",
    "archiveSize",
    "fileSize",
  ]);

  const title = validatedText(
    input.title,
    "Project title",
    MAX_TITLE_LENGTH,
    3,
  );

  const projectType =
    projectTypeOf(
      input.projectType ??
        input.type,
    );

  const domain = validatedText(
    input.domain ??
      input.track,
    "Internship domain",
    100,
    2,
  );

  const description =
    validatedText(
      input.description,
      "Description",
      MAX_DESCRIPTION_LENGTH,
    );

  const instructions =
    validatedText(
      input.instructions,
      "Instructions",
      MAX_INSTRUCTIONS_LENGTH,
    );

  const requirements =
    requirementsOf(
      input.requirements,
    );

  const archiveFileName =
    zipFileName(
      input.archiveFileName ??
        input.fileName,
    );

  const archiveSize = integer(
    input.archiveSize ??
      input.fileSize ??
      0,
    "Archive size",
    0,
    MAX_ARCHIVE_SIZE,
  );

  if (
    (!archiveFileName &&
      archiveSize > 0) ||
    (archiveFileName &&
      archiveSize === 0)
  ) {
    fail(
      "Archive name and size must be provided together.",
      400,
      "ARCHIVE_METADATA_INVALID",
    );
  }

  const requestedPlanValue =
    input.eligiblePlanCodes ??
    input.planCodes ??
    (input.planCode !== undefined
      ? [input.planCode]
      : undefined);

  const requestedPlans =
    requestedPlanValue ===
    undefined
      ? undefined
      : parsePlanCodes(
          requestedPlanValue,
        );

  const catalog =
    await validateCatalogDomain(
      domain,
      requestedPlans,
    );

  const duplicate =
    await Project.exists({
      title: new RegExp(
        `^${escapeRegex(title)}$`,
        "i",
      ),
      domain: new RegExp(
        `^${escapeRegex(catalog.domain)}$`,
        "i",
      ),
      projectType,
      status: {
        $ne: "archived",
      },
    })
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .exec();

  if (duplicate) {
    fail(
      "A project with this title, domain and type already exists.",
      409,
      "PROJECT_ALREADY_EXISTS",
    );
  }

  const project =
    await Project.create({
      title,
      projectType,
      domain: catalog.domain,
      domainKey:
        catalog.domainKey,
      description,
      instructions,
      requirements,
      eligiblePlanCodes:
        catalog.planCodes,
      archiveFileName,
      archiveSize,
      archiveObjectKey: "",
      archiveContentType:
        "application/zip",
      archiveVerifiedAt: null,
      archiveVerificationStatus:
        "unverified",
      status: "draft",
      createdBy: actorId(actor),
      createdByEmail: clean(
        actor.email,
        254,
      ).toLowerCase(),
      updatedBy: actorId(actor),
    });

  return success(
    requestId,
    "Project draft created successfully. Verified private archive upload is required before publication.",
    {
      project: serializeProject(
        project.toObject() as unknown as ProjectRecord,
      ),
      uploadRequired: true,
      storageConfigured: false,
      ...responseMetadata(actor),
    },
    201,
  );
}

async function assignProject(
  requestId: string,
  body: JsonRecord,
  actor: AuthenticatedStudentAdmin,
  models: ProjectModels,
) {
  assertAllowedFields(body, [
    "action",
    "projectId",
    "studentOperationsId",
    "studentRecordId",
    "dueAt",
  ]);

  const projectId = objectId(
    body.projectId,
    "project ID",
  );

  const studentRecordId =
    objectId(
      body.studentOperationsId ??
        body.studentRecordId,
      "Student Operations record ID",
    );

  const [
    projectValue,
    studentValue,
  ] = await Promise.all([
    models.Project.findById(
      projectId,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec(),

    models.Operations.findById(
      studentRecordId,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec(),
  ]);

  if (!projectValue) {
    fail(
      "Project was not found.",
      404,
      "PROJECT_NOT_FOUND",
    );
  }

  if (!studentValue) {
    fail(
      "Student Operations record was not found.",
      404,
      "STUDENT_NOT_FOUND",
    );
  }

  const project =
    projectValue as unknown as ProjectRecord;

  const student =
    studentValue as unknown as JsonRecord;

  if (
    project.status !==
      "published" ||
    !archiveVerified(project)
  ) {
    fail(
      "Only published projects with verified private ZIP archives can be assigned.",
      409,
      "PROJECT_NOT_ASSIGNABLE",
    );
  }

  const enrollment =
    await eligibleEnrollment(
      student,
      project,
      true,
    );

  await validateCatalogDomain(
    project.domain,
    [enrollment.planCode],
  );

  const dueAt =
    resolveDueDate(
      body.dueAt,
      enrollment,
    );

  await ensureAssignmentIndex(
    models.Assignment,
  );

  const mainStudentId = clean(
    student.mainStudentId,
    150,
  );

  const duplicate =
    await models.Assignment.exists({
      projectId,
      mainStudentId,
    })
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .exec();

  if (duplicate) {
    fail(
      "This project has already been assigned to the student.",
      409,
      "ASSIGNMENT_ALREADY_EXISTS",
    );
  }

  const [
    currentProject,
    currentStudent,
  ] = await Promise.all([
    models.Project.exists({
      ...versionFilter(project),
      status: "published",
      archiveObjectKey:
        project.archiveObjectKey,
      archiveVerificationStatus:
        "verified",
    })
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .exec(),

    models.Operations.exists({
      _id: studentRecordId,
      isActive: true,
      ...(student.updatedAt
        ? {
            updatedAt:
              student.updatedAt,
          }
        : {}),
    })
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .exec(),
  ]);

  if (
    !currentProject ||
    !currentStudent
  ) {
    fail(
      "Project or student eligibility changed. Refresh and try again.",
      409,
      "ASSIGNMENT_STATE_CONFLICT",
    );
  }

  const assignment =
    await models.Assignment.create({
      projectId: project._id,
      mainStudentId,
      studentOperationsId:
        studentRecordId,
      studentName: clean(
        student.fullName,
        150,
      ),
      studentEmail: clean(
        student.email,
        254,
      ).toLowerCase(),
      studentId: clean(
        student.studentId,
        100,
      ),
      dashboardStudentId: clean(
        student.dashboardStudentId,
        100,
      ),
      internshipTrack:
        project.domain,
      projectTitle:
        project.title,
      projectType:
        project.projectType,
      planCode:
        enrollment.planCode,
      durationDays:
        enrollment.durationDays,
      paymentRecordId:
        enrollment.paymentRecordId,
      paymentVerifiedAt:
        enrollment.paymentVerifiedAt,
      internshipStartedAt:
        enrollment.startedAt,
      internshipEndsAt:
        enrollment.endsAt,
      assignedBy:
        actorId(actor),
      assignedByEmail: clean(
        actor.email,
        254,
      ).toLowerCase(),
      dueAt,
      status: "Not Started",
      progressPercent: 0,
      submissionVerificationStatus:
        "unverified",
      submissionVerifiedAt:
        null,
    });

  return success(
    requestId,
    "Project assigned successfully.",
    {
      assignment:
        serializeAssignment(
          assignment.toObject() as unknown as AssignmentRecord,
        ),
      enrollment: {
        planCode:
          enrollment.planCode,
        durationDays:
          enrollment.durationDays,
        internshipStartedAt:
          enrollment.startedAt.toISOString(),
        internshipEndsAt:
          enrollment.endsAt.toISOString(),
        paymentVerifiedAt:
          enrollment.paymentVerifiedAt.toISOString(),
      },
      operationsSynchronized:
        false,
      ...responseMetadata(actor),
    },
    201,
  );
}

async function updateProject(
  requestId: string,
  body: JsonRecord,
  actor: AuthenticatedStudentAdmin,
  models: ProjectModels,
) {
  assertAllowedFields(body, [
    "action",
    "projectId",
    "id",
    "title",
    "projectType",
    "domain",
    "description",
    "instructions",
    "requirements",
    "eligiblePlanCodes",
    "planCodes",
    "planCode",
  ]);

  const projectId = objectId(
    body.projectId ?? body.id,
    "project ID",
  );

  const value =
    await models.Project.findById(
      projectId,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec();

  if (!value) {
    fail(
      "Project was not found.",
      404,
      "PROJECT_NOT_FOUND",
    );
  }

  const current =
    value as unknown as ProjectRecord;

  if (
    current.status ===
    "archived"
  ) {
    fail(
      "Archived projects cannot be modified.",
      409,
      "PROJECT_ARCHIVED",
    );
  }

  const updates: JsonRecord = {};

  if (body.title !== undefined) {
    updates.title =
      validatedText(
        body.title,
        "Project title",
        MAX_TITLE_LENGTH,
        3,
      );
  }

  if (
    body.projectType !==
    undefined
  ) {
    updates.projectType =
      projectTypeOf(
        body.projectType,
      );
  }

  if (
    body.description !==
    undefined
  ) {
    updates.description =
      validatedText(
        body.description,
        "Description",
        MAX_DESCRIPTION_LENGTH,
      );
  }

  if (
    body.instructions !==
    undefined
  ) {
    updates.instructions =
      validatedText(
        body.instructions,
        "Instructions",
        MAX_INSTRUCTIONS_LENGTH,
      );
  }

  if (
    body.requirements !==
    undefined
  ) {
    updates.requirements =
      requirementsOf(
        body.requirements,
      );
  }

  const planValue =
    body.eligiblePlanCodes ??
    body.planCodes ??
    (body.planCode !== undefined
      ? [body.planCode]
      : undefined);

  if (
    body.domain !== undefined ||
    planValue !== undefined
  ) {
    const domain =
      body.domain !== undefined
        ? validatedText(
            body.domain,
            "Internship domain",
            100,
            2,
          )
        : current.domain;

    const existingPlans =
      storedPlanCodes(
        current.eligiblePlanCodes,
      );

    const requestedPlans =
      planValue !== undefined
        ? parsePlanCodes(
            planValue,
          )
        : existingPlans.length
          ? existingPlans
          : undefined;

    const catalog =
      await validateCatalogDomain(
        domain,
        requestedPlans,
      );

    updates.domain =
      catalog.domain;

    updates.domainKey =
      catalog.domainKey;

    updates.eligiblePlanCodes =
      catalog.planCodes;
  }

  if (
    Object.keys(updates).length ===
    0
  ) {
    fail(
      "No valid project fields were provided.",
      400,
      "EMPTY_UPDATE",
    );
  }

  const structuralChange =
    (updates.projectType !==
      undefined &&
      updates.projectType !==
        current.projectType) ||
    (updates.domain !==
      undefined &&
      normalizedDomain(
        updates.domain,
      ) !==
        normalizedDomain(
          current.domain,
        )) ||
    updates.eligiblePlanCodes !==
      undefined;

  if (structuralChange) {
    if (
      current.status !== "draft"
    ) {
      fail(
        "Published project domain, type and plan eligibility are immutable.",
        409,
        "PROJECT_STRUCTURE_LOCKED",
      );
    }

    const assigned =
      await models.Assignment.exists({
        projectId,
      })
        .maxTimeMS(
          QUERY_TIMEOUT_MS,
        )
        .exec();

    if (assigned) {
      fail(
        "Projects with assignment history cannot change their enrollment structure.",
        409,
        "PROJECT_ASSIGNMENTS_EXIST",
      );
    }
  }

  const nextTitle =
    clean(
      updates.title ??
        current.title,
      MAX_TITLE_LENGTH,
    );

  const nextDomain =
    clean(
      updates.domain ??
        current.domain,
      100,
    );

  const nextType =
    updates.projectType ??
    current.projectType;

  const duplicate =
    await models.Project.exists({
      _id: {
        $ne: projectId,
      },
      title: new RegExp(
        `^${escapeRegex(nextTitle)}$`,
        "i",
      ),
      domain: new RegExp(
        `^${escapeRegex(nextDomain)}$`,
        "i",
      ),
      projectType: nextType,
      status: {
        $ne: "archived",
      },
    })
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .exec();

  if (duplicate) {
    fail(
      "Another project already uses this title, domain and type.",
      409,
      "PROJECT_ALREADY_EXISTS",
    );
  }

  updates.updatedBy =
    actorId(actor);

  const updated =
    await models.Project.findOneAndUpdate(
      versionFilter(current),
      {
        $set: updates,
      },
      {
        new: true,
        runValidators: true,
        upsert: false,
      },
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec();

  if (!updated) {
    fail(
      "Project changed while being updated. Refresh and try again.",
      409,
      "PROJECT_UPDATE_CONFLICT",
    );
  }

  return success(
    requestId,
    "Project details updated successfully.",
    {
      project:
        serializeProject(
          updated as unknown as ProjectRecord,
        ),
      ...responseMetadata(actor),
    },
  );
}

async function publishProject(
  requestId: string,
  body: JsonRecord,
  actor: AuthenticatedStudentAdmin,
  Project: DatabaseModel,
) {
  assertAllowedFields(body, [
    "action",
    "projectId",
    "id",
  ]);

  const projectId = objectId(
    body.projectId ?? body.id,
    "project ID",
  );

  const value =
    await Project.findById(
      projectId,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec();

  if (!value) {
    fail(
      "Project was not found.",
      404,
      "PROJECT_NOT_FOUND",
    );
  }

  const current =
    value as unknown as ProjectRecord;

  if (
    current.status ===
    "published"
  ) {
    return success(
      requestId,
      "Project is already published.",
      {
        project:
          serializeProject(
            current,
          ),
        ...responseMetadata(
          actor,
        ),
      },
    );
  }

  if (
    current.status !== "draft"
  ) {
    fail(
      "Only draft projects can be published.",
      409,
      "PROJECT_NOT_DRAFT",
    );
  }

  if (!archiveVerified(current)) {
    fail(
      "Upload and verify the project ZIP through trusted private storage before publication.",
      409,
      "PROJECT_ARCHIVE_VERIFICATION_REQUIRED",
    );
  }

  if (
    clean(
      current.description,
      MAX_DESCRIPTION_LENGTH,
    ).length < 10 ||
    clean(
      current.instructions,
      MAX_INSTRUCTIONS_LENGTH,
    ).length < 10
  ) {
    fail(
      "Complete project description and instructions before publication.",
      409,
      "PROJECT_DETAILS_INCOMPLETE",
    );
  }

  const plans =
    storedPlanCodes(
      current.eligiblePlanCodes,
    );

  if (plans.length === 0) {
    fail(
      "Configure eligible internship plans before publication.",
      409,
      "PROJECT_PLANS_REQUIRED",
    );
  }

  await validateCatalogDomain(
    current.domain,
    plans,
  );

  const now = new Date();

  const updated =
    await Project.findOneAndUpdate(
      {
        ...versionFilter(
          current,
        ),
        status: "draft",
        archiveObjectKey:
          current.archiveObjectKey,
        archiveVerificationStatus:
          "verified",
        archiveVerifiedAt:
          current.archiveVerifiedAt,
      },
      {
        $set: {
          status: "published",
          publishedAt: now,
          publishedBy:
            actorId(actor),
          updatedBy:
            actorId(actor),
        },
      },
      {
        new: true,
        runValidators: true,
        upsert: false,
      },
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec();

  if (!updated) {
    fail(
      "Project changed before publication. Refresh and try again.",
      409,
      "PROJECT_PUBLISH_CONFLICT",
    );
  }

  return success(
    requestId,
    "Project published successfully.",
    {
      project:
        serializeProject(
          updated as unknown as ProjectRecord,
        ),
      ...responseMetadata(actor),
    },
  );
}

async function archiveProject(
  requestId: string,
  projectId: string,
  actor: AuthenticatedStudentAdmin,
  Project: DatabaseModel,
) {
  const value =
    await Project.findById(
      projectId,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec();

  if (!value) {
    fail(
      "Project was not found.",
      404,
      "PROJECT_NOT_FOUND",
    );
  }

  const current =
    value as unknown as ProjectRecord;

  if (
    current.status ===
    "archived"
  ) {
    return success(
      requestId,
      "Project is already archived.",
      {
        project:
          serializeProject(
            current,
          ),
        ...responseMetadata(
          actor,
        ),
      },
    );
  }

  const updated =
    await Project.findOneAndUpdate(
      versionFilter(current),
      {
        $set: {
          status: "archived",
          archivedAt:
            new Date(),
          archivedBy:
            actorId(actor),
          updatedBy:
            actorId(actor),
        },
      },
      {
        new: true,
        runValidators: true,
        upsert: false,
      },
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec();

  if (!updated) {
    fail(
      "Project changed while being archived. Refresh and try again.",
      409,
      "PROJECT_ARCHIVE_CONFLICT",
    );
  }

  return success(
    requestId,
    "Project archived successfully. Existing student assignments and review history have been preserved.",
    {
      project:
        serializeProject(
          updated as unknown as ProjectRecord,
        ),
      ...responseMetadata(actor),
    },
  );
}

async function reviewSubmission(
  requestId: string,
  body: JsonRecord,
  actor: AuthenticatedStudentAdmin,
  models: ProjectModels,
) {
  assertAllowedFields(body, [
    "action",
    "assignmentId",
    "id",
    "decision",
    "feedback",
  ]);

  const assignmentId =
    objectId(
      body.assignmentId ??
        body.id,
      "assignment ID",
    );

  const decision =
    validatedText(
      body.decision,
      "Review decision",
      30,
      1,
    ).toLowerCase();

  if (
    ![
      "approve",
      "revision",
    ].includes(decision)
  ) {
    fail(
      "Decision must be approve or revision.",
      400,
      "INVALID_REVIEW_DECISION",
    );
  }

  const feedback =
    validatedText(
      body.feedback,
      "Review feedback",
      MAX_FEEDBACK_LENGTH,
      decision === "revision"
        ? 10
        : 0,
    );

  const value =
    await models.Assignment.findById(
      assignmentId,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec();

  if (!value) {
    fail(
      "Project assignment was not found.",
      404,
      "ASSIGNMENT_NOT_FOUND",
    );
  }

  const current =
    value as unknown as AssignmentRecord;

  if (
    !REVIEWABLE_STATUSES.includes(
      current.status as
        (typeof REVIEWABLE_STATUSES)[number],
    )
  ) {
    fail(
      "This submission is not in a reviewable state.",
      409,
      "SUBMISSION_NOT_REVIEWABLE",
    );
  }

  if (
    !submissionVerified(current)
  ) {
    fail(
      "A complete and verified student submission is required.",
      409,
      "SUBMISSION_VERIFICATION_REQUIRED",
    );
  }

  const [
    projectValue,
    studentValue,
  ] = await Promise.all([
    models.Project.findById(
      current.projectId,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec(),

    models.Operations.findById(
      current.studentOperationsId,
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec(),
  ]);

  if (
    !projectValue ||
    !studentValue
  ) {
    fail(
      "Linked project or student enrollment was not found.",
      409,
      "ASSIGNMENT_LINK_INVALID",
    );
  }

  const project =
    projectValue as unknown as ProjectRecord;

  const student =
    studentValue as unknown as JsonRecord;

  if (
    clean(
      student.mainStudentId,
      150,
    ) !== current.mainStudentId
  ) {
    fail(
      "Assignment student identity does not match the enrollment.",
      409,
      "ASSIGNMENT_STUDENT_MISMATCH",
    );
  }

  const enrollment =
    await eligibleEnrollment(
      student,
      project,
      false,
    );

  if (
    current.planCode !==
      enrollment.planCode ||
    current.durationDays !==
      enrollment.durationDays ||
    current.paymentRecordId !==
      enrollment.paymentRecordId
  ) {
    fail(
      "Assignment enrollment evidence requires administrative reconciliation.",
      409,
      "ASSIGNMENT_ENROLLMENT_MISMATCH",
    );
  }

  const submittedAt = dateOf(
    current.submittedAt,
  );

  if (
    !submittedAt ||
    submittedAt.getTime() <
      enrollment.startedAt.getTime() ||
    submittedAt.getTime() >
      enrollment.endsAt.getTime() ||
    submittedAt.getTime() >
      Date.now()
  ) {
    fail(
      "Submission was not recorded within the eligible internship period.",
      409,
      "SUBMISSION_PERIOD_INVALID",
    );
  }

  if (
    decision === "revision" &&
    enrollment.endsAt.getTime() <=
      Date.now()
  ) {
    fail(
      "The internship has ended. A revision cannot be requested without an authorized extension workflow.",
      409,
      "REVISION_PERIOD_EXPIRED",
    );
  }

  const nextStatus: AssignmentStatus =
    decision === "approve"
      ? "Approved"
      : "Revision Required";

  const updates: JsonRecord = {
    status: nextStatus,
    reviewFeedback: feedback,
    reviewedBy:
      actorId(actor),
    reviewedAt: new Date(),
  };

  if (
    decision === "approve"
  ) {
    updates.progressPercent =
      100;
  }

  const updated =
    await models.Assignment.findOneAndUpdate(
      {
        ...versionFilter(
          current,
        ),
        submittedAt:
          current.submittedAt,
        submissionObjectKey:
          current.submissionObjectKey,
        submissionVerificationStatus:
          "verified",
        submissionVerifiedAt:
          current.submissionVerifiedAt,
      },
      {
        $set: updates,
      },
      {
        new: true,
        runValidators: true,
        upsert: false,
      },
    )
      .maxTimeMS(
        QUERY_TIMEOUT_MS,
      )
      .lean()
      .exec();

  if (!updated) {
    fail(
      "Submission changed while being reviewed. Refresh and try again.",
      409,
      "SUBMISSION_REVIEW_CONFLICT",
    );
  }

  return success(
    requestId,
    decision === "approve"
      ? "Project submission approved."
      : "Project revision requested.",
    {
      assignment:
        serializeAssignment(
          updated as unknown as AssignmentRecord,
        ),
      operationsSynchronized:
        false,
      certificateGenerated:
        false,
      certificateApproved:
        false,
      synchronizationRequired:
        decision === "approve",
      ...responseMetadata(actor),
    },
  );
}

export async function GET(request: NextRequest) {
  const requestId = randomUUID();

  try {
    const actor = await authenticate(request);
    const url = new URL(request.url);

    validateQuery(url);

    const requestedView = queryText(
      url,
      "view",
      30,
    ).toLowerCase();

    const requestedSection = queryText(
      url,
      "section",
      30,
    ).toLowerCase();

    if (
      requestedView &&
      requestedSection &&
      requestedView !== requestedSection
    ) {
      fail(
        "Conflicting project view parameters.",
        400,
        "INVALID_PROJECT_VIEW",
      );
    }

    const view =
      requestedView ||
      requestedSection ||
      "overview";

    if (
      !ALLOWED_VIEWS.includes(
        view as (typeof ALLOWED_VIEWS)[number],
      )
    ) {
      fail(
        "Unsupported project view.",
        400,
        "INVALID_PROJECT_VIEW",
      );
    }

    const requestedType = queryText(
      url,
      "type",
      30,
    );

    const requestedKind = queryText(
      url,
      "kind",
      30,
    );

    if (
      requestedType &&
      requestedKind &&
      requestedType.toLowerCase() !==
        requestedKind.toLowerCase()
    ) {
      fail(
        "Conflicting project type parameters.",
        400,
        "INVALID_PROJECT_TYPE",
      );
    }

    if (!requestedType && requestedKind) {
      url.searchParams.set(
        "type",
        requestedKind,
      );
    }

    url.searchParams.set("view", view);
    url.searchParams.delete("section");
    url.searchParams.delete("kind");

    const pagination = parsePagination(url);
    const models = await getModels();

    if (
      view === "library" ||
      view === "projects"
    ) {
      return await loadLibrary(
        requestId,
        url,
        actor,
        models.Project,
        pagination,
      );
    }

    if (
      view === "assignments" ||
      view === "submissions"
    ) {
      return await loadAssignments(
        requestId,
        url,
        actor,
        models.Assignment,
        pagination,
        view === "submissions",
      );
    }

    return await loadOverview(
      requestId,
      actor,
      models,
      pagination,
    );
  } catch (error) {
    return getErrorResponse(
      error,
      "list",
      requestId,
    );
  }
}

export async function POST(
  request: NextRequest,
) {
  const requestId = randomUUID();

  try {
    const actor =
      await authenticate(request);

    assertTrustedOrigin(request);

    const body =
      await readJson(request);

    const action =
      validatedText(
        body.action,
        "Action",
        40,
        1,
      ).toLowerCase();

    if (
      ![
        "create-project",
        "assign-project",
      ].includes(action)
    ) {
      fail(
        "Unsupported project action.",
        400,
        "INVALID_PROJECT_ACTION",
      );
    }

    const models =
      await getModels();

    if (
      action ===
      "create-project"
    ) {
      return await createProject(
        requestId,
        body,
        actor,
        models.Project,
      );
    }

    return await assignProject(
      requestId,
      body,
      actor,
      models,
    );
  } catch (error) {
    return getErrorResponse(
      error,
      "create",
      requestId,
    );
  }
}

export async function PATCH(
  request: NextRequest,
) {
  const requestId = randomUUID();

  try {
    const actor =
      await authenticate(request);

    assertTrustedOrigin(request);

    const body =
      await readJson(request);

    const action =
      validatedText(
        body.action,
        "Action",
        40,
        1,
      ).toLowerCase();

    if (
      ![
        "update-project",
        "publish-project",
        "archive-project",
        "review-submission",
      ].includes(action)
    ) {
      fail(
        "Unsupported project update action.",
        400,
        "INVALID_PROJECT_ACTION",
      );
    }

    const models =
      await getModels();

    switch (action) {
      case "update-project":
        return await updateProject(
          requestId,
          body,
          actor,
          models,
        );

      case "publish-project":
        return await publishProject(
          requestId,
          body,
          actor,
          models.Project,
        );

      case "archive-project": {
        assertAllowedFields(
          body,
          [
            "action",
            "projectId",
            "id",
          ],
        );

        const projectId =
          objectId(
            body.projectId ??
              body.id,
            "project ID",
          );

        return await archiveProject(
          requestId,
          projectId,
          actor,
          models.Project,
        );
      }

      case "review-submission":
        return await reviewSubmission(
          requestId,
          body,
          actor,
          models,
        );

      default:
        return fail(
          "Unsupported project update action.",
          400,
          "INVALID_PROJECT_ACTION",
        );
    }
  } catch (error) {
    return getErrorResponse(
      error,
      "update",
      requestId,
    );
  }
}

export async function DELETE(
  request: NextRequest,
) {
  const requestId = randomUUID();

  try {
    const actor =
      await authenticate(request);

    assertTrustedOrigin(request);

    const url = new URL(
      request.url,
    );

    for (const key of url.searchParams.keys()) {
      if (
        ![
          "projectId",
          "id",
        ].includes(key)
      ) {
        fail(
          "Unsupported archive request parameter.",
          400,
          "INVALID_QUERY_PARAMETER",
        );
      }

      if (
        url.searchParams.getAll(
          key,
        ).length !== 1
      ) {
        fail(
          "Duplicate archive request parameter.",
          400,
          "DUPLICATE_QUERY_PARAMETER",
        );
      }
    }

    const primaryId =
      url.searchParams.get(
        "projectId",
      );

    const alternateId =
      url.searchParams.get("id");

    if (
      primaryId &&
      alternateId &&
      primaryId !== alternateId
    ) {
      fail(
        "Conflicting project identifiers.",
        400,
        "PROJECT_ID_CONFLICT",
      );
    }

    const projectId =
      objectId(
        primaryId ??
          alternateId,
        "project ID",
      );

    const models =
      await getModels();

    return await archiveProject(
      requestId,
      projectId,
      actor,
      models.Project,
    );
  } catch (error) {
    return getErrorResponse(
      error,
      "archive",
      requestId,
    );
  }
}

export async function OPTIONS() {
  const requestId = randomUUID();

  return new NextResponse(null, {
    status: 204,
    headers: {
      ...responseHeaders(
        requestId,
      ),
      Allow:
        "GET, POST, PATCH, DELETE, OPTIONS",
    },
  });
}

export async function PUT() {
  const requestId = randomUUID();

  return NextResponse.json(
    {
      success: false,
      message:
        "Method not allowed. Use PATCH to update projects.",
      code: "METHOD_NOT_ALLOWED",
      requestId,
    },
    {
      status: 405,
      headers: {
        ...responseHeaders(
          requestId,
        ),
        Allow:
          "GET, POST, PATCH, DELETE, OPTIONS",
      },
    },
  );
}