import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  Schema,
  type Connection,
  type Model,
} from "mongoose";
import connectDB from "@/lib/db";
import { connectStudentDB } from "@/lib/student-db";
import Internship from "@/models/Internship";
import {
  requireStudentAdminPermissions,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
} from "@/lib/student-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const COLLECTION_NAME = "codingquestions";
const MODEL_NAME = "CodingQuestion";
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MAX_PAGE = 10000;
const MAX_BODY_BYTES = 100000;
const QUERY_TIMEOUT = 15000;
const MAX_SEARCH_LENGTH = 120;
const MAX_CATALOG_RECORDS = 10000;

const REQUIRED_PERMISSIONS = [
  "internships",
  "manageInternshipTasks",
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

type PlanCode = keyof typeof PLAN_CONFIG;
type Plan = (typeof PLAN_CONFIG)[PlanCode];
type Difficulty = "easy" | "medium" | "hard";
type QuestionStatus = "draft" | "published" | "archived";
type JsonRecord = Record<string, unknown>;

const PLAN_CODES = Object.keys(PLAN_CONFIG) as PlanCode[];

const DIFFICULTIES = [
  "easy",
  "medium",
  "hard",
] as const;

const QUESTION_STATUSES = [
  "draft",
  "published",
  "archived",
] as const;

const LANGUAGES = [
  "JavaScript",
  "TypeScript",
  "Java",
  "Python",
  "C",
  "C++",
  "SQL",
] as const;

const ALLOWED_QUERY_FIELDS = new Set([
  "page",
  "limit",
  "search",
  "track",
  "domain",
  "difficulty",
  "status",
  "planCode",
  "durationDays",
  "dayNumber",
  "language",
  "sortBy",
  "sortOrder",
]);

const ALLOWED_QUESTION_FIELDS = new Set([
  "title",
  "track",
  "topic",
  "difficulty",
  "language",
  "planCode",
  "durationDays",
  "dayNumber",
  "points",
  "problemStatement",
  "inputFormat",
  "outputFormat",
  "constraints",
  "sampleInput",
  "sampleOutput",
  "explanation",
]);

const QUESTION_PROJECTION = {
  _id: 1,
  title: 1,
  track: 1,
  trackKey: 1,
  topic: 1,
  difficulty: 1,
  language: 1,
  planCode: 1,
  durationDays: 1,
  dayNumber: 1,
  points: 1,
  problemStatement: 1,
  inputFormat: 1,
  outputFormat: 1,
  constraints: 1,
  sampleInput: 1,
  sampleOutput: 1,
  explanation: 1,
  status: 1,
  createdAt: 1,
  updatedAt: 1,
  publishedAt: 1,
  archivedAt: 1,
  schemaVersion: 1,
} as const;

interface CodingQuestionRecord {
  title: string;
  track: string;
  trackKey?: string;
  topic: string;
  difficulty: Difficulty;
  language: string;
  planCode?: PlanCode;
  durationDays: number;
  dayNumber: number;
  points: number;
  problemStatement: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
  sampleInput: string;
  sampleOutput: string;
  explanation: string;
  status: QuestionStatus;
  slotKey?: string;
  schemaVersion?: number;
  createdBy: string;
  updatedBy?: string;
  publishedBy?: string;
  archivedBy?: string;
  publishedAt?: Date | null;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ValidatedQuestion {
  title: string;
  track: string;
  topic: string;
  difficulty: Difficulty;
  language: string;
  planCode: PlanCode;
  durationDays: number;
  dayNumber: number;
  points: number;
  problemStatement: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
  sampleInput: string;
  sampleOutput: string;
  explanation: string;
}

interface CatalogDomain {
  name: string;
  key: string;
  plans: Set<PlanCode>;
}

interface DirectoryFilters {
  page: number;
  limit: number;
  search: string;
  track: string;
  difficulty: Difficulty | "";
  status: QuestionStatus | "";
  planCode: PlanCode | "";
  durationDays: number | null;
  dayNumber: number | null;
  language: string;
  sortBy: string;
  sortOrder: 1 | -1;
}

interface QuestionStatistics {
  totalQuestions: number;
  publishedQuestions: number;
  draftQuestions: number;
  archivedQuestions: number;
  legacyQuestions: number;
  totalStudents: null;
  activeStudents: null;
  submissionsToday: null;
  completedToday: null;
  attendanceToday: null;
  averageProgress: null;
  totalSubmissions: null;
  passedSubmissions: null;
  pendingSubmissions: null;
}

class CodingApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    status: number,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "CodingApiError";
    this.status = status;
    this.code = code;
  }
}

const questionSchema = new Schema<CodingQuestionRecord>(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 180,
    },

    track: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180,
    },

    trackKey: {
      type: String,
      maxlength: 180,
    },

    topic: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },

    difficulty: {
      type: String,
      enum: DIFFICULTIES,
      required: true,
    },

    language: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },

    planCode: {
      type: String,
      enum: PLAN_CODES,
    },

    durationDays: {
      type: Number,
      required: true,
      min: 1,
      max: 365,
      validate: {
        validator: Number.isSafeInteger,
        message: "Duration must be an integer.",
      },
    },

    dayNumber: {
      type: Number,
      required: true,
      min: 1,
      max: 365,
      validate: {
        validator: Number.isSafeInteger,
        message: "Day number must be an integer.",
      },
    },

    points: {
      type: Number,
      required: true,
      min: 1,
      max: 1000,
      validate: {
        validator: Number.isSafeInteger,
        message: "Points must be an integer.",
      },
    },

    problemStatement: {
      type: String,
      required: true,
      minlength: 20,
      maxlength: 20000,
    },

    inputFormat: {
      type: String,
      maxlength: 5000,
      default: "",
    },

    outputFormat: {
      type: String,
      maxlength: 5000,
      default: "",
    },

    constraints: {
      type: String,
      maxlength: 5000,
      default: "",
    },

    sampleInput: {
      type: String,
      required: true,
      maxlength: 10000,
    },

    sampleOutput: {
      type: String,
      required: true,
      maxlength: 10000,
    },

    explanation: {
      type: String,
      maxlength: 20000,
      default: "",
    },

    status: {
      type: String,
      enum: QUESTION_STATUSES,
      default: "draft",
      required: true,
    },

    slotKey: {
      type: String,
      maxlength: 512,
    },

    schemaVersion: {
      type: Number,
      min: 1,
      max: 2,
    },

    createdBy: {
      type: String,
      required: true,
      maxlength: 150,
    },

    updatedBy: {
      type: String,
      maxlength: 150,
    },

    publishedBy: {
      type: String,
      maxlength: 150,
    },

    archivedBy: {
      type: String,
      maxlength: 150,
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
    collection: COLLECTION_NAME,
    autoIndex: process.env.NODE_ENV !== "production",
  },
);

