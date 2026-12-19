import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";

const POLICY_VERSION = 3;
const EVIDENCE_VERSION = 4;
const QUERY_TIMEOUT_MS = 120_000;

const CERTIFICATE_ID_PATTERN =
  /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/;

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

const PLANS = [
  {
    internshipPlanCode: "ONE_MONTH",
    internshipDurationDays: 30,
    internshipDurationMonths: 1,
  },
  {
    internshipPlanCode: "THREE_MONTHS",
    internshipDurationDays: 90,
    internshipDurationMonths: 3,
  },
  {
    internshipPlanCode: "SIX_MONTHS",
    internshipDurationDays: 180,
    internshipDurationMonths: 6,
  },
];

type MigrationMode = "dry-run" | "apply";

type MigrationOptions = {
  mode: MigrationMode;
  backupConfirmed: boolean;
};

function parseArguments(): MigrationOptions {
  const args = process.argv.slice(2);

  const allowed = new Set([
    "--apply",
    "--backup-confirmed",
    "--dry-run",
  ]);

  if (
    args.some((arg) => !allowed.has(arg)) ||
    new Set(args).size !== args.length
  ) {
    throw new Error("Invalid migration arguments.");
  }

  const apply = args.includes("--apply");
  const backupConfirmed = args.includes("--backup-confirmed");
  const dryRun = args.includes("--dry-run");

  if (
    (apply && dryRun) ||
    (apply && !backupConfirmed) ||
    (!apply && backupConfirmed)
  ) {
    throw new Error(
      "Apply requires --apply --backup-confirmed.",
    );
  }

  return {
    mode: apply ? "apply" : "dry-run",
    backupConfirmed,
  };
}

function print(value: Record<string, unknown>): void {
  console.log(JSON.stringify(value, null, 2));
}

