import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/db";
import { releaseWeeklyAssessmentResult, finalizeExpiredWeeklyAssessments, WeeklyAssessmentServiceError } from "@/services/weekly-assessment.service";
import InternshipModel from "@/models/Internship";
import {
  requireStudentAdminPermissions,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
} from "@/lib/student-admin-auth";
import {
  getWeeklyAssessmentModel,
  normalizeWeeklyAssessmentDomain,
  normalizeWeeklyAssessmentPlanCode,
  getWeeklyAssessmentEligiblePlans,
  getWeeklyAssessmentAvailability,
  WEEKLY_ASSESSMENT_LIMITS,
  WEEKLY_ASSESSMENT_PLAN_CODES,
  WEEKLY_ASSESSMENT_PLAN_CONFIG,
  WEEKLY_ASSESSMENT_SECURITY_POLICY,
  WEEKLY_ASSESSMENT_STATUSES,
  type WeeklyAssessmentStatus,
  type WeeklyAssessmentPlanCode,
} from "@/models/WeeklyAssessment";
import {
  getWeeklyAssessmentAttemptModel,
  listWeeklyAssessmentAttemptsForAdmin,
  serializeWeeklyAssessmentAttemptForAdmin,
  WeeklyAssessmentAttemptError,
  WEEKLY_ASSESSMENT_ATTEMPT_STATUSES,
  type WeeklyAssessmentAttemptStatus,
} from "@/models/WeeklyAssessmentAttempt";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MAX_BODY_BYTES = 512 * 1024;
const MAX_PAGE = 10000;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 25;
const MAX_SEARCH_LENGTH = 120;
const QUERY_TIMEOUT_MS = 15000;
type AnyRecord = Record<string, unknown>;
type AuthenticatedAdmin = Awaited<
  ReturnType<typeof requireStudentAdminPermissions>
>;
class RouteError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(
    message: string,
    status = 400,
    code = "INVALID_REQUEST",
  ) {
    super(message);
    this.name = "RouteError";
    this.status = status;
    this.code = code;
  }
}
function isRecord(value: unknown): value is AnyRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}
function text(
  value: unknown,
  maximum: number,
  label: string,
  minimum = 0,
): string {
  if (value === undefined || value === null) {
    if (minimum === 0) {
      return "";
    }
    throw new RouteError(`${label} is required.`);
  }
  if (typeof value !== "string") {
    throw new RouteError(`${label} must be text.`);
  }
  const normalized = value.normalize("NFKC").trim();
  if (
    normalized.length < minimum ||
    normalized.length > maximum ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(normalized)
  ) {
    throw new RouteError(
      `${label} must contain between ${minimum} and ${maximum} characters.`,
    );
  }
  return normalized;
}
function integer(
  value: unknown,
  minimum: number,
  maximum: number,
  label: string,
): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" &&
          /^\d+$/.test(value.trim())
        ? Number(value)
        : NaN;
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    throw new RouteError(
      `${label} must be an integer between ${minimum} and ${maximum}.`,
    );
  }
  return parsed;
}
function queryInteger(
  value: string | null,
  fallback: number,
  maximum: number,
  label: string,
): number {
  return value === null || value === ""
    ? fallback
    : integer(value, 1, maximum, label);
}
function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function validDate(value: unknown): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}
function isoDate(value: unknown): string | null {
  return validDate(value)
    ? value.toISOString()
    : null;
}
function secure(
  response: NextResponse,
  requestId: string,
): NextResponse {
  response.headers.set(
    "Cache-Control",
    "private, no-store, no-cache, must-revalidate",
  );
  response.headers.set("CDN-Cache-Control", "no-store");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  response.headers.set("Vary", "Cookie");
  response.headers.set(
    "X-Content-Type-Options",
    "nosniff",
  );
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set(
    "Referrer-Policy",
    "no-referrer",
  );
  response.headers.set(
    "X-Robots-Tag",
    "noindex, nofollow, noarchive",
  );
  response.headers.set("X-Request-Id", requestId);
  return response;
}
function json(
  requestId: string,
  body: unknown,
  status = 200,
): NextResponse {
  return secure(
    NextResponse.json(body, { status }),
    requestId,
  );
}
function failure(
  requestId: string,
  status: number,
  code: string,
  message: string,
): NextResponse {
  return json(
    requestId,
    {
      success: false,
      code,
      message,
      requestId,
    },
    status,
  );
}
function handleError(
  error: unknown,
  requestId: string,
): NextResponse {
  if (isStudentAdminAuthError(error)) {
    return secure(
      createStudentAdminAuthErrorResponse(
        error,
        requestId,
      ),
      requestId,
    );
  }
  if (error instanceof WeeklyAssessmentAttemptError || error instanceof WeeklyAssessmentServiceError) {
    return failure(requestId, error.statusCode, error.code, error.message);
  }
  if (error instanceof RouteError) {
    return failure(
      requestId,
      error.status,
      error.code,
      error.message,
    );
  }
  if (isRecord(error)) {
    if (error.code === 11000) {
      return failure(
        requestId,
        409,
        "ASSESSMENT_ALREADY_EXISTS",
        "An assessment already exists for this domain and learning week or title.",
      );
    }
    if (
      error.name === "VersionError" ||
      error.name === "DocumentNotFoundError"
    ) {
      return failure(
        requestId,
        409,
        "ASSESSMENT_CONFLICT",
        "The assessment has changed. Refresh and try again.",
      );
    }
    if (
      error.name === "ValidationError" ||
      error.name === "CastError" ||
      error.name === "StrictModeError"
    ) {
      return failure(
        requestId,
        422,
        "ASSESSMENT_VALIDATION_FAILED",
        "The assessment contains invalid fields or does not satisfy the examination policy.",
      );
    }
    if (
      error.code === 50 ||
      error.name === "MongoServerSelectionError" ||
      error.name === "MongoNetworkError"
    ) {
      return failure(
        requestId,
        503,
        "ASSESSMENT_SERVICE_UNAVAILABLE",
        "The assessment service is temporarily unavailable.",
      );
    }
  }
  console.error(
    "[STUDENT_ADMIN_ASSESSMENTS]",
    {
      requestId,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
    },
  );
  return failure(
    requestId,
    500,
    "ASSESSMENT_INTERNAL_ERROR",
    "The assessment request could not be completed.",
  );
}
function assertSameOrigin(
  request: NextRequest,
): void {
  const origin = request.headers.get("origin");
  const fetchSite =
    request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") {
    throw new RouteError(
      "Cross-site assessment requests are not permitted.",
      403,
      "INVALID_ORIGIN",
    );
  }
  if (!origin || origin === "null") {
    throw new RouteError(
      "A valid request origin is required.",
      403,
      "INVALID_ORIGIN",
    );
  }
  const allowedOrigins = new Set<string>();
  const configuredUrls = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ];
  for (const value of configuredUrls) {
    if (!value) {
      continue;
    }
    try {
      const parsed = new URL(value);
      if (
        parsed.protocol === "https:" ||
        (
          process.env.NODE_ENV !== "production" &&
          parsed.protocol === "http:"
        )
      ) {
        allowedOrigins.add(parsed.origin);
      }
    } catch {
      continue;
    }
  }
  const requestUrl = new URL(request.url);
  if (
    process.env.NODE_ENV !== "production" &&
    [
      "localhost",
      "127.0.0.1",
      "[::1]",
    ].includes(requestUrl.hostname)
  ) {
    allowedOrigins.add(requestUrl.origin);
  }
  if (
    allowedOrigins.size === 0 &&
    process.env.NODE_ENV !== "production" &&
    requestUrl.protocol === "https:"
  ) {
    allowedOrigins.add(requestUrl.origin);
  }
  if (!allowedOrigins.has(origin)) {
    throw new RouteError(
      "The request origin is not authorized.",
      403,
      "INVALID_ORIGIN",
    );
  }
}
async function readBody(
  request: NextRequest,
): Promise<AnyRecord> {
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") throw new RouteError("Unsupported content encoding.", 415);
  const contentType = (
    request.headers.get("content-type") ?? ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    throw new RouteError(
      "Content-Type must be application/json.",
      415,
      "UNSUPPORTED_CONTENT_TYPE",
    );
  }
  const rawLength =
    request.headers.get("content-length");
  if (rawLength !== null) {
    if (!/^\d+$/.test(rawLength)) throw new RouteError("Content length is invalid.");
    const length = Number(rawLength);
    if (
      !Number.isSafeInteger(length) ||
      length < 0
    ) {
      throw new RouteError(
        "Content length is invalid.",
      );
    }
    if (length > MAX_BODY_BYTES) {
      throw new RouteError(
        "The assessment request is too large.",
        413,
        "PAYLOAD_TOO_LARGE",
      );
    }
  }
  if (!request.body) {
    throw new RouteError(
      "An assessment request body is required.",
    );
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {
    fatal: true,
  });
  let size = 0;
  let content = "";
  try {
    while (true) {
      const { done, value } =
        await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RouteError(
          "The assessment request is too large.",
          413,
          "PAYLOAD_TOO_LARGE",
        );
      }
      content += decoder.decode(value, {
        stream: true,
      });
    }
    content += decoder.decode();
    if (rawLength !== null && size !== Number(rawLength)) throw new RouteError("Content length mismatch.");
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }
    throw new RouteError(
      "The request body could not be read.",
    );
  } finally {
    reader.releaseLock();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new RouteError(
      "The request contains invalid JSON.",
    );
  }
  if (!isRecord(parsed)) {
    throw new RouteError(
      "The request must contain a JSON object.",
    );
  }
  return parsed;
}
async function authenticate(
  request: NextRequest,
): Promise<AuthenticatedAdmin> {
  const administrator = await requireStudentAdminPermissions(
    request,
    [
      "internships",
      "manageInternshipAssessments",
    ],
  );
  if (administrator.mainAdminApproved !== true) throw new RouteError("Main Admin approval is required.", 403, "MAIN_ADMIN_APPROVAL_REQUIRED");
  return administrator;
}
type ActiveDomain = {
  name: string;
  key: string;
  isActive: true;
  eligiblePlanCodes: WeeklyAssessmentPlanCode[];
};
async function getActiveMainAdminDomains(): Promise<
  ActiveDomain[]
