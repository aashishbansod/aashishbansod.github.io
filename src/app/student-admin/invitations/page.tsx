"use client";

import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Clock3,
  Copy,
  FileText,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Upload,
  Users,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

const API = "/api/student-admin/invitations";
const TEMPLATE = "INTERNSHIP_APPLICATION_OPEN";
const REQUEST_TIMEOUT_MS = 75_000;
const CONFIG_TIMEOUT_MS = 20_000;
const MAX_INPUT_CHARACTERS = 100_000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ResultStatus = "sent" | "queued" | "processing" | "failed" | "skipped" | "uncertain";

type Result = {
  email: string;
  status: ResultStatus;
  message: string;
};

type Limits = {
  maxRecipients?: number | null;
  dailyAdministratorRecipients?: number | null;
  maxBatchRecipients?: number | null;
  maxRequestRecipients?: number | null;
  maxRecipientsPerBatch?: number | null;
  maxDailyAdministratorRecipients?: number | null;
  unlimited?: boolean;
};

type PlanCode = "ONE_MONTH" | "THREE_MONTHS" | "SIX_MONTHS";

type Plan = {
  days: number;
  months: number;
  amount: number;
  amountInPaise: number;
  currency: "INR";
};

type Config = {
  enabled: boolean;
  template: string;
  subject: string;
  limits?: Limits;
  invitationFlowVersion?: number;
  planPolicyVersion?: number;
  mainAdminApprovalRequired?: boolean;
  plans?: Partial<Record<PlanCode, Plan>>;
};

type Reply = {
  success?: boolean;
  requestId?: string;
  message?: string;
  code?: string;
  data?: {
    requestId?: string;
    results?: Result[];
    status?: string;
    recipientCount?: number;
    truncated?: boolean;
    createdAt?: string;
    updatedAt?: string;
    enabled?: boolean;
    template?: string;
    subject?: string;
    limits?: Limits;
  };
};

type PendingBatch = {
  key: string;
  emails: string[];
};

type ParsedRecipients = {
  tokens: string[];
  emails: string[];
  invalid: string[];
  duplicateCount: number;
};

const panel =
  "rounded-3xl border border-slate-200/80 bg-white shadow-[0_18px_50px_-32px_rgba(15,23,42,0.28)]";
const inputClass =
  "w-full rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500";
const primary =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus:ring-4 focus:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-50";
const secondary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus:ring-4 focus:ring-slate-100 disabled:cursor-not-allowed disabled:opacity-50";

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function validEmail(value: string): boolean {
  if (
    value.length < 5 ||
    value.length > 254 ||
    /[\u0000-\u0020\u007f]/.test(value)
  ) {
    return false;
  }

  const parts = value.split("@");
  if (parts.length !== 2) return false;

  const [local, domain] = parts;
  if (
    !local ||
    !domain ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)
  ) {
    return false;
  }

  const labels = domain.split(".");
  if (
    labels.length < 2 ||
    !labels.every(
      (label) =>
        label.length >= 1 &&
        label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label),
    )
  ) {
    return false;
  }

  const extension = labels[labels.length - 1];
  return (
    /^[a-z]{2,63}$/i.test(extension) ||
    /^xn--[a-z0-9-]{2,59}$/i.test(extension)
  );
}

function parseRecipients(raw: string): ParsedRecipients {
  const tokens = raw
    .split(/[\s,;]+/)
    .map(normalizeEmail)
    .filter(Boolean);

  const unique = new Set<string>();
  const invalidSet = new Set<string>();

  for (const token of tokens) {
    if (validEmail(token)) unique.add(token);
    else invalidSet.add(token);
  }

  return {
    tokens,
    emails: [...unique].sort(),
    invalid: [...invalidSet].sort(),
    duplicateCount: Math.max(0, tokens.length - new Set(tokens).size),
  };
}

function finitePositiveInteger(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
    ? value
    : null;
}

function getServerBatchLimit(config: Config | null): number | null {
  if (!config?.limits) return null;

  const candidates = [
    config.limits.maxBatchRecipients,
    config.limits.maxRequestRecipients,
    config.limits.maxRecipientsPerBatch,
    config.limits.maxRecipients,
  ];

  for (const value of candidates) {
    const parsed = finitePositiveInteger(value);
    if (parsed !== null) return parsed;
  }

  return null;
}

