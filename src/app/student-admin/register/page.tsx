"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Eye,
  FileText,
  GraduationCap,
  LoaderCircle,
  LockKeyhole,
  Mail,
  MailCheck,
  MailPlus,
  MailX,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";

type UnknownRecord = Record<string, unknown>;

type InvitationMode = "single" | "bulk";

type InvitationStatus =
  | "sent"
  | "queued"
  | "failed"
  | "skipped";

type InvitationResult = {
  email: string;
  status: InvitationStatus;
  message: string;
};

type BatchResult = {
  requestId: string;
  results: InvitationResult[];
};

type PendingBatch = {
  key: string;
  signature: string;
};

type Notice = {
  type: "success" | "warning" | "danger";
  title: string;
  message: string;
};

const API_URL = "/api/student-admin/invitations";

const LOGIN_URL =
  "/login?next=%2Fstudent-admin%2Fregister";

const MAX_RECIPIENTS = 50;

const MAX_INPUT_LENGTH = 15000;

const REQUEST_TIMEOUT = 30000;

const EMAIL_SUBJECT =
  "Internship Applications Are Open | CyberNet Technology";

const PANEL =
  "rounded-2xl border border-slate-200 bg-white shadow-sm";

const BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50";

const PRIMARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

const INPUT =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-50";

const STATUS_CONFIG: Record<
  InvitationStatus,
  {
    label: string;
    className: string;
  }
> = {
  sent: {
    label: "Sent",
    className:
      "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  queued: {
    label: "Queued",
    className:
      "border-blue-200 bg-blue-50 text-blue-700",
  },
  failed: {
    label: "Failed",
    className:
      "border-rose-200 bg-rose-50 text-rose-700",
  },
  skipped: {
    label: "Skipped",
    className:
      "border-amber-200 bg-amber-50 text-amber-700",
  },
};

const NOTICE_CONFIG = {
  success:
    "border-emerald-200 bg-emerald-50 text-emerald-800",
  warning:
    "border-amber-200 bg-amber-50 text-amber-800",
  danger:
    "border-rose-200 bg-rose-50 text-rose-800",
};

function isRecord(
  value: unknown,
): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function safeText(
  value: unknown,
  fallback = "",
  maxLength = 300,
): string {
  if (typeof value !== "string") {
    return fallback;
  }

  return (
    value
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, maxLength) || fallback
  );
}

function normalizeEmail(
  value: string,
): string {
  return value.trim().toLowerCase();
}

function isValidEmail(
  value: string,
): boolean {
  if (
    value.length < 5 ||
    value.length > 254
  ) {
    return false;
  }

  const parts = value.split("@");

  if (parts.length !== 2) {
    return false;
  }

  const [local, domain] = parts;

  if (
    !local ||
    !domain ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  ) {
    return false;
  }

  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(
      local,
    )
  ) {
    return false;
  }

  const labels = domain.split(".");

  if (labels.length < 2) {
    return false;
  }

  if (
    !labels.every(
      (label) =>
        label.length >= 1 &&
        label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(
          label,
        ),
    )
  ) {
    return false;
  }

  const extension =
    labels[labels.length - 1];

  return /^[a-z]{2,63}$/i.test(
    extension,
  );
}

function parseEmails(
  value: string,
  mode: InvitationMode,
) {
  const entries =
    mode === "single"
      ? [value.trim()].filter(Boolean)
      : value
          .split(/[\s,;]+/)
          .map((item) => item.trim())
          .filter(Boolean);

  const unique = new Set<string>();

  const valid: string[] = [];

  const invalid: string[] = [];

  let duplicates = 0;

  for (const entry of entries) {
    const email =
      normalizeEmail(entry);

    if (unique.has(email)) {
      duplicates += 1;
      continue;
    }

    unique.add(email);

    if (isValidEmail(email)) {
      valid.push(email);
    } else {
      invalid.push(email);
    }
  }

  return {
    valid,
    invalid,
    duplicates,
    total: entries.length,
    limitExceeded:
      valid.length > MAX_RECIPIENTS,
  };
}

function isInvitationStatus(
  value: unknown,
): value is InvitationStatus {
  return (
    value === "sent" ||
    value === "queued" ||
    value === "failed" ||
    value === "skipped"
  );
}

