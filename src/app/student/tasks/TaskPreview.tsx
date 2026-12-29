"use client";

import { useEffect, useRef, useState } from "react";

export type Source = { html: string; css: string; javascript: string };
export type Run = { source: Source; id: string };

function documentFor(run: Run) {
  const data = JSON.stringify(run).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset=utf-8>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'">
<meta name="referrer" content="no-referrer">
<body><script>
(() => {
  const {id,source} = ${data};
  let count = 0;
  function report(kind,args) {
    if (++count > 80) return;
    const text = args.slice(0,8).map(v => {try {return String(v).slice(0,500)} catch {return "[object]"}}).join(" ").slice(0,1500);
    parent.postMessage({id,kind,text},"*");
  }
  for (const k of ["log","info","warn","error"]) console[k]=(...a)=>report(k,a);
  addEventListener("error",e=>report("error",[e.message]));
  addEventListener("unhandledrejection",e=>report("error",[e.reason]));
  addEventListener("click",e=>{if(e.target.closest?.("a,area"))e.preventDefault()},true);
  const style=document.createElement("style");
  style.textContent=source.css;
  document.head.append(style);
  const template=document.createElement("template");
  template.innerHTML=source.html;
  template.content.querySelectorAll("meta,base,iframe,object,embed,link,script").forEach(n=>n.remove());
  document.body.append(template.content);
  const script=document.createElement("script");
  script.textContent=source.javascript;
  document.body.append(script);
  report("ready",[]);
})();
</script>`;
}

export function TaskPreview({run,stop}: {run: Run; stop: () => void}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [width,setWidth] = useState("100%");
  const [logs,setLogs] = useState<string[]>([]);
  const [state,setState] = useState("Starting");
  useEffect(() => {
    const target = frame.current;
    if (!target) return;
    let remaining = 80;
    const receive = (event: MessageEvent) => {
      if (event.origin !== "null" || event.source !== target.contentWindow || remaining <= 0) return;
      const msg = event.data;
      if (msg?.id !== run.id || !["log","info","warn","error","ready"].includes(msg.kind) ||
          typeof msg.text !== "string" || msg.text.length > 1500) return;
      remaining--;
      if (msg.kind === "ready") setState(old => old === "Starting" ? "Running" : old);
      else {
        if (msg.kind === "error") setState("Runtime error");
        setLogs(old => [...old, msg.kind + " › " + msg.text]);
      }
    };
    window.addEventListener("message",receive);
    target.srcdoc = documentFor(run);
    return () => window.removeEventListener("message",receive);
  },[run]);
  return <section className="flex h-full min-h-80 flex-col bg-slate-100">
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white p-2 text-xs">
      {[["Desktop","100%"],["Tablet","768px"],["Mobile","375px"]].map(([name,value]) =>
        <button type="button" key={name} aria-pressed={value===width} onClick={()=>setWidth(value)}
          className="rounded-lg px-2 py-2 aria-pressed:bg-blue-100 aria-pressed:text-blue-800">{name}</button>)}
      <button type="button" className="ml-auto rounded-lg bg-rose-50 p-2 text-rose-800" onClick={stop}>Stop</button>
    </div>
    <div className="min-h-40 flex-1 overflow-auto">
      <iframe ref={frame} title="Isolated frontend preview" sandbox="allow-scripts" referrerPolicy="no-referrer"
        className="mx-auto block h-full border-0 bg-white" style={{width}}/>
    </div>
    <div className="bg-slate-950 p-3 text-xs text-slate-100">
      <div className="flex justify-between"><span>Console · {state}</span><button type="button" onClick={()=>setLogs([])}>Clear console</button></div>
      <pre role="log" className="mt-2 h-20 overflow-auto whitespace-pre-wrap break-all text-sky-200">{logs.join("\n")}</pre>
    </div>
  </section>;
}
