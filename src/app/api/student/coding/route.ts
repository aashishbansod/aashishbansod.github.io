import { codingPdf, privatePdf } from "@/lib/private-assignment";
import "server-only";

import { executeCodingSource, hasCodingExecutor, prepareBrowserCodingExecution, validateManualCodingSubmission, CodingServiceError } from "@/services/coding.service";

import { NextRequest, NextResponse } from "next/server";

import { randomUUID, createHash } from "node:crypto";

import mongoose from "mongoose";

import connectDB, { connectStudentDB } from "@/lib/db";

import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken, getVerifiedStudentDashboardFromToken } from "@/lib/auth";

import { requireStudentOperationsTrainingAccess, StudentOperationsServiceError } from "@/services/student-operations.service";

import { getStudentTaskPlan, StudentTaskModelError } from "@/models/StudentTask";

import { getCodingQuestionModel } from "@/models/CodingQuestion";

import { getCodingSubmissionModel, SUBMISSION_LANGUAGES } from "@/models/CodingSubmission";

import { getStudentOperationsModel, canStudentOperationsAccessTrainingModule, isStudentOperationsSessionValid } from "@/models/StudentOperations";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

export const revalidate = 0;

export const maxDuration = 60;

const MAX_BODY_BYTES = 786432;

const QUERY_TIMEOUT = 8000;

const DAY_MS = 86400000;

type JsonRecord = Record<string, unknown>;

class RouteError extends Error {

  constructor(

    readonly code: string,

    message: string,

    readonly statusCode = 400,

  ) {

    super(message);

    this.name = "RouteError";

  }

}

function fail(

  code: string,

  message: string,

  statusCode = 400,

): never {

  throw new RouteError(code, message, statusCode);

}

function headers(requestId: string): HeadersInit {

  return {

    "Cache-Control":

      "private, no-store, no-cache, must-revalidate, max-age=0",

    Pragma: "no-cache",

    Expires: "0",

    Vary: "Cookie",

    "X-Content-Type-Options": "nosniff",

    "X-Request-Id": requestId,

    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",

    "Referrer-Policy": "no-referrer",

    "X-Frame-Options": "DENY",

  };

}

function success(

  requestId: string,

  data: unknown,

  status = 200,

) {

  return NextResponse.json(

    {

      success: true,

      data,

      requestId,

      generatedAt: new Date().toISOString(),

    },

    {

      status,

      headers: headers(requestId),

    },

  );

}

function failure(

  requestId: string,

  code: string,

  message: string,

  status: number,

) {

  return NextResponse.json(

    {

      success: false,

      code,

      message,

      requestId,

    },

    {

      status,

      headers: {

        ...headers(requestId),

        ...(status === 503

          ? { "Retry-After": "5" }

          : {}),

      },

    },

  );

}

function record(value: unknown): JsonRecord {

  if (

    !value ||

    typeof value !== "object" ||

    Array.isArray(value)

  ) {

    fail(

      "INVALID_OBJECT",

      "A valid JSON object is required.",

    );

  }

  return value as JsonRecord;

}

function allowedFields(

  value: JsonRecord,

  fields: readonly string[],

) {

  const allowed = new Set(fields);

  for (const key of Object.keys(value)) {

    if (!allowed.has(key)) {

      fail(

        "UNSUPPORTED_FIELD",

        `Unsupported field: ${key}`,

      );

    }

  }

}

function stringValue(

  value: unknown,

  field: string,

  max: number,

  min = 1,

): string {

  if (typeof value !== "string") {

    fail(

      "INVALID_STRING",

      `${field} must be a string.`,

    );

  }

  const result = value.normalize("NFKC").trim();

  if (

    result.length < min ||

    result.length > max ||

    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(

      result,

    )

  ) {

    fail(

      "INVALID_FIELD_LENGTH",

      `${field} contains invalid content or length.`,

    );

  }

  return result;

}

