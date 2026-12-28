import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CERTIFICATE_LIMITS,
  getCertificatePlans,
  getCertificatePlan,
  getCertificateExpectedWeeklyAssessments,
  normalizeCertificatePlanCode,
  evaluateCertificateEligibility,
  canTransitionCertificateWorkflow,
  getEffectiveCertificateStatus,
  isCertificateValid,
  canAccessCertificateDashboard,
  canSubmitCertificateForm,
  canDownloadCertificate,
  canSendCertificateEmail,
  getCertificateEmailDeliveryKey,
  getCertificateEmailRetryDate,
  serializePublicCertificate,
  type CertificateDashboardAccessRecord,
} from "../src/models/Certificate";

const DAY_MS = 86_400_000;

const NOW = new Date("2026-12-14T00:00:00.000Z");

const CERTIFICATE_ID =
  "CN-CERT-12345678-1234-4234-8234-123456789ABC";

const SECOND_CERTIFICATE_ID =
  "CN-CERT-87654321-4321-4321-8321-ABCDEF123456";

const OWNER_ID = "507f1f77bcf86cd799439011";
const OTHER_STUDENT_ID = "507f1f77bcf86cd799439012";
const ADMIN_ID = "507f1f77bcf86cd799439013";

const PLANS = [
  {
    code: "ONE_MONTH",
    durationDays: 30,
    durationMonths: 1,
    maximumWeekNumber: 5,
    amountInPaise: 49900,
  },
  {
    code: "THREE_MONTHS",
    durationDays: 90,
    durationMonths: 3,
    maximumWeekNumber: 13,
    amountInPaise: 99900,
  },
  {
    code: "SIX_MONTHS",
    durationDays: 180,
    durationMonths: 6,
    maximumWeekNumber: 26,
    amountInPaise: 169900,
  },
] as const;

const ISSUED = {
  certificateId: CERTIFICATE_ID,
  status: "issued",
  workflowStatus: "issued",
  eligibilityPolicyVersion: 3,
  pdfStatus: "verified",
  issueDate: new Date(NOW.getTime() - DAY_MS),
  studentName: "Test Student",
  internship: "Java Development",
  internshipPlanCode: "ONE_MONTH",
  internshipDurationDays: 30,
};

function dashboardRecord(
  patch: Partial<CertificateDashboardAccessRecord> = {},
): CertificateDashboardAccessRecord {
  return {
    ...ISSUED,
    mainStudentId: OWNER_ID,
    dashboardStudentId: OWNER_ID,
    overallProgressPercentage: 100,
    dashboardCertificateUnlocked: true,
    studentDownloadEnabled: true,
    formStatus: "verified",
    ...patch,
  };
}

test("Certificate catalog contains exactly three supported plans", () => {
  const plans = getCertificatePlans();

  assert.equal(plans.length, 3);

  assert.deepEqual(
    plans.map((plan) => plan.code).sort(),
    PLANS.map((plan) => plan.code).sort(),
  );

  assert.equal(
    new Set(plans.map((plan) => plan.code)).size,
    3,
  );
});

for (const expected of PLANS) {
  test(`${expected.code}: validates duration, price and currency`, () => {
    const plan = getCertificatePlan(expected.code) as {
      code: string;
      durationDays: number;
      durationMonths: number;
      maximumWeekNumber: number;
      amountInPaise: number;
      currency: string;
    } | null;
    if (!plan) throw new Error(`Missing certificate plan: ${expected.code}`);

    assert.equal(plan.code, expected.code);
    assert.equal(plan.durationDays, expected.durationDays);
    assert.equal(plan.durationMonths, expected.durationMonths);
    assert.equal(plan.maximumWeekNumber, expected.maximumWeekNumber);
    assert.equal(plan.amountInPaise, expected.amountInPaise);
    assert.equal(plan.currency, "INR");
  });

  test(`${expected.code}: calculates enrollment-relative IST Saturday assessments`, () => {
    const startedAt = new Date("2026-01-02T18:30:00.000Z");

    const endsAt = new Date(
      startedAt.getTime() + expected.durationDays * DAY_MS,
    );

    const assessments = getCertificateExpectedWeeklyAssessments(
      expected.code,
      startedAt,
      endsAt,
    );

    assert.equal(assessments, expected.maximumWeekNumber);
  });

  test(`${expected.code}: rejects incorrect enrollment duration`, () => {
    const startedAt = new Date("2026-01-02T18:30:00.000Z");

    const endsAt = new Date(
      startedAt.getTime() + expected.durationDays * DAY_MS,
    );

    for (const offset of [-DAY_MS, -1, 1, DAY_MS]) {
      assert.equal(
        getCertificateExpectedWeeklyAssessments(
          expected.code,
          startedAt,
          new Date(endsAt.getTime() + offset),
        ),
        0,
      );
    }
  });

  test(`${expected.code}: rejects invalid enrollment dates`, () => {
    const startedAt = new Date("2026-01-02T18:30:00.000Z");

    const endsAt = new Date(
      startedAt.getTime() + expected.durationDays * DAY_MS,
    );

    assert.equal(
      getCertificateExpectedWeeklyAssessments(
        expected.code,
        new Date(NaN),
        endsAt,
      ),
      0,
    );

    assert.equal(
      getCertificateExpectedWeeklyAssessments(
        expected.code,
        startedAt,
        new Date(NaN),
      ),
      0,
    );

    assert.equal(
      getCertificateExpectedWeeklyAssessments(
        expected.code,
        startedAt,
        startedAt,
      ),
      0,
    );

    assert.equal(
      getCertificateExpectedWeeklyAssessments(
        expected.code,
        endsAt,
        startedAt,
      ),
      0,
    );
  });
}

