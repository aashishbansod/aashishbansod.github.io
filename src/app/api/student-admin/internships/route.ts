import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

import connectDB from "@/lib/db";

import Internship, {
  INTERNSHIP_DURATIONS,
  INTERNSHIP_MODES,
  INTERNSHIP_PLAN_CODES,
  INTERNSHIP_PLAN_CONFIG,
} from "@/models/Internship";

import {
  STUDENT_ADMIN_AUTH_COOKIE_NAME,
  verifyAccessToken,
} from "@/lib/auth";

import {
  getStudentAdminModel,
  requireStudentAdminSessionPermission,
  type StudentAdminSessionContext,
} from "@/models/StudentAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

type Data = Record<string, unknown>;

type Status =
  | "active"
  | "inactive"
  | "draft"
  | "closed";

type PlanCode =
  (typeof INTERNSHIP_PLAN_CODES)[number];

type Duration =
  (typeof INTERNSHIP_DURATIONS)[number];

type Mode =
  (typeof INTERNSHIP_MODES)[number];

type Permission =
  | "internships"
  | "settings"
  | "approveInternships";

type Administrator = {
  id: string;
  adminId: string;
  objectId: mongoose.Types.ObjectId;
  session: StudentAdminSessionContext;
};

type CatalogPlan = {
  planCode: PlanCode;
  duration: Duration;
  durationMonths: number;
  durationDays: number;
  price: number;
  priceInPaise: number;
  sortOrder: number;
  currency: "INR";
};

const DEFAULT_LIMIT = 25;

const MAX_LIMIT = 100;

const MAX_PAGE = 10000;

const MAX_SEARCH_LENGTH = 120;

const MAX_DOMAIN_LENGTH = 150;

const MAX_BODY_BYTES = 64 * 1024;

const MAX_TOKEN_LENGTH = 8192;

const QUERY_TIMEOUT = 15000;

const MAX_DOMAIN_SUMMARIES = 200;

const PLAN_SELECTION_WINDOW_HOURS = 72;

const PAYMENT_CHECKOUT_WINDOW_MINUTES = 10;

const INITIAL_CREDENTIAL_VALIDITY_DAYS = 3;

const CANONICAL_PLANS = Object.freeze({
  ONE_MONTH: Object.freeze({
    durationMonths: 1,
    durationDays: 30,
    price: 499,
    priceInPaise: 49900,
  }),
  THREE_MONTHS: Object.freeze({
    durationMonths: 3,
    durationDays: 90,
    price: 999,
    priceInPaise: 99900,
  }),
  SIX_MONTHS: Object.freeze({
    durationMonths: 6,
    durationDays: 180,
    price: 1699,
    priceInPaise: 169900,
  }),
});

const CANONICAL_PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;

const STATUSES: readonly Status[] = [
  "active",
  "inactive",
  "draft",
  "closed",
];

const WRITE_PERMISSIONS: readonly Permission[] = [
  "internships",
  "settings",
  "approveInternships",
];

const ARRAY_FIELDS = [
  "skills",
  "technologies",
  "requirements",
  "responsibilities",
  "tags",
] as const;

const BOOLEAN_FIELDS = [
  "isPublic",
  "isSelectable",
  "assessmentRequired",
  "applicationRequired",
  "featured",
  "certificateEligible",
] as const;

const TEXT_LIMITS = {
  description: 5000,
  stipend: 200,
  location: 200,
  eligibility: 3000,
  notes: 3000,
  assessmentDomain: 150,
} as const;

const CREATE_FIELDS = new Set<string>([
  "title",
  "name",
  "domain",
  "description",
  "assessmentDomain",
  "assessmentRequired",
  "applicationRequired",
  "planCode",
  "duration",
  "durationMonths",
  "durationDays",
  "price",
  "priceInPaise",
  "currency",
  "sortOrder",
  "stipend",
  "mode",
  "location",
  "skills",
  "technologies",
  "requirements",
  "responsibilities",
  "eligibility",
  "maxStudents",
  "status",
  "isPublic",
  "isSelectable",
  "featured",
  "certificateEligible",
  "tags",
  "startDate",
  "endDate",
  "notes",
  "createAllPlans",
]);

const UPDATE_FIELDS = new Set<string>([
  ...Array.from(CREATE_FIELDS).filter(
    (field) => field !== "createAllPlans",
  ),
  "id",
  "_id",
  "internshipId",
  "action",
  "updatedAt",
]);

const SECURITY_HEADERS = Object.freeze({
  "Cache-Control":
    "private, no-store, no-cache, max-age=0, must-revalidate",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie, Origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
});

const PROJECTION = [
  "_id",
  "internshipId",
  "title",
  "name",
  "description",
  "domain",
  "assessmentDomain",
  "assessmentRequired",
  "applicationRequired",
  "planCode",
  "duration",
  "durationMonths",
  "durationDays",
  "sortOrder",
  "price",
  "priceInPaise",
  "currency",
  "stipend",
  "mode",
  "location",
  "skills",
  "technologies",
  "requirements",
  "responsibilities",
  "eligibility",
  "maxStudents",
  "enrolledStudents",
  "applications",
  "applicants",
  "status",
  "isPublic",
  "isSelectable",
  "featured",
  "certificateEligible",
  "tags",
  "startDate",
  "endDate",
  "notes",
  "createdBy",
  "updatedBy",
  "createdAt",
  "updatedAt",
].join(" ");

class ApiError extends Error {
  readonly code: string;

  readonly status: number;

  constructor(
    message: string,
    code: string,
    status = 400,
  ) {
    super(message);

    this.name = "ApiError";

    this.code = code;

    this.status = status;
  }
}

function isRecord(
  value: unknown,
): value is Data {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function record(value: unknown): Data {
  return isRecord(value) ? value : {};
}

function hasOwn(
  value: object,
  key: PropertyKey,
): boolean {
  return Object.prototype.hasOwnProperty.call(
    value,
    key,
  );
}

function text(
  value: unknown,
  fallback = "",
  maximum = 5000,
): string {
  if (typeof value !== "string") {
    return fallback;
  }

  return (
    value
      .replace(
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
        "",
      )
      .trim()
      .slice(0, maximum) || fallback
  );
}

function firstText(
  ...values: unknown[]
): string {
  for (const value of values) {
    const result = text(value);

    if (result) {
      return result;
    }
  }

  return "";
}

function normalizeStatus(
  value: unknown,
): string {
  return text(value)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function normalizeDomain(
  value: string,
): string {
  return value
    .trim()
    .replace(/\s+/g, " ");
}

function numberOrNull(
  value: unknown,
): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    return null;
  }

  return value;
}

function integerOrNull(
  value: unknown,
): number | null {
  const result = numberOrNull(value);

  return result !== null &&
    Number.isSafeInteger(result)
    ? result
    : null;
}

function count(
  value: unknown,
): number {
  return integerOrNull(value) ?? 0;
}