function integer(

  value: unknown,

  field: string,

  min: number,

  max: number,

): number {

  if (

    typeof value !== "number" ||

    !Number.isSafeInteger(value) ||

    value < min ||

    value > max

  ) {

    fail(

      "INVALID_INTEGER",

      `${field} must be an integer between ${min} and ${max}.`,

    );

  }

  return value;

}

function enumValue<T extends string>(

  value: unknown,

  values: readonly T[],

  field: string,

): T {

  if (

    typeof value !== "string" ||

    !values.includes(value as T)

  ) {

    fail(

      "INVALID_ENUM",

      `Invalid ${field}.`,

    );

  }

  return value as T;

}

function dateValue(

  value: unknown,

  field: string,

): Date {

  const date =

    value instanceof Date

      ? value

      : typeof value === "string"

        ? new Date(value)

        : null;

  if (!date || !Number.isFinite(date.getTime())) {

    fail(

      "INVALID_ENROLLMENT_DATE",

      `${field} requires verification.`,

      409,

    );

  }

  return date;

}

function queryInteger(

  params: URLSearchParams,

  field: string,

  fallback: number,

  maximum: number,

) {

  const raw = params.get(field);

  if (raw === null) {

    return fallback;

  }

  if (!/^[1-9]\d*$/.test(raw)) {

    fail(

      "INVALID_QUERY",

      `Invalid ${field}.`,

    );

  }

  return integer(

    Number(raw),

    field,

    1,

    maximum,

  );

}

async function readBody(

  request: NextRequest,

): Promise<JsonRecord> {

  const encoding = request.headers.get("content-encoding");

  if (encoding && encoding.toLowerCase() !== "identity") fail("UNSUPPORTED_CONTENT_ENCODING", "Compressed request bodies are not supported.", 415);

  const contentType =

    request.headers.get("content-type") ?? "";

  if (

    contentType.split(";")[0].trim().toLowerCase() !==

    "application/json"

  ) {

    fail(

      "UNSUPPORTED_CONTENT_TYPE",

      "Content-Type must be application/json.",

      415,

    );

  }

  const declaredLength =

    request.headers.get("content-length");

  if (

    declaredLength !== null &&

    (

      !/^\d+$/.test(declaredLength) ||

      Number(declaredLength) > MAX_BODY_BYTES

    )

  ) {

    fail(

      "BODY_TOO_LARGE",

      "Request body exceeds the permitted size.",

      413,

    );

  }

  if (!request.body) {

    fail(

      "BODY_REQUIRED",

      "Request body is required.",

    );

  }

  const reader = request.body.getReader();

  const chunks: Uint8Array[] = [];

  let total = 0;

  try {

    while (true) {

      const { done, value } =

        await reader.read();

      if (done) {

        break;

      }

      total += value.byteLength;

      if (total > MAX_BODY_BYTES) {

        await reader.cancel().catch(() => undefined);

        fail(

          "BODY_TOO_LARGE",

          "Request body exceeds the permitted size.",

          413,

        );

      }

      chunks.push(value);

    }

  } finally {

    reader.releaseLock();

  }

  if (declaredLength !== null && Number(declaredLength) !== total) fail("INVALID_BODY_LENGTH", "Request body length differs.");

  const bytes = new Uint8Array(total);

  let offset = 0;

  for (const chunk of chunks) {

    bytes.set(chunk, offset);

    offset += chunk.byteLength;

  }

  try {

    return record(

      JSON.parse(

        new TextDecoder("utf-8", {

          fatal: true,

        }).decode(bytes),

      ),

    );

  } catch (error) {

    if (error instanceof RouteError) {

      throw error;

    }

    fail(

      "INVALID_JSON",

      "Request body contains invalid JSON.",

    );

  }

}

async function database() {

  await connectDB();

  const connection = await connectStudentDB();

  if (

    !connection ||

    connection.readyState !== 1

  ) {

    fail(

      "DATABASE_UNAVAILABLE",

      "Student database is unavailable.",

      503,

    );

  }

  return connection;

}

