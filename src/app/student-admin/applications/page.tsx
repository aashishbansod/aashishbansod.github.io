"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

const API = "/api/student-admin/applications";

const PLANS = {
  ONE_MONTH: { name: "1 Month", days: 30, amount: 499 },
  THREE_MONTHS: { name: "3 Months", days: 90, amount: 999 },
  SIX_MONTHS: { name: "6 Months", days: 180, amount: 1699 },
} as const;

type PlanCode = keyof typeof PLANS;
type Filter = "all" | "pending" | "approved" | "rejected";
type Action = "approve" | "reject";

interface ReviewEligibility {
  eligible?: boolean;
  canApprove?: boolean;
  canReject?: boolean;
  mainAdminApproved?: boolean;
  emailVerified?: boolean;
  assessmentPassed?: boolean;
  validPlan?: boolean;
  paymentEvidencePresent?: boolean;
  pendingReview?: boolean;
  reasons?: string[];
  reconciliationRequired?: boolean;
  requiresServerPaymentValidation?: boolean;
}

interface Provisioning {
  credentialsGenerated?: boolean;
  dashboardActivated?: boolean;
  permanentIdAvailable?: boolean;
  credentialEmailConfirmed?: boolean;
  requiresAttention?: boolean;
  dashboardStudentId?: string | null;
  internId?: string | null;
}

interface Student {
  reviewEligibility?: ReviewEligibility;
  internshipApplicationAllowed?: boolean;
  internshipId?: string;
  dashboardCredentialsExpiresAt?: string;
  paymentCompletedAt?: string;
  id: string;
  studentId?: string;
  applicationId?: string;
  fullName?: string;
  name?: string;
  email?: string;
  phone?: string;
  applicationStatus?: string;
  adminApprovalStatus?: string;
  adminApprovedBy?: string;
  adminApprovedAt?: string;
  assessmentStatus?: string;
  resultStatus?: string;
  assessmentScore?: number | null;
  assessmentPassingScore?: number | null;
  internshipTrack?: string;
  selectedInternshipDomain?: string;
  internshipDomain?: string;
  internshipStatus?: string;
  internshipPlanCode?: string;
  internshipPlan?: string;
  internshipDurationMonths?: number;
  paymentReconciliationReason?: string;
  internshipDurationDays?: number;
  internshipSelectionAt?: string;
  internshipSelectionDeadlineAt?: string;
  internshipStartedAt?: string;
  internshipEndsAt?: string;
  paymentStatus?: string;
  paymentAmount?: number;
  paymentCurrency?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  paymentVerifiedAt?: string;
  paymentVerificationSource?: string;
  paymentGatewayOrderStatus?: string;
  paymentGatewayPaymentStatus?: string;
  paymentReconciliationRequired?: boolean;
  paymentRefundAmount?: number;
  studentOpsApprovalStatus?: string;
  studentOpsApprovedBy?: string;
  studentOpsApprovedAt?: string;
  studentOpsRejectionReason?: string;
  dashboardStudentId?: string;
  internId?: string;
  dashboardStatus?: string;
  dashboardCredentialsGenerated?: boolean;
  dashboardCredentialsEmailSent?: boolean;
  dashboardLoginEnabled?: boolean;
  dashboardActivatedAt?: string;
}

interface Reviewer {
  mainAdminApproved?: boolean;
  readOnly?: boolean;
  adminId?: string;
  fullName?: string;
  permissions?: Record<string, boolean>;
  effectivePermissions?: Record<string, boolean>;
}

interface Queue {
  students: Student[];
  total: number;
  totalPages: number;
  reviewer?: Reviewer;
  administrator?: Reviewer;
}

interface ApiResponse {
  success?: boolean;
  message?: string;
  code?: string;
  requestId?: string;
  data?: Queue & { provisioning?: Provisioning };
  warning?: string;
  students?: Student[];
  total?: number;
  totalPages?: number;
  reviewer?: Reviewer;
  administrator?: Reviewer;
}

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

