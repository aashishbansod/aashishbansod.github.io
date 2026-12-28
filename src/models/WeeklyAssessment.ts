import "server-only";
import {
  Schema,
  type Connection,
  type InferSchemaType,
  type Model,
} from "mongoose";
import { randomUUID } from "node:crypto";
import { connectStudentDB } from "@/lib/db";

const DAY_MS = 86400000;

const COLLECTION_NAME = "weekly_assessments";

export const WEEKLY_ASSESSMENT_PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;

export type WeeklyAssessmentPlanCode =
  (typeof WEEKLY_ASSESSMENT_PLAN_CODES)[number];

export const WEEKLY_ASSESSMENT_STATUSES = [
  "draft",
  "published",
  "locked",
  "archived",
] as const;

export type WeeklyAssessmentStatus =
  (typeof WEEKLY_ASSESSMENT_STATUSES)[number];

export const WEEKLY_ASSESSMENT_TYPES = [
  "task",
  "mcq",
] as const;

export type WeeklyAssessmentType =
  (typeof WEEKLY_ASSESSMENT_TYPES)[number];

export const WEEKLY_ASSESSMENT_PLAN_CONFIG = Object.freeze({
  ONE_MONTH: Object.freeze({
    code: "ONE_MONTH",
    durationDays: 30,
    durationMonths: 1,
    amount: 499,
    amountInPaise: 49900,
    maximumWeekNumber: 4,
  }),
  THREE_MONTHS: Object.freeze({
    code: "THREE_MONTHS",
    durationDays: 90,
    durationMonths: 3,
    amount: 999,
    amountInPaise: 99900,
    maximumWeekNumber: 12,
  }),
  SIX_MONTHS: Object.freeze({
    code: "SIX_MONTHS",
    durationDays: 180,
    durationMonths: 6,
    amount: 1699,
    amountInPaise: 169900,
    maximumWeekNumber: 25,
  }),
});

export const WEEKLY_ASSESSMENT_LIMITS = Object.freeze({
  QUESTION_COUNT: 30,
  OPTIONS_PER_QUESTION: 4,
  DURATION_MINUTES: 15,
  DURATION_SECONDS: 900,
  DURATION_MS: 900000,
  MAX_ATTEMPTS: 1,
  MAX_WEEK_NUMBER: 25,
  MAX_LEGACY_WEEK_NUMBER: 104,
  MAX_TOPICS: 40,
  MAX_TASKS: 30,
  MAX_TOTAL_MARKS: 10000,
  MAX_QUESTION_LENGTH: 4000,
  MAX_OPTION_LENGTH: 1000,
  MAX_VIOLATIONS: 100,
  TIMEZONE: "Asia/Kolkata",
  ASSESSMENT_DAY: "Saturday",
});

export const WEEKLY_ASSESSMENT_SECURITY_POLICY = Object.freeze({
  fullscreenRequired: true,
  autoSubmit: true,
  autoSubmitOnTimeout: true,
  shuffleQuestions: true,
  shuffleOptions: true,
  preventCopyPaste: true,
  preventContextMenu: true,
  detectTabSwitch: true,
  detectFullscreenExit: true,
  trackViolations: true,
  allowRetake: false,
  maxAttempts: 1,
  revealCorrectAnswers: false,
});

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function cleanString(
  value: unknown,
  maximum = 500,
): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().slice(0, maximum);
}

function validInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): boolean {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function validDate(value: unknown): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

function dateTimeValue(value: unknown): number | null {
  return validDate(value) ? value.getTime() : null;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function uniqueStrings(values: readonly string[]): boolean {
  return new Set(values.map(normalizeText)).size === values.length;
}

function validIdentifier(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,149}$/.test(value)
  );
}

export function normalizeWeeklyAssessmentDomain(
  value: unknown,
): string {
  return cleanString(value, 140)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeWeeklyAssessmentPlanCode(
  value: unknown,
): WeeklyAssessmentPlanCode | null {
  const normalized = cleanString(value, 80)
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

export function getWeeklyAssessmentPlanConfig(
  value: unknown,
) {
  const code = normalizeWeeklyAssessmentPlanCode(value);

  return code
    ? WEEKLY_ASSESSMENT_PLAN_CONFIG[code]
    : null;
}

export function isWeeklyAssessmentSaturday(
  value: unknown,
): boolean {
  if (!validDate(value)) {
    return false;
  }

  return (
    new Intl.DateTimeFormat("en-IN", {
      weekday: "long",
      timeZone: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    }).format(value) === "Saturday"
  );
}

export function getWeeklyAssessmentEligiblePlans(weekNumber: number): WeeklyAssessmentPlanCode[] {
  if (!validInteger(weekNumber, 1, WEEKLY_ASSESSMENT_LIMITS.MAX_WEEK_NUMBER)) return [];
  return WEEKLY_ASSESSMENT_PLAN_CODES.filter(code => weekNumber <= WEEKLY_ASSESSMENT_PLAN_CONFIG[code].maximumWeekNumber);
}

export function getWeeklyAssessmentEnrollmentWindow(
  startedAt: Date | null,
  endsAt: Date | null,
  weekNumber: number,
): { startAt: Date; dueAt: Date } | null {
  if (!validDate(startedAt) || !validDate(endsAt) ||
      !validInteger(weekNumber, 1, WEEKLY_ASSESSMENT_LIMITS.MAX_WEEK_NUMBER)) return null;
  const start = startedAt.getTime();
  const end = endsAt.getTime();
  const opens = start + weekNumber * 7 * DAY_MS;
  const plan = Object.values(WEEKLY_ASSESSMENT_PLAN_CONFIG).find(
    candidate => end - start === candidate.durationDays * DAY_MS,
  );
  if (!plan || weekNumber > plan.maximumWeekNumber ||
      end - opens < WEEKLY_ASSESSMENT_LIMITS.DURATION_MS) return null;
  return { startAt: new Date(opens), dueAt: new Date(end) };
}

function getLocalDateKey(value: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
  }).format(value);
}

const taskSchema = new Schema(
  {
    taskId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
      default: () => randomUUID(),
      validate: {
        validator: validIdentifier,
        message: "Task identifier is invalid.",
      },
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 160,
    },
    instructions: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 8000,
    },
    topic: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 160,
    },
    learningOutcome: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: "",
    },
    marks: {
      type: Number,
      required: true,
      min: 1,
      max: 1000,
      validate: {
        validator: (value: number) =>
          Number.isFinite(value),
        message: "Task marks are invalid.",
      },
    },
    submissionType: {
      type: String,
      enum: [
        "text",
        "file",
        "link",
        "code",
        "text-or-file",
        "any",
      ],
      default: "text-or-file",
    },
    allowedFileTypes: {
      type: [String],
      default: [],
      validate: {
        validator: (values: string[]) =>
          Array.isArray(values) &&
          values.length <= 12 &&
          values.every(
            (value) =>
              typeof value === "string" &&
              /^[a-zA-Z0-9]{1,20}$/.test(value),
          ) &&
          uniqueStrings(values),
        message: "Allowed file types are invalid.",
      },
    },
    maxFileSizeMB: {
      type: Number,
      min: 1,
      max: 50,
      default: 10,
    },
    position: {
      type: Number,
      min: 0,
      max: 29,
      default: 0,
      validate: {
        validator: (value: number) =>
          validInteger(value, 0, 29),
        message: "Task position is invalid.",
      },
    },
    isRequired: {
      type: Boolean,
      default: true,
    },
  },
  {
    _id: false,
    strict: "throw",
  },
);

