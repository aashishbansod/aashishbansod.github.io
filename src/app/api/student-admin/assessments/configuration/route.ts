import { randomUUID } from "node:crypto";
import { Schema, type Connection, type Model } from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import connectDB, { connectStudentDB } from "@/lib/db";
import InternshipModel from "@/models/Internship";
import {
  requireStudentAdminPermissions,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
} from "@/lib/student-admin-auth";
import {
  normalizeWeeklyAssessmentDomain,
  normalizeWeeklyAssessmentPlanCode,
  WEEKLY_ASSESSMENT_LIMITS,
  WEEKLY_ASSESSMENT_PLAN_CODES,
  WEEKLY_ASSESSMENT_PLAN_CONFIG,
  WEEKLY_ASSESSMENT_SECURITY_POLICY,
  type WeeklyAssessmentPlanCode,
} from "@/models/WeeklyAssessment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const COLLECTION_NAME = "weekly_assessment_configurations";
const MODEL_NAME = "WeeklyAssessmentConfiguration";
const CONFIG_KEY = "weekly-assessment-defaults";
const MAX_BODY_BYTES = 128 * 1024;
const MAX_DOMAIN_OVERRIDES = 200;
const QUERY_TIMEOUT_MS = 15000;
const SCHEMA_VERSION = 3;

const ALLOWED_FORMATS = [
  "zip",
  "pdf",
  "images",
  "github",
  "multiple",
] as const;

type SubmissionFormat = (typeof ALLOWED_FORMATS)[number];

type AnyRecord = Record<string, unknown>;

type AuthenticatedAdmin = Awaited<
  ReturnType<typeof requireStudentAdminPermissions>
>;

interface LegacySettings {
  totalMarks: number;
  passingMarks: number;
  maxAttempts: number;
  submissionWindowDays: number;
  submissionFormat: SubmissionFormat;
  lateSubmissionAllowed: boolean;
  lateSubmissionGraceMinutes: number;
  timezone: string;
}

interface McqSettings {
  assessmentType: "mcq";
  enabled: boolean;
  questionCount: number;
  optionsPerQuestion: number;
  durationMinutes: number;
  durationSeconds: number;
  marksPerQuestion: number;
  totalMarks: number;
  passingMarks: number;
  maxAttempts: number;
  assessmentDay: "Saturday";
  timezone: string;
  negativeMarking: boolean;
  lateSubmissionAllowed: boolean;
  lateSubmissionGraceMinutes: number;
  eligiblePlanCodes: WeeklyAssessmentPlanCode[];
}

interface DomainRecord {
  name: string;
  domain: string;
  key: string;
  domainKey: string;
  isActive: true;
  enabled: boolean;
  eligiblePlanCodes: WeeklyAssessmentPlanCode[];
  planCodes: WeeklyAssessmentPlanCode[];
}

interface LegacyDomainOverride extends LegacySettings {
  domain: string;
  domainKey: string;
  enabled: boolean;
  updatedAt: Date;
}

interface McqDomainOverride extends McqSettings {
  domain: string;
  domainKey: string;
  updatedAt: Date;
}

interface ConfigurationRecord {
  configKey: string;
  globalDefaults: LegacySettings;
  domainOverrides: LegacyDomainOverride[];
  mcqDefaults?: McqSettings;
  mcqDomainOverrides?: McqDomainOverride[];
  schemaVersion?: number;
  version: number;
  updatedByAdminId: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const LEGACY_DEFAULTS: LegacySettings = {
  totalMarks: 100,
  passingMarks: 40,
  maxAttempts: 1,
  submissionWindowDays: 7,
  submissionFormat: "zip",
  lateSubmissionAllowed: false,
  lateSubmissionGraceMinutes: 0,
  timezone: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
};

const MCQ_DEFAULTS: McqSettings = {
  assessmentType: "mcq",
  enabled: true,
  questionCount: WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
  optionsPerQuestion:
    WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION,
  durationMinutes:
    WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
  durationSeconds:
    WEEKLY_ASSESSMENT_LIMITS.DURATION_SECONDS,
  marksPerQuestion: 1,
  totalMarks: 30,
  passingMarks: 0,
  maxAttempts: 1,
  assessmentDay: "Saturday",
  timezone: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
  negativeMarking: false,
  lateSubmissionAllowed: false,
  lateSubmissionGraceMinutes: 0,
  eligiblePlanCodes: [...WEEKLY_ASSESSMENT_PLAN_CODES],
};

class RouteError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    message: string,
    status = 400,
    code = "INVALID_CONFIGURATION",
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

function cleanString(
  value: unknown,
  maximum = 200,
): string {
  return typeof value === "string"
    ? value.trim().slice(0, maximum)
    : "";
}

function strictString(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number,
): string {
  if (typeof value !== "string") {
    throw new RouteError(`${label} must be text.`);
  }

  const result = value.trim();

  if (
    result.length < minimum ||
    result.length > maximum ||
    result.includes("\u0000")
  ) {
    throw new RouteError(`${label} is invalid.`);
  }

  return result;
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

function booleanValue(
  value: unknown,
  fallback: boolean,
  label: string,
): boolean {
  if (value === undefined) {
    return fallback;
  }

  if (typeof value !== "boolean") {
    throw new RouteError(
      `${label} must be a boolean.`,
    );
  }

  return value;
}

function validDate(
  value: unknown,
): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

function isoDate(
  value: unknown,
): string | null {
  return validDate(value)
    ? value.toISOString()
    : null;
}

function validAdminIdentifier(
  value: unknown,
): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,149}$/.test(
      value,
    )
  );
}

function getAdminIdentifier(
  administrator: AuthenticatedAdmin,
): string {
  const id =
    administrator.adminId ||
    administrator.id;

  if (!validAdminIdentifier(id)) {
    throw new RouteError(
      "Authenticated administrator identity is invalid.",
      403,
      "INVALID_ADMIN_IDENTITY",
    );
  }

  return id;
}

function validateTimezone(
  value: unknown,
): string {
  const timezone = strictString(
    value,
    "Timezone",
    1,
    80,
  );

  try {
    new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone,
    });
  } catch {
    throw new RouteError(
      "The selected timezone is invalid.",
    );
  }

  return timezone;
}

function parsePlanCodes(
  value: unknown,
  allowed: readonly WeeklyAssessmentPlanCode[] =
    WEEKLY_ASSESSMENT_PLAN_CODES,
): WeeklyAssessmentPlanCode[] {
  const raw =
    value === undefined ||
    value === "all"
      ? [...allowed]
      : Array.isArray(value)
        ? value
        : typeof value === "string"
          ? [value]
          : null;

  if (
    !raw ||
    raw.length < 1 ||
    raw.length > 3
  ) {
    throw new RouteError(
      "Select between one and three eligible internship plans.",
    );
  }

  const result: WeeklyAssessmentPlanCode[] = [];

  for (const item of raw) {
    const code =
      normalizeWeeklyAssessmentPlanCode(item);

    if (!code || !allowed.includes(code)) {
      throw new RouteError(
        "An internship plan is invalid or unavailable for the selected domain.",
        422,
        "INVALID_PLAN",
      );
    }

    if (result.includes(code)) {
      throw new RouteError(
        "Duplicate internship plans are not allowed.",
      );
    }

    result.push(code);
  }

  return WEEKLY_ASSESSMENT_PLAN_CODES.filter(
    (code) => result.includes(code),
  );
}

