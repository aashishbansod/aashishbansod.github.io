import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/db";
import Internship from "@/models/Internship";
import {
  requireStudentAdminPermissions,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
} from "@/lib/student-admin-auth";
import {
  getWeeklyAssessmentEligiblePlans,
  normalizeWeeklyAssessmentDomain,
  normalizeWeeklyAssessmentPlanCode,
  WEEKLY_ASSESSMENT_LIMITS,
  WEEKLY_ASSESSMENT_PLAN_CODES,
  WEEKLY_ASSESSMENT_PLAN_CONFIG,
  WEEKLY_ASSESSMENT_SECURITY_POLICY,
  type WeeklyAssessmentPlanCode,
} from "@/models/WeeklyAssessment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_SEARCH_LENGTH = 120;
const MAX_DOMAIN_LENGTH = 150;
const MAX_CATALOG_RECORDS = 10000;
const MAX_TITLES_PER_DOMAIN = 100;
const QUERY_TIMEOUT_MS = 15000;
const SOURCE = "main-admin-internships";
const CURRENCY = "INR";

type RecordValue = Record<string, unknown>;

type AuthenticatedAdmin = Awaited<
  ReturnType<typeof requireStudentAdminPermissions>
>;

interface DomainFilters {
  search: string;
  domainKey: string;
  planCode: WeeklyAssessmentPlanCode | null;
  includeCounts: boolean;
  includeTitles: boolean;
}

interface PlanAccumulator {
  code: WeeklyAssessmentPlanCode;
  internshipCount: number;
  titles: Set<string>;
}

interface DomainAccumulator {
  domain: string;
  domainKey: string;
  internshipCount: number;
  titles: Set<string>;
  plans: Map<
    WeeklyAssessmentPlanCode,
    PlanAccumulator
  >;
  sourceDomains: Set<string>;
  searchMatched: boolean;
}

interface CatalogDiagnostics {
  scannedRecords: number;
  eligibleRecords: number;
  invalidDomainRecords: number;
  invalidPlanRecords: number;
  incompatiblePlanRecords: number;
}

class RouteError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    message: string,
    status = 400,
    code = "INVALID_REQUEST",
  ) {
    super(message);
    this.name = "RouteError";
    this.status = status;
    this.code = code;
  }
}

function isRecord(
  value: unknown,
): value is RecordValue {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function cleanText(
  value: unknown,
  maxLength = MAX_DOMAIN_LENGTH,
): string {
  if (typeof value !== "string") {
    return "";
  }

  const normalized = value
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (
    normalized.length === 0 ||
    normalized.length > maxLength
  ) {
    return "";
  }

  return normalized;
}

function normalizeSearch(
  value: string,
): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en")
    .replace(/\s+/g, " ");
}

function numberValue(
  value: unknown,
): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    return null;
  }

  return value;
}

function secure(
  response: NextResponse,
  requestId: string,
): NextResponse {
  response.headers.set(
    "Cache-Control",
    "private, no-store, no-cache, must-revalidate, max-age=0",
  );

  response.headers.set(
    "Pragma",
    "no-cache",
  );

  response.headers.set(
    "Expires",
    "0",
  );

  response.headers.set(
    "Vary",
    "Cookie",
  );

  response.headers.set(
    "X-Content-Type-Options",
    "nosniff",
  );

  response.headers.set(
    "X-Frame-Options",
    "DENY",
  );

  response.headers.set(
    "Referrer-Policy",
    "no-referrer",
  );

  response.headers.set(
    "X-Robots-Tag",
    "noindex, nofollow, noarchive",
  );

  response.headers.set(
    "Cross-Origin-Resource-Policy",
    "same-origin",
  );

  response.headers.set(
    "X-Request-Id",
    requestId,
  );

  return response;
}

function json(
  requestId: string,
  body: unknown,
  status = 200,
): NextResponse {
  return secure(
    NextResponse.json(body, {
      status,
    }),
    requestId,
  );
}

function failure(
  requestId: string,
  message: string,
  code: string,
  status: number,
): NextResponse {
  return json(
    requestId,
    {
      success: false,
      message,
      code,
      data: {
        domains: [],
        total: 0,
      },
      requestId,
    },
    status,
  );
}

