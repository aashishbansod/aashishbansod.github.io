import "server-only";
import { normalizeAssessmentDomain } from "./Assessment";
import mongoose, {
  Schema,
  type InferSchemaType,
  type Model,
} from "mongoose";

export const INTERNSHIP_STATUSES = [
  "active",
  "inactive",
  "draft",
  "closed",
] as const;

export const INTERNSHIP_PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;

export const INTERNSHIP_DURATIONS = [
  "1 Month",
  "3 Months",
  "6 Months",
] as const;

export const INTERNSHIP_MODES = [
  "Remote",
  "Hybrid",
  "On-site",
] as const;

export type InternshipStatus =
  (typeof INTERNSHIP_STATUSES)[number];

export type InternshipPlanCode =
  (typeof INTERNSHIP_PLAN_CODES)[number];

export type InternshipDuration =
  (typeof INTERNSHIP_DURATIONS)[number];

export type InternshipMode =
  (typeof INTERNSHIP_MODES)[number];

export const INTERNSHIP_PLAN_CONFIG = {
  ONE_MONTH: {
    planCode: "ONE_MONTH",
    duration: "1 Month",
    durationMonths: 1,
    durationDays: 30,
    price: 499,
    priceInPaise: 49900,
    sortOrder: 1,
  },

  THREE_MONTHS: {
    planCode: "THREE_MONTHS",
    duration: "3 Months",
    durationMonths: 3,
    durationDays: 90,
    price: 999,
    priceInPaise: 99900,
    sortOrder: 2,
  },

  SIX_MONTHS: {
    planCode: "SIX_MONTHS",
    duration: "6 Months",
    durationMonths: 6,
    durationDays: 180,
    price: 1699,
    priceInPaise: 169900,
    sortOrder: 3,
  },
} as const;

export const INTERNSHIP_PLAN_PRICES: Record<
  InternshipPlanCode,
  number
> = {
  ONE_MONTH: INTERNSHIP_PLAN_CONFIG.ONE_MONTH.price,
  THREE_MONTHS: INTERNSHIP_PLAN_CONFIG.THREE_MONTHS.price,
  SIX_MONTHS: INTERNSHIP_PLAN_CONFIG.SIX_MONTHS.price,
};

export const INTERNSHIP_PLAN_DURATIONS: Record<
  InternshipPlanCode,
  InternshipDuration
> = {
  ONE_MONTH: INTERNSHIP_PLAN_CONFIG.ONE_MONTH.duration,
  THREE_MONTHS: INTERNSHIP_PLAN_CONFIG.THREE_MONTHS.duration,
  SIX_MONTHS: INTERNSHIP_PLAN_CONFIG.SIX_MONTHS.duration,
};

export const INTERNSHIP_PLAN_MONTHS: Record<
  InternshipPlanCode,
  1 | 3 | 6
> = {
  ONE_MONTH: INTERNSHIP_PLAN_CONFIG.ONE_MONTH.durationMonths,
  THREE_MONTHS: INTERNSHIP_PLAN_CONFIG.THREE_MONTHS.durationMonths,
  SIX_MONTHS: INTERNSHIP_PLAN_CONFIG.SIX_MONTHS.durationMonths,
};

export const INTERNSHIP_PLAN_SORT_ORDER: Record<
  InternshipPlanCode,
  1 | 2 | 3
> = {
  ONE_MONTH: INTERNSHIP_PLAN_CONFIG.ONE_MONTH.sortOrder,
  THREE_MONTHS: INTERNSHIP_PLAN_CONFIG.THREE_MONTHS.sortOrder,
  SIX_MONTHS: INTERNSHIP_PLAN_CONFIG.SIX_MONTHS.sortOrder,
};

export function getInternshipPlanPrice(
  planCode: InternshipPlanCode,
): number {
  return INTERNSHIP_PLAN_PRICES[planCode];
}

export function getInternshipPlanPriceInPaise(
  planCode: InternshipPlanCode,
): number {
  return INTERNSHIP_PLAN_PRICES[planCode] * 100;
}

export function getInternshipPlanDuration(
  planCode: InternshipPlanCode,
): InternshipDuration {
  return INTERNSHIP_PLAN_DURATIONS[planCode];
}

