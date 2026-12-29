import { awaitingCredentialDelivery } from "@/lib/enrollment-delivery";
import "server-only";
import StudentModel from "@/models/Student";
import Payment, { hasVerifiedPaymentEvidence } from "@/models/Payment";
import { ASSESSMENT_CONSTANTS, getAssessmentAttemptModel, getVerifiedAssessmentPlanEligibility } from "@/models/AssessmentAttempt";
import { normalizeAssessmentDomain } from "@/models/Assessment";
import Application, { INTERNSHIP_PLAN_PRICES, INTERNSHIP_PLAN_PRICES_IN_PAISE } from "@/models/Application";
import connectDB from "@/lib/db";
import {
  createHmac,
  randomInt,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import {
  getStudentAdminModel,
  canStudentAdminReviewVerifiedEnrollment,
  canStudentAdminIssueEnrollmentCredentials,
  requireStudentAdminSessionPermission,
  STUDENT_ADMIN_SECURITY_LIMITS,
  type StudentAdminPermission,
  type StudentAdminSessionContext,
} from "@/models/StudentAdmin";
import { recordVerifiedPayment, approveStudentOperations, generateDashboardCredentials, reconcileStudentEnrollment, updateDashboardStatus, listStudentOperationsDashboardRecords, type StudentOperationsDashboardQuery } from "@/services/student.service";
import {
  getStudentOperationsModel,
  getStudentOperationsWeeklyAssessmentSchedule,
  canStudentOperationsApprove,
  canStudentOperationsGenerateCredentials,
  canStudentOperationsRegenerateCredentials,
  hasStudentOperationsApproval,
  canStudentOperationsActivateDashboard,
  canStudentOperationsAccessTrainingModule,
  isStudentOperationsSessionValid,
  STUDENT_OPERATIONS_INTERNSHIP_PLANS,
  STUDENT_OPERATIONS_FLOW_LIMITS as MODEL_FLOW_LIMITS,
  type StudentOperationsTrainingModule,
} from "@/models/StudentOperations";
import { hashPassword, getVerifiedMainAdminFromToken } from "@/lib/auth";
import { getWeeklyAssessmentEnrollmentWindow } from "@/models/WeeklyAssessment";
import {
  sendNotificationEmail,
  sendStudentAdminOtpEmail,
  sendStudentAdminRegistrationConfirmationEmail,
} from "@/services/email.service";
export type StudentAdminRegistrationInput = {
  fullName: string;
  email: string;
  phone: string;
  username: string;
  password: string;
  invitationKey: string;
};
export type StudentAdminRegistrationResult = {
  success: true;
  message: string;
  adminId: string;
  email: string;
  username: string;
  expiresInMinutes: number;
  emailSent: boolean;
};
export type StudentAdminVerificationResult = {
  success: true;
  message: string;
  adminId: string;
  username: string;
  email: string;
  active: true;
  confirmationEmailSent: boolean;
};
export type StudentAdminResendOtpInput = {
  email: string;
};
export type StudentAdminVerifyOtpInput = {
  email: string;
  otp: string;
};
export type StudentAdminResendOtpResult = {
  success: true;
  message: string;
  email: string;
  expiresInMinutes: number;
  emailSent: boolean;
};
export interface StudentOperationsActor {
  authenticatedAdminId: string;
  session: StudentAdminSessionContext;
}
export class StudentOperationsServiceError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(
    code: string,
    message: string,
    statusCode = 400,
  ) {
    super(message);
    this.name = "StudentOperationsServiceError";
    this.code = code;
    this.statusCode = statusCode;
  }
}
export const STUDENT_OPERATIONS_FLOW_LIMITS = Object.freeze({
  PLAN_SELECTION_HOURS: MODEL_FLOW_LIMITS.PLAN_SELECTION_HOURS,
  CHECKOUT_MINUTES: MODEL_FLOW_LIMITS.CHECKOUT_EXPIRY_MINUTES,
  INITIAL_CREDENTIALS_DAYS: MODEL_FLOW_LIMITS.INITIAL_CREDENTIALS_EXPIRY_DAYS,
  CREDENTIAL_VALIDITY: "internship-end" as const,
  CURRENCY: "INR",
  WEEKLY_ASSESSMENT_QUESTION_COUNT: 30,
  WEEKLY_ASSESSMENT_DURATION_MINUTES: 15,
  WEEKLY_ASSESSMENT_TIMEZONE: "Asia/Kolkata",
  WEEKLY_ASSESSMENT_DAY: "enrollment-relative",
  APPLICANT_CREDENTIAL_VALIDITY_HOURS: 72,
  EXPIRY_RESETS_ON_RETRY: false,
  WEEKLY_ASSESSMENT_PASSING_REQUIRED: false,
});
export const STUDENT_OPERATIONS_PLAN_CONFIG = Object.freeze({
  ONE_MONTH: Object.freeze({
    code: "ONE_MONTH",
    name: "1 Month",
    durationMonths: STUDENT_OPERATIONS_INTERNSHIP_PLANS.ONE_MONTH.durationMonths,
    durationDays: STUDENT_OPERATIONS_INTERNSHIP_PLANS.ONE_MONTH.durationDays,
    maximumWeekNumber: STUDENT_OPERATIONS_INTERNSHIP_PLANS.ONE_MONTH.maximumWeekNumber,
    amount: INTERNSHIP_PLAN_PRICES.ONE_MONTH,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.ONE_MONTH,
    currency: STUDENT_OPERATIONS_INTERNSHIP_PLANS.ONE_MONTH.currency,
  }),
  THREE_MONTHS: Object.freeze({
    code: "THREE_MONTHS",
    name: "3 Months",
    durationMonths: STUDENT_OPERATIONS_INTERNSHIP_PLANS.THREE_MONTHS.durationMonths,
    durationDays: STUDENT_OPERATIONS_INTERNSHIP_PLANS.THREE_MONTHS.durationDays,
    maximumWeekNumber: STUDENT_OPERATIONS_INTERNSHIP_PLANS.THREE_MONTHS.maximumWeekNumber,
    amount: INTERNSHIP_PLAN_PRICES.THREE_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.THREE_MONTHS,
    currency: STUDENT_OPERATIONS_INTERNSHIP_PLANS.THREE_MONTHS.currency,
  }),
  SIX_MONTHS: Object.freeze({
    code: "SIX_MONTHS",
    name: "6 Months",
    durationMonths: STUDENT_OPERATIONS_INTERNSHIP_PLANS.SIX_MONTHS.durationMonths,
    durationDays: STUDENT_OPERATIONS_INTERNSHIP_PLANS.SIX_MONTHS.durationDays,
    maximumWeekNumber: STUDENT_OPERATIONS_INTERNSHIP_PLANS.SIX_MONTHS.maximumWeekNumber,
    amount: INTERNSHIP_PLAN_PRICES.SIX_MONTHS,
    amountInPaise: INTERNSHIP_PLAN_PRICES_IN_PAISE.SIX_MONTHS,
    currency: STUDENT_OPERATIONS_INTERNSHIP_PLANS.SIX_MONTHS.currency,
  }),
});
export type StudentOperationsPlanCode =
  keyof typeof STUDENT_OPERATIONS_PLAN_CONFIG;
export type StudentOperationsPlan =
  (typeof STUDENT_OPERATIONS_PLAN_CONFIG)[StudentOperationsPlanCode];
const OTP_LENGTH =
  STUDENT_ADMIN_SECURITY_LIMITS.OTP_LENGTH;
const OTP_TTL_MINUTES =
  STUDENT_ADMIN_SECURITY_LIMITS.OTP_EXPIRY_MINUTES;
const OTP_TTL_MS =
  OTP_TTL_MINUTES * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS =
  STUDENT_ADMIN_SECURITY_LIMITS.OTP_RESEND_COOLDOWN_SECONDS *
  1000;
const MAX_OTP_ATTEMPTS =
  STUDENT_ADMIN_SECURITY_LIMITS.OTP_MAX_ATTEMPTS;
const MAX_OTP_RESENDS =
  STUDENT_ADMIN_SECURITY_LIMITS.OTP_MAX_RESENDS;
const MIN_PASSWORD_LENGTH =
  STUDENT_ADMIN_SECURITY_LIMITS.MIN_PASSWORD_LENGTH;
const MAX_PASSWORD_LENGTH =
  STUDENT_ADMIN_SECURITY_LIMITS.MAX_PASSWORD_LENGTH;
const MAX_INVITATION_KEY_LENGTH = 512;
const MAX_NAME_LENGTH = 120;
const MAX_PHONE_LENGTH = 20;
const MAX_USERNAME_LENGTH = 30;
const EMAIL_PATTERN =
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])$/;
const PHONE_PATTERN =
  /^\+?[1-9]\d{6,14}$/;
const OTP_HASH_PATTERN =
  /^[a-f0-9]{64}$/i;
const REGISTRATION_ACTOR =
  "private-self-registration";
const DAY_MS =
  24 * 60 * 60 * 1000;
type PlainRecord =
  Record<string, unknown>;
