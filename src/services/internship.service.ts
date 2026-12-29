import "server-only";
import type { ClientSession } from "mongoose";

import InternshipModel from "@/models/Internship";
import StudentModel from "@/models/Student";
import Payment, { PAYMENT_PLAN_CONFIG, hasVerifiedPaymentEvidence, hasClosedUnpaidCheckoutEvidence } from "@/models/Payment";
import { ASSESSMENT_CONSTANTS, getAssessmentAttemptModel, getAssessmentPlanEligibility, getVerifiedAssessmentPlanEligibility } from "@/models/AssessmentAttempt";
import Application, { INTERNSHIP_PLAN_PRICES, INTERNSHIP_PLAN_PRICES_IN_PAISE, type PaymentStatus as ApplicationPaymentStatus } from "@/models/Application";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import connectDB from "@/lib/db";

import {
  INTERNSHIP_PLANS,
  type InternshipPlan,
  type ServiceResult,
} from "@/services/student.service";

export type { InternshipPlan };

export type InternshipPlanCode =
  | "ONE_MONTH"
  | "THREE_MONTHS"
  | "SIX_MONTHS";

export const INTERNSHIP_FLOW_LIMITS = Object.freeze({
  PLAN_SELECTION_HOURS: ASSESSMENT_CONSTANTS.PLAN_SELECTION_WINDOW_HOURS,
  CHECKOUT_MINUTES: 10,
  INITIAL_CREDENTIALS_DAYS: 3,
  CURRENCY: "INR",
});

export const INTERNSHIP_PLAN_CONFIGURATION = Object.freeze({
  ONE_MONTH: Object.freeze({
    name: "1 Month",
    legacyCode: "1 month",
    durationMonths: 1,
    durationDays: 30,
    amount: INTERNSHIP_PLAN_PRICES.ONE_MONTH,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.ONE_MONTH,
    currency: "INR",
  }),
  THREE_MONTHS: Object.freeze({
    name: "3 Months",
    legacyCode: "3 months",
    durationMonths: 3,
    durationDays: 90,
    amount: INTERNSHIP_PLAN_PRICES.THREE_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.THREE_MONTHS,
    currency: "INR",
  }),
  SIX_MONTHS: Object.freeze({
    name: "6 Months",
    legacyCode: "6 months",
    durationMonths: 6,
    durationDays: 180,
    amount: INTERNSHIP_PLAN_PRICES.SIX_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.SIX_MONTHS,
    currency: "INR",
  }),
});

export interface InternshipPlanDetails {
  code: InternshipPlan;
  planCode: InternshipPlanCode;
  name: string;
  durationMonths: number;
  durationDays: number;
  amount: number;
  currency: string;
  amountInPaise: number;
}

export interface InternshipEligibility {
  eligible: boolean;
  applicationApproved: boolean;
  assessmentPassed: boolean;
  internshipApplicationAllowed: boolean;
  internshipStatus: string;
  selectedPlan: string;
  selectedTrack: string;
  paymentStatus: string;
  paymentAmount: number;
  paymentCurrency: string;
  studentOpsApprovalStatus: string;
  studentOpsStatus: string;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
  reasonCode: string;
  reason: string;
  planCode?: InternshipPlanCode | "";
  selectionWindowStartedAt?: Date | null;
  selectionDeadlineAt?: Date | null;
  selectionWindowExpired?: boolean;
  selectionRemainingSeconds?: number;
  checkoutExpiresAt?: Date | null;
  checkoutExpired?: boolean;
  checkoutRemainingSeconds?: number;
  paymentVerified?: boolean;
  mainAdminApproved?: boolean;
}

export interface InternshipStatus {
  internshipId: string;
  studentId: string;
  applicationId: string;
  fullName: string;
  email: string;
  internshipTrack: string;
  internshipPlan: string;
  internshipPlanName: string;
  durationMonths: number;
  durationDays: number;
  internshipStatus: string;
  startPreference: string;
  internshipSelectionAt: Date | null;
  paymentStatus: string;
  paymentAmount: number;
  paymentCurrency: string;
  paymentCompletedAt: Date | null;
  studentOpsApprovalStatus: string;
  studentOpsStatus: string;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
  internshipStartDate: Date | null;
  internshipEndDate: Date | null;
  internshipPlanCode?: InternshipPlanCode | "";
  mainAdminApproved?: boolean;
  assessmentPassed?: boolean;
  paymentVerified?: boolean;
  paymentVerifiedAt?: Date | null;
  selectionWindowStartedAt?: Date | null;
  selectionDeadlineAt?: Date | null;
  selectionWindowExpired?: boolean;
  selectionRemainingSeconds?: number;
  checkoutExpiresAt?: Date | null;
  checkoutExpired?: boolean;
  checkoutRemainingSeconds?: number;
  internshipRemainingDays?: number;
  internshipExpired?: boolean;
  dashboardCredentialsGenerated?: boolean;
  dashboardCredentialsExpiresAt?: Date | null;
  dashboardAccountLocked?: boolean;
}

export interface SelectInternshipServiceInput {
  internshipId: string;
  studentId: string;
  plan: InternshipPlan | InternshipPlanCode;
  track: string;
  startPreference?: string;
}

export interface InternshipPaymentReadiness {
  ready: boolean;
  reasonCode: string;
  reason: string;
  studentId: string;
  planCode: string;
  planName: string;
  amount: number;
  amountInPaise: number;
  currency: string;
  paymentStatus: string;
  internshipStatus: string;
  pricingAuthoritative: true;
  canonicalPlanCode?: InternshipPlanCode | "";
  selectionDeadlineAt?: Date | null;
  selectionRemainingSeconds?: number;
  checkoutExpiresAt?: Date | null;
  checkoutRemainingSeconds?: number;
  existingOrder?: boolean;
  canResumeCheckout?: boolean;
  reconciliationRequired?: boolean;
}

export interface InternshipOperationsStatus {
  studentId: string;
  paymentCompleted: boolean;
  paymentStatus: string;
  internshipStatus: string;
  studentOpsApprovalStatus: string;
  studentOpsStatus: string;
  readyForOperationsReview: boolean;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
  dashboardActivationAllowed: boolean;
  reasonCode: string;
  reason: string;
  mainAdminApproved?: boolean;
  assessmentPassed?: boolean;
  paymentVerified?: boolean;
  credentialsGenerated?: boolean;
  credentialsExpired?: boolean;
}

export interface InternshipDashboardState {
  studentId: string;
  paymentCompleted: boolean;
  operationsApproved: boolean;
  dashboardStatus: string;
  dashboardLoginEnabled: boolean;
  internshipActive: boolean;
  allowed: boolean;
  reasonCode: string;
  reason: string;
  mainAdminApproved?: boolean;
  assessmentPassed?: boolean;
  paymentVerified?: boolean;
  internshipExpired?: boolean;
  internshipRemainingDays?: number;
  accountLocked?: boolean;
  credentialsExpired?: boolean;
}

export interface InternshipSummary {
  status: InternshipStatus;
  eligibility: InternshipEligibility;
  plans: InternshipPlanDetails[];
}

export interface InternshipWindow {
  startedAt: Date | null;
  deadlineAt: Date | null;
  expired: boolean;
  remainingSeconds: number;
  valid: boolean;
}

export interface InternshipCheckoutWindow {
  createdAt: Date | null;
  expiresAt: Date | null;
  expired: boolean;
  remainingSeconds: number;
  valid: boolean;
  hasOrder: boolean;
}

export interface InternshipPricingValidation {
  valid: boolean;
  plan: InternshipPlanDetails | null;
  reasonCode: string;
  reason: string;
}

export interface InternshipAmountVerification {
  valid: boolean;
  plan: InternshipPlanDetails | null;
  expectedAmount: number;
  receivedAmount: number;
  expectedCurrency: string;
  receivedCurrency: string;
  reasonCode: string;
  reason: string;
}

type StudentRecord = Record<string, unknown>;

type InternshipLifecycleInput = Pick<
  InternshipStatus,
  | "internshipStatus"
  | "paymentStatus"
  | "studentOpsApprovalStatus"
  | "studentOpsStatus"
  | "dashboardStatus"
  | "dashboardLoginEnabled"
> &
  Partial<
    Pick<
      InternshipStatus,
      | "paymentVerified"
      | "mainAdminApproved"
      | "assessmentPassed"
      | "internshipExpired"
      | "dashboardAccountLocked"
      | "dashboardCredentialsGenerated"
      | "dashboardCredentialsExpiresAt"
      | "internshipStartDate"
      | "internshipEndDate"
    >
  >;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const SELECTION_WINDOW_MS =
  INTERNSHIP_FLOW_LIMITS.PLAN_SELECTION_HOURS *
  HOUR_MS;

const CHECKOUT_WINDOW_MS =
  INTERNSHIP_FLOW_LIMITS.CHECKOUT_MINUTES *
  MINUTE_MS;

const CREDENTIALS_WINDOW_MS =
  INTERNSHIP_FLOW_LIMITS.INITIAL_CREDENTIALS_DAYS *
  DAY_MS;

const DEFAULT_CURRENCY =
  INTERNSHIP_FLOW_LIMITS.CURRENCY;

const MAX_STUDENT_ID_LENGTH = 100;
const MAX_APPLICATION_ID_LENGTH = 150;
const MAX_TRACK_LENGTH = 150;
const MAX_START_PREFERENCE_LENGTH = 100;
const MAX_NAME_LENGTH = 150;
const MAX_EMAIL_LENGTH = 254;

const VALID_SELECTION_PAYMENT_STATUSES =
  new Set([
    "not_required",
    "unpaid",
    "pending",
    "failed",
    "expired",
  ]);

const VALID_APPLICATION_SELECTION_PAYMENT_STATUSES =
  new Set<ApplicationPaymentStatus>([
    "not_required",
    "pending",
    "failed",
  ]);

const VALID_CHECKOUT_PAYMENT_STATUSES =
  new Set([
    "pending",
    "failed",
    "expired",
  ]);

const VALID_SELECTION_INTERNSHIP_STATUSES =
  new Set([
    "",
    "locked",
    "available",
    "not-started",
    "selected",
    "payment-pending",
  ]);

const TERMINAL_INTERNSHIP_STATUSES =
  new Set([
    "completed",
    "expired",
    "rejected",
    "cancelled",
    "suspended",
  ]);

const TERMINAL_OPERATIONS_STATUSES =
  new Set([
    "completed",
    "expired",
    "rejected",
    "suspended",
    "cancelled",
  ]);

const VERIFIED_PAYMENT_SOURCES =
  new Set([
    "razorpay_checkout",
    "razorpay_webhook",
    "admin_reconciliation",
  ]);

const PLAN_CODES: InternshipPlanCode[] = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
];

const STUDENT_PROJECTION = [
  "_id",
  "studentId",
  "applicationId",
  "dashboardStudentId",
  "dateOfBirth",
  "credentialsGeneratedAt",
  "credentialsExpiresAt",
  "journeyExpiresAt",
  "fullName",
  "email",
  "emailVerified",
  "lockedUntil",
  "initialCredentialsRevokedAt",
  "internshipPlanRevision",
  "paymentRefundAmount",
  "paymentGatewayOrderStatus",
  "isActive",
  "accountLocked",
  "loginEnabled",
  "paymentReconciliationRequired",
  "operationsSyncStatus",
  "paymentGatewayPaymentStatus",
  "flowVersion",
  "applicantId",
  "applicationDomain",
  "selectionAssessmentDomain",
  "selectionAssessmentId",
  "selectionAttemptId",
  "assessmentDomain",
  "selectedInternshipDomain",
  "internshipDomain",
  "selectedDomain",
  "applicationStatus",
  "adminApprovalStatus",
  "adminApprovedAt",
  "adminApprovedBy",
  "assessmentStatus",
  "assessmentScore",
  "assessmentPassingScore",
  "assessmentEvaluatedAt",
  "assessmentSubmittedAt",
  "resultStatus",
  "resultDeclaredAt",
  "resultVisibleAt",
  "internshipApplicationAllowed",
  "internshipId",
  "internshipTrack",
  "internshipPlan",
  "internshipPlanCode",
  "internshipDurationMonths",
  "internshipDurationDays",
  "internshipStatus",
  "internshipSelectionAt",
  "internshipSelectionWindowStartedAt",
  "internshipSelectionDeadlineAt",
  "internshipSelectionWindowExpired",
  "internshipSelectionExpiredAt",
  "internshipStartDate",
  "internshipEndDate",
  "internshipStartedAt",
  "internshipEndsAt",
  "startPreference",
  "journeyExpired",
  "paymentStatus",
  "paymentAmount",
  "paymentCurrency",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "paymentVerificationSource",
  "paymentExpiredAt",
  "paymentRefundedAt",
  "razorpayOrderId",
  "razorpayPaymentId",
  "razorpayCheckoutCreatedAt",
  "razorpayCheckoutExpiresAt",
  "paymentAttemptGroupId",
  "checkoutRevision",
  "checkoutLifecycleStatus",
  "checkoutClosedAt",
  "checkoutCloseReason",
  "studentOpsApprovalStatus",
  "studentOpsApprovedAt",
  "studentOpsApprovedBy",
  "studentOpsStatus",
  "dashboardStatus",
  "dashboardLoginEnabled",
  "dashboardCredentialsGenerated",
  "dashboardCredentialsGeneratedAt",
  "dashboardCredentialsExpiresAt",
  "dashboardPasswordChangedAt",
  "dashboardMustChangePassword",
  "dashboardAccountLocked",
  "dashboardLockedUntil",
  "dashboardDeactivatedAt",
  "updatedAt",
].join(" ");

export class InternshipServiceError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
  ) {
    super(message);

    this.name = "InternshipServiceError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function cleanString(
  value: unknown,
  maxLength = 500,
): string {
  if (
    typeof value !== "string" ||
    value.length > maxLength * 4 ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    return "";
  }

  const normalized = value
    .normalize("NFKC")
    .trim();

  return normalized.length <= maxLength
    ? normalized
    : "";
}

function normalizeId(
  value: unknown,
): string {
  const id = cleanString(
    value,
    MAX_STUDENT_ID_LENGTH,
  ).toUpperCase();

  if (
    !id ||
    !/^[A-Z0-9][A-Z0-9_-]*$/.test(id)
  ) {
    return "";
  }

  return id;
}

function normalizeTrack(
  value: unknown,
): string {
  return cleanString(
    value,
    MAX_TRACK_LENGTH,
  );
}

function normalizeStartPreference(
  value: unknown,
): string {
  return cleanString(
    value,
    MAX_START_PREFERENCE_LENGTH,
  );
}