export function getInternshipPlanMonths(
  planCode: InternshipPlanCode,
): 1 | 3 | 6 {
  return INTERNSHIP_PLAN_MONTHS[planCode];
}

const InternshipSchema = new Schema(
  {

    internshipId: {
      type: String,
      trim: true,
      uppercase: true,
      unique: true,
      sparse: true,
      maxlength: 80,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 200,
    },

    name: {
      type: String,
      trim: true,
      default: "",
      maxlength: 200,
    },

    description: {
      type: String,
      trim: true,
      default: "",
      maxlength: 5000,
    },

    domain: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
      index: true,
    },

    assessmentDomain: {
      type: String,
      trim: true,
      default: "",
      maxlength: 150,
      index: true,
    },

    assessmentRequired: {
      type: Boolean,
      default: true,
      index: true,
    },

    applicationRequired: {
      type: Boolean,
      default: true,
    },

    planCode: {
      type: String,
      enum: INTERNSHIP_PLAN_CODES,
      required: true,
      index: true,
    },

    duration: {
      type: String,
      enum: INTERNSHIP_DURATIONS,
      required: true,
      index: true,
    },

    durationMonths: {
      type: Number,
      enum: [1, 3, 6],
      required: true,
      index: true,
    },

    durationDays: {
      type: Number,
      enum: [30, 90, 180],
      required: true,
    },

    sortOrder: {
      type: Number,
      default: 1,
      min: 1,
      max: 100,
    },

    price: {
      type: Number,
      required: true,
      default: 499,
      min: 0,
      max: 100000000,
    },

    priceInPaise: {
      type: Number,
      required: true,
      default: 49900,
      min: 0,
      max: 10000000000,
    },

    currency: {
      type: String,
      trim: true,
      uppercase: true,
      enum: ["INR"],
      default: "INR",
      required: true,
    },

    stipend: {
      type: String,
      trim: true,
      default: "",
      maxlength: 200,
    },

    mode: {
      type: String,
      enum: INTERNSHIP_MODES,
      default: "Remote",
      required: true,
    },

    location: {
      type: String,
      trim: true,
      default: "",
      maxlength: 200,
    },

    skills: {
      type: [String],
      default: [],
    },

    technologies: {
      type: [String],
      default: [],
    },

    requirements: {
      type: [String],
      default: [],
    },

    responsibilities: {
      type: [String],
      default: [],
    },

    eligibility: {
      type: String,
      trim: true,
      default: "",
      maxlength: 3000,
    },

    maxStudents: {
      type: Number,
      validate: Number.isSafeInteger,
      default: 0,
      min: 0,
      max: 100000000,
    },

    enrolledStudents: {
      type: Number,
      validate: Number.isSafeInteger,
      default: 0,
      min: 0,
    },

    applications: {
      type: Number,
      validate: Number.isSafeInteger,
      default: 0,
      min: 0,
    },

    applicants: {
      type: Number,
      validate: Number.isSafeInteger,
      default: 0,
      min: 0,
    },

    status: {
      type: String,
      enum: INTERNSHIP_STATUSES,
      default: "draft",
      required: true,
      index: true,
    },

    isPublic: {
      type: Boolean,
      default: false,
      index: true,
    },

    isSelectable: {
      type: Boolean,
      default: false,
      index: true,
    },

    startDate: {
      type: Date,
      default: null,
      index: true,
    },

    endDate: {
      type: Date,
      default: null,
      index: true,
    },

    certificateEligible: {
      type: Boolean,
      default: true,
    },

    featured: {
      type: Boolean,
      default: false,
      index: true,
    },

    tags: {
      type: [String],
      default: [],
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
      index: true,
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    notes: {
      type: String,
      trim: true,
      default: "",
      maxlength: 3000,
    },
  },
  {
    timestamps: true,
    collection: "internships",
    strict: true,
    versionKey: false,
    autoIndex: process.env.NODE_ENV !== "production",
  },
);

