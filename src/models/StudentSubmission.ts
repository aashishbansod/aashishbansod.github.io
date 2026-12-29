import "server-only";

import mongoose, {
  Schema,
  type Connection,
  type Model,
  type HydratedDocument,
  type InferSchemaType,
} from "mongoose";

import {
  randomUUID,
  createHash,
} from "node:crypto";

import {
  getStudentTaskModel,
  getStudentTaskPlan,
  getStudentTaskCurrentDay,
  normalizeStudentTaskDomain,
  assertStudentTaskActor,
  assertStudentTaskEnrollment,
  evaluateStudentTaskAccess,
  type StudentTaskActor,
  type StudentTaskEnrollment,
  type StudentTaskPlanCode,
  type IStudentTask,
} from "./StudentTask";

export const STUDENT_SUBMISSION_MODEL_NAME =
  "StudentSubmission";

export const STUDENT_SUBMISSION_COLLECTION =
  "student_submissions";

export const STUDENT_SUBMISSION_STATUSES = [
  "submitted",
  "under-review",
  "approved",
  "rejected",
  "revision-required",
] as const;

export const STUDENT_SUBMISSION_REVIEW_ACTIONS = [
  "start-review",
  "approve",
  "reject",
  "request-revision",
] as const;

export const STUDENT_SUBMISSION_AUDIT_ACTIONS = [
  "submitted",
  "resubmitted",
  "review-started",
  "approved",
  "rejected",
  "revision-requested",
] as const;

export const STUDENT_SUBMISSION_PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;

export const STUDENT_SUBMISSION_TYPES = [
  "text",
  "link",
  "file",
  "repository",
  "mixed",
  "frontend",
] as const;

export const STUDENT_SUBMISSION_REVIEWER_ROLES = [
  "Main Admin",
  "Student Operations Admin",
] as const;

export const STUDENT_SUBMISSION_MAX_ATTEMPTS = 10;

export const STUDENT_SUBMISSION_MAX_LINKS = 10;

export const STUDENT_SUBMISSION_MAX_TEXT_LENGTH =
  30000;

export const STUDENT_SUBMISSION_MAX_FEEDBACK_LENGTH =
  10000;

export const STUDENT_SUBMISSION_MAX_AUDIT_RECORDS =
  100;

export const STUDENT_SUBMISSION_TIME_ZONE =
  "Asia/Kolkata";

export type StudentSubmissionStatus =
  (typeof STUDENT_SUBMISSION_STATUSES)[number];

export type StudentSubmissionReviewAction =
  (typeof STUDENT_SUBMISSION_REVIEW_ACTIONS)[number];

export type StudentSubmissionAuditAction =
  (typeof STUDENT_SUBMISSION_AUDIT_ACTIONS)[number];

export type StudentSubmissionType =
  (typeof STUDENT_SUBMISSION_TYPES)[number];

export class StudentSubmissionModelError extends Error {
  readonly code: string;

  readonly statusCode: number;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
  ) {
    super(message);

    this.name =
      "StudentSubmissionModelError";

    this.code = code;

    this.statusCode = statusCode;
  }
}

function cleanString(
  value: unknown,
  maximumLength: number,
): string {
  if (typeof value !== "string") {
    return "";
  }

  const normalized = value
    .normalize("NFKC")
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
      "",
    )
    .trim();

  if (
    normalized.length >
    maximumLength
  ) {
    throw new StudentSubmissionModelError(
      "FIELD_LENGTH_EXCEEDED",
      "Submission field exceeds its permitted length.",
    );
  }

  return normalized;
}

function validInteger(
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

function validDate(
  value: unknown,
): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

function validHttpsUrl(
  value: unknown,
): boolean {
  if (
    typeof value !== "string" ||
    value.length > 2048
  ) {
    return false;
  }

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      url.hostname.length > 0 &&
      !url.port &&
      !/[\u0000-\u0020\u007f]/.test(value) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function validRepositoryUrl(
  value: unknown,
): boolean {
  if (!validHttpsUrl(value)) {
    return false;
  }

  try {
    const url = new URL(
      String(value),
    );

    const hostname =
      url.hostname.toLowerCase();

    const supportedHosts = [
      "github.com",
      "gitlab.com",
      "bitbucket.org",
    ];

    const segments =
      url.pathname
        .split("/")
        .filter(Boolean);

    return (
      supportedHosts.includes(
        hostname,
      ) &&
      segments.length >= 2 &&
      !url.port &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function createSubmissionId(): string {
  return `CN-SUB-${randomUUID().toUpperCase()}`;
}

export interface StudentFrontendCode {
  html: string;
  css: string;
  javascript: string;
}

export function normalizeStudentFrontendCode(value: unknown): StudentFrontendCode {
  assertAllowedFields(value, ["html", "css", "javascript"]);
  const result = { html: "", css: "", javascript: "" };
  for (const key of ["html", "css", "javascript"] as const) {
    const source = value[key];
    if (typeof source !== "string" || Buffer.byteLength(source, "utf8") > 65536 || source.includes("\u0000")) {
      throw new StudentSubmissionModelError("INVALID_FRONTEND_CODE", "Each source file must be valid text of at most 64 KiB.");
    }
    result[key] = source;
  }
  return result;
}

const frontendCodeSchema = new Schema({
  html: { type: String, default: "", maxlength: 65536 },
  css: { type: String, default: "", maxlength: 65536 },
  javascript: { type: String, default: "", maxlength: 65536 },
}, { _id: false, strict: "throw" });

function createContentHash(
  content: {
    text: string;
    links: string[];
    repositoryUrl: string;
    code?: StudentFrontendCode | null;
  },
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        text: content.text,
        links: [...content.links].sort(),
        repositoryUrl:
          content.repositoryUrl,
        ...(content.code ? { code: normalizeStudentFrontendCode({ html: content.code.html, css: content.code.css, javascript: content.code.javascript }) } : {}),
      }),
    )
    .digest("hex");
}

function assertAllowedFields(
  input: unknown,
  fields: readonly string[],
): asserts input is Record<
  string,
  unknown
> {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_INPUT",
      "Submission input must be an object.",
    );
  }

  const allowed = new Set(fields);

  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string" || !allowed.has(key) || !Object.prototype.hasOwnProperty.call(Object.getOwnPropertyDescriptor(input, key), "value")) {
      throw new StudentSubmissionModelError(
        "UNSUPPORTED_SUBMISSION_FIELD",
        "Unsupported submission field.",
      );
    }
  }
}

const submissionContentSchema =
  new Schema(
    {
      text: {
        type: String,
        default: "",
        maxlength:
          STUDENT_SUBMISSION_MAX_TEXT_LENGTH,
      },

      links: {
        type: [String],
        default: [],
        validate: {
          validator: (
            values: string[],
          ) =>
            values.length <=
              STUDENT_SUBMISSION_MAX_LINKS &&
            new Set(values).size ===
              values.length &&
            values.every(
              validHttpsUrl,
            ),
          message:
            "Invalid submission links.",
        },
      },

      repositoryUrl: {
        type: String,
        default: "",
        maxlength: 2048,
        validate: {
          validator: (
            value: string,
          ) =>
            value === "" ||
            validRepositoryUrl(value),
          message:
            "Invalid repository URL.",
        },
      },

      code: { type: frontendCodeSchema, default: null },

      contentHash: {
        type: String,
        required: true,
        match: /^[a-f0-9]{64}$/,
      },
    },
    {
      _id: false,
      strict: "throw",
    },
  );

const submissionRubricScoreSchema =
  new Schema(
    {
      criterion: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200,
      },

      maximumPoints: {
        type: Number,
        required: true,
        min: 1,
        max: 1000,
        validate:
          Number.isSafeInteger,
      },

      awardedPoints: {
        type: Number,
        required: true,
        min: 0,
        max: 1000,
        validate:
          Number.isSafeInteger,
      },

      feedback: {
        type: String,
        default: "",
        maxlength: 2000,
      },
    },
    {
      _id: false,
      strict: "throw",
    },
  );

const submissionReviewSchema =
  new Schema(
    {
      reviewedBy: {
        type: String,
        required: true,
        trim: true,
        maxlength: 128,
      },

      reviewedByRole: {
        type: String,
        required: true,
        enum:
          STUDENT_SUBMISSION_REVIEWER_ROLES,
      },

      reviewedAt: {
        type: Date,
        required: true,
      },

      score: {
        type: Number,
        required: true,
        min: 0,
        max: 1000,
        validate:
          Number.isSafeInteger,
      },

      feedback: {
        type: String,
        required: true,
        maxlength:
          STUDENT_SUBMISSION_MAX_FEEDBACK_LENGTH,
      },

      rubricScores: {
        type: [
          submissionRubricScoreSchema,
        ],
        default: [],
        validate: {
          validator: (
            values: unknown[],
          ) => values.length <= 20,
          message:
            "Rubric score limit exceeded.",
        },
      },

      decision: {
        type: String,
        enum: [
          "approved",
          "rejected",
          "revision-required",
        ],
        required: true,
      },
    },
    {
      _id: false,
      strict: "throw",
    },
  );

const submissionAttemptSchema =
  new Schema(
    {
      attemptNumber: {
        type: Number,
        required: true,
        min: 1,
        max:
          STUDENT_SUBMISSION_MAX_ATTEMPTS,
        validate:
          Number.isSafeInteger,
      },

      idempotencyKey: {
        type: String,
        required: true,
        minlength: 16,
        maxlength: 128,
      },

      content: {
        type: submissionContentSchema,
        required: true,
      },

      submittedAt: {
        type: Date,
        required: true,
      },

      lateSubmission: {
        type: Boolean,
        required: true,
        default: false,
      },

      review: {
        type: submissionReviewSchema,
        default: null,
      },
    },
    {
      _id: false,
      strict: "throw",
    },
  );

const submissionAuditSchema =
  new Schema(
    {
      action: {
        type: String,
        enum:
          STUDENT_SUBMISSION_AUDIT_ACTIONS,
        required: true,
      },

      actorId: {
        type: String,
        required: true,
        maxlength: 128,
      },

      actorRole: {
        type: String,
        enum: [
          "Student",
          ...STUDENT_SUBMISSION_REVIEWER_ROLES,
        ],
        required: true,
      },

      attemptNumber: {
        type: Number,
        required: true,
        min: 1,
        max:
          STUDENT_SUBMISSION_MAX_ATTEMPTS,
      },

      previousStatus: {
        type: String,
        enum: [
          "",
          ...STUDENT_SUBMISSION_STATUSES,
        ],
        default: "",
      },

      nextStatus: {
        type: String,
        enum:
          STUDENT_SUBMISSION_STATUSES,
        required: true,
      },

      reason: {
        type: String,
        default: "",
        maxlength: 1000,
      },

      occurredAt: {
        type: Date,
        required: true,
        default: Date.now,
      },
    },
    {
      _id: false,
      strict: "throw",
    },
  );

const taskRubricSnapshotSchema =
  new Schema(
    {
      criterion: {
        type: String,
        required: true,
        maxlength: 200,
      },

      description: {
        type: String,
        required: true,
        maxlength: 2000,
      },

      maximumPoints: {
        type: Number,
        required: true,
        min: 1,
        max: 1000,
        validate:
          Number.isSafeInteger,
      },
    },
    {
      _id: false,
      strict: "throw",
    },
  );