function normalizeCurrency(
  value: unknown,
): string {
  return cleanString(
    value,
    3,
  ).toUpperCase();
}

function normalizeStatus(
  value: unknown,
): string {
  return cleanString(
    value,
    80,
  ).toLowerCase();
}

function normalizeEmail(
  value: unknown,
): string {
  return cleanString(
    value,
    MAX_EMAIL_LENGTH,
  ).toLowerCase();
}

function numberValue(
  value: unknown,
  fallback = 0,
): number {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return fallback;
  }

  if (
    typeof value === "string" &&
    !/^\d+(?:\.\d+)?$/.test(
      value.trim(),
    )
  ) {
    return fallback;
  }

  const result = Number(value);

  return Number.isFinite(result)
    ? result
    : fallback;
}

function nonNegativeNumber(
  value: unknown,
  fallback = 0,
): number {
  const result = numberValue(
    value,
    fallback,
  );

  return result >= 0
    ? result
    : fallback;
}

function nonNegativeInteger(
  value: unknown,
  fallback = 0,
): number {
  const result = numberValue(
    value,
    fallback,
  );

  return Number.isSafeInteger(result) &&
    result >= 0
    ? result
    : fallback;
}

function booleanValue(
  value: unknown,
): boolean {
  return value === true;
}

function safeDate(
  value: unknown,
): Date | null {
  if (value instanceof Date) {
    return Number.isFinite(
      value.getTime(),
    )
      ? new Date(value.getTime())
      : null;
  }

  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }

  if (
    typeof value === "string" &&
    !value.trim()
  ) {
    return null;
  }

  const date = new Date(value);

  return Number.isFinite(
    date.getTime(),
  )
    ? date
    : null;
}

function asRecord(
  value: unknown,
): StudentRecord {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return {};
  }

  return value as StudentRecord;
}

function remainingSeconds(
  deadline: Date | null,
  now: Date,
): number {
  if (!deadline) {
    return 0;
  }

  return Math.max(
    0,
    Math.ceil(
      (
        deadline.getTime() -
        now.getTime()
      ) / SECOND_MS,
    ),
  );
}

function validPastDate(
  value: unknown,
  now: Date,
): Date | null {
  const date = safeDate(value);

  if (
    !date ||
    date.getTime() > now.getTime()
  ) {
    return null;
  }

  return date;
}

function success<T>(
  data: T,
  message: string,
  code: string,
): ServiceResult<T> {
  return {
    success: true,
    message,
    code,
    data,
  };
}

function failure<T = unknown>(
  message: string,
  code: string,
): ServiceResult<T> {
  return {
    success: false,
    message,
    code,
  };
}

function handleInternshipError<
  T = unknown,
>(
  context: string,
  error: unknown,
): ServiceResult<T> {
  if (
    error instanceof InternshipServiceError
  ) {
    return failure<T>(
      error.message,
      error.code,
    );
  }

  const errorName =
    error instanceof Error
      ? error.name
      : "UnknownError";

  console.error(
    "[InternshipService]",
    context,
    errorName,
  );

  return failure<T>(
    "Unable to process internship request right now. Please try again later.",
    "INTERNAL_SERVER_ERROR",
  );
}

export function normalizeInternshipPlanCode(
  value: unknown,
): InternshipPlanCode | "" {
  const normalized = cleanString(
    value,
    50,
  )
    .toUpperCase()
    .replace(/[\s_-]+/g, "");

  switch (normalized) {
    case "1MONTH":
    case "1MONTHS":
    case "ONEMONTH":
    case "ONEMONTHS":
    case "1M":
      return "ONE_MONTH";

    case "3MONTH":
    case "3MONTHS":
    case "THREEMONTH":
    case "THREEMONTHS":
    case "3M":
      return "THREE_MONTHS";

    case "6MONTH":
    case "6MONTHS":
    case "SIXMONTH":
    case "SIXMONTHS":
    case "6M":
      return "SIX_MONTHS";

    default:
      return "";
  }
}

function normalizePlanCode(
  value: unknown,
): string {
  const code =
    normalizeInternshipPlanCode(value);

  return code
    ? INTERNSHIP_PLAN_CONFIGURATION[
        code
      ].legacyCode
    : "";
}

function resolveServicePlanKey(
  code: InternshipPlanCode,
): InternshipPlan | null {
  const keys = Object.keys(
    INTERNSHIP_PLANS,
  ) as InternshipPlan[];

  return (
    keys.find(
      (key) =>
        normalizeInternshipPlanCode(
          key,
        ) === code,
    ) ?? null
  );
}

function createPlanDetails(
  code: InternshipPlanCode,
): InternshipPlanDetails {
  const config =
    INTERNSHIP_PLAN_CONFIGURATION[code];

  const serviceKey =
    resolveServicePlanKey(code);

  if (!serviceKey) {
    throw new InternshipServiceError(
      "PLAN_CONFIGURATION_MISSING",
      "Internship plan configuration is unavailable.",
      500,
    );
  }

  const servicePlan =
    INTERNSHIP_PLANS[serviceKey];

  if (
    !servicePlan ||
    !Number.isSafeInteger(config.amountInPaise) ||
    config.amountInPaise <= 0 ||
    config.amount * 100 !== config.amountInPaise ||
    PAYMENT_PLAN_CONFIG[code].amountInPaise !== config.amountInPaise ||
    PAYMENT_PLAN_CONFIG[code].durationDays !== config.durationDays ||
    numberValue(
      servicePlan.amount,
      -1,
    ) !== config.amount ||
    numberValue(
      servicePlan.durationMonths,
      -1,
    ) !== config.durationMonths ||
    numberValue(
      servicePlan.durationDays,
      -1,
    ) !== config.durationDays ||
    normalizeCurrency(
      servicePlan.currency,
    ) !== config.currency
  ) {
    throw new InternshipServiceError(
      "PLAN_CONFIGURATION_MISMATCH",
      "Internship pricing configuration is inconsistent.",
      500,
    );
  }

  return {
    code: serviceKey,
    planCode: code,
    name: config.name,
    durationMonths:
      config.durationMonths,
    durationDays:
      config.durationDays,
    amount: config.amount,
    amountInPaise:
      config.amountInPaise,
    currency: config.currency,
  };
}

export function getInternshipPlans():
  InternshipPlanDetails[] {
  return PLAN_CODES.map(
    createPlanDetails,
  );
}

export function getInternshipPlan(
  planCode: string,
): InternshipPlanDetails | null {
  const code =
    normalizeInternshipPlanCode(
      planCode,
    );

  if (!code) {
    return null;
  }

  return createPlanDetails(code);
}

export function isValidInternshipPlan(
  planCode: unknown,
): planCode is InternshipPlan {
  return (
    typeof planCode === "string" &&
    Object.prototype.hasOwnProperty.call(
      INTERNSHIP_PLANS,
      planCode,
    ) &&
    Boolean(
      normalizeInternshipPlanCode(
        planCode,
      ),
    )
  );
}

export function isSupportedInternshipPlan(
  planCode: unknown,
): boolean {
  return Boolean(
    normalizeInternshipPlanCode(
      planCode,
    ),
  );
}

export function validateInternshipPlanPricing(
  planCode: unknown,
  expectedAmount?: unknown,
  expectedCurrency?: unknown,
): InternshipPricingValidation {
  const code =
    normalizeInternshipPlanCode(
      planCode,
    );

  if (!code) {
    return {
      valid: false,
      plan: null,
      reasonCode:
        "INVALID_INTERNSHIP_PLAN",
      reason:
        "The selected internship plan is not valid.",
    };
  }

  const plan =
    createPlanDetails(code);

  if (
    expectedAmount !== undefined &&
    numberValue(
      expectedAmount,
      -1,
    ) !== plan.amount
  ) {
    return {
      valid: false,
      plan,
      reasonCode:
        "PRICE_MISMATCH",
      reason:
        "The supplied amount does not match the official internship price.",
    };
  }

  if (
    expectedCurrency !== undefined &&
    normalizeCurrency(
      expectedCurrency,
    ) !== plan.currency
  ) {
    return {
      valid: false,
      plan,
      reasonCode:
        "CURRENCY_MISMATCH",
      reason:
        "The supplied currency does not match the official internship currency.",
    };
  }

  return {
    valid: true,
    plan,
    reasonCode:
      "PRICING_VALID",
    reason:
      "Internship plan pricing is valid.",
  };
}

export function verifySelectedPlanAmount(
  planCode: unknown,
  amount: unknown,
  currency: unknown,
): InternshipAmountVerification {
  const receivedAmount =
    numberValue(amount, -1);

  const receivedCurrency =
    normalizeCurrency(currency);

  const code =
    normalizeInternshipPlanCode(
      planCode,
    );

  const plan = code
    ? createPlanDetails(code)
    : null;

  const base = {
    plan,
    expectedAmount:
      plan?.amount ?? 0,
    receivedAmount,
    expectedCurrency:
      plan?.currency ??
      DEFAULT_CURRENCY,
    receivedCurrency,
  };

  if (!plan) {
    return {
      ...base,
      valid: false,
      reasonCode:
        "INVALID_INTERNSHIP_PLAN",
      reason:
        "The selected internship plan is invalid.",
    };
  }

  if (
    receivedAmount !== plan.amount
  ) {
    return {
      ...base,
      valid: false,
      reasonCode:
        "PRICE_MISMATCH",
      reason:
        "Payment amount does not match the official internship plan price.",
    };
  }

  if (
    receivedCurrency !==
    plan.currency
  ) {
    return {
      ...base,
      valid: false,
      reasonCode:
        "CURRENCY_MISMATCH",
      reason:
        "Payment currency does not match the official internship plan currency.",
    };
  }

  return {
    ...base,
    valid: true,
    reasonCode:
      "PAYMENT_AMOUNT_VALID",
    reason:
      "Payment amount and currency match the official internship plan.",
  };
}

export function getPublicInternshipPlans(): {
  plans: InternshipPlanDetails[];
  currency: string;
  pricingAuthoritative: true;
} {
  return {
    plans: getInternshipPlans(),
    currency: DEFAULT_CURRENCY,
    pricingAuthoritative: true,
  };
}

function resolveSelectedPlan(
  record: StudentRecord,
): InternshipPlanDetails | null {
  const canonical =
    normalizeInternshipPlanCode(
      record.internshipPlanCode,
    );

  const legacy =
    normalizeInternshipPlanCode(
      record.internshipPlan,
    );

  if (
    cleanString(
      record.internshipPlanCode,
      50,
    ) &&
    !canonical
  ) {
    return null;
  }

  if (
    cleanString(
      record.internshipPlan,
      50,
    ) &&
    !legacy
  ) {
    return null;
  }

  if (
    canonical &&
    legacy &&
    canonical !== legacy
  ) {
    return null;
  }

  const code =
    canonical || legacy;

  return code
    ? createPlanDetails(code)
    : null;
}

function adminReference(value: unknown): string {
  const id = typeof value === "string" ? value : value && typeof value === "object" ? String(value) : "";
  return /^[a-f0-9]{24}$/i.test(id) ? id : "";
}

function isApplicationApproved(
  record: StudentRecord,
): boolean {
  return (
    record.isActive !== false &&
    record.accountLocked !== true &&
    !(safeDate(record.lockedUntil) && safeDate(record.lockedUntil)!.getTime() > Date.now()) &&
    (record.flowVersion !== 2 || record.emailVerified === true) &&
    (record.loginEnabled === true || (record.flowVersion === 2 && record.studentOpsApprovalStatus === "approved" && Boolean(record.initialCredentialsRevokedAt))) &&
    Boolean(record.applicationId) &&
    Boolean(adminReference(record.adminApprovedBy)) &&
    Boolean(validPastDate(record.adminApprovedAt, new Date())) &&
    normalizeStatus(
      record.applicationStatus,
    ) === "approved" &&
    normalizeStatus(
      record.adminApprovalStatus,
    ) === "approved"
  );
}

const officialAssessment = Symbol("officialAssessment");
const verifiedLedger = Symbol("verifiedLedger");
const blockedLedger = Symbol("blockedLedger");
type VerifiedRecord = StudentRecord & { [officialAssessment]?: boolean; [verifiedLedger]?: boolean; [blockedLedger]?: boolean };

function normalizeDomain(value: unknown): string {
  return cleanString(value, 180).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
}

function assignedDomain(record: StudentRecord): string {
  return normalizeDomain(record.applicationDomain || record.selectionAssessmentDomain || record.assessmentDomain || record.selectedInternshipDomain || record.internshipDomain || record.selectedDomain || record.internshipTrack);
}

function isAssessmentPassed(record: VerifiedRecord): boolean {
  const score = numberValue(record.assessmentScore, -1);
  const passing = record.flowVersion === 2 ? numberValue(record.assessmentPassingScore, -1) : ASSESSMENT_CONSTANTS.PASSING_MARKS;
  return record[officialAssessment] === true && normalizeStatus(record.assessmentStatus) === "passed" && normalizeStatus(record.resultStatus) === "passed" && Number.isSafeInteger(score) && Number.isSafeInteger(passing) && passing > 0 && score >= passing && (record.flowVersion === 2 || score <= ASSESSMENT_CONSTANTS.TOTAL_MARKS);
}

