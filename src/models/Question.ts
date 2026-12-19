import "server-only";
import mongoose, {
  Document,
  Model,
  Schema,
  Types,
} from "mongoose";
import { randomBytes } from "node:crypto";
import Assessment, { normalizeAssessmentDomain, isSelectionAssessmentAvailable } from "./Assessment";
export type QuestionType = "mcq";
export type QuestionSection = "easy" | "medium" | "hard";
export type QuestionDifficulty = QuestionSection;
export type QuestionStatus = "draft" | "published" | "archived";
export type QuestionOptionId = "A" | "B" | "C" | "D";
export interface IQuestionOption {
  optionId: QuestionOptionId;
  text: string;
}
export interface IQuestion extends Document {
  _id: Types.ObjectId;
  questionId: string;
  assessmentKind?: "selection";
  assessmentId: Types.ObjectId;
  domain: string;
  domainKey: string;
  section: QuestionSection;
  type: QuestionType;
  question: string;
  description: string;
  options: IQuestionOption[];
  correctOption?: QuestionOptionId;
  topic: string;
  difficulty: QuestionDifficulty;
  marks: number;
  negativeMarks: number;
  status: QuestionStatus;
  isActive: boolean;
  order: number;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
export const QUESTION_COLLECTION = "questions";
export const QUESTION_TYPES = Object.freeze({
  MCQ: "mcq",
} as const);
export const QUESTION_SECTIONS = Object.freeze({
  EASY: "easy",
  MEDIUM: "medium",
  HARD: "hard",
} as const);
export const QUESTION_DIFFICULTIES = Object.freeze({
  EASY: "easy",
  MEDIUM: "medium",
  HARD: "hard",
} as const);
export const QUESTION_STATUSES = Object.freeze({
  DRAFT: "draft",
  PUBLISHED: "published",
  ARCHIVED: "archived",
} as const);
export const QUESTION_CONFIG = Object.freeze({
  type: "mcq" as const,
  marks: 1,
  negativeMarks: 0,
  optionsPerQuestion: 4,
  questionsPerSection: 30,
  totalQuestions: 90,
  totalMarks: 90,
  passingPercentage: 40,
  passingMarks: 36,
  totalDurationMinutes: 90,
});
export const QUESTION_LIMITS = Object.freeze({
  QUESTION_TEXT: 10000,
  DESCRIPTION: 15000,
  OPTION_TEXT: 1000,
  TOPIC: 150,
  DOMAIN: 120,
  DOMAIN_KEY: 150,
  QUESTION_ID: 100,
  OPTION_ID: 1,
  MAX_ORDER: 100000,
});
const VALID_SECTIONS: readonly QuestionSection[] = [
  "easy",
  "medium",
  "hard",
];
const VALID_OPTION_IDS: readonly QuestionOptionId[] = [
  "A",
  "B",
  "C",
  "D",
];
const VALID_STATUSES: readonly QuestionStatus[] = [
  "draft",
  "published",
  "archived",
];
export function normalizeQuestionDomain(domain: string): string {
  return normalizeAssessmentDomain(domain);
}
export function normalizeQuestionType(value: unknown): QuestionType | null {
  return String(value ?? "").trim().toLowerCase() === "mcq" ? "mcq" : null;
}
export function normalizeQuestionSection(value: unknown): QuestionSection | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  return VALID_SECTIONS.includes(normalized as QuestionSection)
    ? (normalized as QuestionSection)
    : null;
}
export function normalizeQuestionDifficulty(value: unknown): QuestionDifficulty | null {
  return normalizeQuestionSection(value);
}
export function normalizeQuestionStatus(value: unknown): QuestionStatus | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  return VALID_STATUSES.includes(normalized as QuestionStatus)
    ? (normalized as QuestionStatus)
    : null;
}
export function generateQuestionId(): string {
  return `CN-Q-${Date.now()}-${randomBytes(5).toString("hex").toUpperCase()}`;
}
export function normalizeQuestionOptionId(value: unknown): QuestionOptionId | null {
  const normalized = String(value ?? "").trim().toUpperCase();
  return VALID_OPTION_IDS.includes(normalized as QuestionOptionId)
    ? (normalized as QuestionOptionId)
    : null;
}
export function isValidObjectId(value: unknown): boolean {
  if (value instanceof Types.ObjectId) return true;
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) return false;
  return mongoose.Types.ObjectId.isValid(value);
}
function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFKC").trim() : "";
}
function normalizeOptions(value: unknown): IQuestionOption[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const option = item && typeof item === "object"
      ? item as Record<string, unknown>
      : {};
    const optionId = normalizeQuestionOptionId(option.optionId);
    return {
      optionId: optionId ?? ("" as QuestionOptionId),
      text: normalizeText(option.text),
    };
  });
}
function applyFixedQuestionConfiguration(question: IQuestion): void {
  question.type = QUESTION_CONFIG.type;
  question.marks = QUESTION_CONFIG.marks;
  question.negativeMarks = QUESTION_CONFIG.negativeMarks;
  if (question.section) {
    question.difficulty = question.section;
  } else if (question.difficulty) {
    question.section = question.difficulty;
  }
}
function synchronizeQuestionStatus(question: IQuestion): void {
  if (question.status === "published") {
    question.isActive = true;
  } else {
    question.isActive = false;
  }
}
function validatePublishedQuestion(question: IQuestion): void {
  if (!question.question || question.question.trim().length < 5) {
    question.invalidate("question", "A published question requires at least five characters.");
  }
  if (!question.assessmentId || !isValidObjectId(question.assessmentId)) {
    question.invalidate("assessmentId", "A valid assessment reference is required.");
  }
  if (!question.domain || question.domain.trim().length < 2) {
    question.invalidate("domain", "A valid assessment domain is required.");
  }
  if (!question.domainKey || question.domainKey.trim().length < 2) {
    question.invalidate("domainKey", "A valid assessment domain key is required.");
  }
  if (!normalizeQuestionSection(question.section)) {
    question.invalidate("section", "Question section must be easy, medium or hard.");
  }
  if (question.difficulty !== question.section) {
    question.invalidate("difficulty", "Question difficulty must match its section.");
  }
  if (question.type !== QUESTION_CONFIG.type) {
    question.invalidate("type", "Only multiple-choice questions are supported.");
  }
  if (
    !Array.isArray(question.options) ||
    question.options.length !== QUESTION_CONFIG.optionsPerQuestion
  ) {
    question.invalidate("options", "A published MCQ must contain exactly four options.");
    return;
  }
  const optionIds = question.options.map((option) =>
    normalizeQuestionOptionId(option.optionId),
  );
  if (
    optionIds.some((optionId) => optionId === null) ||
    new Set(optionIds).size !== QUESTION_CONFIG.optionsPerQuestion ||
    !VALID_OPTION_IDS.every((optionId) => optionIds.includes(optionId))
  ) {
    question.invalidate("options", "Options must have unique A, B, C and D identifiers.");
  }
  if (question.options.some((option) => {
    const text = normalizeText(option.text);
    return !text || text.length > QUESTION_LIMITS.OPTION_TEXT;
  })) {
    question.invalidate("options", "Every option must contain valid text.");
  }
  const optionTexts = question.options.map(option => normalizeText(option.text));
  if (new Set(optionTexts).size !== optionTexts.length) {
    question.invalidate("options", "Option texts must be distinct.");
  }
  const correctOption = normalizeQuestionOptionId(question.correctOption);
  if (!correctOption || !optionIds.includes(correctOption)) {
    question.invalidate("correctOption", "Select exactly one valid correct answer.");
  }
  if (question.marks !== QUESTION_CONFIG.marks) {
    question.invalidate("marks", "Each assessment question must carry exactly one mark.");
  }
  if (question.negativeMarks !== QUESTION_CONFIG.negativeMarks) {
    question.invalidate("negativeMarks", "Negative marking is disabled.");
  }
}
const QuestionOptionSchema = new Schema<IQuestionOption>(
  {
    optionId: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      enum: [...VALID_OPTION_IDS],
      minlength: 1,
      maxlength: QUESTION_LIMITS.OPTION_ID,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: QUESTION_LIMITS.OPTION_TEXT,
    },
  },
  {
    _id: false,
    id: false,
    strict: "throw",
  },
);
const QuestionSchema = new Schema<IQuestion>(
  {
    assessmentKind: { type: String, enum: ["selection"], default: "selection", immutable: true },
    questionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
      minlength: 5,
      maxlength: QUESTION_LIMITS.QUESTION_ID,
      default: generateQuestionId,
      immutable: true,
    },
    assessmentId: {
      type: Schema.Types.ObjectId,
      ref: "Assessment",
      required: true,
      index: true,
      immutable: true,
    },
    domain: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: QUESTION_LIMITS.DOMAIN,
    },
    domainKey: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 2,
      maxlength: QUESTION_LIMITS.DOMAIN_KEY,
      index: true,
    },
    section: {
      type: String,
      enum: [...VALID_SECTIONS],
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ["mcq"],
      required: true,
      default: QUESTION_CONFIG.type,
      immutable: true,
    },
    question: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: QUESTION_LIMITS.QUESTION_TEXT,
    },
    description: {
      type: String,
      trim: true,
      maxlength: QUESTION_LIMITS.DESCRIPTION,
      default: "",
    },
    options: {
      type: [QuestionOptionSchema],
      required: true,
      default: [],
      validate: [
        {
          validator: (value: IQuestionOption[]) =>
            Array.isArray(value) && value.length <= QUESTION_CONFIG.optionsPerQuestion,
          message: "An MCQ can contain no more than four options.",
        },
        {
          validator: (value: IQuestionOption[]) => {
            if (!Array.isArray(value)) return false;
            const ids = value.map((option) => option.optionId);
            return new Set(ids).size === ids.length;
          },
          message: "Option identifiers must be unique.",
        },
      ],
    },
    correctOption: {
      type: String,
      trim: true,
      uppercase: true,
      enum: [...VALID_OPTION_IDS],
      minlength: 1,
      maxlength: QUESTION_LIMITS.OPTION_ID,
      select: false,
      default: undefined,
    },
    topic: {
      type: String,
      trim: true,
      maxlength: QUESTION_LIMITS.TOPIC,
      default: "",
    },
    difficulty: {
      type: String,
      enum: [...VALID_SECTIONS],
      required: true,
      index: true,
    },
    marks: {
      type: Number,
      required: true,
      default: QUESTION_CONFIG.marks,
      min: QUESTION_CONFIG.marks,
      max: QUESTION_CONFIG.marks,
      validate: {
        validator: Number.isInteger,
        message: "Question marks must be an integer.",
      },
    },
    negativeMarks: {
      type: Number,
      required: true,
      default: QUESTION_CONFIG.negativeMarks,
      min: QUESTION_CONFIG.negativeMarks,
      max: QUESTION_CONFIG.negativeMarks,
    },
    status: {
      type: String,
      enum: [...VALID_STATUSES],
      required: true,
      default: "draft",
      index: true,
    },
    isActive: {
      type: Boolean,
      required: true,
      default: false,
      index: true,
    },
    order: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: QUESTION_LIMITS.MAX_ORDER,
      validate: {
        validator: Number.isInteger,
        message: "Question order must be a non-negative integer.",
      },
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
      default: undefined,
      immutable: true,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
      default: undefined,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    strict: "throw",
    strictQuery: false,
    minimize: false,
    collection: QUESTION_COLLECTION,
    autoIndex: process.env.NODE_ENV !== "production",
    toJSON: {
      virtuals: false,
      versionKey: false,
      transform: (_document, returned) => {
        delete returned.correctOption;
        return returned;
      },
    },
    toObject: {
      virtuals: false,
      versionKey: false,
    },
  },
);
QuestionSchema.pre("validate", function () {
  this.questionId = String(this.questionId ?? "").trim().toUpperCase();
  this.domain = normalizeText(this.domain);
  this.domainKey = normalizeQuestionDomain(this.domain);
  this.question = normalizeText(this.question);
  this.description = normalizeText(this.description);
  this.topic = normalizeText(this.topic);
  const normalizedSection = normalizeQuestionSection(this.section);
  const normalizedDifficulty = normalizeQuestionDifficulty(this.difficulty);
  if (!normalizedSection) {
    this.invalidate("section", "Section must be easy, medium or hard.");
  } else {
    this.section = normalizedSection;
  }
  if (!normalizedDifficulty) {
    this.invalidate("difficulty", "Difficulty must be easy, medium or hard.");
  } else {
    this.difficulty = normalizedDifficulty;
  }
  if (
    normalizedSection &&
    normalizedDifficulty &&
    normalizedSection !== normalizedDifficulty
  ) {
    this.invalidate("difficulty", "Difficulty must match the selected section.");
  }
  if (normalizeQuestionType(this.type) !== QUESTION_CONFIG.type) {
    this.invalidate("type", "Only multiple-choice questions are supported.");
  }
  this.options = normalizeOptions(this.options);
  const normalizedCorrectOption = normalizeQuestionOptionId(this.correctOption);
  if (normalizedCorrectOption) {
    this.correctOption = normalizedCorrectOption;
  }
  const normalizedStatus = normalizeQuestionStatus(this.status);
  if (!normalizedStatus) {
    this.invalidate("status", "Question status must be draft, published or archived.");
  } else {
    this.status = normalizedStatus;
  }
  applyFixedQuestionConfiguration(this);
  synchronizeQuestionStatus(this);
  if (this.status === "published") {
    validatePublishedQuestion(this);
  }
  if (this.assessmentId && !isValidObjectId(this.assessmentId)) {
    this.invalidate("assessmentId", "Invalid assessment reference.");
  }
  if (!Number.isInteger(this.order) || this.order < 0 || this.order > QUESTION_LIMITS.MAX_ORDER) {
    this.invalidate("order", "Question order must be a valid non-negative integer.");
  }
});
QuestionSchema.pre("save", async function () {
  if (this.status === "published" && !this.correctOption) {
    throw new Error("Publication requires the official answer key.");
  }
  const parentQuery = Assessment.findById(this.assessmentId);
  const session = this.$session();
  if (session) parentQuery.session(session);
  const parent = await parentQuery.exec();
  if (!parent || (parent.assessmentKind && parent.assessmentKind !== "selection") || parent.domainKey !== this.domainKey) {
    throw new Error("Question must belong to a matching domain selection assessment.");
  }
  if (parent.status === "archived") throw new Error("Archived assessment question banks cannot be edited.");
  if (parent.status === "published") throw new Error("Published assessment question banks are locked.");
  if (this.status === "published") {
    const duplicateQuery = this.model("Question").exists({
      _id: { $ne: this._id }, assessmentId: this.assessmentId,
      question: this.question, status: { $ne: "archived" },
    });
    if (session) duplicateQuery.session(session);
    if (await duplicateQuery.exec()) throw new Error("Duplicate question in this assessment.");
  }
});

