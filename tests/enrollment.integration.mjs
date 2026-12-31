// Run with node --conditions=react-server --import tsx --test tests/enrollment.integration.mjs
// Optional TEST_REPLICA_SET=1 requires mongodb-memory-server-core and a permitted local mongod.
import { createRequire } from "node:module";
import { createHmac, randomBytes } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { NextRequest } from "next/server.js";

import { installMemoryStore } from "./memory-store.mjs";

const load = createRequire(import.meta.url);

test("approval, login, assessment, simulated capture, review and dashboard login", async t => {
  let uri = "mongodb://127.0.0.1:27017";
  if (process.env.TEST_REPLICA_SET === "1") {
    const { MongoMemoryReplSet } = load("mongodb-memory-server-core");
    const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    t.after(async () => { await mongoose.disconnect(); await db.stop(); });
    uri = db.getUri();
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:/);
  } else installMemoryStore();
  Object.assign(process.env, {
    MONGODB_URI: uri, STUDENT_MONGODB_URI: uri,
    ADMIN_MONGODB_DATABASE: "careers_test", STUDENT_MONGODB_DATABASE: "operations_test",
    AUTH_SECRET: randomBytes(48).toString("hex"),
  });
  const gateway = t.mock.method(globalThis, "fetch", async () => { throw new Error("External requests disabled"); });
  process.env.RAZORPAY_KEY_ID = "rzp_test_1234567890ABC";
  process.env.RAZORPAY_KEY_SECRET = randomBytes(32).toString("hex");
  const mailPath = load.resolve("../src/services/email.service.ts");
  const mail = load(mailPath);
  const sent = [];
  let failDelivery = process.env.TEST_FAILED_DELIVERY === "1";
  async function deliver(input) {
    if (failDelivery && input.dashboardStudentId) {
      failDelivery = false;
      if (process.env.TEST_UNCERTAIN === "1") return {success:true};
      return {success:false, errorCode:"EMAIL_NOT_ACCEPTED"};
    }
    sent.push(input);
    return { success: true, messageId: "local-test" };
  }
  load.cache[mailPath].exports = { ...mail, sendStudentCredentialsEmail: deliver,
    sendDashboardCredentialsEmail: deliver, sendAssessmentResultEmail: deliver, sendPaymentReceiptEmail: deliver };
  const { approveApplication } = load("../src/services/application.service.ts");
  const Admin = load("../src/models/Admin.ts").default;
  const Student = load("../src/models/Student.ts").default;
  const { default: connect } = load("../src/lib/db.ts");
  const { login } = load("../src/services/auth.service.ts");
  const { STUDENT_AUTH_COOKIE_NAME } = load("../src/lib/auth.ts");
  const Application = load("../src/models/Application.ts").default;
  const { default: Assessment, normalizeAssessmentDomain } = load("../src/models/Assessment.ts");
  const Question = load("../src/models/Question.ts").default;
  const result = load("../src/app/api/assessment/result/route.ts").GET;
  const start = load("../src/app/api/assessment/start/route.ts").POST;
  const save = load("../src/app/api/student/assessment/route.ts").POST;
  const submit = load("../src/app/api/assessment/submit/route.ts").POST;
  await connect();
  const codingTest = process.env.CODING_TEST==="1";
  const domain = codingTest ? "Full Stack Development" : "Web Development";
  const domainKey = normalizeAssessmentDomain(domain);
  const admin = await Admin.collection.insertOne({ adminId: "MAIN001", isActive: true, isEmailVerified: true, role: "Admin", permissions: { students: true, applications: true, payments: true, certificates: true } });
  const actor = { id: String(admin.insertedId), role: "Admin" };
  Object.assign(process.env, { SMTP_HOST: "localhost", SMTP_USER: "test@example.org", SMTP_PASS: randomBytes(12).toString("hex") });
  let otp;
  const otpEmails = [];
  t.mock.method(load("nodemailer"), "createTransport", () => ({
    async sendMail(message) {
      otpEmails.push(message);
      otp = message.text.match(/\b\d{6}\b/)?.[0];
      return { accepted: [message.to] };
    },
    close() {},
  }));
  const apply = load("../src/app/api/apply/route.ts").POST;
  const verify = load("../src/app/api/apply/verify/route.ts").POST;
  const Internship = load("../src/models/Internship.ts").default;
  await Internship.collection.insertOne({ title: domain, domain, assessmentDomain: domain,
    status: "active", isPublic: true, isSelectable: true, applicationRequired: true, assessmentRequired: true });
  const form = {
    fullName: "Test Applicant", email: "applicant@example.org", phone: "+919876543210",
    collegeUniversity: "Example University", course: "B.Tech", graduationYear: "2027",
    branchStream: "Computer Science", skills: ["JavaScript"], internshipTrack: domain,
    consentTerms: true, consentDeclaration: true, consentPrivacy: true,
  };
  function post(handler, body) {
    return handler(new NextRequest("http://localhost:3000/api/apply", {
      method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify(body),
    }));
  }
  const submitted = await post(apply, form);
  assert.ok(submitted.ok);
  assert.ok(otp);
  const initialOtp = otp;
  assert.doesNotMatch(await submitted.clone().text(), new RegExp(initialOtp));
  assert.equal(otpEmails[0].subject, "CyberNet Careers | Verify Your Email");
  assert.equal(/payment/i.test(otpEmails[0].text + otpEmails[0].html), false);
  assert.match(otpEmails[0].html, /Your secure email verification code is valid for 10 minutes\./);
  assert.match(otpEmails[0].html, /Hello Test/);
  assert.match(otpEmails[0].html, /CyberNet Careers Team/);
  assert.equal((otpEmails[0].html.match(/<td width="48" height="56"/g) ?? []).length, 6);
  assert.doesNotMatch(otpEmails[0].text + otpEmails[0].html, /Internship domain|Program:|Razorpay|GST|plan selection/i);
  const EmailVerification = load("../src/models/EmailVerification.ts").default;
  await EmailVerification.updateOne({ email: form.email }, { $set: { lastSentAt: new Date(Date.now() - 61000) } }).exec();
  const resend = load("../src/app/api/apply/resend/route.ts").POST;
  const resent = await post(resend, { email: form.email });
  assert.equal(resent.status, 200);
  const resentOtp = otp;
  assert.ok(resentOtp);
  assert.notEqual(resentOtp, initialOtp);
  assert.doesNotMatch(await resent.clone().text(), new RegExp(resentOtp));
  assert.equal(otpEmails[1].subject, otpEmails[0].subject);
  assert.equal(/payment/i.test(otpEmails[1].text + otpEmails[1].html), false);
  assert.match(otpEmails[1].html, /Your secure email verification code is valid for 10 minutes\./);
  assert.equal((otpEmails[1].html.match(/<td width="48" height="56"/g) ?? []).length, 6);
  assert.equal((await post(verify, { email: form.email, otp: initialOtp })).status, 400);
  const wrongOtp = resentOtp === "000000" ? "000001" : "000000";
  assert.equal((await post(verify, { email: form.email, otp: wrongOtp })).status, 400);
  const verification = await post(verify, { email: form.email, otp: resentOtp });
  assert.equal(verification.status, 201, await verification.text());
  assert.equal((await post(verify, { email: form.email, otp: resentOtp })).status, 409);
  assert.equal((await post(apply, form)).status, 409);

  const expiredForm = { ...form, email: "expired-applicant@example.org" };
  assert.ok((await post(apply, expiredForm)).ok);
  const expiredOtp = otp;
  await EmailVerification.updateOne({ email: expiredForm.email }, { $set: { expiresAt: new Date(Date.now() - 1000) } }).exec();
  assert.equal((await post(verify, { email: expiredForm.email, otp: expiredOtp })).status, 410);
  const app = await Application.findOne({ email: form.email });
  assert.equal(app.flowVersion, 2);
  const approval = { applicationId: app.applicationId, actor, sendCredentials: true };
  const created = await approveApplication(approval);
  assert.ok(created.success, created.code + " " + created.message);
  assert.equal((await approveApplication(approval)).success, false);
  const student = await Student.findOne({ applicationId: app.applicationId });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].studentId, student.applicantId);
  const password = sent[0].password;
  const issued = student.credentialsGeneratedAt;
  assert.equal(+student.credentialsExpiresAt - +issued, 72 * 3600000);
  const { insertedId } = await Assessment.collection.insertOne({
    domain, domainKey, assessmentId: "TEST-WEB-001", title: "Web Development Assessment",
    status: "published", isActive: true, isSelectable: true, version: 1, assessmentKind: "selection",
    publishedAt: issued, publishedBy: student.adminApprovedBy, totalQuestions: 90, totalMarks: 90,
    passingScore: 40, passingMarks: 36, totalDurationMinutes: 90,
  });
  await Question.collection.insertMany(Array.from({ length: 90 }, (_, i) => {
    const section = ["easy", "medium", "hard"][Math.floor(i / 30)];
    return { domain, domainKey, assessmentId: insertedId, section, difficulty: section,
      status: "published", isActive: true, type: "mcq", marks: 1, negativeMarks: 0, order: i + 1,
      questionId: "TEST-" + i, question: "Test question number " + i, correctOption: "A",
      options: ["A", "B", "C", "D"].map(optionId => ({ optionId, text: "Choice " + optionId })) };
  }));
  const input = { identifier: student.applicantId, password, mode: "student" };
  let session = await login(input);
  assert.ok(session.success, session.code);
  assert.equal(session.user.applicantNextPath, "/assessment");
  const origin = "http://localhost:3000";
  const fixtures = new Map();
  let verificationCookie;
  async function request(handler, path, body, expected) {
    const response = await handler(new NextRequest(origin + "/api/" + path, {
      method: body ? "POST" : "GET", body: JSON.stringify(body),
      headers: { origin, "content-type": "application/json", "sec-fetch-site": "same-origin",
        cookie: STUDENT_AUTH_COOKIE_NAME + "=" + session.token },
    }));
    if (path === "payment/verify" && response.ok) verificationCookie = response.cookies.get("cn_payment_confirmation");
    const json = await response.json();
    assert.equal(response.status, expected ?? 200, path + " " + JSON.stringify(json).slice(0, 300));
    if (process.env.TEST_BROWSER && response.ok) fixtures.set("/api/" + path, json);
    return json.data;
  }
  const { getStudentAdminModel } = load("../src/models/StudentAdmin.ts");
  const StudentAdmin = await getStudentAdminModel();
  const role = "Student Operations Admin";
  const reviewer = await StudentAdmin.collection.insertOne({
    adminId: "REVIEWER", email: "reviewer@example.org", username: "reviewer", fullName: "Test Reviewer",
    permissionsVersion: 1, security: { sessionVersion: 1, requiresPasswordChange: false }, role, registrationStatus: "active", isActive: true,
    isEmailVerified: true, emailVerifiedAt: issued, mainAdminApprovalStatus: "approved",
    mainAdminApprovedBy: actor.id, mainAdminApprovedAt: issued,
    permissions: { dashboard: true, students: true, applications: true, internships: true, payments: true,
      reviewVerifiedPayments: true, approveInternships: true, generateDashboardCredentials: true, activateStudentDashboard: true },
  });
  const review = { studentId: student.studentId, approved: true, actor: { role, id: String(reviewer.insertedId) } };
  const { createAccessToken, STUDENT_ADMIN_AUTH_COOKIE_NAME } = load("../src/lib/auth.ts");
  const adminToken = createAccessToken({ id: review.actor.id, identifier: "REVIEWER", role: "admin",
    adminRole: role, sessionType: "student-admin", sessionVersion: 1, permissionsVersion: 1 });
  const reviewRoute = load("../src/app/api/student-admin/applications/route.ts");
  async function reviewRequest(method, token, action = "approve") {
    const response = await reviewRoute[method](new NextRequest(origin + "/api/student-admin/applications", {
      method, headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json",
        cookie: STUDENT_ADMIN_AUTH_COOKIE_NAME + "=" + token },
      body: method === "POST" ? JSON.stringify({ action, ...(action === "regenerate-credentials" && {reason:"Retry undelivered welcome email"}), studentId: String(student._id) }) : undefined,
    }));
    return { status: response.status, body: await response.json() };
  }
  const { proxy } = load("../src/proxy.ts");
  const { STUDENT_DASHBOARD_AUTH_COOKIE_NAME, ADMIN_AUTH_COOKIE_NAME } = load("../src/lib/auth.ts");
  async function checkPortal(cookieName, token, path, expected) {
    const response = await proxy(new NextRequest(origin + path, {
      headers: { cookie: cookieName + "=" + token, origin },
    }));
    assert.equal(response.status, expected, path + " returned " + response.status);
    assert.equal(response.headers.get("x-middleware-next"), expected === 200 ? "1" : null);
  }
  await t.test("Main Admin retains oversight and cannot use the Student Admin review session", async () => {
    const mainToken = createAccessToken({ id: actor.id, identifier: "MAIN001", role: "admin",
      adminRole: "Admin", sessionType: "admin", sessionVersion: 0 });
    const main = await load("../src/lib/auth.ts").getVerifiedAdminFromToken(mainToken);
    for (const permission of ["applications", "payments", "certificates"]) {
      assert.equal(main.permissions[permission], true);
      await checkPortal(ADMIN_AUTH_COOKIE_NAME, mainToken, "/api/admin/" + permission, 200);
      await checkPortal(ADMIN_AUTH_COOKIE_NAME, adminToken, "/api/admin/" + permission, 401);
    }
    await checkPortal(STUDENT_ADMIN_AUTH_COOKIE_NAME, mainToken, "/api/student-admin/applications", 401);
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, mainToken, "/api/assessment/result", 401);
  });
  const training = ["dashboard", "tasks", "progress", "assessment?scope=weekly", "assessment/start", "assessment/submit",
    "assessment/answer", "assessment/result", "coding", "projects/upload", "placement"];
  await t.test("selection access cannot enter weekly training or either administration portal", async () => {
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/api/assessment/result", 200);
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/api/payment/status", 403);
    for (const path of training) await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/api/student/" + path, 401);
    await checkPortal(STUDENT_ADMIN_AUTH_COOKIE_NAME, session.token, "/api/student-admin/applications", 401);
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/student/assessment?scope=selection", 303);
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/assessment", 200);
    assert.equal((await login({ ...input, mode: "student-dashboard" })).success, false);
  });
  const headersPath = load.resolve("next/headers");
  const requestCookies = new NextRequest(origin, { headers: { cookie: STUDENT_AUTH_COOKIE_NAME + "=" + session.token } }).cookies;
  load(headersPath);
  load.cache[headersPath].exports = { ...load(headersPath), cookies: async () => requestCookies };
  const profile = load("../src/app/api/student/profile/route.ts").GET;
  await request(profile, "student/profile");
  const initial = await request(result, "assessment/result");
  assert.equal(initial.status, "not-started");
  assert.equal(initial.assessment.passingMarks, 36);
  const { attempt } = await request(start, "assessment/start", {}, 201);
  assert.equal(attempt.questions.length, 90);
  assert.doesNotMatch(JSON.stringify(attempt), /answerKey|correctOption/);
  assert.equal(Date.parse(attempt.deadline) - Date.parse(attempt.startedAt), 5400000);
  const attemptId = attempt.attemptId;
  const answers = attempt.questions.map(q => ({
    questionId: q.questionId, answer: q.options.find(o => o.text === "Choice A").id,
  }));
  await request(save, "student/assessment?scope=selection", { action: "save", attemptId, answers: answers.slice(0, 1) });
  const resumed = await request(start, "assessment/start", {});
  assert.equal(resumed.attempt.attemptId, attemptId);
  assert.equal(resumed.attempt.deadline, attempt.deadline);
  assert.deepEqual(resumed.attempt.answers, answers.slice(0, 1));
  await request(submit, "assessment/submit", { attemptId, answers }, 409);
  await request(save, "student/assessment?scope=selection", { action: "save", attemptId, answers });
  await request(submit, "assessment/submit", { attemptId, answers });
  await request(submit, "assessment/submit", { attemptId, answers });
  const final = await request(result, "assessment/result");
  assert.equal(final.result.passed, true);
  const updated = await Application.findById(app._id);
  assert.equal(updated.selectionAssessmentMarks, 90);
  assert.equal(+updated.applicantCredentialsExpiresAt, +student.credentialsExpiresAt);
  const again = await login(input);
  assert.ok(again.success, again.code);
  assert.equal(again.user.applicantNextPath, "/student/internships");
  const { recordVerifiedPayment, approveStudentOperations } = load("../src/services/student.service.ts");
  const { default: Payment, PAYMENT_PLAN_CONFIG, hasVerifiedPaymentEvidence } = load("../src/models/Payment.ts");
  const { getStudentOperationsModel, canStudentOperationsApprove } = load("../src/models/StudentOperations.ts");
  const planCode = "ONE_MONTH";
  assert.equal(PAYMENT_PLAN_CONFIG[planCode].amountInPaise, 49900);
  const catalog = await Internship.findOne({ domain }).lean();
  const internshipId = String(catalog._id);
  await Internship.collection.updateOne({ _id: catalog._id }, { $set: {
    planCode, duration: "1 Month", durationMonths: 1, durationDays: 30, price: 499, priceInPaise: 49900, currency: "INR",
    maxStudents: 100, enrolledStudents: 0, isActive: true, paymentRequired: true,
  } });
  const select = load("../src/app/api/student/internships/select/route.ts").POST;
  const catalogRoute = load("../src/app/api/student/internships/route.ts").GET;
  const plans = () => request(catalogRoute, "student/internships?include=plans");
  const choice = { internshipId, planCode, dateOfBirth: "2002-01-01" };
  await t.test("catalog rejects inconsistent, full and disabled plans without changing selection", async () => {
    for (const [field, bad, good] of [["durationDays", 31, 30], ["price", 1, 499], ["enrolledStudents", 100, 0], ["isSelectable", false, true]]) {
      await Internship.collection.updateOne({ _id: catalog._id }, { $set: { [field]: bad } });
      assert.deepEqual((await plans()).availablePlans, []);
      await request(select, "student/internships/select", choice, 409);
      assert.ok(!(await Student.findById(student._id)).internshipId);
      await Internship.collection.updateOne({ _id: catalog._id }, { $set: { [field]: good } });
    }
  });
  await Internship.collection.updateOne({ _id: catalog._id }, { $unset: { durationDays: 1 } });
  const planIds = new Map([[planCode, internshipId]]);
  for (const [code, months, price] of [["THREE_MONTHS", 3, 999], ["SIX_MONTHS", 6, 1699]]) {
    const { insertedId } = await Internship.collection.insertOne({
      title: domain, domain, assessmentDomain: domain, status: "active", isPublic: true, isSelectable: true,
      applicationRequired: true, assessmentRequired: true, maxStudents: 100, enrolledStudents: 0,
      isActive: true, paymentRequired: true, planCode: code, duration: months + " Months",
      durationMonths: months, durationDays: months * 30, price, priceInPaise: price * 100, currency: "INR",
    });
    planIds.set(code, String(insertedId));
  }
  await t.test("legacy duration label and canonical monetary evidence resolve to one real catalog ID", async () => {
    if (process.env.PROFILE_CATALOG === "1") {
      const publicRoute = load("../src/app/api/internships/route.ts").GET;
      const before = [], after = [];
      for (let round = 0; round < 7; round++) {
        const start = performance.now();
        await request(result, "assessment/result");
        await Promise.all([request(profile, "student/profile"), request(catalogRoute, "student/internships"),
          request(publicRoute, "internships")]);
        const middle = performance.now();
        await plans();
        before.push(middle - start);
        after.push(performance.now() - middle);
      }
      t.diagnostic("Page API median ms " + [before, after].map(values => values.sort((a,b) => a-b)[3].toFixed(1)).join(" -> "));
    }
    const startTime = performance.now();
    const summary = await plans();
    t.diagnostic("Authenticated catalog ms " + (performance.now() - startTime).toFixed(1));
    assert.equal(summary.availablePlans.length, 3);
    for (const item of summary.availablePlans) {
      assert.equal(item.internshipId, planIds.get(item.planCode));
      assert.equal(item.price * 100, PAYMENT_PLAN_CONFIG[item.planCode].amountInPaise);
      assert.equal(item.days, PAYMENT_PLAN_CONFIG[item.planCode].durationDays);
    }
    if (process.env.TEST_BROWSER === "1") fixtures.set("before", fixtures.get("/api/student/internships?include=plans"));
    await request(select, "student/internships/select", choice);
    const saved = await plans();
    assert.equal(saved.student.dateOfBirthRecorded, true);
    assert.equal(saved.eligibility.canContinuePayment, true);
    assert.equal(saved.internship.internshipId, internshipId);
    assert.equal((await Student.findById(student._id)).dateOfBirth.toISOString().slice(0, 10), choice.dateOfBirth);
    assert.equal((await Internship.findById(catalog._id).lean()).durationDays, undefined);
  });
  const selected = await request(profile, "student/profile");
  assert.equal((selected.student ?? selected.profile ?? selected).internshipPlanCode, planCode);
  const internships = load("../src/app/api/student/internships/route.ts").GET;
  const paymentStatus = load("../src/app/api/payment/status/route.ts").GET;
  const availability = await request(internships, "student/internships");
  assert.equal(availability.payment.canCreateOrder, true);
  const { canStudentStartCheckout } = load("../src/models/Student.ts");
  const selectable = await Student.findById(student._id).lean();
  assert.equal(canStudentStartCheckout(selectable), true);
  assert.equal(canStudentStartCheckout(selectable, new Date(+selectable.credentialsExpiresAt + 1)), false);
  assert.equal((await request(result, "assessment/result")).planFlow.retryPaymentAllowed, true);
  assert.equal((selected.student ?? selected.profile ?? selected).flow.checkoutAllowed, true);
  const status = await request(paymentStatus, "payment/status");
  assert.equal(status.checkoutAllowed, true, JSON.stringify(status));
  const resume = await login(input);
  assert.ok(resume.success, resume.code);
  assert.equal(resume.user.applicantNextPath, "/student/payment");
  const payment = { studentId: student.studentId, razorpayOrderId: "order_Test123456789", amount: 499, currency: "INR" };
  const capture = { ...payment, razorpayPaymentId: "pay_Test123456789" };
  const createOrder = load("../src/app/api/payment/create-order/route.ts").POST;
  const verifyPayment = load("../src/app/api/payment/verify/route.ts").POST;
  const history = new Map();
  const previous = new Map();
  let gatewayOrder;
  let gatewayPayment;
  let orders = 0;
  gateway.mock.mockImplementation(async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/v1/orders" && options.method === "POST") {
      orders++;
      const data = JSON.parse(options.body);
      assert.equal(data.amount, PAYMENT_PLAN_CONFIG[data.notes.internshipPlanCode].amountInPaise);
      gatewayOrder = { ...data, id: payment.razorpayOrderId, entity: "order", status: "created",
        amount_paid: 0, amount_due: data.amount, created_at: Math.floor(Date.now() / 1000), attempts: 0 };
      return Response.json(gatewayOrder);
    }
    const prior = previous.get(path.split("/")[3]);
    if (prior) return Response.json(path.endsWith("/payments") ? (history.get(prior.id) ?? { count: 0, items: [] }) : prior);
    if (path === "/v1/orders/" + payment.razorpayOrderId) return Response.json(gatewayOrder);
    if (path === "/v1/orders/" + payment.razorpayOrderId + "/payments") {
      return Response.json({ entity: "collection", count: gatewayPayment ? 1 : 0, items: gatewayPayment ? [gatewayPayment] : [] });
    }
    if (path === "/v1/payments/pay_LateCapture123") return Response.json(latePayment);
    if (path === "/v1/payments/" + capture.razorpayPaymentId) return Response.json(gatewayPayment);
    throw new Error("Unexpected gateway request");
  });
  // Gateway timestamps have second precision and must follow selection.
  await new Promise(resolve => setTimeout(resolve, 1010));
  const orderData = await request(createOrder, "payment/create-order", { internshipId, planCode });
  assert.equal(orderData.amountInPaise, 49900);
  if (process.env.TEST_BROWSER === "1") {
    const { checkEnrollmentPages } = await import("./enrollment.browser.mjs");
    await t.test("mobile and desktop enrollment with simulated checkout", () => checkEnrollmentPages(fixtures));
  }
  assert.equal((await request(paymentStatus, "payment/status")).canResumeCheckout, true);
  assert.equal((await request(internships, "student/internships")).payment.canResumeCheckout, true);
  const reused = await request(createOrder, "payment/create-order", { internshipId, planCode });
  assert.equal(reused.orderId, orderData.orderId);
  assert.equal(orders, 1);
  const cancel = load("../src/app/api/payment/cancel/route.ts").POST;
  const closed = await request(cancel, "payment/cancel", { orderId: payment.razorpayOrderId, mode: "retry", checkoutRevision: orderData.checkoutRevision });
  assert.equal(closed.selectionPreserved, true);
  assert.equal(closed.paymentVerified, false);
  assert.equal((await login(input)).user.applicantNextPath, "/student/payment");
  assert.equal((await request(internships, "student/internships")).payment.canCreateOrder, true);
  previous.set(payment.razorpayOrderId, gatewayOrder);
  payment.razorpayOrderId = capture.razorpayOrderId = "order_Retry123456";
  const retryOrder = await request(createOrder, "payment/create-order", { internshipId, planCode });
  Object.assign(gatewayOrder, { status: "attempted", attempts: 1 });
  gatewayPayment = { entity: "payment", id: "pay_Pending123456", order_id: retryOrder.orderId, status: "authorized",
    captured: false, method: "upi", amount: 49900, currency: "INR", amount_refunded: 0, created_at: Math.floor(Date.now() / 1000) };
  const retryInput = { orderId: retryOrder.orderId, checkoutRevision: retryOrder.checkoutRevision, mode: "retry" };
  await request(cancel, "payment/cancel", retryInput, 409);
  assert.equal(orders, 2);
  gatewayPayment.status = "failed";
  assert.equal((await request(cancel, "payment/cancel", retryInput)).selectionPreserved, true);
  history.set(retryOrder.orderId, { count: 1, items: [gatewayPayment] });
  previous.set(retryOrder.orderId, gatewayOrder);
  gatewayPayment = undefined;
  payment.razorpayOrderId = capture.razorpayOrderId = "order_AfterFailed123";
  let currentOrder = await request(createOrder, "payment/create-order", { internshipId, planCode });
  for (const [code, months, price] of [["THREE_MONTHS", 3, 999], ["SIX_MONTHS", 6, 1699], ["ONE_MONTH", 1, 499]]) {
    const release = await request(cancel, "payment/cancel", {
      orderId: currentOrder.orderId, checkoutRevision: currentOrder.checkoutRevision, mode: "release",
    });
    assert.equal(release.selectionReleased, true);
    previous.set(currentOrder.orderId, gatewayOrder);
    payment.razorpayOrderId = capture.razorpayOrderId = "order_ChangePlan" + months;
    const id = planIds.get(code);
    await request(select, "student/internships/select", { internshipId: id, planCode: code });
    await new Promise(resolve => setTimeout(resolve, 1010));
    currentOrder = await request(createOrder, "payment/create-order", { internshipId: id, planCode: code });
    assert.equal(currentOrder.amountInPaise, price * 100);
    assert.equal(+new Date(currentOrder.paymentRetryDeadlineAt), +student.credentialsExpiresAt);
  }
  const order = await Student.findById(student._id);
  assert.equal(order.loginEnabled, true);
  assert.equal((await recordVerifiedPayment(capture)).success, false);
  assert.equal(orders, 6);
  const now = Math.floor(Date.now() / 1000);
  gatewayPayment = { entity: "payment", id: capture.razorpayPaymentId, order_id: payment.razorpayOrderId, status: "captured",
    captured: true, method: "upi", amount: 49900, currency: "INR", amount_refunded: 0, created_at: now, captured_at: now };
  Object.assign(gatewayOrder, { status: "paid", amount_paid: 49900, amount_due: 0, attempts: 1 });
  const callback = { internshipId, planCode, razorpayOrderId: payment.razorpayOrderId, razorpayPaymentId: capture.razorpayPaymentId,
    razorpaySignature: createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(payment.razorpayOrderId + "|" + capture.razorpayPaymentId).digest("hex") };
  const { issueConfirmation, readConfirmation } = load("../src/lib/payment-confirmation.ts");
  const token = issueConfirmation(String(student._id), payment.razorpayOrderId);
  assert.equal(await readConfirmation(token), null);
  await request(verifyPayment, "payment/verify", { ...callback, razorpaySignature: "0".repeat(64) }, 400);
  await t.test("unverified checkout is absent from Student Admin review", async () => {
    const before = await reviewRequest("GET", adminToken);
    assert.equal(before.status, 200);
    assert.deepEqual(before.body.data.students, []);
    assert.ok([403, 404, 409, 422].includes((await reviewRequest("POST", adminToken)).status));
    assert.equal((await Student.findById(student._id)).dashboardLoginEnabled, false);
  });
  const recorded = await request(verifyPayment, "payment/verify", callback);
  assert.equal(recorded.paymentStatus, "paid");
  assert.equal(recorded.reviewReady, true);
  assert.equal(verificationCookie?.httpOnly, true);
  assert.equal(verificationCookie.path, "/payment-confirmation");
  assert.equal((await readConfirmation(verificationCookie.value))?.reviewReady, true);
  assert.ok(hasVerifiedPaymentEvidence(await Payment.findOne({ orderId: payment.razorpayOrderId }).lean()));
  process.env.RAZORPAY_WEBHOOK_SECRET = randomBytes(32).toString("hex");
  process.env.RAZORPAY_ACCOUNT_ID = "test_account";
  const webhook = load("../src/app/api/payment/webhook/route.ts").POST;
  const event = JSON.stringify({ event: "payment.captured", account_id: "test_account", created_at: now,
    payload: { payment: { entity: gatewayPayment }, order: { entity: gatewayOrder } } });
  async function notify(signature, expected) {
    const response = await webhook(new NextRequest(origin + "/api/payment/webhook", {
      method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": signature,
        "x-razorpay-event-id": "test-capture" }, body: event,
    }));
    const payload = await response.json();
    assert.equal(response.status, expected, JSON.stringify(payload));
    if (expected === 200) assert.ok(!payload.reconciliationRequired, JSON.stringify(payload));
  }
  await notify("0".repeat(64), 401);
  const signed = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(event).digest("hex");
  await t.test("duplicate capture recovers an incomplete review sync without restoring applicant access", async () => {
    await Student.collection.updateOne({ _id: student._id }, { $set: { operationsSyncStatus: "failed" } });
    assert.equal((await readConfirmation(token))?.reviewReady, false);
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/api/payment/status", 401);
    await notify(signed, 200);
    assert.equal((await readConfirmation(token))?.reviewReady, true);
    await notify(signed, 200);
  });
  const paid = await Student.findById(student._id);
  assert.equal(paid.loginEnabled, false);
  assert.equal((await readConfirmation(token))?.reviewReady, true);
  assert.equal(await readConfirmation(token.replace("order_", "order_Fake")), null);
  assert.equal(paid.applicantSessionVersion, 1);
  assert.equal(paid.dashboardLoginEnabled, false);
  assert.equal(+paid.credentialsExpiresAt, +student.credentialsExpiresAt);
  assert.equal((await Application.findById(app._id)).applicantAccessStatus, "closed");
  assert.equal((await login(input)).success, false);
  await request(result, "assessment/result", undefined, 401);
  await t.test("verified payment closes applicant sessions before permanent credentials exist", async () => {
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/api/payment/status", 401);
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/api/assessment/result", 401);
    await checkPortal(STUDENT_DASHBOARD_AUTH_COOKIE_NAME, session.token, "/api/student/dashboard", 401);
    await checkPortal(STUDENT_ADMIN_AUTH_COOKIE_NAME, adminToken, "/api/student-admin/applications", 200);
    await checkPortal(STUDENT_ADMIN_AUTH_COOKIE_NAME, adminToken, "/api/assessment/result", 401);
    assert.ok(!paid.dashboardStudentId);
    assert.equal(sent.filter(message => message.dashboardStudentId).length, 0);
  });
  const Operations = await getStudentOperationsModel();
  const mirror = await Operations.findOne({ studentId: student.studentId });
  assert.ok(canStudentOperationsApprove(mirror));
  assert.ok((await recordVerifiedPayment(capture)).success);
  assert.equal((await Student.findById(student._id)).applicantSessionVersion, 1);
  const decision = { studentId: student.studentId, actor: { id: String(student.adminApprovedBy), role: "admin" }, approved: true };
  assert.equal((await approveStudentOperations(decision)).success, false);
  assert.ok((await reviewRequest("POST", session.token)).status >= 400);
  const { enrollmentOverview, listAdmissions } = load("../src/services/admissions.service.ts");
  assert.equal((await listAdmissions({page:1,limit:10})).total, 1);
  assert.equal((await enrollmentOverview()).reviews[0].count, 1);
  async function adminRead(section, params="") {
    const path = "/api/student-admin/" + section;
    const response = await load("../src/app" + path + "/route.ts").GET(new NextRequest(origin + path + params, {
      headers: {origin, cookie: STUDENT_ADMIN_AUTH_COOKIE_NAME + "=" + adminToken},
    }));
    const payload = await response.json();
    assert.equal(response.status, 200, section + " " + payload.code);
    if (process.env.TEST_BROWSER === "1") fixtures.set(path,payload);
    return payload.data;
  }
  await t.test("viewer returns permissions only and admissions require matching ledger evidence", async () => {
    const viewer = await adminRead("dashboard", "?view=viewer");
    assert.deepEqual(Object.keys(viewer), ["viewer"]);
    assert.equal(viewer.viewer.sessionType, "student-admin");
    const unpaid = await Student.collection.insertOne({
      applicationStatus:"approved",adminApprovalStatus:"approved",studentOpsApprovalStatus:"pending",
      paymentStatus:"paid",paymentAmount:499,paymentCurrency:"INR",paymentVerifiedAt:issued,paymentCompletedAt:issued,
      razorpayOrderId:"order_NoLedger123456",razorpayPaymentId:"pay_NoLedger123456",internshipPlanCode:planCode
    });
    assert.ok(unpaid.insertedId);
    const overview = await adminRead("dashboard", "?view=enrollment");
    assert.deepEqual(overview.reviews,[{_id:"pending",count:1}]);
    assert.equal(overview.payments.length,1);
    assert.ok(overview.moduleStatistics.restricted.includes("tasksPendingReview"));
    assert.equal(overview.moduleStatistics.values.tasksPendingReview, null);
    const ordered = await adminRead("applications","?sort=oldest");
    assert.equal(ordered.students[0].applicantId, student.applicantId);
    assert.ok(Date.parse(ordered.students[0].applicationDate));
    assert.equal((await adminRead("applications","?limit=1")).total,1);
  });
  for (const q of ["domain=Unknown", "internshipPlanCode=SIX_MONTHS"]) assert.equal((await adminRead("applications","?"+q)).total,0);
  assert.equal((await adminRead("applications", "?search="+student.applicantId)).total,1);
  const queue = await reviewRequest("GET", adminToken);
  assert.equal(queue.status, 200, queue.body.code);
  assert.equal(queue.body.data.students[0]?.reviewEligibility.canApprove, true);
  const noInterns = await adminRead("students","?view=students");
  assert.equal(noInterns.students.length, 0);
  const approved = await Promise.all([reviewRequest("POST",adminToken), reviewRequest("POST",adminToken)]);
  const accepted = approved.find(item => [200,202].includes(item.status));
  assert.equal(approved.filter(item => [200,202].includes(item.status)).length,1,JSON.stringify(approved.map(item => [item.status,item.body.code])));
  assert.ok(approved.some(item => [409,422].includes(item.status)), JSON.stringify(approved.map(item=>item.body.code)));
  if (process.env.TEST_FAILED_DELIVERY === "1") {
    await t.test("undelivered credentials stay locked and retry preserves ID and term", async () => {
      const locked = await Student.findById(student._id);
      assert.equal(accepted.status,202);
      assert.equal(locked.dashboardLoginEnabled,false);
      assert.ok(locked.dashboardStudentId);
      const uncertain = process.env.TEST_UNCERTAIN === "1";
      assert.equal(locked.dashboardCredentialDispatch, uncertain ? "uncertain" : "failed");
      assert.equal((await adminRead("dashboard","?view=enrollment")).failures[0]?.count ?? 0,uncertain ? 0 : 1);
      const recovered = await reviewRequest("POST",adminToken,"regenerate-credentials");
      assert.equal(recovered.status,200,recovered.body.code);
      const restored = await Student.findById(student._id);
      assert.equal(restored.dashboardStudentId,locked.dashboardStudentId);
      assert.equal(String(restored.enrollmentId),String(locked.enrollmentId));
      assert.equal(+restored.internshipEndsAt,+locked.internshipEndsAt);
    });
  } else assert.equal(accepted.status,200,accepted.body.code);
  const intern = await Student.findById(student._id);
  assert.ok(intern.enrollmentId);
  assert.notEqual(intern.dashboardStudentId, student.applicantId);
  assert.equal(intern.dashboardLoginEnabled, true);
  assert.equal(intern.loginEnabled, false);
  assert.equal(+intern.internshipEndsAt - +intern.internshipStartedAt, 30 * 86400000);
  assert.equal((await Application.findById(app._id)).finalAccountStatus, "active");
  const directory = await adminRead("students","?view=students");
  assert.equal(directory.students.length,1);
  await t.test("permanent domain ID, enrollment totals and directory filters", async () => {
    assert.match(intern.dashboardStudentId,codingTest?/^CNT-FS-[0-9]{4}-[0-9]{4}$/:/^CNT-WD-[0-9]{4}-[0-9]{4}$/);
    assert.equal(directory.students[0].dashboardStudentId,intern.dashboardStudentId);
    assert.equal(directory.permissions.manageInternshipCoding, false);
    assert.equal(directory.permissions.manageInternshipAssessments, false);
    assert.equal((await adminRead("students","?domain=Unknown")).students.length,0);
    const stats = await adminRead("dashboard","?view=enrollment");
    assert.equal(stats.reviews[0]._id,"approved");
    assert.equal(stats.lifecycle[0]._id,"active");
    assert.equal(stats.paymentHistory[0].count,1);
    assert.equal(stats.enrollmentHistory[0].count,1);
    assert.equal(stats.enabled[0].count,1);
    assert.equal(stats.dispatched[0].count,1);
    assert.equal(stats.failures[0]?.count ?? 0,0);
    assert.equal(intern.dashboardCredentialDispatch,"accepted");
    assert.equal(directory.statistics.pendingDispatch,0);
    assert.equal(directory.statistics.enabledFlag,stats.enabled[0].count);
    const welcome = sent.find(message => message.dashboardStudentId === intern.dashboardStudentId);
    assert.equal(welcome.durationDays,30);
    assert.equal(+welcome.endsAt,+intern.internshipEndsAt);
    assert.equal(stats.domains[0]._id,domain);
    assert.equal(stats.plans[0]._id,planCode);
    assert.equal(stats.approvals[0].dashboardStudentId,intern.dashboardStudentId);
    await assert.rejects(Student.updateOne({_id:student._id},{$unset:{dashboardStudentId:1}}).exec(),/Permanent Intern ID/);
    await assert.rejects(Student.updateOne({_id:student._id},{$set:{dashboardStudentId:"CNT-WD-2026-8888"}}).exec(),/Permanent Intern ID/);
  });
  if (process.env.TEST_BROWSER === "1") {
    await adminRead("applications","?studentOpsApprovalStatus=approved");
    fixtures.set("approved", fixtures.get("/api/student-admin/applications"));
    fixtures.set("/api/student-admin/applications",queue.body);
    await adminRead("students","?view=students");
    const {checkEnrollmentPages} = await import("./enrollment.browser.mjs");
    await t.test("Student Admin enrollment screens on mobile and desktop", () => checkEnrollmentPages(fixtures, intern.dashboardStudentId));
  }
  const credentials = sent.find(message => message.dashboardStudentId);
  const access = await login({ mode: "student-dashboard", identifier: credentials.dashboardStudentId, password: credentials.password });
  assert.ok(access.success, access.code);
  await t.test("permanent credentials allow training only after enrollment and cannot restart selection", async () => {
    for (const path of training) await checkPortal(STUDENT_DASHBOARD_AUTH_COOKIE_NAME, access.token, "/api/student/" + path, 200);
    await checkPortal(STUDENT_DASHBOARD_AUTH_COOKIE_NAME, access.token, "/student/assessment", 200);
    await checkPortal(STUDENT_DASHBOARD_AUTH_COOKIE_NAME, access.token, "/assessment", 303);
    await checkPortal(STUDENT_AUTH_COOKIE_NAME, access.token, "/api/assessment/result", 401);
    await checkPortal(STUDENT_DASHBOARD_AUTH_COOKIE_NAME, access.token, "/api/payment/status", 401);
    await checkPortal(STUDENT_ADMIN_AUTH_COOKIE_NAME, access.token, "/api/student-admin/applications", 401);
    assert.equal((await login({ mode: "student", identifier: credentials.dashboardStudentId, password: credentials.password })).success, false);
    assert.equal((await login(input)).success, false);
  });
  await t.test("Daily Tasks transfers the published PDF to an enrolled student and locks approved code",async sub=>{
    const newPassword=randomBytes(16).toString("hex")+"Aa1!";
    const changed=await load("../src/services/student.service.ts").changeDashboardPassword({studentId:intern.studentId,newPassword});
    assert.ok(changed.success,changed.code);
    const current=await Student.findById(intern._id);
    const ops=await load("../src/models/StudentOperations.ts").getStudentOperationsModel();
    await ops.collection.updateOne({mainStudentId:String(intern._id)},{$set:{
      dashboardPasswordChangedAt:current.dashboardPasswordChangedAt,dashboardSessionVersion:current.dashboardSessionVersion,
      dashboardMustChangePassword:current.dashboardMustChangePassword}});
    let signed=createAccessToken({id:String(intern._id),identifier:intern.dashboardStudentId,role:"student",
      sessionType:"student-dashboard",sessionVersion:current.dashboardSessionVersion});
    await StudentAdmin.collection.updateOne({_id:reviewer.insertedId},{$set:{
      permissions:{...(await StudentAdmin.findById(reviewer.insertedId).lean()).permissions,settings:true,manageInternshipAssessments:true,evaluateInternshipAssessments:true,manageInternshipCoding:true,evaluateInternshipCoding:true,manageInternshipTasks:true,evaluateInternshipTasks:true,manageInternshipProjects:true,evaluateInternshipProjects:true}}});
    const db=ops.db;
    if(process.env.TEST_REPLICA_SET!=="1") db.name=process.env.STUDENT_MONGODB_DATABASE;
    if(process.env.TEST_REPLICA_SET!=="1"){
      load("../src/models/StudentTask.ts").getStudentTaskModel(db).createIndexes=async()=>[];
      load("../src/models/StudentSubmission.ts").getStudentSubmissionModel(db).createIndexes=async()=>[];
    }
    let moduleName="tasks";
    const invoke=async(admin,query="",body,method=body?"POST":"GET",status=200)=>{
      const path=(admin?"/api/student-admin/":"/api/student/")+moduleName+(admin&&moduleName==="assessments"?"/curriculum":"");
      const cookie=admin?STUDENT_ADMIN_AUTH_COOKIE_NAME+"="+adminToken:STUDENT_DASHBOARD_AUTH_COOKIE_NAME+"="+signed;
      const req=new NextRequest(origin+path+query,{method,headers:{origin,cookie,"content-type":"application/json","sec-fetch-site":"same-origin"},body:body?JSON.stringify(body):undefined});
      const gate=await proxy(req);
      assert.equal(gate.headers.get("x-middleware-next"),"1",path+" proxy "+gate.status);
      const res=await load("../src/app"+path+"/route.ts")[method](req);
      if(res.headers.get("content-type")==="application/pdf"){assert.equal(res.status,status);return Buffer.from(await res.arrayBuffer()).toString("base64")}
      const payload=await res.json();
      assert.equal(res.status,status,path+" "+payload.code+" "+payload.message);
      return payload.data;
    };
    if(process.env.TRAINING_TEST==="1"){
      moduleName="projects";
      await sub.test("Projects API responses match authenticated Admin and Student views",async()=>{
        const query=value=>({maxTimeMS(){return this},select(){return this},sort(){return this},skip(){return this},limit(){return this},lean(){return this},exec:async()=>value});
        const Project=await load("../src/models/StudentProject.ts").getStudentProjectModel(ops.db);
        const ProjectSubmission=await load("../src/models/StudentProjectSubmission.ts").getStudentProjectSubmissionModel(ops.db);
        const projectId="CN-PRJ-11111111-2222-3333-4444-555555555555";
        const row={projectId,projectType:"mini",scheduleScope:"shared",curriculumVersion:"domain-curriculum-v2",title:"Fixture project",description:"PDF-first project",instructions:"See the PDF",domain,domainKey:load("../src/models/StudentTask.ts").normalizeStudentTaskDomain(domain),planCode:"SIX_MONTHS",durationDays:180,unlockDay:7,dueDay:30,sequence:1,difficulty:"beginner",learningObjectives:[],deliverables:[],technologies:[],milestones:[],resources:[],evaluationRubric:[],maximumPoints:100,passingPoints:40,repositoryRequired:false,demoRequired:false,requiredForCompletion:true,allowResubmission:true,maximumAttempts:10,zipRequired:true,status:"published",publishedBy:String(reviewer.insertedId),publishedAt:new Date(Date.now()-1000),document:{storageId:"0123456789abcdef01234567",fileName:"project.pdf",sizeBytes:100,sha256:"a".repeat(64)},__v:0,updatedAt:new Date()};
        Project.find=()=>query([row]);
        Project.findOne=()=>query(row);
        Project.countDocuments=filter=>query(filter?.status?Number(filter.status===row.status):1);
        ProjectSubmission.find=()=>query([]);
        ProjectSubmission.countDocuments=()=>query(0);
        const overview=await invoke(true,"?view=overview");
        assert.equal(overview.projects.length,1);
        assert.equal(overview.projects[0].projectId,projectId);
        assert.equal(overview.permissions.manage,true);
        assert.deepEqual(Object.keys(overview.stats).sort(),["approved","drafts","pendingReviews","published","rejected","total"]);
        const library=await invoke(true,"?view=library");
        assert.equal(library.projects.length,1);
        const reviews=await invoke(true,"?view=submissions");
        assert.ok(Array.isArray(reviews.submissions));
        await Student.collection.updateOne({_id:intern._id},{$set:{projectCurriculum:"domain-curriculum-v2"}});
        const studentLibrary=await invoke(false,"?view=library");
        assert.equal(studentLibrary.projects.length,1);
        assert.equal(studentLibrary.projects[0].access.unlocked,false);
        assert.equal(studentLibrary.projects[0].document,null);
        await invoke(false,"?view=detail&projectId="+projectId,undefined,"GET",404);
        await invoke(true,"",{action:"create-project",projectType:"mini"},"POST",400);
      });
      moduleName="assessments";
      await sub.test("Five-day training schedule, recovery, scoring and ownership",async ctx=>{
        const {limits,windowFor,DAY}=load("../src/models/TrainingAssessment.ts");
        assert.deepEqual(Object.values(limits),[6,18,36]);
        for(const days of [30,90,180]){
          const end=new Date(+intern.internshipStartedAt+days*DAY);
          const expected=load("../src/models/Certificate.ts").getCertificateExpectedWeeklyAssessments;
          const plan=Object.keys(limits)[[30,90,180].indexOf(days)];
          assert.equal(expected(plan,intern.internshipStartedAt,end,"five-day"),days/5);
          assert.equal(expected(plan,intern.internshipStartedAt,end),Math.floor(days/7));
          assert.equal(+windowFor(intern.internshipStartedAt,end,days/5).opens,+end-DAY);
          assert.throws(()=>windowFor(intern.internshipStartedAt,end,days/5+1));
        }
        const questions=Array.from({length:30},(_,i)=>({prompt:"Question "+i,options:["red","blue","green","white"],correct:1}));
        const item={action:"save",domain,number:1,title:"Basics",questions};
        await invoke(true,"",{...item,questions:questions.slice(1)},"POST",400);
        await invoke(true,"",item);
        await invoke(true,"",item,"POST",409);
        await invoke(true,"",{action:"publish",domain,number:1,version:1});
        assert.equal((await invoke(true)).published,1);
        const before=signed;
        ctx.mock.timers.enable({apis:["Date"],now:Date.now()});
        const day=n=>{
          ctx.mock.timers.setTime(+intern.internshipStartedAt+(n-1)*DAY+30000);
          signed=createAccessToken({id:String(intern._id),identifier:intern.dashboardStudentId,role:"student",sessionType:"student-dashboard",sessionVersion:current.dashboardSessionVersion,expiresIn:3600});
        };
        try{
          day(4);
          const start={action:"start",number:1};
          await invoke(false,"",start,"POST",403);
          day(5);
          const exam=await invoke(false,"",start);
          assert.equal(exam.questions.length,30);
          assert.ok(!JSON.stringify(exam).includes("correct"));
          const save={action:"save",number:1,answers:Array(30).fill(1),revision:0};
          await invoke(false,"",save);
          await invoke(false,"",save,"POST",409);
          const resumed=await invoke(false,"",start);
          assert.equal(resumed.expires,exam.expires);
          assert.deepEqual(resumed.answers,save.answers);
          ctx.mock.timers.setTime(exam.expires+1);
          assert.equal((await invoke(false,"",start)).score,30);
          assert.equal((await invoke(false,"",{...save,action:"submit",answers:Array(30).fill(0)})).score,30);
          day(9);
          await invoke(false,"",{...start,number:2},"POST",403);
          day(10);
          await invoke(false,"",{...start,number:2},"POST",404);
          day(30);
          const result=await invoke(false);
          assert.equal(result.rows.length,6);
          assert.equal(result.rows[0].status,"completed");
        }finally{ctx.mock.timers.reset();signed=before}
      });
      moduleName="mentor";
      await sub.test("Mentor permissions, isolation, delivery and read receipts",async()=>{
        if(process.env.TEST_REPLICA_SET!=="1"){
          db.startSession=mongoose.connection.startSession;
          for(const key of ["mentor_conversations","mentor_messages"])db.db.collection(key).createIndex=async()=>{};
        }
        await invoke(true,"",undefined,"GET",403);
        await StudentAdmin.collection.updateOne({_id:reviewer.insertedId},{$set:{permissions:{...(await StudentAdmin.findById(reviewer.insertedId).lean()).permissions,manageMentorConnect:true}}});
        const msg={action:"send",text:"Help with coding",clientId:"0123456789abcdef"};
        await invoke(false,"?id=0123456789abcdef01234567",undefined,"GET",403);
        await invoke(false,"",{...msg,id:"0123456789abcdef01234567"},"POST",403);
        await invoke(false,"",msg);
        await invoke(false,"",msg);
        const inbox=await invoke(true);
        assert.equal(inbox.stats.unread,1);
        assert.equal(inbox.stats.total,1);
        assert.equal(inbox.stats.unreadConversations,1);
        assert.equal(inbox.rows[0].lastMessage,"Help with coding");
        assert.equal(inbox.rows[0].lastMessageAdmin,false);
        assert.equal((await invoke(true,"?filter=unread")).count,1);
        assert.equal((await invoke(true,"?filter=active")).count,1);
        assert.equal((await invoke(true,"?view=summary")).unread,1);
        const id=inbox.rows[0]._id;
        const adminChat=await invoke(true,"?id="+id);
        assert.equal(adminChat.messages.length,1);
        assert.equal(adminChat.mentor,"CyberNet Mentor");
        await invoke(true,"",{id,action:"read",seq:1});
        assert.equal((await invoke(true)).stats.unread,0);
        await invoke(true,"",{id,...msg,text:"Can you share the error?"});
        const studentChat=await invoke(false);
        assert.equal(studentChat.thread.studentUnread,1);
        assert.equal(studentChat.mentor,"CyberNet Mentor");
        assert.equal(studentChat.messages.at(-1).author,"CyberNet Mentor");
        await invoke(false,"",{action:"read",seq:1},"POST",409);
        await invoke(false,"",{action:"read",seq:2});
        assert.equal((await invoke(false)).thread.studentUnread,0);
        await invoke(true,"",{id,action:"resolve",seq:2});
        assert.equal((await invoke(true)).stats.resolved,1);
        await invoke(true,"",{id,action:"reopen",seq:2});
        const separateEnrollmentId=String(new mongoose.Types.ObjectId());
        await load("../src/models/Mentor.ts").postMessage({studentId:String(new mongoose.Types.ObjectId()),internId:"CNT-WD-2026-9999",enrollmentId:separateEnrollmentId,domain,plan:"ONE_MONTH",days:30,start:new Date(Date.now()-86400000),end:new Date(Date.now()+20*86400000),name:"Second Test Intern",avatar:null},"","Second Test Intern",{text:"Independent conversation",clientId:"abcdef0123456789"});
        const multiple=await invoke(true);
        assert.equal(multiple.stats.total,2);
        assert.equal(new Set(multiple.rows.map(row=>row._id)).size,2);
        await invoke(false,"?id="+separateEnrollmentId,undefined,"GET",403);
        const operation=await ops.findOne({mainStudentId:String(intern._id)}).lean();
        await ops.collection.updateOne({mainStudentId:String(intern._id)},{$set:{internshipEndsAt:new Date(Date.now()-86400000)}});
        const expiredRequest=new NextRequest(origin+"/api/student/mentor",{headers:{origin,cookie:STUDENT_DASHBOARD_AUTH_COOKIE_NAME+"="+signed,"sec-fetch-site":"same-origin"}});
        assert.ok([401,403].includes((await load("../src/app/api/student/mentor/route.ts").GET(expiredRequest)).status));
        await ops.collection.updateOne({mainStudentId:String(intern._id)},{$set:{internshipEndsAt:operation.internshipEndsAt}});
        await Student.collection.updateOne({_id:intern._id},{$set:{dashboardAccountLocked:true}});
        await ops.collection.updateOne({mainStudentId:String(intern._id)},{$set:{dashboardAccountLocked:true}});
        const suspendedRequest=new NextRequest(origin+"/api/student/mentor",{headers:{origin,cookie:STUDENT_DASHBOARD_AUTH_COOKIE_NAME+"="+signed,"sec-fetch-site":"same-origin"}});
        assert.ok([401,403].includes((await load("../src/app/api/student/mentor/route.ts").GET(suspendedRequest)).status));
        await Student.collection.updateOne({_id:intern._id},{$set:{dashboardAccountLocked:current.dashboardAccountLocked??false}});
        await ops.collection.updateOne({mainStudentId:String(intern._id)},{$set:{dashboardAccountLocked:operation.dashboardAccountLocked??false}});
        const revokedPermissions={...(await StudentAdmin.findById(reviewer.insertedId).lean()).permissions,manageMentorConnect:false};
        await StudentAdmin.collection.updateOne({_id:reviewer.insertedId},{$set:{permissions:revokedPermissions}});
        await invoke(true,"",undefined,"GET",403);
        await invoke(true,"",{id,action:"read",seq:2},"POST",403);
      });
      moduleName="placement";
      await invoke(false,"",undefined,"GET",403);
      await invoke(false,"?view=detail&id=CN-INT-01234567-1234-5678-9123-012345678901",undefined,"GET",403);
      moduleName="tasks";
    }
    const instructions=await load("pdf-lib").PDFDocument.create();
    instructions.addPage().drawText("Build a responsive navigation menu.");
    instructions.addPage().drawText("Second page");
    const pdfUpload={fileName:"instructions.pdf",contentBase64:await instructions.saveAsBase64()};
    const invalidPdf={...pdfUpload,contentBase64:Buffer.from("%PDF-1.5\nnot a document\n%%EOF").toString("base64")};
    const task={domain,workspaceMode:"frontend",dayNumber:1};
    await invoke(true,"",{action:"create-task",task,pdfUpload:invalidPdf},"POST",400);
    const draft=(await invoke(true,"",{action:"create-task",task,pdfUpload},"POST",201)).task;
    const taskId=draft.taskId;
    const replacement=(await invoke(true,"",{action:"update-task",taskId,expectedVersion:draft.version,task:{title:"New instructions"},pdfUpload},"PATCH")).task;
    await invoke(true,"",{action:"publish-task",taskId,expectedVersion:replacement.version},"PATCH");
    assert.equal((await invoke(false,"?view=pdf&taskId="+taskId)).pdf.contentBase64,pdfUpload.contentBase64);

    const code={html:"<nav>Courses</nav>",css:"nav{color:blue}",javascript:"console.log(1)"};
    const submit=()=>({action:"submit-task",taskId,idempotencyKey:randomBytes(16).toString("hex"),code});
    const {submissionId}=(await invoke(false,"",submit())).submission;
    const pending=(await invoke(true,"?submissionId="+submissionId)).submission;
    assert.equal(pending.status,"submitted");
    assert.deepEqual(pending.attempts[0].content.code,code);
    await invoke(true,"",{action:"review-submission",reviewAction:"approve",submissionId,expectedVersion:pending.version,feedback:"Navigation verified."},"PATCH");
    assert.equal((await invoke(false,"?taskId="+taskId)).submission.status,"approved");
    await invoke(false,"",submit(),"POST",409);
    if(!codingTest)return;
    const alternate="Java Development";
    await Internship.collection.insertOne({domain:alternate,planCode:"ONE_MONTH",durationMonths:1,duration:"1 Month",price:499,priceInPaise:49900,currency:"INR",status:"active"});
    await sub.test("Private task PDFs reject a future day and a different domain",async()=>{
      for(const slot of [{domain,dayNumber:2},{domain:alternate,dayNumber:1}]){
        const extra=(await invoke(true,"",{action:"create-task",task:{...task,...slot},pdfUpload},"POST",201)).task;
        await invoke(true,"",{action:"publish-task",taskId:extra.taskId,expectedVersion:extra.version},"PATCH");
        await invoke(false,"?view=pdf&taskId="+extra.taskId,undefined,"GET",404);
      }
    });
    moduleName="coding";
    const Questions=await load("../src/models/CodingQuestion.ts").getCodingQuestionModel();
    const Solutions=await load("../src/models/CodingSubmission.ts").getCodingSubmissionModel();
    if(process.env.TEST_REPLICA_SET!=="1"){
      Questions.createIndexes=async()=>[];
      Questions.collection.createIndex=async()=>"uniq_shared_coding_slot";
      Solutions.collection.indexes=async()=>Solutions.schema.indexes().map(([key,options])=>({key,...options}));
      Solutions.db.startSession=mongoose.connection.startSession;
    }else await Solutions.createIndexes();
    const catalog=await invoke(true);
    assert.ok(catalog.domains.some(item=>item.name===domain));
    const question={track:domain,dayNumber:1,language:"JavaScript"};
    await invoke(true,"",{action:"create-question",question,pdfUpload:invalidPdf},"POST",422);
    const challenge=(await invoke(true,"",{action:"create-question",question,pdfUpload},"POST",201)).question;
    assert.equal(challenge.title,"instructions");
    const id=challenge.id;
    assert.equal(await invoke(true,"?view=pdf&id="+id),pdfUpload.contentBase64);
    await invoke(false,"?view=pdf&questionId="+id,undefined,"GET",404);
    const edited=(await invoke(true,"",{action:"update-question",id,question,pdfUpload,expectedVersion:challenge.version},"PATCH")).question;
    await invoke(true,"",{action:"publish-question",id,expectedVersion:edited.version},"PATCH");
    await invoke(true,"",{action:"create-question",question,pdfUpload},"POST",409);
    assert.equal(await invoke(false,"?view=pdf&questionId="+id),pdfUpload.contentBase64);
    const solution={questionId:id,language:question.language,sourceCode:"console.log(42)"};
    const detail=await invoke(false,"?questionId="+id);
    const codingDraft={action:"save-draft",questionId:id,sourceCode:solution.sourceCode,input:"42",version:detail.question.version,revision:0,attemptNumber:0};
    assert.equal((await invoke(false,"",codingDraft)).revision,1);
    assert.equal((await invoke(false,"?questionId="+id)).draft.sourceCode,solution.sourceCode);
    if(process.env.CODING_BROWSER==="1") await sub.test("Coding PDF and isolated browser execution",async()=>{
      await (await import("./coding.browser.mjs")).checkCoding({id,invoke,domain,pdfUpload});
    });
    const run=await invoke(false,"",{...solution,action:"run-code",input:""});
    assert.equal(run.executionPerformed,false);
    const saved=await invoke(false,"",{...solution,action:"submit-code",idempotencyKey:randomBytes(16).toString("hex")},"POST",201);
    const answer=(await invoke(true,"?view=submissions&id="+saved.submission._id)).submission;
    assert.equal(answer.hasPdf,true);
    assert.equal(answer.sourceCode,solution.sourceCode);
    await invoke(true,"",{action:"review-submission",decision:"approved",id:answer._id,reason:"Correct output."},"PATCH");
    await invoke(false,"",codingDraft,"POST",409);
    await sub.test("Coding PDF visibility respects the plan, day and domain",async()=>{
      for(const slot of [{...question,dayNumber:2},{track:alternate,dayNumber:1,language:"Java"}]){
        const other=(await invoke(true,"",{action:"create-question",question:slot,pdfUpload},"POST",201)).question;
        await invoke(true,"",{action:"publish-question",id:other.id,expectedVersion:other.version},"PATCH");
        await invoke(false,"?view=pdf&questionId="+other.id,undefined,"GET",404);
      }
      await invoke(true,"",{action:"create-question",question:{track:alternate,dayNumber:31,language:"Java"},pdfUpload},"POST",422);
    });
  });
  const repeat = await approveStudentOperations(review);
  if (repeat.success) assert.equal(repeat.data.dashboardStudentId, intern.dashboardStudentId);
  assert.equal(sent.filter(message => message.dashboardStudentId).length, 1);

  // A superseded order later captured at the gateway must never grant a second enrollment.
  const lateOrder = previous.get(orderData.orderId);
  const latePayment = { ...gatewayPayment, id: "pay_LateCapture123", order_id: lateOrder.id };
  Object.assign(lateOrder, { status: "paid", amount_paid: 49900, amount_due: 0, attempts: 1 });
  history.set(lateOrder.id, { count: 1, items: [latePayment] });
  const lateEvent = JSON.stringify({ event: "payment.captured", account_id: "test_account", created_at: now,
    payload: { payment: { entity: latePayment }, order: { entity: lateOrder } } });
  const lateResponse = await webhook(new NextRequest(origin + "/api/payment/webhook", {
    method: "POST", headers: { "content-type": "application/json", "x-razorpay-event-id": "late-capture",
      "x-razorpay-signature": createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(lateEvent).digest("hex") },
    body: lateEvent,
  }));
  const lateResult = await lateResponse.json();
  assert.equal(lateResult.reconciliationRequired, true, JSON.stringify(lateResult));
  assert.equal((await Student.findById(student._id)).dashboardStudentId, intern.dashboardStudentId);

  const second = { ...form, email: "timeout@example.org", phone: "+919876543211" };
  assert.ok((await post(apply, second)).ok);
  assert.equal((await post(verify, { email: second.email, otp })).status, 201);
  const pendingApp = await Application.findOne({ email: second.email });
  assert.ok((await approveApplication({ ...approval, applicationId: pendingApp.applicationId })).success);
  const issuedMail = sent.find(message => message.studentEmail === second.email);
  const timeoutLogin = { mode: "student", identifier: issuedMail.studentId, password: issuedMail.password };
  session = await login(timeoutLogin);
  assert.ok(session.success);
  const timed = (await request(start, "assessment/start", {}, 201)).attempt;
  const auto = { attemptId: timed.attemptId, autoSubmitted: true, answers: [] };
  await request(submit, "assessment/submit", auto, 409);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(timed.deadline) + 1000 });
  session = await login(timeoutLogin);
  assert.ok(session.success, session.code);
  await request(submit, "assessment/submit", auto);
  const failed = await request(result, "assessment/result");
  assert.equal(failed.result.passed, false);
  assert.equal(failed.planFlow.selectionAllowed, false);
  assert.equal(failed.planFlow.checkoutAllowed, false);
  await request(start, "assessment/start", {}, 409);
  await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/api/student/internships?include=plans", 403);
  assert.equal(await readConfirmation(token), null);
  t.mock.timers.tick(72 * 3600000);
  assert.equal((await login(timeoutLogin)).success, false);
  await checkPortal(STUDENT_AUTH_COOKIE_NAME, session.token, "/api/payment/create-order", 401);
  await request(result, "assessment/result", undefined, 401);
});
