import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/db";
import Payment, { PAYMENT_PLAN_CONFIG, hasVerifiedPaymentEvidence, type IPayment } from "@/models/Payment";
import Student from "@/models/Student";
import {
  requireStudentAdminPermissions,
  createStudentAdminAuthErrorResponse,
  isStudentAdminAuthError,
} from "@/lib/student-admin-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const MAX_PAGE = 10000;
const QUERY_TIMEOUT = 15000;
const CURRENCY = "INR";
const REQUIRED_PERMISSIONS = [
  "payments",
  "reviewVerifiedPayments",
] as const;
const PLAN_CONFIG = {
  ONE_MONTH: { ...PAYMENT_PLAN_CONFIG.ONE_MONTH, durationMonths: 1, currency: CURRENCY },
  THREE_MONTHS: { ...PAYMENT_PLAN_CONFIG.THREE_MONTHS, durationMonths: 3, currency: CURRENCY },
  SIX_MONTHS: { ...PAYMENT_PLAN_CONFIG.SIX_MONTHS, durationMonths: 6, currency: CURRENCY },
} as const;
type PlanCode = keyof typeof PLAN_CONFIG;
type DataRecord = Record<string, unknown>;
type QueryFilter = Record<string, unknown>;
const STATUS_ALIASES = {
  success: [
    "success",
    "successful",
    "paid",
    "captured",
    "completed",
    "verified",
  ],
  pending: [
    "pending",
    "created",
    "initiated",
    "unpaid",
    "awaiting_payment",
  ],
  failed: ["failed", "failure", "declined"],
  refunded: ["refunded", "fully_refunded"],
  partially_refunded: [
    "partially_refunded",
    "partial_refund",
  ],
  expired: ["expired", "timeout", "timed_out"],
  cancelled: ["cancelled", "canceled"],
  processing: [
    "processing",
    "authorized",
    "verification_pending",
  ],
  unknown: [],
} as const;
type PaymentStatus = keyof typeof STATUS_ALIASES;
const PLAN_ALIASES: Record<
  PlanCode,
  readonly string[]
> = {
  ONE_MONTH: [
    "ONE_MONTH",
    "one_month",
    "1_month",
    "1 month",
    "1 Month",
    "1 Month Internship",
    "1M",
    "30_days",
    "30 days",
    "30 Days",
  ],
  THREE_MONTHS: [
    "THREE_MONTHS",
    "three_months",
    "3_months",
    "3 months",
    "3 Months",
    "3 Months Internship",
    "3M",
    "90_days",
    "90 days",
    "90 Days",
  ],
  SIX_MONTHS: [
    "SIX_MONTHS",
    "six_months",
    "6_months",
    "6 months",
    "6 Months",
    "6 Months Internship",
    "6M",
    "180_days",
    "180 days",
    "180 Days",
  ],
};
const RECONCILIATION_STATUSES = [
  "required",
  "pending",
  "processing",
  "mismatch",
  "failed",
] as const;
const PAYMENT_PROJECTION = [
  "_id",
  "studentObjectId",
  "studentName",
  "studentId",
  "applicationId",
  "email",
  "internship",
  "internshipDomain",
  "domain",
  "internshipId",
  "planCode",
  "planName",
  "planDurationDays",
  "internshipPlanCode",
  "internshipPlan",
  "durationDays",
  "durationMonths",
  "internshipDurationDays",
  "internshipDurationMonths",
  "amount",
  "amountInPaise",
  "currency",
  "status",
  "paymentStatus",
  "method",
  "provider",
  "paymentId",
  "orderId",
  "razorpayPaymentId",
  "razorpayOrderId",
  "paymentAttempts.paymentId",
  "paymentAttempts.status",
  "paymentAttempts.amount",
  "paymentAttempts.amountInPaise",
  "paymentAttempts.currency",
  "paymentAttempts.capturedAt",
  "attemptGroupId",
  "checkoutClosure",
  "checkoutClosedAt",
  "reconciledAt",
  "reconciledBy",
  "adminReviewReason",
  "verificationStatus",
  "verificationSource",
  "paymentVerificationSource",
  "verifiedAt",
  "paymentVerifiedAt",
  "gatewayOrderStatus",
  "gatewayPaymentStatus",
  "gatewayOrderCreatedAt",
  "gatewayPaymentCapturedAt",
  "providerStatus",
  "razorpayStatus",
  "capturedAt",
  "completedAt",
  "paymentCompletedAt",
  "checkoutExpiresAt",
  "selectionWindowExpiresAt",
  "orderExpiresAt",
  "expiresAt",
  "expiredAt",
  "failedAt",
  "failureCode",
  "refundId",
  "refundStatus",
  "refundedAt",
  "refundedAmount",
  "refundedAmountInPaise",
  "totalRefundedAmount",
  "totalRefundedAmountInPaise",
  "reconciliationRequired",
  "paymentReconciliationRequired",
  "reconciliationStatus",
  "adminReviewStatus",
  "adminReviewedAt",
  "adminReviewedBy",
  "receiptId",
  "receiptEmailStatus",
  "receiptEmailSentAt",
  "createdAt",
  "updatedAt",
  "archivedAt",
].join(" ");
const STUDENT_PROJECTION = [
  "_id",
  "studentId",
  "applicationId",
  "dashboardStudentId",
  "internId",
  "fullName",
  "email",
  "internshipTrack",
  "internshipDomain",
  "selectedInternshipDomain",
  "internshipPlan",
  "internshipPlanCode",
  "internshipDurationDays",
  "internshipDurationMonths",
  "internshipStatus",
  "applicationStatus",
  "adminApprovalStatus",
  "assessmentStatus",
  "resultStatus",
  "paymentStatus",
  "paymentAmount",
  "paymentCurrency",
  "paymentCompletedAt",
  "paymentVerifiedAt",
  "razorpayPaymentId",
  "razorpayOrderId",
  "studentOpsApprovalStatus",
  "studentOpsStatus",
  "studentOpsApprovedAt",
  "dashboardStatus",
  "dashboardLoginEnabled",
  "internshipStartedAt",
  "internshipEndsAt",
].join(" ");
const ALLOWED_QUERY_PARAMETERS = new Set([
  "page",
  "limit",
  "search",
  "status",
  "paymentStatus",
  "planCode",
  "internshipPlanCode",
  "plan",
  "internshipPlan",
  "domain",
  "internshipDomain",
  "internship",
  "currency",
  "from",
  "to",
  "startDate",
  "endDate",
  "sort",
  "reconciliation",
]);
type PaymentQuery = {
  page: number;
  limit: number;
  search: string;
  status: PaymentStatus | "all";
  planCode: PlanCode | "all";
  domain: string;
  currency: "INR" | "ALL";
  from: Date | null;
  to: Date | null;
  sort: string;
  reconciliation: "all" | "required" | "clear";
};
class RouteError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(
    status: number,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "RouteError";
    this.status = status;
    this.code = code;
  }
}
function asRecord(value: unknown): DataRecord {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
    ? (value as DataRecord)
    : {};
}
function cleanString(
  value: unknown,
  maximum = 300,
): string {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maximum);
}
function identifier(value: unknown): string {
  if (typeof value === "string") {
    return cleanString(value, 150);
  }
  if (
    value &&
    typeof value === "object" &&
    typeof value.toString === "function"
  ) {
    const result = value.toString();
    return result === "[object Object]"
      ? ""
      : cleanString(result, 150);
  }
  return "";
}
function firstString(...values: unknown[]): string {
  for (const value of values) {
    const result = cleanString(value);
    if (result) {
      return result;
    }
  }
  return "";
}
function normalizeKey(value: unknown): string {
  return cleanString(value, 150)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}
