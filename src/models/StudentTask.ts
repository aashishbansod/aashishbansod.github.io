import "server-only";
import mongoose, {
  Schema,
  type Connection,
  type Model,
  type HydratedDocument,
  type InferSchemaType,
} from "mongoose";
import { randomUUID } from "node:crypto";
const authorizedTaskSaves = new WeakSet<object>();
export const STUDENT_TASK_PLAN_CONFIG = {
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
export type StudentTaskPlanCode =
  keyof typeof STUDENT_TASK_PLAN_CONFIG;
export const STUDENT_TASK_PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;
export const STUDENT_TASK_STATUSES = [
  "draft",
  "published",
  "archived",
] as const;
export const STUDENT_TASK_TYPES = [
  "learning",
  "assignment",
  "practical",
  "research",
  "quiz",
  "documentation",
] as const;
export const STUDENT_TASK_DIFFICULTIES = [
  "beginner",
  "intermediate",
  "advanced",
] as const;
export const STUDENT_TASK_RESOURCE_TYPES = [
  "article",
  "video",
  "documentation",
  "reference",
  "pdf",
  "repository",
] as const;
export const STUDENT_TASK_SUBMISSION_TYPES = [
  "none",
  "text",
  "link",
  "file",
  "repository",
  "mixed",
  "frontend",
] as const;
export const STUDENT_TASK_ACTOR_ROLES = [
  "Main Admin",
  "Student Operations Admin",
] as const;
export const STUDENT_TASK_AUDIT_ACTIONS = [
  "created",
  "updated",
  "published",
  "unpublished",
  "archived",
] as const;
export const STUDENT_TASK_TIME_ZONE =
  "Asia/Kolkata";
export const STUDENT_TASK_COLLECTION =
  "student_tasks";
export const STUDENT_TASK_MODEL_NAME =
  "StudentTask";
export const STUDENT_TASK_MAX_RESOURCES = 20;
export const STUDENT_TASK_MAX_OBJECTIVES = 20;
export const STUDENT_TASK_MAX_AUDIT_RECORDS = 100;
export const STUDENT_TASK_MAX_POINTS = 1000;
export const STUDENT_TASK_MAX_ESTIMATED_MINUTES =
  1440;
export type StudentTaskStatus =
  (typeof STUDENT_TASK_STATUSES)[number];
export type StudentTaskType =
  (typeof STUDENT_TASK_TYPES)[number];
export type StudentTaskDifficulty =
  (typeof STUDENT_TASK_DIFFICULTIES)[number];
export type StudentTaskActorRole =
  (typeof STUDENT_TASK_ACTOR_ROLES)[number];
export type StudentTaskAuditAction =
  (typeof STUDENT_TASK_AUDIT_ACTIONS)[number];
export class StudentTaskModelError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(
    code: string,
    message: string,
    statusCode = 400,
  ) {
    super(message);
    this.name = "StudentTaskModelError";
    this.code = code;
    this.statusCode = statusCode;
  }
}
function cleanString(
  value: unknown,
  maximumLength = 250,
): string {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .normalize("NFKC")
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
      "",
    )
    .trim()
    .slice(0, maximumLength);
}
function normalizeDomain(
  value: unknown,
): string {
  return cleanString(value, 160)
    .replace(/\s+/g, " ");
}
export function normalizeStudentTaskDomain(
  value: unknown,
): string {
  return normalizeDomain(value)
    .toLowerCase();
}
export function normalizeStudentTaskPlanCode(
  value: unknown,
): StudentTaskPlanCode | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  const aliases: Record<
    string,
    StudentTaskPlanCode
  > = {
    ONE_MONTH: "ONE_MONTH",
    "1_MONTH": "ONE_MONTH",
    "1_MONTHS": "ONE_MONTH",
    "30_DAYS": "ONE_MONTH",
    THREE_MONTHS: "THREE_MONTHS",
    THREE_MONTH: "THREE_MONTHS",
    "3_MONTH": "THREE_MONTHS",
    "3_MONTHS": "THREE_MONTHS",
    "90_DAYS": "THREE_MONTHS",
    SIX_MONTHS: "SIX_MONTHS",
    SIX_MONTH: "SIX_MONTHS",
    "6_MONTH": "SIX_MONTHS",
    "6_MONTHS": "SIX_MONTHS",
    "180_DAYS": "SIX_MONTHS",
  };
  return Object.prototype.hasOwnProperty.call(
    aliases,
    normalized,
  )
    ? aliases[normalized]
    : null;
}
export function getStudentTaskPlan(
  value: unknown,
) {
  const code =
    normalizeStudentTaskPlanCode(value);
  return code
    ? STUDENT_TASK_PLAN_CONFIG[code]
    : null;
}
export function getStudentTaskPlans() {
  return STUDENT_TASK_PLAN_CODES.map(
    (code) => ({
      ...STUDENT_TASK_PLAN_CONFIG[code],
    }),
  );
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
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
function createTaskId(): string {
  return `CN-TASK-${randomUUID().toUpperCase()}`;
}
const studentTaskResourceSchema =
  new Schema(
    {
      title: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200,
      },
      type: {
        type: String,
        enum: STUDENT_TASK_RESOURCE_TYPES,
        required: true,
      },
      url: {
        type: String,
        required: true,
        trim: true,
        maxlength: 2048,
        validate: {
          validator: validHttpsUrl,
          message:
            "Resource URL must use HTTPS.",
        },
      },
      description: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: "",
      },
      order: {
        type: Number,
        default: 1,
        min: 1,
        max: STUDENT_TASK_MAX_RESOURCES,
        validate: Number.isSafeInteger,
      },
    },
    {
      _id: false,
      strict: "throw",
    },
  );
const studentTaskRubricSchema =
  new Schema(
    {
      criterion: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200,
      },
      description: {
        type: String,
        required: true,
        trim: true,
        maxlength: 2000,
      },
      maximumPoints: {
        type: Number,
        required: true,
        min: 1,
        max: STUDENT_TASK_MAX_POINTS,
        validate: Number.isSafeInteger,
      },
    },
    {
      _id: false,
      strict: "throw",
    },
  );
