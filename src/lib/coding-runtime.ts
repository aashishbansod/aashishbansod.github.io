export const BROWSER_CODING_LANGUAGES = ["JavaScript", "TypeScript", "Python", "SQL"] as const;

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
  signal?: AbortSignal;
};

export function supportsBrowserCoding(language: string): language is BrowserCodingLanguage {
  return BROWSER_CODING_LANGUAGES.some(value => value === language);
}

const workerSource = String.raw`
const send = self.postMessage.bind(self);
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
const base = "https://cdn.jsdelivr.net/npm/";
let started = false;
self.onmessage = async ({data}) => {
  if (started) return;
  started = true;
  const {language, sourceCode, input} = data;
  let stdout = "", stderr = "", compileOutput = "";
  let verdict = "accepted";
  const append = (old, value) => (old + String(value) + "\n").slice(0, 20000);
  const format = value => {
    if (typeof value === "string") return value;
    try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
  };
  const log = (...args) => { stdout = append(stdout, args.map(format).join(" ")); };
  const error = (...args) => { stderr = append(stderr, args.map(format).join(" ")); };
  const lines = input.split(/\r?\n/);
  let cursor = 0;
  const readLine = () => lines[cursor++] ?? "";
  try {
    if (language === "JavaScript" || language === "TypeScript") {
      let source = sourceCode;
      if (language === "TypeScript") {
        importScripts(base + "typescript@5.9.3/lib/typescript.js");
        const ts = self.ts;
        const result = ts.transpileModule(source, {
          compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None},
          reportDiagnostics: true
        });
        const errors = (result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
        if (errors.length) {
          verdict = "compile-error";
          compileOutput = errors.map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("\n").slice(0, 20000);
        }
        source = result.outputText;
      }
      if (verdict === "accepted") {
        let fn;
        try { fn = new AsyncFunction("console", "input", "stdin", "readLine", "prompt", "print", '"use strict";\n' + source); }
        catch (e) { verdict = "compile-error"; compileOutput = String(e).slice(0, 20000); }
        if (fn) await fn(Object.freeze({log, info: log, warn: error, error, debug: log}), input, input, readLine, readLine, log);
      }
    } else if (language === "Python") {
      const indexURL = base + "pyodide@0.27.7/";
      importScripts(indexURL + "pyodide.js");
      const py = await self.loadPyodide({indexURL});
      py.setStdout({batched: log});
      py.setStderr({batched: error});
      py.setStdin({stdin: () => cursor < lines.length ? lines[cursor++] : undefined});
      const result = await py.runPythonAsync(sourceCode);
      if (result && typeof result.destroy === "function") result.destroy();
    } else if (language === "SQL") {
      const indexURL = base + "sql.js@1.13.0/dist/";
      importScripts(indexURL + "sql-wasm.js");
      const SQL = await self.initSqlJs({locateFile: name => indexURL + name});
      const db = new SQL.Database();
      try {
        if (input.trim()) db.run(input);
        const results = db.exec(sourceCode);
        for (const result of results) {
          log(result.columns.join(" | "));
          for (const row of result.values) log(row.map(v => v === null ? "NULL" : format(v)).join(" | "));
        }
        if (!results.length) log("Statement completed.");
      } finally { db.close(); }
    } else throw new Error("Unsupported runtime.");
  } catch (e) {
    verdict = "runtime-error";
    error(String(e));
  }
  send({verdict, stdout, stderr, compileOutput});
};
`;

