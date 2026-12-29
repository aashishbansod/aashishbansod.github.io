import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import Student, { canStudentRetryPayment } from "../src/models/Student";

function approvedApplicant() {
  const now = new Date();
  return new Student({
    flowVersion: 2,
    applicationId: "APP-123456",
    applicantId: "CN-APP-0123456789ABCDEF01234567",
    studentId: "CN-STU-123456",
    fullName: "Test Applicant",
    email: "applicant@example.org",
    emailVerified: true,
    emailVerifiedAt: now,
    phone: "9876543210",
    collegeName: "Example University",
    university: "Example University",
    course: "B.Tech",
    branchStream: "Computer Science",
    year: "2027",
    applicationDomain: "Web Development",
    internshipTrack: "Web Development",
    loginPasswordHash: "$2b$12$" + "a".repeat(53),
    credentialsGenerated: true,
    credentialsGeneratedAt: now,
    credentialsExpiresAt: new Date(now.getTime() + 72 * 3600000),
    loginEnabled: true,
    loginEnabledAt: now,
    mustChangePassword: true,
    applicationStatus: "approved",
    adminApprovalStatus: "approved",
    adminApprovedBy: new Types.ObjectId(),
    adminApprovedAt: now,
    adminReviewedAt: now,
    approvedAt: now,
    assessmentStatus: "not-started",
    assessmentPassingScore: 36,
    resultStatus: "pending",
    internshipApplicationAllowed: false,
    internshipStatus: "locked",
    paymentStatus: "unpaid",
    paymentAmount: 0,
    paymentCurrency: "INR",
    studentOpsApprovalStatus: "pending",
    studentOpsStatus: "not-ready",
    dashboardStatus: "locked",
    consentTerms: true,
    consentPrivacy: true,
    consentDeclaration: true,
    consentAcceptedAt: now,
  });
}

test("approved applicant validates before checkout without retry authorization", async () => {
  const applicant = approvedApplicant();
  await applicant.validate();
  assert.equal(applicant.checkoutRetryAuthorizedRevision, null);
  assert.equal(applicant.checkoutRetryAuthorizedAt, null);
  assert.equal(canStudentRetryPayment(applicant), false);
});

test("retry revisions must be non-negative safe integers when supplied", async () => {
  for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    const applicant = approvedApplicant();
    applicant.checkoutRetryAuthorizedRevision = revision;
    await assert.rejects(applicant.validate(), /checkoutRetryAuthorizedRevision/);
  }
});

test("an existing order requires fresh authorization for its current revision", () => {
  const applicant = approvedApplicant();
  const now = new Date();
  applicant.set({
    assessmentStatus: "passed",
    resultStatus: "passed",
    assessmentScore: 50,
    resultDeclaredAt: now,
    selectionAssessmentDomain: applicant.applicationDomain,
    selectionAssessmentId: new Types.ObjectId(),
    selectionAttemptId: new Types.ObjectId(),
    internshipApplicationAllowed: true,
    internshipSelectionWindowStartedAt: now,
    internshipSelectionDeadlineAt: new Date(now.getTime() + 3600000),
    razorpayOrderId: "order_example",
    paymentAttemptGroupId: "group_example",
    checkoutLifecycleStatus: "failed",
    paymentGatewayOrderStatus: "created",
    checkoutGatewayCheckedAt: now,
    checkoutRevision: 2,
  });
  assert.equal(canStudentRetryPayment(applicant, now), false);
  applicant.checkoutRetryAuthorizedAt = now;
  assert.equal(canStudentRetryPayment(applicant, now), false);
  applicant.checkoutRetryAuthorizedRevision = 1;
  assert.equal(canStudentRetryPayment(applicant, now), false);
  applicant.checkoutRetryAuthorizedRevision = 2;
  assert.equal(canStudentRetryPayment(applicant, now), true);
  assert.equal(canStudentRetryPayment(applicant, new Date(now.getTime() + 61000)), false);
});