export const studentSubmissionSchema =
  new Schema(
    {
      submissionId: {
        type: String,
        required: true,
        unique: true,
        immutable: true,
        default:
          createSubmissionId,
        maxlength: 100,
      },

      studentId: {
        type: String,
        required: true,
        immutable: true,
        trim: true,
        maxlength: 128,
      },

      internId: {
        type: String,
        required: true,
        immutable: true,
        trim: true,
        maxlength: 128,
      },

      taskId: {
        type: String,
        required: true,
        immutable: true,
        maxlength: 100,
      },

      taskObjectId: {
        type: Schema.Types.ObjectId,
        required: true,
        immutable: true,
        ref: "StudentTask",
      },

      taskTitle: {
        type: String,
        required: true,
        immutable: true,
        maxlength: 250,
      },

      domain: {
        type: String,
        required: true,
        immutable: true,
        maxlength: 160,
      },

      domainKey: {
        type: String,
        required: true,
        immutable: true,
        maxlength: 160,
      },

      planCode: {
        type: String,
        enum:
          STUDENT_SUBMISSION_PLAN_CODES,
        required: true,
        immutable: true,
      },

      durationDays: {
        type: Number,
        enum: [30, 90, 180],
        required: true,
        immutable: true,
      },

      dayNumber: {
        type: Number,
        required: true,
        immutable: true,
        min: 1,
        max: 180,
        validate:
          Number.isSafeInteger,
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

      taskPublishedAt: {
        type: Date,
        required: true,
        immutable: true,
      },

      taskVersion: {
        type: Number,
        required: true,
        immutable: true,
        min: 0,
        validate:
          Number.isSafeInteger,
      },

      submissionType: {
        type: String,
        enum:
          STUDENT_SUBMISSION_TYPES,
        required: true,
        immutable: true,
      },

      maximumPoints: {
        type: Number,
        required: true,
        immutable: true,
        min: 1,
        max: 1000,
        validate:
          Number.isSafeInteger,
      },

      passingPoints: {
        type: Number,
        required: true,
        immutable: true,
        min: 1,
        max: 1000,
        validate:
          Number.isSafeInteger,
      },

      evaluationRubric: {
        type: [
          taskRubricSnapshotSchema,
        ],
        default: [],
        immutable: true,
      },

      requiredForCompletion: {
        type: Boolean,
        required: true,
        immutable: true,
      },

      reviewRequired: {
        type: Boolean,
        required: true,
        immutable: true,
      },

      allowResubmission: {
        type: Boolean,
        required: true,
        immutable: true,
      },

      maximumAttempts: {
        type: Number,
        required: true,
        immutable: true,
        min: 1,
        max:
          STUDENT_SUBMISSION_MAX_ATTEMPTS,
        validate:
          Number.isSafeInteger,
      },

      allowLateSubmission: {
        type: Boolean,
        required: true,
        immutable: true,
      },

      unlockAt: {
        type: Date,
        required: true,
        immutable: true,
      },

      dueAt: {
        type: Date,
        required: true,
        immutable: true,
      },

      status: {
        type: String,
        enum:
          STUDENT_SUBMISSION_STATUSES,
        default: "submitted",
        required: true,
      },

      attemptCount: {
        type: Number,
        required: true,
        default: 1,
        min: 1,
        max:
          STUDENT_SUBMISSION_MAX_ATTEMPTS,
        validate:
          Number.isSafeInteger,
      },

      attempts: {
        type: [
          submissionAttemptSchema,
        ],
        required: true,
        default: [],
        select: false,
        validate: {
          validator: (
            values: unknown[],
          ) =>
            values.length >= 1 &&
            values.length <=
              STUDENT_SUBMISSION_MAX_ATTEMPTS,
          message:
            "Invalid submission attempt history.",
        },
      },

      firstSubmittedAt: {
        type: Date,
        required: true,
        immutable: true,
      },

      lastSubmittedAt: {
        type: Date,
        required: true,
      },

      reviewStartedAt: {
        type: Date,
        default: null,
      },

      reviewStartedBy: {
        type: String,
        default: "",
        maxlength: 128,
      },

      reviewedAt: {
        type: Date,
        default: null,
      },

      reviewedBy: {
        type: String,
        default: "",
        maxlength: 128,
      },

      reviewedByRole: {
        type: String,
        enum: [
          "",
          ...STUDENT_SUBMISSION_REVIEWER_ROLES,
        ],
        default: "",
      },

      feedback: {
        type: String,
        default: "",
        maxlength:
          STUDENT_SUBMISSION_MAX_FEEDBACK_LENGTH,
      },

      awardedPoints: {
        type: Number,
        default: null,
        min: 0,
        max: 1000,
        validate: {
          validator: (
            value: number | null,
          ) =>
            value === null ||
            Number.isSafeInteger(value),
        },
      },

      approvedAt: {
        type: Date,
        default: null,
      },

      approvedBy: {
        type: String,
        default: "",
        maxlength: 128,
      },

      completionEligible: {
        type: Boolean,
        required: true,
        default: false,
      },

      lateSubmission: {
        type: Boolean,
        required: true,
        default: false,
      },

      auditHistory: {
        type: [
          submissionAuditSchema,
        ],
        default: [],
        select: false,
        validate: {
          validator: (
            values: unknown[],
          ) =>
            values.length <=
            STUDENT_SUBMISSION_MAX_AUDIT_RECORDS,
        },
      },

      schemaVersion: {
        type: Number,
        required: true,
        immutable: true,
        min: 1,
        validate:
          Number.isSafeInteger,
      },
    },
    {
      collection:
        STUDENT_SUBMISSION_COLLECTION,

      timestamps: true,

      strict: "throw",

      strictQuery: "throw",

      optimisticConcurrency: true,

      versionKey: "__v",

      autoIndex:
        process.env.NODE_ENV !==
        "production",

      minimize: false,
    },
  );

studentSubmissionSchema.index(
  {
    studentId: 1,
    taskId: 1,
    internshipStartedAt: 1,
  },
  {
    unique: true,
    name:
      "unique_student_task_enrollment",
  },
);

studentSubmissionSchema.index(
  {
    studentId: 1,
    internshipStartedAt: 1,
    planCode: 1,
    status: 1,
    dayNumber: 1,
  },
  {
    name:
      "student_submission_progress",
  },
);

studentSubmissionSchema.index(
  {
    domainKey: 1,
    planCode: 1,
    status: 1,
    lastSubmittedAt: -1,
    _id: -1,
  },
  {
    name:
      "admin_submission_review_queue",
  },
);

studentSubmissionSchema.index(
  {
    taskId: 1,
    status: 1,
    lastSubmittedAt: -1,
  },
  {
    name:
      "task_submission_directory",
  },
);

studentSubmissionSchema.index(
  {
    internId: 1,
    lastSubmittedAt: -1,
  },
  {
    name:
      "intern_submission_history",
  },
);

studentSubmissionSchema.index(
  {
    reviewedBy: 1,
    reviewedAt: -1,
  },
  {
    name:
      "administrator_review_history",
  },
);

studentSubmissionSchema.pre(
  "validate",
  function () {
    if (!/^[a-fA-F0-9]{24}$/.test(this.studentId) || !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(this.internId)) this.invalidate("internId", "Invalid enrollment identity.");
    const plan =
      getStudentTaskPlan(
        this.planCode,
      );

    if (
      !plan ||
      plan.durationDays !==
        this.durationDays
    ) {
      this.invalidate(
        "planCode",
        "Submission plan configuration is invalid.",
      );
    }

    if (
      !validInteger(
        this.dayNumber,
        1,
        this.durationDays,
      )
    ) {
      this.invalidate(
        "dayNumber",
        "Submission day exceeds internship duration.",
      );
    }

    if (
      this.domainKey !==
      normalizeStudentTaskDomain(
        this.domain,
      )
    ) {
      this.invalidate(
        "domainKey",
        "Submission domain is invalid.",
      );
    }

    if (
      this.passingPoints >
      this.maximumPoints
    ) {
      this.invalidate(
        "passingPoints",
        "Passing points exceed maximum points.",
      );
    }

    if (
      !validDate(
        this.internshipStartedAt,
      ) ||
      !validDate(
        this.internshipEndsAt,
      ) ||
      this.internshipEndsAt.getTime() -
        this.internshipStartedAt.getTime() !==
        this.durationDays *
          86_400_000
    ) {
      this.invalidate(
        "internshipEndsAt",
        "Internship period is invalid.",
      );
    }

    if (
      !validDate(this.internshipStartedAt) ||
      !validDate(this.internshipEndsAt) ||
      !validDate(this.unlockAt) ||
      !validDate(this.dueAt) ||
      !validDate(this.taskPublishedAt) ||
      this.unlockAt.getTime() < this.internshipStartedAt.getTime() + (this.dayNumber - 1) * 86_400_000 ||
      this.unlockAt.getTime() < this.taskPublishedAt.getTime() ||
      this.dueAt.getTime() <= this.unlockAt.getTime() ||
      this.unlockAt.getTime() >=
        this.internshipEndsAt.getTime() ||
      this.dueAt.getTime() >
        this.internshipEndsAt.getTime()
    ) {
      this.invalidate(
        "dueAt",
        "Submission schedule is invalid.",
      );
    }

    if (
      !this.isNew &&
      (
        !this.isSelected("attempts") ||
        !this.isSelected(
          "auditHistory",
        )
      )
    ) {
      this.invalidate(
        "attempts",
        "Complete submission history must be loaded.",
      );

      return;
    }

    if (
      this.attemptCount !==
        this.attempts.length ||
      this.attemptCount >
        this.maximumAttempts
    ) {
      this.invalidate(
        "attemptCount",
        "Submission attempt count is invalid.",
      );
    }

    if (
      !this.allowResubmission &&
      this.attemptCount > 1
    ) {
      this.invalidate(
        "attemptCount",
        "Resubmission is disabled.",
      );
    }

    if (!validDate(this.firstSubmittedAt) || !validDate(this.lastSubmittedAt) || !validDate(this.unlockAt) || !validDate(this.dueAt) || !validDate(this.internshipEndsAt)) {
      this.invalidate("lastSubmittedAt", "Submission dates are invalid.");
      return;
    }
    const rubric = this.evaluationRubric;
    if (rubric.length > 20 || new Set(rubric.map(item => item.criterion)).size !== rubric.length ||
        (rubric.length > 0 && rubric.reduce((sum, item) => sum + item.maximumPoints, 0) !== this.maximumPoints)) {
      this.invalidate("evaluationRubric", "Invalid task rubric snapshot.");
    }
    const keys = new Set<string>();

    let previousTime = 0;

    for (
      let index = 0;
      index < this.attempts.length;
      index++
    ) {
      const attempt =
        this.attempts[index];

      if (
        attempt.attemptNumber !==
        index + 1
      ) {
        this.invalidate(
          "attempts",
          "Attempt sequence is invalid.",
        );
      }

      if (
        keys.has(
          attempt.idempotencyKey,
        )
      ) {
        this.invalidate(
          "attempts",
          "Duplicate submission request.",
        );
      }

      keys.add(
        attempt.idempotencyKey,
      );

      if (
        !validDate(
          attempt.submittedAt,
        ) ||
        attempt.submittedAt.getTime() <
          previousTime ||
        attempt.submittedAt.getTime() <
          this.unlockAt.getTime() ||
        attempt.submittedAt.getTime() >=
          this.internshipEndsAt.getTime() ||
        attempt.submittedAt.getTime() >
          Date.now()
      ) {
        this.invalidate(
          "attempts",
          "Submission timestamp is invalid.",
        );
      }

      if (!validDate(attempt.submittedAt)) return;
      previousTime =
        attempt.submittedAt.getTime();

      const expectedLate =
        previousTime >=
        this.dueAt.getTime();

      if (
        attempt.lateSubmission !==
          expectedLate ||
        (
          expectedLate &&
          !this.allowLateSubmission
        )
      ) {
        this.invalidate(
          "attempts",
          "Late submission policy violation.",
        );
      }

      if (
        attempt.content.contentHash !==
        createContentHash({
          text:
            attempt.content.text,
          links:
            attempt.content.links,
          repositoryUrl:
            attempt.content
              .repositoryUrl,
          code: attempt.content.code,
        })
      ) {
        this.invalidate(
          "attempts",
          "Submission content integrity check failed.",
        );
      }

      const { text, links, repositoryUrl } = attempt.content;
      const code = attempt.content.code;
      let frontendValid = false;
      if (code) {
        try {
          const normalized = normalizeStudentFrontendCode({ html: code.html, css: code.css, javascript: code.javascript });
          frontendValid = Boolean(normalized.html.trim()) && !text && !links.length && !repositoryUrl;
        } catch {}
      }
      const contentValid = this.submissionType === "frontend" ? frontendValid : !code && (this.submissionType === "text" ? text.length >= 10 && !links.length && !repositoryUrl
        : this.submissionType === "link" ? links.length > 0 && !text && !repositoryUrl
        : this.submissionType === "repository" ? Boolean(repositoryUrl) && !text && !links.length
        : this.submissionType === "mixed" && Boolean(text || links.length || repositoryUrl));
      if (!contentValid || !/^[A-Za-z0-9_-]{16,128}$/.test(attempt.idempotencyKey)) {
        this.invalidate("attempts", "Invalid submission content or request identifier.");
      }
      if (index > 0) {
        const prior = this.attempts[index - 1];
        if (!prior.review || !validDate(prior.review.reviewedAt) || prior.review.reviewedAt.getTime() > previousTime || prior.content.contentHash === attempt.content.contentHash) {
          this.invalidate("attempts", "Invalid resubmission history.");
        }
      }
      if (attempt.review) {
        const review =
          attempt.review;

        if (
          review.score >
            this.maximumPoints ||
          review.score < 0 ||
          !validDate(
            review.reviewedAt,
          ) ||
          review.reviewedAt.getTime() <
            previousTime ||
          review.reviewedAt.getTime() >
            Date.now()
        ) {
          this.invalidate(
            "attempts",
            "Review evidence is invalid.",
          );
        }

        if (review.feedback.trim().length < 5 || review.rubricScores.length !== rubric.length ||
            review.rubricScores.some((item, position) => item.criterion !== rubric[position]?.criterion || item.maximumPoints !== rubric[position]?.maximumPoints || !validInteger(item.awardedPoints, 0, item.maximumPoints)) ||
            (rubric.length > 0 && review.rubricScores.reduce((sum, item) => sum + item.awardedPoints, 0) !== review.score)) {
          this.invalidate("attempts", "Invalid review rubric evidence.");
        }
        if (
          review.decision ===
            "approved" &&
          review.score <
            this.passingPoints
        ) {
          this.invalidate(
            "attempts",
            "Approved submissions must meet passing points.",
          );
        }

        if (
          index <
            this.attempts.length - 1 &&
          ![
            "rejected",
            "revision-required",
          ].includes(
            review.decision,
          )
        ) {
          this.invalidate(
            "attempts",
            "Previous attempt does not permit resubmission.",
          );
        }
      } else if (
        index <
        this.attempts.length - 1
      ) {
        this.invalidate(
          "attempts",
          "Previous attempt must be reviewed.",
        );
      }
    }

    const first =
      this.attempts[0];

    const latest =
      this.attempts[
        this.attempts.length - 1
      ];

    if (
      !first ||
      !latest
    ) {
      this.invalidate(
        "attempts",
        "Submission attempt is required.",
      );

      return;
    }

    if (
      first.submittedAt.getTime() !==
        this.firstSubmittedAt.getTime() ||
      latest.submittedAt.getTime() !==
        this.lastSubmittedAt.getTime()
    ) {
      this.invalidate(
        "lastSubmittedAt",
        "Submission timestamps are inconsistent.",
      );
    }

    if (
      this.lateSubmission !==
      latest.lateSubmission
    ) {
      this.invalidate(
        "lateSubmission",
        "Latest submission timing is inconsistent.",
      );
    }

    if (
      this.status === "approved" ||
      this.status === "rejected" ||
      this.status ===
        "revision-required"
    ) {
      if (
        !latest.review ||
        latest.review.decision !==
          this.status ||
        latest.review.score !==
          this.awardedPoints ||
        latest.review.feedback !== this.feedback ||
        latest.review.reviewedBy !==
          this.reviewedBy ||
        latest.review.reviewedByRole !==
          this.reviewedByRole ||
        !validDate(
          this.reviewedAt,
        ) ||
        latest.review.reviewedAt.getTime() !==
          this.reviewedAt.getTime()
      ) {
        this.invalidate(
          "reviewedAt",
          "Review summary is inconsistent.",
        );
      }
    } else if (
      latest.review ||
      this.reviewedBy || this.reviewedByRole || this.feedback ||
      this.reviewedAt ||
      this.awardedPoints !== null
    ) {
      this.invalidate(
        "status",
        "Pending submissions cannot contain a final review.",
      );
    }

    if (
      this.status ===
        "under-review" &&
      (
        !this.reviewStartedBy ||
        !validDate(
          this.reviewStartedAt,
        )
      )
    ) {
      this.invalidate(
        "reviewStartedAt",
        "Review start evidence is required.",
      );
    }

    if (
      this.status === "approved"
    ) {
      if (
        !this.approvedBy ||
        !validDate(
          this.approvedAt,
        ) ||
        this.approvedBy !==
          this.reviewedBy ||
        !validDate(this.reviewedAt) ||
        this.approvedAt.getTime() !== this.reviewedAt.getTime() ||
        !validInteger(
          this.awardedPoints,
          this.passingPoints,
          this.maximumPoints,
        )
      ) {
        this.invalidate(
          "approvedAt",
          "Approval evidence is incomplete.",
        );
      }
    } else if (
      this.approvedAt ||
      this.approvedBy
    ) {
      this.invalidate(
        "approvedAt",
        "Only approved submissions may contain approval evidence.",
      );
    }

    if (this.reviewStartedAt && (!validDate(this.reviewStartedAt) || this.reviewStartedAt.getTime() < this.lastSubmittedAt.getTime() || this.reviewStartedAt.getTime() > Date.now() || (this.reviewedAt && this.reviewStartedAt.getTime() > this.reviewedAt.getTime()))) {
      this.invalidate("reviewStartedAt", "Review chronology is invalid.");
    }
    this.completionEligible =
      this.status === "approved" &&
      this.requiredForCompletion ===
        true &&
      validInteger(
        this.awardedPoints,
        this.passingPoints,
        this.maximumPoints,
      );
  },
);

const authorizedSubmissionSaves = new WeakSet<object>();

studentSubmissionSchema.pre(
  "save",
  function () {
    if (!authorizedSubmissionSaves.has(this)) {
      rejectDirectMutation();
    }
    if (
      this.isNew &&
      this.status !== "submitted"
    ) {
      throw new StudentSubmissionModelError(
        "INVALID_INITIAL_STATUS",
        "New submissions must start as submitted.",
        409,
      );
    }
  },
);

function rejectDirectMutation(): never {
  throw new StudentSubmissionModelError(
    "DIRECT_SUBMISSION_MUTATION_FORBIDDEN",
    "Use authorized submission document operations.",
    405,
  );
}

studentSubmissionSchema.pre(
  "updateOne",
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "updateMany",
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "findOneAndUpdate",
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "replaceOne",
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "findOneAndReplace",
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "deleteOne",
  {
    document: true,
    query: true,
  },
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "deleteMany",
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "findOneAndDelete",
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "insertMany",
  rejectDirectMutation,
);

studentSubmissionSchema.pre(
  "bulkWrite",
  rejectDirectMutation,
);

export type IStudentSubmission =
  InferSchemaType<
    typeof studentSubmissionSchema
  >;

export type StudentSubmissionDocument =
  HydratedDocument<
    IStudentSubmission
  >;

export type StudentSubmissionModel =
  Model<IStudentSubmission>;

export interface CreateStudentSubmissionInput {
  taskId: string;

  idempotencyKey: string;

  text?: string;

  links?: string[];

  repositoryUrl?: string;
  code?: StudentFrontendCode;
}

export interface ReviewStudentSubmissionInput {
  submissionId: string;

  expectedVersion: number;

  action:
    StudentSubmissionReviewAction;

  feedback?: string;

  score?: number;

  rubricScores?: Array<{
    criterion: string;
    awardedPoints: number;
    feedback?: string;
  }>;
}

export interface StudentSubmissionListOptions {
  page?: number;

  limit?: number;

  taskId?: string;

  status?: StudentSubmissionStatus;
}

export interface StudentAdminSubmissionListOptions
  extends StudentSubmissionListOptions {
  domain?: string;

  planCode?: StudentTaskPlanCode;

  internId?: string;
}

export const STUDENT_SUBMISSION_MUTATION_SELECT =
  "+attempts +auditHistory";

export function getStudentSubmissionModel(
  connection: Connection =
    mongoose.connection,
): StudentSubmissionModel {
  const existing =
    connection.models[
      STUDENT_SUBMISSION_MODEL_NAME
    ] as
      | StudentSubmissionModel
      | undefined;

  return (
    existing ??
    connection.model<IStudentSubmission>(
      STUDENT_SUBMISSION_MODEL_NAME,
      studentSubmissionSchema,
      STUDENT_SUBMISSION_COLLECTION,
    )
  );
}

function assertSubmissionDatabase(connection: Connection): void {
  if (!connection || connection.readyState !== 1) {
    throw new StudentSubmissionModelError("SUBMISSION_DATABASE_UNAVAILABLE", "Submission database is unavailable.", 503);
  }
}

const submissionIndexPromises =
  new WeakMap<
    Connection,
    Promise<void>
  >();

export async function ensureStudentSubmissionIndexes(
  connection: Connection,
): Promise<void> {
  if (
    connection.readyState !== 1
  ) {
    throw new StudentSubmissionModelError(
      "SUBMISSION_DATABASE_UNAVAILABLE",
      "Submission database is unavailable.",
      503,
    );
  }

  const existing =
    submissionIndexPromises.get(
      connection,
    );

  if (existing) {
    return existing;
  }

  const model =
    getStudentSubmissionModel(
      connection,
    );

  const promise = model
    .createIndexes()
    .then(() => undefined)
    .catch(() => {
      submissionIndexPromises.delete(
        connection,
      );

      throw new StudentSubmissionModelError(
        "SUBMISSION_INDEX_INITIALIZATION_FAILED",
        "Submission indexes require verification.",
        503,
      );
    });

  submissionIndexPromises.set(
    connection,
    promise,
  );

  return promise;
}

function normalizeIdempotencyKey(
  value: unknown,
): string {
  const key = cleanString(
    value,
    128,
  );

  if (
    !/^[A-Za-z0-9_-]{16,128}$/.test(
      key,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_IDEMPOTENCY_KEY",
      "A valid submission request identifier is required.",
    );
  }

  return key;
}

function normalizeSubmissionContent(
  input: CreateStudentSubmissionInput,
  task: IStudentTask,
) {
  if (
    input.text !== undefined &&
    typeof input.text !== "string"
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_TEXT",
      "Submission text must be a string.",
    );
  }

  if (
    input.repositoryUrl !==
      undefined &&
    typeof input.repositoryUrl !==
      "string"
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_REPOSITORY_URL",
      "Repository URL must be a string.",
    );
  }

  const text = cleanString(
    input.text ?? "",
    STUDENT_SUBMISSION_MAX_TEXT_LENGTH,
  );

  if (
    input.links !== undefined &&
    !Array.isArray(input.links)
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_LINKS",
      "Submission links must be an array.",
    );
  }

  const rawLinks =
    input.links ?? [];

  if (
    rawLinks.length >
      STUDENT_SUBMISSION_MAX_LINKS ||
    rawLinks.some(
      (value) =>
        typeof value !== "string",
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_LINKS",
      "Submission links are invalid.",
    );
  }

  const links = [
    ...new Set(
      rawLinks.map(
        (value) =>
          cleanString(value, 2048),
      ),
    ),
  ];

  if (
    links.some(
      (value) =>
        !validHttpsUrl(value),
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_URL",
      "Submission links must use HTTPS.",
    );
  }

  const repositoryUrl =
    cleanString(
      input.repositoryUrl ?? "",
      2048,
    );

  if (
    repositoryUrl &&
    !validRepositoryUrl(
      repositoryUrl,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_REPOSITORY_URL",
      "A supported HTTPS repository URL is required.",
    );
  }

  if (
    !task.submissionRequired ||
    task.submissionType === "none"
  ) {
    throw new StudentSubmissionModelError(
      "SUBMISSION_NOT_REQUIRED",
      "This task does not accept submissions.",
      409,
    );
  }

  if (
    task.submissionType === "file"
  ) {
    throw new StudentSubmissionModelError(
      "PRIVATE_STORAGE_REQUIRED",
      "Secure file submission is not configured.",
      503,
    );
  }

  if (
    task.submissionType === "text" &&
    (
      text.length < 10 ||
      links.length > 0 ||
      repositoryUrl
    )
  ) {
    throw new StudentSubmissionModelError(
      "TEXT_SUBMISSION_REQUIRED",
      "This task requires a text submission.",
    );
  }

  if (
    task.submissionType === "link" &&
    (
      links.length === 0 ||
      text ||
      repositoryUrl
    )
  ) {
    throw new StudentSubmissionModelError(
      "LINK_SUBMISSION_REQUIRED",
      "This task requires HTTPS links.",
    );
  }

  if (
    task.submissionType ===
      "repository" &&
    (
      !repositoryUrl ||
      text ||
      links.length > 0
    )
  ) {
    throw new StudentSubmissionModelError(
      "REPOSITORY_SUBMISSION_REQUIRED",
      "This task requires a repository URL.",
    );
  }

  if (
    task.submissionType === "mixed" &&
    !text &&
    links.length === 0 &&
    !repositoryUrl
  ) {
    throw new StudentSubmissionModelError(
      "EMPTY_SUBMISSION",
      "Submission content is required.",
    );
  }

  const code = task.submissionType === "frontend" ? normalizeStudentFrontendCode(input.code) : null;
  if (code && (!code.html.trim() || text || links.length || repositoryUrl)) {
    throw new StudentSubmissionModelError("INVALID_FRONTEND_SUBMISSION", "HTML source is required; submit source files only.");
  }
  if (!code && input.code !== undefined) {
    throw new StudentSubmissionModelError("UNEXPECTED_FRONTEND_CODE", "This task does not accept frontend source files.");
  }
  const content = { text, links, repositoryUrl, code };

  return {
    ...content,

    contentHash:
      createContentHash(content),
  };
}