const questionSchema = new Schema(
  {
    questionId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
      default: () => randomUUID(),
      validate: {
        validator: validIdentifier,
        message: "Question identifier is invalid.",
      },
    },
    question: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: WEEKLY_ASSESSMENT_LIMITS.MAX_QUESTION_LENGTH,
    },
    options: {
      type: [String],
      required: true,
      default: undefined,
      validate: {
        validator: (values: string[]) =>
          Array.isArray(values) &&
          values.length ===
            WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION &&
          values.every(
            (value) =>
              typeof value === "string" &&
              value.trim().length >= 1 &&
              value.length <=
                WEEKLY_ASSESSMENT_LIMITS.MAX_OPTION_LENGTH,
          ) &&
          uniqueStrings(values),
        message:
          "Each question must contain exactly four distinct options.",
      },
    },
    correctOptionIndex: {
      type: Number,
      required: true,
      select: false,
      min: 0,
      max: 3,
      validate: {
        validator: (value: number) =>
          validInteger(value, 0, 3),
        message:
          "Correct option index must be between zero and three.",
      },
    },
    explanation: {
      type: String,
      trim: true,
      maxlength: 4000,
      default: "",
      select: false,
    },
    topic: {
      type: String,
      trim: true,
      maxlength: 160,
      default: "",
    },
    difficulty: {
      type: String,
      enum: ["easy", "medium", "hard"],
      default: "medium",
    },
    marks: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
      max: 100,
      validate: {
        validator: (value: number) =>
          validInteger(value, 1, 100),
        message: "Question marks must be a valid integer.",
      },
    },
    position: {
      type: Number,
      min: 0,
      max: 29,
      default: 0,
      validate: {
        validator: (value: number) =>
          validInteger(value, 0, 29),
        message: "Question position is invalid.",
      },
    },
    isRequired: {
      type: Boolean,
      default: true,
    },
  },
  {
    _id: false,
    strict: "throw",
  },
);

const securityPolicySchema = new Schema(
  {
    fullscreenRequired: {
      type: Boolean,
      default: true,
    },
    autoSubmit: {
      type: Boolean,
      default: true,
    },
    autoSubmitOnTimeout: {
      type: Boolean,
      default: true,
    },
    shuffleQuestions: {
      type: Boolean,
      default: true,
    },
    shuffleOptions: {
      type: Boolean,
      default: true,
    },
    preventCopyPaste: {
      type: Boolean,
      default: true,
    },
    preventContextMenu: {
      type: Boolean,
      default: true,
    },
    detectTabSwitch: {
      type: Boolean,
      default: true,
    },
    detectFullscreenExit: {
      type: Boolean,
      default: true,
    },
    trackViolations: {
      type: Boolean,
      default: true,
    },
    allowRetake: {
      type: Boolean,
      default: false,
    },
    revealCorrectAnswers: {
      type: Boolean,
      default: false,
    },
    maxAttempts: {
      type: Number,
      min: 1,
      max: 1,
      default: 1,
    },
  },
  {
    _id: false,
    strict: "throw",
  },
);

const WeeklyAssessmentSchema = new Schema(
  {
    assessmentCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 40,
      immutable: true,
      validate: {
        validator: (value: string) =>
          /^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(value),
        message: "Assessment code is invalid.",
      },
    },
    scheduleMode: {
      type: String,
      enum: ["fixed", "enrollment"],
      default: "fixed",
    },
    assessmentType: {
      type: String,
      enum: WEEKLY_ASSESSMENT_TYPES,
      default: "mcq",
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 4,
      maxlength: 180,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 4000,
      default: "",
    },
    domain: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    domainKey: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 2,
      maxlength: 140,
    },
    module: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 160,
    },
    weekNumber: {
      type: Number,
      required: true,
      min: 1,
      max: WEEKLY_ASSESSMENT_LIMITS.MAX_LEGACY_WEEK_NUMBER,
      validate: {
        validator: (value: number) =>
          validInteger(
            value,
            1,
            WEEKLY_ASSESSMENT_LIMITS.MAX_LEGACY_WEEK_NUMBER,
          ),
        message: "Assessment week number is invalid.",
      },
    },
    eligiblePlanCodes: {
      type: [String],
      enum: WEEKLY_ASSESSMENT_PLAN_CODES,
      default: () => [...WEEKLY_ASSESSMENT_PLAN_CODES],
      validate: {
        validator: (values: string[]) =>
          Array.isArray(values) &&
          values.length >= 1 &&
          values.length <= 3 &&
          uniqueStrings(values) &&
          values.every(
            (value) =>
              normalizeWeeklyAssessmentPlanCode(value) === value,
          ),
        message: "Select valid internship plans.",
      },
    },
    topics: {
      type: [String],
      required: true,
      default: [],
      validate: {
        validator: (values: string[]) =>
          Array.isArray(values) &&
          values.length >= 1 &&
          values.length <=
            WEEKLY_ASSESSMENT_LIMITS.MAX_TOPICS &&
          values.every(
            (value) =>
              typeof value === "string" &&
              value.trim().length >= 2 &&
              value.length <= 160,
          ) &&
          uniqueStrings(values),
        message:
          "Add between one and forty distinct covered topics.",
      },
    },
    tasks: {
      type: [taskSchema],
      default: [],
      validate: {
        validator: (values: unknown[]) =>
          Array.isArray(values) &&
          values.length <=
            WEEKLY_ASSESSMENT_LIMITS.MAX_TASKS,
        message: "An assessment cannot contain over thirty tasks.",
      },
    },
    questions: {
      type: [questionSchema],
      default: [],
      validate: {
        validator: (values: unknown[]) =>
          Array.isArray(values) &&
          values.length <=
            WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
        message: "An assessment cannot contain over thirty questions.",
      },
    },
    questionCount: {
      type: Number,
      min: 0,
      max: 30,
      default: 0,
      validate: {
        validator: (value: number) =>
          validInteger(value, 0, 30),
        message: "Question count is invalid.",
      },
    },
    durationMinutes: {
      type: Number,
      min: 1,
      max: 1440,
      default: WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
      validate: {
        validator: (value: number) =>
          validInteger(value, 1, 1440),
        message: "Assessment duration is invalid.",
      },
    },
    totalMarks: {
      type: Number,
      required: true,
      min: 1,
      max: WEEKLY_ASSESSMENT_LIMITS.MAX_TOTAL_MARKS,
    },
    passingMarks: {
      type: Number,
      default: 0,
      min: 0,
      max: WEEKLY_ASSESSMENT_LIMITS.MAX_TOTAL_MARKS,
    },
    negativeMarking: {
      type: Boolean,
      default: false,
    },
    startAt: {
      type: Date,
      default: null,
    },
    dueAt: {
      type: Date,
      default: null,
    },
    timezone: {
      type: String,
      trim: true,
      maxlength: 80,
      default: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    },
    status: {
      type: String,
      enum: WEEKLY_ASSESSMENT_STATUSES,
      default: "draft",
      required: true,
      index: true,
    },
    isLocked: {
      type: Boolean,
      default: true,
      index: true,
    },
    publishedAt: {
      type: Date,
      default: null,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    instructions: {
      type: String,
      trim: true,
      maxlength: 5000,
      default: "",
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
    maxAttempts: {
      type: Number,
      min: 1,
      max: 10,
      default: 1,
      validate: {
        validator: (value: number) =>
          validInteger(value, 1, 10),
        message: "Maximum attempts are invalid.",
      },
    },
    securityPolicy: {
      type: securityPolicySchema,
      default: () => ({
        ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
      }),
    },
    createdByAdminId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
      immutable: true,
      validate: {
        validator: validIdentifier,
        message: "Creator administrator identity is invalid.",
      },
    },
    updatedByAdminId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
      validate: {
        validator: validIdentifier,
        message: "Administrator identity is invalid.",
      },
    },
    publishedByAdminId: {
      type: String,
      trim: true,
      maxlength: 150,
      default: "",
    },
    lockedByAdminId: {
      type: String,
      trim: true,
      maxlength: 150,
      default: "",
    },
    archivedByAdminId: {
      type: String,
      trim: true,
      maxlength: 150,
      default: "",
    },
    version: {
      type: Number,
      min: 1,
      default: 1,
      validate: {
        validator: (value: number) =>
          validInteger(value, 1, Number.MAX_SAFE_INTEGER),
        message: "Assessment version is invalid.",
      },
    },
    schemaVersion: {
      type: Number,
      min: 1,
      max: 3,
      default: 2,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
      select: false,
    },
  },
  {
    timestamps: true,
    collection: COLLECTION_NAME,
    strict: "throw",
    strictQuery: "throw",
    versionKey: false,
    minimize: true,
    autoIndex: process.env.NODE_ENV !== "production",
    toJSON: {
      transform: (_document, returned) => {
        const result = returned as unknown as UnknownRecord;

        delete result.metadata;

        if (Array.isArray(result.questions)) {
          result.questions = result.questions.map((value) => {
            if (!isRecord(value)) {
              return {};
            }

            const question = { ...value };

            delete question.correctOptionIndex;
            delete question.explanation;

            return question;
          });
        }

        return returned;
      },
    },
  },
);

