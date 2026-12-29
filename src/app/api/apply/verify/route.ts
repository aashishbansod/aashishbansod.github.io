import { NextResponse } from "next/server";
import crypto from "node:crypto";
import connectDB from "@/lib/mongodb";
import Application from "@/models/Application";
import EmailVerification from "@/models/EmailVerification";
import Internship from "@/models/Internship";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
const OTP_LENGTH = 6;
const MAX_OTP_ATTEMPTS = 5;
const MAX_APPLICATION_ID_ATTEMPTS = 10;
type PendingApplication = {
  fullName: string;
  email: string;
  phone: string;
  collegeUniversity: string;
  course: string;
  branchStream: string;
  graduationYear: string;
  internshipTrack: string;
  skills: string[];
  consentTerms: boolean;
  consentPrivacy: boolean;
  consentDeclaration: boolean;
};
type VerifyBody = {
  email?: unknown;
  otp?: unknown;
  action?: unknown;
};
type RouteErrorCode =
  | "INVALID_JSON"
  | "EMAIL_REQUIRED"
  | "INVALID_EMAIL"
  | "OTP_REQUIRED"
  | "INVALID_OTP"
  | "OTP_SESSION_NOT_FOUND"
  | "OTP_HASH_MISSING"
  | "OTP_EXPIRED"
  | "OTP_ATTEMPTS_EXCEEDED"
  | "INVALID_APPLICATION_SESSION"
  | "INTERNSHIP_NOT_FOUND"
  | "INTERNSHIP_UNAVAILABLE"
  | "APPLICATION_ALREADY_EXISTS"
  | "APPLICATION_CREATE_FAILED"
  | "VERIFICATION_FAILED"
  | "METHOD_NOT_ALLOWED";
