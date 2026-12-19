import crypto from "node:crypto";
import Otp from "@/models/Otp";

const DEFAULT_OTP_LENGTH = 6;
const DEFAULT_OTP_EXPIRE_MINUTES = 10;

const parsedOtpLength = Number(
  process.env.OTP_LENGTH
);

const parsedExpireMinutes = Number(
  process.env.OTP_EXPIRE_MINUTES
);

export const OTP_LENGTH =
  Number.isInteger(parsedOtpLength) &&
  parsedOtpLength >= 4 &&
  parsedOtpLength <= 10
    ? parsedOtpLength
    : DEFAULT_OTP_LENGTH;

export const OTP_EXPIRE_MINUTES =
  Number.isFinite(parsedExpireMinutes) &&
  parsedExpireMinutes > 0 &&
  parsedExpireMinutes <= 60
    ? parsedExpireMinutes
    : DEFAULT_OTP_EXPIRE_MINUTES;

export const OTP_PURPOSES = [
  "registration",
  "login",
  "password-reset",
  "verification",
] as const;

export type OTPPurpose =
  (typeof OTP_PURPOSES)[number];

type OtpModelPurpose =
  | "APPLICATION"
  | "LOGIN"
  | "EMAIL_VERIFICATION"
  | "PASSWORD_RESET";

function toModelPurpose(
  purpose: OTPPurpose
): OtpModelPurpose {
  switch (purpose) {
    case "registration":
      return "APPLICATION";
    case "login":
      return "LOGIN";
    case "password-reset":
      return "PASSWORD_RESET";
    case "verification":
      return "EMAIL_VERIFICATION";
  }
}

interface OTPDocumentData {
  email: string;
  otp: string;
  purpose: OtpModelPurpose;
  expiresAt: Date;
  verified: boolean;
}

function normalizeEmail(
  email: string
): string {
  if (
    typeof email !== "string" ||
    !email.trim()
  ) {
    throw new Error(
      "Email is required."
    );
  }

  return email
    .trim()
    .toLowerCase();
}

function normalizePurpose(
  purpose: OTPPurpose
): OTPPurpose {
  if (
    !OTP_PURPOSES.includes(
      purpose
    )
  ) {
    throw new Error(
      "Invalid OTP purpose."
    );
  }

  return purpose;
}

export function generateOTP(
  length: number = OTP_LENGTH
): string {
  if (
    !Number.isInteger(length) ||
    length < 4 ||
    length > 10
  ) {
    throw new Error(
      "OTP length must be between 4 and 10."
    );
  }

  let otp = "";

  while (
    otp.length < length
  ) {
    otp += crypto
      .randomInt(0, 10)
      .toString();
  }

  return otp.slice(
    0,
    length
  );
}

export function hashOTP(
  otp: string
): string {
  if (
    typeof otp !== "string" ||
    !otp.trim()
  ) {
    throw new Error(
      "OTP is required."
    );
  }

  return crypto
    .createHash("sha256")
    .update(otp.trim())
    .digest("hex");
}

export async function saveOTP(
  email: string,
  purpose: OTPPurpose
): Promise<{
  otp: string;
  expiresAt: Date;
}> {
  const normalizedEmail =
    normalizeEmail(email);

  const normalizedPurpose =
    normalizePurpose(purpose);
  const modelPurpose =
    toModelPurpose(normalizedPurpose);

  await Otp.deleteMany(
    {
      email: normalizedEmail,
      purpose: modelPurpose,
    }
  );

  const otp =
    generateOTP();

  const hashedOTP =
    hashOTP(otp);

  const expiresAt =
    new Date(
      Date.now() +
        OTP_EXPIRE_MINUTES *
          60 *
          1000
    );

  const otpData: OTPDocumentData = {
    email: normalizedEmail,
    otp: hashedOTP,
    purpose: modelPurpose,
    expiresAt,
    verified: false,
  };

  await Otp.create(
    otpData
  );

  return {
    otp,
    expiresAt,
  };
}