function parseLegacySettings(
  value: unknown,
  fallback: LegacySettings = LEGACY_DEFAULTS,
): LegacySettings {
  if (!isRecord(value)) {
    throw new RouteError(
      "Legacy assessment settings are invalid.",
    );
  }

  const totalMarks = integer(
    value.totalMarks ?? fallback.totalMarks,
    1,
    10000,
    "Total marks",
  );

  const passingMarks = integer(
    value.passingMarks ?? fallback.passingMarks,
    0,
    totalMarks,
    "Passing marks",
  );

  const maxAttempts = integer(
    value.maxAttempts ?? fallback.maxAttempts,
    1,
    10,
    "Maximum attempts",
  );

  const submissionWindowDays = integer(
    value.submissionWindowDays ??
      fallback.submissionWindowDays,
    1,
    90,
    "Submission window",
  );

  const submissionFormat = strictString(
    value.submissionFormat ??
      fallback.submissionFormat,
    "Submission format",
    1,
    20,
  ) as SubmissionFormat;

  if (
    !ALLOWED_FORMATS.includes(submissionFormat)
  ) {
    throw new RouteError(
      "Select a supported submission format.",
    );
  }

  const lateSubmissionAllowed = booleanValue(
    value.lateSubmissionAllowed,
    fallback.lateSubmissionAllowed,
    "Late submission",
  );

  const grace = integer(
    value.lateSubmissionGraceMinutes ??
      fallback.lateSubmissionGraceMinutes,
    0,
    10080,
    "Late submission grace",
  );

  return {
    totalMarks,
    passingMarks,
    maxAttempts,
    submissionWindowDays,
    submissionFormat,
    lateSubmissionAllowed,
    lateSubmissionGraceMinutes:
      lateSubmissionAllowed ? grace : 0,
    timezone: validateTimezone(
      value.timezone ?? fallback.timezone,
    ),
  };
}

function assertFixedValue(
  value: unknown,
  expected: string | number | boolean,
  label: string,
): void {
  if (value === undefined) {
    return;
  }

  const normalized =
    typeof expected === "number" &&
    typeof value === "string" &&
    /^\d+$/.test(value.trim())
      ? Number(value)
      : value;

  if (normalized !== expected) {
    throw new RouteError(
      `${label} is controlled by the mandatory examination policy.`,
      422,
      "IMMUTABLE_EXAMINATION_POLICY",
    );
  }
}

function validateSecurityPolicy(
  value: unknown,
): void {
  if (value === undefined) {
    return;
  }

  if (!isRecord(value)) {
    throw new RouteError(
      "Examination security policy is invalid.",
    );
  }

  for (const [key, expected] of Object.entries(
    WEEKLY_ASSESSMENT_SECURITY_POLICY,
  )) {
    assertFixedValue(
      value[key],
      expected,
      key,
    );
  }
}

function parseMcqSettings(
  value: unknown,
  fallback: McqSettings = MCQ_DEFAULTS,
  allowedPlans: readonly WeeklyAssessmentPlanCode[] =
    WEEKLY_ASSESSMENT_PLAN_CODES,
): McqSettings {
  if (!isRecord(value)) {
    throw new RouteError(
      "MCQ assessment settings are invalid.",
    );
  }

  assertFixedValue(
    value.assessmentType,
    "mcq",
    "Assessment type",
  );

  assertFixedValue(
    value.questionCount,
    WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
    "Question count",
  );

  assertFixedValue(
    value.optionsPerQuestion,
    WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION,
    "Options per question",
  );

  assertFixedValue(
    value.durationMinutes,
    WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
    "Assessment duration",
  );

  assertFixedValue(
    value.durationSeconds,
    WEEKLY_ASSESSMENT_LIMITS.DURATION_SECONDS,
    "Assessment duration in seconds",
  );

  assertFixedValue(
    value.maxAttempts,
    1,
    "Maximum attempts",
  );

  assertFixedValue(
    value.assessmentDay,
    "Saturday",
    "Assessment day",
  );

  assertFixedValue(
    value.timezone,
    WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    "Assessment timezone",
  );

  assertFixedValue(
    value.negativeMarking,
    false,
    "Negative marking",
  );

  assertFixedValue(
    value.lateSubmissionAllowed,
    false,
    "Late submission",
  );

  assertFixedValue(
    value.lateSubmissionGraceMinutes,
    0,
    "Late submission grace",
  );

  validateSecurityPolicy(value.securityPolicy);

  for (const [key, expected] of Object.entries(
    WEEKLY_ASSESSMENT_SECURITY_POLICY,
  )) {
    assertFixedValue(
      value[key],
      expected,
      key,
    );
  }

  assertFixedValue(value.marksPerQuestion, 1, "Marks per question");
  assertFixedValue(value.totalMarks, 30, "Total marks");
  assertFixedValue(value.passingMarks, 0, "Passing marks");
  assertFixedValue(value.passingRequired, false, "Passing requirement");
  assertFixedValue(value.scheduleMode, "enrollment", "Schedule mode");
  assertFixedValue(value.resultMode, "score-only", "Result mode");
  const marksPerQuestion = 1;
  const totalMarks = 30;
  const passingMarks = 0;
  if (value.eligiblePlanCodes !== undefined || value.planCodes !== undefined) {
    parsePlanCodes(value.eligiblePlanCodes ?? value.planCodes, allowedPlans);
  }
  const eligiblePlanCodes = [...allowedPlans];

  return {
    ...MCQ_DEFAULTS,
    enabled: booleanValue(
      value.enabled,
      fallback.enabled,
      "MCQ assessment availability",
    ),
    marksPerQuestion,
    totalMarks,
    passingMarks,
    eligiblePlanCodes,
  };
}

const legacySettingsFields = {
  totalMarks: {
    type: Number,
    required: true,
    min: 1,
    max: 10000,
    default: LEGACY_DEFAULTS.totalMarks,
  },
  passingMarks: {
    type: Number,
    required: true,
    min: 0,
    max: 10000,
    default: LEGACY_DEFAULTS.passingMarks,
  },
  maxAttempts: {
    type: Number,
    required: true,
    min: 1,
    max: 10,
    default: LEGACY_DEFAULTS.maxAttempts,
  },
  submissionWindowDays: {
    type: Number,
    required: true,
    min: 1,
    max: 90,
    default: LEGACY_DEFAULTS.submissionWindowDays,
  },
  submissionFormat: {
    type: String,
    required: true,
    enum: ALLOWED_FORMATS,
    default: LEGACY_DEFAULTS.submissionFormat,
  },
  lateSubmissionAllowed: {
    type: Boolean,
    default: false,
  },
  lateSubmissionGraceMinutes: {
    type: Number,
    min: 0,
    max: 10080,
    default: 0,
  },
  timezone: {
    type: String,
    required: true,
    trim: true,
    maxlength: 80,
    default: LEGACY_DEFAULTS.timezone,
  },
};