test("Supported plan codes normalize correctly", () => {
  for (const plan of PLANS) {
    assert.equal(
      normalizeCertificatePlanCode(plan.code),
      plan.code,
    );
  }

  assert.equal(
    normalizeCertificatePlanCode(" 3-months "),
    "THREE_MONTHS",
  );
});

test("Unsupported and malformed plans are rejected", () => {
  for (const value of [
    undefined,
    null,
    "",
    " ",
    30,
    90,
    180,
    true,
    {},
    [],
    "FREE",
    "TRIAL",
    "TWELVE_MONTHS",
    "__proto__",
    "constructor",
    "prototype",
  ]) {
    assert.equal(getCertificatePlan(value), null);
  }
});

test("Missing eligibility evidence fails closed", () => {
  for (const evidence of [undefined, null]) {
    const result = evaluateCertificateEligibility(evidence, NOW);

    assert.equal(result.eligible, false);
  }
});

test("Empty eligibility evidence cannot authorize certificate issuance", () => {
  const evidence = {} as Parameters<
    typeof evaluateCertificateEligibility
  >[0];

  const result = evaluateCertificateEligibility(evidence, NOW);

  assert.equal(result.eligible, false);
});

test("Incomplete eligibility evidence cannot unlock certificates", () => {
  for (const progress of [0, 25, 50, 75, 99, 99.99, 100]) {
    const evidence = {
      evidenceVersion: 4,
      overallProgressPercentage: progress,
    } as Parameters<typeof evaluateCertificateEligibility>[0];

    assert.equal(
      evaluateCertificateEligibility(evidence, NOW).eligible,
      false,
    );
  }
});

test("Legacy eligibility evidence is rejected", () => {
  for (const evidenceVersion of [0, 1, 2, 3]) {
    const evidence = {
      evidenceVersion,
      overallProgressPercentage: 100,
    } as Parameters<typeof evaluateCertificateEligibility>[0];

    assert.equal(
      evaluateCertificateEligibility(evidence, NOW).eligible,
      false,
    );
  }
});

test("Weekly assessment scores alone cannot establish completion eligibility", () => {
  const evidence = {
    evidenceVersion: 4,
    overallProgressPercentage: 100,
    weeklyAssessmentPercentage: 100,
    weeklyAssessmentCompletionPercentage: 0,
    totalRequiredWeeklyAssessments: 5,
    totalCompletedWeeklyAssessments: 0,
  } as Parameters<typeof evaluateCertificateEligibility>[0];

  assert.equal(
    evaluateCertificateEligibility(evidence, NOW).eligible,
    false,
  );
});

test("Certificate workflow supports the complete authorized sequence", () => {
  const steps = [
    "eligibility-review",
    "eligibility-approved",
    "form-submitted",
    "form-verified",
    "awaiting-pdf",
    "pdf-verified",
    "issued",
    "revoked",
  ] as const;

  for (let index = 1; index < steps.length; index++) {
    const previous = steps[index - 1]!;
    const current = steps[index]!;

    assert.equal(
      canTransitionCertificateWorkflow(previous, current),
      true,
      `${previous} must transition to ${current}`,
    );
  }
});

