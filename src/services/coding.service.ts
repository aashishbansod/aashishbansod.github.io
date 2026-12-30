import "server-only";

import { CODING_LANGUAGES, type CodingLanguage } from "@/models/CodingQuestion";

export class CodingServiceError extends Error {

  constructor(readonly code: string, message: string, readonly statusCode = 400) {

    super(message);

    this.name = "CodingServiceError";

  }

}

type Limits = { timeLimitMs: number; memoryLimitMb: number };

type Execution = { language: CodingLanguage; sourceCode: string; input: string } & Limits;

type Verdict = "accepted" | "wrong-answer" | "compile-error" | "runtime-error" | "time-limit" | "memory-limit";

type Result = { verdict: Verdict; stdout: string; stderr: string; compileOutput: string; executionTimeMs: number; memoryUsedKb: number };

type TestCase = { input: string; expectedOutput: string; isHidden: boolean; points: number };

function fail(code: string, message: string, status = 400): never {

  throw new CodingServiceError(code, message, status);

}

function bounded(value: unknown, max: number, field: string, required = false): string {

  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > max || value.includes("\0") || (required && !value.trim())) fail("INVALID_EXECUTION_INPUT", `Invalid ${field}.`);

  return value;

}

function integer(value: number, min: number, max: number): number {

  if (!Number.isSafeInteger(value) || value < min || value > max) fail("INVALID_LIMIT", "Invalid execution limit.");

  return value;

}

function configuration(language: CodingLanguage) {
  if (process.env.CODING_SERVER_EXECUTION_ENABLED !== "true") fail("EXECUTOR_DISABLED", "Server execution is disabled under the manual review policy.", 503);

  if (!CODING_LANGUAGES.includes(language)) fail("INVALID_LANGUAGE", "Unsupported language.");

  const raw = process.env.CODING_JUDGE0_URL;

  const token = process.env.CODING_JUDGE0_TOKEN;

  if (!raw || !token || token.length > 4096 || /[\r\n]/.test(token)) fail("EXECUTOR_UNAVAILABLE", "Server execution is not configured. Use the supported browser runtime.", 503);

  let url: URL;

  try { url = new URL(raw); } catch { return fail("EXECUTOR_UNAVAILABLE", "Execution engine is not configured.", 503); }

  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) fail("EXECUTOR_UNAVAILABLE", "Invalid execution configuration.", 503);

  const keys: Record<CodingLanguage, string> = { JavaScript: "JAVASCRIPT", TypeScript: "TYPESCRIPT", Java: "JAVA", Python: "PYTHON", C: "C", "C++": "CPP", SQL: "SQL" };

  const id = Number(process.env[`CODING_JUDGE0_LANGUAGE_${keys[language]}`]);

  if (!Number.isSafeInteger(id) || id < 1) fail("LANGUAGE_UNAVAILABLE", "Language runtime is not configured.", 503);

  return { base: url.href.replace(/\/+$/, ""), token, id };

}

async function request(url: string, token: string, signal: AbortSignal, body?: object): Promise<Record<string, unknown>> {

  try {

    const response = await fetch(url, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", "X-Auth-Token": token, Accept: "application/json" }, body: body ? JSON.stringify(body) : undefined, signal, redirect: "error", cache: "no-store" });

    if (!response.ok || !response.body) fail("EXECUTOR_UNAVAILABLE", "Execution engine temporarily unavailable.", 503);

    const reader = response.body.getReader();

    const chunks: Uint8Array[] = [];

    let size = 0;

    try {

      while (true) {

        const { done, value } = await reader.read();

        if (done) break;

        size += value.byteLength;

        if (size > 262144) { await reader.cancel().catch(() => undefined); fail("EXECUTOR_RESPONSE_LIMIT", "Execution response exceeded its limit.", 503); }

        chunks.push(value);

      }

    } finally { reader.releaseLock(); }

    const result: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));

    if (!result || typeof result !== "object" || Array.isArray(result)) fail("EXECUTOR_RESPONSE_INVALID", "Invalid execution response.", 503);

    return result as Record<string, unknown>;

  } catch (error) {

    if (error instanceof CodingServiceError) throw error;

    return fail("EXECUTOR_UNAVAILABLE", "Execution engine temporarily unavailable.", 503);

  }

}

function decode(value: unknown): string {

  if (value == null) return "";

  if (typeof value !== "string" || value.length > 180000) fail("EXECUTOR_RESPONSE_INVALID", "Invalid execution output.", 503);
  const encoded = value.replace(/[\r\n]/g, "");
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) fail("EXECUTOR_RESPONSE_INVALID", "Invalid execution output.", 503);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded) fail("EXECUTOR_RESPONSE_INVALID", "Invalid execution output.", 503);
  return bytes.toString("utf8");

}

function outputLimit(value: string): string {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length <= 20000) return value;
  let end = 20000;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