InternshipSchema.pre("validate", async function () {

  if (!this.name && this.title) {
    this.name = this.title;
  }

  if (!this.assessmentDomain && this.domain) {
    this.assessmentDomain = this.domain;
  }

  if ((this.isNew || this.isModified("domain") || this.isModified("assessmentDomain") || this.isSelectable) && (!normalizeAssessmentDomain(this.domain || "") || normalizeAssessmentDomain(this.domain || "") !== normalizeAssessmentDomain(this.assessmentDomain || ""))) {
    throw new Error("Internship and assessment domains must match.");
  }
  if ((this.isNew || this.isSelectable) && (this.assessmentRequired !== true || this.applicationRequired !== true)) {
    throw new Error("New internship plans require application and assessment approval.");
  }

  const planCode =
    this.planCode as InternshipPlanCode;

  if (
    planCode &&
    Object.prototype.hasOwnProperty.call(
      INTERNSHIP_PLAN_CONFIG,
      planCode,
    )
  ) {
    const plan =
      INTERNSHIP_PLAN_CONFIG[planCode];

    this.duration = plan.duration;
    this.durationDays = plan.durationDays;
    this.durationMonths =
      plan.durationMonths;

    this.sortOrder =
      plan.sortOrder;

    this.price = plan.price;

    this.priceInPaise =
      plan.priceInPaise;

    this.currency = "INR";
  }

  if (
    typeof this.price === "number" &&
    Number.isFinite(this.price)
  ) {
    this.price = Math.max(
      0,
      Math.round(this.price * 100) / 100,
    );

    this.priceInPaise = Math.round(
      this.price * 100,
    );
  }

  if (
    this.status !== "active" ||
    this.isPublic !== true ||
    this.assessmentRequired !== true ||
    this.applicationRequired !== true
  ) {
    this.isSelectable = false;
  }

  if (
    this.startDate &&
    this.endDate &&
    this.endDate.getTime() <=
      this.startDate.getTime()
  ) {
    throw new Error(
      "Internship endDate must be later than startDate.",
    );
  }

  if (
    this.maxStudents > 0 &&
    this.enrolledStudents >
      this.maxStudents
  ) {
    throw new Error(
      "Enrolled students cannot exceed maxStudents.",
    );
  }

  if (
    !Number.isFinite(this.price) ||
    this.price < 0
  ) {
    throw new Error(
      "Internship price must be a valid non-negative number.",
    );
  }

  if (
    !Number.isFinite(this.priceInPaise) ||
    this.priceInPaise < 0
  ) {
    throw new Error(
      "Internship priceInPaise must be a valid non-negative number.",
    );
  }

  const expectedPriceInPaise =
    Math.round(this.price * 100);

  if (
    this.priceInPaise !==
    expectedPriceInPaise
  ) {
    this.priceInPaise =
      expectedPriceInPaise;
  }
});

const trustedPlanFields = new Set([
  "planCode", "duration", "durationMonths", "durationDays",
  "sortOrder", "price", "priceInPaise", "currency",
]);

