// Run with node --conditions=react-server --import tsx --test tests/tasks-auth.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { NextRequest } from "next/server.js";
import { installMemoryStore } from "./memory-store.mjs";

const load=createRequire(import.meta.url);
test("Student Admin login cookie through proxy and Tasks handlers",async t=>{
  installMemoryStore();
  Object.assign(process.env,{
    AUTH_SECRET:randomBytes(48).toString("hex"), MONGODB_URI:"mongodb://127.0.0.1:27017",
    STUDENT_MONGODB_URI:"mongodb://127.0.0.1:27017",ADMIN_MONGODB_DATABASE:"careers_test",STUDENT_MONGODB_DATABASE:"operations_test",
  });
  const {hashPassword,STUDENT_ADMIN_AUTH_COOKIE_NAME}=load("../src/lib/auth.ts");
  const Admin=await load("../src/models/StudentAdmin.ts").getStudentAdminModel();
  const {proxy}=load("../src/proxy.ts");
  const routes=new Map(["auth/login","student-admin/dashboard","student-admin/tasks","student-admin/applications","student-admin/students"].map(name=>["/api/"+name,load("../src/app/api/"+name+"/route.ts")]));
  const password=randomBytes(20).toString("hex")+"Az!";
  const issued=new Date(Date.now()-60000);
  const admin={adminId:"OPS-REVIEWER",email:"reviewer@example.org",username:"reviewer",fullName:"Test Reviewer",
    password:await hashPassword(password),permissionsVersion:1,security:{sessionVersion:1,requiresPasswordChange:false},
    role:"Student Operations Admin",registrationStatus:"active",isActive:true,isEmailVerified:true,emailVerifiedAt:issued,
    mainAdminApprovalStatus:"approved",mainAdminApprovedBy:"600000000000000000000001",mainAdminApprovedAt:issued,
    permissions:{dashboard:true,students:true,applications:true,internships:true,payments:true,settings:true,
      reviewVerifiedPayments:true,manageInternshipTasks:true,evaluateInternshipTasks:true}};
  const {insertedId:_id}=await Admin.collection.insertOne(admin);
  const input={mode:"student-admin",identifier:admin.email,password};
  const domain="Web Development";
  const {default:Internship,INTERNSHIP_PLAN_CONFIG}=load("../src/models/Internship.ts");
  const catalog=Internship.collection;
  const sample=JSON.parse(process.env.TASK_CATALOG_SAMPLE || "[]");
  for(const row of sample) await catalog.insertOne({...row,status:"active"});
  const legacy={domain,status:"active",planCode:"ONE_MONTH",durationMonths:1,duration:"1 Month",price:499,priceInPaise:49900,currency:"INR"};
  const {insertedId:planId}=await catalog.insertOne({...legacy});
  await catalog.insertOne({...legacy,domain:"Inactive",status:"inactive"});
  await catalog.insertOne({...legacy,domain:"Corrupt",priceInPaise:100});
  for(const [planCode,plan] of Object.entries(INTERNSHIP_PLAN_CONFIG)){
    const {durationMonths,duration,price,priceInPaise}=plan;
    await catalog.insertOne({...legacy,domain:"Shared Training",planCode,durationMonths,duration,price,priceInPaise});
  }
  const db=globalThis.studentMongooseConnection.conn;
  const Task=load("../src/models/StudentTask.ts").getStudentTaskModel(db);
  Task.createIndexes=async()=>[];
  const dashboard="/api/student-admin/dashboard?view=enrollment";
  const tasks="/api/student-admin/tasks";
  const overview=tasks+"?view=overview&page=1&limit=12";
  let bundle;
  const server=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,origin);
      if(url.pathname==="/bundle.js"){res.setHeader("Content-Type","application/javascript");res.end(bundle);return;}
      if(url.pathname==="/favicon.ico"){res.statusCode=204;res.end();return;}
      if(url.pathname==="/"){res.setHeader("Content-Type","text/html");res.end("<!doctype html><title>Local test</title>");return;}
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      const request=new NextRequest(url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined});
      let response=await proxy(request);
      if(response.headers.get("x-middleware-next")==="1" && bundle && ["/login","/student-admin/tasks","/student-admin/dashboard"].includes(url.pathname)){
        res.setHeader("Content-Type","text/html");res.end('<!doctype html><div id="root"></div><script type="module" src="/bundle.js"></script>');return;
      }
      if(response.headers.get("x-middleware-next")==="1") response=await routes.get(url.pathname)[req.method](request);
      res.statusCode=response.status;
      res.setHeader("Content-Type","application/json");
      const cookies=response.headers.getSetCookie();
      if(cookies.length) res.setHeader("Set-Cookie",cookies);
      res.end(await response.text());
    }catch(e){res.statusCode=500;res.end(JSON.stringify({code:e.message}));}
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  const origin="http://localhost:"+server.address().port;
  const request=async(path,cookie="",body,method=body?"POST":"GET")=>{
    const res=await fetch(origin+path,{method,headers:{origin,"sec-fetch-site":"same-origin","content-type":"application/json",cookie},body:body?JSON.stringify(body):undefined});
    const payload=await res.json();
    return {status:res.status,payload,cookie:res.headers.getSetCookie().find(s=>s.startsWith(STUDENT_ADMIN_AUTH_COOKIE_NAME+"=")&&s.split(";")[0].length>100)?.split(";")[0]};
  };
  const expect=(result,status=200)=>{
    assert.equal(result.status,status,result.payload.code+" "+result.payload.message);
    return result.payload.data;
  };
  const login=await request("/api/auth/login","",input);
  expect(login);
  const cookie=login.cookie;
  assert.ok(cookie);
  expect(await request(dashboard,cookie));
  expect(await request("/api/student-admin/applications",cookie));
  expect(await request("/api/student-admin/students?view=students",cookie));
  const data=expect(await request(overview,cookie));
  assert.equal(data.capabilities.createTask,true);
  assert.equal(data.capabilities.submissionReview,true);
  await t.test("task pages, domain day, PDF download, publication and queue",async()=>{
    const library=tasks+"?view=library&page=1&limit=12";
    expect(await request(library,cookie));
    assert.ok(data.domains.some(item=>item.domain===domain));
    const options=expect(await request(tasks+"?view=domains",cookie)).domains;
    assert.deepEqual(options.map(o=>o.domain).sort(),[...new Set([domain,"Shared Training",...sample.map(r=>r.domain)])].sort());
    assert.equal(options.find(o=>o.domain==="Shared Training").planCodes.length,3);
    const document=await load("pdf-lib").PDFDocument.create();
    document.addPage().drawText("Daily exercise");
    const pdfUpload={fileName:"instructions.pdf",contentBase64:await document.saveAsBase64()};
    const task={domain,workspaceMode:"frontend",dayNumber:3,sequence:1,title:"Responsive navigation",
      description:"Build a responsive menu for the internship portal.",instructions:"Create a header with accessible navigation.",
      topic:"Navigation",expectedOutcome:"A responsive menu.",taskType:"practical",difficulty:"beginner",submissionType:"frontend",
      submissionRequired:true,reviewRequired:true,requiredForCompletion:true,allowResubmission:true,maximumAttempts:10,
      allowLateSubmission:true,submissionWindowDays:178,maximumPoints:100,passingPoints:1,learningObjectives:["Accessible navigation"],
      evaluationRubric:[{criterion:"Task requirements",description:"Verify source structure and rendered output.",maximumPoints:100}]};
    for(const changes of [{domain:"Inactive"},{domain:"Unknown"},{dayNumber:31,submissionWindowDays:150}])
      expect(await request(tasks,cookie,{action:"create-task",task:{...task,...changes},pdfUpload}),409);
    const draft=expect(await request(tasks,cookie,{action:"create-task",task,pdfUpload}),201).task;
    assert.equal(draft.status,"draft");
    const {taskId,version}=draft;
    assert.equal(expect(await request(tasks+"?view=pdf&taskId="+taskId,cookie)).pdf,pdfUpload.contentBase64);
    await catalog.updateOne({_id:planId},{$set:{status:"inactive"}});
    for(const action of ["update-task","publish-task"])
      expect(await request(tasks,cookie,{action,taskId,expectedVersion:version,...(action==="update-task"?{task:{title:"Updated draft"}}:{})},"PATCH"),409);
    await catalog.updateOne({_id:planId},{$set:{status:"active"}});
    const published=expect(await request(tasks,cookie,{action:"publish-task",taskId,expectedVersion:version},"PATCH")).task;
    assert.equal(published.status,"published");
    assert.equal(String((await Task.findOne({taskId})).createdBy),String(_id));
    assert.equal(expect(await request(library+"&domain="+encodeURIComponent(domain)+"&dayNumber=3",cookie)).tasks[0].taskId,taskId);
    assert.equal(expect(await request(library+"&dayNumber=2",cookie)).tasks.length,0);
    expect(await request(tasks+"?view=submissions",cookie));
    const {getStudentSubmissionModel,submitStudentTask}=load("../src/models/StudentSubmission.ts");
    const Submission=getStudentSubmissionModel(db);
    Submission.createIndexes=async()=>[];
    const ledger=load("../src/models/Payment.ts");
    const Student=load("../src/models/Student.ts").default;
    const Operations=await load("../src/models/StudentOperations.ts").getStudentOperationsModel();
    const start=new Date(Date.now()-3*86400000);
    const end=new Date(+start+30*86400000);
    const internId="CNT-WD-2026-0012";
    const orderId="order_TaskSample0012",paymentId="pay_TaskSample0012";
    const record={studentId:"TASK-STUDENT",applicationId:"APP-1",internshipId:"600000000000000000000003",internshipTrack:domain,
      email:"intern@example.org",emailVerified:true,isActive:true,paymentStatus:"paid",applicationStatus:"approved",
      adminApprovalStatus:"approved",adminApprovedBy:admin.mainAdminApprovedBy,adminApprovedAt:start,studentOpsApprovedBy:String(_id),
      studentOpsApprovedAt:start,studentOpsApprovalStatus:"approved",operationsApprovalStatus:"approved",operationsSyncStatus:"synced",
      assessmentStatus:"passed",resultStatus:"passed",internshipStatus:"active",dashboardStatus:"active",dashboardLoginEnabled:true,
      dashboardStudentId:internId,internshipStartedAt:start,internshipEndsAt:end,internshipPlanCode:"ONE_MONTH",internshipDurationDays:30,
      razorpayPaymentId:paymentId,razorpayOrderId:orderId};
    const studentId=String((await Student.collection.insertOne(record)).insertedId);
    await Operations.collection.insertOne({...record,mainStudentId:studentId});
    await ledger.default.collection.insertOne({flowVersion:1,orderId,paymentId,status:"success",studentId:record.studentId,
      applicationId:record.applicationId,internshipId:record.internshipId,internship:domain,email:record.email,
      planCode:"ONE_MONTH",planName:ledger.getPaymentPlanConfig("ONE_MONTH").name,planDurationDays:30,amount:499,currency:"INR",
      attemptGroupId:"task-checkout",verifiedAt:start,gatewayOrderStatus:"paid",gatewayPaymentStatus:"captured",verificationSource:"razorpay_checkout",
      gatewayOrderCreatedAt:new Date(+start-60000),gatewayPaymentCapturedAt:start,selectionWindowExpiresAt:new Date(+start+60000),
      checkoutExpiresAt:new Date(+start+60000),paymentAttempts:[{paymentId,status:"captured",amount:499,amountInPaise:49900,currency:"INR",capturedAt:start}]});
    const submitted=await submitStudentTask(db,{...record,studentId,internId,domain,planCode:"ONE_MONTH",durationDays:30,
      dashboardAccountLocked:false,mainAdminApproved:true,assessmentPassed:true,paymentVerified:true,paymentReconciliationRequired:false,
      paymentRefundAmount:0,studentOperationsApproved:true},{taskId,idempotencyKey:randomBytes(16).toString("hex"),
      code:{html:"<nav>Courses</nav>",css:"",javascript:""}});
    const submissionId=submitted.submissionId;
    const detail=expect(await request(tasks+"?submissionId="+submissionId,cookie)).submission;
    assert.equal(detail.status,"submitted");
    const reviewed=expect(await request(tasks,cookie,{action:"review-submission",reviewAction:"approve",submissionId,
      expectedVersion:detail.version,feedback:"Reviewed the navigation component."},"PATCH")).submission;
    assert.equal(reviewed.status,"approved");
    assert.equal(String(reviewed.reviewedBy),String(_id));

  });
  if(process.env.TASK_AUTH_BROWSER==="1") await t.test("Edge signs in with the application form and opens Tasks",async()=>{
    const script=await load("esbuild").build({
      stdin:{resolveDir:process.cwd(),loader:"tsx",contents:`
        import {createRoot} from "react-dom/client";
        import Login from "./src/app/login/page";
        import Tasks from "./src/app/student-admin/tasks/page";
        createRoot(document.getElementById("root")).render(location.pathname==="/login"?<Login/>:<Tasks/>);
      `},
      format:"esm",jsx:"automatic",bundle:true,write:false,define:{"process.env.NODE_ENV":'"production"'},
      plugins:[{name:"search-params",setup(build){
        build.onResolve({filter:new RegExp("^next/navigation$")},()=>({path:"params",namespace:"test"}));
        build.onLoad({filter:/.*/,namespace:"test"},()=>({contents:"export function useSearchParams(){return new URLSearchParams(location.search)}"}));
      }}],
    });
    bundle=script.outputFiles[0].text;
    const browser=await load("playwright-core").chromium.launch({channel:"msedge",headless:true});
    try{
      const page=await browser.newPage();
      page.setDefaultTimeout(10000);
      const statuses=[];
      page.on("response",r=>{if(r.url().includes("/api/"))statuses.push([r.url().slice(origin.length),r.status()]);});
      await page.goto(origin+"/login?next=/student-admin/tasks");
      await page.fill("#identifier",admin.email);
      await page.fill("#password",password);
      await page.locator("button[type=submit]").click();
      await page.waitForURL("**/student-admin/**");
      if(!page.url().includes("/student-admin/tasks"))await page.goto(origin+"/student-admin/tasks");
      await page.getByText("Curriculum coverage").waitFor();
      assert.ok((await page.context().cookies()).some(c=>c.name===STUDENT_ADMIN_AUTH_COOKIE_NAME && c.httpOnly));
      assert.ok(statuses.some(([path,status])=>path==="/api/auth/login"&&status===200));
      assert.ok(statuses.some(([path,status])=>path===overview&&status===200));
      for(const name of ["Library","Create","Submissions"]){
        const tab=page.getByRole("button",{name,exact:true});
        const response=page.waitForResponse(r=>r.url().startsWith(origin+tasks+"?"));
        await tab.click();
        assert.equal((await response).status(),200);
        if(name==="Create"){
          const select=page.locator("form select").first();
          await select.selectOption(domain);
          const options=await select.locator("option").allTextContents();
          const upload=await load("pdf-lib").PDFDocument.create();
          upload.addPage().drawText("Build an accessible card.");
          await page.locator('form input[type=file]').setInputFiles({name:"Profile-card.pdf",mimeType:"application/pdf",buffer:Buffer.from(await upload.save())});
          const creation=page.waitForResponse(r=>r.url()===origin+tasks&&r.request().method()==="POST");
          await page.getByRole("button",{name:"Save draft",exact:true}).click();
          const result=await creation;
          assert.equal(result.status(),201);
          assert.equal((await result.json()).data.task.title,"Profile card");
          await page.getByText("Profile card",{exact:true}).first().waitFor();
          for(const label of new Set(sample.map(row=>row.domain)))
            assert.equal(options.filter(text=>text===label).length,1);
        }
      }
      assert.equal(await page.getByText(/session expired/i).count(),0);
    }finally{await browser.close();}
  });
  await t.test("auth and permission boundaries",async()=>{
    expect(await request(overview),401);
    expect(await request(overview,cookie+"broken"),401);
    const change=async fields=>Admin.collection.updateOne({_id},{$set:fields});
    await change({permissions:{...admin.permissions,evaluateInternshipTasks:false}});
    assert.equal(expect(await request(overview,cookie)).capabilities.submissionReview,false);
    for(const suffix of ["?view=submissions","?section=submissions","?submissionId=SUB001"])
      expect(await request(tasks+suffix,cookie),403);
    expect(await request(tasks,cookie,{action:"review-submission",reviewAction:"approve"},"PATCH"),403);
    await change({permissions:{...admin.permissions,manageInternshipTasks:false}});
    expect(await request(overview,cookie),403);
    expect(await request(tasks,cookie,{action:"create-task"}),403);
    // Losing portal approval invalidates the session in the proxy before route-level permissions.
    await change({permissions:admin.permissions,mainAdminApprovalStatus:"pending"});
    expect(await request(overview,cookie),401);
    await change({mainAdminApprovalStatus:"approved",permissionsVersion:2});
    expect(await request(overview,cookie),401);
    await change({permissionsVersion:1,security:{...admin.security,sessionVersion:2}});
    expect(await request(overview,cookie),401);
  });
});
