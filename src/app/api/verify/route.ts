import "server-only";

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  getCertificateModel,
  getCertificatePlan,
  evaluateCertificateEligibility,
  serializePublicCertificate,
} from "@/models/Certificate";
import { consumePublicVerificationRequest } from "@/lib/public-verification-rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const ALLOWED_ADMIN_ROLES = new Set([
  "Main Admin",
  "Super Admin",
]);

function hasAllowedAdminRole(value: unknown): value is string {
  return (
    typeof value === "string" &&
    ALLOWED_ADMIN_ROLES.has(value)
  );
}

const RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
};

const PUBLIC_FIELDS = [
  "certificateId",
  "studentName",
  "internship",
  "course",
  "internshipPlan",
  "internshipPlanCode",
  "internshipDurationDays",
  "internshipStartedAt",
  "internshipEndsAt",
  "status",
  "workflowStatus",
  "eligibilityPolicyVersion",
  "eligibilityApprovalStatus",
  "eligibilityApprovedBy",
  "eligibilityApprovedByRole",
  "eligibilityApprovedAt",
  "overallProgressPercentage",
  "formStatus",
  "formVerifiedAt",
  "pdfStatus",
  "pdfVerifiedAt",
  "issuedById",
  "issuedByRole",
  "issueDate",
  "expiryDate",
  "revokedAt",
  "+eligibilityEvidence",
  "+pdfSha256",
].join(" ");

function respond(
  body: Record<string, unknown>,
  status: number,
  requestId: string,
  extraHeaders: Record<string, string> = {},
) {
  return NextResponse.json(
    {
      ...body,
      requestId,
      timestamp: new Date().toISOString(),
    },
    {
      status,
      headers: {
        ...RESPONSE_HEADERS,
        ...extraHeaders,
        "X-Request-ID": requestId,
      },
    },
  );
}

function validDate(value: unknown): value is Date {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

function validPastDate(
  value: unknown,
  now: Date,
): value is Date {
  return (
    validDate(value) &&
    value.getTime() <= now.getTime()
  );
}

function nonEmpty(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0
  );
}

function unavailable(requestId: string) {
  return respond(
    {
      success: false,
      verified: false,
      valid: false,
      code: "CERTIFICATE_NOT_VERIFIED",
      message:
        "No valid issued certificate could be verified using this reference.",
      data: null,
    },
    404,
    requestId,
  );
}

function invalidReference(requestId: string) {
  return respond(
    {
      success: false,
      verified: false,
      valid: false,
      code: "INVALID_CERTIFICATE_REFERENCE",
      message:
        "Enter a valid certificate verification reference.",
      data: null,
    },
    400,
    requestId,
  );
}