function handleError(
  error: unknown,
  requestId: string,
): NextResponse {
  if (isStudentAdminAuthError(error)) {
    return secure(
      createStudentAdminAuthErrorResponse(
        error,
        requestId,
      ),
      requestId,
    );
  }

  if (error instanceof RouteError) {
    return failure(
      requestId,
      error.message,
      error.code,
      error.status,
    );
  }

  if (isRecord(error)) {
    if (
      error.code === 50 ||
      error.code === 89 ||
      error.code === 91 ||
      error.code === 11600 ||
      error.code === 11602 ||
      error.name ===
        "MongoServerSelectionError" ||
      error.name ===
        "MongooseServerSelectionError" ||
      error.name === "MongoNetworkError" ||
      error.name === "MongoNetworkTimeoutError"
    ) {
      return failure(
        requestId,
        "The internship domain service is temporarily unavailable.",
        "DOMAIN_SERVICE_UNAVAILABLE",
        503,
      );
    }

    if (
      error.name === "CastError" ||
      error.name === "ValidationError"
    ) {
      return failure(
        requestId,
        "The assessment domain request could not be validated.",
        "DOMAIN_VALIDATION_FAILED",
        422,
      );
    }
  }

  console.error(
    "[STUDENT_ADMIN_ASSESSMENT_DOMAINS]",
    {
      requestId,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
    },
  );

  return failure(
    requestId,
    "Unable to load assessment domains. Please try again.",
    "ASSESSMENT_DOMAINS_FETCH_FAILED",
    500,
  );
}

function readBooleanParameter(
  params: URLSearchParams,
  name: string,
  fallback: boolean,
): boolean {
  const values = params.getAll(name);

  if (values.length > 1) {
    throw new RouteError(
      `Duplicate ${name} parameters are not allowed.`,
    );
  }

  if (values.length === 0) {
    return fallback;
  }

  const value = values[0]
    .trim()
    .toLowerCase();

  if (
    value === "true" ||
    value === "1"
  ) {
    return true;
  }

  if (
    value === "false" ||
    value === "0"
  ) {
    return false;
  }

  throw new RouteError(
    `${name} must be true or false.`,
    400,
    "INVALID_BOOLEAN_PARAMETER",
  );
}

function readTextParameter(
  params: URLSearchParams,
  name: string,
  maximumLength: number,
): string {
  const values = params.getAll(name);

  if (values.length > 1) {
    throw new RouteError(
      `Duplicate ${name} parameters are not allowed.`,
    );
  }

  if (values.length === 0) {
    return "";
  }

  const value = values[0].normalize("NFKC").trim();

  if (
    value.length > maximumLength ||
    /[\u0000-\u001F\u007F]/.test(value)
  ) {
    throw new RouteError(
      `${name} contains an invalid value.`,
      400,
      "INVALID_QUERY_PARAMETER",
    );
  }

  return value;
}

function parseFilters(
  request: NextRequest,
): DomainFilters {
  const params =
    request.nextUrl.searchParams;

  const search = normalizeSearch(
    readTextParameter(
      params,
      "search",
      MAX_SEARCH_LENGTH,
    ),
  );

  const rawDomain = readTextParameter(
    params,
    "domain",
    MAX_DOMAIN_LENGTH,
  );

  const rawDomainKey =
    readTextParameter(
      params,
      "domainKey",
      160,
    );

  const normalizedDomain =
    rawDomain
      ? normalizeWeeklyAssessmentDomain(
          rawDomain,
        )
      : "";

  const normalizedDomainKey =
    rawDomainKey
      ? normalizeWeeklyAssessmentDomain(
          rawDomainKey,
        )
      : "";

  if (
    rawDomain &&
    !normalizedDomain
  ) {
    throw new RouteError(
      "The selected domain is invalid.",
      400,
      "INVALID_DOMAIN",
    );
  }

  if (
    rawDomainKey &&
    !normalizedDomainKey
  ) {
    throw new RouteError(
      "The selected domain key is invalid.",
      400,
      "INVALID_DOMAIN_KEY",
    );
  }

  if (
    normalizedDomain &&
    normalizedDomainKey &&
    normalizedDomain !==
      normalizedDomainKey
  ) {
    throw new RouteError(
      "Domain and domain key do not match.",
      400,
      "DOMAIN_FILTER_CONFLICT",
    );
  }

  const rawPlanCode =
    readTextParameter(
      params,
      "planCode",
      40,
    );

  const rawPlan =
    readTextParameter(
      params,
      "plan",
      40,
    );

  for (const value of [rawPlanCode, rawPlan]) {
    if (value && value.toLowerCase() !== "all" && !normalizeWeeklyAssessmentPlanCode(value)) {
      throw new RouteError("Select a valid internship plan.", 400, "INVALID_PLAN_CODE");
    }
  }

  const selectedPlan = rawPlanCode || rawPlan;

  const planCode =
    selectedPlan &&
    selectedPlan.toLowerCase() !== "all"
      ? normalizeWeeklyAssessmentPlanCode(
          selectedPlan,
        )
      : null;

  if (
    selectedPlan &&
    selectedPlan.toLowerCase() !== "all" &&
    !planCode
  ) {
    throw new RouteError(
      "Select a valid internship plan.",
      400,
      "INVALID_PLAN_CODE",
    );
  }

  if (
    rawPlanCode &&
    rawPlan &&
    normalizeWeeklyAssessmentPlanCode(
      rawPlanCode,
    ) !==
      normalizeWeeklyAssessmentPlanCode(
        rawPlan,
      )
  ) {
    throw new RouteError(
      "The selected internship plan filters do not match.",
      400,
      "PLAN_FILTER_CONFLICT",
    );
  }

  return {
    search,
    domainKey:
      normalizedDomainKey ||
      normalizedDomain ||
      "",
    planCode,
    includeCounts:
      readBooleanParameter(
        params,
        "includeCounts",
        true,
      ),
    includeTitles:
      readBooleanParameter(
        params,
        "includeTitles",
        true,
      ),
  };
}

