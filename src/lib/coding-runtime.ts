export const BROWSER_CODING_LANGUAGES = ["JavaScript", "TypeScript"] as const;
export type BrowserCodingLanguage = typeof BROWSER_CODING_LANGUAGES[number];
export type BrowserExecutionResult = {
  verdict: "accepted" | "runtime-error" | "compile-error" | "time-limit";
  stdout: string;
  stderr: string;
  compileOutput: string;
  executionTimeMs: number;
  memoryUsedKb: number;
};
export type BrowserExecutionOptions = {
  language: string;
  sourceCode: string;
  input?: string;
  timeoutMs?: number;
  memoryLimitMb?: number;
  signal?: AbortSignal;
};
export function supportsBrowserCoding(language: string): language is BrowserCodingLanguage {
  return BROWSER_CODING_LANGUAGES.some(value => value === language);
}

export function runBrowserCoding(options:BrowserExecutionOptions): Promise<BrowserExecutionResult>{
  const {signal,language,sourceCode,input=""}=options;
  const timeoutMs=options.timeoutMs??2000;
  const memoryLimitMb=options.memoryLimitMb??128;
  const encoder=new TextEncoder();
  if(!supportsBrowserCoding(language)||!sourceCode.trim()||encoder.encode(sourceCode).length>100000||
    encoder.encode(input).length>20000||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000||
    !Number.isSafeInteger(memoryLimitMb)||memoryLimitMb<32||memoryLimitMb>512) throw Error("Invalid execution request.");
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL("./coding.worker.ts",import.meta.url),{type:"module"});
    const cleanup=()=>{
      clearTimeout(timer);
      worker.terminate();
      signal?.removeEventListener("abort",abort);
      window.removeEventListener("pagehide",abort);
    };
    const abort=()=>{cleanup();reject(new DOMException("Execution cancelled.","AbortError"))};
    const timer=setTimeout(()=>{
      cleanup();
      resolve({verdict:"time-limit",stdout:"",stderr:"Execution timed out.",compileOutput:"",executionTimeMs:timeoutMs,memoryUsedKb:0});
    },timeoutMs+5000);
    worker.onmessage=({data})=>{cleanup();resolve(data)};
    worker.onerror=()=>{cleanup();reject(Error("Isolated runtime unavailable."))};
    worker.onmessageerror=()=>{cleanup();reject(Error("Invalid execution result."))};
    if(signal?.aborted){abort();return}
    signal?.addEventListener("abort",abort,{once:true});
    window.addEventListener("pagehide",abort,{once:true});
    worker.postMessage({language,sourceCode,input,timeoutMs,memoryLimitMb});
  });
}