function dateOrNull(
  value: unknown,
): Date | null {
  if (
    !(value instanceof Date) &&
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

  const parsed =
    value instanceof Date
      ? value
      : new Date(value);

  return Number.isFinite(parsed.getTime())
    ? parsed
    : null;
}

function isoDate(
  value: unknown,
): string | null {
  return dateOrNull(value)?.toISOString() ?? null;
}

function escapeRegex(
  value: string,
): string {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
}

function objectIdString(
  value: unknown,
): string {
  if (
    value instanceof mongoose.Types.ObjectId
  ) {
    return value.toHexString();
  }

  return typeof value === "string" &&
    /^[a-fA-F0-9]{24}$/.test(value)
    ? value
    : "";
}

function validateFields(
  body: Data,
  allowed: Set<string>,
): void {
  const unsupported = Object.keys(body).filter(
    (key) => !allowed.has(key),
  );

  if (unsupported.length) {
    throw new ApiError(
      "The request contains unsupported or server-managed fields.",
      "UNSUPPORTED_FIELDS",
    );
  }
}

function requireText(
  value: unknown,
  field: string,
  maximum: number,
  minimum = 1,
): string {
  if (typeof value !== "string") {
    throw new ApiError(
      `${field} must be a string.`,
      "INVALID_TEXT",
    );
  }

  const result = value.trim();

  if (
    result.length < minimum ||
    result.length > maximum ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(
      result,
    )
  ) {
    throw new ApiError(
      `${field} must contain ${minimum}-${maximum} valid characters.`,
      "INVALID_TEXT",
    );
  }

  return result;
}

function optionalText(
  value: unknown,
  field: string,
  maximum: number,
): string {
  if (value === undefined) {
    return "";
  }

  return requireText(
    value,
    field,
    maximum,
    0,
  );
}

function parseBoolean(
  value: unknown,
  field: string,
  fallback?: boolean,
): boolean {
  if (
    value === undefined &&
    fallback !== undefined
  ) {
    return fallback;
  }

  if (typeof value !== "boolean") {
    throw new ApiError(
      `${field} must be a boolean.`,
      "INVALID_BOOLEAN",
    );
  }

  return value;
}

function parseRequiredTrue(
  value: unknown,
  field: string,
): true {
  if (
    value !== undefined &&
    value !== true
  ) {
    throw new ApiError(
      `${field} cannot be disabled for the internship enrollment workflow.`,
      "MAIN_ADMIN_WORKFLOW_REQUIRED",
      422,
    );
  }

  return true;
}

function parseTitle(
  body: Data,
): string {
  if (
    body.title !== undefined &&
    body.name !== undefined
  ) {
    const title = requireText(
      body.title,
      "Title",
      200,
      3,
    );

    const name = requireText(
      body.name,
      "Name",
      200,
      3,
    );

    if (title !== name) {
      throw new ApiError(
        "Title and name must match.",
        "TITLE_CONFLICT",
      );
    }

    return title;
  }

  return requireText(
    body.title ?? body.name,
    "Title",
    200,
    3,
  );
}

function parseDomain(
  value: unknown,
): string {
  const domain = normalizeDomain(
    requireText(
      value,
      "Domain",
      MAX_DOMAIN_LENGTH,
    ),
  );

  if (
    /[\u0000-\u001f\u007f]/.test(domain)
  ) {
    throw new ApiError(
      "Invalid internship domain.",
      "INVALID_DOMAIN",
    );
  }

  return domain;
}

function parseStatus(
  value: unknown,
  fallback?: Status,
): Status {
  if (
    value === undefined &&
    fallback !== undefined
  ) {
    return fallback;
  }

  const result = normalizeStatus(value);

  if (
    !STATUSES.includes(result as Status)
  ) {
    throw new ApiError(
      "Invalid internship status.",
      "INVALID_STATUS",
    );
  }

  return result as Status;
}

function parseMode(
  value: unknown,
): Mode {
  const result =
    value === undefined
      ? "Remote"
      : requireText(value, "Mode", 100);

  if (
    !(INTERNSHIP_MODES as readonly string[]).includes(
      result,
    )
  ) {
    throw new ApiError(
      "Invalid internship mode.",
      "INVALID_MODE",
    );
  }

  return result as Mode;
}

function parseCapacity(
  value: unknown,
  fallback?: number,
): number {
  if (
    value === undefined &&
    fallback !== undefined
  ) {
    return fallback;
  }

  const result =
    typeof value === "string" &&
    /^\d+$/.test(value.trim())
      ? Number(value)
      : value;

  const capacity = integerOrNull(result);

  if (
    capacity === null ||
    capacity > 100000000
  ) {
    throw new ApiError(
      "Invalid internship student capacity.",
      "INVALID_CAPACITY",
    );
  }

  return capacity;
}

function parseArray(
  value: unknown,
  field: string,
): string[] {
  if (value === undefined) {
    return [];
  }

  const entries =
    Array.isArray(value)
      ? value
      : typeof value === "string"
        ? value.split(",")
        : null;

  if (!entries) {
    throw new ApiError(
      `${field} must be an array of strings.`,
      "INVALID_ARRAY",
    );
  }

  if (entries.length > 100) {
    throw new ApiError(
      `${field} cannot contain more than 100 items.`,
      "ARRAY_TOO_LARGE",
    );
  }

  const result: string[] = [];

  const seen = new Set<string>();

  for (const entry of entries) {
    const item = requireText(
      entry,
      field,
      200,
      0,
    );

    if (!item) {
      continue;
    }

    const key = item.toLowerCase();

    if (!seen.has(key)) {
      seen.add(key);

      result.push(item);
    }
  }

  return result;
}

function parseDate(
  value: unknown,
  field: string,
): Date | null {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  if (typeof value !== "string") {
    throw new ApiError(
      `${field} must contain a valid date.`,
      "INVALID_DATE",
    );
  }

  if (
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(
      value,
    )
  ) {
    throw new ApiError(
      `${field} must use a valid ISO date format.`,
      "INVALID_DATE",
    );
  }

  const datePart = value.slice(0, 10);

  const calendarDate = new Date(
    `${datePart}T00:00:00.000Z`,
  );

  if (
    !Number.isFinite(calendarDate.getTime()) ||
    calendarDate.toISOString().slice(0, 10) !== datePart
  ) {
    throw new ApiError(
      `${field} is not a valid calendar date.`,
      "INVALID_DATE",
    );
  }

  const normalized =
    value.length > 10 &&
    !/(Z|[+-]\d{2}:\d{2})$/.test(value)
      ? `${value}+05:30`
      : value.length === 10
        ? `${value}T00:00:00+05:30`
        : value;

  const result = dateOrNull(normalized);

  if (!result) {
    throw new ApiError(
      `${field} is invalid.`,
      "INVALID_DATE",
    );
  }

  return result;
}

function validateDateRange(
  start: Date | null,
  end: Date | null,
): void {
  if (
    start &&
    end &&
    end.getTime() <= start.getTime()
  ) {
    throw new ApiError(
      "End date must be later than start date.",
      "INVALID_DATE_RANGE",
      422,
    );
  }
}

function validatePublicationWindow(
  status: Status,
  endDate: Date | null,
  now: Date,
): void {
  if (
    status === "active" &&
    endDate &&
    endDate.getTime() <= now.getTime()
  ) {
    throw new ApiError(
      "An internship with an expired application window cannot be activated.",
      "APPLICATION_WINDOW_EXPIRED",
      409,
    );
  }
}

function parsePlanCode(
  value: unknown,
): PlanCode {
  const code = text(value).toUpperCase();

  if (
    !(INTERNSHIP_PLAN_CODES as readonly string[]).includes(
      code,
    ) ||
    !hasOwn(CANONICAL_PLANS, code)
  ) {
    throw new ApiError(
      "Choose a valid internship plan.",
      "INVALID_INTERNSHIP_PLAN",
    );
  }

  return code as PlanCode;
}

function getCatalogPlan(
  code: PlanCode,
): CatalogPlan {
  if (
    !hasOwn(CANONICAL_PLANS, code) ||
    !hasOwn(INTERNSHIP_PLAN_CONFIG, code)
  ) {
    throw new ApiError(
      "The internship plan configuration is unavailable.",
      "PLAN_CONFIGURATION_UNAVAILABLE",
      503,
    );
  }

  const expected =
    CANONICAL_PLANS[
      code as keyof typeof CANONICAL_PLANS
    ];

  const configured =
    INTERNSHIP_PLAN_CONFIG[code];

  if (
    configured.planCode !== code ||
    configured.durationMonths !==
      expected.durationMonths ||
    configured.price !== expected.price ||
    configured.priceInPaise !==
      expected.priceInPaise ||
    !(INTERNSHIP_DURATIONS as readonly string[]).includes(
      configured.duration,
    ) ||
    integerOrNull(configured.sortOrder) === null
  ) {
    throw new ApiError(
      "The internship plan configuration does not match the approved pricing policy.",
      "PLAN_CONFIGURATION_MISMATCH",
      503,
    );
  }

  return {
    planCode: code,
    duration: configured.duration,
    durationMonths: expected.durationMonths,
    durationDays: expected.durationDays,
    price: expected.price,
    priceInPaise: expected.priceInPaise,
    sortOrder: configured.sortOrder,
    currency: "INR",
  };
}

function getPlanCatalog(): CatalogPlan[] {
  return CANONICAL_PLAN_CODES.map(
    (code) =>
      getCatalogPlan(
        parsePlanCode(code),
      ),
  );
}

function parsePlan(
  planValue: unknown,
  durationValue: unknown,
): CatalogPlan {
  const catalog = getPlanCatalog();

  const hasPlan =
    planValue !== undefined &&
    planValue !== null &&
    planValue !== "";

  const hasDuration =
    durationValue !== undefined &&
    durationValue !== null &&
    durationValue !== "";

  if (hasPlan) {
    const plan = getCatalogPlan(
      parsePlanCode(planValue),
    );

    if (
      hasDuration &&
      durationValue !== plan.duration
    ) {
      throw new ApiError(
        "The selected duration does not match the selected plan.",
        "PLAN_DURATION_MISMATCH",
        422,
      );
    }

    return plan;
  }

  const plan = catalog.find(
    (item) => item.duration === durationValue,
  );

  if (!plan) {
    throw new ApiError(
      "Select a valid 1, 3 or 6 month internship plan.",
      "INVALID_INTERNSHIP_PLAN",
    );
  }

  return plan;
}

function resolveStoredPlan(
  source: Data,
): CatalogPlan | null {
  try {
    return parsePlan(
      source.planCode,
      source.duration,
    );
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status < 500
    ) {
      return null;
    }

    throw error;
  }
}

function validatePlanAssertions(
  body: Data,
  plan: CatalogPlan,
): void {
  const expected: Data = {
    durationMonths: plan.durationMonths,
    durationDays: plan.durationDays,
    price: plan.price,
    priceInPaise: plan.priceInPaise,
    currency: plan.currency,
    sortOrder: plan.sortOrder,
  };

  for (const [field, value] of Object.entries(expected)) {
    if (
      body[field] !== undefined &&
      body[field] !== value
    ) {
      throw new ApiError(
        `${field} must match the approved internship plan.`,
        "PLAN_CONFIGURATION_IMMUTABLE",
        422,
      );
    }
  }
}

function isStoredPlanConsistent(
  source: Data,
  plan: CatalogPlan,
): boolean {
  return (
    source.planCode === plan.planCode &&
    source.duration === plan.duration &&
    source.durationMonths === plan.durationMonths &&
    source.price === plan.price &&
    source.priceInPaise === plan.priceInPaise &&
    source.currency === plan.currency &&
    (
      source.durationDays === undefined ||
      source.durationDays === null ||
      source.durationDays === plan.durationDays
    )
  );
}