export async function verifyOTP(
  email: string,
  otp: string,
  purpose: OTPPurpose
): Promise<boolean> {
  const normalizedEmail =
    normalizeEmail(email);

  const normalizedPurpose =
    normalizePurpose(purpose);
  const modelPurpose =
    toModelPurpose(normalizedPurpose);

  const normalizedOTP =
    typeof otp === "string"
      ? otp.trim()
      : "";

  if (
    !normalizedOTP ||
    normalizedOTP.length !== OTP_LENGTH ||
    !/^\d+$/.test(
      normalizedOTP
    )
  ) {
    return false;
  }

  const record =
    await Otp.findOne(
      {
        email: normalizedEmail,
        purpose: modelPurpose,
        verified: false,
      }
    ).sort({ _id: -1 }).select("+otp").exec();

  if (!record) {
    return false;
  }

  if (
    !record.expiresAt ||
    record.expiresAt.getTime() <=
      Date.now()
  ) {
    await record.deleteOne();

    return false;
  }

  const submittedHash =
    hashOTP(
      normalizedOTP
    );

  const storedHash =
    String(record.otp);

  if (
    !/^[a-f0-9]{64}$/.test(storedHash) ||
    storedHash.length !==
    submittedHash.length
  ) {
    return false;
  }

  const isMatch =
    crypto.timingSafeEqual(
      Buffer.from(
        storedHash,
        "utf8"
      ),
      Buffer.from(
        submittedHash,
        "utf8"
      )
    );

  if (!isMatch) {
    return false;
  }

  const consumed = await Otp.updateOne(
    {
      _id: record._id,
      email: normalizedEmail,
      purpose: modelPurpose,
      otp: storedHash,
      verified: false,
      expiresAt: { $gt: new Date() },
    },
    { $set: { verified: true } }
  ).exec();

  return consumed.modifiedCount === 1;
}

export async function hasValidOTP(
  email: string,
  purpose: OTPPurpose
): Promise<boolean> {
  const normalizedEmail =
    normalizeEmail(email);

  const normalizedPurpose =
    normalizePurpose(purpose);
  const modelPurpose =
    toModelPurpose(normalizedPurpose);

  const otp =
    await Otp.findOne(
      {
        email: normalizedEmail,
        purpose: modelPurpose,
        verified: false,
      }
    );

  if (!otp) {
    return false;
  }

  if (
    !otp.expiresAt ||
    otp.expiresAt.getTime() <=
      Date.now()
  ) {
    await otp.deleteOne();

    return false;
  }

  return true;
}

export async function deleteOTP(
  email: string,
  purpose: OTPPurpose
): Promise<void> {
  const normalizedEmail =
    normalizeEmail(email);

  const normalizedPurpose =
    normalizePurpose(purpose);
  const modelPurpose =
    toModelPurpose(normalizedPurpose);

  await Otp.deleteMany(
    {
      email: normalizedEmail,
      purpose: modelPurpose,
    }
  );
}

export async function getRemainingTime(
  email: string,
  purpose: OTPPurpose
): Promise<number> {
  const normalizedEmail =
    normalizeEmail(email);

  const normalizedPurpose =
    normalizePurpose(purpose);
  const modelPurpose =
    toModelPurpose(normalizedPurpose);

  const otp =
    await Otp.findOne(
      {
        email: normalizedEmail,
        purpose: modelPurpose,
        verified: false,
      }
    );

  if (!otp) {
    return 0;
  }

  if (!otp.expiresAt) {
    await otp.deleteOne();

    return 0;
  }

  const difference =
    otp.expiresAt.getTime() -
    Date.now();

  if (difference <= 0) {
    await otp.deleteOne();

    return 0;
  }

  return Math.ceil(
    difference / 1000
  );
}

export async function cleanupExpiredOTPs(): Promise<{
  deletedCount: number;
}> {
  const result =
    await Otp.deleteMany(
      {
        expiresAt: {
          $lt: new Date(),
        },
      }
    );

  return {
    deletedCount:
      result.deletedCount ?? 0,
  };
}

export function isValidOTPPurpose(
  value: unknown
): value is OTPPurpose {
  return (
    typeof value === "string" &&
    OTP_PURPOSES.includes(
      value as OTPPurpose
    )
  );
}

export function normalizeOTPPurpose(
  value: unknown
): OTPPurpose {
  if (
    typeof value !== "string"
  ) {
    return "registration";
  }

  if (
    OTP_PURPOSES.includes(
      value as OTPPurpose
    )
  ) {
    return value as OTPPurpose;
  }

  switch (value) {
    case "forgot-password":
    case "reset-password":
    case "password_reset":
    case "forgot_password":
      return "password-reset";

    case "email-verification":
    case "email_verify":
      return "verification";

    default:
      return "registration";
  }
}

export function getOTPConfiguration() {
  return {
    length: OTP_LENGTH,
    expireMinutes:
      OTP_EXPIRE_MINUTES,
    purposes: OTP_PURPOSES,
  };
}