async function authenticate(
  request: NextRequest,
): Promise<AuthenticatedAdmin> {
  return requireStudentAdminPermissions(
    request,
    [
      "internships",
      "manageInternshipAssessments",
    ],
  );
}

function getPlanName(
  code: WeeklyAssessmentPlanCode,
): string {
  const plan =
    WEEKLY_ASSESSMENT_PLAN_CONFIG[code];

  return plan.durationMonths === 1
    ? "1 Month Internship"
    : `${plan.durationMonths} Months Internship`;
}

function getWeeklyPolicy() {
  return {
    scheduleMode: "enrollment" as const,
    sharedDomainWeekBank: true,
    automaticPlanEligibility: true,
    passingRequired: false,
    passingMarks: 0,
    passingPercentage: 0,
    marksPerQuestion: 1,
    totalMarks: WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
    resultMode: "score-only" as const,
    resultMetrics: ["correctAnswers", "incorrectAnswers", "unansweredQuestions", "accuracy", "timeTakenSeconds", "obtainedMarks"],
    assessmentWindow: {
      opensAt: "00:00",
      closesAt: "00:00",
      closesOn: "Sunday",
      timezone: WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
      endExclusive: true,
    },
  };
}

function serializePlan(
  code: WeeklyAssessmentPlanCode,
  internshipCount?: number,
  titles?: string[],
) {
  const plan =
    WEEKLY_ASSESSMENT_PLAN_CONFIG[code];

  return {
    code,
    planCode: code,
    value: code,
    name: getPlanName(code),
    label: getPlanName(code),
    duration:
      plan.durationMonths === 1
        ? "1 Month"
        : `${plan.durationMonths} Months`,
    durationMonths:
      plan.durationMonths,
    durationDays:
      plan.durationDays,
    maximumWeekNumber: plan.maximumWeekNumber,
    amount: plan.amount,
    price: plan.amount,
    amountInPaise:
      plan.amountInPaise,
    priceInPaise:
      plan.amountInPaise,
    currency: CURRENCY,
    assessmentType: "mcq",
    assessmentFormat: "mcq",
    assessmentDay: "Saturday",
    assessmentFrequency: "weekly",
    questionCount:
      WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
    optionsPerQuestion:
      WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION,
    durationMinutes:
      WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
    durationSeconds:
      WEEKLY_ASSESSMENT_LIMITS.DURATION_SECONDS,
    maxAttempts: 1,
    timezone:
      WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    ...getWeeklyPolicy(),
    finalAssessmentRequired: true,
    internshipCount,
    internshipTitles: titles,
  };
}

function getPlanCatalog() {
  return WEEKLY_ASSESSMENT_PLAN_CODES.map(
    (code) => serializePlan(code),
  );
}

