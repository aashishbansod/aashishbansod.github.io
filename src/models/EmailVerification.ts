import mongoose, {
  Document,
  Model,
  Schema,
} from "mongoose";

export const INTERNSHIP_PLAN_CODES = [
  "ONE_MONTH",
  "THREE_MONTHS",
  "SIX_MONTHS",
] as const;

export type InternshipPlanCode =
  (typeof INTERNSHIP_PLAN_CODES)[number];

export const INTERNSHIP_PLAN_PRICES: Record<
  InternshipPlanCode,
  number
> = {
  ONE_MONTH: 499,
  THREE_MONTHS: 999,
  SIX_MONTHS: 1699,
};

export const INTERNSHIP_PLAN_DURATION_MONTHS: Record<
  InternshipPlanCode,
  1 | 3 | 6
> = {
  ONE_MONTH: 1,
  THREE_MONTHS: 3,
  SIX_MONTHS: 6,
};

export function getInternshipPlanPrice(
  planCode: InternshipPlanCode,
): number {
  return INTERNSHIP_PLAN_PRICES[planCode];
}

export function getInternshipPlanDurationMonths(
  planCode: InternshipPlanCode,
): 1 | 3 | 6 {
  return INTERNSHIP_PLAN_DURATION_MONTHS[
    planCode
  ];
}

export function getInternshipPlanDuration(
  planCode: InternshipPlanCode,
): string {
  const months =
    getInternshipPlanDurationMonths(
      planCode,
    );

  return `${months} ${
    months === 1 ? "Month" : "Months"
  }`;
}

export function getInternshipPlanPriceInPaise(
  planCode: InternshipPlanCode,
): number {
  return (
    getInternshipPlanPrice(planCode) * 100
  );
}

export type PendingApplication = {

  fullName: string;
  email: string;
  phone: string;

  collegeUniversity: string;
  course: string;
  branchStream: string;
  graduationYear: string;

  internshipTrack: string;
  skills: string[];

  internshipId?: mongoose.Types.ObjectId;

  planCode?: InternshipPlanCode;

  duration?: string;

  durationMonths?: 1 | 3 | 6;

  price?: number;

  priceInPaise?: number;

  consentTerms: boolean;
  consentPrivacy: boolean;
  consentDeclaration: boolean;
};

export interface IEmailVerification
  extends Document {

  email: string;

  otpHash: string;

  attempts: number;

  maxAttempts: number;

  expiresAt: Date;

  lastSentAt: Date;

  resendCount: number;

  pendingApplication: PendingApplication;

  verifiedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

const pendingApplicationSchema =
  new Schema<PendingApplication>(
    {

      fullName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120,
      },

      email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        maxlength: 254,
        match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      },

      phone: {
        type: String,
        required: true,
        trim: true,
        maxlength: 16,
        match: /^\+[1-9]\d{6,14}$/,
      },

      collegeUniversity: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200,
      },

      course: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120,
      },

      branchStream: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120,
      },

      graduationYear: {
        type: String,
        required: true,
        trim: true,

        validate: {
          validator(value: string): boolean {
            const year = Number(value);

            return (
              Number.isInteger(year) &&
              year >= 2020 &&
              year <= 2050
            );
          },

          message:
            "Graduation year must be between 2020 and 2050.",
        },
      },

      internshipTrack: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120,
      },

      skills: {
        type: [String],
        required: true,
        default: [],

        validate: {
          validator(value: string[]): boolean {
            if (!Array.isArray(value)) {
              return false;
            }

            if (
              value.length < 1 ||
              value.length > 20
            ) {
              return false;
            }

            return value.every(
              (skill) =>
                typeof skill === "string" &&
                skill.trim().length >= 1 &&
                skill.trim().length <= 50,
            );
          },

          message:
            "Select at least one skill and maximum 20 skills are allowed.",
        },
      },

      internshipId: {
        type: Schema.Types.ObjectId,
        validate: { validator: (value: unknown) => value == null, message: "Plan selection is not permitted during registration." },
      },

      planCode: {
        type: String,
        validate: { validator: (value: unknown) => value == null, message: "Plan selection is not permitted during registration." },
      },

      duration: {
        type: String,
        validate: { validator: (value: unknown) => value == null, message: "Plan selection is not permitted during registration." },
      },

      durationMonths: {
        type: Number,
        validate: { validator: (value: unknown) => value == null, message: "Plan selection is not permitted during registration." },
      },

      price: {
        type: Number,
        validate: { validator: (value: unknown) => value == null, message: "Plan selection is not permitted during registration." },
      },

      priceInPaise: {
        type: Number,
        validate: { validator: (value: unknown) => value == null, message: "Plan selection is not permitted during registration." },
      },

      consentTerms: {
        type: Boolean,
        required: true,

        validate: {
          validator(value: boolean): boolean {
            return value === true;
          },

          message:
            "Terms & Conditions consent is required.",
        },
      },

      consentPrivacy: {
        type: Boolean,
        required: true,

        validate: {
          validator(value: boolean): boolean {
            return value === true;
          },

          message:
            "Privacy Policy consent is required.",
        },
      },

      consentDeclaration: {
        type: Boolean,
        required: true,

        validate: {
          validator(value: boolean): boolean {
            return value === true;
          },

          message:
            "Declaration consent is required.",
        },
      },
    },

    {

      _id: false,

      strict: "throw",
    },
  );

