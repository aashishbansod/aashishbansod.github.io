"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  BadgeCheck,
  BriefcaseBusiness,
  CalendarDays,
  Copy,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Hash,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { normalizePermanentInternId } from "@/lib/public-credential-policy";

const ID_PATTERN =
  /^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/;

const MAX_CERTIFICATE_ID_LENGTH = 44;
const REQUEST_TIMEOUT_MS = 20_000;

const PLAN_CONFIG = Object.freeze({
  ONE_MONTH: {
    code: "ONE_MONTH",
    label: "1 Month",
    durationDays: 30,
  },
  THREE_MONTHS: {
    code: "THREE_MONTHS",
    label: "3 Months",
    durationDays: 90,
  },
  SIX_MONTHS: {
    code: "SIX_MONTHS",
    label: "6 Months",
    durationDays: 180,
  },
});

type PlanCode = keyof typeof PLAN_CONFIG;

type VerifiedCertificate = {
  id: string;
  name: string;
  internId: string;
  domain: string;
  planCode: PlanCode;
  planLabel: string;
  days: number;
  issuedAt: string;
  completedAt: string;
  startAt: string;
  endAt: string;
  expiryAt: string | null;
  internshipStatus: "completed";
  verifiedAt: string;
  verificationReference: string;
};

type VerifiedInternship = {
  name: string;
  internId: string;
  domain: string;
  planLabel: string;
  days: number;
  mode: string | null;
  startAt: string;
  endAt: string;
  status: "active" | "completed" | "expired" | "suspended";
  certificateId: string | null;
  certificateIssueDate: string | null;
  certificateStatus: string;
  verifiedAt: string;
  verificationReference: string;
};

type VerificationState =
  | { type: "idle" }
  | { type: "loading" }
  | { type: "error"; message: string }
  | { type: "verified"; certificate: VerifiedCertificate }
  | { type: "verified-internship"; internship: VerifiedInternship };

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function safeText(value: unknown, maxLength: number): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > maxLength ||
    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)
  ) {
    throw new Error("Certificate details could not be confirmed.");
  }

  return value.trim();
}

function safeTimestamp(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Certificate dates could not be confirmed.");
  }

  const parsed = Date.parse(value);

  if (!Number.isFinite(parsed)) {
    throw new Error("Certificate dates could not be confirmed.");
  }

  return value;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isPlanCode(value: unknown): value is PlanCode {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(PLAN_CONFIG, value)
  );
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

function parseCertificate(
  value: unknown,
  identifier: string,
): VerifiedCertificate {
  const certificate = asObject(value);

  if (
    certificate.certificateId !== identifier ||
    certificate.status !== "issued" ||
    !isPlanCode(certificate.internshipPlanCode)
  ) {
    throw new Error("Certificate details could not be confirmed.");
  }

  const plan = PLAN_CONFIG[certificate.internshipPlanCode];

  if (certificate.internshipDurationDays !== plan.durationDays) {
    throw new Error("Certificate plan details could not be confirmed.");
  }

  const issuedAt = safeTimestamp(certificate.issueDate);
  const completedAt = safeTimestamp(certificate.internshipCompletedAt);
  const startAt = safeTimestamp(certificate.internshipStartedAt);
  const endAt = safeTimestamp(certificate.internshipEndsAt);
  const expiryAt =
    certificate.expiryDate == null
      ? null
      : safeTimestamp(certificate.expiryDate);

  const issuedTime = Date.parse(issuedAt);
  const completedTime = Date.parse(completedAt);
  const startTime = Date.parse(startAt);
  const endTime = Date.parse(endAt);
  const now = Date.now();

  if (
    endTime - startTime !== plan.durationDays * 86_400_000 ||
    completedTime < endTime ||
    completedTime > issuedTime ||
    issuedTime > now ||
    (expiryAt !== null && Date.parse(expiryAt) <= now)
  ) {
    throw new Error("Certificate dates could not be confirmed.");
  }

  return {
    id: identifier,
    name: safeText(
      certificate.certificateName ?? certificate.studentName,
      150,
    ),
    internId: safeText(certificate.internId, 128),
    domain: safeText(certificate.internship, 200),
    planCode: certificate.internshipPlanCode,
    planLabel: plan.label,
    days: plan.durationDays,
    issuedAt,
    completedAt,
    startAt,
    endAt,
    expiryAt,
    internshipStatus: "completed",
    verifiedAt: safeTimestamp(certificate.verifiedAt),
    verificationReference: safeText(certificate.verificationReference, 80),
  };
}

