import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getWeeklyAssessmentAttemptModel } from "@/models/WeeklyAssessmentAttempt";
import connectDB from "@/lib/db";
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
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const MAX_BODY_BYTES = 512 * 1024;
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
  const normalized = value.trim();
  if (
    normalized.length < minimum ||
    normalized.length > maximum ||
    normalized.includes("\u0000")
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
function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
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
        "A reusable assessment already exists for this domain and learning week.",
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
  if (fetchSite === "cross-site" || fetchSite === "same-site") {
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
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") throw new RouteError("Unsupported content encoding.", 415);
  const rawLength =
    request.headers.get("content-length");
  if (rawLength !== null) {
    const length = Number(rawLength);
    if (
      !/^\d+$/.test(rawLength) || !Number.isSafeInteger(length) ||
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
  if (rawLength !== null && size !== Number(rawLength)) throw new RouteError("Content length mismatch.");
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
      "domain assessmentDomain internshipDomain track planCode status durationDays durationMonths price amount currency priceInPaise amountInPaise",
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
    if (raw.planCode !== planCode || raw.durationDays !== plan.durationDays || raw.durationMonths !== plan.durationMonths || raw.currency !== "INR" || (raw.price ?? raw.amount) !== plan.amount || ![raw.price, raw.amount].every(v => v == null || v === plan.amount) || ![raw.priceInPaise, raw.amountInPaise].every(v => v == null || v === plan.amountInPaise)) continue;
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
    assessmentDay: "Saturday",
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
    windowStart: "00:00",
    windowEndExclusive: "Sunday 00:00",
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
    assessmentDay:
      WEEKLY_ASSESSMENT_LIMITS.ASSESSMENT_DAY,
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
type Context = { params: Promise<{ id: string }> };

async function resolveId(context: Context): Promise<string> {
  const params = await context.params;
  const assessmentId = params.id ?? "";
  if (!/^[a-fA-F0-9]{24}$/.test(assessmentId)) throw new RouteError("Invalid assessment identifier.");
  return assessmentId;
}

async function reauthorize(request: NextRequest, admin: AuthenticatedAdmin, lifecycle = false) {
  const current = lifecycle ? await requireStudentAdminPermissions(request, ["internships", "manageInternshipAssessments", "settings"]) : await authenticate(request);
  if (current.mainAdminApproved !== true || current.id !== admin.id || current.adminId !== admin.adminId) throw new RouteError("Administrator session changed.", 403, "SESSION_CHANGED");
  return current;
}

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    const admin = await authenticate(request);
    const id = await resolveId(context);
    if (["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "") || request.headers.get("origin")) assertSameOrigin(request);
    const params = request.nextUrl.searchParams;
    if (Array.from(params.keys()).some(key => key !== "includeAnswerKey") || params.getAll("includeAnswerKey").length > 1 || (params.has("includeAnswerKey") && !["true", "false"].includes(params.get("includeAnswerKey")!))) throw new RouteError("Invalid query parameters.");
    const includeAnswerKey = params.get("includeAnswerKey") === "true";
    const model = await getWeeklyAssessmentModel();
    const row = await model.findOne(includeAnswerKey ? { _id: id, status: "draft", assessmentType: "mcq", scheduleMode: "enrollment" } : { _id: id }).select(includeAnswerKey ? "+questions.correctOptionIndex +questions.explanation" : "-metadata").maxTimeMS(QUERY_TIMEOUT_MS).lean().exec();
    if (!row) throw new RouteError("Assessment not found.", 404, "ASSESSMENT_NOT_FOUND");
    const current = await reauthorize(request, admin);
    if (includeAnswerKey && !await model.exists({ _id: id, status: "draft", version: row.version }).maxTimeMS(QUERY_TIMEOUT_MS).exec()) throw new RouteError("Assessment changed. Refresh and retry.", 409, "ASSESSMENT_CONFLICT");
    return json(requestId, { success: true, data: { assessment: serializeAssessment(row, new Date(), true, includeAnswerKey), viewer: getViewer(current), permissions: current.effectivePermissions, configuration: getPolicyConfiguration() }, requestId });
  } catch (error) { return handleError(error, requestId); }
}

const editableFields = ["title", "description", "domain", "module", "weekNumber", "topics", "questions", "instructions"] as const;

async function mutate(request: NextRequest, context: Context): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertSameOrigin(request);
    const admin = await authenticate(request);
    const id = await resolveId(context);
    const body = await readBody(request);
    const action = text(body.action, 20, "Action", 1).toLowerCase();
    if (!["edit", "publish", "lock", "archive"].includes(action)) throw new RouteError("Unsupported lifecycle action.");
    if (request.nextUrl.search) throw new RouteError("Mutation query parameters are not supported.");
    if (action !== "edit") await reauthorize(request, admin, true);
    const expectedVersion = integer(body.version, 1, Number.MAX_SAFE_INTEGER - 1, "Assessment version");
    const allowed = new Set<string>(["action", "version", ...(action === "edit" ? editableFields : [])]);
    if (Object.keys(body).some(key => !allowed.has(key))) throw new RouteError("Unsupported request fields.");
    const model = await getWeeklyAssessmentModel();
    const row = await model.findById(id).select("+questions.correctOptionIndex +questions.explanation").maxTimeMS(QUERY_TIMEOUT_MS).exec();
    if (!row) throw new RouteError("Assessment not found.", 404, "ASSESSMENT_NOT_FOUND");
    if (row.version !== expectedVersion) throw new RouteError("Refresh the assessment before saving.", 409, "ASSESSMENT_CONFLICT");
    if (row.assessmentType !== "mcq" || row.get("scheduleMode") !== "enrollment") throw new RouteError("Legacy assessments are read-only here.", 409, "LEGACY_ASSESSMENT");
    const currentStatus = row.status;
    const target = action === "publish" ? "published" : action === "lock" ? "locked" : action === "archive" ? "archived" : "draft";
    if (action !== "edit" && currentStatus === target) {
      await reauthorize(request, admin, action !== "edit");
      return json(requestId, { success: true, data: { assessment: serializeAssessment(row.toObject(), new Date(), true, false) }, requestId });
    }
    if (((action === "edit" || action === "publish") && currentStatus !== "draft") || (action === "lock" && currentStatus !== "published") || (action === "archive" && currentStatus !== "draft" && currentStatus !== "locked")) throw new RouteError("Invalid assessment lifecycle transition.", 409, "INVALID_TRANSITION");
    const attempts = await getWeeklyAssessmentAttemptModel();
    if (currentStatus === "draft" && await attempts.exists({ assessmentId: row._id }).maxTimeMS(QUERY_TIMEOUT_MS).exec()) throw new RouteError("Assessment already has student attempts.", 409, "ATTEMPTS_EXIST");
    if (action === "lock" && new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "long" }).format(new Date()) === "Saturday") throw new RouteError("Reusable assessments cannot be locked during Saturday examinations.", 409, "EXAM_WINDOW_OPEN");
    if ((action === "lock" || action === "archive") && await attempts.exists({ assessmentId: row._id, status: "in-progress" }).maxTimeMS(QUERY_TIMEOUT_MS).exec()) throw new RouteError("Finalize outstanding attempts before closing this assessment.", 409, "ACTIVE_ATTEMPTS");
    const actor = admin.adminId || admin.id;
    if (!actor || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,149}$/.test(actor)) throw new RouteError("Invalid administrator identity.", 403);
    if (action === "edit" || action === "publish") {
      const stored = row.toObject();
      const input: AnyRecord = {};
      for (const key of editableFields) input[key] = stored[key];
      for (const key of editableFields) if (Object.prototype.hasOwnProperty.call(body, key)) input[key] = body[key];
      input.status = target;
      const parsed = parseAssessmentBody(input, await getActiveMainAdminDomains(), admin);
      const duplicate = await model.exists({ _id: { $ne: row._id }, domainKey: parsed.domainKey, weekNumber: parsed.weekNumber, assessmentType: "mcq", scheduleMode: "enrollment" }).maxTimeMS(QUERY_TIMEOUT_MS).exec();
      if (duplicate) throw new RouteError("A reusable assessment already exists for this domain and learning week.", 409, "ASSESSMENT_ALREADY_EXISTS");
      for (const key of editableFields) row.set(key, parsed[key]);
      for (const key of ["domainKey", "eligiblePlanCodes", "totalMarks", "questionCount", "passingMarks", "scheduleMode", "startAt", "dueAt", "schemaVersion", "durationMinutes", "maxAttempts", "negativeMarking", "lateSubmissionAllowed", "lateSubmissionGraceMinutes", "securityPolicy", "timezone"] as const) row.set(key, parsed[key]);
      const domain = (await getActiveMainAdminDomains()).find(item => item.key === parsed.domainKey);
      if (!domain || !parsed.eligiblePlanCodes.some(code => domain.eligiblePlanCodes.includes(code))) throw new RouteError("Internship domain or plan is no longer available.", 409, "PLAN_NOT_AVAILABLE");
    }
    const current = await reauthorize(request, admin, action !== "edit");
    if ((action === "lock" || action === "archive") && await attempts.exists({ assessmentId: row._id, status: "in-progress" }).maxTimeMS(QUERY_TIMEOUT_MS).exec()) throw new RouteError("Finalize outstanding attempts before closing this assessment.", 409, "ACTIVE_ATTEMPTS");
    if (action === "lock" && new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "long" }).format(new Date()) === "Saturday") throw new RouteError("Reusable assessments cannot be locked during Saturday examinations.", 409, "EXAM_WINDOW_OPEN");
    row.set("status", target);
    row.set("updatedByAdminId", actor);
    if (action === "publish") row.set("publishedByAdminId", actor);
    if (action === "lock") row.set("lockedByAdminId", actor);
    if (action === "archive") row.set("archivedByAdminId", actor);
    row.$where = { version: expectedVersion, status: currentStatus };
    await row.save();
    if (row.version !== expectedVersion + 1 && row.version !== expectedVersion) throw new RouteError("Assessment version changed. Refresh before continuing.", 409, "ASSESSMENT_CONFLICT");
    return json(requestId, { success: true, message: "Assessment lifecycle updated successfully.", data: { assessment: serializeAssessment(row.toObject(), new Date(), true, false), permissions: current.effectivePermissions }, requestId });
  } catch (error) { return handleError(error, requestId); }
}

export const PATCH = mutate;
export const PUT = mutate;
export async function OPTIONS(): Promise<NextResponse> {
  return secure(new NextResponse(null, { status: 204, headers: { Allow: "GET, PATCH, PUT, OPTIONS" } }), randomUUID());
}
function methodNotAllowed(): NextResponse {
  const response = failure(randomUUID(), 405, "METHOD_NOT_ALLOWED", "Use PATCH or PUT for lifecycle changes. Permanent deletion is not permitted.");
  response.headers.set("Allow", "GET, PATCH, PUT, OPTIONS");
  return response;
}
export const POST = methodNotAllowed;
export const DELETE = methodNotAllowed;