const mcqSettingsFields = {
  assessmentType: {
    type: String,
    enum: ["mcq"],
    default: "mcq",
    required: true,
  },
  enabled: {
    type: Boolean,
    default: true,
  },
  questionCount: {
    type: Number,
    required: true,
    enum: [30],
    default: 30,
  },
  optionsPerQuestion: {
    type: Number,
    required: true,
    enum: [4],
    default: 4,
  },
  durationMinutes: {
    type: Number,
    required: true,
    enum: [15],
    default: 15,
  },
  durationSeconds: {
    type: Number,
    required: true,
    enum: [900],
    default: 900,
  },
  marksPerQuestion: { type: Number, required: true, enum: [1], default: 1 },
  totalMarks: { type: Number, required: true, enum: [30], default: 30 },
  passingMarks: { type: Number, required: true, enum: [0], default: 0 },
  maxAttempts: {
    type: Number,
    required: true,
    enum: [1],
    default: 1,
  },
  assessmentDay: {
    type: String,
    enum: ["Saturday"],
    default: "Saturday",
    required: true,
  },
  timezone: {
    type: String,
    enum: [WEEKLY_ASSESSMENT_LIMITS.TIMEZONE],
    default: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    required: true,
  },
  negativeMarking: {
    type: Boolean,
    default: false,
    validate: {
      validator: (value: boolean) =>
        value === false,
      message: "Negative marking is disabled.",
    },
  },
  lateSubmissionAllowed: {
    type: Boolean,
    default: false,
    validate: {
      validator: (value: boolean) =>
        value === false,
      message: "Late submissions are disabled.",
    },
  },
  lateSubmissionGraceMinutes: {
    type: Number,
    enum: [0],
    default: 0,
  },
  eligiblePlanCodes: {
    type: [String],
    enum: WEEKLY_ASSESSMENT_PLAN_CODES,
    default: () => [
      ...WEEKLY_ASSESSMENT_PLAN_CODES,
    ],
    validate: {
      validator: (values: string[]) =>
        Array.isArray(values) &&
        values.length >= 1 &&
        values.length <= 3 &&
        new Set(values).size === values.length &&
        values.every(
          (value) =>
            normalizeWeeklyAssessmentPlanCode(
              value,
            ) === value,
        ),
      message: "Eligible internship plans are invalid.",
    },
  },
};

const domainIdentityFields = {
  domain: {
    type: String,
    required: true,
    trim: true,
    maxlength: 150,
  },
  domainKey: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    maxlength: 160,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
};

const legacySettingsSchema = new Schema(
  legacySettingsFields,
  {
    _id: false,
    strict: "throw",
  },
);

const legacyOverrideSchema = new Schema(
  {
    ...domainIdentityFields,
    ...legacySettingsFields,
    enabled: {
      type: Boolean,
      default: true,
    },
  },
  {
    _id: false,
    strict: "throw",
  },
);

const mcqSettingsSchema = new Schema(
  mcqSettingsFields,
  {
    _id: false,
    strict: "throw",
  },
);

const mcqOverrideSchema = new Schema(
  {
    ...domainIdentityFields,
    ...mcqSettingsFields,
  },
  {
    _id: false,
    strict: "throw",
  },
);

const configurationSchema =
  new Schema<ConfigurationRecord>(
    {
      configKey: {
        type: String,
        required: true,
        unique: true,
        immutable: true,
        default: CONFIG_KEY,
        enum: [CONFIG_KEY],
      },
      globalDefaults: {
        type: legacySettingsSchema,
        required: true,
        default: () => ({
          ...LEGACY_DEFAULTS,
        }),
      },
      domainOverrides: {
        type: [legacyOverrideSchema],
        default: [],
        validate: {
          validator: (
            items: LegacyDomainOverride[],
          ) =>
            Array.isArray(items) &&
            items.length <= MAX_DOMAIN_OVERRIDES &&
            new Set(
              items.map(
                (item) => item.domainKey,
              ),
            ).size === items.length,
          message:
            "Legacy domain overrides are invalid.",
        },
      },
      mcqDefaults: {
        type: mcqSettingsSchema,
        default: undefined,
      },
      mcqDomainOverrides: {
        type: [mcqOverrideSchema],
        default: [],
        validate: {
          validator: (
            items: McqDomainOverride[],
          ) =>
            Array.isArray(items) &&
            items.length <= MAX_DOMAIN_OVERRIDES &&
            new Set(
              items.map(
                (item) => item.domainKey,
              ),
            ).size === items.length,
          message:
            "MCQ domain overrides are invalid.",
        },
      },
      schemaVersion: {
        type: Number,
        min: 1,
        max: SCHEMA_VERSION,
        default: SCHEMA_VERSION,
      },
      version: {
        type: Number,
        required: true,
        min: 1,
        default: 1,
        validate: {
          validator: (value: number) =>
            Number.isSafeInteger(value),
          message:
            "Configuration version is invalid.",
        },
      },
      updatedByAdminId: {
        type: String,
        required: true,
        trim: true,
        maxlength: 150,
        validate: {
          validator: validAdminIdentifier,
          message:
            "Administrator identity is invalid.",
        },
      },
    },
    {
      timestamps: true,
      strict: "throw",
      versionKey: false,
      collection: COLLECTION_NAME,
      minimize: false,
      autoIndex:
        process.env.NODE_ENV !== "production",
    },
  );

configurationSchema.pre(
  "validate",
  function validateConfiguration() {
    try {
      parseLegacySettings(
        this.globalDefaults,
      );

      for (const override of
        this.domainOverrides ?? []) {
        parseLegacySettings(override);

        if (
          normalizeWeeklyAssessmentDomain(
            override.domain,
          ) !== override.domainKey
        ) {
          this.invalidate(
            "domainOverrides",
            "Legacy domain identity is invalid.",
          );
        }
      }

      if (this.mcqDefaults) {
        parseMcqSettings(
          this.mcqDefaults,
        );
      }

      for (const override of
        this.mcqDomainOverrides ?? []) {
        parseMcqSettings(override);

        if (
          normalizeWeeklyAssessmentDomain(
            override.domain,
          ) !== override.domainKey
        ) {
          this.invalidate(
            "mcqDomainOverrides",
            "MCQ domain identity is invalid.",
          );
        }
      }
    } catch (error) {
      this.invalidate(
        "configKey",
        error instanceof Error
          ? error.message
          : "Configuration validation failed.",
      );
    }
  },
);

const modelRegistry = new WeakMap<
  Connection,
  Model<ConfigurationRecord>
>();

async function getConfigurationModel(): Promise<
  Model<ConfigurationRecord>
