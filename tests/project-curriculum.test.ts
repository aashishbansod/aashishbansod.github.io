import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createHash } from "node:crypto";

import {
  getStudentProjectFinalUnlockDay,
  normalizeStudentProjectDomain,
  STUDENT_PROJECT_CURRICULUM,
  STUDENT_PROJECT_DOMAIN_CURRICULUM,
  evaluateStudentProjectAccess,
  studentProjectSchema,
} from "../src/models/StudentProject";
import { scanProjectUpload } from "../src/services/project-malware-scanner";

const Project = mongoose.models.ProjectCurriculumRegression
  ?? mongoose.model("ProjectCurriculumRegression", studentProjectSchema);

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
  process.env.PROJECT_MALWARE_SCANNER_API_KEY = "test-scanner-token-123456";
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
