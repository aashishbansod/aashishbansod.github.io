import "server-only";
import {
  Schema,
  Types,
  type Connection,
  type InferSchemaType,
  type Model,
} from "mongoose";
import { randomUUID, randomInt } from "node:crypto";
import { connectStudentDB } from "@/lib/db";
import StudentModel, { canStudentAccessWeeklyAssessments, getStudentWeeklyAssessmentPlan, hasStudentPassedAssessment } from "@/models/Student";
import {
  WEEKLY_ASSESSMENT_LIMITS as L,
  WEEKLY_ASSESSMENT_PLAN_CODES,
  getWeeklyAssessmentPlanConfig,
  getWeeklyAssessmentModel,
  normalizeWeeklyAssessmentDomain,
  getWeeklyAssessmentEligibility,
  getWeeklyAssessmentEnrollmentWindow,
  getWeeklyAssessmentAttemptDeadline,
  calculateWeeklyAssessmentScore,
  getWeeklyAssessmentRemainingSeconds,
  type WeeklyAssessmentEligibilityInput,
  type WeeklyAssessmentEligibilityRecord,
  type WeeklyAssessmentScoringQuestion,
  type WeeklyAssessmentPlanCode,
} from "@/models/WeeklyAssessment";

export const WEEKLY_ASSESSMENT_ATTEMPT_STATUSES = [
  "in-progress",
  "submitted",
  "expired",
] as const;

export type WeeklyAssessmentAttemptStatus =
  (typeof WEEKLY_ASSESSMENT_ATTEMPT_STATUSES)[number];

const COLLECTION = "weekly_assessment_attempts";
const MODEL_NAME = "WeeklyAssessmentAttempt";
const DAY_MS = 86_400_000;

function isInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function isValidDate(value: unknown): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

function isValidIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(value)
  );
}

function isValidObjectId(value: unknown): value is Types.ObjectId {
  return (
    value instanceof Types.ObjectId &&
    /^[a-fA-F0-9]{24}$/.test(value.toHexString())
  );
}

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

function validateOptions(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 4) {
    return false;
  }

  if (
    !value.every(
      (option): option is string =>
        typeof option === "string" &&
        option.trim().length > 0 &&
        option.length <= L.MAX_OPTION_LENGTH,
    )
  ) {
    return false;
  }

  return new Set(value.map(normalizeText)).size === 4;
}

function shuffle<T>(values: readonly T[]): T[] {
  const result = [...values];

  for (let index = result.length - 1; index > 0; index--) {
    const target = randomInt(index + 1);

    [result[index], result[target]] = [
      result[target],
      result[index],
    ];
  }

  return result;
}

function removePrivateFields(
  _document: unknown,
  result: object,
) {
  Reflect.deleteProperty(result, "answerKey");
  Reflect.deleteProperty(result, "__v");
  Reflect.deleteProperty(result, "passingMarks");
  Reflect.deleteProperty(result, "passed");

  return result;
}

export class WeeklyAssessmentAttemptError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
  ) {
    super(message);

    this.name = "WeeklyAssessmentAttemptError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

const questionSchema = new Schema(
  {
    questionId: {
      type: String,
      required: true,
      validate: isValidIdentifier,
    },

    question: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: L.MAX_QUESTION_LENGTH,
    },

    options: {
      type: [String],
      required: true,
      validate: {
        validator: validateOptions,
        message: "Exactly four unique options are required.",
      },
    },

    marks: {
      type: Number,
      required: true,
      validate: (value: number) =>
        isInteger(value, 1, 100),
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
  },
);

const answerKeySchema = new Schema(
  {
    questionId: {
      type: String,
      required: true,
      validate: isValidIdentifier,
    },

    correctOptionIndex: {
      type: Number,
      required: true,
      validate: (value: number) =>
        isInteger(value, 0, 3),
    },

    marks: {
      type: Number,
      required: true,
      validate: (value: number) =>
        isInteger(value, 1, 100),
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
  },
);

const answerSchema = new Schema(
  {
    questionId: {
      type: String,
      required: true,
      validate: isValidIdentifier,
    },

    selectedOptionIndex: {
      type: Number,
      default: null,
      validate: (value: number | null) =>
        value === null || isInteger(value, 0, 3),
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
  },
);

const weeklyAssessmentAttemptSchema = new Schema(
  {
    attemptId: {
      type: String,
      required: true,
      default: randomUUID,
      immutable: true,
      validate: isValidIdentifier,
    },

    studentId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },

    flowVersion: { type: Number, enum: [1, 2], immutable: true },
    enrollmentId: { type: Schema.Types.ObjectId, immutable: true },
    assessmentId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },

    assessmentVersion: {
      type: Number,
      required: true,
      immutable: true,
      validate: (value: number) =>
        isInteger(value, 1, Number.MAX_SAFE_INTEGER),
    },

    domainKey: {
      type: String,
      required: true,
      immutable: true,
      trim: true,
      maxlength: 140,
      validate: (value: string) =>
        value.length > 0 &&
        normalizeWeeklyAssessmentDomain(value) === value,
    },

    planCode: {
      type: String,
      required: true,
      enum: [...WEEKLY_ASSESSMENT_PLAN_CODES],
      immutable: true,
    },

    weekNumber: {
      type: Number,
      required: true,
      immutable: true,
      validate: (value: number) =>
        isInteger(value, 1, Number.MAX_SAFE_INTEGER),
    },

    internshipStartedAt: {
      type: Date,
      required: true,
      immutable: true,
    },

    internshipEndsAt: {
      type: Date,
      required: true,
      immutable: true,
    },

    assessmentStartAt: {
      type: Date,
      required: true,
      immutable: true,
    },

    assessmentDueAt: {
      type: Date,
      required: true,
      immutable: true,
    },

    startedAt: {
      type: Date,
      required: true,
      immutable: true,
    },

    expiresAt: {
      type: Date,
      required: true,
      immutable: true,
    },

    questions: {
      type: [questionSchema],
      required: true,
      immutable: true,
      validate: {
        validator: (value: unknown[]) =>
          Array.isArray(value) &&
          value.length === L.QUESTION_COUNT,
        message: "Invalid assessment question count.",
      },
    },

    answerKey: {
      type: [answerKeySchema],
      required: true,
      immutable: true,
      select: false,
      validate: {
        validator: (value: unknown[]) =>
          Array.isArray(value) &&
          value.length === L.QUESTION_COUNT,
        message: "Invalid assessment answer key.",
      },
    },

    answers: {
      type: [answerSchema],
      default: [],
      validate: {
        validator: (value: unknown[]) =>
          Array.isArray(value) &&
          value.length <= L.QUESTION_COUNT,
        message: "Invalid assessment answers.",
      },
    },


    passingMarks: { type: Number, select: false, immutable: true },
    passed: { type: Boolean, select: false },

    totalMarks: {
      type: Number,
      required: true,
      immutable: true,
      validate: (value: number) =>
        isInteger(value, 1, L.QUESTION_COUNT * 100),
    },

    status: {
      type: String,
      enum: [...WEEKLY_ASSESSMENT_ATTEMPT_STATUSES],
      default: "in-progress",
      required: true,
    },

    obtainedMarks: {
      type: Number,
      default: null,
      validate: (value: number | null) =>
        value === null ||
        isInteger(value, 0, L.QUESTION_COUNT * 100),
    },

    percentage: {
      type: Number,
      default: null,
      validate: (value: number | null) =>
        value === null ||
        (
          Number.isFinite(value) &&
          value >= 0 &&
          value <= 100
        ),
    },


    correctAnswers: {
      type: Number,
      default: null,
      validate: (value: number | null) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 30 && Number.isInteger(value)),
    },

    incorrectAnswers: {
      type: Number,
      default: null,
      validate: (value: number | null) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 30 && Number.isInteger(value)),
    },

    unansweredQuestions: {
      type: Number,
      default: null,
      validate: (value: number | null) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 30 && Number.isInteger(value)),
    },

    accuracy: {
      type: Number,
      default: null,
      validate: (value: number | null) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100),
    },

    timeTakenSeconds: {
      type: Number,
      default: null,
      validate: (value: number | null) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 900 && Number.isInteger(value)),
    },

    submittedAt: {
      type: Date,
      default: null,
    },

    evaluatedAt: {
      type: Date,
      default: null,
    },

    answerKeyReleasedAt: { type: Date, default: null },
    answerKeyReleasedBy: { type: Schema.Types.ObjectId, default: null },

    tabSwitches: {
      type: Number,
      default: 0,
      required: true,
      validate: (value: number) =>
        isInteger(value, 0, L.MAX_VIOLATIONS),
    },

    fullscreenExits: {
      type: Number,
      default: 0,
      required: true,
      validate: (value: number) =>
        isInteger(value, 0, L.MAX_VIOLATIONS),
    },
  },
  {
    timestamps: true,
    collection: COLLECTION,
    strict: "throw",
    strictQuery: "throw",
    optimisticConcurrency: true,
    autoIndex: process.env.NODE_ENV !== "production",
    minimize: false,

    toJSON: {
      transform: removePrivateFields,
    },

    toObject: {
      transform: removePrivateFields,
    },
  },
);

