# CyberNet Careers production audit

Audit date: 2027-01-01 (Asia/Kolkata)

## Scope and evidence

The repository inventory contains 378 files outside `node_modules`, `.next`, and `.git`: 89 API route files, 66 app pages, 33 Mongoose model files, and 24 service files. The inventory included `src/app`, API routes, shared components, services, models, libraries, hooks, types, public assets, certificate assets, scanner configuration, scripts, tests, project configuration, and Vercel configuration. High-risk authentication, payment, enrollment, assessment-expiry, public verification, Placement, certificate, scanner, deployment, and test paths received targeted review. This was not a line-by-line review of all 378 files, so broad UI and edge-case conclusions remain partial where no integration evidence exists.

The working tree already contained edits in the three student enrollment/payment UI files and five post-payment confirmation/review files. Those edits were preserved. This audit changed `.gitignore` and added these reports only. No production database was queried or modified, no real payment was initiated, no student email was sent, and no deployment was performed.

## Findings

### High — Selection assessment expiry worker is not scheduled

- **Affected files:** `src/app/api/cron/assessment-expiry/route.ts`, `vercel.json`
- **Root cause:** The authenticated, transactional expiry endpoint exists and finalizes due selection attempts, but `vercel.json` does not schedule it. If an applicant closes the assessment page at the deadline, server-side finalization and result delivery can wait until another request or manual invocation.
- **Verification:** The endpoint requires `CRON_SECRET`, selects only attempts whose server deadline has passed, validates Main Admin approval and attempt identity, and updates the attempt, Student, and Application in a transaction. The current Vercel cron list has certificate email, invitation email, and coding evaluation only.
- **Disposition:** Not changed. A frequent schedule suitable for a 90-minute assessment may require a Vercel plan that supports minute-level schedules. A daily schedule can delay results by many hours and does not meet the workflow target. Confirm the hosting plan and then schedule this worker at an operationally acceptable interval. Vercel currently documents once-daily cron limits for Hobby and minute-level intervals for Pro/Enterprise: [Cron Jobs documentation](https://vercel.com/docs/schedules/cron-jobs).

### High — Live verification dependencies are unavailable for this audit

- **Affected areas:** MongoDB replica-set integration, Razorpay, email, ClamAV scanner, Vercel scheduler.
- **Root cause/evidence:** Docker CLI is installed, but the Docker Engine pipe is unavailable. No local MongoDB listener was found and `mongodb-memory-server-core` is not installed. The local Razorpay key ID is configured in live mode, so payment tests were not started. The configured scanner hostname could not resolve/reach HTTPS. SMTP and Resend credentials are configured locally, but no safe mail sink was supplied and no real email was sent. The npm advisory endpoint could not be reached.
- **Disposition:** No secrets were printed. Production/test account state and records remain untouched. Do not treat the in-memory or simulated payment tests below as real database, gateway, email, or malware-scanner verification.

### Medium — Root environment example was excluded from version control

- **Affected file:** `.gitignore`
- **Root cause:** The blanket `.env*` ignore pattern also ignored the safe root `.env.example` template.
- **Fix:** Added the narrow `!.env.example` exception. `.env.local` remains ignored. The template itself contains blank secret values.
- **Verification:** `git check-ignore` now leaves `.env.example` visible while `.env.local` remains ignored. It is intentionally not force-added or committed.

### Medium — Security advisory audit is blocked by registry connectivity

- **Affected files:** `package.json`, `package-lock.json`
- **Evidence:** `npm ls --depth=0` completed without invalid or missing dependency reports. `npm audit --omit=dev` could not reach `registry.npmjs.org` and returned an endpoint error.
- **Disposition:** No dependency upgrades were attempted. Run the advisory audit in a network-enabled CI environment before release.

### Low — Test commands are not exposed as package scripts

- **Affected file:** `package.json`
- **Root cause:** Only `build`, `lint`, `start`, `dev`, and `typecheck` scripts are defined. Existing test suites require direct Node/tsx invocations and a Windows-only Node account-lookup workaround in this workspace.
- **Disposition:** Existing tests were run directly. No runner/config rewrite was made as part of the stabilization audit.

## Module readiness

| Module | Frontend | Backend | Database | Integration evidence | Production |
|---|---|---|---|---|---|
| Public application and OTP | PARTIAL | PARTIAL | BLOCKED | Fixture coverage only | BLOCKED |
| Main Admin approval and applicant credentials | PARTIAL | VERIFIED in fixture workflow | BLOCKED | Enrollment integration passed with memory store | BLOCKED |
| Selection assessment | PARTIAL | PARTIAL; expiry worker exists | BLOCKED | Workflow fixtures; no real replica set | BLOCKED pending expiry schedule |
| Internship plans and Razorpay | PARTIAL | PARTIAL; server verification present | BLOCKED | Simulated capture only | BLOCKED; live key configured locally, no test key used |
| Payment confirmation and enrollment handoff | VERIFIED in local UI/build | PARTIAL | BLOCKED | Memory-store integration only | BLOCKED |
| Student Admin Applications and Students | PARTIAL | PARTIAL | BLOCKED | Applications and enrollment fixtures | BLOCKED |
| Student Dashboard activation | PARTIAL | PARTIAL | BLOCKED | Enrollment fixture and browser suite | BLOCKED |
| Daily Tasks | VERIFIED by local fixture browser/integration | VERIFIED by fixture tests | BLOCKED | 6 integration checks and auth suite passed | BLOCKED pending real DB/scanner |
| Coding | PARTIAL | PARTIAL | BLOCKED | Unit and adjacent UI evidence only | BLOCKED |
| Weekly assessments | PARTIAL | PARTIAL | BLOCKED | Not end-to-end verified | BLOCKED |
| Projects and malware scanning | VERIFIED by fixture UI | PARTIAL; fail-closed scanner client exists | BLOCKED | Curriculum/scanner unit tests passed; live scanner unavailable | BLOCKED |
| Mentor Connect | VERIFIED by local fixture browser | PARTIAL | BLOCKED | Browser fixture passed | BLOCKED |
| Placement lock | VERIFIED in fixture/browser and server gate | VERIFIED fail-closed on missing setting | BLOCKED | Browser lock check passed | BLOCKED pending production setting inspection |
| Attendance and progress | PARTIAL | PARTIAL | BLOCKED | No real progress records inspected | BLOCKED |
| Certificates and public verification | VERIFIED by fixture browser/tests | PARTIAL | BLOCKED | Certificate policy tests and browser fixture passed | BLOCKED pending DB, storage, scanner, and mail |
| Email and scheduled jobs | PARTIAL | PARTIAL; authenticated cron handlers exist | BLOCKED | No real mail delivery | BLOCKED; assessment expiry schedule absent |
| Production scanner and infrastructure | PARTIAL configuration only | Fail-closed behavior covered by unit tests | N/A | Live health/EICAR unavailable | BLOCKED |

## Build and repository state

- TypeScript: PASS.
- ESLint: PASS; generated `.next` output is excluded.
- Production build: PASS with the installed Next.js 16.5.3 webpack build.
- `package-lock.json` is present; `npm ls --depth=0` is clean.
- `.env.local` is ignored; no environment values or secrets are included in this report.
- The user’s existing uncommitted enrollment/payment and post-payment changes remain in the working tree.

## Recommendation

**NO-GO for live student onboarding until the assessment expiry schedule is enabled on a suitable host, and MongoDB replica-set, Razorpay test-mode, safe email, and malware-scanner tests complete.** The local build and fixture regressions are useful evidence but do not establish a real end-to-end production journey.