function safeArray(
  value: unknown,
): string[] {
  return Array.isArray(value)
    ? value
        .filter(
          (item): item is string =>
            typeof item === "string",
        )
        .map((item) =>
          text(item, "", 200),
        )
        .filter(Boolean)
        .slice(0, 100)
    : [];
}

function serialize(
  document: unknown,
  now: Date,
): Data | null {
  if (!isRecord(document)) {
    return null;
  }

  const raw = document;

  const id =
    objectIdString(raw._id) ||
    text(raw.id);

  const plan = resolveStoredPlan(raw);

  const storedPlanValid =
    plan !== null &&
    isStoredPlanConsistent(raw, plan);

  const title = firstText(
    raw.title,
    raw.name,
  );

  const domain = text(
    raw.domain,
    "",
    MAX_DOMAIN_LENGTH,
  );

  const status = normalizeStatus(
    raw.status,
  );

  const start = dateOrNull(
    raw.startDate,
  );

  const end = dateOrNull(
    raw.endDate,
  );

  const capacity = integerOrNull(
    raw.maxStudents,
  );

  const enrolled = integerOrNull(
    raw.enrolledStudents,
  );

  const availableSeats =
    capacity === null ||
    capacity === 0 ||
    enrolled === null
      ? null
      : Math.max(
          0,
          capacity - enrolled,
        );

  const windowValid =
    !start ||
    !end ||
    end.getTime() > start.getTime();

  const windowStarted =
    !start ||
    start.getTime() <= now.getTime();

  const windowEnded =
    end !== null &&
    end.getTime() <= now.getTime();

  const capacityReached =
    capacity !== null &&
    capacity > 0 &&
    enrolled !== null &&
    enrolled >= capacity;

  const workflowValid =
    raw.applicationRequired === true &&
    raw.assessmentRequired === true;

  const applicationOpen =
    status === "active" &&
    raw.isPublic === true &&
    raw.isSelectable === true &&
    storedPlanValid &&
    workflowValid &&
    windowValid &&
    windowStarted &&
    !windowEnded &&
    !capacityReached;

  const reviewIndicators: string[] = [];

  if (!storedPlanValid) {
    reviewIndicators.push(
      "PLAN_CONFIGURATION_MISMATCH",
    );
  }

  if (!workflowValid) {
    reviewIndicators.push(
      "APPLICATION_OR_ASSESSMENT_POLICY_INVALID",
    );
  }

  if (!windowValid) {
    reviewIndicators.push(
      "INVALID_APPLICATION_WINDOW",
    );
  }

  if (
    status === "active" &&
    windowEnded
  ) {
    reviewIndicators.push(
      "APPLICATION_WINDOW_EXPIRED",
    );
  }

  if (
    status !== "active" &&
    (
      raw.isPublic === true ||
      raw.isSelectable === true
    )
  ) {
    reviewIndicators.push(
      "PUBLICATION_STATUS_MISMATCH",
    );
  }

  if (
    raw.isSelectable === true &&
    raw.isPublic !== true
  ) {
    reviewIndicators.push(
      "INVALID_SELECTION_CONFIGURATION",
    );
  }

  if (
    capacity !== null &&
    capacity > 0 &&
    enrolled !== null &&
    enrolled > capacity
  ) {
    reviewIndicators.push(
      "CAPACITY_EXCEEDED",
    );
  }

  return {
    _id: id,
    id,
    internshipId: text(raw.internshipId),
    title,
    name: text(raw.name, title),
    description: text(raw.description),
    domain,
    assessmentDomain: text(
      raw.assessmentDomain,
      domain,
    ),
    assessmentRequired:
      raw.assessmentRequired !== false,
    applicationRequired:
      raw.applicationRequired !== false,
    planCode:
      plan?.planCode ??
      text(raw.planCode),
    duration:
      plan?.duration ??
      text(raw.duration),
    durationMonths:
      plan?.durationMonths ??
      integerOrNull(raw.durationMonths),
    durationDays:
      plan?.durationDays ??
      integerOrNull(raw.durationDays),
    sortOrder:
      plan?.sortOrder ??
      integerOrNull(raw.sortOrder),
    price:
      plan?.price ??
      numberOrNull(raw.price),
    priceInPaise:
      plan?.priceInPaise ??
      integerOrNull(raw.priceInPaise),
    currency: "INR",
    recordedPrice:
      numberOrNull(raw.price),
    recordedPriceInPaise:
      integerOrNull(raw.priceInPaise),
    recordedCurrency:
      text(raw.currency),
    planConfigurationValid:
      storedPlanValid,
    planConfigurationSource:
      "approved_plan_catalog",
    stipend: text(raw.stipend),
    mode: text(raw.mode, "Remote"),
    location: text(raw.location),
    skills: safeArray(raw.skills),
    technologies: safeArray(
      raw.technologies,
    ),
    requirements: safeArray(
      raw.requirements,
    ),
    responsibilities: safeArray(
      raw.responsibilities,
    ),
    eligibility: text(raw.eligibility),
    maxStudents: capacity,
    enrolledStudents: enrolled,
    applications: integerOrNull(
      raw.applications,
    ),
    applicants: integerOrNull(
      raw.applicants,
    ),
    availableSeats,
    capacityReached,
    unlimitedCapacity: capacity === 0,
    status,
    isPublic: raw.isPublic === true,
    isSelectable:
      raw.isSelectable === true,
    featured: raw.featured === true,
    certificateEligible:
      raw.certificateEligible !== false,
    certificatePolicyEnabled:
      raw.certificateEligible !== false,
    authoritativeCertificateApprovalRequired:
      true,
    tags: safeArray(raw.tags),
    startDate: start?.toISOString() ?? null,
    endDate: end?.toISOString() ?? null,
    applicationWindowStarted:
      windowStarted,
    applicationWindowEnded:
      windowEnded,
    applicationOpen,
    applicationAvailability:
      applicationOpen
        ? "open"
        : capacityReached
          ? "full"
          : windowEnded
            ? "expired"
            : !windowStarted
              ? "upcoming"
              : "unavailable",
    notes: text(raw.notes),
    createdBy:
      objectIdString(raw.createdBy) ||
      text(raw.createdBy),
    updatedBy:
      objectIdString(raw.updatedBy) ||
      text(raw.updatedBy),
    createdAt: isoDate(raw.createdAt),
    updatedAt: isoDate(raw.updatedAt),
    reviewRequired:
      reviewIndicators.length > 0,
    reviewIndicators,
  };
}

function secureResponse(
  response: NextResponse,
  requestId: string,
): NextResponse {
  for (const [name, value] of Object.entries(
    SECURITY_HEADERS,
  )) {
    response.headers.set(name, value);
  }

  response.headers.set(
    "X-Request-ID",
    requestId,
  );

  return response;
}

function success(
  requestId: string,
  message: string,
  data: Data,
  status = 200,
  code = "SUCCESS",
): NextResponse {
  return secureResponse(
    NextResponse.json(
      {
        success: true,
        message,
        code,
        requestId,
        data,
      },
      { status },
    ),
    requestId,
  );
}

function failure(
  requestId: string,
  message: string,
  code: string,
  status = 400,
): NextResponse {
  return secureResponse(
    NextResponse.json(
      {
        success: false,
        message,
        code,
        requestId,
      },
      { status },
    ),
    requestId,
  );
}

function handleError(
  error: unknown,
  requestId: string,
  operation: string,
): NextResponse {
  if (error instanceof ApiError) {
    return failure(
      requestId,
      error.message,
      error.code,
      error.status,
    );
  }

  if (
    error instanceof mongoose.Error.ValidationError
  ) {
    return secureResponse(
      NextResponse.json(
        {
          success: false,
          code: "VALIDATION_ERROR",
          message:
            "Internship validation failed.",
          requestId,
          errors: Object.values(
            error.errors,
          ).map((item) => ({
            field: item.path,
            message:
              "The supplied value is invalid.",
          })),
        },
        { status: 422 },
      ),
      requestId,
    );
  }

  if (
    error instanceof mongoose.Error.CastError
  ) {
    return failure(
      requestId,
      "Invalid internship identifier or field.",
      "INVALID_FIELD",
      400,
    );
  }

  const details = record(error);

  if (details.code === 11000) {
    return failure(
      requestId,
      "An internship with this domain and plan already exists.",
      "DUPLICATE_DOMAIN_PLAN",
      409,
    );
  }

  if (
    details.code === 112 ||
    details.code === 244 ||
    details.name === "VersionError"
  ) {
    return failure(
      requestId,
      "The internship changed during this operation. Refresh and retry.",
      "CONCURRENT_UPDATE_CONFLICT",
      409,
    );
  }

  if (
    details.code === 20 ||
    details.code === 263
  ) {
    return failure(
      requestId,
      "Atomic internship creation requires a transaction-enabled database.",
      "DATABASE_TRANSACTION_REQUIRED",
      503,
    );
  }

  if (
    details.code === 50 ||
    details.code === 262 ||
    details.name === "MongoNetworkError" ||
    details.name === "MongoServerSelectionError" ||
    details.name === "MongooseServerSelectionError"
  ) {
    return failure(
      requestId,
      "The internship service is temporarily unavailable.",
      "DATABASE_UNAVAILABLE",
      503,
    );
  }

  console.error(
    "[StudentAdminInternships]",
    {
      requestId,
      operation,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
      errorCode:
        typeof details.code === "string" ||
        typeof details.code === "number"
          ? details.code
          : undefined,
    },
  );

  return failure(
    requestId,
    "Unable to complete the internship operation.",
    "INTERNAL_SERVER_ERROR",
    500,
  );
}

