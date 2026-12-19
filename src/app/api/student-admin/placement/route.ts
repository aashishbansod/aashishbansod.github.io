import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Schema, Types, type Model } from "mongoose";
import connectDB, { connectStudentDB } from "@/lib/db";
import { PlacementError, PLACEMENT_STATUSES, PLACEMENT_PLAN_CODES, PLACEMENT_PLAN_CONFIG, PLACEMENT_WORK_MODES, PLACEMENT_EMPLOYMENT_TYPES, type CreatePlacementInput, type UpdatePlacementInput, type PlacementAction, type PlacementStatus } from "@/models/Placement";
import { PLACEMENT_APPLICATION_STATUSES, type PlacementApplicationStatus, type ReviewPlacementApplicationInput } from "@/models/PlacementApplication";
import { createPlacement, updatePlacement, transitionPlacement, listAdminPlacements, listPlacementApplications, reviewApplication } from "@/services/placement.service";
import Internship from "@/models/Internship";
import {
  requireStudentAdminPermissions,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
  type AuthenticatedStudentAdmin,
} from "@/lib/student-admin-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const COLLECTION_NAME = "placement_interview_questions";
const MODEL_NAME = "PlacementInterviewQuestion";
const MAX_BODY_BYTES = 256 * 1024;
const MAX_PAGE = 10000;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 12;
const QUERY_TIMEOUT_MS = 15000;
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
const PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;
const CATEGORIES = [
  "PERSONAL",
  "HR",
  "TECHNICAL",
  "BEHAVIORAL",
  "SITUATIONAL",
  "PROJECT_BASED",
  "MANAGERIAL",
] as const;
const DIFFICULTIES = [
  "BEGINNER",
  "INTERMEDIATE",
  "ADVANCED",
] as const;
const STATUSES = [
  "draft",
  "published",
  "archived",
] as const;
const AUDIT_ACTIONS = [
  "created",
  "updated",
  "published",
  "archived",
] as const;
const ALLOWED_QUERY_FIELDS = new Set([
  "view",
  "page",
  "limit",
  "search",
  "domain",
  "category",
  "difficulty",
  "status",
  "planCode",
]);
const QUESTION_FIELDS = new Set([
  "question",
  "answer",
  "answeringTips",
  "exampleAnswer",
  "commonMistakes",
  "domain",
  "topic",
  "category",
  "difficulty",
  "eligiblePlanCodes",
]);
const READ_PERMISSIONS = [
  "internships",
  "manageInternshipTasks",
  "students",
  "manageInternshipPlacement",
] as const;
const PUBLICATION_PERMISSIONS = [
  "internships",
  "manageInternshipTasks",
  "students",
  "manageInternshipPlacement",
  "settings",
] as const;
type PlanCode = (typeof PLAN_CODES)[number];
type Category = (typeof CATEGORIES)[number];
type Difficulty = (typeof DIFFICULTIES)[number];
type QuestionStatus = (typeof STATUSES)[number];
type AuditAction = (typeof AUDIT_ACTIONS)[number];
type JsonRecord = Record<string, unknown>;
interface QuestionInput {
  question: string;
  answer: string;
  answeringTips: string;
  exampleAnswer: string;
  commonMistakes: string;
  domain: string;
  topic: string;
  category: Category;
  difficulty: Difficulty;
  eligiblePlanCodes: PlanCode[];
}
interface QuestionAudit {
  action: AuditAction;
  actorId: string;
  actorRole: string;
  requestId: string;
  occurredAt: Date;
  previousStatus: QuestionStatus | "";
  nextStatus: QuestionStatus;
}
interface PlacementQuestion extends QuestionInput {
  domainKey: string;
  topicKey: string;
  questionFingerprint: string;
  status: QuestionStatus;
  revision: number;
  createdBy: string;
  createdByRole: string;
  updatedBy: string;
  publishedBy: string;
  publishedAt: Date | null;
  archivedBy: string;
  archivedAt: Date | null;
  auditHistory: QuestionAudit[];
  createdAt: Date;
  updatedAt: Date;
}
interface CatalogDomain {
  name: string;
  key: string;
  plans: PlanCode[];
}
interface Pagination {
  page: number;
  limit: number;
  skip: number;
}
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
function fail(
  message: string,
  status = 400,
  code = "INVALID_REQUEST",
): never {
  throw new RouteError(message, status, code);
}
const AuditSchema = new Schema<QuestionAudit>(
  {
    action: {
      type: String,
      enum: AUDIT_ACTIONS,
      required: true,
    },
    actorId: {
      type: String,
      required: true,
      maxlength: 150,
    },
    actorRole: {
      type: String,
      required: true,
      maxlength: 100,
    },
    requestId: {
      type: String,
      required: true,
      maxlength: 100,
    },
    occurredAt: {
      type: Date,
      required: true,
    },
    previousStatus: {
      type: String,
      enum: ["", ...STATUSES],
      default: "",
    },
    nextStatus: {
      type: String,
      enum: STATUSES,
      required: true,
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
  },
);
const PlacementQuestionSchema =
  new Schema<PlacementQuestion>(
    {
      question: {
        type: String,
        required: true,
        trim: true,
        minlength: 10,
        maxlength: 1000,
      },
      answer: {
        type: String,
        required: true,
        trim: true,
        minlength: 20,
        maxlength: 12000,
      },
      answeringTips: {
        type: String,
        trim: true,
        maxlength: 5000,
        default: "",
      },
      exampleAnswer: {
        type: String,
        trim: true,
        maxlength: 8000,
        default: "",
      },
      commonMistakes: {
        type: String,
        trim: true,
        maxlength: 5000,
        default: "",
      },
      domain: {
        type: String,
        required: true,
        trim: true,
        maxlength: 150,
      },
      domainKey: {
        type: String,
        required: true,
        maxlength: 300,
      },
      topic: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 150,
      },
      topicKey: {
        type: String,
        required: true,
        maxlength: 300,
      },
      category: {
        type: String,
        enum: CATEGORIES,
        required: true,
      },
      difficulty: {
        type: String,
        enum: DIFFICULTIES,
        required: true,
      },
      eligiblePlanCodes: {
        type: [
          {
            type: String,
            enum: PLAN_CODES,
          },
        ],
        required: true,
        validate: {
          validator(value: string[]) {
            return (
              Array.isArray(value) &&
              value.length >= 1 &&
              value.length <= 3 &&
              new Set(value).size === value.length
            );
          },
          message: "Invalid eligible internship plans.",
        },
      },
      questionFingerprint: {
        type: String,
        required: true,
        maxlength: 64,
        match: /^[a-f0-9]{64}$/,
      },
      status: {
        type: String,
        enum: STATUSES,
        required: true,
        default: "draft",
      },
      revision: {
        type: Number,
        required: true,
        default: 1,
        min: 1,
        validate: {
          validator: Number.isSafeInteger,
          message: "Invalid record revision.",
        },
      },
      createdBy: {
        type: String,
        required: true,
        immutable: true,
        maxlength: 150,
      },
      createdByRole: {
        type: String,
        required: true,
        immutable: true,
        maxlength: 100,
      },
      updatedBy: {
        type: String,
        required: true,
        maxlength: 150,
      },
      publishedBy: {
        type: String,
        default: "",
        maxlength: 150,
      },
      publishedAt: {
        type: Date,
        default: null,
      },
      archivedBy: {
        type: String,
        default: "",
        maxlength: 150,
      },
      archivedAt: {
        type: Date,
        default: null,
      },
      auditHistory: {
        type: [AuditSchema],
        default: [],
        select: false,
        validate: {
          validator(value: QuestionAudit[]) {
            return value.length <= 100;
          },
          message: "Audit history limit exceeded.",
        },
      },
    },
    {
      timestamps: true,
      collection: COLLECTION_NAME,
      strict: "throw",
      minimize: true,
      optimisticConcurrency: true,
      autoIndex: false,
      versionKey: "__v",
    },
  );