questionSchema.index({
  status: 1,
  createdAt: -1,
});

questionSchema.index({
  track: 1,
  dayNumber: 1,
  durationDays: 1,
});

questionSchema.index({
  difficulty: 1,
  status: 1,
});

questionSchema.index({
  planCode: 1,
  trackKey: 1,
  dayNumber: 1,
  status: 1,
});

questionSchema.index({
  createdAt: -1,
  _id: -1,
});

questionSchema.index(
  {
    slotKey: 1,
  },
  {
    name: "coding_question_unique_slot_v2",
    unique: true,
    partialFilterExpression: {
      slotKey: {
        $type: "string",
      },
    },
  },
);

questionSchema.pre("validate", function () {
  if (this.dayNumber > this.durationDays) {
    this.invalidate(
      "dayNumber",
      "Day number cannot exceed internship duration.",
    );
  }

  if (this.schemaVersion === 2) {
    if (!this.planCode) {
      this.invalidate(
        "planCode",
        "A canonical internship plan is required.",
      );

      return;
    }

    const plan = PLAN_CONFIG[this.planCode];

    if (!plan) {
      this.invalidate(
        "planCode",
        "Invalid internship plan.",
      );

      return;
    }

    if (this.durationDays !== plan.durationDays) {
      this.invalidate(
        "durationDays",
        "Duration does not match the selected internship plan.",
      );
    }

    if (!this.trackKey) {
      this.invalidate(
        "trackKey",
        "A normalized internship domain is required.",
      );
    }

    if (!this.slotKey) {
      this.invalidate(
        "slotKey",
        "A unique question slot is required.",
      );
    }

    if (
      this.trackKey &&
      this.slotKey !==
        createSlotKey(
          this.trackKey,
          this.planCode,
          this.dayNumber,
        )
    ) {
      this.invalidate(
        "slotKey",
        "Question slot does not match the selected domain, plan and day.",
      );
    }
  }
});

const indexPromises = new WeakMap<
  Connection,
  Promise<void>
>();

function isRecord(value: unknown): value is JsonRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function asRecord(value: unknown): JsonRecord {
  return isRecord(value) ? value : {};
}

function normalizeKey(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function safeText(
  value: unknown,
  maxLength = 20000,
  preserveWhitespace = false,
): string {
  if (typeof value !== "string") {
    return "";
  }

  const cleaned = value
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
      "",
    )
    .slice(0, maxLength);

  return preserveWhitespace
    ? cleaned
    : cleaned.trim();
}

function validateText(
  value: unknown,
  field: string,
  options: {
    required?: boolean;
    min?: number;
    max: number;
    preserveWhitespace?: boolean;
    singleLine?: boolean;
  },
): string {
  const {
    required = false,
    min = 0,
    max,
    preserveWhitespace = false,
    singleLine = false,
  } = options;

  if (value === undefined || value === null) {
    if (required) {
      throw new CodingApiError(
        422,
        "REQUIRED_FIELD",
        `${field} is required.`,
      );
    }

    return "";
  }

  if (typeof value !== "string") {
    throw new CodingApiError(
      422,
      "INVALID_FIELD_TYPE",
      `${field} must be a string.`,
    );
  }

  if (
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
      value,
    )
  ) {
    throw new CodingApiError(
      422,
      "INVALID_CHARACTERS",
      `${field} contains unsupported control characters.`,
    );
  }

  if (
    singleLine &&
    /[\r\n\t]/.test(value)
  ) {
    throw new CodingApiError(
      422,
      "INVALID_FIELD_FORMAT",
      `${field} must contain a single line.`,
    );
  }

  const normalized = preserveWhitespace
    ? value
    : value.trim();

  if (
    normalized.length > max ||
    normalized.trim().length < min ||
    (required && !normalized.trim())
  ) {
    throw new CodingApiError(
      422,
      "INVALID_FIELD_LENGTH",
      `${field} must contain ${Math.max(
        required ? 1 : 0,
        min,
      )} to ${max} characters.`,
    );
  }

  return normalized;
}

function integerValue(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value)
  ) {
    return null;
  }

  return value;
}

function validateInteger(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
): number {
  const parsed = integerValue(value);

  if (
    parsed === null ||
    parsed < minimum ||
    parsed > maximum
  ) {
    throw new CodingApiError(
      422,
      "INVALID_INTEGER",
      `${field} must be an integer between ${minimum} and ${maximum}.`,
    );
  }

  return parsed;
}

function queryInteger(
  value: string | null,
  field: string,
  minimum: number,
  maximum: number,
  fallback: number,
): number {
  if (value === null) {
    return fallback;
  }

  if (!/^\d+$/.test(value)) {
    throw new CodingApiError(
      400,
      "INVALID_QUERY_PARAMETER",
      `${field} must be a positive integer.`,
    );
  }

  const parsed = Number(value);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    throw new CodingApiError(
      400,
      "INVALID_QUERY_PARAMETER",
      `${field} must be between ${minimum} and ${maximum}.`,
    );
  }

  return parsed;
}

function queryText(
  value: string | null,
  field: string,
  maximum: number,
): string {
  if (value === null) {
    return "";
  }

  if (
    value.length > maximum ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new CodingApiError(
      400,
      "INVALID_QUERY_PARAMETER",
      `${field} is invalid.`,
    );
  }

  return value.trim();
}

