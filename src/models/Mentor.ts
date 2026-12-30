import "server-only";
import {createHash} from "node:crypto";
import {connectStudentDB} from "@/lib/student-db";
import {ensure,enrollment} from "@/lib/training-request";

type Profile=Omit<Awaited<ReturnType<typeof enrollment>>,"curriculum">;
export type Thread=Profile & {_id:string,seq:number,adminUnread:number,studentUnread:number,resolved:boolean,waiting:boolean,updated:Date,lastMessage?:string,lastMessageAt?:Date,lastMessageAdmin?:boolean};
type Message={_id:string,enrollmentId:string,seq:number,admin:boolean,author:string,text:string,sent:Date};
let ready:Promise<unknown>|undefined;
export async function mentorStore(){
 const connection=await connectStudentDB();
 const db=connection.db!;
 const threads=db.collection<Thread>("mentor_conversations"), messages=db.collection<Message>("mentor_messages");
 ready??=Promise.all([
   messages.createIndex({enrollmentId:1,seq:-1},{unique:true}),
   messages.createIndex({enrollmentId:1,admin:1,sent:-1}),
   threads.createIndex({updated:-1,_id:1}),
   threads.createIndex({domain:1,plan:1,updated:-1}),
   threads.createIndex({adminUnread:1}),
   threads.createIndex({adminUnread:1,updated:-1,_id:1}),
   threads.createIndex({resolved:1,start:1,end:1,updated:-1})
 ]).catch(e=>{ready=undefined;throw e});
 await ready;
 return {threads,messages,connection};
}
export async function postMessage(profile:Profile,adminId:string,author:string,input:Record<string,unknown>){
 const admin=!!adminId;
 const text=typeof input.text==="string"?input.text.normalize("NFKC").replace(/\r\n?/g,"\n").trim():"";
 ensure(text.length>0&&text.length<=2000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)&&typeof input.clientId==="string"&&/^[a-z0-9-]{16,64}$/i.test(input.clientId),"Enter 1–2000 characters and a valid message ID.");
 const {threads,messages,connection}=await mentorStore();
 const enrollmentId=profile.enrollmentId;
 const _id=createHash("sha256").update(JSON.stringify([enrollmentId,admin,adminId||profile.studentId,input.clientId])).digest("hex");
 const session=await connection.startSession();
 try{
   await session.withTransaction(async()=>{
     const previous=await messages.findOne({_id},{session});
     if(previous){ensure(previous.text===text,"Message ID already used.",409);return}
     const old=await threads.findOne({_id:enrollmentId},{session});
     ensure(old?old.studentId===profile.studentId&&old.internId===profile.internId:!admin,"Unknown conversation.",404);
     const sent=new Date();
     ensure(+profile.end>+sent,"Enrollment has ended.",403);
     const recent=await messages.countDocuments({enrollmentId,admin,sent:{$gt:new Date(+sent-60000)}},{session,limit:12});
     ensure(recent<12,"Please wait a minute before sending another message.",429);
     const seq=(old?.seq??0)+1;
     await threads.updateOne({_id:enrollmentId},{$set:{...profile,seq,updated:sent,lastMessage:text,lastMessageAt:sent,lastMessageAdmin:admin,resolved:false,waiting:!admin,
       adminUnread:(old?.adminUnread??0)+Number(!admin),studentUnread:(old?.studentUnread??0)+Number(admin)}},{upsert:true,session});
     await messages.insertOne({_id,enrollmentId,seq,admin,author,text,sent},{session});
   });
 }finally{await session.endSession()}
}