function validateCatalogPlan(
  record: RecordValue,
  code: WeeklyAssessmentPlanCode,
): boolean {
  const plan = WEEKLY_ASSESSMENT_PLAN_CONFIG[code];

  if (record.durationMonths !== plan.durationMonths ||
      record.durationDays !== plan.durationDays ||
      record.price !== plan.amount ||
      record.priceInPaise !== plan.amountInPaise ||
      record.currency !== CURRENCY) {
    return false;
  }

  if (record.amount != null && numberValue(record.amount) !== plan.amount) return false;
  if (record.amountInPaise != null && numberValue(record.amountInPaise) !== plan.amountInPaise) return false;

  return true;
}

function createDomainAccumulator(
  domain: string,
  domainKey: string,
): DomainAccumulator {
  return {
    domain,
    domainKey,
    internshipCount: 0,
    titles: new Set<string>(),
    plans: new Map<
      WeeklyAssessmentPlanCode,
      PlanAccumulator
    >(),
    sourceDomains: new Set<string>(),
    searchMatched: false,
  };
}

function addCatalogRecord(
  grouped: Map<
    string,
    DomainAccumulator
  >,
  record: RecordValue,
  diagnostics: CatalogDiagnostics,
  search: string,
): void {
  diagnostics.scannedRecords += 1;

  const primaryDomain = cleanText(
    record.domain,
  );

  const assessmentDomain = cleanText(
    record.assessmentDomain,
  );

  const domain = assessmentDomain || primaryDomain;

  const domainKey =
    normalizeWeeklyAssessmentDomain(
      domain,
    );

  if (!domain || domain.length < 2 || domain.length > 120 || !domainKey) {
    diagnostics.invalidDomainRecords += 1;
    return;
  }

  const planCode =
    normalizeWeeklyAssessmentPlanCode(
      record.planCode,
    );

  if (!planCode) {
    diagnostics.invalidPlanRecords += 1;
    return;
  }

  if (
    !validateCatalogPlan(
      record,
      planCode,
    )
  ) {
    diagnostics.incompatiblePlanRecords += 1;
    return;
  }

  const current =
    grouped.get(domainKey) ??
    createDomainAccumulator(
      domain,
      domainKey,
    );

  const plan =
    current.plans.get(planCode) ??
    {
      code: planCode,
      internshipCount: 0,
      titles: new Set<string>(),
    };

  const title =
    cleanText(record.title, 200) ||
    cleanText(record.name, 200);

  if (search && [domain, domainKey, primaryDomain, title].some(value => normalizeSearch(value).includes(search))) {
    current.searchMatched = true;
  }

  current.internshipCount += 1;
  plan.internshipCount += 1;

  if (primaryDomain) {
    current.sourceDomains.add(
      primaryDomain,
    );
  }

  if (title) {
    if (
      current.titles.size <
      MAX_TITLES_PER_DOMAIN
    ) {
      current.titles.add(title);
    }

    if (
      plan.titles.size <
      MAX_TITLES_PER_DOMAIN
    ) {
      plan.titles.add(title);
    }
  }

  current.plans.set(
    planCode,
    plan,
  );

  grouped.set(
    domainKey,
    current,
  );

  diagnostics.eligibleRecords += 1;
}

async function loadDomainCatalog(search: string): Promise<{
  domains: DomainAccumulator[];
  diagnostics: CatalogDiagnostics;
}> {
  await connectDB();

  const grouped = new Map<
    string,
    DomainAccumulator
  >();

  const diagnostics: CatalogDiagnostics = {
    scannedRecords: 0,
    eligibleRecords: 0,
    invalidDomainRecords: 0,
    invalidPlanRecords: 0,
    incompatiblePlanRecords: 0,
  };

  const cursor = Internship.find({
    status: "active",
  })
    .select(
      [
        "_id",
        "domain",
        "assessmentDomain",
        "title",
        "name",
        "planCode",
        "duration",
        "durationMonths",
        "durationDays",
        "price",
        "priceInPaise",
        "amount",
        "amountInPaise",
        "currency",
        "status",
        "isPublic",
        "isSelectable",
      ].join(" "),
    )
    .sort({
      domain: 1,
      assessmentDomain: 1,
      durationMonths: 1,
      _id: 1,
    })
    .limit(MAX_CATALOG_RECORDS + 1)
    .maxTimeMS(QUERY_TIMEOUT_MS)
    .lean()
    .cursor({
      batchSize: 250,
    });

  try {
    for await (const document of cursor) {
      if (
        diagnostics.scannedRecords >=
        MAX_CATALOG_RECORDS
      ) {
        throw new RouteError(
          "The internship catalog exceeds the supported domain processing limit.",
          503,
          "DOMAIN_CATALOG_LIMIT_EXCEEDED",
        );
      }

      const record =
        document as unknown as RecordValue;

      addCatalogRecord(
        grouped,
        record,
        diagnostics,
        search,
      );
    }
  } finally {
    await cursor.close().catch(() => undefined);
  }

  const domains = Array.from(
    grouped.values(),
  ).sort((a, b) =>
    a.domain.localeCompare(
      b.domain,
      "en",
    ),
  );

  return {
    domains,
    diagnostics,
  };
}