function parseInternship(value: unknown, requestedId: string): VerifiedInternship {
  const record = asObject(value);
  const status = record.status ?? record.internshipStatus;
  const planCode = record.internshipPlanCode;
  if (record.internId !== requestedId ||
      !["active", "completed", "expired"].includes(String(status)) || !isPlanCode(planCode) ||
      record.organization !== "CyberNet Technology" || !isNonEmptyString(record.verificationReference)) {
    throw new Error(status === "suspended" ? "This internship is suspended and cannot be verified as active." : "This internship credential could not be verified.");
  }
  const plan = PLAN_CONFIG[planCode];
  const startAt = record.internshipStartDate;
  const endAt = record.internshipEndDate;
  const verifiedAt = record.verifiedAt;
  if (record.internshipDurationDays !== plan.durationDays || record.internshipPlan !== plan.label ||
      !isValidDate(startAt) || !isValidDate(endAt) || !isValidDate(verifiedAt) ||
      new Date(endAt).getTime() - new Date(startAt).getTime() !== plan.durationDays * 86_400_000) {
    throw new Error("Internship enrollment details could not be confirmed.");
  }
  return {
    name: isNonEmptyString(record.studentName) ? safeText(record.studentName, 120) : "Verified student",
    internId: requestedId,
    domain: safeText(record.internshipDomain, 150),
    planLabel: plan.label,
    days: plan.durationDays,
    mode: isNonEmptyString(record.internshipMode) ? safeText(record.internshipMode, 40) : null,
    startAt,
    endAt,
    status: status as VerifiedInternship["status"],
    certificateId: record.certificateId == null ? null : safeText(record.certificateId, 64),
    certificateIssueDate: record.certificateIssueDate == null ? null : safeTimestamp(record.certificateIssueDate),
    certificateStatus: safeText(record.certificateStatus, 30),
    verifiedAt,
    verificationReference: safeText(record.verificationReference, 80),
  };
}

function normalizeErrorMessage(
  payload: Record<string, unknown>,
  status: number,
): string {
  if (status === 429) {
    return "Too many verification requests. Please try again shortly.";
  }

  if (status === 503) {
    return "Verification service is temporarily unavailable. Please retry.";
  }

  if (status === 400) {
    return "Enter a valid CyberNet certificate ID.";
  }

  if (payload.valid === false) {
    if (payload.status === "revoked") {
      return "This certificate has been revoked and is no longer valid.";
    }

    if (payload.status === "expired") {
      return "This certificate has expired.";
    }

    if (payload.status === "pending") {
      return "This certificate is not issued yet and cannot be verified as authentic.";
    }

    return "This certificate could not be verified.";
  }

  return "Certificate verification could not be completed. Please retry.";
}

