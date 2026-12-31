import assert from "node:assert/strict";
import test from "node:test";
import { getPublicInternshipStatus, normalizePermanentInternId } from "../src/lib/public-credential-policy";

const now = new Date("2026-12-31T12:00:00.000Z");
const start = new Date("2026-11-01T00:00:00.000Z");
const end = new Date("2027-01-30T00:00:00.000Z");

test("accepts permanent Intern IDs and rejects temporary Applicant IDs", () => {
  assert.equal(normalizePermanentInternId("cnt-web-2026-000123"), "CNT-WEB-2026-000123");
  assert.equal(normalizePermanentInternId("CNT-APP-2026-000123"), null);
  assert.equal(normalizePermanentInternId("CNT-APPLICANT-2026-000123"), null);
  assert.equal(normalizePermanentInternId({ $ne: null }), null);
});

test("an active internship remains active and cannot be mislabeled completed", () => {
  assert.equal(getPublicInternshipStatus({ now, start, end, suspended: false, completed: false, completionApproved: false, activeStatusesMatch: true }), "active");
  assert.equal(getPublicInternshipStatus({ now, start, end, suspended: false, completed: true, completionApproved: false, activeStatusesMatch: true }), "active");
});

test("completion requires Main Admin approval and 100 percent progress evidence supplied by the authoritative record", () => {
  const ended = new Date("2026-12-01T00:00:00.000Z");
  assert.equal(getPublicInternshipStatus({ now, start, end: ended, suspended: false, completed: true, completionApproved: false, activeStatusesMatch: false }), "expired");
  assert.equal(getPublicInternshipStatus({ now, start, end: ended, suspended: false, completed: true, completionApproved: true, activeStatusesMatch: false }), "completed");
});

test("suspension takes precedence and future enrollment remains pending", () => {
  assert.equal(getPublicInternshipStatus({ now, start, end, suspended: true, completed: false, completionApproved: false, activeStatusesMatch: true }), "suspended");
  assert.equal(getPublicInternshipStatus({ now, start: new Date("2027-01-05T00:00:00.000Z"), end, suspended: false, completed: false, completionApproved: false, activeStatusesMatch: false }), "pending");
});