async function verifyStudentEvidence(record: VerifiedRecord): Promise<void> {
  const now = new Date();
  const Attempt = await getAssessmentAttemptModel();
  const v2 = record.flowVersion === 2;
  const attempt = v2 && !/^[a-f0-9]{24}$/i.test(String(record.selectionAttemptId || "")) ? null : await Attempt.findOne({ studentId: String(record._id), ...(v2 ? { _id: String(record.selectionAttemptId), flowVersion: 2 } : {}) }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
  const domain = normalizeAssessmentDomain(String(record.applicationDomain || record.selectionAssessmentDomain || ""));
  const identityMatches = !v2 || Boolean(attempt && domain && record.applicantId && record.applicationId && record.selectionAssessmentId && attempt.flowVersion === 2 && String(attempt.applicantId) === String(record.applicantId) && String(attempt.applicationId) === String(record.applicationId) && String(attempt.assessmentRef) === String(record.selectionAssessmentId) && attempt.domainKey === domain && normalizeAssessmentDomain(String(record.selectionAssessmentDomain || "")) === domain && (!record.internshipTrack || normalizeAssessmentDomain(String(record.internshipTrack)) === domain) && Number.isInteger(record.assessmentPassingScore) && attempt.passingMarks === record.assessmentPassingScore);
  const applicationRows = v2 && record.applicationId && domain
    ? await Application.find({ applicationId: String(record.applicationId), flowVersion: 2 }).limit(2).maxTimeMS(8000).exec()
    : [];
  const application = applicationRows[0];
  const applicationMatches = !v2 || Boolean(applicationRows.length === 1 && application &&
    application.status === "approved" && application.emailVerified === true &&
    String(application.applicantId) === String(record.applicantId) &&
    String(application.studentId) === String(record.studentId) &&
    normalizeEmail(application.email) === normalizeEmail(record.email) &&
    normalizeAssessmentDomain(String(application.internshipDomain || application.internshipTrack || "")) === domain &&
    normalizeAssessmentDomain(String(application.selectionAssessmentDomain || "")) === domain &&
    String(application.selectionAssessmentId) === String(record.selectionAssessmentId) &&
    String(application.selectionAttemptId) === String(record.selectionAttemptId) &&
    String(application.approvedBy) === String(record.adminApprovedBy) &&
    safeDate(application.approvedAt)?.getTime() === safeDate(record.adminApprovedAt)?.getTime());
  const originalExpiry = v2 ? getOriginalApplicantDeadline(record) : null;
  const eligibility = attempt ? (v2 ? getVerifiedAssessmentPlanEligibility(attempt, now) : getAssessmentPlanEligibility(attempt, now)) : null;
  const boundedEligibility = v2 && attempt && originalExpiry
    ? getVerifiedAssessmentPlanEligibility(attempt, now, originalExpiry)
    : null;
  const officialDeclared = validPastDate(attempt?.resultDeclaredAt, now);
  const officialDeadline = eligibility?.selectionDeadline;
  const declared = safeDate(record.resultDeclaredAt);
  const deadline = safeDate(record.internshipSelectionDeadlineAt);
  const started = safeDate(record.internshipSelectionWindowStartedAt);
  const officialEvidence = Boolean(applicationMatches && identityMatches && attempt && attempt.passed === true && officialDeclared && officialDeadline &&
    validPastDate(attempt.submittedAt, now) && Array.isArray(attempt.mcqAnswers) &&
    (v2 || attempt.mcqAnswers.length <= ASSESSMENT_CONSTANTS.TOTAL_MARKS) &&
    Number.isSafeInteger(attempt.totalScore) && attempt.totalScore >= (v2 ? numberValue(record.assessmentPassingScore, -1) : ASSESSMENT_CONSTANTS.PASSING_MARKS) &&
    attempt.mcqAnswers.every(answer => Number.isInteger(answer.marksAwarded) && answer.marksAwarded >= 0 && answer.marksAwarded <= 1) &&
    attempt.mcqAnswers.reduce((sum, answer) => sum + answer.marksAwarded, 0) === attempt.totalScore &&
    assignedDomain(record) && assignedDomain(record) === normalizeDomain(attempt.domain) &&
    normalizeStatus(record.assessmentStatus) === "passed" && normalizeStatus(record.resultStatus) === "passed");
  const matches = officialEvidence && attempt?.totalScore === numberValue(record.assessmentScore, -1);
  record[officialAssessment] = matches && Boolean(officialDeclared && officialDeadline &&
    declared?.getTime() === officialDeclared.getTime() &&
    (deadline?.getTime() === officialDeadline.getTime() ||
      (v2 && boundedEligibility?.selectionDeadline != null &&
        deadline?.getTime() === boundedEligibility.selectionDeadline.getTime())) &&
    (!started || started.getTime() === officialDeclared.getTime()));
  const payments = await Payment.find({ $or: [{ studentId: String(record._id) }, { studentId: String(record.studentId) }, { applicationId: String(record.applicationId) }] }).limit(101).maxTimeMS(8000).exec();
  const order = cleanString(record.razorpayOrderId, 200);
  const paymentId = cleanString(record.razorpayPaymentId, 200);
  const plan = resolveSelectedPlan(record);
  let verifiedCount = 0;
  let pendingCount = 0;
  let blocked = payments.length > 100 || record.paymentReconciliationRequired === true;
  for (const payment of payments) {
    const row = asRecord(payment.toObject());
    const state = normalizeStatus(row.status);
    const conflict = row.reconciliationRequired === true || ["pending", "rejected"].includes(normalizeStatus(row.adminReviewStatus)) || ["pending", "processing", "failed"].includes(normalizeStatus(row.reconciliationStatus));
    if (conflict) { blocked = true; continue; }
    const owned = String(row.studentId) === String(record.studentId) && Boolean(record.applicationId) && String(row.applicationId) === String(record.applicationId) && normalizeEmail(row.email) === normalizeEmail(record.email) && Boolean(normalizeEmail(record.email));
    if (!owned) { blocked = true; continue; }
    if (hasClosedUnpaidCheckoutEvidence(payment, now) && row.orderId !== order) continue;
    if (String(row.internshipId) !== String(record.internshipId) || !/^[a-f0-9]{24}$/.test(String(record.internshipId || ""))) { blocked = true; continue; }
    if (plan && order && paymentId && row.orderId === order && row.paymentId === paymentId && state === "success" && !row.archivedAt && (!row.applicationId || String(row.applicationId) === String(record.applicationId)) && normalizeEmail(row.email) === normalizeEmail(record.email) && normalizeEmail(record.email) && normalizeInternshipPlanCode(row.planCode) === plan.planCode && numberValue(row.planDurationDays, -1) === plan.durationDays && numberValue(row.amount, -1) === plan.amount && numberValue(row.amountInPaise, -1) === plan.amountInPaise && row.currency === plan.currency && numberValue(row.totalRefundedAmount, 0) === 0 && numberValue(row.totalRefundedAmountInPaise, 0) === 0 && validPastDate(row.verifiedAt, now) && hasVerifiedPaymentEvidence(payment)) { verifiedCount++; continue; }
    if (order && row.orderId === order && state === "pending" && !row.paymentId && !row.archivedAt && !row.checkoutClosedAt && !row.checkoutClosure && !row.gatewayPaymentCapturedAt && !["authorized", "captured", "refunded"].includes(normalizeStatus(row.gatewayPaymentStatus)) && normalizeStatus(row.gatewayOrderStatus) !== "paid" && Array.isArray(row.paymentAttempts) && row.paymentAttempts.every(value => !["authorized", "captured", "refunded"].includes(normalizeStatus(asRecord(value).status)))) { pendingCount++; continue; }
    blocked = true;
  }
  record[blockedLedger] = blocked || pendingCount > 1 || verifiedCount > 1 || (Boolean(order) && verifiedCount + pendingCount !== 1);
  record[verifiedLedger] = verifiedCount === 1 && pendingCount === 0 && !record[blockedLedger];
  if (!v2 && !record[officialAssessment] && officialEvidence && attempt && officialDeclared && officialDeadline && eligibility?.eligible &&
      isApplicationApproved(record) && record.internshipApplicationAllowed === true &&
      record.journeyExpired !== true && record.internshipSelectionWindowExpired !== true &&
      !record[blockedLedger] && !record.internshipSelectionAt && !record.internshipPlanCode && !record.internshipPlan && !record.paymentAttemptGroupId && !hasRazorpayOrder(record) && !hasRazorpayPayment(record) &&
      !record.paymentCompletedAt && !record.paymentVerifiedAt && !record.paymentRefundedAt &&
      !["captured", "authorized"].includes(normalizeStatus(record.paymentGatewayPaymentStatus)) &&
      VALID_SELECTION_PAYMENT_STATUSES.has(normalizeStatus(record.paymentStatus) || "unpaid") &&
      VALID_SELECTION_INTERNSHIP_STATUSES.has(normalizeStatus(record.internshipStatus)) &&
      normalizeStatus(record.studentOpsApprovalStatus) === "pending" &&
      !TERMINAL_OPERATIONS_STATUSES.has(normalizeStatus(record.studentOpsStatus)) &&
      !["active", "completed", "suspended"].includes(normalizeStatus(record.dashboardStatus)) &&
      record.dashboardLoginEnabled !== true && record.dashboardCredentialsGenerated !== true && !record.dashboardDeactivatedAt &&
      (record.internshipSelectionDeadlineAt == null || deadline && deadline >= officialDeadline)) {
    const updatedAt = safeDate(record.updatedAt);
    if (!updatedAt || officialDeadline.getTime() <= Date.now()) return;
    const canonical = { assessmentScore: attempt.totalScore, assessmentPassingScore: ASSESSMENT_CONSTANTS.PASSING_MARKS, assessmentSubmittedAt: attempt.submittedAt, assessmentEvaluatedAt: validPastDate(attempt.evaluatedAt, now) || officialDeclared, resultDeclaredAt: officialDeclared, resultVisibleAt: officialDeclared, internshipSelectionWindowStartedAt: officialDeclared, internshipSelectionDeadlineAt: officialDeadline };
    const refreshed = await StudentModel.findOneAndUpdate({
      _id: record._id, updatedAt, applicationStatus: "approved", adminApprovalStatus: "approved",
      assessmentStatus: "passed", resultStatus: "passed",
      internshipSelectionAt: null, internshipPlanCode: { $in: [null, ""] }, internshipPlan: { $in: [null, ""] }, paymentAttemptGroupId: { $in: [null, ""] },
      internshipApplicationAllowed: true, isActive: { $ne: false }, accountLocked: { $ne: true }, loginEnabled: true,
      journeyExpired: { $ne: true }, internshipSelectionWindowExpired: { $ne: true },
      paymentStatus: { $in: Array.from(VALID_SELECTION_PAYMENT_STATUSES) }, paymentReconciliationRequired: { $ne: true },
      paymentCompletedAt: null, paymentVerifiedAt: null, paymentRefundedAt: null,
      razorpayOrderId: { $in: [null, ""] }, razorpayPaymentId: { $in: [null, ""] },
      studentOpsApprovalStatus: "pending", dashboardLoginEnabled: { $ne: true }, dashboardCredentialsGenerated: { $ne: true },
    } as unknown as Parameters<typeof StudentModel.findOneAndUpdate>[0], { $set: canonical }, { new: true, runValidators: true, upsert: false }).select(STUDENT_PROJECTION).lean().exec();
    if (!refreshed) throw new InternshipServiceError("ASSESSMENT_SYNC_CONFLICT", "Your profile changed. Refresh and try again.", 409);
    Object.assign(record, refreshed);
    record[officialAssessment] = true;
  }

}

function hasRazorpayOrder(
  record: StudentRecord,
): boolean {
  return Boolean(
    cleanString(
      record.razorpayOrderId,
      200,
    ),
  );
}

function hasRazorpayPayment(
  record: StudentRecord,
): boolean {
  return Boolean(
    cleanString(
      record.razorpayPaymentId,
      200,
    ),
  );
}

function hasVerifiedStudentPayment(
  record: StudentRecord,
  now = new Date(),
): boolean {
  if (
    (record as VerifiedRecord)[verifiedLedger] !== true ||
    normalizeStatus(record.operationsSyncStatus) !== "synced" ||
    record.paymentReconciliationRequired === true ||
    !isApplicationApproved(record) ||
    !isAssessmentPassed(record) ||
    normalizeStatus(
      record.paymentStatus,
    ) !== "paid"
  ) {
    return false;
  }

  const plan =
    resolveSelectedPlan(record);

  if (!plan) {
    return false;
  }

  if (
    !normalizeTrack(
      record.internshipTrack,
    ) ||
    numberValue(
      record.paymentAmount,
      -1,
    ) !== plan.amount ||
    normalizeCurrency(
      record.paymentCurrency,
    ) !== plan.currency ||
    nonNegativeInteger(
      record.internshipDurationDays,
    ) !== plan.durationDays ||
    nonNegativeInteger(
      record.internshipDurationMonths,
    ) !== plan.durationMonths
  ) {
    return false;
  }

  if (
    !hasRazorpayOrder(record) ||
    !hasRazorpayPayment(record)
  ) {
    return false;
  }

  const completedAt =
    validPastDate(
      record.paymentCompletedAt,
      now,
    );

  const verifiedAt =
    validPastDate(
      record.paymentVerifiedAt,
      now,
    );

  if (
    !completedAt ||
    !verifiedAt ||
    verifiedAt.getTime() <
      completedAt.getTime()
  ) {
    return false;
  }

  if (
    !VERIFIED_PAYMENT_SOURCES.has(
      normalizeStatus(
        record.paymentVerificationSource,
      ),
    )
  ) {
    return false;
  }

  if (
    safeDate(
      record.paymentRefundedAt,
    )
  ) {
    return false;
  }

  const selectedAt =
    validPastDate(
      record.internshipSelectionAt,
      now,
    );

  const selectionWindow =
    getInternshipSelectionWindow(
      record,
      now,
    );

  if (
    !selectedAt ||
    !selectionWindow.valid ||
    !selectionWindow.startedAt ||
    !selectionWindow.deadlineAt ||
    selectedAt.getTime() <
      selectionWindow.startedAt.getTime() ||
    selectedAt.getTime() >=
      selectionWindow.deadlineAt.getTime() ||
    completedAt.getTime() <
      selectedAt.getTime()
  ) {
    return false;
  }

  return true;
}

export function calculateInternshipSelectionDeadline(
  startedAt: Date,
): Date {
  const date =
    safeDate(startedAt);

  if (!date) {
    throw new InternshipServiceError(
      "INVALID_SELECTION_START",
      "A valid internship selection start date is required.",
    );
  }

  return new Date(
    date.getTime() +
      SELECTION_WINDOW_MS,
  );
}

export function calculateInternshipCheckoutExpiry(
  createdAt: Date,
  selectionDeadlineAt: Date,
): Date {
  const created =
    safeDate(createdAt);

  const deadline =
    safeDate(selectionDeadlineAt);

  if (
    !created ||
    !deadline ||
    created.getTime() >=
      deadline.getTime()
  ) {
    throw new InternshipServiceError(
      "INVALID_CHECKOUT_WINDOW",
      "The internship selection window is invalid or expired.",
      409,
    );
  }

  return new Date(
    Math.min(
      created.getTime() +
        CHECKOUT_WINDOW_MS,
      deadline.getTime(),
    ),
  );
}

export function calculateInternshipEndDate(
  planCode: unknown,
  startDate: Date,
): Date {
  const code =
    normalizeInternshipPlanCode(
      planCode,
    );

  const startedAt =
    safeDate(startDate);

  if (
    !code ||
    !startedAt
  ) {
    throw new InternshipServiceError(
      "INVALID_INTERNSHIP_PERIOD",
      "A valid internship plan and start date are required.",
    );
  }

  return new Date(
    startedAt.getTime() +
      INTERNSHIP_PLAN_CONFIGURATION[
        code
      ].durationDays *
        DAY_MS,
  );
}

export function calculateInitialCredentialsExpiry(
  generatedAt: Date,
): Date {
  const date =
    safeDate(generatedAt);

  if (!date) {
    throw new InternshipServiceError(
      "INVALID_CREDENTIALS_DATE",
      "A valid credentials generation date is required.",
    );
  }

  return new Date(
    date.getTime() +
      CREDENTIALS_WINDOW_MS,
  );
}

function getOriginalApplicantDeadline(record: StudentRecord): Date | null {
  const issued = safeDate(record.credentialsGeneratedAt);
  const expires = safeDate(record.credentialsExpiresAt);
  if (!issued || !expires || issued.getTime() > Date.now() || expires.getTime() !== issued.getTime() + INTERNSHIP_FLOW_LIMITS.INITIAL_CREDENTIALS_DAYS * 86400000) return null;
  return expires;
}

export function getInternshipSelectionWindow(
  record: StudentRecord,
  now = new Date(),
): InternshipWindow {
  const explicitStart =
    safeDate(
      record.internshipSelectionWindowStartedAt,
    );

  const resultDeclaredAt =
    safeDate(
      record.resultDeclaredAt,
    );

  const explicitDeadline =
    safeDate(
      record.internshipSelectionDeadlineAt,
    );

  const startedAt =
    resultDeclaredAt;

  if (
    !startedAt ||
    !explicitDeadline ||
    (explicitStart !== null && Math.abs(explicitStart.getTime() - startedAt.getTime()) > 1000) ||
    startedAt.getTime() >
      now.getTime()
  ) {
    return {
      startedAt,
      deadlineAt:
        explicitDeadline,
      expired: true,
      remainingSeconds: 0,
      valid: false,
    };
  }

  const maximumDeadline =
    calculateInternshipSelectionDeadline(
      startedAt,
    );

  const deadlineAt =
    explicitDeadline
      ? new Date(
          Math.min(
            explicitDeadline.getTime(),
            maximumDeadline.getTime(),
          ),
        )
      : maximumDeadline;

  const originalExpiry = record.flowVersion === 2 ? getOriginalApplicantDeadline(record) : null;
  const boundedDeadline = originalExpiry
    ? Math.min(maximumDeadline.getTime(), originalExpiry.getTime())
    : maximumDeadline.getTime();
  const valid =
    (explicitDeadline.getTime() === maximumDeadline.getTime() ||
      (record.flowVersion === 2 && originalExpiry !== null && explicitDeadline.getTime() === boundedDeadline)) &&
    deadlineAt.getTime() > startedAt.getTime();

  const accessDeadline = record.flowVersion === 2 && normalizeStatus(record.paymentStatus) !== "paid" ? getOriginalApplicantDeadline(record) : null;
  const journeyDeadline = record.flowVersion === 2 && normalizeStatus(record.paymentStatus) !== "paid" ? safeDate(record.journeyExpiresAt) : null;
  const accessExpired = record.flowVersion === 2 && normalizeStatus(record.paymentStatus) !== "paid" && (!accessDeadline || accessDeadline <= now || (record.journeyExpiresAt != null && (!journeyDeadline || journeyDeadline <= now)));
  const effectiveDeadline = new Date(Math.min(deadlineAt.getTime(), accessDeadline?.getTime() ?? Infinity, journeyDeadline?.getTime() ?? Infinity));
  const expired =
    !valid || accessExpired || effectiveDeadline.getTime() <= now.getTime() ||
    record.journeyExpired === true ||
    record.internshipSelectionWindowExpired ===
      true ||
    deadlineAt.getTime() <=
      now.getTime();

  return {
    startedAt,
    deadlineAt: effectiveDeadline,
    expired,
    remainingSeconds: expired
      ? 0
      : remainingSeconds(
          effectiveDeadline,
          now,
        ),
    valid,
  };
}

export function getInternshipCheckoutWindow(
  record: StudentRecord,
  now = new Date(),
): InternshipCheckoutWindow {
  const hasOrder =
    hasRazorpayOrder(record);

  const createdAt =
    safeDate(
      record.razorpayCheckoutCreatedAt,
    );

  const storedExpiry =
    safeDate(
      record.razorpayCheckoutExpiresAt,
    );

  if (
    !hasOrder ||
    !createdAt ||
    !storedExpiry ||
    createdAt.getTime() >
      now.getTime()
  ) {
    return {
      createdAt,
      expiresAt:
        storedExpiry,
      expired: hasOrder,
      remainingSeconds: 0,
      valid: false,
      hasOrder,
    };
  }

  const selection =
    getInternshipSelectionWindow(
      record,
      now,
    );

  if (
    !selection.valid ||
    !selection.deadlineAt ||
    !selection.startedAt ||
    createdAt.getTime() <
      selection.startedAt.getTime() ||
    createdAt.getTime() >=
      selection.deadlineAt.getTime()
  ) {
    return {
      createdAt,
      expiresAt:
        storedExpiry,
      expired: true,
      remainingSeconds: 0,
      valid: false,
      hasOrder,
    };
  }

  const maximumExpiry =
    calculateInternshipCheckoutExpiry(
      createdAt,
      selection.deadlineAt,
    );

  const expiresAt =
    new Date(
      Math.min(
        storedExpiry.getTime(),
        maximumExpiry.getTime(),
        ...(record.flowVersion === 2 && normalizeStatus(record.paymentStatus) !== "paid" ? [getOriginalApplicantDeadline(record)?.getTime() ?? 0, safeDate(record.journeyExpiresAt)?.getTime() ?? Infinity] : []),
      ),
    );

  const valid =
    storedExpiry.getTime() <= maximumExpiry.getTime() &&
    expiresAt.getTime() >
    createdAt.getTime();

  const expired =
    !valid ||
    selection.expired ||
    Boolean(record.checkoutClosedAt) ||
    ["cancelled", "expired", "failed", "superseded", "verified", "reconciliation-required"].includes(normalizeStatus(record.checkoutLifecycleStatus)) ||
    normalizeStatus(
      record.paymentStatus,
    ) === "expired" ||
    expiresAt.getTime() <=
      now.getTime();

  return {
    createdAt,
    expiresAt,
    expired,
    remainingSeconds: expired
      ? 0
      : Math.min(selection.remainingSeconds, remainingSeconds(expiresAt, now)),
    valid,
    hasOrder,
  };
}

function getInternshipPeriod(
  record: StudentRecord,
  now = new Date(),
) {
  const startedAt =
    safeDate(
      record.internshipStartDate,
    ) ||
    safeDate(
      record.internshipStartedAt,
    );

  const endsAt =
    safeDate(
      record.internshipEndDate,
    ) ||
    safeDate(
      record.internshipEndsAt,
    );

  const plan =
    resolveSelectedPlan(record);

  const valid = Boolean(
    startedAt &&
    endsAt &&
    plan &&
    validPastDate(record.paymentCompletedAt, now) &&
    startedAt.getTime() >= (safeDate(record.paymentCompletedAt)?.getTime() ?? Infinity) &&
    endsAt.getTime() -
      startedAt.getTime() ===
      plan.durationDays * DAY_MS,
  );

  const expired = Boolean(
    endsAt &&
    endsAt.getTime() <=
      now.getTime(),
  );

  const active = Boolean(
    valid &&
    startedAt &&
    endsAt &&
    startedAt.getTime() <=
      now.getTime() &&
    endsAt.getTime() >
      now.getTime(),
  );

  const remainingDays =
    endsAt
      ? Math.max(
          0,
          Math.ceil(
            (
              endsAt.getTime() -
              now.getTime()
            ) / DAY_MS,
          ),
        )
      : 0;

  return {
    startedAt,
    endsAt,
    valid,
    expired,
    active,
    remainingDays,
  };
}

function getDashboardCredentialsState(
  record: StudentRecord,
  now = new Date(),
) {
  const generated =
    record.dashboardCredentialsGenerated ===
    true;

  const generatedAt =
    validPastDate(
      record.dashboardCredentialsGeneratedAt,
      now,
    );

  const storedExpiry =
    safeDate(
      record.dashboardCredentialsExpiresAt,
    );

  const passwordChangedAt =
    validPastDate(
      record.dashboardPasswordChangedAt,
      now,
    );

  const passwordChanged =
    Boolean(
      passwordChangedAt &&
      generatedAt &&
      passwordChangedAt.getTime() >=
        generatedAt.getTime() &&
      record.dashboardMustChangePassword ===
        false,
    );

  const expiresAt =
    generatedAt &&
    storedExpiry
      ? new Date(
          Math.min(
            storedExpiry.getTime(),
            record.flowVersion === 2 ? (getInternshipPeriod(record, now).endsAt?.getTime() ?? 0) : generatedAt.getTime() + CREDENTIALS_WINDOW_MS,
          ),
        )
      : null;

  const validInitialCredentials =
    Boolean(
      generated &&
      generatedAt &&
      expiresAt &&
      expiresAt.getTime() >
        generatedAt.getTime() &&
      expiresAt.getTime() >
        now.getTime(),
    );

  const expired =
    generated &&
    !passwordChanged &&
    !validInitialCredentials;

  const accountLocked =
    record.dashboardAccountLocked ===
      true ||
    Boolean(
      safeDate(
        record.dashboardLockedUntil,
      ) &&
      (
        safeDate(
          record.dashboardLockedUntil,
        ) as Date
      ).getTime() >
        now.getTime(),
    );

  const deactivated =
    Boolean(
      safeDate(
        record.dashboardDeactivatedAt,
      ),
    );

  const dashboardStudentId =
    cleanString(
      record.dashboardStudentId,
      100,
    );

  const valid =
    generated &&
    Boolean(dashboardStudentId) &&
    !accountLocked &&
    !deactivated &&
    (
      passwordChanged ||
      validInitialCredentials
    );

  return {
    generated,
    generatedAt,
    expiresAt,
    expired,
    accountLocked,
    deactivated,
    passwordChanged,
    valid,
  };
}

async function ensureDatabase():
  Promise<void> {
  await connectDB();
}

async function findStudent(
  studentId: string,
): Promise<StudentRecord | null> {
  const id =
    normalizeId(studentId);

  if (!id) {
    return null;
  }

  const records =
    await StudentModel.find({
      $or: [
        {
          studentId: id,
        },
        {
          dashboardStudentId: id,
        },
      ],
    })
      .select(STUDENT_PROJECTION)
      .limit(2)
      .maxTimeMS(8000)
      .lean()
      .exec();

  if (
    records.length > 1
  ) {
    throw new InternshipServiceError(
      "STUDENT_ID_CONFLICT",
      "The student identity could not be uniquely resolved.",
      409,
    );
  }

  return records[0]
    ? asRecord(records[0])
    : null;
}

async function requireStudent(
  studentId: string,
): Promise<StudentRecord> {
  const id =
    normalizeId(studentId);

  if (!id) {
    throw new InternshipServiceError(
      "INVALID_STUDENT_ID",
      "A valid Student ID is required.",
    );
  }

  await ensureDatabase();

  const student =
    await findStudent(id);

  if (
    !student ||
    !student._id
  ) {
    throw new InternshipServiceError(
      "STUDENT_NOT_FOUND",
      "Student account was not found.",
      404,
    );
  }

  await verifyStudentEvidence(student);
  return student;
}

function buildEligibility(
  record: StudentRecord,
  now = new Date(),
): InternshipEligibility {
  const applicationApproved =
    isApplicationApproved(record);

  const assessmentPassed =
    isAssessmentPassed(record);

  const internshipAllowed =
    booleanValue(
      record.internshipApplicationAllowed,
    );

  const internshipStatus =
    normalizeStatus(
      record.internshipStatus,
    ) || "locked";

  const paymentStatus =
    normalizeStatus(
      record.paymentStatus,
    ) || "unpaid";

  const studentOpsApprovalStatus =
    normalizeStatus(
      record.studentOpsApprovalStatus,
    ) || "pending";

  const studentOpsStatus =
    normalizeStatus(
      record.studentOpsStatus,
    ) || "not-ready";

  const dashboardStatus =
    normalizeStatus(
      record.dashboardStatus,
    ) || "locked";

  const plan =
    resolveSelectedPlan(record);

  const selection =
    getInternshipSelectionWindow(
      record,
      now,
    );

  const checkout =
    getInternshipCheckoutWindow(
      record,
      now,
    );

  let eligible = true;

  let reasonCode =
    "ELIGIBLE";

  let reason =
    "Student is eligible to select an internship.";

  if (!applicationApproved) {
    eligible = false;

    reasonCode =
      "APPLICATION_NOT_APPROVED";

    reason =
      "Main Admin application approval is required before internship selection.";
  } else if (!assessmentPassed) {
    eligible = false;

    reasonCode = normalizeStatus(record.assessmentStatus) === "passed" && normalizeStatus(record.resultStatus) === "passed"
      ? "ASSESSMENT_EVIDENCE_CONFLICT"
      : "ASSESSMENT_NOT_PASSED";

    reason = reasonCode === "ASSESSMENT_EVIDENCE_CONFLICT"
      ? "The recorded assessment result requires official evidence synchronization."
      : "Student must pass the assessment before internship selection.";
  } else if (
    paymentStatus === "paid"
  ) {
    eligible = false;

    reasonCode =
      "PAYMENT_ALREADY_COMPLETED";

    reason =
      "Payment has already been completed for this internship.";
  } else if (
    paymentStatus === "refunded"
  ) {
    eligible = false;

    reasonCode =
      "PAYMENT_REFUNDED";

    reason =
      "A refunded internship requires authorized administrative review.";
  } else if (
    TERMINAL_INTERNSHIP_STATUSES.has(
      internshipStatus,
    ) ||
    TERMINAL_OPERATIONS_STATUSES.has(
      studentOpsStatus,
    )
  ) {
    eligible = false;

    reasonCode =
      "INTERNSHIP_TERMINAL_STATE";

    reason =
      "The current internship lifecycle does not permit another selection.";
  } else if (
    studentOpsApprovalStatus !==
    "pending"
  ) {
    eligible = false;

    reasonCode =
      "OPERATIONS_REVIEW_CONFLICT";

    reason =
      "The internship has already entered an Operations approval state.";
  } else if (
    !selection.valid
  ) {
    eligible = false;

    reasonCode =
      "SELECTION_WINDOW_UNAVAILABLE";

    reason =
      "A valid assessment result and internship selection window are required.";
  } else if (
    selection.expired
  ) {
    eligible = false;

    reasonCode =
      "INTERNSHIP_SELECTION_WINDOW_EXPIRED";

    reason =
      "The 72-hour internship selection window has expired.";
  } else if (
    !internshipAllowed
  ) {
    eligible = false;

    reasonCode =
      "INTERNSHIP_NOT_AVAILABLE";

    reason =
      "Internship selection has not been enabled.";
  } else if ((record as VerifiedRecord)[blockedLedger] || ["captured", "authorized"].includes(normalizeStatus(record.paymentGatewayPaymentStatus))) {
    eligible = false;
    reasonCode = "PAYMENT_RECONCILIATION_REQUIRED";
    reason = "Existing payment activity requires administrative review.";
  } else if (
    hasRazorpayOrder(record) ||
    hasRazorpayPayment(record)
  ) {
    eligible = false;

    reasonCode =
      "PAYMENT_ORDER_ALREADY_CREATED";

    reason =
      "An existing payment must be completed or reconciled before changing plans.";
  } else if (
    !VALID_SELECTION_PAYMENT_STATUSES.has(
      paymentStatus,
    )
  ) {
    eligible = false;

    reasonCode =
      "INVALID_PAYMENT_STATE";

    reason =
      "The current payment state does not allow internship selection.";
  } else if (
    !VALID_SELECTION_INTERNSHIP_STATUSES.has(
      internshipStatus,
    )
  ) {
    eligible = false;

    reasonCode =
      "INVALID_INTERNSHIP_STATE";

    reason =
      "The current internship state does not allow plan selection.";
  } else if (
    dashboardStatus === "active" ||
    dashboardStatus === "completed" ||
    dashboardStatus === "suspended" ||
    Boolean(record.dashboardDeactivatedAt) ||
    record.dashboardLoginEnabled ===
      true ||
    record.dashboardCredentialsGenerated ===
      true
  ) {
    eligible = false;

    reasonCode =
      "DASHBOARD_ALREADY_CONFIGURED";

    reason =
      "An existing dashboard account prevents a new internship selection.";
  }

  return {
    eligible,
    applicationApproved,
    assessmentPassed,
    internshipApplicationAllowed:
      internshipAllowed,
    internshipStatus,
    selectedPlan:
      plan
        ? normalizePlanCode(
            plan.planCode,
          )
        : "",
    selectedTrack:
      normalizeTrack(
        record.internshipTrack,
      ),
    paymentStatus,
    paymentAmount:
      nonNegativeNumber(
        record.paymentAmount,
      ),
    paymentCurrency:
      normalizeCurrency(
        record.paymentCurrency,
      ) || DEFAULT_CURRENCY,
    studentOpsApprovalStatus,
    studentOpsStatus,
    dashboardStatus,
    dashboardLoginEnabled:
      booleanValue(
        record.dashboardLoginEnabled,
      ),
    reasonCode,
    reason,
    planCode:
      plan?.planCode ?? "",
    mainAdminApproved:
      applicationApproved,
    selectionWindowStartedAt:
      selection.startedAt,
    selectionDeadlineAt:
      selection.deadlineAt,
    selectionWindowExpired:
      selection.expired,
    selectionRemainingSeconds:
      selection.remainingSeconds,
    checkoutExpiresAt:
      checkout.expiresAt,
    checkoutExpired:
      checkout.expired,
    checkoutRemainingSeconds:
      checkout.remainingSeconds,
    paymentVerified:
      hasVerifiedStudentPayment(
        record,
        now,
      ),
  };
}

function buildInternshipStatus(
  record: StudentRecord,
  now = new Date(),
): InternshipStatus {
  const plan =
    resolveSelectedPlan(record);

  const selection =
    getInternshipSelectionWindow(
      record,
      now,
    );

  const checkout =
    getInternshipCheckoutWindow(
      record,
      now,
    );

  const period =
    getInternshipPeriod(
      record,
      now,
    );

  const credentials =
    getDashboardCredentialsState(
      record,
      now,
    );

  return {
    studentId:
      cleanString(
        record.studentId,
        MAX_STUDENT_ID_LENGTH,
      ),
    applicationId:
      cleanString(
        record.applicationId,
        MAX_APPLICATION_ID_LENGTH,
      ),
    fullName:
      cleanString(
        record.fullName,
        MAX_NAME_LENGTH,
      ),
    email:
      normalizeEmail(
        record.email,
      ),
    internshipId: cleanString(record.internshipId, 24),
    internshipTrack:
      normalizeTrack(
        record.internshipTrack,
      ),
    internshipPlan:
      plan
        ? normalizePlanCode(
            plan.planCode,
          )
        : "",
    internshipPlanName:
      plan?.name ?? "",
    durationMonths:
      plan?.durationMonths ??
      nonNegativeInteger(
        record.internshipDurationMonths,
      ),
    durationDays:
      plan?.durationDays ??
      nonNegativeInteger(
        record.internshipDurationDays,
      ),
    internshipStatus:
      normalizeStatus(
        record.internshipStatus,
      ) || "locked",
    startPreference:
      normalizeStartPreference(
        record.startPreference,
      ),
    internshipSelectionAt:
      safeDate(
        record.internshipSelectionAt,
      ),
    paymentStatus:
      normalizeStatus(
        record.paymentStatus,
      ) || "unpaid",
    paymentAmount:
      nonNegativeNumber(
        record.paymentAmount,
      ),
    paymentCurrency:
      normalizeCurrency(
        record.paymentCurrency,
      ) || DEFAULT_CURRENCY,
    paymentCompletedAt:
      safeDate(
        record.paymentCompletedAt,
      ),
    studentOpsApprovalStatus:
      normalizeStatus(
        record.studentOpsApprovalStatus,
      ) || "pending",
    studentOpsStatus:
      normalizeStatus(
        record.studentOpsStatus,
      ) || "not-ready",
    dashboardStatus:
      normalizeStatus(
        record.dashboardStatus,
      ) || "locked",
    dashboardLoginEnabled:
      booleanValue(
        record.dashboardLoginEnabled,
      ),
    internshipStartDate:
      period.startedAt,
    internshipEndDate:
      period.endsAt,
    internshipPlanCode:
      plan?.planCode ?? "",
    mainAdminApproved:
      isApplicationApproved(record),
    assessmentPassed:
      isAssessmentPassed(record),
    paymentVerified:
      hasVerifiedStudentPayment(
        record,
        now,
      ),
    paymentVerifiedAt:
      safeDate(
        record.paymentVerifiedAt,
      ),
    selectionWindowStartedAt:
      selection.startedAt,
    selectionDeadlineAt:
      selection.deadlineAt,
    selectionWindowExpired:
      selection.expired,
    selectionRemainingSeconds:
      selection.remainingSeconds,
    checkoutExpiresAt:
      checkout.expiresAt,
    checkoutExpired:
      checkout.expired,
    checkoutRemainingSeconds:
      checkout.remainingSeconds,
    internshipRemainingDays:
      period.remainingDays,
    internshipExpired:
      period.expired,
    dashboardCredentialsGenerated:
      credentials.generated,
    dashboardCredentialsExpiresAt:
      credentials.expiresAt,
    dashboardAccountLocked:
      credentials.accountLocked,
  };
}

export async function getInternshipEligibility(
  studentId: string,
): Promise<
  ServiceResult<InternshipEligibility>
> {
  try {
    const record =
      await requireStudent(
        studentId,
      );

    const eligibility =
      buildEligibility(record);

    return success(
      eligibility,
      eligibility.eligible
        ? "Internship selection is available."
        : eligibility.reason,
      eligibility.reasonCode,
    );
  } catch (error) {
    return handleInternshipError<
      InternshipEligibility
    >(
      "getInternshipEligibility",
      error,
    );
  }
}

async function synchronizeApplicantPlan(student: StudentRecord, internshipId: string, plan: InternshipPlanDetails, selectedAt: Date, session: ClientSession): Promise<void> {
  if (student.flowVersion !== 2) return;
  assertApplicantSelectionReadiness(student);
  const domain = normalizeAssessmentDomain(String(student.applicationDomain || student.selectionAssessmentDomain || ""));
  const recordedApplicationDomain = String(student.applicationDomain || "").trim();
  const recordedAssessmentDomain = String(student.selectionAssessmentDomain || "").trim();
  if (
    !domain ||
    (recordedApplicationDomain && normalizeAssessmentDomain(recordedApplicationDomain) !== domain) ||
    (recordedAssessmentDomain && normalizeAssessmentDomain(recordedAssessmentDomain) !== domain)
  ) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Applicant assessment domain records conflict.", 409);
  }
  const applicationId = typeof student.applicationId === "string" ? student.applicationId.trim() : "";
  if (!applicationId) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Applicant selection evidence requires synchronization.", 409);
  }
  const rows = await Application.find({ applicationId, flowVersion: 2 }).limit(2).session(session).exec();
  const application = rows[0];
  if (rows.length !== 1 || !application) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Applicant application record requires synchronization.", 409);
  }
  if (!domain || application.status !== "approved" || application.emailVerified !== true) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Main Admin approval or verified application domain requires synchronization.", 409);
  }
  if (String(application.applicantId) !== String(student.applicantId) || normalizeEmail(application.email) !== normalizeEmail(student.email)) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Applicant identity requires synchronization.", 409);
  }
  if (normalizeAssessmentDomain(String(application.internshipDomain || application.internshipTrack || "")) !== domain || normalizeAssessmentDomain(String(application.selectionAssessmentDomain || "")) !== domain) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Approved assessment domain requires synchronization.", 409);
  }
  if (String(application.selectionAssessmentId) !== String(student.selectionAssessmentId) || String(application.selectionAttemptId) !== String(student.selectionAttemptId)) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Official assessment references require synchronization.", 409);
  }
  if (application.assessmentStatus !== "passed" || application.selectionAssessmentMarks !== student.assessmentScore || application.selectionPassingMarks !== student.assessmentPassingScore) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Official passed assessment marks or result require synchronization.", 409);
  }
  if (!Array.from(VALID_APPLICATION_SELECTION_PAYMENT_STATUSES).some(status => status === application.paymentStatus) || application.paymentId || (application.enrollmentReviewStatus && application.enrollmentReviewStatus !== "not_ready")) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Application payment or admission state does not allow plan selection.", 409);
  }
  const declaredAt = safeDate(student.resultDeclaredAt);
  const completedAt = safeDate(application.selectionCompletedAt);
  const approvedAt = safeDate(application.approvedAt);
  const deadlineAt = safeDate(student.internshipSelectionDeadlineAt);
  if (application.applicantAccessStatus !== "active" || String(application.studentId) !== String(student.studentId)) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Applicant access or student identity requires synchronization.", 409);
  }
  if (!adminReference(application.approvedBy) || String(application.approvedBy) !== String(student.adminApprovedBy) || !approvedAt || approvedAt.getTime() !== safeDate(student.adminApprovedAt)?.getTime()) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Main Admin approval evidence requires synchronization.", 409);
  }
  if (!declaredAt || !completedAt || completedAt.getTime() !== declaredAt.getTime() || approvedAt > completedAt) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Official assessment completion timestamp requires synchronization.", 409);
  }
  const originalDeadline = getOriginalApplicantDeadline(student);
  if (!originalDeadline || !deadlineAt || (deadlineAt.getTime() !== declaredAt.getTime() + SELECTION_WINDOW_MS && deadlineAt.getTime() !== Math.min(declaredAt.getTime() + SELECTION_WINDOW_MS, originalDeadline.getTime())) || selectedAt < declaredAt || selectedAt >= deadlineAt || Date.now() >= deadlineAt.getTime() || selectedAt >= originalDeadline || Date.now() >= originalDeadline.getTime()) {
    throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Original applicant selection window is invalid or expired.", 409);
  }
  const existingSelectedAt = safeDate(application.planSelectedAt);
  if (
    application.paymentStatus === "pending" &&
    application.enrollmentReviewStatus === "not_ready" &&
    String(application.internshipId) === internshipId &&
    application.planCode === plan.planCode &&
    application.selectedDuration === plan.name &&
    application.durationMonths === plan.durationMonths &&
    application.price === plan.amount &&
    application.priceInPaise === plan.amountInPaise &&
    application.currency === plan.currency &&
    existingSelectedAt?.getTime() === selectedAt.getTime()
  ) {
    return;
  }
  const result = await Application.updateOne({ _id: application._id, updatedAt: application.updatedAt, status: "approved", applicantAccessStatus: "active", paymentStatus: { $in: Array.from(VALID_APPLICATION_SELECTION_PAYMENT_STATUSES) }, paymentId: { $in: [null, ""] } }, { $set: { internshipId, planCode: plan.planCode, selectedDuration: plan.name, durationMonths: plan.durationMonths, price: plan.amount, priceInPaise: plan.amountInPaise, currency: plan.currency, planSelectedAt: selectedAt, paymentStatus: "pending", enrollmentReviewStatus: "not_ready" } }, { session, runValidators: true }).exec();
  if (result.matchedCount !== 1) throw new InternshipServiceError("APPLICATION_SELECTION_CONFLICT", "Applicant selection changed. Retry safely.", 409);
}

