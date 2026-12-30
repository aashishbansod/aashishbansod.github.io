import { assignmentTitle } from "@/lib/assignment-pdf";
import { validAssignment, privatePdf } from "@/lib/private-assignment";
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import mongoose, { type QueryFilter } from "mongoose";
import { randomUUID, createHash } from "node:crypto";
import connectDB from "@/lib/db";
import { connectStudentDB } from "@/lib/db";
import { getStudentOperationsModel } from "@/models/StudentOperations";
import Student from "@/models/Student";
import Internship, { catalogDurationDays } from "@/models/Internship";
import Payment, {
  hasVerifiedPaymentEvidence,
} from "@/models/Payment";
import {
  requireStudentAdminPermissions,
  assertStudentAdminRequestOrigin,
  isStudentAdminAuthError,
  createStudentAdminAuthErrorResponse,
} from "@/lib/student-admin-auth";
import {
  STUDENT_TASK_PLAN_CONFIG,
  STUDENT_TASK_PLAN_CODES,
  STUDENT_TASK_STATUSES,
  STUDENT_TASK_TYPES,
  STUDENT_TASK_DIFFICULTIES,
  StudentTaskModelError,
  getStudentTaskModel,
  getStudentTaskPlan,
  normalizeStudentTaskDomain,
  createStudentTask,
  updateStudentTask,
  publishStudentTask,
  archiveStudentTask,
  type StudentTaskActor,
  type StudentTaskEnrollment,
  type StudentTaskPlanCode,
  type CreateStudentTaskInput,
  type UpdateStudentTaskInput,
  type StudentTaskDocument,
  type IStudentTask,
} from "@/models/StudentTask";
import {
  STUDENT_SUBMISSION_STATUSES,
  STUDENT_SUBMISSION_REVIEW_ACTIONS,
  StudentSubmissionModelError,
  getStudentSubmissionModel,
  listAdminStudentSubmissions,
  getAdminStudentSubmissionById,
  getStudentSubmissionStatistics,
  reviewStudentSubmission,
  serializeAdminStudentSubmission,
  type ReviewStudentSubmissionInput,
  type StudentSubmissionStatus,
} from "@/models/StudentSubmission";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const TIME_ZONE = "Asia/Kolkata";
const MAX_BODY_BYTES = 4 * 1024 * 1024 + 128 * 1024;
const MAX_PDF_BYTES = 3 * 1024 * 1024;
const MAX_PAGE = 10000;
const MAX_LIMIT = 50;
const QUERY_TIMEOUT = 8000;
const DAY_MS = 86400000;
const REQUIRED_PERMISSIONS = [
  "internships",
  "manageInternshipTasks",
] as const;
const REVIEW_PERMISSIONS = ["internships", "manageInternshipTasks", "evaluateInternshipTasks"] as const;
const PUBLICATION_PERMISSIONS = [
  "internships",
  "manageInternshipTasks",
  "settings",
] as const;
const EDITABLE_FIELDS = [
  "starterCode",
  "title",
  "description",
  "instructions",
  "topic",
  "taskType",
  "difficulty",
  "learningObjectives",
  "resources",
  "expectedOutcome",
  "estimatedMinutes",
  "maximumPoints",
  "passingPoints",
  "evaluationRubric",
  "submissionType",
  "submissionRequired",
  "reviewRequired",
  "requiredForCompletion",
  "allowResubmission",
  "maximumAttempts",
  "allowLateSubmission",
  "submissionWindowDays",
] as const;
const CREATE_FIELDS = [
  ...EDITABLE_FIELDS,
  "domain",
  "planCode",
  "dayNumber",
  "sequence",
  "workspaceMode",
] as const;
type JsonRecord = Record<string, unknown>;
type Administrator = Awaited<
  ReturnType<typeof requireStudentAdminPermissions>
>;
type StudentConnection = NonNullable<
  Parameters<typeof getStudentTaskModel>[0]
