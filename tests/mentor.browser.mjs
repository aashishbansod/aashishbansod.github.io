import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";

const load = createRequire(import.meta.url);

export async function checkMentorBrowser() {
  const { build } = load("esbuild");
  const { chromium } = load("playwright-core");
  const built = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import MentorWorkspace from "./src/app/MentorWorkspace";
      import MentorUnreadBadge from "./src/components/MentorUnreadBadge";
      const admin = location.pathname.startsWith("/student-admin");
      createRoot(document.getElementById("root")).render(<main><MentorWorkspace admin={admin}/><MentorUnreadBadge endpoint={admin?"/api/student-admin/mentor":"/api/student/mentor"}/></main>);
    ` },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const app = built.outputFiles[0].text;
  const css = await load("postcss")([load("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css"), { from: "src/app/globals.css" });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  const id = "0123456789abcdef01234567";
  const now = new Date().toISOString();
  const thread = { _id: id, name: "Asha Student", avatar: null, internId: "CN-INT-ABC", domain: "Web Development", plan: "ONE_MONTH", start: now, end: new Date(Date.now() + 20 * 86400000).toISOString(), days: 30, currentDay: 1, seq: 1, studentUnread: 2, adminUnread: 2, resolved: false, waiting: true, updated: now, lastMessage: "Can you help with the task?", lastMessageAt: now, lastMessageAdmin: false };
  try {
    for (const width of [1280, 768, 390]) {
      for (const admin of [true, false]) {
        const page = await browser.newPage({ viewport: { width, height: 850 } });
        page.setDefaultTimeout(12000);
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", async route => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin !== "http://localhost:3000") return route.abort();
          if (url.pathname.startsWith("/api/")) {
            const isAdmin = url.pathname === "/api/student-admin/mentor";
            const data = url.searchParams.get("view") === "summary" ? { unread: 2, conversations: 1 }
              : isAdmin && url.searchParams.has("id") ? { active: true, mentor: "CyberNet Mentor", thread, messages: [{ seq: 1, admin: false, author: thread.name, text: thread.lastMessage, sent: now }], more: false }
              : isAdmin ? { stats: { total: 1, unread: 2, unreadConversations: 1, active: 1, resolved: 0 }, domains: [thread.domain], plans: [thread.plan], rows: [thread], count: 1, page: 1, limit: 20, totalPages: 1 }
              : { active: true, mentor: "CyberNet Mentor", thread: null, messages: [], more: false };
            return route.fulfill({ json: { success: true, data } });
          }
          return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width"><style>' + css.css + '</style><div id="root"></div><script src="/bundle.js"></script>' });
        });
        await page.route("**/bundle.js", route => route.fulfill({ contentType: "application/javascript", body: app }));
        await page.goto("http://localhost:3000" + (admin ? "/student-admin/mentor" : "/student/mentor"));
        await page.getByLabel("2 unread mentor messages").waitFor();
        if (admin) {
          await page.getByRole("heading", { name: "Student inbox" }).waitFor();
          await page.getByRole("button", { name: /Unread/ }).waitFor();
          await page.getByLabel("Search by student, Intern ID, or domain").fill("Asha");
          await page.getByText(thread.internId).waitFor();
          await page.getByText(thread.name, { exact: true }).click();
          try { await page.getByRole("heading", { name: thread.name }).waitFor({ timeout: 5000 }); }
          catch { throw new Error("Conversation did not open: " + (await page.locator("body").innerText()).slice(-1800) + " page errors: " + JSON.stringify(errors)); }
          await page.getByText(thread.lastMessage, { exact: true }).waitFor();
        } else {
          await page.getByRole("heading", { name: "CyberNet Mentor" }).waitFor();
          await page.getByRole("textbox", { name: "Message" }).fill("Need help with the next task");
          await page.getByRole("button", { name: "Send" }).click();
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `horizontal overflow at ${width}px, admin=${admin}`);
        await page.close();
      }
    }
  } finally { await browser.close(); }
  assert.deepEqual(errors, []);
}