function getExpectedOrigin(
  request: NextRequest,
): string {
  if (
    process.env.NODE_ENV !== "production" &&
    [
      "localhost",
      "127.0.0.1",
      "[::1]",
    ].includes(request.nextUrl.hostname)
  ) {
    return request.nextUrl.origin;
  }

  const configured = firstText(
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.INVITATION_PUBLIC_ORIGIN,
  );

  if (!configured) {
    throw new ApiError(
      "Application origin configuration is required.",
      "APP_ORIGIN_REQUIRED",
      503,
    );
  }

  try {
    const url = new URL(configured);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error("Invalid origin");
    }

    return url.origin;
  } catch {
    throw new ApiError(
      "Application origin is not configured correctly.",
      "INVALID_APP_ORIGIN",
      503,
    );
  }
}

function validateOrigin(
  request: NextRequest,
): void {
  const origin =
    request.headers.get("origin");

  const fetchSite =
    request.headers.get("sec-fetch-site");

  if (
    !origin ||
    origin === "null" ||
    fetchSite === "cross-site" ||
    origin !== getExpectedOrigin(request)
  ) {
    throw new ApiError(
      "A valid same-origin request is required.",
      "INVALID_ORIGIN",
      403,
    );
  }
}

async function readBody(
  request: NextRequest,
): Promise<Data> {
  const contentType = (
    request.headers.get("content-type") ??
    ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (contentType !== "application/json") {
    throw new ApiError(
      "Content-Type must be application/json.",
      "INVALID_CONTENT_TYPE",
      415,
    );
  }

  const contentLength =
    request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new ApiError(
        "Invalid request content length.",
        "INVALID_CONTENT_LENGTH",
      );
    }

    const length = Number(contentLength);

    if (
      !Number.isSafeInteger(length) ||
      length > MAX_BODY_BYTES
    ) {
      throw new ApiError(
        "Request payload is too large.",
        "BODY_TOO_LARGE",
        413,
      );
    }
  }

  if (!request.body) {
    throw new ApiError(
      "Request body is required.",
      "BODY_REQUIRED",
    );
  }

  const reader =
    request.body.getReader();

  const decoder = new TextDecoder(
    "utf-8",
    { fatal: true },
  );

  let totalBytes = 0;

  let raw = "";

  try {
    while (true) {
      const chunk = await reader.read();

      if (chunk.done) {
        break;
      }

      totalBytes += chunk.value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        throw new ApiError(
          "Request payload is too large.",
          "BODY_TOO_LARGE",
          413,
        );
      }

      raw += decoder.decode(
        chunk.value,
        { stream: true },
      );
    }

    raw += decoder.decode();
  } catch (error) {
    await reader
      .cancel()
      .catch(() => undefined);

    if (error instanceof ApiError) {
      throw error;
    }

    throw new ApiError(
      "Unable to read the request body.",
      "INVALID_REQUEST_BODY",
    );
  } finally {
    reader.releaseLock();
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError(
      "Invalid JSON request body.",
      "INVALID_JSON",
    );
  }

  if (!isRecord(parsed)) {
    throw new ApiError(
      "Request body must be an object.",
      "INVALID_BODY",
    );
  }

  return parsed;
}

async function authenticate(
  request: NextRequest,
): Promise<Administrator> {
  const cookies = request.cookies.getAll(
    STUDENT_ADMIN_AUTH_COOKIE_NAME,
  );

  if (
    cookies.length !== 1 ||
    !cookies[0].value ||
    cookies[0].value.length >
      MAX_TOKEN_LENGTH ||
    /[\u0000-\u0020\u007f]/.test(
      cookies[0].value,
    )
  ) {
    throw new ApiError(
      "Student Operations Admin authentication is required.",
      "AUTHENTICATION_REQUIRED",
      401,
    );
  }

  let payload: Data;

  try {
    const verified =
      await verifyAccessToken(
        cookies[0].value,
      );

    if (!isRecord(verified)) {
      throw new Error("Invalid session");
    }

    payload = verified;
  } catch {
    throw new ApiError(
      "Your administrator session is invalid or expired.",
      "INVALID_SESSION",
      401,
    );
  }

  if (
    payload.role !== "admin" ||
    payload.adminRole !==
      "Student Operations Admin" ||
    payload.sessionType !==
      "student-admin"
  ) {
    throw new ApiError(
      "This session cannot access Student Operations.",
      "INVALID_ADMINISTRATOR_ROLE",
      403,
    );
  }

  const identity = firstText(
    payload.userId,
    payload.id,
    payload.sub,
  );

  const sessionVersion =
    integerOrNull(
      payload.sessionVersion,
    );

  const permissionsVersion =
    integerOrNull(
      payload.permissionsVersion,
    );

  const issuedAt =
    integerOrNull(payload.iat);

  if (
    !identity ||
    identity.length > 150 ||
    sessionVersion === null ||
    permissionsVersion === null ||
    permissionsVersion < 1 ||
    issuedAt === null ||
    issuedAt < 1 ||
    issuedAt * 1000 >
      Date.now() + 30000
  ) {
    throw new ApiError(
      "Administrator session validation failed.",
      "INVALID_ADMIN_SESSION",
      401,
    );
  }

  await connectDB();

  const StudentAdmin =
    await getStudentAdminModel();

  const administrator =
    await StudentAdmin.findOne(
      /^[a-fA-F0-9]{24}$/.test(identity)
        ? { _id: identity }
        : {
            adminId:
              identity.toUpperCase(),
          },
    )
      .select("_id adminId")
      .maxTimeMS(QUERY_TIMEOUT)
      .lean()
      .exec();

  if (!administrator) {
    throw new ApiError(
      "The administrator account could not be verified.",
      "ADMINISTRATOR_NOT_FOUND",
      401,
    );
  }

  const source = record(
    administrator,
  );

  const id = objectIdString(
    source._id,
  );

  const adminId = text(
    source.adminId,
    "",
    150,
  ).toUpperCase();

  if (!id || !adminId) {
    throw new ApiError(
      "Invalid administrator identity.",
      "INVALID_ADMINISTRATOR_ID",
      401,
    );
  }

  const session: StudentAdminSessionContext = {
    sessionVersion,
    permissionsVersion,
    issuedAt: new Date(
      issuedAt * 1000,
    ),
  };

  return {
    id,
    adminId,
    objectId:
      new mongoose.Types.ObjectId(id),
    session,
  };
}

async function requirePermission(
  administrator: Administrator,
  permission: Permission,
): Promise<void> {
  try {
    const result: unknown =
      await requireStudentAdminSessionPermission(
        administrator.adminId,
        permission,
        administrator.session,
      );

    if (
      result === false ||
      (
        isRecord(result) &&
        (
          result.success === false ||
          result.allowed === false ||
          result.authorized === false
        )
      )
    ) {
      throw new ApiError(
        "Main Admin authorization is required.",
        "MAIN_ADMIN_PERMISSION_REQUIRED",
        403,
      );
    }
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    const details = record(error);

    const status =
      details.statusCode ??
      details.status;

    if (status === 401) {
      throw new ApiError(
        "Your administrator session must be renewed.",
        "INVALID_SESSION",
        401,
      );
    }

    if (
      status === 500 ||
      status === 503 ||
      details.code === 50 ||
      details.name === "MongoNetworkError" ||
      details.name === "MongoServerSelectionError"
    ) {
      throw new ApiError(
        "Administrator authorization is temporarily unavailable.",
        "AUTHORIZATION_UNAVAILABLE",
        503,
      );
    }

    throw new ApiError(
      `Main Admin approval and ${permission} permission are required.`,
      "MAIN_ADMIN_PERMISSION_REQUIRED",
      403,
    );
  }
}

async function requireWriteAccess(
  administrator: Administrator,
): Promise<void> {
  for (const permission of WRITE_PERMISSIONS) {
    await requirePermission(
      administrator,
      permission,
    );
  }
}

async function getCapabilities(
  administrator: Administrator,
): Promise<Data> {
  let canManageCatalog = true;

  try {
    await requireWriteAccess(
      administrator,
    );
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 403
    ) {
      canManageCatalog = false;
    } else {
      throw error;
    }
  }

  return {
    canViewInternships: true,
    canCreateInternships:
      canManageCatalog,
    canUpdateInternships:
      canManageCatalog,
    canActivateInternships:
      canManageCatalog,
    canCloseInternships:
      canManageCatalog,
    canDeleteHistory: false,
    canChangePlanPricing: false,
    canChangeExistingPlanIdentity: false,
    canBypassMainAdminApproval: false,
    canBypassAssessment: false,
    canBypassPaymentVerification: false,
    automaticCertificateIssuance: false,
    enrollmentProgressEndpoint:
      "/api/student-admin/students?view=internships",
    serverPagination: true,
    serverDomainFiltering: true,
    serverPlanFiltering: true,
    catalogManagement:
      "delegated_main_admin_permissions",
    historicalRecordsPreserved: true,
  };
}

function queryValue(
  request: NextRequest,
  key: string,
): string {
  const values =
    request.nextUrl.searchParams.getAll(key);

  if (values.length > 1) {
    throw new ApiError(
      `Duplicate ${key} query parameter.`,
      "DUPLICATE_QUERY_PARAMETER",
    );
  }

  return (
    values[0] ?? ""
  ).trim();
}

