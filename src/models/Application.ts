import crypto from "node:crypto";
import mongoose, { Schema, Types } from "mongoose";
import type { Document, Model } from "mongoose";
export type ApplicationStatus =
  | "pending"
  | "under_review"
  | "approved"
  | "rejected";
export type AssessmentStatus =
  | "not_started"
  | "active"
  | "passed"
  | "failed";
export type SelectedDuration = "1 Month" | "3 Months" | "6 Months";
export type InternshipPlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";
export type PaymentStatus =
  | "not_required"
  | "pending"
  | "paid"
  | "failed";
export const INTERNSHIP_PLAN_PRICES = {
  ONE_MONTH: 499,
  THREE_MONTHS: 999,
  SIX_MONTHS: 1699,
} as const;
export const INTERNSHIP_PLAN_PRICES_IN_PAISE = {
  ONE_MONTH: 49900,
  THREE_MONTHS: 99900,
  SIX_MONTHS: 169900,
} as const;
export const INTERNSHIP_PLAN_DURATIONS = {
  ONE_MONTH: "1 Month",
  THREE_MONTHS: "3 Months",
  SIX_MONTHS: "6 Months",
} as const;
export const INTERNSHIP_PLAN_DURATION_MONTHS = {
  ONE_MONTH: 1,
  THREE_MONTHS: 3,
  SIX_MONTHS: 6,
} as const;
const PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;
const DURATIONS = ["1 Month", "3 Months", "6 Months"] as const;
const APPLICATION_STATUSES = [
  "pending",
  "under_review",
  "approved",
  "rejected",
] as const;
const ASSESSMENT_STATUSES = [
  "not_started",
  "active",
  "passed",
  "failed",
] as const;
const PAYMENT_STATUSES = [
  "not_required",
  "pending",
  "paid",
  "failed",
] as const;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+.[^\s@]+$/;
const PHONE_REGEX = /^\+[1-9]\d{6,14}$/;
export type EnrollmentReviewStatus = "not_ready" | "pending" | "on_hold" | "approved" | "rejected";
export type ApplicantAccessStatus = "pending" | "active" | "closed";
export type FinalAccountStatus = "not_created" | "activation_pending" | "active";
export const SELECTION_ASSESSMENT_TOTAL_MARKS = 90;
export const APPLICANT_ACCESS_VALIDITY_MS = 72 * 60 * 60 * 1000;
export interface IApplication extends Document {
  flowVersion?: number;
  applicantId?: string;
  applicantAccessStatus?: ApplicantAccessStatus;
  applicantCredentialsIssuedAt?: Date;
  applicantCredentialsExpiresAt?: Date;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  selectionAssessmentId?: Types.ObjectId;
  selectionAttemptId?: Types.ObjectId;
  selectionAssessmentDomain?: string;
  selectionAssessmentMarks?: number;
  selectionPassingMarks?: number;
  selectionCompletedAt?: Date;
  planSelectedAt?: Date;
  enrollmentReviewStatus?: EnrollmentReviewStatus;
  enrollmentReviewedBy?: Types.ObjectId;
  enrollmentReviewedAt?: Date;
  enrollmentReviewReason?: string;
  enrollmentId?: Types.ObjectId;
  finalStudentId?: string;
  finalAccountStatus?: FinalAccountStatus;
  applicationId: string;
  fullName: string;
  email: string;
  phone: string;
  collegeUniversity: string;
  course: string;
  branchStream: string;
  graduationYear: string;
  internshipTrack: string;
  skills: string[];
  internshipId?: Types.ObjectId;
  internshipTitle?: string;
  internshipDomain?: string;
  planCode?: InternshipPlanCode;
  selectedDuration?: SelectedDuration;
  durationMonths?: 1 | 3 | 6;
  price?: number;
  priceInPaise?: number;
  currency: "INR";
  consentTerms: boolean;
  consentPrivacy: boolean;
  consentDeclaration: boolean;
  emailVerified: boolean;
  emailVerifiedAt?: Date;
  status: ApplicationStatus;
  studentId?: string;
  assessmentStatus: AssessmentStatus;
  assessmentScore?: number;
  assessmentStartedAt?: Date;
  assessmentDeadline?: Date;
  internshipEligible: boolean;
  paymentStatus: PaymentStatus;
  paymentId?: string;
  paymentPaidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
export function getPlanPrice(planCode: InternshipPlanCode): number {
  return INTERNSHIP_PLAN_PRICES[planCode];
}
export function getPlanPriceInPaise(planCode: InternshipPlanCode): number {
  return INTERNSHIP_PLAN_PRICES_IN_PAISE[planCode];
}
export function getPlanDuration(planCode: InternshipPlanCode): SelectedDuration {
  return INTERNSHIP_PLAN_DURATIONS[planCode];
}
export function getPlanDurationMonths(planCode: InternshipPlanCode): 1 | 3 | 6 {
  return INTERNSHIP_PLAN_DURATION_MONTHS[planCode];
}
export function isInternshipPlanCode(value: unknown): value is InternshipPlanCode {
  return typeof value === "string" &&
    (PLAN_CODES as readonly string[]).includes(value);
}
function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}
function normalizeSkills(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      continue;
    }
    const skill = normalizeText(item);
    if (!skill || skill.length > 80) {
      continue;
    }
    const key = skill.toLocaleLowerCase("en");
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push(skill);
    if (normalized.length >= 20) {
      break;
    }
  }
  return normalized;
}
function createApplicationId(): string {
  return `CN-${new Date().getFullYear()}-${crypto.randomInt(100000, 1000000)}`;
}
type ApplicantAccessRecord = Pick<IApplication, "flowVersion" | "status" | "emailVerified" | "applicantId" | "applicantAccessStatus" | "applicantCredentialsIssuedAt" | "applicantCredentialsExpiresAt" | "paymentStatus" | "finalAccountStatus">;
export function getApplicationApplicantDeadline(application: ApplicantAccessRecord): Date | null {
  const issued = application.applicantCredentialsIssuedAt;
  const expires = application.applicantCredentialsExpiresAt;
  if (!(issued instanceof Date) || !(expires instanceof Date) ||
      !Number.isFinite(issued.getTime()) ||
      expires.getTime() - issued.getTime() !== APPLICANT_ACCESS_VALIDITY_MS) return null;
  return new Date(expires.getTime());
}
export function canApplicationApplicantAccess(application: ApplicantAccessRecord, now = new Date()): boolean {
  const deadline = getApplicationApplicantDeadline(application);
  return Boolean(application.flowVersion === 2 && application.status === "approved" &&
    application.emailVerified === true && /^CN-APP-[A-F0-9]{24}$/.test(application.applicantId ?? "") &&
    application.applicantAccessStatus === "active" &&
    application.paymentStatus !== "paid" &&
    (!application.finalAccountStatus || application.finalAccountStatus === "not_created") &&
    deadline && Number.isFinite(now.getTime()) &&
    application.applicantCredentialsIssuedAt &&
    application.applicantCredentialsIssuedAt.getTime() <= now.getTime() &&
    deadline.getTime() > now.getTime());
}
const applicationSchema = new Schema<IApplication>(
  {
    flowVersion: { type: Number, enum: [1, 2], default: undefined, immutable: true },
    applicantId: { type: String, trim: true, maxlength: 80 },
    applicantAccessStatus: { type: String, enum: ["pending", "active", "closed"] },
    applicantCredentialsIssuedAt: { type: Date },
    applicantCredentialsExpiresAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId },
    approvedAt: { type: Date },
    selectionAssessmentId: { type: Schema.Types.ObjectId, ref: "Assessment" },
    selectionAttemptId: { type: Schema.Types.ObjectId },
    selectionAssessmentDomain: { type: String, trim: true, maxlength: 120 },
    selectionAssessmentMarks: { type: Number, min: 0, max: 90, validate: Number.isInteger },
    selectionPassingMarks: { type: Number, min: 1, max: 90, validate: Number.isInteger },
    selectionCompletedAt: { type: Date },
    planSelectedAt: { type: Date },
    enrollmentReviewStatus: { type: String, enum: ["not_ready", "pending", "on_hold", "approved", "rejected"] },
    enrollmentReviewedBy: { type: Schema.Types.ObjectId },
    enrollmentReviewedAt: { type: Date },
    enrollmentReviewReason: { type: String, trim: true, maxlength: 1000 },
    enrollmentId: { type: Schema.Types.ObjectId },
    finalStudentId: { type: String, trim: true, maxlength: 80 },
    finalAccountStatus: { type: String, enum: ["not_created", "activation_pending", "active"] },
    applicationId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      immutable: true,
      minlength: 5,
      maxlength: 50,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      validate: {
        validator(value: string): boolean {
          return typeof value === "string" && EMAIL_REGEX.test(value);
        },
        message: "Please provide a valid email address.",
      },
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 16,
      validate: {
        validator(value: string): boolean {
          return typeof value === "string" && PHONE_REGEX.test(value);
        },
        message: "Please provide a valid international phone number.",
      },
    },
    collegeUniversity: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 200,
    },
    course: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    branchStream: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    graduationYear: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator(value: string): boolean {
          const year = Number(value);
          return /^\d{4}$/.test(value) &&
            Number.isInteger(year) &&
            year >= 2020 &&
            year <= 2050;
        },
        message: "Graduation year must be between 2020 and 2050.",
      },
    },
    internshipTrack: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    skills: {
      type: [String],
      required: true,
      default: [],
      validate: {
        validator(value: string[]): boolean {
          return Array.isArray(value) &&
            value.length >= 1 &&
            value.length <= 20 &&
            value.every(
              (skill) =>
                typeof skill === "string" &&
                skill.trim().length >= 1 &&
                skill.trim().length <= 80,
            );
        },
        message: "Select between 1 and 20 valid skills.",
      },
    },
    internshipId: {
      type: Schema.Types.ObjectId,
      ref: "Internship",
      default: undefined,
    },
    internshipTitle: {
      type: String,
      default: undefined,
      trim: true,
      maxlength: 200,
    },
    internshipDomain: {
      type: String,
      default: undefined,
      trim: true,
      maxlength: 120,
    },
    planCode: {
      type: String,
      enum: {
        values: PLAN_CODES,
        message: "Invalid internship plan code.",
      },
      default: undefined,
    },
    selectedDuration: {
      type: String,
      enum: {
        values: DURATIONS,
        message: "Selected duration must be 1 Month, 3 Months, or 6 Months.",
      },
      default: undefined,
    },
    durationMonths: {
      type: Number,
      enum: [1, 3, 6],
      default: undefined,
    },
    price: {
      type: Number,
      min: 0,
      default: undefined,
      validate: {
        validator(value: number): boolean {
          return Number.isFinite(value) && value >= 0;
        },
        message: "Price must be a valid non-negative number.",
      },
    },
    priceInPaise: {
      type: Number,
      min: 0,
      default: undefined,
      validate: {
        validator(value: number): boolean {
          return Number.isSafeInteger(value) && value >= 0;
        },
        message: "Price in paise must be a valid non-negative integer.",
      },
    },
    currency: {
      type: String,
      enum: ["INR"],
      required: true,
      default: "INR",
      immutable: true,
    },
    consentTerms: {
      type: Boolean,
      required: true,
      validate: {
        validator(value: boolean): boolean {
          return value === true;
        },
        message: "Terms & Conditions must be accepted.",
      },
    },
    consentPrivacy: {
      type: Boolean,
      required: true,
      validate: {
        validator(value: boolean): boolean {
          return value === true;
        },
        message: "Privacy Policy must be accepted.",
      },
    },
    consentDeclaration: {
      type: Boolean,
      required: true,
      validate: {
        validator(value: boolean): boolean {
          return value === true;
        },
        message: "Declaration must be accepted.",
      },
    },
    emailVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    emailVerifiedAt: {
      type: Date,
      default: undefined,
    },
    status: {
      type: String,
      required: true,
      enum: APPLICATION_STATUSES,
      default: "pending",
    },
    studentId: {
      type: String,
      default: undefined,
      trim: true,
      maxlength: 50,
    },
    assessmentStatus: {
      type: String,
      required: true,
      enum: ASSESSMENT_STATUSES,
      default: "not_started",
    },
    assessmentScore: {
      type: Number,
      min: 0,
      max: 100,
      default: undefined,
      validate: {
        validator(value: number): boolean {
          return Number.isFinite(value) && value >= 0 && value <= 100;
        },
        message: "Assessment score must be between 0 and 100.",
      },
    },
    assessmentStartedAt: {
      type: Date,
      default: undefined,
    },
    assessmentDeadline: {
      type: Date,
      default: undefined,
    },
    internshipEligible: {
      type: Boolean,
      required: true,
      default: false,
    },
    paymentStatus: {
      type: String,
      required: true,
      enum: PAYMENT_STATUSES,
      default: function (this: IApplication): PaymentStatus {
        return this.flowVersion === 2 && !this.planCode ? "not_required" : "pending";
      },
    },
    paymentId: {
      type: String,
      default: undefined,
      trim: true,
      maxlength: 150,
    },
    paymentPaidAt: {
      type: Date,
      default: undefined,
    },
  },
  {
    timestamps: true,
    strict: true,
    strictQuery: true,
    autoIndex: process.env.NODE_ENV !== "production",
    versionKey: false,
    minimize: true,
  },
);
applicationSchema.pre("validate", async function () {
  const application = this as IApplication;
  if (typeof application.email === "string") {
    application.email = application.email.trim().toLowerCase();
  }
  if (typeof application.fullName === "string") {
    application.fullName = normalizeText(application.fullName);
  }
  if (typeof application.phone === "string") {
    application.phone = application.phone.trim();
  }
  if (typeof application.collegeUniversity === "string") {
    application.collegeUniversity = normalizeText(application.collegeUniversity);
  }
  if (typeof application.course === "string") {
    application.course = normalizeText(application.course);
  }
  if (typeof application.branchStream === "string") {
    application.branchStream = normalizeText(application.branchStream);
  }
  if (typeof application.graduationYear === "string") {
    application.graduationYear = application.graduationYear.trim();
  }
  if (typeof application.internshipTrack === "string") {
    application.internshipTrack = normalizeText(application.internshipTrack);
  }
  if (
    (!application.internshipDomain || !application.internshipDomain.trim()) &&
    application.internshipTrack
  ) {
    application.internshipDomain = application.internshipTrack;
  }
  if (typeof application.internshipTitle === "string") {
    application.internshipTitle = normalizeText(application.internshipTitle);
  }
  if (typeof application.internshipDomain === "string") {
    application.internshipDomain = normalizeText(application.internshipDomain);
  }
  if (application.isNew || application.isModified("skills")) {
    application.skills = normalizeSkills(application.skills);
  }
  if (typeof application.studentId === "string") {
    application.studentId = application.studentId.trim() || undefined;
  }
  if (application.planCode && isInternshipPlanCode(application.planCode) && (application.isNew || application.isModified("planCode"))) {
    application.selectedDuration = getPlanDuration(application.planCode);
    application.durationMonths = getPlanDurationMonths(application.planCode);
    application.price = getPlanPrice(application.planCode);
    application.priceInPaise = getPlanPriceInPaise(application.planCode);
    application.currency = "INR";
  }
  if (!application.applicationId) {
    application.applicationId = createApplicationId();
  }
});
applicationSchema.pre("validate", async function () {
  const application = this as IApplication;
  const planChanged = application.isNew || ["planCode", "selectedDuration", "durationMonths", "price", "priceInPaise"].some((path) => application.isModified(path));
  if (!planChanged && !application.isModified("paymentStatus")) return;
  if (!application.planCode) {
    if (application.paymentStatus === "paid" || [application.selectedDuration, application.durationMonths, application.price, application.priceInPaise].some((value) => value != null)) {
      application.invalidate("planCode", "A valid plan is required for pricing or paid enrollment.");
    }
    return;
  }
  if (!isInternshipPlanCode(application.planCode)) {
    application.invalidate("planCode", "Invalid internship plan code.");
    return;
  }
  const expectedPrice = getPlanPrice(application.planCode);
  const expectedPriceInPaise = getPlanPriceInPaise(application.planCode);
  const expectedDuration = getPlanDuration(application.planCode);
  const expectedMonths = getPlanDurationMonths(application.planCode);
  if (
    application.selectedDuration !== expectedDuration ||
    application.durationMonths !== expectedMonths ||
    application.price !== expectedPrice ||
    application.priceInPaise !== expectedPriceInPaise ||
    application.currency !== "INR"
  ) {
    application.invalidate("planCode", "Internship plan pricing or duration does not match the selected plan.");
  }
});
applicationSchema.pre("validate", async function () {
  const application = this as IApplication;
  if (
    application.assessmentStartedAt &&
    application.assessmentDeadline &&
    application.assessmentDeadline.getTime() < application.assessmentStartedAt.getTime()
  ) {
    application.invalidate("assessmentDeadline", "Assessment deadline cannot be earlier than its start time.");
  }
});
applicationSchema.pre("validate", function () {
  const application = this as IApplication;
  if (application.isModified("status") && application.status === "approved" && !application.emailVerified) {
    application.invalidate("emailVerified", "Email verification is required before approval.");
  }
  if (application.isModified("assessmentStatus") && application.assessmentStatus === "active" && application.status !== "approved") {
    application.invalidate("assessmentStatus", "Application approval is required before assessment access.");
  }
  if (application.isModified("internshipEligible") && application.internshipEligible && (application.status !== "approved" || application.assessmentStatus !== "passed")) {
    application.invalidate("internshipEligible", "An approved application and passed assessment are required.");
  }
  if (application.isModified("paymentStatus") && application.paymentStatus === "paid") {
    if (application.status !== "approved" || application.assessmentStatus !== "passed") {
      application.invalidate("paymentStatus", "Approved application and passed assessment are required for paid enrollment.");
    }
    if (!application.paymentId || !application.paymentPaidAt || !Number.isFinite(application.paymentPaidAt.getTime())) {
      application.invalidate("paymentStatus", "Payment reference and verification timestamp are required.");
    }
  }
});
applicationSchema.pre("validate", function () {
  const a = this as IApplication;
  if (a.flowVersion !== 2) return;
  const fail = (path: string, message: string) => a.invalidate(path, message);
  const domain = (value?: string) => String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 150);
  const now = Date.now();
  const historical = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime()) && value.getTime() <= now;
  const approved = a.status === "approved";
  const passed = a.assessmentStatus === "passed";
  const paid = a.paymentStatus === "paid";
  const hasCredentialTiming = a.applicantCredentialsIssuedAt != null || a.applicantCredentialsExpiresAt != null;
  const credentialDeadline = getApplicationApplicantDeadline(a);
  if (hasCredentialTiming && (!credentialDeadline || !historical(a.applicantCredentialsIssuedAt) ||
      !historical(a.approvedAt) || (a.applicantCredentialsIssuedAt?.getTime() ?? 0) < a.approvedAt.getTime())) {
    fail("applicantCredentialsExpiresAt", "Applicant credentials require an original issuance timestamp and exact 72-hour validity.");
  }
  if (credentialDeadline && a.applicantAccessStatus === "active" &&
      (credentialDeadline.getTime() <= now || paid)) {
    a.applicantAccessStatus = "closed";
  }
  if (a.finalStudentId && (
      !/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(a.finalStudentId) ||
      a.finalStudentId.toUpperCase() === a.applicantId?.toUpperCase() ||
      a.finalStudentId.toUpperCase() === a.studentId?.toUpperCase())) {
    fail("finalStudentId", "Permanent intern identity must be independent of applicant credentials.");
  }
  if (credentialDeadline && historical(a.planSelectedAt) &&
      a.planSelectedAt.getTime() >= credentialDeadline.getTime()) {
    fail("planSelectedAt", "Plan selection cannot extend the original applicant credential window.");
  }
  if (!domain(a.internshipTrack) || domain(a.internshipDomain) !== domain(a.internshipTrack)) {
    fail("internshipDomain", "Selected domain must match the application domain.");
  }
  if (approved && (!a.emailVerified || !historical(a.emailVerifiedAt) || !a.approvedBy || !historical(a.approvedAt) || a.emailVerifiedAt.getTime() > a.approvedAt.getTime() || !/^CN-APP-[A-F0-9]{24}$/.test(a.applicantId ?? "") || !a.studentId)) {
    fail("status", "Verified email, approval actor, timestamp and applicant ID are required.");
  }
  if (a.applicantAccessStatus === "active" && (!approved || !credentialDeadline)) {
    fail("applicantAccessStatus", "Application approval is required.");
  }
  if (a.assessmentStatus !== "not_started") {
    if (!approved || !a.selectionAssessmentId || !a.selectionAttemptId || domain(a.selectionAssessmentDomain) !== domain(a.internshipTrack)) {
      fail("assessmentStatus", "An approved application and matching domain selection attempt are required.");
    }
    if (!historical(a.assessmentStartedAt) || !(a.assessmentDeadline instanceof Date) || a.assessmentDeadline.getTime() - a.assessmentStartedAt.getTime() !== 90 * 60_000) {
      fail("assessmentDeadline", "Valid assessment timing is required.");
    }
  }
  if (a.assessmentStatus !== "not_started" && a.selectionPassingMarks !== 36) {
    fail("selectionPassingMarks", "Valid published passing marks are required.");
  }
  if (a.assessmentStatus === "active" && (a.selectionCompletedAt != null || a.selectionAssessmentMarks != null || a.assessmentScore != null)) {
    fail("assessmentStatus", "An active assessment cannot contain a final result.");
  }
  if (passed || a.assessmentStatus === "failed") {
    const marks = a.selectionAssessmentMarks;
    const threshold = a.selectionPassingMarks;
    if (marks == null || threshold == null || !Number.isInteger(marks) || marks < 0 || marks > 90 || a.assessmentScore !== marks || !historical(a.selectionCompletedAt) || !historical(a.assessmentStartedAt) || a.selectionCompletedAt < a.assessmentStartedAt || (marks >= threshold) !== passed) {
      fail("assessmentStatus", "Selection result must match verified marks and passing threshold.");
    }
  }
  if (a.internshipEligible !== (approved && passed)) {
    fail("internshipEligible", "Eligibility must match the selection result.");
  }
  if (a.isNew || a.isModified("planCode") || a.isModified("paymentStatus")) {
    if (a.planCode && a.paymentStatus === "not_required") {
      fail("paymentStatus", "A selected plan requires a pending, failed or verified payment state.");
    }
    if (!a.planCode && a.paymentStatus === "failed") {
      fail("paymentStatus", "A failed checkout requires a selected plan.");
    }
  }
  if (a.planCode && (!approved || !passed || !credentialDeadline || !a.internshipId || !a.planSelectedAt)) {
    fail("planCode", "A qualified applicant and selected internship are required.");
  }
  if (a.planCode && (!historical(a.planSelectedAt) || !historical(a.selectionCompletedAt) || a.planSelectedAt < a.selectionCompletedAt || a.planSelectedAt.getTime() >= a.selectionCompletedAt.getTime() + 72 * 3600_000)) {
    fail("planSelectedAt", "Plan selection must occur within 72 hours of the official result.");
  }
  if (paid && (!approved || !passed || !a.planCode || !a.paymentId || !a.paymentPaidAt)) {
    fail("paymentStatus", "Verified payment requires a qualified applicant and selected plan.");
  }
  if (paid && (!historical(a.paymentPaidAt) || !historical(a.planSelectedAt) || a.paymentPaidAt < a.planSelectedAt || !/^pay_[A-Za-z0-9]+$/.test(a.paymentId ?? ""))) {
    fail("paymentPaidAt", "Valid captured payment reference and chronological payment timestamp are required.");
  }
  if (a.planCode && isInternshipPlanCode(a.planCode) && (a.price !== getPlanPrice(a.planCode) || a.priceInPaise !== getPlanPriceInPaise(a.planCode) || a.durationMonths !== getPlanDurationMonths(a.planCode) || a.selectedDuration !== getPlanDuration(a.planCode) || a.currency !== "INR")) {
    fail("planCode", "Selected plan pricing and duration must match the official catalog.");
  }
  const review = a.enrollmentReviewStatus ?? "not_ready";
  if (review !== "not_ready" && !paid) fail("enrollmentReviewStatus", "Verified payment is required before review.");
  if (paid && review === "not_ready") fail("enrollmentReviewStatus", "Paid applications must enter enrollment review.");
  if (["approved", "rejected", "on_hold"].includes(review) && (!a.enrollmentReviewedBy || !historical(a.enrollmentReviewedAt) || !historical(a.paymentPaidAt) || a.enrollmentReviewedAt < a.paymentPaidAt)) {
    fail("enrollmentReviewedBy", "Review actor and timestamp are required.");
  }
  if (["rejected", "on_hold"].includes(review) && !a.enrollmentReviewReason) fail("enrollmentReviewReason", "Review reason is required.");
  if (review === "approved") {
    if (!a.enrollmentId || !a.finalStudentId || !a.finalAccountStatus || a.finalAccountStatus === "not_created" || a.applicantAccessStatus !== "closed") {
      fail("enrollmentReviewStatus", "Final approval requires enrollment, final account and closed applicant access.");
    }
  } else if (a.enrollmentId || a.finalStudentId || (a.finalAccountStatus && a.finalAccountStatus !== "not_created")) {
    fail("finalAccountStatus", "Final account requires enrollment approval.");
  }
});
applicationSchema.pre("save", async function () {
  if (this.isNew || !["applicantCredentialsIssuedAt", "applicantCredentialsExpiresAt", "planCode", "price", "priceInPaise", "paymentId", "paymentPaidAt"].some(path => this.isModified(path))) return;
  const model = this.constructor as Model<IApplication>;
  const previous = await model.findById(this._id).select("applicantCredentialsIssuedAt applicantCredentialsExpiresAt paymentStatus paymentId paymentPaidAt planCode price priceInPaise").session(this.$session() ?? null).lean().exec();
  if (!previous) throw new Error("Application no longer exists.");
  for (const path of ["applicantCredentialsIssuedAt", "applicantCredentialsExpiresAt"] as const) {
    if (previous[path] && previous[path]?.getTime() !== this[path]?.getTime()) throw new Error("Original applicant credential timing cannot change.");
  }
  if (previous.paymentStatus === "paid" || previous.paymentId || previous.paymentPaidAt) {
    for (const path of ["planCode", "price", "priceInPaise", "paymentId"] as const) {
      if (previous[path] !== this[path]) throw new Error("Verified payment evidence locks enrollment details.");
    }
    if (previous.paymentPaidAt?.getTime() !== this.paymentPaidAt?.getTime()) throw new Error("Payment timestamp cannot change.");
  }
});
applicationSchema.pre(["updateOne", "updateMany", "findOneAndUpdate"], function () {
  if (Array.isArray(this.getUpdate())) throw new Error("Aggregation pipeline updates are not permitted for applications.");
  const update = this.getUpdate() as Record<string, unknown> | null;
  if (!update) return;
  const protectedTiming = ["applicantCredentialsIssuedAt", "applicantCredentialsExpiresAt"];
  const set = (update.$set ?? {}) as Record<string, unknown>;
  const touchesTiming = protectedTiming.some(path => Object.prototype.hasOwnProperty.call(set, path));
  for (const [operator, value] of Object.entries(update)) {
    if (operator === "$set" || !value || typeof value !== "object") continue;
    if (Object.keys(value).some(path => protectedTiming.includes(path)) || (operator === "$rename" && Object.values(value).some(path => typeof path === "string" && protectedTiming.includes(path)))) throw new Error("Applicant credential timing cannot be removed or renamed.");
  }
  if (protectedTiming.some(path => Object.prototype.hasOwnProperty.call(update, path))) throw new Error("Use guarded credential issuance.");
  if (touchesTiming) {
    const issued = set.applicantCredentialsIssuedAt;
    const expires = set.applicantCredentialsExpiresAt;
    if (!(issued instanceof Date) || !(expires instanceof Date) || !Number.isFinite(issued.getTime()) || issued.getTime() > Date.now() || expires.getTime() - issued.getTime() !== APPLICANT_ACCESS_VALIDITY_MS) throw new Error("Invalid original credential window.");
    this.setQuery({ $and: [this.getFilter(), { applicantCredentialsIssuedAt: null, applicantCredentialsExpiresAt: null }] });
  }
  this.setOptions({ runValidators: true, context: "query" });
});
applicationSchema.index({ assessmentStatus: 1, assessmentDeadline: 1 });
applicationSchema.index({ applicantAccessStatus: 1, applicantCredentialsExpiresAt: 1 });
applicationSchema.index({ paymentStatus: 1, enrollmentReviewStatus: 1, createdAt: -1 });
applicationSchema.index({ selectionAttemptId: 1 }, { unique: true, partialFilterExpression: { flowVersion: 2, selectionAttemptId: { $type: "objectId" } } });
applicationSchema.index({ applicantId: 1 }, { unique: true, partialFilterExpression: { applicantId: { $type: "string" } } });
applicationSchema.index({ finalStudentId: 1 }, { unique: true, partialFilterExpression: { finalStudentId: { $type: "string" } } });
applicationSchema.index({ internshipDomain: 1, enrollmentReviewStatus: 1, createdAt: -1 });
applicationSchema.index({ createdAt: -1 });
applicationSchema.index({ status: 1, createdAt: -1 });
applicationSchema.index({ assessmentStatus: 1, createdAt: -1 });
applicationSchema.index({ paymentStatus: 1, createdAt: -1 });
applicationSchema.index({ studentId: 1 });
applicationSchema.index({ internshipId: 1, createdAt: -1 });
applicationSchema.index({ internshipDomain: 1, status: 1, createdAt: -1 });
applicationSchema.index({ internshipDomain: 1, assessmentStatus: 1, createdAt: -1 });
applicationSchema.index({ internshipDomain: 1, paymentStatus: 1, createdAt: -1 });
applicationSchema.index({ internshipDomain: 1, planCode: 1, selectedDuration: 1, createdAt: -1 });
applicationSchema.index({ planCode: 1, selectedDuration: 1, createdAt: -1 });
applicationSchema.index({ internshipEligible: 1, createdAt: -1 });
applicationSchema.index({ emailVerified: 1, status: 1, createdAt: -1 });
applicationSchema.index({ internshipTrack: 1, status: 1, createdAt: -1 });
applicationSchema.index({ paymentId: 1 });
export { applicationSchema };
const Application: Model<IApplication> =
  (mongoose.models.Application as Model<IApplication>) ||
  mongoose.model<IApplication>("Application", applicationSchema);
export default Application;