function appendSubmissionAudit(
  submission: StudentSubmissionDocument,
  input: {
    action:
      StudentSubmissionAuditAction;

    actorId: string;

    actorRole:
      | "Student"
      | "Main Admin"
      | "Student Operations Admin";

    previousStatus: string;

    reason?: string;
  },
): void {
  submission.auditHistory.push({
    action: input.action,

    actorId: input.actorId,

    actorRole: input.actorRole,

    attemptNumber:
      submission.attemptCount,

    previousStatus:
      input.previousStatus,

    nextStatus:
      submission.status,

    reason: cleanString(
      input.reason ?? "",
      1000,
    ),

    occurredAt: new Date(),
  });

  if (
    submission.auditHistory.length >
    STUDENT_SUBMISSION_MAX_AUDIT_RECORDS
  ) {
    submission.auditHistory.splice(
      0,
      submission.auditHistory.length -
        STUDENT_SUBMISSION_MAX_AUDIT_RECORDS,
    );
  }
}

function assertSubmissionOwnership(
  submission: IStudentSubmission,
  enrollment: StudentTaskEnrollment,
): void {
  if (
    submission.studentId !==
      enrollment.studentId ||
    submission.internId !==
      enrollment.internId ||
    submission.domainKey !==
      normalizeStudentTaskDomain(
        enrollment.domain,
      ) ||
    submission.planCode !==
      enrollment.planCode ||
    submission.durationDays !==
      enrollment.durationDays ||
    submission.internshipStartedAt.getTime() !==
      enrollment.internshipStartedAt.getTime() ||
    submission.internshipEndsAt.getTime() !==
      enrollment.internshipEndsAt.getTime()
  ) {
    throw new StudentSubmissionModelError(
      "SUBMISSION_NOT_FOUND",
      "Submission was not found.",
      404,
    );
  }
}

