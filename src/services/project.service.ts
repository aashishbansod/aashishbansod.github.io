import "server-only";

import type { NextRequest } from "next/server";

import connectDB, { connectStudentDB } from "@/lib/db";

import { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, verifyAccessToken, getVerifiedStudentDashboardFromToken } from "@/lib/auth";

import { requireStudentAdminPermissions, assertStudentAdminRequestOrigin } from "@/lib/student-admin-auth";

import { requireStudentOperationsTrainingAccess, assertStudentOperationsVerifiedPayment, type StudentOperationsPaymentRecord } from "@/services/student-operations.service";

import { getStudentOperationsModel, isStudentOperationsSessionValid, canStudentOperationsAccessTrainingModule, hasStudentOperationsApproval, hasStudentOperationsVerifiedPayment, hasStudentOperationsMainAdminApproval } from "@/models/StudentOperations";

import Student from "@/models/Student";

import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";

import Internship from "@/models/Internship";

import { getStudentTaskPlan, normalizeStudentTaskDomain, assertStudentTaskEnrollment, type StudentTaskEnrollment } from "@/models/StudentTask";

import { StudentProjectError, getStudentProjectModel, createStudentProject, updateStudentProject, publishStudentProject, archiveStudentProject, listAvailableStudentProjects, serializeStudentProject, STUDENT_PROJECT_STATUSES, STUDENT_PROJECT_CURRICULUM, STUDENT_PROJECT_DOMAIN_CURRICULUM, type StudentProjectActor, type CreateStudentProjectInput, type UpdateStudentProjectInput, type StudentProjectStatus } from "@/models/StudentProject";

import { submitStudentProject, reviewStudentProjectSubmission, getStudentProjectSubmissionModel, serializeProjectSubmission, type SubmitProjectInput, type VerifiedProjectArchive } from "@/models/StudentProjectSubmission";

import { Types } from "mongoose";

import type { Connection } from "mongoose";



type ProjectSubmissionStatus = "submitted" | "approved" | "rejected";

type ProjectUploadInput = SubmitProjectInput & { projectId: string; storageId: string };

type ReviewProjectInput = { submissionId: string; version: number; decision: "approved" | "rejected"; feedback?: string };



const QUERY_TIMEOUT = 8000;

const DAY_MS = 86400000;

type JsonRecord = Record<string, unknown>;

function fail(code: string, message: string, statusCode = 400): never { throw new StudentProjectError(code, message, statusCode); }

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

