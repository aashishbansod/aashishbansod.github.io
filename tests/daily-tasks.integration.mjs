import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { installMemoryStore } from "./memory-store.mjs";
import { NextRequest } from "next/server.js";

const load = createRequire(import.meta.url);
const DAY = 86400000;
test("Daily Tasks · shared curriculum and manual review", async t => {
  installMemoryStore();
  Object.assign(process.env,{STUDENT_MONGODB_DATABASE:"operations_test",MONGODB_URI:"mongodb://127.0.0.1:27017",STUDENT_MONGODB_URI:"mongodb://127.0.0.1:27017",AUTH_SECRET:randomUUID()+randomUUID()});
  const db = globalThis.studentMongooseConnection.conn;
  const tasks = load("../src/models/StudentTask.ts");
  const work = load("../src/models/StudentSubmission.ts");
  const Task = tasks.getStudentTaskModel(db);
  const Submission = work.getStudentSubmissionModel(db);
  for (const model of [Task,Submission]) model.createIndexes = async () => [];
  // The shared in-memory driver supports flat updates. Apply Mongoose's nested review write.
  const store=db.db.collection(Submission.collection.name);
  const update=store.updateOne.bind(store);
  store.updateOne=async (filter,changes,opts)=>{
    const result=await update(filter,changes,opts);
    for (const row of store.rows) for (const key of Object.keys(row)) {
      const match=/^attempts\.(\d+)\.review$/.exec(key);
      if (match) {row.attempts[Number(match[1])].review=row[key];delete row[key];}
    }
    return result;
  };
  const actor={id:"600000000000000000000001",role:"Student Operations Admin",active:true,authenticated:true,mainAdminApproved:true,
    permissions:{internships:true,manageInternshipTasks:true,settings:true}};
  const start = new Date(Date.now()-60000);
  const student = {studentId:"600000000000000000000002",internId:"CNT-WEB-2026-00001",domain:"Web Development",
    planCode:"ONE_MONTH",durationDays:30,internshipStartedAt:start,internshipEndsAt:new Date(+start+30*DAY),
    internshipStatus:"active",dashboardStatus:"active",dashboardLoginEnabled:true,dashboardAccountLocked:false,
    mainAdminApproved:true,assessmentPassed:true,paymentVerified:true,paymentReconciliationRequired:false,
    paymentRefundAmount:0,studentOperationsApproved:true};
  const code={html:"<h1>Daily practice</h1>",css:"h1 {color: blue}",javascript:"console.log('ready')"};
  const input={workspaceMode:"frontend",planCode:"SIX_MONTHS",dayNumber:1,sequence:1,domain:student.domain,
    title:"Build a portfolio",topic:"Web development",description:"Build a responsive personal portfolio with HTML and CSS.",
    instructions:"Create a header and an accessible project gallery.",expectedOutcome:"A responsive portfolio page.",
    starterCode:code,taskType:"practical",difficulty:"beginner",estimatedMinutes:45,maximumPoints:100,passingPoints:1,
    maximumAttempts:10,learningObjectives:["Use semantic HTML"],evaluationRubric:[{criterion:"Task requirements",description:"Verify the output.",maximumPoints:100}],
    instructionPdf:{storageKey:"tasks/1234567890abcdef.pdf",sizeBytes:128,sha256:"a".repeat(64),fileName:"lesson.pdf"}};
  await assert.rejects(tasks.createStudentTask(db,{...actor,mainAdminApproved:false},input));
  await t.test("draft restoration, conflicting revisions and stale attempts",async()=>{
    const {draftStore,saveRevision}=load("../src/app/api/student/tasks/drafts.ts");
    const collection=draftStore(db);
    const initial={_id:"single-owner",revision:0,attemptCount:0,code,updatedAt:new Date()};
    assert.equal(await saveRevision(collection,initial),true);
    const next={...initial,revision:1,code:{...code,css:"body{color:red}"}};
    assert.equal(await saveRevision(collection,next),true);
    assert.equal(await saveRevision(collection,next),false);
    assert.deepEqual((await collection.findOne({_id:initial._id})).code,next.code);
    assert.equal(await saveRevision(collection,{...initial,attemptCount:1}),true);
    assert.equal(await saveRevision(collection,next),false);
  });
  const draft=await tasks.createStudentTask(db,actor,input);
  const published=await tasks.publishStudentTask(db,actor,draft.taskId,draft.__v);
  assert.equal(published.status,"published");
  await t.test("shared domain/day index and duplicate write handling", async()=>{
    const index=Task.schema.indexes().find(([,opts])=>opts.name==="unique_shared_frontend_day");
    assert.deepEqual(index[0],{domainKey:1,dayNumber:1});
    assert.equal(index[1].unique,true);
    assert.equal(index[1].partialFilterExpression.workspaceMode,"frontend");
    const insert=t.mock.method(Task.collection,"insertOne",async()=>{throw Object.assign(new Error("Duplicate slot"),{code:11000});});
    try {await assert.rejects(tasks.createStudentTask(db,actor,input),{code:"DUPLICATE_TASK_SLOT"});}
    finally {insert.mock.restore();}
  });
  assert.equal(published.starterCode.html,code.html);
  const {taskId}=published;
  for (const [planCode,durationDays] of [["ONE_MONTH",30],["THREE_MONTHS",90],["SIX_MONTHS",180]]) {
    await t.test(planCode+" day boundaries",()=>{
      const term={...student,planCode,durationDays,internshipEndsAt:new Date(+start+durationDays*DAY)};
      const last=new Date(+term.internshipEndsAt-1);
      assert.equal(tasks.getStudentTaskCurrentDay(term,last),durationDays);
      const slot = {...published.toObject(), dayNumber:durationDays};
      assert.equal(tasks.serializeStudentTask(slot,term,last).dayNumber,durationDays);
      assert.equal(tasks.serializeStudentTask(slot,term,new Date(+start+DAY)),null);
      assert.equal(tasks.serializeStudentTask({...slot,dayNumber:durationDays+1},term,last),null);
      assert.equal(tasks.serializeStudentTask(slot,{...term,domain:"Design"},last),null);
      assert.throws(()=>tasks.assertStudentTaskEnrollment({...term,paymentVerified:false}));
    });
  }
  const futureDraft=await tasks.createStudentTask(db,actor,{...input,dayNumber:2});
  const future=await tasks.publishStudentTask(db,actor,futureDraft.taskId,futureDraft.__v);
  await assert.rejects(work.submitStudentTask(db,student,{taskId:future.taskId,code,idempotencyKey:randomUUID()}));
  if (process.env.TASK_BROWSER==="1") {
    const {checkDailyTasks}=await import("./daily-tasks.browser.mjs");
    await t.test("desktop and mobile task workspace, autosave, restoration and sandbox",()=>checkDailyTasks({
      student,task:tasks.serializeStudentTask(published,student),plans:tasks.getStudentTaskPlans(),code
    }));
  }
  const payload={taskId,code,idempotencyKey:randomUUID()};
  const submitted=await work.submitStudentTask(db,student,payload);
  const repeated=await work.submitStudentTask(db,student,payload);
  assert.equal(repeated.submissionId,submitted.submissionId);
  assert.equal(repeated.attemptCount,1);
  const review=(doc,action,feedback)=>work.reviewStudentSubmission(db,actor,student,{
    action,feedback,submissionId:doc.submissionId,expectedVersion:doc.__v});
  await assert.rejects(review(submitted,"reject","no"));
  const rejected=await review(submitted,"reject","Add the required navigation links.");
  assert.equal(rejected.status,"rejected");
  const revised=await work.submitStudentTask(db,student,{...payload,code:{...code,html:"<nav>Projects</nav>"},idempotencyKey:randomUUID()});
  assert.equal(revised.attemptCount,2);
  assert.equal((await work.calculateStudentTaskProgress(db,student)).totalTasksApproved,0);
  const approved=await review(revised,"approve","Navigation verified.");
  assert.equal(approved.status,"approved");
  assert.equal((await work.calculateStudentTaskProgress(db,student)).totalTasksApproved,1);
  await assert.rejects(work.submitStudentTask(db,student,{...payload,idempotencyKey:randomUUID()}));
  for (const path of ["student","student-admin"]) {
    const route=load("../src/app/api/"+path+"/tasks/route.ts");
    const response=await route.GET(new NextRequest("http://localhost:3000/api/"+path+"/tasks"));
    assert.ok([401,403].includes(response.status),String(response.status));
  }
});