const studentTaskAuditSchema =
  new Schema(
    {
      action: {
        type: String,
        enum: STUDENT_TASK_AUDIT_ACTIONS,
        required: true,
      },
      actorId: {
        type: String,
        required: true,
        trim: true,
        maxlength: 128,
      },
      actorRole: {
        type: String,
        enum: STUDENT_TASK_ACTOR_ROLES,
        required: true,
      },
      reason: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: "",
      },
      previousStatus: {
        type: String,
        enum: [
          "",
          ...STUDENT_TASK_STATUSES,
        ],
        default: "",
      },
      nextStatus: {
        type: String,
        enum: STUDENT_TASK_STATUSES,
        required: true,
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
export const studentTaskSchema =
  new Schema(
    {
      workspaceMode: {
        type: String,
        enum: ["legacy", "frontend"],
        immutable: true,
      },
      starterCode: {
        type: new Schema({
          html: { type: String, default: "", maxlength: 65536 },
          css: { type: String, default: "", maxlength: 65536 },
          javascript: { type: String, default: "", maxlength: 65536 },
        }, { _id: false, strict: "throw" }),
        default: undefined, select: false,
      },
      instructionPdf: {
        type: new Schema({
          storageKey: { type: String, required: true, match: /^tasks\/[a-zA-Z0-9_-]{16,128}\.pdf$/ },
          fileName: { type: String, required: true, maxlength: 200, match: /^[^/\\\u0000-\u001f\u007f]+\.pdf$/i },
          sizeBytes: { type: Number, required: true, min: 1, max: 10485760, validate: Number.isSafeInteger },
          sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
        }, { _id: false, strict: "throw" }),
        default: null,
        select: false,
      },
      taskId: {
        type: String,
        required: true,
        immutable: true,
        unique: true,
        default: createTaskId,
        maxlength: 100,
      },
      title: {
        type: String,
        required: true,
        trim: true,
        minlength: 3,
        maxlength: 250,
      },
      description: {
        type: String,
        required: true,
        trim: true,
        minlength: 10,
        maxlength: 20000,
      },
      instructions: {
        type: String,
        required: true,
        trim: true,
        minlength: 10,
        maxlength: 30000,
      },
      domain: {
        type: String,
        required: true,
        immutable: true,
        trim: true,
        maxlength: 160,
      },
      domainKey: {
        type: String,
        required: true,
        immutable: true,
        trim: true,
        maxlength: 160,
      },
      planCode: {
        type: String,
        enum: STUDENT_TASK_PLAN_CODES,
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
        validate: Number.isSafeInteger,
      },
      sequence: {
        type: Number,
        required: true,
        immutable: true,
        min: 1,
        max: 20,
        validate: Number.isSafeInteger,
      },
      taskType: {
        type: String,
        enum: STUDENT_TASK_TYPES,
        default: "assignment",
        required: true,
      },
      difficulty: {
        type: String,
        enum: STUDENT_TASK_DIFFICULTIES,
        default: "beginner",
        required: true,
      },
      topic: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200,
      },
      learningObjectives: {
        type: [String],
        default: [],
        validate: {
          validator: (values: string[]) =>
            values.length <=
              STUDENT_TASK_MAX_OBJECTIVES &&
            values.every(
              (value) =>
                typeof value === "string" &&
                value.trim().length > 0 &&
                value.length <= 500,
            ),
          message:
            "Invalid learning objectives.",
        },
      },
      resources: {
        type: [studentTaskResourceSchema],
        default: [],
        validate: {
          validator: (values: unknown[]) =>
            values.length <=
            STUDENT_TASK_MAX_RESOURCES,
          message:
            "Resource limit exceeded.",
        },
      },
      expectedOutcome: {
        type: String,
        trim: true,
        maxlength: 5000,
        default: "",
      },
      estimatedMinutes: {
        type: Number,
        required: true,
        default: 60,
        min: 1,
        max: STUDENT_TASK_MAX_ESTIMATED_MINUTES,
        validate: Number.isSafeInteger,
      },
      maximumPoints: {
        type: Number,
        required: true,
        default: 100,
        min: 1,
        max: STUDENT_TASK_MAX_POINTS,
        validate: Number.isSafeInteger,
      },
      passingPoints: {
        type: Number,
        required: true,
        default: 40,
        min: 1,
        max: STUDENT_TASK_MAX_POINTS,
        validate: Number.isSafeInteger,
      },
      evaluationRubric: {
        type: [studentTaskRubricSchema],
        default: [],
        validate: {
          validator: (values: unknown[]) =>
            values.length <= 20,
          message:
            "Evaluation rubric limit exceeded.",
        },
      },
      submissionType: {
        type: String,
        enum: STUDENT_TASK_SUBMISSION_TYPES,
        default: "text",
        required: true,
      },
      submissionRequired: {
        type: Boolean,
        default: true,
        required: true,
      },
      reviewRequired: {
        type: Boolean,
        default: true,
        required: true,
      },
      requiredForCompletion: {
        type: Boolean,
        default: true,
        required: true,
      },
      allowResubmission: {
        type: Boolean,
        default: true,
      },
      maximumAttempts: {
        type: Number,
        default: 3,
        min: 1,
        max: 10,
        validate: Number.isSafeInteger,
      },
      allowLateSubmission: {
        type: Boolean,
        default: false,
      },
      submissionWindowDays: {
        type: Number,
        required: true,
        default: 1,
        min: 1,
        max: 180,
        validate: Number.isSafeInteger,
      },
      status: {
        type: String,
        enum: STUDENT_TASK_STATUSES,
        default: "draft",
        required: true,
      },
      createdBy: {
        type: String,
        required: true,
        immutable: true,
        trim: true,
        maxlength: 128,
      },
      createdByRole: {
        type: String,
        enum: STUDENT_TASK_ACTOR_ROLES,
        required: true,
        immutable: true,
      },
      updatedBy: {
        type: String,
        required: true,
        trim: true,
        maxlength: 128,
      },
      updatedByRole: {
        type: String,
        enum: STUDENT_TASK_ACTOR_ROLES,
        required: true,
      },
      publishedBy: {
        type: String,
        trim: true,
        maxlength: 128,
        default: "",
      },
      publishedByRole: {
        type: String,
        enum: [
          "",
          ...STUDENT_TASK_ACTOR_ROLES,
        ],
        default: "",
      },
      publishedAt: {
        type: Date,
        default: null,
      },
      archivedBy: {
        type: String,
        trim: true,
        maxlength: 128,
        default: "",
      },
      archivedAt: {
        type: Date,
        default: null,
      },
      archiveReason: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: "",
      },
      schemaVersion: {
        type: Number,
        default: 1,
        required: true,
        min: 1,
        validate: Number.isSafeInteger,
      },
      auditHistory: {
        type: [studentTaskAuditSchema],
        default: [],
        select: false,
        validate: {
          validator: (values: unknown[]) =>
            values.length <=
            STUDENT_TASK_MAX_AUDIT_RECORDS,
          message:
            "Audit history limit exceeded.",
        },
      },
    },
    {
      collection: STUDENT_TASK_COLLECTION,
      timestamps: true,
      strict: "throw",
      strictQuery: "throw",
      optimisticConcurrency: true,
      versionKey: "__v",
      autoIndex:
        process.env.NODE_ENV !== "production",
      minimize: false,
    },
  );