async function loadEnrollment(

  studentId: string,

): Promise<StudentTaskEnrollment> {

  if (!/^[a-fA-F0-9]{24}$/.test(studentId)) {

    fail(

      "INVALID_STUDENT_REFERENCE",

      "Student identity requires reconciliation.",

      409,

    );

  }

  const document = await Student.findById(

    studentId,

  )

    .maxTimeMS(QUERY_TIMEOUT)

    .lean()

    .exec();

  if (!document) {

    fail(

      "STUDENT_NOT_FOUND",

      "Student enrollment was not found.",

      404,

    );

  }

  const student =

    document as unknown as JsonRecord;

  const permanentId =

    student.dashboardStudentId;

  if (typeof permanentId !== "string" || !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(permanentId)) {

    fail(

      "INTERN_ID_MISMATCH",

      "Permanent Intern ID requires verification.",

      409,

    );

  }

  const plan = getStudentTaskPlan(

    student.internshipPlanCode,

  );

  if (

    !plan ||

    student.internshipDurationDays !==

      plan.durationDays

  ) {

    fail(

      "INVALID_ENROLLMENT_PLAN",

      "Student internship plan requires verification.",

      409,

    );

  }

  const startedAt = dateValue(

    student.internshipStartedAt,

    "internshipStartedAt",

  );

  const endsAt = dateValue(

    student.internshipEndsAt,

    "internshipEndsAt",

  );

  if (

    endsAt.getTime() - startedAt.getTime() !==

    plan.durationDays * DAY_MS

  ) {

    fail(

      "INVALID_ENROLLMENT_PERIOD",

      "Internship dates do not match the selected plan.",

      409,

    );

  }

  if (

    student.flowVersion !== 2 ||
    student.isActive !== true ||

    student.emailVerified !== true ||

    student.operationsSyncStatus !== "synced" ||

    student.dashboardMustChangePassword !== false ||

    student.dashboardLoginEnabled !== true ||

    student.paymentStatus !== "paid" ||

    !/^[a-f0-9]{24}$/i.test(String(student.studentOpsApprovedBy ?? "")) ||

    dateValue(student.studentOpsApprovedAt, "operationsApproval") > startedAt ||

    student.accountLocked === true ||

    student.applicationStatus !== "approved" ||

    student.adminApprovalStatus !== "approved" ||

    (

      !["passed", "evaluated"].includes(String(student.assessmentStatus)) ||

      student.resultStatus !== "passed"

    ) ||

    student.studentOpsApprovalStatus !== "approved" ||

    student.dashboardAccountLocked === true

  ) {

    fail(

      "ENROLLMENT_APPROVAL_REQUIRED",

      "Student enrollment is not authorized for project access.",

      403,

    );

  }

  if (student.lockedUntil != null && dateValue(student.lockedUntil, "lockedUntil").getTime() > Date.now()) fail("ACCOUNT_LOCKED", "Student account is locked.", 403);

  const orderId = stringValue(

    student.razorpayOrderId,

    "paymentOrderId",

    128,

  );

  const paymentId = stringValue(

    student.razorpayPaymentId,

    "paymentId",

    128,

  );

  const payments = await Payment.find({

    $or: [{ orderId }, { paymentId }],

  })

    .limit(2)

    .maxTimeMS(QUERY_TIMEOUT)

    .exec();

  if (payments.length !== 1) {

    fail(

      "PAYMENT_RECONCILIATION_REQUIRED",

      "A unique verified payment record is required.",

      409,

    );

  }

  const payment = payments[0];

  if (payment.orderId !== orderId || payment.paymentId !== paymentId) fail("PAYMENT_VERIFICATION_FAILED", "Payment identity mismatch.", 409);

  assertStudentOperationsVerifiedPayment(student as unknown as StudentOperationsPaymentRecord, payment);

  const paymentData =

    payment.toObject() as unknown as JsonRecord;

  const owner = String(payment.studentId);

  if (

    (

      owner !== studentId &&

      owner !== String(student.studentId)

    ) ||

    String(payment.email).toLowerCase() !==

      String(student.email).toLowerCase() ||

    (

      paymentData.applicationId &&

      String(paymentData.applicationId) !==

        String(student.applicationId)

    ) ||

    normalizeStudentTaskDomain(payment.internship) !== normalizeStudentTaskDomain(stringValue(student.selectedInternshipDomain ?? student.internshipDomain, "internshipDomain", 160)) ||

    payment.planCode !== plan.code ||

    payment.planDurationDays !== plan.durationDays ||

    payment.amount !== plan.amount ||

    payment.currency !== "INR" ||

    payment.status !== "success" ||

    paymentData.archivedAt ||

    paymentData.reconciliationRequired === true ||

    student.paymentReconciliationRequired === true ||

    Number(paymentData.totalRefundedAmount ?? 0) !== 0 ||

    Number(paymentData.totalRefundedAmountInPaise ?? 0) !== 0 ||

    Number(student.paymentRefundAmount ?? 0) !== 0 ||

    [

      "pending",

      "processing",

      "failed",

    ].includes(

      String(paymentData.reconciliationStatus),

    ) ||

    !hasVerifiedPaymentEvidence(payment)

  ) {

    fail(

      "PAYMENT_VERIFICATION_FAILED",

      "Student payment requires reconciliation.",

      409,

    );

  }

  const operations = await getStudentOperationsModel();

  const mirrors = await operations.find({ mainStudentId: studentId }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();

  const mirror = mirrors[0];

  if (mirrors.length !== 1 || !mirror || !hasStudentOperationsMainAdminApproval(mirror) || !hasStudentOperationsApproval(mirror) || !hasStudentOperationsVerifiedPayment(mirror) || mirror.dashboardStudentId !== permanentId || mirror.studentId !== student.studentId || String(mirror.applicationId) !== String(student.applicationId) || mirror.internshipPlanCode !== plan.code || mirror.internshipDurationDays !== plan.durationDays || mirror.razorpayOrderId !== orderId || mirror.razorpayPaymentId !== paymentId || String(mirror.adminApprovedBy) !== String(student.adminApprovedBy) || String(mirror.operationsApprovedBy) !== String(student.studentOpsApprovedBy) || dateValue(mirror.internshipStartedAt, "mirrorStart").getTime() !== startedAt.getTime() || dateValue(mirror.internshipEndsAt, "mirrorEnd").getTime() !== endsAt.getTime() || normalizeStudentTaskDomain(mirror.internshipTrack) !== normalizeStudentTaskDomain(stringValue(student.selectedInternshipDomain ?? student.internshipDomain, "domain", 160))) fail("ENROLLMENT_SYNC_REQUIRED", "Enrollment requires Main Admin reconciliation.", 409);

  return {

    studentId,

    internId: permanentId,

    domain: stringValue(

      student.selectedInternshipDomain ??

        student.internshipDomain,

      "internshipDomain",

      160,

    ),

    planCode: plan.code,

    durationDays: plan.durationDays,

    internshipStartedAt: startedAt,

    internshipEndsAt: endsAt,

    internshipStatus: String(

      student.internshipStatus ?? "",

    ),

    dashboardStatus: String(

      student.dashboardStatus ?? "",

    ),

    dashboardLoginEnabled:

      student.dashboardLoginEnabled === true,

    dashboardAccountLocked: false,

    mainAdminApproved: true,

    assessmentPassed: true,

    paymentVerified: true,

    paymentReconciliationRequired: false,

    paymentRefundAmount: 0,

    studentOperationsApproved: true,

  };

}



async function authenticate(request: NextRequest) {

  const cookies = request.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);

  if (cookies.length !== 1 || !cookies[0].value) fail("UNAUTHORIZED", "Student dashboard login required.", 401);

  const user = verifyAccessToken(cookies[0].value);

  if (!user || user.role !== "student" || user.sessionType !== "student-dashboard" || !/^[a-f0-9]{24}$/i.test(user.sub) || !/^CNT-[A-Z0-9]{2,12}-[0-9]{4}-[0-9]{4,12}$/.test(user.identifier) || typeof user.sessionVersion !== "number" || !Number.isSafeInteger(user.sessionVersion) || user.sessionVersion < 0 || user.exp * 1000 <= Date.now()) fail("INVALID_SESSION", "Invalid student dashboard session.", 401);

  const verified = await getVerifiedStudentDashboardFromToken(cookies[0].value);
  if (!verified || verified.id !== user.sub) fail("INVALID_SESSION", "Session no longer valid.", 401);
  return { ...user, sessionVersion: user.sessionVersion };

}



