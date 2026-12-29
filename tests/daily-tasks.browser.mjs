import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
const load=createRequire(import.meta.url);
export async function checkDailyTasks({student,task,plans,code}) {
  const dir=os.tmpdir()+"/cybernet-qa";
  fs.mkdirSync(dir,{recursive:true});
  const css=await load("postcss")([load("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css"),{from:"src/app/globals.css"});
  const app=await load("esbuild").build({
    stdin:{resolveDir:process.cwd(),loader:"tsx",contents:`
    import {createRoot} from "react-dom/client";
    import Admin from "./src/app/student-admin/tasks/page";
    import List from "./src/app/student/tasks/page";
    import Lesson from "./src/app/student/tasks/[id]/page";
    createRoot(document.getElementById("root")).render(location.pathname.includes("student-admin") ? <Admin/> :
      location.pathname.endsWith("/tasks") ? <List/> : <Lesson/>);
    `},
    format:"esm",minify:true,jsx:"automatic",bundle:true,write:false,outdir:"out",loader:{".ttf":"dataurl"},define:{"process.env.NODE_ENV":'"production"'},
    plugins:[{name:"navigation",setup(build){
      build.onResolve({filter:/^next\/(navigation|link)$/},args=>({path:args.path,namespace:"mock"}));
      build.onLoad({filter:/.*/,namespace:"mock"},()=>({resolveDir:process.cwd(),loader:"tsx",contents:`
        export const useParams=()=>({id:location.pathname.split("/").pop()});
        export default function Link({href,children,className}) {return <a href={href} className={className}>{children}</a>}
      `}));
    }}],
  });
  const script=app.outputFiles.find(f=>f.path.endsWith(".js")).text;
  const styles=app.outputFiles.find(f=>f.path.endsWith(".css"))?.text || "";
  const workers=await load("esbuild").build({entryPoints:["editor/editor.worker.js","language/html/html.worker.js"].map(path=>"node_modules/monaco-editor/esm/vs/"+path),format:"esm",bundle:true,write:false,outdir:"out",minify:true});
  const browser=await load("playwright-core").chromium.launch({channel:"msedge",headless:true});
  const origin="http://localhost:3000";
  try {
    for(const width of [1280,390]){
      const page=await browser.newPage({viewport:{width,height:850}});
      page.setDefaultTimeout(9000);page.setDefaultNavigationTimeout(30000);
      const errors=[];
      page.on("pageerror",error=>errors.push(error.message));
      let draft=null;
      const base={...student,plan:plans[0]};
      const forbidden=[];
      await page.route("**/*",async route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.origin!==origin){forbidden.push(url.origin);return route.abort();}
        const worker=workers.outputFiles.find(f=>url.pathname.endsWith("/"+f.path.split(/[\\/]/).pop()));
        if(worker) return route.fulfill({contentType:"application/javascript",body:worker.text});
        if(url.pathname==="/app.js")return route.fulfill({contentType:"application/javascript",body:script});
        if(!url.pathname.startsWith("/api/"))return route.fulfill({contentType:"text/html",body:'<!doctype html><meta name="viewport" content="width=device-width"><style>'+css.css+styles+'</style><div id="root"></div><script type="module" src="/app.js"></script>'});
        const reply=data=>route.fulfill({json:{success:true,generatedAt:new Date().toISOString(),data}});
        if(url.pathname.includes("student-admin"))return reply({plans,mainAdminApproved:true,capabilities:{createTask:true,submissionReview:true,approveSubmission:true,rejectSubmission:true},
          ...(()=>{const record={taskId:task.taskId,submissionId:"submission",internId:student.internId,planCode:student.planCode,domain:student.domain,
            lastSubmittedAt:new Date().toISOString(),status:"submitted",dayNumber:1,taskTitle:task.title,version:0,submissionType:"frontend",
            evaluationRubric:[],instructions:task.instructions,attempts:[{attemptNumber:1,submittedAt:new Date().toISOString(),content:{code}}]};
            return {submission:record,submissions:[record]}})(),domains:[{domain:student.domain,planCodes:plans.map(p=>p.code)}],statistics:{totalTasks:2,publishedTasks:2,draftTasks:0,pendingReviews:0,approvedSubmissions:0,rejectedSubmissions:0},curriculum:plans.map(p=>({domain:student.domain,planCode:p.code,publishedCurriculumDays:2,coveragePercentage:Math.round(200/p.durationDays)}))});
        if(req.method()==="POST"){
          const body=req.postDataJSON();
          assert.equal(body.action,"save-draft");
          assert.equal(body.attemptCount,0);
          assert.equal(body.revision,draft?.revision ?? 0);
          draft={code:body.code,revision:body.revision+1,updatedAt:new Date().toISOString()};
          return reply({draft});
        }
        if(url.searchParams.has("taskId"))return reply({...base,task:{...task,starterCode:{...code,javascript:`console.log('started'); try {parent.document.body} catch {console.log('isolated')} fetch('https://invalid.test/').catch(()=>console.log('offline'));`}},submission:null,draft});
        return reply({...base,page:1,currentDay:1,totalPages:1,total:1,tasks:[task],submissions:[],progress:{totalTasksAssigned:2,totalTasksApproved:0,taskCompletionPercentage:0}});
      });
      const snap=name=>page.screenshot({path:dir+"/"+name+width+".png",fullPage:true});
      const button=name=>page.getByRole("button",{name,exact:true});
      try {
        await page.goto(origin+"/student-admin/tasks");
        await page.getByText("Curriculum coverage").waitFor();
        await snap("task-admin");
        await button("Submissions").click();
        await button("View submission").click();
        await button("Run isolated preview").click();
        await page.getByRole("log").filter({hasText:"ready"}).waitFor();
        await snap("task-review");
        await page.goto(origin+"/student/tasks");
        await page.getByText("Daily schedule").waitFor();
        assert.ok(await page.getByRole("button",{name:/Day 2, locked/}).isDisabled());
        await snap("daily");
        await page.getByText("Open task").click();
        await page.locator(".monaco-editor").first().waitFor();
        await page.locator(".monaco-editor .view-lines").first().click();
        await page.keyboard.press("Control+End");
        await page.keyboard.type(" updated");
        await page.getByText("Saved",{exact:true}).waitFor();
        assert.match(draft.code.html,/<h1>Daily practice<\/h1> updated/);
        await page.reload();
        await page.locator(".monaco-editor").first().waitFor();
        await button("Run").click();
        await page.getByRole("log").filter({hasText:"offline"}).waitFor();
        assert.match(await page.getByRole("log").innerText(),/isolated/);
        const frame=page.frameLocator('iframe[title="Isolated frontend preview"]');
        assert.match(await frame.locator("body").innerText(),/updated/);
        assert.equal(await frame.locator("h1").evaluate(el=>getComputedStyle(el).color),"rgb(0, 0, 255)");
        assert.deepEqual(forbidden,[]);
        await snap("workspace");
        await button("Clear console").click();
        await button("Stop").click();
        assert.equal(await page.locator("iframe").count(),0);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      } catch(error){throw new Error(width+" "+errors.join(" ")+" "+(await page.locator("body").innerText()).slice(0,400),{cause:error});}
      await page.close();
    }
  } finally {await browser.close();}
}