studentTaskSchema.set("toJSON", { transform(_document, value) { delete (value as Record<string, unknown>).auditHistory; delete (value as Record<string, unknown>).instructionPdf; return value; } });
studentTaskSchema.index(
  { domainKey: 1, dayNumber: 1 },
  { unique: true, name: "unique_shared_frontend_day", partialFilterExpression: { workspaceMode: "frontend" } },
);
studentTaskSchema.index(
  {
    domainKey: 1,
    planCode: 1,
    dayNumber: 1,
    sequence: 1,
  },
  {
    unique: true,
    name: "unique_domain_plan_day_sequence",
  },
);
studentTaskSchema.index(
  {
    domainKey: 1,
    planCode: 1,
    status: 1,
    dayNumber: 1,
    sequence: 1,
  },
  {
    name: "student_daily_task_lookup",
  },
);
studentTaskSchema.index(
  {
    status: 1,
    updatedAt: -1,
    _id: -1,
  },
  {
    name: "admin_task_directory",
  },
);
studentTaskSchema.index(
  {
    createdBy: 1,
    createdAt: -1,
  },
  {
    name: "task_creator_history",
  },
);
studentTaskSchema.index(
  {
    title: "text",
    topic: "text",
    domain: "text",
  },
  {
    name: "student_task_search",
    weights: {
      title: 10,
      topic: 5,
      domain: 3,
    },
  },
);
studentTaskSchema.pre(
  "validate",
  function () {
    const plan = getStudentTaskPlan(
      this.planCode,
    );
    if (!plan) {
      this.invalidate(
        "planCode",
        "Invalid internship plan.",
      );
      return;
    }
    if (this.isNew) {
      this.domain = normalizeDomain(
        this.domain,
      );
      this.domainKey =
        normalizeStudentTaskDomain(
          this.domain,
        );
    }
    if (
      !this.domain ||
      this.domainKey !==
        normalizeStudentTaskDomain(
          this.domain,
        )
    ) {
      this.invalidate(
        "domainKey",
        "Invalid internship domain.",
      );
    }
    if (
      this.durationDays !==
      plan.durationDays
    ) {
      this.invalidate(
        "durationDays",
        "Duration must match the selected plan.",
      );
    }
    if (
      !validInteger(
        this.dayNumber,
        1,
        plan.durationDays,
      )
    ) {
      this.invalidate(
        "dayNumber",
        "Task day exceeds internship duration.",
      );
    }
    if (
      this.passingPoints >
      this.maximumPoints
    ) {
      this.invalidate(
        "passingPoints",
        "Passing points cannot exceed maximum points.",
      );
    }
    if (
      this.dayNumber +
        this.submissionWindowDays -
        1 >
      plan.durationDays
    ) {
      this.invalidate(
        "submissionWindowDays",
        "Submission window exceeds internship duration.",
      );
    }
    if (
      this.submissionRequired &&
      this.submissionType === "none"
    ) {
      this.invalidate(
        "submissionType",
        "A submission method is required.",
      );
    }
    if (
      !this.submissionRequired &&
      this.submissionType !== "none"
    ) {
      this.invalidate(
        "submissionType",
        "Submission type must be none.",
      );
    }
    if (
      !this.submissionRequired &&
      this.reviewRequired
    ) {
      this.invalidate(
        "reviewRequired",
        "Review requires a submission.",
      );
    }
    if (
      this.requiredForCompletion &&
      (
        !this.submissionRequired ||
        !this.reviewRequired
      )
    ) {
      this.invalidate(
        "requiredForCompletion",
        "Required tasks must have reviewed submissions.",
      );
    }
    if (
      !this.allowResubmission &&
      this.maximumAttempts !== 1
    ) {
      this.invalidate(
        "maximumAttempts",
        "Resubmission-disabled tasks allow one attempt.",
      );
    }
    if (
      (this.evaluationRubric ?? []).length > 0
    ) {
      const total =
        this.evaluationRubric.reduce(
          (sum, criterion) =>
            sum + (criterion?.maximumPoints ?? 0),
          0,
        );
      if (
        total !== this.maximumPoints
      ) {
        this.invalidate(
          "evaluationRubric",
          "Rubric points must match maximum points.",
        );
      }
    }
    const objectives = (this.learningObjectives ?? []).map(value => typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase() : "");
    if (new Set(objectives).size !== objectives.length) {
      this.invalidate("learningObjectives", "Duplicate learning objectives are not allowed.");
    }
    const resourceUrls = (this.resources ?? []).map(resource => { try { return new URL(resource.url).href; } catch { return resource?.url; } });
    if (new Set(resourceUrls).size !== resourceUrls.length) {
      this.invalidate("resources", "Duplicate resource URLs are not allowed.");
    }
    const criteria = (this.evaluationRubric ?? []).map(item => typeof item?.criterion === "string" ? item.criterion.normalize("NFKC").trim().toLowerCase() : "");
    if (new Set(criteria).size !== criteria.length) {
      this.invalidate("evaluationRubric", "Duplicate rubric criteria are not allowed.");
    }
    if (this.archivedAt && (!validDate(this.archivedAt) || this.archivedAt.getTime() > Date.now())) {
      this.invalidate("archivedAt", "Invalid archive timestamp.");
    }
    if (this.status !== "archived" && (this.archivedAt || this.archivedBy || this.archiveReason)) {
      this.invalidate("status", "Archive evidence requires archived status.");
    }
    if (this.status !== "published" && (this.publishedAt || this.publishedBy || this.publishedByRole)) {
      this.invalidate("status", "Publication evidence requires published status.");
    }
    if (this.workspaceMode !== "frontend" && this.submissionType === "frontend") {
      this.invalidate("submissionType", "Frontend submissions require the frontend workspace.");
    }
    if (this.workspaceMode === "frontend") {
      if (this.planCode !== "SIX_MONTHS" || this.sequence !== 1 ||
          this.submissionType !== "frontend" || !this.submissionRequired ||
          !this.reviewRequired || !this.requiredForCompletion ||
          !this.allowResubmission || !this.allowLateSubmission) {
        this.invalidate("workspaceMode", "Invalid shared frontend task configuration.");
      }
      if (this.status === "published" && !this.instructionPdf) {
        this.invalidate("instructionPdf", "A verified task PDF is required.");
      }
    }
    if (this.status === "published") {
      if (!this.topic?.trim()) this.invalidate("topic", "Published tasks require a topic.");
      if (this.submissionType === "file") {
        this.invalidate("submissionType", "File-only tasks require secure upload infrastructure.");
      }
      if (
        !this.publishedBy ||
        !this.publishedByRole ||
        !validDate(this.publishedAt) ||
        this.publishedAt.getTime() >
          Date.now()
      ) {
        this.invalidate(
          "publishedAt",
          "Publication evidence is required.",
        );
      }
      if (
        this.workspaceMode !== "frontend" && (this.learningObjectives ?? []).length === 0
      ) {
        this.invalidate(
          "learningObjectives",
          "Published tasks require learning objectives.",
        );
      }
      if (
        this.workspaceMode !== "frontend" && !this.expectedOutcome?.trim()
      ) {
        this.invalidate(
          "expectedOutcome",
          "Published tasks require an expected outcome.",
        );
      }
      if (
        this.workspaceMode !== "frontend" && this.reviewRequired &&
        (this.evaluationRubric ?? []).length === 0
      ) {
        this.invalidate(
          "evaluationRubric",
          "Reviewed tasks require an evaluation rubric.",
        );
      }
    }
    if (this.status === "archived") {
      if (
        !this.archivedBy ||
        !validDate(this.archivedAt) ||
        !this.archiveReason?.trim()
      ) {
        this.invalidate(
          "archivedAt",
          "Archive evidence is required.",
        );
      }
    }
  },
);
studentTaskSchema.pre(
  "save",
  function () {
    if (!authorizedTaskSaves.has(this)) {
      throw new StudentTaskModelError("DIRECT_TASK_SAVE_FORBIDDEN", "Use authorized task operations.", 405);
    }
    if (
      this.isNew &&
      this.status !== "draft"
    ) {
      throw new StudentTaskModelError(
        "INITIAL_TASK_STATUS_INVALID",
        "New tasks must be created as drafts.",
        409,
      );
    }
    if (
      !this.isNew &&
      !this.isSelected("auditHistory")
    ) {
      throw new StudentTaskModelError(
        "AUDIT_HISTORY_REQUIRED",
        "Load audit history before updating tasks.",
        409,
      );
    }
  },
);
function rejectDirectMutation(): never {
  throw new StudentTaskModelError(
    "DIRECT_TASK_MUTATION_FORBIDDEN",
    "Use authorized document-based task operations.",
    405,
  );
}
studentTaskSchema.pre(
  "updateOne",
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "updateMany",
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "findOneAndUpdate",
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "replaceOne",
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "findOneAndReplace",
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "deleteOne",
  {
    document: true,
    query: true,
  },
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "deleteMany",
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "findOneAndDelete",
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "insertMany",
  rejectDirectMutation,
);
studentTaskSchema.pre(
  "bulkWrite",
  rejectDirectMutation,
);
export type IStudentTask =
  InferSchemaType<
    typeof studentTaskSchema
  >;
