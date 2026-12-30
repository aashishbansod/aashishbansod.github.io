import "server-only";

import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import connectDB from "@/lib/db";

import { StudentTaskModelError } from "@/models/StudentTask";

import Internship, { INTERNSHIP_PLAN_PRICES, INTERNSHIP_PLAN_DURATIONS, INTERNSHIP_PLAN_MONTHS } from "@/models/Internship";

import { requireStudentAdminPermissions, isStudentAdminAuthError, createStudentAdminAuthErrorResponse } from "@/lib/student-admin-auth";

import { StudentProjectError, STUDENT_PROJECT_PLAN_CONFIG, STUDENT_PROJECT_STATUSES, normalizeStudentProjectDomain, type CreateStudentProjectInput, type UpdateStudentProjectInput, type StudentProjectStatus } from "@/models/StudentProject";
import { projectMalwareScannerConfigured } from "@/services/project-malware-scanner";

const PROJECT_SUBMISSION_STATUSES = ["submitted", "approved", "rejected"] as const;

type ProjectSubmissionStatus = typeof PROJECT_SUBMISSION_STATUSES[number];

import { createProject, updateProject, publishProject, archiveProject, listAdminProjects, getAdminProjectStats, listProjectReviews, reviewProject } from "@/services/project.service";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

export const revalidate = 0;
export const maxDuration = 60;

const MAX_BODY_BYTES = 256 * 1024;

type JsonRecord = Record<string, unknown>;

function fail(message: string, status = 400, code = "INVALID_REQUEST"): never { throw new StudentProjectError(code, message, status); }

function recordOf(value: unknown): JsonRecord | null { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null; }

function headers(id: string) { return { "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0", "CDN-Cache-Control": "no-store", "Pragma": "no-cache", "Expires": "0", "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Request-Id": id, "Vary": "Cookie, Origin, Sec-Fetch-Site", "Allow": "GET, POST, PATCH, OPTIONS" }; }

function response(id: string, data: unknown, status = 200) { return NextResponse.json(data, { status, headers: headers(id) }); }

function ok(id: string, data: unknown, status = 200) { return response(id, { success: true, data, requestId: id }, status); }

function errorResponse(id: string, error: unknown) {

  if (isStudentAdminAuthError(error)) return createStudentAdminAuthErrorResponse(error, id);

  if (error instanceof StudentProjectError || error instanceof StudentTaskModelError) return response(id, { success: false, code: error.code, message: error.statusCode >= 500 ? "Project service temporarily unavailable." : error.message, requestId: id }, error.statusCode);

  const e = error as { name?: string; code?: number } | null;

  const conflict = e?.code === 11000 || e?.name === "VersionError";

  const invalid = ["ValidationError", "CastError", "StrictModeError"].includes(e?.name ?? "");

  const unavailable = e?.code === 50 || ["MongoNetworkError", "MongoServerSelectionError"].includes(e?.name ?? "");

  const status = conflict ? 409 : invalid ? 400 : unavailable ? 503 : 500;

  if (status >= 500) console.error("[STUDENT_ADMIN_PROJECTS]", { requestId: id, name: e?.name, code: e?.code });

  return response(id, { success: false, code: conflict ? "PROJECT_CONFLICT" : invalid ? "PROJECT_VALIDATION_FAILED" : unavailable ? "SERVICE_UNAVAILABLE" : "PROJECT_REQUEST_FAILED", message: conflict ? "Project already exists or has changed." : invalid ? "Invalid project data." : "Unable to process project request.", requestId: id }, status);

}

function trustedOrigins(): Set<string> {

  const origins = new Set<string>();

  const values = [

    process.env.APP_URL,

    process.env.NEXT_PUBLIC_APP_URL,

  ];

  for (const value of values) {

    if (!value) {

      continue;

    }

    try {

      const url = new URL(value);

      if (

        url.protocol === "https:" ||

        (process.env.NODE_ENV !== "production" && url.protocol === "http:")

      ) {

        origins.add(url.origin);

      }

    } catch {

      continue;

    }

  }

  return origins;

}