function assertApplicantSelectionReadiness(student: StudentRecord, now = new Date()): void {
  if (student.flowVersion !== 2) return;
  const credentials = getOriginalApplicantDeadline(student);
  const journey = safeDate(student.journeyExpiresAt);
  if (!credentials || credentials <= now || (student.journeyExpiresAt != null && (!journey || journey <= now)) || student.journeyExpired === true || student.loginEnabled !== true || student.accountLocked === true || student.isActive !== true || student.emailVerified !== true || Boolean(student.initialCredentialsRevokedAt) || (safeDate(student.lockedUntil)?.getTime() ?? 0) > now.getTime()) {
    throw new InternshipServiceError("APPLICANT_ACCESS_EXPIRED", "Applicant access is unavailable or expired.", 409);
  }
  const dob = safeDate(student.dateOfBirth);
  if (!dob || dob > now) throw new InternshipServiceError("DATE_OF_BIRTH_REQUIRED", "A valid date of birth is required before plan selection.", 409);
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  if (now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate())) age--;
  if (age < 13 || age > 100) throw new InternshipServiceError("INVALID_DATE_OF_BIRTH", "A valid date of birth is required before plan selection.", 409);
}

export async function selectInternship(
  input: SelectInternshipServiceInput,
): Promise<ServiceResult> {
  try {
    const internshipId = typeof input?.internshipId === "string" ? input.internshipId.trim().toLowerCase() : "";
    if (!/^[a-f0-9]{24}$/.test(internshipId)) {
      return failure("A valid internship program ID is required.", "INVALID_INTERNSHIP_ID");
    }

    const studentId =
      normalizeId(
        input?.studentId,
      );

    const planCode =
      normalizeInternshipPlanCode(
        input?.plan,
      );

    const track =
      normalizeTrack(
        input?.track,
      );

    const startPreference =
      normalizeStartPreference(
        input?.startPreference,
      );

    if (!studentId) {
      return failure(
        "A valid Student ID is required.",
        "INVALID_STUDENT_ID",
      );
    }

    if (!planCode) {
      return failure(
        "Invalid internship plan.",
        "INVALID_INTERNSHIP_PLAN",
      );
    }

    if (!track) {
      return failure(
        "A valid internship track is required.",
        "INTERNSHIP_TRACK_REQUIRED",
      );
    }

    if (
      input.startPreference !==
        undefined &&
      typeof input.startPreference !==
        "string"
    ) {
      return failure(
        "Invalid internship start preference.",
        "INVALID_START_PREFERENCE",
      );
    }

    if (
      typeof input.startPreference ===
        "string" &&
      input.startPreference.trim() &&
      !startPreference
    ) {
      return failure(
        "Invalid internship start preference.",
        "INVALID_START_PREFERENCE",
      );
    }

    const pricing =
      validateInternshipPlanPricing(
        planCode,
      );

    if (
      !pricing.valid ||
      !pricing.plan
    ) {
      return failure(
        pricing.reason,
        pricing.reasonCode,
      );
    }

    const plan =
      pricing.plan;

    const student =
      await requireStudent(
        studentId,
      );

    if (!assignedDomain(student) || (student.flowVersion === 2 ? normalizeAssessmentDomain(String(student.applicationDomain || student.selectionAssessmentDomain || "")) !== normalizeAssessmentDomain(track) : assignedDomain(student) !== normalizeDomain(track))) {
      return failure("The selected track must match the assigned assessment domain.", "INTERNSHIP_DOMAIN_MISMATCH");
    }

    const program = await InternshipModel.findById(internshipId)
      .select("domain assessmentDomain status isPublic isSelectable assessmentRequired applicationRequired startDate endDate planCode durationMonths durationDays price priceInPaise currency")
      .maxTimeMS(8000).lean().exec() as Record<string, unknown> | null;
    const now = new Date();
    assertApplicantSelectionReadiness(student, now);
    if (!program || normalizeStatus(program.status) !== "active" || program.isPublic !== true || program.isSelectable !== true || program.assessmentRequired !== true || program.applicationRequired !== true || (program.startDate != null && (!safeDate(program.startDate) || safeDate(program.startDate)!.getTime() > now.getTime())) || (program.endDate != null && (!safeDate(program.endDate) || safeDate(program.endDate)!.getTime() <= now.getTime()))) {
      return failure("The internship program is unavailable.", "INTERNSHIP_UNAVAILABLE");
    }
    if (student.flowVersion === 2 ? [program.domain || program.assessmentDomain, program.assessmentDomain || program.domain].some(value => normalizeAssessmentDomain(String(value || "")) !== normalizeAssessmentDomain(String(student.applicationDomain || student.selectionAssessmentDomain || ""))) : normalizeDomain(program.domain || program.assessmentDomain) !== assignedDomain(student) || normalizeDomain(program.assessmentDomain || program.domain) !== assignedDomain(student)) {
      return failure("The internship program does not match your assessment domain.", "INTERNSHIP_DOMAIN_MISMATCH");
    }
    if (normalizeInternshipPlanCode(program.planCode) !== plan.planCode || numberValue(program.durationMonths, -1) !== plan.durationMonths || (program.durationDays != null && numberValue(program.durationDays, -1) !== plan.durationDays) || normalizeCurrency(program.currency) !== plan.currency || (program.price == null && program.priceInPaise == null) || (program.price != null && numberValue(program.price, -1) !== plan.amount) || (program.priceInPaise != null && numberValue(program.priceInPaise, -1) !== plan.amountInPaise)) {
      return failure("The internship pricing configuration is invalid.", "INTERNSHIP_PLAN_CONFIGURATION_MISMATCH");
    }

    const eligibility =
      buildEligibility(
        student,
        now,
      );

    if (
      !eligibility.eligible
    ) {
      return failure(
        eligibility.reason,
        eligibility.reasonCode,
      );
    }

    const selection =
      getInternshipSelectionWindow(
        student,
        now,
      );

    if (
      !selection.valid ||
      selection.expired ||
      !selection.startedAt ||
      !selection.deadlineAt
    ) {
      return failure(
        "The internship selection window is invalid or expired.",
        "INTERNSHIP_SELECTION_WINDOW_EXPIRED",
      );
    }

    const currentPlan =
      resolveSelectedPlan(
        student,
      );

    const existingTrack =
      normalizeTrack(
        student.internshipTrack,
      );

    const currentSelectionAt =
      safeDate(
        student.internshipSelectionAt,
      );

    const sameSelection =
      String(student.internshipId) === internshipId &&
      currentPlan?.planCode ===
        plan.planCode &&
      existingTrack === track &&
      normalizeStartPreference(
        student.startPreference,
      ) === startPreference &&
      normalizeStatus(
        student.internshipStatus,
      ) === "payment-pending" &&
      normalizeStatus(
        student.paymentStatus,
      ) === "pending" &&
      numberValue(
        student.paymentAmount,
        -1,
      ) === plan.amount &&
      normalizeCurrency(
        student.paymentCurrency,
      ) === plan.currency &&
      nonNegativeInteger(
        student.internshipDurationMonths,
      ) === plan.durationMonths &&
      nonNegativeInteger(
        student.internshipDurationDays,
      ) === plan.durationDays &&
      Boolean(
        currentSelectionAt &&
        currentSelectionAt.getTime() >=
          selection.startedAt.getTime() &&
        currentSelectionAt.getTime() <
          selection.deadlineAt.getTime(),
      );

    if (sameSelection) {
      if (student.flowVersion === 2) {
        const session = await StudentModel.db.startSession();
        try {
          await session.withTransaction(async () => {
            const expectedUpdatedAt = safeDate(student.updatedAt);
            if (!expectedUpdatedAt) throw new InternshipServiceError("INTERNSHIP_SELECTION_CONFLICT", "Selection changed. Refresh and retry.", 409);
            const current = await StudentModel.findOne({ _id: String(student._id), updatedAt: expectedUpdatedAt, paymentStatus: "pending", paymentReconciliationRequired: { $ne: true } }).session(session).exec();
            if (!current) throw new InternshipServiceError("INTERNSHIP_SELECTION_CONFLICT", "Selection changed. Refresh and retry.", 409);
            assertApplicantSelectionReadiness(student);
            await synchronizeApplicantPlan(student, internshipId, plan, currentSelectionAt!, session);
          });
        } finally { await session.endSession(); }
      }
      return success(
        {
          studentId:
            cleanString(
              student.studentId,
              MAX_STUDENT_ID_LENGTH,
            ),
          internshipId,
          planCode:
            plan.planCode,
          internshipPlan:
            plan.name,
          durationMonths:
            plan.durationMonths,
          durationDays:
            plan.durationDays,
          amount:
            plan.amount,
          amountInPaise:
            plan.amountInPaise,
          currency:
            plan.currency,
          internshipTrack:
            track,
          startPreference,
          internshipStatus:
            "payment-pending",
          paymentStatus:
            "pending",
          dashboardActivation:
            "NOT_ACTIVE",
          dashboardLogin:
            "LOCKED",
          pricingAuthoritative:
            true,
          selectionDeadlineAt:
            selection.deadlineAt,
          selectionRemainingSeconds:
            selection.remainingSeconds,
          idempotent: true,
        },
        "The internship plan is already selected.",
        "INTERNSHIP_ALREADY_SELECTED",
      );
    }

    const filter: Record<
      string,
      unknown
    > = {
      _id: student._id,
      isActive: { $ne: false },
      accountLocked: { $ne: true },
      loginEnabled: true,
      paymentReconciliationRequired: { $ne: true },
      paymentCompletedAt: null,
      paymentRefundedAt: null,
      applicationStatus:
        "approved",
      adminApprovalStatus:
        "approved",
      assessmentStatus:
        "passed",
      resultStatus:
        "passed",
      internshipApplicationAllowed:
        true,
      internshipSelectionWindowExpired: {
        $ne: true,
      },
      journeyExpired: {
        $ne: true,
      },
      paymentStatus: {
        $in: Array.from(
          VALID_SELECTION_PAYMENT_STATUSES,
        ),
      },
      internshipStatus: {
        $in: Array.from(
          VALID_SELECTION_INTERNSHIP_STATUSES,
        ),
      },
      studentOpsApprovalStatus:
        "pending",
      studentOpsStatus: {
        $nin: Array.from(
          TERMINAL_OPERATIONS_STATUSES,
        ),
      },
      dashboardStatus: {
        $nin: [
          "active",
          "completed",
          "suspended",
        ],
      },
      dashboardLoginEnabled: {
        $ne: true,
      },
      dashboardCredentialsGenerated: {
        $ne: true,
      },
      $and: [
        {
          $or: [
            {
              razorpayOrderId:
                "",
            },
            {
              razorpayOrderId:
                null,
            },
            {
              razorpayOrderId: {
                $exists: false,
              },
            },
          ],
        },
        {
          $or: [
            {
              razorpayPaymentId:
                "",
            },
            {
              razorpayPaymentId:
                null,
            },
            {
              razorpayPaymentId: {
                $exists: false,
              },
            },
          ],
        },
        {
          $or: [
            {
              internshipSelectionDeadlineAt: {
                $gt: now,
              },
            },
            {
              internshipSelectionDeadlineAt:
                null,
            },
            {
              internshipSelectionDeadlineAt: {
                $exists: false,
              },
            },
          ],
        },
        {
          $or: [
            {
              paymentVerifiedAt:
                null,
            },
            {
              paymentVerifiedAt: {
                $exists: false,
              },
            },
          ],
        },
      ],
    };

    const updatedAt =
      safeDate(
        student.updatedAt,
      );

    if (!updatedAt) {
      return failure(
        "The student record requires synchronization before selection.",
        "STUDENT_VERSION_UNAVAILABLE",
      );
    }

    filter.updatedAt = updatedAt;
    if (student.flowVersion === 2) {
      filter.credentialsGeneratedAt = safeDate(student.credentialsGeneratedAt);
      filter.credentialsExpiresAt = { $eq: getOriginalApplicantDeadline(student), $gt: new Date() };
      filter.dateOfBirth = safeDate(student.dateOfBirth);
      filter.emailVerified = true;
      filter.initialCredentialsRevokedAt = null;
      filter.loginEnabled = true;
      filter.isActive = true;
      filter.accountLocked = { $ne: true };
    }
    filter.internshipPlanRevision = student.internshipPlanRevision == null ? { $in: [null, 0] } : student.internshipPlanRevision;
    filter.paymentAttemptGroupId = { $in: [null, ""] };
    filter.paymentVerifiedAt = null;
    filter.checkoutRevision = student.checkoutRevision == null ? { $in: [null, 0] } : student.checkoutRevision;
    filter.internshipSelectionDeadlineAt = { $eq: safeDate(student.internshipSelectionDeadlineAt), $gt: new Date() };

    if (
      selection.deadlineAt.getTime() <=
      Date.now()
    ) {
      return failure(
        "The internship selection window has expired.",
        "INTERNSHIP_SELECTION_WINDOW_EXPIRED",
      );
    }

    const updateSelection = (session?: ClientSession) => StudentModel.findOneAndUpdate(
        filter,
        {
          $inc: { internshipPlanRevision: 1 },
          $set: {
            internshipPlanChangedAt: now,
            checkoutRetryAuthorizedAt: null,
            checkoutRetryAuthorizedRevision: null,
            internshipId,
            internshipTrack:
              track,
            internshipPlan:
              normalizePlanCode(
                plan.planCode,
              ),
            internshipPlanCode:
              plan.planCode,
            internshipDurationMonths:
              plan.durationMonths,
            internshipDurationDays:
              plan.durationDays,
            internshipSelectionAt:
              now,
            internshipSelectionWindowStartedAt:
              selection.startedAt,
            internshipSelectionDeadlineAt:
              selection.deadlineAt,
            internshipSelectionWindowExpired:
              false,
            internshipSelectionExpiredAt:
              null,
            internshipStatus:
              "payment-pending",
            startPreference,
            checkoutLifecycleStatus: "none",
            checkoutClosedAt: null,
            checkoutCloseReason: "",
            paymentExpiredAt: null,
            paymentStatus:
              "pending",
            paymentAmount:
              plan.amount,
            paymentCurrency:
              plan.currency,
            studentOpsStatus:
              "not-ready",
            studentOpsApprovalStatus:
              "pending",
            dashboardStatus:
              "locked",
            dashboardLoginEnabled:
              false,
          },
        },
        {
          returnDocument: "after",
          runValidators: true,
          context: "query",
          upsert: false,
          ...(session ? { session } : {}),
        },
      )
        .select(STUDENT_PROJECTION)
        .lean()
        .exec();

    const updatedStudent = student.flowVersion === 2 ? await (async () => {
      const session = await StudentModel.db.startSession();
      try {
        return await session.withTransaction(async () => {
          if (Date.now() >= selection.deadlineAt!.getTime()) throw new InternshipServiceError("INTERNSHIP_SELECTION_WINDOW_EXPIRED", "The internship selection window has expired.", 409);
          assertApplicantSelectionReadiness(student);
          const updated = await updateSelection(session);
          if (!updated) throw new InternshipServiceError("INTERNSHIP_SELECTION_CONFLICT", "Selection changed. Refresh and retry.", 409);
          await synchronizeApplicantPlan(student, internshipId, plan, now, session);
          return updated;
        });
      } finally { await session.endSession(); }
    })() : await updateSelection();

    if (!updatedStudent) {
      return failure(
        "The student record changed or the selection is no longer available. Refresh and try again.",
        "INTERNSHIP_SELECTION_CONFLICT",
      );
    }

    return success(
      {
        studentId:
          cleanString(
            updatedStudent.studentId,
            MAX_STUDENT_ID_LENGTH,
          ),
        internshipId,
        planCode:
          plan.planCode,
        internshipPlan:
          plan.name,
        durationMonths:
          plan.durationMonths,
        durationDays:
          plan.durationDays,
        amount:
          plan.amount,
        currency:
          plan.currency,
        amountInPaise:
          plan.amountInPaise,
        internshipTrack:
          track,
        startPreference,
        internshipStatus:
          "payment-pending",
        paymentStatus:
          "pending",
        dashboardActivation:
          "NOT_ACTIVE",
        dashboardLogin:
          "LOCKED",
        pricingAuthoritative:
          true,
        selectionDeadlineAt:
          selection.deadlineAt,
        selectionRemainingSeconds:
          remainingSeconds(
            selection.deadlineAt,
            new Date(),
          ),
        checkoutDurationMinutes:
          INTERNSHIP_FLOW_LIMITS
            .CHECKOUT_MINUTES,
        idempotent:
          false,
      },
      "Internship selected successfully. Payment is now pending.",
      "INTERNSHIP_SELECTED",
    );
  } catch (error) {
    return handleInternshipError(
      "selectInternship",
      error,
    );
  }
}