function projectKey(value: string): string {

  if (typeof value !== "string" || !/^CN-PRJ-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(value)) fail("INVALID_PROJECT", "Invalid project ID.");

  return value;

}



function pagination(page = 1, limit = 20) {

  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("INVALID_PAGINATION", "Invalid pagination.");

  return { page, limit };

}



async function adminActor(request: NextRequest, evaluate = false, lifecycle = false): Promise<StudentProjectActor> {

  assertStudentAdminRequestOrigin(request);

  const admin = await requireStudentAdminPermissions(request, ["internships", "manageInternshipProjects", ...(evaluate ? ["evaluateInternshipProjects" as const] : []), ...(lifecycle ? ["settings" as const] : [])]);

  return { id: admin.id, role: "Student Operations Admin", authenticated: true, active: true, mainAdminApproved: admin.mainAdminApproved, permissions: admin.effectivePermissions };

}



async function studentContext(request: NextRequest) {

  const session = await authenticate(request);
  assertStudentAdminRequestOrigin(request);

  await connectDB();

  const connection = await connectStudentDB();

  if (connection.readyState !== 1) fail("DATABASE_UNAVAILABLE", "Student database unavailable.", 503);

  const issuedAt = new Date(session.iat * 1000);

  const access = await requireStudentOperationsTrainingAccess({ mainStudentId: session.sub, sessionVersion: session.sessionVersion, issuedAt }, "projects");

  const operations = await getStudentOperationsModel();

  const rows = await operations.find({ mainStudentId: session.sub }).limit(2).maxTimeMS(QUERY_TIMEOUT).lean().exec();

  const mirror = rows[0];

  const now = new Date();

  const plan = getStudentTaskPlan(access.plan.code);

  const start = dateValue(access.internshipStartedAt, "internshipStartedAt");

  const end = dateValue(access.internshipEndsAt, "internshipEndsAt");

  if (rows.length !== 1 || !mirror || mirror.flowVersion !== 2 || !plan || !isStudentOperationsSessionValid(mirror, session.sessionVersion, issuedAt, now) || !canStudentOperationsAccessTrainingModule(mirror, "projects", now) || mirror.dashboardStudentId !== session.identifier || mirror.studentId !== access.studentId || String(mirror.applicationId) !== String(access.applicationId) || mirror.internshipPlanCode !== plan.code || mirror.internshipDurationDays !== plan.durationDays || mirror.paymentAmount !== plan.amount || dateValue(mirror.internshipStartedAt, "mirrorStart").getTime() !== start.getTime() || dateValue(mirror.internshipEndsAt, "mirrorEnd").getTime() !== end.getTime() || end.getTime() - start.getTime() !== plan.durationDays * DAY_MS || now < start || now >= end || session.exp * 1000 <= now.getTime()) fail("ENROLLMENT_CHANGED", "Project enrollment requires verification.", 409);

  const student = await Student.findById(session.sub).select("projectCurriculum").maxTimeMS(QUERY_TIMEOUT).lean().exec();

  const projectCurriculum = student?.projectCurriculum;
  const enrollment: StudentTaskEnrollment = { ...(projectCurriculum === STUDENT_PROJECT_CURRICULUM || projectCurriculum === STUDENT_PROJECT_DOMAIN_CURRICULUM ? { projectCurriculum } : {}), studentId: session.sub, internId: session.identifier, domain: stringValue(mirror.internshipTrack, "domain", 160), planCode: plan.code, durationDays: plan.durationDays, internshipStartedAt: start, internshipEndsAt: end, internshipStatus: "active", dashboardStatus: "active", dashboardLoginEnabled: true, dashboardAccountLocked: false, mainAdminApproved: true, assessmentPassed: true, paymentVerified: true, paymentReconciliationRequired: false, paymentRefundAmount: 0, studentOperationsApproved: true };

  assertStudentTaskEnrollment(enrollment, now);

  return { connection, enrollment };

}