function matchesSearch(
  domain: DomainAccumulator,
  search: string,
): boolean {
  if (!search || domain.searchMatched) {
    return true;
  }

  const values = [
    domain.domain,
    domain.domainKey,
    ...domain.sourceDomains,
    ...domain.titles,
  ];

  return values.some(
    (value) =>
      normalizeSearch(value).includes(
        search,
      ),
  );
}

function matchesFilters(
  domain: DomainAccumulator,
  filters: DomainFilters,
): boolean {
  if (
    filters.domainKey &&
    filters.domainKey !==
      domain.domainKey
  ) {
    const matchesSourceDomain =
      Array.from(
        domain.sourceDomains,
      ).some(
        (value) =>
          normalizeWeeklyAssessmentDomain(
            value,
          ) === filters.domainKey,
      );

    if (!matchesSourceDomain) {
      return false;
    }
  }

  if (
    filters.planCode &&
    !domain.plans.has(
      filters.planCode,
    )
  ) {
    return false;
  }

  return matchesSearch(
    domain,
    filters.search,
  );
}

function getCapabilities() {
  return {
    mcq: true,
    supportsMCQ: true,
    supportsMcq: true,
    supportsMCQAssessments: true,
    supportsMcqAssessments: true,
    mcqSupported: true,
    mcqCreation: true,
    domainWiseAssessments: true,
    sharedDomainWeekBank: true,
    automaticPlanEligibility: true,
    enrollmentBasedScheduling: true,
    scoreOnlyResults: true,
    passingRequired: false,
    draftCreation: true,
    publishOnCreation: true,
    planBasedEligibility: true,
    mainAdminControlledDomains: true,
    scheduledAssessments: true,
    saturdayScheduling: true,
    fixedQuestionCount: true,
    fixedDuration: true,
    singleAttemptPolicySupported: true,
    fullscreenPolicySupported: true,
    autoSubmitPolicySupported: true,
    securityPolicySupported: true,
    legacyTaskReadSupported: true,
    legacyTaskCreationSupported: false,
    configurationEnforcementVerified: false,
    studentAttemptEnforcementVerified: false,
    fullscreenEnforcementVerified: false,
    automaticSubmissionVerified: false,
    studentDashboardIntegrationVerified: false,
  };
}