function normalizeEmail(value: unknown): string {
  return cleanString(value, 254).toLowerCase();
}
function validEmail(value: string): boolean {
  return (
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function numberValue(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }
  if (
    typeof value === "string" &&
    !/^\d+(?:\.\d+)?$/.test(value.trim())
  ) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) &&
    number >= 0 &&
    number <= Number.MAX_SAFE_INTEGER
    ? number
    : null;
}
function integerValue(
  value: unknown,
): number | null {
  const number = numberValue(value);
  return number !== null &&
    Number.isSafeInteger(number)
    ? number
    : null;
}
function dateValue(value: unknown): Date | null {
  if (
    !(value instanceof Date) &&
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }
  const date =
    value instanceof Date
      ? value
      : new Date(value);
  return Number.isFinite(date.getTime())
    ? date
    : null;
}
function isoDate(
  ...values: unknown[]
): string | null {
  for (const value of values) {
    const date = dateValue(value);
    if (date) {
      return date.toISOString();
    }
  }
  return null;
}
function validPastDate(
  value: unknown,
  now: number,
): boolean {
  const date = dateValue(value);
  return Boolean(
    date &&
      date.getTime() > 0 &&
      date.getTime() <= now,
  );
}
function normalizeStatus(
  value: unknown,
): PaymentStatus {
  const key = normalizeKey(value);
  for (const status of Object.keys(
    STATUS_ALIASES,
  ) as PaymentStatus[]) {
    const aliases: readonly string[] =
      STATUS_ALIASES[status];
    if (aliases.includes(key)) {
      return status;
    }
  }
  return "unknown";
}
function normalizePlan(
  value: unknown,
): PlanCode | null {
  const key = normalizeKey(value);
  for (const code of Object.keys(
    PLAN_CONFIG,
  ) as PlanCode[]) {
    if (
      normalizeKey(code) === key ||
      PLAN_ALIASES[code].some(
        (alias) => normalizeKey(alias) === key,
      )
    ) {
      return code;
    }
  }
  return null;
}
function resolvePlan(
  payment: DataRecord,
): PlanCode | null {
  return (
    normalizePlan(payment.planCode) ||
    normalizePlan(payment.internshipPlanCode) ||
    normalizePlan(payment.internshipPlan) ||
    normalizePlan(payment.planName)
  );
}
function rupeesToPaise(
  value: unknown,
): number | null {
  const amount = numberValue(value);
  if (amount === null) {
    return null;
  }
  const converted = amount * 100;
  const rounded = Math.round(converted);
  if (
    !Number.isSafeInteger(rounded) ||
    Math.abs(converted - rounded) > 0.000001
  ) {
    return null;
  }
  return rounded;
}
function resolveMoney(
  rupees: unknown,
  paise: unknown,
  defaultZero = false,
): number | null {
  const hasRupees =
    rupees !== undefined && rupees !== null;
  const hasPaise =
    paise !== undefined && paise !== null;
  const converted = rupeesToPaise(rupees);
  const explicit = integerValue(paise);
  if (
    (hasRupees && converted === null) ||
    (hasPaise && explicit === null)
  ) {
    return null;
  }
  if (
    converted !== null &&
    explicit !== null &&
    converted !== explicit
  ) {
    return null;
  }
  return (
    explicit ??
    converted ??
    (defaultZero ? 0 : null)
  );
}
function resolveAmountInPaise(
  payment: DataRecord,
): number | null {
  return resolveMoney(
    payment.amount,
    payment.amountInPaise,
  );
}
function resolveRefundInPaise(
  payment: DataRecord,
): number | null {
  return resolveMoney(
    payment.totalRefundedAmount ??
      payment.refundedAmount,
    payment.totalRefundedAmountInPaise ??
      payment.refundedAmountInPaise,
    true,
  );
}
function secure(
  response: NextResponse,
  requestId: string,
): NextResponse {
  const headers: Record<string, string> = {
    "Cache-Control":
      "private, no-store, no-cache, must-revalidate, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
    "Surrogate-Control": "no-store",
    Pragma: "no-cache",
    Expires: "0",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Request-ID": requestId,
  };
  for (const [key, value] of Object.entries(
    headers,
  )) {
    response.headers.set(key, value);
  }
  const existingVary =
    response.headers.get("Vary") || "";
  if (existingVary.trim() !== "*") {
    const values = new Map<string, string>();
    for (const value of [
      ...existingVary.split(","),
      "Cookie",
      "Origin",
      "Sec-Fetch-Site",
    ]) {
      const normalized = value.trim();
      if (normalized) {
        values.set(
          normalized.toLowerCase(),
          normalized,
        );
      }
    }
    response.headers.set(
      "Vary",
      Array.from(values.values()).join(", "),
    );
  }
  return response;
}
function json(
  requestId: string,
  body: unknown,
  status = 200,
): NextResponse {
  return secure(
    NextResponse.json(body, { status }),
    requestId,
  );
}
function failure(
  requestId: string,
  status: number,
  code: string,
  message: string,
): NextResponse {
  const response = json(
    requestId,
    {
      success: false,
      code,
      message,
      requiresLogin: status === 401,
      retryable:
        status === 429 || status >= 500,
      requestId,
    },
    status,
  );
  if (status === 503) {
    response.headers.set("Retry-After", "5");
  }
  return response;
}
function assertRequestContext(
  request: NextRequest,
): void {
  const fetchSite = request.headers
    .get("sec-fetch-site")
    ?.toLowerCase();
  if (fetchSite === "cross-site") {
    throw new RouteError(
      403,
      "CROSS_SITE_REQUEST_DENIED",
      "Cross-site access to payment records is not permitted.",
    );
  }
}
function positiveInteger(
  value: string | null,
  fallback: number,
  maximum: number,
  field: string,
): number {
  if (value === null) {
    return fallback;
  }
  if (!/^\d+$/.test(value)) {
    throw new RouteError(
      400,
      "INVALID_PAGINATION",
      `${field} must be a positive integer.`,
    );
  }
  const result = Number(value);
  if (
    !Number.isSafeInteger(result) ||
    result < 1 ||
    result > maximum
  ) {
    throw new RouteError(
      400,
      "INVALID_PAGINATION",
      `${field} must be between 1 and ${maximum}.`,
    );
  }
  return result;
}
function parseDateFilter(
  value: string | null,
  field: string,
  endOfDay = false,
): Date | null {
  if (!value) {
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new RouteError(
      400,
      "INVALID_DATE",
      `${field} must use YYYY-MM-DD format.`,
    );
  }
  const date = new Date(
    `${value}T00:00:00.000Z`,
  );
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new RouteError(
      400,
      "INVALID_DATE",
      `${field} is invalid.`,
    );
  }
  if (endOfDay) {
    date.setUTCHours(23, 59, 59, 999);
  }
  return date;
}
function readAlias(
  params: URLSearchParams,
  names: readonly string[],
): string | null {
  const values = names
    .map((name) => params.get(name))
    .filter(
      (value): value is string =>
        value !== null,
    );
  if (
    new Set(
      values.map((value) =>
        value.trim().toLowerCase(),
      ),
    ).size > 1
  ) {
    throw new RouteError(
      400,
      "CONFLICTING_QUERY_PARAMETERS",
      `Conflicting values were supplied for ${names[0]}.`,
    );
  }
  return values[0] ?? null;
}
function parseQuery(
  request: NextRequest,
): PaymentQuery {
  const params = request.nextUrl.searchParams;
  if (request.nextUrl.search.length > 4096) {
    throw new RouteError(
      400,
      "QUERY_TOO_LONG",
      "The request query is too long.",
    );
  }
  for (const key of params.keys()) {
    if (!ALLOWED_QUERY_PARAMETERS.has(key)) {
      throw new RouteError(
        400,
        "UNSUPPORTED_QUERY_PARAMETER",
        `Unsupported query parameter: ${cleanString(key, 80)}.`,
      );
    }
    if (params.getAll(key).length !== 1) {
      throw new RouteError(
        400,
        "DUPLICATE_QUERY_PARAMETER",
        `Duplicate query parameter: ${key}.`,
      );
    }
  }
  const page = positiveInteger(
    params.get("page"),
    1,
    MAX_PAGE,
    "page",
  );
  const limit = positiveInteger(
    params.get("limit"),
    DEFAULT_LIMIT,
    MAX_LIMIT,
    "limit",
  );
  const rawSearch = params.get("search") || "";
  if (rawSearch.length > 120) {
    throw new RouteError(
      400,
      "INVALID_SEARCH",
      "Search cannot exceed 120 characters.",
    );
  }
  const rawStatus = normalizeKey(
    readAlias(params, [
      "status",
      "paymentStatus",
    ]) || "all",
  );
  const status =
    rawStatus === "all"
      ? "all"
      : normalizeStatus(rawStatus);
  if (
    status === "unknown" &&
    rawStatus !== "unknown"
  ) {
    throw new RouteError(
      400,
      "INVALID_PAYMENT_STATUS",
      "The requested payment status is invalid.",
    );
  }
  const rawPlan =
    readAlias(params, [
      "planCode",
      "internshipPlanCode",
      "plan",
      "internshipPlan",
    ]) || "all";
  const planCode =
    rawPlan.toLowerCase() === "all"
      ? "all"
      : normalizePlan(rawPlan);
  if (!planCode) {
    throw new RouteError(
      400,
      "INVALID_PLAN",
      "Select a valid internship plan.",
    );
  }
  const rawDomain =
    readAlias(params, [
      "domain",
      "internshipDomain",
      "internship",
    ]) || "";
  if (rawDomain.length > 150) {
    throw new RouteError(
      400,
      "INVALID_DOMAIN",
      "The internship domain is invalid.",
    );
  }
  const domain =
    rawDomain.toLowerCase() === "all"
      ? ""
      : cleanString(rawDomain, 150);
  const currency = (
    params.get("currency") || "all"
  ).toUpperCase();
  if (
    currency !== "ALL" &&
    currency !== CURRENCY
  ) {
    throw new RouteError(
      400,
      "INVALID_CURRENCY",
      "Only INR payment filtering is supported.",
    );
  }
  const from = parseDateFilter(
    readAlias(params, ["from", "startDate"]),
    "from",
  );
  const to = parseDateFilter(
    readAlias(params, ["to", "endDate"]),
    "to",
    true,
  );
  if (
    from &&
    to &&
    from.getTime() > to.getTime()
  ) {
    throw new RouteError(
      400,
      "INVALID_DATE_RANGE",
      "The start date cannot be after the end date.",
    );
  }
  const sort = normalizeKey(
    params.get("sort") || "newest",
  );
  if (
    ![
      "newest",
      "oldest",
      "amount_high",
      "amount_low",
      "amount_desc",
      "amount_asc",
    ].includes(sort)
  ) {
    throw new RouteError(
      400,
      "INVALID_SORT",
      "The requested sorting option is invalid.",
    );
  }
  const reconciliation = normalizeKey(
    params.get("reconciliation") || "all",
  );
  if (
    reconciliation !== "all" &&
    reconciliation !== "required" &&
    reconciliation !== "clear"
  ) {
    throw new RouteError(
      400,
      "INVALID_RECONCILIATION_FILTER",
      "The reconciliation filter is invalid.",
    );
  }
  return {
    page,
    limit,
    search: cleanString(rawSearch, 120),
    status,
    planCode,
    domain,
    currency,
    from,
    to,
    sort,
    reconciliation,
  };
}
function buildPaymentFilter(
  query: PaymentQuery,
  includeStatus = true,
): QueryFilter {
  const conditions: QueryFilter[] = [
    { archivedAt: null },
  ];
  if (
    includeStatus &&
    query.status !== "all"
  ) {
    if (query.status === "unknown") {
      conditions.push({
        status: {
          $nin: Object.values(
            STATUS_ALIASES,
          ).flat(),
        },
      });
    } else {
      conditions.push({
        status: {
          $in: STATUS_ALIASES[query.status],
        },
      });
    }
  }
  if (query.search) {
    const regex = new RegExp(
      escapeRegex(query.search),
      "i",
    );
    conditions.push({
      $or: [
        { studentName: regex },
        { studentId: regex },
        { applicationId: regex },
        { email: regex },
        { paymentId: regex },
        { orderId: regex },
        { internship: regex },
        { planCode: regex },
        { planName: regex },
        { method: regex },
      ],
    });
  }
  if (query.planCode !== "all") {
    conditions.push({
      $or: [
        {
          planCode: {
            $in: PLAN_ALIASES[query.planCode],
          },
        },
        {
          planName: {
            $in: PLAN_ALIASES[query.planCode],
          },
        },
      ],
    });
  }
  if (query.domain) {
    conditions.push({
      internship: new RegExp(
        `^${escapeRegex(query.domain)}$`,
        "i",
      ),
    });
  }
  if (query.currency !== "ALL") {
    conditions.push({
      currency: query.currency,
    });
  }
  if (query.from || query.to) {
    const range: QueryFilter = {};
    if (query.from) {
      range.$gte = query.from;
    }
    if (query.to) {
      range.$lte = query.to;
    }
    conditions.push({
      createdAt: range,
    });
  }
  if (query.reconciliation === "required") {
    conditions.push({
      $or: [
        { reconciliationRequired: true },
          { paymentReconciliationRequired: true },
        {
          reconciliationStatus: {
            $in: RECONCILIATION_STATUSES,
          },
        },
      ],
    });
  }
  if (query.reconciliation === "clear") {
    conditions.push({
      reconciliationRequired: {
        $ne: true,
      },
      paymentReconciliationRequired: { $ne: true },
      reconciliationStatus: {
        $nin: RECONCILIATION_STATUSES,
      },
    });
  }
  return {
    $and: conditions,
  };
}
function buildSort(
  sort: string,
): Record<string, 1 | -1> {
  switch (sort) {
    case "oldest":
      return {
        createdAt: 1,
        _id: 1,
      };
    case "amount_high":
    case "amount_desc":
      return {
        amount: -1,
        createdAt: -1,
        _id: -1,
      };
    case "amount_low":
    case "amount_asc":
      return {
        amount: 1,
        createdAt: -1,
        _id: -1,
      };
    default:
      return {
        createdAt: -1,
        _id: -1,
      };
  }
}
function inspectPayment(
  payment: DataRecord,
  now: number,
) {
  const status = normalizeStatus(payment.status);
  const planCode = resolvePlan(payment);
  const plan = planCode
    ? PLAN_CONFIG[planCode]
    : null;
  const amountInPaise =
    resolveAmountInPaise(payment);
  const refundInPaise =
    resolveRefundInPaise(payment);
  const currency = cleanString(
    payment.currency,
    10,
  ).toUpperCase();
  const paymentId = firstString(
    payment.paymentId,
    payment.razorpayPaymentId,
  );
  const orderId = firstString(
    payment.orderId,
    payment.razorpayOrderId,
  );
  const verificationSource = normalizeKey(
    firstString(
      payment.verificationSource,
      payment.paymentVerificationSource,
    ),
  );
  const gatewayPaymentStatus = normalizeKey(
    payment.gatewayPaymentStatus,
  );
  const gatewayOrderStatus = normalizeKey(
    payment.gatewayOrderStatus,
  );
  const verifiedAt = isoDate(
    payment.verifiedAt,
    payment.paymentVerifiedAt,
  );
  const capturedAt = isoDate(
    payment.gatewayPaymentCapturedAt,
    payment.capturedAt,
  );
  const attempts = Array.isArray(
    payment.paymentAttempts,
  )
    ? payment.paymentAttempts.map(asRecord)
    : [];
  const capturedAttempts = attempts.filter(
    (attempt) =>
      [
        "captured",
        "refunded",
        "partially_refunded",
      ].includes(normalizeKey(attempt.status)),
  );
  const matchingAttempts =
    capturedAttempts.filter(
      (attempt) =>
        cleanString(attempt.paymentId) ===
          paymentId &&
        resolveMoney(
          attempt.amount,
          attempt.amountInPaise,
        ) === amountInPaise &&
        cleanString(
          attempt.currency,
        ).toUpperCase() === CURRENCY &&
        validPastDate(
          attempt.capturedAt,
          now,
        ),
    );
  const reasons = new Set<string>();
  const financiallyCompleted = [
    "success",
    "refunded",
    "partially_refunded",
  ].includes(status);
  const validReferences =
    /^pay_[A-Za-z0-9]+$/.test(paymentId) &&
    /^order_[A-Za-z0-9]+$/.test(orderId);
  const trustedSource = [
    "razorpay_checkout",
    "razorpay_webhook",
    "admin_reconciliation",
  ].includes(verificationSource);
  const adminReviewValid =
    verificationSource !==
      "admin_reconciliation" ||
    (
      normalizeKey(
        payment.adminReviewStatus,
      ) === "approved" &&
      Boolean(
        identifier(payment.adminReviewedBy),
      ) &&
      validPastDate(
        payment.adminReviewedAt,
        now,
      )
    );
  const gatewayStatusValid =
    gatewayOrderStatus === "paid" &&
    (
      gatewayPaymentStatus === "captured" ||
      (
        status !== "success" &&
        gatewayPaymentStatus === "refunded"
      )
    );
  const verifiedDate = dateValue(verifiedAt);
  const capturedDate = dateValue(capturedAt);
  const chronologicalEvidence =
    verifiedDate !== null &&
    capturedDate !== null &&
    capturedDate.getTime() <=
      verifiedDate.getTime();
  const providerVerified =
    validReferences &&
    trustedSource &&
    adminReviewValid &&
    gatewayStatusValid &&
    validPastDate(verifiedAt, now) &&
    validPastDate(capturedAt, now) &&
    chronologicalEvidence &&
    capturedAttempts.length === 1 &&
    matchingAttempts.length === 1 &&
    dateValue(matchingAttempts[0]?.capturedAt)?.getTime() === capturedDate?.getTime() &&
    validPastDate(payment.gatewayOrderCreatedAt, now) &&
    dateValue(payment.gatewayOrderCreatedAt)!.getTime() <= capturedDate!.getTime() &&
    (status !== "success" || hasVerifiedPaymentEvidence(payment as unknown as IPayment));
  if (!plan) {
    reasons.add("PLAN_NOT_RECORDED");
  }
  if (
    amountInPaise === null ||
    amountInPaise <= 0
  ) {
    reasons.add("INVALID_PAYMENT_AMOUNT");
  }
  if (
    plan &&
    amountInPaise !== plan.amountInPaise
  ) {
    reasons.add("PLAN_AMOUNT_MISMATCH");
  }
  if (currency !== CURRENCY) {
    reasons.add("CURRENCY_MISMATCH");
  }
  const storedDurationDays =
    integerValue(payment.planDurationDays) ??
    integerValue(payment.durationDays) ??
    integerValue(payment.internshipDurationDays);
  const storedDurationMonths =
    integerValue(payment.durationMonths) ??
    integerValue(
      payment.internshipDurationMonths,
    );
  if (
    plan &&
    (
      storedDurationDays !== plan.durationDays ||
      (
        storedDurationMonths !== null &&
        storedDurationMonths !==
          plan.durationMonths
      )
    )
  ) {
    reasons.add("PLAN_DURATION_MISMATCH");
  }
  if (
    financiallyCompleted &&
    !providerVerified
  ) {
    reasons.add(
      "PROVIDER_VERIFICATION_REQUIRED",
    );
  }
  if (
    capturedAttempts.length > 1
  ) {
    reasons.add(
      "MULTIPLE_CAPTURED_PAYMENT_ATTEMPTS",
    );
  }
  if (
    !financiallyCompleted &&
    (
      capturedAttempts.length > 0 ||
      gatewayPaymentStatus === "captured"
    )
  ) {
    reasons.add(
      "CAPTURED_PAYMENT_STATUS_MISMATCH",
    );
  }
  if (
    refundInPaise === null ||
    (
      amountInPaise !== null &&
      refundInPaise > amountInPaise
    )
  ) {
    reasons.add("INVALID_REFUND_AMOUNT");
  }
  if (
    status === "success" &&
    refundInPaise !== 0
  ) {
    reasons.add("REFUND_STATUS_MISMATCH");
  }
  if (
    status === "refunded" &&
    (
      refundInPaise === null ||
      refundInPaise <= 0 ||
      refundInPaise !== amountInPaise
    )
  ) {
    reasons.add("REFUND_STATUS_MISMATCH");
  }
  if (
    status === "partially_refunded" &&
    (
      refundInPaise === null ||
      amountInPaise === null ||
      refundInPaise <= 0 ||
      refundInPaise >= amountInPaise
    )
  ) {
    reasons.add("REFUND_STATUS_MISMATCH");
  }
  if (
    refundInPaise !== null &&
    refundInPaise > 0 &&
    (
      !/^rfnd_[A-Za-z0-9]{1,80}$/.test(identifier(payment.refundId)) ||
      !validPastDate(payment.refundedAt, now) ||
      ![
        "processed",
        "completed",
        "refunded",
      ].includes(
        normalizeKey(payment.refundStatus),
      )
    )
  ) {
    reasons.add("REFUND_EVIDENCE_REQUIRED");
  }
  const ledgerReconciliationRequired =
    payment.reconciliationRequired === true ||
    payment.paymentReconciliationRequired ===
      true ||
    (
      RECONCILIATION_STATUSES as readonly string[]
    ).includes(
      normalizeKey(payment.reconciliationStatus),
    );
  if (ledgerReconciliationRequired) {
    reasons.add(
      "LEDGER_RECONCILIATION_REQUIRED",
    );
  }
  if (
    normalizeKey(
      payment.adminReviewStatus,
    ) === "rejected"
  ) {
    reasons.add("ADMIN_REVIEW_REJECTED");
  }
  if (status === "unknown") {
    reasons.add("UNKNOWN_PAYMENT_STATUS");
  }
  const reconciliationRequired =
    reasons.size > 0;
  const financiallyRecognized =
    financiallyCompleted &&
    providerVerified &&
    !reconciliationRequired;
  const verified =
    status === "success" &&
    financiallyRecognized &&
    refundInPaise === 0;
  const grossInPaise =
    financiallyRecognized
      ? amountInPaise ?? 0
      : 0;
  const recognizedRefundInPaise =
    financiallyRecognized
      ? refundInPaise ?? 0
      : 0;
  const netInPaise =
    grossInPaise -
    recognizedRefundInPaise;
  const expiresAt = isoDate(
    payment.checkoutExpiresAt,
    payment.orderExpiresAt,
    payment.expiresAt,
  );
  const expiryDate = dateValue(expiresAt);
  const checkoutExpired =
    (
      status === "pending" ||
      status === "processing"
    ) &&
    expiryDate !== null &&
    expiryDate.getTime() <= now;
  return {
    status,
    planCode,
    plan,
    storedDurationDays,
    amountInPaise,
    refundInPaise,
    currency,
    paymentId,
    orderId,
    verificationSource,
    gatewayPaymentStatus,
    gatewayOrderStatus,
    verifiedAt,
    capturedAt,
    providerVerified,
    verified,
    financiallyRecognized,
    reconciliationRequired,
    ledgerReconciliationRequired,
    reconciliationReasons: Array.from(reasons),
    grossInPaise,
    recognizedRefundInPaise,
    netInPaise,
    expiresAt,
    checkoutExpired,
  };
}
async function loadStudentRecords(
  payments: DataRecord[],
): Promise<Map<string, DataRecord>> {
  const studentIds = new Set<string>();
  const applicationIds = new Set<string>();
  const objectIds = new Set<string>();
  for (const payment of payments) {
    const studentId = identifier(
      payment.studentId,
    );
    const objectId = identifier(
      payment.studentObjectId,
    );
    const applicationId = identifier(
      payment.applicationId,
    );
    if (studentId) {
      studentIds.add(studentId);
      studentIds.add(studentId.toUpperCase());
      if (/^[a-fA-F0-9]{24}$/.test(studentId)) {
        objectIds.add(studentId);
      }
    }
    if (
      /^[a-fA-F0-9]{24}$/.test(objectId)
    ) {
      objectIds.add(objectId);
    }
    if (applicationId) {
      applicationIds.add(applicationId);
    }
  }
  const conditions: QueryFilter[] = [];
  if (studentIds.size) {
    conditions.push({
      studentId: {
        $in: Array.from(studentIds),
      },
    });
  }
  if (objectIds.size) {
    conditions.push({
      _id: {
        $in: Array.from(objectIds),
      },
    });
  }
  if (applicationIds.size) {
    conditions.push({
      applicationId: {
        $in: Array.from(applicationIds),
      },
    });
  }
  if (!conditions.length) {
    return new Map();
  }
  const records = await Student.find({
    $or: conditions,
  } as never)
    .select(STUDENT_PROJECTION)
    .maxTimeMS(QUERY_TIMEOUT)
    .lean()
    .exec();
  const students = new Map<
    string,
    DataRecord
  >();
  const ambiguous = new Set<string>();
  function register(
    key: string,
    student: DataRecord,
  ): void {
    if (ambiguous.has(key)) {
      return;
    }
    const previous = students.get(key);
    if (
      previous &&
      identifier(previous._id) !==
        identifier(student._id)
    ) {
      students.delete(key);
      ambiguous.add(key);
      return;
    }
    students.set(key, student);
  }
  for (
    const student of records as unknown as DataRecord[]
  ) {
    const objectId = identifier(student._id);
    const studentId = identifier(
      student.studentId,
    ).toUpperCase();
    const applicationId = identifier(
      student.applicationId,
    );
    if (objectId) {
      register(
        `object:${objectId}`,
        student,
      );
    }
    if (studentId) {
      register(
        `student:${studentId}`,
        student,
      );
    }
    if (applicationId) {
      register(
        `application:${applicationId}`,
        student,
      );
    }
  }
  return students;
}
function findStudent(
  payment: DataRecord,
  students: Map<string, DataRecord>,
): DataRecord | undefined {
  const studentId = identifier(
    payment.studentId,
  );
  const objectId = identifier(
    payment.studentObjectId,
  );
  const applicationId = identifier(
    payment.applicationId,
  );
  const email = normalizeEmail(payment.email);
  const candidates: DataRecord[] = [];
  if (studentId) {
    const student =
      students.get(
        `student:${studentId.toUpperCase()}`,
      ) ||
      students.get(`object:${studentId}`);
    if (!student) {
      return undefined;
    }
    candidates.push(student);
  }
  if (objectId) {
    const student = students.get(
      `object:${objectId}`,
    );
    if (!student) {
      return undefined;
    }
    candidates.push(student);
  }
  if (applicationId) {
    const student = students.get(
      `application:${applicationId}`,
    );
    if (!student) {
      return undefined;
    }
    candidates.push(student);
  }
  if (!candidates.length) {
    return undefined;
  }
  const student = candidates[0];
  if (
    candidates.some(
      (candidate) =>
        identifier(candidate._id) !==
        identifier(student._id),
    )
  ) {
    return undefined;
  }
  if (
    !validEmail(email) ||
    normalizeEmail(student.email) !== email
  ) {
    return undefined;
  }
  return student;
}
function serializePayment(
  payment: DataRecord,
  student: DataRecord | undefined,
  now: number,
): DataRecord {
  const inspected = inspectPayment(
    payment,
    now,
  );
  const {
    status,
    planCode,
    plan,
    amountInPaise,
    refundInPaise,
    currency,
    paymentId,
    orderId,
  } = inspected;
  const reasons = new Set(
    inspected.reconciliationReasons,
  );
  const studentPlanCode =
    normalizePlan(
      student?.internshipPlanCode,
    ) ||
    normalizePlan(student?.internshipPlan);
  const domain = firstString(
    payment.internship,
    payment.internshipDomain,
    payment.domain,
  );
  const studentDomain = firstString(
    student?.selectedInternshipDomain,
    student?.internshipDomain,
    student?.internshipTrack,
  );
  const matchesStudentPayment =
    Boolean(student) &&
    Boolean(paymentId) &&
    Boolean(orderId) &&
    cleanString(student?.razorpayPaymentId) ===
      paymentId &&
    cleanString(student?.razorpayOrderId) ===
      orderId;
  if (!student) {
    reasons.add("STUDENT_RECORD_NOT_LINKED");
  }
  if (
    status === "success" &&
    student &&
    !matchesStudentPayment
  ) {
    reasons.add(
      "STUDENT_PAYMENT_REFERENCE_MISMATCH",
    );
  }
  if (
    matchesStudentPayment &&
    studentPlanCode !== planCode
  ) {
    reasons.add("STUDENT_PLAN_MISMATCH");
  }
  if (
    matchesStudentPayment &&
    (
      !domain ||
      !studentDomain ||
      domain.toLowerCase() !==
        studentDomain.toLowerCase()
    )
  ) {
    reasons.add("STUDENT_DOMAIN_MISMATCH");
  }
  if (
    matchesStudentPayment &&
    plan &&
    integerValue(
      student?.internshipDurationDays,
    ) !== plan.durationDays
  ) {
    reasons.add(
      "STUDENT_DURATION_MISMATCH",
    );
  }
  if (
    matchesStudentPayment &&
    (
      rupeesToPaise(
        student?.paymentAmount,
      ) !== amountInPaise ||
      cleanString(
        student?.paymentCurrency,
      ).toUpperCase() !== CURRENCY
    )
  ) {
    reasons.add(
      "STUDENT_PAYMENT_AMOUNT_MISMATCH",
    );
  }
  const reconciliationRequired =
    reasons.size > 0;
  const verified =
    inspected.verified &&
    !reconciliationRequired;
  const paymentCompletedAt =
    inspected.providerVerified
      ? inspected.capturedAt
      : null;
  const fullName = firstString(
    payment.studentName,
    student?.fullName,
    "Student",
  );
  const studentId = firstString(
    identifier(payment.studentId),
    identifier(student?.studentId),
  );
  const internId = firstString(
    student?.dashboardStudentId,
    student?.internId,
  );
  const amount =
    amountInPaise === null
      ? null
      : amountInPaise / 100;
  const refundedAmount =
    refundInPaise === null
      ? null
      : refundInPaise / 100;
  const mainAdminApproved =
    normalizeKey(
      student?.adminApprovalStatus,
    ) === "approved";
  const assessmentPassed =
    normalizeKey(
      student?.assessmentStatus,
    ) === "passed" ||
    normalizeKey(
      student?.resultStatus,
    ) === "passed";
  const operationsApprovalStatus =
    normalizeKey(
      student?.studentOpsApprovalStatus,
    );
  const paymentReviewEligible =
      normalizeStatus(student?.paymentStatus) === "success" &&
    verified &&
    matchesStudentPayment &&
    Boolean(planCode) &&
    mainAdminApproved &&
    assessmentPassed &&
    operationsApprovalStatus === "pending";
  return {
    id: identifier(payment._id),
    studentObjectId: identifier(student?._id),
    studentId,
    applicationId: firstString(
      payment.applicationId,
      student?.applicationId,
    ),
    internId,
    dashboardStudentId: internId,
    fullName,
    studentName: fullName,
    email: normalizeEmail(payment.email),
    internship:
      domain || studentDomain || "Internship",
    domain: domain || null,
    internshipDomain: domain || null,
    studentInternshipDomain:
      studentDomain || null,
    planCode,
    internshipPlanCode: planCode,
    internshipPlan:
      planCode ||
      firstString(
        payment.internshipPlan,
        payment.planName,
      ),
    planName: plan?.name ?? null,
    plan,
    studentPlanCode,
    durationDays:
      inspected.storedDurationDays,
    durationMonths:
      plan?.durationMonths ?? null,
    internshipDurationDays:
      inspected.storedDurationDays,
    internshipDurationMonths:
      plan?.durationMonths ?? null,
    expectedDurationDays:
      plan?.durationDays ?? null,
    expectedAmount:
      plan?.amount ?? null,
    expectedAmountInPaise:
      plan?.amountInPaise ?? null,
    amount,
    amountInPaise,
    currency: currency || null,
    status,
    paymentStatus: status,
    rawStatus: cleanString(payment.status, 50),
    method:
      cleanString(payment.method, 80) ||
      "Unknown",
    provider:
      /^pay_[A-Za-z0-9]+$/.test(paymentId)
        ? "razorpay"
        : null,
    paymentId,
    orderId,
    razorpayPaymentId: paymentId,
    razorpayOrderId: orderId,
    providerStatus:
      inspected.gatewayPaymentStatus || null,
    gatewayPaymentStatus:
      inspected.gatewayPaymentStatus || null,
    gatewayOrderStatus:
      inspected.gatewayOrderStatus || null,
    verificationStatus:
      verified ? "verified" : "unverified",
    providerVerified:
      inspected.providerVerified,
    ledgerVerified: inspected.verified,
    paymentVerified: verified,
    verified,
    isVerified: verified,
    verificationSource:
      inspected.verificationSource || null,
    paymentVerificationSource:
      inspected.verificationSource || null,
    verifiedAt: inspected.verifiedAt,
    paymentVerifiedAt: inspected.verifiedAt,
    paymentCompletedAt,
    completedAt: paymentCompletedAt,
    capturedAt: inspected.capturedAt,
    gatewayPaymentCapturedAt:
      inspected.capturedAt,
    createdAt: isoDate(payment.createdAt),
    updatedAt: isoDate(payment.updatedAt),
    expiresAt: inspected.expiresAt,
    checkoutExpiresAt: inspected.expiresAt,
    selectionWindowExpiresAt: isoDate(
      payment.selectionWindowExpiresAt,
    ),
    checkoutExpired: inspected.checkoutExpired,
    expiredAt: isoDate(payment.expiredAt),
    failedAt: isoDate(payment.failedAt),
    failureCode:
      cleanString(payment.failureCode, 100) ||
      null,
    refundedAt: isoDate(payment.refundedAt),
    refundStatus:
      cleanString(payment.refundStatus, 50) ||
      null,
    refundedAmount,
    refundedAmountInPaise: refundInPaise,
    totalRefundedAmount: refundedAmount,
    totalRefundedAmountInPaise:
      refundInPaise,
    netAmount:
      amountInPaise !== null &&
      refundInPaise !== null &&
      refundInPaise <= amountInPaise
        ? (amountInPaise - refundInPaise) / 100
        : null,
    recognizedRevenue:
      inspected.netInPaise / 100,
    reconciliationRequired,
    paymentReconciliationRequired:
      reconciliationRequired,
    ledgerReconciliationRequired:
      inspected.ledgerReconciliationRequired,
    reconciliationStatus:
      reconciliationRequired
        ? "required"
        : "clear",
    reconciliationReasons:
      Array.from(reasons),
    studentLinked: Boolean(student),
    matchesStudentPayment,
    mainAdminApproved,
    assessmentPassed,
    paymentReviewEligible,
    approvalEligible: false,
    approvalAuthority:
      "/api/student-admin/applications",
    studentOpsApprovalStatus:
      operationsApprovalStatus || null,
    studentOpsStatus:
      cleanString(student?.studentOpsStatus, 50) ||
      null,
    studentOpsApprovedAt: isoDate(
      student?.studentOpsApprovedAt,
    ),
    studentPaymentStatus:
      cleanString(student?.paymentStatus, 50) ||
      null,
    internshipStatus:
      cleanString(student?.internshipStatus, 50) ||
      null,
    internshipStartedAt: isoDate(
      student?.internshipStartedAt,
    ),
    internshipEndsAt: isoDate(
      student?.internshipEndsAt,
    ),
    dashboardStatus:
      cleanString(student?.dashboardStatus, 50) ||
      null,
    dashboardLoginEnabled:
      typeof student?.dashboardLoginEnabled ===
      "boolean"
        ? student.dashboardLoginEnabled
        : null,
    receiptId:
      cleanString(payment.receiptId, 150) ||
      null,
    receiptEmailStatus:
      cleanString(payment.receiptEmailStatus, 50) ||
      null,
    receiptEmailSentAt: isoDate(
      payment.receiptEmailSentAt,
    ),
    receiptAvailable: false,
    canModifyPayment: false,
    canManuallyVerifyPayment: false,
    canInitiateRefund: false,
  };
}
function createAccumulator() {
  return {
    total: 0,
    successful: 0,
    verified: 0,
    pending: 0,
    failed: 0,
    refunded: 0,
    partiallyRefunded: 0,
    expired: 0,
    cancelled: 0,
    processing: 0,
    unknown: 0,
    reconciliationRequired: 0,
    expiredCheckouts: 0,
    recognizedPayments: 0,
    grossInPaise: 0,
    refundedInPaise: 0,
    netInPaise: 0,
    unrecognizedAmountInPaise: 0,
  };
}
type Accumulator = ReturnType<
  typeof createAccumulator