function assertTrustedOrigin(

  request: NextRequest,

) {

  const fetchSite = request.headers

    .get("sec-fetch-site")

    ?.toLowerCase();

  if (fetchSite && fetchSite !== "same-origin") {

    fail(

      "Cross-origin requests are not allowed.",

      403,

      "INVALID_ORIGIN",

    );

  }

  const origin = request.headers.get("origin");

  if (!origin || origin === "null") {

    fail(

      "A trusted request origin is required.",

      403,

      "ORIGIN_REQUIRED",

    );

  }

  let parsed: URL;

  try {

    parsed = new URL(origin);

  } catch {

    fail(

      "Invalid request origin.",

      403,

      "INVALID_ORIGIN",

    );

  }

  if (origin !== parsed.origin) fail("Invalid request origin.", 403, "INVALID_ORIGIN");

  if (trustedOrigins().has(parsed.origin)) {

    return;

  }

  if (

    process.env.NODE_ENV !== "production" &&

    ["localhost", "127.0.0.1", "[::1]"].includes(

      parsed.hostname,

    ) &&

    parsed.origin === new URL(request.url).origin

  ) {

    return;

  }

  fail(

    "Request origin is not authorized.",

    403,

    "INVALID_ORIGIN",

  );

}

async function readJson(

  request: NextRequest,

): Promise<JsonRecord> {

  const encoding = request.headers.get("content-encoding");

  if (encoding && encoding.toLowerCase() !== "identity") fail("Unsupported content encoding.", 415, "INVALID_CONTENT_ENCODING");

  const contentType = (

    request.headers.get("content-type") ?? ""

  )

    .split(";")[0]

    .trim()

    .toLowerCase();

  if (contentType !== "application/json") {

    fail(

      "Content-Type must be application/json.",

      415,

      "INVALID_CONTENT_TYPE",

    );

  }

  const length = request.headers.get(

    "content-length",

  );

  if (length !== null) {

    if (!/^\d+$/.test(length)) {

      fail(

        "Invalid Content-Length header.",

        400,

        "INVALID_CONTENT_LENGTH",

      );

    }

    if (Number(length) > MAX_BODY_BYTES) {

      fail(

        "Request body is too large.",

        413,

        "PAYLOAD_TOO_LARGE",

      );

    }

  }

  if (!request.body) {

    fail(

      "Request body is required.",

      400,

      "BODY_REQUIRED",

    );

  }

  const reader = request.body.getReader();

  const chunks: Uint8Array[] = [];

  let total = 0;

  try {

    while (true) {

      const result = await reader.read();

      if (result.done) {

        break;

      }

      if (!result.value) {

        continue;

      }

      total += result.value.byteLength;

      if (total > MAX_BODY_BYTES) {

        await reader.cancel().catch(() => undefined);

        fail(

          "Request body is too large.",

          413,

          "PAYLOAD_TOO_LARGE",

        );

      }

      chunks.push(result.value);

    }

  } finally {

    reader.releaseLock();

  }

  if (length !== null && Number(length) !== total) fail("Content length mismatch.");

  let parsed: unknown;

  try {

    parsed = JSON.parse(

      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),

    );

  } catch {

    fail(

      "Request body must contain valid JSON.",

      400,

      "INVALID_JSON",

    );

  }

  const record = recordOf(parsed);

  if (!record) {

    fail(

      "A JSON object is required.",

      400,

      "INVALID_BODY",

    );

  }

  return record;

}

const editable = ["document", "title", "description", "instructions", "dueDay", "difficulty", "learningObjectives", "deliverables", "technologies", "milestones", "resources", "evaluationRubric", "maximumPoints", "passingPoints", "repositoryRequired", "demoRequired", "requiredForCompletion", "allowResubmission", "maximumAttempts"];

const createFields = [...editable, "domain", "planCode", "unlockDay", "sequence", "projectType", "scheduleScope"];

function fields(body: JsonRecord, allowed: string[]) { if (Object.keys(body).some(key => !allowed.includes(key))) fail("Unsupported request field."); }

function text(value: unknown, max: number): string { if (typeof value !== "string" || !value.trim() || value.length > max || Buffer.byteLength(value, "utf8") > max * 4 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value)) fail("Invalid text value."); return value.trim(); }