QuestionSchema.pre(["findOneAndUpdate", "updateOne", "updateMany"], function () {
  throw new Error("Question changes require a fully loaded document with its answer key and save().");
});
QuestionSchema.pre("insertMany", function () {
  throw new Error("Question imports require validated document saves.");
});
QuestionSchema.pre(["deleteOne", "deleteMany", "findOneAndDelete"], function () {
  throw new Error("Questions must be archived through validated document saves.");
});
QuestionSchema.pre("replaceOne", function () {
  throw new Error("Question replacement is disabled. Load the document and update it with save().");
});
QuestionSchema.pre("findOneAndReplace", function () {
  throw new Error("Question replacement is disabled. Load the document and update it with save().");
});
QuestionSchema.index(
  {
    assessmentId: 1,
    domainKey: 1,
    section: 1,
    difficulty: 1,
    status: 1,
    isActive: 1,
  },
  {
    name: "assessment_question_bank_lookup",
  },
);
QuestionSchema.index(
  {
    assessmentId: 1,
    section: 1,
    status: 1,
    order: 1,
    createdAt: 1,
  },
  {
    name: "assessment_question_order",
  },
);
QuestionSchema.index(
  {
    domainKey: 1,
    section: 1,
    status: 1,
    isActive: 1,
  },
  {
    name: "question_domain_difficulty_lookup",
  },
);
QuestionSchema.index(
  {
    assessmentId: 1,
    questionId: 1,
  },
  {
    name: "assessment_question_id_lookup",
  },
);
const Question: Model<IQuestion> =
  (mongoose.models.Question as Model<IQuestion> | undefined) ??
  mongoose.model<IQuestion>(
    "Question",
    QuestionSchema,
    QUESTION_COLLECTION,
  );
