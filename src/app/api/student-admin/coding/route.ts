import { codingPdf, prepareCodingPdf, privatePdf } from "@/lib/private-assignment";
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { type Connection, type Model } from "mongoose";
import { getCodingQuestionModel, type CodingQuestionDocument } from "@/models/CodingQuestion";
import { getCodingSubmissionModel } from "@/models/CodingSubmission";
import connectDB from "@/lib/db";
import Internship, { INTERNSHIP_PLAN_PRICES, catalogDurationDays } from "@/models/Internship";
import {
  requireStudentAdminPermissions,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
} from "@/lib/student-admin-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_PAGE = 10000;
const MAX_BODY_BYTES = 4358144;
const QUERY_TIMEOUT = 15000;
const MAX_SEARCH_LENGTH = 120;
const MAX_CATALOG_RECORDS = 10000;
const REQUIRED_PERMISSIONS = [
  "internships",
  "manageInternshipCoding",
] as const;
const PLAN_CONFIG = {
  ONE_MONTH: {
    code: "ONE_MONTH",
    name: "1 Month",
    durationDays: 30,
    durationMonths: 1,
    amount: INTERNSHIP_PLAN_PRICES.ONE_MONTH,
    amountInPaise: INTERNSHIP_PLAN_PRICES.ONE_MONTH * 100,
    currency: "INR",
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    name: "3 Months",
    durationDays: 90,
    durationMonths: 3,
    amount: INTERNSHIP_PLAN_PRICES.THREE_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES.THREE_MONTHS * 100,
    currency: "INR",
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    name: "6 Months",
    durationDays: 180,
    durationMonths: 6,
    amount: INTERNSHIP_PLAN_PRICES.SIX_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES.SIX_MONTHS * 100,
    currency: "INR",
  },
} as const;
type PlanCode = keyof typeof PLAN_CONFIG;
type Plan = (typeof PLAN_CONFIG)[PlanCode];
type Difficulty = "easy" | "medium" | "hard";
type QuestionStatus = "draft" | "published" | "archived";
type JsonRecord = Record<string, unknown>;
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
  "testCases",
  "starterCode",
  "estimatedMinutes",
  "maxAttempts",
  "allowResubmission",
  "scheduleScope",
  "timeLimitMs",
  "memoryLimitMb",
]);
const QUESTION_PROJECTION = {
  _id: 1,
  "document.fileName": 1,
  scheduleScope: 1,
  domainKey: 1,
  timeLimitMs: 1,
  memoryLimitMb: 1,
  title: 1,
  track: 1,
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
  questionCode: 1,
  version: 1,
  estimatedMinutes: 1,
  starterCode: 1,
  maxAttempts: 1,
  allowResubmission: 1,
} as const;
type CodingQuestionRecord = CodingQuestionDocument;
interface ValidatedQuestion {
  title: string;
  track: string;
  topic: string;
  difficulty: Difficulty;
  language: (typeof LANGUAGES)[number];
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
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  response.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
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
async function getQuestionModel() {
  const model = await getCodingQuestionModel();
  if (model.db.readyState !== 1) throw new CodingApiError(503, "DATABASE_UNAVAILABLE", "Coding database unavailable.");
  return model;
}
async function authorize(request: NextRequest, publication = false, evaluation = false) {
  const administrator = await requireStudentAdminPermissions(request, REQUIRED_PERMISSIONS);
  if (administrator.mainAdminApproved !== true || (publication && administrator.effectivePermissions.settings !== true) || (evaluation && administrator.effectivePermissions.evaluateInternshipCoding !== true)) throw new CodingApiError(403, "APPROVAL_REQUIRED", "Main Admin approval and required permissions are necessary.");
  return administrator;
}
function attemptPolicy(input: JsonRecord) {
  const allowResubmission = input.allowResubmission === undefined ? true : input.allowResubmission;
  if (typeof allowResubmission !== "boolean") throw new CodingApiError(422, "INVALID_POLICY", "Invalid resubmission policy.");
  const maxAttempts = input.maxAttempts === undefined ? (allowResubmission ? 0 : 1) : validateInteger(input.maxAttempts, "Maximum attempts", 0, 100);
  if (!allowResubmission && maxAttempts !== 1) throw new CodingApiError(422, "INVALID_POLICY", "Disabled resubmission requires one attempt.");
  return { allowResubmission, maxAttempts, estimatedMinutes: input.estimatedMinutes === undefined ? 30 : validateInteger(input.estimatedMinutes, "Estimated minutes", 1, 1440) };
}
async function ensureUniqueSlotIndex(Question: Model<CodingQuestionRecord>): Promise<void> {
  const connection = Question.db;
  let promise = indexPromises.get(connection);
  if (!promise) {
    promise = (async () => {
      await Question.createIndexes();
      await Question.collection.createIndex({ domainKey: 1, dayNumber: 1 }, { name: "uniq_shared_coding_slot", unique: true, partialFilterExpression: { scheduleScope: "shared", status: { $in: ["draft", "published"] } } });
    })();
    indexPromises.set(connection, promise);
  }
  try { await promise; } catch {
    indexPromises.delete(connection);
    throw new CodingApiError(503, "QUESTION_INDEX_UNAVAILABLE", "Resolve existing duplicate slots before modifying questions.");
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
  if (fetchSite === "cross-site" || fetchSite === "same-site") {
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
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") throw new CodingApiError(415, "UNSUPPORTED_ENCODING", "Unsupported request encoding.");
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
  if (contentLength !== null && Number(contentLength) !== totalBytes) throw new CodingApiError(400, "LENGTH_MISMATCH", "Request length does not match.");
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
  if (durationDays !== null && !getPlanByDays(durationDays)) throw new CodingApiError(400, "INVALID_DURATION", "Duration must be 30, 90 or 180 days.");
  const maximumDay = planCode
    ? PLAN_CONFIG[planCode].durationDays
    : durationDays ?? 180;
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
      track: exactRegex(filters.track),
    });
  }
  const requestedDays = filters.planCode ? PLAN_CONFIG[filters.planCode].durationDays : filters.durationDays;
  if (requestedDays !== null) {
    conditions.push({ $or: [
      { scheduleScope: "shared", dayNumber: { $lte: requestedDays } },
      { scheduleScope: { $ne: "shared" }, durationDays: requestedDays },
    ] });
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
        "duration",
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
    const plan = getPlan(row.planCode);
    if (
      !name ||
      !plan || catalogDurationDays(row) !== plan.durationDays || row.durationMonths !== plan.durationMonths || row.price !== plan.amount || row.priceInPaise !== plan.amountInPaise || row.currency !== "INR" ||
      safeText(row.status, 30).toLowerCase() !== "active"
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
  planCode?: PlanCode,
  day = 1,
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
  if (![...domain.plans].some(code => (!planCode || code === planCode) && PLAN_CONFIG[code].durationDays >= day)) {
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
      max: 150,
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
    input.durationDays ?? 180,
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
    input.points ?? 0,
    "Maximum points",
    0,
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
      max: 5000,
      preserveWhitespace: true,
    },
  );
  const sampleOutput = validateText(
    input.sampleOutput,
    "Expected output",
    {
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
function validateTestCases(value: unknown, maximum: number) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 200) throw new CodingApiError(422, "INVALID_TEST_CASES", "Provide at most 200 test cases.");
  const seen = new Set<string>();
  let total = 0;
  return value.map(item => {
    if (!isRecord(item)) throw new CodingApiError(422, "INVALID_TEST_CASE", "Invalid test case.");
    assertAllowedFields(item, new Set(["input", "expectedOutput", "isHidden", "points", "explanation"]));
    const input = validateText(item.input, "Test input", { required: true, max: 20000, preserveWhitespace: true });
    const expectedOutput = validateText(item.expectedOutput, "Expected output", { required: true, max: 20000, preserveWhitespace: true });
    if (seen.has(input) || typeof item.isHidden !== "boolean") throw new CodingApiError(422, "INVALID_TEST_CASE", "Duplicate input or invalid visibility.");
    seen.add(input);
    const points = validateInteger(item.points, "Test points", 1, maximum);
    total += points;
    if (total > maximum) throw new CodingApiError(422, "INVALID_TEST_POINTS", "Test points exceed question points.");
    return { input, expectedOutput, isHidden: item.isHidden, points, explanation: validateText(item.explanation, "Test explanation", { max: 2000 }) };
  });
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
    pdfName: safeText(asRecord(row.document).fileName, 180),
    scheduleScope: row.scheduleScope === "shared" ? "shared" : "plan",
    domainKey: safeText(row.domainKey, 150),
    timeLimitMs: integerValue(row.timeLimitMs) ?? 2000,
    memoryLimitMb: integerValue(row.memoryLimitMb) ?? 128,
    questionCode: safeText(row.questionCode, 80),
    version: integerValue(row.version),
    starterCode: safeText(row.starterCode, 20000, true),
    estimatedMinutes: integerValue(row.estimatedMinutes),
    maxAttempts: integerValue(row.maxAttempts),
    allowResubmission: row.allowResubmission === true,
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
      !row.questionCode || !row.planCode,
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
    questionPublication: true,
    questionEditing: true,
    questionArchiving: true,
    hiddenTestCases: false,
    manualReview: false,
    automaticEvaluation: false,
    secureCodeExecution: false,
    studentAnalyticsAvailable: false,
    studentSubmissionIntegration: true,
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
      available: true,
      reason: "Submission review is available through the submissions view.",
    },
    attendance: {
      available: false,
      reason:
        "Attendance records are not connected to this endpoint.",
    },
    studentDashboard: {
      available: false,
      reason:
        "Published challenges require the student coding endpoint to enforce enrollment and daily unlock rules.",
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
                $eq: [
                  {
                    $ifNull: [
                      "$questionCode",
                      "",
                    ],
                  },
                  "",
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
      scope?: string;
      day?: number;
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
          scope: "$scheduleScope",
          day: "$dayNumber",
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
          row._id.scope === "shared" ? (row._id.day ?? 181) <= plan.durationDays : row._id.durationDays === plan.durationDays,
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
function validateLanguageForDomain(domain: CatalogDomain, language: string): void {
  const key = domain.key;
  const allowed = /full stack|fullstack|mern/.test(key) ? ["JavaScript", "TypeScript", "SQL", ...(/java/.test(key) ? ["Java"] : [])]
    : /java/.test(key) ? ["Java", "SQL"]
    : /python|data science|machine learning|artificial intelligence|data analy/.test(key) ? ["Python", "SQL"]
    : /backend|back end|software/.test(key) ? [...LANGUAGES]
    : [];
  if (!allowed.includes(language)) throw new CodingApiError(422, "DOMAIN_LANGUAGE_NOT_ALLOWED", "Language is not configured for this internship domain.");
}
function applyPdfFields(input: JsonRecord, title: string) {
  if (!input.title) input.title = title;
  input.topic = "Coding challenge";
  input.difficulty ??= "easy";
  input.problemStatement = "Follow the attached coding problem PDF for all requirements.";
  input.points ??= 0;
}
function assertManualPolicy(input: JsonRecord): void {
  if ((input.scheduleScope !== undefined && input.scheduleScope !== "shared") || (input.points !== undefined && input.points !== 0) || (input.testCases !== undefined && (!Array.isArray(input.testCases) || input.testCases.length !== 0)) || (input.allowResubmission !== undefined && input.allowResubmission !== true) || (input.maxAttempts !== undefined && input.maxAttempts !== 0)) throw new CodingApiError(422, "MANUAL_POLICY_REQUIRED", "Shared daily coding challenges require manual review, zero points and unlimited resubmissions.");
  const plan = input.planCode === undefined ? null : getPlan(input.planCode);
  if ((input.planCode !== undefined && !plan) || (input.durationDays !== undefined && !getPlanByDays(input.durationDays)) || (plan && input.durationDays !== undefined && plan.durationDays !== input.durationDays)) throw new CodingApiError(422, "INVALID_PLAN", "Invalid plan or duration.");
}
function executionPolicy(input: JsonRecord) {
  return {
    timeLimitMs: validateInteger(input.timeLimitMs ?? 2000, "Time limit", 100, 10000),
    memoryLimitMb: validateInteger(input.memoryLimitMb ?? 128, "Memory limit", 32, 512),
  };
}
async function assertQuestionSlotAvailable(Question: Model<CodingQuestionRecord>, domain: CatalogDomain, question: ValidatedQuestion): Promise<void> {
  const existing = await Question.exists({ $or: [{ domainKey: domain.key }, { track: exactRegex(domain.name) }], dayNumber: question.dayNumber, status: { $in: ["draft", "published"] } }).maxTimeMS(QUERY_TIMEOUT);
  if (existing) throw new CodingApiError(409, "DUPLICATE_QUESTION", "A shared challenge already exists for this domain and day.");
}
export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    const administrator =
      await authorize(request);
    if (["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "")) throw new CodingApiError(403, "INVALID_ORIGIN", "Cross-site requests are not allowed.");
    if (request.nextUrl.searchParams.get("view") === "pdf") {
      const id = request.nextUrl.searchParams.get("id");
      if (!id || !/^[a-f0-9]{24}$/i.test(id)) throw new CodingApiError(400,"INVALID_ID","Invalid problem.");
      const Question = await getQuestionModel();
      const row = await Question.findById(id).select("+document").maxTimeMS(QUERY_TIMEOUT).exec();
      const bytes = await codingPdf(Question.db,row?.document);
      if (!bytes) throw new CodingApiError(404,"PDF_UNAVAILABLE","Problem PDF unavailable.");
      return privatePdf(bytes);
    }
    if (request.nextUrl.searchParams.get("view") === "submissions") {
      if (!administrator.effectivePermissions.evaluateInternshipCoding) throw new CodingApiError(403,"PERMISSION_DENIED","Coding review permission required.");
      const params = request.nextUrl.searchParams;
      for (const key of params.keys()) if (!["view", "page", "limit", "id"].includes(key) || params.getAll(key).length !== 1) throw new CodingApiError(400, "INVALID_QUERY", "Invalid submission query.");
      const Submission = await getCodingSubmissionModel();
      const id = params.get("id");
      const page = queryInteger(params.get("page"), "Page", 1, MAX_PAGE, 1);
      const limit = queryInteger(params.get("limit"), "Limit", 1, MAX_LIMIT, DEFAULT_LIMIT);
      const projection = "totalTestCases maxScore submissionId studentName dashboardStudentId questionId questionTitle dayNumber track language attemptNumber status evaluationStatus reviewStatus reviewNotes reviewedAt submittedAt isLatestAttempt passedTestCases";
      let data: unknown;
      if (id) {
        if (!/^[a-f0-9]{24}$/i.test(id)) throw new CodingApiError(422, "INVALID_ID", "Invalid submission ID.");
        const record = await Submission.findById(id).select(projection + " studentOperationsId +sourceCode").maxTimeMS(QUERY_TIMEOUT).lean().exec();
        if (!record) throw new CodingApiError(404, "SUBMISSION_NOT_FOUND", "Submission not found.");
        const Question=await getQuestionModel();
        const [question,history]=await Promise.all([
          Question.findById(record.questionId).select("+document").maxTimeMS(QUERY_TIMEOUT).lean().exec(),
          Submission.find({questionId:record.questionId,studentOperationsId:record.studentOperationsId}).select("attemptNumber reviewStatus reviewNotes submittedAt").sort({attemptNumber:-1}).limit(50).maxTimeMS(QUERY_TIMEOUT).lean().exec()
        ]);
        const detail:JsonRecord={...record};
        delete detail.studentOperationsId;
        data = { submission: {...detail,hasPdf:!!question?.document,history} };
      } else {
        const filter = { isLatestAttempt: true };
        const [records, total] = await Promise.all([
          Submission.find(filter).select(projection).sort({ submittedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).lean().exec(),
          Submission.countDocuments(filter).maxTimeMS(QUERY_TIMEOUT).exec(),
        ]);
        data = { submissions: records, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
      }
      const current = await authorize(request);
      if (current.id !== administrator.id || current.permissionsVersion !== administrator.permissionsVersion || current.sessionVersion !== administrator.sessionVersion) throw new CodingApiError(403, "IDENTITY_CHANGED", "Administrator session changed.");
      return jsonResponse({ success: true, data, requestId }, 200, requestId);
    }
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
    const domains = await loadCatalogDomains();
    const currentAdministrator = await authorize(request);
    if (currentAdministrator.id !== administrator.id || currentAdministrator.permissionsVersion !== administrator.permissionsVersion || currentAdministrator.sessionVersion !== administrator.sessionVersion) throw new CodingApiError(403, "IDENTITY_CHANGED", "Administrator session changed.");
    const questions = records.map(
      serializeQuestion,
    );
    const totalPages = Math.max(
      1,
      Math.ceil(total / filters.limit),
    );
    const permissions = {
      internships:
        currentAdministrator.effectivePermissions
          .internships === true,
      manageInternshipCoding:
        currentAdministrator.effectivePermissions
          .manageInternshipCoding === true,
      evaluateInternshipCoding: currentAdministrator.effectivePermissions.evaluateInternshipCoding === true,
      settings: currentAdministrator.effectivePermissions.settings === true,
      reports:
        currentAdministrator.effectivePermissions
          .reports === true,
      viewAuditHistory:
        currentAdministrator.effectivePermissions
          .viewAuditHistory === true,
    };
    const capabilities = { ...getCapabilities(), manualReview: currentAdministrator.effectivePermissions.evaluateInternshipCoding === true, questionPublication: currentAdministrator.effectivePermissions.settings === true, questionArchiving: currentAdministrator.effectivePermissions.settings === true };
    const generatedAt =
      new Date().toISOString();
    return jsonResponse(
      {
        success: true,
        message:
          "Coding workspace loaded successfully.",
        data: {
          questions,
          domains: domains.map(domain => ({ name: domain.name, key: domain.key, eligiblePlanCodes: Array.from(domain.plans) })),
          domainNames: domains.map(domain => domain.name),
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
              permissions.manageInternshipCoding,
            canCreateQuestion:
              permissions.internships &&
              permissions.manageInternshipCoding,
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
            maximumPoints: 0,
            minimumPoints: 0,
            reviewMode: "manual",
            scheduleScope: "shared",
            requiredDailyChallenges: { ONE_MONTH: 30, THREE_MONTHS: 90, SIX_MONTHS: 180 },
            automaticProgressSynchronization: false,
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
    if (request.nextUrl.searchParams.size) throw new CodingApiError(400, "INVALID_QUERY", "Mutation requests do not accept query parameters.");
    const administrator =
      await authorize(request);
    const body = await readJson(request);
    assertAllowedFields(
      body,
      new Set([
        "action",
        "question", "pdfUpload",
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
    const upload = await prepareCodingPdf(body.pdfUpload);
    if (!upload) throw new CodingApiError(422,"INVALID_PDF","Select a readable PDF up to 3 MiB.");
    applyPdfFields(body.question, upload.title);
    assertManualPolicy(body.question);
    const question = validateQuestion(
      { ...body.question, durationDays: 180, planCode: "SIX_MONTHS" },
    );
    const domain =
      await validateCatalogEligibility(
        question.track, undefined, question.dayNumber,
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
    await validateCatalogEligibility(domain.name);
    validateLanguageForDomain(domain, question.language);
    const currentAdministrator = await authorize(request);
    if (currentAdministrator.id !== administrator.id || currentAdministrator.permissionsVersion !== administrator.permissionsVersion || currentAdministrator.sessionVersion !== administrator.sessionVersion) throw new CodingApiError(403, "IDENTITY_CHANGED", "Administrator session changed.");
    const administratorId = validateText(
      administrator.id,
      "Administrator identifier",
      {
        required: true,
        max: 100,
        singleLine: true,
      },
    );
    await upload.store(Question.db);
    const created = await Question.create({
      document: upload.metadata,
      scheduleScope: "shared",
      domainKey: domain.key,
      ...executionPolicy(body.question),
      title: question.title,
      track: domain.name,
      topic: question.topic,
      difficulty: question.difficulty,
      language: question.language,
      planCode: question.planCode,
      durationDays:
        question.durationDays,
      dayNumber:
        question.dayNumber,
      points: 0,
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
      testCases: [],
      starterCode: validateText(body.question.starterCode, "Starter code", { max: 20000, preserveWhitespace: true }),
      ...attemptPolicy(body.question),
      allowResubmission: true,
      maxAttempts: 0,
      status: "draft",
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
    "GET, POST, PATCH, OPTIONS",
  );
  return response;
}
export async function PUT(): Promise<NextResponse> {
  return methodNotAllowed();
}
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertRequestOrigin(request);
    if (request.nextUrl.searchParams.size) throw new CodingApiError(400, "INVALID_QUERY", "Mutation requests do not accept query parameters.");
    const administrator = await authorize(request);
    const body = await readJson(request);
    if (body.action === "review-submission") {
      await authorize(request, false, true);
      assertAllowedFields(body, new Set(["action", "id", "decision", "reason"]));
      if (typeof body.id !== "string" || !/^[a-f0-9]{24}$/i.test(body.id)) throw new CodingApiError(422, "INVALID_ID", "Invalid submission ID.");
      if (body.decision !== "approved" && body.decision !== "rejected") throw new CodingApiError(422, "INVALID_DECISION", "Invalid review decision.");
      const reason = validateText(body.reason, "Review reason", { required: body.decision === "rejected", max: 5000 });
      const Submission = await getCodingSubmissionModel();
      const doc = await Submission.findById(body.id).select("+testResults +sourceCode +sourceCodeHash +idempotencyKey").maxTimeMS(QUERY_TIMEOUT).exec();
      if (!doc) throw new CodingApiError(404, "SUBMISSION_NOT_FOUND", "Submission not found.");
      const manual = doc.totalTestCases === 0 && doc.maxScore === 0;
      const eligible = manual
        ? doc.status === "submitted" && doc.evaluationStatus === "pending"
        : ["completed", "failed"].includes(doc.evaluationStatus);
      if (!doc.isLatestAttempt || doc.reviewStatus !== "not-reviewed" || !eligible) throw new CodingApiError(409, "REVIEW_UNAVAILABLE", "Only current eligible submissions awaiting review can be reviewed.");
      if (!manual && body.decision === "approved" && doc.status !== "accepted") throw new CodingApiError(422, "TESTS_NOT_PASSED", "Historical evaluated submissions must satisfy their original approval policy.");
      const current = await authorize(request, false, true);
      if (current.id !== administrator.id || current.permissionsVersion !== administrator.permissionsVersion || current.sessionVersion !== administrator.sessionVersion) throw new CodingApiError(403, "IDENTITY_CHANGED", "Administrator session changed.");
      doc.$where = { isLatestAttempt: true, reviewStatus: "not-reviewed", status: doc.status, evaluationStatus: doc.evaluationStatus };
      doc.reviewStatus = body.decision;
      doc.reviewNotes = reason;
      doc.reviewedBy = validateText(current.id, "Administrator identifier", { required: true, max: 100, singleLine: true });
      doc.reviewedAt = new Date();
      await doc.save();
      return jsonResponse({ success: true, data: { id: String(doc._id), reviewStatus: doc.reviewStatus, reviewedAt: doc.reviewedAt }, requestId }, 200, requestId);
    }
    assertAllowedFields(body, new Set(["action", "id", "expectedVersion", "question", "pdfUpload"]));
    if (typeof body.id !== "string" || !/^[a-f0-9]{24}$/i.test(body.id)) throw new CodingApiError(422, "INVALID_ID", "Invalid question ID.");
    const expectedVersion = validateInteger(body.expectedVersion, "Version", 1, 999999);
    if (body.action !== "update-question" && body.action !== "publish-question" && body.action !== "archive-question") throw new CodingApiError(400, "INVALID_ACTION", "Unsupported action.");
    const Question = await getQuestionModel();
    await ensureUniqueSlotIndex(Question);
    const doc = await Question.findById(body.id).select("+testCases +document").maxTimeMS(QUERY_TIMEOUT).exec();
    if (!doc) throw new CodingApiError(404, "QUESTION_NOT_FOUND", "Question not found.");
    if (doc.version !== expectedVersion || doc.status !== "draft") throw new CodingApiError(409, "QUESTION_LOCKED", "Only the current draft can be modified.");
    const actor = validateText(administrator.id, "Administrator identifier", { required: true, max: 100, singleLine: true });
    if (body.action === "update-question") {
      if (!isRecord(body.question)) throw new CodingApiError(422, "INVALID_QUESTION", "Question object required.");
      const upload = await prepareCodingPdf(body.pdfUpload);
      if (body.pdfUpload !== undefined && (!upload || doc.scheduleScope !== "shared")) throw new CodingApiError(422,"INVALID_PDF","Invalid problem PDF.");
      if (upload || doc.document) applyPdfFields(body.question, upload?.title ?? doc.title);
      if (doc.scheduleScope === "shared") assertManualPolicy(body.question);
      const updated = validateQuestion(doc.scheduleScope === "shared" ? { ...body.question, durationDays: 180, planCode: "SIX_MONTHS" } : body.question);
      if (normalizeKey(updated.track) !== normalizeKey(doc.track) || updated.durationDays !== doc.durationDays || updated.dayNumber !== doc.dayNumber) throw new CodingApiError(409, "IMMUTABLE_SLOT", "Question schedule cannot be changed.");
      const domain = await validateCatalogEligibility(doc.track, doc.scheduleScope === "shared" ? undefined : updated.planCode, doc.dayNumber);
      validateLanguageForDomain(domain, updated.language);
      if (upload) { await upload.store(Question.db); doc.set("document",upload.metadata); }
      doc.set(executionPolicy({ timeLimitMs: doc.timeLimitMs, memoryLimitMb: doc.memoryLimitMb, ...body.question }));
      doc.set({ ...updated, track: doc.track, ...attemptPolicy({ allowResubmission: doc.allowResubmission, maxAttempts: doc.maxAttempts, estimatedMinutes: doc.estimatedMinutes, ...body.question }) });
      if (doc.scheduleScope === "shared") {
        doc.set({ points: 0, testCases: [], allowResubmission: true, maxAttempts: 0 });
      } else if (body.question.testCases !== undefined) {
        doc.set("testCases", validateTestCases(body.question.testCases, updated.points));
      }
      if (body.question.starterCode !== undefined) doc.set("starterCode", validateText(body.question.starterCode, "Starter code", { max: 20000, preserveWhitespace: true }));
    } else {
      if (body.pdfUpload !== undefined) throw new CodingApiError(400,"INVALID_ACTION","Only drafts accept PDF changes.");
      if (body.question !== undefined) throw new CodingApiError(400, "UNSUPPORTED_FIELDS", "Question content is not allowed for this action.");
      if (body.action === "publish-question") {
        const plan = getPlanByDays(doc.durationDays);
        if (!plan || doc.planCode !== plan.code) throw new CodingApiError(422, "INVALID_PLAN", "Canonical plan required.");
        const domain = await validateCatalogEligibility(doc.track, doc.scheduleScope === "shared" ? undefined : plan.code, doc.dayNumber);
        if (doc.scheduleScope !== "shared") throw new CodingApiError(409, "LEGACY_QUESTION", "Create a shared daily challenge for the new curriculum.");
        if (doc.domainKey !== domain.key || !Number.isSafeInteger(doc.dayNumber) || doc.dayNumber < 1 || doc.dayNumber > 180) throw new CodingApiError(422, "INVALID_SLOT", "Invalid shared curriculum slot.");
        validateLanguageForDomain(domain, doc.language);
        if (doc.scheduleScope === "shared") doc.set({ points: 0, testCases: [], allowResubmission: true, maxAttempts: 0 });
        if (doc.document && !await codingPdf(Question.db,doc.document)) throw new CodingApiError(409,"PDF_UNAVAILABLE","Replace the unavailable PDF.");
        doc.status = "published";
        doc.publishedBy = actor;
        doc.publishedAt = new Date();
      } else {
        doc.status = "archived";
        doc.archivedAt = new Date();
      }
    }
    doc.$where = { version: expectedVersion, status: "draft" };
    doc.updatedBy = actor;
    doc.version = expectedVersion + 1;
    await doc.validate();
    const current = await authorize(request, body.action !== "update-question");
    if (current.id !== administrator.id || current.permissionsVersion !== administrator.permissionsVersion || current.sessionVersion !== administrator.sessionVersion) throw new CodingApiError(403, "IDENTITY_CHANGED", "Administrator session changed.");
    await doc.save();
    return jsonResponse({ success: true, message: "Question updated successfully.", data: { question: serializeQuestion(doc.toObject()) }, requestId }, 200, requestId);
  } catch (error) {
    if (error instanceof Error && ["VersionError", "DocumentNotFoundError"].includes(error.name)) return fail(requestId, 409, "VERSION_CONFLICT", "Question changed. Reload and retry.");
    return handleError(error, requestId, "PATCH");
  }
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
        Allow: "GET, POST, PATCH, OPTIONS",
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
        Allow: "GET, POST, PATCH, OPTIONS",
      },
    },
  );
  return applyHeaders(
    response,
    randomUUID(),
  );
}