export async function getInternshipStatus(
  studentId: string,
): Promise<
  ServiceResult<InternshipStatus>
> {
  try {
    const student =
      await requireStudent(
        studentId,
      );

    return success(
      buildInternshipStatus(
        student,
      ),
      "Internship status loaded successfully.",
      "INTERNSHIP_STATUS_LOADED",
    );
  } catch (error) {
    return handleInternshipError<
      InternshipStatus
    >(
      "getInternshipStatus",
      error,
    );
  }
}

export async function getInternshipSummary(
  studentId: string,
): Promise<
  ServiceResult<InternshipSummary>
> {
  try {
    const student =
      await requireStudent(
        studentId,
      );

    const now =
      new Date();

    return success(
      {
        status:
          buildInternshipStatus(
            student,
            now,
          ),
        eligibility:
          buildEligibility(
            student,
            now,
          ),
        plans:
          getInternshipPlans(),
      },
      "Internship summary loaded successfully.",
      "INTERNSHIP_SUMMARY_LOADED",
    );
  } catch (error) {
    return handleInternshipError<
      InternshipSummary
    >(
      "getInternshipSummary",
      error,
    );
  }
}

function buildPaymentReadiness(
  record: StudentRecord,
  now = new Date(),
): InternshipPaymentReadiness {
  const status =
    buildInternshipStatus(
      record,
      now,
    );

  const plan =
    resolveSelectedPlan(record);

  const selection =
    getInternshipSelectionWindow(
      record,
      now,
    );

  const checkout =
    getInternshipCheckoutWindow(
      record,
      now,
    );

  const base: InternshipPaymentReadiness =
    {
      ready: false,
      reasonCode:
        "PAYMENT_NOT_READY",
      reason:
        "Internship payment is not ready.",
      studentId:
        status.studentId,
      planCode:
        plan?.code ?? "",
      canonicalPlanCode:
        plan?.planCode ?? "",
      planName:
        plan?.name ?? "",
      amount:
        plan?.amount ?? 0,
      amountInPaise:
        plan?.amountInPaise ?? 0,
      currency:
        plan?.currency ??
        DEFAULT_CURRENCY,
      paymentStatus:
        status.paymentStatus,
      internshipStatus:
        status.internshipStatus,
      pricingAuthoritative:
        true,
      selectionDeadlineAt:
        selection.deadlineAt,
      selectionRemainingSeconds:
        selection.remainingSeconds,
      checkoutExpiresAt:
        checkout.expiresAt,
      checkoutRemainingSeconds:
        checkout.remainingSeconds,
      existingOrder:
        checkout.hasOrder,
      canResumeCheckout:
        false,
      reconciliationRequired:
        false,
    };

  if (
    !isApplicationApproved(record)
  ) {
    return {
      ...base,
      reasonCode:
        "APPLICATION_NOT_APPROVED",
      reason:
        "Main Admin approval is required before payment.",
    };
  }

  if (
    !isAssessmentPassed(record)
  ) {
    return {
      ...base,
      reasonCode:
        "ASSESSMENT_NOT_PASSED",
      reason:
        "Assessment must be passed before payment.",
    };
  }

  if (
    status.paymentStatus === "paid"
  ) {
    return {
      ...base,
      reasonCode:
        "PAYMENT_ALREADY_COMPLETED",
      reason:
        "Payment has already been completed.",
      reconciliationRequired:
        !hasVerifiedStudentPayment(
          record,
          now,
        ),
    };
  }

  if (
    status.paymentStatus ===
    "refunded"
  ) {
    return {
      ...base,
      reasonCode:
        "PAYMENT_REFUNDED",
      reason:
        "Refunded payments require administrative review.",
    };
  }

  if (
    !plan ||
    !status.internshipTrack ||
    !assignedDomain(record) || assignedDomain(record) !== normalizeDomain(status.internshipTrack)
  ) {
    return {
      ...base,
      reasonCode:
        "PLAN_NOT_SELECTED",
      reason:
        "Select a valid internship plan and track before payment.",
    };
  }

  if (
    !selection.valid ||
    selection.expired ||
    !selection.startedAt ||
    !selection.deadlineAt
  ) {
    return {
      ...base,
      reasonCode:
        "INTERNSHIP_SELECTION_WINDOW_EXPIRED",
      reason:
        "The internship selection window is invalid or expired.",
      reconciliationRequired:
        checkout.hasOrder,
    };
  }

  const selectedAt =
    validPastDate(
      record.internshipSelectionAt,
      now,
    );

  if (
    !selectedAt ||
    selectedAt.getTime() <
      selection.startedAt.getTime() ||
    selectedAt.getTime() >=
      selection.deadlineAt.getTime()
  ) {
    return {
      ...base,
      reasonCode:
        "INVALID_PLAN_SELECTION",
      reason:
        "The internship plan was not selected within a valid selection window.",
    };
  }

  if (
    record.internshipApplicationAllowed !==
    true
  ) {
    return {
      ...base,
      reasonCode:
        "INTERNSHIP_NOT_AVAILABLE",
      reason:
        "Internship payment has not been enabled.",
    };
  }

  if (
    numberValue(
      record.paymentAmount,
      -1,
    ) !== plan.amount
  ) {
    return {
      ...base,
      reasonCode:
        "STORED_PRICE_MISMATCH",
      reason:
        "Stored payment amount does not match the official internship price.",
      reconciliationRequired:
        true,
    };
  }

  if (
    normalizeCurrency(
      record.paymentCurrency,
    ) !== plan.currency
  ) {
    return {
      ...base,
      reasonCode:
        "STORED_CURRENCY_MISMATCH",
      reason:
        "Stored payment currency does not match the official internship currency.",
      reconciliationRequired:
        true,
    };
  }

  if (
    nonNegativeInteger(
      record.internshipDurationMonths,
    ) !== plan.durationMonths ||
    nonNegativeInteger(
      record.internshipDurationDays,
    ) !== plan.durationDays
  ) {
    return {
      ...base,
      reasonCode:
        "STORED_DURATION_MISMATCH",
      reason:
        "Stored internship duration does not match the selected plan.",
      reconciliationRequired:
        true,
    };
  }

  if (
    status.internshipStatus !==
    "payment-pending"
  ) {
    return {
      ...base,
      reasonCode:
        "INTERNSHIP_NOT_PAYMENT_PENDING",
      reason:
        "Internship must be selected before payment can be initiated.",
    };
  }

  if (
    status.studentOpsApprovalStatus !==
      "pending" ||
    TERMINAL_OPERATIONS_STATUSES.has(
      status.studentOpsStatus,
    ) ||
    status.dashboardLoginEnabled ||
    ["active", "completed", "suspended"].includes(status.dashboardStatus) ||
    Boolean(record.dashboardDeactivatedAt) ||
    status.dashboardCredentialsGenerated
  ) {
    return {
      ...base,
      reasonCode:
        "OPERATIONS_STATE_CONFLICT",
      reason:
        "The current Operations or dashboard state prevents payment creation.",
    };
  }

  if (
    hasRazorpayPayment(record) ||
    safeDate(
      record.paymentVerifiedAt,
    )
  ) {
    return {
      ...base,
      reasonCode:
        "PAYMENT_RECONCILIATION_REQUIRED",
      reason:
        "Existing payment evidence must be reconciled before another payment is initiated.",
      reconciliationRequired:
        true,
    };
  }

  if (
    !VALID_CHECKOUT_PAYMENT_STATUSES.has(
      status.paymentStatus,
    ) && !(status.paymentStatus === "unpaid" && !checkout.hasOrder && normalizeStatus(record.checkoutLifecycleStatus) === "superseded" && validPastDate(record.checkoutClosedAt, now))
  ) {
    return {
      ...base,
      reasonCode:
        "INVALID_PAYMENT_STATE",
      reason:
        "The current payment state does not permit checkout.",
    };
  }

  if (!/^[a-f0-9]{24}$/.test(String(record.internshipId || ""))) {
    return { ...base, reasonCode: "INVALID_INTERNSHIP_ID", reason: "A valid selected internship is required." };
  }
  if (!checkout.hasOrder && cleanString(record.paymentAttemptGroupId, 200)) {
    return { ...base, reasonCode: "PAYMENT_RECONCILIATION_REQUIRED", reason: "Checkout identity requires reconciliation.", reconciliationRequired: true };
  }
  if ((record as VerifiedRecord)[blockedLedger]) {
    return { ...base, reasonCode: "PAYMENT_RECONCILIATION_REQUIRED", reason: "Existing payment activity requires administrative review.", reconciliationRequired: true };
  }

  if (
    checkout.hasOrder
  ) {
    if (
      checkout.valid &&
      !checkout.expired &&
      status.paymentStatus ===
        "pending"
    ) {
      return {
        ...base,
        reasonCode:
          "EXISTING_CHECKOUT_AVAILABLE",
        reason:
          "An existing Razorpay checkout is available.",
        canResumeCheckout:
          true,
      };
    }

    return {
      ...base,
      reasonCode:
        "PAYMENT_ORDER_REQUIRES_RECONCILIATION",
      reason:
        "The existing Razorpay order must be reconciled before another order can be created.",
      reconciliationRequired:
        true,
    };
  }

  if (
    !["pending", "unpaid"].includes(status.paymentStatus)
  ) {
    return {
      ...base,
      reasonCode:
        "PAYMENT_RETRY_REQUIRED",
      reason:
        "The payment must be safely reset by the payment service before retrying.",
    };
  }

  return {
    ...base,
    ready:
      true,
    reasonCode:
      "PAYMENT_READY",
    reason:
      "Selected internship plan is ready for server-side payment order creation.",
  };
}