WeeklyAssessmentSchema.index(
  { domainKey: 1, weekNumber: 1, scheduleMode: 1 },
  { unique: true, partialFilterExpression: { scheduleMode: "enrollment", assessmentType: "mcq" }, name: "weekly_assessment_reusable_domain_week_unique" },
);

WeeklyAssessmentSchema.index(
  { assessmentCode: 1 },
  {
    unique: true,
    name: "weekly_assessment_code_unique",
  },
);

WeeklyAssessmentSchema.index(
  {
    domainKey: 1,
    weekNumber: 1,
    title: 1,
  },
  {
    unique: true,
    name: "weekly_assessment_domain_week_title_unique",
  },
);

WeeklyAssessmentSchema.index(
  {
    domainKey: 1,
    status: 1,
    startAt: 1,
    dueAt: 1,
  },
  {
    name: "weekly_assessment_domain_status_schedule",
  },
);

WeeklyAssessmentSchema.index(
  {
    status: 1,
    isLocked: 1,
    dueAt: 1,
  },
  {
    name: "weekly_assessment_student_visibility",
  },
);

WeeklyAssessmentSchema.index(
  {
    createdByAdminId: 1,
    createdAt: -1,
  },
  {
    name: "weekly_assessment_creator_created",
  },
);

WeeklyAssessmentSchema.index(
  {
    assessmentType: 1,
    domainKey: 1,
    eligiblePlanCodes: 1,
    status: 1,
    weekNumber: 1,
  },
  {
    name: "weekly_assessment_plan_domain_visibility",
  },
);

WeeklyAssessmentSchema.index(
  {
    status: 1,
    createdAt: -1,
    _id: -1,
  },
  {
    name: "weekly_assessment_admin_directory",
  },
);

WeeklyAssessmentSchema.index(
  {
    domainKey: 1,
    assessmentType: 1,
    startAt: 1,
    dueAt: 1,
  },
  {
    name: "weekly_assessment_domain_exam_schedule",
  },
);

