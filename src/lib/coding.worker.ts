import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import type { BrowserExecutionOptions, BrowserExecutionResult } from "./coding-runtime";

// Student source is evaluated only inside a fresh WASM VM. No browser handles are exposed.
self.onmessage = async ({data}:{data:BrowserExecutionOptions}) => {
  const result:BrowserExecutionResult={verdict:"accepted",stdout:"",stderr:"",compileOutput:"",executionTimeMs:0,memoryUsedKb:0};
  const start=performance.now();
  const encoder=new TextEncoder();
  let remaining=20000;
  const cap=(value:string)=>{
    const bytes=encoder.encode(value.slice(0,remaining)).subarray(0,remaining);
    remaining-=bytes.length;
    return new TextDecoder().decode(bytes,{stream:true});
  };
  try {
    let source=data.sourceCode;
    if(data.language==="TypeScript"){
      try {
        const {transform}=await import("sucrase");
        source=transform(source,{transforms:["typescript"]}).code;
      } catch {result.verdict="compile-error";result.compileOutput="TypeScript compilation failed.";return;}
    }
    const quickJS=await newQuickJSWASMModuleFromVariant(variant);
    const vm=quickJS.newContext();
    try {
      const deadline=performance.now()+data.timeoutMs!;
      vm.runtime.setMemoryLimit(data.memoryLimitMb!*1024*1024);
      vm.runtime.setMaxStackSize(512*1024);
      vm.runtime.setInterruptHandler(()=>performance.now()>=deadline);
      for(const target of ["stdout","stderr"] as const){
        const log=vm.newFunction(target,handle=>{
          if(remaining && handle && vm.typeof(handle)==="string")result[target]+=cap(vm.getString(handle)+"\n");
        });
        vm.setProp(vm.global,target,log);
        log.dispose();
      }
      const prelude=`
        const input=${JSON.stringify(data.input??"")}, stdin=input;
        const readLine=(()=>{const lines=input.split(/\\r?\\n/);let i=0;return ()=>lines[i++]})();
        const prompt=readLine;
        const format=(...args)=>args.map(v=>typeof v==="object"?JSON.stringify(v):String(v)).join(" ").slice(0,20000);
        const print=(...args)=>stdout(format(...args)), warn=(...args)=>stderr(format(...args));
        const console={log:print,info:print,debug:print,error:warn,warn};
      `;
      const evaluated=vm.evalCode(prelude+"\n"+source,"solution.js");
      if(evaluated.error){
        const error=evaluated.error;
        try {
          const message=vm.getProp(error,"message");
          const name=vm.getProp(error,"name");
          try{
            result.verdict=performance.now()>=deadline?"time-limit":vm.getString(name)==="SyntaxError"?"compile-error":"runtime-error";
            result.stderr+=cap(vm.getString(message)||"Execution failed.");
          }finally{message.dispose();name.dispose()}
        }finally{error.dispose()}
      }else evaluated.value.dispose();
    }finally{vm.dispose()}
  }catch{result.verdict="runtime-error";result.stderr=cap("Isolated runtime unavailable or resource limit exceeded.")}
  finally{
    result.executionTimeMs=Math.round(performance.now()-start);
    self.postMessage(result);
  }
};