function normalizePlanCode(
  value: unknown,
): PlanCode | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  switch (normalized) {
    case "ONE_MONTH":
    case "ONE_MONTHS":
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

function getPlanByDays(
  durationDays: unknown,
): Plan | null {
  if (typeof durationDays !== "number") {
    return null;
  }

  return (
    Object.values(PLAN_CONFIG).find(
      (plan) => plan.durationDays === durationDays,
    ) ?? null
  );
}

function getPlan(
  value: unknown,
): Plan | null {
  const code = normalizePlanCode(value);

  return code ? PLAN_CONFIG[code] : null;
}

function createSlotKey(
  trackKey: string,
  planCode: PlanCode,
  dayNumber: number,
): string {
  return JSON.stringify([
    trackKey,
    planCode,
    dayNumber,
  ]);
}

function escapeRegex(value: string): string {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
}

function exactRegex(value: string): RegExp {
  return new RegExp(
    `^${escapeRegex(value)}$`,
    "i",
  );
}

function serializeDate(
  value: unknown,
): string | null {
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
    ? date.toISOString()
    : null;
}

function applyHeaders(
  response: NextResponse,
  requestId: string,
): NextResponse {
  response.headers.set(
    "Cache-Control",
    "private, no-store, no-cache, max-age=0, must-revalidate",
  );

  response.headers.set(
    "Pragma",
    "no-cache",
  );

  response.headers.set(
    "Expires",
    "0",
  );

  response.headers.set(
    "X-Content-Type-Options",
    "nosniff",
  );

  response.headers.set(
    "X-Frame-Options",
    "DENY",
  );

  response.headers.set(
    "Referrer-Policy",
    "no-referrer",
  );

  response.headers.set(
    "X-Robots-Tag",
    "noindex, nofollow, noarchive",
  );

  response.headers.set(
    "X-Request-Id",
    requestId,
  );

  response.headers.set(
    "Vary",
    "Cookie, Origin",
  );

  return response;
}

function jsonResponse(
  body: unknown,
  status: number,
  requestId: string,
): NextResponse {
  return applyHeaders(
    NextResponse.json(body, {
      status,
    }),
    requestId,
  );
}

function fail(
  requestId: string,
  status: number,
  code: string,
  message: string,
): NextResponse {
  return jsonResponse(
    {
      success: false,
      code,
      message,
      requestId,
    },
    status,
    requestId,
  );
}

function getErrorCode(
  error: unknown,
): number | null {
  const row = asRecord(error);

  return typeof row.code === "number"
    ? row.code
    : null;
}

function handleError(
  error: unknown,
  requestId: string,
  operation: string,
): NextResponse {
  if (isStudentAdminAuthError(error)) {
    return applyHeaders(
      createStudentAdminAuthErrorResponse(
        error,
        requestId,
      ),
      requestId,
    );
  }

  if (error instanceof CodingApiError) {
    return fail(
      requestId,
      error.status,
      error.code,
      error.message,
    );
  }

  if (getErrorCode(error) === 11000) {
    return fail(
      requestId,
      409,
      "DUPLICATE_QUESTION",
      "A question already exists for this internship domain, plan and day.",
    );
  }

  if (
    error instanceof Error &&
    error.name === "ValidationError"
  ) {
    return fail(
      requestId,
      422,
      "DATABASE_VALIDATION_FAILED",
      "The coding question failed database validation.",
    );
  }

  if (
    getErrorCode(error) === 50 ||
    (
      error instanceof Error &&
      [
        "MongoNetworkError",
        "MongoServerSelectionError",
        "MongooseServerSelectionError",
        "MongoNetworkTimeoutError",
      ].includes(error.name)
    )
  ) {
    const response = fail(
      requestId,
      503,
      "DATABASE_UNAVAILABLE",
      "The coding workspace is temporarily unavailable.",
    );

    response.headers.set(
      "Retry-After",
      "10",
    );

    return response;
  }

  console.error(
    "[StudentAdminCoding]",
    {
      requestId,
      operation,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
      errorCode: getErrorCode(error),
    },
  );

  return fail(
    requestId,
    500,
    "CODING_OPERATION_FAILED",
    "The coding operation could not be completed.",
  );
}

async function getQuestionModel(): Promise<
  Model<CodingQuestionRecord>
> {
  const connection: Connection =
    await connectStudentDB();

  const existing = connection.models
    .CodingQuestion as
    | Model<CodingQuestionRecord>
    | undefined;

  if (existing) {
    return existing;
  }

  return connection.model<CodingQuestionRecord>(
    MODEL_NAME,
    questionSchema,
    COLLECTION_NAME,
  );
}

async function ensureUniqueSlotIndex(
  Question: Model<CodingQuestionRecord>,
): Promise<void> {
  const connection = Question.db;

  const existing = indexPromises.get(connection);

  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      await Question.collection.createIndex(
        {
          slotKey: 1,
        },
        {
          name: "coding_question_unique_slot_v2",
          unique: true,
          partialFilterExpression: {
            slotKey: {
              $type: "string",
            },
          },
        },
      );
    } catch {
      throw new CodingApiError(
        503,
        "QUESTION_INDEX_UNAVAILABLE",
        "Question creation is unavailable because the required uniqueness index could not be initialized.",
      );
    }
  })();

  indexPromises.set(
    connection,
    promise,
  );

  try {
    await promise;
  } catch (error) {
    indexPromises.delete(connection);
    throw error;
  }
}

function getAllowedOrigins(
  request: NextRequest,
): Set<string> {
  const origins = new Set<string>();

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

  if (process.env.NODE_ENV !== "production") {
    try {
      const url = new URL(request.url);

      if (
        [
          "localhost",
          "127.0.0.1",
          "[::1]",
        ].includes(url.hostname)
      ) {
        origins.add(url.origin);
      }
    } catch {
      return origins;
    }
  }

  return origins;
}

function assertRequestOrigin(
  request: NextRequest,
): void {
  const fetchSite = request.headers.get(
    "sec-fetch-site",
  );

  if (fetchSite === "cross-site") {
    throw new CodingApiError(
      403,
      "INVALID_ORIGIN",
      "Cross-site requests are not allowed.",
    );
  }

  const origin = request.headers.get("origin");

  if (!origin || origin === "null") {
    throw new CodingApiError(
      403,
      "ORIGIN_REQUIRED",
      "A valid request origin is required.",
    );
  }

  let parsedOrigin: URL;

  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new CodingApiError(
      403,
      "INVALID_ORIGIN",
      "The request origin is invalid.",
    );
  }

  if (parsedOrigin.origin !== origin) {
    throw new CodingApiError(
      403,
      "INVALID_ORIGIN",
      "The request origin is invalid.",
    );
  }

  const allowedOrigins =
    getAllowedOrigins(request);

  if (!allowedOrigins.has(parsedOrigin.origin)) {
    throw new CodingApiError(
      403,
      "INVALID_ORIGIN",
      "The request origin is not authorized.",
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
    throw new CodingApiError(
      415,
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
    );
  }

  const contentLength =
    request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new CodingApiError(
        400,
        "INVALID_CONTENT_LENGTH",
        "The request content length is invalid.",
      );
    }

    const length = Number(contentLength);

    if (
      !Number.isSafeInteger(length) ||
      length > MAX_BODY_BYTES
    ) {
      throw new CodingApiError(
        413,
        "PAYLOAD_TOO_LARGE",
        "The request payload exceeds the permitted size.",
      );
    }
  }

  if (!request.body) {
    throw new CodingApiError(
      400,
      "BODY_REQUIRED",
      "A JSON request body is required.",
    );
  }

  const reader = request.body.getReader();

  const chunks: Uint8Array[] = [];

  let totalBytes = 0;

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) {
        break;
      }

      totalBytes += result.value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);

        throw new CodingApiError(
          413,
          "PAYLOAD_TOO_LARGE",
          "The request payload exceeds the permitted size.",
        );
      }

      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new CodingApiError(
      400,
      "BODY_REQUIRED",
      "A JSON request body is required.",
    );
  }

  const bytes = new Uint8Array(totalBytes);

  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", {
        fatal: true,
      }).decode(bytes),
    );
  } catch {
    throw new CodingApiError(
      400,
      "INVALID_JSON",
      "The request body must contain valid UTF-8 JSON.",
    );
  }

  if (!isRecord(parsed)) {
    throw new CodingApiError(
      400,
      "INVALID_BODY",
      "A JSON object is required.",
    );
  }

  return parsed;
}