>;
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
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "X-Request-Id": requestId,
    "CDN-Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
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
function handleError(
  error: unknown,
  requestId: string,
) {
  if (isStudentAdminAuthError(error)) {
    return createStudentAdminAuthErrorResponse(
      error,
      requestId,
    );
  }
  if (
    error instanceof RouteError ||
    error instanceof StudentTaskModelError ||
    error instanceof StudentSubmissionModelError
  ) {
    return failure(
      requestId,
      error.code,
      error.statusCode >= 500 ? "The task management service is temporarily unavailable." : error.message,
      error.statusCode,
    );
  }
  if (
    error instanceof mongoose.Error.ValidationError ||
    error instanceof mongoose.Error.CastError ||
    error instanceof mongoose.Error.StrictModeError
  ) {
    return failure(
      requestId,
      "VALIDATION_FAILED",
      "The supplied task or submission data is invalid.",
      400,
    );
  }
  if (error instanceof mongoose.Error.VersionError) {
    return failure(
      requestId,
      "VERSION_CONFLICT",
      "The record has changed. Refresh before continuing.",
      409,
    );
  }
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === 11000
  ) {
    return failure(
      requestId,
      "DUPLICATE_RECORD",
      "A matching record already exists.",
      409,
    );
  }
  console.error(
    "[student-admin/tasks]",
    requestId,
    error instanceof Error
      ? error.name
      : "UnknownError",
  );
  return failure(
    requestId,
    "TASK_SERVICE_UNAVAILABLE",
    "The task management service is temporarily unavailable.",
    503,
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
function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  if (declaredLength !== null && Number(declaredLength) !== total) fail("INVALID_CONTENT_LENGTH", "Request body length differs.");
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
async function authorize(
  request: NextRequest,
  publication = false,
  review = false,
) {
  assertStudentAdminRequestOrigin(request);
  const administrator =
    await requireStudentAdminPermissions(
      request,
      publication
        ? PUBLICATION_PERMISSIONS
        : review ? REVIEW_PERMISSIONS : REQUIRED_PERMISSIONS,
    );
  if (administrator.mainAdminApproved !== true) {
    fail(
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Main Admin approval is required.",
      403,
    );
  }
  return administrator;
}
function buildActor(
  administrator: Administrator,
): StudentTaskActor & { canReview: boolean } {
  const permissions =
    administrator.effectivePermissions;
  return {
    // Task ownership and review history use the verified MongoDB identity.
    id: administrator.id,
    role: "Student Operations Admin",
    authenticated: true,
    canReview: permissions.evaluateInternshipTasks === true,
    active: true,
    mainAdminApproved:
      administrator.mainAdminApproved === true,
    permissions: {
      internships:
        permissions.internships === true,
      manageInternshipTasks:
        permissions.manageInternshipTasks === true,
      settings:
        permissions.settings === true,
    },
  };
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
function capabilities(actor: StudentTaskActor & { canReview?: boolean }) {
  const manage =
    actor.mainAdminApproved &&
    actor.permissions.internships === true &&
    actor.permissions.manageInternshipTasks === true;
  const publish =
    manage &&
    actor.permissions.settings === true;
  return {
    createTask: manage,
    updateTask: manage,
    editTask: manage,
    publishTask: publish,
    archiveTask: publish,
    deleteTask: false,
    submissionReview: manage && actor.canReview === true,
    reviewSubmissions: manage && actor.canReview === true,
    approveSubmission: manage && actor.canReview === true,
    rejectSubmission: manage && actor.canReview === true,
    requestRevision: manage && actor.canReview === true,
    planBasedTasks: true,
    dailyTaskScheduling: true,
    curriculumCoverage: true,
    versionControl: true,
    auditHistory: true,
    fileSubmission: false,
    privateStorageConfigured: false,
    automaticProgressSynchronization: false,
    automaticCertificateApproval: false,
  };
}
function serializeTask(
  task: StudentTaskDocument,
  actor: StudentTaskActor,
) {
  const canPublish =
    actor.permissions.settings === true;
  return {
    workspaceMode: task.workspaceMode ?? "legacy",
    starterCode: task.starterCode,
    instructionPdf: task.instructionPdf ? { fileName: task.instructionPdf.fileName, sizeBytes: task.instructionPdf.sizeBytes } : null,
    id: task.taskId,
    taskId: task.taskId,
    title: task.title,
    description: task.description,
    instructions: task.instructions,
    domain: task.domain,
    track: task.domain,
    planCode: task.planCode,
    durationDays: task.durationDays,
    dayNumber: task.dayNumber,
    day: task.dayNumber,
    sequence: task.sequence,
    topic: task.topic,
    taskType: task.taskType,
    type: task.taskType,
    difficulty: task.difficulty,
    learningObjectives: task.learningObjectives,
    resources: task.resources,
    expectedOutcome: task.expectedOutcome,
    estimatedMinutes: task.estimatedMinutes,
    maximumPoints: task.maximumPoints,
    passingPoints: task.passingPoints,
    points: task.maximumPoints,
    evaluationRubric: task.evaluationRubric,
    submissionType: task.submissionType,
    submissionRequired: task.submissionRequired,
    reviewRequired: task.reviewRequired,
    requiredForCompletion: task.requiredForCompletion,
    allowResubmission: task.allowResubmission,
    maximumAttempts: task.maximumAttempts,
    allowLateSubmission: task.allowLateSubmission,
    submissionWindowDays: task.submissionWindowDays,
    status: task.status,
    publishedAt: task.publishedAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    version: Number(task.get("__v")),
    allowedActions: {
      edit: task.status === "draft",
      publish:
        task.status === "draft" && canPublish,
      archive:
        task.status === "draft" && canPublish,
      delete: false,
    },
  };
}
async function loadActiveDomains() {
  const rows = await Internship.find({
    status: "active",
    planCode: {
      $in: [...STUDENT_TASK_PLAN_CODES],
    },
  })
    .select(
      "domain planCode price priceInPaise currency durationMonths duration durationDays",
    )
    .limit(5001)
    .maxTimeMS(QUERY_TIMEOUT)
    .lean()
    .exec();
  if (rows.length > 5000) {
    fail(
      "CATALOG_LIMIT_EXCEEDED",
      "Internship catalog requires verification.",
      503,
    );
  }
  const domains = new Map<
    string,
    {
      domain: string;
      planCodes: StudentTaskPlanCode[];
    }
  >();
  for (const item of rows) {
    const row = item as unknown as JsonRecord;
    const plan = getStudentTaskPlan(
      row.planCode,
    );
    if (
      !plan ||
      typeof row.domain !== "string" ||
      row.price !== plan.amount ||
      catalogDurationDays(row) !== plan.durationDays
    ) {
      continue;
    }
    const domain = row.domain.trim();
    const key =
      normalizeStudentTaskDomain(domain);
    if (!key) {
      continue;
    }
    const existing = domains.get(key) ?? {
      domain,
      planCodes: [],
    };
    if (!existing.planCodes.includes(plan.code)) {
      existing.planCodes.push(plan.code);
    }
    domains.set(key, existing);
  }
  return [...domains.values()].sort(
    (a, b) => a.domain.localeCompare(b.domain),
  );
}
async function assertActiveDomain(
  domain: string,
  planCode: StudentTaskPlanCode,
  dayNumber: number,
  shared = false,
) {
  const domains = await loadActiveDomains();
  const matching = domains.find(
    (entry) =>
      normalizeStudentTaskDomain(entry.domain) ===
        normalizeStudentTaskDomain(domain) &&
      entry.planCodes.some(code => (shared || code === planCode) && dayNumber <= STUDENT_TASK_PLAN_CONFIG[code].durationDays),
  );
  if (!matching) {
    fail(
      "INACTIVE_INTERNSHIP_PLAN",
      "The selected domain and plan must be active in the internship catalog.",
      409,
    );
  }
  return matching.domain;
}
function validateTaskFields(
  input: JsonRecord,
  creation: boolean,
) {
  allowedFields(
    input,
    creation ? CREATE_FIELDS : EDITABLE_FIELDS,
  );
  if (input.starterCode !== undefined) {
    const code = record(input.starterCode);
    allowedFields(code, ["html", "css", "javascript"]);
    for (const file of ["html", "css", "javascript"]) {
      const source = code[file];
      if (typeof source !== "string" || Buffer.byteLength(source, "utf8") > 65536 || source.includes("\0"))
        fail("INVALID_STARTER", "Each starter file must be text up to 64 KiB.");
    }
  }
  const textFields = {
    title: 250,
    description: 20000,
    instructions: 30000,
    topic: 250,
    expectedOutcome: 10000,
  };
  for (const [key, max] of Object.entries(
    textFields,
  )) {
    if (input[key] !== undefined) {
      input[key] = stringValue(
        input[key],
        key,
        max,
      );
    }
  }
  if (creation) {
    for (const field of [
      "title",
      "description",
      "instructions",
      "topic",
      "domain",
      "planCode",
      "dayNumber",
    ]) {
      if (input[field] === undefined) {
        fail(
          "REQUIRED_FIELD",
          `${field} is required.`,
        );
      }
    }
  }
  if (input.taskType !== undefined) {
    enumValue(
      input.taskType,
      STUDENT_TASK_TYPES,
      "taskType",
    );
  }
  if (input.difficulty !== undefined) {
    enumValue(
      input.difficulty,
      STUDENT_TASK_DIFFICULTIES,
      "difficulty",
    );
  }
  const booleanFields = [
    "submissionRequired",
    "reviewRequired",
    "requiredForCompletion",
    "allowResubmission",
    "allowLateSubmission",
  ];
  for (const field of booleanFields) {
    if (
      input[field] !== undefined &&
      typeof input[field] !== "boolean"
    ) {
      fail(
        "INVALID_BOOLEAN",
        `${field} must be a boolean.`,
      );
    }
  }
  const numberFields = [
    ["estimatedMinutes", 1, 1440],
    ["maximumPoints", 1, 1000],
    ["passingPoints", 1, 1000],
    ["maximumAttempts", 1, 10],
    ["submissionWindowDays", 1, 180],
  ] as const;
  for (const [field, min, max] of numberFields) {
    if (input[field] !== undefined) {
      integer(
        input[field],
        field,
        min,
        max,
      );
    }
  }
  if (input.submissionType !== undefined) {
    enumValue(
      input.submissionType,
      [
        "none",
        "text",
        "link",
        "repository",
        "mixed",
        "frontend",
      ] as const,
      "submissionType",
    );
  }
  if (input.learningObjectives !== undefined) {
    if (
      !Array.isArray(input.learningObjectives) ||
      input.learningObjectives.length > 30
    ) {
      fail(
        "INVALID_LEARNING_OBJECTIVES",
        "Learning objectives must be a bounded array.",
      );
    }
    input.learningObjectives =
      input.learningObjectives.map(
        (value) =>
          stringValue(
            value,
            "learningObjective",
            2000,
          ),
      );
  }
  if (input.resources !== undefined) {
    if (
      !Array.isArray(input.resources) ||
      input.resources.length > 30
    ) {
      fail(
        "INVALID_RESOURCES",
        "Resources must be a bounded array.",
      );
    }
    input.resources = input.resources.map(
      (value) => {
        const resource = record(value);
        allowedFields(resource, [
          "title",
          "type",
          "url",
          "description",
          "order",
        ]);
        const url = stringValue(
          resource.url,
          "resource.url",
          2048,
        );
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          fail(
            "INVALID_RESOURCE_URL",
            "Resource URL is invalid.",
          );
        }
        if (
          parsed.protocol !== "https:" ||
          parsed.username ||
          parsed.password
        ) {
          fail(
            "INVALID_RESOURCE_URL",
            "Resources must use HTTPS URLs.",
          );
        }
        return {
          title: stringValue(
            resource.title,
            "resource.title",
            250,
          ),
          type: enumValue(
            resource.type,
            [
              "article",
              "video",
              "documentation",
              "reference",
              "pdf",
              "repository",
            ] as const,
            "resource.type",
          ),
          url,
          ...(resource.description !== undefined
            ? {
                description: stringValue(
                  resource.description,
                  "resource.description",
                  2000,
                  0,
                ),
              }
            : {}),
          ...(resource.order !== undefined
            ? {
                order: integer(
                  resource.order,
                  "resource.order",
                  0,
                  100,
                ),
              }
            : {}),
        };
      },
    );
  }
  if (input.evaluationRubric !== undefined) {
    if (
      !Array.isArray(input.evaluationRubric) ||
      input.evaluationRubric.length > 20
    ) {
      fail(
        "INVALID_RUBRIC",
        "Evaluation rubric must be a bounded array.",
      );
    }
    const criteria = new Set<string>();
    input.evaluationRubric =
      input.evaluationRubric.map((value) => {
        const criterion = record(value);
        allowedFields(criterion, [
          "criterion",
          "description",
          "maximumPoints",
        ]);
        const name = stringValue(
          criterion.criterion,
          "criterion",
          200,
        );
        const key = name.toLowerCase();
        if (criteria.has(key)) {
          fail(
            "DUPLICATE_RUBRIC_CRITERION",
            "Rubric criteria must be unique.",
          );
        }
        criteria.add(key);
        return {
          criterion: name,
          description: stringValue(
            criterion.description,
            "criterion.description",
            2000,
          ),
          maximumPoints: integer(
            criterion.maximumPoints,
            "criterion.maximumPoints",
            1,
            1000,
          ),
        };
      });
  }
  return input;
}
async function loadEnrollment(
  studentId: string,
  internId: string,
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
        "isActive", "accountLocked", "lockedUntil", "paymentStatus", "internshipId", "internshipTrack",
        "applicationId",
        "email",
        "emailVerified", "adminApprovedBy", "adminApprovedAt", "studentOpsApprovedBy", "studentOpsApprovedAt", "operationsSyncStatus",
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
  if (!/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(internId) || permanentId !== internId) {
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
    (student.lockedUntil != null && dateValue(student.lockedUntil, "lockedUntil").getTime() > Date.now()) ||
    student.paymentStatus !== "paid" ||
      startedAt.getTime() > Date.now() ||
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
  if (student.emailVerified !== true || student.operationsSyncStatus !== "synced") {
    fail("ENROLLMENT_SYNC_REQUIRED", "Verified synchronized enrollment is required.", 409);
  }
  for (const [actor, at] of [[student.adminApprovedBy, student.adminApprovedAt], [student.studentOpsApprovedBy, student.studentOpsApprovedAt]]) {
    if (!/^[a-f0-9]{24}$/i.test(String(actor ?? "")) || dateValue(at, "approvalDate").getTime() > Date.now()) fail("ENROLLMENT_APPROVAL_REQUIRED", "Verified approval evidence is required.", 403);
  }
  const operations = await getStudentOperationsModel();
  const mirrors = await operations.find({ mainStudentId: studentId }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (mirrors.length !== 1) fail("ENROLLMENT_SYNC_REQUIRED", "Unique operations enrollment is required.", 409);
  const mirror = mirrors[0] as unknown as JsonRecord;
  for (const field of ["studentId", "applicationId", "internshipId", "adminApprovedBy", "dashboardStudentId", "internshipPlanCode", "internshipDurationDays", "razorpayOrderId", "razorpayPaymentId", "studentOpsApprovedBy"]) {
    if (String(mirror[field] ?? "") !== String(student[field] ?? "")) fail("ENROLLMENT_SYNC_REQUIRED", "Enrollment records differ.", 409);
  }
  for (const field of ["internshipStartedAt", "internshipEndsAt", "adminApprovedAt", "studentOpsApprovedAt"]) {
    if (dateValue(mirror[field], field).getTime() !== dateValue(student[field], field).getTime()) fail("ENROLLMENT_SYNC_REQUIRED", "Enrollment dates differ.", 409);
  }
  if (mirror.studentOpsApprovalStatus !== "approved" || mirror.operationsApprovalStatus !== "approved" || mirror.dashboardAccountLocked === true || String(mirror.email).toLowerCase() !== String(student.email).toLowerCase() || normalizeStudentTaskDomain(String(mirror.internshipTrack ?? "")) !== normalizeStudentTaskDomain(String(student.internshipTrack ?? student.selectedInternshipDomain ?? student.internshipDomain ?? ""))) fail("ENROLLMENT_SYNC_REQUIRED", "Operations enrollment requires review.", 409);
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
      paymentData.applicationId &&
      String(paymentData.applicationId) !==
        String(student.applicationId)
    ) ||
    normalizeStudentTaskDomain(payment.internship) !== normalizeStudentTaskDomain(stringValue(student.internshipTrack ?? student.selectedInternshipDomain ?? student.internshipDomain, "internshipDomain", 160)) ||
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
    internId,
    domain: stringValue(
      student.internshipTrack ?? student.selectedInternshipDomain ??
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
async function taskStatistics(
  connection: StudentConnection,
  domain?: string,
  planCode?: StudentTaskPlanCode,
) {
  const model = getStudentTaskModel(connection);
  const match = {
    ...(domain
      ? {
          domainKey:
            normalizeStudentTaskDomain(domain),
        }
      : {}),
    ...(planCode ? { $and: [{ $or: [{ planCode, workspaceMode: { $ne: "frontend" } }, { workspaceMode: "frontend", dayNumber: { $lte: STUDENT_TASK_PLAN_CONFIG[planCode].durationDays } }] }] } : {}),
  };
  const rows = await model
    .aggregate<{
      _id: string;
      total: number;
    }>([
      { $match: match },
      {
        $group: {
          _id: "$status",
          total: { $sum: 1 },
        },
      },
    ])
    .option({
      maxTimeMS: QUERY_TIMEOUT,
    })
    .exec();
  const count = (status: string) =>
    rows.find((row) => row._id === status)
      ?.total ?? 0;
  return {
    totalTasks: rows.reduce(
      (sum, row) => sum + row.total,
      0,
    ),
    draftTasks: count("draft"),
    publishedTasks: count("published"),
    archivedTasks: count("archived"),
  };
}
async function curriculumStatistics(
  connection: StudentConnection,
  domain: string | undefined,
  activeDomains: ReturnType<typeof loadActiveDomains>,
) {
  const model = getStudentTaskModel(connection);
  const rows = await model
    .aggregate<{
      _id: {
        domain: string;
        planCode: StudentTaskPlanCode;
        workspaceMode?: string;
      };
      days: number[];
      totalTasks: number;
    }>([
      {
        $match: {
          status: "published",
          publishedAt: {
            $lte: new Date(),
          },
          requiredForCompletion: true,
          submissionRequired: true,
          reviewRequired: true,
          ...(domain
            ? {
                domainKey:
                  normalizeStudentTaskDomain(domain),
              }
            : {}),
        },
      },
      {
        $group: {
          _id: {
            domain: "$domain",
            planCode: "$planCode",
            workspaceMode: "$workspaceMode",
          },
          days: {
            $addToSet: "$dayNumber",
          },
          totalTasks: {
            $sum: 1,
          },
        },
      },
      {
        $sort: {
          "_id.domain": 1,
          "_id.planCode": 1,
        },
      },
      { $limit: 5001 },
    ])
    .option({
      maxTimeMS: QUERY_TIMEOUT,
    })
    .exec();
  if (rows.length > 5000) {
    fail(
      "CURRICULUM_LIMIT_EXCEEDED",
      "Curriculum records require verification.",
      503,
    );
  }
  const catalog = await activeDomains;
  return catalog.filter(entry => !domain || normalizeStudentTaskDomain(entry.domain) === normalizeStudentTaskDomain(domain)).flatMap(entry => entry.planCodes.map(code => {
    const plan = STUDENT_TASK_PLAN_CONFIG[code];
    const matching = rows.filter(row => normalizeStudentTaskDomain(row._id.domain) === normalizeStudentTaskDomain(entry.domain) && (row._id.workspaceMode === "frontend" || row._id.planCode === code));
    const days = new Set(matching.flatMap(row => row.days).filter(day => Number.isInteger(day) && day >= 1 && day <= plan.durationDays));
    const missingDays = Array.from({ length: plan.durationDays }, (_, index) => index + 1).filter(day => !days.has(day));
    return { domain: entry.domain, planCode: code, durationDays: plan.durationDays, totalRequiredTasks: matching.reduce((sum, row) => sum + (row._id.workspaceMode === "frontend" ? row.days.filter(day => day >= 1 && day <= plan.durationDays).length : row.totalTasks), 0), publishedCurriculumDays: days.size, missingCurriculumDays: missingDays, curriculumComplete: missingDays.length === 0, coveragePercentage: Math.floor(days.size / plan.durationDays * 10000) / 100 };
  }));
}
function pagination(
  page: number,
  limit: number,
  total: number,
) {
  return {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
    hasNextPage: page * limit < total,
    hasPreviousPage: page > 1,
  };
}
function metadata(actor: StudentTaskActor & { canReview?: boolean }) {
  return {
    permissions: actor.permissions,
    capabilities: capabilities(actor),
    plans: Object.values(
      STUDENT_TASK_PLAN_CONFIG,
    ),
    timeZone: TIME_ZONE,
    mainAdminApproved:
      actor.mainAdminApproved,
  };
}
export async function GET(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    const params = request.nextUrl.searchParams;
    const requestedView = params.get("view") ?? params.get("section") ?? "overview";
    const review = params.has("submissionId") || requestedView === "submissions";
    const administrator = await authorize(request, false, review);
    const actor = buildActor(administrator);
    const supported = new Set([
      "view",
      "section",
      "page",
      "limit",
      "search",
      "domain",
      "track",
      "planCode",
      "durationDays",
      "dayNumber",
      "status",
      "difficulty",
      "taskType",
      "taskId",
      "submissionId",
      "submissionStatus",
      "internId",
    ]);
    for (const key of params.keys()) {
      if (
        !supported.has(key) ||
        params.getAll(key).length !== 1
      ) {
        fail(
          "UNSUPPORTED_QUERY",
          `Unsupported or duplicate query parameter: ${key}`,
        );
      }
    }
    for (const [first, second] of [["view", "section"], ["domain", "track"]]) {
      if (params.has(first) && params.has(second) && params.get(first) !== params.get(second)) fail("CONFLICTING_QUERY", "Conflicting query parameters.");
    }
    const view = enumValue(
      requestedView,
      [
        "overview",
        "tasks",
        "library",
        "submissions",
        "curriculum",
        "pdf",
        "domains",
      ] as const,
      "view",
    );
    const page = queryInteger(
      params,
      "page",
      1,
      MAX_PAGE,
    );
    const limit = queryInteger(
      params,
      "limit",
      20,
      MAX_LIMIT,
    );
    const search = queryString(
      params,
      "search",
      120,
    );
    const domain =
      queryString(params, "domain", 160) ??
      queryString(params, "track", 160);
    const rawPlan = queryString(
      params,
      "planCode",
      30,
    );
    let planCode = rawPlan
      ? enumValue(
          rawPlan,
          STUDENT_TASK_PLAN_CODES,
          "planCode",
        )
      : undefined;
    const rawDuration = queryString(
      params,
      "durationDays",
      3,
    );
    if (rawDuration) {
      const matching = Object.values(
        STUDENT_TASK_PLAN_CONFIG,
      ).find(
        (plan) =>
          String(plan.durationDays) === rawDuration,
      );
      if (
        !matching ||
        (
          planCode &&
          planCode !== matching.code
        )
      ) {
        fail(
          "INVALID_PLAN_DURATION",
          "Plan and duration must match.",
        );
      }
      planCode = matching.code;
    }
    const connection = await database();
    if (view === "pdf") {
      const id = queryString(params,"taskId",100) ?? "";
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) fail("INVALID_TASK_ID","Invalid task identifier.");
      const task = await getStudentTaskModel(connection).findOne({taskId:id})
        .select("taskId +instructionPdf").maxTimeMS(8000).exec();
      const pdf = task?.instructionPdf;
      if (!pdf) fail("PDF_NOT_FOUND","Instructions unavailable.",404);
      const stored = await pdfCollection(connection).findOne({
        _id: pdf.storageKey, sizeBytes: pdf.sizeBytes, sha256: pdf.sha256,
      }, {maxTimeMS:8000});
      if (!stored || stored.contentBase64.length > 4194304) fail("PDF_NOT_FOUND","Instructions unavailable.",404);
      const bytes = Buffer.from(stored.contentBase64,"base64");
      if (bytes.length !== pdf.sizeBytes || createHash("sha256").update(bytes).digest("hex") !== pdf.sha256 ||
          bytes.subarray(0,5).toString("ascii") !== "%PDF-") fail("PDF_INVALID","Instructions require verification.",409);
      await authorize(request);
      if (request.headers.get("accept") === "application/pdf") return privatePdf(bytes);
      return success(requestId,{pdf:stored.contentBase64,...metadata(actor)});
    }
    if (view === "domains") {
      return success(requestId, {
        domains: await loadActiveDomains(),
        ...metadata(actor),
      });
    }
    if (view === "curriculum") {
      const catalog = loadActiveDomains();
      const [domains, curriculum] = await Promise.all([
        catalog,
        curriculumStatistics(connection, domain, catalog),
      ]);
      return success(requestId, {
        curriculum,
        domains,
        ...metadata(actor),
      });
    }
    const submissionId = queryString(
      params,
      "submissionId",
      100,
    );
    if (submissionId) {
      const submission =
        await getAdminStudentSubmissionById(
          connection,
          actor,
          submissionId,
        );
      const {
        auditHistory,
        ...safeSubmission
      } = submission;
      const student = await Student.findOne({dashboardStudentId:submission.internId})
        .select("fullName").lean().maxTimeMS(QUERY_TIMEOUT).exec();
      return success(requestId, {
        submission: {
          ...safeSubmission,
          studentName:student?.fullName,
          instructions: (await getStudentTaskModel(connection).findOne({
            taskId: submission.taskId, domainKey: normalizeStudentTaskDomain(submission.domain),
          }).select("instructions").maxTimeMS(8000).lean().exec())?.instructions,
        },
        ...(
          administrator.effectivePermissions
            .viewAuditHistory === true
            ? { auditHistory }
            : {}
        ),
        ...metadata(actor),
      });
    }
    if (view === "submissions") {
      const rawStatus =
        queryString(
          params,
          "submissionStatus",
          40,
        ) ??
        queryString(
          params,
          "status",
          40,
        );
      const status = rawStatus
        ? enumValue(
            rawStatus,
            STUDENT_SUBMISSION_STATUSES,
            "submissionStatus",
          )
        : undefined;
      if (search) {
        fail(
          "UNSUPPORTED_SUBMISSION_SEARCH",
          "Use the Intern ID or task ID filter for submission searches.",
        );
      }
      const [result, statistics] =
        await Promise.all([
          listAdminStudentSubmissions(
            connection,
            actor,
            {
              page,
              limit: Math.min(limit, 20),
              domain,
              planCode,
              status:
                status as
                  | StudentSubmissionStatus
                  | undefined,
              taskId: queryString(
                params,
                "taskId",
                100,
              ),
              internId: queryString(
                params,
                "internId",
                128,
              ),
            },
          ),
          getStudentSubmissionStatistics(
            connection,
            actor,
            {
              domain,
              planCode,
            },
          ),
        ]);
      return success(requestId, {
        ...result,
        records: result.submissions,
        pagination: pagination(
          result.page,
          result.limit,
          result.total,
        ),
        statistics,
        submissionStatistics: statistics,
        ...metadata(actor),
      });
    }
    const rawStatus = queryString(
      params,
      "status",
      40,
    );
    const status = rawStatus
      ? enumValue(
          rawStatus,
          STUDENT_TASK_STATUSES,
          "status",
        )
      : undefined;
    const rawDifficulty = queryString(
      params,
      "difficulty",
      30,
    );
    const difficulty = rawDifficulty
      ? enumValue(
          rawDifficulty,
          STUDENT_TASK_DIFFICULTIES,
          "difficulty",
        )
      : undefined;
    const rawTaskType = queryString(
      params,
      "taskType",
      30,
    );
    const taskType = rawTaskType
      ? enumValue(
          rawTaskType,
          STUDENT_TASK_TYPES,
          "taskType",
        )
      : undefined;
    const dayNumber = params.has("dayNumber")
      ? queryInteger(
          params,
          "dayNumber",
          1,
          planCode
            ? STUDENT_TASK_PLAN_CONFIG[planCode]
                .durationDays
            : 180,
        )
      : undefined;
    const taskId = queryString(
      params,
      "taskId",
      100,
    );
    const filter: QueryFilter<IStudentTask> = {
      ...(domain
        ? {
            domainKey:
              normalizeStudentTaskDomain(domain),
          }
        : {}),
      ...(planCode ? { $and: [{ $or: [{ planCode, workspaceMode: { $ne: "frontend" } }, { workspaceMode: "frontend", dayNumber: { $lte: STUDENT_TASK_PLAN_CONFIG[planCode].durationDays } }] }] } : {}),
      ...(status ? { status } : {}),
      ...(difficulty ? { difficulty } : {}),
      ...(taskType ? { taskType } : {}),
      ...(dayNumber ? { dayNumber } : {}),
      ...(taskId ? { taskId } : {}),
      ...(search
        ? {
            $or: [
              {
                title: {
                  $regex: escapeRegex(search),
                  $options: "i",
                },
              },
              {
                topic: {
                  $regex: escapeRegex(search),
                  $options: "i",
                },
              },
              {
                domain: {
                  $regex: escapeRegex(search),
                  $options: "i",
                },
              },
              {
                taskId: {
                  $regex: escapeRegex(search),
                  $options: "i",
                },
              },
            ],
          }
        : {}),
    };
    const model =
      getStudentTaskModel(connection);
    const activeDomains = loadActiveDomains();
    const [
      records,
      total,
      statistics,
      submissionStatistics,
      domains,
      curriculum,
    ] = await Promise.all([
      model
        .find(filter)
        .select("+instructionPdf +starterCode")
        .sort({
          domain: 1,
          durationDays: 1,
          dayNumber: 1,
          sequence: 1,
          _id: 1,
        })
        .skip((page - 1) * limit)
        .limit(limit)
        .maxTimeMS(QUERY_TIMEOUT)
        .exec(),
      model
        .countDocuments(filter)
        .maxTimeMS(QUERY_TIMEOUT)
        .exec(),
      taskStatistics(
        connection,
        domain,
        planCode,
      ),
      getStudentSubmissionStatistics(
        connection,
        actor,
        {
          domain,
          planCode,
        },
      ),
      activeDomains,
      curriculumStatistics(
        connection,
        domain,
        activeDomains,
      ),
    ]);
    const tasks = records.map(
      (task) => serializeTask(task, actor),
    );
    return success(requestId, {
      tasks,
      records: tasks,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      pagination: pagination(
        page,
        limit,
        total,
      ),
      statistics: {
        ...statistics,
        totalSubmissions:
          submissionStatistics.total,
        pendingReviews:
          submissionStatistics.pendingReview,
        approvedSubmissions:
          submissionStatistics.approved,
        rejectedSubmissions:
          submissionStatistics.rejected,
        revisionRequired:
          submissionStatistics.revisionRequired,
      },
      taskStatistics: statistics,
      submissionStatistics,
      domains,
      curriculum,
      ...metadata(actor),
    });
  } catch (error) {
    return handleError(
      error,
      requestId,
    );
  }
}
function pdfCollection(connection: StudentConnection) {
  if (!connection.db) fail("DATABASE_UNAVAILABLE", "Student database unavailable.", 503);
  return connection.db.collection<{ _id: string; fileName: string; sizeBytes: number; sha256: string; contentBase64: string; createdAt: Date }>("student_task_instruction_pdfs");
}
async function storeInstructionPdf(connection: StudentConnection, value: unknown) {
  const input = record(value);
  allowedFields(input, ["fileName", "contentBase64"]);
  const fileName = stringValue(input.fileName, "fileName", 200).replace(/[\u202a-\u202e\u2066-\u2069]/g,"");
  if (!/^[^/\\\u0000-\u001f\u007f]+\.pdf$/i.test(fileName)) fail("INVALID_PDF_NAME", "A valid PDF filename is required.");
  const encoded = input.contentBase64;
  if (typeof encoded !== "string" || encoded.length > Math.ceil(MAX_PDF_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) fail("INVALID_PDF", "A valid PDF of at most 3 MiB is required.");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded || bytes.length > MAX_PDF_BYTES || bytes.subarray(0, 5).toString("ascii") !== "%PDF-" || !/%%EOF\s*$/.test(bytes.subarray(-2048).toString("latin1"))) fail("INVALID_PDF", "Invalid PDF content.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (!await validAssignment(bytes)) fail("INVALID_PDF","Select an unencrypted PDF with 1–200 pages.");
  const storageKey = `tasks/${randomUUID()}.pdf`;
  await pdfCollection(connection).insertOne({ _id: storageKey, fileName, sizeBytes: bytes.length, sha256, contentBase64: encoded, createdAt: new Date() });
  return { storageKey, fileName, sizeBytes: bytes.length, sha256 };
}
async function createTask(
  connection: StudentConnection,
  value: unknown,
  request: NextRequest,
  pdfUpload?: unknown,
) {
  const raw = record(value);
  const mode = enumValue(raw.workspaceMode ?? "legacy", ["legacy", "frontend"] as const, "workspaceMode");
  if (mode === "frontend") {
    if (raw.sequence !== undefined && raw.sequence !== 1) fail("INVALID_SEQUENCE", "Shared frontend tasks require sequence 1.");
    if (pdfUpload === undefined) fail("PDF_REQUIRED","Choose an instructions PDF.");
    const file = record(pdfUpload);
    raw.title ||= assignmentTitle(stringValue(file.fileName,"fileName",200),"Daily task");
    raw.description ??= "Build the frontend described in the attached assignment PDF.";
    raw.expectedOutcome ??= "Complete the requirements in the task PDF.";
    raw.taskType ??= "practical";
    raw.difficulty ??= "beginner";
    raw.submissionType ??= "frontend";
    raw.submissionRequired ??= true;
    raw.reviewRequired ??= true;
    raw.requiredForCompletion ??= true;
    raw.allowResubmission ??= true;
    raw.maximumAttempts ??= 10;
    raw.allowLateSubmission ??= true;
    raw.submissionWindowDays ??= 181 - integer(raw.dayNumber,"dayNumber",1,180);
    raw.maximumPoints ??= 100;
    raw.passingPoints ??= 1;
    raw.learningObjectives ??= [];
    raw.evaluationRubric ??= [{criterion:"Task requirements",description:"Verify source structure and rendered output.",maximumPoints:100}];
    raw.planCode = "SIX_MONTHS";
    raw.instructions ??= "Follow the attached task instructions PDF.";
    raw.topic ??= raw.title;
  }
  const input = validateTaskFields(raw, true);
  if (typeof input.passingPoints === "number" && typeof input.maximumPoints === "number" && input.passingPoints > input.maximumPoints) fail("INVALID_POINTS", "Passing points cannot exceed maximum points.");
  if (pdfUpload !== undefined && mode !== "frontend") fail("INVALID_PDF_MODE", "PDF instructions require frontend mode.");
  const planCode = enumValue(
    input.planCode,
    STUDENT_TASK_PLAN_CODES,
    "planCode",
  );
  const plan =
    STUDENT_TASK_PLAN_CONFIG[planCode];
  const dayNumber = integer(
    input.dayNumber,
    "dayNumber",
    1,
    plan.durationDays,
  );
  const domain = await assertActiveDomain(
    stringValue(
      input.domain,
      "domain",
      160,
    ),
    planCode,
    dayNumber,
    mode === "frontend",
  );
  const sequence =
    input.sequence === undefined
      ? 1
      : integer(
          input.sequence,
          "sequence",
          1,
          20,
        );
  const instructionPdf = pdfUpload === undefined ? undefined : await storeInstructionPdf(connection, pdfUpload);
  const refreshedActor = buildActor(await authorize(request));
  const task = await createStudentTask(
    connection,
    refreshedActor,
    {
      ...input,
      ...(instructionPdf ? { instructionPdf } : {}),
      domain,
      planCode,
      dayNumber,
      sequence,
    } as CreateStudentTaskInput,
  );
  return serializeTask(
    task,
    refreshedActor,
  );
}
async function mutate(
  request: NextRequest,
  requestId: string,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
) {
  await authorize(request);
  if (request.nextUrl.search) fail("INVALID_QUERY", "Mutation query parameters are not supported.");
  assertStudentAdminRequestOrigin(
    request,
  );
  const body = await readBody(request);
  const action = enumValue(
    body.action ??
      (
        method === "DELETE"
          ? "archive-task"
          : undefined
      ),
    [
      "create-task",
      "update-task",
      "publish-task",
      "archive-task",
      "review-submission",
    ] as const,
    "action",
  );
  if (
    method === "DELETE" &&
    action !== "archive-task"
  ) {
    fail(
      "METHOD_NOT_ALLOWED",
      "DELETE only supports draft archival.",
      405,
    );
  }
  if (
    action === "create-task" &&
    method !== "POST"
  ) {
    fail(
      "METHOD_NOT_ALLOWED",
      "Task creation requires POST.",
      405,
    );
  }
  const publication =
    action === "publish-task" ||
    action === "archive-task";
  const administrator = await authorize(
    request,
    publication,
    action === "review-submission",
  );
  const actor = buildActor(
    administrator,
  );
  const connection = await database();
  if (action === "create-task") {
    allowedFields(body, [
      "action",
      "task",
      "pdfUpload",
    ]);
    const task = await createTask(
      connection,
      body.task,
      request,
      body.pdfUpload,
    );
    return success(
      requestId,
      {
        task,
        message:
          "Task draft created successfully.",
        ...metadata(actor),
      },
      201,
    );
  }
  if (action === "review-submission") {
    allowedFields(body, [
      "action",
      "submissionId",
      "expectedVersion",
      "reviewAction",
      "feedback",
      "score",
      "rubricScores",
    ]);
    const submissionId = stringValue(
      body.submissionId,
      "submissionId",
      100,
    );
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(submissionId)) fail("INVALID_SUBMISSION_ID", "Invalid submission identifier.");
    const expectedVersion = integer(
      body.expectedVersion,
      "expectedVersion",
      0,
      Number.MAX_SAFE_INTEGER,
    );
    const reviewAction = enumValue(
      body.reviewAction,
      STUDENT_SUBMISSION_REVIEW_ACTIONS,
      "reviewAction",
    );
    const input: ReviewStudentSubmissionInput = {
      submissionId,
      expectedVersion,
      action: reviewAction,
    };
    if (body.feedback !== undefined) {
      input.feedback = stringValue(
        body.feedback,
        "feedback",
        10000,
        0,
      );
    }
    if (body.score !== undefined) {
      input.score = integer(
        body.score,
        "score",
        0,
        1000,
      );
    }
    if (body.rubricScores !== undefined) {
      if (
        !Array.isArray(body.rubricScores) ||
        body.rubricScores.length > 20
      ) {
        fail(
          "INVALID_RUBRIC_SCORES",
          "Invalid rubric scores.",
        );
      }
      input.rubricScores =
        body.rubricScores.map(
          (value) => {
            const item = record(value);
            allowedFields(item, [
              "criterion",
              "awardedPoints",
              "feedback",
            ]);
            return {
              criterion: stringValue(
                item.criterion,
                "criterion",
                200,
              ),
              awardedPoints: integer(
                item.awardedPoints,
                "awardedPoints",
                0,
                1000,
              ),
              ...(item.feedback !== undefined
                ? {
                    feedback: stringValue(
                      item.feedback,
                      "feedback",
                      2000,
                      0,
                    ),
                  }
                : {}),
            };
          },
        );
    }
    const model =
      getStudentSubmissionModel(connection);
    const existing = await model
      .findOne({ submissionId })
      .select(
        "studentId internId status __v",
      )
      .maxTimeMS(QUERY_TIMEOUT)
      .exec();
    if (!existing) {
      fail(
        "SUBMISSION_NOT_FOUND",
        "Submission was not found.",
        404,
      );
    }
    if (
      Number(existing.get("__v")) !==
      expectedVersion
    ) {
      fail(
        "SUBMISSION_VERSION_CONFLICT",
        "Submission has changed. Refresh before continuing.",
        409,
      );
    }
    const enrollment = await loadEnrollment(
      existing.studentId,
      existing.internId,
    );
    const refreshedAdministrator =
      await authorize(request, false, true);
    const refreshedActor = buildActor(
      refreshedAdministrator,
    );
    const submission =
      await reviewStudentSubmission(
        connection,
        refreshedActor,
        enrollment,
        input,
      );
    const serializedSubmission = serializeAdminStudentSubmission(
      submission,
      refreshedActor,
    );
    const safeSubmission =
      refreshedAdministrator.effectivePermissions
        .viewAuditHistory === true
        ? {
            ...serializedSubmission,
            auditHistory: submission.auditHistory.map(
              (entry) => ({
                action: entry.action,
                actorId: entry.actorId,
                actorRole: entry.actorRole,
                attemptNumber: entry.attemptNumber,
                previousStatus: entry.previousStatus,
                nextStatus: entry.nextStatus,
                reason: entry.reason,
                occurredAt: entry.occurredAt,
              }),
            ),
          }
        : serializedSubmission;
    return success(requestId, {
      submission: safeSubmission,
      message:
        "Submission review saved successfully.",
      progressSynchronization: {
        automatic: false,
        required: true,
      },
      ...metadata(refreshedActor),
    });
  }
  const taskId = stringValue(
    body.taskId,
    "taskId",
    100,
  );
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(taskId)) fail("INVALID_TASK_ID", "Invalid task identifier.");
  const expectedVersion = integer(
    body.expectedVersion,
    "expectedVersion",
    0,
    Number.MAX_SAFE_INTEGER,
  );
  if (action === "update-task") {
    allowedFields(body, [
      "action",
      "taskId",
      "expectedVersion",
      "task",
      "pdfUpload",
    ]);
    const input = validateTaskFields(
      record(body.task),
      false,
    );
    const existing = await getStudentTaskModel(connection)
      .findOne({ taskId, status: "draft", __v: expectedVersion })
      .select("domain planCode dayNumber workspaceMode")
      .maxTimeMS(QUERY_TIMEOUT)
      .exec();
    if (!existing) fail("TASK_VERSION_CONFLICT", "Refresh the draft before editing.", 409);
    await assertActiveDomain(existing.domain, existing.planCode, existing.dayNumber, existing.workspaceMode === "frontend");
    if (body.pdfUpload !== undefined) {
      if (existing.workspaceMode !== "frontend") fail("INVALID_TASK_MODE", "PDF uploads require a frontend draft.");
      input.instructionPdf = await storeInstructionPdf(connection, body.pdfUpload);
    }
    if (Object.keys(input).length === 0) {
      fail(
        "EMPTY_TASK_UPDATE",
        "At least one editable field is required.",
      );
    }
    const task = await updateStudentTask(
      connection,
      buildActor(await authorize(request)),
      taskId,
      expectedVersion,
      input as UpdateStudentTaskInput,
    );
    return success(requestId, {
      task: serializeTask(task, actor),
      message:
        "Task draft updated successfully.",
      ...metadata(actor),
    });
  }
  if (action === "publish-task") {
    allowedFields(body, [
      "action",
      "taskId",
      "expectedVersion",
    ]);
    const model =
      getStudentTaskModel(connection);
    const existing = await model
      .findOne({ taskId })
      .select("+instructionPdf +starterCode")
      .maxTimeMS(QUERY_TIMEOUT)
      .exec();
    if (!existing) {
      fail(
        "TASK_NOT_FOUND",
        "Task was not found.",
        404,
      );
    }
    const planCode = enumValue(
      existing.planCode,
      STUDENT_TASK_PLAN_CODES,
      "planCode",
    );
    await assertActiveDomain(existing.domain, planCode, existing.dayNumber, existing.workspaceMode === "frontend");
    if (Number(existing.get("__v")) !== expectedVersion || existing.status !== "draft") fail("TASK_VERSION_CONFLICT", "Refresh the draft before publishing.", 409);
    if (existing.workspaceMode === "frontend") {
      if (!existing.instructionPdf) fail("PDF_REQUIRED", "Upload task instructions before publishing.", 409);
      const pdf = await pdfCollection(connection).findOne({ _id: existing.instructionPdf.storageKey, sha256: existing.instructionPdf.sha256, sizeBytes: existing.instructionPdf.sizeBytes }, { maxTimeMS: QUERY_TIMEOUT });
      if (!pdf || createHash("sha256").update(Buffer.from(pdf.contentBase64,"base64")).digest("hex") !== existing.instructionPdf.sha256) fail("PDF_NOT_FOUND", "Task instructions are unavailable.", 409);
    }
    if (
      existing.submissionType === "file"
    ) {
      fail(
        "PRIVATE_STORAGE_REQUIRED",
        "Secure file submission is not configured.",
        409,
      );
    }
    if (
      existing.requiredForCompletion &&
      (
        !existing.submissionRequired ||
        !existing.reviewRequired
      )
    ) {
      fail(
        "INVALID_COMPLETION_POLICY",
        "Required tasks must have reviewed submissions.",
        409,
      );
    }
    const refreshedAdministrator =
      await authorize(request, true);
    const refreshedActor = buildActor(
      refreshedAdministrator,
    );
    const task = await publishStudentTask(
      connection,
      refreshedActor,
      taskId,
      expectedVersion,
    );
    return success(requestId, {
      task: serializeTask(
        task,
        refreshedActor,
      ),
      message:
        "Task published successfully.",
      ...metadata(refreshedActor),
    });
  }
  if (action === "archive-task") {
    allowedFields(body, [
      "action",
      "taskId",
      "expectedVersion",
      "reason",
    ]);
    const reason = stringValue(
      body.reason,
      "reason",
      1000,
      5,
    );
    const task = await archiveStudentTask(
      connection,
      buildActor(await authorize(request, true)),
      taskId,
      expectedVersion,
      reason,
    );
    return success(requestId, {
      task: serializeTask(task, actor),
      message:
        "Task draft archived successfully.",
      ...metadata(actor),
    });
  }
  return fail(
    "UNSUPPORTED_ACTION",
    "Unsupported task action.",
  );
}
export async function POST(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    return await mutate(
      request,
      requestId,
      "POST",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
    );
  }
}
export async function PATCH(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    return await mutate(
      request,
      requestId,
      "PATCH",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
    );
  }
}
export async function PUT(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    return await mutate(
      request,
      requestId,
      "PUT",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
    );
  }
}
export async function DELETE(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    return await mutate(
      request,
      requestId,
      "DELETE",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
    );
  }
}
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...headers(randomUUID()),
      Allow:
        "GET, POST, PATCH, PUT, DELETE, OPTIONS",
    },
  });
}