function normalize(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function formatDate(value?: string): string {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? dateFormatter.format(date)
    : "Not available";
}

function getPlan(student: Student) {
  const raw = student.internshipPlanCode || student.internshipPlan;
  const key = normalize(raw).replace(/[\s-]+/g, "_");
  const code = ({ "1_month": "ONE_MONTH", "3_months": "THREE_MONTHS", "6_months": "SIX_MONTHS" } as Record<string, string>)[key] ?? key.toUpperCase();

  if (!code || !Object.prototype.hasOwnProperty.call(PLANS, code)) {
    return null;
  }

  return PLANS[code as PlanCode];
}

function domainName(student: Student): string {
  return student.internshipTrack || student.selectedInternshipDomain || student.internshipDomain || "Not selected";
}

function studentName(student: Student): string {
  return student.fullName || student.name || "Unnamed student";
}

function reviewStatus(student: Student): string {
  return normalize(student.studentOpsApprovalStatus) || "unknown";
}

function getChecks(student: Student) {
  const evidence = student.reviewEligibility;
  return [
    { label: "Main Admin approval", passed: evidence?.mainAdminApproved === true },
    { label: "Verified email", passed: evidence?.emailVerified === true },
    { label: "Assessment qualification", passed: evidence?.assessmentPassed === true },
    { label: "Internship plan validation", passed: evidence?.validPlan === true },
    { label: "Payment verification evidence", passed: evidence?.paymentEvidencePresent === true },
    { label: "Pending Operations review", passed: evidence?.pendingReview === true },
    { label: "Internship enrollment authorization", passed: student.internshipApplicationAllowed === true },
  ];
}

function canReview(student: Student, action: Action): boolean {
  return student.reviewEligibility?.eligible === true &&
    student.internshipApplicationAllowed === true &&
    (action === "approve" ? student.reviewEligibility.canApprove === true : student.reviewEligibility.canReject === true);
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "An unexpected error occurred.";
}

async function request(
  url: string,
  options: RequestInit = {},
): Promise<ApiResponse> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  const response = await fetch(url, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    headers,
    redirect: "error",
  });

  let result: ApiResponse;

  try {
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid response");
    result = payload as ApiResponse;
  } catch {
    throw new Error(`Invalid server response (${response.status}).`);
  }

  if (!response.ok || result.success !== true) {
    const message =
      result.message ||
      (response.status === 401
        ? "Your session has expired. Please sign in again."
        : response.status === 403
          ? "Main Admin authorization is required."
          : `Request failed (${response.status}).`);

    throw new Error([message, result.code ? `Code: ${result.code}` : "", result.requestId ? `Reference: ${result.requestId}` : ""].filter(Boolean).join(" · "));
  }

  return result;
}