function assertSubmissionVersion(
  submission: StudentSubmissionDocument,
  expectedVersion: number,
): void {
  if (
    !validInteger(
      expectedVersion,
      0,
      Number.MAX_SAFE_INTEGER,
    ) ||
    Number(
      submission.get("__v"),
    ) !== expectedVersion
  ) {
    throw new StudentSubmissionModelError(
      "SUBMISSION_VERSION_CONFLICT",
      "Submission has changed. Refresh before continuing.",
      409,
    );
  }
}

async function saveSubmission(
  submission: StudentSubmissionDocument,
): Promise<StudentSubmissionDocument> {
  try {
    authorizedSubmissionSaves.add(submission);
    try {
      return await submission.save({ validateBeforeSave: true });
    } finally {
      authorizedSubmissionSaves.delete(submission);
    }
  } catch (error) {
    if (
      error instanceof
      mongoose.Error.VersionError
    ) {
      throw new StudentSubmissionModelError(
        "SUBMISSION_VERSION_CONFLICT",
        "Submission was modified concurrently.",
        409,
      );
    }

    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === 11000
    ) {
      throw new StudentSubmissionModelError(
        "DUPLICATE_SUBMISSION",
        "A submission already exists. Refresh before retrying.",
        409,
      );
    }

    throw error;
  }
}

async function loadSubmissionForMutation(
  connection: Connection,
  submissionId: string,
): Promise<StudentSubmissionDocument> {
  const identifier = cleanString(
    submissionId,
    100,
  );

  if (!identifier) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_ID",
      "A submission identifier is required.",
    );
  }

  const model =
    getStudentSubmissionModel(
      connection,
    );

  const submission = await model
    .findOne({
      submissionId: identifier,
    })
    .select(
      STUDENT_SUBMISSION_MUTATION_SELECT,
    )
    .maxTimeMS(8000)
    .exec();

  if (!submission) {
    throw new StudentSubmissionModelError(
      "SUBMISSION_NOT_FOUND",
      "Submission was not found.",
      404,
    );
  }

  return submission;
}