export function assertSelectionQuestionBank(questions: readonly IQuestion[], assessmentId: Types.ObjectId | string, domain: string): void {
  const domainKey = normalizeQuestionDomain(domain);
  if (!isValidObjectId(assessmentId) || !domainKey || questions.length !== QUESTION_CONFIG.totalQuestions) {
    throw new Error("Invalid selection question bank identity or size.");
  }
  const ids = new Set<string>();
  const documentIds = new Set<string>();
  const texts = new Set<string>();
  const counts: Record<QuestionSection, number> = { easy: 0, medium: 0, hard: 0 };
  for (const question of questions) {
    const id = question.questionId;
    const documentId = String(question._id);
    const text = normalizeText(question.question).toLowerCase();
    const section = normalizeQuestionSection(question.section);
    if (!isValidObjectId(documentId) || documentIds.has(documentId) ||
        typeof id !== "string" || id.length < 5 || id.length > QUESTION_LIMITS.QUESTION_ID ||
        !/^[A-Z0-9_-]+$/.test(id) || ids.has(id) ||
        text.length < 5 || text.length > QUESTION_LIMITS.QUESTION_TEXT || texts.has(text) ||
        String(question.assessmentId) !== String(assessmentId) || question.domainKey !== domainKey ||
        normalizeQuestionDomain(question.domain) !== domainKey ||
        (question.assessmentKind !== undefined && question.assessmentKind !== "selection") ||
        question.status !== "published" || question.isActive !== true ||
        !section || question.section !== section || question.difficulty !== section ||
        question.type !== "mcq" || question.marks !== 1 || question.negativeMarks !== 0) {
      throw new Error("Invalid published selection question identity or configuration.");
    }
    if (!Array.isArray(question.options) || question.options.length !== QUESTION_CONFIG.optionsPerQuestion) {
      throw new Error("Invalid selection question options.");
    }
    const optionIds = new Set<QuestionOptionId>();
    const optionTexts = new Set<string>();
    for (const option of question.options) {
      const optionId = normalizeQuestionOptionId(option.optionId);
      const optionText = normalizeText(option.text);
      if (!optionId || option.optionId !== optionId || optionIds.has(optionId) ||
          !optionText || optionText.length > QUESTION_LIMITS.OPTION_TEXT || optionTexts.has(optionText)) {
        throw new Error("Invalid or duplicate selection question option.");
      }
      optionIds.add(optionId);
      optionTexts.add(optionText);
    }
    const correct = normalizeQuestionOptionId(question.correctOption);
    if (!correct || question.correctOption !== correct || !optionIds.has(correct)) {
      throw new Error("Invalid official selection answer key.");
    }
    ids.add(id);
    documentIds.add(documentId);
    texts.add(text);
    counts[section]++;
  }
  if (VALID_SECTIONS.some(section => counts[section] !== QUESTION_CONFIG.questionsPerSection)) {
    throw new Error("Selection question bank requires exactly 30 questions per difficulty.");
  }
}