function parseBatchResult(
  payload: unknown,
  recipients: string[],
): BatchResult {
  if (
    !isRecord(payload) ||
    payload.success !== true ||
    !isRecord(payload.data)
  ) {
    throw new Error(
      "The invitation service returned an invalid response.",
    );
  }

  const data = payload.data;

  const requestId = safeText(
    data.requestId,
    safeText(payload.requestId),
    150,
  );

  if (
    !requestId ||
    !Array.isArray(data.results)
  ) {
    throw new Error(
      "Invitation processing could not be confirmed.",
    );
  }

  const expected = new Set(
    recipients,
  );

  const received = new Set<string>();

  const results: InvitationResult[] =
    [];

  for (const item of data.results) {
    if (!isRecord(item)) {
      throw new Error(
        "Invalid invitation result.",
      );
    }

    const email = normalizeEmail(
      safeText(item.email, "", 254),
    );

    if (
      !expected.has(email) ||
      received.has(email) ||
      !isInvitationStatus(item.status)
    ) {
      throw new Error(
        "An invitation result could not be matched to its recipient.",
      );
    }

    received.add(email);

    results.push({
      email,
      status: item.status,
      message: safeText(
        item.message,
        "",
        300,
      ),
    });
  }

  if (
    received.size !== expected.size
  ) {
    throw new Error(
      "The server did not return all invitation results.",
    );
  }

  return {
    requestId,
    results,
  };
}

function getBatchStatistics(
  result: BatchResult | null,
) {
  const counts = {
    sent: 0,
    queued: 0,
    failed: 0,
    skipped: 0,
  };

  for (const item of result?.results ??
    []) {
    counts[item.status] += 1;
  }

  return counts;
}

function ResultBadge({
  status,
}: {
  status: InvitationStatus;
}) {
  const config =
    STATUS_CONFIG[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${config.className}`}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 rounded-full bg-current"
      />

      {config.label}
    </span>
  );
}

function Metric({
  title,
  value,
  icon,
  className,
  description,
}: {
  title: string;
  value: number | null;
  icon: ReactNode;
  className: string;
  description: string;
}) {
  return (
    <article
      className={`${PANEL} min-w-0 p-5`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-slate-500">
            {title}
          </p>

          <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950 tabular-nums">
            {value === null
              ? "—"
              : value.toLocaleString(
                  "en-IN",
                )}
          </p>
        </div>

        <span
          className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${className}`}
        >
          {icon}
        </span>
      </div>

      <p className="mt-4 text-xs leading-5 text-slate-500">
        {description}
      </p>
    </article>
  );
}

function InvitationIllustration() {
  return (
    <div
      aria-hidden="true"
      className="relative mx-auto flex h-40 w-60 items-center justify-center"
    >
      <div className="absolute h-36 w-36 rounded-full bg-blue-100/60 motion-safe:animate-pulse" />

      <div className="absolute left-3 top-6 h-3 w-3 rounded-full bg-blue-300 motion-safe:animate-pulse" />

      <div className="absolute right-5 top-9 h-2.5 w-2.5 rounded-full bg-indigo-400 motion-safe:animate-pulse" />

      <div className="absolute bottom-5 left-7 h-2 w-2 rounded-full bg-sky-300" />

      <div className="relative grid h-24 w-28 -rotate-6 place-items-center rounded-3xl border border-blue-200 bg-white text-blue-600 shadow-xl shadow-blue-100">
        <Mail
          size={58}
          strokeWidth={1.6}
        />

        <span className="absolute -right-3 -top-3 grid h-10 w-10 place-items-center rounded-full border-4 border-white bg-blue-600 text-white">
          <Send size={17} />
        </span>
      </div>

      <Sparkles
        size={25}
        className="absolute right-2 bottom-6 text-blue-400"
      />
    </div>
  );
}