> {
  const connection =
    await connectStudentDB();

  const cached =
    modelRegistry.get(connection);

  if (cached) {
    return cached;
  }

  const existing = connection.models[
    MODEL_NAME
  ] as
    | Model<ConfigurationRecord>
    | undefined;

  if (existing) {
    modelRegistry.set(
      connection,
      existing,
    );

    return existing;
  }

  const model =
    connection.model<ConfigurationRecord>(
      MODEL_NAME,
      configurationSchema,
      COLLECTION_NAME,
    );

  modelRegistry.set(
    connection,
    model,
  );

  return model;
}

function secure(
  response: NextResponse,
  requestId: string,
): NextResponse {
  response.headers.set(
    "Cache-Control",
    "private, no-store, no-cache, must-revalidate, max-age=0",
  );

  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  response.headers.set("Vary", "Cookie");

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
    "Cross-Origin-Resource-Policy",
    "same-origin",
  );

  response.headers.set(
    "X-Request-Id",
    requestId,
  );

  return response;
}

function json(
  requestId: string,
  body: unknown,
  status = 200,
): NextResponse {
  return secure(
    NextResponse.json(body, {
      status,
    }),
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
    if (
      error.code === 11000 ||
      error.name === "VersionError" ||
      error.name === "DocumentNotFoundError"
    ) {
      return failure(
        requestId,
        409,
        "CONFIGURATION_CONFLICT",
        "Configuration changed in another session. Refresh before saving.",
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
        "CONFIGURATION_VALIDATION_FAILED",
        "The configuration does not satisfy the required examination policy.",
      );
    }

    if (
      error.code === 50 ||
      error.name === "MongoServerSelectionError" ||
      error.name === "MongoNetworkError" ||
      error.name === "MongooseServerSelectionError"
    ) {
      return failure(
        requestId,
        503,
        "CONFIGURATION_SERVICE_UNAVAILABLE",
        "The assessment configuration service is temporarily unavailable.",
      );
    }
  }

  console.error(
    "[WEEKLY_ASSESSMENT_CONFIGURATION]",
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
    "CONFIGURATION_INTERNAL_ERROR",
    "Unable to complete the assessment configuration request.",
  );
}

function assertSameOrigin(
  request: NextRequest,
): void {
  const origin =
    request.headers.get("origin");

  const fetchSite =
    request.headers.get("sec-fetch-site");

  if (
    !origin ||
    origin === "null" ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    throw new RouteError(
      "A valid same-origin request is required.",
      403,
      "INVALID_ORIGIN",
    );
  }

  const allowedOrigins =
    new Set<string>();

  for (const configuredUrl of [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ]) {
    if (!configuredUrl) {
      continue;
    }

    try {
      const url =
        new URL(configuredUrl);

      if (
        url.protocol === "https:" ||
        (
          process.env.NODE_ENV !==
            "production" &&
          url.protocol === "http:"
        )
      ) {
        allowedOrigins.add(url.origin);
      }
    } catch {
      continue;
    }
  }

  const requestUrl =
    new URL(request.url);

  if (
    process.env.NODE_ENV !==
      "production" &&
    [
      "localhost",
      "127.0.0.1",
      "[::1]",
    ].includes(requestUrl.hostname)
  ) {
    allowedOrigins.add(
      requestUrl.origin,
    );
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
    request.headers.get(
      "content-type",
    ) ?? ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (
    contentType !==
    "application/json"
  ) {
    throw new RouteError(
      "Send configuration as application/json.",
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
  }

  const contentLength =
    request.headers.get(
      "content-length",
    );

  if (contentLength !== null) {
    if (
      !/^\d+$/.test(contentLength)
    ) {
      throw new RouteError(
        "Content length is invalid.",
      );
    }

    const size =
      Number(contentLength);

    if (
      !Number.isSafeInteger(size) ||
      size > MAX_BODY_BYTES
    ) {
      throw new RouteError(
        "Configuration payload is too large.",
        413,
        "PAYLOAD_TOO_LARGE",
      );
    }
  }

  if (!request.body) {
    throw new RouteError(
      "Configuration request body is required.",
    );
  }

  const reader =
    request.body.getReader();

  const decoder =
    new TextDecoder("utf-8", {
      fatal: true,
    });

  let totalBytes = 0;
  let content = "";

  try {
    while (true) {
      const result =
        await reader.read();

      if (result.done) {
        break;
      }

      totalBytes +=
        result.value.byteLength;

      if (
        totalBytes > MAX_BODY_BYTES
      ) {
        await reader.cancel();

        throw new RouteError(
          "Configuration payload is too large.",
          413,
          "PAYLOAD_TOO_LARGE",
        );
      }

      content += decoder.decode(
        result.value,
        {
          stream: true,
        },
      );
    }

    content += decoder.decode();
  } catch (error) {
    if (error instanceof RouteError) {
      throw error;
    }

    throw new RouteError(
      "Configuration request body could not be read.",
    );
  } finally {
    reader.releaseLock();
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    throw new RouteError(
      "Configuration contains invalid JSON.",
    );
  }

  if (!isRecord(parsed)) {
    throw new RouteError(
      "Configuration must be a JSON object.",
    );
  }

  return parsed;
}

async function authenticate(
  request: NextRequest,
  write = false,
): Promise<AuthenticatedAdmin> {
  const administrator = await requireStudentAdminPermissions(
    request,
    write ? ["internships", "manageInternshipAssessments", "settings"] : ["internships", "manageInternshipAssessments"],
  );
  if (administrator.mainAdminApproved !== true) {
    throw new RouteError("Main Admin approval is required.", 403, "MAIN_ADMIN_APPROVAL_REQUIRED");
  }
  return administrator;
}

async function getActiveDomains(): Promise<
  DomainRecord[]
> {
  await connectDB();

  const records =
    await InternshipModel.find({
      status: "active",
      domain: {
        $type: "string",
        $ne: "",
      },
    })
      .select(
        "domain assessmentDomain planCode status",
      )
      .maxTimeMS(QUERY_TIMEOUT_MS)
      .lean()
      .exec();

  const domains = new Map<
    string,
    DomainRecord
  >();

  for (const record of records) {
    const raw =
      record as unknown as AnyRecord;

    const planCode =
      normalizeWeeklyAssessmentPlanCode(
        raw.planCode,
      );

    if (!planCode) {
      continue;
    }

    for (const candidate of [
      raw.domain,
      raw.assessmentDomain,
    ]) {
      if (
        typeof candidate !== "string" ||
        candidate.trim().length < 2 ||
        candidate.trim().length > 120
      ) {
        continue;
      }

      const name =
        candidate.trim();

      const key =
        normalizeWeeklyAssessmentDomain(
          name,
        );

      if (!key) {
        continue;
      }

      const existing =
        domains.get(key);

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
        domain: name,
        key,
        domainKey: key,
        isActive: true,
        enabled: true,
        eligiblePlanCodes: [
          planCode,
        ],
        planCodes: [
          planCode,
        ],
      });
    }
  }

  return Array.from(
    domains.values(),
  )
    .map((domain) => {
      const plans =
        WEEKLY_ASSESSMENT_PLAN_CODES.filter(
          (code) =>
            domain.eligiblePlanCodes.includes(
              code,
            ),
        );

      return {
        ...domain,
        eligiblePlanCodes: plans,
        planCodes: plans,
      };
    })
    .sort((a, b) =>
      a.name.localeCompare(
        b.name,
        "en",
      ),
    );
}