function isRecord(
  value: unknown,
): value is PlainRecord {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}
function isValidDate(
  value: unknown,
): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}
function clean(
  value: unknown,
  maxLength: number,
): string {
  if (typeof value !== "string") {
    return "";
  }
  if (
    value.length > maxLength * 4 ||
    /[\x00-\x1f\x7f]/.test(value)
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
function normalizeEmail(
  value: unknown,
): string {
  return clean(value, 254).toLowerCase();
}
function normalizeUsername(
  value: unknown,
): string {
  return clean(
    value,
    MAX_USERNAME_LENGTH,
  ).toLowerCase();
}
function requireEmail(
  value: unknown,
): string {
  const email = normalizeEmail(value);
  if (!EMAIL_PATTERN.test(email) || /[\x00-\x1f\x7f]/.test(email)) {
    throw new StudentOperationsServiceError(
      "INVALID_EMAIL",
      "Enter a valid email address.",
    );
  }
  return email;
}
function getRequiredSecret(
  name: string,
): string {
  const value = process.env[name]?.trim();
  if (!value || Buffer.byteLength(value, "utf8") < 32 || Buffer.byteLength(value, "utf8") > 2048 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new StudentOperationsServiceError(
      "REGISTRATION_NOT_CONFIGURED",
      "Student Admin registration is temporarily unavailable.",
      503,
    );
  }
  return value;
}
function getOtpSecret(): string {
  return getRequiredSecret(
    "STUDENT_ADMIN_OTP_SECRET",
  );
}
function getInvitationSecret(): string {
  return getRequiredSecret(
    "STUDENT_ADMIN_REGISTRATION_KEY",
  );
}
function safeSecretCompare(
  provided: string,
  expected: string,
): boolean {
  if (!provided || !expected) {
    return false;
  }
  const comparisonKey =
    randomBytes(32);
  const left = createHmac(
    "sha256",
    comparisonKey,
  )
    .update(provided)
    .digest();
  const right = createHmac(
    "sha256",
    comparisonKey,
  )
    .update(expected)
    .digest();
  return timingSafeEqual(left, right);
}
function createOtp(): string {
  return randomInt(
    0,
    10 ** OTP_LENGTH,
  )
    .toString()
    .padStart(OTP_LENGTH, "0");
}
function hashOtp(
  email: string,
  otp: string,
): string {
  return createHmac(
    "sha256",
    getOtpSecret(),
  )
    .update(
      `${normalizeEmail(email)}:${otp}`,
    )
    .digest("hex");
}
function isMatchingOtp(
  providedHash: string,
  expectedHash: string,
): boolean {
  if (
    !OTP_HASH_PATTERN.test(providedHash) ||
    !OTP_HASH_PATTERN.test(expectedHash)
  ) {
    return false;
  }
  return timingSafeEqual(
    Buffer.from(providedHash, "hex"),
    Buffer.from(expectedHash, "hex"),
  );
}
function generateAdminId(): string {
  const year =
    new Date().getUTCFullYear();
  const suffix = randomBytes(8)
    .toString("hex")
    .toUpperCase();
  return `CN-OPS-ADMIN-${year}-${suffix}`;
}
function validateRegistration(
  input: StudentAdminRegistrationInput,
) {
  if (!isRecord(input)) {
    throw new StudentOperationsServiceError(
      "INVALID_INPUT",
      "Registration details are invalid.",
    );
  }
  const fullName = clean(
    input.fullName,
    MAX_NAME_LENGTH,
  );
  const email = requireEmail(input.email);
  const phone = clean(
    input.phone,
    MAX_PHONE_LENGTH,
  ).replace(/[\s()-]/g, "");
  const username =
    normalizeUsername(input.username);
  const password =
    typeof input.password === "string"
      ? input.password
      : "";
  if (
    fullName.length < 2 ||
    /[\r\n]/.test(fullName)
  ) {
    throw new StudentOperationsServiceError(
      "INVALID_NAME",
      "Enter a valid full name.",
    );
  }
  if (!PHONE_PATTERN.test(phone)) {
    throw new StudentOperationsServiceError(
      "INVALID_PHONE",
      "Enter a valid phone number with country code.",
    );
  }
  if (
    username.length < 3 ||
    username.length > MAX_USERNAME_LENGTH ||
    !USERNAME_PATTERN.test(username)
  ) {
    throw new StudentOperationsServiceError(
      "INVALID_USERNAME",
      "Username must contain 3–30 valid characters.",
    );
  }
  if (
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH ||
    password.trim() !== password ||
    /[\r\n\u0000]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/\d/.test(password)
  ) {
    throw new StudentOperationsServiceError(
      "WEAK_PASSWORD",
      "Password must contain 10–128 characters, uppercase, lowercase and a number.",
    );
  }
  return {
    fullName,
    email,
    phone,
    username,
    password,
  };
}
function getEmailDeliveryMessage(): string {
  return "Registration was saved, but email provider acceptance could not be confirmed. Request another OTP after the cooldown.";
}
async function sendOtp(
  email: string,
  name: string,
  otp: string,
): Promise<boolean> {
  try {
    const result = await sendStudentAdminOtpEmail({
      email,
      name,
      otp,
      expiresInMinutes: OTP_TTL_MINUTES,
    });
    return result.success === true && typeof result.messageId === "string" && result.messageId.trim().length > 0;
  } catch {
    return false;
  }
}
export async function registerStudentAdmin(
  input: StudentAdminRegistrationInput,
): Promise<StudentAdminRegistrationResult> {
  const normalized =
    validateRegistration(input);
  const invitationKey =
    typeof input.invitationKey === "string" &&
    input.invitationKey.length <=
      MAX_INVITATION_KEY_LENGTH
      ? input.invitationKey
      : "";
  if (
    !safeSecretCompare(
      invitationKey,
      getInvitationSecret(),
    )
  ) {
    throw new StudentOperationsServiceError(
      "INVALID_INVITATION",
      "Registration invitation is invalid or expired.",
      403,
    );
  }
  const StudentAdmin =
    await getStudentAdminModel();
  const existing = await StudentAdmin.findOne({
    $or: [
      { email: normalized.email },
      { username: normalized.username },
    ],
  })
    .select("_id email username")
    .lean()
    .exec();
  if (existing) {
    if (existing.email === normalized.email) {
      throw new StudentOperationsServiceError(
        "EMAIL_ALREADY_REGISTERED",
        "An account with this email already exists.",
        409,
      );
    }
    throw new StudentOperationsServiceError(
      "USERNAME_UNAVAILABLE",
      "This username is already in use.",
      409,
    );
  }
  const passwordHash =
    await hashPassword(normalized.password);
  if (
    typeof passwordHash !== "string" ||
    !passwordHash.startsWith("scrypt$")
  ) {
    throw new StudentOperationsServiceError(
      "PASSWORD_HASH_FAILED",
      "Unable to securely create the account.",
      500,
    );
  }
  const otp = createOtp();
  const otpHash = hashOtp(
    normalized.email,
    otp,
  );
  let adminId = "";
  let created = false;
  for (
    let attempt = 0;
    attempt < 3;
    attempt += 1
  ) {
    adminId = generateAdminId();
    const now = new Date();
    try {
      await StudentAdmin.create({
        adminId,
        username: normalized.username,
        fullName: normalized.fullName,
        email: normalized.email,
        phone: normalized.phone,
        password: passwordHash,
        role: "Student Operations Admin",
        designation:
          "Student Operations Administrator",
        department: "Student Operations",
        registrationSource: REGISTRATION_ACTOR,
        registrationStatus:
          "pending-verification",
        isActive: false,
        isEmailVerified: false,
        mainAdminApprovalStatus: "pending",
        emailOtpHash: otpHash,
        emailOtpExpiresAt: new Date(
          now.getTime() + OTP_TTL_MS,
        ),
        emailOtpAttempts: 0,
        emailOtpSentAt: now,
        emailOtpResendCount: 0,
        createdBy: REGISTRATION_ACTOR,
        updatedBy: REGISTRATION_ACTOR,
      });
      created = true;
      break;
    } catch (error) {
      if (
        !isRecord(error) ||
        error.code !== 11000
      ) {
        throw error;
      }
      const duplicateKey =
        isRecord(error.keyValue)
          ? error.keyValue
          : {};
      if (duplicateKey.email) {
        throw new StudentOperationsServiceError(
          "EMAIL_ALREADY_REGISTERED",
          "An account with this email already exists.",
          409,
        );
      }
      if (duplicateKey.username) {
        throw new StudentOperationsServiceError(
          "USERNAME_UNAVAILABLE",
          "This username is already in use.",
          409,
        );
      }
      if (!duplicateKey.adminId) {
        throw new StudentOperationsServiceError(
          "REGISTRATION_CONFLICT",
          "Registration conflicts with an existing account.",
          409,
        );
      }
    }
  }
  if (!created) {
    throw new StudentOperationsServiceError(
      "ADMIN_ID_GENERATION_FAILED",
      "Unable to create the Student Admin account.",
      503,
    );
  }
  const emailSent = await sendOtp(
    normalized.email,
    normalized.fullName,
    otp,
  );
  return {
    success: true,
    message: emailSent
      ? "Registration saved. Check your email for the verification code."
      : getEmailDeliveryMessage(),
    adminId,
    email: normalized.email,
    username: normalized.username,
    expiresInMinutes: OTP_TTL_MINUTES,
    emailSent,
  };
}
export async function verifyStudentAdminRegistrationOtp(
  input: StudentAdminVerifyOtpInput,
): Promise<StudentAdminVerificationResult> {
  const email = requireEmail(input?.email);
  const otp =
    typeof input?.otp === "string"
      ? input.otp.trim()
      : "";
  if (otp.length !== OTP_LENGTH || !/^\d+$/.test(otp)) {
    throw new StudentOperationsServiceError(
      "INVALID_OTP",
      "Enter the six-digit verification code.",
    );
  }
  const StudentAdmin =
    await getStudentAdminModel();
  const admin = await StudentAdmin.findOne({
    email,
  })
    .select("+emailOtpHash")
    .exec();
  if (!admin) {
    throw new StudentOperationsServiceError(
      "REGISTRATION_NOT_FOUND",
      "Registration was not found.",
      404,
    );
  }
  if (
    admin.registrationStatus === "active" &&
    admin.isEmailVerified &&
    admin.isActive
  ) {
    throw new StudentOperationsServiceError(
      "ALREADY_VERIFIED",
      "This account is already verified.",
      409,
    );
  }
  if (
    admin.registrationStatus !==
      "pending-verification" ||
    admin.mainAdminApprovalStatus !== "pending"
  ) {
    throw new StudentOperationsServiceError(
      "REGISTRATION_NOT_PENDING",
      "This registration cannot be verified.",
      409,
    );
  }
  const now = new Date();
  if (
    !isValidDate(admin.emailOtpExpiresAt) ||
    admin.emailOtpExpiresAt.getTime() <=
      now.getTime()
  ) {
    throw new StudentOperationsServiceError(
      "OTP_EXPIRED",
      "Verification code expired. Request another code.",
      410,
    );
  }
  if (
    admin.emailOtpAttempts >= MAX_OTP_ATTEMPTS
  ) {
    throw new StudentOperationsServiceError(
      "OTP_ATTEMPTS_EXCEEDED",
      "Too many incorrect codes. Request another code.",
      429,
    );
  }
  const storedHash =
    typeof admin.emailOtpHash === "string"
      ? admin.emailOtpHash
      : "";
  if (!OTP_HASH_PATTERN.test(storedHash)) {
    throw new StudentOperationsServiceError(
      "OTP_UNAVAILABLE",
      "Request a new verification code.",
      409,
    );
  }
  const suppliedHash =
    hashOtp(email, otp);
  const verificationFilter = {
    _id: admin._id,
    registrationStatus:
      "pending-verification" as const,
    mainAdminApprovalStatus: "pending" as const,
    isEmailVerified: false,
    isActive: false,
    emailOtpHash: storedHash,
    emailOtpExpiresAt: { $gt: now },
    emailOtpAttempts: {
      $lt: MAX_OTP_ATTEMPTS,
    },
  };
  if (!isMatchingOtp(suppliedHash, storedHash)) {
    const updated =
      await StudentAdmin.updateOne(
        verificationFilter,
        {
          $inc: {
            emailOtpAttempts: 1,
          },
          $set: {
            updatedBy: REGISTRATION_ACTOR,
          },
        },
        {
          runValidators: true,
        },
      ).exec();
    if (updated.modifiedCount !== 1) {
      throw new StudentOperationsServiceError(
        "OTP_INVALID_OR_EXPIRED",
        "Verification code is invalid or expired.",
        409,
      );
    }
    throw new StudentOperationsServiceError(
      "OTP_INVALID",
      "Verification code is incorrect.",
    );
  }
  const activation =
    await StudentAdmin.updateOne(
      verificationFilter,
      {
        $set: {
          registrationStatus: "active",
          isEmailVerified: true,
          isActive: true,
          emailVerifiedAt: now,
          registrationCompletedAt: now,
          emailOtpHash: null,
          emailOtpExpiresAt: null,
          emailOtpAttempts: 0,
          updatedBy: REGISTRATION_ACTOR,
        },
        $push: {
          auditHistory: {
            $each: [
              {
                action:
                  "REGISTRATION_EMAIL_VERIFIED",
                performedBy: admin.adminId,
                performedByRole:
                  "Student Operations Admin",
                reason:
                  "Registration email verification completed.",
                createdAt: now,
              },
            ],
            $slice: -200,
          },
        },
      },
      {
        runValidators: true,
      },
    ).exec();
  if (activation.modifiedCount !== 1) {
    throw new StudentOperationsServiceError(
      "VERIFICATION_CONFLICT",
      "Verification has expired or already been completed.",
      409,
    );
  }
  let confirmationEmailSent = false;
  try {
    const result = await sendStudentAdminRegistrationConfirmationEmail({
      email,
      name: admin.fullName,
      adminId: admin.adminId,
      username: admin.username,
    });
    confirmationEmailSent = result.success === true && typeof result.messageId === "string" && result.messageId.trim().length > 0;
  } catch {
    confirmationEmailSent = false;
  }
  return {
    success: true,
    message:
      "Email verified successfully. Operational access requires Main Admin approval.",
    adminId: admin.adminId,
    username: admin.username,
    email,
    active: true,
    confirmationEmailSent,
  };
}
export async function resendStudentAdminRegistrationOtp(
  input: StudentAdminResendOtpInput,
): Promise<StudentAdminResendOtpResult> {
  const email = requireEmail(input?.email);
  const StudentAdmin =
    await getStudentAdminModel();
  const admin = await StudentAdmin.findOne({
    email,
    registrationStatus:
      "pending-verification",
    mainAdminApprovalStatus: "pending",
    isEmailVerified: false,
    isActive: false,
  })
    .select(
      "_id fullName email emailOtpSentAt emailOtpResendCount",
    )
    .exec();
  if (!admin) {
    throw new StudentOperationsServiceError(
      "REGISTRATION_NOT_PENDING",
      "A pending registration was not found.",
      404,
    );
  }
  const now = new Date();
  if (isValidDate(admin.emailOtpSentAt)) {
    const remaining =
      OTP_RESEND_COOLDOWN_MS -
      (
        now.getTime() -
        admin.emailOtpSentAt.getTime()
      );
    if (remaining > 0) {
      throw new StudentOperationsServiceError(
        "OTP_RESEND_COOLDOWN",
        `Please wait ${Math.ceil(
          remaining / 1000,
        )} seconds before requesting another code.`,
        429,
      );
    }
  }
  if (
    admin.emailOtpResendCount >= MAX_OTP_RESENDS
  ) {
    throw new StudentOperationsServiceError(
      "OTP_RESEND_LIMIT",
      "Maximum OTP resend limit reached. Contact support.",
      429,
    );
  }
  const otp = createOtp();
  const otpHash = hashOtp(email, otp);
  const updated =
    await StudentAdmin.updateOne(
      {
        _id: admin._id,
        registrationStatus:
          "pending-verification",
        mainAdminApprovalStatus: "pending",
        isEmailVerified: false,
        isActive: false,
        emailOtpResendCount: {
          $lt: MAX_OTP_RESENDS,
        },
        $or: [
          { emailOtpSentAt: null },
          {
            emailOtpSentAt: {
              $lte: new Date(
                now.getTime() -
                  OTP_RESEND_COOLDOWN_MS,
              ),
            },
          },
        ],
      },
      {
        $set: {
          emailOtpHash: otpHash,
          emailOtpExpiresAt: new Date(
            now.getTime() + OTP_TTL_MS,
          ),
          emailOtpSentAt: now,
          emailOtpAttempts: 0,
          updatedBy: REGISTRATION_ACTOR,
        },
        $inc: {
          emailOtpResendCount: 1,
        },
      },
      {
        runValidators: true,
      },
    ).exec();
  if (updated.modifiedCount !== 1) {
    throw new StudentOperationsServiceError(
      "OTP_RESEND_CONFLICT",
      "A verification code was recently requested.",
      409,
    );
  }
  const emailSent = await sendOtp(
    email,
    admin.fullName,
    otp,
  );
  return {
    success: true,
    message: emailSent
      ? "A new verification email has been accepted by the email provider."
      : getEmailDeliveryMessage(),
    email,
    expiresInMinutes: OTP_TTL_MINUTES,
    emailSent,
  };
}
export function normalizeStudentOperationsPlan(
  value: unknown,
): StudentOperationsPlanCode | "" {
  const normalized = clean(value, 40)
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
      return "";
  }
}
export function getStudentOperationsPlan(
  value: unknown,
): StudentOperationsPlan {
  const code =
    normalizeStudentOperationsPlan(value);
  if (!code) {
    throw new StudentOperationsServiceError(
      "INVALID_INTERNSHIP_PLAN",
      "Select a valid internship plan.",
    );
  }
  return STUDENT_OPERATIONS_PLAN_CONFIG[code];
}
export function getStudentOperationsPlans():
  StudentOperationsPlan[] {
  return Object.values(
    STUDENT_OPERATIONS_PLAN_CONFIG,
  );
}
export function getInternshipSelectionDeadline(
  assessmentPassedAt: Date,
  credentialsGeneratedAt?: Date,
): Date {
  if (
    !isValidDate(assessmentPassedAt) ||
    assessmentPassedAt.getTime() > Date.now()
  ) {
    throw new StudentOperationsServiceError(
      "INVALID_ASSESSMENT_DATE",
      "A valid assessment completion date is required.",
    );
  }
  if (credentialsGeneratedAt !== undefined) {
    if (!isValidDate(credentialsGeneratedAt) || credentialsGeneratedAt > assessmentPassedAt || assessmentPassedAt.getTime() >= credentialsGeneratedAt.getTime() + 72 * 60 * 60 * 1000) throw new StudentOperationsServiceError("INVALID_APPLICANT_WINDOW", "The original applicant window is invalid.", 409);
    return new Date(credentialsGeneratedAt.getTime() + 72 * 60 * 60 * 1000);
  }
  return new Date(
    assessmentPassedAt.getTime() +
      STUDENT_OPERATIONS_FLOW_LIMITS
        .PLAN_SELECTION_HOURS *
        60 *
        60 *
        1000,
  );
}
export function getInternshipCheckoutDeadline(
  checkoutCreatedAt: Date,
  selectionDeadline: Date,
): Date {
  if (
    !isValidDate(checkoutCreatedAt) ||
    !isValidDate(selectionDeadline) ||
    checkoutCreatedAt.getTime() > Date.now() ||
    checkoutCreatedAt.getTime() >=
      selectionDeadline.getTime()
  ) {
    throw new StudentOperationsServiceError(
      "INVALID_CHECKOUT_WINDOW",
      "The internship selection window is invalid or expired.",
      409,
    );
  }
  return new Date(
    Math.min(
      checkoutCreatedAt.getTime() +
        STUDENT_OPERATIONS_FLOW_LIMITS
          .CHECKOUT_MINUTES *
          60 *
          1000,
      selectionDeadline.getTime(),
    ),
  );
}
export function getInternshipCompletionDate(
  planCode: unknown,
  startedAt: Date,
): Date {
  const plan =
    getStudentOperationsPlan(planCode);
  if (!isValidDate(startedAt)) {
    throw new StudentOperationsServiceError(
      "INVALID_INTERNSHIP_START",
      "A valid internship start date is required.",
    );
  }
  const endsAt = new Date(startedAt.getTime() + plan.durationDays * DAY_MS);
  if (!isValidDate(endsAt)) throw new StudentOperationsServiceError("INVALID_INTERNSHIP_PERIOD", "The internship end date is invalid.", 409);
  return endsAt;
}
export function getInitialCredentialsExpiry(
  generatedAt: Date,
  internshipEndsAt?: Date,
): Date {
  if (
    !isValidDate(generatedAt) ||
    generatedAt.getTime() > Date.now()
  ) {
    throw new StudentOperationsServiceError(
      "INVALID_CREDENTIALS_DATE",
      "A valid credentials generation date is required.",
    );
  }
  if (!isValidDate(internshipEndsAt) || internshipEndsAt <= generatedAt || internshipEndsAt.getTime() <= Date.now()) {
    throw new StudentOperationsServiceError("INVALID_INTERNSHIP_PERIOD", "An active internship end date is required.", 409);
  }
  return new Date(internshipEndsAt.getTime());
}
export async function requireStudentOperationsPermission(
  actor: StudentOperationsActor,
  permission: StudentAdminPermission,
) {
  if (
    !actor ||
    typeof actor.authenticatedAdminId !==
      "string" ||
    !actor.session || !Number.isSafeInteger(actor.session.permissionsVersion) || (actor.session.permissionsVersion ?? 0) < 1
  ) {
    throw new StudentOperationsServiceError(
      "AUTHENTICATION_REQUIRED",
      "An authenticated administrator session is required.",
      401,
    );
  }
  return requireStudentAdminSessionPermission(
    actor.authenticatedAdminId,
    permission,
    actor.session,
  );
}
export interface StudentOperationsEligibilityRecord {
  flowVersion?: number;
  dateOfBirth?: Date | null;
  credentialsGeneratedAt?: Date | null;
  credentialsExpiresAt?: Date | null;
  lockedUntil?: Date | null;
  journeyExpiresAt?: Date | null;
  operationsSyncStatus?: string;
  studentOpsStatus?: string;
  dashboardStatus?: string;
  dashboardLoginEnabled?: boolean;
  applicantId?: string;
  applicationDomain?: string;
  selectionAssessmentDomain?: string;
  selectionAssessmentId?: unknown;
  selectionAttemptId?: unknown;
  internshipId?: string;
  dashboardMustChangePassword?: boolean;
  checkoutRevision?: number;
  checkoutLifecycleStatus?: string;
  isActive?: boolean;
  accountLocked?: boolean;
  applicationStatus?: string;
  adminApprovedBy?: unknown;
  adminApprovedAt?: Date | null;
  adminApprovalStatus?: string;
  internshipSelectionWindowStartedAt?: Date | null;
  internshipDurationDays?: number;
  internshipDurationMonths?: number;
  paymentReconciliationRequired?: boolean;
  paymentRefundAmount?: number;
  dashboardCredentialsGeneratedAt?: Date | null;
  assessmentStatus?: string;
  resultStatus?: string;
  assessmentScore?: number | null;
  assessmentPassingScore?: number | null;
  internshipTrack?: string;
  internshipPlanCode?: string;
  internshipPlan?: string;
  selectedInternship?: string;
  assessmentDomain?: string;
  selectedInternshipDomain?: string;
  internshipDomain?: string;
  selectedDomain?: string;
  internshipSelectionAt?: Date | null;
  internshipSelectionDeadlineAt?: Date | null;
  paymentStatus?: string;
  paymentAmount?: number;
  paymentCurrency?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  paymentVerifiedAt?: Date | null;
  paymentVerificationSource?: string;
  studentOpsApprovalStatus?: string;
  studentOpsApprovedBy?: unknown;
  studentOpsApprovedAt?: Date | null;
  operationsApprovalStatus?: string;
  internshipStartedAt?: Date | null;
  internshipEndsAt?: Date | null;
  dashboardCredentialsGenerated?: boolean;
  dashboardStudentId?: string;
  dashboardCredentialsExpiresAt?: Date | null;
  dashboardAccountLocked?: boolean;
  dashboardDeactivatedAt?: Date | null;
}
export function assertStudentOperationsMainApproval(
  student: StudentOperationsEligibilityRecord,
): void {
  if ((student.accountLocked === true || (student.lockedUntil != null && (!isValidDate(student.lockedUntil) || student.lockedUntil.getTime() > Date.now())) || (student.flowVersion !== 2 && student.isActive !== true)) || student.adminApprovalStatus !== "approved" || student.applicationStatus !== "approved" || !/^[a-f0-9]{24}$/i.test(String(student.adminApprovedBy ?? "")) || !isValidDate(student.adminApprovedAt) || student.adminApprovedAt.getTime() > Date.now()) {
    throw new StudentOperationsServiceError(
      "MAIN_ADMIN_APPROVAL_REQUIRED",
      "Main Admin approval is required.",
      403,
    );
  }
}
export function assertStudentOperationsAssessmentPassed(
  student: StudentOperationsEligibilityRecord,
): void {
  assertStudentOperationsMainApproval(student);
  const v2 = student.flowVersion === 2;
  const threshold = v2 ? student.assessmentPassingScore : ASSESSMENT_CONSTANTS.PASSING_MARKS;
  if (typeof threshold !== "number" || !Number.isSafeInteger(threshold) || threshold !== ASSESSMENT_CONSTANTS.PASSING_MARKS || (!v2 && student.assessmentPassingScore != null && student.assessmentPassingScore !== threshold) || student.resultStatus !== "passed" || !["passed", "evaluated"].includes(student.assessmentStatus ?? "") || typeof student.assessmentScore !== "number" || !Number.isSafeInteger(student.assessmentScore) || student.assessmentScore < threshold || student.assessmentScore > ASSESSMENT_CONSTANTS.TOTAL_MARKS) {
    throw new StudentOperationsServiceError("ASSESSMENT_NOT_PASSED", "A verified passing selection assessment is required.", 409);
  }
  if (v2) {
    const domain = normalizeAssessmentDomain(student.applicationDomain?.trim() || student.selectionAssessmentDomain || "");
    if (!domain || !student.applicantId || !/^[a-f0-9]{24}$/i.test(String(student.selectionAssessmentId ?? "")) || !/^[a-f0-9]{24}$/i.test(String(student.selectionAttemptId ?? "")) || [student.selectionAssessmentDomain, student.internshipTrack].some(value => normalizeAssessmentDomain(value ?? "") !== domain) || [student.assessmentDomain, student.selectedInternshipDomain, student.internshipDomain, student.selectedDomain].some(value => Boolean(value) && normalizeAssessmentDomain(value ?? "") !== domain)) {
      throw new StudentOperationsServiceError("ASSESSMENT_DOMAIN_MISMATCH", "The approved application and selection assessment must match.", 409);
    }
  }
}
export function assertStudentOperationsPlanSelection(
  student: StudentOperationsEligibilityRecord,
  now = new Date(),
): StudentOperationsPlan {
  assertStudentOperationsAssessmentPassed(student);
  if (!isValidDate(now)) {
    throw new StudentOperationsServiceError(
      "INVALID_CURRENT_DATE",
      "The current date is invalid.",
    );
  }
  if (!/^[a-f0-9]{24}$/.test(student.internshipId ?? "") || !clean(student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain || student.selectedInternship, 150)) {
    throw new StudentOperationsServiceError(
      "INTERNSHIP_TRACK_REQUIRED",
      "An internship track is required.",
      409,
    );
  }
  const selectedAt =
    student.internshipSelectionAt;
  const deadline =
    student.internshipSelectionDeadlineAt;
  if (
    !isValidDate(selectedAt) ||
    !isValidDate(deadline) ||
    selectedAt.getTime() >= deadline.getTime() ||
    selectedAt.getTime() > now.getTime()
  ) {
    throw new StudentOperationsServiceError(
      "INVALID_PLAN_SELECTION",
      "A valid internship plan selection is required.",
      409,
    );
  }
  const canonical = normalizeStudentOperationsPlan(student.internshipPlanCode);
  const legacy = normalizeStudentOperationsPlan(student.internshipPlan);
  if ((student.internshipPlanCode && !canonical) || (student.internshipPlan && !legacy) || (canonical && legacy && canonical !== legacy)) {
    throw new StudentOperationsServiceError("INVALID_INTERNSHIP_PLAN", "Stored internship plan references conflict.", 409);
  }
  const plan = getStudentOperationsPlan(canonical || legacy);
  if (student.flowVersion === 2 && (!isValidDate(student.credentialsGeneratedAt) || !isValidDate(student.credentialsExpiresAt) || student.credentialsGeneratedAt > selectedAt || student.credentialsExpiresAt.getTime() !== student.credentialsGeneratedAt.getTime() + 72 * 60 * 60 * 1000 || deadline.getTime() > student.credentialsExpiresAt.getTime())) throw new StudentOperationsServiceError("INVALID_APPLICANT_WINDOW", "The original applicant credential window must be preserved.", 409);
  const startedAt = student.internshipSelectionWindowStartedAt;
  if (!isValidDate(startedAt) || startedAt.getTime() > selectedAt.getTime() || deadline.getTime() <= startedAt.getTime() || (student.flowVersion === 2 && isValidDate(student.credentialsExpiresAt) ? deadline.getTime() > Math.min(startedAt.getTime() + STUDENT_OPERATIONS_FLOW_LIMITS.PLAN_SELECTION_HOURS * 60 * 60 * 1000, student.credentialsExpiresAt.getTime()) : deadline.getTime() !== startedAt.getTime() + STUDENT_OPERATIONS_FLOW_LIMITS.PLAN_SELECTION_HOURS * 60 * 60 * 1000) || (student.flowVersion === 2 && !isValidDate(student.credentialsExpiresAt)) || student.internshipDurationDays !== plan.durationDays || student.internshipDurationMonths !== plan.durationMonths) {
    throw new StudentOperationsServiceError("INVALID_PLAN_SELECTION", "The selected plan or selection window is invalid.", 409);
  }
  return plan;
}
export function assertStudentOperationsCheckoutAllowed(
  student: StudentOperationsEligibilityRecord,
  now = new Date(),
): StudentOperationsPlan {
  const plan =
    assertStudentOperationsPlanSelection(
      student,
      now,
    );
  if (
    !isValidDate(
      student.internshipSelectionDeadlineAt,
    ) ||
    student.internshipSelectionDeadlineAt.getTime() <=
      now.getTime()
  ) {
    throw new StudentOperationsServiceError(
      "PLAN_SELECTION_EXPIRED",
      "The internship selection window has expired.",
      410,
    );
  }
  if (student.flowVersion === 2 && (student.isActive !== true || student.accountLocked === true || !isValidDate(student.credentialsExpiresAt) || student.credentialsExpiresAt <= now || (student.journeyExpiresAt != null && (!isValidDate(student.journeyExpiresAt) || student.journeyExpiresAt <= now)))) {
    throw new StudentOperationsServiceError("APPLICANT_ACCESS_EXPIRED", "Applicant credentials have expired.", 410);
  }
  if (
    student.paymentStatus === "paid" ||
    student.paymentStatus === "refunded" ||
    student.paymentReconciliationRequired === true ||
    (student.paymentRefundAmount ?? 0) !== 0
  ) {
    throw new StudentOperationsServiceError(
      "CHECKOUT_NOT_ALLOWED",
      "A new checkout is not permitted for this payment state.",
      409,
    );
  }
  return plan;
}
export interface StudentOperationsPaymentEvidence {
  flowVersion?: number;
  applicantId?: string;
  applicationDomain?: string;
  selectionAssessmentDomain?: string;
  selectionAssessmentId?: unknown;
  selectionAttemptId?: unknown;
  selectionScore?: number;
  selectionPassingMarks?: number;
  selectionResultDeclaredAt?: Date | null;
  checkoutExpiresAt?: Date | null;
  internshipId?: string;
  checkoutClosure?: string;
  checkoutClosedAt?: Date | null;
  requiresPaymentReconciliation?: boolean;
  archivedAt?: Date | null;
  refundedAt?: Date | null;
  planDurationDays?: number;
  adminReviewStatus?: string;
  adminReviewedBy?: unknown;
  adminReviewedAt?: Date | null;
  adminReviewReason?: string;
  paymentAttempts?: ReadonlyArray<{ status?: string; paymentId?: string; amountInPaise?: number; currency?: string; capturedAt?: Date | null }>;
  status?: string;
  studentId?: string;
  applicationId?: string;
  planCode?: string;
  amount?: number;
  currency?: string;
  orderId?: string;
  paymentId?: string;
  verifiedAt?: Date | null;
  verificationSource?: string;
  gatewayOrderStatus?: string;
  gatewayPaymentStatus?: string;
  reconciliationRequired?: boolean;
  totalRefundedAmount?: number;
  totalRefundedAmountInPaise?: number;
}
export interface StudentOperationsPaymentRecord
  extends StudentOperationsEligibilityRecord {
  resultDeclaredAt?: Date | null;
  studentId?: string;
  applicationId?: string;
}
export function assertStudentOperationsVerifiedPayment(
  student: StudentOperationsPaymentRecord,
  payment: StudentOperationsPaymentEvidence,
  now = new Date(),
): StudentOperationsPlan {
  const plan =
    assertStudentOperationsPlanSelection(
      student,
      now,
    );
  if (
    student.paymentStatus !== "paid" || String(payment.internshipId ?? "") !== String(student.internshipId ?? "") || Boolean(payment.checkoutClosure) || payment.checkoutClosedAt != null || payment.requiresPaymentReconciliation === true || student.paymentReconciliationRequired === true || (student.paymentRefundAmount ?? 0) !== 0 || payment.archivedAt != null || payment.refundedAt != null || payment.planDurationDays !== plan.durationDays ||
    payment.status !== "success" ||
    student.paymentAmount !== plan.amount ||
    payment.amount !== plan.amount ||
    student.paymentCurrency !== plan.currency ||
    payment.currency !== plan.currency ||
    normalizeStudentOperationsPlan(
      payment.planCode,
    ) !== plan.code
  ) {
    throw new StudentOperationsServiceError(
      "PAYMENT_PLAN_MISMATCH",
      "A successful payment matching the selected plan is required.",
      409,
    );
  }
  if (
    !student.studentId ||
    !student.applicationId ||
    payment.studentId !== student.studentId ||
    payment.applicationId !== student.applicationId
  ) {
    throw new StudentOperationsServiceError(
      "PAYMENT_OWNERSHIP_MISMATCH",
      "Payment does not belong to this student application.",
      409,
    );
  }
  if (
    !/^order_[A-Za-z0-9]+$/.test(student.razorpayOrderId ?? "") || !/^pay_[A-Za-z0-9]+$/.test(student.razorpayPaymentId ?? "") ||
    !student.razorpayPaymentId ||
    payment.orderId !== student.razorpayOrderId ||
    payment.paymentId !== student.razorpayPaymentId
  ) {
    throw new StudentOperationsServiceError(
      "PAYMENT_REFERENCE_MISMATCH",
      "Payment references could not be matched.",
      409,
    );
  }
  if (
    !isValidDate(student.paymentVerifiedAt) ||
    !isValidDate(payment.verifiedAt) ||
    student.paymentVerifiedAt.getTime() >
      now.getTime() ||
    payment.verifiedAt.getTime() >
      now.getTime()
  ) {
    throw new StudentOperationsServiceError(
      "PAYMENT_NOT_VERIFIED",
      "Payment verification is incomplete.",
      409,
    );
  }
  if (
    payment.verificationSource !==
      "razorpay_checkout" &&
    payment.verificationSource !==
      "razorpay_webhook" && !(payment.verificationSource === "admin_reconciliation" && payment.adminReviewStatus === "approved" && Boolean(payment.adminReviewedBy) && isValidDate(payment.adminReviewedAt) && payment.adminReviewedAt.getTime() <= now.getTime() && Boolean(clean(payment.adminReviewReason, 1000)))
  ) {
    throw new StudentOperationsServiceError(
      "PAYMENT_RECONCILIATION_REQUIRED",
      "Payment requires authorized reconciliation.",
      409,
    );
  }
  if (
    student.paymentVerificationSource !==
      payment.verificationSource ||
    payment.gatewayOrderStatus !== "paid" ||
    payment.gatewayPaymentStatus !== "captured" ||
    payment.reconciliationRequired === true ||
    (payment.totalRefundedAmount ?? 0) !== 0 ||
    (payment.totalRefundedAmountInPaise ?? 0) !== 0
  ) {
    throw new StudentOperationsServiceError(
      "PAYMENT_NOT_ELIGIBLE",
      "Payment is not eligible for internship approval.",
      409,
    );
  }
  if (student.flowVersion === 2) {
    if (!student.applicantId || (student.dashboardStudentId && (!/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(student.dashboardStudentId) || [student.applicantId, student.studentId].some(id => typeof id === "string" && id.trim().toUpperCase() === student.dashboardStudentId!.trim().toUpperCase())))) {
      throw new StudentOperationsServiceError("CREDENTIAL_IDENTITY_CONFLICT", "Applicant and internship credential identities must remain separate.", 409);
    }
    const domain = normalizeAssessmentDomain(student.applicationDomain?.trim() || student.selectionAssessmentDomain || "");
    if (student.checkoutLifecycleStatus !== "verified" || payment.flowVersion !== 2 || payment.applicantId !== student.applicantId || String(payment.selectionAssessmentId ?? "") !== String(student.selectionAssessmentId ?? "") || String(payment.selectionAttemptId ?? "") !== String(student.selectionAttemptId ?? "") || normalizeAssessmentDomain(payment.applicationDomain ?? "") !== domain || normalizeAssessmentDomain(payment.selectionAssessmentDomain ?? "") !== domain || payment.selectionScore !== student.assessmentScore || payment.selectionPassingMarks !== student.assessmentPassingScore || !isValidDate(payment.selectionResultDeclaredAt) || !isValidDate(student.resultDeclaredAt) || payment.selectionResultDeclaredAt.getTime() !== student.resultDeclaredAt.getTime()) {
      throw new StudentOperationsServiceError("PAYMENT_SELECTION_IDENTITY_MISMATCH", "Payment must match the official domain selection assessment.", 409);
    }
  }
  const captures = payment.paymentAttempts?.filter(attempt => attempt.status === "captured") ?? [];
  const capture = captures[0];
  if (captures.length !== 1 || !capture || capture.paymentId !== payment.paymentId || capture.amountInPaise !== plan.amountInPaise || capture.currency !== plan.currency || !isValidDate(capture.capturedAt) || capture.capturedAt.getTime() > now.getTime() || capture.capturedAt.getTime() < student.internshipSelectionAt!.getTime() || capture.capturedAt.getTime() > payment.verifiedAt.getTime() || capture.capturedAt.getTime() > student.paymentVerifiedAt.getTime()) {
    throw new StudentOperationsServiceError("PAYMENT_CAPTURE_INVALID", "A unique verified capture is required.", 409);
  }
  if (student.flowVersion === 2 && payment.verificationSource !== "admin_reconciliation" && (!isValidDate(payment.checkoutExpiresAt) || capture.capturedAt.getTime() >= payment.checkoutExpiresAt.getTime() || !isValidDate(student.internshipSelectionDeadlineAt) || capture.capturedAt.getTime() >= student.internshipSelectionDeadlineAt.getTime())) {
    throw new StudentOperationsServiceError("PAYMENT_WINDOW_MISMATCH", "Payment capture requires Main Admin reconciliation.", 409);
  }
  if (student.flowVersion === 2 && payment.verificationSource !== "admin_reconciliation" && (!isValidDate(student.credentialsExpiresAt) || capture.capturedAt.getTime() >= student.credentialsExpiresAt.getTime() || (student.journeyExpiresAt != null && (!isValidDate(student.journeyExpiresAt) || capture.capturedAt.getTime() >= student.journeyExpiresAt.getTime())))) {
    throw new StudentOperationsServiceError("PAYMENT_ACCESS_WINDOW_MISMATCH", "Payment capture requires Main Admin reconciliation.", 409);
  }
  return plan;
}
export async function assertStudentOperationsApprovalAllowed(
  actor: StudentOperationsActor,
  student: StudentOperationsPaymentRecord,
  payment: StudentOperationsPaymentEvidence,
) {
  const administrator =
    await requireStudentOperationsPermission(
      actor,
      "approveInternships",
    );
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  const plan =
    assertStudentOperationsVerifiedPayment(
      student,
      payment,
    );
  if (student.flowVersion === 2 && (!isValidDate(student.dateOfBirth) || student.dateOfBirth.getTime() >= Date.now())) {
    throw new StudentOperationsServiceError("DATE_OF_BIRTH_REQUIRED", "A valid recorded date of birth is required before enrollment approval.", 409);
  }
  if (student.flowVersion === 2 && (student.operationsSyncStatus !== "synced" || student.studentOpsStatus !== "pending-review" || student.dashboardStatus !== "locked" || student.dashboardLoginEnabled === true || student.dashboardCredentialsGenerated === true || Boolean(student.dashboardStudentId))) {
    throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "Verified enrollment must be synchronized before review.", 409);
  }
  if (
    student.studentOpsApprovalStatus !== "pending" ||
    (student.operationsApprovalStatus != null && student.operationsApprovalStatus !== "pending")
  ) {
    throw new StudentOperationsServiceError(
      "OPERATIONS_APPROVAL_CONFLICT",
      "The internship is not pending Operations approval.",
      409,
    );
  }
  return {
    administrator,
    plan,
    eligible: true as const,
  };
}
export async function assertStudentOperationsDashboardActivationAllowed(
  actor: StudentOperationsActor,
  student: StudentOperationsPaymentRecord,
  payment: StudentOperationsPaymentEvidence,
) {
  const administrator =
    await requireStudentOperationsPermission(
      actor,
      "activateStudentDashboard",
    );
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  const now = new Date();
  const plan =
    assertStudentOperationsVerifiedPayment(
      student,
      payment,
      now,
    );
  if (
    student.studentOpsApprovalStatus !== "approved" ||
    (student.operationsApprovalStatus != null && student.operationsApprovalStatus !== "approved")
  ) {
    throw new StudentOperationsServiceError(
      "OPERATIONS_APPROVAL_REQUIRED",
      "Student Operations approval is required.",
      403,
    );
  }
  if (
    student.dashboardCredentialsGenerated !== true ||
    !/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(student.dashboardStudentId ?? "")
  ) {
    throw new StudentOperationsServiceError(
      "DASHBOARD_CREDENTIALS_REQUIRED",
      "Dashboard credentials must be generated first.",
      409,
    );
  }
  if (
    (
      !isValidDate(student.dashboardCredentialsExpiresAt) ||
      student.dashboardCredentialsExpiresAt.getTime() <= now.getTime() ||
      !isValidDate(student.dashboardCredentialsGeneratedAt) ||
      student.dashboardCredentialsGeneratedAt > now ||
      student.dashboardCredentialsExpiresAt <= student.dashboardCredentialsGeneratedAt ||
      !isValidDate(student.internshipEndsAt) ||
      student.dashboardCredentialsExpiresAt.getTime() !== student.internshipEndsAt.getTime()
    )
  ) {
    throw new StudentOperationsServiceError(
      "DASHBOARD_CREDENTIALS_EXPIRED",
      "Dashboard credential validity must match the active internship end date. Synchronize the enrollment before activation.",
      410,
    );
  }
  if (
    student.dashboardAccountLocked === true ||
    student.dashboardDeactivatedAt != null
  ) {
    throw new StudentOperationsServiceError(
      "DASHBOARD_ACCOUNT_UNAVAILABLE",
      "The dashboard account is locked or deactivated.",
      403,
    );
  }
  if (
    !isValidDate(student.internshipStartedAt) ||
    !isValidDate(student.internshipEndsAt) ||
    student.internshipStartedAt.getTime() >
      now.getTime() ||
    student.internshipEndsAt.getTime() <=
      now.getTime() ||
    student.internshipEndsAt.getTime() -
      student.internshipStartedAt.getTime() !==
      plan.durationDays * DAY_MS
  ) {
    throw new StudentOperationsServiceError(
      "INVALID_INTERNSHIP_PERIOD",
      "The internship period is invalid or expired.",
      409,
    );
  }
  return {
    administrator,
    plan,
    eligible: true as const,
  };
}
function normalizeDomain(value: unknown): string {
  return clean(value, 150).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/(?:\s+(?:developer|development|engineer|engineering))+$/g, "").trim();
}
function requireStudentIdentifier(value: unknown): string {
  if (typeof value !== "string" || value.length > 100 || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)) {
    throw new StudentOperationsServiceError("INVALID_STUDENT_ID", "A valid student identifier is required.", 400);
  }
  return value;
}
async function loadOperationsRecord(studentId: string) {
  const id = requireStudentIdentifier(studentId);
  const model = await getStudentOperationsModel();
  const records = await model.find({ $or: [{ mainStudentId: id }, { studentId: id }, { applicantId: id }, { dashboardStudentId: id.toUpperCase() }] }).limit(2).maxTimeMS(8000).lean().exec();
  if (records.length !== 1) {
    throw new StudentOperationsServiceError("STUDENT_RECORD_UNAVAILABLE", "A unique synchronized student record is required.", records.length ? 409 : 404);
  }
  const record = records[0];
  return { ...record, mainStudentId: requireStudentIdentifier(record.mainStudentId) };
}
async function requireAuthoritativeEnrollment(mainStudentId: string, allowPendingPaymentRepair = false) {
  if (!/^[a-f0-9]{24}$/i.test(mainStudentId)) {
    throw new StudentOperationsServiceError("INVALID_STUDENT_REFERENCE", "The synchronized student reference is invalid.", 409);
  }
  await connectDB();
  const student = await StudentModel.findById(mainStudentId).maxTimeMS(8000).exec();
  if (!student) throw new StudentOperationsServiceError("STUDENT_NOT_FOUND", "The main student account was not found.", 404);
  const snapshot = student.toObject() as unknown as StudentOperationsPaymentRecord & { email?: string; updatedAt?: Date; resultDeclaredAt?: Date };
  assertStudentOperationsAssessmentPassed(snapshot);
  if (student.emailVerified !== true) throw new StudentOperationsServiceError("EMAIL_VERIFICATION_REQUIRED", "Verified student email is required.", 403);
  const Attempt = await getAssessmentAttemptModel();
  const attempt = await Attempt.findOne({
    studentId: student._id,
    ...(snapshot.flowVersion === 2 ? { _id: String(snapshot.selectionAttemptId ?? "") } : {}),
  }).sort({ createdAt: -1, _id: -1 }).select("+answerKey").maxTimeMS(8000).exec();
  const eligibility = attempt ? getVerifiedAssessmentPlanEligibility(attempt, new Date(), snapshot.flowVersion === 2 && isValidDate(snapshot.credentialsExpiresAt) ? snapshot.credentialsExpiresAt : undefined) : null;
  const selectedAt = snapshot.internshipSelectionAt;
  const track = normalizeDomain(snapshot.internshipTrack || snapshot.selectedInternshipDomain || snapshot.internshipDomain || snapshot.selectedInternship);
  const assessmentDomain = normalizeDomain(snapshot.assessmentDomain || snapshot.selectedInternshipDomain || snapshot.internshipDomain || snapshot.selectedDomain || snapshot.internshipTrack || snapshot.selectedInternship);
  if (!attempt || attempt.status !== "passed" || attempt.passed !== true || !eligibility?.selectionDeadline || attempt.totalScore !== snapshot.assessmentScore || !isValidDate(attempt.resultDeclaredAt) || !isValidDate(selectedAt) || selectedAt < attempt.resultDeclaredAt || selectedAt >= eligibility.selectionDeadline || !isValidDate(snapshot.resultDeclaredAt) || snapshot.resultDeclaredAt.getTime() !== attempt.resultDeclaredAt.getTime() || !track || track !== assessmentDomain || normalizeDomain(attempt.domain) !== assessmentDomain) {
    throw new StudentOperationsServiceError("ASSESSMENT_EVIDENCE_INVALID", "The official assessment and selection require Main Admin review.", 409);
  }
  if (snapshot.flowVersion === 2 || attempt.flowVersion === 2) {
    const domain = normalizeAssessmentDomain(snapshot.applicationDomain?.trim() || snapshot.selectionAssessmentDomain || "");
    if (snapshot.flowVersion !== 2 || attempt.flowVersion !== 2 || attempt.assessmentKind !== "selection" || attempt.domainKey !== domain || normalizeAssessmentDomain(attempt.domain) !== domain || attempt.applicationId !== snapshot.applicationId || attempt.applicantId !== snapshot.applicantId || String(attempt.assessmentRef) !== String(snapshot.selectionAssessmentId) || String(attempt._id) !== String(snapshot.selectionAttemptId) || attempt.passingMarks !== snapshot.assessmentPassingScore) {
      throw new StudentOperationsServiceError("ASSESSMENT_IDENTITY_MISMATCH", "Official selection assessment identity requires Main Admin review.", 409);
    }
    const applications = await Application.find({ applicationId: snapshot.applicationId }).limit(2).maxTimeMS(8000).lean().exec();
    const application = applications.length === 1 ? applications[0] : null;
    if (!application || application.flowVersion !== 2 || application.status !== "approved" || application.emailVerified !== true || application.applicantId !== snapshot.applicantId || application.studentId !== snapshot.studentId || String(application.approvedBy ?? "") !== String(snapshot.adminApprovedBy ?? "") || !isValidDate(application.approvedAt) || application.approvedAt > new Date() || !isValidDate(snapshot.adminApprovedAt) || application.approvedAt.getTime() !== snapshot.adminApprovedAt.getTime() || !isValidDate(application.selectionCompletedAt) || application.selectionCompletedAt.getTime() !== attempt.resultDeclaredAt.getTime() || normalizeEmail(application.email) !== normalizeEmail(snapshot.email) || normalizeAssessmentDomain(application.internshipDomain || application.internshipTrack || "") !== domain || normalizeAssessmentDomain(application.selectionAssessmentDomain ?? "") !== domain || String(application.selectionAttemptId) !== String(attempt._id) || String(application.selectionAssessmentId) !== String(attempt.assessmentRef) || application.selectionAssessmentMarks !== attempt.totalScore || application.selectionPassingMarks !== attempt.passingMarks || application.assessmentStatus !== "passed" || (!allowPendingPaymentRepair ? (application.paymentStatus !== "paid" || application.paymentId !== snapshot.razorpayPaymentId || !isValidDate(application.paymentPaidAt) || !isValidDate(student.paymentCompletedAt) || application.paymentPaidAt.getTime() !== student.paymentCompletedAt.getTime() || String(application.internshipId) !== String(snapshot.internshipId) || application.planCode !== normalizeStudentOperationsPlan(snapshot.internshipPlanCode || snapshot.internshipPlan) || application.enrollmentReviewStatus !== (snapshot.studentOpsApprovalStatus === "approved" ? "approved" : snapshot.studentOpsApprovalStatus === "rejected" ? "rejected" : "pending")) : (snapshot.studentOpsApprovalStatus !== "pending" || !["pending", "unpaid", "paid"].includes(application.paymentStatus ?? "") || (Boolean(application.paymentId) && application.paymentId !== snapshot.razorpayPaymentId) || (application.paymentPaidAt != null && (!isValidDate(application.paymentPaidAt) || !isValidDate(student.paymentCompletedAt) || application.paymentPaidAt.getTime() !== student.paymentCompletedAt.getTime())) || (Boolean(application.internshipId) && String(application.internshipId) !== String(snapshot.internshipId)) || (Boolean(application.planCode) && application.planCode !== normalizeStudentOperationsPlan(snapshot.internshipPlanCode || snapshot.internshipPlan)) || ["approved", "rejected"].includes(application.enrollmentReviewStatus ?? "")))) {
      throw new StudentOperationsServiceError("APPLICATION_ENROLLMENT_MISMATCH", "The approved application and paid enrollment require synchronization.", 409);
    }
  }
  const deadline = snapshot.internshipSelectionDeadlineAt;
  const startedAt = snapshot.internshipSelectionWindowStartedAt;
  if (!isValidDate(deadline) || !isValidDate(startedAt) || deadline <= startedAt || selectedAt >= deadline || (snapshot.flowVersion === 2 && !isValidDate(snapshot.credentialsExpiresAt)) || (snapshot.flowVersion === 2 && isValidDate(snapshot.credentialsExpiresAt) ? deadline.getTime() > Math.min(eligibility.selectionDeadline.getTime(), snapshot.credentialsExpiresAt.getTime()) : deadline.getTime() !== eligibility.selectionDeadline.getTime()) || startedAt.getTime() !== attempt.resultDeclaredAt.getTime()) {
    throw new StudentOperationsServiceError("SELECTION_WINDOW_MISMATCH", "The selection window requires Main Admin review.", 409);
  }
  const orderId = snapshot.razorpayOrderId;
  const paymentId = snapshot.razorpayPaymentId;
  if (!orderId || !paymentId) throw new StudentOperationsServiceError("PAYMENT_NOT_VERIFIED", "Verified payment is required.", 409);
  if (!snapshot.applicationId || !snapshot.studentId) throw new StudentOperationsServiceError("PAYMENT_OWNERSHIP_MISMATCH", "Student application ownership is required.", 409);
  const payments = await Payment.find({ $or: [{ orderId }, { paymentId }, { applicationId: snapshot.applicationId, status: "success" }] }).limit(2).maxTimeMS(8000).exec();
  const payment = payments[0];
  if (payments.length !== 1 || !payment || !hasVerifiedPaymentEvidence(payment) || !EMAIL_PATTERN.test(normalizeEmail(snapshot.email)) || normalizeEmail(payment.email) !== normalizeEmail(snapshot.email) || normalizeDomain(payment.internship) !== track || (snapshot.flowVersion === 2 && normalizeAssessmentDomain(payment.internship ?? "") !== normalizeAssessmentDomain(snapshot.applicationDomain?.trim() || snapshot.selectionAssessmentDomain || ""))) {
    throw new StudentOperationsServiceError("PAYMENT_EVIDENCE_INVALID", "Payment requires Main Admin reconciliation.", 409);
  }
  const plan = assertStudentOperationsVerifiedPayment(snapshot, payment);
  if (payment.amount !== plan.amount || !isValidDate(payment.selectionWindowExpiresAt) || payment.selectionWindowExpiresAt.getTime() !== deadline.getTime()) {
    throw new StudentOperationsServiceError("PAYMENT_SELECTION_MISMATCH", "Payment amount or selection deadline requires Main Admin reconciliation.", 409);
  }
  const capture = (payment.paymentAttempts ?? []).find(item => item.status === "captured");
  if (!capture || !isValidDate(capture.capturedAt) || capture.capturedAt < selectedAt || (payment.verificationSource !== "admin_reconciliation" && capture.capturedAt >= deadline)) {
    throw new StudentOperationsServiceError("PAYMENT_WINDOW_MISMATCH", "Payment timing requires Main Admin reconciliation.", 409);
  }
  const current = await StudentModel.findById(student._id).select("updatedAt").maxTimeMS(8000).lean().exec();
  if (!current || !isValidDate((current as { updatedAt?: Date }).updatedAt) || !isValidDate(snapshot.updatedAt) || (current as { updatedAt: Date }).updatedAt.getTime() !== snapshot.updatedAt.getTime()) {
    throw new StudentOperationsServiceError("ENROLLMENT_CHANGED", "The enrollment changed. Refresh and retry.", 409);
  }
  const latestPayment = await Payment.findById(payment._id).maxTimeMS(8000).exec();
  if (!latestPayment || !hasVerifiedPaymentEvidence(latestPayment) || latestPayment.orderId !== orderId || latestPayment.paymentId !== paymentId || latestPayment.studentId !== snapshot.studentId || latestPayment.applicationId !== snapshot.applicationId || latestPayment.amount !== plan.amount || normalizeEmail(latestPayment.email) !== normalizeEmail(snapshot.email) || normalizeDomain(latestPayment.internship) !== track || !isValidDate(latestPayment.selectionWindowExpiresAt) || latestPayment.selectionWindowExpiresAt.getTime() !== deadline.getTime()) {
    throw new StudentOperationsServiceError("PAYMENT_EVIDENCE_CHANGED", "Payment evidence changed. Refresh and retry.", 409);
  }
  assertStudentOperationsVerifiedPayment(snapshot, latestPayment);
  const latestCapture = latestPayment.paymentAttempts?.find(item => item.status === "captured");
  if (!latestCapture || !isValidDate(latestCapture.capturedAt) || latestCapture.capturedAt.getTime() !== capture.capturedAt.getTime() || latestPayment.verificationSource !== payment.verificationSource) {
    throw new StudentOperationsServiceError("PAYMENT_EVIDENCE_CHANGED", "Payment evidence changed. Refresh and retry.", 409);
  }
  return { student, snapshot, payment: latestPayment };
}
export interface StudentOperationsTrainingSession {
  mainStudentId: string;
  sessionVersion: number;
  issuedAt: Date;
}
export async function requireStudentOperationsTrainingAccess(
  session: StudentOperationsTrainingSession,
  module: StudentOperationsTrainingModule,
) {
  if (!session || !Number.isSafeInteger(session.sessionVersion) || session.sessionVersion < 0 || !isValidDate(session.issuedAt) || session.issuedAt.getTime() > Date.now()) {
    throw new StudentOperationsServiceError("AUTHENTICATION_REQUIRED", "A verified student session is required.", 401);
  }
  const id = requireStudentIdentifier(session.mainStudentId);
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new StudentOperationsServiceError("INVALID_STUDENT_SESSION", "The student session reference is invalid.", 401);
  const model = await getStudentOperationsModel();
  const records = await model.find({ mainStudentId: id }).limit(2).maxTimeMS(8000).lean().exec();
  const record = records.length === 1 ? records[0] : null;
  const now = new Date();
  if (!record || !isStudentOperationsSessionValid(record, session.sessionVersion, session.issuedAt, now)) {
    throw new StudentOperationsServiceError("INVALID_STUDENT_SESSION", "The student session is no longer valid.", 401);
  }
  if (!canStudentOperationsAccessTrainingModule(record, module, now)) {
    throw new StudentOperationsServiceError("TRAINING_ACCESS_DENIED", "This training module is not available for the current enrollment.", 403);
  }
  const enrollment = await requireAuthoritativeEnrollment(requireStudentIdentifier(record.mainStudentId));
  const plan = assertStudentOperationsPlanSelection(enrollment.snapshot);
  if (record.razorpayOrderId !== enrollment.snapshot.razorpayOrderId || record.razorpayPaymentId !== enrollment.snapshot.razorpayPaymentId || normalizeEmail(record.email) !== normalizeEmail(enrollment.snapshot.email) || record.dashboardMustChangePassword !== enrollment.snapshot.dashboardMustChangePassword || record.internshipPlanCode !== plan.code || record.internshipDurationDays !== plan.durationDays || record.internshipDurationMonths !== plan.durationMonths || normalizeDomain(record.internshipTrack) !== normalizeDomain(enrollment.snapshot.internshipTrack || enrollment.snapshot.selectedInternshipDomain || enrollment.snapshot.internshipDomain || enrollment.snapshot.selectedInternship) || String(record.adminApprovedBy ?? "") !== String(enrollment.snapshot.adminApprovedBy ?? "") || !isValidDate(record.adminApprovedAt) || !isValidDate(enrollment.snapshot.adminApprovedAt) || record.adminApprovedAt.getTime() !== enrollment.snapshot.adminApprovedAt.getTime() || record.dashboardStudentId !== enrollment.snapshot.dashboardStudentId || !isValidDate(record.internshipStartedAt) || !isValidDate(record.internshipEndsAt) || !isValidDate(enrollment.snapshot.internshipStartedAt) || !isValidDate(enrollment.snapshot.internshipEndsAt) || record.internshipStartedAt.getTime() !== enrollment.snapshot.internshipStartedAt.getTime() || record.internshipEndsAt.getTime() !== enrollment.snapshot.internshipEndsAt.getTime() || record.internshipId !== enrollment.snapshot.internshipId || enrollment.student.dashboardSessionVersion !== session.sessionVersion || enrollment.snapshot.studentId !== record.studentId || enrollment.snapshot.applicationId !== record.applicationId || enrollment.snapshot.studentOpsApprovalStatus !== "approved" || !hasStudentOperationsApproval(record, now) || record.operationsApprovedBy !== String(enrollment.snapshot.studentOpsApprovedBy ?? "") || !isValidDate(record.operationsApprovedAt) || !isValidDate(enrollment.snapshot.studentOpsApprovedAt) || record.operationsApprovedAt.getTime() !== enrollment.snapshot.studentOpsApprovedAt.getTime() || enrollment.snapshot.dashboardDeactivatedAt != null || enrollment.student.operationsSyncStatus !== "synced" || enrollment.student.dashboardLoginEnabled !== true || enrollment.student.dashboardStatus !== "active" || enrollment.snapshot.dashboardAccountLocked === true || !isValidDate(enrollment.snapshot.internshipEndsAt) || enrollment.snapshot.internshipEndsAt <= now) {
    throw new StudentOperationsServiceError("TRAINING_ACCESS_DENIED", "The main enrollment is not active.", 403);
  }
  await assertEnrollmentUnchanged({ ...record, mainStudentId: id }, enrollment);
  const latest = await model.findById(record._id).maxTimeMS(8000).lean().exec();
  const checkedAt = new Date();
  if (!latest || !isValidDate(latest.updatedAt) || !isValidDate(record.updatedAt) || latest.updatedAt.getTime() !== record.updatedAt.getTime() || !isStudentOperationsSessionValid(latest, session.sessionVersion, session.issuedAt, checkedAt) || !canStudentOperationsAccessTrainingModule(latest, module, checkedAt)) {
    throw new StudentOperationsServiceError("ENROLLMENT_CHANGED", "The enrollment changed. Refresh and retry.", 409);
  }
  const schedule = getStudentOperationsWeeklyAssessmentSchedule(latest, checkedAt);
  if (schedule.length > plan.maximumWeekNumber) {
    throw new StudentOperationsServiceError("ASSESSMENT_SCHEDULE_INVALID", "The enrollment assessment schedule requires review.", 409);
  }
  const weeklyAssessment = {
    scheduleMode: "enrollment" as const,
    timezone: "Asia/Kolkata" as const,
    day: "enrollment-relative" as const,
    enrollmentWindows: Array.from({ length: plan.maximumWeekNumber }, (_, index) => {
      const weekNumber = index + 1;
      const window = getWeeklyAssessmentEnrollmentWindow(enrollment.snapshot.internshipStartedAt ?? null, enrollment.snapshot.internshipEndsAt ?? null, weekNumber);
      if (!window) throw new StudentOperationsServiceError("ASSESSMENT_SCHEDULE_INVALID", "The enrollment assessment window is invalid.", 409);
      return { weekNumber, ...window };
    }),
    questionCount: 30,
    durationMinutes: 15,
    maximumAttempts: 1,
    passingRequired: false as const,
    resultMode: "score-only" as const,
    expectedAssessments: plan.maximumWeekNumber,
    schedule,
  };
  return { mainStudentId: record.mainStudentId, studentId: record.studentId, applicationId: record.applicationId, plan, internshipStartedAt: enrollment.snapshot.internshipStartedAt, internshipEndsAt: enrollment.snapshot.internshipEndsAt, weeklyAssessment };
}
async function assertEnrollmentUnchanged(record: Awaited<ReturnType<typeof loadOperationsRecord>>, enrollment: Awaited<ReturnType<typeof requireAuthoritativeEnrollment>>, allowMirrorRepair = false) {
  const snapshot = enrollment.snapshot;
  if (snapshot.flowVersion === 2 && !allowMirrorRepair) {
    const domain = normalizeAssessmentDomain(snapshot.applicationDomain?.trim() || snapshot.selectionAssessmentDomain || "");
    if (record.flowVersion !== 2 || record.applicantId !== snapshot.applicantId || normalizeAssessmentDomain(typeof record.applicationDomain === "string" ? record.applicationDomain : "") !== domain || normalizeAssessmentDomain(typeof record.selectionAssessmentDomain === "string" ? record.selectionAssessmentDomain : "") !== domain || normalizeAssessmentDomain(typeof record.internshipTrack === "string" ? record.internshipTrack : "") !== domain || String(record.selectionAssessmentId ?? "") !== String(snapshot.selectionAssessmentId ?? "") || String(record.selectionAttemptId ?? "") !== String(snapshot.selectionAttemptId ?? "") || record.assessmentScore !== snapshot.assessmentScore || record.assessmentPassingScore !== snapshot.assessmentPassingScore || String(record.paymentRecordId ?? "") !== String(enrollment.payment._id) || record.checkoutLifecycleStatus !== "verified") {
      throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "The Operations record must match the authoritative selection and payment identity.", 409);
    }
  }
  const model = await getStudentOperationsModel();
  const latest = await model.findById(record._id).select("updatedAt").maxTimeMS(8000).lean().exec();
  const current = await StudentModel.findById(record.mainStudentId).select("updatedAt").maxTimeMS(8000).lean().exec();
  const updatedAt = (current as { updatedAt?: Date } | null)?.updatedAt;
  if (!latest || !isValidDate(latest.updatedAt) || !isValidDate(record.updatedAt) || latest.updatedAt.getTime() !== record.updatedAt.getTime() || !isValidDate(updatedAt) || !isValidDate(enrollment.snapshot.updatedAt) || updatedAt.getTime() !== enrollment.snapshot.updatedAt.getTime()) {
    throw new StudentOperationsServiceError("ENROLLMENT_CHANGED", "The enrollment changed. Refresh and retry.", 409);
  }
  const payment = await Payment.findById(enrollment.payment._id).maxTimeMS(8000).exec();
  if (!payment || !hasVerifiedPaymentEvidence(payment) || payment.verificationSource !== enrollment.payment.verificationSource || !isValidDate(payment.selectionWindowExpiresAt) || !isValidDate(enrollment.payment.selectionWindowExpiresAt) || payment.selectionWindowExpiresAt.getTime() !== enrollment.payment.selectionWindowExpiresAt.getTime() || normalizeEmail(payment.email) !== normalizeEmail(enrollment.snapshot.email) || normalizeDomain(payment.internship) !== normalizeDomain(enrollment.payment.internship)) throw new StudentOperationsServiceError("PAYMENT_EVIDENCE_CHANGED", "Payment evidence changed. Refresh and retry.", 409);
  assertStudentOperationsVerifiedPayment(enrollment.snapshot, payment);
}
async function resolveOperationsActor(actor: StudentOperationsActor, permission: StudentAdminPermission) {
  const authorized = await requireStudentOperationsPermission(actor, permission);
  const model = await getStudentAdminModel();
  const administrators = await model.find({ adminId: authorized.adminId }).select("_id adminId role").limit(2).maxTimeMS(8000).lean().exec();
  const administrator = administrators.length === 1 ? administrators[0] : null;
  if (!administrator) throw new StudentOperationsServiceError("ADMIN_NOT_FOUND", "Administrator not found.", 403);
  await requireStudentOperationsPermission(actor, permission);
  return { id: String(administrator._id), role: administrator.role };
}
export async function getEligibleStudents(actor: StudentOperationsActor, query: StudentOperationsDashboardQuery = {}) {
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  const result = await listStudentOperationsDashboardRecords({ ...query, paymentStatus: "paid", studentOpsApprovalStatus: "pending", studentOpsStatus: "pending-review" });
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  return result;
}
export async function approveStudentInternship(actor: StudentOperationsActor, studentId: string) {
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  await requireStudentOperationsPermission(actor, "generateDashboardCredentials");
  await requireStudentOperationsPermission(actor, "activateStudentDashboard");
  const administrator = await resolveOperationsActor(actor, "approveInternships");
  requireStudentIdentifier(studentId);
  const record = await loadOperationsRecord(studentId);
  const enrollment = await requireAuthoritativeEnrollment(record.mainStudentId);
  if (!canStudentOperationsApprove(record) || !canStudentAdminReviewVerifiedEnrollment(await requireStudentOperationsPermission(actor, "approveInternships"), record)) throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "Verified main enrollment exists, but the synchronized Operations record requires reconciliation.", 409);
  if (record.internshipId !== enrollment.snapshot.internshipId || record.studentId !== enrollment.snapshot.studentId || record.applicationId !== enrollment.snapshot.applicationId) throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "The synchronized enrollment requires review.", 409);
  if (normalizeDomain(record.internshipTrack) !== normalizeDomain(enrollment.snapshot.internshipTrack) || normalizeEmail(record.email) !== normalizeEmail(enrollment.snapshot.email) || record.razorpayOrderId !== enrollment.snapshot.razorpayOrderId || record.razorpayPaymentId !== enrollment.snapshot.razorpayPaymentId || record.internshipPlanCode !== normalizeStudentOperationsPlan(enrollment.snapshot.internshipPlanCode || enrollment.snapshot.internshipPlan)) {
    throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "The synchronized domain, plan and payment must match the main enrollment.", 409);
  }
  await assertStudentOperationsApprovalAllowed(actor, enrollment.snapshot, enrollment.payment);
  await requireStudentOperationsPermission(actor, "approveInternships");
  await requireStudentOperationsPermission(actor, "generateDashboardCredentials");
  await requireStudentOperationsPermission(actor, "activateStudentDashboard");
  await assertEnrollmentUnchanged(record, enrollment);
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  return approveStudentOperations({ studentId: record.mainStudentId, actor: administrator, approved: true });
}
export async function rejectStudentInternship(actor: StudentOperationsActor, studentId: string, reason: string) {
  const validatedReason = clean(reason, 500);
  if (validatedReason.length < 10 || /[\r\n]/.test(validatedReason)) throw new StudentOperationsServiceError("INVALID_REASON", "A review reason of 10–500 characters is required.");
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  const administrator = await resolveOperationsActor(actor, "rejectInternships");
  requireStudentIdentifier(studentId);
  const record = await loadOperationsRecord(studentId);
  const enrollment = await requireAuthoritativeEnrollment(record.mainStudentId);
  if (record.internshipId !== enrollment.snapshot.internshipId || record.studentId !== enrollment.snapshot.studentId || record.applicationId !== enrollment.snapshot.applicationId) throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "The synchronized enrollment requires review.", 409);
  if (enrollment.snapshot.studentOpsApprovalStatus !== "pending" || enrollment.snapshot.dashboardLoginEnabled === true || enrollment.snapshot.dashboardCredentialsGenerated === true || Boolean(enrollment.snapshot.dashboardStudentId)) throw new StudentOperationsServiceError("OPERATIONS_APPROVAL_CONFLICT", "The internship is not pending review.", 409);
  await requireStudentOperationsPermission(actor, "rejectInternships");
  await assertEnrollmentUnchanged(record, enrollment);
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  await requireStudentOperationsPermission(actor, "rejectInternships");
  const result = await approveStudentOperations({ studentId: record.mainStudentId, actor: administrator, approved: false, reason: validatedReason });
  if (!result.success || result.code !== "STUDENT_OPS_REJECTED") return result;
  try {
    const rejected = await StudentModel.findById(record.mainStudentId).maxTimeMS(8000).exec();
    const email = normalizeEmail(rejected?.email);
    const name = clean(rejected?.fullName, MAX_NAME_LENGTH);
    if (!rejected || rejected.studentOpsApprovalStatus !== "rejected" || rejected.dashboardLoginEnabled !== false || rejected.dashboardStatus !== "locked" || rejected.emailVerified !== true || rejected.studentId !== enrollment.snapshot.studentId || rejected.applicationId !== enrollment.snapshot.applicationId || rejected.razorpayPaymentId !== enrollment.snapshot.razorpayPaymentId || String(rejected.studentOpsApprovedBy ?? "") !== administrator.id || email !== normalizeEmail(enrollment.snapshot.email) || !EMAIL_PATTERN.test(email) || !name) {
      throw new Error("REJECTION_NOTIFICATION_IDENTITY_MISMATCH");
    }
    const plan = getStudentOperationsPlan(enrollment.snapshot.internshipPlanCode || enrollment.snapshot.internshipPlan);
    const notification = await sendNotificationEmail({
      email,
      name,
      subject: "CyberNet Careers | Enrollment Review Update",
      title: "Student Admin Enrollment Review Completed",
      message: `Your internship enrollment has not been approved following Student Operations review.\nApplication ID: ${rejected.applicationId}\nInternship domain: ${clean(enrollment.snapshot.internshipTrack, 150)}\nSelected plan: ${plan.name}\nRecorded payment: INR ${plan.amount}\nYour dashboard remains locked. Do not make another payment for this enrollment. Contact support for clarification and any applicable refund review. This notification does not confirm a refund.`,
    });
    if (!notification.success || !notification.messageId) throw new Error("REJECTION_NOTIFICATION_UNCONFIRMED");
    return { ...result, message: "Student Operations rejection saved and synchronized. Notification accepted by the email provider." };
  } catch {
    console.error("[StudentOperationsService] Enrollment rejection notification could not be confirmed");
    return { ...result, message: "Student Operations rejection saved and synchronized. Notification could not be confirmed." };
  }
}
export async function synchronizeStudentEnrollment(actor: StudentOperationsActor, studentId: string) {
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  await requireStudentOperationsPermission(actor, "activateStudentDashboard");
  const administrator = await resolveOperationsActor(actor, "approveInternships");
  const identifier = requireStudentIdentifier(studentId);
  await connectDB();
  const candidates = await StudentModel.find({ $or: [{ studentId: identifier }, { applicantId: identifier }, ...(/^[a-f0-9]{24}$/i.test(identifier) ? [{ _id: identifier }] : [])] }).limit(2).maxTimeMS(8000).exec();
  if (candidates.length > 1) throw new StudentOperationsServiceError("ENROLLMENT_IDENTITY_CONFLICT", "A unique student account is required.", 409);
  const candidate = candidates[0];
  if (candidate?.flowVersion === 2 && candidate.studentOpsApprovalStatus === "pending") {
    if (candidate.paymentStatus !== "paid" || candidate.studentOpsStatus !== "pending-review" || candidate.dashboardStatus !== "locked" || candidate.dashboardLoginEnabled === true || candidate.dashboardCredentialsGenerated === true || candidate.dashboardStudentId || !candidate.razorpayOrderId || !candidate.razorpayPaymentId) throw new StudentOperationsServiceError("ENROLLMENT_REVIEW_REQUIRED", "Verified pending enrollment is required for synchronization.", 409);
    await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
    await requireStudentOperationsPermission(actor, "approveInternships");
    await requireStudentOperationsPermission(actor, "activateStudentDashboard");
    await requireAuthoritativeEnrollment(String(candidate._id), true);
    await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
    await requireStudentOperationsPermission(actor, "approveInternships");
    await requireStudentOperationsPermission(actor, "activateStudentDashboard");
    return recordVerifiedPayment({ studentId: String(candidate._id), razorpayOrderId: candidate.razorpayOrderId, razorpayPaymentId: candidate.razorpayPaymentId });
  }
  const record = await loadOperationsRecord(studentId);
  const enrollment = await requireAuthoritativeEnrollment(record.mainStudentId);
  if (record.studentId !== enrollment.snapshot.studentId || record.applicationId !== enrollment.snapshot.applicationId || record.internshipId !== enrollment.snapshot.internshipId || normalizeEmail(record.email) !== normalizeEmail(enrollment.snapshot.email)) {
    throw new StudentOperationsServiceError("ENROLLMENT_IDENTITY_CONFLICT", "Enrollment identity requires Main Admin review.", 409);
  }
  await assertEnrollmentUnchanged(record, enrollment, true);
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  await requireStudentOperationsPermission(actor, "activateStudentDashboard");
  await requireStudentOperationsPermission(actor, "approveInternships");
  return reconcileStudentEnrollment({ studentId: record.mainStudentId, actor: administrator });
}

