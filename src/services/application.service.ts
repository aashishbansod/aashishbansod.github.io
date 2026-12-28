import "server-only";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import StudentModel from "@/models/Student";
import AdminModel from "@/models/Admin";
import crypto from "node:crypto";
import ApplicationModel from "@/models/Application";
import connectDB from "@/lib/db";
import {
  sendEmailVerificationEmail,
  sendNotificationEmail,
} from "@/services/email.service";
import {
  approveApplication as approveStudentApplication,
  rejectApplication as rejectStudentApplication,
  resendCredentials as resendStudentCredentials,
  type ServiceResult,
  type StudentActor,
} from "@/services/student.service";
const APPLICATION_ID_PREFIX = "CN-APP";
const APPLICATION_ID_RANDOM_LENGTH = 24;
const APPLICATION_ID_ATTEMPTS = 40;
const VERIFICATION_TOKEN_TTL_SECONDS = 30 * 60;
const MAX_TOKEN_LENGTH = 4000;
const APPLICANT_CREDENTIAL_TTL_MS = 72 * 60 * 60 * 1000;
const PROTECTED_PAYMENT_STATES = new Set(["paid", "success", "captured", "completed", "verified", "refunded", "partially_refunded", "refund_pending"]);
const MAX_NAME_LENGTH = 120;
const MAX_EMAIL_LENGTH = 254;
const MAX_PHONE_LENGTH = 30;
const MAX_FIELD_LENGTH = 200;
const MAX_TEXT_LENGTH = 500;
const MAX_REASON_LENGTH = 1000;
const MAX_SEARCH_LENGTH = 120;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
export interface ApplicationActor {
  id: string;
  role?: string;
}
type MainAdminRole = "Super Admin" | "Admin" | "HR";
export interface CreateApplicationInput {
  fullName: string;
  email: string;
  phone?: string;
  collegeUniversity?: string;
  course?: string;
  branchStream?: string;
  graduationYear?: string;
  internshipTrack?: string;
  skills?: string[];
  consentTerms?: boolean;
  consentPrivacy?: boolean;
  consentDeclaration?: boolean;
  sendVerificationEmail?: boolean;
}
export interface SubmitApplicationInput {
  applicationId: string;
}
export interface VerifyApplicationEmailInput {
  token: string;
}
export interface ApproveApplicationInput {
  applicationId: string;
  actor: ApplicationActor;
  sendCredentials?: boolean;
}
export interface RejectApplicationInput {
  applicationId: string;
  actor: ApplicationActor;
  reason: string;
}
export interface ResendCredentialsInput {
  studentId: string;
  actor: StudentActor;
}
export interface ApplicationListInput {
  status?: string;
  emailVerified?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}
export interface ApplicationSummary {
  id: string;
  applicationId: string;
  fullName: string;
  email: string;
  phone: string;
  collegeUniversity: string;
  course: string;
  branchStream: string;
  graduationYear: string;
  internshipTrack: string;
  planCode?: string;
  selectedDuration?: string;
  paymentStatus?: string;
  assessmentStatus?: string;
  status: string;
  emailVerified: boolean;
  emailVerifiedAt?: Date;
  studentId?: string;
  submittedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}