function Status({ value }: { value?: string }) {
  const status = normalize(value) || "unknown";

  const color = [
    "approved",
    "paid",
    "passed",
    "active",
    "completed",
  ].includes(status)
    ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20"
    : ["rejected", "failed", "refunded", "expired", "suspended"].includes(
          status,
        )
      ? "bg-red-50 text-red-700 ring-red-600/20"
      : "bg-amber-50 text-amber-700 ring-amber-600/20";

  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ring-1 ring-inset ${color}`}
    >
      {status.replace(/[-_]/g, " ")}
    </span>
  );
}

function Field({
  label,
  value,
}: {
  label: string;
  value?: string | number | null;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 break-words text-sm font-semibold text-slate-900">
        {value ?? "Not available"}
      </dd>
    </div>
  );
}

function csvCell(value: unknown): string {
  let text = String(value ?? "");

  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

export default function StudentAdminApplicationsPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [reviewer, setReviewer] = useState<Reviewer | null>(null);
  const [filter, setFilter] = useState<Filter>("pending");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeWarning, setNoticeWarning] = useState(false);
  const [selected, setSelected] = useState<Student | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<string>();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const sequenceRef = useRef(0);
  const submissionRef = useRef(false);

  const permissions =
    reviewer?.effectivePermissions ?? reviewer?.permissions;

  const canApprove = reviewer?.mainAdminApproved === true && reviewer.readOnly !== true && permissions?.applications === true && permissions?.reviewVerifiedPayments === true && permissions?.approveInternships === true;
  const canReject = reviewer?.mainAdminApproved === true && reviewer.readOnly !== true && permissions?.applications === true && permissions?.reviewVerifiedPayments === true && permissions?.rejectInternships === true;

  const load = useCallback(
    async (background = false) => {
      requestRef.current?.abort();

      const controller = new AbortController();
      requestRef.current = controller;

      const sequence = ++sequenceRef.current;

      const timeout = window.setTimeout(
        () => controller.abort(),
        20000,
      );

      if (background) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setError("");

      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: "25",
        });

        if (query) params.set("search", query);

        if (filter !== "all") {
          params.set("studentOpsApprovalStatus", filter);
        }

        const result = await request(`${API}?${params}`, {
          signal: controller.signal,
        });

        if (sequence !== sequenceRef.current) return;

        const data = result.data ?? result;

        if (
          !Array.isArray(data.students) ||
          typeof data.total !== "number" ||
          !Number.isSafeInteger(data.total) ||
          data.total < 0
        ) {
          throw new Error("The applications API returned invalid data.");
        }

        const validStudents = data.students.filter(
          (student) =>
            student &&
            typeof student.id === "string" &&
            student.id.trim().length > 0,
        );

        if (validStudents.length !== data.students.length) {
          throw new Error("One or more applications have invalid identifiers.");
        }

        const pages =
          typeof data.totalPages === "number" &&
          Number.isFinite(data.totalPages)
            ? Math.max(1, Math.floor(data.totalPages))
            : Math.max(1, Math.ceil(data.total / 25));

        if (new Set(validStudents.map((student) => student.id)).size !== validStudents.length) {
          throw new Error("Duplicate application identifiers returned by the server.");
        }
        setStudents(validStudents);
        setSelected((current) => current ? validStudents.find((student) => student.id === current.id) ?? null : null);
        setAction(null);
        setConfirmed(false);
        setTotal(data.total);
        setTotalPages(pages);
        setReviewer(data.reviewer ?? data.administrator ?? null);
        setLastUpdated(new Date().toISOString());

        if (page > pages) setPage(pages);
      } catch (caught) {
        if (sequence !== sequenceRef.current) return;

        setError(
          controller.signal.aborted
            ? "The request timed out. Please refresh."
            : errorMessage(caught),
        );

        setStudents([]);
        setReviewer(null);
        setSelected(null);
        setAction(null);
        setConfirmed(false);
        setTotalPages(1);
        setTotal(0);
      } finally {
        window.clearTimeout(timeout);

        if (sequence === sequenceRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [filter, page, query],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim().slice(0, 120));
      setPage(1);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);

    return () => {
      window.clearTimeout(timer);
      sequenceRef.current += 1;
      requestRef.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    if (selected || submitting) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void load(true);
      }
    }, 30000);

    return () => window.clearInterval(timer);
  }, [load, selected, submitting]);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (selected && dialog && !dialog.open) {
      dialog.showModal();
    } else if (!selected && dialog?.open) {
      dialog.close();
    }
  }, [selected]);

  function openStudent(student: Student) {
    setSelected(student);
    setAction(null);
    setReason("");
    setConfirmed(false);
    setActionError("");
    setNotice("");
  }

  function closeStudent() {
    if (submissionRef.current) return;

    setSelected(null);
    setAction(null);
    setReason("");
    setConfirmed(false);
    setActionError("");
  }

  function chooseAction(next: Action) {
    setAction(next);
    setReason("");
    setConfirmed(false);
    setActionError("");
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selected || !action || submissionRef.current || loading || refreshing || error) return;

    setActionError("");

    if (!confirmed) {
      setActionError("Confirm the review decision before continuing.");
      return;
    }

    if (reviewStatus(selected) !== "pending") {
      setActionError("This application has already been reviewed.");
      return;
    }

    if (action === "approve") {
      if (!canApprove) {
        setActionError("Internship approval permission is required.");
        return;
      }

      if (!canReview(selected, "approve") || !getChecks(selected).every((check) => check.passed)) {
        setActionError("The application has not passed all required checks.");
        return;
      }
    }

    const cleanReason = reason.normalize("NFKC").trim();

    if (action === "reject") {
      if (!canReject || !canReview(selected, "reject")) {
        setActionError("Internship rejection permission is required.");
        return;
      }

      if (
        cleanReason.length < 10 ||
        cleanReason.length > 1000 ||
        /[\u0000-\u001F\u007F]/.test(cleanReason)
      ) {
        setActionError(
          "Enter a valid single-line rejection reason of 10–1000 characters.",
        );
        return;
      }
    }

    submissionRef.current = true;
    setSubmitting(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 60000);

    try {
      const result = await request(API, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action,
          studentId: selected.id,
          ...(action === "reject" ? { reason: cleanReason } : {}),
        }),
      });

      const provisioning = result.data?.provisioning;
      const attention = Boolean(result.warning) || provisioning?.requiresAttention === true || (action === "approve" && (!provisioning || provisioning.credentialEmailConfirmed !== true || provisioning.permanentIdAvailable !== true || provisioning.credentialsGenerated !== true || provisioning.dashboardActivated !== true));
      setNoticeWarning(attention);
      const assignedId = provisioning?.dashboardStudentId || provisioning?.internId;
      setNotice(
        attention ? `${result.message || "Review saved."} ${result.warning || "Refresh the saved record before taking further action. Do not repeat approval to regenerate credentials."}` : assignedId ? `Internship approved. Permanent Intern ID: ${assignedId}. Credential email confirmed.` : result.message ||
          (action === "approve"
            ? "Internship application approved successfully."
            : "Internship application rejected successfully."),
      );

      setSelected(null);
      setAction(null);
      setConfirmed(false);
      setReason("");

      await load(true);
    } catch (caught) {
      setActionError(`${errorMessage(caught)} Refresh the saved application before retrying; the decision may already have been recorded.`);
      setSelected(null);
      setNoticeWarning(true);
      setNotice(`${errorMessage(caught)} Refresh the saved application before retrying.`);
      await load(true);
    } finally {
      window.clearTimeout(timeout);
      submissionRef.current = false;
      setSubmitting(false);
    }
  }

  function exportCsv() {
    if (!students.length || loading || error) return;

    const rows = [
      [
        "Application ID",
        "Student ID",
        "Intern ID",
        "Student Name",
        "Email",
        "Internship",
        "Plan",
        "Duration Days",
        "Amount INR",
        "Payment Status",
        "Operations Approval",
        "Dashboard Status",
      ],
      ...students.map((student) => [
        student.applicationId,
        student.studentId,
        student.dashboardStudentId || student.internId,
        studentName(student),
        student.email,
        domainName(student),
        getPlan(student)?.name,
        getPlan(student)?.days,
        student.paymentAmount,
        student.paymentStatus,
        reviewStatus(student),
        student.dashboardStatus,
      ]),
    ];

    const content = rows
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n");

    const blob = new Blob(["\uFEFF", content], {
      type: "text/csv;charset=utf-8;",
    });

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");

    anchor.href = url;
    anchor.download = `internship-applications-${filter}-page-${page}.csv`;

    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const buttonClass =
    "inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50";

  const checks = selected ? getChecks(selected) : [];
  const eligible = selected !== null && canReview(selected, "approve") && checks.every((check) => check.passed);
  const busy = loading || refreshing || submitting;

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-[1600px] space-y-5">
        <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              CyberNet Technology Systems
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Internship Applications
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              Student Operations · Enrollment assurance and secure onboarding
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={loading || refreshing || submitting}
              onClick={() => void load(true)}
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={busy || !students.length || Boolean(error)}
              onClick={exportCsv}
            >
              Export current page
            </button>
          </div>
        </header>

        <section
          aria-label="Internship plans"
          className="grid gap-4 sm:grid-cols-3"
        >
          {Object.entries(PLANS).map(([code, plan]) => (
            <div
              key={code}
              className="rounded-2xl border border-slate-200 border-t-4 border-t-blue-600 bg-white p-5 shadow-sm"
            >
              <p className="text-sm font-medium text-slate-500">
                {plan.name} Internship
              </p>
              <p className="mt-2 text-2xl font-bold">
                {money.format(plan.amount)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {plan.days} calendar days
              </p>
            </div>
          ))}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold">Internship workflow</h2>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["01", "Main Admin approval"],
              ["02", "Assessment qualification"],
              ["03", "Verified internship payment"],
              ["04", "Operations review and onboarding"],
            ].map(([number, label]) => (
              <div
                key={number}
                className="flex items-center gap-3 rounded-lg bg-slate-50 p-3"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-xs font-bold text-blue-700">
                  {number}
                </span>
                <span className="text-sm font-medium">{label}</span>
              </div>
            ))}
          </div>

          <p className="mt-4 text-xs leading-6 text-slate-500">
            Plan selection: 72 hours · Payment checkout: up to 10 minutes ·
            Temporary dashboard credentials: server-managed expiry
          </p>
        </section>

        {notice && (
          <div
            role="status"
            className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-sm ${noticeWarning ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}
          >
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")}>
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            <p className="font-bold">Unable to load applications</p>
            <p className="mt-1 break-words">{error}</p>
            <button
              type="button"
              className="mt-3 font-semibold underline"
              onClick={() => void load()}
            >
              Try again
            </button>
          </div>
        )}

        {!loading && !error && (
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">
                  {reviewer?.fullName || "Student Operations Admin"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {reviewer?.adminId || "Authenticated review session"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-lg bg-slate-100 px-3 py-2">
                  Approval: {canApprove ? "Enabled" : "Restricted"}
                </span>
                <span className="rounded-lg bg-slate-100 px-3 py-2">
                  Rejection: {canReject ? "Enabled" : "Restricted"}
                </span>
              </div>
            </div>

            {!permissions && (
              <p className="mt-3 text-xs text-amber-700">
                Review permissions were not included in the server response.
                Approval and rejection remain disabled.
              </p>
            )}
          </section>
        )}

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="space-y-4 border-b border-slate-200 p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="font-bold">Application review queue</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {total} matching applications
                </p>
              </div>

              <input
                type="search"
                aria-label="Search applications"
                value={search}
                maxLength={120}
                disabled={submitting}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name, email or student ID"
                className="w-full rounded-lg border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 lg:max-w-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              {(["pending", "approved", "rejected", "all"] as const).map(
                (item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={filter === item}
                    disabled={submitting}
                    onClick={() => {
                      setFilter(item);
                      setPage(1);
                    }}
                    className={`rounded-lg px-4 py-2 text-sm font-semibold capitalize transition ${
                      filter === item
                        ? "bg-blue-600 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {item}
                  </button>
                ),
              )}
            </div>
          </div>

          {loading ? (
            <div role="status" className="space-y-4 p-5">
              <p className="text-sm text-slate-500">
                Loading internship applications…
              </p>
              {Array.from({ length: 5 }, (_, index) => (
                <div
                  key={index}
                  className="h-16 animate-pulse rounded-lg bg-slate-100"
                />
              ))}
            </div>
          ) : !students.length ? (
            <div className="px-5 py-20 text-center">
              <h3 className="font-semibold">
                {error ? "Applications unavailable" : "No applications found"}
              </h3>
              <p className="mt-2 text-sm text-slate-500">
                {error
                  ? "Resolve the server or authorization issue and refresh."
                  : "No internship applications match the selected filters."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1100px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    {[
                      "Student",
                      "Application",
                      "Internship plan",
                      "Payment",
                      "Operations",
                      "Intern ID",
                      "Dashboard",
                      "Action",
                    ].map((heading) => (
                      <th key={heading} scope="col" className="px-4 py-4">
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {students.map((student) => {
                    const plan = getPlan(student);

                    return (
                      <tr key={student.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-4">
                          <p className="font-semibold">{studentName(student)}</p>
                          <p className="mt-1 text-xs text-slate-500">
                            {student.email || "Email unavailable"}
                          </p>
                        </td>

                        <td className="px-4 py-4">
                          <p className="font-medium">
                            {student.applicationId || "Not assigned"}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {student.studentId || "Not assigned"}
                          </p>
                        </td>

                        <td className="px-4 py-4">
                          <p className="font-medium">
                            {domainName(student)}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {plan
                              ? `${plan.name} · ${plan.days} days`
                              : "Invalid or missing plan"}
                          </p>
                        </td>

                        <td className="px-4 py-4">
                          <Status value={student.paymentStatus} />
                          <p className="mt-1 text-xs font-medium">
                            {typeof student.paymentAmount === "number" &&
                            Number.isFinite(student.paymentAmount)
                              ? money.format(student.paymentAmount)
                              : "Not available"}
                          </p>
                        </td>

                        <td className="px-4 py-4">
                          <Status value={reviewStatus(student)} />
                        </td>

                        <td className="px-4 py-4 text-xs font-medium">
                          {student.dashboardStudentId ||
                            student.internId ||
                            "Awaiting assignment"}
                        </td>

                        <td className="px-4 py-4">
                          <Status value={student.dashboardStatus || "locked"} />
                        </td>

                        <td className="px-4 py-4">
                          <button
                            type="button"
                            className={buttonClass}
                            disabled={busy || Boolean(error)}
                            onClick={() => openStudent(student)}
                          >
                            Review
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4">
            <p className="text-xs text-slate-500">
              Page {page} of {totalPages} · {total} applications
            </p>

            <div className="flex gap-2">
              <button
                type="button"
                className={buttonClass}
                disabled={page <= 1 || busy}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </button>

              <button
                type="button"
                className={buttonClass}
                disabled={page >= totalPages || busy}
                onClick={() =>
                  setPage((current) => Math.min(totalPages, current + 1))
                }
              >
                Next
              </button>
            </div>
          </footer>
        </section>

        <p className="text-right text-xs text-slate-500">
          Last refreshed: {formatDate(lastUpdated)} IST
        </p>
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby="application-review-title"
        onCancel={(event) => {
          event.preventDefault();
          closeStudent();
        }}
        className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60"
      >
        {selected && (
          <div>
            <header className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 bg-white p-5">
              <div>
                <h2 id="application-review-title" className="text-xl font-bold">
                  Application review
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {studentName(selected)} · {selected.applicationId || selected.id}
                </p>
              </div>

              <button
                type="button"
                className={buttonClass}
                disabled={submitting}
                onClick={closeStudent}
              >
                Close
              </button>
              <button type="button" className={buttonClass} disabled={loading || refreshing || submitting} onClick={() => void load(true)}>Recheck eligibility</button>
            </header>

            <div className="space-y-6 p-5 sm:p-6">
              <section>
                <h3 className="mb-4 font-bold">Student information</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
                  <Field label="Full name" value={studentName(selected)} />
                  <Field label="Email" value={selected.email} />
                  <Field label="Phone" value={selected.phone} />
                  <Field label="Student ID" value={selected.studentId} />
                  <Field label="Application ID" value={selected.applicationId} />
                  <Field
                    label="Permanent Intern ID"
                    value={
                      selected.dashboardStudentId ||
                      selected.internId ||
                      "Awaiting server assignment"
                    }
                  />
                </dl>
              </section>

              <section>
                <h3 className="mb-4 font-bold">Main Admin and assessment</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
                  <Field
                    label="Main Admin approval"
                    value={selected.adminApprovalStatus}
                  />
                  <Field label="Approved by" value={selected.adminApprovedBy} />
                  <Field
                    label="Approved at"
                    value={formatDate(selected.adminApprovedAt)}
                  />
                  <Field label="Assessment result" value={selected.resultStatus} />
                  <Field label="Assessment score" value={selected.assessmentScore} />
                  <Field
                    label="Passing score"
                    value={selected.assessmentPassingScore}
                  />
                </dl>
              </section>

              <section>
                <h3 className="mb-4 font-bold">Internship plan</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
                  <Field label="Internship domain" value={domainName(selected)} />
                  <Field label="Internship status" value={selected.internshipStatus} />
                  <Field label="Plan code" value={selected.internshipPlanCode} />
                  <Field label="Internship record ID" value={selected.internshipId} />
                  <Field label="Selected plan" value={getPlan(selected)?.name} />
                  <Field label="Duration in days" value={selected.internshipDurationDays} />
                  <Field
                    label="Expected payment"
                    value={
                      getPlan(selected)
                        ? money.format(getPlan(selected)!.amount)
                        : "Invalid plan"
                    }
                  />
                  <Field
                    label="Selection date"
                    value={formatDate(selected.internshipSelectionAt)}
                  />
                  <Field
                    label="Selection deadline"
                    value={formatDate(selected.internshipSelectionDeadlineAt)}
                  />
                </dl>
              </section>

              <section>
                <h3 className="mb-4 font-bold">Payment verification</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
                  <Field label="Payment status" value={selected.paymentStatus} />
                  <Field label="Server ledger evidence" value={selected.reviewEligibility?.paymentEvidencePresent === true ? "Validated" : "Not validated"} />
                  <Field label="Currency" value={selected.paymentCurrency} />
                  <Field
                    label="Amount received"
                    value={
                      typeof selected.paymentAmount === "number"
                        ? money.format(selected.paymentAmount)
                        : "Not available"
                    }
                  />
                  <Field label="Gateway order status" value={selected.paymentGatewayOrderStatus} />
                  <Field label="Gateway payment status" value={selected.paymentGatewayPaymentStatus} />
                  <Field label="Payment completed" value={formatDate(selected.paymentCompletedAt)} />
                  <Field label="Reconciliation reason" value={selected.paymentReconciliationReason} />
                  <Field label="Razorpay order ID" value={selected.razorpayOrderId} />
                  <Field label="Razorpay payment ID" value={selected.razorpayPaymentId} />
                  <Field
                    label="Verification source"
                    value={selected.paymentVerificationSource}
                  />
                  <Field
                    label="Verified at"
                    value={formatDate(selected.paymentVerifiedAt)}
                  />
                  <Field
                    label="Reconciliation required"
                    value={selected.paymentReconciliationRequired === true ? "Yes" : selected.paymentReconciliationRequired === false ? "No" : "Not reported"}
                  />
                  <Field
                    label="Refund amount"
                    value={typeof selected.paymentRefundAmount === "number" && Number.isFinite(selected.paymentRefundAmount) ? money.format(selected.paymentRefundAmount) : "Not reported"}
                  />
                </dl>
              </section>

              <section>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Server review eligibility</h3><span className={`rounded-full px-3 py-1 text-xs font-semibold ${eligible ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{eligible ? "Eligible for approval" : "Approval unavailable"}</span></div>

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {checks.map((check) => (
                    <div
                      key={check.label}
                      className="flex items-center justify-between gap-3 p-4 text-sm"
                    >
                      <span className="font-medium">{check.label}</span>
                      <span
                        className={
                          check.passed
                            ? "font-semibold text-emerald-700"
                            : "font-semibold text-red-700"
                        }
                      >
                        {check.passed ? "Passed" : "Not satisfied"}
                      </span>
                    </div>
                  ))}
                </div>

                {selected.reviewEligibility?.reasons?.length ? (
                  <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                    {Array.from(new Set(selected.reviewEligibility.reasons.filter((reason) => typeof reason === "string"))).map((reason) => <p key={reason} className="break-words font-mono text-xs">{reason}</p>)}
                    <p className="mt-2 font-medium">Resolve the reported evidence with Main Admin, then recheck eligibility. A paid label alone does not authorize onboarding. Do not request a second payment while verification is pending.</p>
                  </div>
                ) : null}
                <p className="mt-3 text-xs leading-5 text-slate-500">
                  These checks reflect the latest server review snapshot. The server must
                  independently validate authorization, the payment ledger,
                  application state and eligibility before recording a decision.
                </p>
              </section>

              <section>
                <h3 className="mb-4 font-bold">Operations and dashboard</h3>

                <dl className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
                  <Field label="Review status" value={reviewStatus(selected)} />
                  <Field label="Reviewed by" value={selected.studentOpsApprovedBy} />
                  <Field
                    label="Approval date"
                    value={formatDate(selected.studentOpsApprovedAt)}
                  />
                  <Field
                    label="Rejection reason"
                    value={selected.studentOpsRejectionReason}
                  />
                  <Field
                    label="Internship start"
                    value={formatDate(selected.internshipStartedAt)}
                  />
                  <Field
                    label="Internship end"
                    value={formatDate(selected.internshipEndsAt)}
                  />
                  <Field
                    label="Credentials generated"
                    value={selected.dashboardCredentialsGenerated ? "Yes" : "No"}
                  />
                  <Field
                    label="Credentials email"
                    value={selected.dashboardCredentialsEmailSent === true ? "Confirmed sent" : "Not confirmed"}
                  />
                  <Field
                    label="Dashboard status"
                    value={selected.dashboardStatus || "locked"}
                  />
                  <Field
                    label="Dashboard login"
                    value={selected.dashboardLoginEnabled ? "Enabled" : "Disabled"}
                  />
                  <Field label="Temporary credential expiry" value={formatDate(selected.dashboardCredentialsExpiresAt)} />
                  <Field
                    label="Dashboard activated"
                    value={formatDate(selected.dashboardActivatedAt)}
                  />
                </dl>
              </section>

              {reviewStatus(selected) === "pending" && (
                <section className="rounded-xl border border-slate-200 p-4">
                  <h3 className="font-bold">Record review decision</h3>

                  <p className="mt-2 text-sm text-slate-500">
                    Approval requests server-authorized onboarding, domain-wise permanent Intern ID assignment and credential delivery. Never repeat approval solely to resend credentials. Rejection does not confirm a refund.
                  </p>

                  <div className="mt-4 flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={!canApprove || !eligible || submitting || loading || refreshing || Boolean(error)}
                      onClick={() => chooseAction("approve")}
                      className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Approve internship
                    </button>

                    <button
                      type="button"
                      disabled={!canReject || !canReview(selected, "reject") || submitting || loading || refreshing || Boolean(error)}
                      onClick={() => chooseAction("reject")}
                      className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Reject application
                    </button>
                  </div>

                  {action && (
                    <form
                      onSubmit={submitReview}
                      className="mt-5 space-y-4 border-t border-slate-200 pt-5"
                    >
                      <h4 className="font-semibold capitalize">
                        Confirm {action === "approve" ? "approval" : "rejection"}
                      </h4>

                      {action === "reject" && (
                        <div>
                          <label
                            htmlFor="rejection-reason"
                            className="text-sm font-medium"
                          >
                            Rejection reason
                          </label>

                          <input
                            id="rejection-reason"
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                            minLength={10}
                            maxLength={1000}
                            required
                            disabled={submitting}
                            className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-3 text-sm outline-none focus:border-blue-500"
                            placeholder="Enter the reason for rejection"
                          />

                          <p className="mt-1 text-right text-xs text-slate-500">
                            {reason.length}/1000
                          </p>
                        </div>
                      )}

                      <label className="flex items-start gap-3 text-sm">
                        <input
                          type="checkbox"
                          checked={confirmed}
                          disabled={submitting}
                          onChange={(event) => setConfirmed(event.target.checked)}
                          className="mt-1 h-4 w-4 accent-blue-600"
                          required
                        />
                        <span>
                          I have reviewed this application and authorize the
                          selected decision under my Student Operations Admin
                          permissions.
                        </span>
                      </label>

                      {actionError && (
                        <p
                          role="alert"
                          className="rounded-lg bg-red-50 p-3 text-sm text-red-700"
                        >
                          {actionError}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="submit"
                          disabled={
                            submitting || loading || refreshing || Boolean(error) ||
                            !confirmed ||
                            (action === "approve" ? !canApprove || !eligible : !canReject || !canReview(selected, "reject")) ||
                            (action === "reject" && reason.trim().length < 10)
                          }
                          className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 ${
                            action === "approve"
                              ? "bg-emerald-600 hover:bg-emerald-700"
                              : "bg-red-600 hover:bg-red-700"
                          }`}
                        >
                          {submitting
                            ? "Submitting decision…"
                            : action === "approve"
                              ? "Confirm approval"
                              : "Confirm rejection"}
                        </button>

                        <button
                          type="button"
                          className={buttonClass}
                          disabled={submitting}
                          onClick={() => {
                            setAction(null);
                            setConfirmed(false);
                            setActionError("");
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </section>
              )}
            </div>
          </div>
        )}
      </dialog>
    </main>
  );
}