class RouteError extends Error {
  public readonly code: RouteErrorCode;
  public readonly status: number;
  constructor(
    message: string,
    code: RouteErrorCode,
    status: number,
  ) {
    super(message);
    this.name = "RouteError";
    this.code = code;
    this.status = status;
  }
}
function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
  headers?: HeadersInit,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control":
        "private, no-store, no-cache, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      ...headers,
    },
  });
}
function errorResponse(
  message: string,
  code: RouteErrorCode,
  status: number,
  extra: Record<string, unknown> = {},
): NextResponse {
  return jsonResponse(
    {
      success: false,
      verified: false,
      message,
      code,
      ...extra,
    },
    status,
  );
}
function cleanString(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : "";
}
function normalizeEmail(value: unknown): string {
  return cleanString(value).toLowerCase();
}
function normalizeOtp(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function normalizeSkills(
  value: unknown,
): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return Array.from(
    new Set(
      value
        .filter(
          (
            skill,
          ): skill is string =>
            typeof skill === "string",
        )
        .map((skill) => skill.trim())
        .filter(Boolean)
        .slice(0, 20),
    ),
  );
}
function isValidEmail(
  email: string,
): boolean {
  return (
    email.length > 0 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      email,
    )
  );
}
function isValidGraduationYear(
  value: string,
): boolean {
  const year = Number(value);
  return (
    Number.isInteger(year) &&
    year >= 2020 &&
    year <= 2050
  );
}
function isValidPhone(
  value: string,
): boolean {
  return /^\+[1-9]\d{6,14}$/.test(
    value.replace(/\s+/g, ""),
  );
}
function hashOtp(
  otp: string,
): string {
  return crypto
    .createHash("sha256")
    .update(otp, "utf8")
    .digest("hex");
}
function timingSafeCompare(
  first: string,
  second: string,
): boolean {
  const firstBuffer =
    Buffer.from(first, "utf8");
  const secondBuffer =
    Buffer.from(second, "utf8");
  if (
    firstBuffer.length !==
    secondBuffer.length
  ) {
    return false;
  }
  return crypto.timingSafeEqual(
    firstBuffer,
    secondBuffer,
  );
}
function generateApplicationId(): string {
  const year =
    new Date().getFullYear();
  const randomNumber =
    crypto.randomInt(
      100000,
      1000000,
    );
  return `CN-${year}-${randomNumber}`;
}
function isDuplicateKeyError(
  error: unknown,
): boolean {
  if (
    !error ||
    typeof error !== "object"
  ) {
    return false;
  }
  if (!("code" in error)) {
    return false;
  }
  return (
    Number(
      (
        error as {
          code?: unknown;
        }
      ).code,
    ) === 11000
  );
}
async function generateUniqueApplicationId(): Promise<string> {
  for (
    let attempt = 0;
    attempt <
    MAX_APPLICATION_ID_ATTEMPTS;
    attempt += 1
  ) {
    const candidate =
      generateApplicationId();
    const exists =
      await Application.exists({
        applicationId:
          candidate,
      });
    if (!exists) {
      return candidate;
    }
  }
  throw new Error(
    "Unable to generate a unique application ID.",
  );
}
async function validateInternshipDomain(
  internshipTrack: string,
): Promise<{
  title: string;
  domain: string;
}> {
  const track =
    cleanString(
      internshipTrack,
    );
  if (!track) {
    throw new RouteError(
      "Selected internship domain is missing.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  const escapedTrack = track.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const internship =
    await Internship.findOne({
      $or: [
        {
          domain: {
            $regex: `^${escapedTrack}$`,
            $options: "i",
          },
        },
        {
          assessmentDomain: {
            $regex: `^${escapedTrack}$`,
            $options: "i",
          },
        },
      ],
      status: "active",
      isPublic: true,
      isSelectable: true,
      applicationRequired: true,
      assessmentRequired: true,
      $and: [{ $or: [{ endDate: { $exists: false } }, { endDate: null }, { endDate: { $gte: new Date() } }] }],
    })
      .select({
        title: 1,
        name: 1,
        domain: 1,
        assessmentDomain: 1,
      })
      .sort({
        sortOrder: 1,
        createdAt: -1,
      })
      .lean()
      .exec();
  if (!internship) {
    throw new RouteError(
      "The selected internship domain is no longer available. Please submit the application again.",
      "INTERNSHIP_UNAVAILABLE",
      409,
    );
  }
  const title =
    cleanString(
      (internship as Record<string, unknown>)
        .title,
    ) ||
    cleanString(
      (internship as Record<string, unknown>)
        .name,
    ) ||
    track;
  const domain =
    cleanString(
      (internship as Record<string, unknown>)
        .domain,
    ) ||
    cleanString(
      (internship as Record<string, unknown>)
        .assessmentDomain,
    ) ||
    track;
  return {
    title,
    domain,
  };
}
function normalizePendingApplication(
  value: unknown,
): PendingApplication {
  if (
    !value ||
    typeof value !== "object"
  ) {
    throw new RouteError(
      "The application verification session is invalid. Please submit the application again.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  const pending =
    value as Record<string, unknown>;
  const fullName =
    cleanString(
      pending.fullName,
    );
  const email =
    normalizeEmail(
      pending.email,
    );
  const phone =
    cleanString(
      pending.phone,
    ).replace(/\s+/g, "");
  const collegeUniversity =
    cleanString(
      pending.collegeUniversity,
    );
  const course =
    cleanString(
      pending.course,
    );
  const branchStream =
    cleanString(
      pending.branchStream,
    );
  const graduationYear =
    cleanString(
      pending.graduationYear,
    );
  const internshipTrack =
    cleanString(
      pending.internshipTrack,
    );
  const skills =
    normalizeSkills(
      pending.skills,
    );
  const consentTerms =
    pending.consentTerms === true;
  const consentPrivacy =
    pending.consentPrivacy === true;
  const consentDeclaration =
    pending.consentDeclaration === true;
  if (
    fullName.length < 3 ||
    fullName.length > 120
  ) {
    throw new RouteError(
      "The application name is invalid. Please submit the application again.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (!isValidEmail(email)) {
    throw new RouteError(
      "The application email is invalid. Please submit the application again.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (!isValidPhone(phone)) {
    throw new RouteError(
      "The application phone number is invalid. Please submit the application again.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (
    collegeUniversity.length < 2 ||
    collegeUniversity.length > 200
  ) {
    throw new RouteError(
      "The college / university information is invalid.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (
    course.length < 2 ||
    course.length > 120
  ) {
    throw new RouteError(
      "The course information is invalid.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (
    branchStream.length < 2 ||
    branchStream.length > 120
  ) {
    throw new RouteError(
      "The branch / stream information is invalid.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (
    !isValidGraduationYear(
      graduationYear,
    )
  ) {
    throw new RouteError(
      "The graduation year is invalid.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (
    internshipTrack.length < 2 ||
    internshipTrack.length > 120
  ) {
    throw new RouteError(
      "The selected internship domain is invalid.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (
    skills.length < 1 ||
    skills.length > 20
  ) {
    throw new RouteError(
      "At least one valid skill is required.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  if (
    !consentTerms ||
    !consentPrivacy ||
    !consentDeclaration
  ) {
    throw new RouteError(
      "Required application confirmations are missing. Please submit the application again.",
      "INVALID_APPLICATION_SESSION",
      400,
    );
  }
  return {
    fullName,
    email,
    phone,
    collegeUniversity,
    course,
    branchStream,
    graduationYear,
    internshipTrack,
    skills,
    consentTerms,
    consentPrivacy,
    consentDeclaration,
  };
}
async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        throw new RangeError("Body too large");
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    reader.releaseLock();
  }
}
export async function POST(
  request: Request,
): Promise<NextResponse> {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") return errorResponse("Invalid request origin.", "VERIFICATION_FAILED", 403);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return errorResponse("Content-Type must be application/json.", "INVALID_JSON", 415);
    let body: VerifyBody;
    try {
      body =
        (await readBody(request)) as VerifyBody;
    } catch (error) {
      if (error instanceof RangeError) return errorResponse("Request body too large.", "INVALID_JSON", 413);
      return errorResponse(
        "Invalid JSON request.",
        "INVALID_JSON",
        400,
      );
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return errorResponse("Invalid JSON request.", "INVALID_JSON", 400);
    }
    const action =
      typeof body.action === "string"
        ? body.action
            .trim()
            .toLowerCase()
        : "verify";
    if (
      action !== "verify"
    ) {
      return errorResponse(
        "Unsupported verification action. Please use the application endpoint to request a new OTP.",
        "VERIFICATION_FAILED",
        400,
      );
    }
    const email =
      normalizeEmail(
        body.email,
      );
    if (!email) {
      return errorResponse(
        "Email is required.",
        "EMAIL_REQUIRED",
        400,
      );
    }
    if (
      !isValidEmail(email)
    ) {
      return errorResponse(
        "Please enter a valid email address.",
        "INVALID_EMAIL",
        400,
      );
    }
    const otp =
      normalizeOtp(
        body.otp,
      );
    if (!otp) {
      return errorResponse(
        "OTP is required.",
        "OTP_REQUIRED",
        400,
      );
    }
    if (
      otp.length !== OTP_LENGTH || !/^\d{6}$/.test(otp)
    ) {
      return errorResponse(
        "Please enter the 6-digit OTP sent to your email.",
        "INVALID_OTP",
        400,
      );
    }
    try {
      await connectDB();
    } catch {
      console.error("[APPLY/VERIFY] Database connection error:");
      return errorResponse(
        "Unable to connect to the database. Please try again.",
        "VERIFICATION_FAILED",
        503,
      );
    }
    const existingApplication =
      await Application.findOne({
        email,
      })
        .select({
          _id: 1,
          applicationId: 1,
          status: 1,
        })
        .lean()
        .exec();
    if (
      existingApplication
    ) {
      return errorResponse(
        "An application with this email address already exists.",
        "APPLICATION_ALREADY_EXISTS",
        409,
        {
          applicationId:
            cleanString(
              existingApplication.applicationId,
            ),
          status:
            cleanString(
              existingApplication.status,
            ),
        },
      );
    }
    const verification =
      await EmailVerification.findOne({
        email,
      })
        .select("+otpHash")
        .exec();
    if (!verification) {
      return errorResponse(
        "OTP session not found or already expired. Please submit the application again.",
        "OTP_SESSION_NOT_FOUND",
        404,
      );
    }
    const storedOtpHash =
      cleanString(
        verification.otpHash,
      );
    if (!/^[a-f0-9]{64}$/.test(storedOtpHash) || verification.verifiedAt) {
      console.error("[APPLY/VERIFY] OTP hash missing.");
      return errorResponse(
        "The OTP session is invalid. Please request a new OTP.",
        "OTP_HASH_MISSING",
        400,
      );
    }
    const now =
      new Date();
    const expiresAt =
      verification.expiresAt;
    if (
      !(expiresAt instanceof Date) || !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <=
        now.getTime()
    ) {
      return errorResponse(
        "This OTP has expired. Please request a new OTP.",
        "OTP_EXPIRED",
        410,
      );
    }
    const attempts = Math.max(
      0,
      Number(
        verification.attempts ?? 0,
      ),
    );
    const configuredMaxAttempts =
      Number(
        verification.maxAttempts ??
          MAX_OTP_ATTEMPTS,
      );
    const maxAttempts =
      Math.min(
        MAX_OTP_ATTEMPTS,
        Math.max(
          1,
          Number.isFinite(
            configuredMaxAttempts,
          )
            ? configuredMaxAttempts
            : MAX_OTP_ATTEMPTS,
        ),
      );
    if (
      attempts >= maxAttempts
    ) {
      return errorResponse(
        "Too many incorrect OTP attempts. Please request a new OTP.",
        "OTP_ATTEMPTS_EXCEEDED",
        429,
      );
    }
    const submittedOtpHash =
      hashOtp(otp);
    const otpMatches =
      timingSafeCompare(
        submittedOtpHash,
        storedOtpHash,
      );
    if (!otpMatches) {
      const updated = await EmailVerification.findOneAndUpdate(
        { _id: verification._id, otpHash: storedOtpHash, verifiedAt: null, lastSentAt: verification.lastSentAt, expiresAt: { $gt: new Date() }, attempts: { $lt: maxAttempts } },
        { $inc: { attempts: 1 } },
        { new: true },
      ).exec();
      if (!updated || updated.attempts >= maxAttempts) {
        return errorResponse("OTP expired, changed or maximum attempts reached. Please request a new OTP.", "OTP_ATTEMPTS_EXCEEDED", 429);
      }
      return errorResponse(`Invalid OTP. ${maxAttempts - updated.attempts} attempt(s) remaining.`, "INVALID_OTP", 400);
    }
    const pending =
      normalizePendingApplication(
        verification.pendingApplication,
      );
    if (
      pending.email !==
      email
    ) {
      console.error("[APPLY/VERIFY] Verification email mismatch.");
      return errorResponse(
        "The verification session does not match this email address.",
        "INVALID_APPLICATION_SESSION",
        400,
      );
    }
    const internship =
      await validateInternshipDomain(
        pending.internshipTrack,
      );
    const duplicateBeforeCreate =
      await Application.findOne({
        email,
      })
        .select({
          _id: 1,
          applicationId: 1,
          status: 1,
        })
        .lean()
        .exec();
    if (
      duplicateBeforeCreate
    ) {
      return errorResponse(
        "An application with this email address already exists.",
        "APPLICATION_ALREADY_EXISTS",
        409,
        {
          applicationId:
            cleanString(
              duplicateBeforeCreate.applicationId,
            ),
          status:
            cleanString(
              duplicateBeforeCreate.status,
            ),
        },
      );
    }
    const applicationId =
      await generateUniqueApplicationId();
    let application;
    try {
      application = await Application.db.transaction(async session => {
        const claim = await EmailVerification.deleteOne({
          _id: verification._id,
          email,
          otpHash: storedOtpHash,
          verifiedAt: null,
          lastSentAt: verification.lastSentAt,
          "pendingApplication.email": email,
          expiresAt: { $gt: new Date() },
          attempts: { $lt: maxAttempts },
        }).session(session).exec();
        if (claim.deletedCount !== 1) return null;
        return new Application({
          applicationId,
          flowVersion: 2,
          applicantAccessStatus: "pending",
          enrollmentReviewStatus: "not_ready",
          finalAccountStatus: "not_created",
          fullName:
            pending.fullName,
          email:
            pending.email,
          phone:
            pending.phone,
          collegeUniversity:
            pending.collegeUniversity,
          course:
            pending.course,
          branchStream:
            pending.branchStream,
          graduationYear:
            pending.graduationYear,
          internshipTrack:
            internship.domain,
          skills:
            pending.skills,
          consentTerms:
            true,
          consentPrivacy:
            true,
          consentDeclaration:
            true,
          emailVerified:
            true,
          emailVerifiedAt:
            now,
          status:
            "pending",
          assessmentStatus:
            "not_started",
          internshipEligible:
            false,
          selectedDuration:
            undefined,
          paymentStatus:
            "not_required",
          paymentId:
            undefined,
        }).save({ session });
      });
      if (!application) {
        return errorResponse("OTP session changed or expired. Please request a new OTP.", "OTP_EXPIRED", 409);
      }
    } catch (error) {
      if (
        isDuplicateKeyError(
          error,
        )
      ) {
        const duplicate =
          await Application.findOne({
            email,
          })
            .select({
              applicationId: 1,
              status: 1,
            })
            .lean()
            .exec();
        return errorResponse(
          "An application with this email address already exists.",
          "APPLICATION_ALREADY_EXISTS",
          409,
          {
            applicationId:
              cleanString(
                duplicate?.applicationId,
              ),
            status:
              cleanString(
                duplicate?.status,
              ),
          },
        );
      }
      console.error("[APPLY/VERIFY] Application creation failed:");
      return errorResponse(
        "Unable to create your application right now. Please try again.",
        "APPLICATION_CREATE_FAILED",
        500,
      );
    }
    return jsonResponse(
      {
        success: true,
        verified: true,
        applicationCreated:
          true,
        message:
          "Email verified successfully. Your application has been submitted and is pending Main Admin review.",
        applicationId:
          application.applicationId,
        email:
          application.email,
        status:
          application.status,
        internship: {
          title:
            internship.title,
          domain:
            internship.domain,
        },
        nextStep:
          "Your application will be reviewed by the Main Admin. If approved, your Applicant ID and temporary password will be sent to your email.",
        workflow: {
          emailVerified:
            true,
          applicationStatus:
            "pending",
          assessmentStatus:
            "not_started",
          internshipEligible:
            false,
          planSelected:
            false,
          paymentRequired:
            false,
          studentAccountCreated:
            false,
        },
        submittedAt:
          application.createdAt,
      },
      201,
    );
  } catch (error) {
    if (
      error instanceof RouteError
    ) {
      return errorResponse(
        error.message,
        error.code,
        error.status,
      );
    }
    console.error("[POST /api/apply/verify] Unexpected error:");
    return errorResponse(
      "Unable to verify OTP and complete your application. Please try again.",
      "VERIFICATION_FAILED",
      500,
    );
  }
}
export async function GET(): Promise<NextResponse> {
  return errorResponse(
    "Use POST /api/apply/verify to verify the email OTP.",
    "METHOD_NOT_ALLOWED",
    405,
    {
      allow:
        "POST, OPTIONS",
    },
  );
}
export async function PUT(): Promise<NextResponse> {
  return errorResponse(
    "PUT is not supported for OTP verification.",
    "METHOD_NOT_ALLOWED",
    405,
    {
      allow:
        "POST, OPTIONS",
    },
  );
}
export async function PATCH(): Promise<NextResponse> {
  return errorResponse(
    "PATCH is not supported for OTP verification.",
    "METHOD_NOT_ALLOWED",
    405,
    {
      allow:
        "POST, OPTIONS",
    },
  );
}
export async function DELETE(): Promise<NextResponse> {
  return errorResponse(
    "DELETE is not supported for OTP verification.",
    "METHOD_NOT_ALLOWED",
    405,
    {
      allow:
        "POST, OPTIONS",
    },
  );
}
export async function OPTIONS(): Promise<NextResponse> {
  return jsonResponse(
    {
      success: true,
      message:
        "API methods available.",
      methods: [
        "POST",
        "OPTIONS",
      ],
    },
    200,
    {
      Allow:
        "POST, OPTIONS",
    },
  );
}