weeklyAssessmentAttemptSchema.index(
  {
    studentId: 1,
    assessmentId: 1,
  },
  {
    unique: true,
    name: "weekly_attempt_student_assessment_unique",
  },
);

weeklyAssessmentAttemptSchema.index(
  { studentId: 1, enrollmentId: 1, weekNumber: 1 },
  { unique: true, partialFilterExpression: { flowVersion: 2, enrollmentId: { $type: "objectId" } }, name: "weekly_attempt_enrollment_week_unique" },
);

weeklyAssessmentAttemptSchema.index(
  {
    attemptId: 1,
  },
  {
    unique: true,
    name: "weekly_attempt_id_unique",
  },
);

weeklyAssessmentAttemptSchema.index({
  status: 1,
  expiresAt: 1,
});

weeklyAssessmentAttemptSchema.index({
  assessmentId: 1,
  status: 1,
  createdAt: -1,
});

weeklyAssessmentAttemptSchema.index({
  studentId: 1,
  status: 1,
  createdAt: -1,
});

weeklyAssessmentAttemptSchema.index({
  domainKey: 1,
  planCode: 1,
  weekNumber: 1,
  status: 1,
});

weeklyAssessmentAttemptSchema.index({
  status: 1,
  evaluatedAt: -1,
});

export type WeeklyAssessmentAttemptDocument =
  InferSchemaType<typeof weeklyAssessmentAttemptSchema>;

export type WeeklyAssessmentAttemptModel =
  Model<WeeklyAssessmentAttemptDocument>;

interface WeeklyAssessmentAttemptHookDocument
  extends WeeklyAssessmentAttemptDocument {
  readonly _id: Types.ObjectId;
  readonly isNew: boolean;
  get(path: string): unknown;
  isSelected(path: string): boolean;
  isModified(path: string): boolean;
  modifiedPaths(): string[];
  set(path: string, value: unknown): unknown;
  readonly constructor: WeeklyAssessmentAttemptModel;
}

export interface WeeklyAssessmentAttemptAnswer {
  questionId: string;
  selectedOptionIndex: number | null;
}

export interface WeeklyAttemptSource
  extends WeeklyAssessmentEligibilityRecord {
  _id: Types.ObjectId;
  version: number;
  totalMarks: number;
  questions: readonly (
    WeeklyAssessmentScoringQuestion & {
      question: string;
      options: readonly string[];
    }
  )[];
}

export interface WeeklyAssessmentAttemptMutationInput {
  answers?: readonly WeeklyAssessmentAttemptAnswer[];
  tabSwitches?: number;
  fullscreenExits?: number;
}

export interface WeeklyAssessmentAttemptAdminFilters {
  assessmentId?: string | Types.ObjectId;
  studentId?: string | Types.ObjectId;
  domainKey?: string;
  planCode?: WeeklyAssessmentPlanCode;
  weekNumber?: number;
  status?: WeeklyAssessmentAttemptStatus;
  page?: number;
  limit?: number;
}

function parseObjectId(
  value: string | Types.ObjectId,
): Types.ObjectId {
  if (isValidObjectId(value)) {
    return value;
  }

  if (
    typeof value !== "string" ||
    !/^[a-fA-F0-9]{24}$/.test(value)
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_OBJECT_ID",
      "Invalid resource identifier.",
    );
  }

  return new Types.ObjectId(value);
}

function validateAnswers(
  answers: readonly WeeklyAssessmentAttemptAnswer[],
  questionIds: ReadonlySet<string>,
): WeeklyAssessmentAttemptAnswer[] {
  if (
    !Array.isArray(answers) ||
    answers.length > L.QUESTION_COUNT
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ANSWERS",
      "Invalid assessment answers.",
    );
  }

  const seen = new Set<string>();
  const result: WeeklyAssessmentAttemptAnswer[] = [];

  for (const answer of answers) {
    if (
      !answer ||
      typeof answer !== "object" ||
      !isValidIdentifier(answer.questionId) ||
      !questionIds.has(answer.questionId) ||
      seen.has(answer.questionId)
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_QUESTION",
        "Invalid or duplicate assessment question.",
      );
    }

    if (
      answer.selectedOptionIndex !== null &&
      !isInteger(answer.selectedOptionIndex, 0, 3)
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_OPTION",
        "Invalid selected answer option.",
      );
    }

    seen.add(answer.questionId);

    result.push({
      questionId: answer.questionId,
      selectedOptionIndex: answer.selectedOptionIndex,
    });
  }

  return result;
}