> {
  await connectDB();
  const records = await InternshipModel.find({
    status: "active",
  })
    .select(
      "domain assessmentDomain internshipDomain track planCode status price priceInPaise durationDays durationMonths currency",
    )
    .limit(2001)
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .lean()
    .exec();
  if (records.length > 2000) throw new RouteError("Internship catalog exceeds the supported limit.", 503, "CATALOG_LIMIT");
  const domains = new Map<
    string,
    ActiveDomain
  >();
  for (const record of records) {
    const raw = record as unknown as AnyRecord;
    const planCode =
      normalizeWeeklyAssessmentPlanCode(
        raw.planCode,
      );
    if (!planCode) {
      continue;
    }
    const plan = WEEKLY_ASSESSMENT_PLAN_CONFIG[planCode];
    if (raw.price !== plan.amount || raw.priceInPaise !== plan.amountInPaise || raw.durationDays !== plan.durationDays || raw.durationMonths !== plan.durationMonths || raw.currency !== "INR") continue;
    if (typeof raw.domain !== "string" || typeof raw.assessmentDomain !== "string" || normalizeWeeklyAssessmentDomain(raw.domain) !== normalizeWeeklyAssessmentDomain(raw.assessmentDomain)) continue;
    const candidates = [raw.domain];
    for (const candidate of candidates) {
      if (
        typeof candidate !== "string" ||
        candidate.trim().length < 2 ||
        candidate.trim().length > 120
      ) {
        continue;
      }
      const name = candidate.trim();
      const key =
        normalizeWeeklyAssessmentDomain(name);
      if (!key) {
        continue;
      }
      const existing = domains.get(key);
      if (existing) {
        if (
          !existing.eligiblePlanCodes.includes(
            planCode,
          )
        ) {
          existing.eligiblePlanCodes.push(
            planCode,
          );
        }
        continue;
      }
      domains.set(key, {
        name,
        key,
        isActive: true,
        eligiblePlanCodes: [planCode],
      });
    }
  }
  return Array.from(domains.values())
    .map((domain) => ({
      ...domain,
      eligiblePlanCodes:
        WEEKLY_ASSESSMENT_PLAN_CODES.filter(
          (code) =>
            domain.eligiblePlanCodes.includes(
              code,
            ),
        ),
    }))
    .sort((a, b) =>
      a.name.localeCompare(b.name),
    );
}
function parseTopics(
  value: unknown,
): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\r?\n|,/)
      : [];
  if (
    raw.length < 1 ||
    raw.length >
      WEEKLY_ASSESSMENT_LIMITS.MAX_TOPICS
  ) {
    throw new RouteError(
      "Add between one and forty covered topics.",
    );
  }
  const topics = raw.map(
    (topic, index) =>
      text(
        topic,
        160,
        `Topic ${index + 1}`,
        2,
      ),
  );
  if (
    new Set(topics.map(normalizeText)).size !==
    topics.length
  ) {
    throw new RouteError(
      "Duplicate assessment topics are not allowed.",
    );
  }
  return topics;
}
function parsePlanCodes(domain: ActiveDomain, weekNumber: number): WeeklyAssessmentPlanCode[] {
  const plans = getWeeklyAssessmentEligiblePlans(weekNumber);
  if (!plans.some(code => domain.eligiblePlanCodes.includes(code))) {
    throw new RouteError("No active Main Admin plan supports this learning week.", 422, "PLAN_WEEK_MISMATCH");
  }
  return plans;
}
function parseStatus(
  value: unknown,
): WeeklyAssessmentStatus {
  if (value !== undefined && value !== null && typeof value !== "string") {
    throw new RouteError("Assessment status is invalid.");
  }
  const status =
    typeof value === "string"
      ? value.trim().toLowerCase()
      : "draft";
  if (
    !WEEKLY_ASSESSMENT_STATUSES.includes(
      status as WeeklyAssessmentStatus,
    )
  ) {
    throw new RouteError(
      "Assessment status is invalid.",
    );
  }
  return status as WeeklyAssessmentStatus;
}
function parseQuestionOption(
  value: unknown,
  questionNumber: number,
  optionNumber: number,
): string {
  const raw = isRecord(value)
    ? value.text ??
      value.label ??
      value.value
    : value;
  return text(
    raw,
    WEEKLY_ASSESSMENT_LIMITS.MAX_OPTION_LENGTH,
    `Question ${questionNumber}, option ${optionNumber}`,
    1,
  );
}
function parseCorrectOption(
  question: AnyRecord,
  options: string[],
  questionNumber: number,
): number {
  const direct =
    question.correctOptionIndex ??
    question.correctAnswerIndex ??
    question.answerIndex;
  if (direct !== undefined) {
    return integer(
      direct,
      0,
      3,
      `Question ${questionNumber} correct answer`,
    );
  }
  const answer =
    question.correctAnswer ??
    question.correctOption;
  if (typeof answer === "number") {
    return integer(
      answer,
      0,
      3,
      `Question ${questionNumber} correct answer`,
    );
  }
  if (typeof answer === "string") {
    const normalized = answer.trim();
    const exactMatch = options.findIndex(
      (option) =>
        normalizeText(option) ===
        normalizeText(normalized),
    );
    if (exactMatch >= 0) {
      return exactMatch;
    }
    if (/^[A-D]$/i.test(normalized)) {
      return (
        normalized.toUpperCase().charCodeAt(0) -
        65
      );
    }
    if (/^[0-3]$/.test(normalized)) {
      return Number(normalized);
    }
  }
  throw new RouteError(
    `Question ${questionNumber} requires a valid correct answer.`,
  );
}
function parseQuestions(
  value: unknown,
) {
  if (
    !Array.isArray(value) ||
    value.length !==
      WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT
  ) {
    throw new RouteError(
      "Every weekly MCQ assessment must contain exactly thirty questions.",
      422,
      "INVALID_QUESTION_COUNT",
    );
  }
  const questionIds = new Set<string>();
  const questionTexts = new Set<string>();
  return value.map((raw, index) => {
    const questionNumber = index + 1;
    if (!isRecord(raw)) {
      throw new RouteError(
        `Question ${questionNumber} is invalid.`,
      );
    }
    const question = text(
      raw.question ??
        raw.questionText ??
        raw.prompt ??
        raw.title,
      WEEKLY_ASSESSMENT_LIMITS.MAX_QUESTION_LENGTH,
      `Question ${questionNumber}`,
      5,
    );
    const normalizedQuestion =
      normalizeText(question);
    if (
      questionTexts.has(normalizedQuestion)
    ) {
      throw new RouteError(
        `Question ${questionNumber} duplicates another question.`,
      );
    }
    questionTexts.add(normalizedQuestion);
    if (
      !Array.isArray(raw.options) ||
      raw.options.length !==
        WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION
    ) {
      throw new RouteError(
        `Question ${questionNumber} must have exactly four options.`,
      );
    }
    const options = raw.options.map(
      (option, optionIndex) =>
        parseQuestionOption(
          option,
          questionNumber,
          optionIndex + 1,
        ),
    );
    if (
      new Set(options.map(normalizeText)).size !==
      options.length
    ) {
      throw new RouteError(
        `Question ${questionNumber} contains duplicate options.`,
      );
    }
    const questionId =
      text(
        raw.questionId ?? raw.id,
        80,
        "Question identifier",
      ) || randomUUID();
    if (
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(
        questionId,
      ) ||
      questionIds.has(questionId)
    ) {
      throw new RouteError(
        `Question ${questionNumber} has an invalid or duplicate identifier.`,
      );
    }
    questionIds.add(questionId);
    const correctOptionIndex =
      parseCorrectOption(
        raw,
        options,
        questionNumber,
      );
    const difficulty = text(
      raw.difficulty ?? "medium",
      20,
      "Question difficulty",
      1,
    ).toLowerCase();
    if (
      !["easy", "medium", "hard"].includes(
        difficulty,
      )
    ) {
      throw new RouteError(
        `Question ${questionNumber} has an invalid difficulty.`,
      );
    }
    return {
      questionId,
      question,
      options,
      correctOptionIndex,
      explanation: text(
        raw.explanation,
        4000,
        "Answer explanation",
      ),
      topic: text(
        raw.topic,
        160,
        "Question topic",
      ),
      difficulty,
      marks: integer(
        raw.marks ?? 1,
        1,
        1,
        `Question ${questionNumber} marks`,
      ),
      position: index,
      isRequired: true,
    };
  });
}
function parseAssessmentBody(
  body: AnyRecord,
  domains: ActiveDomain[],
  administrator: AuthenticatedAdmin,
) {
  const assessmentType = text(
    body.assessmentType ??
      body.type ??
      "mcq",
    30,
    "Assessment type",
    1,
  ).toLowerCase();
  if (
    !["mcq", "multiple-choice", "multiple_choice"].includes(
      assessmentType,
    )
  ) {
    throw new RouteError(
      "New weekly examinations must use the MCQ assessment format.",
      422,
      "INVALID_ASSESSMENT_TYPE",
    );
  }
  const title = text(
    body.title,
    180,
    "Assessment title",
    4,
  );
  const requestedDomain = text(
    body.domain ?? body.domainKey,
    140,
    "Internship domain",
    2,
  );
  const domainKey =
    normalizeWeeklyAssessmentDomain(
      requestedDomain,
    );
  const domain = domains.find(
    (item) => item.key === domainKey,
  );
  if (!domain) {
    throw new RouteError(
      "Select an active internship domain configured by Main Admin.",
      422,
      "INVALID_INTERNSHIP_DOMAIN",
    );
  }
  const weekNumber = integer(
    body.weekNumber ?? body.week,
    1,
    WEEKLY_ASSESSMENT_LIMITS.MAX_WEEK_NUMBER,
    "Assessment week",
  );
  const eligiblePlanCodes =
    parsePlanCodes(
      domain,
      weekNumber,
    );
  const topics = parseTopics(body.topics);
  const questions = parseQuestions(
    body.questions ?? body.mcqs,
  );
  const totalMarks = questions.reduce(
    (total, question) =>
      total + question.marks,
    0,
  );
  if (
    body.totalMarks !== undefined &&
    integer(
      body.totalMarks,
      1,
      WEEKLY_ASSESSMENT_LIMITS.MAX_TOTAL_MARKS,
      "Total marks",
    ) !== totalMarks
  ) {
    throw new RouteError(
      "Total marks must equal the sum of all question marks.",
    );
  }
  if (totalMarks > WEEKLY_ASSESSMENT_LIMITS.MAX_TOTAL_MARKS) {
    throw new RouteError("Total marks exceed the examination policy.", 422, "INVALID_TOTAL_MARKS");
  }
  if (body.passingMarks !== undefined && body.passingMarks !== 0) throw new RouteError("Weekly assessments are score-only.");
  const passingMarks = 0;
  const durationMinutes = integer(
    body.durationMinutes ??
      body.duration ??
      WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
    WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
    WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
    "Examination duration",
  );
  const maxAttempts = integer(
    body.maxAttempts ?? 1,
    1,
    1,
    "Maximum attempts",
  );
  if (
    body.questionCount !== undefined &&
    integer(
      body.questionCount,
      30,
      30,
      "Question count",
    ) !== questions.length
  ) {
    throw new RouteError(
      "Question count does not match the examination.",
    );
  }
  if (
    body.negativeMarking === true ||
    body.lateSubmissionAllowed === true ||
    (
      body.lateSubmissionGraceMinutes !==
        undefined &&
      Number(
        body.lateSubmissionGraceMinutes,
      ) !== 0
    )
  ) {
    throw new RouteError(
      "Negative marking and late examination submissions are not permitted.",
    );
  }
  const now = new Date();
  const status = parseStatus(
    body.status ??
      (
        body.publishImmediately === true
          ? "published"
          : "draft"
      ),
  );
  if (
    status !== "draft" &&
    status !== "published"
  ) {
    throw new RouteError(
      "New assessments must be created as draft or published.",
    );
  }
  const administratorId =
    administrator.adminId ||
    administrator.id;
  if (
    !administratorId ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,149}$/.test(
      administratorId,
    )
  ) {
    throw new RouteError(
      "The authenticated administrator identity is invalid.",
      403,
      "INVALID_ADMIN_IDENTITY",
    );
  }
  return {
    assessmentType: "mcq" as const,
    title,
    description: text(
      body.description,
      4000,
      "Assessment description",
    ),
    domain: domain.name,
    domainKey: domain.key,
    module: text(
      body.module ??
        body.moduleName ??
        `Week ${weekNumber} Assessment`,
      160,
      "Learning module",
      2,
    ),
    weekNumber,
    eligiblePlanCodes,
    topics,
    tasks: [],
    questions,
    questionCount: questions.length,
    durationMinutes,
    totalMarks,
    passingMarks,
    negativeMarking: false,
    scheduleMode: "enrollment" as const,
    startAt: null,
    dueAt: null,
    timezone:
      WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    status,
    isLocked: status !== "published",
    publishedAt:
      status === "published"
        ? now
        : null,
    lockedAt: null,
    archivedAt: null,
    instructions: text(
      body.instructions,
      5000,
      "Examination instructions",
    ),
    lateSubmissionAllowed: false,
    lateSubmissionGraceMinutes: 0,
    maxAttempts,
    securityPolicy: {
      ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
    },
    createdByAdminId: administratorId,
    updatedByAdminId: administratorId,
    publishedByAdminId:
      status === "published"
        ? administratorId
        : "",
    lockedByAdminId: "",
    archivedByAdminId: "",
    version: 1,
    schemaVersion: 3,
  };
}
function generateAssessmentCode(
  weekNumber: number,
): string {
  const week = String(weekNumber).padStart(
    2,
    "0",
  );
  const unique = randomBytes(8)
    .toString("hex")
    .toUpperCase();
  return `CN-WA-W${week}-${unique}`;
}
function serializeQuestion(
  value: unknown,
  includeAnswerKey: boolean,
) {
  if (!isRecord(value)) {
    return null;
  }
  const result: AnyRecord = {
    questionId: value.questionId,
    id: value.questionId,
    question: value.question,
    questionText: value.question,
    options: Array.isArray(value.options)
      ? value.options
      : [],
    topic: value.topic ?? "",
    difficulty:
      value.difficulty ?? "medium",
    marks: value.marks ?? 1,
    position: value.position ?? 0,
    isRequired: true,
  };
  if (includeAnswerKey) {
    const correct = value.correctOptionIndex;
    if (
      typeof correct === "number" &&
      Number.isInteger(correct) &&
      correct >= 0 &&
      correct <= 3
    ) {
      result.correctOptionIndex = correct;
      result.correctAnswerIndex = correct;
      result.correctAnswer = correct;
    }
    result.explanation =
      value.explanation ?? "";
  }
  return result;
}
function serializeTask(
  value: unknown,
) {
  if (!isRecord(value)) {
    return null;
  }
  return {
    taskId: value.taskId,
    id: value.taskId,
    title: value.title,
    instructions: value.instructions,
    topic: value.topic,
    learningOutcome:
      value.learningOutcome ?? "",
    marks: value.marks,
    submissionType:
      value.submissionType,
    allowedFileTypes:
      value.allowedFileTypes ?? [],
    maxFileSizeMB:
      value.maxFileSizeMB ?? 10,
    position: value.position ?? 0,
    isRequired:
      value.isRequired !== false,
  };
}
function serializeAssessment(
  value: unknown,
  now: Date,
  includeQuestions = false,
  includeAnswerKey = false,
) {
  if (!isRecord(value)) {
    throw new RouteError(
      "The stored assessment record is invalid.",
      500,
      "INVALID_ASSESSMENT_RECORD",
    );
  }
  const assessmentType =
    value.assessmentType === "mcq"
      ? "mcq"
      : "task";
  const isMcq =
    assessmentType === "mcq";
  const reusable = isMcq && value.scheduleMode === "enrollment";
  const availability = reusable && value.status === "published" && value.isLocked === false ? "enrollment" :
    getWeeklyAssessmentAvailability(
      {
        assessmentType,
        status:
          typeof value.status === "string"
            ? value.status
            : undefined,
        isLocked:
          value.isLocked === true,
        startAt: validDate(value.startAt)
          ? value.startAt
          : null,
        dueAt: validDate(value.dueAt)
          ? value.dueAt
          : null,
        durationMinutes:
          typeof value.durationMinutes ===
          "number"
            ? value.durationMinutes
            : undefined,
      },
      now,
    );
  const id = String(
    value._id ?? value.id ?? "",
  );
  const questions =
    includeQuestions &&
    Array.isArray(value.questions)
      ? value.questions
          .map((question) =>
            serializeQuestion(
              question,
              includeAnswerKey,
            ),
          )
          .filter(
            (question) => question !== null,
          )
      : [];
  const tasks = Array.isArray(value.tasks)
    ? value.tasks
        .map(serializeTask)
        .filter((task) => task !== null)
    : [];
  const eligiblePlanCodes = Array.isArray(
    value.eligiblePlanCodes,
  )
    ? value.eligiblePlanCodes
        .map(
          normalizeWeeklyAssessmentPlanCode,
        )
        .filter(
          (
            code,
          ): code is WeeklyAssessmentPlanCode =>
            code !== null,
        )
    : [];
  const startAt = isoDate(value.startAt);
  const dueAt = isoDate(value.dueAt);
  return {
    id,
    _id: id,
    assessmentId: id,
    assessmentCode:
      value.assessmentCode ?? "",
    assessmentType,
    type: assessmentType,
    title: value.title ?? "",
    description:
      value.description ?? "",
    domain: value.domain ?? "",
    domainKey: value.domainKey ?? "",
    module: value.module ?? "",
    weekNumber: value.weekNumber ?? 1,
    week: value.weekNumber ?? 1,
    topics: Array.isArray(value.topics)
      ? value.topics
      : [],
    tasks,
    taskCount: tasks.length,
    questions,
    mcqs: questions,
    questionCount: isMcq
      ? value.questionCount ??
        questions.length
      : 0,
    questionsIncluded: includeQuestions,
    answerKeyIncluded:
      includeQuestions && includeAnswerKey,
    eligiblePlanCodes,
    planCodes: eligiblePlanCodes,
    eligiblePlans: eligiblePlanCodes.map(
      (code) =>
        WEEKLY_ASSESSMENT_PLAN_CONFIG[code],
    ),
    durationMinutes: isMcq
      ? value.durationMinutes ?? 15
      : null,
    durationSeconds: isMcq
      ? Number(
          value.durationMinutes ?? 15,
        ) * 60
      : null,
    totalMarks: value.totalMarks ?? 0,
    passingMarks: reusable ? 0 : value.passingMarks ?? 0,
    passingRequired: !reusable && Number(value.passingMarks ?? 0) > 0,
    scheduleMode: reusable ? "enrollment" : "fixed",
    assessmentDay: reusable ? null : "Saturday",
    unlockAfterDays: reusable ? Number(value.weekNumber ?? 1) * 7 : null,
    enrollmentBased: reusable,
    negativeMarking:
      value.negativeMarking === true,
    startAt,
    dueAt,
    deadline: dueAt,
    scheduledAt: startAt,
    timezone:
      value.timezone ??
      WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    status: value.status ?? "draft",
    availability,
    isLocked: value.isLocked === true,
    publishedAt: isoDate(
      value.publishedAt,
    ),
    lockedAt: isoDate(value.lockedAt),
    archivedAt: isoDate(
      value.archivedAt,
    ),
    instructions:
      value.instructions ?? "",
    lateSubmissionAllowed:
      value.lateSubmissionAllowed === true,
    lateSubmissionGraceMinutes:
      value.lateSubmissionGraceMinutes ?? 0,
    maxAttempts: value.maxAttempts ?? 1,
    securityPolicy:
      isMcq &&
      isRecord(value.securityPolicy)
        ? {
            fullscreenRequired:
              value.securityPolicy
                .fullscreenRequired === true,
            autoSubmit:
              value.securityPolicy
                .autoSubmit === true,
            autoSubmitOnTimeout:
              value.securityPolicy
                .autoSubmitOnTimeout === true,
            shuffleQuestions:
              value.securityPolicy
                .shuffleQuestions === true,
            shuffleOptions:
              value.securityPolicy
                .shuffleOptions === true,
            preventCopyPaste:
              value.securityPolicy
                .preventCopyPaste === true,
            preventContextMenu:
              value.securityPolicy
                .preventContextMenu === true,
            detectTabSwitch:
              value.securityPolicy
                .detectTabSwitch === true,
            detectFullscreenExit:
              value.securityPolicy
                .detectFullscreenExit === true,
            trackViolations:
              value.securityPolicy
                .trackViolations === true,
            allowRetake:
              value.securityPolicy
                .allowRetake === true,
            revealCorrectAnswers:
              value.securityPolicy
                .revealCorrectAnswers === true,
            maxAttempts:
              value.securityPolicy
                .maxAttempts ?? 1,
          }
        : null,
    createdByAdminId:
      value.createdByAdminId ?? "",
    updatedByAdminId:
      value.updatedByAdminId ?? "",
    publishedByAdminId:
      value.publishedByAdminId ?? "",
    lockedByAdminId:
      value.lockedByAdminId ?? "",
    archivedByAdminId:
      value.archivedByAdminId ?? "",
    version: value.version ?? 1,
    schemaVersion:
      value.schemaVersion ?? 1,
    createdAt: isoDate(value.createdAt),
    updatedAt: isoDate(value.updatedAt),
  };
}
function getPolicyConfiguration() {
  return {
    scheduleMode: "enrollment",
    passingRequired: false,
    passingMarks: 0,
    totalMarks: 30,
    marksPerQuestion: 1,
    unlockIntervalDays: 7,
    windowStart: null,
    windowEndExclusive: null,
    answerKeyApprovalRequired: true,
    studentResultVisible: false,
    reusableAcrossPlans: true,
    assessmentType: "mcq",
    questionCount:
      WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
    optionsPerQuestion:
      WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION,
    durationMinutes:
      WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
    durationSeconds:
      WEEKLY_ASSESSMENT_LIMITS.DURATION_SECONDS,
    assessmentDay: null,
    timezone:
      WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    maxAttempts: 1,
    negativeMarking: false,
    lateSubmissionAllowed: false,
    securityPolicy: {
      ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
    },
    planCodes: [
      ...WEEKLY_ASSESSMENT_PLAN_CODES,
    ],
    plans: Object.values(
      WEEKLY_ASSESSMENT_PLAN_CONFIG,
    ),
  };
}
function getViewer(
  administrator: AuthenticatedAdmin,
) {
  return {
    id: administrator.id,
    adminId: administrator.adminId,
    identifier: administrator.identifier,
    role: administrator.adminRole,
    mainAdminApproved:
      administrator.mainAdminApproved,
    permissions:
      administrator.effectivePermissions,
  };
}
const ASSESSMENT_PROJECTION = [
  "_id",
  "assessmentCode",
  "scheduleMode",
  "assessmentType",
  "title",
  "description",
  "domain",
  "domainKey",
  "module",
  "weekNumber",
  "eligiblePlanCodes",
  "topics",
  "tasks",
  "questionCount",
  "durationMinutes",
  "totalMarks",
  "passingMarks",
  "negativeMarking",
  "startAt",
  "dueAt",
  "timezone",
  "status",
  "isLocked",
  "publishedAt",
  "lockedAt",
  "archivedAt",
  "instructions",
  "lateSubmissionAllowed",
  "lateSubmissionGraceMinutes",
  "maxAttempts",
  "securityPolicy",
  "createdByAdminId",
  "updatedByAdminId",
  "publishedByAdminId",
  "lockedByAdminId",
  "archivedByAdminId",
  "version",
  "schemaVersion",
  "createdAt",
  "updatedAt",
].join(" ");
type AssessmentStatistics = {
  total: number;
  draft: number;
  published: number;
  locked: number;
  archived: number;
  mcq: number;
  task: number;
  upcoming: number;
  available: number;
  expired: number;
  enrollment: number;
};
async function getStatistics(
  model: Awaited<
    ReturnType<typeof getWeeklyAssessmentModel>
  >,
  now: Date,
) {
  const rows =
    await model.aggregate<AssessmentStatistics>([
      {
        $group: {
          _id: null,
          total: {
            $sum: 1,
          },
          enrollment: { $sum: { $cond: [{ $and: [{ $eq: ["$scheduleMode", "enrollment"] }, { $eq: ["$status", "published"] }, { $eq: ["$isLocked", false] }] }, 1, 0] } },
          draft: {
            $sum: {
              $cond: [
                {
                  $eq: ["$status", "draft"],
                },
                1,
                0,
              ],
            },
          },
          published: {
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
          locked: {
            $sum: {
              $cond: [
                {
                  $eq: ["$status", "locked"],
                },
                1,
                0,
              ],
            },
          },
          archived: {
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
          mcq: {
            $sum: {
              $cond: [
                {
                  $eq: [
                    "$assessmentType",
                    "mcq",
                  ],
                },
                1,
                0,
              ],
            },
          },
          task: {
            $sum: {
              $cond: [
                {
                  $eq: [
                    {
                      $ifNull: [
                        "$assessmentType",
                        "task",
                      ],
                    },
                    "task",
                  ],
                },
                1,
                0,
              ],
            },
          },
          upcoming: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ["$scheduleMode", "enrollment"] },
                    {
                      $eq: [
                        "$status",
                        "published",
                      ],
                    },
                    {
                      $eq: [
                        "$isLocked",
                        false,
                      ],
                    },
                    {
                      $gt: [
                        "$startAt",
                        now,
                      ],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
          available: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ["$scheduleMode", "enrollment"] },
                    {
                      $eq: [
                        "$status",
                        "published",
                      ],
                    },
                    {
                      $eq: [
                        "$isLocked",
                        false,
                      ],
                    },
                    {
                      $lte: [
                        "$startAt",
                        now,
                      ],
                    },
                    {
                      $gt: [
                        "$dueAt",
                        now,
                      ],
                    },
                    {
                      $or: [
                        {
                          $ne: [
                            "$assessmentType",
                            "mcq",
                          ],
                        },
                        {
                          $gte: [
                            "$dueAt",
                            new Date(
                              now.getTime() +
                                WEEKLY_ASSESSMENT_LIMITS.DURATION_MS,
                            ),
                          ],
                        },
                      ],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
          expired: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ["$scheduleMode", "enrollment"] },
                    {
                      $eq: [
                        "$status",
                        "published",
                      ],
                    },
                    {
                      $lte: [
                        "$dueAt",
                        now,
                      ],
                    },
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
        },
      },
    ])
      .option({
        maxTimeMS: QUERY_TIMEOUT_MS,
      })
      .exec();
  const statistics = rows[0] ?? {
    total: 0,
    draft: 0,
    published: 0,
    locked: 0,
    archived: 0,
    mcq: 0,
    task: 0,
    upcoming: 0,
    available: 0,
    expired: 0,
    enrollment: 0,
  };
  return {
    ...statistics,
    totalAssessments: statistics.total,
    draftAssessments: statistics.draft,
    publishedAssessments:
      statistics.published,
    lockedAssessments: statistics.locked,
    archivedAssessments:
      statistics.archived,
    mcqAssessments: statistics.mcq,
    taskAssessments: statistics.task,
    activeAssessments:
      statistics.available,
    upcomingAssessments:
      statistics.upcoming,
    expiredAssessments:
      statistics.expired,
  };
}
async function getSubmissionView(request: NextRequest, administrator: AuthenticatedAdmin, requestId: string): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const view = params.get("view");
  const allowed = new Set(view === "submission" ? ["view", "attemptId"] : ["view", "page", "limit", "assessmentId", "studentId", "domainKey", "planCode", "weekNumber", "status"]);
  params.forEach((_value, key) => {
    if (!allowed.has(key) || params.getAll(key).length !== 1) throw new RouteError("Invalid submission query.");
  });
  if (view === "submission") {
    const attemptId = text(params.get("attemptId"), 80, "Attempt ID", 1);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(attemptId)) throw new RouteError("Invalid attempt ID.");
    const model = await getWeeklyAssessmentAttemptModel();
    const attempt = await model.findOne({ attemptId }).select("+answerKey").maxTimeMS(QUERY_TIMEOUT_MS).exec();
    if (!attempt) throw new RouteError("Assessment attempt not found.", 404, "ATTEMPT_NOT_FOUND");
    if (attempt.status === "in-progress" || !validDate(attempt.evaluatedAt)) throw new RouteError("Assessment must be finalized before review.", 409, "REVIEW_NOT_READY");
    const keys = new Map(attempt.answerKey.map(entry => [entry.questionId, entry.correctOptionIndex]));
    const answers = new Map(attempt.answers.map(entry => [entry.questionId, entry.selectedOptionIndex]));
    const questions = attempt.questions.map(question => {
      const correctOptionIndex = keys.get(question.questionId);
      if (typeof correctOptionIndex !== "number" || !Number.isInteger(correctOptionIndex) || correctOptionIndex < 0 || correctOptionIndex > 3) throw new RouteError("Stored answer key is invalid.", 409, "INVALID_ANSWER_KEY");
      const selectedOptionIndex = answers.get(question.questionId) ?? null;
      return { questionId: question.questionId, question: question.question, options: [...question.options], selectedOptionIndex, correctOptionIndex, evaluation: selectedOptionIndex === null ? "unanswered" : selectedOptionIndex === correctOptionIndex ? "correct" : "incorrect" };
    });
    const fresh = await authenticate(request);
    if (fresh.id !== administrator.id) throw new RouteError("Administrator session changed.", 403, "SESSION_CHANGED");
    return json(requestId, { success: true, data: { attempt: serializeWeeklyAssessmentAttemptForAdmin(attempt), questions, viewer: getViewer(fresh) }, requestId });
  }
  const status = params.get("status");
  if (status && !WEEKLY_ASSESSMENT_ATTEMPT_STATUSES.includes(status as WeeklyAssessmentAttemptStatus)) throw new RouteError("Invalid attempt status.");
  const rawPlan = params.get("planCode");
  const planCode = rawPlan ? normalizeWeeklyAssessmentPlanCode(rawPlan) : undefined;
  if (rawPlan && !planCode) throw new RouteError("Invalid plan.");
  const data = await listWeeklyAssessmentAttemptsForAdmin({
    page: queryInteger(params.get("page"), 1, MAX_PAGE, "Page"),
    limit: queryInteger(params.get("limit"), DEFAULT_LIMIT, MAX_LIMIT, "Page size"),
    assessmentId: params.get("assessmentId") ?? undefined,
    studentId: params.get("studentId") ?? undefined,
    domainKey: params.get("domainKey") ?? undefined,
    planCode: planCode ?? undefined,
    weekNumber: params.has("weekNumber") ? integer(params.get("weekNumber"), 1, WEEKLY_ASSESSMENT_LIMITS.MAX_WEEK_NUMBER, "Week") : undefined,
    status: status ? status as WeeklyAssessmentAttemptStatus : undefined,
  });
  const fresh = await authenticate(request);
  if (fresh.id !== administrator.id) throw new RouteError("Administrator session changed.", 403, "SESSION_CHANGED");
  return json(requestId, { success: true, data: { ...data, viewer: getViewer(fresh) }, requestId });
}
export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site" || request.headers.has("origin")) assertSameOrigin(request);
    const administrator =
      await authenticate(request);
    const params =
      request.nextUrl.searchParams;
    if (params.get("view") === "submissions" || params.get("view") === "submission") return await getSubmissionView(request, administrator, requestId);
    const allowed = new Set(["page", "limit", "search", "status", "domain", "domainKey", "planCode", "plan", "assessmentType", "type", "weekNumber", "week", "availability", "assessmentId", "id", "includeQuestions", "includeAnswerKey", "sortBy", "sortOrder"]);
    params.forEach((value, key) => {
      if (!allowed.has(key) || params.getAll(key).length !== 1) throw new RouteError("Invalid or duplicate query parameter.");
      if (["includeQuestions", "includeAnswerKey"].includes(key) && !["true", "false"].includes(value)) throw new RouteError("Invalid query flag.");
    });
    for (const [a, b] of [["domain", "domainKey"], ["planCode", "plan"], ["assessmentType", "type"], ["weekNumber", "week"], ["assessmentId", "id"]]) if (params.has(a) && params.has(b)) throw new RouteError("Conflicting query parameters.");
    const page = queryInteger(
      params.get("page"),
      1,
      MAX_PAGE,
      "Page",
    );
    const limit = queryInteger(
      params.get("limit"),
      DEFAULT_LIMIT,
      MAX_LIMIT,
      "Page size",
    );
    const search = text(
      params.get("search") ?? "",
      MAX_SEARCH_LENGTH,
      "Search",
    );
    const rawStatus = text(
      params.get("status") ?? "",
      20,
      "Assessment status",
    ).toLowerCase();
    const domain = text(
      params.get("domain") ??
        params.get("domainKey") ??
        "",
      140,
      "Internship domain",
    );
    const rawPlan = text(
      params.get("planCode") ??
        params.get("plan") ??
        "",
      40,
      "Internship plan",
    );
    const rawType = text(
      params.get("assessmentType") ??
        params.get("type") ??
        "",
      20,
      "Assessment type",
    ).toLowerCase();
    const rawWeek =
      params.get("weekNumber") ??
      params.get("week");
    const rawAvailability = text(
      params.get("availability") ?? "",
      20,
      "Assessment availability",
    ).toLowerCase();
    const assessmentId = text(
      params.get("assessmentId") ??
        params.get("id") ??
        "",
      40,
      "Assessment identifier",
    );
    const includeQuestions =
      params.get("includeQuestions") ===
        "true" ||
      Boolean(assessmentId);
    if (includeQuestions && !assessmentId && limit > 10) throw new RouteError("Question lists are limited to ten assessments per request.");
    const includeAnswerKey =
      params.get("includeAnswerKey") ===
      "true";
    if (
      includeAnswerKey &&
      !assessmentId
    ) {
      throw new RouteError(
        "Answer keys can only be requested for one assessment at a time.",
        400,
        "ASSESSMENT_ID_REQUIRED",
      );
    }
    if (
      assessmentId &&
      !/^[a-fA-F0-9]{24}$/.test(
        assessmentId,
      )
    ) {
      throw new RouteError(
        "Assessment identifier is invalid.",
      );
    }
    const model =
      await getWeeklyAssessmentModel();
    const now = new Date();
    if (assessmentId) {
      const projection = [
        ASSESSMENT_PROJECTION,
        "questions",
        includeAnswerKey
          ? "+questions.correctOptionIndex +questions.explanation"
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      const assessment =
        await model.findById(assessmentId)
          .select(projection)
          .maxTimeMS(QUERY_TIMEOUT_MS)
          .lean()
          .exec();
      if (!assessment) {
        throw new RouteError(
          "Assessment not found.",
          404,
          "ASSESSMENT_NOT_FOUND",
        );
      }
      const currentAdministrator = await authenticate(request);
      if (currentAdministrator.id !== administrator.id) {
        throw new RouteError("Administrator session changed.", 403, "SESSION_CHANGED");
      }
      const serialized =
        serializeAssessment(
          assessment,
          now,
          true,
          includeAnswerKey,
        );
      return json(requestId, {
        success: true,
        message:
          "Assessment retrieved successfully.",
        data: {
          assessment: serialized,
          viewer: getViewer(
            administrator,
          ),
          permissions:
            administrator.effectivePermissions,
          configuration:
            getPolicyConfiguration(),
          generatedAt:
            now.toISOString(),
        },
        requestId,
      });
    }
    const conditions: AnyRecord[] = [];
    if (
      rawStatus &&
      rawStatus !== "all"
    ) {
      conditions.push({
        status: parseStatus(rawStatus),
      });
    }
    if (
      domain &&
      domain.toLowerCase() !== "all"
    ) {
      const key =
        normalizeWeeklyAssessmentDomain(
          domain,
        );
      if (!key) {
        throw new RouteError(
          "Internship domain is invalid.",
        );
      }
      conditions.push({
        domainKey: key,
      });
    }
    if (
      rawPlan &&
      rawPlan.toLowerCase() !== "all"
    ) {
      const code =
        normalizeWeeklyAssessmentPlanCode(
          rawPlan,
        );
      if (!code) {
        throw new RouteError(
          "Internship plan is invalid.",
        );
      }
      conditions.push({
        eligiblePlanCodes: code,
      });
    }
    if (
      rawType &&
      rawType !== "all"
    ) {
      if (
        !["mcq", "task"].includes(
          rawType,
        )
      ) {
        throw new RouteError(
          "Assessment type is invalid.",
        );
      }
      if (rawType === "task") {
        conditions.push({
          $or: [
            {
              assessmentType: "task",
            },
            {
              assessmentType: {
                $exists: false,
              },
            },
          ],
        });
      } else {
        conditions.push({
          assessmentType: "mcq",
        });
      }
    }
    if (
      rawWeek &&
      rawWeek !== "all"
    ) {
      conditions.push({
        weekNumber: integer(
          rawWeek,
          1,
          WEEKLY_ASSESSMENT_LIMITS.MAX_LEGACY_WEEK_NUMBER,
          "Assessment week",
        ),
      });
    }
    if (search) {
      const regex = new RegExp(
        escapeRegex(search),
        "i",
      );
      conditions.push({
        $or: [
          {
            assessmentCode: regex,
          },
          {
            title: regex,
          },
          {
            domain: regex,
          },
          {
            module: regex,
          },
          {
            topics: regex,
          },
        ],
      });
    }
    if (
      rawAvailability &&
      rawAvailability !== "all"
    ) {
      if (["upcoming", "available", "active", "closing", "expired"].includes(rawAvailability)) conditions.push({ scheduleMode: { $ne: "enrollment" } });
      switch (rawAvailability) {
        case "enrollment":
          conditions.push({ scheduleMode: "enrollment", status: "published", isLocked: false });
          break;
        case "upcoming":
          conditions.push({
            status: "published",
            isLocked: false,
            startAt: {
              $gt: now,
            },
          });
          break;
        case "available":
        case "active":
          conditions.push({
            status: "published",
            isLocked: false,
            startAt: {
              $lte: now,
            },
            dueAt: {
              $gt: now,
            },
            $or: [
              {
                assessmentType: {
                  $ne: "mcq",
                },
              },
              {
                assessmentType: "mcq",
                dueAt: {
                  $gte: new Date(
                    now.getTime() +
                      WEEKLY_ASSESSMENT_LIMITS.DURATION_MS,
                  ),
                },
              },
            ],
          });
          break;
        case "closing":
          conditions.push({
            assessmentType: "mcq",
            status: "published",
            isLocked: false,
            startAt: {
              $lte: now,
            },
            dueAt: {
              $gt: now,
              $lt: new Date(
                now.getTime() +
                  WEEKLY_ASSESSMENT_LIMITS.DURATION_MS,
              ),
            },
          });
          break;
        case "expired":
          conditions.push({
            status: "published",
            dueAt: {
              $lte: now,
            },
          });
          break;
        case "draft":
        case "locked":
        case "archived":
          conditions.push({
            status: rawAvailability,
          });
          break;
        default:
          throw new RouteError(
            "Assessment availability is invalid.",
          );
      }
    }
    const filter = conditions.length
      ? {
          $and: conditions,
        }
      : {};
    const sortBy =
      params.get("sortBy") ??
      "createdAt";
    const sortOrder =
      params.get("sortOrder") ??
      "desc";
    const allowedSortFields = [
      "createdAt",
      "updatedAt",
      "startAt",
      "dueAt",
      "weekNumber",
      "title",
      "domain",
    ];
    if (
      !allowedSortFields.includes(sortBy)
    ) {
      throw new RouteError(
        "Assessment sort field is invalid.",
      );
    }
    if (
      !["asc", "desc"].includes(sortOrder)
    ) {
      throw new RouteError(
        "Assessment sort order is invalid.",
      );
    }
    const direction: 1 | -1 =
      sortOrder === "asc" ? 1 : -1;
    const sort: Record<string, 1 | -1> =
      {
        [sortBy]: direction,
        _id: direction,
      };
    const projection = includeQuestions
      ? `${ASSESSMENT_PROJECTION} questions`
      : ASSESSMENT_PROJECTION;
    const [
      records,
      total,
      statistics,
      domains,
    ] = await Promise.all([
      model.find(filter)
        .select(projection)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .maxTimeMS(QUERY_TIMEOUT_MS)
        .lean()
        .exec(),
      model.countDocuments(filter)
        .maxTimeMS(QUERY_TIMEOUT_MS)
        .exec(),
      getStatistics(model, now),
      getActiveMainAdminDomains(),
    ]);
    const currentAdministrator = await authenticate(request);
    if (currentAdministrator.id !== administrator.id) {
      throw new RouteError("Administrator session changed.", 403, "SESSION_CHANGED");
    }
    const assessments = records.map(
      (record) =>
        serializeAssessment(
          record,
          now,
          includeQuestions,
          false,
        ),
    );
    const totalPages = Math.max(
      1,
      Math.ceil(total / limit),
    );
    return json(requestId, {
      success: true,
      message:
        "Weekly assessments retrieved successfully.",
      data: {
        assessments,
        records: assessments,
        total,
        page,
        limit,
        totalPages,
        stats: statistics,
        statistics,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasMore: page < totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        },
        domains,
        activeDomains: domains,
        availableDomains: domains,
        domainNames: domains.map(
          (item) => item.name,
        ),
        plans: Object.values(
          WEEKLY_ASSESSMENT_PLAN_CONFIG,
        ),
        configuration:
          getPolicyConfiguration(),
        assessmentPolicy:
          getPolicyConfiguration(),
        permissions:
          administrator.effectivePermissions,
        viewer: getViewer(
          administrator,
        ),
        filters: {
          search,
          status: rawStatus || "all",
          domain: domain || "all",
          planCode: rawPlan || "all",
          assessmentType:
            rawType || "all",
          weekNumber: rawWeek || "all",
          availability:
            rawAvailability || "all",
          sortBy,
          sortOrder,
        },
        generatedAt: now.toISOString(),
        serverTime: now.toISOString(),
      },
      requestId,
    });
  } catch (error) {
    return handleError(
      error,
      requestId,
    );
  }
}
export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertSameOrigin(request);
    const administrator =
      await authenticate(request);
    if (request.nextUrl.search) throw new RouteError("Mutation query parameters are not supported.");
    const body = await readBody(request);
    if (body.action === "releaseAnswerKey") {
      if (Object.keys(body).some(key => !["action", "attemptId"].includes(key))) throw new RouteError("Invalid answer key release fields.");
      const attemptId = text(body.attemptId, 80, "Attempt ID", 1);
      const current = await authenticate(request);
      if (current.id !== administrator.id || !/^[a-fA-F0-9]{24}$/.test(current.id)) throw new RouteError("Administrator identity could not be verified.", 403, "INVALID_ADMIN_IDENTITY");
      const attempt = await releaseWeeklyAssessmentResult(request, attemptId);
      return json(requestId, { success: true, message: "Answer key released successfully.", data: { attempt }, requestId });
    }
    if (body.action === "finalizeExpired") {
      if (Object.keys(body).some(key => !["action", "limit"].includes(key))) throw new RouteError("Invalid finalization fields.");
      const result = await finalizeExpiredWeeklyAssessments(request, integer(body.limit ?? 50, 1, 100, "Batch size"));
      return json(requestId, { success: true, data: { result }, requestId });
    }
    if (body.action !== undefined && body.action !== "create") throw new RouteError("Unsupported assessment action.");
    const allowedFields = new Set(["action", "assessmentType", "type", "title", "description", "domain", "domainKey", "module", "moduleName", "weekNumber", "week", "topics", "questions", "mcqs", "totalMarks", "passingMarks", "durationMinutes", "duration", "maxAttempts", "questionCount", "negativeMarking", "lateSubmissionAllowed", "lateSubmissionGraceMinutes", "status", "publishImmediately", "instructions", "eligiblePlanCodes", "planCodes", "scheduleMode"]);
    if (Object.keys(body).some(key => !allowedFields.has(key))) throw new RouteError("Unsupported assessment field.");
    if (body.scheduleMode !== undefined && body.scheduleMode !== "enrollment") throw new RouteError("Only enrollment scheduling is supported.");
    const domains =
      await getActiveMainAdminDomains();
    if (domains.length === 0) {
      throw new RouteError(
        "Main Admin must configure an active internship domain and plan before assessments can be created.",
        409,
        "NO_ACTIVE_INTERNSHIP_DOMAINS",
      );
    }
    const parsed = parseAssessmentBody(
      body,
      domains,
      administrator,
    );
    const model =
      await getWeeklyAssessmentModel();
    const indexes = await model.collection.indexes();
    if (!indexes.some(index => index.unique === true && index.sparse !== true && Object.keys(index.key).length === 3 && index.key.domainKey === 1 && index.key.weekNumber === 1 && index.key.scheduleMode === 1 && index.partialFilterExpression?.scheduleMode === "enrollment" && index.partialFilterExpression?.assessmentType === "mcq" && Object.keys(index.partialFilterExpression).length === 2)) {
      throw new RouteError("Required assessment uniqueness index is missing. Run the database migration.", 503, "INDEX_REQUIRED");
    }
    const duplicate =
      await model.exists({
        domainKey: parsed.domainKey,
        weekNumber: parsed.weekNumber,
        assessmentType: "mcq",
        scheduleMode: "enrollment",
      })
        .maxTimeMS(QUERY_TIMEOUT_MS)
        .exec();
    if (duplicate) {
      throw new RouteError(
        "A reusable assessment already exists for the selected domain and learning week.",
        409,
        "ASSESSMENT_ALREADY_EXISTS",
      );
    }
    const currentAdministrator = await authenticate(request);
    if (currentAdministrator.id !== administrator.id) {
      throw new RouteError("Administrator session changed.", 403, "SESSION_CHANGED");
    }
    if (parsed.status === "published") await requireStudentAdminPermissions(request, ["internships", "manageInternshipAssessments", "settings"]);
    const currentDomains = await getActiveMainAdminDomains();
    const currentDomain = currentDomains.find((item) => item.key === parsed.domainKey);
    if (!currentDomain || !parsed.eligiblePlanCodes.some((code) => currentDomain.eligiblePlanCodes.includes(code))) {
      throw new RouteError("The internship domain or plan is no longer active.", 409, "PLAN_NOT_AVAILABLE");
    }
    const finalAdministrator = await authenticate(request);
    if (finalAdministrator.id !== administrator.id || (parsed.status === "published" && finalAdministrator.effectivePermissions.settings !== true)) throw new RouteError("Administrator authorization changed.", 403, "SESSION_CHANGED");
    const assessment =
      await model.create({
        ...parsed,
        assessmentCode:
          generateAssessmentCode(
            parsed.weekNumber,
          ),
      });
    const now = new Date();
    const serialized =
      serializeAssessment(
        assessment.toObject(),
        now,
        true,
        false,
      );
    return json(
      requestId,
      {
        success: true,
        message:
          parsed.status === "published"
            ? "Weekly MCQ assessment created and published successfully."
            : "Weekly MCQ assessment saved as draft successfully.",
        data: {
          assessment: serialized,
          assessmentId: serialized.id,
          id: serialized.id,
          assessmentCode:
            serialized.assessmentCode,
          configuration:
            getPolicyConfiguration(),
          permissions:
            administrator.effectivePermissions,
          generatedAt:
            now.toISOString(),
        },
        requestId,
      },
      201,
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
    );
  }
}
function methodNotAllowed(): NextResponse {
  const requestId = randomUUID();
  const response = failure(
    requestId,
    405,
    "METHOD_NOT_ALLOWED",
    "Use the assessment-specific endpoint to update or archive an existing assessment.",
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
export async function OPTIONS(): Promise<NextResponse> {
  const response = new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "GET, POST, OPTIONS",
    },
  });
  return secure(
    response,
    randomUUID(),
  );
}