export async function generateStudentDashboardCredentials(actor: StudentOperationsActor, studentId: string, reason?: string) {
  const administrator = await resolveOperationsActor(actor, "generateDashboardCredentials");
  requireStudentIdentifier(studentId);
  const record = await loadOperationsRecord(studentId);
  await requireStudentOperationsPermission(actor, "activateStudentDashboard");
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  const authorized = await requireStudentOperationsPermission(actor, "generateDashboardCredentials");
  const now = new Date();
  const initialIssue = record.dashboardCredentialsGenerated !== true && canStudentOperationsGenerateCredentials(record, now) && canStudentAdminIssueEnrollmentCredentials(authorized, record, now);
  const recovery = record.dashboardCredentialsGenerated === true && canStudentOperationsRegenerateCredentials(record, now) && record.dashboardStatus !== "suspended";
  const validatedReason = clean(reason, 500);
  if (recovery && (validatedReason.length < 10 || validatedReason.length > 500)) throw new StudentOperationsServiceError("INVALID_REGENERATION_REASON", "Provide a regeneration reason of 10 to 500 characters.", 400);
  if (record.dashboardStudentId && ((record.flowVersion === 2 && !/^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(String(record.dashboardStudentId))) || [record.applicantId, record.studentId].some(id => typeof id === "string" && id.trim().toUpperCase() === String(record.dashboardStudentId).trim().toUpperCase()))) throw new StudentOperationsServiceError("CREDENTIAL_IDENTITY_CONFLICT", "Applicant and internship credential identities must remain separate.", 409);
  if (!initialIssue && !recovery) throw new StudentOperationsServiceError("OPERATIONS_STATE_CONFLICT", "The synchronized enrollment is not eligible for credential issuance or recovery.", 409);
  const enrollment = await requireAuthoritativeEnrollment(record.mainStudentId);
  const snapshot = enrollment.snapshot;
  const plan = assertStudentOperationsPlanSelection(snapshot, now);
  if (record.internshipId !== snapshot.internshipId || record.studentId !== snapshot.studentId || record.applicationId !== snapshot.applicationId || normalizeEmail(record.email) !== normalizeEmail(snapshot.email) || enrollment.student.emailVerified !== true || record.internshipPlanCode !== plan.code || record.internshipDurationDays !== plan.durationDays || record.razorpayOrderId !== snapshot.razorpayOrderId || record.razorpayPaymentId !== snapshot.razorpayPaymentId) throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "The synchronized enrollment requires review.", 409);
  if (snapshot.studentOpsApprovalStatus !== "approved" || (snapshot.operationsApprovalStatus != null && snapshot.operationsApprovalStatus !== "approved") || !/^[a-f0-9]{24}$/i.test(String(snapshot.studentOpsApprovedBy ?? "")) || !isValidDate(snapshot.studentOpsApprovedAt) || snapshot.studentOpsApprovedAt.getTime() <= 0 || snapshot.studentOpsApprovedAt > now || !hasStudentOperationsApproval(record, now) || record.operationsApprovedBy !== String(snapshot.studentOpsApprovedBy) || !isValidDate(record.operationsApprovedAt) || record.operationsApprovedAt.getTime() !== snapshot.studentOpsApprovedAt.getTime()) throw new StudentOperationsServiceError("OPERATIONS_APPROVAL_REQUIRED", "Student Operations approval is required.", 403);
  if (initialIssue && (snapshot.dashboardCredentialsGenerated === true || snapshot.dashboardLoginEnabled === true || Boolean(snapshot.dashboardStudentId))) {
    throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "Existing internship credentials require synchronization before recovery.", 409);
  }
  if (recovery) {
    if (snapshot.dashboardCredentialsGenerated !== true || snapshot.dashboardMustChangePassword !== record.dashboardMustChangePassword ||
      snapshot.dashboardStudentId !== record.dashboardStudentId || (isValidDate(snapshot.dashboardCredentialsGeneratedAt) ? snapshot.dashboardCredentialsGeneratedAt.getTime() : null) !== (isValidDate(record.dashboardCredentialsGeneratedAt) ? record.dashboardCredentialsGeneratedAt.getTime() : null) || (isValidDate(snapshot.dashboardCredentialsExpiresAt) ? snapshot.dashboardCredentialsExpiresAt.getTime() : null) !== (isValidDate(record.dashboardCredentialsExpiresAt) ? record.dashboardCredentialsExpiresAt.getTime() : null) || enrollment.student.operationsSyncStatus !== "synced" || enrollment.student.studentOpsStatus !== "active" || (!awaitingCredentialDelivery(enrollment.student) && enrollment.student.internshipStatus !== "active") || snapshot.dashboardAccountLocked === true ||
      snapshot.dashboardDeactivatedAt != null || enrollment.student.dashboardStatus === "suspended" || enrollment.student.dashboardStatus !== record.dashboardStatus ||
      enrollment.student.dashboardLoginEnabled !== record.dashboardLoginEnabled || enrollment.student.dashboardSessionVersion !== record.dashboardSessionVersion ||
      typeof record.dashboardSessionVersion !== "number" || !Number.isSafeInteger(record.dashboardSessionVersion) || record.dashboardSessionVersion < 0 ||
      !isValidDate(snapshot.internshipStartedAt) || !isValidDate(snapshot.internshipEndsAt) ||
      !isValidDate(record.internshipStartedAt) || !isValidDate(record.internshipEndsAt) ||
      snapshot.internshipStartedAt > now || snapshot.internshipEndsAt <= now ||
      snapshot.internshipEndsAt.getTime() - snapshot.internshipStartedAt.getTime() !== plan.durationDays * DAY_MS ||
      snapshot.internshipStartedAt.getTime() !== record.internshipStartedAt.getTime() || snapshot.internshipEndsAt.getTime() !== record.internshipEndsAt.getTime()) {
      throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "Credential recovery requires matching active enrollment records.", 409);
    }
  }
  await assertEnrollmentUnchanged(record, enrollment);
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  await requireStudentOperationsPermission(actor, "activateStudentDashboard");
  await requireStudentOperationsPermission(actor, "generateDashboardCredentials");
  const input = { studentId: record.mainStudentId, actor: administrator, sendCredentials: true, reason: recovery ? validatedReason : undefined };
  return generateDashboardCredentials(input);
}
export async function activateStudentDashboard(actor: StudentOperationsActor, studentId: string) {
  const administrator = await resolveOperationsActor(actor, "activateStudentDashboard");
  requireStudentIdentifier(studentId);
  const record = await loadOperationsRecord(studentId);
  if (record.dashboardLoginEnabled === true && record.dashboardStatus === "active") throw new StudentOperationsServiceError("DASHBOARD_ALREADY_ACTIVE", "Dashboard is already active. Identity or session mismatches require synchronization review.", 409);
  if (!canStudentOperationsActivateDashboard(record)) throw new StudentOperationsServiceError("OPERATIONS_STATE_CONFLICT", "The synchronized enrollment is not eligible for this operation.", 409);
  const enrollment = await requireAuthoritativeEnrollment(record.mainStudentId);
  if (record.internshipId !== enrollment.snapshot.internshipId || record.studentId !== enrollment.snapshot.studentId || record.applicationId !== enrollment.snapshot.applicationId) throw new StudentOperationsServiceError("ENROLLMENT_SYNC_REQUIRED", "The synchronized enrollment requires review.", 409);
  await assertStudentOperationsDashboardActivationAllowed(actor, enrollment.snapshot, enrollment.payment);
  await requireStudentOperationsPermission(actor, "activateStudentDashboard");
  await assertEnrollmentUnchanged(record, enrollment);
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  await requireStudentOperationsPermission(actor, "activateStudentDashboard");
  return updateDashboardStatus({ studentId: record.mainStudentId, actor: administrator, status: "active" });
}
export async function suspendStudentDashboard(actor: StudentOperationsActor, studentId: string, reason: string) {
  const validatedReason = clean(reason, 500);
  if (validatedReason.length < 10 || /[\r\n]/.test(validatedReason)) throw new StudentOperationsServiceError("INVALID_REASON", "A suspension reason is required.");
  const administrator = await resolveOperationsActor(actor, "suspendStudentDashboard");
  requireStudentIdentifier(studentId);
  const record = await loadOperationsRecord(studentId);
  await requireStudentOperationsPermission(actor, "suspendStudentDashboard");
  return updateDashboardStatus({ studentId: record.mainStudentId, actor: administrator, status: "suspended", reason: validatedReason });
}
export async function getStudentOperationsCompletionReview(actor: StudentOperationsActor, studentId: string) {
  await requireStudentOperationsPermission(actor, "approveInternships");
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  const record = await loadOperationsRecord(studentId);
  const enrollment = await requireAuthoritativeEnrollment(record.mainStudentId);
  if (enrollment.snapshot.flowVersion !== 2 || enrollment.snapshot.studentOpsApprovalStatus !== "approved" || !hasStudentOperationsApproval(record)) throw new StudentOperationsServiceError("OPERATIONS_APPROVAL_REQUIRED", "An approved enrollment is required.", 403);
  await assertEnrollmentUnchanged(record, enrollment);
  const { getVerifiedStudentProgress } = await import("@/services/student-progress.service");
  const progress = await getVerifiedStudentProgress(record.mainStudentId);
  await assertEnrollmentUnchanged(record, enrollment);
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  await requireStudentOperationsPermission(actor, "approveInternships");
  return { studentId: record.mainStudentId, internId: progress.internId, progress, readyForCompletionReview: progress.completionEligible === true && progress.progressVerified === true && progress.durationCompleted === true, certificateEligible: progress.certificateEligible === true, mainAdminCompletionApprovalRequired: progress.certificateEligible !== true, readOnly: true };
}