export async function GET(request: NextRequest) {
  const requestId = randomUUID();

  try {
    const params = request.nextUrl.searchParams;

    const allowedParameters = new Set([
      "id",
      "token",
      "certificateId",
    ]);

    for (const key of params.keys()) {
      if (!allowedParameters.has(key)) {
        return invalidReference(requestId);
      }
    }

    const references = [
      ...params.getAll("id"),
      ...params.getAll("token"),
      ...params.getAll("certificateId"),
    ];

    if (references.length !== 1) {
      return invalidReference(requestId);
    }

    const reference = references[0].trim();

    if (
      reference.length < 32 ||
      reference.length > 128 ||
      !/^[A-Za-z0-9_-]+$/.test(reference)
    ) {
      return invalidReference(requestId);
    }

    const rateLimit = await consumePublicVerificationRequest(request);
    if (!rateLimit.allowed) {
      return respond(
        { success: false, verified: false, valid: false, code: "RATE_LIMITED", message: "Too many verification requests. Please retry shortly.", data: null },
        429,
        requestId,
        { "Retry-After": String(rateLimit.retryAfterSeconds) },
      );
    }

    const Certificate = await getCertificateModel();

    const records = await Certificate.find({
      verificationToken: reference,
    })
      .select(PUBLIC_FIELDS)
      .limit(2)
      .maxTimeMS(5000)
      .lean()
      .exec();

    if (records.length !== 1) {
      return unavailable(requestId);
    }

    const certificate = records[0];
    const now = new Date();

    if (
      certificate.status !== "issued" ||
      certificate.workflowStatus !== "issued" ||
      certificate.eligibilityPolicyVersion !== 3 ||
      certificate.revokedAt != null ||
      certificate.eligibilityApprovalStatus !== "approved" ||
      certificate.overallProgressPercentage !== 100 ||
      certificate.formStatus !== "verified" ||
      certificate.pdfStatus !== "verified"
    ) {
      return unavailable(requestId);
    }

    if (
      !nonEmpty(certificate.certificateId) ||
      !nonEmpty(certificate.studentName) ||
      !nonEmpty(certificate.internship) ||
      !nonEmpty(certificate.eligibilityApprovedBy) ||
      !nonEmpty(certificate.issuedById) ||
      !hasAllowedAdminRole(
        certificate.eligibilityApprovedByRole,
      ) ||
      !hasAllowedAdminRole(
        certificate.issuedByRole,
      )
    ) {
      return unavailable(requestId);
    }

    if (
      !validPastDate(certificate.issueDate, now) ||
      !validPastDate(certificate.eligibilityApprovedAt, now) ||
      !validPastDate(certificate.formVerifiedAt, now) ||
      !validPastDate(certificate.pdfVerifiedAt, now)
    ) {
      return unavailable(requestId);
    }

    const issuedAt = certificate.issueDate.getTime();

    if (
      certificate.eligibilityApprovedAt.getTime() >
        certificate.formVerifiedAt.getTime() ||
      certificate.formVerifiedAt.getTime() >
        certificate.pdfVerifiedAt.getTime() ||
      certificate.pdfVerifiedAt.getTime() > issuedAt
    ) {
      return unavailable(requestId);
    }

    if (
      certificate.expiryDate != null &&
      (
        !validDate(certificate.expiryDate) ||
        certificate.expiryDate.getTime() <= now.getTime() ||
        certificate.expiryDate.getTime() <= issuedAt
      )
    ) {
      return unavailable(requestId);
    }

    const plan = getCertificatePlan(
      certificate.internshipPlanCode,
    );

    if (
      !plan ||
      certificate.internshipDurationDays !== plan.durationDays ||
      !validPastDate(certificate.internshipStartedAt, now) ||
      !validPastDate(certificate.internshipEndsAt, now)
    ) {
      return unavailable(requestId);
    }

    const startedAt =
      certificate.internshipStartedAt.getTime();

    const endedAt =
      certificate.internshipEndsAt.getTime();

    const expectedDuration =
      plan.durationDays * 24 * 60 * 60 * 1000;

    if (
      endedAt - startedAt !== expectedDuration ||
      endedAt > issuedAt ||
      endedAt > certificate.eligibilityApprovedAt.getTime()
    ) {
      return unavailable(requestId);
    }

    const evidence = certificate.eligibilityEvidence as {
      overallProgressPercentage?: number;
      internshipCompletedAt?: unknown;
      eligibilityVerifiedAt?: unknown;
    } | null;

    if (
      !evidence ||
      !evaluateCertificateEligibility(
        evidence as Parameters<typeof evaluateCertificateEligibility>[0],
        now,
      ).eligible ||
      evidence.overallProgressPercentage !== 100 ||
      !validPastDate(evidence.internshipCompletedAt, now) ||
      !validPastDate(evidence.eligibilityVerifiedAt, now)
    ) {
      return unavailable(requestId);
    }

    if (
      evidence.internshipCompletedAt.getTime() < endedAt ||
      evidence.internshipCompletedAt.getTime() >
        evidence.eligibilityVerifiedAt.getTime() ||
      evidence.eligibilityVerifiedAt.getTime() > issuedAt
    ) {
      return unavailable(requestId);
    }

    if (
      typeof certificate.pdfSha256 !== "string" ||
      !/^[a-fA-F0-9]{64}$/.test(certificate.pdfSha256)
    ) {
      return unavailable(requestId);
    }

    const publicCertificate = serializePublicCertificate(
      certificate as Parameters<typeof serializePublicCertificate>[0],
      now,
    );

    if (
      publicCertificate.valid !== true ||
      publicCertificate.status !== "issued"
    ) {
      return unavailable(requestId);
    }

    return respond(
      {
        success: true,
        verified: true,
        valid: true,
        code: "CERTIFICATE_VERIFIED",
        message:
          "This certificate is verified against the official CyberNet Technology certificate registry.",
        data: {
          certificateId: publicCertificate.certificateId,
          studentName: publicCertificate.studentName,
          internship: publicCertificate.internship,
          course: publicCertificate.course,
          internshipPlan: publicCertificate.internshipPlan,
          internshipPlanCode:
            publicCertificate.internshipPlanCode,
          internshipDurationDays: plan.durationDays,
          internshipStartedAt:
            certificate.internshipStartedAt.toISOString(),
          internshipEndsAt:
            certificate.internshipEndsAt.toISOString(),
          issueDate: publicCertificate.issueDate,
          expiryDate: publicCertificate.expiryDate,
          status: "issued",
          valid: true,
          issuer: "CyberNet Technology",
          completionPercentage: 100,
          mainAdminApproved: true,
          verifiedAt: now.toISOString(),
        },
      },
      200,
      requestId,
    );
  } catch {
    console.error(
      "[CertificateVerification] Verification unavailable",
      { requestId },
    );

    return respond(
      {
        success: false,
        verified: false,
        valid: false,
        code: "VERIFICATION_UNAVAILABLE",
        message:
          "The certificate verification service is temporarily unavailable. Please try again later.",
        data: null,
      },
      503,
      requestId,
      {
        "Retry-After": "30",
      },
    );
  }
}

function methodNotAllowed() {
  return respond(
    {
      success: false,
      verified: false,
      valid: false,
      code: "METHOD_NOT_ALLOWED",
      message:
        "This certificate verification endpoint is read-only.",
      data: null,
    },
    405,
    randomUUID(),
    {
      Allow: "GET, HEAD, OPTIONS",
    },
  );
}

export async function POST() {
  return methodNotAllowed();
}

export async function PUT() {
  return methodNotAllowed();
}

export async function PATCH() {
  return methodNotAllowed();
}

export async function DELETE() {
  return methodNotAllowed();
}

export async function HEAD(request: NextRequest) {
  const response = await GET(request);

  return new NextResponse(null, {
    status: response.status,
    headers: response.headers,
  });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...RESPONSE_HEADERS,
      Allow: "GET, HEAD, OPTIONS",
    },
  });
}
