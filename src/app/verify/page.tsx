"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

const API = "/api/verify";

const PLANS = {
  ONE_MONTH: {
    name: "1 Month",
    days: 30,
  },
  THREE_MONTHS: {
    name: "3 Months",
    days: 90,
  },
  SIX_MONTHS: {
    name: "6 Months",
    days: 180,
  },
} as const;

type PlanCode = keyof typeof PLANS;

type VerificationStatus =
  | "idle"
  | "loading"
  | "verified"
  | "invalid"
  | "error";

interface VerifiedCertificate {
  certificateId: string;
  studentName: string;
  internship: string;
  course?: string;
  internshipPlan: string;
  internshipPlanCode: PlanCode;
  internshipDurationDays: number;
  internshipStartedAt: string;
  internshipEndsAt: string;
  issueDate: string;
  expiryDate?: string | null;
  status: "issued";
  valid: true;
  issuer: string;
  completionPercentage: 100;
  mainAdminApproved: true;
  verifiedAt: string;
}

interface VerificationResponse {
  success?: boolean;
  verified?: boolean;
  valid?: boolean;
  code?: string;
  message?: string;
  requestId?: string;
  data?: unknown;
}

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "long",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

function formatDate(value?: string | null): string {
  if (!value) return "Not specified";

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? dateFormatter.format(date)
    : "Not available";
}

function isValidDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Number.isFinite(new Date(value).getTime())
  );
}

function isNonEmptyString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0
  );
}

function isPlanCode(value: unknown): value is PlanCode {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(PLANS, value)
  );
}

function normalizeReference(value: string): string | null {
  let reference = value.trim();

  if (!reference || reference.length > 2048) {
    return null;
  }

  if (/^https?:\/\//i.test(reference)) {
    try {
      const url = new URL(reference);

      const allowedOrigins = new Set([
        window.location.origin,
        "https://cncareers.me",
        "https://www.cncareers.me",
      ]);

      if (
        !allowedOrigins.has(url.origin) ||
        url.username ||
        url.password
      ) {
        return null;
      }

      const match = url.pathname.match(
        /^\/verify\/([A-Za-z0-9_-]{32,128})\/?$/,
      );

      if (!match || url.search || url.hash) {
        return null;
      }

      reference = match[1];
    } catch {
      return null;
    }
  }

  if (!/^[A-Za-z0-9_-]{32,128}$/.test(reference)) {
    return null;
  }

  return reference;
}

function validateCertificate(
  value: unknown,
): value is VerifiedCertificate {
  if (!value || typeof value !== "object") {
    return false;
  }

  const certificate = value as Record<string, unknown>;

  if (
    certificate.valid !== true ||
    certificate.status !== "issued" ||
    certificate.mainAdminApproved !== true ||
    certificate.completionPercentage !== 100 ||
    certificate.issuer !== "CyberNet Technology" ||
    !isNonEmptyString(certificate.certificateId) ||
    !isNonEmptyString(certificate.studentName) ||
    !isNonEmptyString(certificate.internship) ||
    !isPlanCode(certificate.internshipPlanCode) ||
    !isValidDate(certificate.internshipStartedAt) ||
    !isValidDate(certificate.internshipEndsAt) ||
    !isValidDate(certificate.issueDate) ||
    !isValidDate(certificate.verifiedAt)
  ) {
    return false;
  }

  const plan = PLANS[certificate.internshipPlanCode];

  if (
    certificate.internshipDurationDays !== plan.days ||
    certificate.internshipPlan !== plan.name
  ) {
    return false;
  }

  const start = new Date(
    certificate.internshipStartedAt,
  ).getTime();

  const end = new Date(
    certificate.internshipEndsAt,
  ).getTime();

  const issued = new Date(
    certificate.issueDate,
  ).getTime();

  const verified = new Date(
    certificate.verifiedAt,
  ).getTime();

  if (
    end - start !== plan.days * 86400000 ||
    end > issued ||
    issued > verified
  ) {
    return false;
  }

  if (certificate.expiryDate != null) {
    if (!isValidDate(certificate.expiryDate)) {
      return false;
    }

    const expiry = new Date(
      certificate.expiryDate,
    ).getTime();

    if (expiry <= verified || expiry <= issued) {
      return false;
    }
  }

  return true;
}

