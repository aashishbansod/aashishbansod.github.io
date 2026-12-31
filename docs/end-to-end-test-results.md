# CyberNet Careers end-to-end test results

Run date: 2027-01-01 (Asia/Kolkata)

## Passing checks

| Check | Command or runner | Result | Evidence and limits |
|---|---|---:|---|
| TypeScript | `npm.cmd run typecheck` | PASS | `tsc --noEmit` completed successfully. |
| ESLint | `npm.cmd run lint` | PASS | Full project ESLint command completed successfully. |
| Production build | `npm.cmd run build -- --webpack` | PASS | Next.js 16.5.3 compiled, type-checked, generated 69 static pages and collected route traces. |
| Unit/regression suite | `node --conditions=react-server --require <temporary Node shim> --import tsx --test tests/*.test.ts` | PASS, 83/83 | Local unit and policy tests; no production DB/provider calls. |
| Enrollment integration | `node --conditions=react-server --require <temporary Node shim> --import tsx --test tests/enrollment.integration.mjs` | PASS, 12/12 | Uses `tests/memory-store.mjs`, mocked external fetch/mail, and simulated Razorpay capture. Not a real MongoDB or Razorpay test. |
| Enrollment browser integration | Same command with `TEST_BROWSER=1` | PASS, 14/14 | Microsoft Edge ran enrollment and Student Admin screen checks at mobile/desktop sizes. API data and checkout remained fixtures/simulations. |
| Daily Tasks integration | `node --conditions=react-server --require <temporary Node shim> --import tsx --test tests/daily-tasks.integration.mjs` | PASS, 6/6 | Memory store; day boundaries, draft conflict, duplicate handling and review behavior. |
| Student Admin Tasks auth | `node --conditions=react-server --require <temporary Node shim> --import tsx --test tests/tasks-auth.integration.mjs` | PASS, 3/3 | Uses the actual proxy/login-cookie and Tasks handlers with isolated in-memory records and a local HTTP test server. |
| Browser fixtures | Certificate, Mentor, Assessments/Placement lock, Projects, Public Verification runners | PASS, 5/5 runners | Microsoft Edge and local fixture data; not live database verification. |
| Dependency tree | `npm.cmd ls --depth=0` | PASS | No invalid or missing top-level dependency report. |

The temporary Node shim only supplied `os.userInfo()` in the test process because this Windows Node runtime otherwise failed startup with `uv_os_get_passwd returned ENOMEM`. It was stored under the OS temporary directory, not the repository. The browser/auth test process needed local filesystem and loopback access; under the default sandbox those attempts failed with access-denied errors. The approved test run then passed. No OS security settings were changed.

## Blocked or not performed

| Check | Status | Reason |
|---|---|---|
| MongoDB replica-set integration | BLOCKED | Docker Engine pipe unavailable; no local MongoDB listener; `mongodb-memory-server-core` absent. The existing integration store is an in-memory compatibility fixture. |
| Production database relationship/orphan audit | NOT PERFORMED | No production database query was authorized or needed; records were not read or changed. |
| Razorpay test payment, cancel, retry, capture, reconciliation | BLOCKED | Local Razorpay key ID is live-mode. No test-mode credentials were supplied; no real transaction was initiated. |
| Safe email delivery and retries | BLOCKED | No isolated mail sink configured. Local providers exist but real recipients were not contacted. |
| Local ClamAV health, clean PDF/ZIP, EICAR, downtime | BLOCKED | Docker Engine unavailable. Unit tests verify scanner contract and fail-closed behavior only. |
| Production scanner HTTPS/DNS | BLOCKED | `scanner.cncareers.me` could not be resolved/reached from this environment. No secret values were inspected or printed. |
| Full real journey through issued certificate and public verification | BLOCKED | Requires the real isolated replica set, test-mode Razorpay, safe mail provider, scanner and persisted fixture data. Current browser tests are fixture-driven. |
| `npm audit --omit=dev` | BLOCKED | Registry advisory endpoint request failed due network/service access. No `npm audit fix` or dependency changes were made. |
| Assessment expiry scheduled execution | BLOCKED | `/api/cron/assessment-expiry` is not present in `vercel.json`. Configure on a host/plan that supports a sufficiently frequent schedule; no paid resource was created. |

An earlier default-sandbox browser attempt and Tasks auth attempt failed before application assertions because esbuild could not traverse the restricted Windows workspace and the process could not bind/connect to its temporary localhost port. Those were not counted as code failures; the approved reruns passed.

## Test safety

- Test records were in-memory or browser fixtures; no production records were touched.
- Payment capture was simulated in tests; no gateway transaction occurred.
- Email calls were mocked or omitted; no real student email was sent.
- No test claimed real MongoDB, live Razorpay, production email, or production scanner verification.