export interface ApplicationStats {
  total: number;
  draft: number;
  submitted: number;
  pending: number;
  approved: number;
  rejected: number;
  expired: number;
  emailVerified: number;
  emailUnverified: number;
}
export class ApplicationServiceError extends Error {
  public readonly code: string;
  public readonly status: number;
  constructor(
    code: string,
    message: string,
    status = 400,
  ) {
    super(message);
    this.name = "ApplicationServiceError";
    this.code = code;
    this.status = status;
    Object.setPrototypeOf(
      this,
      ApplicationServiceError.prototype,
    );
  }
}
const ApplicationDb = ApplicationModel;
function cleanString(
  value: unknown,
  maxLength = MAX_TEXT_LENGTH,
): string {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLength);
}
function normalizeEmail(
  value: unknown,
): string {
  return cleanString(
    value,
    MAX_EMAIL_LENGTH,
  ).toLowerCase();
}
function normalizeId(
  value: unknown,
): string {
  return cleanString(
    value,
    120,
  ).toUpperCase();
}
function normalizePhone(
  value: unknown,
): string {
  return cleanString(
    value,
    MAX_PHONE_LENGTH,
  );
}
function normalizeStatus(
  value: unknown,
): string {
  return cleanString(
    value,
    60,
  ).toLowerCase();
}
function asDatabaseRecord(
  value: unknown,
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object"
  ) {
    return {};
  }
  return value as Record<string, unknown>;
}
function booleanValue(
  value: unknown,
): boolean {
  return value === true;
}
function numberValue(
  value: unknown,
  fallback = 0,
): number {
  const result = Number(value);
  return Number.isFinite(result)
    ? result
    : fallback;
}
function objectIdString(
  value: unknown,
): string {
  if (!value) {
    return "";
  }
  try {
    return String(value);
  } catch {
    return "";
  }
}
function dateOrUndefined(
  value: unknown,
): Date | undefined {
  if (
    value instanceof Date &&
    !Number.isNaN(value.getTime())
  ) {
    return value;
  }
  if (
    typeof value === "string" ||
    typeof value === "number"
  ) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return date;
    }
  }
  return undefined;
}
function getOriginalCredentialWindow(application: Record<string, unknown>, student: Record<string, unknown>): { issuedAt: Date; expiresAt: Date } {
  const storedIssued = dateOrUndefined(application.applicantCredentialsIssuedAt);
  const storedExpiry = dateOrUndefined(application.applicantCredentialsExpiresAt);
  const studentIssued = dateOrUndefined(student.credentialsGeneratedAt);
  const studentExpiry = dateOrUndefined(student.credentialsExpiresAt);
  const issuedAt = storedIssued ?? studentIssued;
  const expiresAt = storedExpiry ?? studentExpiry;
  const approvedAt = dateOrUndefined(application.approvedAt);
  if (Boolean(storedIssued) !== Boolean(storedExpiry) || !issuedAt || !expiresAt || !approvedAt ||
      issuedAt.getTime() < approvedAt.getTime() || issuedAt.getTime() > Date.now() ||
      expiresAt.getTime() - issuedAt.getTime() !== APPLICANT_CREDENTIAL_TTL_MS || !studentExpiry || studentExpiry.getTime() !== expiresAt.getTime()) {
    throw new ApplicationServiceError("CREDENTIAL_TIMING_CONFLICT", "Original applicant credential timestamps require reconciliation.", 409);
  }
  return { issuedAt, expiresAt };
}
function isValidEmail(
  email: string,
): boolean {
  if (
    !email ||
    email.length > MAX_EMAIL_LENGTH
  ) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    email,
  );
}
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function isDuplicateKeyError(
  error: unknown,
): boolean {
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error)
  ) {
    return false;
  }
  return Number(
    (error as { code?: unknown }).code,
  ) === 11000;
}
async function ensureDatabase(): Promise<void> {
  await connectDB();
}
function randomApplicationPart(): string {
  return crypto
    .randomBytes(
      Math.ceil(
        APPLICATION_ID_RANDOM_LENGTH / 2,
      ),
    )
    .toString("hex")
    .slice(
      0,
      APPLICATION_ID_RANDOM_LENGTH,
    )
    .toUpperCase();
}
function createApplicationId(): string {
  const year = new Date().getFullYear();
  return [
    APPLICATION_ID_PREFIX,
    year,
    randomApplicationPart(),
  ].join("-");
}
async function generateUniqueApplicationId(): Promise<string> {
  for (
    let attempt = 0;
    attempt < APPLICATION_ID_ATTEMPTS;
    attempt += 1
  ) {
    const applicationId =
      createApplicationId();
    const exists =
      await ApplicationDb.exists({
        applicationId,
      });
    if (!exists) {
      return applicationId;
    }
  }
  throw new ApplicationServiceError(
    "APPLICATION_ID_GENERATION_FAILED",
    "Unable to generate a unique application ID.",
    500,
  );
}
function getVerificationSecret(): string {
  const secret =
    process.env.APPLICATION_VERIFICATION_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.JWT_SECRET ||
    "";
  if (secret.length < 32) {
    throw new ApplicationServiceError(
      "VERIFICATION_SECRET_NOT_CONFIGURED",
      "Application verification secret is not configured correctly.",
      500,
    );
  }
  return secret;
}
function base64UrlEncode(
  value: string,
): string {
  return Buffer
    .from(value, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}
function base64UrlDecode(
  value: string,
): string {
  return Buffer
    .from(
      value
        .replace(/-/g, "+")
        .replace(/_/g, "/"),
      "base64",
    )
    .toString("utf8");
}
function createVerificationToken(
  applicationId: string,
  email: string,
): string {
  const issuedAt = Math.floor(
    Date.now() / 1000,
  );
  const expiresAt =
    issuedAt +
    VERIFICATION_TOKEN_TTL_SECONDS;
  const payload = [
    normalizeId(applicationId),
    normalizeEmail(email),
    issuedAt,
    expiresAt,
  ].join(".");
  const payloadEncoded =
    base64UrlEncode(payload);
  const signature =
    crypto
      .createHmac(
        "sha256",
        getVerificationSecret(),
      )
      .update(
        payloadEncoded,
        "utf8",
      )
      .digest("base64url");
  return [
    payloadEncoded,
    signature,
  ].join(".");
}
function verifyVerificationToken(
  token: string,
): {
  applicationId: string;
  email: string;
} {
  const value = cleanString(
    token,
    MAX_TOKEN_LENGTH,
  );
  if (!value || typeof token !== "string" || token.length > MAX_TOKEN_LENGTH || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  const parts = value.split(".");
  if (parts.length !== 2) {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  const [
    encodedPayload,
    signature,
  ] = parts;
  if (
    !encodedPayload ||
    !signature
  ) {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  const expectedSignature =
    crypto
      .createHmac(
        "sha256",
        getVerificationSecret(),
      )
      .update(
        encodedPayload,
        "utf8",
      )
      .digest("base64url");
  const receivedBuffer =
    Buffer.from(
      signature,
      "utf8",
    );
  const expectedBuffer =
    Buffer.from(
      expectedSignature,
      "utf8",
    );
  if (
    receivedBuffer.length !==
    expectedBuffer.length
  ) {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  if (
    !crypto.timingSafeEqual(
      receivedBuffer,
      expectedBuffer,
    )
  ) {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  let decoded: string;
  try {
    decoded =
      base64UrlDecode(
        encodedPayload,
      );
  } catch {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  const fields = decoded.split(".");
  const applicationId = fields.shift();
  const expiresAtString = fields.pop();
  const issuedAtString = fields.pop();
  const email = fields.join(".");
  const issuedAt =
    Number(issuedAtString);
  const expiresAt =
    Number(expiresAtString);
  if (
    !applicationId ||
    !email ||
    !Number.isSafeInteger(issuedAt) ||
    !Number.isSafeInteger(expiresAt)
  ) {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  const now = Math.floor(
    Date.now() / 1000,
  );
  if (expiresAt <= now) {
    throw new ApplicationServiceError(
      "VERIFICATION_TOKEN_EXPIRED",
      "Email verification link has expired.",
      400,
    );
  }
  if (issuedAt > now + 60) {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  if (
    expiresAt <= issuedAt ||
    expiresAt - issuedAt >
      VERIFICATION_TOKEN_TTL_SECONDS
  ) {
    throw new ApplicationServiceError(
      "INVALID_VERIFICATION_TOKEN",
      "Invalid email verification token.",
      400,
    );
  }
  return {
    applicationId:
      normalizeId(applicationId),
    email:
      normalizeEmail(email),
  };
}
function getApplicationBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || (process.env.NODE_ENV === "production" ? "https://www.cncareers.me" : "http://localhost:3000");
  let url: URL;
  try { url = new URL(configured); } catch { throw new ApplicationServiceError("INVALID_APP_URL", "Application URL is not configured correctly.", 500); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))) {
    throw new ApplicationServiceError("INVALID_APP_URL", "Application URL is not configured correctly.", 500);
  }
  return url.origin;
}
function createVerificationUrl(
  token: string,
): string {
  return (
    `${getApplicationBaseUrl()}` +
    `/api/applications/verify-email` +
    `?token=${encodeURIComponent(token)}`
  );
}
function sanitizeApplication(
  application: Record<string, unknown>,
): ApplicationSummary {
  return {
    id:
      objectIdString(
        application._id,
      ),
    applicationId:
      normalizeId(
        application.applicationId,
      ),
    fullName:
      cleanString(
        application.fullName,
        MAX_NAME_LENGTH,
      ),
    email:
      normalizeEmail(
        application.email,
      ),
    phone:
      normalizePhone(
        application.phone,
      ),
    collegeUniversity:
      cleanString(
        application.collegeUniversity,
        MAX_FIELD_LENGTH,
      ),
    course:
      cleanString(
        application.course,
        MAX_FIELD_LENGTH,
      ),
    branchStream:
      cleanString(
        application.branchStream,
        MAX_FIELD_LENGTH,
      ),
    graduationYear:
      cleanString(
        application.graduationYear,
        30,
      ),
    internshipTrack:
      cleanString(
        application.internshipTrack,
        MAX_FIELD_LENGTH,
      ),
    planCode: cleanString(application.planCode) || undefined,
    selectedDuration: cleanString(application.selectedDuration) || undefined,
    paymentStatus: cleanString(application.paymentStatus) || undefined,
    assessmentStatus: cleanString(application.assessmentStatus) || undefined,
    status: normalizeStatus(application.status),
    emailVerified:
      booleanValue(
        application.emailVerified,
      ),
    emailVerifiedAt:
      dateOrUndefined(
        application.emailVerifiedAt,
      ),
    studentId:
      cleanString(
        application.studentId,
        100,
      ) || undefined,
    submittedAt:
      dateOrUndefined(
        application.submittedAt,
      ),
    createdAt:
      dateOrUndefined(
        application.createdAt,
      ),
    updatedAt:
      dateOrUndefined(
        application.updatedAt,
      ),
  };
}
function requireActor(
  actor: ApplicationActor | undefined,
): ApplicationActor {
  if (
    !actor ||
    !cleanString(
      actor.id,
      200,
    )
  ) {
    throw new ApplicationServiceError(
      "UNAUTHORIZED",
      "Authenticated administrator is required.",
      401,
    );
  }
  return {
    id:
      cleanString(
        actor.id,
        200,
      ),
    role:
      cleanString(
        actor.role,
        100,
      ),
  };
}
function isMainAdminRole(
  role: string | undefined,
): role is MainAdminRole {
  return ["Super Admin", "Admin", "HR"].includes(role ?? "");
}
function requireMainAdmin(
  actor: ApplicationActor | undefined,
): ApplicationActor & { role: MainAdminRole } {
  const safeActor =
    requireActor(actor);
  const actorRole = safeActor.role;
  if (!isMainAdminRole(actorRole)) {
    throw new ApplicationServiceError(
      "FORBIDDEN",
      "Main Admin permission is required.",
      403,
    );
  }
  return { id: safeActor.id, role: actorRole };
}
export async function createApplication(
  input: CreateApplicationInput,
): Promise<
  ServiceResult<{
    application: ApplicationSummary;
    verificationRequired: boolean;
  }>
> {
  try {
    await ensureDatabase();
    const fullName =
      cleanString(
        input?.fullName,
        MAX_NAME_LENGTH,
      );
    const email =
      normalizeEmail(
        input?.email,
      );
    const phone =
      normalizePhone(
        input?.phone,
      );
    if (fullName.length < 3) {
      return {
        success: false,
        message:
          "Full name is required.",
        code:
          "INVALID_FULL_NAME",
      };
    }
    if (!isValidEmail(email)) {
      return {
        success: false,
        message:
          "A valid email address is required.",
        code:
          "INVALID_EMAIL",
      };
    }
    if (
      input?.consentTerms !== true ||
      input?.consentPrivacy !== true ||
      input?.consentDeclaration !== true
    ) {
      return {
        success: false,
        message:
          "Terms, privacy and declaration consent are required.",
        code:
          "CONSENT_REQUIRED",
      };
    }
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) throw new ApplicationServiceError("INVALID_PHONE", "A valid international phone number is required.");
    if (!Array.isArray(input.skills) || input.skills.length < 1 || input.skills.length > 20 || input.skills.some(skill => typeof skill !== "string" || !skill.trim() || skill.trim().length > 80)) throw new ApplicationServiceError("INVALID_SKILLS", "Select between 1 and 20 valid skills.");
    const skills = [...new Map(input.skills.map(skill => [skill.trim().toLowerCase(), skill.trim()])).values()];
    if (await ApplicationDb.exists({ email })) return { success: false, message: "An application already exists for this email address.", code: "APPLICATION_ALREADY_EXISTS" };
    if (input.sendVerificationEmail !== false) { getVerificationSecret(); getApplicationBaseUrl(); }
    const domain = cleanString(input.internshipTrack, 120);
    for (const [field, value, min, max] of [["fullName", input.fullName, 3, 120], ["email", input.email, 3, 254], ["collegeUniversity", input.collegeUniversity, 2, 200], ["course", input.course, 2, 120], ["branchStream", input.branchStream, 2, 120], ["internshipTrack", input.internshipTrack, 2, 120]] as const) {
      if (typeof value !== "string" || value.trim().length < min || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new ApplicationServiceError("INVALID_APPLICATION_PROFILE", `Invalid ${field}.`);
    }
    if (typeof input.graduationYear !== "string" || !/^\d{4}$/.test(input.graduationYear.trim()) || Number(input.graduationYear) < 2020 || Number(input.graduationYear) > 2050) throw new ApplicationServiceError("INVALID_GRADUATION_YEAR", "Graduation year must be between 2020 and 2050.");
    if (!normalizeAssessmentDomain(domain)) throw new ApplicationServiceError("INVALID_DOMAIN", "A valid internship domain is required.");
    const applicationId =
      await generateUniqueApplicationId();
    const now = new Date();
    const application =
      new ApplicationDb({
        flowVersion: 2,
        applicantAccessStatus: "pending",
        enrollmentReviewStatus: "not_ready",
        finalAccountStatus: "not_created",
        internshipDomain: domain,
        applicationId,
        fullName,
        email,
        phone,
        collegeUniversity:
          cleanString(
            input?.collegeUniversity,
            MAX_FIELD_LENGTH,
          ),
        course:
          cleanString(
            input?.course,
            MAX_FIELD_LENGTH,
          ),
        branchStream:
          cleanString(
            input?.branchStream,
            MAX_FIELD_LENGTH,
          ),
        graduationYear:
          cleanString(
            input?.graduationYear,
            30,
          ),
        internshipTrack: domain,
        skills,
        status: "pending",
        emailVerified:
          false,
        consentTerms:
          true,
        consentPrivacy:
          true,
        consentDeclaration:
          true,
        createdAt:
          now,
        updatedAt:
          now,
      });
    await application.save();
    const verificationRequired =
      true;
    if (
      input?.sendVerificationEmail !== false
    ) {
      const token =
        createVerificationToken(
          applicationId,
          email,
        );
      const verificationUrl =
        createVerificationUrl(
          token,
        );
      try {
        const delivery = await sendEmailVerificationEmail({
          email,
          name: fullName,
          verificationUrl,
          expiresInMinutes: 30,
        });
        if (!delivery.success || typeof delivery.messageId !== "string" || !delivery.messageId.trim()) throw new ApplicationServiceError("VERIFICATION_EMAIL_FAILED", "Verification email delivery failed.", 502);
      } catch (emailError) {
        console.error("[ApplicationService] Verification email failed:", emailError instanceof Error ? emailError.name : "UnknownError");
        return {
          success: true,
          message:
            "Application created, but the verification email could not be sent. Please request verification again.",
          code:
            "VERIFICATION_EMAIL_FAILED",
          data: {
            application:
              sanitizeApplication(
                asDatabaseRecord(
                  application.toObject(),
                ),
              ),
            verificationRequired,
          },
        };
      }
    }
    return {
      success: true,
      message:
        "Application created successfully. Please verify your email.",
      code:
        "APPLICATION_CREATED",
      data: {
        application:
          sanitizeApplication(
            asDatabaseRecord(
              application.toObject(),
            ),
          ),
        verificationRequired,
      },
    };
  } catch (error) {
    return handleApplicationError<{
      application: ApplicationSummary;
      verificationRequired: boolean;
    }>(
      "[ApplicationService] createApplication",
      error,
    );
  }
}
export async function submitApplication(
  input: SubmitApplicationInput,
): Promise<
  ServiceResult<ApplicationSummary>
> {
  try {
    await ensureDatabase();
    const applicationId =
      normalizeId(
        input?.applicationId,
      );
    if (!applicationId) {
      return {
        success: false,
        message:
          "Application ID is required.",
        code:
          "INVALID_APPLICATION_ID",
      };
    }
    const application =
      await ApplicationDb
        .findOne({
          applicationId,
        })
        .exec();
    if (!application) {
      return {
        success: false,
        message:
          "Application was not found.",
        code:
          "APPLICATION_NOT_FOUND",
      };
    }
    if (
      application.emailVerified !== true
    ) {
      return {
        success: false,
        message:
          "Please verify your email before submitting the application.",
        code:
          "EMAIL_NOT_VERIFIED",
      };
    }
    const status =
      normalizeStatus(
        application.status,
      );
    if (status === "approved") {
      return {
        success: false,
        message:
          "Application is already approved.",
        code:
          "APPLICATION_ALREADY_APPROVED",
      };
    }
    if (status === "rejected") {
      return {
        success: false,
        message:
          "Application is already rejected.",
        code:
          "APPLICATION_ALREADY_REJECTED",
      };
    }
    if (["submitted", "under_review"].includes(status)) {
      return {
        success: true,
        message:
          "Application has already been submitted and is awaiting review.",
        code:
          "APPLICATION_ALREADY_SUBMITTED",
        data:
          sanitizeApplication(
            asDatabaseRecord(
              application.toObject(),
            ),
          ),
      };
    }
    if (
      status !== "draft" &&
      status !== "pending"
    ) {
      return {
        success: false,
        message:
          "Application is not in a valid submission state.",
        code:
          "INVALID_APPLICATION_STATE",
      };
    }
    if (
      !application.consentTerms ||
      !application.consentPrivacy ||
      !application.consentDeclaration
    ) {
      return {
        success: false,
        message:
          "Required consent is missing.",
        code:
          "CONSENT_REQUIRED",
      };
    }
    const updated = await ApplicationDb.findOneAndUpdate({ _id: application._id, status: application.status, emailVerified: true, consentTerms: true, consentPrivacy: true, consentDeclaration: true }, { $set: { status: "under_review" } }, { new: true, runValidators: true }).exec();
    if (!updated) throw new ApplicationServiceError("APPLICATION_STATE_CHANGED", "Application state changed. Please retry.", 409);
    return {
      success: true,
      message:
        "Application submitted successfully.",
      code:
        "APPLICATION_SUBMITTED",
      data:
        sanitizeApplication(
          asDatabaseRecord(
            updated.toObject(),
          ),
        ),
    };
  } catch (error) {
    return handleApplicationError<ApplicationSummary>(
      "[ApplicationService] submitApplication",
      error,
    );
  }
}
export async function verifyApplicationEmail(
  input: VerifyApplicationEmailInput,
): Promise<
  ServiceResult<ApplicationSummary>
> {
  try {
    await ensureDatabase();
    const verified =
      verifyVerificationToken(
        input?.token,
      );
    const application =
      await ApplicationDb
        .findOne({
          applicationId:
            verified.applicationId,
        })
        .exec();
    if (!application) {
      return {
        success: false,
        message:
          "Application was not found.",
        code:
          "APPLICATION_NOT_FOUND",
      };
    }
    const applicationEmail =
      normalizeEmail(
        application.email,
      );
    if (
      applicationEmail !==
      verified.email
    ) {
      return {
        success: false,
        message:
          "Verification token does not match the application.",
        code:
          "VERIFICATION_EMAIL_MISMATCH",
      };
    }
    const currentStatus = normalizeStatus(application.status);
    if (application.emailVerified === true) return { success: true, message: "Email is already verified.", code: "EMAIL_ALREADY_VERIFIED", data: sanitizeApplication(asDatabaseRecord(application.toObject())) };
    if (!["draft", "pending", "submitted", "under_review"].includes(currentStatus)) throw new ApplicationServiceError("INVALID_APPLICATION_STATE", "Application cannot be verified in its current state.", 409);
    const updated = await ApplicationDb.findOneAndUpdate({ _id: application._id, email: verified.email, status: application.status, emailVerified: { $ne: true } }, { $set: { emailVerified: true, emailVerifiedAt: new Date(), ...( ["draft", "pending", "submitted"].includes(currentStatus) ? { status: "under_review" } : {}) } }, { new: true, runValidators: true }).exec();
    if (!updated) throw new ApplicationServiceError("APPLICATION_STATE_CHANGED", "Application state changed. Please retry.", 409);
    try {
      const confirmation = await sendNotificationEmail({
        email: verified.email,
        name: updated.fullName,
        subject: "CyberNet Careers | Application Received",
        title: "Application Received",
        message: `Your email has been verified and your application is ready for Main Admin review.\nApplication ID: ${updated.applicationId}\nInternship domain: ${updated.internshipTrack}\nYou will receive assessment access instructions if your application is approved. No payment is required at this stage.`,
      });
      if (!confirmation.success || typeof confirmation.messageId !== "string" || !confirmation.messageId.trim()) console.error("[ApplicationService] Application confirmation delivery failed");
    } catch {
      console.error("[ApplicationService] Application confirmation delivery failed");
    }
    return {
      success: true,
      message:
        "Email verified successfully. Your application is now ready for review.",
      code:
        "EMAIL_VERIFIED",
      data:
        sanitizeApplication(
          asDatabaseRecord(
            updated.toObject(),
          ),
        ),
    };
  } catch (error) {
    return handleApplicationError<ApplicationSummary>(
      "[ApplicationService] verifyApplicationEmail",
      error,
    );
  }
}
export async function resendVerificationEmail(
  applicationId: string,
): Promise<ServiceResult> {
  try {
    await ensureDatabase();
    const id =
      normalizeId(
        applicationId,
      );
    if (!id) {
      return {
        success: false,
        message:
          "Application ID is required.",
        code:
          "INVALID_APPLICATION_ID",
      };
    }
    const application =
      await ApplicationDb
        .findOne({
          applicationId: id,
        })
        .exec();
    if (!application) {
      return {
        success: false,
        message:
          "Application was not found.",
        code:
          "APPLICATION_NOT_FOUND",
      };
    }
    if (
      application.emailVerified === true
    ) {
      return {
        success: true,
        message:
          "Email is already verified.",
        code:
          "EMAIL_ALREADY_VERIFIED",
      };
    }
    const status =
      normalizeStatus(
        application.status,
      );
    if (status === "approved") {
      return {
        success: false,
        message:
          "This application has already been approved.",
        code:
          "APPLICATION_ALREADY_APPROVED",
      };
    }
    if (status === "rejected") {
      return {
        success: false,
        message:
          "This application has already been rejected.",
        code:
          "APPLICATION_REJECTED",
      };
    }
    if (!["pending", "under_review", "draft", "submitted"].includes(status)) throw new ApplicationServiceError("INVALID_APPLICATION_STATE", "Application cannot be verified in its current state.", 409);
    const email =
      normalizeEmail(
        application.email,
      );
    const token =
      createVerificationToken(
        application.applicationId,
        email,
      );
    const verificationUrl =
      createVerificationUrl(
        token,
      );
    try {
      const delivery = await sendEmailVerificationEmail({
        email,
        name:
          cleanString(
            application.fullName,
            MAX_NAME_LENGTH,
          ),
        verificationUrl,
        expiresInMinutes: 30,
      });
      if (!delivery.success || typeof delivery.messageId !== "string" || !delivery.messageId.trim()) throw new ApplicationServiceError("VERIFICATION_EMAIL_FAILED", "Verification email delivery failed.", 502);
      return {
        success: true,
        message:
          "Verification email sent successfully.",
        code:
          "VERIFICATION_EMAIL_SENT",
      };
    } catch (emailError) {
      console.error("[ApplicationService] Resend verification email failed:", emailError instanceof Error ? emailError.name : "UnknownError");
      return {
        success: false,
        message:
          "Unable to send verification email right now.",
        code:
          "VERIFICATION_EMAIL_FAILED",
      };
    }
  } catch (error) {
    return handleApplicationError(
      "[ApplicationService] resendVerificationEmail",
      error,
    );
  }
}
export async function getApplication(
  applicationId: string,
): Promise<
  ServiceResult<ApplicationSummary>
> {
  try {
    await ensureDatabase();
    const id =
      normalizeId(
        applicationId,
      );
    if (!id) {
      return {
        success: false,
        message:
          "Application ID is required.",
        code:
          "INVALID_APPLICATION_ID",
      };
    }
    const application =
      await ApplicationDb
        .findOne({
          applicationId: id,
        })
        .lean()
        .exec();
    if (!application) {
      return {
        success: false,
        message:
          "Application was not found.",
        code:
          "APPLICATION_NOT_FOUND",
      };
    }
    return {
      success: true,
      message:
        "Application loaded successfully.",
      data:
        sanitizeApplication(
          asDatabaseRecord(
            application,
          ),
        ),
    };
  } catch (error) {
    return handleApplicationError<ApplicationSummary>(
      "[ApplicationService] getApplication",
      error,
    );
  }
}
export const getApplicationById =
  getApplication;
export async function listApplications(
  input: ApplicationListInput = {},
): Promise<
  ServiceResult<{
    applications: ApplicationSummary[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>
> {
  try {
    await ensureDatabase();
    const requestedPage =
      Math.floor(
        numberValue(
          input?.page,
          DEFAULT_PAGE,
        ),
      );
    const page =
      Math.max(
        DEFAULT_PAGE,
        Math.min(10000, requestedPage),
      );
    const requestedLimit =
      Math.floor(
        numberValue(
          input?.limit,
          DEFAULT_LIMIT,
        ),
      );
    const limit =
      Math.min(
        MAX_LIMIT,
        Math.max(
          1,
          requestedLimit,
        ),
      );
    const filter:
      Record<string, unknown> = {};
    const status =
      normalizeStatus(
        input?.status,
      );
    if (status && status !== "all") {
      filter.status = status.replace(/[- ]/g, "_");
    }
    if (
      typeof input?.emailVerified ===
      "boolean"
    ) {
      filter.emailVerified =
        input.emailVerified;
    }
    const search =
      cleanString(
        input?.search,
        MAX_SEARCH_LENGTH,
      );
    if (search) {
      const escaped =
        escapeRegex(search);
      const regex =
        new RegExp(
          escaped,
          "i",
        );
      filter.$or = [
        {
          applicationId:
            regex,
        },
        {
          fullName:
            regex,
        },
        {
          email:
            regex,
        },
        {
          phone:
            regex,
        },
        {
          studentId:
            regex,
        },
        {
          internshipTrack:
            regex,
        },
      ];
    }
    const skip =
      (page - 1) *
      limit;
    const [
      applications,
      total,
    ] = await Promise.all([
      ApplicationDb
        .find(filter)
        .sort({
          createdAt: -1,
          _id: -1,
        })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      ApplicationDb
        .countDocuments(filter)
        .exec(),
    ]);
    const sanitized =
      (applications as unknown[])
        .map(
          (
            application: unknown,
          ) =>
            sanitizeApplication(
              asDatabaseRecord(
                application,
              ),
            ),
        );
    return {
      success: true,
      message:
        "Applications loaded successfully.",
      data: {
        applications:
          sanitized,
        total,
        page,
        limit,
        totalPages:
          Math.ceil(
            total / limit,
          ),
      },
    };
  } catch (error) {
    return handleApplicationError<{
      applications: ApplicationSummary[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>(
      "[ApplicationService] listApplications",
      error,
    );
  }
}
export async function getApplicationStats():
  Promise<
    ServiceResult<ApplicationStats>
  > {
  try {
    await ensureDatabase();
    const [
      total,
      draft,
      submitted,
      pending,
      approved,
      rejected,
      expired,
      emailVerified,
      emailUnverified,
    ] = await Promise.all([
      ApplicationDb
        .countDocuments({})
        .exec(),
      ApplicationDb
        .countDocuments({
          status: "draft" as never,
        })
        .exec(),
      ApplicationDb
        .countDocuments({
          status: { $in: ["submitted", "under_review"] } as never,
        })
        .exec(),
      ApplicationDb
        .countDocuments({
          status: "pending",
        })
        .exec(),
      ApplicationDb
        .countDocuments({
          status: "approved",
        })
        .exec(),
      ApplicationDb
        .countDocuments({
          status: "rejected",
        })
        .exec(),
      ApplicationDb
        .countDocuments({
          status: "expired" as never,
        })
        .exec(),
      ApplicationDb
        .countDocuments({
          emailVerified: true,
        })
        .exec(),
      ApplicationDb
        .countDocuments({
          emailVerified: {
            $ne: true,
          },
        })
        .exec(),
    ]);
    return {
      success: true,
      message:
        "Application statistics loaded successfully.",
      data: {
        total,
        draft,
        submitted,
        pending,
        approved,
        rejected,
        expired,
        emailVerified,
        emailUnverified,
      },
    };
  } catch (error) {
    return handleApplicationError<ApplicationStats>(
      "[ApplicationService] getApplicationStats",
      error,
    );
  }
}
export async function approveApplication(
  input: ApproveApplicationInput,
): Promise<ServiceResult> {
  try {
    const safeActor =
      requireMainAdmin(
        input?.actor,
      );
    const applicationId =
      normalizeId(
        input?.applicationId,
      );
    if (!applicationId) {
      return {
        success: false,
        message:
          "Application ID is required.",
        code:
          "INVALID_APPLICATION_ID",
      };
    }
    await ensureDatabase();
    if (!/^[a-fA-F0-9]{24}$/.test(safeActor.id)) throw new ApplicationServiceError("UNAUTHORIZED", "Invalid administrator identity.", 401);
    const authorized = await AdminModel.exists({ _id: safeActor.id, role: safeActor.role, isActive: true, isEmailVerified: true, "permissions.applications": true });
    if (!authorized) throw new ApplicationServiceError("FORBIDDEN", "Main Admin application permission is required.", 403);
    const application =
      await ApplicationDb
        .findOne({
          applicationId,
        })
        .lean()
        .exec();
    if (!application) {
      return {
        success: false,
        message:
          "Application was not found.",
        code:
          "APPLICATION_NOT_FOUND",
      };
    }
    const record =
      asDatabaseRecord(
        application,
      );
    const status =
      normalizeStatus(
        record.status,
      );
    if (status === "approved") {
      return {
        success: false,
        message:
          "Application is already approved. Use resend credentials if required.",
        code:
          "APPLICATION_ALREADY_APPROVED",
      };
    }
    if (status === "rejected") {
      return {
        success: false,
        message:
          "A rejected application cannot be approved directly.",
        code:
          "APPLICATION_REJECTED",
      };
    }
    if (
      record.emailVerified !== true
    ) {
      return {
        success: false,
        message:
          "Student email must be verified before approval.",
        code:
          "EMAIL_NOT_VERIFIED",
      };
    }
    if (
      status !== "pending" &&
      status !== "submitted" && status !== "under_review"
    ) {
      return {
        success: false,
        message:
          "Application is not in an approvable state.",
        code:
          "INVALID_APPLICATION_STATE",
      };
    }
    const actor: StudentActor = {
      id:
        safeActor.id,
      role:
        safeActor.role,
    };
    const domain = normalizeAssessmentDomain(cleanString(record.internshipTrack, MAX_FIELD_LENGTH));
    if (!domain || (record.internshipDomain && normalizeAssessmentDomain(cleanString(record.internshipDomain, MAX_FIELD_LENGTH)) !== domain)) {
      throw new ApplicationServiceError("INVALID_DOMAIN", "Application domain is missing or inconsistent.", 409);
    }
    if (record.consentTerms !== true || record.consentPrivacy !== true || record.consentDeclaration !== true) {
      throw new ApplicationServiceError("CONSENT_REQUIRED", "Required applicant consent is missing.", 403);
    }
    if (!isValidEmail(normalizeEmail(record.email))) {
      throw new ApplicationServiceError("INVALID_EMAIL", "Applicant email is invalid.");
    }
    const verifiedAt = dateOrUndefined(record.emailVerifiedAt);
    if (!verifiedAt || verifiedAt.getTime() > Date.now()) throw new ApplicationServiceError("EMAIL_VERIFICATION_EVIDENCE_REQUIRED", "Valid email verification evidence is required before approval.", 409);
    const linked = await StudentModel.exists({ $or: [{ applicationId }, { email: normalizeEmail(record.email) }] });
    if (linked) {
      throw new ApplicationServiceError("STUDENT_IDENTITY_CONFLICT", "An existing linked account requires reconciliation.", 409);
    }
    const empty = (value: unknown): boolean => value === undefined || value === null || value === "";
    const evidenceFields = [
      "applicantId", "studentId", "finalStudentId", "enrollmentId",
      "applicantCredentialsIssuedAt", "applicantCredentialsExpiresAt",
      "approvedAt", "approvedBy", "selectionAssessmentId", "selectionAttemptId",
      "selectionAssessmentDomain", "selectionCompletedAt",
      "planSelectedAt", "planCode", "selectedDuration",
      "internshipId", "paymentId", "paymentPaidAt", "paymentVerifiedAt", "assessmentStartedAt", "assessmentDeadline", "durationMonths", "price", "priceInPaise",
      "razorpayPaymentId", "razorpayOrderId", "enrollmentReviewedAt", "enrollmentReviewedBy",
    ];
    if ([record.assessmentScore, record.selectionAssessmentMarks].some(value => !empty(value) && value !== 0) || evidenceFields.some(field => !empty(record[field])) ||
        !["", "pending"].includes(normalizeStatus(record.applicantAccessStatus)) ||
        !["", "not_started", "not-started"].includes(normalizeStatus(record.assessmentStatus)) ||
        !["", "pending", "not_required", "unpaid"].includes(normalizeStatus(record.paymentStatus)) ||
        !["", "not_ready"].includes(normalizeStatus(record.enrollmentReviewStatus)) ||
        !["", "not_created"].includes(normalizeStatus(record.finalAccountStatus)) ||
        record.internshipEligible === true ||
        ![undefined, null, 1, 2].includes(record.flowVersion as number | null | undefined)) {
      throw new ApplicationServiceError("APPLICATION_STATE_CONFLICT", "Application contains existing workflow evidence and requires manual reconciliation.", 409);
    }
    const needsReconciliation = record.flowVersion !== 2 ||
      record.applicantAccessStatus !== "pending" ||
      record.assessmentStatus !== "not_started" ||
      record.enrollmentReviewStatus !== "not_ready" ||
      record.finalAccountStatus !== "not_created" ||
      !record.internshipDomain || status === "submitted" || record.paymentStatus !== "not_required";
    if (needsReconciliation) {
      if (!/^[a-fA-F0-9]{24}$/.test(safeActor.id)) {
        throw new ApplicationServiceError("UNAUTHORIZED", "Invalid administrator identity.", 401);
      }
      const admin = await AdminModel.exists({ _id: safeActor.id, role: safeActor.role, isActive: true, isEmailVerified: true, "permissions.applications": true });
      if (!admin) throw new ApplicationServiceError("FORBIDDEN", "Main Admin application permission is required.", 403);
      const rawDocument = await ApplicationDb.collection.findOne({ _id: application._id });
      const raw = asDatabaseRecord(rawDocument);
      if (!rawDocument || raw.status !== record.status || raw.email !== record.email ||
          raw.emailVerified !== true || raw.consentTerms !== true || raw.consentPrivacy !== true || raw.consentDeclaration !== true ||
          [raw.assessmentScore, raw.selectionAssessmentMarks].some(value => !empty(value) && value !== 0) || evidenceFields.some(field => !empty(raw[field])) ||
          ["flowVersion", "applicantAccessStatus", "assessmentStatus", "paymentStatus", "enrollmentReviewStatus", "finalAccountStatus", "internshipDomain", "internshipTrack", "internshipEligible"].some(field => !Object.is(raw[field], record[field]))) {
        throw new ApplicationServiceError("APPLICATION_STATE_CHANGED", "Application state changed. Please refresh and retry.", 409);
      }
      const snapshotFields = [...evidenceFields, "assessmentScore", "selectionAssessmentMarks", "flowVersion", "applicantAccessStatus", "assessmentStatus", "paymentStatus", "enrollmentReviewStatus", "finalAccountStatus", "internshipDomain", "internshipTrack", "internshipEligible", "emailVerifiedAt", "updatedAt"];
      const snapshot = Object.fromEntries(snapshotFields.map(field => [field, raw[field] === undefined ? { $exists: false } : { $eq: raw[field] }]));
      const reconciled = await ApplicationDb.collection.updateOne(
        { _id: application._id, status: application.status, email: application.email, emailVerified: true, consentTerms: true, consentPrivacy: true, consentDeclaration: true, ...snapshot },
        { $set: { flowVersion: 2, applicantAccessStatus: "pending", assessmentStatus: "not_started", paymentStatus: "not_required", internshipEligible: false, enrollmentReviewStatus: "not_ready", finalAccountStatus: "not_created", internshipDomain: cleanString(record.internshipTrack, MAX_FIELD_LENGTH), status: status === "submitted" ? "under_review" : status, updatedAt: new Date() } },
      );
      if (reconciled.matchedCount !== 1) {
        throw new ApplicationServiceError("APPLICATION_STATE_CHANGED", "Application state changed. Please refresh and retry.", 409);
      }
    }
    const result = await approveStudentApplication({
      applicationId,
      actor,
      sendCredentials:
        input?.sendCredentials !== false,
    });
    if (!result.success) {
      if (result.code === "INVALID_STUDENT_DATA") console.error("[ApplicationService] Applicant creation validation failed", { code: result.code, stage: "student-approval" });
      return result;
    }
    {
      const [approved, student] = await Promise.all([
        ApplicationDb.findOne({ applicationId }).lean().exec(),
        StudentModel.findOne({ applicationId }).lean().exec(),
      ]);
      if (!approved || !student || approved.status !== "approved" || approved.applicantAccessStatus !== "active" || approved.flowVersion !== 2 || student.flowVersion !== 2 || !approved.applicantId || approved.applicantId !== student.applicantId || approved.studentId !== student.studentId || normalizeAssessmentDomain(student.applicationDomain || "") !== domain || student.dashboardLoginEnabled === true) {
        throw new ApplicationServiceError("APPLICATION_APPROVAL_CONFLICT", "Approval requires applicant identity reconciliation before proceeding.", 409);
      }
      const approvedRecord = asDatabaseRecord(approved);
      const window = getOriginalCredentialWindow(approvedRecord, asDatabaseRecord(student));
      if (!approvedRecord.applicantCredentialsIssuedAt && !approvedRecord.applicantCredentialsExpiresAt) {
        const synchronized = await ApplicationDb.updateOne(
          { _id: approved._id, status: "approved", flowVersion: 2, applicantId: approved.applicantId, applicantAccessStatus: "active", paymentStatus: "not_required",
            applicantCredentialsIssuedAt: null, applicantCredentialsExpiresAt: null },
          { $set: { applicantCredentialsIssuedAt: window.issuedAt, applicantCredentialsExpiresAt: window.expiresAt, updatedAt: new Date() } },
        );
        if (synchronized.matchedCount !== 1) {
          const current = await ApplicationDb.findOne({ applicationId }).lean().exec();
          const currentRecord = asDatabaseRecord(current);
          if (dateOrUndefined(currentRecord.applicantCredentialsIssuedAt)?.getTime() !== window.issuedAt.getTime() ||
              dateOrUndefined(currentRecord.applicantCredentialsExpiresAt)?.getTime() !== window.expiresAt.getTime()) {
            throw new ApplicationServiceError("CREDENTIAL_TIMING_CONFLICT", "Approval was recorded but credential timing requires reconciliation.", 409);
          }
        }
      }
    }
    return result;
  } catch (error) {
    return handleApplicationError(
      "[ApplicationService] approveApplication",
      error,
    );
  }
}
export async function rejectApplication(
  input: RejectApplicationInput,
): Promise<ServiceResult> {
  try {
    const safeActor =
      requireMainAdmin(
        input?.actor,
      );
    const applicationId =
      normalizeId(
        input?.applicationId,
      );
    const reason =
      cleanString(
        input?.reason,
        MAX_REASON_LENGTH,
      );
    if (!applicationId) {
      return {
        success: false,
        message:
          "Application ID is required.",
        code:
          "INVALID_APPLICATION_ID",
      };
    }
    if (reason.length < 3) {
      return {
        success: false,
        message:
          "A valid rejection reason is required.",
        code:
          "REJECTION_REASON_REQUIRED",
      };
    }
    await ensureDatabase();
    if (!/^[a-fA-F0-9]{24}$/.test(safeActor.id)) throw new ApplicationServiceError("UNAUTHORIZED", "Invalid administrator identity.", 401);
    const authorized = await AdminModel.exists({ _id: safeActor.id, role: safeActor.role, isActive: true, isEmailVerified: true, "permissions.applications": true });
    if (!authorized) throw new ApplicationServiceError("FORBIDDEN", "Main Admin application permission is required.", 403);
    const application =
      await ApplicationDb
        .findOne({
          applicationId,
        })
        .exec();
    if (!application) {
      return {
        success: false,
        message:
          "Application was not found.",
        code:
          "APPLICATION_NOT_FOUND",
      };
    }
    const currentStatus =
      normalizeStatus(
        application.status,
      );
    if (
      currentStatus === "approved"
    ) {
      return {
        success: false,
        message:
          "An approved application cannot be rejected.",
        code:
          "APPLICATION_ALREADY_APPROVED",
      };
    }
    if (
      currentStatus === "rejected"
    ) {
      return {
        success: false,
        message:
          "Application is already rejected.",
        code:
          "APPLICATION_ALREADY_REJECTED",
      };
    }
    if (
      application.emailVerified !== true
    ) {
      return {
        success: false,
        message:
          "Student email must be verified before application review.",
        code:
          "EMAIL_NOT_VERIFIED",
      };
    }
    if (
      currentStatus !== "pending" &&
      currentStatus !== "submitted" && currentStatus !== "under_review"
    ) {
      return {
        success: false,
        message:
          "Application is not in a reviewable state.",
        code:
          "INVALID_APPLICATION_STATE",
      };
    }
    const actor: StudentActor = {
      id:
        safeActor.id,
      role:
        safeActor.role,
    };
    const record = asDatabaseRecord(application.toObject());
    if (await StudentModel.exists({ applicationId })) throw new ApplicationServiceError("STUDENT_IDENTITY_CONFLICT", "Linked applicant requires reconciliation before rejection.", 409);
    if (record.applicantId || record.studentId || record.finalStudentId || record.enrollmentId ||
        PROTECTED_PAYMENT_STATES.has(normalizeStatus(record.paymentStatus))) {
      throw new ApplicationServiceError("APPLICATION_STATE_CONFLICT", "Linked or paid applications require reconciliation before rejection.", 409);
    }
    const result =
      await rejectStudentApplication({
        applicationId,
        actor,
        reason,
      });
    if (!result.success) return result;
    try {
      const rejected = await ApplicationDb.findOne({
        _id: application._id,
        applicationId,
        status: "rejected",
        emailVerified: true,
      }).select("applicationId fullName email internshipTrack").lean().exec();
      if (!rejected || normalizeEmail(rejected.email) !== normalizeEmail(application.email) || !isValidEmail(normalizeEmail(rejected.email))) {
        console.error("[ApplicationService] Rejection notification identity verification failed");
        return { ...result, message: "Application rejected successfully. Notification could not be confirmed." };
      }
      const notification = await sendNotificationEmail({
        email: normalizeEmail(rejected.email),
        name: cleanString(rejected.fullName, MAX_NAME_LENGTH),
        subject: "CyberNet Careers | Application Status Update",
        title: "Application Review Completed",
        message: `Thank you for your interest in CyberNet Technology. Following review, your application has not been selected for the next stage.\nApplication ID: ${rejected.applicationId}\nInternship domain: ${rejected.internshipTrack}\nNo assessment access or payment is required for this application.`,
      });
      if (!notification.success || typeof notification.messageId !== "string" || !notification.messageId.trim()) {
        console.error("[ApplicationService] Rejection notification failed");
        return { ...result, message: "Application rejected successfully. Notification could not be confirmed." };
      }
    } catch {
      console.error("[ApplicationService] Rejection notification failed");
      return { ...result, message: "Application rejected successfully. Notification could not be confirmed." };
    }
    return result;
  } catch (error) {
    return handleApplicationError(
      "[ApplicationService] rejectApplication",
      error,
    );
  }
}
export async function resendCredentials(
  input: ResendCredentialsInput,
): Promise<ServiceResult> {
  try {
    const safeActor =
      requireMainAdmin(
        input?.actor,
      );
    const studentId =
      normalizeId(
        input?.studentId,
      );
    if (!studentId) {
      return {
        success: false,
        message:
          "Student ID is required.",
        code:
          "INVALID_STUDENT_ID",
      };
    }
    const actor: StudentActor = {
      id:
        safeActor.id,
      role:
        safeActor.role,
    };
    await ensureDatabase();
    if (!/^[a-fA-F0-9]{24}$/.test(safeActor.id)) throw new ApplicationServiceError("UNAUTHORIZED", "Invalid administrator identity.", 401);
    const authorized = await AdminModel.exists({ _id: safeActor.id, role: safeActor.role, isActive: true, isEmailVerified: true, "permissions.applications": true });
    if (!authorized) throw new ApplicationServiceError("FORBIDDEN", "Main Admin application permission is required.", 403);
    const students = await StudentModel.find({ $or: [{ studentId }, { applicantId: studentId }] }).limit(2).lean().exec();
    if (students.length !== 1) throw new ApplicationServiceError("STUDENT_IDENTITY_CONFLICT", "A unique student account is required.", 409);
    const student = students[0];
    const applications = await ApplicationDb.find({ applicationId: student.applicationId }).limit(2).lean().exec();
    const application = applications[0];
    if (applications.length !== 1 || !application || application.status !== "approved" || application.emailVerified !== true || application.studentId !== student.studentId || normalizeEmail(application.email) !== normalizeEmail(student.email)) {
      throw new ApplicationServiceError("APPLICATION_IDENTITY_CONFLICT", "Approved applicant identity must be reconciled before credentials can be regenerated.", 409);
    }
    const domain = normalizeAssessmentDomain(application.internshipTrack || "");
    const appRecord = asDatabaseRecord(application);
    const studentRecord = asDatabaseRecord(student);
    const now = Date.now();
    const { expiresAt } = getOriginalCredentialWindow(appRecord, studentRecord);
    const studentDeadline = dateOrUndefined(studentRecord.credentialsExpiresAt);
    if (!appRecord.applicantCredentialsIssuedAt || !appRecord.applicantCredentialsExpiresAt ||
        !studentDeadline || studentDeadline.getTime() !== expiresAt.getTime() || now >= expiresAt.getTime()) {
      throw new ApplicationServiceError("APPLICANT_ACCESS_EXPIRED", "Assessment credentials are expired or require timing reconciliation.", 409);
    }
    if (student.flowVersion !== 2 || application.flowVersion !== 2 ||
        application.applicantAccessStatus !== "active" || !application.applicantId ||
        application.applicantId !== student.applicantId || !domain ||
        normalizeAssessmentDomain(student.applicationDomain || "") !== domain ||
        student.dashboardLoginEnabled === true || studentRecord.initialCredentialsRevokedAt || studentRecord.journeyExpired === true ||
        PROTECTED_PAYMENT_STATES.has(normalizeStatus(studentRecord.paymentStatus)) || studentRecord.paymentVerifiedAt || studentRecord.razorpayPaymentId ||
        studentRecord.studentOpsApprovalStatus === "approved" ||
        studentRecord.loginEnabled !== true || studentRecord.accountLocked === true ||
        studentRecord.applicationStatus !== "approved" ||
        PROTECTED_PAYMENT_STATES.has(normalizeStatus(appRecord.paymentStatus)) ||
        appRecord.finalStudentId || appRecord.enrollmentId) {
      throw new ApplicationServiceError("APPLICANT_ACCESS_CONFLICT", "Only active assessment credentials may be regenerated by Main Admin.", 409);
    }
    const resolvedStudentId = normalizeId(student.studentId);
    if (!resolvedStudentId) {
      throw new ApplicationServiceError("STUDENT_IDENTITY_CONFLICT", "A valid student account ID is required.", 409);
    }
    return await resendStudentCredentials({
      studentId: resolvedStudentId,
      actor,
    });
  } catch (error) {
    return handleApplicationError(
      "[ApplicationService] resendCredentials",
      error,
    );
  }
}
export async function getApplicationStatus(
  applicationId: string,
): Promise<
  ServiceResult<{
    applicationId: string;
    status: string;
    emailVerified: boolean;
    studentId?: string;
  }>
> {
  try {
    await ensureDatabase();
    const id =
      normalizeId(
        applicationId,
      );
    if (!id) {
      return {
        success: false,
        message:
          "Application ID is required.",
        code:
          "INVALID_APPLICATION_ID",
      };
    }
    const application =
      await ApplicationDb
        .findOne({
          applicationId: id,
        })
        .select(
          "applicationId status emailVerified emailVerifiedAt studentId",
        )
        .lean()
        .exec();
    if (!application) {
      return {
        success: false,
        message:
          "Application was not found.",
        code:
          "APPLICATION_NOT_FOUND",
      };
    }
    return {
      success: true,
      message:
        "Application status loaded successfully.",
      data: {
        applicationId:
          normalizeId(
            application.applicationId,
          ),
        status:
          normalizeStatus(
            application.status,
          ),
        emailVerified:
          application.emailVerified ===
          true,
        studentId:
          cleanString(
            application.studentId,
            100,
          ) || undefined,
      },
    };
  } catch (error) {
    return handleApplicationError<{
      applicationId: string;
      status: string;
      emailVerified: boolean;
      studentId?: string;
    }>(
      "[ApplicationService] getApplicationStatus",
      error,
    );
  }
}
function handleApplicationError<
  T = unknown,
>(
  context: string,
  error: unknown,
): ServiceResult<T> {
  if (
    error instanceof
    ApplicationServiceError
  ) {
    return {
      success: false,
      message:
        error.message,
      code:
        error.code,
    };
  }
  if (error instanceof Error && error.name === "ValidationError") {
    const fields = asDatabaseRecord(asDatabaseRecord(error).errors);
    console.error(context, { name: error.name, fields: Object.keys(fields).filter(field => /^[a-zA-Z0-9_.]{1,120}$/.test(field)).slice(0, 50) });
    return { success: false, message: "Application details failed validation.", code: "VALIDATION_ERROR" };
  }
  if (
    isDuplicateKeyError(
      error,
    )
  ) {
    console.error(context, error instanceof Error ? error.name : "UnknownError");
    return {
      success: false,
      message:
        "A duplicate application already exists.",
      code:
        "DUPLICATE_APPLICATION",
    };
  }
  console.error(context, error instanceof Error ? error.name : "UnknownError");
  return {
    success: false,
    message:
      "Unable to process application request right now. Please try again later.",
    code:
      "INTERNAL_SERVER_ERROR",
  };
}
const applicationService = {
  createApplication,
  submitApplication,
  verifyApplicationEmail,
  resendVerificationEmail,
  getApplication,
  getApplicationById,
  getApplicationStatus,
  listApplications,
  getApplicationStats,
  approveApplication,
  rejectApplication,
  resendCredentials,
};
export default applicationService;
