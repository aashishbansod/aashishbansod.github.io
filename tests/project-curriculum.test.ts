import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { catalogDurationDays } from "../src/models/Internship";
import { createHash } from "node:crypto";

import {
  getStudentProjectFinalUnlockDay,
  normalizeStudentProjectDomain,
  buildStudentProjectCatalogDomains,
  STUDENT_PROJECT_CURRICULUM,
  STUDENT_PROJECT_DOMAIN_CURRICULUM,
  evaluateStudentProjectAccess,
  studentProjectSchema,
} from "../src/models/StudentProject";
import { projectMalwareScannerConfigured, quarantineProjectUpload, scanProjectUpload } from "../src/services/project-malware-scanner";

const Project = mongoose.models.ProjectCurriculumRegression
  ?? mongoose.model("ProjectCurriculumRegression", studentProjectSchema);

test("Main Admin domain eligibility resolves legacy duration through the authoritative catalog helper", () => {
  const rows = [
    { domain: "Newly Activated Domain", assessmentDomain: "Newly Activated Domain", planCode: "ONE_MONTH", status: "active", duration: "1 Month", durationMonths: 1, price: 499, priceInPaise: 49900, currency: "INR" },
    { domain: "Newly Activated Domain", assessmentDomain: "Newly Activated Domain", planCode: "SIX_MONTHS", status: "active", duration: "6 Months", durationMonths: 6, price: 1699, priceInPaise: 169900, currency: "INR" },
    { domain: "Inactive Domain", assessmentDomain: "Inactive Domain", planCode: "THREE_MONTHS", status: "inactive", duration: "3 Months", durationMonths: 3, price: 999, priceInPaise: 99900, currency: "INR" },
    { domain: "Wrong Price Domain", assessmentDomain: "Wrong Price Domain", planCode: "ONE_MONTH", status: "active", duration: "1 Month", durationMonths: 1, price: 1, priceInPaise: 100, currency: "INR" },
    { domain: "Mismatched Mirror", assessmentDomain: "Different Domain", planCode: "ONE_MONTH", status: "active", duration: "1 Month", durationMonths: 1, price: 499, priceInPaise: 49900, currency: "INR" },
  ];
  assert.equal(catalogDurationDays(rows[0]), 30);
  const domains = buildStudentProjectCatalogDomains(rows.map(row => ({ ...row, durationDays: catalogDurationDays(row) })));
  assert.deepEqual(domains, [{ name: "Newly Activated Domain", key: "newly activated domain", eligiblePlanCodes: ["ONE_MONTH", "SIX_MONTHS"] }]);
});

function project(days: 30 | 90 | 180, overrides: Record<string, unknown> = {}) {
  const planCode = days === 30 ? "ONE_MONTH" : days === 90 ? "THREE_MONTHS" : "SIX_MONTHS";
  const domain = "Web Development";
  return new Project({
    curriculumVersion: STUDENT_PROJECT_CURRICULUM,
    projectType: "final",
    scheduleScope: "plan",
    title: "Capstone project",
    description: "Build the project described in the PDF.",
    instructions: "Follow the attached PDF and submit one ZIP archive.",
    domain,
    domainKey: normalizeStudentProjectDomain(domain),
    planCode,
    durationDays: days,
    unlockDay: getStudentProjectFinalUnlockDay(days),
    dueDay: days,
    sequence: 1,
    difficulty: "intermediate",
    requiredForCompletion: true,
    zipRequired: true,
    document: {
      storageId: "0123456789abcdef01234567",
      fileName: "project.pdf",
      sizeBytes: 100,
      sha256: "a".repeat(64),
    },
    createdBy: "student-admin-test",
    updatedBy: "student-admin-test",
    ...overrides,
  });
}

test("one valid PDF-first final project validates for each internship duration", async () => {
  assert.equal(getStudentProjectFinalUnlockDay(30), 25);
  assert.equal(getStudentProjectFinalUnlockDay(90), 80);
  assert.equal(getStudentProjectFinalUnlockDay(180), 170);
  for (const days of [30, 90, 180] as const) {
    await assert.doesNotReject(project(days).validate());
  }
});

test("current curriculum rejects extra/shared projects and incorrect final schedule", async () => {
  const invalid = [
    project(30, { projectType: "mini" }),
    project(30, { scheduleScope: "shared" }),
    project(30, { sequence: 2 }),
    project(30, { unlockDay: 24 }),
    project(30, { dueDay: 29 }),
    project(30, { requiredForCompletion: false }),
    project(30, { zipRequired: false }),
  ];
  for (const doc of invalid) assert.ok(await doc.validate().then(() => null, (error: unknown) => error), "invalid current curriculum project must fail Mongoose validation");
});