weeklyAssessmentAttemptSchema.pre(
  "validate",
  async function () {
    const now = Date.now();
    const document =
      this as unknown as WeeklyAssessmentAttemptHookDocument;

    const planCodeValue: unknown =
      document.get("planCode");
    const planCode =
      typeof planCodeValue === "string"
        ? WEEKLY_ASSESSMENT_PLAN_CODES.find(
            (code) => code === planCodeValue,
          )
        : undefined;
    const plan =
      planCode
        ? getWeeklyAssessmentPlanConfig(planCode)
        : null;
    const maximumWeekNumber =
      plan?.maximumWeekNumber;
    const domainKey: unknown =
      document.get("domainKey");

    if (
      !plan ||
      typeof maximumWeekNumber !== "number" ||
      !isInteger(
        document.get("weekNumber"),
        1,
        maximumWeekNumber,
      ) ||
      typeof domainKey !== "string" ||
      !domainKey ||
      normalizeWeeklyAssessmentDomain(domainKey) !== domainKey
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_PLAN_SNAPSHOT",
        "Invalid assessment plan or domain.",
      );
    }

    const studentId: unknown =
      document.get("studentId");
    const assessmentId: unknown =
      document.get("assessmentId");

    if (
      !isValidObjectId(studentId) ||
      !isValidObjectId(assessmentId)
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_ATTEMPT_OWNER",
        "Invalid assessment ownership.",
      );
    }

    if ((document.isNew && document.get("flowVersion") !== 2) || (document.get("flowVersion") === 2 && !isValidObjectId(document.get("enrollmentId")))) {
      throw new WeeklyAssessmentAttemptError("INVALID_ENROLLMENT", "Final enrollment identifier is required.", 403);
    }
    const getValue = (path: string): unknown =>
      document.get(path);
    const startedAtValue = getValue("startedAt");
    const expiresAtValue = getValue("expiresAt");
    const internshipStartedAtValue = getValue("internshipStartedAt");
    const internshipEndsAtValue = getValue("internshipEndsAt");
    const assessmentStartAtValue = getValue("assessmentStartAt");
    const assessmentDueAtValue = getValue("assessmentDueAt");

    const dates = [
      startedAtValue,
      expiresAtValue,
      internshipStartedAtValue,
      internshipEndsAtValue,
      assessmentStartAtValue,
      assessmentDueAtValue,
    ];

    if (!dates.every(isValidDate)) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_ATTEMPT_DATES",
        "Invalid assessment schedule.",
      );
    }

    const internshipStart =
      (internshipStartedAtValue as Date).getTime();

    const internshipEnd =
      (internshipEndsAtValue as Date).getTime();

    const assessmentStart =
      (assessmentStartAtValue as Date).getTime();

    const assessmentDue =
      (assessmentDueAtValue as Date).getTime();

    const startedAt = (startedAtValue as Date).getTime();
    const expiresAt = (expiresAtValue as Date).getTime();

    const window = getWeeklyAssessmentEnrollmentWindow(new Date(internshipStart), new Date(internshipEnd), document.weekNumber);

    if (
      internshipEnd <= internshipStart ||
      internshipEnd - internshipStart !==
        plan.durationDays * DAY_MS ||
      assessmentStart < internshipStart ||
      assessmentDue > internshipEnd ||
      assessmentDue <= assessmentStart ||
      startedAt < assessmentStart ||
      startedAt >= assessmentDue ||
      startedAt > now ||
      expiresAt <= startedAt ||
      expiresAt !== Math.min(startedAt + L.DURATION_MS, assessmentDue) ||
      expiresAt > assessmentDue ||
      expiresAt > internshipEnd ||
      (document.isNew && (!window || assessmentStart !== window.startAt.getTime() || assessmentDue !== window.dueAt.getTime()))
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_ATTEMPT_SCHEDULE",
        "Assessment attempt is outside its permitted schedule.",
      );
    }

    if (
      !Array.isArray(document.questions) ||
      document.questions.length !== L.QUESTION_COUNT
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_QUESTION_SNAPSHOT",
        "Invalid assessment question snapshot.",
      );
    }

    const questionIds = new Set<string>();
    const questionTexts = new Set<string>();

    let expectedTotalMarks = 0;

    for (const question of document.questions) {
      if (
        !isValidIdentifier(question.questionId) ||
        typeof question.question !== "string" ||
        question.question.trim().length < 5 ||
        question.question.length > L.MAX_QUESTION_LENGTH ||
        !validateOptions(question.options) ||
        !isInteger(question.marks, 1, 100) || (document.isNew && question.marks !== 1)
      ) {
        throw new WeeklyAssessmentAttemptError(
          "INVALID_QUESTION_SNAPSHOT",
          "Invalid assessment question.",
        );
      }

      const normalizedQuestion = normalizeText(
        question.question,
      );

      if (
        questionIds.has(question.questionId) ||
        questionTexts.has(normalizedQuestion)
      ) {
        throw new WeeklyAssessmentAttemptError(
          "DUPLICATE_QUESTION",
          "Duplicate assessment questions are prohibited.",
        );
      }

      questionIds.add(question.questionId);
      questionTexts.add(normalizedQuestion);

      expectedTotalMarks += question.marks;
    }

    if (
      !isInteger(
        document.totalMarks,
        1,
        L.QUESTION_COUNT * 100,
      ) ||
      document.totalMarks !== expectedTotalMarks ||
      (document.isNew && document.totalMarks !== L.QUESTION_COUNT)
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_MARKS",
        "Invalid assessment marking configuration.",
      );
    }

    const answers = validateAnswers(
      document.answers.map((answer) => ({
        questionId: answer.questionId,
        selectedOptionIndex:
          answer.selectedOptionIndex ?? null,
      })),
      questionIds,
    );

    if (
      !isInteger(
        document.tabSwitches,
        0,
        L.MAX_VIOLATIONS,
      ) ||
      !isInteger(
        document.fullscreenExits,
        0,
        L.MAX_VIOLATIONS,
      )
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_INTEGRITY_COUNTERS",
        "Invalid assessment integrity counters.",
      );
    }

    let scoringQuestions: WeeklyAssessmentScoringQuestion[];

    if (document.isNew || document.isSelected("answerKey")) {
      scoringQuestions = document.answerKey.map((entry) => ({
        questionId: entry.questionId,
        correctOptionIndex: entry.correctOptionIndex,
        marks: entry.marks,
      }));
    } else {
      const model = document.constructor;

      const stored = await model
        .findById(document._id)
        .select("+answerKey")
        .lean()
        .exec();

      if (!stored) {
        throw new WeeklyAssessmentAttemptError(
          "ATTEMPT_NOT_FOUND",
          "Assessment attempt was not found.",
          404,
        );
      }

      scoringQuestions = stored.answerKey.map((entry) => ({
        questionId: entry.questionId,
        correctOptionIndex: entry.correctOptionIndex,
        marks: entry.marks,
      }));
    }

    if (scoringQuestions.length !== L.QUESTION_COUNT) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_ANSWER_KEY",
        "Invalid assessment answer key.",
      );
    }

    const keyMap = new Map<
      string,
      WeeklyAssessmentScoringQuestion
    >();

    for (const entry of scoringQuestions) {
      if (
        !isValidIdentifier(entry.questionId) ||
        !questionIds.has(entry.questionId) ||
        keyMap.has(entry.questionId) ||
        !isInteger(entry.correctOptionIndex, 0, 3) ||
        !isInteger(entry.marks, 1, 100)
      ) {
        throw new WeeklyAssessmentAttemptError(
          "INVALID_ANSWER_KEY",
          "Assessment answer key validation failed.",
        );
      }

      keyMap.set(entry.questionId, entry);
    }

    for (const question of document.questions) {
      if (
        keyMap.get(question.questionId)?.marks !==
        question.marks
      ) {
        throw new WeeklyAssessmentAttemptError(
          "ANSWER_KEY_MISMATCH",
          "Assessment answer key does not match its questions.",
        );
      }
    }

    const score = calculateWeeklyAssessmentScore(
      scoringQuestions,
      answers,
      0,
    );

    if (score.totalMarks !== document.totalMarks) {
      throw new WeeklyAssessmentAttemptError(
        "SCORE_CONFIGURATION_MISMATCH",
        "Assessment score configuration is invalid.",
      );
    }

    const releasedAt = document.get("answerKeyReleasedAt");
    const releasedBy = document.get("answerKeyReleasedBy");
    if ((releasedAt != null || releasedBy != null) && (document.status === "in-progress" || !isValidDate(releasedAt) || !isValidObjectId(releasedBy) || !isValidDate(document.evaluatedAt) || releasedAt.getTime() < document.evaluatedAt.getTime() || releasedAt.getTime() < assessmentDue || releasedAt.getTime() > now)) {
      throw new WeeklyAssessmentAttemptError("INVALID_ANSWER_KEY_RELEASE", "Invalid answer key release evidence.", 409);
    }

    if (document.status === "in-progress") {
      if (
        document.submittedAt != null ||
        document.evaluatedAt != null ||
        document.obtainedMarks != null ||
        document.percentage != null || document.get("passingMarks") != null || document.get("passed") != null ||
        document.correctAnswers != null || document.incorrectAnswers != null || document.unansweredQuestions != null || document.accuracy != null || document.timeTakenSeconds != null
      ) {
        throw new WeeklyAssessmentAttemptError(
          "INVALID_ACTIVE_STATE",
          "Active assessments cannot contain finalized results.",
        );
      }

      if (now >= expiresAt) {
        throw new WeeklyAssessmentAttemptError(
          "ATTEMPT_EXPIRED",
          "Assessment attempt has expired.",
          409,
        );
      }

      return;
    }

    if (
      document.status !== "submitted" &&
      document.status !== "expired"
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_ATTEMPT_STATUS",
        "Invalid assessment attempt status.",
      );
    }

    if (
      !isValidDate(document.submittedAt) ||
      !isValidDate(document.evaluatedAt)
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_FINALIZATION",
        "Assessment finalization timestamps are required.",
      );
    }

    const submittedAt = document.submittedAt.getTime();
    const evaluatedAt = document.evaluatedAt.getTime();

    if (
      submittedAt < startedAt ||
      evaluatedAt < submittedAt ||
      evaluatedAt > now ||
      (
        document.status === "submitted" &&
        submittedAt >= expiresAt
      ) ||
      (
        document.status === "expired" &&
        (
          submittedAt !== expiresAt ||
          now < expiresAt
        )
      )
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_FINALIZATION_TIME",
        "Invalid assessment submission or evaluation time.",
      );
    }

    document.obtainedMarks = score.obtainedMarks;
    document.percentage = score.percentage;
    document.correctAnswers = score.correctAnswers;
    document.incorrectAnswers = score.incorrectAnswers;
    document.unansweredQuestions = score.unansweredQuestions;
    document.accuracy = score.accuracy;
    document.timeTakenSeconds = Math.ceil((submittedAt - startedAt) / 1000);
  },
);