test("Certificate form correction and resubmission are supported", () => {
  assert.equal(
    canTransitionCertificateWorkflow(
      "form-submitted",
      "correction-required",
    ),
    true,
  );

  assert.equal(
    canTransitionCertificateWorkflow(
      "correction-required",
      "form-submitted",
    ),
    true,
  );
});

test("Certificate form correction cannot bypass review", () => {
  for (const target of [
    "awaiting-pdf",
    "pdf-verified",
    "issued",
  ] as const) {
    assert.equal(
      canTransitionCertificateWorkflow(
        "correction-required",
        target,
      ),
      false,
    );
  }
});

test("Verified PDF can return to awaiting PDF for regeneration", () => {
  assert.equal(
    canTransitionCertificateWorkflow(
      "pdf-verified",
      "awaiting-pdf",
    ),
    true,
  );
});

test("Certificate issuance cannot bypass required workflow stages", () => {
  for (const state of [
    "eligibility-review",
    "eligibility-approved",
    "form-submitted",
    "form-under-review",
    "correction-required",
    "form-verified",
    "awaiting-pdf",
    "revoked",
    "expired",
  ] as const) {
    assert.equal(
      canTransitionCertificateWorkflow(state, "issued"),
      false,
      `${state} must not directly issue a certificate`,
    );
  }

  assert.equal(
    canTransitionCertificateWorkflow("pdf-verified", "issued"),
    true,
  );
});

test("Issued certificates cannot return to draft generation", () => {
  for (const target of [
    "eligibility-review",
    "eligibility-approved",
    "form-submitted",
    "form-verified",
    "awaiting-pdf",
    "pdf-verified",
  ] as const) {
    assert.equal(
      canTransitionCertificateWorkflow("issued", target),
      false,
    );
  }
});

test("Revoked certificates cannot be restored through workflow transitions", () => {
  for (const target of [
    "eligibility-review",
    "eligibility-approved",
    "form-submitted",
    "form-verified",
    "awaiting-pdf",
    "pdf-verified",
    "issued",
  ] as const) {
    assert.equal(
      canTransitionCertificateWorkflow("revoked", target),
      false,
    );
  }
});

test("Issued certificate status is valid under the current policy", () => {
  assert.equal(
    getEffectiveCertificateStatus(ISSUED, NOW),
    "issued",
  );

  assert.equal(
    isCertificateValid(ISSUED, NOW),
    true,
  );
});

for (const plan of PLANS) {
  test(`${plan.code}: supports issued certificate status`, () => {
    const certificate = {
      ...ISSUED,
      internshipPlanCode: plan.code,
      internshipDurationDays: plan.durationDays,
    };

    assert.equal(
      isCertificateValid(certificate, NOW),
      true,
    );
  });
}

test("Legacy certificate policies are not accepted as valid issuance", () => {
  for (const eligibilityPolicyVersion of [0, 1, 2]) {
    assert.equal(
      isCertificateValid(
        {
          ...ISSUED,
          eligibilityPolicyVersion,
        },
        NOW,
      ),
      false,
    );
  }
});

test("Unverified PDF status cannot establish valid issuance", () => {
  for (const pdfStatus of [
    "",
    "not-uploaded",
    "uploaded",
    "rejected",
  ]) {
    assert.equal(
      isCertificateValid(
        {
          ...ISSUED,
          pdfStatus,
        },
        NOW,
      ),
      false,
    );
  }
});

test("Incomplete workflow cannot establish valid issuance", () => {
  for (const workflowStatus of [
    "eligibility-review",
    "eligibility-approved",
    "form-submitted",
    "form-verified",
    "awaiting-pdf",
    "pdf-verified",
  ]) {
    assert.equal(
      isCertificateValid(
        {
          ...ISSUED,
          workflowStatus,
        },
        NOW,
      ),
      false,
    );
  }
});

test("Missing certificate identity prevents valid issuance", () => {
  assert.equal(
    isCertificateValid(
      {
        ...ISSUED,
        certificateId: "",
      },
      NOW,
    ),
    false,
  );
});

test("Future and invalid issue dates are rejected", () => {
  for (const issueDate of [
    new Date(NOW.getTime() + 1),
    new Date(NOW.getTime() + DAY_MS),
    new Date(NaN),
  ]) {
    assert.equal(
      isCertificateValid(
        {
          ...ISSUED,
          issueDate,
        },
        NOW,
      ),
      false,
    );
  }
});