test("shared domain curriculum accepts mini and final schedules without per-plan copies", async () => {
  const shared = project(180, {
    curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM,
    projectType: "mini",
    scheduleScope: "shared",
    planCode: "SIX_MONTHS",
    unlockDay: 7,
    dueDay: 30,
  });
  await assert.doesNotReject(shared.validate());
  const planFinal = project(90, {
    curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM,
    projectType: "final",
    scheduleScope: "plan",
    planCode: "THREE_MONTHS",
    unlockDay: 80,
    dueDay: 90,
    sequence: 2,
  });
  await assert.doesNotReject(planFinal.validate());
});

test("shared curriculum unlocks from each verified plan start date", async () => {
  const now = new Date("2026-01-20T12:00:00.000Z");
  const starts = [30, 90, 180].map(() => new Date(now.getTime() - 2 * 86_400_000));
  const shared = project(180, {
    curriculumVersion: STUDENT_PROJECT_DOMAIN_CURRICULUM,
    projectType: "mini",
    scheduleScope: "shared",
    planCode: "SIX_MONTHS",
    unlockDay: 4,
    dueDay: 30,
    status: "published",
    publishedBy: "student-admin-test",
    publishedAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  const record = shared.toObject();
  for (const [index, days] of ([30, 90, 180] as const).entries()) {
    const planCode = (["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"] as const)[index];
    const start = starts[index];
    const enrollment = {
      projectCurriculum: STUDENT_PROJECT_DOMAIN_CURRICULUM,
      studentId: "0123456789abcdef01234567",
      internId: "CNT-WD-2026-0001",
      domain: "Web Development",
      planCode,
      durationDays: days,
      internshipStartedAt: start,
      internshipEndsAt: new Date(start.getTime() + days * 86_400_000),
      internshipStatus: "active",
      dashboardStatus: "active",
      dashboardLoginEnabled: true,
      dashboardAccountLocked: false,
      mainAdminApproved: true,
      assessmentPassed: true,
      paymentVerified: true,
      paymentReconciliationRequired: false,
      paymentRefundAmount: 0,
      studentOperationsApproved: true,
    } as const;
    const dayThree = new Date(start.getTime() + 2 * 86_400_000);
    const dayFour = new Date(start.getTime() + 3 * 86_400_000);
    assert.equal(evaluateStudentProjectAccess(record, enrollment, dayThree).unlocked, false);
    assert.equal(evaluateStudentProjectAccess(record, enrollment, dayFour).unlocked, true);
  }
});

test("unmarked existing project documents retain legacy validation behavior", async () => {
  const legacy = project(30, {
    curriculumVersion: undefined,
    projectType: "mini",
    scheduleScope: "shared",
    sequence: 2,
    unlockDay: 5,
    dueDay: 20,
  });
  await assert.doesNotReject(legacy.validate());
});

test("PDF and ZIP acceptance fails closed when the malware scanner is not configured", async () => {
  const previousUrl = process.env.PROJECT_MALWARE_SCANNER_URL;
  const previousKey = process.env.PROJECT_MALWARE_SCANNER_API_KEY;
  delete process.env.PROJECT_MALWARE_SCANNER_URL;
  delete process.env.PROJECT_MALWARE_SCANNER_API_KEY;
  try {
    const bytes = Buffer.from("not a real archive");
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.equal(await scanProjectUpload("pdf", bytes, digest), "unavailable");
    assert.equal(await scanProjectUpload("zip", bytes, digest), "unavailable");
  } finally {
    if (previousUrl === undefined) delete process.env.PROJECT_MALWARE_SCANNER_URL;
    else process.env.PROJECT_MALWARE_SCANNER_URL = previousUrl;
    if (previousKey === undefined) delete process.env.PROJECT_MALWARE_SCANNER_API_KEY;
    else process.env.PROJECT_MALWARE_SCANNER_API_KEY = previousKey;
  }
});

test("scanner accepts only a matching exact clean or infected JSON verdict", async t => {
  const previousUrl = process.env.PROJECT_MALWARE_SCANNER_URL;
  const previousKey = process.env.PROJECT_MALWARE_SCANNER_API_KEY;
  process.env.PROJECT_MALWARE_SCANNER_URL = "https://scanner.example.test/scan";
  process.env.PROJECT_MALWARE_SCANNER_API_KEY = "test-scanner-token-1234567890abcdefghijklmnop";
  const bytes = Buffer.from("isolated scanner fixture");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let body: Record<string, unknown> = { sha256, verdict: "clean" };
  let status = 200;
  let contentType = "application/json";
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    assert.equal(new Headers(init?.headers).get("x-content-sha256"), sha256);
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${process.env.PROJECT_MALWARE_SCANNER_API_KEY}`);
    return new Response(JSON.stringify(body), { status, headers: { "content-type": contentType } });
  });
  try {
    assert.equal(await scanProjectUpload("zip", bytes, sha256), "clean");
    body = { sha256, verdict: "infected" };
    assert.equal(await scanProjectUpload("pdf", bytes, sha256), "infected");
    body = { sha256: "0".repeat(64), verdict: "clean" };
    assert.equal(await scanProjectUpload("zip", bytes, sha256), "unavailable");
    body = { sha256, verdict: "clean", source: "untrusted-extra-field" };
    assert.equal(await scanProjectUpload("zip", bytes, sha256), "unavailable");
    body = { sha256, verdict: "clean" };
    status = 503;
    assert.equal(await scanProjectUpload("zip", bytes, sha256), "unavailable");
    status = 200;
    contentType = "text/plain";
    assert.equal(await scanProjectUpload("zip", bytes, sha256), "unavailable");
  } finally {
    if (previousUrl === undefined) delete process.env.PROJECT_MALWARE_SCANNER_URL;
    else process.env.PROJECT_MALWARE_SCANNER_URL = previousUrl;
    if (previousKey === undefined) delete process.env.PROJECT_MALWARE_SCANNER_API_KEY;
    else process.env.PROJECT_MALWARE_SCANNER_API_KEY = previousKey;
  }
});

test("local scanner HTTP is restricted to loopback development and quarantine preserves blocked upload evidence", async t => {
  const previousUrl = process.env.PROJECT_MALWARE_SCANNER_URL;
  const previousKey = process.env.PROJECT_MALWARE_SCANNER_API_KEY;
  const previousNodeEnv = process.env.NODE_ENV;
  const bytes = Buffer.from("scanner fixture");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  process.env.PROJECT_MALWARE_SCANNER_URL = "http://127.0.0.1:4319/scan";
  process.env.PROJECT_MALWARE_SCANNER_API_KEY = "test-scanner-token-1234567890abcdefghijklmnop";
  Reflect.set(process.env, "NODE_ENV", "development");
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ sha256, verdict: "clean" }), { status: 200, headers: { "content-type": "application/json" } }));
  try {
    assert.equal(projectMalwareScannerConfigured(), true);
    assert.equal(await scanProjectUpload("pdf", bytes, sha256), "clean");
    Reflect.set(process.env, "NODE_ENV", "production");
    assert.equal(projectMalwareScannerConfigured(), false);
    assert.equal(await scanProjectUpload("pdf", bytes, sha256), "unavailable");

    let update: Record<string, unknown> | undefined;
    let filter: Record<string, unknown> | undefined;
    const collection = { createIndex: async () => "expiresAt_1", updateOne: async (query: Record<string, unknown>, value: Record<string, unknown>) => { filter = query; update = value; return { acknowledged: true, upsertedCount: 1 }; } };
    const connection = { db: { collection: () => collection } } as never;
    await quarantineProjectUpload(connection, { key: "browser-upload", kind: "zip", ownerId: "student-1", projectId: "CN-PRJ-11111111-2222-3333-4444-555555555555", fileName: "work.zip", sizeBytes: bytes.length, sha256, reason: "scanner-unavailable" });
    assert.ok(filter);
    const stored = (update?.$setOnInsert as Record<string, unknown> | undefined);
    assert.equal(stored?.status, "quarantined");
    assert.equal(stored?.reason, "scanner-unavailable");
    assert.equal(stored?.sha256, sha256);
  } finally {
    if (previousUrl === undefined) delete process.env.PROJECT_MALWARE_SCANNER_URL;
    else process.env.PROJECT_MALWARE_SCANNER_URL = previousUrl;
    if (previousKey === undefined) delete process.env.PROJECT_MALWARE_SCANNER_API_KEY;
    else process.env.PROJECT_MALWARE_SCANNER_API_KEY = previousKey;
    if (previousNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Reflect.set(process.env, "NODE_ENV", previousNodeEnv);
  }
});
