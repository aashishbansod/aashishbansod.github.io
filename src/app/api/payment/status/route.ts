import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import connectDB from "@/lib/db";
import Student, { canStudentRetryPayment, canStudentStartCheckout, canStudentUseCheckout, hasStudentMainAdminApproval, getStudentApplicantStage } from "@/models/Student";
import { STUDENT_AUTH_COOKIE_NAME, getVerifiedApplicantStatusFromToken } from "@/lib/auth";
import { getPaymentStatus } from "@/services/payment.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

function response(body: Record<string, unknown>, status: number, requestId: string) {
  return NextResponse.json({ ...body, requestId }, { status, headers: {
    "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    Pragma: "no-cache", Expires: "0", Vary: "Cookie, Origin, Sec-Fetch-Site",
    "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin",
    "X-Request-Id": requestId,
  } });
}

export async function GET(request: NextRequest) {
  const requestId = randomUUID();
  const fail = (code: string, message: string, status: number) => response({ success: false, code, message, retryPaymentAllowed: false, checkoutAllowed: false }, status, requestId);
  try {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if ((origin && origin !== url.origin) || (site && site !== "same-origin" && site !== "none")) return fail("UNTRUSTED_ORIGIN", "A same-origin request is required.", 403);
    if (url.search) return fail("UNSUPPORTED_QUERY", "Payment status does not accept query parameters.", 400);
    const cookies = request.cookies.getAll(STUDENT_AUTH_COOKIE_NAME);
    const token = cookies.length === 1 ? cookies[0].value : "";
    if (!token || token.length > 8192) return fail("INVALID_SESSION", "Please sign in again.", 401);
    const user = await getVerifiedApplicantStatusFromToken(token);
    if (!user || !/^[a-f0-9]{24}$/i.test(user.id)) return fail("INVALID_SESSION", "Please sign in again.", 401);
    await connectDB();
    const student = await Student.findById(user.id).maxTimeMS(8000).lean().exec();
    if (!student || !student.studentId) return fail("STUDENT_NOT_FOUND", "Student account was not found.", 404);
    if (!hasStudentMainAdminApproval(student) || student.emailVerified !== true || student.accountLocked === true || (student.lockedUntil && student.lockedUntil.getTime() > Date.now())) return fail("ACCOUNT_REVIEW_REQUIRED", "Your account requires administrative review.", 403);
    const result = await getPaymentStatus(student.studentId);
    if (!result.success) return fail("PAYMENT_STATUS_UNAVAILABLE", "Payment status is temporarily unavailable. Do not make another payment until status is confirmed.", 503);
    const latest = await Student.findById(user.id).maxTimeMS(8000).lean().exec();
    if (!latest || latest.studentId !== student.studentId || !hasStudentMainAdminApproval(latest) || latest.emailVerified !== true || latest.accountLocked === true || (latest.lockedUntil && latest.lockedUntil.getTime() > Date.now())) return fail("ACCOUNT_REVIEW_REQUIRED", "Your account requires administrative review.", 403);
    if (String(latest.updatedAt) !== String(student.updatedAt) || latest.checkoutRevision !== student.checkoutRevision || latest.razorpayOrderId !== student.razorpayOrderId || latest.paymentStatus !== student.paymentStatus) return fail("PAYMENT_STATE_CHANGED", "Payment status changed. Refresh before continuing.", 409);
    const now = new Date();
    const data = result.data;
    const verified = data.paymentVerified === true;
    const reconciliationRequired = data.paymentStatus === "reconciliation-required" || latest.paymentReconciliationRequired === true || (!verified && (latest.paymentStatus === "paid" || Boolean(latest.razorpayPaymentId) || ["authorized", "captured"].includes(latest.paymentGatewayPaymentStatus ?? "")));
    const remaining = data.paymentRetryDeadlineAt ? Math.max(0, Math.ceil((Date.parse(data.paymentRetryDeadlineAt) - now.getTime()) / 1000)) : 0;
    const eligible = !verified && !reconciliationRequired && remaining > 0 && latest.paymentStatus !== "refunded";
    const hasOrder = Boolean(latest.razorpayOrderId || latest.paymentAttemptGroupId);
    const retry = eligible && !hasOrder && canStudentRetryPayment(latest, now);
    const resume = eligible && hasOrder && canStudentUseCheckout(latest, now) && !data.checkoutExpired;
    const checkoutAllowed = (retry && canStudentStartCheckout(latest, now)) || resume;
    const stage = reconciliationRequired ? "verification" : verified ? latest.studentOpsApprovalStatus === "approved" ? "approved" : latest.studentOpsApprovalStatus === "rejected" ? "blocked" : "review" : getStudentApplicantStage(latest, now);
    return response({ success: true, code: "PAYMENT_STATUS_FETCHED", message: "Payment status fetched successfully.", data: {
      ...data, paymentVerified: verified, serverTime: now.toISOString(), stage,
      checkoutRevision: latest.checkoutRevision ?? 0,
      checkoutLifecycleStatus: latest.checkoutLifecycleStatus ?? "none",
      paymentRetryRemainingSeconds: remaining, paymentRetryWindowExpired: remaining <= 0,
      reconciliationRequired, retryPaymentAllowed: retry && canStudentStartCheckout(latest, now),
      canSelectAnotherPlan: retry, checkoutAllowed, canResumeCheckout: resume,
      checkoutReleaseRequired: eligible && hasOrder && !resume,
      reviewPending: verified && latest.studentOpsApprovalStatus === "pending",
      dashboardLoginEnabled: verified && data.dashboardLoginEnabled === true,
      gatewayOrderCancelled: false, gatewayStatusLiveChecked: false,
      refreshStatusRequired: reconciliationRequired || (hasOrder && !verified && !resume),
    } }, 200, requestId);
  } catch (error) {
    console.error("[PAYMENT_STATUS]", { requestId, errorName: error instanceof Error ? error.name : "UnknownError" });
    return fail("PAYMENT_STATUS_INTERNAL_ERROR", "Unable to confirm payment status. Please refresh before paying again.", 500);
  }
}