export async function getInternshipPaymentReadiness(
  studentId: string,
): Promise<
  ServiceResult<InternshipPaymentReadiness>
> {
  try {
    const student =
      await requireStudent(
        studentId,
      );

    const readiness =
      buildPaymentReadiness(
        student,
      );

    return success(
      readiness,
      readiness.reason,
      readiness.reasonCode,
    );
  } catch (error) {
    return handleInternshipError<
      InternshipPaymentReadiness
    >(
      "getInternshipPaymentReadiness",
      error,
    );
  }
}

export async function assertInternshipPaymentReady(
  studentId: string,
): Promise<InternshipPaymentReadiness> {
  const student =
    await requireStudent(
      studentId,
    );

  const readiness =
    buildPaymentReadiness(
      student,
    );

  if (!readiness.ready) {
    throw new InternshipServiceError(
      readiness.reasonCode,
      readiness.reason,
      409,
    );
  }

  return readiness;
}

function buildOperationsStatus(
  record: StudentRecord,
  now = new Date(),
): InternshipOperationsStatus {
  const status =
    buildInternshipStatus(
      record,
      now,
    );

  const paymentCompleted =
    status.paymentStatus ===
    "paid";

  const paymentVerified =
    hasVerifiedStudentPayment(
      record,
      now,
    );

  const mainAdminApproved =
    isApplicationApproved(record);

  const assessmentPassed =
    isAssessmentPassed(record);

  const credentials =
    getDashboardCredentialsState(
      record,
      now,
    );

  const period =
    getInternshipPeriod(
      record,
      now,
    );

  const readyForOperationsReview =
    mainAdminApproved &&
    assessmentPassed &&
    paymentVerified &&
    status.studentOpsApprovalStatus ===
      "pending" &&
    status.studentOpsStatus ===
      "pending-review" &&
    !TERMINAL_INTERNSHIP_STATUSES.has(
      status.internshipStatus,
    ) &&
    !status.dashboardLoginEnabled;

  const approvedAt =
    validPastDate(
      record.studentOpsApprovedAt,
      now,
    );

  const approvedBy =
    adminReference(record.studentOpsApprovedBy);

  const operationsApproved =
    status.studentOpsApprovalStatus ===
      "approved" &&
    Boolean(
      approvedAt &&
      approvedBy,
    );

  const dashboardActivationAllowed =
    mainAdminApproved &&
    assessmentPassed &&
    paymentVerified &&
    operationsApproved &&
    (
      status.studentOpsStatus ===
        "approved" ||
      status.studentOpsStatus ===
        "active"
    ) &&
    !TERMINAL_INTERNSHIP_STATUSES.has(
      status.internshipStatus,
    ) &&
    credentials.valid &&
    period.active &&
    !status.dashboardLoginEnabled;

  let reasonCode =
    "OPERATIONS_STATUS";

  let reason =
    "Internship Operations status loaded.";

  if (!mainAdminApproved) {
    reasonCode =
      "APPLICATION_NOT_APPROVED";

    reason =
      "Main Admin approval is required.";
  } else if (
    !assessmentPassed
  ) {
    reasonCode =
      "ASSESSMENT_NOT_PASSED";

    reason =
      "Assessment must be passed.";
  } else if (
    !paymentVerified
  ) {
    reasonCode =
      "PAYMENT_NOT_VERIFIED";

    reason =
      "Verified payment is required before Student Operations review.";
  } else if (
    status.studentOpsApprovalStatus ===
    "rejected"
  ) {
    reasonCode =
      "OPERATIONS_APPROVAL_REJECTED";

    reason =
      "Student Operations approval was rejected.";
  } else if (
    readyForOperationsReview
  ) {
    reasonCode =
      "OPERATIONS_REVIEW_PENDING";

    reason =
      "Verified payment is waiting for Student Operations approval.";
  } else if (
    !operationsApproved
  ) {
    reasonCode =
      "STUDENT_OPERATIONS_APPROVAL_REQUIRED";

    reason =
      "Student Operations approval is required.";
  } else if (
    credentials.accountLocked ||
    credentials.deactivated
  ) {
    reasonCode =
      "DASHBOARD_ACCOUNT_UNAVAILABLE";

    reason =
      "The dashboard account is locked or deactivated.";
  } else if (
    !credentials.generated
  ) {
    reasonCode =
      "DASHBOARD_CREDENTIALS_REQUIRED";

    reason =
      "Dashboard credentials must be generated.";
  } else if (
    credentials.expired
  ) {
    reasonCode =
      "DASHBOARD_CREDENTIALS_EXPIRED";

    reason =
      "Initial dashboard credentials have expired.";
  } else if (
    period.expired
  ) {
    reasonCode =
      "INTERNSHIP_EXPIRED";

    reason =
      "The internship period has expired.";
  } else if (
    !period.active
  ) {
    reasonCode =
      "INTERNSHIP_PERIOD_NOT_ACTIVE";

    reason =
      "A valid active internship period is required.";
  } else if (
    dashboardActivationAllowed
  ) {
    reasonCode =
      "DASHBOARD_ACTIVATION_ALLOWED";

    reason =
      "Student Operations approval is complete and dashboard activation is allowed.";
  } else if (
    status.dashboardStatus ===
      "active" &&
    status.dashboardLoginEnabled &&
    credentials.valid
  ) {
    reasonCode =
      "DASHBOARD_ALREADY_ACTIVE";

    reason =
      "The student dashboard is already active.";
  }

  return {
    studentId:
      status.studentId,
    paymentCompleted,
    paymentStatus:
      status.paymentStatus,
    internshipStatus:
      status.internshipStatus,
    studentOpsApprovalStatus:
      status.studentOpsApprovalStatus,
    studentOpsStatus:
      status.studentOpsStatus,
    readyForOperationsReview,
    dashboardStatus:
      status.dashboardStatus,
    dashboardLoginEnabled:
      status.dashboardLoginEnabled,
    dashboardActivationAllowed,
    reasonCode,
    reason,
    mainAdminApproved,
    assessmentPassed,
    paymentVerified,
    credentialsGenerated:
      credentials.generated,
    credentialsExpired:
      credentials.expired,
  };
}