async function main(): Promise<void> {
  const options = parseArguments();
  const startedAt = Date.now();

  loadEnvConfig(process.cwd(), false);

  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);

  const { connectStudentDB, disconnectDB } =
    await import("../src/lib/db");

  try {
    const connection = await connectStudentDB();
    const db = connection.db;

    if (!db || connection.readyState !== 1) {
      throw new Error("Student database unavailable.");
    }

    const certificates = db.collection("certificates");
    const emailJobs = db.collection("certificate_email_jobs");
    const privatePdfs = db.collection("certificate_private_pdfs");

    const now = new Date();

    const [
      total,
      legacy,
      invalidPlans,
      missingEvidence,
      invalidIdentity,
      invalidApproval,
      invalidForm,
      invalidPdf,
      invalidIssueDate,
      invalidRevocation,
      invalidEnrollmentDates,
      totalEmailJobs,
      totalStoredPdfs,
      invalidEmailJobs,
      expiredEmailLeases,
      uncertainEmailJobs,
      invalidStoredPdfs,
    ] = await Promise.all([
      certificates.countDocuments(
        {},
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          eligibilityPolicyVersion: {
            $ne: POLICY_VERSION,
          },
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        { $nor: PLANS },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          status: "issued",
          $or: [
            {
              "eligibilityEvidence.evidenceVersion": {
                $ne: EVIDENCE_VERSION,
              },
            },
            { overallProgressPercentage: { $ne: 100 } },
            {
              "eligibilityEvidence.weeklyAssessmentCompletionPercentage":
                { $ne: 100 },
            },
            {
              "eligibilityEvidence.totalRequiredWeeklyAssessments": {
                $not: { $type: "number" },
              },
            },
            {
              "eligibilityEvidence.totalCompletedWeeklyAssessments": {
                $not: { $type: "number" },
              },
            },
            {
              $expr: {
                $ne: [
                  "$eligibilityEvidence.totalRequiredWeeklyAssessments",
                  "$eligibilityEvidence.totalCompletedWeeklyAssessments",
                ],
              },
            },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          $or: [
            {
              certificateId: {
                $not: CERTIFICATE_ID_PATTERN,
              },
            },
            {
              certificateId: {
                $not: { $type: "string" },
              },
            },
            {
              mainStudentId: {
                $not: OBJECT_ID_PATTERN,
              },
            },
            {
              mainStudentId: {
                $not: { $type: "string" },
              },
            },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          $or: [
            { status: "issued" },
            { dashboardCertificateUnlocked: true },
          ],
          $and: [
            {
              $or: [
                {
                  eligibilityApprovalStatus: {
                    $ne: "approved",
                  },
                },
                {
                  eligibilityApprovedBy: {
                    $not: OBJECT_ID_PATTERN,
                  },
                },
                {
                  eligibilityApprovedByRole: {
                    $nin: ["Main Admin", "Super Admin"],
                  },
                },
                {
                  eligibilityApprovedAt: {
                    $not: { $type: "date" },
                  },
                },
                {
                  eligibilityApprovedAt: { $gt: now },
                },
              ],
            },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          status: "issued",
          $or: [
            { formStatus: { $ne: "verified" } },
            {
              formRevision: {
                $not: { $type: "number" },
              },
            },
            { formRevision: { $lt: 1 } },
            {
              "studentForm.declarationAccepted": {
                $ne: true,
              },
            },
            {
              "studentForm.certificateName": {
                $not: /\S/,
              },
            },
            {
              formVerifiedAt: {
                $not: { $type: "date" },
              },
            },
            {
              formVerifiedBy: {
                $not: OBJECT_ID_PATTERN,
              },
            },
            {
              $expr: {
                $ne: [
                  "$formRevision",
                  "$studentForm.revision",
                ],
              },
            },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          status: "issued",
          $or: [
            { workflowStatus: { $ne: "issued" } },
            { pdfStatus: { $ne: "verified" } },
            { pdfMalwareScanStatus: { $ne: "clean" } },
            { pdfSha256: { $not: SHA256_PATTERN } },
            {
              pdfGenerationKey: {
                $not: SHA256_PATTERN,
              },
            },
            {
              pdfStorageKey: {
                $not: /^certificates\/[a-f0-9]{64}\.pdf$/,
              },
            },
            {
              pdfVersion: {
                $not: { $type: "number" },
              },
            },
            { pdfVersion: { $lt: 1 } },
            {
              pdfTemplateVersion: {
                $not: { $type: "number" },
              },
            },
            { pdfTemplateVersion: { $lt: 1 } },
            {
              pdfFileSize: {
                $not: { $type: "number" },
              },
            },
            { pdfFileSize: { $lte: 0 } },
            {
              pdfFileSize: {
                $gt: 8 * 1024 * 1024,
              },
            },
            {
              pdfContentType: {
                $ne: "application/pdf",
              },
            },
            {
              $expr: {
                $ne: [
                  "$pdfFormRevision",
                  "$formRevision",
                ],
              },
            },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          status: "issued",
          $or: [
            { issueDate: { $not: { $type: "date" } } },
            { issueDate: { $gt: now } },
            { issuedById: { $not: OBJECT_ID_PATTERN } },
            { issuedByRole: { $ne: "Super Admin" } },
            {
              $expr: {
                $lt: ["$issueDate", "$internshipEndsAt"],
              },
            },
            {
              $expr: {
                $lt: ["$issueDate", "$formVerifiedAt"],
              },
            },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          status: "revoked",
          $or: [
            { revokedAt: { $not: { $type: "date" } } },
            { revokedAt: { $gt: now } },
            { revokedById: { $not: OBJECT_ID_PATTERN } },
            { revocationReason: { $not: /\S/ } },
            { studentDownloadEnabled: true },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      certificates.countDocuments(
        {
          status: "issued",
          $expr: {
            $cond: [
              {
                $and: [
                  {
                    $eq: [
                      { $type: "$internshipStartedAt" },
                      "date",
                    ],
                  },
                  {
                    $eq: [
                      { $type: "$internshipEndsAt" },
                      "date",
                    ],
                  },
                  {
                    $eq: [
                      { $type: "$internshipCompletedAt" },
                      "date",
                    ],
                  },
                  {
                    $isNumber: "$internshipDurationDays",
                  },
                ],
              },
              {
                $or: [
                  {
                    $ne: [
                      {
                        $subtract: [
                          "$internshipEndsAt",
                          "$internshipStartedAt",
                        ],
                      },
                      {
                        $multiply: [
                          "$internshipDurationDays",
                          86_400_000,
                        ],
                      },
                    ],
                  },
                  {
                    $lt: [
                      "$internshipCompletedAt",
                      "$internshipEndsAt",
                    ],
                  },
                  {
                    $gt: ["$internshipCompletedAt", now],
                  },
                ],
              },
              true,
            ],
          },
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      emailJobs.countDocuments(
        {},
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      privatePdfs.countDocuments(
        {},
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      emailJobs.countDocuments(
        {
          $or: [
            {
              certificateId: {
                $not: CERTIFICATE_ID_PATTERN,
              },
            },
            {
              mainStudentId: {
                $not: OBJECT_ID_PATTERN,
              },
            },
            { pdfSha256: { $not: SHA256_PATTERN } },
            {
              pdfVersion: {
                $not: { $type: "number" },
              },
            },
            { pdfVersion: { $lt: 1 } },
            { approvedBy: { $not: OBJECT_ID_PATTERN } },
            {
              approvedAt: {
                $not: { $type: "date" },
              },
            },
            { approvedAt: { $gt: now } },
            {
              recipient: {
                $not: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
              },
            },
            {
              status: {
                $nin: [
                  "queued",
                  "sending",
                  "sent",
                  "failed",
                  "cancelled",
                  "uncertain",
                ],
              },
            },
            {
              attempts: {
                $not: { $type: "number" },
              },
            },
            { attempts: { $lt: 0 } },
            {
              status: "sent",
              $or: [
                {
                  sentAt: {
                    $not: { $type: "date" },
                  },
                },
                { providerMessageId: { $not: /\S/ } },
              ],
            },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      emailJobs.countDocuments(
        {
          status: "sending",
          $or: [
            { leaseId: { $not: /\S/ } },
            {
              leaseExpiresAt: {
                $not: { $type: "date" },
              },
            },
            { leaseExpiresAt: { $lte: now } },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      emailJobs.countDocuments(
        { status: "uncertain" },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),

      privatePdfs.countDocuments(
        {
          $or: [
            { _id: { $not: SHA256_PATTERN } },
            {
              certificateId: {
                $not: CERTIFICATE_ID_PATTERN,
              },
            },
            {
              mainStudentId: {
                $not: OBJECT_ID_PATTERN,
              },
            },
            { pdfSha256: { $not: SHA256_PATTERN } },
            {
              pdfGenerationKey: {
                $not: SHA256_PATTERN,
              },
            },
            {
              pdfFileSize: {
                $not: { $type: "number" },
              },
            },
            { pdfFileSize: { $lte: 0 } },
            {
              pdfContentType: {
                $ne: "application/pdf",
              },
            },
            {
              bytes: {
                $not: { $type: "binData" },
              },
            },
            {
              issueDate: {
                $not: { $type: "date" },
              },
            },
            {
              createdAt: {
                $not: { $type: "date" },
              },
            },
            {
              $expr: {
                $gt: ["$issueDate", "$createdAt"],
              },
            },
          ],
        },
        { maxTimeMS: QUERY_TIMEOUT_MS },
      ),
    ]);

    const duplicates: Record<string, number> = {};

    for (const field of [
      "certificateId",
      "mainStudentId",
      "verificationToken",
    ]) {
      const match =
        field === "verificationToken"
          ? {
              [field]: {
                $type: "string",
                $gt: "",
              },
            }
          : {};

      const rows = await certificates
        .aggregate<{ count: number }>(
          [
            { $match: match },
            {
              $group: {
                _id: `$${field}`,
                count: { $sum: 1 },
              },
            },
            { $match: { count: { $gt: 1 } } },
            { $count: "count" },
          ],
          {
            allowDiskUse: true,
            maxTimeMS: QUERY_TIMEOUT_MS,
          },
        )
        .toArray();

      duplicates[field] = rows[0]?.count ?? 0;
    }

    const missingPdfRows = await certificates
      .aggregate<{ count: number }>(
        [
          { $match: { status: "issued" } },
          {
            $project: {
              certificateId: 1,
              mainStudentId: 1,
              pdfStorageKey: 1,
              pdfSha256: 1,
              pdfGenerationKey: 1,
              pdfFormRevision: 1,
              pdfTemplateVersion: 1,
              pdfFileSize: 1,
            },
          },
          {
            $lookup: {
              from: "certificate_private_pdfs",
              let: {
                storageKey: "$pdfStorageKey",
                certificateId: "$certificateId",
                studentId: "$mainStudentId",
                sha256: "$pdfSha256",
                generationKey: "$pdfGenerationKey",
                formRevision: "$pdfFormRevision",
                templateVersion: "$pdfTemplateVersion",
                fileSize: "$pdfFileSize",
              },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $and: [
                        {
                          $eq: [
                            {
                              $concat: [
                                "certificates/",
                                "$_id",
                                ".pdf",
                              ],
                            },
                            "$$storageKey",
                          ],
                        },
                        {
                          $eq: [
                            "$certificateId",
                            "$$certificateId",
                          ],
                        },
                        {
                          $eq: [
                            "$mainStudentId",
                            "$$studentId",
                          ],
                        },
                        {
                          $eq: [
                            "$pdfSha256",
                            "$$sha256",
                          ],
                        },
                        {
                          $eq: [
                            "$pdfGenerationKey",
                            "$$generationKey",
                          ],
                        },
                        {
                          $eq: [
                            "$pdfFormRevision",
                            "$$formRevision",
                          ],
                        },
                        {
                          $eq: [
                            "$pdfTemplateVersion",
                            "$$templateVersion",
                          ],
                        },
                        {
                          $eq: [
                            "$pdfFileSize",
                            "$$fileSize",
                          ],
                        },
                      ],
                    },
                  },
                },
                { $project: { _id: 1 } },
                { $limit: 1 },
              ],
              as: "storedPdf",
            },
          },
          {
            $match: {
              "storedPdf.0": { $exists: false },
            },
          },
          { $count: "count" },
        ],
        {
          allowDiskUse: true,
          maxTimeMS: QUERY_TIMEOUT_MS,
        },
      )
      .toArray();

    const missingStoredPdfs = missingPdfRows[0]?.count ?? 0;

    const planDistribution = await certificates
      .aggregate<{
        _id: string | null;
        total: number;
        issued: number;
        pending: number;
        revoked: number;
      }>(
        [
          {
            $group: {
              _id: "$internshipPlanCode",
              total: { $sum: 1 },
              issued: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "issued"] },
                    1,
                    0,
                  ],
                },
              },
              pending: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "pending"] },
                    1,
                    0,
                  ],
                },
              },
              revoked: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "revoked"] },
                    1,
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { _id: 1 } },
        ],
        { maxTimeMS: QUERY_TIMEOUT_MS },
      )
      .toArray();

    const duplicateConflicts = Object.values(duplicates).some(
      (value) => value > 0,
    );

    const identityConflicts =
      invalidIdentity > 0 || duplicateConflicts;

    const manualReviewRequired =
      identityConflicts ||
      [
        legacy,
        invalidPlans,
        missingEvidence,
        invalidApproval,
        invalidForm,
        invalidPdf,
        invalidIssueDate,
        invalidRevocation,
        invalidEnrollmentDates,
        invalidEmailJobs,
        expiredEmailLeases,
        uncertainEmailJobs,
        invalidStoredPdfs,
        missingStoredPdfs,
      ].some((value) => value > 0);

    print({
      migration: "certificate-workflow",
      mode: options.mode,
      auditedAt: now.toISOString(),
      total,
      legacy,
      invalidPlans,
      missingEvidence,
      invalidIdentity,
      duplicates,
      invalidApproval,
      invalidForm,
      invalidPdf,
      invalidIssueDate,
      invalidRevocation,
      invalidEnrollmentDates,
      planDistribution,
      storage: {
        totalStoredPdfs,
        invalidStoredPdfs,
        missingStoredPdfs,
        binaryIntegrityVerified: false,
      },
      email: {
        totalEmailJobs,
        invalidEmailJobs,
        expiredEmailLeases,
        uncertainEmailJobs,
      },
      policy: {
        eligibilityPolicyVersion: POLICY_VERSION,
        evidenceVersion: EVIDENCE_VERSION,
        supportedPlans: PLANS,
        requiredProgressPercentage: 100,
        weeklyAssessmentPassingRequired: false,
        weeklyAssessmentResultMode: "score-only",
        mainAdminApprovalRequired: true,
        automaticEligibilityApproval: false,
        automaticCertificateIssuance: false,
        automaticEmailDelivery: false,
        automaticUncertainDeliveryRetry: false,
      },
      identityConflicts,
      manualReviewRequired,
      certificateRecordsModified: 0,
      emailJobsModified: 0,
      storedPdfsModified: 0,
    });

    if (options.mode === "dry-run") {
      print({
        success: true,
        mode: "dry-run",
        auditPassed: !manualReviewRequired,
        indexesCreatedOrConfirmed: false,
        manualReviewRequired,
        databaseRecordsModified: 0,
        processingTimeMs: Date.now() - startedAt,
      });

      if (manualReviewRequired) {
        process.exitCode = 2;
      }

      return;
    }

    if (!options.backupConfirmed) {
      throw new Error("Database backup confirmation required.");
    }

    if (manualReviewRequired) {
      throw new Error(
        "Manual review required before migration can proceed.",
      );
    }

    const { getCertificateModel } =
      await import("../src/models/Certificate");

    const { getCertificateEmailJobModel } =
      await import("../src/models/CertificateEmailJob");

    const certificateModel = await getCertificateModel();
    const emailModel = await getCertificateEmailJobModel();

    if (
      certificateModel.db.name !== connection.name ||
      emailModel.db.name !== connection.name ||
      certificateModel.collection.name !== "certificates" ||
      emailModel.collection.name !== "certificate_email_jobs"
    ) {
      throw new Error("Migration database identity mismatch.");
    }

    await certificateModel.createIndexes();
    await emailModel.createIndexes();

    const certificateIndexes =
      await certificateModel.collection.indexes();

    const emailIndexes =
      await emailModel.collection.indexes();

    const requiredCertificateIndexes = [
      "certificateId",
      "mainStudentId",
    ];

    for (const field of requiredCertificateIndexes) {
      const exists = certificateIndexes.some(
        (index) =>
          index.unique === true &&
          Object.keys(index.key).length === 1 &&
          index.key[field] === 1 &&
          !index.sparse &&
          !index.partialFilterExpression,
      );

      if (!exists) {
        throw new Error(
          "Required certificate identity index unavailable.",
        );
      }
    }

    const emailIdentityIndex = emailIndexes.some(
      (index) => index.name === "_id_" && index.key._id === 1,
    );

    if (!emailIdentityIndex) {
      throw new Error("Email delivery identity index unavailable.");
    }

    print({
      success: true,
      mode: "apply",
      migrationCompleted: true,
      indexesCreatedOrConfirmed: true,
      certificateIndexes: certificateIndexes.length,
      emailJobIndexes: emailIndexes.length,
      certificateRecordsModified: 0,
      emailJobsModified: 0,
      storedPdfsModified: 0,
      manualReviewRequired: false,
      completedAt: new Date().toISOString(),
      processingTimeMs: Date.now() - startedAt,
    });
  } finally {
    await disconnectDB();
  }
}

void main().catch((error: unknown) => {
  console.error(
    "Certificate migration stopped. Review the audit output and database configuration.",
    error instanceof Error
      ? error.name
      : "UnknownError",
  );

  process.exitCode = 1;
});