weeklyAssessmentAttemptSchema.pre(
  "save",
  async function () {
    const document =
      this as unknown as WeeklyAssessmentAttemptHookDocument;

    if (document.isNew) {
      if (document.get("passingMarks") != null || document.get("passed") != null) {
        throw new WeeklyAssessmentAttemptError("LEGACY_RESULT_FIELDS", "Weekly assessments use score-only results.");
      }
      if (
        document.status !== "in-progress" ||
        document.answers.length !== 0 ||
        document.tabSwitches !== 0 ||
        document.fullscreenExits !== 0 ||
        Date.now() >= document.expiresAt.getTime()
      ) {
        throw new WeeklyAssessmentAttemptError(
          "INVALID_INITIAL_STATE",
          "New assessment attempts must start in an empty active state.",
        );
      }

      return;
    }

    const model = document.constructor;

    const previous = await model
      .findById(document._id)
      .select(
        "status expiresAt answers tabSwitches fullscreenExits answerKeyReleasedAt answerKeyReleasedBy",
      )
      .lean()
      .exec();

    if (!previous) {
      throw new WeeklyAssessmentAttemptError(
        "ATTEMPT_NOT_FOUND",
        "Assessment attempt was not found.",
        404,
      );
    }

    if (previous.status !== "in-progress" && previous.answerKeyReleasedAt == null && previous.answerKeyReleasedBy == null && isValidDate(document.get("answerKeyReleasedAt")) && isValidObjectId(document.get("answerKeyReleasedBy")) && document.status === previous.status && document.modifiedPaths().every(path => ["answerKeyReleasedAt", "answerKeyReleasedBy", "updatedAt"].includes(path))) {
      return;
    }
    if (document.isModified("answerKeyReleasedAt") || document.isModified("answerKeyReleasedBy")) {
      throw new WeeklyAssessmentAttemptError("INVALID_ANSWER_KEY_RELEASE", "Only finalized attempts may be released once.", 409);
    }
    if (previous.status !== "in-progress") {
      throw new WeeklyAssessmentAttemptError(
        "ATTEMPT_ALREADY_FINALIZED",
        "Finalized assessment attempts cannot be modified.",
        409,
      );
    }

    const immutablePaths = [
      "attemptId",
      "flowVersion",
      "enrollmentId",
      "studentId",
      "assessmentId",
      "assessmentVersion",
      "domainKey",
      "planCode",
      "weekNumber",
      "internshipStartedAt",
      "internshipEndsAt",
      "assessmentStartAt",
      "assessmentDueAt",
      "startedAt",
      "expiresAt",
      "questions",
      "answerKey",
      "totalMarks",
      "passingMarks",
      "passed",
    ];

    if (
      immutablePaths.some((path) => document.isModified(path))
    ) {
      throw new WeeklyAssessmentAttemptError(
        "IMMUTABLE_ATTEMPT_SNAPSHOT",
        "Assessment snapshots cannot be modified.",
        409,
      );
    }

    if (
      !isInteger(
        previous.tabSwitches,
        0,
        L.MAX_VIOLATIONS,
      ) ||
      !isInteger(
        previous.fullscreenExits,
        0,
        L.MAX_VIOLATIONS,
      ) ||
      document.tabSwitches < previous.tabSwitches ||
      document.fullscreenExits < previous.fullscreenExits
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_INTEGRITY_UPDATE",
        "Assessment integrity counters cannot decrease.",
      );
    }

    if (!isValidDate(previous.expiresAt)) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_EXPIRATION",
        "Assessment expiration configuration is invalid.",
      );
    }

    const expiration = previous.expiresAt.getTime();
    if (document.status === "expired" && (document.isModified("answers") || document.isModified("tabSwitches") || document.isModified("fullscreenExits"))) {
      throw new WeeklyAssessmentAttemptError("ATTEMPT_EXPIRED", "Only stored answers may be finalized.", 409);
    }

    if (Date.now() >= expiration) {
      if (
        document.status !== "expired" ||
        document.isModified("answers") ||
        document.isModified("tabSwitches") ||
        document.isModified("fullscreenExits")
      ) {
        throw new WeeklyAssessmentAttemptError(
          "ATTEMPT_EXPIRED",
          "Expired attempts can only finalize previously stored answers.",
          409,
        );
      }
    } else if (document.status === "expired") {
      throw new WeeklyAssessmentAttemptError(
        "ATTEMPT_NOT_EXPIRED",
        "Assessment attempt has not expired.",
        409,
      );
    }
  },
);

function denyMutation(): never {
  throw new WeeklyAssessmentAttemptError(
    "UNSAFE_ATTEMPT_MUTATION",
    "Assessment attempts require validated document operations.",
    405,
  );
}

weeklyAssessmentAttemptSchema.pre(
  "updateOne",
  {
    query: true,
    document: false,
  },
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "updateOne",
  {
    query: false,
    document: true,
  },
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "updateMany",
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "findOneAndUpdate",
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "replaceOne",
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "findOneAndReplace",
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "deleteOne",
  {
    query: true,
    document: false,
  },
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "deleteOne",
  {
    query: false,
    document: true,
  },
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "deleteMany",
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "findOneAndDelete",
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "insertMany",
  denyMutation,
);

weeklyAssessmentAttemptSchema.pre(
  "bulkWrite",
  denyMutation,
);

const registry = new WeakMap<
  Connection,
  WeeklyAssessmentAttemptModel
>();

export async function getWeeklyAssessmentAttemptModel(): Promise<WeeklyAssessmentAttemptModel> {
  const connection = await connectStudentDB();

  if (connection.readyState !== 1) {
    throw new WeeklyAssessmentAttemptError("DATABASE_UNAVAILABLE", "Assessment database unavailable.", 503);
  }
  const cached = registry.get(connection);

  if (cached) {
    return cached;
  }

  const existing = connection.models[
    MODEL_NAME
  ] as WeeklyAssessmentAttemptModel | undefined;

  const model =
    existing ??
    connection.model<WeeklyAssessmentAttemptDocument>(
      MODEL_NAME,
      weeklyAssessmentAttemptSchema,
      COLLECTION,
    );

  registry.set(connection, model);

  return model;
}

export const getWeeklyAssessmentAttempt =
  getWeeklyAssessmentAttemptModel;

export async function ensureWeeklyAssessmentAttemptIndexes(): Promise<void> {
  const model = await getWeeklyAssessmentAttemptModel();

  await model.createIndexes();
}