export type StudentTaskDocument =
  HydratedDocument<IStudentTask>;
export type StudentTaskModel =
  Model<IStudentTask>;
export interface StudentTaskActor {
  id: string;
  role: StudentTaskActorRole;
  authenticated: boolean;
  active: boolean;
  mainAdminApproved: boolean;
  permissions: {
    internships?: boolean;
    manageInternshipTasks?: boolean;
    settings?: boolean;
  };
}
export interface StudentTaskEnrollment {
  studentId: string;
  internId: string;
  domain: string;
  planCode: StudentTaskPlanCode;
  durationDays: number;
  internshipStartedAt: Date;
  internshipEndsAt: Date;
  internshipStatus: string;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
  dashboardAccountLocked: boolean;
  mainAdminApproved: boolean;
  assessmentPassed: boolean;
  paymentVerified: boolean;
  paymentReconciliationRequired: boolean;
  paymentRefundAmount: number;
  studentOperationsApproved: boolean;
  projectCurriculum?: "single-final-v1" | "domain-curriculum-v2";
}
export interface CreateStudentTaskInput {
  workspaceMode?: "legacy" | "frontend";
  starterCode?: { html: string; css: string; javascript: string };
  instructionPdf?: { storageKey: string; fileName: string; sizeBytes: number; sha256: string };
  title: string;
  description: string;
  instructions: string;
  domain: string;
  planCode: StudentTaskPlanCode;
  dayNumber: number;
  sequence?: number;
  topic: string;
  taskType?: StudentTaskType;
  difficulty?: StudentTaskDifficulty;
  learningObjectives?: string[];
  resources?: Array<{
    title: string;
    type:
      (typeof STUDENT_TASK_RESOURCE_TYPES)[number];
    url: string;
    description?: string;
    order?: number;
  }>;
  expectedOutcome?: string;
  estimatedMinutes?: number;
  maximumPoints?: number;
  passingPoints?: number;
  evaluationRubric?: Array<{
    criterion: string;
    description: string;
    maximumPoints: number;
  }>;
  submissionType?:
    (typeof STUDENT_TASK_SUBMISSION_TYPES)[number];
  submissionRequired?: boolean;
  reviewRequired?: boolean;
  requiredForCompletion?: boolean;
  allowResubmission?: boolean;
  maximumAttempts?: number;
  allowLateSubmission?: boolean;
  submissionWindowDays?: number;
}
export type UpdateStudentTaskInput =
  Partial<
    Omit<
      CreateStudentTaskInput,
      | "domain"
      | "planCode"
      | "dayNumber"
      | "sequence"
      | "workspaceMode"
    >
  >;
export type StudentTaskAccessResult = {
  allowed: boolean;
  reason: string | null;
  currentDay: number | null;
  unlocked: boolean;
  canSubmit: boolean;
  unlockAt: string | null;
  dueAt: string | null;
  overdue: boolean;
};
export const STUDENT_TASK_ADMIN_SELECT =
  "+auditHistory +instructionPdf +starterCode";