function readStoredLegacySettings(
  value: unknown,
): LegacySettings {
  if (!isRecord(value)) {
    return {
      ...LEGACY_DEFAULTS,
    };
  }

  try {
    return parseLegacySettings(
      value,
    );
  } catch {
    throw new RouteError(
      "Stored legacy configuration requires administrative review.",
      409,
      "INVALID_STORED_CONFIGURATION",
    );
  }
}

function readStoredMcqSettings(
  value: unknown,
): McqSettings {
  if (
    value === undefined ||
    value === null
  ) {
    return {
      ...MCQ_DEFAULTS,
      eligiblePlanCodes: [
        ...WEEKLY_ASSESSMENT_PLAN_CODES,
      ],
    };
  }

  try {
    if (!isRecord(value)) throw new RouteError("Invalid stored MCQ settings.");
    return parseMcqSettings({
      ...value,
      marksPerQuestion: 1,
      totalMarks: 30,
      passingMarks: 0,
      eligiblePlanCodes: [...WEEKLY_ASSESSMENT_PLAN_CODES],
      planCodes: [...WEEKLY_ASSESSMENT_PLAN_CODES],
    });
  } catch {
    throw new RouteError(
      "Stored MCQ configuration requires administrative review.",
      409,
      "INVALID_STORED_MCQ_CONFIGURATION",
    );
  }
}

function readStoredLegacyOverrides(
  value: unknown,
): LegacyDomainOverride[] {
  if (value === undefined) {
    return [];
  }

  if (
    !Array.isArray(value) ||
    value.length >
      MAX_DOMAIN_OVERRIDES
  ) {
    throw new RouteError(
      "Stored legacy domain overrides are invalid.",
      409,
      "INVALID_STORED_CONFIGURATION",
    );
  }

  const seen = new Set<string>();

  return value.map((item) => {
    if (!isRecord(item)) {
      throw new RouteError(
        "Stored legacy domain override is invalid.",
        409,
        "INVALID_STORED_CONFIGURATION",
      );
    }

    const domain =
      cleanString(item.domain, 150);

    const domainKey =
      normalizeWeeklyAssessmentDomain(
        domain,
      );

    if (
      !domainKey ||
      seen.has(domainKey)
    ) {
      throw new RouteError(
        "Stored legacy domain identities are invalid.",
        409,
        "INVALID_STORED_CONFIGURATION",
      );
    }

    seen.add(domainKey);

    return {
      domain,
      domainKey,
      enabled:
        item.enabled !== false,
      ...readStoredLegacySettings(
        item,
      ),
      updatedAt: validDate(
        item.updatedAt,
      )
        ? item.updatedAt
        : new Date(0),
    };
  });
}

function readStoredMcqOverrides(
  value: unknown,
): McqDomainOverride[] {
  if (value === undefined) {
    return [];
  }

  if (
    !Array.isArray(value) ||
    value.length >
      MAX_DOMAIN_OVERRIDES
  ) {
    throw new RouteError(
      "Stored MCQ domain overrides are invalid.",
      409,
      "INVALID_STORED_CONFIGURATION",
    );
  }

  const seen = new Set<string>();

  return value.map((item) => {
    if (!isRecord(item)) {
      throw new RouteError(
        "Stored MCQ domain override is invalid.",
        409,
        "INVALID_STORED_CONFIGURATION",
      );
    }

    const domain =
      cleanString(item.domain, 150);

    const domainKey =
      normalizeWeeklyAssessmentDomain(
        domain,
      );

    if (
      !domainKey ||
      seen.has(domainKey)
    ) {
      throw new RouteError(
        "Stored MCQ domain identities are invalid.",
        409,
        "INVALID_STORED_CONFIGURATION",
      );
    }

    seen.add(domainKey);

    return {
      domain,
      domainKey,
      ...readStoredMcqSettings(
        item,
      ),
      updatedAt: validDate(
        item.updatedAt,
      )
        ? item.updatedAt
        : new Date(0),
    };
  });
}

function parseLegacyOverrides(
  value: unknown,
  domains: DomainRecord[],
  defaults: LegacySettings,
  now: Date,
): LegacyDomainOverride[] {
  if (
    !Array.isArray(value) ||
    value.length >
      MAX_DOMAIN_OVERRIDES
  ) {
    throw new RouteError(
      "Legacy domain overrides are invalid or exceed the allowed limit.",
    );
  }

  const activeByKey =
    new Map(
      domains.map(
        (domain) => [
          domain.key,
          domain,
        ],
      ),
    );

  const seen = new Set<string>();

  return value.map((item) => {
    if (!isRecord(item)) {
      throw new RouteError(
        "A legacy domain override is invalid.",
      );
    }

    const key =
      normalizeWeeklyAssessmentDomain(
        item.domainKey ??
          item.domain,
      );

    const domain =
      activeByKey.get(key);

    if (!domain) {
      throw new RouteError(
        "A selected domain is no longer active in Main Admin internships.",
        409,
        "DOMAIN_NOT_ACTIVE",
      );
    }

    if (seen.has(key)) {
      throw new RouteError(
        `Duplicate override for ${domain.name}.`,
      );
    }

    seen.add(key);

    return {
      domain: domain.name,
      domainKey: domain.key,
      enabled: booleanValue(
        item.enabled,
        true,
        "Domain override availability",
      ),
      ...parseLegacySettings(
        item,
        defaults,
      ),
      updatedAt: now,
    };
  });
}

function parseMcqOverrides(
  value: unknown,
  domains: DomainRecord[],
  defaults: McqSettings,
  now: Date,
): McqDomainOverride[] {
  if (
    !Array.isArray(value) ||
    value.length >
      MAX_DOMAIN_OVERRIDES
  ) {
    throw new RouteError(
      "MCQ domain overrides are invalid or exceed the allowed limit.",
    );
  }

  const activeByKey =
    new Map(
      domains.map(
        (domain) => [
          domain.key,
          domain,
        ],
      ),
    );

  const seen = new Set<string>();

  return value.map((item) => {
    if (!isRecord(item)) {
      throw new RouteError(
        "An MCQ domain override is invalid.",
      );
    }

    const key =
      normalizeWeeklyAssessmentDomain(
        item.domainKey ??
          item.domain,
      );

    const domain =
      activeByKey.get(key);

    if (!domain) {
      throw new RouteError(
        "A selected MCQ domain is no longer active.",
        409,
        "DOMAIN_NOT_ACTIVE",
      );
    }

    if (seen.has(key)) {
      throw new RouteError(
        `Duplicate MCQ override for ${domain.name}.`,
      );
    }

    seen.add(key);

    const allowedPlans =
      domain.eligiblePlanCodes.filter(
        (code) =>
          defaults.eligiblePlanCodes.includes(
            code,
          ),
      );

    if (
      allowedPlans.length === 0
    ) {
      throw new RouteError(
        `No eligible internship plans are enabled for ${domain.name}.`,
        422,
        "NO_ELIGIBLE_DOMAIN_PLANS",
      );
    }

    return {
      domain: domain.name,
      domainKey: domain.key,
      ...parseMcqSettings(
        item,
        defaults,
        allowedPlans,
      ),
      updatedAt: now,
    };
  });
}