export async function createWeeklyAssessmentAttempt(
  studentId: Types.ObjectId,
  student: WeeklyAssessmentEligibilityInput,
  assessment: WeeklyAttemptSource,
) {
  if (
    !isValidObjectId(studentId) ||
    !assessment ||
    !isValidObjectId(assessment._id)
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ATTEMPT_REQUEST",
      "Invalid assessment attempt request.",
    );
  }

  if (
    !isInteger(
      assessment.version,
      1,
      Number.MAX_SAFE_INTEGER,
    )
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ASSESSMENT_VERSION",
      "Invalid assessment version.",
    );
  }

  const owner = await StudentModel.findById(studentId).lean().exec();
  if (!owner || owner.flowVersion !== 2 || !canStudentAccessWeeklyAssessments(owner)) {
    throw new WeeklyAssessmentAttemptError("ENROLLMENT_NOT_VERIFIED", "Active final student enrollment is required.", 403);
  }
  const ownerPlan = getStudentWeeklyAssessmentPlan(owner);
  if (!ownerPlan) {
    throw new WeeklyAssessmentAttemptError("INVALID_PLAN", "Verified internship plan is required.", 403);
  }
  student = {
    ...student,
    domain: owner.internshipTrack,
    planCode: ownerPlan.planCode,
    internshipStartedAt: owner.internshipStartedAt ?? null,
    internshipEndsAt: owner.internshipEndsAt ?? null,
    internshipStatus: owner.internshipStatus,
    dashboardLoginEnabled: true,
    operationsApproved: true,
    paymentVerified: true,
    mainAdminApproved: true,
    enrollmentSynchronized: true,
    requiresPasswordChange: false,
    flowVersion: owner.flowVersion ?? undefined,
    applicationDomain: owner.applicationDomain ?? undefined,
    selectionAssessmentDomain: owner.selectionAssessmentDomain ?? undefined,
    enrolledDomain: owner.enrolledDomain ?? undefined,
    selectionPassed: hasStudentPassedAssessment(owner),
    enrollmentId: owner.enrollmentId,
    initialCredentialsRevokedAt: owner.initialCredentialsRevokedAt ?? null,
    loginEnabled: owner.loginEnabled,
  };
  const enrollmentId = owner.flowVersion === 2 ? owner.enrollmentId : undefined;
  if (owner.flowVersion === 2 && !isValidObjectId(enrollmentId)) {
    throw new WeeklyAssessmentAttemptError("INVALID_ENROLLMENT", "Final enrollment identifier is required.", 403);
  }
  const matchesEnrollment = (attempt: { flowVersion?: number | null; enrollmentId?: Types.ObjectId | null }) =>
    owner.flowVersion !== 2 || (attempt.flowVersion === 2 && String(attempt.enrollmentId) === String(enrollmentId));
  if (!student || student.mainAdminApproved !== true || student.paymentVerified !== true || student.operationsApproved !== true || student.enrollmentSynchronized !== true || student.requiresPasswordChange !== false) {
    throw new WeeklyAssessmentAttemptError("ENROLLMENT_NOT_VERIFIED", "Verified Main Admin approved enrollment is required.", 403);
  }
  const sourceModel = await getWeeklyAssessmentModel();
  const current = await sourceModel.findOne({ _id: assessment._id, version: assessment.version, status: "published", isLocked: false, scheduleMode: "enrollment", assessmentType: "mcq" }).select("+questions.correctOptionIndex").lean().exec();
  if (!current) throw new WeeklyAssessmentAttemptError("ASSESSMENT_CHANGED", "Assessment is no longer available.", 409);
  assessment = current as unknown as WeeklyAttemptSource;
  const now = new Date();
  if (assessment.scheduleMode !== "enrollment") throw new WeeklyAssessmentAttemptError("INVALID_SCHEDULE_MODE", "An enrollment-based assessment is required.", 403);

  const eligibility = getWeeklyAssessmentEligibility(
    assessment,
    student,
    now,
  );

  if (!eligibility.eligible) {
    throw new WeeklyAssessmentAttemptError(
      "ASSESSMENT_NOT_ELIGIBLE",
      eligibility.message,
      403,
    );
  }

  const plan = getWeeklyAssessmentPlanConfig(
    student.planCode,
  );

  const window = getWeeklyAssessmentEnrollmentWindow(student.internshipStartedAt, student.internshipEndsAt, assessment.weekNumber);
  if (!window) throw new WeeklyAssessmentAttemptError("INVALID_SCHEDULE", "No eligible internship assessment window exists.", 403);
  const scheduled = { ...assessment, ...window };
  const expiresAt = getWeeklyAssessmentAttemptDeadline(scheduled, now);

  if (
    !plan ||
    !expiresAt ||
    !student.internshipStartedAt ||
    !student.internshipEndsAt ||
    !scheduled.startAt ||
    !scheduled.dueAt ||
    !isInteger(
      assessment.weekNumber,
      1,
      plan.maximumWeekNumber,
    ) ||
    !assessment.domainKey ||
    normalizeWeeklyAssessmentDomain(
      assessment.domainKey,
    ) !== assessment.domainKey
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ATTEMPT_ELIGIBILITY",
      "Assessment plan or internship eligibility is invalid.",
      403,
    );
  }

  const model = await getWeeklyAssessmentAttemptModel();

  const existing = await model
    .findOne({
      studentId,
      assessmentId: assessment._id,
    })
    .exec();

  if (existing) {
    if (!matchesEnrollment(existing) || existing.planCode !== plan.code || existing.internshipStartedAt.getTime() !== student.internshipStartedAt.getTime() || existing.internshipEndsAt.getTime() !== student.internshipEndsAt.getTime()) {
      throw new WeeklyAssessmentAttemptError("ENROLLMENT_CONFLICT", "Existing attempt belongs to another enrollment.", 409);
    }
    return existing;
  }
  const indexes = await model.collection.indexes();
  const hasUnique = (fields: string[]) => indexes.some(index => index.unique === true && !index.sparse && !index.partialFilterExpression && Object.keys(index.key).length === fields.length && fields.every((field, i) => Object.keys(index.key)[i] === field && index.key[field] === 1));
  const weeklyUnique = indexes.some(index => index.name === "weekly_attempt_enrollment_week_unique" && index.unique === true && index.key.studentId === 1 && index.key.enrollmentId === 1 && index.key.weekNumber === 1 && Object.keys(index.key).length === 3 && index.partialFilterExpression?.flowVersion === 2 && index.partialFilterExpression?.enrollmentId?.$type === "objectId");
  if (!hasUnique(["studentId", "assessmentId"]) || !hasUnique(["attemptId"]) || !weeklyUnique) {
    throw new WeeklyAssessmentAttemptError("INDEXES_REQUIRED", "Assessment storage is not ready.", 503);
  }

  if (
    !Array.isArray(assessment.questions) ||
    assessment.questions.length !== L.QUESTION_COUNT
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ASSESSMENT_QUESTIONS",
      "Assessment questions are not configured correctly.",
      409,
    );
  }

  const questionIds = new Set<string>();
  const questionTexts = new Set<string>();

  for (const question of assessment.questions) {
    if (
      !question ||
      !isValidIdentifier(question.questionId) ||
      typeof question.question !== "string" ||
      question.question.trim().length < 5 ||
      question.question.length > L.MAX_QUESTION_LENGTH ||
      !validateOptions(question.options) ||
      !isInteger(question.correctOptionIndex, 0, 3) ||
      question.marks !== 1
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_ASSESSMENT_QUESTION",
        "Assessment contains an invalid question.",
        409,
      );
    }

    const normalizedQuestion = normalizeText(
      question.question,
    );

    if (
      questionIds.has(question.questionId) ||
      questionTexts.has(normalizedQuestion)
    ) {
      throw new WeeklyAssessmentAttemptError(
        "DUPLICATE_ASSESSMENT_QUESTION",
        "Assessment contains duplicate questions.",
        409,
      );
    }

    questionIds.add(question.questionId);
    questionTexts.add(normalizedQuestion);
  }

  const score = calculateWeeklyAssessmentScore(
    assessment.questions,
    [],
    0,
  );

  if (
    score.totalMarks !== assessment.totalMarks ||
    assessment.totalMarks !== L.QUESTION_COUNT
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ASSESSMENT_MARKS",
      "Assessment marks are not configured correctly.",
      409,
    );
  }

  const snapshots = shuffle(
    assessment.questions,
  ).map((question) => {
    const optionOrder = shuffle([0, 1, 2, 3]);

    const correctOptionIndex = optionOrder.indexOf(
      question.correctOptionIndex,
    );

    if (!isInteger(correctOptionIndex, 0, 3)) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_SHUFFLED_ANSWER",
        "Assessment answer configuration is invalid.",
        409,
      );
    }

    return {
      question: {
        questionId: question.questionId,
        question: question.question.trim(),
        options: optionOrder.map(
          (index) => question.options[index],
        ),
        marks: question.marks,
      },

      key: {
        questionId: question.questionId,
        correctOptionIndex,
        marks: question.marks,
      },
    };
  });

  const [latestOwner, latestSource] = await Promise.all([
    StudentModel.findById(studentId).lean().exec(),
    sourceModel.exists({ _id: assessment._id, version: assessment.version, status: "published", isLocked: false }),
  ]);
  if (!latestOwner || !latestSource || !canStudentAccessWeeklyAssessments(latestOwner) || latestOwner.flowVersion !== 2 || String(latestOwner.enrollmentId) !== String(enrollmentId) || getStudentWeeklyAssessmentPlan(latestOwner)?.planCode !== plan.code || normalizeWeeklyAssessmentDomain(latestOwner.internshipTrack) !== assessment.domainKey || latestOwner.internshipStartedAt?.getTime() !== student.internshipStartedAt.getTime() || latestOwner.internshipEndsAt?.getTime() !== student.internshipEndsAt.getTime() || Date.now() >= expiresAt.getTime()) {
    throw new WeeklyAssessmentAttemptError("ENROLLMENT_OR_ASSESSMENT_CHANGED", "Enrollment or assessment changed. Refresh before starting.", 409);
  }
  try {
    const created = await model.create({
      studentId,
      flowVersion: owner.flowVersion ?? undefined,
      enrollmentId,
      assessmentId: assessment._id,
      assessmentVersion: assessment.version,
      domainKey: assessment.domainKey,
      planCode: plan.code,
      weekNumber: assessment.weekNumber,
      internshipStartedAt: student.internshipStartedAt,
      internshipEndsAt: student.internshipEndsAt,
      assessmentStartAt: scheduled.startAt,
      assessmentDueAt: scheduled.dueAt,
      startedAt: now,
      expiresAt,
      questions: snapshots.map(
        (snapshot) => snapshot.question,
      ),
      answerKey: snapshots.map(
        (snapshot) => snapshot.key,
      ),
      answers: [],
      totalMarks: assessment.totalMarks,
      status: "in-progress",
      obtainedMarks: null,
      percentage: null,
      submittedAt: null,
      evaluatedAt: null,
      tabSwitches: 0,
      fullscreenExits: 0,
    });

    const publicAttempt = await model
      .findById(created._id)
      .exec();

    if (!publicAttempt) {
      throw new WeeklyAssessmentAttemptError(
        "ATTEMPT_RETRIEVAL_FAILED",
        "Unable to retrieve the created assessment attempt.",
        500,
      );
    }

    return publicAttempt;
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }

    const concurrentAttempt = await model
      .findOne({
        studentId,
        assessmentId: assessment._id,
      })
      .exec();

    if (concurrentAttempt && matchesEnrollment(concurrentAttempt) && concurrentAttempt.planCode === plan.code && concurrentAttempt.internshipStartedAt.getTime() === student.internshipStartedAt.getTime() && concurrentAttempt.internshipEndsAt.getTime() === student.internshipEndsAt.getTime()) {
      return concurrentAttempt;
    }

    throw new WeeklyAssessmentAttemptError(
      "ATTEMPT_CREATION_CONFLICT",
      "Assessment attempt creation conflicted with another request.",
      409,
    );
  }
}