PlacementQuestionSchema.index(
  {
    domainKey: 1,
    questionFingerprint: 1,
  },
  {
    unique: true,
    name: "placement_unique_domain_question",
  },
);
PlacementQuestionSchema.index(
  {
    domainKey: 1,
    status: 1,
    eligiblePlanCodes: 1,
    createdAt: -1,
    _id: -1,
  },
  {
    name: "placement_student_eligibility",
  },
);
PlacementQuestionSchema.index(
  {
    status: 1,
    createdAt: -1,
    _id: -1,
  },
  {
    name: "placement_status_created",
  },
);
PlacementQuestionSchema.index(
  {
    category: 1,
    difficulty: 1,
    status: 1,
  },
  {
    name: "placement_category_difficulty",
  },
);
PlacementQuestionSchema.index(
  {
    domainKey: 1,
    topicKey: 1,
    status: 1,
  },
  {
    name: "placement_domain_topic",
  },
);
PlacementQuestionSchema.pre(
  "validate",
  function validateLifecycle() {
    if (
      this.status === "published" &&
      (!this.publishedAt || !this.publishedBy)
    ) {
      this.invalidate(
        "status",
        "Published questions require publication evidence.",
      );
    }
    if (
      this.status === "draft" &&
      (this.publishedAt || this.publishedBy)
    ) {
      this.invalidate(
        "status",
        "Draft questions cannot contain publication evidence.",
      );
    }
    if (
      this.status === "archived" &&
      (!this.archivedAt || !this.archivedBy)
    ) {
      this.invalidate(
        "status",
        "Archived questions require archive evidence.",
      );
    }
    if (
      this.status !== "archived" &&
      (this.archivedAt || this.archivedBy)
    ) {
      this.invalidate(
        "status",
        "Active questions cannot contain archive evidence.",
      );
    }
    if (
      this.publishedAt &&
      this.publishedAt.getTime() > Date.now()
    ) {
      this.invalidate(
        "publishedAt",
        "Publication date cannot be in the future.",
      );
    }
    if (
      this.archivedAt &&
      this.archivedAt.getTime() > Date.now()
    ) {
      this.invalidate(
        "archivedAt",
        "Archive date cannot be in the future.",
      );
    }
  },
);
async function getQuestionModel(): Promise<
  Model<PlacementQuestion>
