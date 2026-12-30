"use client";
import {useEffect,useState} from "react";
import {ClipboardCheck,BookOpen,FilePenLine} from "lucide-react";
import type {MCQ,Quiz,Attempt} from "@/models/TrainingAssessment";

const api="/api/student-admin/assessments/curriculum";
const btn="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-blue-950 hover:border-blue-500 disabled:opacity-40";
const active="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40";
const field="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm";
const card="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
type Draft={title:string;domain:string;number:number;questions:MCQ[];version?:number};
type Directory={domains:{name:string;max:number}[];total:number;rows:(Quiz&Attempt)[];drafts:number;published:number;completed:number|null;publish:boolean;review:boolean};
const blank=():Draft=>({title:"",domain:"",number:1,questions:Array.from({length:30},()=>({prompt:"",options:["","","",""],correct:-1}))});
async function request<T>(query="",data?:unknown,signal?:AbortSignal){
  const response=await fetch(api+query,{signal,cache:"no-store",...(data?{method:"POST",body:JSON.stringify(data),headers:{"content-type":"application/json"}}:{})});
  const json=await response.json();
  if(!response.ok||!json.success)throw Error(json.message||"Assessment service unavailable.");
  return json.data as T;
}
export default function Curriculum({legacy,create=false}:{legacy:()=>void;create?:boolean}){
  const [tab,setTab]=useState(create?"Create":"Overview");
  const [data,setData]=useState<Directory>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [refresh,setRefresh]=useState(0);
  const [page,setPage]=useState(1);
  const [filters,setFilters]=useState({domain:"",plan:"",number:"",status:"",search:""});
  const [draft,setDraft]=useState(blank);
  const [index,setIndex]=useState(0);
  const [preview,setPreview]=useState<Quiz>();
  const submissions=tab==="Submissions";
  useEffect(()=>{
    const control=new AbortController();
    const timer=setTimeout(async()=>{
      setLoading(true);setError("");
      try{
        const result=await request<Directory>("?"+new URLSearchParams({...filters,view:submissions?"submissions":"library",page:String(page)}),undefined,control.signal);
        if(!control.signal.aborted)setData(result);
      }catch(e){if(!control.signal.aborted){setError((e as Error).message);setData(undefined)}}
      finally{if(!control.signal.aborted)setLoading(false)}
    },200);
    return()=>{clearTimeout(timer);control.abort()};
  },[submissions,filters,page,refresh]);
  function change(section:string){
    setTab(section);setPage(1);setFilters({domain:"",plan:"",number:"",status:"",search:""});setPreview(undefined);setError("");
    if(section==="Create"){setDraft(blank());setIndex(0)}
  }
  async function action(command:string,item?:Quiz){
    if(busy)return;
    setBusy(true);setError("");
    try{
      if(item&&(command==="edit"||command==="preview")){
        const quiz=await request<Quiz>("?id="+item._id);
        if(command==="edit"){change("Create");setDraft(quiz)}
        else setPreview(quiz);
      }else{
        await request("",{...(command==="save"?draft:{number:item?.number,domain:item?.domain,version:item?.version}),action:command});
        if(command==="save")change("Library");
        setRefresh(v=>v+1)
      }
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const q=draft.questions[index];
  function update(patch:Partial<MCQ>){setDraft({...draft,questions:draft.questions.map((v,i)=>i===index?{...v,...patch}:v)})}
  const max=data?.domains.find(d=>d.name===draft.domain)?.max??36;
  return <main className="min-h-screen space-y-5 bg-slate-50 p-4 text-slate-900 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-linear-to-br from-slate-950 via-blue-950 to-blue-700 p-6 text-white">
      <div><p className="text-xs font-bold uppercase tracking-widest text-blue-200">Training & Evaluation</p>
      <h1 className="my-2 text-3xl font-bold">Assessments</h1><p className="text-sm">Every five days · 30 MCQs · 15 minutes</p></div>
      <button className={btn} onClick={legacy}>Legacy weekly records</button>
    </header>
    <nav className="flex flex-wrap gap-2">{["Overview","Library","Create","Submissions"].map(label=><button key={label} disabled={busy||(label==="Submissions"&&!data?.review)} className={tab===label?active:btn} onClick={()=>change(label)}>{label}</button>)}</nav>
    {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-800">{error}</p>}
    {loading&&<p role="status">Loading assessments…</p>}
    {!data&&!loading&&<button className={btn} onClick={()=>setRefresh(v=>v+1)}>Retry</button>}
    {data&&tab==="Overview"&&<>
      <div className="grid gap-4 sm:grid-cols-3">{[["Drafts",data.drafts,FilePenLine],["Published",data.published,BookOpen],["Completed attempts",data.completed,ClipboardCheck]].map(([title,value,Icon])=>{
        const SymbolIcon=Icon as typeof BookOpen;
        return <div key={String(title)} className={card}><SymbolIcon className="float-right text-blue-600"/>{String(title)}<p className="mt-3 text-2xl font-bold">{String(value??"Restricted")}</p></div>
      })}</div>
      <section className={card}><h2 className="font-semibold">Shared curriculum</h2>{["30 days · ₹499 · 6 assessments","90 days · ₹999 · 18 assessments","180 days · ₹1699 · 36 assessments"].map(v=><p className="mt-3 border-t pt-3 text-sm" key={v}>{v}</p>)}</section>
    </>}
    {data&&tab==="Create"&&<form className={card+" space-y-4"} onSubmit={e=>{e.preventDefault();void action("save")}}>
      <div className="grid gap-3 sm:grid-cols-2">
        <select aria-label="Main Admin domain" required className={field} disabled={!!draft.version} value={draft.domain} onChange={e=>setDraft({...draft,domain:e.target.value,number:1})}><option value="">Select domain</option>{data.domains.map(d=><option key={d.name}>{d.name}</option>)}</select>
        <select aria-label="Assessment number" className={field} disabled={!!draft.version} value={draft.number} onChange={e=>setDraft({...draft,number:Number(e.target.value)})}>{Array.from({length:max},(_,i)=><option key={i} value={i+1}>Assessment {i+1} · Day {(i+1)*5}</option>)}</select>
        <input className={field} placeholder="Assessment title" required maxLength={140} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/>
        <label className={field}>Import JSON <input className="block max-w-full" type="file" accept=".json" onChange={async e=>{
          const file=e.target.files?.[0];if(!file)return;
          try{
            if(file.size>280000)throw Error();
            const items=JSON.parse(await file.text());
            if(!Array.isArray(items)||items.length!==30||!items.every(x=>typeof x.prompt==="string"&&x.prompt.trim()&&Array.isArray(x.options)&&x.options.length===4&&x.options.every((s:unknown)=>typeof s==="string"&&s.trim())&&new Set(x.options).size===4&&[0,1,2,3].includes(x.correct)))throw Error();
            setDraft(old=>({...old,questions:items}));setIndex(0);setError("");
          }catch{setError("Import 30 valid questions in the format below.")}
        }}/></label>
      </div>
      {!data.domains.length&&<p role="status">No active domains available.</p>}
      <code className="block break-all text-xs">{'[{"prompt":"Question","options":["A","B","C","D"],"correct":0}, …]'}</code>
      <div className="flex flex-wrap gap-1">{draft.questions.map((v,i)=><button type="button" className={"h-8 w-8 rounded-md text-sm "+(i===index?"bg-blue-700 text-white":v.correct>=0&&v.prompt&&v.options.every(Boolean)?"bg-emerald-100":"bg-slate-100")} key={i} onClick={()=>setIndex(i)}>{i+1}</button>)}</div>
      <textarea className={field+" w-full"} placeholder={"Question "+(index+1)} value={q.prompt} maxLength={2000} onChange={e=>update({prompt:e.target.value})}/>
      <p className="text-sm">Select the correct option.</p>
      {q.options.map((option,i)=><label key={i} className="flex gap-3"><input type="radio" name="correct" checked={q.correct===i} onChange={()=>update({correct:i})}/><input className={field+" flex-1"} maxLength={500} placeholder={"Option "+(i+1)} value={option} onChange={e=>update({options:q.options.map((v,j)=>i===j?e.target.value:v)})}/></label>)}
      <button disabled={busy||!draft.domain} className={active}>Save draft</button>
    </form>}
    {data&&(tab==="Library"||submissions)&&<section className={card+" space-y-4"}>
      <div className="flex flex-wrap gap-2">{Object.entries({domain:data.domains.map(d=>d.name),plan:["ONE_MONTH","THREE_MONTHS","SIX_MONTHS"],number:Array.from({length:36},(_,i)=>String(i+1)),status:submissions?["completed","in-progress"]:["draft","published","archived"]}).map(([name,values])=><select key={name} aria-label={name} className={field} value={filters[name as keyof typeof filters]} onChange={e=>{setPage(1);setFilters({...filters,[name]:e.target.value})}}><option value="">All · {name}</option>{values.map(v=><option key={v}>{v}</option>)}</select>)}
        <input className={field} placeholder="Search" value={filters.search} onChange={e=>{setPage(1);setFilters({...filters,search:e.target.value})}}/>
        {submissions&&<button className={btn} disabled={busy} onClick={()=>void action("finalize")}>Finalize expired attempts</button>}
      </div>
      {preview&&<div className="max-h-96 overflow-auto rounded-xl bg-blue-50 p-4"><button className={btn} onClick={()=>setPreview(undefined)}>Close preview</button>{preview.questions.map((item,i)=><div className="my-3 break-words" key={i}>{i+1}. {item.prompt}{item.options.map((value,j)=><p key={j} className={j===item.correct?"font-semibold text-green-800":""}>{value}</p>)}</div>)}</div>}
      {!data.rows.length&&!loading&&<p>No records found.</p>}
      {!loading&&data.rows.map(row=><article key={row._id} className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <div><strong>{submissions?row.name+" · "+row.internId:row.title}</strong><p className="text-sm text-slate-600">{row.domain} · Assessment {row.number} · Day {row.number*5} · {submissions?row.submitted?"Completed · "+row.score+"/30":"In progress":row.status}</p></div>
        {!submissions&&<div className="flex flex-wrap gap-2">{["preview",...(row.status==="draft"?["edit",...(data.publish?["publish"]:[])]:[]),...(data.publish&&row.status!=="archived"?["archive"]:[])].map(cmd=><button className={btn+" capitalize"} key={cmd} disabled={busy} onClick={()=>{if(!["publish","archive"].includes(cmd)||confirm(cmd+" this assessment?"))void action(cmd,row)}}>{cmd}</button>)}</div>}
      </article>)}
      <div className="flex justify-between"><button className={btn} disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</button><span>{page} / {Math.max(1,Math.ceil(data.total/12))}</span><button className={btn} disabled={page*12>=data.total} onClick={()=>setPage(page+1)}>Next</button></div>
    </section>}
  </main>
}