pendingApplicationSchema.pre("validate", function () {
  const application = this as PendingApplication;
  if ([application.internshipId, application.planCode, application.duration,
    application.durationMonths, application.price, application.priceInPaise]
    .some(value => value !== undefined && value !== null)) {
    throw new Error("Internship plan selection is not permitted during registration.");
  }
});

const emailVerificationSchema =
  new Schema<IEmailVerification>(
    {

      email: {
        type: String,

        required: true,

        unique: true,

        trim: true,

        lowercase: true,

        maxlength: 254,
        match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      },

      otpHash: {
        type: String,

        required: true,

        select: false,
        match: /^[a-f0-9]{64}$/,
      },

      attempts: {
        type: Number,

        required: true,

        default: 0,

        min: 0,

        max: 5,
        validate: Number.isInteger,
      },

      maxAttempts: {
        type: Number,

        required: true,

        default: 5,

        min: 1,

        max: 5,
        validate: Number.isInteger,
      },

      expiresAt: {
        type: Date,

        required: true,


      },

      lastSentAt: {
        type: Date,

        required: true,
      },

      resendCount: {
        type: Number,

        required: true,

        default: 0,

        min: 0,

        max: 5,
        validate: Number.isInteger,
      },

      pendingApplication: {
        type: pendingApplicationSchema,

        required: true,
      },

      verifiedAt: {
        type: Date,

        required: false,
      },
    },

    {
      timestamps: true,
      toJSON: { transform: (_doc, ret) => { Reflect.deleteProperty(ret, "otpHash"); return ret; } },
      toObject: { transform: (_doc, ret) => { Reflect.deleteProperty(ret, "otpHash"); return ret; } },

      strict: "throw",
    },
  );

emailVerificationSchema.pre("validate", function () {
  if (this.pendingApplication?.email !== this.email) {
    this.invalidate("pendingApplication.email", "Email identity mismatch.");
  }
  if (this.attempts > this.maxAttempts) {
    this.invalidate("attempts", "Attempt limit exceeded.");
  }
  const sent = this.lastSentAt?.getTime();
  const expiry = this.expiresAt?.getTime();
  if (!Number.isFinite(sent) || !Number.isFinite(expiry) || expiry <= sent || expiry - sent > 3600000) {
    this.invalidate("expiresAt", "Invalid OTP expiry interval.");
  }
});

emailVerificationSchema.index(
  {
    expiresAt: 1,
  },
  {
    expireAfterSeconds: 0,

    name:
      "email_verification_expiry_ttl",
  },
);

emailVerificationSchema.index(
  {
    email: 1,
    expiresAt: 1,
  },
  {
    name:
      "email_verification_email_expiry",
  },
);

emailVerificationSchema.index(
  {
    "pendingApplication.internshipId": 1,
    createdAt: -1,
  },
  {
    sparse: true,

    name:
      "pending_application_internship_created",
  },
);

const EmailVerification: Model<IEmailVerification> =
  mongoose.models.EmailVerification ||
  mongoose.model<IEmailVerification>(
    "EmailVerification",
    emailVerificationSchema,
  );

export default EmailVerification;