WeeklyAssessmentSchema.pre(
  "validate",
  function validateWeeklyAssessment() {
    this.assessmentCode = cleanString(
      this.assessmentCode,
      40,
    ).toUpperCase();

    this.title = cleanString(this.title, 180);

    this.domain = cleanString(this.domain, 120);

    this.domainKey = normalizeWeeklyAssessmentDomain(
      this.domain,
    );

    this.module = cleanString(this.module, 160);

    this.topics = Array.from(
      new Set(
        (this.topics ?? [])
          .map((topic) => cleanString(topic, 160))
          .filter(Boolean),
      ),
    );

    if (!this.domainKey || this.domainKey.length < 2) {
      this.invalidate("domainKey", "A valid internship domain is required.");
    }
    if (this.isNew && this.assessmentType !== "mcq") {
      this.invalidate("assessmentType", "New weekly assessments must use MCQ format.");
    }

    if (this.isNew && this.assessmentType === "mcq") {
      if (this.status !== "draft") this.invalidate("status", "Create a draft before publishing.");
      this.scheduleMode = "enrollment";
    }

    const reusable = this.assessmentType === "mcq" && this.scheduleMode === "enrollment";
    if (reusable) {
      this.schemaVersion = 3;
      this.passingMarks = 0;
      this.startAt = null;
      this.dueAt = null;
      this.eligiblePlanCodes = getWeeklyAssessmentEligiblePlans(this.weekNumber);
      this.totalMarks = 30;
    }

    if (
      !Number.isFinite(this.totalMarks) ||
      this.totalMarks < 1
    ) {
      this.invalidate(
        "totalMarks",
        "Total marks must be greater than zero.",
      );
    }

    if (
      !Number.isFinite(this.passingMarks) ||
      this.passingMarks < 0 ||
      this.passingMarks > this.totalMarks
    ) {
      this.invalidate(
        "passingMarks",
        "Passing marks must be within the assessment total.",
      );
    }

    if (!reusable && !validDate(this.startAt)) {
      this.invalidate(
        "startAt",
        "Assessment start date is invalid.",
      );
    }

    if (!reusable && !validDate(this.dueAt)) {
      this.invalidate(
        "dueAt",
        "Assessment deadline is invalid.",
      );
    }

    if (
      validDate(this.startAt) &&
      validDate(this.dueAt) &&
      this.startAt.getTime() >= this.dueAt.getTime()
    ) {
      this.invalidate(
        "dueAt",
        "Assessment deadline must be after the start date.",
      );
    }

    if (Array.isArray(this.tasks)) {
      this.tasks.forEach((task, index) => {
        task.position = index;
        task.taskId = cleanString(task.taskId, 80);
        task.title = cleanString(task.title, 160);
        task.topic = cleanString(task.topic, 160);

        task.allowedFileTypes = Array.from(
          new Set(
            (task.allowedFileTypes ?? []).map((value) =>
              value.trim().toLowerCase(),
            ),
          ),
        );
      });

      const taskIds = this.tasks.map(
        (task) => task.taskId,
      );

      if (new Set(taskIds).size !== taskIds.length) {
        this.invalidate(
          "tasks",
          "Duplicate task identifiers are not allowed.",
        );
      }
    }

    if (this.assessmentType === "task") {
      if (
        !Array.isArray(this.tasks) ||
        this.tasks.length < 1 ||
        this.tasks.length >
          WEEKLY_ASSESSMENT_LIMITS.MAX_TASKS
      ) {
        this.invalidate(
          "tasks",
          "Task assessments require between one and thirty tasks.",
        );
      }

      if (
        Array.isArray(this.questions) &&
        this.questions.length > 0
      ) {
        this.invalidate(
          "questions",
          "Task assessments cannot contain MCQ questions.",
        );
      }

      const calculatedMarks = (this.tasks ?? []).reduce(
        (total, task) => total + Number(task.marks || 0),
        0,
      );

      if (
        Math.abs(calculatedMarks - this.totalMarks) >
        0.000001
      ) {
        this.invalidate(
          "totalMarks",
          "Total marks must equal the sum of task marks.",
        );
      }

      this.questionCount = 0;
    }

    if (this.assessmentType === "mcq") {
      this.schemaVersion = reusable ? 3 : 2;

      this.timezone =
        WEEKLY_ASSESSMENT_LIMITS.TIMEZONE;

      if (
        this.durationMinutes !==
        WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES
      ) {
        this.invalidate(
          "durationMinutes",
          "MCQ assessments must have a fifteen-minute duration.",
        );
      }

      if (
        this.maxAttempts !==
        WEEKLY_ASSESSMENT_LIMITS.MAX_ATTEMPTS
      ) {
        this.invalidate(
          "maxAttempts",
          "Only one examination attempt is allowed.",
        );
      }

      if (
        this.lateSubmissionAllowed ||
        this.lateSubmissionGraceMinutes !== 0
      ) {
        this.invalidate(
          "lateSubmissionAllowed",
          "MCQ assessments do not permit late submissions.",
        );
      }

      if (this.negativeMarking) {
        this.invalidate(
          "negativeMarking",
          "Negative marking is not enabled for weekly examinations.",
        );
      }

      if (
        Array.isArray(this.tasks) &&
        this.tasks.length > 0
      ) {
        this.invalidate(
          "tasks",
          "MCQ assessments cannot contain file-submission tasks.",
        );
      }

      const questions = this.questions ?? [];

      this.questionCount = questions.length;

      if (
        (!reusable || (this.status !== "draft" && !(this.status === "archived" && !this.publishedAt))) && questions.length !==
        WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT
      ) {
        this.invalidate(
          "questions",
          "Every MCQ assessment must contain exactly thirty questions.",
        );
      }

      const questionIds = new Set<string>();

      const questionTexts = new Set<string>();

      let calculatedMarks = 0;

      questions.forEach((question, index) => {
        question.position = index;

        question.questionId = cleanString(
          question.questionId,
          80,
        );

        question.question = cleanString(
          question.question,
          WEEKLY_ASSESSMENT_LIMITS.MAX_QUESTION_LENGTH,
        );

        question.options = (question.options ?? []).map(
          (option) =>
            cleanString(
              option,
              WEEKLY_ASSESSMENT_LIMITS.MAX_OPTION_LENGTH,
            ),
        );

        question.isRequired = true;

        const normalizedQuestion = normalizeText(
          question.question,
        );

        if (questionIds.has(question.questionId)) {
          this.invalidate(
            `questions.${index}.questionId`,
            "Duplicate question identifiers are not allowed.",
          );
        }

        if (questionTexts.has(normalizedQuestion)) {
          this.invalidate(
            `questions.${index}.question`,
            "Duplicate examination questions are not allowed.",
          );
        }

        questionIds.add(question.questionId);

        questionTexts.add(normalizedQuestion);

        if (
          this.isNew ||
          this.isModified("questions") ||
          this.isModified("status")
        ) {
          if (
            !validInteger(
              question.correctOptionIndex,
              0,
              3,
            )
          ) {
            this.invalidate(
              `questions.${index}.correctOptionIndex`,
              "Every question requires a valid correct answer.",
            );
          }
        }

        if (reusable && question.marks !== 1) {
          this.invalidate(`questions.${index}.marks`, "Each question must carry one mark.");
        }
        calculatedMarks += Number(question.marks || 0);
      });

      if (
        !Number.isSafeInteger(this.totalMarks) ||
        ((!reusable || (this.status !== "draft" && !(this.status === "archived" && !this.publishedAt))) && calculatedMarks !== this.totalMarks)
      ) {
        this.invalidate(
          "totalMarks",
          "Total marks must equal the sum of all thirty question marks.",
        );
      }

      if (
        !Number.isSafeInteger(this.passingMarks) ||
        this.passingMarks < 0
      ) {
        this.invalidate(
          "passingMarks",
          "MCQ passing marks must be a nonnegative integer.",
        );
      }

      if (
        !validInteger(
          this.weekNumber,
          1,
          WEEKLY_ASSESSMENT_LIMITS.MAX_WEEK_NUMBER,
        )
      ) {
        this.invalidate(
          "weekNumber",
          "MCQ assessment week must be between one and twenty-five.",
        );
      }

      for (const code of this.eligiblePlanCodes ?? []) {
        const plan = getWeeklyAssessmentPlanConfig(code);

        if (
          !plan ||
          this.weekNumber > plan.maximumWeekNumber
        ) {
          this.invalidate(
            "eligiblePlanCodes",
            "The selected assessment week is outside an eligible plan.",
          );
        }
      }

      if (
        validDate(this.startAt) &&
        !isWeeklyAssessmentSaturday(this.startAt)
      ) {
        this.invalidate(
          "startAt",
          "Weekly MCQ examinations must start on Saturday.",
        );
      }

      if (
        validDate(this.startAt) &&
        validDate(this.dueAt)
      ) {
        const availableDuration =
          this.dueAt.getTime() -
          this.startAt.getTime();

        if (
          availableDuration <
          WEEKLY_ASSESSMENT_LIMITS.DURATION_MS
        ) {
          this.invalidate(
            "dueAt",
            "The examination window must allow at least fifteen minutes.",
          );
        }

        if (
          getLocalDateKey(this.startAt) !==
          getLocalDateKey(new Date(this.dueAt.getTime() - 1))
        ) {
          this.invalidate(
            "dueAt",
            "Weekly examinations must close on the same Saturday.",
          );
        }
      }

      if (!this.securityPolicy) {
        this.set("securityPolicy", {
          ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
        });
      }

      const policy = this.securityPolicy;

      if (
        !policy ||
        policy.fullscreenRequired !== true ||
        policy.autoSubmit !== true ||
        policy.autoSubmitOnTimeout !== true ||
        policy.shuffleQuestions !== true ||
        policy.shuffleOptions !== true ||
        policy.preventCopyPaste !== true ||
        policy.preventContextMenu !== true ||
        policy.detectTabSwitch !== true ||
        policy.detectFullscreenExit !== true ||
        policy.trackViolations !== true ||
        policy.allowRetake !== false ||
        policy.revealCorrectAnswers !== false ||
        policy.maxAttempts !== 1
      ) {
        this.invalidate(
          "securityPolicy",
          "Mandatory examination security settings cannot be disabled.",
        );
      }
    }

    const now = new Date();

    if (this.assessmentType === "mcq") {
      if (this.isNew && !["draft", "published"].includes(this.status)) {
        this.invalidate("status", "New examinations must be draft or published.");
      }
      if ((this.isNew || this.isModified("status")) && this.status === "published" &&
          validDate(this.startAt) && this.startAt.getTime() <= now.getTime()) {
        this.invalidate("startAt", "Examinations must be published before their scheduled start.");
      }
      if (!this.eligiblePlanCodes?.length) {
        this.invalidate("eligiblePlanCodes", "At least one eligible plan is required.");
      }
      for (const path of ["publishedAt", "lockedAt", "archivedAt"] as const) {
        const timestamp = this[path];
        if (timestamp != null && (!validDate(timestamp) || timestamp.getTime() > now.getTime())) {
          this.invalidate(path, "Lifecycle timestamp is invalid.");
        }
      }
    }

    this.isLocked = this.status !== "published";

    if (this.status === "published") {
      if (
        (this.isNew || this.isModified("status")) &&
        validDate(this.dueAt) &&
        this.dueAt.getTime() <= now.getTime()
      ) {
        this.invalidate(
          "dueAt",
          "An expired assessment cannot be published.",
        );
      }

      if (!this.publishedAt) {
        this.publishedAt = now;
      }

      if (
        this.assessmentType === "mcq" &&
        !validIdentifier(this.publishedByAdminId)
      ) {
        this.invalidate(
          "publishedByAdminId",
          "Publishing administrator identity is required.",
        );
      }
    }

    if (this.status === "locked") {
      if (!this.lockedAt) {
        this.lockedAt = now;
      }

      if (
        this.assessmentType === "mcq" &&
        !validIdentifier(this.lockedByAdminId)
      ) {
        this.invalidate(
          "lockedByAdminId",
          "Locking administrator identity is required.",
        );
      }
    }

    if (this.status === "archived") {
      if (!this.archivedAt) {
        this.archivedAt = now;
      }

      if (
        this.assessmentType === "mcq" &&
        !validIdentifier(this.archivedByAdminId)
      ) {
        this.invalidate(
          "archivedByAdminId",
          "Archiving administrator identity is required.",
        );
      }
    }

    if (this.status === "draft") {
      if (this.assessmentType === "mcq" && this.publishedAt) {
        this.invalidate(
          "status",
          "Previously published examinations cannot return to draft.",
        );
      }
    }
  },
);

