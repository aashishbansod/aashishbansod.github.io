import {NextRequest} from "next/server";
import connectDB from "@/lib/db";
import Internship,{catalogDurationDays,INTERNSHIP_PLAN_CONFIG} from "@/models/Internship";
import {requireStudentAdminPermissions} from "@/lib/student-admin-auth";
import {ensure,body,respond} from "@/lib/training-request";
import {assessmentStore,identifier,key,limits,validateQuestions,finish,type Plan,type Quiz} from "@/models/TrainingAssessment";

async function catalog(){
  await connectDB();
  const rows=await Internship.find({status:"active",planCode:{$in:Object.keys(limits) as Plan[]}})
    .select("domain planCode price duration durationDays durationMonths currency priceInPaise").limit(5001).maxTimeMS(8000).lean();
  ensure(rows.length<=5000,"Check the internship catalog.",503);
  const groups=new Map<string,{name:string;max:number}>();
  for(const row of rows){
    const plan=INTERNSHIP_PLAN_CONFIG[row.planCode as Plan];
    if(!row.domain||!plan||row.price!==plan.price||catalogDurationDays(row)!==plan.durationDays)continue;
    const id=key(row.domain),prior=groups.get(id);
    if(id)groups.set(id,{name:prior?.name??row.domain.trim(),max:Math.max(prior?.max??0,plan.durationDays/5)});
  }
  return [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name));
}
async function handle(req:NextRequest){
  const admin=await requireStudentAdminPermissions(req,["internships","manageInternshipAssessments"]);
  ensure(admin.mainAdminApproved,"Approval required.",403);
  const publish=admin.effectivePermissions.settings===true;
  const review=admin.effectivePermissions.evaluateInternshipAssessments===true;
  const db=await assessmentStore();
  if(req.method==="GET"){
    const p=req.nextUrl.searchParams;
    const id=p.get("id");
    if(id){
      const quiz=await db.quizzes.findOne({_id:id});
      ensure(quiz,"Not found.",404);
      return quiz;
    }
    const attempts=p.get("view")==="submissions";
    ensure(!attempts||review,"Evaluation permission required.",403);
    const plan=p.get("plan") as Plan|null;
    const page=Number(p.get("page")||1);
    ensure(Number.isInteger(page)&&page>0&&page<=10000&&(!plan||Object.hasOwn(limits,plan)),"Invalid filters.");
    const filter:Record<string,unknown>={};
    if(p.get("domain"))filter.domain=p.get("domain");
    if(plan){if(attempts)filter.plan=plan;else filter.number={$lte:limits[plan]}}
    if(p.get("number")){
      const number=Number(p.get("number"));
      ensure(Number.isInteger(number)&&number>0&&number<=(plan?limits[plan]:36),"Invalid assessment number.");
      filter.number=number;
    }
    if(p.get("status")){
      if(attempts)filter.submitted={$exists:p.get("status")==="completed"};
      else filter.status=p.get("status");
    }
    const term=p.get("search")?.trim();
    if(term){
      const pattern=new RegExp(term.slice(0,80).replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),"i");
      filter.$or=(attempts?["name","internId","domain"]:["title","domain"]).map(field=>({[field]:pattern}));
    }
    const collection=attempts?db.attempts:db.quizzes;
    const [domains,total,rows,drafts,published,completed]=await Promise.all([
      catalog(),collection.countDocuments(filter),collection.aggregate([{$match:filter},{$sort:attempts?{started:-1,_id:1}:{updatedAt:-1,_id:1}},
        {$skip:(page-1)*12},{$limit:12},{$project:{questions:0,answers:0}}],{maxTimeMS:8000}).toArray(),
      db.quizzes.countDocuments({status:"draft"}),db.quizzes.countDocuments({status:"published"}),review?db.attempts.countDocuments({submitted:{$exists:true}}):null
    ]);
    return {domains,rows,total,drafts,published,completed,publish,review};
  }
  const data=await body(req);
  const by=admin.id,updatedAt=new Date();
  if(data.action==="finalize"){
    ensure(review,"Evaluation permission required.",403);
    const expired=await db.attempts.find({submitted:{$exists:false},expires:{$lte:updatedAt}},{limit:100}).toArray();
    for(const row of expired){
      const quiz=await db.quizzes.findOne({_id:row.quiz});
      if(quiz)await finish(db,quiz,row);
    }
    return {processed:expired.length};
  }
  const n=Number(data.number);
  ensure(typeof data.domain==="string"&&Number.isInteger(n)&&n>0&&n<=36,"Select a domain and number.");
  const selected=(await catalog()).find(item=>key(item.name)===key(String(data.domain)));
  ensure(selected&&n<=selected.max,"This assessment is outside the active domain plans.",409);
  const domain=selected.name,_id=identifier(domain,n);
  const current=await db.quizzes.findOne({_id});
  if(data.action==="save"){
    const questions=validateQuestions(data.questions);
    ensure(typeof data.title==="string"&&data.title.trim().length>0&&data.title.length<=140,"Title required.");
    const title=data.title.trim();
    if(!current){
      ensure(!data.version,"Draft missing.",409);
      const quiz:Quiz={_id,domain,number:n,status:"draft",title,questions,version:1,by,updatedAt};
      await db.quizzes.insertOne(quiz);
      return {_id};
    }
    ensure(current.status==="draft"&&current.version===data.version,"Slot occupied or draft changed.",409);
    const result=await db.quizzes.updateOne({_id,version:current.version,status:"draft"},{$set:{title,questions,by,updatedAt},$inc:{version:1}});
    ensure(result.matchedCount,"Draft changed.",409);
  }else{
    ensure(publish,"Publication permission required.",403);
    ensure(current&&current.version===data.version&&current.status!=="archived","Refresh this assessment.",409);
    ensure((data.action==="publish"&&current.status==="draft")||data.action==="archive","Invalid action.");
    if(data.action==="publish")validateQuestions(current.questions);
    const result=await db.quizzes.updateOne({_id,version:current.version,status:current.status},{$set:{by,updatedAt,...(data.action==="publish"?
      {status:"published" as const,publishedAt:updatedAt,publishedBy:by}:{status:"archived" as const})},$inc:{version:1}});
    ensure(result.matchedCount,"Assessment changed.",409);
  }
  return {_id};
}
export function GET(req:NextRequest){return respond(req,()=>handle(req))}
export function POST(req:NextRequest){return respond(req,()=>handle(req))}