export async function getInternshipOperationsStatus(
  studentId: string,
): Promise<
  ServiceResult<InternshipOperationsStatus>
> {
  try {
    const student =
      await requireStudent(
        studentId,
      );

    const status =
      buildOperationsStatus(
        student,
      );

    return success(
      status,
      status.reason,
      status.reasonCode,
    );
  } catch (error) {
    return handleInternshipError<
      InternshipOperationsStatus
    >(
      "getInternshipOperationsStatus",
      error,
    );
  }
}

function buildDashboardState(
  record: StudentRecord,
  now = new Date(),
): InternshipDashboardState {
  const status =
    buildInternshipStatus(
      record,
      now,
    );

  const paymentCompleted =
    status.paymentStatus ===
    "paid";

  const paymentVerified =
    hasVerifiedStudentPayment(
      record,
      now,
    );

  const mainAdminApproved =
    isApplicationApproved(record);

  const assessmentPassed =
    isAssessmentPassed(record);

  const operationsApproved =
    status.studentOpsApprovalStatus ===
      "approved" &&
    Boolean(
      validPastDate(
        record.studentOpsApprovedAt,
        now,
      ),
    ) &&
    Boolean(
      adminReference(record.studentOpsApprovedBy),
    );

  const period =
    getInternshipPeriod(
      record,
      now,
    );

  const credentials =
    getDashboardCredentialsState(
      record,
      now,
    );

  const internshipActive =
    status.internshipStatus ===
      "active" &&
    status.studentOpsStatus ===
      "active" &&
    period.active;

  const dashboardActive =
    status.dashboardStatus ===
    "active";

  const allowed =
    mainAdminApproved &&
    assessmentPassed &&
    paymentVerified &&
    operationsApproved &&
    internshipActive &&
    dashboardActive &&
    status.dashboardLoginEnabled &&
    credentials.valid;

  let reasonCode =
    "DASHBOARD_LOCKED";

  let reason =
    "Student dashboard is not active.";

  if (!mainAdminApproved) {
    reasonCode =
      "APPLICATION_NOT_APPROVED";

    reason =
      "Main Admin approval is required.";
  } else if (
    !assessmentPassed
  ) {
    reasonCode =
      "ASSESSMENT_NOT_PASSED";

    reason =
      "Assessment must be passed before dashboard access.";
  } else if (
    !paymentVerified
  ) {
    reasonCode =
      "PAYMENT_NOT_VERIFIED";

    reason =
      "Verified payment is required before dashboard access.";
  } else if (
    !operationsApproved
  ) {
    reasonCode =
      "STUDENT_OPERATIONS_APPROVAL_REQUIRED";

    reason =
      "Student Operations approval is required.";
  } else if (
    credentials.deactivated
  ) {
    reasonCode =
      "DASHBOARD_DEACTIVATED";

    reason =
      "The dashboard account has been deactivated.";
  } else if (
    credentials.accountLocked
  ) {
    reasonCode =
      "DASHBOARD_ACCOUNT_LOCKED";

    reason =
      "The dashboard account is locked.";
  } else if (
    period.expired
  ) {
    reasonCode =
      "INTERNSHIP_EXPIRED";

    reason =
      "The internship period has expired.";
  } else if (
    !internshipActive
  ) {
    reasonCode =
      "INTERNSHIP_NOT_ACTIVE";

    reason =
      "The internship is not currently active.";
  } else if (
    !credentials.generated
  ) {
    reasonCode =
      "DASHBOARD_CREDENTIALS_REQUIRED";

    reason =
      "Dashboard credentials have not been generated.";
  } else if (
    credentials.expired
  ) {
    reasonCode =
      "DASHBOARD_CREDENTIALS_EXPIRED";

    reason =
      "Initial dashboard credentials have expired.";
  } else if (
    !credentials.valid
  ) {
    reasonCode =
      "DASHBOARD_CREDENTIALS_INVALID";

    reason =
      "Dashboard credentials are unavailable or invalid.";
  } else if (
    !dashboardActive
  ) {
    reasonCode =
      "DASHBOARD_NOT_ACTIVE";

    reason =
      "Dashboard has not been activated.";
  } else if (
    !status.dashboardLoginEnabled
  ) {
    reasonCode =
      "DASHBOARD_LOGIN_DISABLED";

    reason =
      "Dashboard login is currently disabled.";
  } else if (allowed) {
    reasonCode =
      "DASHBOARD_ACTIVE";

    reason =
      "Student dashboard is active.";
  }

  return {
    studentId:
      status.studentId,
    paymentCompleted,
    operationsApproved,
    dashboardStatus:
      status.dashboardStatus,
    dashboardLoginEnabled:
      status.dashboardLoginEnabled,
    internshipActive,
    allowed,
    reasonCode,
    reason,
    mainAdminApproved,
    assessmentPassed,
    paymentVerified,
    internshipExpired:
      period.expired,
    internshipRemainingDays:
      period.remainingDays,
    accountLocked:
      credentials.accountLocked,
    credentialsExpired:
      credentials.expired,
  };
}