export const STUDENT_TASK_STUDENT_SELECT =
  [
    "workspaceMode",
    "taskId",
    "title",
    "description",
    "instructions",
    "domain",
    "domainKey",
    "planCode",
    "durationDays",
    "dayNumber",
    "sequence",
    "taskType",
    "difficulty",
    "topic",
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
    "status",
    "publishedAt",
    "updatedAt",
  ].join(" ");
export function assertStudentTaskActor(
  actor: StudentTaskActor,
  publication = false,
): void {
  if (
    !actor ||
    actor.authenticated !== true ||
    actor.active !== true ||
    typeof actor.id !== "string" ||
    actor.id !== cleanString(actor.id, 128) ||
    !actor.id || !/^[a-f0-9]{24}$/i.test(actor.id)
  ) {
    throw new StudentTaskModelError(
      "ADMIN_AUTHENTICATION_REQUIRED",
      "An authenticated active administrator is required.",
      401,
    );
  }
  if (
    actor.role === "Main Admin"
  ) {
    return;
  }
  if (
    actor.role !==
      "Student Operations Admin" ||
    actor.mainAdminApproved !== true
  ) {
    throw new StudentTaskModelError(
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Main Admin approval is required.",
      403,
    );
  }
  if (
    actor.permissions?.internships !== true ||
    actor.permissions
      ?.manageInternshipTasks !== true
  ) {
    throw new StudentTaskModelError(
      "TASK_PERMISSION_REQUIRED",
      "Internship task management permission is required.",
      403,
    );
  }
  if (
    publication &&
    actor.permissions?.settings !== true
  ) {
    throw new StudentTaskModelError(
      "TASK_PUBLICATION_PERMISSION_REQUIRED",
      "Task publication requires additional authorization.",
      403,
    );
  }
}
function appendTaskAudit(
  task: StudentTaskDocument,
  actor: StudentTaskActor,
  action: StudentTaskAuditAction,
  previousStatus: string,
  reason = "",
): void {
  task.auditHistory.push({
    action,
    actorId: actor.id,
    actorRole: actor.role,
    reason: cleanString(reason, 1000),
    previousStatus,
    nextStatus: task.status,
    occurredAt: new Date(),
  });
  if (
    task.auditHistory.length >
    STUDENT_TASK_MAX_AUDIT_RECORDS
  ) {
    task.auditHistory.splice(
      0,
      task.auditHistory.length -
        STUDENT_TASK_MAX_AUDIT_RECORDS,
    );
  }
}
const EDITABLE_TASK_FIELDS = [
  "starterCode",
  "instructionPdf",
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
function assertAllowedFields(
  input: object,
  allowedFields: readonly string[],
): void {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new StudentTaskModelError(
      "INVALID_TASK_INPUT",
      "Task input must be an object.",
    );
  }
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new StudentTaskModelError("INVALID_TASK_INPUT", "Task input must be a plain object.");
  }
  const allowed = new Set(allowedFields);
  for (const field of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, field);
    if (typeof field !== "string" || !descriptor || !("value" in descriptor) || !descriptor.enumerable || descriptor.value === undefined || !allowed.has(field)) {
      throw new StudentTaskModelError(
        "UNSUPPORTED_TASK_FIELD",
        `Unsupported task field: ${String(field)}`,
      );
    }
  }
}
function assertTaskVersion(
  task: StudentTaskDocument,
  expectedVersion: number,
): void {
  if (
    !Number.isSafeInteger(
      expectedVersion,
    ) ||
    expectedVersion < 0 ||
    Number(task.get("__v")) !==
      expectedVersion
  ) {
    throw new StudentTaskModelError(
      "TASK_VERSION_CONFLICT",
      "Task has changed. Refresh before updating.",
      409,
    );
  }
}
export function getStudentTaskModel(
  connection: Connection =
    mongoose.connection,
): StudentTaskModel {
  const existing =
    connection.models[
      STUDENT_TASK_MODEL_NAME
    ] as StudentTaskModel | undefined;
  return (
    existing ??
    connection.model<IStudentTask>(
      STUDENT_TASK_MODEL_NAME,
      studentTaskSchema,
      STUDENT_TASK_COLLECTION,
    )
  );
}
const taskIndexPromises =
  new WeakMap<
    Connection,
    Promise<void>
  >();