> {
  const connection = await connectStudentDB();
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
  const existing = connection.models[MODEL_NAME] as
    | Model<PlacementQuestion>
    | undefined;
  if (existing) {
    return existing;
  }
  return connection.model<PlacementQuestion>(
    MODEL_NAME,
    PlacementQuestionSchema,
    COLLECTION_NAME,
  );
}
async function ensureIndexes(
  model: Model<PlacementQuestion>,
): Promise<void> {
  const indexes = await model.collection.indexes();
  if (!indexes.some(index => index.unique === true && index.key.domainKey === 1 && index.key.questionFingerprint === 1 && Object.keys(index.key).length === 2 && !index.sparse && !index.partialFilterExpression)) fail("Required unique question index is unavailable.", 503, "INDEX_INITIALIZATION_FAILED");
}
function responseHeaders(
  requestId: string,
): Record<string, string> {
  return {
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    Vary: "Cookie, Origin",
    "X-Request-Id": requestId,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=()",
  };
}
function json(
  payload: JsonRecord,
  requestId: string,
  status = 200,
) {
  return NextResponse.json(
    {
      ...payload,
      requestId,
    },
    {
      status,
      headers: responseHeaders(requestId),
    },
  );
}
function asRecord(value: unknown): JsonRecord {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return {};
  }
  return value as JsonRecord;
}
function requireRecord(
  value: unknown,
  label: string,
): JsonRecord {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    fail(
      `${label} must be a JSON object.`,
      400,
      "INVALID_OBJECT",
    );
  }
  return value as JsonRecord;
}
function assertAllowedFields(
  value: JsonRecord,
  allowed: ReadonlySet<string>,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      fail(
        "The request contains unsupported fields.",
        400,
        "UNSUPPORTED_FIELD",
      );
    }
  }
}
function text(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}
function normalizedKey(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}
function fingerprint(value: string): string {
  return createHash("sha256")
    .update(normalizedKey(value), "utf8")
    .digest("hex");
}
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function readText(
  value: unknown,
  label: string,
  minLength: number,
  maxLength: number,
  optional = false,
): string {
  if (
    optional &&
    (value === undefined || value === null)
  ) {
    return "";
  }
  if (typeof value !== "string") {
    fail(
      `${label} must be a string.`,
      400,
      "INVALID_TEXT",
    );
  }
  const result = value
    .replace(/\r\n?/g, "\n")
    .trim();
  if (
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(
      result,
    )
  ) {
    fail(
      `${label} contains unsupported control characters.`,
      400,
      "INVALID_TEXT",
    );
  }
  if (
    result.length < minLength ||
    result.length > maxLength
  ) {
    fail(
      `${label} must contain between ${minLength} and ${maxLength} characters.`,
      400,
      "INVALID_TEXT_LENGTH",
    );
  }
  return result;
}
function isPlanCode(
  value: unknown,
): value is PlanCode {
  return PLAN_CODES.some(
    (code) => code === value,
  );
}
function isCategory(
  value: unknown,
): value is Category {
  return CATEGORIES.some(
    (category) => category === value,
  );
}
function isDifficulty(
  value: unknown,
): value is Difficulty {
  return DIFFICULTIES.some(
    (difficulty) => difficulty === value,
  );
}
function isStatus(
  value: unknown,
): value is QuestionStatus {
  return STATUSES.some(
    (status) => status === value,
  );
}
function readPlanCodes(
  value: unknown,
): PlanCode[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > PLAN_CODES.length ||
    !value.every(isPlanCode)
  ) {
    fail(
      "Select at least one valid internship plan.",
      400,
      "INVALID_PLAN_CODES",
    );
  }
  const unique = [...new Set(value)];
  if (unique.length !== value.length) {
    fail(
      "Duplicate internship plans are not allowed.",
      400,
      "DUPLICATE_PLAN_CODES",
    );
  }
  return PLAN_CODES.filter(
    (code) => unique.includes(code),
  );
}
function readObjectId(
  value: unknown,
): Types.ObjectId {
  const id = text(value);
  if (!/^[a-fA-F0-9]{24}$/.test(id)) {
    fail(
      "A valid question ID is required.",
      400,
      "INVALID_QUESTION_ID",
    );
  }
  return new Types.ObjectId(id);
}
function readExpectedUpdatedAt(
  value: unknown,
): Date {
  if (
    typeof value !== "string" ||
    value.length > 40
  ) {
    fail(
      "A valid record version is required. Refresh the question directory.",
      400,
      "INVALID_RECORD_VERSION",
    );
  }
  const date = new Date(value);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString() !== value
  ) {
    fail(
      "The supplied record version is invalid.",
      400,
      "INVALID_RECORD_VERSION",
    );
  }
  return date;
}
function isoDate(value: unknown): string {
  if (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  ) {
    return value.toISOString();
  }
  if (typeof value === "string") {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) {
      return date.toISOString();
    }
  }
  return "";
}
function assertTrustedOrigin(
  request: NextRequest,
): void {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get(
    "sec-fetch-site",
  );
  if ((fetchSite && fetchSite !== "same-origin") || !origin) {
    fail(
      "Cross-origin requests are not allowed.",
      403,
      "INVALID_ORIGIN",
    );
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    fail(
      "Invalid request origin.",
      403,
      "INVALID_ORIGIN",
    );
  }
  const allowedOrigins = new Set<string>(["https://cncareers.me", "https://www.cncareers.me"]);
  const configuredOrigins = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.INVITATION_PUBLIC_ORIGIN,
  ];
  for (const value of configuredOrigins) {
    if (!value) {
      continue;
    }
    try {
      const url = new URL(value);
      if (
        url.protocol === "https:" &&
        !url.username &&
        !url.password
      ) {
        allowedOrigins.add(url.origin);
      }
    } catch {
      continue;
    }
  }
  if (process.env.NODE_ENV !== "production") {
    const requestUrl = new URL(request.url);
    if (
      [
        "localhost",
        "127.0.0.1",
        "[::1]",
      ].includes(requestUrl.hostname)
    ) {
      allowedOrigins.add(requestUrl.origin);
    }
  }
  if (
    origin !== parsedOrigin.origin ||
    !allowedOrigins.has(parsedOrigin.origin)
  ) {
    fail(
      "The request origin is not authorized.",
      403,
      "INVALID_ORIGIN",
    );
  }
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
  const encoding = request.headers.get(
    "content-encoding",
  );
  if (
    encoding &&
    encoding.toLowerCase() !== "identity"
  ) {
    fail(
      "Compressed request bodies are not supported.",
      415,
      "UNSUPPORTED_ENCODING",
    );
  }
  const contentLength = request.headers.get(
    "content-length",
  );
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      fail(
        "Invalid content length.",
        400,
        "INVALID_CONTENT_LENGTH",
      );
    }
    if (
      Number(contentLength) > MAX_BODY_BYTES
    ) {
      fail(
        "Request body is too large.",
        413,
        "REQUEST_TOO_LARGE",
      );
    }
  }
  if (!request.body) {
    fail(
      "Request body is required.",
      400,
      "EMPTY_BODY",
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
        await reader.cancel().catch(
          () => undefined,
        );
        fail(
          "Request body is too large.",
          413,
          "REQUEST_TOO_LARGE",
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (contentLength !== null && Number(contentLength) !== total) fail("Invalid content length.", 400, "INVALID_CONTENT_LENGTH");
  if (total === 0) {
    fail(
      "Request body is empty.",
      400,
      "EMPTY_BODY",
    );
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let parsed: unknown;
  try {
    const decoded = new TextDecoder(
      "utf-8",
      { fatal: true },
    ).decode(bytes);
    parsed = JSON.parse(decoded);
  } catch {
    fail(
      "Request body contains invalid JSON.",
      400,
      "INVALID_JSON",
    );
  }
  return requireRecord(
    parsed,
    "Request body",
  );
}
function validateQuery(url: URL): void {
  const seen = new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (!ALLOWED_QUERY_FIELDS.has(key)) {
      fail(
        "Unsupported query parameter.",
        400,
        "UNSUPPORTED_QUERY_PARAMETER",
      );
    }
    if (seen.has(key)) {
      fail(
        "Duplicate query parameters are not allowed.",
        400,
        "DUPLICATE_QUERY_PARAMETER",
      );
    }
    seen.add(key);
  }
}
function queryText(
  url: URL,
  key: string,
  maximum: number,
): string {
  const value = url.searchParams.get(key);
  if (value === null) {
    return "";
  }
  return readText(
    value,
    key,
    0,
    maximum,
  );
}
function queryInteger(
  url: URL,
  key: string,
  fallback: number,
  maximum: number,
): number {
  const value = url.searchParams.get(key);
  if (value === null) {
    return fallback;
  }
  if (!/^[1-9]\d*$/.test(value)) {
    fail(
      `Invalid ${key} parameter.`,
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
      `${key} must be between 1 and ${maximum}.`,
      400,
      "INVALID_PAGINATION",
    );
  }
  return number;
}
function parsePagination(
  url: URL,
): Pagination {
  const page = queryInteger(
    url,
    "page",
    1,
    MAX_PAGE,
  );
  const limit = queryInteger(
    url,
    "limit",
    DEFAULT_LIMIT,
    MAX_LIMIT,
  );
  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}
async function authenticate(
  request: NextRequest,
  publication = false,
): Promise<AuthenticatedStudentAdmin> {
  const actor = await requireStudentAdminPermissions(
    request,
    publication
      ? PUBLICATION_PERMISSIONS
      : READ_PERMISSIONS,
  );
  if (actor.mainAdminApproved !== true) fail("Main Admin approval required.", 403, "PERMISSION_DENIED");
  return actor;
}
function sameSession(first: AuthenticatedStudentAdmin, second: AuthenticatedStudentAdmin): boolean {
  return first.id === second.id && first.sessionId === second.sessionId && first.sessionVersion === second.sessionVersion && first.permissionsVersion === second.permissionsVersion && second.mainAdminApproved === true;
}
function permissionsOf(
  actor: AuthenticatedStudentAdmin,
) {
  return {
    internships:
      actor.effectivePermissions.internships ===
      true,
    students: actor.effectivePermissions.students === true,
    manageInternshipPlacement: actor.effectivePermissions.manageInternshipPlacement === true,
    manageInternshipTasks:
      actor.effectivePermissions
        .manageInternshipTasks === true,
    settings:
      actor.effectivePermissions.settings ===
      true,
    reports:
      actor.effectivePermissions.reports ===
      true,
    viewAuditHistory:
      actor.effectivePermissions
        .viewAuditHistory === true,
  };
}
function capabilitiesOf(
  actor: AuthenticatedStudentAdmin,
) {
  const permissions = permissionsOf(actor);
  const authorized =
    permissions.internships &&
    permissions.manageInternshipTasks && permissions.students && permissions.manageInternshipPlacement;
  return {
    createQuestion: authorized,
    updateQuestion: authorized,
    publishQuestion:
      authorized && permissions.settings,
    archiveQuestion:
      authorized && permissions.settings,
    studentDashboard: false,
    domainWiseQuestions: true,
    planWiseQuestions: true,
    personalInterview: true,
    technicalInterview: true,
    behavioralInterview: true,
    situationalInterview: true,
    modelAnswers: true,
    answeringTips: true,
    exampleAnswers: true,
    commonMistakes: true,
    optimisticConcurrency: true,
    softArchive: true,
    auditHistory: true,
  };
}
function actorIdentifier(
  actor: AuthenticatedStudentAdmin,
): string {
  const id = text(actor.id);
  if (!id || id.length > 150) {
    fail(
      "The administrator identity is invalid.",
      403,
      "INVALID_ADMINISTRATOR",
    );
  }
  return id;
}
function createAudit(
  actor: AuthenticatedStudentAdmin,
  requestId: string,
  action: AuditAction,
  previousStatus: QuestionStatus | "",
  nextStatus: QuestionStatus,
  occurredAt = new Date(),
): QuestionAudit {
  return {
    action,
    actorId: actorIdentifier(actor),
    actorRole: actor.adminRole,
    requestId,
    occurredAt,
    previousStatus,
    nextStatus,
  };
}
async function loadCatalog(): Promise<
  CatalogDomain[]
> {
  await connectDB();
  const records = await Internship.find({
    status: "active",
    planCode: {
      $in: [...PLAN_CODES],
    },
  })
    .select(
      [
        "domain",
        "status",
        "planCode",
        "durationDays",
        "durationMonths",
        "price",
        "priceInPaise",
        "currency",
      ].join(" "),
    )
    .limit(10001)
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .lean()
    .exec();
  if (records.length > 10000) {
    fail(
      "The active internship catalog exceeds the supported directory size.",
      503,
      "CATALOG_LIMIT_EXCEEDED",
    );
  }
  const domains = new Map<
    string,
    CatalogDomain
  >();
  for (const record of records) {
    const row = asRecord(record);
    if (!isPlanCode(row.planCode)) {
      continue;
    }
    const plan = PLAN_CONFIG[row.planCode];
    const domain = text(row.domain);
    if (
      !domain ||
      domain.length > 150 ||
      row.status !== "active" ||
      row.price !== plan.amount ||
      (row.priceInPaise != null && row.priceInPaise !== plan.amountInPaise) ||
      row.currency !== "INR" ||
      row.durationMonths !== plan.durationMonths
    ) {
      continue;
    }
    if (
      row.durationDays !== plan.durationDays
    ) {
      continue;
    }
    const key = normalizedKey(domain);
    if (!key || key.length > 300) {
      continue;
    }
    const existing = domains.get(key) ?? {
      name: domain,
      key,
      plans: [],
    };
    if (!existing.plans.includes(plan.code)) {
      existing.plans.push(plan.code);
    }
    domains.set(key, existing);
  }
  return [...domains.values()]
    .map((domain) => ({
      ...domain,
      plans: PLAN_CODES.filter(
        (code) => domain.plans.includes(code),
      ),
    }))
    .sort((first, second) =>
      first.name.localeCompare(second.name),
    );
}
function validateQuestion(
  value: unknown,
): QuestionInput {
  const input = requireRecord(
    value,
    "Question",
  );
  assertAllowedFields(
    input,
    QUESTION_FIELDS,
  );
  if (!isCategory(input.category)) {
    fail(
      "Select a valid interview category.",
      400,
      "INVALID_CATEGORY",
    );
  }
  if (!isDifficulty(input.difficulty)) {
    fail(
      "Select a valid difficulty level.",
      400,
      "INVALID_DIFFICULTY",
    );
  }
  const domain = readText(
    input.domain,
    "Internship domain",
    1,
    150,
  );
  const topic = readText(
    input.topic,
    "Interview topic",
    2,
    150,
  );
  if (
    normalizedKey(domain).length > 300 ||
    normalizedKey(topic).length > 300
  ) {
    fail(
      "Domain or topic normalization exceeds the supported length.",
      400,
      "INVALID_NORMALIZED_LENGTH",
    );
  }
  return {
    question: readText(
      input.question,
      "Interview question",
      10,
      1000,
    ),
    answer: readText(
      input.answer,
      "Model answer",
      20,
      12000,
    ),
    answeringTips: readText(
      input.answeringTips,
      "Answering tips",
      0,
      5000,
      true,
    ),
    exampleAnswer: readText(
      input.exampleAnswer,
      "Example answer",
      0,
      8000,
      true,
    ),
    commonMistakes: readText(
      input.commonMistakes,
      "Common mistakes",
      0,
      5000,
      true,
    ),
    domain,
    topic,
    category: input.category,
    difficulty: input.difficulty,
    eligiblePlanCodes: readPlanCodes(
      input.eligiblePlanCodes,
    ),
  };
}
async function validateCatalogEligibility(
  input: QuestionInput,
): Promise<QuestionInput> {
  const catalog = await loadCatalog();
  const domain = catalog.find(
    (item) =>
      item.key === normalizedKey(input.domain),
  );
  if (!domain) {
    fail(
      "The selected internship domain is not active.",
      422,
      "INACTIVE_INTERNSHIP_DOMAIN",
    );
  }
  if (
    input.eligiblePlanCodes.some(
      (code) => !domain.plans.includes(code),
    )
  ) {
    fail(
      "One or more selected plans are unavailable for this internship domain.",
      422,
      "INELIGIBLE_INTERNSHIP_PLAN",
    );
  }
  return {
    ...input,
    domain: domain.name,
    eligiblePlanCodes: PLAN_CODES.filter(
      (code) =>
        input.eligiblePlanCodes.includes(code),
    ),
  };
}
function serializeQuestion(
  value: unknown,
) {
  const row = asRecord(value);
  const plans = Array.isArray(
    row.eligiblePlanCodes,
  )
    ? row.eligiblePlanCodes.filter(isPlanCode)
    : [];
  return {
    id: String(row._id ?? ""),
    question: text(row.question),
    answer: text(row.answer),
    answeringTips: text(row.answeringTips),
    exampleAnswer: text(row.exampleAnswer),
    commonMistakes: text(row.commonMistakes),
    domain: text(row.domain),
    topic: text(row.topic),
    category: row.category,
    difficulty: row.difficulty,
    eligiblePlanCodes: plans,
    status: row.status,
    revision: row.revision,
    createdAt: isoDate(row.createdAt),
    updatedAt: isoDate(row.updatedAt),
    publishedAt:
      isoDate(row.publishedAt) || null,
    archivedAt:
      isoDate(row.archivedAt) || null,
    eligiblePlans: plans.map((code) => ({
      ...PLAN_CONFIG[code],
    })),
  };
}
function responseMetadata(
  actor: AuthenticatedStudentAdmin,
) {
  return {
    permissions: permissionsOf(actor),
    capabilities: capabilitiesOf(actor),
    viewer: {
      id: actorIdentifier(actor),
      role: actor.role,
      adminRole: actor.adminRole,
      effectivePermissions:
        permissionsOf(actor),
    },
    plans: PLAN_CODES.map((code) => ({
      ...PLAN_CONFIG[code],
    })),
    categories: [...CATEGORIES],
    difficulties: [...DIFFICULTIES],
    statuses: [...STATUSES],
    generatedAt: new Date().toISOString(),
  };
}
function handleError(
  error: unknown,
  operation: string,
  requestId: string,
) {
  if (error instanceof PlacementError) {
    return json({ success: false, code: error.code, message: error.statusCode >= 500 ? "Placement service temporarily unavailable." : error.message }, requestId, error.statusCode);
  }
  if (isStudentAdminAuthError(error)) {
    return createStudentAdminAuthErrorResponse(
      error,
      requestId,
    );
  }
  if (error instanceof RouteError) {
    return json(
      {
        success: false,
        message: error.message,
        code: error.code,
      },
      requestId,
      error.status,
    );
  }
  const row = asRecord(error);
  if (row.code === 11000) {
    return json(
      {
        success: false,
        message:
          "This interview question already exists for the selected domain.",
        code: "DUPLICATE_QUESTION",
      },
      requestId,
      409,
    );
  }
  if (
    row.name === "VersionError" ||
    row.name === "DocumentNotFoundError"
  ) {
    return json(
      {
        success: false,
        message:
          "The question has changed. Refresh before retrying.",
        code: "RECORD_VERSION_CONFLICT",
      },
      requestId,
      409,
    );
  }
  if (
    row.name === "ValidationError" ||
    row.name === "CastError" ||
    row.name === "StrictModeError"
  ) {
    return json(
      {
        success: false,
        message:
          "The question failed database validation.",
        code: "DATABASE_VALIDATION_FAILED",
      },
      requestId,
      422,
    );
  }
  if (
    row.name === "MongoServerSelectionError" ||
    row.name === "MongoNetworkError" ||
    row.name === "MongoNetworkTimeoutError" ||
    row.name === "MongooseServerSelectionError" ||
    row.code === 50
  ) {
    return json(
      {
        success: false,
        message:
          "The placement database is temporarily unavailable.",
        code: "DATABASE_UNAVAILABLE",
      },
      requestId,
      503,
    );
  }
  console.error(
    "[STUDENT_ADMIN_PLACEMENT]",
    {
      operation,
      requestId,
      name:
        error instanceof Error
          ? error.name
          : "UnknownError",
      code:
        typeof row.code === "number" ||
        typeof row.code === "string"
          ? String(row.code)
          : undefined,
    },
  );
  return json(
    {
      success: false,
      message:
        "Unable to process the placement request.",
      code: "PLACEMENT_REQUEST_FAILED",
    },
    requestId,
    500,
  );
}
function buildFilters(url: URL) {
  const search = queryText(
    url,
    "search",
    120,
  );
  const domain = queryText(
    url,
    "domain",
    150,
  );
  const category = queryText(
    url,
    "category",
    30,
  );
  const difficulty = queryText(
    url,
    "difficulty",
    30,
  );
  const status = queryText(
    url,
    "status",
    20,
  );
  const planCode = queryText(
    url,
    "planCode",
    30,
  );
  const filter: JsonRecord = {};
  if (domain) {
    filter.domainKey = normalizedKey(domain);
  }
  if (category) {
    if (!isCategory(category)) {
      fail(
        "Invalid interview category filter.",
        400,
        "INVALID_CATEGORY",
      );
    }
    filter.category = category;
  }
  if (difficulty) {
    if (!isDifficulty(difficulty)) {
      fail(
        "Invalid difficulty filter.",
        400,
        "INVALID_DIFFICULTY",
      );
    }
    filter.difficulty = difficulty;
  }
  if (status) {
    if (!isStatus(status)) {
      fail(
        "Invalid question status filter.",
        400,
        "INVALID_STATUS",
      );
    }
    filter.status = status;
  }
  if (planCode) {
    if (!isPlanCode(planCode)) {
      fail(
        "Invalid internship plan filter.",
        400,
        "INVALID_PLAN_CODE",
      );
    }
    filter.eligiblePlanCodes = planCode;
  }
  if (search) {
    const regex = new RegExp(
      escapeRegex(search),
      "i",
    );
    filter.$or = [
      { question: regex },
      { topic: regex },
      { domain: regex },
    ];
  }
  return {
    filter,
    selected: {
      search,
      domain,
      category,
      difficulty,
      status,
      planCode,
    },
  };
}
async function loadStatistics(
  Question: Model<PlacementQuestion>,
) {
  const rows = await Question.aggregate<{
    _id: QuestionStatus;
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
      maxTimeMS: QUERY_TIMEOUT_MS,
    })
    .exec();
  const statistics = {
    total: 0,
    published: 0,
    draft: 0,
    archived: 0,
  };
  for (const row of rows) {
    if (
      isStatus(row._id) &&
      Number.isSafeInteger(row.count) &&
      row.count >= 0
    ) {
      statistics[row._id] = row.count;
      statistics.total += row.count;
    }
  }
  return statistics;
}
async function loadPlanStatistics(
  Question: Model<PlacementQuestion>,
) {
  const rows = await Question.aggregate<{
    _id: {
      planCode: PlanCode;
      status: QuestionStatus;
    };
    count: number;
  }>([
    {
      $unwind: "$eligiblePlanCodes",
    },
    {
      $group: {
        _id: {
          planCode: "$eligiblePlanCodes",
          status: "$status",
        },
        count: {
          $sum: 1,
        },
      },
    },
  ])
    .option({
      maxTimeMS: QUERY_TIMEOUT_MS,
    })
    .exec();
  return PLAN_CODES.map((code) => {
    const statistics = {
      total: 0,
      published: 0,
      draft: 0,
      archived: 0,
    };
    for (const row of rows) {
      if (
        row._id.planCode === code &&
        isStatus(row._id.status) &&
        Number.isSafeInteger(row.count) &&
        row.count >= 0
      ) {
        statistics[row._id.status] += row.count;
        statistics.total += row.count;
      }
    }
    return {
      ...PLAN_CONFIG[code],
      ...statistics,
    };
  });
}
async function loadCategoryStatistics(
  Question: Model<PlacementQuestion>,
) {
  const rows = await Question.aggregate<{
    _id: Category;
    count: number;
  }>([
    {
      $match: {
        status: {
          $in: ["draft", "published"],
        },
      },
    },
    {
      $group: {
        _id: "$category",
        count: {
          $sum: 1,
        },
      },
    },
  ])
    .option({
      maxTimeMS: QUERY_TIMEOUT_MS,
    })
    .exec();
  return CATEGORIES.map((category) => ({
    category,
    total:
      rows.find(
        (row) => row._id === category,
      )?.count ?? 0,
  }));
}
async function findCurrentQuestion(
  Question: Model<PlacementQuestion>,
  id: Types.ObjectId,
  expectedUpdatedAt: Date,
) {
  const current = await Question.findById(id)
    .select("+auditHistory")
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .exec();
  if (!current) {
    fail(
      "Interview question was not found.",
      404,
      "QUESTION_NOT_FOUND",
    );
  }
  if (
    current.updatedAt.getTime() !==
    expectedUpdatedAt.getTime()
  ) {
    fail(
      "This question has changed. Refresh the directory before retrying.",
      409,
      "RECORD_VERSION_CONFLICT",
    );
  }
  if (current.status === "archived") {
    fail(
      "Archived questions cannot be modified.",
      409,
      "QUESTION_ARCHIVED",
    );
  }
  return current;
}
function nextTimestamp(
  previous: Date,
): Date {
  return new Date(
    Math.max(
      Date.now(),
      previous.getTime() + 1,
    ),
  );
}
async function getQuestions(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    const actor = await authenticate(request);
    const url = new URL(request.url);
    validateQuery(url);
    const pagination =
      parsePagination(url);
    const { filter, selected } =
      buildFilters(url);
    const Question =
      await getQuestionModel();
    const [
      documents,
      total,
      statistics,
      planStatistics,
      categoryStatistics,
    ] = await Promise.all([
      Question.find(filter)
        .select(
          [
            "_id",
            "question",
            "answer",
            "answeringTips",
            "exampleAnswer",
            "commonMistakes",
            "domain",
            "topic",
            "category",
            "difficulty",
            "eligiblePlanCodes",
            "status",
            "revision",
            "createdAt",
            "updatedAt",
            "publishedAt",
            "archivedAt",
          ].join(" "),
        )
        .sort({
          createdAt: -1,
          _id: -1,
        })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .maxTimeMS(QUERY_TIMEOUT_MS)
        .lean()
        .exec(),
      Question.countDocuments(filter)
        .maxTimeMS(QUERY_TIMEOUT_MS)
        .exec(),
      loadStatistics(Question),
      loadPlanStatistics(Question),
      loadCategoryStatistics(Question),
    ]);
    const totalPages = Math.ceil(
      total / pagination.limit,
    );
    const currentActor = await authenticate(request);
    if (!sameSession(actor, currentActor)) fail("Administrator authorization changed.", 403, "SESSION_CHANGED");
    const questions = documents.map(
      serializeQuestion,
    );
    return json(
      {
        success: true,
        message:
          "Interview questions loaded successfully.",
        data: {
          questions,
          records: questions,
          total,
          pagination: {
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
          },
          statistics,
          stats: statistics,
          planStatistics,
          categoryStatistics,
          filters: selected,
          ...responseMetadata(currentActor),
        },
      },
      requestId,
    );
  } catch (error) {
    return handleError(
      error,
      "GET",
      requestId,
    );
  }
}
async function postQuestion(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    const actor = await authenticate(request);
    assertTrustedOrigin(request);
    const body = await readJson(request);
    assertAllowedFields(
      body,
      new Set([
        "action",
        "question",
      ]),
    );
    if (body.action !== "create-question") {
      fail(
        "Unsupported placement action.",
        400,
        "INVALID_ACTION",
      );
    }
    const validated = validateQuestion(
      body.question,
    );
    const input =
      await validateCatalogEligibility(
        validated,
      );
    const Question =
      await getQuestionModel();
    await ensureIndexes(Question);
    const domainKey = normalizedKey(
      input.domain,
    );
    const questionFingerprint =
      fingerprint(input.question);
    const existing = await Question.exists({
      domainKey,
      questionFingerprint,
    })
      .maxTimeMS(QUERY_TIMEOUT_MS)
      .exec();
    if (existing) {
      fail(
        "This interview question already exists for the selected domain.",
        409,
        "DUPLICATE_QUESTION",
      );
    }
    const currentActor =
      await authenticate(request);
    const actorId =
      actorIdentifier(currentActor);
    if (
      !sameSession(actor, currentActor)
    ) {
      fail(
        "The administrator session has changed.",
        403,
        "SESSION_CHANGED",
      );
    }
    const now = new Date();
    const created = await Question.create({
      ...input,
      domainKey,
      topicKey: normalizedKey(input.topic),
      questionFingerprint,
      status: "draft",
      revision: 1,
      createdBy: actorId,
      createdByRole: currentActor.adminRole,
      updatedBy: actorId,
      publishedBy: "",
      publishedAt: null,
      archivedBy: "",
      archivedAt: null,
      auditHistory: [
        createAudit(
          currentActor,
          requestId,
          "created",
          "",
          "draft",
          now,
        ),
      ],
    });
    return json(
      {
        success: true,
        message:
          "Interview question created successfully as a draft.",
        data: {
          question: serializeQuestion(
            created.toObject(),
          ),
          ...responseMetadata(currentActor),
        },
      },
      requestId,
      201,
    );
  } catch (error) {
    return handleError(
      error,
      "POST",
      requestId,
    );
  }
}
async function updateQuestion(
  request: NextRequest,
  requestId: string,
  body: JsonRecord,
  actor: AuthenticatedStudentAdmin,
) {
  assertAllowedFields(
    body,
    new Set([
      "action",
      "questionId",
      "expectedUpdatedAt",
      "question",
    ]),
  );
  const id = readObjectId(
    body.questionId,
  );
  const expectedUpdatedAt =
    readExpectedUpdatedAt(
      body.expectedUpdatedAt,
    );
  const input =
    await validateCatalogEligibility(
      validateQuestion(body.question),
    );
  const Question =
    await getQuestionModel();
  await ensureIndexes(Question);
  const current =
    await findCurrentQuestion(
      Question,
      id,
      expectedUpdatedAt,
    );
  const currentActor =
    await authenticate(
      request,
      current.status === "published",
    );
  if (
    !sameSession(actor, currentActor)
  ) {
    fail(
      "The administrator session has changed.",
      403,
      "SESSION_CHANGED",
    );
  }
  const domainKey = normalizedKey(
    input.domain,
  );
  const questionFingerprint =
    fingerprint(input.question);
  const duplicate = await Question.exists({
    _id: {
      $ne: id,
    },
    domainKey,
    questionFingerprint,
  })
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .exec();
  if (duplicate) {
    fail(
      "Another interview question already uses this question in the selected domain.",
      409,
      "DUPLICATE_QUESTION",
    );
  }
  if (!sameSession(currentActor, await authenticate(request, current.status === "published"))) fail("Administrator authorization changed.", 403, "SESSION_CHANGED");
  const now = nextTimestamp(
    current.updatedAt,
  );
  const nextStatus: QuestionStatus =
    "draft";
  const audit = createAudit(
    currentActor,
    requestId,
    "updated",
    current.status,
    nextStatus,
    now,
  );
  const updated =
    await Question.findOneAndUpdate(
      {
        _id: id,
        updatedAt: expectedUpdatedAt,
        revision: current.revision,
        status: current.status,
      },
      {
        $set: {
          ...input,
          domainKey,
          topicKey: normalizedKey(
            input.topic,
          ),
          questionFingerprint,
          updatedBy:
            actorIdentifier(currentActor),
          status: nextStatus,
          publishedAt: null,
          publishedBy: "",
          updatedAt: now,
        },
        $inc: {
          revision: 1,
        },
        $push: {
          auditHistory: {
            $each: [audit],
            $slice: -100,
          },
        },
      },
      {
        new: true,
        runValidators: true,
        timestamps: false,
      },
    )
      .maxTimeMS(QUERY_TIMEOUT_MS)
      .lean()
      .exec();
  if (!updated) {
    fail(
      "The question changed during the update. Refresh before retrying.",
      409,
      "RECORD_VERSION_CONFLICT",
    );
  }
  return json(
    {
      success: true,
      message:
        current.status === "published"
          ? "Question updated and returned to draft for publication review."
          : "Interview question updated successfully.",
      data: {
        question: serializeQuestion(updated),
        ...responseMetadata(currentActor),
      },
    },
    requestId,
  );
}
async function publishQuestion(
  request: NextRequest,
  requestId: string,
  body: JsonRecord,
) {
  const actor = await authenticate(
    request,
    true,
  );
  assertAllowedFields(
    body,
    new Set([
      "action",
      "questionId",
      "expectedUpdatedAt",
    ]),
  );
  const id = readObjectId(
    body.questionId,
  );
  const expectedUpdatedAt =
    readExpectedUpdatedAt(
      body.expectedUpdatedAt,
    );
  const Question =
    await getQuestionModel();
  await ensureIndexes(Question);
  const current =
    await findCurrentQuestion(
      Question,
      id,
      expectedUpdatedAt,
    );
  if (current.status !== "draft") {
    fail(
      "Only draft interview questions can be published.",
      409,
      "INVALID_STATUS_TRANSITION",
    );
  }
  const input = validateQuestion({
    question: current.question,
    answer: current.answer,
    answeringTips: current.answeringTips,
    exampleAnswer: current.exampleAnswer,
    commonMistakes: current.commonMistakes,
    domain: current.domain,
    topic: current.topic,
    category: current.category,
    difficulty: current.difficulty,
    eligiblePlanCodes:
      current.eligiblePlanCodes,
  });
  const validated =
    await validateCatalogEligibility(input);
  const currentActor =
    await authenticate(request, true);
  if (
    !sameSession(actor, currentActor)
  ) {
    fail(
      "The administrator session has changed.",
      403,
      "SESSION_CHANGED",
    );
  }
  const now = nextTimestamp(
    current.updatedAt,
  );
  const audit = createAudit(
    currentActor,
    requestId,
    "published",
    "draft",
    "published",
    now,
  );
  const updated =
    await Question.findOneAndUpdate(
      {
        _id: id,
        status: "draft",
        updatedAt: expectedUpdatedAt,
        revision: current.revision,
      },
      {
        $set: {
          domain: validated.domain,
          domainKey: normalizedKey(
            validated.domain,
          ),
          eligiblePlanCodes:
            validated.eligiblePlanCodes,
          status: "published",
          publishedAt: now,
          publishedBy:
            actorIdentifier(currentActor),
          updatedBy:
            actorIdentifier(currentActor),
          updatedAt: now,
        },
        $inc: {
          revision: 1,
        },
        $push: {
          auditHistory: {
            $each: [audit],
            $slice: -100,
          },
        },
      },
      {
        new: true,
        runValidators: true,
        timestamps: false,
      },
    )
      .maxTimeMS(QUERY_TIMEOUT_MS)
      .lean()
      .exec();
  if (!updated) {
    fail(
      "The question changed during publication. Refresh before retrying.",
      409,
      "RECORD_VERSION_CONFLICT",
    );
  }
  return json(
    {
      success: true,
      message:
        "Interview question published successfully.",
      data: {
        question: serializeQuestion(updated),
        ...responseMetadata(currentActor),
      },
    },
    requestId,
  );
}
async function archiveQuestion(
  request: NextRequest,
  requestId: string,
  body: JsonRecord,
) {
  const actor = await authenticate(
    request,
    true,
  );
  assertAllowedFields(
    body,
    new Set([
      "action",
      "questionId",
      "expectedUpdatedAt",
    ]),
  );
  const id = readObjectId(
    body.questionId,
  );
  const expectedUpdatedAt =
    readExpectedUpdatedAt(
      body.expectedUpdatedAt,
    );
  const Question =
    await getQuestionModel();
  const current =
    await findCurrentQuestion(
      Question,
      id,
      expectedUpdatedAt,
    );
  const currentActor =
    await authenticate(request, true);
  if (
    !sameSession(actor, currentActor)
  ) {
    fail(
      "The administrator session has changed.",
      403,
      "SESSION_CHANGED",
    );
  }
  const now = nextTimestamp(
    current.updatedAt,
  );
  const audit = createAudit(
    currentActor,
    requestId,
    "archived",
    current.status,
    "archived",
    now,
  );
  const archived =
    await Question.findOneAndUpdate(
      {
        _id: id,
        status: current.status,
        updatedAt: expectedUpdatedAt,
        revision: current.revision,
      },
      {
        $set: {
          status: "archived",
          archivedAt: now,
          archivedBy:
            actorIdentifier(currentActor),
          updatedBy:
            actorIdentifier(currentActor),
          updatedAt: now,
        },
        $inc: {
          revision: 1,
        },
        $push: {
          auditHistory: {
            $each: [audit],
            $slice: -100,
          },
        },
      },
      {
        new: true,
        runValidators: true,
        timestamps: false,
      },
    )
      .maxTimeMS(QUERY_TIMEOUT_MS)
      .lean()
      .exec();
  if (!archived) {
    fail(
      "The question changed during archiving. Refresh before retrying.",
      409,
      "RECORD_VERSION_CONFLICT",
    );
  }
  return json(
    {
      success: true,
      message:
        "Interview question archived successfully.",
      data: {
        question: serializeQuestion(archived),
        ...responseMetadata(currentActor),
      },
    },
    requestId,
  );
}
async function patchQuestion(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    const actor = await authenticate(request);
    assertTrustedOrigin(request);
    const body = await readJson(request);
    switch (body.action) {
      case "update-question":
        return await updateQuestion(
          request,
          requestId,
          body,
          actor,
        );
      case "publish-question":
        return await publishQuestion(
          request,
          requestId,
          body,
        );
      case "archive-question":
        return await archiveQuestion(
          request,
          requestId,
          body,
        );
      default:
        fail(
          "Unsupported placement action.",
          400,
          "INVALID_ACTION",
        );
    }
  } catch (error) {
    return handleError(
      error,
      "PATCH",
      requestId,
    );
  }
}
export async function DELETE(
  request: NextRequest,
) {
  const requestId = randomUUID();
  try {
    if (placementView(request) !== "questions") fail("Use PATCH to archive a placement.", 405, "METHOD_NOT_ALLOWED");
    await authenticate(request, true);
    assertTrustedOrigin(request);
    const body = await readJson(request);
    assertAllowedFields(
      body,
      new Set([
        "questionId",
        "expectedUpdatedAt",
      ]),
    );
    return await archiveQuestion(
      request,
      requestId,
      {
        action: "archive-question",
        questionId: body.questionId,
        expectedUpdatedAt:
          body.expectedUpdatedAt,
      },
    );
  } catch (error) {
    return handleError(
      error,
      "DELETE",
      requestId,
    );
  }
}
export async function OPTIONS() {
  const requestId = randomUUID();
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...responseHeaders(requestId),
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
        "Use PATCH to update an interview question.",
      code: "METHOD_NOT_ALLOWED",
      requestId,
    },
    {
      status: 405,
      headers: {
        ...responseHeaders(requestId),
        Allow:
          "GET, POST, PATCH, DELETE, OPTIONS",
      },
    },
  );
}
function placementView(request: NextRequest): string {
  const url = new URL(request.url);
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && !(request.method === "GET" && site === "none")) fail("Invalid request origin.", 403, "INVALID_ORIGIN");
  if (request.method === "GET" && request.headers.has("origin")) assertTrustedOrigin(request);
  if (request.method !== "GET" && [...url.searchParams.keys()].some(key => key !== "view")) fail("Unsupported mutation query parameter.");
  const values = url.searchParams.getAll("view");
  if (values.length > 1) fail("Duplicate view parameter.");
  const view = values[0] ?? "questions";
  if (!["questions", "opportunities", "applications"].includes(view)) fail("Unsupported placement view.");
  return view;
}
function placementIdentifier(value: unknown, prefix: "CN-PLC" | "CN-PA"): string {
  const id = readText(value, "identifier", 1, 64);
  if (!new RegExp(`^${prefix}-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$`).test(id)) fail("Invalid placement identifier.");
  return id;
}
function version(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) fail("Invalid record version.");
  return value;
}
function dateInput(value: unknown): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail("Use an ISO UTC timestamp.");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) fail("Invalid timestamp.");
  return date;
}
function placementInput(value: unknown, partial: boolean): UpdatePlacementInput {
  const input = requireRecord(value, "Placement");
  const required = ["company", "title", "description", "location", "workMode", "employmentType", "domains", "eligibility", "openings", "opensAt", "closesAt"];
  assertAllowedFields(input, new Set([...required, "skills", "applicationUrl"]));
  if (!Object.keys(input).length || (!partial && required.some(key => !Object.prototype.hasOwnProperty.call(input, key)))) fail("Missing placement fields.");
  const result: JsonRecord = {};
  for (const [key, max] of Object.entries({ company: 180, title: 180, description: 12000, location: 250, applicationUrl: 2048 })) {
    if (Object.prototype.hasOwnProperty.call(input, key)) result[key] = readText(input[key], key, 1, max);
  }
  for (const [key, choices] of [["workMode", PLACEMENT_WORK_MODES], ["employmentType", PLACEMENT_EMPLOYMENT_TYPES]] as const) {
    if (Object.prototype.hasOwnProperty.call(input, key)) { if (!choices.some(choice => choice === input[key])) fail(`Invalid ${key}.`); result[key] = input[key]; }
  }
  for (const key of ["domains", "skills"] as const) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const items = input[key];
    if (!Array.isArray(items) || items.length > 50 || (key === "domains" && !items.length)) fail(`Invalid ${key}.`);
    result[key] = items.map(item => readText(item, key, 1, key === "domains" ? 160 : 100));
  }
  if (Object.hasOwn(input, "eligibility")) {
    const rules = input.eligibility;
    if (!Array.isArray(rules) || !rules.length || rules.length > 3) fail("Invalid eligibility rules.");
    result.eligibility = rules.map(value => {
      const rule = requireRecord(value, "Eligibility rule");
      assertAllowedFields(rule, new Set(["planCode", "minimumDay", "completionRequired"]));
      if (!isPlanCode(rule.planCode) || typeof rule.minimumDay !== "number" || !Number.isSafeInteger(rule.minimumDay) || rule.minimumDay < 1 || rule.minimumDay > PLAN_CONFIG[rule.planCode].durationDays || typeof rule.completionRequired !== "boolean") fail("Invalid plan eligibility.");
      return { planCode: rule.planCode, minimumDay: rule.minimumDay, completionRequired: rule.completionRequired };
    });
  }
  if (Object.hasOwn(input, "openings")) { const n = input.openings; if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > 100000) fail("Invalid openings."); result.openings = n; }
  for (const key of ["opensAt", "closesAt"]) if (Object.prototype.hasOwnProperty.call(input, key)) result[key] = dateInput(input[key]);
  return result as UpdatePlacementInput;
}
export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  try {
    const view = placementView(request);
    if (view === "questions") return await getQuestions(request);
    const url = new URL(request.url);
    const allowed = new Set(["view", "page", "limit", "status", ...(view === "opportunities" ? ["domain", "planCode"] : ["placementId"])]);
    const seen = new Set<string>();
    for (const key of url.searchParams.keys()) { if (!allowed.has(key) || seen.has(key)) fail("Invalid query parameter."); seen.add(key); }
    const { page, limit } = parsePagination(url);
    const status = queryText(url, "status", 30);
    const selected = status && status !== "all" ? status : undefined;
    if (selected && !(view === "opportunities" ? PLACEMENT_STATUSES : PLACEMENT_APPLICATION_STATUSES).some(value => value === selected)) fail("Invalid status filter.");
    const planCode = queryText(url, "planCode", 30);
    if (planCode && !isPlanCode(planCode)) fail("Invalid plan filter.");
    const placementId = queryText(url, "placementId", 64);
    if (placementId) placementIdentifier(placementId, "CN-PLC");
    const data = view === "opportunities"
      ? await listAdminPlacements(request, { page, limit, status: selected as PlacementStatus | undefined, domain: queryText(url, "domain", 160) || undefined, planCode: queryText(url, "planCode", 30) || undefined })
      : await listPlacementApplications(request, { page, limit, status: selected as PlacementApplicationStatus | undefined, placementId: queryText(url, "placementId", 64) || undefined });
    return json({ success: true, data: { ...data, pagination: { page, limit, total: data.total, totalPages: data.totalPages }, plans: PLACEMENT_PLAN_CODES.map(code => PLACEMENT_PLAN_CONFIG[code]), statuses: view === "opportunities" ? PLACEMENT_STATUSES : PLACEMENT_APPLICATION_STATUSES, capabilities: { finalSelection: false, publicationRequiresMainAdmin: true } } }, requestId);
  } catch (error) { return handleError(error, "GET", requestId); }
}
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    const view = placementView(request);
    if (view === "questions") return await postQuestion(request);
    assertTrustedOrigin(request);
    const body = await readJson(request);
    assertAllowedFields(body, new Set(["action", "placement"]));
    if (view !== "opportunities" || body.action !== "create-placement") fail("Unsupported action.");
    const placement = await createPlacement(request, placementInput(body.placement, false) as CreatePlacementInput);
    return json({ success: true, data: { placement } }, requestId, 201);
  } catch (error) { return handleError(error, "POST", requestId); }
}
export async function PATCH(request: NextRequest) {
  const requestId = randomUUID();
  try {
    const view = placementView(request);
    if (view === "questions") return await patchQuestion(request);
    assertTrustedOrigin(request);
    const body = await readJson(request);
    if (view === "applications") {
      assertAllowedFields(body, new Set(["action", "applicationId", "expectedVersion", "status", "feedback", "interviewAt", "interviewMode", "interviewDetails"]));
      if (body.action !== "review-application" || !["shortlisted", "interview", "rejected", "selected"].some(status => status === body.status)) fail("Invalid review action.");
      if (body.status === "selected") fail("Final selection is disabled pending atomic vacancy management.", 409, "FINAL_SELECTION_DISABLED");
      const input: ReviewPlacementApplicationInput = { applicationId: placementIdentifier(body.applicationId, "CN-PA"), expectedVersion: version(body.expectedVersion), status: body.status as ReviewPlacementApplicationInput["status"] };
      if (body.feedback !== undefined) input.feedback = readText(body.feedback, "feedback", 5, 2000);
      if (body.interviewAt !== undefined) input.interviewAt = dateInput(body.interviewAt);
      if (body.interviewMode !== undefined) { if (body.interviewMode !== "online" && body.interviewMode !== "onsite") fail("Invalid interview mode."); input.interviewMode = body.interviewMode; }
      if (body.interviewDetails !== undefined) input.interviewDetails = readText(body.interviewDetails, "interviewDetails", 5, 2000);
      return json({ success: true, data: { application: await reviewApplication(request, input) } }, requestId);
    }
    const id = placementIdentifier(body.placementId, "CN-PLC");
    const expected = version(body.expectedVersion);
    if (body.action === "update-placement") {
      assertAllowedFields(body, new Set(["action", "placementId", "expectedVersion", "placement"]));
      return json({ success: true, data: { placement: await updatePlacement(request, id, expected, placementInput(body.placement, true)) } }, requestId);
    }
    assertAllowedFields(body, new Set(["action", "placementId", "expectedVersion", "reason"]));
    const actions = ["request-approval", "return-to-draft", "publish", "close", "archive"];
    if (typeof body.action !== "string" || !actions.includes(body.action)) fail("Unsupported placement action.");
    const reason = body.reason === undefined ? undefined : readText(body.reason, "reason", 5, 2000);
    return json({ success: true, data: { placement: await transitionPlacement(request, id, expected, body.action as PlacementAction, reason) } }, requestId);
  } catch (error) { return handleError(error, "PATCH", requestId); }
}