export async function findStudentWeeklyAssessmentAttempt(
  studentId: string | Types.ObjectId,
  attemptId: string,
) {
  if (!isValidIdentifier(attemptId)) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ATTEMPT_ID",
      "Invalid assessment attempt identifier.",
    );
  }

  const model = await getWeeklyAssessmentAttemptModel();

  return model
    .findOne({
      studentId: parseObjectId(studentId),
      attemptId,
    })
    .exec();
}

async function getOwnedAttemptForMutation(
  studentId: string | Types.ObjectId,
  attemptId: string,
) {
  if (!isValidIdentifier(attemptId)) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ATTEMPT_ID",
      "Invalid assessment attempt identifier.",
    );
  }

  const model = await getWeeklyAssessmentAttemptModel();

  const attempt = await model
    .findOne({
      studentId: parseObjectId(studentId),
      attemptId,
    })
    .select("+answerKey")
    .exec();

  if (!attempt) {
    throw new WeeklyAssessmentAttemptError(
      "ATTEMPT_NOT_FOUND",
      "Assessment attempt was not found.",
      404,
    );
  }

  return attempt;
}

type MutableAttempt = Awaited<
  ReturnType<typeof getOwnedAttemptForMutation>
>;

async function assertActiveAttemptEnrollment(attempt: MutableAttempt): Promise<void> {
  const owner = await StudentModel.findById(attempt.studentId).lean().exec();
  if (!owner || owner.flowVersion !== 2 || !canStudentAccessWeeklyAssessments(owner) ||
      normalizeWeeklyAssessmentDomain(owner.internshipTrack) !== attempt.domainKey ||
      getStudentWeeklyAssessmentPlan(owner)?.planCode !== attempt.planCode ||
      owner.internshipStartedAt?.getTime() !== attempt.internshipStartedAt.getTime() ||
      owner.internshipEndsAt?.getTime() !== attempt.internshipEndsAt.getTime() ||
      (owner.flowVersion === 2 && (attempt.flowVersion !== 2 || String(owner.enrollmentId) !== String(attempt.enrollmentId)))) {
    throw new WeeklyAssessmentAttemptError("ENROLLMENT_ACCESS_DENIED", "Current enrollment does not authorize this assessment.", 403);
  }
}


function applyMutation(
  attempt: MutableAttempt,
  input: WeeklyAssessmentAttemptMutationInput,
): void {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_MUTATION_INPUT",
      "Invalid assessment update request.",
    );
  }

  const permittedFields = new Set([
    "answers",
    "tabSwitches",
    "fullscreenExits",
  ]);

  if (
    Object.keys(input).some(
      (field) => !permittedFields.has(field),
    )
  ) {
    throw new WeeklyAssessmentAttemptError(
      "UNSUPPORTED_MUTATION_FIELD",
      "Assessment update contains unsupported fields.",
    );
  }

  if (input.answers !== undefined) {
    const questionIds = new Set(
      attempt.questions.map(
        (question) => question.questionId,
      ),
    );

    const validated = validateAnswers(
      input.answers,
      questionIds,
    );

    const merged = new Map<
      string,
      WeeklyAssessmentAttemptAnswer
    >();

    for (const answer of attempt.answers) {
      merged.set(answer.questionId, {
        questionId: answer.questionId,
        selectedOptionIndex:
          answer.selectedOptionIndex ?? null,
      });
    }

    for (const answer of validated) {
      merged.set(answer.questionId, answer);
    }

    attempt.set(
      "answers",
      attempt.questions
        .filter((question) =>
          merged.has(question.questionId),
        )
        .map((question) => merged.get(question.questionId)),
    );
  }

  if (input.tabSwitches !== undefined) {
    if (
      !isInteger(
        input.tabSwitches,
        attempt.tabSwitches,
        L.MAX_VIOLATIONS,
      )
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_TAB_SWITCH_COUNT",
        "Invalid assessment tab switch count.",
      );
    }

    attempt.tabSwitches = input.tabSwitches;
  }

  if (input.fullscreenExits !== undefined) {
    if (
      !isInteger(
        input.fullscreenExits,
        attempt.fullscreenExits,
        L.MAX_VIOLATIONS,
      )
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_FULLSCREEN_EXIT_COUNT",
        "Invalid assessment fullscreen exit count.",
      );
    }

    attempt.fullscreenExits = input.fullscreenExits;
  }
}

async function finalizeExpiredAttempt(
  attempt: MutableAttempt,
) {
  if (attempt.status !== "in-progress") {
    return attempt;
  }

  const now = new Date();

  if (now.getTime() < attempt.expiresAt.getTime()) {
    throw new WeeklyAssessmentAttemptError(
      "ATTEMPT_NOT_EXPIRED",
      "Assessment attempt has not expired.",
      409,
    );
  }

  attempt.status = "expired";
  attempt.submittedAt = new Date(
    attempt.expiresAt.getTime(),
  );
  attempt.evaluatedAt = now;

  await attempt.save();

  return attempt;
}

function isVersionConflict(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === "VersionError"
  );
}

async function getPublicAttempt(attempt: MutableAttempt) {
  const model = await getWeeklyAssessmentAttemptModel();

  const result = await model
    .findOne({
      _id: attempt._id,
      studentId: attempt.studentId,
    })
    .exec();

  if (!result) {
    throw new WeeklyAssessmentAttemptError(
      "ATTEMPT_NOT_FOUND",
      "Assessment attempt was not found.",
      404,
    );
  }

  return result;
}

export async function saveWeeklyAssessmentAttemptAnswers(
  studentId: string | Types.ObjectId,
  attemptId: string,
  input: WeeklyAssessmentAttemptMutationInput,
) {
  const attempt = await getOwnedAttemptForMutation(
    studentId,
    attemptId,
  );

  if (attempt.status !== "in-progress") {
    return getPublicAttempt(attempt);
  }

  if (Date.now() >= attempt.expiresAt.getTime()) {
    return expireWeeklyAssessmentAttempt(
      studentId,
      attemptId,
    );
  }

  await assertActiveAttemptEnrollment(attempt);
  applyMutation(attempt, input);

  try {
    await attempt.save();

    return getPublicAttempt(attempt);
  } catch (error) {
    if (
      error instanceof WeeklyAssessmentAttemptError &&
      error.code === "ATTEMPT_EXPIRED"
    ) {
      return expireWeeklyAssessmentAttempt(
        studentId,
        attemptId,
      );
    }

    if (isVersionConflict(error)) {
      throw new WeeklyAssessmentAttemptError(
        "ATTEMPT_UPDATE_CONFLICT",
        "Assessment was updated by another request. Refresh before saving again.",
        409,
      );
    }

    throw error;
  }
}

export async function submitWeeklyAssessmentAttempt(
  studentId: string | Types.ObjectId,
  attemptId: string,
  input: WeeklyAssessmentAttemptMutationInput = {},
) {
  const attempt = await getOwnedAttemptForMutation(
    studentId,
    attemptId,
  );

  if (attempt.status !== "in-progress") {
    return getPublicAttempt(attempt);
  }

  const now = new Date();

  if (now.getTime() >= attempt.expiresAt.getTime()) {
    return expireWeeklyAssessmentAttempt(
      studentId,
      attemptId,
    );
  }

  await assertActiveAttemptEnrollment(attempt);
  applyMutation(attempt, input);

  attempt.status = "submitted";
  attempt.submittedAt = now;
  attempt.evaluatedAt = new Date();

  try {
    await attempt.save();

    return getPublicAttempt(attempt);
  } catch (error) {
    if (
      error instanceof WeeklyAssessmentAttemptError &&
      error.code === "ATTEMPT_EXPIRED"
    ) {
      return expireWeeklyAssessmentAttempt(
        studentId,
        attemptId,
      );
    }

    if (isVersionConflict(error)) {
      const latest = await getOwnedAttemptForMutation(
        studentId,
        attemptId,
      );

      if (latest.status !== "in-progress") {
        return getPublicAttempt(latest);
      }

      if (Date.now() >= latest.expiresAt.getTime()) {
        return expireWeeklyAssessmentAttempt(
          studentId,
          attemptId,
        );
      }

      throw new WeeklyAssessmentAttemptError(
        "ATTEMPT_SUBMISSION_CONFLICT",
        "Assessment changed during submission. Refresh and submit again.",
        409,
      );
    }

    throw error;
  }
}