function getDailyLimit(config: Config | null): number | null {
  if (!config?.limits) return null;

  const candidates = [
    config.limits.maxDailyAdministratorRecipients,
    config.limits.dailyAdministratorRecipients,
  ];

  for (const value of candidates) {
    const parsed = finitePositiveInteger(value);
    if (parsed !== null) return parsed;
  }

  return null;
}

function validateConfig(value: unknown): Config {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid invitation configuration.");
  }

  const data = value as Record<string, unknown>;
  if (
    typeof data.enabled !== "boolean" ||
    data.template !== TEMPLATE ||
    typeof data.subject !== "string" ||
    !data.subject.trim() ||
    data.mainAdminApprovalRequired !== true ||
    !finitePositiveInteger(data.invitationFlowVersion) ||
    !finitePositiveInteger(data.planPolicyVersion)
  ) {
    throw new Error("Invalid invitation configuration.");
  }

  const limits =
    data.limits && typeof data.limits === "object" && !Array.isArray(data.limits)
      ? (data.limits as Limits)
      : undefined;

  const plans = data.plans as Partial<Record<PlanCode, Plan>> | undefined;
  for (const [code, days, months, amount] of [["ONE_MONTH", 30, 1, 499], ["THREE_MONTHS", 90, 3, 999], ["SIX_MONTHS", 180, 6, 1699]] as const) {
    const plan = plans?.[code];
    if (!plan || plan.days !== days || plan.months !== months || plan.amount !== amount || plan.amountInPaise !== amount * 100 || plan.currency !== "INR") throw new Error("Internship plan policy mismatch.");
  }
  const limit = getServerBatchLimit({ enabled: data.enabled, template: TEMPLATE, subject: data.subject, limits });
  if (limit === null || limit > 200) throw new Error("Invalid server batch capacity.");
  return {
    enabled: data.enabled,
    template: TEMPLATE,
    subject: data.subject.trim().slice(0, 300),
    limits,
    invitationFlowVersion:
      typeof data.invitationFlowVersion === "number" &&
      Number.isSafeInteger(data.invitationFlowVersion) &&
      data.invitationFlowVersion > 0
        ? data.invitationFlowVersion
        : undefined,
    planPolicyVersion:
      typeof data.planPolicyVersion === "number" &&
      Number.isSafeInteger(data.planPolicyVersion) &&
      data.planPolicyVersion > 0
        ? data.planPolicyVersion
        : undefined,
    mainAdminApprovalRequired:
      typeof data.mainAdminApprovalRequired === "boolean"
        ? data.mainAdminApprovalRequired
        : undefined,
    plans:
      data.plans && typeof data.plans === "object" && !Array.isArray(data.plans)
        ? (data.plans as Partial<Record<PlanCode, Plan>>)
        : undefined,
  };
}

function validateResult(value: unknown): Result | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const row = value as Record<string, unknown>;
  const email = typeof row.email === "string" ? normalizeEmail(row.email) : "";
  const status =
    row.status === "sent" ||
    row.status === "queued" ||
    row.status === "processing" ||
    row.status === "failed" ||
    row.status === "skipped" ||
    row.status === "uncertain"
      ? row.status
      : null;
  const message =
    typeof row.message === "string" ? row.message.trim().slice(0, 1000) : "";

  if (!validEmail(email) || !status || !message) return null;
  return { email, status, message };
}

function parseReply(value: unknown): Reply {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid server response.");
  }
  return value as Reply;
}

async function readReply(response: Response): Promise<Reply> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    throw new Error(`Unexpected server response (${response.status}).`);
  }

  const body = parseReply(await response.json());
  if (!response.ok || body.success !== true) {
    throw new Error(
      typeof body.message === "string" && body.message.trim()
        ? body.message
        : `Request failed (${response.status}).`,
    );
  }

  return body;
}

async function apiRequest(
  url: string,
  options: RequestInit = {},
  timeoutMs = CONFIG_TIMEOUT_MS,
): Promise<Reply> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "same-origin",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...options.headers,
      },
    });

    return await readReply(response);
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(
        "The request timed out. Check the existing batch before sending again.",
      );
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

function statusStyle(status: ResultStatus): string {
  switch (status) {
    case "sent":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
    case "queued":
      return "border-blue-200 bg-blue-50 text-blue-700";
    case "processing":
      return "border-violet-200 bg-violet-50 text-violet-700";
    case "failed":
      return "border-red-200 bg-red-50 text-red-700";
    case "skipped":
      return "border-amber-200 bg-amber-50 text-amber-700";
    case "uncertain":
      return "border-orange-200 bg-orange-50 text-orange-700";
  }
}

