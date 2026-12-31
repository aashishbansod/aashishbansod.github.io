import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const load = createRequire(import.meta.url);

export async function checkPublicVerificationBrowser() {
  const { build } = load("esbuild");
  const { chromium } = load("playwright-core");
  const entry = resolve(process.cwd(), "tests", `.public-verification-browser-${process.pid}.tsx`);
  fs.writeFileSync(entry, `import { createRoot } from "react-dom/client"; import CertificatePage from "../src/app/certificate/page"; createRoot(document.getElementById("root")).render(<CertificatePage/>);`);
  let source;
  try {
    source = await build({ absWorkingDir: process.cwd(), tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } }, entryPoints: [entry], bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, plugins: [{ name: "workspace-alias", setup(buildContext) {
      buildContext.onResolve({ filter: /^@\/components\/home\/Navbar$/ }, () => ({ path: "test-navbar", namespace: "verification-test" }));
      buildContext.onResolve({ filter: /^@\// }, args => {
        const base = resolve(process.cwd(), "src", args.path.slice(2));
        const path = [".ts", ".tsx", ".js", ".jsx"].map(extension => `${base}${extension}`).find(candidate => fs.existsSync(candidate));
        return path ? { path } : { errors: [{ text: `Unable to resolve workspace source: ${args.path}` }] };
      });
      buildContext.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "verification-test" }));
      buildContext.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "next-navigation", namespace: "verification-test" }));
      buildContext.onLoad({ filter: /^next-link$/, namespace: "verification-test" }, () => ({ loader: "tsx", resolveDir: process.cwd(), contents: `import React from "react"; export default function Link({ href, children, ...props }) { return <a href={href} {...props}>{children}</a>; }` }));
      buildContext.onLoad({ filter: /^next-navigation$/, namespace: "verification-test" }, () => ({ loader: "js", contents: `export function usePathname() { return "/certificate"; }` }));
      buildContext.onLoad({ filter: /^test-navbar$/, namespace: "verification-test" }, () => ({ loader: "tsx", contents: `export default function Navbar() { return null; }` }));
    } }] });
  } finally {
    fs.rmSync(entry, { force: true });
  }
  const app = source.outputFiles[0].text;
  const css = await load("postcss")([load("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css"), { from: "src/app/globals.css" });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  const internId = "CNT-WEB-2026-000123";
  const certificateId = "CN-CERT-12345678-1234-1234-1234-123456789ABC";
  try {
    for (const width of [1280, 768, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(12000);
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== "http://localhost:3000") return route.abort();
        if (url.pathname.startsWith("/api/")) {
          if (url.pathname === "/api/internships/verify") return route.fulfill({ status: 200, json: { success: true, verified: true, valid: true, status: "active", credential: { studentName: "Test Student", internId, organization: "CyberNet Technology", internshipDomain: "Web Development", internshipDurationDays: 30, internshipPlanCode: "ONE_MONTH", internshipPlan: "1 Month", internshipMode: null, internshipStartDate: "2026-12-15T00:00:00.000Z", internshipEndDate: "2027-01-14T00:00:00.000Z", internshipStatus: "active", certificateId: null, certificateIssueDate: null, certificateStatus: "not-issued", verifiedAt: "2026-12-31T12:00:00.000Z", verificationReference: "verification-reference-123" } } });
          return route.fulfill({ status: 200, json: { success: true, valid: true, status: "issued", certificate: { certificateId, status: "issued", internshipPlanCode: "ONE_MONTH", internshipDurationDays: 30, certificateName: "Test Student", studentName: "Test Student", internId, internship: "Web Development", internshipStartedAt: "2026-01-01T00:00:00.000Z", internshipEndsAt: "2026-01-31T00:00:00.000Z", internshipCompletedAt: "2026-01-31T00:00:00.000Z", issueDate: "2026-02-01T00:00:00.000Z", expiryDate: null, verifiedAt: "2026-12-31T12:00:00.000Z", verificationReference: "verification-reference-456" } } });
        }
        return route.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width"><style>${css.css}</style><div id="root"></div><script src="/bundle.js"></script>` });
      });
      await page.route("**/bundle.js", route => route.fulfill({ contentType: "application/javascript", body: app }));
      await page.goto("http://localhost:3000/certificate");
      await page.getByRole("heading", { name: "Verify a CyberNet credential" }).waitFor();
      await page.getByRole("tab", { name: "Internship ID" }).click();
      await page.getByLabel("Permanent Intern ID").fill(internId);
      await page.getByRole("button", { name: "Verify Intern ID" }).click();
      await page.getByRole("heading", { name: "Permanent internship identity verified" }).waitFor();
      assert.equal(await page.getByText("active", { exact: true }).count() > 0, true);
      await page.getByRole("tab", { name: "Certificate ID" }).click();
      await page.getByLabel("Certificate ID").fill(certificateId);
      await page.getByRole("button", { name: "Verify Certificate" }).click();
      await page.getByRole("heading", { name: "Certificate is authentic" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Copy official link" }).count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `horizontal overflow at ${width}px`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(errors, []);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await checkPublicVerificationBrowser();