export async function expireWeeklyAssessmentAttempt(
  studentId: string | Types.ObjectId,
  attemptId: string,
) {
  for (let retry = 0; retry < 3; retry++) {
    const attempt = await getOwnedAttemptForMutation(
      studentId,
      attemptId,
    );

    if (attempt.status !== "in-progress") {
      return getPublicAttempt(attempt);
    }

    try {
      await finalizeExpiredAttempt(attempt);

      return getPublicAttempt(attempt);
    } catch (error) {
      if (!isVersionConflict(error)) {
        throw error;
      }
    }
  }

  throw new WeeklyAssessmentAttemptError(
    "ATTEMPT_FINALIZATION_CONFLICT",
    "Unable to finalize the assessment due to concurrent updates.",
    409,
  );
}

export async function finalizeExpiredWeeklyAssessmentAttempts(
  limit = 100,
) {
  if (!isInteger(limit, 1, 500)) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_BATCH_LIMIT",
      "Invalid assessment finalization batch limit.",
    );
  }

  const model = await getWeeklyAssessmentAttemptModel();

  const attempts = await model
    .find({
      status: "in-progress",
      expiresAt: {
        $lte: new Date(),
      },
    })
    .select("studentId attemptId")
    .sort({
      expiresAt: 1,
      _id: 1,
    })
    .limit(limit)
    .lean()
    .exec();

  let finalized = 0;
  let failed = 0;
  let alreadySubmitted = 0;

  const failures: {
    attemptId: string;
    code: string;
  }[] = [];

  const concurrency = 10;

  for (
    let offset = 0;
    offset < attempts.length;
    offset += concurrency
  ) {
    const batch = attempts.slice(
      offset,
      offset + concurrency,
    );

    const results = await Promise.allSettled(
      batch.map((attempt) =>
        expireWeeklyAssessmentAttempt(
          attempt.studentId,
          attempt.attemptId,
        ),
      ),
    );

    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        if (result.value.status === "expired") {
          finalized++;
        } else {
          alreadySubmitted++;
        }

        return;
      }

      failed++;

      failures.push({
        attemptId: batch[index].attemptId,
        code:
          result.reason instanceof
          WeeklyAssessmentAttemptError
            ? result.reason.code
            : "FINALIZATION_FAILED",
      });
    });
  }

  return {
    processed: attempts.length,
    finalized,
    alreadySubmitted,
    failed,
    failures,
    batchLimit: limit,
    serverTime: new Date().toISOString(),
  };
}

export function serializeWeeklyAssessmentAttempt(
  attempt: WeeklyAssessmentAttemptDocument,
  now = new Date(),
) {
  if (
    !isValidDate(now) ||
    !isValidDate(attempt.startedAt) ||
    !isValidDate(attempt.expiresAt)
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_ATTEMPT_TIMESTAMPS",
      "Invalid assessment attempt timestamps.",
      500,
    );
  }

  const isActive = attempt.status === "in-progress";

  const hasExpired =
    now.getTime() >= attempt.expiresAt.getTime();

  const canContinue = isActive && !hasExpired;

  return {
    attemptId: attempt.attemptId,
    assessmentId: String(attempt.assessmentId),
    assessmentVersion: attempt.assessmentVersion,
    domainKey: attempt.domainKey,
    planCode: attempt.planCode,
    weekNumber: attempt.weekNumber,
    status: attempt.status,
    startedAt: attempt.startedAt.toISOString(),
    expiresAt: attempt.expiresAt.toISOString(),

    submittedAt: isValidDate(attempt.submittedAt)
      ? attempt.submittedAt.toISOString()
      : null,

    evaluatedAt: isValidDate(attempt.evaluatedAt)
      ? attempt.evaluatedAt.toISOString()
      : null,

    remainingSeconds: canContinue
      ? Math.max(
          0,
          getWeeklyAssessmentRemainingSeconds(
            attempt.expiresAt,
            now,
          ),
        )
      : 0,

    canContinue,
    requiresFinalization: isActive && hasExpired,

    questions: canContinue
      ? attempt.questions.map((question) => ({
          questionId: question.questionId,
          question: question.question,
          options: [...question.options],
          marks: question.marks,
        }))
      : [],

    answers: canContinue ? attempt.answers.map((answer) => ({
      questionId: answer.questionId,
      selectedOptionIndex:
        answer.selectedOptionIndex ?? null,
    })) : [],

    questionCount: attempt.questions.length,

    answeredCount: attempt.answers.filter(
      (answer) =>
        isInteger(answer.selectedOptionIndex, 0, 3),
    ).length,

    totalMarks: attempt.totalMarks,

    obtainedMarks: null,
    percentage: null,
    resultStatus: isActive ? null : "completed" as const,
    correctAnswers: null,
    incorrectAnswers: null,
    unansweredQuestions: null,
    accuracy: null,
    timeTakenSeconds: isActive ? null : attempt.timeTakenSeconds ?? null,
    answerKeyReleasedAt: isValidDate(attempt.answerKeyReleasedAt) ? attempt.answerKeyReleasedAt.toISOString() : null,
    answerKeyAvailable: !isActive && isValidDate(attempt.answerKeyReleasedAt) && isValidObjectId(attempt.answerKeyReleasedBy),

    tabSwitches: attempt.tabSwitches,
    fullscreenExits: attempt.fullscreenExits,

    serverTime: now.toISOString(),
  };
}

export function serializeWeeklyAssessmentAttemptForAdmin(
  attempt: WeeklyAssessmentAttemptDocument,
  now = new Date(),
) {
  const serialized = serializeWeeklyAssessmentAttempt(
    attempt,
    now,
  );

  return {
    attemptId: serialized.attemptId,
    studentId: String(attempt.studentId),
    flowVersion: attempt.flowVersion ?? 1,
    enrollmentId: attempt.enrollmentId ? String(attempt.enrollmentId) : null,
    assessmentId: serialized.assessmentId,
    assessmentVersion: serialized.assessmentVersion,
    domainKey: serialized.domainKey,
    planCode: serialized.planCode,
    weekNumber: serialized.weekNumber,
    status: serialized.status,

    internshipStartedAt:
      attempt.internshipStartedAt.toISOString(),

    internshipEndsAt:
      attempt.internshipEndsAt.toISOString(),

    assessmentStartAt:
      attempt.assessmentStartAt.toISOString(),

    assessmentDueAt:
      attempt.assessmentDueAt.toISOString(),

    startedAt: serialized.startedAt,
    expiresAt: serialized.expiresAt,
    submittedAt: serialized.submittedAt,
    evaluatedAt: serialized.evaluatedAt,
    remainingSeconds: serialized.remainingSeconds,
    requiresFinalization: serialized.requiresFinalization,
    questionCount: serialized.questionCount,
    answeredCount: serialized.answeredCount,
    totalMarks: serialized.totalMarks,
    obtainedMarks: attempt.status === "in-progress" ? null : attempt.obtainedMarks ?? null,
    percentage: attempt.status === "in-progress" ? null : attempt.percentage ?? null,
    resultStatus: serialized.resultStatus,
    answerKeyReleasedAt: serialized.answerKeyReleasedAt,
    answerKeyAvailable: serialized.answerKeyAvailable,
    correctAnswers: attempt.status === "in-progress" ? null : attempt.correctAnswers ?? null,
    incorrectAnswers: attempt.status === "in-progress" ? null : attempt.incorrectAnswers ?? null,
    unansweredQuestions: attempt.status === "in-progress" ? null : attempt.unansweredQuestions ?? null,
    accuracy: attempt.status === "in-progress" ? null : attempt.accuracy ?? null,
    timeTakenSeconds: serialized.timeTakenSeconds,
    tabSwitches: serialized.tabSwitches,
    fullscreenExits: serialized.fullscreenExits,

    createdAt: isValidDate(attempt.createdAt)
      ? attempt.createdAt.toISOString()
      : null,

    updatedAt: isValidDate(attempt.updatedAt)
      ? attempt.updatedAt.toISOString()
      : null,

    serverTime: serialized.serverTime,
  };
}