function integer(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail("Invalid integer value."); return value; }

function version(body: JsonRecord) { return integer(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER); }

function projectId(body: JsonRecord) { const id = text(body.projectId, 43); if (!/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(id)) fail("Invalid project ID."); return id; }

function projectInput(body: JsonRecord, creating: boolean) {

  const keys = creating ? createFields : editable;

  fields(body, keys);

  if (!Object.keys(body).length) fail("Project fields required.");

  const result: JsonRecord = Object.create(null);

  const strings: Record<string, number> = { title: 180, description: 12000, instructions: 16000, domain: 180, difficulty: 20, planCode: 20, projectType: 10, scheduleScope: 10 };

  const numbers: Record<string, number> = { unlockDay: 180, dueDay: 180, sequence: 100, maximumPoints: 1000, passingPoints: 1000, maximumAttempts: 10 };

  for (const [key, value] of Object.entries(body)) {

    if (key === "document") {

      const doc = recordOf(value); if (!doc) fail("Invalid PDF metadata.");

      fields(doc, ["storageId", "fileName", "sizeBytes", "sha256"]);

      const storageId = text(doc.storageId, 24), fileName = text(doc.fileName, 180), sha256 = text(doc.sha256, 64);

      if (!/^[a-f0-9]{24}$/.test(storageId) || !/^[a-f0-9]{64}$/.test(sha256) || (!/\.pdf$/i.test(fileName) || fileName.includes("/") || fileName.includes("\\") || /[\x00-\x1f]/.test(fileName))) fail("Invalid PDF metadata.");

      result[key] = { storageId, fileName, sha256, sizeBytes: integer(doc.sizeBytes, 1, 10 * 1024 * 1024) };

    } else if (Object.prototype.hasOwnProperty.call(strings, key)) result[key] = text(value, strings[key]);

    else if (Object.prototype.hasOwnProperty.call(numbers, key)) result[key] = integer(value, 1, numbers[key]);

    else if (["repositoryRequired", "demoRequired", "requiredForCompletion", "allowResubmission"].includes(key)) { if (typeof value !== "boolean") fail("Invalid boolean value."); result[key] = value; }

    else {

      if (!Array.isArray(value) || value.length > 20) fail("Invalid project list.");

      result[key] = value.map(item => {

        if (["learningObjectives", "deliverables", "technologies"].includes(key)) return text(item, 500);

        const row = recordOf(item); if (!row) fail("Invalid project list item.");

        if (key === "milestones") { fields(row, ["title", "description", "dueDay"]); return { title: text(row.title, 180), description: text(row.description, 4000), dueDay: integer(row.dueDay, 1, 180) }; }

        if (key === "resources") { fields(row, ["title", "url"]); const url = text(row.url, 2048); let parsed: URL; try { parsed = new URL(url); } catch { return fail("Invalid resource URL."); } if (parsed.protocol !== "https:" || parsed.username || parsed.password) fail("HTTPS resource URL required."); return { title: text(row.title, 180), url }; }

        fields(row, ["criterion", "description", "maximumPoints"]); return { criterion: text(row.criterion, 180), description: text(row.description, 2000), maximumPoints: integer(row.maximumPoints, 1, 1000) };

      });

    }

  }

  if (creating) {
    if (!result.document) fail("A project instructions PDF is required.");
    const scope = result.scheduleScope ?? "shared";
    const code = scope === "shared" ? "SIX_MONTHS" : result.planCode;
    const plan = typeof code === "string" ? STUDENT_PROJECT_PLAN_CONFIG[code as keyof typeof STUDENT_PROJECT_PLAN_CONFIG] : undefined;
    if (!plan) fail("Select a canonical internship plan.");
    const unlockDay = result.unlockDay ?? 1;
    const dueDay = result.dueDay ?? (scope === "shared" ? 30 : plan.durationDays);
    if (typeof unlockDay !== "number" || typeof dueDay !== "number" || unlockDay > dueDay || dueDay > plan.durationDays) fail("Unlock and due days must fit the selected domain curriculum.");
    result.projectType ??= "mini";
    result.scheduleScope = scope;
    result.planCode = code;
    result.unlockDay = unlockDay;
    result.dueDay = dueDay;
    result.sequence ??= 1;
    result.difficulty ??= "beginner";
    result.description ??= "See the attached project instructions PDF.";
    result.instructions ??= "Complete the project described in the attached PDF and submit one ZIP archive.";
    result.title ??= String((result.document as JsonRecord).fileName).replace(/\.pdf$/i, "").slice(0, 180) || "Project";
    result.requiredForCompletion ??= true;
    result.allowResubmission ??= true;
    result.maximumAttempts ??= 10;
  }
  if (creating) for (const key of ["title", "description", "instructions", "domain", "planCode", "unlockDay", "dueDay", "difficulty", "document"]) if (!(key in result)) fail("Missing " + key + ".");

  if (result.planCode !== undefined && !Object.prototype.hasOwnProperty.call(STUDENT_PROJECT_PLAN_CONFIG, String(result.planCode))) fail("Invalid plan.");

  if (result.projectType !== undefined && !["mini", "final"].includes(String(result.projectType))) fail("Invalid project type.");

  if (result.scheduleScope !== undefined && !["plan", "shared"].includes(String(result.scheduleScope))) fail("Invalid schedule scope.");

  if (result.difficulty !== undefined && !["beginner", "intermediate", "advanced"].includes(String(result.difficulty))) fail("Invalid difficulty.");

  if (result.planCode !== undefined) {

    const plan = STUDENT_PROJECT_PLAN_CONFIG[result.planCode as keyof typeof STUDENT_PROJECT_PLAN_CONFIG];

    if (result.scheduleScope === "shared" && (result.planCode !== "SIX_MONTHS" || plan.durationDays !== 180)) fail("Shared projects require the domain curriculum schedule anchor.");

    if (Number(result.unlockDay) > plan.durationDays || Number(result.dueDay) > plan.durationDays) fail("Project schedule exceeds the selected plan.");

  }

  if (Array.isArray(result.milestones) && typeof result.dueDay === "number" && result.milestones.some(item => item.dueDay > Number(result.dueDay) || (typeof result.unlockDay === "number" && item.dueDay < result.unlockDay))) fail("Milestones must fall within the project schedule.");
  if (typeof result.unlockDay === "number" && typeof result.dueDay === "number" && result.unlockDay > result.dueDay) fail("Invalid project schedule.");

  if (typeof result.passingPoints === "number" && typeof result.maximumPoints === "number" && result.passingPoints > result.maximumPoints) fail("Passing points exceed maximum points.");

  if (result.allowResubmission === false && result.maximumAttempts !== undefined && result.maximumAttempts !== 1) fail("Resubmission is disabled.");

  if (creating && result.allowResubmission === false) result.maximumAttempts = 1;

  return result;

}

