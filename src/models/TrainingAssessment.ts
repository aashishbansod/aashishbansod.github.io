import "server-only";
import {connectStudentDB} from "@/lib/student-db";
import {ensure} from "@/lib/training-request";
import {createHash} from "node:crypto";
export const DAY=86400000;
export const limits={ONE_MONTH:6,THREE_MONTHS:18,SIX_MONTHS:36};
export type Plan=keyof typeof limits;
export function windowFor(start:Date,end:Date,n:number){
  const opens=+start+(n*5-1)*DAY;
  ensure(Number.isInteger(n)&&n>=1&&n<=36&&opens<+end,"Invalid assessment number.");
  return {opens:new Date(opens),end};
}
export const key=(domain:string)=>domain.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
export const identifier=(domain:string,n:number)=>createHash("sha256").update(JSON.stringify([key(domain),n])).digest("hex");
export type MCQ={prompt:string;options:string[];correct:number};
export type Quiz={_id:string;domain:string;number:number;title:string;questions:MCQ[];status:"draft"|"published"|"archived";
  version:number;by:string;updatedAt:Date;publishedAt?:Date;publishedBy?:string};
export type Attempt={_id:string;quiz:string;studentId:string;enrollmentId:string;name:string;internId:string;domain:string;plan:Plan;number:number;
  started:Date;expires:Date;end:Date;answers:number[];revision:number;submitted?:Date;score?:number;released?:Date;reviewer?:string};
export function validateQuestions(value:unknown){
  ensure(Array.isArray(value)&&value.length===30,"Exactly 30 questions required.");
  const prompts=new Set<string>();
  return value.map((item,index):MCQ=>{
    const valid=(v:unknown,max:number)=>typeof v==="string"&&v.trim().length>0&&v.length<=max;
    ensure(valid(item?.prompt,2000)&&!prompts.has(key(item.prompt))&&Array.isArray(item.options)&&item.options.length===4&&
      item.options.every((x:unknown)=>valid(x,500))&&new Set(item.options.map(key)).size===4&&Number.isInteger(item.correct)&&item.correct>=0&&item.correct<4,
      "Check question "+(index+1)+". Use a unique prompt, four distinct options and one answer index from 0 to 3.");
    prompts.add(key(item.prompt));
    return {prompt:item.prompt.trim(),options:item.options.map((x:string)=>x.trim()),correct:item.correct};
  });
}
export async function assessmentStore(){
  const connection=await connectStudentDB();
  ensure(connection.db,"Assessment storage unavailable.",503);
  return {quizzes:connection.db.collection<Quiz>("training_assessments"),attempts:connection.db.collection<Attempt>("training_assessment_attempts")};
}
export const grade=(quiz:Quiz,answers:number[])=>quiz.questions.reduce((sum,q,i)=>sum+Number(q.correct===answers[i]),0);
export async function finish(store:Awaited<ReturnType<typeof assessmentStore>>,quiz:Quiz,row:Attempt,answers?:number[]){
  if(row.submitted)return row;
  const now=new Date();
  const expired=+row.expires<=+now;
  if(!expired&&!answers)return row;
  const final=expired?row.answers:answers!;
  const update={answers:final,submitted:expired?row.expires:now,score:grade(quiz,final),revision:row.revision+1};
  const saved=await store.attempts.updateOne({_id:row._id,revision:row.revision,submitted:{$exists:false}},{$set:update});
  ensure(saved.matchedCount,"Attempt changed. Refresh to recover.",409);
  return {...row,...update};
}
export async function fiveDayProgress(enrollment:{domain:string;studentId:string;internId:string;durationDays:number;internshipStartedAt:Date;internshipEndsAt:Date;evidence:{enrollmentId:string}},now:Date){
  const db=await assessmentStore();
  const count=enrollment.durationDays/5;
  const ids=Array.from({length:count},(_,i)=>identifier(enrollment.domain,i+1));
  const [quizzes,attempts]=await Promise.all([
    db.quizzes.find({_id:{$in:ids},publishedAt:{$lte:now}},{maxTimeMS:8000}).toArray(),
    db.attempts.find({enrollmentId:enrollment.evidence.enrollmentId,studentId:enrollment.studentId},{limit:37,maxTimeMS:8000}).toArray()
  ]);
  const completedWeeks:number[]=[];
  const records=await Promise.all(ids.map(async(id,i)=>{
    const weekNumber=i+1;
    const {opens:startAt,end:dueAt}=windowFor(enrollment.internshipStartedAt,enrollment.internshipEndsAt,weekNumber);
    const quiz=quizzes.find(q=>q._id===id);
    const attempt=attempts.find(row=>row.quiz===id);
    const row=attempt&&quiz?await finish(db,quiz,attempt):null;
    const verified=!!(quiz&&row?.submitted&&row.internId===enrollment.internId&&row.number===weekNumber&&row.domain===enrollment.domain&&
      row.started>=startAt&&row.started>=quiz.publishedAt!&&row.started<dueAt&&+row.expires===Math.min(+row.started+900000,+dueAt)&&
      row.submitted>=row.started&&row.submitted<=row.expires&&row.submitted<=now&&row.answers.length===30&&quiz.questions.length===30&&grade(quiz,row.answers)===row.score);
    if(verified)completedWeeks.push(weekNumber);
    return {assessmentId:quiz?._id??null,title:quiz?.title??"Assessment "+weekNumber,weekNumber,startAt,dueAt,
      status:verified?"completed":now>=dueAt?"missed":row?"in-progress":!quiz?"not-published":now<startAt?"upcoming":"available",
      verified,answerKeyAvailable:!!row?.released,answerKeyReleasedAt:row?.released??null,reviewStatus:row?.released?"released":verified?"pending":null};
  }));
  const completed=completedWeeks.length,percentage=Math.floor(completed/count*100),released=records.filter(r=>r.answerKeyAvailable).length;
  return {curriculum:"five-day" as const,records,expectedAssessments:count,scheduledAssessments:quizzes.length,verifiedAssessments:completed,completedAssessments:completed,
    missedAssessments:records.filter(r=>r.status==="missed").length,unpublishedAssessments:count-quizzes.length,pendingReviewCount:completed-released,
    releasedAnswerKeyCount:released,percentage,completionPercentage:percentage,maximumWeekNumber:count,completedWeeks,progressVerified:true,
    blockers:[] as string[],completionPolicyVerified:false};
}
