import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const load = createRequire(import.meta.url);

export async function checkCertificateBrowser() {
  const { build } = load("esbuild");
  const { chromium } = load("playwright-core");
  const source = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
        import { createRoot } from "react-dom/client";
        import MainAdmin from "./src/app/admin/certificates/page";
        import StudentAdmin from "./src/app/student-admin/certificates/page";
        createRoot(document.getElementById("root")).render(location.pathname.startsWith("/admin/") ? <MainAdmin/> : <StudentAdmin/>);
      `,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const app = source.outputFiles[0].text;
  const css = await load("postcss")([load("@tailwindcss/postcss")()]).process(
    fs.readFileSync("src/app/globals.css"),
    { from: "src/app/globals.css" },
  );
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  try {
    for (const width of [1280, 768, 390]) {
      for (const path of ["/admin/certificates", "/student-admin/certificates"]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        page.setDefaultTimeout(12000);
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", async route => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin !== "http://localhost:3000") return route.abort();
          if (url.pathname.startsWith("/api/")) {
            return route.fulfill({ status: 503, json: { success: false, code: "TEST_UNAVAILABLE", message: "Certificate service fixture unavailable." } });
          }
          return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width"><style>' + css.css + '</style><div id="root"></div><script src="/bundle.js"></script>' });
        });
        await page.route("**/bundle.js", route => route.fulfill({ contentType: "application/javascript", body: app }));
        await page.goto("http://localhost:3000" + path);
        await page.getByRole("heading", { name: "Certificate Management" }).waitFor();
        await page.getByRole("alert").waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${path} horizontal overflow at ${width}px`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(errors, []);
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll("\\", "/")}`) {
  await checkCertificateBrowser();
}
