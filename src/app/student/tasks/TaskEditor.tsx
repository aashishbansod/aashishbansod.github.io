"use client";

import { useEffect, useRef, useState } from "react";
import type { editor } from "monaco-editor";

export default function TaskEditor({language, value, locked, update}: {
  language: string; value: string; locked: boolean; update: (text:string)=>void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<editor.IStandaloneCodeEditor | null>(null);
  const [ready,setReady] = useState(false);
  const [message,setMessage] = useState("");
  const latest = useRef({value,locked,update});
  useEffect(() => {
    latest.current = {value,locked,update};
    instance.current?.updateOptions({readOnly:locked});
    if (instance.current && instance.current.getValue() !== value) instance.current.setValue(value);
  },[value,locked,update]);
  useEffect(() => {
    let cancelled = false;
    const scope = self as typeof self & {MonacoEnvironment?: {getWorker:(id:string,label:string)=>Worker}};
    scope.MonacoEnvironment ??= {
      getWorker(_id,label) {
        if(label==="html") return new Worker(new URL("monaco-editor/esm/vs/language/html/html.worker.js",import.meta.url),{type:"module"});
        if(label==="css") return new Worker(new URL("monaco-editor/esm/vs/language/css/css.worker.js",import.meta.url),{type:"module"});
        if(label==="javascript" || label==="typescript") return new Worker(new URL("monaco-editor/esm/vs/language/typescript/ts.worker.js",import.meta.url),{type:"module"});
        return new Worker(new URL("monaco-editor/esm/vs/editor/editor.worker.js",import.meta.url),{type:"module"});
      },
    };
    void import("monaco-editor").then(monaco => {
      if (cancelled || !host.current) return;
      const model = monaco.editor.createModel(latest.current.value, language);
      const ed = monaco.editor.create(host.current, {
        model, theme:"vs-dark", automaticLayout:true, minimap:{enabled:false}, fontSize:14,
        tabSize:2, autoIndent:"full", wordWrap:"on", readOnly:latest.current.locked,
        scrollBeyondLastLine:false, ariaLabel:language+" source code",
      });
      instance.current = ed;
      ed.onDidChangeModelContent(() => latest.current.update(ed.getValue()));
      setReady(true);
    }).catch(()=>setMessage("Basic editor active"));
    return () => {
      cancelled=true;
      const model = instance.current?.getModel();
      instance.current?.dispose();
      model?.dispose();
      instance.current=null;
    };
  },[language]);
  return <div className="relative min-h-0 flex-1">
    <div ref={host} className="absolute inset-0"/>
    {!ready && <textarea className="absolute inset-0 h-full w-full bg-slate-950 p-4 font-mono text-sm text-white" aria-label={language+" source code"} spellCheck={false} readOnly={locked} value={value} onChange={e=>update(e.target.value)}/>}
    <button type="button" className="absolute bottom-2 right-4 rounded-lg bg-slate-700 px-3 py-2 text-xs text-white disabled:opacity-50"
      disabled={locked || !ready} onClick={async()=>{
        const action=instance.current?.getAction("editor.action.formatDocument");
        if (!action?.isSupported()) return setMessage("Formatter unavailable");
        try { await action.run(); } catch { setMessage("Formatting failed"); }
      }}>{message || "Format"}</button>
  </div>;
}