export async function synchronizeStudentOperationsProgress(actor: StudentOperationsActor, studentId: string) {
  await requireStudentOperationsPermission(actor, "approveInternships");
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  const record = await loadOperationsRecord(studentId);
  const enrollment = await requireAuthoritativeEnrollment(record.mainStudentId);
  await assertEnrollmentUnchanged(record, enrollment);
  const { getVerifiedStudentProgress } = await import("@/services/student-progress.service");
  const progress = await getVerifiedStudentProgress(record.mainStudentId);
  if (!progress.progressVerified || !hasStudentOperationsApproval(record) || record.flowVersion !== 2) throw new StudentOperationsServiceError("PROGRESS_UNVERIFIED", "Verified enrollment progress is required.", 409);
  await assertEnrollmentUnchanged(record, enrollment);
  await requireStudentOperationsPermission(actor, "approveInternships");
  await requireStudentOperationsPermission(actor, "reviewVerifiedPayments");
  const model = await getStudentOperationsModel();
  const result = await model.updateOne({ _id: record._id, updatedAt: record.updatedAt, completionApprovalStatus: { $ne: "approved" }, syncStatus: "synced" }, { $set: { learningProgressPercentage: progress.overallProgressPercentage, taskCompletionPercentage: progress.taskCompletionPercentage, attendancePercentage: progress.attendance.percentage, trainingAssessmentsAssigned: progress.weeklyAssessments.expectedAssessments, trainingAssessmentsCompleted: progress.weeklyAssessments.completedAssessments, trainingAssessmentsMissed: progress.weeklyAssessments.missedAssessments, codingProblemsAssigned: progress.coding.required, codingProblemsSolved: progress.coding.solved } }, { runValidators: true }).exec();
  if (result.matchedCount !== 1) throw new StudentOperationsServiceError("PROGRESS_SYNC_CONFLICT", "Progress changed or completion is already approved.", 409);
  return { studentId: record.mainStudentId, synchronized: true, progress: await getVerifiedStudentProgress(record.mainStudentId) };
}