function normalizePlanUpdate(update: Record<string, unknown>, upsert: boolean) {
  const set = (update.$set ?? {}) as Record<string, unknown>;
  const insert = (update.$setOnInsert ?? {}) as Record<string, unknown>;
  const direct = Object.fromEntries(Object.entries(update).filter(([key]) => !key.startsWith("$")));
  const values = { ...insert, ...direct, ...set };
  for (const [operator, payload] of Object.entries(update)) {
    if (!operator.startsWith("$") || operator === "$set" || operator === "$setOnInsert") continue;
    if (!payload || typeof payload !== "object") throw new Error("Invalid internship update.");
    for (const [key, value] of Object.entries(payload)) {
      if (trustedPlanFields.has(key.split(".")[0]) || (operator === "$rename" && typeof value === "string" && trustedPlanFields.has(value.split(".")[0]))) {
        throw new Error("Trusted internship plan fields cannot be modified by this operator.");
      }
    }
  }
  const protectedFields = new Set([...trustedPlanFields, "maxStudents", "enrolledStudents", "domain", "assessmentDomain", "status", "isPublic", "isSelectable", "assessmentRequired", "applicationRequired", "startDate", "endDate"]);
  for (const [operator, payload] of Object.entries(update)) {
    if (!operator.startsWith("$")) continue;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid internship update.");
    for (const [key, value] of Object.entries(payload)) {
      const root = key.split(".")[0];
      if (protectedFields.has(root) && (key !== root || (operator !== "$set" && operator !== "$setOnInsert" && !(operator === "$inc" && root === "enrolledStudents" && typeof value === "number" && Number.isSafeInteger(value))))) throw new Error("Invalid catalog field update.");
      if (operator === "$rename" && typeof value === "string" && protectedFields.has(value.split(".")[0])) throw new Error("Invalid catalog field rename.");
    }
  }
  const changesPlan = Object.keys(values).some(key => trustedPlanFields.has(key.split(".")[0]));
  if (changesPlan || upsert) {
    const code = values.planCode;
    if (typeof code !== "string" || !Object.prototype.hasOwnProperty.call(INTERNSHIP_PLAN_CONFIG, code)) {
      throw new Error("A valid planCode is required for internship plan updates.");
    }
    const plan = INTERNSHIP_PLAN_CONFIG[code as InternshipPlanCode];
    for (const key of trustedPlanFields) {
      delete update[key];
      delete set[key];
      delete insert[key];
    }
    Object.assign(set, plan, { currency: "INR" });
  }
  for (const key of Object.keys(direct)) {
    if (!trustedPlanFields.has(key)) set[key] = direct[key];
    delete update[key];
  }
  if ((set.status !== undefined && set.status !== "active") || set.isPublic === false || set.assessmentRequired === false || set.applicationRequired === false) set.isSelectable = false;
  if (upsert) throw new Error("Create internship plans through validated document creation.");
  if (set.isSelectable === true && (set.status !== "active" || set.isPublic !== true || set.assessmentRequired !== true || set.applicationRequired !== true)) {
    throw new Error("Selection activation requires explicit active, public and admission policy fields.");
  }
  if (set.domain !== undefined || set.assessmentDomain !== undefined) {
    if (typeof set.domain !== "string" || typeof set.assessmentDomain !== "string" || !normalizeAssessmentDomain(set.domain) || normalizeAssessmentDomain(set.domain) !== normalizeAssessmentDomain(set.assessmentDomain)) {
      throw new Error("Update internship and assessment domains together using matching values.");
    }
  }
  if (set.startDate !== undefined || set.endDate !== undefined) {
    if (set.startDate === undefined || set.endDate === undefined) throw new Error("Update both availability dates together.");
    const start = set.startDate === null ? null : new Date(String(set.startDate));
    const end = set.endDate === null ? null : new Date(String(set.endDate));
    if ((start && !Number.isFinite(start.getTime())) || (end && !Number.isFinite(end.getTime())) || (start && end && end <= start)) throw new Error("Invalid internship availability dates.");
  }
  if (Object.keys(set).length) update.$set = set;
  if (Object.keys(insert).length) update.$setOnInsert = insert;
  else delete update.$setOnInsert;
  return update;
}

InternshipSchema.pre(["updateOne", "updateMany", "findOneAndUpdate"], function () {
  const update = this.getUpdate();
  if (!update || Array.isArray(update)) throw new Error("Pipeline internship updates are not supported.");
  const normalized = normalizePlanUpdate(update as Record<string, unknown>, this.getOptions().upsert === true);
  const set = (normalized.$set ?? {}) as Record<string, unknown>;
  const inc = (normalized.$inc ?? {}) as Record<string, unknown>;
  if (set.maxStudents !== undefined || set.enrolledStudents !== undefined || inc.enrolledStudents !== undefined) {
    if (set.enrolledStudents !== undefined && inc.enrolledStudents !== undefined) throw new Error("Conflicting enrollment updates.");
    const capacity = set.maxStudents ?? { $ifNull: ["$maxStudents", 0] };
    const enrolled = set.enrolledStudents ?? { $add: [{ $ifNull: ["$enrolledStudents", 0] }, inc.enrolledStudents ?? 0] };
    for (const value of [set.maxStudents, set.enrolledStudents]) {
      if (value !== undefined && (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)) throw new Error("Invalid internship capacity.");
    }
    this.setQuery({ $and: [this.getFilter(), { $expr: { $and: [{ $gte: [enrolled, 0] }, { $or: [{ $eq: [capacity, 0] }, { $lte: [enrolled, capacity] }] }] } }] });
  }
  this.setUpdate(normalized);
  this.setOptions({ runValidators: true });
});