function assertAllowedFields(
  input: JsonRecord,
  allowed: ReadonlySet<string>,
): void {
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) {
      throw new CodingApiError(
        400,
        "UNSUPPORTED_FIELDS",
        "The request contains unsupported fields.",
      );
    }
  }
}

function parseFilters(
  request: NextRequest,
): DirectoryFilters {
  const params = request.nextUrl.searchParams;

  const seen = new Set<string>();

  for (const [key] of params.entries()) {
    if (!ALLOWED_QUERY_FIELDS.has(key)) {
      throw new CodingApiError(
        400,
        "UNSUPPORTED_QUERY_PARAMETER",
        "The request contains an unsupported query parameter.",
      );
    }

    if (seen.has(key)) {
      throw new CodingApiError(
        400,
        "DUPLICATE_QUERY_PARAMETER",
        "Duplicate query parameters are not allowed.",
      );
    }

    seen.add(key);
  }

  const page = queryInteger(
    params.get("page"),
    "Page",
    1,
    MAX_PAGE,
    1,
  );

  const limit = queryInteger(
    params.get("limit"),
    "Limit",
    1,
    MAX_LIMIT,
    DEFAULT_LIMIT,
  );

  const search = queryText(
    params.get("search"),
    "Search",
    MAX_SEARCH_LENGTH,
  );

  const track = queryText(
    params.get("track"),
    "Track",
    180,
  );

  const domain = queryText(
    params.get("domain"),
    "Domain",
    180,
  );

  if (
    track &&
    domain &&
    normalizeKey(track) !== normalizeKey(domain)
  ) {
    throw new CodingApiError(
      400,
      "CONFLICTING_DOMAIN_FILTERS",
      "Track and domain filters must refer to the same domain.",
    );
  }

  const difficulty = queryText(
    params.get("difficulty"),
    "Difficulty",
    20,
  ).toLowerCase();

  if (
    difficulty &&
    !DIFFICULTIES.some(
      (value) => value === difficulty,
    )
  ) {
    throw new CodingApiError(
      400,
      "INVALID_DIFFICULTY",
      "Difficulty must be easy, medium or hard.",
    );
  }

  const status = queryText(
    params.get("status"),
    "Status",
    20,
  ).toLowerCase();

  if (
    status &&
    !QUESTION_STATUSES.some(
      (value) => value === status,
    )
  ) {
    throw new CodingApiError(
      400,
      "INVALID_STATUS",
      "The question status is invalid.",
    );
  }

  const planValue = queryText(
    params.get("planCode"),
    "Plan code",
    40,
  );

  const planCode = planValue
    ? normalizePlanCode(planValue)
    : null;

  if (planValue && !planCode) {
    throw new CodingApiError(
      400,
      "INVALID_PLAN",
      "Select a valid internship plan.",
    );
  }

  const durationDays = params.has("durationDays")
    ? queryInteger(
        params.get("durationDays"),
        "Duration",
        1,
        365,
        30,
      )
    : null;

  if (
    planCode &&
    durationDays !== null &&
    durationDays !==
      PLAN_CONFIG[planCode].durationDays
  ) {
    throw new CodingApiError(
      400,
      "PLAN_DURATION_MISMATCH",
      "The selected plan and duration do not match.",
    );
  }

  const dayNumber = params.has("dayNumber")
    ? queryInteger(
        params.get("dayNumber"),
        "Day number",
        1,
        365,
        1,
      )
    : null;

  const maximumDay = planCode
    ? PLAN_CONFIG[planCode].durationDays
    : durationDays ?? 365;

  if (
    dayNumber !== null &&
    dayNumber > maximumDay
  ) {
    throw new CodingApiError(
      400,
      "INVALID_DAY",
      "The selected day exceeds the internship duration.",
    );
  }

  const language = queryText(
    params.get("language"),
    "Language",
    60,
  );

  const sortBy =
    queryText(
      params.get("sortBy"),
      "Sort field",
      30,
    ) || "createdAt";

  if (
    ![
      "createdAt",
      "updatedAt",
      "dayNumber",
      "title",
      "points",
    ].includes(sortBy)
  ) {
    throw new CodingApiError(
      400,
      "INVALID_SORT_FIELD",
      "The selected sort field is invalid.",
    );
  }

  const sortOrderValue =
    queryText(
      params.get("sortOrder"),
      "Sort order",
      10,
    ).toLowerCase() || "desc";

  if (
    sortOrderValue !== "asc" &&
    sortOrderValue !== "desc"
  ) {
    throw new CodingApiError(
      400,
      "INVALID_SORT_ORDER",
      "Sort order must be asc or desc.",
    );
  }

  return {
    page,
    limit,
    search,
    track: track || domain,
    difficulty: difficulty as Difficulty | "",
    status: status as QuestionStatus | "",
    planCode: planCode ?? "",
    durationDays,
    dayNumber,
    language,
    sortBy,
    sortOrder:
      sortOrderValue === "asc" ? 1 : -1,
  };
}

function buildQuestionFilter(
  filters: DirectoryFilters,
): JsonRecord {
  const conditions: JsonRecord[] = [];

  if (filters.difficulty) {
    conditions.push({
      difficulty: filters.difficulty,
    });
  }

  if (filters.status) {
    conditions.push({
      status: filters.status,
    });
  }

  if (filters.track) {
    conditions.push({
      $or: [
        {
          trackKey: normalizeKey(filters.track),
        },
        {
          track: exactRegex(filters.track),
        },
      ],
    });
  }

  if (filters.planCode) {
    const plan = PLAN_CONFIG[filters.planCode];

    conditions.push({
      durationDays: plan.durationDays,
      $or: [
        {
          planCode: plan.code,
        },
        {
          planCode: {
            $exists: false,
          },
        },
        {
          planCode: null,
        },
        {
          planCode: "",
        },
      ],
    });
  }

  if (filters.durationDays !== null) {
    conditions.push({
      durationDays: filters.durationDays,
    });
  }

  if (filters.dayNumber !== null) {
    conditions.push({
      dayNumber: filters.dayNumber,
    });
  }

  if (filters.language) {
    conditions.push({
      language: exactRegex(filters.language),
    });
  }

  if (filters.search) {
    const regex = new RegExp(
      escapeRegex(filters.search),
      "i",
    );

    conditions.push({
      $or: [
        {
          title: regex,
        },
        {
          topic: regex,
        },
        {
          track: regex,
        },
        {
          language: regex,
        },
        {
          problemStatement: regex,
        },
      ],
    });
  }

  if (!conditions.length) {
    return {};
  }

  if (conditions.length === 1) {
    return conditions[0];
  }

  return {
    $and: conditions,
  };
}