export async function ensureStudentTaskIndexes(
  connection: Connection,
): Promise<void> {
  if (connection.readyState !== 1) {
    throw new StudentTaskModelError(
      "TASK_DATABASE_UNAVAILABLE",
      "Task database is unavailable.",
      503,
    );
  }
  const existing =
    taskIndexPromises.get(connection);
  if (existing) {
    return existing;
  }
  const model =
    getStudentTaskModel(connection);
  const promise = model
    .createIndexes()
    .then(() => undefined)
    .catch(() => {
      taskIndexPromises.delete(
        connection,
      );
      throw new StudentTaskModelError(
        "TASK_INDEX_INITIALIZATION_FAILED",
        "Task indexes require verification.",
        503,
      );
    });
  taskIndexPromises.set(
    connection,
    promise,
  );
  return promise;
}
async function saveStudentTask(
  task: StudentTaskDocument,
): Promise<StudentTaskDocument> {
  try {
    authorizedTaskSaves.add(task);
    return await task.save({ validateBeforeSave: true });
  } catch (error) {
    if (
      error instanceof
      mongoose.Error.VersionError
    ) {
      throw new StudentTaskModelError(
        "TASK_VERSION_CONFLICT",
        "Task was modified concurrently.",
        409,
      );
    }
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === 11000
    ) {
      throw new StudentTaskModelError(
        "DUPLICATE_TASK_SLOT",
        "A task already occupies this domain, plan, day and sequence.",
        409,
      );
    }
    throw error;
  } finally {
    authorizedTaskSaves.delete(task);
  }
}
export async function createStudentTask(
  connection: Connection,
  actor: StudentTaskActor,
  input: CreateStudentTaskInput,
): Promise<StudentTaskDocument> {
  assertStudentTaskActor(actor);
  assertAllowedFields(input, [
    ...EDITABLE_TASK_FIELDS,
    "domain",
    "planCode",
    "dayNumber",
    "sequence",
    "workspaceMode",
  ]);
  if (input.workspaceMode !== undefined && input.workspaceMode !== "legacy" && input.workspaceMode !== "frontend") {
    throw new StudentTaskModelError("INVALID_WORKSPACE_MODE", "Invalid task workspace.");
  }
  const plan = getStudentTaskPlan(
    input.workspaceMode === "frontend" ? "SIX_MONTHS" : input.planCode,
  );
  if (!plan) {
    throw new StudentTaskModelError(
      "INVALID_TASK_PLAN",
      "Select a valid internship plan.",
    );
  }
  if (
    !validInteger(
      input.dayNumber,
      1,
      plan.durationDays,
    )
  ) {
    throw new StudentTaskModelError(
      "INVALID_TASK_DAY",
      "Task day must be within the selected internship plan.",
    );
  }
  const domain = normalizeDomain(
    input.domain,
  );
  if (!domain || typeof input.domain !== "string" || input.domain.normalize("NFKC").trim().length > 160) {
    throw new StudentTaskModelError(
      "TASK_DOMAIN_REQUIRED",
      "Internship domain is required.",
    );
  }
  await ensureStudentTaskIndexes(
    connection,
  );
  const model =
    getStudentTaskModel(connection);
  const task = new model({
    ...input,
    workspaceMode: input.workspaceMode ?? "legacy",
    ...(input.workspaceMode === "frontend" ? {
      sequence: 1,
      submissionType: "frontend",
      submissionRequired: true,
      reviewRequired: true,
      requiredForCompletion: true,
      allowResubmission: true,
      allowLateSubmission: true,
      submissionWindowDays: 1,
    } : {}),
    taskId: createTaskId(),
    domain,
    domainKey:
      normalizeStudentTaskDomain(domain),
    planCode: plan.code,
    durationDays: plan.durationDays,
    sequence: input.workspaceMode === "frontend" ? 1 : input.sequence ?? 1,
    status: "draft",
    createdBy: actor.id,
    createdByRole: actor.role,
    updatedBy: actor.id,
    updatedByRole: actor.role,
    auditHistory: [],
  });
  appendTaskAudit(
    task,
    actor,
    "created",
    "",
  );
  return saveStudentTask(task);
}
async function loadTaskForMutation(
  connection: Connection,
  taskId: string,
): Promise<StudentTaskDocument> {
  const identifier = cleanString(
    taskId,
    100,
  );
  if (!identifier || identifier !== taskId) {
    throw new StudentTaskModelError(
      "INVALID_TASK_ID",
      "A valid task identifier is required.",
    );
  }
  if (connection.readyState !== 1) {
    throw new StudentTaskModelError("TASK_DATABASE_UNAVAILABLE", "Task database is unavailable.", 503);
  }
  const model = getStudentTaskModel(connection);
  const task = await model
    .findOne({
      taskId: identifier,
    })
    .select(STUDENT_TASK_ADMIN_SELECT)
    .maxTimeMS(8000)
    .exec();
  if (!task) {
    throw new StudentTaskModelError(
      "TASK_NOT_FOUND",
      "Task was not found.",
      404,
    );
  }
  return task;
}
export async function updateStudentTask(
  connection: Connection,
  actor: StudentTaskActor,
  taskId: string,
  expectedVersion: number,
  input: UpdateStudentTaskInput,
): Promise<StudentTaskDocument> {
  assertStudentTaskActor(actor);
  assertAllowedFields(
    input,
    EDITABLE_TASK_FIELDS,
  );
  if (
    Object.keys(input).length === 0
  ) {
    throw new StudentTaskModelError(
      "EMPTY_TASK_UPDATE",
      "At least one editable field is required.",
    );
  }
  const task =
    await loadTaskForMutation(
      connection,
      taskId,
    );
  assertTaskVersion(
    task,
    expectedVersion,
  );
  if (task.status !== "draft") {
    throw new StudentTaskModelError(
      "TASK_EDIT_RESTRICTED",
      "Only draft tasks can be edited.",
      409,
    );
  }
  for (
    const field of EDITABLE_TASK_FIELDS
  ) {
    if (
      Object.prototype.hasOwnProperty.call(
        input,
        field,
      )
    ) {
      task.set(field, input[field]);
    }
  }
  task.updatedBy = actor.id;
  task.updatedByRole = actor.role;
  appendTaskAudit(
    task,
    actor,
    "updated",
    "draft",
  );
  return saveStudentTask(task);
}
export async function publishStudentTask(
  connection: Connection,
  actor: StudentTaskActor,
  taskId: string,
  expectedVersion: number,
): Promise<StudentTaskDocument> {
  assertStudentTaskActor(
    actor,
    true,
  );
  await ensureStudentTaskIndexes(
    connection,
  );
  const task =
    await loadTaskForMutation(
      connection,
      taskId,
    );
  assertTaskVersion(
    task,
    expectedVersion,
  );
  if (task.status !== "draft") {
    throw new StudentTaskModelError(
      "TASK_PUBLICATION_CONFLICT",
      "Only draft tasks can be published.",
      409,
    );
  }
  task.status = "published";
  task.publishedBy = actor.id;
  task.publishedByRole = actor.role;
  task.publishedAt = new Date();
  task.updatedBy = actor.id;
  task.updatedByRole = actor.role;
  appendTaskAudit(
    task,
    actor,
    "published",
    "draft",
  );
  return saveStudentTask(task);
}
export async function archiveStudentTask(
  connection: Connection,
  actor: StudentTaskActor,
  taskId: string,
  expectedVersion: number,
  reason: string,
): Promise<StudentTaskDocument> {
  assertStudentTaskActor(
    actor,
    true,
  );
  const archiveReason = cleanString(
    reason,
    1000,
  );
  if (
    archiveReason.length < 5 || typeof reason !== "string" || reason.normalize("NFKC").trim().length > 1000
  ) {
    throw new StudentTaskModelError(
      "ARCHIVE_REASON_REQUIRED",
      "A valid archive reason is required.",
    );
  }
  const task =
    await loadTaskForMutation(
      connection,
      taskId,
    );
  assertTaskVersion(
    task,
    expectedVersion,
  );
  if (task.status !== "draft") {
    throw new StudentTaskModelError(
      "TASK_ARCHIVE_RESTRICTED",
      "Published tasks require assignment and submission reconciliation before archival.",
      409,
    );
  }
  task.status = "archived";
  task.archivedBy = actor.id;
  task.archivedAt = new Date();
  task.archiveReason = archiveReason;
  task.updatedBy = actor.id;
  task.updatedByRole = actor.role;
  appendTaskAudit(
    task,
    actor,
    "archived",
    "draft",
    archiveReason,
  );
  return saveStudentTask(task);
}
const DAY_MS = 86_400_000;
export function getStudentTaskCurrentDay(
  enrollment: StudentTaskEnrollment,
  now = new Date(),
): number | null {
  if (!enrollment) return null;
  const plan = getStudentTaskPlan(
    enrollment.planCode,
  );
  if (
    !plan ||
    enrollment.planCode !== plan.code ||
    !validDate(now) ||
    !validDate(
      enrollment.internshipStartedAt,
    ) ||
    !validDate(
      enrollment.internshipEndsAt,
    ) ||
    enrollment.durationDays !==
      plan.durationDays
  ) {
    return null;
  }
  const start =
    enrollment.internshipStartedAt.getTime();
  const end =
    enrollment.internshipEndsAt.getTime();
  if (
    end - start !==
    plan.durationDays * DAY_MS
  ) {
    return null;
  }
  if (now.getTime() < start) {
    return null;
  }
  return Math.min(
    plan.durationDays,
    Math.floor(
      (now.getTime() - start) /
        DAY_MS,
    ) + 1,
  );
}
export function assertStudentTaskEnrollment(
  enrollment: StudentTaskEnrollment,
  now = new Date(),
): void {
  if (
    !enrollment ||
    typeof enrollment.studentId !== "string" ||
    !/^[a-fA-F0-9]{24}$/.test(enrollment.studentId) ||
    typeof enrollment.internId !== "string" ||
    !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(enrollment.internId) ||
    typeof enrollment.domain !== "string" ||
    enrollment.domain.normalize("NFKC").trim().length > 160 ||
    !normalizeStudentTaskDomain(enrollment.domain)
  ) {
    throw new StudentTaskModelError(
      "INVALID_STUDENT_ENROLLMENT",
      "Student enrollment identity is incomplete.",
      403,
    );
  }
  if (
    enrollment.mainAdminApproved !== true ||
    enrollment.assessmentPassed !== true ||
    enrollment.paymentVerified !== true ||
    enrollment.studentOperationsApproved !==
      true
  ) {
    throw new StudentTaskModelError(
      "ENROLLMENT_APPROVAL_REQUIRED",
      "Verified internship approval is required.",
      403,
    );
  }
  if (
    enrollment.paymentReconciliationRequired !==
      false ||
    enrollment.paymentRefundAmount !== 0
  ) {
    throw new StudentTaskModelError(
      "ENROLLMENT_PAYMENT_RESTRICTED",
      "Internship payment requires verification.",
      403,
    );
  }
  if (
    enrollment.dashboardStatus !== enrollment.internshipStatus ||
    enrollment.dashboardLoginEnabled !== true ||
    enrollment.dashboardAccountLocked !==
      false ||
    !["active", "completed"].includes(
      enrollment.dashboardStatus,
    ) ||
    !["active", "completed"].includes(
      enrollment.internshipStatus,
    )
  ) {
    throw new StudentTaskModelError(
      "STUDENT_WORKSPACE_RESTRICTED",
      "Student workspace access is restricted.",
      403,
    );
  }
  if (
    getStudentTaskCurrentDay(
      enrollment,
      now,
    ) === null
  ) {
    throw new StudentTaskModelError(
      "INVALID_INTERNSHIP_PERIOD",
      "Internship period is invalid or has not started.",
      409,
    );
  }
  if (
    enrollment.internshipStatus ===
      "active" &&
    now.getTime() >=
      enrollment.internshipEndsAt.getTime()
  ) {
    throw new StudentTaskModelError(
      "INTERNSHIP_EXPIRED",
      "Internship access period has ended.",
      403,
    );
  }
}
export function evaluateStudentTaskAccess(
  task: IStudentTask,
  enrollment: StudentTaskEnrollment,
  now = new Date(),
): StudentTaskAccessResult {
  const denied = (
    reason: string,
  ): StudentTaskAccessResult => ({
    allowed: false,
    reason,
    currentDay: null,
    unlocked: false,
    canSubmit: false,
    unlockAt: null,
    dueAt: null,
    overdue: false,
  });
  try {
    assertStudentTaskEnrollment(
      enrollment,
      now,
    );
  } catch (error) {
    return denied(
      error instanceof StudentTaskModelError
        ? error.code
        : "ENROLLMENT_RESTRICTED",
    );
  }
  if (
    !task ||
    (task.workspaceMode != null && task.workspaceMode !== "legacy" && task.workspaceMode !== "frontend") ||
    task.status !== "published" ||
    !validDate(task.publishedAt) ||
    task.publishedAt.getTime() >
      now.getTime()
  ) {
    return denied(
      "TASK_NOT_PUBLISHED",
    );
  }
  if (
    task.domainKey !== normalizeStudentTaskDomain(task.domain) ||
    task.domainKey !==
      normalizeStudentTaskDomain(
        enrollment.domain,
      ) ||
    (task.workspaceMode !== "frontend" && (task.planCode !== enrollment.planCode || task.durationDays !== enrollment.durationDays))
  ) {
    return denied(
      "TASK_ENROLLMENT_MISMATCH",
    );
  }
  if (
    !validInteger(
      task.dayNumber,
      1,
      enrollment.durationDays,
    ) ||
    !validInteger(
      task.submissionWindowDays,
      1,
      enrollment.durationDays -
        task.dayNumber +
        1,
    )
  ) {
    return denied(
      "INVALID_TASK_SCHEDULE",
    );
  }
  const currentDay =
    getStudentTaskCurrentDay(
      enrollment,
      now,
    );
  const start =
    enrollment.internshipStartedAt.getTime();
  const end =
    enrollment.internshipEndsAt.getTime();
  if (task.workspaceMode === "frontend" && (task.planCode !== "SIX_MONTHS" || task.durationDays !== 180 || task.sequence !== 1 || task.submissionType !== "frontend" || task.submissionRequired !== true || task.reviewRequired !== true || task.requiredForCompletion !== true)) {
    return denied("INVALID_SHARED_TASK_CONFIGURATION");
  }
  const scheduledUnlock =
    start +
    (task.dayNumber - 1) * DAY_MS;
  const unlockTime = Math.max(
    scheduledUnlock,
    task.publishedAt.getTime(),
  );
  if (unlockTime >= end) {
    return denied("TASK_OUTSIDE_ENROLLMENT");
  }
  const dueTime = task.workspaceMode === "frontend" ? end : Math.min(
    end,
    unlockTime +
      task.submissionWindowDays *
        DAY_MS,
  );
  const unlocked =
    now.getTime() >= unlockTime;
  const overdue =
    now.getTime() >= dueTime;
  const active =
    enrollment.internshipStatus ===
      "active" &&
    enrollment.dashboardStatus ===
      "active" &&
    now.getTime() < end;
  const canSubmit =
    active &&
    unlocked &&
    task.submissionRequired === true &&
    STUDENT_TASK_SUBMISSION_TYPES.includes(task.submissionType as (typeof STUDENT_TASK_SUBMISSION_TYPES)[number]) &&
    task.submissionType !== "none" &&
    task.submissionType !== "file" &&
    (
      !overdue ||
      task.allowLateSubmission === true
    );
  return {
    allowed: unlocked,
    reason: unlocked
      ? null
      : "TASK_NOT_UNLOCKED",
    currentDay,
    unlocked,
    canSubmit,
    unlockAt:
      new Date(unlockTime).toISOString(),
    dueAt:
      new Date(dueTime).toISOString(),
    overdue,
  };
}
export function serializeStudentTask(
  task: IStudentTask,
  enrollment: StudentTaskEnrollment,
  now = new Date(),
) {
  const access =
    evaluateStudentTaskAccess(
      task,
      enrollment,
      now,
    );
  if (!access.allowed) {
    return null;
  }
  return {
    id: task.taskId,
    taskId: task.taskId,
    title: task.title,
    description: task.description,
    instructions: task.instructions,
    domain: task.domain,
    workspaceMode: task.workspaceMode ?? "legacy",
    planCode: task.workspaceMode === "frontend" ? enrollment.planCode : task.planCode,
    durationDays: task.workspaceMode === "frontend" ? enrollment.durationDays : task.durationDays,
    dayNumber: task.dayNumber,
    sequence: task.sequence,
    taskType: task.taskType,
    difficulty: task.difficulty,
    topic: task.topic,
    learningObjectives:
      task.learningObjectives,
    resources: (task.resources ?? []).map(
      (resource) => ({
        title: resource.title,
        type: resource.type,
        url: resource.url,
        description:
          resource.description,
        order: resource.order,
      }),
    ),
    expectedOutcome:
      task.expectedOutcome,
    estimatedMinutes:
      task.estimatedMinutes,
    maximumPoints:
      task.maximumPoints,
    passingPoints:
      task.passingPoints,
    evaluationRubric:
      (task.evaluationRubric ?? []).map(
        (criterion) => ({
          criterion:
            criterion.criterion,
          description:
            criterion.description,
          maximumPoints:
            criterion.maximumPoints,
        }),
      ),
    submissionType:
      task.submissionType,
    submissionWindowDays: task.submissionWindowDays,
    submissionRequired:
      task.submissionRequired,
    reviewRequired:
      task.reviewRequired,
    requiredForCompletion:
      task.requiredForCompletion,
    allowResubmission:
      task.allowResubmission,
    maximumAttempts:
      task.maximumAttempts,
    allowLateSubmission:
      task.allowLateSubmission,
    publicationStatus:
      task.status,
    status: "available",
    publishedAt:
      task.publishedAt,
    access,
    timeZone:
      STUDENT_TASK_TIME_ZONE,
  };
}
export interface StudentTaskListOptions {
  page?: number;
  limit?: number;
  dayNumber?: number;
}
export async function listAvailableStudentTasks(
  connection: Connection,
  enrollment: StudentTaskEnrollment,
  options: StudentTaskListOptions = {},
  now = new Date(),
) {
  assertStudentTaskEnrollment(
    enrollment,
    now,
  );
  const page = options.page ?? 1;
  const limit = options.limit ?? 20;
  if (
    !validInteger(page, 1, 10000) ||
    !validInteger(limit, 1, 100)
  ) {
    throw new StudentTaskModelError(
      "INVALID_TASK_PAGINATION",
      "Invalid task pagination.",
    );
  }
  const currentDay =
    getStudentTaskCurrentDay(
      enrollment,
      now,
    );
  if (currentDay === null) {
    throw new StudentTaskModelError(
      "INVALID_INTERNSHIP_DAY",
      "Current internship day is unavailable.",
      409,
    );
  }
  if (
    options.dayNumber !== undefined &&
    !validInteger(
      options.dayNumber,
      1,
      enrollment.durationDays,
    )
  ) {
    throw new StudentTaskModelError(
      "INVALID_TASK_DAY",
      "Invalid internship day.",
    );
  }
  if (
    options.dayNumber !== undefined &&
    options.dayNumber > currentDay
  ) {
    return {
      tasks: [],
      total: 0,
      page,
      limit,
      totalPages: 0,
      currentDay,
      generatedAt: now.toISOString(),
      durationDays: enrollment.durationDays,
      planCode: enrollment.planCode,
      timeZone: STUDENT_TASK_TIME_ZONE,
    };
  }
  if (connection.readyState !== 1) {
    throw new StudentTaskModelError("TASK_DATABASE_UNAVAILABLE", "Task database is unavailable.", 503);
  }
  const filter = {
    domainKey:
      normalizeStudentTaskDomain(
        enrollment.domain,
      ),
    $or: [
      { workspaceMode: "frontend" as const },
      { workspaceMode: { $ne: "frontend" as const }, planCode: enrollment.planCode, durationDays: enrollment.durationDays },
    ],
    status: "published" as const,
    publishedAt: {
      $ne: null,
      $lte: now,
      $lt: enrollment.internshipEndsAt,
    },
    dayNumber:
      options.dayNumber ??
      {
        $gte: 1,
        $lte: currentDay,
      },
  };
  const model =
    getStudentTaskModel(connection);
  const [records, total] =
    await Promise.all([
      model
        .find(filter)
        .select(
          `${STUDENT_TASK_STUDENT_SELECT} domainKey`,
        )
        .sort({
          dayNumber: 1,
          sequence: 1,
          _id: 1,
        })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .maxTimeMS(8000)
        .exec(),
      model
        .countDocuments(filter)
        .maxTimeMS(8000)
        .exec(),
    ]);
  const tasks = records
    .map((record) =>
      serializeStudentTask(
        record,
        enrollment,
        now,
      ),
    )
    .filter(
      (
        record,
      ): record is NonNullable<
        typeof record
      > => record !== null,
    );
  return {
    tasks,
    total,
    page,
    limit,
    totalPages:
      Math.ceil(total / limit),
    currentDay,
    durationDays:
      enrollment.durationDays,
    planCode:
      enrollment.planCode,
    generatedAt:
      now.toISOString(),
    timeZone:
      STUDENT_TASK_TIME_ZONE,
  };
}
const StudentTask =
  getStudentTaskModel();
export default StudentTask;
