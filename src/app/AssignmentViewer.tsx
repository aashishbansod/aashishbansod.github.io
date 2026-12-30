"use client";

import { FileText, UploadCloud } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

export default function AssignmentViewer({src,name="instructions.pdf"}:{src:string;name?:string}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc,setDoc] = useState<PDFDocumentProxy>();
  const [page,setPage] = useState(1);
  const [zoom,setZoom] = useState(100);
  const [failed,setFailed] = useState(false);
  const [download,setDownload] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    let cleanup: (()=>void) | undefined;
    let url = "";
    async function load(){
      const response = await fetch(src,{headers:{Accept:"application/pdf"},signal:controller.signal,cache:"no-store",credentials:"same-origin"});
      if (!response.ok || !response.headers.get("content-type")?.startsWith("application/pdf")) throw Error();
      const blob = await response.blob();
      if(blob.size>3145728) throw Error();
      const [pdf,data] = await Promise.all([import("pdfjs-dist"),blob.arrayBuffer()]);
      if(controller.signal.aborted) return;
      url=URL.createObjectURL(blob);
      setDownload(url);
      pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs",import.meta.url).toString();
      const task=pdf.getDocument({data,isEvalSupported:false,enableXfa:false,maxImageSize:16000000});
      cleanup=()=>{void task.destroy()};
      const loaded=await task.promise;
      if(!controller.signal.aborted) setDoc(loaded);
    }
    void load().catch(()=>{if(!controller.signal.aborted)setFailed(true)});
    return ()=>{controller.abort();cleanup?.();if(url)URL.revokeObjectURL(url)};
  },[src]);
  useEffect(()=>{
    const el=canvas.current;
    if(!doc || !el) return;
    let stopped=false;
    let cancel:(()=>void)|undefined;
    void doc.getPage(page).then(async p=>{
      if(stopped)return;
      const base=p.getViewport({scale:1});
      const viewport=p.getViewport({scale:Math.min(1600/base.width,2400/base.height)});
      const task=p.render({canvas:el,viewport});
      cancel=()=>task.cancel();
      await task.promise;
    }).catch(()=>{if(!stopped)setFailed(true)});
    return ()=>{stopped=true;cancel?.()};
  },[doc,page]);
  const style="rounded-lg border border-blue-200 bg-white px-3 py-1 font-semibold text-blue-800 disabled:opacity-40";
  return <section aria-label="Assignment PDF" className="my-3 min-w-0 overflow-hidden rounded-2xl border border-blue-100 bg-slate-100 text-sm text-slate-900">
    <div className="flex flex-wrap items-center gap-2 bg-blue-50 p-3">
      <button className={style} type="button" disabled={!doc||page===1} onClick={()=>setPage(page-1)}>Previous</button>
      <span aria-live="polite">{page} / {doc?.numPages??"…"}</span>
      <button className={style} type="button" disabled={!doc||page>=doc.numPages} onClick={()=>setPage(page+1)}>Next</button>
      <button type="button" className={style} aria-label="Zoom out" disabled={zoom<=50} onClick={()=>setZoom(zoom-25)}>−</button>{zoom}%
      <button type="button" className={style} aria-label="Zoom in" disabled={zoom>=300} onClick={()=>setZoom(zoom+25)}>+</button>
      {download&&<a className="ml-auto font-semibold text-blue-800 underline" download={name} href={download}>Download PDF</a>}
    </div>
    {failed?<p role="alert" className="p-4">PDF preview unavailable. Check the document or retry.</p>:<div className="max-h-[65dvh] overflow-auto p-2">
      {!doc&&<p role="status">Opening PDF…</p>}
      <canvas ref={canvas} style={{width:zoom+"%"}} className="mx-auto h-auto max-w-none shadow"/>
    </div>}
  </section>;
}

export function ProblemPdf({src,label="View Problem PDF"}:{src:string;label?:string}){
  const [open,setOpen]=useState(false);
  const [visited,setVisited]=useState(false);
  return <div className="min-w-0 w-full">
    <button type="button" className="rounded-xl bg-blue-700 px-4 py-2 font-semibold text-white" aria-expanded={open} onClick={()=>{setVisited(true);setOpen(!open)}}>{open?"Hide PDF":label}</button>
    {visited&&<div hidden={!open}><AssignmentViewer key={src} src={src} name="problem.pdf"/></div>}
  </div>;
}

export function AssignmentUpload({label,file,change,existing,limit=3145728}:{
  label:string;file:File|null;change:(file:File|null)=>void;existing?:string;limit?:number;
}){
  const [url,setUrl]=useState("");
  const [error,setError]=useState("");
  const [drag,setDrag]=useState(false);
  useEffect(()=>{
    if(!file)return;
    const local=URL.createObjectURL(file.slice(0,file.size,"application/pdf"));
    const timer=setTimeout(()=>setUrl(local),0);
    return ()=>{clearTimeout(timer);URL.revokeObjectURL(local)};
  },[file]);
  function choose(next:File){
    if(!/\.pdf$/i.test(next.name)||next.size<8||next.size>limit||next.name.length>180){
      setError("Choose a PDF within the file limit, with a filename of up to 180 characters.");
      return;
    }
    setError("");setUrl("");change(next);
  }
  return <div className="min-w-0 space-y-3 md:col-span-2">
    <label onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)}
      onDrop={e=>{e.preventDefault();setDrag(false);const file=e.dataTransfer.files[0];if(file&&!e.currentTarget.closest('fieldset:disabled'))choose(file)}}
      className={"flex cursor-pointer flex-wrap items-center gap-4 rounded-2xl border-2 border-dashed p-5 transition focus-within:ring-2 focus-within:ring-blue-500 "+(drag?"border-blue-600 bg-blue-100":"border-blue-200 bg-blue-50/60 hover:border-blue-400")}>
      <span className="rounded-2xl bg-white p-3 text-blue-700 shadow-sm">{file||existing?<FileText/>:<UploadCloud/>}</span>
      <span className="min-w-0 flex-1 basis-44">
        <span className="block break-all text-sm font-semibold text-slate-950">{file?.name||existing||label}</span>
        <span className="mt-1 block text-xs text-slate-600">{file?Math.ceil(file.size/1024)+" KB":"Drop a PDF here or browse · up to "+(limit===3145728?"3 MiB":"2.9 MB")}</span>
      </span>
      <span className="rounded-xl border border-blue-200 bg-white px-4 py-2 text-sm font-semibold text-blue-800">{file||existing?"Replace PDF":"Choose PDF"}</span>
      <input className="sr-only" type="file" aria-label={label} accept=".pdf,application/pdf" onChange={e=>{
        const next=e.target.files?.[0];if(next)choose(next);e.target.value="";
      }}/>
    </label>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {file&&url&&<ProblemPdf key={url} src={url} label="Preview PDF"/>}
  </div>;
}
