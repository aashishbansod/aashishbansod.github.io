import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import mongoose from "mongoose";

import connectDB from "@/lib/db";
import StudentModel from "@/models/Student";
import ApplicationModel from "@/models/Application";
import Payment, { PAYMENT_PLAN_CONFIG, PAYMENT_FLOW_LIMITS, hasVerifiedPaymentEvidence, type IPayment } from "@/models/Payment";
import { getAssessmentAttemptModel, getVerifiedAssessmentPlanEligibility } from "@/models/AssessmentAttempt";

import { getStudentOperationsModel } from "@/models/StudentOperations";
import { recordVerifiedPayment } from "@/services/student.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const RAZORPAY_API = "https://api.razorpay.com/v1";
const MAX_BODY_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_PAYMENT_ATTEMPTS = 100;
const SELECTION_WINDOW_MS = PAYMENT_FLOW_LIMITS.SELECTION_WINDOW_MS;
const CHECKOUT_WINDOW_MS = PAYMENT_FLOW_LIMITS.CHECKOUT_DURATION_MS;
const CURRENCY = "INR";
const APPLICANT_VALIDITY_MS = 72 * 60 * 60 * 1000;

const PAYMENT_PLANS = Object.freeze({
  ONE_MONTH: Object.freeze({ ...PAYMENT_PLAN_CONFIG.ONE_MONTH, durationMonths: 1, currency: CURRENCY }),
  THREE_MONTHS: Object.freeze({ ...PAYMENT_PLAN_CONFIG.THREE_MONTHS, durationMonths: 3, currency: CURRENCY }),
  SIX_MONTHS: Object.freeze({ ...PAYMENT_PLAN_CONFIG.SIX_MONTHS, durationMonths: 6, currency: CURRENCY }),
});

const SUPPORTED_EVENTS = new Set([
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "order.paid",
  "refund.created",
  "refund.processed",
  "refund.failed",
]);

type PlanCode = keyof typeof PAYMENT_PLANS;

type PaymentPlan = (typeof PAYMENT_PLANS)[PlanCode];

type JsonObject = Record<string, unknown>;

type AttemptStatus =
  | "authorized"
  | "captured"
  | "failed"
  | "pending"
  | "refunded"
  | "unknown";

type PaymentAttempt = {
  paymentId: string;
  status: AttemptStatus;
  amount: number;
  amountInPaise: number;
  currency: string;
  method: string;
  errorCode: string;
  errorDescription: string;
  errorSource: string;
  createdAt: Date;
  authorizedAt: Date | null;
  capturedAt: Date | null;
  failedAt: Date | null;
  refundedAt: Date | null;
  updatedAt: Date;
};

type WebhookContext = {
  requestId: string;
  event: string;
  eventId: string;
  eventCreatedAt: Date | null;
  payload: JsonObject;
};

type PaymentContext = {
  webhook: WebhookContext;
  student: JsonObject;
  ledger: JsonObject;
  studentObjectId: string;
  studentId: string;
  applicationId: string;
  orderId: string;
  paymentId: string;
  planCode: PlanCode;
  plan: PaymentPlan;
  payment: JsonObject;
  order: JsonObject;
  attempt: PaymentAttempt;
};

class WebhookError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(
    code: string,
    statusCode = 500,
  ) {
    super(code);
    this.name = "WebhookError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function ensure(
  condition: unknown,
  code: string,
  statusCode = 500,
): asserts condition {
  if (!condition) {
    throw new WebhookError(
      code,
      statusCode,
    );
  }
}

function asObject(
  value: unknown,
): JsonObject | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  return value as JsonObject;
}

function text(
  value: unknown,
  maxLength = 250,
): string {
  if (typeof value !== "string") {
    return "";
  }

  const result = value.trim();

  if (
    result.length > maxLength ||
    result.includes("\u0000")
  ) {
    return "";
  }

  return result;
}

function statusOf(
  value: unknown,
): string {
  return text(value)
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function numeric(
  value: unknown,
): number | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (
    typeof value === "string" &&
    !value.trim()
  ) {
    return null;
  }

  const result = Number(value);

  return Number.isFinite(result)
    ? result
    : null;
}

function integer(
  value: unknown,
): number | null {
  const result = numeric(value);

  return result !== null &&
    Number.isSafeInteger(result)
    ? result
    : null;
}

function validDate(
  value: unknown,
): Date | null {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  const result =
    value instanceof Date
      ? new Date(value.getTime())
      : new Date(String(value));

  return Number.isFinite(
    result.getTime(),
  )
    ? result
    : null;
}

function gatewayDate(
  value: unknown,
): Date | null {
  const timestamp = integer(value);

  if (
    timestamp === null ||
    timestamp <= 0
  ) {
    return null;
  }

  const result = new Date(
    timestamp * 1000,
  );

  if (
    !Number.isFinite(
      result.getTime(),
    ) ||
    result.getTime() >
      Date.now() + 60_000
  ) {
    return null;
  }

  return result;
}

function normalizePlanCode(
  value: unknown,
): PlanCode | null {
  const normalized = text(value, 60)
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  switch (normalized) {
    case "ONE_MONTH":
    case "1_MONTH":
    case "1_MONTHS":
    case "1M":
      return "ONE_MONTH";

    case "THREE_MONTHS":
    case "3_MONTH":
    case "3_MONTHS":
    case "3M":
      return "THREE_MONTHS";

    case "SIX_MONTHS":
    case "6_MONTH":
    case "6_MONTHS":
    case "6M":
      return "SIX_MONTHS";

    default:
      return null;
  }
}

function getStudentPlan(
  student: JsonObject,
): PlanCode | null {
  return (
    normalizePlanCode(
      student.internshipPlanCode,
    ) ||
    normalizePlanCode(
      student.internshipPlan,
    )
  );
}

function validOrderId(
  value: unknown,
): string {
  const result = text(value, 100);

  return /^order_[A-Za-z0-9]+$/.test(
    result,
  )
    ? result
    : "";
}

function validPaymentId(
  value: unknown,
): string {
  const result = text(value, 100);

  return /^pay_[A-Za-z0-9]+$/.test(
    result,
  )
    ? result
    : "";
}

function validRefundId(
  value: unknown,
): string {
  const result = text(value, 100);

  return /^rfnd_[A-Za-z0-9]+$/.test(
    result,
  )
    ? result
    : "";
}

function getEntity(
  payload: JsonObject,
  name: string,
): JsonObject | null {
  const container = asObject(
    payload[name],
  );

  return asObject(
    container?.entity,
  );
}

function responseHeaders(
  requestId: string,
): Headers {
  return new Headers({
    "Cache-Control":
      "private, no-store, no-cache, max-age=0, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    "X-Request-Id": requestId,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy":
      "same-origin",
    Allow: "POST, OPTIONS",
  });
}

function response(
  requestId: string,
  body: JsonObject,
  status = 200,
): NextResponse {
  return NextResponse.json(
    {
      ...body,
      requestId,
    },
    {
      status,
      headers: responseHeaders(
        requestId,
      ),
    },
  );
}

function acknowledge(
  context: WebhookContext,
  data: JsonObject = {},
): NextResponse {
  return response(
    context.requestId,
    {
      success: true,
      handled: true,
      event: context.event,
      ...data,
    },
  );
}

function handleError(
  requestId: string,
  error: unknown,
): NextResponse {
  if (
    error instanceof WebhookError
  ) {
    if (error.statusCode >= 500) {
      console.error(
        "[RAZORPAY_WEBHOOK]",
        {
          requestId,
          code: error.code,
        },
      );
    }

    return response(
      requestId,
      {
        success: false,
        handled: false,
        code: error.code,
        retryRequired:
          error.statusCode >= 500,
      },
      error.statusCode,
    );
  }

  console.error(
    "[RAZORPAY_WEBHOOK]",
    {
      requestId,
      errorName:
        error instanceof Error
          ? error.name
          : "UnknownError",
    },
  );

  return response(
    requestId,
    {
      success: false,
      handled: false,
      code: "WEBHOOK_INTERNAL_ERROR",
      retryRequired: true,
    },
    500,
  );
}

function validateRequest(
  request: NextRequest,
): void {
  const contentType = (
    request.headers.get(
      "content-type",
    ) || ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();

  ensure(
    contentType === "application/json",
    "INVALID_WEBHOOK_CONTENT_TYPE",
    415,
  );

  const contentLength =
    request.headers.get(
      "content-length",
    );

  if (contentLength !== null) {
    ensure(
      /^\d+$/.test(contentLength),
      "INVALID_CONTENT_LENGTH",
      400,
    );

    ensure(
      Number(contentLength) <=
        MAX_BODY_BYTES,
      "WEBHOOK_PAYLOAD_TOO_LARGE",
      413,
    );
  }

  const encoding = (
    request.headers.get(
      "content-encoding",
    ) || "identity"
  ).toLowerCase();

  ensure(
    encoding === "identity",
    "UNSUPPORTED_CONTENT_ENCODING",
    415,
  );
}

async function readBoundedBody(
  request: NextRequest,
): Promise<Buffer> {
  ensure(
    request.body,
    "WEBHOOK_BODY_EMPTY",
    400,
  );

  const reader =
    request.body.getReader();

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const result =
        await reader.read();

      if (result.done) {
        break;
      }

      if (!result.value) {
        continue;
      }

      totalBytes +=
        result.value.byteLength;

      if (
        totalBytes >
        MAX_BODY_BYTES
      ) {
        await reader
          .cancel()
          .catch(
            () => undefined,
          );

        throw new WebhookError(
          "WEBHOOK_PAYLOAD_TOO_LARGE",
          413,
        );
      }

      chunks.push(
        Buffer.from(
          result.value,
        ),
      );
    }
  } finally {
    reader.releaseLock();
  }

  ensure(
    totalBytes > 0,
    "WEBHOOK_BODY_EMPTY",
    400,
  );

  return Buffer.concat(
    chunks,
    totalBytes,
  );
}