function queryInt(value: string | null, fallback: number, max: number) { if (value === null) return fallback; if (!/^\d+$/.test(value)) fail("Invalid pagination."); return integer(Number(value), 1, max); }

function publicProject(value: unknown) { const row = recordOf(value); if (!row) fail("Invalid project response.", 500); const { __v, document, ...rest } = row; const pdf = recordOf(document); return { ...rest, ...(pdf ? { document: { fileName: pdf.fileName, sizeBytes: pdf.sizeBytes, contentType: "application/pdf" } } : {}), id: row.projectId, version: __v }; }

async function catalog() {
  const rows = await Internship.find({ status: "active" }).select("domain assessmentDomain planCode durationDays durationMonths price priceInPaise currency").sort({ _id: 1 }).limit(2001).maxTimeMS(8000).lean().exec();
  if (rows.length > 2000) fail("Catalog requires administrator review.", 503);
  const domains = new Map<string, { name: string; key: string; eligiblePlanCodes: string[] }>();
  for (const raw of rows) {
    const row = raw as unknown as JsonRecord;
    if (typeof row.domain !== "string" || typeof row.assessmentDomain !== "string" || typeof row.planCode !== "string" || !Object.prototype.hasOwnProperty.call(INTERNSHIP_PLAN_PRICES, row.planCode)) continue;
    const code = row.planCode as keyof typeof INTERNSHIP_PLAN_PRICES;
    const key = normalizeStudentProjectDomain(row.domain);
    if (!key || key !== normalizeStudentProjectDomain(row.assessmentDomain) || row.durationDays !== INTERNSHIP_PLAN_DURATIONS[code] || row.durationMonths !== INTERNSHIP_PLAN_MONTHS[code] || row.price !== INTERNSHIP_PLAN_PRICES[code] || row.priceInPaise !== INTERNSHIP_PLAN_PRICES[code] * 100 || row.currency !== "INR") continue;
    const entry = domains.get(key) ?? { name: row.domain, key, eligiblePlanCodes: [] };
    if (!entry.eligiblePlanCodes.includes(code)) entry.eligiblePlanCodes.push(code);
    domains.set(key, entry);
  }
  return [...domains.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function validateCreation(input: JsonRecord) {
  await connectDB();
  const domains = await catalog();
  const domain = domains.find(item => item.key === normalizeStudentProjectDomain(String(input.domain)));
  if (!domain || (input.scheduleScope === "shared" ? !domain.eligiblePlanCodes.length : !domain.eligiblePlanCodes.includes(String(input.planCode)))) fail("Project domain or plan is not available in the Main Admin catalog.", 409, "CATALOG_MISMATCH");
  return { ...input, domain: domain.name };
}

export async function GET(request: NextRequest) {

  const id = randomUUID();

  try {

    const admin = await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects"]);

    const site = request.headers.get("sec-fetch-site");

    if (site && !["same-origin", "none"].includes(site)) fail("Request origin rejected.", 403, "INVALID_ORIGIN");

    const q = new URL(request.url).searchParams;

    for (const key of q.keys()) if (!["view", "section", "page", "limit", "status", "domain", "planCode"].includes(key) || q.getAll(key).length !== 1) fail("Unsupported or duplicate query parameter.");

    if (q.has("view") && q.has("section") && q.get("view") !== q.get("section")) fail("Conflicting views.");

    const view = q.get("view") ?? q.get("section") ?? "overview";

    if (!["overview", "library", "projects", "submissions", "assignments"].includes(view)) fail("Invalid view.");

    const page = queryInt(q.get("page"), 1, 10000), limit = queryInt(q.get("limit"), 20, 50);
    if (q.has("planCode") && !Object.prototype.hasOwnProperty.call(STUDENT_PROJECT_PLAN_CONFIG, q.get("planCode") ?? "")) fail("Invalid plan.");

    const status = q.get("status") ?? "all";

    const reviews = view === "submissions" || view === "assignments";

    const canEvaluate = admin.effectivePermissions.evaluateInternshipProjects === true;

    if (reviews && !canEvaluate) fail("Main Admin evaluation permission required.", 403, "PERMISSION_DENIED");

    if (reviews && q.has("planCode")) fail("Submission plan filtering is not supported.");

    if (status !== "all" && !(reviews ? (PROJECT_SUBMISSION_STATUSES as readonly string[]) : (STUDENT_PROJECT_STATUSES as readonly string[])).includes(status)) fail("Invalid status.");

    await connectDB();

    const domains = await catalog();

    const common = { domains, activeDomains: domains, plans: Object.values(STUDENT_PROJECT_PLAN_CONFIG), permissions: { manage: admin.effectivePermissions.manageInternshipProjects === true, evaluate: canEvaluate, publish: admin.effectivePermissions.settings === true, archive: admin.effectivePermissions.settings === true }, capabilities: { automaticAssignment: true, manualAssignment: false, privateArchiveUpload: true, malwareScanConfigured: projectMalwareScannerConfigured(), manualReview: canEvaluate, pdfMetadata: true, automaticCompletion: false, automaticProgressSynchronization: false, automaticCertificateApproval: false }, generatedAt: new Date().toISOString() };

    if (reviews) { const result = await listProjectReviews(request, { page, limit, status: status === "all" ? undefined : status as ProjectSubmissionStatus, domain: q.has("domain") ? text(q.get("domain"), 180) : undefined }); await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects", "evaluateInternshipProjects"]); return ok(id, { ...result, ...common, records: result.submissions, assignments: result.submissions, pagination: { page, limit, total: result.total, totalPages: result.totalPages } }); }

    const result = await listAdminProjects(request, { page, limit, status: status === "all" ? undefined : status as StudentProjectStatus, domain: q.has("domain") ? text(q.get("domain"), 180) : undefined, planCode: q.has("planCode") ? text(q.get("planCode"), 20) : undefined });

    const projects = result.projects.map(publicProject);

    await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects"]);
    const stats = view === "overview" ? await getAdminProjectStats(request) : undefined;
    return ok(id, { ...result, ...common, ...(stats ? { stats } : {}), projects, records: projects, pagination: { page, limit, total: result.total, totalPages: result.totalPages } });

  } catch (error) { return errorResponse(id, error); }

}

export async function POST(request: NextRequest) {

  const id = randomUUID();

  try {

    await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects"]);

    assertTrustedOrigin(request);

    if (request.nextUrl.search) fail("Mutation does not accept query parameters.");

    const { action, ...body } = await readJson(request);

    if (action !== "create-project") fail("Only project creation is supported. Published projects are available by enrollment.", 400, "INVALID_ACTION");

    const input = await validateCreation(projectInput(body, true));
    await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects"]);
    const project = publicProject(await createProject(request, input as unknown as CreateStudentProjectInput));

    return ok(id, { project }, 201);

  } catch (error) { return errorResponse(id, error); }

}

export async function PATCH(request: NextRequest) {

  const id = randomUUID();

  try {

    await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects"]);

    assertTrustedOrigin(request);

    if (request.nextUrl.search) fail("Mutation does not accept query parameters.");

    const { action, ...body } = await readJson(request);

    if (action === "review-submission") {

      await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects", "evaluateInternshipProjects"]);

      fields(body, ["submissionId", "expectedVersion", "reviewAction", "feedback"]);

      const reviewAction = text(body.reviewAction, 30);

      if (!["approve", "reject", "request-revision"].includes(reviewAction)) fail("Invalid review action.");

      const submissionId = text(body.submissionId, 42);

      if (!/^CN-PS-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(submissionId)) fail("Invalid submission ID.");

      const decision = reviewAction === "approve" ? "approved" : "rejected";

      const feedback = decision === "rejected" || body.feedback !== undefined && body.feedback !== "" ? text(body.feedback, 4000) : "";

      if (decision === "rejected" && feedback.length < 5) fail("Rejection reason must contain at least five characters.");

      const submission = await reviewProject(request, { submissionId, version: version(body), decision, feedback });

      return ok(id, { submission });

    }

    if (!["update-project", "publish-project", "archive-project"].includes(String(action))) fail("Invalid project action.");

    const key = projectId(body), expectedVersion = version(body);

    if (action === "update-project") { const input = Object.fromEntries(Object.entries(body).filter(([field]) => field !== "projectId" && field !== "expectedVersion")); return ok(id, { project: publicProject(await updateProject(request, key, expectedVersion, projectInput(input, false) as UpdateStudentProjectInput)) }); }

    await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects", "settings"]);

    if (action === "publish-project") { fields(body, ["projectId", "expectedVersion"]); return ok(id, { project: publicProject(await publishProject(request, key, expectedVersion)) }); }

    fields(body, ["projectId", "expectedVersion", "reason"]);

    return ok(id, { project: publicProject(await archiveProject(request, key, expectedVersion, text(body.reason, 1000))) });

  } catch (error) { return errorResponse(id, error); }

}

export async function OPTIONS() { return new NextResponse(null, { status: 204, headers: headers(randomUUID()) }); }

export async function DELETE() { const id = randomUUID(); return response(id, { success: false, code: "METHOD_NOT_ALLOWED", message: "Use the versioned archive-project action.", requestId: id }, 405); }

export async function PUT() { const id = randomUUID(); return response(id, { success: false, code: "METHOD_NOT_ALLOWED", message: "Use PATCH for project updates.", requestId: id }, 405); }