function preserveInactiveOverrides<
  T extends {
    domainKey: string;
  },
>(
  current: T[],
  updated: T[],
  domains: DomainRecord[],
): T[] {
  const activeKeys =
    new Set(
      domains.map(
        (domain) => domain.key,
      ),
    );

  const result = [
    ...current.filter(
      (item) =>
        !activeKeys.has(
          item.domainKey,
        ),
    ),
    ...updated,
  ];

  if (
    result.length >
    MAX_DOMAIN_OVERRIDES
  ) {
    throw new RouteError(
      "The total number of stored domain overrides exceeds the allowed limit.",
      409,
      "DOMAIN_OVERRIDE_LIMIT",
    );
  }

  return result;
}

function serializeMcqSettings(
  settings: McqSettings,
) {
  return {
    ...settings,
    type: "mcq",
    mode: "mcq",
    format: "mcq",
    assessmentFormat: "mcq",
    mcqEnabled: settings.enabled,
    numberOfQuestions:
      settings.questionCount,
    questionsPerAssessment:
      settings.questionCount,
    duration:
      settings.durationMinutes,
    timeLimitMinutes:
      settings.durationMinutes,
    timeLimitSeconds:
      settings.durationSeconds,
    planCodes: [
      ...settings.eligiblePlanCodes,
    ],
    passingPercentage: 0,
    passingRequired: false,
    resultMode: "score-only",
    resultStatus: "completed",
    scheduleMode: "enrollment",
    automaticPlanEligibility: true,
    sharedDomainWeekBank: true,
    assessmentWindow: { opensAt: "00:00", closesAt: "00:00", closesOn: "Sunday", timezone: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE, endExclusive: true },
    resultMetrics: ["correctCount", "wrongCount", "unansweredCount", "score", "accuracy", "timeTakenSeconds"],
    securityPolicy: {
      ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
    },
    ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
  };
}

function getPlanCatalog() {
  return WEEKLY_ASSESSMENT_PLAN_CODES.map(
    (code) => {
      const plan =
        WEEKLY_ASSESSMENT_PLAN_CONFIG[
          code
        ];

      return {
        ...plan,
        planCode: code,
        name:
          plan.durationMonths === 1
            ? "1 Month Internship"
            : `${plan.durationMonths} Months Internship`,
        price: plan.amount,
        priceInPaise:
          plan.amountInPaise,
        currency: "INR",
        assessmentDay: "Saturday",
        questionCount:
          WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
        durationMinutes:
          WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
        maxAttempts: 1,
        finalAssessmentRequired: true,
      };
    },
  );
}

function getCapabilities() {
  return {
    mcq: true,
    supportsMCQ: true,
    supportsMcq: true,
    supportsMCQAssessments: true,
    supportsMcqAssessments: true,
    mcqSupported: true,
    mcqCreation: true,
    supportsTaskAssessments: false,
    legacyTaskReadSupported: true,
    legacyTaskCreationSupported: false,
    domainWiseAssessments: true,
    planBasedEligibility: true,
    automaticPlanEligibility: true,
    sharedDomainWeekBank: true,
    enrollmentRelativeScheduling: true,
    scoreOnlyResults: true,
    passingRequired: false,
    archiveSupported: true,
    scheduledAssessments: true,
    saturdayScheduling: true,
    draftCreation: true,
    publishOnCreation: true,
    fixedQuestionCount: true,
    fixedDuration: true,
    securityPolicySupported: true,
    fullscreenPolicySupported: true,
    autoSubmitPolicySupported: true,
    singleAttemptPolicySupported: true,
    studentAttemptEnforcementVerified: false,
    fullscreenEnforcementVerified: false,
    automaticSubmissionVerified: false,
    studentDashboardIntegrationVerified: false,
  };
}