export async function submitStudentTask(
  connection: Connection,
  enrollment: StudentTaskEnrollment,
  input: CreateStudentSubmissionInput,
): Promise<StudentSubmissionDocument> {
  assertSubmissionDatabase(connection);
  const now = new Date();

  assertStudentTaskEnrollment(
    enrollment,
    now,
  );

  assertAllowedFields(input, [
    "taskId",
    "idempotencyKey",
    "text",
    "links",
    "repositoryUrl",
    "code",
  ]);

  const taskId = cleanString(
    input.taskId,
    100,
  );

  if (!taskId) {
    throw new StudentSubmissionModelError(
      "TASK_ID_REQUIRED",
      "A task identifier is required.",
    );
  }

  const idempotencyKey =
    normalizeIdempotencyKey(
      input.idempotencyKey,
    );

  const taskModel =
    getStudentTaskModel(
      connection,
    );

  const task = await taskModel
    .findOne({
      taskId,

      domainKey:
        normalizeStudentTaskDomain(
          enrollment.domain,
        ),

      $or: [{ workspaceMode: "frontend" }, { workspaceMode: { $ne: "frontend" }, planCode: enrollment.planCode, durationDays: enrollment.durationDays }],

      status: "published",
    })
    .maxTimeMS(8000)
    .exec();

  if (!task) {
    throw new StudentSubmissionModelError(
      "TASK_NOT_FOUND",
      "Task is unavailable.",
      404,
    );
  }

  const access =
    evaluateStudentTaskAccess(
      task,
      enrollment,
      now,
    );

  if (
    !access.allowed ||
    !access.unlockAt ||
    !access.dueAt
  ) {
    throw new StudentSubmissionModelError(
      access.reason ??
        "TASK_ACCESS_RESTRICTED",
      "This task is not available for your enrollment.",
      403,
    );
  }

  const content =
    normalizeSubmissionContent(
      input,
      task,
    );

  await ensureStudentSubmissionIndexes(
    connection,
  );

  const model =
    getStudentSubmissionModel(
      connection,
    );

  const ownershipFilter = {
    studentId:
      enrollment.studentId,
    internId: enrollment.internId,

    taskId: task.taskId,

    internshipStartedAt:
      enrollment.internshipStartedAt,
  };

  const existing = await model
    .findOne(ownershipFilter)
    .select(
      STUDENT_SUBMISSION_MUTATION_SELECT,
    )
    .maxTimeMS(8000)
    .exec();

  if (existing) {
    assertSubmissionOwnership(
      existing,
      enrollment,
    );

    const previousRequest =
      existing.attempts.find(
        (attempt) =>
          attempt.idempotencyKey ===
          idempotencyKey,
      );

    if (previousRequest) {
      if (
        previousRequest.content
          .contentHash !==
        content.contentHash
      ) {
        throw new StudentSubmissionModelError(
          "IDEMPOTENCY_CONFLICT",
          "Request identifier was already used with different content.",
          409,
        );
      }

      return existing;
    }
  }

  const freshTask = await taskModel.findOne({ _id: task._id, status: "published", __v: task.get("__v") }).maxTimeMS(8000).exec();
  if (!freshTask) {
    throw new StudentSubmissionModelError("TASK_VERSION_CHANGED", "Task policy changed. Refresh before submitting.", 409);
  }
  const submissionTime = new Date();
  assertStudentTaskEnrollment(enrollment, submissionTime);
  const currentAccess =
    evaluateStudentTaskAccess(
      freshTask,
      enrollment,
      submissionTime,
    );

  if (
    !currentAccess.canSubmit ||
    !currentAccess.unlockAt ||
    !currentAccess.dueAt
  ) {
    throw new StudentSubmissionModelError(
      "TASK_SUBMISSION_RESTRICTED",
      "This task is not accepting submissions.",
      403,
    );
  }

  const taskVersion = Number(
    freshTask.get("__v"),
  );

  if (
    !validInteger(
      taskVersion,
      0,
      Number.MAX_SAFE_INTEGER,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_TASK_VERSION",
      "Task version requires verification.",
      409,
    );
  }

  if (existing) {
    if (
      existing.taskVersion !==
      taskVersion || String(existing.taskObjectId) !== String(task._id) ||
      existing.unlockAt.getTime() !== new Date(currentAccess.unlockAt).getTime() ||
      existing.dueAt.getTime() !== new Date(currentAccess.dueAt).getTime()
    ) {
      throw new StudentSubmissionModelError(
        "TASK_VERSION_CHANGED",
        "Task policy has changed and requires review.",
        409,
      );
    }

    if (
      ![
        "rejected",
        "revision-required",
      ].includes(existing.status)
    ) {
      throw new StudentSubmissionModelError(
        "RESUBMISSION_NOT_ALLOWED",
        "Current submission must be reviewed before resubmission.",
        409,
      );
    }

    if (
      !existing.allowResubmission ||
      !task.allowResubmission ||
      existing.attemptCount >=
        existing.maximumAttempts ||
      existing.attemptCount >=
        task.maximumAttempts
    ) {
      throw new StudentSubmissionModelError(
        "SUBMISSION_ATTEMPTS_EXHAUSTED",
        "No submission attempts remain.",
        409,
      );
    }

    const latest =
      existing.attempts[
        existing.attempts.length - 1
      ];

    if (
      latest?.content.contentHash ===
      content.contentHash
    ) {
      throw new StudentSubmissionModelError(
        "UNCHANGED_SUBMISSION",
        "Update your submission before resubmitting.",
        409,
      );
    }

    const previousStatus =
      existing.status;

    existing.attemptCount += 1;

    existing.attempts.push({
      attemptNumber:
        existing.attemptCount,

      idempotencyKey,

      content,

      submittedAt:
        submissionTime,

      lateSubmission:
        currentAccess.overdue,

      review: null,
    });

    existing.status =
      "submitted";

    existing.lastSubmittedAt =
      submissionTime;

    existing.lateSubmission =
      currentAccess.overdue;

    existing.reviewStartedAt =
      null;

    existing.reviewStartedBy =
      "";

    existing.reviewedAt =
      null;

    existing.reviewedBy =
      "";

    existing.reviewedByRole =
      "";

    existing.feedback =
      "";

    existing.awardedPoints =
      null;

    existing.approvedAt =
      null;

    existing.approvedBy =
      "";

    existing.completionEligible =
      false;

    appendSubmissionAudit(
      existing,
      {
        action: "resubmitted",

        actorId:
          enrollment.studentId,

        actorRole: "Student",

        previousStatus,
      },
    );

    try {
      return await saveSubmission(existing);
    } catch (error) {
      if (error instanceof StudentSubmissionModelError && error.code === "SUBMISSION_VERSION_CONFLICT") {
        const concurrent = await model.findOne(ownershipFilter).select(STUDENT_SUBMISSION_MUTATION_SELECT).maxTimeMS(8000).exec();
        if (concurrent) {
          assertSubmissionOwnership(concurrent, enrollment);
          const match = concurrent.attempts.find(attempt => attempt.idempotencyKey === idempotencyKey);
          if (match?.content.contentHash === content.contentHash) return concurrent;
          if (match) throw new StudentSubmissionModelError("IDEMPOTENCY_CONFLICT", "Request identifier was already used with different content.", 409);
        }
      }
      throw error;
    }
  }

  const submission = new model({
    schemaVersion: 1,
    submissionId:
      createSubmissionId(),

    studentId:
      enrollment.studentId,

    internId:
      enrollment.internId,

    taskId:
      task.taskId,

    taskObjectId:
      task._id,

    taskTitle:
      task.title,

    domain:
      task.domain,

    domainKey:
      task.domainKey,

    planCode: enrollment.planCode,

    durationDays: enrollment.durationDays,

    dayNumber:
      task.dayNumber,

    internshipStartedAt:
      enrollment.internshipStartedAt,

    internshipEndsAt:
      enrollment.internshipEndsAt,

    taskPublishedAt:
      task.publishedAt,

    taskVersion,

    submissionType:
      task.submissionType,

    maximumPoints:
      task.maximumPoints,

    passingPoints:
      task.passingPoints,

    evaluationRubric:
      task.evaluationRubric.map(
        (criterion) => ({
          criterion:
            criterion.criterion,

          description:
            criterion.description,

          maximumPoints:
            criterion.maximumPoints,
        }),
      ),

    requiredForCompletion:
      task.requiredForCompletion,

    reviewRequired:
      task.reviewRequired,

    allowResubmission:
      task.allowResubmission,

    maximumAttempts:
      task.maximumAttempts,

    allowLateSubmission:
      task.allowLateSubmission,

    unlockAt:
      new Date(
        currentAccess.unlockAt,
      ),

    dueAt:
      new Date(
        currentAccess.dueAt,
      ),

    status:
      "submitted",

    attemptCount:
      1,

    attempts: [
      {
        attemptNumber: 1,

        idempotencyKey,

        content,

        submittedAt:
          submissionTime,

        lateSubmission:
          currentAccess.overdue,

        review: null,
      },
    ],

    firstSubmittedAt:
      submissionTime,

    lastSubmittedAt:
      submissionTime,

    lateSubmission:
      currentAccess.overdue,

    completionEligible:
      false,

    auditHistory: [],
  });

  appendSubmissionAudit(
    submission,
    {
      action: "submitted",

      actorId:
        enrollment.studentId,

      actorRole: "Student",

      previousStatus: "",
    },
  );

  try {
    return await saveSubmission(
      submission,
    );
  } catch (error) {
    if (
      error instanceof
        StudentSubmissionModelError &&
      error.code ===
        "DUPLICATE_SUBMISSION"
    ) {
      const concurrent =
        await model
          .findOne(
            ownershipFilter,
          )
          .select(
            STUDENT_SUBMISSION_MUTATION_SELECT,
          )
          .maxTimeMS(8000)
          .exec();

      if (concurrent) {
        assertSubmissionOwnership(
          concurrent,
          enrollment,
        );

        const matching =
          concurrent.attempts.find(
            (attempt) =>
              attempt.idempotencyKey ===
                idempotencyKey &&
              attempt.content
                .contentHash ===
                content.contentHash,
          );

        if (matching) {
          return concurrent;
        }
      }
    }

    throw error;
  }
}

function normalizeReviewScores(
  submission: StudentSubmissionDocument,
  input: ReviewStudentSubmissionInput,
) {
  if (input.rubricScores !== undefined && !Array.isArray(input.rubricScores)) {
    throw new StudentSubmissionModelError("INVALID_RUBRIC_SCORES", "Rubric scores must be an array.");
  }
  const rubric =
    submission.evaluationRubric;
  if (submission.submissionType === "frontend") {
    const approved = input.action === "approve";
    return {
      score: approved ? submission.maximumPoints : 0,
      rubricScores: rubric.map(item => ({
        criterion: item.criterion,
        maximumPoints: item.maximumPoints,
        awardedPoints: approved ? item.maximumPoints : 0,
        feedback: "",
      })),
    };
  }

  if (
    !validInteger(
      input.score,
      0,
      submission.maximumPoints,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_REVIEW_SCORE",
      "Review score is outside the permitted range.",
    );
  }

  const score = input.score;

  if (
    rubric.length === 0
  ) {
    if (
      input.rubricScores &&
      input.rubricScores.length > 0
    ) {
      throw new StudentSubmissionModelError(
        "UNEXPECTED_RUBRIC_SCORES",
        "This task does not define a rubric.",
      );
    }

    return {
      score,

      rubricScores: [],
    };
  }

  if (
    !Array.isArray(
      input.rubricScores,
    ) ||
    input.rubricScores.length !==
      rubric.length
  ) {
    throw new StudentSubmissionModelError(
      "INCOMPLETE_RUBRIC_REVIEW",
      "All rubric criteria must be evaluated.",
    );
  }

  const rubricScores =
    rubric.map(
      (criterion, index) => {
        const submitted =
          input.rubricScores![index];

        assertAllowedFields(
          submitted,
          [
            "criterion",
            "awardedPoints",
            "feedback",
          ],
        );

        if (
          submitted.criterion !==
            criterion.criterion ||
          !validInteger(
            submitted.awardedPoints,
            0,
            criterion.maximumPoints,
          )
        ) {
          throw new StudentSubmissionModelError(
            "INVALID_RUBRIC_SCORE",
            "Rubric criterion or score is invalid.",
          );
        }

        if (submitted.feedback !== undefined && typeof submitted.feedback !== "string") {
          throw new StudentSubmissionModelError("INVALID_REVIEW_FEEDBACK", "Rubric feedback must be text.");
        }
        return {
          criterion:
            criterion.criterion,

          maximumPoints:
            criterion.maximumPoints,

          awardedPoints:
            submitted.awardedPoints,

          feedback:
            cleanString(
              submitted.feedback ??
                "",
              2000,
            ),
        };
      },
    );

  const calculatedScore =
    rubricScores.reduce(
      (sum, criterion) =>
        sum +
        criterion.awardedPoints,
      0,
    );

  if (
    calculatedScore !== score
  ) {
    throw new StudentSubmissionModelError(
      "RUBRIC_TOTAL_MISMATCH",
      "Review score must match the rubric total.",
    );
  }

  return {
    score,

    rubricScores,
  };
}

function assertHistoricalEnrollment(enrollment: StudentTaskEnrollment, now = new Date()): void {
  if (!enrollment || typeof enrollment.studentId !== "string" || typeof enrollment.internId !== "string" || typeof enrollment.domain !== "string" || !/^[a-fA-F0-9]{24}$/.test(enrollment.studentId) || !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(enrollment.internId) || !normalizeStudentTaskDomain(enrollment.domain) || getStudentTaskCurrentDay(enrollment, now) === null || enrollment.mainAdminApproved !== true || enrollment.assessmentPassed !== true || enrollment.paymentVerified !== true || enrollment.paymentReconciliationRequired !== false || enrollment.paymentRefundAmount !== 0 || enrollment.studentOperationsApproved !== true || enrollment.dashboardAccountLocked !== false || !["active", "completed", "expired"].includes(enrollment.internshipStatus) || (enrollment.internshipStatus !== "active" && now.getTime() < enrollment.internshipEndsAt.getTime())) {
    throw new StudentSubmissionModelError("ENROLLMENT_REVIEW_RESTRICTED", "Verified enrollment evidence is required.", 403);
  }
}

