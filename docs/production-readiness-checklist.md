# CyberNet Careers production readiness checklist

Status values reflect evidence gathered on 2027-01-01. `VERIFIED` means the stated local check passed; it does not imply live integration where a row is marked otherwise.

## Application and enrollment journey

- [x] Canonical plan definitions and pricing are covered by regression tests: 30 days/₹499, 90 days/₹999, 180 days/₹1,699.
- [x] Existing test fixtures cover Main Admin approval, 72-hour applicant credential policy, assessment access, simulated capture, payment synchronization, Student Admin review and permanent dashboard identity.
- [x] Existing payment confirmation uses signed, short-lived, checkout-scoped access and authoritative ledger evidence.
- [x] Post-payment confirmation and Student Admin deadline UI changes build and lint successfully.
- [ ] Verify the complete journey using isolated MongoDB replica-set data.
- [ ] Verify Razorpay test-mode cancellation, retry, capture, webhook replay and reconciliation.
- [ ] Verify safe test-mail delivery, duplicate prevention and retry behavior.
- [ ] Verify the 90-minute selection expiry worker runs on schedule. The route exists, but `vercel.json` currently omits it.

## Administration, student portal and training

- [x] Student Admin enrollment review and student screens passed the fixture browser checks at mobile and desktop widths.
- [x] Student Admin Tasks proxy/session and permission fixture integration passed.
- [x] Daily Tasks plan-day and submission fixture tests passed.
- [x] Placement client lock and server fail-closed setting gate are present; fixture browser lock check passed.
- [ ] Verify Student Admin and Student Dashboard against real isolated records, including ownership, session expiry, progress and cross-module permission checks.
- [ ] Verify coding execution in supported runtimes, weekly assessment counts/schedules and all attendance/progress aggregates against persisted records.
- [ ] Verify Projects upload and submission against a running local scanner with clean PDF/ZIP and EICAR fixtures.

## Certificates and public verification

- [x] Certificate workflow policy tests and local browser fixture passed.
- [x] Public verification UI fixture passed; route includes a database-backed rate limiter and returns only an allowlisted response shape.
- [ ] Verify certificate PDF generation, integrity, scanner verdict, final Main Admin issuance, mail queue and revocation against isolated database/storage fixtures.
- [ ] Verify permanent Intern ID and Certificate ID lookup against real records and verify privacy/anti-enumeration behavior under real deployment headers.

## Security and deployment

- [x] Portal separation, session types, session version checks, same-origin mutation checks, and private/no-store headers are implemented in the proxy and route layer.
- [x] `npm ls --depth=0`, TypeScript, ESLint, test suite and production build passed.
- [x] `.env.local` remains ignored; `.env.example` is now explicitly unignored as a safe, blank template.
- [ ] Run npm advisory audit in a network-enabled environment; registry access was unavailable here.
- [ ] Confirm production Vercel environment values and cron history without printing secrets.
- [ ] Confirm the production scanner HTTPS endpoint and authenticated health/scan responses. Endpoint was unavailable during this audit; upload protection must remain fail-closed.
- [ ] Confirm hosting plan supports an assessment-expiry frequency appropriate to the 90-minute timer. Minute-level Vercel cron schedules require Pro/Enterprise; Hobby is once daily. See [Vercel Cron Jobs documentation](https://vercel.com/docs/schedules/cron-jobs).
- [ ] Do not onboard students until live test evidence is collected for payment, email, database, scanner and scheduled expiry.

## Release decision

**NO-GO for live student onboarding.** Local source checks and fixture tests pass, but core real integrations and the assessment expiry schedule remain unverified or unavailable. This checklist does not authorize commit, push, deployment, paid resources, production data changes or live payment/email activity.
