import { NextRequest } from "next/server";
import {body,enrollment,ensure,respond} from "@/lib/training-request";
import {assessmentStore,finish,identifier,windowFor,key,type Attempt} from "@/models/TrainingAssessment";

async function handle(req:NextRequest){
  const student=await enrollment(req,"assessments");
  if(student.curriculum!=="five-day"){
    ensure(req.method==="GET","Use your original schedule.",403);
    return {legacy:true};
  }
  const {domain,studentId,internId,name,enrollmentId,plan,start,end,days}=student;
  ensure(domain&&enrollmentId&&name,"Enrollment incomplete.",403);
  const db=await assessmentStore();
  const count=days/5;
  const owner={studentId,enrollmentId,internId};
  if(req.method==="GET"){
    const ids=Array.from({length:count},(_,i)=>identifier(domain,i+1));
    const [bank,attempts]=await Promise.all([
      db.quizzes.find({_id:{$in:ids},publishedAt:{$lte:new Date()}},{maxTimeMS:8000}).toArray(),
      db.attempts.find(owner,{limit:37,maxTimeMS:8000}).toArray()
    ]);
    const rows=await Promise.all(ids.map(async(id,i)=>{
      const number=i+1;
      const {opens}=windowFor(start,end,number);
      const quiz=bank.find(q=>q._id===id);
      const attempt=attempts.find(row=>row.quiz===id);
      const active=quiz&&attempt?await finish(db,quiz,attempt):null;
      const status=active?.submitted?"completed":active?"in-progress":+opens>Date.now()?"locked":quiz?.status==="published"?"available":"not published";
      return {number,opens,title:quiz?.status==="published"||active?quiz?.title:"Assessment "+number,status,score:active?.score};
    }));
    return {rows,domain,count,end,plan};
  }
  const data=await body(req,4096);
  const n=Number(data.number);
  const {opens}=windowFor(start,end,n);
  ensure(+opens<=Date.now()&&Date.now()<+end,"Assessment locked.",403);
  const quiz=await db.quizzes.findOne({_id:identifier(domain,n),publishedAt:{$lte:new Date()}});
  ensure(quiz&&key(quiz.domain)===key(domain)&&quiz.number===n,"Assessment unavailable.",404);
  const _id=enrollmentId+":"+n;
  let row=await db.attempts.findOne({_id,...owner,quiz:quiz._id});
  if(!row){
    ensure(data.action==="start"&&quiz.status==="published","A published assessment is required.",409);
    const started=new Date();
    ensure(+started<+end,"Enrollment ended.",403);
    const fresh:Attempt={_id,...owner,name,domain,plan,quiz:quiz._id,number:n,started,end,
      expires:new Date(Math.min(+end,+started+900000)),revision:0,answers:Array(30).fill(-1)};
    await db.attempts.updateOne({_id},{$setOnInsert:fresh},{upsert:true});
    row=await db.attempts.findOne({_id,...owner,quiz:quiz._id});
    ensure(row,"Attempt unavailable.",409);
  }
  row=await finish(db,quiz,row);
  if(row.submitted)return {completed:true,score:row.score};
  if(data.action==="save"||data.action==="submit"){
    ensure(row.revision===data.revision,"Your attempt changed. Reload to recover.",409);
    const answers=data.answers;
    ensure(Array.isArray(answers)&&answers.length===30&&answers.every(i=>Number.isInteger(i)&&i>=-1&&i<=3),"Invalid answers.");
    if(data.action==="submit"){
      const result=await finish(db,quiz,row,answers);
      return {completed:true,score:result.score};
    }
    const saved=await db.attempts.updateOne({_id,...owner,revision:row.revision,expires:{$gt:new Date()},submitted:{$exists:false}},{$set:{answers},$inc:{revision:1}});
    ensure(saved.matchedCount,"Reload to recover the latest saved answers.",409);
    return {revision:row.revision+1};
  }
  ensure(data.action==="start","Invalid action.");
  return {number:n,title:quiz.title,expires:+row.expires,answers:row.answers,revision:row.revision,
    questions:quiz.questions.map(({prompt,options})=>({prompt,options}))};
}
export function GET(req:NextRequest){return respond(req,()=>handle(req))}
export function POST(req:NextRequest){return respond(req,()=>handle(req))}