export type WeeklyAssessmentDocument = InferSchemaType<
  typeof WeeklyAssessmentSchema
>;

export type WeeklyAssessmentQuestion = InferSchemaType<
  typeof questionSchema
>;

export type WeeklyAssessmentTask = InferSchemaType<
  typeof taskSchema
>;

export type WeeklyAssessmentSecurityPolicy = InferSchemaType<
  typeof securityPolicySchema
>;

export const WEEKLY_ASSESSMENT_STATUS_TRANSITIONS = Object.freeze({
  draft: Object.freeze(["published", "archived"]),
  published: Object.freeze(["locked", "archived"]),
  locked: Object.freeze(["archived"]),
  archived: Object.freeze([] as string[]),
});

export function canTransitionWeeklyAssessmentStatus(
  current: unknown,
  next: unknown,
): boolean {
  if (
    typeof current !== "string" ||
    typeof next !== "string" ||
    !WEEKLY_ASSESSMENT_STATUSES.includes(
      current as WeeklyAssessmentStatus,
    ) ||
    !WEEKLY_ASSESSMENT_STATUSES.includes(
      next as WeeklyAssessmentStatus,
    )
  ) {
    return false;
  }

  if (current === next) {
    return true;
  }

  const allowed: readonly string[] =
    WEEKLY_ASSESSMENT_STATUS_TRANSITIONS[
      current as WeeklyAssessmentStatus
    ];

  return allowed.includes(next);
}

WeeklyAssessmentSchema.pre(
  "save",
  async function protectPublishedAssessment() {
    if (this.isNew) {
      if (this.version !== 1) throw new Error("New assessments must start at version one.");
      return;
    }

    const Model = this.constructor as Model<
      WeeklyAssessmentDocument
    >;

    const previous = await Model.findById(this._id)
      .select(
        "status version assessmentType scheduleMode publishedAt lockedAt archivedAt",
      )
      .session(this.$session() ?? null)
      .lean()
      .maxTimeMS(8000)
      .exec();

    if (!previous) {
      throw new Error(
        "The assessment no longer exists.",
      );
    }

    if (previous.assessmentType !== this.assessmentType || previous.scheduleMode !== this.scheduleMode) {
      throw new Error("Assessment type and schedule mode cannot be changed after creation.");
    }

    

    if (previous.publishedAt && dateTimeValue(this.publishedAt) !== dateTimeValue(previous.publishedAt)) {
      throw new Error("Publication timestamp cannot be changed.");
    }
    if (previous.lockedAt && dateTimeValue(this.lockedAt) !== dateTimeValue(previous.lockedAt)) {
      throw new Error("Lock timestamp cannot be changed.");
    }
    if (previous.archivedAt && dateTimeValue(this.archivedAt) !== dateTimeValue(previous.archivedAt)) {
      throw new Error("Archive timestamp cannot be changed.");
    }
    if (previous.status === "archived") {
      if (this.isModified()) {
        throw new Error(
          "Archived examinations cannot be modified.",
        );
      }

      return;
    }

    if (
      !canTransitionWeeklyAssessmentStatus(
        previous.status,
        this.status,
      )
    ) {
      throw new Error(
        "The requested examination status transition is not allowed.",
      );
    }

    const protectedPaths = [
      "assessmentType",
      "scheduleMode",
      "assessmentCode",
      "title",
      "description",
      "domain",
      "domainKey",
      "module",
      "weekNumber",
      "eligiblePlanCodes",
      "topics",
      "tasks",
      "questions",
      "questionCount",
      "durationMinutes",
      "totalMarks",
      "passingMarks",
      "negativeMarking",
      "startAt",
      "dueAt",
      "timezone",
      "instructions",
      "securityPolicy",
      "maxAttempts",
      "lateSubmissionAllowed",
      "lateSubmissionGraceMinutes",
      "createdByAdminId",
      "publishedAt",
      "publishedByAdminId",
      "schemaVersion",
      "metadata",
    ];

    if (
      previous.status !== "draft" &&
      protectedPaths.some((path) => this.isModified(path))
    ) {
      throw new Error(
        "Published examination content and security settings are immutable.",
      );
    }

    if (this.isModified()) {
      const expectedVersion = Number(previous.version);
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || expectedVersion >= Number.MAX_SAFE_INTEGER) {
        throw new Error("Assessment version is invalid.");
      }

      if (Number(this.version) !== expectedVersion) {
        throw new Error(
          "The assessment has changed. Refresh before saving.",
        );
      }

      if (this.isModified("status") && !validIdentifier(this.updatedByAdminId)) {
        throw new Error("Verified administrator identity is required.");
      }
      this.$where = {
        ...(this.$where ?? {}),
        version: expectedVersion,
        status: previous.status,
      };

      this.version = expectedVersion + 1;
    }
  },
);

WeeklyAssessmentSchema.pre("findOneAndUpdate", function () {
  throw new Error("Assessment updates require validated document saves.");
});

WeeklyAssessmentSchema.pre("updateOne", { query: true, document: false }, function () {
  throw new Error("Assessment updates require validated document saves.");
});

WeeklyAssessmentSchema.pre("updateOne", { document: true, query: false }, function () {
  throw new Error("Assessment updates require validated document saves.");
});

WeeklyAssessmentSchema.pre("updateMany", function () {
  throw new Error("Bulk assessment updates are not allowed.");
});

WeeklyAssessmentSchema.pre("bulkWrite", function () {
  throw new Error("Bulk assessment writes are not allowed.");
});

WeeklyAssessmentSchema.pre("insertMany", function () {
  throw new Error("Assessment creation requires validated document saves.");
});

WeeklyAssessmentSchema.pre(
  "replaceOne",
  function protectAssessmentReplacement() {
    throw new Error(
      "Assessment replacement is not allowed. Use a validated document save.",
    );
  },
);

WeeklyAssessmentSchema.pre(
  "findOneAndReplace",
  function protectAssessmentFindReplacement() {
    throw new Error(
      "Assessment replacement is not allowed. Use a validated document save.",
    );
  },
);

WeeklyAssessmentSchema.pre(
  "deleteOne",
  { document: false, query: true },
  function protectAssessmentDeletion() {
    this.setQuery({
      $and: [
        this.getFilter(),
        {
          assessmentType: {
            $ne: "mcq",
          },
        },
      ],
    });
  },
);

WeeklyAssessmentSchema.pre(
  "deleteMany",
  function protectAssessmentBulkDeletion() {
    this.setQuery({
      $and: [
        this.getFilter(),
        {
          assessmentType: {
            $ne: "mcq",
          },
        },
      ],
    });
  },
);

WeeklyAssessmentSchema.pre(
  "findOneAndDelete",
  function protectAssessmentFindDeletion() {
    this.setQuery({
      $and: [
        this.getFilter(),
        {
          assessmentType: {
            $ne: "mcq",
          },
        },
      ],
    });
  },
);

WeeklyAssessmentSchema.pre(
  "deleteOne",
  { document: true, query: false },
  function protectAssessmentDocumentDeletion() {
    if (this.assessmentType === "mcq") {
      throw new Error(
        "MCQ examinations must be archived instead of deleted.",
      );
    }
  },
);

export type WeeklyAssessmentAvailability =
  | "draft"
  | "upcoming"
  | "available"
  | "closing"
  | "expired"
  | "locked"
  | "archived"
  | "invalid";

export interface WeeklyAssessmentSchedule {
  assessmentType?: string;
  scheduleMode?: string;
  status?: string;
  isLocked?: boolean;
  startAt?: Date | null;
  dueAt?: Date | null;
  durationMinutes?: number;
}