function serializeDomain(
  domain: DomainAccumulator,
  filters: DomainFilters,
) {
  const planCodes =
    WEEKLY_ASSESSMENT_PLAN_CODES.filter(
      (code) =>
        domain.plans.has(code),
    );

  const plans = planCodes.map(
    (code) => {
      const plan =
        domain.plans.get(code);

      return serializePlan(
        code,
        filters.includeCounts
          ? plan?.internshipCount
          : undefined,
        filters.includeTitles
          ? Array.from(
              plan?.titles ?? [],
            ).sort((a, b) =>
              a.localeCompare(b, "en"),
            )
          : undefined,
      );
    },
  );

  const matchingPlan =
    filters.planCode
      ? domain.plans.get(
          filters.planCode,
        )
      : undefined;

  return {
    id: domain.domainKey,
    key: domain.domainKey,
    domainKey: domain.domainKey,
    domain: domain.domain,
    name: domain.domain,
    label: domain.domain,
    value: domain.domain,
    assessmentDomain:
      domain.domain,
    source: SOURCE,
    status: "active",
    isActive: true,
    active: true,
    enabled:
      planCodes.length > 0,
    catalogEligible:
      planCodes.length > 0,
    configurationEligibilityVerified: false,
    internshipCount:
      filters.includeCounts
        ? domain.internshipCount
        : undefined,
    matchingInternshipCount:
      filters.includeCounts &&
      filters.planCode
        ? matchingPlan?.internshipCount ?? 0
        : undefined,
    internshipTitles:
      filters.includeTitles
        ? Array.from(
            domain.titles,
          ).sort((a, b) =>
            a.localeCompare(b, "en"),
          )
        : undefined,
    sourceDomains:
      Array.from(
        domain.sourceDomains,
      ).sort((a, b) =>
        a.localeCompare(b, "en"),
      ),
    availablePlans:
      planCodes,
    eligiblePlanCodes:
      planCodes,
    planCodes,
    supportedPlanCodes:
      planCodes,
    sharedBankPlanCodes: [...WEEKLY_ASSESSMENT_PLAN_CODES],
    plans,
    internshipPlans:
      plans,
    availablePlanCount: planCodes.length,
    maximumWeekNumber: Math.max(...planCodes.map(code => WEEKLY_ASSESSMENT_PLAN_CONFIG[code].maximumWeekNumber)),
    assessmentWeeks: Array.from({ length: Math.max(...planCodes.map(code => WEEKLY_ASSESSMENT_PLAN_CONFIG[code].maximumWeekNumber)) }, (_, index) => {
      const weekNumber = index + 1;
      const eligiblePlanCodes = getWeeklyAssessmentEligiblePlans(weekNumber);
      return { weekNumber, eligiblePlanCodes, catalogPlanCodes: eligiblePlanCodes.filter(code => planCodes.includes(code)) };
    }),
    supportsMCQ: true,
    supportsMcq: true,
    supportsMCQAssessments: true,
    supportsMcqAssessments: true,
    mcqSupported: true,
    assessmentType: "mcq",
    assessmentMode: "mcq",
    assessmentFormat: "mcq",
    supportedAssessmentTypes: [
      "mcq",
    ],
    assessmentDay: "Saturday",
    assessmentFrequency: "weekly",
    timezone:
      WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
    questionCount:
      WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
    optionsPerQuestion:
      WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION,
    durationMinutes:
      WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
    durationSeconds:
      WEEKLY_ASSESSMENT_LIMITS.DURATION_SECONDS,
    timeLimitMinutes:
      WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
    ...getWeeklyPolicy(),
    finalAssessmentRequired: true,
    negativeMarking: false,
    lateSubmissionAllowed: false,
    lateSubmissionGraceMinutes: 0,
    securityPolicy: {
      ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
    },
    ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
  };
}

function getCatalogStatistics(
  domains: DomainAccumulator[],
  includeCounts: boolean,
) {
  const planStatistics =
    WEEKLY_ASSESSMENT_PLAN_CODES.map(
      (code) => {
        let domainCount = 0;
        let internshipCount = 0;

        for (const domain of domains) {
          const plan =
            domain.plans.get(code);

          if (!plan) {
            continue;
          }

          domainCount += 1;
          internshipCount +=
            plan.internshipCount;
        }

        return {
          ...serializePlan(code),
          domainCount,
          internshipCount:
            includeCounts
              ? internshipCount
              : undefined,
          isAvailable:
            domainCount > 0,
        };
      },
    );

  return {
    totalDomains:
      domains.length,
    activeDomains:
      domains.length,
    totalInternships:
      includeCounts
        ? domains.reduce(
            (total, domain) =>
              total +
              domain.internshipCount,
            0,
          )
        : undefined,
    domainsWithAllPlans:
      domains.filter(
        (domain) =>
          WEEKLY_ASSESSMENT_PLAN_CODES.every(
            (code) =>
              domain.plans.has(code),
          ),
      ).length,
    domainsWithOneMonthPlan:
      domains.filter(
        (domain) =>
          domain.plans.has(
            "ONE_MONTH",
          ),
      ).length,
    domainsWithThreeMonthsPlan:
      domains.filter(
        (domain) =>
          domain.plans.has(
            "THREE_MONTHS",
          ),
      ).length,
    domainsWithSixMonthsPlan:
      domains.filter(
        (domain) =>
          domain.plans.has(
            "SIX_MONTHS",
          ),
      ).length,
    availablePlans:
      planStatistics.filter(
        (plan) =>
          plan.isAvailable,
      ).length,
    planStatistics,
  };
}