export async function reviewStudentSubmission(
  connection: Connection,
  actor: StudentTaskActor,
  enrollment: StudentTaskEnrollment,
  input: ReviewStudentSubmissionInput,
): Promise<StudentSubmissionDocument> {
  assertSubmissionDatabase(connection);
  assertStudentTaskActor(
    actor,
  );

  assertAllowedFields(input, [
    "submissionId",
    "expectedVersion",
    "action",
    "feedback",
    "score",
    "rubricScores",
  ]);

  if (
    !STUDENT_SUBMISSION_REVIEW_ACTIONS.includes(
      input.action,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_REVIEW_ACTION",
      "Unsupported submission review action.",
    );
  }

  if (input.feedback !== undefined && typeof input.feedback !== "string") {
    throw new StudentSubmissionModelError("INVALID_REVIEW_FEEDBACK", "Review feedback must be text.");
  }
  assertHistoricalEnrollment(enrollment);
  if (
    enrollment.mainAdminApproved !==
      true ||
    enrollment.assessmentPassed !==
      true ||
    enrollment.paymentVerified !==
      true ||
    enrollment.paymentReconciliationRequired !==
      false ||
    enrollment.paymentRefundAmount !==
      0 ||
    enrollment.studentOperationsApproved !==
      true ||
    enrollment.dashboardAccountLocked !==
      false
  ) {
    throw new StudentSubmissionModelError(
      "ENROLLMENT_REVIEW_RESTRICTED",
      "Student enrollment requires verification before review.",
      403,
    );
  }

  const plan =
    getStudentTaskPlan(
      enrollment.planCode,
    );

  if (
    !plan ||
    plan.durationDays !==
      enrollment.durationDays ||
    !validDate(
      enrollment.internshipStartedAt,
    ) ||
    !validDate(
      enrollment.internshipEndsAt,
    ) ||
    enrollment.internshipEndsAt.getTime() -
      enrollment.internshipStartedAt.getTime() !==
      plan.durationDays *
        86_400_000 ||
    ![
      "active",
      "completed",
      "expired",
    ].includes(
      enrollment.internshipStatus,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_REVIEW_ENROLLMENT",
      "Student internship record is invalid.",
      409,
    );
  }

  const submission =
    await loadSubmissionForMutation(
      connection,
      input.submissionId,
    );

  assertSubmissionOwnership(
    submission,
    enrollment,
  );

  assertSubmissionVersion(
    submission,
    input.expectedVersion,
  );

  if (
    ![
      "submitted",
      "under-review",
    ].includes(submission.status)
  ) {
    throw new StudentSubmissionModelError(
      "SUBMISSION_ALREADY_REVIEWED",
      "This submission already has a final review.",
      409,
    );
  }

  const previousStatus =
    submission.status;

  let now =
    new Date();

  if (
    input.action ===
    "start-review"
  ) {
    if (
      submission.status !==
      "submitted"
    ) {
      throw new StudentSubmissionModelError(
        "REVIEW_ALREADY_STARTED",
        "Review has already started.",
        409,
      );
    }

    if (
      input.feedback !== undefined ||
      input.score !== undefined ||
      input.rubricScores !==
        undefined
    ) {
      throw new StudentSubmissionModelError(
        "INVALID_REVIEW_START",
        "Scores cannot be recorded before final review.",
      );
    }

    submission.status =
      "under-review";

    submission.reviewStartedAt =
      now;

    submission.reviewStartedBy =
      actor.id;

    appendSubmissionAudit(
      submission,
      {
        action:
          "review-started",

        actorId:
          actor.id,

        actorRole:
          actor.role,

        previousStatus,
      },
    );

    return saveSubmission(
      submission,
    );
  }

  if (
    submission.status ===
      "under-review" &&
    submission.reviewStartedBy !==
      actor.id &&
    actor.role !== "Main Admin"
  ) {
    throw new StudentSubmissionModelError(
      "REVIEW_ASSIGNED_TO_ANOTHER_ADMIN",
      "Another administrator is reviewing this submission.",
      409,
    );
  }

  const feedback =
    cleanString(
      input.feedback ?? (submission.submissionType === "frontend" && input.action === "approve" ? "Task approved." : ""),
      STUDENT_SUBMISSION_MAX_FEEDBACK_LENGTH,
    );

  if (
    feedback.length < 5
  ) {
    throw new StudentSubmissionModelError(
      "REVIEW_FEEDBACK_REQUIRED",
      "Meaningful review feedback is required.",
    );
  }

  const taskModel =
    getStudentTaskModel(
      connection,
    );

  const task = await taskModel
    .findOne({
      taskId:
        submission.taskId,

      domainKey:
        submission.domainKey,

      $or: [{ workspaceMode: "frontend" }, { workspaceMode: { $ne: "frontend" }, planCode: submission.planCode, durationDays: submission.durationDays }],

      status:
        "published",
    })
    .maxTimeMS(8000)
    .exec();

  if (
    !task ||
    String(task._id) !==
      String(
        submission.taskObjectId,
      ) ||
    Number(
      task.get("__v"),
    ) !==
      submission.taskVersion
  ) {
    throw new StudentSubmissionModelError(
      "TASK_RECONCILIATION_REQUIRED",
      "Original task requires verification before review.",
      409,
    );
  }

  now = new Date();
  const review =
    normalizeReviewScores(
      submission,
      input,
    );

  if (
    input.action === "approve" &&
    review.score <
      submission.passingPoints
  ) {
    throw new StudentSubmissionModelError(
      "PASSING_SCORE_REQUIRED",
      "Approval requires the minimum passing score.",
      409,
    );
  }

  if (
    input.action ===
      "request-revision" &&
    (
      !submission.allowResubmission ||
      submission.attemptCount >=
        submission.maximumAttempts ||
      now.getTime() >=
        submission.internshipEndsAt.getTime() ||
      (
        now.getTime() >=
          submission.dueAt.getTime() &&
        !submission.allowLateSubmission
      )
    )
  ) {
    throw new StudentSubmissionModelError(
      "REVISION_NOT_AVAILABLE",
      "No permitted revision window remains.",
      409,
    );
  }

  const decision:
    | "approved"
    | "rejected"
    | "revision-required" =
    input.action === "approve"
      ? "approved"
      : input.action === "reject"
        ? "rejected"
        : "revision-required";

  const latest =
    submission.attempts[
      submission.attempts.length - 1
    ];

  if (
    !latest ||
    latest.review
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_REVIEW_ATTEMPT",
      "Submission attempt is unavailable for review.",
      409,
    );
  }

  latest.set("review", {
    reviewedBy:
      actor.id,

    reviewedByRole:
      actor.role,

    reviewedAt:
      now,

    score:
      review.score,

    feedback,

    rubricScores:
      review.rubricScores,

    decision,
  });

  submission.status =
    decision;

  submission.reviewedAt =
    now;

  submission.reviewedBy =
    actor.id;

  submission.reviewedByRole =
    actor.role;

  submission.feedback =
    feedback;

  submission.awardedPoints =
    review.score;

  submission.approvedAt =
    decision === "approved"
      ? now
      : null;

  submission.approvedBy =
    decision === "approved"
      ? actor.id
      : "";

  submission.completionEligible =
    decision === "approved" &&
    submission.requiredForCompletion;

  const auditAction:
    StudentSubmissionAuditAction =
    decision === "approved"
      ? "approved"
      : decision === "rejected"
        ? "rejected"
        : "revision-requested";

  appendSubmissionAudit(
    submission,
    {
      action:
        auditAction,

      actorId:
        actor.id,

      actorRole:
        actor.role,

      previousStatus,

      reason:
        feedback.slice(0, 1000),
    },
  );

  return saveSubmission(
    submission,
  );
}

export function serializeStudentSubmission(
  submission: IStudentSubmission,
  enrollment: StudentTaskEnrollment,
) {
  assertSubmissionOwnership(
    submission,
    enrollment,
  );

  const latest =
    submission.attempts?.[
      submission.attempts.length - 1
    ];

  const now = Date.now();

  let enrollmentAccessible = false;
  try { assertStudentTaskEnrollment(enrollment, new Date(now)); enrollmentAccessible = true; } catch {}
  const canResubmit =
    enrollmentAccessible &&
    [
      "rejected",
      "revision-required",
    ].includes(
      submission.status,
    ) &&
    submission.allowResubmission &&
    submission.attemptCount <
      submission.maximumAttempts &&
    enrollment.internshipStatus ===
      "active" &&
    enrollment.dashboardStatus ===
      "active" &&
    enrollment.dashboardLoginEnabled ===
      true &&
    enrollment.dashboardAccountLocked ===
      false &&
    enrollment.mainAdminApproved ===
      true &&
    enrollment.assessmentPassed ===
      true &&
    enrollment.paymentVerified ===
      true &&
    enrollment.paymentReconciliationRequired ===
      false &&
    enrollment.paymentRefundAmount ===
      0 &&
    enrollment.studentOperationsApproved ===
      true &&
    now <
      submission.internshipEndsAt.getTime() &&
    (
      now <
        submission.dueAt.getTime() ||
      submission.allowLateSubmission
    );

  return {
    id:
      submission.submissionId,

    submissionId:
      submission.submissionId,

    taskId:
      submission.taskId,

    taskTitle:
      submission.taskTitle,

    internId:
      submission.internId,

    domain:
      submission.domain,

    planCode:
      submission.planCode,

    durationDays:
      submission.durationDays,

    dayNumber:
      submission.dayNumber,

    status:
      submission.status,

    submissionType:
      submission.submissionType,

    attemptCount:
      submission.attemptCount,

    maximumAttempts:
      submission.maximumAttempts,

    remainingAttempts:
      Math.max(
        0,
        submission.maximumAttempts -
          submission.attemptCount,
      ),

    maximumPoints:
      submission.submissionType === "frontend" ? null : submission.maximumPoints,

    passingPoints:
      submission.submissionType === "frontend" ? null : submission.passingPoints,

    awardedPoints:
      submission.submissionType === "frontend" ? null : submission.awardedPoints,

    feedback:
      submission.feedback,

    requiredForCompletion:
      submission.requiredForCompletion,

    completionEligible:
      submission.completionEligible,

    lateSubmission:
      submission.lateSubmission,

    canResubmit,

    content: latest
      ? {
          text:
            latest.content.text,

          links:
            latest.content.links,

          repositoryUrl:
            latest.content
              .repositoryUrl,
          code: latest.content.code ?? null,
        }
      : null,

    attempts:
      (
        submission.attempts ?? []
      ).map(
        (attempt) => ({
          attemptNumber:
            attempt.attemptNumber,

          submittedAt:
            attempt.submittedAt,

          lateSubmission:
            attempt.lateSubmission,

          review:
            attempt.review
              ? {
                  decision:
                    attempt.review
                      .decision,

                  score:
                    submission.submissionType === "frontend" ? null : attempt.review.score,

                  feedback:
                    attempt.review
                      .feedback,

                  reviewedAt:
                    attempt.review
                      .reviewedAt,

                  rubricScores:
                    submission.submissionType === "frontend" ? [] : attempt.review.rubricScores,
                }
              : null,
        }),
      ),

    unlockAt:
      submission.unlockAt,

    dueAt:
      submission.dueAt,

    firstSubmittedAt:
      submission.firstSubmittedAt,

    lastSubmittedAt:
      submission.lastSubmittedAt,

    reviewedAt:
      submission.reviewedAt,

    approvedAt:
      submission.approvedAt,

    timeZone:
      STUDENT_SUBMISSION_TIME_ZONE,
  };
}