export async function runBrowserCoding(options: BrowserExecutionOptions): Promise<BrowserExecutionResult> {
  if (typeof window === "undefined" || typeof document === "undefined") throw new Error("Browser execution is unavailable.");
  if (!supportsBrowserCoding(options.language)) throw new Error("This language is not supported by the browser runtime.");
  const sourceCode = options.sourceCode;
  const input = options.input ?? "";
  const encoder = new TextEncoder();
  if (typeof sourceCode !== "string" || !sourceCode.trim() || sourceCode.includes("\0") || encoder.encode(sourceCode).length > 100000) throw new Error("Invalid source code.");
  if (typeof input !== "string" || input.includes("\0") || encoder.encode(input).length > 20000) throw new Error("Invalid custom input.");
  const timeout = options.timeoutMs ?? (options.language === "JavaScript" ? 5000 : 45000);
  if (!Number.isSafeInteger(timeout) || timeout < 100 || timeout > 60000) throw new Error("Invalid execution timeout.");
  if (options.signal?.aborted) throw new DOMException("Execution cancelled.", "AbortError");
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, "0")).join("");
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.style.display = "none";
  const started = performance.now();
  const cdn = options.language === "JavaScript" ? "" : " https://cdn.jsdelivr.net";
  const connect = options.language === "JavaScript" ? "'none'" : "https://cdn.jsdelivr.net";
  const policy = `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:${cdn}; worker-src blob:; connect-src ${connect}; base-uri 'none'; form-action 'none'; object-src 'none'`;
  return new Promise<BrowserExecutionResult>((resolve, reject) => {
    let settled = false;
    let dispatched = false;
    const timer: { value?: number } = {};
    const cleanup = () => {
      if (timer.value !== undefined) window.clearTimeout(timer.value);
      window.removeEventListener("message", receive);
      options.signal?.removeEventListener("abort", abort);
      frame.remove();
    };
    const finish = (result: Omit<BrowserExecutionResult, "executionTimeMs" | "memoryUsedKb">) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({...result, executionTimeMs: Math.round(performance.now() - started), memoryUsedKb: 0});
    };
    const abort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException("Execution cancelled.", "AbortError"));
    };
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || event.origin !== "null" || event.data?.nonce !== nonce) return;
      if (event.data.ready === true && !dispatched) {
        dispatched = true;
        frame.contentWindow?.postMessage({nonce, language: options.language, sourceCode, input}, "*");
        return;
      }
      if (!dispatched) return;
      const result = event.data.result;
      if (!result || !["accepted", "runtime-error", "compile-error"].includes(result.verdict)) return;
      const bounded = (value: unknown) => typeof value === "string" ? value.slice(0, 20000) : "";
      finish({verdict: result.verdict, stdout: bounded(result.stdout), stderr: bounded(result.stderr), compileOutput: bounded(result.compileOutput)});
    };
    window.addEventListener("message", receive);
    options.signal?.addEventListener("abort", abort, {once: true});
    timer.value = window.setTimeout(() => finish({verdict: "time-limit", stdout: "", stderr: "Browser execution timed out.", compileOutput: ""}), timeout);
    frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="${policy}"><script>
      const nonce = ${JSON.stringify(nonce)};
      let worker;
      const report = result => { if (worker) worker.terminate(); parent.postMessage({nonce,result},"*"); };
      addEventListener("message", event => {
        if (event.source !== parent || event.data?.nonce !== nonce || worker) return;
        let url;
        try {
          url = URL.createObjectURL(new Blob([${JSON.stringify(workerSource)}], {type:"text/javascript"}));
          worker = new Worker(url);
          worker.onmessage = event => report(event.data);
          worker.onerror = () => report({verdict:"runtime-error",stdout:"",stderr:"Browser runtime failed to load.",compileOutput:""});
          worker.postMessage({language:event.data.language,sourceCode:event.data.sourceCode,input:event.data.input});
        } catch { report({verdict:"runtime-error",stdout:"",stderr:"Browser sandbox unavailable.",compileOutput:""}); }
        finally { if (url) URL.revokeObjectURL(url); }
      });
      addEventListener("pagehide", () => { if (worker) worker.terminate(); });
      parent.postMessage({nonce,ready:true},"*");
    </script>`;
    try { document.body.appendChild(frame); }
    catch (error) { settled = true; cleanup(); reject(error); }
  });
}
