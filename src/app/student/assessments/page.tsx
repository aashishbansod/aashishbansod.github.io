"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {Clock3,LockKeyhole,ClipboardCheck,RefreshCw} from "lucide-react";
import Legacy from "../assessment/page";

const api="/api/student/assessments";
const monotonicNow=()=>performance.now();
const button="rounded-xl border border-blue-200 bg-white px-4 py-2 text-sm font-semibold text-blue-900 disabled:opacity-45";
type Entry={number:number;title:string;opens:string;status:string;score?:number};
type Schedule={legacy?:boolean;domain:string;rows:Entry[];count:number};
type Session={number:number;title:string;expires:number;revision:number;questions:{prompt:string;options:string[]}[];answers:number[];completed?:boolean};
async function call<T>(payload?:unknown){
  const response=await fetch(api,{cache:"no-store",signal:AbortSignal.timeout(12000),...(payload?{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}:{})});
  const result=await response.json();
  if(!response.ok||!result.success)throw Error(result.message||"Cannot load assessments.");
  return {data:result.data as T,now:Number(result.now)};
}
export default function Assessments(){
  const [data,setData]=useState<Schedule>();
  const [exam,setExam]=useState<Session>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const close=useCallback(()=>{setExam(undefined);setData(undefined)},[]);
  const refresh=useCallback(async()=>{
    try{setData((await call<Schedule>()).data);setError("")}catch(e){setError((e as Error).message)}
  },[]);
  useEffect(()=>{const initial=setTimeout(()=>void refresh(),0);const timer=setInterval(()=>{if(!exam&&document.visibilityState==="visible")void refresh()},60000);return()=>{clearTimeout(initial);clearInterval(timer)}},[refresh,exam]);
  async function start(number:number){
    setBusy(true);
    try{
      const {data:session,now}=await call<Session>({action:"start",number});
      if(session.completed){await refresh();return}
      setExam({...session,expires:monotonicNow()+session.expires-now});
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  if(data?.legacy)return <Legacy/>;
  if(exam)return <Test session={exam} close={close}/>;
  const completed=data?.rows.filter(row=>row.status==="completed").length??0;
  return <main className="min-h-screen space-y-5 bg-slate-50 p-4 text-slate-900 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-linear-to-br from-slate-950 via-blue-950 to-blue-700 p-6 text-white">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-blue-200">{data?.domain}</p><h1 className="my-2 text-3xl font-bold">Assessments</h1>
      <p className="text-sm">30 questions · 15 minutes · One attempt</p></div>
      <button className={button} onClick={refresh}><RefreshCw size={16} className="mr-2 inline"/>Refresh</button>
    </header>
    {error?<p role="alert">{error}</p>:!data?<p role="status">Loading assessments…</p>:<>
    <div className="rounded-2xl border bg-white p-5"><strong>{completed} of {data.count} completed</strong>
      <progress className="mt-3 block w-full accent-blue-700" value={completed} max={data.count}/>
      <p className="mt-2 text-sm text-slate-600">Complete every assessment before your internship ends. No negative marking or minimum score.</p></div>
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{data.rows.map(row=>{
      const enabled=["available","in-progress"].includes(row.status);
      return <article key={row.number} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between text-sm font-semibold text-blue-800">Day {row.number*5}
        {row.status==="locked"?<LockKeyhole size={18}/>:<ClipboardCheck size={18}/>}</div>
        <h2 className="my-3 break-words font-bold">{row.title}</h2><p className="mb-4 text-xs text-slate-600">Unlocks {new Date(row.opens).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST</p>
        <button className={button+" capitalize"} disabled={busy||!enabled} onClick={()=>{
          if(row.status==="in-progress"||confirm("Start your single timed attempt? The timer continues if you leave."))void start(row.number)
        }}>{row.status==="available"?"Start assessment":row.status==="in-progress"?"Resume":row.status}{row.score!==undefined?" · "+row.score+"/30":""}</button>
      </article>
    })}</section></>}
  </main>;
}

function Test({session,close}:{session:Session;close:()=>void}){
  const [answers,setAnswers]=useState(session.answers);
  const [position,setPosition]=useState(0);
  const [time,setTime]=useState(()=>Math.max(0,Math.ceil((session.expires-performance.now())/1000)));
  const [status,setStatus]=useState("Saved");
  const state=useRef({answers,dirty:false,sending:false,submit:false,revision:session.revision,conflict:false});
  const [locked,setLocked]=useState(false);
  const sync=useCallback(async()=>{
    const s=state.current;
    if(s.sending||s.conflict||(!s.dirty&&!s.submit))return;
    s.sending=true;
    const snapshot=s.answers;
    setStatus(s.submit?"Submitting…":"Saving…");
    try{
      const {data}=await call<Session>({number:session.number,action:s.submit?"submit":"save",answers:snapshot,revision:s.revision});
      if(data.completed){s.conflict=true;close();return}
      s.revision=data.revision;s.dirty=snapshot!==s.answers;
      setStatus(s.dirty?"Saving…":"Saved");
    }catch(e){
      if((e as Error).message.includes("recover")){s.conflict=true;setStatus("Attempt changed. Reload to recover saved answers.");setLocked(true)}
      else setStatus("Save unconfirmed. Retrying…");
    }finally{s.sending=false}
  },[session,close]);
  useEffect(()=>{
    const tick=()=>{
      const left=Math.max(0,Math.ceil((session.expires-performance.now())/1000));
      setTime(left);
      if(!left){state.current.submit=true;setLocked(true)}
      void sync();
    };
    const timer=setInterval(tick,1000);
    window.addEventListener("online",tick);
    return()=>{clearInterval(timer);window.removeEventListener("online",tick)};
  },[sync,session]);
  const question=session.questions[position];
  return <dialog ref={el=>{if(el&&!el.open)el.showModal()}} onCancel={e=>e.preventDefault()} className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-auto bg-slate-50 text-slate-900">
    <header className="sticky top-0 flex flex-wrap justify-between gap-3 bg-blue-950 p-5 text-white">
      <strong>{session.title}</strong><span role="status">{status}</span><span className="font-mono"><Clock3 className="inline" size={17}/> {Math.floor(time/60)}:{String(time%60).padStart(2,"0")}</span>
    </header>
    <div className="mx-auto grid max-w-5xl gap-5 p-4 md:grid-cols-[1fr_250px] md:p-8">
      <section className="rounded-2xl border bg-white p-5"><p className="text-sm font-semibold text-blue-700">Question {position+1} / 30</p>
        <h2 className="my-5 whitespace-pre-wrap break-words text-lg font-semibold">{question.prompt}</h2>
        {question.options.map((option,i)=><button key={i} disabled={locked||!time} aria-pressed={answers[position]===i} className="mb-3 block w-full break-words rounded-xl border p-4 text-left aria-pressed:border-blue-600 aria-pressed:bg-blue-50" onClick={()=>{
          const values=answers.slice();values[position]=values[position]===i?-1:i;
          Object.assign(state.current,{dirty:true,answers:values});setAnswers(values);void sync()
        }}>{String.fromCharCode(65+i)}. {option}</button>)}
        <div className="flex justify-between"><button className={button} disabled={!position} onClick={()=>setPosition(position-1)}>Previous</button>
        <button className={button} disabled={position===29} onClick={()=>setPosition(position+1)}>Next</button></div></section>
      <aside><div className="grid grid-cols-5 gap-2">{answers.map((answer,i)=><button key={i} className={"rounded-lg border py-2 "+(position===i?"bg-blue-700 text-white":answer>=0?"bg-emerald-100":"bg-white")} onClick={()=>setPosition(i)}>{i+1}</button>)}</div>
        <button disabled={locked} className="mt-4 w-full rounded-xl bg-blue-700 py-3 font-bold text-white disabled:opacity-50" onClick={()=>{if(confirm("Submit "+answers.filter(a=>a>=0).length+" answered questions? This is final.")){setLocked(true);state.current.submit=true;void sync()}}}>Submit assessment</button></aside>
    </div>
  </dialog>
}