function assertOrigin(request: NextRequest, mutation = false) {

  const site = request.headers.get("sec-fetch-site");

  if (site && site !== "same-origin" && (!(!mutation && site === "none"))) fail("INVALID_ORIGIN", "Request origin rejected.", 403);

  if (!mutation) return;

  const allowed = new Set<string>();

  for (const value of [process.env.APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {

    if (!value) continue;

    try {

      const url = new URL(value);

      if (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:")) allowed.add(url.origin);

    } catch { continue; }

  }

  if (process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)) allowed.add(request.nextUrl.origin);

  const origin = request.headers.get("origin");

  if (!origin || !allowed.has(origin)) fail("INVALID_ORIGIN", "Request origin rejected.", 403);

}

async function authenticate(request: NextRequest) {

  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);

  if (cookies.length !== 1 || !cookies[0].value) fail("UNAUTHORIZED", "Student dashboard login required.", 401);

  const user = verifyAccessToken(cookies[0].value);

  if (!user || user.role !== "student" || user.sessionType !== "student-dashboard" || !/^[a-f0-9]{24}$/i.test(user.sub) || !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(user.identifier) || typeof user.sessionVersion !== "number" || !Number.isSafeInteger(user.sessionVersion) || user.sessionVersion < 0 || user.exp * 1000 <= Date.now()) fail("INVALID_SESSION", "Invalid student dashboard session.", 401);

  const verified = await getVerifiedStudentDashboardFromToken(cookies[0].value);
  if (!verified || verified.id !== user.sub) fail("INVALID_SESSION", "Student dashboard session is no longer valid.", 401);
  return { ...user, sessionVersion: user.sessionVersion };

}

const QUESTION_FIELDS = "_id questionCode title track topic difficulty language planCode durationDays dayNumber points estimatedMinutes problemStatement inputFormat outputFormat constraints sampleInput sampleOutput starterCode tags allowResubmission maxAttempts version publishedAt scheduleScope timeLimitMs memoryLimitMb";

const SUBMISSION_FIELDS = "_id submissionId questionId questionCode questionTitle dayNumber language attemptNumber status evaluationStatus reviewStatus score maxScore scorePercentage submittedAt evaluatedAt passedTestCases failedTestCases totalTestCases questionVersion reviewNotes reviewedAt isLatestAttempt";

function exact(value: string) { return new RegExp("^" + value.trim().split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+") + "$", "i"); }

function objectId(value: unknown) { const id = stringValue(value, "questionId", 24, 24).toLowerCase(); if (!/^[a-f0-9]{24}$/i.test(id)) fail("INVALID_ID", "Invalid question identifier."); return id; }

async function context(session: Awaited<ReturnType<typeof authenticate>>) {

  await database();

  const studentId = session.sub;

  const issuedAt = new Date(session.iat * 1000);

  const access = await requireStudentOperationsTrainingAccess({ mainStudentId: studentId, sessionVersion: session.sessionVersion, issuedAt }, "coding");

  const Operations = await getStudentOperationsModel();

  const rows = await Operations.find({ mainStudentId: studentId }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();

  const now = new Date();

  const operation = rows[0];

  if (rows.length !== 1 || !operation || operation.flowVersion !== 2 || !isStudentOperationsSessionValid(operation, session.sessionVersion, issuedAt, now) || !canStudentOperationsAccessTrainingModule(operation, "coding", now) || operation.dashboardStudentId !== session.identifier) fail("CODING_ACCESS_DENIED", "Coding enrollment requires verification.", 403);

  const plan = getStudentTaskPlan(access.plan.code);

  const startedAt = dateValue(access.internshipStartedAt, "internshipStartedAt");

  const endsAt = dateValue(access.internshipEndsAt, "internshipEndsAt");

  if (!plan || operation.internshipPlanCode !== plan.code || operation.internshipDurationDays !== plan.durationDays || operation.paymentAmount !== plan.amount || dateValue(operation.internshipStartedAt, "start").getTime() !== startedAt.getTime() || dateValue(operation.internshipEndsAt, "end").getTime() !== endsAt.getTime() || endsAt.getTime() - startedAt.getTime() !== plan.durationDays * DAY_MS || now < startedAt || now >= endsAt || session.exp * 1000 > endsAt.getTime() || session.exp * 1000 <= now.getTime()) fail("ENROLLMENT_CHANGED", "Enrollment requires verification.", 409);

  const domain = stringValue(operation.internshipTrack, "internshipDomain", 150);

  const enrollment = { planCode: plan.code, durationDays: plan.durationDays, internshipStartedAt: startedAt, internshipEndsAt: endsAt, domain };

  const identity = { studentId: operation.studentId, fullName: operation.fullName, email: operation.email };

  const currentDay = Math.min(plan.durationDays, Math.floor((now.getTime() - startedAt.getTime()) / DAY_MS) + 1);

  const owner = { mainStudentId: studentId, studentOperationsId: String(operation._id), dashboardStudentId: session.identifier, planCode: plan.code, durationDays: plan.durationDays, submittedAt: { $gte: startedAt, $lt: endsAt } };

  const scope = { track: exact(domain), scheduleScope: "shared" as const, domainKey: domain.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase(), points: 0, allowResubmission: true, maxAttempts: 0, status: "published" as const, publishedAt: { $lte: now, $lt: endsAt }, dayNumber: { $gte: 1, $lte: currentDay } };

  return { enrollment, identity, currentDay, owner, scope, meta: { serverTime: now.toISOString(), plan, domain, currentDay, durationDays: plan.durationDays, internshipStartedAt: startedAt, internshipEndsAt: endsAt, capabilities: { submission: true, immediateExecution: false, browserExecution: true, sharedCurriculum: true, unlimitedResubmissions: true, manualReview: true, automaticEvaluation: false, automaticProgressSynchronization: false } } };

}

async function assertCurrentContext(session: Awaited<ReturnType<typeof authenticate>>, original: Awaited<ReturnType<typeof context>>) {
  const fresh = await context(session);
  if (fresh.owner.studentOperationsId !== original.owner.studentOperationsId || fresh.enrollment.planCode !== original.enrollment.planCode || fresh.enrollment.domain !== original.enrollment.domain || fresh.enrollment.internshipStartedAt.getTime() !== original.enrollment.internshipStartedAt.getTime() || fresh.enrollment.internshipEndsAt.getTime() !== original.enrollment.internshipEndsAt.getTime()) fail("ENROLLMENT_CHANGED", "Enrollment changed. Refresh and retry.", 409);
  return fresh;
}

type CodingDraft = {_id:string; sourceCode:string; input:string; revision:number; updatedAt:Date};
function draftKey(owner:string, questionId:string, version:number, attempt:number){
  return createHash("sha256").update(JSON.stringify([owner,questionId,version,attempt])).digest("hex");
}

function handleError(error: unknown, requestId: string) {

  if (error instanceof CodingServiceError || error instanceof RouteError || error instanceof StudentTaskModelError || error instanceof StudentOperationsServiceError) return failure(requestId, error.code, error.message, error.statusCode);

  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) return failure(requestId, "VALIDATION_FAILED", "Invalid coding data.", 400);

  if (error && typeof error === "object" && "code" in error && error.code === 11000) return failure(requestId, "SUBMISSION_CONFLICT", "Refresh and retry with the same request identifier.", 409);

  console.error("[student/coding]", requestId, error instanceof Error ? error.name : "UnknownError");

  return failure(requestId, "CODING_UNAVAILABLE", "Coding service temporarily unavailable.", 503);

}

export async function GET(request: NextRequest) {

  const requestId = randomUUID();

  try {

    assertOrigin(request);

    const session = await authenticate(request);

    const params = request.nextUrl.searchParams;

    for (const key of params.keys()) if (!["view", "page", "limit", "questionId", "dayNumber"].includes(key) || params.getAll(key).length !== 1) fail("INVALID_QUERY", "Unsupported query parameter.");

    const view = enumValue(params.get("view") ?? "questions", ["questions", "overview", "submissions", "pdf"] as const, "view");

    const page = queryInteger(params, "page", 1, 1000);

    const limit = queryInteger(params, "limit", 20, 50);

    const id = params.has("questionId") ? objectId(params.get("questionId")) : undefined;

    const ctx = await context(session);

    const Questions = await getCodingQuestionModel();

    const Submissions = await getCodingSubmissionModel();

    if (view === "pdf" && !id) fail("INVALID_QUERY","Select a problem.");
    if (id) {
      if (view === "submissions" || params.has("dayNumber")) fail("INVALID_QUERY", "Question detail cannot be combined with these filters.");

      const question = await Questions.findOne({ ...ctx.scope, _id: new mongoose.Types.ObjectId(id) }).select(QUESTION_FIELDS + " +document +testCases").maxTimeMS(QUERY_TIMEOUT).lean().exec();

      if (!question) fail("QUESTION_NOT_FOUND", "Coding question unavailable.", 404);

      if (view === "pdf") {
        const bytes = await codingPdf(Questions.db,question.document);
        if (!bytes) fail("PDF_UNAVAILABLE","Problem PDF unavailable.",404);
        await assertCurrentContext(session,ctx);
        return privatePdf(bytes);
      }
      const submissions = await Submissions.find({ ...ctx.owner, questionId: id }).select(SUBMISSION_FIELDS + " +sourceCode").sort({ attemptNumber: -1 }).limit(50).maxTimeMS(QUERY_TIMEOUT).lean().exec();

      const { document, testCases, ...publicQuestion } = question;
      const latest = submissions[0];
      const draft = !latest || ["rejected","rework"].includes(latest.reviewStatus)
        ? await Questions.db.db!.collection<CodingDraft>("coding_drafts").findOne({
            _id:draftKey(ctx.owner.studentOperationsId,id,question.version,latest?.attemptNumber??0)
          },{maxTimeMS:QUERY_TIMEOUT,projection:{_id:0,sourceCode:1,input:1,revision:1}})
        : null;

      await assertCurrentContext(session, ctx);
      return success(requestId, { ...ctx.meta, draft, question: { ...publicQuestion, remoteExecution:hasCodingExecutor(question.language), document: document ? { fileName: document.fileName, sizeBytes: document.sizeBytes } : null, sampleTestCases: (testCases ?? []).filter(item => item.isHidden === false).map(item => ({ input: item.input, expectedOutput: item.expectedOutput })) }, submissions });

    }

    if (view === "submissions") {

      const [submissions, total] = await Promise.all([Submissions.find(ctx.owner).select(SUBMISSION_FIELDS).sort({ submittedAt: -1, _id: -1 }).skip((page-1)*limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).lean().exec(), Submissions.countDocuments(ctx.owner).maxTimeMS(QUERY_TIMEOUT).exec()]);

      await assertCurrentContext(session, ctx);
      return success(requestId, { ...ctx.meta, submissions, pagination: { page, limit, total, totalPages: Math.ceil(total/limit) } });

    }

    const day = params.has("dayNumber") ? queryInteger(params, "dayNumber", 1, ctx.currentDay) : undefined;

    const filter = { ...ctx.scope, ...(day ? { dayNumber: { $eq: day } } : {}) };

    const [questions, total] = await Promise.all([Questions.find(filter).select(QUESTION_FIELDS).sort({ dayNumber: 1, _id: 1 }).skip((page-1)*limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).lean().exec(), Questions.countDocuments(filter).maxTimeMS(QUERY_TIMEOUT).exec()]);

    await assertCurrentContext(session, ctx);
      return success(requestId, { ...ctx.meta, questions:questions.map(item=>({...item,remoteExecution:hasCodingExecutor(item.language)})), pagination: { page, limit, total, totalPages: Math.ceil(total/limit) } });

  } catch (error) { return handleError(error, requestId); }

}

export async function POST(request: NextRequest) {

  const requestId = randomUUID();

  try {

    assertOrigin(request, true);
    if (request.nextUrl.search) fail("INVALID_QUERY", "Mutation query parameters are not supported.");

    const session = await authenticate(request);

    const studentId = session.sub;

    const body = await readBody(request);

    if (body.action === "save-draft") {
      allowedFields(body,["action","questionId","sourceCode","input","revision","attemptNumber","version"]);
      const id=objectId(body.questionId);
      const {sourceCode,input,revision}=body;
      if(typeof sourceCode!=="string" || sourceCode.includes("\0") || Buffer.byteLength(sourceCode)>100000 ||
        typeof input!=="string" || input.includes("\0") || Buffer.byteLength(input)>20000 ||
        typeof revision!=="number" || !Number.isSafeInteger(revision) || revision<0) fail("INVALID_DRAFT","Invalid draft.");
      const ctx=await context(session);
      const Questions=await getCodingQuestionModel();
      const Submissions=await getCodingSubmissionModel();
      const question=await Questions.findOne({...ctx.scope,_id:new mongoose.Types.ObjectId(id)}).select("version").lean().maxTimeMS(QUERY_TIMEOUT).exec();
      if(!question || body.version!==question.version) fail("QUESTION_UNAVAILABLE","Refresh this problem.",409);
      const prior=await Submissions.findOne({...ctx.owner,questionId:id}).sort({attemptNumber:-1}).select("attemptNumber reviewStatus isLatestAttempt").lean().maxTimeMS(QUERY_TIMEOUT).exec();
      if(body.attemptNumber!==(prior?.attemptNumber??0) || (prior && (!prior.isLatestAttempt || !["rejected","rework"].includes(prior.reviewStatus)))) fail("ATTEMPT_RESTRICTED","This attempt is locked.",409);
      const _id=draftKey(ctx.owner.studentOperationsId,id,question.version,prior?.attemptNumber??0);
      const drafts=Questions.db.db!.collection<CodingDraft>("coding_drafts");
      await assertCurrentContext(session,ctx);
      const changes={sourceCode,input,revision:revision+1,updatedAt:new Date()};
      if(!revision){
        try {await drafts.insertOne({_id,...changes});}
        catch(error){if(error instanceof Error && "code" in error && error.code===11000) fail("DRAFT_CHANGED","A newer draft exists.",409);throw error;}
      } else if(!(await drafts.updateOne({_id,revision},{$set:changes})).matchedCount) fail("DRAFT_CHANGED","A newer draft exists.",409);
      return success(requestId,{revision:changes.revision});
    }
    if (body.action === "run-code") {

      allowedFields(body, ["action", "questionId", "language", "sourceCode", "input"]);

      const id = objectId(body.questionId);

      const language = enumValue(body.language, SUBMISSION_LANGUAGES, "language");

      const sourceCode = body.sourceCode;

      const input = body.input ?? "";

      if (typeof sourceCode !== "string" || !sourceCode.trim() || sourceCode.includes("\0") || Buffer.byteLength(sourceCode, "utf8") > 100000) fail("INVALID_CODE", "Invalid source code or size.");

      if (typeof input !== "string" || input.includes("\0") || Buffer.byteLength(input, "utf8") > 20000) fail("INVALID_INPUT", "Invalid execution input.");

      const ctx = await context(session);

      const Questions = await getCodingQuestionModel();

      const Submissions = await getCodingSubmissionModel();

      const question = await Questions.findOne({ ...ctx.scope, _id: new mongoose.Types.ObjectId(id) }).select("language timeLimitMs memoryLimitMb version").maxTimeMS(QUERY_TIMEOUT).lean().exec();

      if (!question || question.language !== language) fail("QUESTION_UNAVAILABLE", "Question or language unavailable.", 409);

      const previous = await Submissions.findOne({ ...ctx.owner, questionId: id }).sort({ attemptNumber: -1 }).select("reviewStatus").maxTimeMS(QUERY_TIMEOUT).lean().exec();

      if (previous && !["rejected", "rework"].includes(previous.reviewStatus)) fail("ATTEMPT_RESTRICTED", "Execution is unavailable while a submission is locked.", 409);

      if (hasCodingExecutor(language)) {
        await assertCurrentContext(session,ctx);
        const result=await executeCodingSource({language,sourceCode,input,timeLimitMs:question.timeLimitMs??2000,memoryLimitMb:question.memoryLimitMb??128});
        await assertCurrentContext(session,ctx);
        return success(requestId,{executionMode:"isolated",executionPerformed:true,result});
      }
      const execution = prepareBrowserCodingExecution({ language, sourceCode, input, timeLimitMs: question.timeLimitMs ?? 2000, memoryLimitMb: question.memoryLimitMb ?? 128 });

      await assertCurrentContext(session, ctx);
      return success(requestId, { executionPolicy: execution, executionPerformed: false, executionMode: "browser" });

    }

    allowedFields(body, ["action", "questionId", "language", "sourceCode", "idempotencyKey"]);

    if (body.action !== "submit-code") fail("INVALID_ACTION", "Only submit-code is supported.");

    const id = objectId(body.questionId);

    const language = enumValue(body.language, SUBMISSION_LANGUAGES, "language");

    const key = body.idempotencyKey;

    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(key)) fail("INVALID_KEY", "Invalid request identifier.");

    const sourceCode = body.sourceCode;

    if (typeof sourceCode !== "string" || !sourceCode.trim() || sourceCode.includes("\0") || Buffer.byteLength(sourceCode, "utf8") > 100000) fail("INVALID_CODE", "Invalid source code or size.");

    const ctx = await context(session);

    const Questions = await getCodingQuestionModel();

    const Submissions = await getCodingSubmissionModel();

    if (Questions.db !== Submissions.db) fail("DATABASE_CONFIGURATION", "Coding storage requires a shared database connection.", 503);
    const indexes = await Submissions.collection.indexes();
    if (!indexes.some(index => index.name === "uniq_coding_submission_idempotency" && index.unique === true && index.key.idempotencyKey === 1 && Object.keys(index.key).length === 1) || !indexes.some(index => index.name === "uniq_coding_student_question_attempt" && index.unique === true && index.key.studentOperationsId === 1 && index.key.questionId === 1 && index.key.attemptNumber === 1 && Object.keys(index.key).length === 3 && !index.partialFilterExpression)) fail("INDEX_REQUIRED", "Submission storage requires initialization.", 503);
    const idempotencyKey = createHash("sha256").update(studentId + ":" + key).digest("hex");
    const hash = createHash("sha256").update(sourceCode).digest("hex");
    validateManualCodingSubmission({ language, sourceCode });
    const tx = await Submissions.db.startSession();
    try {
      const result = await tx.withTransaction(async () => {
        const fresh = await assertCurrentContext(session, ctx);
        const question = await Questions.findOne({ ...fresh.scope, _id: new mongoose.Types.ObjectId(id) }).session(tx).maxTimeMS(QUERY_TIMEOUT).exec();
        if (!question || question.language !== language) fail("QUESTION_UNAVAILABLE", "Question or language unavailable.", 409);
        const existing = await Submissions.findOne({ ...fresh.owner, idempotencyKey }).select(SUBMISSION_FIELDS + " +sourceCodeHash").session(tx).maxTimeMS(QUERY_TIMEOUT).exec();
        if (existing) {
          if (String(existing.questionId) !== id || existing.language !== language || existing.sourceCodeHash !== hash) fail("IDEMPOTENCY_CONFLICT", "Request identifier already used.", 409);
          const safe = await Submissions.findOne({ ...fresh.owner, _id: existing._id }).select(SUBMISSION_FIELDS).session(tx).lean().maxTimeMS(QUERY_TIMEOUT).exec();
          return { submission: safe, replayed: true };
        }
        const previous = await Submissions.findOne({ studentOperationsId: fresh.owner.studentOperationsId, questionId: id }).sort({ attemptNumber: -1 }).select("+testResults").session(tx).maxTimeMS(QUERY_TIMEOUT).exec();
        if (previous && (!previous.isLatestAttempt || previous.isPractice || !["rejected", "rework"].includes(previous.reviewStatus))) fail("ATTEMPT_RESTRICTED", "Another attempt is not available.", 409);
        if (previous && (previous.mainStudentId !== studentId || previous.dashboardStudentId !== fresh.owner.dashboardStudentId || previous.planCode !== fresh.enrollment.planCode || previous.durationDays !== fresh.enrollment.durationDays || previous.submittedAt < fresh.enrollment.internshipStartedAt || previous.submittedAt >= fresh.enrollment.internshipEndsAt || previous.questionVersion !== question.version || previous.attemptNumber >= Number.MAX_SAFE_INTEGER)) fail("ENROLLMENT_CONFLICT", "Prior enrollment requires reconciliation.", 409);
        const latestCount = await Submissions.countDocuments({ studentOperationsId: fresh.owner.studentOperationsId, questionId: id, isLatestAttempt: true }).session(tx).maxTimeMS(QUERY_TIMEOUT).exec();
        if (latestCount !== (previous ? 1 : 0)) fail("ATTEMPT_RECONCILIATION", "Submission history requires reconciliation.", 409);
    const submission = new Submissions({ idempotencyKey, studentOperationsId: fresh.owner.studentOperationsId, mainStudentId: studentId, studentId: stringValue(fresh.identity.studentId, "studentId", 80), dashboardStudentId: fresh.owner.dashboardStudentId, studentName: stringValue(fresh.identity.fullName, "studentName", 120, 2), studentEmail: stringValue(fresh.identity.email, "email", 254), questionId: question._id, questionCode: question.questionCode, questionTitle: question.title, track: question.track, planCode: fresh.enrollment.planCode, durationDays: fresh.enrollment.durationDays, questionVersion: question.version, dayNumber: question.dayNumber, attemptNumber: (previous?.attemptNumber ?? 0) + 1, language, sourceCode, totalTestCases: 0, maxScore: 0, status: "submitted", evaluationStatus: "pending", isLatestAttempt: true, isPractice: false });
        await submission.save({ session: tx });
        if (previous) {
          previous.isLatestAttempt = false;
          await previous.save({ session: tx });
        }
        const safe = await Submissions.findOne({ ...fresh.owner, _id: submission._id }).select(SUBMISSION_FIELDS).session(tx).maxTimeMS(QUERY_TIMEOUT).lean().exec();
        if (!safe) fail("SUBMISSION_UNAVAILABLE", "Submission could not be verified.", 503);
        await assertCurrentContext(session, fresh);
        return { submission: safe, replayed: false };
      }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, maxCommitTimeMS: 8000 });
      if (!result) fail("TRANSACTION_UNCONFIRMED", "Retry with the same request identifier.", 503);
      return success(requestId, { ...result, message: "Submission saved. Awaiting Student Admin review.", executionPerformed: false, automaticProgressSynchronization: false }, result.replayed ? 200 : 201);
    } finally {
      await tx.endSession();
    }

  } catch (error) { return handleError(error, requestId); }

}

export async function OPTIONS() { return new NextResponse(null, { status: 204, headers: { ...headers(randomUUID()), Allow: "GET, POST, OPTIONS" } }); }