function EmailPreview({
  animated,
}: {
  animated: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <Mail
            size={16}
            className="text-blue-600"
          />

          <span className="text-xs font-semibold text-slate-700">
            Email preview
          </span>
        </div>

        <span className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-500">
          Preview only
        </span>
      </div>

      <div className="border-b border-slate-200 bg-white p-4">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Subject
        </p>

        <p className="mt-1.5 text-xs font-bold leading-6 text-slate-800">
          {EMAIL_SUBJECT}
        </p>
      </div>

      <div className="p-3 sm:p-5">
        <div className="mx-auto max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <header className="bg-slate-950 px-6 py-8 text-center text-white">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-white/10 bg-blue-600">
              <ShieldCheck size={29} />
            </span>

            <h2 className="mt-4 text-xl font-bold tracking-tight">
              CyberNet Technology
            </h2>

            <p className="mt-2 text-[10px] font-medium uppercase tracking-[0.2em] text-blue-300">
              Careers & Internships
            </p>
          </header>

          <div className="px-5 py-6 text-center sm:px-8">
            {animated ? (
              <InvitationIllustration />
            ) : (
              <div className="flex h-40 items-center justify-center">
                <span className="grid h-24 w-24 place-items-center rounded-3xl bg-blue-50 text-blue-600">
                  <GraduationCap
                    size={52}
                    strokeWidth={1.6}
                  />
                </span>
              </div>
            )}

            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-blue-600">
              Applications are open
            </p>

            <h3 className="mt-3 text-2xl font-bold leading-tight tracking-tight text-slate-950">
              Internship Applications Are Open!
            </h3>

            <p className="mt-5 text-sm font-medium text-slate-700">
              Hello Student,
            </p>

            <p className="mt-3 text-sm leading-7 text-slate-600">
              We are pleased to announce
              that internship applications
              are now open at CyberNet
              Technology.
            </p>

            <p className="mt-3 text-sm leading-7 text-slate-600">
              Take the next step in your
              professional journey and
              submit your internship
              application today.
            </p>

            <div className="my-7 flex justify-center">
              <span className="inline-flex min-h-12 items-center justify-center gap-3 rounded-xl bg-blue-600 px-7 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-100">
                Apply for Internship

                <ArrowRight size={17} />
              </span>
            </div>

            <p className="text-xs leading-6 text-slate-500">
              Applications are subject to
              eligibility review and the
              official selection process.
            </p>

            <div className="mt-6 border-t border-slate-100 pt-6">
              <p className="text-sm font-semibold text-slate-800">
                Best regards,
              </p>

              <p className="mt-1 text-xs text-slate-500">
                Internship Recruitment Team
              </p>

              <p className="mt-1 text-xs font-semibold text-blue-600">
                CyberNet Technology
              </p>
            </div>
          </div>

          <footer className="bg-slate-950 px-5 py-6 text-center">
            <p className="text-sm font-bold text-white">
              CyberNet Technology
            </p>

            <p className="mt-2 text-[11px] leading-5 text-slate-400">
              Student Operations & Careers
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-[10px] text-slate-400">
              <span>Contact support</span>

              <span aria-hidden="true">
                ·
              </span>

              <span>Unsubscribe</span>
            </div>
          </footer>
        </div>
      </div>

      <div className="border-t border-slate-200 bg-white px-4 py-3">
        <p className="text-[11px] leading-5 text-slate-500">
          The email service controls the
          final application link and
          unsubscribe link. This preview
          does not send an invitation.
        </p>
      </div>
    </div>
  );
}

function PreviewDialog({
  onClose,
  animated,
}: {
  onClose: () => void;
  animated: boolean;
}) {
  const dialogRef =
    useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) {
      return;
    }

    const previousFocus =
      document.activeElement;

    if (!dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog.open) {
        dialog.close();
      }

      if (
        previousFocus instanceof HTMLElement &&
        previousFocus.isConnected
      ) {
        previousFocus.focus();
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="invitation-preview-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (
          event.target ===
          event.currentTarget
        ) {
          onClose();
        }
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-24px)] max-w-2xl overflow-hidden rounded-2xl border-0 bg-white p-0 shadow-2xl backdrop:bg-slate-950/60"
    >
      <div className="flex max-h-[90dvh] flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 p-4">
          <div>
            <h2
              id="invitation-preview-title"
              className="text-base font-bold text-slate-950"
            >
              Internship invitation
            </h2>

            <p className="mt-1 text-xs text-slate-500">
              Recipient email preview
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close email preview"
            className={BUTTON}
          >
            <X size={18} />
          </button>
        </header>

        <div className="overflow-y-auto p-3 sm:p-5">
          <EmailPreview
            animated={animated}
          />
        </div>
      </div>
    </dialog>
  );
}