async function adminContext(request: NextRequest, evaluate = false) {

  const actor = await adminActor(request, evaluate);

  await connectDB();

  const connection = await connectStudentDB();

  if (connection.readyState !== 1) fail("DATABASE_UNAVAILABLE", "Student database unavailable.", 503);

  return { actor, connection };

}



async function assertCatalog(domain: string, planCode: string, shared = false) {
  const key = normalizeStudentTaskDomain(domain);
  const plan = getStudentTaskPlan(planCode);
  if (!key || !plan || plan.code !== planCode || (shared && (plan.code !== "SIX_MONTHS" || plan.durationDays !== 180))) fail("INVALID_PLAN", "Invalid domain or plan.");
  const rows = await Internship.find({ status: "active" }).select("domain assessmentDomain planCode durationDays durationMonths price priceInPaise currency").limit(2001).maxTimeMS(QUERY_TIMEOUT).lean().exec();
  if (rows.length > 2000) fail("CATALOG_LIMIT", "Catalog requires administrator review.", 503);
  if (!rows.some(raw => {
    const row = raw as unknown as JsonRecord;
    const p = getStudentTaskPlan(row.planCode);
    return p && (shared || p.code === planCode) && typeof row.domain === "string" && typeof row.assessmentDomain === "string" && normalizeStudentTaskDomain(row.domain) === key && normalizeStudentTaskDomain(row.assessmentDomain) === key && row.durationDays === p.durationDays && row.durationMonths === p.durationDays / 30 && row.price === p.amount && row.priceInPaise === p.amount * 100 && row.currency === "INR";
  })) fail("CATALOG_UNAVAILABLE", "An active verified Main Admin internship domain is required.", 409);
}

async function verifiedFile(connection: Connection, storageId: string, kind: "pdf" | "zip", ownerId: string, projectId?: string, requireCleanScan = false): Promise<VerifiedProjectArchive> {

  if (typeof storageId !== "string" || !/^[a-f0-9]{24}$/.test(storageId) || !connection.db) fail("INVALID_STORAGE", "Invalid uploaded file.");

  const file = await connection.db.collection("project_uploads.files").findOne({ _id: new Types.ObjectId(storageId), "metadata.kind": kind, "metadata.ownerId": ownerId, "metadata.validationStatus": "verified", ...(projectId ? { "metadata.projectId": projectId } : {}) }, { maxTimeMS: QUERY_TIMEOUT });

  const max = (kind === "pdf" ? 10 : 50) * 1024 * 1024;

  if (!file || (requireCleanScan && file.metadata?.scanStatus !== "clean") || typeof file.filename !== "string" || file.filename.length > 180 || /[\\/\x00-\x1f]/.test(file.filename) || !file.filename.toLowerCase().endsWith(`.${kind}`) || !Number.isSafeInteger(file.length) || file.length < 1 || file.length > max || typeof file.metadata?.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(file.metadata.sha256)) fail("UPLOAD_NOT_VERIFIED", "A validated private upload is required.", 409);

  return { storageId, fileName: file.filename, sizeBytes: file.length, sha256: file.metadata.sha256 };

}



