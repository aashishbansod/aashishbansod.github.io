import {NextRequest} from "next/server";
import {body,enrollment,ensure,respond} from "@/lib/training-request";
import {requireStudentAdminPermissions} from "@/lib/student-admin-auth";
import {mentorStore,postMessage,type Thread} from "@/models/Mentor";
import {getStudentAdminModel} from "@/models/StudentAdmin";
import {getStudentOperationsModel,canStudentOperationsAccessTrainingModule} from "@/models/StudentOperations";
import Student from "@/models/Student";
import connectDB from "@/lib/db";

async function active(t:Thread){
 if(+t.start>Date.now()||+t.end<=Date.now())return false;
 await connectDB();
 const op=await (await getStudentOperationsModel()).findOne({mainStudentId:t.studentId}).lean();
 return !!op&&canStudentOperationsAccessTrainingModule(op,"mentor")&&!!await Student.exists({
   _id:t.studentId,enrollmentId:t.enrollmentId,dashboardStudentId:t.internId,
   dashboardStatus:"active",dashboardLoginEnabled:true,operationsSyncStatus:"synced",dashboardAccountLocked:false,
   internshipStartedAt:t.start,internshipEndsAt:t.end
 });
}
export function mentor(req:NextRequest,admin:boolean){
 return respond(req,async()=>{
   const user=admin?await requireStudentAdminPermissions(req,["students","internships","manageMentorConnect"]):null;
   const student=admin?null:await enrollment(req,"mentor");
   const query=req.nextUrl.searchParams;
   const input=req.method==="POST"?await body(req,16000):null;
   const requested=input?.id??query.get("id");
   const id=student?.enrollmentId??String(requested??"");
   ensure(!student||(!requested||requested===id)&&id.length>0,"Conversation unavailable.",403);
   const {threads,messages}=await mentorStore();
   if(user&&!id&&!input){
     const page=Number(query.get("page")||1);
     ensure(Number.isInteger(page)&&page>=1&&page<=10000,"Invalid page.");
     const q=query.get("q")?.trim().slice(0,80).replace(/[^\p{L}\p{N} _-]/gu,"").trim();
     const domain=query.get("domain"),plan=query.get("plan");
     const filter={...(domain?{domain}:{}),...(plan?{plan}:{}),...(q?{$or:["name","internId","domain"].map(k=>({[k]:new RegExp(q,"i")}))}:{})};
     const [result]=await threads.aggregate([{$facet:{
       domains:[{$group:{_id:"$domain"}},{$sort:{_id:1}}],
       rows:[{$match:filter},{$sort:{updated:-1,_id:1}},{$skip:(page-1)*20},{$limit:20}],
       count:[{$match:filter},{$count:"n"}],
       stats:[{$group:{_id:null,total:{$sum:1},unread:{$sum:{$cond:[{$gt:["$adminUnread",0]},1,0]}},waiting:{$sum:{$cond:["$waiting",1,0]}},resolved:{$sum:{$cond:["$resolved",1,0]}}}}]
     }}]).toArray();
     return {rows:result.rows.map((row:Thread)=>({...row,currentDay:Math.min(row.days,Math.max(1,1+Math.floor((Date.now()- +row.start)/86400000)))})),domains:result.domains.map((d:{_id:string})=>d._id),count:result.count[0]?.n??0,stats:result.stats[0]??{total:0,unread:0,waiting:0,resolved:0}};
   }
   ensure(/^[a-f\d]{24}$/i.test(id),"Invalid enrollment.",403);
   const thread=await threads.findOne({_id:id});
   ensure(student?(!thread||thread.studentId===student.studentId&&thread.internId===student.internId):thread,"Conversation unavailable.",404);
   if(input){
     if(input.action==="send"){
       if(!student)ensure(thread&&await active(thread),"Enrollment unavailable.",403);
       const {studentId,internId,enrollmentId,domain,plan,days,start,end,name}=student??thread!;
       await postMessage({studentId,internId,enrollmentId,domain,plan,days,start,end,name},user?.adminId??"",user?.fullName??name,input);
     }else{
       ensure(thread&&input.seq===thread.seq,"Refresh this conversation.",409);
       const resolve=input.action==="resolve";
       ensure(input.action==="read"||user&&(resolve||input.action==="reopen"),"Action unavailable.",403);
       const update=input.action==="read"?(admin?{adminUnread:0}:{studentUnread:0}):{resolved:resolve,waiting:!resolve};
       const result=await threads.updateOne({_id:id,seq:thread.seq},{$set:update});
       ensure(result.matchedCount,"Refresh this conversation.",409);
     }
     return {ok:true};
   }
   const before=Number(query.get("before")||Number.MAX_SAFE_INTEGER);
   ensure(Number.isSafeInteger(before)&&before>0,"Invalid cursor.");
   const rows=thread?await messages.aggregate([{$match:{enrollmentId:id,seq:{ $lt:before,$lte:thread.seq}}},{$sort:{seq:-1}},{$limit:31}]).toArray():[];
   const advisor=student?await (await getStudentAdminModel()).findOne({isActive:true,isEmailVerified:true,registrationStatus:"active",mainAdminApprovalStatus:"approved","permissions.students":true,"permissions.internships":true,"permissions.manageMentorConnect":true}).select("fullName").lean():null;
   return {thread:thread?{...thread,currentDay:Math.min(thread.days,Math.max(1,1+Math.floor((Date.now()- +thread.start)/86400000)))}:null,mentor:advisor?.fullName,active:student?true:thread?await active(thread):false,more:rows.length>30,messages:rows.slice(0,30).reverse()};
 });
}