export function getWeeklyAssessmentAvailability(
  assessment: WeeklyAssessmentSchedule,
  now: Date = new Date(),
): WeeklyAssessmentAvailability {
  if (!validDate(now)) {
    return "invalid";
  }

  if (assessment.status === "archived") {
    return "archived";
  }

  if (assessment.status === "draft") {
    return "draft";
  }

  if (
    assessment.status === "locked" ||
    assessment.isLocked === true
  ) {
    return "locked";
  }

  if (
    assessment.status !== "published" ||
    !validDate(assessment.startAt) ||
    !validDate(assessment.dueAt) ||
    assessment.startAt.getTime() >=
      assessment.dueAt.getTime()
  ) {
    return "invalid";
  }

  if (assessment.assessmentType === "mcq" && (
    assessment.isLocked !== false ||
    assessment.durationMinutes !== WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES ||
    (assessment.scheduleMode !== "enrollment" && (
      !isWeeklyAssessmentSaturday(assessment.startAt) ||
      getLocalDateKey(assessment.startAt) !== getLocalDateKey(new Date(assessment.dueAt.getTime() - 1))
    )) ||
    assessment.dueAt.getTime() - assessment.startAt.getTime() < WEEKLY_ASSESSMENT_LIMITS.DURATION_MS
  )) {
    return "invalid";
  }

  if (
    now.getTime() >= assessment.dueAt.getTime()
  ) {
    return "expired";
  }

  if (
    now.getTime() < assessment.startAt.getTime()
  ) {
    return "upcoming";
  }

  if (
    assessment.assessmentType === "mcq" &&
    assessment.dueAt.getTime() - now.getTime() <
      WEEKLY_ASSESSMENT_LIMITS.DURATION_MS
  ) {
    return "closing";
  }

  return "available";
}

export function isWeeklyAssessmentAvailable(
  assessment: WeeklyAssessmentSchedule,
  now: Date = new Date(),
): boolean {
  return (
    getWeeklyAssessmentAvailability(
      assessment,
      now,
    ) === "available"
  );
}

export interface WeeklyAssessmentEligibilityInput {
  domain: string;
  planCode: unknown;
  internshipStartedAt: Date | null;
  internshipEndsAt: Date | null;
  internshipStatus: string;
  dashboardLoginEnabled: boolean;
  operationsApproved: boolean;
  paymentVerified: boolean;
  completedAttempt: boolean;
  flowVersion?: number;
  applicationDomain?: string;
  selectionAssessmentDomain?: string;
  enrolledDomain?: string;
  selectionPassed?: boolean;
  enrollmentId?: unknown;
  initialCredentialsRevokedAt?: Date | null;
  loginEnabled?: boolean;
  mainAdminApproved?: boolean;
  enrollmentSynchronized?: boolean;
  requiresPasswordChange?: boolean;
}

export interface WeeklyAssessmentEligibilityRecord
  extends WeeklyAssessmentSchedule {
  domainKey: string;
  weekNumber: number;
  eligiblePlanCodes: readonly string[];
}

export type WeeklyAssessmentEligibilityCode =
  | "ELIGIBLE"
  | "FINAL_ENROLLMENT_REQUIRED"
  | "INVALID_DATE"
  | "INVALID_PLAN"
  | "PLAN_NOT_ELIGIBLE"
  | "DOMAIN_NOT_ELIGIBLE"
  | "MAIN_ADMIN_NOT_APPROVED"
  | "ENROLLMENT_SYNC_REQUIRED"
  | "PASSWORD_CHANGE_REQUIRED"
  | "PAYMENT_NOT_VERIFIED"
  | "OPERATIONS_NOT_APPROVED"
  | "DASHBOARD_DISABLED"
  | "INTERNSHIP_NOT_ACTIVE"
  | "INTERNSHIP_NOT_STARTED"
  | "INTERNSHIP_EXPIRED"
  | "INVALID_INTERNSHIP_PERIOD"
  | "ASSESSMENT_OUTSIDE_INTERNSHIP"
  | "ASSESSMENT_WEEK_NOT_REACHED"
  | "ASSESSMENT_NOT_AVAILABLE"
  | "ATTEMPT_ALREADY_COMPLETED";

export interface WeeklyAssessmentEligibilityResult {
  eligible: boolean;
  code: WeeklyAssessmentEligibilityCode;
  message: string;
}

function eligibilityFailure(
  code: WeeklyAssessmentEligibilityCode,
  message: string,
): WeeklyAssessmentEligibilityResult {
  return {
    eligible: false,
    code,
    message,
  };
}