export async function approveStudentOperationsCompletion(token: string, studentId: string, reason: string, expectedEvidenceDigest: string) {
  const admin = await getVerifiedMainAdminFromToken(token);
  if (!admin || !/^[a-f0-9]{24}$/i.test(admin.id)) throw new StudentOperationsServiceError("MAIN_ADMIN_REQUIRED", "Main Admin authorization is required.", 403);
  const reviewReason = clean(reason, 500);
  if (reviewReason.length < 10 || !/^[a-f0-9]{64}$/.test(expectedEvidenceDigest)) throw new StudentOperationsServiceError("INVALID_COMPLETION_REVIEW", "A review reason and current evidence digest are required.");
  const record = await loadOperationsRecord(studentId);
  const enrollment = await requireAuthoritativeEnrollment(record.mainStudentId);
  if (record.flowVersion !== 2 || !hasStudentOperationsApproval(record) || enrollment.snapshot.studentOpsApprovalStatus !== "approved") throw new StudentOperationsServiceError("OPERATIONS_APPROVAL_REQUIRED", "Approved enrollment required.", 409);
  await assertEnrollmentUnchanged(record, enrollment);
  const { getVerifiedStudentProgress } = await import("@/services/student-progress.service");
  const progress = await getVerifiedStudentProgress(record.mainStudentId);
  if (!progress.progressVerified || !progress.completionEligible || !progress.durationCompleted || progress.overallProgressPercentage !== 100 || progress.progressEvidenceDigest !== expectedEvidenceDigest) throw new StudentOperationsServiceError("COMPLETION_EVIDENCE_INVALID", "Current verified completion evidence is required.", 409);
  if (progress.certificateEligible) return { studentId: record.mainStudentId, alreadyApproved: true, certificateEligible: true, progress };
  if (record.completionApprovalStatus === "approved") throw new StudentOperationsServiceError("COMPLETION_RECONCILIATION_REQUIRED", "Existing approval requires reconciliation.", 409);
  await assertEnrollmentUnchanged(record, enrollment);
  const currentAdmin = await getVerifiedMainAdminFromToken(token);
  if (!currentAdmin || currentAdmin.id !== admin.id) throw new StudentOperationsServiceError("MAIN_ADMIN_REQUIRED", "Main Admin authorization is required.", 403);
  const now = new Date();
  const model = await getStudentOperationsModel();
  const result = await model.updateOne({ _id: record._id, updatedAt: record.updatedAt, completionApprovalStatus: { $ne: "approved" }, syncStatus: "synced", internshipEndsAt: { $lte: now }, certificateStatus: "not-eligible" }, { $set: { progressVerifiedAt: now, progressEvidenceDigest: expectedEvidenceDigest, completionApprovalStatus: "approved", completionApprovedBy: admin.id, completionApprovedAt: now, completionReviewReason: reviewReason, internshipCompletedAt: now, operationsStatus: "completed", studentOpsStatus: "completed", learningStatus: "completed", learningProgressPercentage: 100, taskCompletionPercentage: 100, attendancePercentage: 100 } }, { runValidators: true }).exec();
  if (result.modifiedCount !== 1) throw new StudentOperationsServiceError("COMPLETION_CONFLICT", "Completion state changed. Refresh and retry.", 409);
  const verified = await getVerifiedStudentProgress(record.mainStudentId);
  return { studentId: record.mainStudentId, approvalSaved: true, certificateEligible: verified.certificateEligible, mainStudentSynchronizationRequired: true, progress: verified };
}

export const studentOperationsService = {
  getStudentOperationsCompletionReview,
  synchronizeStudentOperationsProgress,
  approveStudentOperationsCompletion,
  requireStudentOperationsTrainingAccess,
  getEligibleStudents,
  approveStudentInternship,
  rejectStudentInternship,
  generateStudentDashboardCredentials,
  synchronizeStudentEnrollment,
  activateStudentDashboard,
  suspendStudentDashboard,
  registerStudentAdmin,
  verifyStudentAdminRegistrationOtp,
  resendStudentAdminRegistrationOtp,
  normalizeStudentOperationsPlan,
  getStudentOperationsPlan,
  getStudentOperationsPlans,
  getInternshipSelectionDeadline,
  getInternshipCheckoutDeadline,
  getInternshipCompletionDate,
  getInitialCredentialsExpiry,
  requireStudentOperationsPermission,
  assertStudentOperationsMainApproval,
  assertStudentOperationsAssessmentPassed,
  assertStudentOperationsPlanSelection,
  assertStudentOperationsCheckoutAllowed,
  assertStudentOperationsVerifiedPayment,
  assertStudentOperationsApprovalAllowed,
  assertStudentOperationsDashboardActivationAllowed,
};
export default studentOperationsService;