function ShieldIcon({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function CertificateField({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
      <dt className="text-xs font-medium text-slate-500">
        {label}
      </dt>

      <dd className="mt-2 break-words text-sm font-semibold text-slate-900">
        {value}
      </dd>
    </div>
  );
}

export default function CertificateVerificationPage() {
  const [reference, setReference] = useState("");
  const [status, setStatus] =
    useState<VerificationStatus>("idle");

  const [certificate, setCertificate] =
    useState<VerifiedCertificate | null>(null);

  const [message, setMessage] = useState("");
  const [requestId, setRequestId] = useState("");

  const controllerRef = useRef<AbortController | null>(
    null,
  );

  const sequenceRef = useRef(0);
  const busyRef = useRef(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const loading = status === "loading";

  useEffect(() => {
    return () => {
      sequenceRef.current += 1;
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (
      status === "verified" ||
      status === "invalid" ||
      status === "error"
    ) {
      resultRef.current?.focus();
    }
  }, [status]);

  function resetVerification() {
    sequenceRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    busyRef.current = false;

    setReference("");
    setCertificate(null);
    setStatus("idle");
    setMessage("");
    setRequestId("");

    inputRef.current?.focus();
  }

  function handleReferenceChange(value: string) {
    if (busyRef.current) return;

    setReference(value.slice(0, 2048));
    setCertificate(null);
    setStatus("idle");
    setMessage("");
    setRequestId("");
  }

  async function verifyCertificate(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (busyRef.current) return;

    setCertificate(null);
    setMessage("");
    setRequestId("");

    const token = normalizeReference(reference);

    if (!token) {
      setStatus("invalid");
      setMessage(
        "Enter a valid verification token or an official CyberNet certificate verification link.",
      );
      return;
    }

    busyRef.current = true;

    controllerRef.current?.abort();

    const controller = new AbortController();

    controllerRef.current = controller;

    const sequence = ++sequenceRef.current;

    const timeout = window.setTimeout(() => {
      controller.abort();
    }, 15000);

    setStatus("loading");

    try {
      const params = new URLSearchParams({
        token,
      });

      const response = await fetch(
        `${API}?${params.toString()}`,
        {
          method: "GET",
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
          },
        },
      );

      if (sequence !== sequenceRef.current) {
        return;
      }

      if (
        !response.headers
          .get("content-type")
          ?.includes("application/json")
      ) {
        throw new Error(
          "The verification service returned an invalid response.",
        );
      }

      const raw: unknown = await response.json();

      if (sequence !== sequenceRef.current) {
        return;
      }

      if (!raw || typeof raw !== "object") {
        throw new Error(
          "Invalid verification response.",
        );
      }

      const result = raw as VerificationResponse;

      if (
        typeof result.requestId === "string" &&
        /^[A-Za-z0-9_-]{1,128}$/.test(result.requestId)
      ) {
        setRequestId(result.requestId);
      }

      if (response.status === 429) {
        setStatus("error");
        setMessage(
          "Too many verification requests. Please wait before trying again.",
        );
        return;
      }

      if (response.status === 400) {
        setStatus("invalid");
        setMessage(
          "The supplied certificate verification reference is invalid.",
        );
        return;
      }

      if (response.status === 404) {
        setStatus("invalid");
        setMessage(
          "No valid issued certificate could be verified using this reference. Check the original certificate verification link.",
        );
        return;
      }

      if (!response.ok) {
        setStatus("error");
        setMessage(
          "Certificate verification is temporarily unavailable. Please try again later.",
        );
        return;
      }

      if (
        result.success !== true ||
        result.verified !== true ||
        result.valid !== true ||
        !validateCertificate(result.data)
      ) {
        setStatus("error");
        setMessage(
          "The certificate could not be independently verified. Do not treat it as authentic.",
        );
        return;
      }

      setCertificate(result.data);
      setStatus("verified");
      setMessage(
        "This certificate has been verified against the official CyberNet Technology certificate registry.",
      );
    } catch {
      if (sequence !== sequenceRef.current) {
        return;
      }

      setCertificate(null);
      setStatus("error");

      setMessage(
        controller.signal.aborted
          ? "The verification request timed out. Please try again."
          : "Unable to connect to the verification service. Check your connection and try again.",
      );
    } finally {
      window.clearTimeout(timeout);

      if (sequence === sequenceRef.current) {
        busyRef.current = false;
        controllerRef.current = null;
      }
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-3"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-950 text-white">
              <span className="text-sm font-bold">
                CN
              </span>
            </div>

            <div className="min-w-0">
              <p className="truncate text-sm font-bold sm:text-base">
                CyberNet Technology
              </p>

              <p className="text-xs text-slate-500">
                Certificate Registry
              </p>
            </div>
          </Link>

          <Link
            href="/"
            className="shrink-0 rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold transition hover:bg-slate-50 sm:text-sm"
          >
            Home
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
        <section className="mx-auto max-w-2xl text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-600">
            <ShieldIcon className="h-9 w-9" />
          </div>

          <p className="mt-6 text-xs font-bold uppercase tracking-widest text-blue-600">
            Official Verification Portal
          </p>

          <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-5xl">
            Verify Internship Certificate
          </h1>

          <p className="mt-5 text-sm leading-7 text-slate-500 sm:text-base">
            Confirm the authenticity of internship
            certificates issued by CyberNet Technology
            through our official certificate registry.
          </p>
        </section>

        <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
          <h2 className="text-xl font-bold">
            Certificate verification
          </h2>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            Enter the secure verification token or paste
            the official verification link provided with
            your certificate.
          </p>

          <form
            onSubmit={verifyCertificate}
            className="mt-6 space-y-4"
            aria-busy={loading}
          >
            <div>
              <label
                htmlFor="certificate-reference"
                className="text-sm font-semibold"
              >
                Verification token or certificate link
              </label>

              <input
                ref={inputRef}
                id="certificate-reference"
                type="text"
                value={reference}
                onChange={(event) =>
                  handleReferenceChange(
                    event.target.value,
                  )
                }
                maxLength={2048}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={loading}
                required
                aria-describedby="reference-help"
                placeholder="Enter verification token or official link"
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-100"
              />

              <p
                id="reference-help"
                className="mt-2 text-xs leading-5 text-slate-500"
              >
                Use the secure verification reference
                supplied with the original certificate.
                Student IDs and application IDs are not
                accepted.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="submit"
                disabled={loading || !reference.trim()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
                    />
                    Verifying certificate…
                  </>
                ) : (
                  <>
                    <ShieldIcon className="h-5 w-5" />
                    Verify Certificate
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={resetVerification}
                disabled={loading}
                className="rounded-xl border border-slate-200 px-6 py-3.5 text-sm font-semibold transition hover:bg-slate-50 disabled:opacity-50"
              >
                Reset
              </button>
            </div>
          </form>

          <div
            ref={resultRef}
            tabIndex={-1}
            aria-live="polite"
            className="outline-none"
          >
            {(status === "invalid" ||
              status === "error") && (
              <div
                role="alert"
                className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-5"
              >
                <p className="font-semibold text-amber-900">
                  {status === "invalid"
                    ? "Certificate not verified"
                    : "Verification unavailable"}
                </p>

                <p className="mt-2 text-sm leading-6 text-amber-800">
                  {message}
                </p>

                {requestId && (
                  <p className="mt-3 break-all text-xs text-amber-700">
                    Request reference: {requestId}
                  </p>
                )}
              </div>
            )}

            {status === "verified" && certificate && (
              <div className="mt-8 space-y-6">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
                  <div className="flex items-start gap-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                      <ShieldIcon className="h-7 w-7" />
                    </div>

                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                        Official registry confirmation
                      </p>

                      <h3 className="mt-1 text-xl font-bold text-emerald-950">
                        Certificate Verified
                      </h3>

                      <p className="mt-2 text-sm leading-6 text-emerald-800">
                        {message}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 p-5 sm:p-6">
                  <div className="border-b border-slate-100 pb-5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Certificate holder
                    </p>

                    <h3 className="mt-2 break-words text-2xl font-bold">
                      {certificate.studentName}
                    </h3>

                    <p className="mt-2 text-sm text-slate-500">
                      {certificate.internship}
                    </p>
                  </div>

                  <dl className="mt-5 grid gap-3 sm:grid-cols-2">
                    <CertificateField
                      label="Certificate ID"
                      value={certificate.certificateId}
                    />

                    <CertificateField
                      label="Issuing organization"
                      value={certificate.issuer}
                    />

                    <CertificateField
                      label="Internship plan"
                      value={
                        PLANS[
                          certificate.internshipPlanCode
                        ].name
                      }
                    />

                    <CertificateField
                      label="Internship duration"
                      value={`${certificate.internshipDurationDays} days`}
                    />

                    <CertificateField
                      label="Internship start date"
                      value={formatDate(
                        certificate.internshipStartedAt,
                      )}
                    />

                    <CertificateField
                      label="Internship completion date"
                      value={formatDate(
                        certificate.internshipEndsAt,
                      )}
                    />

                    <CertificateField
                      label="Certificate issued on"
                      value={formatDate(
                        certificate.issueDate,
                      )}
                    />

                    <CertificateField
                      label="Certificate expiry"
                      value={
                        certificate.expiryDate
                          ? formatDate(
                              certificate.expiryDate,
                            )
                          : "No expiry recorded"
                      }
                    />

                    <CertificateField
                      label="Completion progress"
                      value="100%"
                    />

                    <CertificateField
                      label="Main Admin authorization"
                      value="Verified"
                    />

                    <CertificateField
                      label="Certificate status"
                      value="Issued"
                    />

                    <CertificateField
                      label="Last verified"
                      value={formatDate(
                        certificate.verifiedAt,
                      )}
                    />
                  </dl>
                </div>

                <p className="text-xs leading-6 text-slate-500">
                  Verification confirms the certificate
                  registry record at the time of this
                  request. It does not independently
                  authenticate a modified or uploaded
                  PDF document.
                </p>

                <button
                  type="button"
                  onClick={resetVerification}
                  className="w-full rounded-xl border border-slate-200 px-5 py-3 text-sm font-semibold transition hover:bg-slate-50"
                >
                  Verify Another Certificate
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="mt-8">
          <h2 className="text-lg font-bold">
            Supported internship programs
          </h2>

          <p className="mt-2 text-sm text-slate-500">
            Official internship duration and certificate
            eligibility structure.
          </p>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {Object.entries(PLANS).map(
              ([code, plan]) => (
                <div
                  key={code}
                  className="rounded-xl border border-slate-200 bg-white p-5"
                >
                  <p className="text-sm font-medium text-slate-500">
                    Internship program
                  </p>

                  <p className="mt-2 text-xl font-bold">
                    {plan.name}
                  </p>

                  <p className="mt-1 text-sm text-slate-600">
                    {plan.days} calendar days
                  </p>

                  <div className="mt-4 border-t border-slate-100 pt-3 text-xs font-medium text-slate-500">
                    100% verified completion required
                  </div>
                </div>
              ),
            )}
          </div>
        </section>

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="font-bold">
            Certificate issuance requirements
          </h2>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            {[
              "Verified Main Admin approval",
              "Qualified internship assessment",
              "Verified internship payment",
              "Student Operations approval",
              "100% verified internship completion",
              "Authorized certificate issuance",
            ].map((requirement) => (
              <div
                key={requirement}
                className="flex items-center gap-3 rounded-lg bg-slate-50 p-3"
              >
                <ShieldIcon className="h-5 w-5 shrink-0 text-blue-600" />

                <span className="text-sm font-medium text-slate-700">
                  {requirement}
                </span>
              </div>
            ))}
          </div>

          <p className="mt-5 text-xs leading-6 text-slate-500">
            Only certificates confirmed by the official
            server-side registry are displayed as
            verified. Pending, revoked, expired or
            unverified certificates are not accepted.
          </p>
        </section>

        <footer className="mt-12 border-t border-slate-200 pt-6 text-center">
          <p className="text-sm font-semibold">
            CyberNet Technology
          </p>

          <p className="mt-2 text-xs text-slate-500">
            Official Internship Certificate Verification
            System
          </p>

          <div className="mt-4 flex flex-wrap justify-center gap-5 text-xs font-medium text-slate-600">
            <Link
              href="/"
              className="hover:text-blue-600"
            >
              Homepage
            </Link>

            <Link
              href="/contact"
              className="hover:text-blue-600"
            >
              Contact Support
            </Link>

            <Link
              href="/privacy-policy"
              className="hover:text-blue-600"
            >
              Privacy Policy
            </Link>
          </div>
        </footer>
      </div>
    </main>
  );
}