function catalogNumberMatches(
  value: unknown,
  expected: number,
): boolean {
  if (
    value === undefined ||
    value === null
  ) {
    return true;
  }

  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value === expected
  );
}

function isCanonicalCatalogRecord(
  row: JsonRecord,
  plan: Plan,
): boolean {
  if (
    safeText(row.status, 30).toLowerCase() !==
    "active"
  ) {
    return false;
  }

  const currency = safeText(
    row.currency,
    10,
  ).toUpperCase();

  if (currency && currency !== "INR") {
    return false;
  }

  return (
    catalogNumberMatches(
      row.durationDays,
      plan.durationDays,
    ) &&
    catalogNumberMatches(
      row.durationMonths,
      plan.durationMonths,
    ) &&
    catalogNumberMatches(
      row.price,
      plan.amount,
    ) &&
    catalogNumberMatches(
      row.amount,
      plan.amount,
    ) &&
    catalogNumberMatches(
      row.priceInPaise,
      plan.amountInPaise,
    ) &&
    catalogNumberMatches(
      row.amountInPaise,
      plan.amountInPaise,
    )
  );
}

async function loadCatalogDomains(): Promise<
  CatalogDomain[]
> {
  await connectDB();

  const records = await Internship.find({
    status: "active",
  })
    .select(
      [
        "domain",
        "internshipDomain",
        "track",
        "planCode",
        "internshipPlanCode",
        "durationDays",
        "durationMonths",
        "price",
        "priceInPaise",
        "amount",
        "amountInPaise",
        "currency",
        "status",
      ].join(" "),
    )
    .sort({
      _id: 1,
    })
    .limit(MAX_CATALOG_RECORDS + 1)
    .maxTimeMS(QUERY_TIMEOUT)
    .lean()
    .exec();

  if (records.length > MAX_CATALOG_RECORDS) {
    throw new CodingApiError(
      503,
      "CATALOG_LIMIT_EXCEEDED",
      "The internship catalog exceeds the supported validation limit.",
    );
  }

  const domains = new Map<
    string,
    CatalogDomain
  >();

  for (const value of records) {
    const row = asRecord(value);

    const name = safeText(
      row.domain ??
        row.internshipDomain ??
        row.track,
      180,
    );

    const plan = getPlan(
      row.planCode ??
        row.internshipPlanCode,
    );

    if (
      !name ||
      !plan ||
      !isCanonicalCatalogRecord(row, plan)
    ) {
      continue;
    }

    const key = normalizeKey(name);

    if (!key || key.length > 180) {
      continue;
    }

    const existing = domains.get(key);

    if (existing) {
      existing.plans.add(plan.code);
    } else {
      domains.set(key, {
        name,
        key,
        plans: new Set([plan.code]),
      });
    }
  }

  return Array.from(domains.values()).sort(
    (first, second) =>
      first.name.localeCompare(second.name),
  );
}

async function validateCatalogEligibility(
  track: string,
  planCode: PlanCode,
): Promise<CatalogDomain> {
  const domains = await loadCatalogDomains();

  const key = normalizeKey(track);

  const domain = domains.find(
    (item) => item.key === key,
  );

  if (!domain) {
    throw new CodingApiError(
      422,
      "INACTIVE_INTERNSHIP_DOMAIN",
      "The selected internship domain is not available in the active Main Admin catalog.",
    );
  }

  if (!domain.plans.has(planCode)) {
    throw new CodingApiError(
      422,
      "PLAN_NOT_AVAILABLE",
      "The selected internship plan is not available for this domain.",
    );
  }

  return domain;
}

function validateQuestion(
  input: JsonRecord,
): ValidatedQuestion {
  assertAllowedFields(
    input,
    ALLOWED_QUESTION_FIELDS,
  );

  const title = validateText(
    input.title,
    "Question title",
    {
      required: true,
      min: 5,
      max: 180,
      singleLine: true,
    },
  );

  const track = validateText(
    input.track,
    "Internship domain",
    {
      required: true,
      max: 180,
      singleLine: true,
    },
  );

  const topic = validateText(
    input.topic,
    "Topic",
    {
      required: true,
      min: 2,
      max: 100,
      singleLine: true,
    },
  );

  const difficultyValue = validateText(
    input.difficulty,
    "Difficulty",
    {
      required: true,
      max: 20,
      singleLine: true,
    },
  ).toLowerCase();

  if (
    !DIFFICULTIES.some(
      (value) => value === difficultyValue,
    )
  ) {
    throw new CodingApiError(
      422,
      "INVALID_DIFFICULTY",
      "Difficulty must be easy, medium or hard.",
    );
  }

  const languageValue = validateText(
    input.language,
    "Programming language",
    {
      required: true,
      max: 60,
      singleLine: true,
    },
  );

  const language = LANGUAGES.find(
    (value) =>
      value.toLowerCase() ===
      languageValue.toLowerCase(),
  );

  if (!language) {
    throw new CodingApiError(
      422,
      "UNSUPPORTED_LANGUAGE",
      "Select a supported programming language.",
    );
  }

  const durationDays = validateInteger(
    input.durationDays,
    "Internship duration",
    1,
    180,
  );

  const durationPlan =
    getPlanByDays(durationDays);

  if (!durationPlan) {
    throw new CodingApiError(
      422,
      "INVALID_DURATION",
      "Internship duration must be exactly 30, 90 or 180 days.",
    );
  }

  const explicitPlan =
    input.planCode === undefined
      ? durationPlan.code
      : normalizePlanCode(input.planCode);

  if (
    !explicitPlan ||
    explicitPlan !== durationPlan.code
  ) {
    throw new CodingApiError(
      422,
      "PLAN_DURATION_MISMATCH",
      "The selected internship plan does not match its canonical duration.",
    );
  }

  const dayNumber = validateInteger(
    input.dayNumber,
    "Question day",
    1,
    durationPlan.durationDays,
  );

  const points = validateInteger(
    input.points,
    "Maximum points",
    1,
    1000,
  );

  const problemStatement = validateText(
    input.problemStatement,
    "Problem statement",
    {
      required: true,
      min: 20,
      max: 12000,
    },
  );

  const inputFormat = validateText(
    input.inputFormat,
    "Input format",
    {
      max: 3000,
    },
  );

  const outputFormat = validateText(
    input.outputFormat,
    "Output format",
    {
      max: 3000,
    },
  );

  const constraints = validateText(
    input.constraints,
    "Constraints",
    {
      max: 3000,
    },
  );

  const sampleInput = validateText(
    input.sampleInput,
    "Sample input",
    {
      required: true,
      max: 5000,
      preserveWhitespace: true,
    },
  );

  const sampleOutput = validateText(
    input.sampleOutput,
    "Expected output",
    {
      required: true,
      max: 5000,
      preserveWhitespace: true,
    },
  );

  const explanation = validateText(
    input.explanation,
    "Explanation",
    {
      max: 5000,
    },
  );

  return {
    title,
    track,
    topic,
    difficulty: difficultyValue as Difficulty,
    language,
    planCode: explicitPlan,
    durationDays,
    dayNumber,
    points,
    problemStatement,
    inputFormat,
    outputFormat,
    constraints,
    sampleInput,
    sampleOutput,
    explanation,
  };
}