function metric(value: unknown, scale: number): number {

  const n = typeof value === "string" || typeof value === "number" ? Number(value) : 0;

  return Number.isFinite(n) && n >= 0 ? Math.min(1073741824, Math.round(n * scale)) : 0;

}

async function executeInternal(execution: Execution, deadline?: AbortSignal): Promise<Result> {

  if (!execution || typeof execution !== "object") fail("INVALID_EXECUTION_INPUT", "Invalid execution request.");
  const source = bounded(execution.sourceCode, 100000, "source code", true);

  const input = bounded(execution.input, 20000, "input");

  const time = integer(execution.timeLimitMs, 100, 10000);

  const memory = integer(execution.memoryLimitMb, 32, 512);

  const config = configuration(execution.language);

  const signal = deadline ? AbortSignal.any([deadline, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000);

  const created = await request(`${config.base}/submissions?base64_encoded=true&wait=false`, config.token, signal, {

    language_id: config.id, source_code: Buffer.from(source).toString("base64"), stdin: Buffer.from(input).toString("base64"),

    cpu_time_limit: time / 1000, wall_time_limit: Math.min(20, time / 1000 + 3), memory_limit: memory * 1024,

    enable_network: false, max_file_size: 256, number_of_runs: 1

  });

  if (typeof created.token !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(created.token)) fail("EXECUTOR_RESPONSE_INVALID", "Invalid execution identifier.", 503);

  for (let i = 0; i < 40 && !signal.aborted; i++) {

    await new Promise<void>(resolve => setTimeout(resolve, 500));
    if (signal.aborted) break;

    const result = await request(`${config.base}/submissions/${created.token}?base64_encoded=true&fields=status,stdout,stderr,compile_output,time,memory`, config.token, signal);

    const status = result.status as { id?: number } | undefined;

    if (status?.id === 1 || status?.id === 2) continue;

    const id = status?.id;

    const verdict: Verdict = id === 3 ? "accepted" : id === 4 ? "wrong-answer" : id === 5 ? "time-limit" : id === 6 ? "compile-error" : id && id >= 7 && id <= 12 ? "runtime-error" : fail("EXECUTOR_FAILURE", "Execution could not be completed.", 503);

    return { verdict, stdout: decode(result.stdout), stderr: decode(result.stderr), compileOutput: decode(result.compile_output), executionTimeMs: metric(result.time, 1000), memoryUsedKb: metric(result.memory, 1) };

  }

  return fail("EXECUTOR_TIMEOUT", "Execution result is not available yet.", 503);

}

export async function executeCodingSource(execution: Execution): Promise<Result> {

  const result = await executeInternal(execution);

  return { ...result, stdout: outputLimit(result.stdout), stderr: outputLimit(result.stderr), compileOutput: outputLimit(result.compileOutput) };

}

async function evaluateCase(execution: Omit<Execution, "input">, test: TestCase, signal?: AbortSignal) {

  if (!test || typeof test !== "object") fail("INVALID_TEST_CASE", "Invalid test case.");
  const expected = bounded(test.expectedOutput, 20000, "expected output");

  const points = integer(test.points, 0, 1000);

  if (typeof test.isHidden !== "boolean") fail("INVALID_TEST_CASE", "Invalid test visibility.");

  const result = await executeInternal({ ...execution, input: test.input }, signal);

  const normalize = (value: string) => value.replace(/\r\n/g, "\n").trimEnd();

  const passed = result.verdict === "accepted" && normalize(result.stdout) === normalize(expected);

  const verdict = result.verdict === "accepted" && !passed ? "wrong-answer" : result.verdict;

  return { passed, verdict, points: passed ? points : 0, isHidden: test.isHidden, executionTimeMs: result.executionTimeMs, memoryUsedKb: result.memoryUsedKb, ...(test.isHidden ? {} : { stdout: outputLimit(result.stdout), stderr: outputLimit(result.stderr), compileOutput: outputLimit(result.compileOutput) }) };

}

export async function evaluateCodingCase(execution: Omit<Execution, "input">, test: TestCase) {

  return evaluateCase(execution, test);

}

export async function evaluateCodingSubmission(

  execution: Omit<Execution, "input">,

  tests: readonly TestCase[],

  options: { budgetMs?: number; signal?: AbortSignal } = {}

) {

  if (!execution || typeof execution !== "object") fail("INVALID_EXECUTION_INPUT", "Invalid execution request.");
  bounded(execution.sourceCode, 100000, "source code", true);

  integer(execution.timeLimitMs, 100, 10000);

  integer(execution.memoryLimitMb, 32, 512);

  if (!Array.isArray(tests) || tests.length < 1 || tests.length > 200) fail("INVALID_TEST_CASES", "Invalid test case count.");

  const cases = tests.map(test => {

    if (!test || typeof test.isHidden !== "boolean") fail("INVALID_TEST_CASE", "Invalid test case.");

    return { input: bounded(test.input, 20000, "input"), expectedOutput: bounded(test.expectedOutput, 20000, "expected output"), isHidden: test.isHidden, points: integer(test.points, 0, 1000) };

  });

  const maxScore = cases.reduce((sum, test) => sum + test.points, 0);

  if (maxScore < 1 || maxScore > 100000 || !cases.some(test => test.isHidden)) fail("INVALID_TEST_CASES", "Invalid test scoring or visibility.");

  if (cases.reduce((sum, test) => sum + Buffer.byteLength(test.input) + Buffer.byteLength(test.expectedOutput), 0) > 2000000) fail("INVALID_TEST_CASES", "Test payload exceeds its limit.");

  configuration(execution.language);

  const budget = integer(options.budgetMs ?? 120000, 1000, 600000);

  const timeout = AbortSignal.timeout(budget);

  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;

  const testResults: { testCaseIndex: number; passed: boolean; isHidden: boolean; pointsAwarded: number; executionTimeMs: number; memoryUsedKb: number; actualOutput: string; expectedOutput: string; errorMessage: string }[] = [];

  for (const [testCaseIndex, test] of cases.entries()) {

    if (signal.aborted) fail("EVALUATION_TIMEOUT", "Evaluation budget exhausted.", 503);

    const result = await evaluateCase(execution, test, signal);

    testResults.push({

      testCaseIndex,

      passed: result.passed,

      isHidden: test.isHidden,

      pointsAwarded: result.points,

      executionTimeMs: result.executionTimeMs,

      memoryUsedKb: result.memoryUsedKb,

      actualOutput: "",

      expectedOutput: "",

      errorMessage: result.passed ? "" : result.verdict

    });

  }

  const passedTestCases = testResults.filter(test => test.passed).length;

  const score = testResults.reduce((sum, test) => sum + test.pointsAwarded, 0);

  return {

    status: passedTestCases === cases.length ? "accepted" as const : "wrong-answer" as const,

    evaluationStatus: "completed" as const,

    totalTestCases: cases.length,

    passedTestCases,

    failedTestCases: cases.length - passedTestCases,

    score,

    maxScore,

    scorePercentage: Math.round(score / maxScore * 10000) / 100,

    executionTimeMs: testResults.reduce((sum, test) => sum + test.executionTimeMs, 0),

    memoryUsedKb: Math.max(...testResults.map(test => test.memoryUsedKb)),

    evaluatedAt: new Date(),

    testResults

  };

}

export type CodingBrowserRuntime = "javascript" | "typescript" | "python" | "sqlite";

export function hasCodingExecutor(language:CodingLanguage){
  if(language==="JavaScript" || language==="TypeScript")return false;
  try { configuration(language); return true; } catch { return false; }
}

export function getCodingExecutionPolicy(language: CodingLanguage) {

  if (!CODING_LANGUAGES.includes(language)) fail("INVALID_LANGUAGE", "Unsupported language.");

  const runtimes: Partial<Record<CodingLanguage, CodingBrowserRuntime>> = {

    JavaScript: "javascript",

    TypeScript: "typescript"

  };

  const runtime = runtimes[language] ?? null;

  return {

    language,

    runtime,

    mode: runtime ? "browser" as const : "unavailable" as const,

    automaticEvaluation: false as const,

    manualReview: true as const,

    maxSourceBytes: 100000,

    maxInputBytes: 20000,

    maxOutputBytes: 20000

  };

}

export function validateManualCodingSubmission(value: { language: CodingLanguage; sourceCode: string }) {

  if (!value || typeof value !== "object") fail("INVALID_SUBMISSION", "Invalid submission.");

  if (!CODING_LANGUAGES.includes(value.language)) fail("INVALID_LANGUAGE", "Unsupported language.");

  return {

    language: value.language,

    sourceCode: bounded(value.sourceCode, 100000, "source code", true)

  };

}

export function prepareBrowserCodingExecution(execution: Execution) {

  if (!execution || typeof execution !== "object") fail("INVALID_EXECUTION_INPUT", "Invalid execution request.");

  const policy = getCodingExecutionPolicy(execution.language);

  if (!policy.runtime) fail("LANGUAGE_UNAVAILABLE", "A free browser runtime is not configured for this language.", 422);

  return {

    runtime: policy.runtime,

    language: execution.language,

    sourceCode: bounded(execution.sourceCode, policy.maxSourceBytes, "source code", true),

    input: bounded(execution.input, policy.maxInputBytes, "input"),

    timeLimitMs: integer(execution.timeLimitMs, 100, 10000),

    memoryLimitMb: integer(execution.memoryLimitMb, 32, 512),
    maxOutputBytes: policy.maxOutputBytes,

    trusted: false as const

  };

}