export async function createProject(request: NextRequest, input: CreateStudentProjectInput) {

  const { connection, actor } = await adminContext(request);

  const plan = getStudentTaskPlan(input.planCode);
  if (!plan || !["mini", "final"].includes(String(input.projectType)) || !["plan", "shared"].includes(String(input.scheduleScope)) || !Number.isSafeInteger(input.sequence) || !Number.isSafeInteger(input.unlockDay) || !Number.isSafeInteger(input.dueDay) || input.unlockDay! < 1 || input.dueDay! < input.unlockDay! || (input.scheduleScope === "shared" && (input.planCode !== "SIX_MONTHS" || plan.durationDays !== 180)) || input.dueDay! > plan.durationDays) fail("INVALID_PROJECT_SCHEDULE", "Choose a valid project type and day range for this domain curriculum.", 400);

  await assertCatalog(input.domain, input.planCode, input.scheduleScope === "shared");

  const projectModel = await getStudentProjectModel(connection);
  if (await projectModel.exists({ domainKey: normalizeStudentTaskDomain(input.domain), planCode: plan.code, scheduleScope: input.scheduleScope, unlockDay: input.unlockDay, sequence: input.sequence, curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM }).maxTimeMS(QUERY_TIMEOUT)) fail("PROJECT_SLOT_EXISTS", "A project already exists for this domain and day.", 409);

  const document = input.document ? await verifiedFile(connection, input.document.storageId, "pdf", actor.id, undefined, true) : undefined;

  return (await createStudentProject(connection, await adminActor(request), { ...input, curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM, ...(document ? { document } : {}) })).toObject();

}



export async function updateProject(request: NextRequest, id: string, version: number, input: UpdateStudentProjectInput) {

  const { connection } = await adminContext(request);

  const actor = await adminActor(request);

  const document = input.document ? await verifiedFile(connection, input.document.storageId, "pdf", actor.id, undefined, true) : undefined;

  return (await updateStudentProject(connection, await adminActor(request), projectKey(id), version, { ...input, ...(document ? { document } : {}) })).toObject();

}



export async function publishProject(request: NextRequest, id: string, version: number) {

  const { connection } = await adminContext(request);

  const model = await getStudentProjectModel(connection);

  const project = await model.findOne({ projectId: projectKey(id), status: "draft", __v: version }).maxTimeMS(QUERY_TIMEOUT).exec();

  if (!project) fail("PROJECT_CONFLICT", "Draft project changed or is unavailable.", 409);

  await assertCatalog(project.domain, project.planCode, project.scheduleScope === "shared");
  if (!project.document) fail("PDF_REQUIRED", "Verified project PDF required before publication.", 409);

  return (await publishStudentProject(connection, await adminActor(request, false, true), id, version)).toObject();

}



export async function archiveProject(request: NextRequest, id: string, version: number, reason: string) {

  const { connection } = await adminContext(request);

  return (await archiveStudentProject(connection, await adminActor(request, false, true), projectKey(id), version, reason)).toObject();

}



export async function listAdminProjects(request: NextRequest, options: { page?: number; limit?: number; status?: StudentProjectStatus; domain?: string; planCode?: string } = {}) {

  const { connection } = await adminContext(request);

  const { page, limit } = pagination(options.page, options.limit);

  const filter: Record<string, unknown> = {};

  if (options.status !== undefined) {

    if (!STUDENT_PROJECT_STATUSES.includes(options.status)) fail("INVALID_STATUS", "Invalid project status.");

    filter.status = options.status;

  }

  if (options.domain !== undefined) filter.domainKey = normalizeStudentTaskDomain(stringValue(options.domain, "domain", 180));

  if (options.planCode !== undefined) {

    const plan = getStudentTaskPlan(options.planCode);

    if (!plan || plan.code !== options.planCode) fail("INVALID_PLAN", "Invalid project plan.");

    filter.$or = [{ planCode: plan.code }, { scheduleScope: "shared" }];

  }

  const model = await getStudentProjectModel(connection);

  const [projects, total] = await Promise.all([model.find(filter).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).lean().exec(), model.countDocuments(filter).maxTimeMS(QUERY_TIMEOUT).exec()]);

  await adminActor(request);

  return { projects, total, page, limit, totalPages: Math.ceil(total / limit) };

}