function serializeQuestion(
  value: unknown,
): JsonRecord {
  const row = asRecord(value);

  const durationDays = integerValue(
    row.durationDays,
  );

  const dayNumber = integerValue(
    row.dayNumber,
  );

  const explicitPlan = safeText(
    row.planCode,
    40,
  );

  const plan = explicitPlan
    ? getPlan(explicitPlan)
    : getPlanByDays(durationDays);

  const planMismatch =
    !plan ||
    durationDays !== plan.durationDays ||
    dayNumber === null ||
    dayNumber < 1 ||
    dayNumber > plan.durationDays;

  const status = safeText(
    row.status,
    30,
  ).toLowerCase();

  const difficulty = safeText(
    row.difficulty,
    30,
  ).toLowerCase();

  return {
    id: row._id
      ? String(row._id)
      : "",

    title: safeText(
      row.title,
      180,
    ),

    track: safeText(
      row.track,
      180,
    ),

    domain: safeText(
      row.track,
      180,
    ),

    trackKey:
      safeText(row.trackKey, 180) ||
      normalizeKey(
        safeText(row.track, 180),
      ),

    topic: safeText(
      row.topic,
      120,
    ),

    difficulty: DIFFICULTIES.some(
      (item) => item === difficulty,
    )
      ? difficulty
      : "unknown",

    language: safeText(
      row.language,
      60,
    ),

    planCode: plan?.code ?? null,

    internshipPlanCode:
      plan?.code ?? null,

    planName: plan?.name ?? null,

    durationDays,

    internshipDurationDays:
      durationDays,

    durationMonths:
      plan?.durationMonths ?? null,

    planAmount:
      plan?.amount ?? null,

    planCurrency:
      plan?.currency ?? null,

    dayNumber,

    points: integerValue(
      row.points,
    ),

    problemStatement: safeText(
      row.problemStatement,
      20000,
    ),

    inputFormat: safeText(
      row.inputFormat,
      5000,
    ),

    outputFormat: safeText(
      row.outputFormat,
      5000,
    ),

    constraints: safeText(
      row.constraints,
      5000,
    ),

    sampleInput: safeText(
      row.sampleInput,
      10000,
      true,
    ),

    sampleOutput: safeText(
      row.sampleOutput,
      10000,
      true,
    ),

    explanation: safeText(
      row.explanation,
      20000,
    ),

    status: QUESTION_STATUSES.some(
      (item) => item === status,
    )
      ? status
      : "unknown",

    planMismatch,

    legacyRecord:
      row.schemaVersion !== 2,

    requiresReview:
      planMismatch,

    createdAt: serializeDate(
      row.createdAt,
    ),

    updatedAt: serializeDate(
      row.updatedAt,
    ),

    publishedAt: serializeDate(
      row.publishedAt,
    ),

    archivedAt: serializeDate(
      row.archivedAt,
    ),
  };
}

function serializePlanCatalog() {
  return Object.values(PLAN_CONFIG).map(
    (plan) => ({
      code: plan.code,
      planCode: plan.code,
      name: plan.name,
      durationDays: plan.durationDays,
      durationMonths: plan.durationMonths,
      amount: plan.amount,
      price: plan.amount,
      amountInPaise: plan.amountInPaise,
      currency: plan.currency,
      minimumDay: 1,
      maximumDay: plan.durationDays,
    }),
  );
}

function getCapabilities() {
  return {
    questionManagement: true,
    questionCreation: true,
    draftCreation: true,
    canonicalPlanValidation: true,
    domainValidation: true,
    serverPagination: true,
    serverPlanFiltering: true,
    serverDomainFiltering: true,
    duplicateSlotProtection: true,
    mainAdminPermissionValidation: true,
    historicalQuestionAccess: true,
    sampleTestCases: true,
    questionPublication: false,
    questionEditing: false,
    questionArchiving: false,
    hiddenTestCases: false,
    secureCodeExecution: false,
    studentAnalyticsAvailable: false,
    studentSubmissionIntegration: false,
    automaticAttendance: false,
    automaticDayUnlocking: false,
    studentDashboardSynchronization: false,
  };
}

function getUnavailableData() {
  return {
    studentAnalytics: {
      available: false,
      reason:
        "Student coding progress data is not connected to this endpoint.",
    },

    submissions: {
      available: false,
      reason:
        "Submission storage and execution results require a verified student coding service.",
    },

    attendance: {
      available: false,
      reason:
        "Attendance records are not connected to this endpoint.",
    },

    studentDashboard: {
      available: false,
      reason:
        "Question creation does not automatically publish assignments to student dashboards.",
    },
  };
}