function serializeConfiguration(
  record: ConfigurationRecord | null,
  domains: DomainRecord[],
  administrator: AuthenticatedAdmin,
) {
  const legacyDefaults =
    readStoredLegacySettings(
      record?.globalDefaults,
    );

  const legacyOverrides =
    readStoredLegacyOverrides(
      record?.domainOverrides,
    );

  const mcqDefaults =
    readStoredMcqSettings(
      record?.mcqDefaults,
    );

  const mcqOverrides =
    readStoredMcqOverrides(
      record?.mcqDomainOverrides,
    );

  const activeKeys = new Set(
    domains.map(
      (domain) => domain.key,
    ),
  );

  const overrideByKey =
    new Map(
      mcqOverrides.map(
        (item) => [
          item.domainKey,
          item,
        ],
      ),
    );

  const effectiveDomains =
    domains.map((domain) => {
      const override =
        overrideByKey.get(
          domain.key,
        );

      const settings =
        override ??
        mcqDefaults;

      const eligiblePlanCodes =
        domain.eligiblePlanCodes.filter(
          (code) =>
            mcqDefaults.eligiblePlanCodes.includes(
              code,
            ) &&
            settings.eligiblePlanCodes.includes(
              code,
            ),
        );

      const enabled =
        mcqDefaults.enabled &&
        settings.enabled &&
        eligiblePlanCodes.length > 0;

      return {
        ...domain,
        enabled,
        mcqEnabled: enabled,
        eligiblePlanCodes,
        planCodes:
          eligiblePlanCodes,
        hasOverride:
          Boolean(override),
        effectiveSettings:
          serializeMcqSettings({
            ...settings,
            enabled,
            eligiblePlanCodes,
          }),
      };
    });

  const canManage =
    administrator.mainAdminApproved ===
      true &&
    administrator.effectivePermissions
      .internships === true &&
    administrator.effectivePermissions
      .manageInternshipAssessments === true;

  const canManageConfiguration =
    canManage &&
    administrator.effectivePermissions
      .settings === true;

  const hasAvailableDomain =
    effectiveDomains.some(
      (domain) => domain.enabled,
    );

  const capabilities =
    getCapabilities();

  const configuration =
    serializeMcqSettings(
      mcqDefaults,
    );

  const plans =
    getPlanCatalog();

  const now =
    new Date().toISOString();

  return {
    configKey: CONFIG_KEY,
    schemaVersion: SCHEMA_VERSION,
    configurationVersion:
      record?.version ?? 0,
    version:
      record?.version ?? 0,
    exists:
      record !== null,
    isPersisted:
      record !== null,
    isConfigured: true,
    assessmentType: "mcq",
    assessmentMode: "mcq",
    assessmentFormat: "mcq",
    format: "mcq",
    supportedAssessmentTypes: [
      "mcq",
      "task",
    ],
    supportedTypes: [
      "mcq",
      "task",
    ],
    supportedFormats: [
      "mcq",
      "task",
    ],
    supportedCreationTypes: [
      "mcq",
    ],
    supportsMCQ: true,
    supportsMcq: true,
    supportsMCQAssessments: true,
    supportsMcqAssessments: true,
    mcqSupported: true,
    mcqEnabled:
      mcqDefaults.enabled,
    enabled:
      mcqDefaults.enabled,
    canCreateAssessment:
      canManage &&
      mcqDefaults.enabled &&
      hasAvailableDomain,
    canManageAssessments:
      canManage,
    canManageConfiguration,
    questionCount:
      configuration.questionCount,
    optionsPerQuestion:
      configuration.optionsPerQuestion,
    durationMinutes:
      configuration.durationMinutes,
    durationSeconds:
      configuration.durationSeconds,
    timeLimitMinutes:
      configuration.durationMinutes,
    assessmentDay: "Saturday",
    scheduleMode: "enrollment",
    passingRequired: false,
    resultMode: "score-only",
    automaticPlanEligibility: true,
    sharedDomainWeekBank: true,
    assessmentWindow: configuration.assessmentWindow,
    resultMetrics: configuration.resultMetrics,
    timezone:
      WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    totalMarks:
      configuration.totalMarks,
    passingMarks:
      configuration.passingMarks,
    negativeMarking: false,
    lateSubmissionAllowed: false,
    lateSubmissionGraceMinutes: 0,
    securityPolicy: {
      ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
    },
    ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
    maxAttempts: 1,
    capabilities,
    features: capabilities,
    supportedFeatures:
      capabilities,
    configuration: {
      ...configuration,
      supportsMCQ: true,
      supportsMcq: true,
      mcqSupported: true,
      capabilities,
    },
    assessmentPolicy: {
      ...configuration,
      supportsMCQ: true,
      supportsMcq: true,
      mcqSupported: true,
      capabilities,
    },
    mcq: configuration,
    mcqConfiguration:
      configuration,
    mcqDefaults:
      configuration,
    defaults:
      configuration,
    globalDefaults:
      legacyDefaults,
    legacyDefaults,
    domainOverrides:
      legacyOverrides
        .filter(
          (item) =>
            activeKeys.has(
              item.domainKey,
            ),
        )
        .map((item) => ({
          ...item,
          updatedAt:
            item.updatedAt.getTime() === 0
              ? null
              : isoDate(item.updatedAt),
        })),
    mcqDomainOverrides:
      mcqOverrides
        .filter(
          (item) =>
            activeKeys.has(
              item.domainKey,
            ),
        )
        .map((item) => ({
          ...serializeMcqSettings({
            ...item,
            eligiblePlanCodes: domains.find((domain) => domain.key === item.domainKey)?.eligiblePlanCodes ?? item.eligiblePlanCodes,
          }),
          domain: item.domain,
          domainKey: item.domainKey,
          updatedAt:
            item.updatedAt.getTime() === 0
              ? null
              : isoDate(item.updatedAt),
        })),
    inactiveOverrideCount:
      legacyOverrides.filter(
        (item) =>
          !activeKeys.has(
            item.domainKey,
          ),
      ).length +
      mcqOverrides.filter(
        (item) =>
          !activeKeys.has(
            item.domainKey,
          ),
      ).length,
    domains:
      effectiveDomains,
    activeDomains:
      effectiveDomains,
    availableDomains:
      effectiveDomains.filter(
        (domain) =>
          domain.enabled,
      ),
    domainNames:
      effectiveDomains.map(
        (domain) => domain.name,
      ),
    totalDomains:
      effectiveDomains.length,
    enabledDomains:
      effectiveDomains.filter(
        (domain) =>
          domain.enabled,
      ).length,
    plans,
    internshipPlans:
      plans,
    planCodes: [
      ...WEEKLY_ASSESSMENT_PLAN_CODES,
    ],
    eligiblePlanCodes: [
      ...mcqDefaults.eligiblePlanCodes,
    ],
    limits: {
      questionCount: 30,
      optionsPerQuestion: 4,
      durationMinutes: 15,
      durationSeconds: 900,
      maxAttempts: 1,
      maximumWeekNumber: 26,
      maxDomainOverrides:
        MAX_DOMAIN_OVERRIDES,
      maxTopics:
        WEEKLY_ASSESSMENT_LIMITS.MAX_TOPICS,
      maxQuestionLength:
        WEEKLY_ASSESSMENT_LIMITS.MAX_QUESTION_LENGTH,
      maxOptionLength:
        WEEKLY_ASSESSMENT_LIMITS.MAX_OPTION_LENGTH,
    },
    permissions:
      administrator.effectivePermissions,
    viewer: {
      id: administrator.id,
      adminId:
        administrator.adminId,
      identifier:
        administrator.identifier,
      role:
        administrator.adminRole,
      mainAdminApproved:
        administrator.mainAdminApproved,
      permissions:
        administrator.effectivePermissions,
    },
    enforcement: {
      configurationPolicy: true,
      creationPolicy:
        "assessment-api",
      attemptPolicy:
        "student-assessment-api",
      configurationOverridesEnforcementVerified:
        false,
      studentAttemptEnforcementVerified:
        false,
      fullscreenEnforcementVerified:
        false,
      automaticSubmissionVerified:
        false,
    },
    updatedByAdminId:
      record?.updatedByAdminId ??
      "",
    createdAt:
      isoDate(record?.createdAt),
    updatedAt:
      isoDate(record?.updatedAt),
    generatedAt: now,
    serverTime: now,
  };
}