function buildAdminAttemptFilter(
  filters: WeeklyAssessmentAttemptAdminFilters,
) {
  const query: {
    assessmentId?: Types.ObjectId;
    studentId?: Types.ObjectId;
    domainKey?: string;
    planCode?: WeeklyAssessmentPlanCode;
    weekNumber?: number;
    status?: WeeklyAssessmentAttemptStatus;
  } = {};

  if (filters.assessmentId !== undefined) {
    query.assessmentId = parseObjectId(
      filters.assessmentId,
    );
  }

  if (filters.studentId !== undefined) {
    query.studentId = parseObjectId(filters.studentId);
  }

  if (filters.domainKey !== undefined) {
    if (
      typeof filters.domainKey !== "string" ||
      filters.domainKey.length > 140
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_DOMAIN_FILTER",
        "Invalid assessment domain filter.",
      );
    }

    const domainKey = normalizeWeeklyAssessmentDomain(
      filters.domainKey,
    );

    if (!domainKey || domainKey.length > 140) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_DOMAIN_FILTER",
        "Invalid assessment domain filter.",
      );
    }

    query.domainKey = domainKey;
  }

  if (filters.planCode !== undefined) {
    const plan = getWeeklyAssessmentPlanConfig(
      filters.planCode,
    );

    if (!plan) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_PLAN_FILTER",
        "Invalid assessment plan filter.",
      );
    }

    query.planCode = plan.code;
  }

  if (filters.weekNumber !== undefined) {
    const maximumWeekNumber = query.planCode
      ? getWeeklyAssessmentPlanConfig(query.planCode)
          ?.maximumWeekNumber ?? 0
      : Math.max(
          ...WEEKLY_ASSESSMENT_PLAN_CODES.map(
            (code) =>
              getWeeklyAssessmentPlanConfig(code)
                ?.maximumWeekNumber ?? 0,
          ),
        );

    if (
      !isInteger(
        filters.weekNumber,
        1,
        maximumWeekNumber,
      )
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_WEEK_FILTER",
        "Invalid assessment week filter.",
      );
    }

    query.weekNumber = filters.weekNumber;
  }

  if (filters.status !== undefined) {
    if (
      !WEEKLY_ASSESSMENT_ATTEMPT_STATUSES.includes(
        filters.status,
      )
    ) {
      throw new WeeklyAssessmentAttemptError(
        "INVALID_STATUS_FILTER",
        "Invalid assessment status filter.",
      );
    }

    query.status = filters.status;
  }

  return query;
}

export async function listWeeklyAssessmentAttemptsForAdmin(
  filters: WeeklyAssessmentAttemptAdminFilters = {},
) {
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 25;

  if (
    !isInteger(page, 1, 10_000) ||
    !isInteger(limit, 1, 100)
  ) {
    throw new WeeklyAssessmentAttemptError(
      "INVALID_PAGINATION",
      "Invalid assessment pagination.",
    );
  }

  const query = buildAdminAttemptFilter(filters);
  const model = await getWeeklyAssessmentAttemptModel();
  const now = new Date();

  const [attempts, total] = await Promise.all([
    model
      .find(query)
      .select("-answerKey -passingMarks -passed")
      .sort({
        createdAt: -1,
        _id: -1,
      })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()
      .exec(),

    model.countDocuments(query).exec(),
  ]);

  const totalPages = Math.ceil(total / limit);

  return {
    attempts: attempts.map((attempt) =>
      serializeWeeklyAssessmentAttemptForAdmin(
        attempt,
        now,
      ),
    ),

    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },

    serverTime: now.toISOString(),
  };
}

interface WeeklyAssessmentStatisticsRow {
  _id: null;
  totalAttempts: number;
  inProgress: number;
  pendingExpiration: number;
  submitted: number;
  expired: number;
  evaluated: number;
  averagePercentage: number | null;
}

export async function getWeeklyAssessmentAttemptStatistics(
  filters: WeeklyAssessmentAttemptAdminFilters = {},
) {
  const model = await getWeeklyAssessmentAttemptModel();
  const query = buildAdminAttemptFilter(filters);
  const now = new Date();

  const [statistics] =
    await model.aggregate<WeeklyAssessmentStatisticsRow>([
      {
        $match: query,
      },
      {
        $group: {
          _id: null,

          totalAttempts: {
            $sum: 1,
          },

          inProgress: {
            $sum: {
              $cond: [
                {
                  $and: [
                    {
                      $eq: ["$status", "in-progress"],
                    },
                    {
                      $gt: ["$expiresAt", now],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },

          pendingExpiration: {
            $sum: {
              $cond: [
                {
                  $and: [
                    {
                      $eq: ["$status", "in-progress"],
                    },
                    {
                      $lte: ["$expiresAt", now],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },

          submitted: {
            $sum: {
              $cond: [
                {
                  $eq: ["$status", "submitted"],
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
                  $eq: ["$status", "expired"],
                },
                1,
                0,
              ],
            },
          },

          evaluated: {
            $sum: {
              $cond: [
                {
                  $and: [
                    {
                      $in: [
                        "$status",
                        ["submitted", "expired"],
                      ],
                    },
                    {
                      $isNumber: "$obtainedMarks",
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },

          averagePercentage: {
            $avg: {
              $cond: [
                {
                  $in: [
                    "$status",
                    ["submitted", "expired"],
                  ],
                },
                "$percentage",
                null,
              ],
            },
          },
        },
      },
    ]);

  const totalAttempts =
    statistics?.totalAttempts ?? 0;

  const submitted = statistics?.submitted ?? 0;
  const expired = statistics?.expired ?? 0;
  const evaluated = statistics?.evaluated ?? 0;

  const round = (value: number) =>
    Math.round(value * 100) / 100;

  return {
    totalAttempts,
    inProgress: statistics?.inProgress ?? 0,
    pendingExpiration:
      statistics?.pendingExpiration ?? 0,
    submitted,
    expired,
    evaluated,

    averagePercentage: round(
      statistics?.averagePercentage ?? 0,
    ),


    completionRate:
      totalAttempts > 0
        ? round(
            ((submitted + expired) / totalAttempts) * 100,
          )
        : 0,

    serverTime: now.toISOString(),
  };
}
export async function releaseWeeklyAssessmentAnswerKey(
  attemptId: string,
  authorizedReviewerId: string | Types.ObjectId,
) {
  if (!isValidIdentifier(attemptId)) {
    throw new WeeklyAssessmentAttemptError("INVALID_ATTEMPT_ID", "Invalid assessment attempt identifier.");
  }
  const reviewerId = parseObjectId(authorizedReviewerId);
  const model = await getWeeklyAssessmentAttemptModel();
  for (let retry = 0; retry < 3; retry++) {
    const attempt = await model.findOne({ attemptId }).select("+answerKey").exec();
    if (!attempt) throw new WeeklyAssessmentAttemptError("ATTEMPT_NOT_FOUND", "Assessment attempt was not found.", 404);
    if (attempt.status === "in-progress" || !isValidDate(attempt.evaluatedAt) || Date.now() < attempt.assessmentDueAt.getTime()) {
      throw new WeeklyAssessmentAttemptError("REVIEW_NOT_READY", "Assessment must be finalized and its examination window closed before release.", 409);
    }
    if (isValidDate(attempt.answerKeyReleasedAt) && isValidObjectId(attempt.answerKeyReleasedBy)) {
      return serializeWeeklyAssessmentAttemptForAdmin(attempt);
    }
    attempt.answerKeyReleasedAt = new Date();
    attempt.answerKeyReleasedBy = reviewerId;
    try {
      await attempt.save();
      return serializeWeeklyAssessmentAttemptForAdmin(attempt);
    } catch (error) {
      if (!isVersionConflict(error)) throw error;
    }
  }
  throw new WeeklyAssessmentAttemptError("RELEASE_CONFLICT", "Concurrent review update. Retry release.", 409);
}

export async function getReleasedWeeklyAssessmentAnswerKey(
  studentId: string | Types.ObjectId,
  attemptId: string,
) {
  const attempt = await getOwnedAttemptForMutation(studentId, attemptId);
  if (attempt.status === "in-progress" || !isValidDate(attempt.answerKeyReleasedAt) || !isValidObjectId(attempt.answerKeyReleasedBy)) {
    throw new WeeklyAssessmentAttemptError("ANSWER_KEY_NOT_RELEASED", "Answer key is awaiting review.", 403);
  }
  const keys = new Map(attempt.answerKey.map(key => [key.questionId, key.correctOptionIndex]));
  const answers = new Map(attempt.answers.map(answer => [answer.questionId, answer.selectedOptionIndex]));
  return {
    attemptId: attempt.attemptId,
    releasedAt: (attempt.answerKeyReleasedAt as Date).toISOString(),
    questions: attempt.questions.map(question => {
      const correctOptionIndex = keys.get(question.questionId);
      if (!isInteger(correctOptionIndex, 0, 3)) {
        throw new WeeklyAssessmentAttemptError("INVALID_ANSWER_KEY", "Invalid stored answer key.", 500);
      }
      return {
        questionId: question.questionId,
        question: question.question,
        options: [...question.options],
        selectedOptionIndex: answers.get(question.questionId) ?? null,
        correctOptionIndex,
      };
    }),
  };
}