export async function getInternshipDashboardState(
  studentId: string,
): Promise<
  ServiceResult<InternshipDashboardState>
> {
  try {
    const student =
      await requireStudent(
        studentId,
      );

    const dashboard =
      buildDashboardState(
        student,
      );

    return success(
      dashboard,
      dashboard.reason,
      dashboard.reasonCode,
    );
  } catch (error) {
    return handleInternshipError<
      InternshipDashboardState
    >(
      "getInternshipDashboardState",
      error,
    );
  }
}

export async function assertInternshipDashboardAccess(
  studentId: string,
): Promise<InternshipDashboardState> {
  const student =
    await requireStudent(
      studentId,
    );

  const dashboard =
    buildDashboardState(
      student,
    );

  if (!dashboard.allowed) {
    throw new InternshipServiceError(
      dashboard.reasonCode,
      dashboard.reason,
      403,
    );
  }

  return dashboard;
}

export async function assertInternshipOperationsReviewReady(
  studentId: string,
): Promise<InternshipOperationsStatus> {
  const student =
    await requireStudent(
      studentId,
    );

  const operations =
    buildOperationsStatus(
      student,
    );

  if (
    !operations.readyForOperationsReview
  ) {
    throw new InternshipServiceError(
      operations.reasonCode,
      operations.reason,
      409,
    );
  }

  return operations;
}

export async function assertInternshipDashboardActivationReady(
  studentId: string,
): Promise<InternshipOperationsStatus> {
  const student =
    await requireStudent(
      studentId,
    );

  const operations =
    buildOperationsStatus(
      student,
    );

  if (
    !operations.dashboardActivationAllowed
  ) {
    throw new InternshipServiceError(
      operations.reasonCode,
      operations.reason,
      409,
    );
  }

  return operations;
}

export function getInternshipLifecycleState(
  status: InternshipLifecycleInput,
): {
  paymentVerified: boolean;
  operationsPending: boolean;
  operationsApproved: boolean;
  dashboardActive: boolean;
  internshipActive: boolean;
} {
  const mainAdminApproved =
    status.mainAdminApproved ===
    true;

  const assessmentPassed =
    status.assessmentPassed ===
    true;

  const paymentVerified =
    status.paymentStatus ===
      "paid" &&
    status.paymentVerified ===
      true &&
    mainAdminApproved &&
    assessmentPassed;

  const operationsPending =
    paymentVerified &&
    status.studentOpsApprovalStatus ===
      "pending" &&
    status.studentOpsStatus ===
      "pending-review";

  const operationsApproved =
    paymentVerified &&
    status.studentOpsApprovalStatus ===
      "approved";

  const startedAt =
    safeDate(
      status.internshipStartDate,
    );

  const endsAt =
    safeDate(
      status.internshipEndDate,
    );

  const now =
    Date.now();

  const internshipActive =
    operationsApproved &&
    status.internshipStatus ===
      "active" &&
    status.studentOpsStatus ===
      "active" &&
    status.internshipExpired !==
      true &&
    Boolean(
      startedAt &&
      endsAt &&
      startedAt.getTime() <= now &&
      endsAt.getTime() > now,
    );

  const dashboardActive =
    internshipActive &&
    status.dashboardStatus ===
      "active" &&
    status.dashboardLoginEnabled &&
    status.dashboardCredentialsGenerated === true &&
    status.dashboardAccountLocked === false;

  return {
    paymentVerified,
    operationsPending,
    operationsApproved,
    dashboardActive,
    internshipActive,
  };
}

export async function getInternshipFlowState(
  studentId: string,
): Promise<
  ServiceResult<{
    status: InternshipStatus;
    eligibility: InternshipEligibility;
    payment: InternshipPaymentReadiness;
    operations: InternshipOperationsStatus;
    dashboard: InternshipDashboardState;
    plans: InternshipPlanDetails[];
    nextAction: string;
    generatedAt: Date;
  }>
> {
  try {
    const student =
      await requireStudent(
        studentId,
      );

    const now =
      new Date();

    const status =
      buildInternshipStatus(
        student,
        now,
      );

    const eligibility =
      buildEligibility(
        student,
        now,
      );

    const payment =
      buildPaymentReadiness(
        student,
        now,
      );

    const operations =
      buildOperationsStatus(
        student,
        now,
      );

    const dashboard =
      buildDashboardState(
        student,
        now,
      );

    let nextAction =
      "CONTACT_SUPPORT";

    if (
      !status.mainAdminApproved
    ) {
      nextAction =
        "WAIT_FOR_MAIN_ADMIN_APPROVAL";
    } else if (
      !status.assessmentPassed
    ) {
      nextAction =
        "COMPLETE_ASSESSMENT";
    } else if (
      status.paymentStatus ===
      "refunded"
    ) {
      nextAction =
        "REQUEST_ADMIN_REVIEW";
    } else if (
      status.paymentStatus ===
        "paid" &&
      !status.paymentVerified
    ) {
      nextAction =
        "RECONCILE_PAYMENT";
    } else if (
      dashboard.allowed
    ) {
      nextAction =
        "OPEN_STUDENT_DASHBOARD";
    } else if (
      status.internshipExpired ||
      status.internshipStatus ===
        "completed"
    ) {
      nextAction =
        "REVIEW_INTERNSHIP_COMPLETION";
    } else if (
      operations.dashboardActivationAllowed
    ) {
      nextAction =
        "ACTIVATE_DASHBOARD";
    } else if (
      operations.readyForOperationsReview
    ) {
      nextAction =
        "WAIT_FOR_OPERATIONS_APPROVAL";
    } else if (
      status.paymentVerified &&
      status.studentOpsApprovalStatus ===
        "rejected"
    ) {
      nextAction =
        "REQUEST_ADMIN_REVIEW";
    } else if (
      status.paymentVerified &&
      status.studentOpsApprovalStatus ===
        "approved" &&
      !operations.credentialsGenerated
    ) {
      nextAction =
        "GENERATE_DASHBOARD_CREDENTIALS";
    } else if (
      status.paymentVerified &&
      operations.credentialsExpired
    ) {
      nextAction =
        "RESET_DASHBOARD_CREDENTIALS";
    } else if (
      status.paymentVerified &&
      status.studentOpsApprovalStatus ===
        "pending"
    ) {
      nextAction =
        "WAIT_FOR_OPERATIONS_APPROVAL";
    } else if (
      payment.reconciliationRequired
    ) {
      nextAction =
        "RECONCILE_PAYMENT";
    } else if (
      payment.canResumeCheckout
    ) {
      nextAction =
        "RESUME_PAYMENT_CHECKOUT";
    } else if (
      payment.ready
    ) {
      nextAction =
        "CREATE_PAYMENT_ORDER";
    } else if (
      eligibility.eligible
    ) {
      nextAction =
        "SELECT_INTERNSHIP_PLAN";
    } else if (
      eligibility.selectionWindowExpired &&
      status.paymentStatus !== "paid"
    ) {
      nextAction =
        "SELECTION_WINDOW_EXPIRED";
    }

    return success(
      {
        status,
        eligibility,
        payment,
        operations,
        dashboard,
        plans:
          getInternshipPlans(),
        nextAction,
        generatedAt:
          now,
      },
      "Internship flow state loaded successfully.",
      "INTERNSHIP_FLOW_STATE_LOADED",
    );
  } catch (error) {
    return handleInternshipError(
      "getInternshipFlowState",
      error,
    );
  }
}

const internshipService = {
  getInternshipPlans,
  getPublicInternshipPlans,
  getInternshipPlan,
  isValidInternshipPlan,
  isSupportedInternshipPlan,
  normalizeInternshipPlanCode,
  validateInternshipPlanPricing,
  verifySelectedPlanAmount,
  calculateInternshipSelectionDeadline,
  calculateInternshipCheckoutExpiry,
  calculateInternshipEndDate,
  calculateInitialCredentialsExpiry,
  getInternshipSelectionWindow,
  getInternshipCheckoutWindow,
  getInternshipEligibility,
  selectInternship,
  getInternshipStatus,
  getInternshipSummary,
  getInternshipPaymentReadiness,
  getInternshipOperationsStatus,
  getInternshipDashboardState,
  getInternshipLifecycleState,
  getInternshipFlowState,
  assertInternshipPaymentReady,
  assertInternshipDashboardAccess,
  assertInternshipOperationsReviewReady,
  assertInternshipDashboardActivationReady,
};

export default internshipService;
