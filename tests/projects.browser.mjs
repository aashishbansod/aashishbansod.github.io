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
  const domain = { name: "Java Development", key: "java development", eligiblePlanCodes: ["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"] };
  const secondDomain = { name: "Full Stack Development", key: "full stack development", eligiblePlanCodes: ["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"] };
  const project = { projectId: id, version: 1, projectType: "mini", scheduleScope: "shared", title: "Portfolio Website", description: "Unlocks on Day 7.", instructions: "", domain: domain.name, planCode: "SIX_MONTHS", durationDays: 180, unlockDay: 7, dueDay: 30, sequence: 1, difficulty: "beginner", learningObjectives: [], deliverables: [], technologies: [], milestones: [], resources: [], evaluationRubric: [], maximumPoints: 100, passingPoints: 40, repositoryRequired: false, demoRequired: false, requiredForCompletion: true, allowResubmission: true, maximumAttempts: 10, zipRequired: true, status: "published", updatedAt: new Date().toISOString() };
  const adminData = { projects: [project], submissions: [], pagination: { page: 1, total: 1, totalPages: 1 }, domains: [domain, secondDomain], plans: [plan, { code: "THREE_MONTHS", name: "3 months", durationDays: 90, amount: 999, currency: "INR" }, { code: "SIX_MONTHS", name: "6 months", durationDays: 180, amount: 1699, currency: "INR" }], permissions: { manage: true, evaluate: true, publish: true, archive: true }, capabilities: { privateArchiveUpload: true, malwareScanConfigured: true }, stats: { total: 1, published: 1, drafts: 0, pendingReviews: 0, approved: 0, rejected: 0 } };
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
          await page.getByRole("combobox", { name: "Domain" }).selectOption(domain.name);
          await page.getByRole("button", { name: "Library", exact: true }).click();
          await page.getByText("Portfolio Website", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Submissions", exact: true }).click();
          await page.getByText("No projects or submissions match these filters.").waitFor();
          await page.getByRole("button", { name: "Overview", exact: true }).click();
          await page.screenshot({ path: `artifacts/projects-admin-${width}.png`, fullPage: true });
          await page.getByRole("button", { name: "Create project", exact: true }).first().click();
          const choices = await page.getByLabel("Main Admin domain").locator("option").allTextContents();
          assert.ok(choices.includes("Java Development"));
          assert.ok(choices.includes("Full Stack Development"));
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

export async function checkProjectsLiveWorkflowBrowser() {
  const { build } = load("esbuild");
  const { chromium } = load("playwright-core");
  const source = await build({ stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import { createRoot } from "react-dom/client";
    import Admin from "./src/app/student-admin/projects/page";
    import Student from "./src/app/student/projects/page";
    createRoot(document.getElementById("root")).render(location.pathname.startsWith("/student-admin")?<Admin/>:<Student/>);
  ` }, bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, plugins: [{ name: "next-link", setup(b) { b.onResolve({ filter: /^next\/link$/ }, a => ({ path: a.path, namespace: "mock-next" })); b.onLoad({ filter: /.*/, namespace: "mock-next" }, () => ({ loader: "tsx", resolveDir: process.cwd(), contents: 'export default function Link({href,children,...p}){return <a href={href} {...p}>{children}</a>}' })); } }] });
  const app = source.outputFiles[0].text;
  const css = await load("postcss")([load("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css"), { from: "src/app/globals.css" });
  const env = fs.readFileSync(".env.local", "utf8");
  const envValue = name => {
    const value = env.split(/\r?\n/).find(line => line.startsWith(name + "="))?.slice(name.length + 1).trim() || "";
    return value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) ? value.slice(1, -1) : value;
  };
  const scannerUrl = envValue("PROJECT_MALWARE_SCANNER_URL"), scannerKey = envValue("PROJECT_MALWARE_SCANNER_API_KEY");
  assert.match(scannerUrl, /^http:\/\/127\.0\.0\.1:4319\/scan$/);
  assert.ok(scannerKey.length >= 32);
  async function scan(bytes, type) {
    const response = await fetch(scannerUrl, { method: "POST", headers: { authorization: `Bearer ${scannerKey}`, "content-type": type, "x-content-sha256": await crypto.subtle.digest("SHA-256", bytes).then(hash => Buffer.from(hash).toString("hex")) }, body: bytes, signal: AbortSignal.timeout(60_000) });
    return response.json();
  }
  const { PDFDocument } = load("pdf-lib");
  const pdfDocument = await PDFDocument.create();
  pdfDocument.addPage();
  const pdfBytes = Buffer.from(await pdfDocument.save());
  const zipBytes = Buffer.alloc(109), name = Buffer.from("a.txt"), content = Buffer.from("x"), crc = 0x8cdc1683;
  zipBytes.writeUInt32LE(0x04034b50, 0); zipBytes.writeUInt16LE(20, 4); zipBytes.writeUInt32LE(crc, 14); zipBytes.writeUInt32LE(1, 18); zipBytes.writeUInt32LE(1, 22); zipBytes.writeUInt16LE(name.length, 26); name.copy(zipBytes, 30); content.copy(zipBytes, 35);
  zipBytes.writeUInt32LE(0x02014b50, 36); zipBytes.writeUInt16LE(20, 40); zipBytes.writeUInt16LE(20, 42); zipBytes.writeUInt32LE(crc, 52); zipBytes.writeUInt32LE(1, 56); zipBytes.writeUInt32LE(1, 60); zipBytes.writeUInt16LE(name.length, 64); name.copy(zipBytes, 82);
  zipBytes.writeUInt32LE(0x06054b50, 87); zipBytes.writeUInt16LE(1, 95); zipBytes.writeUInt16LE(1, 97); zipBytes.writeUInt32LE(51, 99); zipBytes.writeUInt32LE(36, 103);
  const scanner = await scan(pdfBytes, "application/pdf");
  assert.equal(scanner.verdict, "clean", "real ClamAV must return clean for browser PDF fixture");
  const id = "CN-PRJ-11111111-2222-3333-4444-555555555555";
  const plan = { code: "ONE_MONTH", name: "1 month", durationDays: 30, amount: 499, currency: "INR" };
  const domain = { name: "Web Development", key: "web-development", eligiblePlanCodes: ["ONE_MONTH", "THREE_MONTHS", "SIX_MONTHS"] };
  const capabilities = { sharedCurriculum: true, manualReview: true, requiresVerifiedUpload: true, malwareScanConfigured: true, automaticCertificateApproval: false, automaticCompletion: false, maximumArchiveBytes: 52428800, maximumAttempts: 10 };
  let project = null, submission = null;
  const pdfReceipt = { storageId: "0123456789abcdef01234567", fileName: "BrowserProject.pdf", sizeBytes: pdfBytes.length, sha256: "" };
  const chunks = new Map();
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  async function fulfillUpload(url, req, type) {
    const uploadId = url.searchParams.get("uploadId"), index = Number(url.searchParams.get("index"));
    if (url.searchParams.get("action") === "chunk") {
      chunks.set(`${uploadId}:${index}`, await req.postDataBuffer());
      return { success: true, data: { uploadId, index, count: 1 } };
    }
    const bytes = Buffer.concat([...chunks.entries()].filter(([key]) => key.startsWith(uploadId + ":")).sort(([a], [b]) => Number(a.split(":").at(-1)) - Number(b.split(":").at(-1))).map(([, bytes]) => bytes));
    const result = await scan(bytes, type);
    if (result.verdict !== "clean") return { success: false, code: result.verdict === "infected" ? "MALWARE_DETECTED" : "MALWARE_SCANNER_UNAVAILABLE" };
    if (type === "application/pdf") pdfReceipt.sha256 = result.sha256;
    return { success: true, data: type === "application/pdf" ? pdfReceipt : { storageId: "abcdef0123456789abcdef01", filename: "submission.zip", size: bytes.length } };
  }
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("dialog", dialog => void dialog.accept());
    await page.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== "http://localhost:3000") return route.abort();
      if (url.pathname === "/api/student-admin/projects/upload") {
        const result = await fulfillUpload(url, req, "application/pdf");
        return route.fulfill({ status: result.success ? 200 : 503, json: result });
      }
      if (url.pathname === "/api/student/projects/upload") {
        const result = await fulfillUpload(url, req, "application/zip");
        return route.fulfill({ status: result.success ? 200 : 503, json: result });
      }
      if (url.pathname.endsWith("/document")) {
        const zip = url.searchParams.has("submissionId"), bytes = zip ? zipBytes : pdfBytes, range = req.headers()["range"];
        const match = range?.match(/^bytes=(\d+)-(\d+)$/); assert.ok(match, "document fetch must use a byte range");
        const start = Number(match[1]), end = Number(match[2]);
        return route.fulfill({ status: 206, headers: { "content-type": zip ? "application/zip" : "application/pdf", "content-range": `bytes ${start}-${end}/${bytes.length}` }, body: bytes.subarray(start, end + 1) });
      }
      if (url.pathname === "/api/student-admin/projects") {
        const view = url.searchParams.get("view");
        if (req.method() === "GET") {
          const submissionsView = view === "submissions";
          const rows = submissionsView ? submission ? [submission] : [] : project ? [project] : [];
          return route.fulfill({ json: { success: true, data: { projects: submissionsView ? [] : rows, submissions: submissionsView ? rows : [], pagination: { page: 1, total: rows.length, totalPages: Math.ceil(rows.length / 20) }, domains: [domain], plans: [plan, { code: "THREE_MONTHS", name: "3 months", durationDays: 90, amount: 999, currency: "INR" }, { code: "SIX_MONTHS", name: "6 months", durationDays: 180, amount: 1699, currency: "INR" }], permissions: { manage: true, evaluate: true, publish: true, archive: true }, capabilities: { privateArchiveUpload: true, malwareScanConfigured: true }, stats: { total: rows.length, published: project?.status === "published" ? 1 : 0, drafts: project?.status === "draft" ? 1 : 0, pendingReviews: submission?.status === "submitted" ? 1 : 0, approved: submission?.status === "approved" ? 1 : 0, rejected: 0 } } } });
        }
        const body = req.postDataJSON();
        if (body.action === "create-project") project = { ...body, projectId: id, version: 1, status: "draft", updatedAt: new Date().toISOString() };
        else if (body.action === "publish-project") project = { ...project, status: "published", version: project.version + 1, publishedAt: new Date().toISOString() };
        else if (body.action === "review-submission" && body.reviewAction === "approve") submission = { ...submission, status: "approved", version: submission.version + 1, attempts: submission.attempts.map(attempt => ({ ...attempt, status: "approved" })) };
        return route.fulfill({ json: { success: true, data: {} } });
      }
      if (url.pathname === "/api/student/projects") {
        if (req.method() === "GET" && url.searchParams.get("view") === "detail") return route.fulfill({ json: { success: true, data: { projectPlan: plan, capabilities, project: { ...project, projectType: "mini", zipRequired: true, access: { unlocked: true, canSubmit: !submission || submission.status === "rejected", dueAt: new Date(Date.now() + 86400000).toISOString() }, document: { fileName: pdfReceipt.fileName, sizeBytes: pdfBytes.length } }, submission } } });
        if (req.method() === "GET") {
          const view = url.searchParams.get("view");
          const projects = view === "library" && project ? [{ ...project, projectType: "mini", zipRequired: true, maximumAttempts: 10, document: { fileName: pdfReceipt.fileName, sizeBytes: pdfBytes.length }, access: { unlocked: true, canSubmit: !submission || submission.status === "rejected", dueAt: new Date(Date.now() + 86400000).toISOString() } }] : [];
          return route.fulfill({ json: { success: true, data: { projects, submissions: submission ? [{ ...submission, title: project.title, domain: project.domain }] : [], total: view === "library" ? projects.length : submission ? 1 : 0, page: 1, totalPages: (view === "library" ? projects.length : submission ? 1 : 0) ? 1 : 0, currentDay: 4, durationDays: 30, planCode: plan.code, plan, capabilities } } });
        }
        const body = req.postDataJSON();
        submission = { submissionId: "CN-PSM-11111111-2222-3333-4444-555555555555", projectId: id, studentId: "Student fixture", internId: "CN-INT-2026-0001", domainKey: domain.key, planCode: plan.code, version: 1, status: "submitted", attempts: [{ status: "submitted", description: body.description, submittedAt: new Date().toISOString(), zip: { fileName: "submission.zip", sizeBytes: zipBytes.length } }] };
        return route.fulfill({ json: { success: true, data: { capabilities, submission } } });
      }
      return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width"><style>' + css.css + '</style><div id="root"></div><script src="/bundle.js"></script>' });
    });
    await page.route("**/bundle.js", route => route.fulfill({ contentType: "application/javascript", body: app }));

    await page.goto("http://localhost:3000/student-admin/projects");
    await page.getByRole("heading", { name: "Projects" }).waitFor();
    await page.getByRole("button", { name: "Create project", exact: true }).first().click();
    await page.locator('input[type="file"]').setInputFiles({ name: "BrowserProject.pdf", mimeType: "application/pdf", buffer: pdfBytes });
    await page.getByText("Selected PDF: BrowserProject.pdf").waitFor();
    await page.getByRole("button", { name: "Create project draft" }).click();
    await page.locator("h3").filter({ hasText: "BrowserProject" }).first().waitFor();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByRole("button", { name: "Confirm publication" }).click();
    await page.locator("h3").filter({ hasText: "BrowserProject" }).first().waitFor();

    await page.goto("http://localhost:3000/student/projects");
    await page.locator("h2").filter({ hasText: "BrowserProject" }).first().waitFor();
    await page.getByRole("button", { name: "Open project workspace" }).click();
    await page.getByRole("button", { name: "Load PDF", exact: true }).click();
    await page.getByTitle("Project instructions PDF").waitFor();
    const zipInput = page.locator('input[type="file"]');
    if (await zipInput.count() !== 1) throw new Error("Student submission form did not become available: " + (await page.locator("body").innerText()).slice(-1600));
    await zipInput.setInputFiles({ name: "submission.zip", mimeType: "application/zip", buffer: zipBytes });
    await page.getByLabel("Submission description").fill("Browser tested project implementation.");
    await page.getByRole("button", { name: "Submit project" }).click();
    await page.getByText("Pending review", { exact: true }).waitFor();

    await page.goto("http://localhost:3000/student-admin/projects");
    await page.getByRole("button", { name: "Submissions", exact: true }).click();
    await page.getByRole("button", { name: "Review submission" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download ZIP for review" }).click();
    await download;
    await page.getByLabel(/I inspected the downloaded archive/).check();
    await page.getByRole("button", { name: "Approve project", exact: true }).click();
    assert.equal(submission.status, "approved");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}