export function getWeeklyAssessmentEligibility(
  assessment: WeeklyAssessmentEligibilityRecord,
  student: WeeklyAssessmentEligibilityInput,
  now: Date = new Date(),
): WeeklyAssessmentEligibilityResult {
  if (!validDate(now)) {
    return eligibilityFailure(
      "INVALID_DATE",
      "Assessment evaluation time is invalid.",
    );
  }

  const plan = getWeeklyAssessmentPlanConfig(
    student.planCode,
  );

  if (!plan) {
    return eligibilityFailure(
      "INVALID_PLAN",
      "A valid internship plan is required.",
    );
  }

  if (
    !Array.isArray(assessment.eligiblePlanCodes) ||
    !assessment.eligiblePlanCodes.includes(plan.code) ||
    !validInteger(
      assessment.weekNumber,
      1,
      plan.maximumWeekNumber,
    )
  ) {
    return eligibilityFailure(
      "PLAN_NOT_ELIGIBLE",
      "This assessment is not available for the selected internship plan.",
    );
  }

  if (
    normalizeWeeklyAssessmentDomain(student.domain) !==
      normalizeWeeklyAssessmentDomain(
        assessment.domainKey,
      ) ||
    !normalizeWeeklyAssessmentDomain(student.domain)
  ) {
    return eligibilityFailure(
      "DOMAIN_NOT_ELIGIBLE",
      "This assessment belongs to another internship domain.",
    );
  }

  if (student.flowVersion !== 2) {
    return eligibilityFailure("FINAL_ENROLLMENT_REQUIRED", "A verified new-plan enrollment is required.");
  }

  if (student.flowVersion === 2) {
    const domain = normalizeWeeklyAssessmentDomain(student.domain);
    if (
      student.selectionPassed !== true ||
      !student.enrollmentId ||
      !validDate(student.initialCredentialsRevokedAt) ||
      student.initialCredentialsRevokedAt.getTime() > now.getTime() ||
      student.loginEnabled !== false ||
      !domain ||
      [student.applicationDomain || student.selectionAssessmentDomain, student.selectionAssessmentDomain, student.enrolledDomain]
        .some(value => normalizeWeeklyAssessmentDomain(value) !== domain)
    ) {
      return eligibilityFailure("FINAL_ENROLLMENT_REQUIRED", "A verified final enrollment in the selected domain is required.");
    }
  }

  if (student.mainAdminApproved !== true) {
    return eligibilityFailure("MAIN_ADMIN_NOT_APPROVED", "Main Admin approval is required.");
  }

  if (student.enrollmentSynchronized !== true) {
    return eligibilityFailure("ENROLLMENT_SYNC_REQUIRED", "Verified enrollment synchronization is required.");
  }

  if (student.requiresPasswordChange !== false) {
    return eligibilityFailure("PASSWORD_CHANGE_REQUIRED", "Change your initial dashboard password before starting an examination.");
  }

  if (student.paymentVerified !== true) {
    return eligibilityFailure(
      "PAYMENT_NOT_VERIFIED",
      "Verified internship payment is required.",
    );
  }

  if (student.operationsApproved !== true) {
    return eligibilityFailure(
      "OPERATIONS_NOT_APPROVED",
      "Student Operations approval is required.",
    );
  }

  if (student.dashboardLoginEnabled !== true) {
    return eligibilityFailure(
      "DASHBOARD_DISABLED",
      "Student dashboard access is disabled.",
    );
  }

  if (student.internshipStatus !== "active") {
    return eligibilityFailure(
      "INTERNSHIP_NOT_ACTIVE",
      "An active internship is required.",
    );
  }

  if (
    !validDate(student.internshipStartedAt) ||
    !validDate(student.internshipEndsAt)
  ) {
    return eligibilityFailure(
      "INVALID_INTERNSHIP_PERIOD",
      "The internship schedule is invalid.",
    );
  }

  const internshipStart =
    student.internshipStartedAt.getTime();

  const internshipEnd =
    student.internshipEndsAt.getTime();

  const currentTime = now.getTime();

  const expectedDuration =
    plan.durationDays * 24 * 60 * 60 * 1000;

  if (
    internshipEnd - internshipStart !==
    expectedDuration
  ) {
    return eligibilityFailure(
      "INVALID_INTERNSHIP_PERIOD",
      "Internship dates do not match the selected plan.",
    );
  }

  if (currentTime < internshipStart) {
    return eligibilityFailure(
      "INTERNSHIP_NOT_STARTED",
      "The internship has not started.",
    );
  }

  if (currentTime >= internshipEnd) {
    return eligibilityFailure(
      "INTERNSHIP_EXPIRED",
      "The internship period has ended.",
    );
  }

  if (assessment.assessmentType === "mcq" && assessment.scheduleMode !== "enrollment") {
    return eligibilityFailure("ASSESSMENT_NOT_AVAILABLE", "Legacy examinations are not available for new attempts.");
  }

  if (assessment.scheduleMode === "enrollment") {
    const window = getWeeklyAssessmentEnrollmentWindow(student.internshipStartedAt, student.internshipEndsAt, assessment.weekNumber);
    if (!window) return eligibilityFailure("ASSESSMENT_OUTSIDE_INTERNSHIP", "The internship does not contain a complete eligible assessment window.");
    if (currentTime < window.startAt.getTime()) {
      return eligibilityFailure("ASSESSMENT_WEEK_NOT_REACHED", "The required internship days have not been completed.");
    }
    assessment = { ...assessment, ...window };
  }

  if (
    !validDate(assessment.startAt) ||
    !validDate(assessment.dueAt) ||
    assessment.startAt.getTime() < internshipStart ||
    assessment.dueAt.getTime() > internshipEnd
  ) {
    return eligibilityFailure(
      "ASSESSMENT_OUTSIDE_INTERNSHIP",
      "The examination schedule is outside the internship period.",
    );
  }

  const elapsedDays = Math.floor(
    (assessment.startAt.getTime() - internshipStart) /
      (24 * 60 * 60 * 1000),
  );

  const currentWeek =
    Math.floor(elapsedDays / 7) + 1;

  if (assessment.scheduleMode !== "enrollment" && assessment.weekNumber !== currentWeek) {
    return eligibilityFailure(
      "ASSESSMENT_WEEK_NOT_REACHED",
      "The examination schedule does not match the internship learning week.",
    );
  }

  if (student.completedAttempt !== false) {
    return eligibilityFailure(
      "ATTEMPT_ALREADY_COMPLETED",
      "The permitted examination attempt has already been completed.",
    );
  }

  if (
    !isWeeklyAssessmentAvailable(
      assessment,
      now,
    )
  ) {
    return eligibilityFailure(
      "ASSESSMENT_NOT_AVAILABLE",
      "The examination is not currently available.",
    );
  }

  return {
    eligible: true,
    code: "ELIGIBLE",
    message: "The student is eligible for this assessment.",
  };
}

export function getWeeklyAssessmentAttemptDeadline(
  assessment: WeeklyAssessmentSchedule,
  startedAt: Date,
): Date | null {
  if (
    assessment.assessmentType !== "mcq" ||
    !validDate(startedAt) ||
    !validDate(assessment.startAt) ||
    !validDate(assessment.dueAt) ||
    assessment.durationMinutes !==
      WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES ||
    !isWeeklyAssessmentAvailable(
      assessment,
      startedAt,
    )
  ) {
    return null;
  }

  const deadline = Math.min(
    startedAt.getTime() +
      WEEKLY_ASSESSMENT_LIMITS.DURATION_MS,
    assessment.dueAt.getTime(),
  );

  return new Date(deadline);
}

export function getWeeklyAssessmentRemainingSeconds(
  expiresAt: Date,
  now: Date = new Date(),
): number {
  if (
    !validDate(expiresAt) ||
    !validDate(now)
  ) {
    return 0;
  }

  return Math.max(
    0,
    Math.min(
      WEEKLY_ASSESSMENT_LIMITS.DURATION_SECONDS,
      Math.ceil(
        (expiresAt.getTime() - now.getTime()) / 1000,
      ),
    ),
  );
}

export function isWeeklyAssessmentAttemptExpired(
  expiresAt: Date,
  now: Date = new Date(),
): boolean {
  return (
    !validDate(expiresAt) ||
    !validDate(now) ||
    now.getTime() >= expiresAt.getTime()
  );
}

export interface WeeklyAssessmentAnswer {
  questionId: string;
  selectedOptionIndex: number | null;
}

export interface WeeklyAssessmentScoringQuestion {
  questionId: string;
  correctOptionIndex: number;
  marks: number;
}

export interface WeeklyAssessmentScore {
  totalQuestions: number;
  answeredQuestions: number;
  unansweredQuestions: number;
  correctAnswers: number;
  incorrectAnswers: number;
  totalMarks: number;
  obtainedMarks: number;
  passingMarks: number;
  percentage: number;
  passed: boolean;
  resultStatus: "completed" | "passed" | "failed";
  accuracy: number;
}

export function calculateWeeklyAssessmentScore(
  questions: readonly WeeklyAssessmentScoringQuestion[],
  answers: readonly WeeklyAssessmentAnswer[],
  passingMarks = 0,
): WeeklyAssessmentScore {
  if (
    !Array.isArray(questions) ||
    questions.length !==
      WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT
  ) {
    throw new Error(
      "A valid thirty-question answer key is required.",
    );
  }

  if (
    !Array.isArray(answers) ||
    answers.length >
      WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT
  ) {
    throw new Error(
      "The submitted examination answers are invalid.",
    );
  }

  const questionMap = new Map<
    string,
    WeeklyAssessmentScoringQuestion
  >();

  let totalMarks = 0;

  for (const question of questions) {
    if (
      !question ||
      !validIdentifier(question.questionId) ||
      !validInteger(
        question.correctOptionIndex,
        0,
        3,
      ) ||
      !validInteger(question.marks, 1, 100) ||
      questionMap.has(question.questionId)
    ) {
      throw new Error(
        "The stored examination answer key is invalid.",
      );
    }

    questionMap.set(
      question.questionId,
      question,
    );

    totalMarks += question.marks;
  }

  if (
    !validInteger(
      passingMarks,
      0,
      totalMarks,
    )
  ) {
    throw new Error(
      "The examination passing marks are invalid.",
    );
  }

  const submittedAnswers = new Map<
    string,
    number | null
  >();

  for (const answer of answers) {
    if (
      !answer ||
      !questionMap.has(answer.questionId) ||
      submittedAnswers.has(answer.questionId) ||
      (
        answer.selectedOptionIndex !== null &&
        !validInteger(
          answer.selectedOptionIndex,
          0,
          3,
        )
      )
    ) {
      throw new Error(
        "An invalid or duplicate examination answer was submitted.",
      );
    }

    submittedAnswers.set(
      answer.questionId,
      answer.selectedOptionIndex,
    );
  }

  let answeredQuestions = 0;

  let correctAnswers = 0;

  let incorrectAnswers = 0;

  let obtainedMarks = 0;

  for (const question of questions) {
    const selected = submittedAnswers.get(
      question.questionId,
    );

    if (
      selected === undefined ||
      selected === null
    ) {
      continue;
    }

    answeredQuestions += 1;

    if (
      selected === question.correctOptionIndex
    ) {
      correctAnswers += 1;

      obtainedMarks += question.marks;
    } else {
      incorrectAnswers += 1;
    }
  }

  const percentage =
    Math.round(
      (obtainedMarks / totalMarks) * 10000,
    ) / 100;

  const passed =
    obtainedMarks >= passingMarks;

  return {
    totalQuestions: questions.length,
    answeredQuestions,
    unansweredQuestions:
      questions.length - answeredQuestions,
    correctAnswers,
    incorrectAnswers,
    totalMarks,
    obtainedMarks,
    passingMarks,
    percentage,
    passed,
    accuracy: answeredQuestions ? Math.round(correctAnswers / answeredQuestions * 10000) / 100 : 0,
    resultStatus: passingMarks === 0 ? "completed" : passed ? "passed" : "failed",
  };
}

