import "server-only";
import { randomUUID, createHash } from "node:crypto";
import {
  Schema,
  type Connection,
  type InferSchemaType,
  type Model,
  Types,
} from "mongoose";
import { connectStudentDB } from "@/lib/student-db";
import { getCodingPlanCode } from "./CodingQuestion";
export const SUBMISSION_STATUSES = [
  "submitted",
  "queued",
  "running",
  "accepted",
  "wrong-answer",
  "compilation-error",
  "runtime-error",
  "time-limit-exceeded",
  "memory-limit-exceeded",
  "system-error",
  "under-review",
  "rejected",
] as const;
export const EVALUATION_STATUSES = [
  "pending",
  "running",
  "completed",
  "failed",
] as const;
export const SUBMISSION_LANGUAGES = [
  "JavaScript",
  "TypeScript",
  "Java",
  "Python",
  "C",
  "C++",
  "SQL",
] as const;
export type SubmissionStatus =
  (typeof SUBMISSION_STATUSES)[number];
export type EvaluationStatus =
  (typeof EVALUATION_STATUSES)[number];
export type SubmissionLanguage =
  (typeof SUBMISSION_LANGUAGES)[number];
const COLLECTION_NAME = "coding_submissions";
const MAX_CODE_LENGTH = 100000;
const MAX_OUTPUT_LENGTH = 20000;
const MAX_ERROR_LENGTH = 20000;
const MAX_REVIEW_LENGTH = 5000;
const MAX_TEST_RESULTS = 200;
const MAX_TEST_OUTPUT_LENGTH = 10000;
const testResultSchema = new Schema(
  {
    testCaseIndex: {
      type: Number,
      required: true,
      min: [0, "Test case index cannot be negative."],
      max: [10000, "Test case index is too large."],
      validate: {
        validator: Number.isInteger,
        message: "Test case index must be a whole number.",
      },
    },
    passed: {
      type: Boolean,
      required: true,
    },
    isHidden: {
      type: Boolean,
      default: true,
    },
    pointsAwarded: {
      type: Number,
      min: [0, "Awarded points cannot be negative."],
      max: [1000, "Awarded points cannot exceed 1000."],
      default: 0,
    },
    executionTimeMs: {
      type: Number,
      min: [0, "Execution time cannot be negative."],
      max: [3600000, "Execution time is too large."],
      default: 0,
    },
    memoryUsedKb: {
      type: Number,
      min: [0, "Memory usage cannot be negative."],
      max: [1073741824, "Memory usage is too large."],
      default: 0,
    },
    actualOutput: {
      type: String,
      maxlength: [
        MAX_TEST_OUTPUT_LENGTH,
        "Actual output is too long.",
      ],
      default: "",
    },
    expectedOutput: {
      type: String,
      maxlength: [
        MAX_TEST_OUTPUT_LENGTH,
        "Expected output is too long.",
      ],
      default: "",
    },
    errorMessage: {
      type: String,
      maxlength: [
        MAX_ERROR_LENGTH,
        "Test error message is too long.",
      ],
      default: "",
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
  },
);
const codingSubmissionSchema = new Schema(
  {
    submissionId: {
      type: String,
      required: true,
      immutable: true,
      default: () => randomUUID(),
      maxlength: [100, "Submission ID is too long."],
    },
    idempotencyKey: {
      select: false,
      immutable: true,
      type: String,
      trim: true,
      maxlength: [
        128,
        "Idempotency key cannot exceed 128 characters.",
      ],
      default: function(this: { isNew?: boolean }) { return this.isNew ? "" : undefined; },
    },
    studentOperationsId: {
      immutable: true,
      type: String,
      required: [true, "Student Operations ID is required."],
      trim: true,
      maxlength: [
        100,
        "Student Operations ID cannot exceed 100 characters.",
      ],
      index: true,
    },
    mainStudentId: {
      immutable: true,
      type: String,
      required: [true, "Main Student ID is required."],
      trim: true,
      maxlength: [
        100,
        "Main Student ID cannot exceed 100 characters.",
      ],
    },
    studentId: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: [80, "Student ID cannot exceed 80 characters."],
      default: "",
    },
    dashboardStudentId: {
      immutable: true,
      type: String,
      required: [true, "Dashboard Student ID is required."],
      trim: true,
      uppercase: true,
      maxlength: [
        80,
        "Dashboard Student ID cannot exceed 80 characters.",
      ],
    },
    studentName: {
      type: String,
      required: [true, "Student name is required."],
      trim: true,
      minlength: [2, "Student name is too short."],
      maxlength: [
        120,
        "Student name cannot exceed 120 characters.",
      ],
    },
    studentEmail: {
      type: String,
      required: [true, "Student email is required."],
      trim: true,
      lowercase: true,
      maxlength: [
        254,
        "Student email cannot exceed 254 characters.",
      ],
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        "Enter a valid student email.",
      ],
    },
    questionId: {
      type: Schema.Types.ObjectId,
      ref: "CodingQuestion",
      required: [true, "Coding question reference is required."],
      immutable: true,
    },
    questionCode: {
      immutable: true,
      type: String,
      trim: true,
      uppercase: true,
      maxlength: [
        80,
        "Question code cannot exceed 80 characters.",
      ],
      default: function(this: { isNew?: boolean }) { return this.isNew ? "" : undefined; },
    },
    questionTitle: {
      immutable: true,
      type: String,
      required: [true, "Question title is required."],
      trim: true,
      maxlength: [
        180,
        "Question title cannot exceed 180 characters.",
      ],
    },
    track: {
      immutable: true,
      type: String,
      required: [true, "Internship track is required."],
      trim: true,
      maxlength: [
        150,
        "Internship track cannot exceed 150 characters.",
      ],
    },
    planCode: { type: String, enum: ["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"], required: true, immutable: true },
    durationDays: { type: Number, enum: [30, 90, 180], required: true, immutable: true },
    questionVersion: { type: Number, min: 1, validate: Number.isInteger, default: function(this: { isNew?: boolean }) { return this.isNew ? 1 : undefined; }, immutable: true },
    dayNumber: {
      immutable: true,
      type: Number,
      required: [true, "Question day number is required."],
      min: [1, "Day number must be at least 1."],
      max: [180, "Day number cannot exceed 180."],
      validate: {
        validator: Number.isInteger,
        message: "Day number must be a whole number.",
      },
    },
    attemptNumber: {
      immutable: true,
      type: Number,
      required: true,
      min: [1, "Attempt number must be at least 1."],
      max: [Number.MAX_SAFE_INTEGER, "Attempt number is too large."],
      default: function(this: { isNew?: boolean }) { return this.isNew ? 1 : undefined; },
      validate: {
        validator: Number.isInteger,
        message: "Attempt number must be a whole number.",
      },
    },
    language: {
      immutable: true,
      type: String,
      enum: {
        values: SUBMISSION_LANGUAGES,
        message: "Choose a supported programming language.",
      },
      required: true,
    },
    sourceCode: {
      select: false,
      immutable: true,
      type: String,
      required: [true, "Source code is required."],
      trim: false,
      minlength: [1, "Source code cannot be empty."],
      maxlength: [
        MAX_CODE_LENGTH,
        "Source code cannot exceed 100000 characters.",
      ],
    },
    sourceCodeHash: {
      select: false,
      immutable: true,
      type: String,
      trim: true,
      maxlength: [128, "Source code hash is too long."],
      default: function(this: { isNew?: boolean }) { return this.isNew ? "" : undefined; },
    },
    status: {
      type: String,
      enum: {
        values: SUBMISSION_STATUSES,
        message: "Choose a valid submission status.",
      },
      required: true,
      default: "submitted",
      index: true,
    },
    evaluationStatus: {
      type: String,
      enum: {
        values: EVALUATION_STATUSES,
        message: "Choose a valid evaluation status.",
      },
      required: true,
      default: "pending",
      index: true,
    },
    totalTestCases: {
      type: Number,
      min: [0, "Total test cases cannot be negative."],
      max: [MAX_TEST_RESULTS, "Too many test cases."],
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: "Total test cases must be a whole number.",
      },
    },
    passedTestCases: {
      type: Number,
      min: [0, "Passed test cases cannot be negative."],
      max: [MAX_TEST_RESULTS, "Too many passed test cases."],
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: "Passed test cases must be a whole number.",
      },
    },
    failedTestCases: {
      type: Number,
      min: [0, "Failed test cases cannot be negative."],
      max: [MAX_TEST_RESULTS, "Too many failed test cases."],
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: "Failed test cases must be a whole number.",
      },
    },
    score: {
      type: Number,
      min: [0, "Score cannot be negative."],
      max: [100000, "Score is too large."],
      default: 0,
    },
    maxScore: {
      type: Number,
      min: [0, "Maximum score cannot be negative."],
      max: [100000, "Maximum score is too large."],
      default: 0,
    },
    scorePercentage: {
      type: Number,
      min: [0, "Score percentage cannot be negative."],
      max: [100, "Score percentage cannot exceed 100."],
      default: 0,
    },
    executionTimeMs: {
      type: Number,
      min: [0, "Execution time cannot be negative."],
      max: [3600000, "Execution time is too large."],
      default: 0,
    },
    memoryUsedKb: {
      type: Number,
      min: [0, "Memory usage cannot be negative."],
      max: [1073741824, "Memory usage is too large."],
      default: 0,
    },
    compileOutput: {
      select: false,
      type: String,
      maxlength: [
        MAX_OUTPUT_LENGTH,
        "Compile output is too long.",
      ],
      default: "",
    },
    runtimeOutput: {
      select: false,
      type: String,
      maxlength: [
        MAX_OUTPUT_LENGTH,
        "Runtime output is too long.",
      ],
      default: "",
    },
    errorMessage: {
      select: false,
      type: String,
      maxlength: [
        MAX_ERROR_LENGTH,
        "Error message is too long.",
      ],
      default: "",
    },
    testResults: {
      select: false,
      type: [testResultSchema],
      default: [],
      validate: {
        validator: (value: unknown[]) =>
          Array.isArray(value) &&
          value.length <= MAX_TEST_RESULTS,
        message: `A submission cannot contain more than ${MAX_TEST_RESULTS} test results.`,
      },
    },
    submittedAt: {
      type: Date,
      required: true,
      default: Date.now,
      immutable: true,
    },
    evaluationRunId: {
      type: String,
      select: false,
      maxlength: 128,
      default: "",
    },
    evaluationStartedAt: {
      type: Date,
      default: null,
    },
    evaluatedAt: {
      type: Date,
      default: null,
    },
    lastExecutionAt: {
      type: Date,
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    reviewedBy: {
      type: String,
      trim: true,
      maxlength: [
        100,
        "Reviewer ID cannot exceed 100 characters.",
      ],
      default: "",
    },
    reviewStatus: {
      type: String,
      enum: {
        values: ["not-reviewed", "approved", "rework", "rejected"],
        message: "Choose a valid review status.",
      },
      default: "not-reviewed",
    },
    reviewNotes: {
      type: String,
      trim: true,
      maxlength: [
        MAX_REVIEW_LENGTH,
        "Review notes cannot exceed 5000 characters.",
      ],
      default: "",
    },
    isLatestAttempt: {
      type: Boolean,
      default: true,
      index: true,
    },
    isPractice: {
      immutable: true,
      type: Boolean,
      default: function(this: { isNew?: boolean }) { return this.isNew ? false : undefined; },
    },
    metadata: {
      select: false,
      type: Schema.Types.Mixed,
      default: undefined,
    },
  },
  {
    timestamps: true,
    collection: COLLECTION_NAME,
    strict: "throw",
    strictQuery: "throw",
    versionKey: "__v",
    minimize: true,
    optimisticConcurrency: true,
    autoIndex: process.env.NODE_ENV !== "production",
  },
);
codingSubmissionSchema.index(
  {
    submissionId: 1,
  },
  {
    name: "uniq_coding_submission_id",
    unique: true,
  },
);
codingSubmissionSchema.index(
  {
    idempotencyKey: 1,
  },
  {
    name: "uniq_coding_submission_idempotency",
    unique: true,
    partialFilterExpression: {
      idempotencyKey: {
        $type: "string",
        $gt: "",
      },
    },
  },
);
codingSubmissionSchema.index(
  {
    studentOperationsId: 1,
    questionId: 1,
    attemptNumber: -1,
  },
  {
    name: "submission_student_question_attempt",
  },
);
codingSubmissionSchema.index(
  {
    mainStudentId: 1,
    submittedAt: -1,
  },
  {
    name: "submission_student_history",
  },
);
codingSubmissionSchema.index(
  {
    dashboardStudentId: 1,
    status: 1,
    submittedAt: -1,
  },
  {
    name: "submission_dashboard_status_history",
  },
);
codingSubmissionSchema.index(
  {
    questionId: 1,
    status: 1,
    submittedAt: -1,
  },
  {
    name: "submission_question_status_history",
  },
);
codingSubmissionSchema.index(
  {
    evaluationStatus: 1,
    submittedAt: 1,
  },
  {
    name: "submission_evaluation_queue",
  },
);
codingSubmissionSchema.index(
  {
    reviewStatus: 1,
    reviewedAt: -1,
  },
  {
    name: "submission_review_queue",
  },
);
codingSubmissionSchema.index(
  {
    track: 1,
    dayNumber: 1,
    submittedAt: -1,
  },
  {
    name: "submission_track_day_history",
  },
);
codingSubmissionSchema.pre(
  "validate",
  function validateCodingSubmission() {
    const plan = getCodingPlanCode(this.durationDays);
    if (!plan || this.planCode !== plan || this.dayNumber > this.durationDays) {
      this.invalidate("planCode", "Submission plan, duration and day must match.");
    }
    if (this.isNew || this.isModified("sourceCode")) {
      if (typeof this.sourceCode !== "string" || !this.sourceCode.trim() || this.sourceCode.includes("\0") || Buffer.byteLength(this.sourceCode, "utf8") > MAX_CODE_LENGTH) {
        this.invalidate("sourceCode", "Invalid source code.");
      } else {
        this.sourceCodeHash = createHash("sha256").update(this.sourceCode, "utf8").digest("hex");
      }
    }
    if (this.isNew && (this.isPractice || !/^[0-9a-f]{24}$/i.test(this.mainStudentId) || !/^[0-9a-f]{24}$/i.test(this.studentOperationsId) || !/^CN-CODE-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(this.questionCode))) {
      this.invalidate("questionCode", "Official enrollment and question identity are required.");
    }
    if (this.isNew && (!this.idempotencyKey || !/^[A-Za-z0-9_-]{16,128}$/.test(this.idempotencyKey))) {
      this.invalidate("idempotencyKey", "A valid idempotency key is required.");
    }
    if (this.isNew && (this.status !== "submitted" || this.evaluationStatus !== "pending" || this.reviewStatus !== "not-reviewed" || this.score !== 0 || this.scorePercentage !== 0 || this.passedTestCases !== 0 || this.failedTestCases !== 0 || this.evaluatedAt || this.reviewedAt || this.evaluationStartedAt || this.evaluationRunId || this.testResults?.length)) {
      this.invalidate("status", "New submissions must await manual review.");
    }
    if (!Number.isSafeInteger(this.attemptNumber) || this.attemptNumber < 1 || this.attemptNumber > Number.MAX_SAFE_INTEGER) this.invalidate("attemptNumber", "Invalid attempt number.");
    if (!Number.isSafeInteger(this.questionVersion) || this.questionVersion < 1 || this.questionVersion > 1000000) this.invalidate("questionVersion", "Invalid question version.");
    if (this.isNew && (this.totalTestCases !== 0 || this.maxScore !== 0 || this.reviewedBy || this.reviewNotes || this.lastExecutionAt || this.compileOutput || this.runtimeOutput || this.errorMessage || this.executionTimeMs !== 0 || this.memoryUsedKb !== 0 || !this.isLatestAttempt)) this.invalidate("status", "Invalid initial submission evidence.");
    const manualReview = this.totalTestCases === 0 && this.maxScore === 0;
    if (manualReview && (this.evaluationStatus !== "pending" || this.status !== "submitted" || this.score !== 0 || this.passedTestCases !== 0 || this.failedTestCases !== 0 || this.evaluatedAt || this.evaluationStartedAt || this.evaluationRunId || this.testResults?.length)) this.invalidate("evaluationStatus", "Manual submissions cannot contain automatic evaluation evidence.");
    const now = Date.now();
    for (const date of [this.submittedAt, this.evaluationStartedAt, this.evaluatedAt, this.reviewedAt, this.lastExecutionAt]) {
      if (date && (!Number.isFinite(date.getTime()) || date.getTime() > now || (this.submittedAt && date < this.submittedAt))) this.invalidate("submittedAt", "Invalid submission chronology.");
    }
    if (this.evaluatedAt && (!this.evaluationStartedAt || this.evaluatedAt < this.evaluationStartedAt)) this.invalidate("evaluatedAt", "Evaluation chronology is invalid.");
    if (!manualReview && this.reviewedAt && (!this.evaluatedAt || this.reviewedAt < this.evaluatedAt)) this.invalidate("reviewedAt", "Review must follow evaluation.");
    if (this.isNew || this.isModified("testResults") || this.isModified("status") || this.isModified("score") || this.isModified("evaluationStatus") || ["totalTestCases", "passedTestCases", "failedTestCases", "maxScore", "reviewStatus"].some(path => this.isModified(path))) {
      const results = this.testResults;
      if (manualReview && results === undefined) {
      } else if (!Array.isArray(results)) {
        this.invalidate("testResults", "Load test results before evaluation updates.");
      } else {
        const indices = new Set<number>();
        let passed = 0;
        let points = 0;
        let bytes = 0;
        for (const result of results) {
          if (!result) { this.invalidate("testResults", "Invalid test result."); continue; }
          if (indices.has(result.testCaseIndex) || result.testCaseIndex >= this.totalTestCases) this.invalidate("testResults", "Invalid or duplicate test index.");
          indices.add(result.testCaseIndex);
          if (result.passed) passed++;
          if (!Number.isInteger(result.pointsAwarded) || (!result.passed && result.pointsAwarded !== 0)) this.invalidate("testResults", "Invalid test points.");
          points += result.pointsAwarded;
          bytes += Buffer.byteLength(result.actualOutput || "") + Buffer.byteLength(result.expectedOutput || "") + Buffer.byteLength(result.errorMessage || "");
        }
        if (bytes > 2_000_000) this.invalidate("testResults", "Test result payload exceeds limit.");
        if (this.evaluationStatus === "completed" && (results.length !== this.totalTestCases || passed !== this.passedTestCases || results.length - passed !== this.failedTestCases || points !== this.score)) this.invalidate("testResults", "Completed evaluation evidence does not match totals.");
        if (this.status === "accepted" && (this.totalTestCases < 1 || this.passedTestCases !== this.totalTestCases || this.failedTestCases !== 0 || this.maxScore < 1 || this.score !== this.maxScore)) this.invalidate("status", "Acceptance requires all tests and full score.");
      }
    }
    if (["submitted", "queued"].includes(this.status) && this.evaluationStatus !== "pending") this.invalidate("evaluationStatus", "Queued submissions must be pending.");
    if (this.status === "running" && (this.evaluationStatus !== "running" || !this.evaluationStartedAt)) this.invalidate("evaluationStatus", "Running submissions require execution evidence.");
    if (["accepted", "wrong-answer"].includes(this.status) && this.evaluationStatus !== "completed") this.invalidate("evaluationStatus", "Final results require completed evaluation.");
    if (this.reviewStatus !== "not-reviewed" && ((this.reviewStatus !== "approved" && !this.reviewNotes?.trim()) || (!manualReview && !["completed", "failed"].includes(this.evaluationStatus)))) this.invalidate("reviewStatus", "Review requires eligible submission evidence and a reason for rejection or rework.");
    if (this.reviewStatus === "not-reviewed" && (this.reviewedAt || this.reviewedBy || this.reviewNotes)) this.invalidate("reviewStatus", "Unexpected review evidence.");
    if (!Number.isInteger(this.score) || !Number.isInteger(this.maxScore)) this.invalidate("score", "Scores must be integers.");
    this.scorePercentage = this.maxScore > 0 ? Math.round(this.score / this.maxScore * 10000) / 100 : 0;
    if (typeof this.studentOperationsId === "string") {
      this.studentOperationsId = this.studentOperationsId.trim();
    }
    if (typeof this.mainStudentId === "string") {
      this.mainStudentId = this.mainStudentId.trim();
    }
    if (typeof this.studentId === "string") {
      this.studentId = this.studentId.trim().toUpperCase();
    }
    if (typeof this.dashboardStudentId === "string") {
      this.dashboardStudentId = this.dashboardStudentId
        .trim()
        .toUpperCase();
    }
    if (typeof this.studentName === "string") {
      this.studentName = this.studentName.replace(/\s+/g, " ").trim();
    }
    if (typeof this.studentEmail === "string") {
      this.studentEmail = this.studentEmail.trim().toLowerCase();
    }
    if (typeof this.questionCode === "string") {
      this.questionCode = this.questionCode.trim().toUpperCase();
    }
    if (typeof this.questionTitle === "string") {
      this.questionTitle = this.questionTitle.replace(/\s+/g, " ").trim();
    }
    if (typeof this.track === "string") {
      this.track = this.track.replace(/\s+/g, " ").trim();
    }
    if (
      Number.isInteger(this.passedTestCases) &&
      Number.isInteger(this.failedTestCases) &&
      Number.isInteger(this.totalTestCases) &&
      this.passedTestCases + this.failedTestCases >
        this.totalTestCases
    ) {
      this.invalidate(
        "passedTestCases",
        "Passed and failed test cases cannot exceed total test cases.",
      );
    }
    if (
      Number.isInteger(this.totalTestCases) &&
      Number.isInteger(this.testResults?.length) &&
      this.testResults.length > this.totalTestCases
    ) {
      this.invalidate(
        "testResults",
        "Test results cannot exceed total test cases.",
      );
    }
    if (
      Number.isFinite(this.score) &&
      Number.isFinite(this.maxScore) &&
      this.score > this.maxScore
    ) {
      this.invalidate(
        "score",
        "Score cannot exceed the maximum score.",
      );
    }
    if (
      this.status === "accepted" &&
      this.evaluationStatus !== "completed"
    ) {
      this.invalidate(
        "evaluationStatus",
        "Accepted submissions must have completed evaluation.",
      );
    }
    if (
      this.evaluationStatus === "completed" &&
      !this.evaluatedAt
    ) {
      this.invalidate(
        "evaluatedAt",
        "Completed evaluations require an evaluation date.",
      );
    }
    if (
      this.reviewStatus !== "not-reviewed" &&
      (!this.reviewedAt || !this.reviewedBy)
    ) {
      this.invalidate(
        "reviewedAt",
        "Reviewed submissions require reviewer information and a review date.",
      );
    }
    if (
      this.reviewStatus === "approved" &&
      !manualReview && this.status !== "accepted"
    ) {
      this.invalidate(
        "reviewStatus",
        "Only accepted submissions can be approved.",
      );
    }
  },
);
codingSubmissionSchema.pre("save", async function () {
  if (this.isNew) {
    const model = this.constructor as Model<CodingSubmissionDocument>;
    const query = model.findOne({ studentOperationsId: this.studentOperationsId, questionId: this.questionId }).sort({ attemptNumber: -1 }).select("attemptNumber reviewStatus mainStudentId dashboardStudentId planCode durationDays questionVersion questionCode track dayNumber language submittedAt").maxTimeMS(8000);
    const session = this.$session();
    if (session) query.session(session);
    const previous = await query.lean().exec();
    if (!previous) {
      if (this.attemptNumber !== 1) throw new Error("First submission must start at attempt one.");
    } else if (this.attemptNumber !== previous.attemptNumber + 1 || !["rejected", "rework"].includes(previous.reviewStatus) || previous.mainStudentId !== this.mainStudentId || previous.dashboardStudentId !== this.dashboardStudentId || previous.planCode !== this.planCode || previous.durationDays !== this.durationDays || previous.questionVersion !== this.questionVersion || previous.questionCode !== this.questionCode || previous.track !== this.track || previous.dayNumber !== this.dayNumber || previous.language !== this.language || previous.submittedAt > this.submittedAt) {
      throw new Error("Previous attempt is not eligible for resubmission.");
    }
    return;
  }
  const model = this.constructor as Model<CodingSubmissionDocument>;
  const session = this.$session();
  const previous = await model.findById(this._id)
    .select("status evaluationStatus reviewStatus isLatestAttempt totalTestCases maxScore __v")
    .session(session).lean().maxTimeMS(8000).exec();
  if (!previous || Reflect.get(previous, "__v") !== this.get("__v")) {
    throw new Error("Submission changed; reload before updating.");
  }
  if (this.isModified("isLatestAttempt") && !this.isLatestAttempt) {
    if (!["rejected", "rework"].includes(previous.reviewStatus)) throw new Error("Only rejected attempts may be superseded.");
    const successor = await model.exists({ studentOperationsId: this.studentOperationsId, questionId: this.questionId, attemptNumber: this.attemptNumber + 1, mainStudentId: this.mainStudentId, questionVersion: this.questionVersion }).session(session).maxTimeMS(8000);
    if (!successor) throw new Error("A replacement attempt must exist before superseding history.");
  }
  if (this.isModified("reviewStatus")) {
    if (previous.reviewStatus !== "not-reviewed" || !previous.isLatestAttempt || this.isPractice || !["approved", "rejected", "rework"].includes(this.reviewStatus)) throw new Error("Invalid review transition.");
    const newer = await model.exists({ studentOperationsId: this.studentOperationsId, questionId: this.questionId, attemptNumber: { $gt: this.attemptNumber } }).session(session).maxTimeMS(8000);
    if (newer) throw new Error("Historical attempts cannot be reviewed.");
  }
  if (previous.totalTestCases === 0 && previous.maxScore === 0) {
    const allowed = new Set(["reviewStatus", "reviewNotes", "reviewedAt", "reviewedBy", "isLatestAttempt", "updatedAt"]);
    if (this.modifiedPaths().some(path => !allowed.has(path))) throw new Error("Manual submission evidence is immutable.");
  }
  if (previous.reviewStatus !== "not-reviewed") {
    const changed = this.modifiedPaths().filter(path => !["isLatestAttempt", "updatedAt"].includes(path));
    if (changed.length || (previous.reviewStatus === "approved" && this.isModified("isLatestAttempt"))) {
      throw new Error("Reviewed submission evidence is immutable.");
    }
  }
  if (["completed", "failed"].includes(previous.evaluationStatus)) {
    const allowed = new Set(["reviewStatus", "reviewNotes", "reviewedAt", "reviewedBy", "isLatestAttempt", "updatedAt"]);
    if (this.modifiedPaths().some(path => !allowed.has(path))) {
      throw new Error("Final evaluation evidence is immutable.");
    }
  }
  if (!previous.isLatestAttempt && this.isLatestAttempt) {
    throw new Error("Historical attempts cannot become current.");
  }
  if (this.reviewStatus !== "not-reviewed" && !previous.isLatestAttempt) {
    if (this.isModified("reviewStatus")) throw new Error("Only current attempts may be reviewed.");
  }
});
codingSubmissionSchema.index({ studentOperationsId: 1, questionId: 1, attemptNumber: 1 }, { unique: true, name: "uniq_coding_student_question_attempt" });
codingSubmissionSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], function () {
  throw new Error("Coding submissions require validated document mutations.");
});
codingSubmissionSchema.pre("deleteOne", { document: true, query: false }, function () {
  throw new Error("Coding submission history cannot be deleted.");
});
codingSubmissionSchema.pre("insertMany", function () {
  throw new Error("Use validated submission creation.");
});
codingSubmissionSchema.pre("bulkWrite", function () {
  throw new Error("Bulk submission mutations are disabled.");
});
export const CODING_SUBMISSION_PLAN_CONFIG = Object.freeze({
  ONE_MONTH: Object.freeze({ durationDays: 30, amount: 499 }),
  THREE_MONTHS: Object.freeze({ durationDays: 90, amount: 999 }),
  SIX_MONTHS: Object.freeze({ durationDays: 180, amount: 1699 }),
});
codingSubmissionSchema.index({ isLatestAttempt: 1, reviewStatus: 1, submittedAt: -1 }, { name: "coding_current_review_queue" });
codingSubmissionSchema.set("toJSON", {
  transform(_doc, ret) {
    for (const key of ["testResults", "sourceCode", "sourceCodeHash", "idempotencyKey", "metadata", "evaluationRunId", "compileOutput", "runtimeOutput", "errorMessage"]) Reflect.deleteProperty(ret, key);
    return ret;
  },
});
export type CodingSubmissionDocument = InferSchemaType<
  typeof codingSubmissionSchema
> & { _id: Types.ObjectId };
const modelRegistry = new WeakMap<
  Connection,
  Model<CodingSubmissionDocument>
>();
export async function getCodingSubmissionModel(): Promise<
  Model<CodingSubmissionDocument>
> {
  const connection = await connectStudentDB();
  if (connection.readyState !== 1) throw new Error("Student database unavailable.");
  const cached = modelRegistry.get(connection);
  if (cached) {
    return cached;
  }
  const existing = connection.models.CodingSubmission as
    | Model<CodingSubmissionDocument>
    | undefined;
  if (existing) {
    modelRegistry.set(connection, existing);
    return existing;
  }
  const model = connection.model<CodingSubmissionDocument>(
    "CodingSubmission",
    codingSubmissionSchema,
    COLLECTION_NAME,
  );
  modelRegistry.set(connection, model);
  return model;
}
export const getCodingSubmission = getCodingSubmissionModel;
export default getCodingSubmissionModel;