function verifyWebhookSignature(
  rawBody: Buffer,
  receivedSignature: string,
): void {
  const secret =
    process.env
      .RAZORPAY_WEBHOOK_SECRET;

  const previousSecret =
    process.env
      .RAZORPAY_PREVIOUS_WEBHOOK_SECRET;

  ensure(
    secret,
    "WEBHOOK_NOT_CONFIGURED",
    503,
  );

  ensure(
    /^[a-f0-9]{64}$/i.test(
      receivedSignature,
    ),
    "INVALID_WEBHOOK_SIGNATURE",
    401,
  );

  const received = Buffer.from(
    receivedSignature,
    "hex",
  );

  const secrets = [
    secret,
    previousSecret,
  ].filter(
    (value): value is string =>
      Boolean(value),
  );

  let verified = false;

  for (const candidate of secrets) {
    const expected = createHmac(
      "sha256",
      candidate,
    )
      .update(rawBody)
      .digest();

    const matches =
      expected.length ===
        received.length &&
      timingSafeEqual(
        expected,
        received,
      );

    verified =
      matches || verified;
  }

  ensure(
    verified,
    "INVALID_WEBHOOK_SIGNATURE",
    401,
  );
}

async function parseWebhook(
  request: NextRequest,
  requestId: string,
): Promise<WebhookContext> {
  validateRequest(request);

  const signature = text(
    request.headers.get(
      "x-razorpay-signature",
    ),
    64,
  );

  ensure(
    signature,
    "WEBHOOK_SIGNATURE_MISSING",
    401,
  );

  const rawBody =
    await readBoundedBody(
      request,
    );

  verifyWebhookSignature(
    rawBody,
    signature,
  );

  let parsed: unknown;

  try {
    const decoded =
      new TextDecoder(
        "utf-8",
        {
          fatal: true,
        },
      ).decode(rawBody);

    parsed = JSON.parse(
      decoded,
    );
  } catch {
    throw new WebhookError(
      "INVALID_WEBHOOK_JSON",
      400,
    );
  }

  const body = asObject(
    parsed,
  );

  ensure(
    body,
    "INVALID_WEBHOOK_PAYLOAD",
    400,
  );

  const event = text(
    body.event,
    100,
  ).toLowerCase();

  const payload = asObject(
    body.payload,
  );

  ensure(
    event && payload,
    "INVALID_WEBHOOK_EVENT",
    400,
  );

  const expectedAccountId =
    process.env
      .RAZORPAY_ACCOUNT_ID;

  if (expectedAccountId) {
    ensure(
      text(
        body.account_id,
        100,
      ) ===
        expectedAccountId,
      "WEBHOOK_ACCOUNT_MISMATCH",
      403,
    );
  }

  return {
    requestId,
    event,
    eventId: text(
      request.headers.get(
        "x-razorpay-event-id",
      ),
      150,
    ),
    eventCreatedAt:
      gatewayDate(
        body.created_at,
      ),
    payload,
  };
}

function getGatewayCredentials(): {
  keyId: string;
  keySecret: string;
} {
  const keyId = (
    process.env
      .RAZORPAY_KEY_ID ||
    process.env
      .RAZORPAY_KEY ||
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ||
    ""
  ).trim();

  const keySecret = (
    process.env
      .RAZORPAY_KEY_SECRET ||
    process.env
      .RAZORPAY_SECRET ||
    ""
  ).trim();

  ensure(
    keyId && keySecret,
    "RAZORPAY_API_NOT_CONFIGURED",
    503,
  );

  return {
    keyId,
    keySecret,
  };
}