async function getQuestionStatistics(
  Question: Model<CodingQuestionRecord>,
): Promise<QuestionStatistics> {
  const results = await Question.aggregate<{
    totalQuestions: number;
    publishedQuestions: number;
    draftQuestions: number;
    archivedQuestions: number;
    legacyQuestions: number;
  }>([
    {
      $group: {
        _id: null,

        totalQuestions: {
          $sum: 1,
        },

        publishedQuestions: {
          $sum: {
            $cond: [
              {
                $eq: [
                  "$status",
                  "published",
                ],
              },
              1,
              0,
            ],
          },
        },

        draftQuestions: {
          $sum: {
            $cond: [
              {
                $eq: [
                  "$status",
                  "draft",
                ],
              },
              1,
              0,
            ],
          },
        },

        archivedQuestions: {
          $sum: {
            $cond: [
              {
                $eq: [
                  "$status",
                  "archived",
                ],
              },
              1,
              0,
            ],
          },
        },

        legacyQuestions: {
          $sum: {
            $cond: [
              {
                $ne: [
                  {
                    $ifNull: [
                      "$schemaVersion",
                      1,
                    ],
                  },
                  2,
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
    {
      $project: {
        _id: 0,
        totalQuestions: 1,
        publishedQuestions: 1,
        draftQuestions: 1,
        archivedQuestions: 1,
        legacyQuestions: 1,
      },
    },
  ])
    .option({
      maxTimeMS: QUERY_TIMEOUT,
    })
    .exec();

  const row = results[0];

  return {
    totalQuestions:
      row?.totalQuestions ?? 0,

    publishedQuestions:
      row?.publishedQuestions ?? 0,

    draftQuestions:
      row?.draftQuestions ?? 0,

    archivedQuestions:
      row?.archivedQuestions ?? 0,

    legacyQuestions:
      row?.legacyQuestions ?? 0,

    totalStudents: null,
    activeStudents: null,
    submissionsToday: null,
    completedToday: null,
    attendanceToday: null,
    averageProgress: null,
    totalSubmissions: null,
    passedSubmissions: null,
    pendingSubmissions: null,
  };
}

async function getPlanStatistics(
  Question: Model<CodingQuestionRecord>,
) {
  const records = await Question.aggregate<{
    _id: {
      durationDays: number;
      status: string;
    };
    count: number;
  }>([
    {
      $match: {
        durationDays: {
          $in: [
            30,
            90,
            180,
          ],
        },
      },
    },

    {
      $match: {
        $or: [
          {
            planCode: {
              $exists: false,
            },
          },
          {
            planCode: null,
          },
          {
            planCode: "",
          },
          {
            planCode: "ONE_MONTH",
            durationDays: 30,
          },
          {
            planCode: "THREE_MONTHS",
            durationDays: 90,
          },
          {
            planCode: "SIX_MONTHS",
            durationDays: 180,
          },
        ],
      },
    },

    {
      $group: {
        _id: {
          durationDays: "$durationDays",
          status: "$status",
        },

        count: {
          $sum: 1,
        },
      },
    },
  ])
    .option({
      maxTimeMS: QUERY_TIMEOUT,
    })
    .exec();

  return Object.values(PLAN_CONFIG).map(
    (plan) => {
      const matching = records.filter(
        (row) =>
          row._id.durationDays ===
          plan.durationDays,
      );

      const totalQuestions = matching.reduce(
        (total, row) =>
          total + row.count,
        0,
      );

      const countStatus = (
        status: QuestionStatus,
      ) =>
        matching
          .filter(
            (row) =>
              row._id.status === status,
          )
          .reduce(
            (total, row) =>
              total + row.count,
            0,
          );

      return {
        planCode: plan.code,
        planName: plan.name,
        durationDays: plan.durationDays,
        durationMonths: plan.durationMonths,
        amount: plan.amount,
        currency: plan.currency,
        totalQuestions,
        draftQuestions:
          countStatus("draft"),
        publishedQuestions:
          countStatus("published"),
        archivedQuestions:
          countStatus("archived"),
        studentCount: null,
        completedStudents: null,
        averageProgress: null,
      };
    },
  );
}

async function assertQuestionSlotAvailable(
  Question: Model<CodingQuestionRecord>,
  domain: CatalogDomain,
  question: ValidatedQuestion,
): Promise<void> {
  const slotKey = createSlotKey(
    domain.key,
    question.planCode,
    question.dayNumber,
  );

  const existingSlot = await Question.exists({
    slotKey,
  })
    .maxTimeMS(QUERY_TIMEOUT)
    .exec();

  if (existingSlot) {
    throw new CodingApiError(
      409,
      "DUPLICATE_QUESTION",
      "A coding question already occupies this internship domain, plan and day.",
    );
  }

  const cursor = Question.find({
    durationDays: question.durationDays,
    dayNumber: question.dayNumber,
    status: {
      $ne: "archived",
    },
  })
    .select({
      _id: 1,
      track: 1,
      trackKey: 1,
    })
    .maxTimeMS(QUERY_TIMEOUT)
    .lean()
    .cursor({
      batchSize: 100,
    });

  let inspected = 0;

  try {
    for await (const value of cursor) {
      inspected += 1;

      if (inspected > MAX_CATALOG_RECORDS) {
        throw new CodingApiError(
          503,
          "QUESTION_SLOT_VALIDATION_LIMIT",
          "The existing question slot could not be safely validated.",
        );
      }

      const row = asRecord(value);

      const storedKey =
        safeText(row.trackKey, 180) ||
        normalizeKey(
          safeText(row.track, 180),
        );

      if (storedKey === domain.key) {
        throw new CodingApiError(
          409,
          "DUPLICATE_QUESTION",
          "A non-archived question already exists for this internship domain, plan and day.",
        );
      }
    }
  } finally {
    await cursor.close();
  }
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    const administrator =
      await requireStudentAdminPermissions(
        request,
        REQUIRED_PERMISSIONS,
      );

    const filters = parseFilters(request);

    const Question = await getQuestionModel();

    const query = buildQuestionFilter(filters);

    const sort: Record<string, 1 | -1> = {
      [filters.sortBy]: filters.sortOrder,
      _id: filters.sortOrder,
    };

    const skip =
      (filters.page - 1) * filters.limit;

    const [
      records,
      total,
      stats,
      planStatistics,
    ] = await Promise.all([
      Question.find(query)
        .select(QUESTION_PROJECTION)
        .sort(sort)
        .skip(skip)
        .limit(filters.limit)
        .maxTimeMS(QUERY_TIMEOUT)
        .lean()
        .exec(),

      Question.countDocuments(query)
        .maxTimeMS(QUERY_TIMEOUT)
        .exec(),

      getQuestionStatistics(Question),

      getPlanStatistics(Question),
    ]);

    const questions = records.map(
      serializeQuestion,
    );

    const totalPages = Math.max(
      1,
      Math.ceil(total / filters.limit),
    );

    const permissions = {
      internships:
        administrator.effectivePermissions
          .internships === true,

      manageInternshipTasks:
        administrator.effectivePermissions
          .manageInternshipTasks === true,

      reports:
        administrator.effectivePermissions
          .reports === true,

      viewAuditHistory:
        administrator.effectivePermissions
          .viewAuditHistory === true,
    };

    const capabilities =
      getCapabilities();

    const generatedAt =
      new Date().toISOString();

    return jsonResponse(
      {
        success: true,

        message:
          "Coding workspace loaded successfully.",

        data: {
          questions,

          records: questions,

          students: [],

          studentsAvailable: false,

          stats,

          statistics: stats,

          planStatistics,

          plans:
            serializePlanCatalog(),

          permissions,

          effectivePermissions:
            permissions,

          viewer: {
            id: administrator.id,

            identifier:
              administrator.identifier,

            role:
              administrator.adminRole,

            mainAdminApproved:
              administrator.mainAdminApproved,

            permissions,

            effectivePermissions:
              permissions,

            canManageCoding:
              permissions.internships &&
              permissions.manageInternshipTasks,

            canCreateQuestion:
              permissions.internships &&
              permissions.manageInternshipTasks,

            canExportReports:
              permissions.reports,
          },

          pagination: {
            page: filters.page,

            limit: filters.limit,

            total,

            totalPages,

            hasMore:
              filters.page < totalPages,

            hasNextPage:
              filters.page < totalPages,

            hasPreviousPage:
              filters.page > 1,
          },

          total,

          page: filters.page,

          limit: filters.limit,

          totalPages,

          filters: {
            search: filters.search,

            track: filters.track,

            domain: filters.track,

            difficulty:
              filters.difficulty,

            status: filters.status,

            planCode: filters.planCode,

            durationDays:
              filters.durationDays,

            dayNumber:
              filters.dayNumber,

            language:
              filters.language,

            sortBy: filters.sortBy,

            sortOrder:
              filters.sortOrder === 1
                ? "asc"
                : "desc",
          },

          capabilities,

          unavailableData:
            getUnavailableData(),

          policy: {
            timezone: "Asia/Kolkata",

            supportedDurations: [
              30,
              90,
              180,
            ],

            supportedLanguages:
              LANGUAGES,

            supportedDifficulties:
              DIFFICULTIES,

            questionStatuses:
              QUESTION_STATUSES,

            defaultQuestionStatus:
              "draft",

            maximumPoints: 1000,

            minimumPoints: 1,

            requiresMainAdminApproval:
              true,

            requiresVerifiedPaymentForStudent:
              true,

            requiresOperationsApprovalForStudent:
              true,

            requiresActiveInternshipForStudent:
              true,

            requiresActiveDashboardForStudent:
              true,

            studentEligibilityEnforcedByThisEndpoint:
              false,
          },

          generatedAt,
        },

        capabilities,

        requestId,
      },
      200,
      requestId,
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "GET",
    );
  }
}

export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    assertRequestOrigin(request);

    const administrator =
      await requireStudentAdminPermissions(
        request,
        REQUIRED_PERMISSIONS,
      );

    const body = await readJson(request);

    assertAllowedFields(
      body,
      new Set([
        "action",
        "question",
      ]),
    );

    if (
      body.action !== "create-question"
    ) {
      throw new CodingApiError(
        400,
        "INVALID_ACTION",
        "Only the create-question action is supported.",
      );
    }

    if (!isRecord(body.question)) {
      throw new CodingApiError(
        400,
        "INVALID_QUESTION",
        "A valid question object is required.",
      );
    }

    const question = validateQuestion(
      body.question,
    );

    const domain =
      await validateCatalogEligibility(
        question.track,
        question.planCode,
      );

    const Question =
      await getQuestionModel();

    await ensureUniqueSlotIndex(
      Question,
    );

    await assertQuestionSlotAvailable(
      Question,
      domain,
      question,
    );

    const slotKey = createSlotKey(
      domain.key,
      question.planCode,
      question.dayNumber,
    );

    const administratorId = validateText(
      administrator.adminId ||
        administrator.id,
      "Administrator identifier",
      {
        required: true,
        max: 150,
        singleLine: true,
      },
    );

    const created = await Question.create({
      title: question.title,

      track: domain.name,

      trackKey: domain.key,

      topic: question.topic,

      difficulty: question.difficulty,

      language: question.language,

      planCode: question.planCode,

      durationDays:
        question.durationDays,

      dayNumber:
        question.dayNumber,

      points:
        question.points,

      problemStatement:
        question.problemStatement,

      inputFormat:
        question.inputFormat,

      outputFormat:
        question.outputFormat,

      constraints:
        question.constraints,

      sampleInput:
        question.sampleInput,

      sampleOutput:
        question.sampleOutput,

      explanation:
        question.explanation,

      status: "draft",

      slotKey,

      schemaVersion: 2,

      createdBy:
        administratorId,

      updatedBy:
        administratorId,

      publishedAt: null,

      archivedAt: null,
    });

    const serialized = serializeQuestion(
      created.toObject(),
    );

    const plan =
      PLAN_CONFIG[question.planCode];

    return jsonResponse(
      {
        success: true,

        message:
          "Coding question saved as draft successfully.",

        data: {
          question: serialized,

          plan: {
            code: plan.code,

            name: plan.name,

            durationDays:
              plan.durationDays,

            durationMonths:
              plan.durationMonths,

            amount:
              plan.amount,

            amountInPaise:
              plan.amountInPaise,

            currency:
              plan.currency,
          },

          domain: {
            name: domain.name,

            key: domain.key,
          },

          schedule: {
            dayNumber:
              question.dayNumber,

            minimumDay: 1,

            maximumDay:
              plan.durationDays,

            timezone:
              "Asia/Kolkata",
          },

          publication: {
            status: "draft",

            published: false,

            assignedToStudents: false,

            studentDashboardSynchronized:
              false,
          },

          generatedAt:
            new Date().toISOString(),
        },

        requestId,
      },
      201,
      requestId,
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "POST",
    );
  }
}

function methodNotAllowed(): NextResponse {
  const requestId = randomUUID();

  const response = fail(
    requestId,
    405,
    "METHOD_NOT_ALLOWED",
    "The requested method is not supported by the coding management endpoint.",
  );

  response.headers.set(
    "Allow",
    "GET, POST, OPTIONS",
  );

  return response;
}

export async function PUT(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PATCH(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function HEAD(): Promise<NextResponse> {
  const response = new NextResponse(
    null,
    {
      status: 405,
      headers: {
        Allow: "GET, POST, OPTIONS",
      },
    },
  );

  return applyHeaders(
    response,
    randomUUID(),
  );
}

export async function OPTIONS(): Promise<NextResponse> {
  const response = new NextResponse(
    null,
    {
      status: 204,
      headers: {
        Allow: "GET, POST, OPTIONS",
      },
    },
  );

  return applyHeaders(
    response,
    randomUUID(),
  );
}