function parseInteger(
  value: string,
  fallback: number,
  maximum: number,
): number {
  if (!value) {
    return fallback;
  }

  if (!/^\d+$/.test(value)) {
    throw new ApiError(
      "Pagination values must be positive integers.",
      "INVALID_PAGINATION",
    );
  }

  const parsed = Number(value);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > maximum
  ) {
    throw new ApiError(
      "Pagination value is outside the allowed range.",
      "INVALID_PAGINATION",
    );
  }

  return parsed;
}

function parseBooleanFilter(
  value: string,
  field: string,
): boolean | null {
  const normalized =
    value.toLowerCase();

  if (
    !normalized ||
    normalized === "all"
  ) {
    return null;
  }

  if (
    normalized === "true" ||
    normalized === "1"
  ) {
    return true;
  }

  if (
    normalized === "false" ||
    normalized === "0"
  ) {
    return false;
  }

  throw new ApiError(
    `Invalid ${field} filter.`,
    "INVALID_BOOLEAN_FILTER",
  );
}

function getRequestIdentifier(
  ...values: unknown[]
): string {
  const supplied = values.filter(
    (value) =>
      value !== undefined &&
      value !== null &&
      value !== "",
  );

  if (!supplied.length) {
    throw new ApiError(
      "An internship identifier is required.",
      "INTERNSHIP_ID_REQUIRED",
    );
  }

  const identifiers = supplied.map(
    (value) =>
      requireText(
        value,
        "Internship ID",
        150,
      ),
  );

  if (
    new Set(identifiers).size > 1
  ) {
    throw new ApiError(
      "Conflicting internship identifiers were supplied.",
      "IDENTIFIER_CONFLICT",
    );
  }

  const id = identifiers[0];

  if (
    !/^[A-Za-z0-9_-]{1,150}$/.test(id)
  ) {
    throw new ApiError(
      "Invalid internship identifier.",
      "INVALID_INTERNSHIP_ID",
    );
  }

  return id;
}

function identifierFilter(
  id: string,
): Data {
  const clauses: Data[] = [
    { internshipId: id },
  ];

  if (
    /^[a-fA-F0-9]{24}$/.test(id)
  ) {
    clauses.push({
      _id:
        new mongoose.Types.ObjectId(id),
    });
  }

  return { $or: clauses };
}

async function findInternship(
  id: string,
): Promise<Data> {
  const documents =
    await Internship.find(
      identifierFilter(id),
    )
      .select(PROJECTION)
      .limit(2)
      .maxTimeMS(QUERY_TIMEOUT)
      .lean()
      .exec();

  if (!documents.length) {
    throw new ApiError(
      "Internship not found.",
      "INTERNSHIP_NOT_FOUND",
      404,
    );
  }

  if (documents.length > 1) {
    throw new ApiError(
      "The identifier matches multiple internship records.",
      "AMBIGUOUS_INTERNSHIP_ID",
      409,
    );
  }

  return record(documents[0]);
}

function domainPattern(
  domain: string,
): RegExp {
  return new RegExp(
    `^${domain
      .split(/\s+/)
      .map(escapeRegex)
      .join("\\s+")}$`,
    "i",
  );
}

async function findConflict(
  domain: string,
  planCode: PlanCode,
  session?: mongoose.ClientSession,
): Promise<boolean> {
  const query = Internship.findOne({
    domain: domainPattern(domain),
    planCode,
  })
    .select("_id")
    .maxTimeMS(QUERY_TIMEOUT)
    .lean();

  if (session) {
    query.session(session);
  }

  return Boolean(
    await query.exec(),
  );
}

function getPlanFields(
  plan: CatalogPlan,
): Data {
  return {
    planCode: plan.planCode,
    duration: plan.duration,
    durationMonths: plan.durationMonths,
    sortOrder: plan.sortOrder,
    price: plan.price,
    priceInPaise: plan.priceInPaise,
    currency: plan.currency,
  };
}

function buildCreateData(
  body: Data,
  administrator: Administrator,
  plan: CatalogPlan,
  now: Date,
): Data {
  const title = parseTitle(body);

  const domain = parseDomain(
    body.domain,
  );

  const status = parseStatus(
    body.status,
    "draft",
  );

  const requestedPublic =
    parseBoolean(
      body.isPublic,
      "isPublic",
      status === "active",
    );

  const requestedSelectable =
    parseBoolean(
      body.isSelectable,
      "isSelectable",
      requestedPublic &&
        status === "active",
    );

  if (
    status !== "active" &&
    (
      requestedPublic ||
      requestedSelectable
    )
  ) {
    throw new ApiError(
      "Only active internships can be public or selectable.",
      "INVALID_PUBLICATION_STATUS",
      422,
    );
  }

  if (
    requestedSelectable &&
    !requestedPublic
  ) {
    throw new ApiError(
      "A private internship cannot be selectable.",
      "INVALID_SELECTION_STATUS",
      422,
    );
  }

  const startDate = parseDate(
    body.startDate,
    "Start date",
  );

  const endDate = parseDate(
    body.endDate,
    "End date",
  );

  validateDateRange(
    startDate,
    endDate,
  );

  validatePublicationWindow(
    status,
    endDate,
    now,
  );

  return {
    title,
    name: title,
    domain,
    description: optionalText(
      body.description,
      "Description",
      5000,
    ),
    assessmentDomain:
      body.assessmentDomain === undefined
        ? domain
        : requireText(
            body.assessmentDomain,
            "Assessment domain",
            150,
          ),
    assessmentRequired:
      parseRequiredTrue(
        body.assessmentRequired,
        "Assessment requirement",
      ),
    applicationRequired:
      parseRequiredTrue(
        body.applicationRequired,
        "Application requirement",
      ),
    ...getPlanFields(plan),
    stipend: optionalText(
      body.stipend,
      "Stipend",
      200,
    ),
    mode: parseMode(body.mode),
    location: optionalText(
      body.location,
      "Location",
      200,
    ),
    skills: parseArray(
      body.skills,
      "Skills",
    ),
    technologies: parseArray(
      body.technologies,
      "Technologies",
    ),
    requirements: parseArray(
      body.requirements,
      "Requirements",
    ),
    responsibilities: parseArray(
      body.responsibilities,
      "Responsibilities",
    ),
    eligibility: optionalText(
      body.eligibility,
      "Eligibility",
      3000,
    ),
    maxStudents: parseCapacity(
      body.maxStudents,
      0,
    ),
    enrolledStudents: 0,
    applications: 0,
    applicants: 0,
    status,
    isPublic:
      status === "active" &&
      requestedPublic,
    isSelectable:
      status === "active" &&
      requestedPublic &&
      requestedSelectable,
    featured: parseBoolean(
      body.featured,
      "Featured",
      false,
    ),
    certificateEligible:
      parseBoolean(
        body.certificateEligible,
        "Certificate eligibility",
        true,
      ),
    tags: parseArray(
      body.tags,
      "Tags",
    ),
    startDate,
    endDate,
    createdBy:
      administrator.objectId,
    notes: optionalText(
      body.notes,
      "Notes",
      3000,
    ),
  };
}

function resolveAction(
  value: unknown,
): Status {
  switch (
    normalizeStatus(value)
  ) {
    case "activate":
      return "active";

    case "deactivate":
      return "inactive";

    case "draft":
      return "draft";

    case "close":
    case "archive":
      return "closed";

    default:
      throw new ApiError(
        "Invalid internship action.",
        "INVALID_ACTION",
      );
  }
}

function buildVersionFilter(
  existing: Data,
): Data {
  const id = objectIdString(
    existing._id,
  );

  if (!id) {
    throw new ApiError(
      "The internship record has an invalid identifier.",
      "INVALID_INTERNSHIP_RECORD",
      409,
    );
  }

  const updatedAt =
    dateOrNull(existing.updatedAt);

  return {
    _id:
      new mongoose.Types.ObjectId(id),
    updatedAt:
      updatedAt ??
      { $in: [null] },
    status: existing.status,
    domain: existing.domain,
    planCode: existing.planCode,
    enrolledStudents:
      existing.enrolledStudents ??
      null,
    applications:
      existing.applications ??
      null,
    applicants:
      existing.applicants ??
      null,
  };
}