function InvitationResults({
  result,
}: {
  result: BatchResult;
}) {
  return (
    <section
      className={`${PANEL} overflow-hidden`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-5">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-950">
            Latest invitation results
          </h2>

          <p className="mt-1 text-xs text-slate-500">
            Individual recipient statuses
            returned by the invitation
            service.
          </p>
        </div>

        <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600">
          {result.results.length} recipients
        </span>
      </header>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-left">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              {[
                "Recipient",
                "Status",
                "Result",
              ].map((heading) => (
                <th
                  key={heading}
                  scope="col"
                  className="px-5 py-4 text-[10px] font-bold uppercase tracking-wider text-slate-500"
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {result.results.map(
              (item) => (
                <tr
                  key={item.email}
                  className="hover:bg-slate-50"
                >
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600">
                        <Mail size={16} />
                      </span>

                      <span className="break-all text-xs font-semibold text-slate-800">
                        {item.email}
                      </span>
                    </div>
                  </td>

                  <td className="px-5 py-4">
                    <ResultBadge
                      status={item.status}
                    />
                  </td>

                  <td className="max-w-xs px-5 py-4 text-xs leading-5 text-slate-500">
                    {item.message ||
                      (
                        item.status ===
                        "sent"
                          ? "Email accepted by sending service."
                          : item.status ===
                              "queued"
                            ? "Waiting for processing."
                            : item.status ===
                                "skipped"
                              ? "Invitation not sent."
                              : "Sending failed."
                      )}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>

      <footer className="border-t border-slate-200 px-5 py-4">
        <p className="break-all text-[11px] text-slate-500">
          Request reference:{" "}
          {result.requestId}
        </p>
      </footer>
    </section>
  );
}

export default function StudentAdminRegisterPage() {
  const [mode, setMode] =
    useState<InvitationMode>("single");

  const [emailInput, setEmailInput] =
    useState("");

  const [confirmed, setConfirmed] =
    useState(false);

  const [animatedPreview, setAnimatedPreview] =
    useState(true);

  const [previewOpen, setPreviewOpen] =
    useState(false);

  const [sending, setSending] =
    useState(false);

  const [forbidden, setForbidden] =
    useState(false);

  const [notice, setNotice] =
    useState<Notice | null>(null);

  const [result, setResult] =
    useState<BatchResult | null>(null);

  const [completedSignature, setCompletedSignature] =
    useState("");

  const [uncertainSignature, setUncertainSignature] =
    useState("");

  const sendingRef = useRef(false);

  const mountedRef = useRef(false);

  const pendingBatchRef =
    useRef<PendingBatch | null>(null);

  const controllerRef =
    useRef<AbortController | null>(
      null,
    );

  const parsed = useMemo(
    () => parseEmails(emailInput, mode),
    [emailInput, mode],
  );

  const signature = useMemo(
    () =>
      JSON.stringify(
        [...parsed.valid].sort(),
      ),
    [parsed.valid],
  );

  const statistics = useMemo(
    () => getBatchStatistics(result),
    [result],
  );

  const alreadyProcessed =
    completedSignature !== "" &&
    signature === completedSignature;

  const uncertain =
    uncertainSignature !== "" &&
    signature === uncertainSignature;

  const canSend =
    !sending &&
    !forbidden &&
    confirmed &&
    parsed.valid.length > 0 &&
    parsed.invalid.length === 0 &&
    !parsed.limitExceeded &&
    (
      mode === "bulk" ||
      parsed.valid.length === 1
    ) &&
    !alreadyProcessed;

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;

      controllerRef.current?.abort();

      controllerRef.current = null;
    };
  }, []);

  function changeMode(
    nextMode: InvitationMode,
  ) {
    if (sendingRef.current) {
      return;
    }

    if (mode === nextMode) {
      return;
    }

    setMode(nextMode);
    setEmailInput("");
    setConfirmed(false);
    setNotice(null);
  }

  function changeEmailInput(
    value: string,
  ) {
    if (sendingRef.current) {
      return;
    }

    setEmailInput(
      value.slice(
        0,
        MAX_INPUT_LENGTH,
      ),
    );

    setConfirmed(false);
    setNotice(null);
  }

  function clearForm() {
    if (sendingRef.current) {
      return;
    }

    setEmailInput("");
    setConfirmed(false);
    setNotice(null);
  }

  async function sendInvitations(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (
      sendingRef.current ||
      !canSend
    ) {
      return;
    }

    const recipients = [
      ...parsed.valid,
    ];

    if (
      recipients.length === 0 ||
      recipients.length >
        MAX_RECIPIENTS ||
      recipients.some(
        (email) =>
          !isValidEmail(email),
      )
    ) {
      setNotice({
        type: "danger",
        title: "Invalid recipients",
        message:
          "Enter valid email addresses before sending invitations.",
      });

      return;
    }

    if (
      !pendingBatchRef.current ||
      pendingBatchRef.current
        .signature !== signature
    ) {
      if (
        typeof window.crypto
          .randomUUID !== "function"
      ) {
        setNotice({
          type: "danger",
          title:
            "Secure request unavailable",
          message:
            "Use a supported browser and a secure HTTPS connection.",
        });

        return;
      }

      pendingBatchRef.current = {
        key: window.crypto.randomUUID(),
        signature,
      };
    }

    const batch =
      pendingBatchRef.current;

    sendingRef.current = true;

    setSending(true);
    setNotice(null);

    const controller =
      new AbortController();

    controllerRef.current =
      controller;

    let timedOut = false;

    let requestStarted = false;

    const timeout =
      window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT);

    try {
      requestStarted = true;

      const response = await fetch(
        API_URL,
        {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
          headers: {
            Accept:
              "application/json",
            "Content-Type":
              "application/json",
            "Idempotency-Key":
              batch.key,
          },
          body: JSON.stringify({
            action:
              "send-invitations",
            emails: recipients,
            template:
              "INTERNSHIP_APPLICATION_OPEN",
            consentConfirmed: true,
          }),
        },
      );

      if (
        !mountedRef.current
      ) {
        return;
      }

      if (
        response.status === 401
      ) {
        setForbidden(true);
        setResult(null);

        window.location.replace(
          LOGIN_URL,
        );

        return;
      }

      if (
        response.status === 403
      ) {
        setForbidden(true);
        setResult(null);

        setNotice({
          type: "danger",
          title: "Access restricted",
          message:
            "Main Admin has not authorized your account to send internship invitations.",
        });

        return;
      }

      if (
        response.status === 404 ||
        response.status === 405
      ) {
        setNotice({
          type: "danger",
          title:
            "Invitation service unavailable",
          message:
            "The server invitation endpoint is not configured. No invitation delivery has been confirmed.",
        });

        return;
      }

      if (
        response.status === 429
      ) {
        setNotice({
          type: "warning",
          title: "Sending limit reached",
          message:
            "The server has limited invitation requests. Retry only after the allowed cooldown.",
        });

        return;
      }

      if (
        response.status === 400 ||
        response.status === 422
      ) {
        setNotice({
          type: "danger",
          title: "Request rejected",
          message:
            "The server rejected the recipient list or invitation request. Check the email addresses and authorization settings.",
        });

        return;
      }

      if (
        response.status === 409
      ) {
        setUncertainSignature(
          signature,
        );

        setNotice({
          type: "warning",
          title:
            "Invitation already processing",
          message:
            "The server reported a duplicate or ongoing request. Retry only with the existing request reference.",
        });

        return;
      }

      if (!response.ok) {
        throw new Error(
          "The invitation service could not confirm the request.",
        );
      }

      const contentType =
        response.headers.get(
          "content-type",
        ) ?? "";

      if (
        !contentType
          .toLowerCase()
          .includes(
            "application/json",
          )
      ) {
        throw new Error(
          "Unexpected invitation response format.",
        );
      }

      const payload: unknown =
        await response.json();

      if (
        !mountedRef.current
      ) {
        return;
      }

      if (
        controller.signal.aborted
      ) {
        throw new Error(
          "Request cancelled.",
        );
      }

      const nextResult =
        parseBatchResult(
          payload,
          recipients,
        );

      const counts =
        getBatchStatistics(
          nextResult,
        );

      setResult(nextResult);

      setCompletedSignature(
        signature,
      );

      setUncertainSignature("");

      setConfirmed(false);

      pendingBatchRef.current =
        null;

      if (
        counts.failed > 0 ||
        counts.skipped > 0
      ) {
        setNotice({
          type: "warning",
          title:
            "Invitation request processed",
          message:
            `${counts.sent} sent, ${counts.queued} queued, ${counts.failed} failed and ${counts.skipped} skipped. Review the individual results below.`,
        });
      } else {
        setNotice({
          type: "success",
          title:
            "Invitation request accepted",
          message:
            `${counts.sent} sent and ${counts.queued} queued. Delivery to recipient inboxes is not independently confirmed.`,
        });
      }
    } catch {
      if (
        !mountedRef.current
      ) {
        return;
      }

      if (requestStarted) {
        setUncertainSignature(
          signature,
        );
      }

      setNotice({
        type: "warning",
        title:
          "Invitation status unconfirmed",
        message: timedOut
          ? "The request timed out. Some invitations may already have been processed. Retrying the unchanged list will reuse the same request key."
          : "The server response could not be confirmed. Do not create a duplicate batch. Retry the unchanged recipient list using the existing request key.",
      });
    } finally {
      window.clearTimeout(timeout);

      if (
        controllerRef.current ===
        controller
      ) {
        controllerRef.current =
          null;
      }

      sendingRef.current = false;

      if (
        mountedRef.current
      ) {
        setSending(false);
      }
    }
  }

  if (forbidden) {
    return (
      <main className="mx-auto flex min-h-[65vh] max-w-lg items-center justify-center p-5">
        <section
          className={`${PANEL} w-full p-8 text-center`}
        >
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-rose-50 text-rose-600">
            <LockKeyhole size={28} />
          </span>

          <h1 className="mt-5 text-xl font-bold text-slate-950">
            Invitation access restricted
          </h1>

          <p className="mt-3 text-sm leading-6 text-slate-500">
            An authorized Student
            Operations Admin session
            and appropriate Main Admin
            permissions are required.
          </p>

          <Link
            href="/student-admin/dashboard"
            className={`${PRIMARY_BUTTON} mt-6 w-full`}
          >
            Return to dashboard

            <ArrowRight size={16} />
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-6 pb-8 text-slate-800">
      <header className="flex flex-col justify-between gap-4 xl:flex-row xl:items-center">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-blue-600">
            <ShieldCheck size={15} />

            CyberNet Technology /
            Student Operations
          </div>

          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Internship Invitation Center
          </h1>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            Send professional internship
            application invitations directly
            to eligible email recipients.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setPreviewOpen(true)
            }
            className={BUTTON}
          >
            <Eye size={17} />

            Preview email
          </button>

          <Link
            href="/student-admin/applications"
            className={PRIMARY_BUTTON}
          >
            <FileText size={16} />

            View applications

            <ArrowUpRight size={15} />
          </Link>
        </div>
      </header>

      <section className="relative overflow-hidden rounded-2xl bg-slate-950 p-6 text-white shadow-sm sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl"
        />

        <div className="relative grid items-center gap-8 xl:grid-cols-[1fr_300px]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-blue-200">
              <MailPlus size={15} />

              Internship outreach
            </span>

            <h2 className="mt-5 max-w-2xl text-2xl font-bold tracking-tight sm:text-3xl">
              Invite students to begin
              their professional journey.
            </h2>

            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-400">
              Send a branded application
              invitation with a direct
              Apply for Internship button.
              Students complete their
              registration through the
              official application portal.
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200">
                <ShieldCheck
                  size={15}
                  className="text-blue-300"
                />

                Main Admin controlled
              </span>

              <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200">
                <MailCheck
                  size={15}
                  className="text-blue-300"
                />

                Branded email invitations
              </span>
            </div>
          </div>

          <div className="flex justify-center">
            <div className="relative flex h-44 w-64 items-center justify-center rounded-3xl border border-white/10 bg-white/5">
              <div
                aria-hidden="true"
                className="absolute h-32 w-32 rounded-full bg-blue-500/20 blur-2xl motion-safe:animate-pulse"
              />

              <div className="relative grid h-24 w-28 -rotate-6 place-items-center rounded-3xl border border-blue-400/30 bg-blue-600 shadow-xl shadow-blue-950">
                <Mail
                  size={55}
                  strokeWidth={1.5}
                />

                <span className="absolute -right-3 -top-3 grid h-10 w-10 place-items-center rounded-full border-4 border-slate-900 bg-white text-blue-600">
                  <Send size={17} />
                </span>
              </div>

              <Sparkles
                size={22}
                className="absolute right-6 bottom-6 text-blue-300"
              />
            </div>
          </div>
        </div>
      </section>

      {notice && (
        <section
          role={
            notice.type === "success"
              ? "status"
              : "alert"
          }
          className={`flex items-start gap-3 rounded-2xl border p-4 ${NOTICE_CONFIG[notice.type]}`}
        >
          {notice.type ===
          "success" ? (
            <CheckCircle2
              size={20}
              className="mt-0.5 shrink-0"
            />
          ) : (
            <CircleAlert
              size={20}
              className="mt-0.5 shrink-0"
            />
          )}

          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">
              {notice.title}
            </p>

            <p className="mt-1 text-xs leading-6">
              {notice.message}
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              setNotice(null)
            }
            aria-label="Dismiss notification"
            className="rounded-lg p-1 transition hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
          >
            <X size={16} />
          </button>
        </section>
      )}

      <section
        aria-label="Latest invitation batch statistics"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Metric
          title="Emails sent"
          value={
            result
              ? statistics.sent
              : null
          }
          icon={<MailCheck size={23} />}
          className="bg-emerald-50 text-emerald-700"
          description="Accepted by the sending service in the latest batch."
        />

        <Metric
          title="Queued invitations"
          value={
            result
              ? statistics.queued
              : null
          }
          icon={<Clock3 size={23} />}
          className="bg-blue-50 text-blue-700"
          description="Awaiting server-side processing."
        />

        <Metric
          title="Failed invitations"
          value={
            result
              ? statistics.failed
              : null
          }
          icon={<MailX size={23} />}
          className="bg-rose-50 text-rose-700"
          description="Sending failures reported by the server."
        />

        <Metric
          title="Skipped recipients"
          value={
            result
              ? statistics.skipped
              : null
          }
          icon={<Users size={23} />}
          className="bg-amber-50 text-amber-700"
          description="Invitations excluded by server validation or policy."
        />
      </section>

      <div className="grid items-start gap-5 2xl:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
        <section
          className={`${PANEL} overflow-hidden`}
        >
          <div className="border-b border-slate-200 p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600">
                <MailPlus size={24} />
              </span>

              <div>
                <h2 className="text-lg font-bold tracking-tight text-slate-950">
                  Create invitation
                </h2>

                <p className="mt-1 text-xs leading-5 text-slate-500">
                  Add student email
                  addresses and send the
                  official application
                  announcement.
                </p>
              </div>
            </div>
          </div>

          <form
            onSubmit={sendInvitations}
            aria-busy={sending}
            className="space-y-6 p-5 sm:p-6"
          >
            <div>
              <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">
                Invitation type
              </p>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  aria-pressed={
                    mode === "single"
                  }
                  disabled={sending}
                  onClick={() =>
                    changeMode("single")
                  }
                  className={`rounded-xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    mode === "single"
                      ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Mail
                    size={21}
                    className={
                      mode === "single"
                        ? "text-blue-600"
                        : "text-slate-500"
                    }
                  />

                  <p className="mt-3 text-sm font-bold text-slate-900">
                    Single email
                  </p>

                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Invite one student
                  </p>
                </button>

                <button
                  type="button"
                  aria-pressed={
                    mode === "bulk"
                  }
                  disabled={sending}
                  onClick={() =>
                    changeMode("bulk")
                  }
                  className={`rounded-xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    mode === "bulk"
                      ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Users
                    size={21}
                    className={
                      mode === "bulk"
                        ? "text-blue-600"
                        : "text-slate-500"
                    }
                  />

                  <p className="mt-3 text-sm font-bold text-slate-900">
                    Bulk emails
                  </p>

                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Up to {MAX_RECIPIENTS}{" "}
                    recipients
                  </p>
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="student-email-addresses"
                className="mb-2 block text-sm font-semibold text-slate-800"
              >
                {mode === "single"
                  ? "Student email address"
                  : "Student email addresses"}

                <span className="ml-1 text-rose-500">
                  *
                </span>
              </label>

              {mode === "single" ? (
                <input
                  id="student-email-addresses"
                  type="email"
                  value={emailInput}
                  onChange={(event) =>
                    changeEmailInput(
                      event.target.value,
                    )
                  }
                  maxLength={254}
                  disabled={sending}
                  autoComplete="off"
                  spellCheck={false}
                  required
                  aria-invalid={
                    parsed.invalid
                      .length > 0
                  }
                  placeholder="student@example.com"
                  className={INPUT}
                />
              ) : (
                <textarea
                  id="student-email-addresses"
                  value={emailInput}
                  onChange={(event) =>
                    changeEmailInput(
                      event.target.value,
                    )
                  }
                  maxLength={
                    MAX_INPUT_LENGTH
                  }
                  disabled={sending}
                  autoComplete="off"
                  spellCheck={false}
                  required
                  rows={7}
                  aria-invalid={
                    parsed.invalid
                      .length > 0 ||
                    parsed.limitExceeded
                  }
                  placeholder={
                    "student1@example.com\nstudent2@example.com\nstudent3@example.com"
                  }
                  className={`${INPUT} resize-y`}
                />
              )}

              <p className="mt-2 text-xs leading-5 text-slate-500">
                {mode === "single"
                  ? "Enter the email address of the intended recipient."
                  : "Separate email addresses using new lines, commas or semicolons. Duplicate addresses are removed automatically."}
              </p>

              {mode === "bulk" && (
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-emerald-50 p-3">
                    <p className="text-lg font-bold text-emerald-700">
                      {
                        parsed.valid
                          .length
                      }
                    </p>

                    <p className="text-[10px] font-medium text-emerald-700">
                      Valid
                    </p>
                  </div>

                  <div className="rounded-xl bg-rose-50 p-3">
                    <p className="text-lg font-bold text-rose-700">
                      {
                        parsed.invalid
                          .length
                      }
                    </p>

                    <p className="text-[10px] font-medium text-rose-700">
                      Invalid
                    </p>
                  </div>

                  <div className="rounded-xl bg-slate-100 p-3">
                    <p className="text-lg font-bold text-slate-700">
                      {
                        parsed.duplicates
                      }
                    </p>

                    <p className="text-[10px] font-medium text-slate-600">
                      Duplicates
                    </p>
                  </div>
                </div>
              )}

              {parsed.invalid.length >
                0 && (
                <div
                  role="alert"
                  className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3"
                >
                  <p className="text-xs font-semibold text-rose-800">
                    Correct the following
                    email addresses:
                  </p>

                  <ul className="mt-2 space-y-1">
                    {parsed.invalid
                      .slice(0, 5)
                      .map((email) => (
                        <li
                          key={email}
                          className="break-all text-xs text-rose-700"
                        >
                          {email}
                        </li>
                      ))}
                  </ul>

                  {parsed.invalid.length >
                    5 && (
                    <p className="mt-2 text-xs text-rose-700">
                      And{" "}
                      {parsed.invalid
                        .length - 5}{" "}
                      more invalid
                      addresses.
                    </p>
                  )}
                </div>
              )}

              {parsed.limitExceeded && (
                <p
                  role="alert"
                  className="mt-3 text-xs font-medium text-rose-700"
                >
                  A maximum of{" "}
                  {MAX_RECIPIENTS}{" "}
                  recipients is allowed
                  in one request.
                </p>
              )}
            </div>

            <div>
              <p className="mb-3 text-sm font-semibold text-slate-800">
                Email template
              </p>

              <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white text-blue-600 shadow-sm">
                    <Mail size={20} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900">
                      Internship
                      Applications Open
                    </p>

                    <p className="mt-1 text-xs leading-5 text-slate-600">
                      Official CyberNet
                      Technology
                      application
                      announcement.
                    </p>
                  </div>

                  <CheckCircle2
                    size={19}
                    className="shrink-0 text-blue-600"
                  />
                </div>

                <div className="mt-4 border-t border-blue-200 pt-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-blue-700">
                    Subject
                  </p>

                  <p className="mt-1.5 text-xs font-semibold leading-5 text-slate-800">
                    {EMAIL_SUBJECT}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  setPreviewOpen(true)
                }
                className={`${BUTTON} mt-3 w-full`}
              >
                <Eye size={17} />

                Preview complete email
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={sending}
                  onChange={(event) =>
                    setConfirmed(
                      event.target
                        .checked,
                    )
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600"
                />

                <span className="min-w-0">
                  <span className="block text-xs font-bold text-slate-800">
                    Recipient
                    authorization
                  </span>

                  <span className="mt-1 block text-xs leading-6 text-slate-500">
                    I confirm that these
                    recipients may receive
                    internship invitations
                    from CyberNet
                    Technology.
                  </span>
                </span>
              </label>
            </div>

            {alreadyProcessed && (
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-800">
                This recipient batch has
                already been processed.
                Review the results before
                creating another invitation.
              </div>
            )}

            {uncertain && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
                The previous request has an
                unconfirmed outcome.
                Retrying this unchanged list
                will reuse the original
                request key.
              </div>
            )}

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="submit"
                disabled={!canSend}
                className={`${PRIMARY_BUTTON} flex-1`}
              >
                {sending ? (
                  <LoaderCircle
                    size={18}
                    className="animate-spin"
                  />
                ) : uncertain ? (
                  <RefreshCw size={17} />
                ) : (
                  <Send size={17} />
                )}

                {sending
                  ? "Processing invitations..."
                  : uncertain
                    ? "Retry same request"
                    : parsed.valid.length >
                        1
                      ? `Send ${parsed.valid.length} invitations`
                      : "Send invitation"}
              </button>

              <button
                type="button"
                disabled={sending}
                onClick={clearForm}
                className={BUTTON}
              >
                <X size={16} />

                Clear
              </button>
            </div>

            <div className="flex items-start gap-2 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">
              <ShieldCheck
                size={17}
                className="mt-0.5 shrink-0 text-blue-600"
              />

              Invitation sending does not
              register, approve or activate
              a student account. All
              existing application
              eligibility and Main Admin
              approval requirements remain
              unchanged.
            </div>
          </form>
        </section>

        <section className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-slate-950">
                Live email preview
              </h2>

              <p className="mt-1 text-xs text-slate-500">
                Center-aligned invitation
                design.
              </p>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-600">
              <input
                type="checkbox"
                checked={animatedPreview}
                onChange={(event) =>
                  setAnimatedPreview(
                    event.target.checked,
                  )
                }
                className="h-4 w-4 accent-blue-600"
              />

              Animated preview
            </label>
          </div>

          <EmailPreview
            animated={animatedPreview}
          />

          <div
            className={`${PANEL} flex items-start gap-3 p-4`}
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600">
              <Sparkles size={19} />
            </span>

            <div>
              <p className="text-xs font-bold text-slate-900">
                Email compatibility
              </p>

              <p className="mt-1 text-xs leading-6 text-slate-500">
                The animated illustration
                above is a browser preview.
                Actual email animations
                require a compatible
                hosted GIF and a static
                fallback configured by
                the email service.
              </p>
            </div>
          </div>
        </section>
      </div>

      {result && (
        <InvitationResults
          result={result}
        />
      )}

      <section
        className={`${PANEL} p-5 sm:p-6`}
      >
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-600">
            <ShieldCheck size={22} />
          </span>

          <div>
            <h2 className="text-base font-bold text-slate-950">
              Application invitation workflow
            </h2>

            <p className="mt-1 text-xs text-slate-500">
              Existing enrollment
              authorization remains
              unchanged.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              title: "Send invitation",
              description:
                "Authorized Student Operations Admin sends an email invitation.",
              icon: Send,
            },
            {
              title: "Student applies",
              description:
                "The recipient opens the official application portal and registers.",
              icon: FileText,
            },
            {
              title: "Main Admin review",
              description:
                "Application and assessment eligibility are reviewed through existing processes.",
              icon: ShieldCheck,
            },
            {
              title: "Internship enrollment",
              description:
                "Qualified students continue through the authorized enrollment workflow.",
              icon: GraduationCap,
            },
          ].map((step, index) => {
            const Icon = step.icon;

            return (
              <article
                key={step.title}
                className="rounded-xl border border-slate-200 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-600">
                    <Icon size={20} />
                  </span>

                  <span className="text-[10px] font-semibold tracking-wide text-slate-400">
                    STEP{" "}
                    {String(
                      index + 1,
                    ).padStart(2, "0")}
                  </span>
                </div>

                <h3 className="mt-4 text-sm font-bold text-slate-900">
                  {step.title}
                </h3>

                <p className="mt-2 text-xs leading-6 text-slate-500">
                  {step.description}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-5 text-xs text-slate-500">
        <span>
          CyberNet Technology ·
          Internship Invitation Center
        </span>

        <span className="inline-flex items-center gap-2">
          <ShieldCheck
            size={15}
            className="text-blue-600"
          />

          Server-authorized workspace
        </span>
      </footer>

      {previewOpen && (
        <PreviewDialog
          animated={animatedPreview}
          onClose={() =>
            setPreviewOpen(false)
          }
        />
      )}
    </main>
  );
}