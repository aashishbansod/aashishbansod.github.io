import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";

const load = createRequire(import.meta.url);

export async function checkProjectsBrowser() {
  const { build } = load("esbuild");
  const { chromium } = load("playwright-core");
  const source = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import Admin from "./src/app/student-admin/projects/page";
      import Student from "./src/app/student/projects/page";
      createRoot(document.getElementById("root")).render(location.pathname.startsWith("/student-admin") ? <Admin/> : <Student/>);
    ` },
    bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "next-link", setup(b) { b.onResolve({ filter: /^next\/link$/ }, a => ({ path: a.path, namespace: "mock-next" })); b.onLoad({ filter: /.*/, namespace: "mock-next" }, () => ({ loader: "tsx", resolveDir: process.cwd(), contents: 'export default function Link({href,children,...p}){return <a href={href} {...p}>{children}</a>}' })); } }],
  });
  const app = source.outputFiles[0].text;
  const css = await load("postcss")([load("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css"), { from: "src/app/globals.css" });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  const id = "CN-PRJ-11111111-2222-3333-4444-555555555555";
  const plan = { code: "ONE_MONTH", name: "1 month", durationDays: 30, amount: 499, currency: "INR" };
  const domain = { name: "Web Development", key: "web-development", eligiblePlanCodes: ["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"] };
  const project = { projectId: id, version: 1, projectType: "mini", scheduleScope: "shared", title: "Portfolio Website", description: "Unlocks on Day 7.", instructions: "", domain: domain.name, planCode: "SIX_MONTHS", durationDays: 180, unlockDay: 7, dueDay: 30, sequence: 1, difficulty: "beginner", learningObjectives: [], deliverables: [], technologies: [], milestones: [], resources: [], evaluationRubric: [], maximumPoints: 100, passingPoints: 40, repositoryRequired: false, demoRequired: false, requiredForCompletion: true, allowResubmission: true, maximumAttempts: 10, zipRequired: true, status: "published", updatedAt: new Date().toISOString() };
  const adminData = { projects: [project], submissions: [], pagination: { page: 1, total: 1, totalPages: 1 }, domains: [domain], plans: [plan, { code: "THREE_MONTHS", name: "3 months", durationDays: 90, amount: 999, currency: "INR" }, { code: "SIX_MONTHS", name: "6 months", durationDays: 180, amount: 1699, currency: "INR" }], permissions: { manage: true, evaluate: true, publish: true, archive: true }, capabilities: { privateArchiveUpload: true, malwareScanConfigured: false }, stats: { total: 1, published: 1, drafts: 0, pendingReviews: 0, approved: 0, rejected: 0 } };
  const studentData = { projects: [{ ...project, document: null, access: { canSubmit: false, unlocked: false, dueAt: new Date(Date.now() + 29 * 86400000).toISOString() } }], submissions: [], total: 1, page: 1, totalPages: 1, currentDay: 1, durationDays: 30, planCode: "ONE_MONTH", plan, capabilities: { sharedCurriculum: true, manualReview: true, requiresVerifiedUpload: true, malwareScanConfigured: false, automaticCertificateApproval: false, automaticCompletion: false, maximumArchiveBytes: 52428800, maximumAttempts: 10 } };
  try {
    for (const width of [1280, 390]) {
      for (const path of ["/student-admin/projects", "/student/projects"]) {
        const page = await browser.newPage({ viewport: { width, height: 850 } });
        page.setDefaultTimeout(12000);
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", async route => {
          const req = route.request(), url = new URL(req.url());
          if (url.origin !== "http://localhost:3000") return route.abort();
          if (url.pathname.startsWith("/api/")) {
            const admin = url.pathname === "/api/student-admin/projects";
            const submissionsView = admin && url.searchParams.get("view") === "submissions";
            return route.fulfill({ json: { success: true, data: admin ? { ...adminData, ...(submissionsView ? { projects: [], submissions: [], pagination: { ...adminData.pagination, total: 0, totalPages: 0 } } : {}) } : studentData, now: Date.now() } });
          }
          return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width"><style>' + css.css + '</style><div id="root"></div><script src="/bundle.js"></script>' });
        });
        await page.route("**/bundle.js", route => route.fulfill({ contentType: "application/javascript", body: app }));
        await page.goto("http://localhost:3000" + path);
        if (path === "/student-admin/projects") {
          await page.getByRole("heading", { name: "Projects" }).waitFor();
          await page.getByRole("button", { name: "Library", exact: true }).click();
          await page.getByText("Portfolio Website", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Submissions", exact: true }).click();
          await page.getByText("No projects or submissions match these filters.").waitFor();
          await page.getByRole("button", { name: "Overview", exact: true }).click();
          await page.screenshot({ path: `artifacts/projects-admin-${width}.png`, fullPage: true });
        } else {
          await page.getByRole("heading", { name: "Internship Projects" }).waitFor();
          await page.getByText("Portfolio Website", { exact: true }).waitFor();
          const locked = page.getByRole("button", { name: "Locked until Day 7" });
          assert.equal(await locked.isDisabled(), true);
          await page.getByRole("button", { name: "My submissions", exact: true }).click();
          await page.getByText("No project submissions yet.").waitFor();
          await page.getByRole("button", { name: "Project library", exact: true }).click();
          await page.getByText("Portfolio Website", { exact: true }).waitFor();
          await page.screenshot({ path: `artifacts/projects-student-${width}.png`, fullPage: true });
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${path} horizontal overflow at ${width}px`);
        await page.close();
      }
    }
  } finally { await browser.close(); }
  assert.deepEqual(errors, []);
}