function buildUpdateData(
  body: Data,
  existing: Data,
  administrator: Administrator,
  now: Date,
): Data {
  const update: Data = {};

  const plan =
    resolveStoredPlan(existing);

  if (!plan) {
    throw new ApiError(
      "The existing internship plan requires Main Admin reconciliation.",
      "PLAN_RECONCILIATION_REQUIRED",
      409,
    );
  }

  if (
    body.domain !== undefined &&
    parseDomain(body.domain) !==
      normalizeDomain(
        text(existing.domain),
      )
  ) {
    throw new ApiError(
      "The domain of an existing internship cannot be changed. Close it and create a new domain record instead.",
      "INTERNSHIP_DOMAIN_IMMUTABLE",
      409,
    );
  }

  if (
    body.planCode !== undefined ||
    body.duration !== undefined
  ) {
    const requestedPlan = parsePlan(
      body.planCode ??
        existing.planCode,
      body.duration ??
        existing.duration,
    );

    if (
      requestedPlan.planCode !==
      plan.planCode
    ) {
      throw new ApiError(
        "The plan of an existing internship cannot be changed.",
        "INTERNSHIP_PLAN_IMMUTABLE",
        409,
      );
    }
  }

  validatePlanAssertions(
    body,
    plan,
  );

  if (body.updatedAt !== undefined) {
    const requestedVersion =
      dateOrNull(body.updatedAt);

    const currentVersion =
      dateOrNull(existing.updatedAt);

    if (
      !requestedVersion ||
      !currentVersion ||
      requestedVersion.getTime() !==
        currentVersion.getTime()
    ) {
      throw new ApiError(
        "This internship has changed. Refresh before updating.",
        "STALE_INTERNSHIP_RECORD",
        409,
      );
    }
  }

  if (
    body.title !== undefined ||
    body.name !== undefined
  ) {
    const title = parseTitle(body);

    update.title = title;

    update.name = title;
  }

  for (const [field, maximum] of Object.entries(
    TEXT_LIMITS,
  )) {
    if (body[field] !== undefined) {
      update[field] =
        field === "assessmentDomain"
          ? requireText(
              body[field],
              field,
              maximum,
            )
          : optionalText(
              body[field],
              field,
              maximum,
            );
    }
  }

  for (const field of ARRAY_FIELDS) {
    if (body[field] !== undefined) {
      update[field] = parseArray(
        body[field],
        field,
      );
    }
  }

  for (const field of BOOLEAN_FIELDS) {
    if (body[field] === undefined) {
      continue;
    }

    update[field] =
      field === "applicationRequired" ||
      field === "assessmentRequired"
        ? parseRequiredTrue(
            body[field],
            field,
          )
        : parseBoolean(
            body[field],
            field,
          );
  }

  if (body.mode !== undefined) {
    update.mode = parseMode(body.mode);
  }

  if (
    body.maxStudents !== undefined
  ) {
    const capacity = parseCapacity(
      body.maxStudents,
    );

    const enrolled = integerOrNull(
      existing.enrolledStudents,
    );

    if (
      capacity > 0 &&
      enrolled === null
    ) {
      throw new ApiError(
        "Student enrollment capacity must be reconciled before setting a limit.",
        "ENROLLMENT_COUNT_UNAVAILABLE",
        409,
      );
    }

    if (
      capacity > 0 &&
      enrolled !== null &&
      capacity < enrolled
    ) {
      throw new ApiError(
        "Maximum capacity cannot be lower than the existing enrollment count.",
        "CAPACITY_BELOW_ENROLLMENT",
        409,
      );
    }

    update.maxStudents = capacity;
  }

  if (body.startDate !== undefined) {
    update.startDate = parseDate(
      body.startDate,
      "Start date",
    );
  }

  if (body.endDate !== undefined) {
    update.endDate = parseDate(
      body.endDate,
      "End date",
    );
  }

  const previousStatus = parseStatus(
    existing.status,
  );

  let nextStatus =
    body.status !== undefined
      ? parseStatus(body.status)
      : previousStatus;

  if (body.action !== undefined) {
    const actionStatus = resolveAction(
      body.action,
    );

    if (
      body.status !== undefined &&
      nextStatus !== actionStatus
    ) {
      throw new ApiError(
        "The requested action conflicts with the selected status.",
        "STATUS_ACTION_CONFLICT",
      );
    }

    nextStatus = actionStatus;

    if (actionStatus === "active") {
      if (
        body.isPublic === false ||
        body.isSelectable === false
      ) {
        throw new ApiError(
          "Activation conflicts with the requested publication settings.",
          "PUBLICATION_ACTION_CONFLICT",
        );
      }

      update.isPublic = true;

      update.isSelectable = true;
    }
  }

  if (
    previousStatus === "closed" &&
    nextStatus !== "closed"
  ) {
    throw new ApiError(
      "Closed internship records cannot be reopened through Student Operations.",
      "CLOSED_INTERNSHIP_IMMUTABLE",
      409,
    );
  }

  if (
    nextStatus === "draft" &&
    previousStatus !== "draft" &&
    (
      count(existing.enrolledStudents) > 0 ||
      count(existing.applications) > 0 ||
      count(existing.applicants) > 0
    )
  ) {
    throw new ApiError(
      "An internship with existing activity cannot be returned to draft.",
      "INVALID_STATUS_TRANSITION",
      409,
    );
  }

  if (
    Object.keys(update).length === 0 &&
    body.status === undefined &&
    body.action === undefined
  ) {
    throw new ApiError(
      "No valid update fields were supplied.",
      "NO_UPDATE_FIELDS",
    );
  }

  let nextPublic =
    update.isPublic !== undefined
      ? update.isPublic === true
      : existing.isPublic === true;

  let nextSelectable =
    update.isSelectable !== undefined
      ? update.isSelectable === true
      : existing.isSelectable === true;

  if (nextStatus !== "active") {
    if (
      body.isPublic === true ||
      body.isSelectable === true
    ) {
      throw new ApiError(
        "Only active internships can be public or selectable.",
        "INVALID_PUBLICATION_STATUS",
        422,
      );
    }

    nextPublic = false;

    nextSelectable = false;
  }

  if (!nextPublic) {
    if (body.isSelectable === true) {
      throw new ApiError(
        "A private internship cannot be selectable.",
        "INVALID_SELECTION_STATUS",
        422,
      );
    }

    nextSelectable = false;
  }

  const start =
    update.startDate !== undefined
      ? dateOrNull(update.startDate)
      : dateOrNull(existing.startDate);

  const end =
    update.endDate !== undefined
      ? dateOrNull(update.endDate)
      : dateOrNull(existing.endDate);

  validateDateRange(start, end);

  validatePublicationWindow(
    nextStatus,
    end,
    now,
  );

  update.status = nextStatus;

  update.isPublic = nextPublic;

  update.isSelectable =
    nextSelectable;

  update.applicationRequired = true;

  update.assessmentRequired = true;

  Object.assign(
    update,
    getPlanFields(plan),
  );

  update.updatedBy =
    administrator.objectId;

  return update;
}

function buildListFilter(
  request: NextRequest,
): Data {
  const clauses: Data[] = [];

  const status = queryValue(
    request,
    "status",
  );

  if (
    status &&
    status.toLowerCase() !== "all"
  ) {
    clauses.push({
      status: parseStatus(status),
    });
  }

  const domain = queryValue(
    request,
    "domain",
  );

  if (
    domain &&
    domain.toLowerCase() !== "all"
  ) {
    clauses.push({
      domain: domainPattern(
        parseDomain(domain),
      ),
    });
  }

  const requestedPlan = queryValue(
    request,
    "planCode",
  );

  if (
    requestedPlan &&
    requestedPlan.toLowerCase() !== "all"
  ) {
    clauses.push({
      planCode:
        parsePlanCode(requestedPlan),
    });
  }

  const duration = queryValue(
    request,
    "duration",
  );

  if (
    duration &&
    duration.toLowerCase() !== "all"
  ) {
    const plan = parsePlan(
      undefined,
      duration,
    );

    if (
      requestedPlan &&
      requestedPlan.toLowerCase() !== "all" &&
      parsePlanCode(requestedPlan) !==
        plan.planCode
    ) {
      throw new ApiError(
        "The plan and duration filters conflict.",
        "PLAN_FILTER_CONFLICT",
      );
    }

    clauses.push({
      planCode: plan.planCode,
    });
  }

  for (const field of [
    "isPublic",
    "isSelectable",
    "featured",
  ] as const) {
    const value = parseBooleanFilter(
      queryValue(request, field),
      field,
    );

    if (value !== null) {
      clauses.push({
        [field]: value,
      });
    }
  }

  const primarySearch =
    queryValue(request, "search");

  const aliasSearch =
    queryValue(request, "q");

  if (
    primarySearch &&
    aliasSearch &&
    primarySearch !== aliasSearch
  ) {
    throw new ApiError(
      "Conflicting search parameters.",
      "SEARCH_PARAMETER_CONFLICT",
    );
  }

  const search =
    primarySearch ||
    aliasSearch;

  if (
    search.length > MAX_SEARCH_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(search)
  ) {
    throw new ApiError(
      "The search query is invalid or too long.",
      "INVALID_SEARCH",
    );
  }

  if (search) {
    const regex = new RegExp(
      escapeRegex(search),
      "i",
    );

    clauses.push({
      $or: [
        { title: regex },
        { name: regex },
        { domain: regex },
        { assessmentDomain: regex },
        { internshipId: regex },
        { tags: regex },
        { skills: regex },
      ],
    });
  }

  return clauses.length
    ? { $and: clauses }
    : {};
}

function getSort(
  request: NextRequest,
): Record<string, 1 | -1> {
  const sort =
    queryValue(request, "sort") ||
    "newest";

  switch (sort) {
    case "oldest":
      return {
        createdAt: 1,
        _id: 1,
      };

    case "title":
      return {
        title: 1,
        _id: 1,
      };

    case "domain":
      return {
        domain: 1,
        durationMonths: 1,
        _id: 1,
      };

    case "duration":
      return {
        durationMonths: 1,
        domain: 1,
        _id: 1,
      };

    case "updated":
      return {
        updatedAt: -1,
        _id: -1,
      };

    case "newest":
      return {
        createdAt: -1,
        _id: -1,
      };

    default:
      throw new ApiError(
        "Invalid internship sort option.",
        "INVALID_SORT",
      );
  }
}