InternshipSchema.pre(["replaceOne", "findOneAndReplace"], function () {
  throw new Error("Use validated internship document updates instead of replacement operations.");
});

InternshipSchema.index(
  {
    domain: 1,
    planCode: 1,
  },
  {
    unique: true,
    name: "unique_domain_plan",
  },
);

InternshipSchema.index({
  domain: 1,
  status: 1,
  isPublic: 1,
  isSelectable: 1,
});

InternshipSchema.index({
  domain: 1,
  duration: 1,
});

InternshipSchema.index({
  assessmentDomain: 1,
  status: 1,
});

InternshipSchema.index({
  domain: 1,
  sortOrder: 1,
  status: 1,
});

InternshipSchema.index({
  status: 1,
  isPublic: 1,
  isSelectable: 1,
  createdAt: -1,
});

InternshipSchema.index({
  featured: 1,
  status: 1,
  isPublic: 1,
});

InternshipSchema.index({
  startDate: 1,
  endDate: 1,
  status: 1,
});

InternshipSchema.index({
  createdBy: 1,
  createdAt: -1,
});

InternshipSchema.index({
  createdAt: -1,
});

InternshipSchema.index({
  title: "text",
  name: "text",
  description: "text",
  domain: "text",
  assessmentDomain: "text",
  location: "text",
  eligibility: "text",
});

export type InternshipDocument =
  InferSchemaType<
    typeof InternshipSchema
  >;

const InternshipModel: Model<InternshipDocument> =
  (mongoose.models.Internship as
    | Model<InternshipDocument>
    | undefined) ||
  mongoose.model<InternshipDocument>(
    "Internship",
    InternshipSchema,
  );

// Older catalog rows may omit the redundant day count. Never repair a conflicting value.
export function catalogDurationDays(row: Record<string, unknown>) {
  if (row.durationDays !== undefined) return row.durationDays;
  const code = row.planCode as InternshipPlanCode;
  if (!Object.prototype.hasOwnProperty.call(INTERNSHIP_PLAN_CONFIG, code)) return undefined;
  const plan = INTERNSHIP_PLAN_CONFIG[code];
  return row.durationMonths === plan.durationMonths && row.duration === plan.duration &&
    row.price === plan.price && row.priceInPaise === plan.priceInPaise && row.currency === "INR"
    ? plan.durationDays : undefined;
}

export function isInternshipAvailableForSelection(record: Partial<InternshipDocument>, now = new Date()): boolean {
  const code = record.planCode as InternshipPlanCode;
  if (!Object.prototype.hasOwnProperty.call(INTERNSHIP_PLAN_CONFIG, code)) return false;
  const plan = INTERNSHIP_PLAN_CONFIG[code];
  const domain = normalizeAssessmentDomain(record.domain || "");
  return Boolean(domain && domain === normalizeAssessmentDomain(record.assessmentDomain || "") &&
    record.status === "active" && record.isPublic === true && record.isSelectable === true &&
    record.applicationRequired === true && record.assessmentRequired === true &&
    record.price === plan.price && record.priceInPaise === plan.priceInPaise && record.currency === "INR" &&
    record.durationMonths === plan.durationMonths && record.durationDays === plan.durationDays &&
    (!record.startDate || (record.startDate instanceof Date && record.startDate <= now)) &&
    (!record.endDate || (record.endDate instanceof Date && record.endDate > now)) &&
    typeof record.maxStudents === "number" && Number.isSafeInteger(record.maxStudents) && record.maxStudents >= 0 &&
    typeof record.enrolledStudents === "number" && Number.isSafeInteger(record.enrolledStudents) && record.enrolledStudents >= 0 &&
    (record.maxStudents === 0 || record.enrolledStudents < record.maxStudents));
}

export default InternshipModel;