test("Certificate issued at the current instant is valid", () => {
  assert.equal(
    isCertificateValid(
      {
        ...ISSUED,
        issueDate: NOW,
      },
      NOW,
    ),
    true,
  );
});

test("Revocation immediately invalidates issued certificates", () => {
  const revoked = {
    ...ISSUED,
    revokedAt: NOW,
  };

  assert.equal(
    getEffectiveCertificateStatus(revoked, NOW),
    "revoked",
  );

  assert.equal(
    isCertificateValid(revoked, NOW),
    false,
  );

  assert.equal(
    isCertificateValid(
      {
        ...ISSUED,
        status: "revoked",
      },
      NOW,
    ),
    false,
  );
});

test("Revocation takes precedence over certificate expiry", () => {
  const certificate = {
    ...ISSUED,
    revokedAt: NOW,
    expiryDate: new Date(NOW.getTime() - DAY_MS),
  };

  assert.equal(
    getEffectiveCertificateStatus(certificate, NOW),
    "revoked",
  );

  assert.equal(
    isCertificateValid(certificate, NOW),
    false,
  );
});

test("Certificate expiry is enforced at the exact boundary", () => {
  assert.equal(
    getEffectiveCertificateStatus(
      {
        ...ISSUED,
        expiryDate: NOW,
      },
      NOW,
    ),
    "expired",
  );

  assert.equal(
    isCertificateValid(
      {
        ...ISSUED,
        expiryDate: new Date(NOW.getTime() - 1),
      },
      NOW,
    ),
    false,
  );

  assert.equal(
    isCertificateValid(
      {
        ...ISSUED,
        expiryDate: new Date(NOW.getTime() + 1),
      },
      NOW,
    ),
    true,
  );
});

test("Invalid expiry date fails closed", () => {
  assert.equal(
    isCertificateValid(
      {
        ...ISSUED,
        expiryDate: new Date(NaN),
      },
      NOW,
    ),
    false,
  );
});

test("Missing Main Admin approval blocks certificate dashboard access", () => {
  const record = dashboardRecord();

  assert.equal(
    canAccessCertificateDashboard(record, OWNER_ID, NOW),
    false,
  );

  assert.equal(
    canDownloadCertificate(record, OWNER_ID, NOW),
    false,
  );

  assert.equal(
    canSendCertificateEmail(record, NOW),
    false,
  );
});

test("Dashboard unlock flag cannot independently authorize access", () => {
  const record = dashboardRecord({
    dashboardCertificateUnlocked: true,
    studentDownloadEnabled: true,
    overallProgressPercentage: 100,
  });

  assert.equal(
    canAccessCertificateDashboard(record, OWNER_ID, NOW),
    false,
  );
});

test("Main Admin approval metadata without verified evidence is insufficient", () => {
  const record = {
    ...dashboardRecord(),
    eligibilityApprovalStatus: "approved",
    eligibilityApprovedBy: ADMIN_ID,
    eligibilityApprovedByRole: "Super Admin",
    eligibilityApprovedAt: new Date(NOW.getTime() - DAY_MS),
  };

  assert.equal(
    canAccessCertificateDashboard(record, OWNER_ID, NOW),
    false,
  );

  assert.equal(
    canDownloadCertificate(record, OWNER_ID, NOW),
    false,
  );
});

test("Incomplete progress cannot unlock certificate functionality", () => {
  for (const overallProgressPercentage of [
    0,
    25,
    50,
    75,
    99,
    99.99,
  ]) {
    const record = dashboardRecord({
      overallProgressPercentage,
    });

    assert.equal(
      canAccessCertificateDashboard(record, OWNER_ID, NOW),
      false,
    );

    assert.equal(
      canDownloadCertificate(record, OWNER_ID, NOW),
      false,
    );
  }
});

test("Cross-student certificate access is prohibited", () => {
  const record = dashboardRecord();

  for (const studentId of [
    OTHER_STUDENT_ID,
    ADMIN_ID,
    "",
    "another-student",
  ]) {
    assert.equal(
      canAccessCertificateDashboard(record, studentId, NOW),
      false,
    );

    assert.equal(
      canSubmitCertificateForm(record, studentId, NOW),
      false,
    );

    assert.equal(
      canDownloadCertificate(record, studentId, NOW),
      false,
    );
  }
});