function mongoNumber(
  field: string,
): Data {
  return {
    $cond: [
      {
        $and: [
          {
            $isNumber: `$${field}`,
          },
          {
            $gte: [
              `$${field}`,
              0,
            ],
          },
          {
            $lte: [
              `$${field}`,
              Number.MAX_SAFE_INTEGER,
            ],
          },
        ],
      },
      `$${field}`,
      0,
    ],
  };
}

function mongoString(
  field: string,
): Data {
  return {
    $trim: {
      input: {
        $convert: {
          input: `$${field}`,
          to: "string",
          onError: "",
          onNull: "",
        },
      },
    },
  };
}

function sumStatus(
  status: Status,
): Data {
  return {
    $sum: {
      $cond: [
        {
          $eq: [
            "$status",
            status,
          ],
        },
        1,
        0,
      ],
    },
  };
}

async function loadCatalogStatistics() {
  const result =
    await Internship.aggregate([
      {
        $project: {
          domain: 1,
          status: 1,
          planCode: 1,
          applications: 1,
          applicants: 1,
          enrolledStudents: 1,
          featured: 1,
          isPublic: 1,
          isSelectable: 1,
        },
      },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                active:
                  sumStatus("active"),
                inactive:
                  sumStatus("inactive"),
                draft:
                  sumStatus("draft"),
                closed:
                  sumStatus("closed"),
                applications: {
                  $sum: mongoNumber(
                    "applications",
                  ),
                },
                applicants: {
                  $sum: mongoNumber(
                    "applicants",
                  ),
                },
                enrolled: {
                  $sum: mongoNumber(
                    "enrolledStudents",
                  ),
                },
                featured: {
                  $sum: {
                    $cond: [
                      {
                        $eq: [
                          "$featured",
                          true,
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                publicInternships: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          {
                            $eq: [
                              "$status",
                              "active",
                            ],
                          },
                          {
                            $eq: [
                              "$isPublic",
                              true,
                            ],
                          },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],
          domains: [
            {
              $addFields: {
                _domainName:
                  mongoString("domain"),
              },
            },
            {
              $match: {
                _domainName: {
                  $ne: "",
                },
              },
            },
            {
              $group: {
                _id: {
                  $toLower:
                    "$_domainName",
                },
                domain: {
                  $first:
                    "$_domainName",
                },
                count: {
                  $sum: 1,
                },
                active:
                  sumStatus("active"),
                inactive:
                  sumStatus("inactive"),
                draft:
                  sumStatus("draft"),
                closed:
                  sumStatus("closed"),
                enrolled: {
                  $sum: mongoNumber(
                    "enrolledStudents",
                  ),
                },
                applications: {
                  $sum: mongoNumber(
                    "applications",
                  ),
                },
                plans: {
                  $addToSet:
                    "$planCode",
                },
              },
            },
            {
              $sort: {
                active: -1,
                count: -1,
                _id: 1,
              },
            },
            {
              $limit:
                MAX_DOMAIN_SUMMARIES + 1,
            },
          ],
          plans: [
            {
              $group: {
                _id: "$planCode",
                count: { $sum: 1 },
                active:
                  sumStatus("active"),
                enrolled: {
                  $sum: mongoNumber(
                    "enrolledStudents",
                  ),
                },
              },
            },
          ],
          activeDomains: [
            {
              $match: {
                status: "active",
              },
            },
            {
              $addFields: {
                _domainName:
                  mongoString("domain"),
              },
            },
            {
              $match: {
                _domainName: {
                  $ne: "",
                },
              },
            },
            {
              $group: {
                _id: {
                  $toLower:
                    "$_domainName",
                },
              },
            },
            {
              $count: "count",
            },
          ],
        },
      },
    ] as mongoose.PipelineStage[])
      .option({
        maxTimeMS: QUERY_TIMEOUT,
        allowDiskUse: true,
      })
      .exec();

  const data = record(result[0]);

  const totals = Array.isArray(
    data.totals,
  )
    ? record(data.totals[0])
    : {};

  const activeDomainRow =
    Array.isArray(data.activeDomains)
      ? record(data.activeDomains[0])
      : {};

  const domainRows =
    Array.isArray(data.domains)
      ? data.domains
      : [];

  const planRows =
    Array.isArray(data.plans)
      ? data.plans.map(record)
      : [];

  const domains = domainRows
    .slice(0, MAX_DOMAIN_SUMMARIES)
    .map((item: unknown) => {
      const row = record(item);

      const plans =
        Array.isArray(row.plans)
          ? row.plans.filter(
              (value): value is string =>
                typeof value === "string" &&
                hasOwn(
                  CANONICAL_PLANS,
                  value,
                ),
            )
          : [];

      return {
        key: text(row._id),
        domain: text(row.domain),
        name: text(row.domain),
        count: count(row.count),
        active: count(row.active),
        inactive: count(row.inactive),
        draft: count(row.draft),
        closed: count(row.closed),
        enrolled: count(row.enrolled),
        applications: count(
          row.applications,
        ),
        availablePlanCodes: plans,
        scope: "internship_catalog",
      };
    });

  const plans = getPlanCatalog().map(
    (plan) => {
      const matching =
        planRows.find(
          (row) =>
            row._id === plan.planCode,
        );

      return {
        ...plan,
        catalogRecords: count(
          matching?.count,
        ),
        activeCatalogRecords: count(
          matching?.active,
        ),
        reportedEnrollments: count(
          matching?.enrolled,
        ),
      };
    },
  );

  return {
    stats: {
      scope: "internship_catalog",
      total: count(totals.total),
      active: count(totals.active),
      inactive: count(totals.inactive),
      draft: count(totals.draft),
      closed: count(totals.closed),
      applications: count(
        totals.applications,
      ),
      applicants: count(
        totals.applicants,
      ),
      enrolled: count(
        totals.enrolled,
      ),
      featured: count(
        totals.featured,
      ),
      publicInternships: count(
        totals.publicInternships,
      ),
      activeDomains: count(
        activeDomainRow.count,
      ),
      enrollmentCountScope:
        "reported_catalog_counters",
    },
    domains,
    plans,
    domainStatistics: {
      scope: "internship_catalog",
      returnedDomains:
        domains.length,
      maximumDomains:
        MAX_DOMAIN_SUMMARIES,
      truncated:
        domainRows.length >
        MAX_DOMAIN_SUMMARIES,
    },
  };
}

async function loadInternshipPage(
  filter: Data,
  requestedPage: number,
  limit: number,
  sort: Record<string, 1 | -1>,
) {
  const total =
    await Internship.countDocuments(
      filter,
    )
      .maxTimeMS(QUERY_TIMEOUT)
      .exec();

  const totalPages =
    Math.ceil(total / limit);

  const page = totalPages
    ? Math.min(
        requestedPage,
        totalPages,
      )
    : 1;

  const documents =
    await Internship.find(filter)
      .select(PROJECTION)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .maxTimeMS(QUERY_TIMEOUT)
      .lean()
      .exec();

  return {
    documents,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage:
        page < totalPages,
      hasPreviousPage:
        page > 1,
    },
  };
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    const administrator =
      await authenticate(request);

    await requirePermission(
      administrator,
      "internships",
    );

    const now = new Date();

    const catalog =
      getPlanCatalog();

    const requestedId = firstText(
      queryValue(request, "id"),
      queryValue(request, "_id"),
      queryValue(request, "internshipId"),
    );

    if (requestedId) {
      const id = getRequestIdentifier(
        queryValue(request, "id"),
        queryValue(request, "_id"),
        queryValue(
          request,
          "internshipId",
        ),
      );

      const [internship, capabilities] =
        await Promise.all([
          findInternship(id),
          getCapabilities(
            administrator,
          ),
        ]);

      await requirePermission(
        administrator,
        "internships",
      );

      const serialized = serialize(
        internship,
        now,
      );

      return success(
        requestId,
        "Internship record loaded successfully.",
        {
          internship: serialized,
          data: serialized,
          plans: catalog,
          capabilities,
          generatedAt:
            now.toISOString(),
        },
        200,
        "INTERNSHIP_LOADED",
      );
    }

    const requestedPage =
      parseInteger(
        queryValue(request, "page"),
        1,
        MAX_PAGE,
      );

    const limit = parseInteger(
      queryValue(request, "limit"),
      DEFAULT_LIMIT,
      MAX_LIMIT,
    );

    const filter =
      buildListFilter(request);

    const sort = getSort(request);

    const [
      directory,
      statistics,
      capabilities,
    ] = await Promise.all([
      loadInternshipPage(
        filter,
        requestedPage,
        limit,
        sort,
      ),
      loadCatalogStatistics(),
      getCapabilities(
        administrator,
      ),
    ]);

    await requirePermission(
      administrator,
      "internships",
    );

    const internships =
      directory.documents
        .map((document) =>
          serialize(document, now),
        )
        .filter(
          (item): item is Data =>
            item !== null,
        );

    const { pagination } =
      directory;

    return success(
      requestId,
      "Internship catalog loaded successfully.",
      {
        internships,
        data: internships,
        pagination,
        stats: statistics.stats,
        statistics: statistics.stats,
        domains: statistics.domains,
        domainStatistics:
          statistics.domainStatistics,
        plans: statistics.plans,
        capabilities,
        ...statistics.stats,
        ...pagination,
        filteredTotal:
          pagination.total,
        catalogTotal:
          statistics.stats.total,
        configuration: {
          currency: "INR",
          timezone: "Asia/Kolkata",
          planSelectionWindowHours:
            PLAN_SELECTION_WINDOW_HOURS,
          checkoutWindowMinutes:
            PAYMENT_CHECKOUT_WINDOW_MINUTES,
          initialCredentialValidityDays:
            INITIAL_CREDENTIAL_VALIDITY_DAYS,
          applicationRequired: true,
          assessmentRequired: true,
          mainAdminApprovalRequired: true,
          verifiedPaymentRequired: true,
          operationsApprovalRequired: true,
          permanentInternIdRequired: true,
          planPricingEditable: false,
          enrollmentProgressEndpoint:
            "/api/student-admin/students?view=internships",
        },
        viewer: {
          id: administrator.id,
          adminId:
            administrator.adminId,
          role:
            "Student Operations Admin",
          sessionType:
            "student-admin",
        },
        generatedAt:
          now.toISOString(),
      },
      200,
      "INTERNSHIPS_LOADED",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "GET",
    );
  }
}