function configurationResponse(
  requestId: string,
  message: string,
  data: ReturnType<
    typeof serializeConfiguration
  >,
): NextResponse {
  return json(requestId, {
    success: true,
    message,
    supportsMCQ: true,
    supportsMcq: true,
    mcqSupported: true,
    mcqEnabled:
      data.mcqEnabled,
    capabilities:
      data.capabilities,
    features:
      data.features,
    configuration:
      data.configuration,
    data,
    requestId,
  });
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId =
    randomUUID();

  try {
    const administrator = await authenticate(request);

    const [
      domains,
      Configuration,
    ] = await Promise.all([
      getActiveDomains(),
      getConfigurationModel(),
    ]);

    const record =
      await Configuration.findOne({
        configKey: CONFIG_KEY,
      })
        .maxTimeMS(
          QUERY_TIMEOUT_MS,
        )
        .lean()
        .exec();

    const data =
      serializeConfiguration(
        record,
        domains,
        administrator,
      );

    return configurationResponse(
      requestId,
      "Weekly assessment configuration loaded successfully.",
      data,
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
): Promise<NextResponse> {
  const requestId =
    randomUUID();

  try {
    assertSameOrigin(
      request,
    );

    const administrator =
      await authenticate(
        request,
        true,
      );

    const administratorId =
      getAdminIdentifier(
        administrator,
      );

    const body =
      await readBody(request);

    const expectedVersion =
      integer(
        body.version ??
          body.configurationVersion,
        0,
        Number.MAX_SAFE_INTEGER - 1,
        "Configuration version",
      );

    const [
      domains,
      Configuration,
    ] = await Promise.all([
      getActiveDomains(),
      getConfigurationModel(),
    ]);

    const current =
      await Configuration.findOne({
        configKey: CONFIG_KEY,
      })
        .maxTimeMS(
          QUERY_TIMEOUT_MS,
        )
        .lean()
        .exec();

    const currentVersion = current?.version ?? 0;
    if (current && (!Number.isSafeInteger(currentVersion) || currentVersion < 1 || currentVersion >= Number.MAX_SAFE_INTEGER)) {
      throw new RouteError("Stored configuration version requires administrative review.", 409, "INVALID_STORED_CONFIGURATION");
    }

    if (
      current &&
      expectedVersion !==
        currentVersion
    ) {
      throw new RouteError(
        "Configuration changed in another session. Refresh before saving.",
        409,
        "CONFIGURATION_CONFLICT",
      );
    }

    if (
      !current &&
      expectedVersion !== 0
    ) {
      throw new RouteError(
        "The initial configuration version is invalid.",
        409,
        "CONFIGURATION_CONFLICT",
      );
    }

    const now = new Date();

    const currentLegacyDefaults =
      readStoredLegacySettings(
        current?.globalDefaults,
      );

    const currentLegacyOverrides =
      readStoredLegacyOverrides(
        current?.domainOverrides,
      );

    const currentMcqDefaults =
      readStoredMcqSettings(
        current?.mcqDefaults,
      );

    const currentMcqOverrides =
      readStoredMcqOverrides(
        current?.mcqDomainOverrides,
      );

    const isMcqGlobalPayload =
      isRecord(
        body.globalDefaults,
      ) &&
      (
        body.globalDefaults
          .assessmentType === "mcq" ||
        body.globalDefaults
          .questionCount !== undefined ||
        body.globalDefaults
          .durationMinutes !== undefined
      );

    const legacyDefaultsPayload =
      body.legacyDefaults ??
      (
        isMcqGlobalPayload
          ? undefined
          : body.globalDefaults
      );

    const mcqDefaultsPayload =
      body.mcqDefaults ??
      body.mcqConfiguration ??
      body.mcq ??
      (
        isMcqGlobalPayload
          ? body.globalDefaults
          : undefined
      );

    const legacyOverridesPayload =
      body.legacyDomainOverrides ??
      (
        isMcqGlobalPayload
          ? undefined
          : body.domainOverrides
      );

    const mcqOverridesPayload =
      body.mcqDomainOverrides ??
      (
        isMcqGlobalPayload
          ? body.domainOverrides
          : undefined
      );

    if (
      legacyDefaultsPayload === undefined &&
      legacyOverridesPayload === undefined &&
      mcqDefaultsPayload === undefined &&
      mcqOverridesPayload === undefined
    ) {
      throw new RouteError(
        "Provide at least one supported configuration section.",
      );
    }

    validateSecurityPolicy(
      body.securityPolicy,
    );

    const globalDefaults =
      legacyDefaultsPayload === undefined
        ? currentLegacyDefaults
        : parseLegacySettings(
            legacyDefaultsPayload,
            currentLegacyDefaults,
          );

    const mcqDefaults =
      mcqDefaultsPayload === undefined
        ? currentMcqDefaults
        : parseMcqSettings(
            mcqDefaultsPayload,
            currentMcqDefaults,
          );

    const domainOverrides =
      legacyOverridesPayload === undefined
        ? currentLegacyOverrides
        : preserveInactiveOverrides(
            currentLegacyOverrides,
            parseLegacyOverrides(
              legacyOverridesPayload,
              domains,
              globalDefaults,
              now,
            ),
            domains,
          );

    const selectedMcqDomainOverrides =
      mcqOverridesPayload === undefined
        ? currentMcqOverrides
        : preserveInactiveOverrides(
            currentMcqOverrides,
            parseMcqOverrides(
              mcqOverridesPayload,
              domains,
              mcqDefaults,
              now,
            ),
            domains,
          );

    const mcqDomainOverrides = selectedMcqDomainOverrides.map((item) => ({
      ...item,
      eligiblePlanCodes: domains.find((domain) => domain.key === item.domainKey)?.eligiblePlanCodes ?? item.eligiblePlanCodes,
    }));

    const latestDomains = await getActiveDomains();
    const domainSignature = (items: DomainRecord[]) => JSON.stringify(items.map(({ key, eligiblePlanCodes }) => [key, eligiblePlanCodes]));
    if (domainSignature(domains) !== domainSignature(latestDomains)) {
      throw new RouteError("Main Admin internship catalog changed. Refresh before saving.", 409, "DOMAIN_CATALOG_CHANGED");
    }

    const nextVersion =
      currentVersion + 1;

    const update = {
      globalDefaults,
      domainOverrides,
      mcqDefaults,
      mcqDomainOverrides,
      schemaVersion:
        SCHEMA_VERSION,
      version:
        nextVersion,
      updatedByAdminId:
        administratorId,
    };

    const validationDocument =
      new Configuration({
        configKey: CONFIG_KEY,
        ...update,
      });

    await validationDocument.validate();

    const confirmedAdministrator = await authenticate(request, true);
    if (getAdminIdentifier(confirmedAdministrator) !== administratorId) {
      throw new RouteError("Administrator session changed. Sign in again.", 403, "SESSION_CHANGED");
    }

    let saved: ConfigurationRecord | null;

    if (!current) {
      await Configuration.collection.createIndex({ configKey: 1 }, { unique: true });
      const created =
        await Configuration.create({
          configKey: CONFIG_KEY,
          ...update,
        });

      saved =
        created.toObject();
    } else {
      saved =
        await Configuration.findOneAndUpdate(
          {
            configKey:
              CONFIG_KEY,
            version:
              currentVersion,
          },
          {
            $set: update,
          },
          {
            new: true,
            upsert: false,
            runValidators: true,
            maxTimeMS:
              QUERY_TIMEOUT_MS,
          },
        )
          .lean()
          .exec();
    }

    if (!saved) {
      throw new RouteError(
        "Configuration changed while saving. Refresh and try again.",
        409,
        "CONFIGURATION_CONFLICT",
      );
    }

    const data =
      serializeConfiguration(
        saved,
        domains,
        confirmedAdministrator,
      );

    return configurationResponse(
      requestId,
      "Weekly assessment configuration saved successfully.",
      data,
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
): Promise<NextResponse> {
  return PUT(request);
}

function methodNotAllowed(): NextResponse {
  const requestId =
    randomUUID();

  const response =
    failure(
      requestId,
      405,
      "METHOD_NOT_ALLOWED",
      "This endpoint supports GET, PUT and PATCH requests.",
    );

  response.headers.set(
    "Allow",
    "GET, PUT, PATCH, OPTIONS",
  );

  return response;
}

export async function POST(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function HEAD(): Promise<NextResponse> {
  return secure(
    new NextResponse(null, {
      status: 405,
      headers: {
        Allow:
          "GET, PUT, PATCH, OPTIONS",
      },
    }),
    randomUUID(),
  );
}

export async function OPTIONS(): Promise<NextResponse> {
  return secure(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow:
          "GET, PUT, PATCH, OPTIONS",
      },
    }),
    randomUUID(),
  );
}