export async function getAdminProjectStats(request: NextRequest) {
  const { connection } = await adminContext(request);
  const projects = await getStudentProjectModel(connection);
  const submissions = await getStudentProjectSubmissionModel(connection);
  const [total, published, drafts, pendingReviews, approved, rejected] = await Promise.all([
    projects.countDocuments({}).maxTimeMS(QUERY_TIMEOUT).exec(),
    projects.countDocuments({ status: "published" }).maxTimeMS(QUERY_TIMEOUT).exec(),
    projects.countDocuments({ status: "draft" }).maxTimeMS(QUERY_TIMEOUT).exec(),
    submissions.countDocuments({ status: "submitted" }).maxTimeMS(QUERY_TIMEOUT).exec(),
    submissions.countDocuments({ status: "approved" }).maxTimeMS(QUERY_TIMEOUT).exec(),
    submissions.countDocuments({ status: "rejected" }).maxTimeMS(QUERY_TIMEOUT).exec(),
  ]);
  await adminActor(request);
  return { total, published, drafts, pendingReviews, approved, rejected };
}



export async function listStudentProjects(request: NextRequest, options: { page?: number; limit?: number } = {}) {

  const { connection, enrollment } = await studentContext(request);

  const result = await listAvailableStudentProjects(connection, enrollment, pagination(options.page, options.limit));
  await studentContext(request);
  return result;

}



export async function getStudentProject(request: NextRequest, id: string) {

  const { connection, enrollment } = await studentContext(request);

  const model = await getStudentProjectModel(connection);

  const curriculumFilter = enrollment.projectCurriculum === STUDENT_PROJECT_DOMAIN_CURRICULUM ? { curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM } : enrollment.projectCurriculum === STUDENT_PROJECT_CURRICULUM ? { curriculumVersion: STUDENT_PROJECT_CURRICULUM } : { $and: [{ $or: [{ curriculumVersion: { $exists: false } }, { curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM }] }] };
  const project = await model.findOne({ projectId: projectKey(id), status: "published", domainKey: normalizeStudentTaskDomain(enrollment.domain), ...curriculumFilter, $or: [enrollment.projectCurriculum === STUDENT_PROJECT_DOMAIN_CURRICULUM ? { scheduleScope: "shared", planCode: "SIX_MONTHS", durationDays: 180 } : { scheduleScope: "shared", planCode: "ONE_MONTH", durationDays: 30 }, { scheduleScope: "plan", planCode: enrollment.planCode, durationDays: enrollment.durationDays }] }).select("+document").maxTimeMS(QUERY_TIMEOUT).exec();

  const safe = project && serializeStudentProject(project, enrollment);

  if (!safe || safe.access.unlocked !== true) fail("NOT_FOUND", "Project unavailable until its unlock day.", 404);

  const submissions = await getStudentProjectSubmissionModel(connection);

  const submission = await submissions.findOne({ projectId: id, studentId: enrollment.studentId, internId: enrollment.internId, domainKey: normalizeStudentTaskDomain(enrollment.domain), planCode: enrollment.planCode, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt }).select("+attempts").maxTimeMS(QUERY_TIMEOUT).exec();

  await studentContext(request);
  return { project: safe, submission: submission ? serializeProjectSubmission(submission) : null };

}



export async function submitProject(request: NextRequest, input: ProjectUploadInput) {

  assertStudentAdminRequestOrigin(request);

  const { connection, enrollment } = await studentContext(request);

  if (!input || typeof input !== "object") fail("INVALID_INPUT", "Invalid submission.");

  const id = projectKey(input.projectId);

  return submitStudentProject(connection, enrollment, id, { requestId: input.requestId, description: input.description, repositoryUrl: input.repositoryUrl, demoUrl: input.demoUrl }, async () => { const file = await verifiedFile(connection, input.storageId, "zip", enrollment.studentId, id, true); const fresh = await studentContext(request); if (fresh.enrollment.internId !== enrollment.internId || fresh.enrollment.planCode !== enrollment.planCode || fresh.enrollment.internshipStartedAt.getTime() !== enrollment.internshipStartedAt.getTime() || fresh.enrollment.internshipEndsAt.getTime() !== enrollment.internshipEndsAt.getTime() || fresh.enrollment.domain !== enrollment.domain) fail("ENROLLMENT_CHANGED", "Enrollment changed.", 409); return file; });

}