function statusIcon(status: ResultStatus) {
  switch (status) {
    case "sent":
      return <CheckCircle2 className="h-4 w-4" aria-hidden="true" />;
    case "queued":
      return <Clock3 className="h-4 w-4" aria-hidden="true" />;
    case "processing":
      return <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />;
    case "failed":
      return <XCircle className="h-4 w-4" aria-hidden="true" />;
    case "skipped":
      return <AlertCircle className="h-4 w-4" aria-hidden="true" />;
    case "uncertain":
      return <AlertCircle className="h-4 w-4" aria-hidden="true" />;
  }
}

export default function InvitationsPage() {
  const [config, setConfig] = useState<Config | null>(null);
  const [loading, setLoading] = useState(true);
  const [raw, setRaw] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [reference, setReference] = useState("");
  const [lookup, setLookup] = useState("");
  const [batchStatus, setBatchStatus] = useState("");
  const [pending, setPending] = useState<PendingBatch | null>(null);
  const [coverage, setCoverage] = useState(0);
  const [filter, setFilter] = useState<ResultStatus | "all">("all");
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const lock = useRef(false);

  const parsed = useMemo(() => parseRecipients(raw), [raw]);
  const emails = parsed.emails;
  const invalid = parsed.invalid;
  const serverBatchLimit = useMemo(() => getServerBatchLimit(config), [config]);
  const dailyLimit = useMemo(() => getDailyLimit(config), [config]);
  const overServerLimit =
    serverBatchLimit !== null && emails.length > serverBatchLimit;

  const statistics = useMemo(() => {
    const counts: Record<ResultStatus, number> = {
      sent: 0,
      queued: 0,
      processing: 0,
      failed: 0,
      skipped: 0,
      uncertain: 0,
    };

    for (const result of results) counts[result.status] += 1;
    return counts;
  }, [results]);

  const ready =
    !loading &&
    serverBatchLimit !== null &&
    config?.enabled === true &&
    config.template === TEMPLATE &&
    emails.length > 0 &&
    invalid.length === 0 &&
    !overServerLimit &&
    consent &&
    !pending &&
    !busy;

  const loadConfig = useCallback(async () => {
    if (lock.current) return;
    lock.current = true;
    setLoading(true);
    setConfig(null);
    setError("");

    try {
      const reply = await apiRequest(API);
      const next = validateConfig(reply.data);
      setConfig(next);
    } catch (reason: unknown) {
      setConfig(null);
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to load the invitation center.",
      );
    } finally {
      lock.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadConfig();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [loadConfig]);

  const applyResults = useCallback((reply: Reply) => {
    const data = reply.data;
    if (!data || !UUID_PATTERN.test(data.requestId ?? "") || !Array.isArray(data.results) || !["queued", "processing", "completed", "review-required"].includes(data.status ?? "") || !Number.isSafeInteger(data.recipientCount) || (data.recipientCount ?? 0) < 1) throw new Error("Invalid batch response. Preserve the original request key.");
    const rows = data.results.map(validateResult);
    if (rows.some(row => row === null) || new Set(rows.map(row => row?.email)).size !== rows.length || rows.length > (data.recipientCount ?? 0)) throw new Error("Invalid recipient results.");
    setResults(rows.filter((row): row is Result => row !== null));
    setReference(data.requestId ?? "");
    setLookup(data.requestId ?? "");
    setCoverage(data.recipientCount ?? 0);
    setBatchStatus(data.status ?? "");
    setFilter("all");
  }, []);

  async function dispatch(batch: PendingBatch) {
    if (lock.current) return;

    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setPending(batch);

    try {
      const reply = await apiRequest(
        API,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": batch.key,
          },
          body: JSON.stringify({
            action: "send-invitations",
            template: TEMPLATE,
            emails: batch.emails,
            consentConfirmed: true,
          }),
        },
        REQUEST_TIMEOUT_MS,
      );

      applyResults(reply);
      setNotice(reply.data?.status === "review-required" ? "Batch requires administrator reconciliation. Do not resend." : reply.message || "Invitation batch queued successfully.");
      setPending(null);
      setRaw("");
      setConsent(false);
    } catch (reason: unknown) {
      setError(
        `${
          reason instanceof Error ? reason.message : "Invitation request failed."
        } Do not create a duplicate request. Recheck the same batch first.`,
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || lock.current) return;

    if (!globalThis.crypto?.randomUUID) {
      setError("A secure browser context is required to create a batch.");
      return;
    }

    if (
      !window.confirm(
        `Send the official internship invitation to ${emails.length.toLocaleString()} authorized recipient${emails.length === 1 ? "" : "s"}?`,
      )
    ) {
      return;
    }

    setResults([]);
    setReference("");
    setBatchStatus("");
    setCopied(false);

    void dispatch({
      key: globalThis.crypto.randomUUID(),
      emails,
    });
  }

  async function checkBatch(referenceOverride?: string) {
    const id = (referenceOverride ?? lookup).trim().toLowerCase();
    if (lock.current || !UUID_PATTERN.test(id)) {
      if (id) setError("Enter a valid batch request ID.");
      return;
    }

    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const reply = await apiRequest(
        `${API}?requestId=${encodeURIComponent(id)}`,
      );
      applyResults(reply);
      setNotice(
        `Batch status: ${
          typeof reply.data?.status === "string"
            ? reply.data.status
            : "available"
        }.`,
      );
    } catch (reason: unknown) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to retrieve the invitation batch.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function copyReference() {
    if (!reference || !navigator.clipboard) return;

    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || lock.current || pending) return;
    lock.current = true;
    setBusy(true);
    try {

    setError("");

    if (file.size > 100_000) {
      setError("Import file is too large. Use a text or CSV file up to 100 KB.");
      return;
    }

    const extension = file.name.split(".").pop()?.toLowerCase();
    if (extension !== "txt" && extension !== "csv") {
      setError("Only .txt and .csv recipient files are supported.");
      return;
    }

    try {
      const content = await file.text();
      const next = raw ? `${raw}\n${content}` : content;

      if (next.length > MAX_INPUT_CHARACTERS) {
        setError("Recipient input is too large for this browser session.");
        return;
      }

      setRaw(next);
      setConsent(false);
    } catch {
      setError("The recipient file could not be read.");
    }
    } finally { lock.current = false; setBusy(false); }
  }

  function clearComposer() {
    if (busy || pending) return;
    setRaw("");
    setConsent(false);
    setError("");
  }

  useEffect(() => {
    if (!pending && !busy) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pending, busy]);

  const sendLabel =
    emails.length === 1
      ? "Queue invitation"
      : `Queue ${emails.length.toLocaleString()} invitations`;

  return (
    <main className="min-h-full bg-[radial-gradient(circle_at_top_left,_rgba(37,99,235,0.08),_transparent_28%),linear-gradient(to_bottom,_#f8fafc,_#ffffff_340px)] px-4 py-6 text-slate-950 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1500px] space-y-6">
        <header className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700">
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                Student Operations / Communications
              </span>
              <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Main Admin controlled access
              </span>
            </div>
            <h1 className="text-3xl font-black tracking-tight sm:text-4xl">
              Internship Email Center
            </h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 sm:text-base">
              Send the official internship application invitation to one student
              or a large authorized recipient list with duplicate protection,
              unsubscribe handling, and auditable batch references.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadConfig()}
            disabled={loading || busy || Boolean(pending)}
            className={secondary}
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh access
          </button>
        </header>

        {loading && (
          <div
            role="status"
            className="flex items-center gap-3 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-800"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Verifying Student Operations access and invitation configuration…
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0"
              aria-hidden="true"
            />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900"
          >
            <BadgeCheck
              className="mt-0.5 h-5 w-5 shrink-0"
              aria-hidden="true"
            />
            <span>{notice}</span>
          </div>
        )}

        {config && (
          <>
            <section className="grid gap-3 md:grid-cols-3">
              {([
                ["ONE_MONTH", "30 Days", "₹499"],
                ["THREE_MONTHS", "90 Days", "₹999"],
                ["SIX_MONTHS", "180 Days", "₹1,699"],
              ] as const).map(([code, duration, price]) => {
                const plan = config.plans?.[code];
                return (
                  <div key={code} className={`${panel} p-5`}>
                    <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-600">
                      {duration} Internship
                    </p>
                    <div className="mt-2 flex items-end justify-between gap-3">
                      <p className="text-2xl font-black">
                        {plan?.currency === "INR" && Number.isFinite(plan.amount)
                          ? `₹${plan.amount.toLocaleString("en-IN")}`
                          : price}
                      </p>
                      <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700">
                        New plan
                      </span>
                    </div>
                  </div>
                );
              })}
            </section>

            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
              <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5">
                Policy v{config.planPolicyVersion ?? 3}
              </span>
              <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5">
                Invitation flow v{config.invitationFlowVersion ?? 2}
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-emerald-700">
                {config.mainAdminApprovalRequired === false
                  ? "Authorized operations access"
                  : "Main Admin approval required"}
              </span>
            </div>
            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {(
                [
                  ["sent", "Provider accepted", statistics.sent],
                  ["queued", "Queued", statistics.queued],
                  ["processing", "Processing", statistics.processing],
                  ["uncertain", "Uncertain / protected", statistics.uncertain],
                  ["failed", "Failed", statistics.failed],
                  ["skipped", "Skipped / protected", statistics.skipped],
                ] as const
              ).map(([status, label, count]) => (
                <div key={status} className={`${panel} p-5`}>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-semibold text-slate-500">
                      {label}
                    </p>
                    <span
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border ${statusStyle(status)}`}
                    >
                      {statusIcon(status)}
                    </span>
                  </div>
                  <p className="mt-4 text-3xl font-black tracking-tight">
                    {count.toLocaleString()}
                  </p>
                </div>
              ))}
            </section>

            {!config.enabled && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-900">
                Invitation sending is disabled by server configuration. No
                recipient can be sent until the server enables this campaign.
              </div>
            )}

            <section className="grid gap-6 xl:grid-cols-[minmax(0,1.08fr)_minmax(420px,0.92fr)]">
              <form onSubmit={submit} className={`${panel} overflow-hidden`}>
                <div className="border-b border-slate-100 px-5 py-5 sm:px-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h2 className="text-xl font-black">
                        Create invitation batch
                      </h2>
                      <p className="mt-1 text-sm leading-6 text-slate-600">
                        Single and bulk sending use the same protected flow.
                        Paste emails, comma-separated values, or import a TXT/CSV
                        list.
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      {emails.length.toLocaleString()} valid unique
                    </span>
                  </div>
                </div>

                <div className="space-y-5 p-5 sm:p-6">
                  <div>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="recipients"
                        className="text-sm font-bold text-slate-800"
                      >
                        Student email addresses
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          ref={fileRef}
                          type="file"
                          accept=".txt,.csv,text/plain,text/csv"
                          className="hidden"
                          onChange={(event) => void importFile(event)}
                        />
                        <button
                          type="button"
                          onClick={() => fileRef.current?.click()}
                          disabled={busy || Boolean(pending)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 hover:text-blue-800 disabled:opacity-50"
                        >
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          Import TXT/CSV
                        </button>
                        <button
                          type="button"
                          onClick={clearComposer}
                          disabled={busy || Boolean(pending) || !raw}
                          className="text-xs font-bold text-slate-500 hover:text-slate-800 disabled:opacity-50"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    <textarea
                      id="recipients"
                      value={raw}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value.length <= MAX_INPUT_CHARACTERS) {
                          setRaw(value);
                          setConsent(false);
                          setError("");
                        }
                      }}
                      disabled={busy || Boolean(pending)}
                      rows={12}
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      placeholder={
                        "student@example.com\nstudent2@example.com, student3@example.com"
                      }
                      className={`${inputClass} min-h-72 resize-y font-mono text-[13px] leading-6`}
                    />

                    <div className="mt-3 grid gap-2 text-xs sm:grid-cols-4">
                      <div className="rounded-xl bg-slate-50 px-3 py-2.5 text-slate-600">
                        <span className="font-black text-slate-900">
                          {parsed.tokens.length.toLocaleString()}
                        </span>{" "}
                        entered
                      </div>
                      <div className="rounded-xl bg-emerald-50 px-3 py-2.5 text-emerald-700">
                        <span className="font-black">
                          {emails.length.toLocaleString()}
                        </span>{" "}
                        unique valid
                      </div>
                      <div className="rounded-xl bg-amber-50 px-3 py-2.5 text-amber-700">
                        <span className="font-black">
                          {parsed.duplicateCount.toLocaleString()}
                        </span>{" "}
                        duplicates
                      </div>
                      <div className="rounded-xl bg-red-50 px-3 py-2.5 text-red-700">
                        <span className="font-black">
                          {invalid.length.toLocaleString()}
                        </span>{" "}
                        invalid
                      </div>
                    </div>
                  </div>

                  {invalid.length > 0 && (
                    <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
                      <p className="text-sm font-bold text-red-800">
                        Fix invalid recipient addresses before sending
                      </p>
                      <p className="mt-2 break-words text-xs leading-5 text-red-700">
                        {invalid.slice(0, 12).join(", ")}
                        {invalid.length > 12
                          ? ` and ${invalid.length - 12} more`
                          : ""}
                      </p>
                    </div>
                  )}

                  {overServerLimit && serverBatchLimit !== null && (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                      This server currently accepts up to{" "}
                      <strong>{serverBatchLimit.toLocaleString()}</strong>{" "}
                      recipients in one request. Split larger authorized lists into separate batches.
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">
                        Batch capacity
                      </p>
                      <p className="mt-2 text-lg font-black">
                        {serverBatchLimit === null
                          ? "Server managed"
                          : serverBatchLimit.toLocaleString()}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-slate-500">
                        The backend and email provider remain authoritative for
                        safe sending capacity.
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">
                        Daily capacity
                      </p>
                      <p className="mt-2 text-lg font-black">
                        {dailyLimit === null
                          ? "Server managed"
                          : dailyLimit.toLocaleString()}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-slate-500">
                        Main Admin permissions and provider policies are checked
                        again by the server.
                      </p>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-6">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(event) => setConsent(event.target.checked)}
                      disabled={busy || Boolean(pending)}
                      className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      <strong className="text-slate-900">
                        Recipient authorization confirmed.
                      </strong>{" "}
                      I confirm these recipients are authorized to receive
                      internship communications and this application campaign
                      is currently open.
                    </span>
                  </label>

                  <div className="flex flex-col gap-3 sm:flex-row">
                    <button
                      type="submit"
                      disabled={!ready}
                      className={`${primary} sm:min-w-52`}
                    >
                      {busy ? (
                        <Loader2
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Send className="h-4 w-4" aria-hidden="true" />
                      )}
                      {busy ? "Processing batch…" : sendLabel}
                    </button>
                    <p className="self-center text-xs leading-5 text-slate-500">
                      Provider acceptance is recorded per recipient. It does not
                      guarantee inbox delivery.
                    </p>
                  </div>

                  {pending && (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                      <p className="text-sm font-bold text-amber-900">
                        Unresolved request protected from duplicate sending
                      </p>
                      <p className="mt-1 text-xs leading-5 text-amber-800">
                        Recheck the same idempotent request. Do not create a new
                        batch for these recipients until its outcome is known.
                      </p>
                      <button
                        type="button"
                        onClick={() => void dispatch(pending)}
                        disabled={busy || !config.enabled}
                        className={`${secondary} mt-3`}
                      >
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                        Recheck same request
                      </button>
                    </div>
                  )}
                </div>
              </form>

              <section className={`${panel} overflow-hidden`}>
                <div className="border-b border-slate-100 px-5 py-5 sm:px-6">
                  <h2 className="text-xl font-black">Illustrative email preview</h2>
                  <p className="mt-1 break-words text-sm text-slate-500">
                    Subject: {config.subject}
                  </p>
                </div>

                <div className="p-4 sm:p-6">
                  <div className="overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-sm">
                    <div className="bg-[#08142d] px-6 py-9 text-center text-white">
                      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-600 text-2xl font-black shadow-lg shadow-blue-950/20">
                        CN
                      </div>
                      <h3 className="mt-5 text-2xl font-black">
                        CyberNet Technology
                      </h3>
                      <p className="mt-2 text-[11px] font-bold tracking-[0.22em] text-blue-300">
                        CAREERS &amp; INTERNSHIPS
                      </p>
                    </div>

                    <div className="px-6 py-8 text-center sm:px-10">
                      <div className="mx-auto mb-7 flex h-24 w-24 items-center justify-center rounded-[28px] bg-blue-50 text-blue-600">
                        <FileText className="h-11 w-11" aria-hidden="true" />
                      </div>
                      <p className="text-[11px] font-black tracking-[0.2em] text-blue-700">
                        APPLICATIONS ARE OPEN
                      </p>
                      <h3 className="mt-4 text-2xl font-black tracking-tight sm:text-3xl">
                        Internship Applications Are Open!
                      </h3>
                      <p className="mt-6 font-bold">Hello Student,</p>
                      <p className="mx-auto mt-4 max-w-md text-sm leading-7 text-slate-600">
                        We are pleased to announce that internship applications
                        are now open at CyberNet Technology.
                      </p>
                      <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-slate-600">
                        Take the next step in your professional journey and
                        submit your internship application today.
                      </p>
                      <span className="mt-7 inline-flex rounded-xl bg-blue-600 px-7 py-4 text-sm font-black text-white">
                        Apply for Internship →
                      </span>
                      <p className="mt-7 text-xs leading-5 text-slate-500">
                        Applications are subject to eligibility review and the
                        official selection process.
                      </p>
                    </div>

                    <div className="border-t border-slate-100 bg-slate-50 px-6 py-5 text-center text-xs leading-5 text-slate-500">
                      The server inserts the official application link and a
                      signed unsubscribe link for each recipient.
                    </div>
                  </div>
                </div>
              </section>
            </section>

            <section className={`${panel} overflow-hidden`}>
              <div className="flex flex-col gap-4 border-b border-slate-100 px-5 py-5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h2 className="text-xl font-black">Batch results & audit</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Retrieve a previous batch by its request ID without
                    generating another send.
                  </p>
                </div>

                <div className="flex w-full max-w-xl flex-col gap-2 sm:flex-row">
                  <input
                    aria-label="Batch request ID"
                    value={lookup}
                    onChange={(event) => {
                      setLookup(event.target.value.slice(0, 36));
                      setError("");
                    }}
                    maxLength={36}
                    placeholder="Batch request ID"
                    className={inputClass}
                  />
                  <button
                    type="button"
                    onClick={() => void checkBatch()}
                    disabled={busy || loading || !UUID_PATTERN.test(lookup.trim())}
                    className={`${secondary} shrink-0`}
                  >
                    <Search className="h-4 w-4" aria-hidden="true" />
                    Find batch
                  </button>
                </div>
              </div>

              {(reference || batchStatus) && (
                <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-4 text-sm sm:px-6 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    {batchStatus && (
                      <p className="font-bold capitalize text-slate-900">
                        Status: {batchStatus.replace(/-/g, " ")}
                      </p>
                    )}
                    {reference && (
                      <p className="mt-1 break-all font-mono text-xs text-slate-500">
                        {reference}
                      </p>
                    )}
                  </div>
                  {reference && (
                    <button
                      type="button"
                      onClick={() => void copyReference()}
                      className={`${secondary} shrink-0`}
                    >
                      {copied ? (
                        <CheckCircle2
                          className="h-4 w-4"
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      {copied ? "Copied" : "Copy reference"}
                    </button>
                  )}
                </div>
              )}

              {reference && <div className="flex flex-wrap items-center gap-3 px-6 py-4 text-sm"><span>{results.length} of {coverage} recipient records shown. Skipped recipients may not appear in subsequent status responses.</span><select aria-label="Filter delivery status" value={filter} onChange={event => setFilter(event.target.value as ResultStatus | "all")} className="rounded-xl border border-slate-200 p-2"><option value="all">All statuses</option>{(["sent", "queued", "processing", "failed", "skipped", "uncertain"] as const).map(status => <option key={status} value={status}>{status}</option>)}</select><button type="button" className={secondary} disabled={busy || loading} onClick={() => void checkBatch(reference)}>Refresh batch</button></div>}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-[0.12em] text-slate-500">
                    <tr>
                      <th className="px-5 py-4 font-bold sm:px-6">Recipient</th>
                      <th className="px-5 py-4 font-bold">Status</th>
                      <th className="px-5 py-4 font-bold sm:px-6">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.filter(result => filter === "all" || result.status === filter).map((result, index) => (
                      <tr
                        key={`${result.email}-${index}`}
                        className="border-t border-slate-100"
                      >
                        <td className="px-5 py-4 font-medium text-slate-900 sm:px-6">
                          {result.email}
                        </td>
                        <td className="px-5 py-4">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${statusStyle(result.status)}`}
                          >
                            {statusIcon(result.status)}
                            {result.status === "sent"
                              ? "Provider accepted"
                              : result.status}
                          </span>
                        </td>
                        <td className="px-5 py-4 leading-6 text-slate-600 sm:px-6">
                          {result.message}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {!results.length && (
                  <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                      <Mail className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <p className="mt-4 font-bold text-slate-800">
                      No batch results loaded
                    </p>
                    <p className="mt-1 max-w-md text-sm leading-6 text-slate-500">
                      Send a new authorized batch or retrieve an existing batch
                      using its request reference.
                    </p>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