export default function CertificatePage() {
  const [method, setMethod] = useState<"internship" | "certificate">("certificate");
  const [certificateId, setCertificateId] = useState("");
  const [internId, setInternId] = useState("");
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<VerificationState>({ type: "idle" });
  const activeRequest = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  const loading = state.type === "loading";
  const certificate = state.type === "verified" ? state.certificate : null;
  const internship = state.type === "verified-internship" ? state.internship : null;
  const error = state.type === "error" ? state.message : "";

  const normalizedId = useMemo(
    () => certificateId.trim().toUpperCase(),
    [certificateId],
  );

  const verify = useCallback(async (rawValue: string, updateUrl = true) => {
    const identifier = rawValue.trim().toUpperCase();

    activeRequest.current?.abort();
    activeRequest.current = null;

    if (!ID_PATTERN.test(identifier)) {
      if (mounted.current) {
        setCertificateId(identifier.slice(0, MAX_CERTIFICATE_ID_LENGTH));
        setState({
          type: "error",
          message: "Enter a valid CyberNet certificate ID.",
        });
      }
      return;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (mounted.current) {
        setCertificateId(identifier);
        setState({
          type: "error",
          message: "You are offline. Connect to the internet and try again.",
        });
      }
      return;
    }

    const controller = new AbortController();
    activeRequest.current = controller;

    if (mounted.current) {
      setCertificateId(identifier);
      setState({ type: "loading" });
    }

    const timeout = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT_MS,
    );

    try {
      const query = new URLSearchParams({ certificateId: identifier });
      const response = await fetch(`/api/certificates/verify?${query.toString()}`, {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: {
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      if (activeRequest.current !== controller || controller.signal.aborted) {
        return;
      }

      const contentType = response.headers.get("content-type") ?? "";

      if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error("Verification service returned an invalid response.");
      }

      const payload = asObject(await response.json().catch(() => null));

      if (!response.ok || payload.success !== true || typeof payload.valid !== "boolean") {
        throw new Error(normalizeErrorMessage(payload, response.status));
      }

      if (payload.valid !== true || payload.status !== "issued") {
        throw new Error(normalizeErrorMessage(payload, response.status));
      }

      const verifiedCertificate = parseCertificate(
        payload.certificate,
        identifier,
      );

      if (!mounted.current || activeRequest.current !== controller) {
        return;
      }

      setState({
        type: "verified",
        certificate: verifiedCertificate,
      });

      if (updateUrl) {
        const url = new URL(window.location.href);
        url.search = "";
        url.searchParams.set("certificateId", identifier);
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      }
    } catch (cause: unknown) {
      if (!mounted.current || activeRequest.current !== controller) {
        return;
      }

      const message = controller.signal.aborted
        ? "Verification timed out. Please retry."
        : cause instanceof Error && cause.message
          ? cause.message
          : "Verification service is temporarily unavailable.";

      setState({ type: "error", message });
    } finally {
      window.clearTimeout(timeout);

      if (activeRequest.current === controller) {
        activeRequest.current = null;
      }
    }
  }, []);

  const verifyInternship = useCallback(async (rawValue: string, updateUrl = true) => {
    const identifier = rawValue.trim().toUpperCase();
    activeRequest.current?.abort();
    activeRequest.current = null;
    if (normalizePermanentInternId(identifier) !== identifier) {
      setInternId(identifier.slice(0, 60));
      setState({ type: "error", message: "Enter a valid permanent CyberNet Intern ID." });
      return;
    }
    const controller = new AbortController();
    activeRequest.current = controller;
    setInternId(identifier);
    setState({ type: "loading" });
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const query = new URLSearchParams({ internId: identifier });
      const response = await fetch(`/api/internships/verify?${query}`, {
        method: "GET", cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
        headers: { Accept: "application/json" }, signal: controller.signal,
      });
      if (activeRequest.current !== controller || controller.signal.aborted) return;
      const payload = asObject(await response.json().catch(() => null));
      if (!response.ok || payload.success !== true || payload.verified !== true) {
        if (response.status === 429) throw new Error("Too many verification requests. Please retry shortly.");
        if (response.status === 503) throw new Error("Verification is temporarily unavailable. Please retry.");
        if (payload.status === "suspended") throw new Error("This internship is suspended and cannot be verified as active.");
        if (payload.status === "pending") throw new Error("This enrollment is pending and is not yet an active internship credential.");
        throw new Error("This internship credential could not be verified.");
      }
      const verifiedInternship = parseInternship(payload.credential, identifier);
      if (!mounted.current || activeRequest.current !== controller) return;
      setState({ type: "verified-internship", internship: verifiedInternship });
      if (updateUrl) {
        const url = new URL(window.location.href);
        url.search = "";
        url.searchParams.set("internId", identifier);
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      }
    } catch (cause: unknown) {
      if (!mounted.current || activeRequest.current !== controller) return;
      setState({ type: "error", message: controller.signal.aborted ? "Verification timed out. Please retry." : cause instanceof Error ? cause.message : "Verification is temporarily unavailable." });
    } finally {
      window.clearTimeout(timeout);
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;

    queueMicrotask(() => {
      if (!mounted.current) {
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const values = params.getAll("certificateId");
      const internValues = params.getAll("internId");

      if (values.length === 0 && internValues.length === 1 && internValues[0].length <= 60) {
        const identifier = internValues[0].trim().toUpperCase();
        setMethod("internship");
        setInternId(identifier);
        void verifyInternship(identifier, false);
      } else if (internValues.length > 0 || (values.length === 1 && values[0].length <= 64)) {
        if (internValues.length > 0 || values.length !== 1) {
          setState({ type: "error", message: "Invalid credential verification link." });
          return;
        }
        const identifier = values[0].trim().toUpperCase();
        setMethod("certificate");
        setCertificateId(identifier.slice(0, MAX_CERTIFICATE_ID_LENGTH));

        if (ID_PATTERN.test(identifier)) {
          void verify(identifier, false);
        } else {
          setState({
            type: "error",
            message: "Invalid certificate verification link.",
          });
        }
      } else if (values.length > 0) {
        setState({
          type: "error",
          message: "Invalid certificate verification link.",
        });
      }
    });

    return () => {
      mounted.current = false;
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [verify, verifyInternship]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (method === "internship") void verifyInternship(internId);
    else void verify(certificateId);
  }

  function changeMethod(next: "internship" | "certificate") {
    activeRequest.current?.abort();
    activeRequest.current = null;
    setMethod(next);
    setState({ type: "idle" });
    setCopied(false);
    const url = new URL(window.location.href);
    url.search = "";
    window.history.replaceState(null, "", `${url.pathname}${url.hash}`);
  }

  function handleIdChange(value: string) {
    const normalized = value
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, "")
      .slice(0, MAX_CERTIFICATE_ID_LENGTH);

    setCertificateId(normalized);

    if (state.type !== "idle") {
      setState({ type: "idle" });
    }
  }

  function handleInternIdChange(value: string) {
    setInternId(value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 60));
    if (state.type !== "idle") setState({ type: "idle" });
  }

  async function copyVerificationLink() {
    if (!certificate) return;
    const url = new URL("/certificate", window.location.origin);
    url.searchParams.set("certificateId", certificate.id);
    await navigator.clipboard.writeText(url.toString());
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <main className="relative flex min-h-screen flex-col overflow-hidden bg-[#f7faff] text-slate-950">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(circle_at_top,rgba(37,99,235,0.14),transparent_58%)]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -left-32 top-36 h-72 w-72 rounded-full bg-blue-100/70 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -right-32 bottom-20 h-80 w-80 rounded-full bg-sky-100/70 blur-3xl"
        aria-hidden="true"
      />

      <header className="relative z-10 border-b border-slate-200/80 bg-white/85 px-4 py-4 backdrop-blur-xl sm:px-6">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex min-w-0 items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white shadow-sm shadow-blue-700/20">
              <ShieldCheck size={21} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-extrabold tracking-tight text-slate-950 sm:text-base">
                CyberNet Technology
              </span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.18em] text-blue-700 sm:text-[11px]">
                Official Verification
              </span>
            </span>
          </Link>

          <Link
            href="/"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 shadow-sm transition hover:border-blue-200 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100 sm:px-4 sm:text-sm"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Home
          </Link>
        </div>
      </header>

      <section
        className="relative z-10 flex flex-1 items-center justify-center px-4 py-10 sm:px-6 sm:py-14 lg:py-16"
        aria-labelledby="certificate-verification-title"
      >
        <div className="mx-auto w-full max-w-3xl">
          <div className="mb-6 text-center sm:mb-8">
            <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-blue-200 bg-white/90 px-3.5 py-2 text-xs font-bold text-blue-700 shadow-sm backdrop-blur">
              <Sparkles size={14} aria-hidden="true" />
              CyberNet Internship Credential
            </div>
            <h1
              id="certificate-verification-title"
              className="mx-auto mt-5 max-w-2xl text-3xl font-black tracking-[-0.035em] text-slate-950 sm:text-4xl lg:text-[44px] lg:leading-[1.08]"
            >
              Verify a CyberNet credential
            </h1>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-slate-600 sm:text-base">
              Verify a permanent internship identity or an officially issued certificate against current CyberNet records.
            </p>
          </div>

          <div className="rounded-[28px] border border-white/80 bg-white/95 p-4 shadow-[0_24px_70px_-28px_rgba(15,23,42,0.28)] ring-1 ring-slate-200/80 backdrop-blur sm:p-7 lg:p-8">
            <div className="rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50 via-white to-sky-50 p-5 sm:p-6">
              <div className="flex flex-col items-center text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-700 text-white shadow-lg shadow-blue-700/20">
                  <ShieldCheck size={29} strokeWidth={2.1} aria-hidden="true" />
                </div>
                <h2 className="mt-4 text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
                  {method === "internship" ? "Internship ID Verification" : "Certificate Verification"}
                </h2>
                <p className="mt-1.5 max-w-md text-sm leading-6 text-slate-600">
                  {method === "internship" ? "Confirm the permanent Intern ID and current internship standing." : "Enter the certificate ID exactly as shown on the issued certificate or open its QR verification link."}
                </p>
              </div>

              <div className="mx-auto mt-5 grid max-w-xl grid-cols-2 rounded-xl border border-blue-100 bg-white p-1" role="tablist" aria-label="Credential verification method">
                <button type="button" role="tab" aria-selected={method === "internship"} onClick={() => changeMethod("internship")} className={`rounded-lg px-3 py-3 text-xs font-bold transition sm:text-sm ${method === "internship" ? "bg-blue-700 text-white shadow-sm" : "text-slate-600 hover:bg-blue-50 hover:text-blue-800"}`}>Internship ID</button>
                <button type="button" role="tab" aria-selected={method === "certificate"} onClick={() => changeMethod("certificate")} className={`rounded-lg px-3 py-3 text-xs font-bold transition sm:text-sm ${method === "certificate" ? "bg-blue-700 text-white shadow-sm" : "text-slate-600 hover:bg-blue-50 hover:text-blue-800"}`}>Certificate ID</button>
              </div>

              <form
                onSubmit={submit}
                noValidate
                className="mx-auto mt-6 max-w-xl"
                aria-busy={loading}
              >
                <label
                  htmlFor={method === "internship" ? "internship-id" : "certificate-id"}
                  className="mb-2 block text-left text-sm font-bold text-slate-800"
                >
                  {method === "internship" ? "Permanent Intern ID" : "Certificate ID"}
                </label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <div className="relative min-w-0 flex-1">
                    <Hash
                      size={18}
                      className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      id={method === "internship" ? "internship-id" : "certificate-id"}
                      name={method === "internship" ? "internId" : "certificateId"}
                      type="text"
                      value={method === "internship" ? internId : certificateId}
                      onChange={(event) => method === "internship" ? handleInternIdChange(event.target.value) : handleIdChange(event.target.value)}
                      disabled={loading}
                      maxLength={method === "internship" ? 60 : MAX_CERTIFICATE_ID_LENGTH}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      inputMode="text"
                      placeholder={method === "internship" ? "CNT-DOMAIN-2026-0001" : "CN-CERT-XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? "verification-error" : "certificate-id-help"}
                      className="h-14 w-full rounded-xl border border-slate-300 bg-white pl-11 pr-4 font-mono text-xs font-semibold tracking-tight text-slate-900 outline-none transition placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-50 sm:text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading || (method === "internship" ? normalizePermanentInternId(internId) !== internId : !ID_PATTERN.test(normalizedId))}
                    className="inline-flex h-14 shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-700 px-6 text-sm font-bold text-white shadow-md shadow-blue-700/20 transition hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-50 sm:min-w-[168px]"
                  >
                    {loading ? (
                      <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Search size={18} aria-hidden="true" />
                    )}
                    {loading ? "Verifying…" : method === "internship" ? "Verify Intern ID" : "Verify Certificate"}
                  </button>
                </div>
                <p
                  id="certificate-id-help"
                  className="mt-2 text-left text-xs leading-5 text-slate-500"
                >
                  {method === "internship" ? "Applicant IDs are not permanent internship credentials. Enrollment and payment are checked against current authoritative records." : "Verification checks the live issued certificate record and current status. QR verification links remain supported."}
                </p>
              </form>
            </div>

            {loading && (
              <div
                className="mt-5 flex items-center justify-center gap-3 rounded-2xl border border-blue-100 bg-blue-50/70 px-4 py-4 text-sm font-semibold text-blue-800"
                role="status"
                aria-live="polite"
              >
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                Checking certificate authenticity…
              </div>
            )}

            {error && !loading && (
              <div
                id="verification-error"
                role="alert"
                className="mt-5 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-4 text-sm leading-6 text-red-800"
              >
                <CircleAlert size={19} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-bold">Verification unsuccessful</p>
                  <p className="mt-0.5 text-red-700">{error}</p>
                </div>
              </div>
            )}

            {certificate && !loading && (
              <section
                className="mt-5 overflow-hidden rounded-2xl border border-emerald-200 bg-white"
                aria-label="Verified certificate details"
              >
                <div
                  className="border-b border-emerald-100 bg-gradient-to-r from-emerald-50 via-white to-emerald-50 px-5 py-6 text-center sm:px-7"
                  role="status"
                  aria-live="polite"
                >
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white shadow-md shadow-emerald-600/20">
                    <CheckCircle2 size={25} aria-hidden="true" />
                  </div>
                  <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.16em] text-emerald-800">
                    <BadgeCheck size={13} aria-hidden="true" />
                    Verified
                  </div>
                  <h2 className="mt-2 text-xl font-black tracking-tight text-slate-950 sm:text-2xl">
                    Certificate is authentic
                  </h2>
                  <p className="mx-auto mt-1 max-w-lg text-sm leading-6 text-slate-600">
                    This issued certificate belongs to a completed internship and matches current CyberNet records.
                  </p>
                </div>

                <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-6">
                  <DetailCard
                    icon={<BadgeCheck size={17} aria-hidden="true" />}
                    label="Certificate Name"
                    value={certificate.name}
                    wide
                  />
                  <DetailCard
                    icon={<Hash size={17} aria-hidden="true" />}
                    label="Intern ID"
                    value={certificate.internId}
                  />
                  <DetailCard
                    icon={<BriefcaseBusiness size={17} aria-hidden="true" />}
                    label="Internship Domain"
                    value={certificate.domain}
                  />
                  <DetailCard
                    icon={<Clock3 size={17} aria-hidden="true" />}
                    label="Internship Plan"
                    value={`${certificate.planLabel} · ${certificate.days} days`}
                  />
                  <DetailCard icon={<ShieldCheck size={17} aria-hidden="true" />} label="Organization" value="CyberNet Technology" />
                  <DetailCard icon={<CalendarDays size={17} aria-hidden="true" />} label="Internship Start" value={formatDate(certificate.startAt)} />
                  <DetailCard icon={<CalendarDays size={17} aria-hidden="true" />} label="Internship End" value={formatDate(certificate.endAt)} />
                  <DetailCard icon={<BadgeCheck size={17} aria-hidden="true" />} label="Internship Status" value="Completed" />
                  <DetailCard
                    icon={<CalendarDays size={17} aria-hidden="true" />}
                    label="Completed On"
                    value={formatDate(certificate.completedAt)}
                  />
                  <DetailCard
                    icon={<CalendarDays size={17} aria-hidden="true" />}
                    label="Issued On"
                    value={formatDate(certificate.issuedAt)}
                  />
                  {certificate.expiryAt && (
                    <DetailCard
                      icon={<CalendarDays size={17} aria-hidden="true" />}
                      label="Expires On"
                      value={formatDate(certificate.expiryAt)}
                    />
                  )}
                  <DetailCard
                    icon={<Hash size={17} aria-hidden="true" />}
                    label="Certificate ID"
                    value={certificate.id}
                    wide
                    mono
                  />
                  <DetailCard icon={<CheckCircle2 size={17} aria-hidden="true" />} label="Certificate Status" value="Issued · Verified" />
                  <DetailCard icon={<CalendarDays size={17} aria-hidden="true" />} label="Verified At" value={`${formatDate(certificate.verifiedAt)} IST`} />
                  <DetailCard icon={<Hash size={17} aria-hidden="true" />} label="Verification Reference" value={certificate.verificationReference} wide mono />
                </div>

                <div className="flex flex-col items-center gap-3 border-t border-emerald-100 bg-emerald-50/50 px-5 py-4 sm:flex-row sm:justify-between">
                  <p className="text-xs leading-5 text-slate-600">This result verifies the issued certificate record only. It is not a public PDF download.</p>
                  <button type="button" onClick={() => void copyVerificationLink()} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-emerald-200 bg-white px-4 text-xs font-bold text-emerald-800 hover:bg-emerald-50"><Copy size={15} aria-hidden="true" />{copied ? "Link copied" : "Copy official link"}</button>
                </div>

                <div className="border-t border-slate-100 bg-slate-50/80 px-5 py-4 text-center text-xs leading-5 text-slate-500 sm:px-6">
                  Always compare the certificate name, intern ID, internship domain and certificate ID with the original document.
                </div>
              </section>
            )}

            {internship && !loading && (
              <section className={`mt-5 overflow-hidden rounded-2xl border bg-white ${internship.status === "expired" ? "border-amber-200" : "border-emerald-200"}`} aria-label="Verified internship details">
                <div className={`border-b px-5 py-6 text-center sm:px-7 ${internship.status === "expired" ? "border-amber-100 bg-amber-50" : "border-emerald-100 bg-gradient-to-r from-emerald-50 via-white to-emerald-50"}`} role="status" aria-live="polite">
                  <div className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full text-white ${internship.status === "expired" ? "bg-amber-600" : "bg-emerald-600"}`}><CheckCircle2 size={25} aria-hidden="true" /></div>
                  <div className={`mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.16em] ${internship.status === "expired" ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-800"}`}><BadgeCheck size={13} aria-hidden="true" />Enrollment verified · {internship.status}</div>
                  <h2 className="mt-2 text-xl font-black tracking-tight text-slate-950 sm:text-2xl">Permanent internship identity verified</h2>
                  <p className="mx-auto mt-1 max-w-lg text-sm leading-6 text-slate-600">The Intern ID matches an approved enrollment and verified payment record. Internship status is shown separately from certificate issuance.</p>
                </div>
                <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-6">
                  <DetailCard icon={<BadgeCheck size={17} aria-hidden="true" />} label="Student Name" value={internship.name} wide />
                  <DetailCard icon={<Hash size={17} aria-hidden="true" />} label="Permanent Intern ID" value={internship.internId} />
                  <DetailCard icon={<ShieldCheck size={17} aria-hidden="true" />} label="Organization" value="CyberNet Technology" />
                  <DetailCard icon={<BriefcaseBusiness size={17} aria-hidden="true" />} label="Internship Domain" value={internship.domain} />
                  <DetailCard icon={<Clock3 size={17} aria-hidden="true" />} label="Internship Plan" value={`${internship.planLabel} · ${internship.days} days`} />
                  {internship.mode && <DetailCard icon={<BriefcaseBusiness size={17} aria-hidden="true" />} label="Internship Mode" value={internship.mode} />}
                  <DetailCard icon={<CalendarDays size={17} aria-hidden="true" />} label="Start Date" value={formatDate(internship.startAt)} />
                  <DetailCard icon={<CalendarDays size={17} aria-hidden="true" />} label="End Date" value={formatDate(internship.endAt)} />
                  <DetailCard icon={<BadgeCheck size={17} aria-hidden="true" />} label="Current Internship Status" value={internship.status} />
                  <DetailCard icon={<CalendarDays size={17} aria-hidden="true" />} label="Verified At" value={`${formatDate(internship.verifiedAt)} IST`} />
                  <DetailCard icon={<Hash size={17} aria-hidden="true" />} label="Verification Reference" value={internship.verificationReference} wide mono />
                  <DetailCard icon={<ShieldCheck size={17} aria-hidden="true" />} label="Certificate Status" value={internship.certificateStatus} />
                  {internship.certificateId && <DetailCard icon={<Hash size={17} aria-hidden="true" />} label="Official Certificate ID" value={internship.certificateId} wide mono />}
                  {internship.certificateIssueDate && <DetailCard icon={<CalendarDays size={17} aria-hidden="true" />} label="Certificate Issue Date" value={formatDate(internship.certificateIssueDate)} />}
                </div>
              </section>
            )}

            <div className="mt-5 grid gap-3 border-t border-slate-100 pt-5 sm:grid-cols-3">
              <TrustItem title="Live record" text="Current certificate status" />
              <TrustItem title="Secure check" text="Official CyberNet portal" />
              <TrustItem title="Plan verified" text="30, 90 or 180 days" />
            </div>
          </div>

          <p className="mt-5 text-center text-xs leading-5 text-slate-500">
            CyberNet Technology · Official Certificate Verification Portal
          </p>
        </div>
      </section>
    </main>
  );
}

function DetailCard({
  icon,
  label,
  value,
  wide = false,
  mono = false,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  wide?: boolean;
  mono?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border border-slate-200 bg-slate-50/70 p-4 ${
        wide ? "sm:col-span-2" : ""
      }`}
    >
      <div className="flex items-center gap-2 text-slate-500">
        <span className="text-blue-700">{icon}</span>
        <dt className="text-[11px] font-bold uppercase tracking-[0.12em]">
          {label}
        </dt>
      </div>
      <dd
        className={`mt-2 break-words text-sm font-bold leading-6 text-slate-950 ${
          mono ? "font-mono text-xs sm:text-sm" : ""
        }`}
      >
        {value}
      </dd>
    </div>
  );
}

function TrustItem({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex items-center justify-center gap-2 rounded-xl bg-slate-50 px-3 py-3 text-center">
      <CheckCircle2 size={15} className="shrink-0 text-blue-700" aria-hidden="true" />
      <p className="text-left text-xs leading-5 text-slate-500">
        <span className="block font-bold text-slate-800">{title}</span>
        {text}
      </p>
    </div>
  );
}