>;
function addToSummary(
  accumulator: Accumulator,
  payment: ReturnType<typeof inspectPayment>,
): void {
  accumulator.total += 1;
  switch (payment.status) {
    case "success":
      accumulator.successful += 1;
      break;
    case "pending":
      accumulator.pending += 1;
      break;
    case "failed":
      accumulator.failed += 1;
      break;
    case "refunded":
      accumulator.refunded += 1;
      break;
    case "partially_refunded":
      accumulator.partiallyRefunded += 1;
      break;
    case "expired":
      accumulator.expired += 1;
      break;
    case "cancelled":
      accumulator.cancelled += 1;
      break;
    case "processing":
      accumulator.processing += 1;
      break;
    default:
      accumulator.unknown += 1;
  }
  if (payment.verified) {
    accumulator.verified += 1;
  }
  if (payment.financiallyRecognized) {
    accumulator.recognizedPayments += 1;
  }
  if (payment.reconciliationRequired) {
    accumulator.reconciliationRequired += 1;
  }
  if (payment.checkoutExpired) {
    accumulator.expiredCheckouts += 1;
  }
  accumulator.grossInPaise +=
    payment.grossInPaise;
  accumulator.refundedInPaise +=
    payment.recognizedRefundInPaise;
  accumulator.netInPaise +=
    payment.netInPaise;
  if (
    !payment.financiallyRecognized &&
    [
      "success",
      "refunded",
      "partially_refunded",
    ].includes(payment.status)
  ) {
    accumulator.unrecognizedAmountInPaise +=
      payment.amountInPaise ?? 0;
  }
  for (const value of [
    accumulator.grossInPaise,
    accumulator.refundedInPaise,
    accumulator.netInPaise,
    accumulator.unrecognizedAmountInPaise,
  ]) {
    if (!Number.isSafeInteger(value)) {
      throw new RouteError(
        503,
        "REVENUE_RANGE_EXCEEDED",
        "Payment totals require financial reconciliation.",
      );
    }
  }
}
function finalizeSummary(
  accumulator: Accumulator,
) {
  return {
    ...accumulator,
    totalPayments: accumulator.total,
    successfulPayments:
      accumulator.successful,
    verifiedPayments:
      accumulator.verified,
    pendingPayments:
      accumulator.pending,
    failedPayments:
      accumulator.failed,
    refundedPayments:
      accumulator.refunded,
    revenue:
      accumulator.netInPaise / 100,
    totalRevenue:
      accumulator.netInPaise / 100,
    grossRevenue:
      accumulator.grossInPaise / 100,
    refundedAmount:
      accumulator.refundedInPaise / 100,
    netRevenue:
      accumulator.netInPaise / 100,
    revenueInPaise:
      accumulator.netInPaise,
    grossRevenueInPaise:
      accumulator.grossInPaise,
    refundedAmountInPaise:
      accumulator.refundedInPaise,
    unrecognizedAmount:
      accumulator.unrecognizedAmountInPaise /
      100,
    currency: CURRENCY,
  };
}
async function getPaymentSummary(
  filter: QueryFilter,
  selectedStatus: PaymentStatus | "all",
  now: number,
) {
  const summary = createAccumulator();
  const filtered = createAccumulator();
  const unknownPlan = createAccumulator();
  const plans = new Map<
    PlanCode,
    Accumulator
  >();
  const domains = new Map<
    string,
    {
      domain: string;
      accumulator: Accumulator;
    }
  >();
  for (
    const code of Object.keys(
      PLAN_CONFIG,
    ) as PlanCode[]
  ) {
    plans.set(code, createAccumulator());
  }
  const cursor = Payment.find(filter).setOptions({ strictQuery: false })
    .select(PAYMENT_PROJECTION)
    .maxTimeMS(QUERY_TIMEOUT)
    .lean()
    .cursor({
      batchSize: 250,
    });
  const deadline =
    Date.now() + QUERY_TIMEOUT;
  try {
    for await (const record of cursor) {
      if (Date.now() > deadline) {
        throw new RouteError(
          503,
          "PAYMENT_SUMMARY_TIMEOUT",
          "Payment statistics are temporarily unavailable. Please retry.",
        );
      }
      const payment =
        record as unknown as DataRecord;
      const inspected = inspectPayment(
        payment,
        now,
      );
      addToSummary(summary, inspected);
      if (
        selectedStatus === "all" ||
        selectedStatus === inspected.status
      ) {
        addToSummary(filtered, inspected);
      }
      const planAccumulator =
        inspected.planCode
          ? plans.get(inspected.planCode)
          : undefined;
      addToSummary(
        planAccumulator ?? unknownPlan,
        inspected,
      );
      const domain = firstString(
        payment.internship,
        payment.internshipDomain,
        payment.domain,
        "Unclassified",
      );
      const key = domain.toLowerCase();
      let entry = domains.get(key);
      if (!entry) {
        if (domains.size >= 10000) {
          throw new RouteError(
            503,
            "DOMAIN_SUMMARY_LIMIT_EXCEEDED",
            "Select a narrower reporting period.",
          );
        }
        entry = {
          domain,
          accumulator: createAccumulator(),
        };
        domains.set(key, entry);
      }
      addToSummary(
        entry.accumulator,
        inspected,
      );
    }
  } finally {
    await cursor.close();
  }
  const planStats = (
    Object.keys(PLAN_CONFIG) as PlanCode[]
  ).map((code) => ({
    ...PLAN_CONFIG[code],
    planCode: code,
    ...finalizeSummary(
      plans.get(code) ??
        createAccumulator(),
    ),
  }));
  const domainStats = Array.from(
    domains.values(),
  )
    .map((entry) => ({
      domain: entry.domain,
      internship: entry.domain,
      ...finalizeSummary(
        entry.accumulator,
      ),
    }))
    .sort(
      (a, b) =>
        b.total - a.total ||
        a.domain.localeCompare(b.domain),
    );
  return {
    stats: finalizeSummary(summary),
    filteredStats: finalizeSummary(filtered),
    planStats,
    domainStats,
    unknownPlanStats:
      finalizeSummary(unknownPlan),
  };
}
function normalizeError(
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
      error.status,
      error.code,
      error.message,
    );
  }
  const record = asRecord(error);
  const name = cleanString(
    record.name,
    100,
  );
  const code = record.code;
  if (
    code === 50 ||
    code === 89 ||
    code === 91 ||
    code === 11600 ||
    code === 11602 ||
    [
      "MongoNetworkError",
      "MongoNetworkTimeoutError",
      "MongoServerSelectionError",
      "MongooseServerSelectionError",
      "MongoNotConnectedError",
      "MongoTopologyClosedError",
      "MongoPoolClearedError",
      "MongoWaitQueueTimeoutError",
    ].includes(name)
  ) {
    return failure(
      requestId,
      503,
      "PAYMENTS_TEMPORARILY_UNAVAILABLE",
      "Payment records are temporarily unavailable. Please try again.",
    );
  }
  console.error(
    "[STUDENT_ADMIN_PAYMENTS]",
    {
      requestId,
      errorName: name || "UnknownError",
      errorCode:
        typeof code === "number"
          ? code
          : undefined,
    },
  );
  return failure(
    requestId,
    500,
    "PAYMENTS_FETCH_FAILED",
    "Unable to load Student Operations payment records.",
  );
}
export async function GET(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId = randomUUID();
  try {
    assertRequestContext(request);
    const admin =
      await requireStudentAdminPermissions(
        request,
        REQUIRED_PERMISSIONS,
      );
    const query = parseQuery(request);
    await connectDB();
    const now = Date.now();
    const filter = buildPaymentFilter(
      query,
      true,
    );
    const summaryFilter =
      buildPaymentFilter(query, false);
    const skip =
      (query.page - 1) * query.limit;
    const [
      records,
      total,
      summary,
    ] = await Promise.all([
      Payment.find(filter).setOptions({ strictQuery: false })
        .select(PAYMENT_PROJECTION)
        .sort(buildSort(query.sort))
        .skip(skip)
        .limit(query.limit)
        .maxTimeMS(QUERY_TIMEOUT)
        .lean()
        .exec(),
      Payment.countDocuments(filter).setOptions({ strictQuery: false })
        .maxTimeMS(QUERY_TIMEOUT)
        .exec(),
      getPaymentSummary(
        summaryFilter,
        query.status,
        now,
      ),
    ]);
    const paymentRecords =
      records as unknown as DataRecord[];
    const students =
      await loadStudentRecords(
        paymentRecords,
      );
    const payments = paymentRecords.map(
      (payment) =>
        serializePayment(
          payment,
          findStudent(payment, students),
          now,
        ),
    );
    const confirmedAdmin =
      await requireStudentAdminPermissions(
        request,
        REQUIRED_PERMISSIONS,
      );
    if (
      confirmedAdmin.id !== admin.id
    ) {
      throw new RouteError(
        401,
        "SESSION_IDENTITY_CHANGED",
        "Your administrative session has changed.",
      );
    }
    const totalPages = Math.ceil(
      total / query.limit,
    );
    const effectivePermissions = {
      ...confirmedAdmin.effectivePermissions,
      payments: true,
      reviewVerifiedPayments: true,
      createPayment: false,
      modifyPayment: false,
      deletePayment: false,
      manuallyVerifyPayment: false,
      initiateRefund: false,
    };
    const generatedAt =
      new Date().toISOString();
    return json(
      requestId,
      {
        success: true,
        message:
          "Payment records loaded successfully.",
        data: {
          payments,
          records: payments,
          stats: summary.stats,
          statistics: summary.stats,
          filteredStats:
            summary.filteredStats,
          planStats: summary.planStats,
          planStatistics:
            summary.planStats,
          domainStats:
            summary.domainStats,
          domainStatistics:
            summary.domainStats,
          unknownPlanStats:
            summary.unknownPlanStats,
          total,
          page: query.page,
          limit: query.limit,
          totalPages,
          pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages,
            hasMore:
              query.page < totalPages,
            hasNextPage:
              query.page < totalPages,
            hasPreviousPage:
              query.page > 1,
          },
          viewer: {
            id: confirmedAdmin.id,
            identifier:
              confirmedAdmin.identifier,
            role:
              confirmedAdmin.adminRole,
            adminRole:
              confirmedAdmin.adminRole,
            sessionType: "student-admin",
            effectivePermissions,
          },
          permissions:
            effectivePermissions,
          effectivePermissions,
          capabilities: {
            readPayments: true,
            reviewVerifiedPayments: true,
            planWiseReports: true,
            domainWiseReports: true,
            dateRangeFiltering: true,
            reconciliationFiltering: true,
            verifiedLedgerStatistics: true,
            createPayment: false,
            modifyPayment: false,
            deletePayment: false,
            manualVerification: false,
            initiateRefund: false,
            receiptDownload: false,
            automaticInternshipApproval: false,
          },
          filters: {
            search: query.search,
            status: query.status,
            paymentStatus: query.status,
            plan: query.planCode,
            planCode: query.planCode,
            domain:
              query.domain || "all",
            currency:
              query.currency === "ALL"
                ? "all"
                : query.currency,
            from:
              query.from
                ?.toISOString()
                .slice(0, 10) ?? null,
            to:
              query.to
                ?.toISOString()
                .slice(0, 10) ?? null,
            sort: query.sort,
            reconciliation:
              query.reconciliation,
          },
          availableFilters: {
            statuses: [
              "all",
              ...Object.keys(
                STATUS_ALIASES,
              ),
            ],
            plans:
              Object.values(PLAN_CONFIG),
            domains:
              summary.domainStats.map(
                (entry) => entry.domain,
              ),
            currencies: [CURRENCY],
          },
          internshipPlans:
            Object.values(PLAN_CONFIG),
          planSelectionWindowHours: 72,
          checkoutWindowMinutes: 10,
          currency: CURRENCY,
          amountUnit: "rupees",
          amountInPaiseUnit: "paise",
          statisticsScope:
            "matching_filters_excluding_status",
          statisticsVerificationScope:
            "payment_ledger_only",
          recordVerificationScope:
            "payment_ledger_and_student_identity",
          reconciliationFilterScope:
            "stored_ledger_reconciliation_status",
          revenuePolicy:
            "verified_reconciled_ledger_only",
          paymentAuthority:
            "payment_provider_workflow",
          approvalAuthority:
            "/api/student-admin/applications",
          dateFilterTimezone: "UTC",
          readOnly: true,
          generatedAt,
        },
        requestId,
      },
    );
  } catch (error) {
    return normalizeError(
      error,
      requestId,
    );
  }
}
export async function OPTIONS(): Promise<NextResponse> {
  return secure(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: "GET, HEAD, OPTIONS",
      },
    }),
    randomUUID(),
  );
}
function methodNotAllowed(
  message: string,
): NextResponse {
  const response = failure(
    randomUUID(),
    405,
    "METHOD_NOT_ALLOWED",
    message,
  );
  response.headers.set(
    "Allow",
    "GET, HEAD, OPTIONS",
  );
  return response;
}
export async function POST(): Promise<NextResponse> {
  return methodNotAllowed(
    "Payment creation is restricted to the authorized Razorpay checkout workflow.",
  );
}
export async function PUT(): Promise<NextResponse> {
  return methodNotAllowed(
    "Payment verification is restricted to the authorized payment-provider workflow.",
  );
}
export async function PATCH(): Promise<NextResponse> {
  return methodNotAllowed(
    "Payment records cannot be manually modified through Student Operations.",
  );
}
export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed(
    "Financial ledger records cannot be deleted through Student Operations.",
  );
}