export function serializeAdminStudentSubmission(
  submission: StudentSubmissionDocument,
  actor: StudentTaskActor,
) {
  assertStudentTaskActor(
    actor,
  );

  return {
    id:
      submission.submissionId,

    submissionId:
      submission.submissionId,

    studentId:
      submission.studentId,

    internId:
      submission.internId,

    taskId:
      submission.taskId,

    taskTitle:
      submission.taskTitle,

    domain:
      submission.domain,

    planCode:
      submission.planCode,

    durationDays:
      submission.durationDays,

    dayNumber:
      submission.dayNumber,

    status:
      submission.status,

    submissionType:
      submission.submissionType,

    attemptCount:
      submission.attemptCount,

    maximumAttempts:
      submission.maximumAttempts,

    maximumPoints:
      submission.maximumPoints,

    passingPoints:
      submission.passingPoints,

    awardedPoints:
      submission.awardedPoints,

    evaluationRubric:
      submission.evaluationRubric,

    feedback:
      submission.feedback,

    requiredForCompletion:
      submission.requiredForCompletion,

    completionEligible:
      submission.completionEligible,

    lateSubmission:
      submission.lateSubmission,

    attempts:
      submission.attempts.map(
        (attempt) => ({
          attemptNumber:
            attempt.attemptNumber,

          submittedAt:
            attempt.submittedAt,

          lateSubmission:
            attempt.lateSubmission,

          content: {
            text:
              attempt.content.text,

            links:
              attempt.content.links,

            repositoryUrl:
              attempt.content
                .repositoryUrl,
            code: attempt.content.code ?? null,
          },

          review:
            attempt.review,
        }),
      ),

    reviewStartedBy:
      submission.reviewStartedBy,

    reviewStartedAt:
      submission.reviewStartedAt,

    reviewedBy:
      submission.reviewedBy,

    reviewedByRole:
      submission.reviewedByRole,

    reviewedAt:
      submission.reviewedAt,

    approvedBy:
      submission.approvedBy,

    approvedAt:
      submission.approvedAt,

    unlockAt:
      submission.unlockAt,

    dueAt:
      submission.dueAt,

    firstSubmittedAt:
      submission.firstSubmittedAt,

    lastSubmittedAt:
      submission.lastSubmittedAt,

    internshipStartedAt:
      submission.internshipStartedAt,

    internshipEndsAt:
      submission.internshipEndsAt,

    version:
      Number(
        submission.get("__v"),
      ),

    timeZone:
      STUDENT_SUBMISSION_TIME_ZONE,
  };
}

function normalizePagination(
  options:
    StudentSubmissionListOptions,
) {
  const page =
    options.page ?? 1;

  const limit =
    options.limit ?? 20;

  if (
    !validInteger(
      page,
      1,
      10000,
    ) ||
    !validInteger(
      limit,
      1,
      100,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_PAGINATION",
      "Invalid submission pagination.",
    );
  }

  if (
    options.status !==
      undefined &&
    !STUDENT_SUBMISSION_STATUSES.includes(
      options.status,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_STATUS",
      "Invalid submission status.",
    );
  }

  return {
    page,

    limit,

    skip:
      (page - 1) * limit,
  };
}

export async function listStudentSubmissions(
  connection: Connection,
  enrollment: StudentTaskEnrollment,
  options:
    StudentSubmissionListOptions = {},
) {
  assertSubmissionDatabase(connection);
  assertStudentTaskEnrollment(
    enrollment,
  );

  const pagination =
    normalizePagination(
      options,
    );

  const filter = {
    studentId:
      enrollment.studentId,

    internId:
      enrollment.internId,

    domainKey:
      normalizeStudentTaskDomain(
        enrollment.domain,
      ),

    planCode:
      enrollment.planCode,

    durationDays:
      enrollment.durationDays,

    internshipStartedAt:
      enrollment.internshipStartedAt,

    internshipEndsAt:
      enrollment.internshipEndsAt,

    ...(
      options.taskId
        ? {
            taskId:
              cleanString(
                options.taskId,
                100,
              ),
          }
        : {}
    ),

    ...(
      options.status
        ? {
            status:
              options.status,
          }
        : {}
    ),
  };

  const model =
    getStudentSubmissionModel(
      connection,
    );

  const [
    records,
    total,
  ] = await Promise.all([
    model
      .find(filter)
      .select("+attempts")
      .sort({
        dayNumber: 1,
        lastSubmittedAt: -1,
        _id: -1,
      })
      .skip(
        pagination.skip,
      )
      .limit(
        pagination.limit,
      )
      .maxTimeMS(8000)
      .exec(),

    model
      .countDocuments(filter)
      .maxTimeMS(8000)
      .exec(),
  ]);

  return {
    submissions:
      records.map(
        (record) =>
          serializeStudentSubmission(
            record,
            enrollment,
          ),
      ),

    total,

    page:
      pagination.page,

    limit:
      pagination.limit,

    totalPages:
      Math.ceil(
        total /
          pagination.limit,
      ),

    generatedAt:
      new Date().toISOString(),
  };
}

export async function listAdminStudentSubmissions(
  connection: Connection,
  actor: StudentTaskActor,
  options:
    StudentAdminSubmissionListOptions = {},
) {
  assertSubmissionDatabase(connection);
  assertStudentTaskActor(
    actor,
  );

  const pagination =
    normalizePagination(
      options,
    );

  if (
    options.planCode !==
      undefined &&
    !STUDENT_SUBMISSION_PLAN_CODES.includes(
      options.planCode,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_PLAN",
      "Invalid internship plan.",
    );
  }

  const filter = {
    ...(
      options.domain
        ? {
            domainKey:
              normalizeStudentTaskDomain(
                options.domain,
              ),
          }
        : {}
    ),

    ...(
      options.planCode
        ? {
            planCode:
              options.planCode,
          }
        : {}
    ),

    ...(
      options.status
        ? {
            status:
              options.status,
          }
        : {}
    ),

    ...(
      options.taskId
        ? {
            taskId:
              cleanString(
                options.taskId,
                100,
              ),
          }
        : {}
    ),

    ...(
      options.internId
        ? {
            internId:
              cleanString(
                options.internId,
                128,
              ),
          }
        : {}
    ),
  };

  const model =
    getStudentSubmissionModel(
      connection,
    );

  const [
    records,
    total,
  ] = await Promise.all([
    model
      .find(filter)
      .select("+attempts")
      .sort({
        lastSubmittedAt: -1,
        _id: -1,
      })
      .skip(
        pagination.skip,
      )
      .limit(
        pagination.limit,
      )
      .maxTimeMS(8000)
      .exec(),

    model
      .countDocuments(filter)
      .maxTimeMS(8000)
      .exec(),
  ]);

  return {
    submissions:
      records.map(
        (record) =>
          serializeAdminStudentSubmission(
            record,
            actor,
          ),
      ),

    total,

    page:
      pagination.page,

    limit:
      pagination.limit,

    totalPages:
      Math.ceil(
        total /
          pagination.limit,
      ),

    generatedAt:
      new Date().toISOString(),
  };
}

export async function getStudentSubmissionById(
  connection: Connection,
  enrollment: StudentTaskEnrollment,
  submissionId: string,
) {
  assertSubmissionDatabase(connection);
  assertStudentTaskEnrollment(
    enrollment,
  );

  const model =
    getStudentSubmissionModel(
      connection,
    );

  const submission =
    await model
      .findOne({
        submissionId:
          cleanString(
            submissionId,
            100,
          ),

        studentId:
          enrollment.studentId,

        internId:
          enrollment.internId,

        internshipStartedAt:
          enrollment.internshipStartedAt,
      })
      .select("+attempts")
      .maxTimeMS(8000)
      .exec();

  if (!submission) {
    throw new StudentSubmissionModelError(
      "SUBMISSION_NOT_FOUND",
      "Submission was not found.",
      404,
    );
  }

  return serializeStudentSubmission(
    submission,
    enrollment,
  );
}

export async function getAdminStudentSubmissionById(
  connection: Connection,
  actor: StudentTaskActor,
  submissionId: string,
) {
  assertSubmissionDatabase(connection);
  assertStudentTaskActor(
    actor,
  );

  const submission =
    await loadSubmissionForMutation(
      connection,
      submissionId,
    );

  return {
    ...serializeAdminStudentSubmission(
      submission,
      actor,
    ),

    auditHistory:
      submission.auditHistory.map(
        (entry) => ({
          action:
            entry.action,

          actorId:
            entry.actorId,

          actorRole:
            entry.actorRole,

          attemptNumber:
            entry.attemptNumber,

          previousStatus:
            entry.previousStatus,

          nextStatus:
            entry.nextStatus,

          reason:
            entry.reason,

          occurredAt:
            entry.occurredAt,
        }),
      ),
  };
}

