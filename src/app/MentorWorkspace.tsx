"use client";
import {useEffect,useState,useRef} from "react";
import {MessagesSquare,Send,CheckCheck,ArrowLeft} from "lucide-react";
type Thread={_id:string,name:string,internId:string,domain:string,plan:string,start:string,end:string,days:number,seq:number,studentUnread:number,adminUnread:number,resolved:boolean,waiting:boolean};
type Message={seq:number,admin:boolean,author:string,text:string,sent:string};
type Chat={active:boolean,thread:Thread|null,mentor?:string,messages:Message[],more:boolean};
type Inbox={stats:Record<string,number>,domains:string[],rows:Thread[],count:number};
const field="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm disabled:opacity-50";
async function request<T>(url:string,input?:object):Promise<T>{
 const res=await fetch(url,{cache:"no-store",...(input?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)}:{})});
 const json=await res.json();
 if(!res.ok)throw new Error(json.message||"Could not load messages.");
 return json.data;
}
function usePoll<T>(url:string,revision:number){
 const [result,set]=useState<{url:string,data:T}>();
 const [error,fail]=useState("");
 useEffect(()=>{
   if(!url)return;
   let dead=false,busy=false,delay=10000;
   let timer:ReturnType<typeof setTimeout>;
   async function tick(){
     if(dead||busy||document.hidden)return;
     clearTimeout(timer);
     busy=true;
     try{
       const data=await request<T>(url);
       if(!dead){set({url,data});fail("");delay=10000}
     }catch(e){if(!dead)fail(e instanceof Error?e.message:"Reconnecting…");delay=Math.min(60000,delay*2)}
     finally{busy=false;if(!dead)timer=setTimeout(tick,delay)}
   }
   timer=setTimeout(tick,200);
   document.addEventListener("visibilitychange",tick);
   return ()=>{dead=true;clearTimeout(timer);document.removeEventListener("visibilitychange",tick)};
 },[url,revision]);
 return {data:result?.url===url?result.data:undefined,error};
}
function Conversation({admin,id,url,revision,refresh}:{admin:boolean,id:string,url:string,revision:number,refresh:()=>void}){
 const {data,error}=usePoll<Chat>(url+"?id="+id,revision);
 const [older,setOlder]=useState<Message[]>([]);
 const [more,setMore]=useState(true);
 const [text,write]=useState("");
 const [pending,setPending]=useState("");
 const [notice,setNotice]=useState("");
 const key=useRef("");
 const box=useRef<HTMLDivElement>(null);
 const t=data?.thread;
 const unread=(admin?t?.adminUnread:t?.studentUnread)??0;
 const messages=[...older,...(data?.messages??[])];
 useEffect(()=>{if(box.current)box.current.scrollTop=box.current.scrollHeight},[t?.seq]);
 async function act(action:string){
   setPending(action);setNotice("");
   try{
     if(action==="older"){
       const history=await request<Chat>(url+"?id="+id+"&before="+messages[0].seq);
       setOlder([...history.messages,...older]);setMore(history.more);
     }else{
       if(action==="send"&&!key.current)key.current=crypto.randomUUID();
       await request(url,{action,id,seq:t?.seq,text,clientId:key.current});
       if(action==="send"){write("");key.current=""}
       refresh();
     }
   }catch(e){setNotice(e instanceof Error?e.message:"Please retry.")}
   finally{setPending("")}
 }
 return <section className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white">
 <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-4">
 <div><b>{admin?t?.name:data?.mentor||"Mentor Connect"}</b>
 <p className="text-sm text-slate-500">{admin&&t?t.internId+" · "+t.domain+" · "+t.plan.replaceAll("_"," "):"CyberNet Technology"}</p>
 {admin&&t&&<p className="text-xs text-slate-500">{new Date(t.start).toLocaleDateString()} – {new Date(t.end).toLocaleDateString()} · Day {Math.min(t.days,1+Math.floor((Date.now()-Date.parse(t.start))/86400000))}</p>}</div>
 {unread>0&&<button disabled={!!pending} className={field} onClick={()=>act("read")}><CheckCheck size={15} className="inline"/> {unread} unread · Mark read</button>}
 {admin&&t?<button disabled={!!pending} className={field} onClick={()=>act(t.resolved?"reopen":"resolve")}>{t.resolved?"Reopen":"Resolve"}</button>:t?.resolved&&<span>Resolved</span>}
 </header>
 <div ref={box} className="h-[45dvh] space-y-3 overflow-y-auto bg-slate-50 p-4">
 {data?.more&&more&&<button className={field} disabled={!!pending} onClick={()=>act("older")}>Earlier messages</button>}
 {!data&&!error&&"Loading conversation…"}
 {data&&!messages.length&&<p>Ask your mentor about tasks, code, assessments or projects.</p>}
 {messages.map(m=><article key={m.seq} className={"w-fit max-w-[88%] rounded-xl px-4 py-3 shadow-sm "+(admin===m.admin?"ml-auto bg-blue-700 text-white":"bg-white text-slate-800")}>
 <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text}</p>
 <small className="opacity-80">{m.author} · {new Date(m.sent).toLocaleString()}</small></article>)}
 </div>
 {(notice||error)&&<p role="alert" className="p-3 text-red-700">{notice||error}</p>}
 {data?.active?<form className="flex items-end gap-2 p-3" onSubmit={e=>{e.preventDefault();void act("send")}}>
 <textarea aria-label="Message" placeholder="Write a message…" rows={2} className={field+" min-w-0 flex-1"} disabled={!!pending} maxLength={2000} value={text} onChange={e=>{write(e.target.value);key.current=""}}/>
 <button disabled={!!pending||!text.trim()||!!error} className="rounded-lg bg-blue-700 px-3 py-3 text-white disabled:opacity-50"><Send className="inline" size={16}/> {pending==="send"?"Sending…":"Send"}</button></form>:data&&<p className="p-3">Enrollment inactive · Read only</p>}
 </section>
}
export default function MentorWorkspace({admin}:{admin:boolean}){
 const [id,select]=useState("");
 const [page,go]=useState(1);
 const [filters,set]=useState({domain:"",plan:"",q:""});
 const [revision,update]=useState(0);
 const url=admin?"/api/student-admin/mentor":"/api/student/mentor";
 const {data,error}=usePoll<Inbox>(admin?url+"?"+new URLSearchParams({...filters,page:String(page)}):"",revision);
 return <div className="mx-auto max-w-6xl space-y-4 text-slate-900">
 <h1 className="rounded-xl bg-blue-950 p-4 text-xl font-semibold text-white"><MessagesSquare className="mr-2 inline"/>Mentor Connect</h1>
 {admin&&data&&<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Object.entries(data.stats).filter(([k])=>k!=="_id").map(([k,v])=><div key={k} className="rounded-xl border border-slate-200 bg-white p-3 text-sm capitalize">{k==="waiting"?"Awaiting reply":k}<strong className="block text-xl">{v}</strong></div>)}</div>}
 <div className={admin?"grid gap-3 lg:grid-cols-[320px_1fr]":""}>
 {admin&&<aside className={"space-y-2 rounded-xl border border-slate-200 bg-white p-3 "+(id?"hidden lg:block":"")}>
 <input className={field+" w-full"} placeholder="Name, Intern ID or domain" value={filters.q} onChange={e=>{set({...filters,q:e.target.value});go(1)}}/>
 {(["domain","plan"] as const).map(k=><select key={k} className={field+" w-full"} value={filters[k]} onChange={e=>{set({...filters,[k]:e.target.value});go(1)}}><option value="">All {k}s</option>{(k==="domain"?data?.domains:["ONE_MONTH","THREE_MONTHS","SIX_MONTHS"])?.map(x=><option key={x} value={x}>{x.replaceAll("_"," ")}</option>)}</select>)}
 {error||(!data?"Loading inbox…":!data.rows.length?"No conversations found.":"")}
 <div className="max-h-[48dvh] overflow-y-auto">{data?.rows.map(t=><button className={"block w-full rounded-lg p-3 text-left text-sm hover:bg-blue-50 "+(id===t._id?"bg-blue-100":"")} key={t._id} onClick={()=>select(t._id)}><strong>{t.name}</strong> {t.adminUnread>0&&<b className="text-blue-700">{t.adminUnread} unread</b>}<br/>{t.internId} · {t.resolved?"Resolved":t.waiting?"Awaiting reply":"Replied"}</button>)}</div>
 <button className={field} disabled={page===1} onClick={()=>go(page-1)}>Previous</button> {page} <button className={field} disabled={page*20>=(data?.count??0)} onClick={()=>go(page+1)}>Next</button></aside>}
 {admin&&id&&<button className="text-left lg:hidden" onClick={()=>select("")}><ArrowLeft className="inline"/> Inbox</button>}
 {id||!admin?<Conversation key={id} {...{id,admin,url,revision}} refresh={()=>update(n=>n+1)}/>:<p className="hidden self-center text-center lg:block">Select a conversation to review and reply.</p>}
 </div></div>
}