export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    validateOrigin(request);

    const administrator =
      await authenticate(request);

    await requireWriteAccess(
      administrator,
    );

    const body = await readBody(
      request,
    );

    validateFields(
      body,
      CREATE_FIELDS,
    );

    const domain = parseDomain(
      body.domain,
    );

    const createAllPlans =
      parseBoolean(
        body.createAllPlans,
        "createAllPlans",
        false,
      );

    const plans =
      createAllPlans
        ? getPlanCatalog()
        : [
            parsePlan(
              body.planCode,
              body.duration,
            ),
          ];

    if (createAllPlans) {
      for (const field of [
        "planCode",
        "duration",
        "durationMonths",
        "durationDays",
        "price",
        "priceInPaise",
        "sortOrder",
      ]) {
        if (body[field] !== undefined) {
          throw new ApiError(
            "Individual plan overrides are not permitted when creating all internship plans.",
            "MULTI_PLAN_OVERRIDE_FORBIDDEN",
            422,
          );
        }
      }

      if (
        body.currency !== undefined &&
        body.currency !== "INR"
      ) {
        throw new ApiError(
          "Internship plans must use INR.",
          "INVALID_CURRENCY",
          422,
        );
      }
    } else {
      validatePlanAssertions(
        body,
        plans[0],
      );
    }

    const now = new Date();

    const createData = plans.map(
      (plan) =>
        buildCreateData(
          body,
          administrator,
          plan,
          now,
        ),
    );

    await requireWriteAccess(
      administrator,
    );

    const createdIds: string[] = [];

    if (createData.length === 1) {
      const plan = plans[0];

      const conflict = await findConflict(
        domain,
        plan.planCode,
      );

      if (conflict) {
        throw new ApiError(
          `A ${plan.duration} plan already exists for ${domain}.`,
          "DUPLICATE_DOMAIN_PLAN",
          409,
        );
      }

      const created =
        await Internship.create(
          createData[0],
        );

      createdIds.push(
        String(created._id),
      );
    } else {
      const session =
        await Internship.db.startSession();

      try {
        await session.withTransaction(
          async () => {
            const transactionIds: string[] = [];

            for (const plan of plans) {
              const conflict =
                await findConflict(
                  domain,
                  plan.planCode,
                  session,
                );

              if (conflict) {
                throw new ApiError(
                  `A ${plan.duration} plan already exists for ${domain}.`,
                  "DUPLICATE_DOMAIN_PLAN",
                  409,
                );
              }
            }

            const created =
              await Internship.create(
                createData,
                {
                  session,
                  ordered: true,
                },
              );

            for (const document of created) {
              transactionIds.push(
                String(document._id),
              );
            }

            createdIds.splice(
              0,
              createdIds.length,
              ...transactionIds,
            );
          },
          {
            readConcern: {
              level: "snapshot",
            },
            writeConcern: {
              w: "majority",
            },
            readPreference: "primary",
            maxCommitTimeMS:
              QUERY_TIMEOUT,
          },
        );
      } finally {
        await session.endSession();
      }
    }

    let internships: Data[] = [];

    let refreshRequired = false;

    try {
      await requirePermission(
        administrator,
        "internships",
      );

      const documents =
        await Internship.find({
          _id: {
            $in: createdIds.map(
              (id) =>
                new mongoose.Types.ObjectId(
                  id,
                ),
            ),
          },
        })
          .select(PROJECTION)
          .sort({
            durationMonths: 1,
            _id: 1,
          })
          .maxTimeMS(QUERY_TIMEOUT)
          .lean()
          .exec();

      internships = documents
        .map((document) =>
          serialize(
            document,
            new Date(),
          ),
        )
        .filter(
          (item): item is Data =>
            item !== null,
        );

      refreshRequired =
        internships.length !==
        createdIds.length;
    } catch {
      refreshRequired = true;
    }

    return success(
      requestId,
      createAllPlans
        ? "All three internship plans were created successfully."
        : "Internship plan created successfully.",
      {
        internship:
          internships[0] ?? null,
        internships,
        data: internships,
        createdCount:
          createdIds.length,
        refreshRequired,
      },
      201,
      "INTERNSHIPS_CREATED",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "POST",
    );
  }
}

async function updateInternship(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    validateOrigin(request);

    const administrator =
      await authenticate(request);

    await requireWriteAccess(
      administrator,
    );

    const body = await readBody(
      request,
    );

    validateFields(
      body,
      UPDATE_FIELDS,
    );

    const id = getRequestIdentifier(
      body.id,
      body._id,
      body.internshipId,
    );

    const existing =
      await findInternship(id);

    const update = buildUpdateData(
      body,
      existing,
      administrator,
      new Date(),
    );

    await requireWriteAccess(
      administrator,
    );

    const updated =
      await Internship.findOneAndUpdate(
        buildVersionFilter(existing),
        {
          $set: update,
        },
        {
          new: true,
          runValidators: true,
          context: "query",
        },
      )
        .select(PROJECTION)
        .maxTimeMS(QUERY_TIMEOUT)
        .lean()
        .exec();

    if (!updated) {
      throw new ApiError(
        "The internship changed during this update. Refresh and retry.",
        "INTERNSHIP_UPDATE_CONFLICT",
        409,
      );
    }

    let serialized: Data | null = null;

    let refreshRequired = false;

    try {
      await requirePermission(
        administrator,
        "internships",
      );

      serialized = serialize(
        updated,
        new Date(),
      );
    } catch {
      refreshRequired = true;
    }

    return success(
      requestId,
      "Internship updated successfully.",
      {
        internship: serialized,
        data: serialized,
        refreshRequired,
        historicalRecordsPreserved: true,
      },
      200,
      "INTERNSHIP_UPDATED",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      request.method,
    );
  }
}

export async function PATCH(
  request: NextRequest,
): Promise<NextResponse> {
  return updateInternship(request);
}

export async function PUT(
  request: NextRequest,
): Promise<NextResponse> {
  return updateInternship(request);
}

export async function DELETE(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    validateOrigin(request);

    const administrator =
      await authenticate(request);

    await requireWriteAccess(
      administrator,
    );

    const id = getRequestIdentifier(
      queryValue(request, "id"),
      queryValue(request, "_id"),
      queryValue(
        request,
        "internshipId",
      ),
    );

    const existing =
      await findInternship(id);

    if (
      existing.status === "closed" &&
      existing.isPublic === false &&
      existing.isSelectable === false
    ) {
      return success(
        requestId,
        "The internship is already closed.",
        {
          deleted: false,
          closed: true,
          archived: true,
          alreadyClosed: true,
          historicalRecordsPreserved: true,
          internship: serialize(
            existing,
            new Date(),
          ),
        },
        200,
        "INTERNSHIP_ALREADY_CLOSED",
      );
    }

    await requireWriteAccess(
      administrator,
    );

    const closed =
      await Internship.findOneAndUpdate(
        buildVersionFilter(existing),
        {
          $set: {
            status: "closed",
            isPublic: false,
            isSelectable: false,
            featured: false,
            updatedBy:
              administrator.objectId,
          },
        },
        {
          new: true,
          runValidators: true,
          context: "query",
        },
      )
        .select(PROJECTION)
        .maxTimeMS(QUERY_TIMEOUT)
        .lean()
        .exec();

    if (!closed) {
      throw new ApiError(
        "The internship changed during closure. Refresh and retry.",
        "INTERNSHIP_CLOSE_CONFLICT",
        409,
      );
    }

    let serialized: Data | null = null;

    let refreshRequired = false;

    try {
      await requirePermission(
        administrator,
        "internships",
      );

      serialized = serialize(
        closed,
        new Date(),
      );
    } catch {
      refreshRequired = true;
    }

    return success(
      requestId,
      "Internship closed successfully. Existing student, payment and internship records are preserved.",
      {
        deleted: false,
        closed: true,
        archived: true,
        internship: serialized,
        historicalRecordsPreserved: true,
        existingEnrollmentsModified: false,
        refreshRequired,
      },
      200,
      "INTERNSHIP_CLOSED",
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "DELETE",
    );
  }
}

export async function OPTIONS(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    const origin =
      request.headers.get("origin");

    if (origin) {
      validateOrigin(request);
    }

    return secureResponse(
      new NextResponse(null, {
        status: 204,
        headers: {
          Allow:
            "GET, POST, PATCH, PUT, DELETE, OPTIONS",
        },
      }),
      requestId,
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
      "OPTIONS",
    );
  }
}