test("Certificate form availability cannot bypass eligibility evidence", () => {
  const record = dashboardRecord({
    status: "pending",
    workflowStatus: "eligibility-approved",
    formStatus: "available",
  });

  assert.equal(
    canSubmitCertificateForm(record, OWNER_ID, NOW),
    false,
  );
});

test("Issued certificates cannot accept another certificate form", () => {
  const record = dashboardRecord({
    status: "issued",
    workflowStatus: "issued",
    formStatus: "verified",
  });

  assert.equal(
    canSubmitCertificateForm(record, OWNER_ID, NOW),
    false,
  );
});

test("Pending certificates cannot be downloaded", () => {
  const record = dashboardRecord({
    status: "pending",
    workflowStatus: "awaiting-pdf",
    pdfStatus: "uploaded",
  });

  assert.equal(
    canDownloadCertificate(record, OWNER_ID, NOW),
    false,
  );
});

test("Revoked certificates cannot be accessed, downloaded or emailed", () => {
  const record = dashboardRecord({
    status: "revoked",
    workflowStatus: "revoked",
    revokedAt: NOW,
  });

  assert.equal(
    canAccessCertificateDashboard(record, OWNER_ID, NOW),
    false,
  );

  assert.equal(
    canSubmitCertificateForm(record, OWNER_ID, NOW),
    false,
  );

  assert.equal(
    canDownloadCertificate(record, OWNER_ID, NOW),
    false,
  );

  assert.equal(
    canSendCertificateEmail(record, NOW),
    false,
  );
});

test("Expired certificates cannot be downloaded or emailed", () => {
  const record = dashboardRecord({
    expiryDate: NOW,
  });

  assert.equal(
    canDownloadCertificate(record, OWNER_ID, NOW),
    false,
  );

  assert.equal(
    canSendCertificateEmail(record, NOW),
    false,
  );
});

test("Pending certificate email delivery is prohibited", () => {
  const record = dashboardRecord({
    status: "pending",
    workflowStatus: "pdf-verified",
  });

  assert.equal(
    canSendCertificateEmail(record, NOW),
    false,
  );
});

test("Unverified certificate PDFs cannot be emailed", () => {
  const record = dashboardRecord({
    pdfStatus: "uploaded",
  });

  assert.equal(
    canSendCertificateEmail(record, NOW),
    false,
  );
});

test("Public certificate serialization excludes private information", () => {
  const record = {
    ...ISSUED,
    email: "student@example.invalid",
    verificationToken: "private-verification-token",
    pdfStorageKey: "private-storage-key",
    pdfGenerationKey: "private-generation-key",
    pdfSha256: "private-sha256",
    mainStudentId: OWNER_ID,
    dashboardStudentId: OWNER_ID,
    paymentRecordId: "private-payment-record",
    paymentOrderId: "private-payment-order",
    paymentTransactionId: "private-transaction",
    eligibilityApprovedBy: ADMIN_ID,
    emailRecipient: "student@example.invalid",
    emailProviderMessageId: "private-provider-message",
    emailDeliveryKey: "private-delivery-key",
    emailLeaseId: "private-lease",
    studentForm: {
      studentNote: "Private student note",
      institutionName: "Private institution",
    },
    auditTrail: [],
    metadata: {},
  };

  const result = serializePublicCertificate(record, NOW);

  assert.equal(result.valid, true);

  for (const key of [
    "email",
    "verificationToken",
    "pdfStorageKey",
    "pdfGenerationKey",
    "pdfSha256",
    "mainStudentId",
    "dashboardStudentId",
    "paymentRecordId",
    "paymentOrderId",
    "paymentTransactionId",
    "eligibilityApprovedBy",
    "emailRecipient",
    "emailProviderMessageId",
    "emailDeliveryKey",
    "emailLeaseId",
    "studentForm",
    "auditTrail",
    "metadata",
  ]) {
    assert.equal(
      Object.hasOwn(result, key),
      false,
      `${key} must not appear in public verification`,
    );
  }
});

test("Revoked public certificates hide student identity", () => {
  const result = serializePublicCertificate(
    {
      ...ISSUED,
      status: "revoked",
    },
    NOW,
  );

  assert.equal(result.valid, false);
  assert.equal(result.studentName, "");
});

test("Expired public certificates hide student identity", () => {
  const result = serializePublicCertificate(
    {
      ...ISSUED,
      expiryDate: NOW,
    },
    NOW,
  );

  assert.equal(result.valid, false);
  assert.equal(result.studentName, "");
});