export async function listMyProjectSubmissions(request: NextRequest, page = 1, limit = 20) {

  const { connection, enrollment } = await studentContext(request);

  pagination(page, limit);

  const model = await getStudentProjectSubmissionModel(connection);

  const filter = { studentId: enrollment.studentId, internId: enrollment.internId, internshipStartedAt: enrollment.internshipStartedAt, internshipEndsAt: enrollment.internshipEndsAt, planCode: enrollment.planCode, domainKey: normalizeStudentTaskDomain(enrollment.domain) };

  const [rows, total] = await Promise.all([model.find(filter).select("+attempts").sort({ lastSubmittedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).exec(), model.countDocuments(filter).maxTimeMS(QUERY_TIMEOUT).exec()]);

  await studentContext(request);
  return { submissions: rows.map(serializeProjectSubmission), total, page, limit, totalPages: Math.ceil(total / limit) };

}



export async function listProjectReviews(request: NextRequest, options: { page?: number; limit?: number; status?: ProjectSubmissionStatus; domain?: string } = {}) {

  const { connection } = await adminContext(request, true);

  const { page, limit } = pagination(options.page, options.limit);

  if (options.status !== undefined && !["submitted", "approved", "rejected"].includes(options.status)) fail("INVALID_STATUS", "Invalid submission status.");

  const filter: Record<string, unknown> = {};
  if (options.status) filter.status = options.status;
  if (options.domain) filter.domainKey = normalizeStudentTaskDomain(stringValue(options.domain, "domain", 180));

  const model = await getStudentProjectSubmissionModel(connection);

  const [rows, total] = await Promise.all([model.find(filter).select("+attempts").sort({ lastSubmittedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(QUERY_TIMEOUT).exec(), model.countDocuments(filter).maxTimeMS(QUERY_TIMEOUT).exec()]);

  await adminActor(request, true);

  return { submissions: rows.map(row => ({ ...serializeProjectSubmission(row), studentId: row.studentId, internId: row.internId, domainKey: row.domainKey, planCode: row.planCode })), total, page, limit, totalPages: Math.ceil(total / limit) };

}



export async function reviewProject(request: NextRequest, input: ReviewProjectInput) {

  const { connection } = await adminContext(request, true);

  if (!input || typeof input.submissionId !== "string" || !/^CN-PS-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/i.test(input.submissionId)) fail("INVALID_SUBMISSION", "Invalid submission ID.");

  const model = await getStudentProjectSubmissionModel(connection);

  const submission = await model.findOne({ submissionId: input.submissionId }).select("studentId internId domainKey planCode internshipStartedAt internshipEndsAt").maxTimeMS(QUERY_TIMEOUT).exec();

  if (!submission) fail("NOT_FOUND", "Submission not found.", 404);

  if (!Number.isSafeInteger(input.version) || input.version < 0 || !["approved", "rejected"].includes(input.decision)) fail("INVALID_REVIEW", "Invalid review request.");
  if (input.decision === "rejected") stringValue(input.feedback, "feedback", 4000, 5);
  else if (input.feedback) stringValue(input.feedback, "feedback", 4000);
  const enrollment = await loadEnrollment(String(submission.studentId));
  if (submission.internId !== enrollment.internId || submission.planCode !== enrollment.planCode || submission.domainKey !== normalizeStudentTaskDomain(enrollment.domain) || dateValue(submission.internshipStartedAt, "submissionStart").getTime() !== enrollment.internshipStartedAt.getTime() || dateValue(submission.internshipEndsAt, "submissionEnd").getTime() !== enrollment.internshipEndsAt.getTime()) fail("ENROLLMENT_CHANGED", "Submission enrollment requires reconciliation.", 409);

  return reviewStudentProjectSubmission(connection, await adminActor(request, true), input.submissionId, input.version, input.decision, input.feedback);

}



const projectService = { createProject, updateProject, publishProject, archiveProject, listAdminProjects, getAdminProjectStats, listStudentProjects, getStudentProject, submitProject, listMyProjectSubmissions, listProjectReviews, reviewProject };

export default projectService;