export async function getSelectionQuestionBank(assessmentId: Types.ObjectId | string, domain: string, requirePublished = true, session?: mongoose.ClientSession): Promise<IQuestion[]> {
  if (!isValidObjectId(assessmentId)) throw new Error("Invalid assessment reference.");
  const domainKey = normalizeQuestionDomain(domain);
  if (!domainKey) throw new Error("Invalid assessment domain.");
  const assessmentQuery = Assessment.findById(assessmentId);
  if (session) assessmentQuery.session(session);
  const assessment = await assessmentQuery.exec();
  if (!assessment || assessment.domainKey !== domainKey || assessment.status === "archived" ||
      (assessment.assessmentKind && assessment.assessmentKind !== "selection") ||
      (requirePublished && !isSelectionAssessmentAvailable(assessment, domain))) {
    throw new Error("Selection assessment is not available for this domain.");
  }
  const query = Question.find({ assessmentId: assessment._id, domainKey, status: "published", isActive: true })
    .select("+correctOption").sort({ order: 1, _id: 1 }).limit(QUESTION_CONFIG.totalQuestions + 1);
  if (session) query.session(session);
  const questions = await query.exec();
  assertSelectionQuestionBank(questions, assessment._id, domain);
  return questions;
}

export { QuestionSchema };
export default Question;