function getViewerPermissions(
  administrator: AuthenticatedAdmin,
) {
  const mainAdminApproved =
    administrator.mainAdminApproved ===
    true;

  const permissions =
    administrator.effectivePermissions;

  const canViewDomains =
    mainAdminApproved &&
    permissions.internships === true &&
    permissions.manageInternshipAssessments === true;

  const canManageAssessments =
    canViewDomains;

  const canManageConfiguration =
    canManageAssessments &&
    permissions.settings === true;

  return {
    mainAdminApproved,
    canViewDomains,
    canManageAssessments,
    canManageConfiguration,
    canManageDomains: false,
    canCreateInternshipDomains: false,
    canEditInternshipDomains: false,
    canDeleteInternshipDomains: false,
    effectivePermissions:
      permissions,
  };
}

function serializeFilters(
  filters: DomainFilters,
) {
  return {
    search:
      filters.search,
    domainKey:
      filters.domainKey || null,
    planCode:
      filters.planCode,
    includeCounts:
      filters.includeCounts,
    includeTitles:
      filters.includeTitles,
  };
}

export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId =
    randomUUID();

  try {
    const initialAdministrator = await authenticate(request);
    if (!getViewerPermissions(initialAdministrator).canViewDomains) {
      throw new RouteError("Main Admin approval and assessment permissions are required.", 403, "ASSESSMENT_ACCESS_DENIED");
    }

    const filters =
      parseFilters(request);

    const {
      domains: catalogDomains,
      diagnostics,
    } = await loadDomainCatalog(filters.search);

    const administrator = await authenticate(request);
    if (administrator.id !== initialAdministrator.id || !getViewerPermissions(administrator).canViewDomains) {
      throw new RouteError("Administrator authorization changed during the request.", 403, "AUTHORIZATION_CHANGED");
    }

    const matchedDomains =
      catalogDomains.filter(
        (domain) =>
          matchesFilters(
            domain,
            filters,
          ),
      );

    const domains =
      matchedDomains.map(
        (domain) =>
          serializeDomain(
            domain,
            filters,
          ),
      );

    const statistics =
      getCatalogStatistics(
        catalogDomains,
        filters.includeCounts,
      );

    const filteredStatistics =
      getCatalogStatistics(
        matchedDomains,
        filters.includeCounts,
      );

    const capabilities =
      getCapabilities();

    const viewerPermissions =
      getViewerPermissions(
        administrator,
      );

    const plans =
      getPlanCatalog();

    const availablePlanCodes =
      WEEKLY_ASSESSMENT_PLAN_CODES.filter(
        (code) =>
          matchedDomains.some(
            (domain) =>
              domain.plans.has(code),
          ),
      );

    const generatedAt =
      new Date().toISOString();

    const assessmentPolicy = {
      ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
      assessmentType: "mcq",
      assessmentMode: "mcq",
      assessmentFormat: "mcq",
      supportsMCQ: true,
      supportsMcq: true,
      mcqSupported: true,
      questionCount:
        WEEKLY_ASSESSMENT_LIMITS.QUESTION_COUNT,
      optionsPerQuestion:
        WEEKLY_ASSESSMENT_LIMITS.OPTIONS_PER_QUESTION,
      durationMinutes:
        WEEKLY_ASSESSMENT_LIMITS.DURATION_MINUTES,
      durationSeconds:
        WEEKLY_ASSESSMENT_LIMITS.DURATION_SECONDS,
      maxAttempts: 1,
      assessmentDay: "Saturday",
      assessmentFrequency: "weekly",
      timezone:
        WEEKLY_ASSESSMENT_LIMITS.TIMEZONE,
      negativeMarking: false,
      lateSubmissionAllowed: false,
      lateSubmissionGraceMinutes: 0,
      ...getWeeklyPolicy(),
    finalAssessmentRequired: true,
      securityPolicy: {
        ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
      },
    };

    const warnings: {
      code: string;
      message: string;
      affectedRecords: number;
    }[] = [];

    if (
      diagnostics.invalidDomainRecords > 0
    ) {
      warnings.push({
        code: "INVALID_CATALOG_DOMAINS",
        message:
          "Internship records without valid assessment domains were excluded.",
        affectedRecords:
          diagnostics.invalidDomainRecords,
      });
    }

    if (
      diagnostics.invalidPlanRecords > 0
    ) {
      warnings.push({
        code: "INVALID_CATALOG_PLANS",
        message:
          "Internship records without supported plan codes were excluded.",
        affectedRecords:
          diagnostics.invalidPlanRecords,
      });
    }

    if (
      diagnostics.incompatiblePlanRecords > 0
    ) {
      warnings.push({
        code: "INCOMPATIBLE_CATALOG_PLANS",
        message:
          "Internship records with inconsistent plan pricing or duration were excluded.",
        affectedRecords:
          diagnostics.incompatiblePlanRecords,
      });
    }

    const data = {
      domains,
      activeDomains:
        domains,
      availableDomains:
        domains,
      domainNames:
        domains.map(
          (domain) =>
            domain.domain,
        ),
      total:
        domains.length,
      totalDomains:
        catalogDomains.length,
      matchingDomains:
        domains.length,
      source: SOURCE,
      sourceType:
        "internship-catalog",
      catalogScope:
        "active-internships",
      domainManagement:
        "main-admin",
      domainManagementReadOnly:
        true,
      supportsMCQ: true,
      supportsMcq: true,
      supportsMCQAssessments: true,
      supportsMcqAssessments: true,
      mcqSupported: true,
      assessmentType: "mcq",
      assessmentFormat: "mcq",
      supportedAssessmentTypes: [
        "mcq",
      ],
      hasEligibleDomains:
        domains.length > 0,
      canManageAssessments:
        viewerPermissions.canManageAssessments,
      canManageConfiguration:
        viewerPermissions.canManageConfiguration,
      catalogCreationEligible:
        viewerPermissions.canManageAssessments &&
        domains.length > 0,
      configurationEligibilityVerified:
        false,
      capabilities,
      features:
        capabilities,
      supportedFeatures:
        capabilities,
      ...getWeeklyPolicy(),
      assessmentPolicy,
      configuration:
        assessmentPolicy,
      securityPolicy: {
        ...WEEKLY_ASSESSMENT_SECURITY_POLICY,
      },
      plans,
      internshipPlans:
        plans,
      planCodes: [
        ...WEEKLY_ASSESSMENT_PLAN_CODES,
      ],
      availablePlanCodes,
      eligiblePlanCodes:
        availablePlanCodes,
      statistics,
      stats:
        statistics,
      filteredStatistics,
      filters:
        serializeFilters(
          filters,
        ),
      permissions:
        administrator.effectivePermissions,
      viewerPermissions,
      viewer: {
        id:
          administrator.id,
        adminId:
          administrator.adminId,
        identifier:
          administrator.identifier,
        role:
          administrator.adminRole,
        mainAdminApproved:
          administrator.mainAdminApproved,
        permissions:
          administrator.effectivePermissions,
      },
      diagnostics: {
        scannedRecords:
          diagnostics.scannedRecords,
        eligibleRecords:
          diagnostics.eligibleRecords,
        excludedRecords:
          diagnostics.scannedRecords -
          diagnostics.eligibleRecords,
        invalidDomainRecords:
          diagnostics.invalidDomainRecords,
        invalidPlanRecords:
          diagnostics.invalidPlanRecords,
        incompatiblePlanRecords:
          diagnostics.incompatiblePlanRecords,
      },
      warnings,
      generatedAt,
      serverTime:
        generatedAt,
    };

    return json(
      requestId,
      {
        success: true,
        message:
          domains.length > 0
            ? "Active assessment domains loaded successfully from Main Admin internship records."
            : "No eligible assessment domains match the current filters.",
        supportsMCQ: true,
        supportsMcq: true,
        mcqSupported: true,
        capabilities,
        domains,
        total:
          domains.length,
        plans,
        data,
        requestId,
      },
    );
  } catch (error) {
    return handleError(
      error,
      requestId,
    );
  }
}

function methodNotAllowed(): NextResponse {
  const requestId =
    randomUUID();

  const response = failure(
    requestId,
    "Assessment domains are read-only and managed through the Main Admin internship catalog.",
    "METHOD_NOT_ALLOWED",
    405,
  );

  response.headers.set(
    "Allow",
    "GET, OPTIONS",
  );

  return response;
}

export async function POST(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PUT(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function PATCH(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed();
}

export async function HEAD(): Promise<NextResponse> {
  return secure(
    new NextResponse(null, {
      status: 405,
      headers: {
        Allow: "GET, OPTIONS",
      },
    }),
    randomUUID(),
  );
}

export async function OPTIONS(): Promise<NextResponse> {
  return secure(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: "GET, OPTIONS",
      },
    }),
    randomUUID(),
  );
}