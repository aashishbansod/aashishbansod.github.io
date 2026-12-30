// Optional TEST_BROWSER=1. Supply playwright-core, esbuild and Edge on the test host.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const load = createRequire(import.meta.url);

export async function checkEnrollmentPages(fixtures, internId) {
  const { chromium } = load("playwright-core");
  const source = "src/app/globals.css";
  const css = await load("postcss")([load("@tailwindcss/postcss")()]).process(fs.readFileSync(source), { from: source });
  const script = await load("esbuild").build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import {createRoot} from "react-dom/client";
      import Selection from "./src/app/student/internships/page";
      import Payment from "./src/app/student/payment/page";
      import {EnrollmentHeader} from "./src/app/student/Enrollment";
      import Overview from "./src/app/student-admin/dashboard/page";
      import Applications from "./src/app/student-admin/applications/page";
      import Directory from "./src/app/student-admin/students/page";
      const AdminPage = {dashboard: Overview, applications: Applications, students: Directory}[location.pathname.split("/").pop()];
      const Page = location.pathname.endsWith("payment") ? Payment : Selection;
      createRoot(document.getElementById("root")).render(AdminPage ? <AdminPage/> : <><EnrollmentHeader time="71:59:59"/><Page/></>);
    ` },
    jsx: "automatic", bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{name: "test-navigation", setup(build) {
      build.onResolve({filter: /^next\/(link|navigation)$/}, args => ({path: args.path, namespace: "next-test"}));
      build.onLoad({filter: /.*/, namespace: "next-test"}, () => ({resolveDir: process.cwd(), loader: "tsx", contents: `
        const router = {replace: url => location.replace(url)};
        export const useRouter = () => router;
        export const useSearchParams = () => new URLSearchParams(location.search);
        export default function Link({href, children, className}) {return <a href={href} className={className}>{children}</a>}
      `}));
    }}],
  });
  const browser = await chromium.launch({channel: "msedge", headless: true});
  try {
    for (const width of (internId ? [390, 820, 1280] : [390, 1280])) {
      const page = await browser.newPage({viewport:{width, height: 900}});
      page.setDefaultTimeout(5000);
      let orders = 0;
      let selections = 0;
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.hostname === "checkout.razorpay.com") return route.fulfill({contentType:"application/javascript",
          body:"window.Razorpay = class { open(){window.opened=true} }"});
        if (url.origin !== "http://localhost:3000") return route.abort();
        if (url.pathname.startsWith("/api/student-admin/")) return route.fulfill({json:fixtures.get(url.searchParams.get("studentOpsApprovalStatus")==="approved" ? "approved" : url.pathname)});
        if (url.pathname.startsWith("/student/") || url.pathname.startsWith("/student-admin/")) return route.fulfill({contentType:"text/html",
          body: '<meta name="viewport" content="width=device-width"><style>' + css.css + '</style><div id="root"></div><script src="/bundle.js"></script>'});
        if (url.pathname === "/bundle.js") return route.fulfill({contentType:"application/javascript",body:script.outputFiles[0].text});
        if (url.pathname === "/api/payment/create-order") orders++;
        if (url.pathname === "/api/student/internships/select") {
          selections++;
          // Lose the first mobile response after the server has saved the selection.
          if (width === 390) return route.abort();
        }
        const json = url.search === "?include=plans" && selections === 0
          ? fixtures.get("before") : fixtures.get(url.pathname + url.search);
        return json ? route.fulfill({json}) : route.abort();
      });
      if (internId) {
        for (const section of ["dashboard","applications","students"]) {
          await page.goto("http://localhost:3000/student-admin/" + section);
          try {
            await page.getByRole("heading",{level:1,name:section,exact:false}).waitFor();
            if (section === "applications") {
              await Promise.all([page.waitForResponse(response => response.url().includes("sort=oldest")), page.getByLabel("Sort applications").selectOption("oldest")]);
              await page.getByRole("button",{name:"Approve",exact:true}).waitFor();
              await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some(button => button.textContent === "Approve" && !button.disabled));
              if (process.env.ENROLLMENT_SCREENSHOTS) await page.screenshot({path:process.env.ENROLLMENT_SCREENSHOTS+"/queue"+width+".png",fullPage:true});
              await page.getByRole("button",{name:"Approve",exact:true}).click();
              await page.getByRole("button",{name:"Confirm approval"}).waitFor();
              await page.getByText("College or university",{exact:true}).waitFor();
              assert.ok(await page.getByRole("button",{name:"Approve internship"}).isEnabled());
            } else await page.getByText(internId,{exact:false}).filter({visible:true}).first().waitFor();
            if (section === "dashboard") {
              for (const name of ["Weekly","Monthly","Daily"]) {
                const period = page.getByRole("button",{name,exact:true});
                await period.click();
                assert.equal(await period.getAttribute("aria-pressed"), "true");
              }
            }
            if (section === "dashboard") assert.equal(await page.getByText(/0 admission records need/).count(), 0);
            if (process.env.ENROLLMENT_SCREENSHOTS) await page.screenshot({path:process.env.ENROLLMENT_SCREENSHOTS+"/"+section+width+".png",fullPage:true});
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            if (section === "applications") {
              await page.goto("http://localhost:3000/student-admin/applications?status=approved");
              const resend = page.getByRole("button",{name:"Resend credentials",exact:true});
              await resend.click();
              if (process.env.ENROLLMENT_SCREENSHOTS) await page.screenshot({path:process.env.ENROLLMENT_SCREENSHOTS+"/resend"+width+".png",fullPage:true});
              assert.ok(await page.getByRole("button",{name:"Confirm resend"}).isDisabled());
            }
          } catch (e) {
            throw new Error(section + " " + width + " " + (await page.locator("body").innerText()).slice(0,300),{cause:e});
          }
        }
        await page.close();
        continue;
      }
      await page.goto("http://localhost:3000/student/internships");
      await page.getByRole("radio").nth(2).waitFor({state:"attached"});
      assert.equal(await page.getByRole("radio").count(), 3);
      await page.getByRole("radio").first().check();
      if (process.env.ENROLLMENT_SCREENSHOTS) await page.screenshot({path: process.env.ENROLLMENT_SCREENSHOTS + "/plans" + width + ".png", fullPage: true});
      await page.locator("input[type=date]").fill("2002-01-01");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByRole("button", {name:/Confirm and continue/}).click();
      await page.waitForURL("**/student/payment");
      try {
        const pay = page.getByRole("button", {name:/with Razorpay/});
        await pay.waitFor();
        if (process.env.ENROLLMENT_SCREENSHOTS) await page.screenshot({path: process.env.ENROLLMENT_SCREENSHOTS + "/payment" + width + ".png", fullPage: true});
        await pay.click();
        await page.waitForFunction(() => window.opened);
      } catch (error) {
        throw new Error((await page.locator("body").innerText()).slice(0, 450), {cause:error});
      }
      assert.equal(selections, 1);
      assert.equal(orders, 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.close();
    }
  } finally { await browser.close(); }
}