async function razorpayGet(
  path: string,
): Promise<JsonObject> {
  const {
    keyId,
    keySecret,
  } = getGatewayCredentials();

  const controller =
    new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const result = await fetch(
      `${RAZORPAY_API}${path}`,
      {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        signal:
          controller.signal,
        headers: {
          Accept:
            "application/json",
          Authorization:
            `Basic ${Buffer.from(
              `${keyId}:${keySecret}`,
              "utf8",
            ).toString("base64")}`,
        },
      },
    );

    ensure(
      result.ok,
      "RAZORPAY_API_LOOKUP_FAILED",
      503,
    );

    const data = asObject(
      await result.json(),
    );

    ensure(
      data,
      "INVALID_RAZORPAY_RESPONSE",
      502,
    );

    return data;
  } catch (error) {
    if (
      error instanceof
      WebhookError
    ) {
      throw error;
    }

    throw new WebhookError(
      "RAZORPAY_API_UNAVAILABLE",
      503,
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function loadLedger(
  orderId: string,
): Promise<JsonObject> {
  const document =
    await Payment.findOne({
      orderId,
    })
      .maxTimeMS(8000)
      .lean()
      .exec();

  const ledger =
    asObject(document);

  ensure(
    ledger,
    "PAYMENT_LEDGER_NOT_FOUND",
    503,
  );

  return ledger;
}

async function loadStudent(
  ledger: JsonObject,
): Promise<JsonObject> {
  const studentId = text(
    ledger.studentId,
    100,
  );

  const applicationId = text(
    ledger.applicationId,
    120,
  );

  ensure(
    studentId &&
      applicationId,
    "PAYMENT_OWNERSHIP_DATA_MISSING",
    503,
  );

  const identities: JsonObject[] =
    [
      {
        studentId,
      },
    ];

  if (
    /^[a-f0-9]{24}$/i.test(
      studentId,
    )
  ) {
    identities.push({
      _id:
        new mongoose.Types.ObjectId(
          studentId,
        ),
    });
  }

  const documents =
    await StudentModel.find({
      applicationId,
      $or: identities,
    })
      .limit(2)
      .maxTimeMS(8000)
      .lean()
      .exec();

  ensure(
    documents.length === 1,
    "STUDENT_OWNERSHIP_NOT_CONFIRMED",
    503,
  );

  const student = asObject(
    documents[0],
  );

  ensure(
    student,
    "STUDENT_NOT_FOUND",
    503,
  );

  return student;
}

function makePaymentAttempt(
  payment: JsonObject,
  webhook: WebhookContext,
): PaymentAttempt {
  const paymentId =
    validPaymentId(
      payment.id,
    );

  const amountInPaise =
    integer(payment.amount);

  const currency = text(
    payment.currency,
    10,
  ).toUpperCase();

  const createdAt =
    gatewayDate(
      payment.created_at,
    );

  ensure(
    paymentId &&
      amountInPaise !== null &&
      amountInPaise > 0 &&
      currency === CURRENCY &&
      createdAt,
    "INVALID_PAYMENT_ATTEMPT",
    503,
  );

  const gatewayStatus =
    statusOf(
      payment.status,
    );

  let status: AttemptStatus =
    "unknown";

  if (
    gatewayStatus ===
    "refunded"
  ) {
    status = "refunded";
  } else if (
    gatewayStatus ===
      "captured" &&
    payment.captured === true
  ) {
    status = "captured";
  } else if (
    gatewayStatus ===
    "authorized"
  ) {
    status = "authorized";
  } else if (
    gatewayStatus === "failed"
  ) {
    status = "failed";
  } else if (
    [
      "created",
      "pending",
    ].includes(gatewayStatus)
  ) {
    status = "pending";
  }

  const now = new Date();

  const capturedAt =
    gatewayDate(
      payment.captured_at,
    ) ||
    (
      ["payment.captured", "order.paid"].includes(webhook.event)
        ? webhook.eventCreatedAt
        : null
    );

  return {
    paymentId,
    status,
    amount:
      amountInPaise / 100,
    amountInPaise,
    currency,
    method: text(
      payment.method,
      80,
    ),
    errorCode: text(
      payment.error_code,
      120,
    ),
    errorDescription: text(
      payment.error_description,
      500,
    ),
    errorSource: text(
      payment.error_source,
      100,
    ),
    createdAt,
    authorizedAt:
      status === "authorized"
        ? now
        : null,
    capturedAt:
      status === "captured"
        ? capturedAt
        : null,
    failedAt:
      status === "failed"
        ? now
        : null,
    refundedAt:
      status === "refunded"
        ? now
        : null,
    updatedAt: now,
  };
}

async function loadPaymentContext(
  webhook: WebhookContext,
  payment: JsonObject,
): Promise<PaymentContext> {
  const orderId =
    validOrderId(
      payment.order_id,
    );

  const paymentId =
    validPaymentId(
      payment.id,
    );

  ensure(
    orderId && paymentId,
    "INVALID_PAYMENT_IDENTIFIERS",
    503,
  );

  const [
    ledger,
    order,
  ] = await Promise.all([
    loadLedger(orderId),

    razorpayGet(
      `/orders/${encodeURIComponent(
        orderId,
      )}`,
    ),
  ]);

  const student =
    await loadStudent(
      ledger,
    );

  const studentObjectId =
    String(
      student._id ?? "",
    );

  const studentId = text(
    ledger.studentId,
    100,
  );

  const applicationId = text(
    ledger.applicationId,
    120,
  );

  ensure(
    /^[a-f0-9]{24}$/i.test(
      studentObjectId,
    ),
    "INVALID_STUDENT_REFERENCE",
    503,
  );

  const planCode =
    normalizePlanCode(
      ledger.planCode,
    );

  ensure(
    planCode,
    "INVALID_LEDGER_PLAN",
    503,
  );

  const plan =
    PAYMENT_PLANS[planCode];

  const attempt =
    makePaymentAttempt(
      payment,
      webhook,
    );

  return {
    webhook,
    student,
    ledger,
    studentObjectId,
    studentId,
    applicationId,
    orderId,
    paymentId,
    planCode,
    plan,
    payment,
    order,
    attempt,
  };
}

function hasMainAdminApproval(
  student: JsonObject,
): boolean {
  const approvedAt =
    validDate(
      student.adminApprovedAt,
    );

  return (
    statusOf(
      student.applicationStatus,
    ) === "approved" &&
    statusOf(
      student.adminApprovalStatus,
    ) === "approved" &&
    Boolean(
      /^[a-f0-9]{24}$/i.test(String(student.adminApprovedBy ?? "")),
    ) &&
    approvedAt !== null &&
    approvedAt.getTime() <=
      Date.now()
  );
}

function hasPassedAssessment(
  student: JsonObject,
): boolean {
  const score = numeric(
    student.assessmentScore,
  );

  const passingScore =
    numeric(
      student.assessmentPassingScore,
    );

  return (
    statusOf(
      student.assessmentStatus,
    ) === "passed" &&
    statusOf(
      student.resultStatus,
    ) === "passed" &&
    score !== null &&
    passingScore !== null &&
    Number.isInteger(score) &&
    score >= 0 &&
    Number.isInteger(passingScore) &&
    passingScore > 0 &&
    score >= passingScore
  );
}

function getConfigurationConflict(
  context: PaymentContext,
): string {
  const {
    ledger,
    student,
    order,
    payment,
    plan,
    planCode,
    attempt,
  } = context;

  if (
    ledger.archivedAt
  ) {
    return "PAYMENT_LEDGER_ARCHIVED";
  }

  if (
    numeric(ledger.amount) !==
      plan.amount ||
    integer(
      ledger.planDurationDays,
    ) !==
      plan.durationDays ||
    text(
      ledger.currency,
    ).toUpperCase() !==
      CURRENCY
  ) {
    return "LEDGER_PLAN_CONFIGURATION_MISMATCH";
  }

  if (
    attempt.amountInPaise !==
      plan.amountInPaise ||
    attempt.currency !==
      CURRENCY
  ) {
    return "GATEWAY_PAYMENT_AMOUNT_MISMATCH";
  }

  if (
    validOrderId(
      order.id,
    ) !==
      context.orderId ||
    integer(
      order.amount,
    ) !==
      plan.amountInPaise ||
    text(
      order.currency,
    ).toUpperCase() !==
      CURRENCY
  ) {
    return "GATEWAY_ORDER_CONFIGURATION_MISMATCH";
  }

  if (
    validOrderId(
      payment.order_id,
    ) !==
      context.orderId
  ) {
    return "PAYMENT_ORDER_MISMATCH";
  }

  const notes = asObject(
    order.notes,
  );

  if (!notes) {
    return "ORDER_METADATA_MISSING";
  }

  const actualStudentId =
    text(
      student.studentId,
      100,
    ) ||
    context.studentObjectId;

  if (
    text(
      notes.studentId,
      100,
    ) !== actualStudentId ||
    text(
      notes.studentObjectId,
      100,
    ) !==
      context.studentObjectId
  ) {
    return "ORDER_METADATA_OWNERSHIP_MISMATCH";
  }

  const notesApplicationId =
    text(
      notes.applicationId,
      120,
    );

  if (
    notesApplicationId &&
    notesApplicationId !==
      context.applicationId
  ) {
    return "ORDER_APPLICATION_MISMATCH";
  }

  if (normalizePlanCode(notes.internshipPlanCode || notes.internshipPlan || notes.planCode) !== planCode) {
    return "ORDER_PLAN_METADATA_MISMATCH";
  }
  const ledgerInternshipId = String(ledger.internshipId ?? "");
  if (!/^[a-f0-9]{24}$/.test(ledgerInternshipId) || notes.internshipId !== ledgerInternshipId) {
    return "ORDER_INTERNSHIP_METADATA_MISMATCH";
  }
  if (!text(ledger.attemptGroupId, 120) || (notes.attemptGroupId && notes.attemptGroupId !== ledger.attemptGroupId)) {
    return "ORDER_ATTEMPT_GROUP_MISMATCH";
  }
  if (!notesApplicationId || notesApplicationId !== context.applicationId ||
      !text(student.email) || text(ledger.studentId, 100) !== actualStudentId ||
      text(ledger.email).toLowerCase() !== text(student.email).toLowerCase()) {
    return "LEDGER_OWNERSHIP_MISMATCH";
  }

  return "";
}

function isSameStudentPayment(
  context: PaymentContext,
): boolean {
  return (
    statusOf(
      context.student.paymentStatus,
    ) === "paid" &&
    validDate(context.student.paymentVerifiedAt) !== null &&
    validOrderId(
      context.student.razorpayOrderId,
    ) ===
      context.orderId &&
    validPaymentId(
      context.student.razorpayPaymentId,
    ) ===
      context.paymentId
  );
}

function hasVerifiedLedger(
  context: PaymentContext,
): boolean {
  const {
    ledger,
    paymentId,
    plan,
  } = context;
  if (!hasVerifiedPaymentEvidence(ledger as unknown as IPayment)) return false;

  const verifiedAt =
    validDate(
      ledger.verifiedAt,
    );

  return (
    statusOf(
      ledger.status,
    ) === "success" &&
    validPaymentId(
      ledger.paymentId,
    ) === paymentId &&
    ledger.reconciliationRequired !==
      true &&
    !ledger.archivedAt &&
    verifiedAt !== null &&
    verifiedAt.getTime() <=
      Date.now() &&
    numeric(
      ledger.amount,
    ) === plan.amount &&
    statusOf(
      ledger.gatewayOrderStatus,
    ) === "paid" &&
    statusOf(
      ledger.gatewayPaymentStatus,
    ) === "captured" &&
    [
      "razorpay-checkout",
      "razorpay-webhook",
      "admin-reconciliation",
    ].includes(
      statusOf(
        ledger.verificationSource,
      ),
    ) &&
    (
      numeric(
        ledger.totalRefundedAmount,
      ) ?? 0
    ) === 0
  );
}

function getEligibilityConflict(
  context: PaymentContext,
): string {
  const {
    student,
    ledger,
    plan,
    planCode,
    attempt,
    payment,
  } = context;

  if (
    !hasMainAdminApproval(
      student,
    )
  ) {
    return "MAIN_ADMIN_APPROVAL_REQUIRED";
  }

  if (
    !hasPassedAssessment(
      student,
    )
  ) {
    return "ASSESSMENT_NOT_PASSED";
  }

  if (
    student.emailVerified !==
      true &&
    student.isEmailVerified !==
      true
  ) {
    return "STUDENT_EMAIL_NOT_VERIFIED";
  }

  if (
    ledger.reconciliationRequired ===
    true
  ) {
    return (
      text(
        ledger.reconciliationReason,
        500,
      ) ||
      "EXISTING_RECONCILIATION_REQUIRED"
    );
  }

  if (
    statusOf(
      ledger.status,
    ) === "refunded" ||
    statusOf(
      student.paymentStatus,
    ) === "refunded"
  ) {
    return "PAYMENT_ALREADY_REFUNDED";
  }

  if (
    integer(
      payment.amount_refunded,
    ) !== 0 ||
    text(
      payment.refund_status,
    )
  ) {
    return "PAYMENT_REFUND_STATE_CONFLICT";
  }

  if (isSameStudentPayment(context) && hasVerifiedLedger(context)) {
    return "";
  }

  if (
    validOrderId(
      student.razorpayOrderId,
    ) !==
    context.orderId
  ) {
    return "SUPERSEDED_PAYMENT_ORDER";
  }

  if (ledger.checkoutClosure || ledger.checkoutClosedAt || String(student.internshipId ?? "") !== String(ledger.internshipId ?? "") || ["cancelled", "expired", "failed", "superseded", "reconciliation-required"].includes(statusOf(student.checkoutLifecycleStatus))) {
    return "CLOSED_OR_SUPERSEDED_CHECKOUT_CAPTURE";
  }

  if (
    getStudentPlan(
      student,
    ) !== planCode ||
    numeric(
      student.paymentAmount,
    ) !== plan.amount ||
    integer(
      student.internshipDurationMonths,
    ) !==
      plan.durationMonths ||
    integer(
      student.internshipDurationDays,
    ) !==
      plan.durationDays ||
    text(
      student.paymentCurrency,
    ).toUpperCase() !==
      CURRENCY
  ) {
    return "STUDENT_PLAN_CONFIGURATION_MISMATCH";
  }

  if (
    text(
      student.paymentAttemptGroupId,
      120,
    ) !==
    text(
      ledger.attemptGroupId,
      120,
    )
  ) {
    return "STUDENT_ATTEMPT_GROUP_MISMATCH";
  }

  const existingPaymentId =
    validPaymentId(
      student.razorpayPaymentId,
    );

  if (
    existingPaymentId &&
    existingPaymentId !==
      context.paymentId
  ) {
    return "DIFFERENT_STUDENT_PAYMENT_EXISTS";
  }

  if (
    isSameStudentPayment(
      context,
    ) &&
    hasVerifiedLedger(
      context,
    )
  ) {
    return "";
  }

  if (
    student.internshipApplicationAllowed !==
    true
  ) {
    return "INTERNSHIP_APPLICATION_NOT_ALLOWED";
  }

  if (
    ![
      "pending",
      "failed",
    ].includes(
      statusOf(
        student.paymentStatus,
      ),
    )
  ) {
    return "INVALID_STUDENT_PAYMENT_STATE";
  }

  if (
    statusOf(
      student.internshipStatus,
    ) !== "payment-pending"
  ) {
    return "INVALID_INTERNSHIP_PAYMENT_STATE";
  }

  if (
    !["pending", "not-ready"].includes(statusOf(student.studentOpsApprovalStatus)) ||
    student.dashboardLoginEnabled ===
      true
  ) {
    return "STUDENT_OPERATIONS_STATE_CONFLICT";
  }

  if (numeric(student.flowVersion) === 2) {
    if (!/^[a-f0-9]{24}$/i.test(String(student.selectionAttemptId ?? "")) || String(student.selectionAttemptId) !== String(ledger.selectionAttemptId ?? "") || String(student.selectionAssessmentId ?? "") !== String(ledger.selectionAssessmentId ?? "") || text(student.applicantId) !== text(ledger.applicantId)) return "SELECTION_IDENTITY_MISMATCH";
    const issuedAt = validDate(student.credentialsGeneratedAt);
    const expiresAt = validDate(student.credentialsExpiresAt);
    if (!issuedAt || !expiresAt || expiresAt.getTime() - issuedAt.getTime() !== APPLICANT_VALIDITY_MS) {
      return "APPLICANT_CREDENTIAL_WINDOW_INVALID";
    }
    if (!attempt.capturedAt || attempt.createdAt.getTime() < issuedAt.getTime() ||
        attempt.capturedAt.getTime() >= expiresAt.getTime()) {
      return "CAPTURE_OUTSIDE_APPLICANT_VALIDITY";
    }
  }

  const selectionStartedAt =
    validDate(
      student.internshipSelectionWindowStartedAt,
    );

  const selectionDeadline =
    validDate(
      student.internshipSelectionDeadlineAt,
    );

  const checkoutCreatedAt =
    validDate(
      student.razorpayCheckoutCreatedAt,
    );

  const checkoutDeadline =
    validDate(
      student.razorpayCheckoutExpiresAt,
    );

  const ledgerSelectionDeadline =
    validDate(
      ledger.selectionWindowExpiresAt,
    );

  const ledgerCheckoutDeadline =
    validDate(
      ledger.checkoutExpiresAt,
    );

  if (
    !selectionStartedAt ||
    !selectionDeadline ||
    !checkoutCreatedAt ||
    !checkoutDeadline ||
    !ledgerSelectionDeadline ||
    !ledgerCheckoutDeadline
  ) {
    return "PAYMENT_WINDOW_METADATA_MISSING";
  }

  const selectionDuration =
    selectionDeadline.getTime() -
    selectionStartedAt.getTime();

  const checkoutDuration =
    checkoutDeadline.getTime() -
    checkoutCreatedAt.getTime();

  if (
    selectionDuration <= 0 ||
    selectionDuration >
      SELECTION_WINDOW_MS ||
    checkoutDuration <= 0 ||
    checkoutDuration >
      CHECKOUT_WINDOW_MS ||
    checkoutDeadline.getTime() >
      selectionDeadline.getTime() ||
    ledgerSelectionDeadline.getTime() !==
      selectionDeadline.getTime() ||
    ledgerCheckoutDeadline.getTime() !==
      checkoutDeadline.getTime()
  ) {
    return "PAYMENT_WINDOW_CONFIGURATION_INVALID";
  }

  const orderCreatedAt =
    gatewayDate(
      context.order.created_at,
    );

  if (
    !orderCreatedAt ||
    attempt.createdAt.getTime() <
      orderCreatedAt.getTime() ||
    attempt.createdAt.getTime() <
      checkoutCreatedAt.getTime() -
        1000 ||
    attempt.createdAt.getTime() <
      selectionStartedAt.getTime()
  ) {
    return "PAYMENT_TIMESTAMP_MISMATCH";
  }

  if (
    attempt.createdAt.getTime() >=
    selectionDeadline.getTime()
  ) {
    return "SELECTION_WINDOW_EXPIRED";
  }

  if (
    attempt.createdAt.getTime() >=
    checkoutDeadline.getTime()
  ) {
    return "CHECKOUT_WINDOW_EXPIRED";
  }

  if (
    !attempt.capturedAt
  ) {
    throw new WebhookError("CAPTURE_TIMESTAMP_UNAVAILABLE", 503);
  }

  if (
    attempt.capturedAt.getTime() <
    attempt.createdAt.getTime()
  ) {
    return "INVALID_CAPTURE_TIMESTAMP";
  }

  if (
    attempt.capturedAt.getTime() >=
      checkoutDeadline.getTime() ||
    attempt.capturedAt.getTime() >=
      selectionDeadline.getTime()
  ) {
    return "LATE_CAPTURE_REQUIRES_MAIN_ADMIN_REVIEW";
  }

  return "";
}

async function persistAttempt(
  context: PaymentContext,
): Promise<void> {
  const {
    attempt,
    orderId,
    studentId,
    paymentId,
  } = context;

  const conflictingPayment =
    await Payment.findOne({
      orderId: {
        $ne: orderId,
      },
      $or: [
        {
          paymentId,
        },
        {
          "paymentAttempts.paymentId":
            paymentId,
        },
      ],
    })
      .select("_id")
      .maxTimeMS(8000)
      .lean()
      .exec();

  ensure(
    !conflictingPayment,
    "PAYMENT_ID_OWNERSHIP_CONFLICT",
    503,
  );

  const allowedPreviousStatuses =
    attempt.status === "refunded"
      ? [
          "created",
          "pending",
          "unknown",
          "authorized",
          "failed",
          "captured",
        ]
      : attempt.status ===
          "captured"
        ? [
            "created",
            "pending",
            "unknown",
            "authorized",
            "failed",
          ]
        : attempt.status ===
            "failed"
          ? [
              "created",
              "pending",
              "unknown",
              "authorized",
            ]
          : [
              "created",
              "pending",
              "unknown",
            ];

  const updates: JsonObject = {
    "paymentAttempts.$.status":
      attempt.status,
    "paymentAttempts.$.method":
      attempt.method,
    "paymentAttempts.$.errorCode":
      attempt.errorCode,
    "paymentAttempts.$.errorDescription":
      attempt.errorDescription,
    "paymentAttempts.$.errorSource":
      attempt.errorSource,
    "paymentAttempts.$.updatedAt":
      attempt.updatedAt,
  };

  if (attempt.authorizedAt) {
    updates[
      "paymentAttempts.$.authorizedAt"
    ] =
      attempt.authorizedAt;
  }

  if (attempt.capturedAt) {
    updates[
      "paymentAttempts.$.capturedAt"
    ] =
      attempt.capturedAt;
  }

  if (attempt.failedAt) {
    updates[
      "paymentAttempts.$.failedAt"
    ] =
      attempt.failedAt;
  }

  if (attempt.refundedAt) {
    updates[
      "paymentAttempts.$.refundedAt"
    ] =
      attempt.refundedAt;
  }

  const result = await Payment.updateOne(
      {
        orderId,
        studentId,
        paymentAttempts: {
          $elemMatch: {
            paymentId,
            status: {
              $in:
                allowedPreviousStatuses,
            },
          },
        },
      },
      {
        $set: updates,
      },
      {
        runValidators: true,
      },
    ).exec();

  if (
    result.matchedCount === 1
  ) {
    return;
  }

  const insertion =
    await Payment.updateOne(
      {
        orderId,
        studentId,
        "paymentAttempts.paymentId":
          {
            $ne: paymentId,
          },
        [`paymentAttempts.${
          MAX_PAYMENT_ATTEMPTS - 1
        }`]: {
          $exists: false,
        },
      },
      {
        $push: {
          paymentAttempts:
            attempt,
        },
      },
      {
        runValidators: true,
      },
    ).exec();

  if (
    insertion.matchedCount ===
    1
  ) {
    return;
  }

  const existing =
    await Payment.findOne({
      orderId,
      studentId,
      "paymentAttempts.paymentId":
        paymentId,
    })
      .select("_id")
      .maxTimeMS(8000)
      .lean()
      .exec();

  ensure(
    existing,
    "PAYMENT_ATTEMPT_STORAGE_LIMIT",
    503,
  );
}

async function refreshContext(
  context: PaymentContext,
): Promise<void> {
  const ledger =
    await loadLedger(
      context.orderId,
    );

  const student =
    await loadStudent(
      ledger,
    );

  ensure(
    text(
      ledger.studentId,
      100,
    ) ===
      context.studentId &&
    String(
      student._id ?? "",
    ) ===
      context.studentObjectId,
    "PAYMENT_OWNERSHIP_CHANGED",
    503,
  );

  context.ledger = ledger;
  context.student = student;
}

async function suspendOperationsAccess(
  context: PaymentContext,
  reason: string,
  fullRefund = false,
  refundAmount = 0,
  refundId = "",
): Promise<void> {
  const now = new Date();

  const OperationsModel =
    await getStudentOperationsModel();

  const operations =
    await OperationsModel.findOne({
      mainStudentId:
        context.studentObjectId,
      razorpayOrderId:
        context.orderId,
    })
      .select(
        "_id dashboardLoginEnabled dashboardStatus paymentStatus paymentReconciliationRequired",
      )
      .maxTimeMS(8000)
      .lean()
      .exec();

  if (!operations) {
    return;
  }

  const operationUpdates: JsonObject =
    {
      paymentReconciliationRequired:
        true,
      paymentReconciliationReason:
        reason,
      operationsStatus:
        "suspended",
      studentOpsStatus:
        "suspended",
      dashboardStatus:
        "suspended",
      dashboardLoginEnabled:
        false,
      dashboardDeactivatedAt:
        now,
      dashboardDeactivationReason:
        reason,
      learningStatus:
        "paused",
      dashboardSessionsRevokedAt:
        now,
    };

  if (refundAmount > 0) {
    operationUpdates.paymentRefundAmount =
      refundAmount;

    operationUpdates.paymentRefundId =
      refundId;

    operationUpdates.paymentRefundedAt =
      now;
  }

  if (fullRefund) {
    operationUpdates.paymentStatus =
      "refunded";
  }

  await OperationsModel.updateOne(
    {
      _id: operations._id,
      razorpayOrderId:
        context.orderId,
    },
    {
      $set:
        operationUpdates,
    },
    {
      runValidators: true,
    },
  ).exec();
}

async function flagReconciliation(
  context: PaymentContext,
  reason: string,
): Promise<void> {
  const now = new Date();

  const result = await Payment.updateOne(
      {
        orderId:
          context.orderId,
        studentId:
          context.studentId,
      },
      {
        $set: {
          reconciliationRequired:
            true,
          reconciliationStatus:
            "pending",
          reconciliationReason:
            reason,
          reconciliationLastAttemptAt:
            now,
          adminReviewStatus:
            "pending",
          adminReviewReason:
            reason,
        },
      },
      {
        runValidators: true,
      },
    ).exec();

  ensure(
    result.matchedCount === 1,
    "RECONCILIATION_LEDGER_UPDATE_FAILED",
    503,
  );

  await StudentModel.updateOne(
    {
      _id:
        context.studentObjectId,
      razorpayOrderId:
        context.orderId,
    },
    {
      $set: {
        paymentReconciliationRequired: true,
        paymentReconciliationReason: reason,
        dashboardLoginEnabled:
          false,
        dashboardStatus:
          "locked",
        operationsSyncStatus:
          "failed",
        operationsSyncError:
          reason,
      },
    },
    {
      runValidators: true,
    },
  ).exec();

  if (context.attempt.status === "captured" || context.attempt.status === "authorized") {
    await StudentModel.updateOne({
      _id: context.studentObjectId,
      paymentStatus: { $nin: ["paid", "refunded"] },
    }, { $set: { paymentReconciliationRequired: true, paymentReconciliationReason: reason } }, { runValidators: true }).exec();
  }

  await suspendOperationsAccess(
    context,
    reason,
  );
}

async function reconciliationResponse(
  context: PaymentContext,
  reason: string,
): Promise<NextResponse> {
  await flagReconciliation(
    context,
    reason,
  );

  return acknowledge(
    context.webhook,
    {
      code:
        "MAIN_ADMIN_RECONCILIATION_REQUIRED",
      reconciliationRequired:
        true,
      reconciliationReason:
        reason,
      orderId:
        context.orderId,
      paymentId:
        context.paymentId,
      dashboardActivationAllowed:
        false,
    },
  );
}

async function commitVerifiedLedger(
  context: PaymentContext,
): Promise<boolean> {
  if (
    hasVerifiedLedger(
      context,
    )
  ) {
    return true;
  }

  const {
    ledger,
    plan,
    orderId,
    paymentId,
    studentId,
    applicationId,
    attempt,
  } = context;

  if (
    ledger.reconciliationRequired ===
      true ||
    ledger.archivedAt ||
    [
      "success",
      "refunded",
      "expired",
    ].includes(
      statusOf(
        ledger.status,
      ),
    )
  ) {
    return false;
  }

  const otherSuccess = await Payment.findOne({ applicationId, orderId: { $ne: orderId }, status: "success" }).select("_id").lean().exec();
  if (otherSuccess) return false;
  const now = new Date();

  try {
  await Payment.updateOne(
      {
        orderId,
        studentId,
        applicationId,
        internshipId: String(context.student.internshipId ?? ""),
        planCode:
          context.planCode,
        amount:
          plan.amount,
        currency:
          CURRENCY,
        archivedAt:
          null,
        checkoutClosure: { $in: [null, ""] },
        checkoutClosedAt: null,
        reconciliationRequired: {
          $ne: true,
        },
        status: {
          $in: [
            "pending",
            "failed",
          ],
        },
        paymentAttempts: {
          $elemMatch: {
            paymentId,
            status:
              "captured",
            amountInPaise:
              plan.amountInPaise,
          },
        },
        $or: [
          {
            paymentId: "",
          },
          {
            paymentId: null,
          },
          {
            paymentId,
          },
        ],
      },
      {
        $set: {
          status:
            "success",
          paymentId,
          method:
            "Razorpay",
          gatewayOrderStatus:
            "paid",
          gatewayPaymentStatus:
            "captured",
          verifiedAt:
            now,
          verificationSource:
            "razorpay_webhook",
          gatewayPaymentCapturedAt:
            attempt.capturedAt,
          reconciliationRequired:
            false,
          reconciliationStatus:
            "not_required",
          reconciliationReason:
            "",
          receiptEmailStatus:
            "pending",
        },
      },
      {
        runValidators: true,
      },
    ).exec();

  } catch (error) {
    if (asObject(error)?.code !== 11000) throw error;
  }
  await refreshContext(context);
  return hasVerifiedLedger(context);
}

async function syncApplicationPayment(
  context: PaymentContext,
  paymentStatus:
    | "paid"
    | "refunded",
): Promise<void> {
  const {
    plan,
    paymentId,
    applicationId,
  } = context;

  const updates: JsonObject = {
    paymentStatus,
    paymentId,
    planCode:
      context.planCode,
    selectedDuration:
      plan.name,
    durationMonths:
      plan.durationMonths,
    price:
      plan.amount,
    priceInPaise:
      plan.amountInPaise,
    currency:
      CURRENCY,
  };

  if (
    paymentStatus === "paid"
  ) {
    const verifiedAt = validDate(context.ledger.verifiedAt);
    ensure(verifiedAt, "PAYMENT_VERIFICATION_TIMESTAMP_MISSING", 503);
    // Review checks use the capture instant. Verification can happen later.
    const capturedAt = validDate(context.student.paymentCompletedAt);
    ensure(context.student.flowVersion !== 2 || capturedAt, "PAYMENT_CAPTURE_TIMESTAMP_MISSING", 503);
    updates.paymentPaidAt = context.student.flowVersion === 2 ? capturedAt : verifiedAt;
  }

  const result =
    await ApplicationModel.updateOne(
      {
        applicationId,
        ...(paymentStatus ===
        "paid"
          ? {
              paymentStatus: {
                $in: ["not_required", "unpaid", "pending", "failed", "paid"],
              } as never,
              $or: [
                { paymentId: null },
                { paymentId: "" },
                { paymentId },
              ],
            }
          : {
              paymentId,
            }),
      },
      {
        $set: updates,
      },
      {
        runValidators: true,
      },
    ).exec();

  ensure(
    result.matchedCount === 1,
    "APPLICATION_PAYMENT_SYNC_FAILED",
    503,
  );
}

async function handleCapturedPayment(
  context: PaymentContext,
): Promise<NextResponse> {
  const storedAttempts = Array.isArray(context.ledger.paymentAttempts) ? context.ledger.paymentAttempts : [];
  const previousCapture = storedAttempts.map(asObject).find(item => item?.paymentId === context.paymentId && item.status === "captured");
  if (previousCapture) {
    const storedCapture = validDate(previousCapture.capturedAt);
    if (storedCapture && (!context.attempt.capturedAt || storedCapture < context.attempt.capturedAt)) context.attempt.capturedAt = storedCapture;
  }
  if (validPaymentId(context.ledger.paymentId) === context.paymentId) {
    const ledgerCapture = validDate(context.ledger.gatewayPaymentCapturedAt);
    if (ledgerCapture && (!context.attempt.capturedAt || ledgerCapture < context.attempt.capturedAt)) {
      context.attempt.capturedAt = ledgerCapture;
    }
  }
  await persistAttempt(context);
  const configurationConflict = getConfigurationConflict(context);
  if (configurationConflict) return reconciliationResponse(context, configurationConflict);
  if (!context.attempt.capturedAt) return reconciliationResponse(context, "CAPTURE_TIMESTAMP_UNAVAILABLE");
  await refreshContext(context);
  const refreshedConflict = getConfigurationConflict(context);
  if (refreshedConflict) return reconciliationResponse(context, refreshedConflict);

  const existingPaymentId =
    validPaymentId(
      context.ledger.paymentId,
    );

  if (
    existingPaymentId &&
    existingPaymentId !==
      context.paymentId
  ) {
    return reconciliationResponse(
      context,
      "MULTIPLE_CAPTURED_PAYMENTS",
    );
  }

  const attempts =
    Array.isArray(
      context.ledger.paymentAttempts,
    )
      ? context.ledger.paymentAttempts
      : [];

  const capturedPaymentIds =
    new Set<string>();

  for (const value of attempts) {
    const attempt =
      asObject(value);

    if (
      attempt &&
      statusOf(
        attempt.status,
      ) === "captured"
    ) {
      const paymentId =
        validPaymentId(
          attempt.paymentId,
        );

      if (paymentId) {
        capturedPaymentIds.add(
          paymentId,
        );
      }
    }
  }

  if (
    capturedPaymentIds.size > 1
  ) {
    return reconciliationResponse(
      context,
      "MULTIPLE_CAPTURED_PAYMENTS",
    );
  }

  if (
    statusOf(
      context.payment.status,
    ) !== "captured" ||
    context.payment.captured !==
      true
  ) {
    throw new WebhookError(
      "PAYMENT_CAPTURE_NOT_CONFIRMED",
      503,
    );
  }

  if (
    statusOf(
      context.order.status,
    ) !== "paid" ||
    integer(
      context.order.amount_paid,
    ) !==
      context.plan.amountInPaise ||
    integer(
      context.order.amount_due,
    ) !== 0
  ) {
    throw new WebhookError(
      "ORDER_SETTLEMENT_NOT_CONFIRMED",
      503,
    );
  }

  const alreadyVerified = isSameStudentPayment(context) && hasVerifiedLedger(context);
  if (!alreadyVerified) {
    const officialModel = await getAssessmentAttemptModel();
    const officialAttempt = await officialModel.findOne({ studentId: context.studentObjectId, ...(numeric(context.student.flowVersion) === 2 ? { _id: String(context.student.selectionAttemptId ?? "") } : {}) }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
    const officialEligibility = officialAttempt ? getVerifiedAssessmentPlanEligibility(officialAttempt, context.attempt.createdAt) : null;
    const storedDeadline = validDate(context.ledger.selectionWindowExpiresAt);
    const normalizeDomain = (value: unknown) => text(value, 200).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
    const domain = normalizeDomain(context.student.selectionAssessmentDomain) || normalizeDomain(context.student.assessmentDomain) || normalizeDomain(context.student.applicationDomain) || normalizeDomain(context.student.selectedInternshipDomain) || normalizeDomain(context.student.internshipDomain) || normalizeDomain(context.student.selectedDomain) || normalizeDomain(context.student.internshipTrack);
    const assessmentDomains = [context.student.selectionAssessmentDomain, context.student.assessmentDomain, context.student.applicationDomain].map(normalizeDomain).filter(Boolean);
    const domainConflict = assessmentDomains.some(value => value !== domain);
    const selectedDomain = normalizeDomain(context.student.selectedInternshipDomain) || normalizeDomain(context.student.internshipDomain) || normalizeDomain(context.student.selectedDomain) || normalizeDomain(context.student.internshipTrack) || normalizeDomain(context.student.selectedInternship);
    const officialDeadline = officialEligibility?.selectionDeadline?.getTime() ?? 0;
    const credentialDeadline = numeric(context.student.flowVersion) === 2 ? (validDate(context.student.credentialsExpiresAt)?.getTime() ?? 0) : Number.POSITIVE_INFINITY;
    const selectionStart = validDate(context.student.internshipSelectionWindowStartedAt);
    if (!officialAttempt || !officialEligibility?.eligible || !officialEligibility.selectionDeadline || !storedDeadline ||
        officialAttempt.totalScore !== numeric(context.student.assessmentScore) ||
        validDate(context.student.resultDeclaredAt)?.getTime() !== validDate(officialAttempt.resultDeclaredAt)?.getTime() ||
        (!selectionStart || storedDeadline.getTime() <= selectionStart.getTime() || storedDeadline.getTime() > Math.min(officialDeadline, credentialDeadline)) ||
        !domain || domainConflict || normalizeDomain(officialAttempt.domain) !== domain || selectedDomain !== domain ||
        !context.attempt.capturedAt || context.attempt.capturedAt.getTime() >= storedDeadline.getTime()) {
      return reconciliationResponse(context, "OFFICIAL_ASSESSMENT_EVIDENCE_CONFLICT");
    }
  }
  const eligibilityConflict =
    getEligibilityConflict(
      context,
    );

  if (
    eligibilityConflict
  ) {
    return reconciliationResponse(
      context,
      eligibilityConflict,
    );
  }

  const duplicate =
    isSameStudentPayment(
      context,
    ) &&
    hasVerifiedLedger(
      context,
    );

  if (!duplicate) {
    const ledgerCommitted =
      await commitVerifiedLedger(
        context,
      );

    if (
      !ledgerCommitted
    ) {
      return reconciliationResponse(
        context,
        "VERIFIED_LEDGER_COMMIT_CONFLICT",
      );
    }

    await refreshContext(
      context,
    );

    if (
      !isSameStudentPayment(
        context,
      )
    ) {
      const latestConflict = getConfigurationConflict(context) ||
        getEligibilityConflict(
          context,
        );

      if (
        latestConflict
      ) {
        return reconciliationResponse(
          context,
          latestConflict,
        );
      }

      const result =
        await recordVerifiedPayment({
          studentId:
            context.studentObjectId,
          razorpayOrderId:
            context.orderId,
          razorpayPaymentId:
            context.paymentId,
          amount:
            context.plan.amount,
          currency:
            CURRENCY,
        });

      await refreshContext(
        context,
      );

      if (
        !result.success &&
        !isSameStudentPayment(
          context,
        )
      ) {
        throw new WebhookError("STUDENT_PAYMENT_COMMIT_RETRY_REQUIRED", 503);
      }
    }
  }

  await refreshContext(
    context,
  );

  if (
    getConfigurationConflict(context) ||
    !isSameStudentPayment(
      context,
    ) ||
    !hasVerifiedLedger(
      context,
    )
  ) {
    return reconciliationResponse(
      context,
      "FINAL_PAYMENT_STATE_MISMATCH",
    );
  }

  if (
    !hasMainAdminApproval(
      context.student,
    ) ||
    !hasPassedAssessment(
      context.student,
    )
  ) {
    return reconciliationResponse(
      context,
      "FINAL_STUDENT_ELIGIBILITY_MISMATCH",
    );
  }

  await syncApplicationPayment(context, "paid");
  await StudentModel.updateOne({ _id: context.studentObjectId, razorpayOrderId: context.orderId, razorpayPaymentId: context.paymentId, paymentStatus: "paid", studentOpsApprovalStatus: "pending", paymentReviewQueuedAt: null }, { $set: { paymentReviewQueuedAt: new Date() } }, { runValidators: true }).exec();

  if (statusOf(context.student.operationsSyncStatus) !== "synced") {
    const syncResult = await recordVerifiedPayment({
      studentId: context.studentObjectId,
      razorpayOrderId: context.orderId,
      razorpayPaymentId: context.paymentId,
      amount: context.plan.amount,
      currency: CURRENCY,
    });
    await refreshContext(context);
    ensure(syncResult.success && statusOf(context.student.operationsSyncStatus) === "synced" && isSameStudentPayment(context) && hasVerifiedLedger(context), "OPERATIONS_SYNC_RETRY_REQUIRED", 503);
  }

  return acknowledge(
    context.webhook,
    {
      code:
        "PAYMENT_VERIFIED",
      duplicate,
      reconciliationRequired:
        false,
      orderId:
        context.orderId,
      paymentId:
        context.paymentId,
      internshipId: String(context.student.internshipId ?? ""),
      planCode:
        context.planCode,
      amount:
        context.plan.amount,
      amountInPaise:
        context.plan.amountInPaise,
      currency:
        CURRENCY,
      durationMonths:
        context.plan.durationMonths,
      durationDays:
        context.plan.durationDays,
      paymentStatus:
        "paid",
      applicationForwardedToStudentAdmin:
        statusOf(context.student.operationsSyncStatus) === "synced",
      studentOpsApprovalStatus:
        text(
          context.student.studentOpsApprovalStatus,
        ) || "pending",
      studentOpsStatus:
        text(
          context.student.studentOpsStatus,
        ) || "pending-review",
      dashboardStatus:
        text(
          context.student.dashboardStatus,
        ) || "locked",
      dashboardLoginEnabled:
        context.student.dashboardLoginEnabled ===
          true &&
        statusOf(
          context.student.studentOpsApprovalStatus,
        ) === "approved" &&
        statusOf(
          context.student.dashboardStatus,
        ) === "active",
      receiptEmailSent:
        statusOf(
          context.ledger.receiptEmailStatus,
        ) === "sent",
      operationsSyncStatus:
        text(
          context.student.operationsSyncStatus,
        ) || "pending",
    },
  );
}

async function handleNonCapturedPayment(
  context: PaymentContext,
): Promise<NextResponse> {
  if (context.ledger.checkoutClosure || context.ledger.checkoutClosedAt || validOrderId(context.student.razorpayOrderId) !== context.orderId) {
    const conflict = getConfigurationConflict(context);
    if (conflict) throw new WebhookError(conflict, 503);
    await persistAttempt(context);
    if (context.attempt.status === "authorized") return reconciliationResponse(context, "CLOSED_CHECKOUT_AUTHORIZATION");
    return acknowledge(context.webhook, { code: "CLOSED_CHECKOUT_EVENT_RECORDED", ignored: true });
  }
  if (["success", "refunded", "expired"].includes(statusOf(context.ledger.status))) {
    return acknowledge(context.webhook, { ignored: true, code: "FINAL_PAYMENT_STATE_PRESERVED" });
  }
  const conflict =
    getConfigurationConflict(
      context,
    );

  if (conflict) {
    throw new WebhookError(conflict, 503);
  }

  await persistAttempt(
    context,
  );

  await refreshContext(
    context,
  );

  const ledgerStatus =
    statusOf(
      context.ledger.status,
    );

  if (
    [
      "success",
      "refunded",
      "expired",
    ].includes(
      ledgerStatus,
    ) ||
    context.ledger.reconciliationRequired ===
      true
  ) {
    return acknowledge(
      context.webhook,
      {
        ignored: true,
        code:
          "FINAL_PAYMENT_STATE_PRESERVED",
        paymentStatus:
          ledgerStatus,
      },
    );
  }

  const gatewayStatus =
    statusOf(
      context.payment.status,
    );

  if (
    gatewayStatus ===
    "failed"
  ) {
    await Payment.updateOne(
      {
        orderId:
          context.orderId,
        studentId:
          context.studentId,
        status: {
          $in: [
            "pending",
            "failed",
          ],
        },
        reconciliationRequired: {
          $ne: true,
        },
        paymentAttempts: {
          $not: {
            $elemMatch: {
              status: {
                $in: [
                  "captured",
                  "authorized",
                ],
              },
            },
          },
        },
      },
      {
        $set: {
          gatewayPaymentStatus:
            "failed",
          gatewayOrderStatus:
            statusOf(
              context.order.status,
            ),
        },
      },
      {
        runValidators: true,
      },
    ).exec();

    const checkoutDeadline =
      validDate(
        context.ledger.checkoutExpiresAt,
      );

    const selectionDeadline =
      validDate(
        context.ledger.selectionWindowExpiresAt,
      );

    return acknowledge(
      context.webhook,
      {
        code:
          "PAYMENT_ATTEMPT_FAILED",
        orderId:
          context.orderId,
        paymentId:
          context.paymentId,
        paymentStatus:
          ledgerStatus,
        checkoutWindowOpen:
          checkoutDeadline !==
            null &&
          selectionDeadline !==
            null &&
          Date.now() <
            checkoutDeadline.getTime() &&
          Date.now() <
            selectionDeadline.getTime(),
        dashboardActivationAllowed:
          false,
      },
    );
  }

  return acknowledge(
    context.webhook,
    {
      code:
        "PAYMENT_CAPTURE_PENDING",
      orderId:
        context.orderId,
      paymentId:
        context.paymentId,
      gatewayPaymentStatus:
        gatewayStatus,
      dashboardActivationAllowed:
        false,
    },
  );
}

async function fetchProcessedRefundTotal(
  paymentId: string,
  originalAmountInPaise: number,
): Promise<{
  total: number;
  latestRefundId: string;
}> {
  const seen =
    new Set<string>();

  let total = 0;
  let latestRefundId = "";
  let latestCreatedAt = 0;

  const pageSize = 100;

  for (
    let page = 0;
    page < 100;
    page += 1
  ) {
    const result =
      await razorpayGet(
        `/payments/${encodeURIComponent(
          paymentId,
        )}/refunds?count=${pageSize}&skip=${
          page * pageSize
        }`,
      );

    ensure(
      Array.isArray(
        result.items,
      ),
      "INVALID_REFUND_COLLECTION",
      503,
    );

    const items =
      result.items;

    for (
      const item of items
    ) {
      const refund =
        asObject(item);

      ensure(
        refund,
        "INVALID_REFUND_ENTITY",
        503,
      );

      const refundId =
        validRefundId(
          refund.id,
        );

      ensure(
        refundId &&
          validPaymentId(
            refund.payment_id,
          ) === paymentId,
        "REFUND_OWNERSHIP_MISMATCH",
        503,
      );

      if (
        seen.has(refundId)
      ) {
        continue;
      }

      seen.add(refundId);

      if (
        statusOf(
          refund.status,
        ) !== "processed"
      ) {
        continue;
      }

      const amount =
        integer(
          refund.amount,
        );

      ensure(
        amount !== null &&
          amount > 0,
        "INVALID_PROCESSED_REFUND_AMOUNT",
        503,
      );

      total += amount;

      ensure(
        Number.isSafeInteger(
          total,
        ) &&
          total <=
            originalAmountInPaise,
        "REFUND_TOTAL_EXCEEDS_PAYMENT",
        503,
      );

      const createdAt =
        integer(
          refund.created_at,
        ) ?? 0;

      if (
        !latestRefundId ||
        createdAt >=
          latestCreatedAt
      ) {
        latestCreatedAt =
          createdAt;

        latestRefundId =
          refundId;
      }
    }

    if (
      items.length <
      pageSize
    ) {
      return {
        total,
        latestRefundId,
      };
    }
  }

  throw new WebhookError(
    "REFUND_PAGINATION_LIMIT_EXCEEDED",
    503,
  );
}

async function applyRefund(
  context: PaymentContext,
  refundId: string,
  totalRefundedPaise: number,
): Promise<NextResponse> {
  const {
    plan,
    orderId,
    paymentId,
    studentId,
  } = context;

  ensure(
    totalRefundedPaise > 0 &&
      totalRefundedPaise <=
        plan.amountInPaise,
    "INVALID_REFUND_TOTAL",
    503,
  );

  const fullRefund =
    totalRefundedPaise ===
    plan.amountInPaise;

  const reason = fullRefund
    ? "PAYMENT_FULLY_REFUNDED"
    : "PARTIAL_REFUND_REQUIRES_MAIN_ADMIN_REVIEW";

  const now = new Date();

  const previousTotal =
    integer(
      context.ledger.totalRefundedAmountInPaise,
    ) ?? 0;

  ensure(
    totalRefundedPaise >=
      previousTotal,
    "REFUND_TOTAL_REGRESSION",
    503,
  );

  const ledgerPaymentId =
    validPaymentId(
      context.ledger.paymentId,
    );

  if (
    ledgerPaymentId &&
    ledgerPaymentId !==
      paymentId
  ) {
    return reconciliationResponse(
      context,
      "REFUND_FOR_DIFFERENT_PAYMENT_ATTEMPT",
    );
  }

  const updates: JsonObject = {
    totalRefundedAmountInPaise:
      totalRefundedPaise,
    totalRefundedAmount:
      totalRefundedPaise / 100,
    refundId,
    refundStatus:
      "processed",
    reconciliationRequired:
      true,
    reconciliationStatus:
      "pending",
    reconciliationReason:
      reason,
    adminReviewStatus:
      "pending",
    adminReviewReason:
      reason,
  };

  if (
    totalRefundedPaise >
      previousTotal ||
    !context.ledger.refundedAt
  ) {
    updates.refundedAt =
      now;
  }

  if (fullRefund) {
    updates.status =
      "refunded";

    updates.gatewayPaymentStatus =
      "refunded";

    updates.paymentId =
      paymentId;
  }

  const ledgerResult =
    await Payment.updateOne(
      {
        orderId,
        studentId,
        $and: [
          {
            $or: [
              {
                paymentId,
              },
              {
                paymentId:
                  "",
              },
              {
                paymentId:
                  null,
              },
            ],
          },
          {
            $or: [
              {
                totalRefundedAmountInPaise:
                  {
                    $lte:
                      totalRefundedPaise,
                  },
              },
              {
                totalRefundedAmountInPaise:
                  {
                    $exists:
                      false,
                  },
              },
            ],
          },
        ],
      },
      {
        $set: updates,
      },
      {
        runValidators: true,
      },
    ).exec();

  ensure(
    ledgerResult.matchedCount ===
      1,
    "REFUND_LEDGER_UPDATE_CONFLICT",
    503,
  );

  const studentUpdates: JsonObject =
    {
      paymentReconciliationRequired: true,
      paymentReconciliationReason: reason,
      paymentRefundAmount: totalRefundedPaise / 100,
      dashboardLoginEnabled:
        false,
      dashboardStatus:
        "locked",
      operationsSyncStatus:
        "failed",
      operationsSyncError:
        reason,
    };

  if (fullRefund) {
    studentUpdates.paymentStatus =
      "refunded";

    studentUpdates.paymentRefundedAt =
      now;

    studentUpdates.internshipStatus =
      "rejected";

    studentUpdates.studentOpsStatus =
      "suspended";
  }

  const studentResult =
    await StudentModel.updateOne(
      {
        _id:
          context.studentObjectId,
        razorpayOrderId:
          orderId,
        $or: [
          {
            razorpayPaymentId:
              paymentId,
          },
          {
            razorpayPaymentId:
              "",
          },
          {
            razorpayPaymentId:
              null,
          },
        ],
      },
      {
        $set:
          studentUpdates,
      },
      {
        runValidators: true,
      },
    ).exec();

  if (
    studentResult.matchedCount ===
    1
  ) {
    await suspendOperationsAccess(
      context,
      reason,
      fullRefund,
      totalRefundedPaise / 100,
      refundId,
    );

    if (fullRefund) {
      await syncApplicationPayment(
        context,
        "refunded",
      );
    }
  }

  await refreshContext(
    context,
  );

  return acknowledge(
    context.webhook,
    {
      code: fullRefund
        ? "FULL_REFUND_RECORDED"
        : "PARTIAL_REFUND_RECORDED",
      orderId,
      paymentId,
      refundId,
      fullRefund,
      partialRefund:
        !fullRefund,
      refundedAmount:
        totalRefundedPaise /
        100,
      refundedAmountInPaise:
        totalRefundedPaise,
      currency:
        CURRENCY,
      reconciliationRequired:
        true,
      dashboardActivationAllowed:
        false,
    },
  );
}

async function handleRefundEvent(
  webhook: WebhookContext,
): Promise<NextResponse> {
  const refundEntity =
    getEntity(
      webhook.payload,
      "refund",
    );

  ensure(
    refundEntity,
    "REFUND_ENTITY_MISSING",
    400,
  );

  const refundId =
    validRefundId(
      refundEntity.id,
    );

  const paymentId =
    validPaymentId(
      refundEntity.payment_id,
    );

  ensure(
    refundId && paymentId,
    "INVALID_REFUND_IDENTIFIERS",
    400,
  );

  const [
    refund,
    payment,
  ] = await Promise.all([
    razorpayGet(
      `/refunds/${encodeURIComponent(
        refundId,
      )}`,
    ),

    razorpayGet(
      `/payments/${encodeURIComponent(
        paymentId,
      )}`,
    ),
  ]);

  ensure(
    validRefundId(
      refund.id,
    ) === refundId &&
      validPaymentId(
        refund.payment_id,
      ) === paymentId &&
      validPaymentId(
        payment.id,
      ) === paymentId,
    "REFUND_GATEWAY_OWNERSHIP_MISMATCH",
    503,
  );

  const context =
    await loadPaymentContext(
      webhook,
      payment,
    );

  const configurationConflict =
    getConfigurationConflict(
      context,
    );

  if (
    configurationConflict
  ) {
    return reconciliationResponse(
      context,
      configurationConflict,
    );
  }

  const refundStatus =
    statusOf(
      refund.status,
    );

  if (
    refundStatus !==
    "processed"
  ) {
    if (
      refundStatus ===
      "pending"
    ) {
      await flagReconciliation(
        context,
        "REFUND_PROCESSING",
      );
    }

    return acknowledge(
      webhook,
      {
        code:
          "REFUND_STATUS_OBSERVED",
        refundId,
        paymentId,
        refundStatus,
      },
    );
  }

  const refundAmount =
    integer(
      refund.amount,
    );

  ensure(
    refundAmount !== null &&
      refundAmount > 0 &&
      refundAmount <=
        context.plan.amountInPaise,
    "INVALID_REFUND_AMOUNT",
    503,
  );

  const result =
    await fetchProcessedRefundTotal(
      paymentId,
      context.plan.amountInPaise,
    );

  ensure(
    result.total >=
      refundAmount &&
      result.latestRefundId,
    "REFUND_SETTLEMENT_NOT_CONFIRMED",
    503,
  );

  await persistAttempt(
    context,
  );

  await refreshContext(
    context,
  );

  return applyRefund(
    context,
    result.latestRefundId,
    result.total,
  );
}

async function handlePaymentEvent(
  webhook: WebhookContext,
): Promise<NextResponse> {
  const paymentEntity =
    getEntity(
      webhook.payload,
      "payment",
    );

  const orderEntity =
    getEntity(
      webhook.payload,
      "order",
    );

  let paymentId =
    validPaymentId(
      paymentEntity?.id,
    );

  const eventOrderId =
    validOrderId(
      orderEntity?.id,
    ) ||
    validOrderId(
      paymentEntity?.order_id,
    );

  if (
    !paymentId &&
    webhook.event ===
      "order.paid" &&
    eventOrderId
  ) {
    const result =
      await razorpayGet(
        `/orders/${encodeURIComponent(
          eventOrderId,
        )}/payments`,
      );

    ensure(
      Array.isArray(
        result.items,
      ),
      "INVALID_ORDER_PAYMENT_COLLECTION",
      503,
    );

    const capturedPayments =
      result.items
        .map(asObject)
        .filter(
          (
            value,
          ): value is JsonObject =>
            value !== null &&
            statusOf(
              value.status,
            ) ===
              "captured" &&
            value.captured ===
              true,
        );

    ensure(
      capturedPayments.length ===
        1,
      "ORDER_CAPTURED_PAYMENT_AMBIGUOUS",
      503,
    );

    paymentId =
      validPaymentId(
        capturedPayments[0].id,
      );
  }

  ensure(
    paymentId,
    "PAYMENT_ENTITY_MISSING",
    400,
  );

  const payment =
    await razorpayGet(
      `/payments/${encodeURIComponent(
        paymentId,
      )}`,
    );

  ensure(
    validPaymentId(
      payment.id,
    ) === paymentId,
    "GATEWAY_PAYMENT_ID_MISMATCH",
    503,
  );

  if (eventOrderId) {
    ensure(
      validOrderId(
        payment.order_id,
      ) === eventOrderId,
      "EVENT_PAYMENT_ORDER_MISMATCH",
      503,
    );
  }

  const context =
    await loadPaymentContext(
      webhook,
      payment,
    );

  const gatewayStatus =
    statusOf(
      payment.status,
    );

  const refundedAmount =
    integer(
      payment.amount_refunded,
    ) ?? 0;

  if (
    gatewayStatus ===
      "refunded" ||
    refundedAmount > 0
  ) {
    const conflict =
      getConfigurationConflict(
        context,
      );

    if (conflict) {
      return reconciliationResponse(
        context,
        conflict,
      );
    }

    const refunds =
      await fetchProcessedRefundTotal(
        paymentId,
        context.plan.amountInPaise,
      );

    ensure(
      refunds.total > 0 &&
        refunds.latestRefundId,
      "REFUND_SETTLEMENT_NOT_CONFIRMED",
      503,
    );

    await persistAttempt(
      context,
    );

    await refreshContext(
      context,
    );

    return applyRefund(
      context,
      refunds.latestRefundId,
      refunds.total,
    );
  }

  if (
    gatewayStatus ===
      "captured" &&
    payment.captured === true
  ) {
    return handleCapturedPayment(
      context,
    );
  }

  if (
    webhook.event ===
      "payment.captured" ||
    webhook.event ===
      "order.paid"
  ) {
    throw new WebhookError(
      "GATEWAY_CAPTURE_STATE_NOT_READY",
      503,
    );
  }

  return handleNonCapturedPayment(
    context,
  );
}

export async function POST(
  request: NextRequest,
): Promise<NextResponse> {
  const requestId =
    randomUUID();

  try {
    const webhook =
      await parseWebhook(
        request,
        requestId,
      );

    if (
      !SUPPORTED_EVENTS.has(
        webhook.event,
      )
    ) {
      return acknowledge(
        webhook,
        {
          handled: false,
          ignored: true,
          code:
            "UNSUPPORTED_EVENT_IGNORED",
        },
      );
    }

    await connectDB();

    if (
      webhook.event.startsWith(
        "refund.",
      )
    ) {
      return await handleRefundEvent(
        webhook,
      );
    }

    return await handlePaymentEvent(
      webhook,
    );
  } catch (error) {
    return handleError(
      requestId,
      error,
    );
  }
}

function methodNotAllowed(): NextResponse {
  return response(
    randomUUID(),
    {
      success: false,
      code:
        "METHOD_NOT_ALLOWED",
      message:
        "Only POST requests are supported.",
    },
    405,
  );
}

export async function GET(): Promise<NextResponse> {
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
  return new NextResponse(
    null,
    {
      status: 405,
      headers:
        responseHeaders(
          randomUUID(),
        ),
    },
  );
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(
    null,
    {
      status: 204,
      headers:
        responseHeaders(
          randomUUID(),
        ),
    },
  );
}