export async function calculateStudentTaskProgress(
  connection: Connection,
  enrollment: StudentTaskEnrollment,
) {
  assertSubmissionDatabase(connection);
  const now =
    new Date();

  assertHistoricalEnrollment(enrollment, now);

  const taskModel =
    getStudentTaskModel(
      connection,
    );

  const submissionModel =
    getStudentSubmissionModel(
      connection,
    );

  const domainKey =
    normalizeStudentTaskDomain(
      enrollment.domain,
    );

  const taskFilter = {
    domainKey,

    $or: [{ workspaceMode: "frontend" as const }, { workspaceMode: { $ne: "frontend" as const }, planCode: enrollment.planCode, durationDays: enrollment.durationDays }],

    status:
      "published" as const,

    publishedAt: {
      $ne: null,
      $lte: now,
    },

    dayNumber: {
      $gte: 1,
      $lte:
        enrollment.durationDays,
    },
  };

  const submissionFilter = {
    studentId:
      enrollment.studentId,

    internId:
      enrollment.internId,

    domainKey,

    planCode:
      enrollment.planCode,

    durationDays:
      enrollment.durationDays,

    internshipStartedAt:
      enrollment.internshipStartedAt,

    internshipEndsAt:
      enrollment.internshipEndsAt,
  };

  const [
    tasks,
    submissions,
  ] = await Promise.all([
    taskModel
      .find(taskFilter)
      .select(
        "taskId dayNumber requiredForCompletion submissionRequired reviewRequired maximumPoints passingPoints __v",
      )
      .limit(
        enrollment.durationDays *
          20 +
          1,
      )
      .lean()
      .maxTimeMS(8000)
      .exec(),

    submissionModel
      .find(submissionFilter)
      .select(
        "taskId taskObjectId taskVersion status awardedPoints maximumPoints passingPoints completionEligible requiredForCompletion approvedAt approvedBy attemptCount reviewedAt reviewedBy reviewedByRole lastSubmittedAt",
      )
      .limit(
        enrollment.durationDays *
          20 +
          1,
      )
      .lean()
      .maxTimeMS(8000)
      .exec(),
  ]);

  const maximumRecords =
    enrollment.durationDays * 20;

  if (
    tasks.length >
      maximumRecords ||
    submissions.length >
      maximumRecords
  ) {
    throw new StudentSubmissionModelError(
      "TASK_PROGRESS_RECONCILIATION_REQUIRED",
      "Task records exceed the supported curriculum limits.",
      409,
    );
  }

  const requiredTasks =
    tasks.filter(
      (task) =>
        task.requiredForCompletion ===
          true &&
        task.submissionRequired ===
          true &&
        task.reviewRequired ===
          true,
    );

  const requiredTaskIds =
    new Set(
      requiredTasks.map(
        (task) =>
          task.taskId,
      ),
    );

  const taskById =
    new Map(
      tasks.map(
        (task) => [
          task.taskId,
          task,
        ] as const,
      ),
    );

  const submissionsByTask =
    new Map<
      string,
      (typeof submissions)[number]
    >();

  const blockers =
    new Set<string>();
  if (taskById.size !== tasks.length) blockers.add("DUPLICATE_CURRICULUM_TASK");

  for (
    const submission of submissions
  ) {
    if (
      submissionsByTask.has(
        submission.taskId,
      )
    ) {
      blockers.add(
        "DUPLICATE_TASK_SUBMISSION",
      );

      continue;
    }

    submissionsByTask.set(
      submission.taskId,
      submission,
    );

    if (
      !taskById.has(
        submission.taskId,
      )
    ) {
      blockers.add(
        "SUBMISSION_TASK_UNAVAILABLE",
      );
    }
  }

  const approvedTaskIds =
    new Set<string>();

  let totalTasksSubmitted = 0;

  let totalTasksApproved = 0;

  let totalTasksPendingReview = 0;

  let totalTasksRejected = 0;

  let totalTasksRevisionRequired = 0;

  let totalPointsEarned = 0;

  let totalPointsAvailable = 0;

  let totalApprovedRequiredTasks = 0;

  for (const task of tasks) {
    totalPointsAvailable +=
      task.maximumPoints;

    const submission =
      submissionsByTask.get(
        task.taskId,
      );

    if (!submission) {
      continue;
    }

    totalTasksSubmitted += 1;

    if (
      submission.status ===
        "submitted" ||
      submission.status ===
        "under-review"
    ) {
      totalTasksPendingReview += 1;
    }

    if (
      submission.status ===
      "rejected"
    ) {
      totalTasksRejected += 1;
    }

    if (
      submission.status ===
      "revision-required"
    ) {
      totalTasksRevisionRequired += 1;
    }

    if (
      submission.status !==
      "approved"
    ) {
      continue;
    }

    const approvalValid =
      validDate(submission.lastSubmittedAt) &&
      submission.lastSubmittedAt.getTime() >= enrollment.internshipStartedAt.getTime() + (task.dayNumber - 1) * 86_400_000 &&
      submission.lastSubmittedAt.getTime() < enrollment.internshipEndsAt.getTime() &&
      String(
        submission.taskObjectId,
      ) ===
        String(task._id) &&
      Number(
        submission.taskVersion,
      ) ===
        Number(task.__v) &&
      submission.maximumPoints ===
        task.maximumPoints &&
      submission.passingPoints ===
        task.passingPoints &&
      validDate(
        submission.approvedAt,
      ) &&
      submission.approvedAt.getTime() <=
        now.getTime() &&
      Boolean(submission.approvedBy) &&
      submission.approvedBy === submission.reviewedBy &&
      validDate(submission.reviewedAt) &&
      validDate(submission.lastSubmittedAt) &&
      submission.reviewedAt.getTime() === submission.approvedAt.getTime() &&
      submission.reviewedAt.getTime() >= submission.lastSubmittedAt.getTime() &&
      (submission.reviewedByRole === "Main Admin" || submission.reviewedByRole === "Student Operations Admin") &&
      validInteger(
        submission.awardedPoints,
        task.passingPoints,
        task.maximumPoints,
      );

    if (!approvalValid) {
      blockers.add(
        "INVALID_TASK_APPROVAL_EVIDENCE",
      );

      continue;
    }

    totalTasksApproved += 1;

    totalPointsEarned +=
      Number(
        submission.awardedPoints,
      );


    if (
      requiredTaskIds.has(
        task.taskId,
      )
    ) {
      if (
        submission.completionEligible !==
          true ||
        submission.requiredForCompletion !==
          true
      ) {
        blockers.add(
          "TASK_COMPLETION_EVIDENCE_MISMATCH",
        );

        continue;
      }

      totalApprovedRequiredTasks += 1;
    }
    approvedTaskIds.add(task.taskId);
  }

  const requiredDays =
    new Set(
      requiredTasks.map(
        (task) =>
          task.dayNumber,
      ),
    );

  const requiredTasksByDay =
    new Map<
      number,
      string[]
    >();

  for (
    const task of requiredTasks
  ) {
    const entries =
      requiredTasksByDay.get(
        task.dayNumber,
      ) ?? [];

    entries.push(
      task.taskId,
    );

    requiredTasksByDay.set(
      task.dayNumber,
      entries,
    );
  }

  const completedTaskDays: number[] =
    [];

  for (
    const [
      dayNumber,
      taskIds,
    ] of requiredTasksByDay
  ) {
    if (
      taskIds.length > 0 &&
      taskIds.every(
        (taskId) =>
          approvedTaskIds.has(
            taskId,
          ),
      )
    ) {
      completedTaskDays.push(
        dayNumber,
      );
    }
  }

  completedTaskDays.sort(
    (left, right) =>
      left - right,
  );

  const missingCurriculumDays: number[] =
    [];

  for (
    let day = 1;
    day <=
      enrollment.durationDays;
    day++
  ) {
    if (
      !requiredDays.has(day)
    ) {
      missingCurriculumDays.push(
        day,
      );
    }
  }

  const curriculumComplete =
    missingCurriculumDays.length ===
      0 &&
    requiredTasks.length > 0;

  if (
    !curriculumComplete
  ) {
    blockers.add(
      "REQUIRED_TASK_CURRICULUM_INCOMPLETE",
    );
  }

  const totalRequiredTasks =
    requiredTasks.length;

  const publishedTaskCompletionPercentage =
    totalRequiredTasks > 0
      ? Math.min(
          100,
          Math.floor(
            (
              totalApprovedRequiredTasks /
              totalRequiredTasks
            ) * 10000,
          ) / 100,
        )
      : 0;

  const completedTaskDayPercentage =
    Math.min(
      100,
      Math.floor(
        (
          completedTaskDays.length /
          enrollment.durationDays
        ) * 10000,
      ) / 100,
    );

  const taskCompletionPercentage =
    Math.min(
      publishedTaskCompletionPercentage,
      completedTaskDayPercentage,
    );

  const tasksCompleted =
    curriculumComplete &&
    blockers.size === 0 &&
    totalRequiredTasks > 0 &&
    totalApprovedRequiredTasks ===
      totalRequiredTasks &&
    completedTaskDays.length ===
      enrollment.durationDays;

  return {
    studentId:
      enrollment.studentId,

    internId:
      enrollment.internId,

    domain:
      enrollment.domain,

    planCode:
      enrollment.planCode,

    durationDays:
      enrollment.durationDays,

    totalTasksAssigned:
      tasks.length,

    totalTasksSubmitted,

    totalTasksApproved,

    totalTasksPendingReview,

    totalTasksRejected,

    totalTasksRevisionRequired,

    totalTasksNotSubmitted:
      Math.max(
        0,
        tasks.length -
          totalTasksSubmitted,
      ),

    totalRequiredTasks,

    totalApprovedRequiredTasks,

    totalPendingRequiredTasks:
      Math.max(
        0,
        totalRequiredTasks -
          totalApprovedRequiredTasks,
      ),

    totalPointsEarned,

    totalPointsAvailable,

    publishedTaskCompletionPercentage,

    completedTaskDayPercentage,

    taskCompletionPercentage: blockers.size > 0 ? Math.min(99.99, taskCompletionPercentage) : taskCompletionPercentage,

    completedTaskDays,

    totalCompletedTaskDays:
      completedTaskDays.length,

    publishedCurriculumDays:
      requiredDays.size,

    missingCurriculumDays,

    curriculumComplete,

    tasksCompleted,

    progressVerified:
      blockers.size === 0,

    blockers:
      [...blockers],

    taskCompletionVerified: tasksCompleted && blockers.size === 0,
    automaticCertificateApproval:
      false,

    automaticInternshipCompletion:
      false,

    generatedAt:
      now.toISOString(),

    timeZone:
      STUDENT_SUBMISSION_TIME_ZONE,
  };
}

export async function getStudentSubmissionStatistics(
  connection: Connection,
  actor: StudentTaskActor,
  options: {
    domain?: string;
    planCode?: StudentTaskPlanCode;
  } = {},
) {
  assertSubmissionDatabase(connection);
  assertStudentTaskActor(
    actor,
  );

  if (
    options.planCode !==
      undefined &&
    !STUDENT_SUBMISSION_PLAN_CODES.includes(
      options.planCode,
    )
  ) {
    throw new StudentSubmissionModelError(
      "INVALID_SUBMISSION_PLAN",
      "Invalid internship plan.",
    );
  }

  const filter = {
    ...(
      options.domain
        ? {
            domainKey:
              normalizeStudentTaskDomain(
                options.domain,
              ),
          }
        : {}
    ),

    ...(
      options.planCode
        ? {
            planCode:
              options.planCode,
          }
        : {}
    ),
  };

  const model =
    getStudentSubmissionModel(
      connection,
    );

  const records =
    await model
      .aggregate<{
        _id: StudentSubmissionStatus;
        total: number;
      }>([
        {
          $match: filter,
        },
        {
          $group: {
            _id: "$status",

            total: {
              $sum: 1,
            },
          },
        },
      ])
      .option({
        maxTimeMS: 8000,
      })
      .exec();

  const statistics = {
    total: 0,

    submitted: 0,

    underReview: 0,

    approved: 0,

    rejected: 0,

    revisionRequired: 0,

    pendingReview: 0,
  };

  for (const record of records) {
    statistics.total +=
      record.total;

    switch (record._id) {
      case "submitted":
        statistics.submitted =
          record.total;
        break;

      case "under-review":
        statistics.underReview =
          record.total;
        break;

      case "approved":
        statistics.approved =
          record.total;
        break;

      case "rejected":
        statistics.rejected =
          record.total;
        break;

      case "revision-required":
        statistics.revisionRequired =
          record.total;
        break;
    }
  }

  statistics.pendingReview =
    statistics.submitted +
    statistics.underReview;

  return {
    ...statistics,

    approvalPercentage:
      statistics.total > 0
        ? Math.floor(
            (
              statistics.approved /
              statistics.total
            ) * 10000,
          ) / 100
        : 0,

    generatedAt:
      new Date().toISOString(),
  };
}

const StudentSubmission =
  getStudentSubmissionModel();

export default StudentSubmission;