test("Pending certificates cannot be publicly verified as valid", () => {
  const result = serializePublicCertificate(
    {
      ...ISSUED,
      status: "pending",
      workflowStatus: "awaiting-pdf",
      pdfStatus: "uploaded",
    },
    NOW,
  );

  assert.equal(result.valid, false);
  assert.equal(result.studentName, "");
});

test("Email delivery identity is deterministic", () => {
  const expected = `certificate:${CERTIFICATE_ID}:pdf:1`;

  assert.equal(
    getCertificateEmailDeliveryKey(CERTIFICATE_ID, 1),
    expected,
  );

  assert.equal(
    getCertificateEmailDeliveryKey(CERTIFICATE_ID, 1),
    getCertificateEmailDeliveryKey(CERTIFICATE_ID, 1),
  );
});

test("Email delivery identity changes with PDF version", () => {
  const keys = new Set<string>();

  for (let version = 1; version <= 100; version++) {
    const key = getCertificateEmailDeliveryKey(
      CERTIFICATE_ID,
      version,
    );

    assert.equal(
      key,
      `certificate:${CERTIFICATE_ID}:pdf:${version}`,
    );

    assert.equal(keys.has(key), false);

    keys.add(key);
  }

  assert.equal(keys.size, 100);
});

test("Different certificates cannot share an email delivery identity", () => {
  assert.notEqual(
    getCertificateEmailDeliveryKey(CERTIFICATE_ID, 1),
    getCertificateEmailDeliveryKey(SECOND_CERTIFICATE_ID, 1),
  );
});

test("Invalid PDF versions are rejected for email delivery", () => {
  for (const version of [
    0,
    -1,
    -100,
    1.5,
    NaN,
    Infinity,
    -Infinity,
    101,
    Number.MAX_SAFE_INTEGER,
  ]) {
    assert.throws(() =>
      getCertificateEmailDeliveryKey(
        CERTIFICATE_ID,
        version,
      ),
    );
  }
});

test("Missing certificate identity is rejected for email delivery", () => {
  assert.throws(() =>
    getCertificateEmailDeliveryKey("", 1),
  );
});

test("Email retry delay is positive, bounded and nondecreasing", () => {
  let previousDelay = 0;

  for (
    let attempt = 1;
    attempt < CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS;
    attempt++
  ) {
    const retryAt = getCertificateEmailRetryDate(
      attempt,
      NOW,
    );

    assert.ok(retryAt instanceof Date);

    const delay = retryAt.getTime() - NOW.getTime();

    assert.ok(Number.isFinite(delay));
    assert.ok(delay > 0);
    assert.ok(delay >= previousDelay);

    assert.ok(
      delay <= CERTIFICATE_LIMITS.EMAIL_RETRY_MAX_MS,
    );

    previousDelay = delay;
  }
});

test("Email retry policy rejects invalid attempt counts", () => {
  for (const attempt of [
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    -Infinity,
    CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS,
    CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS + 1,
    Number.MAX_SAFE_INTEGER,
  ]) {
    assert.equal(
      getCertificateEmailRetryDate(attempt, NOW),
      null,
    );
  }
});

test("Email retry calculation does not mutate the reference date", () => {
  const reference = new Date(NOW.getTime());
  const originalTimestamp = reference.getTime();

  getCertificateEmailRetryDate(1, reference);

  assert.equal(reference.getTime(), originalTimestamp);
});

test("Email retry calculation is deterministic for identical input", () => {
  const first = getCertificateEmailRetryDate(1, NOW);
  const second = getCertificateEmailRetryDate(1, NOW);

  assert.ok(first);
  assert.ok(second);

  assert.equal(first.getTime(), second.getTime());
});

test("Certificate security limits are internally consistent", () => {
  assert.ok(
    Number.isSafeInteger(
      CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS,
    ),
  );

  assert.ok(
    CERTIFICATE_LIMITS.MAX_EMAIL_ATTEMPTS > 1,
  );

  assert.ok(
    Number.isSafeInteger(
      CERTIFICATE_LIMITS.EMAIL_RETRY_MAX_MS,
    ),
  );

  assert.ok(
    CERTIFICATE_LIMITS.EMAIL_RETRY_MAX_MS > 0,
  );

  assert.ok(
    Number.isSafeInteger(
      CERTIFICATE_LIMITS.MAX_PDF_BYTES,
    ),
  );

  assert.ok(
    CERTIFICATE_LIMITS.MAX_PDF_BYTES > 0,
  );
});