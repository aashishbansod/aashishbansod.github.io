import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApplicationOtpEmail } from "../src/lib/application-otp-email";

test("application OTP email is compact, branded, escaped and verification-only", () => {
  const message = buildApplicationOtpEmail("Asha<script>alert(1)</script> Bansod", "042731", 10);

  assert.equal(message.subject, "CyberNet Careers | Verify Your Email");
  assert.match(message.html, /Your secure email verification code is valid for 10 minutes\./);
  assert.match(message.html, /<title>Verify Your Email \| CyberNet Careers<\/title>/);
  assert.match(message.html, /Hello Asha&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(message.html, /<script>alert/);
  assert.match(message.html, /https:\/\/www\.cncareers\.me\/logos\/CompanyLogo\.png/);
  assert.equal((message.html.match(/<td width="48" height="56"/g) ?? []).length, 6);
  const digits = [...message.html.matchAll(/<td width="48" height="56"[^>]*>([\s\S]*?)<\/td>/g)]
    .map(([, value]) => value.replace(/<[^>]*>/g, "").trim())
    .join("");
  assert.equal(digits, "042731");
  assert.match(message.html, /This code is valid for <strong[^>]*>10 minutes/);
  assert.match(message.html, /Security reminder/);
  assert.match(message.html, /CyberNet Careers Team/);
  assert.match(message.html, /www\.cncareers\.me/);
  assert.match(message.html, new RegExp(`&copy; ${new Date().getFullYear()} CyberNet Careers`));
  assert.match(message.text, /042731/);
  assert.match(message.text, /valid for 10 minutes/);
  assert.doesNotMatch(`${message.text}\n${message.html}`, /payment|razorpay|gst|plan selection|assessment credentials|dashboard credentials|certificate|internship domain|discount/i);
});

test("application OTP email rejects malformed codes and expiry values", () => {
  assert.throws(() => buildApplicationOtpEmail("Asha", "12345", 10), /six digits/);
  assert.throws(() => buildApplicationOtpEmail("Asha", "123456", 0), /expiry/);
  assert.throws(() => buildApplicationOtpEmail("Asha", "123456", 61), /expiry/);
});