export function serializeWeeklyAssessmentForStudent(
  value: unknown,
  now: Date = new Date(),
  enrollment?: Pick<WeeklyAssessmentEligibilityInput, "internshipStartedAt" | "internshipEndsAt">,
) {
  if (!isRecord(value) || !validDate(now)) {
    return null;
  }

  if (
    value.status !== "published" ||
    value.isLocked !== false
  ) {
    return null;
  }

  if (value.assessmentType === "mcq" && value.scheduleMode !== "enrollment") return null;
  if (value.scheduleMode === "enrollment") {
    if (!enrollment) return null;
    const window = getWeeklyAssessmentEnrollmentWindow(enrollment.internshipStartedAt, enrollment.internshipEndsAt, Number(value.weekNumber));
    if (!window) return null;
    value = { ...value, ...window };
  }
  if (!isRecord(value)) return null;
  const startAt = validDate(value.startAt)
    ? value.startAt
    : null;

  const dueAt = validDate(value.dueAt)
    ? value.dueAt
    : null;

  if (
    !startAt ||
    !dueAt ||
    startAt.getTime() >= dueAt.getTime()
  ) {
    return null;
  }

  const availability =
    getWeeklyAssessmentAvailability(
      {
        assessmentType: cleanString(
          value.assessmentType || "task",
          20,
        ),
        scheduleMode: cleanString(value.scheduleMode, 20),
        status: "published",
        isLocked: false,
        startAt,
        dueAt,
        durationMinutes:
          typeof value.durationMinutes === "number"
            ? value.durationMinutes
            : undefined,
      },
      now,
    );

  if (availability === "invalid") return null;
  if (value.assessmentType === "mcq" && value.scheduleMode === "enrollment" &&
      (value.totalMarks !== 30 || value.passingMarks !== 0)) return null;

  if (value.assessmentType === "mcq") {
    const plans = value.eligiblePlanCodes;
    if (!Array.isArray(plans) || plans.length === 0 || plans.length > 3 ||
        new Set(plans).size !== plans.length ||
        !plans.every((code) => {
          const plan = getWeeklyAssessmentPlanConfig(code);
          return plan !== null && code === plan.code && validInteger(value.weekNumber, 1, plan.maximumWeekNumber);
        }) || value.questionCount !== WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT ||
        !validInteger(value.totalMarks, 30, 3000) ||
        !validInteger(value.passingMarks ?? 0, 0, Number(value.totalMarks))) return null;
  }

  return {
    id: String(value._id ?? value.id ?? ""),
    assessmentCode: cleanString(
      value.assessmentCode,
      40,
    ),
    assessmentType: cleanString(
      value.assessmentType || "task",
      20,
    ),
    title: cleanString(value.title, 180),
    description: cleanString(
      value.description,
      4000,
    ),
    domain: cleanString(value.domain, 120),
    domainKey: normalizeWeeklyAssessmentDomain(
      value.domainKey,
    ),
    module: cleanString(value.module, 160),
    weekNumber: Number(value.weekNumber ?? 1),
    week: Number(value.weekNumber ?? 1),
    topics: Array.isArray(value.topics)
      ? value.topics
          .filter(
            (topic): topic is string =>
              typeof topic === "string",
          )
          .slice(0, 40)
      : [],
    eligiblePlanCodes: Array.isArray(
      value.eligiblePlanCodes,
    )
      ? value.eligiblePlanCodes
          .map(normalizeWeeklyAssessmentPlanCode)
          .filter(
            (
              code,
            ): code is WeeklyAssessmentPlanCode =>
              code !== null,
          )
      : [],
    questionCount: Number(
      value.questionCount ?? 0,
    ),
    durationMinutes:
      value.assessmentType === "mcq"
        ? WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES
        : null,
    totalMarks: Number(value.totalMarks ?? 0),
    passingMarks: Number(value.passingMarks ?? 0),
    instructions: cleanString(
      value.instructions,
      5000,
    ),
    startAt: startAt.toISOString(),
    dueAt: dueAt.toISOString(),
    deadline: dueAt.toISOString(),
    timezone: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    status: "published",
    isLocked: false,
    availability,
    canStart: availability === "available",
    maxAttempts:
      value.assessmentType === "mcq"
        ? 1
        : Number(value.maxAttempts ?? 1),
    securityPolicy:
      value.assessmentType === "mcq"
        ? {
            ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
          }
        : null,
    serverTime: now.toISOString(),
  };
}

const modelRegistry = new WeakMap<
  Connection,
  Model<WeeklyAssessmentDocument>
>();

export async function getWeeklyAssessmentModel(): Promise<
  Model<WeeklyAssessmentDocument>
> {
  const connection = await connectStudentDB();
  if (connection.readyState !== 1) throw new Error("Student database is unavailable.");

  const cached = modelRegistry.get(connection);

  if (cached) {
    return cached;
  }

  const existing = connection.models
    .WeeklyAssessment as
    | Model<WeeklyAssessmentDocument>
    | undefined;

  if (existing) {
    modelRegistry.set(
      connection,
      existing,
    );

    return existing;
  }

  const model =
    connection.model<WeeklyAssessmentDocument>(
      "WeeklyAssessment",
      WeeklyAssessmentSchema,
      COLLECTION_NAME,
    );

  modelRegistry.set(
    connection,
    model,
  );

  return model;
}

export const getWeeklyAssessment = getWeeklyAssessmentModel;

export async function ensureWeeklyAssessmentIndexes(): Promise<void> {
  const model = await getWeeklyAssessmentModel();
  await model.createIndexes();
}


export function serializeWeeklyAssessmentQuestionsForStudent(value: unknown) {
  if (!Array.isArray(value) || value.length !== WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT) return null;
  const ids = new Set<string>();
  const texts = new Set<string>();
  const result: { questionId: string; question: string; options: string[]; marks: number }[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.questionId !== "string" || !validIdentifier(item.questionId) ||
        ids.has(item.questionId) || typeof item.question !== "string" ||
        item.question.trim().length < 5 || item.question.length > WEEKLY_ASSESSMENT_LIMITS.MAX_QUESTION_LENGTH ||
        !Array.isArray(item.options) || item.options.length !== 4 ||
        !item.options.every((option: unknown): option is string => typeof option === "string" &&
          option.trim().length > 0 && option.length <= WEEKLY_ASSESSMENT_LIMITS.MAX_OPTION_LENGTH) ||
        !uniqueStrings(item.options) || typeof item.marks !== "number" || !validInteger(item.marks, 1, 100)) return null;
    const normalized = normalizeText(item.question);
    if (texts.has(normalized)) return null;
    texts.add(normalized);
    ids.add(item.questionId);
    result.push({ questionId: item.questionId, question: item.question, options: [...item.options], marks: item.marks });
  }
  return result;
}
