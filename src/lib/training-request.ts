import "server-only";
import {NextRequest,NextResponse} from "next/server";
import {getVerifiedStudentDashboardFromToken,STUDENT_DASHBOARD_AUTH_COOKIE_NAME,verifyAccessToken} from "@/lib/auth";
import {assertStudentAdminRequestOrigin,createStudentAdminAuthErrorResponse,isStudentAdminAuthError} from "@/lib/student-admin-auth";
import {requireStudentOperationsTrainingAccess,StudentOperationsServiceError} from "@/services/student-operations.service";
import Student from "@/models/Student";

export class TrainingError extends Error{
  constructor(message:string,readonly status=400){super(message)}
}
export function ensure(condition:unknown,message:string,status=400):asserts condition{
  if(!condition)throw new TrainingError(message,status);
}
export async function enrollment(req:NextRequest,module:"assessments"|"mentor"){
  const cookies=req.cookies.getAll(STUDENT_DASHBOARD_AUTH_COOKIE_NAME);
  const token=cookies.length===1?cookies[0].value:"";
  const auth=verifyAccessToken(token);
  ensure(auth?.sessionType==="student-dashboard" && auth.role==="student" && typeof auth.sessionVersion==="number" &&
    await getVerifiedStudentDashboardFromToken(token),"Sign in to your student dashboard.",401);
  const access=await requireStudentOperationsTrainingAccess({mainStudentId:auth.sub,sessionVersion:auth.sessionVersion,issuedAt:new Date(auth.iat*1000)},module);
  const projection=module==="mentor"?"fullName photoUrl enrollmentId enrolledDomain assessmentCurriculum internshipTrack":"fullName enrollmentId enrolledDomain assessmentCurriculum internshipTrack";
  const student=await Student.findOne({_id:auth.sub,dashboardStudentId:auth.identifier,dashboardSessionVersion:auth.sessionVersion})
    .select(projection).maxTimeMS(8000).lean().exec();
  const start=access.internshipStartedAt,end=access.internshipEndsAt;
  ensure(student && start && end && +start<=Date.now() && +end>Date.now() && +end- +start===access.plan.durationDays*86400000,"Active enrollment required.",403);
  return {studentId:auth.sub,internId:auth.identifier,name:student.fullName,...(module==="mentor"?{avatar:student.photoUrl}:{}),domain:student.enrolledDomain||student.internshipTrack,
    enrollmentId:String(student.enrollmentId??""),curriculum:student.assessmentCurriculum,plan:access.plan.code,days:access.plan.durationDays,start,end};
}
export async function body(req:NextRequest,limit=300000):Promise<Record<string,unknown>>{
  ensure(req.headers.get("content-type")?.split(";")[0]==="application/json","JSON required.",415);
  const reader=req.body?.getReader();
  ensure(reader,"Request body required.");
  const chunks:Buffer[]=[];
  let size=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    ensure(size<=limit,"Request too large.",413);
    chunks.push(Buffer.from(value));
  }
  const parsed=JSON.parse(Buffer.concat(chunks).toString());
  ensure(parsed&&typeof parsed==="object"&&!Array.isArray(parsed),"Invalid request.");
  return parsed;
}
export async function respond(req:NextRequest,run:()=>Promise<unknown>){
  const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
  try{
    assertStudentAdminRequestOrigin(req);
    const data=await run();
    return NextResponse.json({success:true,data,now:Date.now()},{headers});
  }catch(error){
    if(isStudentAdminAuthError(error))return createStudentAdminAuthErrorResponse(error);
    const status=error instanceof TrainingError?error.status:error instanceof StudentOperationsServiceError?error.statusCode:
      error instanceof SyntaxError?400:error instanceof Error && "code" in error && error.code===11000?409:503;
    return NextResponse.json({success:false,message:error instanceof TrainingError?error.message:
      status===409?"Record already exists. Refresh and retry.":status===401?"Sign in again.":status===403?"Access denied.":"Request unavailable. Refresh and retry."},{status,headers});
  }
}
